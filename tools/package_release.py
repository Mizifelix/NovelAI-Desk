"""Package the public Windows build without local user data."""
import argparse
import ast
import dis
import hashlib
import json
import marshal
from pathlib import Path
import re
import zipfile

from PyInstaller.archive.readers import CArchiveReader

ROOT_FILES = ('.gitattributes', '.gitignore', 'COPYRIGHT.md', 'LICENSE.md', 'CHANGELOG.md', 'README.md', 'README.en.md', 'README.ja.md', 'CONTRIBUTING.md', 'THIRD_PARTY_NOTICES.md')
BUILD_FILES = ('.github/workflows/release.yml', 'tools/package_release.py', 'tools/record_quick_tour.py')
DOCUMENTS = ('docs/GETTING_STARTED.md', 'docs/PRIVACY.md', 'docs/RELEASE_NOTES.md', 'docs/FEATURE_GUIDE.md', 'docs/quick-tour.gif')
KIT_FILES = (
    'LICENSE', 'README.md', 'README.zh-CN.md', 'README.ja.md', 'CONTRIBUTING.md', 'pyproject.toml',
    'src/creative_desk_kit/__init__.py', 'src/creative_desk_kit/codex.py',
    'src/creative_desk_kit/metadata.py', 'src/creative_desk_kit/prompts.py',
    'examples/offline.py', 'test_prompts.py', 'test_metadata.py', 'test_codex.py',
)
REQUIREMENTS = ('requirements-build.txt', 'requirements-ai.txt', 'requirements-prompt-tokens.txt')


def version_from_source(source):
    tree = ast.parse((source / 'app.py').read_text(encoding='utf-8'))
    versions = [node.value.value for node in tree.body
                if isinstance(node, ast.Assign) and isinstance(node.value, ast.Constant)
                and any(isinstance(target, ast.Name) and target.id == 'VERSION' for target in node.targets)]
    if len(versions) != 1 or not re.fullmatch(r'\d+\.\d+\.\d+-public\.\d+', versions[0]):
        raise ValueError('Expected one public VERSION in source/app.py')
    return versions[0]


def public_files(root):
    source = root / 'source'
    files = {name: root / name for name in ROOT_FILES + BUILD_FILES + DOCUMENTS}
    for name in KIT_FILES:
        path = 'packages/creative-desk-kit/' + name
        files[path] = root / path
    files.update({'source/' + name: source / name for name in REQUIREMENTS})
    for directory, extensions in [('source', {'.py', '.js'}), ('source/ui', {'.js', '.css', '.html'})]:
        base = root / directory
        paths = base.glob('*') if directory == 'source' else base.rglob('*')
        for path in paths:
            if path.is_file() and path.suffix in extensions:
                files[path.relative_to(root).as_posix()] = path
    files['source/ui/ui-manifest.json'] = source / 'ui/ui-manifest.json'
    files['source/ui/tokenizers/SOURCES.json'] = source / 'ui/tokenizers/SOURCES.json'
    for path in (root / 'third_party/licenses').rglob('*'):
        if path.is_file():
            files[path.relative_to(root).as_posix()] = path
    files['NovelAI Desk.exe'] = source / 'dist/NovelAI Desk.exe'
    for name, path in files.items():
        if path.is_symlink() or not path.is_file():
            raise ValueError('Missing or linked release file: ' + name)
        if any(part in ('data', 'images', 'thumbs', 'trash', 'cache', '__pycache__') for part in Path(name).parts):
            raise ValueError('User-data path in release: ' + name)
        if path.suffix.lower() in ('.bin', '.db', '.sqlite3', '.def', '.pyc', '.pyo'):
            raise ValueError('User-data or cache file in release: ' + name)
    return files


def verify_public_build(source, executable, version):
    for path in (source / 'ui').rglob('*'):
        if path.is_file() and path.suffix not in ('.js', '.css', '.html') and path.relative_to(source / 'ui').as_posix() not in ('tokenizers/SOURCES.json', 'ui-manifest.json'):
            raise ValueError('Public source contains an excluded UI resource: ' + path.name)
    profile = ast.parse((source / 'deepseek_profile.py').read_text(encoding='utf-8'))
    instructions = next(node for node in profile.body if isinstance(node, ast.FunctionDef) and node.name == 'instructions_for_model')
    if not (len(instructions.body) == 1 and isinstance(instructions.body[0], ast.Return)
            and isinstance(instructions.body[0].value, ast.Name) and instructions.body[0].value.id == 'instructions'):
        raise ValueError('Public model profile must use the configured instructions')
    archive = CArchiveReader(str(executable))
    instructions = list(dis.get_instructions(marshal.loads(archive.extract('app'))))
    versions = [instructions[index - 1].argval for index, instruction in enumerate(instructions)
                if instruction.opname in ('STORE_NAME', 'STORE_GLOBAL') and instruction.argval == 'VERSION']
    if versions != [version]:
        raise ValueError('Executable VERSION does not match source')
    ui = {path.relative_to(source / 'ui').as_posix(): path for path in (source / 'ui').rglob('*') if path.is_file()}
    packed = {name.replace('\\', '/')[3:]: name for name in archive.toc if name.replace('\\', '/').startswith('ui/')}
    if set(ui) != set(packed) or any(archive.extract(packed[name]) != path.read_bytes() for name, path in ui.items()):
        raise ValueError('Executable UI does not match public source')


def package_release(root, output):
    source = root / 'source'
    version = version_from_source(source)
    files = public_files(root)
    verify_public_build(source, files['NovelAI Desk.exe'], version)
    output.mkdir(parents=True, exist_ok=True)
    path = output / ('NovelAI-Desk-' + version + '-win-x64.zip')
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for name, file in sorted(files.items()):
            archive.write(file, name)
    with zipfile.ZipFile(path) as archive:
        if archive.testzip() is not None or set(archive.namelist()) != set(files):
            raise RuntimeError('Release archive validation failed')
        for name, file in files.items():
            if archive.read(name) != file.read_bytes():
                raise RuntimeError('Release file mismatch: ' + name)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    checksum = output / 'SHA256SUMS.txt'
    checksum.write_text(digest + '  ' + path.name + '\n', encoding='utf-8', newline='\n')
    return {'version': version, 'tag': 'v' + version, 'archive': str(path.resolve()),
            'checksum': str(checksum.resolve()), 'sha256': digest, 'files': len(files)}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output-dir', type=Path)
    args = parser.parse_args()
    root = Path(__file__).resolve().parent.parent
    output = args.output_dir or root / 'releases'
    print(json.dumps(package_release(root, output), ensure_ascii=False))

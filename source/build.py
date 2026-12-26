from pathlib import Path
from importlib import import_module
import certifi
import jwt
import subprocess
import sys

root = Path(__file__).resolve().parent
if list((root / 'ui' / 'tokenizers').glob('*.def')):
    raise RuntimeError('Public builds must not bundle NovelAI tokenizer vocabularies; use the runtime download cache.')
certificate = Path(certifi.where())
for module in ('PIL.Image', 'webview', 'pypdf', 'regex', 'jwt', 'cryptography.hazmat.primitives.asymmetric.rsa'):
    import_module(module)
if 'RS256' not in jwt.algorithms.get_default_algorithms():
    raise RuntimeError('RS256 dependency missing: install requirements-ai.txt before building')
subprocess.run([
    sys.executable, '-m', 'PyInstaller', '--noconfirm', '--clean', '--onefile', '--windowed',
    '--name', 'NovelAI-Shang', '--add-data', str(root / 'ui') + ';ui',
    '--add-data', str(certificate) + ';.', '--collect-all', 'webview', '--collect-all', 'cryptography', '--collect-all', 'certifi', str(root / 'app.py'),
], cwd=root, check=True)

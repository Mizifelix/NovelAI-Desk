"""Transactional gallery category operations; all callers share Store.lock."""
import json
import re
import secrets
import sqlite3
import stat
from contextlib import closing, contextmanager
from os import scandir
from pathlib import Path


FOLDER_SQL = """CASE WHEN instr(filename,'/')=0 THEN ''
    WHEN instr(substr(filename,instr(filename,'/')+1),'/')=0
    THEN substr(filename,1,instr(filename,'/')-1)
    ELSE substr(filename,1,instr(filename,'/')+instr(substr(filename,instr(filename,'/')+1),'/')-1) END"""


def is_link(path):
    return path.is_symlink() or bool(path.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def ordinary_folder(store, name, allow_root=False):
    if not isinstance(name, str) or (not name and not allow_root):
        raise ValueError('请选择图库内的普通分类文件夹，不能操作未分类')
    path = store.folder_path(name)
    if not path.is_dir():
        raise FileNotFoundError('文件夹不存在')
    return path


def removed_category(store, name):
    if not name:
        return False
    store.folder_path(name)
    removed = {value.casefold() for value in store.get('removed_gallery_folders_v1', [])}
    return any(value.casefold() in removed and not store.folder_path(value).exists()
               for value in dict.fromkeys((name.split('/')[0], name)))


@contextmanager
def ensure_target_folder(store, name):
    """Create only validated missing levels; unwind only our own empty folders."""
    destination = store.folder_path(name)
    created = []
    try:
        if not destination.parent.exists():
            destination.parent.mkdir()
            created.append(destination.parent)
        if not destination.exists():
            destination.mkdir()
            created.append(destination)
        yield destination
    finally:
        for path in reversed(created):
            if path.exists() and not any(path.iterdir()):
                path.rmdir()


def renamed_folder_path(value, old, new):
    if not isinstance(value, str):
        return value
    if value.casefold() == old.casefold():
        return new
    if '/' not in old and '/' not in new and value.casefold().startswith(old.casefold() + '/'):
        leaf = value[len(old) + 1:]
        suffix = leaf[len(old):] if leaf[:len(old)].casefold() == old.casefold() else ''
        if suffix.startswith((' + ', '+')):
            leaf = new + suffix
        return new + '/' + leaf
    return value


def archive_destination(store, name):
    # Flattened mappings cover generation requests already inside the backend.
    if name:
        redirects = store.get('gallery_folder_redirects_v1', {})
        key = name.casefold()
        if key in redirects:
            name = redirects[key]
        elif '/' in name and name.split('/')[0].casefold() in redirects:
            target = redirects[name.split('/')[0].casefold()]
            name = renamed_folder_path(name, name.split('/')[0], target) if target and '/' not in target else target + '/' + name.split('/')[1] if target else ''
    return '' if removed_category(store, name) else name


def registered_contents(store, name, allow_children=False, grouped=None):
    folder = ordinary_folder(store, name)
    if grouped is None:
        grouped = {}
        for row in store.run('SELECT id,filename FROM images'):
            grouped.setdefault(Path(row['filename']).parent.as_posix().casefold(), []).append(row)
    rows = list(grouped.get(name.casefold(), ()))
    expected = set()
    for row in rows:
        paths = store.image_paths(row)
        for path in (paths['image.png'], paths['parameters.json']):
            if not path.is_file():
                raise FileNotFoundError('图片或参数文件缺失，未修改分类')
            if is_link(path) or path.parent != folder:
                raise ValueError('分类内含链接或路径越界，未修改')
            expected.add(path.name.casefold())
    entries = list(folder.iterdir())
    children = [p for p in entries if p.is_dir() and not is_link(p)]
    if children and not allow_children:
        raise ValueError('源文件夹包含子级文件夹，请先移动或重命名子级文件夹（未登记的深层目录不能处理）')
    for child in children:
        _, child_rows = registered_contents(store, name + '/' + child.name, grouped=grouped)
        rows.extend(child_rows)
    files = [p for p in entries if p not in children]
    if any(is_link(p) or not p.is_file() for p in files) or {p.name.casefold() for p in files} != expected:
        raise ValueError('分类内有未登记文件或子文件夹，未修改；请先在系统文件夹中处理')
    if allow_children:
        descendants = {r['id'] for key, items in grouped.items() if key.startswith(name.casefold() + '/') for r in items}
        if not descendants.issubset({r['id'] for r in rows}):
            raise FileNotFoundError('子级图片或参数文件缺失，未修改分类')
    return folder, rows


def sync_references(store, conn, old, new, subtree=False, renames=None):
    def same(value):
        return isinstance(value, str) and (value.casefold() == old.casefold() or subtree and value.casefold().startswith(old.casefold() + '/'))

    renames = {old: new} if renames is None else renames

    def mapped(value):
        return renamed_folder_path(value, old, new) if subtree else new if same(value) else value

    def put(key, value):
        conn.execute('INSERT OR REPLACE INTO state VALUES (?,?)', (key, json.dumps(value, ensure_ascii=False)))

    for key in ('gallery_folder', 'archive_folder'):
        if same(store.get(key, None)):
            put(key, mapped(store.get(key, None)))
    pins = store.get('gallery_pinned_folders_v1', [])
    pins = [mapped(value) for value in pins]
    put('gallery_pinned_folders_v1', list(dict.fromkeys(value for value in pins if value)))
    for iid, payload in conn.execute('SELECT id,payload FROM workflows').fetchall():
        value = json.loads(payload)
        if same(value.get('folder')):
            value['folder'] = mapped(value['folder'])
            conn.execute('UPDATE workflows SET payload=? WHERE id=?', (json.dumps(value, ensure_ascii=False), iid))
    deleted = store.get('removed_gallery_folders_v1', [])
    revived = {value.casefold() for value in renames.values()}
    deleted = [mapped(value) for value in deleted]
    deleted = [value for value in deleted if value.casefold() not in revived]
    if old.casefold() != new.casefold():
        deleted = list(dict.fromkeys(deleted + list(renames)))
    put('removed_gallery_folders_v1', deleted)
    redirects = store.get('gallery_folder_redirects_v1', {})
    redirects = {key: mapped(value) for key, value in redirects.items()
                 if key not in revived}
    redirects.update({key.casefold(): value for key, value in renames.items()})
    put('gallery_folder_redirects_v1', redirects)
    conn.execute('UPDATE gallery_versions SET gallery=gallery+1, folders=folders+1')


def rename_folder(store, old_name, new_name):
    with store.lock:
        folder, rows = registered_contents(store, old_name, allow_children=isinstance(old_name, str) and '/' not in old_name)
        children = [p.name for p in folder.iterdir() if p.is_dir()]
        if not isinstance(new_name, str) or not new_name:
            raise ValueError('请填写新文件夹名称')
        store.folder_path(new_name)
        root = store.folder_path('')
        # Preserve requested spelling: resolve() returns existing Windows casing.
        destination = root / new_name
        if '/' in new_name:
            if children:
                raise ValueError('源文件夹包含子级文件夹，不能移入子级形成三级目录')
            ordinary_folder(store, new_name.split('/')[0])
        if old_name == new_name:
            raise ValueError('新旧名称相同')
        if any(p.name.casefold() == destination.name.casefold() and p != folder for p in destination.parent.iterdir()):
            raise FileExistsError('文件夹已存在，不能覆盖；请使用合并')
        renames = {old_name: new_name}
        renames.update({old_name + '/' + child: renamed_folder_path(old_name + '/' + child, old_name, new_name) for child in children})
        for name in renames.values():
            store.folder_path(name)
        if len({name.casefold() for name in renames.values()}) != len(renames):
            raise FileExistsError('子级改名后发生同名冲突，未修改任何文件夹')
        intermediate = root / ('_rename_' + secrets.token_hex(12))
        moved = []
        try:
            with closing(sqlite3.connect(store.db)) as conn, conn:
                conn.executemany('UPDATE images SET filename=? WHERE id=?',
                                 [((Path(renamed_folder_path(Path(row['filename']).parent.as_posix(), old_name, new_name)) / Path(row['filename']).name).as_posix(), row['id']) for row in rows])
                folder.rename(intermediate)
                moved.append((folder, intermediate))
                child_moves = []
                for child in children:
                    leaf = Path(renames[old_name + '/' + child]).name
                    if child != leaf:
                        before, temporary = intermediate / child, intermediate / ('_rename_' + secrets.token_hex(12))
                        before.rename(temporary)
                        moved.append((before, temporary))
                        child_moves.append((temporary, intermediate / leaf))
                for before, after in child_moves:
                    before.rename(after)
                    moved.append((before, after))
                intermediate.rename(destination)
                moved.append((intermediate, destination))
                sync_references(store, conn, old_name, new_name, subtree='/' not in old_name and '/' not in new_name, renames=renames)
        except Exception:
            for before, after in reversed(moved):
                after.rename(before)
            raise
        return {'ids': [r['id'] for r in rows], 'count': len(rows), 'folder': old_name, 'target': new_name, 'renames': renames}


def reserved_filenames(store, targets, rows=None):
    """Protect both on-disk names and missing files still registered in the DB."""
    reserved = {name.casefold(): {path.name.casefold() for path in folder.iterdir()} if folder.exists() else set()
                for name, folder in targets.items()}
    if rows is None:
        rows = store.run('SELECT filename FROM images')
    for row in rows:
        parent, _, name = row['filename'].rpartition('/')
        key = parent.casefold()
        if key in reserved:
            reserved[key].add(name.casefold())
            reserved[key].add(Path(name).with_suffix('.json').name.casefold())
    return reserved


def reserve_pair(source, reserved, number_conflicts=True):
    filename, number = source.name, 1
    while filename.casefold() in reserved or Path(filename).with_suffix('.json').name.casefold() in reserved:
        if not number_conflicts:
            raise FileExistsError('目标文件夹中已有同名图片或参数记录，未移动任何图片')
        number += 1
        tail = f'（{number}）'
        filename = source.stem[:120-len(tail)].rstrip(' .') + tail + source.suffix
    reserved.update((filename.casefold(), Path(filename).with_suffix('.json').name.casefold()))
    return filename


def merge_folders(store, source_name, target_name):
    with store.lock:
        folder, rows = registered_contents(store, source_name)
        target = ordinary_folder(store, target_name, allow_root=True)
        if folder == target:
            raise ValueError('源文件夹与目标文件夹不能相同')
        root = (store.root / 'images').resolve()
        reserved = reserved_filenames(store, {target_name: target})[target_name.casefold()]
        plans = []
        for row in rows:
            paths = store.image_paths(row)
            source, sidecar = paths['image.png'], paths['parameters.json']
            filename = reserve_pair(source, reserved)
            destination = target / filename
            plans.append((row['id'], destination.relative_to(root).as_posix(), source, destination, sidecar, destination.with_suffix('.json')))
        moved, removed = [], False
        try:
            with closing(sqlite3.connect(store.db)) as conn, conn:
                conn.executemany('UPDATE images SET filename=? WHERE id=?', [(filename, iid) for iid, filename, *_ in plans])
                for _, _, source, destination, sidecar, companion in plans:
                    for before, after in ((source, destination), (sidecar, companion)):
                        before.rename(after)
                        moved.append((before, after))
                folder.rmdir()
                removed = True
                sync_references(store, conn, source_name, target_name)
        except Exception:
            if removed:
                folder.mkdir()
            for before, after in reversed(moved):
                after.rename(before)
            raise
        return {'ids': [r['id'] for r in rows], 'count': len(rows), 'folder': source_name, 'target': target_name}


def remove_keep_images(store, name):
    return merge_folders(store, name, '')


def _folder_inventory(store, counts):
    """Visit each ordinary directory at most once, including emptiness checks."""
    root = store.folder_path('')

    def legal_children(parent, prefix):
        result, occupied = [], False
        with scandir(parent) as entries:
            for entry in entries:
                occupied = True
                if not entry.is_dir(follow_symlinks=False) or is_link(parent / entry.name):
                    continue
                name = prefix + entry.name
                try:
                    store.folder_path(name)
                except ValueError:
                    continue
                result.append(name)
        return sorted(result, key=lambda name: (name.casefold(), name)), occupied

    first, _ = legal_children(root, '')
    for name in first:
        children, occupied = legal_children(root / name, name + '/')
        yield name, counts is not None and not occupied and name.casefold() not in counts
        for child in children:
            empty = False
            if counts is not None and child.casefold() not in counts:
                with scandir(root / child) as entries:
                    empty = next(entries, None) is None
            yield child, empty


def folder_names(store):
    return [name for name, _ in _folder_inventory(store, None)]


def folder_listing(store):
    with store.lock:
        counts = {}
        for row in store.run(f'SELECT {FOLDER_SQL} AS folder,COUNT(*) AS count FROM images GROUP BY folder'):
            key = row['folder'].casefold()
            counts[key] = counts.get(key, 0) + row['count']
        result = [{'name': '', 'count': counts.get('', 0), 'empty': False}]
        result.extend({'name': name, 'count': counts.get(name.casefold(), 0), 'empty': empty}
                      for name, empty in _folder_inventory(store, counts))
        return result


def empty_folders(store):
    return [row['name'] for row in folder_listing(store) if row['empty']]


def cleanup_empty_folders(store, names=None):
    with store.lock:
        available = empty_folders(store)
        if names is not None and (not isinstance(names, list) or any(not isinstance(n, str) or n not in available for n in names)):
            raise ValueError('空文件夹列表已变化，请刷新后重新确认')
        names = available if names is None else list(dict.fromkeys(names))
        removed = []
        try:
            with closing(sqlite3.connect(store.db)) as conn, conn:
                view = _TransactionView(conn)
                for name in names:
                    folder = ordinary_folder(store, name)
                    folder.rmdir()
                    removed.append(folder)
                    sync_references(view, conn, name, '')
        except Exception:
            for folder in reversed(removed):
                folder.mkdir()
            raise
        return names


class _TransactionView:
    """Read accumulated state during multi-folder cleanup."""
    def __init__(self, conn):
        self.conn = conn

    def get(self, key, default):
        row = self.conn.execute('SELECT value FROM state WHERE key=?', (key,)).fetchone()
        return json.loads(row[0]) if row else default


def folder_preferences(store):
    with store.lock:
        return {'pinned': store.get('gallery_pinned_folders_v1', []),
                'sort': store.get('gallery_folder_sort_v1', 'count'),
                'stay': store.get('gallery_move_stay_v1', True)}


def save_folder_preferences(store, value):
    if (not isinstance(value, dict) or set(value) != {'pinned', 'sort', 'stay'}
            or not isinstance(value['pinned'], list) or value['sort'] not in ('count', 'name') or type(value['stay']) is not bool):
        raise ValueError('文件夹偏好格式无效')
    with store.lock:
        for name in value['pinned']:
            ordinary_folder(store, name)
        with closing(sqlite3.connect(store.db)) as conn, conn:
            for key, item in [('gallery_pinned_folders_v1', list(dict.fromkeys(value['pinned']))),
                              ('gallery_folder_sort_v1', value['sort']), ('gallery_move_stay_v1', value['stay'])]:
                conn.execute('INSERT OR REPLACE INTO state VALUES (?,?)', (key, json.dumps(item, ensure_ascii=False)))
        return folder_preferences(store)


def cleanup_empty_after_change(store, conn, candidates):
    """Caller holds Store.lock and owns the image transaction and commit rollback."""
    from image_naming import validate_folder_name
    names = set()
    for name in candidates:
        if not name or name == '.':
            continue
        validate_folder_name(name)
        names.add(name)
        names.add(name.split('/')[0])
    if not names:
        return []
    occupied = set()
    for (filename,) in conn.execute('SELECT filename FROM images'):
        parent = filename.rpartition('/')[0].casefold()
        occupied.update((parent, parent.partition('/')[0]))
    removed = []
    try:
        view = _TransactionView(conn)
        for name in sorted(names, key=lambda n: (-n.count('/'), n.casefold())):
            # folder_path rejects links/reparse points at every level before resolving.
            path = store.folder_path(name)
            key = name.casefold()
            if not path.is_dir() or is_link(path) or any(path.iterdir()) or key in occupied:
                continue
            path.rmdir()
            removed.append(name)
            sync_references(view, conn, name, '')
    except Exception:
        for name in reversed(removed):
            store.folder_path(name).mkdir()
        raise
    return removed


def _reclassify_plan(store):
    existing = {name.casefold(): name for name in folder_names(store)}
    subfolder_mode = store.get('archive_subfolder_mode', False)
    rows = store.run("SELECT id,title,filename,json_extract(snapshot,'$.characters') AS characters FROM images ORDER BY created,id")
    moves, unchanged, skipped = [], 0, 0
    for row in rows:
        parent = Path(row['filename']).parent.as_posix()
        current = '' if parent == '.' else parent
        target = store.character_folder({'characters': json.loads(row['characters'])}, subfolder_mode)
        if not target:
            skipped += 1
            continue
        target = existing.get(target.casefold(), target)
        if current.casefold() == target.casefold():
            unchanged += 1
            continue
        moves.append({'row': row, 'source': current, 'target': target})
    return rows, moves, unchanged, skipped


def preview_reclassify_by_first_character(store):
    with store.lock:
        rows, moves, unchanged, skipped = _reclassify_plan(store)
        counts = {}
        for item in moves:
            counts[item['target']] = counts.get(item['target'], 0) + 1
        return {'total': len(rows), 'move_count': len(moves), 'unchanged': unchanged, 'skipped': skipped,
                'targets': [{'folder': k, 'count': v} for k, v in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0].casefold()))],
                'sample': [{'id': item['row']['id'], 'title': item['row']['title'], 'source': item['source'], 'target': item['target']}
                           for item in moves[:12]]}


def reclassify_by_first_character(store, cleanup_empty=True):
    if type(cleanup_empty) is not bool:
        raise ValueError('自动清理选项须为布尔值')
    with store.lock:
        rows, moves, unchanged, skipped = _reclassify_plan(store)
        if not moves:
            return {'total': len(rows), 'moved': 0, 'ids': [], 'unchanged': unchanged, 'skipped': skipped, 'cleaned_folders': []}
        image_root = (store.root / 'images').resolve()
        targets = {name: store.folder_path(name) for name in {item['target'] for item in moves}}
        reserved_by_dir = reserved_filenames(store, targets, rows)
        plans, created_dirs, moved_files, removed_dirs = [], [], [], []
        old_sources = []
        for item in moves:
            row, target = item['row'], item['target']
            paths = store.image_paths(row)
            source, sidecar = paths['image.png'], paths['parameters.json']
            if not source.is_file() or not sidecar.is_file() or is_link(source) or is_link(sidecar):
                raise FileNotFoundError('图片或参数文件缺失或含链接，未重新整理任何图片')
            destination = targets[target] / reserve_pair(source, reserved_by_dir[target.casefold()])
            plans.append((row['id'], destination.relative_to(image_root).as_posix(), source, destination, sidecar, destination.with_suffix('.json'), target))
            old_sources.append(item['source'])
        try:
            for target in sorted(targets, key=lambda n: (n.count('/'), n.casefold())):
                dest_dir = targets[target]
                if not dest_dir.parent.exists():
                    dest_dir.parent.mkdir()
                    created_dirs.append(dest_dir.parent)
                if not dest_dir.exists():
                    dest_dir.mkdir()
                    created_dirs.append(dest_dir)
            revived = {n.casefold() for p in plans for n in (p[6], p[6].split('/')[0])}
            with closing(sqlite3.connect(store.db)) as conn, conn:
                conn.executemany('UPDATE images SET filename=? WHERE id=?', [(fname, iid) for iid, fname, *_ in plans])
                deleted = [n for n in store.get('removed_gallery_folders_v1', []) if n.casefold() not in revived]
                redirects = {k: v for k, v in store.get('gallery_folder_redirects_v1', {}).items() if k.casefold() not in revived}
                conn.executemany('INSERT OR REPLACE INTO state VALUES (?,?)',
                                 [('removed_gallery_folders_v1', json.dumps(deleted, ensure_ascii=False)),
                                  ('gallery_folder_redirects_v1', json.dumps(redirects, ensure_ascii=False))])
                for _, _, source, destination, sidecar, companion, _ in plans:
                    for before, after in ((source, destination), (sidecar, companion)):
                        before.rename(after)
                        moved_files.append((before, after))
                if cleanup_empty:
                    removed_dirs = cleanup_empty_after_change(store, conn, old_sources)
        except Exception:
            for name in reversed(removed_dirs):
                store.folder_path(name).mkdir()
            for before, after in reversed(moved_files):
                after.rename(before)
            for directory in reversed(created_dirs):
                if directory.exists() and not any(directory.iterdir()):
                    directory.rmdir()
            raise
        return {'total': len(rows), 'moved': len(plans), 'ids': [p[0] for p in plans],
                'unchanged': unchanged, 'skipped': skipped, 'cleaned_folders': removed_dirs}


def batch_rename_folder_character(store, folder, role_name=None):
    if not isinstance(folder, str) or not folder:
        raise ValueError('请先选择一个图库文件夹')
    with store.lock:
        ordinary_folder(store, folder)
        target = folder.split('/')[0] if role_name is None else role_name
        if not isinstance(target, str):
            raise ValueError('角色名称须为文字')
        target = target.strip()
        if not target or len(target) > 120 or re.search(r'[\x00-\x1f]', target):
            raise ValueError('角色名称限 1–120 字，不能含控制字符或换行')
        subtree = '/' not in folder
        key = folder.casefold()
        ids = [row['id'] for row in store.run(f'SELECT id,{FOLDER_SQL} AS folder FROM images')
               if row['folder'].casefold() == key or (subtree and row['folder'].casefold().startswith(key + '/'))]
        if not ids:
            return {'folder': folder, 'role': target, 'updated': 0, 'ids': []}
        from app import image_with_snapshot, dumps
        rows = store.run("""SELECT id,filename,title,snapshot,metadata FROM images
                            WHERE id IN (SELECT value FROM json_each(?)) ORDER BY created,id""", (dumps(ids),))
        plans = []
        for row in rows:
            paths = store.image_paths(row)
            png_path, sidecar_path = paths['image.png'], paths['parameters.json']
            if not png_path.is_file() or not sidecar_path.is_file():
                raise FileNotFoundError('图片或参数文件缺失，未修改任何角色名')
            snapshot = json.loads(row['snapshot'])
            if snapshot.get('characters'):
                snapshot['characters'][0]['name'] = target
            else:
                snapshot['characters'] = [{'name': target, 'positive': '', 'negative': '', 'centers': []}]
            original_png = png_path.read_bytes()
            original_json = sidecar_path.read_bytes()
            updated_png = image_with_snapshot(original_png, snapshot, json.loads(row['metadata']), row['title'])
            record = json.loads(original_json)
            record['snapshot'] = snapshot
            updated_json = dumps(record).encode('utf-8')
            plans.append((row['id'], dumps(snapshot), png_path, sidecar_path, original_png, original_json, updated_png, updated_json))
        written = []
        try:
            with closing(sqlite3.connect(store.db)) as conn, conn:
                conn.executemany('UPDATE images SET snapshot=? WHERE id=?', [(snap, iid) for iid, snap, *_ in plans])
                for iid, _, png_path, sidecar_path, original_png, original_json, updated_png, updated_json in plans:
                    written.append((png_path, sidecar_path, original_png, original_json))
                    png_path.write_bytes(updated_png)
                    sidecar_path.write_bytes(updated_json)
        except Exception:
            for png_path, sidecar_path, original_png, original_json in reversed(written):
                png_path.write_bytes(original_png)
                sidecar_path.write_bytes(original_json)
            raise
        return {'folder': folder, 'role': target, 'updated': len(plans), 'ids': [p[0] for p in plans]}

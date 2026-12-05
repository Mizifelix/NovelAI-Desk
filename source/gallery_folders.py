"""Remove a library category without deleting its images."""
import json
import sqlite3
import stat
from contextlib import closing
from pathlib import Path


def removed_category(store, name):
    return bool(name) and name.casefold() in {value.casefold() for value in store.get('removed_gallery_folders_v1', [])} and not store.folder_path(name).exists()


def archive_destination(store, name):
    if removed_category(store, name):
        return ''
    return name


def remove_keep_images(store, name):
    if not isinstance(name, str) or not name:
        raise ValueError('请选择要删除的分类，不能删除未分类')
    with store.lock:
        root = (store.root / 'images').resolve()
        folder = store.folder_path(name)
        if folder.parent != root or not folder.is_dir() or folder.stat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError('请选择图库内的普通分类文件夹')
        rows = [r for r in store.run('SELECT * FROM images') if Path(r['filename']).parent.as_posix().casefold() == name.casefold()]
        expected, plans = set(), []
        reserved = {p.name.casefold() for p in root.iterdir()}
        reserved.update(Path(r['filename']).name.casefold() for r in store.run('SELECT filename FROM images') if Path(r['filename']).parent == Path('.'))
        for row in rows:
            paths = store.image_paths(row)
            source, sidecar = paths['image.png'], paths['parameters.json']
            if not source.is_file() or not sidecar.is_file():
                raise FileNotFoundError('图片或参数文件缺失，未删除分类')
            expected.update((source.resolve(), sidecar.resolve()))
            filename, number = source.name, 2
            while filename.casefold() in reserved or Path(filename).with_suffix('.json').name.casefold() in reserved:
                filename = f'{source.stem}（{number}）{source.suffix}'
                number += 1
            reserved.update((filename.casefold(), Path(filename).with_suffix('.json').name.casefold()))
            destination = root / filename
            plans.append((row['id'], filename, source, destination, sidecar, destination.with_suffix('.json')))
        if {p.resolve() for p in folder.iterdir()} != expected:
            raise ValueError('分类内有未登记文件或子文件夹，未删除；请先在系统文件夹中处理')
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
                for key in ('gallery_folder', 'archive_folder'):
                    if store.get(key, None) == name:
                        conn.execute('INSERT OR REPLACE INTO state VALUES (?,?)', (key, json.dumps('')))
                for iid, payload in conn.execute('SELECT id,payload FROM workflows').fetchall():
                    value = json.loads(payload)
                    if value.get('folder') == name:
                        value['folder'] = ''
                        conn.execute('UPDATE workflows SET payload=? WHERE id=?', (json.dumps(value, ensure_ascii=False), iid))
                deleted = store.get('removed_gallery_folders_v1', [])
                if name not in deleted:
                    deleted.append(name)
                conn.execute('INSERT OR REPLACE INTO state VALUES (?,?)', ('removed_gallery_folders_v1', json.dumps(deleted, ensure_ascii=False)))
        except Exception:
            if removed:
                folder.mkdir()
            for before, after in reversed(moved):
                after.rename(before)
            raise
        return {'ids': [row['id'] for row in rows], 'count': len(rows), 'folder': name}

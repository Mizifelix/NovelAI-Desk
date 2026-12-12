"""Image ancestry is independent of folders, prompts and editor workspaces."""

import json
import sqlite3
from contextlib import closing

KEY = 'image_lineage_v1'
LABEL_KEY = 'image_lineage_labels_v1'


def catalog(store):
    return index(store)['catalog']


def index(store, version=None):
    with store.lock:
        if version is None:
            version = store.gallery_versions()['lineage']
        if store._lineage_index is not None and store._lineage_index['version'] == version:
            return store._lineage_index
        rows = store.run('SELECT id, title, created FROM images ORDER BY created DESC, id')
        titles = {row['id']: row['title'] for row in rows}
        parents = store.get(KEY, {})
        labels = store.get(LABEL_KEY, {})
        resolved = {}
        for row in rows:
            node, path = row['id'], []
            while node not in resolved:
                parent = parents.get(node)
                if parent is None:
                    resolved[node] = (node, 0)
                    break
                path.append(node)
                node = parent
            root, depth = resolved[node]
            for child in reversed(path):
                depth += 1
                resolved[child] = (root, depth)
        images, families, children, members = [], {}, {}, {}
        for row in rows:
            iid = row['id']
            root, depth = resolved[iid]
            parent = parents.get(iid)
            children.setdefault(parent, []).append(iid)
            members.setdefault(root, []).append(iid)
            images.append(dict(row, label=labels.get(iid, ''), display_name=labels.get(iid, row['title']),
                               parent_id=parent, root_id=root, generation=depth,
                               parent_present=parent in titles, root_present=root in titles))
            if root not in families:
                families[root] = {'id': root, 'title': labels.get(root, titles[root] if root in titles else '母图已删除'),
                                  'present': root in titles, 'count': 0}
            families[root]['count'] += 1
        nodes = [dict(item, present=True) for item in images]
        for iid, (root, depth) in resolved.items():
            if iid not in titles:
                parent = parents.get(iid)
                nodes.append({'id': iid, 'title': '图片已删除', 'label': labels.get(iid, ''),
                              'display_name': labels.get(iid, '母图已删除' if depth == 0 else '上级图片已删除'),
                              'created': 0, 'parent_id': parent, 'root_id': root, 'generation': depth,
                              'present': False, 'parent_present': parent in titles, 'root_present': root in titles})
        catalog = {'version': version, 'images': images, 'families': list(families.values()), 'nodes': nodes}
        store._lineage_index = {'version': version, 'catalog': catalog, 'parents': parents, 'children': children,
                                'by_id': {item['id']: item for item in images}, 'families': members}
        return store._lineage_index


def capture_parent(store, image_id):
    if image_id is None:
        return None
    if not isinstance(image_id, str) or not image_id:
        raise ValueError('来源图片标识无效')
    with store.lock:
        if not store.run('SELECT id FROM images WHERE id=?', (image_id,)):
            raise ValueError('来源图片已删除，未提交生图')
        return image_id


def record_generated(store, image_id, parent_id):
    # Called only for a newly archived image, under the archive's store lock.
    if parent_id is None:
        return
    parents = store.get(KEY, {})
    # Content IDs are reused on reimport; keep their known ancestry instead of creating a cycle.
    if image_id in parents or image_id in parents.values():
        return
    parents[image_id] = parent_id
    store.put(KEY, parents)


def changed_parents(store, ids, parent_id):
    if (not isinstance(ids, list) or not ids or any(not isinstance(iid, str) or not iid for iid in ids)
            or len(ids) != len(set(ids)) or parent_id is not None and (not isinstance(parent_id, str) or not parent_id)):
        raise ValueError('请选择图片及上级图片')
    existing = {row['id'] for row in store.run('SELECT id FROM images WHERE id IN (SELECT value FROM json_each(?))',
                                                (json.dumps(ids + [parent_id]),))}
    parents = store.get(KEY, {})
    if not set(ids) <= existing or (parent_id is not None and parent_id not in existing
                                  and any(parents.get(iid) != parent_id for iid in ids)):
        raise ValueError('所选图片已变化，请重新选择')
    node = parent_id
    while node is not None:
        if node in ids:
            raise ValueError('不能将图片归入自己或自己的子系')
        node = parents.get(node)
    for iid in ids:
        parents[iid] = parent_id
    return parents


def set_parent(store, ids, parent_id):
    with store.lock:
        parents = changed_parents(store, ids, parent_id)
        store.put(KEY, parents)
        return catalog(store)


def save_settings(store, ids, parent_id, name):
    with store.lock:
        parents = changed_parents(store, ids, parent_id)
        if name is not None and (not isinstance(name, str) or len(name.strip()) > 120
                                 or any(ord(char) < 32 for char in name) or len(ids) != 1):
            raise ValueError('分支名称限 120 字，只能为单张图片设置')
        labels = store.get(LABEL_KEY, {})
        if name is not None:
            name = name.strip()
            if name:
                labels[ids[0]] = name
            else:
                labels.pop(ids[0], None)
        with closing(sqlite3.connect(store.db)) as conn, conn:
            conn.executemany('INSERT OR REPLACE INTO state VALUES (?,?)',
                             [(KEY, json.dumps(parents, ensure_ascii=False)),
                              (LABEL_KEY, json.dumps(labels, ensure_ascii=False))])
            conn.execute('UPDATE gallery_versions SET gallery=gallery+1, lineage=lineage+1')
        return catalog(store)

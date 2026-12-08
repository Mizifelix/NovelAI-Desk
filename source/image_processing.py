"""Successful image utility actions, independent of folder names and AI models."""
import json
import time
from contextlib import contextmanager


class ImageActionBusy(ValueError):
    pass


@contextmanager
def claim_image_action(api, image_id):
    if not isinstance(image_id, str) or not image_id:
        raise ValueError('请选择要处理的图片')
    with api._store.lock:
        if image_id in api._image_actions:
            raise ImageActionBusy('这张图片正在命名或整理，未重复调用 AI；请等待原任务完成')
        api._image_actions.add(image_id)
    try:
        yield
    finally:
        with api._store.lock:
            api._image_actions.remove(image_id)


def completed_actions(store):
    completed = {}
    rows = store.run("SELECT json_extract(value,'$.workspace_id') AS workspace, json_extract(value,'$.operation') AS operation, json_extract(value,'$.message') AS message FROM state WHERE key LIKE 'ai_request_status:%' AND json_extract(value,'$.status')='applied' AND json_extract(value,'$.operation') IN ('image_name','character_sort')")
    for row in rows:
        workspace = row['workspace']
        if not workspace or not workspace.startswith('image:'):
            continue
        actions = completed.setdefault(workspace[6:], set())
        if row['operation'] == 'character_sort':
            actions.add('character')
        elif row['message'] == '图片名称已更新':
            actions.add('name')
        elif row['message'] and row['message'].startswith('已命名并归档到 '):
            actions.update(('name', 'organize'))
    for row in store.run("SELECT key,value FROM state WHERE key LIKE 'image_character_sort:%'"):
        if json.loads(row['value'])['status'] == 'classified':
            completed.setdefault(row['key'].partition(':')[2], set()).add('character')
    for row in store.run("SELECT key,value FROM state WHERE key LIKE 'image_processing:%'"):
        completed.setdefault(row['key'].partition(':')[2], set()).update(json.loads(row['value']))
    return completed


def record_success(store, image_id, action, model, request_id):
    # The caller holds Store.lock after applying the result to this exact image.
    key = 'image_processing:' + image_id
    state = store.get(key, {})
    receipt = {'model': model, 'request_id': request_id, 'updated': time.time()}
    state[action] = receipt
    if action == 'organize':
        state['name'] = receipt
        state['character'] = receipt
    store.put(key, state)


def targets(store, action, ids, skip_completed):
    if action not in ('name', 'organize', 'character') or type(skip_completed) is not bool:
        raise ValueError('图片整理范围无效')
    if ids is not None and (not isinstance(ids, list) or any(not isinstance(iid, str) or not iid for iid in ids)):
        raise ValueError('请选择要处理的图片')
    with store.lock:
        completed = completed_actions(store) if skip_completed else {}
        selected = None if ids is None else set(ids)
        return [row for row in store.run('SELECT id,title FROM images ORDER BY created,id')
                if (selected is None or row['id'] in selected)
                and action not in completed.get(row['id'], set())]


DEFAULT_SETTINGS = {'repeat': 'skip', 'parallel_count': 4, 'operation': 'organize', 'scope': 'all'}


def save_settings(store, value):
    if (not isinstance(value, dict) or set(value) != set(DEFAULT_SETTINGS)
            or value['repeat'] not in ('skip', 'all')
            or type(value['parallel_count']) is not int or not 1 <= value['parallel_count'] <= 9007199254740991
            or value['operation'] not in ('name', 'organize', 'character')
            or value['scope'] not in ('all', 'selected')):
        raise ValueError('请选择整理范围，并填写正整数并行数量')
    store.put('image_organizing_settings', value)
    return value

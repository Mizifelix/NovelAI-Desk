"""Persist independent assistant conversations per configured connection."""
import json
import secrets

from ai_attachments import history_attachments, public_attachment, public_history


def validate_workspace(workspace_id):
    if workspace_id is not None and (not isinstance(workspace_id, str) or not workspace_id or len(workspace_id) > 300):
        raise ValueError('工作区标识无效')
    return workspace_id


def workspace_key(prefix, workspace_id, pid=None):
    validate_workspace(workspace_id)
    return prefix + json.dumps([workspace_id, pid], ensure_ascii=False, separators=(',', ':'))


def model_settings(store, key, *path):
    """Old installations may have non-object records at the account or model level."""
    value = store.get(key, {})
    for part in path:
        if not isinstance(value, dict):
            return {}
        value = value.get(part, {})
    return value if isinstance(value, dict) else {}


def selected_chat_model(store, profile_id):
    model = model_settings(store, 'chatgpt_models_selected').get(profile_id)
    return model if isinstance(model, str) else ''


def _key(pid, workspace_id=None):
    return 'ai_conversations_v1:' + pid if workspace_id is None else workspace_key('ai_workspace_conversations_v1:', workspace_id, pid)


def migrate_workspace(store, workspace_id, pids):
    validate_workspace(workspace_id)
    with store.lock:
        if store.get('ai_workspace_migration_v1', None) is not None:
            return False
        for pid in pids:
            _save(store, pid, workspace_id, _load(store, pid))
        store.put('ai_workspace_migration_v1', workspace_id)
        return True


def _identify_turns(messages):
    # Legacy messages predate request ids. Persist one id per pair so deleting
    # an earlier turn never shifts a surviving message's UI key.
    for index in range(0, len(messages), 2):
        user, assistant = messages[index:index + 2]
        request_id = (user.get('request_id') or assistant.get('request_id') or
                      assistant.get('activity', {}).get('request_id') or secrets.token_hex(12))
        user['request_id'] = assistant['request_id'] = request_id


def _save(store, pid, workspace_id, value):
    # Compact old single-turn images on the next actual write, never just by viewing.
    for item in value['items']:
        for message in item['messages']:
            if 'attachments' in message:
                message['attachments'] = history_attachments(message['attachments'])
    store.put(_key(pid, workspace_id), value)


def _load(store, pid, workspace_id=None):
    value = store.get(_key(pid, workspace_id), None)
    changed = value is None
    if value is None:
        legacy = store.get('chatgpt_history' if pid == 'chatgpt' else 'ai_history:' + pid, []) if workspace_id is None else []
        cid = secrets.token_hex(12)
        value = {'active': cid, 'items': [{'id': cid, 'title': '历史对话' if legacy else '新对话',
                                         'named': bool(legacy), 'messages': legacy}]}
    for item in value['items']:
        messages = item['messages']
        if messages and not messages[0].get('request_id'):
            _identify_turns(messages)
            changed = True
    if changed:
        _save(store, pid, workspace_id, value)
    return value


def _active(value):
    return next(item for item in value['items'] if item['id'] == value['active'])


def _read(store, pid, workspace_id):
    """Let Store decode large rows outside its lock; serialize only legacy repairs."""
    value = store.get(_key(pid, workspace_id), None)
    if value is not None and all(not item['messages'] or item['messages'][0].get('request_id')
                                 for item in value['items']):
        return value
    with store.lock:
        # Re-read after acquiring the write lock: another thread may have initialized it.
        return _load(store, pid, workspace_id)


def _snapshot(value):
    return {'active': value['active'],
            'items': [{'id': item['id'], 'title': item['title'], 'turns': len(item['messages']) // 2}
                      for item in value['items']],
            'history': public_history(_active(value)['messages'])}


def conversations(store, pid, workspace_id=None):
    return _snapshot(_read(store, pid, workspace_id))


def read_history(store, pid, workspace_id=None):
    return _active(_read(store, pid, workspace_id))['messages']


def request_snapshot(store, pid, cid=None, workspace_id=None):
    value = _read(store, pid, workspace_id)
    item = _active(value) if cid is None else _find(value, cid)
    # Store.get isolates the mutable containers and shares immutable text/base64.
    return {'conversation_id': item['id'], 'history': item['messages']}


def matching_turns(history, pure_chat):
    """Decide the mode of the whole pair before interpreting either message."""
    for index in range(0, len(history), 2):
        user, assistant = history[index:index + 2]
        if (assistant.get('mode', user.get('mode', 'prompt')) == 'pure_chat') == pure_chat:
            yield user, assistant


def assistant_turn(message, attachments, model, options, result, pure_chat):
    user = {'role': 'user', 'content': message.strip(), 'attachments': history_attachments(attachments)}
    assistant = {'role': 'assistant', 'model': model, 'request_options': options,
                 'content': json.dumps(result, ensure_ascii=False)}
    if pure_chat:
        # Photos and documents are sent once. Persist display receipts, not file contents.
        user.update(mode='pure_chat', content=message, attachments=[public_attachment(a) for a in user['attachments']])
        assistant.update(mode='pure_chat', structured=True)
    return {'user': user, 'assistant': assistant}


def append_turn(store, pid, cid, request_id, user, assistant, workspace_id=None):
    with store.lock:
        value = store.get(_key(pid, workspace_id), None)
        item = next((item for item in value['items'] if item['id'] == cid), None) if value else None
        if item is None:
            return {'conversation_id': cid, 'history': [], 'conversation_deleted': True}
        if not any(message.get('request_id') == request_id for message in item['messages']):
            item['messages'].extend([{**user, 'request_id': request_id},
                                     {**assistant, 'request_id': request_id}])
            if not item['named']:
                item['title'] = ' '.join(user['content'].split())[:40]
                item['named'] = True
            _save(store, pid, workspace_id, value)
    return {'conversation_id': cid, 'history': public_history(item['messages']),
            'conversation_deleted': False}


def delete_turn(store, pid, index, cid=None, workspace_id=None):
    with store.lock:
        value = _load(store, pid, workspace_id)
        item = _active(value) if cid is None else _find(value, cid)
        messages = item['messages']
        if type(index) is not int or index < 0 or index % 2 or index + 1 >= len(messages) or messages[index]['role'] != 'user':
            raise ValueError('请选择一轮对话')
        del messages[index:index + 2]
        _save(store, pid, workspace_id, value)
        return public_history(messages)


def write_history(store, pid, messages, workspace_id=None):
    with store.lock:
        value = _load(store, pid, workspace_id)
        item = _active(value)
        item['messages'] = [message.copy() for message in messages]
        if not item['named'] and messages:
            item['title'] = ' '.join(messages[0]['content'].split())[:40]
            item['named'] = True
        _save(store, pid, workspace_id, value)


def new_chat(store, pid, workspace_id=None):
    with store.lock:
        value = _load(store, pid, workspace_id)
        cid = secrets.token_hex(12)
        value['items'].insert(0, {'id': cid, 'title': '新对话', 'named': False, 'messages': []})
        value['active'] = cid
        _save(store, pid, workspace_id, value)
        return _snapshot(value)


def _find(value, cid):
    if not isinstance(cid, str):
        raise ValueError('请选择会话')
    for item in value['items']:
        if item['id'] == cid:
            return item
    raise ValueError('会话不存在，请重新选择')


def select_chat(store, pid, cid, workspace_id=None):
    with store.lock:
        value = _load(store, pid, workspace_id)
        _find(value, cid)
        value['active'] = cid
        _save(store, pid, workspace_id, value)
        return _snapshot(value)


def rename_chat(store, pid, cid, title, workspace_id=None):
    if not isinstance(title, str) or not 1 <= len(title.strip()) <= 80:
        raise ValueError('会话名称须为 1–80 字')
    with store.lock:
        value = _load(store, pid, workspace_id)
        item = _find(value, cid)
        item['title'] = title.strip()
        item['named'] = True
        _save(store, pid, workspace_id, value)
        return _snapshot(value)


def delete_chat(store, pid, cid, workspace_id=None):
    with store.lock:
        value = _load(store, pid, workspace_id)
        item = _find(value, cid)
        value['items'].remove(item)
        if not value['items']:
            new_id = secrets.token_hex(12)
            value['items'].append({'id': new_id, 'title': '新对话', 'named': False, 'messages': []})
        if value['active'] == cid:
            value['active'] = value['items'][0]['id']
        _save(store, pid, workspace_id, value)
        legacy_key = 'chatgpt_history' if pid == 'chatgpt' else 'ai_history:' + pid
        if workspace_id is None and store.get(legacy_key, None) is not None:
            store.put(legacy_key, [])
        return _snapshot(value)

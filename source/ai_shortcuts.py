"""Local instruction library and explicit model-selection shortcuts (no credentials)."""
import copy
import time
import uuid

KEY = 'ai_quick_tools_v1'


def read(store):
    return store.get(KEY, {'instructions': [], 'presets': [], 'default_preset': None})


def text(value, label, empty=False):
    if not isinstance(value, str) or (not empty and not value.strip()):
        raise ValueError('请填写' + label)
    return value.strip()


def instruction(store, body, title=None):
    body = text(body, '指令')
    if title is not None:
        title = text(title, '指令名称')
    with store.lock:
        state = read(store)
        item = next((x for x in state['instructions'] if x['text'] == body), None)
        if item is None:
            item = {'id': uuid.uuid4().hex, 'title': title or body.splitlines()[0][:48], 'text': body, 'saved': title is not None}
            state['instructions'].append(item)
        elif title is not None:
            item.update(title=title, saved=True)
        item['updated'] = time.time()
        state['instructions'].sort(key=lambda x: x['updated'], reverse=True)
        store.put(KEY, state)
        return state


def validate_selection(ai, value):
    if not isinstance(value, dict) or set(value) != {'pid', 'model', 'options', 'profile_id'}:
        raise ValueError('快捷预设模型设置无效')
    pid, model = text(value['pid'], 'AI 连接'), text(value['model'], '模型')
    from ai_model_options import validate_options
    from ai_providers import LOCAL_CLI
    if pid == 'chatgpt':
        if not isinstance(value['profile_id'], str) or not value['profile_id']:
            raise ValueError('请选择 ChatGPT 账号')
        with ai.chatgpt.lock:
            ai.chatgpt._profile(value['profile_id'])
        options = validate_options(ai.model_options(pid, model, value['profile_id']), value['options'], 'chatgpt', model)
    else:
        if value['profile_id'] is not None:
            raise ValueError('外部 AI 连接不能附带 ChatGPT 账号')
        if pid in LOCAL_CLI:
            provider = pid
        else:
            with ai.lock:
                provider = ai._profile(pid)['provider']
        options = validate_options(ai.model_options(pid, model), value['options'], provider, model)
    return {'pid': pid, 'model': model, 'options': options, 'profile_id': value['profile_id']}


def preset(store, ai, title, selection, body, shortcut_id=None):
    title, body = text(title, '预设名称'), text(body, '指令', empty=True)
    selection = validate_selection(ai, selection)
    with store.lock:
        state = read(store)
        if shortcut_id is not None and (not isinstance(shortcut_id, str) or not shortcut_id):
            raise ValueError('请选择要更新的预设')
        if any(x['title'] == title and x['id'] != shortcut_id for x in state['presets']):
            raise ValueError('已有同名预设，请换名称，或在管理中选择“用当前配置更新”')
        if shortcut_id is None:
            item = {'id': uuid.uuid4().hex}
            state['presets'].append(item)
        else:
            item = next((x for x in state['presets'] if x['id'] == shortcut_id), None)
            if item is None:
                raise ValueError('要更新的预设已删除，请刷新')
        item.update(title=title, selection=selection, instruction=body)
        store.put(KEY, state)
        return state


def remove(store, kind, iid):
    if kind not in ('instructions', 'presets'):
        raise ValueError('快捷项类型无效')
    with store.lock:
        state = read(store)
        item = next((x for x in state[kind] if x['id'] == iid), None)
        if item is None:
            raise ValueError('快捷项不存在，请刷新')
        state[kind].remove(item)
        if kind == 'presets' and state['default_preset'] == iid:
            state['default_preset'] = None
        store.put(KEY, state)
        return state


def set_default(store, iid):
    with store.lock:
        state = read(store)
        if iid is not None and not any(x['id'] == iid for x in state['presets']):
            raise ValueError('快捷预设不存在')
        state['default_preset'] = iid
        store.put(KEY, state)
        store.put('ai_quick_follow_images_v1', True)
        return state


def workspace_default(store, workspace_id):
    if workspace_id == 'image-naming':
        return None
    state = read(store)
    item = next((x for x in state['presets'] if x['id'] == state['default_preset']), None)
    return copy.deepcopy(item)


def adopt_current_preset(store, workspace_id, workspace):
    """Carry the uniquely matching current configuration into the new follow-image behavior."""
    if workspace_id == 'image-naming' or store.get('ai_quick_follow_images_v1', False):
        return
    state = read(store)
    active = workspace['active']
    selected = workspace['profiles'].get(active)
    matches = [item for item in state['presets'] if item['selection']['pid'] == active and
               {key: item['selection'][key] for key in ('model', 'options', 'profile_id')} == selected]
    if len(matches) == 1:
        set_default(store, matches[0]['id'])
    store.put('ai_quick_follow_images_v1', True)

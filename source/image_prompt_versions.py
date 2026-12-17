"""Original and AI prompt branches; the archived source snapshot stays immutable."""
import copy
import json
import hashlib

from prompt_core import validate_core_change

FIELDS = ('positive', 'negative', 'core', 'prompt_chunks', 'characters')


def normalized(draft, image_id):
    result = copy.deepcopy(draft)
    for index, owner in enumerate([result] + result['characters']):
        owner.setdefault('core', {'positive': '', 'negative': '', 'positive_locked': False, 'negative_locked': False})
        owner.setdefault('prompt_chunks', {'positive': [], 'negative': []})
        if index:
            owner.setdefault('core_id', 'image:' + image_id + ':character:' + str(index))
    return result


def fields(draft):
    return {name: copy.deepcopy(draft[name]) for name in FIELDS}


def digest(draft):
    values = {key: draft[key] for key in FIELDS}
    return hashlib.sha256(json.dumps(values, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode('utf-8')).hexdigest()


def content(draft):
    return {name: draft.get(name) for name in FIELDS + ('model',)}


def read(store, image_id):
    rows = store.run('SELECT snapshot FROM images WHERE id=?', (image_id,))
    if not rows:
        raise ValueError('图片记录不存在')
    state = store.get('image_prompt_versions:' + image_id, None)
    origin = state.get('slot_origin', image_id) if state else image_id
    original = normalized(json.loads(rows[0]['snapshot']), origin)
    working = normalized(store.get('image_draft:' + image_id, original), image_id)
    if original.get('advanced_prompts_enabled') is False and original.get('core_layout_version') != 1:
        for owner in [original] + original['characters']:
            owner['core'] = {'positive': '', 'negative': '', 'positive_locked': False, 'negative_locked': False}
    working.pop('workflow', None)
    if state is None:
        state = {'active': 'ai', 'ai': fields(working), 'revision': 0}
        store.put('image_prompt_versions:' + image_id, state)
    return original, working, state


def selected(working, original, state):
    result = copy.deepcopy(working)
    result.update(fields(original) if state['active'] == 'original' else copy.deepcopy(state['ai']))
    result['prompt_version'] = state['active']
    result['prompt_revision'] = state['revision']
    result['prompt_digest'] = digest(result)
    return result


def current(store, image_id):
    original, working, state = read(store, image_id)
    return selected(working, original, state)


def write(store, image_id, draft, state):
    store.put('image_prompt_versions:' + image_id, state)
    store.put('image_draft:' + image_id, draft)
    if store.get('draft_image_id', None) == image_id:
        store.put('draft', draft)


def switch(store, image_id, version):
    if version not in ('original', 'ai'):
        raise ValueError('请选择原图提示词或 AI 编辑版')
    original, working, state = read(store, image_id)
    state['active'] = version
    draft = selected(working, original, state)
    write(store, image_id, draft, state)
    return draft


def save(store, image_id, draft, enabled=None):
    original, working, state = read(store, image_id)
    before = selected(working, original, state)
    draft = normalized(draft, image_id)
    refreshed = 'prompt_revision' in draft and draft['prompt_revision'] != state['revision']
    if refreshed:
        if draft['prompt_revision'] > state['revision'] or digest(draft) != draft.get('prompt_digest'):
            raise ValueError('图片提示词已更新，请切换到最新版本后重新编辑')
        draft.update(fields(before))
    validate_core_change(before, draft, store.get('advanced_prompts_enabled', False) if enabled is None else enabled)
    changed = any(draft[key] != before[key] for key in FIELDS)
    if changed:
        state['ai'] = fields(draft)
        state['revision'] += 1
        state['active'] = 'ai'
    draft = selected(draft, original, state)
    write(store, image_id, draft, state)
    return draft, changed, refreshed


def apply(store, target, plan, checkpoint):
    image_id = target['image_id']
    if not store.run('SELECT id FROM images WHERE id=?', (image_id,)):
        return False
    original, working, state = read(store, image_id)
    before = selected(working, original, state)
    source = normalized(target['draft'], image_id)
    if 'prompt_revision' in source:
        if type(source['prompt_revision']) is not int or source['prompt_revision'] != state['revision']:
            return False
        if source['model'] != before['model']:
            return False
    elif content(source) != content(before):
        return False
    updated = copy.deepcopy(source)
    for name in FIELDS:
        if name in plan['draft']:
            updated[name] = copy.deepcopy(plan['draft'][name])
    validate_core_change(source, updated, target['draft']['advanced_prompts_enabled'])
    checkpoint(before, 'AI 填入图片编辑版前')
    state['ai'] = fields(updated)
    state['active'] = 'ai'
    state['revision'] += 1
    visible = selected(working, original, state)
    write(store, image_id, visible, state)
    return True

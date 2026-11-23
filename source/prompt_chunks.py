import copy
import re

SIDES = ('positive', 'negative')
EMPTY_LIBRARY = {'categories': [], 'chunks': []}


def resolve_chunk_text(text, library, trail=()):
    def replace(match):
        name = match.group(1)
        if name in trail:
            raise ValueError('提示词块循环引用：' + ' → '.join((*trail, name)))
        chunk = next((item for item in library['chunks'] if item['name'] == name), None)
        if chunk is None:
            raise ValueError('提示词块不存在：' + name)
        return resolve_chunk_text(chunk['content'], library, (*trail, name))
    result = re.sub(r'!macro:([^!\r\n]+)!', replace, text)
    return result


def validate_library(library):
    if not isinstance(library, dict) or not isinstance(library.get('categories'), list) or not isinstance(library.get('chunks'), list):
        raise ValueError('提示词块库格式无效')
    categories = library['categories']
    if any(not isinstance(name, str) or not name.strip() or name == '*' or len(name) > 64 for name in categories) or len(set(categories)) != len(categories):
        raise ValueError('分类名称须唯一，限 1–64 字')
    names, ids = set(), set()
    for chunk in library['chunks']:
        if not isinstance(chunk, dict) or any(not isinstance(chunk.get(key), str) for key in ('id', 'name', 'content', 'category')):
            raise ValueError('提示词块格式无效')
        if not chunk['id'] or chunk['id'] in ids or chunk['name'] in names:
            raise ValueError('提示词块名称或 ID 重复')
        if not chunk['name'].strip() or len(chunk['name']) > 64 or re.search(r'[!\r\n]', chunk['name']):
            raise ValueError('名称限 1–64 字，不能包含 ! 或换行')
        if not chunk['content'].strip():
            raise ValueError('请填写提示词块内容')
        if chunk['category'] and chunk['category'] not in categories:
            raise ValueError('提示词块分类不存在')
        names.add(chunk['name']); ids.add(chunk['id'])
    for chunk in library['chunks']:
        resolve_chunk_text(chunk['content'], library, (chunk['name'],))


def chunks(owner, side):
    return owner.get('prompt_chunks', {}).get(side, [])


def validate_owner_chunks(owner):
    if 'prompt_chunks' not in owner:
        return
    data = owner['prompt_chunks']
    if not isinstance(data, dict) or any(not isinstance(data.get(side), list) for side in SIDES):
        raise ValueError('画稿提示词块格式无效')
    ids = set()
    for side in SIDES:
        for chunk in data[side]:
            if not isinstance(chunk, dict) or any(not isinstance(chunk.get(k), str) for k in ('id', 'source_id', 'name', 'text')):
                raise ValueError('画稿提示词块内容无效')
            if not chunk['id'] or chunk['id'] in ids or not chunk['name'].strip():
                raise ValueError('画稿提示词块名称或 ID 无效')
            if any(type(chunk.get(k)) is not bool for k in ('locked', 'enabled')):
                raise ValueError('提示词块锁定或启用状态无效')
            if chunk['locked'] and not chunk['enabled']:
                raise ValueError('锁定的提示词块必须参与生成')
            if re.search(r'!macro:[^!\r\n]+!', chunk['text']):
                raise ValueError('请先展开提示词块引用')
            ids.add(chunk['id'])


def validate_chunk_change(before, after):
    for side in SIDES:
        for old in chunks(before, side):
            if not old['locked']:
                continue
            new = next((c for c in chunks(after, side) if c['id'] == old['id']), None) if after is not None else None
            if new is None or any(new[k] != old[k] for k in ('source_id', 'name', 'text', 'enabled')):
                raise ValueError('请先解锁提示词块：' + old['name'])


def chunk_protected_view(owner):
    result = copy.deepcopy(owner)
    result['core'] = copy.deepcopy(owner.get('core', {'positive': '', 'negative': ''}))
    for side in SIDES:
        active = [c for c in chunks(owner, side) if c['enabled']]
        result['core'][side] = ',\n'.join(p for p in [result['core'][side]] + [c['text'] for c in active if c['locked']] if p.strip())
        result[side] = ',\n'.join(p for p in [c['text'] for c in active if not c['locked']] + [owner[side]] if p.strip())
    return result


def compose_chunk_side(owner, side):
    from prompt_core import without_core
    core = owner.get('core', {}).get(side, '')
    parts = [core] if core.strip() else []
    for chunk in chunks(owner, side):
        if chunk['enabled']:
            text = without_core(chunk['text'], ',\n'.join(parts))
            if text.strip():
                parts.append(text)
    variable = without_core(owner[side], ',\n'.join(parts))
    if variable.strip():
        parts.append(variable)
    return ',\n'.join(part.strip() for part in parts)

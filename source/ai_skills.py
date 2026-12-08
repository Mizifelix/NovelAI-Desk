"""Built-in and custom optional AI application skills shared by prompt-editing connections."""
import re
import secrets

KEY = 'ai_enabled_skills_v1'
CUSTOM_KEY = 'ai_custom_skills_v1'
TITLES_KEY = 'ai_skill_titles_v1'
MAX_CUSTOM_SKILLS = 50
MAX_TITLE_LEN = 80
MAX_DESCRIPTION_LEN = 200
MAX_INSTRUCTION_LEN = 8000

MANGA_STORYBOARD = '''可选技能：漫画分镜技巧。
镜头只写具体机位、朝向、景别以及该角度实际可见的内容，不写模糊的“能看到什么”。多人构图明确每个人物的上下前后、朝向、接触点和遮挡关系；镜头、环境及整体构图写在画面正面，每个人自己的位置、姿势、朝向、动作和表情写进对应人物正面，避免指代不清。
运动画面可加入合适的手写拟声、motion blur、afterimage，并在运动人物提示词中说明残影部位；没有运动时不添加。最强冲击或高潮定格画面使用突然静止、trembling lines、focus lines，去掉 motion blur 和 afterimage。表情拆成眉毛、眼睛与眼睑、嘴、脸颊、汗或泪等可画部件，不只写抽象情绪。高潮后的余韵画面去掉动作强调，只保留安静姿态、细微表情和场景反差。
这些规则只增强用户要求的画面表现，不改变题材、人物关系、事件顺序或结局。'''

CATALOG = ({'id': 'manga_storyboard', 'title': '漫画分镜技巧',
            'description': '具体镜头与站位、动作残影、高潮定格、表情部件和安静余韵',
            'instruction': MANGA_STORYBOARD},)
BUILTIN_IDS = {item['id'] for item in CATALOG}


def _clean_single_line(value):
    return re.sub(r'\s+', ' ', value).strip() if isinstance(value, str) else ''


def _title_overrides(store):
    raw = {} if store is None else store.get(TITLES_KEY, {})
    if not isinstance(raw, dict):
        return {}
    overrides = {}
    for skill_id, title in raw.items():
        cleaned = _clean_single_line(title)
        if isinstance(skill_id, str) and cleaned and len(cleaned) <= MAX_TITLE_LEN:
            overrides[skill_id] = cleaned
    return overrides


def _custom_skills(store):
    raw = [] if store is None else store.get(CUSTOM_KEY, [])
    if not isinstance(raw, list):
        return []
    items, seen = [], set()
    for entry in raw:
        if not isinstance(entry, dict):
            continue
        sid = entry.get('id')
        title = _clean_single_line(entry.get('title'))
        desc = _clean_single_line(entry.get('description'))
        inst = entry.get('instruction').strip() if isinstance(entry.get('instruction'), str) else ''
        if not isinstance(sid, str) or not sid or sid in BUILTIN_IDS or sid in seen:
            continue
        if not title or len(title) > MAX_TITLE_LEN or len(desc) > MAX_DESCRIPTION_LEN or not inst or len(inst) > MAX_INSTRUCTION_LEN:
            continue
        seen.add(sid)
        items.append({'id': sid, 'title': title, 'description': desc, 'instruction': inst, 'builtin': False})
    return items


def catalog(store=None):
    overrides = _title_overrides(store)
    items = []
    for item in CATALOG:
        items.append({
            'id': item['id'],
            'title': overrides.get(item['id'], item['title']),
            'description': item['description'],
            'instruction': item['instruction'],
            'builtin': True,
        })
    items.extend(_custom_skills(store))
    return items


def _validate_title(title, existing, exclude_id=None):
    if not isinstance(title, str):
        raise ValueError('技能名称不能为空')
    cleaned = _clean_single_line(title)
    if not cleaned:
        raise ValueError('技能名称不能为空')
    if len(cleaned) > MAX_TITLE_LEN:
        raise ValueError(f'技能名称不能超过 {MAX_TITLE_LEN} 个字符')
    folded = cleaned.casefold()
    for item in existing:
        if item['id'] != exclude_id and item['title'].casefold() == folded:
            raise ValueError('已存在同名技能：' + item['title'])
    return cleaned


def _validate_description(description):
    if description is None:
        return ''
    if not isinstance(description, str):
        raise ValueError('技能简介格式无效')
    cleaned = _clean_single_line(description)
    if len(cleaned) > MAX_DESCRIPTION_LEN:
        raise ValueError(f'技能简介不能超过 {MAX_DESCRIPTION_LEN} 个字符')
    return cleaned


def _validate_instruction(instruction):
    if not isinstance(instruction, str) or not instruction.strip():
        raise ValueError('请填写技能规则/提示词')
    cleaned = instruction.strip()
    if len(cleaned) > MAX_INSTRUCTION_LEN:
        raise ValueError(f'技能规则不能超过 {MAX_INSTRUCTION_LEN} 个字符')
    return cleaned


def _public_item(item):
    return {key: item[key] for key in ('id', 'title', 'description', 'instruction', 'builtin')}


def _prune_enabled(store, valid_ids):
    raw = store.get(KEY, [])
    if not isinstance(raw, list):
        return []
    seen, enabled = set(), []
    for item in raw:
        if isinstance(item, str) and item in valid_ids and item not in seen:
            seen.add(item)
            enabled.append(item)
    return enabled


def normalize_selection(value, store=None):
    if not isinstance(value, list) or any(not isinstance(item, str) for item in value):
        raise ValueError('AI 技能选择无效')
    if len(value) != len(set(value)):
        raise ValueError('AI 技能不能重复选择')
    known = {item['id'] for item in catalog(store)}
    if any(item not in known for item in value):
        raise ValueError('AI 技能不存在，请刷新后重选')
    return list(value)


def state(store):
    items = catalog(store)
    enabled = _prune_enabled(store, {item['id'] for item in items})
    return {'items': [_public_item(item) for item in items], 'enabled': enabled}


def save(store, enabled):
    enabled = normalize_selection(enabled, store)
    store.put(KEY, enabled)
    return state(store)


def save_custom_skill(store, title, instruction, description='', skill_id=None, auto_enable=True):
    items = catalog(store)
    if skill_id is not None and (not isinstance(skill_id, str) or not skill_id.strip()):
        raise ValueError('AI 技能 ID 无效')
    if skill_id in BUILTIN_IDS:
        raise ValueError('内置技能规则不可修改；可直接点击名称改名，或新建自定义技能')
    cleaned_title = _validate_title(title, items, exclude_id=skill_id)
    cleaned_desc = _validate_description(description)
    cleaned_inst = _validate_instruction(instruction)
    custom = _custom_skills(store)
    if skill_id is None:
        if len(custom) >= MAX_CUSTOM_SKILLS:
            raise ValueError(f'自定义技能最多可添加 {MAX_CUSTOM_SKILLS} 个')
        known_ids = {item['id'] for item in items}
        new_id = 'custom:' + secrets.token_hex(6)
        while new_id in known_ids:
            new_id = 'custom:' + secrets.token_hex(6)
        record = {'id': new_id, 'title': cleaned_title, 'description': cleaned_desc, 'instruction': cleaned_inst}
        custom.append(record)
        store.put(CUSTOM_KEY, [{k: x[k] for k in ('id', 'title', 'description', 'instruction')} for x in custom])
        if auto_enable:
            enabled = _prune_enabled(store, {item['id'] for item in items} | {new_id})
            if new_id not in enabled:
                enabled.append(new_id)
            store.put(KEY, enabled)
        return {**state(store), 'skill_id': new_id}
    updated = False
    stored = []
    for item in custom:
        row = {k: item[k] for k in ('id', 'title', 'description', 'instruction')}
        if item['id'] == skill_id:
            row.update(title=cleaned_title, description=cleaned_desc, instruction=cleaned_inst)
            updated = True
        stored.append(row)
    if not updated:
        raise ValueError('未找到要修改的自定义技能')
    store.put(CUSTOM_KEY, stored)
    return {**state(store), 'skill_id': skill_id}


def rename_skill(store, skill_id, title):
    if not isinstance(skill_id, str) or not skill_id:
        raise ValueError('AI 技能不存在，请刷新后重选')
    items = catalog(store)
    if not any(item['id'] == skill_id for item in items):
        raise ValueError('AI 技能不存在，请刷新后重选')
    cleaned_title = _validate_title(title, items, exclude_id=skill_id)
    if skill_id in BUILTIN_IDS:
        default_title = next(item['title'] for item in CATALOG if item['id'] == skill_id)
        overrides = _title_overrides(store)
        if cleaned_title == default_title:
            overrides.pop(skill_id, None)
        else:
            overrides[skill_id] = cleaned_title
        store.put(TITLES_KEY, overrides)
    else:
        custom = _custom_skills(store)
        stored = []
        for item in custom:
            row = {k: item[k] for k in ('id', 'title', 'description', 'instruction')}
            if item['id'] == skill_id:
                row['title'] = cleaned_title
            stored.append(row)
        store.put(CUSTOM_KEY, stored)
    return state(store)


def delete_custom_skill(store, skill_id):
    if not isinstance(skill_id, str) or not skill_id:
        raise ValueError('AI 技能不存在，请刷新后重选')
    if skill_id in BUILTIN_IDS:
        raise ValueError('内置技能不可删除')
    custom = _custom_skills(store)
    remaining = [{k: item[k] for k in ('id', 'title', 'description', 'instruction')}
                 for item in custom if item['id'] != skill_id]
    if len(remaining) == len(custom):
        raise ValueError('未找到该自定义技能')
    store.put(CUSTOM_KEY, remaining)
    valid_ids = BUILTIN_IDS | {item['id'] for item in remaining}
    store.put(KEY, _prune_enabled(store, valid_ids))
    return state(store)


def _format_instruction(item):
    if item.get('builtin'):
        return item['instruction']
    text = item['instruction'].strip()
    if text.startswith('可选技能：'):
        return text
    return f"可选技能：{item['title']}。\n{text}"


def instructions(enabled, store=None, strict=True):
    if strict:
        selected_ids = normalize_selection(enabled, store)
        items_by_id = {item['id']: item for item in catalog(store)}
    else:
        items_by_id = {item['id']: item for item in catalog(store)}
        raw = [] if enabled is None else enabled
        if not isinstance(raw, list):
            raw = []
        seen, selected_ids = set(), []
        for item_id in raw:
            if isinstance(item_id, str) and item_id in items_by_id and item_id not in seen:
                seen.add(item_id)
                selected_ids.append(item_id)
    selected = [_format_instruction(items_by_id[sid]) for sid in selected_ids if sid in items_by_id]
    return '' if not selected else '\n\n' + '\n\n'.join(selected)

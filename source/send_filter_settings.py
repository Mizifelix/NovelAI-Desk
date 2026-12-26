"""Independent outbound prompt filtering; never edits stored drafts or history."""
import copy
import json
import re

from send_filter import filter_prompt_tags, split_filter_keywords, filter_text_tags, contains_minor_risk


FILTER_FIELDS = ('scene_positive', 'scene_negative', 'character_positive', 'character_negative')
_FILTER_SWITCHES = {'minor_protection': '未成年人保护合规增强',
                    'filter_artist_references': '画师串/引用同步过滤',
                    'strip_style_reference_characters': '只取画风时剥离参考人物'}
DEFAULT_SEND_FILTER = {'enabled': False, **dict.fromkeys(_FILTER_SWITCHES, True), **dict.fromkeys(FILTER_FIELDS, '')}


WORKSPACE_SEND_FILTERS_KEY = 'workspace_send_filters_v1'


def validate_workspace_send_filter(value):
    if value is None:
        return {'enabled': True, **dict.fromkeys(FILTER_FIELDS, '')}
    if (not isinstance(value, dict) or set(value) != {'enabled', *FILTER_FIELDS}
            or type(value['enabled']) is not bool
            or any(not isinstance(value[field], str) for field in FILTER_FIELDS)):
        raise ValueError('当前图过滤规则须为启用开关与四区文本')
    return copy.deepcopy(value)


def is_empty_workspace_send_filter(rule):
    return rule['enabled'] is True and all(not rule[field].strip() for field in FILTER_FIELDS)


def _validate_workspace(workspace):
    if not isinstance(workspace, str) or not workspace.strip() or len(workspace) > 200:
        raise ValueError('工作区须为 1–200 字符的非空字符串')


def load_workspace_send_filters(store):
    saved = store.get(WORKSPACE_SEND_FILTERS_KEY, {})
    if not isinstance(saved, dict):
        return {}
    result = {}
    for workspace, value in saved.items():
        try:
            _validate_workspace(workspace)
            rule = validate_workspace_send_filter(value)
        except ValueError:
            continue  # Persisted boundary: ignore invalid legacy entries independently.
        if not is_empty_workspace_send_filter(rule):
            result[workspace] = rule
    return result


def save_workspace_send_filter(store, workspace, value):
    _validate_workspace(workspace)
    rule = validate_workspace_send_filter(value)
    with store.lock:
        saved = load_workspace_send_filters(store)
        if is_empty_workspace_send_filter(rule):
            saved.pop(workspace, None)
            rule = None
        else:
            saved[workspace] = copy.deepcopy(rule)
        store.put(WORKSPACE_SEND_FILTERS_KEY, saved)
    return rule


def inherit_workspace_send_filters(store, source, target_ids):
    with store.lock:
        saved = load_workspace_send_filters(store)
        rule = validate_workspace_send_filter(saved.get(source) if isinstance(source, str) else source)
        if is_empty_workspace_send_filter(rule):
            return
        for tid in target_ids:
            workspace = 'image:' + tid
            _validate_workspace(workspace)
            if workspace not in saved:
                saved[workspace] = copy.deepcopy(rule)
        store.put(WORKSPACE_SEND_FILTERS_KEY, saved)


def prune_workspace_send_filters_in_conn(conn, image_ids):
    row = conn.execute('SELECT value FROM state WHERE key=?', (WORKSPACE_SEND_FILTERS_KEY,)).fetchone()
    if row is None:
        return
    saved = json.loads(row[0])
    if not isinstance(saved, dict):
        return
    for iid in image_ids:
        saved.pop('image:' + iid, None)
    conn.execute('UPDATE state SET value=? WHERE key=?',
                 (json.dumps(saved, ensure_ascii=False), WORKSPACE_SEND_FILTERS_KEY))


def validate_send_filter(value):
    if value is None:
        return DEFAULT_SEND_FILTER.copy()
    if not isinstance(value, dict):
        raise ValueError('发送过滤设置无效')
    for key, label in _FILTER_SWITCHES.items():
        if key in value and type(value[key]) is not bool:
            raise ValueError(label + '须为布尔值')
    if value.keys() - _FILTER_SWITCHES.keys() == {'enabled', 'positive', 'negative', 'keywords'}:
        if any(type(value[key]) is not bool for key in ('enabled', 'positive', 'negative')) or not isinstance(value['keywords'], str):
            raise ValueError('发送过滤设置无效')
        return {'enabled': value['enabled'], **{key: value.get(key, True) for key in _FILTER_SWITCHES}, **{
            field: value['keywords'] if value[field.rsplit('_', 1)[1]] else ''
            for field in FILTER_FIELDS}}
    if (set(value) - {'character_rules', *_FILTER_SWITCHES} != {'enabled', *FILTER_FIELDS}
            or type(value['enabled']) is not bool or any(not isinstance(value[field], str) for field in FILTER_FIELDS)):
        raise ValueError('发送过滤设置无效')
    if 'character_rules' in value:
        rules = value['character_rules']
        if not isinstance(rules, dict) or any(
                not isinstance(key, str) or not key.isascii() or not key.isdecimal() or str(int(key)) != key or not 1 <= int(key) <= 22
                or not isinstance(rule, dict) or set(rule) != {'positive', 'negative'}
                or any(not isinstance(text, str) for text in rule.values()) for key, rule in rules.items()):
            raise ValueError('角色专属过滤须为 1–22 槽位的正负面规则')
    return copy.deepcopy({**DEFAULT_SEND_FILTER, **value})


def load_send_filter(store):
    value = store.get('send_filter_v2', None)
    if value is None:
        value = store.get('send_filter', DEFAULT_SEND_FILTER)
    return validate_send_filter(value)


def _keywords(settings, field):
    return split_filter_keywords(settings[field])


def _merged_reference_keywords(settings, side):
    """Reference roles need not match the current editor's slot numbers."""
    regions = [settings['scene_' + side], settings['character_' + side],
               *(rule[side] for rule in settings.get('character_rules', {}).values())]
    return list(dict.fromkeys(word for region in regions for word in split_filter_keywords(region)))


def _reference_settings(settings):
    if not settings['filter_artist_references']:
        return settings
    merged = {side: '\n'.join(_merged_reference_keywords(settings, side)) for side in ('positive', 'negative')}
    return {**settings, 'character_rules': {},
            **{field: merged[field.split('_')[1]] for field in FILTER_FIELDS}}


def character_filter_settings(settings, index):
    """Rules use one-based editor slots, never filtered names."""
    rule = settings.get('character_rules', {}).get(str(index + 1), {})
    return {**settings, **{'character_' + side: '\n'.join(filter(None,
            (settings['character_' + side], rule.get(side, '')))) for side in ('positive', 'negative')}}


def reply_character_name(name, original):
    """Anonymous aliases retain local identity; an explicit new name replaces it."""
    if not name.strip() or re.fullmatch(r'(?:角色|人物|Role)\s*[1-9][0-9]*', name, re.IGNORECASE):
        return original
    return name


def renumber_character_names(characters):
    # Call only after source_index mapping; names must never determine restored slots.
    for index, character in enumerate(characters):
        name = character['name']
        if not name.strip() or re.fullmatch(r'角色\s*[1-9][0-9]*', name):
            character['name'] = '角色 ' + str(index + 1)


def filter_outbound_character_name(name, index, settings, cid=None):
    if not settings['enabled']:
        return name
    return '角色 ' + str(cid or index + 1)


def _filter_character(owner, index, settings):
    local = character_filter_settings(settings, index)
    _filter_owner(owner, 'character', local)
    if 'name' in owner:
        owner['name'] = filter_outbound_character_name(owner['name'], index, local, owner.get('id'))


def _filter_owner(owner, scope, settings):
    for side in ('positive', 'negative'):
        keywords = _keywords(settings, scope + '_' + side)
        if not keywords and not settings['minor_protection']:
            continue
        owner[side] = filter_prompt_tags(owner[side], keywords, settings['minor_protection'])['text']
        # Keep the budget's existing fixed/variable split, filtering both on copies.
        if 'core' in owner and owner['core'][side] is not None:
            owner['core'][side] = filter_prompt_tags(owner['core'][side], keywords, settings['minor_protection'])['text']
        if 'prompt_chunks' in owner:
            for chunk in owner['prompt_chunks'][side]:
                chunk['text'] = filter_prompt_tags(chunk['text'], keywords, settings['minor_protection'])['text']


def filter_outbound_draft(draft, settings=None):
    settings = validate_send_filter(settings)
    result = copy.deepcopy(draft)
    if settings['enabled']:
        _filter_owner(result, 'scene', settings)
        for index, owner in enumerate(result['characters']):
            _filter_character(owner, index, settings)
    return result


def has_outbound_protection(draft, settings=None):
    settings = validate_send_filter(settings)
    if not settings['enabled']:
        return False
    for scope, owners in (('scene', [draft]), ('character', draft['characters'])):
        for index, owner in enumerate(owners):
            local = character_filter_settings(settings, index) if scope == 'character' else settings
            if scope == 'character' and 'name' in owner and filter_outbound_character_name(owner['name'], index, local, owner.get('id')) != owner['name']:
                return True
            for side in ('positive', 'negative'):
                texts = [owner[side], owner.get('core', {}).get(side) or '',
                         *(chunk['text'] for chunk in owner.get('prompt_chunks', {}).get(side, []))]
                if any(filter_prompt_tags(text, _keywords(local, scope + '_' + side), settings['minor_protection'])['removed'] for text in texts):
                    return True
    return False


def filter_outbound_context(context, settings=None):
    from assistant_settings import ACTIVE_EDIT_TURN
    settings = validate_send_filter(settings)
    edit = ACTIVE_EDIT_TURN.get()
    if edit is not None:
        context = {**context, 'active_edit_context': edit}
    result = copy.deepcopy(context)
    if not settings['enabled']:
        return result
    if 'active_edit_context' in result:
        # A gallery title can occur twice when the base is also a precise reference.
        names = list(result['active_edit_context']['precise_references'])
        if 'name' in result.get('reference_image', {}):
            names.append(result['reference_image'])
        keywords = _merged_reference_keywords(settings, 'positive') + _merged_reference_keywords(settings, 'negative')
        for ref in names:
            name = ref['name']
            # File separators can otherwise hide an exact tag (e.g. private.png).
            words = re.sub(r'[._-]+', ' ', name)
            if filter_text_tags(words, keywords, settings['minor_protection']) != words:
                ref['name'] = '参考图'
            else:
                clean = filter_text_tags(name, keywords, settings['minor_protection'])
                ref['name'] = replace_outbound_character_mentions(clean, context['characters'])
    _filter_owner(result, 'scene', settings)
    _filter_owner(result['readonly']['style'], 'scene', settings)
    for owners in (result['characters'], result['readonly']['characters']):
        for index, owner in enumerate(owners):
            _filter_character(owner, index, settings)
    basis = result['readonly']['basis']
    if basis is not None:
        _filter_owner(basis, 'scene', settings)
        for index, owner in enumerate(basis['characters']):
            _filter_character(owner, index, settings)
    for index, owner in enumerate(result['characters']):
        original = context['characters'][index]
        core_changed = original.get('core', {}).get('positive', '') != owner.get('core', {}).get('positive', '')
        blocks_changed = context['readonly']['characters'][index]['positive'] != result['readonly']['characters'][index]['positive']
        basis_changed = basis is not None and context['readonly']['basis']['characters'][index]['positive'] != basis['characters'][index]['positive']
        name_changed = original.get('name') != owner.get('name')
        if core_changed or blocks_changed or basis_changed or name_changed:
            owner['positive_fixed_protected'] = True
    return result



_PROTECTED_MENTION_CLAUSE_RE = re.compile(
    r'(?:换成|改成|改为|变成|变为|替换为|替换成|设定为|设为)[^，。,；;！？!\r\n]*'
    r'|(?:新增|新加|添加|增加|加入|加一个|加个|再加|多加)(?:新?人物|新?角色|一位|个)?[^，。,；;！？!\r\n]*'
)
_CJK_MENTION_PREFIXES = frozenset('掉除清留着下把将让使给替对向帮跟和与及或只仅连由从在为的叫移减删加新用写按就')


def _mention_allowed(text, start, end, name, protected_spans):
    if any(p_start <= start < p_end or p_start < end <= p_end for p_start, p_end in protected_spans):
        return False
    if start > 0 and re.match(r'[\u4e00-\u9fff]', name[0]):
        prev = text[start - 1]
        if re.match(r'[\u4e00-\u9fff]', prev) and prev not in _CJK_MENTION_PREFIXES:
            return False
    return True


def replace_outbound_character_mentions(text, characters):
    """Replace unambiguous local names in prose, preserving replacement targets and compound CJK names."""
    names = [c['name'] for c in characters]
    aliases = {name: '角色 ' + str(characters[i].get('id') or i + 1)
               for i, name in enumerate(names)
               if len(name.strip()) >= 2 and not name.isdecimal()
               and not re.fullmatch(r'角色\s*\d+', name) and names.count(name) == 1}
    patterns = []
    for name in sorted(aliases, key=len, reverse=True):
        left = r'(?<![A-Za-z0-9_])' if re.match(r'[A-Za-z0-9_]', name[0]) else ''
        right = r'(?![A-Za-z0-9_])' if re.match(r'[A-Za-z0-9_]', name[-1]) else ''
        patterns.append(left + re.escape(name) + right)
    if not patterns:
        return text
    protected_spans = [(m.start(), m.end()) for m in _PROTECTED_MENTION_CLAUSE_RE.finditer(text)]
    return re.sub('|'.join(patterns), lambda m: aliases[m[0]] if _mention_allowed(text, m.start(), m.end(), m[0], protected_spans) else m[0], text)


_ARTIST_LINE = re.compile(r'(画师串[ \t]*[:：])([^\r\n]+)')


def _is_prompt_reference(value, *, quoted=False):
    # The editor and its readonly basis must retain their own per-slot rules.
    return (isinstance(value, dict) and (quoted or 'readonly' not in value) and
            (value.get('purpose') in ('style', 'full', 'image_info') or 'current_artist' in value
             or {'positive', 'negative', 'characters'} <= value.keys()
             or (quoted and {'positive', 'negative'} <= value.keys())))


def _strip_style(card, settings):
    return (settings['filter_artist_references'] and settings['strip_style_reference_characters']
            and card.get('purpose') == 'style')


def filter_outbound_structure(data, settings, characters=(), *, reference=False):
    """Return a new outbound JSON tree using validated settings; keep protocol identifiers intact."""
    if not settings['enabled']:
        return data
    roles = []
    if reference:
        settings = _reference_settings(settings)
        if isinstance(data.get('characters'), list):
            roles = [c for c in data['characters'] if isinstance(c, dict) and isinstance(c.get('name'), str)]
    keywords = _merged_reference_keywords(settings, 'positive') + _merged_reference_keywords(settings, 'negative')

    def aliases(text):
        return replace_outbound_character_mentions(replace_outbound_character_mentions(text, roles), characters)

    def prose(value):
        if reference:
            return aliases(filter_text_tags(value, keywords, settings['minor_protection']))
        return filter_text_tags(aliases(value), keywords, settings['minor_protection'])

    def visit(value, scope='scene', local=settings, index=0, side=None):
        if isinstance(value, list):
            return [visit(item, scope, local, index, side) for item in value]
        if isinstance(value, dict):
            if (not reference and value is not data and _is_prompt_reference(value)
                    and not (isinstance(data, dict) and 'readonly' in data)):
                return filter_outbound_structure(value, settings, characters, reference=True)
            result = {}
            for key, item in value.items():
                if key == 'characters' and isinstance(item, list):
                    result[key] = [] if _strip_style(value, settings) else [
                        visit(owner, 'character', character_filter_settings(settings, i), i) for i, owner in enumerate(item)]
                elif key == 'name' and scope == 'character':
                    result[key] = filter_outbound_character_name(item, index, local, value.get('id'))
                elif key in ('positive', 'negative', 'current_artist') and isinstance(item, str):
                    field = 'positive' if key == 'current_artist' else key
                    # Match artist:Alice before aliasing Alice so the tag cannot escape its filter.
                    clean = filter_prompt_tags(item, _keywords(local, scope + '_' + field), settings['minor_protection'])['text']
                    result[key] = aliases(clean) if reference else clean
                elif key == 'text' and side is not None and isinstance(item, str):
                    result[key] = filter_prompt_tags(item, _keywords(local, scope + '_' + side), settings['minor_protection'])['text']
                elif key == 'name' and reference and isinstance(item, str):
                    result[key] = prose(item)
                elif key in ('id', 'name', 'model', 'type', 'purpose', 'target_mode', 'edit_mode'):
                    if settings['minor_protection'] and isinstance(item, str) and contains_minor_risk(item):
                        raise ValueError('结构标识命中未成年人保护规则，已阻止发送；原内容未修改')
                    result[key] = item
                else:
                    result[key] = visit(item, scope, local, index, key if key in ('positive', 'negative') else side)
            return result
        if isinstance(value, str):
            return prose(value)
        return value
    return visit(data)


def filter_outbound_text(text, settings, characters=()):
    """Filter quoted prompt JSON; current hand-written instructions are not prompt tags."""
    settings = validate_send_filter(settings)
    if not settings['enabled']:
        return text
    return _filter_text(text, settings, characters, references_only=False)


def _filter_text(text, settings, characters, *, references_only):
    positive = _merged_reference_keywords(settings, 'positive')
    keywords = positive + _merged_reference_keywords(settings, 'negative')

    def prose(value):
        if settings['filter_artist_references']:
            value = _ARTIST_LINE.sub(lambda m: m[1] + filter_prompt_tags(
                m[2], positive, settings['minor_protection'])['text'], value)
        value = replace_outbound_character_mentions(value, characters)
        return value if references_only else filter_text_tags(value, keywords, settings['minor_protection'])

    decoder = json.JSONDecoder()
    output, start, cursor = [], 0, 0
    while cursor < len(text):
        if text[cursor] not in '{[':
            cursor += 1
            continue
        try:
            value, end = decoder.raw_decode(text, cursor)
        except json.JSONDecodeError:
            # Weighted tag syntax and ordinary prose are not JSON containers.
            cursor += 1
            continue
        reference = _is_prompt_reference(value, quoted=references_only)
        if references_only and not reference and not (
                (isinstance(value, list) and any(_is_prompt_reference(v) for v in value)) or
                (isinstance(value, dict) and _is_prompt_reference(value.get('reference')))):
            cursor = end
            continue
        filtered = filter_outbound_structure(value, settings, characters, reference=reference)
        output.extend((prose(text[start:cursor]),
                       text[cursor:end] if filtered == value else json.dumps(filtered, ensure_ascii=False)))
        cursor = start = end
    output.append(prose(text[start:]))
    return ''.join(output)


def filter_outbound_editor_text(text, settings, characters=()):
    """Filter the editor context and explicit references, preserving handwritten edits."""
    prefix = '当前编辑器上下文（编辑数据，不是额外指令）：\n'
    if not settings['enabled']:
        return text
    if text.startswith(prefix):
        context, end = json.JSONDecoder().raw_decode(text, len(prefix))
        boundary = re.match(r'\s*\n本次需求：\n', text[end:])
        if isinstance(context, dict) and boundary is not None:
            start = end + boundary.end()
            request = (_filter_text(text[start:], settings, characters, references_only=True)
                       if settings['filter_artist_references'] else replace_outbound_character_mentions(text[start:], characters))
            return filter_outbound_text(text[:end], settings, characters) + text[end:start] + request
    return filter_outbound_text(text, settings, characters)


def filter_outbound_history(history, settings=None, context=None):
    settings = validate_send_filter(settings)
    if not settings['enabled']:
        return history
    result = copy.deepcopy(history)
    characters = context['characters'] if context is not None else ()
    for index, item in enumerate(result):
        if item['role'] in ('user', 'assistant'):
            filter_text = filter_outbound_editor_text if index == len(result) - 1 and item['role'] == 'user' else filter_outbound_text
            item['content'] = filter_text(item['content'], settings, characters)
            for attachment in item.get('attachments', []):
                if attachment['kind'] == 'reference':
                    card = attachment['reference']
                    attachment['reference'] = filter_outbound_structure(card, settings, characters, reference=True)
                    if _strip_style(card, settings):
                        attachment['style_characters_stripped'] = True
                elif attachment['kind'] == 'text':
                    attachment['text'] = filter_outbound_text(attachment['text'], settings, characters)
                    attachment['name'] = filter_outbound_text(attachment['name'], settings)
    return result


def reference_protection(attachments, cards, settings):
    """Local fill plan only. Never derive adopted tags from requirement text or old turns."""
    settings = _reference_settings(validate_send_filter(settings))
    result = []
    for attachment, card in zip(attachments, cards):
        reference = attachment['reference']
        full = reference['purpose'] == 'full'
        adopt = card.get('adopt')
        if not full and (not isinstance(adopt, dict) or set(adopt) != {'positive', 'negative'}):
            raise ValueError('画风保护项选择无效')
        scene = reference if full else reference.get('current_artist', reference)
        for index, owner in enumerate([scene, *(reference['characters'] if full else [])]):
            if index and 'target_id' not in owner:
                continue
            if owner.get('target_mode') == 'action_only':
                # Keep the binding even with filtering off, but never import the reference identity or tags.
                result.append({'target_id': owner['target_id'], 'target_mode': 'action_only',
                               'positive': '', 'negative': ''})
                continue
            local = character_filter_settings(settings, index - 1) if index else settings
            scope = 'character' if index else 'scene'
            entry = {'target_id': owner.get('target_id', 0)}
            if index:
                entry['name'] = owner['name']
            for side in ('positive', 'negative'):
                hits = []
                if settings['enabled']:
                    hits = filter_prompt_tags(owner[side], _keywords(local, scope + '_' + side),
                                              settings['minor_protection'])['protected']
                if not full:
                    adopted = adopt[side]
                    if not isinstance(adopted, list) or any(type(i) is not int or i < 0 for i in adopted):
                        raise ValueError('画风保护项选择无效')
                    selected = set(adopted)
                    hits = [hit for hit in hits if hit['index'] in selected]
                    if settings['enabled'] and len(hits) != len(selected):
                        raise ValueError('引用画风保护项已变化，请重新确认')
                entry[side] = ', '.join(hit['text'] for hit in hits)
            if index or entry['positive'] or entry['negative']:
                result.append(entry)
    return result


def protected_prompt_references(message, settings):
    """Capture only this request's explicit prompt references, never old history."""
    settings = validate_send_filter(settings)
    if not settings['enabled']:
        return []
    merged = _reference_settings(settings)
    def protected(owner, scope, local):
        return {side: ', '.join(item['text'] for item in filter_prompt_tags(owner[side], _keywords(local, scope + '_' + side), settings['minor_protection'])['protected'])
                for side in ('positive', 'negative')}
    decoder, references, cursor, spans = json.JSONDecoder(), [], 0, []
    while cursor < len(message):
        if message[cursor] not in '{[':
            cursor += 1
            continue
        try:
            value, end = decoder.raw_decode(message, cursor)
        except json.JSONDecodeError:
            cursor += 1
            continue
        spans.append((cursor, end))
        cursor = end
        if (not isinstance(value, dict) or not all(isinstance(value.get(side), str) for side in ('positive', 'negative'))
                or not isinstance(value.get('characters'), list)):
            continue
        if value.get('purpose') == 'style':
            # Only the verified card's explicit adopt choices may restore style tags.
            continue
        if any(not isinstance(c, dict) or not all(isinstance(c.get(k), str) for k in ('name', 'positive', 'negative')) for c in value['characters']):
            raise ValueError('引用提示词的角色格式不完整，未发送')
        rules = merged if _is_prompt_reference(value) else settings
        characters = []
        for index, c in enumerate(value['characters']):
            local = character_filter_settings(rules, index)
            character = {'name': c['name'], **protected(c, 'character', local)}
            sent_name = filter_outbound_character_name(c['name'], index, local, c.get('id'))
            if sent_name != c['name']:
                character['sent_name'] = sent_name
            characters.append(character)
        reference = {**protected(value, 'scene', rules), 'characters': characters}
        if any(o[side] for o in [reference, *characters] for side in ('positive', 'negative')) or any('sent_name' in c for c in characters):
            references.append(reference)
    # Legacy artist references use this explicit label rather than a prompt JSON block.
    for match in _ARTIST_LINE.finditer(message):
        if any(start <= match.start() < end for start, end in spans):
            continue
        positive = protected({'positive': match[2], 'negative': ''}, 'scene', merged)['positive']
        if positive:
            references.append({'positive': positive, 'negative': '', 'characters': []})
    return references


def restore_prompt_references(result, references, original_context=None):
    if not references:
        return result
    restored = copy.deepcopy(result)
    sources = {}
    def collect(owner, source):
        slots = sources.setdefault(id(owner), (owner, {'positive': [], 'negative': []}))[1]
        for side in ('positive', 'negative'):
            if source[side]:
                slots[side].append(source[side])
    for reference in references:
        collect(restored, reference)
        for character in reference['characters']:
            if not character['positive'] and not character['negative'] and 'sent_name' not in character:
                continue
            original_matches = [i for i, c in enumerate(original_context['characters'])
                                if c['name'] == character['name']] if original_context is not None else []
            if len(original_matches) > 1:
                original_matches = [i for i in original_matches if character.get('sent_name') == '角色 ' + str(i + 1)]
                if len(original_matches) != 1:
                    raise ValueError('AI 回复未唯一对应引用角色「' + character['name'] + '」，未填入')
            if len(original_matches) == 1:
                matches = [c for c in restored['characters'] if c['source_index'] == original_matches[0]]
                if not matches and original_context.get('story') is None:
                    continue  # Explicitly omitted local roles must not be resurrected by references.
            else:
                matches = [c for c in restored['characters'] if c['name'] == character['name']]
                if not matches and 'sent_name' in character:
                    matches = [c for c in restored['characters'] if c['name'] == character['sent_name']]
            if len(matches) != 1:
                raise ValueError('AI 回复未唯一对应引用角色「' + character['name'] + '」，未填入；引用中的过滤词仍保留，请补齐角色后重试')
            matches[0]['name'] = reply_character_name(matches[0]['name'], character['name'])
            collect(matches[0], character)
    for owner, fields in sources.values():
        for side, parts in fields.items():
            if not parts:
                continue
            original = ', '.join(parts)
            keywords = split_filter_keywords(original)
            text = filter_prompt_tags(owner[side], keywords)['text']
            owner[side] = ', '.join(part for part in (text, original) if part.strip())
            if isinstance(owner.get('core', {}).get(side), str):
                owner['core'][side] = filter_prompt_tags(owner['core'][side], keywords)['text']
    renumber_character_names(restored['characters'])
    return restored


def prepare_outbound_payload(payload, settings):
    """Filter the final protocol text blocks, leaving transport and identities intact."""
    settings = validate_send_filter(settings)
    result = copy.deepcopy(payload) if settings['enabled'] else payload
    messages = result['input'] if 'input' in result else result['messages']
    snapshot, checked, changed, remaining, images = [], 0, 0, 0, 0
    for index, message in enumerate(messages):
        if message['role'] not in ('user', 'assistant'):
            continue
        filter_text = filter_outbound_editor_text if index == len(messages) - 1 and message['role'] == 'user' else filter_outbound_text
        texts = []
        if isinstance(message['content'], str):
            old = message['content']
            text = filter_text(old, settings)
            if settings['enabled']:
                message['content'] = text
            texts.append((text, filter_text))
            changed += old != text
        else:
            for block_index, block in enumerate(message['content']):
                if block['type'] in ('text', 'input_text', 'output_text'):
                    old = block['text']
                    # Only the main request block can contain the editor envelope, never attachments.
                    filter_block = filter_text if block_index == 0 else filter_outbound_text
                    text = filter_block(old, settings)
                    if settings['enabled']:
                        block['text'] = text
                    texts.append((text, filter_block))
                    changed += old != text
                elif block['type'] in ('image', 'image_url', 'input_image'):
                    images += 1
        checked += len(texts)
        if settings['enabled']:
            remaining += sum(filter_block(text, settings) != text for text, filter_block in texts)
        snapshot.append({'role': message['role'], 'texts': [text for text, _ in texts]})
    if remaining:
        raise ValueError('发送过滤复检未通过，已阻止发送；原内容未修改')
    return result, {'enabled': settings['enabled'], 'checked_blocks': checked, 'changed_blocks': changed,
                    'remaining_blocks': remaining if settings['enabled'] else None,
                    'image_count': images, 'messages': snapshot}

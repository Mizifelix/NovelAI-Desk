"""完整提示词收藏：保留原顺序、权重、空字段与全部角色。"""
import json
import re

from send_filter import _leaves, _render

BUNDLES_KEY = 'artist_style_prompts_v1'
MAX_BUNDLE = 200000


def artist_tags(positive, *, keep_artist=True):
    return _render([leaf for leaf in _leaves(positive)
                    if bool(re.match(r'artist\s*[:：]', leaf['raw'], re.I)) == keep_artist])


def prompt_bundle(value):
    if not isinstance(value, dict) or not isinstance(value.get('positive'), str) or not isinstance(value.get('negative'), str) or not isinstance(value.get('characters'), list):
        raise ValueError('完整提示词须包含 positive、negative 和 characters')
    characters = []
    for index, item in enumerate(value['characters']):
        if not isinstance(item, dict) or not all(isinstance(item.get(key), str) for key in ('positive', 'negative')):
            raise ValueError('每个角色须包含 positive 和 negative')
        name = item.get('name', '角色 ' + str(index + 1))
        if not isinstance(name, str):
            raise ValueError('角色名称须为文本')
        characters.append({'name': name, 'positive': item['positive'], 'negative': item['negative']})
    result = {'positive': value['positive'], 'negative': value['negative'], 'characters': characters}
    if len(json.dumps(result, ensure_ascii=False)) > MAX_BUNDLE:
        raise ValueError('完整提示词超过 200000 字符')
    return result


def reference_card(value, character_limit):
    """The editor sends only selected fields. Empty slots keep their original one-based IDs."""
    if not isinstance(value, dict) or value.get('purpose') not in ('style', 'full'):
        raise ValueError('请选择引用用途')
    bundle = prompt_bundle(value)
    selection = value.get('selection')
    masks = selection.get('characters') if isinstance(selection, dict) else None
    fields = {'positive', 'negative'}
    if (not isinstance(masks, list) or len(masks) != len(bundle['characters'])
            or set(selection) != fields | {'artist', 'characters'}
            or any(type(selection[key]) is not bool for key in fields | {'artist'})
            or any(not isinstance(mask, dict) or set(mask) != fields or
                   any(type(flag) is not bool for flag in mask.values()) for mask in masks)):
        raise ValueError('引用资料的字段选择与角色不一致')
    if not (selection['positive'] or selection['artist']):
        bundle['positive'] = ''
    elif selection['artist'] != selection['positive']:
        bundle['positive'] = artist_tags(bundle['positive'], keep_artist=selection['artist'])
    if not selection['negative']:
        bundle['negative'] = ''
    targets = value.get('targets', [None] * len(masks))
    if not isinstance(targets, list) or len(targets) != len(masks):
        raise ValueError('引用资料的角色映射不完整')
    modes = value.get('target_modes', [None] * len(masks))
    if not isinstance(modes, list) or len(modes) != len(targets):
        raise ValueError('引用资料的角色模式与映射不一致')
    used = set()
    for index, (owner, mask, target, mode) in enumerate(zip(bundle['characters'], masks, targets, modes), 1):
        owner['id'] = index
        for key in fields:
            if not mask[key]:
                owner[key] = ''
        mapped = value['purpose'] == 'full' and any(mask.values()) and target is not None
        if 'target_modes' in value and mode not in (('action_only', 'replace') if mapped else (None,)):
            raise ValueError('引用资料的角色模式无效')
        if not any(mask.values()):
            del owner['name']
        elif mapped:
            if type(target) is not int or not 1 <= target <= character_limit or target in used:
                raise ValueError('请确认唯一的引用角色映射，不能重复或超出模型角色上限')
            used.add(target)
            owner['target_id'] = target
            if mode is not None:
                owner['target_mode'] = mode
    if 'current_artist' in value:
        current = value['current_artist']
        if not selection['artist'] or not isinstance(current, str) or len(current) > 4000:
            raise ValueError('当前收藏的画师串无效')
        bundle['current_artist'] = {'positive': current, 'negative': ''}
    return {**bundle, 'purpose': value['purpose'], 'selection': selection}

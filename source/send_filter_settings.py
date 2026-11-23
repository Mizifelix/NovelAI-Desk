"""Independent outbound prompt filtering; never edits stored drafts or history."""
import copy
import json

from send_filter import filter_prompt_tags, split_filter_keywords


FILTER_FIELDS = ('scene_positive', 'scene_negative', 'character_positive', 'character_negative')
DEFAULT_SEND_FILTER = {'enabled': False, **dict.fromkeys(FILTER_FIELDS, '')}


def validate_send_filter(value):
    if value is None:
        return DEFAULT_SEND_FILTER.copy()
    if not isinstance(value, dict):
        raise ValueError('发送过滤设置无效')
    if set(value) == {'enabled', 'positive', 'negative', 'keywords'}:
        if any(type(value[key]) is not bool for key in ('enabled', 'positive', 'negative')) or not isinstance(value['keywords'], str):
            raise ValueError('发送过滤设置无效')
        return {'enabled': value['enabled'], **{
            field: value['keywords'] if value[field.rsplit('_', 1)[1]] else ''
            for field in FILTER_FIELDS}}
    if set(value) != {'enabled', *FILTER_FIELDS} or type(value['enabled']) is not bool or any(not isinstance(value[field], str) for field in FILTER_FIELDS):
        raise ValueError('发送过滤设置无效')
    return value.copy()


def load_send_filter(store):
    value = store.get('send_filter_v2', None)
    if value is None:
        value = store.get('send_filter', DEFAULT_SEND_FILTER)
    return validate_send_filter(value)


def _keywords(settings, field):
    return split_filter_keywords(settings[field])


def _filter_owner(owner, scope, settings):
    for side in ('positive', 'negative'):
        keywords = _keywords(settings, scope + '_' + side)
        if not keywords:
            continue
        owner[side] = filter_prompt_tags(owner[side], keywords)['text']
        # Keep the budget's existing fixed/variable split, filtering both on copies.
        if 'core' in owner and owner['core'][side] is not None:
            owner['core'][side] = filter_prompt_tags(owner['core'][side], keywords)['text']
        if 'prompt_chunks' in owner:
            for chunk in owner['prompt_chunks'][side]:
                chunk['text'] = filter_prompt_tags(chunk['text'], keywords)['text']


def filter_outbound_draft(draft, settings=None):
    settings = validate_send_filter(settings)
    result = copy.deepcopy(draft)
    if settings['enabled']:
        _filter_owner(result, 'scene', settings)
        for owner in result['characters']:
            _filter_owner(owner, 'character', settings)
    return result


def has_outbound_protection(draft, settings=None):
    settings = validate_send_filter(settings)
    if not settings['enabled']:
        return False
    for scope, owners in (('scene', [draft]), ('character', draft['characters'])):
        for owner in owners:
            for side in ('positive', 'negative'):
                if filter_prompt_tags(owner[side], _keywords(settings, scope + '_' + side))['removed']:
                    return True
    return False


def filter_outbound_context(context, settings=None):
    settings = validate_send_filter(settings)
    result = copy.deepcopy(context)
    if not settings['enabled']:
        return result
    _filter_owner(result, 'scene', settings)
    _filter_owner(result['readonly']['style'], 'scene', settings)
    for owner in [*result['characters'], *result['readonly']['characters']]:
        _filter_owner(owner, 'character', settings)
    basis = result['readonly']['basis']
    if basis is not None:
        _filter_owner(basis, 'scene', settings)
        for owner in basis['characters']:
            _filter_owner(owner, 'character', settings)
    for index, owner in enumerate(result['characters']):
        original = context['characters'][index]
        core_changed = original.get('core', {}).get('positive', '') != owner.get('core', {}).get('positive', '')
        blocks_changed = context['readonly']['characters'][index]['positive'] != result['readonly']['characters'][index]['positive']
        basis_changed = basis is not None and context['readonly']['basis']['characters'][index]['positive'] != basis['characters'][index]['positive']
        if core_changed or blocks_changed or basis_changed:
            owner['positive_fixed_protected'] = True
    return result


def filter_outbound_history(history, settings=None):
    settings = validate_send_filter(settings)
    if not settings['enabled']:
        return history
    result = copy.deepcopy(history)
    for item in result:
        if item['role'] == 'assistant':
            prompts = json.loads(item['content'])
            item['content'] = json.dumps(filter_outbound_draft(prompts, settings), ensure_ascii=False)
    return result

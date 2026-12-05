"""完整提示词收藏：保留原顺序、权重、空字段与全部角色。"""
import json

BUNDLES_KEY = 'artist_style_prompts_v1'
MAX_BUNDLE = 200000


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

"""法典图鉴 V5 收藏分区；只按来源目录分类，不改收藏原文。"""
V5_CODEXES = ('artist_nai5_personal', 'suozhang_nai5', 'suozhang_nai5_r18', 'nai5_community_pack')
CATEGORIES = (
    ('my_favorites', '我的收藏'),
    ('v5_artist', 'V5 · 画师'), ('v5_clothing', 'V5 · 服饰'), ('v5_character', 'V5 · 角色'),
    ('v5_scene', 'V5 · 场景'), ('v5_style', 'V5 · 风格'), ('v5_adult', 'V5 · 成人向'),
    ('v5_r18g', 'V5 · R18G'), ('v5_community', 'V5 · 社区图包'), ('v5_other', 'V5 · 其他'),
    ('legacy', '其他版本'), ('pending', '待分类'),
)
CATEGORY_IDS = {key for key, _ in CATEGORIES}
SECTIONS_KEY = 'artist_style_sections_v1'


def classify_entry(codex, entry):
    path = entry.get('stylePath') or entry.get('path') or []
    path = [str(part) for part in path] if isinstance(path, list) else []
    joined = ' › '.join(path)
    category = 'legacy'
    if codex in V5_CODEXES:
        category = 'v5_other'
        if codex == 'artist_nai5_personal':
            category = 'v5_artist'
        elif codex == 'suozhang_nai5_r18':
            category = 'v5_r18g' if any('r18g' in part.lower() or '重口' in part for part in path) else 'v5_adult'
        elif codex == 'nai5_community_pack':
            rating = str(entry.get('rating') or '').lower()
            if rating == 'r18g' or any('r18g' in part.lower() for part in path):
                category = 'v5_r18g'
            elif rating in ('nsfw', 'r18') or any(part.lower() in ('nsfw', 'r18', '色色') for part in path):
                category = 'v5_adult'
            else:
                category = 'v5_community'
        elif '各式服装' in path:
            category = 'v5_clothing'
        elif '人外种族' in path or '编纂者OC' in path or '人物形象' in path:
            category = 'v5_character'
        elif '编纂者常用画师组' in path:
            category = 'v5_artist'
        elif '画风搜集' in path or '各种风格' in path:
            category = 'v5_style'
        elif '各式场景' in path:
            category = 'v5_scene'
    return {'category': category, 'source_codex': codex, 'source_path': joined, 'mode': 'auto'}

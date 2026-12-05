"""Built-in, optional AI application skills shared by every prompt-editing connection."""

KEY = 'ai_enabled_skills_v1'

MANGA_STORYBOARD = '''可选技能：漫画分镜技巧。
镜头只写具体机位、朝向、景别以及该角度实际可见的内容，不写模糊的“能看到什么”。多人构图明确每个人物的上下前后、朝向、接触点和遮挡关系；镜头、环境及整体构图写在画面正面，每个人自己的位置、姿势、朝向、动作和表情写进对应人物正面，避免指代不清。
运动画面可加入合适的手写拟声、motion blur、afterimage，并在运动人物提示词中说明残影部位；没有运动时不添加。最强冲击或高潮定格画面使用突然静止、trembling lines、focus lines，去掉 motion blur 和 afterimage。表情拆成眉毛、眼睛与眼睑、嘴、脸颊、汗或泪等可画部件，不只写抽象情绪。高潮后的余韵画面去掉动作强调，只保留安静姿态、细微表情和场景反差。
这些规则只增强用户要求的画面表现，不改变题材、人物关系、事件顺序或结局。'''

CATALOG = ({'id': 'manga_storyboard', 'title': '漫画分镜技巧',
            'description': '具体镜头与站位、动作残影、高潮定格、表情部件和安静余韵',
            'instruction': MANGA_STORYBOARD},)


def normalize_selection(value):
    if not isinstance(value, list) or any(not isinstance(item, str) for item in value):
        raise ValueError('AI 技能选择无效')
    if len(value) != len(set(value)):
        raise ValueError('AI 技能不能重复选择')
    known = {item['id'] for item in CATALOG}
    if any(item not in known for item in value):
        raise ValueError('AI 技能不存在，请刷新后重选')
    return list(value)


def state(store):
    enabled = normalize_selection(store.get(KEY, []))
    return {'items': [{key: item[key] for key in ('id', 'title', 'description')} for item in CATALOG],
            'enabled': enabled}


def save(store, enabled):
    enabled = normalize_selection(enabled)
    store.put(KEY, enabled)
    return state(store)


def instructions(enabled):
    enabled = normalize_selection(enabled)
    selected = [item['instruction'] for item in CATALOG if item['id'] in enabled]
    return '' if not selected else '\n\n' + '\n\n'.join(selected)

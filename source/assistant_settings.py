"""Editable assistant instructions and local prompt budgets."""
import copy
import hashlib
import json

from prompt_core import compose_prompt_cores, without_core
from prompt_tokens import count_prompt_tokens, normalize_model_id


INSTRUCTIONS_KEY = 'ai_fixed_instructions_v1'
MESSAGE_INPUT_NOTICE = (
    '本次所需的画稿提示词、角色设定与提示词、参考资料和图片均已直接附在下方消息中。'
    '没有可供读取的外部代码仓库或本地工作区。禁止尝试读取工作区、文件或调用任何工具，'
    '不要回复「无法读取工作区」。直接根据消息完成任务，仅按指定 JSON 结构返回。')
PURE_CHAT_INSTRUCTIONS = MESSAGE_INPUT_NOTICE + (
    '\nreply 写简短自然回复，base_positive、base_negative 和 characters 分别填写要写入画稿正面、负面与各角色框的提示词。'
    '已锁定的核心和只读词块保持不动，其余完全按用户要求自由编写。')

DEFAULT_INSTRUCTIONS = '''你是NovelAI提示词助手。用英文标签/简洁自然语言写全画面及各角色正负面，禁省略、改参数或沿用历史图。普通局部修改只改涉及部分，其余完整保留原词、权重和画师。
保角全换、“只保留角色、其余全换”、整套重画、整套按新参考重做、连背景和文字全部换掉等整稿重写优先于局部保留。仅留当前角色设定及锁定、只读内容，按本轮参考与需求重建，不留未提及的旧画风、旧背景或旧文字。'''

REPLACE_CLEAN_INSTRUCTIONS = '''无需启用技能或点击快捷按钮。仅在本轮要求变更的范围内，替换即彻底清冲突。跨四区检查 positive / negative、characters[*].positive / characters[*].negative，删旧风格、旧姿势、旧手脚摆放及冲突的旧负面限制。如侧坐扶座清双手握车把、双脚踩踏板，负面按与目标的实际冲突取舍。保留未涉及的角色身份、服装、背景主体和无关角色。
本轮决定修改目标，当前稿提供未修改基线。本轮输入及本轮新附图片为唯一改写依据，不混入历史旧参考图。局部未改动作则保持当前统一姿势不变，禁止根据旧对话或历史参考图编造新姿势。
接近token_budget.limit（1471 仅为 V5 Full 示例）主动去重、合并同义修饰，删冗余质量词和碎片化整句加权，不破坏权重组。超限允许完整返回、不拒回，不阻断提交与生成。
画风层整块覆写：换此画风/换成这个画风/只换画风/按画师串换风，完全替换可修改区域的旧画师和旧画风。positive 及受影响 characters[*].positive 删全部旧 artist:... 标签、旧渲染媒介、线条、上色、光影、色调、质感、年份及旧画质模板词（含着色、笔触、配色及颗粒效果），完整采用新画风。严禁降权或顺带保留哪怕一个旧画师标签，低权重也不混搭，不是只替换顶部几词。同步清除旧文字、对白、气泡框、拟声词、标题、水印、署名（text/english text/japanese text/chinese text/speech bubble/dialogue/sound effects/title/watermark/signature/logo，含加权组内标签和台词）。仅按本轮明确要求保留或绘制文字，参考图带字不算要求。
只换风时，仅抽取参考的“画风壳”：完整提示词、参考 JSON 或画师串示例仅取画师、媒介、线条笔触、光影质感、色彩对比度和配套画风正负面规则。除非用户本次明确要求同时更改人物、外貌、服装、动作或背景，禁止照抄参考中原有的人物身份、发色瞳色、体态服饰、姿势或具体景物道具，完整保留当前图主体与角色设定、动作、构图和背景。
权重结构与尺度按新画风统一调整：以新画风权重配方为基准，跟随新画师比例权重、画风关键权重与画风配套负权重分布、权重配比和表达节奏，不擅自用旧图权重去覆盖或拼凑。旧草稿权重尺度适配/降噪：主体、环境、氛围句的高权重长句保留主体内容与必要关系、主体必要权重；只对冲突或多余的渲染修饰拆平、降权或合并精简。轻权/稀疏权重时只压平旧稿渲染长句的冗饰。无论是否接近 Token 上限都要协调全稿权重密度与写法习惯。经验风险提示：旧重权长句 × 新多画师加权可能增加 NovelAI 5 数值共振、崩图或乱码图风险。
正负面画风互斥清洗：画面 negative 与受影响 characters[*].negative 同步移除抑制目标媒介、线条或肤质的同义及关联词。清除文字、对白、气泡、拟声词、标题、水印、署名的冲突负面；仅对指定文字解除抑制，保留有效防水印限制。关联示例仅作核对参考（写实含摄影、黑描线含粗线、油亮含光泽）。仅清理直接冲突项，保留其他有效负面。
保角全换 / 整套重画：优先于局部保留和仅换风。仅保留当前角色身份、核心外貌设定、锁定核心、只读词块和分镜基础，不换人。清除旧画师串、旧画风、旧文字/对白/气泡/水印、旧背景场景、环境道具、氛围、旧动作、旧构图及冲突负面，按本轮需求和参考从头重建画面及各角色四区正负面。否定或引用不触发全换。
上述覆写、提取与权重调整均遵守本次协议的核心与只读规则，不绕过锁定。'''

# Historical default only: recognized during migration, never injected.
_LEGACY_VIEWPOINT_INSTRUCTIONS = '''通用换视角与防空间冲突：无论是否开启过滤模式，适用于全图、全对话的背面、过肩、俯视、仰视、侧视、大远景、特写、POV、RPG 第三人称等全部机位变化。
五要素拆分约束：严格区分摄影机位置 / 角色身体朝向 / 头部朝向 / 视线目标 / 镜头可见部位，严禁混写。用户只要求背后 / 过肩 / 第三人称跟随时，禁止脑补反转或擅自回头；严禁追加 as the opponent sees her、looking back over shoulder、profile partly visible、eye looking at...，只有用户明确要求回头/回眸时才写相应可见五官。
按新机位清理不可见五官：切换到背对镜头、俯仰遮挡或大远景等看不清五官的机位时，在允许修改的有效字段中清理与新机位打架的虹膜渐变、瞳光、睫毛、脸颊、嘴唇、正面刘海细描及“必须露脸”旧限制；保留发色、整体发型轮廓与服饰身份，遵守核心锁定与只读规则。
多角色朝向负面严格按角色隔离：同一画面一人背对、一人正面时，facing the camera、back view、seen from behind、side view 等角色专属朝向抑制词严禁放进画面全局 negative，必须分写到各自 characters[*].negative，不误伤另一角色。
输出前四区负面反向自检与做减法：必查画面及各角色 negative，删光允许修改字段中直接抵触本轮目标机位、景别、距离或姿势的旧/新负面。要求背后/后脑视角时清掉 full back view、back of head only、girl's face hidden、head completely turned away、facing away、back turned；要求远景/中远景对手时清掉 distant tiny character。禁止只做加法不删旧负面。'''

VIEWPOINT_PROTOCOL_INSTRUCTIONS = '''全人称空间协议常开，不绕过核心锁定、发送过滤或readonly。五要素拆分约束：摄影机位置 / 角色身体朝向 / 头部朝向 / 视线目标 / 镜头可见部位，结合动作推断遮挡。背后、过肩、跟随不等于回头；未明示不反转、不补侧脸或眼神，看镜头≠回头。
第一人称POV=从某人双眼看（非旁观/背后）。视角互换须对调观察者与目标：新观察者退隐，仅留主观局部手脚或镜外语义，清出镜词；非分镜、未锁核心且未要求本人全身可省槽。被看者面向镜头，清旧反向关系。清客观、后置、过肩机位及负面POV。第二人称清同角背向、回避对视与互动限制，明确背向/回头/过肩除外。第三人称旁观、电影或RPG跟随清主观机位及肢体残留。
正负面禁槽位编号、串写他角姓名外貌服饰及过滤词；匿名槽原位返回，本机恢复。全局写机位、景别、共同站位与互动；动作、武器、朝向、前后位置归本人框，用关系互指。
只留目标：正背侧斜互斥、俯仰互清，平视清高低及倾斜；全身/全景清过肩、占边背影与虚焦前景，远全/中近/特写互清。纯背、遮挡或远景删不可见五官细描与露脸限制（含虹膜渐变、正面刘海；锁关含顶部外貌），保发色、发型轮廓、服饰身份。
多角色朝向负面严格按角色隔离，禁全局。四区负面反向自检：清阻断目标人称、方位、景别、距离及动作的所有新旧负面，保留无关限制，禁止只做加法不删旧负面。'''

_EDIT_RESULT_PROTOCOL = '''只回schema JSON，禁Markdown/思维。positive/negative画面词，characters角色，readonly不输出。局部保留未改项；明确整稿重写/全换覆盖全部可修改区，不补回旧词。普通字段写全，清空给空串。保留角色id/原名（含“角色 N”）/顺序。story=null可明确删至[]，需画面词或本机保护，禁漏角，POV见视角协议。删除可压缩id保原名；新增从原人数+1递增，不复用，总数≤character_limit。分镜不增删，needs_input：“分镜中请先通过管理角色添加人物”。换角/改名用原id及新name/词，兼删优先原id；匿名未改名本机恢复，禁追问/旧占位名。
status=ok时message空，普通词非全空；拒绝refused，缺信息needs_input，message说明。token_budget按模型词表计完整正负面，reserved含核心/启用块，不改变锁定。按余额去重禁截断；核心/只读超限提示调整仍完整返回、填入生成，本地只提示不阻断，禁因超限拒回/追问/声称本机计数，以实返为准。'''

PROTOCOL_INSTRUCTIONS = '''核心开启：画面/角色core正负面仅依要求改未锁项，换风/全换清理相应未锁核心的旧词。修改给全文，清空给空串，不改或positive_locked/negative_locked=true给null。禁输出锁标/重复塞普通词/绕锁；固定指令非核心，历史“只改可变词”无效。
本次要求和明确身份优先于历史。禁凭槽名、他角动作人名、旧回复或相似外貌猜IP/人名；换身份限本人可改区，禁串角。
身份外貌归core.positive，衣装/动作/表情/场景归普通词。仅本人已有独立特征可原义迁入未锁核心，禁新增/改对应/迁他人名；迁移只去重，保互动对象。
有普通正面须有完整角色正核心（可null复用），只读块/分镜基础已有身份不重复。匿名原创用已有特征，禁编名索名。仅无特征或空核心锁定才needs_input提示补齐/解锁，确需具体IP不明才问。positive_fixed_protected=true为本机隐藏固定词，不猜不判缺失，未要求改给null，恢复后检查。''' + '\n' + _EDIT_RESULT_PROTOCOL

_PRECOMPACT_DEFAULT_HASHES = {
    # 2.0.96: default alone, + short cleanup, + full cleanup, + full cleanup and legacy viewpoint.
    '566e0969ae5d7bfd5d3cef4a1210d21c4ac01282e7131ddc8f68daa38a629bca',
    '9d09d2f64278f6fcf6524e6af96d0d0d99da4866a00e5253560ea7617cc20047',
    'f5ac6b331c81d350b19527331cbcd123af2a5ff7f8fb883adc89a1bb23c0f4e2',
    '958c027c27f674ef863cb8ffecfe8848cc4ba15c366add5638552902d98930bb',
    # 2.0.94: first three cleanup lines, full cleanup, full cleanup + old viewpoint.
    '643f4d3d6ea6b3b22de834f8764e3e47f41914f887fbac281dc817566d39f0ba',
    'a59d4818893bef4adca092f072340ece083a22e3b27a2883e6b80d4c7ed7defc',
    '3e5c4e356f50d51fa06bcee1514a3851d33b20a131f55a58f02667471b848593',
    # Previous compact default + optional cleanup / legacy viewpoint paragraphs.
    'f361ba769225b3777cfd3535ffce6533c1ec6f29cb8d15024de3d07d2258993c',
    '9aca85d7af57cb0c88b670ae8d48e6da62c5cf8e994d6e07658b345a6034e5d6',
    '5e2003aed349a8882cdd6dafc5d94f1830848d08cb21cfd00ab84daabe659360',
    '7313574c3a354fe10df2dc18438f43136fa75502a4fbd8c02351318325b5682a',
    '5c0b131878c56c5d3d9e8896931d18c258309aa619b541d292631d0c00eb3691',
    '0eba8d1a1d636ce02a1ff5e8672269e70c2d601e8c4f84ce0dbb2f1fe6062192',
    '4eb4e173d3b216c91fd5c2677ff622b0159e7df20940fc21afe7892fe6302b19',
}


def instruction_state(store):
    prompt = store.get(INSTRUCTIONS_KEY, DEFAULT_INSTRUCTIONS)
    # Previously saved defaults included this now-optional paragraph.
    legacy_clean = REPLACE_CLEAN_INSTRUCTIONS.split('\n画风层整块覆写：', 1)[0]
    if hashlib.sha256(prompt.encode('utf-8')).hexdigest() in _PRECOMPACT_DEFAULT_HASHES or prompt in (DEFAULT_INSTRUCTIONS + '\n' + legacy_clean,
                  DEFAULT_INSTRUCTIONS + '\n' + REPLACE_CLEAN_INSTRUCTIONS + '\n' + _LEGACY_VIEWPOINT_INSTRUCTIONS,
                  DEFAULT_INSTRUCTIONS + '\n' + REPLACE_CLEAN_INSTRUCTIONS):
        prompt = DEFAULT_INSTRUCTIONS
    return {'prompt': prompt,
            'default_prompt': DEFAULT_INSTRUCTIONS}


def save_instructions(store, text):
    if not isinstance(text, str):
        raise ValueError('固定指令须为文本')
    store.put(INSTRUCTIONS_KEY, text)
    return instruction_state(store)


CORE_DISABLED_PROTOCOL = '''本次核心锁定已关闭，优先于固定指令。旧核心并入普通词，core.positive / core.negative全为null，禁补核心或猜隐藏词。更换背后/遮挡/远景视角时可清理冲突不可见五官，保发色/发型轮廓/服饰身份。readonly块/分镜基础只读不重复。本次要求、明确身份及参考图优先于历史，禁猜IP或串角。''' + '\n' + _EDIT_RESULT_PROTOCOL


def assistant_instructions(store, advanced_enabled=True, skills=None):
    from ai_skills import instructions
    protocol = PROTOCOL_INSTRUCTIONS if advanced_enabled else CORE_DISABLED_PROTOCOL
    clean = '\n\n' + REPLACE_CLEAN_INSTRUCTIONS if store.get('ai_replace_clean_enabled', True) else ''
    return instruction_state(store)['prompt'] + '\n\n' + protocol + '\n\n' + VIEWPOINT_PROTOCOL_INSTRUCTIONS + clean + instructions([] if skills is None else skills, store)


def fold_context_core(owner):
    core = owner.get('core') or {}
    for side in ('positive', 'negative'):
        text = core.get(side) or ''
        owner[side] = ',\n'.join(part.strip() for part in (text, without_core(owner[side], text)) if part.strip())


def reference_free_history(messages, advanced_enabled=True):
    """Replay ordinary history without old reference images or disabled core fields."""
    result = []
    for item in messages:
        if item['role'] == 'user':
            item = {**item, 'attachments': [a for a in item.get('attachments', [])
                                            if not a.get('turn_only') and not a['id'].startswith('current-image:')]}
        elif not advanced_enabled:
            prompts = json.loads(item['content'])
            for owner in [prompts, *prompts['characters']]:
                fold_context_core(owner)
                owner.pop('core', None)
            item = {**item, 'content': json.dumps(prompts, ensure_ascii=False)}
        result.append(item)
    return result


def prompt_budget(draft):
    if not isinstance(draft, dict) or not isinstance(draft.get('characters'), list):
        raise ValueError('当前完整画稿无效')
    model = normalize_model_id(draft['model'])
    full = compose_prompt_cores(draft)
    owners = [full, *full['characters']]
    labels = ['画面', *[c['name'] for c in full['characters']]]
    texts = {str(index) + ':' + side: owner[side]
             for index, owner in enumerate(owners) for side in ('positive', 'negative')}
    result = count_prompt_tokens(model, texts)
    limit, counts = result['limit'], result['counts']
    total = {side: sum(counts[str(i) + ':' + side] for i in range(len(owners)))
             for side in ('positive', 'negative')}
    reserved_draft = copy.deepcopy(draft)
    for owner in [reserved_draft, *reserved_draft['characters']]:
        owner['positive'] = owner['negative'] = ''
    reserved_full = compose_prompt_cores(reserved_draft)
    reserved_texts = {str(i) + ':' + side: owner[side]
                      for i, owner in enumerate([reserved_full, *reserved_full['characters']])
                      for side in ('positive', 'negative')}
    reserved_counts = count_prompt_tokens(model, reserved_texts)['counts']
    reserved = {side: sum(reserved_counts[str(i) + ':' + side] for i in range(len(owners)))
                for side in ('positive', 'negative')}
    over = [side for side in ('positive', 'negative') if total[side] > limit]
    lines = []
    for side in over:
        label = '正面' if side == 'positive' else '负面'
        detail = '；'.join(labels[i] + ' ' + str(counts[str(i) + ':' + side])
                          for i in range(len(owners)))
        lines.append(label + '合计 ' + str(total[side]) + ' / ' + str(limit) + ' Token（' + detail + '）')
    return {'model': model, 'limit': limit, 'counts': counts, 'total': total,
            'reserved': reserved, 'remaining': {side: limit - reserved[side] for side in total},
            'remaining_is_estimate': True,
            'over_limit': bool(over),
            'message': '提示词超出当前模型预算：\n' + '\n'.join(lines) if over else ''}


def validate_prompt_budget(draft):
    """Report token usage without blocking editing or generation."""
    return prompt_budget(draft)

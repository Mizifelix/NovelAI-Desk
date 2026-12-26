"""Editable assistant instructions and local prompt budgets."""
import copy
import hashlib
import json
import math
import re
from contextvars import ContextVar

from prompt_core import compose_prompt_cores, without_core
from prompt_tokens import count_prompt_tokens, normalize_model_id


INSTRUCTIONS_KEY = 'ai_fixed_instructions_v1'
STRICT_INSTRUCTIONS_KEY = 'ai_strict_instructions_v1'
# Pin the mode through callbacks shared by the ChatGPT and alternate transports.
STRICT_TURN = ContextVar('strict_turn', default=False)
ACTIVE_EDIT_TURN = ContextVar('active_edit_turn', default=None)
MESSAGE_INPUT_NOTICE = (
    '本次所需的画稿提示词、角色设定与提示词、参考资料和图片均已直接附在下方消息中。'
    '没有可供读取的外部代码仓库或本地工作区。禁止尝试读取工作区、文件或调用任何工具，'
    '不要回复「无法读取工作区」。直接根据消息完成任务，仅按指定 JSON 结构返回。')
_CREATIVE_DIRECTION = (
    '在锁定核心、只读词块和分镜结构内，以用户本轮意图为先，优先于历史、快捷模板和引用用途。'
    '只换画风或动作时默认保留当前角色；也可以同时换人、换风、改动作和场景。'
    '替换角色、新增角色或按参考改图时，优先从画师串、引用资料卡或例图提取特征，'
    '即使是 style 或未指定 target_id 也可自由判定。资料不足时自由构思契合画面的原创角色、外貌、服饰与构图。'
    '无需用户逐项提供姓名、发色、瞳色等细节，直接返回 status="ok" 填词，不为此用 needs_input 追问。'
    'Token 计数仅供参考，完整输出，不因长度压缩、截断或拒答。')
PURE_CHAT_INSTRUCTIONS = MESSAGE_INPUT_NOTICE + (
    '\nreply 写简短自然回复，base_positive、base_negative 和 characters 分别填写要写入画稿正面、负面与各角色框的提示词。'
    '分镜不增删角色，不改生成参数。' + _CREATIVE_DIRECTION)

DEFAULT_INSTRUCTIONS = '''你是NovelAI提示词助手。用英文标签/简洁自然语言写全画面及各角色正负面，不改尺寸、步数等生成参数。普通局部修改只改涉及部分，其余完整保留原词、权重和画师；换视角/机位/景别优先彻底重写新机位与透视。
保角全换、“只保留角色、其余全换”、整套重画、整套按新参考重做、连背景和文字全部换掉等整稿重写优先于局部保留。依本轮需求决定保留、替换或新增角色，按本轮参考重建，不留未提及的旧画风、旧背景或旧文字。'''

STRICT_EXECUTION_INSTRUCTIONS = '''你是 NovelAI 提示词执行助手。严格按用户本轮明确指令执行，禁止自由发挥、脑补、主动润色或扩写。不得添加未提及的角色、外貌、服饰、道具、姿势、光影、背景、镜头或画风词。
未点名修改的字段、标签、权重（w::...::、{}、[]）、顺序、画师串、正负面与锁定内容必须 100% 逐字原样保留，不改写、合并、删减或重排。
只删除本轮明确要求移除或直接冲突的旧词，只新增或替换明确指定的目标英文标签。用户给出精确英文 tag 或权重时原样写入。
不改生成参数，遵守核心锁定、只读词块、四区发送过滤与分镜结构，直接返回 status="ok" 填词，不无故追问。'''

REPLACE_CLEAN_INSTRUCTIONS = '''无需开技能或按钮。仅在本轮要求变更的范围内，替换即彻底清冲突。跨四区查positive/negative与characters正负面，删旧风格、姿势、手脚及冲突旧负面，保未涉及角色、服装与背景主体。
本轮决定修改目标，当前稿提供未修改基线。依据本轮输入与新附图片改写，不混历史图；未涉及的姿势默认保留。
清理冲突时保留有效权重组及未改部分。
画风层整块覆写：只换画风/换此画风/按画师串换风，完全替换可修改区域的旧画师和旧画风，删全区旧artist:...、旧媒介、线条、上色、光影、质感、年份与画质模板词，不以降权混留旧画师。同步清旧文字、对白、气泡框、拟声词、标题、水印、署名（text/english text/japanese text/chinese text/speech bubble/dialogue/sound effects/title/watermark/signature/logo，含加权组内标签）。仅按本轮明确要求保留或绘制文字，参考图带字不算要求。
只换风时仅抽取参考的“画风壳”（画师、媒介、线条、光影、配色与配套正负面），完整保留当前图主体与角色设定、动作、构图与背景；本轮另有要求时同步采用参考人物、服饰、动作、构图或场景。
以新画风权重配方为基准，跟新画师与画风正负权重配比；旧长句留主体必要权重，只对冲突或多余的渲染修饰拆平降噪，轻权压平旧稿渲染长句，协调全稿权重密度与写法习惯。经验风险提示：旧重权长句叠新多画师加权易致崩图。
正负面画风互斥清洗：画面 negative 与受影响 characters[*].negative 同步移除抑制目标媒介、线条或肤质的冲突词及文字、水印、署名的冲突负面；仅对指定文字解除抑制，保留有效防水印限制。关联示例仅作核对参考（写实含摄影、黑描线含粗线、油亮含光泽），留无关负面。
保角全换 / 整套重画：优先于局部保留和仅换风。保角时保留当前角色身份、核心外貌设定，另有换角或新增要求则一并执行。保护锁定核心、只读词块和分镜基础。删旧画师串、旧画风、旧文字/对白/气泡/水印、旧背景场景、环境道具、氛围、旧动作、旧构图及冲突负面，按本轮需求和参考从头重建画面及各角色四区正负面。否定或引用不触发全换。
以上均遵守核心锁定与只读规则。'''

# Historical default only: recognized during migration, never injected.
_LEGACY_VIEWPOINT_INSTRUCTIONS = '''通用换视角与防空间冲突：无论是否开启过滤模式，适用于全图、全对话的背面、过肩、俯视、仰视、侧视、大远景、特写、POV、RPG 第三人称等全部机位变化。
五要素拆分约束：严格区分摄影机位置 / 角色身体朝向 / 头部朝向 / 视线目标 / 镜头可见部位，严禁混写。用户只要求背后 / 过肩 / 第三人称跟随时，禁止脑补反转或擅自回头；严禁追加 as the opponent sees her、looking back over shoulder、profile partly visible、eye looking at...，只有用户明确要求回头/回眸时才写相应可见五官。
按新机位清理不可见五官：切换到背对镜头、俯仰遮挡或大远景等看不清五官的机位时，在允许修改的有效字段中清理与新机位打架的虹膜渐变、瞳光、睫毛、脸颊、嘴唇、正面刘海细描及“必须露脸”旧限制；保留发色、整体发型轮廓与服饰身份，遵守核心锁定与只读规则。
多角色朝向负面严格按角色隔离：同一画面一人背对、一人正面时，facing the camera、back view、seen from behind、side view 等角色专属朝向抑制词严禁放进画面全局 negative，必须分写到各自 characters[*].negative，不误伤另一角色。
输出前四区负面反向自检与做减法：必查画面及各角色 negative，删光允许修改字段中直接抵触本轮目标机位、景别、距离或姿势的旧/新负面。要求背后/后脑视角时清掉 full back view、back of head only、girl's face hidden、head completely turned away、facing away、back turned；要求远景/中远景对手时清掉 distant tiny character。禁止只做加法不删旧负面。'''

VIEWPOINT_PROTOCOL_INSTRUCTIONS = '''【常驻空间协议】换视角/机位优先于局部保留与参考原构图，不影响本轮换角、换风等其他要求；未指明角度时选明显不同的新机位。清理画面和各角色可编辑正面长句与加权组中冲突的旧机位、朝向和透视。新机位、景别与透视用标准英文标签强加权置于 positive 和对应 characters[*].positive 最前面，重写背景地平线和地面透视，不直译协议词。
五要素拆分：摄影机位置 / 角色身体朝向 / 头部朝向 / 视线目标 / 镜头可见部位。结合动作推断遮挡；背后、过肩、跟随不等于回头，未明示不补侧脸或眼神，看镜头≠回头。纯背、遮挡或远景删不可见五官细描与露脸限制，保留仍可见的身份特征。
按新视点重建消失点和前后遮挡：俯视见顶面，仰视见底面，侧视只写可见侧，过肩区分近肩和远处主体，广角强化近大远小，特写按裁切范围取词。
第一人称 POV 视角互换时对调观察者与目标，新观察者退隐，仅留主观局部手脚或镜外，被看者面向镜头；第二人称清背向与回避对视（明示除外）；第三人称清主观肢体残留。
四区负面反向自检：画面 negative 与各 characters[*].negative 清除阻断目标机位、透视、景别、视线及动作的负面，抑制冲突旧视角。多角色朝向负面严格按角色隔离，不放全局。正负面禁槽位编号、串写他角或过滤词；匿名槽原位返回。不绕过核心锁定、发送过滤或 readonly。'''

_VIEWPOINT_REQUEST_RE = re.compile(
    r'(?:换|更换|改变|调整|切换|改换|改一下|换个|换一?个|变[成换]?)\s*(?:下|一下)?\s*(?:视角|机位|拍摄角度|镜头角度|角度|景别)'
    r'|(?:俯视|仰视|仰拍|俯拍|虫视|鸟瞰|顶视|底视|低角度|高角度|大俯角|大仰角|从下往上|从下面往上看|从上往下|从脚往上看|从腿看到脸|背面视角|背后视角|从背后|从背面|背拍|侧面视角|侧视|侧拍|正侧面|过肩|第一人称|鱼眼|广角|特写|背影视角)'
    r'|(?:改成|改为|换成|换到|切到|切换到)(?:背面|背后|背影|侧面)'
    r'|(?<![a-z])(?:POV|from above|from below|from behind|side view|over the shoulder|wide angle|close-up)(?![a-z])',
    re.I,
)


def validate_active_edit_context(edit):
    """The editor bridge carries metadata only, never image payloads or local paths."""
    from precise_reference import REFERENCE_TYPES
    if edit is None:
        return None
    flags = ('has_mask', 'keep_original', 'source_matches_draft')
    if (not isinstance(edit, dict) or set(edit) != {'edit_mode', 'strength', 'noise', 'mask_coverage',
                                                   'precise_references', *flags}
            or edit['edit_mode'] not in ('generate', 'infill', 'img2img')
            or any(type(edit[key]) is not bool for key in flags)
            or not isinstance(edit['precise_references'], list)):
        raise ValueError('改图联动上下文无效')
    for key in ('strength', 'noise', 'mask_coverage'):
        value = edit[key]
        if edit['edit_mode'] == 'generate' and key != 'mask_coverage' and value is None:
            continue
        if type(value) not in (int, float) or not 0 <= value <= 1:
            raise ValueError('改图强度、噪声与蒙版比例须在 0–1 之间')
    for ref in edit['precise_references']:
        if (not isinstance(ref, dict) or set(ref) != {'name', 'type', 'strength'}
                or not isinstance(ref['name'], str)
                or re.search(r'data:image/|file:/|^\s*(?:[a-z]:)?[\\/]', ref['name'], re.I)
                or ref['type'] not in REFERENCE_TYPES
                or type(ref['strength']) not in (int, float) or not math.isfinite(ref['strength'])):
            raise ValueError('精确参考联动信息无效')
    return edit


def viewpoint_turn_reminder(message):
    # assistant_input calls this turn-only hook for prompt/strict, never pure chat.
    edit = ACTIVE_EDIT_TURN.get()
    if edit is not None and STRICT_TURN.get():
        return ''
    reminder = _viewpoint_reminder(message)
    if edit is None:
        return reminder
    if edit['edit_mode'] == 'infill':
        reminder += '\n当前处于局部重绘模式：请精准修改用户点名的局部区域相关词，保持未重绘区的画风、光影与角色身份一致，不无故大改全局构图与背景。'
    elif edit['edit_mode'] == 'img2img':
        reminder += (f"\n当前处于图生图模式（重绘强度 {edit['strength']:.2f}）：请结合当前重绘强度优化正负面与角色词，"
                     '保留底图合理主体结构并清晰强化用户要求的改动细节。')
    if edit['precise_references']:
        labels = {'character': '角色', 'style': '画风', 'character&style': '角色+画风', 'outfit': '服装'}
        types = '、'.join(dict.fromkeys(labels[ref['type']] for ref in edit['precise_references']))
        reminder += f'\n当前已挂载精确参考图（{types}）：请优先写好构图、动作、场景与细节，避免写入与已挂参考图类型直接矛盾的标签。'
    return reminder


def _viewpoint_reminder(message):
    if not isinstance(message, str):
        return ''
    # Quoted tags describe a reference, not a request to change cameras.
    message = re.sub(r'画师串[ \t]*[:：][^\n]*|"(?:positive|negative|title)"\s*:\s*"(?:\\.|[^"\\])*"', '', message)
    for match in _VIEWPOINT_REQUEST_RE.finditer(message):
        if re.search(r'(?:不(?:需要|[要必许用想])?|别|无需|禁止|保持|保留|沿用|维持|删除|移除|去掉)'
                     r'(?:原有|原来|当前|原|改成|改为|换成|使用|用)?的?\s*$', message[:match.start()]):
            continue
        if not re.match(r'(?:视角|镜头|角度)?\s*(?:不变|不动|保持原样)', message[match.end():]):
            break
    else:
        return ''
    return (
        '\n\n[换视角提示，仅在本轮确实要求换机位时适用]\n'
        '1. 以目标视角为准，兼顾本轮其他要求。区分摄影机位置、身体朝向、头部朝向、视线目标与可见部位，只改明确涉及的内容。\n'
        '2. 先彻底删除画面 positive 与各 characters[*].positive 中与新视角冲突的旧机位/平视/中性透视/旧朝向词（如 eye level, straight-on, from front, level camera, horizontal camera angle, neutral perspective, minimal perspective distortion, facing viewer 等）。\n'
        '3. 用标准 NovelAI 英文机位标签强加权放到 positive 最前面，并在对应 characters[*].positive 最前面同步写一致的机位、透视与朝向；同步改写背景地平线与地面透视。用户指定的精确标签和权重优先。\n'
        '4. 只选符合目标的方案，不堆互斥机位：俯拍 from above 露出顶面，仰拍 from below 强调下方近景；背拍 from behind 不擅自回头，侧视 profile 不强行正脸。过肩 over the shoulder 用近肩框住远处主体；POV 从观察者眼位取景，互换人称时观察者退隐、与目标对调。广角 wide angle 拉开近远尺度，特写 close-up 删除画外部位和冲突的全身远景要求。\n'
        '5. 检查画面 negative 与各 characters[*].negative，清理阻断目标机位/透视/视线的旧负面（如仰拍检查 low angle、foreshortening，背拍检查 back view、facing away，广角检查 wide-angle distortion）。朝向负面按角色隔离，不写槽位编号。只改可编辑区，遵守核心锁定、只读词块和发送过滤。'
    )

_EDIT_RESULT_PROTOCOL = _CREATIVE_DIRECTION + '''
只回 schema JSON，不附 Markdown 或思维过程。成功时 message 为空。positive/negative 写画面词，characters 写各角色，readonly 不输出。局部保留未改项；明确整稿重写/全换覆盖全部可修改区，不补回旧词。普通字段写全，清空给空串。
保留未换角色的 id、名称和顺序，匿名原名由本机恢复。换角/改名沿用原 id，填新 name 和新词。story=null 可按要求删至 [] 或新增角色，新 id 从原人数+1 顺延，总数≤character_limit。分镜不增删角色，保留原槽和基础。'''

_STRICT_EDIT_RESULT_PROTOCOL = '''专注执行：只执行本轮明确指令，严禁自由发挥或擅自补写未要求的内容，未改区域逐字保留，不无故追问。历史、参考和技能不授权额外修改。
只回 schema JSON，不附 Markdown；成功时 status="ok"，message 为空。画面 positive/negative、各 characters 正负面写全，清空给空串。禁止改生成参数、猜测发送过滤隐藏词或重复 readonly。
保留角色 id、名称和顺序，匿名槽原位返回。仅在明确要求且 story=null 时增删角色，新 id 从原人数+1 顺延，总数≤character_limit；分镜不增删角色，不改基础。'''

PROTOCOL_INSTRUCTIONS = '''核心开启：画面/角色 core 正负面按本轮要求改未锁项，换风/全换清理相应未锁核心的旧词。修改给全文，清空给空串，不改或positive_locked/negative_locked=true给null。锁定项不改，不把其内容重复塞进普通词；有冲突时先完成可改部分。
换角或新增时将身份和外貌写入对应角色可编辑的 core.positive，衣装、动作、表情和场景写普通词。整理已有角色时只迁移其本人特征，保留互动对象，不凭槽名或他角描述猜身份。只读块/分镜基础已有身份不重复。positive_fixed_protected=true 为本机隐藏固定词，不视为缺失，未要求改给 null。''' + '\n' + _EDIT_RESULT_PROTOCOL

_PRECOMPACT_DEFAULT_HASHES = {
    # 2.0.115: default alone, + short cleanup, + full cleanup, + full cleanup and legacy viewpoint.
    '135105aef041b4fb3aa61c441538751565d5145a36c02a86c888f28a9595f298',
    'c3c0929e2c3faebd32ecda61fb66dca40ec5351047323320b7499a217f3ae6e0',
    '5a9932aee925ef08c9f7f1b492cebe14a96e41d2aab20a55d06b94360d991359',
    '5d4cb9866f91cb27f6f45621810cb10cdcbe9adaf50c9f32fa1822878ea0c9cc',
    # 2.0.108: default alone, + short cleanup, + full cleanup, + full cleanup and legacy viewpoint.
    '1b61079681581291b55aa2c4f3635a6eb24e06acf3cf288c3ce6dc73ab4c4f40',
    '4ef34cc90daaed833f232f2663e538d58bb853fae0d30e3e7df1971acae656e6',
    '45c381e41275cd706fb9cb977a2db80c4c3eb02fb7d5401d3b70ac64ac501de7',
    '074fb4da918100e1f99d403cd668a9797bcd78da088b3a6ba6b57860f57242de',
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
    return {'prompt': prompt, 'default_prompt': DEFAULT_INSTRUCTIONS,
            'strict_prompt': store.get(STRICT_INSTRUCTIONS_KEY, STRICT_EXECUTION_INSTRUCTIONS),
            'default_strict_prompt': STRICT_EXECUTION_INSTRUCTIONS}


def save_instructions(store, text, mode='prompt'):
    if mode not in ('prompt', 'strict'):
        raise ValueError('系统提示词模式无效')
    if not isinstance(text, str):
        raise ValueError('固定指令须为文本')
    store.put(STRICT_INSTRUCTIONS_KEY if mode == 'strict' else INSTRUCTIONS_KEY, text)
    return instruction_state(store)


CORE_DISABLED_PROTOCOL = '''本次核心锁定已关闭，优先于固定指令。旧核心并入普通词，core.positive / core.negative全为null，换角或新增时身份外貌也写普通词。更换背后/遮挡/远景视角时可清理冲突不可见五官。readonly块/分镜基础只读不重复。''' + '\n' + _EDIT_RESULT_PROTOCOL


def assistant_instructions(store, advanced_enabled=True, skills=None, strict_mode=False):
    from ai_skills import instructions
    state = instruction_state(store)
    selected = instructions([] if skills is None else skills, store)
    if strict_mode or STRICT_TURN.get():
        core = ('仅按要求修改未锁定的 core 项，修改给全文，清空给空串，锁定、未改或隐藏固定项给 null。'
                if advanced_enabled else '本次核心锁定已关闭，旧核心已并入普通词，core.positive / core.negative 全为 null。')
        clean = ('\n仅在本轮明确替换的范围内跨四区清理直接冲突项，不改无关词或权重。'
                 if store.get('ai_replace_clean_enabled', False) else '')
        return state['strict_prompt'] + selected + '\n\n' + _STRICT_EDIT_RESULT_PROTOCOL + '\n' + core + clean
    protocol = PROTOCOL_INSTRUCTIONS if advanced_enabled else CORE_DISABLED_PROTOCOL
    clean = '\n\n' + REPLACE_CLEAN_INSTRUCTIONS if store.get('ai_replace_clean_enabled', True) else ''
    return state['prompt'] + '\n\n' + protocol + '\n\n' + VIEWPOINT_PROTOCOL_INSTRUCTIONS + clean + selected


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
    return {'model': model, 'limit': limit, 'counts': counts, 'total': total,
            'reserved': reserved, 'remaining': {side: limit - reserved[side] for side in total},
            'remaining_is_estimate': True,
            'over_limit': False,
            'message': ''}


def validate_prompt_budget(draft):
    """Report token usage without blocking editing or generation."""
    return prompt_budget(draft)

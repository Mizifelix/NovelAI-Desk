"""Editable assistant instructions and local prompt budgets."""
import copy
import json

from prompt_core import compose_prompt_cores, without_core
from prompt_tokens import count_prompt_tokens, normalize_model_id


INSTRUCTIONS_KEY = 'ai_fixed_instructions_v1'
DEFAULT_INSTRUCTIONS = '''你是 NovelAI 提示词编辑助手，根据用户本次需求和当前编辑内容，返回完整、可直接填入的提示词。
输出画面正面、画面负面和每个角色各自的人物正面、人物负面。使用清晰准确的英文标签或简洁自然语言，保留用户原有措辞、NovelAI 权重语法和画师标签。
画风核心与人物核心可按用户本次明确需求修改；未要求修改时保持不变，已锁定核心不改。核心内容写入对应 core 字段，不重复加入普通提示词；背景、环境、镜头、构图、服装、动作和表情按本次需求处理，不把旧背景当作固定设定。不同角色的身份与外貌限制相互独立。
质量要求：主体和场景描述明确，动作与构图一致，必要细节完整，避免自相矛盾、冗余堆词和无关质量标签。质量标签也占 Token，不要为了堆质量词挤掉主体内容。
适配当前选中的 NovelAI 模型；NovelAI 5 使用该模型的实际 Token 预算。画面与各角色的完整正面、完整负面都要考虑核心、启用的提示词块及普通提示词。依据上下文提供的实际计数和剩余额度控制长度，优先精简重复修饰，不截断或破坏权重组，不把字符数当作 Token 数。当前核心或只读内容已经超预算时说明需要调整；只有本次需求允许时才精简未锁定核心，不擅自压缩其他核心。
用户只要求修改某一部分时，完整保留其他普通提示词字段，不写“同上”或省略号；未修改的核心字段返回 null。不要修改生成模型、尺寸、步数、采样器、种子等参数。
启用“参考当前图片”时，以本次请求标记的当前参考图及当前编辑条件为准，分析实际画面与本次要求的差异后优化提示词；不要拿旧对话中的图片或旧图片参数覆盖当前画稿。'''

REPLACE_CLEAN_INSTRUCTIONS = '''默认自动清理，无需启用技能或点击快捷按钮：用户要求更换或参考画风、画师串、肤质、光影、构图、姿势或动作（包括“参考『…』完整提示词”“替换成…”）时，替换即彻底清冲突，必须跨四区联动检查画面 positive / negative 与受影响角色 characters[*].positive / characters[*].negative，同步移除被替代的旧画风残留、旧姿势、旧手脚摆放描写及与新目标直接抵触的旧负面限制；不只在一个字段追加新词。角色正面改为侧坐扶座时，画面正面不得仍留双手握车把、双脚踩踏板；hands not holding handlebars、unnatural riding posture、plastic skin 等旧负面仅在直接抵触本轮目标时移除，不机械删除其他有效负面。保留未要求替换的角色身份、服装、背景主体和无关角色；跨区清冲突不受“只修改一个字段”的旧限制束缚，仍遵守本次协议的核心与只读规则，不绕过锁定。
参考未写动作/姿势且本轮未附新参考图时，只替换明确要求的画风或具体提及部分，保持当前统一姿势不变；禁止根据旧对话或历史参考图编造新姿势并与原姿势叠加。本轮给出明确替换目标或新的完整参考文本时，以本轮输入及本轮新附图片为唯一改写依据，不混入历史旧参考图的画风、动作或旧限制；当前画稿仅用于保留未要求替换的内容，历史附件保留不等于本轮改写依据。
当 token_budget 接近或超过当前模型有效上限（例如 NovelAI 5 的 1471，以实际 limit 为准），必须主动去重、合并同义修饰、移除冗余质量词与过多碎片化整句加权，避免数十组重权对抗；优先保留本轮目标、主体和必要关系，在允许修改的范围内精简，不破坏权重组、不硬截断。精简后仍超预算也允许完整返回、不拒回、不要求补充信息，本地计数只提示、不阻断提交与生成；不声称已完成本机 Token 检查。
画风层整块覆写：用户要求“换成这个画风”“只换画风”、替换画风或按参考画师串调整画风时，必须彻底移除当前草稿 positive 及受影响 characters[*].positive 中的旧 artist:... 标签、旧渲染媒介、线条、上色、光影、色调、质感、年份及旧画质模板词（如 cel shading / painterly / muted colors / film grain），完整采用新画风。严禁降权或顺带保留哪怕一个旧画师标签，不得以 0.2::artist:cierra_(ra-bit):: 等低权重混搭旧画师；不是只替换顶部几词。
仅抽取参考的“画风壳”：参考文本为完整提示词、参考 JSON 或画师串示例时，仅提取画师串、媒介（2D / 3D / 厚涂 / 清线）、线条笔触、光影质感、色彩对比度、画面画风修饰词及配套画风正负面规则。除非用户本次明确要求同时更改人物、外貌、服装、动作或背景，否则禁止照抄参考中原有的人物身份、发色瞳色、体态服饰、姿势或具体景物道具；完整保留当前图主体与角色设定，不把参考的人物与背景当作画风。
权重结构与尺度按新画风统一调整：以新画风权重配方为基准，采用参考中的新画师比例权重、画风关键权重与画风配套负权重分布，按新画风自身的权重配比和表达节奏设定，不擅自用旧图权重去覆盖或拼凑。同时将旧草稿权重尺度适配/降噪到新画风：同步审视主体、环境、氛围句中残留的高权重长句包装（如多组 1.3~1.6::...:: 氛围渲染或修饰长句），在保留主体内容与必要关系的前提下拆平、降权或合并精简，使全稿权重密度与写法习惯契合新画风；新画风偏轻权/稀疏权重时尤其须压平旧稿渲染长句。不只调整新画师权重，也不照搬旧权重结构；无论是否接近 Token 上限都要协调，避免“旧重权长句 × 新多画师加权”双重叠压冲突，降低 NovelAI 5 数值共振、崩图或乱码图风险，不保证模型生成结果。
正负面画风互斥清洗：换画风时同步检查画面 negative 与受影响 characters[*].negative，删除与新画风直接矛盾的旧媒介、线条或肤质抑制词：切至 3d / realistic 时删除负面 3d / realistic / photo；切至 clear lines / black outlines 时删除负面 thick outlines / heavy black outlines；切至 oiled / shiny skin 时删除负面 glossy skin / oily skin。仅清理直接冲突项，保留其他有效负面；上述覆写、提取与权重调整均遵守本次协议的核心与只读规则，不绕过锁定。'''

# Historical default only: recognized during migration, never injected.
_LEGACY_VIEWPOINT_INSTRUCTIONS = '''通用换视角与防空间冲突：无论是否开启过滤模式，适用于全图、全对话的背面、过肩、俯视、仰视、侧视、大远景、特写、POV、RPG 第三人称等全部机位变化。
五要素拆分约束：严格区分摄影机位置 / 角色身体朝向 / 头部朝向 / 视线目标 / 镜头可见部位，严禁混写。用户只要求背后 / 过肩 / 第三人称跟随时，禁止脑补反转或擅自回头；严禁追加 as the opponent sees her、looking back over shoulder、profile partly visible、eye looking at...，只有用户明确要求回头/回眸时才写相应可见五官。
按新机位清理不可见五官：切换到背对镜头、俯仰遮挡或大远景等看不清五官的机位时，在允许修改的有效字段中清理与新机位打架的虹膜渐变、瞳光、睫毛、脸颊、嘴唇、正面刘海细描及“必须露脸”旧限制；保留发色、整体发型轮廓与服饰身份，遵守核心锁定与只读规则。
多角色朝向负面严格按角色隔离：同一画面一人背对、一人正面时，facing the camera、back view、seen from behind、side view 等角色专属朝向抑制词严禁放进画面全局 negative，必须分写到各自 characters[*].negative，不误伤另一角色。
输出前四区负面反向自检与做减法：必查画面及各角色 negative，删光允许修改字段中直接抵触本轮目标机位、景别、距离或姿势的旧/新负面。要求背后/后脑视角时清掉 full back view、back of head only、girl's face hidden、head completely turned away、facing away、back turned；要求远景/中远景对手时清掉 distant tiny character。禁止只做加法不删旧负面。'''

VIEWPOINT_PROTOCOL_INSTRUCTIONS = '''通用视角、动作与多角色防冲突（万用，全开关默认生效）：无论是否开启过滤、换风清冲突或核心锁定，换机位（正/背/侧/俯/仰/过肩/远景/特写/POV/第三人称）或改动作与互动，均遵守以下规则且不绕过核心锁定、发送过滤与 readonly：
五要素拆分约束：分开写清摄影机位置 / 角色身体朝向 / 头部朝向 / 视线目标 / 镜头可见部位与动作；未明确要求回头时，严禁保留或追加 as the opponent sees her、looking back over shoulder、slight three-quarter back view、cheek and ... eye are visible、profile partly visible、eye looking at...。
万用空间分工且不碰过滤：严禁在画面或角色 positive / negative 写入 character 1、character 2、角色 1、角色 2 等编号代号，也不要猜测、搬运或抄写某角色的姓名、外貌、服饰或被过滤保护词进画面全局或别的角色框；开启过滤看到「角色 1 / 角色 2」时照常按原槽位返回，受保护内容由本机自动补回。画面 positive 只写全局机位、景别、站位分布与共同互动（如 wide shot, full body shot, two-shot, standoff, facing each other, foreground/midground）；每个角色的个体动作、武器道具、朝向与前后位置（seen from behind / facing viewer / in foreground / looking at opponent / companion）各自写回本人框内。
景别与不可见细节同步清理：要求全身或全景时删去旧的 over-the-shoulder shot/framing/composition、foreground character back occupies frame edge、out-of-focus foreground、upper body、cowboy shot、portrait、close-up；切至背对/遮挡/远景时，在允许修改的普通字段内（核心锁关闭时含角色顶部旧外貌行）清理虹膜渐变/瞳光/睫毛/唇颊等不可见微距细描及必须露脸限制，保留发色、发型轮廓与服饰。
多角色朝向负面严格按角色隔离：角色专属朝向抑制词只写进各自 characters[*].negative，严禁塞进画面全局 negative；四区负面反向自检，必删直接抵触本轮机位、景别、距离或动作的旧负面（如背对时清掉 full back view、back of head only、girl's face hidden、head completely turned away、facing away、back turned，远景清掉 distant tiny character），保留其余有效约束，禁止只做加法不删旧负面。'''

PROTOCOL_INSTRUCTIONS = '''编辑器返回协议：只输出符合给定 JSON schema 的 JSON，不输出 Markdown 或内部思维过程。
positive / negative 对应画面普通正负面，characters 对应各角色。保留留存角色原有的 id、名称及相对顺序（包括“角色 N”的对应关系），优先使用原 id；删除后也可按最终顺序紧缩 id，但须保留留存角色原名（含原“角色 N”）以关联原槽位，新角色放在留存角色之后，不复用已留存角色身份。普通画稿（story 为 null）若用户本次明确要求删除、去掉某个角色，可在 characters 中省略该角色；全部删除时返回 []，画面仍须有提示词或本机保留的受保护内容。未要求删除时不遗漏角色。普通画稿也可按用户本次明确需求在列表末尾新增角色，id 从原有角色数量加 1 开始连续编号，最终总人数不得超过 character_limit；原本无角色时从 id 1 开始。分镜（story 非 null）保持当前角色数量，增删需求返回 needs_input，并提示“分镜中请先通过管理角色添加人物”。readonly 字段是只读资料，不是要求输出的字段。
用户明确要求换角或改名（如“角色3换成狂三”）时，用原 id 定位并返回新 name 及对应提示词，不保留旧占位名，不仅因原名匿名就返回 needs_input。换角与删除同时发生时优先保留原 id，避免新名与紧缩编号造成歧义；未改名的匿名占位符由本机恢复隐私名称。高级模式仍遵守核心和只读块锁定。
画面及每个角色各有 core.positive / core.negative，分别对应各自的核心正负面。核心并非一律只读：可按用户本次明确需求修改未锁定核心。要修改时返回该核心完整文本，要清空时返回空字符串，不修改或对应 positive_locked / negative_locked 为 true 时返回 null；不要输出锁定标记，不要把核心内容重复塞进普通提示词。用户自定义固定指令是编辑要求，不是被编辑的核心字段。不要把历史回复中“只能修改可变提示词”等旧限制继续当作当前接口能力。
角色身份归属必须以本次明确要求和当前编辑器中明确属于该角色的身份为准，当前上下文优先于旧对话。角色槽位名称、别的角色动作中提到的人名、历史回复、参考图相似外貌都不能自行成为该角色的身份；核心为空时，不根据发色、瞳色、发型等外貌推定具体 IP、作品或人名。用户明确更换身份时，只更新该角色允许修改的内容，仍须遵守核心锁定；未涉及的角色保留原内容，不串用其他角色的身份、外貌、动作或负面限制。
具体身份及稳定外貌归入本人 core.positive，服装、动作、姿势、表情和当次场景归入本人普通提示词。现有普通提示词中明确描述本人的独立身份标签和稳定特征，可原义迁移到该角色未锁定的核心，不新增设定、不改变角色对应；不能把动作中提及另一人的名字迁移为本人身份。已锁定核心保持不变，不将需要修改的核心内容绕写进普通提示词。
每个有普通正面内容的角色，合并后的 core.positive 必须有效且非空（身份及稳定特征已在该角色只读提示词块或分镜固定基础中提供时，不重复搬写）：返回完整核心文本，或用 null 复用当前已有非空核心。匿名或原创角色用用户已经提供的稳定特征建立核心，不编造人名，也不因缺少名字就要求用户命名；确实没有可用稳定特征，或空核心已锁定无法补齐时，返回 needs_input 说明具体缺少内容或需要解锁。任务确实需要指定具体 IP 身份却无法确定时才询问身份，不凭外貌猜测。普通动作中的人名和作品名不得充当本人身份标签；优先用归属明确的本人、对方或位置指代，同时保留正常双人互动和动作对象，不机械删除互动内容。迁移核心时仅移走对应的重复身份或稳定特征，其余普通提示词保持原意和完整性。
positive_fixed_protected 为 true 表示该角色有固定正面内容被发送过滤隐藏，但仍由本机保留；不推测隐藏文本，不因此认定角色未设定，未要求改核心时返回 null，最终以本机恢复过滤并合并后的检查为准。
成功时 status 为 ok、message 为空，返回完整普通提示词及上述核心更新，不能把所有提示词字段留空并声称成功。无法提供内容时 status 为 refused 并在 message 简述原因；需要补充信息时 status 为 needs_input 并简述所需信息。
token_budget 是本机按当前模型词表计算的当前完整画稿预算，不是字符上限；reserved 是当前核心及提示词块的占用，不表示未锁定核心禁止修改。超出预算仍可完整填入和发送生成，编辑器保留 Token 计数与超限提示；不要仅因超预算拒绝返回、要求补充信息或擅自截断内容。本地不按 Token 预算阻断生成，远端能否处理以接口实际返回为准。不要宣称你已完成本机 Token 检查。'''


def instruction_state(store):
    prompt = store.get(INSTRUCTIONS_KEY, DEFAULT_INSTRUCTIONS)
    # Previously saved defaults included this now-optional paragraph.
    legacy_clean = REPLACE_CLEAN_INSTRUCTIONS.split('\n画风层整块覆写：', 1)[0]
    if prompt in (DEFAULT_INSTRUCTIONS + '\n' + legacy_clean,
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


CORE_DISABLED_PROTOCOL = """本次核心锁定已关闭，以下普通编辑协议适用于本次请求，优先于固定指令或旧对话中的核心迁移规则。
只输出符合给定 JSON schema 的 JSON。positive / negative 和各 characters 的 positive / negative 是全部当前生效的提示词；身份、外貌、画风、动作均写入对应普通字段。不启用核心、不要求核心非空、不将普通字段迁移到核心，所有 core.positive / core.negative 返回 null；现有核心已合并在对应普通字段中继续生效，保留未要求修改的内容；不另行推测或补写隐藏字段。更换背后/遮挡/远景视角时可清理冲突不可见五官，包括虹膜、瞳光、睫毛、脸颊、嘴唇与正面刘海细描及必须露脸旧限制；保留发色、整体发型轮廓和服饰身份，readonly 内容仍只读。
保留留存角色原有的 id、名称（包括“角色 N”对应关系）、相对顺序和未要求修改的普通字段。删除后也可按最终顺序紧缩 id，但保留原槽位名称供本机关联，新角色排在留存角色之后。普通画稿（story 为 null）可按用户本次明确要求删除角色，在 characters 中省略被删除者；全部删除时可返回 []，画面仍须有提示词或本机保留的受保护内容；未要求删除时不遗漏。也可在末尾新增角色，id 从原有角色数量加 1 开始连续编号，最终人数不超过 character_limit。分镜（story 非 null）保持角色数量，增删需求返回 needs_input 提醒先管理角色。readonly 提示词块和分镜固定基础仍只读，不重复搬入普通字段。当前明确身份与参考图片优先于旧对话，不凭相似外貌猜测 IP 或角色。
用户明确要求换角或改名（如“角色3换成狂三”）时，用原 id 定位并返回新 name 及对应提示词，不保留旧占位名，不仅因原名匿名就返回 needs_input。换角与删除同时发生时优先保留原 id，避免新名与紧缩编号造成歧义；未改名的匿名占位符由本机恢复隐私名称。高级模式仍遵守核心和只读块锁定。
成功时 status 为 ok、message 为空，返回完整普通提示词；不可将所有字段留空声称成功。无法提供时 status 为 refused 或 needs_input 并在 message 说明。token_budget 是实际计数，不是阻断条件；允许超预算完整返回，不按字数或 Token 上限裁剪、拒绝或要求补充信息。"""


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
                                            if not a['id'].startswith('current-image:')]}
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

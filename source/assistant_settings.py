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

PROTOCOL_INSTRUCTIONS = '''编辑器返回协议：只输出符合给定 JSON schema 的 JSON，不输出 Markdown 或内部思维过程。
positive / negative 对应画面普通正负面，characters 对应各角色。完整保留当前已有角色的 id、名称和顺序，不遗漏、不重排，也不用新角色占用已有角色的位置。普通画稿（story 为 null）可按用户本次明确需求在列表末尾新增角色，id 从已有角色数量加 1 开始连续编号，总人数不得超过 character_limit；无角色时从 id 1 开始。分镜（story 非 null）保持当前角色数量，新增需求返回 needs_input，并提示“分镜中请先通过管理角色添加人物”。readonly 字段是只读资料，不是要求输出的字段。
画面及每个角色各有 core.positive / core.negative，分别对应各自的核心正负面。核心并非一律只读：可按用户本次明确需求修改未锁定核心。要修改时返回该核心完整文本，要清空时返回空字符串，不修改或对应 positive_locked / negative_locked 为 true 时返回 null；不要输出锁定标记，不要把核心内容重复塞进普通提示词。用户自定义固定指令是编辑要求，不是被编辑的核心字段。不要把历史回复中“只能修改可变提示词”等旧限制继续当作当前接口能力。
角色身份归属必须以本次明确要求和当前编辑器中明确属于该角色的身份为准，当前上下文优先于旧对话。角色槽位名称、别的角色动作中提到的人名、历史回复、参考图相似外貌都不能自行成为该角色的身份；核心为空时，不根据发色、瞳色、发型等外貌推定具体 IP、作品或人名。用户明确更换身份时，只更新该角色允许修改的内容，仍须遵守核心锁定；未涉及的角色保留原内容，不串用其他角色的身份、外貌、动作或负面限制。
具体身份及稳定外貌归入本人 core.positive，服装、动作、姿势、表情和当次场景归入本人普通提示词。现有普通提示词中明确描述本人的独立身份标签和稳定特征，可原义迁移到该角色未锁定的核心，不新增设定、不改变角色对应；不能把动作中提及另一人的名字迁移为本人身份。已锁定核心保持不变，不将需要修改的核心内容绕写进普通提示词。
每个有普通正面内容的角色，合并后的 core.positive 必须有效且非空（身份及稳定特征已在该角色只读提示词块或分镜固定基础中提供时，不重复搬写）：返回完整核心文本，或用 null 复用当前已有非空核心。匿名或原创角色用用户已经提供的稳定特征建立核心，不编造人名，也不因缺少名字就要求用户命名；确实没有可用稳定特征，或空核心已锁定无法补齐时，返回 needs_input 说明具体缺少内容或需要解锁。任务确实需要指定具体 IP 身份却无法确定时才询问身份，不凭外貌猜测。普通动作中的人名和作品名不得充当本人身份标签；优先用归属明确的本人、对方或位置指代，同时保留正常双人互动和动作对象，不机械删除互动内容。迁移核心时仅移走对应的重复身份或稳定特征，其余普通提示词保持原意和完整性。
positive_fixed_protected 为 true 表示该角色有固定正面内容被发送过滤隐藏，但仍由本机保留；不推测隐藏文本，不因此认定角色未设定，未要求改核心时返回 null，最终以本机恢复过滤并合并后的检查为准。
成功时 status 为 ok、message 为空，返回完整普通提示词及上述核心更新，不能把所有提示词字段留空并声称成功。无法提供内容时 status 为 refused 并在 message 简述原因；需要补充信息时 status 为 needs_input 并简述所需信息。
token_budget 是本机按当前模型词表计算的当前完整画稿预算，不是字符上限；reserved 是当前核心及提示词块的占用，不表示未锁定核心禁止修改。超出预算仍可完整填入和发送生成，编辑器保留 Token 计数与超限提示；不要仅因超预算拒绝返回、要求补充信息或擅自截断内容。本地不按 Token 预算阻断生成，远端能否处理以接口实际返回为准。不要宣称你已完成本机 Token 检查。'''


def instruction_state(store):
    return {'prompt': store.get(INSTRUCTIONS_KEY, DEFAULT_INSTRUCTIONS),
            'default_prompt': DEFAULT_INSTRUCTIONS}


def save_instructions(store, text):
    if not isinstance(text, str):
        raise ValueError('固定指令须为文本')
    store.put(INSTRUCTIONS_KEY, text)
    return instruction_state(store)


CORE_DISABLED_PROTOCOL = """本次高级提示词已关闭，以下普通编辑协议适用于本次请求，优先于固定指令或旧对话中的核心迁移规则。
只输出符合给定 JSON schema 的 JSON。positive / negative 和各 characters 的 positive / negative 是全部当前生效的提示词；身份、外貌、画风、动作均写入对应普通字段。不启用核心、不要求核心非空、不将普通字段迁移到核心，所有 core.positive / core.negative 返回 null；现有核心已合并在对应普通字段中继续生效，保留未要求修改的内容；不另行推测或补写隐藏字段。
完整保留当前已有角色的 id、名称、顺序和未要求修改的普通字段。普通画稿可按用户明确需求在末尾新增角色，id 连续且不超过 character_limit；分镜保持角色数量，确需新增才返回 needs_input 提醒先管理角色。readonly 提示词块和分镜固定基础仍只读，不重复搬入普通字段。当前明确身份与参考图片优先于旧对话，不凭相似外貌猜测 IP 或角色。
成功时 status 为 ok、message 为空，返回完整普通提示词；不可将所有字段留空声称成功。无法提供时 status 为 refused 或 needs_input 并在 message 说明。token_budget 是实际计数，不是阻断条件；允许超预算完整返回，不按字数或 Token 上限裁剪、拒绝或要求补充信息。"""


def assistant_instructions(store, advanced_enabled=True, skills=None):
    from ai_skills import instructions
    protocol = PROTOCOL_INSTRUCTIONS if advanced_enabled else CORE_DISABLED_PROTOCOL
    return instruction_state(store)['prompt'] + '\n\n' + protocol + instructions([] if skills is None else skills)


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

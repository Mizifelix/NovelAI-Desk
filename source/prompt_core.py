import copy
import json
import re

from prompt_chunks import compose_chunk_side, chunk_protected_view, validate_chunk_change, validate_owner_chunks, chunks

SIDES = ('positive', 'negative')


def core_units(text):
    stack, ranges = [], []
    for match in re.finditer(r'[-+]?\d+(?:\.\d+)?::|::|[{}\[\]()]', text):
        token = match.group()
        if token == '::':
            if stack and stack[-1][0] == 'weight':
                ranges.append((stack.pop()[1], match.end()))
        elif token.endswith('::'):
            stack.append(('weight', match.start()))
        elif token in '{[(':
            stack.append((token, match.start()))
        elif stack and stack[-1][0] == {'}': '{', ']': '[', ')': '('}[token]:
            ranges.append((stack.pop()[1], match.end()))
    ranges.extend((start, len(text)) for _, start in stack)
    parts, start = [], 0
    for match in re.finditer(r'[,，\n]', text):
        if any(a <= match.start() < b for a, b in ranges):
            continue
        parts.append((text[start:match.start()], text[start:match.end()]))
        start = match.end()
    parts.append((text[start:], text[start:]))
    return parts


def core_atoms(text):
    plain = re.sub(r'[-+]?\d+(?:\.\d+)?::|::|[{}\[\]]', '', text)
    return [re.sub(r'\s+', ' ', part.strip().lower()) for part in re.split(r'[,，\n]', plain) if part.strip()]


def without_core(value, core):
    if not core.strip():
        return value
    known = set(core_atoms(core))
    parts = core_units(value)
    kept = [part for part in parts if not core_atoms(part[0]) or not all(t in known for t in core_atoms(part[0]))]
    return value if len(kept) == len(parts) else re.sub(r'[,，]\s*$', '', ''.join(raw for _, raw in kept).strip())


def core_conflict_source(owner, side, terms):
    label = '正面' if side == 'positive' else '负面'
    sources = []
    if set(terms) & set(core_atoms(owner.get('core', {}).get(side, ''))):
        sources.append('核心' + label)
    for chunk in chunks(owner, side):
        if chunk['enabled'] and chunk['locked'] and set(terms) & set(core_atoms(chunk['text'])):
            sources.append('锁定块「' + chunk['name'] + '」' + label)
    return '、'.join(sources)


def core_conflicts(owner):
    source = owner
    owner = chunk_protected_view(owner)
    errors = []
    core = owner['core']
    for side in SIDES:
        label = '正面' if side == 'positive' else '负面'
        other = 'negative' if side == 'positive' else 'positive'
        same, opposite = set(core_atoms(core[side])), set(core_atoms(core[other]))
        for text, _ in core_units(without_core(owner[side], core[side])):
            atoms = core_atoms(text)
            clashes = list(dict.fromkeys(t for t in atoms if t in opposite))
            duplicates = list(dict.fromkeys(t for t in atoms if t in same))
            if clashes:
                errors.append(label + '「' + '、'.join(clashes) + '」与' + core_conflict_source(source, other, clashes) + '冲突')
            elif duplicates:
                errors.append(label + '权重组重复包含' + core_conflict_source(source, side, duplicates) + '：「' + '、'.join(duplicates) + '」')
        for text, _ in core_units(core[side]):
            clashes = list(dict.fromkeys(t for t in core_atoms(text) if t in opposite))
            if clashes:
                errors.append(core_conflict_source(source, side, clashes) + '与' + core_conflict_source(source, other, clashes) + '重复：「' + '、'.join(clashes) + '」')
    return list(dict.fromkeys(errors))


def validate_core_output(draft):
    # Content overlaps are editor advice, not a prohibition on sending prompts.
    for owner in [draft] + draft['characters']:
        validate_owner_chunks(owner)


def compose_core_owner(owner, enabled=True):
    result = copy.deepcopy(owner)
    for side in SIDES:
        result[side] = compose_chunk_side(owner, side)
    for key in ('core', 'core_review', 'prompt_chunks'):
        result.pop(key, None)
    return result


def compose_prompt_cores(draft):
    enabled = draft.get('advanced_prompts_enabled', True)
    result = compose_core_owner(draft, enabled)
    result['characters'] = [compose_core_owner(c, enabled) for c in draft['characters']]
    return result


def validate_core_change(before, after, enabled=True):
    for owner in [after] + after['characters']:
        validate_owner_chunks(owner)
    for old, new in [(before, after)] + [(c, next((n for n in after['characters'] if n.get('core_id') == c.get('core_id')), None)) for c in before['characters'] if c.get('core_id')]:
        validate_chunk_change(old, new)
        if not enabled or 'core' not in old:
            continue
        for side in SIDES:
            if old['core'][side + '_locked']:
                if new is None or 'core' not in new or old['core'][side] != new['core'][side]:
                    raise ValueError('请先解锁该核心再修改或移除')


def variable_basis(basis):
    result = copy.deepcopy(basis)
    for owner in [result] + result['characters']:
        for key in ('core', 'core_id', 'core_review', 'prompt_chunks'):
            owner.pop(key, None)
    return result


VIEW_ORIENTATION_SPECS = (
    ('back',
     ('from behind', 'back view', 'view from behind', 'over-the-shoulder', 'back of head', 'seen from behind',
      'behind-the-back view', 'camera behind', 'camera positioned directly behind', 'camera directly behind',
      'camera positioned behind', 'back to viewer', 'rear view'),
     ('full back view', 'back of head only', "girl's face hidden", 'head completely turned away',
      'back turned', 'facing away', 'back view', 'seen from behind', 'back to viewer', 'rear view'),
     ('facing the camera', 'front view', 'seen from the front', 'facing viewer', 'facing forward', 'straight-on'),
     re.compile(r'背面|背后|从后|后方|背影|后脑|背对|从背后|\bbehind\b|from behind|back view|rear view|back to viewer', re.I)),
    ('front',
     ('facing the camera', 'front view', 'seen from the front', 'facing viewer', 'facing forward', 'straight-on'),
     ('facing the camera', 'front view', 'seen from the front', 'facing viewer'),
     ('from behind', 'back view', 'view from behind', 'back of head', 'seen from behind',
      'behind-the-back view', 'camera behind', 'camera positioned directly behind', 'camera directly behind',
      'camera positioned behind', 'back to viewer', 'rear view'),
     re.compile(r'正面|面向镜头|正对镜头|正脸|面向屏幕|正视|front view|facing camera|facing viewer|seen from the front', re.I)),
    ('side',
     ('side view', 'from the side', 'from side', 'side profile', 'profile view', 'sideways view'),
     ('side view', 'from the side', 'from side', 'side profile', 'profile view'),
     ('straight-on', 'front view', 'back to viewer', 'full back view'),
     re.compile(r'侧面|侧颜|侧脸|侧身|正侧|侧拍|side view|from the side|side profile|profile view', re.I)),
    ('three_quarter',
     ('three-quarter view', '3/4 view', 'oblique view'),
     ('three-quarter view', '3/4 view', 'full back view', 'back of head only', 'straight-on'),
     ('straight-on', 'full back view', 'from directly behind'),
     re.compile(r'四分之三|斜侧|半侧|3/4\s*侧|45度|three[- ]?quarter', re.I)),
    ('above',
     ('from above', 'high angle', 'high-angle view', 'high-angle shot', "bird's-eye view", 'birds-eye view',
      'overhead shot', 'overhead view', 'top-down', 'top-down view', 'aerial view', 'looking down at'),
     ('from above', 'high angle', 'high-angle view', 'high-angle shot', "bird's-eye view", 'birds-eye view',
      'overhead shot', 'top-down'),
     ('from below', 'low angle', 'low-angle view', 'low-angle shot', "worm's-eye view", 'worms-eye view',
      'looking up at', 'upshot', 'eye-level', 'eye level', 'eye-level shot', 'eye-level view'),
     re.compile(r"俯视|俯拍|鸟瞰|高角度|从上往下|高机位|顶视|from above|bird'?s?-?eye|high[- ]?angle|top[- ]?down|overhead|aerial", re.I)),
    ('below',
     ('from below', 'low angle', 'low-angle view', 'low-angle shot', "worm's-eye view", 'worms-eye view',
      'looking up at', 'upshot', 'ground-level view'),
     ('from below', 'low angle', 'low-angle view', 'low-angle shot', "worm's-eye view", 'worms-eye view'),
     ('from above', 'high angle', 'high-angle view', 'high-angle shot', "bird's-eye view", 'birds-eye view',
      'overhead shot', 'overhead view', 'top-down', 'top-down view', 'aerial view', 'eye-level', 'eye level',
      'eye-level shot', 'eye-level view'),
     re.compile(r"仰视|仰拍|低角度|从下往上|低机位|地面视角|虫视|from below|low[- ]?angle|worm'?s?-?eye|upshot", re.I)),
    ('level',
     ('eye-level', 'eye level', 'eye-level shot', 'eye-level view', 'eye level view', 'level horizon', 'straight-level'),
     ('eye-level', 'eye level', 'eye-level view'),
     ('from above', 'high angle', 'high-angle view', 'high-angle shot', "bird's-eye view", 'birds-eye view',
      'overhead shot', 'overhead view', 'top-down', 'top-down view', 'aerial view', 'from below', 'low angle',
      'low-angle view', 'low-angle shot', "worm's-eye view", 'worms-eye view', 'upshot', 'dutch angle',
      'tilted frame', 'tilted horizon'),
     re.compile(r'平视|水平视角|齐眼|正平|平拍|水平构图|eye[- ]?level|level horizon', re.I)),
    ('distance',
     ('in the distance', 'far from camera', 'smaller figure in the distance', 'wide shot', 'establishing shot', 'very wide shot'),
     ('distant tiny character',),
     ('extreme close-up', 'close-up', 'macro', 'headshot'),
     re.compile(r'远景|大远景|拉远|远拍|中远景|distant|wide shot|far from camera|establishing shot', re.I)),
    ('dutch',
     ('dutch angle', 'tilted frame', 'tilted horizon'),
     ('dutch angle', 'tilted frame', 'tilted horizon'),
     ('level horizon', 'straight horizon'),
     re.compile(r'倾斜|歪斜|斜角|荷式|dutch angle|tilted frame|tilted horizon', re.I)),
    ('pov',
     ('pov', 'first-person view', 'first person view', 'first-person pov', 'pov hands', 'pov feet'),
     ('pov', 'first-person view', 'first person view', 'first-person pov'),
     ('third-person view', 'third person view', 'third-person', 'third person',
      'camera behind', 'camera positioned behind', 'camera directly behind', 'camera positioned directly behind'),
     re.compile(r'第一人称|主观视角|主视角|我眼中的|我的视角|\bpov\b|first[- ]?person|(?:站在|以|从|切换到)(?!(?:[^，。;；]*?(?:第三人称|旁观|客观|他人|第三方|背后|背面|后方|侧面|上方|下方|过肩|俯视|仰视)))[^，。;；]+?视角|用[^，。;；]+?眼睛看|(?:角色\s*)?[1-9][0-9]*看向(?:角色\s*)?[1-9][0-9]*的视角', re.I)),
    ('second_person',
     ('looking at viewer', 'eye contact', 'reaching towards viewer', 'facing viewer'),
     ('looking at viewer', 'eye contact', 'facing viewer'),
     ('from behind', 'seen from behind', 'back view', 'back to viewer', 'rear view',
      'facing away', 'looking away', 'back turned', 'no eye contact', 'avoiding eye contact', "girl's face hidden", 'head completely turned away'),
     re.compile(r'第二人称|看着我|看向我|面向我|正对我|盯着我|跟我互动|对视|looking at viewer|facing viewer|towards viewer|eye contact|second[- ]?person', re.I)),
    ('third_person',
     ('third-person view', 'third person view', 'third-person', 'third person'),
     ('third-person view', 'third person view', 'third-person'),
     ('pov', 'first-person view', 'first person view', 'first-person pov', 'pov hands', 'pov feet'),
     re.compile(r'第三人称|旁观视角|客观视角|他人视角|第三方视角|third[- ]?person', re.I)),
)

_VIEW_FRAME_KINDS = ('full', 'medium', 'tight', 'shoulder')

# Exact tags retain priority. Match variants on whole words in a single clause;
# e.g. a tilted head, a wide smile and overhead lighting are not a camera.
_VIEW_VARIANTS = {
    'back': re.compile(r"\b(?:(?:back|rear) (?:facing|angle|shot|perspective|camera)|(?:camera|view|shot|angle)(?: [a-z]+){0,4} (?:behind|at the rear)|(?:facing|faces|faced|turned)(?: [a-z]+){0,2} away|back (?:is |was )?(?:(?:fully|mostly|partly|slightly|completely) )?(?:turned|towards?|to) (?:the )?(?:camera|viewer|lens)|back (?:[a-z]+ ){0,2}turned|back of (?:[a-z]+ ){0,2}head)\b", re.ASCII),
    'front': re.compile(r"\b(?:front(?:al)? (?:facing|camera|shot|angle|perspective|view)|(?:facing|faces|faced)(?: (?!away\b)[a-z]+){0,3} (?:camera|viewer|lens|forward)|camera (?:[a-z]+ ){0,3}in front|straight on)\b", re.ASCII),
    'side': re.compile(r"\b(?:(?:side|sideways|profile) (?:angle|camera|view|shot|perspective)|(?:left|right|in|pure) profile)\b", re.ASCII),
    'three_quarter': re.compile(r"\b(?:(?:three quarter|3/4|oblique) (?:view|angle|perspective|shot))\b", re.ASCII),
    'above': re.compile(r"\b(?:overhead(?! (?:light|lights|lighting|lamp|lamps|sun|wires))|(?:high|elevated|downward|downwards|aerial) (?:camera |view )?(?:angle|angled|view|shot|perspective|camera)|top down|bird'?s? eye|(?:camera|lens) (?:[a-z]+ ){0,4}(?:above|downwards?|down)|from (?:[a-z]+ ){0,2}above)\b", re.ASCII),
    'below': re.compile(r"\b(?:(?:low|upward|upwards|ground level) (?:camera |view )?(?:angle|angled|view|shot|perspective|camera)|worm'?s? eye|(?:camera|lens) (?:[a-z]+ ){0,4}(?:below|upwards?|up)|from (?:[a-z]+ ){0,2}below)\b", re.ASCII),
    'level': re.compile(r"\b(?:eye (?:height|level)|(?:level|horizontal) (?:camera|horizon|shot|angle)|camera (?:at )?(?:eye )?(?:level|height))\b", re.ASCII),
    'distance': re.compile(r"\b(?:(?:wide|long|distant|far|establishing) (?:angle |camera )?(?:shot|view|framing|composition)|zoom(?:ed|ing)? (?:[a-z]+ ){0,2}out|(?:distant|tiny) (?:[a-z]+ ){0,2}(?:subject|character|figure))\b", re.ASCII),
    'dutch': re.compile(r"\b(?:(?:dutch|canted|tilt(?:ed|ing)?) (?:camera |view )?(?:angle|shot|view|frame|framing|camera|horizon|perspective)|(?:camera|frame|horizon|lens) (?:[a-z]+ ){0,2}(?:tilt(?:ed|ing)?|canted)(?! (?:up|down|upwards?|downwards?)))\b", re.ASCII),
    'pov': re.compile(r"\b(?:pov|first person|point of view)\b", re.ASCII),
    'second_person': re.compile(r"\b(?:(?:looking|gazing|staring|gaze|eyes|glancing)(?: (?!away\b|averted\b)[a-z]+){0,4} (?:viewer|lens|camera)|facing (?:(?:the|directly) ){0,2}viewer|eye contact|second person)\b", re.ASCII),
    'third_person': re.compile(r"\b(?:third person|external (?:camera|observer))\b", re.ASCII),
    'full': re.compile(r"\b(?:full (?:body|length|figure)|head to toe|(?:wide|long|distant|far|establishing) (?:angle |camera )?(?:shot|view|framing|composition)|zoom(?:ed|ing)? (?:[a-z]+ ){0,2}out|^wide$)\b", re.ASCII),
    'medium': re.compile(r"\b(?:(?:upper|half) body|(?:cowboy|medium|mid) (?:shot|framing|view|crop)|three quarter length|(?:knees?|waist|hips?) up)\b", re.ASCII),
    'tight': re.compile(r"\b(?:close ?up|close (?:shot|view|framing|crop|portrait)|head ?shot|(?:head|face|bust) (?:focus|only|shot|crop|framing)|portrait(?! (?:orientation|ratio))|macro(?: shot)?|(?:tight|tightly|close|closely|face|head|bust) crop(?:ped|ping)?|crop(?:ped|ping)? (?:[a-z]+ ){0,2}(?:face|head|shoulders|tight|tightly)|zoom(?:ed|ing)? (?:[a-z]+ ){0,2}in|^(?:zoom(?:ed)?|crop(?:ped)?|close)$)\b", re.ASCII),
    'shoulder': re.compile(r"\b(?:over (?:the |his |her |their |my |our )?(?:left |right )?shoulder|ots|foreground (?:[a-z]+ ){0,4}back (?:[a-z]+ ){0,3}(?:edge|frame)|out of focus foreground)\b", re.ASCII),
    'turn': re.compile(r"\b(?:(?:look(?:s|ed|ing)?|glanc(?:e|ed|es|ing)|gaz(?:e|ed|es|ing)|turn(?:s|ed|ing)?|head turned) (?:(?:her|his|their|the|head|slightly|partly|directly|gently|casually) ){0,3}(?:back|over (?:[a-z]+ ){0,3}shoulder))\b", re.ASCII),
    'hidden': re.compile(r"\b(?:(?:face|eyes?|head|facial features) (?:[a-z]+ ){0,3}(?:hidden|obscured|occluded|concealed|covered|unseen|out of frame)|(?:hidden|obscured|occluded|concealed) (?:face|head|eyes?))\b", re.ASCII),
    'away': re.compile(r"\b(?:(?:look(?:s|ed|ing)?|gaz(?:e|es|ed|ing)|eyes?|face|head|gaze) (?:[a-z]+ ){0,2}(?:away|averted)|averted (?:eyes?|gaze))\b", re.ASCII),
}
_VIEW_AXES = (('back', 'front', 'side', 'three_quarter'), ('above', 'below', 'level'),
              ('level', 'dutch'), ('pov', 'third_person'))
_VIEW_NEGATIVE_SPAN_RE = re.compile(r'(?:\b(?:negative(?:[ _-]*prompt)?|avoid|no)|负面(?:提示词)?)\s*[:：][^;；\n。]*|\b(?:no|avoid|without)[ _-]*[({\[][^)}\]\n]*[)}\]]|-\d+(?:\.\d+)?::[\s\S]*?::', re.I | re.ASCII)
_VIEW_NEGATION_RE = re.compile(r'不要|别画|别用|别再|^别|勿|避免|禁止|取消|去掉|删掉|删除|移除|无需|不用|负面[:：]|\b(?:negative(?:s)?|no|not|without|avoid(?:ing|ed|s)?|never|exclude(?:s|d)?|excluding|remove|drop)\b', re.I | re.ASCII)
VIEW_FACE_PATTERN = re.compile(r'\b(?:cheek and (?:one )?[^,;]*?eye (?:are|is) visible|slight three-quarter back view|[a-z-]*irises|iris|catchlights?|eyelashes|eyebrows|cheeks?|nose|lips|pupils?|eyelids?|eyeliner|mouth|(?<!bird\x27s-)(?<!worm\x27s-)eyes?(?![- ](?:level|height|patch|mask|glasses|of the storm))|facial (?:features|details?|expression)|face(?![- ](?:mask|cover|veil|paint))|head (?:fully )?visible|visible (?:head|bangs))\b', re.ASCII)
VIEW_SLOT_PATTERN = re.compile(r'\bcharacter\s*[1-9][0-9]*\b|角色\s*[1-9][0-9]*', re.ASCII)
_VIEW_LOOKING_BACK_RE = re.compile(r'回头|回眸|转头看|斜回')
_VIEW_FULL_INTENT_RE = re.compile(r'全身|全景|全身照|从头到脚|立绘|full[- ]?body|full[- ]?length|wide shot', re.I)
_VIEW_MEDIUM_INTENT_RE = re.compile(r'半身|七分身|齐膝|腰上|中景|upper[- ]?body|half[- ]?body|cowboy shot|medium shot|three[- ]?quarter length', re.I)
_VIEW_CLOSE_INTENT_RE = re.compile(r'过肩|肩后|特写|近景|大头|胸像|肖像|大脸|over[- ]?the[- ]?shoulder|close[- ]?up|extreme close[- ]?up|portrait|bust shot|headshot', re.I)
_VIEW_TIGHT_INTENT_RE = re.compile(r'特写|大头|极近景|脸部特写|肖像|胸像|close[- ]?up|extreme close[- ]?up|portrait|bust shot|headshot', re.I)
_VIEW_OVER_SHOULDER_INTENT_RE = re.compile(r'过肩|肩后|over[- ]?the[- ]?shoulder|\bots\b', re.I)
_VIEW_KEEP_DETAIL_INTENT_RE = re.compile(r'保留细节|保留五官|五官不变', re.I)
_VIEW_TRANSITION_RE = re.compile(r'(?:从|由|原(?:本|来)?(?:是)?)(.+?)(?:变成|换成|改成|转为|切换到|改为|变为|换为)(.+)$')


def _view_atoms(text):
    text = _VIEW_NEGATIVE_SPAN_RE.sub('', (text or '').lower())
    text = re.sub(r'[-+]?\d+(?:\.\d+)?::|::|[{}\[\]]', '', text)
    return [re.sub(r'[_\s]+', ' ', part).strip() for part in re.split(r'[,，\n;；]', text)]


def _view_asserted(part):
    return part and not (_VIEW_NEGATION_RE.search(part) or re.search(r'[|<>]', part))


def _view_positive_clauses(text):
    return [part for part in _view_atoms(text) if _view_asserted(part)]


def _view_words(part):
    return re.sub(r'[-_‐–—\s]+', ' ', part.lower()).strip()


def _view_markers(clauses):
    markers = {}
    for kind, wants, _, _, _ in VIEW_ORIENTATION_SPECS:
        term = _view_match_term(clauses, wants)
        if term:
            markers[kind] = term
    for part in clauses:
        words = _view_words(part)
        for kind, pattern in _VIEW_VARIANTS.items():
            if kind not in markers and pattern.search(words):
                markers[kind] = part
    return markers


def _view_face_terms(part):
    words = _view_words(part)
    if _VIEW_VARIANTS['hidden'].search(words) or re.search(r"\b(?:bird|worm)'?s? eye\b", words):
        return []
    return [m.group() for m in VIEW_FACE_PATTERN.finditer(part)]


_VIEW_EXACT = {kind: re.compile(r'(?<![a-z])(?:' + '|'.join(map(re.escape, terms)) + r')(?![a-z])')
               for kind, terms, *_ in VIEW_ORIENTATION_SPECS}


def _view_blocks(part, kind):
    words = _view_words(part)
    if kind == 'back' and _VIEW_VARIANTS['hidden'].search(words):
        return True
    return bool(_VIEW_VARIANTS[kind].search(words) or
                (kind in _VIEW_EXACT and (_VIEW_EXACT[kind].search(part) or _VIEW_EXACT[kind].search(words))))


def _view_match_term(clauses, terms):
    return next((term for term in terms if any(re.search(r'(?<![a-z])' + re.escape(term) + r'(?![a-z])', part)
                                              for part in clauses)), None)


def _view_matches_any(clause, terms):
    return any(re.search(r'(?<![a-z])' + re.escape(term) + r'(?![a-z])', clause) for term in terms)


def detect_prompt_view_conflicts(draft):
    """Read-only advice; opposite_path may be positive for positive/positive clashes."""
    rules = [(kind, opposes) for kind, _, opposes, *_ in VIEW_ORIENTATION_SPECS]
    rules.extend((kind, ()) for kind in _VIEW_FRAME_KINDS)

    def fields(owner, path, side):
        result = [(path + side, owner.get(side) or '')]
        if owner.get('core') is not None:
            result.append((path + 'core.' + side, owner['core'].get(side) or ''))
        for i, chunk in enumerate((owner.get('prompt_chunks') or {}).get(side) or []):
            if chunk['enabled']:
                result.append((path + 'prompt_chunks.' + side + '[' + str(i) + ']', chunk.get('text') or ''))
        return result

    def positives(owner, path):
        return [(key, _view_positive_clauses(text)) for key, text in fields(owner, path, 'positive')]

    result = []

    def add(kind, path, term, other_path, other_term):
        # Preserve the existing five-field wire format for all advisory kinds.
        result.append(dict(kind=kind, positive_path=path, positive_term=term,
                           negative_path=other_path, negative_term=other_term))

    global_negative = fields(draft, '', 'negative')
    global_positive = positives(draft, '')
    global_marks = [(key, _view_markers(parts)) for key, parts in global_positive]
    for index, owner in enumerate([draft, *draft['characters']]):
        path = 'characters[' + str(index - 1) + '].' if index else ''
        negatives = global_negative + fields(owner, path, 'negative') if index else global_negative
        negative_fields = [(key, _view_positive_clauses(text)) for key, text in negatives]
        local = positives(owner, path)
        marks = [(key, _view_markers(parts)) for key, parts in local]
        for positive_path, found in marks:
            for kind, opposes in rules:
                if kind == 'full' and 'distance' in found:
                    continue
                if kind not in found:
                    continue
                for negative_path, terms in negative_fields:
                    for term in dict.fromkeys(terms):
                        if term in opposes or _view_blocks(term, kind):
                            add(kind, positive_path, found[kind], negative_path, term)
        # Never compare one subject's orientation with another's.
        local_views = {}
        for key, found in marks:
            for kind, term in found.items():
                local_views.setdefault(kind, (key, term))
        for axis in _VIEW_AXES:
            present = [k for k in axis if k in local_views]
            if len(present) < 2 or ('back' in present and ('turn' in local_views or 'shoulder' in local_views)):
                continue
            for opposite in present[1:]:
                add('orientation', *local_views[present[0]], *local_views[opposite])
        if 'second_person' in local_views and not {'turn', 'shoulder'} & local_views.keys():
            for kind in ('back', 'away', 'hidden'):
                if kind in local_views:
                    if kind != 'back' or 'front' not in local_views:
                        add('orientation', *local_views['second_person'], *local_views[kind])
                    break
        for side in SIDES:
            for field_path, text in fields(owner, path, side):
                for term in dict.fromkeys(m.group() for m in VIEW_SLOT_PATTERN.finditer(text.lower())):
                    add('slot_id', field_path, term, '', '请改用 foreground/opponent 等通用空间关系（不写槽位编号，不串写他角外貌）')
        context = global_positive + local if index else local
        context_marks = global_marks + marks if index else marks
        local_paths = {key for key, _ in local}
        for full_path, found in context_marks:
            if 'full' not in found:
                continue
            for close_path, close_clauses in context:
                if index and full_path not in local_paths and close_path not in local_paths:
                    continue
                for term in dict.fromkeys(close_clauses):
                    if not _view_blocks(term, 'turn') and any(_view_blocks(term, k) for k in ('medium', 'tight', 'shoulder')):
                        add('framing', full_path, found['full'], close_path, term)
        rear = local_views.get('back') or local_views.get('hidden')
        if not rear and index and not {'front', 'side', 'second_person'} & local_views.keys():
            rear = next(((key, m['back']) for key, m in global_marks if 'back' in m), None)
        if rear and not any('turn' in m or ('shoulder' in m and 'full' not in m) for _, m in context_marks):
            for detail_path, clauses in context:
                if index and rear[0] not in local_paths and detail_path not in local_paths:
                    continue
                terms = dict.fromkeys(term for part in clauses for term in _view_face_terms(part))
                for term in terms:
                    add('face_detail', *rear, detail_path, term)
    return result


def parse_view_instruction_intent(instruction_text):
    wants = {spec[0]: False for spec in VIEW_ORIENTATION_SPECS}
    forbidden = {spec[0]: False for spec in VIEW_ORIENTATION_SPECS}
    wants_looking_back = False
    forbids_looking_back = False
    wants_full = False
    wants_medium = False
    wants_close = False
    wants_tight = False
    wants_over_shoulder = False
    forbids_over_shoulder = False
    keep_details = False
    def apply_part(text, negated=False):
        nonlocal wants_looking_back, forbids_looking_back, wants_full, wants_medium
        nonlocal wants_close, wants_tight, wants_over_shoulder, forbids_over_shoulder, keep_details
        words = _view_words(text)
        matching = forbidden if negated else wants
        for kind, _, _, _, pattern in VIEW_ORIENTATION_SPECS:
            if pattern.search(text) or _VIEW_VARIANTS[kind].search(words):
                matching[kind] = True
        shoulder = bool(_VIEW_OVER_SHOULDER_INTENT_RE.search(text) or _VIEW_VARIANTS['shoulder'].search(words))
        turn = bool(_VIEW_LOOKING_BACK_RE.search(text) or _VIEW_VARIANTS['turn'].search(words))
        if negated:
            forbids_looking_back |= turn
            forbids_over_shoulder |= shoulder
            return
        wants_looking_back |= turn or shoulder
        wants_over_shoulder |= shoulder
        wants_full |= bool(_VIEW_FULL_INTENT_RE.search(text) or _VIEW_VARIANTS['full'].search(words))
        wants_medium |= bool(_VIEW_MEDIUM_INTENT_RE.search(text) or _VIEW_VARIANTS['medium'].search(words))
        wants_tight |= bool(_VIEW_TIGHT_INTENT_RE.search(text) or _VIEW_VARIANTS['tight'].search(words))
        wants_close |= bool(_VIEW_CLOSE_INTENT_RE.search(text) or wants_tight or shoulder)
        keep_details |= bool(_VIEW_KEEP_DETAIL_INTENT_RE.search(text))

    for raw_clause in re.split(r'[,，。.;；!\n]+', _VIEW_NEGATIVE_SPAN_RE.sub('', instruction_text or '')):
        clause = raw_clause.strip().replace('_', ' ')
        if not clause:
            continue
        if _VIEW_NEGATION_RE.search(clause):
            apply_part(clause, negated=True)
            continue
        transition = _VIEW_TRANSITION_RE.search(clause)
        if transition:
            apply_part(transition.group(1).strip(), negated=True)
            right = transition.group(2).strip()
            apply_part(right, negated=bool(_VIEW_NEGATION_RE.search(right)))
            continue
        apply_part(clause, negated=False)
    return {
        'wants': wants, 'forbidden': forbidden,
        'wants_looking_back': wants_looking_back, 'forbids_looking_back': forbids_looking_back,
        'wants_full': wants_full, 'wants_medium': wants_medium,
        'wants_close': wants_close, 'wants_tight': wants_tight,
        'wants_over_shoulder': wants_over_shoulder, 'forbids_over_shoulder': forbids_over_shoulder,
        'keep_details': keep_details,
    }


def _split_top_prompt_segments(text):
    """Split text into [{sep, body}] respecting weight/bracket groups and preserving separators."""
    protected = [m.span() for m in _VIEW_NEGATIVE_SPAN_RE.finditer(text)]
    stack = []
    for m in re.finditer(r'[-+]?\d+(?:\.\d+)?::|::|[{}\[\]()]', text):
        tok = m.group()
        if tok == '::':
            if stack and stack[-1][0] == 'weight':
                _, start = stack.pop()
                protected.append((start, m.end()))
        elif tok.endswith('::'):
            stack.append(('weight', m.start()))
        elif tok in '{[(':
            stack.append((tok, m.start()))
        else:
            opener = {'}': '{', ']': '[', ')': '('}[tok]
            if stack and stack[-1][0] == opener:
                _, start = stack.pop()
                protected.append((start, m.end()))
    for _, start in stack:
        protected.append((start, len(text)))

    def in_protected(pos):
        return any(a <= pos < b for a, b in protected)

    segments = []
    idx = 0
    pending_sep = ''
    n = len(text)
    while idx < n:
        sep_start = idx
        while idx < n and not in_protected(idx) and text[idx] in ',，;；\n\r \t':
            idx += 1
        sep = pending_sep + text[sep_start:idx]
        if idx >= n:
            break
        body_start = idx
        while idx < n and (in_protected(idx) or text[idx] not in ',，;；\n'):
            idx += 1
        raw_body = text[body_start:idx]
        body = raw_body.rstrip(' \t\r')
        trailing = raw_body[len(body):]
        segments.append({'sep': sep, 'body': body})
        pending_sep = trailing
    return segments


def strip_prompt_clauses(text, predicate):
    if not isinstance(text, str) or not text.strip():
        return text, []
    segments = _split_top_prompt_segments(text)
    kept = []
    removed = []
    weight_re = re.compile(r'^([-+]?\d+(?:\.\d+)?::)([\s\S]*?)(::)$')
    for seg in segments:
        body = seg['body']
        if not body:
            continue
        if _VIEW_NEGATIVE_SPAN_RE.search(body):
            kept.append(seg)
            continue
        wm = weight_re.match(body)
        if wm:
            prefix, inner, suffix = wm.group(1), wm.group(2), wm.group(3)
            inner_parts = [p.strip() for p in re.split(r'[,，\n;；]', inner)]
            surviving = []
            dropped_here = []
            for part in inner_parts:
                if not part:
                    continue
                norm = re.sub(r'[_\s]+', ' ', re.sub(r'[{}\[\]]', '', part.lower())).strip()
                if predicate(norm):
                    dropped_here.append(part)
                else:
                    surviving.append(part)
            if not dropped_here:
                kept.append(seg)
            elif surviving:
                removed.extend(dropped_here)
                kept.append({'sep': seg['sep'], 'body': prefix + ', '.join(surviving) + suffix})
            else:
                removed.extend(dropped_here)
            continue
        norm = re.sub(r'[-+]?\d+(?:\.\d+)?::|::|[{}\[\]]', '', body.lower())
        norm = re.sub(r'[_\s]+', ' ', norm).strip()
        if predicate(norm):
            removed.append(body)
        else:
            kept.append(seg)
    if not removed:
        return text, []
    if not kept:
        return '', removed
    out = []
    for i, seg in enumerate(kept):
        sep = '' if i == 0 else (seg['sep'] if re.search(r'[,，;；\n]', seg['sep']) else ', ')
        out.append(sep + seg['body'])
    return ''.join(out).strip(), removed


def _owner_orientations(owner):
    clauses = _view_positive_clauses(owner.get('positive') or '')
    if owner.get('core') is not None:
        clauses += _view_positive_clauses(owner['core'].get('positive') or '')
    for chunk in (owner.get('prompt_chunks') or {}).get('positive') or []:
        if chunk.get('enabled'):
            clauses += _view_positive_clauses(chunk.get('text') or '')
    found = _view_markers(clauses)
    present = {kind for kind, *_ in VIEW_ORIENTATION_SPECS if kind in found}
    rear = 'hidden' in found or ('back' in found and found['back'] != 'over-the-shoulder')
    return {'clauses': clauses, 'present': present, 'explicit_rear': rear, 'markers': found,
            'looking_back': 'turn' in found, 'has_full': 'full' in found,
            'has_close': bool({'medium', 'tight', 'shoulder'} & found.keys())}


def reconcile_view_conflicts_for_instruction(draft, before_draft=None, instruction_text='', enabled=True, auto_resolve=False):
    """Automatically reconcile stale view/framing/negative/face conflicts on fill without touching locked cores or chunks."""
    result = copy.deepcopy(draft)
    instruction_text = _VIEW_NEGATIVE_SPAN_RE.sub('', instruction_text or '')
    global_intent = parse_view_instruction_intent(instruction_text)
    cleaned = []
    skipped_locked = False
    before_owners = [before_draft, *(before_draft.get('characters') or [])] if isinstance(before_draft, dict) else []

    def apply_strip(owner, owner_path, side, match, reason):
        nonlocal skipped_locked

        def predicate(norm):
            return _view_asserted(norm) and match(norm)

        # Ordinary prompt text
        new_val, removed = strip_prompt_clauses(owner.get(side) or '', predicate)
        if removed:
            owner[side] = new_val
            for term in removed:
                cleaned.append({'path': owner_path + side, 'term': term, 'reason': reason})
        # Unlocked core text
        core = owner.get('core')
        if isinstance(core, dict):
            locked = bool(enabled and core.get(side + '_locked'))
            cur_core = core.get(side) or ''
            new_core, core_removed = strip_prompt_clauses(cur_core, predicate)
            if core_removed:
                if locked:
                    skipped_locked = True
                else:
                    core[side] = new_core
                    for term in core_removed:
                        cleaned.append({'path': owner_path + 'core.' + side, 'term': term, 'reason': reason})

    owners = [result, *(result.get('characters') or [])]
    after_states = [_owner_orientations(o) for o in owners]
    before_states = [_owner_orientations(o) if isinstance(o, dict) else None for o in before_owners]
    spec_map = {spec[0]: spec for spec in VIEW_ORIENTATION_SPECS}
    # Role-qualified instructions must not reverse another retained character.
    owner_intents = [global_intent]
    named_targets = [set()]
    for idx in range(1, len(owners)):
        before_owner = before_owners[idx] if idx < len(before_owners) else {}
        source_index = before_owner.get('source_index', idx - 1) if isinstance(before_owner, dict) else idx - 1
        clauses = []
        named_targets.append(set())
        for clause in re.split(r'[,，。.;；!\n]+', instruction_text or ''):
            roles = [int(n) - 1 for n in re.findall(r'(?:角色|character)\s*([1-9][0-9]*)', clause, re.I)]
            if roles == [source_index]:
                named_targets[idx].update(k for k, v in parse_view_instruction_intent(clause)['wants'].items() if v)
            if not roles or source_index in roles or parse_view_instruction_intent(clause)['wants']['pov']:
                clauses.append(clause)
        owner_intents.append(parse_view_instruction_intent('，'.join(clauses)))

    # Resolve each axis once. An explicit target outranks a newly added tag;
    # inspector-only cleanup must never remove both sides of a contradiction.
    for idx, owner in enumerate(owners):
        path = f'characters[{idx - 1}].' if idx else ''
        st, intent = after_states[idx], owner_intents[idx]
        bst = before_states[idx] if idx < len(before_states) else None
        wanted = {k for k, v in intent['wants'].items() if v}
        forbidden = {k for k, v in intent['forbidden'].items() if v} - wanted
        fresh = st['present'] - bst['present'] if bst else set()
        targets = (st['present'].copy() if auto_resolve else fresh) - forbidden
        targets.update(wanted if not idx else wanted & (st['present'] | named_targets[idx] | {'pov', 'third_person'}))
        turn = intent['wants_looking_back'] or (
            st['looking_back'] and not intent['forbids_looking_back'])
        shoulder = intent['wants_over_shoulder'] or (
            'shoulder' in st['markers'] and not intent['forbids_over_shoulder'] and not intent['wants_full'])
        if 'second_person' in st['present'] and 'second_person' not in forbidden and not (turn or shoulder or 'back' in wanted):
            targets.add('second_person')
            targets.discard('back')
        for axis in _VIEW_AXES:
            active = [kind for kind in axis if kind in targets]
            if len(active) < 2:
                continue
            chosen = next((k for k in active if k in wanted), None) or next((k for k in active if k in fresh), active[0])
            targets.difference_update(k for k in active if k != chosen)
        if 'back' in targets and not (turn or shoulder):
            targets.discard('second_person')
        targets = [kind for kind in spec_map if kind in targets]

        # Restrict cleanup to this subject and global negatives, never a sibling.
        negative_kinds = targets + [k for k in _VIEW_FRAME_KINDS
                                    if intent['wants_' + ('over_shoulder' if k == 'shoulder' else k)]
                                    or (auto_resolve and k in st['markers'])]
        if negative_kinds:
            def blocks(norm):
                return any(_view_blocks(norm, k) or (k in spec_map and norm in spec_map[k][2])
                           for k in negative_kinds)
            apply_strip(owner, path, 'negative', blocks, 'opposing_negative')
            if idx:
                apply_strip(result, '', 'negative', blocks, 'global_opposing_negative')

        for kind in targets:
            opposites = {k for axis in _VIEW_AXES if kind in axis for k in axis if k != kind}
            if kind == 'second_person':
                opposites.update(('back', 'away', 'hidden'))
            if kind == 'back':
                opposites.add('second_person')

            def stale(norm):
                words = _view_words(norm)
                if (turn or shoulder) and kind in ('front', 'back', 'second_person'):
                    if kind != 'back' or _VIEW_VARIANTS['second_person'].search(words) or _VIEW_VARIANTS['front'].search(words):
                        return False
                if kind in ('front', 'second_person') and 'back' in wanted:
                    return False
                if kind == 'pov' and re.search(r'\b(?:camera|lens)\b.*\bbehind\b', words):
                    return True
                if not (_view_matches_any(norm, spec_map[kind][3]) or any(_view_blocks(norm, k) for k in opposites)):
                    return False
                return kind in wanted or auto_resolve or kind == 'second_person' or bool(bst and norm in bst['clauses'])

            apply_strip(owner, path, 'positive', stale, f'stale_{kind}_opposite')
        if intent['forbids_looking_back']:
            apply_strip(owner, path, 'positive', lambda n: _view_blocks(n, 'turn'), 'forbids_looking_back')
        for kind in spec_map:
            if kind in forbidden:
                apply_strip(owner, path, 'positive', lambda n: _view_blocks(n, kind), f'forbidden_{kind}')

        # Frame sizes conflict only within a subject and its scene, not between actors.
        full = intent['wants_full'] or intent['wants']['distance']
        close = intent['wants_medium'] or intent['wants_close']
        if not (full or close):
            has_full = st['has_full'] or after_states[0]['has_full']
            has_close = st['has_close'] or after_states[0]['has_close']
            if auto_resolve and not idx and has_close:
                has_full |= any(subject['has_full'] for subject in after_states[1:])
            if has_full and has_close:
                if bst:
                    old_full = bst['has_full'] or before_states[0]['has_full']
                    old_close = bst['has_close'] or before_states[0]['has_close']
                    full, close = old_close and not old_full, old_full and not old_close
                elif auto_resolve:
                    full = True
        if intent['forbids_over_shoulder'] or ('pov' in targets and not intent['wants_over_shoulder'] and 'back' not in wanted):
            apply_strip(owner, path, 'positive', lambda n: _view_blocks(n, 'shoulder') and not _view_blocks(n, 'turn'),
                        'forbids_over_shoulder' if intent['forbids_over_shoulder'] else 'pov_clears_stale_ots')
        if full and not close:
            apply_strip(owner, path, 'positive',
                        lambda n: any(_view_blocks(n, k) for k in ('medium', 'tight', 'shoulder')) and not _view_blocks(n, 'turn'),
                        'framing_full_wins')
        elif close and not full:
            apply_strip(owner, path, 'positive', lambda n: _view_blocks(n, 'full'), 'framing_close_wins')
            if intent['wants_medium'] != intent['wants_tight'] and not intent['wants_over_shoulder']:
                other = 'tight' if intent['wants_medium'] else 'medium'
                apply_strip(owner, path, 'positive', lambda n: _view_blocks(n, other), 'framing_clear_' + other)

    # 4. Rear hidden-face detail cleanup (only for characters/scene in rear view without looking-back)
    after_states = [_owner_orientations(o) for o in owners]
    global_explicit_rear = after_states[0]['explicit_rear']
    global_looking_back = after_states[0]['looking_back']
    for idx, owner in enumerate(owners):
        path = f'characters[{idx - 1}].' if idx else ''
        st = after_states[idx]
        intent = owner_intents[idx]
        bst = before_states[idx] if idx < len(before_states) else None
        is_front_local = idx > 0 and bool({'front', 'second_person'} & st['present'])
        is_side_local = idx > 0 and 'side' in st['present']
        own_rear = st['explicit_rear']
        inherited_rear = idx > 0 and not own_rear and not is_front_local and not is_side_local and global_explicit_rear
        distant = intent['wants']['distance'] and (
            'distance' in st['present'] or 'distance' in after_states[0]['present'])
        if not (own_rear or inherited_rear or distant):
            continue
        if (st['looking_back'] or global_looking_back or intent['wants_looking_back'] or
                intent['wants']['front'] or intent['wants']['side'] or intent['keep_details'] or
                'shoulder' in st['markers'] or 'shoulder' in after_states[0]['markers']):
            continue
        if (intent['wants']['back'] or auto_resolve or distant or
                (bst and not bst['explicit_rear'] and own_rear) or
                (inherited_rear and before_states and not before_states[0]['explicit_rear'])):
            apply_strip(owner, path, 'positive', _view_face_terms, 'rear_invisible_face_detail')

    # 5. Clean standalone slot ID tags (never mangle inside longer phrases)
    for idx, owner in enumerate(owners):
        path = f'characters[{idx - 1}].' if idx else ''
        for side in ('positive', 'negative'):
            apply_strip(owner, path, side, lambda norm: bool(re.fullmatch(r'(?:character|角色)\s*[1-9][0-9]*', norm)), 'standalone_slot_id')

    return {'draft': result, 'cleaned': cleaned, 'skipped_locked': skipped_locked}

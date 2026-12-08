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


def detect_prompt_view_conflicts(draft):
    """Read-only advice; opposite_path may be positive for positive/positive clashes."""
    back = ('from behind', 'back view', 'view from behind', 'over-the-shoulder', 'back of head', 'seen from behind',
            'behind-the-back view', 'camera behind', 'camera positioned directly behind', 'camera directly behind',
            'camera positioned behind', 'back to viewer', 'rear view')
    rules = (
        ('back', back, ('full back view', 'back of head only', "girl's face hidden", 'head completely turned away',
                       'back turned', 'facing away', 'back view', 'seen from behind', 'back to viewer', 'rear view')),
        ('front', ('facing the camera', 'front view', 'seen from the front', 'facing viewer'), ('facing the camera', 'front view')),
        ('distance', ('in the distance', 'far from camera', 'smaller figure in the distance'), ('distant tiny character',)),
    )
    full = ('full body shot', 'full body', 'full-length')
    close = ('over-the-shoulder framing', 'over-the-shoulder composition', 'over-the-shoulder shot', 'over-the-shoulder',
             'foreground character back occupies frame edge', 'upper body', 'cowboy shot', 'out-of-focus foreground', 'portrait', 'close-up')
    explicit_back = tuple(term for term in back if term != 'over-the-shoulder')
    face_pattern = r'\b(?:cheek and (?:one )?[^,;]*?eye (?:are|is) visible|slight three-quarter back view|[a-z-]*irises|iris|catchlights?|eyelashes|eyebrows|cheeks?|nose|lips)\b'
    slot_pattern = r'\bcharacter\s*[1-9][0-9]*\b|角色\s*[1-9][0-9]*'

    def fields(owner, path, side):
        result = [(path + side, owner.get(side) or '')]
        if owner.get('core') is not None:
            result.append((path + 'core.' + side, owner['core'].get(side) or ''))
        for i, chunk in enumerate((owner.get('prompt_chunks') or {}).get(side) or []):
            if chunk['enabled']:
                result.append((path + 'prompt_chunks.' + side + '[' + str(i) + ']', chunk.get('text') or ''))
        return result

    def atoms(text):
        text = re.sub(r'[-+]?\d+(?:\.\d+)?::|::|[{}\[\]]', '', text.lower())
        return [re.sub(r'[_\s]+', ' ', part).strip() for part in re.split(r'[,，\n;；]', text)]

    def positives(owner, path):
        return [(key, [part for part in atoms(text) if not re.search(r'\b(no|not|without|avoid|never|exclude)\b|[|<>]', part)])
                for key, text in fields(owner, path, 'positive')]

    def match(clauses, terms):
        return next((term for term in terms if any(re.search(r'(?<![a-z])' + re.escape(term) + r'(?![a-z])', part)
                                                  for part in clauses)), None)

    result = []

    def add(kind, path, term, other_path, other_term):
        # Preserve the existing five-field wire format for all advisory kinds.
        result.append(dict(kind=kind, positive_path=path, positive_term=term,
                           negative_path=other_path, negative_term=other_term))

    global_negative = fields(draft, '', 'negative')
    global_positive = positives(draft, '')
    for index, owner in enumerate([draft, *draft['characters']]):
        path = 'characters[' + str(index - 1) + '].' if index else ''
        negatives = global_negative + fields(owner, path, 'negative') if index else global_negative
        local = positives(owner, path)
        for positive_path, clauses in local:
            for kind, wants, opposes in rules:
                positive_term = match(clauses, wants)
                if positive_term is None:
                    continue
                for negative_path, negative in negatives:
                    terms = atoms(negative)
                    for term in opposes:
                        if term in terms:
                            add(kind, positive_path, positive_term, negative_path, term)
        # Scan only prompt text (not names/ids), including enabled blocks and cores.
        for positive_path, positive in fields(owner, path, 'positive'):
            for term in dict.fromkeys(m.group() for m in re.finditer(slot_pattern, positive.lower())):
                add('slot_id', positive_path, term, '', '请改用 foreground/opponent 等通用空间关系（不写槽位编号，不串写他角外貌）')
        context = global_positive + local if index else local
        local_paths = {key for key, _ in local}
        for full_path, clauses in context:
            full_term = match(clauses, full)
            if full_term is None:
                continue
            for close_path, close_clauses in context:
                if index and full_path not in local_paths and close_path not in local_paths:
                    continue
                for term in close:
                    if match(close_clauses, (term,)):
                        # Prefer a specific over-the-shoulder phrase over its substring.
                        if term == 'over-the-shoulder' and match(close_clauses, close[:3]):
                            continue
                        add('framing', full_path, full_term, close_path, term)
        # A local front-facing subject must not inherit another subject's global rear camera.
        rear = [(key, match(clauses, explicit_back)) for key, clauses in local]
        rear = [(key, term) for key, term in rear if term]
        if not rear and index and not any(match(clauses, rules[1][1]) for _, clauses in local):
            rear = [(key, match(clauses, explicit_back)) for key, clauses in global_positive]
            rear = [(key, term) for key, term in rear if term]
        looking_back = any(re.search(r'\blooking (?:back|(?:back )?over (?:the )?shoulder)\b', part)
                           for _, clauses in context for part in clauses)
        if rear and not looking_back:
            rear_path, rear_term = rear[0]
            for detail_path, clauses in context:
                if index and rear_path not in local_paths and detail_path not in local_paths:
                    continue
                terms = dict.fromkeys(m.group() for part in clauses for m in re.finditer(face_pattern, part))
                for term in terms:
                    add('face_detail', rear_path, rear_term, detail_path, term)
    return result

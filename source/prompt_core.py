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

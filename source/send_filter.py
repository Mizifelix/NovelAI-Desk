"""Exact outbound tag filtering; never mutates the local prompt."""
import re

_NUMBER = r'[-+]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)'
_WEIGHT = re.compile(_NUMBER + r'::')
_PAREN_WEIGHT = re.compile(r':\s*' + _NUMBER + r'\s*$')


def _key(value):
    return re.sub(r'[A-Z]', lambda match: match[0].lower(), re.sub(r'\s+', ' ', value.strip()))


def _scan(text):
    stack, pairs, separators = [], {}, []
    index, at_start = 0, True
    while index < len(text):
        char = text[index]
        if char == '\\':
            index += 2
            at_start = False
            continue
        weight = _WEIGHT.match(text, index) if at_start else None
        if weight:
            stack.append(('weight', index, weight.end()))
            index = weight.end()
            continue
        if text.startswith('::', index):
            if stack and stack[-1][0] == 'weight':
                _, start, content = stack.pop()
                pairs[start] = (content, index, index + 2, 'weight')
            index += 2
            at_start = False
            continue
        if char in '{[(':
            stack.append((char, index, index + 1))
            at_start = True
        elif char in '}])':
            if stack and stack[-1][0] == {'}': '{', ']': '[', ')': '('}[char]:
                kind, start, content = stack.pop()
                pairs[start] = (content, index, index + 1, kind)
            at_start = False
        elif char in ',，\r\n':
            if not stack:
                separators.append(index)
            at_start = True
        elif not char.isspace():
            at_start = False
        index += 1
    return pairs, separators


def split_filter_keywords(text):
    _, separators = _scan(text)
    result, start = [], 0
    for end in [*separators, len(text)]:
        keyword = text[start:end].strip()
        if keyword:
            result.append(keyword)
        start = end + 1
    return result


def _leaves(text, wrappers=()):
    text = text.strip()
    if not text:
        return []
    pairs, separators = _scan(text)
    if separators:
        result, start = [], 0
        for end in [*separators, len(text)]:
            result.extend(_leaves(text[start:end], wrappers))
            start = end + 1
        return result
    outer = pairs.get(0)
    if outer and outer[2] == len(text):
        start, end, _, kind = outer
        if kind == '(':
            weight = _PAREN_WEIGHT.search(text[start:end])
            if weight:
                end = start + weight.start()
            else:
                return [{'raw': text, 'wrappers': wrappers, 'key': _key(text)}]
        wrapper = {'open': text[:start], 'close': text[end:]}
        children = _leaves(text[start:end], (*wrappers, wrapper))
        if children:
            return children
    return [{'raw': text, 'wrappers': wrappers, 'key': _key(text)}]


def _render(leaves):
    output, active = [], ()
    for index, leaf in enumerate(leaves):
        wrappers = leaf['wrappers']
        common = 0
        while common < min(len(active), len(wrappers)) and active[common] is wrappers[common]:
            common += 1
        output.extend(wrapper['close'] for wrapper in reversed(active[common:]))
        if index:
            output.append(', ')
        output.extend(wrapper['open'] for wrapper in wrappers[common:])
        output.append(leaf['raw'])
        active = wrappers
    output.extend(wrapper['close'] for wrapper in reversed(active))
    return ''.join(output)


def _selectors(keywords):
    result = []
    for keyword in keywords:
        if not keyword.strip():
            continue
        leaves = _leaves(keyword)
        weighted = len(leaves) == 1 and bool(leaves[0]['wrappers'])
        result.append(('weighted' if weighted else 'plain', _key(keyword)))
    return set(result)


def _matches(leaf, selectors):
    return ('plain', leaf['key']) in selectors or ('weighted', _key(_render([leaf]))) in selectors


def filter_prompt_tags(text, keywords):
    selectors = _selectors(keywords)
    if not selectors:
        return {'text': text, 'removed': [], 'protected': []}
    leaves = _leaves(text)
    kept, protected = [], []
    occurrences = {}
    for index, leaf in enumerate(leaves):
        if _matches(leaf, selectors):
            occurrences[leaf['key']] = occurrences.get(leaf['key'], 0) + 1
            protected.append({'text': _render([leaf]), 'raw': leaf['raw'], 'index': index,
                              'normalized': leaf['key'], 'occurrence': occurrences[leaf['key']],
                              'weights': [dict(wrapper) for wrapper in leaf['wrappers']]})
        else:
            kept.append(leaf)
    return {'text': _render(kept) if protected else text,
            'removed': [item['text'] for item in protected], 'protected': protected}

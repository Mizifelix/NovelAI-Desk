"""Exact outbound tag filtering; never mutates the local prompt."""
import re
import unicodedata

# Compliance-only patterns; ordinary user rules retain exact tag semantics.
_MINOR_PATTERN_SOURCES = ['(?<![a-z0-9])(?:e[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*m[\\s_./\\\\-]*e[\\s_./\\\\-]*n[\\s_./\\\\-]*t[\\s_./\\\\-]*a[\\s_./\\\\-]*r[\\s_./\\\\-]*y[\\s_./\\\\-]*s[\\s_./\\\\-]*c[\\s_./\\\\-]*h[\\s_./\\\\-]*o[\\s_./\\\\-]*o[\\s_./\\\\-]*l|m[\\s_./\\\\-]*i[\\s_./\\\\-]*d[\\s_./\\\\-]*d[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*s[\\s_./\\\\-]*c[\\s_./\\\\-]*h[\\s_./\\\\-]*o[\\s_./\\\\-]*o[\\s_./\\\\-]*l|k[\\s_./\\\\-]*i[\\s_./\\\\-]*n[\\s_./\\\\-]*d[\\s_./\\\\-]*e[\\s_./\\\\-]*r[\\s_./\\\\-]*g[\\s_./\\\\-]*a[\\s_./\\\\-]*r[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*n|l[\\s_./\\\\-]*i[\\s_./\\\\-]*t[\\s_./\\\\-]*t[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*g[\\s_./\\\\-]*i[\\s_./\\\\-]*r[\\s_./\\\\-]*l[\\s_./\\\\-]*s|s[\\s_./\\\\-]*c[\\s_./\\\\-]*h[\\s_./\\\\-]*o[\\s_./\\\\-]*o[\\s_./\\\\-]*l[\\s_./\\\\-]*g[\\s_./\\\\-]*i[\\s_./\\\\-]*r[\\s_./\\\\-]*l[\\s_./\\\\-]*s|j[\\s_./\\\\-]*u[\\s_./\\\\-]*n[\\s_./\\\\-]*i[\\s_./\\\\-]*o[\\s_./\\\\-]*r[\\s_./\\\\-]*h[\\s_./\\\\-]*i[\\s_./\\\\-]*g[\\s_./\\\\-]*h|y[\\s_./\\\\-]*o[\\s_./\\\\-]*u[\\s_./\\\\-]*n[\\s_./\\\\-]*g[\\s_./\\\\-]*g[\\s_./\\\\-]*i[\\s_./\\\\-]*r[\\s_./\\\\-]*l[\\s_./\\\\-]*s|l[\\s_./\\\\-]*i[\\s_./\\\\-]*t[\\s_./\\\\-]*t[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*g[\\s_./\\\\-]*i[\\s_./\\\\-]*r[\\s_./\\\\-]*l|l[\\s_./\\\\-]*i[\\s_./\\\\-]*t[\\s_./\\\\-]*t[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*b[\\s_./\\\\-]*o[\\s_./\\\\-]*y[\\s_./\\\\-]*s|s[\\s_./\\\\-]*c[\\s_./\\\\-]*h[\\s_./\\\\-]*o[\\s_./\\\\-]*o[\\s_./\\\\-]*l[\\s_./\\\\-]*g[\\s_./\\\\-]*i[\\s_./\\\\-]*r[\\s_./\\\\-]*l|s[\\s_./\\\\-]*c[\\s_./\\\\-]*h[\\s_./\\\\-]*o[\\s_./\\\\-]*o[\\s_./\\\\-]*l[\\s_./\\\\-]*b[\\s_./\\\\-]*o[\\s_./\\\\-]*y[\\s_./\\\\-]*s|y[\\s_./\\\\-]*o[\\s_./\\\\-]*u[\\s_./\\\\-]*n[\\s_./\\\\-]*g[\\s_./\\\\-]*g[\\s_./\\\\-]*i[\\s_./\\\\-]*r[\\s_./\\\\-]*l|y[\\s_./\\\\-]*o[\\s_./\\\\-]*u[\\s_./\\\\-]*n[\\s_./\\\\-]*g[\\s_./\\\\-]*b[\\s_./\\\\-]*o[\\s_./\\\\-]*y[\\s_./\\\\-]*s|l[\\s_./\\\\-]*i[\\s_./\\\\-]*t[\\s_./\\\\-]*t[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*b[\\s_./\\\\-]*o[\\s_./\\\\-]*y|s[\\s_./\\\\-]*c[\\s_./\\\\-]*h[\\s_./\\\\-]*o[\\s_./\\\\-]*o[\\s_./\\\\-]*l[\\s_./\\\\-]*b[\\s_./\\\\-]*o[\\s_./\\\\-]*y|y[\\s_./\\\\-]*o[\\s_./\\\\-]*u[\\s_./\\\\-]*n[\\s_./\\\\-]*g[\\s_./\\\\-]*b[\\s_./\\\\-]*o[\\s_./\\\\-]*y|c[\\s_./\\\\-]*h[\\s_./\\\\-]*i[\\s_./\\\\-]*l[\\s_./\\\\-]*d[\\s_./\\\\-]*r[\\s_./\\\\-]*e[\\s_./\\\\-]*n|t[\\s_./\\\\-]*o[\\s_./\\\\-]*d[\\s_./\\\\-]*d[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*r[\\s_./\\\\-]*s|p[\\s_./\\\\-]*r[\\s_./\\\\-]*e[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n[\\s_./\\\\-]*s|u[\\s_./\\\\-]*n[\\s_./\\\\-]*d[\\s_./\\\\-]*e[\\s_./\\\\-]*r[\\s_./\\\\-]*a[\\s_./\\\\-]*g[\\s_./\\\\-]*e|t[\\s_./\\\\-]*o[\\s_./\\\\-]*d[\\s_./\\\\-]*d[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*r|i[\\s_./\\\\-]*n[\\s_./\\\\-]*f[\\s_./\\\\-]*a[\\s_./\\\\-]*n[\\s_./\\\\-]*t[\\s_./\\\\-]*s|p[\\s_./\\\\-]*r[\\s_./\\\\-]*e[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|s[\\s_./\\\\-]*h[\\s_./\\\\-]*o[\\s_./\\\\-]*t[\\s_./\\\\-]*a[\\s_./\\\\-]*s|i[\\s_./\\\\-]*n[\\s_./\\\\-]*f[\\s_./\\\\-]*a[\\s_./\\\\-]*n[\\s_./\\\\-]*t|b[\\s_./\\\\-]*a[\\s_./\\\\-]*b[\\s_./\\\\-]*i[\\s_./\\\\-]*e[\\s_./\\\\-]*s|m[\\s_./\\\\-]*i[\\s_./\\\\-]*n[\\s_./\\\\-]*o[\\s_./\\\\-]*r[\\s_./\\\\-]*s|l[\\s_./\\\\-]*o[\\s_./\\\\-]*l[\\s_./\\\\-]*i[\\s_./\\\\-]*s|s[\\s_./\\\\-]*h[\\s_./\\\\-]*o[\\s_./\\\\-]*t[\\s_./\\\\-]*a|c[\\s_./\\\\-]*h[\\s_./\\\\-]*i[\\s_./\\\\-]*l[\\s_./\\\\-]*d|m[\\s_./\\\\-]*i[\\s_./\\\\-]*n[\\s_./\\\\-]*o[\\s_./\\\\-]*r|l[\\s_./\\\\-]*o[\\s_./\\\\-]*l[\\s_./\\\\-]*i|k[\\s_./\\\\-]*i[\\s_./\\\\-]*d[\\s_./\\\\-]*s|b[\\s_./\\\\-]*a[\\s_./\\\\-]*b[\\s_./\\\\-]*y|k[\\s_./\\\\-]*i[\\s_./\\\\-]*d)(?![a-z0-9])', '(?<![a-z0-9.])(?:(?:(?:1[0-7]|[0-9])|s[\\s_./\\\\-]*e[\\s_./\\\\-]*v[\\s_./\\\\-]*e[\\s_./\\\\-]*n[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|t[\\s_./\\\\-]*h[\\s_./\\\\-]*i[\\s_./\\\\-]*r[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|f[\\s_./\\\\-]*o[\\s_./\\\\-]*u[\\s_./\\\\-]*r[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|f[\\s_./\\\\-]*i[\\s_./\\\\-]*f[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|s[\\s_./\\\\-]*i[\\s_./\\\\-]*x[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|e[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*v[\\s_./\\\\-]*e[\\s_./\\\\-]*n|t[\\s_./\\\\-]*w[\\s_./\\\\-]*e[\\s_./\\\\-]*l[\\s_./\\\\-]*v[\\s_./\\\\-]*e|t[\\s_./\\\\-]*h[\\s_./\\\\-]*r[\\s_./\\\\-]*e[\\s_./\\\\-]*e|s[\\s_./\\\\-]*e[\\s_./\\\\-]*v[\\s_./\\\\-]*e[\\s_./\\\\-]*n|e[\\s_./\\\\-]*i[\\s_./\\\\-]*g[\\s_./\\\\-]*h[\\s_./\\\\-]*t|z[\\s_./\\\\-]*e[\\s_./\\\\-]*r[\\s_./\\\\-]*o|f[\\s_./\\\\-]*o[\\s_./\\\\-]*u[\\s_./\\\\-]*r|f[\\s_./\\\\-]*i[\\s_./\\\\-]*v[\\s_./\\\\-]*e|n[\\s_./\\\\-]*i[\\s_./\\\\-]*n[\\s_./\\\\-]*e|o[\\s_./\\\\-]*n[\\s_./\\\\-]*e|t[\\s_./\\\\-]*w[\\s_./\\\\-]*o|s[\\s_./\\\\-]*i[\\s_./\\\\-]*x|t[\\s_./\\\\-]*e[\\s_./\\\\-]*n)[\\s_./\\\\-]*(?:y[\\s_./\\\\-]*o|years?[\\s_./\\\\-]*old)|age[\\s_./\\\\-]*:?[\\s_./\\\\-]*(?:(?:1[0-7]|[0-9])|s[\\s_./\\\\-]*e[\\s_./\\\\-]*v[\\s_./\\\\-]*e[\\s_./\\\\-]*n[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|t[\\s_./\\\\-]*h[\\s_./\\\\-]*i[\\s_./\\\\-]*r[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|f[\\s_./\\\\-]*o[\\s_./\\\\-]*u[\\s_./\\\\-]*r[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|f[\\s_./\\\\-]*i[\\s_./\\\\-]*f[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|s[\\s_./\\\\-]*i[\\s_./\\\\-]*x[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|e[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*v[\\s_./\\\\-]*e[\\s_./\\\\-]*n|t[\\s_./\\\\-]*w[\\s_./\\\\-]*e[\\s_./\\\\-]*l[\\s_./\\\\-]*v[\\s_./\\\\-]*e|t[\\s_./\\\\-]*h[\\s_./\\\\-]*r[\\s_./\\\\-]*e[\\s_./\\\\-]*e|s[\\s_./\\\\-]*e[\\s_./\\\\-]*v[\\s_./\\\\-]*e[\\s_./\\\\-]*n|e[\\s_./\\\\-]*i[\\s_./\\\\-]*g[\\s_./\\\\-]*h[\\s_./\\\\-]*t|z[\\s_./\\\\-]*e[\\s_./\\\\-]*r[\\s_./\\\\-]*o|f[\\s_./\\\\-]*o[\\s_./\\\\-]*u[\\s_./\\\\-]*r|f[\\s_./\\\\-]*i[\\s_./\\\\-]*v[\\s_./\\\\-]*e|n[\\s_./\\\\-]*i[\\s_./\\\\-]*n[\\s_./\\\\-]*e|o[\\s_./\\\\-]*n[\\s_./\\\\-]*e|t[\\s_./\\\\-]*w[\\s_./\\\\-]*o|s[\\s_./\\\\-]*i[\\s_./\\\\-]*x|t[\\s_./\\\\-]*e[\\s_./\\\\-]*n)|under[\\s_./\\\\-]*(?:18|eighteen))(?![a-z0-9])', '幼[\\s_./\\\\-]*女|萝[\\s_./\\\\-]*莉|蘿[\\s_./\\\\-]*莉|正[\\s_./\\\\-]*太|儿[\\s_./\\\\-]*童|兒[\\s_./\\\\-]*童|小[\\s_./\\\\-]*孩|小[\\s_./\\\\-]*学[\\s_./\\\\-]*生|小[\\s_./\\\\-]*學[\\s_./\\\\-]*生|初[\\s_./\\\\-]*中[\\s_./\\\\-]*生|中[\\s_./\\\\-]*学[\\s_./\\\\-]*生|中[\\s_./\\\\-]*學[\\s_./\\\\-]*生|幼[\\s_./\\\\-]*儿[\\s_./\\\\-]*园|幼[\\s_./\\\\-]*兒[\\s_./\\\\-]*園|童[\\s_./\\\\-]*颜|童[\\s_./\\\\-]*顏|未[\\s_./\\\\-]*成[\\s_./\\\\-]*年', '(?<![0-9零〇一二三四五六七八九十百千万.])(?:(?:1[0-7]|[0-9])|(?:十[一二三四五六七]?|[零一二三四五六七八九]))\\s*[岁歲]|未\\s*[满滿]\\s*(?:18|十八)\\s*(?:[岁歲])?']
_MINOR_PATTERNS = [re.compile(source) for source in _MINOR_PATTERN_SOURCES]
_MINOR_HIDDEN = re.compile('[\\x00-\\x08\\x0e-\\x1f\\x7f-\\x9f\\u00ad\\u034f\\u061c\\u180e\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u206f\\ufe00-\\ufe0f\\ufeff]')


def _minor_normalized(text):
    value, offsets = [], []
    for index, char in enumerate(text):
        normalized = unicodedata.normalize('NFKC', char).lower()
        for part in normalized:
            if _MINOR_HIDDEN.fullmatch(part):
                continue
            value.append('-' if part in '‐‑‒–—−' else part)
            offsets.append((index, index + 1))
    return ''.join(value), offsets


def minor_risk_spans(text):
    normalized, offsets = _minor_normalized(text)
    spans = sorted((offsets[m.start()][0], offsets[m.end() - 1][1])
                   for pattern in _MINOR_PATTERNS for m in pattern.finditer(normalized))
    merged = []
    for start, end in spans:
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(end, merged[-1][1]))
        else:
            merged.append((start, end))
    return merged


def contains_minor_risk(text):
    return bool(minor_risk_spans(text))


def filter_minor_text(text):
    for start, end in reversed(minor_risk_spans(text)):
        text = text[:start] + text[end:]
    return text


_NUMBER = r'[-+]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)'
_WEIGHT = re.compile(_NUMBER + r'::')
_PAREN_WEIGHT = re.compile(r':\s*' + _NUMBER + r'\s*$')


def _key(value):
    return re.sub(r'[A-Z]', lambda match: match[0].lower(), re.sub(r'\s+', ' ', value.replace('_', ' ').strip()))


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
        # Rules select tag identity; original wrappers are retained only for restoration.
        result.extend(('plain', leaf['key']) for leaf in _leaves(keyword))
    return set(result)


def _matches(leaf, selectors):
    return ('plain', leaf['key']) in selectors or ('weighted', _key(_render([leaf]))) in selectors


def filter_prompt_tags(text, keywords, minor_protection=False):
    selectors = _selectors(keywords)
    if not selectors and not minor_protection:
        return {'text': text, 'removed': [], 'protected': []}
    leaves = _leaves(text)
    kept, protected, removed = [], [], []
    occurrences = {}
    for index, leaf in enumerate(leaves):
        if (minor_protection and contains_minor_risk(leaf['raw'])) or _matches(leaf, selectors):
            removed.append(_render([leaf]))
            occurrences[leaf['key']] = occurrences.get(leaf['key'], 0) + 1
            protected.append({'text': _render([leaf]), 'raw': leaf['raw'], 'index': index,
                              'normalized': leaf['key'], 'occurrence': occurrences[leaf['key']],
                              'weights': [dict(wrapper) for wrapper in leaf['wrappers']]})
        else:
            kept.append(leaf)
    return {'text': _render(kept) if removed else text,
            'removed': removed, 'protected': protected}


def filter_text_tags(text, keywords, minor_protection=False):
    """Filter standalone tag phrases in request prose; preserve surrounding text."""
    keys = sorted((key for kind, key in _selectors(keywords)), key=len, reverse=True)
    if not keys and not minor_protection:
        return text
    terms = []
    for key in keys:
        # Enforce ASCII word boundaries only on ASCII edges so Chinese/CJK rules
        # still match inside continuous Chinese sentences in AI chat inputs.
        term = r'[ _\t]+'.join(re.escape(part) for part in key.split(' '))
        left = r'(?:(?<![A-Za-z0-9_:\\])|(?<=::))' if key[0].isascii() and (key[0].isalnum() or key[0] == '_') else ''
        right = r'(?:(?![A-Za-z0-9_:]|[.\-][A-Za-z0-9_])|(?=::))' if key[-1].isascii() and (key[-1].isalnum() or key[-1] == '_') else ''
        terms.append(left + r'(?:' + term + r')' + right)
    pattern = re.compile('|'.join(terms) if terms else r'(?!)', re.I)
    def remove(value):
        value = pattern.sub('', value)
        return filter_minor_text(value) if minor_protection else value
    output, start = [], 0
    # Parse complete weighted groups first so removing one tag never breaks its wrappers.
    for match in re.finditer(_NUMBER + r'::|[{\[(]', text):
        if match.start() < start or (match.start() and text[match.start() - 1] == '\\'):
            continue
        outer = _scan(text[match.start():])[0].get(0)
        if outer is None:
            continue
        end = match.start() + outer[2]
        group = text[match.start():end]
        filtered = filter_prompt_tags(group, keywords, minor_protection)
        if filtered['removed']:
            output.extend((remove(text[start:match.start()]), filtered['text']))
            start = end
    output.append(remove(text[start:]))
    return ''.join(output)

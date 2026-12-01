"""由现有深色样式生成浅色配色层 ui/theme-light.css。

只提取含颜色的声明，按原文件、原顺序、原选择器输出，因此优先级关系与深色版一致，
仅颜色被换算为浅色。手工微调写在 ui/light-tune.css，二者都在 app.py 中最后载入。
修改任意 CSS 的颜色后重新运行：python build_light_theme.py
"""
from pathlib import Path
import colorsys
import json
import re

UI = Path(__file__).resolve().parent / 'ui'
SOURCES = tuple(name for name in json.loads((UI / 'ui-manifest.json').read_text(encoding='utf-8'))['styles']
                if name not in ('theme-light.css', 'light-tune.css', 'artist-styles.css', 'ui-tidy.css'))
COLOR_PROPS = re.compile(r'^(color|background(-color|-image)?|border(-(top|right|bottom|left|block|inline)(-start|-end)?)?(-color)?|outline(-color)?|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|text-decoration(-color)?|column-rule(-color)?|scrollbar-color|-webkit-text-fill-color|--[\w-]+)$')
TEXT_VARS = re.compile(r'text|muted|accent|green|rose|danger|gold$|blue|red|amber|ink')
WARM_HUE = 0.11  # 中性色统一偏暖，避免旧版蓝灰色残留
COLOR = re.compile(r'#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{4}\b|#[0-9a-fA-F]{3}\b|rgba?\([^)]*\)|\b(white|black)\b')


def parse_color(token):
    t = token.lower()
    if t == 'white':
        return 1, 1, 1, 1
    if t == 'black':
        return 0, 0, 0, 1
    if t.startswith('#'):
        h = t[1:]
        if len(h) in (3, 4):
            h = ''.join(c * 2 for c in h)
        r, g, b = (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
        return r, g, b, int(h[6:8], 16) / 255 if len(h) == 8 else 1
    parts = [p.strip() for p in re.split(r'[,\s/]+', t[t.index('(') + 1:-1]) if p.strip()]
    r, g, b = (float(p[:-1]) / 100 if p.endswith('%') else float(p) / 255 for p in parts[:3])
    a = 1
    if len(parts) > 3:
        a = float(parts[3][:-1]) / 100 if parts[3].endswith('%') else float(parts[3])
    return r, g, b, a


def fmt(r, g, b, a):
    out = '#' + ''.join('%02x' % round(max(0, min(1, v)) * 255) for v in (r, g, b))
    return out + ('%02x' % round(a * 255) if a < 0.999 else '')


def surface_l(l):
    return 0.975 - 0.55 * l if l <= 0.6 else 0.645 - (l - 0.6) * 1.6


def convert(token, role):
    r, g, b, a = parse_color(token)
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    if role == 'shadow':
        if l < 0.12:
            return fmt(0.17, 0.14, 0.1, a * 0.38)
        if l > 0.9:
            return fmt(1, 1, 1, min(1, a * 6)) if a < 0.2 else fmt(0.17, 0.14, 0.1, a * 0.3)
    if role == 'text':
        nl = 1 - l
        if s < 0.3:
            h, s = WARM_HUE, min(s, 0.12)
        if s > 0.3 and l > 0.25:
            nl = min(max(nl, 0.26), 0.42)
            s = min(1, s * 1.1)
        return fmt(*colorsys.hls_to_rgb(h, nl, s), a)
    # surface / line
    if a < 0.5 and (l > 0.9 or l < 0.05) and s < 0.2:
        return fmt(0.2, 0.16, 0.1, a * (0.9 if l > 0.9 else 0.45))
    if s > 0.42 and 0.33 <= l <= 0.66:
        return fmt(r, g, b, a)
    nl = surface_l(l)
    if s < 0.35:
        h, s = WARM_HUE, min(s, 0.16)
    elif nl > 0.8:
        s = min(s, 0.5)
    return fmt(*colorsys.hls_to_rgb(h, nl, s), a)


def role_for(prop):
    if prop.startswith('--'):
        name = prop[2:]
        if 'shadow' in name:
            return 'shadow'
        return 'text' if TEXT_VARS.search(name) else 'surface'
    if prop in ('color', 'fill', 'stroke', 'caret-color', '-webkit-text-fill-color', 'text-decoration', 'text-decoration-color', 'accent-color'):
        return 'text'
    if prop in ('box-shadow', 'text-shadow'):
        return 'shadow'
    return 'surface'


def split_top(text, sep):
    out, depth, quote, start = [], 0, None, 0
    for i, c in enumerate(text):
        if quote:
            if c == quote and text[i - 1] != '\\':
                quote = None
        elif c in '"\'':
            quote = c
        elif c == '(':
            depth += 1
        elif c == ')':
            depth -= 1
        elif c == sep and depth == 0:
            out.append(text[start:i])
            start = i + 1
    out.append(text[start:])
    return out


def block_end(css, i):
    depth, quote = 0, None
    while i < len(css):
        c = css[i]
        if quote:
            if c == quote and css[i - 1] != '\\':
                quote = None
        elif c in '"\'':
            quote = c
        elif c == '{':
            depth += 1
        elif c == '}':
            depth -= 1
            if depth == 0:
                return i
        i += 1
    raise ValueError('unbalanced braces')


def convert_declarations(body):
    out = []
    for decl in split_top(body, ';'):
        if ':' not in decl:
            continue
        prop, value = decl.split(':', 1)
        prop = prop.strip().lower()
        if not COLOR_PROPS.match(prop) or 'url(' in value:
            continue
        role = role_for(prop)
        if role == 'surface' and prop.startswith('--') and not COLOR.search(value):
            continue
        new, n = COLOR.subn(lambda m: convert(m.group(0), role), value)
        if n:
            out.append(prop + ':' + new.strip())
    return ';'.join(out)


def convert_block(css):
    css = re.sub(r'/\*.*?\*/', '', css, flags=re.S)
    out, i = [], 0
    while i < len(css):
        j = css.find('{', i)
        k = css.find(';', i)
        if j < 0:
            break
        if 0 <= k < j and css[i:k].strip().startswith('@'):
            i = k + 1
            continue
        prelude = css[i:j].strip()
        end = block_end(css, j)
        inner = css[j + 1:end]
        if prelude.startswith(('@media', '@supports', '@container', '@layer')):
            converted = convert_block(inner)
            if converted:
                out.append(prelude + '{' + converted + '}')
        elif not prelude.startswith('@'):
            decls = convert_declarations(inner)
            if decls:
                out.append(prelude + '{' + decls + '}')
        i = end + 1
    return '\n'.join(out)


def main():
    parts = ['/* 自动生成：python build_light_theme.py。请勿手改，微调写在 light-tune.css。 */']
    for name in SOURCES:
        parts.append('/* ' + name + ' */\n' + convert_block((UI / name).read_text(encoding='utf-8')))
    (UI / 'theme-light.css').write_text('\n'.join(parts) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()

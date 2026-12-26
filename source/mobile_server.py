"""LAN mobile access and offline QR pairing."""
import atexit
from collections import deque
import gzip
from http.cookies import SimpleCookie, CookieError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import re
import secrets
import socket
from string import Template
import threading
import time
from urllib.parse import parse_qs, quote, unquote, urlsplit
from public_identity import APP_TITLES


def _qr_parity(block, degree):
    """Reed–Solomon parity over QR's GF(256), with roots α⁰ through α^(degree-1)."""
    def multiply(a, b):
        product = 0
        while b:
            if b & 1:
                product ^= a
            a = (a << 1) ^ (0x11D if a & 128 else 0)
            b >>= 1
        return product

    polynomial = [1]
    root = 1
    for _ in range(degree):
        polynomial.append(0)
        for i in range(len(polynomial) - 1, 0, -1):
            polynomial[i] ^= multiply(polynomial[i - 1], root)
        root = multiply(root, 2)
    words = list(block) + [0] * degree
    for i in range(len(block)):
        factor = words[i]
        for j, coefficient in enumerate(polynomial):
            words[i + j] ^= multiply(coefficient, factor)
    return words[-degree:]


def _qr_penalty(grid):
    # Penalize long runs, false finder patterns, 2×2 blocks and uneven density.
    n = len(grid)
    score = abs(sum(map(sum, grid)) * 20 - 10 * n * n) // (n * n) * 10
    for i in range(1, n):
        a, b = grid[i - 1], grid[i]
        score += 3 * sum(a[j - 1] == a[j] == b[j] == b[j - 1] for j in range(1, n))
    for line in [*grid, *zip(*grid)]:
        bits = ''.join(map(str, line))
        score += sum(len(run) - 2 for run in re.findall('0{5,}|1{5,}', bits))
        padded = '0000' + bits + '0000'
        score += 40 * (padded.count('00001011101') + padded.count('10111010000'))
    return score


def _qr_matrix(version, words):
    n = 17 + 4 * version
    base = [[None] * n for _ in range(n)]
    for i in range(n):
        base[6][i] = base[i][6] = 1 - i % 2
    for cx, cy in [(3, 3), (n - 4, 3), (3, n - 4)]:
        for y in range(max(0, cy - 4), min(n, cy + 5)):
            for x in range(max(0, cx - 4), min(n, cx + 5)):
                base[y][x] = int(max(abs(x - cx), abs(y - cy)) not in (2, 4))
    if version > 1:  # Versions 2–6 have just one non-overlapping alignment target.
        for dy in range(-2, 3):
            for dx in range(-2, 3):
                base[n - 7 + dy][n - 7 + dx] = int(max(abs(dx), abs(dy)) != 1)
    base[n - 8][8] = 1
    # Both format strips, indexed by bit from least to most significant.
    strip = [(8, y) for y in (0, 1, 2, 3, 4, 5, 7, 8)] + [(x, 8) for x in (7, 5, 4, 3, 2, 1, 0)]
    copy = [(n - 1 - i, 8) for i in range(8)] + [(8, i) for i in range(n - 7, n)]
    for x, y in strip + copy:
        base[y][x] = 0

    bits = iter(''.join(f'{byte:08b}' for byte in words))
    cells = []
    rows = range(n - 1, -1, -1)
    for right in range(n - 1, 0, -2):
        if right <= 6:
            right -= 1  # Skip the timing column.
        for y in rows:
            for x in (right, right - 1):
                if base[y][x] is None:
                    cells.append((x, y, int(next(bits, '0'))))  # Zero remainder bits.
        rows = rows[::-1]

    def masked(mask):
        grid = [row[:] for row in base]
        for x, y, bit in cells:
            product = x * y % 2 + x * y % 3
            tests = ((x + y) % 2, y % 2, x % 3, (x + y) % 3, (y // 2 + x // 3) % 2,
                     product, product % 2, ((x + y) % 2 + x * y % 3) % 2)
            grid[y][x] = bit ^ (tests[mask] == 0)
        # Level L is 01; append ten BCH check bits and apply the fixed format mask.
        info = (8 | mask) << 10
        remainder = info
        for shift in range(4, -1, -1):
            if remainder & (1 << (10 + shift)):
                remainder ^= 0x537 << shift
        info ^= remainder ^ 0x5412
        for i, ((x, y), (u, v)) in enumerate(zip(strip, copy)):
            grid[y][x] = grid[v][u] = (info >> i) & 1
        return grid

    return min(map(masked, range(8)), key=_qr_penalty)


def qr_svg(text: str) -> str:
    """Encode a UTF-8 byte payload in the smallest QR version 1–6, ECC level L."""
    raw = text.encode('utf-8')
    # Total data codewords, parity codewords per block, equal-length block count.
    levels = [(19, 7, 1), (34, 10, 1), (55, 15, 1), (80, 20, 1), (108, 26, 1), (136, 18, 2)]
    for version, (capacity, parity, count) in enumerate(levels, 1):
        if len(raw) + 2 <= capacity:
            break
    else:
        raise ValueError('二维码内容不能超过 134 个 UTF-8 字节')
    bits = f'0100{len(raw):08b}' + ''.join(f'{byte:08b}' for byte in raw) + '0000'
    data = [int(bits[i:i + 8], 2) for i in range(0, len(bits), 8)]
    data.extend(([0xEC, 0x11] * capacity)[:capacity - len(data)])
    size = capacity // count
    blocks = [data[i:i + size] for i in range(0, capacity, size)]
    checks = [_qr_parity(block, parity) for block in blocks]
    words = [word for group in (blocks, checks) for column in zip(*group) for word in column]
    grid = _qr_matrix(version, words)
    # One horizontal run per subpath, with a four-module white quiet zone on all sides.
    edge = len(grid) + 8
    paths = []
    for y, row in enumerate(grid, 4):
        for run in re.finditer('1+', ''.join(map(str, row))):
            width = len(run[0])
            paths.append(f'M{run.start() + 4} {y}h{width}v1h-{width}z')
    return (f'<svg viewBox="0 0 {edge} {edge}" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges">'
            f'<rect width="{edge}" height="{edge}" fill="#fff"/><path fill="#000" d="{"".join(paths)}"/></svg>')


# Only actual Api methods. No dialogs, credentials, clipboard, login, shell,
# irreversible trash/maintenance operations, profile editing or server controls.
REMOTE_API_ALLOWLIST = frozenset("""
    bootstrap save_ui_language workspace_tabs save_workspace_tabs workspace_ui save_workspace_ui
    save_concise_workspace_ui save_concise_mode save_concise_auto_audit save_concise_fail_auto_ai
    gallery_snapshot gallery_more gallery_previews gallery_tail gallery_view save_gallery_view
    image image_titles image_folder image_lineages image_lineage_thumbnails image_edit_source
    image_prompt_comparison image_prompt_version_state switch_image_prompt_version
    save_draft load_image_draft activate_image_draft new_draft checkpoint revisions revision
    presets save_preset prompt_chunks save_prompt_chunks prompt_tag_index prompt_tokens
    set_prompt_autocomplete save_prompt_preferences save_advanced_prompts
    quote_cost cost_steps generate cancel_generation generation_status account
    quote_director_tool run_director_tool save_director_budget_mode quote_upscale upscale_image
    ai_state ai_workspace_state save_ai_workspace ai_model_options ai_models
    ai_ask ai_request_status ai_stop_agy ai_chat_mode set_ai_chat_mode ai_clear_status
    ai_pinned_models save_ai_pinned_models ai_recent_selections forget_ai_recent_selection
    ai_quick_tools ai_skills save_ai_skills ai_default_instruction apply_ai_shortcut
    ai_conversations ai_new_chat ai_select_chat ai_rename_chat ai_delete_chat ai_delete_turn
    chatgpt_status chatgpt_models ai_history ai_instructions ai_save_instructions
    ai_prompt_budget ai_validate_prompt_budget ai_applied ai_generation_status ai_apply_target
    ai_auto_generation_snapshot save_ai_auto_generate save_ai_replace_clean save_ai_new_chat_replace_old
    ai_gallery_reference ai_import_attachment_bytes ai_remove_attachment ai_pending_attachment_ids
    ai_preview_image_info ai_review_settings post_gen_review_settings continuous_last
    character_sort_settings image_organizing_settings generated_character_sort_options
    generated_character_sort_result image_reverse_state image_reverse_import
    artist_styles artist_categories artist_style_example artist_roll_preferences
    save_artist_roll_preferences gallery_roll_candidates read_local_image_style
    favorite_precise_references recent_precise_references update_recent_precise_reference
    remove_recent_precise_reference precise_reference_thumbnails precise_reference_preview
    precise_reference_from_image precise_reference_from_bytes append_precise_references
    favorite_precise_reference_from_image favorite_precise_reference_from_bytes
    save_favorite_precise_reference remove_favorite_precise_reference
    import_bytes folders folder_order save_folder_order reset_folder_order
    folder_preferences save_folder_preferences set_gallery_folder set_archive_folder
    set_archive_subfolder_mode create_folder favorite rename_image move_images
    delete_image delete_images reorder_images promote_images save_image_lineage_settings
    workflow_index workflow workflow_previews create_workflow save_workflow save_workflow_core
    next_workflow_scene use_workflow_image finish_workflow_scene set_workflow_mode
    save_composed_image preview_send_filter save_send_filter save_workspace_send_filter
""".split())

_NETWORKS = tuple(map(ipaddress.ip_network, ('192.168.0.0/16', '10.0.0.0/8', '172.16.0.0/12', '100.64.0.0/10')))
_MANIFEST = {
    'short_name': 'NovelAI-Shang', 'id': '/', 'start_url': '/', 'scope': '/',
    'display': 'standalone', 'orientation': 'any', 'background_color': '#1a1815', 'theme_color': '#24201b',
    'icons': [{'src': f'/icon-{size}.png', 'sizes': f'{size}x{size}', 'type': 'image/png'} for size in (192, 512)]
}
_SW = b"""'use strict';
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => event.respondWith(fetch(event.request)));
"""
_UNLOCK = Template("""<!doctype html><html lang="$lang"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#24201b"><link rel="manifest" href="/manifest.webmanifest">
<title>$title · $brand</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;
background:radial-gradient(ellipse at top,#463728,#1a1815 74%);font:16px/1.6 system-ui;color:#f6ebd6}
form{width:min(90vw,380px);border:1px solid #67543e;background:#24201b;border-radius:26px;padding:30px;
box-shadow:0 22px 75px #0005}img{width:64px;display:block;margin:auto}h1{text-align:center;font-size:23px}
p,small{color:#c9bfaf}input,button{width:100%;border-radius:14px;border:1px solid #846b50;padding:13px}
input{background:#181613;color:inherit;font:bold 28px monospace;text-align:center;letter-spacing:.25em}
button{cursor:pointer;margin:16px 0;background:#edca91;color:#312213;font:bold 16px system-ui}
[role=alert]{color:#ffbc9e}</style><form method="post" action="/pair">
<img src="/icon-192.png" alt=""><h1>$heading</h1>
<p>$hint</p>
<input name="code" aria-label="$label" type="text" inputmode="numeric" pattern="[0-9]{6}"
maxlength="6" autocomplete="one-time-code" placeholder="000000" required>
$error<button>$button</button><small>$warning</small></form></html>""")

# The pairing page runs before the user has access to the UI or its catalogues.
_PAIRING = {
    'zh': dict(lang='zh-CN', title='配对', heading='连接 ' + APP_TITLES['zh-CN'], label='6 位配对码',
               hint='请在电脑顶栏点击「手机端」，输入窗口中的 6 位配对码。', button='解锁工作台',
               warning='仅在可信的同一 Wi-Fi 下使用。HTTP 未加密。',
               invalid='配对信息无效，请重新输入。', limited='尝试过多，请在一分钟后重试。'),
    'en': dict(lang='en', title='Pair device', heading='Connect to ' + APP_TITLES['en'], label='6-digit pairing code',
               hint='Click “Mobile” in the top bar on your computer. Enter the 6-digit code shown there.',
               button='Unlock', warning='Use only on the same trusted Wi-Fi network. HTTP is not encrypted.',
               invalid='Invalid pairing details. Try again.', limited='Too many attempts. Try again in one minute.'),
    'ja': dict(lang='ja', title='ペアリング', heading=APP_TITLES['ja'] + 'に接続', label='6 桁のペアリングコード',
               hint='パソコンの上部バーで「スマホ」をクリックし、表示された 6 桁のコードを入力してください。',
               button='ロックを解除', warning='同じ信頼できる Wi-Fi 内でのみ使用してください。HTTP は暗号化されません。',
               invalid='ペアリング情報が正しくありません。入力し直してください。', limited='試行回数が多すぎます。1 分後に再度お試しください。'),
}


def detect_lan_ips():
    try:
        addresses = socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET, socket.SOCK_STREAM)
    except socket.gaierror:
        return ['127.0.0.1']
    ips = {ipaddress.IPv4Address(row[4][0]) for row in addresses}
    return [str(ip) for net in _NETWORKS for ip in sorted(ips)
            if net.network_address < ip < net.broadcast_address] or ['127.0.0.1']


def _remote_html(html):
    # A desktop WebView also uses HTTP, but attaches pywebview asynchronously.
    return (html.replace('<html ', '<html data-mobile-server ', 1)
            .replace("img-src data:; connect-src 'none'",
                     "img-src data: 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'", 1)
            .encode('utf-8'))


def _public(value):
    """Return a copy: never scrub the desktop's cached state in place."""
    if isinstance(value, dict):
        return {key: _public(item) for key, item in value.items() if key not in (
            'data_dir', 'path', 'access_token', 'refresh_token', 'id_token', 'api_key', 'token', 'client_secret')}
    if isinstance(value, (list, tuple)):
        return [_public(item) for item in value]
    return value


class _MobileHTTPServer(ThreadingHTTPServer):
    request_queue_size = 128
    daemon_threads = True


class MobileServer:
    def __init__(self, api, render, icons):
        self.api = api
        self.render = render
        self.icons = icons
        self.lock = threading.RLock()
        self.httpd = None
        self.sessions = {}
        self.failures = deque()
        self.pair_code = self.access_token = ''

    def start(self, port=0):
        with self.lock:
            if self.httpd:
                return self.status()
            if type(port) is not int or not 0 <= port <= 65535:
                raise ValueError('请输入 0–65535 之间的端口号')
            ips = detect_lan_ips()
            html = _remote_html(self.render())
            compressed = gzip.compress(html, compresslevel=6)
            icons = self.icons()
            server = _MobileHTTPServer(('0.0.0.0', port), _Handler)
            # Keep each listener's immutable payload alive through outstanding responses.
            server.html, server.compressed, server.png = html, compressed, icons
            server.mobile = self
            port = server.server_port
            self.urls = [f'http://{ip}:{port}/' for ip in ips]
            server.hosts = {f'{ip}:{port}' for ip in [*ips, '127.0.0.1', 'localhost']}
            self.httpd = server
            self.reset()
            threading.Thread(target=server.serve_forever, args=(0.1,), daemon=True).start()
            atexit.register(self.stop)
            return self.status()

    def stop(self):
        with self.lock:
            if self.httpd:
                server, self.httpd = self.httpd, None
                self.sessions.clear()
                self.access_token = self.pair_code = ''
                self.qrs = []
                server.shutdown()
                server.server_close()
                atexit.unregister(self.stop)
            return self.status()

    def reset(self):
        with self.lock:
            if not self.httpd:
                raise ValueError('请先开启手机局域网访问')
            self.access_token = secrets.token_urlsafe(18)
            old = self.pair_code
            while self.pair_code == old:
                self.pair_code = f'{secrets.randbelow(1000000):06d}'
            self.sessions.clear()
            self.failures.clear()
            self.qrs = [qr_svg(url + '?pair=' + self.access_token) for url in self.urls]
            return self.status()

    def status(self):
        with self.lock:
            if not self.httpd:
                return dict(running=False, urls=[], primary_url='', pair_code='', qr_svg='', qr_svgs=[],
                            port=0, client_count=0, warning='')
            warning = '仅限可信 Wi-Fi，HTTP 未加密。已配对设备可查看图库、修改作品并使用付费额度。'
            if self.urls[0].startswith('http://127.'):
                warning = '未检测到局域网地址，请检查 Wi-Fi。' + warning
            return dict(running=True, urls=self.urls[:], primary_url=self.urls[0], pair_code=self.pair_code,
                        qr_svg=self.qrs[0], qr_svgs=self.qrs[:], port=self.httpd.server_port,
                        client_count=len(self.sessions), warning=warning)

    def pair(self, server, address, value, manual):
        with self.lock:
            if self.httpd is not server:
                return 401, None
            if manual:
                now = time.monotonic()
                while self.failures and self.failures[0][0] <= now - 60:
                    self.failures.popleft()
                if len(self.failures) >= 30 or sum(ip == address for _, ip in self.failures) >= 5:
                    return 429, None
            expected = self.pair_code if manual else self.access_token
            if not secrets.compare_digest(value.encode(), expected.encode()):
                if manual:
                    self.failures.append((now, address))
                return 401, None
            cookie = secrets.token_urlsafe(32)
            self.sessions[cookie] = address
            return 302, cookie

    def authorized(self, server, token, session):
        with self.lock:
            return self.httpd is server and (
                session in self.sessions or secrets.compare_digest(token.encode(), self.access_token.encode()))


def _allowed_args(method, args):
    # Web clients must use existing accounts, never supply credentials or run local CLIs.
    if method == 'account':
        return not args
    if method == 'quote_cost':
        return len(args) <= 2
    if method in ('ai_ask', 'ai_models', 'ai_model_options'):
        return args and args[0] not in ('local_codex', 'local_agy')
    if method == 'generate' and len(args) > 6 and args[6]:
        return args[6]['selection']['pid'] not in ('local_codex', 'local_agy')
    if method == 'generated_character_sort_options' and args and args[0]:
        return args[0]['active'] not in ('local_codex', 'local_agy')
    return True


class _Handler(BaseHTTPRequestHandler):
    timeout = 20

    def log_message(self, format, *args):
        # Request targets may contain the QR secret.
        return

    def _send(self, status, body=b'', mime='text/html; charset=utf-8', **headers):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        for key, value in headers.items():
            self.send_header(key.replace('_', '-'), value)
        self.end_headers()
        if self.command != 'HEAD' and body:
            self.wfile.write(body)

    def _json(self, status, **value):
        self._send(status, json.dumps(value, ensure_ascii=False, allow_nan=False).encode(), 'application/json; charset=utf-8')

    def _pair(self, value, manual):
        status, cookie = self.server.mobile.pair(self.server, self.client_address[0], value, manual)
        if cookie:
            return self._send(302, Location='/', Set_Cookie=f'desk_session={cookie}; Path=/; HttpOnly; SameSite=Lax')
        self._unlock(status)

    def _pairing_page(self):
        tags = self.headers.get('Accept-Language', '').lower().split(',')
        languages = (tag.split(';')[0].strip().split('-')[0] for tag in tags)
        return next((_PAIRING[lang] for lang in languages if lang in _PAIRING), _PAIRING['zh'])

    def _unlock(self, status):
        page = self._pairing_page()
        error = ''
        if status != 200:
            message = page['limited' if status == 429 else 'invalid']
            error = f'<p role="alert">{message}</p>'
        html = _UNLOCK.substitute(page, brand=APP_TITLES[page['lang']], error=error)
        self._send(status, html.encode(), Vary='Accept-Language')

    def _export(self, path):
        match = re.fullmatch(r'/export-drag/([0-9a-f]{64})/([^/]+)', path)
        if not match:
            return self._send(400)
        name = unquote(match[2])
        if name.startswith('.') or not re.fullmatch(r'[^\\/:*?"<>|\x00-\x1f\x7f]{1,160}\.png', name, re.I):
            return self._send(400)
        api = self.server.mobile.api
        try:
            with api._store.lock:
                data = api._export_png_path(match[1]).read_bytes()
        except (ValueError, OSError):
            return self._send(404)
        self._send(200, data, 'image/png', Content_Disposition="attachment; filename=image.png; filename*=UTF-8''" + quote(name))

    def _rpc(self, method, raw):
        try:
            request = json.loads(raw)
            if not isinstance(request, dict) or set(request) != {'args'} or not isinstance(request['args'], list):
                return self._json(400, error='请求格式应为 {"args": [...]}')
            args = request['args']
            if not _allowed_args(method, args):
                return self._json(403, error='该操作仅限桌面端')
            result = _public(getattr(self.server.mobile.api, method)(*args))
            if method == 'bootstrap':
                result['drag_export_base'] = '/export-drag'
            elif method == 'ai_state':
                for profile in result['profiles']:
                    for key in ('key', 'base_url', 'workspace'):
                        profile.pop(key, None)
            self._json(200, result=result)
        except (ValueError, RuntimeError) as exc:
            # Preserve user-facing validation errors, not local paths or credentials.
            message = str(exc)
            if re.search(r'(?i)[a-z]:[\\/]|\\\\|Bearer\s|api[_-]?key\s*[:=]', message):
                message = '请求失败，请在电脑端检查连接与文件状态'
            self._json(400, error=message)
        except (TypeError, KeyError, IndexError, AttributeError, RecursionError, OverflowError):
            self._json(400, error='调用参数无效')
        except OSError:
            self._json(500, error='文件或网络操作失败，请检查电脑端状态')

    def _dispatch(self):
        mobile = self.server.mobile
        post = self.command == 'POST'
        raw_length = self.headers.get('Content-Length', '')
        length = int(raw_length) if re.fullmatch('[0-9]{1,9}', raw_length) else -1
        # Closing with unread POST data can turn a 401/403 into WinError 10053.
        # Read small envelopes as bytes only; never parse or accept uploads before authorization.
        body = self.rfile.read(length) if post and 0 <= length <= 65536 else None
        host = self.headers.get('Host')
        ip = ipaddress.IPv4Address(self.client_address[0])
        if host not in self.server.hosts or not (ip.is_loopback or any(ip in net for net in _NETWORKS)):
            return self._json(403, error='仅允许通过本机局域网地址连接')
        if self.headers.get('Origin', 'http://' + host) != 'http://' + host:
            return self._json(403, error='禁止跨来源访问')
        url = urlsplit(self.path)
        path = url.path
        token = self.headers.get('X-Desk-Token', '')
        cookies = SimpleCookie()
        try:
            cookies.load(self.headers.get('Cookie', ''))
        except CookieError:
            return self._json(401, error='无效的会话')
        session = cookies['desk_session'].value if 'desk_session' in cookies else ''
        authorized = mobile.authorized(self.server, token, session)
        rpc = path.startswith('/api/')
        export = path.startswith('/export-drag/')
        if (rpc or export) and not authorized:
            return self._json(401, error='会话已失效，请重新配对')
        if self.command not in ('GET', 'HEAD', 'POST'):
            return self._send(405)
        if rpc and path[5:] not in REMOTE_API_ALLOWLIST:
            return self._json(403, error='此功能仅限电脑端使用')
        if post:
            if not rpc and path != '/pair':
                return self._send(405 if export else 404)
            content_type = 'application/json' if rpc else 'application/x-www-form-urlencoded'
            if self.headers.get_content_type() != content_type or self.headers.get('Transfer-Encoding'):
                return self._json(415, error='不支持的请求格式')
            if not 0 <= length <= (224_000_000 if rpc else 128):
                return self._json(413, error='请求长度无效或内容过大')
            if body is None:
                body = self.rfile.read(length)
            if len(body) != length:
                return self._json(400, error='请求内容不完整')
            if not rpc:
                code = parse_qs(body.decode('utf-8', 'replace')).get('code', [''])[0]
                return self._pair(code, True)
            if not mobile.authorized(self.server, token, session):  # Revoked during upload?
                return self._json(401, error='会话已失效，请重新配对')
            return self._rpc(path[5:], body)
        if rpc:
            return self._send(405, Allow='POST')
        if export:
            return self._export(path)
        if path == '/manifest.webmanifest':
            language = self._pairing_page()['lang']
            manifest = dict(_MANIFEST, lang=language, name=APP_TITLES[language])
            return self._send(200, json.dumps(manifest, ensure_ascii=False).encode(),
                              'application/manifest+json', Vary='Accept-Language')
        if path == '/sw.js':
            return self._send(200, _SW, 'text/javascript; charset=utf-8')
        if path in ('/icon-192.png', '/icon-512.png', '/favicon.ico'):
            return self._send(200, self.server.png[512 if path == '/icon-512.png' else 192], 'image/png')
        if path not in ('/', '/index.html'):
            return self._send(404)
        params = parse_qs(url.query, keep_blank_values=True)
        if 'pair' in params:
            return self._pair(params['pair'][0], False)
        if not authorized:
            return self._unlock(200)
        accepted = self.headers.get('Accept-Encoding', '').split(',')
        if any(re.fullmatch(r'gzip(?:\s*;\s*q\s*=\s*(?:1(?:\.0*)?|0\.\d*[1-9]\d*))?', item.strip(), re.I)
               for item in accepted):
            return self._send(200, self.server.compressed, Vary='Accept-Encoding', Content_Encoding='gzip')
        self._send(200, self.server.html, Vary='Accept-Encoding')

    do_GET = do_HEAD = do_POST = _dispatch
    do_PUT = do_PATCH = do_DELETE = do_OPTIONS = _dispatch

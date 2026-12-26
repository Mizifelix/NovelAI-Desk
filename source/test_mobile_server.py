import base64
import gzip
import hashlib
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from xml.etree import ElementTree

from PIL import Image
import app
from test_app import OfflinePromptTests
from mobile_server import REMOTE_API_ALLOWLIST, detect_lan_ips, qr_svg


class QRTests(unittest.TestCase):
    def test_byte_capacity_and_quiet_zone(self):
        for version, limit in enumerate((17, 32, 53, 78, 106, 134), 1):
            with self.subTest(version=version):
                edge = 17 + 4 * version + 8
                svg = ElementTree.fromstring(qr_svg('A' * limit))
                self.assertEqual(svg.tag, '{http://www.w3.org/2000/svg}svg')
                self.assertEqual(svg.attrib['viewBox'], f'0 0 {edge} {edge}')
                self.assertEqual(svg[0].attrib['fill'], '#fff')
                self.assertEqual(svg[1].attrib['fill'], '#000')
                self.assertTrue(svg[1].attrib['d'].startswith('M4 4h7v1h-7z'))
        with self.assertRaises(ValueError):
            qr_svg('码' * 45)  # 135 UTF-8 bytes

    def test_svg_modules_match_independent_byte_mode_vectors(self):
        # Reference module matrices: qrcode-terminal, ECC L, masks 2 and 0.
        for text, digest in [
            ('http://192.168.1.15:4567/?pair=abcdefghijklmnopqrstuvwx',
             'ec7b5da30dc51a9ecc4f3aaf96856e3d5d5e30a30ff022b0fcd2ed7186e398a0'),
            ('A' * 134, 'dba273d5c6d158633f3f76444fc1228f599314db8282db556fa45da26f5e2a9f')
        ]:
            svg = ElementTree.fromstring(qr_svg(text))
            n = int(svg.attrib['viewBox'].split()[2]) - 8
            grid = bytearray(b'0' * (n * n))
            for x, y, w in re.findall(r'M(\d+) (\d+)h(\d+)v1h-\3z', svg[1].attrib['d']):
                start = (int(y) - 4) * n + int(x) - 4
                grid[start:start + int(w)] = b'1' * int(w)
            self.assertEqual(hashlib.sha256(grid).hexdigest(), digest)


class MobileTests(OfflinePromptTests):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.api = app.Api(self.root)
        self.addCleanup(self.api.close)
        self.mobile = self.api._mobile_server

        # Exercise real HTTP, but never publish the test library to nearby devices.
        def loopback(address, handler):
            self.assertEqual(address[0], '0.0.0.0')
            return ThreadingHTTPServer(('127.0.0.1', address[1]), handler)

        self.enterContext(patch('mobile_server.ThreadingHTTPServer', loopback))
        self.enterContext(patch('mobile_server.detect_lan_ips', return_value=['127.0.0.1']))
        self.assertFalse(self.api.mobile_server_status()['running'])
        self.state = self.api.start_mobile_server()
        self.token = self.mobile.access_token

    def request(self, url, method='GET', body=None, **headers):
        conn = HTTPConnection('127.0.0.1', self.state['port'], timeout=10)
        try:
            conn.request(method, url, body, headers)
            response = conn.getresponse()
            return response.status, response.headers, response.read()
        finally:
            conn.close()

    def rpc(self, method, args=None, **headers):
        body = json.dumps({'args': [] if args is None else args})
        status, _, data = self.request('/api/' + method, 'POST', body, **{'Content-Type': 'application/json', **headers})
        return status, json.loads(data)

    def cookie(self):
        status, headers, _ = self.request('/?pair=' + self.token)
        self.assertEqual(status, 302)
        self.assertEqual(headers['Location'], '/')
        self.assertEqual(headers['Referrer-Policy'], 'no-referrer')
        value = headers['Set-Cookie']
        self.assertIn('HttpOnly', value)
        self.assertIn('SameSite=Lax', value)
        self.assertNotIn(self.token, value)
        return value.split(';')[0]

    def test_cookie_header_revocation_and_stop(self):
        self.assertRegex(self.token, r'^[A-Za-z0-9_-]{24}$')
        self.assertRegex(self.state['pair_code'], r'^[0-9]{6}$')
        self.assertEqual(self.api.start_mobile_server(), self.state)
        self.assertEqual(self.state['qr_svg'], qr_svg(self.state['primary_url'] + '?pair=' + self.token))
        self.assertEqual(self.rpc('bootstrap')[0], 401)
        self.assertEqual(self.request('/?pair=bad')[0], 401)
        self.assertEqual(self.request('/export-drag/nope')[0], 401)
        cookie = self.cookie()
        self.assertEqual(self.rpc('gallery_view', Cookie=cookie), (200, {'result': self.api.gallery_view()}))
        token = {'X-Desk-Token': self.token}
        self.assertEqual(self.rpc('gallery_view', **token)[0], 200)
        self.assertEqual(self.api.mobile_server_status()['client_count'], 1)
        changed = self.api.reset_mobile_token()
        self.assertNotEqual(changed['pair_code'], self.state['pair_code'])
        self.assertNotEqual(changed['qr_svg'], self.state['qr_svg'])
        self.assertEqual(changed['client_count'], 0)
        self.assertEqual(self.rpc('gallery_view', Cookie=cookie)[0], 401)
        self.assertEqual(self.rpc('gallery_view', **token)[0], 401)
        self.assertEqual(self.request('/?pair=' + self.token)[0], 401)
        self.assertFalse(self.api.stop_mobile_server()['running'])
        self.assertEqual(self.api.stop_mobile_server()['qr_svg'], '')
        with self.assertRaises(ConnectionRefusedError):
            self.request('/')

    def test_unlock_and_rate_limit(self):
        def unlock(code):
            return self.request('/pair', 'POST', 'code=' + code, **{'Content-Type': 'application/x-www-form-urlencoded'})
        status, _, page = self.request('/')
        self.assertEqual(status, 200)
        self.assertIn('配对码', page.decode())
        self.assertNotIn(b'pywebview', page)
        self.assertNotIn(self.token.encode(), page)
        status, headers, _ = unlock(self.state['pair_code'])
        self.assertEqual((status, headers['Location']), (302, '/'))
        self.assertEqual(self.rpc('bootstrap', Cookie=headers['Set-Cookie'].split(';')[0])[0], 200)
        for _ in range(5):
            self.assertEqual(unlock('invalid')[0], 401)
        self.assertEqual(unlock(self.state['pair_code'])[0], 429)
        self.cookie()  # QR remains usable while manual entry is throttled.

    def test_pairing_page_and_authenticated_language_choice(self):
        for tag, lang, label, error in [
            ('zh-CN', 'zh-CN', '6 位配对码', '配对信息无效'),
            ('en-US,en;q=0.9', 'en', '6-digit pairing code', 'Invalid pairing details'),
            ('ja-JP,en;q=0.8', 'ja', '6 桁のペアリングコード', 'ペアリング情報が正しくありません'),
        ]:
            with self.subTest(language=lang):
                status, headers, page = self.request('/', **{'Accept-Language': tag})
                self.assertEqual((status, headers['Vary']), (200, 'Accept-Language'))
                self.assertIn(f'<html lang="{lang}">', page.decode())
                self.assertIn(label, page.decode())
                self.assertIn(app.APP_TITLES[lang], page.decode())
                status, headers, manifest = self.request('/manifest.webmanifest', **{'Accept-Language': tag})
                self.assertEqual((status, headers['Vary']), (200, 'Accept-Language'))
                self.assertEqual(json.loads(manifest)['name'], app.APP_TITLES[lang])
                status, _, page = self.request('/?pair=invalid', **{'Accept-Language': tag})
                self.assertEqual(status, 401)
                self.assertIn(error, page.decode())
        self.assertEqual(self.rpc('save_ui_language', ['en'])[0], 401)
        cookie = self.cookie()
        self.assertEqual(self.rpc('save_ui_language', ['en'], Cookie=cookie), (200, {'result': 'en'}))
        self.assertEqual(self.rpc('bootstrap', Cookie=cookie)[1]['result']['ui_language'], 'en')
        self.assertEqual(self.rpc('save_ui_language', ['bad'], Cookie=cookie)[0], 400)

    def test_rpc_boundary_and_no_desktop_data(self):
        self.assertEqual(len(REMOTE_API_ALLOWLIST), 159)
        self.assertFalse(REMOTE_API_ALLOWLIST - set(dir(app.Api)))
        cookie = self.cookie()
        for name in ('open_folder', 'login', 'logout', 'locate_image', 'import_images', 'export_image',
                     'import_precise_references', 'copy_image_file', 'artist_open_quicktag', 'read_clipboard',
                     'save_token', 'ai_save_profile', 'ai_delete_profile', 'ai_test_profile', 'chatgpt_sign_in',
                     'mobile_server_status', 'start_mobile_server', 'stop_mobile_server', 'reset_mobile_token',
                     '_token', '__class__', 'empty_trash', 'close', 'unknown'):
            with self.subTest(name=name):
                self.assertEqual(self.rpc(name, Cookie=cookie)[0], 403)
        for name, args in [('ai_ask', ['local_codex']), ('ai_models', ['local_agy']), ('account', ['token'])]:
            self.assertEqual(self.rpc(name, args, Cookie=cookie)[0], 403)
        self.assertEqual(self.rpc('bootstrap', Cookie=cookie, Origin='http://wrong.invalid')[0], 403)
        self.assertEqual(self.rpc('bootstrap', Cookie=cookie, Host='wrong.invalid')[0], 403)
        self.assertEqual(self.rpc('bootstrap', {}, Cookie=cookie)[0], 400)
        self.assertEqual(self.request('/api/bootstrap', Cookie=cookie)[0], 405)
        self.assertEqual(self.request('/api/bootstrap', 'POST', '{}', Cookie=cookie)[0], 415)
        self.api._drag_export_base = 'desktop-only'
        state = self.rpc('bootstrap', Cookie=cookie)[1]['result']
        self.assertEqual(state['drag_export_base'], '/export-drag')
        self.assertNotIn('data_dir', state)
        with patch.object(self.api, 'ai_state', return_value={'profiles': [{'id': 'p', 'key': 'SECRET',
                                                                          'api_key': 'SECRET', 'base_url': 'SECRET'}]}):
            self.assertEqual(self.rpc('ai_state', Cookie=cookie)[1]['result']['profiles'], [{'id': 'p'}])

    def test_import_reference_and_authenticated_png_export(self):
        cookie = self.cookie()
        png = io.BytesIO()
        Image.new('RGB', (64, 64), 'teal').save(png, 'PNG')
        args = ['mobile.png', base64.b64encode(png.getvalue()).decode()]
        iid = self.rpc('import_bytes', args, Cookie=cookie)[1]['result']
        self.assertNotIn('path', self.rpc('image', [iid], Cookie=cookie)[1]['result'])
        self.assertEqual(self.rpc('precise_reference_from_bytes', args, Cookie=cookie)[0], 200)
        link = '/export-drag/' + iid + '/mobile.png'
        self.assertEqual(self.request(link)[0], 401)
        status, headers, data = self.request(link, Cookie=cookie)
        # The gallery embeds Desk metadata on import. Export the archived bytes, not the input stream.
        self.assertEqual((status, headers.get_content_type()), (200, 'image/png'))
        self.assertEqual(data, self.api._export_png_path(iid).read_bytes())
        for tail in ('../x.png', '%2e%2e%5cx.png', 'x%0a.png', 'x.exe'):
            self.assertEqual(self.request('/export-drag/' + iid + '/' + tail, Cookie=cookie)[0], 400)

    def test_pwa_and_compression(self):
        for path, mime in [('manifest.webmanifest', 'application/manifest+json'), ('sw.js', 'text/javascript'),
                           ('icon-192.png', 'image/png'), ('icon-512.png', 'image/png')]:
            status, headers, body = self.request('/' + path)
            self.assertEqual((status, headers.get_content_type()), (200, mime))
            self.assertEqual(headers['Cache-Control'], 'no-store')
            if path.endswith('png'):
                with Image.open(io.BytesIO(body)) as icon:
                    self.assertEqual(icon.size, (int(path[5:8]),) * 2)
                    self.assertEqual(icon.getpixel((0, 0))[3], 0)
            elif path == 'sw.js':
                self.assertNotIn(b'caches.', body)
                subprocess.run(['node', '--check', '-'], input=body, check=True)
            else:
                manifest = json.loads(body)
                self.assertEqual(manifest['short_name'], 'NovelAI-Shang')
                self.assertEqual((manifest['name'], manifest['display'], manifest['start_url']),
                                 ('NovelAI-Shang 工作台', 'standalone', '/'))
        cookie = self.cookie()
        status, headers, data = self.request('/', Cookie=cookie, **{'Accept-Encoding': 'br, gzip'})
        self.assertEqual((status, headers['Content-Encoding']), (200, 'gzip'))
        plain = self.request('/', Cookie=cookie, **{'Accept-Encoding': 'gzip;q=0'})[2]
        self.assertEqual(gzip.decompress(data), plain)
        self.assertIn(b'<html data-mobile-server ', plain)
        self.assertIn(b"connect-src 'self'", plain)
        self.assertNotIn(self.token.encode(), plain)
        self.assertNotIn('<html data-mobile-server ', app.render_ui_html())

    def test_chrome_remote_screens(self):
        chrome = Path(os.environ['PROGRAMFILES']) / 'Google/Chrome/Application/chrome.exe'
        script = Path(__file__).with_name('test_gallery_ui.js')
        png = io.BytesIO()
        Image.new('RGB', (256, 384), 'teal').save(png, 'PNG')
        self.api._store.archive(png.getvalue(), '离线预览')
        subprocess.run(['node', '--check', script], check=True)
        result = subprocess.run(['node', script, '--mobile-dom', chrome, self.root / 'chrome'],
                                input=self.state['primary_url'] + '?pair=' + self.token,
                                capture_output=True, text=True, encoding='utf-8', timeout=180)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        print('DOM: Mobile HTTP', result.stdout)

    def test_lan_address_priority(self):
        ips = ['127.0.0.1', '0.0.0.0', '169.254.10.2', '100.64.0.1', '10.1.2.3', '172.31.1.3', '192.168.0.6', '10.1.2.3']
        with patch('socket.getaddrinfo', return_value=[(0, 0, 0, '', (ip, 0)) for ip in ips]):
            self.assertEqual(detect_lan_ips(), ['192.168.0.6', '10.1.2.3', '172.31.1.3', '100.64.0.1'])
        with patch('socket.getaddrinfo', side_effect=socket.gaierror):
            self.assertEqual(detect_lan_ips(), ['127.0.0.1'])

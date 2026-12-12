"""Actual app.main injection + compact folder UI, drag/drop and move interactions."""
import html
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import app


SOURCE = Path(__file__).resolve().parent


def rendered_html():
    captured = {}
    class Event:
        def __iadd__(self, fn):
            return self
    def create_window(title, **options):
        captured.update(options)
        return SimpleNamespace(events=SimpleNamespace(closing=Event()))
    fake_webview = SimpleNamespace(create_window=create_window, start=lambda **kwargs: None)
    with patch.dict(sys.modules, webview=fake_webview), patch.object(app, 'Api', return_value=SimpleNamespace()), patch.object(sys, 'argv', ['app.py']):
        app.main()
    return captured['html']


class GalleryUITests(unittest.TestCase):
    def test_actual_rendering_and_offline_dom(self):
        rendered = rendered_html()
        self.assertNotIn('api.background_image()', rendered)
        self.assertFalse(hasattr(app.Api, 'background_image'))
        manifest = json.loads((SOURCE/'ui/ui-manifest.json').read_text(encoding='utf-8'))
        for marker, filename in manifest['scripts']:
            self.assertNotIn('// '+marker, rendered)
            self.assertIn((SOURCE/'ui'/filename).read_text(encoding='utf-8'), rendered)
        self.assertNotIn('/* APP_CSS */', rendered)
        for name in manifest['styles']:
            self.assertIn((SOURCE/'ui'/name).read_text(encoding='utf-8'), rendered)
        with tempfile.TemporaryDirectory(prefix='gallery_ui_') as directory:
            root=Path(directory)
            scripts=re.findall(r'<script\b[^>]*>(.*?)</script>', rendered, re.S)
            script=root/'rendered.js';script.write_text('\n'.join(scripts), encoding='utf-8')
            result=subprocess.run(['node','--check',str(script)],capture_output=True,text=True,encoding='utf-8')
            self.assertEqual(result.returncode,0,result.stderr)
            rendered=rendered.replace('<head>','<head><script>window.__galleryErrors=[];window.addEventListener("error",e=>window.__galleryErrors.push(e.message));window.addEventListener("unhandledrejection",e=>window.__galleryErrors.push(String(e.reason)));</script>',1)
            rendered=rendered.replace('</body>','<script>'+(SOURCE/'test_gallery_ui.js').read_text(encoding='utf-8')+'</script></body>')
            page=root/'gallery.html';page.write_text(rendered,encoding='utf-8')
            browser=Path(os.environ['PROGRAMFILES'])/'Google/Chrome/Application/chrome.exe'
            flags=[str(browser),'--headless=new','--disable-gpu','--in-process-gpu','--no-sandbox','--disable-background-networking','--no-first-run','--no-default-browser-check',
                   '--disable-component-update','--disable-sync','--disable-extensions','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND']
            # Chrome sizes the outer window. Measure this machine's non-client frame once.
            probe=subprocess.run([*flags,'--user-data-dir='+str(root/'probe'),'--window-size=1080,900','--dump-dom',
                                  'data:text/html,<body><script>document.body.textContent=innerWidth</script>'],
                                 capture_output=True,text=True,encoding='utf-8',timeout=30)
            self.assertEqual(probe.returncode,0,probe.stderr)
            match=re.search(r'<body>(\d+)</body>',probe.stdout)
            self.assertIsNotNone(match,probe.stdout)
            frame_width=1080-int(match[1])
            for theme, width in ((theme, width) for theme in ('light', 'dark') for width in (1080,1440)):
                themed = rendered
                if theme == 'dark':
                    for name in ('theme-light.css', 'light-tune.css'):
                        themed = themed.replace((SOURCE/'ui'/name).read_text(encoding='utf-8'), '')
                page.write_text(themed, encoding='utf-8')
                cmd=[*flags,'--user-data-dir='+str(root/('profile-'+theme+'-'+str(width))),
                     f'--window-size={width+frame_width},900','--virtual-time-budget=15000','--dump-dom',page.as_uri()]
                result=subprocess.run(cmd,capture_output=True,text=True,encoding='utf-8',timeout=60)
                self.assertEqual(result.returncode,0,result.stderr)
                match=re.search(r'<pre id="gallery-test-result">(.*?)</pre>',result.stdout,re.S)
                self.assertIsNotNone(match,'DOM test did not finish: '+result.stderr)
                data=json.loads(html.unescape(match[1]))
                print('DOM:',theme,width,json.dumps({k:v for k,v in data.items() if k!='checks'},ensure_ascii=False))
                self.assertIsNone(data.get('error'),data.get('error'))
                self.assertEqual(data['viewport']['width'],width)
                self.assertEqual(data['errors'],[])
                self.assertEqual(data['overflow'],0)
                self.assertGreaterEqual(data['passed'],2565)


if __name__ == '__main__':
    unittest.main()

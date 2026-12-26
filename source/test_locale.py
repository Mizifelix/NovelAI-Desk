"""Public UI catalogues: complete guide text and matching interpolation slots."""
import json
from pathlib import Path
import re
import subprocess
import unittest


UI = Path(__file__).parent / 'ui'


class LocaleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.messages = {}
        for marker, name in json.loads((UI / 'ui-manifest.json').read_text('utf-8'))['scripts']:
            if marker.startswith('LOCALE_') and name != 'locale.js':
                content = (UI / name).read_text('utf-8').strip()
                cls.messages.update(json.loads(content.removeprefix('DeskI18n.add(').removesuffix(');')))

    def test_language_pairs_and_slots(self):
        for source, translations in self.messages.items():
            self.assertEqual(len(translations), 2, source)
            slots = set(re.findall(r'\{\d+\}', source))
            for text in translations:
                self.assertTrue(text.strip(), source)
                self.assertEqual(set(re.findall(r'\{\d+\}', text)), slots, source)

    def test_guide_catalogue(self):
        # Read the JS values after string concatenation, not isolated source lines.
        code = (UI / 'app-guide.js').read_text('utf-8') + '\nconsole.log(JSON.stringify(APP_GUIDE_ITEMS));'
        result = subprocess.run(['node', '-'], input=code, capture_output=True, encoding='utf-8', check=True)
        for item in json.loads(result.stdout):
            for key in ('title', 'where', 'groupLabel', 'text'):
                value = item[key]
                if value not in self.messages:
                    for line in value.splitlines():
                        self.assertTrue(line in self.messages, f'{item["title"]}: {line}')

    def test_prompt_and_reference_messages(self):
        self.assertEqual(self.messages['专注执行'], ['Strict', '指示厳守'])
        for key in ('切换至专注执行模式（不自由发挥）', '切换至提示词模式', '切换至纯净对话模式',
                    '已将全部参考强度复位为 1.0', '已对齐底图比例 {0} × {1}', '已恢复默认改图参数',
                    '画师串 / 引用资料卡', '已读取本机 CLI 看图模型；登录状态：{0}；额度概览：{1}',
                    '本机 Antigravity 已不再列出「{0}」，已切换至「{1}」，可在模型列表中改选。'):
            self.assertTrue(key in self.messages, key)

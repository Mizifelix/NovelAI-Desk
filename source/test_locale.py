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

    def test_edit_and_studio_catalogue(self):
        for key in (
            '来源：当前预览图', '来源：图库其他图', '来源：本地导入图', '＋ 同步为参考图',
            '🖌 涂哪改哪', '🎨 整图微调 / 换风格', '✂ 一键抠图 / 换表情', '✨ 让 AI 帮我改这张图',
            '进阶细调', '边缘精准', '快速微调正面词', '快速微调本镜场景正面词', '写下想画的内容…',
            '底图与画稿不同，可载入底图词', '当前生图设置', '已涂 {0}%', '调参考',
            '精确参考 ×{0}（+{1}点）', '精确参考 ×{0}（{1}）', '精确参考 ×{0}（本次不使用）',
            '当前预览图按类型快挂', '当前画稿正面词 + {0} 个角色将与参考图共同生效',
            '✨ AI 写图生图词', '✨ AI 写局部重绘词', '✨ AI 配合参考改词', '编辑提示词 ↗',
            'AI 看改图底图', '当前模型不支持看图，仍会同步改图文字上下文',
            'AI 已更新提示词，可点击「{0}」', '改图底图须为 20 MB 以内的图片', '精确参考联动信息无效',
            '让 AI 写改图/重绘提示词', '让 AI 配合参考图改词', '快速切换 AI 模型（Alt+M）',
            '搜索模型、平台或账号 · ↑ ↓ 选择，Enter 切换', '★ 常用', '最近使用', '当前模型档位',
            '常用模型最多 12 套', '常用模型名称或标识无效，请勿填写密钥',
            '命名/整理 · F2 改名', '{0} · 点此改名（F2）', '复制图片文件', '复制图片文件失败：{0}',
            '已复制图片文件，可直接 Ctrl+V 粘贴到聊天或文件夹', '原图不存在，无法导出图片文件',
            '整理逗号、空格和重复短词，保留权重组 · Ctrl+Z 撤回', '再点清空', '只清空文字，保留附件',
            '例图下载超时，完整提示词已保存。', '例图下载超时，完整提示词已保留。',
        ):
            with self.subTest(source=key):
                en, ja = self.messages[key]
                self.assertNotRegex(en, r'[一-鿿]')
                self.assertNotEqual(ja, key)
        self.assertEqual(self.messages['推理档位 高'], ['High', '高'])
        self.assertEqual(self.messages['推理档位 关闭'], ['Off', 'オフ'])

import base64
import copy
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from PIL import Image, PngImagePlugin, ExifTags
from app import Api, DEFAULT, Store, build_request, crypt, draft_from_metadata, read_metadata


def fixture(metadata=True, color='#334966'):
    info = PngImagePlugin.PngInfo()
    comment = {'prompt':'watercolor, garden','uc':'blurry, text','seed':42,'steps':28,'scale':5,
               'model':'nai-diffusion-4-5-full','sampler':'k_euler_ancestral',
               'v4_prompt':{'caption':{'base_caption':'watercolor, garden','char_captions':[
                   {'char_caption':'black hair, red coat','centers':[{'x':.3,'y':.5}]},
                   {'char_caption':'white hair, blue coat','centers':[{'x':.7,'y':.5}]}]}},
               'v4_negative_prompt':{'caption':{'base_caption':'blurry, text','char_captions':[
                   {'char_caption':'hat'},{'char_caption':'glasses'}]}}}
    if metadata:
        info.add_text('Comment',json.dumps(comment))
        info.add_text('Source','NovelAI Diffusion V4.5')
        info.add_text('Description','watercolor, garden')
    output=io.BytesIO()
    Image.new('RGB',(256,320),color).save(output,format='PNG',pnginfo=info)
    return output.getvalue(),comment


class AppTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.root=Path(self.temp.name)
        self.api=Api(self.root)
        self.data,self.comment=fixture()

    def tearDown(self):
        self.temp.cleanup()

    def test_new_chat_replace_old_bool_restart(self):
        self.assertIs(self.api.bootstrap()['ai_new_chat_replace_old'], False)
        for enabled in (True, False):
            self.assertIs(self.api.save_ai_new_chat_replace_old(enabled), enabled)
            self.assertIs(Api(self.root).bootstrap()['ai_new_chat_replace_old'], enabled)
            for bad in (None, 0, 1, 'true', [], {}):
                with self.assertRaises(ValueError):
                    self.api.save_ai_new_chat_replace_old(bad)
                self.assertIs(Api(self.root).bootstrap()['ai_new_chat_replace_old'], enabled)

    def test_viewpoint_policy_scope_and_old_default_migration(self):
        from assistant_settings import (REPLACE_CLEAN_INSTRUCTIONS, VIEWPOINT_PROTOCOL_INSTRUCTIONS,
            _LEGACY_VIEWPOINT_INSTRUCTIONS, DEFAULT_INSTRUCTIONS,
            PROTOCOL_INSTRUCTIONS, CORE_DISABLED_PROTOCOL, INSTRUCTIONS_KEY, instruction_state, assistant_instructions)
        markers = ['五要素拆分约束', '摄影机位置 / 角色身体朝向 / 头部朝向 / 视线目标 / 镜头可见部位',
                   'as the opponent sees her', 'looking back over shoulder', 'profile partly visible',
                   'eye looking at...', '虹膜渐变', '多角色朝向负面严格按角色隔离', '四区负面反向自检',
                   'full back view', 'back of head only', "girl's face hidden", 'head completely turned away',
                   'facing away', 'distant tiny character', '禁止只做加法不删旧负面']
        for marker in markers:
            self.assertIn(marker, VIEWPOINT_PROTOCOL_INSTRUCTIONS)
            self.assertNotIn(marker, REPLACE_CLEAN_INSTRUCTIONS)
            self.assertNotIn(marker, DEFAULT_INSTRUCTIONS)
            self.assertNotIn(marker, PROTOCOL_INSTRUCTIONS)
        self.assertIn('更换背后/遮挡/远景视角时可清理冲突不可见五官', CORE_DISABLED_PROTOCOL)
        for custom in (DEFAULT_INSTRUCTIONS, '自定义旧版：保留原外貌'):
            self.api._store.put(INSTRUCTIONS_KEY, custom)
            for core in (False, True):
                protocol = PROTOCOL_INSTRUCTIONS if core else CORE_DISABLED_PROTOCOL
                for filtering in (False, True):
                    self.api.save_send_filter(dict(self.api.bootstrap()['send_filter'], enabled=filtering))
                    for clean in (False, True):
                        self.api.save_ai_replace_clean(clean)
                        text = assistant_instructions(self.api._store, core, skills=[])
                        self.assertEqual(text.count(VIEWPOINT_PROTOCOL_INSTRUCTIONS), 1)
                        self.assertEqual(text.count('五要素拆分约束'), 1)
                        self.assertEqual(text.count(REPLACE_CLEAN_INSTRUCTIONS), int(clean))
                        expected = custom + '\n\n' + protocol + '\n\n' + VIEWPOINT_PROTOCOL_INSTRUCTIONS
                        self.assertEqual(text, expected + ('\n\n' + REPLACE_CLEAN_INSTRUCTIONS if clean else ''))
        for legacy in (REPLACE_CLEAN_INSTRUCTIONS.split('\n画风层整块覆写：',1)[0],
                       REPLACE_CLEAN_INSTRUCTIONS, REPLACE_CLEAN_INSTRUCTIONS+'\n'+_LEGACY_VIEWPOINT_INSTRUCTIONS):
            self.api._store.put(INSTRUCTIONS_KEY, DEFAULT_INSTRUCTIONS+'\n'+legacy)
            self.assertEqual(instruction_state(self.api._store)['prompt'], DEFAULT_INSTRUCTIONS)
        custom='自定义：'+REPLACE_CLEAN_INSTRUCTIONS
        self.api._store.put(INSTRUCTIONS_KEY, custom)
        self.assertEqual(instruction_state(self.api._store)['prompt'], custom)

    def test_activate_image_atomic_without_revision_growth(self):
        import sqlite3
        iid=self.api._store.archive(self.data, 'A')
        baseline=self.api.load_image_draft(iid)
        self.api.checkpoint(baseline, 'explicit checkpoint')
        revision_count=len(self.api._store.run('SELECT * FROM revisions'))
        baseline['positive']='AI edit'
        self.api.save_draft(baseline, iid)
        ai=self.api.image_prompt_version_state(iid)
        connect=sqlite3.connect
        for i in range(10):
            with patch('app.sqlite3.connect', wraps=connect) as connections:
                current=self.api.activate_image_draft(iid)
            self.assertEqual(connections.call_count, 1)
            self.assertEqual(current['positive'], self.comment['prompt'])
            self.assertEqual(current['prompt_version'], 'original')
            self.assertEqual(current['prompt_revision'], ai['prompt_revision'])
        self.assertEqual(len(self.api._store.run('SELECT * FROM revisions')), revision_count)
        self.assertEqual(self.api._store.get('draft', None), current)
        self.assertEqual(self.api._store.get('draft_image_id', None), iid)
        self.assertIsNone(self.api._store.get('detached_draft_image_id', None))
        self.assertEqual(self.api.activate_image_draft(iid,'ai')['positive'], 'AI edit')
        self.assertEqual(self.api.activate_image_draft(iid,None)['positive'], 'AI edit')
        self.api.checkpoint(current, 'after browsing')
        self.assertEqual(len(self.api._store.run('SELECT * FROM revisions')), revision_count+1)
        self.api.load_image_draft(iid)
        self.assertEqual(len(self.api._store.run('SELECT * FROM revisions')), revision_count+2)
        self.assertEqual(self.api.switch_image_prompt_version(iid,'original')['positive'], current['positive'])

    def test_activate_image_failure_is_atomic(self):
        iid=self.api._store.archive(self.data, 'A')
        before=self.api._store.run('SELECT * FROM state ORDER BY key')
        for bad_id,version in [('missing','original'),(iid,'invalid')]:
            with self.assertRaises(ValueError):
                self.api.activate_image_draft(bad_id,version)
            self.assertEqual(self.api._store.run('SELECT * FROM state ORDER BY key'), before)

    def test_workspace_filter_restart_isolation_and_stale_cleanup(self):
        from send_filter_settings import validate_workspace_send_filter, WORKSPACE_SEND_FILTERS_KEY
        a = self.api._store.archive(self.data, 'A')
        b = self.api._store.archive(fixture(color='#123456')[0], 'B')
        empty = validate_workspace_send_filter(None)
        rules = {'image:'+a:dict(empty, scene_positive='A', character_negative='negative A'),
                 'image:'+b:dict(empty, enabled=False, character_positive='B'),
                 'story:frame-1':dict(empty, scene_negative='frame'), 'draft':dict(empty, scene_positive='draft')}
        for workspace, value in rules.items():
            self.assertEqual(self.api.save_workspace_send_filter(workspace, value), value)
        global_before = self.api.bootstrap()['send_filter']
        stored_before = self.api._store.get(WORKSPACE_SEND_FILTERS_KEY, {})
        for workspace, value in [('', empty), ('image:'+a, dict(empty, enabled='yes')), ('image:'+b, {})]:
            with self.assertRaises(ValueError):
                self.api.save_workspace_send_filter(workspace, value)
            self.assertEqual(self.api._store.get(WORKSPACE_SEND_FILTERS_KEY, {}), stored_before)
        self.api.save_workspace_send_filter('image:missing', dict(empty, scene_positive='stale'))
        self.api = Api(self.root)
        initial = self.api.bootstrap()
        self.assertEqual(initial['workspace_send_filters'], rules)
        self.assertEqual(initial['send_filter'], global_before)
        self.assertNotIn('image:missing', self.api._store.get(WORKSPACE_SEND_FILTERS_KEY, {}))
        changed = dict(rules['image:'+b], character_positive='B only')
        self.api.save_workspace_send_filter('image:'+b, changed)
        self.assertEqual(Api(self.root).bootstrap()['workspace_send_filters'], {**rules, 'image:'+b:changed})

    def test_generated_workspace_filters_inherit_restart_without_changing_signature(self):
        import inspect
        from send_filter_settings import validate_workspace_send_filter
        self.assertEqual(str(inspect.signature(Api.generate)),
            '(self, draft, max_cost=0, send_filter=None, destination=None, request_id=None, source_image_id=None, character_sort=None)')
        a = self.api._store.archive(self.data, 'A')
        c = self.api._store.archive(fixture(color='#112244')[0], 'C')
        rule = dict(validate_workspace_send_filter(None), scene_positive='A', character_negative='negative A')
        c_rule = dict(rule, scene_positive='C')
        self.api.save_workspace_send_filter('image:'+a, rule)
        self.api.save_workspace_send_filter('image:'+c, c_rule)
        output = io.BytesIO()
        with zipfile.ZipFile(output, 'w') as archive:
            archive.writestr('B.png', fixture(color='#224466')[0])
            archive.writestr('D.png', fixture(color='#335577')[0])
        with patch.object(self.api, '_token', return_value='offline'), patch.object(self.api, 'account',
                return_value={'tier':3, 'active':True, 'anlas':1872, 'usage':None}), patch.object(self.api, '_request', return_value=output.getvalue()):
            result = self.api.generate(dict(copy.deepcopy(DEFAULT), positive='offline garden'), source_image_id=a)
        self.assertEqual(result['status'], 'generated')
        b, d = result['ids']
        expected = {'image:'+iid:copy.deepcopy(rule) for iid in (a, b, d)}
        expected['image:'+c] = c_rule
        self.api = Api(self.root)
        self.assertEqual(self.api.bootstrap()['workspace_send_filters'], expected)
        expected['image:'+b]['scene_positive'] = 'B only'
        self.api.save_workspace_send_filter('image:'+b, expected['image:'+b])
        self.assertEqual(Api(self.root).bootstrap()['workspace_send_filters'], expected)
        # The next pure-backend frame inherits B's saved rules, not A or unrelated C.
        output = io.BytesIO()
        with zipfile.ZipFile(output, 'w') as archive:
            archive.writestr('E.png', fixture(color='#446688')[0])
        with patch.object(self.api, '_token', return_value='offline'), patch.object(self.api, 'account',
                return_value={'tier':3, 'active':True, 'anlas':1872, 'usage':None}), patch.object(self.api, '_request', return_value=output.getvalue()):
            e = self.api.generate(dict(copy.deepcopy(DEFAULT), positive='offline second frame'), source_image_id=b)['ids'][0]
        expected['image:'+e] = expected['image:'+b].copy()
        self.assertEqual(Api(self.root).bootstrap()['workspace_send_filters'], expected)

    def test_delete_prunes_only_target_filters_for_single_and_batch(self):
        from send_filter_settings import validate_workspace_send_filter
        for batch in (False, True):
            with self.subTest(batch=batch), tempfile.TemporaryDirectory() as root:
                api = Api(root)
                ids = [api._store.archive(fixture(color=color)[0], str(i))
                       for i, color in enumerate(('#123456', '#234567', '#345678'))]
                rule = dict(validate_workspace_send_filter(None), scene_positive='local')
                for workspace in ['draft', *('image:'+iid for iid in ids)]:
                    api.save_workspace_send_filter(workspace, rule)
                removed = ids[:2] if batch else ids[:1]
                if batch:
                    api.delete_images(removed)
                else:
                    api.delete_image(removed[0])
                self.assertEqual(Api(root).bootstrap()['workspace_send_filters'],
                                 {workspace:rule for workspace in ['draft', *('image:'+iid for iid in ids if iid not in removed)]})

    def test_delete_io_errors_rollback_filter_state_and_allow_retry(self):
        from send_filter_settings import validate_workspace_send_filter, load_workspace_send_filters
        for batch, cleanup in ((False, False), (True, False), (False, True), (True, True)):
            with self.subTest(batch=batch, cleanup=cleanup), tempfile.TemporaryDirectory() as root:
                api = Api(root)
                ids = [api._store.archive(fixture(color=color)[0], str(i)) for i, color in enumerate(('#123456', '#234567'))]
                rule = dict(validate_workspace_send_filter(None), scene_positive='keep on error')
                for iid in ids:
                    api.save_workspace_send_filter('image:'+iid, rule)
                before = load_workspace_send_filters(api._store)
                paths = api._store.image_paths(api._store.run('SELECT * FROM images WHERE id=?', (ids[0],))[0])
                original = {path:path.read_bytes() for path in paths.values()}
                unlink = Path.unlink
                def fail(path, *args, **kwargs):
                    if path == paths['parameters.json']:
                        raise PermissionError('fixture filter delete denied')
                    return unlink(path, *args, **kwargs)
                delete = lambda: api.delete_images(ids, cleanup) if batch else api.delete_image(ids[0], cleanup)
                with patch.object(Path, 'unlink', fail), self.assertRaisesRegex(PermissionError, 'fixture filter delete denied'):
                    delete()
                self.assertEqual(load_workspace_send_filters(Api(root)._store), before)
                self.assertEqual(len(api._store.run('SELECT id FROM images')), 2)
                if cleanup:
                    self.assertEqual({path:path.read_bytes() for path in paths.values()}, original)
                delete()
                remaining = {} if batch else {'image:'+ids[1]:rule}
                self.assertEqual(Api(root).bootstrap()['workspace_send_filters'], remaining)

    def test_exfat_late_failure_restores_files_and_filters_together(self):
        import errno
        from send_filter_settings import validate_workspace_send_filter, load_workspace_send_filters
        self.api.create_folder('rollback')
        iid = self.api._store.archive(self.data, 'A', folder='rollback')
        rule = dict(validate_workspace_send_filter(None), scene_positive='A')
        self.api.save_workspace_send_filter('image:'+iid, rule)
        paths = self.api._store.image_paths(self.api._store.run('SELECT * FROM images WHERE id=?', (iid,))[0])
        before = {path:path.read_bytes() for path in paths.values()}
        self.api._store.run("CREATE TRIGGER deny_filter_cleanup BEFORE INSERT ON state BEGIN SELECT RAISE(ABORT,'fixture late rollback'); END")
        with patch('app.os.link', side_effect=OSError(errno.EINVAL, 'exFAT')), patch.object(Path, 'read_bytes', side_effect=AssertionError('no rollback reads')):
            with self.assertRaisesRegex(Exception, 'fixture late rollback'):
                self.api.delete_images([iid], True)
        self.assertEqual({path:path.read_bytes() for path in paths.values()}, before)
        self.assertEqual(load_workspace_send_filters(self.api._store), {'image:'+iid:rule})
        self.assertEqual(list(self.root.glob('.delete-*')), [])
        self.api._store.run('DROP TRIGGER deny_filter_cleanup')
        self.assertEqual(Api(self.root).bootstrap()['workspace_send_filters'], {'image:'+iid:rule})
        with patch('app.os.link', side_effect=OSError(errno.EINVAL, 'exFAT')):
            self.api.delete_images([iid], True)
        self.assertEqual(Api(self.root).bootstrap()['workspace_send_filters'], {})

    def test_replacement_protocol_is_default_in_both_core_modes(self):
        from assistant_settings import (assistant_instructions, DEFAULT_INSTRUCTIONS,
                                        PROTOCOL_INSTRUCTIONS, CORE_DISABLED_PROTOCOL, INSTRUCTIONS_KEY,
                                        REPLACE_CLEAN_INSTRUCTIONS)
        markers = ['无需启用技能或点击快捷按钮', '跨四区', 'positive / negative',
                   'characters[*].positive / characters[*].negative', '旧姿势', '旧手脚摆放',
                   '旧负面限制', '侧坐扶座', '双手握车把', '双脚踩踏板',
                   'hands not holding handlebars', 'unnatural riding posture', 'plastic skin',
                   '保持当前统一姿势不变', '禁止根据旧对话或历史参考图编造新姿势',
                   '本轮输入及本轮新附图片为唯一改写依据', '不混入历史旧参考图',
                   '角色身份、服装、背景主体', '核心与只读规则', 'token_budget', '1471',
                   '主动去重、合并同义修饰', '冗余质量词', '碎片化整句加权',
                   '不破坏权重组', '允许完整返回、不拒回', '不阻断提交与生成']
        for marker in markers:
            self.assertIn(marker, REPLACE_CLEAN_INSTRUCTIONS)
        for protocol in (DEFAULT_INSTRUCTIONS, PROTOCOL_INSTRUCTIONS, CORE_DISABLED_PROTOCOL):
            self.assertNotIn(REPLACE_CLEAN_INSTRUCTIONS, protocol)
        for custom in (False, True):
            if custom:
                self.api._store.put(INSTRUCTIONS_KEY, '我的自定义固定指令')
            for enabled in (True, False):
                with self.subTest(custom=custom, core=enabled):
                    text = assistant_instructions(self.api._store, enabled, skills=[])
                    for marker in markers:
                        self.assertIn(marker, text)
                    self.assertNotIn('本次高级提示词已关闭', text)
                    self.assertEqual('本次核心锁定已关闭' in text, not enabled)
        self.assertTrue(CORE_DISABLED_PROTOCOL.startswith('本次核心锁定已关闭'))

    def test_style_shell_weight_recipe_and_negative_cleanup_contract(self):
        from assistant_settings import (assistant_instructions, DEFAULT_INSTRUCTIONS,
            PROTOCOL_INSTRUCTIONS, CORE_DISABLED_PROTOCOL, REPLACE_CLEAN_INSTRUCTIONS,
            INSTRUCTIONS_KEY)
        markers = [
            '画风层整块覆写',
            '换成这个画风',
            '只换画风',
            'positive 及受影响 characters[*].positive',
            '旧 artist:... 标签',
            '旧渲染媒介、线条、上色、光影、色调、质感、年份及旧画质模板词',
            'cel shading / painterly / muted colors / film grain',
            '完整采用新画风',
            '严禁降权或顺带保留哪怕一个旧画师标签',
            '0.2::artist:cierra_(ra-bit)::',
            '不是只替换顶部几词',
            '仅抽取参考的“画风壳”',
            '完整提示词、参考 JSON 或画师串示例',
            '2D / 3D / 厚涂 / 清线',
            '线条笔触、光影质感、色彩对比度',
            '配套画风正负面规则',
            '除非用户本次明确要求同时更改人物、外貌、服装、动作或背景',
            '禁止照抄参考中原有的人物身份、发色瞳色、体态服饰、姿势或具体景物道具',
            '完整保留当前图主体与角色设定',
            '权重结构与尺度按新画风统一调整',
            '以新画风权重配方为基准',
            '新画师比例权重、画风关键权重与画风配套负权重分布',
            '权重配比和表达节奏',
            '不擅自用旧图权重去覆盖或拼凑',
            '旧草稿权重尺度适配/降噪',
            '主体、环境、氛围句',
            '1.3~1.6::...::',
            '保留主体内容与必要关系',
            '拆平、降权或合并精简',
            '全稿权重密度与写法习惯',
            '轻权/稀疏权重',
            '压平旧稿渲染长句',
            '无论是否接近 Token 上限都要协调',
            '旧重权长句 × 新多画师加权',
            'NovelAI 5 数值共振、崩图或乱码图风险',
            '正负面画风互斥清洗',
            '画面 negative 与受影响 characters[*].negative',
            '3d / realistic 时删除负面 3d / realistic / photo',
            'clear lines / black outlines 时删除负面 thick outlines / heavy black outlines',
            'oiled / shiny skin 时删除负面 glossy skin / oily skin',
            '仅清理直接冲突项，保留其他有效负面',
            '上述覆写、提取与权重调整均遵守本次协议的核心与只读规则，不绕过锁定',
        ]
        for marker in markers:
            self.assertIn(marker, REPLACE_CLEAN_INSTRUCTIONS)
            for protocol in (DEFAULT_INSTRUCTIONS, PROTOCOL_INSTRUCTIONS, CORE_DISABLED_PROTOCOL):
                self.assertNotIn(marker, protocol)
        for custom in (DEFAULT_INSTRUCTIONS, '我的自定义固定指令'):
            self.api._store.put(INSTRUCTIONS_KEY, custom)
            for core in (False, True):
                for enabled in (False, True):
                    with self.subTest(custom=custom[:12], core=core, enabled=enabled):
                        self.api._store.put('ai_replace_clean_enabled', enabled)
                        text = assistant_instructions(self.api._store, core, skills=[])
                        self.assertEqual(text.count(REPLACE_CLEAN_INSTRUCTIONS), int(enabled))
                        for marker in markers:
                            self.assertEqual(text.count(marker), int(enabled))
                        self.assertEqual(self.api._store.get(INSTRUCTIONS_KEY, ''), custom)

    def test_over_budget_remains_informational_without_mutation(self):
        from assistant_settings import validate_prompt_budget
        draft = copy.deepcopy(DEFAULT)
        draft['positive'] = '1.2::watercolor, garden::'
        original = copy.deepcopy(draft)
        def count(model, texts):
            return {'limit': 1471, 'counts': {key: 1600 if value else 0 for key, value in texts.items()}}
        with patch('assistant_settings.count_prompt_tokens', side_effect=count):
            result = validate_prompt_budget(draft)
        self.assertTrue(result['over_limit'])
        self.assertEqual(result['limit'], 1471)
        self.assertGreater(result['total']['positive'], 1471)
        self.assertEqual(draft, original)

    def test_empty_bootstrap(self):
        state=self.api.bootstrap()
        self.assertEqual(state['draft'],DEFAULT)
        self.assertEqual(state['images'],[])
        self.assertFalse(state['connected'])

    def test_core_lock_default_off_migration_and_explicit_choice(self):
        self.assertFalse(self.api.bootstrap()['advanced_prompts_enabled'])
        self.assertTrue(self.api._store.get('core_lock_default_off_v1', False))
        self.api._store.put('advanced_prompts_enabled', True)
        self.api._store.run("DELETE FROM state WHERE key='core_lock_default_off_v1'")
        restarted = Api(self.root)
        self.assertFalse(restarted.bootstrap()['advanced_prompts_enabled'])
        self.assertFalse(restarted._store.get('advanced_prompts_enabled', True))
        self.assertTrue(restarted._store.get('core_lock_default_off_v1', False))
        restarted.save_advanced_prompts(True)
        self.assertTrue(Api(self.root).bootstrap()['advanced_prompts_enabled'])
        restarted.save_advanced_prompts(False)
        self.assertFalse(Api(self.root).bootstrap()['advanced_prompts_enabled'])

    def test_explicit_core_lock_choice_before_first_bootstrap_is_preserved(self):
        self.api.save_advanced_prompts(True)
        self.assertTrue(self.api._store.get('core_lock_default_off_v1', False))
        self.assertTrue(Api(self.root).bootstrap()['advanced_prompts_enabled'])

    def test_draft_survives_restart(self):
        d=copy.deepcopy(DEFAULT);d['positive']='中文 + English';d['negative']='模糊'
        self.api.save_draft(d)
        self.assertEqual(Api(self.root).bootstrap()['draft'],d)

    def test_ai_replace_clean_default_persistence_and_validation(self):
        self.assertIs(self.api.bootstrap()['ai_replace_clean'], True)
        original = self.api.bootstrap()['draft']
        for enabled in (False, True):
            self.assertIs(self.api.save_ai_replace_clean(enabled), enabled)
            restarted = Api(self.root)
            self.assertIs(restarted.bootstrap()['ai_replace_clean'], enabled)
            self.assertIs(restarted._store.get('ai_replace_clean_enabled', None), enabled)
            for invalid in (None, 0, 1, 0.0, 1.0, '', 'true', 'false', [], {}):
                with self.subTest(enabled=enabled, invalid=invalid):
                    with self.assertRaisesRegex(ValueError, '^换风清冲突开关值无效$'):
                        restarted.save_ai_replace_clean(invalid)
                    self.assertIs(Api(self.root).bootstrap()['ai_replace_clean'], enabled)
            for concise in (True, False):
                restarted.save_concise_mode(concise)
                self.assertIs(restarted.bootstrap()['ai_replace_clean'], enabled)
            self.assertEqual(restarted.bootstrap()['draft'], original)

    def test_concise_mode_persistence_and_independence(self):
        self.assertIs(self.api.bootstrap()['concise_mode'], False)
        draft=copy.deepcopy(DEFAULT);draft['positive']='简洁模式保留原稿'
        self.api.save_draft(draft)
        self.api.save_advanced_prompts(True)
        for enabled in (True, False):
            self.assertIs(self.api.save_concise_mode(enabled), enabled)
            restarted=Api(self.root)
            state=restarted.bootstrap()
            self.assertIs(state['concise_mode'], enabled)
            self.assertIs(restarted._store.get('concise_mode_enabled', None), enabled)
            self.assertIs(state['advanced_prompts_enabled'], True)
            self.assertEqual(state['draft'], draft)

    def test_concise_mode_rejects_non_boolean(self):
        self.api.save_concise_mode(True)
        for invalid in (None, 0, 1, '', 'true', [], {}):
            with self.subTest(value=invalid):
                with self.assertRaisesRegex(ValueError, '^简洁模式开关值无效$'):
                    self.api.save_concise_mode(invalid)
                self.assertIs(Api(self.root).bootstrap()['concise_mode'], True)

    def test_concise_auto_audit_defaults_true_and_validates(self):
        self.assertIs(self.api.bootstrap()['concise_auto_audit'], True)
        for enabled in (False, True):
            self.assertIs(self.api.save_concise_auto_audit(enabled), enabled)
            self.assertIs(Api(self.root).bootstrap()['concise_auto_audit'], enabled)
        for invalid in (None, 0, 1, '', 'true', [], {}):
            with self.subTest(value=invalid):
                with self.assertRaisesRegex(ValueError, '^审查过滤开关值无效$'):
                    self.api.save_concise_auto_audit(invalid)
                self.assertIs(Api(self.root).bootstrap()['concise_auto_audit'], True)

    def test_concise_fail_auto_ai_defaults_true_and_validates(self):
        self.assertIs(self.api.bootstrap()['concise_fail_auto_ai'], True)
        for enabled in (False, True):
            self.assertIs(self.api.save_concise_fail_auto_ai(enabled), enabled)
            self.assertIs(Api(self.root).bootstrap()['concise_fail_auto_ai'], enabled)
        for invalid in (None, 0, 1, '', 'true', [], {}):
            with self.subTest(value=invalid):
                with self.assertRaisesRegex(ValueError, '^未过自动启用 AI 开关值无效$'):
                    self.api.save_concise_fail_auto_ai(invalid)
                self.assertIs(Api(self.root).bootstrap()['concise_fail_auto_ai'], True)

    def test_workspace_order_defaults_and_legacy_layout(self):
        default = {'left': 0.24, 'right': 0.34, 'core_open': False, 'order': ['ai', 'editor', 'viewer']}
        self.assertEqual(self.api.workspace_ui(), default)
        legacy = {'left': 0.22, 'right': 0.38, 'core_open': True}
        self.api._store.put('workspace_ui', legacy)
        self.assertEqual(Api(self.root).workspace_ui(), {**legacy, 'order': default['order']})
        self.assertTrue(self.api.save_workspace_ui(legacy))
        self.assertEqual(Api(self.root).workspace_ui(), {**legacy, 'order': default['order']})

    def test_concise_workspace_defaults_persistence_and_independence(self):
        self.assertEqual(self.api.bootstrap()['concise_workspace_ui'], {'left': 0.19, 'right': 0.54})
        normal = self.api.workspace_ui()
        self.assertEqual(set(normal), {'order', 'left', 'right', 'core_open'})
        value = {'left': 0.21, 'right': 0.51}
        self.assertEqual(self.api.save_concise_workspace_ui(value), value)
        restarted = Api(self.root)
        self.assertEqual(restarted.bootstrap()['concise_workspace_ui'], value)
        self.assertEqual(restarted.workspace_ui(), normal)
        self.api.save_workspace_ui({**normal, 'left': 0.23, 'right': 0.36})
        self.assertEqual(Api(self.root).bootstrap()['concise_workspace_ui'], value)

    def test_concise_workspace_rejects_invalid_without_writing(self):
        original = {'left': 0.19, 'right': 0.54}
        self.api.save_concise_workspace_ui(original)
        invalid = [None, [], '', {}, {'left': 0.2}, {**original, 'order': []},
                   {**original, 'right': True}, {**original, 'left': '0.2'},
                   {**original, 'left': 0}, {**original, 'right': -0.1},
                   {**original, 'left': 1}, {**original, 'left': 10**1000}, {'left': 0.5, 'right': 0.5},
                   {'left': 0.6, 'right': 0.5}]
        invalid += [{**original, key: value} for key in ('left', 'right')
                    for value in (float('nan'), float('inf'), -float('inf'))]
        for value in invalid:
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, '简洁模式布局尺寸无效'):
                self.api.save_concise_workspace_ui(value)
            self.assertEqual(Api(self.root).bootstrap()['concise_workspace_ui'], original)

    def test_gallery_collapsed_optional_and_persistent(self):
        legacy = {'height': 0.4, 'thumb_size': 88}
        self.assertEqual(self.api.gallery_view(), legacy)
        for value in (legacy, {**legacy, 'collapsed': True}, {**legacy, 'collapsed': False}, legacy):
            with self.subTest(value=value):
                self.assertEqual(self.api.save_gallery_view(value), value)
                self.assertEqual(Api(self.root).gallery_view(), value)

    def test_gallery_collapsed_rejects_non_boolean_without_writing(self):
        original = {'height': 0.4, 'thumb_size': 88, 'collapsed': True}
        self.api.save_gallery_view(original)
        for value in (None, 0, 1, '', 'false', [], {}):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, '图库布局设置无效'):
                self.api.save_gallery_view({**original, 'collapsed': value})
            self.assertEqual(Api(self.root).gallery_view(), original)
        with self.assertRaises(ValueError):
            self.api.save_gallery_view({**original, 'extra': True})

    def test_workspace_order_all_permutations_survive_restart(self):
        from itertools import permutations
        for order in permutations(['ai', 'editor', 'viewer']):
            with self.subTest(order=order):
                value = {'left': 0.25, 'right': 0.4, 'core_open': False, 'order': list(order)}
                self.assertTrue(self.api.save_workspace_ui(value))
                self.assertEqual(Api(self.root).workspace_ui(), value)

    def test_workspace_order_rejects_invalid_without_writing(self):
        original = {'left': 0.24, 'right': 0.34, 'core_open': False, 'order': ['viewer', 'editor', 'ai']}
        self.api.save_workspace_ui(original)
        for order in (None, '', 'ai,editor,viewer', [], ['ai', 'editor'], ['ai', 'ai', 'viewer'],
                      ['ai', 'editor', 'unknown'], ['ai', 'editor', 'viewer', 'ai'], ['ai', 'editor', []]):
            with self.subTest(order=order), self.assertRaisesRegex(ValueError, '栏位顺序无效'):
                self.api.save_workspace_ui({**original, 'order': order})
            self.assertEqual(Api(self.root).workspace_ui(), original)
        for patch_value in ({'left': 0}, {'right': True}, {'left': 0.8, 'right': 0.4}, {'core_open': 1}, {'extra': True}):
            with self.subTest(value=patch_value), self.assertRaises(ValueError):
                self.api.save_workspace_ui({**original, **patch_value})
            self.assertEqual(Api(self.root).workspace_ui(), original)

    def test_role_presets_are_independent(self):
        a={'name':'甲','positive':'black hair','negative':'hat','centers':[{'x':.5,'y':.5}]}
        b={'name':'乙','positive':'white hair','negative':'glasses','centers':[{'x':.5,'y':.5}]}
        self.api.save_preset('character','甲',a)
        self.api.save_preset('character','乙',b)
        self.assertEqual({p['name'] for p in Api(self.root).presets()},{'甲','乙'})
        self.assertEqual([p['payload'] for p in self.api.presets() if p['name']=='甲'],[a])

    def test_checkpoint_restore(self):
        d=copy.deepcopy(DEFAULT);d['negative']='old text'
        self.api.checkpoint(d,'切换角色前')
        self.assertEqual(self.api.revision(self.api.revisions()[0]['id']),d)

    def test_png_multicharacter_metadata(self):
        meta,size,fmt=read_metadata(self.data)
        d=draft_from_metadata(meta,size)
        self.assertEqual(fmt,'PNG')
        self.assertEqual(d['positive'],'watercolor, garden')
        self.assertEqual(d['negative'],'blurry, text')
        self.assertEqual([c['negative'] for c in d['characters']],['hat','glasses'])
        self.assertEqual(d['seed'],42)

    def test_stealth_metadata(self):
        payload=gzip.compress(json.dumps({'Comment':json.dumps(self.comment)}).encode())
        stream=b'stealth_pngcomp'+(len(payload)*8).to_bytes(4,'big')+payload
        alpha=bytearray([255]*(256*256))
        for i,b in enumerate(stream):
            for bit in range(8):alpha[i*8+bit]=254|((b>>(7-bit))&1)
        im=Image.new('RGBA',(256,256),'#334966')
        im.putalpha(Image.frombytes('L',(256,256),bytes(alpha)).transpose(Image.Transpose.TRANSPOSE))
        output=io.BytesIO();im.save(output,format='PNG')
        meta,_,_=read_metadata(output.getvalue())
        self.assertEqual(meta['Comment']['seed'],42)

    def test_webp_metadata(self):
        exif=Image.Exif();exif[270]='webp prompt';exif[305]='NovelAI Diffusion V4.5'
        exif[ExifTags.IFD.Exif]={37510:b'ASCII\x00\x00\x00'+json.dumps(self.comment).encode()}
        output=io.BytesIO();Image.new('RGB',(128,128),'#123456').save(output,format='WEBP',exif=exif)
        meta,_,fmt=read_metadata(output.getvalue())
        self.assertEqual(fmt,'WEBP');self.assertEqual(meta['Comment']['seed'],42)

    def test_no_metadata_is_not_invented(self):
        data,_=fixture(False)
        meta,size,_=read_metadata(data)
        d=draft_from_metadata(meta,size)
        self.assertEqual(d['positive'],'');self.assertEqual(d['negative'],'');self.assertEqual(d['characters'],[])

    def test_import_preserves_original_and_sidecar(self):
        iid=self.api.import_bytes('测试图片.png',base64.b64encode(self.data).decode())
        row=self.api.image(iid)
        with Image.open(row['path']) as saved, Image.open(io.BytesIO(self.data)) as original:
            self.assertEqual(saved.tobytes(),original.tobytes())
        self.assertEqual(iid,hashlib.sha256(self.data).hexdigest())
        self.assertEqual(json.loads(Path(row['path']).with_suffix('.json').read_text('utf-8'))['snapshot'],row['snapshot'])
        self.assertTrue(self.api.images('black hair',False))

    def test_duplicate_image_deduplicates(self):
        self.api._store.archive(self.data,'first');self.api._store.archive(self.data,'second')
        self.assertEqual(len(self.api.images('',False)),1)

    def test_favorite_and_search(self):
        iid=self.api._store.archive(self.data,'测试角色')
        self.assertFalse(self.api.images('',True))
        self.api.favorite(iid,True)
        self.assertEqual(self.api.images('测试',True)[0]['id'],iid)

    def test_invalid_image_fails(self):
        with self.assertRaises(Exception):self.api._store.archive(b'not an image','x')

    def test_request_separates_characters(self):
        d=draft_from_metadata({'Comment':self.comment},(832,1216))
        p=build_request(d)['parameters']
        self.assertEqual(p['n_samples'],1)
        self.assertEqual(p['v4_negative_prompt']['caption']['char_captions'][1]['char_caption'],'glasses')
        self.assertEqual(p['seed'],42)
        self.assertFalse(p['qualityToggle'])

    def test_deleted_and_renamed_draft_captions_and_generation_use_latest_slots(self):
        from prompt_core import compose_prompt_cores
        from send_filter_settings import DEFAULT_SEND_FILTER
        rules={**DEFAULT_SEND_FILTER,'enabled':True,'minor_protection':False,
               'character_rules':{'2':{'positive':'new identity','negative':'negative 2'},'3':{'positive':'old identity','negative':'negative 3'}}}
        saved=copy.deepcopy(rules)
        for enabled in (False,True):
            for names in (['角色 1','角色 2'],['芙宁娜','狂三']):
                d=copy.deepcopy(DEFAULT); d.update(positive='scene',seed=123,advanced_prompts_enabled=enabled)
                d['characters']=[{'name':name,'positive':f'pose {i}','negative':f'negative {i}',
                    'centers':[{'x':.2+i*.2,'y':.5}], 'core':{'positive':'new identity '+str(i),'negative':'','positive_locked':False,'negative_locked':False}}
                    for name,i in zip(names,[0,2])]
                expected=compose_prompt_cores(d);before=copy.deepcopy(d)
                request=build_request(d,rules)
                for side,key in [('positive','v4_prompt'),('negative','v4_negative_prompt')]:
                    self.assertEqual(request['parameters'][key]['caption']['char_captions'],[{'char_caption':c[side],'centers':c['centers']} for c in expected['characters']])
                output=io.BytesIO()
                data,_=fixture(color=('#334966' if enabled else '#884422') if names[0]=='角色 1' else ('#119944' if enabled else '#553399'))
                with zipfile.ZipFile(output,'w') as z:z.writestr('image.png',data)
                with patch.object(self.api,'_token',return_value='offline'), patch.object(self.api,'account',return_value={'tier':3,'active':True,'anlas':1872,'usage':None}), patch.object(self.api,'_request',return_value=output.getvalue()) as remote:
                    ids=self.api.generate(d,send_filter=rules)['ids']
                self.assertEqual(remote.call_args.args[1],request)
                self.assertEqual(self.api.image(ids[0])['snapshot']['characters'],d['characters'])
                self.assertEqual(d,before); self.assertEqual(rules,saved)

    def test_ai_apply_and_auto_generation_snapshot_retain_new_slot_names(self):
        current=copy.deepcopy(DEFAULT); current.update(positive='scene',advanced_prompts_enabled=False)
        current['characters']=[{'name':f'角色 {i+1}','positive':f'pose {i}','negative':'','centers':[{'x':.5,'y':.5}]} for i in range(3)]
        self.api._store.put('ordinary_draft',current);self.api._store.put('draft',current)
        self.api.save_advanced_prompts(False);self.api.save_ai_auto_generate(True)
        target={'kind':'draft','image_id':None,'draft':copy.deepcopy(current)}
        updated=copy.deepcopy(current);updated['characters']=[copy.deepcopy(current['characters'][i]) for i in (0,2)]
        updated['characters'][1].update(name='狂三',positive='new identity, new pose')
        plan={'draft':updated}
        self.assertTrue(self.api.ai_apply_target(target,plan))
        snapshot=self.api.ai_auto_generation_snapshot(target,plan)
        self.assertEqual(snapshot['draft']['characters'],updated['characters'])
        request=build_request(snapshot['draft'],snapshot['filter'])
        self.assertEqual([c['char_caption'] for c in request['parameters']['v4_prompt']['caption']['char_captions']],['pose 0','new identity, new pose'])
        stale=copy.deepcopy(updated);stale['characters'][1]['positive']='manual edit'
        self.api._store.put('ordinary_draft',stale)
        self.assertIsNone(self.api.ai_auto_generation_snapshot(target,plan))
        self.assertFalse(self.api.ai_apply_target(target,plan))

    def test_zero_seed_and_random_seed(self):
        d=copy.deepcopy(DEFAULT);d['positive']='garden';d['seed']=0
        self.assertEqual(build_request(d)['parameters']['seed'],0)
        d['seed']='';self.assertIn(build_request(d)['parameters']['seed'],range(2**32))

    def test_invalid_size_fails(self):
        d=copy.deepcopy(DEFAULT);d['positive']='garden';d['width']=831
        with self.assertRaisesRegex(ValueError,'尺寸'):build_request(d)

    def test_token_encrypted_roundtrip(self):
        token='test-token-not-a-real-credential'
        # DPAPI needs a Windows user key store, unavailable in some isolated runners.
        try:
            crypt(token.encode())
        except FileNotFoundError as error:
            self.skipTest('Windows DPAPI user key store unavailable: ' + str(error))
        self.api.save_token(token)
        stored=(self.root/'account.bin').read_bytes()
        self.assertNotIn(token.encode(),stored)
        self.assertEqual(crypt(stored,True).decode(),token)
        self.assertTrue(Api(self.root).bootstrap()['connected'])

    def test_generate_archives_snapshot_mock_service(self):
        output=io.BytesIO()
        with zipfile.ZipFile(output,'w') as z:z.writestr('image_0.png',self.data)
        d=copy.deepcopy(DEFAULT);d['positive']='mock request';d['seed']=123
        with patch.object(self.api,'_token',return_value='offline-fixture'), patch.object(self.api,'account',return_value={'tier':3,'active':True,'anlas':1872,'usage':None}), patch.object(self.api,'_request',return_value=output.getvalue()) as remote:
            ids=self.api.generate(d)['ids']
        record=self.api.image(ids[0])
        self.assertEqual(record['snapshot']['positive'],'mock request')
        self.assertEqual(record['snapshot']['seed'],123)
        self.assertEqual(remote.call_args.args[0],'https://image.novelai.net/ai/generate-image')
        self.assertEqual(remote.call_args.args[1]['parameters']['n_samples'],1)
        self.assertEqual(record['metadata']['Comment']['seed'],42)

    def test_no_token_no_network_request(self):
        with self.assertRaisesRegex(ValueError,'连接账号'):self.api.account()

    def test_single_png_roundtrip_to_empty_library(self):
        d=copy.deepcopy(DEFAULT)
        d.update(title='完整参数',positive='中文画面, watercolor',negative='blurry',seed=0,
                 characters=[{'name':'角色甲','positive':'black hair','negative':'hat','centers':[{'x':.3,'y':.5}]},
                             {'name':'角色乙','positive':'white hair','negative':'glasses','centers':[{'x':.7,'y':.5}]}])
        iid=self.api._store.archive(self.data,'完整参数',d)
        png=Path(self.api.image(iid)['path']).read_bytes()
        destination=Api(self.root/'empty-library')
        restored=destination.import_bytes('renamed.png',base64.b64encode(png).decode())
        record=destination.image(restored)
        self.assertEqual(record['snapshot'],d)
        self.assertEqual(record['title'],'完整参数')
        self.assertEqual(record['metadata']['Comment'],self.comment)
        self.assertEqual(build_request(record['snapshot']),build_request(d))

    def test_default_storage_is_public_localappdata(self):
        from app import DEFAULT_DATA_DIR
        self.assertEqual(DEFAULT_DATA_DIR,Path(os.environ['LOCALAPPDATA']) / 'NovelAI Desk Public')

    def test_subscription_uses_image_api(self):
        response={'tier':3,'active':True,'trainingStepsLeft':{'fixedTrainingStepsLeft':100,'purchasedTrainingSteps':20}}
        with patch.object(self.api,'_request',return_value=json.dumps(response).encode()) as request:
            result=self.api.account()
        request.assert_called_once_with('https://image.novelai.net/user/subscription', token=None)
        self.assertEqual(result['anlas'],120)

    def test_character_folders_are_physical_directories(self):
        draft=copy.deepcopy(DEFAULT)
        draft['characters']=[{'name':'角色甲','positive':'red coat','negative':'hat'}]
        iid=self.api._store.archive(self.data,'甲',draft)
        path=Path(self.api.image(iid)['path'])
        self.assertEqual(path.parent,self.root/'images/角色甲')
        self.assertTrue(path.with_suffix('.json').is_file())
        self.assertEqual(self.api.image(iid)['snapshot'],draft)

    def test_multiple_characters_get_first_character_folder(self):
        draft=copy.deepcopy(DEFAULT)
        draft['characters']=[{'name':name,'positive':'','negative':''} for name in ['甲','乙','甲']]
        iid=self.api._store.archive(self.data,'合照',draft)
        self.assertEqual(self.api.image(iid)['folder'],'甲')

    def test_folder_selection_survives_restart(self):
        self.api.create_folder('我的角色')
        self.api.set_archive_folder('我的角色')
        self.api.set_gallery_folder('我的角色')
        restarted=Api(self.root)
        iid=restarted.import_bytes('sample.png',base64.b64encode(self.data).decode())
        state=restarted.bootstrap()
        self.assertEqual(state['archive_folder'],'我的角色')
        self.assertEqual(state['gallery_folder'],'我的角色')
        self.assertEqual(state['images'][0]['id'],iid)
        self.assertEqual(state['folders'],[{'name':'','count':0,'empty':False},{'name':'我的角色','count':1,'empty':False}])

    def test_move_preserves_png_sidecar_and_favorite(self):
        iid=self.api._store.archive(self.data,'测试')
        self.api.favorite(iid,True)
        before=self.api.image(iid)
        source=Path(before['path'])
        png,sidecar=source.read_bytes(),source.with_suffix('.json').read_bytes()
        self.api.create_folder('自定义')
        moved=self.api.move_image(iid,'自定义')
        destination=Path(moved['path'])
        self.assertFalse(source.exists())
        self.assertFalse(source.with_suffix('.json').exists())
        self.assertEqual(destination.read_bytes(),png)
        self.assertEqual(destination.with_suffix('.json').read_bytes(),sidecar)
        self.assertEqual(moved['snapshot'],before['snapshot'])
        self.assertEqual(moved['favorite'],1)
        self.assertEqual(self.api.images('',True,'自定义')[0]['id'],iid)
        self.assertEqual(self.api.images('',False,before['folder']),[])

    def test_folder_filter_handles_literal_percent_and_underscore(self):
        self.api.create_folder('角色%_甲')
        self.api.create_folder('角色乙')
        iid=self.api._store.archive(self.data,'first',folder='角色%_甲')
        data,_=fixture(color='#123456')
        self.api._store.archive(data,'second',folder='角色乙')
        self.assertEqual([r['id'] for r in self.api.images('',False,'角色%_甲')],[iid])
        self.assertEqual(len(self.api.images('',False)),2)

    def test_duplicate_import_moves_to_explicit_destination(self):
        iid=self.api.import_bytes('original.png',base64.b64encode(self.data).decode())
        old=Path(self.api.image(iid)['path'])
        self.api.create_folder('选定角色')
        self.api.set_archive_folder('选定角色')
        second=self.api.import_bytes('again.png',base64.b64encode(self.data).decode())
        self.assertEqual(iid,second)
        self.assertEqual(len(self.api.images('',False)),1)
        self.assertEqual(self.api.image(iid)['folder'],'选定角色')
        self.assertFalse(old.exists())

    def test_invalid_folder_names_are_rejected(self):
        for name in ['../outside','..','a/b/c','a\\b','C:\\outside','a:b','CON','NUL.txt','bad.','x'*65]:
            with self.subTest(name=name),self.assertRaises(ValueError):
                self.api.create_folder(name)
        self.assertEqual(self.api.folders(),[{'name':'','count':0,'empty':False}])

    def test_automatic_names_stay_inside_gallery(self):
        draft=copy.deepcopy(DEFAULT)
        draft['characters']=[{'name':'../角色:甲/乙','positive':'','negative':''}]
        iid=self.api._store.archive(self.data,'安全名称',draft)
        path=Path(self.api.image(iid)['path'])
        self.assertTrue(path.is_relative_to(self.root/'images'))
        self.assertEqual(path.parent.name,'.._角色_甲_乙')
        draft['characters'][0]['name']='CON'
        self.assertEqual(self.api._store.character_folder(draft),'_CON')

    def test_legacy_root_images_remain_accessible(self):
        iid=self.api._store.archive(self.data,'旧图库',folder='')
        path=Path(self.api.image(iid)['path'])
        before=path.read_bytes()
        restarted=Api(self.root)
        self.assertEqual(restarted.images('',False,'')[0]['id'],iid)
        self.assertEqual(Path(restarted.image(iid)['path']).parent,self.root/'images')
        self.assertEqual(path.read_bytes(),before)

    def test_folder_move_collision_does_not_touch_original(self):
        iid=self.api._store.archive(self.data,'原图',folder='')
        source=Path(self.api.image(iid)['path'])
        self.api.create_folder('冲突')
        destination=self.root/'images/冲突'/source.name
        destination.with_suffix('.json').write_text('existing',encoding='utf-8')
        with self.assertRaises(FileExistsError):self.api.move_image(iid,'冲突')
        self.assertTrue(source.exists())
        self.assertFalse(destination.exists())
        self.assertEqual(self.api.image(iid)['folder'],'')

    def test_generate_uses_selected_folder_mock_service(self):
        self.api.create_folder('生成角色')
        self.api.set_archive_folder('生成角色')
        output=io.BytesIO()
        with zipfile.ZipFile(output,'w') as archive:archive.writestr('image.png',self.data)
        draft=copy.deepcopy(DEFAULT);draft['positive']='mock';draft['seed']=42
        with patch.object(self.api,'_token',return_value='offline-fixture'), patch.object(self.api,'account',return_value={'tier':3,'active':True,'anlas':1872,'usage':None}), patch.object(self.api,'_request',return_value=output.getvalue()):
            iid=self.api.generate(draft)['ids'][0]
        self.assertEqual(self.api.image(iid)['folder'],'生成角色')

    def test_open_folder_uses_selected_directory(self):
        self.api.create_folder('文件夹')
        with patch('app.os.startfile') as startfile:
            self.api.open_folder('文件夹')
        startfile.assert_called_once_with((self.root/'images/文件夹').resolve())

    def test_folder_selection_errors_do_not_change_setting(self):
        self.api.create_folder('保留')
        self.api.set_archive_folder('保留')
        with self.assertRaises(FileNotFoundError):self.api.set_archive_folder('不存在')
        with self.assertRaises(ValueError):self.api.set_gallery_folder('../outside')
        self.assertEqual(self.api.bootstrap()['archive_folder'],'保留')

    def test_moved_png_restores_all_data_in_new_library(self):
        draft=copy.deepcopy(DEFAULT)
        draft.update(positive='scene',negative='text',seed=0,
                     characters=[{'name':'甲','positive':'red coat','negative':'hat','centers':[{'x':.5,'y':.5}]}])
        iid=self.api._store.archive(self.data,'完整记录',draft)
        self.api.create_folder('归档')
        moved=self.api.move_image(iid,'归档')
        target=Api(self.root/'new-library')
        restored=target.import_bytes('copy.png',base64.b64encode(Path(moved['path']).read_bytes()).decode())
        self.assertEqual(target.image(restored)['snapshot'],draft)
        self.assertEqual(target.image(restored)['metadata'],moved['metadata'])

    def test_artist_style_drag_import_to_gallery(self):
        encoded='data:image/png;base64,'+base64.b64encode(self.data).decode()
        full=self.api.artist_style_save({
            'id':'','name':'星夜画风','text':'artist:demo, night sky','image':'keep',
            'prompt_data':{'positive':'artist:demo, night sky','negative':'lowres',
                           'characters':[{'name':'Alice','positive':'silver hair','negative':'hat'}]}
        },{'kind':'bytes','data':encoded})
        imported=self.api.artist_style_import_to_gallery(full['id'])
        self.assertFalse(imported['existed'])
        record=self.api.image(imported['id'])
        self.assertEqual(record['title'],'星夜画风')
        self.assertEqual(record['snapshot']['positive'],'artist:demo, night sky')
        self.assertEqual(record['snapshot']['negative'],'lowres')
        self.assertEqual(record['snapshot']['characters'][0]['name'],'Alice')
        self.assertEqual(record['snapshot']['characters'][0]['positive'],'silver hair')

        self.api.create_folder('画风收藏')
        again=self.api.artist_style_import_to_gallery(full['id'],'画风收藏')
        self.assertTrue(again['existed'])
        self.assertEqual(again['id'],imported['id'])
        self.assertEqual(again['folder'],'画风收藏')

        buf=io.BytesIO();Image.new('RGB',(32,32),(40,80,160)).save(buf,format='PNG')
        plain_encoded='data:image/png;base64,'+base64.b64encode(buf.getvalue()).decode()
        plain=self.api.artist_style_save({'id':'','name':'纯画师串','text':'artist:only_style','image':'keep'},{'kind':'bytes','data':plain_encoded})
        plain_imp=self.api.artist_style_import_to_gallery(plain['id'])
        self.assertEqual(self.api.image(plain_imp['id'])['snapshot']['positive'],'artist:only_style')

        no_img=self.api.artist_style_save({'id':'','name':'无例图','text':'artist:no_img','image':'keep'})
        with self.assertRaisesRegex(ValueError,'没有例图'):
            self.api.artist_style_import_to_gallery(no_img['id'])
        with self.assertRaises(ValueError):
            self.api.artist_style_import_to_gallery(full['id'],'../bad')


if __name__=='__main__':unittest.main(verbosity=2)

"""Exercise the real gallery, image cleanup, provider routing and cancellation offline."""
import base64
from concurrent.futures import ThreadPoolExecutor
import io
import json
from pathlib import Path
import subprocess
import threading
from unittest.mock import Mock, patch

from PIL import Image, PngImagePlugin

from app import Api, DEFAULT
from post_gen_review import validate_post_gen_review_settings
from send_filter_settings import DEFAULT_SEND_FILTER
from test_app import OfflinePromptTests
from test_storage_support import TemporaryLibrary


OFF = dict(enabled=False, mode='suggest', max_retries=1, compare_previous=True)
PASS = dict(passed=True, should_optimize=False, score=9, verdict='构图清晰', comparison='画风一致',
            issues=[], positive='', negative='', characters=[])
SUGGEST = dict(PASS, passed=False, should_optimize=True, score=6, verdict='画面偏暗', issues=['补光'],
               positive='sunset, privateA', negative='haze',
               characters=[dict(id=1, name='角色 1', positive='wave', negative='privateD, hat')])


class PostGenReviewTests(OfflinePromptTests):
    def setUp(self):
        for target in ('socket.socket.connect', 'socket.getaddrinfo', 'socket.create_connection'):
            self.enterContext(patch(target, side_effect=AssertionError('offline only')))
        self.root = Path(self.enterContext(TemporaryLibrary(prefix='post_review_')))
        self.api = Api(self.root)
        self.store = self.api._store
        self.api.generate = Mock(side_effect=AssertionError('review must not generate'))
        self.api._request = Mock(side_effect=AssertionError('no NovelAI requests'))
        ai = self.api._ai
        ai.config['profiles'] = [dict(id='saved', provider='responses', name='test', model='vision',
                                      key='offline', workspace='', base_url='https://offline.invalid/v1')]
        ai.models['saved'] = [dict(id='vision', image_input=True, endpoint_types=['responses'])]
        ai._request = self.wire = Mock(return_value=json.dumps(PASS))
        self.selection = dict(pid='saved', model='vision', reasoning={}, workspace_id='draft')
        self.snapshot = dict(DEFAULT, positive='forest, 1.5::privateA::, {privateA}', negative='fog, [privateB]',
                             characters=[dict(name='Alice', positive='smile, {privateC}, privateE',
                                              negative='(privateD:1.2)')])
        self.image = self.archive('red')

    def archive(self, color):
        buf = io.BytesIO()
        info = PngImagePlugin.PngInfo()
        info.add_text('private', 'do not transmit')
        Image.new('RGBA', (64, 64), color).save(buf, format='PNG', pnginfo=info)
        return self.store.archive(buf.getvalue(), '私有标题', self.snapshot)

    def enable(self, **changes):
        return self.api.save_post_gen_review_settings({**OFF, 'enabled': True, **changes})

    def review(self, **kwargs):
        return self.api.review_generated_image(self.image, self.selection, **kwargs)

    def content(self):
        return self.wire.call_args.args[2]['input'][0]['content']

    def test_opt_in_only_validated_and_persistent(self):
        self.assertEqual(self.api.post_gen_review_settings(), OFF)
        with self.assertRaisesRegex(ValueError, '先开启'):
            self.review()
        self.wire.assert_not_called()
        for invalid in (None, {}, dict(OFF, extra=True), dict(OFF, enabled=1), dict(OFF, compare_previous='yes'),
                        dict(OFF, mode='auto'), *(dict(OFF, max_retries=n) for n in (True, 0, 4, 1.5, '2'))):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                validate_post_gen_review_settings(invalid)
        expected = dict(OFF, enabled=True, mode='auto_refine', max_retries=3, compare_previous=False)
        self.assertEqual(self.api.save_post_gen_review_settings(expected), expected)
        self.assertEqual(self.store.get('post_gen_review_settings_v1', None), expected)
        self.assertEqual(Api(self.root).post_gen_review_settings(), expected)

    def test_pass_uses_only_two_clean_photos_and_never_generates_or_saves_data(self):
        self.enable(mode='auto_refine')
        previous = self.archive('blue')
        before = self.store.run('SELECT key,value FROM state ORDER BY key')
        result = self.review(goal='看清人物', compare_image_id=previous)
        self.assertEqual((result['status'], result['passed'], result['score'], result['prompts']),
                         ('reviewed', True, 9, None))
        self.assertEqual(self.wire.call_count, 1)
        schema = self.wire.call_args.args[2]['text']['format']
        self.assertEqual(schema['name'], 'post_gen_review')
        self.assertTrue(schema['strict'])
        self.assertFalse(schema['schema']['additionalProperties'])
        self.assertEqual(set(schema['schema']['required']), set(PASS))
        text, current, previous = self.content()
        data = json.loads(text['text'])
        self.assertEqual(data['goal'], '看清人物')
        self.assertEqual(data['images'], ['本次生成成品图', '对比参考图（上一张/原图）'])
        self.assertNotIn('precise_references', text['text'])
        self.assertNotIn('私有标题', text['text'])
        for block, color in ((current, (255, 0, 0)), (previous, (0, 0, 255))):
            with Image.open(io.BytesIO(base64.b64decode(block['image_url'].split(',')[1]))) as image:
                self.assertEqual((image.mode, image.info, image.getpixel((0, 0))), ('RGB', {}, color))
        self.assertEqual(self.store.run('SELECT key,value FROM state ORDER BY key'), before)
        self.api._request.assert_not_called()
        self.api.generate.assert_not_called()

    def test_suggestion_restores_four_regions_weight_duplicates_and_role_identity(self):
        self.enable()
        self.wire.return_value = json.dumps(SUGGEST)
        rules = dict(DEFAULT_SEND_FILTER, enabled=True, scene_positive='privateA', scene_negative='privateB',
                     character_positive='privateC', character_negative='privateD',
                     character_rules={'1': {'positive': 'privateE', 'negative': ''}})
        result = self.review(send_filter=rules, goal='Alice 看向远处，privateB')
        sent = self.content()[0]['text']
        for term in ('Alice', 'privateA', 'privateB', 'privateC', 'privateD', 'privateE'):
            self.assertNotIn(term, sent)
        self.assertIn('forest', sent)
        self.assertIn('角色 1', sent)
        self.assertEqual(result['issues'], ['补光'])
        prompts = result['prompts']
        self.assertEqual(prompts['positive'], 'sunset, 1.5::privateA::, {privateA}')
        self.assertEqual(prompts['negative'], 'haze, [privateB]')
        role, = prompts['characters']
        self.assertEqual((role['source_index'], role['name']), (0, 'Alice'))
        self.assertEqual(role['positive'], 'wave, {privateC}, privateE')
        self.assertEqual(role['negative'], 'hat, (privateD:1.2)')
        self.api.generate.assert_not_called()

    def test_omitted_rules_use_global_and_image_filters(self):
        self.enable()
        self.store.put('send_filter_v2', dict(DEFAULT_SEND_FILTER, enabled=True, scene_positive='privateA'))
        self.api.save_workspace_send_filter('image:' + self.image, dict(enabled=True, scene_positive='forest',
                    scene_negative='', character_positive='', character_negative=''))
        self.review()
        self.assertEqual(json.loads(self.content()[0]['text'])['context']['positive'], '')

    def test_missing_same_corrupt_and_disabled_comparisons_only_send_one_photo(self):
        self.enable()
        corrupt = self.archive('yellow')
        row, = self.store.run('SELECT id,filename FROM images WHERE id=?', (corrupt,))
        self.store.image_paths(row)['image.png'].write_bytes(b'not an image')
        for image_id in (None, 'deleted', self.image, corrupt):
            with self.subTest(compare=image_id):
                result = self.review(compare_image_id=image_id)
                self.assertEqual(len(self.content()), 2)
                self.assertEqual(result['comparison'], '')
        self.enable(compare_previous=False)
        self.review(compare_image_id=self.archive('blue'))
        self.assertEqual(len(self.content()), 2)

    def test_no_vision_and_missing_result_prevent_dispatch(self):
        self.enable()
        with self.assertRaisesRegex(ValueError, '成品图已删除'):
            self.api.review_generated_image('missing', self.selection)
        self.api._ai.models['saved'][0]['image_input'] = False
        with self.assertRaisesRegex(ValueError, '当前 AI 模型不支持看图，请换看图模型后再用 AI 审核'):
            self.review()
        self.wire.assert_not_called()

    def test_reject_invalid_suggestions_on_non_strict_provider(self):
        self.enable()
        for change in (dict(score=0), dict(score=11), dict(score=True), dict(passed=0), dict(verdict=' '),
                       dict(issues='x'), dict(issues=[{}]), dict(characters=[{}]), dict(passed=True),
                       dict(should_optimize=1), dict(positive=1), dict(extra='bad')):
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, '格式无效'):
                self.wire.return_value = json.dumps({**SUGGEST, **change})
                self.review()

    def test_filtered_aliases_alone_cannot_authorize_an_empty_redraw(self):
        self.enable(mode='auto_refine')
        self.wire.return_value = json.dumps(dict(SUGGEST, positive='', negative='', characters=[]))
        with self.assertRaisesRegex(ValueError, '未返回可用的优化词'):
            self.review(send_filter=dict(DEFAULT_SEND_FILTER, enabled=True))
        self.api.generate.assert_not_called()

    def test_chatgpt_subscription_pinned_account_and_clean_image(self):
        self.enable()
        chat = self.api._chatgpt
        chat.model_options = Mock(return_value={'image_input': True})
        chat.review_text = Mock(return_value=PASS)
        self.selection.update(pid='chatgpt', chatgpt_profile_id='chosen')
        self.assertTrue(self.review()['passed'])
        call = chat.review_text.call_args
        self.assertEqual(call.kwargs['profile_id'], 'chosen')
        self.assertEqual(call.args[0][1]['type'], 'input_image')
        self.assertEqual(call.args[4]['name'], 'post_gen_review')
        self.wire.assert_not_called()

    def test_cancel_before_dispatch_and_discard_external_result(self):
        self.enable()
        self.api.cancel_post_gen_review('early')
        self.assertEqual(self.review(review_id='early'), {'status': 'cancelled'})
        self.wire.assert_not_called()
        started, release = threading.Event(), threading.Event()

        def delayed(*args, **kwargs):
            started.set()
            self.assertTrue(release.wait(5))
            return json.dumps(SUGGEST)

        self.wire.side_effect = delayed
        with ThreadPoolExecutor(1) as pool:
            pending = pool.submit(self.review, review_id='waiting')
            try:
                self.assertTrue(started.wait(5))
                with self.assertRaisesRegex(ValueError, '重复提交'):
                    self.review(review_id='waiting')
                self.assertEqual(self.api.cancel_post_gen_review('waiting'), {'status': 'cancelled'})
            finally:
                release.set()
            self.assertEqual(pending.result(5), {'status': 'cancelled'})
        self.assertEqual(self.wire.call_count, 1)
        self.assertFalse(self.api._post_gen_review.jobs)

    def test_local_codex_and_antigravity_cancel_terminate_child(self):
        self.enable()
        caps = dict(modes=['default'], efforts=['default'], speeds=['default'], image_input=True,
                    slugs={'default': 'mock'}, default_effort='default')
        self.api._ai.models['local_codex'] = [dict(caps, id='Codex CLI')]
        for name in ('_research_codex_exe', '_agy_exe'):
            self.enterContext(patch('ai_providers.' + name, return_value='mock.exe'))
        for name in ('_research_codex_env', '_agy_env'):
            self.enterContext(patch('ai_providers.' + name, return_value={}))
        self.enterContext(patch('ai_providers._agy_model', return_value=caps))
        self.enterContext(patch('ai_providers.tempfile.TemporaryDirectory', TemporaryLibrary))
        for pid, model in [('local_codex', 'Codex CLI'), ('local_agy', 'mock')]:
            with self.subTest(pid=pid):
                self.selection.update(pid=pid, model=model)
                proc = Mock(stdin=io.BytesIO(), stdout=io.BytesIO(), stderr=io.BytesIO())

                def wait(timeout):
                    if timeout == 0.25:
                        self.api.cancel_post_gen_review(pid)
                        raise subprocess.TimeoutExpired('offline', timeout)
                    return -1

                proc.wait.side_effect = wait
                with patch('ai_providers.subprocess.Popen', return_value=proc):
                    self.assertEqual(self.review(review_id=pid), {'status': 'cancelled'})
                proc.terminate.assert_called_once()
                self.assertFalse(self.api._post_gen_review.jobs)
        self.wire.assert_not_called()

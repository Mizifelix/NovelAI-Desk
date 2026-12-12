"""Offline tests for continuous generation custom counts (up to 50) and novel-to-images mode."""
import copy
import json
from pathlib import Path
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from continuous_generation import ContinuousGeneration, MAX_CONTINUOUS_COUNT, validate_config
from send_filter_settings import DEFAULT_SEND_FILTER


def base_draft():
    return {
        'model': 'nai-diffusion-5-full',
        'positive': 'masterpiece, anime style',
        'negative': 'lowres',
        'core': {'positive': '', 'negative': '', 'positive_locked': False, 'negative_locked': False},
        'prompt_chunks': {'positive': [], 'negative': []},
        'characters': [{'name': 'Alice', 'positive': 'silver hair, blue eyes', 'negative': '',
                        'core': {'positive': '', 'negative': '', 'positive_locked': False, 'negative_locked': False},
                        'prompt_chunks': {'positive': [], 'negative': []}}],
        'seed': 100,
        'count': 1,
        'advanced_prompts_enabled': True,
        'continuous_folder': '小说分镜',
    }


class FakeStore:
    def __init__(self, root):
        import threading
        self.root = Path(root)
        self.lock = threading.RLock()
        self.kv = {}

    def put(self, key, value):
        self.kv[key] = copy.deepcopy(value)

    def get(self, key, default=None):
        return copy.deepcopy(self.kv.get(key, default))


class ContinuousAndNovelGenerationTests(unittest.TestCase):
    def setUp(self):
        self.socket_guard = patch('socket.socket.connect', side_effect=AssertionError('offline tests must not use network'))
        self.socket_guard.start()
        self.addCleanup(self.socket_guard.stop)

    def _runner(self, image_support=True):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        store = FakeStore(self.tmp.name)
        calls = []
        generated = []

        class FakeAI:
            def __init__(self):
                import threading
                self.lock = threading.RLock()

            def image_input_support(self, pid, model):
                return image_support

            def _profile(self, pid):
                return {'key': pid, 'provider': 'compatible', 'base_url': 'https://offline.invalid', 'name': 'fixture'}

            def _selected_options(self, pid, model, reasoning):
                return {}

            def _complete(self, profile, model, instructions, history, schema, options, emit, retry_incomplete=False, send_filter=None):
                calls.append({'instructions': instructions, 'history': copy.deepcopy(history), 'schema': schema, 'send_filter': copy.deepcopy(send_filter)})
                if schema['name'] in ('novel_plan', 'continuous_plan'):
                    if 'count_reason' in schema['schema']['properties']:
                        return {'steps': ['出发', '登顶', '归来'], 'count_reason': '三个关键动作各保留一镜。'}
                    n = schema['schema']['properties']['steps']['minItems']
                    return {'steps': [f'第 {i + 1} 幕：推进画面 {i + 1}' for i in range(n)]}
                return {'positive': 'masterpiece, dramatic scene', 'negative': 'lowres',
                        'characters': [{'id': 1, 'name': 'Alice', 'positive': 'silver hair, smiling', 'negative': ''}]}

        def fake_generate(snapshot, max_cost, send_filter, options, request_id, source_id, char_sort):
            generated.append({'snapshot': copy.deepcopy(snapshot), 'source_id': source_id, 'folder': options.get('folder')})
            return {'status': 'generated', 'ids': [f'img-{len(generated)}']}

        api = SimpleNamespace(
            _store=store,
            _ai=FakeAI(),
            _token=lambda: 'offline-token',
            quote_cost=lambda draft, allow: {'total': draft['count'] * 5, 'per_image': 5, 'affordable': True, 'balance': 500, 'account': {}},
            ai_validate_prompt_budget=lambda snapshot: None,
            generate=fake_generate,
            cancel_generation=lambda ids: None,
        )
        return ContinuousGeneration(api), calls, generated

    def test_validate_config_continuous_custom_counts_up_to_50(self):
        for count in (2, 7, 25, 37, MAX_CONTINUOUS_COUNT):
            cfg = validate_config({'opening': '起点', 'ending': '终点', 'nodes': '', 'count': count, 'use_image': False, 'use_prompt': True})
            self.assertEqual(cfg['count'], count)
        for bad in (0, 1, 51, 99, 5.5, True, '5'):
            with self.assertRaises(ValueError):
                validate_config({'opening': '起点', 'ending': '终点', 'nodes': '', 'count': bad, 'use_image': False, 'use_prompt': True})

    def test_validate_config_novel_mode_boundaries(self):
        for count in (1, 3, 18, MAX_CONTINUOUS_COUNT):
            cfg = validate_config({'mode': 'novel', 'novel_text': '夜雨落在屋檐上，少女推开木门。', 'guidance': '电影光影', 'count': count, 'use_image': False, 'use_prompt': True})
            self.assertEqual(cfg['mode'], 'novel')
            self.assertEqual(cfg['count'], count)
        with self.assertRaisesRegex(ValueError, '小说文本'):
            validate_config({'mode': 'novel', 'novel_text': '   ', 'guidance': '', 'count': 3, 'use_image': False, 'use_prompt': True})
        for bad in (0, -1, 51, 100, 3.2, False, '3'):
            with self.assertRaisesRegex(ValueError, '1–50'):
                validate_config({'mode': 'novel', 'novel_text': '有效剧情', 'guidance': '', 'count': bad, 'use_image': False, 'use_prompt': True})

    def test_automatic_count_uses_one_plan_and_charges_only_for_actual_steps(self):
        selection = {'workspace_id': 'draft', 'pid': 'api-1', 'model': 'fixture', 'reasoning': ''}
        for story, minimum in ((dict(opening='出发', nodes='登顶', ending='归来'), 2),
                               (dict(mode='novel', novel_text='出发，登顶，归来。', guidance='水彩'), 1)):
            with self.subTest(story=story):
                runner, calls, generated = self._runner()
                cfg = dict(story, count=19, auto_count=True, use_prompt=True, use_image=False)
                rid = runner.create(cfg, selection, base_draft(), DEFAULT_SEND_FILTER, None)['id']
                with self.assertRaisesRegex(ValueError, '请先生成分镜'):
                    runner.quote(rid)
                plan = runner.plan(rid)
                self.assertEqual(len(calls), 1)
                self.assertNotIn('count', json.loads(calls[0]['history'][0]['content'])['requirements'])
                schema = calls[0]['schema']['schema']
                self.assertIn('count_reason', schema['required'])
                limits = schema['properties']['steps']
                self.assertEqual((limits['minItems'], limits['maxItems']), (minimum, 50))
                self.assertEqual(cfg['count'], 19)
                self.assertEqual(plan['config'], dict(cfg, count=3))
                self.assertEqual(runner.last('draft', 'api-1', story.get('mode', 'continuous'))['count_reason'], '三个关键动作各保留一镜。')
                self.assertEqual(runner.run_details(rid)['series']['count'], 3)
                quote = runner.quote(rid)
                self.assertEqual(quote['total'], 15)
                with self.assertRaisesRegex(ValueError, '分镜数量'):
                    runner.start(rid, ['出发'] * 19, quote['per_image'])
                with self.assertRaisesRegex(ValueError, '确认本轮'):
                    runner.start(rid, plan['steps'], None)
                self.assertFalse(generated)
                edited = ['雨中出发', '登顶', '归来']
                runner.start(rid, edited, quote['per_image'])
                frame = runner.prompt(rid)
                message = json.loads(calls[1]['history'][0]['content'])
                self.assertEqual((message['current_instruction'], message['total']), ('雨中出发', 3))
                runner.generate(rid, frame['draft'], 'req-1')
                self.assertEqual(generated[0]['snapshot']['continuous_generation']['total'], 3)
                self.assertEqual(runner.stop(rid)['status'], 'stopped')
                rerun = runner.create(plan['config'], selection, base_draft(), DEFAULT_SEND_FILTER, None)['id']
                replay = runner.apply_steps(rerun, edited)
                self.assertEqual((replay['count_reason'], runner.quote(rerun)['total']), ('沿用已有分镜', 15))
                self.assertEqual(len(calls), 2)

    def test_automatic_count_bounds_and_invalid_replies_do_not_start(self):
        selection = {'workspace_id': 'draft', 'pid': 'api-1', 'model': 'fixture', 'reasoning': ''}
        cfg = dict(opening='出发', nodes='', ending='归来', count=5, auto_count=True, use_image=False, use_prompt=True)
        with self.assertRaisesRegex(ValueError, '开关'):
            validate_config(dict(cfg, auto_count=1))
        runner, _, generated = self._runner()
        for reply in ({'steps': ['一镜'], 'count_reason': '不够'}, {'steps': ['一镜'] * 51, 'count_reason': '过多'},
                      {'steps': ['出发', '归来'], 'count_reason': ' '}, {'steps': None}):
            rid = runner.create(cfg, selection, base_draft(), DEFAULT_SEND_FILTER, None)['id']
            with patch.object(runner.api._ai, '_complete', return_value=reply), self.assertRaises(ValueError):
                runner.plan(rid)
            self.assertEqual(runner.state(rid)['status'], 'error')
            with self.assertRaisesRegex(ValueError, '请先生成分镜'):
                runner.quote(rid)
        novel = dict(mode='novel', novel_text='雨后初晴。', guidance='', count=9, auto_count=True, use_image=False, use_prompt=False)
        for config, count in ((novel, 1), (cfg, 50)):
            rid = runner.create(config, selection, base_draft(), DEFAULT_SEND_FILTER, None)['id']
            reply = {'steps': [f'场景 {i}' for i in range(count)], 'count_reason': '按场景划分'}
            with patch.object(runner.api._ai, '_complete', return_value=reply):
                self.assertEqual(runner.plan(rid)['config']['count'], count)
        self.assertFalse(generated)

    def test_novel_mode_end_to_end_and_isolation_from_continuous(self):
        runner, calls, generated = self._runner()
        selection = {'workspace_id': 'image:base-0', 'pid': 'api-1', 'model': 'fixture-model', 'reasoning': ''}
        novel_cfg = {'mode': 'novel', 'novel_text': '第一章：清晨她站在窗边。\n随后她走入森林，遇见发光鹿群。\n傍晚回到灯火通明的小屋。', 'guidance': '温暖水彩', 'count': 3, 'use_image': False, 'use_prompt': True}
        cont_cfg = {'opening': '海边日出', 'ending': '星空篝火', 'nodes': '', 'count': 12, 'use_image': False, 'use_prompt': True}

        cont_run = runner.create(cont_cfg, selection, base_draft(), DEFAULT_SEND_FILTER, 'base-0')
        novel_run = runner.create(novel_cfg, selection, base_draft(), DEFAULT_SEND_FILTER, 'base-0')

        self.assertEqual(runner.last('image:base-0', 'api-1', 'continuous')['id'], cont_run['id'])
        self.assertEqual(runner.last('image:base-0', 'api-1', 'novel')['id'], novel_run['id'])
        self.assertEqual(runner.last('image:base-0', 'api-1')['id'], cont_run['id'])

        planned = runner.plan(novel_run['id'])
        self.assertEqual(planned['status'], 'planned')
        self.assertEqual(len(planned['steps']), 3)
        self.assertEqual(calls[0]['schema']['name'], 'novel_plan')
        self.assertIn('小说', calls[0]['instructions'])

        quote = runner.quote(novel_run['id'])
        self.assertEqual(quote['total'], 15)
        runner.start(novel_run['id'], planned['steps'], quote['per_image'])

        for i in range(3):
            prepared = runner.prompt(novel_run['id'])
            self.assertEqual(prepared['index'], i)
            self.assertEqual(prepared['source_id'], 'base-0' if i == 0 else f'img-{i}')
            result = runner.generate(novel_run['id'], prepared['draft'], f'req-{i}')
            self.assertEqual(result['status'], 'generated')

        final = runner.state(novel_run['id'])
        self.assertEqual(final['status'], 'completed')
        self.assertEqual(len(final['completed']), 3)
        self.assertEqual([g['source_id'] for g in generated], ['base-0', 'img-1', 'img-2'])
        self.assertTrue(generated[0]['snapshot']['title'].startswith('小说 1/3 · '))
        self.assertEqual(generated[0]['snapshot']['continuous_generation']['mode'], 'novel')
        self.assertEqual(generated[0]['folder'], '小说分镜')

    def test_novel_mode_respects_send_filter_and_image_capability(self):
        runner, calls, _ = self._runner(image_support=False)
        selection = {'workspace_id': 'draft', 'pid': 'api-1', 'model': 'text-only', 'reasoning': ''}
        with self.assertRaisesRegex(ValueError, '接入当前图（看图）'):
            runner.create({'mode': 'novel', 'novel_text': '测试故事', 'guidance': '', 'count': 2, 'use_image': True, 'use_prompt': True},
                          selection, base_draft(), DEFAULT_SEND_FILTER, None)

        flt = {**DEFAULT_SEND_FILTER, 'enabled': True, 'minor_protection': True, 'scene_positive': '敏感测试词'}
        run = runner.create({'mode': 'novel', 'novel_text': '包含敏感测试词与l-o-l-i的剧情段落', 'guidance': '', 'count': 1, 'use_image': False, 'use_prompt': True},
                            selection, base_draft(), flt, None)
        runner.plan(run['id'])
        sent_text = calls[0]['history'][0]['content']
        self.assertNotIn('敏感测试词', sent_text)
        self.assertNotIn('l-o-l-i', sent_text)
        self.assertIn('敏感测试词', runner.state(run['id'])['config']['novel_text'])

    def test_core_off_preserves_filter_choice_for_plan_prompt_and_generation(self):
        selection = {'workspace_id': 'draft', 'pid': 'api-1', 'model': 'fixture', 'reasoning': ''}
        for story in ({'mode': 'novel', 'novel_text': 'privateword', 'guidance': ''},
                      {'opening': 'privateword', 'ending': 'end', 'nodes': ''}):
            for enabled in (True, False):
                with self.subTest(story=story, enabled=enabled):
                    runner, calls, _ = self._runner()
                    cfg = dict(story, count=2, use_image=False, use_prompt=True)
                    draft = dict(base_draft(), advanced_prompts_enabled=False, positive='privateword, forest')
                    settings = dict(DEFAULT_SEND_FILTER, enabled=enabled, scene_positive='privateword')
                    rid = runner.create(cfg, selection, draft, settings, None)['id']
                    steps = runner.plan(rid)['steps']
                    runner.start(rid, steps, 5)
                    prepared = runner.prompt(rid)
                    self.assertEqual(len(calls), 2)
                    for call in calls:
                        self.assertEqual(call['send_filter'], settings)
                        content = call['history'][0]['content']
                        self.assertIn('forest', content)
                        self.assertEqual('privateword' in content, not enabled)
                    self.assertEqual(prepared['filter'], settings)
                    self.assertEqual(prepared['draft']['positive'], 'privateword, forest')
                    with patch.object(runner.api, 'generate', wraps=runner.api.generate) as send:
                        runner.generate(rid, prepared['draft'], 'frame')
                    self.assertEqual(send.call_args.args[1:3], (5, settings))

    def test_reading_older_series_does_not_write_or_change_latest_run(self):
        runner, _, _ = self._runner()
        cfg = dict(opening='a', ending='b', nodes='', count=2, use_image=False, use_prompt=True)
        selection = {'workspace_id': 'image:root', 'pid': 'api-1', 'model': 'fixture', 'reasoning': ''}
        first, latest = [runner.create(cfg, selection, base_draft(), DEFAULT_SEND_FILTER, 'root')['id']
                         for _ in range(2)]
        runner.apply_steps(first, ['old', 'end'])
        runner.apply_steps(latest, ['new', 'end'])
        store = runner.api._store
        with patch.object(store, 'put', side_effect=AssertionError('read wrote to store')):
            with patch.object(store, 'get', side_effect=AssertionError('state needs only the run lock')):
                state = runner.state(first)
            state['steps'].clear()
            self.assertEqual(runner.state(first)['steps'], ['old', 'end'])
            # A gallery operation can already hold Store.lock; taking the run lock
            # here would invert _save's order.
            with store.lock, patch.object(runner, 'lock') as run_lock:
                run_lock.__enter__.side_effect = AssertionError('store -> run lock')
                details = runner.run_details(first)
                self.assertEqual(runner.image_series('root')[2]['run_id'], latest)
            self.assertEqual(details['steps'], ['old', 'end'])
            self.assertTrue(details['series']['has_steps'])
            self.assertFalse({'token', 'profile', 'options'} & details.keys())
            self.assertEqual(runner.last('image:root', 'api-1')['id'], latest)

    def test_price_increase_stops_sequence_without_reauthorizing(self):
        runner, _, _ = self._runner()
        cfg = dict(opening='a', ending='b', nodes='', count=2, use_image=False, use_prompt=True)
        selection = {'workspace_id': 'draft', 'pid': 'api-1', 'model': 'fixture', 'reasoning': ''}
        rid = runner.create(cfg, selection, base_draft(), DEFAULT_SEND_FILTER, None)['id']
        steps = runner.plan(rid)['steps']
        runner.start(rid, steps, 0)
        prepared = runner.prompt(rid)
        with patch.object(runner.api, 'generate', return_value={'status': 'approval_required'}) as send:
            with self.assertRaisesRegex(ValueError, '重新确认'):
                runner.generate(rid, prepared['draft'], 'frame')
            with self.assertRaisesRegex(ValueError, '停止'):
                runner.prompt(rid)
        send.assert_called_once()
        self.assertEqual(send.call_args.args[1], 0)
        self.assertEqual(runner.state(rid)['status'], 'error')

    def test_apply_steps_rerun_and_series_metadata(self):
        runner, calls, generated = self._runner()
        selection = {'workspace_id': 'image:root-0', 'pid': 'api-1', 'model': 'fixture-model', 'reasoning': ''}
        cfg = {'opening': '清晨街角', 'ending': '雨夜霓虹', 'nodes': '', 'count': 2, 'use_image': False, 'use_prompt': True}
        run = runner.create(cfg, selection, base_draft(), DEFAULT_SEND_FILTER, 'root-0')
        runner.plan(run['id'])
        quote = runner.quote(run['id'])
        runner.start(run['id'], ['镜一：晨光', '镜二：霓虹'], quote['per_image'])
        for i in range(2):
            prepared = runner.prompt(run['id'])
            runner.generate(run['id'], prepared['draft'], f'r1-{i}')
        calls_after_first_round = len(calls)

        details = runner.run_details(run['id'])
        self.assertEqual(details['initial_source_id'], 'root-0')
        self.assertEqual(details['series']['count'], 2)
        self.assertEqual([f['id'] for f in details['series']['frames']], ['img-1', 'img-2'])
        self.assertEqual(generated[0]['snapshot']['continuous_generation']['initial_source_id'], 'root-0')

        cg, root_info, root_series = runner.image_series('root-0', base_draft())
        self.assertIsNone(cg)
        self.assertEqual(root_info['run_id'], run['id'])
        self.assertEqual(root_info['completed_count'], 2)
        self.assertTrue(root_series['has_steps'])

        # Rerun directly with edited steps without another AI plan call.
        rerun = runner.create(cfg, selection, base_draft(), DEFAULT_SEND_FILTER, 'root-0')
        applied = runner.apply_steps(rerun['id'], ['镜一：晨光重绘', '镜二：雨夜重绘'])
        self.assertEqual(applied['status'], 'planned')
        self.assertEqual(applied['steps'], ['镜一：晨光重绘', '镜二：雨夜重绘'])
        self.assertEqual(len(calls), calls_after_first_round)
        runner.start(rerun['id'], applied['steps'], runner.quote(rerun['id'])['per_image'])
        for i in range(2):
            prepared = runner.prompt(rerun['id'])
            runner.generate(rerun['id'], prepared['draft'], f'r2-{i}')
        self.assertEqual(runner.state(rerun['id'])['status'], 'completed')
        self.assertEqual(runner.image_series('root-0', base_draft())[1]['run_id'], rerun['id'])

        # Invalid step count rejected cleanly.
        bad = runner.create(cfg, selection, base_draft(), DEFAULT_SEND_FILTER, 'root-0')
        with self.assertRaisesRegex(ValueError, '分镜数量'):
            runner.apply_steps(bad['id'], ['仅一条'])


if __name__ == '__main__':
    unittest.main()

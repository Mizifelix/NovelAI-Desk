"""Offline tests for continuous generation custom counts (up to 50) and novel-to-images mode."""
import base64
import copy
from concurrent.futures import ThreadPoolExecutor
import io
import json
from pathlib import Path
import subprocess
from test_storage_support import TemporaryLibrary
import threading
import unittest
import zipfile
from types import SimpleNamespace
from unittest.mock import Mock, patch

from PIL import Image, PngImagePlugin

from app import Api, DEFAULT, estimate_cost
from continuous_generation import ContinuousGeneration, MAX_CONTINUOUS_COUNT, frame_context, validate_config
from precise_reference import ReferenceImages
from send_filter_settings import DEFAULT_SEND_FILTER
from test_app import OfflinePromptTests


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


class ContinuousAndNovelGenerationTests(OfflinePromptTests):
    def test_sources_for_legacy_and_current_runs(self):
        sources = ContinuousGeneration._sources
        self.assertEqual(sources({'source_id': None}), [])
        self.assertEqual(sources({'source_id': 'legacy'}), ['legacy'])
        self.assertEqual(sources({'initial_source_id': 'first'}), ['first'])
        self.assertEqual(sources({'source_id': 'b', 'initial_source_id': 'first',
                                  'completed': [{'ids': ['a']}, {'ids': ['b', 'c']}]}),
                         ['b', 'c', 'a', 'first'])

    def test_legacy_stopped_run_without_frames_is_not_resumable(self):
        runner, calls, generated = self._runner()
        runner.api._store.put('continuous_run:old', {'id': 'old', 'status': 'stopped', 'steps': ['one']})
        with self.assertRaisesRegex(ValueError, '没有可继续的剩余分镜'):
            runner.quote('old')
        self.assertEqual((calls, generated), ([], []))

    def setUp(self):
        self.socket_guard = patch('socket.socket.connect', side_effect=AssertionError('offline tests must not use network'))
        self.socket_guard.start()
        self.addCleanup(self.socket_guard.stop)

    def _runner(self, image_support=True):
        self.tmp = TemporaryLibrary()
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
            quote_cost=lambda draft, allow, token: {'total': draft['count'] * 5, 'per_image': 5, 'affordable': True, 'balance': 500, 'account': {}},
            ai_validate_prompt_budget=lambda snapshot: None,
            generate=fake_generate,
            cancel_generation=lambda ids: None,
        )
        return ContinuousGeneration(api), calls, generated

    def test_codex_plan_and_frame_keep_assistant_selection(self):
        from ai_model_options import DEFAULT
        runner, _, generated = self._runner()
        ai = runner.api._ai
        ai.model_options = lambda pid, model: dict(modes=['default'], efforts=['default', 'high'], speeds=['default', 'fast'])
        calls = []
        def reply(exe, model, instructions, request, schema, options):
            calls.append((schema['name'], model, options.copy()))
            if schema['name'].endswith('_plan'):
                return {'steps': ['出发', '抵达']}
            return {'positive': 'sky', 'negative': 'noise', 'characters': []}
        with (patch('ai_providers._research_codex_exe', return_value=Path('codex.exe')),
              patch('ai_providers._research_codex', side_effect=reply),
              patch.object(ai, '_profile', side_effect=AssertionError('not an API profile'))):
            for mode in ('novel', 'continuous'):
                config = dict(mode=mode, count=2, use_image=False, use_prompt=True)
                config.update(dict(novel_text='出发后抵达', guidance='') if mode == 'novel'
                              else dict(opening='出发', ending='抵达', nodes=''))
                choices = dict(DEFAULT, effort='high', speed='fast')
                selection = dict(workspace_id='draft', pid='local_codex', model='vision', reasoning=choices.copy())
                run = runner.create(config, selection, base_draft(), DEFAULT_SEND_FILTER, None)
                rid = run['id']
                selection.update(model='different')
                selection['reasoning']['effort'] = 'default'
                plan = runner.plan(rid)
                runner.start(rid, plan['steps'], 5)
                frame = runner.prompt(rid)
                self.assertEqual(frame['prompts']['positive'], 'sky')
                self.assertEqual(calls[-2:], [(mode + suffix, 'vision', choices) for suffix in ('_plan', '_prompt')])
                saved = runner.last('draft', 'local_codex', mode)
                self.assertEqual(saved['outbound']['stage'], 'response_received')
                self.assertFalse({'codex_exe', 'profile', 'options', 'token'} & saved.keys())
                self.assertEqual(runner.stop(rid)['status'], 'stopped')
        self.assertFalse(generated)

    def test_codex_stop_during_planning_and_exit_during_novel_prompt(self):
        from unittest.mock import call
        selection = dict(workspace_id='draft', pid='local_codex', model='vision', reasoning={})
        for phase in ('plan', 'prompt'):
            with (self.subTest(phase=phase),
                  patch('ai_providers._research_codex_exe', return_value=Path('codex.exe')),
                  patch('ai_providers.subprocess.run', side_effect=AssertionError('must poll')),
                  patch('ai_providers.subprocess.Popen') as start):
                runner, calls, generated = self._runner()
                runner.api._ai.model_options = lambda pid, model: dict(
                    modes=['default'], efforts=['default'], speeds=['default'])
                config = dict(count=2, use_image=False, use_prompt=True)
                if phase == 'plan':
                    config.update(opening='出发', ending='抵达', nodes='')
                else:
                    config.update(mode='novel', novel_text='出发后抵达', guidance='')
                rid = runner.create(config, selection, base_draft(), DEFAULT_SEND_FILTER, None)['id']
                if phase == 'prompt':
                    steps = runner.apply_steps(rid, ['出发', '抵达'])['steps']
                    runner.start(rid, steps, 5)
                proc = start.return_value

                def wait(timeout):
                    if proc.wait.call_count == 1:
                        if phase == 'plan':
                            runner.stop(rid)
                        else:
                            runner.api._research_closing = True
                        raise subprocess.TimeoutExpired('codex.exe', timeout)
                    return -1

                proc.wait.side_effect = wait
                with self.assertRaisesRegex(ValueError, '连续任务已停止'):
                    getattr(runner, phase)(rid)
                start.assert_called_once()
                self.assertEqual(proc.method_calls, [call.wait(timeout=0.25), call.terminate(), call.wait(timeout=1)])
                state = runner.state(rid)
                self.assertEqual((state['status'], state['error'], state['pending']), ('stopped', '', None))
                self.assertEqual(state['outbound']['stage'], 'prepared')
                self.assertFalse(calls)
                self.assertFalse(generated)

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
                self.assertEqual(plan['config'], dict(cfg, count=3, precise_ref_mode='off'))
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

    def test_image_sequence_quotes_and_generates_at_the_same_aligned_size(self):
        from app import DEFAULT, build_request, estimate_cost
        selection = dict(workspace_id='image:source', pid='api-1', model='fixture', reasoning='')
        config = dict(opening='日出', ending='日落', nodes='', count=2, use_image=False, use_prompt=True)
        account = dict(tier=1, active=True, anlas=1000, usage=None)
        for size, expected in [((40, 40), (64, 64)), ((1080, 1920), (1088, 1920)), ((2560, 1440), (2048, 1472))]:
            with self.subTest(size=size):
                runner, _, generated = self._runner()
                runner.api.quote_cost = lambda draft, refresh, token: estimate_cost(draft, account)
                source = dict(DEFAULT, **base_draft(), width=size[0], height=size[1])
                source['characters'][0]['centers'] = [{'x': .5, 'y': .5}]
                rid = runner.create(config, selection, source, DEFAULT_SEND_FILTER, 'source')['id']
                plan = runner.plan(rid)
                quote = runner.quote(rid)
                aligned = dict(source, width=expected[0], height=expected[1], count=2)
                base = estimate_cost(aligned, account)
                self.assertEqual(quote, dict(base, max_cost=base['per_image'], base_per_image=base['per_image'],
                                             precise_frames=0, ref_from=2))
                runner.start(rid, plan['steps'], quote['per_image'])
                for index in range(2):
                    frame = runner.prompt(rid)['draft']
                    self.assertEqual((frame['width'], frame['height']), expected)
                    runner.generate(rid, frame, f'frame-{index}')
                    params = build_request(generated[index]['snapshot'])['parameters']
                    self.assertEqual((params['width'], params['height']), expected)
                self.assertEqual((source['width'], source['height']), size)
                self.assertEqual(runner.state(rid)['status'], 'completed')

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


class SequenceBridgeTests(OfflinePromptTests):
    """Real SQLite, image/lineage, prompt validation, pricing and queue; fake wire only."""

    def setUp(self):
        self.root = Path(self.enterContext(TemporaryLibrary(prefix='sequence_test_')))
        self.enterContext(patch('socket.socket.connect', side_effect=AssertionError('offline only')))
        self.account = dict(tier=3, active=True, usage={'isNegative': False}, anlas=100)
        self.draft = dict(DEFAULT, **base_draft())
        self.draft['characters'][0]['centers'] = [dict(x=.5, y=.5)]
        self.posts = []
        self.api = self.reopen()

    def reopen(self):
        api = Api(self.root)
        api._ai.config['profiles'] = [dict(id='relay', provider='responses', name='offline', key='private-key',
                                           base_url='https://offline.invalid/v1', workspace='', model='vision')]
        api._ai.models['relay'] = [dict(id='vision', image_input=True, endpoint_types=['responses'])]
        api._token = Mock(return_value='private-token')
        api.account = Mock(return_value=self.account)
        api._request = Mock(side_effect=self.image_wire)
        api._ai._request = Mock(side_effect=self.ai_wire)
        api.generate = Mock(wraps=api.generate)
        api.cancel_generation = Mock(wraps=api.cancel_generation)
        return api

    @staticmethod
    def png(color):
        output = io.BytesIO()
        info = PngImagePlugin.PngInfo()
        info.add_text('private', 'gallery metadata')
        Image.new('RGB', (64, 64), color).save(output, format='PNG', pnginfo=info)
        return output.getvalue()

    def image_wire(self, url, payload, token):
        self.assertTrue(url.endswith('/generate-image'))
        self.assertEqual(token, 'private-token')
        self.posts.append(payload)
        output = io.BytesIO()
        with zipfile.ZipFile(output, 'w') as archive:
            archive.writestr('frame.png', self.png((len(self.posts), 42, 74)))
        return output.getvalue()

    @staticmethod
    def ai_wire(profile, path, payload, emit, **kwargs):
        form = payload['text']['format']
        name = form['name']
        if name.endswith('_plan'):
            n = form['schema']['properties']['steps']['minItems']
            return json.dumps({'steps': [f'分镜 {i+1}' for i in range(n)]})
        if name in ('continuous_prompt', 'novel_prompt', 'novelai_prompts'):
            return json.dumps(dict(positive='forest', negative='', characters=[]))
        return json.dumps({'image_title': {'title': '林间'},
                           'image_organization': dict(title='旅人', folder='旅人', characters=['旅人']),
                           'prompt_review': dict(summary='完成', findings=[]),
                           'reverse_direct': dict(answer='research')}[name])

    def create(self, ref=None, count=3, *, novel=False, source=None, image=False, settings=DEFAULT_SEND_FILTER):
        story = dict(mode='novel', novel_text='从清晨到日落。', guidance='') if novel else dict(opening='清晨', ending='日落', nodes='')
        cfg = dict(story, count=count, use_image=image, use_prompt=True)
        if ref is not None:
            cfg['precise_ref_mode'] = ref
        selection = dict(workspace_id='image:'+source if source else 'draft', pid='relay', model='vision', reasoning={})
        rid = self.api.continuous_create(cfg, selection, self.draft, settings, source)['id']
        return rid, self.api.continuous_plan(rid)['steps']

    def start(self, rid, steps):
        quote = self.api.continuous_quote(rid)
        self.api.continuous_start(rid, steps, quote['per_image'])
        return quote

    def frame(self, rid, prepared=None):
        prepared = prepared or self.api.continuous_prompt(rid)
        snapshot = dict(prepared['draft'], positive='forest '+str(prepared['index']+1))
        return self.api.continuous_generate(rid, snapshot, rid+'-'+str(prepared['index']))['ids'][0]

    def test_visual_anchors_and_clean_filtered_starting_context_in_both_modes(self):
        self.draft['positive'] = 'artist:sky, watercolor, privateword'
        rules = dict(DEFAULT_SEND_FILTER, enabled=True, scene_positive='privateword')
        source = self.api._store.archive(self.png('red'), '起点', self.draft)
        for novel in (False, True):
            with self.subTest(novel=novel):
                self.api._ai._request.reset_mock()
                rid, steps = self.create(novel=novel, source=source, image=True, settings=rules)
                self.start(rid, steps)
                self.frame(rid)
                self.api.continuous_prompt(rid)
                calls = self.api._ai._request.call_args_list
                self.assertEqual(len(calls), 3)
                for call in calls:
                    body = call.args[2]
                    for term in ('char1', '编号', '发型', '发色', '瞳色', '体型', '关键服饰', '配色',
                                 '画师串', '画风', '媒介', '色调', '光影', '换装', '转场', '机位', '景别'):
                        self.assertIn(term, body['instructions'])
                    text, pixels = body['input'][0]['content']
                    self.assertNotIn('privateword', text['text'])
                    with Image.open(io.BytesIO(base64.b64decode(pixels['image_url'].split(',')[1]))) as image:
                        self.assertEqual(image.info, {})
                data = json.loads(text['text'])
                self.assertIn('artist:sky', data['starting_context']['positive'])
                self.assertEqual(data['context']['positive'], 'forest 1')
                self.api.continuous_stop(rid)

    def test_precise_reference_validation_and_legacy_config(self):
        cfg = dict(opening='a', ending='b', nodes='', count=2, use_image=False, use_prompt=True)
        self.assertEqual(validate_config(cfg)['precise_ref_mode'], 'off')
        for mode in ('off', 'initial', 'previous'):
            self.assertEqual(validate_config(dict(cfg, precise_ref_mode=mode))['precise_ref_mode'], mode)
        for invalid in ('', 'future', True, None, []):
            with self.assertRaisesRegex(ValueError, '精确参考'):
                validate_config(dict(cfg, precise_ref_mode=invalid))
        for novel in (False, True):
            with self.assertRaisesRegex(ValueError, '首图不可用'):
                self.create('initial', novel=novel)
            self.draft['model'] = 'nai-diffusion-4-full'
            with self.assertRaisesRegex(ValueError, 'V4.5 / V5'):
                self.create('previous', novel=novel)
            self.draft['model'] = 'nai-diffusion-5-full'
        self.api._ai._request.assert_not_called()

    def test_reference_schedule_and_exact_real_frame_caps(self):
        # 起点为红图，画稿自带绿图，生成图片按调用序号着色；逐帧比对实际发出的像素。
        original = io.BytesIO()
        with Image.open(io.BytesIO(self.png('red'))) as image:
            image.putalpha(254)  # 模拟 alpha 最低位携带的隐写信息
            image.save(original, format='PNG')
        source = self.api._store.archive(original.getvalue(), '起点', self.draft)
        assets = ReferenceImages(self.root)
        manual = assets.import_image('manual.png', self.png('green'))
        self.draft['precise_references'] = [manual, dict(manual, enabled=False)]
        self.draft['image_edit'] = {'mode': 'img2img', 'image': 'must not leave the editor'}
        for mode, model, origin, novel in (
                ('off', 'nai-diffusion-5-full', source, False),
                ('off', 'nai-diffusion-4-5-full', source, True),
                ('previous', 'nai-diffusion-5-full', None, False),
                ('previous', 'nai-diffusion-4-5-full', source, True),
                ('initial', 'nai-diffusion-4-5-curated', source, False),
                ('initial', 'nai-diffusion-5-full', source, True)):
            with self.subTest(mode=mode, origin=origin, novel=novel):
                self.draft['model'] = model
                ref_from = {'off': 3, 'previous': 1, 'initial': 0}[mode]
                self.account['anlas'] = (3 - ref_from) * 5
                rid, steps = self.create(None if mode == 'off' else mode, novel=novel, source=origin, image=True)
                quote = self.start(rid, steps)
                limit = 0 if mode == 'off' else 5
                self.assertEqual((quote['total'], quote['per_image'], quote['after'], quote['affordable']),
                                 (self.account['anlas'], limit, 0, True))
                self.assertEqual((quote['base_per_image'], quote['max_cost'], quote['ref_from'], quote['precise_frames']),
                                 (0, limit, ref_from, 3 - ref_from))
                self.assertEqual('× 5 点' in quote['reason'], mode != 'off')
                for index in range(len(steps)):
                    prepared = self.api.continuous_prompt(rid)
                    self.assertEqual(prepared['draft']['precise_references'], [])
                    self.assertNotIn('image_edit', prepared['draft'])
                    new = self.frame(rid, prepared)
                    frame, cap = self.api.generate.call_args.args[:2]
                    cost = 5 if index >= ref_from else 0
                    self.assertEqual((estimate_cost(frame, self.account)['per_image'], cap, prepared['max_cost']),
                                     (cost, cost, cost))
                    self.assertNotIn('image_edit', frame)
                    self.assertEqual(len(frame['precise_references']), int(cost > 0))
                    params = self.posts[-1]['parameters']
                    if cost:
                        pixels, = params['director_reference_images']
                        expected = (255, 0, 0) if mode == 'initial' else (len(self.posts) - 1, 42, 74)
                        with Image.open(io.BytesIO(base64.b64decode(pixels))) as image:
                            self.assertEqual(image.info, {})
                            self.assertEqual(image.convert('RGB').getpixel((0, 0)), expected)
                        with Image.open(assets.path(frame['precise_references'][0]['id'])) as image:
                            self.assertEqual(image.info, {})
                            self.assertEqual(image.getchannel('A').getextrema(), (255, 255))
                    else:
                        self.assertNotIn('director_reference_images', params)
                    self.assertNotIn('director_reference_images', self.api.image(new)['snapshot']['request']['parameters'])
                self.assertEqual(self.api.continuous_state(rid)['status'], 'completed')
                self.assertEqual(len(self.draft['precise_references']), 2)
                self.assertIn('image_edit', self.draft)
        self.assertEqual(len(list(assets.root.glob('*.png'))), 6)

    def test_previous_no_initial_or_manual_slot_and_single_novel_frame(self):
        self.account['anlas'] = 0
        rid, steps = self.create('previous', count=2)
        with self.assertRaisesRegex(ValueError, '确认'):
            self.api.continuous_start(rid, steps, 5)
        quote = self.api.continuous_quote(rid)
        self.assertEqual((quote['total'], quote['per_image'], quote['after'], quote['affordable']), (5, 5, -5, False))
        with self.assertRaisesRegex(ValueError, '确认'):
            self.api.continuous_start(rid, steps, 5)
        self.account['anlas'] = 5
        self.start(rid, steps)
        self.frame(rid)
        self.frame(rid)
        self.assertNotIn('director_reference_images', self.posts[0]['parameters'])
        self.assertIn('director_reference_images', self.posts[1]['parameters'])
        self.assertEqual([c.args[1] for c in self.api.generate.call_args_list], [0, 5])
        rid, steps = self.create('previous', count=1, novel=True)
        self.assertEqual(self.start(rid, steps)['total'], 0)
        self.frame(rid)
        self.assertNotIn('director_reference_images', self.posts[-1]['parameters'])

    def test_paid_quote_and_plain_frame_cannot_spend_reference_allowance(self):
        self.draft.update(width=64, height=64, steps=1)
        rid, steps = self.create('previous', count=2)
        quote = self.api.continuous_quote(rid)
        self.assertEqual((quote['per_image'], quote['total']), (5, 5))
        self.api.continuous_start(rid, steps, 5)
        self.account['usage']['isNegative'] = True
        with self.assertRaisesRegex(ValueError, '费用或余额'):
            self.frame(rid)
        self.api._request.assert_not_called()
        self.assertEqual(self.api.generate.call_args.args[1], 0)
        rid, steps = self.create('previous', count=2)
        quote = self.start(rid, steps)
        base = estimate_cost(self.draft, self.account)['per_image']
        self.assertGreater(base, 0)
        self.assertEqual((quote['total'], quote['per_image']), (2 * base + 5, base + 5))
        self.frame(rid)
        self.frame(rid)
        self.assertEqual([c.args[1] for c in self.api.generate.call_args_list[-2:]], [base, base + 5])

    def test_missing_precise_source_never_bills_an_unavailable_reference(self):
        store = self.api._store
        source = store.archive(self.png('red'), '起点', self.draft)
        rid, steps = self.create('initial', count=2, source=source, image=True)
        self.assertEqual(self.start(rid, steps)['total'], 10)
        Path(self.api.image(source)['path']).write_bytes(b'not an image')
        with self.assertRaisesRegex(ValueError, '首图不可用'):
            self.frame(rid)
        self.api.generate.assert_not_called()
        self.assertEqual(self.posts, [])

        origin = store.archive(self.png('blue'), '起点', self.draft)
        rid, steps = self.create('previous', count=3, source=origin)
        self.start(rid, steps)
        first = self.frame(rid)
        store.delete_image(first)
        with self.assertRaisesRegex(ValueError, '上一张不可用'):
            self.frame(rid)
        self.assertEqual(len(self.posts), 1)
        quote = self.api.continuous_quote(rid)
        self.assertEqual((quote['count'], quote['total'], quote['ref_from']), (2, 5, 2))
        self.api.continuous_resume(rid, steps, quote['per_image'])
        second = self.frame(rid)
        self.frame(rid)
        self.assertEqual([c.args[1] for c in self.api.generate.call_args_list[-2:]], [0, 5])
        self.assertEqual([c.args[5] for c in self.api.generate.call_args_list[-2:]], [origin, second])
        self.assertNotIn('director_reference_images', self.posts[-2]['parameters'])
        self.assertEqual(self.api.continuous_state(rid)['status'], 'completed')

    def test_unavailable_parent_falls_back_and_never_retries_a_wire_error(self):
        import image_lineage
        store = self.api._store
        source = store.archive(self.png('red'), '首图', self.draft)
        rid, steps = self.create('off', count=6, source=source, image=True)
        self.start(rid, steps)
        first = self.frame(rid)
        second = self.frame(rid)
        store.delete_image(second)
        with self.assertRaisesRegex(ValueError, '来源图片已删除'):
            image_lineage.capture_parent(store, second)
        prepared = self.api.continuous_prompt(rid)
        self.assertEqual(prepared['source_id'], first)
        Path(self.api.image(first)['path']).unlink()
        third = self.frame(rid, prepared)
        self.assertEqual(image_lineage.index(store)['parents'][third], source)
        self.assertEqual(self.api.generate.call_args.args[0]['precise_references'], [])
        # A deletion exactly between resolving the file and capturing lineage.
        capture = image_lineage.capture_parent
        def remove_at_capture(store, iid):
            if iid == third:
                store.delete_image(iid)
            return capture(store, iid)
        with patch('image_lineage.capture_parent', side_effect=remove_at_capture):
            fourth = self.frame(rid)
        self.assertEqual(len(self.posts), 4)
        self.assertEqual(image_lineage.index(store)['parents'][fourth], source)
        store.delete_image(source)
        store.delete_image(fourth)
        prepared = self.api.continuous_prompt(rid)
        self.assertIsNone(prepared['source_id'])
        self.assertIn('跳过', prepared['notice'])
        self.assertEqual(len(self.api._ai._request.call_args.args[2]['input'][0]['content']), 1)
        fifth = self.frame(rid, prepared)
        self.assertNotIn(fifth, image_lineage.index(store)['parents'])
        self.assertEqual(self.api.generate.call_args.args[1], 0)
        self.assertNotIn('director_reference_images', self.posts[-1]['parameters'])
        self.api._request.side_effect = ValueError('来源图片已删除，未提交生图')
        with self.assertRaisesRegex(ValueError, '来源图片已删除'):
            self.frame(rid)
        self.assertEqual(self.api._request.call_count, 6)
        state = self.api.continuous_state(rid)
        self.assertEqual((state['status'], len(state['completed'])), ('error', 5))
        self.api.continuous_stop(rid)
        self.api.cancel_generation.assert_not_called()

    def test_auto_refine_replaces_same_frame_and_reuses_only_approved_reference(self):
        api = self.api
        source = api._store.archive(self.png('red'), '起点', self.draft)
        rid, steps = self.create('previous', count=2, novel=True, source=source)
        self.start(rid, steps)
        first = self.frame(rid)
        edit = dict(self.draft, positive='moonlit forest', image_edit={'mode': 'img2img'},
                    precise_references=['must never be forwarded'])
        settings = api.post_gen_review_settings()
        for enabled in (False, True):
            api.save_post_gen_review_settings(dict(settings, enabled=enabled))
            with self.assertRaisesRegex(ValueError, '未开启'):
                api.continuous_refine(rid, first, edit, 'disabled')
        api.save_post_gen_review_settings(dict(settings, enabled=True, mode='auto_refine'))
        revised = api.continuous_refine(rid, first, edit, 'redraw1')['ids'][0]
        self.assertNotIn('director_reference_images', self.posts[-1]['parameters'])
        self.assertEqual(api.generate.call_args.args[1], 0)
        self.assertEqual(api.image(first)['snapshot']['positive'], 'forest 1')
        with self.assertRaisesRegex(ValueError, '已变化'):
            api.continuous_refine(rid, first, edit, 'stale')
        with self.assertRaisesRegex(ValueError, '上限'):
            api.continuous_refine(rid, revised, edit, 'excess')
        prepared = api.continuous_prompt(rid)
        self.assertEqual((prepared['source_id'], prepared['draft']['positive'], prepared['index']),
                         (revised, 'moonlit forest', 1))
        second = self.frame(rid, prepared)
        final = api.continuous_refine(rid, second, edit, 'redraw2')['ids'][0]
        self.assertEqual([call.args[1] for call in api.generate.call_args_list], [0, 0, 5, 5])
        for payload in self.posts[2:]:
            pixels, = payload['parameters']['director_reference_images']
            with Image.open(io.BytesIO(base64.b64decode(pixels))) as image:
                self.assertEqual(image.convert('RGB').getpixel((0, 0)), (2, 42, 74))
        state = api.continuous_state(rid)
        self.assertEqual(state['status'], 'completed')
        self.assertEqual([(c['ids'], c['replaced_ids']) for c in state['completed']],
                         [([revised], [first]), ([final], [second])])
        self.assertEqual(api.image(final)['snapshot']['continuous_generation']['frame'], 2)

    def test_refine_rechecks_boundary_conditions_and_cancels_before_wire(self):
        api = self.api
        self.assertTrue(api.continuous_stop('before-create')['stopped'])
        api.save_post_gen_review_settings(dict(api.post_gen_review_settings(), enabled=True, mode='auto_refine'))
        self.draft['core'].update(positive='watercolor', positive_locked=True)
        self.draft.update(width=64, height=64, steps=1)
        for case in ('stop', 'lock', 'price', 'balance', 'account', 'in-queue'):
            with self.subTest(case=case):
                api._token.return_value = 'private-token'
                self.account['usage']['isNegative'] = case == 'balance'
                self.account['anlas'] = 100
                rid, steps = self.create('previous', count=2)
                self.start(rid, steps)
                first = self.frame(rid)
                count = len(self.posts)
                draft = dict(self.draft, positive='forest, sunlight')
                if case == 'stop':
                    api.continuous_stop(rid)
                    expected = '停止'
                elif case == 'lock':
                    draft['core'] = dict(draft['core'], positive='oil painting')
                    expected = '解锁'
                elif case == 'price':
                    self.account['usage']['isNegative'] = True
                    expected = '费用或余额'
                elif case == 'balance':
                    self.account['anlas'] = 0
                    expected = '费用或余额'
                elif case == 'account':
                    api._token.return_value = 'switched'
                    expected = '账号已切换'
                else:
                    price = api.quote_cost

                    def stop_in_queue(*args):
                        api.continuous_stop(rid)
                        return price(*args)

                    with patch.object(api, 'quote_cost', side_effect=stop_in_queue):
                        result = api.continuous_refine(rid, first, draft, 'redraw-queued')
                    self.assertEqual(result['status'], 'cancelled')
                    api.cancel_generation.assert_called_once_with(['redraw-queued'])
                if case != 'in-queue':
                    with self.assertRaisesRegex(ValueError, expected):
                        api.continuous_refine(rid, first, draft, 'redraw-' + case)
                self.assertEqual(len(self.posts), count)
                self.assertEqual(api.continuous_state(rid)['completed'][0]['ids'], [first])

    def test_resume_from_five_after_error_or_stop_reopens_only_remaining_frames(self):
        for status in ('error', 'stopped'):
            with self.subTest(status=status):
                mode = 'novel' if status == 'stopped' else 'continuous'
                settings = dict(DEFAULT_SEND_FILTER, enabled=True, scene_positive='privateword')
                rid, steps = self.create('previous', count=7, novel=mode=='novel', image=True, settings=settings)
                with self.assertRaisesRegex(ValueError, '仅能继续'):
                    self.api.continuous_resume(rid, steps, 5)
                self.start(rid, steps)
                for i in range(5):
                    self.frame(rid)
                original = self.api.continuous_state(rid)['completed']
                if status == 'error':
                    with patch.object(self.api._ai, '_request', side_effect=ValueError('offline failure')):
                        with self.assertRaisesRegex(ValueError, 'offline failure'):
                            self.api.continuous_prompt(rid)
                else:
                    self.api.continuous_prompt(rid)
                    self.api.continuous_stop(rid)
                missing = status == 'error'
                if missing:
                    self.api._store.delete_image(original[-1]['ids'][0])
                saved = self.api._store.get('continuous_run:'+rid, None)
                self.assertNotRegex(json.dumps(saved), 'private-key|private-token|codex_exe|max_cost')
                self.api = self.reopen()
                last = self.api.continuous_last('draft', 'relay', mode)
                self.assertNotIn('_checkpoint', last)
                self.assertNotIn('_checkpoint', self.api.continuous_run(rid))
                self.assertEqual((last['id'], last['status'], last['completed']), (rid, status, original))
                with self.assertRaisesRegex(ValueError, '先确认'):
                    self.api.continuous_resume(rid, steps, 5)
                with patch.object(self.api, 'quote_cost', wraps=self.api.quote_cost) as price:
                    quote = self.api.continuous_quote(rid)
                    self.assertEqual(price.call_args.args[0]['count'], 2)
                    self.assertEqual((quote['count'], quote['total'], quote['per_image']), (2, 5 if missing else 10, 5))
                with self.assertRaisesRegex(ValueError, '已完成'):
                    self.api.continuous_resume(rid, ['不能动']+steps[1:], 0)
                with self.assertRaisesRegex(ValueError, '确认'):
                    self.api.continuous_resume(rid, steps, 6)
                steps[-2:] = ['新的第六镜', '新的第七镜']
                ready = self.api.continuous_resume(rid, steps, quote['per_image'])
                self.assertEqual((ready['status'], ready['completed'], ready['pending'], ready['error']),
                                 ('ready', original, None, ''))
                with self.assertRaisesRegex(ValueError, '仅能继续'):
                    self.api.continuous_resume(rid, steps, 0)
                sixth = self.api.continuous_prompt(rid)
                self.assertEqual((sixth['source_id'], sixth['index'], sixth['draft']['positive'], sixth['filter']),
                                 (original[3 if missing else 4]['ids'][0], 5, 'forest 5', settings))
                self.frame(rid, sixth)
                self.frame(rid)
                final = self.api.continuous_last('draft', 'relay', mode)
                self.assertEqual((final['id'], final['status'], len(final['completed'])), (rid, 'completed', 7))
                self.assertEqual(final['completed'][:5], original)
                self.assertEqual([f['instruction'] for f in final['completed'][5:]], steps[5:])
                self.assertEqual([c.args[0]['seed'] for c in self.api.generate.call_args_list], [105, 106])
                self.assertEqual([c.args[1] for c in self.api.generate.call_args_list], [0 if missing else 5, 5])
                self.assertEqual(self.api._request.call_count, 2)
                with self.assertRaisesRegex(ValueError, '仅能继续'):
                    self.api.continuous_resume(rid, steps, 5)


    def test_pre_103_record_restores_latest_surviving_snapshot_and_current_filters(self):
        from send_filter_settings import FILTER_FIELDS, save_workspace_send_filter
        rid, steps = self.create(count=3)
        self.start(rid, steps)
        first = self.frame(rid)
        second = self.frame(rid)
        self.api.continuous_stop(rid)
        store = self.api._store
        record = store.get('continuous_run:'+rid, None)
        record['config'].pop('precise_ref_mode', None)
        del record['_checkpoint'], record['notice']
        store.put('continuous_run:'+rid, record)
        store.delete_image(second)
        store.put('send_filter_v2', dict(DEFAULT_SEND_FILTER, enabled=True, scene_positive='global'))
        local = dict.fromkeys(FILTER_FIELDS, '')
        save_workspace_send_filter(store, 'draft', dict(local, enabled=True, scene_positive='local'))
        self.api = self.reopen()
        quote = self.api.continuous_quote(rid)
        self.assertEqual(self.api.continuous_last('draft', 'relay'), record)
        self.assertEqual((quote['count'], quote['total'], quote['per_image']), (1, 0, 0))
        self.api.continuous_resume(rid, steps, 0)
        prepared = self.api.continuous_prompt(rid)
        self.assertEqual((prepared['index'], prepared['source_id'], prepared['draft']['positive']), (2, first, 'forest 1'))
        self.assertEqual(prepared['filter']['scene_positive'], 'global\nlocal')
        self.frame(rid, prepared)
        self.assertEqual(self.api.continuous_state(rid)['status'], 'completed')
        self.assertEqual(self.api._request.call_count, 1)

    def test_chat_naming_organizing_review_research_and_both_series_overlap(self):
        from ai_review import DEFAULTS, FIELDS
        api = self.api
        a, b = [api._store.archive(self.png(c), c, self.draft) for c in ('red', 'blue')]
        workspace, other = 'image:'+a, 'image:'+b
        cid1 = api.ai_conversations('relay', workspace)['active']
        cid2 = api.ai_new_chat('relay', workspace)['active']
        cid3 = api.ai_conversations('relay', other)['active']
        sequences = []
        for novel in (False, True):
            rid, steps = self.create(count=2, source=a, image=True, novel=novel)
            self.start(rid, steps)
            sequences.append(rid)
        api.save_ai_review_settings('prompt_inspector_ai_review', dict(DEFAULTS, enabled=True, pid='relay', model='vision'))
        snapshot = dict(fields={key: [] for key in FIELDS}, instruction='review', context={})
        selection = dict(pid='relay', model='vision', chatgpt_profile_id=None, reasoning={}, direct_command='study')
        research = api._ai.research_session(selection, DEFAULT_SEND_FILTER)
        selection['direct_command'] = 'another job'
        schema = dict(name='reverse_direct', schema=dict(properties={'answer': {'type': 'string'}}))

        def chat(wid, cid, text):
            context = dict(frame_context(self.draft, True), story=None)
            return api.ai_ask('relay', text, 'vision', context, {}, [], text, budget_draft=self.draft,
                              conversation_id=cid, workspace_id=wid)

        # Hold both writers at the transport boundary until all unrelated AI
        # requests (including two turns in one chat) have actually completed.
        ready = threading.Barrier(10, timeout=10)
        release = threading.Event()
        def wire(profile, path, payload, emit, **kwargs):
            name = payload['text']['format']['name']
            if name == 'reverse_direct':
                self.assertEqual(payload['input'][0]['content'][0]['text'], 'study')
            ready.wait()
            if name in ('continuous_prompt', 'novel_prompt'):
                self.assertTrue(release.wait(10))
            return self.ai_wire(profile, path, payload, emit, **kwargs)

        turns = [(workspace, cid1, 'first'), (workspace, cid1, 'second'),
                 (workspace, cid2, 'new chat'), (other, cid3, 'other image')]
        with patch.object(api._ai, '_request', side_effect=wire), ThreadPoolExecutor(max_workers=10) as pool:
            writers = [pool.submit(api.continuous_prompt, rid) for rid in sequences]
            chats = [pool.submit(chat, *turn) for turn in turns]
            title = pool.submit(api.ai_name_image, 'relay', a, 'vision', {}, 'title', 'prompt', None, workspace)
            organize = pool.submit(api.ai_organize_image, 'relay', b, 'vision', {}, 'folder', 'prompt', None, other)
            review = pool.submit(api.ai_review_prompt, snapshot, workspace)
            study = pool.submit(research, 'study', {'goal': ''}, schema, [])
            try:
                for result, (wid, cid, text) in zip(chats, turns):
                    reply = result.result(timeout=15)
                    self.assertEqual((reply['workspace_id'], reply['conversation_id'], reply['request_id']), (wid, cid, text))
                self.assertTrue(title.result(timeout=10)['renamed'])
                self.assertTrue(organize.result(timeout=10)['organized'])
                self.assertEqual(review.result(timeout=10)['summary'], '完成')
                self.assertEqual(study.result(timeout=10), {'answer': 'research'})
                for rid, writer in zip(sequences, writers):
                    self.assertFalse(writer.done())
                    self.assertEqual(api.continuous_state(rid)['status'], 'thinking')
            finally:
                release.set()
            prepared = [writer.result(timeout=5) for writer in writers]
        for rid, frame in zip(sequences, prepared):
            self.assertEqual(frame['source_id'], a)
            self.frame(rid, frame)
            self.frame(rid)
            self.assertEqual(api.continuous_state(rid)['status'], 'completed')
        self.assertEqual(len(self.posts), 4)
        self.assertEqual({item['id']: item['turns'] for item in api.ai_conversations('relay', workspace)['items']},
                         {cid1: 2, cid2: 1})
        api.cancel_generation.assert_not_called()

    def test_explicit_stop_only_cancels_its_frame_and_keeps_late_saved_image(self):
        api = self.api
        running, steps = self.create(count=2)
        other, novel_steps = self.create(count=2, novel=True)
        self.start(running, steps)
        self.start(other, novel_steps)
        sent, release = threading.Event(), threading.Event()
        def slow(*args):
            sent.set()
            self.assertTrue(release.wait(10))
            return self.image_wire(*args)
        with patch.object(api, '_request', side_effect=slow), ThreadPoolExecutor(max_workers=2) as pool:
            saving = pool.submit(self.frame, running)
            try:
                self.assertTrue(sent.wait(5))
                prepared = pool.submit(api.continuous_prompt, other).result(timeout=5)
                api.continuous_stop(running)
                api.cancel_generation.assert_called_once_with([running+'-0'])
                self.assertEqual(api.continuous_state(other)['status'], 'prepared')
            finally:
                release.set()
            image = saving.result(timeout=5)
        state = api.continuous_state(running)
        self.assertEqual((state['status'], state['completed'][0]['ids']), ('stopped', [image]))
        self.frame(other, prepared)
        self.frame(other)
        self.assertEqual(api.continuous_state(other)['status'], 'completed')
        self.assertEqual(api.continuous_quote(running)['count'], 1)


class GenerationUIInteractionTests(unittest.TestCase):
    def run_offline(self, check):
        ui = Path(__file__).resolve().parent/'ui'
        source = '\n'.join((ui/name).read_text(encoding='utf-8') for name in
                           ('app.js', 'continuous-generation.js', 'ai-auto-generation.js'))
        script = """
const assert=require('node:assert/strict');
const window={addEventListener(){}},ResizeObserver=class {},IntersectionObserver=class {};
""" + source + """
(async()=>{
  const messages=[];
  toast=message=>messages.push(message);
  renderGenerationJobs=sequenceControls=()=>{};
""" + check + """
  console.log('completed');
})().catch(error=>{console.error(error);process.exitCode=1;});
"""
        for command in (['node', '--check', '-'], ['node', '-']):
            result = subprocess.run(command, input=script, text=True, encoding='utf-8',
                                    capture_output=True, timeout=15)
            self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), 'completed')

    def test_reverse_single_quote_has_one_quantity_and_real_line_breaks(self):
        self.run_offline(r"""
  const prompts=[];
  window.confirm=message=>{prompts.push(message);return false;};
  const quote={total:7,per_image:7,balance:100};
  for(const [action,n,title] of [['任务 1 · 反推并生成 1 张',1,'开始任务 1 · 反推并生成 1 张？'],
                                  ['试生成 V2',1,'开始试生成 V2 1 张？'],['连续生成',3,'开始连续生成 3 张？']]){
    assert.equal(await confirmSequenceQuote(action,n,null,quote,'第一行\n第二行'),false);
    const message=prompts.at(-1);
    assert.equal(message.split('\n')[0],title);
    assert.ok(message.endsWith('\n第一行\n第二行')&&!message.includes('\\n'));
  }
  assert.equal(await confirmSequenceQuote('自动研究',1,null,{...quote,per_round:true},'持续计费'),false);
  assert.match(prompts.at(-1),/^开始持续反推？\n每轮预计 7 点 · 累计费用无上限/);
""")

    def test_default_visual_model_downgrade_and_per_view_opt_out(self):
        self.run_offline(r"""
  const fields={},noop=()=>{};
  const get=id=>fields[id]??={id,options:[],selectedOptions:[],parentElement:{},dataset:{},value:'',
    closest:()=>null,addEventListener(type,fn){this[type]=fn;},setAttribute:noop,classList:{toggle:noop}};
  Object.assign(globalThis,{document:{getElementById:get,querySelectorAll:()=>[],body:{classList:{contains:()=>false}}},
    currentAI:()=>'relay',currentAIModel:()=>'test',aiOptionsReady:()=>true,selectedAIOptions:()=>({}),
    aiOptions:{image_input:null},conciseModeEnabled:false});
  get('leftSidebar').dataset.tab='chat';
  for(const mode of ['continuous','novel']){
    const meta=sequenceMeta(mode);
    const make=workspace=>({workspace,pid:'relay',mode,open:true,busy:false,loading:false,steps:[],results:{completed:[]},
      config:sequenceDefaultConfig(mode)});
    const first=make('image:a'),second=make('image:b');
    bindCountControls(mode);setSequenceActiveView(mode,first);
    get(meta.countId).value='3';get(meta.usePromptId).checked=true;
    const box=get(meta.useImageId);
    for(const image_input of [null,true,false,true]){
      aiOptions.image_input=image_input;syncSequenceAI(first);
      assert.equal(box.checked,image_input!==false);assert.equal(box.disabled,image_input===false);
      assert.equal(get(mode+'ImageHint').hidden,image_input!==false);
      assert.equal(sequenceReadConfig(mode).use_prompt,true);
      assert.equal(!!sequenceReadConfig(mode).image_auto_disabled,image_input===false);
    }
    const cfg=sequenceDefaultConfig(mode),explicit={precise_ref_mode:'off',auto_count:false,...cfg,mode};
    assert.equal(sequenceConfigStamp(cfg),sequenceConfigStamp(explicit));
    assert.equal(cfg.precise_ref_mode,'off');
    assert.notEqual(sequenceConfigStamp(cfg),sequenceConfigStamp({...cfg,precise_ref_mode:'previous'}));
    const toggle=get(mode+'PreciseToggle'),choice=get(mode+'PreciseRef');
    choice.value='previous';toggle.checked=true;get(meta.panelId).input({target:toggle});
    assert.equal(choice.hidden,false);assert.equal(sequenceReadConfig(mode).precise_ref_mode,'previous');
    choice.value='initial';get(meta.panelId).input({target:choice});
    assert.equal(sequenceReadConfig(mode).precise_ref_mode,'initial');
    toggle.checked=false;get(meta.panelId).input({target:toggle});
    assert.equal(choice.hidden,true);assert.equal(sequenceReadConfig(mode).precise_ref_mode,'off');
    box.checked=false;get(meta.panelId).input({target:box});
    setSequenceActiveView(mode,second);syncSequenceAI(second);assert.equal(box.checked,true);
    setSequenceActiveView(mode,first);
    for(const image_input of [false,true,null]){
      aiOptions.image_input=image_input;syncSequenceAI(first);assert.equal(box.checked,false);
    }
    const saved={workspace_id:'image:b',pid:'relay',steps:[],completed:[],config:{...sequenceDefaultConfig(mode),use_image:false}};
    api={continuous_last:async()=>saved};second.open=false;setSequenceActiveView(mode,second);
    await loadSequenceView(second);second.open=true;syncSequenceAI(second);
    assert.equal(box.checked,false);assert.equal(saved.config.use_image,false);
    const third=make('image:c');third.open=false;setSequenceActiveView(mode,third);
    api.continuous_last=async()=>({...saved,workspace_id:'image:c',config:{...saved.config,image_auto_disabled:true}});
    await loadSequenceView(third);third.open=true;syncSequenceAI(third);
    assert.equal(box.checked,true);assert.equal(third.results.config.use_image,false);
  }
""")

    def test_resume_quote_cancel_edit_and_complete_without_replanning_both_modes(self):
        self.run_offline(r"""
  const fields={},noop=()=>{},get=id=>fields[id]??={id,hidden:false,classList:{toggle:noop},setAttribute:noop};
  Object.assign(globalThis,{document:{getElementById:get},chatEditorRevision:0,
    captureWorkspaceSendFilter:()=>({sourceLocalFilter:null}),chatEditorStamp:()=>'stable',
    planChatReplacement:(p,d)=>({draft:d}),newPromptCoreId:()=>'fixture',inheritWorkspaceSendFilter:noop,
    queueGeneratedCharacterSort:noop,refreshConciseAuditTerms:noop,refreshReversePromptResults:async()=>{}});
  renderContinuousViewerBar=setAccount=scheduleCost=watchGenerationStatus=noop;queueGalleryRefresh=async()=>{};
  for(const mode of ['continuous','novel']){
    const answers=[],sends=[],starts=[],stops=[],steps=Array.from({length:7},(_,i)=>'镜'+(i+1));
    const config={...sequenceDefaultConfig(mode),opening:'a',ending:'b',novel_text:'story',count:7,precise_ref_mode:'previous'};
    const saved={id:mode,config,model:'pinned',pid:'relay',workspace_id:'draft',initial_source_id:null,steps,
      status:'error',completed:steps.slice(0,5).map((instruction,i)=>({frame:i+1,instruction,ids:['i'+(i+1)]}))};
    const view={mode,workspace:'draft',pid:'relay',busy:false,open:false,loading:false,config,steps:[],results:{completed:[]}};
    setSequenceActiveView(mode,view);
    let state=clone(saved),accept=false;
    window.confirm=msg=>{answers.push(msg);return accept;};
    api={continuous_last:async()=>clone(saved),continuous_quote:async id=>{
        assert.equal(id,mode);++chatEditorRevision;++draftDirtyRevision;
        return {count:2,per_image:5,max_cost:5,base_per_image:0,precise_frames:2,reason:'精确参考 2 次 × 5 点',
          total:10,affordable:true,balance:20,account:{}};},
      continuous_resume:async(id,edited,max)=>{
        starts.push([id,clone(edited),max]);state.steps=edited;state.status='ready';return clone(state);},
      continuous_prompt:async()=>({index:state.completed.length,source_id:state.completed.at(-1).ids[0],
        status:'prepared',draft:{advanced_prompts_enabled:true},filter:{},max_cost:5}),
      continuous_generate:async(id,frame,request)=>{
        const n=state.completed.length+1;sends.push(n);
        state.completed.push({frame:n,instruction:state.steps[n-1],ids:['i'+n]});
        if(n===7)state.status='completed';return {status:'generated',ids:['i'+n]};},
      continuous_stop:async id=>stops.push(id),continuous_state:async()=>clone(state),account:async()=>({})};
    await loadSequenceView(view);sequenceActions(view);
    const button=get(mode+'Resume');
    assert.ok(!button.hidden&&!button.disabled&&!get(sequenceMeta(mode).rerunId).hidden);
    assert.match(button.textContent,/继续剩余 2 张.*第 6 张/);
    view.steps[0]='只供重跑';view.steps[5]='第六镜新动作';
    await startSequenceGeneration(mode,{resume:true});
    assert.deepEqual(starts,[]);assert.deepEqual(sends,[]);assert.deepEqual(stops,[]);
    assert.equal(view.steps[5],'第六镜新动作');
    assert.match(answers[0],/第 6 张继续剩余 2 张/);assert.match(answers[0],/预计 10 点/);
    assert.match(answers[0],/精确参考 2 次 × 5 点/);assert.match(answers[0],/pinned/);
    assert.match(answers[0],/看图开启/);
    accept=true;
    await Promise.all([startSequenceGeneration(mode,{resume:true}),startSequenceGeneration(mode,{resume:true})]);
    assert.deepEqual(starts,[[mode,[...steps.slice(0,5),'第六镜新动作','镜7'],5]]);
    assert.deepEqual(sends,[6,7]);assert.deepEqual(stops,[]);
    assert.equal(view.run.status,'completed');assert.deepEqual(view.run.completed.slice(0,5),saved.completed);
    sequenceActions(view);assert.ok(button.hidden);assert.ok(!get(sequenceMeta(mode).rerunId).hidden);
    for(const status of ['completed','planned','thinking','generating','ready','prepared']){
      assert.equal(sequenceCanResume({...saved,status}),false);
    }
    assert.equal(sequenceCanResume({...saved,completed:[]}),false);
  }
""")

    def test_ordinary_queue_cancel_cannot_stop_sequences(self):
        self.run_offline("""
  const calls=[],normal={pending:new Set(['normal'])},frame={continuous:true,pending:new Set(['sequence'])};
  generationJobs.set(1,normal);generationJobs.set(2,frame);
  const view={busy:true,mode:'novel',run:{id:'novel',task:frame}};
  continuousViews.set('novel',view);
  api={continuous_stop:async id=>calls.push(id),cancel_generation:async ids=>calls.push(ids)};
  await stopGenerationJobs(false);
  assert.deepEqual(calls,[['normal']]);assert.ok(normal.cancelled&&!frame.cancelled&&!view.stopRequested);
""")

    def test_late_stop_does_not_erase_the_last_saved_frame_or_rebind_another_run(self):
        self.run_offline("""
  sequenceStatus=()=>{};
  let release;
  api={continuous_stop:()=>new Promise(resolve=>{release=resolve;})};
  const run={id:'original',status:'ready',steps:['first','second','third'],completed:[{frame:1}]};
  const view={mode:'continuous',run,busy:true,pid:'relay',workspace:'image:a'};
  const waiting=stopContinuousGeneration(view);
  run.completed.push({frame:2});run.status='stopped';
  release({id:run.id,status:'generating',completed:[{frame:1}]});await waiting;
  assert.ok(sequenceCanResume(run));assert.equal(run.completed.length,2);
  const target={busy:true,run:{id:'another'}};
  continuousViews.set(JSON.stringify(['image:b','relay','continuous']),target);
  assert.throws(()=>resolveSequenceDestination('continuous',{workspace_id:'image:b',pid:'relay'},{},view),/其他任务/);
  assert.equal(target.run.id,'another');
""")

    def test_follow_preference_does_not_invalidate_either_plan(self):
        self.run_offline("""
  const fields={};
  Object.assign(globalThis,{aiWorkspaceRevision:1,chatEditorRevision:2,
    currentAIWorkspace:()=>'draft',currentAI:()=>'offline',currentAIModel:()=>'model',
    document:{querySelectorAll:()=>[],getElementById:id=>fields[id]??={
      id,dataset:{},closest:()=>null,addEventListener(type,fn){this[type]=fn;}
    }}});
  for(const mode of ['continuous','novel']){
    const meta=sequenceMeta(mode),view={mode,follow:true,run:{id:mode},steps:['first']};
    setSequenceActiveView(mode,view);bindCountControls(mode);
    const valid=sequenceBinding(view),target=$(meta.followId),panel=$(meta.panelId);
    for(const checked of [false,true]){
      target.checked=checked;panel.input({target});
      assert.equal(view.follow,checked);assert.equal(view.editRevision,0);assert.ok(valid());
    }
    panel.input({target:{dataset:{continuousStep:'0'},value:'changed',closest:()=>null}});
    assert.equal(view.steps[0],'changed');assert.equal(view.editRevision,1);assert.ok(!valid());
  }
""")

    def test_planning_continues_across_image_model_and_tab_switches(self):
        self.run_offline("""
  const noop=()=>{},fields={};
  const node=id=>fields[id]??={
    id,value:'',checked:false,hidden:false,disabled:false,dataset:{},options:[{}],selectedOptions:[{}],
    children:[],textContent:'',title:'',attributes:{},
    classList:{add:noop,remove:noop,toggle:noop,contains:()=>false},
    setAttribute(k,v){this.attributes[k]=v;},getAttribute(k){return this.attributes[k]||'';},
    closest:()=>null,focus:noop,scrollIntoView:noop,replaceChildren(...a){this.children=a;},append(...a){this.children.push(...a);},
    querySelectorAll:()=>[],addEventListener(type,fn){this[type]=fn;}
  };
  let workspace='image:A',pid='api-1',model='model-1';
  const stops=[];
  aiWorkspaceReady=true;conciseModeEnabled=false;workflowActive=false;switchingImage=false;
  draftImageId='A';archiveFolder='folder';sendFilter={};aiWorkspaceRevision=1;gallerySelectionRevision=1;
  draftDirtyRevision=1;chatEditorRevision=1;selected={id:'A',continuous_series:null};images=[];
  aiOptionsReady=()=>false;aiOptions={invalid:false};
  Object.assign(globalThis,{
    document:{body:{classList:{contains:()=>false}},querySelectorAll:()=>[],getElementById:node},
    leftSidebar:undefined,clone:v=>JSON.parse(JSON.stringify(v)),
    aiSkillSelection:()=>[],aiRequestSelection:()=>({pid,model,reasoning:{},workspace_id:workspace}),
    editorAIWorkspace:()=>workspace,currentAIWorkspace:()=>workspace,currentAI:()=>pid,currentAIModel:()=>model,
    currentCoreReviewDraft:()=>({seed:1,count:1}),advancedPromptsActive:()=>true,
    mergeWorkspaceSendFilter:v=>v,workspaceSendFilter:()=>({}),
    aiOptionLabel:(_,v)=>v,rememberAIWorkspaceSelection:async()=>{},refreshGalleryTaskOrder:noop,refreshV2WorkspaceTabs:noop,
    renderOutboundDetails:noop,syncGalleryActiveSelection:noop
  });
  node('leftSidebar').dataset={tab:'chat'};
  node('apiRefreshModels').disabled=false;
  const originView={
    mode:'continuous',workspace:'image:A',pid:'api-1',open:true,follow:true,loaded:Promise.resolve(),loading:false,
    busy:false,editRevision:0,config:{opening:'起',ending:'终',nodes:'',count:2,use_image:false,use_prompt:true},
    steps:['旧1','旧2'],results:{completed:[]},message:'',error:false
  };
  continuousViews.set(JSON.stringify(['image:A','api-1','continuous']),originView);
  setSequenceActiveView('continuous',originView);
  sequenceDisplayKeys.continuous=JSON.stringify(['image:A','api-1','continuous']);
  let releaseCreate,releasePlan;
  api={
    continuous_create:async()=>new Promise(r=>{releaseCreate=r;}),
    continuous_plan:async()=>new Promise(r=>{releasePlan=r;}),
    continuous_stop:async id=>{stops.push(id);return {id,status:'stopped'};}
  };
  const running=prepareSequence(originView,{opening:'新起',ending:'新终',nodes:'',count:2,use_image:false,use_prompt:true});
  // Switch workspace, provider, model, workflow flag, image and prompt revisions mid-create.
  workspace='image:B';pid='api-2';model='model-2';draftImageId='B';selected={id:'B'};
  workflowActive=true;switchingImage=true;
  ++aiWorkspaceRevision;++gallerySelectionRevision;++draftDirtyRevision;++chatEditorRevision;
  const otherView={mode:'continuous',workspace:'image:B',pid:'api-2',open:false,follow:true,loaded:Promise.resolve(),loading:false,
    busy:false,editRevision:0,config:{opening:'',ending:'',nodes:'',count:5},steps:[],results:{completed:[]},message:'',error:false};
  setSequenceActiveView('continuous',otherView);
  releaseCreate({id:'run-1',initial_source_id:'A',workspace_id:'image:A',pid:'api-1',model:'model-1'});
  await new Promise(r=>setImmediate(r));
  assert.equal(stops.length,0);
  // Switch even more while continuous_plan is awaiting.
  workspace='draft';draftImageId=null;workflowActive=false;switchingImage=false;
  releasePlan({id:'run-1',status:'planned',model:'model-1',initial_source_id:'A',workspace_id:'image:A',pid:'api-1',
    config:{opening:'新起',ending:'新终',nodes:'',count:2,use_image:false,use_prompt:true},steps:['新1','新2']});
  const ok=await running;
  assert.equal(ok,true);
  assert.equal(stops.length,0);
  assert.deepEqual(originView.steps,['新1','新2']);
  assert.equal(originView.run.status,'planned');
  assert.equal(originView.busy,false);
  assert.deepEqual(otherView.steps,[]);
  assert.match(messages.at(-1),/已规划 2 张 · model-1/);

  // Explicit user stop still stops cleanly even after continuous_plan completes.
  const originBeforeStop=originView.steps.slice();
  let releasePlan2;
  api.continuous_create=async()=>({id:'run-2',initial_source_id:'A',workspace_id:'image:A',pid:'api-1',model:'model-1'});
  api.continuous_plan=async()=>new Promise(r=>{releasePlan2=r;});
  workspace='image:A';pid='api-1';model='model-1';draftImageId='A';
  setSequenceActiveView('continuous',originView);
  const stoppedRun=prepareSequence(originView,{opening:'新起',ending:'新终',nodes:'',count:2,use_image:false,use_prompt:true});
  await new Promise(r=>setImmediate(r));
  await stopContinuousGeneration(originView);
  releasePlan2({id:'run-2',status:'planned',model:'model-1',initial_source_id:'A',workspace_id:'image:A',pid:'api-1',steps:['不应写入1','不应写入2']});
  assert.equal(await stoppedRun,false);
  assert.deepEqual(stops,['run-2','run-2']);
  assert.deepEqual(originView.steps,originBeforeStop);
  assert.equal(originView.message,'已停止，原分镜已保留');
""")

    def test_cancel_captures_all_workspaces_before_any_stop_finishes(self):
        self.run_offline("""
  const calls=[],first={pending:new Set(['r1'])},second={pending:new Set(['r2'])};
  const later={pending:new Set(['new'])},slow={busy:true,mode:'novel',run:{id:'slow'}};
  generationJobs.set(1,first);generationJobs.set(2,second);
  continuousViews.set('a',{busy:true,mode:'continuous',pendingRun:{id:'bad'},run:{id:'old'}});
  continuousViews.set('b',slow);
  continuousViews.set('idle',{busy:false,run:{id:'idle'}});
  let finish;
  api={continuous_stop:async id=>{
    calls.push(id);if(id==='bad')throw Error('stop refused');
    return new Promise(resolve=>finish=resolve);
  },cancel_generation:async ids=>{calls.push(ids);throw Error('cancel refused');}};
  const pending=stopGenerationJobs();
  assert.ok(first.cancelled&&second.cancelled);
  first.pending.add('r3');generationJobs.set(3,later);slow.run={id:'replacement'};
  finish({id:'slow',status:'stopped'});await pending;
  assert.deepEqual(calls,['bad','slow',['r1','r2']]);
  assert.ok(!later.cancelled);assert.deepEqual(slow.run,{id:'replacement'});
  assert.match(messages.at(-1),/stop refused.*cancel refused/);
""")

    def test_post_save_balance_failure_completes_auto_generation_without_retry(self):
        self.run_offline("""
  const states=[],noop=()=>{};
  let sent=0;
  setAccount=scheduleCost=watchGenerationStatus=noop;
  queueGalleryRefresh=async()=>{};
  Object.assign(globalThis,{newPromptCoreId:()=>String(++sent),preciseReferences:()=>[],
    captureGeneratedCharacterSort:async()=>null,mergeWorkspaceSendFilter:()=>({}),
    inheritWorkspaceSendFilter:noop,queueGeneratedCharacterSort:noop,refreshConciseAuditTerms:noop,
    refreshReversePromptResults:async()=>{},updateAIRequest:noop});
  api={quote_cost:async()=>({affordable:true,per_image:0}),
    generate:async()=>({status:'generated',ids:['fixture']}),
    account:async()=>{throw Error('offline balance');},
    ai_generation_status:async(pid,id,state,message,task,count)=>states.push([state,message,count])};
  aiAutoGenerateEnabled=true;
  const request={id:'a',applied:true,owned:true,dispatched:true,operation:'prompt',target:{kind:'draft'},
    autoGenerationReceipt:{enabled:true,sourceLocalFilter:null,snapshot:{draft:{seed:12,count:2}}}};
  await maybeAutoGenerateAI(request);await maybeAutoGenerateAI(request);
  await new Promise(resolve=>setImmediate(resolve));await request.autoGenerationStatusSave;
  assert.equal(sent,2);assert.equal(failedGenerationJobs.size,0);assert.ok(!request.autoGenerationError);
  assert.deepEqual(states.map(s=>s[0]),['submitted','running','completed']);
  assert.deepEqual(states.at(-1),['completed','已保存 2 张，余额刷新失败：offline balance',2]);
  assert.match(messages.at(-1),/已保存 2 张，余额刷新失败/);
  const task={id:99,job:{},count:2,frames:[{seed:1},{seed:2}],started:0,completed:0,
    filter:{},sourceLocalFilter:null,pending:new Set(),states:{},failed:[]};
  api.generate=async frame=>{
    if(frame.seed===2)throw Error('real frame error');
    return {status:'generated',ids:['ok']};
  };
  await assert.rejects(runGenerationTask(task,false),/已保存 1 张.*real frame error/);
  assert.deepEqual(failedGenerationJobs.get(99).frames,[{seed:2}]);
""")


if __name__ == '__main__':
    unittest.main()

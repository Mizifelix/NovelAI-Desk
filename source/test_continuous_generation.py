"""Offline tests for continuous generation custom counts (up to 50) and novel-to-images mode."""
import copy
import json
from pathlib import Path
import subprocess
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

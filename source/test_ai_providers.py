"""Offline relay catalogs, automatic protocols, declared options and UI contracts."""
import copy
from concurrent.futures import ThreadPoolExecutor
from email.message import Message
import io
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
from test_storage_support import TemporaryLibrary
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, call, patch
import urllib.error

from ai_model_options import DEFAULT, external_capabilities, resolve_auto_profile
from ai_providers import (AIProviders, PRESETS, is_heju_auto, model_request_profile, validate_url,
                          _build_incomplete_retry_candidates, _retry_output_limit)
from ai_runtime import AIReplyError, RequestTrace, read_chat_stream, read_claude_stream
from assistant_settings import INSTRUCTIONS_KEY, MESSAGE_INPUT_NOTICE, PURE_CHAT_INSTRUCTIONS
from chatgpt_client import ChatGPTClient, decode_reply_json, read_completed_response, response_schema
from send_filter_settings import DEFAULT_SEND_FILTER
from test_app import OfflinePromptTests

SOURCE = Path(__file__).resolve().parent
PROFILE = dict(id='relay', provider='responses', name='Relay',
               base_url='https://relay.example.com/v1', key='offline-key', model='opaque', workspace='')
CLAUDE = {'thinking': {'types': {'adaptive': {'supported': True}, 'disabled': {'supported': True}}},
          'effort': {'low': {'supported': True}, 'high': {'supported': True}}}
OPENAI = {'supported_reasoning_levels': [{'effort': 'low'}, {'effort': 'high'}],
          'supported_reasoning_modes': ['standard', 'pro'], 'service_tiers': [{'id': 'priority'}]}

PURE_CONTEXT = dict(positive='morning sky, hidden1', negative='rain, hidden2',
                    core=dict(positive='fixed', negative='', positive_locked=True, negative_locked=False),
                    characters=[dict(id=1, name='岚', positive='red coat, hidden3', negative='hat, hidden4')],
                    readonly=dict(style=dict(positive='readonly style', negative=''),
                                  characters=[dict(positive='', negative='')], basis=None),
                    story=None, character_limit=6, reference_image=dict(type='prompt_reverse', action='refine'))
PURE_FILTER = dict(DEFAULT_SEND_FILTER, enabled=True, scene_positive='hidden1', scene_negative='hidden2',
                   character_positive='hidden3', character_negative='hidden4')
PURE_CARD = dict(kind='reference', name='图片资料', id='card', size=42, preview='', turn_only=True, mode='info',
                 reference=dict(purpose='image_info', positive='card stars, hidden1', negative='rain', characters=[]))
PURE_ANSWER = dict(status='ok', reply='已改成夜景。', base_positive='moonlight', base_negative='sun',
                   core=dict(positive='must stay locked', negative=None),
                   characters=[dict(id=1, name='岚', positive='blue coat', negative='hat',
                                    core=dict(positive=None, negative=None))])


def event_stream(*events):
    stream = io.BytesIO(''.join('data: ' + json.dumps(event) + '\n\n' for event in events).encode())
    stream.headers = Message()
    stream.headers['Content-Type'] = 'text/event-stream'
    return stream


def conversation_stream(text):
    return event_stream({'type': 'response.output_text.delta', 'output_index': 0, 'content_index': 0, 'delta': text[:2]},
                        {'type': 'response.output_text.delta', 'output_index': 0, 'content_index': 0, 'delta': text[2:]},
                        {'type': 'response.completed', 'response': {'status': 'completed'}})


def reply_stream(protocol, text, finish):
    if protocol == 'claude':
        return event_stream({'type': 'content_block_delta', 'delta': {'type': 'text_delta', 'text': text}},
                            {'type': 'message_delta', 'delta': {'stop_reason': finish}},
                            {'type': 'message_stop'})
    if protocol == 'responses':
        return event_stream({'type': 'response.incomplete', 'response': {
            'status': 'incomplete', 'incomplete_details': {'reason': finish},
            'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': text}]}]}})
    return event_stream({'choices': [{'delta': {'content': text}, 'finish_reason': finish}]})


class OfflineTests(OfflinePromptTests):
    def setUp(self):
        for name in ('socket.socket.connect', 'socket.socket.connect_ex', 'socket.create_connection',
                     'socket.getaddrinfo', 'socket.socket.sendto'):
            guard = patch(name, side_effect=AssertionError('offline tests must not use network'))
            guard.start()
            self.addCleanup(guard.stop)
        temp = TemporaryLibrary(prefix='ai_providers_test_')
        self.addCleanup(temp.cleanup)
        state = {}
        store = SimpleNamespace(root=Path(temp.name), lock=threading.RLock(),
                                get=lambda key, default=None: state.get(key, default),
                                put=lambda key, value: state.__setitem__(key, value))
        self.api = AIProviders(store, lambda value, *args: value, None)
        self.profile = dict(PROFILE)
        self.api.config['profiles'] = [self.profile]

    def catalog(self, response):
        with patch.object(self.api, '_request', return_value=response) as request:
            result = self.api.list_models('relay')
        self.assertEqual(request.call_args.args[1], '/models')
        self.assertEqual(result, self.api.models['relay'])
        return result

    def assert_pure_request(self, instructions, question, card):
        from assistant_settings import DEFAULT_INSTRUCTIONS, REPLACE_CLEAN_INSTRUCTIONS, VIEWPOINT_PROTOCOL_INSTRUCTIONS
        self.assertEqual(instructions, PURE_CHAT_INSTRUCTIONS)
        self.assertIn('无法读取工作区', instructions)
        self.assertIn('禁止尝试读取工作区、文件或调用任何工具', instructions)
        for field in ('reply', 'base_positive', 'base_negative', 'characters'):
            self.assertIn(field, instructions)
        for rule in (DEFAULT_INSTRUCTIONS, REPLACE_CLEAN_INSTRUCTIONS, VIEWPOINT_PROTOCOL_INSTRUCTIONS,
                     'CUSTOM-SYSTEM', 'CUSTOM-SKILL', '直接观察第一张示例图'):
            self.assertNotIn(rule, instructions + question + card)
        for text in ('morning sky', 'rain', 'red coat', 'hat', 'readonly style', 'positive_locked'):
            self.assertIn(text, question)
        self.assertIn('card stars', card)
        self.assertNotIn('hidden', question + card)

    def assert_pure_result(self, result):
        self.assertEqual(result['mode'], 'pure_chat')
        self.assertNotIn('text', result)
        prompts = result['prompts']
        self.assertEqual(prompts['reply'], PURE_ANSWER['reply'])
        self.assertEqual((prompts['positive'], prompts['negative']), ('moonlight', 'sun'))
        self.assertIsNone(prompts['core']['positive'])
        self.assertEqual(prompts['characters'][0]['positive'], 'blue coat')
        self.assertEqual(prompts['characters'][0]['negative'], 'hat')
        self.assertEqual([m['mode'] for m in result['history'][-2:]], ['pure_chat'] * 2)
        self.assertIs(result['history'][-1]['structured'], True)
        self.assertEqual(json.loads(result['history'][-1]['content']), prompts)
        self.assertIn('validating', [step['status'] for step in result['history'][-1]['activity']['timeline']])

    def agy_mocks(self):
        self.enterContext(patch('ai_providers._agy_catalog', None))
        self.enterContext(patch('ai_providers._agy_exe', return_value=Path('offline/agy.exe')))
        rows = ('other\tOther\nclaude-opus-5-5-high\tClaude Opus (High)\n'
                'gemini-pro-orchestrator-neon\tOrchestrator (Neon)\n'
                'gemini-4-hydrogen-max\tGemini 4 Hydrogen (Max)\n'
                'gemini-4-carbon-high\tGemini 4 Carbon (High)\n'
                'gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)\n'
                'gemini-4-neon-high\tGemini 4 Neon (High)\n'
                'gemini-4-neon-medium\tGemini 4 Neon (Medium)\n'
                'gemini-4-neon-low\tGemini 4 Neon (Low)\n')
        run = self.enterContext(patch('ai_providers.subprocess.run', return_value=subprocess.CompletedProcess([], 0, rows, '')))
        launch = self.enterContext(patch('ai_providers.subprocess.Popen', side_effect=AssertionError('unexpected AI request')))
        return run, launch

    @staticmethod
    def agy_process(result, stderr=b'', code=0):
        events = [dict(event='step_update', step_update=dict(step_type='agent_response', text_delta='片段')),
                  dict(event='result', result=result)]
        proc = Mock(stdout=io.BytesIO(b''.join(json.dumps(e).encode() + b'\n' for e in events)), stderr=io.BytesIO(stderr))
        proc.wait.return_value = code
        return proc

    def test_local_agy_catalog_login_cache_and_slugs(self):
        from ai_providers import _agy_models_catalog, _agy_model_slug
        run, launch = self.agy_mocks()
        rows = self.api.list_models('local_agy')
        self.assertEqual(run.call_args.args[0], [str(Path('offline/agy.exe')), 'models'])
        self.assertEqual([r['id'] for r in rows], ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-hydrogen',
                         'gemini-pro-orchestrator-neon', 'claude-opus-5-5', 'other'])
        self.assertTrue(all(r['image_input'] for r in rows))
        self.assertTrue(self.api.image_input_support('local_agy', 'gemini-4-neon'))
        self.assertEqual(rows[0]['name'], 'Gemini 4 Neon')
        self.assertEqual(rows[0]['efforts'], ['default', 'low', 'medium', 'high', 'xhigh'])
        self.assertEqual(rows[3]['efforts'], ['default'])
        self.assertEqual([_agy_model_slug(r['id'], DEFAULT) for r in rows],
                         ['gemini-4-neon-medium', 'gemini-4-carbon-high', 'gemini-4-hydrogen-max',
                          'gemini-pro-orchestrator-neon', 'claude-opus-5-5-high', 'other'])
        self.assertEqual(_agy_model_slug(rows[0]['id'], dict(DEFAULT, effort='xhigh')), 'gemini-4-neon-xhigh')
        with self.assertRaisesRegex(ValueError, '档位'):
            _agy_model_slug(rows[3]['id'], dict(DEFAULT, effort='high'))
        self.assertEqual(run.call_count, 1)
        run.return_value.stdout = 'new-high\tNew (High)\n'
        self.assertEqual(_agy_models_catalog(force=True)[0]['id'], 'new')
        with self.assertRaisesRegex(ValueError, '刷新'):
            self.api.model_options('local_agy', 'gemini-4-neon')
        run.return_value.stdout = ''
        with self.assertRaisesRegex(ValueError, 'agy login'):
            _agy_models_catalog(force=True)
        run.return_value = subprocess.CompletedProcess([], 1, '', 'not logged in')
        report = self.api.ai_test_profile({'id': 'local_agy'})
        self.assertFalse(report['ok'])
        self.assertIn('agy login', report['message'])
        self.assertEqual(run.call_args.args[0][1:], ['login', '--status'])
        launch.assert_not_called()

    def test_local_agy_helium_order_and_single_refresh_on_miss(self):
        from ai_providers import _agy_model, _agy_models_catalog
        run, _ = self.agy_mocks()
        initial = _agy_models_catalog()
        self.assertNotIn('gemini-helium', [m['id'] for m in initial])
        run.return_value.stdout += ''.join(f'gemini-helium-{level}\tGemini Helium ({level})\n'
                                           for level in ('high', 'low', 'xhigh', 'medium'))
        self.assertEqual(_agy_model('gemini-helium')['efforts'], ['default', 'low', 'medium', 'high', 'xhigh'])
        self.assertEqual([m['id'] for m in _agy_models_catalog()][:4],
                         ['gemini-4-neon', 'gemini-4-carbon', 'gemini-helium', 'gemini-4-hydrogen'])
        with self.assertRaisesRegex(ValueError, '本机 Antigravity 未列出此模型，请刷新并重新选择'):
            _agy_model('retired')
        self.assertEqual(run.call_count, 2, '刚强制刷新的目录不重复调用 CLI')
        with patch('ai_providers._agy_catalog_fresh_until', 0), self.assertRaisesRegex(ValueError, '刷新'):
            _agy_model('retired')
        self.assertEqual(run.call_count, 3)

    def test_local_agy_query_progress_retry_and_login(self):
        from ai_providers import _agy_query
        run, _ = self.agy_mocks()
        progress = 'Fetching available models...\r\n'
        failure = subprocess.CompletedProcess([], 1, '', progress + 'socket: ECONNREFUSED\n')
        run.side_effect = [failure, run.return_value]
        self.assertIn('gemini-4-neon', _agy_query('models'))
        self.assertEqual([c.args[0][1:] for c in run.call_args_list], [['models'], ['models', '--no-server']])
        self.assertEqual([c.kwargs['timeout'] for c in run.call_args_list], [25, 25])
        run.reset_mock()
        run.side_effect = [failure, failure]
        with self.assertRaisesRegex(ValueError, 'ECONNREFUSED') as raised:
            _agy_query('models')
        self.assertNotIn('Fetching', str(raised.exception))
        self.assertEqual(run.call_count, 2)
        run.reset_mock()
        run.side_effect = [subprocess.CompletedProcess([], 1, 'server: unauthenticated', progress)]
        with self.assertRaisesRegex(ValueError, 'unauthenticated.*agy login'):
            _agy_query('login', '--status')
        run.assert_called_once()

    def test_local_agy_profile_login_usage_optional(self):
        run, launch = self.agy_mocks()
        login = subprocess.CompletedProcess([], 0, 'Logged in as local@example.com\n', '')
        for usage in (subprocess.CompletedProcess([], 0, 'Gemini: 72% remaining\n', ''),
                      subprocess.CompletedProcess([], 1, '', 'unknown command'),
                      subprocess.TimeoutExpired('agy usage', 3)):
            run.reset_mock()
            run.side_effect = [login, run.return_value, usage]
            report = self.api.ai_test_profile({'id': 'local_agy'})
            self.assertTrue(report['ok'])
            self.assertIn('登录状态：Logged in as local@example.com', report['message'])
            self.assertEqual('额度概览：Gemini: 72% remaining' in report['message'],
                             getattr(usage, 'returncode', None) == 0)
            self.assertEqual([c.args[0][1:] for c in run.call_args_list],
                             [['login', '--status'], ['models'], ['usage']])
        launch.assert_not_called()

    def test_local_agy_stream_prompt_pure_chat_and_permissions(self):
        import base64
        from test_app import fixture
        from ai_providers import _pending_agy
        _, launch = self.agy_mocks()
        image = fixture(False)[0]
        photo = dict(kind='image', id='pic', mime='image/png', data=base64.b64encode(image).decode(),
                     size=len(image), preview='', name='original.png')
        reply = dict(status='ok', message='', positive='teal sky', negative='rain', characters=[],
                     core=dict(positive=None, negative=None))
        context = dict(positive='sky', negative='', characters=[], readonly={}, story=None, character_limit=6)
        folders = []
        for pure in (False, True):
            question = '改夜景。' if pure else '云' * 36000
            result = dict(status='SUCCESS', structured_output=PURE_ANSWER if pure else reply, response='not JSON')
            proc = self.agy_process(result)

            def start(args, *, cwd, **kwargs):
                folders.append(cwd)
                self.assertTrue(cwd.name.startswith('nai-agy-'))
                self.assertTrue(_pending_agy)
                self.assertNotIn(question, str(args))
                self.assertIn('--disable-slash-commands', args)
                for flag, value in [('--input-format', 'stream-json'), ('--output-format', 'stream-json'),
                                    ('--model', 'gemini-4-neon-xhigh'), ('--print-timeout', '0s')]:
                    self.assertEqual(args[args.index(flag)+1], value)
                self.assertEqual(kwargs['stdin'], subprocess.PIPE)
                self.assertNotIn('GOOGLE_API_KEY', kwargs['env'])
                schema = json.loads((cwd / args[args.index('--json-schema')+1]).read_text(encoding='utf-8'))
                self.assertEqual(schema, response_schema(pure_chat=pure)['schema'])
                settings = json.loads((cwd / args[args.index('--settings')+1]).read_text(encoding='utf-8'))
                self.assertEqual(settings['toolPermission'], 'request-review')
                self.assertEqual(settings['agentMode'], '')
                self.assertIs(settings['allowNonWorkspaceAccess'], False)
                permissions = settings['permissions']
                self.assertTrue({'command(*)', 'write_file(*)', 'edit_file(*)', 'read_url(*)', 'execute_url(*)',
                                 'download_url(*)', 'mcp(*)', 'invoke_subagent(*)', 'run_workflow(*)',
                                 'run_command(*)', 'search_web(*)', 'browser(*)'} <= set(permissions['deny']))
                if pure:
                    self.assertEqual(args[args.index('--add-dir')+1], str(cwd))
                    self.assertNotIn('read_file(*)', permissions['deny'])
                    expected = {f'read_file({cwd})', f'read_file({cwd.as_posix()})'}
                    for name in ('image-0.png', 'image-1.png'):
                        path = cwd / name
                        self.assertEqual(path.read_bytes(), image)
                        expected.update((f'read_file({name})', f'read_file({path})', f'read_file({path.as_posix()})'))
                    self.assertCountEqual(permissions['allow'], expected)
                else:
                    self.assertNotIn('--add-dir', args)
                    self.assertFalse(list(cwd.glob('*.png')))
                    self.assertFalse(permissions.get('allow'))
                    self.assertIn('read_file(*)', permissions['deny'])
                return proc

            launch.side_effect = start
            answer = self.api.ask('local_agy', question, 'gemini-4-neon', PURE_CONTEXT if pure else context,
                                  dict(DEFAULT, effort='xhigh'), [PURE_CARD, photo, dict(photo, id='pic2')] if pure else [], str(pure),
                                  PURE_FILTER if pure else DEFAULT_SEND_FILTER, pure_chat=pure)
            raw, = proc.stdin.write.call_args.args
            self.assertEqual(raw.count(b'\n'), 1)
            self.assertTrue(raw.endswith(b'\n'))
            proc.stdin.close.assert_called_once()
            packet = json.loads(raw)
            self.assertEqual(packet['event'], 'user')
            content = packet['message']['content']
            self.assertIn(question, content)
            if pure:
                self.assert_pure_result(answer)
                for term in ('read_file', '附图 1：image-0.png', '附图 2：image-1.png',
                             str(folders[-1] / 'image-0.png'), str(folders[-1] / 'image-1.png'), 'base_positive', 'card stars'):
                    self.assertIn(term, content)
                self.assertNotIn(MESSAGE_INPUT_NOTICE, content)
                self.assertNotIn('hidden1', content)
            else:
                self.assertTrue(content.startswith(MESSAGE_INPUT_NOTICE))
                self.assertEqual(answer['prompts']['positive'], 'teal sky')
            self.assertFalse(folders[-1].exists())
            self.assertFalse(_pending_agy)

    def test_prompt_cli_forwards_wrapped_partial_json_to_shared_parser(self):
        from ai_providers import _research_codex, _run_agy
        from chatgpt_client import parse_prompt_reply
        raw = '```json\n{"data":{"prompt":"sky","characters":[{"id":5,"positive":"wave"}]}}\n```'
        args = ('offline', '编辑', dict(content='换角', attachments=[]), response_schema(), DEFAULT)
        with (patch('ai_providers.subprocess.run', return_value=SimpleNamespace(returncode=0)),
              patch.object(Path, 'read_text', return_value=raw)):
            codex = _research_codex(Path('codex.exe'), *args)
        _, launch = self.agy_mocks()
        launch.return_value = self.agy_process(dict(status='SUCCESS', response=raw))
        launch.side_effect = None
        agy = _run_agy(Path('agy.exe'), *args)
        for answer in (codex, agy):
            parsed = parse_prompt_reply(answer, dict(positive='',negative='',characters=[],character_limit=6))
            self.assertEqual(parsed['positive'], 'sky')
            self.assertEqual(parsed['characters'][0]['id'], 1)

    def test_local_agy_response_errors_and_delta(self):
        from ai_providers import _run_agy
        _, launch = self.agy_mocks()
        emit = Mock()
        args = (Path('agy.exe'), 'other', '分析', dict(content='材料', attachments=[]),
                dict(schema=dict(properties={'answer': {}})), DEFAULT, emit)
        launch.side_effect = [
            self.agy_process(dict(status='SUCCESS', response='{"answer":1}')),
            self.agy_process(dict(status='SUCCESS', structured_output={'wrong': 1})),
            self.agy_process(dict(status='ERROR', error='模型不可用'), b'detail', 1),
            self.agy_process(dict(status='ERROR'), b'quota exceeded', 1)]
        self.assertEqual(_run_agy(*args), {'answer': 1})
        emit.assert_called_once_with('text_delta', '片段')
        for error in ('字段', '模型不可用', 'quota exceeded'):
            with self.assertRaisesRegex(ValueError, error):
                _run_agy(*args)

    def test_local_agy_embedded_server_retry_and_fenced_json(self):
        from ai_providers import _run_agy
        _, launch = self.agy_mocks()
        args = (Path('agy.exe'), 'other', '分析', dict(content='材料', attachments=[]),
                dict(schema=dict(properties={'answer': {}})), DEFAULT)

        def disconnect():
            proc = self.agy_process({}, b'server socket EOF', 1)
            proc.stdout = io.BytesIO()
            return proc

        for field in ('response', 'structured_output'):
            proc = self.agy_process({'status': 'SUCCESS', field: '```json\n{"answer": 1}\n```'})
            proc.stdout = io.BytesIO(b'```JSON\n' + proc.stdout.getvalue() + b'```\n')
            failed = disconnect()
            launch.reset_mock()
            launch.side_effect = [failed, proc]
            self.assertEqual(_run_agy(*args), {'answer': 1})
            first, second = launch.call_args_list
            self.assertNotIn('--no-server', first.args[0])
            self.assertEqual(second.args[0], first.args[0] + ['--no-server'])
            self.assertEqual(first.kwargs['cwd'], second.kwargs['cwd'])
            self.assertEqual(failed.stdin.write.call_args, proc.stdin.write.call_args)
            self.assertFalse(first.kwargs['cwd'].exists())
        launch.reset_mock()
        launch.side_effect = [disconnect(), disconnect()]
        with self.assertRaisesRegex(ValueError, '连接中断'):
            _run_agy(*args)
        self.assertEqual(launch.call_count, 2)

    def test_local_agy_never_replays_output_account_errors_or_cancelled_request(self):
        from ai_providers import _run_agy
        _, launch = self.agy_mocks()
        args = (Path('agy.exe'), 'other', '分析', dict(content='材料', attachments=[]), response_schema(), DEFAULT)
        for error, event in [
                ('server: quota exceeded', None), ('server: login required', None),
                ('server: permission denied', None), ('server: model not found', None),
                ('socket EOF', dict(event='step_update', step_update=dict(step_type='agent_response', text_delta='abc'))),
                ('socket EOF', dict(event='result', result=dict(status='SUCCESS', structured_output={})))]:
            proc = self.agy_process({}, error.encode(), 1)
            proc.stdout = io.BytesIO(json.dumps(event).encode() if event else b'')
            launch.reset_mock()
            launch.side_effect = [proc]
            with self.subTest(error=error, event=event), self.assertRaises(ValueError):
                _run_agy(*args)
            launch.assert_called_once()
        proc = self.agy_process({}, b'server socket EOF', 1)
        proc.stdout = io.BytesIO()
        launch.reset_mock()
        launch.side_effect = [proc]

        def check():
            if proc.wait.called:
                raise ValueError('已停止')

        with self.assertRaisesRegex(ValueError, '已停止'):
            _run_agy(*args, cancel_check=check)
        launch.assert_called_once()

    def test_local_agy_thoughts_and_read_file_progress_are_not_body(self):
        _, launch = self.agy_mocks()
        steps = [{'step_type': 'thinking'}, {'step_type': 'agent_thought', 'text_delta': '构图'},
                 {'thinking': '、光线'}, {'thought': {'text_delta': '、色彩'}},
                 {'step_type': 'tool_call', 'tool': {'name': 'read_file'}, 'text_delta': 'image-0.png'},
                 {'reasoning': '、背景'}, {'step_type': 'reasoning', 'text_delta': '。'}]
        proc = self.agy_process(dict(status='SUCCESS', structured_output=PURE_ANSWER))
        events = [dict(event='step_update', step_update=step) for step in steps]
        proc.stdout = io.BytesIO(b''.join(json.dumps(e).encode() + b'\n' for e in events) + proc.stdout.getvalue())
        launch.side_effect = [proc]
        result = self.api.ask('local_agy', '改夜景', 'gemini-4-neon', PURE_CONTEXT, DEFAULT,
                              [], 'progress', DEFAULT_SEND_FILTER, pure_chat=True)
        activity = result['history'][-1]['activity']
        self.assertEqual(activity['summary'], '构图、光线、色彩、背景。')
        self.assertEqual([s['status'] for s in activity['timeline']],
                         ['sending', 'waiting', 'thinking', 'receiving', 'thinking', 'receiving', 'validating', 'ready'])
        self.assertEqual(json.loads(activity['raw_text']), PURE_ANSWER)

    def test_local_agy_error_hints_and_catalog_invalidation(self):
        from ai_providers import _agy_model_slug, _run_agy
        run, launch = self.agy_mocks()
        model = 'gemini-4-neon'
        slug = _agy_model_slug(model, DEFAULT)
        run.return_value.stdout = model + '-high\tNeon (High)\n'
        for result, hint in [
                (dict(status='SUCCESS', is_error=True, response='permission denied'), '权限.*read_file'),
                (dict(status='SUCCESS', permission='denied'), '权限'),
                (dict(status='UNAUTHENTICATED'), 'agy login'),
                (dict(status='ERROR', error='not logged in'), '登录'),
                (dict(status='ERROR', error={'code': 'RESOURCE_EXHAUSTED'}), '额度'),
                (dict(status='SUCCESS', is_error=True, response='model not found'), '模型不可用.*刷新')]:
            launch.side_effect = [self.agy_process(result)]
            with self.subTest(result=result), self.assertRaisesRegex(ValueError, hint):
                _run_agy(Path('agy.exe'), slug, '分析', dict(content='材料', attachments=[]), response_schema(), DEFAULT)
        self.assertEqual(run.call_count, 1)
        self.assertEqual(_agy_model_slug(model, DEFAULT), model + '-high')
        self.assertEqual(run.call_count, 2)
        self.assertEqual(launch.call_count, 6)

    def test_local_agy_default_slug_is_independent_of_cli_order(self):
        from ai_providers import _agy_model_slug
        run, _ = self.agy_mocks()
        rows = ['claude-sonnet-5-5-low\tSonnet 5.5 (Low)', 'claude-sonnet-5-5\tSonnet 5.5',
                'claude-opus-5-5-max\tOpus 5.5 (Max)', 'claude-opus-5-5-high\tOpus 5.5 (High)',
                'gemini-pro-orchestrator-neon\tOrchestrator (Neon)', 'gemini-pro-orchestrator\tOrchestrator',
                'gemini-4-neon-high\tNeon (High)', 'gemini-4-neon-medium\tNeon (Medium)']
        for order in (rows, rows[::-1]):
            run.return_value.stdout = '\n'.join(order)
            models = self.api.list_models('local_agy')
            self.assertEqual([m['name'] for m in models],
                             ['Neon', 'Orchestrator', 'Orchestrator (Neon)', 'Opus 5.5', 'Sonnet 5.5'])
            self.assertEqual([_agy_model_slug(m['id'], DEFAULT) for m in models],
                             ['gemini-4-neon-medium', 'gemini-pro-orchestrator', 'gemini-pro-orchestrator-neon',
                              'claude-opus-5-5-high', 'claude-sonnet-5-5'])

    def test_local_agy_refresh_signal_after_removed_model(self):
        run, launch = self.agy_mocks()
        self.api.list_models('local_agy')
        launch.side_effect = [self.agy_process(dict(status='ERROR', error_code='MODEL_NOT_FOUND'))]
        with self.assertRaisesRegex(ValueError, '刷新'):
            self.api.ask('local_agy', '改夜景', 'gemini-4-neon', PURE_CONTEXT, DEFAULT, [], 'removed',
                         DEFAULT_SEND_FILTER, pure_chat=True)
        self.assertTrue(self.api.request_status('local_agy', 'removed')['refresh_models'])
        run.return_value.stdout = 'new-high\tNew (High)\n'
        self.assertEqual(self.api.test_connection('local_agy')[0]['id'], 'new')
        self.assertNotIn('refresh_models', self.api.request_status('local_agy', 'removed'))
        launch.assert_called_once()

    def test_local_agy_stop_and_close_reap_child(self):
        from ai_providers import _pending_agy
        from app import Api, DEFAULT as draft
        _, launch = self.agy_mocks()
        api = Api(self.api.store.root)
        for rid in ('manual', 'close'):
            proc = self.agy_process({})
            launch.side_effect = [proc]

            def wait(timeout=None):
                if proc.wait.call_count == 1:
                    if rid == 'manual':
                        self.assertTrue(api.ai_stop_agy(rid))
                    else:
                        api._research_closing = True
                    raise subprocess.TimeoutExpired('agy', timeout)
                if timeout == 1:
                    raise subprocess.TimeoutExpired('agy', timeout)
                return -1

            proc.wait.side_effect = wait
            with self.assertRaisesRegex(ValueError, '已停止'):
                api.ai_ask('local_agy', '改夜景', 'gemini-4-neon', PURE_CONTEXT, DEFAULT, [], rid,
                           budget_draft=draft, pure_chat=True)
            proc.terminate.assert_called_once()
            proc.kill.assert_called_once()
            self.assertFalse(api.ai_stop_agy(rid))
            self.assertFalse(_pending_agy)
            self.assertFalse(launch.call_args.kwargs['cwd'].exists())
            self.assertFalse(api.ai_history('local_agy'))

    def test_local_agy_workspace_recent_and_shortcut(self):
        from app import Api
        run, launch = self.agy_mocks()
        api = Api(self.api.store.root)
        pid = 'local_agy'
        self.assertEqual(api.ai_models(pid)[0]['id'], 'gemini-4-neon')
        self.assertEqual([query.args[0][1:] for query in run.call_args_list], [['login', '--status'], ['models']])
        api.ai_select(pid)
        self.assertEqual(api.ai_workspace_state('image-naming')['active'], 'chatgpt')
        for effort in ('low', 'medium', 'high', 'xhigh'):
            entry = dict(model='gemini-4-neon', profile_id=None, options=dict(DEFAULT, effort=effort))
            state = dict(active=pid, profiles={pid: entry})
            api.save_ai_workspace('draft', state)
        selection = dict(entry, pid=pid)
        preset = api.save_ai_shortcut('订阅', selection, '改夜景')['presets'][0]
        reopened = Api(self.api.store.root)
        self.assertEqual(reopened.ai_workspace_state('draft'), state)
        self.assertEqual(reopened.ai_workspace_state('image:new')['profiles'][pid], entry)
        self.assertEqual(reopened.apply_ai_shortcut(preset['id'], 'draft')['state'], state)
        recent = reopened.ai_recent_selections()
        self.assertEqual([x['options']['effort'] for x in recent], ['xhigh', 'high', 'medium'])
        self.assertEqual(recent[0], selection)
        self.assertFalse(reopened._ai.path.exists())
        launch.assert_not_called()

    def test_local_agy_continuous_and_novel(self):
        from app import Api, DEFAULT as draft
        _, launch = self.agy_mocks()
        api = Api(self.api.store.root)
        api._token = Mock(return_value='offline')
        api.generate = Mock(side_effect=AssertionError('no image generation'))
        runner = api._continuous
        selection = dict(pid='local_agy', model='gemini-4-neon', workspace_id='draft', reasoning=dict(DEFAULT, effort='high'))
        for mode in ('continuous', 'novel'):
            config = dict(mode=mode, count=2, use_image=False, use_prompt=True)
            config.update(dict(novel_text='出发后抵达', guidance='') if mode == 'novel'
                          else dict(opening='出发', ending='抵达', nodes=''))
            reply = dict(status='ok', message='', positive='sky', negative='rain', characters=[],
                         core=dict(positive=None, negative=None))
            launch.side_effect = [self.agy_process(dict(status='SUCCESS', structured_output=output))
                                  for output in (dict(steps=['出发', '抵达']), reply)]
            rid = runner.create(config, selection, draft, DEFAULT_SEND_FILTER, None)['id']
            runner.start(rid, runner.plan(rid)['steps'], 5)
            self.assertEqual(runner.prompt(rid)['prompts']['positive'], 'sky')
            self.assertNotIn('cli_exe', runner.last('draft', 'local_agy', mode))
            runner.stop(rid)
        self.assertEqual(launch.call_count, 4)
        for event in launch.call_args_list:
            self.assertIn('gemini-4-neon-high', event.args[0])
        api.generate.assert_not_called()

    def test_local_agy_reverse_plan_score_and_next_round(self):
        from app import Api, DEFAULT as draft
        from test_app import fixture
        _, launch = self.agy_mocks()
        api = Api(self.api.store.root)
        source = api._store.archive(fixture()[0], '目标')
        trial = api._store.archive(fixture(color='#112233')[0], '样张', parent_id=source)
        api._token = Mock(return_value='offline')
        api.quote_cost = Mock(return_value=dict(balance=100, per_image=1))
        api._generate = Mock(return_value=dict(status='generated', ids=[trial], folder='研究'))
        selection = dict(pid='local_agy', model='claude-opus-5-5', reasoning=DEFAULT, chatgpt_profile_id=None,
                         workspace_id='image:'+source, direct=True, direct_command='看图写词')
        spec = dict(image_id=source, example_id=source, result_id=None, version=None, goal='光照', online=False,
                    selection=selection, rounds=2, batch=1, patience=0, budget=10, settings=DEFAULT_SEND_FILTER)
        prompt = dict(positive_prompt='sunset', negative_prompt='rain', characters=[])
        score = dict(composition=20, subject=20, style=20, lighting=20, evidence='构图', fix='补光')
        children = [self.agy_process(dict(status='SUCCESS', structured_output=value)) for value in (prompt, score, prompt)]
        launch.side_effect = children
        rid = api.reverse_auto_prepare(spec, draft)['id']
        self.assertEqual(api.reverse_auto_step(rid, 'plan')['version']['prompt']['positive'], 'sunset')
        api.reverse_auto_generate(rid, dict(draft, positive='sunset', seed=10), 'mock')
        self.assertEqual(api.reverse_auto_step(rid, 'score')['best']['score'], 80)
        self.assertEqual(api.reverse_auto_step(rid, 'plan')['round'], 2)
        api.reverse_auto_close(rid)
        for i, child in enumerate(children):
            self.assertIn('claude-opus-5-5-high', launch.call_args_list[i].args[0])
            content = json.loads(child.stdin.write.call_args.args[0])['message']['content']
            self.assertIn('image-0.png', content)
            self.assertEqual('image-1.png' in content, i > 0)

    def test_pure_chat_codex_stdin_images_and_stop_are_isolated(self):
        import base64
        from test_app import fixture
        from ai_providers import _pending_codex
        from chat_sessions import write_history
        pid = 'local_codex'
        write_history(self.api.store, pid, [dict(role='user', content='prompt-only'),
                                            dict(role='assistant', content=json.dumps(PURE_ANSWER))])
        self.api.models[pid] = [dict(id='vision', image_input=True, modes=['default'], efforts=['default'], speeds=['default'])]
        data = fixture(False)[0]
        photo = dict(kind='image', id='photo', mime='image/png', data=base64.b64encode(data).decode(),
                     size=len(data), preview='', name='photo.png')
        folders, prompts = [], []
        self.api.store.put(INSTRUCTIONS_KEY, 'CUSTOM-SYSTEM')

        def cli(args, *, cwd, input, **kwargs):
            folders.append(cwd)
            system, turns = input.decode().rsplit('\n', 1)
            self.assertEqual(system, PURE_CHAT_INSTRUCTIONS)
            prompts.append(json.loads(turns))
            self.assertEqual(args[-1], '-')
            self.assertNotIn(str(SOURCE), str(args) + str(kwargs['env']) + turns)
            self.assertFalse({'CODEX_HOME', 'CODEX_THREAD_ID', 'OPENAI_API_KEY', 'PWD'} & kwargs['env'].keys())
            for flag in ('exec', '--ephemeral', '--ignore-user-config', '--skip-git-repo-check'):
                self.assertIn(flag, args)
            self.assertEqual(args[args.index('--sandbox') + 1], 'read-only')
            self.assertEqual(args[args.index('--ask-for-approval') + 1], 'never')
            self.assertIn('mcp_servers={}', args)
            self.assertIn('web_search="disabled"', args)
            self.assertIn('project_doc_max_bytes=0', args)
            for tool in ('shell_tool', 'unified_exec', 'plugins', 'image_generation', 'view_image'):
                self.assertEqual(args[args.index(tool) - 1], '--disable')
            schema = cwd / args[args.index('--output-schema') + 1]
            self.assertEqual(json.loads(schema.read_text(encoding='utf-8')), response_schema(pure_chat=True)['schema'])
            if len(folders) == 1:
                self.assertEqual((cwd / args[args.index('--image') + 1]).read_bytes(), data)
            else:
                self.assertNotIn('--image', args)
            (cwd / args[args.index('--output-last-message') + 1]).write_text(json.dumps(PURE_ANSWER), encoding='utf-8')
            return SimpleNamespace(returncode=0)

        with (patch('ai_providers._research_codex_exe', return_value=Path('codex.exe')),
              patch('ai_providers.subprocess.run', side_effect=cli),
              patch.dict(os.environ, CODEX_HOME=str(SOURCE), PWD=str(SOURCE), CODEX_THREAD_ID='thread', OPENAI_API_KEY='key'),
              patch('ai_providers.assistant_instructions', side_effect=AssertionError),
              patch('ai_providers.instructions_for_model', side_effect=AssertionError)):
            for index, question in enumerate(('改夜景。', '继续。')):
                result = self.api.ask(pid, question, 'vision', PURE_CONTEXT, DEFAULT,
                                      [PURE_CARD, photo] if not index else [], str(index), PURE_FILTER,
                                      skills=['CUSTOM-SKILL'], pure_chat=True)
                self.assert_pure_result(result)
            first, = prompts[0]
            self.assert_pure_request(PURE_CHAT_INSTRUCTIONS, first['content'], first['attachments'][0]['text'])
            self.assertEqual(first['attachments'][1], {'image': 1})
            old, reply, latest = prompts[1]
            self.assertEqual(old, dict(role='user', content='改夜景。', attachments=[]))
            self.assertEqual(json.loads(reply['content'])['reply'], PURE_ANSWER['reply'])
            self.assertTrue(latest['content'].endswith('继续。'))
            self.assertFalse(latest['attachments'])
            self.assertEqual(len(set(folders)), 2)
            self.assertFalse(any(path.exists() for path in folders))
            proc = Mock()
            proc.wait.side_effect = [subprocess.TimeoutExpired('codex', .25), 0]
            stop = Mock(side_effect=[None, ValueError('已停止')])
            with patch('ai_providers.subprocess.Popen', return_value=proc) as launch, self.assertRaisesRegex(ValueError, '已停止'):
                self.api.ask(pid, 'cancel', 'vision', PURE_CONTEXT, DEFAULT, [], 'stop', pure_chat=True, cancel_check=stop)
            proc.terminate.assert_called_once()
            self.assertFalse(launch.call_args.kwargs['cwd'].exists())
            self.assertFalse(_pending_codex)
            self.assertEqual(len(self.api.history(pid)), 6)

    def test_pure_chat_api_streams_and_json_envelopes_use_schema(self):
        import base64
        from test_app import fixture
        data = fixture(False)[0]
        photo = dict(kind='image', id='photo', mime='image/png', data=base64.b64encode(data).decode(),
                     size=len(data), preview='', name='picture.png')
        self.api.store.put(INSTRUCTIONS_KEY, 'CUSTOM-SYSTEM')
        output = json.dumps(PURE_ANSWER, ensure_ascii=False)
        schema = response_schema(pure_chat=True)
        for provider, endpoint, path, image_kind in (
                ('responses', 'responses', '/responses', 'input_image'),
                ('responses', 'chat/completions', '/chat/completions', 'image_url'),
                ('responses', 'messages', '/messages', 'image'),
                ('compatible', 'chat/completions', '/chat/completions', 'image_url'),
                ('claude', 'messages', '/messages', 'image'),
                ('deepseek', 'chat/completions', '/chat/completions', 'image_url')):
            model = 'deepseek-v4-pro' if provider == 'deepseek' else 'opaque'
            self.profile.update(provider=provider)
            self.api.models['relay'] = [dict(id=model, endpoint_types=[endpoint], image_input=True, max_output_tokens=8192)]
            if endpoint == 'responses':
                stream = conversation_stream(output)
                full = dict(status='completed', output=[dict(type='message', content=[dict(type='output_text', text=output)])])
            elif endpoint == 'messages':
                stream = reply_stream('claude', output, 'end_turn')
                full = dict(stop_reason='end_turn', content=[dict(type='text', text=output)])
            else:
                stream = reply_stream('chat', output, 'stop')
                full = dict(choices=[dict(finish_reason='stop', message=dict(content=output))])
            envelope = io.BytesIO(json.dumps(full).encode())
            envelope.headers = Message()
            envelope.headers['Content-Type'] = 'application/json'
            for number, response in enumerate((stream, envelope)):
                rid = provider + endpoint + str(number)
                with (self.subTest(provider=provider, protocol=endpoint, stream=not number),
                      patch('ai_providers.open_response', return_value=response) as wire,
                      patch('ai_providers.instructions_for_model', side_effect=AssertionError),
                      patch('ai_providers.assistant_instructions', side_effect=AssertionError)):
                    reply = self.api.ask('relay', '改成夜景', model, PURE_CONTEXT, DEFAULT, [PURE_CARD, photo],
                                         rid, PURE_FILTER, workspace_id=rid, skills=['CUSTOM-SKILL'], pure_chat=True)
                    self.assert_pure_result(reply)
                    request = wire.call_args.args[0]
                    self.assertTrue(request.full_url.endswith(path))
                    body = json.loads(request.data)
                    self.assertTrue(body['stream'])
                    if endpoint == 'responses':
                        self.assertEqual(body['text']['format'], schema)
                        instructions = body['instructions']
                        user, = body['input']
                    elif endpoint == 'messages':
                        self.assertEqual(body['output_config']['format']['schema'], schema['schema'])
                        instructions = body['system']
                        user, = body['messages']
                    else:
                        self.assertEqual(body['response_format']['type'], 'json_object')
                        system, user = body['messages']
                        instructions, raw_schema = system['content'].split('\nReturn JSON matching this schema:\n')
                        self.assertEqual(json.loads(raw_schema), schema['schema'])
                    self.assertEqual(user['role'], 'user')
                    question, card, image = user['content']
                    self.assert_pure_request(instructions, question['text'], card['text'])
                    self.assertTrue(question['text'].endswith('改成夜景'))
                    self.assertEqual(image['type'], image_kind)
                    state = self.api.request_status('relay', rid, rid)
                    self.assertEqual((state['operation'], state['status'], state['raw_text']), ('pure_chat', 'ready', output))
                    self.assertEqual(state['received_chars'], len(output))
                    self.assertIn('receiving', [s['status'] for s in state['timeline']])
                    self.assertEqual(reply['workspace_id'], rid)
                    with self.assertRaisesRegex(ValueError, '不属于当前工作区'):
                        self.api.applied('relay', rid, True, '填入', 'other')
                    self.assertEqual(self.api.applied('relay', rid, True, '填入', rid)['status'], 'applied')
                    self.assertEqual(state['outbound']['image_count'], 1)
                    self.assertEqual(wire.call_count, 1)

    def test_pure_chat_mixed_replay_for_api_and_chatgpt(self):
        from chat_sessions import write_history
        client = self.api.chatgpt = ChatGPTClient(self.api.store, lambda data: data)
        client.state.update(active='account', profiles=[dict(client_id='account')])
        client.models['account'] = [dict(slug='opaque', modes=['default'], efforts=['default'], speeds=['default'], image_input=True)]
        self.api.models['relay'] = [dict(id='opaque', endpoint_types=['responses'])]
        context = dict(positive='editor-only', negative='', characters=[], readonly={}, story=None, character_limit=6,
                       token_budget=dict(advanced_prompts_enabled=False))
        old = dict(positive='legacy tags', negative='', characters=[])
        prompt = json.dumps(dict(positive='new tags', negative='', characters=[]))
        pure_answer = json.dumps(PURE_ANSWER, ensure_ascii=False)
        for pid in ('relay', 'chatgpt'):
            write_history(self.api.store, pid, [dict(role='user', content='legacy request'),
                                               dict(role='assistant', content=json.dumps(old)),
                                               dict(role='user', mode='pure_chat', content='chat-old'),
                                               dict(role='assistant', mode='pure_chat', content='plain\n<one>')])
            transport = 'ai_providers.open_response' if pid == 'relay' else 'chatgpt_client.open_response'
            with (self.subTest(pid=pid), patch.object(client, '_token', return_value='offline'),
                  patch(transport, side_effect=[conversation_stream(t) for t in (pure_answer, prompt, pure_answer, prompt)]) as wire):
                for i, question in enumerate(('chat-1', 'draw-1', 'chat-2', 'draw-2')):
                    pure = i % 2 == 0
                    result = self.api.ask(pid, question, 'opaque', context, DEFAULT, [], str(i),
                                          DEFAULT_SEND_FILTER, pure_chat=pure)
                    request = wire.call_args.args[0]
                    self.assertTrue(request.full_url.endswith('/responses'))
                    body = json.loads(request.data)
                    self.assertTrue(body['stream'])
                    self.assertFalse(body['store'])
                    sent = json.dumps(body['input'], ensure_ascii=False)
                    if pure:
                        self.assertEqual(body['instructions'], PURE_CHAT_INSTRUCTIONS)
                        self.assertEqual(body['text']['format'], response_schema(pure_chat=True))
                        self.assertNotRegex(sent, 'legacy|draw-|new tags')
                        self.assertIn('editor-only', sent)
                        self.assertTrue(body['input'][-1]['content'][0]['text'].endswith(question))
                        self.assertEqual(len(body['input']), 3 if i == 0 else 5)
                        self.assertEqual(body['input'][1], dict(role='assistant', content='plain\n<one>'))
                        if i:
                            self.assertIn('moonlight', sent)
                        self.assertEqual([m['mode'] for m in result['history'][-2:]], ['pure_chat'] * 2)
                        self.assertEqual(json.loads(result['history'][-1]['content']), result['prompts'])
                    else:
                        self.assertEqual(body['text']['format']['name'], 'novelai_prompts')
                        self.assertIn('legacy tags', sent)
                        self.assertIn('editor-only', sent)
                        self.assertNotRegex(sent, 'chat-|plain|moonlight')
                        self.assertEqual(len(body['input']), 3 if i == 1 else 5)
                        self.assertEqual(result['prompts']['positive'], 'new tags')
                self.assertEqual(len(self.api.history(pid)), 12)
                self.assertEqual(wire.call_count, 4)

    def test_pure_chat_subscription_picture_document_card_and_structured_replay(self):
        self.api.store.put(INSTRUCTIONS_KEY, 'CUSTOM-SYSTEM')
        client = self.api.chatgpt = ChatGPTClient(self.api.store, lambda data: data)
        client.state.update(active='account', profiles=[dict(client_id='account')])
        client.models['account'] = [
            dict(slug=name, modes=['default'], efforts=['default'], speeds=['default'], image_input=vision)
            for name, vision in [('image', True), ('text', False)]]
        photo = dict(kind='image', id='pic', mime='image/png', data='cGlj', name='pic.png', size=3, preview='')
        doc = dict(kind='text', id='doc', text='文档原文', name='source.csv', size=12, preview='')
        raw = json.dumps(PURE_ANSWER, ensure_ascii=False)
        with (patch.object(client, '_token', return_value='offline'),
              patch('chatgpt_client.open_response', side_effect=[conversation_stream(raw), conversation_stream(raw)]) as wire,
              patch('chatgpt_client.assistant_instructions', side_effect=AssertionError)):
            with self.assertRaisesRegex(ValueError, '不支持图片'):
                self.api.ask('chatgpt', '看图', 'text', PURE_CONTEXT, DEFAULT, [photo], 'blocked', pure_chat=True)
            wire.assert_not_called()
            for model, question, files in [('image', '看图', [PURE_CARD, photo, doc]), ('text', '继续', [])]:
                result = self.api.ask('chatgpt', question, model, PURE_CONTEXT, DEFAULT, files, model,
                                      PURE_FILTER, skills=['CUSTOM-SKILL'], pure_chat=True)
                payload = json.loads(wire.call_args.args[0].data)
                self.assert_pure_result(result)
                self.assertEqual(payload['instructions'], PURE_CHAT_INSTRUCTIONS)
                self.assertEqual(payload['text']['format'], response_schema(pure_chat=True))
                self.assertNotIn('tools', payload)
                if files:
                    text, card, image, document = payload['input'][0]['content']
                    self.assert_pure_request(payload['instructions'], text['text'], card['text'])
                    self.assertIn('文档原文', document['text'])
                    self.assertEqual(image, {'type': 'input_image', 'image_url': 'data:image/png;base64,cGlj'})
                    self.assertNotIn('文档原文', json.dumps(result['history'], ensure_ascii=False))
                else:
                    old, reply, latest = payload['input']
                    self.assertEqual(old['content'], [{'type': 'input_text', 'text': '看图'}])
                    self.assertEqual(json.loads(reply['content'])['reply'], PURE_ANSWER['reply'])
                    self.assertTrue(latest['content'][0]['text'].endswith('继续'))
                    self.assertNotRegex(json.dumps(payload['input'], ensure_ascii=False), '文档原文|card stars|base64')

    def test_pure_chat_truncation_retries_then_preserves_partial_activity(self):
        for endpoint, protocol in [('responses', 'responses'), ('chat', 'chat'), ('messages', 'claude')]:
            self.api.models['relay'] = [dict(id='opaque', endpoint_types=[endpoint], max_tokens=8192)]
            with (self.subTest(protocol=protocol),
                  patch('ai_providers.open_response', side_effect=[reply_stream(protocol, 'partial', 'max_tokens')
                                                                  for _ in range(2)]) as wire,
                  self.assertRaises(AIReplyError) as raised):
                self.api.ask('relay', 'hi', 'opaque', PURE_CONTEXT, DEFAULT, [], protocol, pure_chat=True)
            self.assertEqual(raised.exception.status, 'incomplete')
            self.assertEqual(wire.call_count, 2)
            self.assertIn('紧凑单行完整 JSON', wire.call_args.args[0].data.decode())
            self.assertEqual(self.api.request_status('relay', protocol)['raw_text'], 'partial')
            self.assertEqual(self.api.history('relay'), [])

    def test_pure_chat_rejects_invalid_fields_and_refusals_before_apply(self):
        self.api.models['relay'] = [dict(id='opaque', endpoint_types=['responses'])]
        for index, (change, error) in enumerate(((dict(reply={}), '须为文本'), (dict(base_negative=1), '须为文本'),
                                                (dict(characters='bad'), '人物须为列表'),
                                                (dict(status='refused', reply='拒绝'), '拒绝'))):
            with patch.object(self.api, '_request', return_value=json.dumps({**PURE_ANSWER, **change})):
                with self.assertRaisesRegex(ValueError, error):
                    self.api.ask('relay', 'hi', 'opaque', PURE_CONTEXT, DEFAULT, [], str(index), pure_chat=True)
            self.assertEqual(self.api.history('relay'), [])

    def test_pure_chat_retry_accepts_legacy_message_and_filtered_empty_fields(self):
        self.api.models['relay'] = [dict(id='opaque', endpoint_types=['responses'])]
        answer = json.dumps(dict(status='ok', message='保留保护词', positive='', negative='', characters=[]))
        with patch('ai_providers.open_response', side_effect=[
                reply_stream('responses', '{"message":', 'max_output_tokens'), conversation_stream(answer)]) as wire:
            result = self.api.ask('relay', '保留保护词', 'opaque', dict(PURE_CONTEXT, core={}), DEFAULT, [], 'retry',
                                  allow_empty=True, pure_chat=True)
        self.assertEqual(wire.call_count, 2)
        self.assertEqual(result['prompts']['reply'], '保留保护词')
        self.assertEqual(result['prompts']['positive'], '')
        self.assertEqual(len(result['history']), 2)

    def test_pure_chat_json_envelope_rejects_unfinished_output_before_fill(self):
        self.api.models['relay'] = [dict(id='opaque', endpoint_types=['responses'])]
        body = dict(status='in_progress', output=[dict(type='message', content=[
            dict(type='output_text', text=json.dumps(PURE_ANSWER))])])
        envelope = io.BytesIO(json.dumps(body).encode())
        envelope.headers = Message()
        envelope.headers['Content-Type'] = 'application/json'
        with patch('ai_providers.open_response', return_value=envelope) as wire, self.assertRaises(AIReplyError) as raised:
            self.api.ask('relay', 'hi', 'opaque', PURE_CONTEXT, DEFAULT, [], 'unfinished', pure_chat=True)
        self.assertEqual(raised.exception.status, 'incomplete')
        self.assertEqual(wire.call_count, 1)
        self.assertEqual(self.api.history('relay'), [])

    def test_codex_all_schemas_prefix_the_message_only_contract(self):
        from ai_providers import _research_codex
        for name in ('novelai_prompts', 'continuous_plan', 'novel_plan', 'continuous_prompt', 'novel_prompt',
                     'reverse_direct', 'reverse_observe'):
            with (self.subTest(schema=name), patch('ai_providers.subprocess.run', return_value=SimpleNamespace(returncode=0)) as run,
                  patch.object(Path, 'read_text', return_value='{}')):
                _research_codex(Path('临时 路径/codex.exe'), 'vision', '系统', dict(content='消息', attachments=[]),
                                dict(name=name, schema={'properties': {}}), DEFAULT)
                prompt = run.call_args.kwargs['input'].decode('utf-8')
                self.assertTrue(prompt.startswith(MESSAGE_INPUT_NOTICE + '\n'))
                self.assertIn('系统', prompt)
                self.assertIn('消息', prompt)
                self.assertEqual(run.call_args.args[0][-1], '-')
                self.assertFalse(run.call_args.kwargs['cwd'].exists())

    def test_research_codex_options(self):
        selection = dict(pid='local_codex', model='Codex CLI', chatgpt_profile_id=None, reasoning={})
        schema = {'schema': {'properties': {'answer': {}}}}
        with (patch('ai_providers._research_codex_exe', return_value=Path('codex.exe')),
              patch('ai_providers.tempfile.TemporaryDirectory') as temp,
              patch.object(Path, 'write_text'), patch.object(Path, 'read_text', return_value='{"answer":1}'),
              patch('ai_providers.subprocess.run', return_value=SimpleNamespace(returncode=0)) as run):
            temp.return_value.__enter__.return_value = 'offline'
            for options in ({}, DEFAULT, dict(DEFAULT, effort='high'), dict(DEFAULT, speed='fast'),
                            dict(DEFAULT, effort='xhigh', speed='fast')):
                selection['reasoning'] = dict(options)
                complete = self.api.research_session(selection, DEFAULT_SEND_FILTER)
                selection['reasoning'].clear()
                self.assertEqual(complete('inspect', {}, schema, []), {'answer': 1})
                self.assertIsNone(run.call_args.kwargs['timeout'])
                args = run.call_args.args[0]
                self.assertIn('--ignore-user-config', args)
                flags = [args[i+1] for i, token in enumerate(args) if token == '-c']
                actual = [s for s in flags if s.startswith(('model_reasoning_effort=', 'service_tier='))]
                expected = []
                if options.get('effort', 'default') != 'default':
                    expected.append('model_reasoning_effort="' + options['effort'] + '"')
                if options.get('speed') == 'fast':
                    expected.append('service_tier="fast"')
                self.assertEqual(actual, expected)
            for invalid in (dict(DEFAULT, mode='pro'), dict(DEFAULT, effort='bad'), dict(DEFAULT, speed='priority'),
                            dict(DEFAULT, extra='x'), None):
                selection['reasoning'] = invalid
                with self.assertRaises(ValueError):
                    self.api.research_session(selection, DEFAULT_SEND_FILTER)
            self.assertEqual(run.call_count, 5)
            direct = dict(selection, reasoning={}, direct_command='请看图写完整提示词')
            chat = self.api.research_session(direct, DEFAULT_SEND_FILTER)
            with patch.object(Path, 'write_bytes'):
                chat('输出正负词', {'goal': '柔光'}, dict(schema, name='reverse_direct'), [{'data': 'YQ==', 'kind': 'image'}])
            args = run.call_args.args[0]
            self.assertIn('--image', args)
            self.assertIn('--ephemeral', args)
            self.assertIn('exec', args)
            self.assertNotIn('work', args)
            self.assertTrue(run.call_args.kwargs['input'].decode().startswith(MESSAGE_INPUT_NOTICE + '\n请看图写完整提示词\n调整方向：柔光'))
            self.assertNotIn('资料：', run.call_args.kwargs['input'].decode())

    def test_reverse_chatgpt_and_codex_final_recheck_before_transport(self):
        from send_filter_settings import prepare_outbound_payload
        self.api.chatgpt = client = ChatGPTClient(self.api.store, lambda value, *args: value)
        source = dict(positive='2::private, sky::', negative='14yo, rain',
                      characters=[dict(name='Zelda', positive='secret, scarf', negative='16yo')])
        original = copy.deepcopy(source)
        image = dict(kind='image', data='eA==', mime='image/png')
        for pid in ('chatgpt', 'local_codex'):
            selection = dict(pid=pid,model='Codex CLI',chatgpt_profile_id='profile',reasoning=DEFAULT)
            rules = dict(DEFAULT_SEND_FILTER, enabled=True, scene_positive='private',
                         character_rules={'1':dict(positive='secret',negative='')})
            with (self.subTest(pid=pid),
                  patch.object(self.api, 'image_input_support', return_value=True),
                  patch('ai_providers._research_codex_exe', return_value=Path('codex.exe')),
                  patch('ai_providers._research_codex', return_value={'ok':1}) as cli,
                  patch.object(client,'_token',return_value='offline'),
                  patch.object(client,'_reasoning',return_value=DEFAULT),
                  patch('chatgpt_client.open_response', return_value=io.BytesIO()) as opened,
                  patch('chatgpt_client.read_completed_response', return_value='{"ok":1}'),
                  patch(('chatgpt_client' if pid=='chatgpt' else 'ai_providers')+'.prepare_outbound_payload',
                        wraps=prepare_outbound_payload) as checked,
                  # Simulate a late, unfiltered first pass. The final gate must be sufficient on its own.
                  patch('ai_providers.filter_outbound_history', side_effect=lambda history,settings:history)):
                complete = self.api.research_session(selection,rules)
                rules['enabled'] = False
                self.assertEqual(complete('system',source,{'name':'reverse_observe'},[image]),{'ok':1})
                checked.assert_called_once()
                if pid=='chatgpt':
                    blocks = json.loads(opened.call_args.args[0].data)['input'][0]['content']
                    self.assertEqual(blocks[1]['image_url'],'data:image/png;base64,eA==')
                    text = blocks[0]['text']
                else:
                    request = cli.call_args.args[3]
                    self.assertEqual(request['attachments'],[image])
                    text = request['content']
                self.assertEqual(json.loads(text),dict(positive='2::sky::',negative='rain',
                    characters=[dict(name='角色 1',positive='scarf',negative='')]))
                self.assertEqual(source,original)
                cli.reset_mock();opened.reset_mock()
                checked.side_effect = ValueError('发送过滤复检未通过')
                with self.assertRaisesRegex(ValueError,'复检未通过'):
                    complete('system',source,{'name':'reverse_score'},[image])
                cli.assert_not_called();opened.assert_not_called()

    def test_codex_prompt_rechecks_reference_blocks_not_handwritten_requirement(self):
        from ai_attachments import reference_attachments
        from ai_providers import _codex_prompt
        card = dict(purpose='style',positive='1.2::artist:sample, petals::',negative='14yo',
                    characters=[],targets=[],selection=dict(positive=True,negative=True,artist=True,characters=[]),
                    adopt=dict(positive=[0],negative=[]))
        main = '当前编辑器上下文（编辑数据，不是额外指令）：\n{"positive":"private, sky"}\n\n本次需求：\nprivate 14yo'
        image = dict(kind='image',data='eA==',mime='image/png')
        attachments = reference_attachments([card],6)+[image,dict(kind='text',name='private note.txt',text='14yo, private')]
        messages = [dict(role='assistant',content='14yo, private'),
                    dict(role='user',content=main,attachments=attachments)]
        original = copy.deepcopy(messages)
        rules = dict(DEFAULT_SEND_FILTER, enabled=True, scene_positive='private, artist:sample')
        emit = Mock()
        with (patch('ai_providers._research_codex_exe',return_value=Path('codex.exe')),
              patch('ai_providers._research_codex',return_value={'ok':1}) as cli):
            _codex_prompt('vision','system',messages,DEFAULT,emit,rules)
            request = cli.call_args.args[3]
            self.assertEqual(request['attachments'],[image])
            old,current = json.loads(request['content'])
            self.assertNotIn('14yo',old['content'])
            self.assertTrue(current['content'].endswith('本次需求：\nprivate 14yo'))
            self.assertNotIn('private',current['content'].split('本次需求：')[0])
            refs = current['attachments']
            self.assertIn('引用资料',refs[0]['text'])
            self.assertIn('1.2::petals::',refs[0]['text'])
            self.assertEqual(refs[1],{'image':1})
            for token in ('private','artist:sample','14yo'):
                self.assertNotIn(token,json.dumps(refs))
            self.assertEqual(messages,original)
            audits = [c.args[1] for c in emit.call_args_list if c.args[0]=='outbound']
            self.assertEqual([a['stage'] for a in audits],['prepared','response_received'])
            self.assertEqual((audits[0]['checked_blocks'],audits[0]['image_count'],audits[0]['remaining_blocks']),(4,1,0))
            with patch('send_filter_settings.filter_outbound_text',side_effect=lambda text,*args:text+'!'):
                with self.assertRaisesRegex(ValueError,'复检未通过'):
                    _codex_prompt('vision','system',messages,DEFAULT,emit,rules)
            cli.assert_called_once()

    def test_research_codex_declared_model_and_efforts(self):
        from ai_providers import research_codex_models
        vision = dict(slug='vision', display_name='Vision', visibility='list', input_modalities=['image'],
                      supported_reasoning_levels=[{'effort': 'low'}, 'max', 'ultra'], default_reasoning_level='low',
                      service_tiers=[{'id': 'priority'}], additional_speed_tiers=['fast'])
        catalog = dict(models=[vision, dict(vision, slug='text', input_modalities=['text']),
                               dict(vision, slug='private', visibility='hide')])
        select = dict(pid='local_codex', model='vision', chatgpt_profile_id=None,
                      reasoning=dict(DEFAULT, effort='ultra', speed='fast'))
        with (patch('ai_providers._research_codex_exe', return_value=Path('codex.exe')),
              patch('ai_providers.subprocess.run', return_value=SimpleNamespace(
                  stdout=json.dumps(catalog).encode(), returncode=0)) as run,
              patch.object(Path, 'read_text', return_value='{"answer":1}')):
            choices = research_codex_models()
            self.assertEqual([item['id'] for item in choices], ['vision'])
            self.assertEqual(choices[0]['efforts'], ['default', 'low', 'max', 'ultra'])
            self.assertEqual(choices[0]['speeds'], ['default', 'fast'])
            complete = self.api.research_session(select, DEFAULT_SEND_FILTER)
            select['model'] = 'private'
            complete('inspect', {}, {'schema': {'properties': {'answer': {}}}}, [])
            self.assertIsNone(run.call_args.kwargs['timeout'])
            args = run.call_args.args[0]
            self.assertEqual(args[args.index('--model') + 1], 'vision')
            self.assertIn('model_reasoning_effort="ultra"', args)
            self.assertIn('service_tier="fast"', args)
            with self.assertRaisesRegex(ValueError, '未列出'):
                self.api.research_session(select, DEFAULT_SEND_FILTER)
            select.update(model='vision', reasoning=dict(DEFAULT, effort='high'))
            with self.assertRaisesRegex(ValueError, '强度'):
                self.api.research_session(select, DEFAULT_SEND_FILTER)

    def test_research_codex_persistent_waits_past_180_seconds(self):
        model = dict(id='gpt-6.3-astra', modes=['default'], efforts=['default', 'persistent'], speeds=['default'])
        selection = dict(pid='local_codex', model=model['id'], chatgpt_profile_id=None,
                         reasoning=dict(DEFAULT, effort='persistent'))
        schema = {'name': 'reverse_direct', 'schema': {'properties': {'answer': {}}}}
        check = Mock()
        with (patch('ai_providers._research_codex_exe', return_value=Path('codex.exe')),
              patch('ai_providers.research_codex_models', return_value=[model]),
              patch('ai_providers.subprocess.run', side_effect=AssertionError('must poll')),
              patch('ai_providers.subprocess.Popen') as start):
            proc = start.return_value

            def wait(timeout):
                self.assertEqual(timeout, 0.25)
                self.assertEqual(check.call_count, proc.wait.call_count)
                if proc.wait.call_count <= 721:
                    raise subprocess.TimeoutExpired('codex.exe', timeout)
                kwargs = start.call_args.kwargs
                stdin, folder = kwargs['stdin'], kwargs['cwd']
                self.assertEqual(Path(stdin.name), folder / 'prompt.txt')
                self.assertIn('长提示' * 30000, stdin.read().decode('utf-8'))
                (folder / 'answer.json').write_text('{"answer":1}', encoding='utf-8')
                return 0

            proc.wait.side_effect = wait
            complete = self.api.research_session(selection, DEFAULT_SEND_FILTER, cancel_check=check)
            self.assertEqual(complete('长提示' * 30000, {}, schema, []), {'answer': 1})
        start.assert_called_once()
        self.assertIn('model_reasoning_effort="persistent"', start.call_args.args[0])
        kwargs = start.call_args.kwargs
        self.assertEqual((kwargs['stdout'], kwargs['stderr'], kwargs['creationflags']),
                         (subprocess.DEVNULL, subprocess.DEVNULL, subprocess.CREATE_NO_WINDOW))
        self.assertTrue(kwargs['stdin'].closed)
        self.assertFalse(kwargs['cwd'].exists())
        self.assertEqual(proc.wait.call_count, 722)
        self.assertEqual(check.call_count, 723)  # Each poll and once before accepting the answer.
        proc.terminate.assert_not_called()
        proc.kill.assert_not_called()

    def test_research_codex_cancel_override_kills_and_reaps_stubborn_process(self):
        selection = dict(pid='local_codex', model='Codex CLI', chatgpt_profile_id=None, reasoning={})
        default_check = Mock()
        stopped = ValueError('自动研究已停止')
        check = Mock(side_effect=[None, stopped])
        with (patch('ai_providers._research_codex_exe', return_value=Path('codex.exe')),
              patch('ai_providers.subprocess.Popen') as start):
            proc = start.return_value
            proc.wait.side_effect = [subprocess.TimeoutExpired('codex.exe', 0.25),
                                     subprocess.TimeoutExpired('codex.exe', 1), -1]
            complete = self.api.research_session(selection, DEFAULT_SEND_FILTER, cancel_check=default_check)
            with self.assertRaises(ValueError) as caught:
                complete('inspect', {}, {'schema': {'properties': {}}}, [], cancel_check=check)
        self.assertIs(caught.exception, stopped)
        default_check.assert_not_called()
        self.assertEqual(proc.method_calls, [call.wait(timeout=0.25), call.terminate(), call.wait(timeout=1),
                                             call.kill(), call.wait()])
        self.assertFalse(start.call_args.kwargs['cwd'].exists())

    def test_research_codex_wait_error_cleans_up_and_preserves_exception(self):
        from ai_providers import _research_codex
        failure = OSError('wait failed')
        with patch('ai_providers.subprocess.Popen') as start:
            proc = start.return_value
            proc.wait.side_effect = [failure, -1]
            with self.assertRaises(OSError) as caught:
                _research_codex(Path('codex.exe'), 'vision', 'inspect', dict(content='', attachments=[]),
                                {'schema': {'properties': {}}}, dict(DEFAULT, effort='max'), cancel_check=Mock())
        self.assertIs(caught.exception, failure)
        self.assertEqual(proc.method_calls, [call.wait(timeout=0.25), call.terminate(), call.wait(timeout=1)])
        self.assertFalse(start.call_args.kwargs['cwd'].exists())

    def test_research_codex_already_stopped_does_not_launch(self):
        from ai_providers import _research_codex
        stopped = ValueError('自动研究已停止')
        with patch('ai_providers.subprocess.Popen') as start, self.assertRaises(ValueError) as caught:
            _research_codex(Path('codex.exe'), 'vision', 'inspect', dict(content='', attachments=[]),
                            {'schema': {'properties': {}}}, DEFAULT, cancel_check=Mock(side_effect=stopped))
        self.assertIs(caught.exception, stopped)
        start.assert_not_called()

    def test_research_relay_request_fields(self):
        schema = {'name': 'reverse_observe', 'schema': {'properties': {'answer': {}}}}
        for protocol in ['responses', 'openai', 'claude']:
            self.api.models['relay'] = [dict(id='visual', image_input=True, endpoint_types=[protocol],
                supported_reasoning_levels=['low', 'max'], supported_reasoning_modes=['pro'],
                service_tiers=['priority', 'flex', 'fast'], capabilities=CLAUDE, max_output_tokens=2048)]
            mode, effort, speed = {'responses': ('pro', 'max', 'flex'), 'openai': ('default', 'low', 'priority'),
                                   'claude': ('adaptive', 'high', 'fast')}[protocol]
            select = dict(pid='relay', model='visual', chatgpt_profile_id=None,
                          reasoning=dict(mode=mode, effort=effort, speed=speed))
            with patch.object(self.api, '_request', side_effect=RuntimeError('captured')) as send:
                call = self.api.research_session(select, DEFAULT_SEND_FILTER)
                with patch('ai_providers.instructions_for_model', side_effect=AssertionError('editor rules')):
                    for name in ('reverse_observe', 'reverse_direct', 'reverse_polish'):
                        with self.assertRaisesRegex(RuntimeError, 'captured'):
                            call('inspect', {}, dict(schema, name=name), [])
                payload = send.call_args.args[2]
                self.assertEqual(payload['model'], 'visual')
                if protocol == 'claude':
                    self.assertEqual((payload['thinking']['type'], payload['output_config']['effort'], payload['speed']),
                                     (mode, effort, speed))
                elif protocol == 'responses':
                    self.assertEqual(payload['reasoning'], dict(mode=mode, effort=effort))
                    self.assertEqual(payload['service_tier'], speed)
                else:
                    self.assertEqual((payload['reasoning_effort'], payload['service_tier']), (effort, speed))
                    select['reasoning']['mode'] = 'pro'
                    with self.assertRaisesRegex(ValueError, '兼容协议'):
                        self.api.research_session(select, DEFAULT_SEND_FILTER)

    def test_reverse_model_command_and_account_preflight(self):
        self.api.models['relay'] = [dict(id='visual', name='Vision Work', image_input=True),
                                    dict(id='text', image_input=False), dict(id='artwork', image_input=True)]
        direct = dict(pid='relay', model='visual', chatgpt_profile_id=None, reasoning={}, direct_command='看图')
        with patch.object(self.api, '_request', side_effect=AssertionError('no network')) as send:
            for fields, message in ((dict(model=' '), '看图模型'), (dict(direct_command='  '), '填写 L1 对话指令'),
                                    (dict(model='vision-WoRk-2'), 'Work.*L2.*原自由反推'), ({}, 'Work.*其他看图模型'),
                                    (dict(pid='chatgpt'), 'ChatGPT 账号'), (dict(model='text'), '不支持图片')):
                with self.subTest(fields=fields), self.assertRaisesRegex(ValueError, message):
                    self.api.research_session({**direct, **fields}, DEFAULT_SEND_FILTER)
            for selected in (dict(direct, model='artwork'), {k:v for k,v in direct.items() if k!='direct_command'}):
                self.assertTrue(callable(self.api.research_session(selected, DEFAULT_SEND_FILTER)))
            send.assert_not_called()

    def test_reverse_score_incomplete_stream_has_no_generation_claim_or_retry(self):
        schema = {'name': 'reverse_score', 'schema': {'type': 'object'}}
        for provider in ('openai', 'responses', 'claude'):
            self.api.models['relay'] = [dict(id='opaque', endpoint_types=[provider], max_output_tokens=2048)]
            with self.subTest(provider=provider), patch('ai_providers.open_response', return_value=reply_stream(
                    provider, '{"evidence":', 'MAX_TOKENS')) as opened:
                call = self.api.research_session(dict(pid='relay', model='opaque', chatgpt_profile_id=None,
                                                      reasoning={}), DEFAULT_SEND_FILTER)
                with self.assertRaisesRegex(AIReplyError, '回复不完整') as caught:
                    call('评分', {}, schema, [])
                self.assertEqual(caught.exception.status, 'incomplete')
                self.assertNotRegex(str(caught.exception), '连续出图|未自动重发或生图|未保存版本')
                self.assertEqual(opened.call_count, 1)

    def test_research_assistant_options(self):
        self.api.models['relay'] = [dict(OPENAI, id='opaque', image_input=True)]
        options = dict(DEFAULT, mode='standard', effort='high', speed='priority')
        selection = dict(pid='relay', model='opaque', chatgpt_profile_id=None, reasoning=dict(options))
        before = self.api.model_options('relay', 'opaque')['selected']
        with patch.object(self.api, '_complete') as request:
            complete = self.api.research_session(selection, DEFAULT_SEND_FILTER)
            selection['reasoning']['speed'] = 'fast'
            complete('inspect', {}, {}, [])
            self.assertEqual(request.call_args.args[5], options)
            with self.assertRaisesRegex(ValueError, '速度'):
                self.api.research_session(selection, DEFAULT_SEND_FILTER)
            self.assertEqual(self.api.model_options('relay', 'opaque')['selected'], before)

    @patch('app.crypt', lambda data, decrypt=False: data)
    def test_recent_selections_keep_three_full_choices_across_restart(self):
        from app import Api
        api = Api(self.api.store.root)
        pid = api.ai_save_profile(dict(PROFILE, id=''))['active']
        self.assertEqual(api.ai_recent_selections(), [])
        api.ai_workspace_state('draft')

        def save(options, workspace='draft', remember=True):
            entry = dict(model='gpt-6.3-astra', options=options, profile_id=None)
            state = dict(active=pid, profiles={pid: entry})
            self.assertEqual(api.save_ai_workspace(workspace, state, remember), state)
            return dict(pid=pid, **entry)

        base = dict(mode='standard', effort='ultra', speed='default')
        ultra = save(base, remember=False)
        self.assertEqual(api.ai_recent_selections(), [ultra])
        persistent = save(dict(base, effort='persistent'), 'image:a')
        fast = save(dict(base, speed='fast'))
        self.assertEqual(api.ai_recent_selections(), [fast, persistent, ultra])
        save(base, 'image:b')
        self.assertEqual(api.ai_recent_selections(), [ultra, fast, persistent])
        pro = save(dict(base, mode='pro'))
        save(DEFAULT, 'image:b', False)
        save(DEFAULT, 'workflow:w:s')
        save(DEFAULT, 'image-naming')
        with self.assertRaisesRegex(ValueError, '工作区推理设置无效'):
            save(dict(DEFAULT, key='private', instruction='do not publish'))
        expected = [pro, ultra, fast]
        self.assertEqual(api._store.get('ai_recent_selections_v1', None), expected)
        self.assertEqual(api.ai_workspace_state('draft'), dict(active=pid, profiles={
            pid: dict(model=pro['model'], profile_id=None, options=pro['options'])}))
        reopened = Api(self.api.store.root)
        restored = reopened.bootstrap()
        self.assertEqual(restored['ai_recent_selections'], expected)
        self.assertEqual(restored['ai_switcher_recent_models'], [*expected, persistent])
        reopened.forget_ai_recent_selection(ultra)
        self.assertEqual(reopened.ai_recent_selections(), [pro, fast])
        self.assertEqual(reopened.bootstrap()['ai_switcher_recent_models'], [pro, fast, persistent])
        reopened.ai_save_profile(dict(PROFILE, id=pid, name='改名', key=''))
        self.assertEqual(reopened.ai_recent_selections(), [pro, fast])
        reopened.ai_save_profile(dict(PROFILE, id=pid, key='changed'))
        self.assertEqual(reopened.ai_recent_selections(), [])
        self.assertEqual(reopened.bootstrap()['ai_switcher_recent_models'], [])
        reopened.save_ai_workspace('draft', reopened.ai_workspace_state('draft'))
        self.assertEqual(reopened.ai_recent_selections(), [pro])
        reopened.ai_delete_profile(pid)
        self.assertEqual(reopened._store.get('ai_recent_selections_v1', None), [])
        self.assertEqual(Api(self.api.store.root).ai_recent_selections(), [])

    @patch('app.crypt', lambda data, decrypt=False: data)
    def test_recent_selections_isolate_accounts_and_exclude_signed_out_or_removed(self):
        from app import Api
        api = Api(self.api.store.root)
        client = api._chatgpt
        client.state.update(active='a', profiles=[dict(client_id=pid, access_token='private',
                                                       scopes=['chatgpt.tokens.use.direct']) for pid in ('a', 'b')])
        client._save()
        entries = []
        for account in ('a', 'b'):
            entry = dict(model='same', options={}, profile_id=account)
            api.save_ai_workspace('draft', dict(active='chatgpt', profiles={'chatgpt': entry}))
            entries.insert(0, dict(pid='chatgpt', **entry))
        self.assertEqual(Api(self.api.store.root).ai_recent_selections(), entries)
        api.chatgpt_sign_out('b')
        self.assertEqual(api._store.get('ai_recent_selections_v1', None), entries[1:])
        api.save_ai_workspace('draft', dict(active='chatgpt', profiles={'chatgpt': entry}))
        self.assertEqual(api.ai_recent_selections(), entries[1:])
        client.state['profiles'].pop(0)
        self.assertEqual(api.ai_recent_selections(), [])

    def test_workspace_repairs_legacy_profiles_before_overlay_and_passive_save(self):
        from app import Api
        from chat_sessions import workspace_key
        api = Api(self.api.store.root)
        api._ai.config['profiles'] = [self.profile, dict(self.profile, id='incomplete')]
        api._chatgpt.state.update(active='ok', profiles=[dict(client_id='ok')])
        wid = 'image:repair'
        key = workspace_key('ai_workspace_state_v1:', wid)
        old = dict(active='removed', profiles={
            'removed': dict(model='deleted'), 'incomplete': {'options': DEFAULT},
            'relay': dict(model='keep', options=['wrong']),
            'chatgpt': dict(model='private', options=DEFAULT, profile_id='gone'),
            'local_codex': None})
        clean = dict(active='chatgpt', profiles={'relay': dict(model='keep', options={}, profile_id=None)})
        api._store.put(key, old)
        api._store.put('ai_quick_tools_v1', dict(instructions=[], default_preset='old', presets=[
            dict(id='old', selection=dict(pid='removed', model='x', options={}, profile_id=None),
                 instruction='不要继承已删除连接的指令')]))
        for stale in ({}, 'gone', {'pid': 'relay'}, {'pid': 'chatgpt', 'profile_id': 'gone', 'model': 'x'}):
            api._store.put('ai_last_image_selection_v1', stale)
            self.assertEqual(api.ai_workspace_state(wid), clean)
            self.assertEqual(api.ai_default_instruction(wid), '')
        self.assertEqual(api._store.get(key, None), clean)
        self.assertEqual(api.save_ai_workspace(wid, old, False), clean)
        self.assertEqual(api.ai_workspace_state('draft')['active'], 'chatgpt')
        api._store.put('ai_recent_selections_v1', [None, {}, {'pid': 'chatgpt', 'model': 'x'}, 'bad'])
        self.assertEqual(api.ai_recent_selections(), [])
        for damaged in ([None], {'active': [], 'profiles': 'legacy'}, {'active': 'chatgpt', 'profiles': {}}):
            api._store.put(key, damaged)
            self.assertEqual(api.ai_workspace_state(wid), dict(active='chatgpt', profiles={}))
        for options in (None, {'mode': []}, dict(DEFAULT, effort=42), dict(DEFAULT, key='private')):
            api._store.put(key, dict(active='relay', profiles={'relay': dict(model='keep', options=options)}))
            self.assertEqual(api.ai_workspace_state(wid)['profiles']['relay'], clean['profiles']['relay'])
        api._store.put('ai_last_image_selection_v1', dict(pid='local_codex', model='vision', options=DEFAULT))
        self.assertEqual(api.ai_workspace_state(wid)['active'], 'local_codex')
        self.assertEqual(api._store.get(key, None)['active'], 'relay')
        self.assertEqual(api.ai_workspace_state('image-naming')['profiles'], {})

    def test_workspace_first_migration_and_model_picker_ignore_broken_legacy_settings(self):
        from app import Api
        api = Api(self.api.store.root)
        api._ai.config['profiles'] = [self.profile]
        client = api._chatgpt
        client.state.update(active='a', profiles=[{'client_id': 'a'}])
        client.models['a'] = [dict(slug='sky', modes=['default'], efforts=['default'], speeds=['default'])]
        api._store.put('chatgpt_models_selected', {'a': ['invalid']})
        api._store.put('chatgpt_reasoning_selected', {'a': ['old'], 'b': {'other': DEFAULT}})
        api._store.put('ai_model_options:relay', ['legacy'])
        profiles = api.ai_workspace_state('draft')['profiles']
        self.assertEqual(profiles['chatgpt'], dict(model='', profile_id='a', options={}))
        self.assertEqual(profiles['relay'], dict(model='opaque', profile_id=None, options={}))
        self.assertEqual(api.chatgpt_status('a')['reasoning'], {})
        for pid, model in (('chatgpt', 'sky'), ('relay', 'opaque')):
            self.assertEqual(api.ai_model_options(pid, model)['selected'], DEFAULT)
            self.assertEqual(api.ai_set_options(pid, model, DEFAULT)['selected'], DEFAULT)
        self.assertEqual(api._store.get('chatgpt_reasoning_selected', None),
                         {'a': {'sky': DEFAULT}, 'b': {'other': DEFAULT}})
        self.assertEqual(api.chatgpt_status('a')['model'], 'sky')

    def test_image_choice_follows_switches_without_moving_chats(self):
        from app import Api
        api = Api(self.api.store.root)
        api._ai.config['profiles'] = [self.profile]
        api.ai_workspace_state('draft')
        def state(pid, model):
            return {'active': pid, 'profiles': {pid: dict(model=model, options=DEFAULT, profile_id=None)}}
        old = state('relay', 'a')
        api.save_ai_workspace('draft', old)
        api.save_ai_workspace('image:b', old)
        latest = state('local_codex', 'fixture')
        api.save_ai_workspace('image:a', latest)
        api.save_ai_workspace('image:b', old, False)
        api.save_ai_workspace('image-naming', old)
        api.save_ai_workspace('workflow:w:s', old)
        for wid in ['image:b', 'image:c']:
            selected = api.ai_workspace_state(wid)
            self.assertEqual(selected['active'], 'local_codex')
            self.assertEqual(selected['profiles']['local_codex'], latest['profiles']['local_codex'])
        for wid in ['draft', 'image-naming', 'workflow:w:s']:
            self.assertEqual(api.ai_workspace_state(wid), old)
        self.assertEqual(Api(self.api.store.root).ai_workspace_state('image:new')['active'], 'local_codex')
        self.assertNotEqual(api.ai_conversations('local_codex', 'image:a')['active'],
                            api.ai_conversations('local_codex', 'image:b')['active'])

    def test_codex_prompt_bridge(self):
        from app import Api, DEFAULT as draft
        api = Api(self.api.store.root)
        pid, wid = 'local_codex', 'image:sample'
        cid = api.ai_conversations(pid, wid)['active']
        note = api._attachments.add('color.txt', b'teal', wid, pid, cid)
        context = dict(positive='sky', negative='', characters=[], readonly={}, story=None, character_limit=6)
        model = dict(id='vision', name='Vision', modes=['default'], efforts=['default', 'high'], speeds=['default'])
        reply = dict(status='ok', message='', positive='teal sky', negative='noise',
                     core=dict(positive=None, negative=None), characters=[])
        with (patch('ai_providers.research_codex_models', return_value=[model]),
              patch('ai_providers._research_codex_exe', return_value=Path('codex.exe')),
              patch('ai_providers._research_codex', return_value=reply) as complete):
            self.assertTrue(api.ai_model_options(pid, 'vision')['image_input'])
            with self.assertRaisesRegex(ValueError, '不支持所选速度'):
                api.ai_ask(pid, 'adjust', 'vision', context, dict(DEFAULT, speed='fast'), [], 'bad',
                           budget_draft=draft, conversation_id=cid, workspace_id=wid)
            complete.assert_not_called()
            result = api.ai_ask(pid, 'adjust', 'vision', context, dict(DEFAULT, effort='high'), [note['id']], 'ok',
                                budget_draft=draft, conversation_id=cid, workspace_id=wid)
        self.assertEqual(result['prompts']['positive'], 'teal sky')
        _, name, _, message, schema, options = complete.call_args.args
        self.assertEqual((name, schema['name'], options['effort']), ('vision', 'novelai_prompts', 'high'))
        self.assertIn('teal', message['content'])
        self.assertEqual(message['attachments'], [])
        self.assertEqual(len(api.ai_history(pid, wid)), 2)
        self.assertFalse(api.ai_history(pid, 'image:other'))
        check = complete.call_args.kwargs['cancel_check']
        check()
        api._research_closing = True
        with self.assertRaisesRegex(ValueError, '已停止'):
            check()

    def test_workspace_migration_shortcuts_and_account_lock_order(self):
        from app import Api
        api = Api(self.api.store.root)
        client = api._chatgpt
        client.state.update(active='local', profiles=[{'client_id': 'local'}])
        client.models['local'] = [dict(slug='fixture', modes=['default'], efforts=['default'], speeds=['default'])]
        selection = dict(pid='chatgpt', profile_id='local', model='fixture', options=DEFAULT)
        held = []

        class RankedLock:
            def __init__(self, rank):
                self.rank = rank

            def __enter__(self):
                if any(level > self.rank for level in held):
                    raise AssertionError(f'inverted lock acquisition: {held} -> {self.rank}')
                held.append(self.rank)

            def __exit__(self, *args):
                held.pop()

        api._ai.lock, client.lock, api._store.lock = map(RankedLock, (1, 2, 3))
        item = api.save_ai_shortcut('workspace', selection, 'fixture prompt')['presets'][0]
        applied = api.apply_ai_shortcut(item['id'], 'image:first')
        self.assertEqual(applied['state']['profiles']['chatgpt']['profile_id'], 'local')
        inherited = api.ai_workspace_state('image:second')
        self.assertEqual(inherited, applied['state'])
        self.assertEqual(api.ai_default_instruction('image:second'), 'fixture prompt')
        client.set_reasoning('fixture', DEFAULT)
        self.assertEqual(client.public_state()['model'], 'fixture')
        self.assertEqual(held, [])

    def complete(self, info=None, detail=None, profile=None):
        profile = profile or self.profile
        self.api.models['relay'] = [] if info is None else [dict(id='opaque', **info)]
        calls = []
        def request(actual, path, payload=None, *args, **kwargs):
            calls.append((actual, path, payload))
            if payload is None:
                if isinstance(detail, Exception):
                    raise detail
                return detail
            return '{"ok":true}'
        with patch.object(self.api, '_request', side_effect=request):
            output = self.api._complete(profile, 'opaque', 'system', [{'role':'user', 'content':'hello'}],
                                        {'name':'transport_fixture', 'schema':{'type':'object'}}, DEFAULT)
        self.assertEqual(output, {'ok': True})
        return calls

    def test_resolver_is_compatibility_alias_and_pure(self):
        self.assertIs(model_request_profile, resolve_auto_profile)
        metadata = {'endpoint_types':['anthropic']}
        before = copy.deepcopy((self.profile, metadata))
        self.assertEqual(resolve_auto_profile(self.profile, metadata)['provider'], 'claude')
        self.assertEqual((self.profile, metadata), before)

    def test_all_endpoint_aliases_and_fields(self):
        for provider, aliases in (
                ('responses', ('openai-response','responses','openai_response')),
                ('compatible', ('openai','chat','chat/completions','openai-chat')),
                ('claude', ('anthropic','claude','messages','claude-messages'))):
            for field in ('supported_endpoint_types','endpoint_types'):
                for alias in aliases:
                    with self.subTest(provider=provider, field=field, alias=alias):
                        self.assertEqual(resolve_auto_profile(self.profile, {field:[' ', '  '+alias.upper()+' ' ]})['provider'], provider)

    def test_endpoint_precedence(self):
        for endpoints, provider in ((['anthropic','openai','responses'],'responses'),
                                    (['anthropic','openai'],'compatible'), (['unknown','claude'],'claude')):
            with self.subTest(endpoints=endpoints):
                self.assertEqual(resolve_auto_profile(self.profile, {'endpoint_types':endpoints})['provider'], provider)
        self.assertEqual(resolve_auto_profile(self.profile, {'supported_endpoint_types':None, 'endpoint_types':['chat']})['provider'], 'compatible')
        self.assertIs(resolve_auto_profile(self.profile, {'supported_endpoint_types':['responses'], 'endpoint_types':['claude']}), self.profile)

    def test_invalid_endpoint_declarations(self):
        for field in ('supported_endpoint_types','endpoint_types'):
            for value in ('openai', {}, 1, True, ['openai', None], [3]):
                with self.subTest(field=field, value=value), self.assertRaisesRegex(ValueError, '^模型接口声明的协议列表格式无效$'):
                    resolve_auto_profile(self.profile, {field:value})

    def test_unknown_and_empty_endpoint_declarations(self):
        with self.assertRaisesRegex(ValueError, '^当前模型声明的协议不受支持，请改选服务商对应连接协议$'):
            resolve_auto_profile(self.profile, {'endpoint_types':['unknown']})
        for value in ([], [' ', '\t']):
            self.assertIs(resolve_auto_profile(self.profile, {'endpoint_types':value, 'capabilities':CLAUDE}), self.profile)

    def test_presets_and_manual_overrides_without_catalog_probes(self):
        from image_naming import title_schema
        self.assertEqual(set(PRESETS), set(('openai gemini claude grok openrouter groq mistral together fireworks '
                                             'deepseek siliconflow dashscope volcengine zhipu moonshot minimax '
                                             'ollama lmstudio azure responses compatible').split()))
        self.assertEqual([PRESETS[k]['base_url'] for k in ('responses', 'compatible')], ['', ''])
        for provider, preset in PRESETS.items():
            if provider in ('responses', 'compatible', 'azure'):
                continue
            with self.subTest(provider=provider):
                form = dict(PROFILE, id='', provider=provider, base_url=preset['base_url'], protocol=preset['protocol'])
                profile = self.api._validated_profile(form)
                with patch.object(self.api, '_request', return_value='{"title":"月夜"}') as send:
                    self.api._complete(profile, 'opaque', 'JSON', [], title_schema(), DEFAULT)
                send.assert_called_once()
                path = {'openai': '/responses', 'claude': '/messages'}.get(provider, '/chat/completions')
                self.assertEqual(send.call_args.args[1], path)
        self.api.models['relay'] = [dict(id='opaque', endpoint_types=['gemini'])]
        for protocol, path in (('openai_chat','/chat/completions'), ('openai_responses','/responses'),
                               ('anthropic','/messages'), ('gemini','/models/opaque:generateContent'),
                               ('azure_openai','/chat/completions')):
            profile = dict(PROFILE, protocol=protocol)
            with self.subTest(protocol=protocol), patch.object(self.api, '_request', return_value='{}') as send:
                self.api._complete(profile, 'opaque', 'JSON', [], title_schema(), DEFAULT)
                send.assert_called_once()
                self.assertEqual(send.call_args.args[1], path)
        for suffix, protocol in (('chat/completions','openai_chat'),('responses','openai_responses'),
                                 ('messages','anthropic'),('models/example:generateContent','gemini')):
            saved = self.api._validated_profile(dict(PROFILE, protocol='auto', base_url=PROFILE['base_url']+'/'+suffix))
            self.assertEqual((saved['base_url'], saved['protocol']), (PROFILE['base_url'], protocol))

    def test_legacy_account_round_trip_secret_headers_and_injection(self):
        self.api._save()
        old = self.api.path.read_bytes()
        client = AIProviders(self.api.store, self.api.protect, None)
        self.assertEqual(client._profile('relay'), PROFILE)
        self.assertEqual(client.path.read_bytes(), old)
        headers = {'api-key':'extra-secret', 'X-Custom-Auth':'custom-secret', 'X-Service':'offline-key-suffix',
                   'HTTP-Referer':'https://example.invalid', 'X-Title':'AI'}
        state = client.save_profile(dict(PROFILE, key='', protocol='openai_chat', extra_headers=json.dumps(headers)))
        self.assertTrue(state['profiles'][0]['has_extra_headers'])
        self.assertNotRegex(json.dumps(state), 'offline-key|custom-secret|extra-secret')
        client = AIProviders(self.api.store, self.api.protect, None)
        client.save_profile(dict(PROFILE, key='', name='已改名'))
        self.assertEqual(client._profile('relay'), dict(PROFILE, name='已改名', protocol='openai_chat', extra_headers=headers))
        with patch('ai_providers.open_response', return_value=io.BytesIO(b'[{"id":"AI-model"}]')) as opened:
            self.assertEqual(client.list_models('relay')[0]['id'], 'AI-model')
        sent = dict(opened.call_args.args[0].header_items())
        for name, value in headers.items():
            self.assertEqual(sent[name.capitalize()], value)
        error = urllib.error.HTTPError(PROFILE['base_url'], 401, '', {}, io.BytesIO(b'custom-secret extra-secret offline-key offline-key-suffix'))
        with patch('ai_providers.open_response', side_effect=error), self.assertRaises(ValueError) as caught:
            client.list_models('relay')
        self.assertNotRegex(str(caught.exception), 'secret|offline-key|suffix')
        for bad in ('[]', '{', None, '{"X":"a","X":"b"}', {'X':3}, {'x':'a','X':'b'}, {'host':'spoof'}, {'Content-Length':'0'},
                    {'A B':'c'}, {'X\r\n':'attack'}, {'X':'test\r\nExtra: yes'}, {'X':'a\0b'}, {'X':'a\x7f'}):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, '请求头'):
                client.save_profile(dict(PROFILE, extra_headers=bad))
        with self.assertRaisesRegex(ValueError, '协议'):
            client.save_profile(dict(PROFILE, protocol='other'))
        self.assertEqual(client._validated_profile(dict(PROFILE, base_url='https://new.invalid/v1'))['extra_headers'], {})
        self.assertEqual(client._validated_profile(dict(PROFILE, extra_headers={}))['extra_headers'], {})

    def test_loopback_keyless_catalog_probe_and_chat(self):
        from image_naming import title_schema
        for provider, host in (('ollama','127.0.0.1:11434'), ('lmstudio','127.0.0.1:1234'), ('compatible','localhost:8080')):
            form = dict(PROFILE, id='', provider=provider, base_url='http://'+host+'/v1', key='')
            bodies = [io.BytesIO(b'{"data":[{"id":"local"}]}') for _ in range(2)]
            with self.subTest(provider=provider), patch('ai_providers.open_response', side_effect=[
                    *bodies, reply_stream('chat', '{"title":"test"}', 'stop')]) as opened:
                self.assertEqual(self.api.ai_test_profile(form)['sample_models'], ['local'])
                pid = self.api.save_profile(form)['active']
                self.assertEqual(self.api.list_models(pid)[0]['id'], 'local')
                self.api._complete(self.api._profile(pid), 'local', 'JSON', [], title_schema(), DEFAULT)
                self.assertEqual(opened.call_count, 3)
                for call in opened.call_args_list:
                    self.assertFalse(call.args[0].has_header('Authorization'))
                self.assertEqual(opened.call_args.args[0].full_url, form['base_url']+'/chat/completions')
            with self.assertRaisesRegex(ValueError, 'Key'):
                self.api.save_profile(dict(form, base_url='https://localhost.invalid/v1'))
        with self.assertRaisesRegex(ValueError, 'Key'):
            self.api.save_profile(dict(form, provider='openai'))

    def test_azure_deployment_and_v1_transport(self):
        from image_naming import title_schema
        root = 'https://sample.openai.azure.com/openai'
        for base, version in (('/deployments/demo', '?api-version=2024-10-21'),
                              ('/deployments/demo/chat/completions?api-version=2025-01-01-preview', '?api-version=2025-01-01-preview'),
                              ('/v1', '')):
            form = dict(PROFILE, id='', provider='azure', protocol='azure_openai', base_url=root+base)
            profile = self.api._validated_profile(form)
            with self.subTest(base=base), patch('ai_providers.open_response', side_effect=[
                    io.BytesIO(b'{"data":[{"id":"demo"}]}'), reply_stream('chat','{}','stop')]) as opened:
                self.assertTrue(self.api.ai_test_profile(form)['ok'])
                self.api._complete(profile, 'demo', 'JSON', [], title_schema(), DEFAULT)
            get, post = (c.args[0] for c in opened.call_args_list)
            self.assertEqual(get.full_url, root + ('/v1' if not version else '') + '/models' + version)
            self.assertEqual(post.full_url, root + ('/v1' if not version else '/deployments/demo') + '/chat/completions' + version)
            for request in (get, post):
                self.assertEqual(request.get_header('Api-key'), 'offline-key')
                self.assertFalse(request.has_header('Authorization'))
        with self.assertRaises(ValueError):
            self.api.save_profile(dict(form, base_url=root+'/v1?api-version=latest&other=private'))

    def test_native_gemini_auto_vision_filter_thinking_and_retry(self):
        from image_naming import title_schema
        for model, thinking in (('gemini-2.5-flash', {'thinkingBudget':0}),
                                ('gemini-2.5-pro', {'thinkingBudget':128}),
                                ('gemini-3-flash', {'thinkingLevel':'minimal'}),
                                ('gemini-3-pro', {'thinkingLevel':'low'})):
            self.api.models['relay'] = [dict(id=model, supportedGenerationMethods=['generateContent'])]
            messages = [dict(role='assistant', content='past'), dict(role='user', content='child, adult',
                        attachments=[dict(kind='image',mime='image/jpeg',data='YWJj')])]
            def response(reason, text):
                return io.BytesIO(json.dumps({'candidates':[{'finishReason':reason, 'content':{'parts':[
                    {'text':'internal','thought':True}, {'text':text}]}}]}).encode())
            with self.subTest(model=model), patch('ai_providers.open_response', side_effect=[
                    response('MAX_TOKENS','{"title":'),response('STOP','{"title":"测试"}')]) as opened:
                result = self.api._complete(self.profile, model, '指令', messages, title_schema(), dict(DEFAULT, effort='high'),
                                            send_filter=dict(DEFAULT_SEND_FILTER, enabled=True))
                self.assertEqual(result, {'title':'测试'})
                first, retry = (c.args[0] for c in opened.call_args_list)
                self.assertEqual(first.full_url, PROFILE['base_url']+'/models/'+model+':generateContent')
                self.assertEqual(first.get_header('X-goog-api-key'), PROFILE['key'])
                body = json.loads(first.data)
                self.assertEqual(body['generationConfig']['thinkingConfig'], thinking)
                self.assertEqual(body['generationConfig']['maxOutputTokens'], 160)
                self.assertGreater(json.loads(retry.data)['generationConfig']['maxOutputTokens'], 160)
                self.assertEqual(body['contents'][0]['role'], 'model')
                self.assertNotIn('child', json.dumps(body))
                self.assertIn('adult', json.dumps(body))
                self.assertEqual(body['contents'][1]['parts'][1], {'inlineData':{'mimeType':'image/jpeg','data':'YWJj'}})
        profile = self.api._validated_profile(dict(PROFILE, provider='gemini', protocol='auto',
            base_url='https://generativelanguage.googleapis.com/v1beta/models'))
        self.assertEqual(resolve_auto_profile(profile, {})['protocol'], 'gemini')
        self.assertEqual(resolve_auto_profile(self.profile, {'endpoint_types':['gemini']})['protocol'], 'gemini')

    def test_image_task_budgets_no_dialog_settings_or_duplicate_folders(self):
        from image_naming import title_schema, organization_schema, character_sort_schema
        high = {'mode':'enabled','effort':'high','speed':'priority'}
        for schema, limit in ((title_schema(),160), (organization_schema(),240), (character_sort_schema(),240)):
            for provider, model, params, expected in (
                    ('openai','gpt-5',{}, {'reasoning':{'effort':'minimal'}}),
                    ('openai','id',{'supported_reasoning_levels':['high','low','none']}, {'reasoning':{'effort':'none'}}),
                    ('deepseek','deepseek-v4-pro',{}, {'thinking':{'type':'disabled'}}),
                    ('claude','claude-sonnet-4',{'capabilities':CLAUDE}, {'thinking':{'type':'disabled'}}),
                    ('gemini','gemini-2.5-flash',{}, {'reasoning_effort':'none'}),
                    ('gemini','gemini-3-flash',{}, {'reasoning_effort':'minimal'}),
                    ('gemini','gemini-3-pro',{}, {'reasoning_effort':'low'})):
                profile = dict(PROFILE, provider=provider)
                self.api.models['relay'] = [dict(id=model, max_output_tokens=8192, **params)]
                with self.subTest(schema=schema['name'],provider=provider), patch.object(self.api, '_request', return_value='{}') as send:
                    self.api._complete(profile, model, 'JSON', [], schema, high)
                    send.assert_called_once()
                    payload = send.call_args.args[2]
                    self.assertEqual(payload['max_output_tokens' if provider=='openai' else 'max_tokens'], limit)
                    self.assertNotIn('high', json.dumps(payload))
                    self.assertNotIn('priority', json.dumps(payload))
                    for key, value in expected.items():
                        self.assertEqual(payload[key], value)
        self.assertEqual(high, {'mode':'enabled','effort':'high','speed':'priority'})
        folders = [f'类别{i}' for i in range(100)] + ['主角']
        self.profile.update(provider='deepseek')
        with patch.object(self.api, '_request', return_value='{"title":"月夜","folder":"主角","characters":["主角"]}') as send:
            self.api.name_image('relay','角色1(主角)',[],'deepseek-v4-pro',high,'r',folders=folders,naming_folders=folders)
        messages = send.call_args.args[2]['messages']
        text = messages[1]['content'][0]['text']
        self.assertEqual(text.count('类别'), 23)
        self.assertIn('"主角"', text)
        self.assertNotIn('Return JSON matching', messages[0]['content'])

    def test_image_budget_retries_keep_the_declared_ceiling_and_never_retry_auth(self):
        from image_naming import title_schema
        self.profile.update(provider='deepseek')
        self.api.models['relay'] = [dict(id='deepseek-v4-pro', max_output_tokens=4096)]
        def run():
            return self.api._complete(self.profile, 'deepseek-v4-pro', 'JSON',
                                      [{'role':'user','content':'月夜'}], title_schema(), DEFAULT)
        for status in (401, 429):
            error = urllib.error.HTTPError(PROFILE['base_url'], status, '', {}, io.BytesIO(b'auth'))
            with patch('ai_providers.open_response', side_effect=error) as opened, self.assertRaises(ValueError):
                run()
            opened.assert_called_once()
        error = urllib.error.HTTPError(PROFILE['base_url'], 400, '', {}, io.BytesIO(b'thinking'))
        with patch('ai_providers.open_response', side_effect=[error, reply_stream('chat', '{"title":', 'length'),
                reply_stream('chat', '{"title":"月夜"}', 'stop')]) as opened:
            self.assertEqual(run(), {'title':'月夜'})
        requests = [json.loads(c.args[0].data) for c in opened.call_args_list]
        self.assertEqual([p['max_tokens'] for p in requests], [160,160,4096])
        self.assertNotIn('thinking', requests[1])
        self.assertNotIn('thinking', requests[2])

    def test_subscription_image_naming_minimum_effort_and_retry(self):
        client = self.api.chatgpt = ChatGPTClient(self.api.store, lambda data: data)
        client.state.update(active='account', profiles=[dict(client_id='account')])
        client.models['account'] = [dict(slug='model', modes=['default'], efforts=['default','minimal','high'], speeds=['default'])]
        with patch.object(client, '_token', return_value='offline') as token, patch.object(client, '_open', side_effect=[
                reply_stream('responses', '{"title":','max_output_tokens'), conversation_stream('{"title":"湖畔"}')]) as send:
            result = self.api.name_image('chatgpt','场景: lake',[],'model',dict(DEFAULT,effort='high'),'name', 'account')
            self.assertEqual(result, '湖畔')
            token.assert_called_with('account')
            first, retry = (c.args[1] for c in send.call_args_list)
            self.assertEqual(first['max_output_tokens'], 160)
            self.assertEqual(first['reasoning'], {'effort':'minimal'})
            self.assertGreater(retry['max_output_tokens'], 160)

    def test_manual_protocols_are_never_overridden(self):
        for provider in ('compatible','claude','grok','deepseek'):
            profile = dict(self.profile, provider=provider)
            with self.subTest(provider=provider):
                self.assertIs(resolve_auto_profile(profile, {'endpoint_types':123, 'capabilities':CLAUDE}), profile)

    def test_structured_claude_fallback_without_name_guessing(self):
        for field in (None, 'endpoint_types', 'supported_endpoint_types'):
            metadata = {'capabilities':CLAUDE}
            if field:
                metadata[field] = None
            self.assertEqual(resolve_auto_profile(self.profile, metadata)['provider'], 'claude')
        for metadata in ({}, {'name':'claude-opus-5'}, {'capabilities':{'vision':True}},
                         {'capabilities':{'thinking':True}}, {'capabilities':[]},
                         {'capabilities':CLAUDE, 'supported_reasoning_levels':[]},
                         {'capabilities':CLAUDE, 'supported_reasoning_modes':['standard']}):
            with self.subTest(metadata=metadata):
                self.assertIs(resolve_auto_profile(self.profile, metadata), self.profile)

    def test_heju_contract_is_exact(self):
        for host in ('www.hejuapi.com','hejuapi.com','hk.hejuapi.com','origin.hejuapi.com'):
            self.assertTrue(is_heju_auto(dict(self.profile, base_url='https://'+host+'/v1')))
            self.assertFalse(is_heju_auto(dict(self.profile, provider='compatible', base_url='https://'+host+'/v1')))
        for host in ('relay.example.com','evilhejuapi.com','hejuapi.com.evil.invalid','other.hejuapi.com'):
            self.assertFalse(is_heju_auto(dict(self.profile, base_url='https://'+host+'/v1')))

    def test_three_catalog_envelopes(self):
        items = [{'id':'opaque'}]
        for response in ({'data':items}, {'models':items}, items):
            with self.subTest(response=response):
                self.assertEqual(self.catalog(response)[0]['id'], 'opaque')

    def test_catalog_names_and_ids(self):
        result = self.catalog({'models':[{'name':'models/foo'}, {'id':'models/bar','name':'models/other'},
                                        {'name':'plain'}, {'id':'id','display_name':'Label'}]})
        self.assertEqual([m['id'] for m in result], ['foo','models/bar','plain','id'])
        self.assertEqual(result[-1]['name'], 'Label')

    def test_gemini_urls_and_read_only_model_probe(self):
        from ai_providers import _normalize_gemini_url
        origin = 'https://generativelanguage.googleapis.com'
        canonical = origin + '/v1beta/openai'
        self.assertEqual(PRESETS['gemini']['base_url'], canonical)
        for path in ('', '/v1', '/v1beta', '/v1/models', '/v1beta/models', '/v1/openai/models',
                     '/v1beta/openai', '/v1beta/openai/models', '/v1beta/openai/chat/completions/'):
            form = dict(PROFILE, id='', provider='gemini', base_url=origin + path)
            body = io.BytesIO(b'{"models":[{"name":"models/gemma-3"},{"id":"models/gemini-3-pro"},{"id":"aqa"}]}')
            with self.subTest(path=path), patch('ai_providers.open_response', return_value=body) as opened:
                self.assertEqual(_normalize_gemini_url(origin + path, 'gemini'), canonical)
                report = self.api.ai_test_profile(form)
                opened.assert_called_once()
                request = opened.call_args.args[0]
                self.assertEqual((request.get_method(), request.full_url), ('GET', canonical + '/models'))
                self.assertTrue(report['ok'] and report['image_input'])
                self.assertEqual(report['sample_models'], ['gemini-3-pro', 'gemma-3'])
                self.assertEqual(report['model_count'], 2)
        self.assertEqual(self.api.models, {})
        self.assertFalse(self.api.path.exists())
        for base in (PROFILE['base_url'], origin + '.invalid/v1'):
            self.assertEqual(self.api._validated_profile(dict(PROFILE, provider='gemini', base_url=base))['base_url'], base)

    def test_gemini_catalog_filter_order_and_explicit_vision(self):
        rejected = ['embedding-001', 'text-embedding-004', 'gemini-embedding-001', 'aqa', 'imagen-4',
                    'veo-3.1', 'lyria-2', 'gemini-2.5-flash-preview-tts', 'gemini-2.5-flash-native-audio',
                    'chirp-3', 'learnlm-1.5-pro-experimental']
        items = [{'id': 'models/' + name} for name in rejected] + [
            {'id': 'models/gemma-3'}, {'name': 'models/gemini-2.0-flash', 'vision': False},
            {'id': 'models/gemini-2.5-pro', 'outputTokenLimit': 8192},
            {'id': 'models/gemini-3-flash'}, {'id': 'models/gemini-4-flash'},
            {'id': 'models/gemini-4-pro', 'displayName': 'Gemini 4 Pro'},
            {'id': 'models/gemini-3-pro', 'input_modalities': ['text']},
            {'id': 'models/gemma-4', 'supports_image_input': True}]
        for provider, url in [('gemini', PROFILE['base_url']), ('compatible', PRESETS['gemini']['base_url'])]:
            with self.subTest(provider=provider):
                self.profile.update(provider=provider, base_url=url)
                rows = self.catalog({'data': items})
                self.assertEqual([m['id'] for m in rows], ['gemini-4-pro', 'gemini-4-flash', 'gemini-3-pro',
                                 'gemini-3-flash', 'gemini-2.5-pro', 'gemini-2.0-flash', 'gemma-3', 'gemma-4'])
                self.assertEqual(rows[0]['name'], 'Gemini 4 Pro')
                self.assertEqual(rows[4]['max_output_tokens'], 8192)
                self.assertEqual([m['image_input'] for m in rows], [True, True, False, True, True, False, None, True])
        self.profile.update(provider='compatible', base_url='https://generativelanguage.googleapis.com.invalid/v1')
        rows = self.catalog([{'id': 'models/bar'}, {'id': 'embedding-001'}, {'id': 'google/gemini-3-pro'}])
        self.assertEqual([m['id'] for m in rows], ['models/bar', 'embedding-001', 'google/gemini-3-pro'])
        self.assertTrue(rows[-1]['image_input'])

    def test_gemini_thinking_levels_and_default_payload(self):
        for provider, model in [('gemini', 'gemini-2.5-flash'), ('gemini', 'gemini-3.1-pro-preview'),
                                ('gemini', 'gemini-4-pro'), ('gemini', 'gemini-2.0-flash-thinking-exp'),
                                ('compatible', 'google/gemini-3-flash')]:
            profile = dict(PROFILE, provider=provider)
            with self.subTest(model=model):
                self.assertEqual(external_capabilities(profile, model, {})['efforts'], ['default','low','medium','high'])
                for levels in ([], ['low', 'high']):
                    caps = external_capabilities(profile, model, {'supported_reasoning_levels': levels})
                    self.assertEqual(caps['efforts'], ['default', *levels])
                with patch('ai_providers.open_response', side_effect=[
                        reply_stream('chat', '{"cut":', 'length'), reply_stream('chat', '{"ok":true}', 'stop')]) as opened:
                    self.api._complete(profile, model, 'system', [{'role':'user','content':'test'}], response_schema(), DEFAULT)
                self.assertEqual(opened.call_count, 2)
                for sent in opened.call_args_list:
                    self.assertNotIn('reasoning_effort', json.loads(sent.args[0].data))
        self.profile.update(provider='gemini')
        for model in ('gemma-3', 'gemini-2.0-flash', 'gemini-30-pro', 'gemini-2.50', 'gemini-2.5-flash-tts', 'other'):
            with self.subTest(model=model):
                self.assertEqual(self.api.model_options('relay', model)['efforts'], ['default'])
                with self.assertRaisesRegex(ValueError, '思考强度'):
                    self.api._selected_options('relay', model, dict(DEFAULT, effort='high'))

    def test_gemini_official_auto_uses_chat_and_respects_explicit_levels(self):
        self.profile['base_url'] = PRESETS['gemini']['base_url']
        model = 'gemini-3-pro'
        self.assertTrue(self.api.image_input_support('relay', model))
        self.assertIsNone(self.api.image_input_support('relay', 'gemma-3'))
        self.catalog([{'id':'models/' + model, 'supported_reasoning_levels':['high']}])
        options = self.api.model_options('relay', model)
        self.assertEqual((options['protocol'], options['efforts']), ('gemini', ['default','high']))
        with patch('ai_providers.open_response', side_effect=[
                reply_stream('chat', '{"cut":', 'length'), reply_stream('chat', '{}', 'stop')]) as opened:
            self.api._complete(self.profile, model, 'system', [{'role':'user','content':'test'}],
                               response_schema(), dict(DEFAULT, effort='high'))
        requests = [c.args[0] for c in opened.call_args_list]
        self.assertEqual([r.full_url for r in requests], [self.profile['base_url'] + '/chat/completions'] * 2)
        self.assertEqual([json.loads(r.data).get('reasoning_effort') for r in requests], ['high', None])

    def test_gemini_chat_schema_fallback_on_official_and_relay_preserves_image(self):
        schema = response_schema()
        messages = [dict(role='user', content='看图', attachments=[dict(kind='image', mime='image/png', data='YWJj')])]
        before = copy.deepcopy((schema, messages))
        for provider, model in [('gemini', 'gemini-4-pro'), ('compatible', 'google/gemini-3-flash'),
                                ('responses', 'models/gemini-2.5-pro')]:
            profile = dict(PROFILE, provider=provider)
            if provider == 'gemini':
                profile['base_url'] = PRESETS['gemini']['base_url']
            self.api.models['relay'] = [dict(id=model, endpoint_types=['openai'], max_output_tokens=8192)]
            failures = [urllib.error.HTTPError(profile['base_url'], code, 'invalid', {}, io.BytesIO(msg))
                        for code, msg in [(400, b'strict'), (422, b'reasoning_effort'), (400, b'json_schema')]]
            stream = event_stream({'choices':[{'delta': {'reasoning_content': '观察'}}]},
                                  {'choices':[{'delta': {'content':'{"ok":true}'}, 'finish_reason':'stop'}]})
            events = []
            with self.subTest(provider=provider), patch('ai_providers.open_response', side_effect=[*failures, stream]) as opened:
                answer = self.api._complete(profile, model, 'system', messages, schema, dict(DEFAULT, effort='high'),
                                            lambda *item: events.append(item), send_filter=DEFAULT_SEND_FILTER)
                self.assertEqual(answer, {'ok': True})
                self.assertIn(('summary', '观察'), events)
                requests = [c.args[0] for c in opened.call_args_list]
                self.assertEqual([r.full_url for r in requests], [profile['base_url'] + '/chat/completions'] * 4)
                sent = [json.loads(r.data) for r in requests]
                formats = [p['response_format'] for p in sent]
                self.assertEqual(formats[0]['json_schema'], {k:v for k,v in schema.items() if k!='type'})
                self.assertTrue(formats[0]['json_schema']['strict'])
                self.assertEqual(formats[1]['type'], 'json_schema')
                self.assertNotIn('strict', formats[1]['json_schema'])
                self.assertNotIn('additionalProperties', json.dumps(formats[1]))
                self.assertEqual(formats[1], formats[2])
                self.assertEqual(formats[3], {'type':'json_object'})
                self.assertEqual([p.get('reasoning_effort') for p in sent], ['high', 'high', None, None])
                for payload in sent:
                    self.assertEqual((payload['model'], payload['max_tokens'], payload['stream']), (model, 8192, True))
                    self.assertEqual(payload['messages'], sent[0]['messages'])
                    image = payload['messages'][1]['content'][1]
                    self.assertEqual(image['image_url']['url'], 'data:image/png;base64,YWJj')
                self.assertEqual((schema, messages), before)

    def test_gemini_no_duplicate_fallback_or_reintroduced_options(self):
        profile = dict(PROFILE, provider='gemini')
        errors = [urllib.error.HTTPError(profile['base_url'], 422, 'invalid', {}, io.BytesIO(b'rejected'))
                  for _ in range(2)]
        plain = io.BytesIO(b'{"choices":[{"message":{"content":"{}"},"finish_reason":"stop"}]}')
        plain.headers = Message()
        plain.headers['Content-Type'] = 'application/json'
        with patch('ai_providers.open_response', side_effect=[
                *errors, reply_stream('chat', '{"ok":', 'length'), plain]) as opened:
            answer = self.api._complete(profile, 'gemini-3-pro', 'system', [{'role':'user','content':'test'}],
                                        response_schema(), DEFAULT)
        self.assertEqual(answer, {})
        sent = [json.loads(c.args[0].data) for c in opened.call_args_list]
        self.assertEqual([p['response_format']['type'] for p in sent],
                         ['json_schema', 'json_schema', 'json_object', 'json_object'])
        self.assertTrue(all('reasoning_effort' not in p for p in sent))

    def test_gemini_probe_and_chat_diagnostics_no_credential_echo_or_retry(self):
        profile = dict(PROFILE, provider='gemini', base_url=PRESETS['gemini']['base_url'])
        for code, detail, expected in [(400,'API_KEY_INVALID','Key 无效'), (401,'Unauthorized','Key'),
                                       (400,'User location is not supported','地区'), (403,'Forbidden','权限'),
                                       (429,'RESOURCE_EXHAUSTED','额度')]:
            body = json.dumps({'error':{'message':detail + ' ' + profile['key']}}).encode()
            errors = [urllib.error.HTTPError(profile['base_url'], code, 'error', {}, io.BytesIO(body)) for _ in range(2)]
            with self.subTest(code=code, detail=detail), patch('ai_providers.open_response', side_effect=errors) as opened:
                report = self.api.ai_test_profile(profile)
                self.assertFalse(report['ok'])
                self.assertEqual(report['http_status'], code)
                self.assertIn(expected, report['message'])
                self.assertNotIn(profile['key'], json.dumps(report))
                with self.assertRaisesRegex(ValueError, expected) as caught:
                    self.api._complete(profile, 'gemini-4-pro', 'system', [], response_schema(), DEFAULT)
                self.assertNotIn(profile['key'], str(caught.exception))
                self.assertEqual(opened.call_count, 2)
        with patch('ai_providers.open_response', side_effect=urllib.error.URLError('offline-key')):
            report = self.api.ai_test_profile(profile)
        self.assertIn('代理', report['message'])
        self.assertNotIn(profile['key'], report['message'])
        error = {'error': {'message': 'unexpected ' + profile['key']}}
        plain = io.BytesIO(json.dumps(error).encode())
        plain.headers = Message()
        plain.headers['Content-Type'] = 'application/json'
        for response in (plain, event_stream(error)):
            with patch('ai_providers.open_response', return_value=response) as opened:
                with self.assertRaisesRegex(AIReplyError, r'\[Key\]') as caught:
                    self.api._complete(profile, 'gemini-3-pro', 'system', [], response_schema(), DEFAULT)
                self.assertNotIn(profile['key'], str(caught.exception))
                opened.assert_called_once()

    def test_bad_catalogs_fail_clearly(self):
        for response in (None, 'html', {}, {'data':{}}, [None], [{}], [{'id':None,'name':'fallback'}],
                         [{'name':'models/'}], [{'id':''}]):
            with self.subTest(response=response), self.assertRaises(ValueError):
                self.catalog(response)

    def test_output_limit_normalization_and_priority(self):
        for metadata, expected in (({'max_output_tokens':8192},8192), ({'max_output_tokens':'8192'},8192),
                                   ({'max_tokens':'2048'},2048), ({'max_output_tokens':0,'max_tokens':'4096'},4096),
                                   ({'max_output_tokens':1024,'max_tokens':2048},1024)):
            with self.subTest(metadata=metadata):
                self.assertEqual(self.catalog([{'id':'opaque', **metadata}])[0]['max_output_tokens'], expected)

    def test_invalid_optional_output_limit_does_not_drop_page(self):
        for value in (0, -1, '0', '-1', 'bad', '', None, {}, [], True, 1.5, '1.5', ' 8192 '):
            with self.subTest(value=value):
                result = self.catalog([{'id':'bad','max_output_tokens':value,'max_tokens':value}, {'id':'good'}])
                self.assertEqual(len(result), 2)
                self.assertNotIn('max_output_tokens', result[0])

    def test_vision_from_declared_architecture_and_bool(self):
        for metadata, expected in (({'architecture':{'input_modalities':['text','image']}},True),
                                   ({'architecture':{'input_modalities':['text']}},False),
                                   ({'vision':True},True), ({'vision':False},False),
                                   ({'supports_image_input':True},True), ({'supports_image_input':False},False),
                                   ({'input_modalities':['text'], 'vision':True},False),
                                   ({'input_modalities':['image'], 'vision':False},True),
                                   ({'vision':'true'},None), ({'id':'vision-claude-gpt-image'},None)):
            with self.subTest(metadata=metadata):
                self.assertIs(self.catalog([{'id':'opaque', **metadata}])[0]['image_input'], expected)

    def test_deepseek_strict_mode_does_not_mix_in_creative_profile(self):
        from assistant_settings import STRICT_TURN
        token = STRICT_TURN.set(True)
        self.addCleanup(STRICT_TURN.reset, token)
        with patch.object(self.api, '_request', return_value='{"ok":true}') as request:
            self.api._complete(dict(self.profile, provider='deepseek'), 'deepseek-chat',
                               '专注执行', [], response_schema(), DEFAULT)
        self.assertTrue(request.call_args.args[2]['messages'][0]['content'].startswith('专注执行\nReturn JSON'))

    def test_public_model_instructions_pass_through_all_schemas(self):
        from chatgpt_client import response_schema
        profile = dict(self.profile, provider='compatible')
        schema = response_schema()
        with patch.object(self.api, '_request', return_value='{"ok":true}') as request:
            for model in ('deepseek', 'DeepSeek-v4', 'other-deepseek', 'deepseekable', 'text'):
                for name in ('novelai_prompts', 'reverse_observe', 'reverse_score', 'reverse_direct', 'image_title',
                             'image_organization', 'image_character_sort', 'workflow_visual_core', 'novel_plan',
                             'continuous_plan', 'novel_prompt', 'continuous_prompt', 'prompt_review', 'filter_tags'):
                    with self.subTest(model=model, schema=name):
                        self.api._complete(profile, model, 'editor', [], dict(schema, name=name), DEFAULT)
                        instructions = request.call_args.args[2]['messages'][0]['content'].split('\nReturn JSON matching this schema:')[0]
                        self.assertEqual(instructions, 'editor')

    def test_style_and_full_rewrites_send_the_current_scope_and_accept_cleared_fields(self):
        from assistant_settings import DEFAULT_INSTRUCTIONS, REPLACE_CLEAN_INSTRUCTIONS
        context = dict(positive='old town, bench, title, watermark', negative='watercolor, sea',
                       core=dict(positive='artist:old, 2020, signature', negative='', positive_locked=False, negative_locked=False),
                       characters=[dict(id=1, name='岚', positive='red coat, sitting, speech bubble', negative='walking',
                                        core=dict(positive='silver hair', negative='', positive_locked=True, negative_locked=False))],
                       readonly=dict(style=dict(positive='fixed tag', negative='')), story=None, character_limit=6)
        original = copy.deepcopy(context)
        self.api.models['relay'] = [dict(id='opaque', endpoint_types=['responses'])]
        cid = self.api.conversations('relay', 'draft')['active']
        for index, (instruction, scene, action) in enumerate((
                ('换此画风，改水彩', 'watercolor, old town, bench', 'red coat, sitting'),
                ('只保留角色、其余全换，整套按新参考重做', 'watercolor, sea', 'walking'),
                ('换此画风，明确要求画标题 SKY', 'watercolor, old town, bench, text, title, "SKY"', 'red coat, sitting'))):
            answer = dict(status='ok', message='', positive=scene, negative='', core=dict(positive='', negative=None),
                          characters=[dict(id=1, name='岚', positive=action, negative='',
                                           core=dict(positive='incorrect change', negative=None))])
            with self.subTest(instruction=instruction), patch.object(self.api, '_request', return_value=json.dumps(answer)) as request:
                reply = self.api.ask('relay', instruction, 'opaque', context, DEFAULT, [], f'rewrite-{index}',
                                     conversation_id=cid, workspace_id='draft', skills=[])['prompts']
                request.assert_called_once()
                body = request.call_args.args[2]
                self.assertTrue(body['instructions'].startswith(DEFAULT_INSTRUCTIONS + '\n\n'))
                self.assertEqual(body['instructions'].count(REPLACE_CLEAN_INSTRUCTIONS), 1)
                latest = body['input'][-1]['content'][0]['text']
                self.assertTrue(latest.endswith('本次需求：\n' + instruction))
                self.assertIn('fixed tag', latest)
                self.assertEqual((reply['positive'], reply['negative'], reply['core']['positive']), (scene, '', ''))
                actor = reply['characters'][0]
                self.assertEqual((actor['name'], actor['positive'], actor['negative'], actor['source_index']), ('岚', action, '', 0))
                self.assertIsNone(actor['core']['positive'])
                self.assertEqual(context, original)

    def test_text_only_api_receives_photo_reference_once_and_rejects_visual_copy(self):
        from ai_attachments import Attachments
        from chat_sessions import read_history
        from test_app import fixture
        context = dict(positive='sky', negative='', characters=[], readonly={}, story=None, character_limit=6)
        scope = ('draft', 'relay', self.api.conversations('relay', 'draft')['active'])
        uploads = Attachments()
        file = uploads.add('local.png', fixture()[0], *scope)
        ref = uploads.resolve([file['id']], *scope)
        visual = uploads.resolve([file['id']], *scope, {file['id']:'info_image'})
        self.api.models['relay'] = [dict(id='text', image_input=False, endpoint_types=['responses'])]
        reply = dict(status='ok', message='', positive='sky', negative='', characters=[])
        def submit(items, request_id):
            return self.api.ask('relay', 'edit', 'text', context, DEFAULT, items, request_id,
                                conversation_id=scope[2], workspace_id=scope[0])
        with patch.object(self.api, '_request', return_value=json.dumps(reply)) as request:
            with self.assertRaisesRegex(ValueError, '不支持图片'):
                submit(visual, 'blocked')
            request.assert_not_called()
            submit(ref, 'first')
            first = request.call_args.args[2]['input']
            self.assertEqual([b['type'] for b in first[0]['content']], ['input_text','input_text'])
            self.assertIn('watercolor, garden', first[0]['content'][1]['text'])
            self.assertNotIn('base64', json.dumps(first))
            self.assertNotIn('watercolor', json.dumps(read_history(self.api.store, 'relay', 'draft')))
            submit([], 'second')
            second = request.call_args.args[2]['input']
            self.assertEqual([m['role'] for m in second], ['user', 'assistant', 'user'])
            self.assertNotRegex(json.dumps(second), 'watercolor|base64|image_info')
            self.assertEqual(request.call_count, 2)

    def test_model_metadata_is_preserved(self):
        fields = {**OPENAI, 'endpoint_types':['anthropic'], 'supported_endpoint_types':['claude'],
                  'architecture':{'input_modalities':['image']}, 'capabilities':CLAUDE,
                  'effort':{'supported_levels':['low']}, 'supports_image_input':True, 'vision':True}
        result = self.catalog([{'id':'opaque', **fields}])[0]
        for key, value in fields.items():
            self.assertEqual(result[key], value)
        self.assertEqual(result['input_modalities'], ['image'])

    def test_claude_pagination_still_works(self):
        self.profile['provider'] = 'claude'
        with patch.object(self.api, '_request', side_effect=[{'data':[{'id':'a'}], 'has_more':True, 'last_id':'a /'},
                                                           {'data':[{'id':'b'}], 'has_more':False}]) as request:
            self.assertEqual([x['id'] for x in self.api.list_models('relay')], ['a','b'])
        self.assertEqual(request.call_args.args[1], '/models?after_id=a%20%2F')
        self.assertEqual(self.catalog([{'id':'list'}])[0]['id'], 'list')

    def test_complete_routes_all_three_protocols(self):
        for alias, path in (('responses','/responses'), ('openai','/chat/completions'), ('anthropic','/messages')):
            for field in ('supported_endpoint_types','endpoint_types'):
                with self.subTest(alias=alias, field=field):
                    calls = self.complete({field:[alias], 'max_output_tokens':2048})
                    self.assertEqual(len(calls), 1)
                    self.assertEqual(calls[0][1], path)

    def test_complete_endpoint_priority(self):
        self.assertEqual(self.complete({'endpoint_types':['claude','openai','responses']})[-1][1], '/responses')
        self.assertEqual(self.complete({'endpoint_types':['claude','openai']})[-1][1], '/chat/completions')

    def test_optional_probe_merges_matching_or_absent_id(self):
        for detail in ({'id':'opaque', 'endpoint_types':['openai']}, {'endpoint_types':['openai']}):
            with self.subTest(detail=detail):
                calls = self.complete({'max_output_tokens':1000}, detail)
                self.assertEqual([c[1] for c in calls], ['/models/opaque','/chat/completions'])
                self.assertEqual(calls[-1][2]['max_tokens'], 1000)

    def test_optional_probe_ignores_conflicts_and_non_objects(self):
        for detail in (None, [], 'html', {'id':'another','endpoint_types':['anthropic']}, {'id':None}):
            with self.subTest(detail=detail):
                calls = self.complete(None, detail)
                self.assertEqual([c[1] for c in calls], ['/models/opaque','/responses'])

    def test_optional_probe_failures_fall_back_once(self):
        errors = [ValueError('404'), AIReplyError('error','missing'), urllib.error.URLError('offline'),
                  OSError('offline'), urllib.error.HTTPError('https://relay.example.com/v1/models/opaque',404,'missing',{},io.BytesIO(b''))]
        for error in errors:
            with self.subTest(error=type(error).__name__):
                calls = self.complete({'max_output_tokens':1024}, error)
                self.assertEqual([c[1] for c in calls], ['/models/opaque','/responses'])
                self.assertEqual(calls[-1][2]['max_output_tokens'], 1024)

    def test_auto_claude_default_output_limit(self):
        calls = self.complete({'endpoint_types':['anthropic']}, ValueError('404'))
        self.assertEqual([c[1] for c in calls], ['/models/opaque','/messages'])
        self.assertEqual(calls[-1][2]['max_tokens'], 16384)

    def test_auto_claude_limit_from_catalog_or_probe(self):
        for field in ('max_tokens', 'max_output_tokens'):
            with self.subTest(field=field):
                calls = self.complete({'endpoint_types':['claude'], field:'8192'})
                self.assertEqual(len(calls), 1)
                self.assertEqual(calls[-1][2]['max_tokens'], 8192)
                calls = self.complete({'endpoint_types':['claude']}, {'id':'opaque',field:'4096'})
                self.assertEqual(calls[-1][2]['max_tokens'], 4096)

    def test_auto_claude_invalid_detail_uses_default(self):
        for detail in ([], {'id':'wrong','max_tokens':9999}, {'max_tokens':0}):
            with self.subTest(detail=detail):
                self.assertEqual(self.complete({'endpoint_types':['claude']}, detail)[-1][2]['max_tokens'], 16384)

    def test_structured_claude_probe_is_not_repeated(self):
        for detail in ({'id':'opaque', 'capabilities':CLAUDE}, ValueError('404')):
            calls = self.complete({'capabilities':CLAUDE}, detail)
            self.assertEqual([c[1] for c in calls], ['/models/opaque','/messages'])
            self.assertEqual(calls[-1][2]['max_tokens'], 16384)

    def test_heju_strict_probe_remains_strict(self):
        heju = dict(self.profile, base_url='https://www.hejuapi.com/v1')
        for detail in ([], {}, {'id':'wrong'}):
            with self.subTest(detail=detail), self.assertRaisesRegex(ValueError, '无法确认当前模型的接口协议'):
                self.complete(None, detail, heju)
        with self.assertRaisesRegex(ValueError, '404'):
            self.complete(None, ValueError('404'), heju)
        calls = self.complete(None, {'id':'opaque','supported_endpoint_types':['openai']}, heju)
        self.assertEqual(calls[-1][1], '/chat/completions')

    def test_official_claude_missing_limit_stays_strict(self):
        official = dict(self.profile, provider='claude', base_url='https://api.anthropic.com/v1')
        for limit in (None, 0, '8192'):
            with self.subTest(limit=limit), self.assertRaisesRegex(ValueError, '接口未提供该模型必需的输出上限'):
                self.complete(None, {'max_tokens':limit}, official)
        self.assertEqual(self.complete(None, {'max_tokens':8192}, official)[-1][2]['max_tokens'], 8192)

    def test_official_claude_cached_raw_max_tokens_does_not_bypass_strict_probe(self):
        official = dict(self.profile, provider='claude', base_url='https://api.anthropic.com/v1')
        with self.assertRaisesRegex(ValueError, '接口未提供该模型必需的输出上限'):
            self.complete({'max_tokens':'8192'}, {}, official)

    def test_real_request_auto_claude_headers_and_payload(self):
        stream = io.BytesIO(b'')
        stream.headers = Message()
        stream.headers['Content-Type'] = 'text/event-stream'
        detail = io.BytesIO(json.dumps({'id':'opaque','endpoint_types':['claude']}).encode())
        with patch('ai_providers.open_response',side_effect=[detail,stream]) as opened, patch(
                'ai_providers.read_claude_stream',return_value='{"ok":true}'):
            result = self.api._complete(self.profile,'opaque','system',[],
                                       {'name':'image_title','schema':{'type':'object'}},DEFAULT)
        self.assertEqual(result,{'ok':True})
        requests = [call.args[0] for call in opened.call_args_list]
        self.assertEqual([r.get_method() for r in requests],['GET','POST'])
        self.assertTrue(requests[-1].full_url.endswith('/messages'))
        self.assertEqual(dict(requests[-1].header_items())['X-api-key'],'offline-key')
        self.assertEqual(json.loads(requests[-1].data)['max_tokens'],160)

    def test_real_request_single_model_404_falls_back_to_responses(self):
        stream = io.BytesIO(b'')
        stream.headers = Message()
        stream.headers['Content-Type'] = 'text/event-stream'
        missing = urllib.error.HTTPError(self.profile['base_url']+'/models/opaque',404,'missing',{},io.BytesIO(b'not found'))
        with patch('ai_providers.open_response',side_effect=[missing,stream]) as opened, patch(
                'ai_providers.read_completed_response',return_value='{"ok":true}'):
            result = self.api._complete(self.profile,'opaque','system',[],
                                       {'name':'image_title','schema':{'type':'object'}},DEFAULT)
        self.assertEqual(result,{'ok':True})
        self.assertEqual(opened.call_count,2)
        self.assertTrue(opened.call_args.args[0].full_url.endswith('/responses'))

    def test_output_limit_retry_claude_always_thinks_bumps_limit_and_keeps_user_turn(self):
        self.api.models['relay'] = [{'id': 'claude-fable-5-2', 'endpoint_types': ['claude']}]
        sent = []
        events = []
        def fake_request(actual, path, payload=None, progress=None, **_kwargs):
            if payload is None:
                return {}
            sent.append(copy.deepcopy(payload))
            if len(sent) == 1:
                progress('finish_reason', 'max_tokens')
                return '{"positive":"1girl'
            progress('finish_reason', 'end_turn')
            return '{"ok":true}'
        with patch.object(self.api, '_request', side_effect=fake_request):
            result = self.api._complete(
                self.profile, 'claude-fable-5-2', 'system', [{'role': 'user', 'content': 'hello'}],
                {'name': 'image_title', 'schema': {'type': 'object'}}, DEFAULT, lambda *item: events.append(item),
            )
        self.assertEqual(result, {'ok': True})
        self.assertEqual(len(sent), 2)
        self.assertEqual(sent[0]['max_tokens'], 160)
        self.assertEqual(sent[0]['output_config']['effort'], 'low')
        self.assertEqual(sent[1]['max_tokens'], 32768)
        self.assertEqual(sent[1]['output_config'].get('effort'), 'low')
        self.assertNotIn('thinking', sent[1])
        self.assertEqual([m['role'] for m in sent[1]['messages']], ['user'])
        self.assertEqual(sent[1]['messages'][-1]['content'][-1]['type'], 'text')
        self.assertIn('紧凑单行完整 JSON', sent[1]['messages'][-1]['content'][-1]['text'])
        self.assertIn(('retrying',), events)

    def test_output_limit_retry_4xx_fallback_compatible_responses_and_limits(self):
        # 1) Claude retry rejects bumped limit / effort -> falls back cleanly to original limit + compact retry
        self.api.models['relay'] = [{'id': 'claude-fable-5-2', 'endpoint_types': ['claude'], 'max_tokens': 8192}]
        calls = []
        def claude_fallback(actual, path, payload=None, progress=None, **_kwargs):
            calls.append(copy.deepcopy(payload))
            if len(calls) == 1:
                progress('finish_reason', 'max_tokens')
                return ''
            if payload['max_tokens'] > 8192:
                raise ValueError('Relay 400: max_tokens exceeds 8192') from urllib.error.HTTPError(
                    actual['base_url'] + path, 400, 'bad parameter', {}, None)
            if payload.get('output_config', {}).get('effort') == 'low':
                raise ValueError('Relay 400: effort unsupported') from urllib.error.HTTPError(
                    actual['base_url'] + path, 400, 'bad parameter', {}, None)
            progress('finish_reason', 'end_turn')
            return '{"ok":true}'
        with patch.object(self.api, '_request', side_effect=claude_fallback):
            result = self.api._complete(
                self.profile, 'claude-fable-5-2', 'system',
                [{'role': 'user', 'content': 'hello', 'attachments': [{'kind': 'text', 'name': 'ref.txt', 'text': 'ctx'}]}],
                {'name': 'transport_fixture', 'schema': {'type': 'object'}}, DEFAULT,
            )
        self.assertEqual(result, {'ok': True})
        self.assertGreaterEqual(len(calls), 3)
        self.assertEqual(calls[-1]['max_tokens'], 8192)
        self.assertEqual(calls[-1]['messages'][-1]['content'][-1]['type'], 'text')

        # 2) Compatible with omitted max_tokens bumps to 32768 and uses minimal effort on retry
        self.api.models['relay'] = [{'id': 'opaque', 'endpoint_types': ['openai'],
                                     'supported_reasoning_levels': [{'effort': 'minimal'}, {'effort': 'high'}]}]
        comp_calls = []
        def compatible_retry(actual, path, payload=None, progress=None, **_kwargs):
            comp_calls.append(copy.deepcopy(payload))
            if len(comp_calls) == 1:
                progress('finish_reason', 'length')
                return '{"partial":'
            progress('finish_reason', 'stop')
            return '{"ok":true}'
        with patch.object(self.api, '_request', side_effect=compatible_retry):
            result = self.api._complete(
                self.profile, 'opaque', 'system', [{'role': 'user', 'content': 'hi'}],
                {'name': 'transport_fixture', 'schema': {'type': 'object'}}, DEFAULT,
            )
        self.assertEqual(result, {'ok': True})
        self.assertNotIn('max_tokens', comp_calls[0])
        self.assertEqual(comp_calls[1]['max_tokens'], 32768)
        self.assertEqual(comp_calls[1]['reasoning_effort'], 'minimal')

        # 3) Responses hitting max_output_tokens retries via input with bumped max_output_tokens
        self.api.models['relay'] = [{'id': 'opaque', 'endpoint_types': ['responses'], **OPENAI}]
        resp_calls = []
        def responses_retry(actual, path, payload=None, progress=None, **_kwargs):
            resp_calls.append(copy.deepcopy(payload))
            if len(resp_calls) == 1:
                progress('finish_reason', 'max_output_tokens')
                raise AIReplyError('incomplete', 'ChatGPT 达到输出上限，回复仍不完整；原回复已保留')
            progress('finish_reason', 'completed')
            return '{"ok":true}'
        with patch.object(self.api, '_request', side_effect=responses_retry):
            result = self.api._complete(
                self.profile, 'opaque', 'system', [{'role': 'user', 'content': 'hi'}],
                {'name': 'transport_fixture', 'schema': {'type': 'object'}}, DEFAULT,
            )
        self.assertEqual(result, {'ok': True})
        self.assertEqual(resp_calls[1]['max_output_tokens'], 32768)
        self.assertEqual(resp_calls[1]['reasoning']['effort'], 'low')
        self.assertEqual(resp_calls[1]['input'][-1]['content'][-1]['type'], 'input_text')
        self.assertIn('紧凑单行完整 JSON', resp_calls[1]['input'][-1]['content'][-1]['text'])

        # 4) Double truncation still reports incomplete cleanly; retry_incomplete=False skips retry
        with patch.object(self.api, '_request', side_effect=lambda a, p, pl, pr=None, **_k: (pr('finish_reason', 'length'), '{"cut"')[1]):
            with self.assertRaisesRegex(AIReplyError, '回复达到输出上限，自动重试后仍未返回完整 JSON；原提示词未修改'):
                self.api._complete(self.profile, 'opaque', 'system', [{'role': 'user', 'content': 'hi'}],
                                    {'name': 'transport_fixture', 'schema': {'type': 'object'}}, DEFAULT)
            with self.assertRaisesRegex(AIReplyError, '连续出图回复不完整'):
                self.api._complete(self.profile, 'opaque', 'system', [{'role': 'user', 'content': 'hi'}],
                                    {'name': 'transport_fixture', 'schema': {'type': 'object'}}, DEFAULT, retry_incomplete=False)

    def run_reply(self, provider='compatible', **kwargs):
        self.api.models['relay'] = [{'id': 'opaque', 'endpoint_types': [provider],
                                     'max_output_tokens': 16384, **OPENAI}]
        return self.api._complete(
            dict(self.profile, provider=provider), 'opaque', 'system',
            [{'role': 'user', 'content': 'hello'}],
            {'name': 'transport_fixture', 'schema': {'type': 'object'}}, DEFAULT, **kwargs)

    def test_stream_finish_aliases_and_raw_progress(self):
        for protocol, reader in (('chat', read_chat_stream), ('claude', read_claude_stream),
                                 ('responses', read_completed_response)):
            for reason in ('length', 'LENGTH', 'max_tokens', 'MAX_TOKENS',
                           'max_output_tokens', ' MAX_OUTPUT_TOKENS ', 'incomplete', 'INCOMPLETE'):
                with self.subTest(protocol=protocol, reason=reason):
                    events = []
                    result = reader(reply_stream(protocol, '{"ok":true}', reason),
                                    lambda *event: events.append(event))
                    self.assertEqual(result, '{"ok":true}')
                    self.assertIn(('finish_reason', reason), events)

    def test_stream_success_and_refusal_case_variants(self):
        for protocol, reader, success in (('chat', read_chat_stream, 'STOP'),
                                          ('claude', read_claude_stream, 'END_TURN')):
            with self.subTest(protocol=protocol):
                self.assertEqual(reader(reply_stream(protocol, '{}', success), lambda *a: None), '{}')
                for reason in ('REFUSAL', 'CONTENT_FILTER'):
                    with self.assertRaises(AIReplyError) as caught:
                        reader(reply_stream(protocol, '{}', reason), lambda *a: None)
                    self.assertEqual(caught.exception.status, 'refused')
        stream = event_stream({'type': 'response.completed', 'response': {
            'status': 'COMPLETED', 'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': '{}'}]}]}})
        self.assertEqual(read_completed_response(stream), '{}')

    def test_stream_disconnect_and_unknown_finish_are_not_success(self):
        streams = [(read_chat_stream, reply_stream('chat', '{}', None)),
                   (read_chat_stream, reply_stream('chat', '{}', 'tool_calls')),
                   (read_claude_stream, reply_stream('claude', '{}', 'tool_use')),
                   (read_claude_stream, event_stream(
                       {'type': 'message_delta', 'delta': {'stop_reason': 'max_tokens'}})),
                   (read_completed_response, event_stream({'type': 'response.output_text.delta',
                       'output_index': 0, 'content_index': 0, 'delta': '{}'}))]
        for reader, stream in streams:
            with self.subTest(reader=reader.__name__), self.assertRaises(AIReplyError) as caught:
                reader(stream, lambda *a: None)
            self.assertEqual(caught.exception.status, 'incomplete')

    def test_json_ignores_complete_thinking_outside_result(self):
        for text in ('<think>{"draft":1}</think>{"ok":true}',
                     '说明 <THINK>```json\n{"draft":1}\n```</THINK> {"ok":true}',
                     '<think><think>[1]</think>分析</think>```json\n{"ok":true}\n```',
                     '{"ok":true}<think>{"draft":2}</think>',
                     '<think>分析</think>{"ok":true}<think>[1,2]</think>'):
            with self.subTest(text=text):
                self.assertEqual(decode_reply_json(text), {'ok': True})

    def test_json_think_tags_inside_strings_are_untouched(self):
        value = {'text': '<think>{draft}</think>', 'nested': {'text': '```json\n[]\n```'}}
        for text in (json.dumps(value), '结果：' + json.dumps(value),
                     '<think>分析</think>```json\n' + json.dumps(value) + '\n```'):
            with self.subTest(text=text):
                self.assertEqual(decode_reply_json(text), value)

    def test_json_unclosed_fence_requires_exact_complete_body(self):
        for newline in ('\n', '\r\n'):
            for ending in ('', newline + '```'):
                with self.subTest(newline=newline, ending=ending):
                    self.assertEqual(decode_reply_json('```json' + newline + '{"ok":true}' + ending), {'ok': True})
        for text in ('```json\n{"ok":', '```json\n{"ok":true}\n{"next":',
                     '```json\n{"outer":{"ok":true}', '```json\n{"ok":true}\nextra'):
            with self.subTest(text=text), self.assertRaises(json.JSONDecodeError):
                decode_reply_json(text)

    def test_json_never_repairs_or_selects_thinking_fragments(self):
        for text in ('<think>{"ok":true}', '<think>{"draft":1}</think>{"ok":',
                     '{"ok":<think>analysis</think>true}', '{"outer":{"ok":true}',
                     '{"ok":true}<think>unfinished', '</think>{"ok":true}',
                     '{"ok":true} {"second":false}', '{"ok":true} {"second":',
                     '{"ok":true}<think>analysis</think>{"second":false}',
                     '```json\n{"ok":true}\n```\n```json\n{}\n```'):
            with self.subTest(text=text), self.assertRaises(json.JSONDecodeError):
                decode_reply_json(text)
        with self.assertRaises(AIReplyError) as caught:
            decode_reply_json('<think>{"draft":1}</think>')
        self.assertEqual(caught.exception.status, 'error')

    def test_plain_refusal_after_thinking_is_not_retried(self):
        for provider in ('compatible', 'claude', 'responses'):
            with self.subTest(provider=provider), patch('ai_providers.open_response', return_value=reply_stream(
                    provider, '<think>analysis</think>I cannot provide that.', 'MAX_TOKENS')) as opened:
                with self.assertRaises(AIReplyError) as caught:
                    self.run_reply(provider)
                self.assertEqual(caught.exception.status, 'refused')
                self.assertEqual(opened.call_count, 1)

    def test_real_stream_retries_empty_prose_thinking_and_truncated_json(self):
        for provider in ('compatible', 'claude', 'deepseek', 'grok', 'responses'):
            for body in ('', 'still thinking', '<think>{"draft":1}</think>', '{"cut":'):
                with self.subTest(provider=provider, body=body), patch('ai_providers.open_response', side_effect=[
                        reply_stream(provider, body, 'MAX_TOKENS'),
                        reply_stream(provider, '{"ok":true}', 'MAX_TOKENS')]) as opened:
                    events = []
                    self.assertEqual(self.run_reply(provider, emit=lambda *e: events.append(e)), {'ok': True})
                    self.assertEqual(opened.call_count, 2)
                    self.assertEqual(events.count(('retrying',)), 1)
                    payloads = [json.loads(c.args[0].data) for c in opened.call_args_list]
                    field = 'max_output_tokens' if provider == 'responses' else 'max_completion_tokens' if provider == 'grok' else 'max_tokens'
                    self.assertEqual([p[field] for p in payloads], [16384, 32768])

    def test_complete_json_at_output_limit_does_not_retry(self):
        for provider in ('compatible', 'claude', 'deepseek', 'grok', 'responses'):
            with self.subTest(provider=provider), patch('ai_providers.open_response', return_value=reply_stream(
                    provider, '<think>{"draft":1}</think>{"ok":true}', 'INCOMPLETE')) as opened:
                self.assertEqual(self.run_reply(provider, retry_incomplete=False), {'ok': True})
                self.assertEqual(opened.call_count, 1)

    def test_continuous_generation_never_resends_incomplete_body(self):
        for provider in ('compatible', 'claude', 'deepseek', 'grok', 'responses'):
            for body in ('', 'thinking', '<think>{"draft":1}</think>', '{"cut":'):
                with self.subTest(provider=provider, body=body), patch('ai_providers.open_response', return_value=reply_stream(
                        provider, body, 'INCOMPLETE')) as opened:
                    events = []
                    with self.assertRaisesRegex(AIReplyError, '连续出图回复不完整，已停止；未自动重发或生图') as caught:
                        self.run_reply(provider, retry_incomplete=False, emit=lambda *e: events.append(e))
                    self.assertEqual(caught.exception.status, 'incomplete')
                    self.assertEqual(opened.call_count, 1)
                    self.assertNotIn(('retrying',), events)

    def test_exhausted_retry_keeps_status_and_only_latest_body(self):
        for provider in ('compatible', 'claude', 'responses'):
            with self.subTest(provider=provider), patch('ai_providers.open_response', side_effect=[
                    reply_stream(provider, '{"first":', 'MAX_TOKENS'),
                    reply_stream(provider, '{"second":', 'LENGTH')]) as opened:
                trace = RequestTrace(self.api.store, 'relay', provider, 'opaque', 'prompt')
                with self.assertRaisesRegex(AIReplyError, '回复达到输出上限，自动重试后仍未返回完整 JSON；原提示词未修改') as caught:
                    self.run_reply(provider, emit=trace.emit)
                state = trace.finish(caught.exception.status, str(caught.exception))
                self.assertEqual(state['status'], 'incomplete')
                self.assertEqual(state['raw_text'], '{"second":')
                self.assertEqual(state['finish_reason'], 'LENGTH')
                self.assertEqual(opened.call_count, 2)

    def test_nonlimited_invalid_json_prose_and_empty_do_not_retry(self):
        for body, status in (('{"cut":', 'error'), ('plain text', 'error'), ('', 'empty')):
            with self.subTest(body=body), patch('ai_providers.open_response', return_value=reply_stream(
                    'compatible', body, 'STOP')) as opened:
                with self.assertRaises(AIReplyError) as caught:
                    self.run_reply()
                self.assertEqual(caught.exception.status, status)
                self.assertEqual(opened.call_count, 1)

    def test_retry_candidates_are_pure_deduplicated_and_protocol_specific(self):
        for provider in ('claude', 'compatible', 'deepseek', 'grok', 'responses'):
            protocol = 'responses' if provider == 'responses' else 'claude' if provider == 'claude' else 'chat'
            key = 'input' if protocol == 'responses' else 'messages'
            field = 'max_output_tokens' if provider == 'responses' else 'max_completion_tokens' if provider == 'grok' else 'max_tokens'
            payload = {key: [{'role': 'user', 'content': 'hello'}], field: 8192, 'model': 'opaque'}
            if provider == 'claude':
                payload['output_config'] = {'format': {'type': 'json_schema', 'schema': {'type': 'object'}}}
            info = {'capabilities': CLAUDE, **OPENAI, 'effort': {'supported_levels': ['low', 'high']}}
            before = copy.deepcopy((payload, info))
            with self.subTest(provider=provider):
                candidates = _build_incomplete_retry_candidates(dict(PROFILE, provider=provider), 'opaque', provider, protocol, info, payload)
                self.assertEqual((payload, info), before)
                self.assertEqual(len(candidates), 4)
                self.assertEqual([p[field] for p in candidates], [32768, 8192, 32768, 8192])
                for candidate in candidates:
                    self.assertEqual([m['role'] for m in candidate[key]], ['user'])
                    self.assertEqual(candidate[key][0]['content'].count('紧凑单行完整 JSON'), 1)
                candidates[0][key][0]['content'] = 'changed'
                self.assertNotEqual(candidates[1][key][0]['content'], 'changed')
        plain = {'messages': [{'role': 'assistant', 'content': 'history'}], 'max_tokens': 65536}
        candidates = _build_incomplete_retry_candidates(dict(PROFILE, provider='compatible'), 'opaque', 'compatible', 'chat', {}, plain)
        self.assertEqual(len(candidates), 1)
        self.assertEqual([m['role'] for m in candidates[0]['messages']], ['assistant', 'user'])

    def test_retry_output_limit_is_bounded_and_never_reduces_high_limit(self):
        for current, expected in ((None, 32768), (8192, 32768), (16384, 32768),
                                  (32768, 65536), (50000, 65536), (65536, 65536), (393216, 393216)):
            with self.subTest(current=current):
                self.assertEqual(_retry_output_limit(current), expected)

    def test_low_reasoning_retry_keeps_valid_claude_and_deepseek_options(self):
        for model, thinking, expected in (('claude-fable-5-2', 'adaptive', 'adaptive'),
                                           ('claude-sonnet-5-5', 'between_tools', 'between_tools'),
                                           ('claude-opus-5', 'adaptive', 'disabled')):
            payload = {'messages': [], 'max_tokens': 16384, 'thinking': {'type': thinking},
                       'output_config': {'effort': 'max', 'format': {'type': 'json_schema'}}}
            candidates = _build_incomplete_retry_candidates(dict(PROFILE, provider='claude'), model,
                'claude', 'claude', {'capabilities': CLAUDE}, payload)
            with self.subTest(model=model):
                self.assertEqual(candidates[0]['thinking']['type'], expected)
                self.assertEqual(candidates[0]['output_config'].get('effort'), None if expected == 'disabled' else 'low')
                self.assertEqual(candidates[0]['output_config']['format'], payload['output_config']['format'])
        payload = {'messages': [], 'thinking': {'type': 'enabled', 'budget_tokens': 4096}, 'output_config': {}}
        candidate = _build_incomplete_retry_candidates(dict(PROFILE, provider='claude'), 'opaque',
            'claude', 'claude', {}, payload)[0]
        self.assertEqual(candidate['thinking']['budget_tokens'], 1024)
        payload = {'messages': [], 'thinking': {'type': 'enabled'}, 'reasoning_effort': 'high'}
        candidate = _build_incomplete_retry_candidates(dict(PROFILE, provider='deepseek'), 'opaque',
            'deepseek', 'chat', {}, payload)[0]
        self.assertEqual(candidate['thinking'], {'type': 'disabled'})
        self.assertNotIn('reasoning_effort', candidate)

    def test_retry_parameter_fallback_preserves_filter_on_every_candidate(self):
        for provider in ('claude', 'compatible', 'deepseek', 'grok', 'responses'):
            metadata = {'id': 'opaque', 'endpoint_types': [provider], 'max_output_tokens': 8192,
                        'capabilities': CLAUDE, **OPENAI, 'effort': {'supported_levels': ['low', 'high']}}
            self.api.models['relay'] = [metadata]
            settings = {**DEFAULT_SEND_FILTER, 'enabled': True}
            messages = [{'role': 'user', 'content': 'child, adult',
                         'attachments': [{'kind': 'text', 'name': 'ref.txt', 'text': 'child, adult'}]}]
            before = copy.deepcopy((messages, settings, metadata))
            rejected = [urllib.error.HTTPError(PROFILE['base_url'], code, 'parameter', {}, io.BytesIO(b'bad parameter'))
                        for code in (400, 422, 400)]
            with self.subTest(provider=provider), patch('ai_providers.open_response', side_effect=[
                    reply_stream(provider, '{"cut":', 'MAX_TOKENS'), *rejected,
                    reply_stream(provider, '{"ok":true}', 'MAX_TOKENS')]) as opened:
                events = []
                result = self.api._complete(dict(PROFILE, provider=provider), 'opaque', 'system', messages,
                    {'name': 'transport_fixture', 'schema': {'type': 'object'}}, DEFAULT,
                    lambda *e: events.append(e), send_filter=settings)
                self.assertEqual(result, {'ok': True})
                self.assertEqual(opened.call_count, 5)
                for call in opened.call_args_list:
                    payload = json.loads(call.args[0].data)
                    self.assertNotIn('child', json.dumps(payload))
                    self.assertIn('adult', json.dumps(payload))
                    items = payload['input'] if provider == 'responses' else payload['messages']
                    self.assertFalse(any(a['role'] == b['role'] == 'user' for a, b in zip(items, items[1:])))
                audits = [e[1] for e in events if e[0] == 'outbound' and e[1]['stage'] == 'prepared']
                self.assertEqual(len(audits), 5)
                self.assertTrue(all(a['enabled'] and a['remaining_blocks'] == 0 for a in audits))
                self.assertEqual((messages, settings, metadata), before)

    def test_retry_does_not_fallback_on_auth_quota_server_or_local_errors(self):
        errors = [urllib.error.HTTPError(PROFILE['base_url'], code, 'terminal', {}, io.BytesIO(b'terminal'))
                  for code in (401, 403, 404, 408, 429, 500, 503)]
        errors += [ValueError('发送过滤复检未通过'), urllib.error.URLError('offline'),
                   json.JSONDecodeError('invalid SSE', '{', 0), AIReplyError('refused', 'refused')]
        for error in errors:
            with self.subTest(error=str(error)), patch('ai_providers.open_response', side_effect=[
                    reply_stream('compatible', '{"cut":', 'LENGTH'), error]) as opened:
                with self.assertRaises((ValueError, urllib.error.URLError)):
                    self.run_reply()
                self.assertEqual(opened.call_count, 2)

    def test_initial_parameter_error_is_never_retried(self):
        error = urllib.error.HTTPError(PROFILE['base_url'], 400, 'parameter', {}, io.BytesIO(b'bad parameter'))
        with patch('ai_providers.open_response', side_effect=error) as opened:
            with self.assertRaises(ValueError):
                self.run_reply()
            self.assertEqual(opened.call_count, 1)

    def test_retry_never_stitches_two_incomplete_responses(self):
        for provider in ('compatible', 'claude', 'responses'):
            with self.subTest(provider=provider), patch('ai_providers.open_response', side_effect=[
                    reply_stream(provider, '{"ok":', 'MAX_TOKENS'),
                    reply_stream(provider, 'true}', 'MAX_TOKENS')]) as opened:
                with self.assertRaises(AIReplyError) as caught:
                    self.run_reply(provider)
                self.assertEqual(caught.exception.status, 'incomplete')
                self.assertEqual(opened.call_count, 2)

    def test_retry_filter_failure_blocks_transport_without_fallback(self):
        from send_filter_settings import prepare_outbound_payload
        calls = []
        def check(payload, settings):
            calls.append(payload)
            if len(calls) == 2:
                raise ValueError('发送过滤复检未通过，已阻止发送；原内容未修改')
            return prepare_outbound_payload(payload, settings)
        with patch('ai_providers.prepare_outbound_payload', side_effect=check), patch(
                'ai_providers.open_response', return_value=reply_stream('compatible', '{"cut":', 'LENGTH')) as opened:
            with self.assertRaisesRegex(ValueError, '发送过滤复检未通过'):
                self.run_reply(send_filter={**DEFAULT_SEND_FILTER, 'enabled': True})
            self.assertEqual(len(calls), 2)
            self.assertEqual(opened.call_count, 1)

    def test_retry_exhausted_parameter_candidates_surface_last_error(self):
        errors = [urllib.error.HTTPError(PROFILE['base_url'], 400, 'parameter', {},
                                        io.BytesIO(('rejected ' + str(i)).encode())) for i in range(4)]
        with patch('ai_providers.open_response', side_effect=[
                reply_stream('compatible', '{"cut":', 'LENGTH'), *errors]) as opened:
            with self.assertRaisesRegex(ValueError, 'Relay 400: rejected 3'):
                self.run_reply()
            self.assertEqual(opened.call_count, 5)

    def test_interrupted_stream_is_not_retried_even_with_limit_reason(self):
        for provider, stream in (
                ('compatible', reply_stream('chat', '{}', None)),
                ('claude', event_stream({'type': 'content_block_delta', 'delta': {'type': 'text_delta', 'text': '{}'}},
                                       {'type': 'message_delta', 'delta': {'stop_reason': 'MAX_TOKENS'}})),
                ('responses', event_stream({'type': 'response.output_text.delta', 'output_index': 0,
                                            'content_index': 0, 'delta': '{}'}))):
            with self.subTest(provider=provider), patch('ai_providers.open_response', return_value=stream) as opened:
                with self.assertRaises(AIReplyError) as caught:
                    self.run_reply(provider)
                self.assertEqual(caught.exception.status, 'incomplete')
                self.assertEqual(opened.call_count, 1)

    def test_responses_incomplete_preserves_chatgpt_message(self):
        for body in ('', 'thinking', '<think>{"draft":1}</think>', '{"cut":'):
            with self.subTest(body=body), self.assertRaisesRegex(AIReplyError,
                    'ChatGPT 达到输出上限，回复仍不完整；原回复已保留') as caught:
                read_completed_response(reply_stream('responses', body, 'MAX_TOKENS'))
            self.assertEqual(caught.exception.status, 'incomplete')

    def test_chatgpt_client_does_not_adopt_provider_retry_policy(self):
        client = ChatGPTClient(self.api.store, lambda value, *args: value)
        with patch.object(client, '_token', return_value='offline'), patch.object(client, '_reasoning', return_value=DEFAULT), \
                patch.object(client, '_open', return_value=reply_stream('responses', 'thinking', 'MAX_TOKENS')) as opened:
            with self.assertRaisesRegex(AIReplyError, 'ChatGPT 达到输出上限，回复仍不完整；原回复已保留'):
                client.review_text('hello', 'opaque', DEFAULT, 'system', {'name': 'prompt_review'}, profile_id='account')
            self.assertEqual(opened.call_count, 1)
            payload = opened.call_args.args[1]
            self.assertNotIn('max_output_tokens', payload)
            self.assertNotIn('紧凑单行完整 JSON', str(payload))

    def test_token_refresh_does_not_block_another_account_or_workspace(self):
        client = self.api.chatgpt = ChatGPTClient(self.api.store, lambda data: data)
        def account(pid, expires):
            return dict(client_id=pid, expires_at=expires, access_token=pid, refresh_token=pid+'-refresh',
                        scopes=['chatgpt.tokens.use.direct'])
        client.state.update(active='slow', profiles=[account('slow', 0), account('other', time.time()+3600)])
        entered, release = threading.Event(), threading.Event()

        def refresh(url, payload=None, token=None, **kwargs):
            if url.endswith('/models'):
                self.assertEqual(token, 'other')
                return dict(models=[])
            self.assertEqual(payload['client_id'], 'slow')
            entered.set()
            self.assertTrue(release.wait(10))
            return dict(access_token='new', refresh_token='rotated', expires_in=3600)

        with (patch.object(client, '_json', side_effect=refresh) as wire,
              patch.object(client, '_reasoning', return_value=DEFAULT),
              patch.object(client, '_open', return_value=io.BytesIO()),
              patch('chatgpt_client.read_completed_response', return_value='{"summary":"ok"}'),
              ThreadPoolExecutor(max_workers=6) as pool):
            first = pool.submit(client.review_text, 'text', 'model', {}, 'review', {'name':'prompt_review'})
            try:
                self.assertTrue(entered.wait(5))
                second = pool.submit(client._token, 'slow')
                other = pool.submit(client.list_models, 'other')
                view = pool.submit(self.api.workspace_state, 'draft')
                self.assertEqual(other.result(timeout=3), [])
                self.assertIn('profiles', view.result(timeout=3))
                self.assertFalse(first.done())
                self.assertFalse(second.done())
            finally:
                release.set()
            self.assertEqual(first.result(timeout=3), dict(summary='ok'))
            self.assertEqual(second.result(timeout=3), 'new')
        self.assertEqual(wire.call_count, 2)  # one models read, one shared rotation
        self.assertEqual(client.state['profiles'][0]['refresh_token'], 'rotated')

    def test_delayed_token_refresh_cannot_overwrite_a_new_login(self):
        client = ChatGPTClient(self.api.store, lambda data: data)
        profile = dict(client_id='local', expires_at=0, access_token='old', refresh_token='before',
                       scopes=['chatgpt.tokens.use.direct'])
        client.state.update(active='local', profiles=[profile])
        def relogin(*args, **kwargs):
            with client.lock:
                profile.update(access_token='new login', refresh_token='after', expires_at=time.time()+3600)
            return dict(access_token='stale', refresh_token='stale refresh', expires_in=3600)
        with patch.object(client, '_json', side_effect=relogin), self.assertRaisesRegex(ValueError, '登录状态已改变'):
            client._token()
        self.assertEqual((client._token(), profile['refresh_token']), ('new login', 'after'))

    def test_chatgpt_same_account_streams_finish_independently(self):
        client = ChatGPTClient(self.api.store, lambda data: data)
        client.state.update(active='same', profiles=[dict(client_id='same', access_token='active',
                            expires_at=time.time()+3600, scopes=['chatgpt.tokens.use.direct'])])
        entered, release = threading.Event(), threading.Event()
        def wire(url, payload, token, **kwargs):
            self.assertEqual(token, 'active')
            text = payload['input'][0]['content']
            if text == 'slow':
                entered.set()
                self.assertTrue(release.wait(10))
            return io.BytesIO(json.dumps({'summary': text}).encode())
        def review(text):
            return client.review_text(text, 'model', {}, 'review', {'name':'prompt_review'})
        with (patch.object(client, '_open', side_effect=wire),
              patch.object(client, '_reasoning', return_value=DEFAULT),
              patch('chatgpt_client.read_completed_response', side_effect=lambda response, emit: response.read().decode()),
              ThreadPoolExecutor(max_workers=2) as pool):
            slow = pool.submit(review, 'slow')
            try:
                self.assertTrue(entered.wait(5))
                self.assertEqual(pool.submit(review, 'fast').result(timeout=3), dict(summary='fast'))
                self.assertFalse(slow.done())
            finally:
                release.set()
            self.assertEqual(slow.result(timeout=3), dict(summary='slow'))

    def test_manual_compatible_does_not_probe_or_override(self):
        calls = self.complete({'endpoint_types':['claude']}, profile=dict(self.profile,provider='compatible'))
        self.assertEqual([c[1] for c in calls], ['/chat/completions'])

    def test_unknown_protocol_blocks_post(self):
        self.api.models['relay'] = [{'id':'opaque','endpoint_types':['unsupported']}]
        with patch.object(self.api, '_request') as request, self.assertRaisesRegex(ValueError, '当前模型声明的协议不受支持'):
            self.api._complete(self.profile, 'opaque', '', [], {'name':'image_title'}, DEFAULT)
        request.assert_not_called()

    def test_probe_bad_protocol_still_blocks_post(self):
        with self.assertRaisesRegex(ValueError, '协议列表格式无效'):
            self.complete(None, {'id':'opaque','endpoint_types':'claude'})

    def test_auto_capabilities_follow_protocol(self):
        for alias in ('responses','openai'):
            result = external_capabilities(self.profile,'opaque',dict(OPENAI,endpoint_types=[alias]))
            self.assertEqual(result, {'modes':['default','standard','pro'], 'efforts':['default','low','high'], 'speeds':['default','priority']})
        result = external_capabilities(self.profile,'opaque',{'endpoint_types':['claude'],'capabilities':CLAUDE})
        self.assertEqual(result['modes'], ['default','adaptive','disabled'])
        self.assertEqual(result['efforts'], ['default','low','high'])
        self.assertEqual(external_capabilities(self.profile,'opaque',{'capabilities':CLAUDE}), result)

    def test_compatible_declared_effort_and_default_only(self):
        profile = dict(self.profile,provider='compatible')
        self.assertEqual(external_capabilities(profile,'claude-named',{}), {'modes':['default'],'efforts':['default'],'speeds':['default']})
        result = external_capabilities(profile,'opaque',{'effort':{'supported_levels':['low','high','unknown']}})
        self.assertEqual(result['efforts'], ['default','low','high'])

    def test_invalid_protocol_options_fall_back_for_ui(self):
        for declaration in ('invalid', ['unsupported']):
            result = external_capabilities(self.profile,'opaque',dict(OPENAI,endpoint_types=declaration))
            self.assertEqual(result['efforts'], ['default','low','high'])
        self.assertEqual(external_capabilities(self.profile,'opaque',None)['efforts'], ['default'])

    def test_model_options_use_resolved_provider_for_combinations(self):
        model = 'claude-opus-5'
        caps = {'thinking':{'types':{'disabled':{'supported':True},'adaptive':{'supported':True}}},
                'effort':{'max':{'supported':True},'high':{'supported':True}}}
        self.api.models['relay'] = [{'id':model,'endpoint_types':['claude'],'capabilities':caps}]
        self.api.store.put('ai_model_options:relay', {model:{'mode':'disabled','effort':'max','speed':'default'}})
        result = self.api.model_options('relay',model)
        self.assertEqual(result['selected']['effort'], 'default')
        self.assertNotIn('max', result['efforts_by_mode']['disabled'])
        with self.assertRaises(ValueError):
            self.api._selected_options('relay',model,{'mode':'disabled','effort':'max','speed':'default'})

    def test_claude_headers_for_relay_and_official(self):
        for host, extra_key in (('relay.example.com',True),('api.anthropic.com',False),('api.anthropic.com.evil.invalid',True)):
            profile = dict(self.profile,provider='claude',base_url='https://'+host+'/v1',workspace='workspace')
            with patch('ai_providers.open_response', return_value=io.BytesIO(b'{}')) as opened:
                self.api._request(profile,'/messages',{'model':'opaque'})
            headers = dict(opened.call_args.args[0].header_items())
            self.assertEqual(headers['Authorization'], 'Bearer offline-key')
            self.assertEqual(headers['Anthropic-version'], '2026-10-21')
            self.assertEqual(headers['Anthropic-workspace-id'], 'workspace')
            self.assertEqual(headers.get('X-api-key'), 'offline-key' if extra_key else None)

    def test_http_404_becomes_clear_redacted_error(self):
        error = urllib.error.HTTPError(self.profile['base_url']+'/models',404,'missing',{},io.BytesIO(b'{"error":{"message":"offline-key missing"}}'))
        with patch('ai_providers.open_response',side_effect=error), self.assertRaisesRegex(ValueError, r'Relay 404: \[Key\] missing'):
            self.api.list_models('relay')

    def test_no_network_errors_are_not_hidden_by_list_models(self):
        with patch('ai_providers.open_response',side_effect=urllib.error.URLError('offline')), self.assertRaises(urllib.error.URLError):
            self.api.list_models('relay')
        with self.assertRaisesRegex(AssertionError,'offline tests'):
            socket.create_connection(('relay.example.com',443))

    def test_relay_legacy_labels_do_not_override_custom_names_or_urls(self):
        for name, expected in (('合聚 API · Responses', '自动协议 · 中转站'),
                               ('自动协议 · 中转站 / 合聚 API', '自动协议 · 中转站'),
                               ('My relay', 'My relay')):
            with self.subTest(name=name):
                self.profile['name'] = name
                profile, = self.api.state()['profiles']
                self.assertEqual(profile['name'], expected)
                self.assertEqual(profile['base_url'], self.profile['base_url'])
                self.assertEqual(self.profile['name'], name)

    def test_validate_url_and_preset_label(self):
        self.assertEqual(PRESETS['responses']['base_url'], '')
        self.assertEqual(PRESETS['responses']['label'], '自动协议 · 中转站')
        self.assertEqual(validate_url(' https://relay.example.com/v1/ '), PROFILE['base_url'])
        self.assertEqual(validate_url('http://localhost:8000/v1'), 'http://localhost:8000/v1')
        with self.assertRaisesRegex(ValueError, '^这是控制台页面，不是 API 地址；请填写服务商提供的 /v1 接口基础地址（如 https://你的中转站/v1）$'):
            validate_url('https://relay.example.com/console')
        for url in ('http://relay.example.com/v1','https://key@relay.example.com/v1','https://relay.example.com/v1?key=x',
                    'https://relay.example.com/v1#x','https://@relay.example.com/v1','http://localhost.evil.invalid/v1',
                    'https://relay.example.com:65536/v1','https://relay.example.com/v1 /models','https://re\nlay.example.com/v1',
                    'https://relay.example.com/v1/messages?key=secret','https://relay.example.com/v1#x/models'):
            with self.subTest(url=url), self.assertRaises(ValueError):
                validate_url(url)

    def test_url_suffixes_are_normalized_before_saving_or_comparing(self):
        for endpoint in ('models', 'messages', 'chat/completions', 'responses', 'CHAT/COMPLETIONS'):
            with self.subTest(endpoint=endpoint):
                url = ' \n' + PROFILE['base_url'] + '/' + endpoint + '/// \t'
                self.assertEqual(validate_url(url), PROFILE['base_url'])
                self.assertEqual(self.api.save_profile(dict(self.profile, key='', base_url=url))['profiles'][0]['base_url'],
                                 PROFILE['base_url'])
        self.assertEqual(validate_url('http://[::1]:11434/v1/chat/completions'), 'http://[::1]:11434/v1')
        self.assertEqual(validate_url('https://relay.example.com/prefix/models/v1'), 'https://relay.example.com/prefix/models/v1')
        for url in ('https://relay.example.com/console/models','https://relay.example.com/en/DASHBOARD/api-keys',
                    'https://console.anthropic.com/', 'https://platform.openai.com/settings/organization'):
            with self.subTest(url=url), self.assertRaisesRegex(ValueError, '控制台'):
                validate_url(url)

    def test_probe_ephemeral_form_get_only_and_safe_result(self):
        from app import Api
        form = dict(self.profile, id='', key='temporary-key', base_url=' https://service.example.com/proxy/v1/messages/ ')
        self.api.models['relay'] = [{'id': 'old'}]
        before = copy.deepcopy((self.api.config, self.api.models, form))
        raw = {'models': [{'id':'alpha', 'architecture':{'input_modalities':['text','image']}},
                          {'name':'models/beta', 'display_name':'temporary-key'}, {'id':'reflected-temporary-key'}]}
        body = io.BytesIO(json.dumps(raw).encode())
        body.status = 200
        with patch('ai_providers.open_response',return_value=body) as opened, \
                patch('ai_providers.time.monotonic',side_effect=[1.0, 1.02, 1.125]):
            result = Api.ai_test_profile(SimpleNamespace(_ai=self.api), form)
        opened.assert_called_once()
        request = opened.call_args.args[0]
        self.assertEqual((request.get_method(),request.full_url,request.data),
                         ('GET','https://service.example.com/proxy/v1/models',None))
        self.assertEqual(request.get_header('Authorization'),'Bearer temporary-key')
        self.assertLessEqual(opened.call_args.kwargs['timeout'],8)
        with self.assertRaisesRegex(ValueError,'重定向'):
            opened.call_args.kwargs['redirect_handler'].redirect_request(request,None,302,'',{},'https://other.invalid/')
        self.assertTrue(result['ok'])
        self.assertEqual((result['http_status'],result['latency_ms'],result['model_count']), (200,125,3))
        self.assertEqual(result['sample_models'],['alpha','beta'])
        self.assertIn('自动', result['protocol_hint'])
        self.assertTrue(result['image_input'])
        self.assertNotIn('temporary-key', json.dumps(result))
        self.assertEqual((self.api.config,self.api.models,form),before)
        self.assertFalse(self.api.path.exists())
        self.assertEqual(self.api.state()['active'],'chatgpt')

    def test_probe_declared_protocols_only_and_relay_echo_not_cached(self):
        models = [{'id':'a','endpoint_types':['openai']}, {'id':'b','endpoint_types':['anthropic']},
                  {'id':'c','supported_endpoint_types':['responses']}, {'id':'d','endpoint_types':['unknown']}]
        with patch.object(self.api,'_request',return_value=models) as request:
            report = self.api.ai_test_profile(self.profile)
        request.assert_called_once()
        self.assertEqual(request.call_args.args[1],'/models')
        for label in ('Claude','Chat Completions','Responses','不支持'):
            self.assertIn(label,report['protocol_hint'])
        self.assertFalse(report['image_input'])
        with patch.object(self.api,'_request',return_value=[{'id':'opaque','display_name':'offline-key'}]):
            with self.assertRaisesRegex(ValueError,'敏感信息'):
                self.api.list_models('relay')
        self.assertEqual(self.api.models,{})

    def test_probe_reuses_key_only_for_unchanged_connection(self):
        state = self.api.save_profile(self.profile)
        encrypted = self.api.path.read_bytes()
        profile = dict(self.profile, key='', base_url=self.profile['base_url']+'/models/')
        with patch('ai_providers.open_response',return_value=io.BytesIO(b'[{"id":"opaque"}]')) as opened:
            result = self.api.ai_test_profile(profile)
        self.assertTrue(result['ok'])
        self.assertFalse(result['image_input'])
        self.assertNotIn(self.profile['key'], json.dumps(result))
        self.assertEqual(opened.call_args.args[0].get_header('Authorization'),'Bearer '+self.profile['key'])
        with patch('ai_providers.open_response') as opened:
            for delta in ({'base_url':'https://other.invalid/v1'}, {'base_url':'https://relay.example.com/v2'},
                          {'provider':'claude'}, {'id':'no-such-id'}, {'id':''}, {'workspace':'a\r\nb'},
                          {'key':'foo bar'}, {'provider':'unknown'}, {'name':''}, {'extra':True}):
                with self.subTest(delta=delta):
                    result = self.api.ai_test_profile({**profile, **delta})
                    self.assertFalse(result['ok'])
                    self.assertTrue(result['message'])
                    self.assertNotIn(self.profile['key'],json.dumps(result))
            opened.assert_not_called()
        self.assertEqual(self.api.path.read_bytes(),encrypted)
        self.assertEqual(self.api.state(),state)

    def test_probe_http_and_network_diagnostics_never_echo_secrets(self):
        for status, expected in ((401,'Key'),(403,'CORS'),(404,'/v1'),(407,'代理'),(429,'限流'),(502,'代理')):
            with self.subTest(status=status):
                error = urllib.error.HTTPError(self.profile['base_url'],status,'offline-key',{},io.BytesIO(b'offline-key'))
                with patch('ai_providers.open_response',side_effect=error):
                    result = self.api.ai_test_profile(self.profile)
                self.assertFalse(result['ok'])
                self.assertEqual(result['http_status'],status)
                self.assertIn(expected,result['message'])
                self.assertNotIn(self.profile['key'],json.dumps(result))
        for error,expected in ((TimeoutError('offline-key'),'超时'), (RuntimeError('offline-key'),'代理'),
                               (ValueError('offline-key'),'重定向')):
            with self.subTest(error=error),patch('ai_providers.open_response',side_effect=error):
                result = self.api.ai_test_profile(self.profile)
                self.assertFalse(result['ok'])
                self.assertIn(expected,result['message'])
                self.assertNotIn(self.profile['key'],json.dumps(result))
        for body in (b'<html>offline-key</html>', b'{"data": "offline-key"}',b'[{}]'):
            with self.subTest(body=body), patch('ai_providers.open_response',return_value=io.BytesIO(body)):
                result = self.api.ai_test_profile(self.profile)
                self.assertFalse(result['ok'])
                self.assertNotIn(self.profile['key'],json.dumps(result))

    def test_probe_claude_pagination_preserves_headers_and_catalog(self):
        form = dict(self.profile, id='', provider='claude', workspace='local')
        first = b'{"data":[{"id":"a"}],"has_more":true,"last_id":"a /"}'
        second = b'{"data":[{"id":"b","vision":true}]}'
        with patch('ai_providers.open_response', side_effect=[io.BytesIO(first),io.BytesIO(second)]) as opened:
            result = self.api.ai_test_profile(form)
        self.assertEqual(result['model_count'],2)
        self.assertTrue(result['image_input'])
        self.assertEqual(result['protocol_hint'],'Claude')
        self.assertEqual(self.api.models,{})
        page = opened.call_args.args[0]
        self.assertEqual((page.get_method(),page.full_url),('GET',self.profile['base_url']+'/models?after_id=a%20%2F'))
        self.assertEqual(page.get_header('Anthropic-workspace-id'),'local')
        with patch('ai_providers.open_response',side_effect=[io.BytesIO(first),io.BytesIO(first)]) as opened:
            self.assertFalse(self.api.ai_test_profile(form)['ok'])
        self.assertEqual(opened.call_count,2)

    def test_save_and_refresh_both_relay_connection_types(self):
        for provider in ('responses','compatible'):
            state = self.api.save_profile(dict(self.profile,id='',provider=provider))
            pid = state['active']
            with patch.object(self.api,'_request',return_value={'models':[{'name':'models/opaque'}]}):
                self.assertEqual(self.api.list_models(pid)[0]['id'],'opaque')
            saved = self.api.save_profile(dict(self.api._profile(pid),key=''))
            self.assertEqual(saved['active'],pid)
            self.assertNotIn(pid,self.api.models)

    def test_ui_gemini_detection_probe_picker_and_agy_progress(self):
        script = r'''
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const elements=new Map();
function element(){return {value:'',dataset:{},children:[],setAttribute(){},reportValidity(){return true;},
  append(child){this.children.push(child);},get childElementCount(){return this.children.length;},
  replaceChildren(fragment){this.children=fragment.children||[];}};}
global.$=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id);};
global.document={createElement:element,createDocumentFragment:element};
global.DeskI18n={translate:text=>text};
global.renderFailureAnalysis=()=>{};
for(const file of ['ai-integrations.js','ai-status.js'])
  vm.runInThisContext(fs.readFileSync(process.argv[2]+'/'+file,'utf8'));
const presets=JSON.parse(process.argv[3]),base=presets.gemini.base_url;
aiState={active:'relay',presets,profiles:[]};
const url=$('aiConfigURL'),key=$('aiConfigKey'),provider=$('aiConfigProvider'),name=$('aiConfigName');
for(const suffix of ['', '/v1','/v1beta','/v1beta/models','/v1beta/openai/models','/v1beta/openai/chat/completions/']){
  url.value='https://generativelanguage.googleapis.com'+suffix;
  provider.value='grok';name.value='Grok';autoDetectGoogleAPI('url');
  assert.equal(provider.value,'gemini');assert.equal(url.value,base);assert.equal(name.value,'Google Gemini');
}
provider.value='grok';url.value='https://generativelanguage.googleapis.com.invalid/v1';
key.value='sk-offline';autoDetectGoogleAPI('url');autoDetectGoogleAPI('key');assert.equal(provider.value,'grok');
key.value='AIza'+'offline';
for(const [id,old,oldName,expectedName] of [['','','','Google Gemini'],['relay',presets.grok.base_url+'/','Grok','Google Gemini'],
                                           ['relay',presets.grok.base_url,'我的连接','我的连接']]){
  aiConfigId=id;provider.value='grok';url.value=old;name.value=oldName;autoDetectGoogleAPI('key');
  assert.equal(provider.value,'gemini');assert.equal(url.value,base);assert.equal(name.value,expectedName);
}
provider.value='compatible';url.value='https://custom.invalid/v1';name.value='测试中转';autoDetectGoogleAPI('key');
assert.equal(provider.value,'gemini');assert.equal(name.value,'测试中转');assert.equal(url.value,'https://custom.invalid/v1');
url.value=base+'/models';$('aiSettingsDialog').open=true;
const ids=['gemini-4-pro','gemini-3-flash'];
global.api={ai_test_profile:async v=>{
  assert.equal(v.base_url,base);assert.equal(v.provider,'gemini');
  return {ok:true,latency_ms:8,model_count:2,sample_models:ids,protocol_hint:'Google Gemini',message:'支持图片输入'};
}};
(async()=>{
  await testAIConnection();
  assert.deepEqual($('aiConfigModels').children.map(b=>b.dataset.aiModel),ids);
  assert.equal($('aiTestConnection').disabled,false);
  assert.equal($('aiConnectionTestStatus').dataset.level,'ok');
  const stale=testAIConnection();resetAIConnectionTest();await stale;
  assert.equal($('aiConfigModelPicker').hidden,true);
  const state={pid:'local_agy',status:'thinking',summary:'查看光线',received_chars:0,timeline:[],usage:{}};
  renderAIActivity(state);
  assert.equal($('aiRequestBrief').textContent,state.summary);
  assert.equal($('aiResponseText').textContent,'尚未收到正文');
  renderAIActivity({...state,status:'receiving'});
  assert.equal($('aiRequestState').textContent,'正在读取附图');
  renderAIActivity({...state,status:'receiving',received_chars:2,raw_text:'正文'});
  assert.equal($('aiResponseText').textContent,'正文');assert.equal($('aiRequestBrief').textContent,'');
  aiState.active='local_agy';aiModelCatalogs.set('local_agy',[{id:'removed'}]);
  const cacheKey=JSON.stringify(['local_agy',null,'removed']);aiOptionCatalogs.set(cacheKey,{});
  const task={pid:'local_agy',id:'removed',running:true,activity:{},watchEpoch:1};
  api.ai_request_status=async()=>({status:'error',refresh_models:true});
  updateAIRequest=(request,state)=>{request.activity=state;};renderAIRequests=()=>{};
  let refreshes=0;refreshAPIModels=async()=>{refreshes++;};
  await endAIRequest(task,new Error('removed'));
  assert.equal(refreshes,1);assert(!aiModelCatalogs.has('local_agy'));assert(!aiOptionCatalogs.has(cacheKey));
})().catch(error=>{console.error(error);process.exitCode=1;});
'''
        with tempfile.TemporaryDirectory(prefix='google_ui_') as directory:
            path = Path(directory) / 'check.js'
            path.write_text(script, encoding='utf-8')
            for command in (['node', '--check', str(path)], ['node', str(path), str(SOURCE/'ui'), json.dumps(PRESETS)]):
                result = subprocess.run(command, capture_output=True, text=True, encoding='utf-8')
                self.assertEqual(result.returncode, 0, result.stderr)

    def test_ui_labels_and_refresh_flow(self):
        page = (SOURCE/'ui/index.html').read_text(encoding='utf-8')
        self.assertIn('自动协议 · 中转站',page)
        self.assertNotIn('合聚 API',page)
        self.assertIn('https://你的中转站/v1（勿填控制台）',page)
        self.assertIn('中转站可选自动协议或 OpenAI 兼容',page)
        guide = (SOURCE/'ui/app-guide.js').read_text(encoding='utf-8')
        self.assertIn('任意第三方中转站',guide)
        self.assertIn('手动选择不会被覆盖',guide)
        script = r'''
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const ui=process.argv[2],read=name=>fs.readFileSync(require('path').join(ui,name),'utf8');
const source='class MutationObserver {}\n'+read('locale.js')+'\n'+read('ai-integrations.js');
const elements=new Map();
global.$=id=>{if(!elements.has(id))elements.set(id,{value:'',disabled:false,textContent:'',close(){}});return elements.get(id);};
vm.runInThisContext(source);
let refreshes=0, savedProvider='', statuses=[];
global.aiWorkspaceRevision=0;global.currentAIWorkspace=()=>null;global.isAIWorkspaceCurrent=()=>true;
global.chatState={};global.chatStatus=(text)=>statuses.push(text);
renderAPIModelPicker=()=>{};renderAIControls=()=>{};global.renderChatState=()=>{};
loadAIModelOptions=async()=>{};
selectAI=async pid=>{aiState.active=pid;await loadSelectedAIModels();};
global.api={ai_save_profile:async value=>{savedProvider=value.provider;return {active:'relay',profiles:[{id:'relay',model:''}]};},
 ai_models:async pid=>{assert.equal(pid,'relay');refreshes++;return [{id:'opaque',name:'opaque'}];}};
(async()=>{
 for(const provider of ['responses','compatible']){
  aiState={active:'relay',profiles:[{id:'relay',model:''}]};aiConfigId='relay';
  $('aiConfigProvider').value=provider;$('apiModel').value='';aiModelCatalogs.set('relay',[{id:'stale'}]);
  await saveAIConnection({preventDefault(){}});
  assert.equal(savedProvider,provider);assert.equal(aiModelCatalogs.get('relay')[0].id,'opaque');
  assert.equal($('aiSaveConnection').disabled,false);
  await refreshAPIModels(true);
 }
 assert.equal(refreshes,4);assert(statuses.some(s=>s.includes('自动协议、思考选项与看图能力以接口声明为准')));
 api.ai_models=async()=>{throw new Error('offline fixture');};await refreshAPIModels(true);
 assert.equal(aiModelsLoading,false);assert.equal(aiModelsError,true);
 assert(statuses.some(s=>s.includes('模型列表读取失败：offline fixture')));
 console.log('relay UI save/refresh/error: OK');
})().catch(error=>{console.error(error);process.exitCode=1;});
'''
        with tempfile.TemporaryDirectory(prefix='relay_ui_') as directory:
            path = Path(directory)/'check.js'
            path.write_text(script,encoding='utf-8')
            for command in (['node','--check',str(path)], ['node',str(path),str(SOURCE/'ui')]):
                result = subprocess.run(command,capture_output=True,text=True,encoding='utf-8')
                self.assertEqual(result.returncode,0,result.stderr)


if __name__ == '__main__':
    unittest.main()

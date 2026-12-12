"""Offline relay catalogs, automatic protocols, declared options and UI contracts."""
import copy
from email.message import Message
import io
import json
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import urllib.error

from ai_model_options import DEFAULT, external_capabilities, resolve_auto_profile
from ai_providers import (AIProviders, PRESETS, is_heju_auto, model_request_profile, validate_url,
                          _build_incomplete_retry_candidates, _retry_output_limit)
from ai_runtime import AIReplyError, RequestTrace, read_chat_stream, read_claude_stream
from chatgpt_client import ChatGPTClient, decode_reply_json, read_completed_response
from send_filter_settings import DEFAULT_SEND_FILTER

SOURCE = Path(__file__).resolve().parent
PROFILE = dict(id='relay', provider='responses', name='Relay',
               base_url='https://relay.example.com/v1', key='offline-key', model='opaque', workspace='')
CLAUDE = {'thinking': {'types': {'adaptive': {'supported': True}, 'disabled': {'supported': True}}},
          'effort': {'low': {'supported': True}, 'high': {'supported': True}}}
OPENAI = {'supported_reasoning_levels': [{'effort': 'low'}, {'effort': 'high'}],
          'supported_reasoning_modes': ['standard', 'pro'], 'service_tiers': [{'id': 'priority'}]}


def event_stream(*events):
    stream = io.BytesIO(''.join('data: ' + json.dumps(event) + '\n\n' for event in events).encode())
    stream.headers = Message()
    stream.headers['Content-Type'] = 'text/event-stream'
    return stream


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


class OfflineTests(unittest.TestCase):
    def setUp(self):
        for name in ('socket.socket.connect', 'socket.socket.connect_ex', 'socket.create_connection',
                     'socket.getaddrinfo', 'socket.socket.sendto'):
            guard = patch(name, side_effect=AssertionError('offline tests must not use network'))
            guard.start()
            self.addCleanup(guard.stop)
        temp = tempfile.TemporaryDirectory(prefix='ai_providers_test_')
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
            args = run.call_args.args[0]
            self.assertEqual(args[args.index('--model') + 1], 'vision')
            self.assertIn('model_reasoning_effort="ultra"', args)
            self.assertIn('service_tier="fast"', args)
            with self.assertRaisesRegex(ValueError, '未列出'):
                self.api.research_session(select, DEFAULT_SEND_FILTER)
            select.update(model='vision', reasoning=dict(DEFAULT, effort='high'))
            with self.assertRaisesRegex(ValueError, '强度'):
                self.api.research_session(select, DEFAULT_SEND_FILTER)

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
                with self.assertRaisesRegex(RuntimeError, 'captured'):
                    call('inspect', {}, schema, [])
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
                                        {'name':'image_title', 'schema':{'type':'object'}}, DEFAULT)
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
            resolve_auto_profile(self.profile, {'endpoint_types':['gemini']})
        for value in ([], [' ', '\t']):
            self.assertIs(resolve_auto_profile(self.profile, {'endpoint_types':value, 'capabilities':CLAUDE}), self.profile)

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
        self.assertEqual(json.loads(requests[-1].data)['max_tokens'],16384)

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
        self.assertEqual(sent[0]['max_tokens'], 16384)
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
                {'name': 'image_title', 'schema': {'type': 'object'}}, DEFAULT,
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
                {'name': 'image_title', 'schema': {'type': 'object'}}, DEFAULT,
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
                {'name': 'image_title', 'schema': {'type': 'object'}}, DEFAULT,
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
                                    {'name': 'image_title', 'schema': {'type': 'object'}}, DEFAULT)
            with self.assertRaisesRegex(AIReplyError, '连续出图回复不完整'):
                self.api._complete(self.profile, 'opaque', 'system', [{'role': 'user', 'content': 'hi'}],
                                    {'name': 'image_title', 'schema': {'type': 'object'}}, DEFAULT, retry_incomplete=False)

    def run_reply(self, provider='compatible', **kwargs):
        self.api.models['relay'] = [{'id': 'opaque', 'endpoint_types': [provider],
                                     'max_output_tokens': 16384, **OPENAI}]
        return self.api._complete(
            dict(self.profile, provider=provider), 'opaque', 'system',
            [{'role': 'user', 'content': 'hello'}],
            {'name': 'image_title', 'schema': {'type': 'object'}}, DEFAULT, **kwargs)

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
                    {'name': 'image_title', 'schema': {'type': 'object'}}, DEFAULT,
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

    def test_validate_url_and_preset_label(self):
        self.assertEqual(PRESETS['responses']['label'], '自动协议 · 中转站 / 合聚 API')
        self.assertEqual(validate_url(' https://relay.example.com/v1/ '), PROFILE['base_url'])
        self.assertEqual(validate_url('http://localhost:8000/v1'), 'http://localhost:8000/v1')
        with self.assertRaisesRegex(ValueError, '^这是控制台页面，不是 API 地址；请填写服务商提供的 /v1 接口基础地址（如 https://www.hejuapi.com/v1）$'):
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

    def test_ui_labels_and_refresh_flow(self):
        page = (SOURCE/'ui/index.html').read_text(encoding='utf-8')
        self.assertIn('自动协议 · 中转站 / 合聚 API',page)
        self.assertIn('https://你的中转站/v1（或 https://www.hejuapi.com/v1，勿填控制台）',page)
        self.assertIn('中转站可选自动协议或 OpenAI 兼容',page)
        guide = (SOURCE/'ui/app-guide.js').read_text(encoding='utf-8')
        self.assertIn('任意第三方中转站',guide)
        self.assertIn('手动选择不会被覆盖',guide)
        script = r'''
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const source=fs.readFileSync(process.argv[2],'utf8');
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
            for command in (['node','--check',str(path)], ['node',str(path),str(SOURCE/'ui/ai-integrations.js')]):
                result = subprocess.run(command,capture_output=True,text=True,encoding='utf-8')
                self.assertEqual(result.returncode,0,result.stderr)


if __name__ == '__main__':
    unittest.main()

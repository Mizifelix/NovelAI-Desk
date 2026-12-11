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
from ai_providers import AIProviders, PRESETS, is_heju_auto, model_request_profile, validate_url
from ai_runtime import AIReplyError

SOURCE = Path(__file__).resolve().parent
PROFILE = dict(id='relay', provider='responses', name='Relay',
               base_url='https://relay.example.com/v1', key='offline-key', model='opaque', workspace='')
CLAUDE = {'thinking': {'types': {'adaptive': {'supported': True}, 'disabled': {'supported': True}}},
          'effort': {'low': {'supported': True}, 'high': {'supported': True}}}
OPENAI = {'supported_reasoning_levels': [{'effort': 'low'}, {'effort': 'high'}],
          'supported_reasoning_modes': ['standard', 'pro'], 'service_tiers': [{'id': 'priority'}]}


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
                    'https://relay.example.com/v1#x','https://relay.example.com/v1/models','https://relay.example.com/v1/messages',
                    'https://relay.example.com/v1/chat/completions','https://relay.example.com/v1/responses'):
            with self.subTest(url=url), self.assertRaises(ValueError):
                validate_url(url)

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
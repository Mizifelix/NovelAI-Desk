import copy
import json
from test_storage_support import TemporaryLibrary
import unittest
from unittest.mock import patch

from app import Api
import ai_review as review
from ai_runtime import AIReplyError


class AIReviewTests(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryLibrary()
        self.addCleanup(self.tmp.cleanup)
        self.api = Api(self.tmp.name)
        self.config = {**copy.deepcopy(review.DEFAULTS), 'enabled': True, 'pid': 'other-api', 'model': 'fixture-model'}
        self.source = {'fields': {field: ['age 17, age 20, safety cue'] for field in review.FIELDS},
                       'instruction': 'read only', 'context': {'characters': [{'name': 'Alice'}]}}
        self.result = {'summary': '线索不等于违规', 'findings': [
            {'risk_type': risk, 'field': field, 'terms': [term], 'reason': '需要核对'}
            for risk, field, term in zip(review.RISKS, review.FIELDS, ['age 17', 'age 20', 'safety cue'])]}
        self.api.save_ai_review_settings('prompt_inspector_ai_review', self.config)
        self.api.save_ai_review_settings('ai_failure_diagnosis', self.config)

    def test_default_disabled_and_no_provider_call(self):
        self.api._store.put('prompt_inspector_ai_review', {})
        self.assertFalse(self.api.ai_review_settings()['prompt_inspector_ai_review']['enabled'])
        self.assertFalse(self.api.ai_review_settings()['ai_failure_diagnosis']['automatic'])
        with patch.object(self.api._ai, 'review_text') as call:
            with self.assertRaisesRegex(ValueError, '开启'):
                self.api.ai_review_prompt(self.source, 'image:fixture')
        call.assert_not_called()

    def test_strict_schema_types_fields_original_terms_and_targets(self):
        self.assertEqual(review.validate(self.result, self.source), self.result)
        variants=[]
        for field, value in [('terms', []), ('terms', ['invented']), ('risk_type', 'unknown'), ('field', 'unknown_field'), ('reason', '')]:
            bad=copy.deepcopy(self.result);bad['findings'][0][field]=value;variants.append(bad)
        bad=copy.deepcopy(self.result);bad['extra']=True;variants.append(bad)
        for bad in variants:
            with self.subTest(bad=bad), self.assertRaises(ValueError):review.validate(bad, self.source)
        instruction_result = {'summary': '指令线索', 'findings': [
            {'risk_type': 'policy', 'field': 'instruction', 'terms': ['read only'], 'reason': '指令命中'}]}
        self.assertEqual(review.validate(instruction_result, self.source), instruction_result)
        with self.assertRaises(ValueError):review.validate(self.result, self.source, ['policy'])

    def test_api_path_preserves_draft_and_history_and_actual_payload(self):
        before=copy.deepcopy(self.source)
        self.api._store.put('draft', before)
        self.api._ai.config['profiles']=[{'id':'other-api','provider':'compatible','key':'fixture','base_url':'https://offline.invalid','name':'fixture','workspace':''}]
        def request(profile, path, payload, emit, **kwargs):
            self.assertEqual(profile['id'], 'other-api')
            content=payload['messages'][-1]['content'][0]['text']
            body=json.loads(content)
            self.assertEqual(body['snapshot'], before)
            self.assertEqual(payload['model'], 'fixture-model')
            self.assertIn('只读', payload['messages'][0]['content'])
            emit('outbound', {'messages':[{'role':'user','texts':[content]}]})
            return json.dumps(self.result)
        with patch.object(self.api._ai, '_selected_options', return_value={'mode':'default','effort':'default','speed':'default'}), patch.object(self.api._ai, '_request', side_effect=request) as call:
            self.assertEqual(self.api.ai_review_prompt(self.source, 'image:fixture'), self.result)
        self.assertEqual(call.call_count, 1)
        self.assertEqual(self.source, before)
        self.assertEqual(self.api._store.get('draft', None), before)
        trace=list(self.api._ai.traces.values())[-1].snapshot()
        self.assertEqual(trace['operation'], 'prompt_review')
        self.assertIn('age 17', str(trace['outbound']))
        self.assertEqual(self.api._store.get('ai_history:other-api', []), [])

    def test_chatgpt_responses_path_and_selected_account(self):
        self.config.update(pid='chatgpt', chatgpt_profile_id='account-two')
        self.api.save_ai_review_settings('prompt_inspector_ai_review', self.config)
        client=self.api._chatgpt
        with patch.object(client, '_token', return_value='fixture') as token, patch.object(client, '_reasoning', return_value={'mode':'default','effort':'default','speed':'default'}), \
             patch.object(client, '_open') as opened, patch('chatgpt_client.read_completed_response', return_value=json.dumps(self.result)):
            self.assertEqual(self.api.ai_review_prompt(self.source, 'image:fixture'), self.result)
        token.assert_called_once_with('account-two')
        args=opened.call_args.args
        self.assertTrue(args[0].endswith('/responses'))
        self.assertEqual(json.loads(args[1]['input'][0]['content'])['snapshot'], self.source)
        self.assertEqual(args[1]['text']['format'], review.schema())
        self.assertFalse(args[1]['store'])

    def failure(self, status='refused', operation='prompt', rid='failed'):
        trace=self.api._ai._begin('refusing-api', rid, 'old-model', operation, workspace_id='image:fixture')
        trace.emit('outbound', {'messages':[{'role':'user','texts':['network fixture term']} ]})
        trace.finish(status, 'fixture failure')
        return trace

    def test_all_failure_states_use_actual_body_and_another_provider(self):
        for status in ('refused', 'empty', 'incomplete', 'error'):
            self.failure(status, rid=status)
            result={'cause':'原因未确认', 'suspected_terms':[{'term':'fixture term','field':'instruction','reason':'仅线索','confidence':0.3}]}
            def provider(config, source, workspace, diagnosis):
                self.assertEqual(config['pid'], 'other-api')
                self.assertEqual(config['model'], 'fixture-model')
                self.assertEqual(source['status'], status)
                self.assertIn('network fixture term', str(source['outbound']))
                self.assertEqual(workspace, 'image:fixture')
                self.assertTrue(diagnosis)
                return review.validate(result, source, diagnosis=True)
            with patch.object(self.api._ai, 'review_text', side_effect=provider):
                self.assertEqual(self.api.ai_analyze_failure('refusing-api', status), result)

    def test_automatic_once_even_after_diagnostic_failure(self):
        self.failure()
        self.config['automatic']=True
        self.api.save_ai_review_settings('ai_failure_diagnosis', self.config)
        with patch.object(self.api._ai, 'review_text', side_effect=AIReplyError('refused','fixture')) as call:
            with self.assertRaises(AIReplyError):self.api.ai_analyze_failure('refusing-api','failed',True)
            with self.assertRaisesRegex(ValueError,'已自动'):self.api.ai_analyze_failure('refusing-api','failed',True)
        self.assertEqual(call.call_count, 1)

    def test_self_analysis_and_disabled_auto_rejected(self):
        for operation in ('prompt_review','failure_diagnosis'):
            self.failure(operation=operation, rid=operation)
            with self.assertRaisesRegex(ValueError,'不能'):self.api.ai_analyze_failure('refusing-api',operation)
        self.failure()
        with self.assertRaisesRegex(ValueError,'未开启'):self.api.ai_analyze_failure('refusing-api','failed',True)

    def test_diagnostic_confidence_and_terms_validation(self):
        result={'cause':'network error','suspected_terms':[{'term':'network','field':'instruction','reason':'only evidence','confidence':0.1}]}
        self.assertEqual(review.validate(result, {'message':'network error'}, diagnosis=True),result)
        for value in (True, -1, 2, float('nan')):
            result['suspected_terms'][0]['confidence']=value
            with self.assertRaises(ValueError):review.validate(result, {'message':'network error'}, diagnosis=True)

    def test_settings_validate_and_persist(self):
        self.assertTrue(self.api.ai_review_settings()['prompt_inspector_ai_review']['auto_fill'])
        self.assertEqual(self.api.ai_review_settings()['prompt_inspector_ai_review']['auto_fill_target'], 'current')
        saved = self.api.save_ai_review_settings('ai_failure_diagnosis', {**self.config, 'auto_fill': False, 'auto_fill_target': 'global'})
        self.assertFalse(saved['auto_fill'])
        self.assertEqual(saved['auto_fill_target'], 'global')
        for key in ('enabled', 'automatic', 'auto_fill'):
            bad = {**self.config, key: 1}
            with self.assertRaises(ValueError):self.api.save_ai_review_settings('ai_failure_diagnosis', bad)
        with self.assertRaises(ValueError):
            self.api.save_ai_review_settings('ai_failure_diagnosis', {**self.config, 'auto_fill_target': 'other'})
        self.assertEqual(self.api.ai_review_settings()['prompt_inspector_ai_review'], self.config)

    def test_concise_fallback_uses_failed_request_model_when_unconfigured(self):
        self.api.save_ai_review_settings('ai_failure_diagnosis', copy.deepcopy(review.DEFAULTS))
        self.failure('refused', rid='concise-fail')
        with self.assertRaisesRegex(ValueError, '请选择分析连接与模型'):
            self.api.ai_analyze_failure('refusing-api', 'concise-fail', True)
        diag_result = {'cause': '疑似触发词', 'suspected_terms': [
            {'term': 'network fixture term', 'field': 'scene_positive', 'reason': 'clue', 'confidence': 0.7}]}
        seen = []
        def provider(config, source, workspace, diagnosis):
            seen.append((config['pid'], config['model'], workspace, diagnosis))
            return review.validate(diag_result, source, diagnosis=True)
        with patch.object(self.api._ai, 'review_text', side_effect=provider):
            self.assertEqual(self.api.ai_analyze_failure('refusing-api', 'concise-fail', True, True), diag_result)
        self.assertEqual(seen, [('refusing-api', 'old-model', 'image:fixture', True)])
        with self.assertRaisesRegex(ValueError, '已自动'):
            self.api.ai_analyze_failure('refusing-api', 'concise-fail', True, True)

    def test_concise_mode_does_not_bypass_disabled_pre_send_review(self):
        self.api.save_concise_mode(True)
        self.api.save_concise_auto_audit(True)
        self.api.save_ai_review_settings('prompt_inspector_ai_review', {**self.config, 'enabled': False})
        with self.assertRaisesRegex(ValueError, '请先开启额外 AI 审查'):
            self.api.ai_review_prompt(self.source, 'image:fixture', True)


if __name__ == '__main__':unittest.main()

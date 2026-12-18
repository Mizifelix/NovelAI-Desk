import copy
import io
import json
import math
from test_storage_support import TemporaryLibrary
import unittest
from unittest.mock import patch
import zipfile

from app import Api, DEFAULT, MODELS, build_request, estimate_cost
from test_app import OfflinePromptTests, fixture


ACCOUNT = {'tier': 3, 'active': True, 'anlas': 1872,
           'usage': {'isNegative': False, 'percent': 100, 'purchasedPercent': 0}}


class CostTests(OfflinePromptTests):
    def setUp(self):
        self.temp = TemporaryLibrary()
        self.api = Api(self.temp.name)
        token = patch.object(self.api, '_token', return_value='offline-fixture')
        token.start(); self.addCleanup(token.stop)
        # The old assertion now observes the per-account queue, not a removed mutex.
        from types import SimpleNamespace
        self.api._generating = SimpleNamespace(locked=lambda: any(
            task['status'] in ('queued', 'running') for task in self.api._generation_queue.tasks.values()))
        self.draft = dict(copy.deepcopy(DEFAULT), positive='fixture', seed=42)
        self.account = copy.deepcopy(ACCOUNT)

    def tearDown(self):
        self.temp.cleanup()

    def quote(self, **fields):
        return estimate_cost(dict(self.draft, **fields), self.account)

    def archive(self):
        output = io.BytesIO()
        with zipfile.ZipFile(output, 'w') as archive:
            archive.writestr('fixture.png', fixture()[0])
        return output.getvalue()

    def test_verified_website_prices(self):
        cases = [('nai-diffusion-5-full',1216,832,28,0),
                 ('nai-diffusion-5-full',1216,832,29,30),
                 ('nai-diffusion-5-full',1024,1536,28,45),
                 ('nai-diffusion-4-5-full',1216,832,50,33),
                 ('nai-diffusion-4-5-full',1024,1536,28,30)]
        for model, width, height, steps, price in cases:
            with self.subTest(model=model, steps=steps, size=(width,height)):
                self.assertEqual(self.quote(model=model,width=width,height=height,steps=steps)['per_image'],price)

    def test_all_models_steps_sizes_batch_formula(self):
        self.account.update(tier=1)
        for model in MODELS:
            for width, height in [(64,64),(832,1216),(1216,832),(1024,1024),(1024,1536),(2048,2048)]:
                previous = 0
                for step in range(1,51):
                    with self.subTest(model=model,size=(width,height),step=step):
                        q = self.quote(model=model,width=width,height=height,steps=step,count=50)
                        base = math.ceil(width*height*(2.951823174884865e-6 + 5.753298233447344e-7*step))
                        expected = max(math.ceil(base*(1.5 if model.startswith('nai-diffusion-5-') else 1)),2)
                        self.assertEqual(q['per_image'],expected)
                        self.assertEqual(q['total'],expected*50)
                        self.assertGreaterEqual(expected,previous)
                        previous = expected

    def test_opus_free_boundary_and_sequential_batch(self):
        for model in MODELS:
            self.assertEqual(self.quote(model=model,width=1024,height=1024,steps=28,count=50)['total'],0)
            self.assertGreater(self.quote(model=model,width=1024,height=1024,steps=29)['total'],0)
            self.assertGreater(self.quote(model=model,width=1088,height=1024,steps=28)['total'],0)

    def test_inactive_opus_is_paid(self):
        self.account['active'] = False
        self.assertGreater(self.quote()['total'],0)

    def test_v45_does_not_use_v5_allowance(self):
        self.account['usage'] = {'isNegative':True,'percent':0,'purchasedPercent':0}
        self.assertEqual(self.quote()['mode'],'free')
        self.assertGreater(self.quote(model='nai-diffusion-5-full')['total'],0)

    def test_fractional_v5_allowance_at_zero_percent(self):
        self.account['usage']['percent'] = 0
        self.assertEqual(self.quote(model='nai-diffusion-5-full')['mode'],'allowance')
        self.assertEqual(self.quote(model='nai-diffusion-5-full')['total'],0)

    def test_missing_v5_usage_is_not_assumed_free(self):
        self.account['usage'] = None
        q = self.quote(model='nai-diffusion-5-full')
        self.assertEqual(q['mode'],'uncertain')
        self.assertGreater(q['total'],0)

    def test_missing_account_no_network_no_free_claim(self):
        with patch.object(self.api,'account') as account:
            self.assertFalse(self.api.quote_cost(self.draft)['known'])
        account.assert_not_called()

    def test_invalid_preview_inputs(self):
        for fields in [{'steps':0},{'steps':51},{'steps':28.5},{'count':0},{'count':51},
                       {'count':float('nan')},{'width':831},{'width':2112},{'height':0},{'model':'unknown'}]:
            with self.subTest(fields=fields),self.assertRaises(ValueError): self.quote(**fields)

    def test_quote_does_not_require_prompt(self):
        self.assertTrue(self.quote(positive='',characters=[])['known'])

    def test_affordability_checks_whole_batch(self):
        self.account['anlas'] = 59
        q = self.quote(width=1024,height=1536,count=2)
        self.assertEqual(q['total'],60)
        self.assertEqual(q['after'],-1)
        self.assertFalse(q['affordable'])

    def test_step_table_has_all_fifty_without_network(self):
        self.api._account = self.account
        with patch.object(self.api,'account') as account:
            rows = self.api.cost_steps(self.draft)
        account.assert_not_called()
        self.assertEqual([q['steps'] for q in rows],list(range(1,51)))
        self.assertEqual(rows[27]['total'],0)
        self.assertGreater(rows[28]['total'],0)

    def test_refresh_updates_cached_quote(self):
        with patch.object(self.api,'account',return_value=self.account) as account:
            self.api.quote_cost(self.draft, True)
            self.assertTrue(self.api.quote_cost(self.draft)['known'])
        account.assert_called_once()

    def test_unapproved_paid_request_never_sent(self):
        draft = dict(self.draft,steps=29)
        with patch.object(self.api,'account',return_value=self.account),patch.object(self.api,'_request') as request:
            result = self.api.generate(draft)
        self.assertEqual(result['status'],'approval_required')
        request.assert_not_called()
        self.assertEqual(self.api.revisions(),[])

    def test_approved_paid_request_archives_once(self):
        draft = dict(self.draft,steps=29,count=50)
        price = self.quote(steps=29)['per_image']
        with patch.object(self.api,'account',return_value=self.account),patch.object(self.api,'_request',return_value=self.archive()) as request:
            result = self.api.generate(draft,price)
        self.assertEqual(result['status'],'generated')
        request.assert_called_once()
        self.assertEqual(request.call_args.args[1]['parameters']['n_samples'],1)
        self.assertEqual(len(result['ids']),1)

    def test_free_request_needs_no_paid_approval(self):
        with patch.object(self.api,'account',return_value=self.account),patch.object(self.api,'_request',return_value=self.archive()) as request:
            self.assertEqual(self.api.generate(self.draft)['status'],'generated')
        request.assert_called_once()

    def test_balance_insufficient_blocks_network(self):
        self.account['anlas'] = 0
        with patch.object(self.api,'account',return_value=self.account),patch.object(self.api,'_request') as request:
            self.assertEqual(self.api.generate(dict(self.draft,steps=29),100)['status'],'insufficient')
        request.assert_not_called()

    def test_v5_allowance_exhausted_after_quote_requires_approval(self):
        draft = dict(self.draft,model='nai-diffusion-5-full')
        self.api._account = copy.deepcopy(self.account)
        self.assertEqual(self.api.quote_cost(draft)['total'],0)
        self.account['usage']['isNegative'] = True
        with patch.object(self.api,'account',return_value=self.account),patch.object(self.api,'_request') as request:
            self.assertEqual(self.api.generate(draft,0)['status'],'approval_required')
        request.assert_not_called()

    def test_quote_increase_requires_new_approval(self):
        with patch.object(self.api,'account',return_value=self.account),patch.object(self.api,'_request') as request:
            self.assertEqual(self.api.generate(dict(self.draft,steps=50),2)['status'],'approval_required')
        request.assert_not_called()

    def test_queue_retry_rechecks_original_ceiling_after_allowance_runs_out(self):
        from generation_queue import GenerationLocked
        draft = dict(self.draft, model='nai-diffusion-5-full')
        exhausted = copy.deepcopy(self.account)
        exhausted['usage']['isNegative'] = True
        with patch.object(self.api, 'account', side_effect=[self.account, exhausted]) as account, \
                patch.object(self.api, '_request', side_effect=GenerationLocked('busy', 0)) as request:
            result = self.api.generate(draft, 0)
        self.assertEqual(result['status'], 'approval_required')
        self.assertGreater(result['quote']['per_image'], 0)
        self.assertEqual(account.call_count, 2)
        request.assert_called_once()

    def test_account_error_stops_before_generation(self):
        with patch.object(self.api,'account',side_effect=OSError('network fixture')),patch.object(self.api,'_request') as request:
            with self.assertRaisesRegex(OSError,'network fixture'): self.api.generate(self.draft)
        request.assert_not_called()
        self.assertFalse(self.api._generating.locked())

    def test_invalid_prompt_checked_before_account(self):
        with patch.object(self.api,'account') as account:
            with self.assertRaisesRegex(ValueError,'提示词'): self.api.generate(dict(self.draft,positive=''))
        account.assert_not_called()

    def test_invalid_approval_rejected(self):
        for amount in [-1,float('nan'),float('inf'),'yes',True,False]:
            with self.subTest(amount=amount),self.assertRaises(ValueError): self.api.generate(self.draft,amount)

    def test_model_character_limits_distinguish_v45_and_v5(self):
        character = {'name':'fixture','positive':'red coat','negative':'hat','centers':[{'x':.5,'y':.5}]}
        draft = dict(self.draft,characters=[character]*7)
        with self.assertRaisesRegex(ValueError,'角色数量'): build_request(draft)
        draft['model'] = 'nai-diffusion-5-full'
        self.assertEqual(len(build_request(draft)['parameters']['v4_prompt']['caption']['char_captions']),7)


if __name__ == '__main__': unittest.main(verbosity=2)

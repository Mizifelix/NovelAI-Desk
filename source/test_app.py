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

    def test_reverse_two_tasks_duplicate_output_and_trial(self):
        from unittest.mock import Mock
        api = self.api
        source = api._store.archive(self.data, '原稿', folder='普通')
        before = api._store.run('SELECT filename FROM images WHERE id=?', (source,))[0]['filename']
        spec = dict(image_id=source, example_id=source, result_id=None, version=None, goal='', online=False,
                    rounds=1, batch=1, patience=1, budget=100, folder='普通', settings=None)
        frame = dict(DEFAULT, count=1, positive='garden', seed=77)
        packet = io.BytesIO()
        with zipfile.ZipFile(packet, 'w') as z:
            z.writestr('image.png', self.data)
        api._request = Mock(return_value=packet.getvalue())
        api._token = Mock(return_value='offline')
        api.account = Mock(return_value=dict(tier=3, active=True, anlas=100, usage=None))
        def ask(rules, data, schema, images):
            if schema['name'] == 'reverse_observe':
                return dict(analysis='构图', keywords=['水彩'])
            return dict(choice=0, rationale='水彩', next_test='色彩', materials=[], blend=[], artist_percent=100,
                        guidance_delta=0, prompt=dict(positive='garden', negative='', characters=[]))
        api._ai.research_session = Mock(return_value=ask)
        jobs = [api.reverse_auto_prepare(dict(spec, selection=dict(pid='local_codex', model='Codex CLI',
                workspace_id='image:'+source, window_id=key)), DEFAULT) for key in ('a', 'b')]
        self.assertFalse((self.root / 'images' / '推理').exists())
        self.assertNotEqual(jobs[0]['folder'], jobs[1]['folder'])
        ids = [source]
        for key, job in zip(('a', 'b'), jobs):
            version = api.reverse_auto_step(job['id'], 'plan')['version']
            self.assertEqual((version['window_id'], version['folder']), (key, job['folder']))
            ids.extend(api.reverse_auto_generate(job['id'], frame, 'gen-' + key)['ids'])
            ids.extend(api.reverse_trial_generate(source, source, version['number'], frame, 100, None, 'try-'+key)['ids'])
            for iid in ids[-2:]:
                row = api._store.run('SELECT filename FROM images WHERE id=?', (iid,))[0]
                self.assertEqual(Path(row['filename']).parent.as_posix(), job['folder'])
                self.assertTrue((self.root / 'images' / row['filename']).is_file())
            api.reverse_auto_close(job['id'])
        self.assertEqual(len(set(ids)), 5)
        self.assertEqual(api._store.run('SELECT filename FROM images WHERE id=?', (source,))[0]['filename'], before)
        self.assertEqual([v['trials'] for v in api.reverse_research_state(source)['versions']], [ids[1:3], ids[3:]])

    def test_reverse_auto_budget_scores_and_best_branch(self):
        from unittest.mock import Mock
        api = self.api
        source = api._store.archive(self.data, '示例')
        api._artist_styles().save({'name': '水彩', 'text': '1.2::artist:leaf::'})
        spec = dict(image_id=source, example_id=source, result_id=None, version=None, goal='水彩', online=False,
                    rounds=4, batch=2, patience=2, budget=0, folder=None, settings=None,
                    selection={'pid': 'local_codex', 'model': 'Codex CLI', 'workspace_id': 'image:' + source})
        frame = dict(copy.deepcopy(DEFAULT), seed=42, positive='garden', scale=5.2)
        scores = iter([20, 23, 22, 20, 18, 17])
        def ask(rules, data, schema, images):
            if schema['name'] == 'reverse_observe':
                if data['round'] > 1:
                    self.assertEqual(data['best_review']['image_id'], ids[1])
                    self.assertEqual(data['last_review']['image_id'], ids[-1])
                    self.assertEqual(data['actual_generation']['seed'], 43)
                    self.assertEqual(data['recent_trials'][0]['version'], data['round'] - 1)
                    self.assertEqual(data['recent_trials'][0]['guidance'], 5.2)
                return {'analysis': '分层', 'keywords': ['水彩']}
            if schema['name'] == 'reverse_version':
                return {'choice': 1, 'rationale': '低饱和', 'next_test': '光线', 'materials': [], 'blend': [], 'artist_percent': 110,
                        'guidance_delta': 2, 'prompt': {'positive': 'garden', 'negative': '', 'characters': []}}
            self.assertEqual(schema['name'], 'reverse_score')
            self.assertEqual(data['actual_generation']['prompt']['positive'], 'garden')
            self.assertIn('丝袜', rules)
            self.assertIn('皮肤', rules)
            self.assertEqual(len(images), 2)
            value = next(scores)
            return dict(composition=value, subject=value, style=value, lighting=value, evidence='构图近似', fix='调整光线')
        packets = []
        for i in range(6):
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, 'w') as z:
                z.writestr('image.png', fixture(color=f'#00550{i}')[0])
            packets.append(buf.getvalue())
        api._ai.research_session = Mock(return_value=Mock(side_effect=ask))
        api._token = Mock(return_value='offline')
        api._request = Mock(side_effect=packets)
        api.account = Mock(return_value=dict(tier=3, active=True, anlas=100, usage=None))
        prepared = api.reverse_auto_prepare(spec, DEFAULT)
        rid = prepared['id']
        self.assertEqual((prepared['quote']['count'], prepared['ai_calls']), (8, 16))
        self.assertFalse(api._ai.research_session.return_value.called)
        ids = []
        for r in range(3):
            state = api.reverse_auto_step(rid, 'plan')
            v = state['version']
            self.assertEqual(v['parent'], 1 if r else None)
            self.assertEqual(v['result_id'], ids[1] if r else None)
            self.assertEqual(v['auto']['scale'], 5.2)
            self.assertIn('1.32::artist:leaf::', v['prompt']['positive'])
            for i in range(2):
                result = api.reverse_auto_generate(rid, dict(frame, seed=42+i), f'image-{r}-{i}')
                ids.extend(result['ids'])
                with self.assertRaisesRegex(ValueError, '未重复'):
                    api.reverse_auto_generate(rid, frame, 'duplicate')
                state = api.reverse_auto_step(rid, 'score')
        self.assertEqual((state['generated'], state['phase'], state['best']['score']), (6, 'done', 92))
        self.assertIn('未提升', state['reason'])
        self.assertEqual(state['best']['image_id'], ids[1])
        api.reverse_auto_close(rid)
        self.assertFalse(api._research_jobs)
        self.assertEqual(api._request.call_count, 6)
        self.assertEqual(api._ai.research_session.call_count, 1)
        saved = Api(self.root).reverse_research_state(source)['versions']
        self.assertEqual([len(v['auto']['reviews']) for v in saved], [2, 2, 2])
        self.assertEqual(saved[0]['auto']['reviews'][1]['seed'], 43)
        self.assertNotIn('offline', json.dumps(saved))

    def test_reverse_continuous_crosses_limits_and_preserves_trial_prompts(self):
        from unittest.mock import Mock
        api = self.api
        source = api._store.archive(self.data, '样例')
        api._artist_styles().save({'name':'水彩', 'text':'artist:alpha, artist:beta, artist:gamma, 1.2::artist:leaf::'})
        spec = dict(image_id=source, example_id=source, result_id=None, version=None, goal='', online=False,
                    unlimited=True, batch=2, folder=None, settings=None,
                    selection={'pid':'local_codex', 'model':'Codex CLI', 'workspace_id':'image:'+source})
        def reply(rules, data, schema, images):
            if schema['name'] == 'reverse_observe':
                return dict(analysis='构图', keywords=['水彩'])
            if schema['name'] == 'reverse_version':
                return dict(choice=1, rationale='水彩', next_test='色彩', materials=[], blend=[dict(index=1,percent=25)], artist_percent=100, guidance_delta=0,
                            prompt=dict(positive='garden', negative='', characters=[]))
            self.assertEqual(len(images),2)
            self.assertNotEqual(images[0]['data'],images[1]['data'])
            return dict(composition=12, subject=20, style=12, lighting=12, evidence='构图', fix='调整')
        api._ai.research_session = Mock(return_value=Mock(side_effect=reply))
        api._token = Mock(return_value='offline')
        api.account = Mock(return_value=dict(tier=1, active=True, anlas=20000, usage=None))
        packet = io.BytesIO()
        with zipfile.ZipFile(packet, 'w') as z:
            z.writestr('image.png', fixture(color='#123456')[0])
        api._request = Mock(return_value=packet.getvalue())
        for bad in [dict(batch=0), dict(batch=51), dict(unlimited=1)]:
            with self.assertRaises(ValueError):
                api.reverse_auto_prepare({**spec, **bad}, DEFAULT)
        prepared = api.reverse_auto_prepare(spec, DEFAULT)
        rid = prepared['id']
        self.assertEqual((prepared['quote']['count'], prepared['ai_calls']), (2,4))
        self.assertFalse(api._request.called)
        self.assertFalse(api._ai.research_session.return_value.called)
        job = api._research_jobs[rid]
        job.round, job.generated, job.flat = 25, 50, 24
        from network_transport import UnsentConnectionError
        with patch.object(api, 'account', side_effect=UnsentConnectionError('offline')):
            self.assertEqual(api.reverse_auto_step(rid, 'plan')['status'], 'retry_connection')
        self.assertEqual((job.phase, job.round, job.generated), ('plan', 25, 50))
        self.assertFalse(api._ai.research_session.return_value.called)
        self.assertEqual(prepared['quote']['after'], 20000 - prepared['quote']['total'])
        for n in range(2):
            state = api.reverse_auto_step(rid, 'plan')
            self.assertTrue(state['version']['prompt']['positive'].startswith('garden, artist:alpha'))
            for i in range(2):
                frame = dict(DEFAULT, positive='real request', negative='extra', seed=100+n*2+i, count=1)
                if n == i == 0:
                    with patch.object(api, '_request', side_effect=UnsentConnectionError('offline')):
                        self.assertEqual(api.reverse_auto_generate(rid, frame, 'lost')['status'], 'retry_connection')
                    self.assertEqual((job.phase, job.generated), ('generate', 50))
                    self.assertFalse(api._generation_queue.tasks)
                    self.assertEqual(api._ai.research_session.return_value.call_count, 2)
                result = api.reverse_auto_generate(rid, frame, 'continuous-'+str(frame['seed']))
                if n == i == 0:
                    self.assertEqual(len(api.revisions()), 1)
                state = api.reverse_auto_step(rid, 'score')
                self.assertEqual(state['version']['auto']['reviews'][-1]['image_id'],result['ids'][0])
            self.assertEqual(state['phase'], 'plan')
        self.assertEqual((state['generated'], state['round']), (54,27))
        sent = api.reverse_trial_prompt(source, source, result['ids'][0])
        self.assertEqual((sent['prompt']['positive'], sent['prompt']['negative']), ('real request','extra'))
        api.account.return_value['anlas'] = 0
        before = api._ai.research_session.return_value.call_count
        with self.assertRaisesRegex(ValueError, '余额不足'):
            api.reverse_auto_step(rid, 'plan')
        self.assertEqual(api._ai.research_session.return_value.call_count, before)
        api.reverse_auto_close(rid)
        api.account.return_value['anlas'] = 20000
        finite = dict(spec,unlimited=False,batch=8,rounds=35,patience=0,budget=99999)
        large = api.reverse_auto_prepare(finite, DEFAULT)
        quote = large['quote']
        self.assertEqual((quote['count'],large['ai_calls']), (280,350))
        self.assertEqual(quote['total'], quote['per_image'] * 280)
        self.assertEqual(quote['after'],20000-quote['total'])
        api.reverse_auto_close(large['id'])
        with self.assertRaisesRegex(ValueError, '超过上限'):
            api.reverse_auto_prepare(dict(finite,budget=quote['total']-1), DEFAULT)
        api.account.return_value['anlas'] = quote['total']-1
        with self.assertRaisesRegex(ValueError, '余额不足'):
            api.reverse_auto_prepare(finite, DEFAULT)
        api.account.return_value['anlas'] = 20000
        rid = api.reverse_auto_prepare(dict(finite,rounds=2,batch=1), DEFAULT)['id']
        for i in range(2):
            api.reverse_auto_step(rid,'plan')
            api.reverse_auto_generate(rid,frame,'fixed-'+str(i))
            state = api.reverse_auto_step(rid,'score')
            self.assertEqual(state['phase'],'plan' if i==0 else 'done')
        api.reverse_auto_close(rid)
        rid = api.reverse_auto_prepare(spec, DEFAULT)['id']
        api._research_closing = True
        with self.assertRaisesRegex(ValueError, '已停止'):
            api.reverse_auto_step(rid, 'plan')
        api.reverse_auto_close(rid)

    def test_reverse_materials_scope_blend_and_candidate_rotation(self):
        from image_prompt_reverse import _apply_materials, _mix_artists
        prompt = dict(positive='two people', negative='blur', characters=[
            dict(name='甲', positive='1.1::sheer_tights::', negative='metal'),
            dict(name='乙', positive='jacket', negative='')])
        rows = [dict(part='袜面', owner=1, evidence='柔光', tags=['sheer tights','subtle hosiery sheen']),
                dict(part='外套', owner=2, evidence='绒面', tags=['velvet jacket'])]
        _apply_materials(prompt, rows)
        self.assertEqual(prompt['positive'], 'two people')
        self.assertEqual(prompt['characters'][0]['positive'], '1.1::sheer_tights::, subtle hosiery sheen')
        self.assertEqual(prompt['characters'][1]['positive'], 'jacket, velvet jacket')
        for bad in [dict(owner=3), dict(tags=['metal']), dict(tags=['artist:wrong']), dict(tags=['a,b'])]:
            with self.assertRaises(ValueError):
                _apply_materials(prompt, [{**rows[0], **bad}])
        matches = [{'text':s} for s in ['1.2::artist:leaf::', 'artist:leaf, 0.8::artist:blue::', 'artist:oak']]
        mix, tags = _mix_artists(matches, 1, 110, [dict(index=2,percent=50),dict(index=3,percent=40)])
        self.assertEqual([m['percent'] for m in mix], [110,50,40])
        self.assertEqual(tags, '1.32::artist:leaf::, 0.4::artist:blue::, 0.4::artist:oak::')
        for invalid in [1, 4]:
            mix, tags = _mix_artists(matches, 1, 100, [dict(index=invalid,percent=50),dict(index=2,percent=40)])
            self.assertEqual([m['index'] for m in mix], [1,2,3])
            self.assertTrue(mix[-1]['substitute'])
            self.assertEqual(mix[-1]['percent'], 50)
            self.assertEqual(tags.count('artist:leaf'), 1)
        self.assertEqual(len(_mix_artists(matches[:1],1,100,[dict(index=1,percent=50)])[0]),1)
        with self.assertRaises(ValueError):
            _mix_artists(matches, 1, 100, [dict(index=2,percent=81)])
        styles = self.api._artist_styles()
        for i in range(9):
            styles.save(dict(name='水彩 '+str(i), text='artist:sample'+str(i)))
        first = styles.research_candidates(['水彩'])
        used = {item['text'] for item in first}
        more = styles.research_candidates(['水彩'], seen=used, keep={first[0]['text']})
        self.assertEqual(more[0], first[0])
        self.assertEqual(len({r['text'] for r in more} - used), 3)

    def test_reverse_auto_limits_stop_and_price_change(self):
        from unittest.mock import Mock
        api = self.api
        source = api._store.archive(self.data, '示例')
        spec = dict(image_id=source, example_id=source, result_id=None, version=None, goal='', online=False,
                    rounds=1, batch=1, patience=1, budget=0, folder=None, settings=None,
                    selection={'pid': 'local_codex', 'model': 'Codex CLI', 'workspace_id': 'image:' + source})
        api._token = Mock(return_value='offline')
        api._request = Mock(side_effect=AssertionError('must not generate'))
        api.account = Mock(return_value=dict(tier=1, active=True, anlas=2000, usage=None))
        session = Mock(side_effect=[{'analysis': '景深', 'keywords': ['远景']},
                                    {'choice': 0, 'rationale': '自然', 'next_test': '景深', 'materials': [], 'blend': [], 'artist_percent': 100,
                                     'guidance_delta': 0, 'prompt': {'positive': 'garden', 'negative': '', 'characters': []}}])
        api._ai.research_session = Mock(return_value=session)
        for bad in [dict(batch=0), dict(rounds=0), dict(rounds=2**53), dict(patience=False), dict(patience=-1), {}]:
            with self.assertRaises(ValueError):
                api.reverse_auto_prepare({**spec, **bad}, DEFAULT)
        api.account.return_value['tier'] = 3
        job = api.reverse_auto_prepare(spec, DEFAULT)['id']
        api.reverse_auto_stop(job)
        with self.assertRaisesRegex(ValueError, '已停止'):
            api.reverse_auto_step(job, 'plan')
        api.reverse_auto_close(job)
        self.assertFalse(session.called)
        job = api.reverse_auto_prepare(spec, DEFAULT)['id']
        api.reverse_auto_step(job, 'plan')
        api.account.return_value['tier'] = 1
        result = api.reverse_auto_generate(job, dict(DEFAULT, positive='garden'), 'cost-up')
        self.assertEqual(result['status'], 'approval_required')
        api.reverse_auto_close(job)
        self.assertFalse(api._request.called)

    def test_reverse_study_branches_match_real_tags_and_keep_editor(self):
        api = self.api
        image = api._store.archive(self.data, '示例')
        other = api._store.archive(fixture(color='#555566')[0], '其他')
        trial = api._store.archive(fixture(color='#667788')[0], '试图', parent_id=image)
        api._artist_styles().save({'name': '水彩', 'text': '1.2::artist:leaf, private words::, sky'})
        selection = {'workspace_id': 'image:' + image, 'pid': 'test', 'model': 'vision',
                     'chatgpt_profile_id': None, 'reasoning': {}}
        before = api._store.get('image_draft:' + image, None)
        replies = [{'analysis': '斜构图', 'keywords': ['水彩']},
                   {'choice': 1, 'rationale': '低饱和', 'next_test': '调整光线', 'materials': [], 'blend': [],
                    'prompt': {'positive': 'garden', 'negative': 'noise', 'characters': []}}]
        def study(result=None, base=None):
            return api.reverse_research_run(image, image, result, base, '加强对比', False, selection, None)
        with patch.object(api._ai, 'image_input_support', return_value=True), \
                patch.object(api._ai, '_profile', return_value={'id': 'test'}), \
                patch.object(api._ai, '_selected_options', return_value={}), \
                patch.object(api._ai, '_complete', side_effect=replies * 2) as call:
            first = study()
            self.assertEqual(first['prompt']['positive'], '1.2::artist:leaf::, garden')
            self.assertNotIn('private words', call.call_args.args[3][0]['content'])
            self.assertEqual(len(call.call_args.args[3][0]['attachments']), 1)
            with self.assertRaises(ValueError):
                study(other, 1)
            self.assertEqual(call.call_count, 2)
            api.reverse_research_link(image, image, 1, trial)
            second = study(trial, 1)
            self.assertEqual((second['parent'], second['number']), (1, 2))
            self.assertEqual(len(call.call_args.args[3][0]['attachments']), 2)
            request = json.loads(call.call_args.args[3][0]['content'])
            self.assertTrue(request['base_trial'])
            self.assertEqual(request['previous_test'], '调整光线')
        book = Api(self.root).reverse_research_state(image)
        self.assertEqual(book['versions'][0]['trials'], [trial])
        self.assertEqual(api.reverse_research_state(other)['versions'], [])
        self.assertEqual(api._store.get('image_draft:' + image, None), before)
        self.assertIsNone(api.image_reverse_state(image))

    def test_reverse_study_website_visual_comparison(self):
        from quicktag import QuickTagCatalog
        from unittest.mock import Mock
        api = self.api
        iid = api._store.archive(self.data, '示例')
        trial = api._store.archive(fixture(color='#112222')[0], '试图', parent_id=iid)
        site = api._quicktag = QuickTagCatalog(self.root)
        site._release = Mock(return_value={'catalogs': [{'id': 'artist_nai5_personal'}, {'id': 'other'},
                                                       {'id': 'nai45_collection'}, {'id': 'legacy', 'label': 'V4.5'}]})
        self.assertEqual(site.study_catalogs(), ('artist_nai5_personal', 'other', 'community'))
        entries = {str(i): ({'title': '水彩'}, {'path': str(i)+'.png', 'rawTag': f'1.2::artist:leaf{i}, city::',
                                                    'nsfw': i == 0}) for i in range(5)}
        selection = {'workspace_id': 'image:' + iid, 'pid': 'test', 'model': 'vision'}
        observe = {'analysis': '水彩', 'keywords': ['水彩'], 'reference_count': 5, 'candidate_count': 5, 'reference_reason': '按笔触和配色对照'}
        answer = {'choice': 1, 'rationale': '明亮', 'next_test': '光线', 'materials': [], 'blend': [], 'site_comparison': '候选 1 笔触近似',
                  'prompt': {'positive': 'garden', 'negative': 'noise', 'characters': []}}
        session = Mock(side_effect=[observe, answer, observe])
        with patch.object(site, '_index', side_effect=lambda code: entries if code == 'artist_nai5_personal' else {}), \
                patch.object(site, 'fetch_image', return_value=self.data) as fetch, \
                patch.object(api._ai, 'research_session', return_value=session), \
                patch('quicktag._get', side_effect=AssertionError('offline')):
            version = api.reverse_research_run(iid, iid, trial, None, '', True, selection, None)
            self.assertEqual(session.call_count, 2)
            first, second = [call.args for call in session.call_args_list]
            self.assertEqual(len(first[3]), 2)
            self.assertEqual(len(second[3]), 7)
            self.assertEqual(first[3], second[3][:2])
            self.assertEqual([c.get('reference_image') for c in second[1]['candidates']], [3, 4, 5, 6, 7])
            self.assertIn('site_comparison', second[2]['schema']['required'])
            self.assertEqual(version['site_comparison'], answer['site_comparison'])
            self.assertEqual(version['candidates'][0]['matched_terms'], ['水彩'])
            self.assertEqual(version['candidates'][0]['text'], '1.2::artist:leaf0::')
            self.assertTrue(version['candidates'][0]['restricted'])
            self.assertEqual(version['reference_plan']['used'], 5)
            urls = ['https://assets.quicktagcloud.com/images/artist_nai5_personal/' + str(i) + '.png' for i in range(5)]
            self.assertEqual([call.args for call in fetch.call_args_list], [(url,) for url in urls])
            self.assertEqual([m['source_url'] for m in version['candidates']], urls)
            pool = api._artist_styles().research_candidates(['无文字匹配'], site, reference_count=9,
                                                          include_restricted=False)
            self.assertEqual(len(pool), 4)
            self.assertTrue(all(c['explore'] and not c['restricted'] for c in pool))
            self.assertNotIn(second[3][2]['data'], json.dumps(api.reverse_research_state(iid)))
            site.study_thumbnails.clear()
            fetch.side_effect = ValueError('法典图鉴返回无效例图')
            session.side_effect = [observe, answer]
            fallback = api.reverse_research_run(iid, iid, trial, None, '', True, selection, None)
            self.assertEqual(session.call_count, 4)
            self.assertEqual(fallback['reference_plan']['used'], 0)
            self.assertEqual(len(fallback['reference_plan']['unavailable']), 5)
            self.assertTrue(all('无效例图' in s for s in fallback['reference_plan']['unavailable']))
            self.assertEqual(len(api.reverse_research_state(iid)['versions']), 2)

    def test_reverse_study_site_candidates_and_invalid_choice(self):
        from types import SimpleNamespace
        import threading
        site = SimpleNamespace(lock=threading.Lock(), study_catalogs=lambda: ('artist_nai5_personal',),
                               _index=lambda codex: {
            'a': ({'title': '水彩', 'tags': 'artist:old'}, {'path': 'one', 'rawTag': 'artist:leaf, river'}),
            'b': ({'title': '水彩', 'tags': 'artist:other'}, {'path': 'two', 'rawTag': ''}),
        })
        matches = self.api._artist_styles().research_candidates(['水彩'], site)
        self.assertEqual([m['text'] for m in matches], ['artist:leaf'])
        self.assertEqual(self.api._artist_styles().research_candidates(['无此标签'], site), [])
        iid = self.api._store.archive(self.data, '示例')
        selection = {'workspace_id': 'image:' + iid, 'pid': 'chatgpt', 'model': 'vision',
                     'chatgpt_profile_id': 'account', 'reasoning': {}}
        replies = [{'analysis': '明亮', 'keywords': ['水彩']}, {'choice': 1, 'rationale': '画师'}]
        with patch.object(self.api._ai, 'image_input_support', return_value=True), \
                patch.object(self.api._ai.chatgpt, 'review_text', side_effect=replies) as review:
            with self.assertRaisesRegex(ValueError, '候选'):
                self.api.reverse_research_run(iid, iid, None, None, '', False, selection, None)
            self.assertEqual(review.call_args.kwargs['profile_id'], 'account')
            self.assertIn('input_image', [block['type'] for block in review.call_args.args[0]])
        self.assertEqual(self.api.reverse_research_state(iid)['versions'], [])

    def test_case_change_sidecar_failure_preserves_original_pair_and_spelling(self):
        iid = self.api._store.archive(self.data, 'Sample')
        self.api.rename_image(iid, 'Sample')
        before = self.api.image(iid)
        folder = Path(before['path']).parent
        original = {path.name: path.read_bytes() for path in folder.iterdir() if path.is_file()}
        real_open = Path.open

        def deny_new_json(path, mode='r', *args, **kwargs):
            if path.name == 'SAMPLE.json' and mode == 'xb':
                raise PermissionError('case change denied')
            return real_open(path, mode, *args, **kwargs)

        with patch.object(Path, 'open', deny_new_json), self.assertRaisesRegex(PermissionError, 'case change denied'):
            self.api.rename_image(iid, 'SAMPLE')
        self.assertEqual(self.api.image(iid), before)
        self.assertEqual({p.name: p.read_bytes() for p in folder.iterdir() if p.is_file()}, original)

    def test_chat_legacy_turn_ids_survive_delete_and_workspace_restore(self):
        import chat_sessions

        pid, workspace = 'chatgpt', 'image:chat-a'
        legacy = [{'role': 'user', 'content': '重复指令'},
                  {'role': 'assistant', 'content': '{}'}] * 3
        legacy[1] = {**legacy[1], 'activity': {'request_id': 'known-turn'}}
        self.api._store.put('chatgpt_history', legacy)
        chat_sessions.migrate_workspace(self.api._store, workspace, [pid])
        state = self.api.ai_conversations(pid, workspace)
        cid = state['active']
        ids = [message['request_id'] for message in state['history']]
        self.assertEqual(ids[::2], ids[1::2])
        self.assertEqual(ids[0], 'known-turn')
        self.assertEqual(len(set(ids)), 3)
        other = self.api.ai_new_chat(pid, workspace)['active']
        self.assertEqual(self.api.ai_conversations(pid, 'image:chat-b')['history'], [])
        remaining = self.api.ai_delete_turn(pid, 0, cid, workspace)
        self.assertEqual([message['request_id'] for message in remaining], ids[2:])
        restarted = Api(self.root)
        self.assertEqual(restarted.ai_conversations(pid, workspace)['active'], other)
        self.assertEqual(restarted.ai_select_chat(pid, cid, workspace)['history'], remaining)

    def test_chat_late_reply_never_recreates_deleted_conversation(self):
        import chat_sessions

        pid, workspace = 'chatgpt', 'image:chat-c'
        old = self.api.ai_conversations(pid, workspace)['active']
        fresh = self.api.ai_new_chat(pid, workspace)['active']
        user = {'role': 'user', 'content': '对话 A'}
        reply = {'role': 'assistant', 'content': '{}'}
        for _ in range(2):
            saved = chat_sessions.append_turn(self.api._store, pid, old, 'one', user, reply, workspace)
            self.assertEqual(len(saved['history']), 2)
        self.assertEqual(self.api.ai_conversations(pid, workspace)['history'], [])
        deleted = self.api.ai_delete_chat(pid, old, workspace)
        self.assertEqual(deleted['active'], fresh)
        late = chat_sessions.append_turn(self.api._store, pid, old, 'late', user, reply, workspace)
        self.assertTrue(late['conversation_deleted'])
        self.assertEqual(self.api.ai_conversations(pid, workspace), deleted)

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
                   '背后、过肩、跟随不等于回头', '未明示不反转、不补侧脸或眼神', '看镜头≠回头',
                   '虹膜渐变', '多角色朝向负面严格按角色隔离', '四区负面反向自检',
                   '对调观察者与目标', '新观察者退隐', '被看者面向镜头', '非分镜、未锁核心',
                   '第二人称清同角背向', '明确背向/回头/过肩除外', '第三人称旁观',
                   '正背侧斜互斥、俯仰互清', '平视清高低及倾斜', '远全/中近/特写互清',
                   '纯背、遮挡或远景删不可见五官', '清阻断目标人称、方位、景别、距离及动作',
                   '正负面禁槽位编号', '匿名槽原位返回', '不绕过核心锁定、发送过滤或readonly',
                   '禁止只做加法不删旧负面']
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

    def test_compact_instructions_lengths_and_precompact_defaults(self):
        from assistant_settings import (DEFAULT_INSTRUCTIONS, PROTOCOL_INSTRUCTIONS, CORE_DISABLED_PROTOCOL,
            VIEWPOINT_PROTOCOL_INSTRUCTIONS, REPLACE_CLEAN_INSTRUCTIONS, instruction_state, INSTRUCTIONS_KEY)
        old_default = '你是 NovelAI 提示词编辑助手，根据用户本次需求和当前编辑内容，返回完整、可直接填入的提示词。\n输出画面正面、画面负面和每个角色各自的人物正面、人物负面。使用清晰准确的英文标签或简洁自然语言，保留用户原有措辞、NovelAI 权重语法和画师标签。\n画风核心与人物核心可按用户本次明确需求修改；未要求修改时保持不变，已锁定核心不改。核心内容写入对应 core 字段，不重复加入普通提示词；背景、环境、镜头、构图、服装、动作和表情按本次需求处理，不把旧背景当作固定设定。不同角色的身份与外貌限制相互独立。\n质量要求：主体和场景描述明确，动作与构图一致，必要细节完整，避免自相矛盾、冗余堆词和无关质量标签。质量标签也占 Token，不要为了堆质量词挤掉主体内容。\n适配当前选中的 NovelAI 模型；NovelAI 5 使用该模型的实际 Token 预算。画面与各角色的完整正面、完整负面都要考虑核心、启用的提示词块及普通提示词。依据上下文提供的实际计数和剩余额度控制长度，优先精简重复修饰，不截断或破坏权重组，不把字符数当作 Token 数。当前核心或只读内容已经超预算时说明需要调整；只有本次需求允许时才精简未锁定核心，不擅自压缩其他核心。\n用户只要求修改某一部分时，完整保留其他普通提示词字段，不写“同上”或省略号；未修改的核心字段返回 null。不要修改生成模型、尺寸、步数、采样器、种子等参数。\n启用“参考当前图片”时，以本次请求标记的当前参考图及当前编辑条件为准，分析实际画面与本次要求的差异后优化提示词；不要拿旧对话中的图片或旧图片参数覆盖当前画稿。'
        old_clean = '默认自动清理，无需启用技能或点击快捷按钮：用户要求更换或参考画风、画师串、肤质、光影、构图、姿势或动作（包括“参考『…』完整提示词”“替换成…”）时，替换即彻底清冲突，必须跨四区联动检查画面 positive / negative 与受影响角色 characters[*].positive / characters[*].negative，同步移除被替代的旧画风残留、旧姿势、旧手脚摆放描写及与新目标直接抵触的旧负面限制；不只在一个字段追加新词。角色正面改为侧坐扶座时，画面正面不得仍留双手握车把、双脚踩踏板；hands not holding handlebars、unnatural riding posture、plastic skin 等旧负面仅在直接抵触本轮目标时移除，不机械删除其他有效负面。保留未要求替换的角色身份、服装、背景主体和无关角色；跨区清冲突不受“只修改一个字段”的旧限制束缚，仍遵守本次协议的核心与只读规则，不绕过锁定。\n参考未写动作/姿势且本轮未附新参考图时，只替换明确要求的画风或具体提及部分，保持当前统一姿势不变；禁止根据旧对话或历史参考图编造新姿势并与原姿势叠加。本轮给出明确替换目标或新的完整参考文本时，以本轮输入及本轮新附图片为唯一改写依据，不混入历史旧参考图的画风、动作或旧限制；当前画稿仅用于保留未要求替换的内容，历史附件保留不等于本轮改写依据。\n当 token_budget 接近或超过当前模型有效上限（例如 NovelAI 5 的 1471，以实际 limit 为准），必须主动去重、合并同义修饰、移除冗余质量词与过多碎片化整句加权，避免数十组重权对抗；优先保留本轮目标、主体和必要关系，在允许修改的范围内精简，不破坏权重组、不硬截断。精简后仍超预算也允许完整返回、不拒回、不要求补充信息，本地计数只提示、不阻断提交与生成；不声称已完成本机 Token 检查。\n画风层整块覆写：用户要求“换成这个画风”“只换画风”、替换画风或按参考画师串调整画风时，必须彻底移除当前草稿 positive 及受影响 characters[*].positive 中的旧 artist:... 标签、旧渲染媒介、线条、上色、光影、色调、质感、年份及旧画质模板词（如 cel shading / painterly / muted colors / film grain），完整采用新画风。严禁降权或顺带保留哪怕一个旧画师标签，不得以 0.2::artist:cierra_(ra-bit):: 等低权重混搭旧画师；不是只替换顶部几词。\n仅抽取参考的“画风壳”：参考文本为完整提示词、参考 JSON 或画师串示例时，仅提取画师串、媒介（2D / 3D / 厚涂 / 清线）、线条笔触、光影质感、色彩对比度、画面画风修饰词及配套画风正负面规则。除非用户本次明确要求同时更改人物、外貌、服装、动作或背景，否则禁止照抄参考中原有的人物身份、发色瞳色、体态服饰、姿势或具体景物道具；完整保留当前图主体与角色设定，不把参考的人物与背景当作画风。\n权重结构与尺度按新画风统一调整：以新画风权重配方为基准，采用参考中的新画师比例权重、画风关键权重与画风配套负权重分布，按新画风自身的权重配比和表达节奏设定，不擅自用旧图权重去覆盖或拼凑。同时将旧草稿权重尺度适配/降噪到新画风：同步审视主体、环境、氛围句中残留的高权重长句包装（如多组 1.3~1.6::...:: 氛围渲染或修饰长句），在保留主体内容与必要关系的前提下拆平、降权或合并精简，使全稿权重密度与写法习惯契合新画风；新画风偏轻权/稀疏权重时尤其须压平旧稿渲染长句。不只调整新画师权重，也不照搬旧权重结构；无论是否接近 Token 上限都要协调，避免“旧重权长句 × 新多画师加权”双重叠压冲突，降低 NovelAI 5 数值共振、崩图或乱码图风险，不保证模型生成结果。\n正负面画风互斥清洗：换画风时同步检查画面 negative 与受影响 characters[*].negative，删除与新画风直接矛盾的旧媒介、线条或肤质抑制词：切至 3d / realistic 时删除负面 3d / realistic / photo；切至 clear lines / black outlines 时删除负面 thick outlines / heavy black outlines；切至 oiled / shiny skin 时删除负面 glossy skin / oily skin。仅清理直接冲突项，保留其他有效负面；上述覆写、提取与权重调整均遵守本次协议的核心与只读规则，不绕过锁定。'
        old_view = "通用换视角与防空间冲突：无论是否开启过滤模式，适用于全图、全对话的背面、过肩、俯视、仰视、侧视、大远景、特写、POV、RPG 第三人称等全部机位变化。\n五要素拆分约束：严格区分摄影机位置 / 角色身体朝向 / 头部朝向 / 视线目标 / 镜头可见部位，严禁混写。用户只要求背后 / 过肩 / 第三人称跟随时，禁止脑补反转或擅自回头；严禁追加 as the opponent sees her、looking back over shoulder、profile partly visible、eye looking at...，只有用户明确要求回头/回眸时才写相应可见五官。\n按新机位清理不可见五官：切换到背对镜头、俯仰遮挡或大远景等看不清五官的机位时，在允许修改的有效字段中清理与新机位打架的虹膜渐变、瞳光、睫毛、脸颊、嘴唇、正面刘海细描及“必须露脸”旧限制；保留发色、整体发型轮廓与服饰身份，遵守核心锁定与只读规则。\n多角色朝向负面严格按角色隔离：同一画面一人背对、一人正面时，facing the camera、back view、seen from behind、side view 等角色专属朝向抑制词严禁放进画面全局 negative，必须分写到各自 characters[*].negative，不误伤另一角色。\n输出前四区负面反向自检与做减法：必查画面及各角色 negative，删光允许修改字段中直接抵触本轮目标机位、景别、距离或姿势的旧/新负面。要求背后/后脑视角时清掉 full back view、back of head only、girl's face hidden、head completely turned away、facing away、back turned；要求远景/中远景对手时清掉 distant tiny character。禁止只做加法不删旧负面。"
        for stored in (old_default, old_default+'\n'+old_clean.split('\n画风层整块覆写：',1)[0],
                       old_default+'\n'+old_clean, old_default+'\n'+old_clean+'\n'+old_view):
            self.api._store.put(INSTRUCTIONS_KEY,stored)
            self.assertEqual(instruction_state(self.api._store)['prompt'],DEFAULT_INSTRUCTIONS)
            self.assertEqual(self.api._store.get(INSTRUCTIONS_KEY,''),stored)
        custom=old_default+'\n自定义：保持服装'
        self.api._store.put(INSTRUCTIONS_KEY,custom)
        self.assertEqual(instruction_state(self.api._store)['prompt'],custom)
        for value,before in ((DEFAULT_INSTRUCTIONS,683),(PROTOCOL_INSTRUCTIONS,2131),
                             (CORE_DISABLED_PROTOCOL,1084),(VIEWPOINT_PROTOCOL_INSTRUCTIONS,2559),
                             (REPLACE_CLEAN_INSTRUCTIONS,1931)):
            self.assertLess(len(value),before)
        compact=len(DEFAULT_INSTRUCTIONS+PROTOCOL_INSTRUCTIONS+VIEWPOINT_PROTOCOL_INSTRUCTIONS+REPLACE_CLEAN_INSTRUCTIONS)
        self.assertLessEqual(compact,(683+2131+2559+1931)*0.7)
        self.assertTrue(REPLACE_CLEAN_INSTRUCTIONS.splitlines()[3].startswith('画风层整块覆写：'))

    def test_save_draft_one_transaction_per_document_and_no_duplicate_keys(self):
        import sqlite3
        connect = sqlite3.connect
        statements = []

        def traced(path):
            connection = connect(path)
            connection.set_trace_callback(statements.append)
            return connection

        iid = self.api._store.archive(self.data, 'A')
        for image_id in (None, iid):
            draft = self.api.activate_image_draft(iid) if image_id else copy.deepcopy(DEFAULT)
            draft['positive'] = 'edited'
            statements.clear()
            with patch('app.sqlite3.connect', side_effect=traced) as connections:
                result = self.api.save_draft(draft, image_id)
            self.assertEqual(connections.call_count, 1)
            self.assertEqual(statements.count('BEGIN'), 1)
            self.assertEqual(statements.count('COMMIT'), 1)
            writes = [sql.split("'")[1] for sql in statements if sql.startswith('INSERT INTO state')]
            expected = ['draft', 'draft_image_id', 'detached_draft_image_id']
            expected += ['image_draft:' + iid, 'image_prompt_versions:' + iid] if image_id else ['ordinary_draft']
            self.assertCountEqual(writes, expected)
            self.assertTrue(result['saved'])
            self.assertEqual(self.api._store.get('draft', None)['positive'], 'edited')
            if image_id:
                self.assertEqual(result['prompt_revision'], 1)
                self.assertEqual(self.api._store.get('image_draft:' + iid, None), self.api._store.get('draft', None))

    def test_save_draft_storage_failure_rolls_back_image_branch(self):
        import sqlite3
        store = self.api._store
        iid = store.archive(self.data, 'A')
        draft = self.api.activate_image_draft(iid)
        before = store.run('SELECT * FROM state ORDER BY key')
        store.run("""CREATE TRIGGER fail_save BEFORE UPDATE ON state WHEN NEW.key='draft'
                     BEGIN SELECT RAISE(ABORT, 'test write failure'); END""")
        draft['positive'] = 'not committed'
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'test write failure'):
            self.api.save_draft(draft, iid)
        self.assertEqual(store.run('SELECT * FROM state ORDER BY key'), before)

    def test_batch1_input_cost_and_required_semantics(self):
        from assistant_settings import (assistant_instructions, VIEWPOINT_PROTOCOL_INSTRUCTIONS,
                                        CORE_DISABLED_PROTOCOL, PROTOCOL_INSTRUCTIONS)
        import re
        quick = (Path(__file__).parent/'ui/v2-ai-composer.js').read_text(encoding='utf-8')
        shortcut = re.search(r"viewpoint:'([^']+)'", quick)[1]
        self.assertLess(len(shortcut), 174 * .5)
        self.assertLess(len(VIEWPOINT_PROTOCOL_INSTRUCTIONS), 1303 * .5)
        for marker in ('观察者退隐', '目标对调', '五要素', '按角色隔离', '不写编号', '四区'):
            self.assertIn(marker, shortcut)
        for core, protocol, before in ((False, CORE_DISABLED_PROTOCOL, 3894), (True, PROTOCOL_INSTRUCTIONS, 4252)):
            text = assistant_instructions(self.api._store, core, skills=[])
            self.assertLess(len(text), before * .75)
            for marker in ('优先于历史', '分镜不增删', 'token_budget', '本地只提示不阻断', '禁因超限拒回'):
                self.assertIn(marker, protocol)
        self.assertIn('positive_locked/negative_locked=true给null', PROTOCOL_INSTRUCTIONS)
        self.assertIn('core.positive / core.negative全为null', CORE_DISABLED_PROTOCOL)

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
                   '负面按与目标的实际冲突取舍',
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
            '含着色、笔触、配色及颗粒效果',
            '完整采用新画风',
            '严禁降权或顺带保留哪怕一个旧画师标签',
            '低权重也不混搭',
            '不是只替换顶部几词',
            '仅抽取参考的“画风壳”',
            '完整提示词、参考 JSON 或画师串示例',
            '仅取画师、媒介',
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
            '高权重长句',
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
            '同步移除抑制目标媒介、线条或肤质的同义及关联词',
            '写实含摄影', '黑描线含粗线', '油亮含光泽',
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
        default = {'left': 0.24, 'right': 0.40, 'core_open': False, 'order': ['ai', 'editor', 'viewer']}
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
        self.assertEqual(self.api.gallery_view(), {'height': 0.30, 'thumb_size': 144})
        split = {'height': 0.36, 'width': 0.55, 'thumb_size': 280, 'collapsed': False}
        for value in (legacy, {**legacy, 'collapsed': True}, {**legacy, 'collapsed': False}, split,
                      {**split, 'dock': 'right'}, {**split, 'dock': 'bottom'}, legacy):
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
        for invalid in ({'width': 0.9}, {'width': True}, {'thumb_size': 281}, {'dock': 'auto'}, {'dock': False}):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                self.api.save_gallery_view({**original, **invalid})
            self.assertEqual(Api(self.root).gallery_view(), original)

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

    def test_gallery_snapshot_reuses_independent_indexes_and_scans_folders_once(self):
        from os import scandir
        store = self.api._store
        self.api.create_folder('分类/空')
        draft = dict(DEFAULT, characters=[{'name': ' Alice '}, {'name': 'Alice'}])
        iid = store.archive(self.data, '测试', draft, '分类')
        # The Windows runner may expose TEMP through a short (8.3) path.
        image_root = (self.root / 'images').resolve()
        visits = []
        def visit(path):
            visits.append(path.relative_to(image_root).as_posix())
            return scandir(path)
        with patch('gallery_folders.scandir', visit), patch.object(Path, 'read_bytes', side_effect=AssertionError('metadata only')), \
                patch.object(store, 'run', wraps=store.run) as sql:
            first = self.api.gallery_snapshot('', False)
            version = first['lineages']['version']
            self.assertCountEqual(visits, ['.', '分类', '分类/空'])
            self.assertEqual(first['emptyFolders'], ['分类/空'])
            self.assertEqual(first['characters'], [{'name': 'Alice', 'count': 1}])
            self.assertFalse({'thumb', 'snapshot', 'metadata', 'image'} & first['images'][0].keys())
            self.assertEqual(first['images'][0]['character_names'], ['Alice'])
            self.assertFalse(any('SELECT *' in call.args[0] or 'snapshot LIKE' in call.args[0] for call in sql.call_args_list))
            visits.clear()
            sql.reset_mock()
            store.put('ordinary_draft', DEFAULT)
            second = self.api.gallery_snapshot('', False, lineage_version=version)
            self.assertEqual(second['version'], first['version'])
            self.assertIsNone(second['lineages'])
            self.assertIsNone(self.api.image_lineages(version))
            self.api.favorite(iid, True)
            saved = self.api.gallery_snapshot('', True, '分类', '@roots', 'Alice', version)
            self.assertGreater(saved['version'], first['version'])
            self.assertEqual(saved['images'][0]['favorite'], 1)
            self.assertIsNone(saved['lineages'])
            self.assertEqual(visits, [])
            visited = '\n'.join(call.args[0] for call in sql.call_args_list)
            for marker in ('json_each(images.snapshot', 'GROUP BY folder', 'SELECT id, title, created', 'ai_request_status:'):
                self.assertNotIn(marker, visited)
        store.put('image_character_sort:' + iid, {'status': 'classified', 'character': 'Bob'})
        changed = self.api.gallery_snapshot('', False, character='Bob', lineage_version=version)
        self.assertEqual(set(changed['images'][0]['character_names']), {'Alice', 'Bob'})
        self.assertIsNone(changed['lineages'])
        (self.root / 'images/外部').mkdir()
        self.assertIn('外部', self.api.gallery_snapshot('', False, force=True)['emptyFolders'])

    def test_gallery_order_and_tail_window_are_independent_of_payload_size(self):
        import sqlite3
        from contextlib import closing
        store = self.api._store
        series = {'run_id': 'n', 'frame': 1, 'total': 3}
        draft = json.dumps(dict(DEFAULT, continuous_generation=series, positive='searchable'))
        with closing(sqlite3.connect(store.db)) as conn, conn:
            conn.executemany('INSERT INTO images VALUES (?,?,?,?,?,0,?)',
                             [(str(i), str(i)+'.png', 'row', draft, '{}', i) for i in range(152)])
        first = self.api.gallery_snapshot('', False)
        ids = [row['id'] for row in first['images']]
        self.assertEqual(ids, list(map(str, range(151, 1, -1))))
        self.assertTrue(first['hasMore'])
        self.assertEqual(first['images'][0]['continuous']['run_id'], 'n')
        with patch.object(Path, 'read_bytes', side_effect=AssertionError('theater must lazy-load pixels')):
            theater = self.api.gallery_snapshot('searchable', False, lineage_version=first['lineages']['version'], full=True)
        self.assertFalse(theater['hasMore'])
        self.assertIsNone(theater['lineages'])
        self.assertEqual([row['id'] for row in theater['images']], ids + ['1', '0'])
        self.assertEqual([r['id'] for r in self.api.reorder_images(ids[::-1], '', False)], ids[::-1])
        self.assertEqual([r['id'] for r in self.api.images('searchable', False)], ids[::-1])
        self.assertEqual(self.api.promote_images(['0', '1']), ['0', '1'])
        store.run("INSERT INTO images VALUES ('new','new.png','new',?,'{}',0,0)", (draft,))
        new = [r['id'] for r in self.api.images('', False)]
        self.assertEqual(new, ['new'] + list(map(str, range(149))))
        self.assertIsNone(self.api.gallery_tail('', False, None, None, None, ids))
        self.api.delete_images(['new', '0', '1'])
        with patch.object(store, 'run', wraps=store.run) as sql:
            tail = self.api.gallery_tail('', False, None, None, None, new[3:])
        self.assertEqual([row['id'] for row in tail['images']], ['149', '150', '151'])
        self.assertFalse(tail['hasMore'])
        requested = [json.loads(call.args[1][0]) for call in sql.call_args_list if ' AS series' in call.args[0]]
        self.assertEqual(requested, [['149', '150', '151']])

    def test_gallery_previews_resize_existing_photos_without_modifying_files(self):
        buf = io.BytesIO()
        Image.new('RGB', (960, 1280), '#235759').save(buf, 'PNG')
        store = self.api._store
        iid = store.archive(buf.getvalue(), 'existing')
        paths = store.image_paths(store.run('SELECT id,filename FROM images WHERE id=?', (iid,))[0])
        before = {p: p.read_bytes() for p in paths.values()}
        values = self.api.gallery_previews([iid, iid, 'absent'], 768)
        self.assertIsNone(values['absent'])
        with Image.open(io.BytesIO(base64.b64decode(values[iid].split(',')[1]))) as im:
            self.assertEqual(im.size, (576, 768))
        with patch.object(Path, 'read_bytes', side_effect=AssertionError('cache missed')):
            self.assertEqual(self.api.gallery_previews([iid], 768)[iid], values[iid])
        self.assertEqual(before, {p: p.read_bytes() for p in paths.values()})
        for ids, edge in [([iid]*5, 512), ([iid], 99999), ([None], 512)]:
            with self.assertRaises(ValueError):
                self.api.gallery_previews(ids, edge)

    def test_gallery_titles_and_thumbnails_are_id_limited_and_never_read_png(self):
        store = self.api._store
        iid = store.archive(self.data, 'requested')
        store.archive(fixture(color='#ab3421')[0], 'unrelated')
        reads, read = [], Path.read_bytes
        def record(path):
            reads.append(path)
            return read(path)
        with patch.object(Path, 'read_bytes', record), patch.object(store, 'run', wraps=store.run) as sql:
            self.assertEqual(self.api.image_titles([iid, 'absent']), {iid: 'requested'})
            self.assertFalse(reads)
            values = self.api.image_lineage_thumbnails([iid, iid, 'absent'])
            self.assertEqual(reads, [self.root / 'thumbs' / (iid + '.jpg')])
            self.assertTrue(values[iid].startswith('data:image/jpeg;base64,'))
            self.assertIsNone(values['absent'])
            self.assertEqual(sql.call_count, 2)
            self.assertTrue(all('WHERE id IN' in call.args[0] for call in sql.call_args_list))

    def test_workspace_tabs_read_only_requested_titles_and_track_external_active(self):
        store = self.api._store
        first = store.archive(self.data, '标签一')
        other = store.archive(fixture(color='#001631')[0], '单独激活')
        store.archive(fixture(color='#aabbee')[0], '不属于工作区')
        with patch.object(Path, 'read_bytes', side_effect=AssertionError('tabs never need pixels')), \
                patch.object(store, 'run', wraps=store.run) as sql:
            saved = self.api.save_workspace_tabs({'ids': [first, 'gone'], 'active': other})
            self.assertEqual(saved, {'ids': [first], 'active': other})
            self.assertEqual(self.api.workspace_tabs(), {'images': [{'id': first, 'title': '标签一'}], 'active': other})
            queries = [call.args for call in sql.call_args_list if 'FROM images' in call.args[0]]
            self.assertEqual(len(queries), 2)
            self.assertTrue(all('WHERE id IN' in stmt and 'snapshot' not in stmt for stmt, _ in queries))
            self.assertEqual(json.loads(queries[1][1][0]), [first, other])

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

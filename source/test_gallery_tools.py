import copy
import json
import sqlite3
from types import SimpleNamespace
from PIL import Image
from pathlib import Path
from test_storage_support import TemporaryLibrary
import unittest
from unittest.mock import patch

from app import Api, DEFAULT, build_request
from test_app import OfflinePromptTests, fixture, legacy_sidecar


class GalleryToolsTests(OfflinePromptTests):
    def setUp(self):
        self.temp = TemporaryLibrary()
        self.root = Path(self.temp.name)
        self.api = Api(self.root)
        self.draft = dict(copy.deepcopy(DEFAULT), positive='gallery batch fixture', seed=41)
        self.api.save_draft(self.draft)
        self.ids = [self.api._store.archive(fixture(color=color)[0], '图'+str(i), self.draft, folder='')
                    for i, color in enumerate(['#123456', '#234567', '#345678'])]
        self.paths = {iid: self.api._store.image_paths(self.api._store.run('SELECT * FROM images WHERE id=?',(iid,))[0])
                      for iid in self.ids}
        for paths in self.paths.values():
            self.assertFalse(paths.pop('parameters.json').exists())

    def tearDown(self):
        self.temp.cleanup()

    def test_batch_deletes_only_selected_png_json_thumbnails(self):
        for iid in self.ids[1:]:
            self.paths[iid]['parameters.json'] = legacy_sidecar(self.api, iid)
        keep = {name: path.read_bytes() for name, path in self.paths[self.ids[2]].items()}
        self.assertEqual(self.api.delete_images(self.ids[:2]), 2)
        self.assertEqual([im['id'] for im in self.api.images('', False)], self.ids[2:])
        self.assertTrue(all(not p.exists() for iid in self.ids[:2] for p in self.paths[iid].values()))
        for name, path in self.paths[self.ids[2]].items(): self.assertEqual(path.read_bytes(), keep[name])

    def test_batch_has_no_recycle_copy_or_move(self):
        rename = Path.rename
        def check(source, dest):
            self.assertEqual(dest.parent.parent, self.root)
            self.assertTrue(dest.parent.name.startswith('.delete-'))
            return rename(source, dest)
        with patch.object(Path, 'rename', check):
            self.api.delete_images(self.ids)
        self.assertFalse(list(self.root.glob('.delete-*')))
        self.assertEqual(self.api.deleted_images(), [])
        self.assertEqual(list((self.root/'trash').iterdir()), [])

    def test_batch_does_not_change_draft_or_presets(self):
        self.api.save_preset('full', '保留预设', self.draft)
        before = self.api.presets()
        self.api.delete_images(self.ids)
        self.assertEqual(self.api.bootstrap()['draft'], self.draft)
        self.assertEqual(self.api.presets(), before)

    def test_missing_id_prevents_all_deletion(self):
        with self.assertRaisesRegex(ValueError, '不存在'): self.api.delete_images([self.ids[0], 'missing'])
        self.assertTrue(all(p.exists() for paths in self.paths.values() for p in paths.values()))

    def test_duplicate_ids_rejected_before_deletion(self):
        with self.assertRaisesRegex(ValueError, '重复'): self.api.delete_images([self.ids[0], self.ids[0]])
        self.assertEqual(len(self.api.images('', False)), 3)

    def test_invalid_input_boundary(self):
        for values in [[], None, 'id', [1], self.ids*51]:
            with self.subTest(values=str(values)[:30]):
                with self.assertRaises(ValueError): self.api.delete_images(values)
        self.assertEqual(len(self.api.images('', False)), 3)

    def test_outside_path_prevents_all_deletion(self):
        outside = self.root/'outside.png'
        outside.write_bytes(b'keep')
        self.api._store.run('UPDATE images SET filename=? WHERE id=?', ('../outside.png', self.ids[1]))
        with self.assertRaisesRegex(ValueError, '图库内'): self.api.delete_images(self.ids[:2])
        self.assertEqual(outside.read_bytes(), b'keep')
        self.assertTrue(all(p.exists() for p in self.paths[self.ids[0]].values()))

    def test_database_failure_leaves_files(self):
        self.api._store.run("CREATE TRIGGER deny_delete BEFORE DELETE ON images BEGIN SELECT RAISE(ABORT,'fixture denied'); END")
        with self.assertRaisesRegex(Exception, 'fixture denied'): self.api.delete_images(self.ids)
        self.assertTrue(all(p.exists() for paths in self.paths.values() for p in paths.values()))

    def test_missing_files_are_cleaned(self):
        self.paths[self.ids[0]]['image.png'].unlink()
        self.paths[self.ids[1]]['thumbnail.jpg'].unlink()
        self.api.delete_images(self.ids[:2])
        self.assertTrue(all(not p.exists() for iid in self.ids[:2] for p in self.paths[iid].values()))

    def test_io_error_is_reported_and_retry_completes(self):
        sidecar = legacy_sidecar(self.api, self.ids[1])
        unlink = Path.unlink
        def failing(path, *args, **kwargs):
            if path.suffix == '.json': raise PermissionError('fixture denied')
            return unlink(path, *args, **kwargs)
        with patch.object(Path, 'unlink', failing):
            with self.assertRaisesRegex(PermissionError, 'fixture denied'): self.api.delete_images(self.ids[:2])
        self.assertEqual(len(self.api.images('', False)), 3)
        self.assertTrue(sidecar.exists())
        self.assertTrue(all(p.exists() for paths in self.paths.values() for p in paths.values()))
        self.api.delete_images(self.ids[:2])
        self.assertFalse(sidecar.exists())
        self.assertEqual(len(self.api.images('', False)), 1)

    def test_story_references_show_missing_without_changing_locked_basis(self):
        project = self.api.create_workflow('保留故事', self.draft, self.ids[0])
        self.api.delete_images(self.ids[:2])
        self.assertEqual(self.api.workflow(project['id']), project)
        self.assertTrue(self.api.workflow_previews(project['id'])[project['active']]['missing'])

    def test_native_schedule_roundtrips_as_native_not_false(self):
        draft = dict(self.draft, noise_schedule='native')
        iid = self.api._store.archive(fixture(color='#456789')[0], '原生', draft)
        loaded = self.api.image(iid)['snapshot']
        self.assertEqual(loaded, draft)
        self.assertEqual(build_request(loaded)['parameters']['noise_schedule'], 'native')


    def run_ai(self, operation, iid, folder, title='风景', enabled=None, effect=None):
        suggestion={'character':'殇','folder':folder,'reason':'offline'} if operation=='character' else {'title':title,'folder':folder} if operation=='organize' else title
        method={'character':self.api.ai_sort_image_by_character,'organize':self.api.ai_organize_image,'name':self.api.ai_name_image}[operation]
        with patch.object(self.api._ai,'name_image',return_value=suggestion,side_effect=effect) as request, \
             patch.object(self.api._ai,'applied'),patch.object(self.api._ai,'request_status',return_value=None):
            result=method('offline',iid,'model',None,'request','prompt',workspace_id='image:'+iid,auto_rename_folder_role=enabled)
        return result,request

    def named_fixture(self, name, color='#abcd12'):
        snapshot=dict(copy.deepcopy(self.draft),characters=[{'name':name,'positive':'2::red coat::','negative':'hat',
            'core':{'positive':'core words','negative':'core negative','positive_locked':True,'negative_locked':True}}],
            steps=31,scale=6.5,advanced_prompts_enabled=True)
        return self.api._store.archive(fixture(color=color)[0],'原名',snapshot,folder=''),snapshot

    def test_ai_folder_validators_share_two_level_rules(self):
        from image_naming import validate_organization,validate_character_sort
        for folder in ['殇','殇/变种','殇/殇 + 变种','a'*64+'/'+'b'*64]:
            self.assertEqual(validate_organization({'title':'名称','folder':folder})['folder'],folder)
            self.assertEqual(validate_character_sort({'character':'殇','folder':folder})['folder'],folder)
            self.api._store.folder_path(folder)
        for folder in ['','a/b/c','a\\b','/a','a/','a//b','a/.','a/..','a/CON','a/LPT1.txt',' a','a/ b','a/b ','a/b.','a/'+'x'*65,'a/x?','a/\x00']:
            for validator,payload in [(validate_organization,{'title':'图','folder':folder}), (validate_character_sort,{'character':'殇','folder':folder})]:
                with self.subTest(folder=folder),self.assertRaises(ValueError):validator(payload)
        self.assertEqual(validate_character_sort({'character':'','folder':''})['folder'],'')

    def test_role_rename_setting_old_and_new_contract_and_persistence(self):
        self.assertFalse(self.api.character_sort_settings()['auto_rename_folder_role'])
        self.api.save_character_sort_settings({'mode':'prompt','auto_generate':False,'auto_rename_folder_role':True})
        self.assertTrue(Api(self.root).character_sort_settings()['auto_rename_folder_role'])
        self.assertEqual(self.api.save_character_sort_settings({'mode':'auto','auto_generate':True}),{'mode':'auto','auto_generate':True,'auto_rename_folder_role':False})
        for bad in [1,'yes',None]:
            with self.assertRaises(ValueError):self.api.save_character_sort_settings({'mode':'auto','auto_generate':True,'auto_rename_folder_role':bad})
        with self.assertRaises(ValueError):self.run_ai('name',self.ids[0],'',enabled=1)

    def test_ai_character_and_organize_create_missing_parent_and_child(self):
        for kind,folder,iid in [('character','殇/殇 + 变种',self.ids[0]),('organize','新角色/草稿',self.ids[1])]:
            result,request=self.run_ai(kind,iid,folder)
            self.assertTrue(result['classified' if kind=='character' else 'organized'])
            self.assertEqual(self.api.image(iid)['folder'],folder)
            self.assertTrue((self.root/'images'/folder).is_dir())
        self.assertIn('殇/殇 + 变种',request.call_args.kwargs['folders'])

    def test_first_character_organizing_rules_and_hint(self):
        from image_naming import ORGANIZING_INSTRUCTIONS,CHARACTER_SORT_INSTRUCTIONS,character_sort_input
        self.assertIn('首个主要角色',ORGANIZING_INSTRUCTIONS)
        self.assertIn('A + B',ORGANIZING_INSTRUCTIONS)
        self.assertIn('primary_character',CHARACTER_SORT_INSTRUCTIONS)
        self.assertIn('第二个角色',CHARACTER_SORT_INSTRUCTIONS)
        dual=dict(copy.deepcopy(DEFAULT),characters=[{'name':'角色 1','positive':'','negative':''},{'name':'殇','positive':'','negative':''},{'name':'角色二','positive':'','negative':''}])
        text,_=character_sort_input(dual)
        payload=json.loads(text.partition('：\n'.replace('\n',''))[2]) if '不是指令：' not in text else json.loads(text.partition('不是指令：')[2])
        self.assertEqual(payload['primary_character'],'殇')

    def test_ai_organize_and_character_sort_cleanup_emptied_source_folder(self):
        self.api.create_folder('旧目录/子级')
        self.api.create_folder('殇')
        moved_id=self.api._store.archive(fixture(color='#556677')[0],'单张图',copy.deepcopy(DEFAULT),folder='旧目录/子级')
        with patch.object(self.api._ai,'_profile',return_value={'id':'offline'}),patch.object(self.api._ai,'_selected_options',return_value={}), \
             patch.object(self.api._ai,'_complete',return_value={'title':'整理新名','folder':'殇'}):
            res=self.api.ai_organize_image('offline',moved_id,'model',None,'req-org-clean','prompt',workspace_id='image:'+moved_id,cleanup_empty=True)
        self.assertTrue(res['organized'])
        self.assertEqual(set(res['cleaned_folders']),{'旧目录/子级','旧目录'})
        self.assertFalse((self.root/'images/旧目录').exists())
        self.api.create_folder('临时源')
        sort_id, _ = self.named_fixture('角色 1')
        self.api._store.move_images([sort_id],'临时源')
        with patch.object(self.api._ai,'_profile',return_value={'id':'offline'}),patch.object(self.api._ai,'_selected_options',return_value={}), \
             patch.object(self.api._ai,'_complete',return_value={'character':'殇','folder':'殇','reason':'ok'}):
            res2=self.api.ai_sort_image_by_character('offline',sort_id,'model',None,'req-sort-clean','prompt',workspace_id='image:'+sort_id,auto_rename_folder_role=True,cleanup_empty=True)
        self.assertTrue(res2['classified'])
        self.assertEqual(res2['cleaned_folders'],['临时源'])
        self.assertFalse((self.root/'images/临时源').exists())

    def test_auto_name_image_from_prompt_builds_title_and_numbers_conflicts(self):
        from image_naming import prompt_auto_title
        d1=dict(copy.deepcopy(DEFAULT),positive='masterpiece, best quality, 1girl, {moonlit forest}, 1.2::silver hair::',characters=[{'name':'殇','positive':'red dress','negative':''}])
        d2=dict(copy.deepcopy(DEFAULT),positive='masterpiece, 1girl, {moonlit forest}, 1.2::silver hair::',characters=[{'name':'殇','positive':'red dress','negative':''}])
        self.assertIn('殇 · red dress',prompt_auto_title(d1))
        self.assertNotIn('masterpiece',prompt_auto_title(d1))
        id1=self.api._store.archive(fixture(color='#778899')[0],'原1',d1,folder='殇')
        id2=self.api._store.archive(fixture(color='#8899aa')[0],'原2',d2,folder='殇')
        u1=self.api.auto_name_image_from_prompt(id1)
        u2=self.api.auto_name_image_from_prompt(id2)
        self.assertEqual(u1['title'],'殇 · red dress, moonlit forest, silver hair')
        self.assertEqual(u2['title'],'殇 · red dress, moonlit forest, silver hair（2）')
        with self.assertRaises(ValueError):
            prompt_auto_title(dict(copy.deepcopy(DEFAULT),positive='masterpiece, 1girl',characters=[]))

    def test_ai_target_creation_failure_cleans_only_new_empty_directories(self):
        for kind,method,iid in [('character','move_images',self.ids[0]),('organize','rename_image',self.ids[1])]:
            with patch.object(self.api._store,method,side_effect=PermissionError('offline move failure')):
                with self.assertRaises(PermissionError):self.run_ai(kind,iid,'新角色/变种')
            self.assertFalse((self.root/'images/新角色').exists())
            self.assertEqual(self.api.image(iid)['folder'],'')
        self.api.create_folder('殇');sentinel=self.root/'images/殇/keep.txt';sentinel.write_bytes(b'keep')
        with patch.object(self.api._store,'rename_image',side_effect=PermissionError('offline rename failure')):
            with self.assertRaises(PermissionError):self.run_ai('organize',self.ids[0],'殇/变种')
        self.assertEqual(sentinel.read_bytes(),b'keep');self.assertFalse((self.root/'images/殇/变种').exists())

    def test_ai_does_not_recreate_removed_parent_or_child(self):
        self.api._store.put('removed_gallery_folders_v1',['已删','殇/旧分类'])
        for kind,folder in [('character','已删/变种'),('organize','殇/旧分类')]:
            result,_=self.run_ai(kind,self.ids[0],folder)
            self.assertFalse(result['classified' if kind=='character' else 'organized'])
            self.assertFalse((self.root/'images'/folder).exists())
        self.assertEqual(self.api.image(self.ids[0])['folder'],'')

    def test_character_sort_off_preserves_title_snapshot_and_bytes(self):
        iid,snapshot=self.named_fixture('角色 1');self.api.create_folder('殇/殇 + 变种')
        before=self.api.image(iid);data=Path(before['path']).read_bytes()
        result,_=self.run_ai('character',iid,'殇/殇 + 变种',enabled=False)
        after=self.api.image(iid)
        self.assertTrue(result['classified']);self.assertFalse(result['renamed'])
        self.assertEqual(after['title'],before['title']);self.assertEqual(after['snapshot'],snapshot)
        self.assertEqual(Path(after['path']).read_bytes(),data)

    def test_character_sort_on_existing_root_numbers_and_preserves_locked_fields(self):
        iid,snapshot=self.named_fixture('角色 1');self.api.create_folder('殇')
        target=self.root/'images/殇';(target/'殇.png').write_bytes(b'keep png');(target/'殇（2）.json').write_bytes(b'keep json')
        self.api.save_character_sort_settings({'mode':'prompt','auto_generate':True,'auto_rename_folder_role':True})
        result,_=self.run_ai('character',iid,'殇')
        self.assertTrue(result['renamed']);self.assertEqual(result['title'],'殇（3）')
        after=self.api.image(iid);expected=copy.deepcopy(snapshot);expected['characters'][0]['name']='殇'
        self.assertEqual(after['snapshot'],expected)
        path=Path(after['path']);self.assertFalse(path.with_suffix('.json').exists())
        with Image.open(path) as image:self.assertEqual(json.loads(image.info['NovelAI-Shang'])['snapshot'],expected)
        self.assertEqual((target/'殇.png').read_bytes(),b'keep png');self.assertEqual((target/'殇（2）.json').read_bytes(),b'keep json')

    def test_character_sort_on_existing_child_updates_only_placeholder(self):
        self.api.create_folder('殇/殇 + 变种')
        for i,name in enumerate(['character 1','角色','自定义名字']):
            iid,snapshot=self.named_fixture(name,'#aabb0'+str(i))
            result,_=self.run_ai('character',iid,'殇/殇 + 变种',enabled=True)
            self.assertTrue(result['renamed']);self.assertTrue(result['title'].startswith('殇 + 变种'))
            expected=copy.deepcopy(snapshot)
            if name!='自定义名字':expected['characters'][0]['name']='殇'
            self.assertEqual(self.api.image(iid)['snapshot'],expected)

    def test_character_sort_new_folder_does_not_rename_even_when_enabled(self):
        iid,snapshot=self.named_fixture('角色 1');result,_=self.run_ai('character',iid,'殇/殇 + 变种',enabled=True)
        self.assertTrue(result['classified']);self.assertFalse(result['renamed'])
        self.assertEqual(self.api.image(iid)['title'],'原名');self.assertEqual(self.api.image(iid)['snapshot'],snapshot)

    def test_character_automatic_rename_io_and_db_failure_is_atomic(self):
        iid,snapshot=self.named_fixture('角色 1');self.api.create_folder('殇/殇 + 变种')
        before=self.api.image(iid);path=Path(before['path']);png=path.read_bytes()
        sidecar=legacy_sidecar(self.api,iid);data=sidecar.read_bytes();unlink=Path.unlink
        def fail(p,*args,**kwargs):
            if p==sidecar:raise PermissionError('original sidecar failure')
            return unlink(p,*args,**kwargs)
        with patch.object(Path,'unlink',fail),self.assertRaises(PermissionError):self.run_ai('character',iid,'殇/殇 + 变种',enabled=True)
        self.assertEqual(path.read_bytes(),png);self.assertEqual(sidecar.read_bytes(),data)
        self.assertEqual(self.api.image(iid)['snapshot'],snapshot);self.assertEqual(self.api.image(iid)['path'],before['path'])
        self.assertEqual(list((self.root/'images/殇/殇 + 变种').iterdir()),[])
        self.api._store.run("CREATE TRIGGER deny_rename BEFORE UPDATE ON images BEGIN SELECT RAISE(ABORT,'fixture deny'); END")
        with self.assertRaises(sqlite3.IntegrityError):self.run_ai('character',iid,'殇/殇 + 变种',enabled=True)
        self.assertEqual(path.read_bytes(),png);self.assertEqual(sidecar.read_bytes(),data)

    def test_organize_optional_existing_scheme_prefix_numbering_and_name_input(self):
        self.api.create_folder('殇/殇 + 变种')
        a,request=self.run_ai('organize',self.ids[0],'殇/殇 + 变种',enabled=True)
        b,_=self.run_ai('organize',self.ids[1],'殇/殇 + 变种',enabled=True)
        self.assertEqual(a['title'],'殇 + 变种 - 风景');self.assertEqual(b['title'],'殇 + 变种 - 风景（2）')
        self.assertIn('殇/殇 + 变种',request.call_args.kwargs['naming_folders'])
        off,request=self.run_ai('organize',self.ids[2],'殇/殇 + 变种',enabled=False)
        self.assertEqual(off['title'],'风景');self.assertNotIn('naming_folders',request.call_args.kwargs)
        _,request=self.run_ai('name',self.ids[0],'',title='殇 + 变种新图',enabled=True)
        self.assertIn('殇/殇 + 变种',request.call_args.kwargs['naming_folders']);self.assertNotIn('folders',request.call_args.kwargs)
        _,request=self.run_ai('name',self.ids[1],'',title='关闭命名',enabled=False)
        self.assertNotIn('naming_folders',request.call_args.kwargs)

    def test_provider_plain_naming_keeps_title_schema_and_supplies_scheme_context(self):
        trace=SimpleNamespace(emit=lambda *args:None,finish=lambda *args:None)
        with patch.object(self.api._ai,'_begin',return_value=trace),patch.object(self.api._ai,'_profile',return_value={}), \
             patch.object(self.api._ai,'_selected_options',return_value={}),patch.object(self.api._ai,'_complete',return_value={'title':'殇 + 变种'}) as complete:
            result=self.api._ai.name_image('offline','only image data',[],'model',None,'request',workspace_id='image:x',naming_folders=['殇','殇/殇 + 变种'])
        self.assertEqual(result,'殇 + 变种')
        args=complete.call_args.args;self.assertEqual(args[4]['schema']['required'],['title'])
        self.assertIn('殇/殇 + 变种',args[3][0]['content']);self.assertIn('末端名称',args[3][0]['content'])

    def test_role_option_is_captured_before_ai_and_old_two_key_generation_options(self):
        iid,snapshot=self.named_fixture('角色 1');self.api.create_folder('殇')
        self.api.save_character_sort_settings({'mode':'prompt','auto_generate':True,'auto_rename_folder_role':True})
        def response(*args,**kwargs):
            self.api.save_character_sort_settings({'mode':'prompt','auto_generate':True})
            return {'character':'殇','folder':'殇','reason':'offline'}
        result,_=self.run_ai('character',iid,'殇',effect=response)
        self.assertTrue(result['renamed'])
        state={'active':'offline','profiles':{'offline':{'model':'m','options':{}}}}
        options=self.api.generated_character_sort_options(state,{'mode':'prompt','auto_generate':True})
        self.assertFalse(options['autoRenameFolderRole'])
        options=self.api.generated_character_sort_options(state,{'mode':'prompt','auto_generate':True,'auto_rename_folder_role':True})
        self.assertTrue(options['autoRenameFolderRole'])

    def test_pending_character_sort_does_not_overwrite_manual_snapshot_change(self):
        iid,_=self.named_fixture('角色 1');self.api.create_folder('殇')
        def response(*args,**kwargs):
            row=self.api.image(iid)['snapshot'];row['characters'][0]['name']='手动'
            self.api._store.run('UPDATE images SET snapshot=? WHERE id=?',(json.dumps(row),iid))
            return {'character':'殇','folder':'殇','reason':'offline'}
        result,_=self.run_ai('character',iid,'殇',enabled=True,effect=response)
        self.assertFalse(result['classified']);self.assertEqual(self.api.image(iid)['snapshot']['characters'][0]['name'],'手动')

    def test_unclassified_targets_include_uncategorized_and_unrecognized(self):
        self.api.create_folder('殇')
        unclassified_id=self.ids[0]
        classified_id=self.api._store.archive(fixture(color='#445566')[0],'已分类',copy.deepcopy(self.draft),folder='殇')
        unrecognized_id=self.api._store.archive(fixture(color='#556677')[0],'未识别',copy.deepcopy(self.draft),folder='殇')
        self.api._record_character_sort(unrecognized_id,{'status':'unrecognized','source_mode':'prompt','message':'未能确定主要角色，保留原文件夹'})
        self.api._record_character_sort(classified_id,{'status':'classified','source_mode':'prompt','folder':'殇'})
        targets=self.api.ai_unclassified_image_targets()
        target_ids=[x['id'] for x in targets]
        self.assertIn(unclassified_id,target_ids)
        self.assertIn(unrecognized_id,target_ids)
        self.assertNotIn(classified_id,target_ids)

    def test_organize_supports_auto_source_and_marks_character_and_generated_auto_organize(self):
        self.assertIsNone(self.api.bootstrap()['generated_auto_organize'])
        self.assertTrue(self.api.set_generated_auto_organize(True))
        self.assertTrue(self.api.bootstrap()['generated_auto_organize'])
        self.assertFalse(self.api.set_generated_auto_organize(False))
        self.assertFalse(Api(self.root).bootstrap()['generated_auto_organize'])
        with self.assertRaises(ValueError):
            self.api.set_generated_auto_organize('yes')

        self.api.create_folder('殇')
        iid,_=self.named_fixture('殇','#667788')
        with patch.object(self.api._ai,'_profile',return_value={'id':'offline','provider':'openai'}), \
             patch.object(self.api._ai,'_selected_options',return_value={'mode':'auto'}), \
             patch.object(self.api._ai,'_complete',return_value={'title':'红色礼服','folder':'殇'}) as complete:
            res=self.api.ai_organize_image('offline',iid,'gpt-5.4-mini',None,'req-auto-org','auto',workspace_id='image:'+iid,auto_rename_folder_role=True,cleanup_empty=True)
        self.assertTrue(res['organized'])
        self.assertIn('首选归档角色：殇',complete.call_args.args[3][0]['content'])
        from image_processing import completed_actions
        done=completed_actions(self.api._store)
        self.assertIn('organize',done[iid])
        self.assertIn('character',done[iid])

        state={'active':'offline','profiles':{'offline':{'model':'m','options':{}}}}
        self.api.set_generated_auto_organize(True)
        opts_default=self.api.generated_character_sort_options(state,{'mode':'prompt','auto_generate':True})
        self.assertTrue(opts_default['autoOrganize'])
        opts_true=self.api.generated_character_sort_options(state,{'mode':'prompt','auto_generate':True,'auto_rename_folder_role':True},auto_organize=True)
        self.assertTrue(opts_true['autoOrganize'])
        from concurrent.futures import Future
        job={'image_id':iid,'request_id':'req-gen-org','options':opts_true,'future':Future()}
        with patch.object(self.api,'ai_organize_image',return_value={'organized':True,'folder':'殇'}) as org_mock, \
             patch.object(self.api,'ai_sort_image_by_character') as sort_mock:
            self.api._run_generated_character_sort(job)
        self.assertTrue(job['future'].result()['organized'])
        org_mock.assert_called_once()
        sort_mock.assert_not_called()

    def test_naming_index_joins_drafts_once_reuses_vectors_and_excludes_current(self):
        import image_naming as naming
        iid, snapshot = self.named_fixture('角色 1')
        store = self.api._store
        edited = copy.deepcopy(snapshot)
        edited['characters'][0]['name'] = '自定义甲'
        self.api.save_draft(edited, iid, True)
        original_extract = naming._role_contributions
        def extract(*args):
            self.assertFalse(store.lock._is_owned())
            return original_extract(*args)
        with patch.object(store, 'run', wraps=store.run) as queries, \
             patch.object(naming, '_role_contributions', side_effect=extract) as extracted:
            full = naming.build_character_prompt_profiles(store)
            self.assertIn('自定义甲', full['roles'])
            excluded = naming.build_character_prompt_profiles(store, iid)
            self.assertNotIn('自定义甲', excluded['roles'])
            self.assertIs(naming.build_character_prompt_profiles(store, iid), excluded)
            self.assertEqual(naming.find_similar_named_references(store, snapshot, iid, excluded), [])
            self.assertIn('自定义甲', naming.library_naming_context(store, self.ids[0], snapshot)['hint_text'])
            self.assertEqual(extracted.call_count, len(self.ids) + 1)
            self.assertEqual(sum('LEFT JOIN state' in call.args[0] for call in queries.call_args_list), 1)
            self.assertFalse(any('SELECT value FROM state WHERE key=?' in call.args[0] for call in queries.call_args_list))
            edited['characters'][0]['name'] = '自定义乙'
            self.api.save_draft(edited, iid, True)
            updated = naming.build_character_prompt_profiles(store)
            self.assertIn('自定义乙', updated['roles'])
            self.assertNotIn('自定义甲', updated['roles'])
            self.assertEqual(extracted.call_count, len(self.ids) + 2)

    def test_generated_naming_retains_only_a_receipt_and_reuses_folder_view(self):
        import gallery_folders
        from concurrent.futures import Future
        with patch.object(gallery_folders, 'folder_listing', wraps=gallery_folders.folder_listing) as listing:
            self.assertEqual(self.api._naming_folders(), self.api._naming_folders())
            self.assertEqual(listing.call_count, 1)
            self.api.create_folder('角色夹')
            self.assertIn('角色夹', self.api._naming_folders())
            self.assertEqual(listing.call_count, 2)
        options = {'autoOrganize': True, 'mode': 'prompt', 'profileId': None,
                   'selection': {'pid': 'offline', 'model': 'offline', 'reasoning': None}}
        job = {'image_id': self.ids[0], 'request_id': 'generated', 'options': options, 'future': Future()}
        with patch.object(self.api._ai, 'name_image', return_value={'title': '命名', 'folder': '角色夹'}), \
             patch.object(self.api._ai, 'applied'):
            self.api._run_generated_character_sort(job)
        self.assertNotIn('data:image/', json.dumps(job['future'].result()))
        self.assertEqual(set(job['future'].result()['image']), {'id', 'title', 'folder', 'path'})
        job['future'] = Future()
        with patch.object(self.api, 'ai_organize_image', side_effect=ValueError('offline error')):
            self.api._run_generated_character_sort(job)
        self.assertIsNone(job['future'].exception().__traceback__)

    def test_batch_naming_no_original_readback_or_per_target_draft_queries(self):
        import app
        store = self.api._store
        original_encode = app.image_with_snapshot
        def encode(*args, **kwargs):
            self.assertFalse(store.lock._is_owned())
            return original_encode(*args, **kwargs)
        with patch.object(self.api, 'image', side_effect=AssertionError('No Base64 result readback')), \
             patch.object(app, 'image_with_snapshot', side_effect=encode), \
             patch.object(store, 'run', wraps=store.run) as queries:
            rows = self.api.batch_unify_name_images(self.ids, '批次', role_names='甲')['items']
            self.assertEqual(sum('LEFT JOIN state' in call.args[0] for call in queries.call_args_list), 1)
            self.assertFalse(any(any(str(arg).startswith('image_draft:') for arg in call.args[1])
                                 for call in queries.call_args_list if len(call.args) > 1))
            more = self.api.batch_auto_name_from_prompt(self.ids)['items']
            self.assertEqual(len(more), len(rows))
            for item in rows + more:
                self.assertEqual(set(item), {'id', 'title', 'folder', 'path', 'renamed_roles', 'auto_archived_to', 'cleaned_folders'})
            self.assertEqual([item['id'] for item in rows], self.ids)
            for action in ('organize', 'name', 'character'):
                result, _ = self.run_ai(action, self.ids[0], '目标')
                self.assertEqual(set(result['image']), {'id', 'title', 'folder', 'path'})

    def test_pending_naming_preserves_concurrent_draft_character_edit(self):
        iid, snapshot = self.named_fixture('角色 1')
        self.api.activate_image_draft(iid)
        def suggestion(*args, **kwargs):
            live = self.api.image_prompt_version_state(iid)
            live['characters'][0]['name'] = '用户新名字'
            self.api.save_draft(live, iid, True)
            return {'title': '建议', 'folder': '新夹', 'characters': ['旧建议']}
        result, _ = self.run_ai('organize', iid, '新夹', effect=suggestion)
        self.assertFalse(result['organized'])
        self.assertEqual(self.api.image_prompt_version_state(iid)['characters'][0]['name'], '用户新名字')
        self.assertEqual(self.api.image(iid)['snapshot'], snapshot)
        self.assertFalse((self.root / 'images' / '新夹').exists())

    def test_pending_naming_rechecks_file_after_unlocked_encoding(self):
        import app
        iid = self.ids[0]
        sidecar = self.paths[iid]['image.png'].with_suffix('.json')
        original = app.image_with_snapshot
        def encode(*args, **kwargs):
            self.assertFalse(self.api._store.lock._is_owned())
            sidecar.write_bytes(b'concurrent edit')
            return original(*args, **kwargs)
        with patch.object(app, 'image_with_snapshot', side_effect=encode):
            result, _ = self.run_ai('name', iid, '')
        self.assertFalse(result['renamed'])
        self.assertEqual(sidecar.read_bytes(), b'concurrent edit')
        self.assertEqual(self.api.image(iid)['title'], '图0')

    def test_naming_updates_only_matching_draft_identity_and_original_name(self):
        snapshot = dict(copy.deepcopy(self.draft), characters=[
            {'name': '角色 1', 'core_id': 'A', 'positive': '', 'negative': ''},
            {'name': '角色 2', 'core_id': 'B', 'positive': '', 'negative': ''}])
        iid = self.api._store.archive(fixture(color='#001122')[0], '双人', snapshot, folder='')
        live = self.api.activate_image_draft(iid)
        live['characters'].reverse()
        live['characters'][0]['name'] = '用户已改'
        self.api.save_draft(live, iid, True)
        result, _ = self.run_ai('organize', iid, '目标', effect=lambda *args, **kwargs: {
            'title': '双人新名', 'folder': '目标', 'characters': ['甲', '乙']})
        self.assertTrue(result['organized'])
        self.assertEqual([change['core_id'] for change in result['role_changes']], ['A', 'B'])
        self.assertEqual([change['prompt_revision'] for change in result['role_changes']], [1, 1])
        roles = self.api.image_prompt_version_state(iid)['characters']
        self.assertEqual([c['core_id'] for c in roles], ['B', 'A'])
        self.assertEqual([c['name'] for c in roles], ['用户已改', '甲'])

    def test_prompt_matching_names_all_characters_titles_and_archives_existing_first_folder(self):
        self.api.create_folder('殇')
        self.api.create_folder('凛')
        self.api.create_folder('待清理')
        # Reference images: manual role name (even uncategorized) + folder role
        ref1=dict(copy.deepcopy(DEFAULT),characters=[{'name':'殇','positive':'silver hair, crimson eyes, scarlet dress, rose hairpin','negative':''}])
        ref2=dict(copy.deepcopy(DEFAULT),characters=[{'name':'凛','positive':'jet black hair, sapphire eyes, midnight kimono, paper umbrella','negative':''}])
        self.api._store.archive(fixture(color='#221111')[0],'参考1',ref1,folder='')
        self.api._store.archive(fixture(color='#112233')[0],'参考2',ref2,folder='凛')

        # Reference without an existing folder should still name slots/title without creating a folder
        ref3=dict(copy.deepcopy(DEFAULT),characters=[{'name':'未建夹角','positive':'emerald braid, alchemy satchel, amber goggles','negative':''}])
        self.api._store.archive(fixture(color='#334422')[0],'参考3',ref3,folder='')

        dual_snap=dict(copy.deepcopy(DEFAULT),positive='moonlit courtyard',characters=[
            {'name':'角色 1','positive':'silver hair, scarlet dress, rose hairpin','negative':''},
            {'name':'角色 2','positive':'jet black hair, midnight kimono, paper umbrella','negative':''},
        ])
        target_id=self.api._store.archive(fixture(color='#443355')[0],'双人原图',dual_snap,folder='待清理')
        res=self.api.auto_name_image_from_prompt(target_id,cleanup_empty=True)
        chars=self.api.image(target_id)['snapshot']['characters']
        self.assertEqual([c['name'] for c in chars],['殇','凛'])
        self.assertTrue(res['title'].startswith('殇、凛 · '))
        self.assertEqual(res['folder'],'殇')
        self.assertEqual(res['auto_archived_to'],'殇')
        self.assertIn('待清理',res['cleaned_folders'])
        self.assertFalse((self.root/'images/待清理').exists())

        nofolder_snap=dict(copy.deepcopy(DEFAULT),positive='workshop table',characters=[
            {'name':'角色 1','positive':'emerald braid, amber goggles','negative':''}
        ])
        nf_id=self.api._store.archive(fixture(color='#554422')[0],'无夹图',nofolder_snap,folder='')
        nf_res=self.api.auto_name_image_from_prompt(nf_id,cleanup_empty=True)
        self.assertEqual(nf_res['snapshot']['characters'][0]['name'],'未建夹角')
        self.assertEqual(nf_res['folder'],'')
        self.assertFalse((self.root/'images/未建夹角').exists())

        b1=self.api._store.archive(fixture(color='#665544')[0],'批1',copy.deepcopy(dual_snap),folder='')
        b2=self.api._store.archive(fixture(color='#776655')[0],'批2',copy.deepcopy(nofolder_snap),folder='')
        batch=self.api.batch_auto_name_from_prompt([b1,b2],cleanup_empty=True)
        self.assertEqual(batch['updated'],2)
        self.assertEqual(batch['archived'],1)
        self.assertEqual(batch['role_updated'],2)
        self.assertEqual(self.api.image(b1)['folder'],'殇')
        self.assertEqual([c['name'] for c in self.api.image(b1)['snapshot']['characters']],['殇','凛'])

    def test_ai_organize_updates_all_returned_character_slots_and_keeps_first_folder(self):
        self.api.create_folder('殇')
        dual_snap=dict(copy.deepcopy(DEFAULT),positive='snowy lantern',characters=[
            {'name':'角色 1','positive':'silver hair','negative':''},
            {'name':'角色 2','positive':'black hair','negative':''},
        ])
        iid=self.api._store.archive(fixture(color='#887766')[0],'AI多人原图',dual_snap,folder='')
        with patch.object(self.api._ai,'_profile',return_value={'id':'offline','provider':'openai'}), \
             patch.object(self.api._ai,'_selected_options',return_value={'mode':'auto'}), \
             patch.object(self.api._ai,'_complete',return_value={'title':'殇、凛 · 雪夜提灯','folder':'殇','characters':['殇','凛']}):
            res=self.api.ai_organize_image('offline',iid,'gpt-5.4-mini',None,'req-ai-chars','prompt',workspace_id='image:'+iid,cleanup_empty=True)
        self.assertTrue(res['organized'])
        self.assertEqual(res['folder'],'殇')
        self.assertEqual(len(res['role_changes']),2)
        self.assertEqual([c['name'] for c in self.api.image(iid)['snapshot']['characters']],['殇','凛'])

    def test_draft_named_image_feeds_ai_context_and_artist_noise_downweighted(self):
        self.api.create_folder('殇')
        ref_snap=dict(copy.deepcopy(DEFAULT),positive='artist:shared_artist, cinematic lighting, moonlit balcony',
                      characters=[{'name':'角色 1','positive':'silver hair,crimson eyes,crimson ribbon','negative':''}])
        ref_id=self.api._store.archive(fixture(color='#221133')[0],'旧名',copy.deepcopy(ref_snap),folder='')
        # Simulate user renaming title + editing character name in active draft without regenerating or moving to folder yet.
        self.api.rename_image(ref_id,'殇 · 月夜红裙')
        edited_draft=copy.deepcopy(ref_snap)
        edited_draft['characters'][0]['name']='殇'
        self.api.save_draft(edited_draft,image_id=ref_id,advanced_enabled=True)

        other_snap=dict(copy.deepcopy(DEFAULT),positive='artist:shared_artist, cinematic lighting, sunny meadow',
                        characters=[{'name':'凛','positive':'black hair,gold eyes,fox ears','negative':''}])
        self.api._store.archive(fixture(color='#112233')[0],'凛 · 日间草地',other_snap,folder='')

        target_snap=dict(copy.deepcopy(DEFAULT),positive='artist:shared_artist, cinematic lighting, lantern street',
                         characters=[{'name':'角色 1','positive':'{{{1.2::silver_hair::}}}, crimson eyes, crimson ribbon','negative':''}])
        target_id=self.api._store.archive(fixture(color='#331122')[0],'新图未命名',copy.deepcopy(target_snap),folder='')

        seen_prompts=[]
        def fake_complete(*args,**kwargs):
            seen_prompts.append(json.dumps(args[3],ensure_ascii=False) if len(args)>3 else '')
            return {'title':'殇 · 提灯夜街','folder':'殇','characters':['']}
        with patch.object(self.api._ai,'_profile',return_value={'id':'offline','provider':'openai'}), \
             patch.object(self.api._ai,'_selected_options',return_value={'mode':'auto'}), \
             patch.object(self.api._ai,'_complete',side_effect=fake_complete):
            res=self.api.ai_organize_image('offline',target_id,'gpt-5.4-mini',None,'req-sim-org','prompt',workspace_id='image:'+target_id,cleanup_empty=True)
        self.assertIn('殇',seen_prompts[-1])
        self.assertIn('殇 · 月夜红裙',seen_prompts[-1])
        # Even when AI returned [""], matched library role fills placeholder slot 0 cleanly.
        self.assertEqual([c['name'] for c in self.api.image(target_id)['snapshot']['characters']],['殇'])
        self.assertTrue(res['organized'])

        name_prompts=[]
        def fake_name(*args,**kwargs):
            name_prompts.append(json.dumps(args[3],ensure_ascii=False) if len(args)>3 else '')
            return {'title':'殇 · 夜市提灯'}
        with patch.object(self.api._ai,'_profile',return_value={'id':'offline','provider':'openai'}), \
             patch.object(self.api._ai,'_selected_options',return_value={'mode':'auto'}), \
             patch.object(self.api._ai,'_complete',side_effect=fake_name):
            self.api.ai_name_image('offline',target_id,'gpt-5.4-mini',None,'req-sim-name','prompt',workspace_id='image:'+target_id)
        self.assertIn('殇 · 月夜红裙',name_prompts[-1])

    def test_unify_naming_from_reference_and_batch_unify(self):
        self.api.create_folder('殇')
        self.api.create_folder('旧混夹')
        ref_snap=dict(copy.deepcopy(DEFAULT),positive='moonlit balcony, crimson dress',
                      characters=[{'name':'殇','positive':'silver hair, crimson eyes, crimson ribbon','negative':''}])
        ref_id=self.api._store.archive(fixture(color='#221111')[0],'殇 · 月夜红裙',copy.deepcopy(ref_snap),folder='殇')

        sim_exact=self.api._store.archive(fixture(color='#221112')[0],'乱名A',
                                          dict(copy.deepcopy(DEFAULT),positive='moonlit balcony, crimson dress',
                                               characters=[{'name':'角色 1','positive':'silver hair, crimson eyes, crimson ribbon','negative':''}]),
                                          folder='旧混夹')
        sim_exact2=self.api._store.archive(fixture(color='#221114')[0],'乱名A2',
                                           dict(copy.deepcopy(DEFAULT),positive='moonlit balcony, crimson dress',
                                                characters=[{'name':'角色 1','positive':'silver hair, crimson eyes, crimson ribbon','negative':''}]),
                                           folder='旧混夹')
        sim_scene=self.api._store.archive(fixture(color='#221113')[0],'乱名B',
                                          dict(copy.deepcopy(DEFAULT),positive='library desk, candlelight',
                                               characters=[{'name':'角色 1','positive':'silver hair, crimson eyes, crimson ribbon','negative':''}]),
                                          folder='')
        unrelated=self.api._store.archive(fixture(color='#113322')[0],'无关图',
                                          dict(copy.deepcopy(DEFAULT),positive='cyberpunk rooftop, neon rain',
                                               characters=[{'name':'角色 1','positive':'green hair, amber eyes, visor','negative':''}]),
                                          folder='')
        # Keep draft on sim_scene to verify draft character name sync.
        self.api.save_draft(copy.deepcopy(self.api.image(sim_scene)['snapshot']),image_id=sim_scene,advanced_enabled=True)

        unified=self.api.unify_naming_from_reference(ref_id,scope='all',cleanup_empty=True)
        self.assertEqual(unified['matched'],3)
        self.assertEqual(unified['archived'],3)
        self.assertEqual(unified['role_updated'],3)
        self.assertIn('旧混夹',unified['cleaned_folders'])
        self.assertFalse((self.root/'images/旧混夹').exists())
        self.assertEqual(self.api.image(sim_exact)['title'],'殇 · 月夜红裙')
        self.assertEqual(self.api.image(sim_exact2)['title'],'殇 · 月夜红裙（2）')
        self.assertTrue(self.api.image(sim_scene)['title'].startswith('殇 · '))
        self.assertEqual(self.api.image(sim_exact)['folder'],'殇')
        self.assertEqual(self.api.image(sim_exact2)['folder'],'殇')
        self.assertEqual(self.api._store.get('image_draft:'+sim_scene,None)['characters'][0]['name'],'殇')
        self.assertEqual(self.api.image(unrelated)['title'],'无关图')
        self.assertEqual(self.api.image(unrelated)['folder'],'')

        # Multi-select batch unified naming (with custom name & collision numbering).
        self.api.create_folder('凛')
        u1=self.api._store.archive(fixture(color='#334455')[0],'待统一1',
                                   dict(copy.deepcopy(DEFAULT),positive='snow garden',characters=[{'name':'角色 1','positive':'black hair','negative':''}]),
                                   folder='')
        u2=self.api._store.archive(fixture(color='#334466')[0],'待统一2',
                                   dict(copy.deepcopy(DEFAULT),positive='snow garden',characters=[{'name':'角色 1','positive':'black hair','negative':''}]),
                                   folder='')
        res=self.api.batch_unify_name_images([u1,u2],'凛 · 寒梅雪夜',cleanup_empty=True)
        self.assertEqual(res['updated'],2)
        self.assertEqual(res['archived'],2)
        self.assertEqual(self.api.image(u1)['title'],'凛 · 寒梅雪夜')
        self.assertEqual(self.api.image(u2)['title'],'凛 · 寒梅雪夜（2）')
        self.assertEqual(self.api.image(u1)['folder'],'凛')
        self.assertEqual(self.api.image(u1)['snapshot']['characters'][0]['name'],'凛')

        # Multi-select custom role assignment (with empty title & even empty characters list + create_folder=True)
        # immediately trains subsequent zero-cost & AI recognition.
        a1=self.api._store.archive(fixture(color='#445566')[0],'待分配1',
                                   dict(copy.deepcopy(DEFAULT),positive='twin buns, starlight robe, crescent staff',characters=[]),
                                   folder='')
        a2=self.api._store.archive(fixture(color='#445577')[0],'待分配2',
                                   dict(copy.deepcopy(DEFAULT),positive='festival lantern',characters=[{'name':'角色 1','positive':'twin buns, starlight robe','negative':''}]),
                                   folder='')
        assigned=self.api.batch_unify_name_images([a1,a2],base_name='',cleanup_empty=True,role_names='星见',create_folder=True)
        self.assertEqual(assigned['updated'],2)
        self.assertEqual(assigned['archived'],2)
        self.assertEqual(assigned['role_updated'],2)
        self.assertEqual(self.api.image(a1)['folder'],'星见')
        self.assertEqual(self.api.image(a1)['snapshot']['characters'][0]['name'],'星见')
        self.assertTrue(self.api.image(a1)['title'].startswith('星见 · '))
        self.assertTrue((self.root/'images/星见').exists())

        follow=self.api._store.archive(fixture(color='#445588')[0],'新出类似图',
                                       dict(copy.deepcopy(DEFAULT),positive='night sky',characters=[{'name':'角色 1','positive':'twin buns, starlight robe, crescent staff','negative':''}]),
                                       folder='')
        auto=self.api.auto_name_image_from_prompt(follow,cleanup_empty=True)
        self.assertEqual(auto['snapshot']['characters'][0]['name'],'星见')
        self.assertEqual(auto['folder'],'星见')


    def test_smart_sort_preview_scopes_profiles_aliases_and_no_writes(self):
        store = self.api._store
        self.api.create_folder('作品/Alice May')
        ref = dict(copy.deepcopy(DEFAULT), characters=[{
            'name': 'Alice May', 'positive': 'pearl braid, crimson eyes, ivory dress', 'negative': ''}])
        reference = store.archive(fixture(color='#182103')[0], '参考', ref, folder='作品/Alice May')
        ids = []
        for i, name in enumerate(['ALICE_MAY', 'Alice May', 'alice may', '角色 1', '人物 1']):
            draft = copy.deepcopy(ref)
            draft['characters'][0]['name'] = name
            if i == 3:
                draft['characters'][0]['positive'] = '1.4::alice_may::'
            draft['characters'].append({'name': '次角', 'positive': '', 'negative': ''})
            ids.append(store.archive(fixture(color=f'#34341{i}')[0], '双人', draft, folder=''))
        labeled = store.archive(fixture(color='#845236')[0], '未识别',
                                dict(copy.deepcopy(DEFAULT), characters=[{'name': '清姬', 'positive': 'tea room',
                                                                         'negative': ''}]), folder='作品')
        self.api._record_character_sort(labeled, {'status': 'unrecognized', 'message': '待识别'})
        versions = store.gallery_versions()
        with patch.object(self.api._ai, 'name_image', side_effect=AssertionError('must stay offline')), \
             patch.object(Path, 'read_bytes', side_effect=AssertionError('no original or thumbnail reads')):
            preview = self.api.preview_character_sort_groups()
            selected = self.api.preview_character_sort_groups('selected', [ids[4], ids[3], ids[4]])
            everything = self.api.preview_character_sort_groups('all')
        self.assertEqual(store.gallery_versions(), versions)
        self.assertEqual(preview['total'], 9)
        self.assertEqual([g['count'] for g in preview['groups']], [5, 1])
        alice, other = preview['groups']
        self.assertEqual((alice['role_name'], alice['target_folder'], alice['folder_exists']),
                         ('Alice May', '作品/Alice May', True))
        self.assertEqual(set(alice['image_ids']), set(ids))
        self.assertEqual(alice['sample_ids'], alice['image_ids'][:4])
        self.assertIn('提示词已含角色', alice['source_summary'])
        self.assertIn('历史特征匹配', alice['source_summary'])
        self.assertEqual(other['image_ids'], [labeled])
        self.assertFalse(other['folder_exists'])
        self.assertEqual(other['target_folder'], '清姬')
        self.assertEqual(set(preview['unrecognized']['image_ids']), set(self.ids))
        self.assertEqual(preview['unrecognized']['count'], 3)
        self.assertIn(reference, everything['groups'][0]['image_ids'])
        self.assertEqual(selected['groups'][0]['image_ids'], [ids[4], ids[3]])
        self.assertEqual(self.api.preview_character_sort_groups('selected', [])['total'], 0)
        self.assertFalse((self.root / 'images/清姬').exists())

    def test_smart_sort_preserves_existing_two_level_role_and_respects_subfolder_mode(self):
        iid, original = self.named_fixture('殇/变种', '#682183')
        self.api.create_folder('殇/变种')
        self.api.set_archive_subfolder_mode(False)
        flat, = self.api.preview_character_sort_groups('selected', [iid])['groups']
        self.assertEqual((flat['role_name'], flat['target_folder'], flat['folder_exists']), ('殇', '殇_变种', False))
        self.api.set_archive_subfolder_mode(True)
        layered, = self.api.preview_character_sort_groups('selected', [iid])['groups']
        self.assertEqual((layered['role_name'], layered['target_folder'], layered['folder_exists']), ('殇', '殇/变种', True))
        result = self.api.apply_character_sort_groups([layered])
        self.assertEqual(result['role_updated'], 0)
        self.assertEqual(self.api.image(iid)['snapshot'], original)
        self.assertEqual(self.api.image(iid)['folder'], '殇/变种')
        with self.assertRaises(ValueError):
            self.api.apply_character_sort_groups([dict(layered, role_name='其他/任意')])

    def test_smart_sort_ignores_plain_folders_and_rechecks_first_matching_slot(self):
        store = self.api._store
        store.archive(fixture(color='#849662')[0], '风景', self.draft, folder='待整理')
        self.api.create_folder('night')
        scene = store.archive(fixture(color='#686811')[0], '夜景', dict(self.draft, positive='night'), folder='')
        unknown = self.api.preview_character_sort_groups('selected', [scene, *self.ids])
        self.assertEqual(unknown['unrecognized']['count'], 4)
        draft = dict(self.draft, characters=[
            {'name': '角色 1', 'positive': '蓝', 'negative': ''},
            {'name': '甲', 'positive': '', 'negative': ''}])
        iid = store.archive(fixture(color='#224468')[0], '双人', draft, folder='')
        before, = self.api.preview_character_sort_groups('selected', [iid])['groups']
        self.assertEqual(before['role_name'], '甲')
        self.api.apply_character_sort_groups([dict(image_ids=[scene], role_name='蓝', target_folder='蓝', create_folder=True)])
        after, = self.api.preview_character_sort_groups('selected', [iid])['groups']
        self.assertEqual(after['role_name'], '蓝')
        self.assertNotEqual(before['preview_token'], after['preview_token'])
        with self.assertRaisesRegex(ValueError, '角色匹配'):
            self.api.apply_character_sort_groups([dict(before, create_folder=True)])
        self.assertEqual(self.api.image(iid)['snapshot'], draft)
        self.assertFalse(store.folder_path('甲').exists())

    def test_smart_sort_apply_multiple_groups_metadata_cleanup_and_safe_numbering(self):
        store = self.api._store
        self.api.create_folder('旧夹/子夹')
        store.move_images(self.ids, '旧夹/子夹')
        self.api.create_folder('甲')
        store.put('removed_gallery_folders_v1', ['作品', '作品/乙', '别处'])
        store.put('gallery_folder_redirects_v1', {'作品': '', '作品/乙': '', '别处': '甲'})
        self.api._record_character_sort(self.ids[2], {'status': 'unrecognized', 'message': '待识别'})
        folder = self.root / 'images/甲'
        occupied = folder / '甲 · gallery batch fixture.json'
        occupied.write_bytes(b'keep')
        groups = [dict(role_name='甲', image_ids=self.ids[:2], target_folder='甲', create_folder=False, rename_titles=True),
                  dict(role_name='乙', image_ids=self.ids[2:], target_folder='作品/乙', create_folder=True, rename_titles=False)]
        self.api.activate_image_draft(self.ids[0])
        with patch.object(self.api._ai, 'name_image', side_effect=AssertionError('must stay offline')), \
             patch('os.link', side_effect=OSError('exFAT')):
            result = self.api.apply_character_sort_groups(groups, True)
        self.assertEqual([result[k] for k in ('updated', 'archived', 'role_updated')], [3, 3, 3])
        self.assertEqual(result['cleaned_folders'], ['旧夹/子夹', '旧夹'])
        self.assertEqual([item['title'] for item in result['items']],
                         ['甲 · gallery batch fixture（2）', '甲 · gallery batch fixture（3）', '图2'])
        self.assertEqual(occupied.read_bytes(), b'keep')
        self.assertEqual(store.get('removed_gallery_folders_v1', []), ['别处', '旧夹/子夹', '旧夹'])
        self.assertNotIn('作品/乙', store.get('gallery_folder_redirects_v1', {}))
        self.assertEqual(self.api.ai_unrecognized_image_targets(), [])
        self.assertEqual(store.get('draft', {})['characters'][0]['name'], '甲')
        self.assertIsNone(store.get('image_draft:' + self.ids[1], None))
        self.assertEqual(store.get('draft_image_id', None), self.ids[0])
        for pos, item in enumerate(result['items']):
            iid = self.ids[pos]
            image = self.api.image(iid)
            self.assertEqual(image['folder'], '甲' if pos < 2 else '作品/乙')
            self.assertEqual(image['snapshot']['characters'][0]['name'], '甲' if pos < 2 else '乙')
            self.assertEqual(image['snapshot']['positive'], self.draft['positive'])
            self.assertEqual(item['character_sort']['status'], 'classified')
            self.assertFalse(item['character_sort']['request_sent'])
            self.assertNotIn('snapshot', item)
            path = Path(item['path'])
            with Image.open(path) as png:
                meta = json.loads(png.info['NovelAI-Shang'])
            self.assertFalse(path.with_suffix('.json').exists())
            self.assertEqual(meta['sha256'], iid)
            for key in ('snapshot', 'title'):
                self.assertEqual(image[key], meta[key])
        repeated = self.api.apply_character_sort_groups(groups)
        self.assertEqual([item['path'] for item in repeated['items']], [item['path'] for item in result['items']])
        self.assertEqual([repeated['archived'], repeated['role_updated']], [0, 0])
        self.assertFalse(list(self.root.glob('.organize-*')))

    def test_smart_sort_first_effective_role_and_draft_identity_protection(self):
        snapshot = dict(copy.deepcopy(DEFAULT), characters=[
            {'name': '角色 1', 'core_id': 'X', 'positive': '', 'negative': ''},
            {'name': '甲', 'core_id': 'A', 'positive': 'silver hair', 'negative': '帽子'},
            {'name': '乙', 'core_id': 'B', 'positive': '', 'negative': ''}])
        iid = self.api._store.archive(fixture(color='#123abc')[0], '原图', snapshot, folder='')
        live = self.api.activate_image_draft(iid)
        live['characters'].reverse()
        live['characters'][1]['name'] = '手动新名'
        self.api.save_draft(live, iid, True)
        group, = self.api.preview_character_sort_groups('selected', [iid])['groups']
        self.assertEqual(group['role_name'], '甲')
        changed = dict(group, role_name='甲改', target_folder='作品/甲改', create_folder=True)
        result = self.api.apply_character_sort_groups([changed])
        self.assertTrue(result['items'][0]['title'].startswith('甲改、乙 · '))
        self.assertEqual(result['items'][0]['renamed_roles'][0]['core_id'], 'A')
        snapshot['characters'][1]['name'] = '甲改'
        self.assertEqual(self.api.image(iid)['snapshot'], snapshot)
        self.assertEqual([c['name'] for c in self.api.image_prompt_version_state(iid)['characters']],
                         ['乙', '手动新名', '角色 1'])

    def test_smart_sort_boundaries_and_stale_preview_are_non_destructive(self):
        store = self.api._store
        group = dict(role_name='甲', image_ids=self.ids[:1], target_folder='甲', create_folder=True)
        for scope, ids in [('bad', None), ('selected', None), ('selected', ['missing']), ('selected', [1])]:
            with self.subTest(scope=scope, ids=ids), self.assertRaises(ValueError):
                self.api.preview_character_sort_groups(scope, ids)
        for data in [[], None, [None], [{}], [group, group], [dict(group, image_ids=[*self.ids, 'missing'])],
                     [dict(group, image_ids=[])], [dict(group, image_ids=[1])], [dict(group, rename_titles=1)],
                     [dict(group, create_folder='yes')], [dict(group, target_folder='a/b/c')],
                     [dict(group, target_folder='../目标')], [dict(group, target_folder='a/CON')]]:
            with self.subTest(data=data), self.assertRaises(ValueError):
                self.api.apply_character_sort_groups(data)
        for role in ['', None, '角色 1', '未知', 'x' * 65, 'NUL', 'a/b', 'a\\b', 'hi?', 'a.', 'a\n']:
            with self.subTest(role=role), self.assertRaises(ValueError):
                self.api.apply_character_sort_groups([dict(group, role_name=role)])
        with self.assertRaises(FileNotFoundError):
            self.api.apply_character_sort_groups([dict(group, create_folder=False)])
        with self.assertRaises(ValueError):
            self.api.apply_character_sort_groups([group], 1)
        preview = self.api.preview_character_sort_groups('selected', self.ids[:1])['unrecognized']
        self.api.rename_image(self.ids[0], '手工修改')
        with self.assertRaisesRegex(ValueError, '预览后'):
            self.api.apply_character_sort_groups([dict(group, preview_token=preview['preview_token'])])
        self.assertEqual(self.api.image(self.ids[0])['title'], '手工修改')
        self.assertFalse(store.folder_path('甲').exists())
        self.assertEqual(self.api._image_actions, set())

    def test_smart_sort_rollback_restores_all_groups_without_in_place_writes(self):
        store = self.api._store
        groups = [dict(role_name=name, target_folder='系列/' + name, create_folder=True, image_ids=[iid])
                  for iid, name in zip(self.ids, ('甲', '乙', '丙'))]
        before = {path: path.read_bytes() for pair in self.paths.values() for path in pair.values()}
        write_bytes = Path.write_bytes
        def check_write(path, data):
            self.assertNotIn(path, before, 'a shared hard link must never be overwritten')
            return write_bytes(path, data)
        store.put('removed_gallery_folders_v1', ['系列'])
        versions = store.gallery_versions()
        rename = Path.rename
        def fail(source, dest):
            if dest.parent.name == '乙' and dest.suffix == '.png':
                raise PermissionError('offline PNG denied')
            return rename(source, dest)
        with patch.object(Path, 'rename', fail), patch.object(Path, 'write_bytes', check_write), \
             patch('os.link', side_effect=OSError('exFAT')), \
             self.assertRaisesRegex(PermissionError, 'PNG denied'):
            self.api.apply_character_sort_groups(groups, True)
        self.assertEqual({path: path.read_bytes() for path in before}, before)
        store.run("""CREATE TRIGGER fail_second BEFORE UPDATE OF title ON images WHEN OLD.title='图1'
                     BEGIN SELECT RAISE(ABORT,'second group denied'); END""")
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'second group denied'):
            self.api.apply_character_sort_groups(groups, True)
        self.assertEqual({path: path.read_bytes() for path in before}, before)
        self.assertEqual(store.gallery_versions(), versions)
        self.assertEqual(store.get('removed_gallery_folders_v1', []), ['系列'])
        self.assertEqual(self.api.character_sort_statuses(), {})
        self.assertEqual(self.api._image_actions, set())
        self.assertFalse((self.root / 'images/系列').exists())
        self.assertFalse(list(self.root.glob('.organize-*')))

    def test_smart_sort_rechecks_sidecar_after_unlocked_encoding(self):
        import app
        original = app.image_with_snapshot
        target = legacy_sidecar(self.api, self.ids[-1])
        def encode(*args, **kwargs):
            self.assertFalse(self.api._store.lock._is_owned())
            result = original(*args, **kwargs)
            if args[3].endswith('（3）'):
                target.write_bytes(b'manual change')
            return result
        group = dict(role_name='甲', target_folder='甲', image_ids=self.ids, create_folder=True)
        with patch.object(app, 'image_with_snapshot', side_effect=encode), self.assertRaisesRegex(ValueError, '已变化'):
            self.api.apply_character_sort_groups([group])
        self.assertEqual(target.read_bytes(), b'manual change')
        self.assertTrue(all(path.exists() for pair in self.paths.values() for path in pair.values()))
        self.assertFalse((self.root / 'images/甲').exists())
        self.assertFalse(list(self.root.glob('.organize-*')))

    def test_smart_sort_busy_image_and_cleanup_failure_preserve_entire_batch(self):
        from image_processing import claim_image_action, ImageActionBusy
        store = self.api._store
        self.api.create_folder('来源/一')
        store.move_images(self.ids, '来源/一')
        self.api.set_archive_folder('来源/一')
        self.api.set_gallery_folder('来源/一')
        self.api.set_auto_cleanup_empty_folders(True)
        group = dict(role_name='甲', target_folder='新夹/甲', image_ids=self.ids, create_folder=True)
        with claim_image_action(self.api, self.ids[1]):
            with self.assertRaises(ImageActionBusy):
                self.api.apply_character_sort_groups([group])
            self.assertEqual(self.api._image_actions, {self.ids[1]})
        source = self.root / 'images/来源/一'
        before = {path: path.read_bytes() for path in source.iterdir()}
        store.run("""CREATE TRIGGER fail_cleanup BEFORE INSERT ON state
                     WHEN NEW.key='gallery_pinned_folders_v1' BEGIN SELECT RAISE(ABORT,'cleanup denied'); END""")
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'cleanup denied'):
            self.api.apply_character_sort_groups([group])
        self.assertEqual({path: path.read_bytes() for path in source.iterdir()}, before)
        self.assertEqual(store.get('archive_folder', None), '来源/一')
        self.assertEqual(store.get('gallery_folder', None), '来源/一')
        self.assertEqual(self.api._image_actions, set())
        self.assertFalse((self.root / 'images/新夹').exists())
        self.assertFalse(list(self.root.glob('.organize-*')))


if __name__ == '__main__':
    unittest.main()

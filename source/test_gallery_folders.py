"""Offline folder transactions. Fixtures never use DEFAULT_DATA_DIR or network."""
import copy
import json
import os
from pathlib import Path
import sqlite3
from test_storage_support import TemporaryLibrary
import unittest
from unittest.mock import patch

from app import Api, DEFAULT
from test_app import OfflinePromptTests, fixture, legacy_sidecar
from gallery_folders import archive_destination


class FolderTests(OfflinePromptTests):
    def setUp(self):
        self.temp = TemporaryLibrary()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.api = Api(self.root)
        self.store = self.api._store
        self.api.create_folder('源')
        self.api.create_folder('目标')
        self.iid = self.add('源', '#123456')

    def add(self, folder, color):
        return self.store.archive(fixture(color=color)[0], '图', copy.deepcopy(DEFAULT), folder=folder)

    def image(self, iid=None):
        return self.api.image(iid or self.iid)

    def references(self):
        self.api.set_gallery_folder('源')
        self.api.set_archive_folder('源')
        self.api.save_folder_preferences({'pinned': ['源', '目标'], 'sort': 'name', 'stay': False})
        self.store.run('INSERT INTO workflows VALUES (?,?,?,?)', ('w', '故事', json.dumps({'folder': '源'}), 1))

    def snapshot(self):
        return ([dict(row) for row in self.store.run('SELECT * FROM images ORDER BY id')],
                self.store.run('SELECT * FROM state ORDER BY key'), self.store.run('SELECT * FROM workflows ORDER BY id'),
                {p.relative_to(self.root).as_posix(): p.read_bytes() for p in self.root.rglob('*') if p.is_file() and p.name != 'library.sqlite3'},
                sorted(p.relative_to(self.root).as_posix() for p in self.root.rglob('*') if p.is_dir()))

    def deny_state(self):
        self.store.run("CREATE TRIGGER deny_folder BEFORE INSERT ON state WHEN NEW.key='gallery_pinned_folders_v1' BEGIN SELECT RAISE(ABORT,'fixture rollback'); END")

    def test_rename_syncs_all_references_and_preserves_image_bytes(self):
        self.references()
        before = Path(self.image()['path']).read_bytes()
        self.store.put('removed_gallery_folders_v1', ['新名', '其他'])
        result = self.api.rename_folder('源', '新名')
        self.assertEqual(result['ids'], [self.iid])
        self.assertEqual(self.image()['folder'], '新名')
        self.assertEqual(Path(self.image()['path']).read_bytes(), before)
        self.assertEqual(self.store.get('gallery_folder', None), '新名')
        self.assertEqual(self.store.get('archive_folder', None), '新名')
        self.assertEqual(self.api.folder_preferences()['pinned'], ['新名', '目标'])
        self.assertEqual(json.loads(self.store.run('SELECT payload FROM workflows')[0]['payload'])['folder'], '新名')
        self.assertEqual(self.store.get('removed_gallery_folders_v1', []), ['其他', '源'])

    def test_windows_case_only_rename_uses_two_steps(self):
        self.api.rename_folder('源', 'Example')
        calls = []
        rename = Path.rename
        def recording(before, after):
            calls.append((before.name, after.name))
            return rename(before, after)
        with patch.object(Path, 'rename', recording):
            self.api.rename_folder('Example', 'example')
        self.assertEqual(len(calls), 2)
        self.assertTrue(calls[0][1].startswith('_rename_'))
        self.assertIn('example', [p.name for p in (self.root/'images').iterdir()])
        self.assertNotIn('Example', [p.name for p in (self.root/'images').iterdir()])
        self.assertEqual(self.image()['folder'], 'example')
        self.assertEqual(archive_destination(self.store, 'Example'), 'example')

    def test_rename_conflict_and_invalid_names_leave_everything(self):
        before = self.snapshot()
        for name in ['目标', '', '..', '../escape', 'a/b/c', 'CON', 'X.', ' x', 'a'*65]:
            with self.subTest(name=name), self.assertRaises((ValueError, FileExistsError)):
                self.api.rename_folder('源', name)
            self.assertEqual(self.snapshot(), before)

    def test_root_cannot_be_renamed_merged_or_removed(self):
        for call in [lambda:self.api.rename_folder('', 'new'), lambda:self.api.merge_folders('', '目标'), lambda:self.api.delete_folder('')]:
            with self.assertRaises(ValueError): call()

    def test_unknown_file_and_directory_rejected(self):
        folder = self.root/'images/源'
        for name, directory in [('unknown.txt', False), ('nested', True)]:
            path = folder/name
            (path.mkdir(), (path/'unknown.txt').write_text('keep')) if directory else path.write_text('keep')
            before = self.snapshot()
            for call in [lambda:self.api.rename_folder('源', '新'), lambda:self.api.merge_folders('源', '目标')]:
                with self.assertRaisesRegex(ValueError, '未登记'): call()
            self.assertEqual(self.snapshot(), before)
            ((path/'unknown.txt').unlink(), path.rmdir()) if directory else path.unlink()

    def test_missing_png_refuses_merge(self):
        legacy_sidecar(self.api, self.iid)
        Path(self.image()['path']).unlink()
        before = self.snapshot()
        with self.assertRaises(FileNotFoundError): self.api.merge_folders('源', '目标')
        self.assertEqual(self.snapshot(), before)

    def test_merge_png_numbering_and_references(self):
        self.references()
        source = Path(self.image()['path'])
        target = self.root/'images/目标'
        (target/source.name).write_bytes(b'occupied PNG')
        (target/(source.stem+'（2）.json')).write_bytes(b'occupied JSON')
        original = source.read_bytes()
        result = self.api.merge_folders('源', '目标')
        destination = Path(self.image()['path'])
        self.assertEqual(destination.name, source.stem+'（3）.png')
        self.assertEqual(destination.read_bytes(), original)
        self.assertFalse(destination.with_suffix('.json').exists())
        self.assertEqual((target/source.name).read_bytes(), b'occupied PNG')
        self.assertEqual((target/(source.stem+'（2）.json')).read_bytes(), b'occupied JSON')
        self.assertFalse((self.root/'images/源').exists())
        self.assertEqual(result['count'], 1)
        self.assertEqual(self.store.get('gallery_folder', None), '目标')
        self.assertEqual(self.api.folder_preferences()['pinned'], ['目标'])
        self.assertEqual(json.loads(self.store.run('SELECT payload FROM workflows')[0]['payload'])['folder'], '目标')

    def test_merge_to_uncategorized_and_same_folder_rejection(self):
        with self.assertRaises(ValueError): self.api.merge_folders('源', '源')
        self.api.merge_folders('源', '')
        self.assertEqual(self.image()['folder'], '')

    def test_rename_database_failure_rolls_back_disk_and_all_references(self):
        self.references();self.deny_state();before = self.snapshot()
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'fixture rollback'): self.api.rename_folder('源', '新')
        self.assertEqual(self.snapshot(), before)

    def test_merge_database_failure_after_moves_rolls_back(self):
        self.references();self.deny_state();before = self.snapshot()
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'fixture rollback'): self.api.merge_folders('源', '目标')
        self.assertEqual(self.snapshot(), before)

    def test_rename_second_step_failure_rolls_back(self):
        before = self.snapshot();rename = Path.rename
        def failing(source, target):
            if source.name.startswith('_rename_') and Path(target).name == '新': raise PermissionError('second step')
            return rename(source, target)
        with patch.object(Path, 'rename', failing), self.assertRaises(PermissionError): self.api.rename_folder('源', '新')
        self.assertEqual(self.snapshot(), before)

    def test_merge_sidecar_failure_rolls_back(self):
        sidecar = legacy_sidecar(self.api, self.iid)
        before = self.snapshot()
        unlink = Path.unlink
        def failing(source, *args, **kwargs):
            if source == sidecar:
                raise PermissionError('sidecar')
            return unlink(source, *args, **kwargs)
        with patch.object(Path, 'unlink', failing), self.assertRaisesRegex(PermissionError, 'sidecar'):
            self.api.merge_folders('源', '目标')
        self.assertEqual(self.snapshot(), before)

    def test_empty_cleanup_only_removes_actual_empty_and_syncs_multiple_pins(self):
        self.api.create_folder('空二');self.api.create_folder('含文件');self.api.create_folder('含子目录')
        (self.root/'images/含文件/a').write_text('keep')
        (self.root/'images/含子目录/sub').mkdir()
        self.api.set_gallery_folder('目标');self.api.set_archive_folder('空二')
        self.api.save_folder_preferences({'pinned':['目标','空二','源'],'sort':'count','stay':True})
        self.store.run('INSERT INTO workflows VALUES (?,?,?,?)', ('w','故事',json.dumps({'folder':'空二'}),1))
        self.assertEqual(set(self.api.cleanup_empty_folders()), {'目标','空二','含子目录/sub'})
        self.assertEqual(self.store.get('gallery_folder', None), '')
        self.assertEqual(self.store.get('archive_folder', None), '')
        self.assertEqual(self.api.folder_preferences()['pinned'], ['源'])
        self.assertEqual(json.loads(self.store.run('SELECT payload FROM workflows')[0]['payload'])['folder'], '')
        self.assertEqual(set(self.store.get('removed_gallery_folders_v1', [])), {'目标','空二','含子目录/sub'})
        self.assertTrue((self.root/'images/含文件/a').is_file())
        self.assertTrue((self.root/'images/含子目录').is_dir())
        self.assertFalse((self.root/'images/含子目录/sub').exists())

    def test_cleanup_rechecks_confirmed_list_and_leaves_new_empty_folder(self):
        names = self.api.empty_folders()
        self.api.create_folder('后来')
        self.api.cleanup_empty_folders(names)
        self.assertTrue((self.root/'images/后来').is_dir())
        with self.assertRaises(ValueError): self.api.cleanup_empty_folders(names)

    def test_cleanup_never_removes_database_only_folder(self):
        for path in (self.root/'images/源').iterdir(): path.unlink()
        self.assertNotIn('源', self.api.cleanup_empty_folders())

    def test_cleanup_failure_restores_directories(self):
        self.api.create_folder('空二');self.deny_state();before = self.snapshot()
        with self.assertRaises(sqlite3.IntegrityError): self.api.cleanup_empty_folders()
        self.assertEqual(self.snapshot(), before)

    def test_move_api_default_strict_and_optional_numbering(self):
        source = Path(self.image()['path']);target=self.root/'images/目标'
        (target/source.with_suffix('.json').name).write_bytes(b'keep')
        with self.assertRaises(FileExistsError): self.api.move_image(self.iid, '目标')
        with self.assertRaises(FileExistsError): self.api.move_images([self.iid], '目标', False)
        result=self.api.move_image(self.iid, '目标', True)
        self.assertTrue(result['path'].endswith('（2）.png'))
        self.assertEqual((target/source.with_suffix('.json').name).read_bytes(), b'keep')

    def test_batch_move_same_named_images_number_png_only(self):
        self.api.create_folder('另一个');other=self.add('另一个', '#654321')
        self.api.rename_image(self.iid, '相同');self.api.rename_image(other, '相同')
        result=self.api.move_images([self.iid, other], '目标', True)
        self.assertEqual({Path(row['path']).name for row in result}, {'相同.png','相同（2）.png'})
        self.assertTrue(all(Path(row['path']).is_file() for row in result))
        self.assertFalse(any(Path(row['path']).with_suffix('.json').exists() for row in result))

    def test_batch_move_bulk_reads_and_numbering_reserve_missing_records(self):
        self.api.create_folder('另一个')
        other = self.add('另一个', '#654321')
        missing = self.add('目标', '#ffaabb')
        for iid in (self.iid, other, missing):
            self.api.rename_image(iid, '相同')
        target = Path(self.api.image(missing)['path'])
        target.unlink()
        self.assertFalse(target.with_suffix('.json').exists())
        (target.parent / '相同（2）.json').write_bytes(b'keep')
        with patch.object(self.store, 'run', wraps=self.store.run) as sql:
            moved = self.api.move_images([other, self.iid], '目标', True, False)
        queries = [call.args[0] for call in sql.call_args_list if 'FROM images' in call.args[0]]
        self.assertEqual(len(queries), 2)
        self.assertIn('WHERE id IN', queries[0])
        self.assertNotIn('SELECT *', ' '.join(queries))
        self.assertEqual([row['id'] for row in moved], [other, self.iid])
        self.assertEqual([Path(row['path']).name for row in moved], ['相同（3）.png', '相同（4）.png'])
        self.assertEqual((target.parent / '相同（2）.json').read_bytes(), b'keep')

    def test_move_transaction_failure(self):
        before=self.snapshot();rename=Path.rename
        def failing(source,target):
            if source.suffix=='.png' and source.parent.name=='源': raise PermissionError('move failed')
            return rename(source,target)
        with patch.object(Path,'rename',failing),self.assertRaises(PermissionError):self.api.move_images([self.iid],'目标',True)
        self.assertEqual(self.snapshot(),before)

    def test_outside_database_path_refused(self):
        self.store.run('UPDATE images SET filename=? WHERE id=?', ('../outside.png',self.iid))
        with self.assertRaises(ValueError): self.api.move_images([self.iid],'目标',True)

    def test_reparse_point_refused(self):
        # exFAT cannot create junctions: inject Windows lstat metadata, not the
        # safety predicate, and exercise the actual path/API/listing checks.
        import stat
        from types import SimpleNamespace
        link=self.root/'images/link';link.mkdir()
        self.api.save_folder_order(['源'])
        before=self.snapshot();lstat=Path.lstat
        def reparse(path,*args,**kwargs):
            result=lstat(path,*args,**kwargs)
            if path==link:
                return SimpleNamespace(st_mode=result.st_mode,
                                       st_file_attributes=result.st_file_attributes|stat.FILE_ATTRIBUTE_REPARSE_POINT)
            return result
        with patch.object(Path,'lstat',reparse):
            with self.assertRaisesRegex(ValueError,'重解析点'): self.api.rename_folder('link','new')
            with self.assertRaisesRegex(ValueError, '重解析点'): self.api.save_folder_order(['目标', 'link'])
            with self.assertRaisesRegex(ValueError,'重解析点'): self.api.merge_folders('源','link')
            with self.assertRaisesRegex(ValueError,'重解析点'): self.api.move_images([self.iid],'link',True)
            self.assertNotIn('link',self.api.empty_folders())
            self.assertNotIn('link',[row['name'] for row in self.api.folders()])
        self.assertEqual(self.snapshot(),before)

    def test_preferences_persist_and_validate(self):
        value={'pinned':['源'],'sort':'name','stay':False}
        self.api.save_folder_preferences(value)
        self.assertEqual(Api(self.root).folder_preferences(),value)
        for bad in [dict(value,sort='bad'),dict(value,pinned=['../x']),dict(value,stay=1)]:
            with self.assertRaises(ValueError):self.api.save_folder_preferences(bad)
        self.assertEqual(self.api.folder_preferences(),value)

    def test_folder_order_restart_and_reset(self):
        self.api.create_folder('源/A')
        self.api.create_folder('源/B')
        expected = ['目标', '源', '源/B', '源/A']
        version = self.store.gallery_versions()['folders']
        self.assertEqual(self.api.save_folder_order(['目标', '源', '源/b', '源/A']), expected)
        self.assertEqual(self.store.gallery_versions()['folders'], version + 1)
        self.api.close()
        reopened = Api(self.root)
        self.assertEqual(reopened.folder_order(), expected)
        self.assertEqual(reopened.bootstrap()['gallery_folder_order'], expected)
        self.assertEqual(reopened.folder_preferences(), {'pinned': [], 'sort': 'count', 'stay': True})
        self.assertEqual(reopened.reset_folder_order(), [])
        reopened.close()
        reopened = Api(self.root)
        self.assertEqual(reopened.folder_order(), [])
        self.assertEqual(reopened.bootstrap()['gallery_folder_order'], [])
        reopened.save_folder_order(expected)
        self.assertEqual(reopened.save_folder_order([]), [])
        reopened.close()
        self.assertEqual(Api(self.root).bootstrap()['gallery_folder_order'], [])

    def test_folder_order_read_reconciles_disk_without_writing(self):
        self.api.create_folder('角色/ABC')
        stale = ['角色/abc', '目标', '角色/ABC', '已移除', '角色']
        self.store.put('gallery_folder_order_v1', stale)
        version = self.store.gallery_versions()['folders']
        self.assertEqual(self.api.folder_order(), ['角色/ABC', '目标', '角色'])
        self.assertEqual(self.store.get('gallery_folder_order_v1', []), stale)
        self.assertEqual(self.store.gallery_versions()['folders'], version)

    def test_folder_order_rejects_invalid_input_atomically(self):
        self.api.create_folder('Case')
        original = self.api.save_folder_order(['Case', '源'])
        version = self.store.gallery_versions()['folders']
        for bad in (None, '源', {}, [''], ['目标', None], [1], ['../逃逸'], ['源/../目标'],
                    [str(i) for i in range(5001)]):
            with self.subTest(bad=str(bad)[:20]), self.assertRaises(ValueError):
                self.api.save_folder_order(bad)
        for duplicate in (['源', '源'], ['Case', 'case']):
            with self.assertRaisesRegex(ValueError, '文件夹排序不能重复'):
                self.api.save_folder_order(duplicate)
        with self.assertRaises(FileNotFoundError):
            self.api.save_folder_order(['目标', '不存在'])
        self.assertEqual(self.store.get('gallery_folder_order_v1', []), original)
        self.assertEqual(self.store.gallery_versions()['folders'], version)

    def test_folder_order_follows_tree_rename_merge_delete_and_cleanup(self):
        for name in ('源/源 + 变种', '源/泳装', '空一', '空二'):
            self.api.create_folder(name)
        self.api.save_folder_order(['空一', '源/源 + 变种', '源', '目标', '源/泳装', '空二'])

        def check(expected):
            self.assertEqual(self.store.get('gallery_folder_order_v1', None), expected)
            self.assertEqual(self.api.folder_order(), expected)

        self.api.rename_folder('源', '改名')
        check(['空一', '改名/改名 + 变种', '改名', '目标', '改名/泳装', '空二'])
        self.api.merge_folders('改名/改名 + 变种', '目标')
        check(['空一', '目标', '改名', '改名/泳装', '空二'])
        self.api.delete_folder('改名/泳装')
        check(['空一', '目标', '改名', '空二'])
        self.api.cleanup_empty_folders(['空一', '空二'])
        check(['目标', '改名'])

    def test_folder_order_write_failure_rolls_back_rename_and_version(self):
        self.api.save_folder_order(['目标', '源'])
        self.store.run("""CREATE TRIGGER deny_order BEFORE INSERT ON state
                          WHEN NEW.key='gallery_folder_order_v1' BEGIN SELECT RAISE(ABORT,'order failed'); END""")
        before = self.snapshot()
        versions = self.store.gallery_versions()
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'order failed'):
            self.api.rename_folder('源', '新名')
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(self.store.gallery_versions(), versions)

    def test_pending_generation_destination_follows_rename_merge_cleanup(self):
        self.api.rename_folder('源','新')
        iid=self.add('源','#111111')
        self.assertEqual(self.image(iid)['folder'],'新')
        self.api.merge_folders('新','目标')
        iid=self.add('源','#222222')
        self.assertEqual(self.image(iid)['folder'],'目标')
        self.api.create_folder('空');self.api.cleanup_empty_folders(['空'])
        iid=self.add('空','#333333')
        self.assertEqual(self.image(iid)['folder'],'')

    def test_explicit_recreate_clears_redirect_and_deleted_marker(self):
        self.api.rename_folder('源','新');self.api.create_folder('源')
        self.assertEqual(archive_destination(self.store,'源'),'源')
        self.assertNotIn('源',self.store.get('removed_gallery_folders_v1',[]))

    def test_background_organizer_does_not_overwrite_manual_folder_change(self):
        before=self.image()
        def suggestion(*args,**kwargs):
            self.api.rename_folder('源','手动')
            return {'title':'建议','folder':'目标'}
        with patch.object(self.api._ai,'name_image',suggestion),patch.object(self.api._ai,'applied'):
            result=self.api._ai_organize_image('fixture',self.iid,'model',None,'request',workspace_id='image:'+self.iid)
        self.assertFalse(result['organized'])
        self.assertEqual(self.image()['folder'],'手动')
        self.assertEqual(self.image()['title'],before['title'])

    def test_existing_delete_keeps_images_and_syncs_pins(self):
        self.references();self.api.delete_folder('源')
        self.assertEqual(self.image()['folder'],'')
        self.assertEqual(self.api.folder_preferences()['pinned'],['目标'])

    def test_reparse_attributes_and_operation_boundary(self):
        from types import SimpleNamespace
        from gallery_folders import is_link
        import stat
        path=SimpleNamespace(is_symlink=lambda:False,lstat=lambda:SimpleNamespace(st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT))
        self.assertTrue(is_link(path))
        real=is_link
        with patch('gallery_folders.is_link',side_effect=lambda p:p.name=='源' or real(p)):
            with self.assertRaisesRegex(ValueError,'重解析点'):self.api.rename_folder('源','新')
            with self.assertRaisesRegex(ValueError,'重解析点'):self.api.merge_folders('源','目标')

    def test_inflight_generate_uses_new_destination_without_cancellation(self):
        import io
        import zipfile
        output=io.BytesIO()
        with zipfile.ZipFile(output,'w') as archive:archive.writestr('image.png',fixture(color='#abcdef')[0])
        def response(*args,**kwargs):
            self.api.rename_folder('源','新')
            self.api.merge_folders('新','目标')
            return output.getvalue()
        with patch.object(self.api,'_token',return_value='offline-fixture'), \
             patch.object(self.api,'account',return_value={'tier':3,'active':True,'anlas':2000,'usage':None}), \
             patch.object(self.api,'_request',side_effect=response), \
             patch.object(self.api._generation_queue,'cancel',side_effect=AssertionError('must not cancel')):
            result=self.api.generate(dict(copy.deepcopy(DEFAULT),positive='offline garden'),destination={'folder':'源'})
        self.assertEqual(result['status'],'generated')
        self.assertEqual(self.image(result['ids'][0])['folder'],'目标')
        self.assertFalse((self.root/'images/源').exists())

    def test_late_ai_suggestion_does_not_recreate_removed_category(self):
        self.api.move_image(self.iid,'目标')
        def suggestion(*args,**kwargs):
            self.api.cleanup_empty_folders(['源'])
            return {'title':'建议','folder':'源'}
        with patch.object(self.api._ai,'name_image',suggestion),patch.object(self.api._ai,'applied'):
            result=self.api._ai_organize_image('fixture',self.iid,'model',None,'request',workspace_id='image:'+self.iid)
        self.assertFalse(result['organized'])
        self.assertEqual(self.image()['folder'],'目标')
        self.assertFalse((self.root/'images/源').exists())

    def test_cleanup_mid_batch_failure_is_atomic(self):
        self.api.create_folder('空二')
        before=self.snapshot();rmdir=Path.rmdir
        def failing(path):
            if path.name=='空二':raise PermissionError('second directory')
            return rmdir(path)
        with patch.object(Path,'rmdir',failing),self.assertRaises(PermissionError):self.api.cleanup_empty_folders(['目标','空二'])
        self.assertEqual(self.snapshot(),before)

    def test_case_only_rename_rolls_back_exact_directory_spelling(self):
        self.api.rename_folder('源','CaseName');self.deny_state();before=self.snapshot()
        with self.assertRaises(sqlite3.IntegrityError):self.api.rename_folder('CaseName','casename')
        self.assertEqual(self.snapshot(),before)

    def test_rename_empty_folder_and_clear_destination_tombstone(self):
        self.store.put('removed_gallery_folders_v1',['新空'])
        result=self.api.rename_folder('目标','新空')
        self.assertEqual(result['count'],0)
        self.assertEqual(self.store.get('removed_gallery_folders_v1',[]),['目标'])

    def test_invalid_preferences_and_move_flag_do_not_change_state(self):
        before=self.snapshot()
        for pins in [None,[''],['missing'],[1]]:
            with self.assertRaises((ValueError,FileNotFoundError)):self.api.save_folder_preferences({'pinned':pins,'sort':'count','stay':True})
        with self.assertRaises(ValueError):self.api.move_images([self.iid],'目标','yes')
        self.assertEqual(self.snapshot(),before)


    def test_two_level_validation_and_parent_creation(self):
        self.assertEqual(self.api.create_folder('变种', parent='殇'), '殇/变种')
        self.assertEqual(self.api.create_folder('殇/泳装'), '殇/泳装')
        self.assertTrue((self.root/'images/殇/变种').is_dir())
        self.assertEqual(self.store.folder_path(''), (self.root/'images').resolve())
        for name in ['a/b/c', 'a\\b', '/a', 'a/', 'a//b', 'a/.', 'a/..', '../a', 'a/ x', 'a/x ', 'a/x.',
                     'a/CON', 'a/NUL.txt', 'a/'+'x'*65, 'x'*65+'/a', 'a/a:b', 'a/a*', 'a/\x00', 'a/\x1f']:
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.store.folder_path(name)
        for name, parent in [('x', ''), ('a/b', '殇'), ('x', 'a/b'), ('x', 1), ('x', 'CON'), (' x', '殇')]:
            with self.subTest(name=name,parent=parent), self.assertRaises(ValueError):
                self.api.create_folder(name, parent)
        self.api.create_folder('a'*64+'/'+ 'b'*64)

    def test_move_to_full_length_child_keeps_view_and_png(self):
        self.api.set_gallery_folder('源')
        path = '父'*64 + '/' + '子'*64
        self.api.create_folder(path)
        moved = self.api.move_images([self.iid], path, True)
        self.assertEqual(moved[0]['folder'], path)
        self.assertEqual(self.store.get('gallery_folder', None), '源')
        image = Path(self.image()['path'])
        self.assertEqual(image.parent, self.root/'images'/path)
        self.assertTrue(image.is_file())
        self.assertFalse(image.with_suffix('.json').exists())

    def test_two_level_precise_counts_and_filter_and_image_folder(self):
        self.api.create_folder('殇/变种');self.api.create_folder('殇/泳装')
        root=self.add('', '#101010');parent=self.add('殇', '#202020');child=self.add('殇/变种', '#303030')
        for folder, iid in [('',root),('殇',parent),('殇/变种',child)]:
            self.assertEqual([row['id'] for row in self.api.images('',False,folder)], [iid])
            self.assertEqual(self.api.image(iid)['folder'],folder)
            self.assertEqual(self.api.images('',False,folder)[0]['folder'],folder)
        rows=self.api.folders();names=[row['name'] for row in rows];i=names.index('殇')
        self.assertEqual(names[i:i+3],['殇','殇/变种','殇/泳装'])
        self.assertEqual(next(r for r in rows if r['name']=='殇'),{'name':'殇','count':1,'empty':False})
        self.assertEqual(next(r for r in rows if r['name']=='殇/变种'),{'name':'殇/变种','count':1,'empty':False})
        (self.root/'images/殇/泳装/third').mkdir()
        self.assertNotIn('殇/泳装/third',[row['name'] for row in self.api.folders()])
        self.assertNotIn('殇/泳装',self.api.empty_folders())

    def test_subfolder_mode_default_persistence_sanitization_and_archive(self):
        def draft(*names):
            return dict(copy.deepcopy(DEFAULT),characters=[{'name':n,'positive':'','negative':''} for n in names])
        self.assertFalse(self.api.bootstrap()['archive_subfolder_mode'])
        value=draft('殇','变种','变种')
        # 2.0.66: multi-character prompts classify strictly by the first valid character.
        self.assertEqual(self.store.character_folder(value),'殇')
        self.assertEqual(self.store.character_folder(draft('角色 1','殇')),'殇')
        self.assertEqual(self.store.character_folder(draft('角色 1')),'')
        self.api.set_archive_subfolder_mode(True)
        self.assertTrue(Api(self.root).bootstrap()['archive_subfolder_mode'])
        for names, expected in [(('殇','变种'),'殇'),(('殇/变种',),'殇/变种'),(('殇 + 变种',),'殇/殇 + 变种'),(('殇+变种',),'殇/殇+变种'),(('殇/殇 + 变种',),'殇/殇 + 变种'),(('殇','任意命名角色'),'殇'),
                                (('殇','泳装','夜景'),'殇'),(('殇',),'殇'),(('CON','NUL'),'_CON'),
                                (('a'*80,'b'*80),'a'*64),(('','殇','殇','变种'),'殇'),(('a?','b*'),'a_')]:
            self.assertEqual(self.store.character_folder(draft(*names)),expected)
        iid=self.store.archive(fixture(color='#405060')[0],'层级',draft('殇/变种'))
        self.assertEqual(self.image(iid)['folder'],'殇/变种')
        self.assertTrue((self.root/'images/殇/变种').is_dir())
        multi=self.store.archive(fixture(color='#506070')[0],'双人',value)
        self.assertEqual(self.image(multi)['folder'],'殇')
        self.assertEqual(self.store.character_folder(value,False),'殇')
        for bad in [1,0,'yes',None]:
            with self.assertRaises(ValueError):self.api.set_archive_subfolder_mode(bad)
        self.api.set_archive_subfolder_mode(False)
        self.assertEqual(self.store.character_folder(draft('殇/变种')),'殇_变种')

    def test_tree_rename_syncs_all_descendants_and_inflight_targets(self):
        self.api.rename_folder('源','角色1');self.api.create_folder('角色1/变种');self.api.create_folder('角色1/泳装')
        child=self.add('角色1/变种','#404040')
        self.api.set_gallery_folder('角色1/变种');self.api.set_archive_folder('角色1/泳装')
        self.api.save_folder_preferences({'pinned':['角色1','角色1/变种'],'sort':'name','stay':True})
        self.store.put('gallery_folder_redirects_v1',{'更早':'角色1/变种'})
        self.store.put('removed_gallery_folders_v1',['殇','殇/变种','其他'])
        self.store.run('INSERT INTO workflows VALUES (?,?,?,?)',('child','故事',json.dumps({'folder':'角色1/变种'}),1))
        before=Path(self.image(child)['path']).read_bytes()
        result=self.api.rename_folder('角色1','殇')
        self.assertEqual(set(result['ids']),{self.iid,child})
        self.assertEqual(self.image()['folder'],'殇');self.assertEqual(self.image(child)['folder'],'殇/变种')
        self.assertEqual(Path(self.image(child)['path']).read_bytes(),before)
        self.assertEqual(self.store.get('gallery_folder',None),'殇/变种')
        self.assertEqual(self.store.get('archive_folder',None),'殇/泳装')
        self.assertEqual(self.api.folder_preferences()['pinned'],['殇','殇/变种'])
        self.assertEqual(json.loads(self.store.run('SELECT payload FROM workflows')[0]['payload'])['folder'],'殇/变种')
        for old in ['角色1/变种','更早']:
            self.assertEqual(archive_destination(self.store,old),'殇/变种')
        self.assertEqual(set(self.store.get('removed_gallery_folders_v1',[])),{'其他','角色1','角色1/变种','角色1/泳装'})
        self.assertTrue((self.root/'images/殇/泳装').is_dir())
        self.assertFalse((self.root/'images/角色1').exists())

    def test_child_reparent_promote_case_rename_and_merge(self):
        self.api.create_folder('殇');self.api.rename_folder('源','殇/变种')
        self.assertEqual(self.image()['folder'],'殇/变种')
        self.api.rename_folder('殇/变种','殇/泳装')
        self.assertEqual(self.image()['folder'],'殇/泳装')
        self.api.rename_folder('殇/泳装','平铺')
        self.assertEqual(self.image()['folder'],'平铺')
        self.api.rename_folder('平铺','殇/Case');self.api.rename_folder('殇/Case','殇/case')
        self.assertIn('case',[p.name for p in (self.root/'images/殇').iterdir()])
        self.api.create_folder('目标/子级');self.api.merge_folders('殇/case','目标/子级')
        self.assertEqual(self.image()['folder'],'目标/子级')
        self.assertTrue((self.root/'images/殇').is_dir())
        self.api.delete_folder('目标/子级');self.assertEqual(self.image()['folder'],'')
        self.assertTrue((self.root/'images/目标').is_dir())

    def test_tree_rename_database_and_disk_failure_restore_exact_state(self):
        self.api.create_folder('源/变种');self.add('源/变种','#515151');self.references()
        self.api.set_archive_folder('源/变种')
        before=self.snapshot();rename=Path.rename
        def fail(source,target):
            if source.name.startswith('_rename_') and Path(target).name=='殇':raise PermissionError('tree second step')
            return rename(source,target)
        with patch.object(Path,'rename',fail),self.assertRaises(PermissionError):self.api.rename_folder('源','殇')
        self.assertEqual(self.snapshot(),before)
        self.deny_state();before=self.snapshot()
        with self.assertRaises(sqlite3.IntegrityError):self.api.rename_folder('源','殇')
        self.assertEqual(self.snapshot(),before)

    def test_tree_unknown_missing_nested_and_links_refuse_without_changes(self):
        self.api.create_folder('源/变种');child=self.add('源/变种','#626262')
        directory=self.root/'images/源/变种'
        for name,is_dir in [('unknown.txt',False),('third',True)]:
            path=directory/name
            path.mkdir() if is_dir else path.write_text('keep',encoding='utf-8')
            before=self.snapshot()
            with self.assertRaises(ValueError):self.api.rename_folder('源','殇')
            self.assertEqual(self.snapshot(),before)
            path.rmdir() if is_dir else path.unlink()
        png=Path(self.image(child)['path']);saved=png.read_bytes();png.unlink()
        before=self.snapshot()
        with self.assertRaises(FileNotFoundError):self.api.rename_folder('源','殇')
        self.assertEqual(self.snapshot(),before);png.write_bytes(saved)
        from gallery_folders import is_link
        with patch('gallery_folders.is_link',side_effect=lambda p:p==directory or is_link(p)):
            before=self.snapshot()
            with self.assertRaises(ValueError):self.api.rename_folder('源','殇')
            self.assertEqual(self.snapshot(),before)

    def test_parent_with_children_cannot_merge_delete_cleanup_or_nest(self):
        self.api.create_folder('源/空');before=self.snapshot()
        for operation in [lambda:self.api.merge_folders('源','目标'),lambda:self.api.delete_folder('源'),
                          lambda:self.api.rename_folder('源','目标/源')]:
            with self.assertRaisesRegex(ValueError,'子级文件夹'):operation()
            self.assertEqual(self.snapshot(),before)
        with self.assertRaises(ValueError):self.api.cleanup_empty_folders(['源'])
        self.api.cleanup_empty_folders(['源/空'])
        self.assertTrue((self.root/'images/源').is_dir())
        self.api.create_folder('源/空');self.api.delete_folder('源/空')
        self.assertTrue((self.root/'images/源').is_dir())

    def test_create_parent_failure_rolls_back_and_clears_both_markers(self):
        self.store.put('removed_gallery_folders_v1',['殇','殇/变种','其他'])
        self.store.put('gallery_folder_redirects_v1',{'殇':'其他','殇/变种':'其他'})
        self.store.run("CREATE TRIGGER deny_create BEFORE INSERT ON state WHEN NEW.key='removed_gallery_folders_v1' BEGIN SELECT RAISE(ABORT,'create rollback'); END")
        before=self.snapshot()
        with self.assertRaises(sqlite3.IntegrityError):self.api.create_folder('殇/变种')
        self.assertEqual(self.snapshot(),before)
        self.store.run('DROP TRIGGER deny_create');self.api.create_folder('殇/变种')
        self.assertEqual(self.store.get('removed_gallery_folders_v1',[]),['其他'])
        self.assertEqual(self.store.get('gallery_folder_redirects_v1',{}),{})

    def test_each_path_level_reparse_and_symlink_checks(self):
        import stat
        from types import SimpleNamespace
        self.api.create_folder('殇/变种')
        root=self.root/'images';lstat=Path.lstat;symlink=Path.is_symlink
        for level in [root,root/'殇',root/'殇/变种']:
            def reparse(path,*args,**kwargs):
                result=lstat(path,*args,**kwargs)
                return SimpleNamespace(st_mode=result.st_mode,st_file_attributes=result.st_file_attributes|stat.FILE_ATTRIBUTE_REPARSE_POINT) if path==level else result
            with patch.object(Path,'lstat',reparse):
                with self.assertRaisesRegex(ValueError,'重解析点'):self.store.folder_path('殇/变种')
            with patch.object(Path,'is_symlink',lambda path:path==level or symlink(path)):
                with self.assertRaisesRegex(ValueError,'符号链接'):self.store.folder_path('殇/变种')
        self.api.create_folder('殇/有效')
        with patch.object(Path,'is_symlink',lambda path:path==root/'殇/变种' or symlink(path)):
            self.assertNotIn('殇/变种',[r['name'] for r in self.api.folders()])
            self.assertIn('殇/有效',[r['name'] for r in self.api.folders()])

    def test_two_level_merge_numbering_and_rollback(self):
        self.api.create_folder('殇/变种');self.api.create_folder('殇/泳装')
        self.api.rename_folder('源','殇/源')
        self.api.rename_image(self.iid,'同名');other=self.add('殇/变种','#737373');self.api.rename_image(other,'同名')
        self.api.merge_folders('殇/源','殇/变种')
        self.assertEqual(Path(self.image()['path']).name,'同名（2）.png')
        self.deny_state();before=self.snapshot()
        with self.assertRaises(sqlite3.IntegrityError):self.api.merge_folders('殇/变种','殇/泳装')
        self.assertEqual(self.snapshot(),before)


    def test_tree_rename_followed_by_child_rename_and_merge_keeps_pending_mapping(self):
        self.api.create_folder('源/变种');self.add('源/变种','#818181')
        self.api.rename_folder('源','殇');self.api.rename_folder('殇/变种','殇/泳装')
        self.assertEqual(archive_destination(self.store,'源/变种'),'殇/泳装')
        self.api.merge_folders('殇/泳装','目标')
        self.assertEqual(archive_destination(self.store,'源/变种'),'目标')
        self.assertEqual(archive_destination(self.store,'殇/变种'),'目标')
        self.api.rename_folder('目标','最终')
        self.assertEqual(archive_destination(self.store,'源/变种'),'最终')

    def test_renaming_parent_preserves_previously_removed_child(self):
        self.api.create_folder('源/已删');self.api.delete_folder('源/已删')
        self.api.rename_folder('源','殇')
        self.assertIn('殇/已删',self.store.get('removed_gallery_folders_v1',[]))
        self.assertEqual(archive_destination(self.store,'源/已删'),'')
        self.assertEqual(archive_destination(self.store,'殇/已删'),'')
        self.api.create_folder('已删',parent='殇')
        self.assertEqual(archive_destination(self.store,'殇/已删'),'殇/已删')

    def test_missing_child_directory_refuses_tree_rename(self):
        self.api.create_folder('源/变种');child=self.add('源/变种','#919191')
        path=Path(self.image(child)['path']);path.unlink();path.parent.rmdir()
        before=self.snapshot()
        with self.assertRaises(FileNotFoundError):self.api.rename_folder('源','殇')
        self.assertEqual(self.snapshot(),before)

    def test_create_second_directory_failure_restores_parent(self):
        before=self.snapshot();mkdir=Path.mkdir
        def fail(path,*args,**kwargs):
            if path.name=='变种':raise PermissionError('child mkdir failure')
            return mkdir(path,*args,**kwargs)
        with patch.object(Path,'mkdir',fail),self.assertRaises(PermissionError):self.api.create_folder('殇/变种')
        self.assertEqual(self.snapshot(),before)

    def test_resolved_path_outside_root_is_rejected(self):
        resolve=Path.resolve;child=self.root/'images/源/变种'
        with patch.object(Path,'resolve',lambda p,*args,**kwargs:self.root.parent/'outside' if p==child else resolve(p,*args,**kwargs)):
            with self.assertRaisesRegex(ValueError,'图库内'):self.store.folder_path('源/变种')

    def test_two_level_explicit_archive_overrides_automatic_mode_and_move_keeps_only_png(self):
        self.api.set_archive_subfolder_mode(True);self.api.create_folder('殇/变种')
        iid=self.store.archive(fixture(color='#929292')[0],'手动',dict(copy.deepcopy(DEFAULT),characters=[{'name':'其他','positive':'','negative':''}]),folder='殇/变种')
        self.assertEqual(self.image(iid)['folder'],'殇/变种')
        before=Path(self.image(iid)['path']).read_bytes()
        self.api.move_images([iid],'目标',True)
        self.assertEqual(Path(self.image(iid)['path']).read_bytes(),before)
        self.assertFalse(Path(self.image(iid)['path']).with_suffix('.json').exists())


    def test_parent_prefix_rename_maps_disk_db_references_and_retired_children(self):
        self.api.rename_folder('源','角色1')
        for leaf in ['角色1 + 变种','角色1+泳装','草稿']:self.api.create_folder('角色1/'+leaf)
        child=self.add('角色1/角色1 + 变种','#a1b2c3')
        self.api.set_archive_folder('角色1/角色1+泳装');self.api.set_gallery_folder('角色1/角色1 + 变种')
        self.api.save_folder_preferences({'pinned':['角色1/角色1 + 变种','角色1/草稿'],'sort':'name','stay':True})
        self.store.put('gallery_folder_redirects_v1',{'前身':'角色1/角色1 + 变种'})
        self.store.put('removed_gallery_folders_v1',['角色1/角色1 + 已删'])
        self.store.run('INSERT INTO workflows VALUES (?,?,?,?)',('prefix','故事',json.dumps({'folder':'角色1/角色1 + 变种'}),1))
        before=Path(self.image(child)['path']).read_bytes();result=self.api.rename_folder('角色1','殇')
        self.assertEqual(result['renames'],{'角色1':'殇','角色1/角色1 + 变种':'殇/殇 + 变种','角色1/角色1+泳装':'殇/殇+泳装','角色1/草稿':'殇/草稿'})
        self.assertEqual(self.image(child)['folder'],'殇/殇 + 变种');self.assertEqual(Path(self.image(child)['path']).read_bytes(),before)
        self.assertEqual(self.store.get('archive_folder',None),'殇/殇+泳装')
        self.assertEqual(self.store.get('gallery_folder',None),'殇/殇 + 变种')
        self.assertEqual(self.api.folder_preferences()['pinned'],['殇/殇 + 变种','殇/草稿'])
        self.assertEqual(json.loads(self.store.run('SELECT payload FROM workflows')[0]['payload'])['folder'],'殇/殇 + 变种')
        self.assertIn('殇/殇 + 已删',self.store.get('removed_gallery_folders_v1',[]))
        for old in ['前身','角色1/角色1 + 变种']:self.assertEqual(archive_destination(self.store,old),'殇/殇 + 变种')
        self.assertEqual(archive_destination(self.store,'角色1/角色1 + 后来'),'殇/殇 + 后来')
        self.api.rename_folder('殇','新殇')
        self.assertEqual(archive_destination(self.store,'角色1/角色1 + 变种'),'新殇/新殇 + 变种')
        self.assertEqual(archive_destination(self.store,'新殇/新殇 + 已删'),'')

    def test_parent_prefix_spaces_case_and_nonprefix_preserved(self):
        for old,leaf,new in [('角色 1','角色 1 + 变种','殇'),('Hero','hero+variant','CHAR')]:
            self.api.create_folder(old+'/'+leaf);self.api.create_folder(old+'/草稿')
            result=self.api.rename_folder(old,new)
            self.assertTrue((self.root/'images'/new/(new+leaf[len(old):])).is_dir())
            self.assertEqual(result['renames'][old+'/草稿'],new+'/草稿')

    def test_parent_prefix_collision_and_length_refuse_without_changes(self):
        self.api.create_folder('源/源 + 变种');self.api.create_folder('源/殇 + 变种')
        before=self.snapshot()
        with self.assertRaises(FileExistsError):self.api.rename_folder('源','殇')
        self.assertEqual(self.snapshot(),before)
        with self.assertRaises(ValueError):self.api.rename_folder('源','长'*64)
        self.assertEqual(self.snapshot(),before)

    def test_parent_prefix_child_io_and_db_failures_roll_back(self):
        self.api.create_folder('源/源 + 变种');self.add('源/源 + 变种','#a2b3c4');self.references()
        before=self.snapshot();rename=Path.rename
        def fail(source,target):
            if source.name.startswith('_rename_') and Path(target).name=='殇 + 变种':raise PermissionError('child rename failure')
            return rename(source,target)
        with patch.object(Path,'rename',fail),self.assertRaises(PermissionError):self.api.rename_folder('源','殇')
        self.assertEqual(self.snapshot(),before)
        self.deny_state();before=self.snapshot()
        with self.assertRaises(sqlite3.IntegrityError):self.api.rename_folder('源','殇')
        self.assertEqual(self.snapshot(),before)


if __name__ == '__main__':
    unittest.main()

class AutoCleanupTests(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryLibrary()
        self.addCleanup(self.tmp.cleanup)
        self.api = Api(self.tmp.name)
        self.store = self.api._store
        self.api.create_folder('角色/泳装')
        self.iid = self.store.archive(fixture()[0], '最后一张', copy.deepcopy(DEFAULT), folder='角色/泳装')

    def test_default_false_and_explicit_false_keep_legacy_contract(self):
        self.assertIsNone(self.api.bootstrap()['auto_cleanup_empty_folders'])
        self.assertEqual(self.api.delete_images([self.iid], False), 1)
        self.assertTrue(self.store.folder_path('角色/泳装').exists())

    def test_delete_cleans_child_parent_and_all_references(self):
        self.api.create_folder('保留')
        self.api.save_folder_order(['角色', '保留', '角色/泳装'])
        self.store.put('gallery_folder','角色/泳装')
        self.store.put('archive_folder','角色')
        self.store.put('gallery_pinned_folders_v1',['角色','角色/泳装'])
        self.store.run('INSERT INTO workflows(id,name,payload,updated) VALUES (?,?,?,?)', ('wf','fixture',json.dumps({'folder':'角色/泳装'}),0))
        self.assertEqual(self.api.delete_images([self.iid], True), 1)
        self.assertFalse((self.store.root/'images/角色').exists())
        self.assertEqual(self.store.get('gallery_folder',None),'')
        self.assertEqual(self.store.get('archive_folder',None),'')
        self.assertEqual(self.store.get('gallery_pinned_folders_v1',None),[])
        self.assertEqual(self.store.get('gallery_folder_order_v1', None), ['保留'])
        self.assertEqual(json.loads(self.store.run('SELECT payload FROM workflows')[0]['payload'])['folder'],'')
        self.assertEqual(set(self.store.get('removed_gallery_folders_v1',[])),{'角色','角色/泳装'})
        self.assertEqual(self.store.get('gallery_folder_redirects_v1',{}),{'角色':'','角色/泳装':''})

    def test_move_last_image_cleans_source_preserves_list(self):
        self.api.create_folder('目标')
        result=self.api.move_images([self.iid],'目标',True,True)
        self.assertIsInstance(result,list)
        self.assertEqual(result[0]['folder'],'目标')
        self.assertFalse((self.store.root/'images/角色').exists())

    def test_single_level_and_persisted_setting(self):
        self.api.create_folder('单层')
        self.api.move_images([self.iid],'单层')
        self.assertTrue(self.api.set_auto_cleanup_empty_folders(True))
        self.api.delete_image(self.iid)
        self.assertFalse((self.store.root/'images/单层').exists())
        self.assertTrue(self.api.bootstrap()['auto_cleanup_empty_folders'])
        for value in (0,1,'true',None):
            with self.assertRaises(ValueError):self.api.set_auto_cleanup_empty_folders(value)

    def test_sibling_keeps_parent(self):
        self.api.create_folder('角色/兄弟')
        self.api.delete_image(self.iid,True)
        self.assertTrue(self.store.folder_path('角色/兄弟').is_dir())
        self.assertFalse((self.store.root/'images/角色/泳装').exists())

    def test_parent_direct_image_keeps_parent(self):
        other=self.store.archive(fixture(color='#abcdef')[0],'保留',copy.deepcopy(DEFAULT),folder='角色')
        self.api.delete_image(self.iid,True)
        self.assertTrue(Path(self.api.image(other)['path']).exists())
        self.assertTrue(self.store.folder_path('角色').exists())

    def test_unknown_file_prevents_cleanup(self):
        unknown=self.store.folder_path('角色/泳装')/'unknown.txt';unknown.write_bytes(b'preserve')
        self.api.delete_image(self.iid,True)
        self.assertEqual(unknown.read_bytes(),b'preserve')

    def test_reparse_point_rejected_before_deletion(self):
        import gallery_folders
        original=gallery_folders.is_link
        with patch.object(gallery_folders,'is_link',side_effect=lambda path: path.name=='角色' or original(path)):
            with self.assertRaisesRegex(ValueError,'重解析'):self.api.delete_image(self.iid,True)
        self.assertTrue(Path(self.api.image(self.iid)['path']).is_file())

    def test_rmdir_failure_restores_deleted_child_and_image_bytes(self):
        legacy_sidecar(self.api,self.iid)
        paths=self.store.image_paths(self.store.run('SELECT * FROM images')[0]);before={p:p.read_bytes() for p in paths.values()}
        original=Path.rmdir
        def fail(path):
            if path.name=='角色':raise PermissionError('fixture rmdir failure')
            return original(path)
        with patch.object(Path,'rmdir',fail):
            with self.assertRaisesRegex(PermissionError,'fixture'):self.api.delete_image(self.iid,True)
        for path,data in before.items():self.assertEqual(path.read_bytes(),data)
        self.assertEqual(len(self.store.run('SELECT * FROM images')),1)
        self.assertEqual(self.store.get('removed_gallery_folders_v1',[]),[])

    def test_move_cleanup_failure_rolls_back_paths_and_db(self):
        before=self.api.image(self.iid)
        original=Path.rmdir
        def fail(path):
            if path.name=='角色':raise PermissionError('fixture parent')
            return original(path)
        with patch.object(Path,'rmdir',fail):
            with self.assertRaises(PermissionError):self.api.move_images([self.iid],'',False,True)
        self.assertEqual(self.api.image(self.iid)['path'],before['path'])
        self.assertTrue(Path(before['path']).exists())

    def test_db_sync_failure_rolls_back_cleanup(self):
        self.store.run("CREATE TRIGGER deny_state BEFORE INSERT ON state BEGIN SELECT RAISE(ABORT,'fixture state'); END")
        with self.assertRaisesRegex(Exception,'fixture state'):self.api.delete_image(self.iid,True)
        self.assertTrue(Path(self.api.image(self.iid)['path']).exists())

    def test_db_descendant_record_prevents_parent_cleanup(self):
        from contextlib import closing
        import sqlite3
        from gallery_folders import cleanup_empty_after_change
        self.api.delete_image(self.iid,False)
        self.store.folder_path('角色/泳装').rmdir()
        self.store.run("INSERT INTO images(id,filename) VALUES ('missing','角色/隐藏/missing.png')")
        with closing(sqlite3.connect(self.store.db)) as conn, conn:
            self.assertEqual(cleanup_empty_after_change(self.store,conn,['角色']),[])
            for name in ('../outside','角色/泳装/third'):
                with self.assertRaises(ValueError):cleanup_empty_after_change(self.store,conn,[name])
        self.assertTrue(self.store.folder_path('角色').exists())


class FirstCharacterReclassifyTests(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryLibrary()
        self.addCleanup(self.tmp.cleanup)
        self.api = Api(self.tmp.name)
        self.store = self.api._store
        self.dual = dict(copy.deepcopy(DEFAULT), characters=[{'name': '殇', 'positive': 'a', 'negative': ''},
                                                             {'name': '另一角色', 'positive': 'b', 'negative': ''}])
        self.unnamed = dict(copy.deepcopy(DEFAULT), characters=[{'name': '角色 1', 'positive': 'c', 'negative': ''}])
        self.api.create_folder('殇 + 另一角色')
        self.api.create_folder('另一角色')
        self.api.create_folder('手动主题')
        self.img1 = self.store.archive(fixture(color='#112233')[0], '图1', self.dual, folder='殇 + 另一角色')
        self.img2 = self.store.archive(fixture(color='#223344')[0], '图2', self.dual, folder='另一角色')
        self.img3 = self.store.archive(fixture(color='#334455')[0], '图3', self.dual, folder='')
        self.keep = self.store.archive(fixture(color='#445566')[0], '保留无名', self.unnamed, folder='手动主题')

    def test_preview_and_reclassify_merges_to_first_character_and_cleans_empty(self):
        preview = self.api.preview_reclassify_by_first_character()
        self.assertEqual(preview['move_count'], 3)
        self.assertEqual(preview['skipped'], 1)
        self.assertEqual(preview['targets'], [{'folder': '殇', 'count': 3}])
        result = self.api.reclassify_by_first_character(True)
        self.assertEqual(result['moved'], 3)
        self.assertCountEqual(result['ids'], [self.img1, self.img2, self.img3])
        self.assertEqual(result['skipped'], 1)
        self.assertEqual(set(result['cleaned_folders']), {'殇 + 另一角色', '另一角色'})
        for iid in (self.img1, self.img2, self.img3):
            self.assertEqual(self.api.image(iid)['folder'], '殇')
            self.assertTrue(Path(self.api.image(iid)['path']).is_file())
        self.assertEqual(self.api.image(self.keep)['folder'], '手动主题')
        self.assertFalse((self.store.root / 'images/殇 + 另一角色').exists())
        self.assertFalse((self.store.root / 'images/另一角色').exists())
        self.assertEqual(self.api.preview_reclassify_by_first_character()['move_count'], 0)

    def test_reclassify_rollback_on_failure(self):
        before = {iid: self.api.image(iid)['path'] for iid in (self.img1, self.img2, self.img3)}
        with patch.object(Path, 'rename', side_effect=PermissionError('fixture move failure')):
            with self.assertRaises(PermissionError):
                self.api.reclassify_by_first_character(True)
        for iid, path in before.items():
            self.assertEqual(self.api.image(iid)['path'], path)
            self.assertTrue(Path(path).is_file())
        self.assertFalse((self.store.root / 'images/殇').exists())

    def test_reclassify_reads_folder_mode_and_conflicts_once_for_all_targets(self):
        draft = dict(DEFAULT, characters=[{'name': '新的分类', 'positive': 'coat', 'negative': ''}])
        extra = self.store.archive(fixture(color='#edef31')[0], 'other', draft, folder='')
        with patch.object(self.store, 'run', wraps=self.store.run) as sql:
            result = self.api.reclassify_by_first_character(False)
        self.assertIn(extra, result['ids'])
        self.assertEqual(sum('FROM images' in call.args[0] for call in sql.call_args_list), 1)
        self.assertEqual(sum(call.args[1:] == (('archive_subfolder_mode',),) for call in sql.call_args_list), 1)


class BatchRenameFolderCharacterTests(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryLibrary()
        self.addCleanup(self.tmp.cleanup)
        self.api = Api(self.tmp.name)
        self.store = self.api._store
        self.api.create_folder('殇/变种')
        draft1 = dict(copy.deepcopy(DEFAULT), positive='moon', characters=[{'name': '角色 1', 'positive': 'coat', 'negative': '', 'centers': [{'x': .5, 'y': .5}]}])
        draft2 = dict(copy.deepcopy(DEFAULT), positive='sun', characters=[])
        self.iid1 = self.store.archive(fixture(color='#102030')[0], '其一', draft1, folder='殇')
        self.iid2 = self.store.archive(fixture(color='#203040')[0], '其二', draft2, folder='殇/变种')

    def test_batch_rename_folder_character_updates_png_and_db_preserving_prompts(self):
        legacy_sidecar(self.api, self.iid1)
        res = self.api.batch_rename_folder_character('殇')
        self.assertEqual(res['role'], '殇')
        self.assertEqual(res['updated'], 2)
        self.assertEqual(set(res['ids']), {self.iid1, self.iid2})
        im1, im2 = self.api.image(self.iid1), self.api.image(self.iid2)
        self.assertEqual(im1['snapshot']['characters'][0]['name'], '殇')
        self.assertEqual(im1['snapshot']['characters'][0]['positive'], 'coat')
        self.assertEqual(im1['snapshot']['positive'], 'moon')
        self.assertEqual(im2['snapshot']['characters'][0]['name'], '殇')
        self.assertEqual(im2['snapshot']['positive'], 'sun')
        target = Api(Path(self.tmp.name) / 'second')
        reloaded = target.import_bytes('copy.png', __import__('base64').b64encode(Path(im1['path']).read_bytes()).decode())
        reloaded_img = target.image(reloaded)
        self.assertEqual(reloaded_img['snapshot']['characters'][0]['name'], '殇')
        self.assertEqual(reloaded_img['snapshot']['positive'], 'moon')
        self.assertEqual(reloaded_img['snapshot']['characters'][0]['positive'], 'coat')
        for row in (im1, im2, reloaded_img):
            self.assertFalse(Path(row['path']).with_suffix('.json').exists())

    def test_batch_rename_folder_character_validation_and_rollback(self):
        for bad in ('', '   ', 'a\nb', 'x' * 121):
            with self.assertRaises(ValueError):
                self.api.batch_rename_folder_character('殇', bad)
        with self.assertRaises(ValueError):
            self.api.batch_rename_folder_character('', '殇')
        before_png = Path(self.api.image(self.iid1)['path']).read_bytes()
        with patch.object(Path, 'write_bytes', side_effect=PermissionError('fixture write denied')):
            with self.assertRaises(PermissionError):
                self.api.batch_rename_folder_character('殇', '新名')
        self.assertEqual(self.api.image(self.iid1)['snapshot']['characters'][0]['name'], '角色 1')
        self.assertEqual(Path(self.api.image(self.iid1)['path']).read_bytes(), before_png)

import copy
import json
from pathlib import Path
from test_storage_support import TemporaryLibrary
import time
import unittest
from unittest.mock import patch

from app import Api, DEFAULT
from test_app import fixture, legacy_sidecar


def legacy_trash(api, iid, tid='0123456789abcdef01234567'):
    legacy_sidecar(api, iid)
    row = api._store.run('SELECT * FROM images WHERE id=?', (iid,))[0]
    directory = api._store.root / 'trash' / tid
    directory.mkdir()
    files = []
    for name, path in api._store.image_paths(row).items():
        if path.exists():
            path.rename(directory / name)
            files.append(name)
    api._store.run('INSERT INTO deleted_images VALUES (?,?,?)',
                   (tid, json.dumps({'row':row,'files':files}), time.time()))
    api._store.run('DELETE FROM images WHERE id=?', (iid,))
    return tid


class DeleteTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryLibrary()
        self.root = Path(self.temp.name)
        self.api = Api(self.root)
        self.api.create_folder('角色甲')
        self.draft = dict(copy.deepcopy(DEFAULT), positive='permanent-delete-unique-snapshot-marker', seed=42)
        self.iid = self.api._store.archive(fixture()[0], '测试图片', self.draft, folder='角色甲')
        self.paths = self.api._store.image_paths(self.api._store.run('SELECT * FROM images WHERE id=?', (self.iid,))[0])
        self.assertFalse(self.paths.pop('parameters.json').exists())
        self.bytes = {name:path.read_bytes() for name,path in self.paths.items()}

    def tearDown(self):
        self.temp.cleanup()

    def test_permanent_delete_removes_all_files_and_record_without_trash(self):
        sidecar = legacy_sidecar(self.api, self.iid)
        self.api.delete_image(self.iid)
        self.assertEqual(self.api.images('',False), [])
        self.assertTrue(all(not path.exists() for path in self.paths.values()))
        self.assertFalse(sidecar.exists())
        self.assertEqual(self.api.deleted_images(), [])
        self.assertEqual(list((self.root/'trash').iterdir()), [])
        self.assertEqual(self.api._store.run('SELECT * FROM images'), [])
        self.assertTrue((self.root/'images/角色甲').is_dir())

    def test_image_snapshot_removed_from_sqlite_pages(self):
        self.api.delete_image(self.iid)
        self.assertNotIn(self.draft['positive'].encode(), self.api._store.db.read_bytes())

    def test_lineage_versions_survive_failed_delete_and_refresh_missing_parent(self):
        store = self.api._store
        child = store.archive(fixture(color='#976342')[0], 'child', self.draft, folder='', parent_id=self.iid)
        first = self.api.gallery_snapshot('', False, lineage=self.iid)
        version = first['lineages']['version']
        self.assertEqual(first['lineages']['families'][0]['count'], 2)
        store.run("CREATE TRIGGER bad_delete AFTER DELETE ON images BEGIN SELECT RAISE(ABORT,'rollback lineage'); END")
        with self.assertRaisesRegex(Exception, 'rollback lineage'):
            self.api.delete_images([self.iid], True)
        self.assertEqual(store.gallery_version(), first['version'])
        self.assertIsNone(self.api.image_lineages(version))
        store.run('DROP TRIGGER bad_delete')
        with patch.object(Path, 'read_bytes', side_effect=AssertionError('metadata only')):
            self.api.delete_images([self.iid], True)
            current = self.api.gallery_snapshot('', False, lineage=self.iid, lineage_version=version)
        self.assertGreater(current['lineages']['version'], version)
        self.assertEqual(current['lineages']['families'][0]['count'], 1)
        self.assertFalse(current['lineages']['families'][0]['present'])
        self.assertEqual([row['id'] for row in current['images']], [child])
        self.assertFalse(current['images'][0]['lineage']['parent_present'])
        self.assertEqual(current['images'][0]['lineage']['generation'], 1)
        self.assertEqual(self.api.images('', False, lineage='@roots'), [])
        relabeled = self.api.save_image_lineage_settings([child], None, '分支')
        self.assertGreater(relabeled['version'], current['lineages']['version'])
        self.assertEqual(self.api.images('', False, lineage='@roots')[0]['lineage']['display_name'], '分支')

    def test_delete_only_stages_for_rollback_and_never_moves_to_trash(self):
        rename = Path.rename
        def check(source, dest):
            self.assertEqual(dest.parent.parent, self.root)
            self.assertTrue(dest.parent.name.startswith('.delete-'))
            return rename(source, dest)
        with patch.object(Path, 'rename', check):
            self.api.delete_image(self.iid)
        self.assertFalse(list(self.root.glob('.delete-*')))
        self.assertEqual(self.api.deleted_images(), [])

    def test_other_image_and_draft_unchanged(self):
        other=self.api._store.archive(fixture(color='#123456')[0],'保留',self.draft,folder='')
        path=Path(self.api.image(other)['path'])
        original=path.read_bytes()
        self.api.save_draft(self.draft)
        self.api.delete_image(self.iid)
        self.assertEqual(path.read_bytes(),original)
        self.assertEqual(self.api.bootstrap()['draft'],self.draft)

    def test_missing_original_and_sidecar_are_cleaned(self):
        self.paths['image.png'].unlink()
        self.api.delete_image(self.iid)
        self.assertFalse(self.paths['thumbnail.jpg'].exists())
        self.assertEqual(self.api.deleted_images(),[])

    def test_second_delete_reports_missing_record(self):
        self.api.delete_image(self.iid)
        with self.assertRaisesRegex(ValueError,'不存在'): self.api.delete_image(self.iid)

    def test_outside_path_not_removed(self):
        outside=self.root/'outside.png'
        outside.write_bytes(b'unchanged')
        self.api._store.run('UPDATE images SET filename=? WHERE id=?',('../outside.png',self.iid))
        with self.assertRaisesRegex(ValueError,'图库内'): self.api.delete_image(self.iid)
        self.assertEqual(outside.read_bytes(),b'unchanged')

    def test_database_failure_does_not_remove_files(self):
        self.api._store.run("CREATE TRIGGER deny_delete BEFORE DELETE ON images BEGIN SELECT RAISE(ABORT,'fixture denied'); END")
        with self.assertRaisesRegex(Exception,'fixture denied'): self.api.delete_image(self.iid)
        for name,path in self.paths.items(): self.assertEqual(path.read_bytes(),self.bytes[name])

    def test_io_failure_is_reported_and_retry_finishes_without_backup(self):
        sidecar = legacy_sidecar(self.api, self.iid)
        before = sidecar.read_bytes()
        unlink=Path.unlink
        def failing(path,*args,**kwargs):
            if path.suffix=='.json': raise PermissionError('fixture denied')
            return unlink(path,*args,**kwargs)
        with patch.object(Path,'unlink',failing):
            with self.assertRaisesRegex(PermissionError,'fixture denied'): self.api.delete_image(self.iid)
        self.assertEqual(len(self.api._store.run('SELECT * FROM images')),1)
        self.assertEqual(self.paths['image.png'].read_bytes(), self.bytes['image.png'])
        self.assertEqual(sidecar.read_bytes(), before)
        self.assertEqual(self.api.deleted_images(),[])
        self.api.delete_image(self.iid)
        self.assertTrue(all(not p.exists() for p in self.paths.values()))
        self.assertFalse(sidecar.exists())

    def test_legacy_trash_restores_png_thumbnail_and_embedded_snapshot_only(self):
        tid = legacy_trash(self.api, self.iid)
        directory = self.root / 'trash' / tid
        self.assertTrue((directory / 'parameters.json').is_file())
        self.assertEqual(self.api.restore_image(tid), self.iid)
        self.assertFalse(directory.exists())
        self.assertFalse(self.api.deleted_images())
        self.assertFalse(self.paths['image.png'].with_suffix('.json').exists())
        self.assertEqual(self.paths['thumbnail.jpg'].read_bytes(), self.bytes['thumbnail.jpg'])
        restored = Api(self.root / 'second')
        iid = restored._store.archive(self.paths['image.png'].read_bytes(), 'unused')
        self.assertEqual(restored.image(iid)['snapshot'], self.draft)

    def test_legacy_trash_can_be_permanently_deleted(self):
        tid=legacy_trash(self.api,self.iid)
        self.api.purge_deleted_image(tid)
        self.assertFalse((self.root/'trash'/tid).exists())
        self.assertEqual(self.api.deleted_images(),[])
        with self.assertRaisesRegex(ValueError,'不存在'): self.api.restore_image(tid)

    def test_empty_trash_removes_all_old_records_but_keeps_active_image(self):
        tid=legacy_trash(self.api,self.iid)
        other=self.api._store.archive(fixture(color='#abcdef')[0],'保留',self.draft,folder='')
        before=self.api.image(other)
        self.assertEqual(self.api.empty_trash(),1)
        self.assertEqual(self.api.image(other),before)
        self.assertFalse((self.root/'trash'/tid).exists())
        self.assertEqual(self.api.empty_trash(),0)

    def test_purge_missing_files_and_directory(self):
        tid=legacy_trash(self.api,self.iid)
        directory=self.root/'trash'/tid
        for path in directory.iterdir(): path.unlink()
        directory.rmdir()
        self.api.purge_deleted_image(tid)
        self.assertEqual(self.api.deleted_images(),[])

    def test_purge_invalid_path_is_rejected(self):
        tid=legacy_trash(self.api,self.iid)
        self.api._store.run('UPDATE deleted_images SET id=? WHERE id=?',('../outside',tid))
        outside=self.root/'outside'
        outside.mkdir()
        (outside/'image.png').write_bytes(b'unchanged')
        with self.assertRaisesRegex(ValueError,'回收站内'): self.api.purge_deleted_image('../outside')
        self.assertEqual((outside/'image.png').read_bytes(),b'unchanged')

    def test_purge_io_failure_retains_record_for_retry(self):
        tid=legacy_trash(self.api,self.iid)
        unlink=Path.unlink
        def failing(path,*args,**kwargs):
            if path.name=='parameters.json': raise PermissionError('fixture denied')
            return unlink(path,*args,**kwargs)
        with patch.object(Path,'unlink',failing):
            with self.assertRaisesRegex(PermissionError,'fixture denied'): self.api.purge_deleted_image(tid)
        self.assertEqual(len(self.api.deleted_images()),1)
        self.api.purge_deleted_image(tid)
        self.assertEqual(self.api.deleted_images(),[])

    def test_purge_does_not_remove_reimported_active_copy(self):
        tid=legacy_trash(self.api,self.iid)
        active=self.api._store.archive(fixture()[0],'重新导入',self.draft,folder='')
        before=self.api.image(active)
        self.api.purge_deleted_image(tid)
        self.assertEqual(self.api.image(active),before)


    def test_cleanup_enabled_never_reads_image_bytes_in_fast_or_cleanup_paths(self):
        import os
        for folder, sibling in [('', False), ('角色甲', True), ('角色甲', False)]:
            with self.subTest(folder=folder, sibling=sibling), TemporaryLibrary() as root:
                api = Api(root)
                if folder:
                    api.create_folder(folder)
                iid = api._store.archive(fixture()[0], 'large fixture', self.draft, folder=folder)
                row = api._store.run('SELECT * FROM images')[0]
                image = api._store.image_paths(row)['image.png']
                with image.open('ab') as stream:
                    stream.write(b'\0' * (4 * 1024 * 1024))
                if sibling:
                    api._store.archive(fixture(color='#abcdef')[0], 'keep', self.draft, folder=folder)
                with patch.object(Path, 'read_bytes', side_effect=AssertionError('no full-file rollback reads')):
                    self.assertEqual(api.delete_images([iid], True), 1)
                self.assertFalse(image.exists())
                self.assertEqual(list(Path(root).glob('.delete-*')), [])
                self.assertEqual(api.deleted_images(), [])
                if folder:
                    self.assertEqual((Path(root) / 'images' / folder).exists(), sibling)

    def test_cleanup_enabled_unlink_failure_restores_root_sibling_and_last_image(self):
        for folder, sibling in [('', False), ('角色甲', True), ('角色甲', False)]:
            with self.subTest(folder=folder, sibling=sibling), TemporaryLibrary() as root:
                api = Api(root)
                if folder:
                    api.create_folder(folder)
                iid = api._store.archive(fixture()[0], 'rollback', self.draft, folder=folder)
                paths = api._store.image_paths(api._store.run('SELECT * FROM images')[0])
                self.assertFalse(paths.pop('parameters.json').exists())
                before = {p: p.read_bytes() for p in paths.values()}
                if sibling:
                    api._store.archive(fixture(color='#abcdef')[0], 'keep', self.draft, folder=folder)
                unlink = Path.unlink
                def fail(path, *args, **kwargs):
                    if path == paths['thumbnail.jpg']:
                        raise PermissionError('fixture unlink denied')
                    return unlink(path, *args, **kwargs)
                with patch.object(Path, 'unlink', fail), patch.object(Path, 'read_bytes', side_effect=AssertionError('no rollback reads')):
                    with self.assertRaisesRegex(PermissionError, 'fixture unlink denied'):
                        api.delete_images([iid], True)
                for path, data in before.items():
                    self.assertEqual(path.read_bytes(), data)
                self.assertEqual(len(api._store.run('SELECT id FROM images WHERE id=?', (iid,))), 1)
                self.assertEqual(list(Path(root).glob('.delete-*')), [])

    def test_staging_failure_leaves_originals_and_database_intact(self):
        import os
        link = os.link
        calls = []
        def fail(source, destination):
            calls.append(source)
            if len(calls) == 2:
                raise PermissionError('fixture link denied')
            return link(source, destination)
        with patch('app.os.link', side_effect=fail):
            with self.assertRaisesRegex(PermissionError, 'fixture link denied'):
                self.api.delete_images([self.iid], True)
        for name, path in self.paths.items():
            self.assertEqual(path.read_bytes(), self.bytes[name])
        self.assertEqual(len(self.api._store.run('SELECT * FROM images')), 1)
        self.assertEqual(list(self.root.glob('.delete-*')), [])

    def test_large_root_batch_keeps_return_contract_without_reading_any_png(self):
        store = self.api._store
        row = store.run('SELECT * FROM images')[0]
        ids = []
        for index in range(150):
            iid = f'large-root-{index}'
            ids.append(iid)
            for name, path in store.image_paths(dict(row, id=iid, filename=iid+'.png')).items():
                if name in self.bytes:
                    path.write_bytes(self.bytes[name])
            store.run('INSERT INTO images SELECT ?,?,title,snapshot,metadata,favorite,created FROM images WHERE id=?',
                      (iid, iid+'.png', self.iid))
        with patch.object(Path, 'read_bytes', side_effect=AssertionError('no bulk PNG reads')):
            self.assertEqual(self.api.delete_images(ids, True), 150)
        self.assertEqual([r['id'] for r in store.run('SELECT id FROM images')], [self.iid])
        self.assertEqual(list(self.root.glob('.delete-*')), [])

    def test_gallery_character_names_match_count_query_for_incremental_delete(self):
        draft = copy.deepcopy(self.draft)
        draft['characters'] = [{'name':' Alice ', 'positive':'', 'negative':''}, {'name':'Alice', 'positive':'', 'negative':''}, {'name':'Bob', 'positive':'', 'negative':''}]
        iid = self.api._store.archive(fixture(color='#abcdef')[0], 'named', draft, folder='')
        image = next(im for im in self.api.images('', False) if im['id'] == iid)
        self.assertEqual(set(image['character_names']), {'Alice', 'Bob'})
        self.assertEqual(len(image['character_names']), 2)

    def test_exfat_hardlink_unsupported_falls_back_to_rename_staging_and_rollback(self):
        import errno
        self.api.create_folder('exfat-cleanup-dir')
        iid = self.api._store.archive(fixture()[0], 'exfat', self.draft, folder='exfat-cleanup-dir')
        paths = self.api._store.image_paths(self.api._store.run('SELECT * FROM images WHERE id=?', (iid,))[0])
        self.assertFalse(paths.pop('parameters.json').exists())
        self.api._store.run("CREATE TRIGGER deny_exfat_state BEFORE INSERT ON state BEGIN SELECT RAISE(ABORT,'fixture rollback'); END")
        with patch('app.os.link', side_effect=OSError(errno.EINVAL, 'Incorrect function (exFAT)')), patch.object(Path, 'read_bytes', side_effect=AssertionError('no fallback PNG reads')):
            with self.assertRaisesRegex(Exception, 'fixture rollback'):
                self.api.delete_images([iid], True)
            self.assertTrue(all(p.is_file() for p in paths.values()))
            self.assertEqual(list(self.root.glob('.delete-*')), [])
        self.api._store.run('DROP TRIGGER deny_exfat_state')
        with patch('app.os.link', side_effect=OSError(errno.EINVAL, 'Incorrect function (exFAT)')), patch.object(Path, 'read_bytes', side_effect=AssertionError('no fallback PNG reads')):
            self.assertEqual(self.api.delete_images([iid], True), 1)
        self.assertFalse((self.root / 'images' / 'exfat-cleanup-dir').exists())
        self.assertEqual(list(self.root.glob('.delete-*')), [])


if __name__=='__main__': unittest.main(verbosity=2)

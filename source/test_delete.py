import copy
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

from app import Api, DEFAULT
from test_app import fixture


def legacy_trash(api, iid, tid='0123456789abcdef01234567'):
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
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.api = Api(self.root)
        self.api.create_folder('角色甲')
        self.draft = dict(copy.deepcopy(DEFAULT), positive='permanent-delete-unique-snapshot-marker', seed=42)
        self.iid = self.api._store.archive(fixture()[0], '测试图片', self.draft, folder='角色甲')
        self.paths = self.api._store.image_paths(self.api._store.run('SELECT * FROM images WHERE id=?', (self.iid,))[0])
        self.bytes = {name:path.read_bytes() for name,path in self.paths.items()}

    def tearDown(self):
        self.temp.cleanup()

    def test_permanent_delete_removes_all_files_and_record_without_trash(self):
        self.api.delete_image(self.iid)
        self.assertEqual(self.api.images('',False), [])
        self.assertTrue(all(not path.exists() for path in self.paths.values()))
        self.assertEqual(self.api.deleted_images(), [])
        self.assertEqual(list((self.root/'trash').iterdir()), [])
        self.assertEqual(self.api._store.run('SELECT * FROM images'), [])
        self.assertTrue((self.root/'images/角色甲').is_dir())

    def test_image_snapshot_removed_from_sqlite_pages(self):
        self.api.delete_image(self.iid)
        self.assertNotIn(self.draft['positive'].encode(), self.api._store.db.read_bytes())

    def test_delete_does_not_move_or_copy_files(self):
        with patch.object(Path,'rename',side_effect=AssertionError('must not move to trash')):
            self.api.delete_image(self.iid)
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
        self.paths['parameters.json'].unlink()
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
        unlink=Path.unlink
        def failing(path,*args,**kwargs):
            if path.suffix=='.json': raise PermissionError('fixture denied')
            return unlink(path,*args,**kwargs)
        with patch.object(Path,'unlink',failing):
            with self.assertRaisesRegex(PermissionError,'fixture denied'): self.api.delete_image(self.iid)
        self.assertEqual(len(self.api._store.run('SELECT * FROM images')),1)
        self.assertFalse(self.paths['image.png'].exists())
        self.assertEqual(self.api.deleted_images(),[])
        self.api.delete_image(self.iid)
        self.assertTrue(all(not p.exists() for p in self.paths.values()))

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


if __name__=='__main__': unittest.main(verbosity=2)

import copy
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from app import Api, DEFAULT, build_request
from test_app import fixture


class GalleryToolsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.api = Api(self.root)
        self.draft = dict(copy.deepcopy(DEFAULT), positive='gallery batch fixture', seed=41)
        self.api.save_draft(self.draft)
        self.ids = [self.api._store.archive(fixture(color=color)[0], '图'+str(i), self.draft, folder='')
                    for i, color in enumerate(['#123456', '#234567', '#345678'])]
        self.paths = {iid: self.api._store.image_paths(self.api._store.run('SELECT * FROM images WHERE id=?',(iid,))[0])
                      for iid in self.ids}

    def tearDown(self):
        self.temp.cleanup()

    def test_batch_deletes_only_selected_png_json_thumbnails(self):
        keep = {name: path.read_bytes() for name, path in self.paths[self.ids[2]].items()}
        self.assertEqual(self.api.delete_images(self.ids[:2]), 2)
        self.assertEqual([im['id'] for im in self.api.images('', False)], self.ids[2:])
        self.assertTrue(all(not p.exists() for iid in self.ids[:2] for p in self.paths[iid].values()))
        for name, path in self.paths[self.ids[2]].items(): self.assertEqual(path.read_bytes(), keep[name])

    def test_batch_has_no_recycle_copy_or_move(self):
        with patch.object(Path, 'rename', side_effect=AssertionError('No recycle moves')):
            self.api.delete_images(self.ids)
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
        self.paths[self.ids[1]]['parameters.json'].unlink()
        self.api.delete_images(self.ids[:2])
        self.assertTrue(all(not p.exists() for iid in self.ids[:2] for p in self.paths[iid].values()))

    def test_io_error_is_reported_and_retry_completes(self):
        unlink = Path.unlink
        def failing(path, *args, **kwargs):
            if path.suffix == '.json': raise PermissionError('fixture denied')
            return unlink(path, *args, **kwargs)
        with patch.object(Path, 'unlink', failing):
            with self.assertRaisesRegex(PermissionError, 'fixture denied'): self.api.delete_images(self.ids[:2])
        self.assertEqual(len(self.api.images('', False)), 3)
        self.api.delete_images(self.ids[:2])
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


if __name__ == '__main__':
    unittest.main()

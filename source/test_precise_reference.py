"""Offline reference import, reuse, target isolation and per-image billing."""
import base64
import io
from pathlib import Path
import sys
from unittest.mock import Mock, patch

from PIL import Image

from app import Api, DEFAULT, build_request, estimate_cost
from precise_reference import ReferenceImages
from test_app import OfflinePromptTests, fixture
from test_cost import ACCOUNT
from test_storage_support import TemporaryLibrary


class PreciseReferenceTests(OfflinePromptTests):
    def setUp(self):
        temp = TemporaryLibrary()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.api = Api(self.root)
        self.assets = ReferenceImages(self.root)

    def upload(self, data, name='粘贴.png'):
        return self.api.precise_reference_from_bytes(name, base64.b64encode(data).decode('ascii'))

    def test_bytes_gallery_and_dialog_share_clean_asset_and_preview(self):
        raw, _ = fixture()
        ref = self.upload(raw)
        rid = ref['id']
        preview = self.api.precise_reference_preview(rid)
        self.assertTrue(preview.startswith('data:image/png;base64,'))
        png = base64.b64decode(preview.split(',')[1])
        self.assertEqual(png, self.assets.path(rid).read_bytes())
        with Image.open(io.BytesIO(png)) as image:
            self.assertEqual(image.info, {})
            self.assertEqual(image.size, (256, 320))
        thumb = self.api.precise_reference_thumbnails([rid])[rid]
        with Image.open(io.BytesIO(base64.b64decode(thumb.split(',')[1]))) as image:
            self.assertEqual(max(image.size), 192)
        with self.assertRaisesRegex(ValueError, '编号'):
            self.api.precise_reference_preview('../images/example')

        self.api.remove_recent_precise_reference(rid)
        image_id = self.api._store.archive(raw, '图库')
        self.assertEqual(self.api.precise_reference_from_image(image_id)['id'], rid)
        self.assertEqual(self.api.recent_precise_references()[0]['id'], rid)
        files = []
        for fmt, color in (('JPEG', 'blue'), ('WEBP', 'red')):
            path = self.root / ('拖入.' + fmt.lower())
            Image.new('RGB', (12, 12), color).save(path, fmt)
            files.append(path)
        uploaded = [self.upload(path.read_bytes(), path.name) for path in files]
        for item in uploaded:
            self.api.remove_recent_precise_reference(item['id'])
        self.api._window = Mock()
        self.api._window.create_file_dialog.return_value = files
        with patch.dict(sys.modules, webview=Mock()):
            self.assertEqual(self.api.import_precise_references(), uploaded)
        self.assertEqual([item['id'] for item in self.api.recent_precise_references()],
                         [uploaded[1]['id'], uploaded[0]['id'], rid])

    def test_bytes_reject_invalid_or_oversized_input(self):
        with self.assertRaises(ValueError):
            self.api.precise_reference_from_bytes('bad.png', '***')
        with patch('precise_reference.MAX_REFERENCE_BYTES', 10):
            with self.assertRaisesRegex(ValueError, '50 MB'):
                self.upload(b'x' * 11)
            with self.assertRaisesRegex(ValueError, '50 MB'):
                self.upload(b'x' * 13)
        bmp = io.BytesIO()
        Image.new('RGB', (4, 4)).save(bmp, 'BMP')
        for data in (bmp.getvalue(), b'not an image'):
            with self.assertRaisesRegex(ValueError, 'PNG'):
                self.upload(data)
        self.assertFalse(self.api.recent_precise_references())

    def test_favorites_share_assets_update_in_place_and_survive_restart(self):
        raw, _ = fixture()
        uploaded = self.api.favorite_precise_reference_from_bytes('雾色.png', base64.b64encode(raw).decode())
        ref = uploaded['reference']
        self.assertEqual(uploaded['favorites'], self.api.favorite_precise_references())
        self.assertEqual(set(uploaded['favorites'][0]),
                         {'id', 'name', 'type', 'strength', 'prefer_same_outfit', 'fidelity', 'saved_at'})
        self.assertTrue(ref['enabled'])
        path = self.assets.path(ref['id'])
        before = path.read_bytes()
        iid = self.api._store.archive(raw, '  图库里的名字  ')
        original = Path(self.api.image(iid)['path'])
        original_bytes = original.read_bytes()
        from_gallery = self.api.favorite_precise_reference_from_image(iid)
        self.assertEqual(from_gallery['reference'], dict(ref, name='图库里的名字'))
        self.assertEqual(from_gallery['favorites'][0]['name'], '图库里的名字')
        self.assertEqual(list((self.root / 'references').iterdir()), [path])
        self.assertFalse(self.api.recent_precise_references())
        self.assertFalse(self.api.image(iid)['favorite'])

        other = self.upload(fixture(color='red')[0])
        favorites = self.api.save_favorite_precise_reference(dict(other, name='  ', enabled=False))
        self.assertEqual(favorites[0]['name'], '参考图')
        self.assertEqual([item['id'] for item in favorites], [other['id'], ref['id']])
        edited = dict(favorites[1], name='  轻水彩  ', type='style', strength=.85,
                      prefer_same_outfit=False, fidelity=.6, saved_at=0)
        favorites = self.api.save_favorite_precise_reference(edited)
        self.assertEqual([item['id'] for item in favorites], [ref['id'], other['id']])
        self.assertGreater(favorites[0]['saved_at'], 0)
        self.assertEqual(favorites[0], dict(edited, name='轻水彩', saved_at=favorites[0]['saved_at']))
        self.assertEqual(edited['name'], '  轻水彩  ')
        self.api.append_precise_references({'kind': 'draft'}, [ref])
        self.api.close()
        self.api = Api(self.root)
        self.assertEqual(self.api.favorite_precise_references(), favorites)
        self.assertEqual(self.api.remove_favorite_precise_reference(ref['id']), favorites[1:])
        self.assertEqual(self.api._store.get('draft', {})['precise_references'], [ref])
        self.assertEqual(path.read_bytes(), before)
        self.assertEqual(original.read_bytes(), original_bytes)
        self.assertEqual(self.api._store.get('favorite_precise_references', []), favorites[1:])
        self.assets.path(other['id']).unlink()
        self.assertEqual(self.api.favorite_precise_references(), [])
        with self.assertRaisesRegex(ValueError, '缺失'):
            self.api.save_favorite_precise_reference(other)

    def test_favorites_do_not_use_the_recent_limit_or_drop_concurrent_updates(self):
        from concurrent.futures import ThreadPoolExecutor
        refs = [self.upload(fixture(color=(i, 0, 0), size=(4, 4))[0]) for i in range(20)]
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(self.api.save_favorite_precise_reference, refs))
        self.assertCountEqual([item['id'] for item in self.api.favorite_precise_references()],
                              [ref['id'] for ref in refs])
        recent = self.api.recent_precise_references()[0]
        item = self.api.save_favorite_precise_reference(dict(recent, name='画' * 121))[0]
        self.assertEqual(item['name'], '画' * 120)
        self.assertNotIn('used_at', item)

    def test_invalid_favorites_never_replace_an_existing_record(self):
        ref = self.upload(fixture()[0])
        saved = self.api.save_favorite_precise_reference(ref)
        for invalid in ('../a', None, '', 'x' * 64, []):
            with self.subTest(invalid=invalid):
                with self.assertRaises(ValueError):
                    self.api.remove_favorite_precise_reference(invalid)
                with self.assertRaises(ValueError):
                    self.api.favorite_precise_reference_from_image(invalid)
                with self.assertRaises(ValueError):
                    self.api.save_favorite_precise_reference(dict(ref, id=invalid))
        with self.assertRaisesRegex(ValueError, '删除'):
            self.api.favorite_precise_reference_from_image('a' * 64)
        for item in [None, {}, dict(ref, type='unknown'), dict(ref, enabled=1), dict(ref, extra=1),
                     dict(ref, strength=float('nan')), dict(ref, fidelity=1.1), dict(ref, name=False)]:
            with self.subTest(item=item), self.assertRaises(ValueError):
                self.api.save_favorite_precise_reference(item)
        for name, data in [('', 'AAAA'), ('坏.png', '***'), ('坏.png', 'bm90IHBuZw=='), ('a.png', 1)]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.api.favorite_precise_reference_from_bytes(name, data)
        self.assertEqual(self.api.favorite_precise_references(), saved)

    def test_recent_limit_settings_removal_and_missing_files(self):
        refs = [self.upload(fixture(color=(i, 0, 0), size=(4, 4))[0]) for i in range(17)]
        recent = self.api.recent_precise_references()
        self.assertEqual([item['id'] for item in recent], [item['id'] for item in refs[:0:-1]])
        self.assertEqual(set(recent[0]), {'id', 'name', 'type', 'strength', 'prefer_same_outfit',
                                          'fidelity', 'used_at'})
        edited = dict(refs[-1], type='character', strength=1.5, prefer_same_outfit=False, fidelity=.8)
        self.api.update_recent_precise_reference(edited)
        self.api.close()
        self.api = Api(self.root)
        item = self.api.recent_precise_references()[0]
        item.pop('used_at')
        self.assertEqual(dict(item, enabled=True), edited)
        self.api.append_precise_references({'kind': 'draft'}, [edited])
        path = self.assets.path(edited['id'])
        before = path.read_bytes()
        self.api.remove_recent_precise_reference(edited['id'])
        self.api.update_recent_precise_reference(edited)
        self.assertEqual(path.read_bytes(), before)
        self.assertEqual(self.api._store.get('draft', {})['precise_references'], [edited])
        self.assets.path(refs[-2]['id']).unlink()
        self.assertEqual([x['id'] for x in self.api.recent_precise_references()],
                         [x['id'] for x in refs[-3:0:-1]])

    def test_reenable_preserves_parameters_and_old_duplicates_cost_only_once(self):
        ref = self.upload(fixture()[0])
        paused = dict(ref, type='style', strength=.6, enabled=False)
        draft = dict(DEFAULT, positive='garden', precise_references=[paused])
        self.api.save_draft(draft)
        target = {'kind': 'draft'}
        expected = [dict(paused, enabled=True)]
        self.assertEqual(self.api.append_precise_references(target, [ref, ref]), expected)
        self.assertEqual(self.api.append_precise_references(target, [ref]), expected)
        self.assertEqual(self.api.recent_precise_references()[0]['strength'], .6)
        self.assertEqual(estimate_cost(draft, ACCOUNT)['reference_cost_per_image'], 0)
        legacy = dict(draft, precise_references=expected + [ref])
        self.assertEqual(estimate_cost(legacy, ACCOUNT)['reference_cost_per_image'], 5)
        params = build_request(legacy, reference_root=self.root)['parameters']
        self.assertEqual(params['director_reference_strength_values'], [.6])
        self.assertEqual(len(params['director_reference_images']), 1)
        self.assertEqual(DEFAULT['precise_references'], [])

    def test_image_and_workflow_reenable_only_the_bound_target(self):
        raw, _ = fixture()
        ref = self.upload(raw)
        paused = dict(ref, type='character', enabled=False)
        draft = dict(DEFAULT, positive='garden', precise_references=[paused])
        image_id = self.api._store.archive(raw, '图片', draft)
        project = self.api.create_workflow('故事', draft)
        image = {'kind': 'image', 'image_id': image_id}
        scene = {'kind': 'workflow', 'project_id': project['id'], 'scene_id': project['active']}
        expected = [dict(paused, enabled=True)]
        for target in (image, scene):
            self.assertEqual(self.api.append_precise_references(target, [ref, ref]), expected)
        self.assertEqual(self.api._store.get('image_draft:' + image_id, {})['precise_references'], expected)
        project = self.api.workflow(project['id'])
        self.assertEqual(project['scenes'][0]['parameters']['precise_references'], expected)
        self.assertEqual(self.api._store.get('draft', DEFAULT)['precise_references'], [])

    def test_outfit_requires_v5_and_paused_items_do_not_block_v45(self):
        outfit = dict(self.upload(fixture()[0]), type='outfit')
        draft = dict(DEFAULT, precise_references=[outfit])
        with self.assertRaisesRegex(ValueError, '服装参考需要 V5'):
            estimate_cost(draft, ACCOUNT)
        with self.assertRaisesRegex(ValueError, '不支持精确参考'):
            estimate_cost(dict(draft, model='nai-diffusion-4-full'), ACCOUNT)
        self.assertEqual(estimate_cost(dict(draft, model='nai-diffusion-5-full'), ACCOUNT)['reference_count'], 1)
        outfit['enabled'] = False
        self.assertEqual(estimate_cost(draft, ACCOUNT)['reference_count'], 0)

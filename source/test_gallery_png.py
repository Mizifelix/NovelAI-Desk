"""Offline gallery migration and single-file round trips, using disposable libraries only."""
import base64
import hashlib
import io
import json
from pathlib import Path
from test_storage_support import TemporaryLibrary
import unittest
from unittest.mock import Mock, patch
import zipfile

from PIL import Image, PngImagePlugin

from app import Api, DEFAULT, draft_from_metadata, read_metadata
from prompt_core import compose_prompt_cores
from test_app import OfflinePromptTests, fixture, legacy_sidecar, linked_draft_fixture


def encoded(data):
    return base64.b64encode(data).decode('ascii')


class GalleryPngTests(OfflinePromptTests):
    def setUp(self):
        tmp = TemporaryLibrary()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.api = Api(self.root)
        self.data, self.comment = fixture()

    def path(self, iid):
        return Path(self.api.image(iid)['path'])

    def check_png(self, iid, draft=None):
        row = self.api.image(iid)
        path = Path(row['path'])
        self.assertFalse(path.with_suffix('.json').exists())
        with Image.open(path) as png:
            png.load()
            desk = json.loads(png.info['NovelAI-Shang'])
            self.assertNotIn('NovelAI Desk', png.info)
            comment = json.loads(png.info['Comment'])
            self.assertEqual(png.info['Software'], 'NovelAI')
            self.assertTrue(png.info['Source'])
            self.assertEqual(png.info['Title'], row['title'])
            self.assertEqual(png.info['Description'], comment['prompt'])
        for key in ('snapshot', 'metadata', 'title'):
            self.assertEqual(desk[key], row[key])
        if draft is None:
            draft = row['snapshot']
        else:
            self.assertEqual(desk['draft'], draft)
            self.assertEqual(desk['prompt_versions']['active'], draft['prompt_version'])
        composed = compose_prompt_cores(draft)
        for key in ('model', 'seed', 'width', 'height', 'steps', 'scale', 'sampler', 'noise_schedule', 'cfg_rescale'):
            self.assertEqual(comment[key], draft[key])
        self.assertEqual(comment['prompt'], composed['positive'])
        self.assertEqual(comment['uc'], composed['negative'])
        self.assertEqual(comment['negative_prompt'], composed['negative'])
        for side, key in (('positive', 'v4_prompt'), ('negative', 'v4_negative_prompt')):
            caption = comment[key]['caption']
            self.assertEqual(caption['base_caption'], composed[side])
            self.assertEqual([item['char_caption'] for item in caption['char_captions']],
                             [ch[side] for ch in composed['characters']])
        return desk

    def test_generate_embeds_actual_request_instead_of_stale_server_comment(self):
        draft = dict(DEFAULT, title='零种子', positive='星空', negative='rain', seed=0, steps=24,
                     scale=4.5, cfg_rescale=.3, noise_schedule='native',
                     characters=[dict(name='岚', positive='blue', negative='hat', centers=[dict(x=.2, y=.4)])])
        output = io.BytesIO()
        with zipfile.ZipFile(output, 'w') as archive:
            archive.writestr('image.png', self.data)
        with (patch.object(self.api, '_token', return_value='offline'),
              patch.object(self.api, 'quote_cost', return_value=dict(affordable=True, per_image=0)),
              patch.object(self.api, '_request', return_value=output.getvalue()) as wire):
            iid, = self.api.generate(draft)['ids']
        desk = self.check_png(iid)
        self.assertEqual(desk['snapshot']['request'], wire.call_args.args[1])
        self.assertEqual(desk['metadata']['Comment'], self.comment)
        self.assertEqual(desk['snapshot']['seed'], 0)
        self.assertEqual(desk['snapshot']['characters'], draft['characters'])

    def test_editor_and_lineage_survive_switch_rename_move_and_png_only_import(self):
        parent = self.api._store.archive(fixture(color='maroon')[0], '母图')
        iid = linked_draft_fixture(self.api, self.data)
        ai = self.api.image_prompt_version_state(iid)
        self.check_png(iid, ai)
        self.assertEqual(ai['prompt_version'], 'ai')
        self.assertTrue(ai['precise_references'])
        self.assertTrue(ai['core']['positive_locked'])
        self.assertEqual(ai['prompt_chunks']['positive'][0]['text'], 'stars')
        original = self.api.switch_image_prompt_version(iid, 'original')
        self.check_png(iid, original)
        self.assertEqual(original['positive'], self.comment['prompt'])
        self.api.switch_image_prompt_version(iid, 'ai')
        self.api.set_image_parent([iid], parent)
        self.assertEqual(self.check_png(iid, ai)['lineage']['parent_id'], parent)
        self.api.save_image_lineage_settings([iid], parent, '夜景分支')
        self.api.rename_image(iid, '完整记录')
        self.api.create_folder('角色/夜景')
        self.api.move_image(iid, '角色/夜景')
        desk = self.check_png(iid, ai)
        self.assertEqual(desk['lineage'], dict(parent_id=parent, label='夜景分支'))
        self.assertEqual(desk['title'], '完整记录')
        data = self.path(iid).read_bytes()
        meta, size, _ = read_metadata(data)
        self.assertEqual(draft_from_metadata(meta, size), ai)
        other = Api(self.root / 'other')
        restored = other.import_bytes('unrelated.png', encoded(data))
        for key in ('snapshot', 'metadata', 'title'):
            self.assertEqual(other.image(restored)[key], desk[key])
        self.assertEqual(other.image_prompt_version_state(restored), ai)
        self.assertEqual(other.switch_image_prompt_version(restored, 'original'), original)
        self.assertEqual(other.switch_image_prompt_version(restored, 'ai'), ai)
        node, = other.image_lineages()['images']
        self.assertEqual((node['parent_id'], node['label']), (parent, '夜景分支'))
        self.assertFalse(list(self.root.glob('**/images/**/*.json')))

    def test_legacy_operations_migrate_raw_png_and_leave_no_orphans(self):
        for action in ('move', 'rename', 'edit', 'merge', 'folder', 'role', 'delete'):
            with self.subTest(action=action), TemporaryLibrary() as root:
                api = Api(root)
                api.create_folder('源')
                api.create_folder('目标')
                iid = api._store.archive(self.data, '留存', folder='源')
                path = Path(api.image(iid)['path'])
                sidecar = legacy_sidecar(api, iid)
                path.write_bytes(self.data)
                if action == 'edit':
                    draft = dict(api.image(iid)['snapshot'], positive='新提示词', seed=987)
                    api.save_draft(draft, iid, True)
                else:
                    commands = {
                        'move': lambda: api.move_image(iid, '目标'),
                        'rename': lambda: api.rename_image(iid, '新名称'),
                        'merge': lambda: api.merge_folders('源', '目标'),
                        'folder': lambda: api.rename_folder('源', '新文件夹'),
                        'role': lambda: api.batch_rename_folder_character('源', '岚'),
                        'delete': lambda: api.delete_image(iid),
                    }
                    commands[action]()
                self.assertFalse(sidecar.exists())
                self.assertFalse(list((Path(root) / 'images').rglob('*.json')))
                if action == 'delete':
                    self.assertFalse(path.exists())
                    self.assertFalse(api.images('', False))
                    continue
                row = api.image(iid)
                meta, _, _ = read_metadata(Path(row['path']).read_bytes())
                self.assertEqual(meta['Desk']['snapshot'], row['snapshot'])
                self.assertEqual(meta['Desk']['title'], row['title'])
                self.assertEqual(meta['Comment']['seed'], 987 if action == 'edit' else 42)
                if action == 'role':
                    self.assertEqual(meta['Desk']['snapshot']['characters'][0]['name'], '岚')

    def test_cleanup_verifies_legacy_and_complete_images_preserves_extra_data(self):
        info = PngImagePlugin.PngInfo()
        info.add_text('Private', 'untouched')
        source = io.BytesIO()
        Image.new('RGBA', (64, 128), (255, 77, 55, 128)).save(source, 'PNG', pnginfo=info)
        a = self.api._store.archive(source.getvalue(), '待补写', dict(DEFAULT, seed=123, positive='月夜'))
        b = self.api._store.archive(self.data, '完整')
        raw, complete = self.path(a), self.path(b)
        raw.write_bytes(source.getvalue())
        unchanged = complete.read_bytes()
        first, second = legacy_sidecar(self.api, a), legacy_sidecar(self.api, b)
        extra = json.loads(first.read_text('utf-8'))
        extra['snapshot']['extra_notes'] = ['保留旧字段']
        first.write_text(json.dumps(extra), encoding='utf-8')
        total = first.stat().st_size + second.stat().st_size
        unrelated = raw.parent / 'unrelated.json'
        unrelated.write_bytes(b'not registered')
        self.api = Api(self.root)
        self.assertTrue(first.exists() and second.exists())
        report = self.api.cleanup_redundant_image_sidecars()
        self.assertEqual((report['checked'], report['rewritten'], report['removed'], report['skipped']), (2, 1, 2, 0))
        self.assertEqual(report['bytes_freed'], total)
        self.assertEqual(complete.read_bytes(), unchanged)
        self.assertEqual(unrelated.read_bytes(), b'not registered')
        self.assertFalse(first.exists() or second.exists())
        self.assertEqual(self.check_png(a)['snapshot'], extra['snapshot'])
        with Image.open(raw) as after, Image.open(source) as before:
            self.assertEqual(after.info['Private'], 'untouched')
            self.assertEqual(after.tobytes(), before.tobytes())
        self.assertEqual(self.api.cleanup_redundant_image_sidecars()['checked'], 0)

    def test_cleanup_skips_damaged_changed_missing_and_unrelated_without_blocking_others(self):
        cases = ('missing', 'corrupt', 'replaced', 'bad_json', 'wrong_hash', 'wrong_seed', 'extra_field', 'duplicate')
        saved = {}
        for index, case in enumerate(cases):
            iid = self.api._store.archive(fixture(color=f'#{index:06x}')[0], case)
            path, sidecar = self.path(iid), legacy_sidecar(self.api, iid)
            record = json.loads(sidecar.read_text('utf-8'))
            if case == 'missing':
                path.unlink()
            elif case == 'corrupt':
                path.write_bytes(b'not PNG')
            elif case == 'replaced':
                path.write_bytes(self.data)
            elif case == 'bad_json':
                sidecar.write_bytes(b'{')
            elif case == 'duplicate':
                sidecar.write_bytes(b'{"title":"other",' + sidecar.read_bytes()[1:])
            else:
                if case == 'wrong_hash':
                    record['sha256'] = '0' * 64
                elif case == 'wrong_seed':
                    record['snapshot']['seed'] += 1
                else:
                    record['other_app'] = 'unrelated data'
                sidecar.write_text(json.dumps(record), encoding='utf-8')
            saved[sidecar] = sidecar.read_bytes()
            saved[path] = path.read_bytes() if path.exists() else None
        good = legacy_sidecar(self.api, self.api._store.archive(self.data, '正常'))
        report = self.api.cleanup_redundant_image_sidecars()
        self.assertEqual((report['checked'], report['removed'], report['skipped']), (len(cases) + 1, 1, len(cases)))
        self.assertTrue(report['errors'])
        self.assertFalse(good.exists())
        for path, before in saved.items():
            self.assertEqual(path.read_bytes() if path.exists() else None, before)

    def test_cleanup_readback_failure_does_not_discard_sidecar_or_damage_original(self):
        iid = self.api._store.archive(self.data, '待校验')
        path, sidecar = self.path(iid), legacy_sidecar(self.api, iid)
        path.write_bytes(self.data)
        before = sidecar.read_bytes()
        with patch('app.image_with_snapshot', return_value=fixture(False)[0]):
            report = self.api.cleanup_redundant_image_sidecars()
        self.assertEqual((report['skipped'], report['removed'], report['rewritten']), (1, 0, 0))
        self.assertEqual(path.read_bytes(), self.data)
        self.assertEqual(sidecar.read_bytes(), before)
        self.assertEqual(self.api.cleanup_redundant_image_sidecars()['removed'], 1)
        self.check_png(iid)

    def test_cleanup_v1_unlink_failure_restores_original_then_retries_with_sqlite_draft(self):
        iid = linked_draft_fixture(self.api, self.data)
        active = self.api.image_prompt_version_state(iid)
        path, sidecar = self.path(iid), legacy_sidecar(self.api, iid)
        raw = sidecar.read_bytes()
        v1 = json.loads(raw)
        del v1['sha256']
        info = PngImagePlugin.PngInfo()
        info.add_itxt('Comment', json.dumps(self.comment))
        info.add_itxt('NovelAI Desk', json.dumps(v1, ensure_ascii=False))
        with Image.open(io.BytesIO(self.data)) as source:
            source.save(path, 'PNG', pnginfo=info)
        before = path.read_bytes()
        unlink = Path.unlink

        def locked(p, *args, **kwargs):
            if p == sidecar:
                raise PermissionError('locked JSON')
            return unlink(p, *args, **kwargs)

        with patch.object(Path, 'unlink', locked):
            failed = self.api.cleanup_redundant_image_sidecars()
        self.assertEqual((failed['skipped'], failed['removed'], failed['bytes_freed']), (1, 0, 0))
        self.assertEqual((path.read_bytes(), sidecar.read_bytes()), (before, raw))
        report = self.api.cleanup_redundant_image_sidecars()
        self.assertEqual((report['removed'], report['rewritten']), (1, 1))
        self.check_png(iid, active)

    def test_file_picker_imports_adjacent_parameters_without_changing_external_files(self):
        path = self.root / '外部.png'
        sidecar = path.with_suffix('.json')
        plain = fixture(False)[0]
        raw = json.dumps(self.comment).encode()
        path.write_bytes(plain)
        sidecar.write_bytes(raw)
        self.api._window = Mock()
        self.api._window.create_file_dialog.return_value = [str(path)]
        with patch.dict('sys.modules', webview=Mock()):
            iid, = self.api.import_images()
        self.assertEqual(self.check_png(iid)['snapshot']['seed'], self.comment['seed'])
        self.assertEqual((path.read_bytes(), sidecar.read_bytes()), (plain, raw))

    def test_external_json_completes_plain_png_and_rejects_conflicting_inputs(self):
        plain = fixture(False)[0]
        draft = dict(DEFAULT, seed=567, positive='月光', negative='low quality', steps=30)
        record = dict(version=1, title='外部图', snapshot=draft, metadata={'Comment': {'seed': 567}})
        for raw in (b'not json', b'[]', b'{"unknown":true}', json.dumps(dict(record, sha256='0' * 64)).encode()):
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                self.api.import_bytes('external.png', encoded(plain), encoded(raw))
        self.assertEqual(self.api.images('', False), [])
        iid = self.api.import_bytes('external.png', encoded(plain), encoded(json.dumps(record).encode()))
        self.assertEqual(self.check_png(iid)['snapshot'], draft)
        record.update(sha256=hashlib.sha256(plain).hexdigest(), snapshot=dict(draft, seed=888))
        with self.assertRaises(ValueError):
            self.api.import_bytes('external.png', encoded(plain), encoded(json.dumps(record).encode()))
        self.assertEqual(self.check_png(iid)['snapshot'], draft)

    def test_export_legacy_without_modifying_source_and_merge_partial_external_comment(self):
        iid = linked_draft_fixture(self.api, self.data)
        draft = self.api.image_prompt_version_state(iid)
        path, sidecar = self.path(iid), legacy_sidecar(self.api, iid)
        path.write_bytes(self.data)
        dest = self.root / 'portable.png'
        self.api._window = Mock()
        self.api._window.create_file_dialog.return_value = [str(dest)]
        with patch.dict('sys.modules', webview=Mock()):
            self.assertTrue(self.api.export_image(iid))
        self.assertEqual(path.read_bytes(), self.data)
        self.assertTrue(sidecar.exists())
        meta, size, _ = read_metadata(dest.read_bytes())
        self.assertEqual(draft_from_metadata(meta, size), draft)
        self.assertEqual(meta['Comment']['seed'], 0)
        plain = fixture(color='red')[0]
        added = self.api.import_bytes('partial.png', encoded(plain), encoded(b'{"steps":33}'))
        snapshot = self.check_png(added)['snapshot']
        self.assertEqual((snapshot['steps'], snapshot['seed'], len(snapshot['characters'])), (33, 42, 2))

    def test_failed_png_commit_preserves_database_and_original(self):
        iid = self.api._store.archive(self.data, '原图')
        draft = self.api.activate_image_draft(iid, 'ai')
        path = self.path(iid)
        before = path.read_bytes()
        with patch('app.os.replace', side_effect=PermissionError('held open')):
            with self.assertRaisesRegex(PermissionError, 'held open'):
                self.api.save_draft(dict(draft, seed=99, positive='failed'), iid)
        self.assertEqual(path.read_bytes(), before)
        self.assertEqual(self.api.image_prompt_version_state(iid), draft)
        self.assertFalse(list(path.parent.glob('*.tmp')))
        path.unlink()
        self.assertEqual(self.api.activate_image_draft(iid)['positive'], draft['positive'])
        self.assertFalse(path.exists())

    def test_batch_role_matches_edited_slot_after_portable_import(self):
        iid = linked_draft_fixture(self.api, self.data)
        other = Api(self.root / 'empty')
        other.create_folder('归档')
        target = other._store.archive(self.path(iid).read_bytes(), 'ignore', folder='归档')
        other.batch_rename_folder_character('归档', '角色新名')
        active = other.image_prompt_version_state(target)
        self.assertEqual(active['characters'][0]['name'], '角色新名')
        self.assertEqual(active['characters'][1]['name'], '岚')
        data = Path(other.image(target)['path']).read_bytes()
        self.assertEqual(read_metadata(data)[0]['Desk']['draft'], active)

    def test_corrupt_chunk_and_wrong_pixels_cannot_pass_cleanup(self):
        import app
        iid = self.api._store.archive(self.data, '保留')
        path, sidecar = self.path(iid), legacy_sidecar(self.api, iid)
        for damage in (self.data[:-3], self.data[:-1] + bytes([self.data[-1] ^ 1])):
            path.write_bytes(damage)
            self.assertEqual(self.api.cleanup_redundant_image_sidecars()['skipped'], 1)
            self.assertEqual(path.read_bytes(), damage)
            self.assertTrue(sidecar.exists())
        path.write_bytes(self.data)
        encode = app.image_with_snapshot
        wrong = fixture(color='orange')[0]
        with patch('app.image_with_snapshot', side_effect=lambda _, *args: encode(wrong, *args)):
            self.assertEqual(self.api.cleanup_redundant_image_sidecars()['skipped'], 1)
        self.assertTrue(sidecar.exists())
        self.assertEqual(path.read_bytes(), self.data)

    def test_standard_title_and_seed_without_desk(self):
        info = PngImagePlugin.PngInfo()
        info.add_itxt('Title', '原始标题')
        info.add_itxt('Comment', json.dumps(self.comment))
        raw = io.BytesIO()
        Image.new('RGB', (128, 128)).save(raw, 'PNG', pnginfo=info)
        iid = self.api.import_bytes('other.png', encoded(raw.getvalue()))
        desk = self.check_png(iid)
        self.assertEqual((desk['title'], desk['snapshot']['seed']), ('原始标题', 42))

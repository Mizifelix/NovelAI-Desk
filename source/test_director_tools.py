"""Offline Director Tools protocol, billing, cancellation, gallery and mask checks."""
import base64
from concurrent.futures import ThreadPoolExecutor
import io
import json
from pathlib import Path
from threading import Event
from time import monotonic
from unittest.mock import patch
from urllib.error import HTTPError
import zipfile

from PIL import Image, ImageFilter, PngImagePlugin

from app import Api, DEFAULT, build_request, data_url, read_metadata
from image_edit import DIRECTOR_EMOTIONS, director_payload, director_quote, mask_png, settings
from send_filter_settings import load_workspace_send_filters, validate_workspace_send_filter
from test_app import OfflinePromptTests, fixture
from test_cost import ACCOUNT
from test_image_edit import b64, encode, image_zip
from test_storage_support import TemporaryLibrary


URL = 'https://image.novelai.net/ai/augment-image'
TOOLS = ('bg-removal', 'lineart', 'sketch', 'colorize', 'emotion', 'declutter')


def locked(delay=0):
    return HTTPError(URL, 429, 'busy', {'Retry-After': str(delay)},
                     io.BytesIO(b'{"message":"Concurrent generation is locked."}'))


class DirectorProtocolTests(OfflinePromptTests):
    def test_all_six_payloads_clean_transpose_and_preserve_alpha_and_odd_dimensions(self):
        info = PngImagePlugin.PngInfo()
        info.add_text('Comment', 'private prompt')
        info.add_text('NovelAI Desk', 'private snapshot')
        exif = Image.Exif()
        exif[274] = 6
        original = Image.new('RGBA', (1129, 917), (10, 20, 30, 77))
        original.putpixel((0, 0), (40, 50, 60, 255))
        data = encode(original, exif=exif, pnginfo=info)
        for tool in TOOLS:
            with self.subTest(tool=tool):
                payload = director_payload(data, tool, prompt='  blue coat  ', emotion='happy', defry=5)
                with Image.open(io.BytesIO(base64.b64decode(payload.pop('image'), validate=True))) as im:
                    self.assertEqual((im.format, im.size, im.mode), ('PNG', (917, 1129), 'RGBA'))
                    self.assertFalse(im.info)
                    self.assertEqual(im.getpixel((916, 0)), (40, 50, 60, 255))
                    self.assertEqual(im.getpixel((1, 1)), (10, 20, 30, 77))
                expected = dict(req_type=tool, width=917, height=1129)
                if tool == 'colorize':
                    expected.update(prompt='blue coat', defry=5)
                if tool == 'emotion':
                    expected.update(prompt='happy;;blue coat', defry=5)
                self.assertEqual(payload, expected)

    def test_emotions_defry_and_invalid_parameters(self):
        data = fixture(size=(57, 89))[0]
        keys = 'happy sad angry scared surprised tired excited nervous thinking confused shy disgusted ' \
               'smug bored laughing irritated aroused embarrassed love worried playful determined neutral'
        self.assertEqual(set(DIRECTOR_EMOTIONS), set(keys.split()))
        for key in keys.split():
            self.assertEqual(director_payload(data, 'emotion', emotion=key, prompt=' ')['prompt'], key + ';;')
        for tool in ('colorize', 'emotion'):
            for value in range(6):
                self.assertEqual(director_payload(data, tool, emotion='sad', defry=value)['defry'], value)
            for value in (-1, 6, 1.5, True, '2', None):
                with self.subTest(tool=tool, value=value), self.assertRaises(ValueError):
                    director_payload(data, tool, emotion='happy', defry=value)
        for key in ('', None, 'unknown', 'happy;;extra'):
            with self.assertRaises(ValueError):
                director_payload(data, 'emotion', emotion=key)
        with self.assertRaises(ValueError):
            director_payload(data, 'other')
        with self.assertRaises(ValueError):
            director_quote(57, 89, 'other', ACCOUNT)

    def test_prices_opus_limit_minimum_and_unknown_balance(self):
        for tool in TOOLS:
            background = tool == 'bg-removal'
            for account in (ACCOUNT, dict(ACCOUNT, active=False), dict(ACCOUNT, tier=2), None):
                opus = account == ACCOUNT
                for size, price in [((203, 99), 65 if background else 0 if opus else 20),
                                    ((1024, 1024), 65 if background else 0 if opus else 20),
                                    ((1025, 1024), 68 if background else 21),
                                    ((2048, 2048), 185 if background else 60)]:
                    with self.subTest(tool=tool, account=account, size=size):
                        quote = director_quote(*size, tool, account)
                        self.assertEqual(quote['total'], price)
                        self.assertEqual(quote['per_image'], price)
                        self.assertEqual(quote['known'], account is not None)
                        self.assertEqual(quote['affordable'], account is not None)
                        self.assertEqual(quote['reason'], '官方导演工具预计点数（最终以 NovelAI 结算为准）')

    def test_director_web_fit_thresholds_and_encoded_dimensions(self):
        for original, fitted in [((203, 99), (1466, 715)), ((1024, 987), (1043, 1005)),
                                 ((832, 1216), (832, 1216)), ((1024, 988), (1024, 988)),
                                 ((1024, 1536), (1024, 1536)), ((2048, 1536), (2047, 1535)),
                                 ((2048, 2048), (1773, 1773))]:
            with self.subTest(size=original):
                quote = director_quote(*original, 'lineart', ACCOUNT)
                self.assertEqual((quote['width'], quote['height']), original)
                self.assertEqual((quote['input_width'], quote['input_height']), fitted)
                payload = director_payload(encode(Image.new('RGB', original)), 'lineart')
                self.assertEqual((payload['width'], payload['height']), fitted)
                with Image.open(io.BytesIO(base64.b64decode(payload['image']))) as sent:
                    self.assertEqual(sent.size, fitted)

    def test_mask_feather_after_scaling_default_unchanged_and_tiny_stroke_survives(self):
        size = (128, 64)
        mask = b64(Image.frombytes('L', (2, 1), bytes([0, 255])))
        edit = dict(mode='infill', image=b64(Image.new('RGB', size)), mask=mask)
        draft = dict(DEFAULT, image_edit=edit, width=128, height=64, positive='garden')
        self.assertEqual(settings(draft)['mask_feather'], 0)
        self.assertEqual(mask_png(mask, size), mask_png(mask, size, 0))
        sharp = Image.open(io.BytesIO(base64.b64decode(mask_png(mask, size))))
        for radius in (4, 10):
            edit['mask_feather'] = radius
            self.assertEqual(settings(draft)['mask_feather'], radius)
            params = build_request(draft)['parameters']
            self.assertNotIn('mask_feather', params)
            with Image.open(io.BytesIO(base64.b64decode(params['mask']))) as im:
                self.assertEqual(im.tobytes(), sharp.filter(ImageFilter.GaussianBlur(radius)).tobytes())
                self.assertTrue(0 < im.getpixel((63, 32)) < 128)
            tiny = Image.new('L', (512, 256))
            tiny.putpixel((100, 100), 255)
            with Image.open(io.BytesIO(base64.b64decode(mask_png(b64(tiny), size, radius)))) as im:
                self.assertGreaterEqual(im.getpixel((25, 25)), 128)
        for radius in (-1, 1, 4.0, True, '10', None):
            edit['mask_feather'] = radius
            with self.assertRaises(ValueError):
                settings(draft)
            with self.assertRaises(ValueError):
                mask_png(mask, size, radius)


class DirectorApiTests(OfflinePromptTests):
    def setUp(self):
        self.http = self.enterContext(patch('app.open_response', side_effect=AssertionError('unexpected HTTP')))
        self.api = Api(self.enterContext(TemporaryLibrary()))
        self.addCleanup(self.api.close)
        self.enterContext(patch.object(self.api, '_token', return_value='offline'))
        self.account = self.enterContext(patch.object(self.api, 'account', return_value=ACCOUNT))
        self.store = self.api._store
        self.source = fixture(size=(203, 99))[0]
        self.iid = self.store.archive(self.source, '原图', folder='素材')
        self.rid = 'director:' + self.iid

    def test_unknown_balance_refresh_approval_insufficient_and_validation_before_post(self):
        self.assertFalse(self.api.quote_director_tool(self.iid, 'bg-removal')['known'])
        self.account.assert_not_called()
        quote = self.api.quote_director_tool(self.iid, 'bg-removal', True)
        self.assertEqual((quote['balance'], quote['total']), (ACCOUNT['anlas'], 65))
        with patch('image_edit.director_payload') as render:
            self.assertEqual(self.api.run_director_tool(self.iid, 'bg-removal', max_cost=60)['status'],
                             'approval_required')
            self.account.return_value = dict(ACCOUNT, anlas=64)
            self.assertEqual(self.api.run_director_tool(self.iid, 'bg-removal', max_cost=65)['status'],
                             'insufficient')
            render.assert_not_called()
        for cost in (-1, float('nan'), float('inf'), False):
            with self.assertRaises(ValueError):
                self.api.run_director_tool(self.iid, 'sketch', max_cost=cost)
        with self.assertRaises(ValueError):
            self.api.run_director_tool(None, 'sketch')
        with self.assertRaises(ValueError):
            self.api.run_director_tool(self.iid, 'emotion', emotion='not-listed')
        self.http.assert_not_called()

    def test_post_mixed_zip_all_results_unique_inherit_snapshot_lineage_and_filter_no_base64(self):
        rule = dict(validate_workspace_send_filter(None), scene_positive='garden')
        self.api.save_workspace_send_filter('image:' + self.iid, rule)
        source = self.api.image(self.iid)
        sent = director_payload(self.source, 'bg-removal')['image']
        info = PngImagePlugin.PngInfo()
        info.add_text('Comment', json.dumps(dict(image=sent, mask=sent, director_reference_images=[sent])))
        first = encode(Image.new('RGBA', (203, 99), (10, 20, 30, 90)), pnginfo=info)
        raw = io.BytesIO()
        with zipfile.ZipFile(raw, 'w') as archive:
            archive.writestr('ignore.txt', 'not an image')
            archive.writestr('out/cut.PNG', first)
            archive.writestr('out/mask.webp', encode(Image.new('RGB', (79, 42), 'white'), 'WEBP'))
            archive.writestr('mixed.png', first)
        self.http.side_effect = [io.BytesIO(raw.getvalue())]
        result = self.api.run_director_tool(self.iid, 'bg-removal', max_cost=65, keep_all_outputs=True)
        self.assertEqual((result['status'], result['folder'], result['account']), ('generated', '素材', ACCOUNT))
        self.assertEqual(self.account.call_count, 2)
        self.http.assert_called_once()
        request = self.http.call_args.args[0]
        self.assertEqual((request.get_method(), request.full_url), ('POST', URL))
        self.assertEqual(request.get_header('Accept'), 'application/zip')
        self.assertEqual(request.get_header('Authorization'), 'Bearer offline')
        self.assertEqual(json.loads(request.data), dict(req_type='bg-removal', width=1466, height=715, image=sent))
        self.assertEqual(len(result['ids']), 3)
        self.assertEqual(len(set(result['ids'])), 3)
        parents = {item['id']: item['parent_id'] for item in self.api.image_lineages()['images']}
        filters = load_workspace_send_filters(self.store)
        for index, iid in enumerate(result['ids'], 1):
            record = self.api.image(iid)
            snapshot = record['snapshot']
            self.assertEqual(record['folder'], '素材')
            self.assertEqual(record['title'], f'原图 · 去背景 {index}/3')
            self.assertEqual(snapshot['title'], record['title'])
            self.assertEqual(snapshot['director_tool'], 'bg-removal')
            self.assertEqual(parents[iid], self.iid)
            self.assertEqual(filters['image:' + iid], filters['image:' + self.iid])
            for key in ('positive', 'negative', 'characters', 'model', 'seed'):
                self.assertEqual(snapshot[key], source['snapshot'][key])
            meta, size, fmt = read_metadata(Path(record['path']).read_bytes())
            self.assertEqual(fmt, 'PNG')
            self.assertEqual(meta['Desk']['snapshot'], snapshot)
            self.assertEqual(meta['Desk']['lineage']['parent_id'], self.iid)
            self.assertEqual(size, (79, 42) if index == 2 else (203, 99))
            self.assertEqual(size, (snapshot['width'], snapshot['height']))
            self.assertNotIn(sent, json.dumps(meta))
        self.assertNotIn('director_tool', self.api.activate_image_draft(result['ids'][0]))
        self.assertEqual(self.api.image(self.iid)['snapshot'], source['snapshot'])

    def test_local_data_url_and_raw_base64_fit_orientation_no_parent(self):
        exif = Image.Exif()
        exif[274] = 6
        data = encode(Image.new('RGB', (4096, 1024), 'orange'), 'JPEG', exif=exif)
        quote = self.api.quote_director_tool(None, 'emotion', True, data_url(data, 'image/jpeg'))
        self.assertEqual((quote['width'], quote['height']), (1024, 4096))
        self.assertEqual((quote['input_width'], quote['input_height'], quote['total']), (886, 3546, 60))
        self.http.side_effect = [io.BytesIO(image_zip((886, 3546)))]
        result = self.api.run_director_tool(None, 'emotion', '  smile ', 'happy', 3, 60, '表情',
                                            base64.b64encode(data).decode('ascii'))
        payload = json.loads(self.http.call_args.args[0].data)
        sent = payload.pop('image')
        self.assertEqual(payload, dict(req_type='emotion', width=886, height=3546, prompt='happy;;smile', defry=3))
        with Image.open(io.BytesIO(base64.b64decode(sent))) as im:
            self.assertEqual(im.size, (886, 3546))
        iid, = result['ids']
        record = self.api.image(iid)
        self.assertEqual(record['folder'], '表情')
        self.assertNotIn(sent, json.dumps(record['snapshot']))
        self.assertIsNone(read_metadata(Path(record['path']).read_bytes())[0]['Desk']['lineage']['parent_id'])

    def test_legacy_source_parameters_preserve_prompt_but_not_input_pixels(self):
        data = fixture(color='crimson')[0]
        encoded = base64.b64encode(data).decode('ascii')
        snapshot = dict(DEFAULT, positive='red garden', image_edit=dict(mode='infill', image=encoded, mask=encoded),
                        request=dict(parameters=dict(seed=77, image=encoded, mask=encoded,
                                                     director_reference_images=[encoded])))
        source = self.store.archive(data, '旧图', snapshot)
        self.http.side_effect = [io.BytesIO(image_zip((203, 99)))]
        result = self.api.run_director_tool(source, 'lineart', folder='线稿')
        child = self.api.image(result['ids'][0])
        self.assertEqual(child['folder'], '线稿')
        self.assertEqual(child['snapshot']['positive'], 'red garden')
        self.assertEqual(child['snapshot']['request']['parameters'], {'seed': 77})
        self.assertNotIn(encoded, json.dumps(read_metadata(Path(child['path']).read_bytes())[0]))
        self.assertEqual(self.api.image(source)['snapshot']['image_edit']['image'], encoded)

    def test_429_retries_and_rechecks_cost_before_resubmitting(self):
        self.http.side_effect = [locked(), io.BytesIO(image_zip((203, 99)))]
        self.assertEqual(self.api.run_director_tool(self.iid, 'sketch')['status'], 'generated')
        self.assertEqual(self.http.call_count, 2)
        self.assertEqual(self.account.call_count, 3)
        self.http.side_effect = [locked()]
        self.account.side_effect = [ACCOUNT, dict(ACCOUNT, tier=1)]
        self.assertEqual(self.api.run_director_tool(self.iid, 'sketch')['status'], 'approval_required')
        self.assertEqual(self.http.call_count, 3)
        self.assertFalse(self.api._generation_queue.tasks)

    def wait_status(self, status):
        stop = monotonic() + 5
        delay = Event()
        while monotonic() < stop:
            job = self.api.generation_status([self.rid]).get(self.rid)
            if job and job['status'] == status:
                return job
            delay.wait(.005)
        self.fail('director task did not enter ' + status)

    def test_cancel_shared_queue_wait_and_429_retry_without_charging(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            started, release = Event(), Event()
            def hold():
                started.set()
                release.wait(10)
            first = pool.submit(self.api._generation_queue.run, 'offline', 'first', hold)
            try:
                self.assertTrue(started.wait(5))
                job = pool.submit(self.api.run_director_tool, self.iid, 'lineart')
                self.assertEqual(self.wait_status('queued')['position'], 2)
                self.api.cancel_generation([self.rid])
                self.assertEqual(job.result(5)['status'], 'cancelled')
                self.account.assert_not_called()
                self.http.assert_not_called()
            finally:
                release.set()
            first.result(5)
            self.http.side_effect = [locked(30)]
            job = pool.submit(self.api.run_director_tool, self.iid, 'declutter')
            self.wait_status('retrying')
            self.api.cancel_generation([self.rid])
            self.assertEqual(job.result(5)['status'], 'cancelled')
            self.http.assert_called_once()
            self.assertFalse(self.api._generation_queue.tasks)

    def test_late_stop_of_previous_director_request_does_not_cancel_the_next(self):
        self.api.cancel_generation([self.rid + ':first'])
        self.http.side_effect = [io.BytesIO(image_zip((203, 99)))]
        result = self.api.run_director_tool(self.iid, 'sketch', request_id=self.rid + ':second')
        self.assertEqual(result['status'], 'generated')
        self.assertEqual(self.api.run_director_tool(self.iid, 'sketch', request_id=self.rid + ':first')['status'],
                         'cancelled')
        self.http.assert_called_once()

    def test_balance_refresh_failure_preserves_completed_result(self):
        self.http.side_effect = [io.BytesIO(image_zip((203, 99)))]
        self.account.side_effect = [ACCOUNT, OSError('offline')]
        result = self.api.run_director_tool(self.iid, 'colorize')
        self.assertEqual((result['status'], result['balance_error']), ('generated', 'offline'))
        self.assertEqual(len(result['ids']), 1)
        self.http.assert_called_once()

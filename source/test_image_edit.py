"""Offline protocol, billing and gallery round-trips for image editing."""
import base64
import copy
import io
import json
import math
from pathlib import Path
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
import zipfile

from PIL import Image, PngImagePlugin

from app import Api, DEFAULT, PUBLIC_VERSION, build_request, estimate_cost, read_metadata
from generation_queue import GenerationLocked
from image_edit import align_size, director_quote, pick_bg_removal_primary
from send_filter_settings import load_workspace_send_filters, validate_workspace_send_filter
from test_app import OfflinePromptTests, fixture
from test_cost import ACCOUNT
from test_storage_support import TemporaryLibrary


MODELS = ('nai-diffusion-4-5-full', 'nai-diffusion-4-5-curated',
          'nai-diffusion-5-full', 'nai-diffusion-5-curated')
UPSCALE = 'https://image.novelai.net/ai/upscale'


def encode(image, fmt='PNG', **options):
    out = io.BytesIO()
    image.save(out, format=fmt, **options)
    return out.getvalue()


def b64(image):
    return base64.b64encode(encode(image)).decode('ascii')


def image_zip(size, fmt='PNG', comment=None):
    out = io.BytesIO()
    image = Image.new('RGB', size, 'teal')
    info = PngImagePlugin.PngInfo()
    if comment is not None:
        info.add_text('Comment', json.dumps(comment))
    with zipfile.ZipFile(out, 'w') as archive:
        archive.writestr('notes.txt', 'ignore')
        archive.writestr('results/0.' + fmt.lower(), encode(image, fmt, pnginfo=info))
    return out.getvalue()


class ImageEditTests(OfflinePromptTests):
    def setUp(self):
        library = self.enterContext(TemporaryLibrary())
        self.api = Api(library)
        self.store = self.api._store
        self.addCleanup(self.api.close)
        self.enterContext(patch.object(self.api, '_token', return_value='offline'))
        self.http = self.enterContext(patch('app.open_response', side_effect=AssertionError('unexpected HTTP')))
        self.api._account = copy.deepcopy(ACCOUNT)
        self.account = self.enterContext(patch.object(self.api, 'account', return_value=self.api._account))
        self.draft = dict(DEFAULT, positive='garden', negative='fog', seed=42, width=128, height=64,
                          characters=[dict(name='A', positive='blue coat', negative='hat',
                                           centers=[dict(x=.25, y=.5)])])
        self.source = b64(Image.new('RGB', (2433, 109), 'orange'))
        self.mask = b64(Image.frombytes('L', (2, 1), bytes([0, 255])))

    def png(self, value, size):
        raw = base64.b64decode(value, validate=True)
        with Image.open(io.BytesIO(raw)) as im:
            self.assertEqual(im.format, 'PNG')
            self.assertEqual(im.size, size)
            self.assertNotIn('NovelAI Desk', im.info)
            self.assertNotIn('NovelAI-Shang', im.info)
            return im.copy()

    def gallery_source(self, size=(203, 99)):
        data, _ = fixture(size=size)
        iid = self.store.archive(data, '原图', folder='素材')
        rule = dict(validate_workspace_send_filter(None), scene_positive='garden')
        self.api.save_workspace_send_filter('image:' + iid, rule)
        return iid

    def archived(self, result, parent):
        self.assertEqual(result['status'], 'generated')
        iid, = result['ids']
        row, = self.store.run('SELECT snapshot FROM images WHERE id=?', (iid,))
        record = self.api.image(iid)
        path = Path(record['path'])
        self.assertFalse(path.with_suffix('.json').exists())
        metadata, size, fmt = read_metadata(path.read_bytes())
        self.assertEqual(fmt, 'PNG')
        self.assertEqual(metadata['Desk']['snapshot'], json.loads(row['snapshot']))
        self.assertEqual(metadata['Desk']['snapshot'], record['snapshot'])
        self.assertEqual(metadata['Desk']['lineage']['parent_id'], parent)
        parents = {item['id']: item['parent_id'] for item in self.api.image_lineages()['images']}
        self.assertEqual(parents[iid], parent)
        if parent:
            rules = load_workspace_send_filters(self.store)
            self.assertEqual(rules['image:' + iid], rules['image:' + parent])
        self.assertEqual((record['snapshot']['width'], record['snapshot']['height']), size)
        return record

    def test_text_request_and_pricing_unchanged_when_disabled(self):
        request = build_request(self.draft)
        quote = estimate_cost(self.draft, ACCOUNT)
        for mode in (None, '', 'generate'):
            draft = dict(self.draft, image_edit=dict(mode=mode, image='ignored', strength=0))
            self.assertEqual(build_request(draft), request)
            self.assertEqual(estimate_cost(draft, ACCOUNT), quote)

    def test_alignment_and_gallery_preview_keep_original_dimensions(self):
        for size, expected in [((1, 1), (64, 64)), ((1000, 1500), (1024, 1472)),
                               ((3001, 1440), (2048, 1472)), ((832, 1216), (832, 1216))]:
            self.assertEqual(align_size(*size), expected)
        value = self.api.image_edit_source(self.gallery_source((3001, 147)))
        self.assertEqual((value['width'], value['height']), (3001, 147))
        self.assertEqual((value['output_width'], value['output_height']), (2048, 128))
        self.assertTrue(value['src'].startswith('data:image/png;base64,'))

    def test_img2img_preserves_every_generation_parameter_and_reference(self):
        ref = self.api.precise_reference_from_image(self.gallery_source())
        draft = dict(self.draft, precise_references=[ref], model=MODELS[2])
        expected = build_request(draft, reference_root=self.store.root)
        expected['action'] = 'img2img'
        self.assertEqual(len(expected['parameters']['director_reference_images']), 1)
        self.assertEqual(expected['parameters']['params_version'], 3)
        for overrides, values in [({}, (.7, 0., 42)),
                                  (dict(strength=.99, noise=.99, extra_noise_seed=0), (.99, .99, 0))]:
            edit = dict(mode='img2img', image=self.source, **overrides)
            request = build_request(dict(draft, image_edit=edit), reference_root=self.store.root)
            im = self.png(request['parameters'].pop('image'), (128, 64))
            self.assertEqual(im.convert('RGB').getpixel((50, 30)), (255, 165, 0))
            expected['parameters'].update(strength=values[0], noise=values[1], extra_noise_seed=values[2])
            self.assertEqual(request, expected)

    def test_infill_model_map_binary_mask_direction_and_default_seed(self):
        edit = dict(mode='infill', image=self.source, mask=self.mask)
        for model in MODELS:
            with self.subTest(model=model):
                draft = dict(self.draft, model=model, seed='', image_edit=edit)
                request = build_request(draft)
                self.assertEqual(request['action'], 'infill')
                self.assertEqual(request['model'], model + '-inpainting')
                params = request['parameters']
                self.assertEqual(params['extra_noise_seed'], params['seed'])
                self.assertEqual(params['noise'], 0.)
                self.assertEqual(params['strength'], 1.)
                self.assertEqual(params['inpaintImg2ImgStrength'], 1.)
                self.assertNotIn('img2img', params)
                self.assertIs(params['add_original_image'], True)
                self.png(params['image'], (128, 64))
                mask = self.png(params['mask'], (128, 64)).convert('L')
                self.assertEqual(mask.tobytes(), (bytes(64) + bytes([255]) * 64) * 64)
        edit.update(inpaintImg2ImgStrength=.6, noise=.3, add_original_image=False)
        params = build_request(dict(self.draft, image_edit=edit))['parameters']
        self.assertEqual(params['strength'], params['inpaintImg2ImgStrength'])
        self.assertEqual(params['img2img'], dict(strength=.6, color_correct=True, noise=.3,
                                                 extra_noise_seed=params['seed']))
        for model in MODELS:
            draft = dict(self.draft, model=model, image_edit=dict(edit, noise=0))
            partial = build_request(draft)['parameters']
            self.assertEqual(partial['img2img'], dict(strength=.6, color_correct=True))
        self.assertEqual((params['strength'], params['noise']), (.6, .3))
        self.assertIs(params['add_original_image'], False)

    def test_empty_mask_rejected_before_billing_and_one_white_pixel_accepted(self):
        mask = Image.new('L', (128, 64))
        edit = dict(mode='infill', image=self.source, mask=b64(mask))
        draft = dict(self.draft, image_edit=edit)
        with self.assertRaisesRegex(ValueError, '请先在画布上涂抹需要重绘的区域'):
            self.api.generate(draft, 100)
        self.account.assert_not_called()
        mask.putpixel((50, 20), 255)
        edit['mask'] = b64(mask)
        value = build_request(draft)['parameters']['mask']
        self.assertEqual(self.png(value, mask.size).convert('L').tobytes(), mask.tobytes())
        tiny = Image.new('L', (2048, 1024))
        tiny.putpixel((0, 0), 255)
        edit['mask'] = b64(tiny)
        scaled = self.png(build_request(draft)['parameters']['mask'], (128, 64))
        self.assertEqual(scaled.getbbox(), (0, 0, 1, 1))

    def test_mask_binarizes_anti_aliasing_and_excludes_transparent_pixels(self):
        image = Image.new('RGBA', (4, 1))
        image.putdata([(255, 255, 255, 0), (40, 40, 40, 255), (210, 210, 210, 255), (255, 255, 255, 255)])
        edit = dict(mode='infill', image=self.source, mask=b64(image))
        params = build_request(dict(self.draft, image_edit=edit))['parameters']
        mask = self.png(params['mask'], (128, 64))
        self.assertEqual(mask.mode, 'L')
        self.assertEqual(mask.tobytes(), (bytes(64) + bytes([255]) * 64) * 64)

    def test_out_of_range_inputs_rejected_before_submission(self):
        for mode, field, value in [('img2img', 'strength', 1.), ('img2img', 'strength', 0),
                                   ('infill', 'strength', 1.01), ('infill', 'noise', -.01),
                                   ('img2img', 'noise', 1.), ('infill', 'add_original_image', 'false'),
                                   ('img2img', 'extra_noise_seed', 2**32)]:
            edit = dict(mode=mode, image=self.source, mask=self.mask)
            edit[field] = value
            with self.subTest(mode=mode, field=field, value=value), self.assertRaises(ValueError):
                build_request(dict(self.draft, image_edit=edit))

    def test_edit_prices_use_strength_before_rounding_even_on_opus(self):
        ref = self.api.precise_reference_from_image(self.gallery_source())
        for model in MODELS:
            for mode, label, default in [('img2img', '图生图', .7), ('infill', '局部重绘', 1.)]:
                for strength in (None, .01, .55, .99):
                    edit = dict(mode=mode)
                    if strength is not None:
                        edit['strength'] = strength
                    draft = dict(self.draft, model=model, width=832, height=1216, steps=28,
                                 image_edit=edit, count=3)
                    amount = default if strength is None else strength
                    # 832 x 1216 at 28 steps costs 20 before V5 and strength multipliers.
                    base = max(math.ceil(20 * (1.5 if model.startswith('nai-diffusion-5-') else 1) * amount), 2)
                    for refs in ([], [ref]):
                        with self.subTest(model=model, mode=mode, amount=amount, refs=len(refs)):
                            cost = base + 5 * len(refs)
                            quote = estimate_cost(dict(draft, precise_references=refs), ACCOUNT)
                            self.assertEqual(quote['mode'], 'paid')
                            self.assertIn(label, quote['reason'])
                            self.assertIn(f'{amount:.2f}', quote['reason'])
                            self.assertEqual(quote['paid_per_image'], cost)
                            self.assertEqual(quote['per_image'], cost)
                            self.assertEqual(quote['total'], cost * 3)
        self.assertFalse(estimate_cost(draft, None)['known'])

    def test_v5_odd_base_does_not_round_up_twice(self):
        # At 26 steps: ceil(19 * 1.5 * .7) = 20, not ceil(ceil(19 * 1.5) * .7) = 21.
        edit = dict(mode='img2img', strength=.7)
        draft = dict(DEFAULT, model=MODELS[2], steps=26, image_edit=edit)
        for tier in (1, 3):
            self.assertEqual(estimate_cost(draft, dict(ACCOUNT, tier=tier))['total'], 20)

    def test_gallery_infill_inherits_source_not_active_preview_and_drops_large_fields(self):
        parent = self.gallery_source()
        other = self.store.archive(fixture(color='white')[0], '当前预览')
        ref = self.api.precise_reference_from_image(other)
        edit = dict(mode='infill', source_image_id=parent, mask=self.mask,
                    strength=.8, noise=.13, add_original_image=False)
        draft = dict(self.draft, image_edit=edit, precise_references=[ref])
        original = copy.deepcopy(draft)
        with patch.object(self.api, '_request', return_value=image_zip((128, 64))) as post:
            self.assertEqual(self.api.generate(draft, 0)['status'], 'approval_required')
            post.assert_not_called()
            result = self.api.generate(draft, 7, source_image_id=other)
        self.assertEqual(draft, original)
        post.assert_called_once()
        url, payload = post.call_args.args[:2]
        self.assertEqual(url, 'https://image.novelai.net/ai/generate-image')
        params = payload['parameters']
        self.png(params['image'], (128, 64))
        self.png(params['mask'], (128, 64))
        record = self.archived(result, parent)
        snapshot = record['snapshot']
        for key in ('mode', 'source_image_id', 'strength', 'noise', 'add_original_image'):
            self.assertEqual(snapshot['image_edit'][key], edit[key])
        for key in ('image', 'mask', 'director_reference_images'):
            self.assertNotIn(key, snapshot['request']['parameters'])
            self.assertNotIn(key, snapshot['image_edit'])
        persisted = json.dumps([record['metadata'], snapshot, self.api.revision(self.api.revisions()[0]['id'])])
        for value in (self.mask, params['image'], params['mask'], params['director_reference_images'][0]):
            self.assertNotIn(value, persisted)

    def test_local_source_does_not_leak_to_revisions_or_snapshot(self):
        edit = dict(mode='img2img', image=self.source)
        comment = dict(image=self.source, mask=self.mask, director_reference_images=[self.source], seed=42)
        with patch.object(self.api, '_request', return_value=image_zip((128, 64), comment=comment)):
            result = self.api.generate(dict(self.draft, image_edit=edit), 2)
        record = self.archived(result, None)
        self.assertEqual(record['metadata']['Comment'], dict(seed=42))
        metadata = read_metadata(Path(record['path']).read_bytes())[0]
        self.assertNotIn(self.source, json.dumps(metadata))
        self.assertNotIn(self.mask, json.dumps(metadata))
        self.assertNotIn(self.source, json.dumps(record['snapshot']))
        self.assertNotIn(self.source, json.dumps(self.api.revision(self.api.revisions()[0]['id'])))

    def test_repeated_pixels_do_not_move_or_reparent_an_older_edit(self):
        first, second = self.gallery_source(), self.gallery_source((240, 120))
        ids = []
        with patch.object(self.api, '_request', return_value=image_zip((128, 64))):
            for parent, folder in [(first, '甲'), (second, '乙')]:
                draft = dict(self.draft, image_edit=dict(mode='img2img', source_image_id=parent))
                result = self.api.generate(draft, 2, destination={'folder': folder})
                record = self.archived(result, parent)
                ids.append(record['id'])
                restored = self.api.activate_image_draft(record['id'])
                self.assertNotIn('image_edit', restored)
                self.assertEqual(build_request(restored)['action'], 'generate')
        self.assertNotEqual(*ids)
        self.assertEqual([self.api.image_folder(iid) for iid in ids], ['甲', '乙'])

    def test_rotated_gallery_dimensions_and_legacy_inputs_removed_only_on_child(self):
        exif = Image.Exif()
        exif[274] = 6
        data = encode(Image.new('RGB', (192, 128), 'olive'), exif=exif)
        snapshot = dict(self.draft, image_edit=dict(mode='infill', image=self.source, mask=self.mask),
                        request=dict(parameters=dict(seed=42, image=self.source,
                                                     director_reference_images=[self.source])))
        iid = self.store.archive(data, '原图', snapshot)
        self.api.save_workspace_send_filter('image:' + iid, dict(validate_workspace_send_filter(None), scene_positive='garden'))
        preview = self.api.image_edit_source(iid)
        self.assertEqual((preview['output_width'], preview['output_height']), (128, 192))
        quote = self.api.quote_upscale(iid)
        self.assertEqual((quote['output_width'], quote['output_height']), (256, 384))
        self.http.side_effect = [io.BytesIO(image_zip((256, 384)))]
        result = self.api.upscale_image(iid, 2, 1)
        self.png(json.loads(self.http.call_args.args[0].data)['image'], (128, 192))
        child = self.archived(result, iid)
        self.assertEqual(child['snapshot']['request']['parameters'], dict(seed=42))
        self.assertNotIn(self.source, json.dumps(child['metadata']))
        self.assertNotIn(self.mask, json.dumps(child['snapshot']))
        self.assertEqual(self.api.image(iid)['snapshot']['image_edit'], snapshot['image_edit'])

    def test_upscale_late_cancel_is_scoped_to_one_submission(self):
        iid = self.gallery_source()
        rid = 'upscale:' + iid
        self.api.cancel_generation([rid + ':first'])
        self.http.side_effect = [io.BytesIO(image_zip((406, 198)))]
        self.archived(self.api.upscale_image(iid, 2, 1, request_id=rid + ':second'), iid)
        self.assertEqual(self.api.upscale_image(iid, 2, 1, request_id=rid + ':first')['status'], 'cancelled')
        self.http.assert_called_once()

    def test_pre_and_post_charge_malformed_subscription_no_resend(self):
        iid = self.gallery_source()
        self.account.side_effect = lambda token: Api.account(self.api, token)
        valid = dict(active=True, tier=3, trainingStepsLeft=dict(fixedTrainingStepsLeft=10, purchasedTrainingSteps=5))
        for bad in (b'{}', b'not JSON', b'{"tier":3,"active":true}', json.dumps(dict(valid, usage={})).encode()):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, 'NovelAI'):
                self.http.side_effect = [io.BytesIO(bad)]
                self.api.upscale_image(iid, 2, 1)
        self.http.reset_mock()
        self.http.side_effect = [io.BytesIO(json.dumps(valid).encode()), io.BytesIO(image_zip((406, 198))),
                                 io.BytesIO(b'{"tier":3,"active":true}')]
        result = self.api.upscale_image(iid, 2, 1)
        self.assertIn('余额信息不完整', result['balance_error'])
        self.assertEqual([call.args[0].get_method() for call in self.http.call_args_list], ['GET', 'POST', 'GET'])
        self.archived(result, iid)

    def test_http_errors_explain_status_without_repeating_image_or_echoing_token(self):
        iid = self.gallery_source()
        for code, hint in [(400, '参数'), (401, '授权'), (402, '点数不足'), (403, '权限'),
                           (404, '接口'), (429, '频繁')]:
            with self.subTest(code=code):
                self.http.reset_mock()
                self.http.side_effect = [HTTPError(UPSCALE, code, 'error', {},
                                                  io.BytesIO(b'{"message":"failure offline"}'))]
                with self.assertRaisesRegex(RuntimeError, 'NovelAI ' + str(code)) as raised:
                    self.api.upscale_image(iid, 2, 1)
                self.assertIn(hint, str(raised.exception))
                self.assertNotIn('offline', str(raised.exception))
                self.http.assert_called_once()

    def test_director_budget_modes_opus_prices_and_pixel_cap(self):
        for tool in ('lineart', 'sketch', 'colorize', 'emotion', 'declutter', 'bg-removal'):
            with self.subTest(tool=tool):
                original = director_quote(1920, 1088, tool, ACCOUNT)
                saver = director_quote(1920, 1088, tool, ACCOUNT, budget_mode='saver')
                prices = (125, 65) if tool == 'bg-removal' else (40, 0)
                self.assertEqual((original['budget_mode'], saver['budget_mode']), ('original', 'saver'))
                self.assertEqual((original['input_width'], original['input_height']), (1920, 1088))
                self.assertEqual((saver['input_width'], saver['input_height']), (1360, 770))
                self.assertEqual((original['total'], saver['total']), prices)
                for quote in (original, saver):
                    self.assertEqual((quote['original_total'], quote['saver_total']), prices)
        for size in ((1024, 1024), (1025, 1024), (1088, 1920), (2048, 4096), (333, 243)):
            quote = director_quote(*size, 'sketch', ACCOUNT, budget_mode='saver')
            self.assertLessEqual(quote['input_width'] * quote['input_height'], 1_048_576)
            self.assertEqual(quote['total'], 0)
        for account in (dict(ACCOUNT, tier=2), dict(ACCOUNT, active=False), None):
            self.assertEqual(director_quote(1920, 1088, 'emotion', account, 'saver')['total'], 20)
        with self.assertRaisesRegex(ValueError, '档位'):
            director_quote(1920, 1088, 'emotion', ACCOUNT, 'other')

    def test_bg_removal_selects_color_cutout_then_alpha_then_first(self):
        original = ('source.png', encode(Image.new('RGB', (2, 1), 'orange')))
        mask = Image.new('RGBA', (2, 1), 'white')
        mask.putpixel((0, 0), (0, 0, 0, 0))
        gray = ('mask.png', encode(mask))
        mask.putpixel((1, 0), (20, 90, 90, 255))
        cutout = ('result.png', encode(mask))
        opaque = ('opaque.png', encode(Image.new('RGBA', (2, 1), 'orange')))
        self.assertEqual(pick_bg_removal_primary([gray, original, cutout]), cutout)
        self.assertEqual(pick_bg_removal_primary([opaque, gray, cutout]), cutout)
        self.assertEqual(pick_bg_removal_primary([original, gray, opaque]), gray)
        self.assertEqual(pick_bg_removal_primary([original, ('other.png', original[1])]), original)

    def test_director_saver_sends_fitted_png_and_archives_selected_layers(self):
        iid = self.gallery_source((1920, 1088))
        quote = self.api.quote_director_tool(iid, 'bg-removal', True, budget_mode='saver')
        self.assertEqual((quote['total'], quote['original_total']), (65, 125))
        self.assertEqual(self.api.run_director_tool(iid, 'bg-removal', max_cost=65)['status'], 'approval_required')
        self.http.assert_not_called()
        out = io.BytesIO()
        size = quote['input_width'], quote['input_height']
        foreground = Image.new('RGBA', size, 'teal')
        foreground.putpixel((0, 0), (0, 0, 0, 0))
        with zipfile.ZipFile(out, 'w') as archive:
            archive.writestr('original.png', encode(foreground.convert('RGB')))
            archive.writestr('layer.png', encode(foreground))
            archive.writestr('mask.png', encode(foreground.getchannel('A')))
        self.http.side_effect = [io.BytesIO(out.getvalue()) for _ in range(3)]
        result = self.api.run_director_tool(iid, 'bg-removal', max_cost=65, budget_mode='saver')
        sent = json.loads(self.http.call_args.args[0].data)
        self.assertEqual((sent['width'], sent['height']), size)
        self.png(sent['image'], size)
        record = self.archived(result, iid)
        self.assertEqual(record['title'], '原图 · 一键去背景')
        with Image.open(record['path']) as saved:
            self.assertEqual(saved.getpixel((0, 0)), (0, 0, 0, 0))
            self.assertEqual(saved.getpixel((1, 0)), (0, 128, 128, 255))
        for tool, keep in (('bg-removal', True), ('lineart', False)):
            result = self.api.run_director_tool(iid, tool, max_cost=65, budget_mode='saver', keep_all_outputs=keep)
            self.assertEqual(len(set(result['ids'])), 3)
            for index, image_id in enumerate(result['ids'], 1):
                self.assertTrue(self.api.image(image_id)['title'].endswith(f' {index}/3'))

    def test_upscale_prices_and_standard_inputs(self):
        for size in [(640, 640), (641, 640), (1024, 640), (1024, 641), (1024, 768),
                     (1024, 769), (832, 1216), (1216, 832), (1024, 1024)]:
            iid = self.gallery_source(size)
            for tier, active in [(1, True), (3, True), (3, False)]:
                self.api._account.update(tier=tier, active=active)
                with self.subTest(size=size, tier=tier, active=active):
                    quote = self.api.quote_upscale(iid)
                    self.assertTrue(quote['known'])
                    self.assertFalse(quote['exceeds_limit'])
                    self.assertEqual((quote['input_width'], quote['input_height']), size)
                    self.assertEqual((quote['output_width'], quote['output_height']), tuple(d * 2 for d in size))
                    self.assertEqual(quote['scale'], 2)
                    self.assertEqual(quote['total'], 1)
                    self.assertEqual(quote['balance'], ACCOUNT['anlas'])
                    self.assertIn('最终以 NovelAI 结算为准', quote['reason'])
        self.account.assert_not_called()

    def test_upscale_unknown_balance_refresh_and_approval_guards(self):
        iid = self.gallery_source((832, 1216))
        self.api._account = None
        self.assertFalse(self.api.quote_upscale(iid)['known'])
        self.account.assert_not_called()
        self.assertEqual(self.api.quote_upscale(iid, refresh=True)['total'], 1)
        self.account.assert_called_once()
        self.assertEqual(self.api.upscale_image(iid, max_cost=0)['status'], 'approval_required')
        self.account.return_value = dict(ACCOUNT, anlas=0)
        self.assertEqual(self.api.upscale_image(iid, max_cost=1)['status'], 'insufficient')
        for fields in (dict(scale=4), dict(scale=3), dict(max_cost=-1), dict(max_cost=float('nan')), dict(max_cost=True)):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                self.api.upscale_image(iid, **fields)
        self.http.assert_not_called()

    def test_upscale_request_headers_png_and_webp_archive_inherit_actual_size_and_folder(self):
        iid = self.gallery_source((529, 241))
        original = self.api.image(iid)['snapshot']
        for fmt in ('PNG', 'WEBP'):
            with self.subTest(fmt=fmt):
                size = (1058, 482)
                self.http.side_effect = [io.BytesIO(image_zip(size, fmt))]
                self.account.reset_mock()
                self.http.reset_mock()
                result = self.api.upscale_image(iid, max_cost=1)
                self.http.assert_called_once()
                self.assertGreaterEqual(self.account.call_count, 2)
                request = self.http.call_args.args[0]
                self.assertEqual(request.get_method(), 'POST')
                self.assertEqual(request.full_url, UPSCALE)
                self.assertEqual(request.get_header('Authorization'), 'Bearer offline')
                self.assertEqual(request.get_header('Content-type'), 'application/json')
                self.assertEqual(request.get_header('Accept'), 'application/zip')
                self.assertEqual(request.get_header('User-agent'), 'NovelAI-Shang/' + PUBLIC_VERSION)
                payload = json.loads(request.data)
                self.png(payload.pop('image'), (529, 241))
                self.assertEqual(payload, dict(model='nai-diffusion-5-curated', declared_blur_sigma=0))
                record = self.archived(result, iid)
                self.assertEqual(record['folder'], '素材')
                self.assertTrue(record['title'].endswith('· 2×放大'))
                snapshot = record['snapshot']
                self.assertEqual(snapshot['upscaled_from'], iid)
                self.assertEqual(snapshot['upscale_scale'], 2)
                self.assertEqual((snapshot['width'], snapshot['height']), size)
                restored = self.api.activate_image_draft(record['id'])
                self.assertNotIn('upscaled_from', restored)
                self.assertEqual((restored['width'], restored['height']), align_size(*size))
                for field in ('positive', 'negative', 'characters', 'seed', 'model'):
                    self.assertEqual(snapshot[field], original[field])

    def test_large_upscale_needs_explicit_fit_and_uses_quoted_dimensions(self):
        iid = self.gallery_source((2077, 1039))
        q = self.api.quote_upscale(iid, 2)
        self.assertTrue(q['exceeds_limit'])
        self.assertEqual((q['width'], q['height']), (2077, 1039))
        w, h = q['input_width'], q['input_height']
        self.assertLessEqual(w * h, 1048576)
        self.assertAlmostEqual(w / h, 2077 / 1039, delta=.004)
        self.assertEqual(q['total'], 1)
        with patch.object(self.api, '_request', return_value=image_zip((w * 2, h * 2))) as post:
            self.assertEqual(self.api.upscale_image(iid, 2, 1)['status'], 'fit_required')
            post.assert_not_called()
            result = self.api.upscale_image(iid, 2, 1, '放大', fit_limit=True)
        post.assert_called_once()
        payload = post.call_args.args[1]
        self.assertEqual(set(payload), {'image', 'model', 'declared_blur_sigma'})
        self.png(payload['image'], (w, h))
        self.assertEqual(self.archived(result, iid)['folder'], '放大')

    def test_upscale_429_lock_retries_in_shared_queue_and_rechecks_balance(self):
        iid = self.gallery_source((832, 1216))
        busy = HTTPError(UPSCALE, 429, 'busy', {'Retry-After': '0'},
                         io.BytesIO(b'{"message":"Concurrent generation is locked."}'))
        self.http.side_effect = [busy]
        self.account.side_effect = [ACCOUNT, dict(ACCOUNT, anlas=0)]
        result = self.api.upscale_image(iid, max_cost=1)
        self.assertEqual(result['status'], 'insufficient')
        self.http.assert_called_once()
        self.assertEqual(self.account.call_count, 2)
        self.assertFalse(self.api._generation_queue.tasks)

    def test_upscale_cancellation_stops_lock_retry(self):
        iid = self.gallery_source()

        def cancel(*args, **kwargs):
            self.assertIn('upscale:' + iid, self.api._generation_queue.tasks)
            self.api.cancel_generation(['upscale:' + iid])
            raise GenerationLocked('busy', 0)

        with patch.object(self.api, '_request', side_effect=cancel) as post:
            self.assertEqual(self.api.upscale_image(iid, max_cost=1)['status'], 'cancelled')
        post.assert_called_once()
        self.assertFalse(self.api._generation_queue.tasks)

    def test_failed_post_charge_balance_refresh_keeps_original_success_without_resending(self):
        iid = self.gallery_source((64, 64))
        self.account.side_effect = [ACCOUNT, OSError('offline')]
        with patch.object(self.api, '_request', return_value=image_zip((128, 128))) as post:
            result = self.api.upscale_image(iid, max_cost=1)
        post.assert_called_once()
        self.assertIn('offline', result['balance_error'])
        self.archived(result, iid)


if __name__ == '__main__':
    unittest.main()

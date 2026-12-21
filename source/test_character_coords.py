"""Offline checks for precise positions, local edits and both V4 captions."""
import copy
import io
import json

from PIL import Image, PngImagePlugin

import app
import gallery_png
from test_app import OfflinePromptTests, check_ui, fixture
from test_storage_support import TemporaryLibrary


class CharacterCoordsTests(OfflinePromptTests):
    def setUp(self):
        self.points = [{'x': .23, 'y': .67}, {'x': .123456789012345, 'y': 1}, {'x': 0, 'y': .4}]
        self.draft = dict(app.DEFAULT, use_coords=True, positive='city', seed=19, characters=[
            dict(name='甲', positive='smile', negative='hat', centers=self.points),
            dict(name='乙', positive='coat', negative='rain')])

    def assert_captions(self, params, enabled):
        for field in ('v4_prompt', 'v4_negative_prompt'):
            self.assertIs(params[field]['use_coords'], enabled)
            people = params[field]['caption']['char_captions']
            self.assertEqual([c['centers'] for c in people], [self.points, [{'x': .5, 'y': .5}]])

    def test_models_defaults_and_no_mutation(self):
        self.assertIs(app.DEFAULT['use_coords'], False)
        for model in app.MODELS:
            draft = dict(self.draft, model=model)
            before = copy.deepcopy(draft)
            self.assert_captions(app.build_request(draft)['parameters'], True)
            self.assertEqual(draft, before)
            del draft['use_coords']
            self.assert_captions(app.build_request(draft)['parameters'], False)

    def test_invalid_coords_even_when_auto(self):
        for value in (1, 0, 'false', None, [], {}):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, 'use_coords'):
                app.build_request(dict(self.draft, use_coords=value))
        for bad in (None, {}, [], 'C3', [1], [{}], [{'x': 0}],
                    *[[self.points[0], {'x': value, 'y': .5}]
                      for value in (-.01, 1.01, float('nan'), float('inf'), True, '0.4', None)],
                    [{'x': 1, 'y': -1}]):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, 'centers'):
                self.draft['characters'][0]['centers'] = bad
                app.build_request(dict(self.draft, use_coords=False))

    def test_external_and_desk_png_round_trip(self):
        _, comment = fixture()
        comment['v4_prompt']['use_coords'] = True
        people = comment['v4_prompt']['caption']['char_captions']
        people[0]['centers'] = self.points
        del people[1]['centers']
        info = PngImagePlugin.PngInfo()
        info.add_text('Comment', json.dumps(comment))
        image = io.BytesIO()
        Image.new('RGB', (64, 64), 'blue').save(image, 'PNG', pnginfo=info)
        original = image.getvalue()
        meta, size, _ = app.read_metadata(original)
        draft = app.draft_from_metadata(meta, size)
        self.assertIs(draft['use_coords'], True)
        self.assertEqual(draft['characters'][0]['centers'], self.points)
        for manual in (True, False):
            edited = dict(draft, use_coords=manual)
            desk = dict(metadata=meta, title='站位', snapshot=draft, draft=edited)
            data = gallery_png.encode(original, desk, app.DEFAULT)
            gallery_png.check_png(data, desk, app.DEFAULT, original=original)
            decoded, size, _ = app.read_metadata(data)
            self.assert_captions(decoded['Comment'], manual)
            for record in (decoded, {'Comment': decoded['Comment']}):
                restored = app.draft_from_metadata(record, size)
                self.assertIs(restored['use_coords'], manual)
                self.assert_captions(app.build_request(restored)['parameters'], manual)

    def test_old_and_new_documents(self):
        with TemporaryLibrary() as root:
            api = app.Api(root)
            self.assertIs(api.new_draft('blank', self.draft)['draft']['use_coords'], False)
            self.assertIs(api.new_draft('copy', self.draft)['draft']['use_coords'], True)
            del self.draft['use_coords']
            self.assertIs(api.new_draft('copy', self.draft)['draft']['use_coords'], False)
            project = api.create_workflow('旧画稿', self.draft)
            del project['scenes'][0]['parameters']['use_coords']
            restored = app.compose_workflow(project, project['active'])
            self.assert_captions(app.build_request(restored)['parameters'], False)

    def test_ai_reorder_rename_add_and_ignore_reply_coordinates(self):
        check_ui(self, """
  const a=[{x:.23,y:.67},{x:.7,y:.3}], b=[{x:0,y:1}];
  const current=ensurePromptCores({model:'nai-diffusion-5-full',use_coords:true,
    positive:'night',negative:'',characters:[a,b].map((centers,i)=>({
      ...newPromptCharacter('name'+i),centers,positive:'coat'}))});
  const original=clone(current);
  const reply={positive:'rain',negative:'',use_coords:false,
    characters:[1,0,null].map((source_index,i)=>({
      source_index,name:'renamed'+i,positive:'pose '+i,negative:'',centers:[{x:1,y:1}]}))};
  const next=planChatReplacement(reply,current,null,{enabled:false},null,true).draft;
  assert.equal(next.use_coords,true);
  // mapOutboundCharacters orders surviving slots by their original source_index.
  assert.deepEqual(next.characters.map(c=>[c.positive,c.centers]),[
    ['pose 1',a],['pose 0',b],['pose 2',[{x:.5,y:.5}]]]);
  assert.deepEqual(current,original);
""", 'send-filter.js', 'prompt-import.js', 'prompt-chunks.js', 'prompt-core.js', 'chatgpt.js')

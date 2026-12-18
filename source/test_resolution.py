import copy
from html.parser import HTMLParser
import io
from pathlib import Path
from test_storage_support import TemporaryLibrary
import unittest

from PIL import Image
from app import Api, DEFAULT, MODELS, build_request, draft_from_metadata, estimate_cost, read_metadata
from test_app import OfflinePromptTests


EXPECTED = {'正常':[(832,1216),(1216,832),(1024,1024)],
            '大图':[(1024,1536),(1536,1024),(1472,1472)],
            '壁纸':[(1088,1920),(1920,1088)],
            '小图':[(512,768),(768,512),(640,640)]}
ACCOUNT = {'tier':3,'active':True,'anlas':1872,'usage':{'isNegative':False,'percent':100,'purchasedPercent':0}}


class ResolutionParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.active = False
        self.groups = {}

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'select' and attrs.get('id') == 'size': self.active = True
        if not self.active: return
        if tag == 'optgroup':
            self.group = attrs['label']
            self.groups[self.group] = []
        if tag == 'option' and attrs['value'] != 'custom':
            self.groups[self.group].append(tuple(map(int,attrs['value'].split(','))))

    def handle_endtag(self, tag):
        if tag == 'select': self.active = False


class ResolutionTests(OfflinePromptTests):
    def test_all_eleven_presets_match_live_web_ui(self):
        parser = ResolutionParser()
        parser.feed((Path(__file__).parent / 'ui/index.html').read_text('utf-8'))
        self.assertEqual(parser.groups,EXPECTED)
        self.assertEqual(sum(map(len,parser.groups.values())),11)

    def test_every_preset_passes_each_model_payload_unchanged(self):
        for model in MODELS:
            for group, sizes in EXPECTED.items():
                for width,height in sizes:
                    with self.subTest(model=model,group=group,size=(width,height)):
                        draft = dict(copy.deepcopy(DEFAULT),positive='fixture',model=model,width=width,height=height,seed=42)
                        parameters = build_request(draft)['parameters']
                        self.assertEqual((parameters['width'],parameters['height']),(width,height))
                        self.assertEqual(parameters['n_samples'],1)

    def test_free_and_paid_preset_categories(self):
        for model in MODELS:
            for group,sizes in EXPECTED.items():
                for width,height in sizes:
                    with self.subTest(model=model,group=group,size=(width,height)):
                        draft = dict(copy.deepcopy(DEFAULT),model=model,width=width,height=height,count=3)
                        quote = estimate_cost(draft,ACCOUNT)
                        self.assertEqual(quote['total'],quote['per_image']*3)
                        self.assertEqual(quote['total']==0,group in ['正常','小图'])
                        swapped = estimate_cost(dict(draft,width=height,height=width),ACCOUNT)
                        self.assertEqual(swapped['total'],quote['total'])

    def test_every_step_and_preset_can_be_quoted(self):
        for model in MODELS:
            for sizes in EXPECTED.values():
                for width,height in sizes:
                    previous = 0
                    for steps in range(1,51):
                        quote = estimate_cost(dict(DEFAULT,model=model,width=width,height=height,steps=steps),ACCOUNT)
                        self.assertTrue(quote['known'])
                        self.assertGreaterEqual(quote['total'],previous)
                        previous = quote['total']

    def test_wallpaper_png_restores_width_height_and_all_prompts(self):
        draft = dict(copy.deepcopy(DEFAULT),width=1920,height=1088,positive='watercolor, garden',negative='text',seed=0)
        output = io.BytesIO()
        Image.new('RGB',(1920,1088),'#334966').save(output,format='PNG')
        with TemporaryLibrary() as directory:
            api = Api(directory)
            iid = api._store.archive(output.getvalue(),'wallpaper fixture',draft)
            record = api.image(iid)
            metadata,size,_ = read_metadata(Path(record['path']).read_bytes())
            self.assertEqual(size,(1920,1088))
            self.assertEqual(draft_from_metadata(metadata,size),draft)
            self.assertEqual(build_request(draft_from_metadata(metadata,size)),build_request(draft))

    def test_missing_original_keeps_record_and_parameters_accessible(self):
        draft=dict(copy.deepcopy(DEFAULT),width=1920,height=1088,positive='preserved fixture',negative='text',seed=42)
        output=io.BytesIO()
        Image.new('RGB',(64,64),'#334966').save(output,format='PNG')
        with TemporaryLibrary() as directory:
            api=Api(directory)
            iid=api._store.archive(output.getvalue(),'missing fixture',draft)
            present=api.image(iid)
            self.assertFalse(present['missing'])
            Path(present['path']).unlink()
            missing=api.image(iid)
            self.assertTrue(missing['missing'])
            self.assertIsNone(missing['image'])
            self.assertEqual(missing['snapshot'],draft)
            self.assertEqual(missing['metadata'],present['metadata'])
            self.assertEqual(len(api.images('',False)),1)


if __name__ == '__main__': unittest.main(verbosity=2)

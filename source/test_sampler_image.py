import copy
from html.parser import HTMLParser
import io
from pathlib import Path
from test_storage_support import TemporaryLibrary
import unittest
from unittest.mock import patch

from PIL import Image
from app import Api, DEFAULT, MODELS, build_request, draft_from_metadata, read_metadata
from test_app import OfflinePromptTests, fixture, legacy_sidecar


class SamplerParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.main=False
        self.active=None
        self.controls={}
    def handle_starttag(self,tag,attrs):
        attrs=dict(attrs)
        if tag=='main': self.main=True
        if tag=='select' and attrs.get('id') in ['sampler','noise_schedule']:
            self.active=attrs['id']
            self.controls[self.active]={'main':self.main,'options':[]}
        if tag=='option' and self.active:
            self.controls[self.active]['options'].append(attrs['value'])
    def handle_endtag(self,tag):
        if tag=='main': self.main=False
        if tag=='select': self.active=None


class SamplerImageTests(OfflinePromptTests):
    def setUp(self):
        self.temp=TemporaryLibrary()
        self.root=Path(self.temp.name)
        self.api=Api(self.root)
        self.api.create_folder('角色甲')
        self.draft=dict(copy.deepcopy(DEFAULT),positive='keep exact prompt',negative='text',seed=42,
                        sampler='k_dpmpp_2m',noise_schedule='exponential')
        self.iid=self.api._store.archive(fixture()[0],'原名称',self.draft,folder='角色甲')
        self.api.favorite(self.iid,True)
        self.original=self.api.image(self.iid)
        self.path=Path(self.original['path'])
        self.png=self.path.read_bytes()
        self.assertFalse(self.path.with_suffix('.json').exists())

    def tearDown(self):
        self.temp.cleanup()

    def test_samplers_and_schedules_in_main_and_payload_unchanged(self):
        parser=SamplerParser()
        parser.feed((Path(__file__).parent/'ui/index.html').read_text('utf-8'))
        self.assertTrue(all(item['main'] for item in parser.controls.values()))
        self.assertEqual(len(parser.controls['sampler']['options']),5)
        self.assertEqual(len(parser.controls['noise_schedule']['options']),4)
        for model in MODELS:
            for sampler in parser.controls['sampler']['options']:
                for schedule in parser.controls['noise_schedule']['options']:
                    draft=dict(self.draft,model=model,sampler=sampler,noise_schedule=schedule)
                    parameters=build_request(draft)['parameters']
                    self.assertEqual(parameters['sampler'],sampler)
                    self.assertEqual(parameters['noise_schedule'],schedule)

    def test_rename_files_and_embedded_data_without_changing_pixels(self):
        legacy_sidecar(self.api, self.iid)
        result=self.api.rename_image(self.iid,'角色甲 正面 01')
        path=Path(result['path'])
        self.assertEqual(path.name,'角色甲 正面 01.png')
        self.assertEqual(path.parent,self.path.parent)
        self.assertFalse(self.path.exists())
        self.assertFalse(self.path.with_suffix('.json').exists())
        self.assertFalse(path.with_suffix('.json').exists())
        meta,size,_=read_metadata(path.read_bytes())
        self.assertEqual(meta['Title'],'角色甲 正面 01')
        self.assertEqual(meta['Comment']['sampler'],self.draft['sampler'])
        self.assertEqual(meta['Comment']['noise_schedule'],self.draft['noise_schedule'])
        self.assertEqual(meta['Desk']['title'],'角色甲 正面 01')
        self.assertEqual(draft_from_metadata(meta,size),self.draft)
        with Image.open(io.BytesIO(self.png)) as before,Image.open(path) as after:
            self.assertEqual(before.tobytes(),after.tobytes())
        self.assertEqual(result['favorite'],self.original['favorite'])
        self.assertEqual(result['id'],self.iid)

    def test_reimport_restores_new_name_and_sampler(self):
        result=self.api.rename_image(self.iid,'New Name')
        second=Api(self.root/'second')
        iid=second._store.archive(Path(result['path']).read_bytes(),'ignored filename')
        self.assertEqual(second.image(iid)['title'],'New Name')
        self.assertEqual(second.image(iid)['snapshot'],self.draft)

    def test_save_and_reopen_draft_keeps_sampling_settings(self):
        self.api.save_draft(self.draft)
        self.assertEqual(Api(self.root).bootstrap()['draft'],self.draft)

    def test_png_suffix_and_case_only_rename(self):
        self.api.rename_image(self.iid,'Sample.png')
        result=self.api.rename_image(self.iid,'SAMPLE')
        names=[p.name for p in self.path.parent.iterdir()]
        self.assertIn('SAMPLE.png',names)
        self.assertFalse(any(name.lower().endswith('.json') for name in names))
        self.assertEqual(result['title'],'SAMPLE')

    def test_collision_does_not_overwrite(self):
        conflict=self.path.parent/'existing.png'
        conflict.write_bytes(b'do not change')
        with self.assertRaisesRegex(FileExistsError,'同名'): self.api.rename_image(self.iid,'existing')
        self.assertEqual(conflict.read_bytes(),b'do not change')
        self.assertEqual(self.path.read_bytes(),self.png)
        self.assertEqual(self.api.image(self.iid),self.original)

    def test_sidecar_collision_does_not_overwrite(self):
        conflict=self.path.parent/'existing.json'
        conflict.write_bytes(b'do not change')
        with self.assertRaisesRegex(FileExistsError,'同名'): self.api.rename_image(self.iid,'existing')
        self.assertEqual(conflict.read_bytes(),b'do not change')

    def test_invalid_names_and_path_traversal_rejected(self):
        for value in ['', '   ', '../outside', 'a/b', 'a\\b', 'CON', 'NUL.txt', 'name.', 'a'*121]:
            with self.subTest(value=value):
                with self.assertRaises(ValueError): self.api.rename_image(self.iid,value)
        self.assertEqual(self.api.image(self.iid),self.original)

    def test_database_error_keeps_original(self):
        self.api._store.run("CREATE TRIGGER deny_rename BEFORE UPDATE ON images BEGIN SELECT RAISE(ABORT,'fixture denied'); END")
        with self.assertRaisesRegex(Exception,'fixture denied'): self.api.rename_image(self.iid,'changed')
        self.assertEqual(self.path.read_bytes(),self.png)
        self.assertEqual(self.api.image(self.iid),self.original)
        self.assertFalse((self.path.parent/'changed.png').exists())

    def test_png_write_error_cleans_new_files_and_preserves_original(self):
        original_open=Path.open
        def failing(path,*args,**kwargs):
            if path.name=='changed.png': raise PermissionError('fixture denied')
            return original_open(path,*args,**kwargs)
        with patch.object(Path,'open',failing):
            with self.assertRaisesRegex(PermissionError,'fixture denied'): self.api.rename_image(self.iid,'changed')
        self.assertFalse((self.path.parent/'changed.png').exists())
        self.assertEqual(self.api.image(self.iid),self.original)

    def test_source_unlink_error_rolls_back_files_and_record(self):
        # The runner's TEMP may use an 8.3 alias. Match the resolved file we created.
        sidecar_path=legacy_sidecar(self.api, self.iid)
        sidecar=sidecar_path.read_bytes()
        original_unlink=Path.unlink
        def failing(path,*args,**kwargs):
            if path==sidecar_path: raise PermissionError('fixture denied')
            return original_unlink(path,*args,**kwargs)
        with patch.object(Path,'unlink',failing):
            with self.assertRaisesRegex(PermissionError,'fixture denied'): self.api.rename_image(self.iid,'changed')
        self.assertEqual(self.path.read_bytes(),self.png)
        self.assertEqual(self.path.with_suffix('.json').read_bytes(),sidecar)
        self.assertEqual(self.api.image(self.iid),self.original)
        self.assertFalse((self.path.parent/'changed.png').exists())

    def test_missing_original_cannot_rename_or_locate(self):
        self.path.unlink()
        with self.assertRaises(FileNotFoundError): self.api.rename_image(self.iid,'changed')
        with self.assertRaises(FileNotFoundError): self.api.locate_image(self.iid)

    def test_locate_selects_renamed_file_with_spaces_and_unicode(self):
        result=self.api.rename_image(self.iid,'角色甲 New Name')
        with patch('app.subprocess.Popen') as launch:
            path=self.api.locate_image(self.iid)
        self.assertEqual(launch.call_args.args[0],['explorer.exe','/select,',str(Path(result['path']).resolve())])
        self.assertEqual(path,str(Path(result['path']).resolve()))

    def test_move_and_permanent_delete_still_work_after_rename(self):
        self.api.rename_image(self.iid,'Named')
        self.api.create_folder('角色乙')
        result=self.api.move_image(self.iid,'角色乙')
        path=Path(result['path'])
        self.assertEqual(path.name,'Named.png')
        self.api.delete_image(self.iid)
        self.assertFalse(path.exists())
        self.assertFalse(path.with_suffix('.json').exists())
        self.assertEqual(self.api.deleted_images(),[])


if __name__=='__main__': unittest.main(verbosity=2)

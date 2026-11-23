import base64
import copy
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from PIL import Image, PngImagePlugin, ExifTags
from app import Api, DEFAULT, Store, build_request, crypt, draft_from_metadata, read_metadata


def fixture(metadata=True, color='#334966'):
    info = PngImagePlugin.PngInfo()
    comment = {'prompt':'watercolor, garden','uc':'blurry, text','seed':42,'steps':28,'scale':5,
               'model':'nai-diffusion-4-5-full','sampler':'k_euler_ancestral',
               'v4_prompt':{'caption':{'base_caption':'watercolor, garden','char_captions':[
                   {'char_caption':'black hair, red coat','centers':[{'x':.3,'y':.5}]},
                   {'char_caption':'white hair, blue coat','centers':[{'x':.7,'y':.5}]}]}},
               'v4_negative_prompt':{'caption':{'base_caption':'blurry, text','char_captions':[
                   {'char_caption':'hat'},{'char_caption':'glasses'}]}}}
    if metadata:
        info.add_text('Comment',json.dumps(comment))
        info.add_text('Source','NovelAI Diffusion V4.5')
        info.add_text('Description','watercolor, garden')
    output=io.BytesIO()
    Image.new('RGB',(256,320),color).save(output,format='PNG',pnginfo=info)
    return output.getvalue(),comment


class AppTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.root=Path(self.temp.name)
        self.api=Api(self.root)
        self.data,self.comment=fixture()

    def tearDown(self):
        self.temp.cleanup()

    def test_empty_bootstrap(self):
        state=self.api.bootstrap()
        self.assertEqual(state['draft'],DEFAULT)
        self.assertEqual(state['images'],[])
        self.assertFalse(state['connected'])

    def test_draft_survives_restart(self):
        d=copy.deepcopy(DEFAULT);d['positive']='中文 + English';d['negative']='模糊'
        self.api.save_draft(d)
        self.assertEqual(Api(self.root).bootstrap()['draft'],d)

    def test_role_presets_are_independent(self):
        a={'name':'甲','positive':'black hair','negative':'hat','centers':[{'x':.5,'y':.5}]}
        b={'name':'乙','positive':'white hair','negative':'glasses','centers':[{'x':.5,'y':.5}]}
        self.api.save_preset('character','甲',a)
        self.api.save_preset('character','乙',b)
        self.assertEqual({p['name'] for p in Api(self.root).presets()},{'甲','乙'})
        self.assertEqual([p['payload'] for p in self.api.presets() if p['name']=='甲'],[a])

    def test_checkpoint_restore(self):
        d=copy.deepcopy(DEFAULT);d['negative']='old text'
        self.api.checkpoint(d,'切换角色前')
        self.assertEqual(self.api.revision(self.api.revisions()[0]['id']),d)

    def test_png_multicharacter_metadata(self):
        meta,size,fmt=read_metadata(self.data)
        d=draft_from_metadata(meta,size)
        self.assertEqual(fmt,'PNG')
        self.assertEqual(d['positive'],'watercolor, garden')
        self.assertEqual(d['negative'],'blurry, text')
        self.assertEqual([c['negative'] for c in d['characters']],['hat','glasses'])
        self.assertEqual(d['seed'],42)

    def test_stealth_metadata(self):
        payload=gzip.compress(json.dumps({'Comment':json.dumps(self.comment)}).encode())
        stream=b'stealth_pngcomp'+(len(payload)*8).to_bytes(4,'big')+payload
        alpha=bytearray([255]*(256*256))
        for i,b in enumerate(stream):
            for bit in range(8):alpha[i*8+bit]=254|((b>>(7-bit))&1)
        im=Image.new('RGBA',(256,256),'#334966')
        im.putalpha(Image.frombytes('L',(256,256),bytes(alpha)).transpose(Image.Transpose.TRANSPOSE))
        output=io.BytesIO();im.save(output,format='PNG')
        meta,_,_=read_metadata(output.getvalue())
        self.assertEqual(meta['Comment']['seed'],42)

    def test_webp_metadata(self):
        exif=Image.Exif();exif[270]='webp prompt';exif[305]='NovelAI Diffusion V4.5'
        exif[ExifTags.IFD.Exif]={37510:b'ASCII\x00\x00\x00'+json.dumps(self.comment).encode()}
        output=io.BytesIO();Image.new('RGB',(128,128),'#123456').save(output,format='WEBP',exif=exif)
        meta,_,fmt=read_metadata(output.getvalue())
        self.assertEqual(fmt,'WEBP');self.assertEqual(meta['Comment']['seed'],42)

    def test_no_metadata_is_not_invented(self):
        data,_=fixture(False)
        meta,size,_=read_metadata(data)
        d=draft_from_metadata(meta,size)
        self.assertEqual(d['positive'],'');self.assertEqual(d['negative'],'');self.assertEqual(d['characters'],[])

    def test_import_preserves_original_and_sidecar(self):
        iid=self.api.import_bytes('测试图片.png',base64.b64encode(self.data).decode())
        row=self.api.image(iid)
        with Image.open(row['path']) as saved, Image.open(io.BytesIO(self.data)) as original:
            self.assertEqual(saved.tobytes(),original.tobytes())
        self.assertEqual(iid,hashlib.sha256(self.data).hexdigest())
        self.assertEqual(json.loads(Path(row['path']).with_suffix('.json').read_text('utf-8'))['snapshot'],row['snapshot'])
        self.assertTrue(self.api.images('black hair',False))

    def test_duplicate_image_deduplicates(self):
        self.api._store.archive(self.data,'first');self.api._store.archive(self.data,'second')
        self.assertEqual(len(self.api.images('',False)),1)

    def test_favorite_and_search(self):
        iid=self.api._store.archive(self.data,'测试角色')
        self.assertFalse(self.api.images('',True))
        self.api.favorite(iid,True)
        self.assertEqual(self.api.images('测试',True)[0]['id'],iid)

    def test_invalid_image_fails(self):
        with self.assertRaises(Exception):self.api._store.archive(b'not an image','x')

    def test_request_separates_characters(self):
        d=draft_from_metadata({'Comment':self.comment},(832,1216))
        p=build_request(d)['parameters']
        self.assertEqual(p['n_samples'],1)
        self.assertEqual(p['v4_negative_prompt']['caption']['char_captions'][1]['char_caption'],'glasses')
        self.assertEqual(p['seed'],42)
        self.assertFalse(p['qualityToggle'])

    def test_zero_seed_and_random_seed(self):
        d=copy.deepcopy(DEFAULT);d['positive']='garden';d['seed']=0
        self.assertEqual(build_request(d)['parameters']['seed'],0)
        d['seed']='';self.assertIn(build_request(d)['parameters']['seed'],range(2**32))

    def test_invalid_size_fails(self):
        d=copy.deepcopy(DEFAULT);d['positive']='garden';d['width']=831
        with self.assertRaisesRegex(ValueError,'尺寸'):build_request(d)

    def test_token_encrypted_roundtrip(self):
        token='test-token-not-a-real-credential'
        self.api.save_token(token)
        stored=(self.root/'account.bin').read_bytes()
        self.assertNotIn(token.encode(),stored)
        self.assertEqual(crypt(stored,True).decode(),token)
        self.assertTrue(Api(self.root).bootstrap()['connected'])

    def test_generate_archives_snapshot_mock_service(self):
        output=io.BytesIO()
        with zipfile.ZipFile(output,'w') as z:z.writestr('image_0.png',self.data)
        d=copy.deepcopy(DEFAULT);d['positive']='mock request';d['seed']=123
        with patch.object(self.api,'account',return_value={'tier':3,'active':True,'anlas':1872,'usage':None}), patch.object(self.api,'_request',return_value=output.getvalue()) as remote:
            ids=self.api.generate(d)['ids']
        record=self.api.image(ids[0])
        self.assertEqual(record['snapshot']['positive'],'mock request')
        self.assertEqual(record['snapshot']['seed'],123)
        self.assertEqual(remote.call_args.args[0],'https://image.novelai.net/ai/generate-image')
        self.assertEqual(remote.call_args.args[1]['parameters']['n_samples'],1)
        self.assertEqual(record['metadata']['Comment']['seed'],42)

    def test_no_token_no_network_request(self):
        with self.assertRaisesRegex(ValueError,'连接账号'):self.api.account()

    def test_single_png_roundtrip_to_empty_library(self):
        d=copy.deepcopy(DEFAULT)
        d.update(title='完整参数',positive='中文画面, watercolor',negative='blurry',seed=0,
                 characters=[{'name':'角色甲','positive':'black hair','negative':'hat','centers':[{'x':.3,'y':.5}]},
                             {'name':'角色乙','positive':'white hair','negative':'glasses','centers':[{'x':.7,'y':.5}]}])
        iid=self.api._store.archive(self.data,'完整参数',d)
        png=Path(self.api.image(iid)['path']).read_bytes()
        destination=Api(self.root/'empty-library')
        restored=destination.import_bytes('renamed.png',base64.b64encode(png).decode())
        record=destination.image(restored)
        self.assertEqual(record['snapshot'],d)
        self.assertEqual(record['title'],'完整参数')
        self.assertEqual(record['metadata']['Comment'],self.comment)
        self.assertEqual(build_request(record['snapshot']),build_request(d))

    def test_default_storage_is_public_user_data(self):
        from app import DEFAULT_DATA_DIR
        self.assertEqual(DEFAULT_DATA_DIR,Path(os.environ['LOCALAPPDATA']) / 'NovelAI Desk Public')

    def test_subscription_uses_image_api(self):
        response={'tier':3,'active':True,'trainingStepsLeft':{'fixedTrainingStepsLeft':100,'purchasedTrainingSteps':20}}
        with patch.object(self.api,'_request',return_value=json.dumps(response).encode()) as request:
            result=self.api.account()
        request.assert_called_once_with('https://image.novelai.net/user/subscription')
        self.assertEqual(result['anlas'],120)

    def test_character_folders_are_physical_directories(self):
        draft=copy.deepcopy(DEFAULT)
        draft['characters']=[{'name':'角色甲','positive':'red coat','negative':'hat'}]
        iid=self.api._store.archive(self.data,'甲',draft)
        path=Path(self.api.image(iid)['path'])
        self.assertEqual(path.parent,self.root/'images/角色甲')
        self.assertTrue(path.with_suffix('.json').is_file())
        self.assertEqual(self.api.image(iid)['snapshot'],draft)

    def test_multiple_characters_get_shared_folder(self):
        draft=copy.deepcopy(DEFAULT)
        draft['characters']=[{'name':name,'positive':'','negative':''} for name in ['甲','乙','甲']]
        iid=self.api._store.archive(self.data,'合照',draft)
        self.assertEqual(self.api.image(iid)['folder'],'甲 + 乙')

    def test_folder_selection_survives_restart(self):
        self.api.create_folder('我的角色')
        self.api.set_archive_folder('我的角色')
        self.api.set_gallery_folder('我的角色')
        restarted=Api(self.root)
        iid=restarted.import_bytes('sample.png',base64.b64encode(self.data).decode())
        state=restarted.bootstrap()
        self.assertEqual(state['archive_folder'],'我的角色')
        self.assertEqual(state['gallery_folder'],'我的角色')
        self.assertEqual(state['images'][0]['id'],iid)
        self.assertEqual(state['folders'],[{'name':'','count':0},{'name':'我的角色','count':1}])

    def test_move_preserves_png_sidecar_and_favorite(self):
        iid=self.api._store.archive(self.data,'测试')
        self.api.favorite(iid,True)
        before=self.api.image(iid)
        source=Path(before['path'])
        png,sidecar=source.read_bytes(),source.with_suffix('.json').read_bytes()
        self.api.create_folder('自定义')
        moved=self.api.move_image(iid,'自定义')
        destination=Path(moved['path'])
        self.assertFalse(source.exists())
        self.assertFalse(source.with_suffix('.json').exists())
        self.assertEqual(destination.read_bytes(),png)
        self.assertEqual(destination.with_suffix('.json').read_bytes(),sidecar)
        self.assertEqual(moved['snapshot'],before['snapshot'])
        self.assertEqual(moved['favorite'],1)
        self.assertEqual(self.api.images('',True,'自定义')[0]['id'],iid)
        self.assertEqual(self.api.images('',False,before['folder']),[])

    def test_folder_filter_handles_literal_percent_and_underscore(self):
        self.api.create_folder('角色%_甲')
        self.api.create_folder('角色乙')
        iid=self.api._store.archive(self.data,'first',folder='角色%_甲')
        data,_=fixture(color='#123456')
        self.api._store.archive(data,'second',folder='角色乙')
        self.assertEqual([r['id'] for r in self.api.images('',False,'角色%_甲')],[iid])
        self.assertEqual(len(self.api.images('',False)),2)

    def test_duplicate_import_moves_to_explicit_destination(self):
        iid=self.api.import_bytes('original.png',base64.b64encode(self.data).decode())
        old=Path(self.api.image(iid)['path'])
        self.api.create_folder('选定角色')
        self.api.set_archive_folder('选定角色')
        second=self.api.import_bytes('again.png',base64.b64encode(self.data).decode())
        self.assertEqual(iid,second)
        self.assertEqual(len(self.api.images('',False)),1)
        self.assertEqual(self.api.image(iid)['folder'],'选定角色')
        self.assertFalse(old.exists())

    def test_invalid_folder_names_are_rejected(self):
        for name in ['../outside','..','a/b','a\\b','C:\\outside','a:b','CON','NUL.txt','bad.','x'*65]:
            with self.subTest(name=name),self.assertRaises(ValueError):
                self.api.create_folder(name)
        self.assertEqual(self.api.folders(),[{'name':'','count':0}])

    def test_automatic_names_stay_inside_gallery(self):
        draft=copy.deepcopy(DEFAULT)
        draft['characters']=[{'name':'../角色:甲/乙','positive':'','negative':''}]
        iid=self.api._store.archive(self.data,'安全名称',draft)
        path=Path(self.api.image(iid)['path'])
        self.assertTrue(path.is_relative_to(self.root/'images'))
        self.assertEqual(path.parent.name,'.._角色_甲_乙')
        draft['characters'][0]['name']='CON'
        self.assertEqual(self.api._store.character_folder(draft),'_CON')

    def test_legacy_root_images_remain_accessible(self):
        iid=self.api._store.archive(self.data,'旧图库',folder='')
        path=Path(self.api.image(iid)['path'])
        before=path.read_bytes()
        restarted=Api(self.root)
        self.assertEqual(restarted.images('',False,'')[0]['id'],iid)
        self.assertEqual(Path(restarted.image(iid)['path']).parent,self.root/'images')
        self.assertEqual(path.read_bytes(),before)

    def test_folder_move_collision_does_not_touch_original(self):
        iid=self.api._store.archive(self.data,'原图',folder='')
        source=Path(self.api.image(iid)['path'])
        self.api.create_folder('冲突')
        destination=self.root/'images/冲突'/source.name
        destination.with_suffix('.json').write_text('existing',encoding='utf-8')
        with self.assertRaises(FileExistsError):self.api.move_image(iid,'冲突')
        self.assertTrue(source.exists())
        self.assertFalse(destination.exists())
        self.assertEqual(self.api.image(iid)['folder'],'')

    def test_generate_uses_selected_folder_mock_service(self):
        self.api.create_folder('生成角色')
        self.api.set_archive_folder('生成角色')
        output=io.BytesIO()
        with zipfile.ZipFile(output,'w') as archive:archive.writestr('image.png',self.data)
        draft=copy.deepcopy(DEFAULT);draft['positive']='mock';draft['seed']=42
        with patch.object(self.api,'account',return_value={'tier':3,'active':True,'anlas':1872,'usage':None}), patch.object(self.api,'_request',return_value=output.getvalue()):
            iid=self.api.generate(draft)['ids'][0]
        self.assertEqual(self.api.image(iid)['folder'],'生成角色')

    def test_open_folder_uses_selected_directory(self):
        self.api.create_folder('文件夹')
        with patch('app.os.startfile') as startfile:
            self.api.open_folder('文件夹')
        startfile.assert_called_once_with((self.root/'images/文件夹').resolve())

    def test_folder_selection_errors_do_not_change_setting(self):
        self.api.create_folder('保留')
        self.api.set_archive_folder('保留')
        with self.assertRaises(FileNotFoundError):self.api.set_archive_folder('不存在')
        with self.assertRaises(ValueError):self.api.set_gallery_folder('../outside')
        self.assertEqual(self.api.bootstrap()['archive_folder'],'保留')

    def test_moved_png_restores_all_data_in_new_library(self):
        draft=copy.deepcopy(DEFAULT)
        draft.update(positive='scene',negative='text',seed=0,
                     characters=[{'name':'甲','positive':'red coat','negative':'hat','centers':[{'x':.5,'y':.5}]}])
        iid=self.api._store.archive(self.data,'完整记录',draft)
        self.api.create_folder('归档')
        moved=self.api.move_image(iid,'归档')
        target=Api(self.root/'new-library')
        restored=target.import_bytes('copy.png',base64.b64encode(Path(moved['path']).read_bytes()).decode())
        self.assertEqual(target.image(restored)['snapshot'],draft)
        self.assertEqual(target.image(restored)['metadata'],moved['metadata'])


if __name__=='__main__':unittest.main(verbosity=2)

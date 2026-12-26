import base64
import copy
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
from test_storage_support import TemporaryLibrary
import unittest
from unittest.mock import Mock, patch
import zipfile

from PIL import Image, PngImagePlugin, ExifTags
from app import Api, DEFAULT, Store, PUBLIC_VERSION, VERSION, build_request, crypt, draft_from_metadata, estimate_cost, read_metadata


IMAGE_SIZES = [((40, 40), (64, 64)), ((720, 1280), (704, 1280)), ((1080, 1920), (1088, 1920)),
               ((1000, 1500), (1024, 1472)), ((2560, 1440), (2048, 1472)), ((832, 1216), (832, 1216))]


def check_ui(case, check, *scripts):
    """Run actual UI functions with an offline bridge; no files or network."""
    ui = Path(__file__).resolve().parent / 'ui'
    source = '\n'.join((ui / name).read_text(encoding='utf-8') for name in ('locale.js', 'app.js', *scripts))
    script = r"""
'use strict';
const assert=require('node:assert/strict'),fields={};
const window={addEventListener(){}},ResizeObserver=class {},IntersectionObserver=class {};
class MutationObserver {}
const document={getElementById:id=>fields[id]??={id,value:'',open:false,close(){this.open=false;}}};
""" + source + """
(async()=>{
  const messages=[];
  toast=message=>messages.push(message);
""" + check + """
  console.log('completed');
})().catch(error=>{console.error(error);process.exitCode=1;});
"""
    for command in (['node', '--check', '-'], ['node', '-']):
        result = subprocess.run(command, input=script, text=True, encoding='utf-8',
                                capture_output=True, timeout=15)
        case.assertEqual(result.returncode, 0, result.stderr)
    case.assertEqual(result.stdout.strip(), 'completed')


def fixture(metadata=True, color='#334966', size=(256, 320)):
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
    Image.new('RGB',size,color).save(output,format='PNG',pnginfo=info)
    return output.getvalue(),comment


def legacy_sidecar(api, iid):
    """Recreate the historical v1 file from its archived row, not the active draft."""
    row = api._store.run('SELECT * FROM images WHERE id=?', (iid,))[0]
    path = api._store.image_paths(row)['parameters.json']
    record = dict(version=1, title=row['title'], sha256=iid, snapshot=json.loads(row['snapshot']),
                  metadata=json.loads(row['metadata']))
    path.write_text(json.dumps(record, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    return path


def linked_draft_fixture(api, data):
    """Archived original and a separate AI branch, also replayed by the Chrome test."""
    iid = api._store.archive(data, '原图')
    edited = api.activate_image_draft(iid)
    edited.update(title='编辑版', positive='night garden', negative='rain', model='nai-diffusion-5-full',
                  width=1152, height=896, steps=34, scale=6.5, seed=0, sampler='k_dpmpp_2m',
                  noise_schedule='native', cfg_rescale=.35, count=3,
                  precise_references=[api.precise_reference_from_image(iid)])
    edited['core'].update(positive='watercolor', positive_locked=True)
    chunk = dict(id='sky', source_id='saved', name='天空', text='stars', enabled=True, locked=True)
    edited['prompt_chunks']['positive'].append(chunk)
    actor = edited['characters'][1]
    actor.update(name='岚', positive='blue coat', negative='scarf')
    actor['core'].update(negative='mask', negative_locked=True)
    actor['prompt_chunks']['negative'].append(dict(chunk, id='hat', name='帽子', text='hat'))
    api.save_draft(edited, iid, True)
    return iid


class PinnedModelTests(unittest.TestCase):
    def test_pins_survive_restart_and_reject_credentials_and_wrong_fields(self):
        root = self.enterContext(TemporaryLibrary())
        api = Api(root)
        self.assertEqual(api.ai_pinned_models(), [])
        item = dict(pid='local_codex', model='codex', label='本机 Codex', profile_id=None,
                    options=dict(mode='default', effort='high', speed='fast'))
        pins = [item, dict(item, pid='chatgpt', profile_id='account', model='chat', options={})]
        self.assertEqual(api.save_ai_pinned_models(pins), pins)
        for bad in (None, [item] * 13, ['bad'], [dict(item, key='secret')], [dict(item, model='')],
                    [dict(item, label='sk-' + 'x' * 14)], [dict(item, profile_id='wrong')],
                    [dict(item, options={'key': 'secret'})],
                    [dict(item, options=dict(item['options'], effort='secret'))]):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                api.save_ai_pinned_models(bad)
        self.assertEqual(api._store.get('ai_pinned_models_v1', None), pins)
        api.close()
        reopened = Api(root)
        self.assertEqual(reopened.bootstrap()['ai_pinned_models'], pins)
        reopened.save_ai_pinned_models([])
        self.assertEqual(reopened.ai_pinned_models(), [])

    def test_switcher_keeps_five_recents_and_legacy_bar_keeps_three(self):
        root = self.enterContext(TemporaryLibrary())
        api = Api(root)
        pid = 'local_agy'
        for model in ('one', 'two', 'three', 'four', 'five', 'six', 'three'):
            entry = dict(model=model, profile_id=None, options={})
            api.save_ai_workspace('draft', dict(active=pid, profiles={pid: entry}))
        api.close()
        reopened = Api(root)
        state = reopened.bootstrap()
        recent = state['ai_switcher_recent_models']
        self.assertEqual([item['model'] for item in recent], ['three', 'six', 'five', 'four', 'two'])
        self.assertEqual(state['ai_recent_selections'], recent[:3])
        reopened.forget_ai_recent_selection(recent[-1])
        self.assertEqual(reopened.bootstrap()['ai_switcher_recent_models'], recent[:-1])


class EditorInteractionTests(unittest.TestCase):
    def test_offline_dispatch_and_draft_queue(self):
        with TemporaryLibrary() as directory:
            for name in ('test_ai_dispatch.js', 'test_draft_queue.js'):
                script = Path(__file__).resolve().with_name(name)
                for flag in ('--check', '--unhandled-rejections=strict'):
                    with self.subTest(script=name, flag=flag):
                        result = subprocess.run(['node', flag, str(script)], cwd=directory,
                                                capture_output=True, text=True, encoding='utf-8', timeout=15)
                        self.assertEqual(result.returncode, 0, result.stderr)
                        if flag != '--check':
                            self.assertIn(': OK', result.stdout)

    def test_ai_auto_generation_freezes_target_price_and_retries_only_after_confirmation(self):
        check_ui(self, """
  const quotes=[],sent=[],noop=()=>{};
  let live=29,preview=29,serial=0;
  aiAutoGenerateEnabled=true;
  setAccount=renderGenerationJobs=watchGenerationStatus=scheduleCost=noop;
  queueGalleryRefresh=flush=async()=>{};
  Object.assign(globalThis,{currentCoreReviewDraft:()=>draft,advancedPromptsActive:()=>true,
    captureWorkspaceSendFilter:(sourceWorkspace=editorAIWorkspace())=>({sourceWorkspace,sourceLocalFilter:null}),
    mergeWorkspaceSendFilter:()=>({}),effectiveSendFilter:()=>({}),captureGeneratedCharacterSort:async()=>null,
    newPromptCoreId:()=>String(++serial),inheritWorkspaceSendFilter:noop,queueGeneratedCharacterSort:noop,
    refreshConciseAuditTerms:noop,refreshReversePromptResults:async()=>{},imagePromptVersionBusy:false,lineageBrowserOpen:false});
  $('accountBtn').classList={contains:()=>true};
  $('costPanel').classList={toggle:noop};
  $('generationRetryDialog').showModal=function(){this.open=true;};
  const price=(job,unit)=>({known:true,per_image:unit,count:job.count,total:unit*job.count,
    affordable:true,model:job.model,account:{usage:null}});
  api={quote_cost:async(job,refresh)=>{
      quotes.push([refresh,job.width,job.height,job.steps,job.count]);
      return refresh?price(job,live):preview===null?{known:false}:price(job,preview);
    },
    ai_auto_generation_snapshot:async(target,plan)=>({draft:plan.draft,filter:{},advanced_prompts_enabled:true}),
    ai_generation_status:async()=>({}),ai_applied:async()=>({}),account:async()=>({}),
    generate:async(frame,cap,filter,folder,id,parent)=>{
      sent.push([parent,frame.seed,cap]);return {status:'generated',ids:[]};
    }};
  async function finish(target,operation,changes,direct=false){
    const request={id:String(++serial),target,operation,applied:true,owned:true,dispatched:true,
      imageInformation:operation==='pure_chat',workspaceId:aiTargetWorkspace(target)};
    await rememberAIAppliedTarget(target,{draft:{...target.draft,...changes}},true,request);
    if(direct)await maybeAutoGenerateAI(request);else await recordAIApply(request,true,'applied');
    await new Promise(resolve=>setImmediate(resolve));await request.autoGenerationStatusSave;
    return request;
  }

  // The debounce has not fired. Quote A now, even if the UI switches to B before the reply.
  draftImageId='A';draft={width:1000,height:1500,steps:28,count:1,model:'nai-diffusion-4-5-full',seed:7};
  const first=captureChatTarget();
  assert.deepEqual(quotes,[[false,1024,1472,28,1]]);
  assert.equal(first.draft.width,1000);
  draftImageId='B';renderCost(price(draft,0));
  const result=await finish(first,'prompt',{width:1024,height:1472,count:2});
  assert.equal(result.autoGenerationError,undefined);
  assert.deepEqual(quotes.at(-1),[true,1024,1472,28,2]);
  assert.deepEqual(sent,[['A',7,29],['A',8,29]]);

  // A matching displayed single-image quote stays valid for a different snapshot count.
  renderCost(price(draft,29));
  draft.width=1024;draft.height=1472;
  const pure=captureChatTarget();
  displayedCost=null;
  await finish(pure,'pure_chat',{count:2},true);
  assert.equal(quotes.length,3);
  assert.deepEqual(sent.splice(2),[['B',7,29],['B',8,29]]);

  // A later foreground quote cannot upgrade a previously free V5 request.
  draftImageId=null;draft={...draft,width:832,height:1216,model:'nai-diffusion-5-full',count:2};
  renderCost(price(draft,0));
  const free=captureChatTarget();
  renderCost(price(draft,live));
  const blocked=await finish(free,'pure_chat',{});
  assert.match(blocked.autoGenerationError,/重新确认/);
  assert.equal(sent.length,2);
  assert.deepEqual(failedGenerationJobs.get(blocked.autoGenerationTaskId).frames.map(f=>f.seed),[7,8]);
  await openGenerationRetry(blocked.autoGenerationTaskId);
  assert.equal(sent.length,2);
  await confirmGenerationRetry();
  assert.deepEqual(sent.slice(2),[[null,7,29],[null,8,29]]);
  assert.equal(failedGenerationJobs.size,0);

  // A new reference invalidates the old quote. More expensive parameters still require approval.
  draft.precise_references=[{enabled:true},{enabled:false}];
  preview=5;
  const changed=captureChatTarget();
  assert.equal(quotes.at(-1)[0],false);
  const raised=await finish(changed,'filter',{steps:50});
  assert.equal(raised.autoGenerationReceipt.maxCost,5);
  assert.match(raised.autoGenerationError,/重新确认/);
  displayedCost=null;preview=null;
  assert.match((await finish(captureChatTarget(),'paste',{})).autoGenerationError,/重新确认/);
  renderCost(price({...draft,count:1},live));
  await assert.rejects(generate(2),/重新确认/);
  assert.equal(sent.length,4);
""", 'ai-auto-generation.js', 'ai-status.js', 'precise-reference.js')

    def test_ai_auto_generation_binds_unsaved_scene_settings_before_switch(self):
        check_ui(self, """
  const late=Promise.withResolvers(),jobs=[];
  Object.assign(globalThis,{ensurePromptCores:()=>{},currentCoreReviewDraft:composeWorkflowDraft,
    advancedPromptsActive:()=>true,captureWorkspaceSendFilter:sourceWorkspace=>({sourceWorkspace,sourceLocalFilter:null})});
  aiAutoGenerateEnabled=workflowActive=true;
  const scene={id:'one',parameters:{width:832,height:1216,model:'nai-diffusion-5-full',steps:20,count:1},
    basis:{positive:'',negative:'',characters:[],core:{},prompt_chunks:{}},positive:'',negative:''};
  workflow={id:'story',active:'one',scenes:[scene]};
  draft=composeWorkflowDraft();
  api={quote_cost:(job,refresh)=>{
      assert.equal(refresh,false);jobs.push(job);
      return jobs.length===1?late.promise:Promise.resolve({known:true,per_image:34});
    },ai_auto_generation_snapshot:async target=>({draft:target.draft})};
  const old=updateDisplayedCost(++costSerial);
  draft.steps=35;draft.count=3;
  const target=captureChatTarget(),request={};
  workflow.active='two';
  draft={...draft,steps:20,count:1};
  late.resolve({known:true,per_image:0,count:1,total:0});
  await old;
  assert.equal(displayedCost,null);
  await rememberAIAppliedTarget(target,{},true,request);
  assert.deepEqual(jobs.map(j=>[j.steps,j.count]),[[20,1],[35,3]]);
  assert.equal(request.autoGenerationReceipt.sourceWorkspace,'workflow:story:one');
  assert.equal(request.autoGenerationReceipt.maxCost,34);
""", 'ai-auto-generation.js', 'workflow.js', 'precise-reference.js')

    def test_ai_workspace_startup_follows_latest_image_even_on_late_failure(self):
        check_ui(self, """
  const pending=[];
  Object.assign(globalThis,{chatConversationWorkspace:'',beginChatRestore:id=>pending.push(id)});
  const state=id=>({active:'local_codex',profiles:{local_codex:{model:id,options:{},profile_id:null}}});
  for(const fail of [false,true]){
    const old='image:old-'+fail,latest='image:new-'+fail,slow=Promise.withResolvers();
    api={ai_workspace_state:async(id,follow)=>{
      assert.ok(follow);
      return id===old?slow.promise:state(id);
    }};
    const start=initializeAIWorkspace(old);
    await switchAIWorkspace(latest);
    if(fail)slow.reject(Error('late failure'));else slow.resolve(state(old));
    assert.equal(await start,true);
    assert.equal(currentAIWorkspace(),latest);
    assert.equal(pending.at(-1),latest);
    assert.equal(aiAssistantChoice.entry.model,latest);
    assert.ok(!aiWorkspaceStates.has(old));
    assert.deepEqual(aiWorkspaceStates.get(latest),state(latest));
  }
  api.ai_workspace_state=async()=>{throw Error('storage unavailable');};
  await assert.rejects(initializeAIWorkspace('draft'),/storage unavailable/);
  assert.equal(aiWorkspaceStates.has('draft'),false);
  assert.equal(messages.length,0);
""", 'ai-workspaces.js')

    def test_advanced_quote_only_commits_three_fields_to_unchanged_draft(self):
        check_ui(self, """
  Object.assign(globalThis,{advancedPromptsActive:()=>true,chatEditorRevision:0});
  let writes=0;
  renderSize=scheduleCost=()=>{};persist=()=>++writes;
  const original={width:640,height:960,cfg_rescale:0,positive:'first',characters:[],seed:11};
  for(const change of [
    ()=>{draftImageId='second';},()=>{draft=clone(draft);},()=>{++gallerySelectionRevision;},
    ()=>{++draftDirtyRevision;draft.seed=33;},()=>{++chatEditorRevision;},
    ()=>{$('cfg_rescale').value='0.1';},()=>{$('advancedDialog').close();},null
  ]){
    draftImageId='first';draft=clone(original);$('advancedDialog').open=true;
    $('width').value='832';$('height').value='1216';$('cfg_rescale').value='0.5';
    const quote=Promise.withResolvers();
    api={quote_cost:(candidate,paid)=>{
      assert.equal(paid,false);assert.notEqual(candidate,draft);assert.equal(candidate.width,832);
      return quote.promise;
    }};
    const pending=applyAdvanced();
    if(change)change();
    draft.prompt_revision=7;
    const live=draft,roles=live.characters,before=clone(live);
    quote.resolve({});await pending;
    assert.equal(draft,live);assert.equal(draft.characters,roles);
    assert.deepEqual(draft,change?before:{...before,width:832,height:1216,cfg_rescale:0.5});
    assert.equal(writes,change?0:1);
  }
  assert.equal($('advancedDialog').open,false);
""")

    def test_remove_character_rechecks_id_workspace_and_locks(self):
        check_ui(self, """
  let advanced=true,writes=0;
  globalThis.advancedPromptsActive=()=>advanced;
  renderCharacters=syncRemoveCharacter;persist=()=>++writes;
  const reset=()=>{
    draft={characters:['角色 1','角色 2','小林','角色 4'].map(newPromptCharacter)};
    activeCharacter=1;draftImageId='a';
  };
  for(const change of [()=>{draftImageId='b';},()=>{draft=clone(draft);},()=>{++gallerySelectionRevision;},
    c=>{c.core.negative_locked=true;},c=>{c.prompt_chunks.positive.push({locked:true});},
    ()=>{draft.characters.splice(1,1);}]){
    reset();const gate=Promise.withResolvers();checkpoint=()=>gate.promise;
    const pending=removeActiveCharacter();change(draft.characters[1]);
    const before=clone(draft);gate.resolve();await pending;
    assert.deepEqual(draft,before);assert.equal(writes,0);
  }
  reset();const target=draft.characters[1],current=draft.characters[2];
  checkpoint=async()=>{draft.characters.reverse();activeCharacter=1;};
  await removeActiveCharacter();
  assert.ok(!draft.characters.includes(target));assert.equal(draft.characters[activeCharacter],current);
  assert.deepEqual(draft.characters.map(c=>c.name),['角色 1','小林','角色 3']);
  assert.equal(writes,1);
  advanced=false;current.core.positive_locked=true;syncRemoveCharacter();
  assert.equal($('removeCharacter').disabled,false);
  current.prompt_chunks.negative.push({locked:true});syncRemoveCharacter();
  assert.equal($('removeCharacter').disabled,true);
  draft.characters=[];await removeActiveCharacter();assert.equal(draft.characters.length,0);
""", 'prompt-chunks.js', 'prompt-core.js')


class OfflinePromptTests(unittest.TestCase):
    """Exercise prompt budgets without downloading or shipping model vocabularies."""

    @classmethod
    def setUpClass(cls):
        import zlib
        from prompt_tokens import PromptTokenizer

        # Minimal test alphabets, not production token counts. Use the real encoders.
        configs = {
            't5': {'model': {'unk_id': 0, 'vocab': [['<unk>', 0], ['</s>', 0], ['▁', -1]]}},
            'qwen35': {'vocab': {chr(i): i for i in range(324)} | {'<test>': 324}, 'merges': [],
                       'config': {'splitRegex': '(?s).+'}, 'specialTokens': ['<test>']},
        }
        def vocabulary(kind):
            return zlib.compress(json.dumps(configs[kind]).encode(), wbits=-15)

        with patch('prompt_tokens._tokenizer_bytes', vocabulary):
            encoders = {kind: PromptTokenizer(kind) for kind in configs}
        cls.enterClassContext(patch('prompt_tokens._load', encoders.__getitem__))


class ImageNamingBudgetTests(OfflinePromptTests):
    def test_vision_budget_and_white_alpha(self):
        from image_naming import image_input
        example = Image.effect_mandelbrot((1920, 1088), (-2, -1.1, 1, 1.1), 50).convert('RGB')
        png = io.BytesIO()
        example.save(png, format='PNG')
        _, (item,) = image_input(png.getvalue())
        self.assertEqual((item['name'], item['mime']), ('image.jpg', 'image/jpeg'))
        self.assertLess(item['size'], len(png.getvalue()) * .1)
        with Image.open(io.BytesIO(base64.b64decode(item['data']))) as result:
            self.assertEqual((result.mode, result.format, result.size), ('RGB', 'JPEG', (448, 254)))
        info = PngImagePlugin.PngInfo()
        info.add_text('Comment', 'private prompt')
        png = io.BytesIO()
        Image.new('RGBA', (32, 48), (255, 0, 0, 0)).save(png, format='PNG', pnginfo=info)
        _, (item,) = image_input(png.getvalue())
        clean = base64.b64decode(item['data'])
        self.assertNotIn(b'private prompt', clean)
        with Image.open(io.BytesIO(clean)) as result:
            self.assertEqual(result.size, (32, 48))
            self.assertEqual(result.getpixel((0, 0)), (255, 255, 255))
        with self.assertRaisesRegex(ValueError, '20 MB'):
            image_input(b'')

    def test_offline_prompt_token_budget(self):
        from image_naming import (prompt_input, character_sort_input, NAMING_INSTRUCTIONS,
                                  ORGANIZING_INSTRUCTIONS, CHARACTER_SORT_INSTRUCTIONS)
        from prompt_tokens import _load
        meta, size, _ = read_metadata(fixture()[0])
        snapshot = draft_from_metadata(meta, size)
        tokenizer = _load('qwen35')
        # 2.0.135 with this offline byte alphabet, not a production tokenizer estimate.
        for compose, before in [(prompt_input, 661), (character_sort_input, 499)]:
            prompt, images = compose(snapshot)
            self.assertFalse(images)
            self.assertIn('watercolor, garden', prompt)
            self.assertIn('角色1: black hair, red coat', prompt)
            self.assertIn('角色2: white hair, blue coat', prompt)
            self.assertNotRegex(prompt, 'negative|blurry|hat|glasses')
            self.assertLessEqual(len(tokenizer.encode(prompt)), before * .25)
        for instructions, before in [(NAMING_INSTRUCTIONS, 288), (ORGANIZING_INSTRUCTIONS, 688),
                                     (CHARACTER_SORT_INSTRUCTIONS, 776)]:
            self.assertLessEqual(len(instructions), before * .5)
            self.assertIn('JSON', instructions)
            self.assertIn('Windows', instructions)

    def test_positive_tags_only_and_identity_priority(self):
        from image_naming import prompt_input, character_sort_input, has_character_sort_hints
        noisy = ('artist:ignored, masterpiece, best quality, amazing quality, very aesthetic, '
                 'absurdres, highres, newest, recent, year 2025, score_9, score_8_up')
        snapshot = dict(positive=noisy + ', 1.5::{garden, [night]}::', negative='secret',
                        core=dict(positive='Garden, stars', negative='hidden'),
                        prompt_chunks=dict(positive=[dict(text='stars, snow', enabled=True),
                                                     dict(text='disabled', enabled=False)],
                                           negative=[dict(text='masked', enabled=True)]),
                        characters=[dict(name='角色 1', positive='red coat', negative='blindfold'),
                                    dict(name='凛', positive='blue eyes', core=dict(positive='blue_eyes, black hair'))])
        prompt, _ = prompt_input(snapshot)
        self.assertEqual(prompt, '场景: garden, night, stars, snow\n角色1: red coat\n角色2(凛): blue eyes, black hair')
        hints, _ = character_sort_input(snapshot)
        self.assertEqual(json.loads(hints.partition('：')[2]), {'primary_character': '凛', '线索': prompt})
        self.assertEqual(prompt_input({'positive': '1girl, sky'}), ('场景: 1girl, sky', []))
        self.assertEqual(prompt_input({'positive': '1.5::Unit_2::'}), ('场景: Unit_2', []))
        self.assertFalse(has_character_sort_hints({'positive': noisy}))
        self.assertIn('无有效正面词', prompt_input(dict(positive=noisy, characters=[dict(name='角色 1')]))[0])
        long = ', '.join(f'extra {i}' for i in range(90))
        prompt, _ = prompt_input(dict(positive=long + ', sunset, walking, copyright:atlas',
                                      characters=[dict(name='凛', positive=long + ', blue eyes, black hair, white dress')]))
        scene, role = prompt.splitlines()
        self.assertLessEqual(len(scene.split(': ', 1)[1]), 260)
        self.assertLessEqual(len(role.split(': ', 1)[1]), 140)
        self.assertIn('sunset, walking, copyright:atlas', scene)
        self.assertIn('blue eyes, black hair, white dress', role)

    def test_compact_references_and_relevant_folders(self):
        from image_naming import NamingIndex, library_naming_context, relevant_folders
        snapshot = dict(positive='silver hair, green eyes, garden', characters=[dict(name='凛')])
        rows = [dict(id=str(i), title=f'冬日{i}' + '雪' * 60 + '尾部', filename=f'目录/{i}.png',
                     snapshot=json.dumps(snapshot), draft=None) for i in range(4)]
        with patch('image_naming.naming_index', return_value=NamingIndex(1, rows, None)):
            result = library_naming_context(object(), '0', snapshot)
        self.assertEqual(len(result['similar_refs']), 2)
        hints = result['hint_text']
        self.assertIn('凛', hints)
        self.assertEqual(hints.count('冬日'), 2)
        self.assertNotRegex(hints, '目录|尾部|similarity|characters|silver hair')
        frequent = [f'常用{i}' for i in range(100)]
        folders = relevant_folders(frequent + ['凛', '凛/冬装', 'Alice_May'], hints + '\n冬装, alice may')
        self.assertEqual(folders, ['凛/冬装', '凛', 'Alice_May', *frequent[:21]])


class AppTests(OfflinePromptTests):
    def setUp(self):
        self.temp=TemporaryLibrary()
        self.root=Path(self.temp.name)
        self.api=Api(self.root)
        self.data,self.comment=fixture()

    def tearDown(self):
        self.temp.cleanup()

    def test_mobile_access_is_opt_in_and_ends_before_store_close(self):
        with patch('mobile_server.ThreadingHTTPServer') as server:
            self.assertFalse(self.api.mobile_server_status()['running'])
            self.assertFalse(self.api.stop_mobile_server()['running'])
            with self.assertRaises(ValueError):
                self.api.reset_mobile_token()
            with self.assertRaises(ValueError):
                self.api.start_mobile_server(-1)
            self.api.bootstrap()
            server.assert_not_called()
        with patch.object(self.api, 'stop_mobile_server') as stop:
            self.api.close()
            stop.assert_called_once_with()

    def test_ui_server_negotiates_one_cached_gzip_payload(self):
        from app import _start_ui_server, render_ui_html
        from urllib.request import Request, urlopen
        payload = render_ui_html().encode('utf-8')
        with patch('app.gzip.compress', wraps=gzip.compress) as compress:
            server, url = _start_ui_server(payload)
            self.addCleanup(server.server_close)
            self.addCleanup(server.shutdown)
            for encoding, zipped in [('', False), ('br, gzip, deflate', True), ('GZIP;q=0.5', True),
                                     ('gzip;q=0, br', False), ('notgzip', False)]:
                headers = {'Accept-Encoding': encoding} if encoding else {}
                with self.subTest(encoding=encoding), urlopen(Request(url, headers=headers), timeout=5) as response:
                    body = response.read()
                    self.assertEqual(response.headers['Vary'], 'Accept-Encoding')
                    self.assertEqual(response.headers['Content-Encoding'], 'gzip' if zipped else None)
                    self.assertEqual(int(response.headers['Content-Length']), len(body))
                    self.assertEqual(gzip.decompress(body) if zipped else body, payload)
                    if zipped:
                        self.assertLess(len(body), len(payload))
                        compressed_length = len(body)
            with urlopen(Request(url+'index.html', headers={'Accept-Encoding': 'gzip'}, method='HEAD'), timeout=5) as response:
                self.assertEqual(int(response.headers['Content-Length']), compressed_length)
                self.assertEqual(response.headers['Content-Encoding'], 'gzip')
                self.assertEqual(response.read(), b'')
            compress.assert_called_once_with(payload, compresslevel=6)

    def test_save_composed_image_single_lossless_png_and_gallery_dimensions(self):
        from app import data_url
        for index, fmt in enumerate(('PNG', 'JPEG', 'WEBP')):
            with self.subTest(fmt=fmt):
                size = (129+index, 311)
                source = io.BytesIO()
                Image.new('RGBA', size, (20, 40, 110, 128)).convert('RGB' if fmt == 'JPEG' else 'RGBA').save(source, fmt)
                with Image.open(source) as decoded:
                    expected = decoded.convert('RGBA').tobytes()
                folder = '分镜/成品' if index else ''
                title = '试排 '+fmt if index else '漫画拼页'
                if index:
                    result = self.api.save_composed_image(base64.b64encode(source.getvalue()).decode(), title, folder)
                else:
                    result = self.api.save_composed_image(data_url(source.getvalue()))
                iid = result['id']
                self.assertEqual(result, {'id': iid, 'title': title, 'folder': folder})
                item = self.api.image(iid)
                self.assertEqual((item['title'], item['folder']), (title, folder))
                path = Path(item['path'])
                self.assertEqual(path.parent, self.root/'images'/folder)
                with Image.open(path) as saved:
                    self.assertEqual((saved.format, saved.size), ('PNG', size))
                    self.assertEqual(saved.convert('RGBA').tobytes(), expected)
                    desk = json.loads(saved.info['NovelAI-Shang'])
                for fields in (desk['metadata'], desk['snapshot'], item['snapshot'], item['metadata']):
                    self.assertTrue(fields['composed_manga'])
                    self.assertEqual((fields['width'], fields['height']), size)
                    self.assertEqual(fields['title'], title)
                card = self.api.gallery_snapshot('', False, full=True)['images'][0]
                self.assertEqual((card['id'], card['width'], card['height']), (iid, *size))
                self.assertEqual(len(list((self.root/'images').rglob('*.png'))), index+1)
                self.assertFalse(list((self.root/'images').rglob('*.json')))
                self.assertNotIn('composed_manga', self.api.activate_image_draft(iid))

    def test_save_composed_image_rejects_bad_inputs_before_archiving(self):
        import struct
        import zlib
        from app import data_url
        gif = io.BytesIO()
        Image.new('RGB', (10, 10)).save(gif, 'GIF')
        for invalid in (None, '', '!!!', data_url(b'not a picture'), data_url(self.data, 'image/webp'),
                        data_url(gif.getvalue()), data_url(self.data, 'text/plain'), data_url(self.data[:60])):
            with self.subTest(prefix=str(invalid)[:28]), self.assertRaises(ValueError):
                self.api.save_composed_image(invalid)
        for folder in ('../outside', 'a/b/c', 'NUL', None):
            with self.subTest(folder=folder), self.assertRaises(ValueError):
                self.api.save_composed_image(data_url(self.data), folder=folder)
        # Oversized IHDR with valid CRC: must be refused before inflating any pixels.
        huge = bytearray(self.data)
        struct.pack_into('>II', huge, 16, 8000, 5001)
        struct.pack_into('>I', huge, 29, zlib.crc32(huge[12:29]))
        with patch('PIL.PngImagePlugin.PngImageFile.load', side_effect=AssertionError('decoded oversized bitmap')):
            with self.assertRaisesRegex(ValueError, '4000 万像素'):
                self.api.save_composed_image(data_url(huge))
        self.assertEqual(self.api.images('', False), [])
        self.assertFalse(list((self.root/'images').iterdir()))

    def test_interface_language_survives_reopen_without_changing_the_draft(self):
        initial = self.api.bootstrap()
        self.assertEqual(initial['ui_language'], 'zh-CN')
        self.api._window = Mock()
        for language, title in [('en', 'NovelAI-Shang Studio'), ('ja', 'NovelAI-Shang スタジオ'),
                                ('zh-CN', 'NovelAI-Shang 工作台')]:
            with self.subTest(language=language):
                self.assertEqual(self.api.save_ui_language(language), language)
                self.api._window.set_title.assert_called_with(title)
                with self.assertRaises(ValueError):
                    self.api.save_ui_language('invalid')
                reopened = Api(self.root).bootstrap()
                self.assertEqual(reopened['ui_language'], language)
                self.assertEqual(reopened['draft'], initial['draft'])

    def test_artist_ai_image_toggle_survives_reopen(self):
        self.assertIs(self.api.bootstrap()['artist_ai_image'], True)
        for enabled in (False, True):
            self.assertIs(self.api.save_artist_ai_image(enabled), enabled)
            with self.assertRaises(ValueError):
                self.api.save_artist_ai_image('false')
            self.assertIs(Api(self.root).bootstrap()['artist_ai_image'], enabled)

    def test_pure_chat_mode_is_global_validated_and_does_not_delete_turns(self):
        from continuous_generation import frame_context
        api = self.api
        context = dict(frame_context(DEFAULT, True), story=None)
        self.assertEqual(api.ai_chat_mode(), 'prompt')
        self.assertEqual(api.bootstrap()['ai_chat_mode'], 'prompt')
        self.assertEqual(api.bootstrap()['version'], PUBLIC_VERSION)
        self.assertEqual(api.set_ai_chat_mode('pure_chat'), 'pure_chat')
        for invalid in (True, 0, None, 'pure', 'prompt ', [], {}):
            with self.subTest(invalid=invalid), self.assertRaisesRegex(ValueError, '对话模式'):
                api.set_ai_chat_mode(invalid)
        reopened = Api(self.root)
        self.assertEqual(reopened.ai_chat_mode(), 'pure_chat')
        self.assertEqual(reopened.bootstrap()['ai_chat_mode'], 'pure_chat')
        with self.assertRaisesRegex(ValueError, '纯净对话开关'):
            reopened.ai_ask('chatgpt', 'hi', 'offline', None, {}, [], 'bad', pure_chat='false')
        for ids in (None, 'photo', [{}]):
            with self.subTest(ids=ids), self.assertRaisesRegex(ValueError, '附件列表无效'):
                reopened.ai_ask('chatgpt', 'hi', 'offline', context, {}, ids, 'bad', budget_draft=DEFAULT)
        with patch.object(reopened._ai, 'ask', return_value={'prompts': {'positive': 'sky'}}) as bridge:
            self.assertEqual(reopened.chatgpt_ask('hi', 'offline', context, {})['prompts']['positive'], 'sky')
            self.assertEqual(bridge.call_args.args[3], context)
            self.assertTrue(bridge.call_args.kwargs['pure_chat'])
        reopened._ai.config['profiles'] = [dict(id='test', provider='compatible', base_url='https://offline.invalid')]
        with patch.object(reopened._ai, '_request', return_value='{"reply":"ok","base_positive":"sky","characters":[]}'):
            result = reopened.ai_ask('test', 'hi', 'offline', context, {}, [], 'pure', budget_draft=DEFAULT)
        self.assertEqual(result['mode'], 'pure_chat')
        self.assertEqual(result['prompts']['positive'], 'sky')
        self.assertEqual(reopened.set_ai_chat_mode('prompt'), 'prompt')
        self.assertEqual(Api(self.root).ai_chat_mode(), 'prompt')
        self.assertEqual(reopened.ai_history('test'), result['history'])

    def test_strict_mode_and_instruction_edits_persist_independently(self):
        from assistant_settings import DEFAULT_INSTRUCTIONS, STRICT_EXECUTION_INSTRUCTIONS, STRICT_INSTRUCTIONS_KEY
        api = self.api
        defaults = dict(prompt=DEFAULT_INSTRUCTIONS, default_prompt=DEFAULT_INSTRUCTIONS,
                        strict_prompt=STRICT_EXECUTION_INSTRUCTIONS, default_strict_prompt=STRICT_EXECUTION_INSTRUCTIONS)
        self.assertEqual(api.ai_instructions(), defaults)
        api.ai_save_instructions('普通固定词')
        edited = api.save_ai_instructions('精确改词', 'strict')
        self.assertEqual(edited, dict(defaults, prompt='普通固定词', strict_prompt='精确改词'))
        self.assertEqual(api._store.get(STRICT_INSTRUCTIONS_KEY, None), '精确改词')
        for mode in ('strict', 'pure_chat', 'prompt'):
            self.assertEqual(api.set_ai_chat_mode(mode), mode)
            restarted = Api(self.root)
            self.assertEqual(restarted.bootstrap()['ai_chat_mode'], mode)
            self.assertEqual(restarted.ai_instructions(), edited)
        with self.assertRaisesRegex(ValueError, '模式'):
            api.ai_save_instructions('无效', 'pure_chat')
        with self.assertRaisesRegex(ValueError, '模式'):
            api.ai_reset_instructions('unknown')
        self.assertEqual(api.ai_instructions(), edited)
        self.assertEqual(api.ai_reset_instructions('strict'), dict(defaults, prompt='普通固定词'))
        self.assertEqual(api.ai_reset_instructions(), defaults)

    def test_strict_protocol_is_minimal_and_viewpoint_reminder_is_turn_only(self):
        from assistant_settings import (assistant_instructions, STRICT_EXECUTION_INSTRUCTIONS,
                                        REPLACE_CLEAN_INSTRUCTIONS, VIEWPOINT_PROTOCOL_INSTRUCTIONS,
                                        viewpoint_turn_reminder)
        api = self.api
        for core in (True, False):
            for clean in (False, True):
                api.save_ai_replace_clean(clean)
                text = assistant_instructions(api._store, core, [], strict_mode=True)
                self.assertTrue(text.startswith(STRICT_EXECUTION_INSTRUCTIONS))
                for marker in ('禁止自由发挥', '逐字原样保留', 'w::...::', '不改生成参数', 'status="ok"', '不无故追问'):
                    self.assertIn(marker, text)
                self.assertEqual('核心锁定已关闭' in text, not core)
                self.assertEqual('跨四区清理直接冲突项' in text, clean)
                self.assertNotRegex(text, '自由构思|原创角色|自由判定|未指明角度时')
                self.assertNotIn(REPLACE_CLEAN_INSTRUCTIONS, text)
                self.assertNotIn(VIEWPOINT_PROTOCOL_INSTRUCTIONS, text)
        for message in ('只改为红色', '不要换视角', '保持原来的俯视', '过肩镜头不变', '不要改成仰拍',
                        '删除 close-up', '只换画风\n画师串：artist:test, POV', '{"positive":"from behind"}'):
            self.assertEqual(viewpoint_turn_reminder(message), '')
        for message, marker in (('改为俯拍', 'from above'), ('仰视', 'from below'), ('切到背面', 'from behind'),
                                ('侧拍', 'profile'), ('过肩', 'over the shoulder'), ('换成POV视角', '观察者退隐'),
                                ('广角', 'wide angle'), ('特写', 'close-up')):
            self.assertIn(marker, viewpoint_turn_reminder(message))

    def test_strict_turn_survives_switch_and_shares_only_prompt_history(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Event
        from assistant_settings import STRICT_TURN
        from continuous_generation import frame_context
        api = self.api
        api.ai_save_instructions('严格版', 'strict')
        api.set_ai_chat_mode('strict')
        api._ai.config['profiles'] = [dict(id='relay', provider='compatible', base_url='https://offline.invalid')]
        context = dict(frame_context(DEFAULT, True), story=None)
        arrived, release = Event(), Event()
        reply = json.dumps(dict(positive='sky', negative='', characters=[]))

        def ask(pid, rid, model='offline', **mode):
            return api.ai_ask(pid, rid, model, context, {}, [], rid, budget_draft=DEFAULT, **mode)

        def wait_for_switch(profile_id):
            arrived.set()
            self.assertTrue(release.wait(8))
            return 'offline'

        with (patch.object(api._chatgpt, '_token', side_effect=wait_for_switch),
              patch.object(api._chatgpt, '_reasoning', return_value=dict(mode='default', effort='default', speed='default')),
              patch.object(api._chatgpt, '_open', return_value=io.BytesIO()) as chat,
              patch('chatgpt_client.read_completed_response', return_value=reply),
              patch.object(api._ai, '_request', return_value=reply) as relay, ThreadPoolExecutor(1) as pool):
            slow = pool.submit(ask, 'chatgpt', 'first')
            try:
                self.assertTrue(arrived.wait(5))
                api.set_ai_chat_mode('prompt')
                ask('relay', 'normal')
                self.assertIn('自由构思', relay.call_args.args[2]['messages'][0]['content'])
            finally:
                release.set()
            self.assertEqual(slow.result(timeout=3)['prompts']['positive'], 'sky')
            strict = chat.call_args.args[1]['instructions']
            self.assertTrue(strict.startswith('严格版'))
            self.assertNotIn('自由构思', strict)
            api.set_ai_chat_mode('pure_chat')
            card = dict(purpose='full', positive='paper', negative='', characters=[], targets=[],
                        selection=dict(positive=True, negative=True, artist=True, characters=[]))
            ask('relay', 'second', 'deepseek-flash', chat_mode='strict', pure_chat=False, references=[card])
            messages = relay.call_args.args[2]['messages']
            self.assertTrue(messages[0]['content'].startswith('严格版'))
            self.assertNotRegex(json.dumps(messages, ensure_ascii=False), '自由构思|自由判定|原创补齐')
            self.assertIn('paper', messages[-1]['content'][1]['text'])
            self.assertEqual([m['role'] for m in messages], ['system', 'user', 'assistant', 'user'])
            self.assertEqual(messages[1]['content'][0]['text'], 'normal')
            self.assertFalse(STRICT_TURN.get())
            ask('relay', 'third', pure_chat=False)
            self.assertIn('自由构思', relay.call_args.args[2]['messages'][0]['content'])
            self.assertEqual(api.ai_chat_mode(), 'pure_chat')
            with self.assertRaisesRegex(ValueError, '对话模式'):
                ask('relay', 'invalid', chat_mode='unknown')
            relay.side_effect = ValueError('offline failure')
            with self.assertRaisesRegex(ValueError, 'offline failure'):
                ask('relay', 'failure', chat_mode='strict')
            self.assertFalse(STRICT_TURN.get())

    def test_pure_chat_concurrent_activity_stays_with_origin_after_switching(self):
        from concurrent.futures import ThreadPoolExecutor
        from continuous_generation import frame_context
        from threading import Event
        api, pid = self.api, 'offline'
        api._ai.config['profiles'] = [dict(id=pid, provider='compatible', base_url='https://offline.invalid')]
        api.set_ai_chat_mode('pure_chat')
        first, second = 'image:one', 'image:two'
        original = api.ai_conversations(pid, first)['active']
        arrived, release = Event(), Event()

        def transport(profile, path, payload, emit, *, send_filter, pure_chat):
            self.assertTrue(pure_chat)
            question = payload['messages'][-1]['content'][0]['text'].split('本次需求：\n')[1]
            if question == 'slow':
                emit('text', '收到一半')
                arrived.set()
                self.assertTrue(release.wait(8))
            return json.dumps(dict(reply='答复：' + question, base_positive=question, base_negative='', characters=[]))

        def ask(rid, workspace, cid):
            return api.ai_ask(pid, rid, 'offline', dict(frame_context(DEFAULT, True), story=None), {}, [], rid,
                              budget_draft=DEFAULT, workspace_id=workspace, conversation_id=cid)

        with patch.object(api._ai, '_request', side_effect=transport), ThreadPoolExecutor(max_workers=2) as pool:
            slow = pool.submit(ask, 'slow', first, original)
            try:
                self.assertTrue(arrived.wait(5))
                state = api.ai_request_status(pid, 'slow', first)
                self.assertEqual((state['status'], state['raw_text'], state['conversation_id']), ('receiving', '收到一半', original))
                self.assertIsNone(api.ai_request_status(pid, 'slow', second))
                new = api.ai_new_chat(pid, first)['active']
                for rid, wid, cid in [('fast', first, new), ('other', second, api.ai_conversations(pid, second)['active'])]:
                    self.assertEqual(pool.submit(ask, rid, wid, cid).result(timeout=3)['prompts']['reply'], '答复：' + rid)
                api.set_ai_chat_mode('prompt')
                self.assertFalse(slow.done())
            finally:
                release.set()
            self.assertEqual(slow.result(timeout=3)['mode'], 'pure_chat')
        self.assertEqual(api.ai_conversations(pid, first)['active'], new)
        self.assertEqual(json.loads(api.ai_history(pid, first)[-1]['content'])['reply'], '答复：fast')
        self.assertEqual(json.loads(api.ai_history(pid, second)[-1]['content'])['reply'], '答复：other')
        self.assertEqual(json.loads(api.ai_select_chat(pid, original, first)['history'][-1]['content'])['reply'], '答复：slow')
        reopened = Api(self.root)
        self.assertEqual(reopened.ai_request_status(pid, '', first)['request_id'], 'fast')
        for rid, workspace in [('slow', first), ('fast', first), ('other', second)]:
            state = reopened.ai_request_status(pid, rid, workspace)
            self.assertEqual((state['operation'], state['status'], json.loads(state['raw_text'])['reply']),
                             ('pure_chat', 'ready', '答复：' + rid))

    def test_pure_chat_image_filter_and_reference_fill_only_the_origin_ai_version(self):
        from continuous_generation import frame_context
        from send_filter_settings import DEFAULT_SEND_FILTER
        api, store = self.api, self.api._store
        iid = linked_draft_fixture(api, self.data)
        source = api.switch_image_prompt_version(iid, 'ai')
        archived_bytes = Path(api.image(iid)['path']).read_bytes()
        api.save_ai_auto_generate(True)
        pid, wid = 'offline', 'image:' + iid
        api._ai.config['profiles'] = [dict(id=pid, provider='compatible', base_url='https://offline.invalid')]
        api._ai.models[pid] = [dict(id='visual', image_input=True), dict(id='text', image_input=False)]
        cid = api.ai_conversations(pid, wid)['active']
        photo = api.ai_import_attachment_bytes('image.png', base64.b64encode(self.data).decode(), wid, pid, cid)
        self.assertEqual(photo['mode'], 'info')
        current = dict(source, advanced_prompts_enabled=True)
        context = dict(frame_context(current, True), story=None, core=current['core'])
        before = copy.deepcopy(context)
        settings = dict(DEFAULT_SEND_FILTER, enabled=True, scene_positive='garden, private', scene_negative='rain',
                        character_positive='blue coat', character_negative='scarf')
        card = dict(purpose='full', positive='private, paper', negative='', characters=[], targets=[],
                    selection=dict(positive=True, negative=True, artist=True, characters=[]))
        answer = dict(reply='换好了', base_positive='moon', base_negative='haze', core=dict(positive='ignored', negative=None),
                      characters=[dict(id=n, name='角色 '+str(n), positive='pose '+str(n), negative='hat') for n in (1, 2)])
        modes = {photo['id']: 'info_image'}
        version = api.image_prompt_version_state(iid)
        with (patch.object(api._ai, '_request', return_value=json.dumps(answer)) as wire,
              patch('ai_skills.normalize_selection', side_effect=AssertionError),
              patch.object(api._ai, 'ask', wraps=api._ai.ask) as bridge):
            for files, image, chosen in (([photo['id']], None, modes), ([], iid, {})):
                with self.assertRaisesRegex(ValueError, '不支持图片'):
                    api.ai_ask(pid, 'hi', 'text', context, {}, files, 'blocked', image, current, settings, cid,
                               workspace_id=wid, image_modes=chosen, pure_chat=True)
            wire.assert_not_called()
            self.assertEqual(api.ai_pending_attachment_ids(wid, pid, cid), [photo['id']])
            result = api.ai_ask(pid, '换成夜景', 'visual', context, {}, [photo['id']], 'chat', iid,
                                current, settings, cid, workspace_id=wid, references=[card], skills=['invalid'],
                                image_modes=modes, pure_chat=True)
            self.assertIsNone(bridge.call_args.args[12])
            self.assertTrue(bridge.call_args.args[8])
            self.assertEqual(result['workspace_id'], wid)
            self.assertEqual(result['reference_protection'], [dict(target_id=0, positive='private', negative='')])
            self.assertEqual(context, before)
            self.assertFalse(api.ai_pending_attachment_ids(wid, pid, cid))
            blocks = wire.call_args.args[2]['messages'][-1]['content']
            self.assertEqual([part['type'] for part in blocks], ['text', 'text', 'image_url', 'image_url', 'text'])
            editor = json.JSONDecoder().raw_decode(blocks[0]['text'].split('\n', 1)[1])[0]
            self.assertTrue(editor['core']['positive_locked'])
            self.assertIn('stars', editor['positive'])
            self.assertEqual(editor['reference_image']['id'], iid)
            self.assertIn('watercolor', blocks[1]['text'])
            self.assertIn('paper', blocks[4]['text'])
            self.assertNotRegex(' '.join(b['text'] for b in blocks if 'text' in b), r'private|rain|blue coat|scarf')
            for part in blocks[2:4]:
                binary = base64.b64decode(part['image_url']['url'].split(',')[1])
                with Image.open(io.BytesIO(binary)) as picture:
                    self.assertNotIn('Comment', picture.info)
                    self.assertNotIn('Description', picture.info)
        prompts = result['prompts']
        self.assertEqual((prompts['reply'], prompts['positive'], prompts['negative']), ('换好了', 'moon', 'haze'))
        self.assertEqual([c['positive'] for c in prompts['characters']], ['pose 1', 'pose 2'])
        self.assertIsNone(prompts['core']['positive'])
        self.assertEqual(api.image_prompt_version_state(iid), version)
        with self.assertRaisesRegex(ValueError, '工作区'):
            api.ai_applied(pid, 'chat', True, 'write', 'draft')
        for wrong in ('draft', None):
            with self.assertRaisesRegex(ValueError, '任务不存在'):
                api.ai_generation_status(pid, 'chat', 'submitted', '', 1, 0, wrong)
        updated = copy.deepcopy(current)
        updated.update(positive=prompts['positive'], negative=prompts['negative'])
        for owner, change in zip(updated['characters'], prompts['characters']):
            owner.update(positive=change['positive'], negative=change['negative'])
        target, plan = dict(kind='image', image_id=iid, draft=current), dict(image_information=True, draft=updated)
        self.assertTrue(api.ai_apply_target(target, plan))
        self.assertEqual(api.ai_applied(pid, 'chat', True, 'write', wid)['status'], 'applied')
        job = api.ai_auto_generation_snapshot(target, plan)['draft']
        self.assertEqual((job['positive'], job['core'], job['count']), ('moon', source['core'], source['count']))
        saved = api.ai_generation_status(pid, 'chat', 'submitted', 'offline', 1, 0, wid)
        self.assertEqual(saved['auto_generation']['status'], 'submitted')
        self.assertEqual(api.switch_image_prompt_version(iid, 'original')['positive'], self.comment['prompt'])
        self.assertEqual(api.switch_image_prompt_version(iid, 'ai')['positive'], 'moon')
        path = Path(api.image(iid)['path'])
        with Image.open(path) as edited, Image.open(io.BytesIO(archived_bytes)) as original:
            self.assertEqual(edited.tobytes(), original.tobytes())
            desk = json.loads(edited.info['NovelAI-Shang'])
            self.assertEqual(desk['snapshot'], json.loads(original.info['NovelAI-Shang'])['snapshot'])
            self.assertEqual(desk['draft']['positive'], 'moon')
        self.assertFalse(path.with_suffix('.json').exists())

    def test_precise_reference_quick_mount_retypes_without_duplicating_or_resetting_settings(self):
        api = self.api
        iid = api._store.archive(self.data, '底图')
        ref = api.precise_reference_from_image(iid)
        paused = dict(ref, name='原设置', type='style', strength=.65, fidelity=.55, enabled=False)
        draft = dict(DEFAULT, precise_references=[paused])
        api.save_draft(draft)
        project = api.create_workflow('分镜', draft)
        image = api._store.archive(fixture(color='red')[0], '图稿', draft)
        targets = [dict(kind='draft'), dict(kind='image', image_id=image),
                   dict(kind='workflow', project_id=project['id'], scene_id=project['active'])]
        for target in targets:
            expected = dict(paused, enabled=True)
            self.assertEqual(api.append_precise_references(target, [ref]), [expected])
            for kind in ('character', 'character&style', 'style'):
                chosen = dict(ref, type=kind)
                expected = dict(expected, type=kind)
                self.assertEqual(api.append_precise_references(target, [chosen, chosen], True), [expected])
                self.assertEqual(api.append_precise_references(target, [ref]), [expected])
                self.assertEqual(api.recent_precise_references()[0]['type'], kind)
        self.assertEqual(api._store.get('draft', {})['precise_references'], [expected])
        self.assertEqual(api._store.get('image_draft:' + image, {})['precise_references'], [expected])
        self.assertEqual(api.workflow(project['id'])['scenes'][0]['parameters']['precise_references'], [expected])

    def test_transient_edit_image_is_clean_once_and_absent_from_saved_conversations(self):
        from assistant_settings import ACTIVE_EDIT_TURN
        from continuous_generation import frame_context
        api = self.api
        api._ai.config['profiles'] = [dict(id='relay', provider='compatible', base_url='https://offline.invalid')]
        api._ai.models['relay'] = [dict(id='visual', image_input=True), dict(id='text', image_input=False)]
        active = dict(edit_mode='infill', strength=1, noise=0, has_mask=True, mask_coverage=.125,
                      keep_original=True, source_matches_draft=False, precise_references=[])
        context = dict(frame_context(DEFAULT, True), story=None, active_edit_context=active)
        encoded = base64.b64encode(self.data).decode()
        url = 'data:image/png;base64,' + encoded

        def send(rid, image, model='visual', **kwargs):
            return api.ai_ask('relay', '修好左手', model, context, {}, [], rid, budget_draft=DEFAULT,
                              transient_edit_image=image, **kwargs)

        with patch.object(api._ai, '_request', return_value='{"positive":"sky","characters":[]}') as wire:
            with self.assertRaisesRegex(ValueError, '不支持图片'):
                send('unsupported', url, 'text')
            with self.assertRaises(ValueError):
                send('invalid', 'data:image/png;base64,!!')
            with patch('ai_attachments.MAX_BYTES', len(self.data) - 1), self.assertRaisesRegex(ValueError, '20 MB'):
                send('oversized', encoded)
            with self.assertRaisesRegex(ValueError, '改图联动'):
                api.ai_ask('relay', '修好左手', 'visual', dict(context, active_edit_context=dict(active, image=url)),
                           {}, [], 'injection', budget_draft=DEFAULT)
            for name in (url, '/private/sample.png', 'file:///private.png', 'X:/private/example.png'):
                edit = dict(active, precise_references=[dict(name=name, type='style', strength=.8)])
                with self.subTest(name=name), self.assertRaisesRegex(ValueError, '精确参考联动'):
                    api.ai_ask('relay', '修好左手', 'visual', dict(context, active_edit_context=edit),
                               {}, [], 'bad-name', budget_draft=DEFAULT)
            wire.assert_not_called()
            send('local', url)
            text, photo = wire.call_args.args[2]['messages'][-1]['content']
            self.assertIn('当前处于局部重绘模式', text['text'])
            self.assertNotIn('base64', text['text'])
            self.assertEqual(json.JSONDecoder().raw_decode(text['text'].split('\n', 1)[1])[0]['active_edit_context'], active)
            clean = photo['image_url']['url'].split(',')[1]
            with Image.open(io.BytesIO(base64.b64decode(clean))) as image, Image.open(io.BytesIO(self.data)) as original:
                self.assertEqual(image.tobytes(), original.tobytes())
                self.assertEqual(image.info, {})
            self.assertIsNone(ACTIVE_EDIT_TURN.get())
            self.assertEqual(context['active_edit_context'], active)
            api.ai_ask('relay', '下一轮', 'visual', dict(frame_context(DEFAULT, True), story=None),
                       {}, [], 'next', budget_draft=DEFAULT)
            self.assertNotRegex(json.dumps(wire.call_args.args[2]), 'image_url|base64|active_edit_context')
            raw = api._store.run("SELECT value FROM state WHERE key='ai_conversations_v1:relay'")[0]['value']
            self.assertNotIn(encoded, raw)
            self.assertNotIn(clean, raw)
            self.assertNotIn('base64', raw)
            receipt, = json.loads(raw)['items'][0]['messages'][0]['attachments']
            self.assertTrue(receipt['turn_only'])
            self.assertNotIn('data', receipt)
            self.assertFalse(receipt['preview'])
            iid = api._store.archive(self.data, '底图')
            send('gallery', 'not-base64', current_image_id=iid)
            text, photo = wire.call_args.args[2]['messages'][-1]['content']
            self.assertIn(iid, text['text'])
            self.assertEqual(photo['type'], 'image_url')
            self.assertEqual(photo['image_url']['url'].split(',')[1], clean)

    def test_pure_chat_reverse_keeps_the_example_without_reverse_writing_instructions(self):
        from continuous_generation import frame_context
        from image_prompt_reverse import set_example
        api = self.api
        iid = api._store.archive(self.data, '示例')
        set_example(api._store, iid)
        api._ai.config['profiles'] = [dict(id='relay', provider='compatible', base_url='https://offline.invalid')]
        api._ai.models['relay'] = [dict(id='visual', image_input=True)]
        spec = dict(action='reverse', example_id=iid, result_id=None)
        draft = dict(DEFAULT, positive='sky')
        with (patch('image_prompt_reverse.request_text', side_effect=AssertionError),
              patch.object(api._ai, '_request', return_value='{"reply":"ok","base_positive":"moon","characters":[]}') as wire):
            reply = api.ai_ask('relay', '改成月夜', 'visual', dict(frame_context(draft, True), story=None), {}, [],
                               'reverse', budget_draft=draft, workspace_id='image:'+iid, reverse_images=spec, pure_chat=True)
        text, image = wire.call_args.args[2]['messages'][-1]['content']
        self.assertEqual(image['type'], 'image_url')
        context = json.JSONDecoder().raw_decode(text['text'].split('\n', 1)[1])[0]
        self.assertEqual(context['reference_image'], dict(type='prompt_reverse', **spec))
        self.assertTrue(text['text'].endswith('本次需求：\n改成月夜'))
        self.assertEqual(reply['prompts']['positive'], 'moon')

    def test_gallery_reference_active_branch_is_read_only_and_pixels_are_clean(self):
        api, store = self.api, self.api._store
        iid = linked_draft_fixture(api, self.data)
        other = store.archive(fixture(False, 'blue')[0], '正在编辑')
        api.activate_image_draft(other)
        path = Path(api.image(iid)['path'])
        original = path.read_bytes()

        def state():
            return [store.run('SELECT * FROM ' + table + ' ORDER BY rowid')
                    for table in ('state', 'images', 'gallery_versions', 'revisions')]

        before = state()
        ref = api.ai_gallery_reference(iid)
        self.assertEqual(state(), before)
        self.assertEqual(path.read_bytes(), original)
        self.assertFalse(api._attachments.pending)
        self.assertEqual(set(ref), {'title', 'prompt', 'ai_image', 'image_notice'})
        self.assertEqual((ref['title'], ref['image_notice']), ('原图', ''))
        self.assertEqual(ref['prompt'], dict(positive='watercolor,\nstars,\nnight garden', negative='rain',
            characters=[dict(name='角色 1', positive='black hair, red coat', negative='hat'),
                        dict(name='岚', positive='blue coat', negative='mask,\nhat,\nscarf')]))
        self.assertNotRegex(json.dumps(ref), r'locked|core_id|prompt_chunks|precise_references|centers|filename|path')
        prefix, encoded = ref['ai_image'].split(',', 1)
        self.assertEqual(prefix, 'data:image/jpeg;base64')
        clean = base64.b64decode(encoded, validate=True)
        with Image.open(io.BytesIO(clean)) as image:
            self.assertEqual((image.mode, image.format, image.size), ('RGB', 'JPEG', (256, 320)))
            self.assertFalse(image.getexif())
            self.assertNotIn('comment', image.info)
        self.assertNotIn(b'NovelAI Desk', clean)
        self.assertNotIn(b'NovelAI-Shang', clean)
        api.switch_image_prompt_version(iid, 'original')
        before = state()
        source = api.ai_gallery_reference(iid)
        self.assertEqual(source['prompt']['positive'], self.comment['prompt'])
        self.assertEqual(source['prompt']['negative'], self.comment['uc'])
        self.assertEqual(source['prompt']['characters'][1]['negative'], 'glasses')
        self.assertEqual(source['ai_image'], ref['ai_image'])
        self.assertEqual(state(), before)

    def test_gallery_reference_explicit_pixels_only_reads_clean_pixels(self):
        api = self.api
        iid = linked_draft_fixture(api, self.data)
        with patch('image_prompt_versions.current', side_effect=AssertionError('unexpected prompt read')):
            ref = api.ai_gallery_reference(iid, pixels_only=True)
        self.assertIsNone(ref['prompt'])
        owner = ('draft', 'chatgpt', 'offline')
        file = api.ai_import_attachment_bytes('图库例图.jpg', ref['ai_image'].split(',')[1], *owner)
        self.assertEqual(file['kind'], 'image')
        self.assertNotIn('image_info', file)
        picture, = api._attachments.resolve([file['id']], *owner)
        with Image.open(io.BytesIO(base64.b64decode(picture['data']))) as image:
            self.assertEqual((image.mode, image.format), ('RGB', 'JPEG'))
            self.assertFalse(image.getexif())
            self.assertNotIn('comment', image.info)
        api.ai_remove_attachment(file['id'], *owner)
        self.assertTrue(api.ai_gallery_reference(iid)['prompt']['positive'])
        Path(api.image(iid)['path']).unlink()
        with self.assertRaisesRegex(ValueError, '原图缺失'):
            api.ai_gallery_reference(iid, pixels_only=True)

    def test_gallery_reference_plain_image_and_only_last_negative_role(self):
        store = self.api._store
        names = [dict(name='角色 ' + str(i), positive=' ', negative='') for i in range(1, 23)]
        snapshot = dict(DEFAULT, positive='  ', negative='\n', characters=names, core=None,
                        path='private/source.png', precise_references=[dict(path='private')])
        plain = store.archive(fixture(False, size=(2560, 1280))[0], '普通图', snapshot)
        before = store.run('SELECT * FROM state ORDER BY key')
        ref = self.api.ai_gallery_reference(plain)
        self.assertIsNone(ref['prompt'])
        self.assertEqual(store.run('SELECT * FROM state ORDER BY key'), before)
        owner = ('draft', 'chatgpt', 'offline')
        file = self.api.ai_import_attachment_bytes('普通图.jpg', ref['ai_image'].split(',')[1], *owner)
        self.assertEqual(file['kind'], 'image')
        self.assertNotIn('image_info', file)
        pixels, = self.api._attachments.resolve([file['id']], *owner)
        data = base64.b64decode(pixels['data'])
        self.assertNotIn(b'private', data)
        with Image.open(io.BytesIO(data)) as image:
            self.assertEqual(image.size, (2048, 1024))
        self.api.ai_remove_attachment(file['id'], *owner)
        names[-1]['negative'] = '1.2::hat::'
        iid = store.archive(fixture(False, 'green')[0], '只有角色负面', snapshot)
        ref = self.api.ai_gallery_reference(iid)
        self.assertEqual(len(ref['prompt']['characters']), 22)
        self.assertEqual(ref['prompt']['characters'][-1], dict(name='角色 22', positive='', negative='1.2::hat::'))
        self.assertNotIn('private', json.dumps(ref))

    def test_gallery_reference_missing_or_invalid_image_never_uses_a_client_path(self):
        api, store = self.api, self.api._store
        for invalid in (None, '', ['not an id'], '../outside.png', str(store.db)):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                api.ai_gallery_reference(invalid)
        iid = store.archive(self.data, '有词')
        path = Path(api.image(iid)['path'])
        path.write_bytes(b'not an image')
        broken = api.ai_gallery_reference(iid)
        self.assertIsNone(broken['ai_image'])
        self.assertIn('净图', broken['image_notice'])
        path.unlink()
        missing = api.ai_gallery_reference(iid)
        self.assertIsNone(missing['ai_image'])
        self.assertIn('缺失', missing['image_notice'])
        self.assertEqual(missing['prompt']['positive'], self.comment['prompt'])
        plain = store.archive(fixture(False)[0], '无词')
        Path(api.image(plain)['path']).unlink()
        with self.assertRaisesRegex(ValueError, '暂无保存提示词.*缺失'):
            api.ai_gallery_reference(plain)
        store.run('UPDATE images SET filename=? WHERE id=?', ('../library.sqlite3', iid))
        with self.assertRaises(ValueError):
            api.ai_gallery_reference(iid)

    def test_gallery_reference_filtered_wire_and_adopted_protection(self):
        from continuous_generation import frame_context
        from send_filter_settings import DEFAULT_SEND_FILTER
        api = self.api
        snap = dict(DEFAULT, positive='1.4::artist:lake::, watercolor', negative='glare, noise',
                    characters=[dict(name='岚', positive='blue coat, braid', negative='hat, fog')])
        ref = api.ai_gallery_reference(api._store.archive(self.data, '资料', snap))
        current = dict(DEFAULT, positive='garden')
        context = dict(frame_context(current, True), story=None)
        rules = dict(DEFAULT_SEND_FILTER, enabled=True, scene_positive='artist:lake', scene_negative='glare',
                     character_positive='blue coat', character_negative='hat')
        mask = dict(positive=True, negative=True)
        owner = ('draft', 'chatgpt', api.ai_conversations('chatgpt', 'draft')['active'])
        with (patch.object(api, 'ai_prompt_budget', return_value={}),
              patch.object(api._ai, 'image_input_support', return_value=True),
              patch.object(api._chatgpt, '_token', return_value='offline'),
              patch.object(api._chatgpt, '_reasoning', return_value=dict(mode='default', effort='default', speed='default')),
              patch('chatgpt_client.open_response', side_effect=lambda *a, **k: io.BytesIO()) as wire,
              patch('chatgpt_client.read_completed_response', return_value=json.dumps(dict(positive='sky', negative='', characters=[])))):
            for message, purpose in [('只换画风', 'style'), ('只留角色重画', 'style'), ('局部改图', 'full')]:
                with self.subTest(message=message):
                    file = api.ai_import_attachment_bytes('图库例图.jpg', ref['ai_image'].split(',')[1], *owner)
                    card = dict(ref['prompt'], purpose=purpose, image_id=file['id'], adopt=dict(positive=[0], negative=[]),
                                selection=dict(mask, artist=True, characters=[mask]), targets=[1 if purpose=='full' else None])
                    reply = api.ai_ask('chatgpt', message, 'offline', context, {}, [file['id']], message,
                                       budget_draft=current, send_filter=rules, conversation_id=owner[2],
                                       workspace_id='draft', references=[card])
                    blocks = json.loads(wire.call_args.args[0].data)['input'][-1]['content']
                    self.assertEqual([block['type'] for block in blocks], ['input_text', 'input_text', 'input_image'])
                    self.assertEqual(blocks[2]['image_url'], ref['ai_image'])
                    self.assertNotIn('watercolor', blocks[0]['text'])
                    sent = json.loads(blocks[1]['text'].split('\n', 1)[1])
                    self.assertEqual((sent['positive'], sent['negative']), ('watercolor', 'noise'))
                    expected = [dict(target_id=0, positive='1.4::artist:lake::', negative='')]
                    if purpose == 'full':
                        role, = sent['characters']
                        self.assertEqual((role['positive'], role['negative']), ('braid', 'fog'))
                        expected[0]['negative'] = 'glare'
                        expected.append(dict(target_id=1, name='岚', positive='blue coat', negative='hat'))
                    else:
                        self.assertEqual(sent['characters'], [])
                    self.assertEqual(reply['reference_protection'], expected)
                    self.assertFalse(api._attachments.pending)

    def test_reference_intent_overrides_default_purpose_without_target(self):
        from ai_attachments import content_blocks, reference_attachments
        from send_filter_settings import reference_protection, DEFAULT_SEND_FILTER
        mask = dict(positive=True, negative=True)
        for purpose in ('style', 'full'):
            card = dict(purpose=purpose, positive='artist:lake', negative='', targets=[None], target_modes=[None],
                        characters=[dict(name='岚', positive='coat, waving', negative='hat')],
                        selection=dict(mask, artist=True, characters=[mask]), adopt=dict(positive=[],negative=[]))
            files = reference_attachments([card], 6)
            self.assertEqual(reference_protection(files, [card], DEFAULT_SEND_FILTER), [])
            for protocol in ('responses','claude','chat'):
                with self.subTest(purpose=purpose, protocol=protocol):
                    block = content_blocks('换成画师串里的角色', files, protocol)[1]['text']
                    usage, body = block.split('\n', 1)
                    for term in ('本轮意图', '没有 target_id', '自由判定替换角色、新增角色', '原创补齐',
                                 '动作、服饰、构图', 'status="ok"', '锁定核心与只读词块'):
                        self.assertIn(term, usage)
                    self.assertNotRegex(usage, '严禁|不得|禁止|仅作为画风参考|needs_input')
                    role, = json.loads(body)['characters']
                    self.assertNotIn('target_id',role)
                    self.assertEqual(role['positive'],'coat, waving')

    def test_full_reference_modes_on_wire_and_new_slot_guard(self):
        from continuous_generation import frame_context
        from send_filter_settings import DEFAULT_SEND_FILTER
        api = self.api
        current = dict(DEFAULT, positive='garden', characters=[dict(name='原角色', positive='black hair', negative='')])
        context = dict(frame_context(current, True), story=None)
        rules = dict(DEFAULT_SEND_FILTER, enabled=True, character_positive='red hair, cape', character_negative='hat')
        mask = dict(positive=True, negative=True)
        card = dict(purpose='full', positive='', negative='', targets=[2, None, 1],
                    target_modes=['replace', None, 'action_only'],
                    selection=dict(mask, artist=True, characters=[mask, dict(positive=False, negative=False), mask]),
                    characters=[dict(name='新增', positive='1.5::cape::, jump', negative='hat'),
                                dict(name='忽略', positive='hidden', negative='hidden'),
                                dict(name='借动作', positive='red hair, wave', negative='hat')])
        cid = api.ai_conversations('chatgpt', 'draft')['active']
        def submit(ref):
            return api.ai_ask('chatgpt', '完整改图', 'offline', context, {}, [], 'modes',
                              budget_draft=current, send_filter=rules, conversation_id=cid,
                              workspace_id='draft', references=[ref])
        with (patch.object(api, 'ai_prompt_budget', return_value={}),
              patch.object(api._chatgpt, '_token', return_value='offline'),
              patch.object(api._chatgpt, '_reasoning', return_value=dict(mode='default', effort='default', speed='default')),
              patch('chatgpt_client.open_response', return_value=io.BytesIO()) as wire,
              patch('chatgpt_client.read_completed_response', return_value=json.dumps(dict(positive='garden', characters=[
                  dict(id=1, positive='wave'), dict(id=2, positive='jump')])))):
            with self.assertRaisesRegex(ValueError, '已有的目标角色'):
                submit(dict(card, targets=[1, None, 2]))
            wire.assert_not_called()
            reply = submit(card)
        text = json.loads(wire.call_args.args[0].data)['input'][-1]['content'][1]['text']
        usage, data = text.split('\n', 1)
        for term in ('目标角色 2 可直接采用参考角色 1', '目标角色 1 默认只借用参考角色 3 的动作、姿势、肢体位置、互动与表情配合',
                     '保留当前姓名、身份、外貌、服装与核心', '本轮文字明确要求换角时按要求更新可编辑部分'):
            self.assertIn(term, usage)
        self.assertNotRegex(text, '忽略|hidden|借动作|red hair|cape|hat')
        self.assertEqual(json.loads(data)['characters'], [
            dict(id=1, name='角色 1', positive='jump', negative='', target_id=2, target_mode='replace'),
            dict(id=2, positive='', negative=''),
            dict(id=3, name='角色 3', positive='wave', negative='', target_id=1, target_mode='action_only')])
        self.assertEqual(reply['reference_protection'], [
            dict(target_id=2, name='新增', positive='1.5::cape::', negative='hat'),
            dict(target_id=1, target_mode='action_only', positive='', negative='')])

    def test_picker_import_reports_partial_success_and_stops_on_first_error(self):
        from unittest.mock import Mock
        paths = [self.root/name for name in ('第一张.png', '损坏.png', '未处理.png')]
        paths[0].write_bytes(self.data)
        paths[1].write_bytes(b'not an image')
        paths[2].write_bytes(fixture(color='#112233')[0])
        window = self.api._window = Mock()
        window.create_file_dialog.return_value = list(map(str, paths))
        with patch.dict('sys.modules', webview=Mock()), self.assertRaisesRegex(
                ValueError, '已导入 1 张.*损坏.png.*导入失败：.+未处理 1 张'):
            self.api.import_images()
        self.assertEqual([call.args[0] for call in window.evaluate_js.call_args_list],
                         ['showImageImportProgress(1, 3)', 'showImageImportProgress(2, 3)'])
        self.assertEqual([row['title'] for row in self.api.images('', False)], ['第一张'])

    def test_picker_cancel_and_success_keep_order_and_destination(self):
        from unittest.mock import Mock
        paths = [self.root/'一.png', self.root/'二.png']
        for path, color in zip(paths, ['#111111', '#222222']):
            path.write_bytes(fixture(color=color)[0])
        self.api.create_folder('原目录')
        self.api.set_archive_folder('原目录')
        window = self.api._window = Mock()
        window.create_file_dialog.side_effect = [None, list(map(str, paths))]
        window.evaluate_js.side_effect = lambda script: self.api.set_archive_folder('')
        with patch.dict('sys.modules', webview=Mock()):
            self.assertEqual(self.api.import_images(), [])
            window.evaluate_js.assert_not_called()
            ids = self.api.import_images()
        self.assertEqual([self.api.image(i)['title'] for i in ids], ['一', '二'])
        self.assertEqual([self.api.image(i)['folder'] for i in ids], ['原目录', '原目录'])

    def direct_study(self, source=None):
        from unittest.mock import Mock
        api = self.api
        if source is None:
            source = api._store.archive(self.data, '目标')
        api._token = Mock(return_value='offline-A')
        api.account = Mock(return_value=dict(tier=3, active=True, anlas=100, usage=None))
        packet = io.BytesIO()
        with zipfile.ZipFile(packet, 'w') as z:
            z.writestr('image.png', fixture(color='#112233')[0])
        api._request = Mock(return_value=packet.getvalue())
        prompt = dict(positive_prompt='garden', negative_prompt='', characters=[])
        api._ai.research_session = Mock(return_value=Mock(return_value=prompt))
        selection = dict(pid='local_codex', model='Codex CLI', direct=True, direct_command='看图写词',
                         workspace_id='image:'+source, window_id='tab', include_restricted=False)
        return dict(image_id=source, example_id=source, result_id=None, version=None, goal='初始', online=False,
                    rounds=2, batch=1, patience=0, budget=100, settings=None, selection=selection)

    def test_reverse_attachments_keep_more_detail_than_naming(self):
        from image_naming import image_input
        from image_prompt_reverse import _study_images, prepare_request, set_example

        def sizes(items):
            result = []
            for item in items:
                with Image.open(io.BytesIO(base64.b64decode(item['data']))) as image:
                    result.append(image.size)
            return result

        store = self.api._store
        data, _ = fixture(size=(1600, 900))
        source = store.archive(data, '示例')
        set_example(store, source)
        trial = store.archive(fixture(size=(900, 1600))[0], '样张', parent_id=source)
        spec = dict(action='refine', example_id=source, result_id=trial)
        _, attachments = prepare_request(store, 'image:' + source, spec, {})
        self.assertEqual(sizes(image_input(data)[1]), [(448, 252)])
        self.assertEqual(sizes(attachments), [(1024, 576), (576, 1024)])
        self.assertEqual(sizes(_study_images(store, source, trial)), [(1024, 576), (576, 1024)])

    def test_reverse_original_sizes_quote_trial_and_iteration(self):
        api = self.api
        for size, expected in IMAGE_SIZES:
            with self.subTest(size=size):
                data, _ = fixture(size=size)
                source = api.image_reverse_import('目标.png', base64.b64encode(data).decode())
                self.assertEqual(api.image_reverse_state(source)['example_id'], source)
                spec = self.direct_study(source)
                spec.update(rounds=1, single=size == (40, 40), unlimited=size == (1080, 1920))
                # Simulate a window opened before the upgrade, still holding raw pixel dimensions.
                frame = dict(DEFAULT, width=size[0], height=size[1], positive='garden', seed=0)
                prepared = api.reverse_auto_prepare(spec, frame)
                rid = prepared['id']
                cost = estimate_cost(dict(frame, width=expected[0], height=expected[1]), api.account.return_value)
                self.assertEqual(prepared['quote']['total'], cost['total'])
                version = api.reverse_auto_step(rid, 'plan')['version']['number']
                auto = api.reverse_auto_generate(rid, frame, 'auto-' + rid)
                if not spec['single']:
                    api._ai.research_session.return_value.return_value = dict(
                        composition=20, subject=20, style=20, lighting=20, evidence='构图', fix='光线')
                    scored = api.reverse_auto_step(rid, 'score')
                    self.assertEqual(scored['phase'], 'plan' if spec['unlimited'] else 'done')
                api.reverse_auto_close(rid)
                trial = api.reverse_trial_generate(source, source, version, frame, cost['per_image'], None, 'trial-' + rid)
                for result in (auto, trial):
                    self.assertEqual(result['status'], 'generated')
                    actual = api.reverse_trial_prompt(source, source, result['ids'][0])
                    self.assertEqual((actual['width'], actual['height']), expected)
                    self.assertEqual((actual['seed'], actual['prompt']['positive']), (0, 'garden'))
                self.assertEqual((frame['width'], frame['height']), size)
                self.assertEqual(api._request.call_count, 2)

    def test_reverse_dequeue_rechecks_pinned_account_stop_and_manual_trial(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Event
        from time import monotonic
        api, spec = self.api, self.direct_study()
        source = spec['image_id']
        other = api.reverse_auto_prepare(spec, DEFAULT)['id']
        frame = dict(DEFAULT, count=1, positive='garden', seed=42)
        with ThreadPoolExecutor(max_workers=2) as pool:
            for action in ('换号', '停止', '试生成换号'):
                with self.subTest(action=action):
                    api._token.return_value = 'offline-A'
                    rid = api.reverse_auto_prepare(spec, DEFAULT)['id']
                    version = api.reverse_auto_step(rid, 'plan')['version']['number']
                    entered, release = Event(), Event()
                    def hold():
                        entered.set()
                        self.assertTrue(release.wait(10))
                    first = pool.submit(api._generation_queue.run, 'offline-A', 'first', hold)
                    try:
                        self.assertTrue(entered.wait(5))
                        if action == '试生成换号':
                            waiting = pool.submit(api.reverse_trial_generate, source, source, version, frame, 100, None, 'waiting')
                        else:
                            waiting = pool.submit(api.reverse_auto_generate, rid, frame, 'waiting')
                        deadline = monotonic() + 5
                        while not api.generation_status(['waiting']) and monotonic() < deadline:
                            release.wait(.005)
                        self.assertEqual(api.generation_status(['waiting'])['waiting']['position'], 2)
                        if action == '停止':
                            api.reverse_auto_stop(rid)
                        else:
                            api._token.return_value = 'offline-B'
                        api.account.reset_mock()
                    finally:
                        release.set()
                    first.result(timeout=5)
                    with self.assertRaisesRegex(ValueError, '已停止.*重新确认' if action == '停止' else '账号已改变.*重新确认'):
                        waiting.result(timeout=5)
                    api.account.assert_not_called()
                    api._request.assert_not_called()
                    self.assertFalse(api._generation_queue.tasks)
                    self.assertFalse(api._research_jobs[other].stopped)
                    api.reverse_auto_close(rid)
        api._token.return_value = 'offline-A'
        api.reverse_auto_step(other, 'plan')
        self.assertEqual(api.reverse_auto_generate(other, frame, 'independent')['status'], 'generated')
        api._request.assert_called_once()
        api.reverse_auto_close(other)

    def test_reverse_final_send_guard_after_checkpoint(self):
        api, spec = self.api, self.direct_study()
        rid = api.reverse_auto_prepare(spec, DEFAULT)['id']
        api.reverse_auto_step(rid, 'plan')
        def switch_during_quote(token):
            api._token.return_value = 'offline-B'
            return api.account.return_value
        with patch.object(api, 'checkpoint') as checkpoint:
            api.account.side_effect = switch_during_quote
            with self.assertRaisesRegex(ValueError, '账号已改变.*重新确认'):
                api.reverse_auto_generate(rid, dict(DEFAULT, count=1, positive='garden', seed=42), 'quote')
            checkpoint.assert_not_called()
        api.account.side_effect = None
        api.reverse_auto_close(rid)
        for action in ('换号', '停止', '取消'):
            with self.subTest(action=action):
                api._token.return_value = 'offline-A'
                rid = api.reverse_auto_prepare(dict(spec, single=True, rounds=1), DEFAULT)['id']
                api.reverse_auto_step(rid, 'plan')
                def change(*args):
                    if action == '换号':
                        api._token.return_value = 'offline-B'
                    elif action == '停止':
                        api.reverse_auto_stop(rid)
                    else:
                        api.cancel_generation(['pending'])
                frame = dict(DEFAULT, count=1, positive='garden', seed=42)
                with patch.object(api, 'checkpoint', side_effect=change):
                    if action == '取消':
                        self.assertEqual(api.reverse_auto_generate(rid, frame, 'pending')['status'], 'cancelled')
                    else:
                        with self.assertRaisesRegex(ValueError, '重新确认'):
                            api.reverse_auto_generate(rid, frame, 'pending')
                api._request.assert_not_called()
                api.reverse_auto_close(rid)

    def test_reverse_scoring_failure_keeps_trial_and_never_repeats(self):
        from ai_runtime import AIReplyError
        api, spec = self.api, self.direct_study()
        for number, (answer, reason) in enumerate((
                ({'evidence': ' '}, 'evidence'), ({'evidence': '光线', 'fix': ''}, 'fix'),
                (AIReplyError('refused', 'refusal'), '模型拒绝'),
                (AIReplyError('incomplete', '回复不完整'), '不完整')), 1):
            with self.subTest(reason=reason):
                rid = api.reverse_auto_prepare(spec, DEFAULT)['id']
                api.reverse_auto_step(rid, 'plan')
                frame = dict(DEFAULT, count=1, positive='garden', seed=number)
                trial, = api.reverse_auto_generate(rid, frame, str(number))['ids']
                with patch.object(api._research_jobs[rid], 'session', side_effect=[answer]) as score:
                    with self.assertRaisesRegex(ValueError, f'已保存 1 张，V{number} 评分失败，未重复提交.*{reason}') as caught:
                        api.reverse_auto_step(rid, 'score')
                    self.assertNotRegex(str(caught.exception), '未保存版本|未自动重发或生图')
                    for phase in ('score', 'generate'):
                        with self.assertRaisesRegex(ValueError, '未重复提交'):
                            api.reverse_auto_step(rid, phase)
                    score.assert_called_once()
                api.reverse_auto_close(rid)
                source = spec['image_id']
                version = api.reverse_research_state(source)['versions'][-1]
                self.assertEqual((version['trials'], version['auto']['reviews']), ([trial], []))
                self.assertEqual(api.reverse_trial_prompt(source, source, trial)['seed'], number)
                self.assertEqual(api._request.call_count, number)

    def test_reverse_local_image_preflight_before_any_quote(self):
        from image_naming import image_input
        api, spec = self.api, self.direct_study()
        source = spec['image_id']
        trial = api._store.archive(fixture(color='#111111')[0], '样张', parent_id=source)
        def original(iid):
            row = api._store.run('SELECT id,filename FROM images WHERE id=?', (iid,))[0]
            return api._store.image_paths(row)['image.png']
        data = original(source).read_bytes()
        cap = image_input(data)[1][0]['size']
        with patch('ai_attachments.MAX_TOTAL', cap), self.assertRaisesRegex(ValueError, '示例图与对比图.*合计超过 32 MB'):
            api.reverse_auto_prepare(dict(spec, result_id=trial), DEFAULT)
        original(trial).unlink()
        with self.assertRaisesRegex(ValueError, '对比图.*样张.*文件缺失'):
            api.reverse_auto_prepare(dict(spec, result_id=trial), DEFAULT)
        path = original(source)
        with path.open('ab') as f:
            f.truncate(20 * 1024 * 1024 + 1)
        with self.assertRaisesRegex(ValueError, '示例图.*目标.*20 MB'):
            api.reverse_auto_prepare(dict(spec, single=True, rounds=1), DEFAULT)
        path.unlink()
        with self.assertRaisesRegex(ValueError, '示例图.*目标.*文件缺失'):
            api.reverse_auto_prepare(spec, DEFAULT)
        api.account.assert_not_called()
        api._ai.research_session.assert_not_called()
        self.assertFalse(api._research_jobs)

    def test_reverse_favorite_preflight_steering_and_isolation(self):
        from image_naming import image_input
        api, spec = self.api, self.direct_study()
        styles = api._artist_styles()
        text = styles.save(dict(name='蓝色', text='artist:blue'))['id']
        restricted = styles.save(dict(name='受限样本', text='artist:red', category='v5_adult'))['id']
        example = styles.save(dict(name='带图', text='artist:green', image='replace'), self.data)['id']
        def chosen(*ids):
            return dict(spec, selection=dict(spec['selection'], saved_styles=list(ids)))
        for sid, message in (('missing', '已删除'), (restricted, '受限样本.*受限分类')):
            with self.assertRaisesRegex(ValueError, '参考 2.*' + message):
                api.reverse_auto_prepare(chosen(text, sid), DEFAULT)
        with patch('ai_attachments.MAX_TOTAL', 1), self.assertRaisesRegex(ValueError, '参考 1.*带图.*32 MB'):
            api.reverse_auto_prepare(chosen(example), DEFAULT)
        cap = image_input(self.data)[1][0]['size']
        with patch('ai_attachments.MAX_TOTAL', cap), self.assertRaisesRegex(ValueError, '参考 2.*带图.*研究图合计超过 32 MB'):
            api.reverse_auto_prepare(chosen(text, example), DEFAULT)
        styles._paths(example)[0].unlink()
        with self.assertRaisesRegex(ValueError, '参考 2.*带图.*缺失'):
            api.reverse_auto_prepare(chosen(text, example), DEFAULT)
        api.account.assert_not_called()
        api._ai.research_session.assert_not_called()
        rid = api.reverse_auto_prepare(chosen(text), DEFAULT)['id']
        job = api._research_jobs[rid]
        self.assertEqual(job.styles[0]['name'], '蓝色')
        self.assertIsNone(job.styles[0]['image'])
        self.assertEqual(api.reverse_auto_steer(rid, '先提交', []), {'round': 1})
        with self.assertRaisesRegex(ValueError, '受限样本.*移除该参考或结束后调整范围'):
            api.reverse_auto_steer(rid, '不应生效', [restricted])
        self.assertEqual(job.pending_direction, ('先提交', []))
        api.reverse_auto_steer(rid, '最后提交', [text])
        self.assertEqual(job.spec['goal'], '初始')
        self.assertEqual(api.reverse_auto_step(rid, 'plan')['version']['goal'], '最后提交')
        def stop_during_validation(*args, **kwargs):
            api.reverse_auto_stop(rid)
            return []
        with patch.object(styles, 'study_references', side_effect=stop_during_validation):
            with self.assertRaisesRegex(ValueError, '已停止'):
                api.reverse_auto_steer(rid, '迟到方向', [text])
        self.assertIsNone(job.pending_direction)
        api.reverse_auto_close(rid)

    def test_reverse_single_budget_and_numeric_fields(self):
        api, spec = self.api, self.direct_study()
        for key, value, label in (('batch', 51, '每轮张数'), ('rounds', 1.5, '最多轮数'),
                                  ('patience', False, '无提升停轮'), ('budget', 100000, '点数上限')):
            with self.subTest(field=key), self.assertRaisesRegex(ValueError, label):
                api.reverse_auto_prepare({**spec, key: value}, DEFAULT)
        api.account.assert_not_called()
        api.account.return_value['tier'] = 1
        one = dict(spec, single=True, rounds=1, budget=0)
        with self.assertRaisesRegex(ValueError, '超过上限 0 点.*请切回有限轮数调整点数上限，或降低生成成本'):
            api.reverse_auto_prepare(one, DEFAULT)
        for config, calls in ((dict(one, budget=100), 1), (dict(spec, unlimited=True, budget=0), 2)):
            ready = api.reverse_auto_prepare(config, DEFAULT)
            self.assertEqual((ready['quote']['count'], ready['ai_calls']), (1, calls))
            api.reverse_auto_close(ready['id'])
        api._ai.research_session.return_value.assert_not_called()
        api._request.assert_not_called()

    def test_reverse_two_tasks_duplicate_output_and_trial(self):
        from unittest.mock import Mock
        api = self.api
        source = api._store.archive(self.data, '原稿', folder='普通')
        before = api._store.run('SELECT filename FROM images WHERE id=?', (source,))[0]['filename']
        spec = dict(image_id=source, example_id=source, result_id=None, version=None, goal='', online=False,
                    rounds=1, batch=1, patience=1, budget=100, folder='普通', settings=None)
        frame = dict(DEFAULT, count=1, positive='garden', seed=77)
        packet = io.BytesIO()
        with zipfile.ZipFile(packet, 'w') as z:
            z.writestr('image.png', self.data)
        api._request = Mock(return_value=packet.getvalue())
        api._token = Mock(return_value='offline')
        api.account = Mock(return_value=dict(tier=3, active=True, anlas=100, usage=None))
        def ask(rules, data, schema, images):
            if schema['name'] == 'reverse_observe':
                return dict(analysis='构图', keywords=['水彩'])
            return dict(choice=0, rationale='水彩', next_test='色彩', materials=[], blend=[], artist_percent=100,
                        guidance_delta=0, prompt=dict(positive='garden', negative='', characters=[]))
        api._ai.research_session = Mock(return_value=ask)
        jobs = [api.reverse_auto_prepare(dict(spec, selection=dict(pid='local_codex', model='Codex CLI',
                workspace_id='image:'+source, window_id=key)), DEFAULT) for key in ('a', 'b')]
        self.assertFalse((self.root / 'images' / '推理').exists())
        self.assertNotEqual(jobs[0]['folder'], jobs[1]['folder'])
        ids = [source]
        for key, job in zip(('a', 'b'), jobs):
            version = api.reverse_auto_step(job['id'], 'plan')['version']
            self.assertEqual((version['window_id'], version['folder']), (key, job['folder']))
            ids.extend(api.reverse_auto_generate(job['id'], frame, 'gen-' + key)['ids'])
            ids.extend(api.reverse_trial_generate(source, source, version['number'], frame, 100, None, 'try-'+key)['ids'])
            for iid in ids[-2:]:
                row = api._store.run('SELECT filename FROM images WHERE id=?', (iid,))[0]
                self.assertEqual(Path(row['filename']).parent.as_posix(), job['folder'])
                self.assertTrue((self.root / 'images' / row['filename']).is_file())
            api.reverse_auto_close(job['id'])
        self.assertEqual(len(set(ids)), 5)
        self.assertEqual(api._store.run('SELECT filename FROM images WHERE id=?', (source,))[0]['filename'], before)
        self.assertEqual([v['trials'] for v in api.reverse_research_state(source)['versions']], [ids[1:3], ids[3:]])

    def test_reverse_auto_budget_scores_and_best_branch(self):
        from unittest.mock import Mock
        api = self.api
        source = api._store.archive(self.data, '示例')
        api._artist_styles().save({'name': '水彩', 'text': '1.2::artist:leaf::'})
        spec = dict(image_id=source, example_id=source, result_id=None, version=None, goal='水彩', online=False,
                    rounds=4, batch=2, patience=2, budget=0, folder=None, settings=None,
                    selection={'pid': 'local_codex', 'model': 'Codex CLI', 'workspace_id': 'image:' + source})
        frame = dict(copy.deepcopy(DEFAULT), seed=42, positive='garden', scale=5.2)
        scores = iter([20, 23, 22, 20, 18, 17])
        def ask(rules, data, schema, images):
            if schema['name'] == 'reverse_observe':
                if data['round'] > 1:
                    self.assertEqual(data['best_review']['image_id'], ids[1])
                    self.assertEqual(data['last_review']['image_id'], ids[-1])
                    self.assertEqual(data['actual_generation']['seed'], 43)
                    self.assertEqual(data['recent_trials'][0]['version'], data['round'] - 1)
                    self.assertEqual(data['recent_trials'][0]['guidance'], 5.2)
                return {'analysis': '分层', 'keywords': ['水彩']}
            if schema['name'] == 'reverse_version':
                return {'choice': 1, 'rationale': '低饱和', 'next_test': '光线', 'materials': [], 'blend': [], 'artist_percent': 110,
                        'guidance_delta': 2, 'prompt': {'positive': 'garden', 'negative': '', 'characters': []}}
            self.assertEqual(schema['name'], 'reverse_score')
            self.assertEqual(data['actual_generation']['prompt']['positive'], 'garden')
            self.assertIn('丝袜', rules)
            self.assertIn('皮肤', rules)
            self.assertEqual(len(images), 2)
            value = next(scores)
            return dict(composition=value, subject=value, style=value, lighting=value, evidence='构图近似', fix='调整光线')
        packets = []
        for i in range(6):
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, 'w') as z:
                z.writestr('image.png', fixture(color=f'#00550{i}')[0])
            packets.append(buf.getvalue())
        api._ai.research_session = Mock(return_value=Mock(side_effect=ask))
        api._token = Mock(return_value='offline')
        api._request = Mock(side_effect=packets)
        api.account = Mock(return_value=dict(tier=3, active=True, anlas=100, usage=None))
        prepared = api.reverse_auto_prepare(spec, DEFAULT)
        rid = prepared['id']
        self.assertEqual((prepared['quote']['count'], prepared['ai_calls']), (8, 16))
        self.assertFalse(api._ai.research_session.return_value.called)
        ids = []
        for r in range(3):
            state = api.reverse_auto_step(rid, 'plan')
            v = state['version']
            self.assertEqual(v['parent'], 1 if r else None)
            self.assertEqual(v['result_id'], ids[1] if r else None)
            self.assertEqual(v['auto']['scale'], 5.2)
            self.assertIn('1.32::artist:leaf::', v['prompt']['positive'])
            for i in range(2):
                result = api.reverse_auto_generate(rid, dict(frame, seed=42+i), f'image-{r}-{i}')
                ids.extend(result['ids'])
                with self.assertRaisesRegex(ValueError, '未重复'):
                    api.reverse_auto_generate(rid, frame, 'duplicate')
                state = api.reverse_auto_step(rid, 'score')
        self.assertEqual((state['generated'], state['phase'], state['best']['score']), (6, 'done', 92))
        self.assertIn('未提升', state['reason'])
        self.assertEqual(state['best']['image_id'], ids[1])
        api.reverse_auto_close(rid)
        self.assertFalse(api._research_jobs)
        self.assertEqual(api._request.call_count, 6)
        self.assertEqual(api._ai.research_session.call_count, 1)
        saved = Api(self.root).reverse_research_state(source)['versions']
        self.assertEqual([len(v['auto']['reviews']) for v in saved], [2, 2, 2])
        self.assertEqual(saved[0]['auto']['reviews'][1]['seed'], 43)
        self.assertNotIn('offline', json.dumps(saved))

    def test_reverse_continuous_crosses_limits_and_preserves_trial_prompts(self):
        from unittest.mock import Mock
        api = self.api
        source = api._store.archive(self.data, '样例')
        api._artist_styles().save({'name':'水彩', 'text':'artist:alpha, artist:beta, artist:gamma, 1.2::artist:leaf::'})
        spec = dict(image_id=source, example_id=source, result_id=None, version=None, goal='', online=False,
                    unlimited=True, batch=2, folder=None, settings=None,
                    selection={'pid':'local_codex', 'model':'Codex CLI', 'workspace_id':'image:'+source})
        def reply(rules, data, schema, images):
            if schema['name'] == 'reverse_observe':
                return dict(analysis='构图', keywords=['水彩'])
            if schema['name'] == 'reverse_version':
                return dict(choice=1, rationale='水彩', next_test='色彩', materials=[], blend=[dict(index=1,percent=25)], artist_percent=100, guidance_delta=0,
                            prompt=dict(positive='garden', negative='', characters=[]))
            self.assertEqual(len(images),2)
            self.assertNotEqual(images[0]['data'],images[1]['data'])
            return dict(composition=12, subject=20, style=12, lighting=12, evidence='构图', fix='调整')
        api._ai.research_session = Mock(return_value=Mock(side_effect=reply))
        api._token = Mock(return_value='offline')
        api.account = Mock(return_value=dict(tier=1, active=True, anlas=20000, usage=None))
        packet = io.BytesIO()
        with zipfile.ZipFile(packet, 'w') as z:
            z.writestr('image.png', fixture(color='#123456')[0])
        api._request = Mock(return_value=packet.getvalue())
        for bad in [dict(batch=0), dict(batch=51), dict(unlimited=1)]:
            with self.assertRaises(ValueError):
                api.reverse_auto_prepare({**spec, **bad}, DEFAULT)
        prepared = api.reverse_auto_prepare(spec, DEFAULT)
        rid = prepared['id']
        self.assertEqual((prepared['quote']['count'], prepared['ai_calls']), (2,4))
        self.assertFalse(api._request.called)
        self.assertFalse(api._ai.research_session.return_value.called)
        job = api._research_jobs[rid]
        job.round, job.generated, job.flat = 25, 50, 24
        from network_transport import UnsentConnectionError
        with patch.object(api, 'account', side_effect=UnsentConnectionError('offline')):
            self.assertEqual(api.reverse_auto_step(rid, 'plan')['status'], 'retry_connection')
        self.assertEqual((job.phase, job.round, job.generated), ('plan', 25, 50))
        self.assertFalse(api._ai.research_session.return_value.called)
        self.assertEqual(prepared['quote']['after'], 20000 - prepared['quote']['total'])
        for n in range(2):
            state = api.reverse_auto_step(rid, 'plan')
            self.assertTrue(state['version']['prompt']['positive'].startswith('garden, artist:alpha'))
            for i in range(2):
                frame = dict(DEFAULT, positive='real request', negative='extra', seed=100+n*2+i, count=1)
                if n == i == 0:
                    with patch.object(api, '_request', side_effect=UnsentConnectionError('offline')):
                        self.assertEqual(api.reverse_auto_generate(rid, frame, 'lost')['status'], 'retry_connection')
                    self.assertEqual((job.phase, job.generated), ('generate', 50))
                    self.assertFalse(api._generation_queue.tasks)
                    self.assertEqual(api._ai.research_session.return_value.call_count, 2)
                result = api.reverse_auto_generate(rid, frame, 'continuous-'+str(frame['seed']))
                if n == i == 0:
                    self.assertEqual(len(api.revisions()), 1)
                state = api.reverse_auto_step(rid, 'score')
                self.assertEqual(state['version']['auto']['reviews'][-1]['image_id'],result['ids'][0])
            self.assertEqual(state['phase'], 'plan')
        self.assertEqual((state['generated'], state['round']), (54,27))
        sent = api.reverse_trial_prompt(source, source, result['ids'][0])
        self.assertEqual((sent['prompt']['positive'], sent['prompt']['negative']), ('real request','extra'))
        api.account.return_value['anlas'] = 0
        before = api._ai.research_session.return_value.call_count
        with self.assertRaisesRegex(ValueError, '余额不足'):
            api.reverse_auto_step(rid, 'plan')
        self.assertEqual(api._ai.research_session.return_value.call_count, before)
        api.reverse_auto_close(rid)
        api.account.return_value['anlas'] = 20000
        finite = dict(spec,unlimited=False,batch=8,rounds=35,patience=0,budget=99999)
        large = api.reverse_auto_prepare(finite, DEFAULT)
        quote = large['quote']
        self.assertEqual((quote['count'],large['ai_calls']), (280,350))
        self.assertEqual(quote['total'], quote['per_image'] * 280)
        self.assertEqual(quote['after'],20000-quote['total'])
        api.reverse_auto_close(large['id'])
        with self.assertRaisesRegex(ValueError, '超过上限'):
            api.reverse_auto_prepare(dict(finite,budget=quote['total']-1), DEFAULT)
        api.account.return_value['anlas'] = quote['total']-1
        with self.assertRaisesRegex(ValueError, '余额不足'):
            api.reverse_auto_prepare(finite, DEFAULT)
        api.account.return_value['anlas'] = 20000
        rid = api.reverse_auto_prepare(dict(finite,rounds=2,batch=1), DEFAULT)['id']
        for i in range(2):
            api.reverse_auto_step(rid,'plan')
            api.reverse_auto_generate(rid,frame,'fixed-'+str(i))
            state = api.reverse_auto_step(rid,'score')
            self.assertEqual(state['phase'],'plan' if i==0 else 'done')
        api.reverse_auto_close(rid)
        rid = api.reverse_auto_prepare(spec, DEFAULT)['id']
        api._research_closing = True
        with self.assertRaisesRegex(ValueError, '已停止'):
            api.reverse_auto_step(rid, 'plan')
        api.reverse_auto_close(rid)

    def test_reverse_materials_scope_blend_and_candidate_rotation(self):
        from image_prompt_reverse import _apply_materials, _mix_artists
        prompt = dict(positive='two people', negative='blur', characters=[
            dict(name='甲', positive='1.1::sheer_tights::', negative='metal'),
            dict(name='乙', positive='jacket', negative='')])
        rows = [dict(part='袜面', owner=1, evidence='柔光', tags=['sheer tights','subtle hosiery sheen']),
                dict(part='外套', owner=2, evidence='绒面', tags=['velvet jacket'])]
        _apply_materials(prompt, rows)
        self.assertEqual(prompt['positive'], 'two people')
        self.assertEqual(prompt['characters'][0]['positive'], '1.1::sheer_tights::, subtle hosiery sheen')
        self.assertEqual(prompt['characters'][1]['positive'], 'jacket, velvet jacket')
        for bad in [dict(owner=3), dict(tags=['metal']), dict(tags=['artist:wrong']), dict(tags=['a,b'])]:
            with self.assertRaises(ValueError):
                _apply_materials(prompt, [{**rows[0], **bad}])
        matches = [{'text':s} for s in ['1.2::artist:leaf::', 'artist:leaf, 0.8::artist:blue::', 'artist:oak']]
        mix, tags = _mix_artists(matches, 1, 110, [dict(index=2,percent=50),dict(index=3,percent=40)])
        self.assertEqual([m['percent'] for m in mix], [110,50,40])
        self.assertEqual(tags, '1.32::artist:leaf::, 0.4::artist:blue::, 0.4::artist:oak::')
        for invalid in [1, 4]:
            mix, tags = _mix_artists(matches, 1, 100, [dict(index=invalid,percent=50),dict(index=2,percent=40)])
            self.assertEqual([m['index'] for m in mix], [1,2,3])
            self.assertTrue(mix[-1]['substitute'])
            self.assertEqual(mix[-1]['percent'], 50)
            self.assertEqual(tags.count('artist:leaf'), 1)
        self.assertEqual(len(_mix_artists(matches[:1],1,100,[dict(index=1,percent=50)])[0]),1)
        with self.assertRaises(ValueError):
            _mix_artists(matches, 1, 100, [dict(index=2,percent=81)])
        styles = self.api._artist_styles()
        for i in range(9):
            styles.save(dict(name='水彩 '+str(i), text='artist:sample'+str(i)))
        first = styles.research_candidates(['水彩'])
        used = {item['text'] for item in first}
        more = styles.research_candidates(['水彩'], seen=used, keep={first[0]['text']})
        self.assertEqual(more[0], first[0])
        self.assertEqual(len({r['text'] for r in more} - used), 3)

    def test_reverse_codex_stop_during_plan_and_exit_during_score(self):
        from unittest.mock import Mock, call
        api = self.api
        source = api._store.archive(self.data, '示例')
        api._token = Mock(return_value='offline')
        api.account = Mock(return_value=dict(tier=3, active=True, anlas=100, usage=None))
        selection = dict(pid='local_codex', model='Codex CLI', workspace_id='image:' + source,
                         chatgpt_profile_id=None, reasoning={}, direct=True)
        spec = dict(image_id=source, example_id=source, result_id=None, version=None, goal='', online=False,
                    unlimited=True, batch=1, settings=None, selection=selection)
        with (patch('ai_providers._research_codex_exe', return_value=Path('codex.exe')),
              patch('ai_providers.subprocess.run', side_effect=AssertionError('must poll')),
              patch('ai_providers.subprocess.Popen') as start):
            first, second = [api.reverse_auto_prepare(spec, DEFAULT)['id'] for _ in range(2)]

            def interrupt(job_id, phase, stop):
                proc = start.return_value = Mock()

                def wait(timeout):
                    if proc.wait.call_count == 1:
                        stop()
                        raise subprocess.TimeoutExpired('codex.exe', timeout)
                    return -1

                proc.wait.side_effect = wait
                with self.assertRaisesRegex(ValueError, '自动研究已停止'):
                    api.reverse_auto_step(job_id, phase)
                self.assertEqual(proc.method_calls, [call.wait(timeout=0.25), call.terminate(), call.wait(timeout=1)])

            interrupt(first, 'plan', lambda: api.reverse_auto_stop(first))
            self.assertFalse(api.reverse_research_state(source)['versions'])
            self.assertFalse(api._research_jobs[second].stopped)

            draft = dict(positive_prompt='garden', negative_prompt='', characters=[])
            with patch.object(api._research_jobs[second], 'session', return_value=draft):
                api.reverse_auto_step(second, 'plan')
            trial = api._store.archive(fixture(color='#112222')[0], '试图', parent_id=source)
            with patch.object(api, '_generate', return_value=dict(status='generated', ids=[trial], folder='推理')):
                api.reverse_auto_generate(second, dict(DEFAULT, seed=42), 'offline')
            interrupt(second, 'score', lambda: setattr(api, '_research_closing', True))
            self.assertEqual(start.call_count, 2)
        version, = api.reverse_research_state(source)['versions']
        self.assertEqual(version['trials'], [trial])
        self.assertFalse(version['auto']['reviews'])

    def test_failed_exit_save_keeps_queue_open_and_allows_retry(self):
        from unittest.mock import MagicMock
        from app import main

        webview = MagicMock()
        window = webview.create_window.return_value
        window.evaluate_js.side_effect = [False, True]
        closing = window.events.closing
        with (patch.dict('sys.modules', webview=webview),
              patch('sys.argv', ['app.py', '--data-dir', str(self.root)]),
              patch('app._start_ui_server', return_value=(MagicMock(), 'offline')),
              patch('app.threading.Thread') as thread):
            main()
            api = webview.create_window.call_args.kwargs['js_api']
            request_close = closing.__iadd__.call_args.args[0]
            self.assertFalse(request_close())
            thread.call_args.kwargs['target']()
            window.destroy.assert_not_called()
            self.assertFalse(api._research_closing)
            self.assertFalse(api._generation_queue.closed)
            self.assertFalse(request_close())
            self.assertEqual(thread.call_count, 2)
            thread.call_args.kwargs['target']()
            window.destroy.assert_called_once()
            self.assertIsNone(api._store._conn)

    def test_close_waits_for_codex_first_draft_cleanup_before_destroy(self):
        from threading import Event
        from unittest.mock import MagicMock
        from app import main

        webview = MagicMock()
        window = webview.create_window.return_value
        closing = window.events.closing
        flushed, destroyed = Event(), Event()
        window.evaluate_js.side_effect = lambda script: flushed.set()
        at_destroy = []
        with (patch.dict('sys.modules', webview=webview),
              patch('sys.argv', ['app.py', '--data-dir', str(self.root)]),
              patch('ai_providers._research_codex_exe', return_value=Path('codex.exe')),
              patch('ai_providers.subprocess.run', side_effect=AssertionError('must poll')),
              patch('ai_providers.subprocess.Popen') as start):
            main()
            api = webview.create_window.call_args.kwargs['js_api']
            source = api._store.archive(self.data, '示例')
            selection = dict(pid='local_codex', model='Codex CLI', workspace_id='image:' + source,
                             chatgpt_profile_id=None, reasoning={}, ai_first=True)
            close = closing.__iadd__.call_args.args[0]
            proc = start.return_value

            def wait(timeout):
                if proc.wait.call_count == 1:
                    self.assertFalse(close())
                    self.assertTrue(flushed.wait(3))
                    raise subprocess.TimeoutExpired('codex.exe', timeout)
                return -1

            def destroy():
                at_destroy.append((proc.terminate.call_count, proc.wait.call_count, start.call_args.kwargs['cwd'].exists()))
                destroyed.set()

            proc.wait.side_effect = wait
            window.destroy.side_effect = destroy
            with self.assertRaisesRegex(ValueError, '自动研究已停止'):
                api.reverse_research_run(source, source, None, None, '', False, selection, None)
            self.assertTrue(destroyed.wait(3))
            self.assertEqual(at_destroy, [(1, 2, False)])
            self.assertFalse(api.reverse_research_state(source)['versions'])

    def test_reverse_auto_limits_stop_and_price_change(self):
        from unittest.mock import Mock
        api = self.api
        source = api._store.archive(self.data, '示例')
        spec = dict(image_id=source, example_id=source, result_id=None, version=None, goal='', online=False,
                    rounds=1, batch=1, patience=1, budget=0, folder=None, settings=None,
                    selection={'pid': 'local_codex', 'model': 'Codex CLI', 'workspace_id': 'image:' + source})
        api._token = Mock(return_value='offline')
        api._request = Mock(side_effect=AssertionError('must not generate'))
        api.account = Mock(return_value=dict(tier=1, active=True, anlas=2000, usage=None))
        session = Mock(side_effect=[{'analysis': '景深', 'keywords': ['远景']},
                                    {'choice': 0, 'rationale': '自然', 'next_test': '景深', 'materials': [], 'blend': [], 'artist_percent': 100,
                                     'guidance_delta': 0, 'prompt': {'positive': 'garden', 'negative': '', 'characters': []}}])
        api._ai.research_session = Mock(return_value=session)
        for bad in [dict(batch=0), dict(rounds=0), dict(rounds=2**53), dict(patience=False), dict(patience=-1), {}]:
            with self.assertRaises(ValueError):
                api.reverse_auto_prepare({**spec, **bad}, DEFAULT)
        api.account.return_value['tier'] = 3
        job = api.reverse_auto_prepare(spec, DEFAULT)['id']
        api.reverse_auto_stop(job)
        with self.assertRaisesRegex(ValueError, '已停止'):
            api.reverse_auto_step(job, 'plan')
        api.reverse_auto_close(job)
        self.assertFalse(session.called)
        job = api.reverse_auto_prepare(spec, DEFAULT)['id']
        api.reverse_auto_step(job, 'plan')
        api.account.return_value['tier'] = 1
        result = api.reverse_auto_generate(job, dict(DEFAULT, positive='garden'), 'cost-up')
        self.assertEqual(result['status'], 'approval_required')
        api.reverse_auto_close(job)
        self.assertFalse(api._request.called)

    def test_reverse_study_branches_match_real_tags_and_keep_editor(self):
        api = self.api
        image = api._store.archive(self.data, '示例')
        other = api._store.archive(fixture(color='#555566')[0], '其他')
        trial = api._store.archive(fixture(color='#667788')[0], '试图', parent_id=image)
        api._artist_styles().save({'name': '水彩', 'text': '1.2::artist:leaf, private words::, sky'})
        selection = {'workspace_id': 'image:' + image, 'pid': 'test', 'model': 'vision',
                     'chatgpt_profile_id': None, 'reasoning': {}}
        before = api._store.get('image_draft:' + image, None)
        replies = [{'analysis': '斜构图', 'keywords': ['水彩']},
                   {'choice': 1, 'rationale': '低饱和', 'next_test': '调整光线', 'materials': [], 'blend': [],
                    'prompt': {'positive': 'garden', 'negative': 'noise', 'characters': []}}]
        def study(result=None, base=None):
            return api.reverse_research_run(image, image, result, base, '加强对比', False, selection, None)
        with patch.object(api._ai, 'image_input_support', return_value=True), \
                patch.object(api._ai, '_profile', return_value={'id': 'test'}), \
                patch.object(api._ai, '_selected_options', return_value={}), \
                patch.object(api._ai, '_complete', side_effect=replies * 2) as call:
            first = study()
            self.assertEqual(first['prompt']['positive'], '1.2::artist:leaf::, garden')
            self.assertNotIn('private words', call.call_args.args[3][0]['content'])
            self.assertEqual(len(call.call_args.args[3][0]['attachments']), 1)
            with self.assertRaises(ValueError):
                study(other, 1)
            self.assertEqual(call.call_count, 2)
            api.reverse_research_link(image, image, 1, trial)
            second = study(trial, 1)
            self.assertEqual((second['parent'], second['number']), (1, 2))
            self.assertEqual(len(call.call_args.args[3][0]['attachments']), 2)
            request = json.loads(call.call_args.args[3][0]['content'])
            self.assertTrue(request['base_trial'])
            self.assertEqual(request['previous_test'], '调整光线')
        book = Api(self.root).reverse_research_state(image)
        self.assertEqual(book['versions'][0]['trials'], [trial])
        self.assertEqual(api.reverse_research_state(other)['versions'], [])
        self.assertEqual(api._store.get('image_draft:' + image, None), before)
        self.assertIsNone(api.image_reverse_state(image))

    def test_reverse_study_website_visual_comparison(self):
        from quicktag import QuickTagCatalog
        from unittest.mock import Mock
        api = self.api
        iid = api._store.archive(self.data, '示例')
        trial = api._store.archive(fixture(color='#112222')[0], '试图', parent_id=iid)
        site = api._quicktag = QuickTagCatalog(self.root)
        site._release = Mock(return_value={'catalogs': [{'id': 'artist_nai5_personal'}, {'id': 'other'},
                                                       {'id': 'nai45_collection'}, {'id': 'legacy', 'label': 'V4.5'}]})
        self.assertEqual(site.study_catalogs(), ('artist_nai5_personal', 'other', 'community'))
        entries = {str(i): ({'title': '水彩'}, {'path': str(i)+'.png', 'rawTag': f'1.2::artist:leaf{i}, city::',
                                                    'nsfw': i == 0}) for i in range(5)}
        selection = {'workspace_id': 'image:' + iid, 'pid': 'test', 'model': 'vision'}
        observe = {'analysis': '水彩', 'keywords': ['水彩'], 'reference_count': 5, 'candidate_count': 5, 'reference_reason': '按笔触和配色对照'}
        answer = {'choice': 1, 'rationale': '明亮', 'next_test': '光线', 'materials': [], 'blend': [], 'site_comparison': '候选 1 笔触近似',
                  'prompt': {'positive': 'garden', 'negative': 'noise', 'characters': []}}
        session = Mock(side_effect=[observe, answer, observe])
        with patch.object(site, '_index', side_effect=lambda code: entries if code == 'artist_nai5_personal' else {}), \
                patch.object(site, 'fetch_image', return_value=self.data) as fetch, \
                patch.object(api._ai, 'research_session', return_value=session), \
                patch('quicktag._get', side_effect=AssertionError('offline')):
            version = api.reverse_research_run(iid, iid, trial, None, '', True, selection, None)
            self.assertEqual(session.call_count, 2)
            first, second = [call.args for call in session.call_args_list]
            self.assertEqual(len(first[3]), 2)
            self.assertEqual(len(second[3]), 7)
            self.assertEqual(first[3], second[3][:2])
            self.assertEqual([c.get('reference_image') for c in second[1]['candidates']], [3, 4, 5, 6, 7])
            self.assertIn('site_comparison', second[2]['schema']['required'])
            self.assertEqual(version['site_comparison'], answer['site_comparison'])
            self.assertEqual(version['candidates'][0]['matched_terms'], ['水彩'])
            self.assertEqual(version['candidates'][0]['text'], '1.2::artist:leaf0::')
            self.assertTrue(version['candidates'][0]['restricted'])
            self.assertEqual(version['reference_plan']['used'], 5)
            urls = ['https://assets.quicktagcloud.com/images/artist_nai5_personal/' + str(i) + '.png' for i in range(5)]
            self.assertEqual([call.args for call in fetch.call_args_list], [(url,) for url in urls])
            self.assertEqual([m['source_url'] for m in version['candidates']], urls)
            pool = api._artist_styles().research_candidates(['无文字匹配'], site, reference_count=9,
                                                          include_restricted=False)
            self.assertEqual(len(pool), 4)
            self.assertTrue(all(c['explore'] and not c['restricted'] for c in pool))
            self.assertNotIn(second[3][2]['data'], json.dumps(api.reverse_research_state(iid)))
            site.study_thumbnails.clear()
            fetch.side_effect = ValueError('法典图鉴返回无效例图')
            session.side_effect = [observe, answer]
            fallback = api.reverse_research_run(iid, iid, trial, None, '', True, selection, None)
            self.assertEqual(session.call_count, 4)
            self.assertEqual(fallback['reference_plan']['used'], 0)
            self.assertEqual(len(fallback['reference_plan']['unavailable']), 5)
            self.assertTrue(all('无效例图' in s for s in fallback['reference_plan']['unavailable']))
            self.assertEqual(len(api.reverse_research_state(iid)['versions']), 2)
            fetch.side_effect = None
            initial = dict(observe, prompt=answer['prompt'])
            polished = dict(positive_prompt='2.2::new texture, fabric::, garden', negative_prompt='noise',
                            characters=[], rationale='纹理', next_test='灯光', visual_analysis='水彩',
                            style_prompt='wash', lighting_prompt='rim', material_prompt='fabric',
                            key_tags=[dict(tag='fabric', effect='织物')], recommended_settings='不变',
                            site_comparison='笔触近似')
            session.side_effect = [initial, polished]
            deep = api.reverse_research_run(iid, iid, trial, None, '纹理', True,
                                            dict(selection, ai_first=True, material_research=True), None)
            direct, check = [c.args for c in session.call_args_list[-2:]]
            self.assertEqual((len(direct[3]), len(check[3])), (1, 7))
            self.assertEqual(direct[1], {'goal': '纹理'})
            self.assertEqual(check[2]['name'], 'reverse_polish')
            self.assertEqual(check[1]['draft_prompt'], deep['draft_prompt'])
            self.assertEqual(deep['reference_plan']['used'], 5)
            self.assertEqual(deep['prompt']['positive'], polished['positive_prompt'])
            self.assertEqual(deep['modules']['material_prompt'], 'fabric')
            self.assertEqual(len(api.reverse_research_state(iid)['versions']), 3)

    def test_reverse_study_site_candidates_and_invalid_choice(self):
        from types import SimpleNamespace
        import threading
        site = SimpleNamespace(lock=threading.Lock(), study_catalogs=lambda: ('artist_nai5_personal',),
                               _index=lambda codex: {
            'a': ({'title': '水彩', 'tags': 'artist:old'}, {'path': 'one', 'rawTag': 'artist:leaf, river'}),
            'b': ({'title': '水彩', 'tags': 'artist:other'}, {'path': 'two', 'rawTag': ''}),
        })
        matches = self.api._artist_styles().research_candidates(['水彩'], site)
        self.assertEqual([m['text'] for m in matches], ['artist:leaf'])
        self.assertEqual(self.api._artist_styles().research_candidates(['无此标签'], site), [])
        iid = self.api._store.archive(self.data, '示例')
        selection = {'workspace_id': 'image:' + iid, 'pid': 'chatgpt', 'model': 'vision',
                     'chatgpt_profile_id': 'account', 'reasoning': {}}
        replies = [{'analysis': '明亮', 'keywords': ['水彩']}, {'choice': 1, 'rationale': '画师'}]
        with patch.object(self.api._ai, 'image_input_support', return_value=True), \
                patch.object(self.api._ai.chatgpt, 'review_text', side_effect=replies) as review:
            with self.assertRaisesRegex(ValueError, '候选'):
                self.api.reverse_research_run(iid, iid, None, None, '', False, selection, None)
            self.assertEqual(review.call_args.kwargs['profile_id'], 'account')
            self.assertIn('input_image', [block['type'] for block in review.call_args.args[0]])
        self.assertEqual(self.api.reverse_research_state(iid)['versions'], [])

    def test_case_change_png_failure_preserves_original_pair_and_spelling(self):
        iid = self.api._store.archive(self.data, 'Sample')
        self.api.rename_image(iid, 'Sample')
        legacy_sidecar(self.api, iid)
        before = self.api.image(iid)
        folder = Path(before['path']).parent
        original = {path.name: path.read_bytes() for path in folder.iterdir() if path.is_file()}
        real_open = Path.open

        def deny_new_png(path, mode='r', *args, **kwargs):
            if path.name == 'SAMPLE.png' and mode == 'xb':
                raise PermissionError('case change denied')
            return real_open(path, mode, *args, **kwargs)

        with patch.object(Path, 'open', deny_new_png), self.assertRaisesRegex(PermissionError, 'case change denied'):
            self.api.rename_image(iid, 'SAMPLE')
        self.assertEqual(self.api.image(iid), before)
        self.assertEqual({p.name: p.read_bytes() for p in folder.iterdir() if p.is_file()}, original)

    def test_chat_legacy_turn_ids_survive_delete_and_workspace_restore(self):
        import chat_sessions

        pid, workspace = 'chatgpt', 'image:chat-a'
        legacy = [{'role': 'user', 'content': '重复指令'},
                  {'role': 'assistant', 'content': '{}'}] * 3
        legacy[1] = {**legacy[1], 'activity': {'request_id': 'known-turn'}}
        self.api._store.put('chatgpt_history', legacy)
        chat_sessions.migrate_workspace(self.api._store, workspace, [pid])
        state = self.api.ai_conversations(pid, workspace)
        cid = state['active']
        ids = [message['request_id'] for message in state['history']]
        self.assertEqual(ids[::2], ids[1::2])
        self.assertEqual(ids[0], 'known-turn')
        self.assertEqual(len(set(ids)), 3)
        other = self.api.ai_new_chat(pid, workspace)['active']
        self.assertEqual(self.api.ai_conversations(pid, 'image:chat-b')['history'], [])
        remaining = self.api.ai_delete_turn(pid, 0, cid, workspace)
        self.assertEqual([message['request_id'] for message in remaining], ids[2:])
        restarted = Api(self.root)
        self.assertEqual(restarted.ai_conversations(pid, workspace)['active'], other)
        self.assertEqual(restarted.ai_select_chat(pid, cid, workspace)['history'], remaining)

    def test_chat_late_reply_never_recreates_deleted_conversation(self):
        import chat_sessions

        pid, workspace = 'chatgpt', 'image:chat-c'
        old = self.api.ai_conversations(pid, workspace)['active']
        fresh = self.api.ai_new_chat(pid, workspace)['active']
        user = {'role': 'user', 'content': '对话 A'}
        reply = {'role': 'assistant', 'content': '{}'}
        for _ in range(2):
            saved = chat_sessions.append_turn(self.api._store, pid, old, 'one', user, reply, workspace)
            self.assertEqual(len(saved['history']), 2)
        self.assertEqual(self.api.ai_conversations(pid, workspace)['history'], [])
        deleted = self.api.ai_delete_chat(pid, old, workspace)
        self.assertEqual(deleted['active'], fresh)
        late = chat_sessions.append_turn(self.api._store, pid, old, 'late', user, reply, workspace)
        self.assertTrue(late['conversation_deleted'])
        self.assertEqual(self.api.ai_conversations(pid, workspace), deleted)

    def test_new_chat_replace_old_bool_restart(self):
        self.assertIs(self.api.bootstrap()['ai_new_chat_replace_old'], False)
        for enabled in (True, False):
            self.assertIs(self.api.save_ai_new_chat_replace_old(enabled), enabled)
            self.assertIs(Api(self.root).bootstrap()['ai_new_chat_replace_old'], enabled)
            for bad in (None, 0, 1, 'true', [], {}):
                with self.assertRaises(ValueError):
                    self.api.save_ai_new_chat_replace_old(bad)
                self.assertIs(Api(self.root).bootstrap()['ai_new_chat_replace_old'], enabled)

    def test_viewpoint_policy_scope_and_old_default_migration(self):
        from assistant_settings import (REPLACE_CLEAN_INSTRUCTIONS, VIEWPOINT_PROTOCOL_INSTRUCTIONS,
            _LEGACY_VIEWPOINT_INSTRUCTIONS, DEFAULT_INSTRUCTIONS,
            PROTOCOL_INSTRUCTIONS, CORE_DISABLED_PROTOCOL, INSTRUCTIONS_KEY, instruction_state, assistant_instructions)
        markers = ['五要素拆分', '摄影机位置 / 角色身体朝向 / 头部朝向 / 视线目标 / 镜头可见部位',
                   '背后、过肩、跟随不等于回头', '未明示不补侧脸或眼神', '看镜头≠回头',
                   '多角色朝向负面严格按角色隔离', '四区负面反向自检',
                   '对调观察者与目标', '新观察者退隐', '被看者面向镜头',
                   '第二人称清背向与回避对视（明示除外）', '第三人称清主观肢体残留',
                   '纯背、遮挡或远景删不可见五官', '清除阻断目标机位、透视、景别、视线及动作',
                   '正负面禁槽位编号', '匿名槽原位返回', '不绕过核心锁定、发送过滤或 readonly']
        for marker in markers:
            self.assertIn(marker, VIEWPOINT_PROTOCOL_INSTRUCTIONS)
            self.assertNotIn(marker, REPLACE_CLEAN_INSTRUCTIONS)
            self.assertNotIn(marker, DEFAULT_INSTRUCTIONS)
            self.assertNotIn(marker, PROTOCOL_INSTRUCTIONS)
        self.assertIn('更换背后/遮挡/远景视角时可清理冲突不可见五官', CORE_DISABLED_PROTOCOL)
        for custom in (DEFAULT_INSTRUCTIONS, '自定义旧版：保留原外貌'):
            self.api._store.put(INSTRUCTIONS_KEY, custom)
            for core in (False, True):
                protocol = PROTOCOL_INSTRUCTIONS if core else CORE_DISABLED_PROTOCOL
                for filtering in (False, True):
                    self.api.save_send_filter(dict(self.api.bootstrap()['send_filter'], enabled=filtering))
                    for clean in (False, True):
                        self.api.save_ai_replace_clean(clean)
                        text = assistant_instructions(self.api._store, core, skills=[])
                        self.assertEqual(text.count(VIEWPOINT_PROTOCOL_INSTRUCTIONS), 1)
                        self.assertEqual(text.count('五要素拆分'), 1)
                        self.assertEqual(text.count(REPLACE_CLEAN_INSTRUCTIONS), int(clean))
                        expected = custom + '\n\n' + protocol + '\n\n' + VIEWPOINT_PROTOCOL_INSTRUCTIONS
                        self.assertEqual(text, expected + ('\n\n' + REPLACE_CLEAN_INSTRUCTIONS if clean else ''))
        for legacy in (REPLACE_CLEAN_INSTRUCTIONS.split('\n画风层整块覆写：',1)[0],
                       REPLACE_CLEAN_INSTRUCTIONS, REPLACE_CLEAN_INSTRUCTIONS+'\n'+_LEGACY_VIEWPOINT_INSTRUCTIONS):
            self.api._store.put(INSTRUCTIONS_KEY, DEFAULT_INSTRUCTIONS+'\n'+legacy)
            self.assertEqual(instruction_state(self.api._store)['prompt'], DEFAULT_INSTRUCTIONS)
        for marker in ('换视角/机位优先于局部保留与参考原构图', '长句与加权组中冲突的旧机位',
                       '强加权置于 positive 和对应 characters[*].positive 最前面', '重写背景地平线',
                       '未指明角度时选明显不同的新机位', '不影响本轮换角、换风等其他要求'):
            self.assertIn(marker, VIEWPOINT_PROTOCOL_INSTRUCTIONS)
        self.assertIn('换视角/机位/景别优先彻底重写新机位与透视', DEFAULT_INSTRUCTIONS)
        prev_20108 = ('你是NovelAI提示词助手。用英文标签/简洁自然语言写全画面及各角色正负面，禁省略、改参数或沿用历史图。普通局部修改只改涉及部分，其余完整保留原词、权重和画师。\n'
                      '保角全换、“只保留角色、其余全换”、整套重画、整套按新参考重做、连背景和文字全部换掉等整稿重写优先于局部保留。仅留当前角色设定及锁定、只读内容，按本轮参考与需求重建，不留未提及的旧画风、旧背景或旧文字。')
        self.api._store.put(INSTRUCTIONS_KEY, prev_20108)
        self.assertEqual(instruction_state(self.api._store)['prompt'], DEFAULT_INSTRUCTIONS)
        prev_20115 = prev_20108.replace('和画师。', '和画师；换视角/机位/景别优先彻底重写新机位与透视，不因局部保留沿用原角度。')
        self.api._store.put(INSTRUCTIONS_KEY, prev_20115)
        self.assertEqual(instruction_state(self.api._store)['prompt'], DEFAULT_INSTRUCTIONS)
        self.api._store.put(INSTRUCTIONS_KEY, prev_20115 + '\n保留配色')
        self.assertEqual(instruction_state(self.api._store)['prompt'], prev_20115 + '\n保留配色')
        custom='自定义：'+REPLACE_CLEAN_INSTRUCTIONS
        self.api._store.put(INSTRUCTIONS_KEY, custom)
        self.assertEqual(instruction_state(self.api._store)['prompt'], custom)

    def test_replacement_scope_weight_and_saved_default_fingerprints(self):
        from assistant_settings import (REPLACE_CLEAN_INSTRUCTIONS, DEFAULT_INSTRUCTIONS, INSTRUCTIONS_KEY,
                                        _PRECOMPACT_DEFAULT_HASHES, instruction_state)
        for phrase in ('仅在本轮要求变更的范围内', '本轮决定修改目标，当前稿提供未修改基线', '关联示例仅作核对参考',
                       '经验风险提示', '保留有效权重组',
                       '完全替换可修改区域的旧画师和旧画风', '主体必要权重', '只对冲突或多余的渲染修饰'):
            self.assertIn(phrase, REPLACE_CLEAN_INSTRUCTIONS)
        self.assertTrue({
            '9d09d2f64278f6fcf6524e6af96d0d0d99da4866a00e5253560ea7617cc20047',
            'f5ac6b331c81d350b19527331cbcd123af2a5ff7f8fb883adc89a1bb23c0f4e2',
            '958c027c27f674ef863cb8ffecfe8848cc4ba15c366add5638552902d98930bb',
            '643f4d3d6ea6b3b22de834f8764e3e47f41914f887fbac281dc817566d39f0ba',
            'a59d4818893bef4adca092f072340ece083a22e3b27a2883e6b80d4c7ed7defc',
            '3e5c4e356f50d51fa06bcee1514a3851d33b20a131f55a58f02667471b848593',
        } <= _PRECOMPACT_DEFAULT_HASHES)
        self.assertTrue(all(len(digest) == 64 for digest in _PRECOMPACT_DEFAULT_HASHES))
        custom = DEFAULT_INSTRUCTIONS + '\n' + REPLACE_CLEAN_INSTRUCTIONS + '\n保留我的自定义偏好。'
        self.api._store.put(INSTRUCTIONS_KEY, custom)
        self.assertEqual(instruction_state(self.api._store)['prompt'], custom)
        self.assertEqual(self.api._store.get(INSTRUCTIONS_KEY, None), custom)

    def test_2096_default_migrates_on_read_but_custom_edits_survive_restart(self):
        from assistant_settings import DEFAULT_INSTRUCTIONS, INSTRUCTIONS_KEY, STRICT_EXECUTION_INSTRUCTIONS, assistant_instructions
        previous = ('你是 NovelAI 提示词编辑助手，按本次需求/当前稿输出完整画面及各角色正负面，准确英文标签/简洁自然语言，保留原措辞、权重语法、画师标签。'
                    '只改涉及部分，其余完整保留，禁“同上”/省略号，不改生成参数；背景/环境/镜头/构图/衣装/动作/表情随需求，不固化旧背景。'
                    '主体明确、细节完整、动作构图一致，删矛盾/重复/无关质量词。核心遵守当前协议，仅获准精简未锁核心。参考当前图仅用本次图/编辑条件对照差异，禁历史图/参数覆盖。')
        self.assertNotEqual(previous, DEFAULT_INSTRUCTIONS)
        for saved in (previous, previous + '\n', previous + '\n保留我的配色。', previous.replace('画师标签', '我的画师标签')):
            with self.subTest(saved=saved[-16:]):
                self.api._store.put(INSTRUCTIONS_KEY, saved)
                reopened = Api(self.root)
                expected = DEFAULT_INSTRUCTIONS if saved == previous else saved
                self.assertEqual(reopened.ai_instructions(), {'prompt': expected, 'default_prompt': DEFAULT_INSTRUCTIONS,
                                                             'strict_prompt': STRICT_EXECUTION_INSTRUCTIONS,
                                                             'default_strict_prompt': STRICT_EXECUTION_INSTRUCTIONS})
                self.assertTrue(assistant_instructions(reopened._store, skills=[]).startswith(expected + '\n\n'))
                self.assertEqual(reopened._store.get(INSTRUCTIONS_KEY, None), saved)

    def test_style_removes_incidental_lettering_and_respects_requested_text(self):
        from assistant_settings import REPLACE_CLEAN_INSTRUCTIONS
        style = REPLACE_CLEAN_INSTRUCTIONS.split('画风层整块覆写：')[1].splitlines()[0]
        for term in ('文字、对白、气泡框、拟声词、标题、水印、署名', 'text/english text/japanese text/chinese text',
                     'speech bubble', 'dialogue', 'sound effects', 'watermark', 'signature', 'logo',
                     '加权组内标签', '本轮明确要求保留或绘制文字', '参考图带字不算要求'):
            self.assertIn(term, style)
        negative = REPLACE_CLEAN_INSTRUCTIONS.split('正负面画风互斥清洗：')[1].splitlines()[0]
        for term in ('画面 negative 与受影响 characters[*].negative', '水印、署名的冲突负面',
                     '保留有效防水印限制', '仅对指定文字解除抑制'):
            self.assertIn(term, negative)

    def test_explicit_whole_draft_rewrite_takes_precedence_over_local_preservation(self):
        from assistant_settings import DEFAULT_INSTRUCTIONS, REPLACE_CLEAN_INSTRUCTIONS, assistant_instructions
        for term in ('普通局部修改只改涉及部分，其余完整保留', '保角全换', '只保留角色、其余全换', '整套重画',
                     '整套按新参考重做', '连背景和文字全部换掉', '优先于局部保留', '不留未提及的旧画风、旧背景或旧文字'):
            self.assertIn(term, DEFAULT_INSTRUCTIONS)
        full = REPLACE_CLEAN_INSTRUCTIONS.split('保角全换 / 整套重画：')[1].splitlines()[0]
        for term in ('保角时保留当前角色身份、核心外貌设定', '锁定核心、只读词块和分镜基础', '另有换角或新增要求则一并执行',
                     '旧画师串、旧画风、旧文字/对白/气泡/水印', '旧背景场景、环境道具、氛围、旧动作、旧构图及冲突负面',
                     '从头重建画面及各角色四区正负面', '优先于局部保留和仅换风', '不触发全换'):
            self.assertIn(term, full)
        for core in (True, False):
            for clean in (True, False):
                self.api.save_ai_replace_clean(clean)
                policy = assistant_instructions(self.api._store, core, skills=[])
                self.assertIn('明确整稿重写/全换覆盖全部可修改区，不补回旧词', policy)
                self.assertIn('普通字段写全，清空给空串', policy)
                self.assertIn('分镜不增删', policy)
                self.assertEqual(policy.count(REPLACE_CLEAN_INSTRUCTIONS), int(clean))
                self.assertEqual('清理相应未锁核心的旧词' in policy, core)

    def test_compact_instructions_lengths_and_precompact_defaults(self):
        from assistant_settings import (DEFAULT_INSTRUCTIONS, PROTOCOL_INSTRUCTIONS, CORE_DISABLED_PROTOCOL,
            VIEWPOINT_PROTOCOL_INSTRUCTIONS, REPLACE_CLEAN_INSTRUCTIONS, instruction_state, INSTRUCTIONS_KEY)
        old_default = '你是 NovelAI 提示词编辑助手，根据用户本次需求和当前编辑内容，返回完整、可直接填入的提示词。\n输出画面正面、画面负面和每个角色各自的人物正面、人物负面。使用清晰准确的英文标签或简洁自然语言，保留用户原有措辞、NovelAI 权重语法和画师标签。\n画风核心与人物核心可按用户本次明确需求修改；未要求修改时保持不变，已锁定核心不改。核心内容写入对应 core 字段，不重复加入普通提示词；背景、环境、镜头、构图、服装、动作和表情按本次需求处理，不把旧背景当作固定设定。不同角色的身份与外貌限制相互独立。\n质量要求：主体和场景描述明确，动作与构图一致，必要细节完整，避免自相矛盾、冗余堆词和无关质量标签。质量标签也占 Token，不要为了堆质量词挤掉主体内容。\n适配当前选中的 NovelAI 模型；NovelAI 5 使用该模型的实际 Token 预算。画面与各角色的完整正面、完整负面都要考虑核心、启用的提示词块及普通提示词。依据上下文提供的实际计数和剩余额度控制长度，优先精简重复修饰，不截断或破坏权重组，不把字符数当作 Token 数。当前核心或只读内容已经超预算时说明需要调整；只有本次需求允许时才精简未锁定核心，不擅自压缩其他核心。\n用户只要求修改某一部分时，完整保留其他普通提示词字段，不写“同上”或省略号；未修改的核心字段返回 null。不要修改生成模型、尺寸、步数、采样器、种子等参数。\n启用“参考当前图片”时，以本次请求标记的当前参考图及当前编辑条件为准，分析实际画面与本次要求的差异后优化提示词；不要拿旧对话中的图片或旧图片参数覆盖当前画稿。'
        old_clean = '默认自动清理，无需启用技能或点击快捷按钮：用户要求更换或参考画风、画师串、肤质、光影、构图、姿势或动作（包括“参考『…』完整提示词”“替换成…”）时，替换即彻底清冲突，必须跨四区联动检查画面 positive / negative 与受影响角色 characters[*].positive / characters[*].negative，同步移除被替代的旧画风残留、旧姿势、旧手脚摆放描写及与新目标直接抵触的旧负面限制；不只在一个字段追加新词。角色正面改为侧坐扶座时，画面正面不得仍留双手握车把、双脚踩踏板；hands not holding handlebars、unnatural riding posture、plastic skin 等旧负面仅在直接抵触本轮目标时移除，不机械删除其他有效负面。保留未要求替换的角色身份、服装、背景主体和无关角色；跨区清冲突不受“只修改一个字段”的旧限制束缚，仍遵守本次协议的核心与只读规则，不绕过锁定。\n参考未写动作/姿势且本轮未附新参考图时，只替换明确要求的画风或具体提及部分，保持当前统一姿势不变；禁止根据旧对话或历史参考图编造新姿势并与原姿势叠加。本轮给出明确替换目标或新的完整参考文本时，以本轮输入及本轮新附图片为唯一改写依据，不混入历史旧参考图的画风、动作或旧限制；当前画稿仅用于保留未要求替换的内容，历史附件保留不等于本轮改写依据。\n当 token_budget 接近或超过当前模型有效上限（例如 NovelAI 5 的 1471，以实际 limit 为准），必须主动去重、合并同义修饰、移除冗余质量词与过多碎片化整句加权，避免数十组重权对抗；优先保留本轮目标、主体和必要关系，在允许修改的范围内精简，不破坏权重组、不硬截断。精简后仍超预算也允许完整返回、不拒回、不要求补充信息，本地计数只提示、不阻断提交与生成；不声称已完成本机 Token 检查。\n画风层整块覆写：用户要求“换成这个画风”“只换画风”、替换画风或按参考画师串调整画风时，必须彻底移除当前草稿 positive 及受影响 characters[*].positive 中的旧 artist:... 标签、旧渲染媒介、线条、上色、光影、色调、质感、年份及旧画质模板词（如 cel shading / painterly / muted colors / film grain），完整采用新画风。严禁降权或顺带保留哪怕一个旧画师标签，不得以 0.2::artist:cierra_(ra-bit):: 等低权重混搭旧画师；不是只替换顶部几词。\n仅抽取参考的“画风壳”：参考文本为完整提示词、参考 JSON 或画师串示例时，仅提取画师串、媒介（2D / 3D / 厚涂 / 清线）、线条笔触、光影质感、色彩对比度、画面画风修饰词及配套画风正负面规则。除非用户本次明确要求同时更改人物、外貌、服装、动作或背景，否则禁止照抄参考中原有的人物身份、发色瞳色、体态服饰、姿势或具体景物道具；完整保留当前图主体与角色设定，不把参考的人物与背景当作画风。\n权重结构与尺度按新画风统一调整：以新画风权重配方为基准，采用参考中的新画师比例权重、画风关键权重与画风配套负权重分布，按新画风自身的权重配比和表达节奏设定，不擅自用旧图权重去覆盖或拼凑。同时将旧草稿权重尺度适配/降噪到新画风：同步审视主体、环境、氛围句中残留的高权重长句包装（如多组 1.3~1.6::...:: 氛围渲染或修饰长句），在保留主体内容与必要关系的前提下拆平、降权或合并精简，使全稿权重密度与写法习惯契合新画风；新画风偏轻权/稀疏权重时尤其须压平旧稿渲染长句。不只调整新画师权重，也不照搬旧权重结构；无论是否接近 Token 上限都要协调，避免“旧重权长句 × 新多画师加权”双重叠压冲突，降低 NovelAI 5 数值共振、崩图或乱码图风险，不保证模型生成结果。\n正负面画风互斥清洗：换画风时同步检查画面 negative 与受影响 characters[*].negative，删除与新画风直接矛盾的旧媒介、线条或肤质抑制词：切至 3d / realistic 时删除负面 3d / realistic / photo；切至 clear lines / black outlines 时删除负面 thick outlines / heavy black outlines；切至 oiled / shiny skin 时删除负面 glossy skin / oily skin。仅清理直接冲突项，保留其他有效负面；上述覆写、提取与权重调整均遵守本次协议的核心与只读规则，不绕过锁定。'
        old_view = "通用换视角与防空间冲突：无论是否开启过滤模式，适用于全图、全对话的背面、过肩、俯视、仰视、侧视、大远景、特写、POV、RPG 第三人称等全部机位变化。\n五要素拆分约束：严格区分摄影机位置 / 角色身体朝向 / 头部朝向 / 视线目标 / 镜头可见部位，严禁混写。用户只要求背后 / 过肩 / 第三人称跟随时，禁止脑补反转或擅自回头；严禁追加 as the opponent sees her、looking back over shoulder、profile partly visible、eye looking at...，只有用户明确要求回头/回眸时才写相应可见五官。\n按新机位清理不可见五官：切换到背对镜头、俯仰遮挡或大远景等看不清五官的机位时，在允许修改的有效字段中清理与新机位打架的虹膜渐变、瞳光、睫毛、脸颊、嘴唇、正面刘海细描及“必须露脸”旧限制；保留发色、整体发型轮廓与服饰身份，遵守核心锁定与只读规则。\n多角色朝向负面严格按角色隔离：同一画面一人背对、一人正面时，facing the camera、back view、seen from behind、side view 等角色专属朝向抑制词严禁放进画面全局 negative，必须分写到各自 characters[*].negative，不误伤另一角色。\n输出前四区负面反向自检与做减法：必查画面及各角色 negative，删光允许修改字段中直接抵触本轮目标机位、景别、距离或姿势的旧/新负面。要求背后/后脑视角时清掉 full back view、back of head only、girl's face hidden、head completely turned away、facing away、back turned；要求远景/中远景对手时清掉 distant tiny character。禁止只做加法不删旧负面。"
        for stored in (old_default, old_default+'\n'+old_clean.split('\n画风层整块覆写：',1)[0],
                       old_default+'\n'+old_clean, old_default+'\n'+old_clean+'\n'+old_view):
            self.api._store.put(INSTRUCTIONS_KEY,stored)
            self.assertEqual(instruction_state(self.api._store)['prompt'],DEFAULT_INSTRUCTIONS)
            self.assertEqual(self.api._store.get(INSTRUCTIONS_KEY,''),stored)
        custom=old_default+'\n自定义：保持服装'
        self.api._store.put(INSTRUCTIONS_KEY,custom)
        self.assertEqual(instruction_state(self.api._store)['prompt'],custom)
        for value,before in ((DEFAULT_INSTRUCTIONS,683),(PROTOCOL_INSTRUCTIONS,2131),
                             (CORE_DISABLED_PROTOCOL,1084),(VIEWPOINT_PROTOCOL_INSTRUCTIONS,2559),
                             (REPLACE_CLEAN_INSTRUCTIONS,1931)):
            self.assertLess(len(value),before)
        compact=len(DEFAULT_INSTRUCTIONS+PROTOCOL_INSTRUCTIONS+VIEWPOINT_PROTOCOL_INSTRUCTIONS+REPLACE_CLEAN_INSTRUCTIONS)
        self.assertLessEqual(compact,(683+2131+2559+1931)*0.7)
        self.assertTrue(REPLACE_CLEAN_INSTRUCTIONS.splitlines()[3].startswith('画风层整块覆写：'))

    def test_save_draft_one_transaction_per_document_and_no_duplicate_keys(self):
        import sqlite3
        statements = []

        iid = self.api._store.archive(self.data, 'A')
        for image_id in (None, iid):
            draft = self.api.activate_image_draft(iid) if image_id else copy.deepcopy(DEFAULT)
            draft['positive'] = 'edited'
            statements.clear()
            conn = self.api._store._conn
            conn.set_trace_callback(statements.append)
            try:
                with patch('app.sqlite3.connect', wraps=sqlite3.connect) as connections:
                    result = self.api.save_draft(draft, image_id)
                connections.assert_not_called()
            finally:
                conn.set_trace_callback(None)
            self.assertEqual(statements.count('BEGIN'), 1)
            self.assertEqual(statements.count('COMMIT'), 1)
            writes = [sql.split("'")[1] for sql in statements if sql.startswith('INSERT INTO state')]
            expected = ['draft', 'draft_image_id', 'detached_draft_image_id']
            expected += ['image_draft:' + iid, 'image_prompt_versions:' + iid] if image_id else ['ordinary_draft']
            self.assertCountEqual(writes, expected)
            self.assertTrue(result['saved'])
            self.assertEqual(self.api._store.get('draft', None)['positive'], 'edited')
            if image_id:
                self.assertEqual(result['prompt_revision'], 1)
                self.assertEqual(self.api._store.get('image_draft:' + iid, None), self.api._store.get('draft', None))

    def test_save_draft_storage_failure_rolls_back_image_branch(self):
        import sqlite3
        store = self.api._store
        iid = store.archive(self.data, 'A')
        draft = self.api.activate_image_draft(iid)
        before = store.run('SELECT * FROM state ORDER BY key')
        path = Path(self.api.image(iid)['path'])
        before_png = path.read_bytes()
        store.run("""CREATE TRIGGER fail_save BEFORE UPDATE ON state WHEN NEW.key='draft'
                     BEGIN SELECT RAISE(ABORT, 'test write failure'); END""")
        draft['positive'] = 'not committed'
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'test write failure'):
            self.api.save_draft(draft, iid)
        self.assertEqual(store.run('SELECT * FROM state ORDER BY key'), before)
        self.assertEqual(path.read_bytes(), before_png)
        self.assertFalse(path.with_suffix('.json').exists())

    def test_batch1_input_cost_and_required_semantics(self):
        from assistant_settings import (assistant_instructions, VIEWPOINT_PROTOCOL_INSTRUCTIONS,
                                        CORE_DISABLED_PROTOCOL, PROTOCOL_INSTRUCTIONS)
        import re
        quick = (Path(__file__).parent/'ui/v2-ai-composer.js').read_text(encoding='utf-8')
        shortcut = re.search(r"viewpoint:'([^']+)'", quick)[1]
        self.assertLess(len(shortcut), 174 * .5)
        self.assertLess(len(VIEWPOINT_PROTOCOL_INSTRUCTIONS), 1303 * .5)
        for marker in ('观察者退隐', '目标对调', '五要素', '按角色隔离', '不写编号', '四区'):
            self.assertIn(marker, shortcut)
        for core, protocol, before in ((False, CORE_DISABLED_PROTOCOL, 3894), (True, PROTOCOL_INSTRUCTIONS, 4252)):
            text = assistant_instructions(self.api._store, core, skills=[])
            self.assertLess(len(text), before * .75)
            for marker in ('优先于历史', '分镜不增删', 'Token 计数仅供参考', '不因长度压缩、截断或拒答'):
                self.assertIn(marker, protocol)
        self.assertIn('positive_locked/negative_locked=true给null', PROTOCOL_INSTRUCTIONS)
        self.assertIn('core.positive / core.negative全为null', CORE_DISABLED_PROTOCOL)

    def test_activate_image_atomic_without_revision_growth(self):
        import sqlite3
        iid=self.api._store.archive(self.data, 'A')
        baseline=self.api.load_image_draft(iid)
        self.api.checkpoint(baseline, 'explicit checkpoint')
        revision_count=len(self.api._store.run('SELECT * FROM revisions'))
        baseline['positive']='AI edit'
        self.api.save_draft(baseline, iid)
        ai=self.api.image_prompt_version_state(iid)
        connect=sqlite3.connect
        for i in range(10):
            with patch('app.sqlite3.connect', wraps=connect) as connections:
                current=self.api.activate_image_draft(iid)
            connections.assert_not_called()
            self.assertEqual(current['positive'], self.comment['prompt'])
            self.assertEqual(current['prompt_version'], 'original')
            self.assertEqual(current['prompt_revision'], ai['prompt_revision'])
        self.assertEqual(len(self.api._store.run('SELECT * FROM revisions')), revision_count)
        self.assertEqual(self.api._store.get('draft', None), current)
        self.assertEqual(self.api._store.get('draft_image_id', None), iid)
        self.assertIsNone(self.api._store.get('detached_draft_image_id', None))
        self.assertEqual(self.api.activate_image_draft(iid,'ai')['positive'], 'AI edit')
        self.assertEqual(self.api.activate_image_draft(iid,None)['positive'], 'AI edit')
        self.api.checkpoint(current, 'after browsing')
        self.assertEqual(len(self.api._store.run('SELECT * FROM revisions')), revision_count+1)
        self.api.load_image_draft(iid)
        self.assertEqual(len(self.api._store.run('SELECT * FROM revisions')), revision_count+2)
        self.assertEqual(self.api.switch_image_prompt_version(iid,'original')['positive'], current['positive'])

    def test_new_draft_preserves_parameters_branches_chats_and_undo_snapshot(self):
        import chat_sessions
        api, store = self.api, self.api._store
        api.bootstrap()
        api.save_ai_auto_generate(True)
        iid = linked_draft_fixture(api, self.data)
        workspace = 'image:' + iid
        api.ai_workspace_state(workspace)
        selection = dict(model='fixture', profile_id=None, options=dict(mode='standard', effort='high', speed='priority'))
        api.save_ai_workspace(workspace, dict(active='local_codex', profiles={'local_codex': selection}))
        chat = api.ai_conversations('local_codex', workspace)
        chat_sessions.append_turn(store, 'local_codex', chat['active'], 'turn',
                                  dict(role='user', content='星空'), dict(role='assistant', content='stars'), workspace)
        history = api.ai_conversations('local_codex', workspace)
        standalone = api.ai_conversations('local_codex', 'draft')
        params = ('model', 'width', 'height', 'steps', 'scale', 'seed', 'sampler', 'noise_schedule', 'cfg_rescale', 'count')

        def image_records():
            return (store.run('SELECT * FROM images'), store.run('SELECT * FROM gallery_versions'),
                    store.run('SELECT * FROM state WHERE key IN (?,?) ORDER BY key',
                              ('image_draft:' + iid, 'image_prompt_versions:' + iid)))

        for branch in ('original', 'ai'):
            for mode in ('blank', 'copy'):
                with self.subTest(branch=branch, mode=mode):
                    visible = api.activate_image_draft(iid, branch)
                    self.assertEqual(visible['positive'], self.comment['prompt'] if branch == 'original' else 'night garden')
                    before = image_records()
                    visible.update(positive='not autosaved', seed='0', workflow={'project_id': 'story'},
                                   continuous_generation={'run_id': 'old'})
                    captured = copy.deepcopy(visible)
                    count = len(api.revisions())
                    receipt = api.new_draft(mode, visible)
                    result = receipt['draft']
                    self.assertEqual(visible, captured)
                    self.assertEqual(len(api.revisions()), count + 1)
                    self.assertEqual(api.revision(receipt['revision_id']), captured)
                    self.assertEqual(result['title'], '')
                    self.assertEqual([result[k] for k in params], [visible[k] for k in params])
                    self.assertFalse({'prompt_version', 'prompt_revision', 'prompt_digest', 'workflow',
                                      'continuous_generation'} & result.keys())
                    if mode == 'blank':
                        self.assertEqual((result['positive'], result['negative'], result['characters'],
                                          result['precise_references']), ('', '', [], []))
                        self.assertEqual(result['core'], dict(positive='', negative='', positive_locked=False, negative_locked=False))
                        self.assertEqual(result['prompt_chunks'], dict(positive=[], negative=[]))
                    else:
                        for key in ('positive', 'negative', 'core', 'prompt_chunks', 'characters', 'precise_references'):
                            self.assertEqual(result[key], captured[key])
                    for key in ('draft_image_id', 'detached_draft_image_id'):
                        self.assertIsNone(store.get(key, 'absent'))
                    for key in ('ordinary_draft', 'draft'):
                        self.assertEqual(store.get(key, None), result)
                    auto = api.ai_auto_generation_snapshot({'kind': 'draft'}, {'draft': result})
                    self.assertEqual({k: auto['draft'][k] for k in result}, result)
                    reopened = Api(self.root)
                    state = reopened.bootstrap()
                    self.assertIsNone(state['draft_image_id'])
                    self.assertEqual(state['draft'], result)
                    choice = reopened.ai_workspace_state('draft', True)
                    self.assertEqual((choice['active'], choice['profiles']['local_codex']), ('local_codex', selection))
                    self.assertEqual(reopened.ai_conversations('local_codex', workspace), history)
                    self.assertEqual(reopened.ai_conversations('local_codex', 'draft'), standalone)
                    self.assertTrue(api.save_draft(dict(result, positive='new image only'))['saved'])
                    self.assertEqual(image_records(), before)

    def test_new_draft_transaction_rolls_back_revision_and_all_state(self):
        import sqlite3
        store = self.api._store
        iid = linked_draft_fixture(self.api, self.data)
        before = store.run('SELECT * FROM state ORDER BY key')
        history = self.api.revisions()
        with self.assertRaises(ValueError):
            self.api.new_draft('other')
        with self.assertRaises(ValueError):
            self.api.new_draft('copy', dict(DEFAULT, precise_references=[{}]))
        store.run("""CREATE TRIGGER fail_detach BEFORE INSERT ON state WHEN NEW.key='draft_image_id'
                     BEGIN SELECT RAISE(ABORT, 'detach failure'); END""")
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'detach failure'):
            self.api.new_draft()
        self.assertEqual(store.get('draft_image_id', None), iid)
        self.assertEqual(store.run('SELECT * FROM state ORDER BY key'), before)
        self.assertEqual(self.api.revisions(), history)

    def test_new_draft_clears_deleted_image_late_save_and_old_ordinary_locks(self):
        iid = linked_draft_fixture(self.api, self.data)
        previous = self.api.load_image_draft(iid)
        self.api.delete_image(iid)
        store = self.api._store
        self.assertEqual(store.get('detached_draft_image_id', None), iid)
        receipt = self.api.new_draft()
        self.assertEqual(self.api.revision(receipt['revision_id']), previous)
        self.assertFalse(self.api.save_draft(previous, iid)['saved'])
        self.assertEqual(store.get('ordinary_draft', None), receipt['draft'])
        self.assertTrue(self.api.save_draft(dict(receipt['draft'], positive='new'), None, True)['saved'])
        self.assertEqual(self.api.new_draft('copy')['draft']['positive'], 'new')

    def test_activate_image_failure_is_atomic(self):
        iid=self.api._store.archive(self.data, 'A')
        before=self.api._store.run('SELECT * FROM state ORDER BY key')
        for bad_id,version in [('missing','original'),(iid,'invalid')]:
            with self.assertRaises(ValueError):
                self.api.activate_image_draft(bad_id,version)
            self.assertEqual(self.api._store.run('SELECT * FROM state ORDER BY key'), before)

    def test_workspace_filter_restart_isolation_and_stale_cleanup(self):
        from send_filter_settings import validate_workspace_send_filter, WORKSPACE_SEND_FILTERS_KEY
        a = self.api._store.archive(self.data, 'A')
        b = self.api._store.archive(fixture(color='#123456')[0], 'B')
        empty = validate_workspace_send_filter(None)
        rules = {'image:'+a:dict(empty, scene_positive='A', character_negative='negative A'),
                 'image:'+b:dict(empty, enabled=False, character_positive='B'),
                 'story:frame-1':dict(empty, scene_negative='frame'), 'draft':dict(empty, scene_positive='draft')}
        for workspace, value in rules.items():
            self.assertEqual(self.api.save_workspace_send_filter(workspace, value), value)
        global_before = self.api.bootstrap()['send_filter']
        stored_before = self.api._store.get(WORKSPACE_SEND_FILTERS_KEY, {})
        for workspace, value in [('', empty), ('image:'+a, dict(empty, enabled='yes')), ('image:'+b, {})]:
            with self.assertRaises(ValueError):
                self.api.save_workspace_send_filter(workspace, value)
            self.assertEqual(self.api._store.get(WORKSPACE_SEND_FILTERS_KEY, {}), stored_before)
        self.api.save_workspace_send_filter('image:missing', dict(empty, scene_positive='stale'))
        self.api = Api(self.root)
        initial = self.api.bootstrap()
        self.assertEqual(initial['workspace_send_filters'], rules)
        self.assertEqual(initial['send_filter'], global_before)
        self.assertNotIn('image:missing', self.api._store.get(WORKSPACE_SEND_FILTERS_KEY, {}))
        changed = dict(rules['image:'+b], character_positive='B only')
        self.api.save_workspace_send_filter('image:'+b, changed)
        self.assertEqual(Api(self.root).bootstrap()['workspace_send_filters'], {**rules, 'image:'+b:changed})

    def test_generated_workspace_filters_inherit_restart_without_changing_signature(self):
        import inspect
        from send_filter_settings import validate_workspace_send_filter
        self.assertEqual(str(inspect.signature(Api.generate)),
            '(self, draft, max_cost=0, send_filter=None, destination=None, request_id=None, source_image_id=None, character_sort=None)')
        a = self.api._store.archive(self.data, 'A')
        c = self.api._store.archive(fixture(color='#112244')[0], 'C')
        rule = dict(validate_workspace_send_filter(None), scene_positive='A', character_negative='negative A')
        c_rule = dict(rule, scene_positive='C')
        self.api.save_workspace_send_filter('image:'+a, rule)
        self.api.save_workspace_send_filter('image:'+c, c_rule)
        output = io.BytesIO()
        with zipfile.ZipFile(output, 'w') as archive:
            archive.writestr('B.png', fixture(color='#224466')[0])
            archive.writestr('D.png', fixture(color='#335577')[0])
        with patch.object(self.api, '_token', return_value='offline'), patch.object(self.api, 'account',
                return_value={'tier':3, 'active':True, 'anlas':1872, 'usage':None}), patch.object(self.api, '_request', return_value=output.getvalue()):
            result = self.api.generate(dict(copy.deepcopy(DEFAULT), positive='offline garden'), source_image_id=a)
        self.assertEqual(result['status'], 'generated')
        b, d = result['ids']
        expected = {'image:'+iid:copy.deepcopy(rule) for iid in (a, b, d)}
        expected['image:'+c] = c_rule
        self.api = Api(self.root)
        self.assertEqual(self.api.bootstrap()['workspace_send_filters'], expected)
        expected['image:'+b]['scene_positive'] = 'B only'
        self.api.save_workspace_send_filter('image:'+b, expected['image:'+b])
        self.assertEqual(Api(self.root).bootstrap()['workspace_send_filters'], expected)
        # The next pure-backend frame inherits B's saved rules, not A or unrelated C.
        output = io.BytesIO()
        with zipfile.ZipFile(output, 'w') as archive:
            archive.writestr('E.png', fixture(color='#446688')[0])
        with patch.object(self.api, '_token', return_value='offline'), patch.object(self.api, 'account',
                return_value={'tier':3, 'active':True, 'anlas':1872, 'usage':None}), patch.object(self.api, '_request', return_value=output.getvalue()):
            e = self.api.generate(dict(copy.deepcopy(DEFAULT), positive='offline second frame'), source_image_id=b)['ids'][0]
        expected['image:'+e] = expected['image:'+b].copy()
        self.assertEqual(Api(self.root).bootstrap()['workspace_send_filters'], expected)

    def test_delete_prunes_only_target_filters_for_single_and_batch(self):
        from send_filter_settings import validate_workspace_send_filter
        for batch in (False, True):
            with self.subTest(batch=batch), TemporaryLibrary() as root:
                api = Api(root)
                ids = [api._store.archive(fixture(color=color)[0], str(i))
                       for i, color in enumerate(('#123456', '#234567', '#345678'))]
                rule = dict(validate_workspace_send_filter(None), scene_positive='local')
                for workspace in ['draft', *('image:'+iid for iid in ids)]:
                    api.save_workspace_send_filter(workspace, rule)
                removed = ids[:2] if batch else ids[:1]
                if batch:
                    api.delete_images(removed)
                else:
                    api.delete_image(removed[0])
                self.assertEqual(Api(root).bootstrap()['workspace_send_filters'],
                                 {workspace:rule for workspace in ['draft', *('image:'+iid for iid in ids if iid not in removed)]})

    def test_delete_io_errors_rollback_filter_state_and_allow_retry(self):
        from send_filter_settings import validate_workspace_send_filter, load_workspace_send_filters
        for batch, cleanup in ((False, False), (True, False), (False, True), (True, True)):
            with self.subTest(batch=batch, cleanup=cleanup), TemporaryLibrary() as root:
                api = Api(root)
                ids = [api._store.archive(fixture(color=color)[0], str(i)) for i, color in enumerate(('#123456', '#234567'))]
                rule = dict(validate_workspace_send_filter(None), scene_positive='keep on error')
                for iid in ids:
                    api.save_workspace_send_filter('image:'+iid, rule)
                before = load_workspace_send_filters(api._store)
                legacy_sidecar(api, ids[0])
                paths = api._store.image_paths(api._store.run('SELECT * FROM images WHERE id=?', (ids[0],))[0])
                original = {path:path.read_bytes() for path in paths.values()}
                unlink = Path.unlink
                def fail(path, *args, **kwargs):
                    if path == paths['parameters.json']:
                        raise PermissionError('fixture filter delete denied')
                    return unlink(path, *args, **kwargs)
                delete = lambda: api.delete_images(ids, cleanup) if batch else api.delete_image(ids[0], cleanup)
                with patch.object(Path, 'unlink', fail), self.assertRaisesRegex(PermissionError, 'fixture filter delete denied'):
                    delete()
                self.assertEqual(load_workspace_send_filters(Api(root)._store), before)
                self.assertEqual(len(api._store.run('SELECT id FROM images')), 2)
                if cleanup:
                    self.assertEqual({path:path.read_bytes() for path in paths.values()}, original)
                delete()
                remaining = {} if batch else {'image:'+ids[1]:rule}
                self.assertEqual(Api(root).bootstrap()['workspace_send_filters'], remaining)

    def test_exfat_late_failure_restores_files_and_filters_together(self):
        import errno
        from send_filter_settings import validate_workspace_send_filter, load_workspace_send_filters
        self.api.create_folder('rollback')
        iid = self.api._store.archive(self.data, 'A', folder='rollback')
        rule = dict(validate_workspace_send_filter(None), scene_positive='A')
        self.api.save_workspace_send_filter('image:'+iid, rule)
        paths = self.api._store.image_paths(self.api._store.run('SELECT * FROM images WHERE id=?', (iid,))[0])
        self.assertFalse(paths.pop('parameters.json').exists())
        before = {path:path.read_bytes() for path in paths.values()}
        self.api._store.run("CREATE TRIGGER deny_filter_cleanup BEFORE INSERT ON state BEGIN SELECT RAISE(ABORT,'fixture late rollback'); END")
        with patch('app.os.link', side_effect=OSError(errno.EINVAL, 'exFAT')), patch.object(Path, 'read_bytes', side_effect=AssertionError('no rollback reads')):
            with self.assertRaisesRegex(Exception, 'fixture late rollback'):
                self.api.delete_images([iid], True)
        self.assertEqual({path:path.read_bytes() for path in paths.values()}, before)
        self.assertEqual(load_workspace_send_filters(self.api._store), {'image:'+iid:rule})
        self.assertEqual(list(self.root.glob('.delete-*')), [])
        self.api._store.run('DROP TRIGGER deny_filter_cleanup')
        self.assertEqual(Api(self.root).bootstrap()['workspace_send_filters'], {'image:'+iid:rule})
        with patch('app.os.link', side_effect=OSError(errno.EINVAL, 'exFAT')):
            self.api.delete_images([iid], True)
        self.assertEqual(Api(self.root).bootstrap()['workspace_send_filters'], {})

    def test_replacement_protocol_is_default_in_both_core_modes(self):
        from assistant_settings import (assistant_instructions, DEFAULT_INSTRUCTIONS,
                                        PROTOCOL_INSTRUCTIONS, CORE_DISABLED_PROTOCOL, INSTRUCTIONS_KEY,
                                        REPLACE_CLEAN_INSTRUCTIONS)
        markers = ['无需开技能或按钮', '跨四区查positive/negative与characters正负面',
                   '旧风格、姿势、手脚及冲突旧负面', '未涉及的姿势默认保留',
                   '本轮输入与新附图片改写，不混历史图', '保未涉及角色、服装与背景主体',
                   '核心锁定与只读规则', '保留有效权重组']
        for marker in markers:
            self.assertIn(marker, REPLACE_CLEAN_INSTRUCTIONS)
        for protocol in (DEFAULT_INSTRUCTIONS, PROTOCOL_INSTRUCTIONS, CORE_DISABLED_PROTOCOL):
            self.assertNotIn(REPLACE_CLEAN_INSTRUCTIONS, protocol)
        for custom in (False, True):
            if custom:
                self.api._store.put(INSTRUCTIONS_KEY, '我的自定义固定指令')
            for enabled in (True, False):
                with self.subTest(custom=custom, core=enabled):
                    text = assistant_instructions(self.api._store, enabled, skills=[])
                    for marker in markers:
                        self.assertIn(marker, text)
                    self.assertNotIn('本次高级提示词已关闭', text)
                    self.assertEqual('本次核心锁定已关闭' in text, not enabled)
        self.assertTrue(CORE_DISABLED_PROTOCOL.startswith('本次核心锁定已关闭'))

    def test_style_shell_weight_recipe_and_negative_cleanup_contract(self):
        from assistant_settings import (assistant_instructions, DEFAULT_INSTRUCTIONS,
            PROTOCOL_INSTRUCTIONS, CORE_DISABLED_PROTOCOL, REPLACE_CLEAN_INSTRUCTIONS,
            INSTRUCTIONS_KEY)
        markers = [
            '画风层整块覆写',
            '只换画风/换此画风/按画师串换风',
            '完全替换可修改区域的旧画师和旧画风',
            '旧artist:...、旧媒介、线条、上色、光影、质感、年份与画质模板词',
            '不以降权混留旧画师',
            '仅抽取参考的“画风壳”',
            '画师、媒介、线条、光影、配色与配套正负面',
            '本轮另有要求时同步采用参考人物、服饰、动作、构图或场景',
            '完整保留当前图主体与角色设定',
            '以新画风权重配方为基准',
            '新画师与画风正负权重配比',
            '主体必要权重',
            '只对冲突或多余的渲染修饰拆平降噪',
            '全稿权重密度与写法习惯',
            '压平旧稿渲染长句',
            '旧重权长句叠新多画师加权',
            '正负面画风互斥清洗',
            '画面 negative 与受影响 characters[*].negative',
            '同步移除抑制目标媒介、线条或肤质的冲突词',
            '写实含摄影', '黑描线含粗线', '油亮含光泽',
            '留无关负面',
            '以上均遵守核心锁定与只读规则',
        ]
        for marker in markers:
            self.assertIn(marker, REPLACE_CLEAN_INSTRUCTIONS)
            for protocol in (DEFAULT_INSTRUCTIONS, PROTOCOL_INSTRUCTIONS, CORE_DISABLED_PROTOCOL):
                self.assertNotIn(marker, protocol)
        for custom in (DEFAULT_INSTRUCTIONS, '我的自定义固定指令'):
            self.api._store.put(INSTRUCTIONS_KEY, custom)
            for core in (False, True):
                for enabled in (False, True):
                    with self.subTest(custom=custom[:12], core=core, enabled=enabled):
                        self.api._store.put('ai_replace_clean_enabled', enabled)
                        text = assistant_instructions(self.api._store, core, skills=[])
                        self.assertEqual(text.count(REPLACE_CLEAN_INSTRUCTIONS), int(enabled))
                        for marker in markers:
                            self.assertEqual(text.count(marker), int(enabled))
                        self.assertEqual(self.api._store.get(INSTRUCTIONS_KEY, ''), custom)

    def test_creative_fill_policy_across_core_modes_cleanup_and_pure_chat(self):
        from assistant_settings import PURE_CHAT_INSTRUCTIONS, assistant_instructions, viewpoint_turn_reminder
        policies = [PURE_CHAT_INSTRUCTIONS]
        for clean in (False, True):
            self.api.save_ai_replace_clean(clean)
            for core in (False, True):
                policy = assistant_instructions(self.api._store, core, skills=[])
                self.assertIn('换角/改名沿用原 id', policy)
                self.assertIn('分镜不增删角色', policy)
                policies.append(policy)
        for text in policies:
            for term in ('以用户本轮意图为先', '替换角色、新增角色', '画师串、引用资料卡或例图',
                         '未指定 target_id 也可自由判定', '原创角色、外貌、服饰与构图',
                         '直接返回 status="ok"', '不为此用 needs_input 追问', 'Token 计数仅供参考'):
                self.assertIn(term, text)
            self.assertNotRegex(text, r'1471|token_budget\.limit|禁新增|禁编新姿势|仅作为画风参考|请补充')
        reminder = viewpoint_turn_reminder('换视角，并改用画师串里的角色和动作')
        self.assertIn('兼顾本轮其他要求', reminder)
        self.assertNotIn('仅作角色外貌', reminder)

    def test_over_budget_remains_informational_without_mutation(self):
        from assistant_settings import prompt_budget, validate_prompt_budget
        draft = copy.deepcopy(DEFAULT)
        draft['positive'] = '1.2::watercolor, garden::'
        draft['negative'] = 'noise'
        draft['characters'] = [dict(name='岚', positive='red hair', negative='hat')]
        original = copy.deepcopy(draft)
        def count(model, texts):
            return {'limit': 1471, 'counts': {key: 1600 if value else 0 for key, value in texts.items()}}
        with patch('assistant_settings.count_prompt_tokens', side_effect=count):
            for report in (prompt_budget, validate_prompt_budget, self.api.ai_prompt_budget, self.api.ai_validate_prompt_budget):
                with self.subTest(report=report.__name__):
                    result = report(draft)
                    self.assertIs(result['over_limit'], False)
                    self.assertEqual(result['message'], '')
                    self.assertEqual(result['limit'], 1471)
                    self.assertEqual(result['total'], dict(positive=3200, negative=3200))
        self.assertEqual(draft, original)

    def test_prompt_long_text_is_counted_locally_but_not_sent_as_a_limit(self):
        from continuous_generation import frame_context
        draft = dict(DEFAULT, model='nai-diffusion-5-full', positive='sky, ' * 2100 + 'sunset', seed=42)
        report = self.api.ai_validate_prompt_budget(draft)
        self.assertGreater(report['total']['positive'], 1471)
        self.assertEqual((report['over_limit'], report['message']), (False, ''))
        with (patch('assistant_settings.count_prompt_tokens', side_effect=AssertionError('local counter only')),
              patch.object(self.api._ai, 'ask', return_value={}) as ask):
            self.assertEqual(build_request(draft)['input'], draft['positive'])
            self.api.ai_ask('compatible', '换画风', 'offline', dict(frame_context(draft, True), story=None),
                            {}, [], 'long', budget_draft=draft)
        self.assertEqual(ask.call_args.args[3]['token_budget'], {'advanced_prompts_enabled': True})

    def test_prompt_token_labels_only_show_counts_in_both_editors(self):
        check_ui(self, r"""
          const meter={dataset:{tokenField:'positive'},style:{setProperty:(key,value)=>assert.equal(value,'0%')}},
            mini={},nav={},entry={id:'p',side:'positive',field:'positive'};
          document.querySelectorAll=()=>[meter];
          document.querySelector=s=>s.includes('mini')?mini:s.includes('count')?nav:meter;
          $('promptEditorDialog').open=true;
          for(const node of [meter,mini,$('promptEditorTokens')])
            node.classList={remove:name=>assert.equal(name,'over-limit')};
          promptEntries=()=>[entry];promptEntry=()=>entry;promptToolsReady=true;
          promptTokenData={counts:{p:4210},total:{positive:4900},limit:1471};
          renderPromptTokenLabels();
          assert.equal(meter.innerHTML.replace(/<[^>]+>/g,''),'本框 4210 · 合计 4900 Tokens');
          assert.equal($('promptEditorTokens').textContent,'本框 4210 · 合计 4900 Tokens');
          assert.equal($('promptEditorTokenBar').max,4900);
          assert.equal(mini.textContent,4210);
        """)

    def test_empty_bootstrap(self):
        state=self.api.bootstrap()
        self.assertEqual(state['gallery_folder_order'], [])
        self.assertEqual(state['draft'],DEFAULT)
        self.assertEqual(state['images'],[])
        self.assertFalse(state['connected'])

    def test_core_lock_default_off_migration_and_explicit_choice(self):
        self.assertFalse(self.api.bootstrap()['advanced_prompts_enabled'])
        self.assertTrue(self.api._store.get('core_lock_default_off_v1', False))
        self.api._store.put('advanced_prompts_enabled', True)
        self.api._store.run("DELETE FROM state WHERE key='core_lock_default_off_v1'")
        restarted = Api(self.root)
        self.assertFalse(restarted.bootstrap()['advanced_prompts_enabled'])
        self.assertFalse(restarted._store.get('advanced_prompts_enabled', True))
        self.assertTrue(restarted._store.get('core_lock_default_off_v1', False))
        restarted.save_advanced_prompts(True)
        self.assertTrue(Api(self.root).bootstrap()['advanced_prompts_enabled'])
        restarted.save_advanced_prompts(False)
        self.assertFalse(Api(self.root).bootstrap()['advanced_prompts_enabled'])

    def test_explicit_core_lock_choice_before_first_bootstrap_is_preserved(self):
        self.api.save_advanced_prompts(True)
        self.assertTrue(self.api._store.get('core_lock_default_off_v1', False))
        self.assertTrue(Api(self.root).bootstrap()['advanced_prompts_enabled'])

    def test_draft_survives_restart(self):
        d=copy.deepcopy(DEFAULT);d['positive']='中文 + English';d['negative']='模糊'
        self.api.save_draft(d)
        self.assertEqual(Api(self.root).bootstrap()['draft'],d)

    def test_ai_replace_clean_default_persistence_and_validation(self):
        self.assertIs(self.api.bootstrap()['ai_replace_clean'], True)
        original = self.api.bootstrap()['draft']
        for enabled in (False, True):
            self.assertIs(self.api.save_ai_replace_clean(enabled), enabled)
            restarted = Api(self.root)
            self.assertIs(restarted.bootstrap()['ai_replace_clean'], enabled)
            self.assertIs(restarted._store.get('ai_replace_clean_enabled', None), enabled)
            for invalid in (None, 0, 1, 0.0, 1.0, '', 'true', 'false', [], {}):
                with self.subTest(enabled=enabled, invalid=invalid):
                    with self.assertRaisesRegex(ValueError, '^换风清冲突开关值无效$'):
                        restarted.save_ai_replace_clean(invalid)
                    self.assertIs(Api(self.root).bootstrap()['ai_replace_clean'], enabled)
            for concise in (True, False):
                restarted.save_concise_mode(concise)
                self.assertIs(restarted.bootstrap()['ai_replace_clean'], enabled)
            self.assertEqual(restarted.bootstrap()['draft'], original)

    def test_director_budget_survives_new_webview_origin(self):
        self.assertEqual(VERSION, '2.0.136')
        self.assertEqual(PUBLIC_VERSION, '2.0.136-public.1')
        self.assertEqual(self.api.bootstrap()['director_budget_mode'], 'saver')
        self.assertEqual(self.api.save_director_budget_mode('original'), 'original')
        with self.assertRaisesRegex(ValueError, '档位'):
            self.api.save_director_budget_mode('unknown')
        restarted = Api(self.root)
        self.assertEqual(restarted.bootstrap()['director_budget_mode'], 'original')
        restarted.save_director_budget_mode('saver')
        self.assertEqual(Api(self.root).bootstrap()['director_budget_mode'], 'saver')

    def test_prompt_preferences_survive_new_webview_origin(self):
        initial = self.api.bootstrap()
        self.assertIsNone(initial['prompt_preferences'])
        layout = dict(mode='stack', size='large', zoom='sceneNegative',
                      split=dict(positive=24, characterPositive=76, scenePositive=56, actionPositive=50),
                      height=dict(positive=120, actionPositive=680))
        self.api.save_prompt_preferences('tags', layout)
        for change in (dict(mode='auto'), dict(size='small'), dict(zoom='chatInput'),
                       dict(split={}), dict(split={**layout['split'], 'positive': 77}),
                       dict(height={'positive': 119}), dict(height={'positive': 681}),
                       dict(height={'negative': 300}), dict(text='unrelated')):
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.api.save_prompt_preferences('text', {**layout, **change})
        with self.assertRaises(ValueError):
            self.api.save_prompt_preferences('unknown', layout)
        state = Api(self.root).bootstrap()
        self.assertEqual(state['prompt_preferences'], dict(view='tags', layout=layout))
        self.assertEqual(state['draft'], initial['draft'])
        self.assertEqual(state['prompt_autocomplete'], initial['prompt_autocomplete'])

    def test_artist_collaboration_lexicon(self):
        self.assertIn(dict(tag='artist collaboration', zh='画师合作（负权融合）', cat='画风'),
                      self.api.prompt_tag_index())

    def test_artist_roll_preferences_persist_only_controls(self):
        prefs = dict(source='favorites', count=5, weight='tiered', min=0.55, max=1.35,
                     mode='replace_roll', extract_mode='full', cover_mode='current',
                     save_category='my_favorites', auto_sync=True, anti_collab=True)
        self.assertEqual(self.api.save_artist_roll_preferences(
            dict(prefs, text='artist:private', save_name='本次命名', groups=[{}])), prefs)
        restarted = Api(self.root)
        self.assertEqual(restarted._store.get('artist_roll_preferences', None), prefs)
        self.assertEqual(restarted.artist_roll_preferences(), prefs)
        updated = dict(prefs, source='gallery_fav', count=1, weight='random', min=0.10, max=3,
                       mode='prepend', cover_mode='none', save_category='v5_style', auto_sync=False, anti_collab=False)
        self.assertEqual(restarted.save_artist_roll_preferences(updated), updated)
        self.assertEqual(self.api.artist_roll_preferences(), updated)

    def test_artist_roll_preferences_normalize_on_read_and_write(self):
        defaults = dict(source='all', count=2, weight='keep', min=0.60, max=1.20, mode='append',
                        extract_mode='style', cover_mode='auto', save_category='v5_artist', auto_sync=False, anti_collab=False)
        self.assertEqual(self.api.artist_roll_preferences(), defaults)
        for bad in (None, [], 'invalid',
                    dict(source='other', count=6, weight='unknown', min=0.62, max=3.05, mode='overwrite',
                         extract_mode='all', cover_mode='invalid', save_category='other', auto_sync='true', anti_collab='true'),
                    dict(count=True, min=True, max=float('inf'), save_category=[], auto_sync=1, anti_collab=1),
                    dict(count='3', min=0.05, max='2', auto_sync={}, anti_collab={}),
                    dict(count=0, min=1.45, max=0.8)):
            with self.subTest(bad=bad):
                self.assertEqual(self.api.save_artist_roll_preferences(bad), defaults)
                self.assertEqual(self.api._store.get('artist_roll_preferences', None), defaults)
        self.api._store.put('artist_roll_preferences', dict(count=3, min=0.9, mode='bad', text='ignored'))
        self.assertEqual(self.api.artist_roll_preferences(), dict(defaults, count=3, min=0.9))
        self.api._store.put('artist_roll_preferences', dict(anti_collab=1, auto_sync=True))
        self.assertIs(self.api.artist_roll_preferences()['anti_collab'], False)
        self.assertEqual(self.api.save_artist_roll_preferences(dict(anti_collab=True)), dict(defaults, anti_collab=True))
        self.api._store.run('UPDATE state SET value=? WHERE key=?', ('{', 'artist_roll_preferences'))
        self.assertEqual(self.api.artist_roll_preferences(), defaults)

    def test_concise_mode_persistence_and_independence(self):
        self.assertIs(self.api.bootstrap()['concise_mode'], False)
        draft=copy.deepcopy(DEFAULT);draft['positive']='简洁模式保留原稿'
        self.api.save_draft(draft)
        self.api.save_advanced_prompts(True)
        for enabled in (True, False):
            self.assertIs(self.api.save_concise_mode(enabled), enabled)
            restarted=Api(self.root)
            state=restarted.bootstrap()
            self.assertIs(state['concise_mode'], enabled)
            self.assertIs(restarted._store.get('concise_mode_enabled', None), enabled)
            self.assertIs(state['advanced_prompts_enabled'], True)
            self.assertEqual(state['draft'], draft)

    def test_concise_mode_rejects_non_boolean(self):
        self.api.save_concise_mode(True)
        for invalid in (None, 0, 1, '', 'true', [], {}):
            with self.subTest(value=invalid):
                with self.assertRaisesRegex(ValueError, '^简洁模式开关值无效$'):
                    self.api.save_concise_mode(invalid)
                self.assertIs(Api(self.root).bootstrap()['concise_mode'], True)

    def test_concise_auto_audit_defaults_true_and_validates(self):
        self.assertIs(self.api.bootstrap()['concise_auto_audit'], True)
        for enabled in (False, True):
            self.assertIs(self.api.save_concise_auto_audit(enabled), enabled)
            self.assertIs(Api(self.root).bootstrap()['concise_auto_audit'], enabled)
        for invalid in (None, 0, 1, '', 'true', [], {}):
            with self.subTest(value=invalid):
                with self.assertRaisesRegex(ValueError, '^审查过滤开关值无效$'):
                    self.api.save_concise_auto_audit(invalid)
                self.assertIs(Api(self.root).bootstrap()['concise_auto_audit'], True)

    def test_concise_fail_auto_ai_defaults_true_and_validates(self):
        self.assertIs(self.api.bootstrap()['concise_fail_auto_ai'], True)
        for enabled in (False, True):
            self.assertIs(self.api.save_concise_fail_auto_ai(enabled), enabled)
            self.assertIs(Api(self.root).bootstrap()['concise_fail_auto_ai'], enabled)
        for invalid in (None, 0, 1, '', 'true', [], {}):
            with self.subTest(value=invalid):
                with self.assertRaisesRegex(ValueError, '^未过自动启用 AI 开关值无效$'):
                    self.api.save_concise_fail_auto_ai(invalid)
                self.assertIs(Api(self.root).bootstrap()['concise_fail_auto_ai'], True)

    def test_workspace_order_defaults_and_legacy_layout(self):
        default = {'left': 0.24, 'right': 0.40, 'core_open': False, 'order': ['ai', 'editor', 'viewer']}
        self.assertEqual(self.api.workspace_ui(), default)
        legacy = {'left': 0.22, 'right': 0.38, 'core_open': True}
        self.api._store.put('workspace_ui', legacy)
        self.assertEqual(Api(self.root).workspace_ui(), {**legacy, 'order': default['order']})
        self.assertTrue(self.api.save_workspace_ui(legacy))
        self.assertEqual(Api(self.root).workspace_ui(), {**legacy, 'order': default['order']})

    def test_concise_workspace_defaults_persistence_and_independence(self):
        self.assertEqual(self.api.bootstrap()['concise_workspace_ui'], {'left': 0.19, 'right': 0.54})
        normal = self.api.workspace_ui()
        self.assertEqual(set(normal), {'order', 'left', 'right', 'core_open'})
        value = {'left': 0.21, 'right': 0.51}
        self.assertEqual(self.api.save_concise_workspace_ui(value), value)
        restarted = Api(self.root)
        self.assertEqual(restarted.bootstrap()['concise_workspace_ui'], value)
        self.assertEqual(restarted.workspace_ui(), normal)
        self.api.save_workspace_ui({**normal, 'left': 0.23, 'right': 0.36})
        self.assertEqual(Api(self.root).bootstrap()['concise_workspace_ui'], value)

    def test_concise_workspace_rejects_invalid_without_writing(self):
        original = {'left': 0.19, 'right': 0.54}
        self.api.save_concise_workspace_ui(original)
        invalid = [None, [], '', {}, {'left': 0.2}, {**original, 'order': []},
                   {**original, 'right': True}, {**original, 'left': '0.2'},
                   {**original, 'left': 0}, {**original, 'right': -0.1},
                   {**original, 'left': 1}, {**original, 'left': 10**1000}, {'left': 0.5, 'right': 0.5},
                   {'left': 0.6, 'right': 0.5}]
        invalid += [{**original, key: value} for key in ('left', 'right')
                    for value in (float('nan'), float('inf'), -float('inf'))]
        for value in invalid:
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, '简洁模式布局尺寸无效'):
                self.api.save_concise_workspace_ui(value)
            self.assertEqual(Api(self.root).bootstrap()['concise_workspace_ui'], original)

    def test_gallery_collapsed_optional_and_persistent(self):
        legacy = {'height': 0.4, 'thumb_size': 88}
        self.assertEqual(self.api.gallery_view(), {'height': 0.30, 'thumb_size': 144})
        split = {'height': 0.36, 'width': 0.55, 'thumb_size': 280, 'collapsed': False}
        for value in (legacy, {**legacy, 'collapsed': True}, {**legacy, 'collapsed': False}, split,
                      {**split, 'dock': 'right'}, {**split, 'dock': 'bottom'}, legacy):
            with self.subTest(value=value):
                self.assertEqual(self.api.save_gallery_view(value), value)
                self.assertEqual(Api(self.root).gallery_view(), value)

    def test_gallery_collapsed_rejects_non_boolean_without_writing(self):
        original = {'height': 0.4, 'thumb_size': 88, 'collapsed': True}
        self.api.save_gallery_view(original)
        for value in (None, 0, 1, '', 'false', [], {}):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, '图库布局设置无效'):
                self.api.save_gallery_view({**original, 'collapsed': value})
            self.assertEqual(Api(self.root).gallery_view(), original)
        with self.assertRaises(ValueError):
            self.api.save_gallery_view({**original, 'extra': True})
        for invalid in ({'width': 0.9}, {'width': True}, {'thumb_size': 281}, {'dock': 'auto'}, {'dock': False}):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                self.api.save_gallery_view({**original, **invalid})
            self.assertEqual(Api(self.root).gallery_view(), original)

    def test_workspace_order_all_permutations_survive_restart(self):
        from itertools import permutations
        for order in permutations(['ai', 'editor', 'viewer']):
            with self.subTest(order=order):
                value = {'left': 0.25, 'right': 0.4, 'core_open': False, 'order': list(order)}
                self.assertTrue(self.api.save_workspace_ui(value))
                self.assertEqual(Api(self.root).workspace_ui(), value)

    def test_workspace_order_rejects_invalid_without_writing(self):
        original = {'left': 0.24, 'right': 0.34, 'core_open': False, 'order': ['viewer', 'editor', 'ai']}
        self.api.save_workspace_ui(original)
        for order in (None, '', 'ai,editor,viewer', [], ['ai', 'editor'], ['ai', 'ai', 'viewer'],
                      ['ai', 'editor', 'unknown'], ['ai', 'editor', 'viewer', 'ai'], ['ai', 'editor', []]):
            with self.subTest(order=order), self.assertRaisesRegex(ValueError, '栏位顺序无效'):
                self.api.save_workspace_ui({**original, 'order': order})
            self.assertEqual(Api(self.root).workspace_ui(), original)
        for patch_value in ({'left': 0}, {'right': True}, {'left': 0.8, 'right': 0.4}, {'core_open': 1}, {'extra': True}):
            with self.subTest(value=patch_value), self.assertRaises(ValueError):
                self.api.save_workspace_ui({**original, **patch_value})
            self.assertEqual(Api(self.root).workspace_ui(), original)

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

    def test_import_aligns_generation_only_and_preserves_pixels_and_metadata(self):
        for size, expected in IMAGE_SIZES:
            with self.subTest(size=size):
                data, comment = fixture(size=size)
                encoded = base64.b64encode(data).decode()
                info = self.api.ai_import_attachment_bytes('source.png', encoded, 'draft', 'chatgpt', 'active')['image_info']
                self.assertEqual((info['parameters']['width'], info['parameters']['height']), size)
                meta, pixels, _ = read_metadata(data)
                draft = draft_from_metadata(meta, pixels)
                self.assertEqual((draft['width'], draft['height']), expected)
                iid = self.api.import_bytes('source.png', encoded)
                record = self.api.image(iid)
                self.assertEqual(record['snapshot'], draft)
                self.assertEqual(record['metadata']['Comment'], comment)
                archived, original_size, _ = read_metadata(Path(record['path']).read_bytes())
                self.assertEqual(original_size, size)
                self.assertEqual(draft_from_metadata(archived, original_size), draft)
                loaded = self.api.load_image_draft(iid)
                self.assertEqual((loaded['positive'], loaded['negative']), (comment['prompt'], comment['uc']))
                self.assertEqual([c['negative'] for c in loaded['characters']], ['hat', 'glasses'])
                self.assertFalse(estimate_cost(loaded, None)['known'])
                params = build_request(loaded)['parameters']
                self.assertEqual((params['width'], params['height']), expected)

    def test_plain_photo_load_and_generate_with_user_prompt(self):
        photo = io.BytesIO()
        Image.new('RGB', (1, 3000), 'navy').save(photo, 'JPEG')
        iid = self.api.import_bytes('photo.jpg', base64.b64encode(photo.getvalue()).decode())
        draft = self.api.activate_image_draft(iid)
        self.assertEqual((draft['width'], draft['height'], draft['positive']), (64, 2048, ''))
        draft.update(positive='blue sky', seed=0)
        packet = io.BytesIO()
        with zipfile.ZipFile(packet, 'w') as archive:
            archive.writestr('result.png', self.data)
        self.api._token = Mock(return_value='offline')
        self.api.account = Mock(return_value=dict(tier=3, active=True, anlas=100, usage=None))
        self.api._request = Mock(return_value=packet.getvalue())
        quote = self.api.quote_cost(draft, True)
        result = self.api.generate(draft, quote['per_image'], source_image_id=iid)
        self.assertEqual(result['status'], 'generated')
        params = self.api._request.call_args.args[1]['parameters']
        self.assertEqual((params['width'], params['height'], params['seed']), (64, 2048, 0))

    def test_legacy_desk_and_gallery_branches_align_without_rewriting_snapshot(self):
        api = self.api
        legacy = dict(DEFAULT, width=1000, height=1500, positive='old garden', negative='text', seed=0)
        raw = json.dumps(legacy)
        draft = draft_from_metadata({'Desk': {'snapshot': legacy}}, (256, 320))
        self.assertEqual(draft, dict(legacy, width=1024, height=1472))
        self.assertEqual(json.dumps(legacy), raw)
        iid = api._store.archive(self.data, 'old')
        api._store.run('UPDATE images SET snapshot=? WHERE id=?', (raw, iid))
        for loaded in (api.image(iid)['snapshot'], api.load_image_draft(iid), api.activate_image_draft(iid),
                       api.switch_image_prompt_version(iid, 'ai')):
            self.assertEqual((loaded['width'], loaded['height'], loaded['positive']), (1024, 1472, 'old garden'))
        for row in api._store.run("SELECT value FROM state WHERE key IN ('draft', ?)", ('image_draft:' + iid,)):
            saved = json.loads(row['value'])
            self.assertEqual((saved['width'], saved['height']), (1024, 1472))
        api._store.put('image_draft:' + iid, dict(legacy, width=2560, height=40))
        api.save_ai_auto_generate(True)
        current = api.image_prompt_version_state(iid)
        auto = api.ai_auto_generation_snapshot(dict(kind='image', image_id=iid, draft=current), dict(draft=current))
        for loaded in (current, auto['draft'], Api(self.root).bootstrap()['draft'],
                       api.activate_image_draft(iid, None), api.load_image_draft(iid)):
            self.assertEqual((loaded['width'], loaded['height'], loaded['seed']), (2048, 64, 0))
        self.assertEqual(api._store.get('draft', None), loaded)
        self.assertEqual(api._store.run('SELECT snapshot FROM images WHERE id=?', (iid,))[0]['snapshot'], raw)

    def test_png_multicharacter_metadata(self):
        meta,size,fmt=read_metadata(self.data)
        d=draft_from_metadata(meta,size)
        self.assertEqual(fmt,'PNG')
        self.assertEqual(d['positive'],'watercolor, garden')
        self.assertEqual(d['negative'],'blurry, text')
        self.assertEqual([c['negative'] for c in d['characters']],['hat','glasses'])
        self.assertEqual(d['seed'],42)

    def test_image_card_formats_pair_negative_only_slots_and_clean_pixels(self):
        from ai_attachments import content_blocks
        from app import image_with_snapshot
        from prompt_core import compose_prompt_cores
        owner = ('draft', 'chatgpt', 'first')
        comment = dict(self.comment, seed=0, cfg_rescale=0, noise_schedule='native')
        comment['v4_prompt']['caption']['char_captions'] = [{'char_caption': 'coat'}]
        comment['v4_negative_prompt']['caption']['char_captions'] = [
            {'char_caption': 'hat'}, {}, {'char_caption': 'gloves', 'centers': [{'x': .2, 'y': .3}]}]
        negative_only = draft_from_metadata({'Comment': {'v4_negative_prompt': comment['v4_negative_prompt']}}, (64, 64))
        self.assertEqual([(c['positive'], c['negative']) for c in negative_only['characters']],
                         [('', 'hat'), ('', ''), ('', 'gloves')])
        self.assertEqual(negative_only['characters'][2]['centers'], [{'x': .2, 'y': .3}])

        base = Image.new('RGBA', (256, 320), '#446688')
        png = PngImagePlugin.PngInfo()
        png.add_text('Comment', json.dumps(comment))
        png.add_text('Title', 'private-gallery-id')
        stream = io.BytesIO()
        base.save(stream, 'PNG', pnginfo=png)
        samples = [('comment.png', stream.getvalue())]
        exif = Image.Exif()
        exif[ExifTags.IFD.Exif] = {37510: b'UNICODE\x00' + json.dumps(comment).encode('utf-16')}
        stream = io.BytesIO()
        base.save(stream, 'WEBP', exif=exif, lossless=True)
        samples.append(('comment.webp', stream.getvalue()))
        for encoding in ('utf-16-be', 'utf-16-le', 'ascii'):
            exif = Image.Exif()
            header = b'ASCII\x00\x00\x00' if encoding == 'ascii' else b'UNICODE\x00'
            exif[37510] = header + (json.dumps(comment) + '\x00').encode(encoding)
            stream = io.BytesIO()
            base.save(stream, 'WEBP', exif=exif, lossless=True)
            samples.append((encoding + '.webp', stream.getvalue()))
        compressed = gzip.compress(json.dumps({'Comment': json.dumps(comment)}).encode())
        payload = b'stealth_pngcomp' + (len(compressed) * 8).to_bytes(4, 'big') + compressed
        alpha = bytearray([255] * (base.width * base.height))
        for i, byte in enumerate(payload):
            for bit in range(8):
                alpha[8*i + bit] = 254 | (byte >> (7-bit) & 1)
        base.putalpha(Image.frombytes('L', base.size[::-1], bytes(alpha)).transpose(Image.Transpose.TRANSPOSE))
        stream = io.BytesIO()
        base.save(stream, 'PNG')
        samples.append(('stealth.png', stream.getvalue()))
        chunk = dict(id='private-block', source_id='private-source', text='gold', enabled=True,
                     name='private-block-name', locked=True)
        role = dict(name='Ruby', positive='shirt', negative='hat', core_id='private-core',
                    core=dict(positive='red hair', negative='haze', positive_locked=True),
                    prompt_chunks=dict(positive=[chunk], negative=[]))
        snapshot = dict(positive='garden', negative='blur', model='V5 Full', seed=0,
                        core=dict(positive='watercolor', positive_locked=True, negative=''),
                        prompt_chunks=dict(positive=[chunk, dict(chunk, enabled=False, locked=False, text='disabled')],
                                           negative=[dict(chunk, text='noise')]),
                        characters=[role], image_id='private-gallery-id', path='private/example.png',
                        precise_references=[dict(path='private-folder')])
        samples.append(('desk.png', image_with_snapshot(self.data, snapshot, {}, 'private-title')))
        for name, data in samples:
            with self.subTest(name=name):
                file = self.api.ai_import_attachment_bytes(name, base64.b64encode(data).decode(), *owner)
                self.assertEqual(file['mode'], 'info')
                self.assertNotIn('data', file)
                info = file['image_info']
                self.assertNotRegex(json.dumps(info), 'private|locked|prompt_chunks|disabled|centers|precise_references')
                if name == 'desk.png':
                    full = compose_prompt_cores(snapshot)
                    for side in ('positive', 'negative'):
                        self.assertEqual(info[side], full[side])
                        self.assertEqual(info['characters'][0][side], full['characters'][0][side])
                    self.assertEqual(info['parameters'], dict(model='nai-diffusion-5-full', width=256, height=320, seed=0))
                else:
                    self.assertEqual([(c['id'], c['positive'], c['negative']) for c in info['characters']],
                                     [(1, 'coat', 'hat'), (2, '', ''), (3, '', 'gloves')])
                    self.assertEqual(info['parameters'], dict(model=comment['model'], width=256, height=320,
                                     steps=28, scale=5, seed=0, sampler=comment['sampler'], cfg_rescale=0, noise_schedule='native'))
                aid = file['id']
                text, = self.api._attachments.resolve([aid], *owner)
                self.assertNotIn('data', text)
                self.assertEqual(text['preview'], '')
                self.assertEqual(text['reference'], dict(info, purpose='image_info'))
                card, clean = self.api._attachments.resolve([aid], *owner, {aid: 'info_image'})
                self.assertTrue(card['with_image'] and clean['turn_only'])
                self.assertEqual([b['type'] for b in content_blocks('edit', [card, clean], 'responses')],
                                 ['input_text', 'input_text', 'input_image'])
                visual = base64.b64decode(clean['data'])
                self.assertNotEqual(visual, data)
                with Image.open(io.BytesIO(visual)) as copy_image, Image.open(io.BytesIO(data)) as original:
                    self.assertEqual((copy_image.mode, copy_image.size), ('RGB', original.size))
                    self.assertFalse(copy_image.info or copy_image.getexif())
                    self.assertEqual(copy_image.tobytes(), original.convert('RGB').tobytes())
                self.assertEqual(read_metadata(visual)[0], {'Comment': {}})
                visual_only, = self.api._attachments.resolve([aid], *owner, {aid: 'original'})
                self.assertEqual(base64.b64decode(visual_only['data']), data)
                self.assertNotIn('reference', visual_only)
                self.assertNotIn('image_info', visual_only)
                self.api.ai_remove_attachment(aid, *owner)

    def test_image_card_partial_fields_plain_and_corrupt_metadata(self):
        from ai_attachments import image_information
        owner = ('draft', 'chatgpt', 'active')
        def picture(entries):
            info = PngImagePlugin.PngInfo()
            for key, value in entries.items():
                info.add_text(key, value)
            buf = io.BytesIO()
            Image.new('RGB', (128, 192), 'navy').save(buf, 'PNG', pnginfo=info)
            return buf.getvalue()
        partial = image_information(picture({'Comment': '{"prompt":"clouds","scale":0}'}))
        self.assertEqual(partial['parameters'], {'width': 128, 'height': 192, 'scale': 0})
        self.assertEqual(partial['positive'], 'clouds')
        self.assertEqual(image_information(picture({'Comment': '{"seed":0,"steps":23}'}))['parameters'],
                         dict(width=128, height=192, steps=23, seed=0))
        self.assertEqual(image_information(picture({'Source': 'NovelAI Diffusion V5 Curated',
                          'Description': 'morning'}))['parameters']['model'], 'nai-diffusion-5-curated')
        for entries, broken in [({}, False), ({'Description':'ordinary photo','Comment':'holiday'}, False),
                                ({'Comment':'{"prompt":'}, True), ({'NovelAI Desk':'{broken'}, True),
                                ({'Comment':'{"v4_prompt":{}}'}, True),
                                ({'Comment':'{"v4_negative_prompt":{"caption":{"char_captions":{}}}}'}, True),
                                ({'Comment':'{"prompt":"sky","seed":1.5}'}, True),
                                ({'Comment':'{"v4_prompt":{"caption":false}}'}, True)]:
            with self.subTest(entries=entries):
                data = picture(entries)
                item = self.api._attachments.add('plain.png', data, *owner)
                self.assertNotIn('image_info', item)
                self.assertEqual('解析失败' in item.get('info_error', ''), broken)
                image, = self.api._attachments.resolve([item['id']], *owner)
                self.assertEqual(image['kind'], 'image')
                self.assertEqual(base64.b64decode(image['data']), data)
                with self.assertRaisesRegex(ValueError, '模式'):
                    self.api._attachments.resolve([item['id']], *owner, {item['id']: 'info'})
                self.api.ai_remove_attachment(item['id'], *owner)

    def test_image_card_independent_modes_and_original_data_authority(self):
        from ai_attachments import history_attachments
        store = self.api._attachments
        owner = ('draft', 'chatgpt', 'first')
        files = [store.add(f'{n}.png', self.data, *owner) for n in range(3)]
        ids = [f['id'] for f in files]
        files[0]['image_info']['positive'] = 'client-side replacement'
        files[0]['image_info']['parameters']['seed'] = 12345
        modes = {ids[1]:'info_image', ids[2]:'original'}
        sent = store.resolve(ids, *owner, modes)
        self.assertEqual([a['kind'] for a in sent], ['reference', 'reference', 'image', 'image'])
        self.assertEqual(sent[0]['reference']['positive'], 'watercolor, garden')
        self.assertEqual(sent[0]['reference']['parameters']['seed'], 42)
        self.assertEqual(sent[2]['id'], ids[1])
        self.assertNotEqual(base64.b64decode(sent[2]['data']), self.data)
        self.assertEqual(base64.b64decode(sent[3]['data']), self.data)
        self.assertEqual([a['name'] for a in history_attachments(sent)],
                         ['仅图片信息 · 仅本轮', '信息＋净图 · 仅本轮', '普通附件 · 仅本轮'])
        self.assertEqual([a['mode'] for a in store.resolve(ids, *owner)], ['info'] * 3)
        other = ('draft', 'chatgpt', 'second')
        different = store.add('same.png', self.data, *other)
        with self.assertRaisesRegex(ValueError, '不属于当前'):
            store.resolve([ids[0], different['id']], *owner)
        self.assertEqual(store.available(*owner), ids)
        self.assertEqual(store.available(*other), [different['id']])

    def test_image_card_scoped_picker_send_failure_retry_and_consumption(self):
        from continuous_generation import frame_context
        from send_filter_settings import DEFAULT_SEND_FILTER
        owner = ('image:local', 'chatgpt', 'one')
        current = dict(DEFAULT, positive='keep', count=4, seed=123, steps=17, scale=3)
        before = copy.deepcopy(current)
        context = dict(frame_context(current, True), story=None)
        path = self.root / 'picked.png'
        path.write_bytes(self.data)
        self.api._window = Mock()
        self.api._window.create_file_dialog.return_value = [str(path)]
        with patch.dict('sys.modules', webview=Mock()):
            item, = self.api.ai_import_attachments(*owner)
        aid = item['id']
        note = self.api._attachments.add('local.txt', b'editor', *owner)['id']
        def submit(wid, pid, cid, mode='info'):
            return self.api.ai_ask(pid, 'edit', 'offline', context, {}, [aid, note], 'image-test',
                budget_draft=current, send_filter=DEFAULT_SEND_FILTER, workspace_id=wid,
                conversation_id=cid, image_modes={aid:mode})
        with patch.object(self.api, 'ai_prompt_budget', return_value={}), \
             patch.object(self.api._ai, 'image_input_support', return_value=False) as support, \
             patch.object(self.api._ai, 'ask') as ask:
            for other in [('draft', owner[1], owner[2]), (owner[0], 'other', owner[2]),
                          (owner[0], owner[1], 'two'), (owner[0], owner[1], None)]:
                with self.subTest(other=other):
                    with self.assertRaisesRegex(ValueError, '工作区'):
                        submit(*other)
                    with self.assertRaisesRegex(ValueError, '工作区'):
                        self.api.ai_preview_image_info(aid, 'info', *other, DEFAULT_SEND_FILTER, context)
                    with self.assertRaisesRegex(ValueError, '工作区'):
                        self.api.ai_remove_attachment(note, *other)
            for invalid in [{aid:'unknown'}, {'unrelated':'info'}, {note:'info_image'}]:
                with self.assertRaisesRegex(ValueError, '模式'):
                    self.api._attachments.resolve([aid,note], *owner, invalid)
            self.assertEqual(self.api.ai_pending_attachment_ids(*owner), [aid, note])
            support.assert_not_called()
            for mode in ('info_image', 'original'):
                with self.assertRaisesRegex(ValueError, '不支持图片'):
                    submit(*owner, mode)
            ask.assert_not_called()
            def fail(*args, **kwargs):
                self.assertFalse(self.api.ai_pending_attachment_ids(*owner))
                with self.assertRaisesRegex(ValueError, '已失效'):
                    self.api._attachments.resolve([aid], *owner)
                raise RuntimeError('offline error')
            ask.side_effect = fail
            with self.assertRaisesRegex(RuntimeError, 'offline error'):
                submit(*owner)
            self.assertEqual(self.api.ai_pending_attachment_ids(*owner), [aid, note])
            ask.side_effect = None
            ask.return_value = {}
            submit(*owner)
            self.assertEqual([p['kind'] for p in ask.call_args.args[5]], ['reference', 'text'])
            self.assertNotIn('data', ask.call_args.args[5][0])
            self.assertEqual(support.call_count, 2)
            self.assertFalse(self.api.ai_pending_attachment_ids(*owner))
            with self.assertRaisesRegex(ValueError, '已失效'):
                submit(*owner)
        self.assertEqual(current, before)

    def test_image_info_fill_honors_branch_revision_and_current_generation_parameters(self):
        iid = self.api._store.archive(self.data, 'branch')
        source = self.api.activate_image_draft(iid)
        source.update(advanced_prompts_enabled=False, scale=4, count=3, steps=18, seed=7)
        self.api.save_draft(source, iid, False)
        self.api.save_ai_auto_generate(True)
        target = dict(kind='image', image_id=iid, draft=source)
        plan = dict(image_information=True, draft=dict(source, positive='morning', seed=999, count=8, steps=50))
        self.api.switch_image_prompt_version(iid, 'ai')
        self.assertFalse(self.api.ai_apply_target(target, plan))
        self.api.switch_image_prompt_version(iid, 'original')
        self.assertTrue(self.api.ai_apply_target(target, plan))
        latest = self.api.ai_auto_generation_snapshot(target, plan)['draft']
        self.assertEqual((latest['positive'],latest['seed'],latest['count'],latest['steps']), ('morning',7,3,18))
        self.assertFalse(self.api.ai_apply_target(target, plan))
        self.api.switch_image_prompt_version(iid, 'original')
        self.assertIsNone(self.api.ai_auto_generation_snapshot(target, plan))
        self.assertFalse(self.api.ai_apply_target(dict(target, draft=latest), plan))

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

    def test_import_preserves_original_and_embeds_snapshot_without_sidecar(self):
        iid=self.api.import_bytes('测试图片.png',base64.b64encode(self.data).decode())
        row=self.api.image(iid)
        with Image.open(row['path']) as saved, Image.open(io.BytesIO(self.data)) as original:
            self.assertEqual(saved.tobytes(),original.tobytes())
            self.assertEqual(json.loads(saved.info['NovelAI-Shang'])['snapshot'],row['snapshot'])
        self.assertEqual(iid,hashlib.sha256(self.data).hexdigest())
        self.assertFalse(Path(row['path']).with_suffix('.json').exists())
        self.assertTrue(self.api.images('black hair',False))

    def test_duplicate_image_deduplicates(self):
        self.api._store.archive(self.data,'first');self.api._store.archive(self.data,'second')
        self.assertEqual(len(self.api.images('',False)),1)

    def test_favorite_and_search(self):
        iid=self.api._store.archive(self.data,'测试角色')
        self.assertFalse(self.api.images('',True))
        self.api.favorite(iid,True)
        self.assertEqual(self.api.images('测试',True)[0]['id'],iid)

    def test_gallery_star_saves_archive_and_refreshes_in_place_after_manual_move(self):
        api = self.api
        prompt = dict(positive='sky, 1.2::artist:rain, blue::, {artist:star}', negative='noise, text',
                      characters=[dict(name='星', positive='coat', negative='hat'),
                                  dict(name='月', positive='', negative='glasses, artist:other')])
        iid = api._store.archive(self.data, '星月', dict(DEFAULT, **prompt))
        api._store.put('image_draft:' + iid, dict(DEFAULT, positive='new draft'))
        path = Path(api.image(iid)['path'])
        original = path.read_bytes()
        self.assertIs(api.favorite(iid, True), True)
        first, = api.artist_styles()
        self.assertEqual((first['category'], first['mode']), ('my_favorites', 'manual'))
        self.assertEqual(first['source_key'], 'gallery:' + iid)
        self.assertTrue(first['reference_detached'])
        self.assertEqual(first['prompt_data'], prompt)
        self.assertEqual(first['text'], '1.2::artist:rain::, {artist:star}')
        self.assertTrue(first['has_example'] and first['thumb'])
        example = api.artist_style_example(first['id'])
        api.artist_style_save(dict(id=first['id'], name='临时', text='artist:temp', image='remove',
                                   prompt_data=dict(prompt, negative='changed'), category='v5_adult'))
        self.assertIs(api.favorite(iid, True), True)
        refreshed, = api.artist_styles()
        for key in ('id', 'created', 'source_key', 'name', 'text', 'prompt_data'):
            self.assertEqual(refreshed[key], first[key], key)
        self.assertEqual(refreshed['category'], 'v5_adult')
        self.assertTrue(refreshed['source_restricted'])
        self.assertEqual(api.artist_style_example(first['id']), example)
        self.assertIs(api.favorite(iid, False), True)
        self.assertFalse(api.image(iid)['favorite'])
        self.assertEqual(api.artist_styles(), [refreshed])
        self.assertEqual(path.read_bytes(), original)

    def test_gallery_artist_explicit_save_and_missing_file(self):
        api = self.api
        iid = api._store.archive(self.data, '庭院')
        for invalid in (None, 'x' * 64, iid[:-1], '../' + iid):
            with self.subTest(invalid=invalid), self.assertRaisesRegex(ValueError, '图库图片编号'):
                api.artist_style_save_from_gallery(invalid)
        with self.assertRaisesRegex(ValueError, '分区'):
            api.artist_style_save_from_gallery(iid, 'invalid')
        row = api.image(iid)
        # A legacy incomplete database snapshot can still recover all fields from the PNG.
        api._store.run("UPDATE images SET snapshot='{}' WHERE id=?", (iid,))
        first = api.artist_style_save_from_gallery(iid, 'v5_artist')
        self.assertIs(first['existed'], False)
        self.assertEqual(first['text'], 'watercolor, garden')
        self.assertEqual(first['prompt_data']['negative'], 'blurry, text')
        self.assertEqual([r['negative'] for r in first['prompt_data']['characters']], ['hat', 'glasses'])
        api._store.run('UPDATE images SET title=?,snapshot=? WHERE id=?',
                       ('新标题', json.dumps(row['snapshot']), iid))
        again = api.artist_style_save_from_gallery(iid)
        self.assertIs(again['existed'], True)
        self.assertEqual((again['id'], again['name'], again['category']), (first['id'], '新标题', 'v5_artist'))
        self.assertEqual(len(api.artist_styles()), 1)
        self.assertFalse(api.image(iid)['favorite'])
        blank = api._store.archive(fixture(False)[0], '无词原图')
        Path(api.image(blank)['path']).unlink()
        missing = api.artist_style_save_from_gallery(blank)
        self.assertFalse(missing['has_example'])
        self.assertEqual(missing['text'], '无词原图')
        self.assertEqual(missing['prompt_data'], dict(positive='', negative='', characters=[]))
        with self.assertLogs('app', level='WARNING'):
            self.assertIs(api.favorite('f' * 64, True), True)
            with patch.object(api, 'artist_style_save_from_gallery', side_effect=OSError('offline')):
                self.assertIs(api.favorite(iid, True), True)
        self.assertTrue(api.image(iid)['favorite'])

    def test_gallery_artist_keeps_restricted_sections_and_skips_site_matching(self):
        from artist_sections import classify_entry
        api = self.api
        artists = api._artist_styles()
        categories = api.artist_categories()
        self.assertEqual(categories[0], {'id': 'my_favorites', 'label': '我的收藏'})
        self.assertEqual([c['id'] for c in categories[1:]], [
            'v5_artist', 'v5_clothing', 'v5_character', 'v5_scene', 'v5_style', 'v5_adult',
            'v5_r18g', 'v5_community', 'v5_other', 'legacy', 'pending'])
        for section, rating in [('v5_adult', 'r18'), ('v5_r18g', 'r18g')]:
            self.assertEqual(classify_entry('suozhang_nai5_r18', {'path': [rating]})['category'], section)
            self.assertEqual(classify_entry('nai5_community_pack', {'rating': rating})['category'], section)
            iid = api._store.archive(fixture(color='blue' if section == 'v5_adult' else 'green')[0],
                                     section, dict(DEFAULT, positive='artist:' + rating))
            saved = api.artist_style_save_from_gallery(iid, section)
            with self.assertRaisesRegex(ValueError, '受限分类'):
                artists.study_references([saved['id']], False)
            self.assertTrue(artists.study_references([saved['id']], True)[0]['restricted'])
            self.assertEqual(artists.research_candidates([rating], include_restricted=False), [])
            self.assertTrue(artists.research_candidates([rating], include_restricted=True))
        site = Mock()
        self.assertEqual(artists.sync_site_prompts(site, True)['checked'], 0)
        self.assertEqual(artists.classify_saved(site)['changed'], 0)
        self.assertFalse(site.mock_calls)
        self.assertEqual(artists.sources(), [])

    def test_gallery_artist_concurrent_upsert_resizes_only_the_example(self):
        from concurrent.futures import ThreadPoolExecutor
        from artist_styles import EXAMPLE_SIZE, MAX_TEXT
        api = self.api
        positive = 'landscape, ' * 500
        data, _ = fixture(False, size=(2 * EXAMPLE_SIZE, EXAMPLE_SIZE))
        iid = api._store.archive(data, '大图', dict(DEFAULT, positive=positive))
        path = Path(api.image(iid)['path'])
        original = path.read_bytes()
        self.assertGreater(len(original), 10000)
        with patch('artist_styles.MAX_UPLOAD', 10000), ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(api.artist_style_save_from_gallery, [iid, iid]))
        self.assertCountEqual([item['existed'] for item in results], [True, False])
        saved, = api.artist_styles()
        self.assertEqual(saved['prompt_data']['positive'], positive)
        self.assertEqual(saved['text'], positive[:MAX_TEXT].strip())
        encoded = api.artist_style_example(saved['id']).split(',')[1]
        with Image.open(io.BytesIO(base64.b64decode(encoded))) as example:
            self.assertEqual(example.size, (EXAMPLE_SIZE, EXAMPLE_SIZE // 2))
        self.assertEqual(path.read_bytes(), original)

    def test_gallery_roll_candidates_use_archived_styles_and_existing_thumbnails(self):
        api, store = self.api, self.api._store
        positive = 'portrait, 1.2::artist:Rain, red coat, 0.8::style:Ink::::, 1990s (style), pastel (medium)'
        original = store.archive(self.data, '朦胧', dict(DEFAULT, positive=positive))
        api.favorite(original, True)
        scene = store.archive(fixture(color='green')[0], '林间', dict(DEFAULT, positive='woods, morning mist'))
        store.archive(fixture(color='blue')[0], '无提示词', dict(DEFAULT, positive='  \t\n '))
        store.put('image_draft:' + original, dict(DEFAULT, positive='artist:Draft'))
        version = store.gallery_version()
        rows = api.gallery_roll_candidates()
        self.assertEqual([row['id'] for row in rows], [scene, original])
        self.assertEqual(rows[0]['style_text'], '')
        self.assertIs(rows[0]['favorite'], False)
        self.assertEqual(rows[1], {'id': original, 'title': '朦胧', 'positive': positive, 'favorite': True,
                                   'style_text': '1.2::artist:Rain, 0.8::style:Ink::::, 1990s (style), pastel (medium)',
                                   'thumb': api.image_lineage_thumbnails([original])[original]})
        self.assertEqual(api.gallery_roll_candidates(limit=1), rows[:1])
        self.assertEqual(api.gallery_roll_candidates(True), rows[1:])
        self.assertEqual(api.gallery_roll_candidates(True, 'RAIN'), rows[1:])
        self.assertEqual(api.gallery_roll_candidates(False, '林'), rows[:1])
        self.assertEqual(api.gallery_roll_candidates(False, 'id:' + original, 1), rows[1:])
        self.assertEqual(api.gallery_roll_candidates(True, 'woods'), [])
        self.assertEqual(api.gallery_roll_candidates(False, 'Draft'), [])
        self.assertEqual(store.gallery_version(), version)
        for args in [(1,), (False, None), (False, '', 0), (False, '', True), (False, '', 201)]:
            with self.subTest(args=args), self.assertRaises(ValueError):
                api.gallery_roll_candidates(*args)

    def test_read_local_image_style_extracts_png_and_exif_without_archiving(self):
        image = Image.new('RGB', (600, 300), '#455565')
        positive = 'river, {artist:River}, style:Ink'
        comment = json.dumps({'prompt': positive})
        info = PngImagePlugin.PngInfo()
        info.add_text('Comment', comment)
        exif = Image.Exif()
        exif[ExifTags.IFD.Exif] = {37510: b'ASCII\x00\x00\x00' + comment.encode()}
        for fmt in ('PNG', 'JPEG', 'WEBP'):
            with self.subTest(fmt=fmt):
                stream = io.BytesIO()
                image.save(stream, fmt, **({'pnginfo': info} if fmt == 'PNG' else {'exif': exif}))
                encoded = base64.b64encode(stream.getvalue()).decode()
                url = 'data:image/' + fmt.lower() + ';base64,' + encoded
                filename = '风景.' + fmt.lower()
                result = self.api.read_local_image_style(filename, encoded if fmt == 'PNG' else url)
                self.assertEqual(result['image_data'], url)
                self.assertEqual(result['name'], filename)
                self.assertEqual(result['positive'], positive)
                self.assertEqual(result['style_text'], '{artist:River}, style:Ink')
                with Image.open(io.BytesIO(base64.b64decode(result['thumb'].split(',')[1]))) as preview:
                    self.assertEqual(preview.size, (192, 96))
        plain = self.api.read_local_image_style('空.png', base64.b64encode(fixture(False)[0]).decode())
        self.assertEqual((plain['positive'], plain['style_text']), ('', ''))
        self.assertEqual(self.api.images('', False), [])
        self.assertFalse(list((self.root / 'thumbs').iterdir()))

    def test_read_local_image_style_rejects_invalid_or_oversized_data(self):
        buf = io.BytesIO()
        Image.new('RGB', (4, 4)).save(buf, 'BMP')
        for filename, data in [('', 'AAAA'), ('a.png', None), ('a.png', '***'), ('a.png', 'YQ=='),
                               ('伪装.png', base64.b64encode(buf.getvalue()).decode())]:
            with self.subTest(filename=filename), self.assertRaises(ValueError):
                self.api.read_local_image_style(filename, data)
        with patch('app.ROLL_IMAGE_LIMIT', 10):
            for size in (11, 13):
                with self.subTest(size=size), self.assertRaisesRegex(ValueError, '50 MB'):
                    self.api.read_local_image_style('大图.png', base64.b64encode(b'x' * size).decode())

    def test_roll_cover_between_import_and_style_limits_is_saved_at_example_size(self):
        from artist_styles import EXAMPLE_SIZE
        info = PngImagePlugin.PngInfo()
        info.add_text('Comment', json.dumps({'prompt': 'artist:mist, landscape'}))
        info.add_text('Note', 'a' * 10000)
        buf = io.BytesIO()
        Image.new('RGB', (2 * EXAMPLE_SIZE, EXAMPLE_SIZE), 'navy').save(buf, 'PNG', pnginfo=info)
        local = self.api.read_local_image_style('雾.png', base64.b64encode(buf.getvalue()).decode())
        value = {'name': '雾', 'text': local['style_text'], 'category': 'v5_artist'}
        with patch('artist_styles.MAX_UPLOAD', 10000):
            saved = self.api.artist_style_save(value, {'kind': 'bytes', 'data': local['image_data']})
        self.assertTrue(saved['has_example'])
        example = self.api.artist_style_example(saved['id'])
        with Image.open(io.BytesIO(base64.b64decode(example.split(',')[1]))) as image:
            self.assertEqual(image.size, (EXAMPLE_SIZE, EXAMPLE_SIZE // 2))

    def test_gallery_snapshot_reuses_independent_indexes_and_scans_folders_once(self):
        from os import scandir
        store = self.api._store
        self.api.create_folder('分类/空')
        draft = dict(DEFAULT, characters=[{'name': ' Alice '}, {'name': 'Alice'}])
        iid = store.archive(self.data, '测试', draft, '分类')
        # The Windows runner may expose TEMP through a short (8.3) path.
        image_root = (self.root / 'images').resolve()
        visits = []
        def visit(path):
            visits.append(path.relative_to(image_root).as_posix())
            return scandir(path)
        with patch('gallery_folders.scandir', visit), patch.object(Path, 'read_bytes', side_effect=AssertionError('metadata only')), \
                patch.object(store, 'run', wraps=store.run) as sql:
            first = self.api.gallery_snapshot('', False)
            version = first['lineages']['version']
            self.assertCountEqual(visits, ['.', '分类', '分类/空'])
            self.assertEqual(first['emptyFolders'], ['分类/空'])
            self.assertEqual(first['characters'], [{'name': 'Alice', 'count': 1}])
            self.assertFalse({'thumb', 'snapshot', 'metadata', 'image'} & first['images'][0].keys())
            self.assertEqual(first['images'][0]['character_names'], ['Alice'])
            self.assertFalse(any('SELECT *' in call.args[0] or 'snapshot LIKE' in call.args[0] for call in sql.call_args_list))
            visits.clear()
            sql.reset_mock()
            store.put('ordinary_draft', DEFAULT)
            second = self.api.gallery_snapshot('', False, lineage_version=version)
            self.assertEqual(second['version'], first['version'])
            self.assertIsNone(second['lineages'])
            self.assertIsNone(self.api.image_lineages(version))
            self.api.favorite(iid, True)
            saved = self.api.gallery_snapshot('', True, '分类', '@roots', 'Alice', version)
            self.assertGreater(saved['version'], first['version'])
            self.assertEqual(saved['images'][0]['favorite'], 1)
            self.assertIsNone(saved['lineages'])
            self.assertEqual(visits, [])
            visited = '\n'.join(call.args[0] for call in sql.call_args_list)
            for marker in ('json_each(images.snapshot', 'GROUP BY folder', 'SELECT id, title, created', 'ai_request_status:'):
                self.assertNotIn(marker, visited)
        store.put('image_character_sort:' + iid, {'status': 'classified', 'character': 'Bob'})
        changed = self.api.gallery_snapshot('', False, character='Bob', lineage_version=version)
        self.assertEqual(set(changed['images'][0]['character_names']), {'Alice', 'Bob'})
        self.assertIsNone(changed['lineages'])
        (self.root / 'images/外部').mkdir()
        self.assertIn('外部', self.api.gallery_snapshot('', False, force=True)['emptyFolders'])

    def test_gallery_order_and_tail_window_are_independent_of_payload_size(self):
        import sqlite3
        from contextlib import closing
        store = self.api._store
        series = {'run_id': 'n', 'frame': 1, 'total': 3}
        draft = json.dumps(dict(DEFAULT, continuous_generation=series, positive='searchable'))
        with closing(sqlite3.connect(store.db)) as conn, conn:
            conn.executemany('INSERT INTO images VALUES (?,?,?,?,?,0,?)',
                             [(str(i), str(i)+'.png', 'row', draft, '{}', i) for i in range(152)])
        first = self.api.gallery_snapshot('', False)
        ids = [row['id'] for row in first['images']]
        self.assertEqual(ids, list(map(str, range(151, 1, -1))))
        self.assertTrue(first['hasMore'])
        self.assertEqual(first['images'][0]['continuous']['run_id'], 'n')
        with patch.object(Path, 'read_bytes', side_effect=AssertionError('theater must lazy-load pixels')):
            theater = self.api.gallery_snapshot('searchable', False, lineage_version=first['lineages']['version'], full=True)
        self.assertFalse(theater['hasMore'])
        self.assertIsNone(theater['lineages'])
        self.assertEqual([row['id'] for row in theater['images']], ids + ['1', '0'])
        self.assertEqual([r['id'] for r in self.api.reorder_images(ids[::-1], '', False)], ids[::-1])
        self.assertEqual([r['id'] for r in self.api.images('searchable', False)], ids[::-1])
        self.assertEqual(self.api.promote_images(['0', '1']), ['0', '1'])
        store.run("INSERT INTO images VALUES ('new','new.png','new',?,'{}',0,0)", (draft,))
        new = [r['id'] for r in self.api.images('', False)]
        self.assertEqual(new, ['new'] + list(map(str, range(149))))
        self.assertIsNone(self.api.gallery_tail('', False, None, None, None, ids))
        self.api.delete_images(['new', '0', '1'])
        with patch.object(store, 'run', wraps=store.run) as sql:
            tail = self.api.gallery_tail('', False, None, None, None, new[3:])
        self.assertEqual([row['id'] for row in tail['images']], ['149', '150', '151'])
        self.assertFalse(tail['hasMore'])
        requested = [json.loads(call.args[1][0]) for call in sql.call_args_list if ' AS series' in call.args[0]]
        self.assertEqual(requested, [['149', '150', '151']])

    def test_gallery_paging_counts_only_incomplete_windows_and_reads_only_new_cards(self):
        import sqlite3
        from contextlib import closing
        store = self.api._store
        draft = json.dumps(dict(DEFAULT, characters=[{'name': 'Alice'}]))
        with closing(sqlite3.connect(store.db)) as conn, conn:
            conn.executemany('INSERT INTO images VALUES (?,?,?,?,?,?,?)',
                             [(str(i), str(i)+'.png', 'row', draft, '{}', i % 2, i) for i in range(330)])
        expected = list(map(str, range(329, -1, -1)))

        def check(page, ids, more, total=330):
            self.assertEqual([row['id'] for row in page['images']], ids)
            self.assertIs(page['hasMore'], more)
            self.assertEqual(page['total'], total)

        first = self.api.gallery_snapshot('', False)
        check(first, expected[:150], True)
        self.assertEqual(self.api.bootstrap()['gallery_total'], 330)
        with patch.object(store, 'run', wraps=store.run) as sql:
            second = self.api.gallery_more('', False, visible_ids=expected[:150])
            check(second, expected[150:300], True)
            self.assertEqual(second['version'], first['version'])
            requested = [json.loads(c.args[1][0]) for c in sql.call_args_list if ' AS series' in c.args[0]]
            self.assertEqual(requested, [expected[150:300]])
            statements = [c.args[0] for c in sql.call_args_list]
            self.assertEqual(statements.count('SELECT COUNT(*) AS count FROM images'), 1)
            for marker in ('SELECT *', 'json_each(images.snapshot', 'GROUP BY folder'):
                self.assertNotIn(marker, '\n'.join(statements))
            sql.reset_mock()
            check(self.api.gallery_more('', False, visible_ids=expected[:300]), expected[300:], False)
            check(self.api.gallery_more('', False, visible_ids=expected[:150], full=True, limit=None), expected[150:], False)
            check(self.api.gallery_snapshot('', False, full=True, limit=None), expected, False)
            check(self.api.gallery_snapshot('', False, limit=330), expected, False)
            self.assertFalse(any('COUNT(*)' in c.args[0] for c in sql.call_args_list))

        filters = ('row', True, '', '@roots', 'Alice')
        check(self.api.gallery_snapshot(*filters), expected[:300:2], True, 165)
        check(self.api.gallery_more(*filters, expected[:300:2], 10), expected[300:320:2], True, 165)
        store.run("INSERT INTO images VALUES ('new','new.png','new',?,'{}',0,330)", (draft,))
        self.assertIsNone(self.api.gallery_more('', False, visible_ids=expected[:150]))
        expected.insert(0, 'new')
        check(self.api.gallery_snapshot('', False, limit=300), expected[:300], True, 331)
        reordered = expected[:200][::-1]
        self.assertEqual([r['id'] for r in self.api.reorder_images(reordered, '', False)], reordered)
        check(self.api.gallery_snapshot('', False, limit=200), reordered, True, 331)
        self.api.delete_images([reordered.pop(100)])
        check(self.api.gallery_tail('', False, None, None, None, reordered, target=200), expected[200:201], True)

    def test_gallery_paging_validates_window_and_visible_ids(self):
        for limit in (0, -1, 50001, True, 1.5, '150', None):
            with self.subTest(limit=limit):
                with self.assertRaises(ValueError):
                    self.api.gallery_snapshot('', False, limit=limit)
                with self.assertRaises(ValueError):
                    self.api.gallery_more('', False, visible_ids=[], limit=limit)
                with self.assertRaises(ValueError):
                    self.api.gallery_tail('', False, None, None, None, [], target=limit)
        for ids in (None, 'id', [1], ['id', 'id']):
            with self.assertRaises(ValueError):
                self.api.gallery_more('', False, visible_ids=ids)
        with self.assertRaises(ValueError):
            self.api.gallery_tail('', False, None, None, None, ['a', 'b'], target=1)
        for ids in ([], ['a', 'a'], list(map(str, range(50001)))):
            with self.assertRaises(ValueError):
                self.api.reorder_images(ids, '', False)

    def test_gallery_previews_resize_existing_photos_without_modifying_files(self):
        buf = io.BytesIO()
        Image.new('RGB', (960, 1280), '#235759').save(buf, 'PNG')
        store = self.api._store
        iid = store.archive(buf.getvalue(), 'existing')
        paths = store.image_paths(store.run('SELECT id,filename FROM images WHERE id=?', (iid,))[0])
        before = {p: p.read_bytes() for p in paths.values() if p.exists()}
        values = self.api.gallery_previews([iid, iid, 'absent'], 768)
        self.assertIsNone(values['absent'])
        with Image.open(io.BytesIO(base64.b64decode(values[iid].split(',')[1]))) as im:
            self.assertEqual(im.size, (576, 768))
        with patch.object(Path, 'read_bytes', side_effect=AssertionError('cache missed')):
            self.assertEqual(self.api.gallery_previews([iid], 768)[iid], values[iid])
        self.assertEqual(before, {p: p.read_bytes() for p in paths.values() if p.exists()})
        for ids, edge in [([iid]*5, 512), ([iid], 99999), ([None], 512)]:
            with self.assertRaises(ValueError):
                self.api.gallery_previews(ids, edge)

    def test_gallery_titles_and_thumbnails_are_id_limited_and_never_read_png(self):
        store = self.api._store
        iid = store.archive(self.data, 'requested')
        store.archive(fixture(color='#ab3421')[0], 'unrelated')
        reads, read = [], Path.read_bytes
        def record(path):
            reads.append(path)
            return read(path)
        with patch.object(Path, 'read_bytes', record), patch.object(store, 'run', wraps=store.run) as sql:
            self.assertEqual(self.api.image_titles([iid, 'absent']), {iid: 'requested'})
            self.assertFalse(reads)
            values = self.api.image_lineage_thumbnails([iid, iid, 'absent'])
            self.assertEqual(reads, [self.root / 'thumbs' / (iid + '.jpg')])
            self.assertTrue(values[iid].startswith('data:image/jpeg;base64,'))
            self.assertIsNone(values['absent'])
            self.assertEqual(sql.call_count, 2)
            self.assertTrue(all('WHERE id IN' in call.args[0] for call in sql.call_args_list))

    def test_workspace_tabs_read_only_requested_titles_and_track_external_active(self):
        store = self.api._store
        first = store.archive(self.data, '标签一')
        other = store.archive(fixture(color='#001631')[0], '单独激活')
        store.archive(fixture(color='#aabbee')[0], '不属于工作区')
        with patch.object(Path, 'read_bytes', side_effect=AssertionError('tabs never need pixels')), \
                patch.object(store, 'run', wraps=store.run) as sql:
            saved = self.api.save_workspace_tabs({'ids': [first, 'gone'], 'active': other})
            self.assertEqual(saved, {'ids': [first], 'active': other})
            self.assertEqual(self.api.workspace_tabs(), {'images': [{'id': first, 'title': '标签一'}], 'active': other})
            queries = [call.args for call in sql.call_args_list if 'FROM images' in call.args[0]]
            self.assertEqual(len(queries), 2)
            self.assertTrue(all('WHERE id IN' in stmt and 'snapshot' not in stmt for stmt, _ in queries))
            self.assertEqual(json.loads(queries[1][1][0]), [first, other])

    def test_invalid_image_fails(self):
        with self.assertRaises(Exception):self.api._store.archive(b'not an image','x')

    def test_request_separates_characters(self):
        d=draft_from_metadata({'Comment':self.comment},(832,1216))
        p=build_request(d)['parameters']
        self.assertEqual(p['n_samples'],1)
        self.assertEqual(p['v4_negative_prompt']['caption']['char_captions'][1]['char_caption'],'glasses')
        self.assertEqual(p['seed'],42)
        self.assertFalse(p['qualityToggle'])

    def test_deleted_and_renamed_draft_captions_and_generation_use_latest_slots(self):
        from prompt_core import compose_prompt_cores
        from send_filter_settings import DEFAULT_SEND_FILTER
        rules={**DEFAULT_SEND_FILTER,'enabled':True,'minor_protection':False,
               'character_rules':{'2':{'positive':'new identity','negative':'negative 2'},'3':{'positive':'old identity','negative':'negative 3'}}}
        saved=copy.deepcopy(rules)
        for enabled in (False,True):
            for names in (['角色 1','角色 2'],['芙宁娜','狂三']):
                d=copy.deepcopy(DEFAULT); d.update(positive='scene',seed=123,advanced_prompts_enabled=enabled)
                d['characters']=[{'name':name,'positive':f'pose {i}','negative':f'negative {i}',
                    'centers':[{'x':.2+i*.2,'y':.5}], 'core':{'positive':'new identity '+str(i),'negative':'','positive_locked':False,'negative_locked':False}}
                    for name,i in zip(names,[0,2])]
                expected=compose_prompt_cores(d);before=copy.deepcopy(d)
                request=build_request(d,rules)
                for side,key in [('positive','v4_prompt'),('negative','v4_negative_prompt')]:
                    self.assertEqual(request['parameters'][key]['caption']['char_captions'],[{'char_caption':c[side],'centers':c['centers']} for c in expected['characters']])
                output=io.BytesIO()
                data,_=fixture(color=('#334966' if enabled else '#884422') if names[0]=='角色 1' else ('#119944' if enabled else '#553399'))
                with zipfile.ZipFile(output,'w') as z:z.writestr('image.png',data)
                with patch.object(self.api,'_token',return_value='offline'), patch.object(self.api,'account',return_value={'tier':3,'active':True,'anlas':1872,'usage':None}), patch.object(self.api,'_request',return_value=output.getvalue()) as remote:
                    ids=self.api.generate(d,send_filter=rules)['ids']
                self.assertEqual(remote.call_args.args[1],request)
                self.assertEqual(self.api.image(ids[0])['snapshot']['characters'],d['characters'])
                self.assertEqual(d,before); self.assertEqual(rules,saved)

    def test_ai_apply_and_auto_generation_snapshot_retain_new_slot_names(self):
        current=copy.deepcopy(DEFAULT); current.update(positive='scene',advanced_prompts_enabled=False)
        current['characters']=[{'name':f'角色 {i+1}','positive':f'pose {i}','negative':'','centers':[{'x':.5,'y':.5}]} for i in range(3)]
        self.api._store.put('ordinary_draft',current);self.api._store.put('draft',current)
        self.api.save_advanced_prompts(False);self.api.save_ai_auto_generate(True)
        target={'kind':'draft','image_id':None,'draft':copy.deepcopy(current)}
        updated=copy.deepcopy(current);updated['characters']=[copy.deepcopy(current['characters'][i]) for i in (0,2)]
        updated['characters'][1].update(name='狂三',positive='new identity, new pose')
        plan={'draft':updated}
        self.assertTrue(self.api.ai_apply_target(target,plan))
        snapshot=self.api.ai_auto_generation_snapshot(target,plan)
        self.assertEqual(snapshot['draft']['characters'],updated['characters'])
        request=build_request(snapshot['draft'],snapshot['filter'])
        self.assertEqual([c['char_caption'] for c in request['parameters']['v4_prompt']['caption']['char_captions']],['pose 0','new identity, new pose'])
        stale=copy.deepcopy(updated);stale['characters'][1]['positive']='manual edit'
        self.api._store.put('ordinary_draft',stale)
        self.assertIsNone(self.api.ai_auto_generation_snapshot(target,plan))
        self.assertFalse(self.api.ai_apply_target(target,plan))

    def test_zero_seed_and_random_seed(self):
        d=copy.deepcopy(DEFAULT);d['positive']='garden';d['seed']=0
        self.assertEqual(build_request(d)['parameters']['seed'],0)
        d['seed']='';self.assertIn(build_request(d)['parameters']['seed'],range(2**32))

    def test_invalid_size_fails(self):
        d=copy.deepcopy(DEFAULT);d['positive']='garden';d['width']=831
        with self.assertRaisesRegex(ValueError,'尺寸'):build_request(d)

    def test_token_encrypted_roundtrip(self):
        token='test-token-not-a-real-credential'
        # DPAPI needs a Windows user key store, unavailable in some isolated runners.
        try:
            crypt(token.encode())
        except FileNotFoundError as error:
            self.skipTest('Windows DPAPI user key store unavailable: ' + str(error))
        self.api.save_token(token)
        stored=(self.root/'account.bin').read_bytes()
        self.assertNotIn(token.encode(),stored)
        self.assertEqual(crypt(stored,True).decode(),token)
        self.assertTrue(Api(self.root).bootstrap()['connected'])

    def test_generate_archives_snapshot_mock_service(self):
        output=io.BytesIO()
        with zipfile.ZipFile(output,'w') as z:z.writestr('image_0.png',self.data)
        d=copy.deepcopy(DEFAULT);d['positive']='mock request';d['seed']=123
        with patch.object(self.api,'_token',return_value='offline-fixture'), patch.object(self.api,'account',return_value={'tier':3,'active':True,'anlas':1872,'usage':None}), patch.object(self.api,'_request',return_value=output.getvalue()) as remote:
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

    def test_default_storage_is_public_localappdata(self):
        from app import DEFAULT_DATA_DIR
        from public_identity import public_data_dir
        self.assertEqual(DEFAULT_DATA_DIR, public_data_dir())
        with patch.dict(os.environ, LOCALAPPDATA=str(self.root)):
            new, old = self.root / 'NovelAI-Shang Public', self.root / 'NovelAI Desk Public'
            self.assertEqual(public_data_dir(), new)
            old.mkdir()
            self.assertEqual(public_data_dir(), old)
            new.mkdir()
            self.assertEqual(public_data_dir(), new)

    def test_public_tokenizer_checks_download_and_cache_offline(self):
        from prompt_tokens import _tokenizer_bytes
        data = b'fixture'
        asset = dict(url='https://example.org/t5_tokenizer.def', bytes=len(data),
                     sha256=hashlib.sha256(data).hexdigest())
        cache = self.root / 'NovelAI-Shang Public' / 'cache' / 'tokenizers' / 't5_tokenizer.def'
        with (patch.dict(os.environ, LOCALAPPDATA=str(self.root)),
              patch.object(Path, 'read_text', return_value=json.dumps({'assets': [asset]})),
              patch('prompt_tokens.open_response', side_effect=[io.BytesIO(b'invalid'), io.BytesIO(data)]) as fetch):
            with self.assertRaisesRegex(RuntimeError, '下载校验失败'):
                _tokenizer_bytes('t5')
            self.assertFalse(cache.exists())
            self.assertEqual(_tokenizer_bytes('t5'), data)
            self.assertEqual(cache.read_bytes(), data)
            self.assertEqual(_tokenizer_bytes('t5'), data)
            cache.write_bytes(b'invalid')
            with self.assertRaisesRegex(RuntimeError, '缓存校验失败'):
                _tokenizer_bytes('t5')
            self.assertEqual(fetch.call_count, 2)

    def test_subscription_uses_image_api(self):
        response={'tier':3,'active':True,'trainingStepsLeft':{'fixedTrainingStepsLeft':100,'purchasedTrainingSteps':20}}
        with patch.object(self.api,'_request',return_value=json.dumps(response).encode()) as request:
            result=self.api.account()
        request.assert_called_once_with('https://image.novelai.net/user/subscription', token=None)
        self.assertEqual(result['anlas'],120)

    def test_character_folders_are_physical_directories(self):
        draft=copy.deepcopy(DEFAULT)
        draft['characters']=[{'name':'角色甲','positive':'red coat','negative':'hat'}]
        iid=self.api._store.archive(self.data,'甲',draft)
        path=Path(self.api.image(iid)['path'])
        self.assertEqual(path.parent,self.root/'images/角色甲')
        self.assertTrue(path.is_file())
        self.assertFalse(path.with_suffix('.json').exists())
        self.assertEqual(self.api.image(iid)['snapshot'],draft)

    def test_multiple_characters_get_first_character_folder(self):
        draft=copy.deepcopy(DEFAULT)
        draft['characters']=[{'name':name,'positive':'','negative':''} for name in ['甲','乙','甲']]
        iid=self.api._store.archive(self.data,'合照',draft)
        self.assertEqual(self.api.image(iid)['folder'],'甲')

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
        self.assertEqual(state['folders'],[{'name':'','count':0,'empty':False},{'name':'我的角色','count':1,'empty':False}])

    def test_move_preserves_png_and_favorite_without_sidecar(self):
        iid=self.api._store.archive(self.data,'测试')
        self.api.favorite(iid,True)
        before=self.api.image(iid)
        source=Path(before['path'])
        png=source.read_bytes()
        self.assertFalse(source.with_suffix('.json').exists())
        self.api.create_folder('自定义')
        moved=self.api.move_image(iid,'自定义')
        destination=Path(moved['path'])
        self.assertFalse(source.exists())
        self.assertFalse(source.with_suffix('.json').exists())
        self.assertEqual(destination.read_bytes(),png)
        self.assertFalse(destination.with_suffix('.json').exists())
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
        for name in ['../outside','..','a/b/c','a\\b','C:\\outside','a:b','CON','NUL.txt','bad.','x'*65]:
            with self.subTest(name=name),self.assertRaises(ValueError):
                self.api.create_folder(name)
        self.assertEqual(self.api.folders(),[{'name':'','count':0,'empty':False}])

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
        with patch.object(self.api,'_token',return_value='offline-fixture'), patch.object(self.api,'account',return_value={'tier':3,'active':True,'anlas':1872,'usage':None}), patch.object(self.api,'_request',return_value=output.getvalue()):
            iid=self.api.generate(draft)['ids'][0]
        self.assertEqual(self.api.image(iid)['folder'],'生成角色')

    def test_locate_image_at_root_and_in_nested_folder(self):
        self.api.create_folder('角色A/子夹')
        for folder, color in [('', 'red'), ('角色A/子夹', 'blue')]:
            with self.subTest(folder=folder), patch('app.subprocess.Popen') as launch, patch('app.os.startfile') as start:
                iid = self.api._store.archive(fixture(color=color)[0], '试图', folder=folder)
                directory = (self.root / 'images' / folder).resolve()
                path = next(directory.glob('*.png'))
                self.assertEqual(self.api.locate_image(iid), str(path))
                launch.assert_called_once_with(['explorer.exe', '/select,', str(path)])
                path.unlink()
                with self.assertRaisesRegex(FileNotFoundError, '原图不存在'):
                    self.api.locate_image(iid)
                launch.assert_called_once()
                self.assertEqual(self.api.image_folder(iid), folder)
                self.api.open_folder(self.api.image_folder(iid))
                start.assert_called_once_with(directory)

    def test_locate_image_rejects_unknown_and_unsafe_paths(self):
        store = self.api._store
        iid = store.archive(self.data, '试图', folder='')
        path = next((self.root / 'images').glob('*.png'))
        with patch('app.subprocess.Popen') as launch:
            for action in (self.api.locate_image, self.api.image_folder):
                with self.assertRaisesRegex(ValueError, '图片记录不存在'):
                    action('../outside')
                with patch('gallery_folders.is_link', side_effect=lambda p: p == path):
                    with self.assertRaisesRegex(ValueError, '重解析点'):
                        action(iid)
            store.run('UPDATE images SET filename=? WHERE id=?', ('../outside.png', iid))
            for action in (self.api.locate_image, self.api.image_folder):
                with self.assertRaisesRegex(ValueError, '图库内'):
                    action(iid)
            launch.assert_not_called()

    def test_open_folder_missing_gallery_root(self):
        (self.root / 'images').rmdir()
        with patch('app.os.startfile') as start, self.assertRaisesRegex(FileNotFoundError, '图库根目录'):
            self.api.open_folder()
        start.assert_not_called()

    def test_open_folder_uses_selected_directory(self):
        self.api.create_folder('文件夹/子目录')
        for folder in (None, '', '文件夹', '文件夹/子目录'):
            with self.subTest(folder=folder), patch('app.os.startfile') as startfile:
                self.api.open_folder(folder)
                startfile.assert_called_once_with((self.root / 'images' / (folder or '')).resolve())

    def test_open_folder_rejects_invalid_missing_and_reparse_paths(self):
        self.api.create_folder('归档/子目录')
        folder = self.root / 'images/归档/子目录'
        with patch('app.os.startfile') as startfile:
            for invalid in ('../outside', '..', 'a/b/c', '归档/..', r'C:\outside', 'CON', '/absolute'):
                with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                    self.api.open_folder(invalid)
            with patch('gallery_folders.is_link', side_effect=lambda path: path == folder.parent):
                with self.assertRaisesRegex(ValueError, '重解析点'):
                    self.api.open_folder('归档/子目录')
            folder.rmdir()
            with self.assertRaisesRegex(FileNotFoundError, '目录|文件夹'):
                self.api.open_folder('归档/子目录')
            self.assertFalse(folder.exists())
            startfile.assert_not_called()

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

    def test_artist_site_shortcut_keeps_full_ai_reference(self):
        bundle = {'positive': 'artist:star, sky, sky', 'negative': 'noise', 'characters': [
            {'name':'A', 'positive':'blue', 'negative':'red'},
            {'name':'B', 'positive':'', 'negative':''},
            {'name':'C', 'positive':'sun', 'negative':'rain'}]}
        record = self.api.artist_style_save(dict(name='sky', text='artist:star', image='keep',
                                                 source='sky.png', ai_reference=bundle))
        saved = next(item for item in self.api.artist_styles() if item['id'] == record['id'])
        self.assertIsNone(saved['prompt_data'])
        self.assertEqual(saved['text'], 'artist:star')
        self.assertEqual(saved['ai_reference'], bundle)

    def test_quicktag_toolbar_uses_saved_language_and_follows_changes(self):
        import sys
        import threading
        from types import SimpleNamespace
        from quicktag import INJECT_JS, SITE_TITLES

        class Event(list):
            def __iadd__(self, callback):
                self.append(callback)
                return self

        self.api.save_ui_language('en')
        window = Mock(events=SimpleNamespace(loaded=Event(), closed=Event()))
        webview = Mock()
        webview.create_window.return_value = window
        with patch.dict(sys.modules, webview=webview):
            self.api.artist_open_quicktag()
        self.assertEqual(webview.create_window.call_args.args[0], SITE_TITLES['en'])
        window.events.loaded[0]()
        window.evaluate_js.assert_called_once_with(INJECT_JS.replace('/*UI_LANGUAGE*/', '"en"'))
        switched = threading.Event()
        window.evaluate_js.side_effect = lambda script: switched.set()
        self.api.save_ui_language('ja')
        self.assertTrue(switched.wait(2))
        window.set_title.assert_called_once_with(SITE_TITLES['ja'])
        window.evaluate_js.assert_called_with('window.__naiDeskArtist?.("ja")')

    def test_quicktag_bar_native_controls_debounce_and_timeout(self):
        from quicktag import INJECT_JS
        script = INJECT_JS + r"""
(async()=>{
  const $=id=>document.getElementById(id),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const check=(value,name)=>{if(!value)throw Error(name);};
  const bar=$('naiDeskBar'),save=$('naiDeskSave'),fold=$('naiDeskCollapse'),img=$('sample'),reads=[];
  let frame,url='https://assets.quicktagcloud.com/cards/pack/one.webp';
  Object.defineProperty(img,'currentSrc',{get:()=>url});
  window.requestAnimationFrame=cb=>{frame=cb;return 1;};
  const move=(x,y)=>{
    document.dispatchEvent(new MouseEvent('mousemove',{clientX:x,clientY:y}));
    frame();
  };
  const bridge={
    saved_sources:async()=>['codex:pack/two.png'],
    entry_data:async src=>{reads.push(src);return {source_key:'codex:pack/two.png'};},
    import_entry:()=>new Promise(()=>{}),send_entry:async()=>{}
  };
  window.pywebview={api:bridge};
  dispatchEvent(new Event('pywebviewready'));await wait(0);
  move(160,110);
  const box=bar.getBoundingClientRect(),r=img.getBoundingClientRect();
  check(box.left===r.left+8&&Math.abs(box.bottom-r.bottom+8)<1,'bottom left of linked image');
  check(getComputedStyle(bar).pointerEvents==='none'&&getComputedStyle(save).pointerEvents==='auto','button hit targets');
  check(document.elementFromPoint(fold.getBoundingClientRect().right+2,box.top+10)===img,'gap passes through');
  fold.click();check(!save.offsetWidth&&fold.textContent==='✦','collapse');
  fold.click();check(save.offsetWidth&&fold.textContent==='▾','expand');
  for(const [lang,hide,open,notice] of [
    ['en','Collapse toolbar','Expand toolbar','sample download timed out'],
    ['ja','ツールバーを折りたたむ','ツールバーを展開','タイムアウトしました'],
    ['zh-CN','收起工具栏','展开工具栏','例图下载超时']
  ]){
    window.__naiDeskArtist(lang);
    check(fold.title===hide&&bar.getBoundingClientRect().right<=innerWidth,'collapse label and bounds '+lang);
    fold.click();check(fold.title===open,'expand label '+lang);fold.click();
    bridge.send_ai=async()=>({status:'text_only',image_notice:'例图下载超时，完整提示词已保留。'});
    $('naiDeskAI').click();await wait(0);
    check($('naiDeskToast').textContent.includes(notice),'translated timeout '+lang);
  }
  move(35,35);check(!bar.offsetWidth&&document.elementFromPoint(35,35).closest('button')===$('zoom'),'zoom button');
  move(160,110);move(130,35);check(!bar.offsetWidth,'native data-zoom');
  move(160,110);await wait(80);url=url.replace('one','two');move(160,110);
  await wait(200);check(!reads.length,'no early lookup');
  await wait(40);check(reads.length===1&&reads[0]===url&&save.classList.contains('saved'),'latest lookup only');
  img.style.height='150vh';dispatchEvent(new Event('resize'));
  check(Math.abs(bar.getBoundingClientRect().bottom-innerHeight+8)<1,'clamped to viewport');
  save.click();check(save.textContent.includes('保存中'),'pending indicator');
  await wait(30010);
  check(!save.classList.contains('busy')&&$('naiDeskToast').textContent.includes('超时'),'timeout releases save');
  bridge.import_entry=async()=>{throw Error('离线异常');};save.click();await wait(0);
  check(!save.classList.contains('busy')&&$('naiDeskToast').textContent.includes('离线异常'),'error releases save');
})().then(()=>document.body.textContent='passed',error=>document.body.textContent=error.stack);
"""
        syntax = subprocess.run(['node', '--check', '-'], input=script, capture_output=True, encoding='utf-8')
        self.assertEqual(syntax.returncode, 0, syntax.stderr)
        page = self.root / 'site.html'
        page.write_text("""<!doctype html><meta charset=utf-8><body>
<a href="#sample"><img id="sample" style="position:fixed;left:20px;top:20px;width:600px;height:350px"></a>
<button id="zoom" style="position:fixed;left:25px;top:25px;width:64px;height:28px">放大</button>
<div data-zoom style="position:fixed;left:120px;top:25px;width:30px;height:28px"></div>
<script>""" + script + '</script>', encoding='utf-8')
        browser = Path(os.environ['PROGRAMFILES'])/'Google/Chrome/Application/chrome.exe'
        run = subprocess.run([str(browser), '--headless=new', '--disable-gpu', '--in-process-gpu',
                              '--no-sandbox', '--disable-background-networking', '--disable-component-update',
                              '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-extensions',
                              '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND',
                              '--user-data-dir='+str(self.root/'chrome'), '--window-size=1080,720',
                              '--virtual-time-budget=32000', '--dump-dom', page.as_uri()],
                             capture_output=True, encoding='utf-8', timeout=120)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertIn('<body>passed</body>', run.stdout)

    def test_quicktag_download_timeout_preserves_prompts(self):
        from quicktag import ASSET_BASE, MAX_IMAGE, QuickTagCatalog
        site = self.api._quicktag = QuickTagCatalog(self.root)
        example = dict(tags='artist:c', negative='fog', characterPrompts=[dict(prompt='red')]), dict(path='one.png'), 'pack'
        url = ASSET_BASE + '/images/pack/one.png'
        with patch.object(site, '_find', return_value=example), patch('quicktag._get', return_value=self.data) as get:
            site.fetch_image(url)
            get.assert_called_once_with(url, MAX_IMAGE, timeout=15)
            site.fetch_image(url, timeout=4)
            get.assert_called_with(url, MAX_IMAGE, timeout=4)
            wrapped = RuntimeError('连接超时')
            wrapped.__cause__ = TimeoutError()
            for error in (TimeoutError(), OSError(), wrapped):
                get.side_effect = error
                result = self.api._quicktag_save(url)
                self.assertEqual(result['text'], '例图下载超时，完整提示词已保存。')
            get.side_effect = RuntimeError('无效重定向')
            with self.assertRaisesRegex(RuntimeError, '无效重定向'):
                self.api._quicktag_image(url)
        saved, = self.api.artist_styles()
        self.assertFalse(saved['has_example'])
        prompt = saved['prompt_data']
        self.assertEqual((prompt['positive'], prompt['negative'], prompt['characters'][0]['positive']),
                         ('artist:c', 'fog', 'red'))

    def test_quicktag_background_refresh_and_legacy_scan(self):
        import threading
        from quicktag import QuickTagCatalog
        site = self.api._quicktag = QuickTagCatalog(self.root)
        artists = self.api._artist_styles()
        example = dict(tags='artist:c'), dict(path='one.png'), 'pack'
        workers, started, release = [], threading.Event(), threading.Event()

        def refresh(script):
            workers.append(threading.current_thread())
            started.set()
            release.wait(3)

        window = self.api._window = Mock()
        window.evaluate_js.side_effect = refresh
        with (patch.object(site, '_find', return_value=example) as find,
              patch.object(site, 'fetch_image', return_value=self.data),
              patch.object(artists, 'sync_site_prompts', wraps=artists.sync_site_prompts) as sync):
            try:
                first = self.api._quicktag_save('offline')
                self.assertTrue(started.wait(2))
                worker, = workers
                self.assertIsNot(worker, threading.current_thread())
                self.assertTrue(worker.daemon and worker.is_alive())
                window.evaluate_js.assert_called_once_with("typeof loadArtistStyles==='function'&&loadArtistStyles()")
            finally:
                release.set()
            worker.join(2)
            self.api._window = None
            artists.save(dict(text='artist:a', source='one.png'))
            self.assertEqual(self.api._quicktag_save('offline')['id'], first['id'])
            sync.assert_not_called()
            legacy = artists.save(dict(text='artist:c', source='old.png',
                                       prompt_data=dict(positive='artist:c', negative='', characters=[])))
            find.return_value = example[0], dict(path='old.png'), example[2]
            with patch.object(site, '_prompt_examples', return_value=[find.return_value]):
                self.assertEqual(self.api._quicktag_save('offline')['id'], legacy['id'])
            sync.assert_called_once_with(site, legacy_source='old.png')

    def test_quicktag_same_filename_isolated_by_asset_and_kind(self):
        from quicktag import QuickTagCatalog, ASSET_BASE, artist_tags
        catalog = self.api._quicktag = QuickTagCatalog(self.root)
        self.api._window = Mock()
        images = [{'path': 'same.png', 'original': 'large.png', 'rawTag': '1.2::artist:c, petals::, petals',
                   'negative': 'noise', 'characterPrompts': [
                       dict(label='甲', prompt='cat', negative='red'),
                       dict(label='留空', prompt='', negative=''),
                       dict(label='乙', prompt='2::blue, blue::', negative='grey')]}]
        entries = [dict(id=pack, title=pack, assetCodexId=pack, images=images) for pack in ('pack_a', 'pack_b')]
        release = dict(release='v-test', aliases={pack:'merged' for pack in ('pack_a', 'pack_b', 'merged')},
                       root='https://offline.invalid/v-test', catalogs=[{'id':'merged'}])
        a = ASSET_BASE + '/images/pack_a/same.png'
        b = ASSET_BASE + '/cards/pack_b/same.webp'
        original = ASSET_BASE + '/originals/pack_a/large.png'
        store = self.api._artist_styles()
        with (patch.object(catalog, '_release', return_value=release),
              patch('quicktag._get', return_value=json.dumps(dict(entries=entries)).encode()),
              patch.object(catalog, '_external_index', return_value={}),
              patch.object(catalog, '_community_index', return_value={}),
              patch.object(catalog, 'fetch_image', return_value=self.data) as fetch):
            self.assertEqual(catalog.entry(a+'?v=1')['source_key'], catalog.entry(original)['source_key'])
            self.assertEqual(artist_tags('1.2::artist:c, petals::, {artist:d, sky}'), '1.2::artist:c::, {artist:d}')
            legacy = store.save(dict(name='旧手动名', text='artist:c', source='same.png'))
            self.assertEqual(store.sync_site_prompts(catalog)['ambiguous'], 1)
            self.assertEqual(store.sources(), [])
            tag = self.api.artist_save_quicktag(a, True)
            self.assertEqual(store.sources(), [])
            self.assertEqual(store.find_source(tag['source_key'], full=False)['text'], '1.2::artist:c::')
            first = self.api._quicktag_save(a)
            second = self.api._quicktag_save(b)
            self.assertEqual(store.sync_site_prompts(catalog)['checked'], 0)
            self.assertNotEqual(first['source_key'], second['source_key'])
            self.assertEqual(len({tag['id'], first['id'], second['id'], legacy['id']}), 4)
            self.assertCountEqual(store.sources(), [first['source_key'], second['source_key']])
            data = store.find_source(first['source_key'])['prompt_data']
            self.assertEqual(data['negative'], 'noise')
            self.assertEqual([c['name'] for c in data['characters']], ['甲', '留空', '乙'])
            self.assertEqual(data['characters'][2]['negative'], 'grey')
            self.assertEqual(data['characters'][2]['positive'], '2::blue, blue::')
            data['negative'] = 'local edit'
            store.save(dict(id=first['id'], text=data['positive'], name='本地名', prompt_data=data, category='v5_scene'))
            prior = store.list()
            again = self.api._quicktag_save(original)
            self.assertEqual((again['status'], again['id'], again['category_id']), ('exists', first['id'], 'v5_scene'))
            self.assertEqual([c['id'] for c in store.list()], [c['id'] for c in prior])
            matched = store.find_source(first['source_key'])
            self.assertEqual((matched['name'], matched['prompt_data']), ('本地名', data))
            self.assertEqual(self.api._quicktag_save(a, True)['id'], tag['id'])
            self.assertEqual(fetch.call_count, 3)
            self.assertFalse(self.api._window.show.called)
            self.assertEqual(store.sync_site_prompts(catalog, True)['ambiguous'], 1)
            self.assertEqual(store.list()[-1]['site_match'], 'ambiguous')
            data['negative'] = ''
            data['characters'].pop()
            store.save(dict(id=first['id'], text=data['positive'], name='本地名', prompt_data=data))
            store.sync_site_prompts(catalog, True)
            matched = store.find_source(first['source_key'])
            self.assertEqual((matched['site_match'], matched['site_prompt'], matched['prompt_data']),
                             ('conflict', None, data))
            self.assertEqual(self.api._quicktag_save(a)['name'], 'pack_a')
            self.assertEqual(store.find_source(first['source_key'])['name'], '本地名')

    def test_quicktag_community_external_and_per_image_precedence(self):
        from quicktag import QuickTagCatalog, EXTERNAL_BASE
        catalog = QuickTagCatalog(self.root)
        preview = 'https://novelai-strings.quicktagcloud.com/community/img/album/one.preview-q80.webp'
        original = 'https://novelai.quicktagcloud.com/r2/community/protected-img/album/one.orig.png'
        external = EXTERNAL_BASE + '/images/one.png'
        source = dict(title='社区', prompt='cover', negative='fallback', category=['group'], rating='restricted',
                      characterPrompts=[dict(label='old', prompt='fallback')],
                      images=[dict(file=preview, original=original, prompt='artist:one', negative='', characterPrompts=[])])
        with patch('quicktag._get', side_effect=[json.dumps(dict(entries=[source])).encode(),
                                                  json.dumps(dict(entries=[dict(image='images/one.png', tags='sky')])).encode()]):
            a, b, ext = catalog.entry(preview+'?v=1'), catalog.entry(original), catalog.entry(external)
            alias = catalog.entry('https://novelai.quicktagcloud.com/r2/community/img/album/one.webp')
        self.assertEqual(a['source_key'], b['source_key'])
        self.assertEqual(a['source_key'], alias['source_key'])
        self.assertEqual((a['positive'], a['negative'], a['characters']), ('artist:one', '', []))
        self.assertTrue(a['source_restricted'])
        self.assertEqual(a['source_key'], 'community:album/one')
        self.assertTrue(ext['source_key'].startswith('external:'))
        self.assertNotEqual(ext['source_key'], a['source_key'])
        override = catalog._entry_data(source, dict(path=preview, rawTag=None, negative=None,
                                                    characterPrompts=None), 'community', preview)
        self.assertEqual((override['positive'], override['negative'], override['characters']), ('', '', []))
        inherited = catalog._entry_data(source, dict(path=preview), 'community', preview)
        self.assertEqual((inherited['positive'], inherited['negative'], inherited['characters'][0]['name']),
                         ('cover', 'fallback', 'old'))
        with patch.object(catalog, '_release', return_value=dict(root='offline',catalogs=[])):
            result = catalog.match_saved_prompts([dict(id='ext', source_key=ext['source_key']),
                                                  dict(id='community', source=original)])
        self.assertEqual(result['ext'][1]['positive'], 'sky')
        self.assertEqual(result['community'][1]['positive'], 'artist:one')

    def test_quicktag_unique_legacy_and_invalidated_supplements(self):
        from quicktag import QuickTagCatalog
        from artist_styles import SITE_KEY, KEY
        store = self.api._artist_styles()
        catalog = self.api._quicktag = QuickTagCatalog(self.root)
        old = store.save(dict(name='旧收藏', source='one.png', text='1.2::artist:c::', category='v5_scene',
                              image='replace'), self.data)
        plain = store.save(dict(name='纯文本', text='1.2::artist:c::'))
        entry = dict(tags='1.2::artist:c, petals::', negative='blue', assetCodexId='pack')
        example = entry, dict(path='one.png'), 'artist_nai5_personal'
        raw = self.api._store.get(KEY, [])
        with patch.object(catalog, '_prompt_examples', return_value=[example]):
            self.assertEqual(store.sync_site_prompts(catalog)['added'], 2)
        self.assertEqual(store.list()[0]['site_match'], 'artist')
        linked = store.find_source('codex:pack/one.png', full=False)
        self.assertEqual(linked['id'], old['id'])
        self.assertEqual(linked['site_prompt']['negative'], 'blue')
        for ambiguous in (True, False):
            cases = [example, (dict(entry, assetCodexId='another', negative='grey'), example[1], example[2])] if ambiguous else []
            with patch.object(catalog, '_prompt_examples', return_value=cases):
                counts = store.sync_site_prompts(catalog, True)
                self.assertEqual(counts['ambiguous' if ambiguous else 'missing'], 2)
                self.assertEqual(store.sync_site_prompts(catalog)['checked'], 0)
            records = self.api._store.get(SITE_KEY, {})
            self.assertEqual(records[old['id']]['source_key'],'codex:pack/one.png')
            self.assertEqual(records[old['id']]['previous_match'],'source')
            for row in store.list():
                self.assertIsNone(row['site_prompt'])
                self.assertIsNone(row['source_key'])
                self.assertFalse(records[row['id']]['valid'])
                self.assertEqual(records[row['id']]['prompt']['negative'], 'blue')
            self.assertIsNone(store.find_source('codex:pack/one.png', full=False))
            refs = store.study_references([old['id'], plain['id']], False)
            self.assertEqual([r['prompt']['negative'] for r in refs], ['', ''])
        self.assertEqual(self.api._store.get(KEY, []), raw)
        self.assertTrue(store.list()[-1]['has_example'])

    def test_quicktag_edit_keep_detach_and_restricted_identity(self):
        from quicktag import QuickTagCatalog
        from artist_styles import KEY
        site = self.api._quicktag = QuickTagCatalog(self.root)
        store = self.api._artist_styles()
        entry = dict(title='画师', tags='artist:c, sky', negative='blue', assetCodexId='suozhang_nai5_r18')
        example = entry, dict(path='one.png'), 'suozhang_nai5_r18'
        with patch.object(site, '_find', return_value=example), patch.object(site, 'fetch_image', return_value=self.data):
            saved = self.api._quicktag_save('offline', True)
        edit = dict(id=saved['id'], text='artist:new', name='手动', category='v5_artist')
        before = self.api._store.get(KEY, [])
        with self.assertRaisesRegex(ValueError, '保留原参考'):
            store.save(edit)
        self.assertEqual(before, self.api._store.get(KEY, []))
        for changes in [dict(source_key='codex:other/one.png'), dict(source='two.png'), dict(image='remove')]:
            with self.assertRaisesRegex(ValueError, '保留原参考'):
                store.save(dict(id=saved['id'], text='artist:c', **changes))
        self.assertEqual(before, self.api._store.get(KEY, []))
        kept = store.save(dict(edit, reference_action='keep'))
        self.assertEqual(kept['ai_reference']['negative'], 'blue')
        self.assertTrue(kept['source_restricted'])
        self.assertEqual(kept['category'], 'v5_artist')
        with self.assertRaisesRegex(ValueError, '受限分类'):
            store.study_references([saved['id']], False)
        self.assertEqual(store.research_candidates(['new'], include_restricted=False), [])
        detached = store.save(dict(edit, text='artist:other', reference_action='detach'))
        self.assertNotIn('ai_reference', detached)
        self.assertIsNone(detached['source_key'])
        self.assertEqual(store.sync_site_prompts(site, True)['checked'], 0)
        self.assertEqual(store.study_references([saved['id']], True)[0]['prompt']['positive'], 'artist:other')
        self.assertTrue(detached['has_example'])

    def test_quicktag_ai_copy_metadata_size_limit_and_receipts(self):
        from quicktag import QuickTagCatalog, ai_example_copy
        from ai_attachments import MAX_BYTES
        from urllib.error import HTTPError
        output = io.BytesIO()
        meta = PngImagePlugin.PngInfo()
        meta.add_text('Description', 'private metadata')
        Image.new('RGB', (3000, 2400), 'navy').save(output, 'PNG', pnginfo=meta, compress_level=0)
        large = output.getvalue()
        self.assertGreater(len(large), MAX_BYTES)
        site = self.api._quicktag = QuickTagCatalog(self.root)
        example = dict(title='法典', tags='artist:one', negative='fog'), dict(path='one.png'), 'pack'
        window = self.api._window = Mock()
        scope = json.dumps(['image:local', 'relay', 'chat'])
        with patch.object(site, '_find', return_value=example), patch.object(site, 'fetch_image', return_value=large) as fetch:
            window.evaluate_js.side_effect = [None]
            self.assertEqual(self.api._quicktag_send('offline', True)['status'], 'switched')
            fetch.assert_not_called()
            window.evaluate_js.side_effect = [scope, True]
            receipt = self.api._quicktag_send('offline', True)
            self.assertEqual(receipt['status'], 'with_image')
            self.assertNotIn(scope, json.dumps(receipt))
            attached, = self.api._attachments.pending.values()
            self.assertLess(attached['size'], MAX_BYTES)
            self.assertEqual(attached['workspace_id'], 'image:local')
            with Image.open(io.BytesIO(base64.b64decode(attached['data']))) as preview:
                self.assertEqual(preview.format, 'JPEG')
                self.assertLessEqual(max(preview.size), 2048)
                self.assertNotIn('Description', preview.info)
                self.assertFalse(preview.getexif())
            self.assertNotIn(attached['data'], window.evaluate_js.call_args.args[0])
            self.api.ai_remove_attachment(attached['id'], *json.loads(scope))
            window.evaluate_js.side_effect = [scope, False]
            fetch.return_value = self.data
            self.assertEqual(self.api._quicktag_send('offline', True)['status'], 'switched')
            self.assertEqual(self.api._attachments.pending, {})
            for failed in [b'not an image', HTTPError('offline', 404, 'gone', {}, None)]:
                window.evaluate_js.side_effect = [scope, True]
                fetch.side_effect = [failed]
                receipt = self.api._quicktag_send('offline', True)
                self.assertEqual(receipt['status'], 'text_only')
                self.assertTrue(receipt['image_notice'])
                self.assertIn('artist:one', window.evaluate_js.call_args.args[0])
                self.assertNotIn('private metadata', window.evaluate_js.call_args.args[0])
                self.assertEqual(self.api._attachments.pending, {})
            window.evaluate_js.side_effect = [scope, True]
            fetch.side_effect = [self.data]
            with patch.object(self.api._attachments, 'add', side_effect=ValueError('附件已满')):
                self.assertEqual(self.api._quicktag_send('offline', True)['status'], 'text_only')
        with patch('PIL.Image.open') as opened:
            img = opened.return_value.__enter__.return_value
            img.width, img.height = 8000, 5001
            with self.assertRaisesRegex(ValueError, '4000 万像素'):
                ai_example_copy(b'large')
            img.thumbnail.assert_not_called()

    def test_quicktag_v5_all_22_roles_and_paired_images_in_request_order(self):
        from ai_attachments import content_blocks
        from quicktag import QuickTagCatalog
        from continuous_generation import frame_context
        from send_filter_settings import DEFAULT_SEND_FILTER
        catalog = self.api._quicktag = QuickTagCatalog(self.root)
        roles = [dict(name=f'姓名{i}', positive=f'pose {i}', negative=f'avoid {i}') for i in range(1,23)]
        roles[9] = dict(name='留空', positive='', negative='')
        entry = dict(title='全员', tags='1.2::artist:c, sky::', negative='fog', characterPrompts=roles)
        self.api._window = Mock()
        with (patch.object(catalog, '_find', return_value=(entry, dict(path='cast.png'), 'pack')),
              patch.object(catalog, 'fetch_image', return_value=self.data)):
            receipt = self.api._quicktag_save('offline')
        saved = self.api._artist_styles().find_source(receipt['source_key'])
        self.assertEqual(saved['prompt_data'], dict(positive=entry['tags'], negative='fog', characters=roles))
        self.assertTrue(saved['has_example'])
        owner = ('draft', 'chatgpt', self.api.ai_conversations('chatgpt', 'draft')['active'])
        pics = [self.api._attachments.add(name, fixture(False)[0], *owner)['id'] for name in ('a.png','b.png')]
        refs = [dict(saved['prompt_data'], purpose='style', image_id=aid, targets=[None]*22,
                     selection=dict(artist=True, positive=True, negative=True,
                                    characters=[dict(positive=True,negative=True)]*22),
                     adopt=dict(positive=[],negative=[])) for aid in pics]
        current = dict(DEFAULT, model='nai-diffusion-5-full', positive='painting', characters=[])
        context = dict(frame_context(current, True),story=None)
        def submit(cards):
            return self.api.ai_ask('chatgpt','换此画风','offline',context,{},pics[::-1],'pair',
                                    budget_draft=current,send_filter=DEFAULT_SEND_FILTER,
                                    workspace_id='draft',conversation_id=owner[2],references=cards)
        with (patch.object(self.api,'ai_prompt_budget',return_value={}),
              patch.object(self.api._ai,'image_input_support',return_value=True),
              patch.object(self.api._ai,'ask',return_value={}) as send):
            for bad in [[refs[0],refs[0]], [dict(refs[0],image_id='missing')]]:
                with self.assertRaisesRegex(ValueError, '例图缺失或重复'):
                    submit(bad)
                send.assert_not_called()
                self.assertCountEqual(self.api._attachments.pending,pics)
            submit(refs)
            items = send.call_args.args[5]
            self.assertEqual([item['kind'] for item in items],['reference','image']*2)
            self.assertEqual([item['id'] for item in items if item['kind']=='image'],pics)
            blocks = content_blocks('换此画风',items,'responses')
            for index in (1,3):
                self.assertIn('紧随本卡',blocks[index]['text'])
                self.assertNotIn(pics[(index-1)//2],blocks[index]['text'])
                self.assertEqual(json.loads(blocks[index]['text'].split('\n',1)[1])['characters'][-1]['id'],22)
                self.assertEqual(blocks[index+1]['type'],'input_image')
        self.assertEqual(self.api._attachments.pending,{})

    def test_quicktag_save_retries_missing_example_but_preserves_explicit_removal(self):
        from quicktag import QuickTagCatalog
        from urllib.error import HTTPError
        site = self.api._quicktag = QuickTagCatalog(self.root)
        self.api._window = Mock()
        store = self.api._artist_styles()
        example = dict(tags='artist:c', negative='noise'), dict(path='one.png'), 'pack'
        missing = HTTPError('offline', 410, 'gone', {}, None)
        with (patch.object(site, '_find', return_value=example),
              patch.object(site, 'fetch_image', side_effect=[missing, self.data]) as fetch):
            first = self.api._quicktag_save('offline')
            self.assertIn('410', first['text'])
            original = store.find_source(first['source_key'])
            self.assertFalse(original['has_example'])
            self.assertEqual(original['prompt_data']['negative'],'noise')
            added = self.api._quicktag_save('offline')
            self.assertEqual((added['status'],added['id']),('updated',first['id']))
            self.assertTrue(store.has_example(first['id']))
            store.save(dict(id=first['id'],name='无图',text='artist:c',image='remove',prompt_data=original['prompt_data']))
            self.assertEqual(self.api._quicktag_save('offline')['status'],'exists')
            self.assertFalse(store.has_example(first['id']))
            self.assertEqual(fetch.call_count,2)
        with patch.object(site, '_find', side_effect=HTTPError('offline',404,'catalog missing',{},None)):
            with self.assertRaises(HTTPError):
                self.api._quicktag_save('offline')
        self.assertEqual(len(store.list()),1)

    def test_artist_style_drag_import_to_gallery(self):
        encoded='data:image/png;base64,'+base64.b64encode(self.data).decode()
        full=self.api.artist_style_save({
            'id':'','name':'星夜画风','text':'artist:demo, night sky','image':'keep',
            'prompt_data':{'positive':'artist:demo, night sky','negative':'lowres',
                           'characters':[{'name':'Alice','positive':'silver hair','negative':'hat'}]}
        },{'kind':'bytes','data':encoded})
        imported=self.api.artist_style_import_to_gallery(full['id'])
        self.assertFalse(imported['existed'])
        record=self.api.image(imported['id'])
        self.assertEqual(record['title'],'星夜画风')
        self.assertEqual(record['snapshot']['positive'],'artist:demo, night sky')
        self.assertEqual(record['snapshot']['negative'],'lowres')
        self.assertEqual(record['snapshot']['characters'][0]['name'],'Alice')
        self.assertEqual(record['snapshot']['characters'][0]['positive'],'silver hair')

        self.api.create_folder('画风收藏')
        again=self.api.artist_style_import_to_gallery(full['id'],'画风收藏')
        self.assertTrue(again['existed'])
        self.assertEqual(again['id'],imported['id'])
        self.assertEqual(again['folder'],'画风收藏')

        buf=io.BytesIO();Image.new('RGB',(32,32),(40,80,160)).save(buf,format='PNG')
        plain_encoded='data:image/png;base64,'+base64.b64encode(buf.getvalue()).decode()
        plain=self.api.artist_style_save({'id':'','name':'纯画师串','text':'artist:only_style','image':'keep'},{'kind':'bytes','data':plain_encoded})
        plain_imp=self.api.artist_style_import_to_gallery(plain['id'])
        self.assertEqual(self.api.image(plain_imp['id'])['snapshot']['positive'],'artist:only_style')

        no_img=self.api.artist_style_save({'id':'','name':'无例图','text':'artist:no_img','image':'keep'})
        with self.assertRaisesRegex(ValueError,'没有例图'):
            self.api.artist_style_import_to_gallery(no_img['id'])
        with self.assertRaises(ValueError):
            self.api.artist_style_import_to_gallery(full['id'],'../bad')


class ImageFileExportTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryLibrary()
        self.addCleanup(temp.cleanup)
        self.api = Api(Path(temp.name))
        self.iid = self.api._store.archive(fixture()[0], '海边')
        self.path = self.api._gallery_image_path(self.iid)

    def test_loopback_drag_download(self):
        from app import _start_ui_server
        from urllib.error import HTTPError
        from urllib.parse import quote
        from urllib.request import Request, urlopen
        self.assertEqual(self.api.bootstrap()['drag_export_base'], '')
        server, url = _start_ui_server(b'page', api=self.api)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = self.api.bootstrap()['drag_export_base']
        self.assertTrue(base.startswith(url + 'export-drag/'))
        original = self.path.read_bytes()
        for name in ['example.png', '我的 图.png']:
            with urlopen(f'{base}/{self.iid}/{quote(name)}', timeout=3) as response:
                self.assertEqual(response.status, 200)
                self.assertEqual(response.headers['Content-Type'], 'image/png')
                self.assertEqual(response.headers['Cache-Control'], 'no-store')
                self.assertIn('attachment; filename="', response.headers['Content-Disposition'])
                self.assertIn(quote(name), response.headers['Content-Disposition'])
                self.assertEqual(response.read(), original)
        for route, code in [(f'{url}export-drag/not-token/{self.iid}/x.png', 403),
                            (f'{base}/{"0"*64}/x.png', 404),
                            (f'{base}/%2e%2e/x.png', 404),
                            (f'{base}/{self.iid}/../x.png', 400),
                            (f'{base}/{self.iid}/..%5Cx.png', 400),
                            (f'{base}/{self.iid}/..%2Fx.png', 400),
                            (f'{base}/{self.iid}/x%0d%0a.png', 400),
                            (f'{base}/{self.iid}/NUL.png', 400),
                            (f'{base}/{self.iid}/.hidden.png', 400),
                            (f'{base}/{self.iid}/x.html', 400)]:
            with self.subTest(route=route), self.assertRaises(HTTPError) as raised:
                urlopen(route, timeout=3)
            self.assertEqual(raised.exception.code, code)
            raised.exception.close()
        for method, code in [('HEAD', 404), ('POST', 501)]:
            with self.subTest(method=method), self.assertRaises(HTTPError) as refused:
                urlopen(Request(f'{base}/{self.iid}/x.png', method=method), timeout=3)
            self.assertEqual(refused.exception.code, code)
            refused.exception.close()
        self.assertEqual(self.path.read_bytes(), original)
        self.path.write_bytes(b'not a PNG')
        with self.assertRaises(HTTPError) as refused:
            urlopen(f'{base}/{self.iid}/x.png', timeout=3)
        self.assertEqual(refused.exception.code, 404)
        refused.exception.close()

    def test_clipboard_file_drop(self):
        import ctypes
        block = ctypes.create_string_buffer(2048)
        kernel, user = Mock(), Mock()
        kernel.GlobalAlloc.return_value = 123
        kernel.GlobalLock.return_value = ctypes.addressof(block)
        with patch('app.sys.platform', 'win32'), patch.object(ctypes, 'WinDLL', create=True,
                side_effect=lambda name, **kw: {'kernel32': kernel, 'user32': user}[name]):
            self.assertTrue(self.api.copy_image_file(self.iid))
            user.SetClipboardData.assert_called_once_with(15, 123)
            user.CloseClipboard.assert_called_once()
            kernel.GlobalFree.assert_not_called()
            size = kernel.GlobalAlloc.call_args.args[1]
            offset = int.from_bytes(block[:4], 'little')
            self.assertEqual(int.from_bytes(block[offset-4:offset], 'little'), 1)
            self.assertEqual(block[offset:size].decode('utf-16-le'), str(self.path) + '\0\0')
        with patch('app.sys.platform', 'linux'), self.assertRaisesRegex(OSError, 'Windows'):
            self.api.copy_image_file(self.iid)
        with self.assertRaises(ValueError):
            self.api.copy_image_file('../outside')
        self.path.unlink()
        with self.assertRaisesRegex(FileNotFoundError, '原图不存在'):
            self.api.copy_image_file(self.iid)


if __name__=='__main__':unittest.main(verbosity=2)

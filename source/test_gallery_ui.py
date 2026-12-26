"""Actual app.main injection + compact folder UI, drag/drop and move interactions."""
import html
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from test_storage_support import TemporaryLibrary
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import app
from ai_providers import PRESETS


SOURCE = Path(__file__).resolve().parent


SITE_CHECKS = r"""
(async()=>{
  const $=id=>document.getElementById(id),result={passed:0};
  const ok=(value,reason)=>{if(!value)throw Error(reason);++result.passed;};
  const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
  try{
    const urls=['pack_a','pack_b'].map(pack=>'https://assets.quicktagcloud.com/images/'+pack+'/same.png?v=5');
    const keys=['codex:pack_a/same.png','codex:pack_b/same.png'];
    let read,sendCount=0,imports=0,frame;
    window.requestAnimationFrame=callback=>{frame=callback;return 1;};
    window.pywebview={api:{
      saved_sources:async()=>[keys[0]],
      entry_data:async src=>({source_key:keys[urls.indexOf(src)]}),
      import_entry:async src=>{imports++;return {status:'saved',source_key:keys[urls.indexOf(src)],text:''};},
      send_entry:async()=>{},send_ai:async()=>{sendCount++;return read.promise;}
    }};
    dispatchEvent(new Event('pywebviewready'));await tick();
    const save=$('naiDeskSave'),button=$('naiDeskAI'),toast=$('naiDeskToast');
    for(const [i,url] of urls.entries()){
      const img=document.createElement('img');
      img.width=img.height=160;Object.defineProperty(img,'currentSrc',{value:url});
      document.body.append(img);
      const box=img.getBoundingClientRect();
      document.dispatchEvent(new MouseEvent('mousemove',{clientX:box.left+75,clientY:box.top+110}));
      frame();await tick();
      ok(save.classList.contains('saved')===(i===0),'same basename in another pack must not be marked');
    }
    ok(!sendCount&&!imports,'hover never sends or saves');
    save.click();await tick();
    ok(imports===1&&save.classList.contains('saved'),'save marks the current source');
    for(const [status,label] of [['with_image','已填入文字和例图'],['text_only','已填入文字，例图不可用'],['switched','目标已切换，未填入']]){
      read=Promise.withResolvers();button.click();button.click();
      ok(button.textContent.includes('例图仍在读取')&&toast.textContent==='例图仍在读取','wait for the attachment receipt');
      read.resolve({status});await tick();
      ok(toast.textContent===label&&button.textContent==='完整填入 AI','accurate receipt: '+status);
    }
    ok(sendCount===3,'ignore duplicate transfers while pending');
  }catch(e){result.error=e.stack;}
  const report=document.createElement('pre');report.id='site-result';
  report.textContent=JSON.stringify(result);document.body.append(report);
})();
"""


STABILITY_CHECKS = r"""
(async()=>{
  const report={passed:0,errors:window.__galleryErrors};
  const ok=(condition,name)=>{if(!condition)throw Error(name);report.passed++;};
  const key=(el,name,props={})=>el.dispatchEvent(new KeyboardEvent('keydown',{key:name,bubbles:true,cancelable:true,...props}));
  const pixel='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
  try{
    const messages=[],moves=[],created=[],targets=[],showToast=toast;
    let refreshes=0;
    toast=message=>messages.push(message);
    refreshImages=async()=>{refreshes++;};
    syncAutoCleanedFolders=async()=>[];
    renderFolders=()=>{};
    draft=ensurePromptCores({title:'画稿',positive:'a',negative:'',characters:[]});
    selected={id:'a',title:'原名',image:pixel};
    aiState={profiles:[{id:'naming',name:'独立命名'}]};
    api={
      chatgpt_status:async()=>chatState,ai_chat_mode:async()=>'pure_chat',
      ai_quick_tools:async()=>aiQuickTools,ai_skills:async()=>aiSkills,
      image_organizing_settings:async()=>({scope:'all',repeat:'skip',parallel_count:4,operation:'organize'}),
      character_sort_settings:async()=>({mode:'prompt',auto_generate:true}),
      ai_workspace_state:async()=>({active:'naming',profiles:{naming:{model:'model',options:{}}}}),
      ai_models:async()=>[{name:'model',id:'model'}],ai_model_options:async()=>({selected:{}}),save_ai_workspace:async()=>{},
      ai_image_processing_targets:async(action,ids,skip)=>{targets.push([ids,skip]);return [];},
      create_folder:async name=>{created.push(name);return name;},
      move_images:async(ids,name,number)=>{moves.push([ids,name,number]);return [{id:ids[0],folder:name}];}
    };
    bindV2InputComposition();bind();bindGalleryNavigation();bindArtistStyles();await bindImageNaming();

    const scope=$('imageAIParallelScope'),count=$('imageAIParallelCount'),batch=$('imageAIOrganizeAll');
    api.save_image_organizing_settings=async()=>{};
    scope.value='skip';count.value='3';await scope.onchange();
    api.save_image_organizing_settings=async()=>{throw Error('write failed');};
    scope.value='selected';count.value='7';const write=scope.onchange();
    ok(batch.disabled,'no batch while saving');
    await write;
    ok(scope.value==='skip'&&count.value==='3'&&!batch.disabled,'restore exact skip scope and buttons');
    scope.value='force';await batch.onclick();
    ok(JSON.stringify(targets)==='[[null,true]]','ignore unconfirmed force and skip completed');
    api.save_image_organizing_settings=async()=>{};
    await scope.onchange();
    const running=batch.onclick();scope.value='selected';await scope.onchange();await running;
    ok(targets[1][0]===null&&!targets[1][1]&&batch.disabled,'force snapshot and selected requires selection');
    batchSelection.add('a');syncImageOrganizingBatchUI();await batch.onclick();
    ok(targets[2][0].join()==='a'&&targets[2][1],'only selected');
    const saving=Promise.withResolvers();
    api.save_image_organizing_settings=async pref=>{
      if(pref.parallel_count===5)return saving.promise;
      throw Error('second write failed');
    };
    scope.value='unclassified';count.value='5';const earlier=scope.onchange();
    scope.value='force';count.value='6';const later=scope.onchange();
    saving.resolve();await Promise.all([earlier,later]);
    ok(scope.value==='unclassified'&&count.value==='5'&&!batch.disabled,'rollback uses latest successful write');
    const savingCount=Promise.withResolvers();api.save_image_organizing_settings=()=>savingCount.promise;
    scope.value='skip';count.value='4';const active=scope.onchange();
    count.value='0';await count.onchange();savingCount.resolve();await active;
    ok(scope.value==='skip'&&count.value==='4'&&!batch.disabled,'invalid edit during save never splits settings and display');

    let sends=0;
    renderChatState=showLeftPanel=bindAIIntegrations=()=>{};
    sendChatPrompt=()=>{sends++;};await bindChatGPT();
    ok(isPureChat()&&$('aiChatMode').lastElementChild.getAttribute('aria-pressed')==='true'&&
      $('chatInput').placeholder.includes('直接与 AI 对话'),'saved pure chat restored before first input');
    aiChatMode='prompt';renderAIChatMode();
    for(const props of [{},{repeat:true},{repeat:true},{isComposing:true},{}])key($('chatInput'),'Enter',{ctrlKey:true,...props});
    ok(sends===2,'two presses, not repeats or IME');

    const title=$('imageTitle');title.disabled=false;title.focus();title.value='输入中';
    key(title,'Escape',{isComposing:true});key(title,'Escape',{keyCode:229});
    title.dispatchEvent(new CompositionEvent('compositionstart'));key(title,'Escape');
    ok(title.value==='输入中'&&document.activeElement===title,'IME Escape keeps draft and focus');
    title.dispatchEvent(new CompositionEvent('compositionend'));key(title,'Escape');
    ok(title.value==='原名'&&document.activeElement!==title,'normal Escape restores name');
    openSave('base');$('presetName').value='尚未保存';
    key($('presetName'),'s',{ctrlKey:true});
    ok(saveKind==='base'&&$('presetName').value==='尚未保存','Ctrl+S preserves open preset');
    $('saveDialog').close();key(document.body,'s',{ctrlKey:true});
    ok(saveKind==='full'&&$('saveDialog').open,'Ctrl+S still opens full preset');
    $('saveDialog').close();
    await bindAIQuickTools();$('aiQuickSaveDialog').showModal();$('aiQuickName').value='快捷预设';
    key($('aiQuickName'),'s',{ctrlKey:true});
    ok(!$('saveDialog').open&&$('aiQuickName').value==='快捷预设','Ctrl+S respects AI preset dialog');
    $('aiQuickSaveDialog').close();

    const full='父'.repeat(64)+'/'+'子'.repeat(64),input=$('moveFolderSearch');
    $('newFolderBtn').click();$('folderName').value='父/'+'子'.repeat(65);await $('confirmFolder').onclick();
    ok(!created.length&&$('folderDialog').open,'new folder shares segment limit');
    $('folderDialog').close();
    openMoveDialog(['a','b']);
    ok(input.maxLength===129,'two-level input length');
    for(const bad of ['甲'.repeat(65),'甲/'+'乙'.repeat(65),'甲//乙','甲/乙/丙','甲/乙 ']){
      input.value=bad;input.oninput();key(input,'Enter');$('moveCreateTarget').click();
    }
    input.select();input.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertFromPaste',data:full+'超',cancelable:true}));
    key(input,'Enter');
    ok(input.value===full+'超'&&!created.length&&!moves.length&&$('moveDialog').open,'reject rather than truncate');
    input.value=full;input.oninput();key(input,'Enter');await tick();
    ok(created[0]===full&&JSON.stringify(moves)===JSON.stringify([[['a','b'],full,true]]),'Enter moves full path with safe numbering');

    const anchor=$('galleryQuickFilters'),panel=$('galleryBrowseDialog'),trigger=$('galleryFolderBrowse');
    anchor.style.cssText='position:fixed;left:40px;bottom:70px';
    trigger.click();$('galleryBrowseManage').click();
    const box=panel.getBoundingClientRect();
    ok(box.height>0&&box.bottom<=innerHeight&&Math.abs(box.top-anchor.getBoundingClientRect().bottom)<1,'short viewport, downward only');
    panel.scrollTop=panel.scrollHeight;
    ok(panel.scrollTop>0,'short picker scrolls');
    // Drive the deferred layout pass explicitly under Chrome's virtual clock.
    const requestFrame=window.requestAnimationFrame,frames=[];
    window.requestAnimationFrame=callback=>frames.push(callback);
    anchor.style.bottom='320px';window.dispatchEvent(new Event('resize'));
    window.requestAnimationFrame=requestFrame;
    for(const callback of frames)callback(performance.now());
    ok(panel.getBoundingClientRect().height>box.height&&panel.getBoundingClientRect().bottom<=innerHeight,'resize recomputes available height');
    $('galleryBrowseCharacters').click();key($('galleryBrowseSearch'),'Escape');
    ok(!panel.open&&document.activeElement===trigger,'Escape restores original trigger across tabs');
    trigger.click();title.focus();title.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
    ok(!panel.open&&document.activeElement===title,'outside pointer does not steal focus');

    const before=refreshes,read=[],drop=new DataTransfer(),done=Promise.withResolvers();
    for(const name of ['a.png','broken.png','later.png'])drop.items.add(new File(['x'],name,{type:'image/png'}));
    api.import_bytes=async name=>{read.push(name);if(name==='broken.png')throw Error('invalid PNG');return name;};
    const log=toast;toast=message=>{log(message);if(message.includes('未处理'))done.resolve();};
    document.body.dispatchEvent(new DragEvent('drop',{dataTransfer:drop,bubbles:true,cancelable:true}));
    await done.promise;
    ok(read.join()==='a.png,broken.png'&&refreshes===before+1,'drop stops at first failure and refreshes');
    ok(messages.slice(-3,-1).join()==='正在导入 1/3,正在导入 2/3'&&/已导入 1 张.*broken.png.*invalid PNG.*未处理 1 张/.test(messages.at(-1)),'partial import feedback');
    api.import_images=async()=>{showImageImportProgress(1,2);throw Error('已导入 1 张，文件「bad.png」导入失败：损坏，未处理 0 张');};
    await importImages();
    ok(refreshes===before+2&&messages.at(-2)==='正在导入 1/2'&&messages.at(-1).includes('bad.png'),'picker progress and refresh');

    readArtistFile=file=>file.promise;
    const old=Promise.withResolvers(),next=Promise.withResolvers();
    openArtistDialog();const first=useArtistFile(old);
    ok($('artistSave').disabled&&$('artistStatus').textContent.includes('读取'),'reading example');
    const last=useArtistFile(next);next.resolve(pixel);await last;old.reject(Error('stale'));await first;
    ok(artistEdit.source.data===pixel&&!$('artistSave').disabled&&!$('artistStatus').textContent,'latest file wins');
    const pending=Promise.withResolvers(),removed=useArtistFile(pending);
    $('artistRemoveImage').click();pending.resolve(pixel);await removed;
    ok(artistEdit.remove&&!artistEdit.source&&$('artistEditImage').hidden,'removal cancels read');
    const late=Promise.withResolvers(),closed=useArtistFile(late);
    $('artistDialog').close();openArtistDialog();late.resolve(pixel);await closed;
    ok(!artistEdit.source&&$('artistEditImage').hidden,'no cross-entry write after reopen');
    const replaced=Promise.withResolvers(),reading=useArtistFile(replaced);
    $('artistUseCurrent').click();replaced.resolve(pixel+'#old');await reading;
    ok(artistEdit.source.kind==='gallery'&&artistEdit.source.id==='a','use current invalidates file read');
    const failed=Promise.withResolvers(),bad=useArtistFile(failed);
    failed.reject(Error('read refused'));await bad;
    ok($('artistStatus').textContent.includes('read refused')&&!$('artistSave').disabled,'active read errors remain visible');
    $('artistDialog').close();

    {
      const was=chatConversations,wasProvider=chatConversationProvider,wasWorkspace=chatConversationWorkspace;
      const prevInput=$('chatInput').value,wasPending=chatPendingRestore,prevActive=aiState.active;
      aiState.active='naming';
      chatPendingRestore=null;chatConversationProvider=currentAI();chatConversationWorkspace=currentAIWorkspace();
      chatConversations={active:'site',items:[{id:'site',title:'一',turns:0}]};
      const target=quicktagAIScope(),sheet=$('aiReferenceCards'),savedItems=artistStyles;
      const source={title:'leaf',positive:'1.2::artist:c, petals::, {artist:d, sky}',negative:'close-up',
        characters:[{name:'甲',positive:'shirt',negative:'fog'},{name:'乙',positive:'blue',negative:'noise'}]};
      const oldItem={id:'legacy',name:'蓝',text:'artist:leaf',category:'v5_artist',source:'one.png',ai_reference:source};
      artistStyles=[oldItem];
      let edit=null;
      api.artist_style_save=async value=>{edit=value;return {...oldItem,...value};};
      for(const action of ['keep','detach']){
        artistStyles=[oldItem];openArtistDialog('legacy');
        $('artistText').value='artist:sun';$('artistText').dispatchEvent(new Event('input'));edit=null;
        await saveArtistDialog();
        ok(!edit&&$('artistDialog').open&&!$('artistReferenceChoice').hidden,'modified tags require explicit reference decision');
        $('artistReferenceAction').value=action;await saveArtistDialog();
        ok(edit.reference_action===action&&!$('artistDialog').open,'explicit '+action+' reaches backend');
      }
      ok(splitArtistTags(source.positive).artist==='1.2::artist:c::, {artist:d}'&&
        splitArtistTags(source.positive).rest==='1.2::petals::, {sky}','weighted groups split at leaves, not commas');
      ok(quicktagMergeTags('artist:c','1.2::artist:c, artist:d::')==='artist:c, 1.2::artist:d::','partial import preserves wrappers');
      $('chatInput').value='只换画风  ';
      receiveQuickTagEntry(source);quicktagSetPick(p=>p.id==='c1n');
      await $('qtRefer').onclick();
      const partial=chatReferenceDrafts.get(target)[0];
      ok(partial.prompt.positive===''&&partial.prompt.negative===''&&partial.prompt.characters.length===2&&
         partial.prompt.characters[0].positive===''&&partial.prompt.characters[1].name==='乙'&&
         partial.prompt.characters[1].positive===''&&partial.prompt.characters[1].negative==='noise','partial card keeps role two, name and only chosen negative');
      ok(partial.selection.characters[1].negative&&!partial.selection.characters[0].negative&&
        !partial.selection.characters[1].positive&&$('chatInput').value==='只换画风  ','part masks do not affect the instruction');
      sheet.querySelector('[data-ref-remove]').click();await tick();
      const saved={...oldItem,has_example:true,site_match:'ambiguous',site_prompt:{...source,negative:'stale'}};
      artistStyles=[saved];
      const hold=Promise.withResolvers(),leases=[],owners=[],released=[],rawBridge=api;
      api=galleryCacheAPI(rawBridge);
      api.artist_style_example=()=>hold.promise;
      api.ai_import_attachment_bytes=async(name,data,...scope)=>{
        owners.push(JSON.stringify(scope));return {id:'file',kind:'image',name,preview:pixel};
      };
      api.ai_remove_attachment=async(id,...scope)=>{leases.push(id);released.push(JSON.stringify(scope));};
      const job=referArtistToAI('legacy');
      ok(sheet.textContent.includes('例图仍在读取')&&aiAttachmentPending.has(target)&&!sheet.textContent.includes('stale'),'pending example prevents incomplete send and ignores invalidated site cache');
      const other=chatDraftKey(currentAIWorkspace(),currentAI(),'other');
      stashChatConversationDraft();chatConversations.active='other';restoreChatDraft(currentAIWorkspace(),currentAI(),'other');
      ok(sheet.hidden&&!receiveQuickTagForAI(source,target),'stale transfer rejected before touching new chat');
      hold.resolve(pixel);await job;
      ok(owners[0]===target,'delayed example upload uses original workspace, connection and conversation');
      ok(sheet.hidden&&!aiAttachments.length&&!chatReferenceDrafts.has(other)&&!aiAttachmentPending.has(target),'late read isolated in original conversation');
      chatConversations.active='site';restoreChatDraft(currentAIWorkspace(),currentAI(),'site');
      ok(!sheet.hidden&&sheet.querySelector('img')&&aiAttachments[0].id==='file'&&$('chatInput').value==='只换画风  ','card and example restored together');
      sheet.querySelector('[data-ref-remove]').click();await tick();
      ok(sheet.hidden&&leases.join()==='file'&&!aiAttachments.length,'remove card releases only the associated attachment');
      ok(released[0]===target,'example removal uses the same attachment owner');
      api.artist_style_example=async()=>{throw Error('missing sample');};
      await referArtistToAI('legacy');
      ok(sheet.textContent.includes('例图不可用')&&messages.at(-1).includes('已填入文字，例图不可用')&&!aiAttachments.length,'failed example leaves usable text without a success receipt');
      sheet.querySelector('[data-ref-remove]').click();await tick();
      const delayed=Promise.withResolvers();
      api.artist_style_example=async()=>pixel;
      api.ai_import_attachment_bytes=()=>delayed.promise;
      const cancelled=referArtistToAI('legacy');await tick();
      sheet.querySelector('[data-ref-remove]').click();
      ok(sheet.hidden&&!aiAttachmentPending.has(target),'removing a reading card immediately releases the composer');
      delayed.resolve({id:'late-image',kind:'image',preview:pixel});await cancelled;
      ok(sheet.hidden&&!aiAttachments.length&&leases.at(-1)==='late-image','cancelled image handle is freed without reviving a card');
      ok(released.at(-1)===target,'cancelled example still releases the handle in its original conversation');
      receiveQuickTagForAI({...source,attachment:{id:'image-only',kind:'image',preview:pixel}},target);
      sheet.querySelector('summary').click();await tick();
      [...sheet.querySelectorAll('.reference-tools button')].find(b=>b.textContent==='移除例图').click();await tick();
      const textCard=chatReferenceDrafts.get(target)[0];
      ok(!sheet.hidden&&!sheet.querySelector('img')&&sheet.textContent.includes('petals')&&
         !aiAttachments.length&&leases.at(-1)==='image-only'&&!textCard.attachment,'removing just the example keeps all prompt fields');
      sheet.querySelector('[data-ref-remove]').click();await tick();
      api=rawBridge;artistStyles=savedItems;chatConversations=was;chatConversationProvider=wasProvider;chatConversationWorkspace=wasWorkspace;
      chatPendingRestore=wasPending;aiState.active=prevActive;$('chatInput').value=prevInput;
      chatInputDrafts.delete(target);chatAttachmentDrafts.delete(target);
    }

    const prompt=positive=>({positive,negative:'',characters:[]});
    const versions=[1,2].map(number=>{
      const trials=['a'+number,'b'+number];
      return {number,direct:true,prompt:prompt('v'+number),trials,auto:{id:'run',scale:5,
        reviews:trials.map((image_id,i)=>({image_id,version:number,score:90-i,marks:[],seed:10+i}))}};
    });
    const ctx={image_id:'a',id:'tab',primary:true,tab:document.createElement('button')};
    ctx.tab.innerHTML='<small></small>';
    api.reverse_research_state=async()=>({image_id:'a',example_id:'source',versions,
      results:versions.flatMap(v=>v.trials.map(id=>({id,title:id})))});
    api.reverse_codex_models=async()=>[];
    api.gallery_previews=async ids=>Object.fromEntries(ids.map(id=>[id,pixel+'#'+id]));
    const actual=id=>({model:'test',prompt:prompt('actual-'+id)});
    api.reverse_trial_prompt=async(a,b,id)=>actual(id);
    bindResearchTask({dialog:document.createElement('dialog'),refresh(){},visible:()=>true,otherIds:()=>new Set()},ctx);
    document.body.append(ctx.panel);await ctx.init();
    const pair=i=>ctx.panel.querySelectorAll('.study-pairs button')[i].onclick();
    const result=$('studyResult'),image=$('studyGenerated'),words=$('studyActual');
    const delayed=Promise.withResolvers();
    api.reverse_trial_prompt=async(a,b,id)=>id==='b2'?delayed.promise:actual(id);
    const slow=pair(1);
    ok(result.value==='b2'&&image.hidden&&!image.hasAttribute('src')&&words.hidden,'selection clears previous picture and prompt');
    await pair(0);delayed.resolve(actual('b2'));await slow;
    ok(result.value==='a2'&&image.src.endsWith('#a2')&&words.textContent.includes('actual-a2')&&!words.hidden,'same-seed latest wins');
    const stale=Promise.withResolvers();api.reverse_trial_prompt=async(a,b,id)=>id==='b2'?stale.promise:actual(id);
    const oldPair=pair(1);$('reverseResearchVersions').value='1';await $('reverseResearchVersions').onchange();
    stale.reject(Error('old failure'));await oldPair;
    ok(result.value==='a1'&&image.src.endsWith('#a1')&&words.textContent.includes('actual-a1')&&$('studyNoResult').hidden,'version switch ignores old error');
    api.gallery_previews=async()=>{throw Error('image unavailable');};await pair(1);
    ok(image.hidden&&!image.hasAttribute('src')&&words.hidden&&!$('studyNoResult').hidden&&$('studyNoResult').textContent.includes('image unavailable'),'preview failure is explicit');
    const type=(field,value)=>{field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));};
    api.gallery_previews=api.image_lineage_thumbnails=async ids=>Object.fromEntries(ids.map(id=>[id,pixel]));
    {
      const picker=$('reverseResearchVersions'),editor=()=>ctx.panel.querySelector('.study-editor');
      const field=i=>editor().querySelectorAll('textarea')[i],save=()=>editor().querySelector('.study-save-edit').onclick();
      versions[0].prompt.characters.push({name:'甲',positive:'rain',negative:''});
      await picker.onchange();editor().open=true;editor().ontoggle();
      type(field(0),'first scene');type(field(2),'first role');
      ok(ctx.tab.textContent.includes('未保存')&&editor().parentElement.textContent.includes('当前使用已保存 V1，修改尚未另存'),
         'unsaved prompt marked on task and in editor');
      const gate=Promise.withResolvers();let submitted;
      api.reverse_research_edit=(id,example,parent,bundle,task)=>{
        submitted={number:3,parent,prompt:bundle,trials:[],window_id:task,edited:true};
        return gate.promise;
      };
      const saving=save(),typing=field(0);
      type(typing,'later scene');type(field(2),'later role');
      versions.push(submitted);gate.resolve(submitted);await saving;
      ok(submitted.parent===1&&submitted.window_id==='tab'&&submitted.prompt.positive==='first scene'&&
        submitted.prompt.characters[0].positive==='first role','save uses deep copy of V1 at click');
      ok(field(0)===typing&&typing.value==='later scene'&&/V3.*V1.*尚未保存/.test($('studyStatus').textContent),'keep typing on original version');
      picker.value='3';await picker.onchange();picker.value='1';await picker.onchange();
      ok(field(2).value==='later role'&&editor().querySelector('summary').textContent.includes('未保存'),'edits survive switching versions');
      api.reverse_research_edit=async(id,example,parent,bundle,task)=>{
        const v={number:4,parent,prompt:bundle,trials:[],window_id:task,edited:true};versions.push(v);return v;
      };
      await save();
      ok(picker.value==='4'&&versions[3].parent===1&&versions[3].prompt.positive==='later scene','second save keeps original parent');
      picker.value='1';await picker.onchange();
      ok(!editor().querySelector('summary').textContent.includes('未保存')&&versions[0].prompt.positive==='v1','successful unchanged save clears cache only');
      ok(!ctx.tab.textContent.includes('未保存'),'task clears dirty marker only after unchanged save');
    }
    {
      const one={id:'custom:a',title:'原名',description:'原简介',instruction:'原规则'};
      const two={...one,id:'custom:b',title:'重名'};
      const skills={items:[{id:'builtin',title:'内置',builtin:true},one,two],enabled:[]};
      api.ai_skills=async()=>clone(skills);
      api.save_ai_skills=async enabled=>{skills.enabled=enabled;return clone(skills);};
      aiSkills=await api.ai_skills();$('aiSkillToggle').click();
      const card=id=>$('aiSkillList').querySelector('[data-skill-id="'+id+'"]');
      const edit=id=>card(id).querySelector('.ai-skill-edit-btn').click();
      const control=key=>card(one.id).querySelector('.ai-skill-edit-'+key);
      ok(!card('builtin').querySelector('.ai-skill-edit-btn'),'builtin remains protected');
      edit(one.id);
      type(control('title'),'重名');type(control('desc'),'简介草稿');type(control('instruction'),'规则草稿');
      api.save_ai_skill=async()=>{throw Error('同名技能');};
      await control('save').onclick();
      ok(control('title').value==='重名'&&control('desc').value==='简介草稿'&&control('instruction').value==='规则草稿'&&
        $('aiSkillStatus').textContent.includes('同名'),'failed save retains all fields');
      const toggle=card(two.id).querySelector('input[type=checkbox]');toggle.checked=true;await toggle.onchange();
      ok(aiSkills.enabled.join()===two.id&&control('instruction').value==='规则草稿','enable another skill without losing edits');
      edit(two.id);edit(one.id);
      ok(control('desc').value==='简介草稿','draft belongs to skill ID');
      control('cancel').click();edit(one.id);
      ok(control('title').value==='原名'&&control('instruction').value==='原规则','explicit cancel clears draft');
      const gate=Promise.withResolvers();api.save_ai_skill=()=>gate.promise;
      type(control('title'),'已提交');const pending=control('save').onclick();
      type(control('title'),'继续输入');one.title='已提交';gate.resolve(clone(skills));await pending;
      ok(control('title').value==='继续输入','typing during save stays unsaved');
      api.save_ai_skill=async title=>{one.title=title;return clone(skills);};await control('save').onclick();
      ok(!aiSkillDrafts.has(one.id)&&one.title==='继续输入','successful retry clears matching draft');
      edit(one.id);type(control('title'),'不保留');api.delete_ai_skill=async()=>({items:[two],enabled:[two.id]});
      await deleteAISkill(one.id);ok(!aiSkillDrafts.has(one.id),'confirmed delete clears matching draft');
      $('aiSkillDialog').close();
    }
    {
      bindTheater();
      const capture=toast;
      toast=(message,error)=>{capture(message);showToast(message,error);};
      const rows=['one','two'].map(id=>({id,title:id,character_names:[],folder:'',favorite:false,lineage:{generation:0}}));
      api.gallery_snapshot=async()=>({images:clone(rows),characters:[],folders:[]});
      await openTheater();$('theaterAll').click();
      const grid=$('theaterGrid'),star=()=>grid.querySelector('[data-star=one]'),click=()=>grid.onclick({target:star()});
      api.favorite=async()=>{throw Error('只读');};await click();
      ok(!star().disabled&&star().textContent==='☆'&&/收藏写入失败.*只读/.test($('theaterStatus').textContent),'write failure leaves star usable');
      const gate=Promise.withResolvers();
      api.favorite=()=>gate.promise;api.gallery_snapshot=async()=>{throw Error('读取中断');};
      const waiting=click();ok(star().disabled,'only pending star disabled');
      gate.resolve(true);await waiting;
      ok(!star().disabled&&star().textContent==='★'&&star().title==='取消收藏'&&star().getAttribute('aria-pressed')==='true'&&
        theater.rows[0].favorite&&/收藏已保存.*列表刷新失败.*读取中断/.test($('theaterStatus').textContent),'confirmed star survives refresh failure');
      ok(theater.multiple&&theater.chosen.size===2&&!favoriteWrites.size,'selection and per-image queue preserved');
      const later=Promise.withResolvers();api.favorite=()=>later.promise;
      const old=star(),undo=click();renderTheaterGrid();
      later.resolve(true);await undo;
      ok(!old.isConnected&&!star().disabled&&star().textContent==='☆'&&!theater.rows[0].favorite,'refresh during write patches replacement by ID');
      $('galleryTheaterDialog').close();toast=capture;await tick();
    }
    {
      bindLineageBrowser();
      const catalog=version=>{
        const nodes=['root','leaf'].map((id,i)=>({id,root_id:'root',parent_id:i?'root':null,generation:i,present:true,
          title:id,display_name:id+version,created:i}));
        return {version,nodes,images:nodes,families:[{...nodes[0],count:2}]};
      };
      imageLineages=catalog(1);
      const gate=Promise.withResolvers();api.image_lineages=()=>gate.promise;
      const reading=openLineageBrowser();
      $('lineageBrowserContent').querySelector('[data-lineage-enter=root]').click();
      $('lineageBrowserContent').querySelector('[data-lineage-enter=leaf]').click();
      gate.resolve(catalog(2));await reading;
      const status=$('lineageBrowserStatus');
      ok(!status.textContent&&imageLineages.version===2&&lineageBrowserFocus==='leaf'&&
        $('lineageBrowserContent').textContent.includes('leaf2'),'catalog refresh follows cached branch, not old focus');
      const late=Promise.withResolvers();api.image_lineages=()=>late.promise;
      const older=$('lineageBrowserRefresh').onclick();
      api.image_lineages=async()=>{throw Error('目录离线');};
      await $('lineageBrowserRefresh').onclick();late.resolve(catalog(3));await older;
      ok(status.textContent.includes('目录离线')&&imageLineages.version===2,'manual reload rejects stale catalog');
      const closing=Promise.withResolvers();api.image_lineages=()=>closing.promise;
      const last=refreshLineageBrowserCatalog();$('lineageReturnEditor').click();closing.resolve(catalog(4));await last;
      ok(!lineageBrowserOpen&&imageLineages.version===2&&!status.textContent,'leaving cancels old catalog and loading text');
    }
    {
      bindPromptInspector();advancedPromptsEnabled=true;
      schedulePromptTokens=renderV2ParameterDiff=()=>{};
      renderDraft=renderCharacters;
      api.save_draft=async()=>({saved:true,image_id:null});
      const role=newPromptCharacter('角色 1');
      Object.assign(role,{positive:'from behind, blue eyes',negative:'back view, noise'});
      role.core.negative='back view';
      draft=ensurePromptCores({positive:'facing away, green eyes',negative:'back view, blur',characters:[role]});
      draft.core.negative='back view';draft.core.negative_locked=true;
      const source=draft,clean=()=>{renderPromptInspector();return $('promptInspectorCleanConflictsBtn').onclick();};
      const gate=Promise.withResolvers();api.checkpoint=()=>gate.promise;
      const first=clean();draft=ensurePromptCores({positive:'other',negative:'',characters:[]});
      gate.resolve();await first;
      ok(draft.positive==='other'&&source.negative==='back view, blur','cleanup cannot cross draft identity');
      draft=source;api.checkpoint=async()=>{draft.seed='77';persist(false);};
      await clean();
      ok(draft.seed==='77'&&draft.negative==='back view, blur'&&$('promptInspectorStatus').textContent.includes('已变化'),'edit invalidates conflict cleanup');
      api.checkpoint=async()=>{role.core.negative_locked=true;};
      await clean();
      ok(role.core.negative==='back view'&&draft.negative==='back view, blur','late core lock cancels the whole cleanup');
      role.core.negative_locked=false;
      api.checkpoint=async()=>{draft.prompt_revision=9;};
      await clean();
      ok(draft===source&&draft.prompt_revision===9&&draft.seed==='77'&&draft.positive==='facing away'&&draft.negative==='blur'&&
        draft.characters[0]===role&&role.negative==='noise'&&!role.core.negative&&draft.core.negative==='back view','only conflicting unlocked fields patched');
      const lock=$('lockcharacterCorePositive'),remove=$('removeCharacter');
      await lock.onclick({preventDefault(){}});
      ok(remove.disabled&&remove.title.includes('核心'),'core lock disables remove');
      await lock.onclick({preventDefault(){}});
      ok(!remove.disabled&&!remove.title,'unlock immediately enables remove');
      role.prompt_chunks.positive.push({locked:true,enabled:true,text:'blue',name:'色彩',id:'block'});
      renderCoreFields();ok(remove.disabled&&remove.title.includes('词块'),'chunk protects role after core unlock');
      role.prompt_chunks.positive=[];renderCoreFields();
      ok(!remove.disabled,'chunk unlock refreshes button');
    }
    {
      const saved=[];api.save_send_filter=async value=>saved.push(value);
      draft.characters=Array.from({length:23},(_,i)=>newPromptCharacter('角色 '+(i+1)));
      activeCharacter=21;sendFilter.enabled=true;
      $('characterSendFilterBox').open=true;openSendFilterDialog();
      const positive=$('characterRulePositive'),negative=$('characterRuleNegative'),target=$('characterFilterPresetTarget');
      target.value='positive';target.onchange();
      type(positive,'blue');await flushSendFilterWrites();
      ok(!positive.disabled&&saved[0].character_rules['22'].positive==='blue','slot 22 remains writable');
      $('characterSendFilterList').querySelector('[data-filter-character="22"]').click();
      const chip=$('characterFilterPresets').querySelector('input');
      ok(positive.disabled&&negative.disabled&&positive.placeholder.includes('1–22')&&target.title.includes('1–22')&&
        target.options[2].disabled&&target.options[3].disabled&&chip.disabled,'slot 23 explains both dedicated controls');
      type(positive,'blocked');chip.checked=true;chip.onchange();await flushSendFilterWrites();
      ok(!sendFilter.character_rules['23']&&saved.length===1,'invalid slot events never write');
      target.value='character_positive';target.onchange();chip.click();await flushSendFilterWrites();
      ok(!chip.disabled&&sendFilter.character_positive&&draft.characters.length===23,'global presets still available');
      $('characterSendFilterList').querySelector('[data-filter-character="21"]').click();
      ok(positive.value==='blue'&&!positive.disabled&&!target.options[2].disabled&&!target.title,'back to 22 restores local rule');
      $('sendFilterDialog').close();await tick();
    }
    {
      workflowActive=true;
      for(const button of ['reuseBtn','inspectReuse']){
        workflow={id:'story',active:'A',scenes:['A','B'].map(id=>({id,title:id,status:'draft',image_id:null,images:[]}))};
        const gate=Promise.withResolvers(),args=[];saveEditorDraft=()=>gate.promise;
        api.use_workflow_image=async(...ids)=>{
          args.push(...ids);const result=clone(workflow);
          Object.assign(result.scenes[0],{status:'ready',image_id:ids[2],images:[ids[2]]});return result;
        };
        selected={id:'picture'};const attaching=$(button).onclick();selected=null;workflow.active='B';
        gate.resolve();await attaching;
        ok(args.join()==='story,A,picture'&&workflow.active==='B'&&!workflowScene().image_id&&
          workflow.scenes[0].image_id==='picture','real scene attachment without editor navigation: '+button);
      }
      workflowActive=false;
    }
    await tick();
  }catch(error){report.error=error.stack;}
  const out=document.createElement('pre');out.id='stability-result';out.textContent=JSON.stringify(report);document.body.append(out);
})();
"""


REFERENCE_CHECKS = r"""
(async()=>{
  const report={passed:0,errors:window.__galleryErrors};
  const ok=(value,label)=>{if(!value)throw Error(label);++report.passed;};
  const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
  async function until(ready,label){
    for(let i=0;i<60&&!ready();i++)await tick();
    ok(ready(),label+' · '+$('toast').textContent);
  }
  const visible=node=>node.checkVisibility()&&node.offsetWidth&&node.offsetHeight;
  const ref=id=>({id,name:id.repeat(50)+'.png',enabled:true,strength:1,fidelity:1,prefer_same_outfit:true,type:'character&style'});
  const thumb='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const ids=()=>preciseReferences().map(r=>r.id).join();
  const key=(name,props={})=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:name,bubbles:true,cancelable:true,...props}));
  const transfer=(node,type,dataTransfer)=>node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
  const files=(...names)=>{
    const dt=new DataTransfer();
    for(const name of names)dt.items.add(new File(['data'],name,{type:'image/png'}));
    return dt;
  };
  const paste=()=>document.activeElement.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:files('p.png')}));
  try{
    const panel=$('preciseReferencePanel'),quick=$('preciseReferenceQuickBtn'),zone=$('preciseReferenceDropZone');
    const list=$('preciseReferenceList'),editor=document.querySelector('.editor-scroll'),footer=document.querySelector('.editor-footer');
    const left=$('conciseUseCurrentImageToggle'),source=$('chatUseCurrentImage');
    const first=selector=>list.querySelector(selector);
    const recent=$('preciseReferenceRecent'),loads=[],writes=[],uploads=[];
    let memory=[],costs=0;
    draft=ensurePromptCores({positive:'garden',negative:'',characters:[],model:'nai-diffusion-5-full',precise_references:[]});
    selected={id:'a',title:'湖畔',folder:'',image:thumb};
    api={
      precise_reference_thumbnails:async ids=>Object.fromEntries(ids.map(id=>[id,id==='missing'?null:thumb])),
      precise_reference_preview:async id=>{loads.push(id);return thumb;},
      precise_reference_from_image:async id=>ref(id),
      precise_reference_from_bytes:async(name,data)=>{uploads.push([name,data]);return ref(name.split('.')[0]);},
      append_precise_references:async(target,added)=>{
        writes.push([target,added]);
        const items=new Map(clone(preciseReferences()).map(r=>[r.id,r]));
        for(const r of added){
          if(!items.has(r.id))items.set(r.id,r);
          items.get(r.id).enabled=true;
        }
        return [...items.values()];
      },
      recent_precise_references:async()=>clone(memory),
      update_recent_precise_reference:async r=>{if(memory[0]?.id===r.id)memory[0].strength=r.strength;},
      remove_recent_precise_reference:async id=>{memory=memory.filter(r=>r.id!==id);return memory;},
      artist_styles:async()=>[{id:'art',name:'山',thumb,has_example:true,section_known:true}],
      artist_categories:async()=>[],artist_style_example:async id=>thumb
    };
    flush=async()=>true;persist=()=>{};scheduleCost=()=>{costs++;};
    bind();bindWorkbench();bindGalleryNavigation();bindArtistStyles();bindAIReferenceDrop();
    renderPreciseReferences();await tick();
    const fits=nodes=>{
      for(const node of nodes)ok(visible(node)&&node.scrollWidth<=node.clientWidth+1,
        (node.id||node.className)+' '+node.scrollWidth+'/'+node.clientWidth);
    };
    const checkLayout=()=>{
      fits([quick,quick.parentElement,panel,zone,footer,$('count'),$('generateBtn'),$('costPanel')]);
      ok(!visible(editor)&&footer.getBoundingClientRect().bottom<=innerHeight+1&&
        panel.getBoundingClientRect().bottom<=footer.getBoundingClientRect().top+1,'reference scroll area keeps footer');
    };
    conciseWorkspaceLayout={left:.10,right:.80};
    for(const concise of [false,true]){
      bindConciseMode(concise);
      ok(!visible(panel)&&visible(editor)&&visible(quick)&&quick.textContent==='参考图','quiet default '+concise);
      quick.click();checkLayout();
      $('artistQuickBtn').click();ok(!panel.open&&visible($('artistPanel')),'artist replaces references');
      quick.click();ok($('artistPanel').hidden&&panel.open,'references replace artist');
      $('preciseReferenceBack').click();ok(!panel.open&&visible(editor),'back to draft');
      $('positive').focus();key('r',{altKey:true});ok(!panel.open,'text entry protected');
      quick.focus();key('r',{altKey:true,isComposing:true});ok(!panel.open,'IME protected');
      $('saveDialog').showModal();key('r',{altKey:true});ok(!panel.open,'dialog protected');$('saveDialog').close();
      key('r',{altKey:true});ok(panel.open,'Alt+R');key('Escape');ok(!panel.open,'Esc');
      panel.open=true;await until(()=>quick.ariaExpanded==='true','direct open synced');
      panel.open=false;await until(()=>quick.ariaExpanded==='false','direct close synced');
    }
    ok(visible(left)&&!left.disabled,'concise image choice');
    left.click();ok(source.checked&&left.ariaPressed==='true'&&left.textContent.endsWith('开'),'concise to original');
    source.click();ok(!source.checked&&left.ariaPressed==='false','original to concise');
    selected.missing=true;syncPreciseReferenceSource();ok(left.disabled,'unavailable current image');selected.missing=false;
    syncPreciseReferenceSource();
    const drop=async(node,dt,source=null)=>{
      const n=writes.length;
      ok(!transfer(node,'dragover',dt)&&node.classList.contains('is-dragover'),'highlight copy');
      ok(!transfer(node,'drop',dt)&&!node.classList.contains('is-dragover'),'consume drop');
      if(source)transfer(source,'dragend',dt);
      await until(()=>writes.length===n+1,'one append');await tick();
    };
    const drag=node=>{const dt=new DataTransfer();ok(transfer(node,'dragstart',dt),'drag starts');return dt;};
    await drop(quick,drag($('mainImage')),$('mainImage'));
    ok(ids()==='a'&&panel.open&&quick.title.includes('+5'),'preview to button');
    galleryLoadedView=JSON.stringify(galleryView());
    const card=document.createElement('button'),tile=document.createElement('div');
    tile.className='thumb-item';card.dataset.image='b';tile.append(card);$('gallery').append(tile);
    batchSelecting=true;batchSelection=new Set(['b','c']);
    const multi=drag(card);transfer($('chatPanel'),'dragover',multi);transfer($('chatPanel'),'dragleave',multi);
    ok(!galleryDrag,'assistant temporarily clears gallery markers');
    await drop(zone,multi,card);
    ok(!galleryDrag&&ids()==='a,b,c'&&batchSelection.size===2&&!aiAttachments.length,'ordered batch isolated from assistant and move');
    batchSelecting=false;batchSelection.clear();
    await drop(zone,files('d.png','e.png'));
    ok(ids()==='a,b,c,d,e'&&uploads.length===2&&uploads.every(x=>x[1]==='ZGF0YQ=='),'two files as raw base64');
    ok($('draftTitle').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:files('ignore.png')})),'text field keeps paste');
    quick.focus();ok(!paste(),'paste captured');
    await until(()=>ids()==='a,b,c,d,e,p','image pasted only outside fields');
    $('artistQuickBtn').click();
    const artist=$('artistList').querySelector('.artist-card');
    await drop(quick,drag(artist),artist);
    ok(uploads.at(-1)[0]==='山.gif'&&uploads.at(-1)[1]===thumb.split(',')[1]&&!artistGalleryDrag&&$('artistPanel').hidden,'named artist drop');
    checkLayout();fits([list,...list.children]);
    const all=$('preciseReferenceToggleAll'),clear=$('preciseReferenceClear');
    first('[data-reference-preset="1.5"]').click();
    first('[data-reference-move="1"]').click();
    ok(ids().startsWith('b,a,')&&preciseReferences()[1].strength===1.5,'move preserves strength');
    list.children[1].querySelector('[data-reference-move="-1"]').click();
    const saved=JSON.stringify(preciseReferences());
    all.click();ok(preciseReferences().every(r=>!r.enabled)&&quick.textContent==='参考图 0/7','all paused');
    all.click();ok(JSON.stringify(preciseReferences())===saved,'restore all parameters');
    first('[data-reference-field="enabled"]').click();
    await $('preciseReferenceCurrent').onclick();
    ok(preciseReferences().length===7&&preciseReferences()[0].strength===1.5&&$('toast').textContent.includes('已为你启用'),'re-enable duplicate');
    await $('preciseReferenceCurrent').onclick();
    ok($('toast').textContent==='该图已在精确参考中'&&quick.title.includes('+35'),'no double billing');
    clear.click();ok(preciseReferences().length===7,'first clear just arms');
    clear.click();ok(!preciseReferences().length&&quick.textContent==='参考图','clear confirmed');
    quick.click();
    $('mainImage').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}));
    const action=$('setPreciseReferenceImage');
    ok(visible(action)&&action.textContent==='设为精确参考图','context action');
    await action.onclick();
    ok(!panel.open&&quick.textContent==='参考图 1'&&$('toast').textContent.includes('已加入精确参考（共 1 张）'),'nonintrusive context append');
    $('toast').querySelector('button').click();checkLayout();
    quick.click();openImagePreview();
    $('previewImage').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}));
    await action.onclick();
    const notice=$('imagePreviewDialog').querySelector('.reference-notice');
    ok(!panel.open&&visible(notice)&&notice.textContent.includes('该图已在精确参考中'),'modal stays open on duplicate');
    notice.click();await tick();ok(!$('imagePreviewDialog').open&&panel.open,'explicit toast shortcut returns to panel');
    first('.precise-reference-preview').click();await tick();
    ok($('imagePreviewDialog').open&&loads.join()==='a'&&$('previewDelete').hidden,'HD without gallery deletion');
    $('previewViewport').click();ok(!$('imagePreviewDialog').open&&panel.open,'backdrop closes preview');
    const type=first('select');type.value='outfit';type.dispatchEvent(new Event('change',{bubbles:true}));
    draft.model='nai-diffusion-4-5-full';renderPreciseReferences();
    ok(quick.dataset.state==='warning'&&visible($('preciseReferenceWarning'))&&first('option[value=outfit]').disabled,'V4.5 outfit guard');
    $('preciseReferenceFix').click();
    ok(preciseReferences()[0].type==='character&style'&&$('preciseReferenceWarning').hidden,'repair incompatible type');
    first('[data-reference-field="fidelity"]').closest('.precise-reference-strength').querySelector('[data-reference-preset="0.6"]').click();
    ok(preciseReferences()[0].fidelity===.6,'fidelity preset');
    draft.model='nai-diffusion-3';renderPreciseReferences();
    ok(quick.dataset.state==='warning'&&$('preciseReferenceWarningText').textContent.includes('不支持'),'unsupported model warning');
    $('preciseReferenceFix').click();ok(!preciseReferences()[0].enabled&&$('preciseReferenceWarning').hidden,'pause incompatible model');
    memory=[{...ref('z'),strength:.8,type:'style',used_at:123}];delete memory[0].enabled;
    const tabs=$('preciseReferenceTabs');
    ok(tabs.children.length===5&&recent.matches('section[role=tabpanel]')&&recent.hidden,'recents tab panel starts hidden');
    tabs.querySelector('[data-reference-tab=recent]').click();
    await until(()=>document.querySelector('[data-reference-reuse]'),'load recents');
    ok(visible(recent)&&visible(document.querySelector('[data-reference-reuse]')),'recent entries visible without nested disclosure');
    document.querySelector('[data-reference-reuse]').click();
    await until(()=>ids()==='a,z','reuse');
    ok(preciseReferences()[1].strength===.8&&preciseReferences()[1].type==='style'&&!('used_at' in preciseReferences()[1]),'restore only reference fields');
    list.children[1].querySelector('[data-reference-preset="0.6"]').click();await saveChain;
    ok(memory[0].strength===.6,'remember edited settings');
    document.querySelector('[data-reference-forget]').click();
    await until(()=>!document.querySelector('[data-reference-reuse]'),'forget');
    ok(!memory.length&&ids()==='a,z','forget keeps draft');
    tabs.querySelector('[data-reference-tab=current]').click();
    bindConciseMode(false);checkLayout();
    if(visible(first('.reference-type-choices'))){
      first('[data-reference-type="style"]').click();
      ok(preciseReferences()[0].type==='style'&&first('select').value==='style','quick type and select synchronized');
    }
    workflowActive=true;workflow={id:'story',active:'B',scenes:[{id:'A',parameters:{}},{id:'B',parameters:{}}]};
    document.body.classList.add('workflow-on');await tick();
    ok(!panel.open&&quick.ariaExpanded==='false','workflow entry closes references');
    const target=preciseReferenceTarget();
    ok(!applyPreciseReferenceAppend({...target,scene_id:'A'},[ref('hidden')])&&!panel.open&&ids()==='a,z','late result stays on its own scene');
    applyPreciseReferenceAppend(target,[ref('missing')]);checkLayout();
    await until(()=>!first('[data-reference-missing]').hidden,'missing asset warning');
    ok(workflowScene().parameters.precise_references[0].id==='missing'&&costs>5,'scene append and cost refresh');
  }catch(error){report.error=error.stack;}
  const out=document.createElement('pre');out.id='reference-result';out.textContent=JSON.stringify(report);document.body.append(out);
})();
"""


RESEARCH_CHECKS = r"""
(async()=>{
  const report={passed:0,width:innerWidth,errors:window.__galleryErrors};
  const ok=(value,label)=>{if(!value)throw Error(label);report.passed++;};
  const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
  async function until(ready,label){
    for(let i=0;i<50&&!ready();i++)await tick();
    ok(ready(),label+' · '+$('studyStatus')?.textContent);
  }
  const type=(id,value)=>{const el=$(id);el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));};
  const field=id=>$(id).textContent;
  const change=async(id,value)=>{$(id).value=value;await $(id).onchange();};
  const prompt=positive=>({positive,negative:'',characters:[]});
  const photo='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const quote={total:7,per_image:7,balance:100,count:1,affordable:true};
  const old={number:1,prompt:prompt('old'),direct:true,trials:['old'],auto:{id:'prior',scale:5,
    reviews:[{version:1,score:70,seed:42,marks:[17,18,17,18],image_id:'old'}]}};
  const book={image_id:'a',example_id:'a',example_title:'目标',results:[{id:'old',title:'旧图'}],versions:[old]};
  const messages=[],charges=[],stops=[],closed=[],requests=[],pending=[],previews=[];
  const hold=phase=>{const gate=Promise.withResolvers();pending.push({phase,...gate});return gate.promise;};
  const gate=async phase=>{
    await until(()=>pending.length,'waiting for '+phase);
    const request=pending.shift();ok(request.phase===phase,request.phase+' instead of '+phase);return request;
  };
  async function confirmQuote(id,approve=false){
    const action=$(id).onclick();
    await until(()=>$('sequenceQuoteDialog')?.open,'native quote for '+id);
    const text=field('sequenceQuoteTitle')+'\n'+field('sequenceQuoteNote');
    $(approve?'sequenceQuoteApprove':'sequenceQuoteCancel').click();await action;
    return text;
  }
  const editor=()=>document.querySelector('.study-editor');
  const openEdit=()=>{const edit=editor();edit.open=true;edit.ontoggle();return edit.querySelector('textarea');};
  const picker=()=>document.querySelector('.study-tab[aria-pressed=true]');
  const noOverflow=()=>['#reverseResearchDialog','.study-head','.study-tuning','#studyAutomation','.study-runbar'].every(
    sel=>{const el=document.querySelector(sel);return el.scrollWidth<=el.clientWidth+1;});
  try{
    draft=ensurePromptCores({...prompt('main'),title:'原稿',seed:42,scale:5,count:1,width:1080,height:1920,model:'nai-diffusion-5-full',
      precise_references:[{id:'local',name:'本地素材',enabled:true}]});
    const checkSize=(frame,stage)=>ok(frame.width===1088&&frame.height===1920&&draft.width===1080&&draft.height===1920,
      stage+' aligns the generation copy only');
    selected={id:'a',title:'目标图'};draftImageId='a';aiState={profiles:[]};
    toast=text=>messages.push(text);scheduleCost=()=>{};queueGalleryRefresh=async()=>{};
    previewStudyPrompt=(source,words)=>{previews.push([source,words.positive]);return true;};
    api={
      reverse_codex_models:async()=>[{id:'vision-work-1',name:'Work',modes:['default'],speeds:['default'],
        efforts_by_mode:{default:['default']},selected:{mode:'default',effort:'default',speed:'default'}}],
      reverse_research_state:async()=>clone(book),
      reverse_research_run:async()=>{requests.push(['analysis']);return clone(old);},
      precise_reference_thumbnails:async()=>({local:null}),
      gallery_previews:async ids=>Object.fromEntries(ids.map(id=>[id,photo+'#'+id])),
      reverse_trial_prompt:async(a,b,id)=>({model:'fixture',prompt:prompt('actual-'+id)}),
      artist_styles:async()=>[{id:'style',text:'artist:local',name:'本机收藏',category:'v5_adult'},
        {id:'manual',text:'artist:manual',name:'已手动分类',category:'v5_artist',source_restricted:true}],
      artist_categories:async()=>[{id:'v5_adult',label:'受限分类'},{id:'v5_artist',label:'画师'}],
      account:async()=>({tier:3,active:true,anlas:100}),
      quote_cost:async frame=>{checkSize(frame,'trial quote');return quote;},
      reverse_auto_prepare:async(spec,base)=>{
        checkSize(base,'study quote');
        const id='job-'+charges.length;charges.push({...spec,id});
        return {id,quote,folder:'推理/'+id,ai_calls:spec.single?1:8};
      },
      reverse_auto_step:async(id,phase)=>{requests.push([id,phase]);return hold(phase);},
      reverse_auto_generate:async(id,frame)=>{checkSize(frame,'study frame');requests.push([id,'generate',frame.positive]);return hold('generate');},
      reverse_auto_steer:async(id,text)=>{requests.push([id,'steer',text]);return hold('steer');},
      reverse_auto_stop:async id=>{stops.push(id);},reverse_auto_close:async id=>{closed.push(id);},
      reverse_research_edit:async(a,b,parent,bundle,window_id)=>{
        const v={number:book.versions.length+1,direct:true,edited:true,prompt:bundle,parent,window_id,trials:[]};
        book.versions.push(v);return clone(v);
      }
    };
    bindReverseResearch(document.body);
    bindAppGuide();
    document.querySelector('[data-start-route="research"]').click();
    ok(/L1.*原自由反推调用 1 次.*L2.*原综合研究调用 2 次/.test(field('starterSteps')),'guide distinguishes one and two calls');
    await $('reverseResearchOpen').onclick();
    const once=$('reverseResearchRun'),one=$('studyAutoOne'),start=$('studyAutoStart'),trial=$('studyTrial');
    const strategy=$('studyStrategy'),budget=$('studyBudget'),versions=$('reverseResearchVersions');
    ok(!once.disabled&&one.disabled&&start.disabled&&trial.disabled&&field('studyAccountTip').includes('未连接 NovelAI'),
       'no NovelAI account blocks only generation');
    ok(strategy.value==='free'&&$('studyFinite').checked&&budget.value==='100'&&field('studyRunCost').includes('1 次 AI'),
       'original defaults and L1 usage');
    await once.onclick();
    ok(requests.pop()?.[0]==='analysis'&&!charges.length,'analysis works without NovelAI or generation assets');
    $('accountBtn').classList.add('connected');await tick();
    ok(!one.disabled&&!start.disabled&&!trial.disabled&&!field('studyAccountTip'),'account change refreshes controls');
    for(const button of [one,start,trial]){
      await button.onclick();
      ok(field('studyStatus').includes('本地素材')&&!charges.length&&!$('sequenceQuoteDialog'),'missing enabled reference before quote');
    }
    api.precise_reference_thumbnails=async()=>({local:photo});
    const command=$('studyDirectCommand').value;type('studyDirectCommand','  ');
    ok(once.disabled&&one.disabled&&start.disabled&&!trial.disabled&&field('studyCommandIssue').includes('请填写 L1'),'blank L1 command');
    type('studyDirectCommand',command);
    await change('studyModel','vision-work-1');
    ok(once.disabled&&!trial.disabled&&/L2.*原自由反推/.test(field('studyModelIssue')),'Work blocked only in L1 chat');
    await change('studyStrategy','assisted');ok(!once.disabled&&field('studyRunCost').includes('2 次 AI'),'L2 allowed');
    await change('studyStrategy','legacy');ok(!once.disabled&&field('studyRunCost').includes('1 次 AI'),'legacy allowed');
    await change('studyModel','Codex CLI');await change('studyStrategy','free');
    for(const [id,bad] of [['studyBatch','51'],['studyRounds','0'],['studyPatience','1.5']]){
      const before=$(id).value;type(id,bad);
      ok($(id).value===bad&&$(id).getAttribute('aria-invalid')==='true'&&start.disabled&&!once.disabled&&!one.disabled&&!trial.disabled,
        'validate only iteration: '+id);
      type(id,before);
    }
    $('studySameSeed').click();type('studySeed','4294967296');
    ok(!once.disabled&&start.disabled&&one.disabled&&trial.disabled&&field('studySeedTip').includes('4294967295'),'seed affects generation only');
    $('studySameSeed').click();type('studyBudget','');
    ok(start.disabled&&one.disabled&&!once.disabled&&!trial.disabled,'empty finite budget');
    $('studyContinuous').click();
    ok(!start.disabled&&one.disabled&&field('studySingleBudget').includes('切回有限轮数'),'invalid hidden budget does not block unlimited iteration');
    $('studyFinite').click();type('studyBudget','37');$('studyContinuous').click();
    ok(!budget.getClientRects().length&&one.title.includes('37 点')&&field('studySingleBudget').includes('37 点'),'hidden single budget stays visible next to button');
    ok(noOverflow()&&once.getBoundingClientRect().left-one.getBoundingClientRect().right>=16,'paid/analysis separation without overflow');
    const input=openEdit();input.value='unsaved';input.dispatchEvent(new Event('input'));
    const warning='当前使用已保存 V1，修改尚未另存';
    ok(picker().textContent.includes('未保存')&&field('studyReport').includes(warning),'editor and task mark unsaved version');
    const single=await confirmQuote('studyAutoOne');
    ok(single.includes('反推并生成 1 张？')&&!single.includes('1 张 1 张')&&!single.includes('\\n')&&single.includes('\n切换任务'),'single title and actual newline');
    ok(single.includes('单张上限 37 点')&&single.includes(warning)&&charges[0].single&&!charges[0].unlimited&&charges[0].budget===37,
       'one-image confirmation uses saved version and finite cap');
    ok((await confirmQuote('studyTrial')).includes(warning),'manual trial quote names saved version');
    $('studyFinite').click();
    ok((await confirmQuote('studyAutoStart')).includes(warning)&&!requests.length&&closed.length===2,'cancelled quotes never run');
    await $('studyNewTask').onclick();
    const tabs=[...document.querySelectorAll('.study-tab')];
    ok(tabs.length===2&&tabs[0].textContent.includes('未保存')&&!picker().textContent.includes('未保存'),'per-task unsaved marker');
    ok(tabs[0].nextElementSibling.getBoundingClientRect().left-tabs[0].getBoundingClientRect().right>=8,'tab and close separated');
    tabs[0].click();$('studyRestricted').checked=false;
    async function restricted(locked){
      await $('studySavedOpen').onclick();
      const card=$('studySavedList').querySelector('[data-style]');card.click();
      ok(field('studyReferenceIssue').includes('参考 1')&&field('studyReferenceIssue').includes('本机收藏')&&
        (locked?$('studySteer').disabled&&field('studyReferenceIssue').includes('结束后调整范围'):once.disabled&&!trial.disabled),
        'restricted favorite field and scope '+locked);
      card.click();
      const manual=$('studySavedList').querySelector('[data-style="manual"]');manual.click();
      ok(field('studyReferenceIssue').includes('已手动分类')&&field('studyReferenceIssue').includes('受限分类'),
        'manual category cannot override restricted origin '+locked);
      manual.click();$('studySavedClose').click();
    }
    await restricted(false);
    const pause=$('studyPause'),stop=$('studyStop'),steer=$('studySteer');
    await confirmQuote('studyAutoStart',true);
    const plan=await gate('plan');pause.click();
    ok(field('studyAutoSummary').includes('正在暂停')&&!stop.disabled,'in-flight step not reported as paused');
    function planResult(round){
      const job=charges.at(-1);
      const v={number:book.versions.length+1,direct:true,window_id:job.selection.window_id,
        prompt:prompt('run-'+round),trials:[],auto:{id:job.id,round,scale:5,reviews:[]}};
      book.versions.push(v);return {phase:'generate',round,version:clone(v),generated:round-1};
    }
    plan.resolve(planResult(1));await tick();
    ok(field('studyAutoSummary').includes('已暂停')&&!pending.length&&!stop.disabled,'paused at actual boundary');
    ok(noOverflow()&&stop.getBoundingClientRect().left-pause.getBoundingClientRect().right>=16,'pause and stop separated');
    await restricted(true);
    for(const success of [false,true]){
      type('studyGoal',success?'新方向':'失败方向');
      const submitting=steer.onclick(),direction=await gate('steer'),resume=pause.onclick();
      ok(field('studyAutoSummary').includes('正在提交方向')&&!stop.disabled&&pause.disabled&&!pending.length,'resume waits for direction');
      if(success)direction.resolve({round:2});else direction.reject(Error('invalid direction'));
      await Promise.all([submitting,resume]);await tick();
      if(!success)ok(field('studyAutoSummary').includes('已暂停')&&field('studySteerStatus').includes('invalid direction')&&!pending.length,
        'failed direction does not resume');
    }
    async function generate(id){
      const frame=await gate('generate');
      book.versions.at(-1).trials.push(id);book.results.unshift({id,title:id});
      frame.resolve({status:'generated',ids:[id],folder:'推理/test'});return gate('score');
    }
    const score=await generate('new');
    ok(versions.value==='2'&&$('studyResult').value==='new','following latest trial');
    await change('reverseResearchVersions','1');
    const held=openEdit(),oldImage=$('studyGenerated').src;
    ok(galleryMenuImage($('studySample')).id==='a'&&galleryMenuImage($('studyGenerated')).id==='old',
       'research context targets follow the displayed sample and chosen trial');
    const best={version:2,score:96,marks:[24,24,24,24],seed:42,image_id:'new'};
    book.versions[1].auto.reviews.push(best);
    score.resolve({phase:'plan',round:1,version:clone(book.versions[1]),best,generated:1});
    const second=await gate('plan');
    ok(versions.value==='1'&&$('studyResult').value==='old'&&$('studyGenerated').src===oldImage&&held===openEdit()&&held.value==='unsaved',
       'background score keeps displayed version, photo and unsaved editor');
    ok(field('studyBest').includes('V2 · 96 分'),'historical best cache refreshed while pinned');
    await $('studyBestApply').onclick();
    ok(JSON.stringify(previews)==='[["a","actual-new"]]'&&versions.value==='1','best apply previews latest actual prompt only');
    await $('studyBest').onclick();
    ok(versions.value==='2'&&$('studyResult').value==='new','best opens new result');
    await change('reverseResearchVersions','1');
    second.resolve(planResult(2));const failing=await generate('fail');
    failing.reject(Error('模型拒绝评分'));
    await until(()=>!$('studyViewSaved').hidden,'saved-result action after failed score');
    ok(field('studyStatus').includes('已保存 2 张，V3 评分失败，未重复提交')&&versions.value==='1'&&field('studyBest').includes('V2'),
       'failure neither loses saved image nor switches old view');
    await $('studyViewSaved').onclick();
    ok(versions.value==='3'&&$('studyResult').value==='fail'&&field('studyActual').includes('actual-fail')&&
       requests.filter(r=>r[1]==='generate').length===2,'view saved trial without resubmitting');
    await change('reverseResearchVersions','1');
    await confirmQuote('studyAutoStart',true);
    const next=await gate('plan');pause.click();next.resolve(planResult(1));await tick();
    openEdit();
    ok(!editor().querySelector('.study-save-note').hidden,'running save notice visible');
    await editor().querySelector('.study-save-edit').onclick();
    ok(field('studyStatus').includes('不会替换当前任务迭代基准')&&!picker().textContent.includes('未保存'),'running save keeps iteration baseline');
    const steering=steer.onclick(),late=await gate('steer'),continuing=pause.onclick();
    stop.click();await tick();
    ok(stops.length===1&&stops[0]===charges.at(-1).id&&stop.hidden,'one-click stop stays available during steering');
    late.resolve({round:2});await Promise.all([steering,continuing]);await tick();
    ok(!pending.length&&closed.at(-1)===stops[0]&&!field('studySteerStatus').includes('轮起采用'),'late direction cannot resume stopped job');
    $('studyClean').checked=true;
    api.reverse_trial_generate=async(source,example,version,frame,price)=>{
      checkSize(frame,'manual trial');
      ok(!frame.precise_references.length&&price===quote.per_image,'clean trial keeps the approved price');
      book.versions[version-1].trials.push('manual');
      book.results.unshift({id:'manual',title:'手动试图'});
      return {status:'generated',ids:['manual'],folder:'推理/test'};
    };
    await confirmQuote('studyTrial',true);
    ok($('studyResult').value==='manual'&&draft.precise_references.length===1,'aligned trial saved without modifying the source');
    let activations=0,focus=0;
    activateGalleryImage=async()=>{activations++;};$('chatInput').focus=()=>{focus++;};
    window.FileReader=class{readAsDataURL(){this.result=photo;this.onload();}};
    api.image_reverse_import=()=>hold('import');refreshImages=()=>hold('refresh');
    for(const changeTarget of [()=>{tabs[1].click();tabs[0].click();},()=>{gallerySelectionRevision++;},
                               ()=>{draftDirtyRevision++;},()=>{chatInputRevision++;}]){
      const items=new DataTransfer();items.items.add(new File(['pixels'],'sample.png',{type:'image/png'}));
      $('studyFile').files=items.files;
      const importing=$('studyFile').onchange();
      (await gate('import')).resolve('imported');
      const refresh=await gate('refresh');changeTarget();refresh.resolve(true);await importing;
      ok(!activations&&!focus&&messages.at(-1).includes('导入成功')&&field('studyImportNotice').includes('导入成功')&&draft.positive==='main',
        'slow import stays in gallery on task/selection/edit revision change');
    }
    tabs[1].nextElementSibling.click();
    ok(document.querySelectorAll('.study-tab').length===1&&noOverflow(),'close idle tab directly; no overflow');
    $('studyClose').click();
    api.image_reverse_state=async()=>null;
    bindReversePrompt();
    api.image_reverse_import=async()=>'fresh';refreshImages=async()=>true;
    activateGalleryImage=async id=>{activations++;gallerySelectionRevision++;selected={id};draftImageId=id;};
    await importReversePromptImage(new File(['pixels'],'fresh.png',{type:'image/png'}));
    ok(activations===1&&focus===1&&draftImageId==='fresh'&&$('reversePromptPanel').open,'unchanged regular import activates image and chat');
    await tick();
  }catch(error){report.error=error.stack;}
  const out=document.createElement('pre');out.id='research-result';out.textContent=JSON.stringify(report);document.body.append(out);
})();
"""


SEQUENCE_CHECKS = r"""
(async()=>{
  const report={passed:0,overflow:0,errors:window.__galleryErrors};
  const ok=(value,name)=>{if(!value)throw Error(name);report.passed++;};
  const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
  const fits=el=>{
    const overflow=el.scrollWidth-el.clientWidth;
    report.overflow+=Math.max(0,overflow);
    ok(el.clientWidth>0&&overflow<=0,(el.id||el.className)+' overflow '+overflow+' at '+el.clientWidth);
  };
  try{
    const noop=()=>{},pid='relay',model='vision',account={tier:3,active:true,anlas:30};
    const cancelled=[],starts=[],sends=[],frames=[],reviews=[];
    let saved=null,gate,chatGate,state;
    draft=ensurePromptCores({title:'原画稿',model:'nai-diffusion-5-full',positive:'blue sky',negative:'',
      characters:[],precise_references:[],count:1,advanced_prompts_enabled:true});
    aiState={active:pid,profiles:[{id:pid,name:'离线',model,provider:'responses'}],presets:PRESETS_JSON};
    aiOptions={pid,model,modes:['default'],speeds:['default'],efforts_by_mode:{default:['default']},
      selected:{mode:'default',speed:'default',effort:'default'},image_input:true};
    chatConversations={active:'one',items:[{id:'one',title:'one'},{id:'two',title:'two'}]};
    chatConversationProvider=pid;chatConversationWorkspace=aiWorkspaceId='image:source';
    draftImageId='source';
    $('apiModel').value=model;aiModelCatalog=[{id:model,name:model}];
    renderAPIModelPicker();renderAIOptionChoices();
    refreshGalleryTaskOrder=refreshV2WorkspaceTabs=scheduleCost=refreshConciseAuditTerms=noop;
    flush=rememberSentAIInstruction=refreshChatConversations=queueGalleryRefresh=refreshReversePromptResults=async()=>{};
    applyChatTargetResult=async()=>{++chatEditorRevision;++draftDirtyRevision;return false;};
    api={
      post_gen_review_settings:async()=>({enabled:false,mode:'suggest',max_retries:1,compare_previous:true}),
      save_post_gen_review_settings:async settings=>clone(settings),
      review_generated_image:async(...args)=>{
        reviews.push(args);
        if(args[0]==='run-novel6')return {status:'reviewed',passed:false,should_optimize:true,score:6,
          verdict:'偏暗',comparison:'一致',issues:['增加光照'],prompts:{positive:'sunlight',negative:'',characters:[]}};
        return {status:'reviewed',passed:true,should_optimize:false,score:9,verdict:'通过',comparison:'一致',issues:[],prompts:null};
      },
      cancel_post_gen_review:async id=>cancelled.push(id),
      continuous_last:async()=>clone(saved),
      continuous_quote:async()=>({count:2,total:10,base_per_image:0,per_image:5,max_cost:5,precise_frames:2,
        balance:30,account,reason:'生图精确参考（上一张成图）2 次 × 5 点',affordable:true}),
      continuous_resume:async(id,steps,max)=>{
        starts.push({id,steps,max});state={...clone(saved),status:'ready',steps};return clone(state);
      },
      continuous_prompt:async()=>{
        await gate.promise;
        return {index:state.completed.length,status:'prepared',source_id:state.completed.at(-1).ids[0],
          draft:clone(draft),filter:clone(sendFilter),base_per_image:0,max_cost:5,prompts:{positive:'new frame',negative:'',characters:[]}};
      },
      continuous_generate:async id=>{
        const frame=state.completed.length+1,ids=[id+frame];frames.push(frame);
        state.completed.push({frame,ids,instruction:state.steps[frame-1]});
        if(frame===7)state.status='completed';
        return {status:'generated',ids,character_sorts:[]};
      },
      quote_cost:async job=>{
        ok(job.count===1&&!job.precise_references.length,'quote base only; scheduler owns exact reference');
        return {per_image:0,affordable:true,balance:5};
      },
      continuous_refine:async(id,image,job,request)=>{
        ok(request&&id===state.id&&image===state.completed.at(-1).ids[0]&&job.positive==='sunlight','refine in place');
        state.completed.at(-1).ids=['revised'];
        return {status:'generated',ids:['revised']};
      },
      continuous_state:async()=>clone(state),continuous_stop:async id=>{cancelled.push(id);return {status:'stopped'};},
      cancel_generation:async ids=>cancelled.push(...ids),account:async()=>account,
      ai_ask:async(...args)=>{sends.push(args);await chatGate.promise;return {prompts:{positive:'chat',negative:'',characters:[]}};},
      ai_request_status:async()=>null,ai_applied:async(pid,id)=>({...aiRequests.get(id).activity,status:'not_applied'})
    };
    bindV2AIComposer();bindReversePrompt();await bindContinuousGeneration();showLeftPanel('chat');renderChatState(chatState);
    bindUISeamless();
    bindAIAutoGeneration(false);bindUITidy();await bindPostGenReview();
    report.height=innerHeight;report.panelHeights=[];
    const chat=$('chatPanel'),dock=chat.querySelector('.v2-ai-composer'),launch=dock.querySelector('.continuous-launch-bar');
    const checkBounds=(node,min=24)=>{
      const r=node.getBoundingClientRect(),bounds=chat.getBoundingClientRect();
      fits(node);
      ok(r.height>=min&&r.top>=bounds.top-1&&r.left>=bounds.left-1&&r.right<=bounds.right+1,
        (node.id||node.className)+' clipped '+JSON.stringify([r,bounds,chat.scrollTop]));
    };
    for(const concise of [true,false]){
      bindConciseMode(concise);
      for(const mode of ['pure_chat','prompt']){
        aiChatMode=mode;renderAIChatMode();syncV2AIComposer();chat.scrollTop=0;
        checkBounds(dock);checkBounds($('chatInput'));
        if(mode==='pure_chat')continue;
        checkBounds(launch);checkBounds(dock.querySelector('.v2-ai-quick-actions'));
        const anchor=launch.getBoundingClientRect().top;
        for(const id of ['continuousOpen','novelGenOpen']){
          const button=$(id),panel=$(button.getAttribute('aria-controls'));
          button.click();await tick();
          checkBounds(dock);checkBounds(launch);checkBounds(panel,180);
          const r=launch.getBoundingClientRect();
          ok(Math.abs(r.top-anchor)<1.5&&r.bottom<=chat.getBoundingClientRect().bottom+1&&
            launch.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)),
            'launch bar stable and uncovered '+[id,concise,innerHeight,r.top,anchor]);
          report.panelHeights.push(panel.clientHeight);
          button.click();await tick();
        }
      }
    }
    for(const mode of ['continuous','novel']){
      const meta=sequenceMeta(mode),panel=$(meta.panelId),box=$(meta.useImageId),resume=$(mode+'Resume');
      saved=null;aiOptions.image_input=null;
      setContinuousPanelVisible(true,mode);await sequenceActiveView(mode).loaded;
      const precise=$(mode+'PreciseToggle'),selector=$(mode+'PreciseRef'),review=$(mode+'Review');
      ok(box.checked&&$(meta.usePromptId).checked&&!precise.checked&&selector.hidden&&!review.checked&&
        sequenceReadConfig(mode).precise_ref_mode==='off','defaults '+mode);
      precise.click();
      ok(!selector.hidden&&sequenceReadConfig(mode).precise_ref_mode==='previous'&&
        [...selector.options].every(option=>option.text.includes('+5点')),'paid opt in '+mode);
      selector.value='initial';selector.dispatchEvent(new Event('change',{bubbles:true}));
      ok(sequenceReadConfig(mode).precise_ref_mode==='initial','initial reference '+mode);
      for(const width of [210,230,340]){
        panel.style.width=width+'px';fits(panel);fits(selector.parentElement);
        ok([...selector.parentElement.children].every(node=>Math.abs(node.getBoundingClientRect().top-selector.getBoundingClientRect().top)<6),'single option row');
      }
      panel.style.removeProperty('width');precise.click();
      ok(selector.hidden&&sequenceReadConfig(mode).precise_ref_mode==='off','no hidden charges');
      review.click();await tick();
      ok($('novelReview').checked&&$('continuousReview').checked&&$('postGenReviewToggle').textContent==='AI 审核 · 建议'&&
        $('concisePostGenReviewToggle').getAttribute('aria-pressed')==='true','one review preference across all modes');
      if(mode==='novel')await savePostGenReview({mode:'auto_refine',max_retries:1});
      aiOptions.image_input=false;renderChatState(chatState);
      ok(!box.checked&&box.disabled&&!$(mode+'ImageHint').hidden,'text only '+mode);
      aiOptions.image_input=true;renderChatState(chatState);
      ok(box.checked&&!box.disabled,'vision restored');box.click();
      setContinuousPanelVisible(false,mode);setContinuousPanelVisible(true,mode);
      ok(!box.checked&&sequenceReadConfig(mode).use_prompt,'manual opt out');
      setContinuousPanelVisible(false,mode);
      const steps=Array.from({length:7},(_,i)=>'分镜 '+(i+1)),config={...sequenceDefaultConfig(mode),
        ...(mode==='continuous'?{opening:'天亮',ending:'日落'}:{novel_text:'天亮到日落'}),
        use_image:false,count:7,precise_ref_mode:'previous'};
      // Recreate the view as if the application had been restarted.
      saved={id:'run-'+mode,workspace_id:aiWorkspaceId,pid,model,config,initial_source_id:'source',steps,
        status:mode==='novel'?'error':'stopped',completed:steps.slice(0,5).map((instruction,i)=>({frame:i+1,instruction,ids:['old-'+i]}))};
      continuousViews.delete(sequenceActiveView(mode).key);sequenceDisplayKeys[mode]=null;
      syncContinuousWorkspace();setContinuousPanelVisible(true,mode);
      const view=sequenceActiveView(mode);await view.loaded;
      const result=$(meta.resultsId).querySelector('[data-continuous-result-id="old-2"]');
      ok(galleryMenuImage(result.querySelector('span')).id==='old-2','result badge targets its own image '+mode);
      ok(!box.checked&&!resume.hidden&&resume.textContent.includes('第 6 张')&&
        !$(meta.rerunId).hidden,'saved choices and both actions '+mode);
      selected={id:'old-3',continuous:{frame:4,total:7,mode},continuous_series:{run_id:saved.id,mode,
        status:saved.status,completed_count:5,count:7,has_steps:true,initial_source_id:'source',initial_source_present:false,
        frames:saved.completed.map(f=>({id:f.ids[0],frame:f.frame,present:f.frame!==1}))}};
      renderContinuousViewerBar();
      const details=$('continuousViewerBar').querySelector('.continuous-viewer-actions button');
      ok(details?.textContent.includes('继续剩余')&&!$('continuousViewerRerunBtn'),'reachable through surviving frame');
      selected=null;renderContinuousViewerBar();
      for(const width of [210,230,340]){
        panel.style.width=width+'px';fits(panel);fits(resume);fits($(meta.rerunId));
      }
      panel.style.removeProperty('width');
      const sixth=$(meta.stepsId).querySelector('[data-continuous-step="5"]');
      sixth.value='只修改第六镜';sixth.dispatchEvent(new Event('input',{bubbles:true}));
      const before=starts.length,decline=resume.onclick();await tick();
      ok($('sequenceQuoteTitle').textContent.includes('剩余 2 张')&&$('sequenceQuoteCost').textContent.includes('10 点')&&
        $('sequenceQuoteCost').textContent.includes('2 次 × 5 点')&&$('sequenceQuoteNote').textContent.includes('看图关闭'),
        'remaining quote with reference');
      $('sequenceQuoteCancel').click();await decline;
      ok(starts.length===before&&!view.busy&&!resume.hidden&&sixth.value==='只修改第六镜','cancel retains edits');
      gate=Promise.withResolvers();chatGate=Promise.withResolvers();
      const generating=resume.onclick();await tick();$('sequenceQuoteApprove').click();await tick();
      ok(starts.at(-1)?.max===5&&starts.at(-1)?.steps[5]==='只修改第六镜'&&view.busy&&resume.hidden,'single bound resume');
      const stops=['QuickStop','TopStop','Stop'].map(suffix=>$(mode+suffix));
      ok(stops.every(b=>!b.hidden&&!b.disabled&&b.textContent==='终止任务'&&getComputedStyle(b).backgroundColor.startsWith('rgb(164,')),'three red stops '+mode);
      const bar=stops[0].parentElement;
      for(const width of [210,230,340]){
        bar.style.width=panel.style.width=width+'px';fits(bar);fits(panel);
        for(const b of stops){fits(b);fits(b.parentElement);}
      }
      bar.style.removeProperty('width');panel.style.removeProperty('width');
      const prior=sends.length,chats=[];
      for(const cid of ['one','one','two']){
        chatConversations.active=cid;renderChatState(chatState);
        ok(!chatActionsBusy()&&!$('chatSend').disabled,'writer does not block chat '+cid);
        $('chatInput').value='chat '+sends.length;chats.push(sendChatPrompt());await tick();
      }
      ok(sends.length===prior+3&&new Set(sends.slice(-3).map(args=>args[6])).size===3,'three concurrent submissions '+$('chatStatus').textContent);
      ok(sends.slice(-3).map(args=>args[10]).join()==='one,one,two','per-conversation binding');
      chatGate.resolve();await Promise.all(chats);
      ok(view.busy&&view.run.id===saved.id&&!cancelled.length,'chat completion does not cancel generation');
      bindConciseMode(true);fits(panel);fits($(meta.openId));
      ok(panel.clientHeight>0&&view.busy&&document.documentElement.scrollWidth===innerWidth,'compact view keeps the live series without overflow');
      gate.resolve();await generating;bindConciseMode(false);refreshVisibleSequencePanels();
      ok(view.run.status==='completed'&&view.run.completed.length===7&&frames.slice(-2).join()==='6,7'&&
        !cancelled.length&&resume.hidden&&!$(meta.rerunId).hidden,'resume exact tail '+view.message);
      if(mode==='novel')ok(reviews.length===3&&reviews[1][0]==='revised'&&reviews[1][3]==='old-4'&&
        reviews[2][3]==='revised'&&view.run.completed[5].ids[0]==='revised','recheck before continuing with the improved version');
      else ok(reviews.length===2&&reviews[1][3]===reviews[0][0],'suggest mode has no automatic redrawing');
      ok(reviews[0][3]==='old-4'&&reviews[0][2]==='只修改第六镜'&&
        reviews.every(a=>a[1].pid===pid&&a[1].model===model),'per-frame review has its own previous shot and goal');
      reviews.length=0;
      const reviewNow=api.review_generated_image;
      for(const button of stops){
        const pending=Promise.withResolvers();
        let reviewId;
        api.review_generated_image=(...args)=>{reviewId=args[5];return pending.promise;};
        const run=view.run={...clone(saved),status:'ready'};
        view.stopRequested=false;view.busy=true;sequenceControls(view);
        const checking=reviewSequenceFrame({view,run,settings:capturePostGenReview(),
          prepared:{index:5,source_id:'old-4',base_per_image:0,max_cost:5},
          task:{job:draft,resultIds:['new'],filter:sendFilter}});
        if(button===stops[0]){
          setContinuousPanelVisible(false,mode);
          setSequenceActiveView(mode,{mode,busy:false,workspace:'image:other'});syncSequenceQuickStops();
          ok(button.checkVisibility()&&!button.disabled,'stop after collapse and switch '+mode);
        }
        await button.onclick();
        ok(view.stopRequested&&cancelled.includes(reviewId)&&cancelled.includes(run.id),'cancel run and review '+button.id);
        pending.resolve({status:'reviewed',passed:true,verdict:'迟到'});
        await checking;
        ok(!$('postGenReviewCard').textContent.includes('迟到'),'late review discarded');
        cancelled.length=0;view.busy=false;setSequenceActiveView(mode,view);setContinuousPanelVisible(true,mode);
      }
      api.review_generated_image=reviewNow;
      await $('postGenReviewToggle').onclick();
      setContinuousPanelVisible(false,mode);
    }
    await tick();
  }catch(error){report.error=error.stack;}
  const out=document.createElement('pre');out.id='sequence-result';out.textContent=JSON.stringify(report);document.body.append(out);
})();
""".replace("PRESETS_JSON", json.dumps(PRESETS))


def rendered_html():
    captured = {}
    class Event:
        def __iadd__(self, fn):
            return self
    def create_window(title, **options):
        captured.update(options)
        return SimpleNamespace(events=SimpleNamespace(closing=Event()))
    def start(**kwargs):
        if 'html' in captured:
            captured['body'] = captured['html']
        else:
            import urllib.request
            with urllib.request.urlopen(captured['url']) as resp:
                captured['body'] = resp.read().decode('utf-8')
    fake_webview = SimpleNamespace(create_window=create_window, start=start)
    with patch.dict(sys.modules, webview=fake_webview), patch.object(app, 'Api', return_value=SimpleNamespace(_store={})), patch.object(sys, 'argv', ['app.py']):
        app.main()
    return captured['body']


def new_draft_case(root):
    """Replay actual offline SQLite responses, not a JS implementation of new_draft."""
    from test_app import fixture, linked_draft_fixture
    from prompt_lexicon import BUILTIN_TAGS
    api = app.Api(root)
    iid = linked_draft_fixture(api, fixture()[0])
    case = {'original': api.activate_image_draft(iid), 'ai': api.switch_image_prompt_version(iid, 'ai')}
    # Use real active-branch, saved-snapshot and image-only references in both layouts.
    style = dict(app.DEFAULT, positive='1.4::artist:lake::, watercolor', negative='glare, noise',
                 characters=[dict(name='岚', positive='blue coat, braid', negative='hat, fog'),
                             dict(name='岸', positive='', negative='glasses')])
    other = api._store.archive(fixture(False, 'teal')[0], '湖畔', style)
    plain = api._store.archive(fixture(False)[0], '无词图片')
    case['references'] = {key: api.ai_gallery_reference(image_id)
                          for key, image_id in [('a', iid), ('b', other), ('c', plain)]}
    for mode in ('blank', 'copy'):
        before = api.activate_image_draft(iid, 'ai')
        before.update(positive='unsaved meadow', seed='0')
        case[mode] = api.new_draft(mode, before)
        case['before'] = api.revision(case[mode]['revision_id'])
    project = api.create_workflow('故事', case['before'])
    case['project'] = project
    case['builtinTags'] = BUILTIN_TAGS
    case['aiPresets'] = api.ai_state()['presets']
    case['scene'] = api.new_draft('copy', app.compose_workflow(project, project['active']))
    return case


class GalleryUITests(unittest.TestCase):
    def check_stage2_dom(self, rendered, checks, page, cmd, theme, width):
        page.write_text(rendered.replace('</body>', '<script>window.__stage2=true;'+checks+'</script></body>'), encoding='utf-8')
        result = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', timeout=120)
        self.assertEqual(result.returncode, 0, result.stderr)
        match = re.search(r'<pre id="stage2-result">(.*?)</pre>', result.stdout, re.S)
        self.assertIsNotNone(match, 'Stage 2 checks did not finish: '+result.stderr)
        data = json.loads(html.unescape(match[1]))
        print('DOM: stage 2', theme, width, data)
        self.assertIsNone(data.get('error'), data)
        self.assertEqual(data['width'], width)
        self.assertEqual(data['errors'], [])
        self.assertEqual(data['overflow'], 0)
        self.assertGreaterEqual(data['passed'], 141)
        self.assertGreaterEqual(data['blockChecks'], 26)

    def check_reference_dom(self, rendered, page, cmd, theme, width):
        page.write_text(rendered.replace('</body>', '<script>'+REFERENCE_CHECKS+'</script></body>'), encoding='utf-8')
        result = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', timeout=120)
        self.assertEqual(result.returncode, 0, result.stderr)
        match = re.search(r'<pre id="reference-result">(.*?)</pre>', result.stdout, re.S)
        self.assertIsNotNone(match, 'Reference checks did not finish: '+result.stderr)
        data = json.loads(html.unescape(match[1]))
        self.assertIsNone(data.get('error'), data)
        self.assertEqual(data['errors'], [])
        self.assertGreaterEqual(data['passed'], 100)
        print('DOM: references', theme, width, data)

    def check_sequence_dom(self, rendered, page, cmd, theme, width, height):
        page.write_text(rendered.replace('</body>', '<script>'+SEQUENCE_CHECKS+'</script></body>'), encoding='utf-8')
        result = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', timeout=120)
        self.assertEqual(result.returncode, 0, result.stderr)
        match = re.search(r'<pre id="sequence-result">(.*?)</pre>', result.stdout, re.S)
        self.assertIsNotNone(match, 'Sequence checks did not finish: '+result.stderr)
        data = json.loads(html.unescape(match[1]))
        self.assertIsNone(data.get('error'), data)
        self.assertEqual(data['height'], height)
        self.assertEqual(len(data['panelHeights']), 4)
        self.assertEqual(data['errors'], [])
        self.assertEqual(data['overflow'], 0)
        self.assertGreaterEqual(data['passed'], 50)
        print('DOM: sequence', theme, width, data)

    def check_site_dom(self, page, flags):
        from quicktag import INJECT_JS
        script = INJECT_JS + '\n' + SITE_CHECKS
        result = subprocess.run(['node', '--check', '-'], input=script, text=True,
                                encoding='utf-8', capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        page.write_text('<!doctype html><meta charset=utf-8><body><script>'+script+'</script>', encoding='utf-8')
        result = subprocess.run([*flags, '--window-size=1080,720', '--virtual-time-budget=1500',
                                 '--dump-dom', page.as_uri()], capture_output=True, text=True,
                                encoding='utf-8', timeout=120)
        self.assertEqual(result.returncode, 0, result.stderr)
        match = re.search(r'<pre id="site-result">(.*?)</pre>', result.stdout, re.S)
        self.assertIsNotNone(match, 'Site checks did not finish: '+result.stderr)
        data = json.loads(html.unescape(match[1]))
        self.assertIsNone(data.get('error'), data)
        self.assertEqual(data['passed'], 11)
        print('DOM: site', data)

    def check_stability_dom(self, rendered, page, flags):
        result = subprocess.run(['node', '--check', '-'], input=STABILITY_CHECKS, text=True,
                                encoding='utf-8', capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        page.write_text(rendered.replace('</body>', '<script>'+STABILITY_CHECKS+'</script></body>'), encoding='utf-8')
        result = subprocess.run([*flags, '--window-size=1080,720', '--virtual-time-budget=10000',
                                 '--dump-dom', page.as_uri()], capture_output=True, text=True,
                                encoding='utf-8', timeout=120)
        self.assertEqual(result.returncode, 0, result.stderr)
        match = re.search(r'<pre id="stability-result">(.*?)</pre>', result.stdout, re.S)
        self.assertIsNotNone(match, 'Stability checks did not finish: '+result.stderr)
        data = json.loads(html.unescape(match[1]))
        self.assertIsNone(data.get('error'), data)
        self.assertEqual(data['errors'], [])
        self.assertGreaterEqual(data['passed'], 90)
        print('DOM: stability', data)

    def check_research_dom(self, rendered, page, cmd, theme, width):
        page.write_text(rendered.replace('</body>', '<script>'+RESEARCH_CHECKS+'</script></body>'), encoding='utf-8')
        result = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', timeout=120)
        self.assertEqual(result.returncode, 0, result.stderr)
        match = re.search(r'<pre id="research-result">(.*?)</pre>', result.stdout, re.S)
        self.assertIsNotNone(match, 'Research checks did not finish: '+result.stderr)
        data = json.loads(html.unescape(match[1]))
        self.assertIsNone(data.get('error'), data)
        self.assertEqual(data['width'], width)
        self.assertEqual(data['errors'], [])
        self.assertGreaterEqual(data['passed'], 90)
        print('DOM: research', theme, width, data)

    def test_actual_rendering_and_offline_dom(self):
        rendered = rendered_html()
        self.assertIn('<title>NovelAI-Shang 工作台</title>', rendered)
        self.assertIn('<strong>NovelAI-Shang 工作台</strong>', rendered)
        self.assertNotIn('api.background_image()', rendered)
        self.assertFalse(hasattr(app.Api, 'background_image'))
        manifest = json.loads((SOURCE/'ui/ui-manifest.json').read_text(encoding='utf-8'))
        ui = SOURCE / 'ui'
        self.assertCountEqual(manifest['styles'], [p.name for p in ui.glob('*.css')])
        self.assertCountEqual([file for _, file in manifest['scripts']], [p.name for p in ui.glob('*.js')])
        for marker, filename in manifest['scripts']:
            self.assertNotIn('// '+marker, rendered)
            self.assertIn((SOURCE/'ui'/filename).read_text(encoding='utf-8'), rendered)
        self.assertNotIn('/* APP_CSS */', rendered)
        for name in manifest['styles']:
            self.assertIn((SOURCE/'ui'/name).read_text(encoding='utf-8'), rendered)
        with TemporaryLibrary(prefix='gallery_ui_') as directory:
            root=Path(directory)
            scripts=re.findall(r'<script\b[^>]*>(.*?)</script>', rendered, re.S)
            script=root/'rendered.js';script.write_text('\n'.join(scripts), encoding='utf-8')
            result=subprocess.run(['node','--check',str(script)],capture_output=True,text=True,encoding='utf-8')
            self.assertEqual(result.returncode,0,result.stderr)
            rendered=rendered.replace('<head>','<head><script>window.__galleryErrors=[];window.addEventListener("error",e=>window.__galleryErrors.push(e.message));window.addEventListener("unhandledrejection",e=>window.__galleryErrors.push(String(e.reason)));</script>',1)
            page=root/'gallery.html';page.write_text(rendered,encoding='utf-8')
            browser=Path(os.environ['PROGRAMFILES'])/'Google/Chrome/Application/chrome.exe'
            flags=[str(browser),'--headless=new','--disable-gpu','--in-process-gpu','--no-sandbox','--disable-background-networking','--no-first-run','--no-default-browser-check',
                   '--disable-component-update','--disable-sync','--disable-extensions','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND']
            # Chrome sizes the outer window. Measure this machine's non-client frame once.
            probe=subprocess.run([*flags,'--user-data-dir='+str(root/'probe'),'--window-size=1080,900','--dump-dom',
                                  'data:text/html,<body><script>document.body.textContent=[innerWidth,innerHeight]</script>'],
                                 capture_output=True,text=True,encoding='utf-8',timeout=120)
            self.assertEqual(probe.returncode,0,probe.stderr)
            match=re.search(r'<body>(\d+),(\d+)</body>',probe.stdout)
            self.assertIsNotNone(match,probe.stdout)
            frame_width=1080-int(match[1])
            frame_height=900-int(match[2])
            self.check_site_dom(page, [*flags,'--user-data-dir='+str(root/'probe')])
            self.check_stability_dom(rendered, page, [*flags,'--user-data-dir='+str(root/'probe')])
            bridge = json.dumps(new_draft_case(root), ensure_ascii=False).replace('<', r'\u003c')
            gallery_checks='window.__newDraftCase='+bridge+';\n'+(SOURCE/'test_gallery_ui.js').read_text(encoding='utf-8')
            result=subprocess.run(['node','--check','-'],input=gallery_checks,capture_output=True,text=True,encoding='utf-8')
            self.assertEqual(result.returncode,0,result.stderr)
            result=subprocess.run(['node','--check','-'],input=RESEARCH_CHECKS,capture_output=True,text=True,encoding='utf-8')
            self.assertEqual(result.returncode,0,result.stderr)
            result=subprocess.run(['node','--check','-'],input=SEQUENCE_CHECKS,capture_output=True,text=True,encoding='utf-8')
            self.assertEqual(result.returncode,0,result.stderr)
            result=subprocess.run(['node','--check','-'],input=REFERENCE_CHECKS,capture_output=True,text=True,encoding='utf-8')
            self.assertEqual(result.returncode,0,result.stderr)
            for theme, width in ((theme, width) for theme in ('light', 'dark') for width in (1080,1440)):
                themed = rendered
                if theme == 'dark':
                    for name in ('theme-light.css', 'light-tune.css'):
                        themed = themed.replace((SOURCE/'ui'/name).read_text(encoding='utf-8'), '')
                cmd=[*flags,'--user-data-dir='+str(root/('profile-'+theme+'-'+str(width))),
                     f'--window-size={width+frame_width},900','--virtual-time-budget=15000','--dump-dom',page.as_uri()]
                self.check_stage2_dom(themed,gallery_checks,page,cmd,theme,width)
                self.check_reference_dom(themed,page,cmd,theme,width)
                for height in (720, 900):
                    sized = [f'--window-size={width+frame_width},{height+frame_height}' if arg.startswith('--window-size=') else arg for arg in cmd]
                    self.check_sequence_dom(themed,page,sized,theme,width,height)
                self.check_research_dom(themed,page,cmd,theme,width)
                page.write_text(themed.replace('</body>','<script>'+gallery_checks+'</script></body>'), encoding='utf-8')
                # Allow for slow CI CPUs without extending Chrome's virtual-time budget.
                result=subprocess.run(cmd,capture_output=True,text=True,encoding='utf-8',timeout=180)
                self.assertEqual(result.returncode,0,result.stderr)
                match=re.search(r'<pre id="gallery-test-result">(.*?)</pre>',result.stdout,re.S)
                self.assertIsNotNone(match,'DOM test did not finish: '+result.stderr)
                data=json.loads(html.unescape(match[1]))
                print('DOM:',theme,width,json.dumps({k:v for k,v in data.items() if k!='checks'},ensure_ascii=False))
                self.assertIsNone(data.get('error'),data.get('error'))
                self.assertEqual(data['viewport']['width'],width)
                self.assertEqual(data['errors'],[])
                self.assertEqual(data['overflow'],0)
                self.assertEqual(data['quickGrid'], {'cases': 140, 'overflow': 0})
                self.assertEqual(data['promptLayout'], {'cases': 2, 'overflow': 0})
                self.assertEqual(data['newDraft'], {'cases': 4, 'minimum': 265, 'overflow': 0})
                self.assertEqual(data['aiDrops'], {'normal': 8, 'concise': 8, 'pure': 10, 'overflow': 0})
                self.assertGreaterEqual(data['folderSwitch'], 20)
                self.assertEqual(data['actionMenus'], {'cases': 4, 'items': 20, 'overflow': 0})
                self.assertEqual(data['pureChat'], {'layouts': 4, 'overflow': 0, 'copies': 5, 'requests': 6, 'jobs': 2})
                self.assertGreaterEqual(data['passed'],2565)

    def test_frozen_ui_uses_only_bundled_files(self):
        with patch.object(sys, 'frozen', True, create=True), patch.object(Path, 'is_file', return_value=True):
            self.assertEqual(app.live_ui_dir(), SOURCE / 'ui')

    def test_main_serves_ui_via_loopback_http_to_avoid_webview2_html_limit(self):
        import urllib.error
        import urllib.request
        captured = {}
        class Event:
            def __iadd__(self, fn):
                return self
            def __isub__(self, fn):
                return self
        def create_window(title, **options):
            self.assertEqual(title, 'NovelAI-Shang 工作台')
            captured.update(options)
            return SimpleNamespace(events=SimpleNamespace(closing=Event()))
        def start(**kwargs):
            self.assertNotIn('icon', kwargs)
            self.assertNotIn('html', captured)
            url = captured['url']
            self.assertTrue(url.startswith('http://127.0.0.1:'))
            with urllib.request.urlopen(url) as resp:
                self.assertEqual(resp.status, 200)
                captured['served'] = resp.read().decode('utf-8')
            for path in ('missing.js', 'favicon.ico'):
                with self.subTest(path=path), self.assertRaises(urllib.error.HTTPError) as missing:
                    urllib.request.urlopen(url + path)
                self.assertEqual(missing.exception.code, 404)
        fake_webview = SimpleNamespace(create_window=create_window, start=start)
        with patch.dict(sys.modules, webview=fake_webview), patch.object(app, 'Api', return_value=SimpleNamespace(_store={})), patch.object(sys, 'argv', ['app.py']):
            app.main()
        self.assertEqual(captured['served'], app.render_ui_html())
        with self.assertRaises(Exception):
            urllib.request.urlopen(captured['url'], timeout=1)


if __name__ == '__main__':
    unittest.main()

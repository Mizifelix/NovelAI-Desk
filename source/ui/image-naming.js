'use strict';
const imageNameJobs=new Map(),imageNamingModes=new Map(),imageOrganizeQueued=new Set();
let imageNamingDefaultMode='prompt',imageOrganizeBatch=null,imageParallelBatch=null;
let imageOrganizingSettings={repeat:'skip',parallel_count:4,operation:'organize',scope:'unclassified'},imageOrganizingSave=null;
let imageNamingState=null,imageNamingOptions=null,imageNamingLoading=false,imageNamingRevision=0,imageNamingError='';
let imageNamingSave=Promise.resolve(),imageNamingConnections='';
const imageNamingCatalogs=new Map();
function imageActionApplied(result,organize,character){return character?result?.classified:organize?result?.organized:result?.renamed;}
function imageNamingReady(){
  return !!imageNamingState&&!imageNamingLoading&&!!imageNamingOptions&&
    $('imageAINameProvider').value===imageNamingState.active&&
    imageNamingOptions.pid===imageNamingState.active&&imageNamingOptions.model===imageNamingState.profiles[imageNamingState.active].model;
}
function syncImageNamingConnections(){
  const signature=JSON.stringify([aiState.profiles.map(p=>[p.id,p.name,p.provider,p.protocol,p.base_url]),chatState.profiles.map(p=>[p.id,p.label])]);
  if(signature===imageNamingConnections)return;
  imageNamingConnections=signature;
  imageNamingCatalogs.clear();
  const provider=$('imageAINameProvider'),account=$('imageAINameAccount');
  provider.replaceChildren(new Option('ChatGPT · 订阅','chatgpt'));
  for(const p of aiState.profiles)provider.add(new Option(p.name+' · API',p.id));
  account.replaceChildren();for(const p of chatState.profiles)account.add(new Option(p.label,p.id));
  if(imageNamingState){
    provider.value=imageNamingState.active;account.value=imageNamingState.profiles.chatgpt?.profile_id||'';
  }
}
function saveImageNamingSelection(){
  const snapshot=clone(imageNamingState),write=()=>api.save_ai_workspace('image-naming',snapshot);
  imageNamingSave=imageNamingSave.then(write,write);return imageNamingSave;
}
async function loadImageNamingOptions(){
  const pid=imageNamingState.active,profile=imageNamingState.profiles[pid],model=profile.model,profileId=profile.profile_id,revision=++imageNamingRevision;
  imageNamingOptions=null;imageNamingLoading=!!model;imageNamingError='';syncImageNamingUI();
  if(!model)return;
  try{
    const options=await api.ai_model_options(pid,model,profileId);
    if(revision!==imageNamingRevision)return;
    profile.options=clone(options.selected);imageNamingOptions={pid,model,image_input:options.image_input};
    await saveImageNamingSelection();
  }catch(error){
    if(revision!==imageNamingRevision)return;
    imageNamingOptions=null;imageNamingError=error.message||String(error);toast(imageNamingError,true);
  }finally{if(revision===imageNamingRevision){imageNamingLoading=false;syncImageNamingUI();}}
}
async function loadImageNamingModels(force=false){
  const pid=imageNamingState.active,profile=imageNamingState.profiles[pid],profileId=profile.profile_id,revision=++imageNamingRevision;
  const model=$('imageAINameModel'),custom=$('imageAINameCustom'),key=JSON.stringify([pid,profileId]);
  imageNamingOptions=null;imageNamingLoading=true;imageNamingError='';model.replaceChildren(new Option('读取模型…',''));custom.hidden=true;syncImageNamingUI();
  try{
    if(pid==='chatgpt'&&!profileId)throw new Error('先在 AI 助手登录 ChatGPT 账号，或选择已连接的 API');
    const catalog=!force&&imageNamingCatalogs.has(key)?imageNamingCatalogs.get(key):pid==='chatgpt'?await api.chatgpt_models(profileId):await api.ai_models(pid);
    if(revision!==imageNamingRevision)return;
    imageNamingCatalogs.set(key,catalog);model.replaceChildren();
    for(const item of catalog)model.add(new Option(item.name,pid==='chatgpt'?item.slug:item.id));
    if(profile.model&&![...model.options].some(item=>item.value===profile.model)){
      if(pid==='chatgpt')profile.model='';else model.add(new Option(profile.model+' · 自定义',profile.model));
    }
    if(!profile.model)profile.model=catalog.length?(pid==='chatgpt'?catalog[0].slug:catalog[0].id):'';
    if(pid!=='chatgpt')model.add(new Option('自定义模型 ID…','__custom__'));
    if(!profile.model){model.add(new Option('选择模型',''));}
    model.value=profile.model;model.title=profile.model;
    await loadImageNamingOptions();
  }catch(error){
    if(revision!==imageNamingRevision)return;
    imageNamingLoading=false;imageNamingOptions=null;imageNamingError=error.message||String(error);
    model.replaceChildren(new Option('模型读取失败',''));custom.hidden=pid==='chatgpt';custom.value=profile.model;
    toast(imageNamingError,true);syncImageNamingUI();
  }
}
async function changeImageNamingProvider(){
  const pid=$('imageAINameProvider').value;
  imageNamingState.active=pid;
  if(!imageNamingState.profiles[pid])imageNamingState.profiles[pid]={model:pid==='chatgpt'?chatState.model:aiState.profiles.find(p=>p.id===pid).model,options:{},profile_id:pid==='chatgpt'?chatState.active:null};
  $('imageAINameAccount').value=imageNamingState.profiles[pid].profile_id||'';
  return loadImageNamingModels();
}
async function chooseImageNamingModel(){
  const model=$('imageAINameModel'),custom=$('imageAINameCustom'),profile=imageNamingState.profiles[imageNamingState.active];
  custom.hidden=model.value!=='__custom__';
  if(!custom.hidden){
    ++imageNamingRevision;imageNamingLoading=false;imageNamingOptions=null;profile.model='';custom.value='';syncImageNamingUI();custom.focus();return;
  }
  profile.model=model.value;model.title=model.value;return loadImageNamingOptions();
}
function syncImageOrganizingBatchUI(){
  const button=$('imageAIOrganizeBatch');if(!button)return;
  const pending=[...batchSelection].filter(id=>!imageNameJobs.get(id)?.request.running&&!imageOrganizeQueued.has(id));
  button.disabled=!!imageOrganizingSave||!!imageOrganizeBatch?.running||!pending.length||deletingImage||movingImages||!imageNamingReady();
  $('imageAICharacterBatch').disabled=button.disabled;
  if($('promptAutoNameBatch'))$('promptAutoNameBatch').disabled=!!imageOrganizeBatch?.running||!batchSelection.size||deletingImage||movingImages||renamingImage;
  if($('batchUnifiedNameBtn'))$('batchUnifiedNameBtn').disabled=!!imageOrganizeBatch?.running||!batchSelection.size||deletingImage||movingImages||renamingImage;
  if($('unifySimilarBtn')){
    const uScope=$('unifySimilarScope')?.value||'unclassified';
    $('unifySimilarBtn').disabled=!selected||selected.missing||switchingImage||renamingImage||deletingImage||movingImages||(uScope==='selected'&&!batchSelection.size);
  }
  button.textContent=imageOrganizeBatch?.running?'整理中…':'AI 改名归档';
  button.title=`并发识别角色、命名并归档所选图片（待处理 ${pending.length} 张）`;
  const running=!!imageOrganizeBatch?.running,ready=imageNamingReady();
  if($('imageAIOrganizeAll')){
    $('imageAIOrganizeAll').disabled=!!imageOrganizingSave||running||!ready||(imageOrganizingSettings.scope==='selected'&&!batchSelection.size);
    $('imageAIOrganizeAll').textContent=running?'批量整理中…':'批量 · 识别改名并归档';
  }
  $('imageAINameBatchStop').hidden=!running;
  $('imageAINameBatchStop').disabled=!!imageOrganizeBatch?.cancelled;
  $('imageAINameBatchStatus').textContent=imageOrganizeBatch?.message||'';
  $('imageAIOrganizeBatchStatus').textContent=imageOrganizeBatch?.message||'';
}
function syncViewerNamingProgress(){
  const toggle=$('viewerNamingToggle'),batch=imageOrganizeBatch;
  const busy=batch?.running||Array.from(aiRequests.values()).some(task=>
    task.running&&(task.operation==='image_name'||task.operation==='character_sort'));
  toggle.classList.toggle('is-running',busy);
  toggle.textContent=batch?.running&&batch.total?batch.done+'/'+batch.total:busy?'整理中…':'命名/整理';
  toggle.title=batch?.running?batch.message:busy?'AI 正在命名或整理图片':'命名/整理 · F2 改名';
}
function syncImageNamingUI(){
  const button=$('imageAIOrganizeBtn');if(!button)return;
  syncViewerNamingProgress();
  syncImageNamingConnections();
  const id=selected?.id,job=id?imageNameJobs.get(id):null;
  const running=!!job?.request.running,queued=imageOrganizeQueued.has(id);
  const disabled=!id||selected.missing||running||queued||switchingImage||!imageNamingReady();
  button.disabled=disabled;$('imageAICharacterBtn').disabled=disabled;
  button.textContent=queued?'等待整理…':running&&job.organize&&!job.character?'整理中…':'当前 · 命名＋归档';
  $('imageAICharacterBtn').textContent=running&&job.character?'归档中…':'当前 · 按角色归档';
  $('imageAINameMode').disabled=false;
  $('imageAINameMode').title='提示词模式只传精简正面线索；看图模式发送最长边 448 px 的 JPEG 副本。命名与归档优先关闭或降低思考，不改变聊天设置。';
  $('imageAINameMode').value=characterSortSettingsReady?characterSortSettings.mode:(id?(imageNamingModes.get(id)||imageNamingDefaultMode):imageNamingDefaultMode);
  $('imageAINameProvider').disabled=!imageNamingState;
  $('imageAINameAccount').hidden=imageNamingState?.active!=='chatgpt';
  $('imageAINameModel').disabled=!imageNamingState||imageNamingLoading;
  $('imageAINameRefresh').disabled=!imageNamingState||imageNamingLoading;
  $('imageAINameStatus').textContent=imageNamingError||(queued?'已加入整理队列':job?.message||selected?.character_sort?.message||'');
  $('imageAINameStatus').classList.toggle('error',!!imageNamingError||!!job?.error);
  $('imageAINameCandidate').hidden=!!job?.character||!job?.result||job.result.renamed||running;
  $('imageAINameCandidate').disabled=!id||selected.missing;
  $('imageAIToolsStatus').textContent=imageNamingError||(imageOrganizeBatch?.running?imageOrganizeBatch.message:running?job.message:imageNamingState?.profiles[imageNamingState.active]?.model||'选择模型');
  syncImageOrganizingBatchUI();syncCharacterSortingUI();
}
function imageNamingSelection(character=false){
  if(!imageNamingReady())throw new Error('请先选择命名模型，等待模型设置读取完成');
  const pid=imageNamingState.active,profile=imageNamingState.profiles[pid];
  const mode=characterSortSettingsReady?characterSortSettings.mode:($('imageAINameMode')?.value||'auto');
  return {selection:{pid,model:profile.model,reasoning:clone(profile.options),workspace_id:'image-naming'},mode,profileId:pid==='chatgpt'?profile.profile_id:null,autoRenameFolderRole:characterSortSettings.auto_rename_folder_role===true,cleanupEmpty:$('autoCleanupEmptyFolders')?.checked!==false};
}
function applyNamingRoles(id,characters,changes,live=false){
  let changed=false;
  for(const change of changes){
    if(live&&change.prompt_revision!=null&&
       (draft.prompt_revision!==change.prompt_revision||draft.prompt_version!==change.prompt_version))continue;
    const index=change.core_id?characters.findIndex((c,i)=>(c.core_id||'image:'+id+':character:'+(i+1))===change.core_id):change.index;
    if((index<0||index===characters.length)&&!change.before&&change.index===characters.length){
      characters.push({core_id:change.core_id,name:change.after,positive:'',negative:'',centers:[{x:0.5,y:0.5}]});
      changed=true;
    }else if(characters[index]?.name.trim()===change.before){
      characters[index].name=change.after;
      changed=true;
    }
  }
  return changed;
}
function applyNamingItem(item,changes=[],inputTitle=null){
  const {id,title,folder,path}=item;
  const card=images.find(image=>image.id===id);
  if(card){
    Object.assign(card,{title,folder});
    if(item.character_sort)card.character_sort=item.character_sort;
    patchGalleryCard(card);
  }
  if(selected?.id===id){
    const previousTitle=selected.title;
    // Keep the decoded image and metadata. A naming response contains no pixels.
    Object.assign(selected,{title,folder,path});
    if(item.character_sort)selected.character_sort=item.character_sort;
    if(item.snapshot)selected.snapshot=item.snapshot;
    else if(changes.length&&selected.snapshot)applyNamingRoles(id,selected.snapshot.characters,changes);
    const input=$('imageTitle');
    if(input.value===(inputTitle??previousTitle))input.value=title;
    input.title=path;
    syncImageTitleState();
    if($('imagePreviewDialog').open)void updateImagePreview();
  }
  if(draftImageId===id&&changes.length&&applyNamingRoles(id,draft.characters,changes,true)){
    renderCharacters();persist();
  }
}
async function runImageAIAction(image,options,organize,character=false){
  const imageId=image.id;if(imageNameJobs.get(imageId)?.request.running)return null;
  const isOrganize=options.requestId?(options.autoOrganize===true):organize;
  const isCharacter=options.requestId?!isOrganize:character;
  const {selection,mode,profileId}=options,workspaceId='image:'+imageId;
  let request=null,job=null,failure=null;
  try{
    request=beginAIRequest(selection,isCharacter?'character_sort':'image_name',{requestId:options.requestId,workspaceId,cid:'',conversationTitle:'',
      workspaceTitle:image.title,target:{kind:'image',image_id:imageId},profileId});
    job={request,organize:isOrganize,character:isCharacter,result:null,error:null,inputTitle:selected?.id===imageId?$('imageTitle').value:null,
      message:isCharacter?'正在识别主要角色…':(mode==='prompt'?'正在按提示词':'正在识别并')+(isOrganize?'命名和归档…':'命名…')};
    imageNameJobs.set(imageId,job);syncImageNamingUI();request.dispatched=true;
    const method=isCharacter?'ai_sort_image_by_character':isOrganize?'ai_organize_image':'ai_name_image';
    const result=options.requestId?await api.generated_character_sort_result(imageId,options.requestId)
      :isCharacter||isOrganize?await api[method](selection.pid,imageId,selection.model,selection.reasoning,request.id,mode,profileId,workspaceId,options.autoRenameFolderRole===true,options.cleanupEmpty===true)
      :await api[method](selection.pid,imageId,selection.model,selection.reasoning,request.id,mode,profileId,workspaceId,options.autoRenameFolderRole===true);
    const {image:updated,...receipt}=result;
    job.result=receipt;
    const applied=imageActionApplied(result,isOrganize,isCharacter);
    job.message=isCharacter?characterSourceLabel(result.source_mode)+' · '+result.message:applied?(isOrganize?'已命名并归档到 '+result.folder+'：':'已命名：')+result.title
      :'建议名：'+result.title+(isOrganize?' · 文件夹：'+result.folder:'')+' · '+result.message;
    if(applied&&result.cleaned_folders?.length)job.message+='（已自动清理空夹：'+result.cleaned_folders.join('、')+'）';
    request.message=job.message;request.applied=applied;
    if(applied&&updated){
      const changes=result.role_changes??(result.role_name_change?[{index:0,...result.role_name_change}]:[]);
      applyNamingItem({...updated,character_sort:result.classification},changes,job.inputTitle);
    }else if(isCharacter&&result.classification){
      const card=images.find(row=>row.id===imageId);
      if(card){card.character_sort=result.classification;patchGalleryCard(card);}
      if(selected?.id===imageId)selected.character_sort=result.classification;
    }
    if(!options.deferRefresh){
      if(result.cleaned_folders?.length)await syncAutoCleanedFolders();
      await queueGalleryRefresh();
    }
    const unknown=isCharacter&&result.classification?.status==='unrecognized';
    if(!unknown||!options.requestId)toast(job.message,!applied&&!unknown);
  }catch(error){
    failure=error;
    const applied=imageActionApplied(job?.result,isOrganize,isCharacter);
    const message=(applied?'图片已处理，后续刷新失败：':isCharacter?'角色归档失败：':isOrganize?'AI 整理失败：':'AI 命名失败：')+(error.message||String(error));
    if(job){job.error=error;job.message=message;}
    if(request)request.message=message;
    toast(message,true);
  }finally{
    if(request)await endAIRequest(request,failure);
    syncImageNamingUI();
  }
  return job?.result||null;
}
async function requestImageAIName(organize=false,character=false){
  if(!selected||selected.missing||switchingImage||!imageNamingReady()||imageOrganizeQueued.has(selected.id))return;
  const image={id:selected.id,title:selected.title},options=imageNamingSelection(character);
  await flushPendingImageDraft();
  return runImageAIAction(image,options,organize,character);
}
async function requestImageAIBatchOrganize(organize=true,all=false,character=false,unrecognized=false,parallel=true,unclassifiedOnly=false,groupIds=null){
  if(imageOrganizeBatch?.running||deletingImage||movingImages||!imageNamingReady())return;
  const settings=clone(imageOrganizingSettings),options=imageNamingSelection(character),selection=groupIds??(all?null:[...batchSelection]);
  const concurrency=parallel?settings.parallel_count:1;
  if(!Number.isSafeInteger(concurrency)||concurrency<1){toast('并发数量须为正整数',true);return;}
  const batch={running:true,character,cancelled:false,total:0,done:0,failed:0,skipped:0,active:0,queued:new Set(),message:'正在读取待整理图片…'};
  imageOrganizeBatch=batch;syncImageNamingUI();
  const update=()=>{
    batch.message=`${character?'已按角色归档':organize?'已命名并归档':'已命名'} ${batch.done} / ${batch.total}${batch.active?' · 并发进行中 '+batch.active:''}${batch.failed?' · 未完成 '+batch.failed:''}${batch.skipped?' · 跳过 '+batch.skipped:''}`;
    syncImageNamingUI();
  };
  try{
    await flushPendingImageDraft();
    const action=character?'character':organize?'organize':'name',skip=settings.repeat==='skip'&&!unrecognized&&!unclassifiedOnly;
    const targets=unclassifiedOnly?await api.ai_unclassified_image_targets():unrecognized?await api.ai_unrecognized_image_targets():await api.ai_image_processing_targets(action,selection,skip);
    const chosen=targets.filter(image=>{
      const job=imageNameJobs.get(image.id),done=skip&&job?.organize===organize&&!!job?.character===character&&imageActionApplied(job?.result,organize,character);
      if(done||job?.request.running||imageOrganizeQueued.has(image.id)){batch.skipped++;return false;}
      return true;
    });
    batch.total=chosen.length;
    for(const image of chosen){imageOrganizeQueued.add(image.id);batch.queued.add(image.id);}
    let cursor=0;
    const worker=async()=>{
      while(!batch.cancelled&&cursor<chosen.length){
        const image=chosen[cursor++];batch.queued.delete(image.id);imageOrganizeQueued.delete(image.id);batch.active++;update();
        try{
          const result=await runImageAIAction(image,{...options,deferRefresh:true},organize,character);
          if(imageActionApplied(result,organize,character))batch.done++;else batch.failed++;
        }catch(error){
          if(imageActionApplied(imageNameJobs.get(image.id)?.result,organize,character))batch.done++;else batch.failed++;
          toast('图片处理状态更新失败：'+(error.message||String(error)),true);
        }finally{
          batch.active--;update();
        }
      }
    };
    await Promise.all(Array.from({length:Math.min(concurrency,chosen.length)},worker));
    if(!batch.total)batch.message=unclassifiedOnly?'没有未归类或未识别的图片':skip?'没有待整理图片 · 已跳过已完成图':'没有可处理的图片';
    if(batch.cancelled)batch.message+=' · 已停止后续图片';
  }catch(error){batch.message='批量处理失败：'+(error.message||String(error));toast(batch.message,true);}
  finally{
    for(const id of batch.queued)imageOrganizeQueued.delete(id);
    batch.queued.clear();batch.running=false;syncImageNamingUI();
    await syncAutoCleanedFolders();await refreshImages(true);
  }
}
function stopImageOrganizingBatch(batch){
  batch.cancelled=true;
  for(const id of batch.queued)imageOrganizeQueued.delete(id);
  batch.queued.clear();syncImageNamingUI();
}
function runStreamlinedBatchOrganize(){
  if(imageOrganizingSave)return;
  const {scope}=imageOrganizingSettings;
  return requestImageAIBatchOrganize(true,scope!=='selected',false,false,true,scope==='unclassified');
}
async function bindImageNaming(){
  const row=document.createElement('div');row.className='image-ai-name-row';
  const mode=document.createElement('select');mode.id='imageAINameMode';mode.setAttribute('aria-label','AI 识别与整理依据');
  mode.add(new Option('自动·看图优先','auto'));mode.add(new Option('仅提示词（省额度）','prompt'));mode.add(new Option('始终看图','image'));
  mode.title='自动根据模型是否支持看图决定发图或按提示词；每张图片一次 AI 调用';
  mode.onchange=async()=>{
    imageNamingDefaultMode=mode.value;if(selected)imageNamingModes.set(selected.id,mode.value);
    if(characterSortSettingsReady){
      const before={...characterSortSettings};characterSortSettings={...characterSortSettings,mode:mode.value};syncCharacterSortingUI();
      try{await saveCharacterSorting();}catch(error){characterSortSettings=before;syncCharacterSortingUI();toast(error.message||String(error),true);}
    }
  };
  const character=document.createElement('button');character.id='imageAICharacterBtn';character.type='button';character.className='accent-btn';character.textContent='当前 · 按角色归档';
  character.title='对当前图片一键识别首个角色并归入角色文件夹';character.onclick=()=>requestImageAIName(true,true);
  const organize=document.createElement('button');organize.id='imageAIOrganizeBtn';organize.type='button';organize.className='quiet';organize.textContent='当前 · 命名＋归档';
  organize.title='对当前图片一次 AI 调用完成命名并按角色归档';organize.onclick=()=>requestImageAIName(true,false);
  const allOrganize=document.createElement('button');allOrganize.id='imageAIOrganizeAll';allOrganize.type='button';allOrganize.className='primary';allOrganize.textContent='批量 · 识别改名并归档';
  allOrganize.title='批量并发识别角色、重命名并归档（自动清理变空旧夹）';allOrganize.onclick=runStreamlinedBatchOrganize;

  const settings=document.createElement('div');settings.className='image-ai-model-row';
  const provider=document.createElement('select');provider.id='imageAINameProvider';provider.setAttribute('aria-label','命名 AI 连接');provider.onchange=changeImageNamingProvider;
  const account=document.createElement('select');account.id='imageAINameAccount';account.setAttribute('aria-label','命名 ChatGPT 账号');account.hidden=true;
  account.onchange=()=>{const profile=imageNamingState.profiles.chatgpt;profile.profile_id=account.value;profile.model='';return loadImageNamingModels();};
  const model=document.createElement('select');model.id='imageAINameModel';model.setAttribute('aria-label','命名与整理模型');model.onchange=chooseImageNamingModel;
  const custom=document.createElement('input');custom.id='imageAINameCustom';custom.placeholder='模型 ID';custom.setAttribute('aria-label','自定义命名模型 ID');custom.hidden=true;
  custom.oninput=()=>{++imageNamingRevision;imageNamingOptions=null;imageNamingLoading=false;imageNamingState.profiles[imageNamingState.active].model=custom.value.trim();syncImageNamingUI();};
  custom.onchange=()=>loadImageNamingOptions();
  const refresh=document.createElement('button');refresh.id='imageAINameRefresh';refresh.type='button';refresh.className='quiet';refresh.textContent='↻';refresh.title='刷新命名模型';refresh.setAttribute('aria-label','刷新命名模型');refresh.onclick=()=>loadImageNamingModels(true);
  settings.append(provider,account,model,custom,mode,refresh);
  row.append(character,allOrganize,organize);

  const allRow=document.createElement('div');allRow.className='image-ai-all-row';
  const scope=document.createElement('select');scope.id='imageAIParallelScope';scope.setAttribute('aria-label','批量整理范围');
  scope.add(new Option('仅未归类 / 未识别','unclassified'));scope.add(new Option('全库（跳过已整理）','skip'));scope.add(new Option('全库（重新整理全部）','force'));scope.add(new Option('当前已选图片','selected'));
  const countLabel=document.createElement('label');countLabel.className='image-parallel-inline';countLabel.append('并发');
  const countInput=document.createElement('input');countInput.id='imageAIParallelCount';countInput.type='number';countInput.min='1';countInput.max='16';countInput.step='1';countInput.setAttribute('aria-label','并发数');
  countLabel.append(countInput);
  const stop=document.createElement('button');stop.id='imageAINameBatchStop';stop.type='button';stop.className='quiet';stop.textContent='停止后续';stop.hidden=true;
  stop.onclick=()=>{if(imageOrganizeBatch)stopImageOrganizingBatch(imageOrganizeBatch);};
  const allStatus=document.createElement('span');allStatus.id='imageAINameBatchStatus';allStatus.setAttribute('role','status');
  allRow.append(scope,countLabel,stop,allStatus);

  const unifyRow=document.createElement('div');unifyRow.className='image-ai-unify-row';
  const unifyScope=document.createElement('select');unifyScope.id='unifySimilarScope';unifyScope.setAttribute('aria-label','按当前图近似统一范围');
  unifyScope.add(new Option('仅未整理 / 未识别图','unclassified'));unifyScope.add(new Option('全库所有近似图','all'));unifyScope.add(new Option('当前多选中的近似图','selected'));
  unifyScope.onchange=()=>syncImageOrganizingBatchUI();
  const unifyBtn=document.createElement('button');unifyBtn.id='unifySimilarBtn';unifyBtn.type='button';unifyBtn.className='quiet';unifyBtn.textContent='按此图近似统一命名(0额度)';
  unifyBtn.title='以当前图片的名称、角色名和提示词为样板，免费统一图库中提示词近似的图片名称、角色并顺手归入已有角色夹';
  const result=document.createElement('div');result.className='image-ai-name-result';
  const status=document.createElement('span');status.id='imageAINameStatus';status.setAttribute('role','status');
  const candidate=document.createElement('button');candidate.id='imageAINameCandidate';candidate.type='button';candidate.className='text-btn';candidate.textContent='填入名称';candidate.hidden=true;
  candidate.title='仅填入名称框，检查后点击“改名”';
  candidate.onclick=()=>{
    const job=selected&&imageNameJobs.get(selected.id);
    if(job?.result&&!job.result.renamed){$('imageTitle').value=job.result.title;syncImageTitleState();focusImageTitle();}
  };
  const tools=document.createElement('details');tools.id='imageAITools';tools.className='image-ai-tools';
  const summary=document.createElement('summary');summary.append('AI 命名 / 整理');
  const toolStatus=document.createElement('span');toolStatus.id='imageAIToolsStatus';summary.append(toolStatus);
  unifyRow.append(unifyScope,unifyBtn);
  const body=document.createElement('div');body.className='image-ai-tools-body';
  result.append(status,candidate);body.append(settings,row,allRow,unifyRow,result);
  tools.append(summary,body);document.querySelector('.image-filebar').after(tools);
  tools.open=!$('viewerNamingDrawer').hidden;

  const applyBatchZeroCostRenameResult=async(res,emptyMsg,verbLabel)=>{
    const items=res?.items||[];
    for(const item of items)applyNamingItem(item,item.renamed_roles);
    if(res.cleaned_folders?.length)await syncAutoCleanedFolders();
    await refreshImages(true);
    if(!res?.updated){toast(emptyMsg);return;}
    toast(`已${verbLabel} ${res.updated} 张（对齐角色 ${res.role_updated||0} 张 · 归档 ${res.archived||0} 张）`);
  };
  unifyBtn.onclick=async()=>{
    if(!selected||selected.missing||renamingImage||deletingImage||movingImages)return;
    const targetScope=unifyScope.value||'unclassified';
    if(targetScope==='selected'&&!batchSelection.size){toast('请先在图库多选要对比的图片',true);return;}
    renamingImage=true;syncImageOrganizingBatchUI();
    try{
      if(typeof flush==='function')await flush();
      const res=await api.unify_naming_from_reference(selected.id,targetScope,targetScope==='selected'?[...batchSelection]:null,$('autoCleanupEmptyFolders')?.checked!==false);
      await applyBatchZeroCostRenameResult(res,'图库中没有与当前图片提示词足够近似的待整理图片','按此图近似统一命名');
    }catch(error){toast(error.message||String(error),true);}
    finally{renamingImage=false;syncImageOrganizingBatchUI();}
  };

  const batch=document.createElement('button');batch.id='imageAIOrganizeBatch';batch.type='button';batch.className='accent-btn';batch.textContent='识别改名并归档';batch.onclick=()=>requestImageAIBatchOrganize(true,false,false,false,true,false);
  batch.title='并发识别角色、命名并归档所选图片';
  const batchStatus=document.createElement('span');batchStatus.id='imageAIOrganizeBatchStatus';batchStatus.setAttribute('role','status');
  const batchCharacter=document.createElement('button');batchCharacter.id='imageAICharacterBatch';batchCharacter.type='button';batchCharacter.className='quiet';batchCharacter.textContent='按角色归档';batchCharacter.onclick=()=>requestImageAIBatchOrganize(true,false,true,false,true,false);
  const batchPromptName=document.createElement('button');batchPromptName.id='promptAutoNameBatch';batchPromptName.type='button';batchPromptName.className='quiet';batchPromptName.textContent='提示词命名(0额度)';
  batchPromptName.title='用图库已有角色和提示词免费批量补全全部角色名＋图名，命中已有文件夹自动按首角色归档';
  batchPromptName.onclick=async()=>{
    const ids=[...batchSelection];if(!ids.length||renamingImage||deletingImage||movingImages)return;
    renamingImage=true;syncImageOrganizingBatchUI();
    try{
      await flushPendingImageDraft();
      const res=await api.batch_auto_name_from_prompt(ids,$('autoCleanupEmptyFolders')?.checked!==false);
      await applyBatchZeroCostRenameResult(res,'所选图片没有可用的提示词命名信息','免费命名');
    }catch(error){toast(error.message||String(error),true);}
    finally{renamingImage=false;syncImageOrganizingBatchUI();}
  };
  const batchRoleInput=document.createElement('input');batchRoleInput.id='batchUnifiedRoleInput';batchRoleInput.type='text';batchRoleInput.maxLength=120;batchRoleInput.placeholder='自定义角色名（多人用 、 隔开）';batchRoleInput.setAttribute('aria-label','批量自定义角色名');
  const batchUnifiedInput=document.createElement('input');batchUnifiedInput.id='batchUnifiedNameInput';batchUnifiedInput.type='text';batchUnifiedInput.maxLength=120;batchUnifiedInput.placeholder='图名（留空自动写：角色 · 词）';batchUnifiedInput.setAttribute('aria-label','多选统一名称');
  const batchCreateFolderWrap=document.createElement('label');batchCreateFolderWrap.className='batch-unify-folder-toggle';batchCreateFolderWrap.title='勾选后按首角色归档，尚无该角色文件夹时自动新建';
  const batchCreateFolder=document.createElement('input');batchCreateFolder.id='batchUnifiedCreateFolder';batchCreateFolder.type='checkbox';batchCreateFolder.checked=true;
  batchCreateFolderWrap.append(batchCreateFolder,'按角色建夹归档');
  const batchUnifiedBtn=document.createElement('button');batchUnifiedBtn.id='batchUnifiedNameBtn';batchUnifiedBtn.type='button';batchUnifiedBtn.className='quiet';batchUnifiedBtn.textContent='分配角色并命名(0额度)';
  batchUnifiedBtn.title='把所选图片统一分配为你填的角色名（可留空名称由程序自动写「角色 · 提示词关键词」），并自动建夹归档与作为后续自动识别样本';
  for(const inp of [batchRoleInput,batchUnifiedInput]){
    inp.onkeydown=event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();batchUnifiedBtn.click();}};
  }
  batchUnifiedBtn.onclick=async()=>{
    const ids=[...batchSelection];if(!ids.length||renamingImage||deletingImage||movingImages)return;
    renamingImage=true;syncImageOrganizingBatchUI();
    try{
      if(typeof flush==='function')await flush();
      const baseName=batchUnifiedInput.value.trim(),roleNames=batchRoleInput.value.trim(),createFolder=!!batchCreateFolder.checked;
      const res=await api.batch_unify_name_images(ids,baseName,selected?selected.id:null,$('autoCleanupEmptyFolders')?.checked!==false,roleNames||null,createFolder);
      await applyBatchZeroCostRenameResult(res,'没有修改任何所选图片','分配角色并命名');
    }catch(error){toast(error.message||String(error),true);}
    finally{renamingImage=false;syncImageOrganizingBatchUI();}
  };
  $('batchBar').append(batch,batchCharacter,batchPromptName,batchRoleInput,batchUnifiedInput,batchCreateFolderWrap,batchUnifiedBtn,batchStatus);

  const stored=await api.image_organizing_settings();
  // 旧存储的 all + skip 对应两个界面范围；会话内保留实际确认的那一个。
  imageOrganizingSettings={...stored,scope:stored.scope==='selected'?'selected':stored.repeat==='all'?'force':'unclassified'};
  const restoreBatchPref=()=>{
    scope.value=imageOrganizingSettings.scope;
    countInput.value=imageOrganizingSettings.parallel_count;
  };
  restoreBatchPref();
  const saveBatchPref=async()=>{
    const count=Number(countInput.value);
    if(!Number.isSafeInteger(count)||count<1){restoreBatchPref();syncImageOrganizingBatchUI();toast('并发数量须为正整数',true);return;}
    const next={repeat:scope.value==='force'?'all':'skip',parallel_count:count,operation:'organize',scope:scope.value};
    const save=async()=>{
      await api.save_image_organizing_settings({...next,scope:next.scope==='selected'?'selected':'all'});
      imageOrganizingSettings=next;
    };
    const pending=imageOrganizingSave?imageOrganizingSave.then(save,save):save();
    imageOrganizingSave=pending;
    syncImageOrganizingBatchUI();
    try{await pending;}
    catch(error){toast('整理设置未保存：'+error.message,true);}
    finally{
      if(imageOrganizingSave===pending){
        imageOrganizingSave=null;restoreBatchPref();syncImageOrganizingBatchUI();
      }
    }
  };
  scope.onchange=saveBatchPref;countInput.onchange=saveBatchPref;
  // Character sorting appends its row to the original details element.
  const sorting=bindCharacterSorting();
  body.append(tools.querySelector('.character-sort-controls'));
  await sorting;syncImageNamingUI();
  imageNamingState=await api.ai_workspace_state('image-naming');
  if(!Object.keys(imageNamingState.profiles).length&&!localAIProfiles[currentAI()]){imageNamingState.active=currentAI();}
  $('imageAINameProvider').value=imageNamingState.active;
  if(!$('imageAINameProvider').value){imageNamingError='命名连接已移除，请重新选择';syncImageNamingUI();return;}
  await changeImageNamingProvider();
}

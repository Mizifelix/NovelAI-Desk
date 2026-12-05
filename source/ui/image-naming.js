'use strict';
const imageNameJobs=new Map(),imageNamingModes=new Map(),imageOrganizeQueued=new Set();
let imageNamingDefaultMode='prompt',imageOrganizeBatch=null,imageParallelBatch=null;
let imageOrganizingSettings={repeat:'skip',parallel_count:4,operation:'organize',scope:'all'},imageOrganizingSave=Promise.resolve();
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
  const signature=JSON.stringify([aiState.profiles.map(p=>[p.id,p.name]),chatState.profiles.map(p=>[p.id,p.label])]);
  if(signature===imageNamingConnections)return;
  imageNamingConnections=signature;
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
  button.disabled=!!imageOrganizeBatch?.running||!pending.length||deletingImage||movingImages||!imageNamingReady();
  $('imageAICharacterBatch').disabled=button.disabled;
  button.textContent=imageOrganizeBatch?.running?'整理中…':`AI 命名＋整理${pending.length?'（'+pending.length+'）':''}`;
  const running=!!imageOrganizeBatch?.running,ready=imageNamingReady();
  $('imageAINameAll').disabled=running||!ready;
  $('imageAIOrganizeAll').disabled=running||!ready;
  $('imageAICharacterAll').disabled=running||!ready;
  $('imageAINameBatchStop').hidden=!running;
  $('imageAINameBatchStop').disabled=!!imageOrganizeBatch?.cancelled;
  $('imageAINameBatchStatus').textContent=imageOrganizeBatch?.message||'';
  $('imageAIOrganizeBatchStatus').textContent=imageOrganizeBatch?.message||'';
  syncImageParallelUI();
}
function syncImageNamingUI(){
  const button=$('imageAINameBtn');if(!button)return;
  syncImageNamingConnections();
  const id=selected?.id,job=id?imageNameJobs.get(id):null;
  const running=!!job?.request.running,queued=imageOrganizeQueued.has(id);
  const disabled=!id||selected.missing||running||queued||switchingImage||!imageNamingReady();
  button.disabled=disabled;$('imageAIOrganizeBtn').disabled=disabled;$('imageAICharacterBtn').disabled=disabled;
  button.textContent=running&&!job.organize?'命名中…':'AI 命名';
  $('imageAIOrganizeBtn').textContent=queued?'等待整理…':running&&job.organize&&!job.character?'整理中…':'AI 命名＋整理';
  $('imageAICharacterBtn').textContent=running&&job.character?'识别归档中…':'按角色归档';
  $('imageAINameMode').disabled=false;
  $('imageAINameMode').value=id?(imageNamingModes.get(id)||imageNamingDefaultMode):imageNamingDefaultMode;
  $('imageAINameProvider').disabled=!imageNamingState;
  $('imageAINameAccount').hidden=imageNamingState?.active!=='chatgpt';
  $('imageAINameModel').disabled=!imageNamingState||imageNamingLoading;
  $('imageAINameRefresh').disabled=!imageNamingState||imageNamingLoading;
  $('imageAINameStatus').textContent=imageNamingError||(queued?'已加入整理队列':job?.message||selected?.character_sort?.message||'');
  $('imageAINameStatus').classList.toggle('error',!!imageNamingError||!!job?.error);
  $('imageAINameCandidate').hidden=!!job?.character||!job?.result||job.result.renamed||running;
  $('imageAINameCandidate').disabled=!id||selected.missing;
  $('imageAIToolsStatus').textContent=imageNamingError||(imageParallelBatch?.running?imageParallelBatch.message:imageOrganizeBatch?.running?imageOrganizeBatch.message:running?job.message:imageNamingState?.profiles[imageNamingState.active]?.model||'选择模型');
  syncImageOrganizingBatchUI();syncCharacterSortingUI();
}
function imageNamingSelection(character=false){
  if(!imageNamingReady())throw new Error('请先选择命名模型，等待模型设置读取完成');
  const pid=imageNamingState.active,profile=imageNamingState.profiles[pid];
  return {selection:{pid,model:profile.model,reasoning:clone(profile.options),workspace_id:'image-naming'},mode:character?characterSortSettings.mode:$('imageAINameMode').value,profileId:pid==='chatgpt'?profile.profile_id:null};
}
async function runImageAIAction(image,options,organize,character=false){
  const imageId=image.id;if(imageNameJobs.get(imageId)?.request.running)return null;
  const {selection,mode,profileId}=options,workspaceId='image:'+imageId;
  let request=null,job=null,failure=null;
  try{
    request=beginAIRequest(selection,character?'character_sort':'image_name',{requestId:options.requestId,workspaceId,cid:'',conversationTitle:'',
      workspaceTitle:image.title,target:{kind:'image',image_id:imageId},profileId});
    job={request,organize,character,result:null,error:null,inputTitle:selected?.id===imageId?$('imageTitle').value:null,
      message:character?'正在识别主要角色…':(mode==='image'?'正在看图':'正在按提示词')+(organize?'命名和分类…':'命名…')};
    imageNameJobs.set(imageId,job);syncImageNamingUI();request.dispatched=true;
    const method=character?'ai_sort_image_by_character':organize?'ai_organize_image':'ai_name_image';
    const result=options.requestId?await api.generated_character_sort_result(imageId,options.requestId)
      :await api[method](selection.pid,imageId,selection.model,selection.reasoning,request.id,mode,profileId,workspaceId);
    job.result=result;
    const applied=imageActionApplied(result,organize,character);
    job.message=character?characterSourceLabel(result.source_mode)+' · '+result.message:applied?(organize?'已整理到 '+result.folder+'：':'已命名：')+result.title
      :'建议名：'+result.title+(organize?' · 文件夹：'+result.folder:'')+' · '+result.message;
    request.message=job.message;request.applied=applied;
    // Naming and organizing always update the captured image, never a later selection.
    if((result.renamed||result.classified)&&selected?.id===imageId){
      selected=result.image;
      if($('imageTitle').value===job.inputTitle)$('imageTitle').value=selected.title;
      $('imageTitle').title=selected.path;
      if($('imagePreviewDialog').open)updateImagePreview();
    }
    if(character&&selected?.id===imageId)selected.character_sort=result.classification;
    if(applied&&organize)batchSelection.delete(imageId);
    await refreshImages(true);
    const unknown=character&&result.classification?.status==='unrecognized';
    if(!unknown||!options.requestId)toast(job.message,!applied&&!unknown);
  }catch(error){
    failure=error;
    const applied=imageActionApplied(job?.result,organize,character);
    const message=(applied?'图片已处理，后续刷新失败：':character?'角色归档失败：':organize?'AI 整理失败：':'AI 命名失败：')+(error.message||String(error));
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
  return runImageAIAction({id:selected.id,title:selected.title},imageNamingSelection(character),organize,character);
}
async function requestImageAIBatchOrganize(organize=true,all=false,character=false,unrecognized=false,parallel=false){
  if((parallel?imageParallelBatch:imageOrganizeBatch)?.running||deletingImage||movingImages||!imageNamingReady())return;
  const settings=clone(imageOrganizingSettings),options=imageNamingSelection(character),selection=all?null:[...batchSelection];
  const concurrency=parallel?settings.parallel_count:1;
  if(!Number.isSafeInteger(concurrency)||concurrency<1){toast('并行数量须为正整数',true);return;}
  const batch={running:true,character,cancelled:false,total:0,done:0,failed:0,skipped:0,active:0,queued:new Set(),message:'正在读取图片…'};
  if(parallel)imageParallelBatch=batch;else imageOrganizeBatch=batch;
  syncImageNamingUI();
  const update=()=>{
    batch.message=`${parallel?'并行 · ':''}${character?'已按角色归档':organize?'已整理':'已命名'} ${batch.done} / ${batch.total}${batch.active?' · 进行中 '+batch.active:''}${batch.failed?' · 未完成 '+batch.failed:''}${batch.skipped?' · 跳过 '+batch.skipped:''}`;
    syncImageNamingUI();
  };
  try{
    const action=character?'character':organize?'organize':'name',skip=settings.repeat==='skip'&&!unrecognized;
    const targets=unrecognized?await api.ai_unrecognized_image_targets():await api.ai_image_processing_targets(action,selection,skip);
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
          const result=await runImageAIAction(image,options,organize,character);
          if(imageActionApplied(result,organize,character))batch.done++;else batch.failed++;
        }catch(error){
          if(imageActionApplied(imageNameJobs.get(image.id)?.result,organize,character))batch.done++;else batch.failed++;
          toast('图片处理状态更新失败：'+(error.message||String(error)),true);
        }finally{batch.active--;update();}
      }
    };
    await Promise.all(Array.from({length:Math.min(concurrency,chosen.length)},worker));
    if(!batch.total)batch.message=skip?'没有待整理图片 · 已跳过已完成及进行中的图片':'没有可处理的图片';
    if(batch.cancelled)batch.message+=' · 已停止后续图片';
  }catch(error){batch.message='批量处理失败：'+(error.message||String(error));toast(batch.message,true);}
  finally{
    for(const id of batch.queued)imageOrganizeQueued.delete(id);
    batch.queued.clear();batch.running=false;syncImageNamingUI();
  }
}
function stopImageOrganizingBatch(batch){
  batch.cancelled=true;
  for(const id of batch.queued)imageOrganizeQueued.delete(id);
  batch.queued.clear();syncImageNamingUI();
}
function syncImageParallelUI(){
  const button=$('imageAIParallelStart');if(!button)return;
  const running=!!imageParallelBatch?.running;
  button.disabled=running||!imageNamingReady()||deletingImage||movingImages||(imageOrganizingSettings.scope==='selected'&&!batchSelection.size);
  $('imageAIParallelStop').hidden=!running;$('imageAIParallelStop').disabled=!!imageParallelBatch?.cancelled;
  $('imageAIParallelStatus').textContent=imageParallelBatch?.message||'';
}
function bindImageParallel(){
  const repeat=document.createElement('label');repeat.className='image-organize-repeat';
  repeat.innerHTML='整理范围<select id="imageAIRepeatMode"><option value="skip">跳过已整理图片</option><option value="all">重新整理全部图片</option></select>';
  repeat.title='按命名、命名＋整理、角色归档分别记录完成状态；重新整理会再次调用 AI';
  $('imageAINameAll').parentElement.before(repeat);
  const section=document.createElement('details');section.className='image-parallel-tools';
  section.innerHTML='<summary>并行整理</summary><div class="image-parallel-controls"><select id="imageAIParallelOperation" aria-label="并行操作"><option value="organize">命名＋整理</option><option value="character">按角色归档</option><option value="name">AI 命名</option></select><select id="imageAIParallelScope" aria-label="并行图片范围"><option value="all">整个图库</option><option value="selected">所选图片</option></select><label>同时处理<input id="imageAIParallelCount" type="number" min="1" step="1" value="4" aria-label="同时处理图片数量"></label><button id="imageAIParallelStart" type="button" class="accent-btn">开始并行</button><button id="imageAIParallelStop" type="button" class="quiet" hidden>停止后续</button></div><span id="imageAIParallelStatus" role="status"></span>';
  $('imageAITools').append(section);
  const controls=()=>{
    $('imageAIRepeatMode').value=imageOrganizingSettings.repeat;$('imageAIParallelCount').value=imageOrganizingSettings.parallel_count;
    $('imageAIParallelOperation').value=imageOrganizingSettings.operation;$('imageAIParallelScope').value=imageOrganizingSettings.scope;
  };
  controls();
  const change=async()=>{
    const count=Number($('imageAIParallelCount').value);
    if(!Number.isSafeInteger(count)||count<1){toast('并行数量须为正整数',true);controls();return;}
    const next={repeat:$('imageAIRepeatMode').value,parallel_count:count,operation:$('imageAIParallelOperation').value,scope:$('imageAIParallelScope').value};
    const before=imageOrganizingSettings;imageOrganizingSettings=next;syncImageNamingUI();
    const save=()=>api.save_image_organizing_settings(next);imageOrganizingSave=imageOrganizingSave.then(save,save);
    try{await imageOrganizingSave;}catch(error){if(imageOrganizingSettings===next){imageOrganizingSettings=before;controls();}toast('整理设置未保存：'+error.message,true);}
  };
  for(const id of ['imageAIRepeatMode','imageAIParallelCount','imageAIParallelOperation','imageAIParallelScope'])$(id).onchange=change;
  $('imageAIParallelStart').onclick=()=>requestImageAIBatchOrganize(imageOrganizingSettings.operation!=='name',imageOrganizingSettings.scope==='all',imageOrganizingSettings.operation==='character',false,true);
  $('imageAIParallelStop').onclick=()=>stopImageOrganizingBatch(imageParallelBatch);
}

async function bindImageNaming(){
  const row=document.createElement('div');row.className='image-ai-name-row';
  const mode=document.createElement('select');mode.id='imageAINameMode';mode.setAttribute('aria-label','AI 命名与整理依据');
  mode.add(new Option('按提示词（省额度）','prompt'));mode.add(new Option('看图','image'));
  mode.title='按提示词不发送图片；看图需支持图片输入的模型。每张图片仅调用一次 AI';
  mode.onchange=()=>{imageNamingDefaultMode=mode.value;if(selected)imageNamingModes.set(selected.id,mode.value);};
  const button=document.createElement('button');button.id='imageAINameBtn';button.type='button';button.className='accent-btn';button.textContent='AI 命名';
  button.title='使用命名区所选模型，同步修改图片名称、PNG 文件和参数文件';
  button.onclick=()=>requestImageAIName(false);
  const organize=document.createElement('button');organize.id='imageAIOrganizeBtn';organize.type='button';organize.className='accent-btn';organize.textContent='AI 命名＋整理';
  organize.title='一次 AI 调用完成命名与分类，自动移入已有或新建文件夹';organize.onclick=()=>requestImageAIName(true);
  const character=document.createElement('button');character.id='imageAICharacterBtn';character.type='button';character.className='accent-btn';character.textContent='按角色归档';
  character.title='按所选依据识别主要角色并移入角色文件夹；不改名；不确定时留在原处';character.onclick=()=>requestImageAIName(true,true);
  const settings=document.createElement('div');settings.className='image-ai-model-row';
  const provider=document.createElement('select');provider.id='imageAINameProvider';provider.setAttribute('aria-label','命名 AI 连接');provider.onchange=changeImageNamingProvider;
  const account=document.createElement('select');account.id='imageAINameAccount';account.setAttribute('aria-label','命名 ChatGPT 账号');account.hidden=true;
  account.onchange=()=>{const profile=imageNamingState.profiles.chatgpt;profile.profile_id=account.value;profile.model='';return loadImageNamingModels();};
  const model=document.createElement('select');model.id='imageAINameModel';model.setAttribute('aria-label','命名与整理模型');model.onchange=chooseImageNamingModel;
  const custom=document.createElement('input');custom.id='imageAINameCustom';custom.placeholder='模型 ID';custom.setAttribute('aria-label','自定义命名模型 ID');custom.hidden=true;
  custom.oninput=()=>{++imageNamingRevision;imageNamingOptions=null;imageNamingLoading=false;imageNamingState.profiles[imageNamingState.active].model=custom.value.trim();syncImageNamingUI();};
  custom.onchange=()=>loadImageNamingOptions();
  const refresh=document.createElement('button');refresh.id='imageAINameRefresh';refresh.type='button';refresh.className='quiet';refresh.textContent='↻';refresh.title='刷新命名模型';refresh.setAttribute('aria-label','刷新命名模型');refresh.onclick=()=>loadImageNamingModels(true);
  settings.append(provider,account,model,custom,refresh);row.append(mode,button,organize,character);
  const result=document.createElement('div');result.className='image-ai-name-result';
  const status=document.createElement('span');status.id='imageAINameStatus';status.setAttribute('role','status');
  const candidate=document.createElement('button');candidate.id='imageAINameCandidate';candidate.type='button';candidate.className='text-btn';candidate.textContent='填入名称';candidate.hidden=true;
  candidate.title='仅填入名称框，检查后点击“改名”';
  candidate.onclick=()=>{
    const job=selected&&imageNameJobs.get(selected.id);
    if(job?.result&&!job.result.renamed){$('imageTitle').value=job.result.title;$('imageTitle').focus();$('imageTitle').select();}
  };
  const allRow=document.createElement('div');allRow.className='image-ai-all-row';
  const allName=document.createElement('button');allName.id='imageAINameAll';allName.type='button';allName.className='accent-btn';allName.textContent='全部 AI 命名';
  allName.title='处理整个图库，包括其他文件夹；每张图片一次 AI 调用';allName.onclick=()=>requestImageAIBatchOrganize(false,true);
  const allOrganize=document.createElement('button');allOrganize.id='imageAIOrganizeAll';allOrganize.type='button';allOrganize.className='quiet';allOrganize.textContent='全部命名＋整理';
  allOrganize.title='整个图库一次完成命名和文件夹分类，每张一次 AI 调用';allOrganize.onclick=()=>requestImageAIBatchOrganize(true,true);
  const allCharacter=document.createElement('button');allCharacter.id='imageAICharacterAll';allCharacter.type='button';allCharacter.className='quiet';allCharacter.textContent='全部按角色归档';
  allCharacter.title='识别整个图库每张图片的主要角色，归入角色文件夹；使用所选模型，不改名';allCharacter.onclick=()=>requestImageAIBatchOrganize(true,true,true);
  const stop=document.createElement('button');stop.id='imageAINameBatchStop';stop.type='button';stop.className='quiet';stop.textContent='停止后续';stop.hidden=true;
  stop.onclick=()=>{if(imageOrganizeBatch)stopImageOrganizingBatch(imageOrganizeBatch);};
  const allStatus=document.createElement('span');allStatus.id='imageAINameBatchStatus';allStatus.setAttribute('role','status');
  allRow.append(allName,allOrganize,allCharacter,stop,allStatus);
  const tools=document.createElement('details');tools.id='imageAITools';tools.className='image-ai-tools';
  const summary=document.createElement('summary');summary.append('AI 命名 / 角色归档');
  const toolStatus=document.createElement('span');toolStatus.id='imageAIToolsStatus';summary.append(toolStatus);
  result.append(status,candidate);tools.append(summary,settings,allRow,row,result);document.querySelector('.image-filebar').after(tools);
  const batch=document.createElement('button');batch.id='imageAIOrganizeBatch';batch.type='button';batch.className='accent-btn';batch.textContent='AI 命名＋整理';batch.onclick=()=>requestImageAIBatchOrganize(true,false);
  batch.title='按当前命名依据逐张处理所选图片，每张一次 AI 调用；失败不影响其他图片';
  const batchStatus=document.createElement('span');batchStatus.id='imageAIOrganizeBatchStatus';batchStatus.setAttribute('role','status');
  const batchCharacter=document.createElement('button');batchCharacter.id='imageAICharacterBatch';batchCharacter.type='button';batchCharacter.className='accent-btn';batchCharacter.textContent='按角色归档';batchCharacter.onclick=()=>requestImageAIBatchOrganize(true,false,true);
  $('batchBar').append(batch,batchCharacter,batchStatus);
  imageOrganizingSettings=await api.image_organizing_settings();bindImageParallel();
  await bindCharacterSorting();syncImageNamingUI();
  imageNamingState=await api.ai_workspace_state('image-naming');
  if(!Object.keys(imageNamingState.profiles).length){imageNamingState.active=currentAI();}
  $('imageAINameProvider').value=imageNamingState.active;
  if(!$('imageAINameProvider').value){imageNamingError='命名连接已移除，请重新选择';syncImageNamingUI();return;}
  await changeImageNamingProvider();
}

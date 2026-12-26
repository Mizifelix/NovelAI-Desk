'use strict';

// The editor keeps its pixels in memory, separate from every persisted draft.
const imageEditSessions=new Map();
let editWorkspace,editDraftRevision;
const imageEditTips={
  generate:'当前是普通文生图模式。想修改已有图片，点上方「图生图」「局部重绘」或「导演工具」，或者把右边任意图片直接拖进来。',
  img2img:'照着这张底图重新画：强度越低越像原图（适合精修），越高改动越大（适合换风格或大改细节）。点下方「图生图生成」才会扣点出图。',
  infill:'只想改画面里的某一块（比如修崩了的手、换表情、换衣服）：先点「涂抹蒙版」把要改的地方涂成洋红色，没涂的地方会尽量保持原样。',
  director:'不用写复杂提示词，一键让官方工具帮你抠图去背景、改表情、给线稿上色、提线稿、转草图，或者抹掉画面里的多余文字和杂物。'
};
const imageEditDefaultStrength={img2img:.7,infill:1};
const imageEditPresets={
  img2img:[['轻度精修',.35,0],['保构图换细节',.6,0],['参考构图大改',.8,.1]],
  infill:[['修手/修脸微调',.65,0],['换表情/换发型',.85,0],['彻底重画涂抹区',1,0]]
};
const directorTools={
  'bg-removal':['✂','一键去背景','抠出主体，留下透明背景。'],
  emotion:['☺','一键换表情','选一种心情，换个神态。'],
  colorize:['◒','线稿智能上色','按你的配色要求填色。'],
  lineart:['✎','提取干净线稿','去掉色块，只留清晰线条。'],
  sketch:['✐','转手绘草图','画出松散的手绘笔触。'],
  declutter:['✧','去文字与杂物','清掉多余的字和小杂物。']
};
const directorEmotions={
  happy:'开心',sad:'难过',angry:'生气',scared:'害怕',surprised:'惊讶',tired:'疲惫',excited:'兴奋',
  nervous:'紧张',thinking:'思考中',confused:'困惑',shy:'害羞',disgusted:'厌恶',smug:'得意',
  bored:'无聊',laughing:'大笑',irritated:'烦躁',aroused:'心动脸红',embarrassed:'窘迫',
  love:'爱慕',worried:'担忧',playful:'调皮',determined:'认真坚定',neutral:'平静'
};

function imageEditParameters(){
  const {mode,source,strength,noise,keep}=imageEdit;
  const params={mode,source_image_id:source?.id??null,strength:strength[mode],noise};
  if(mode==='infill')Object.assign(params,{add_original_image:keep,mask_feather:imageEdit.feather});
  return params;
}
function imageEditReady(){
  if(editLoading){toast('正在处理底图或蒙版，请稍候');return false;}
  if(!imageEdit.source||imageEdit.mode==='infill'&&!imageEdit.paint?.coverage){
    setImageEditOpen(true);
    toast(!imageEdit.source?'请先选择改图底图':'请先在画布上涂抹需要重绘的区域',true);
    return false;
  }
  return true;
}
function captureImageEdit(task){
  const {source,paint,mode}=imageEdit;
  task.imageId=source.id;
  task.editPixels={};
  if(!source.id)task.editPixels.image=source.src.slice(source.src.indexOf(',')+1);
  if(mode==='infill')task.editPixels.mask=paint.mask;
  if(source.id&&task.sourceWorkspace!=='image:'+source.id){
    task.sourceLocalFilter=captureWorkspaceSendFilter('image:'+source.id).sourceLocalFilter;
    task.filter=mergeWorkspaceSendFilter(task.filter,task.sourceLocalFilter);
  }
}
function forgetImageEdits(ids){
  for(const [workspace,state] of imageEditSessions){
    if(ids.includes(state.source?.id)||ids.some(id=>workspace==='image:'+id))imageEditSessions.delete(workspace);
  }
  if(imageEdit&&!imageEditSessions.has(editWorkspace)){
    syncImageEdit();scheduleCost();
  }
}
function syncImageEdit(){
  const workspace=editorAIWorkspace();
  if(editDraftRevision!==ordinaryDraftRevision){
    imageEditSessions.delete('draft');
    editDraftRevision=ordinaryDraftRevision;
  }
  if(workspace!==editWorkspace){
    if(editWorkspace)setImageEditOpen(false);
    editWorkspace=workspace;
  }
  const state=imageEditSessions.get(workspace)||null;
  if(state===imageEdit&&!state&&$('imageEditPanel').hidden)return;
  imageEdit=state;
  syncSlotConflictNotices();
  const mode=state?.mode||'generate',infill=mode==='infill',director=mode==='director',source=state?.source;
  const quick=$('imageEditQuickBtn');
  quick.textContent={generate:'改图',img2img:'图生图',infill:'重绘中',director:'导演工具'}[mode];
  quick.dataset.mode=mode;
  quick.title='打开或收起改图栏 · Alt+E'+(state?' · Shift+点击清空并退出改图':' · 可直接拖入图片');
  $('generateBtn').firstChild.nodeValue={generate:'生成图片 ',img2img:'图生图生成 ',infill:'局部重绘生成 ',director:'开始处理 '}[mode];
  $('generateBtn').classList.toggle('image-edit-active',!!state);
  $('imageEditPanel').dataset.mode=mode;
  $('imageEditPanel').dataset.hasSource=String(!!source);
  $('imageEditTip').textContent=imageEditTips[mode];
  for(const button of $('imageEditPanel').querySelectorAll('[data-edit-mode]'))
    button.setAttribute('aria-pressed',String(button.dataset.editMode===mode));
  $('imageEditCurrent').disabled=!selected||selected.missing;
  const upscale=$('imageEditUpscale');
  upscale.disabled=!source?.id&&$('imageEditCurrent').disabled;
  upscale.title=source?.id?'放大改图底图':upscale.disabled?'请先在图库中选择图片':'放大右侧预览图（不处理本地底图）';
  $('imageEditThumb').disabled=!infill;
  $('imageEditControls').hidden=!state||director;
  $('directorPanel').hidden=!director;
  $('imageEditOutput').hidden=$('imageEditArrow').hidden=director;
  $('imageEditMatchSize').hidden=!source||director||(draft.width===source.output_width&&draft.height===source.output_height);
  $('imageEditMaskTools').hidden=!infill;
  $('imageEditKeepRow').hidden=!infill;
  $('imageEditSource').hidden=!source;
  $('imageEditLoadPrompt').hidden=director||!source?.id||workflowActive;
  const coverage=infill?state.paint?.coverage*100:0;
  $('imageEditOpenMask').textContent=coverage>0?`编辑蒙版（已涂 ${coverage<.01?'<0.01':coverage.toFixed(1)}%）`:'涂抹蒙版';
  $('imageEditOpenMask').disabled=!source;
  $('imageEditClearMask').disabled=!state?.paint;
  const preview=$('imageEditPreview'),overlay=$('imageEditOverlay');
  if(source){
    $('imageEditOriginal').textContent='原图 '+source.width+' × '+source.height;
    $('imageEditOutput').textContent='输出 '+draft.width+' × '+draft.height;
    const frame=$('imageEditThumb'),{width,height}=director?source:draft;
    frame.style.setProperty('--edit-aspect',width+'/'+height);
    if(preview.src!==source.src)preview.src=source.src;
  }else preview.removeAttribute('src');
  overlay.hidden=!infill||!state.paint;
  if(overlay.hidden)overlay.removeAttribute('src');
  else overlay.src=state.paint.overlay;
  if(!state)return;
  if(director)return syncDirectorControls();
  $('imageEditCoverage').textContent=coverage?'已涂抹 '+(coverage<.01?'不足 0.01':coverage.toFixed(2))+'%':'未涂抹 · 请先标出重绘区域';
  $('imageEditCoverage').classList.toggle('empty',!coverage);
  $('imageEditKeep').checked=state.keep;
  $('imageEditFeather').value=state.feather;
  for(const id of ['imageEditStrength','imageEditStrengthRange']){
    $(id).max=infill?'1':'0.99';
    $(id).value=state.strength[mode];
  }
  for(const id of ['imageEditNoise','imageEditNoiseRange'])$(id).value=state.noise;
  const presets=$('imageEditPresets');
  if(presets.dataset.mode!==mode){
    presets.dataset.mode=mode;
    presets.innerHTML=imageEditPresets[mode].map(([label,strength,noise])=>
      `<button type="button" data-edit-strength="${strength}" data-noise="${noise}" data-badge="${strength.toFixed(2)}" title="强度 ${strength.toFixed(2)} · 噪声 ${noise}">${label}</button>`).join('');
  }
  syncImageEditStrength();
}
function paintEditRange(range){
  range.style.setProperty('--fill',100*(range.valueAsNumber-range.min)/(range.max-range.min)+'%');
}
function syncImageEditStrength(){
  paintEditRange($('imageEditStrengthRange'));
  paintEditRange($('imageEditNoiseRange'));
  const {mode,strength,noise,keep}=imageEdit,n=strength[mode];
  $('imageEditStrengthTip').textContent=n<=.45?'改动轻微：基本保持原图长相和姿势，只做小幅精修':
    n<=.75?'中等改动：保留原图大构图，重新细化局部或风格':'大幅重画：几乎按新提示词重新生成，适合换掉整块内容';
  for(const button of $('imageEditPresets').children){
    const active=n===Number(button.dataset.editStrength)&&noise===Number(button.dataset.noise)&&(mode!=='infill'||keep);
    button.setAttribute('aria-pressed',String(active));
  }
}
function setImageEditOpen(open){
  const panel=$('imageEditPanel');
  if(open){
    showLineageEditor();
    closeEditorOverlays('imageEditPanel');
  }else{
    editLoading=null;
    closeEditFavorites();
  }
  panel.hidden=!open;
  $('imageEditQuickBtn').setAttribute('aria-expanded',String(open));
  if(open)syncImageEdit();
}
function setImageEditMode(mode,source){
  editLoading=null;
  if(mode==='generate'){
    const restore=imageEdit?.originalSize;
    imageEditSessions.delete(editWorkspace);
    if(restore){Object.assign(draft,restore);renderSize();persist(false);}
    else syncImageEdit();
    setImageEditOpen(false);
    $('imageEditQuickBtn').focus();
  }else{
    const state=imageEdit||{strength:{...imageEditDefaultStrength},noise:0,keep:true,feather:0,source:null,paint:null};
    if(source){
      if(state.paint&&(mode==='infill'||state.mode==='infill'))toast('已更换底图，旧蒙版已清空，请重新涂抹新图区域');
      state.source=source;
      state.paint=null;
    }
    if(mode==='director')state.director??={tool:'bg-removal',emotion:'happy',
      options:{emotion:{prompt:'',defry:0},colorize:{prompt:'',defry:0}}};
    state.mode=mode;
    imageEditSessions.set(editWorkspace,state);
    if(mode==='director'&&source&&state.originalSize){
      Object.assign(draft,state.originalSize);
      delete state.originalSize;
      renderSize();persist(false);
    }else if(mode!=='director'&&state.source&&(source||!state.originalSize)){
      state.originalSize??={width:draft.width,height:draft.height};
      draft.width=state.source.output_width;draft.height=state.source.output_height;
      renderSize();persist(false);
    }else syncImageEdit();
  }
  scheduleCost();
}
async function loadImageEditFile(file){
  const img=new Image();
  img.src='data:'+file.type+';base64,'+await readDroppedFile(file);
  try{await img.decode();}
  catch{throw Error('无法读取底图，请选择有效的图片文件');}
  const width=img.naturalWidth,height=img.naturalHeight,size={width,height};
  alignGenerationSize(size);
  return {src:img.src,width,height,output_width:size.width,output_height:size.height};
}
async function openImageEdit(imageId,mode,file=null){
  if(switchingImage||draftCreation)return toast('画稿切换完成后再改图');
  setImageEditOpen(true);
  const ticket=editLoading={};
  const reuse=imageId&&imageEdit?.source?.id===imageId;
  let source;
  try{
    source=reuse?imageEdit.source:file?await loadImageEditFile(file):await api.image_edit_source(imageId);
    if(editLoading!==ticket||switchingImage||editWorkspace!==editorAIWorkspace())return;
  }finally{
    if(editLoading===ticket)editLoading=null;
  }
  const sameFile=file&&!imageEdit?.source?.id&&imageEdit?.source?.src===source.src;
  setImageEditMode(mode,reuse||sameFile?null:{...source,id:imageId});
  $('imageEditPanel').scrollTop=0;
  if(mode==='infill')await openImageEditMask();
}
async function openImageEditMask(){
  if(editLoading)return;
  const state=imageEdit,source=state.source;
  const ticket=editLoading={};
  try{
    const paint=await editInpaintMask(source.src,state.paint?.mask??null,draft.width,draft.height);
    if(!paint||editLoading!==ticket||imageEdit!==state||source!==state.source)return;
    state.paint=paint;
    syncImageEdit();
  }finally{
    if(editLoading===ticket)editLoading=null;
  }
}
async function loadImageEditPrompt(){
  const current=draftEditBinding(),source=imageEdit.source;
  const {snapshot}=await cachedGalleryImage(source.id);
  if(!current()||source!==imageEdit?.source)return;
  const {positive,negative,characters,core,prompt_chunks}=ensurePromptCores(archivedPromptDraft(snapshot));
  const next=replacePromptDraft({...draft,positive,negative,characters,core,prompt_chunks},draft);
  await checkpoint('载入底图提示词前');
  if(!current()||source!==imageEdit?.source)return toast('画稿已变化，未覆盖提示词');
  draft=next;activeCharacter=0;sourceIds={};
  renderDraft();renderPresets();persist();
  toast('已载入底图提示词与角色，保留当前生成参数');
}
function bindImageEditInputs(){
  for(const id of ['imageEditStrength','imageEditNoise']){
    const number=$(id),range=$(id+'Range');
    for(const input of [number,range])input.oninput=()=>{
      if(!input.validity.valid||input.value==='')return;
      const n=input.valueAsNumber;
      if(input===number)range.value=n;else number.value=n;
      if(id==='imageEditNoise')imageEdit.noise=n;
      else{
        imageEdit.strength[imageEdit.mode]=n;
        scheduleCost();
      }
      syncImageEditStrength();
    };
    number.onchange=()=>{
      if(number.value===''||!number.validity.valid){
        toast('请输入 '+number.min+'–'+number.max+' 之间的数值',true);
        syncImageEdit();
      }
    };
  }
  $('imageEditPresets').onclick=event=>{
    const button=event.target.closest('[data-edit-strength]');
    if(!button)return;
    imageEdit.strength[imageEdit.mode]=Number(button.dataset.editStrength);
    imageEdit.noise=Number(button.dataset.noise);
    if(imageEdit.mode==='infill')imageEdit.keep=true;
    syncImageEdit();scheduleCost();
  };
  $('imageEditResetParams').onclick=()=>{
    const {mode}=imageEdit;
    imageEdit.strength[mode]=imageEditDefaultStrength[mode];
    imageEdit.noise=0;
    if(mode==='infill'){imageEdit.keep=true;imageEdit.feather=0;}
    syncImageEdit();scheduleCost();
    toast('已恢复默认改图参数');
  };
  $('imageEditKeep').onchange=event=>{imageEdit.keep=event.target.checked;syncImageEditStrength();};
  $('imageEditFeather').onchange=event=>{imageEdit.feather=Number(event.target.value);};
}
function bindImageEditDrops(){
  const importFile=file=>openImageEdit(null,imageEdit?.mode||'img2img',file);
  const targets=[$('imageEditQuickBtn'),$('imageEditPanel')];
  let dragged,dragData;
  document.addEventListener('dragstart',event=>{
    dragged=galleryDrag?.id||(event.target===$('mainImage')&&!event.defaultPrevented?selected.id:null);
    dragData=galleryDrag?galleryDragData(galleryDrag.moveIds):dragged;
  });
  document.addEventListener('dragend',()=>{
    dragged=null;
    for(const target of targets)target.classList.remove('is-dragover');
  },true);
  const kind=event=>[GALLERY_DRAG_MIME,'Files'].find(type=>event.dataTransfer.types.includes(type));
  for(const target of targets){
    for(const type of ['dragenter','dragover'])target.addEventListener(type,event=>{
      if(!kind(event))return;
      event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='copy';
      $('imageStage').classList.remove('dragover');target.classList.add('is-dragover');
    });
    target.ondragleave=event=>{
      if(!target.contains(event.relatedTarget))target.classList.remove('is-dragover');
    };
    target.ondrop=event=>{
      const type=kind(event);
      if(!type)return;
      event.preventDefault();event.stopPropagation();
      target.classList.remove('is-dragover');$('imageStage').classList.remove('dragover');
      if(type==='Files')return importFile(event.dataTransfer.files[0]);
      const id=dragged;dragged=null;
      if(galleryDrag){clearGalleryDrag();galleryIgnoreClickUntil=performance.now()+300;}
      if(!id||event.dataTransfer.getData(type)!==dragData)return toast('图片已变化，请重新拖入',true);
      return openImageEdit(id,imageEdit?.mode||'img2img');
    };
  }
  document.addEventListener('paste',event=>{
    if($('imageEditPanel').hidden||preciseReferenceInputBlocked(event))return;
    const image=[...event.clipboardData.files].find(file=>file.type.startsWith('image/'));
    if(!image)return;
    event.preventDefault();event.stopImmediatePropagation();
    return importFile(image);
  },true);
  $('imageEditImport').onclick=()=>$('imageEditFile').click();
  $('imageEditFile').onchange=event=>{
    const [file]=event.target.files;event.target.value='';
    if(file)return importFile(file);
  };
}
function syncDirectorControls(){
  const {tool,emotion,options}=imageEdit.director;
  for(const button of $('directorTools').children)
    button.setAttribute('aria-pressed',String(button.dataset.directorTool===tool));
  $('directorOptions').hidden=!options[tool];
  if(!options[tool])return;
  const face=tool==='emotion';
  $('directorEmotionSearch').hidden=$('directorEmotions').hidden=!face;
  for(const button of $('directorEmotions').children)
    button.setAttribute('aria-pressed',String(button.dataset.emotion===emotion));
  $('directorPromptLabel').textContent=face?'细节补充（可选）':'配色 / 服装要求（可选）';
  $('directorPrompt').placeholder=face?'例如：closed eyes, gentle smile':'例如：blue dress, silver hair';
  $('directorPrompt').value=options[tool].prompt;
  $('directorRangeLabel').textContent=face?'变化幅度':'风格自由度';
  $('directorRangeValue').value=$('directorDefry').value=options[tool].defry;
  paintEditRange($('directorDefry'));
  $('directorRangeHints').textContent=face?'0 最强烈 → 5 最柔和':'0 最贴合线稿 → 5 发挥更大';
}
function bindDirectorTools(){
  $('directorEmotionSearch').oninput=event=>{
    const query=event.target.value.trim().toLowerCase();
    for(const chip of $('directorEmotions').children)
      chip.hidden=!chip.textContent.toLowerCase().includes(query)&&!chip.dataset.emotion.includes(query);
    $('directorEmotions').classList.toggle('no-matches',!$('directorEmotions').querySelector('button:not([hidden])'));
  };
  for(const button of $('directorTools').children)button.onclick=()=>{
    imageEdit.director.tool=button.dataset.directorTool;
    syncDirectorControls();
    return scheduleCost();
  };
  for(const button of $('directorEmotions').children)button.onclick=()=>{
    imageEdit.director.emotion=button.dataset.emotion;
    syncDirectorControls();
  };
  $('directorPrompt').oninput=event=>{
    const {options,tool}=imageEdit.director;
    options[tool].prompt=event.target.value;
  };
  $('directorDefry').oninput=event=>{
    const {options,tool}=imageEdit.director;
    options[tool].defry=event.target.valueAsNumber;
    $('directorRangeValue').value=event.target.value;
    paintEditRange(event.target);
  };
  $('directorCancel').onclick=()=>$('directorDialog').close();
  $('directorDialog').onclose=()=>{
    if($('directorDialog').open)return;
    $('directorPreview').removeAttribute('src');
    $('directorConfirm').onclick=null;
  };
}
// Director Tools never use draft dimensions, batch count, or generation references.
async function updateDirectorCost(serial,refresh=false){
  const {source,director:{tool}}=imageEdit;
  const label=directorTools[tool][1];
  $('costTotal').textContent=source?'正在估算点数…':'请先选择底图';
  $('costDetail').textContent=label;
  $('costBalance').textContent='';
  $('freePreset').hidden=true;
  $('costPanel').classList.remove('paid');
  if(!source)return;
  let quote;
  try{
    quote=await api.quote_director_tool(source.id,tool,refresh,source.id?null:source.src);
  }catch(error){
    if(serial===costSerial)$('costTotal').textContent=error.message;
    if(refresh)throw error;
    return;
  }
  if(serial!==costSerial)return;
  if(quote.account)setAccount(quote.account);
  $('costPanel').classList.toggle('paid',quote.known&&quote.total>0);
  $('costTotal').textContent=quote.known?'预计 '+quote.total+' 点':'连接后显示预计点数';
  $('costDetail').textContent=label+' · 送图 '+quote.input_width+' × '+quote.input_height;
  $('costBalance').textContent=quote.known?'余额 '+quote.balance+' 点'+(quote.affordable?'':' · 点数不足'):'';
  return quote;
}
async function confirmDirectorTool(){
  const dialog=$('directorDialog'),confirm=$('directorConfirm');
  if(dialog.open||!imageEditReady())return;
  const {source,director:{tool,emotion,options}}=imageEdit;
  const toolKey='director:'+(source.id||'external');
  if([...generationJobs.values()].some(job=>job.directorRequest===toolKey))return toast('这张底图正在处理中');
  const name=directorTools[tool][1],face=tool==='emotion'?emotion:'';
  const prompt=options[tool]?.prompt.trim()||'',defry=options[tool]?.defry??0;
  $('directorTitle').textContent='确认'+name+(face?' · '+directorEmotions[face]:'');
  $('directorPreview').src=source.src;
  $('directorSummary').textContent=prompt;
  $('directorReason').textContent='会另存到图库，不覆盖底图。';
  $('directorBalance').textContent='正在复查尺寸和余额…';
  confirm.disabled=true;
  dialog.showModal();
  let quote;
  try{quote=await updateDirectorCost(++costSerial,true);}
  catch(error){$('directorBalance').textContent=error.message;return;}
  if(!dialog.open)return;
  if(!quote){$('directorBalance').textContent='报价已更新，请取消后重新确认';return;}
  const original=quote.width+' × '+quote.height,upload=quote.input_width+' × '+quote.input_height;
  const sizes=original===upload?'送图 '+upload:'原图 '+original+' → 送图 '+upload;
  $('directorReason').textContent=sizes+'。结果另存，不覆盖底图。'+quote.reason;
  $('directorBalance').textContent='预计 '+quote.total+' 点 · 余额 '+quote.balance+' 点'+(quote.affordable?'':' · 点数不足');
  confirm.disabled=!quote.affordable;
  confirm.onclick=()=>{
    confirm.disabled=true;
    dialog.close();
    return runDirectorTool(toolKey,source,tool,prompt,face,defry,quote.total);
  };
}
async function runDirectorTool(toolKey,source,tool,prompt,emotion,defry,ceiling){
  const imageId=source.id,requestId=toolKey+':'+newPromptCoreId();
  const task={id:++generationJobSerial,imageId,job:{},count:1,started:0,completed:0,
    directorRequest:toolKey,pending:new Set(),states:{},cancelled:false};
  if(imageId)Object.assign(task,captureWorkspaceSendFilter('image:'+imageId));
  generationJobs.set(task.id,task);
  renderGenerationJobs();
  let message='';
  try{
    await flushSendFilterWrites();
    if(task.cancelled){message='已取消等待处理';return;}
    task.started=1;
    task.pending.add(requestId);
    renderGenerationJobs();watchGenerationStatus();
    const result=await api.run_director_tool(imageId,tool,prompt,emotion,defry,ceiling,null,imageId?null:source.src,requestId);
    task.pending.delete(requestId);
    if(result.status==='generated'){
      task.completed=task.count=result.ids.length;
      if(imageId)inheritWorkspaceSendFilter(task.sourceLocalFilter,result.ids);
      if(result.account)setAccount(result.account);
      message=directorTools[tool][1]+' · 已入库 '+result.ids.length+' 张';
      if(result.balance_error)message+=' · 刷新余额失败：'+result.balance_error;
      await revealImage(result.ids[0]);
    }else if(result.status==='cancelled')message='已取消等待处理';
    else{
      setAccount(result.quote.account);
      message=result.status==='insufficient'?'余额不足，未处理':'预计点数已变化，请重新确认';
    }
    toast(message,!!result.balance_error||!['generated','cancelled'].includes(result.status));
  }catch(error){
    message=(task.completed?'已入库，显示失败：':'处理失败：')+error.message;
    toast(message,true);
  }finally{
    generationJobs.delete(task.id);
    renderGenerationJobs(message);
    scheduleCost();
  }
}
function closeEditFavorites(){
  $('imageEditFavPicker').hidden=true;
  $('imageEditFromFav').setAttribute('aria-expanded','false');
}
async function showEditFavorites(full=false){
  const grid=$('imageEditFavPicker');
  grid.hidden=false;
  $('imageEditFromFav').setAttribute('aria-expanded','true');
  const loading=document.createElement('small');
  loading.textContent='正在读取图库收藏…';
  grid.replaceChildren(loading);
  try{
    const {images,hasMore}=await studioGalleryFavorites('',full);
    if(grid.hidden||!loading.isConnected)return;
    if(!images.length){loading.textContent='先在右侧图库点亮 ☆，就能在这里选择底图。';return;}
    grid.replaceChildren(...images.map(({id,title,missing})=>{
      const button=document.createElement('button'),img=document.createElement('img');
      button.type='button';button.disabled=!!missing;
      button.title=img.alt=title||'未命名图片';
      img.dataset.studioPreview=id;
      button.append(img);
      button.onclick=()=>{
        closeEditFavorites();
        return openImageEdit(id,imageEdit?.mode||'img2img');
      };
      return button;
    }));
    if(hasMore){
      const more=document.createElement('button');
      more.type='button';more.textContent='全部收藏';more.onclick=()=>showEditFavorites(true);
      grid.append(more);
    }
    await loadStudioGalleryPreviews(grid,images);
  }catch(error){
    if(!grid.hidden)grid.textContent='图库收藏读取失败：'+error.message;
  }
}
function bindImageEdit(){
  $('preciseReferenceQuickBtn').insertAdjacentHTML('afterend',
    '<button type="button" id="imageEditQuickBtn" class="quiet" title="打开改图栏 · Alt+E · 可直接拖入图片" aria-expanded="false" aria-controls="imageEditPanel" aria-keyshortcuts="Alt+E">改图</button>');
  const slider=(id,label,min)=>`<div class="edit-slider">
    <label for="${id}">${label}</label>
    <input type="range" id="${id}Range" min="${min}" max="0.99" step="0.01" aria-label="${label}滑块">
    <input type="number" id="${id}" min="${min}" max="0.99" step="0.01" required>
  </div>`;
  $('preciseReferencePanel').insertAdjacentHTML('afterend',`
    <section id="imageEditPanel" aria-label="改图" hidden>
      <header><h2>改图</h2><button id="imageEditUpscale" class="accent-btn" disabled>2× 放大</button><button id="imageEditBack" class="quiet" title="收起改图栏，保留改图设置 · Esc">返回编辑</button></header>
      <div class="edit-modes" role="group" aria-label="生成模式">
        <button data-edit-mode="generate">关闭（文生图）</button>
        <button data-edit-mode="img2img">图生图</button>
        <button data-edit-mode="infill">局部重绘</button>
        <button data-edit-mode="director">导演工具</button>
      </div>
      <p class="panel-plain-tip" id="imageEditTip"></p>
      <div id="imageEditConflictNotice" class="slot-conflict-notice" role="status" hidden>
        <span></span>
        <button id="imageEditPauseReferences" type="button" class="quiet">暂停参考</button>
        <button id="imageEditViewReferences" type="button" class="quiet">查看参考图</button>
      </div>
      <div id="imageEditDropZone">
        <div id="imageEditSource" hidden>
          <button type="button" id="imageEditThumb" aria-label="点击涂抹蒙版" disabled><img id="imageEditPreview" alt="改图底图" draggable="false"><img id="imageEditOverlay" alt="蒙版" draggable="false" hidden></button>
          <div class="edit-sizes">
            <span id="imageEditOriginal"></span><span id="imageEditArrow">→</span><button id="imageEditOutput" title="调整输出宽高"></button>
            <button type="button" id="imageEditMatchSize" class="quiet" hidden title="将画稿输出宽高对齐到当前底图的推荐比例尺寸">对齐底图</button>
          </div>
          <button id="imageEditLoadPrompt" class="text-btn" title="用底图的提示词与角色替换当前画稿内容">载入底图提示词与角色</button>
        </div>
        <div class="edit-choices">
          <button id="imageEditCurrent" class="accent-btn" disabled>使用当前预览图</button>
          <button id="imageEditFromFav" class="quiet" aria-controls="imageEditFavPicker" aria-expanded="false">从图库收藏选</button>
          <button id="imageEditImport" class="quiet">导入本地图片</button>
          <input id="imageEditFile" type="file" accept="image/*" hidden>
        </div>
        <div id="imageEditFavPicker" hidden></div>
        <small>拖入主图、图库图或本地图片 · Ctrl+V 粘贴</small>
      </div>
      <section id="directorPanel" hidden aria-label="导演工具">
        <div role="group" aria-label="选择工具" id="directorTools">
          ${Object.entries(directorTools).map(([type,[icon,label,tip]])=>
            `<button type="button" data-director-tool="${type}"><strong><span aria-hidden="true">${icon}</span>${label}</strong><small>${tip}</small></button>`).join('')}
        </div>
        <div id="directorOptions" hidden>
          <input type="search" id="directorEmotionSearch" placeholder="搜索表情，如 害羞 / shy" aria-label="搜索表情" aria-controls="directorEmotions">
          <div id="directorEmotions" role="group" aria-label="选择表情">
            ${Object.entries(directorEmotions).map(([key,label])=>
              `<button type="button" data-emotion="${key}" title="${key}">${label}</button>`).join('')}
          </div>
          <label for="directorPrompt" id="directorPromptLabel"></label>
          <input id="directorPrompt" type="text" autocomplete="off">
          <label for="directorDefry"><span id="directorRangeLabel"></span> · <output for="directorDefry" id="directorRangeValue"></output></label>
          <input id="directorDefry" type="range" min="0" max="5" step="1">
          <div id="directorRangeHints"></div>
        </div>
      </section>
      <div id="imageEditControls" hidden>
        <div id="imageEditMaskTools" hidden>
          <button id="imageEditOpenMask" class="primary">涂抹蒙版</button>
          <div><span id="imageEditCoverage" aria-live="polite"></span><button id="imageEditClearMask" class="text-btn">清除蒙版</button></div>
          <label>边缘：
            <select id="imageEditFeather">
              <option value="0">精准（默认）</option><option value="4">轻柔</option><option value="10">柔和</option>
            </select>
          </label>
        </div>
        <div id="imageEditPresets" role="group" aria-label="场景预设"></div>
        ${slider('imageEditStrength','重绘强度',.01)}
        <p class="panel-plain-tip" id="imageEditStrengthTip"></p>
        ${slider('imageEditNoise','额外噪声',0)}
        <label id="imageEditKeepRow"><input type="checkbox" id="imageEditKeep" checked>保持原图未涂抹区域一致</label>
        <div class="edit-actions">
          <button type="button" id="imageEditResetParams" class="quiet" title="将当前改图模式的重绘强度、噪声与蒙版选项恢复默认">复位参数</button>
          <button id="imageEditExit" class="quiet">退出改图（回文生图）</button>
        </div>
      </div>
    </section>`);
  const quick=$('imageEditQuickBtn'),panel=$('imageEditPanel');
  quick.onclick=event=>event.shiftKey&&imageEdit?setImageEditMode('generate'):setImageEditOpen(panel.hidden);
  $('imageEditBack').onclick=()=>{setImageEditOpen(false);quick.focus();};
  $('imageEditExit').onclick=()=>setImageEditMode('generate');
  $('imageEditPauseReferences').onclick=toggleAllReferences;
  $('imageEditViewReferences').onclick=()=>{
    openPreciseReferenceTab('current');
    $('preciseReferenceBack').focus();
  };
  for(const button of panel.querySelectorAll('[data-edit-mode]'))button.onclick=()=>setImageEditMode(button.dataset.editMode);
  $('imageEditCurrent').onclick=()=>openImageEdit(selected.id,imageEdit?.mode||'img2img');
  $('imageEditFromFav').onclick=()=>$('imageEditFavPicker').hidden?showEditFavorites():closeEditFavorites();
  $('imageEditThumb').onclick=openImageEditMask;
  $('imageEditUpscale').onclick=()=>openImageTool(imageEdit?.source?.id||selected.id,'upscale');
  $('imageEditLoadPrompt').onclick=loadImageEditPrompt;
  $('imageEditOutput').onclick=openAdvanced;
  $('imageEditMatchSize').onclick=()=>{
    const {source}=imageEdit;
    draft.width=source.output_width;draft.height=source.output_height;
    renderSize();persist(false);syncImageEdit();scheduleCost();
    toast(`已对齐底图比例 ${source.output_width} × ${source.output_height}`);
  };
  $('imageEditOpenMask').onclick=openImageEditMask;
  $('imageEditClearMask').onclick=()=>{imageEdit.paint=null;syncImageEdit();};
  document.addEventListener('keydown',event=>{
    if(event.defaultPrevented||event.repeat||event.isComposing)return;
    if(event.altKey&&!event.ctrlKey&&!event.shiftKey&&!event.metaKey&&event.key.toLowerCase()==='e'){
      if(preciseReferenceInputBlocked(event))return;
      event.preventDefault();quick.click();
    }else if(event.key==='Escape'&&!panel.hidden&&!document.querySelector(referenceOverlaySelector)){
      event.preventDefault();$('imageEditBack').click();
    }
  });
  bindImageEditInputs();bindImageEditDrops();bindDirectorTools();
}
bindImageEdit();

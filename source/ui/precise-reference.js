'use strict';
const preciseReferenceTypes={'character&style':'角色+画风',character:'角色',style:'画风',outfit:'服装'};
const referenceTypeIcons={
  'character&style':'M3 20a7 7 0 0 1 11-5.8 M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M18 10V4m-3 3h6 M14 20l1-4 5-5 2 2-5 6Z',
  character:'M4 21a8 8 0 0 1 16 0 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  style:'M9 15 19 3a2 2 0 0 1 2 2L9 17 M3 21c4 0 7-1 7-4s-5-3-5 0c0 2-1 3-2 4Z',
  outfit:'M8 3a4 4 0 0 0 8 0l6 4-3 5-2-1v10H7V11l-2 1-3-5Z'
};
const preciseReferenceThumbnails=new Map();
const preciseReferenceApplyingTargets=new Set();
let preciseReferenceRenderSerial=0,preciseReferenceImportBusy=false;

function preciseReferences(value=draft){return value.precise_references||[];}
function preciseReferenceTarget(){
  return workflowActive?{kind:'workflow',project_id:workflow.id,scene_id:workflow.active,image_id:null}
    :{kind:draftImageId?'image':'draft',image_id:draftImageId,project_id:null,scene_id:null};
}
function preciseReferenceTargetKey(target){
  return target.kind==='workflow'?`workflow:${target.project_id}:${target.scene_id}`
    :target.kind==='image'?`image:${target.image_id}`:'draft';
}
function preciseReferenceLocalDraft(target){
  if(target.kind==='workflow'){
    if(workflow?.id!==target.project_id)return null;
    return workflow.scenes.find(scene=>scene.id===target.scene_id)?.parameters||null;
  }
  if((target.image_id||null)!==draftImageId)return null;
  return workflowActive?normalDraft:draft;
}
function syncPreciseReferenceSource(){
  $('preciseReferenceImport').disabled=preciseReferenceImportBusy;
  $('preciseReferenceCurrent').disabled=!selected||selected.missing;
  for(const button of $('preciseReferenceQuickCurrentTypes').querySelectorAll('button'))
    button.disabled=$('preciseReferenceCurrent').disabled;
  $('referenceFavoriteCurrent').disabled=$('preciseReferenceCurrent').disabled;
  syncConciseUseCurrentImage();
}
const referenceOverlaySelector='dialog[open],:popover-open,#galleryBrowseDialog:not([hidden]),#conciseAuditPopover:not([hidden]),#appGuidePopover:not([hidden])';
function preciseReferenceInputBlocked(event){
  return event.defaultPrevented||event.isComposing||event.keyCode===229||
    switchingImage||lineageBrowserOpen||isTextEntry(event.target)||isTextEntry(document.activeElement)||
    !!document.querySelector(referenceOverlaySelector);
}
function setPreciseReferenceOpen(open){
  const panel=$('preciseReferencePanel'),quick=$('preciseReferenceQuickBtn');
  if(open)closeEditorOverlays('preciseReferencePanel');
  panel.open=open;
  if(quick.getAttribute('aria-expanded')===String(open))return;
  quick.setAttribute('aria-expanded',String(open));
  renderPreciseReferences();
  if(!open)return;
  selectReferenceTab('current');
  syncReferenceArtists();
  if(artistSupported()&&!artistLoadVersion&&!artistStyles.length)void loadArtistStyles(false);
  if(api.favorite_precise_references){
    void loadReferenceFavorites();
    void loadReferenceGallery();
    void loadRecentReferences();
  }
}
function referenceTabCount(tab,count){
  $('preciseReferenceTabs').querySelector(`[data-reference-tab="${tab}"] span`).textContent=count;
}
function selectReferenceTab(tab){
  for(const button of $('preciseReferenceTabs').children){
    const active=button.dataset.referenceTab===tab;
    button.ariaSelected=String(active);
    button.tabIndex=active?0:-1;
    $(button.getAttribute('aria-controls')).hidden=!active;
  }
  $('preciseReferencePanel').scrollTop=0;
  if(tab==='artist')syncReferenceArtists();
  if(tab==='favorites')renderReferenceFavorites();
  if(tab==='gallery')void loadReferenceGallery();
  if(tab==='recent')void loadRecentReferences();
}
function openPreciseReferenceTab(tab){
  setPreciseReferenceOpen(true);
  selectReferenceTab(tab);
}
function preciseReferencePreview(reference){
  const thumbnail=preciseReferenceThumbnails.get(reference.id);
  return typeof thumbnail==='string'?`<img src="${escapeHTML(thumbnail)}" alt="${escapeHTML(reference.name)}" draggable="false">`
    :`<span>${thumbnail===null?'参考图缺失':'载入中…'}</span>`;
}
function referenceSlider(reference,index,field,v5){
  const strength=field==='strength',label=strength?'强度':'保真度',value=reference[field];
  const max=strength&&v5?5:1,id=(strength?'referenceStrength':'referenceFidelity')+index;
  const presets=max===5?[.6,.8,1,1.5]:[.6,.8,1];
  return `<div class="precise-reference-strength">
    <label for="${id}">${label}</label>
    <input type="range" data-reference-field="${field}" data-reference-range min="0" max="${max}" step="0.05" value="${Math.min(max,Math.max(0,value))}" style="--progress:${Math.min(100,Math.max(0,value/max*100))}%" aria-label="参考 ${index+1} ${label}滑块">
    <input id="${id}" type="number" data-reference-field="${field}" ${strength?'':'min="0" max="1"'} step="any" value="${value}" aria-label="参考 ${index+1} ${label}">
    <button type="button" data-reference-step="-0.1" aria-label="参考 ${index+1} ${label}减少 0.1" title="微调 -0.1">−</button>
    <button type="button" data-reference-step="0.1" aria-label="参考 ${index+1} ${label}增加 0.1" title="微调 +0.1">+</button>
    <div class="reference-presets">${presets.map(n=>`<button type="button" data-reference-preset="${n}" aria-pressed="${n===value}">${n.toFixed(1)}</button>`).join('')}
      <button type="button" data-reference-preset="1" title="复位${label}至 1.0">复位</button>
    </div></div>`;
}
function preciseReferenceCard(reference,index,v5,busy){
  const missing=preciseReferenceThumbnails.get(reference.id)===null;
  const character=reference.type==='character'||reference.type==='character&style';
  const types=Object.entries(preciseReferenceTypes),total=preciseReferences().length;
  const kind=reference.type,name=escapeHTML(reference.name);
  return `<fieldset class="precise-reference-card${reference.enabled?'':' is-disabled'}" data-reference-index="${index}" ${busy?'disabled':''}>
    <button type="button" class="precise-reference-preview" title="查看原图" aria-label="放大参考图 ${index+1}">${preciseReferencePreview(reference)}</button>
    <div class="precise-reference-heading">
      <label class="precise-reference-enabled"><input type="checkbox" data-reference-field="enabled" ${reference.enabled?'checked':''}><span title="${name}">${name}</span></label>
      <button type="button" data-reference-favorite="${index}" aria-label="收藏参考图"></button>
      ${total>1?`<button type="button" data-reference-move="-1" aria-label="上移" ${index===0?'disabled':''}>↑</button>
      <button type="button" data-reference-move="1" aria-label="下移" ${index===total-1?'disabled':''}>↓</button>`:''}
      <button type="button" class="text-btn" data-reference-remove aria-label="移除参考 ${index+1}" title="移除参考">×</button>
    </div>
    <div class="precise-reference-type">
      <select data-reference-field="type" aria-label="参考 ${index+1} 类型">${types.map(([value,label])=>`<option value="${value}" ${kind===value?'selected':''} ${!v5&&value==='outfit'?'disabled':''}>${label}</option>`).join('')}</select>
      <div class="reference-type-choices" role="group" aria-label="参考类型">${types.map(([value,label])=>`<button type="button" data-reference-type="${value}" aria-pressed="${kind===value}" ${!v5&&value==='outfit'?'disabled':''}><svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${referenceTypeIcons[value]}"/></svg>${label}</button>`).join('')}</div>
      ${!v5?'<small>服装参考仅支持 V5</small>':character?`<label class="precise-reference-outfit"><input type="checkbox" data-reference-field="prefer_same_outfit" ${reference.prefer_same_outfit?'checked':''}>优先相同服装</label>`:''}
    </div>
    <div class="precise-reference-fields">
      ${referenceSlider(reference,index,'strength',v5)}
      ${v5?'':referenceSlider(reference,index,'fidelity',v5)}
      <div class="precise-reference-error" data-reference-missing ${missing?'':'hidden'}>参考图缺失，请重新导入</div>
    </div></fieldset>`;
}
async function loadReferenceThumbnails(references){
  const ids=[...new Set(references.map(r=>r.id))].filter(id=>!preciseReferenceThumbnails.has(id));
  if(!ids.length)return;
  const thumbnails=await api.precise_reference_thumbnails(ids);
  for(const [id,image] of Object.entries(thumbnails))preciseReferenceThumbnails.set(id,image);
}
async function refreshPreciseReferenceThumbnails(references,serial){
  await loadReferenceThumbnails(references);
  if(serial!==preciseReferenceRenderSerial)return;
  for(const card of $('preciseReferenceList').children){
    const reference=references[Number(card.dataset.referenceIndex)];
    card.querySelector('.precise-reference-preview').innerHTML=preciseReferencePreview(reference);
    card.querySelector('[data-reference-missing]').hidden=preciseReferenceThumbnails.get(reference.id)!==null;
  }
}
function syncSlotConflictNotices(){
  const references=preciseReferences(),active=references.filter(r=>r.enabled);
  const enabled=new Set(active.map(r=>r.id)).size,total=references.length;
  const mode=imageEdit?.mode,director=mode==='director';
  const mixed=(mode==='img2img'||mode==='infill')&&enabled>0;
  const edit=$('imageEditConflictNotice'),reference=$('preciseReferenceConflictNotice');
  edit.hidden=!enabled||(!director&&!mixed);
  reference.hidden=!director&&!mixed;
  $('imageEditPauseReferences').hidden=!mixed;
  $('imageEditPauseReferences').disabled=preciseReferenceApplyingTargets.has(preciseReferenceTargetKey(preciseReferenceTarget()));
  edit.querySelector('span').textContent=edit.hidden?'':director
    ?`当前已启用 ${enabled} 张精确参考，导演工具不使用精确参考（不扣参考点）`
    :`当前同时生效：改图底图 ＋ ${enabled} 张精确参考（每张 +5 点）`;
  reference.querySelector('span').textContent=reference.hidden?'':director
    ?'当前处于导演工具模式，精确参考不参与本次处理'
    :`当前同时开启了${mode==='img2img'?'图生图':'局部重绘'}与 ${enabled} 张精确参考，将共同参与生图`;
  // Switching edit modes must also update the cost hint without rebuilding the reference cards.
  const cost=director?'导演工具不使用精确参考（不扣参考点）':enabled?`参考 +${enabled*5} 点/张`:'每启用一张参考图 +5 点/张';
  const model=canonicalImageModel(draft.model);
  $('preciseReferenceBadge').dataset.points=enabled&&!director?` · +${enabled*5}点`:'';
  $('preciseReferenceCost').textContent=(model.startsWith('nai-diffusion-5-')?'V5':model.startsWith('nai-diffusion-4-5-')?'V4.5':'仅支持 V4.5 / V5')+' · '+cost;
  const info=enabled?`已启用 ${enabled} 张参考图（${cost}），`:total?`已暂停 ${total} 张参考图，`:'';
  $('preciseReferenceQuickBtn').title=[DeskI18n.original($('preciseReferenceWarningText')),info+
    ($('preciseReferencePanel').open?'点击返回编辑':'点击打开精确参考栏'),'Alt+R'].filter(Boolean).join(' · ');
}
function syncReferenceStrengthReset(busy){
  $('preciseReferenceResetStrength').disabled=busy||!preciseReferences().some(r=>r.strength!==1);
}
function renderPreciseReferences(){
  const references=preciseReferences(),active=references.filter(r=>r.enabled);
  const enabled=new Set(active.map(r=>r.id)).size,total=references.length;
  const model=canonicalImageModel(draft.model),v5=model.startsWith('nai-diffusion-5-'),v45=model.startsWith('nai-diffusion-4-5-');
  const unsupported=!v5&&!v45,outfit=v45&&active.some(r=>r.type==='outfit');
  const warning=unsupported&&enabled?'当前模型不支持精确参考，请切换至 V4.5 / V5 或暂停参考。'
    :outfit?'V4.5 不支持服装参考，请改为角色+画风、停用或切换至 V5。':'';
  const quick=$('preciseReferenceQuickBtn'),open=$('preciseReferencePanel').open;
  const busy=preciseReferenceApplyingTargets.has(preciseReferenceTargetKey(preciseReferenceTarget()));
  quick.dataset.state=warning?'warning':enabled?'active':total?'paused':'empty';
  $('preciseReferenceBadge').textContent=enabled?' '+enabled:total?' 0/'+total:'';
  referenceTabCount('current',enabled);
  $('preciseReferenceCount').textContent=total?`${enabled} / ${total}`:'0';
  $('preciseReferenceWarning').hidden=!warning;
  $('preciseReferenceWarningText').textContent=warning;
  syncSlotConflictNotices();
  syncActiveFlow();
  $('preciseReferenceFix').textContent=unsupported?'一键暂停全部参考':'服装改为角色+画风';
  $('preciseReferenceTip').hidden=total>0;
  $('preciseReferenceBatch').hidden=!total;
  const headerToggle=$('preciseReferenceHeaderToggle');
  headerToggle.hidden=!total;
  headerToggle.ariaPressed=String(!enabled);
  headerToggle.textContent=$('preciseReferenceToggleAll').textContent=enabled?'全部暂停':'全部启用';
  for(const id of ['preciseReferenceHeaderToggle','preciseReferenceToggleAll','preciseReferenceClear','preciseReferenceFix'])$(id).disabled=busy;
  syncReferenceStrengthReset(busy);
  resetReferenceClear();
  const serial=++preciseReferenceRenderSerial;
  $('preciseReferenceList').innerHTML=references.map((reference,index)=>preciseReferenceCard(reference,index,v5,busy)).join('');
  syncReferenceStars();
  syncMountedReferences();
  syncPreciseReferenceSource();
  if(open&&!busy&&references.some(r=>!preciseReferenceThumbnails.has(r.id)))void refreshPreciseReferenceThumbnails(references,serial);
}

let recentReferences=[],recentReferenceSerial=0;
async function loadRecentReferences(){
  if(!$('preciseReferencePanel').open||!api.recent_precise_references)return;
  const serial=++recentReferenceSerial,items=await api.recent_precise_references();
  if(!$('preciseReferenceRecent').hidden)await loadReferenceThumbnails(items);
  if(serial!==recentReferenceSerial)return;
  recentReferences=items;
  referenceTabCount('recent',items.length);
  if(!$('preciseReferenceRecent').hidden)renderRecentReferences();
}
function renderRecentReferences(){
  $('preciseReferenceRecentList').innerHTML=recentReferences.map((r,i)=>`<div class="reference-recent-item" data-reference-id="${escapeHTML(r.id)}">
    <button type="button" data-reference-reuse="${i}" title="复用 ${escapeHTML(r.name)} · ${preciseReferenceTypes[r.type]} / ${r.strength}">
      ${referenceTile(r)}<span class="reference-mounted" hidden>已启用</span>
    </button>
    <button type="button" class="quiet" data-reference-save-recent="${i}">☆ 存收藏</button>
    <button type="button" data-reference-forget="${i}" aria-label="从最近记录移除 ${escapeHTML(r.name)}" title="仅移除记录，保留原图">×</button>
    </div>`).join('')||'<small>导入后可在这里复用参考图和参数</small>';
  syncMountedReferences();
}
async function rememberReferenceSettings(reference){
  const snapshot=clone(reference);
  const item=recentReferences.find(r=>r.id===reference.id);
  if(item){
    Object.assign(item,snapshot);
    if(!$('preciseReferenceRecent').hidden)renderRecentReferences();
  }
  await queueDocumentWrite(()=>api.update_recent_precise_reference(snapshot));
}
function updatePreciseReference(input,commit=true){
  const card=input.closest('[data-reference-index]'),index=Number(card.dataset.referenceIndex),field=input.dataset.referenceField;
  const reference=preciseReferences()[index];
  let value=input.type==='checkbox'?input.checked:input.value;
  if(field==='strength'||field==='fidelity'){
    value=Number(value);
    if(input.value.trim()===''||!Number.isFinite(value)||(field==='fidelity'&&(value<0||value>1))){
      input.setCustomValidity(DeskI18n.translate(field==='fidelity'?'保真度范围 0–1':'请输入有限的强度数值'));input.reportValidity();return;
    }
    input.setCustomValidity('');
    for(const peer of card.querySelectorAll(`[data-reference-field="${field}"]`)){
      if(peer!==input)peer.value=peer.type==='range'?Math.min(Number(peer.max),Math.max(Number(peer.min),value)):value;
      if(peer.type==='range')peer.style.setProperty('--progress',peer.value/peer.max*100+'%');
    }
    for(const button of input.closest('.precise-reference-strength').querySelectorAll('[aria-pressed]'))
      button.setAttribute('aria-pressed',String(Number(button.dataset.referencePreset)===value));
  }
  if(reference[field]!==value){
    reference[field]=value;
    if(field==='strength')syncReferenceStrengthReset(card.disabled);
    persist(false);
    if(field==='enabled'||field==='type'){renderPreciseReferences();scheduleCost();}
    else syncReferenceStars();
  }
  if(commit&&field!=='enabled')return rememberReferenceSettings(reference);
}
function commitReferenceList(){
  persist(false);scheduleCost();renderPreciseReferences();
}
function toggleAllReferences(){
  const enable=!preciseReferences().some(r=>r.enabled);
  for(const reference of preciseReferences())reference.enabled=enable;
  commitReferenceList();
}
async function resetReferenceStrengths(){
  const changed=preciseReferences().filter(r=>r.strength!==1);
  for(const reference of changed)reference.strength=1;
  commitReferenceList();
  await Promise.all(changed.map(rememberReferenceSettings));
  toast('已将全部参考强度复位为 1.0');
}
function fixReferenceCompatibility(){
  if(!canonicalImageModel(draft.model).startsWith('nai-diffusion-4-5-'))return toggleAllReferences();
  for(const reference of preciseReferences()){
    if(reference.enabled&&reference.type==='outfit'){
      reference.type='character&style';
      void rememberReferenceSettings(reference);
    }
  }
  commitReferenceList();
}
let referenceClearTimer;
function resetReferenceClear(){
  clearTimeout(referenceClearTimer);
  referenceClearTimer=null;
  $('preciseReferenceClear').textContent='清空';
}
function clearPreciseReferences(){
  if(!referenceClearTimer){
    $('preciseReferenceClear').textContent='再次点击确认清空';
    referenceClearTimer=setTimeout(resetReferenceClear,3500);
    return;
  }
  draft.precise_references=[];
  commitReferenceList();
}
function previewReference(references,index){
  if(preciseReferenceThumbnails.get(references[index].id)===null)return toast('参考图缺失，请重新导入',true);
  const items=references.map(r=>({...r,thumb:preciseReferenceThumbnails.get(r.id),has_example:true,precise:true}));
  return openArtistImagePreview(items[index],items,id=>api.precise_reference_preview(id));
}
function referenceCardAction(event){
  const button=event.target.closest('button');
  if(!button)return;
  const card=button.closest('[data-reference-index]'),index=Number(card.dataset.referenceIndex);
  const references=preciseReferences(),data=button.dataset;
  if(button.matches('.precise-reference-preview'))return previewReference(references,index);
  if(button.hasAttribute('data-reference-favorite')){
    const reference=references[index];
    return button.dataset.favoriteAction==='remove'?removeReferenceFavorite(reference.id):saveReferenceFavorite(reference);
  }
  if(data.referencePreset||data.referenceStep){
    const input=button.closest('.precise-reference-strength').querySelector('input[type=number]');
    if(data.referenceStep){
      const field=input.dataset.referenceField;
      const next=Math.round((references[index][field]+Number(data.referenceStep))*100)/100;
      input.value=Math.max(0,field==='fidelity'?Math.min(1,next):next);
    }else input.value=data.referencePreset;
    return updatePreciseReference(input,true);
  }
  if(data.referenceType){
    const input=card.querySelector('select');
    input.value=data.referenceType;
    return updatePreciseReference(input);
  }
  if(button.hasAttribute('data-reference-remove'))references.splice(index,1);
  else if(data.referenceMove){
    const next=index+Number(data.referenceMove);
    [references[index],references[next]]=[references[next],references[index]];
  }else return;
  commitReferenceList();
}
function applyPreciseReferenceAppend(target,references,open=true){
  const local=preciseReferenceLocalDraft(target);
  if(local)local.precise_references=clone(references);
  const visible=preciseReferenceTargetKey(target)===preciseReferenceTargetKey(preciseReferenceTarget());
  if(visible){
    draft.precise_references=clone(references);
    if(open&&!$('preciseReferencePanel').open)setPreciseReferenceOpen(true);
    else renderPreciseReferences();
    scheduleCost();
  }
  return visible;
}
function referenceAddedToast(message,offerOpen){
  toast(message);
  if(!offerOpen)return;
  const button=document.createElement('button');
  button.type='button';button.title='打开精确参考栏';
  button.textContent=message+' · 调参数';
  const dialog=document.activeElement.closest('dialog[open]')||document.querySelector('dialog:modal');
  if(dialog){
    // A modal makes the normal toast inert. Keep its shortcut in the same layer.
    dialog.querySelector('.reference-notice')?.remove();
    button.className='reference-notice';
    dialog.append(button);
    setTimeout(()=>button.remove(),4500);
  }else{
    button.className='reference-toast-link';
    $('toast').replaceChildren(button);
    clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,4500);
  }
  button.onclick=()=>{
    button.remove();$('toast').hidden=true;
    if(dialog)dialog.close();
    showLineageEditor();
    setPreciseReferenceOpen(true);
  };
}
async function importReferenceBatch(read,open=true,quickType=null){
  const target=preciseReferenceTarget(),revision=ordinaryDraftRevision,key=preciseReferenceTargetKey(target);
  await flush();
  const added=await read();
  if(!added.length)return;
  for(const reference of added){
    if(quickType)reference.type=quickType;
    if(preciseReferenceThumbnails.get(reference.id)===null)preciseReferenceThumbnails.delete(reference.id);
  }
  await flush();
  return queueDocumentWrite(async()=>{
    if(target.kind==='draft'&&revision!==ordinaryDraftRevision)
      throw Error('已切换独立画稿，未添加参考图。可从最近记录复用。');
    const current=preciseReferenceLocalDraft(target);
    const previous=new Map(current?preciseReferences(current).map(r=>[r.id,r.enabled]):[]);
    const visible=()=>key===preciseReferenceTargetKey(preciseReferenceTarget());
    preciseReferenceApplyingTargets.add(key);
    if(visible())renderPreciseReferences();
    let references;
    try{
      references=await api.append_precise_references(target,added,!!quickType);
    }finally{
      preciseReferenceApplyingTargets.delete(key);
      if(!references&&visible())renderPreciseReferences();
    }
    const wasOpen=$('preciseReferencePanel').open;
    if(!applyPreciseReferenceAppend(target,references,open)){
      toast('参考图已加入对应'+(target.kind==='workflow'?'分镜':target.kind==='image'?'图片':'画稿'));
      return;
    }
    const message=quickType?'已挂载当前图 · '+preciseReferenceTypes[quickType]
      :added.some(r=>!previous.has(r.id))?`已加入精确参考（共 ${references.length} 张）`
      :added.some(r=>!previous.get(r.id))?'已在参考列表，已为你启用':'该图已在精确参考中';
    referenceAddedToast(message,!open);
    if(wasOpen)void loadRecentReferences();
  });
}
function addPreciseReferenceImages(ids,open=true){
  return importReferenceBatch(async()=>{
    const added=[];
    for(const id of ids)added.push(await api.precise_reference_from_image(id));
    return added;
  },open);
}
async function readReferenceFile(file){
  if(file.size>50*1024*1024)throw Error('单张参考图片限 50 MB');
  if(!/^image\/(png|jpeg|webp)$/i.test(file.type)&&!/[.](png|jpe?g|webp)$/i.test(file.name))
    throw Error('参考图片仅支持 PNG、JPEG 和 WebP');
  return readDroppedFile(file);
}
function addPreciseReferenceFiles(files){
  return importReferenceBatch(async()=>{
    const added=[];
    for(const file of files){
      added.push(await api.precise_reference_from_bytes(file.name,await readReferenceFile(file)));
    }
    return added;
  });
}
async function referenceArtistFile(id){
  const item=artistItem(id);
  const src=item.has_example?await api.artist_style_example(id):item.thumb;
  if(typeof src!=='string'||!src.includes(','))throw Error('该画师串没有可用例图');
  const [mime,data]=src.split(',',2);
  const semi=mime.indexOf(';');
  const rawExt=mime.startsWith('data:image/')&&semi>11?mime.slice('data:image/'.length,semi).replace('jpeg','jpg'):'webp';
  const extension=/^[a-z0-9]+$/i.test(rawExt)?rawExt.toLowerCase():'webp';
  const label=artistLabel(item).trim().replace(/\.(png|jpe?g|webp)$/i,'').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_');
  const name=Array.from(label).slice(0,80).join('').replace(/[. ]+$/,'_').replace(/^_+$/,'')||'画师例图';
  return {name:name+'.'+extension,data};
}
function addPreciseReferenceArtist(id){
  return importReferenceBatch(async()=>{
    const {name,data}=await referenceArtistFile(id);
    return [await api.precise_reference_from_bytes(name,data)];
  });
}
async function favoriteReferenceArtist(id){
  const {name,data}=await referenceArtistFile(id);
  return changeReferenceFavorites(async()=>
    (await api.favorite_precise_reference_from_bytes(name,data)).favorites,'已将「'+name+'」存入参考收藏');
}
async function addPreciseReferences(fromImage=false){
  if(fromImage)return addPreciseReferenceImages([selected.id]);
  preciseReferenceImportBusy=true;syncPreciseReferenceSource();
  try{await importReferenceBatch(()=>api.import_precise_references());}
  finally{preciseReferenceImportBusy=false;syncPreciseReferenceSource();}
}
let referenceFavorites=[],referenceFavoriteRead=0;
function syncReferenceStars(){
  for(const button of $('preciseReferenceList').querySelectorAll('[data-reference-favorite]')){
    const ref=preciseReferences()[button.dataset.referenceFavorite],saved=referenceFavorites.find(item=>item.id===ref.id);
    const changed=saved&&['name','type','strength','fidelity','prefer_same_outfit'].some(key=>saved[key]!==ref[key]);
    button.dataset.favoriteAction=!saved?'save':changed?'update':'remove';
    button.title=!saved?'收藏参考图及当前参数':changed?'更新收藏参数':'取消收藏，保留当前画稿和原图';
    button.setAttribute('aria-label',button.title);
    button.ariaPressed=String(!!saved);
    button.textContent=saved?'★':'☆';
  }
}
function syncMountedReferences(){
  const enabled=new Set(preciseReferences().filter(r=>r.enabled).map(r=>r.id));
  for(const button of $('preciseReferenceFavoriteGrid').querySelectorAll('[data-reference-mount]')){
    const mounted=enabled.has(button.dataset.referenceMount);
    button.ariaPressed=String(mounted);
    button.querySelector('.reference-mounted').hidden=!mounted;
  }
  for(const item of $('preciseReferenceRecentList').querySelectorAll('.reference-recent-item')){
    const mounted=enabled.has(item.dataset.referenceId);
    item.classList.toggle('is-mounted',mounted);
    item.querySelector('.reference-mounted').hidden=!mounted;
  }
}
function setReferenceFavorites(items){
  ++referenceFavoriteRead;
  referenceFavorites=items;
  for(const ref of items){
    if(preciseReferenceThumbnails.get(ref.id)===null)preciseReferenceThumbnails.delete(ref.id);
  }
  referenceTabCount('favorites',items.length);
  syncReferenceStars();
  if(!$('preciseReferenceFavoritesView').hidden)renderReferenceFavorites();
}
async function loadReferenceFavorites(){
  const serial=++referenceFavoriteRead,items=await api.favorite_precise_references();
  if(serial===referenceFavoriteRead)setReferenceFavorites(items);
}
function changeReferenceFavorites(write,message){
  return queueDocumentWrite(async()=>{
    setReferenceFavorites(await write());
    toast(message);
  });
}
function saveReferenceFavorite({saved_at,used_at,...ref}){
  return changeReferenceFavorites(()=>api.save_favorite_precise_reference(ref),'已保存到「参考收藏」');
}
function removeReferenceFavorite(id){
  return changeReferenceFavorites(()=>api.remove_favorite_precise_reference(id),'已移除收藏，原图和当前画稿不变');
}
async function favoriteReferenceImages(ids){
  for(const id of ids)await changeReferenceFavorites(async()=>
    (await api.favorite_precise_reference_from_image(id)).favorites,'已收藏到参考图库');
}
async function favoriteReferenceFiles(files){
  for(const file of files){
    const base64=await readReferenceFile(file);
    await changeReferenceFavorites(async()=>
      (await api.favorite_precise_reference_from_bytes(file.name,base64)).favorites,'已导入参考收藏');
  }
}
function referenceTile(ref){
  const strength=Number.isInteger(ref.strength)?ref.strength.toFixed(1):ref.strength;
  return `<span class="reference-library-image"><span class="reference-thumbnail">${preciseReferencePreview(ref)}</span>
    <span class="reference-type-tag">${preciseReferenceTypes[ref.type]}</span>
    <span class="reference-strength-tag">强度 ${strength}</span></span>
    <strong class="reference-tile-name">${escapeHTML(ref.name)}</strong>`;
}
async function renderReferenceFavorites(){
  const grid=$('preciseReferenceFavoriteGrid'),query=$('referenceFavoriteSearch').value.trim().toLowerCase();
  const type=$('referenceFavoriteFilters').querySelector('[aria-pressed=true]').dataset.referenceFilter;
  const items=referenceFavorites.filter(r=>(!type||r.type===type)&&r.name.toLowerCase().includes(query));
  grid.innerHTML=items.map(r=>`<article class="reference-preset-card" data-reference-id="${escapeHTML(r.id)}">
    <button type="button" data-reference-mount="${escapeHTML(r.id)}" title="${escapeHTML(r.name)} · 单击挂载或暂停">
      ${referenceTile(r)}<span class="reference-mounted" hidden>已挂载 ✓</span>
    </button>
    <button type="button" data-reference-zoom aria-label="查看原图" title="查看原图">
      <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="1.75" fill="none"><circle cx="10" cy="10" r="7"/><path d="M15 15 22 22M10 6v8M6 10h8"/></svg>
    </button>
    <div class="reference-tile-actions">
      <button type="button" data-reference-edit class="quiet" aria-expanded="false" title="编辑参数 / 改名">编辑参数</button>
      <button type="button" data-reference-unfavorite class="quiet" title="仅移除收藏，原图和画稿不变">移除收藏</button>
    </div>
  </article>`).join('')||`<p class="reference-empty">${referenceFavorites.length?'没有匹配的收藏，换个关键词或类型试试。':'点参考卡上的 ☆ 保存参数，或拖入一张图片。'}</p>`;
  syncMountedReferences();
  const cards=[...grid.children];
  // Keep each thumbnail response small and stop decoding as soon as the view changes.
  for(let start=0;start<items.length;start+=12){
    const batch=items.slice(start,start+12);
    if(batch.every(item=>preciseReferenceThumbnails.has(item.id)))continue;
    await loadReferenceThumbnails(batch);
    if(grid.firstElementChild!==cards[0]||!grid.checkVisibility())return;
    batch.forEach((r,index)=>cards[start+index].querySelector('.reference-thumbnail').innerHTML=preciseReferencePreview(r));
  }
}
function editReferenceFavorite(card,ref){
  const button=card.querySelector('[data-reference-edit]'),editor=card.querySelector('form');
  button.ariaExpanded=String(!editor);
  if(editor)return editor.remove();
  card.insertAdjacentHTML('beforeend',`<form class="reference-edit-favorite">
    <label>名称<input name="name" maxlength="120" value="${escapeHTML(ref.name)}"></label>
    <label>类型<select name="type">${Object.entries(preciseReferenceTypes).map(([key,label])=>`<option value="${key}" ${ref.type===key?'selected':''}>${label}</option>`).join('')}</select></label>
    <label>强度<input name="strength" type="number" step="any" required value="${ref.strength}"></label>
    <label>保真度<input name="fidelity" type="number" step="any" min="0" max="1" required value="${ref.fidelity}"></label>
    <label><input name="outfit" type="checkbox" ${ref.prefer_same_outfit?'checked':''}>优先相同服装</label>
    <button type="submit" class="accent-btn">保存参数</button>
  </form>`);
  const form=card.querySelector('form');
  form.onsubmit=event=>{
    event.preventDefault();
    const fields=form.elements;
    return saveReferenceFavorite({...ref,name:fields.namedItem('name').value.trim(),type:fields.namedItem('type').value,
      strength:fields.strength.valueAsNumber,fidelity:fields.fidelity.valueAsNumber,prefer_same_outfit:fields.outfit.checked});
  };
  form.querySelector('input').focus();
}
function mountFavoriteReference({saved_at,...ref}){
  const current=preciseReferences().find(r=>r.id===ref.id);
  if(!current)return importReferenceBatch(()=>[{...ref,enabled:true}]);
  if(current.enabled)current.enabled=false;
  else Object.assign(current,ref,{enabled:true});
  commitReferenceList();
  toast(current.enabled?'已启用收藏参数':'已暂停该参考图');
}
function referenceFavoriteAction(event){
  const button=event.target.closest('button');
  if(!button||button.type==='submit')return;
  const card=button.closest('[data-reference-id]');
  const index=referenceFavorites.findIndex(r=>r.id===card.dataset.referenceId);
  const ref=referenceFavorites[index];
  if(button.hasAttribute('data-reference-zoom'))return previewReference(referenceFavorites,index);
  if(button.hasAttribute('data-reference-edit'))return editReferenceFavorite(card,ref);
  if(button.hasAttribute('data-reference-unfavorite')){
    if(button.classList.contains('is-armed'))return removeReferenceFavorite(ref.id);
    button.classList.add('is-armed');button.textContent='确认移除';
    setTimeout(()=>{button.classList.remove('is-armed');button.textContent='移除收藏';},3000);
    return;
  }
  // Keyboard activation is immediate. A double-click previews without changing the draft.
  if(!event.detail)return mountFavoriteReference(ref);
  clearTimeout(button.mountTimer);
  if(event.detail===1){
    const target=preciseReferenceTargetKey(preciseReferenceTarget()),revision=ordinaryDraftRevision;
    button.mountTimer=setTimeout(()=>{
      if(button.checkVisibility()&&target===preciseReferenceTargetKey(preciseReferenceTarget())&&revision===ordinaryDraftRevision)
        void mountFavoriteReference(ref);
    },250);
  }
}
let referenceArtistSection='all';
function syncReferenceArtists(){
  const items=artistStyles.filter(artistHasExample);
  referenceTabCount('artist',items.length);
  if(!$('preciseReferencePanel').open||$('preciseReferenceArtistView').hidden)return;
  const counts=artistCategoryCounts(items);
  if(!counts.has(referenceArtistSection))referenceArtistSection='all';
  const sections=[{id:'all',label:'全部'},...artistCategories.filter(c=>counts.has(c.id))];
  $('referenceArtistSections').innerHTML=sections.map(({id,label})=>
    `<button type="button" data-reference-artist-section="${escapeHTML(id)}" aria-pressed="${referenceArtistSection===id}">${escapeHTML(label)} ${counts.get(id)}</button>`
  ).join('');
  renderReferenceArtistGrid();
}
function renderReferenceArtistGrid(){
  const query=$('referenceArtistSearch').value.trim().toLowerCase();
  const items=artistStyles.filter(item=>artistHasExample(item)&&
    (referenceArtistSection==='all'||item.category===referenceArtistSection)&&(!query||artistSearchText(item).includes(query)));
  const grid=$('preciseReferenceArtistGrid');
  grid.innerHTML=items.map(item=>{
    const label=escapeHTML(artistLabel(item));
    return `<article class="reference-preset-card" data-reference-artist-id="${escapeHTML(item.id)}">
      <span class="reference-library-image">
        ${item.thumb?`<img loading="lazy" src="${escapeHTML(item.thumb)}" alt="${label}" draggable="false">`:'点击放大查看例图'}
        <span class="reference-strength-tag">${escapeHTML(artistSectionLabel(item))}</span>
      </span>
      <button type="button" data-reference-zoom title="放大例图" aria-label="放大例图 ${label}">⤢</button>
      <strong class="reference-tile-name" title="${label}">${label}</strong>
      <div class="reference-tile-actions">
        <button type="button" class="accent-btn" data-reference-artist-use>＋ 设为参考</button>
        <button type="button" class="quiet" data-reference-artist-save>★ 存参考收藏</button>
      </div>
    </article>`;
  }).join('')||`<p class="reference-empty">${query?'没有匹配的画师串，换个关键词试试。':'还没有带例图的画师串。可先在图库点亮 ☆ 收藏图片。'}</p>`;
  grid.onclick=event=>{
    const card=event.target.closest('[data-reference-artist-id]');
    if(!card)return;
    const id=card.dataset.referenceArtistId;
    if(event.target.closest('[data-reference-artist-use]')){
      void addPreciseReferenceArtist(id).catch(error=>toast(error.message||String(error),true));
      return;
    }
    if(event.target.closest('[data-reference-artist-save]')){
      void favoriteReferenceArtist(id).catch(error=>toast(error.message||String(error),true));
      return;
    }
    if(event.target.closest('[data-reference-zoom],.reference-library-image'))
      openArtistImagePreview(artistItem(id),items,key=>api.artist_style_example(key));
  };
}
function studioGalleryFavorites(query='',full=false){
  return api.gallery_snapshot(query,true,null,null,null,null,false,full);
}
async function loadStudioGalleryPreviews(grid,rows){
  const images=new Map([...grid.querySelectorAll('img[data-studio-preview]')].map(image=>[image.dataset.studioPreview,image]));
  const first=grid.firstElementChild;
  for(let offset=0;offset<rows.length;offset+=4){
    const ids=rows.slice(offset,offset+4).map(row=>row.id);
    const previews=await api.gallery_previews(ids,384);
    if(grid.firstElementChild!==first||!grid.checkVisibility())return;
    for(const id of ids){
      const image=images.get(id);
      if(previews[id])image.src=previews[id];
      else image.alt='原图暂不可用';
    }
  }
}
let referenceGallerySerial=0;
async function loadReferenceGallery(full=false){
  const serial=++referenceGallerySerial,query=$('referenceGalleryFavSearch').value.trim();
  const {images,hasMore}=await studioGalleryFavorites(query,full);
  if(serial!==referenceGallerySerial)return;
  referenceTabCount('gallery',images.length+(hasMore?'+':''));
  if($('preciseReferenceGalleryFavView').hidden)return;
  const grid=$('preciseReferenceGalleryFavGrid');
  $('referenceGalleryFavMore').hidden=!hasMore;
  grid.innerHTML=images.map(row=>`<article class="reference-preset-card" data-reference-gallery-id="${escapeHTML(row.id)}">
    <span class="reference-library-image"><img data-studio-preview="${escapeHTML(row.id)}" alt="${escapeHTML(row.title)}" draggable="false"></span>
    <strong class="reference-tile-name" title="${escapeHTML(row.title)}">${escapeHTML(row.title)}</strong>
    <div class="reference-tile-actions">
      <button type="button" class="accent-btn" data-reference-gallery-use>＋ 设为参考</button>
      <button type="button" class="quiet" data-reference-gallery-save>★ 存参考收藏</button>
    </div>
  </article>`).join('')||`<p class="reference-empty">${query?'没有匹配的图库收藏。':'在右侧点亮图片右上角 ☆ 收藏后，这里就能一键选作参考图'}</p>`;
  await loadStudioGalleryPreviews(grid,images);
}
function bindReferenceLibrary(){
  const tabs=$('preciseReferenceTabs');
  tabs.onclick=event=>{
    const tab=event.target.closest('button');
    if(tab)selectReferenceTab(tab.dataset.referenceTab);
  };
  tabs.onkeydown=event=>{
    const buttons=[...tabs.children],index=buttons.indexOf(event.target);
    const next={ArrowRight:(index+1)%buttons.length,ArrowLeft:(index+buttons.length-1)%buttons.length,Home:0,End:buttons.length-1}[event.key];
    if(next===undefined)return;
    event.preventDefault();buttons[next].focus();buttons[next].click();
  };
  const filters=$('referenceFavoriteFilters');
  filters.innerHTML=Object.entries({'':'全部',...preciseReferenceTypes}).map(([key,label])=>
    `<button type="button" data-reference-filter="${key}" aria-pressed="${!key}">${label}</button>`).join('');
  filters.onclick=event=>{
    if(!event.target.matches('button'))return;
    for(const button of filters.children)button.ariaPressed=String(event.target===button);
    renderReferenceFavorites();
  };
  $('referenceFavoriteSearch').oninput=renderReferenceFavorites;
  $('referenceFavoriteCurrent').onclick=()=>favoriteReferenceImages([selected.id]);
  const files=$('referenceFavoriteFiles');
  $('referenceFavoriteImport').onclick=()=>files.click();
  files.onchange=()=>{
    const picked=[...files.files];files.value='';
    return favoriteReferenceFiles(picked);
  };
  const favorites=$('preciseReferenceFavoriteGrid');
  favorites.onclick=referenceFavoriteAction;
  favorites.ondblclick=event=>{
    const button=event.target.closest('[data-reference-mount]');
    if(button){
      clearTimeout(button.mountTimer);
      previewReference(referenceFavorites,referenceFavorites.findIndex(r=>r.id===button.dataset.referenceMount));
    }
  };
  $('referenceGalleryFavSearch').oninput=()=>loadReferenceGallery();
  $('referenceArtistSearch').oninput=renderReferenceArtistGrid;
  $('referenceArtistSections').onclick=event=>{
    const button=event.target.closest('[data-reference-artist-section]');
    if(!button)return;
    referenceArtistSection=button.dataset.referenceArtistSection;
    for(const option of $('referenceArtistSections').children)option.ariaPressed=String(option===button);
    renderReferenceArtistGrid();
  };
  $('referenceGalleryFavMore').onclick=()=>loadReferenceGallery(true);
  $('preciseReferenceGalleryFavGrid').onclick=event=>{
    const button=event.target.closest('button');
    if(!button)return;
    const id=button.closest('article').dataset.referenceGalleryId;
    return button.hasAttribute('data-reference-gallery-save')?favoriteReferenceImages([id]):addPreciseReferenceImages([id]);
  };
}
function bindPreciseReferences(){
  bindReferenceLibrary();
  const panel=$('preciseReferencePanel'),quick=$('preciseReferenceQuickBtn');
  quick.onclick=()=>setPreciseReferenceOpen(!panel.open);
  panel.addEventListener('toggle',()=>setPreciseReferenceOpen(panel.open));
  $('preciseReferenceBack').onclick=()=>{setPreciseReferenceOpen(false);quick.focus();};
  document.addEventListener('keydown',event=>{
    if(event.repeat||event.defaultPrevented||event.isComposing||switchingImage||lineageBrowserOpen)return;
    if(event.altKey&&!event.ctrlKey&&!event.shiftKey&&!event.metaKey&&event.key.toLowerCase()==='r'){
      if(preciseReferenceInputBlocked(event))return;
      event.preventDefault();quick.click();
    }else if(event.key==='Escape'&&panel.open&&!document.querySelector(referenceOverlaySelector)){
      event.preventDefault();$('preciseReferenceBack').click();
    }
  });
  $('preciseReferenceImport').onclick=()=>addPreciseReferences();
  $('preciseReferenceCurrent').onclick=()=>addPreciseReferences(true);
  for(const button of $('preciseReferenceQuickCurrentTypes').querySelectorAll('button'))button.onclick=()=>{
    const id=selected.id;
    return importReferenceBatch(async()=>[await api.precise_reference_from_image(id)],true,button.dataset.currentType);
  };
  $('preciseReferenceAskAI').onclick=()=>stageActiveFlowAIInstruction('reference');
  $('preciseReferenceToPrompts').onclick=returnToFlowPrompts;
  $('preciseReferenceHeaderToggle').onclick=$('preciseReferenceToggleAll').onclick=toggleAllReferences;
  $('preciseReferenceResetStrength').onclick=resetReferenceStrengths;
  $('preciseReferenceClear').onclick=clearPreciseReferences;
  $('preciseReferenceFix').onclick=fixReferenceCompatibility;
  $('preciseReferenceList').addEventListener('input',event=>{
    if(event.target.matches('[data-reference-range]'))updatePreciseReference(event.target,false);
  });
  $('preciseReferenceList').addEventListener('change',event=>updatePreciseReference(event.target));
  $('preciseReferenceList').addEventListener('click',referenceCardAction);
  $('preciseReferenceViewEdit').onclick=()=>{
    setImageEditOpen(true);
    $('imageEditPanel').scrollTop=0;
    $('imageEditBack').focus();
  };
  $('preciseReferenceExitEdit').onclick=()=>{
    setImageEditMode('generate');
    $('preciseReferenceBack').focus();
  };
  $('preciseReferenceRecentList').onclick=async event=>{
    const button=event.target.closest('button');
    if(!button)return;
    const {referenceForget,referenceReuse,referenceSaveRecent}=button.dataset;
    if(referenceSaveRecent!==undefined)return saveReferenceFavorite(recentReferences[referenceSaveRecent]);
    if(referenceForget!==undefined){
      const {id}=recentReferences[referenceForget];
      await queueDocumentWrite(()=>api.remove_recent_precise_reference(id));
      await loadRecentReferences();
    }else{
      const {used_at,...reference}=recentReferences[referenceReuse];
      await importReferenceBatch(()=>[{...reference,enabled:true}]);
    }
  };
}

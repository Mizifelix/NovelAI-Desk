'use strict';
const preciseReferenceTypes={character:'角色',style:'画风',outfit:'服装','character&style':'角色＋画风'};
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
}
function preciseReferencePreview(reference){
  const thumbnail=preciseReferenceThumbnails.get(reference.id);
  return typeof thumbnail==='string'?`<img src="${escapeHTML(thumbnail)}" alt="${escapeHTML(reference.name)}">`
    :`<span>${thumbnail===null?'参考图缺失':'载入中…'}</span>`;
}
function preciseReferenceCard(reference,index,v5,busy){
  const thumbnail=preciseReferenceThumbnails.get(reference.id),missing=thumbnail===null;
  const unsupported=!v5&&reference.type==='outfit',character=reference.type==='character'||reference.type==='character&style';
  return `<fieldset class="precise-reference-card${reference.enabled?'':' is-disabled'}" data-reference-index="${index}" ${busy?'disabled':''}>
    <div class="precise-reference-preview">${preciseReferencePreview(reference)}</div><div class="precise-reference-fields">
    <div class="precise-reference-heading"><label class="precise-reference-enabled"><input type="checkbox" data-reference-field="enabled" ${reference.enabled?'checked':''}><span title="${escapeHTML(reference.name)}">${escapeHTML(reference.name)}</span></label><button type="button" class="text-btn" data-reference-remove aria-label="移除参考 ${index+1}" title="移除参考">×</button></div>
    <label class="precise-reference-type">参考<select data-reference-field="type" aria-label="参考 ${index+1} 类型">${Object.entries(preciseReferenceTypes).map(([value,label])=>`<option value="${value}" ${reference.type===value?'selected':''} ${!v5&&value==='outfit'?'disabled':''}>${label}</option>`).join('')}</select></label>
    <div class="precise-reference-strength"><label for="referenceStrength${index}">强度</label><input type="range" data-reference-field="strength" data-reference-range min="0" max="${v5?5:1}" step="0.05" value="${Math.min(v5?5:1,Math.max(0,reference.strength))}" aria-label="参考 ${index+1} 强度滑块"><input id="referenceStrength${index}" type="number" data-reference-field="strength" step="any" value="${reference.strength}" aria-label="参考 ${index+1} 强度"></div>
    ${v5&&character?`<label class="precise-reference-outfit"><input type="checkbox" data-reference-field="prefer_same_outfit" ${reference.prefer_same_outfit?'checked':''}>优先相同服装</label>`:''}
    ${!v5?`<div class="precise-reference-strength"><label for="referenceFidelity${index}">保真度</label><input type="range" data-reference-field="fidelity" data-reference-range min="0" max="1" step="0.05" value="${reference.fidelity}" aria-label="参考 ${index+1} 保真度滑块"><input id="referenceFidelity${index}" type="number" data-reference-field="fidelity" min="0" max="1" step="0.05" value="${reference.fidelity}" aria-label="参考 ${index+1} 保真度"></div>`:''}
    <div class="precise-reference-error" data-reference-missing ${missing?'':'hidden'}>参考图缺失，请重新导入</div>
    ${unsupported?'<div class="precise-reference-error">服装参考需要 V5；切换模型或停用此项</div>':''}
    </div></fieldset>`;
}
async function refreshPreciseReferenceThumbnails(ids,serial){
  const thumbnails=await api.precise_reference_thumbnails(ids);
  for(const [id,image] of Object.entries(thumbnails))preciseReferenceThumbnails.set(id,image);
  if(serial!==preciseReferenceRenderSerial)return;
  for(const card of $('preciseReferenceList').querySelectorAll('[data-reference-index]')){
    const reference=preciseReferences()[Number(card.dataset.referenceIndex)];
    card.querySelector('.precise-reference-preview').innerHTML=preciseReferencePreview(reference);
    card.querySelector('[data-reference-missing]').hidden=preciseReferenceThumbnails.get(reference.id)!==null;
  }
}
function renderPreciseReferences(){
  const references=preciseReferences(),enabled=references.filter(reference=>reference.enabled).length;
  const serial=++preciseReferenceRenderSerial,v5=canonicalImageModel(draft.model).startsWith('nai-diffusion-5-');
  const busy=preciseReferenceApplyingTargets.has(preciseReferenceTargetKey(preciseReferenceTarget()));
  $('preciseReferenceCount').textContent=references.length?`${enabled} / ${references.length}`:'0';
  $('preciseReferenceCost').textContent=enabled?`参考 ＋${enabled*5} 点 / 张`:'';
  $('preciseReferenceList').innerHTML=references.map((reference,index)=>preciseReferenceCard(reference,index,v5,busy)).join('');
  syncPreciseReferenceSource();
  const missing=[...new Set(references.map(reference=>reference.id))].filter(id=>!preciseReferenceThumbnails.has(id));
  if(missing.length)void refreshPreciseReferenceThumbnails(missing,serial);
}
function updatePreciseReference(input){
  const card=input.closest('[data-reference-index]'),index=Number(card.dataset.referenceIndex),field=input.dataset.referenceField;
  const reference=preciseReferences()[index];
  let value=input.type==='checkbox'?input.checked:input.value;
  if(field==='strength'||field==='fidelity'){
    value=Number(value);
    if(input.value.trim()===''||!Number.isFinite(value)||(field==='fidelity'&&(value<0||value>1))){
      input.setCustomValidity(field==='fidelity'?'保真度范围 0–1':'请输入有限的强度数值');input.reportValidity();return;
    }
    input.setCustomValidity('');
    for(const peer of card.querySelectorAll(`[data-reference-field="${field}"]`)){
      if(peer!==input)peer.value=peer.type==='range'?Math.min(Number(peer.max),Math.max(Number(peer.min),value)):value;
    }
  }
  reference[field]=value;
  persist();scheduleCost();
  if(field==='enabled'||field==='type')renderPreciseReferences();
}
function applyPreciseReferenceAppend(target,references){
  const local=preciseReferenceLocalDraft(target);
  if(local)local.precise_references=clone(references);
  const visible=preciseReferenceTargetKey(target)===preciseReferenceTargetKey(preciseReferenceTarget());
  if(visible){
    draft.precise_references=clone(references);
    $('preciseReferencePanel').open=true;renderPreciseReferences();scheduleCost();
  }
  return visible;
}
async function addPreciseReferences(fromImage=false){
  const target=preciseReferenceTarget(),imageId=fromImage?selected?.id:null;
  if(fromImage&&(!imageId||selected.missing))return;
  if(!fromImage){preciseReferenceImportBusy=true;syncPreciseReferenceSource();}
  try{
    await flush();
    const added=fromImage?[await api.precise_reference_from_image(imageId)]:await api.import_precise_references();
    if(!added.length)return;
    for(const reference of added)preciseReferenceThumbnails.delete(reference.id);
    await flush();
    const append=async()=>{
      const key=preciseReferenceTargetKey(target);preciseReferenceApplyingTargets.add(key);
      if(key===preciseReferenceTargetKey(preciseReferenceTarget()))renderPreciseReferences();
      try{
        const references=await api.append_precise_references(target,added);
        if(!applyPreciseReferenceAppend(target,references))toast('参考图已加入对应'+(target.kind==='workflow'?'分镜':target.kind==='image'?'图片':'画稿'));
      }finally{
        preciseReferenceApplyingTargets.delete(key);
        if(key===preciseReferenceTargetKey(preciseReferenceTarget()))renderPreciseReferences();
      }
    };
    saveChain=saveChain.then(append,append);await saveChain;
  }finally{if(!fromImage){preciseReferenceImportBusy=false;syncPreciseReferenceSource();}}
}
function bindPreciseReferences(){
  $('preciseReferenceImport').onclick=()=>addPreciseReferences();
  $('preciseReferenceCurrent').onclick=()=>addPreciseReferences(true);
  $('preciseReferenceList').addEventListener('input',event=>{
    if(event.target.matches('input[type="range"][data-reference-field]'))updatePreciseReference(event.target);
  });
  $('preciseReferenceList').addEventListener('change',event=>{
    if(event.target.matches('[data-reference-field]:not(input[type="range"])'))updatePreciseReference(event.target);
  });
  $('preciseReferenceList').addEventListener('click',event=>{
    const remove=event.target.closest('[data-reference-remove]');if(!remove)return;
    const index=Number(remove.closest('[data-reference-index]').dataset.referenceIndex);
    draft.precise_references=preciseReferences().filter((reference,position)=>position!==index);
    persist();scheduleCost();renderPreciseReferences();
  });
}

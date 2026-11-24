'use strict';
function emptyPromptCore() { return {positive:'',negative:'',positive_locked:false,negative_locked:false}; }
function newPromptCoreId() {
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
  return hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20);
}
function newPromptCharacter(name) {
  return {name,positive:'',negative:'',centers:[{x:.5,y:.5}],core:emptyPromptCore(),core_id:newPromptCoreId(),prompt_chunks:emptyPromptChunks()};
}
function ensurePromptCores(d) {
  d.core ??= emptyPromptCore();ensureChunkOwner(d);
  for(const c of d.characters){c.core ??= emptyPromptCore();c.core_id ??= newPromptCoreId();ensureChunkOwner(c);}
  return d;
}
function hasLockedCore(owner) { return (!!owner.core && (owner.core.positive_locked || owner.core.negative_locked)) || hasLockedChunks(owner); }
function hasPromptCore(owner) { return (!!owner.core && !!(owner.core.positive || owner.core.negative || hasLockedCore(owner))) || hasPromptChunks(owner); }
function coreUnits(text) {
  const ranges=promptProtectedRanges(text), parts=[]; let start=0;
  for(const m of text.matchAll(/[,，\n]/g)){
    if(ranges.some(r=>m.index>=r[0]&&m.index<r[1]))continue;
    parts.push({text:text.slice(start,m.index),raw:text.slice(start,m.index+1)});start=m.index+1;
  }
  parts.push({text:text.slice(start),raw:text.slice(start)});
  return parts;
}
const coreKey = text => text.trim().toLowerCase().replace(/\s+/g,' ');
function coreAtoms(text) {
  return text.replace(/[-+]?\d+(?:\.\d+)?::|::|[{}\[\]]/g,'').split(/[,，\n]/).map(coreKey).filter(Boolean);
}
function variableWithoutCore(value, core) {
  if(!core.trim())return value;
  const known=new Set(coreAtoms(core));
  const parts=coreUnits(value), kept=parts.filter(p=>{const atoms=coreAtoms(p.text);return !atoms.length || !atoms.every(t=>known.has(t));});
  return kept.length===parts.length?value:kept.map(p=>p.raw).join('').trim().replace(/[,，]\s*$/,'');
}
function exactCoreVariable(value,core) {
  const keys=new Set(coreUnits(core).map(p=>coreKey(p.text)).filter(Boolean));
  const parts=coreUnits(value),kept=parts.filter(p=>!keys.has(coreKey(p.text)));
  return kept.length===parts.length?value:kept.map(p=>p.raw).join('').trim().replace(/[,，]\s*$/,'');
}
function ordinaryPromptText(variableOwner,coreOwner,side,enabled=advancedPromptsActive()) {
  const core=coreOwner.core?coreOwner.core[side]:'',variable=exactCoreVariable(variableOwner[side],core);
  return enabled?variable:[core.trim(),variable.trim()].filter(Boolean).join(',\n');
}
function ordinaryPromptPrefix(coreOwner,side,enabled=advancedPromptsActive()) {
  const core=coreOwner.core?coreOwner.core[side].trim():'';
  return !enabled&&core?core.length+2:0;
}
function setOrdinaryPromptText(variableOwner,coreOwner,side,value,enabled=advancedPromptsActive(),preserveLocked=false) {
  if(value===ordinaryPromptText(variableOwner,coreOwner,side,enabled))return;
  if(enabled){variableOwner[side]=value;return;}
  const core=coreOwner.core?coreOwner.core[side]:'',parts=coreUnits(core);
  const present=new Set(coreUnits(value).map(p=>coreKey(p.text)).filter(Boolean));
  const kept=parts.filter(p=>!p.text.trim()||present.has(coreKey(p.text)));
  const changed=kept.length!==parts.length,locked=!!coreOwner.core?.[side+'_locked'];
  if(changed&&locked&&!preserveLocked)throw new Error('核心已锁定，请开启高级提示词并解锁后再修改');
  const next=locked||!changed?core:kept.map(p=>p.raw).join('').trim().replace(/[,，]\s*$/,'');
  if(coreOwner.core)coreOwner.core[side]=next;
  variableOwner[side]=exactCoreVariable(value,next);
}
function cleanOwnerVariables(owner,enabled=advancedPromptsActive()) {
  for(const side of ['positive','negative'])owner[side]=variableWithoutCore(owner[side],ownerProtectedText(owner,side,enabled));
  return owner;
}
function composeCoreOwner(owner,enabled=advancedPromptsActive()) {
  const result=clone(owner);
  for(const side of ['positive','negative'])result[side]=composeChunkSide(owner,side,false,enabled);
  delete result.core;delete result.core_review;delete result.prompt_chunks;
  return result;
}
function composePromptCores(d,enabled=advancedPromptsActive()) {
  const result=composeCoreOwner(d,enabled);result.characters=d.characters.map(owner=>composeCoreOwner(owner,enabled));return result;
}
function archivedPromptDraft(snapshot) {
  const result=clone(snapshot);
  if(snapshot.advanced_prompts_enabled===false&&snapshot.core_layout_version!==1)
    for(const owner of [result,...result.characters])owner.core=emptyPromptCore();
  return result;
}
function coreConflictSource(owner,side,terms) {
  const label=side==='positive'?'正面':'负面',sources=[];
  if(advancedPromptsActive()&&terms.some(t=>coreAtoms(owner.core?owner.core[side]:'').includes(t)))sources.push('核心'+label);
  for(const chunk of activePromptChunks(owner,side))if(chunk.locked&&terms.some(t=>coreAtoms(chunk.text).includes(t)))sources.push('锁定块「'+chunk.name+'」'+label);
  return sources.join('、');
}
function coreOwnerConflicts(owner) {
  const source=owner;owner=chunkProtectedView(owner);
  const errors=[];
  for(const side of ['positive','negative']){
    const label=side==='positive'?'正面':'负面';
    const other=side==='positive'?'negative':'positive',same=new Set(coreAtoms(owner.core[side])),opposite=new Set(coreAtoms(owner.core[other]));
    const variable=variableWithoutCore(owner[side],owner.core[side]);
    for(const p of coreUnits(variable)){
      const atoms=coreAtoms(p.text),clashes=[...new Set(atoms.filter(t=>opposite.has(t)))],duplicates=[...new Set(atoms.filter(t=>same.has(t)))];
      if(clashes.length)errors.push(label+'「'+clashes.join('、')+'」与'+coreConflictSource(source,other,clashes)+'冲突');
      else if(duplicates.length)errors.push(label+'权重组重复包含'+coreConflictSource(source,side,duplicates)+'：「'+duplicates.join('、')+'」');
    }
    for(const p of coreUnits(owner.core[side])){
      const clashes=[...new Set(coreAtoms(p.text).filter(t=>opposite.has(t)))];
      if(clashes.length)errors.push(coreConflictSource(source,side,clashes)+'与'+coreConflictSource(source,other,clashes)+'重复：「'+clashes.join('、')+'」');
    }
  }
  return [...new Set(errors)];
}
function retainOwnerCore(incoming, before,enabled=advancedPromptsActive()) {
  const result=clone(incoming);
  if(before && before.core){
    result.core=clone(incoming.core || before.core);
    for(const side of ['positive','negative'])if(before.core[side+'_locked']){
      result.core[side]=before.core[side];result.core[side+'_locked']=true;
    }
    if(before.core_id)result.core_id=before.core_id;
  }
  if(!incoming.prompt_chunks&&before&&before.prompt_chunks)result.prompt_chunks=clone(before.prompt_chunks);
  retainOwnerChunks(result,before);
  return cleanOwnerVariables(result,enabled);
}
function replacePromptDraft(incoming,before,enabled=advancedPromptsActive()) {
  const result=retainOwnerCore(incoming,before,enabled), used=new Set();
  result.characters=incoming.characters.map(c=>{
    const match=before.characters.find(old=>c.core_id?old.core_id===c.core_id:old.name.trim()===c.name.trim());
    if(match)used.add(match);
    return retainOwnerCore(c,match,enabled);
  });
  for(const c of before.characters)if(hasPromptCore(c)&&!used.has(c))result.characters.push(clone(c));
  return ensurePromptCores(result);
}
function replacePromptCharacter(incoming,before) {
  if(before && hasLockedCore(before) && incoming.name!==before.name)throw new Error(hasLockedChunks(before)?'请先解锁当前角色提示词块，再替换为其他角色':advancedPromptsActive()?'请先解锁当前角色核心，再替换为其他角色':'开启高级提示词并解锁角色核心后再替换');
  return retainOwnerCore(incoming,before);
}
function coreWorkspace() { return workflowActive?workflowScene().basis:draft; }
function coreCharacterIndex() { return workflowActive?workflowCharacter:activeCharacter; }
function coreFieldOwner(field) {const d=ensurePromptCores(coreWorkspace());return field.startsWith('style')?d:d.characters[coreCharacterIndex()];}
function coreChanged() {if(workflowActive)workflowEdited();else persist();}
const CORE_FIELDS={styleCorePositive:'positive',styleCoreNegative:'negative',characterCorePositive:'positive',characterCoreNegative:'negative'};
const CORE_LOCK_ICON='<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';
const CORE_OPEN_ICON='<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7-2.6"/></svg>';
function renderCoreFields() {
  ensurePromptCores(coreWorkspace());
  const fields=workflowActive?['scenePositive','sceneNegative','actionPositive','actionNegative']:['positive','negative','characterPositive','characterNegative'];
  Object.keys(CORE_FIELDS).forEach((id,i)=>{
    const block=$(id).closest('.core-inline'),parent=$(fields[i]).closest('.prompt-parts');
    if(block.parentElement!==parent)parent.prepend(block);
  });
  for(const [id,side] of Object.entries(CORE_FIELDS)){
    const owner=coreFieldOwner(id), locked=!!owner&&owner.core[side+'_locked'];
    $(id).value=owner?owner.core[side]:'';$(id).readOnly=locked;$(id).disabled=!owner;
    const b=$('lock'+id);b.disabled=!owner;b.setAttribute('aria-pressed',String(locked));
    b.innerHTML=(locked?CORE_LOCK_ICON:CORE_OPEN_ICON)+'<span>'+(locked?'解锁':'锁定')+'</span>';
    b.title=locked?'已锁定，点击解锁':'未锁定，点击锁定';
    $(id).closest('.prompt').classList.toggle('core-locked',locked);
  }
  renderChunkInstances();
  refreshPromptTags();
}
async function togglePromptCore(owner,side) {
  await flush(); owner.core[side+'_locked']=!owner.core[side+'_locked'];
  coreChanged();await flush();renderCoreFields();schedulePromptTokens();
  if($('promptEditorDialog').open)showPromptEntry(promptEditorId,false);
}
function variableDraftForCopy() {
  const result=clone(workflowActive?composeWorkflowDraft():draft);
  delete result.workflow;
  for(const owner of [result,...result.characters]){for(const side of ['positive','negative'])owner[side]=composeChunkSide(owner,side,true);delete owner.core;delete owner.prompt_chunks;}
  return result;
}
function currentCoreReviewDraft() {return workflowActive?composeWorkflowDraft():draft;}
function assertPromptCoreConsistency(d) {
  const errors=[d,...d.characters].flatMap((o,i)=>coreOwnerConflicts(o).map(t=>(i?o.name:'画风')+' · '+t));
  if(errors.length)throw new Error(errors.join('\n'));
}
async function openFullPromptExport() {
  const full=composePromptCores(currentCoreReviewDraft());delete full.workflow;
  $('coreExportContent').innerHTML=[{name:'画面',...full},...full.characters].map((o,i)=>'<section><h3>'+escapeHTML(i?o.name:'画面')+'</h3>'+['positive','negative'].map(side=>'<label class="export-prompt"><span>'+(side==='positive'?'正面':'负面')+'<button type="button" class="quiet" data-export-copy="'+i+':'+side+'">复制</button></span><textarea readonly spellcheck="false">'+escapeHTML(o[side])+'</textarea></label>').join('')+'</section>').join('');
  $('coreExportAll').onclick=()=>copyText(formatForAI(full));
  $('coreExportContent').onclick=e=>{const b=e.target.closest('[data-export-copy]');if(b)copyText(b.closest('label').querySelector('textarea').value);};
  $('coreExportDialog').showModal();
}
function copyVariablePromptField(id) {
  const entry=promptEntries().find(p=>p.field===id);
  if(!entry||entry.isCore){copyText($(id).value);return;}
  copyText(chunkFieldCopy(entry));
}
function bindPromptCores() {
  for(const [id,side] of Object.entries(CORE_FIELDS)){
    $(id).addEventListener('input',()=>{const owner=coreFieldOwner(id);if(owner.core[side+'_locked']){renderCoreFields();return;}owner.core[side]=$(id).value;coreChanged();});
    $('lock'+id).onclick=e=>{e.preventDefault();return togglePromptCore(coreFieldOwner(id),side);};
  }
  $('coreExportBtn').onclick=openFullPromptExport;
  document.addEventListener('paste',e=>{
    const entry=e.target.id==='promptEditorText'?promptEntry():promptEntries().find(p=>p.field===e.target.id);
    if(!entry||entry.isCore||entry.isChunk||entry.readOnly||!advancedPromptsActive())return;
    const text=e.clipboardData.getData('text/plain'), d=coreWorkspace();
    const match=entry.id.match(/^(?:char|basisChar|action)(\d+):/),owner=match?d.characters[Number(match[1])]:d;
    if(!hasPromptCore(owner))return;
    e.preventDefault();const area=e.target, cleaned=variableWithoutCore(text,ownerProtectedText(owner,entry.side));
    area.setRangeText(cleaned,area.selectionStart,area.selectionEnd,'end');area.dispatchEvent(new Event('input',{bubbles:true}));
  },true);
  renderCoreFields();
}

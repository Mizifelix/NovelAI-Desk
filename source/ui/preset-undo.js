'use strict';
const presetUndoRecords=new Map();
const presetToggleBusy=new Set();
const presetPromptKeys=['positive','negative','core','prompt_chunks'];
const presetEqual=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function presetOwnerPayload(owner,character=false) {
  const keys=character?[...presetPromptKeys,'name','core_id','centers']:presetPromptKeys;
  return Object.fromEntries(keys.filter(key=>Object.hasOwn(owner,key)).map(key=>[key,clone(owner[key])]));
}
function presetPromptPayload(owner) {
  return {...presetOwnerPayload(owner),characters:owner.characters.map(c=>presetOwnerPayload(c,true))};
}
function presetWorkspaceKey() {return editorAIWorkspace()+'|'+(draft.prompt_version||'ai');}
function presetRecordKey(presetKind) {
  const owner=workflowActive?workflowScene().basis:draft,index=workflowActive?workflowCharacter:activeCharacter;
  return presetWorkspaceKey()+'|'+presetKind+(presetKind==='character'?'|'+(owner.characters[index]?.core_id||'empty'):'');
}
let presetIndexSource;
const presetIndex=new Map();
function presetById(id){
  if(presetIndexSource!==presets){
    presetIndexSource=presets;presetIndex.clear();
    for(const preset of presets)presetIndex.set(preset.id,preset);
  }
  return presetIndex.get(id);
}
function presetMatchingCharacter(character,characters,used=new Set()) {
  return characters.find(c=>!used.has(c)&&character.core_id&&c.core_id===character.core_id)
    ||characters.find(c=>!used.has(c)&&c.name.trim()===character.name.trim());
}
function presetAppliedPayload(preset,before,index) {
  const next=clone(before);
  if(!advancedPromptsActive()&&!preset.payload.core)next.core=emptyPromptCore();
  if(preset.kind==='base') {
    Object.assign(next,retainOwnerCore({...next,...presetOwnerPayload(preset.payload)},before));
  } else if(preset.kind==='character') {
    const incoming={...presetOwnerPayload(preset.payload,true),name:preset.name};
    if(!next.characters.length)next.characters.push(replacePromptCharacter(incoming,null));
    else next.characters[index]=replacePromptCharacter(incoming,before.characters[index]);
  } else {
    Object.assign(next,retainOwnerCore({...next,...presetOwnerPayload(preset.payload)},before));
    const used=new Set();
    next.characters=preset.payload.characters.map(c=>{
      const old=presetMatchingCharacter(c,before.characters,used);if(old)used.add(old);
      return retainOwnerCore(presetOwnerPayload(c,true),old);
    });
    for(const old of before.characters)if(hasLockedCore(old)&&!used.has(old))next.characters.push(clone(old));
  }
  return presetPromptPayload(ensurePromptCores(next));
}
function presetScopeSnapshot() {
  return workflowActive?{basis:presetPromptPayload(workflowScene().basis),actions:clone(workflowScene().actions)}:presetPromptPayload(draft);
}
function presetChanges(before,after,path=[]) {
  if(presetEqual(before,after))return [];
  if(before&&after&&!Array.isArray(before)&&!Array.isArray(after)&&typeof before==='object'&&typeof after==='object')
    return [...new Set([...Object.keys(before),...Object.keys(after)])].flatMap(key=>presetChanges(before[key],after[key],[...path,key]));
  return [{path,before:before===undefined?null:clone(before),after:after===undefined?null:clone(after),hadBefore:before!==undefined,hadAfter:after!==undefined}];
}
function presetPathValue(value,path) {for(const key of path){if(value===undefined)return undefined;value=value[key];}return value;}
function presetRestoreChanges(current,changes) {
  const result=clone(current);
  for(const change of changes){let owner=result;for(const key of change.path.slice(0,-1))owner=owner[key];const key=change.path.at(-1);if(change.hadBefore)owner[key]=clone(change.before);else delete owner[key];}
  return result;
}
function presetUndoOwners(scope) {const root=scope.basis||scope;return [root,...root.characters];}
function assertPresetUndoLocks(current,restored,after) {
  const currentOwners=presetUndoOwners(current),nextOwners=presetUndoOwners(restored),afterOwners=presetUndoOwners(after);
  for(const [index,owner] of currentOwners.entries()) {
    const next=index===0?nextOwners[0]:presetMatchingCharacter(owner,nextOwners.slice(1));
    const applied=index===0?afterOwners[0]:presetMatchingCharacter(owner,afterOwners.slice(1));
    for(const side of ['positive','negative']) {
      if(advancedPromptsActive()&&owner.core[side+'_locked']&&(!next||next.core[side]!==owner.core[side]||!next.core[side+'_locked'])
        &&(!applied||!applied.core[side+'_locked']||applied.core[side]!==owner.core[side]))
        throw new Error('提示词核心在写入后已锁定，请先解锁再撤回预设');
      for(const chunk of owner.prompt_chunks[side])if(chunk.locked) {
        const nextChunk=next?.prompt_chunks[side].find(c=>c.id===chunk.id),appliedChunk=applied?.prompt_chunks[side].find(c=>c.id===chunk.id);
        if(!presetEqual(chunk,nextChunk)&&!presetEqual(chunk,appliedChunk))throw new Error('提示词块在写入后已锁定，请先解锁再撤回预设');
      }
    }
  }
}
function rememberPresetApply(key,preset,before,after,selection) {
  const record={presetId:preset.id,kind:preset.kind,name:preset.name,before,after,changes:presetChanges(before,after),selection,committed:false};
  if(preset.kind==='character'){
    const previous=selection.characterCreated?null:(before.basis||before).characters[selection.activeCharacter],character=(after.basis||after).characters[selection.activeCharacter];
    record.characterId=character.core_id;record.characterBefore=previous?clone(previous):null;record.characterAfter=clone(character);
    record.characterChanges=previous?presetChanges(previous,character):[];
  }
  presetUndoRecords.set(key,record);renderPresetUndo();return record;
}
async function applyOrdinaryPresetTransaction(preset,insertion=null) {
  const key=presetWorkspaceKey(),before=presetScopeSnapshot(),index=insertion??activeCharacter,working=clone(before);
  if(insertion!==null)working.characters.splice(index,0,newPromptCharacter(preset.name));
  const next=presetAppliedPayload(preset,working,index),selection={activeCharacter:index,sourceIds:clone(sourceIds),promptVersion:draft.prompt_version||'ai',characterCreated:insertion!==null||!before.characters.length};
  await checkpoint('套用预设前');
  if(presetWorkspaceKey()!==key||!presetEqual(presetScopeSnapshot(),before))throw new Error('图片或提示词已变化，未写入预设，请重新选择');
  Object.assign(draft,next);
  activeCharacter=preset.kind==='full'?0:Math.min(index,Math.max(0,draft.characters.length-1));
  sourceIds[preset.kind]=preset.id;
  if(draftImageId&&presetChanges(before,presetScopeSnapshot()).length)draft.prompt_version='ai';
  const record=rememberPresetApply(presetRecordKey(preset.kind),preset,before,presetScopeSnapshot(),selection);
  renderDraft();renderPresets();persist();
  if(await flush()===false)throw new Error('预设替换尚未保存，可再次点击恢复');
  record.committed=true;renderPresetUndo();return true;
}
async function applyWorkflowPresetTransaction(preset,insertion=null) {
  const scene=workflowScene();
  if(scene.locked){toast('先解锁基础再套用预设');return;}
  const key=presetWorkspaceKey(),before=presetScopeSnapshot(),index=insertion??workflowCharacter,working=clone(before.basis);
  if(insertion!==null)working.characters.splice(index,0,newPromptCharacter(preset.name));
  const basis=presetAppliedPayload(preset,working,index),used=new Set();
  const actions=basis.characters.map(c=>{
    const old=before.basis.characters.find(old=>old.core_id===c.core_id&&!used.has(old));if(old)used.add(old);
    return old?clone(before.actions[before.basis.characters.indexOf(old)]):{positive:'',negative:''};
  });
  const selection={activeCharacter:index,sourceIds:clone(sourceIds),promptVersion:draft.prompt_version||'ai',characterCreated:insertion!==null||!before.basis.characters.length};
  await checkpoint('套用分镜预设前');
  if(presetWorkspaceKey()!==key||workflowScene().locked||!presetEqual(presetScopeSnapshot(),before))throw new Error('分镜或提示词已变化，未写入预设，请重新选择');
  Object.assign(workflowScene().basis,basis);workflowScene().actions=actions;
  workflowCharacter=Math.min(index,Math.max(0,basis.characters.length-1));sourceIds[preset.kind]=preset.id;
  const record=rememberPresetApply(presetRecordKey(preset.kind),preset,before,presetScopeSnapshot(),selection);
  workflowEdited();renderWorkflowBasisSummary();renderWorkflowPromptFields();renderBasisDialog();renderPresets();
  if(await flush()===false)throw new Error('分镜预设替换尚未保存，可再次点击恢复');
  record.committed=true;renderPresetUndo();return true;
}
function confirmPresetUndo() {
  const dialog=$('presetUndoDialog');dialog.returnValue='cancel';dialog.showModal();
  return new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.returnValue==='restore'),{once:true}));
}
function presetUnlockForRestore(current,restored) {
  const unlocked=clone(current),owners=presetUndoOwners(unlocked),nextOwners=presetUndoOwners(restored);
  for(const [index,owner] of owners.entries()){
    const next=index===0?nextOwners[0]:presetMatchingCharacter(owner,nextOwners.slice(1));
    for(const side of ['positive','negative']){
      if(advancedPromptsActive()&&owner.core[side+'_locked']&&(!next||next.core[side]!==owner.core[side]))owner.core[side+'_locked']=false;
      for(const chunk of owner.prompt_chunks[side])if(chunk.locked){
        const nextChunk=next?.prompt_chunks[side].find(c=>c.id===chunk.id);
        if(!nextChunk||['source_id','name','text','enabled'].some(key=>chunk[key]!==nextChunk[key]))chunk.locked=false;
      }
    }
  }
  return unlocked;
}
function writePresetScope(scope) {
  if(workflowActive){Object.assign(workflowScene().basis,scope.basis);workflowScene().actions=scope.actions;workflowEdited();}
  else{Object.assign(draft,scope);persist();}
}
function presetUndoState(current,record) {
  if(record.kind!=='character')return {
    restored:presetRestoreChanges(current,record.changes),
    conflict:record.changes.some(change=>!presetEqual(presetPathValue(current,change.path),change.hadAfter?change.after:undefined)),
    index:record.kind==='full'?record.selection.activeCharacter:workflowActive?workflowCharacter:activeCharacter
  };
  const owner=current.basis||current,index=owner.characters.findIndex(c=>c.core_id===record.characterId);
  if(index<0)throw new Error('预设对应的角色已移除，未修改其他角色');
  const character=owner.characters[index],restored=clone(current),next=restored.basis||restored;
  const conflict=record.characterBefore?
    record.characterChanges.some(change=>!presetEqual(presetPathValue(character,change.path),change.hadAfter?change.after:undefined)):
    !presetEqual(character,record.characterAfter)||(!!current.actions&&!presetEqual(current.actions[index],record.after.actions[record.selection.activeCharacter]));
  if(record.characterBefore)next.characters[index]=presetRestoreChanges(character,record.characterChanges);
  else{next.characters.splice(index,1);if(restored.actions)restored.actions.splice(index,1);}
  return {restored,conflict,index};
}
async function undoPresetApply(recordKey=presetRecordKey(kind)) {
  const workspace=presetWorkspaceKey(),key=recordKey,record=presetUndoRecords.get(key);
  if(!record)return false;
  if(await flush()===false)throw new Error('当前图片未保存，未撤回预设');
  if(presetWorkspaceKey()!==workspace||presetUndoRecords.get(key)!==record)throw new Error('工作区或预设记录已变化，请重新撤回');
  const current=presetScopeSnapshot(),undo=presetUndoState(current,record);
  if(undo.conflict&&!await confirmPresetUndo())return false;
  if(presetWorkspaceKey()!==workspace||!presetEqual(presetScopeSnapshot(),current))throw new Error('图片或提示词已变化，请重新撤回');
  if(workflowActive&&workflowScene().locked)throw new Error('先解锁本镜基础，再撤回预设');
  const restored=undo.restored;assertPresetUndoLocks(current,restored,record.after);
  const unlocked=presetUnlockForRestore(current,restored);
  if(!presetEqual(current,unlocked)){
    writePresetScope(unlocked);
    if(await flush()===false)throw new Error('预设锁定状态未保存，尚未撤回');
    if(presetWorkspaceKey()!==workspace||!presetEqual(presetScopeSnapshot(),unlocked))throw new Error('工作区或提示词已变化，仅解锁了本次预设，尚未撤回');
  }
  writePresetScope(restored);
  if(workflowActive){
    workflowCharacter=Math.min(undo.index,Math.max(0,restored.basis.characters.length-1));
    renderWorkflowBasisSummary();renderWorkflowPromptFields();renderBasisDialog();
  }else{activeCharacter=Math.min(undo.index,Math.max(0,draft.characters.length-1));renderDraft();}
  if(await flush()===false)throw new Error('撤回内容尚未保存，请重试');
  if(presetWorkspaceKey()===workspace){
    if(Object.hasOwn(record.selection.sourceIds,record.kind))sourceIds[record.kind]=record.selection.sourceIds[record.kind];else delete sourceIds[record.kind];
    if(!workflowActive&&record.selection.promptVersion==='original'&&presetEqual(presetScopeSnapshot(),record.before))await switchImagePromptVersion('original');
  }
  presetUndoRecords.delete(key);renderPresets();renderPresetUndo();return true;
}

async function togglePreset(preset) {
  const workspace=editorAIWorkspace();
  if(presetToggleBusy.has(workspace))return;
  presetToggleBusy.add(workspace);renderPresetUndo();
  try{
    const recordKey=presetRecordKey(preset.kind),record=presetUndoRecords.get(recordKey),index=workflowActive?workflowCharacter:activeCharacter;
    let insertion=null;
    if(record){
      if(!await undoPresetApply(recordKey))return;
      if(editorAIWorkspace()!==workspace)throw new Error('工作区已切换，未替换其他图片的预设');
      if(record.presetId===preset.id)return;
      if(preset.kind==='character'){
        if(!record.characterBefore)insertion=Math.min(index,(workflowActive?workflowScene().basis:draft).characters.length);
        if(workflowActive)workflowCharacter=Math.min(index,Math.max(0,workflowScene().basis.characters.length-1));
        else activeCharacter=Math.min(index,Math.max(0,draft.characters.length-1));
      }
    }
    if(workflowActive)return await applyWorkflowPresetTransaction(preset,insertion);
    return await applyOrdinaryPresetTransaction(preset,insertion);
  }finally{presetToggleBusy.delete(workspace);renderPresetUndo();}
}
function renderPresetUndo() {
  const busy=presetToggleBusy.has(editorAIWorkspace());
  for(const button of document.querySelectorAll('#presetList [data-preset]')){
    const id=button.dataset.preset,record=presetUndoRecords.get(presetRecordKey(presetById(id).kind));
    const matches=record?.presetId===id,active=matches&&record.committed,pending=matches&&!record.committed;
    button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));button.disabled=busy;
    button.title=active?'再次点击恢复替换前内容':pending?'替换尚未保存，点击恢复':'点击替换，再次点击恢复';
  }
}
function bindPresetUndo() {
  const dialog=document.createElement('dialog');dialog.id='presetUndoDialog';
  dialog.innerHTML='<form method="dialog" class="modal-content"><h2>恢复替换前内容</h2><p>替换后的部分提示词又有修改。继续切回会恢复这些字段；其他内容和生图参数会保留。</p><div class="modal-actions"><button value="cancel" class="quiet">保留新修改</button><button value="restore" class="primary">切回原内容</button></div></form>';
  document.body.append(dialog);renderPresetUndo();
}

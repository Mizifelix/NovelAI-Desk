'use strict';
let imagePromptVersionBusy=false;
function syncImagePromptVersionUI(){
  const available=!workflowActive&&draftImageId!==null;
  $('imagePromptVersions').hidden=!available;
  const mode=draft?.prompt_version||'ai';
  for(const [id,version] of [['imagePromptOriginal','original'],['imagePromptAI','ai']]){
    $(id).disabled=!available||imagePromptVersionBusy;
    $(id).classList.toggle('active',mode===version);
    $(id).setAttribute('aria-pressed',String(mode===version));
  }
  syncPromptCompareUI();
}
function bindImagePromptVersions(){
  $('imagePromptOriginal').onclick=()=>switchImagePromptVersion('original');
  $('imagePromptAI').onclick=()=>switchImagePromptVersion('ai');
}
function savedImagePromptVersion(snapshot,imageId,result){
  if(result.prompt_changed){
    const targets=[...aiRequests.values()].filter(request=>request.running&&!request.dispatched&&!request.parentId).map(request=>request.target);
    if(aiPasteTarget&&!aiPasteRequest)targets.push(aiPasteTarget);
    for(const target of targets){
      if(target?.kind==='image'&&target.image_id===imageId&&target.draft.prompt_revision===snapshot.prompt_revision&&chatTargetContent(target.draft)===chatTargetContent(snapshot)){
        target.draft.prompt_revision=result.prompt_revision;target.draft.prompt_version=result.prompt_version;
      }
    }
  }
  if(draftImageId===imageId){
    const current=workflowActive?normalDraft:draft;
    if(result.prompt_refreshed&&chatTargetContent(current)!==chatTargetContent(snapshot))return;
    if(result.prompt_refreshed)for(const key of ['positive','negative','core','prompt_chunks','characters'])current[key]=clone(result.prompt_current[key]);
    current.prompt_version=result.prompt_version;current.prompt_revision=result.prompt_revision;current.prompt_digest=result.prompt_digest;
    if(result.prompt_refreshed&&!workflowActive){renderDraft();renderPresets();}
    else syncImagePromptVersionUI();
  }
}
async function switchImagePromptVersion(version){
  if(imagePromptVersionBusy||workflowActive||draftImageId===null)return;
  const imageId=draftImageId,revision=draftDirtyRevision;
  const current=()=>draftImageId===imageId&&!workflowActive&&revision===draftDirtyRevision;
  imagePromptVersionBusy=true;syncImagePromptVersionUI();renderChatState(chatState);
  try{
    if(await flushDirtyDraft()===false)throw Error('画稿未保存，未切换提示词');
    const change=async()=>{
      if(!current())return;
      const next=await api.switch_image_prompt_version(imageId,version);
      if(current()){draft=ensurePromptCores(next);activeCharacter=0;sourceIds={};renderDraft();renderPresets();}
    };
    await queueDocumentWrite(change);
  }finally{imagePromptVersionBusy=false;syncImagePromptVersionUI();renderChatState(chatState);}
}
async function applyImagePromptVersion(target,plan){
  const source=localChatTarget(target)?.draft,revision=draftDirtyRevision;
  if(source&&!workflowActive&&draftDirty){
    if(!chatTargetMatches(target,{draft:source}))return false;
    // We already own the document queue; enqueueing flush() here would wait on ourselves.
    clearTimeout(saveTimer);
    let saved=false;
    try{saved=await saveBoundDraft(clone(source),target.image_id);}
    finally{
      if(revision===draftDirtyRevision&&draft===source){
        draftDirty=!saved;
        $('saveStatus').textContent=saved?'● 已保存到本地':'保存失败';
      }
    }
    if(!saved||revision!==draftDirtyRevision||localChatTarget(target)?.draft!==source)return false;
  }
  const result=await api.ai_apply_target(target,plan,true);
  if(!result||!source)return !!result;
  // Legacy bridges return a boolean, newer ones return the exact committed branch.
  const current=ensurePromptCores(result===true?await api.image_prompt_version_state(target.image_id):result);
  if(localChatTarget(target)?.draft!==source)return true;
  if(!workflowActive&&revision!==draftDirtyRevision){
    // An edit arrived while the transaction committed. Carry its new revision into the
    // queued save without overwriting the user's newer parameters or prompt text.
    for(const key of ['prompt_revision','prompt_version','prompt_digest'])source[key]=current[key];
    syncImagePromptVersionUI();
    if(!chatTargetMatches(target,{draft:source}))return false;
    for(const key of ['positive','negative','core','prompt_chunks','characters'])source[key]=current[key];
  }else if(workflowActive)normalDraft=current;
  else draft=current;
  if(!workflowActive){sourceIds={};renderDraft();renderPresets();}
  return true;
}

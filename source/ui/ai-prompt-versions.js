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
  const imageId=draftImageId;imagePromptVersionBusy=true;syncImagePromptVersionUI();renderChatState(chatState);
  try{
    await flush();
    const change=async()=>{
      const next=await api.switch_image_prompt_version(imageId,version);
      if(draftImageId===imageId&&!workflowActive){draft=ensurePromptCores(next);activeCharacter=0;sourceIds={};renderDraft();renderPresets();}
    };
    saveChain=saveChain.then(change,change);await saveChain;
  }finally{imagePromptVersionBusy=false;syncImagePromptVersionUI();renderChatState(chatState);}
}
async function applyImagePromptVersion(target,plan){
  const local=localChatTarget(target);
  if(local)await saveBoundDraft(clone(local.draft),target.image_id);
  const applied=await api.ai_apply_target(target,plan);
  if(applied&&localChatTarget(target)){
    const current=ensurePromptCores(await api.image_prompt_version_state(target.image_id));
    if(!localChatTarget(target))return applied;
    if(workflowActive)normalDraft=current;
    else{draft=current;sourceIds={};renderDraft();renderPresets();}
  }
  return applied;
}

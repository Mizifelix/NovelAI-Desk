'use strict';
let aiWorkspaceId='draft',aiWorkspaceRevision=0,aiWorkspaceReady=false,aiWorkspaceDefaults=null,aiWorkspaceRestoredId='',aiExpectedWorkspace='';
const aiWorkspaceStates=new Map(),aiWorkspaceSaves=new Map(),aiWorkspaceViews=new Map();
const aiWorkspaceChatCatalogs=new Map();
let aiWorkspaceRestoring=Promise.resolve();
function currentAIWorkspace(){return aiWorkspaceId;}
function isAIWorkspaceCurrent(id,revision){return id===aiWorkspaceId&&revision===aiWorkspaceRevision;}
async function initializeAIWorkspace(id){
  aiExpectedWorkspace=aiWorkspaceId=id;++aiWorkspaceRevision;
  if(!chatConversationWorkspace)beginChatRestore(id);
  aiWorkspaceStates.set(id,await api.ai_workspace_state(id));
}
function saveAIWorkspaceSelection(id,pid,entry){
  // Only publish acknowledged snapshots. A failed model change never becomes
  // the basis of the next queued write or a fast switch back to this image.
  const save=async()=>{
    const state=aiWorkspaceStates.get(id),snapshot=clone(state);
    snapshot.active=pid;snapshot.profiles[pid]={...snapshot.profiles[pid],...entry};
    const result=await api.save_ai_workspace(id,snapshot);
    if(aiWorkspaceStates.get(id)===state)aiWorkspaceStates.set(id,snapshot);
    return result;
  };
  const pending=(aiWorkspaceSaves.get(id)||Promise.resolve()).then(save,save).finally(()=>{
    if(aiWorkspaceSaves.get(id)===pending)aiWorkspaceSaves.delete(id);
  });
  aiWorkspaceSaves.set(id,pending);return pending;
}
function rememberAIWorkspaceSelection(){
  const id=currentAIWorkspace(),pid=currentAI(),model=currentAIModel(),previous=aiWorkspaceStates.get(id).profiles[pid];
  const profile_id=pid==='chatgpt'?chatState.active:null;
  const options=aiOptions&&aiOptions.pid===pid&&aiOptions.model===model?clone(aiOptions.selected):previous?.model===model&&previous.profile_id===profile_id?clone(previous.options):{};
  return saveAIWorkspaceSelection(id,pid,{model,options,profile_id});
}
function aiWorkspaceProfile(pid){
  return aiWorkspaceStates.get(currentAIWorkspace()).profiles[pid]||aiWorkspaceDefaults?.profiles[pid];
}
function stashAIWorkspaceView(){
  aiWorkspaceViews.set(currentAIWorkspace(),{
    text:$('aiPasteInput').value,model:$('aiPasteModel').textContent,status:$('aiPasteStatus').textContent,
    request:aiPasteRequest,viewId:aiPasteViewId,result:aiPasteResult,target:aiPasteTarget,
    settings:clone(aiFilterSettings),removed:aiFilterRemoved,mode:aiFilterMode,undone:aiFilterUndone,useCurrentImage:$('chatUseCurrentImage').checked
  });
}
function restoreAIWorkspaceView(){
  ++aiPasteRevision;$('aiPasteDialog').close();
  const view=aiWorkspaceViews.get(currentAIWorkspace());
  aiPasteRequest=view?.request||null;aiPasteViewId=view?.viewId||'';aiPasteResult=view?.result||null;aiPasteTarget=view?.target||null;
  aiFilterSettings=clone(view?view.settings:aiWorkspaceDefaults.filterSettings);
  $('chatUseCurrentImage').checked=view?view.useCurrentImage:aiWorkspaceDefaults.useCurrentImage;
  aiFilterRemoved=view?.removed||[];aiFilterMode=view?.mode||null;aiFilterUndone=view?.undone||false;
  $('aiPasteInput').value=view?.text||'';$('aiPasteModel').textContent=view?.model||'';$('aiPasteStatus').textContent=view?.status||'';
  if(aiPasteRequest?.paste.result)showAIPasteRequest(aiPasteRequest);else renderAIPaste();
}
function restoreAIWorkspace(){
  aiWorkspaceRestoring=applyAIWorkspace();
  return aiWorkspaceRestoring;
}
async function applyAIWorkspace(){
  if(!aiWorkspaceDefaults){
    const profiles=Object.fromEntries(aiState.profiles.map(p=>[p.id,{model:p.model,options:{},profile_id:null}]));
    profiles.chatgpt={model:chatState.model,options:{},profile_id:chatState.active};
    aiWorkspaceDefaults={profiles,filterSettings:clone(aiFilterSettings),useCurrentImage:$('chatUseCurrentImage').checked};
  }
  if(!aiWorkspaceReady){
    aiWorkspaceReady=true;
    if(aiExpectedWorkspace&&aiExpectedWorkspace!==currentAIWorkspace())return switchAIWorkspace(aiExpectedWorkspace);
  }
  const id=currentAIWorkspace(),revision=aiWorkspaceRevision,state=aiWorkspaceStates.get(id);
  aiSelecting=true;aiModelSaving=false;aiModelsLoading=false;aiModelsError=false;
  ++aiModelsRequest;++aiOptionsRequest;aiOptions=null;aiOptionsLoading=false;aiOptionsSaving=false;
  aiState.active=state.active==='chatgpt'||aiState.profiles.some(p=>p.id===state.active)?state.active:'chatgpt';
  if(chatConversationWorkspace!==id||chatConversationProvider!==currentAI())beginChatRestore(id,currentAI());
  for(const profile of aiState.profiles)profile.model=(state.profiles[profile.id]||aiWorkspaceDefaults.profiles[profile.id]||profile).model;
  aiModelCatalog=aiModelCatalogs.get(currentAI())||[];
  $('apiModel').value=currentAI()==='chatgpt'?'':currentAIProfile().model;
  $('apiCustomModel').open=false;renderAPIModelPicker();renderAIOptionChoices();renderChatState(chatState);
  try{
    const profile=aiWorkspaceProfile('chatgpt'),chat=await (api.chatgpt_status?api.chatgpt_status(profile.profile_id):api.chatgpt_state(profile.profile_id));
    if(!isAIWorkspaceCurrent(id,revision))return;
    chatState=chat;if(profile.model)chatState.model=profile.model;
    setChatModelCatalog(chatState.sharing?aiWorkspaceChatCatalogs.get(chatState.active)||[]:[]);
    renderChatState(chatState);restoreAIWorkspaceView();
    await refreshChatConversations();
    if(!isAIWorkspaceCurrent(id,revision))return;
    if(currentAI()!=='chatgpt'&&aiModelCatalogs.has(currentAI())){
      aiModelCatalog=aiModelCatalogs.get(currentAI());renderAPIModelPicker();await loadAIModelOptions();
    }else await loadSelectedAIModels();
    if(!isAIWorkspaceCurrent(id,revision))return;
    await rememberAIWorkspaceSelection();
    if(!isAIWorkspaceCurrent(id,revision))return;
    aiWorkspaceRestoredId=id;
    if(!aiModelsError&&(!currentAIModel()||aiOptionsReady()))chatStatus('');
    await loadAIActivity();
    if(isAIWorkspaceCurrent(id,revision))await stageDefaultAIInstruction(id,revision);
    if(isAIWorkspaceCurrent(id,revision))syncAIQuickWorkspacePreset();
  }finally{
    if(isAIWorkspaceCurrent(id,revision)){aiSelecting=false;renderChatState(chatState);}
  }
}
function switchAIWorkspace(id){
  aiExpectedWorkspace=id;
  if(!aiWorkspaceReady){
    if(!chatConversationWorkspace)beginChatRestore(id);
    return Promise.resolve();
  }
  if(id!==currentAIWorkspace()||(!aiSelecting&&aiWorkspaceRestoredId!==id))aiWorkspaceRestoring=restoreNextAIWorkspace(id);
  const pending=aiWorkspaceRestoring,revision=aiWorkspaceRevision;
  if(!switchingImage)return pending;
  // Navigation (including leaving a workflow) only waits for the local document.
  void pending.catch(error=>{
    if(isAIWorkspaceCurrent(id,revision))toast('AI 工作区切换失败：'+error.message,true);
  });
  return Promise.resolve();
}
async function restoreNextAIWorkspace(id){
  let saved=Promise.resolve();
  if(aiWorkspaceRestoredId===currentAIWorkspace()){
    stashAIWorkspaceView();
    if(!aiSelecting&&!aiModelSaving&&!aiOptionsSaving&&!aiOptionsLoading&&!chatLoginBusy)saved=rememberAIWorkspaceSelection();
  }
  beginChatRestore(id);
  aiWorkspaceId=id;const revision=++aiWorkspaceRevision;
  aiWorkspaceRestoredId='';
  aiSelecting=true;chatBusy=false;chatLoginBusy=false;chatRenameTarget=null;++aiModelsRequest;++aiOptionsRequest;++aiPasteRevision;
  $('chatCancelLogin').hidden=true;$('chatDeleteDialog').close();
  aiOptions=null;renderAIOptionChoices();$('aiPasteDialog').close();renderChatState(chatState);
  void saved.catch(error=>toast('AI 工作区选择保存失败：'+error.message,true));
  try{
    await aiQuickPresetChange;
    if(!isAIWorkspaceCurrent(id,revision))return;
    if(!aiWorkspaceStates.has(id)){
      const state=await api.ai_workspace_state(id);
      if(!isAIWorkspaceCurrent(id,revision))return;
      aiWorkspaceStates.set(id,state);
    }
    await restoreAIWorkspace();
  }finally{
    if(isAIWorkspaceCurrent(id,revision)&&aiSelecting){aiSelecting=false;renderChatState(chatState);}
  }
}

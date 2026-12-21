'use strict';
let aiWorkspaceId='draft',aiWorkspaceRevision=0,aiWorkspaceReady=false,aiWorkspaceDefaults=null,aiWorkspaceRestoredId='',aiExpectedWorkspace='';
const aiWorkspaceStates=new Map(),aiWorkspaceSaves=new Map(),aiWorkspaceViews=new Map();
const aiWorkspaceChatCatalogs=new Map();
const savedAIWorkspaceStates=new WeakSet();
let aiWorkspaceRestoring=Promise.resolve(),aiChoiceSaving=Promise.resolve();
let aiModelChange=null,aiAssistantChoice=null,aiChoiceRevision=0;
function followsAssistantModel(id){return id==='draft'||id.startsWith('image:');}
function trackAIModelChange(operation){
  const pending=operation.finally(()=>{if(aiModelChange===pending)aiModelChange=null;});
  aiModelChange=pending;
  return pending;
}
function confirmAssistantModel(id,state,remember=true){
  if(!followsAssistantModel(id))return;
  const pid=state.active,entry=state.profiles[pid];
  if(!entry?.model)return;
  aiAssistantChoice={pid,entry:clone(entry)};
  if(remember)rememberRecentAIModel(pid,entry);
}
function currentAIWorkspace(){return aiWorkspaceId;}
function isAIWorkspaceCurrent(id,revision){return id===aiWorkspaceId&&revision===aiWorkspaceRevision;}
function offerAIWorkspaceRetry(error,retry){
  aiWorkspaceRestoredId='';
  const button=$('aiWorkspaceRetry');
  button.hidden=false;
  button.onclick=()=>{button.hidden=true;return retry();};
  chatStatus('AI 设置暂未载入，画稿可继续编辑。请重试：'+(error.message||String(error)),true);
}
async function initializeAIWorkspace(id){
  aiExpectedWorkspace=aiWorkspaceId=id;
  const revision=++aiWorkspaceRevision;
  if(!chatConversationWorkspace)beginChatRestore(id);
  let state;
  try{
    state=await api.ai_workspace_state(id,followsAssistantModel(id));
  }catch(error){
    if(!isAIWorkspaceCurrent(id,revision))return false;
    if(aiExpectedWorkspace===id)throw error;
  }
  if(!isAIWorkspaceCurrent(id,revision))return false;
  if(aiExpectedWorkspace!==id)return initializeAIWorkspace(aiExpectedWorkspace);
  aiWorkspaceStates.set(id,state);
  confirmAssistantModel(id,state,false);
  return true;
}
function saveAIWorkspaceSelection(id,pid,entry,remember){
  // Only publish acknowledged snapshots. A failed model change never becomes
  // the basis of the next queued write or a fast switch back to this image.
  const choice=remember?++aiChoiceRevision:0;
  const save=async()=>{
    const state=aiWorkspaceStates.get(id),snapshot=clone(state);
    snapshot.active=pid;snapshot.profiles[pid]={...snapshot.profiles[pid],...entry};
    if(!remember&&savedAIWorkspaceStates.has(state)&&JSON.stringify(snapshot)===JSON.stringify(state))return state;
    const result=await api.save_ai_workspace(id,snapshot,remember);
    savedAIWorkspaceStates.add(result);
    if(aiWorkspaceStates.get(id)===state)aiWorkspaceStates.set(id,result);
    if(remember&&choice===aiChoiceRevision)confirmAssistantModel(id,result);
    else if(!remember&&followsAssistantModel(id)&&result.profiles[pid]?.model&&!aiRecentModels.length)rememberRecentAIModel(pid,result.profiles[pid]);
    return result;
  };
  const pending=(aiWorkspaceSaves.get(id)||Promise.resolve()).then(save,save).finally(()=>{
    if(aiWorkspaceSaves.get(id)===pending)aiWorkspaceSaves.delete(id);
  });
  aiWorkspaceSaves.set(id,pending);
  // Only explicit configuration changes gate a switch. A draft submission
  // remembers the already-selected model in the background.
  if(remember&&(aiModelChange||aiOptionsSaving||aiModelSaving||chatLoginBusy))
    aiChoiceSaving=Promise.allSettled([pending]);
  return pending;
}
async function rememberAIWorkspaceSelection(remember=true){
  if(aiOptions?.invalid)return;
  const id=currentAIWorkspace(),pid=currentAI(),model=currentAIModel(),previous=aiWorkspaceStates.get(id).profiles[pid];
  const profile_id=pid==='chatgpt'?chatState.active:null;
  const options=aiOptions&&aiOptions.pid===pid&&aiOptions.model===model?clone(aiOptions.selected):previous?.model===model&&previous.profile_id===profile_id?clone(previous.options):{};
  return saveAIWorkspaceSelection(id,pid,{model,options,profile_id},remember&&followsAssistantModel(id));
}
function aiWorkspaceProfile(pid){
  return aiWorkspaceStates.get(currentAIWorkspace()).profiles[pid]||aiWorkspaceDefaults?.profiles[pid];
}
function stashAIWorkspaceView(){
  aiWorkspaceViews.set(currentAIWorkspace(),{
    text:$('aiPasteInput').value,model:DeskI18n.original($('aiPasteModel')),status:DeskI18n.original($('aiPasteStatus')),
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
  syncConciseUseCurrentImage();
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
    for(const {id,model} of Object.values(localAIProfiles))profiles[id]={model,options:{},profile_id:null};
    aiWorkspaceDefaults={profiles,filterSettings:clone(aiFilterSettings),useCurrentImage:$('chatUseCurrentImage').checked};
  }
  if(!aiWorkspaceReady){
    aiWorkspaceReady=true;
    if(aiExpectedWorkspace&&aiExpectedWorkspace!==currentAIWorkspace())return switchAIWorkspace(aiExpectedWorkspace);
  }
  const id=currentAIWorkspace(),revision=aiWorkspaceRevision,state=aiWorkspaceStates.get(id);
  aiSelecting=true;aiModelSaving=false;aiModelsLoading=false;aiModelsError=false;
  ++aiModelsRequest;++aiOptionsRequest;aiOptions=null;aiOptionsLoading=false;aiOptionsSaving=false;
  aiState.active=state.active==='chatgpt'||aiProfile(state.active)?state.active:'chatgpt';
  if(chatConversationWorkspace!==id||chatConversationProvider!==currentAI())beginChatRestore(id,currentAI());
  for(const profile of Object.values(localAIProfiles))profile.model=aiWorkspaceProfile(profile.id).model;
  for(const profile of aiState.profiles)profile.model=(state.profiles[profile.id]||aiWorkspaceDefaults.profiles[profile.id]||profile).model;
  aiModelCatalog=aiModelCatalogs.get(currentAI())||[];
  $('apiModel').value=currentAI()==='chatgpt'?'':currentAIProfile().model;
  $('apiCustomModel').open=false;renderAPIModelPicker();renderAIOptionChoices();renderChatState(chatState);
  try{
    // Request the account and history together. Only publish the conversation
    // after restoring the destination's account/view (including unsent edits).
    const profileReady=(async()=>{
      const profile=aiWorkspaceProfile('chatgpt'),chat=await (api.chatgpt_status?api.chatgpt_status(profile.profile_id):api.chatgpt_state(profile.profile_id));
      if(!isAIWorkspaceCurrent(id,revision))return;
      chatState=chat;if(profile.model)chatState.model=profile.model;
      setChatModelCatalog(chatState.sharing?aiWorkspaceChatCatalogs.get(chatState.active)||[]:[]);
      renderChatState(chatState);restoreAIWorkspaceView();
    })();
    await Promise.all([refreshChatConversations(true,profileReady),profileReady.then(()=>{
      if(isAIWorkspaceCurrent(id,revision))return loadSelectedAIModels();
    })]);
    if(!isAIWorkspaceCurrent(id,revision))return;
    if(!aiModelsError&&(!currentAIModel()||aiOptionsReady()&&!aiOptions.invalid))chatStatus('');
    void rememberAIWorkspaceSelection(false).then(saved=>{
      if(isAIWorkspaceCurrent(id,revision)&&saved===aiWorkspaceStates.get(id)&&aiOptionsReady()&&!aiOptions.invalid&&!workspaceHasActiveTask(id))
        confirmAssistantModel(id,saved,false);
    }).catch(error=>{if(isAIWorkspaceCurrent(id,revision))toast('AI 工作区选择保存失败：'+error.message,true);});
    await Promise.all([loadAIActivity(),stageDefaultAIInstruction(id,revision)]);
    if(!isAIWorkspaceCurrent(id,revision))return;
    aiWorkspaceRestoredId=id;
    syncAIQuickWorkspacePreset();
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
  if(id!==currentAIWorkspace()||(!aiSelecting&&aiWorkspaceRestoredId!==id)){
    $('aiWorkspaceRetry').hidden=true;
    const pending=restoreNextAIWorkspace(id).catch(error=>{
      if(aiWorkspaceRestoring===pending&&aiExpectedWorkspace===id)
        offerAIWorkspaceRetry(error,()=>switchAIWorkspace(id));
    });
    aiWorkspaceRestoring=pending;
  }
  // Navigation (including leaving a workflow) only waits for the local document.
  return switchingImage?Promise.resolve():aiWorkspaceRestoring;
}
async function restoreNextAIWorkspace(id){
  // A click may still be resolving the model's available tiers before the first save.
  // Wait only in the assistant; image navigation never waits on a passive save.
  if(aiModelChange){
    await Promise.allSettled([aiModelChange]);
    if(aiExpectedWorkspace!==id)return;
  }
  let saved=Promise.resolve();
  if(aiWorkspaceRestoredId===currentAIWorkspace()){
    stashAIWorkspaceView();
    if(!aiSelecting&&!aiModelSaving&&!aiOptionsSaving&&!aiOptionsLoading&&!chatLoginBusy)saved=rememberAIWorkspaceSelection(false);
  }
  beginChatRestore(id);
  aiWorkspaceId=id;const revision=++aiWorkspaceRevision;
  aiWorkspaceRestoredId='';
  aiSelecting=true;chatBusy=false;chatLoginBusy=false;chatRenameTarget=null;++aiModelsRequest;++aiOptionsRequest;++aiPasteRevision;
  $('chatCancelLogin').hidden=true;$('chatDeleteDialog').close();
  aiOptions=null;renderAIOptionChoices();$('aiPasteDialog').close();renderChatState(chatState);
  void saved.catch(error=>{
    if(isAIWorkspaceCurrent(id,revision))toast('AI 工作区选择保存失败：'+error.message,true);
  });
  try{
    await aiQuickPresetChange;
    if(!isAIWorkspaceCurrent(id,revision))return;
    const pinned=activeTaskWorkspaceSelection(id);
    const runningTask=!!pinned||workspaceHasActiveTask(id);
    const follow=followsAssistantModel(id)&&!runningTask;
    if(follow||runningTask||!aiWorkspaceStates.has(id)){
      if(follow)await aiChoiceSaving;
      if(!isAIWorkspaceCurrent(id,revision))return;
      const state=await api.ai_workspace_state(id,follow,runningTask);
      if(!isAIWorkspaceCurrent(id,revision))return;
      if(pinned){
        const {pid,entry}=pinned;
        const valid=pid==='chatgpt'?chatState.profiles.some(p=>p.id===entry.profile_id):aiProfile(pid);
        if(valid){state.active=pid;state.profiles[pid]=clone(entry);}
      }else if(follow&&aiAssistantChoice){
        const {pid,entry}=aiAssistantChoice;
        const valid=pid==='chatgpt'?chatState.profiles.some(p=>p.id===entry.profile_id):aiProfile(pid);
        if(valid){state.active=pid;state.profiles[pid]=clone(entry);}
      }
      aiWorkspaceStates.set(id,state);
    }
    await applyAIWorkspace();
  }finally{
    if(isAIWorkspaceCurrent(id,revision)&&aiSelecting){aiSelecting=false;renderChatState(chatState);}
  }
}

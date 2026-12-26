'use strict';
let chatState={profiles:[],sharing:false}, chatBusy=false, chatLoginBusy=false, chatPending=null, chatPendingFilter=null;
let chatEditorRevision=0;
let aiNewChatReplaceOldEnabled=false;
let aiChatMode='prompt',aiChatModeSaving=false;
const chatImageChoices=new Map();
let chatHistory=[], chatLeftTab='chat', chatModels=[];
let chatConversations={active:'',items:[]},chatRenameTarget=null,chatDeleteTarget=null;
let chatConversationProvider='',chatConversationWorkspace='',chatRenameRendering=false,chatRefreshEpoch=0,chatHistoryRead=0;
const chatInputDrafts=new Map(),chatAttachmentDrafts=new Map(),chatReferenceDrafts=new Map();
let chatInputRevision=0,chatPendingRestore=null;
const chatEditedDrafts=new Set(),chatDeferredDrafts=new Map(),chatListViews=new Map();
const CHAT_EFFORT_LABELS={default:'接口默认',none:'关闭',minimal:'最低',low:'低',medium:'中',high:'高',xhigh:'极高',max:'Max',ultra:'Ultra'};

function aiActiveEdit(){
  return imageEdit?.mode==='director'?null:imageEdit;
}
function chatContext(enabled=advancedPromptsActive()) {
  const full=clone(currentCoreReviewDraft()), scene=workflowActive?clone(workflowScene()):null;
  ensurePromptCores(full);
  const fields=owner=>({positive:owner.positive,negative:owner.negative});
  const core=owner=>enabled?clone(owner.core):emptyPromptCore();
  const blocks=owner=>Object.fromEntries(['positive','negative'].map(side=>[side,activePromptChunks(owner,side).map(c=>c.text).filter(t=>t.trim()).join(',\n')]));
  const context={
    positive:!enabled?ordinaryPromptText(scene||full,scene?scene.basis:full,'positive',false):scene?scene.positive:variableWithoutCore(full.positive,ownerProtectedText(full,'positive',enabled)),
    negative:!enabled?ordinaryPromptText(scene||full,scene?scene.basis:full,'negative',false):scene?scene.negative:variableWithoutCore(full.negative,ownerProtectedText(full,'negative',enabled)),
    core:core(full),
    characters:full.characters.map((c,i)=>({id:i+1,name:c.name,core:core(c),
      positive:!enabled?ordinaryPromptText(scene?scene.actions[i]:c,scene?scene.basis.characters[i]:c,'positive',false):scene?scene.actions[i].positive:variableWithoutCore(c.positive,ownerProtectedText(c,'positive',enabled)),
      negative:!enabled?ordinaryPromptText(scene?scene.actions[i]:c,scene?scene.basis.characters[i]:c,'negative',false):scene?scene.actions[i].negative:variableWithoutCore(c.negative,ownerProtectedText(c,'negative',enabled))})),
    readonly:{style:blocks(full),characters:full.characters.map((c,i)=>({id:i+1,name:c.name,...blocks(c)})),
      basis:scene?{...fields(scene.basis),characters:scene.basis.characters.map((c,i)=>({id:i+1,name:c.name,...fields(c)}))}:null},
    story:scene?{name:workflow.name,scene:scene.title,previous_state:full.workflow.previous_state,current_state:scene.state}:null,
    character_limit:full.model.startsWith('nai-diffusion-5-')?22:6,
  };
  const edit=aiActiveEdit(),references=activeFlowReferences();
  if(edit||references.length){
    const infill=edit?.mode==='infill',coverage=infill&&edit.paint?edit.paint.coverage:0;
    context.active_edit_context={
      edit_mode:edit?edit.mode:'generate',strength:edit?edit.strength[edit.mode]:null,noise:edit?edit.noise:null,
      has_mask:coverage>0,mask_coverage:coverage,keep_original:infill&&edit.keep,
      source_matches_draft:!!edit?.source&&editSourceMatchesDraft(),
      precise_references:references.map(({name,type,strength})=>({name,type,strength})),
    };
  }
  return context;
}
function chatEditorStamp() {
  return JSON.stringify({revision:chatEditorRevision,workflow:workflowActive,selected:selected?selected.id:null,draft:currentCoreReviewDraft(),send_filter:effectiveSendFilter(),advanced_prompts_enabled:advancedPromptsActive()});
}
function applyChatCore(owner,changes,source,scope,settings,enabled=advancedPromptsActive()) {
  if(changes===undefined||changes===null)return;
  if(Array.isArray(changes)||typeof changes!=='object')throw new Error('核心回复格式不完整，未替换');
  for(const side of ['positive','negative']) {
    const value=changes[side];
    if(value===undefined||value===null)continue;
    if(typeof value!=='string')throw new Error('核心回复内容无效，未替换');
    if(enabled&&owner.core[side+'_locked'])continue;
    owner.core[side]=restoreOutboundField(value,source.core[side],scope+'_'+side,settings);
  }
}
function chatOrdinaryPromptText(output,owner,side,enabled) {
  return !enabled&&typeof output.core?.[side]==='string'?ordinaryPromptText(output,owner,side,false):output[side];
}
function planChatReplacement(result, current, scene=null, filterSettings=effectiveSendFilter(),protectionSource=null,enabled=advancedPromptsActive(),instructionText='') {
  if(!result||typeof result.positive!=='string'||typeof result.negative!=='string'||!Array.isArray(result.characters))throw new Error('回复格式不完整，未替换');
  const owners=scene?scene.basis.characters:current.characters;
  if(scene&&result.characters.length!==owners.length)throw new Error('分镜中请先通过管理角色添加或移除人物，未替换');
  if(result.characters.length>(current.model.startsWith('nai-diffusion-5-')?22:6))throw new Error('回复人物超过当前模型数量限制');
  const source=protectionSource||(scene?{positive:scene.positive,negative:scene.negative,characters:scene.actions}:current);
  result=restoreOutboundResult(result,source,filterSettings,scene?scene.basis:current);
  if(scene&&result.characters.some((c,i)=>c.source_index!==i))throw new Error('分镜中请先通过管理角色添加或移除人物，未替换');
  // A null instruction belongs to a pure request, even after switching the visible mode.
  const pure=instructionText===null,referenced=!!source.referenceProtection;
  const verify=referenced||pure?restoreChatReferences(result,source.referenceProtection||[],scene?scene.basis:current,enabled):null;
  const reconcile=(next,before)=>!pure&&typeof reconcileViewConflictsForInstruction==='function'
    ? reconcileViewConflictsForInstruction(next,before,instructionText,{enabled,instructionOnly:referenced||source.strictTurn})
    : {draft:next,cleaned:[],skippedLocked:false};
  const validate=proposed=>{
    if(verify)verify(composePromptCores(proposed,enabled));
    const coreReply=[result,...result.characters].some(o=>o.core!==undefined);
    const content=coreReply?composePromptCores(proposed,enabled):result;
    if(![content,...content.characters].some(o=>o.positive.trim()||o.negative.trim())) {
      const retained={...current,characters:result.characters.filter(c=>c.source_index!==null).map(c=>current.characters[c.source_index])};
      const full=composePromptCores(retained,enabled);
      const protectedFixed=hasOutboundProtection(full,filterSettings)||hasOutboundProtection(scene?scene.basis:retained,filterSettings);
      if(!protectedFixed)throw new Error('AI 返回的提示词全部为空，未替换');
    }
  };
  if(scene) {
    const next=clone(scene);
    ensurePromptCores(next.basis);
    applyChatCore(next.basis,result.core,scene.basis,'scene',filterSettings,enabled);
    result.characters.forEach((c,i)=>{next.basis.characters[i].name=c.name;applyChatCore(next.basis.characters[i],c.core,scene.basis.characters[i],'character',characterFilterSettings(filterSettings,i),enabled);});
    for(const key of Object.keys(next.parameters))next.parameters[key]=current[key];
    for(const key of ['positive','negative']) {
      setOrdinaryPromptText(next,next.basis,key,promptWithoutBasis(chatOrdinaryPromptText(result,next.basis,key,enabled),next.basis[key]),enabled);
      next[key]=variableWithoutCore(promptWithoutBasis(next[key],next.basis[key]),ownerProtectedText(next.basis,key,enabled));
      result.characters.forEach((c,i)=>{
        const base=next.basis.characters[i];
        setOrdinaryPromptText(next.actions[i],base,key,promptWithoutBasis(chatOrdinaryPromptText(c,base,key,enabled),base[key]),enabled);
        next.actions[i][key]=variableWithoutCore(promptWithoutBasis(next.actions[i][key],base[key]),ownerProtectedText(base,key,enabled));
      });
    }
    const viewOwner=(action,basis)=>({...clone(action),core:clone(basis.core),prompt_chunks:Object.fromEntries(
      ['positive','negative'].map(side=>[side,[...(basis.prompt_chunks?.[side]||[]),{enabled:true,text:basis[side]}]]))});
    const beforeForView={...viewOwner(scene,scene.basis),characters:scene.actions.map((a,i)=>viewOwner(a,scene.basis.characters[i]))};
    const editable={...viewOwner(next,next.basis),characters:next.actions.map((a,i)=>viewOwner(a,next.basis.characters[i]))};
    const viewCleanup=reconcile(editable,beforeForView);
    for(const [i,owner] of [viewCleanup.draft,...viewCleanup.draft.characters].entries()){
      const action=i?next.actions[i-1]:next,basis=i?next.basis.characters[i-1]:next.basis;
      action.positive=owner.positive;action.negative=owner.negative;basis.core=owner.core;
    }
    const combined={...clone(current),core:clone(next.basis.core),
      positive:joinPrompts(next.basis.positive,next.positive),negative:joinPrompts(next.basis.negative,next.negative),
      characters:next.basis.characters.map((c,i)=>({...clone(c),positive:joinPrompts(c.positive,next.actions[i].positive),negative:joinPrompts(c.negative,next.actions[i].negative)}))};
    validate(combined);
    return {scene:next,draft:combined,viewCleanup,referenced};
  }
  let next=clone(current);
  // Match the local slot, not the reply order. Only prompt fields come from AI;
  // use_coords and every center (including imported non-grid points) stay local.
  const beforeForView={...current,characters:result.characters.map(({source_index,name})=>({
    ...(source_index===null?newPromptCharacter(name):current.characters[source_index]),source_index
  }))};
  next.characters=beforeForView.characters.map(({source_index,...owner},i)=>({...clone(owner),name:result.characters[i].name}));
  ensurePromptCores(next);
  applyChatCore(next,result.core,current,'scene',filterSettings,enabled);
  result.characters.forEach((c,i)=>applyChatCore(next.characters[i],c.core,c.source_index===null?{core:emptyPromptCore()}:current.characters[c.source_index],'character',characterFilterSettings(filterSettings,c.source_index??owners.length+i),enabled));
  for(const [index,owner] of [next,...next.characters].entries()){
    const output=index?result.characters[index-1]:result;
    for(const side of ['positive','negative'])setOrdinaryPromptText(owner,owner,side,chatOrdinaryPromptText(output,owner,side,enabled),enabled);
    cleanOwnerVariables(owner,enabled);
  }
  const viewCleanup=reconcile(next,beforeForView);
  next=viewCleanup.draft;
  validate(next);
  return {draft:next,viewCleanup,referenced};
}
function showLeftPanel(tab) {
  if(chatLeftTab==='chat'&&tab!=='chat')saveChatListView($(conciseModeEnabled?'concisePromptList':'chatMessages'));
  chatLeftTab=tab;
  $('leftSidebar').dataset.tab=tab;
  document.querySelectorAll('[data-left-tab]').forEach(button=>{
    const active=button.dataset.leftTab===tab;
    button.classList.toggle('active',active);button.setAttribute('aria-selected',String(active));
  });
  if(tab==='chat')refreshVisibleSequencePanels();
}
function bindChatNewReplaceOld(enabled=false) {
  aiNewChatReplaceOldEnabled=enabled;
  const create=$('chatNew');
  create.textContent=enabled?'＋ 新建并删旧':'＋ 新建对话';
  create.title=enabled?'新建成功后删除上一段对话，运行中的任务保留':'新建对话，保留旧记录';
  create.setAttribute('aria-label',enabled?'新建对话并删除上一段对话':'新建对话');
  create.classList.toggle('is-replacing',enabled);
  for(const id of ['chatNewReplaceOldToggle','conciseChatNewReplaceOldToggle']){
    $(id).setAttribute('aria-checked',String(enabled));$(id).classList.toggle('is-on',enabled);
  }
}
async function toggleChatNewReplaceOld() {
  const buttons=['chatNewReplaceOldToggle','conciseChatNewReplaceOldToggle'].map($);
  buttons.forEach(button=>button.disabled=true);
  try{bindChatNewReplaceOld(await api.save_ai_new_chat_replace_old(!aiNewChatReplaceOldEnabled));}
  catch(error){chatStatus(error.message||String(error),true);}
  finally{buttons.forEach(button=>button.disabled=false);}
}
function appendChatViewWarning(next, viewCleanup=null) {
  if(/正在发送|生成中|处理中/.test(DeskI18n.original($('chatStatus'))))return;
  const cleaned=viewCleanup?.cleaned||[];
  const lines=[];
  if(cleaned.length&&!DeskI18n.original($('chatStatus')).includes('已自动清理')){
    $('chatStatus').textContent=DeskI18n.original($('chatStatus'))+' · 已按指令清理 '+cleaned.length+' 处冲突';
    for(const item of cleaned)lines.push('已清理 '+item.path+'「'+item.term+'」');
  }
  const conflicts=detectPromptViewConflicts(next);
  if(conflicts.length&&!DeskI18n.original($('chatStatus')).includes('机位冲突')){
    $('chatStatus').textContent=DeskI18n.original($('chatStatus'))+' · 机位冲突 '+conflicts.length+' 处（提示词检查可查看，不阻断）';
    for(const item of conflicts)lines.push(formatPromptViewConflict(item));
  }
  if(lines.length){
    $('chatStatus').title=lines.join('\n');
    if(typeof $('chatStatus').onclick!=='function'){
      $('chatStatus').onclick=()=>{if((DeskI18n.original($('chatStatus')).includes('机位冲突')||DeskI18n.original($('chatStatus')).includes('已按指令清理'))&&typeof renderPromptInspector==='function'&&$('promptInspectorDialog')){renderPromptInspector();$('promptInspectorDialog').showModal();}};
    }
  }
}
function chatStatus(text,error=false,viewCleanup=null) {
  $('chatStatus').textContent=text;$('chatStatus').title='';$('chatStatus').classList.toggle('error',error);
  if(!error&&draft&&/已填入|已保存到 AI 编辑版/.test(text))appendChatViewWarning(currentCoreReviewDraft(),viewCleanup);
}
function chatOutputText(result) {
  const coreText=(owner,name)=>owner.core?['positive','negative'].filter(side=>typeof owner.core[side]==='string').map(side=>'【'+name+'核心 · '+(side==='positive'?'正面':'负面')+(owner.core[side+'_locked']?' · 已锁定':'')+'】\n'+owner.core[side]):[];
  return ['【画面正面】\n'+result.positive,'【画面负面】\n'+result.negative,...coreText(result,'画风'),
    ...result.characters.flatMap(c=>['【'+c.name+' · 人物正面】\n'+c.positive+'\n\n【'+c.name+' · 人物负面】\n'+c.negative,...coreText(c,c.name+' · ')])].join('\n\n');
}
function chatActionsBusy() {
  return aiChatModeSaving||!!chatPendingRestore||chatBusy||chatLoginBusy||aiSelecting||aiModelSaving||aiModelsLoading||aiOptionsLoading||aiOptionsSaving||imagePromptVersionBusy;
}
function renderChatSessionControls() {
  const busy=chatActionsBusy();
  for(const button of $('aiChatMode').children)button.disabled=aiChatModeSaving||!!chatPendingRestore;
  $('chatConversationList').querySelectorAll('button').forEach(button=>button.disabled=busy);
  $('chatNew').disabled=busy;
  $('conciseChatPicker').disabled=busy||!chatConversations.active;
  $('conciseChatNew').disabled=busy;
  $('conciseChatDelete').disabled=busy||!chatConversations.active;
  $('chatRename').disabled=busy||!chatConversations.active;
  if(chatRenameTarget)chatRenameTarget.input.readOnly=busy;
}
const agyStopButtons=[];
async function stopAgyRequest(request){
  request.stopping=true;renderAgyStop();
  try{
    request.stopping=await api.ai_stop_agy(request.id);
    if(!request.stopping&&request===selectedAIRequest()&&request.running)chatStatus('当前请求尚未停止，请重试。',true);
  }catch(error){
    request.stopping=false;toast('停止 Antigravity 失败：'+error.message,true);
  }finally{renderAgyStop();}
}
function renderAgyStop(){
  const request=selectedAIRequest();
  const active=request?.pid==='local_agy'&&request.running&&(request.dispatched||!request.owned)&&
    ['prompt','pure_chat'].includes(request.operation)&&!request.result&&AI_LIVE_STATES.has(request.activity.status);
  for(const button of agyStopButtons){
    button.hidden=!active;
    if(!active)continue;
    button.disabled=!!request.stopping;
    button.textContent=request.stopping?'停止中…':'停止';
    button.title='停止本机 Antigravity · '+request.model+' · '+request.conversationTitle;
    button.onclick=()=>stopAgyRequest(request);
  }
}
function renderChatTaskCounts() {
  renderAgyStop();
  // Strict and normal requests share the prompt task queue and manual writeback.
  if(aiChatMode==='strict'){
    const task=selectedAIRequest();
    chatPending=task?.operation==='prompt'&&!task.applied?task.result:null;
    chatPendingRequest=chatPending?task:null;
    $('chatManualApply').hidden=!chatPending;
  }
  const running=new Map();
  for(const task of aiRequests.values())if(task.workspaceId===chatConversationWorkspace&&task.pid===chatConversationProvider&&task.running)running.set(task.cid,(running.get(task.cid)||0)+1);
  for(const count of $('chatConversationList').querySelectorAll('[data-chat-conversation-count]')){
    const tasks=running.get(count.dataset.chatConversationCount)||0,turns=Number(count.dataset.turns);
    const label=(turns?turns+' 轮':tasks?'':'空白')+(tasks?(turns?' · ':'')+tasks+' 进行中':'');
    if(count.textContent!==label)count.textContent=label;
  }
  const picker=$('conciseChatPicker');
  const options=new Map([...picker.options].map(option=>[option.value,option]));
  for(const [index,item] of chatConversations.items.entries()){
    const option=options.get(item.id)||new Option('',item.id),tasks=running.get(item.id)||0;
    const label=item.title+(tasks?' · '+tasks+' 进行中':'');
    if(option.textContent!==label)option.textContent=label;
    if(picker.options[index]!==option)picker.insertBefore(option,picker.options[index]||null);
    options.delete(item.id);
  }
  for(const option of options.values())option.remove();
  picker.value=chatConversations.active;
  picker.title=picker.selectedOptions[0]?.textContent||'切换 AI 对话窗口';
}
function isPureChat(){return aiChatMode==='pure_chat';}
function chatDraftKey(workspaceId,pid,cid,mode=aiChatMode){
  return JSON.stringify(mode==='pure_chat'?[workspaceId,pid,cid,mode]:[workspaceId,pid,cid]);
}
function visibleChatKey(){return chatDraftKey(chatConversationWorkspace,chatConversationProvider,chatConversations.active);}
function previewChatReferences(context,full,settings){
  if(chatPendingRestore)return [];
  const cards=chatReferenceDrafts.get(aiAttachmentScope().key)||[];
  return referenceSnapshots(cards,context,full,settings,$('chatInput').value);
}
function renderAIChatMode(){
  const pure=isPureChat(),input=$('chatInput');
  if(pure)closeConciseAuditPopover();
  $('chatPanel').dataset.chatMode=aiChatMode;
  for(const button of $('aiChatMode').children){
    const active=button.dataset.chatMode===aiChatMode;
    button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));
  }
  input.dataset.promptPlaceholder??=DeskI18n.original(input,'placeholder');
  input.placeholder=pure?'带上当前画稿和参考资料，直接与 AI 对话。无需写词规则，回复后自动填入。':
    aiChatMode==='strict'?'严格执行模式：精确写出要加/改/删什么，AI 照办不自由发挥，未提及部分原样保留':input.dataset.promptPlaceholder;
  input.setAttribute('aria-label',pure?'输入纯净对话内容':aiChatMode==='strict'?'输入专注执行指令':'告诉 AI 画面需求');
  $('chatEmptyState').textContent=pure?'直接说想怎么改，回复后自动填入提示词框':'开始这段对话';
  $('aiSettingsDetails').querySelector('.ai-settings-label').textContent=pure?'模型参数':'参数与预设';
  const title=pure?'对话与进度':'本次指令与进度';
  $('concisePromptFeed').querySelector('header strong').textContent=title;
  $('concisePromptFeed').setAttribute('aria-label',title);
  $('concisePromptList').setAttribute('aria-label',pure?'纯净对话记录':'已发送的指令');
  $('chatStatus').title='';
}
async function switchAIChatMode(mode){
  if(aiChatModeSaving||chatPendingRestore||mode===aiChatMode)return;
  aiChatModeSaving=true;renderChatState(chatState);
  try{
    const saved=await api.set_ai_chat_mode(mode);
    stashChatConversationDraft();
    if(isPureChat()!==(saved==='pure_chat'))++chatInputRevision;
    aiChatMode=saved;++aiDropModeRevision;
    if(chatPendingRestore){
      // Navigation may have started while the preference was being saved.
      preparePendingChatInput(false);
    }else restoreChatDraft(chatConversationWorkspace,chatConversationProvider,chatConversations.active);
    renderAIChatMode();renderChatHistory();renderConcisePromptFeed();
    chatStatus('');selectCurrentAIRequest();
    $('chatPanel').scrollTop=0;
  }catch(error){chatStatus(error.message||String(error),true);}
  finally{aiChatModeSaving=false;renderChatState(chatState);}
}
function recordChatInput(){
  ++chatInputRevision;
  if(!chatPendingRestore&&chatConversationWorkspace)chatEditedDrafts.add(visibleChatKey());
}
function syncConciseUseCurrentImage(){
  const source=$('chatUseCurrentImage'),button=$('conciseUseCurrentImageToggle');
  const available=selected&&!selected.missing;
  button.disabled=source.disabled||!available;
  button.title=available?'发送给 AI 时附上当前图片，不改变生图精确参考':'请选择可用的当前图片后再开启';
  button.textContent='参考当前图 · '+(source.checked?'开':'关');
  button.classList.toggle('is-on',source.checked);
  button.setAttribute('aria-pressed',String(source.checked));
}
function bindChatDraftInput(){
  $('chatInputClear').onclick=()=>{
    const input=$('chatInput');
    input.value='';
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.focus();
  };
  for(const type of ['input','compositionstart'])$('chatInput').addEventListener(type,recordChatInput);
  $('chatInput').addEventListener('input',syncReferenceStyleChoice);
  $('chatInput').addEventListener('input',syncV2AIComposer);
}
function chatInputEdited(){
  // Do not stage a default writing preset in an empty pure conversation.
  if(!chatPendingRestore)return isPureChat()||chatEditedDrafts.has(visibleChatKey());
  return chatPendingRestore.edited||chatPendingRestore.revision!==chatInputRevision||$('chatInput').value!==chatPendingRestore.text;
}
function stashChatConversationDraft(){
  clearArmedDelete('chat');
  if(chatPendingRestore){
    if(chatInputEdited())chatDeferredDrafts.set(chatPendingRestore.key,$('chatInput').value);
    return;
  }
  if(!chatConversationWorkspace||!chatConversationProvider||!chatConversations.active)return;
  const key=visibleChatKey();
  chatImageChoices.set(chatDraftKey(chatConversationWorkspace,null,null),$('chatUseCurrentImage').checked);
  if(chatReferenceDrafts.has(key))syncReferenceStyleChoice();
  chatInputDrafts.set(key,$('chatInput').value);
  chatAttachmentDrafts.set(key,[...aiAttachments]);
}
// The new provider/cid may still be in flight. Keep edits against this
// destination, never against the conversation whose rows are still visible.
function beginChatRestore(workspace,pid=null,cid=null){
  const pending=chatPendingRestore;
  if(pending&&pending.workspace===workspace&&pending.cid===cid&&(!pid||!pending.pid||pending.pid===pid)){
    if(pid&&!pending.pid){
      chatDeferredDrafts.delete(pending.key);
      pending.pid=pid;pending.key=chatDraftKey(workspace,pid,cid);
    }
    return;
  }
  stashChatConversationDraft();++chatRefreshEpoch;
  if($('aiImageInfoDialog').open)$('aiImageInfoDialog').close();
  chatPendingRestore={workspace,pid,cid};
  preparePendingChatInput(!chatConversationWorkspace&&!pending);
}
function preparePendingChatInput(first){
  const {workspace,pid,cid}=chatPendingRestore;
  const key=chatDraftKey(workspace,pid,cid),input=$('chatInput');
  const text=first?input.value:chatDeferredDrafts.get(key)??'';
  const edited=first?chatInputRevision>0||!!text:chatDeferredDrafts.has(key);
  Object.assign(chatPendingRestore,{key,text,edited,revision:chatInputRevision});
  if(input.value!==text)input.value=text;
  aiAttachments=[];
  renderAIAttachments();
}
function restoreChatDraft(workspace,pid,cid){
  const key=chatDraftKey(workspace,pid,cid),pending=chatPendingRestore;
  const edited=pending&&chatInputEdited();
  const deferred=[key,chatDraftKey(workspace,pid,null),chatDraftKey(workspace,null,null)].find(k=>chatDeferredDrafts.has(k));
  if(edited||deferred){
    chatInputDrafts.set(key,edited?$('chatInput').value:chatDeferredDrafts.get(deferred));
    chatEditedDrafts.add(key);
    chatDeferredDrafts.delete(deferred);
  }
  if(!edited)$('chatInput').value=chatInputDrafts.get(key)??'';
  $('chatUseCurrentImage').checked=chatImageChoices.get(chatDraftKey(workspace,null,null))===true;
  syncConciseUseCurrentImage();
  chatPendingRestore=null;
  aiAttachments=[...(chatAttachmentDrafts.get(key)||[])];renderAIAttachments(key);
}
function cancelChatRestore(){
  if(!chatPendingRestore)return;
  restoreChatDraft(chatConversationWorkspace,chatConversationProvider,chatConversations.active);
}
async function releaseDeletedChat(target){
  const attachments=[];
  for(const mode of ['prompt','pure_chat']){
    const key=chatDraftKey(target.workspaceId,target.pid,target.id,mode);
    attachments.push(...(chatAttachmentDrafts.get(key)||[]));
    chatInputDrafts.delete(key);chatAttachmentDrafts.delete(key);chatEditedDrafts.delete(key);chatDeferredDrafts.delete(key);
    chatReferenceDrafts.delete(key);
    chatListViews.delete('chatMessages'+key);chatListViews.delete('concisePromptList'+key);
  }
  // Sent attachments belong to the running request, never to this cleanup.
  const inUse=new Set([...aiRequests.values()].filter(task=>task.running||task.applying).flatMap(task=>task.attachmentIds||[]));
  for(const task of aiRequests.values())if(task.workspaceId===target.workspaceId&&task.pid===target.pid&&task.cid===target.id)
    task.conversationDeleted=true;
  await Promise.all(attachments.filter(item=>!inUse.has(item.id)).map(item=>api.ai_remove_attachment(item.id,target.workspaceId,target.pid,target.id)));
}
function setChatConversationListOpen(open) {
  $('chatConversationActions').hidden=!open;
  $('chatConversationList').hidden=!open;
  $('chatConversationToggle').setAttribute('aria-expanded',String(open));
}
function chatConversationRow(id){
  const row=document.createElement('div'),button=document.createElement('button'),title=document.createElement('span'),count=document.createElement('span'),remove=document.createElement('button'),rename=document.createElement('button');
  row.className='chat-conversation-row';row.dataset.cid=id;
  button.type='button';button.className='chat-conversation-item';button.dataset.chatConversation=id;
  button.onpointerdown=keepChatRenameFocus;
  button.onclick=async()=>{await changeChatConversation(id);if(chatConversations.active===id)setChatConversationListOpen(false);};
  title.className='chat-conversation-name';
  count.className='chat-conversation-count';count.dataset.chatConversationCount=id;
  rename.type='button';rename.className='text-btn chat-conversation-rename';rename.dataset.renameConversation=id;
  rename.textContent='改名';rename.title='重命名对话';rename.onclick=()=>openChatRename(id);
  remove.type='button';remove.className='chat-conversation-delete chat-conversation-remove';remove.dataset.deleteConversation=id;
  remove.title='删除对话';remove.textContent='×';remove.setAttribute('aria-pressed','false');
  remove.onclick=()=>{
    if(chatActionsBusy())return;
    const target={workspaceId:currentAIWorkspace(),pid:currentAI(),id};
    if(armDeleteButton(remove,'chat',JSON.stringify(target),null,'再点一次 × 确认删除'))return executeChatDelete(target);
  };
  button.append(title,count);row.append(button,rename,remove);row.conversationButton=button;return row;
}
function renderChatConversations(state,replaceHistory=true,preserveScroll=false) {
  clearArmedDelete('chat');
  const workspaceId=currentAIWorkspace(),pid=currentAI(),changed=chatConversationWorkspace!==workspaceId||chatConversationProvider!==pid||chatConversations.active!==state.active;
  if(changed)++chatRefreshEpoch;
  if(replaceHistory&&(changed||chatPendingRestore)) {
    if(!chatPendingRestore)stashChatConversationDraft();
    restoreChatDraft(workspaceId,pid,state.active);
  }
  if(chatRenameTarget&&(chatRenameTarget.workspaceId!==workspaceId||chatRenameTarget.pid!==pid||!state.items.some(item=>item.id===chatRenameTarget.id)))chatRenameTarget=null;
  const editing=chatRenameTarget,refocus=editing&&document.activeElement===editing.input;
  const selection=refocus?[editing.input.selectionStart,editing.input.selectionEnd]:null;
  chatConversationProvider=pid;chatConversationWorkspace=workspaceId;
  chatConversations={active:state.active,items:state.items};
  const list=$('chatConversationList'),scrollTop=list.scrollTop;chatRenameRendering=true;
  const rows=new Map([...list.children].map(row=>[row.dataset.cid,row]));
  const ids=new Set(state.items.map(item=>item.id));
  for(const [id,row] of rows)if(!ids.has(id))row.remove();
  for(const [index,item] of state.items.entries()){
    const row=rows.get(item.id)||chatConversationRow(item.id),active=item.id===state.active,renaming=editing?.id===item.id;
    const [,rename,remove]=row.children;
    row.classList.toggle('active',active);row.classList.toggle('renaming',renaming);
    rename.setAttribute('aria-label','重命名对话：'+item.title);remove.setAttribute('aria-label','删除对话：'+item.title);
    const button=row.conversationButton,leading=renaming?editing.input:button;
    if(row.firstElementChild!==leading)row.firstElementChild.replaceWith(leading);
    button.classList.toggle('active',active);
    if(button.title!==item.title){button.title=item.title;button.firstElementChild.textContent=item.title;}
    button.lastElementChild.dataset.turns=String(item.turns);
    row.firstElementChild.setAttribute('aria-current',String(active));
    if(row!==list.children[index])list.insertBefore(row,list.children[index]||null);
  }
  chatRenameRendering=false;
  if(refocus){editing.input.focus({preventScroll:true});editing.input.setSelectionRange(...selection);}
  const currentTitle=state.items.find(item=>item.id===state.active).title;
  $('chatConversationTitle').textContent=currentTitle;
  $('chatConversationToggle').title='切换对话或设置开新删旧 · '+state.items.length+' 段';
  list.scrollTop=editing||preserveScroll||!changed?scrollTop:list.querySelector('[aria-current="true"]').offsetTop;
  if(replaceHistory){chatHistory=state.history;renderChatHistory();}
  renderChatSessionControls();renderChatTaskCounts();
  if(typeof renderConcisePromptFeed==='function')renderConcisePromptFeed();
}
async function refreshChatConversations(replaceHistory=true,profileReady) {
  const workspaceId=currentAIWorkspace(),revision=aiWorkspaceRevision,pid=currentAI(),cid=chatConversations.active,pending=chatPendingRestore;
  if(pending&&(chatBusy||pending.workspace!==workspaceId||pending.pid&&pending.pid!==pid))return;
  const epoch=chatRefreshEpoch,read=++chatHistoryRead;
  const [state]=await Promise.all([api.ai_conversations(pid,workspaceId),profileReady]);
  if(isAIWorkspaceCurrent(workspaceId,revision)&&currentAI()===pid&&chatConversations.active===cid&&epoch===chatRefreshEpoch&&read===chatHistoryRead&&pending===chatPendingRestore)renderChatConversations(state,replaceHistory);
}
async function clearChatTransient() {
  selectCurrentAIRequest();renderAIAttachments();
}
async function changeChatConversation(id=null) {
  clearArmedDelete('chat');
  if(chatActionsBusy())return;
  const workspaceId=currentAIWorkspace(),workspaceRevision=aiWorkspaceRevision,pid=currentAI();
  if(chatRenameTarget&&!await saveChatRename())return;
  if(currentAIWorkspace()!==workspaceId||aiWorkspaceRevision!==workspaceRevision||currentAI()!==pid||id===chatConversations.active)return;
  const previous={workspaceId,pid,id:chatConversations.active};
  const replaceOld=id===null&&aiNewChatReplaceOldEnabled;
  const hasRunning=()=>['prompt','pure_chat'].some(mode=>aiAttachmentPending.has(chatDraftKey(workspaceId,pid,previous.id,mode)))||
    [...aiRequests.values()].some(task=>task.workspaceId===workspaceId&&task.pid===pid&&task.cid===previous.id&&
      (task.running||task.applying||['submitted','running'].includes(task.activity?.auto_generation?.status)||generationJobs.has(task.autoGenerationTaskId)));
  const wasRunning=hasRunning();
  beginChatRestore(workspaceId,pid,id);
  chatBusy=true;renderChatState(chatState);
  try {
    const state=id===null?await api.ai_new_chat(pid,workspaceId):await api.ai_select_chat(pid,id,workspaceId);
    if(currentAIWorkspace()!==workspaceId||aiWorkspaceRevision!==workspaceRevision||currentAI()!==pid)return;
    if(id!==null&&state.active!==id)throw new Error('对话选择未生效');
    renderChatConversations(state);
    if(id===null)setChatConversationListOpen(false);
    await clearChatTransient();
    if(currentAIWorkspace()!==workspaceId||aiWorkspaceRevision!==workspaceRevision||currentAI()!==pid)return;
    if(replaceOld&&previous.id&&state.active!==previous.id&&chatConversations.active===state.active){
      if(wasRunning||hasRunning()){
        chatStatus('已新开窗口，旧窗口仍有任务进行中暂未删除');
      }else{
        const remaining=await api.ai_delete_chat(previous.pid,previous.id,previous.workspaceId);
        if(remaining.items.some(item=>item.id===previous.id))throw new Error('旧窗口未删除，附件已保留');
        if(isAIWorkspaceCurrent(workspaceId,workspaceRevision)&&currentAI()===pid)renderChatConversations(remaining,false);
        await releaseDeletedChat(previous);
        if(currentAIWorkspace()!==workspaceId||aiWorkspaceRevision!==workspaceRevision||currentAI()!==pid)return;
        await clearChatTransient();
        chatStatus('已新开窗口并移除旧窗口');
      }
    }else chatStatus(id===null?'已新建对话，旧记录已保留':'已切换对话');
  } catch(error) {if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===pid)chatStatus(error.message||String(error),true);}
  finally {if(isAIWorkspaceCurrent(workspaceId,workspaceRevision)&&currentAI()===pid){cancelChatRestore();chatBusy=false;renderChatState(chatState);}}
}
function openChatDelete(id) {
  if(chatActionsBusy())return;
  const item=chatConversations.items.find(item=>item.id===id);
  if(!item)return;
  chatDeleteTarget={workspaceId:currentAIWorkspace(),pid:currentAI(),id};
  $('chatDeleteName').textContent=item.title;
  $('chatDeleteTurns').textContent=item.turns?item.turns+' 轮对话将永久删除':'删除这段空白对话';
  $('chatDeleteStatus').textContent='';$('chatDeleteDialog').showModal();$('chatDeleteCancel').focus();
}
async function confirmChatDelete() {
  if(chatActionsBusy()||!chatDeleteTarget)return;
  return executeChatDelete(chatDeleteTarget);
}
async function deleteChatConversationDirect(id=chatConversations.active) {
  if(chatActionsBusy())return;
  return executeChatDelete({workspaceId:currentAIWorkspace(),pid:currentAI(),id});
}
async function executeChatDelete(target) {
  const workspaceRevision=aiWorkspaceRevision;
  if(target.workspaceId!==currentAIWorkspace()||target.pid!==currentAI()||!chatConversations.items.some(item=>item.id===target.id))return;
  const active=target.id===chatConversations.active;
  if(active)beginChatRestore(target.workspaceId,target.pid);
  chatBusy=true;renderChatState(chatState);$('chatDeleteConfirm').disabled=true;$('chatDeleteCancel').disabled=true;
  try {
    const state=await api.ai_delete_chat(target.pid,target.id,target.workspaceId);
    if(state.items.some(item=>item.id===target.id))throw new Error('窗口未删除，附件已保留');
    if(currentAIWorkspace()===target.workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===target.pid) {
      ++chatHistoryRead;
      renderChatConversations(state);
    }
    await releaseDeletedChat(target);
    if(chatDeleteTarget===target)$('chatDeleteDialog').close();
    if(currentAIWorkspace()===target.workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===target.pid&&active)await clearChatTransient();
    if(currentAIWorkspace()===target.workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===target.pid)chatStatus('已删除对话');
  } catch(error) {if(currentAIWorkspace()!==target.workspaceId||aiWorkspaceRevision!==workspaceRevision||currentAI()!==target.pid)return;if($('chatDeleteDialog').open)$('chatDeleteStatus').textContent=error.message||String(error);else chatStatus(error.message||String(error),true);}
  finally {if(currentAIWorkspace()===target.workspaceId&&aiWorkspaceRevision===workspaceRevision){cancelChatRestore();chatBusy=false;$('chatDeleteConfirm').disabled=false;$('chatDeleteCancel').disabled=false;renderChatState(chatState);}}
}
function keepChatRenameFocus(event) {
  if(event.button===0&&chatRenameTarget&&document.activeElement===chatRenameTarget.input)event.preventDefault();
}
function openChatRename(id=chatConversations.active) {
  clearArmedDelete('chat');
  if(chatActionsBusy())return;
  if(chatRenameTarget) {
    if(chatRenameTarget.workspaceId===currentAIWorkspace()&&chatRenameTarget.pid===currentAI()&&chatRenameTarget.id===id){chatRenameTarget.input.focus();chatRenameTarget.input.select();return;}
    cancelChatRename();
  }
  const item=chatConversations.items.find(item=>item.id===id),input=document.createElement('input');
  if(!item)return;
  const target={workspaceId:currentAIWorkspace(),pid:currentAI(),id,original:item.title,input,saving:false,composing:false};
  input.type='text';input.className='chat-conversation-title-input';input.dataset.renameTitle=id;
  input.value=item.title;input.maxLength=80;input.autocomplete='off';input.spellcheck=false;
  input.setAttribute('aria-label','对话名称');input.title='回车或移开保存 · Esc 取消';
  input.oninput=()=>input.removeAttribute('aria-invalid');
  input.oncompositionstart=()=>{target.composing=true;};
  input.oncompositionend=()=>{target.composing=false;if(document.activeElement!==input&&!chatRenameRendering)saveChatRename(target);};
  input.onkeydown=event=>{
    if(event.isComposing||target.composing||event.keyCode===229)return;
    if(event.key==='Enter'){event.preventDefault();event.stopPropagation();saveChatRename(target);}
    else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();cancelChatRename(target);}
  };
  input.onblur=()=>{if(!chatRenameRendering)saveChatRename(target);};
  chatRenameTarget=target;
  renderChatConversations({...chatConversations,history:chatHistory},false,true);
  input.focus();input.select();
}
function cancelChatRename(target=chatRenameTarget) {
  if(!target||target!==chatRenameTarget||target.saving)return;
  const focused=document.activeElement===target.input;
  chatRenameTarget=null;
  renderChatConversations({...chatConversations,history:chatHistory},false,true);
  if(focused)$('chatConversationList').querySelector('[data-chat-conversation="'+target.id+'"]').focus({preventScroll:true});
}
async function saveChatRename(target=chatRenameTarget) {
  if(!target||target!==chatRenameTarget||target.saving||target.composing||chatActionsBusy())return false;
  if(target.workspaceId!==currentAIWorkspace()||target.pid!==currentAI()||!chatConversations.items.some(item=>item.id===target.id))return false;
  const name=target.input.value.trim();
  if(!name||name===target.original){cancelChatRename(target);return true;}
  const workspaceRevision=aiWorkspaceRevision;
  target.saving=true;chatBusy=true;renderChatState(chatState);
  try {
    const state=await api.ai_rename_chat(target.pid,target.id,name,target.workspaceId);
    if(chatRenameTarget===target)chatRenameTarget=null;
    if(currentAIWorkspace()===target.workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===target.pid){
      ++chatHistoryRead;renderChatConversations(state,true,true);chatStatus('对话已改名');
    }
    return true;
  } catch(error) {
    if(chatRenameTarget===target&&currentAIWorkspace()===target.workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===target.pid) {
      target.input.setAttribute('aria-invalid','true');target.input.focus({preventScroll:true});
      chatStatus(error.message||String(error),true);
    }
    return false;
  } finally {target.saving=false;if(currentAIWorkspace()===target.workspaceId&&aiWorkspaceRevision===workspaceRevision){chatBusy=false;renderChatState(chatState);}}
}
function saveChatListView(list){
  if(!list.dataset.scope||!list.children.length)return;
  const scope=list.id+list.dataset.scope,view=chatListViews.get(scope)||{};
  view.expanded=new Set([...list.querySelectorAll('details[open]')].map(node=>node.parentElement.dataset.messageKey));
  if(list.clientHeight){
    const top=list.getBoundingClientRect().top;
    let start=0,end=list.children.length;
    while(start<end){
      const mid=(start+end)>>1;
      if(list.children[mid].getBoundingClientRect().bottom<=top)start=mid+1;
      else end=mid;
    }
    const anchor=list.children[start];
    view.top=list.scrollTop;
    view.bottom=list.scrollHeight-list.clientHeight-view.top<=3;
    view.anchor=anchor?.dataset.messageKey;
    view.offset=anchor?anchor.getBoundingClientRect().top-top:0;
  }
  chatListViews.set(scope,view);
}
function restoreChatListView(list){
  if(!list.clientHeight)return;
  delete list.dataset.restore;
  const view=chatListViews.get(list.id+list.dataset.scope);
  if(list.id==='chatMessages'&&view?.bottom!==false)list.scrollTop=list.scrollHeight;
  else if(!view?.top)list.scrollTop=0;
  else{
    const anchor=[...list.children].find(row=>row.dataset.messageKey===view.anchor);
    list.scrollTop=anchor?list.scrollTop+anchor.getBoundingClientRect().top-list.getBoundingClientRect().top-view.offset:view.top;
  }
}
// Keep the user's reading position and the actual DOM nodes for unchanged
// requests. The full scope matters even if request ids repeat across providers.
function patchChatList(list,scope,items,keyOf,patch){
  saveChatListView(list);
  const keys=items.map(keyOf),wanted=new Set(keys),previous=new Map();
  for(const row of [...list.children]){
    if(list.dataset.scope===scope&&wanted.has(row.dataset.messageKey))previous.set(row.dataset.messageKey,row);
    else row.remove();
  }
  if(!list.dataset.scope){
    const observer=new ResizeObserver(()=>{
      if(list.dataset.restore==='true')restoreChatListView(list);
    });
    observer.observe(list);
  }
  list.dataset.scope=scope;
  const view=chatListViews.get(list.id+scope);
  for(const [index,item] of items.entries()){
    const key=keys[index],old=previous.get(key),node=patch(old,item,index);
    if(node!==old){
      node.dataset.messageKey=key;
      if(view?.expanded.has(key))node.querySelector('details').open=true;
      if(old)old.replaceWith(node);
    }
    if(node!==list.children[index])list.insertBefore(node,list.children[index]||null);
  }
  if(list.clientHeight)restoreChatListView(list);
  else list.dataset.restore='true';
}
function pureChatContent(answer){
  // Even JSON-looking text in a legacy conversation is not a writeable result.
  if(!answer.structured)return {text:answer.content};
  const result=JSON.parse(answer.content);
  return {result,text:result.reply||chatOutputText(result)};
}
function pureChatAnswer(id){
  const body=document.createElement('div'),copy=document.createElement('button'),apply=document.createElement('button');
  body.className='pure-chat-text';
  copy.type='button';copy.className='text-btn pure-chat-copy';copy.textContent='复制回答';
  copy.onclick=()=>copyText(body.textContent);
  apply.type='button';apply.className='text-btn pure-chat-apply';apply.textContent='重新应用';
  apply.title='将这条回复重新填入当前画稿，不重复生图';
  apply.onclick=async()=>{
    const task=aiRequests.get(id);
    if(chatActionsBusy()||switchingImage||task?.running||task?.applying||chatConversationWorkspace!==editorAIWorkspace())return;
    if(task?.result&&!task.applied){selectAIRequest(id);return applyPendingChatResult();}
    // A deliberate replay targets the current revision, without resubmitting a paid job.
    apply.disabled=true;
    try{
      const target=captureChatTarget(),{draft:current,scene}=target;
      const source=scene?{positive:scene.positive,negative:scene.negative,characters:scene.actions}:{...current};
      source.referenceProtection=task?.protectionSource?.referenceProtection;
      const plan=planChatReplacement(apply.result,current,scene,effectiveSendFilter(),source,current.advanced_prompts_enabled,null);
      const applied=await applyChatTargetPlan(target,plan);
      if(apply.isConnected)chatStatus(applied?'已重新填入提示词':'画稿已变化，未填入');
    }catch(error){chatStatus(error.message,true);}
    finally{apply.disabled=false;}
  };
  function render(text,result){
    if(body.textContent!==text)body.textContent=text;
    copy.disabled=!text;apply.hidden=!result;apply.result=result;
  }
  return {body,copy,apply,render};
}
function renderChatHistory() {
  const list=$('chatMessages');
  const keyOf=(item,index)=>item.role+':'+(item.request_id??item.activity?.request_id??index);
  patchChatList(list,visibleChatKey(),chatHistory,keyOf,(old,item,index)=>{
    const signature=JSON.stringify([item.mode,item.structured,item.model,item.request_options||item.reasoning,item.attachments?.map(a=>a.id)]);
    if(old&&old.message===item.content&&old.signature===signature){
      if(item.role==='assistant')old.querySelector('[data-chat-delete]').dataset.chatDelete=String(index-1);
      return old;
    }
    const article=document.createElement('article');article.className='chat-message '+item.role;
    article.dataset.mode=item.mode||'prompt';
    article.dataset.requestId=item.request_id??item.activity?.request_id??String(index);
    article.message=item.content;article.signature=signature;
    if(item.role==='assistant') {
      if(item.mode==='pure_chat'){
        const {body,copy,apply,render}=pureChatAnswer(item.request_id),bar=document.createElement('div');
        const {text,result}=pureChatContent(item);
        bar.className='pure-chat-actions';bar.append('纯净对话',copy,apply);
        render(text,result);article.append(bar,body);
      }else{
        const details=document.createElement('details'),summary=document.createElement('summary'),pre=document.createElement('pre');
        const prompts=JSON.parse(item.content);
        const empty=![prompts,...prompts.characters].some(o=>o.positive.trim()||o.negative.trim());
        summary.textContent=empty?'空回复（旧记录）':'四类提示词';pre.textContent=empty?'这条记录没有生成可用提示词。':chatOutputText(prompts);
        details.append(summary,pre);article.append(details);
      }
      const remove=document.createElement('button');remove.type='button';remove.className='text-btn chat-delete';
      remove.textContent='删除';remove.title=item.mode==='pure_chat'?'删除这一轮对话':'删除这一轮提示词';remove.dataset.chatDelete=String(index-1);
      remove.disabled=chatBusy||chatLoginBusy;remove.onclick=()=>deleteChatTurn(Number(remove.dataset.chatDelete));
      article.append(remove);
      if(item.model) {
        const settings=document.createElement('small');settings.className='chat-request-settings';settings.title='本次请求设置';
        const options=item.request_options||item.reasoning,parts=[item.model];
        if(options)for(const field of currentAI()==='local_agy'?['effort']:['mode','effort','speed'])if(options[field]!==undefined)parts.push((field==='effort'?'思考 ':field==='speed'?'速度 ':'')+aiOptionLabel(field,options[field]));
        settings.textContent=parts.join(' · ');
        article.append(settings);
      }
    } else article.textContent=item.content;
    appendHistoryAttachments(article,item);
    return article;
  });
  list.hidden=!chatHistory.length;$('chatEmptyState').hidden=!!chatHistory.length;
  if(chatHistory.length&&list.dataset.restore==='true')restoreChatListView(list);
}
function renderAISettingsSummary(){
  const summary=$('aiSettingsSummary'),skills=isPureChat()?'':' · 技能 '+(aiSkills.enabled.length||'关');
  if(aiOptionsReady()&&!aiOptions.invalid){
    const {mode,effort,speed}=aiOptions.selected;
    const short=(key,value)=>value==='default'?'默认':aiOptionLabel(key,value).split(' · ')[0];
    if(currentAI()==='local_agy'){
      const thinking=aiOptions.efforts.length>1;
      summary.textContent=(thinking?'思考 '+short('effort',effort):'模型默认')+skills;
      summary.title=(thinking?'思考 '+currentAIOptionLabel('effort',effort):'此模型不区分思考档位')+skills;
      return;
    }
    summary.textContent=['思考 '+short('effort',effort),'速度 '+short('speed',speed)].join(' · ')+skills;
    summary.title=['模式 '+aiOptionLabel('mode',mode),'思考 '+aiOptionLabel('effort',effort),'速度 '+aiOptionLabel('speed',speed)].join(' · ')+skills;
  }else{
    const status=aiOptionsLoading||aiModelsLoading?'读取中…':aiOptionsSaving?'保存中…':aiOptions?.invalid?'档位失效':
      currentAI()==='chatgpt'&&!chatState.sharing?'登录 ChatGPT':currentAIModel()?'档位未就绪':'未选模型';
    summary.title=summary.textContent=status+skills;
  }
}
function renderChatState(state) {
  clearArmedDelete('chat');
  chatState=state;
  const busy=chatActionsBusy();
  document.querySelector('.chat-accounts').hidden=false;
  $('chatProfiles').innerHTML=state.profiles.map(p=>'<option value="'+escapeHTML(p.id)+'">'+escapeHTML(p.label)+'</option>').join('');
  $('chatProfiles').value=state.active||'';
  $('chatProfiles').hidden=!state.profiles.length;
  $('chatLogout').hidden=!state.connected;
  $('chatSignIn').hidden=state.connected&&state.sharing;
  $('chatPlan').hidden=!state.sharing;
  $('chatSend').disabled=!state.sharing||busy||!$('chatModel').value;
  $('chatProfiles').disabled=busy;
  $('chatAddAccount').disabled=busy;
  $('chatLogout').disabled=busy;
  renderChatSessionControls();
  $('chatFixedPrompt').disabled=busy;
  $('chatUseCurrentImage').disabled=busy;
  syncConciseUseCurrentImage();
  document.querySelectorAll('[data-chat-delete]').forEach(button=>button.disabled=busy);
  $('chatModel').disabled=busy;renderAIOptionControls();
  renderAIControls();
  renderAISettingsSummary();
  $('aiStatusClear').disabled=isAIRequestActive(selectedAIRequest());
  syncV2AIComposer();
  syncImageNamingUI();
  syncReversePromptUI();
  syncWorkflowCoreUI();
}
function setChatModelCatalog(models){
  const picker=$('chatModel');
  if(!models.length)picker.replaceChildren(new Option(chatState.sharing?'暂无可用模型':'请先登录 ChatGPT',''));
  else if(chatModels!==models)picker.replaceChildren(...models.map(model=>new Option(model.name,model.slug)));
  chatModels=models;
  if(models.some(model=>model.slug===chatState.model))picker.value=chatState.model;
  else if(models.length){picker.selectedIndex=0;chatState.model=picker.value;}
  picker.title=picker.value;
}
async function loadChatModels() {
  clearArmedDelete('chat');
  const workspaceId=currentAIWorkspace(),workspaceRevision=aiWorkspaceRevision,profileId=chatState.active,request=++aiOptionsRequest;
  aiOptions=null;aiOptionsLoading=chatState.sharing;
  if(!chatState.sharing)setChatModelCatalog([]);
  renderAIOptionChoices();renderChatState(chatState);
  if(!chatState.sharing)return true;
  try {
    const models=aiWorkspaceChatCatalogs.get(profileId)||await api.chatgpt_models(profileId);
    if(!isAIWorkspaceCurrent(workspaceId,workspaceRevision)||request!==aiOptionsRequest||currentAI()!=='chatgpt'||profileId!==chatState.active)return false;
    if(models.length)aiWorkspaceChatCatalogs.set(profileId,models);
    setChatModelCatalog(models);
    if(!await loadAIModelOptions())return false;
    if(workspaceId===currentAIWorkspace()&&workspaceRevision===aiWorkspaceRevision&&!chatModels.length)chatStatus('当前账号没有可用模型',true);
    return true;
  } finally {
    if(workspaceId===currentAIWorkspace()&&workspaceRevision===aiWorkspaceRevision&&request===aiOptionsRequest){aiOptionsLoading=false;renderAIOptionChoices();renderChatState(chatState);}
  }
}
async function connectChatGPT(newProfile=false) {
  if(chatActionsBusy())return;
  const workspaceId=currentAIWorkspace(),workspaceRevision=aiWorkspaceRevision,profileId=chatState.active;
  chatLoginBusy=true;renderChatState(chatState);
  $('chatSignIn').disabled=true;$('chatCancelLogin').hidden=false;
  chatStatus('请在浏览器中完成 ChatGPT 登录授权');
  try {
    const state=await api.chatgpt_sign_in(newProfile?null:profileId);
    aiWorkspaceChatCatalogs.delete(state.active);invalidateModelOptions('chatgpt');
    if(currentAIWorkspace()!==workspaceId||aiWorkspaceRevision!==workspaceRevision)return;
    renderChatState(state);
    if(state.sharing) {
      chatStatus('已连接 ChatGPT');
      if(state.welcome)$('chatWelcomeDialog').showModal();
      if(!await loadChatModels())return;
      if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision)await rememberAIWorkspaceSelection();
    } else chatStatus('账号已登录，尚未授权使用订阅',true);
  } catch(error) {
    if(!isAIWorkspaceCurrent(workspaceId,workspaceRevision))return;
    chatStatus(error.message||String(error),true);
    try{
      const state=await api.chatgpt_state(profileId);
      if(isAIWorkspaceCurrent(workspaceId,workspaceRevision))renderChatState(state);
    }catch(statusError){toast('账号状态读取失败：'+(statusError.message||String(statusError)),true);}
  } finally {if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision){chatLoginBusy=false;$('chatSignIn').disabled=false;$('chatCancelLogin').hidden=true;renderChatState(chatState);}}
}
async function applyChatResult(result, expectedStamp, filterSettings=effectiveSendFilter(),protectionSource=null,instructionText='') {
  if(chatEditorStamp()!==expectedStamp)return false;
  const plan=planChatReplacement(result,draft,workflowActive?workflowScene():null,filterSettings,protectionSource,advancedPromptsActive(),instructionText);
  await checkpoint('AI 自动替换前');
  if(chatEditorStamp()!==expectedStamp)return false;
  if(workflowActive) {
    const index=workflow.scenes.findIndex(s=>s.id===workflow.active);
    workflow.scenes[index]=plan.scene;
    await renderWorkflow(false);
  } else {
    draft=plan.draft;activeCharacter=Math.min(activeCharacter,Math.max(0,draft.characters.length-1));sourceIds={};
    renderDraft();renderPresets();
  }
  await flush();
  appendChatViewWarning(plan.draft,plan.viewCleanup);
  return true;
}
async function transientEditImage(source){
  // Redraw pixels on an opaque surface: never pass the original file or its metadata to the bridge.
  if(source.width*source.height>40000000)throw Error('改图底图超过 4000 万像素，请缩小后再发送');
  const image=new Image();
  image.src=source.src;
  await image.decode();
  const canvas=document.createElement('canvas');
  canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
  canvas.getContext('2d',{alpha:false}).drawImage(image,0,0);
  return canvas.toDataURL('image/png');
}
function notifyActiveFlowApplied(request){
  if(!request.context?.active_edit_context||request.workspaceId!==editorAIWorkspace())return;
  syncActiveFlow();
  const edit=request.autoGenerationReceipt?.enabled?null:aiActiveEdit();
  const next=edit&&!edit.source?'，请先选择改图底图':edit?.mode==='infill'&&!edit.paint?.coverage?'，请先涂抹蒙版':
    edit?'，可点击「'+DeskI18n.translate($('generateBtn').firstChild.nodeValue.trim())+'」':'';
  toast('AI 已更新提示词'+next);
}
async function sendChatPrompt(reverseImages=null) {
  if(chatActionsBusy())return;
  if(switchingImage){chatStatus('图片切换完成后再发送');return;}
  const chatMode=aiChatMode,pure=chatMode==='pure_chat';
  const input=$('chatInput').value,imageInformation=aiAttachments.some(usesImageInformation);
  const message=input.trim()?input:reverseImages?(reverseImages.action==='refine'?'根据示例与生成结果优化提示词。':'根据示例图反推完整提示词。')
    :imageInformation?imageInfoInstruction():'';
  if(!message.trim()){if(pure)chatStatus('请输入对话内容');$('chatInput').focus();return;}
  let request=null,failure=null,submitted=null;
  try {
    if(aiAttachmentPending.has(aiAttachmentScope().key))throw new Error('例图正在读取，请等附件显示后再发送');
    const workspaceId=currentAIWorkspace(),selection=clone(aiRequestSelection()),{pid,model,reasoning}=selection,profileId=pid==='chatgpt'?chatState.active:null;
    const filterSettings=effectiveSendFilter(sendFilter);
    const editSource=!reverseImages&&aiOptions.image_input!==false&&$('aiUseEditSourceToggle').checked?aiActiveEdit()?.source:null;
    const usePreview=!reverseImages&&!editSource&&$('chatUseCurrentImage').checked;
    if(usePreview&&!selected)throw new Error('请先选择要参考的图片');
    if(usePreview&&selected.missing)throw new Error('当前图片文件缺失，请重新选择图片');
    const imageId=usePreview?selected.id:editSource?.id??null;
    if(aiOptions.image_input===false&&(imageId||reverseImages||aiAttachments.some(sendsImagePixels)))
      throw new Error('当前模型不支持图片，请选仅图片信息、换看图模型或移除图片；输入和附件已保留');
    const cid=chatConversations.active,attachmentIds=aiAttachments.map(a=>a.id),inputRevision=chatInputRevision;
    const sentDraftKey=chatDraftKey(workspaceId,pid,cid),cards=chatReferenceDrafts.get(sentDraftKey)||[];
    const enabled=advancedPromptsActive(),skills=pure?null:aiSkillSelection();
    const target=captureChatTarget(),budgetDraft=clone(target.draft),context=chatContext(enabled);
    const protectionSource=workflowActive?clone({positive:workflowScene().positive,negative:workflowScene().negative,characters:workflowScene().actions}):clone(draft);
    if(chatMode==='strict')protectionSource.strictTurn=true;
    const imageModes=Object.fromEntries(aiAttachments.filter(a=>a.image_info&&!a.referenceId).map(a=>[a.id,a.mode]));
    const references=referenceSnapshots(cards,context,budgetDraft,filterSettings,message);
    request=beginAIRequest(selection,pure?'pure_chat':'prompt',{workspaceId,cid,target,profileId,chat_mode:chatMode,filterSettings,protectionSource,context,budgetDraft,attachmentIds,imageId,message,instructionText:message,reverseImages,skills,references,imageInformation});
    stashChatConversationDraft();
    submitted={scope:aiAttachmentScope(),cards,files:aiAttachments,inputRevision};
    if(cards.length||attachmentIds.length){
      // Detach this exact submission before the first await. New references belong to the next turn.
      chatReferenceDrafts.delete(sentDraftKey);
      updateAIAttachments(submitted.scope,()=>[]);
    }
    if(workspaceId==='draft')void rememberAIWorkspaceSelection().catch(error=>toast('AI 设置未保存：'+(error.message||String(error)),true));
    if(!pure)void rememberSentAIInstruction(message).catch(error=>toast('指令历史未保存：'+(error.message||String(error)),true));
    const visible=!chatPendingRestore&&aiAttachmentScope().key===sentDraftKey;
    if((!visible||chatInputRevision===inputRevision)&&chatInputDrafts.get(sentDraftKey)?.trim()===message.trim()){
      chatInputDrafts.delete(sentDraftKey);chatEditedDrafts.delete(sentDraftKey);
    }
    if(chatAttachmentDrafts.has(sentDraftKey)){
      const remaining=chatAttachmentDrafts.get(sentDraftKey).filter(a=>!attachmentIds.includes(a.id));
      if(remaining.length)chatAttachmentDrafts.set(sentDraftKey,remaining);else chatAttachmentDrafts.delete(sentDraftKey);
    }
    if(visible){
      if(chatInputRevision===inputRevision&&$('chatInput').value.trim()===message.trim())$('chatInput').value='';
      aiAttachments=aiAttachments.filter(a=>!attachmentIds.includes(a.id));renderAIAttachments();chatStatus('正在发送…');
    }
    try{
      const pending=flushDirtyDraft();
      if(pending&&await pending===false)toast('画稿未保存，已按发送时的快照请求 AI',true);
    }catch(error){toast('画稿未保存，已按发送时的快照请求 AI：'+(error.message||String(error)),true);}
    const transient=editSource&&!imageId?await transientEditImage(editSource):null;
    if(request.conversationDeleted)throw Error('原对话已删除，未发送');
    request.dispatched=true;
    if(pid==='local_agy')renderAgyStop();
    const reply=await api.ai_ask(pid,message,model,context,reasoning,attachmentIds,request.id,imageId,budgetDraft,filterSettings,cid,profileId,workspaceId,reverseImages,skills,references,imageModes,pure,chatMode,transient);
    if(pure&&(reply.workspace_id!==workspaceId||reply.request_id!==request.id||reply.mode!==request.operation))
      throw new Error('AI 回复与发送任务不匹配，未填入');
    submitted=null;
    request.conversationDeleted||=reply.conversation_deleted;
    if(references.length&&!Array.isArray(reply.reference_protection))throw new Error('缺少引用资料保护信息，未填入');
    if(references.length)protectionSource.referenceProtection=reply.reference_protection;
    else if(imageInformation)protectionSource.referenceProtection=[];
    request.result=reply.prompts;
    if(pure)request.text=reply.prompts.reply||chatOutputText(reply.prompts);
    request.applying=true;
    try{
      const applied=await applyChatTargetResult(reply.prompts,target,filterSettings,protectionSource,request);
      if(applied)notifyActiveFlowApplied(request);
      const message=applied?(target.kind==='image'?'已保存到 AI 编辑版':'已填入对应任务'):'原任务已编辑，结果已保留';
      await recordAIApply(request,applied,message);
    }finally{
      request.applying=false;
      if(!request.conversationDeleted&&!chatPendingRestore&&currentAIWorkspace()===workspaceId&&currentAI()===pid&&chatConversations.active===cid)
        void refreshChatConversations().catch(error=>toast('对话记录刷新失败：'+(error.message||String(error)),true));
    }
    if(aiSelectedRequestId===request.id&&!request.activity.auto_generation)chatStatus(request.message,false,request.viewCleanup||null);
  }catch(error){
    failure=error;
    if(request){
      request.error=error;request.message=error.message||String(error);
      if(request.result&&!request.applied)await recordAIApply(request,false,request.message);
    }
    if(!request||aiSelectedRequestId===request.id)chatStatus(error.message||String(error),true);
    // Return the recovery promise without awaiting it here: finally must release
    // the task even when the bridge cannot confirm ownership of a file.
    if(submitted)return restoreFailedChatInput(request,submitted,input)
      .catch(recovery=>toast('恢复附件失败：'+(recovery.message||String(recovery)),true));
  }finally{
    try{if(request)await endAIRequest(request,failure);}
    finally{renderChatState(chatState);}
  }
}
async function restoreFailedChatInput(request,{scope,cards,files,inputRevision},input){
  const key=scope.key;
  if(!request.conversationDeleted){
    if(quicktagAIScope()===key){
      if(chatInputRevision===inputRevision&&!$('chatInput').value)$('chatInput').value=input;
    }else if(!chatInputDrafts.get(key)&&!chatEditedDrafts.has(key))chatInputDrafts.set(key,input);
  }
  // A failed RPC may have consumed the files before losing its reply.
  const valid=new Set(files.length?await api.ai_pending_attachment_ids(...scope.workspace):[]);
  const pending=files.filter(file=>valid.has(file.id));
  if(request.conversationDeleted){
    await Promise.all(pending.map(file=>api.ai_remove_attachment(file.id,...scope.workspace)));
    return;
  }
  for(const card of cards)if(card.attachment&&!valid.has(card.attachment.id)){
    card.attachment=null;card.imageNotice='例图已失效，请重新添加';
  }
  if(cards.length)chatReferenceDrafts.set(key,[...cards,...(chatReferenceDrafts.get(key)||[])]);
  updateAIAttachments(scope,items=>[...pending,...items]);
}
async function deleteChatTurn(index) {
  if(chatActionsBusy())return;
  const workspaceId=currentAIWorkspace(),workspaceRevision=aiWorkspaceRevision,pid=currentAI(),cid=chatConversations.active;
  const assistant=chatHistory[index+1];
  if(assistant?.role!=='assistant')return;
  const removed=assistant.request_id??assistant.activity?.request_id;
  chatBusy=true;renderChatState(chatState);
  try {
    const history=await api.ai_delete_turn(pid,index,cid,workspaceId);
    if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===pid&&chatConversations.active===cid){chatHistory=history;renderChatHistory();}
    if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===pid&&chatConversations.active===cid)await refreshChatConversations(false);
    const task=aiRequests.get(removed);
    if(task?.operation==='pure_chat'){
      task.cleared=true;aiRequests.delete(removed);
      if(aiSelectedRequestId===removed)selectCurrentAIRequest();else renderAIRequests();
    }else if(task){task.result=null;renderAIRequests();}
    if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===pid&&chatConversations.active===cid)chatStatus('已删除');
  } catch(error) {if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===pid&&chatConversations.active===cid)chatStatus(error.message||String(error),true);}
  finally {if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision){chatBusy=false;renderChatState(chatState);}}
}
async function applyPendingChatResult() {
  const task=selectedAIRequest();
  if(!task?.result||!['prompt','pure_chat'].includes(task.operation)||task.applying||task.running)return;
  task.applying=true;
  try {
    renderAIRequests();
    const plan=planChatReplacement(task.result,task.target.draft,task.target.scene,task.filterSettings,task.protectionSource,task.target.draft.advanced_prompts_enabled,task.operation==='pure_chat'?null:task.instructionText||'');
    task.viewCleanup=plan.viewCleanup;
    const applied=await applyChatTargetPlan(task.target,plan,task);
    if(applied)notifyActiveFlowApplied(task);
    if(applied&&localChatTarget(task.target)&&aiSelectedRequestId===task.id)appendChatViewWarning(plan.draft,plan.viewCleanup);
    const message=applied?'已填入对应任务':'原任务已编辑，结果已保留';
    await recordAIApply(task,applied,message);
    if(aiSelectedRequestId===task.id)chatStatus(message);
  } catch(error) {
    if(!task.applied)await recordAIApply(task,false,error.message||String(error));
    if(aiSelectedRequestId===task.id)chatStatus(error.message||String(error),true);
  }
  finally {task.applying=false;renderAIRequests();}
}
let instructionMode, instructionDrafts;
function showInstructionMode(mode){
  instructionMode=mode;
  for(const button of $('chatFixedPromptMode').children){
    const selected=button.dataset.instructionMode===mode;
    button.classList.toggle('active',selected);
    button.setAttribute('aria-pressed',String(selected));
  }
  $('chatFixedPromptText').value=instructionDrafts[mode];
  $('chatFixedPromptStatus').textContent='';
}
async function openChatInstructions() {
  try {
    const settings=await api.ai_instructions();
    instructionDrafts={prompt:settings.prompt,strict:settings.strict_prompt};
    showInstructionMode(aiChatMode==='strict'?'strict':'prompt');
    $('chatFixedPromptDialog').showModal();
  } catch(error) {chatStatus(error.message||String(error),true);}
}
async function saveChatInstructions(reset=false) {
  const mode=instructionMode,key=mode==='strict'?'strict_prompt':'prompt';
  const controls=[$('chatFixedPromptText'),$('chatFixedPromptSave'),$('chatFixedPromptReset'),$('chatFixedPromptClose'),...$('chatFixedPromptMode').children];
  controls.forEach(control=>control.disabled=true);
  try {
    const settings=reset?await api.ai_reset_instructions(mode):await api.ai_save_instructions($('chatFixedPromptText').value,mode);
    $('chatFixedPromptText').value=instructionDrafts[mode]=settings[key];
    chatState[key]=settings[key];
    $('chatFixedPromptStatus').classList.remove('error');
    $('chatFixedPromptStatus').textContent=reset?'已恢复默认并保存':'已保存';
  } catch(error) {
    $('chatFixedPromptStatus').classList.add('error');
    $('chatFixedPromptStatus').textContent=error.message||String(error);
  } finally {controls.forEach(control=>control.disabled=false);}
}
function chooseChatModel(next,recent){
  if(chatActionsBusy()||aiQuickApplying)return;
  const picker=$('chatModel'),confirmed=aiOptions,model=confirmed?.model||chatState.model;
  const workspaceId=currentAIWorkspace(),revision=aiWorkspaceRevision,profileId=chatState.active;
  const current=()=>isAIWorkspaceCurrent(workspaceId,revision)&&currentAI()==='chatgpt'&&chatState.active===profileId&&picker.value===next;
  picker.value=next;picker.title=next;
  return trackAIModelChange((async()=>{
    if(await loadAIModelOptions(recent)&&current()&&await commitAIModelOptions())return;
    if(current()){
      picker.value=model;picker.title=model;aiOptions=confirmed;
      renderAIOptionChoices();renderChatState(chatState);
    }
  })());
}
function bindChatEvents(){
  for(const id of ['aiRequestInputCopy','concisePromptContext']){
    const button=document.createElement('button');
    button.type='button';button.className='quiet';button.hidden=true;
    $(id).after(button);agyStopButtons.push(button);
  }
  new MutationObserver(()=>{
    $('leftStoryTab').disabled=!workflowActive;
    if(!workflowActive&&chatLeftTab==='story')showLeftPanel('chat');
  }).observe(document.body,{attributes:true,attributeFilter:['class']});
  $('chatInput').addEventListener('keydown',event=>{
    if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)&&!event.isComposing){
      event.preventDefault();event.stopPropagation();
      if(!event.repeat)sendChatPrompt();
    }
  });
  $('chatDeleteDialog').addEventListener('cancel',event=>{if(chatBusy)event.preventDefault();});
  $('chatDeleteDialog').addEventListener('close',()=>{chatDeleteTarget=null;});
}
async function bindChatGPT() {
  bindChatDraftInput();
  if(!agyStopButtons.length)bindChatEvents();
  $('chatConversationToggle').onclick=()=>setChatConversationListOpen($('chatConversationList').hidden);
  const [state,mode]=await Promise.all([api.chatgpt_status?api.chatgpt_status():api.chatgpt_state(),api.ai_chat_mode()]);
  aiChatMode=mode;renderAIChatMode();
  if(chatPendingRestore&&isPureChat())preparePendingChatInput(true);
  for(const button of $('aiChatMode').children)button.onclick=()=>switchAIChatMode(button.dataset.chatMode);
  renderChatState(state);showLeftPanel(chatLeftTab);
  for(const button of document.querySelectorAll('[data-left-tab]'))button.onclick=()=>showLeftPanel(button.dataset.leftTab);
  $('leftStoryTab').disabled=!workflowActive;
  $('chatSignIn').onclick=()=>connectChatGPT();
  $('chatAddAccount').onclick=()=>connectChatGPT(true);
  const accountError=error=>toast('ChatGPT 账号操作失败：'+(error.message||String(error)),true);
  $('chatCancelLogin').onclick=()=>api.chatgpt_cancel_login().catch(accountError);
  $('chatProfiles').onchange=()=>trackAIModelChange((async()=>{
    const workspaceId=currentAIWorkspace(),revision=aiWorkspaceRevision,profileId=$('chatProfiles').value;
    const previous={state:chatState,models:chatModels,options:aiOptions};
    let saved=false;
    chatLoginBusy=true;renderChatState(chatState);
    try{
      const state=await api.chatgpt_state(profileId);
      if(!isAIWorkspaceCurrent(workspaceId,revision))return;
      renderChatState(state);
      if(!await loadChatModels()||!isAIWorkspaceCurrent(workspaceId,revision))return;
      await rememberAIWorkspaceSelection();
      saved=true;
      if(isAIWorkspaceCurrent(workspaceId,revision))chatStatus(chatState.connected?'已切换 ChatGPT 账号':'请登录该账号');
    }catch(error){
      if(isAIWorkspaceCurrent(workspaceId,revision))chatStatus(error.message,true);
    }finally{
      if(isAIWorkspaceCurrent(workspaceId,revision)){
        if(!saved){chatState=previous.state;setChatModelCatalog(previous.models);aiOptions=previous.options;renderAIOptionChoices();}
        chatLoginBusy=false;renderChatState(chatState);
      }
    }
  })());
  $('chatLogout').onclick=async()=>{
    const workspaceId=currentAIWorkspace(),revision=aiWorkspaceRevision,profileId=chatState.active;
    try{
      const state=await api.chatgpt_sign_out(profileId);
      aiWorkspaceChatCatalogs.delete(profileId);invalidateModelOptions('chatgpt');
      if(currentAIWorkspace()!==workspaceId||aiWorkspaceRevision!==revision||chatState.active!==profileId)return;
      aiOptions=null;setChatModelCatalog([]);renderAIOptionChoices();renderChatState(state);chatStatus('已退出 ChatGPT');
      await rememberAIWorkspaceSelection();
    }catch(error){accountError(error);}
  };
  $('chatManageUsage').onclick=$('chatWelcomeUsage').onclick=()=>api.chatgpt_usage().catch(accountError);
  $('chatWelcomeOk').onclick=async()=>{
    const workspaceId=currentAIWorkspace(),revision=aiWorkspaceRevision,profileId=chatState.active;
    try{
      await api.chatgpt_welcome_seen(profileId);
      if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===revision&&chatState.active===profileId)$('chatWelcomeDialog').close();
    }catch(error){accountError(error);}
  };
  $('chatModel').onchange=()=>chooseChatModel($('chatModel').value);
  $('chatReasoningMode').onchange=saveAIModelOptions;
  $('chatReasoningEffort').onchange=saveAIModelOptions;
  $('chatSpeed').onchange=saveAIModelOptions;
  $('chatSend').onclick=()=>sendChatPrompt();
  $('chatNew').onpointerdown=keepChatRenameFocus;
  $('chatNew').onclick=()=>changeChatConversation();
  for(const id of ['chatNewReplaceOldToggle','conciseChatNewReplaceOldToggle'])$(id).onclick=toggleChatNewReplaceOld;
  $('conciseChatPicker').onchange=()=>changeChatConversation($('conciseChatPicker').value);
  $('conciseChatNew').onpointerdown=keepChatRenameFocus;
  $('conciseChatNew').onclick=()=>changeChatConversation();
  $('conciseChatDelete').onpointerdown=keepChatRenameFocus;
  $('conciseChatDelete').onclick=()=>deleteChatConversationDirect();
  $('chatRename').onclick=()=>{setChatConversationListOpen(true);openChatRename();};
  $('chatDeleteConfirm').onclick=confirmChatDelete;
  $('chatDeleteCancel').onclick=()=>$('chatDeleteDialog').close();
  $('chatFixedPrompt').onclick=openChatInstructions;
  for(const button of $('chatFixedPromptMode').children)button.onclick=()=>{
    instructionDrafts[instructionMode]=$('chatFixedPromptText').value;
    showInstructionMode(button.dataset.instructionMode);
  };
  $('chatFixedPromptDialog').oncancel=e=>{if($('chatFixedPromptSave').disabled)e.preventDefault();};
  $('chatFixedPromptSave').onclick=()=>saveChatInstructions();
  $('chatFixedPromptReset').onclick=()=>saveChatInstructions(true);
  $('chatFixedPromptCopy').onclick=()=>copyText($('chatFixedPromptText').value);
  $('chatFixedPromptClose').onclick=()=>$('chatFixedPromptDialog').close();
  $('chatManualApply').onclick=applyPendingChatResult;
  await bindAIIntegrations(true);
}

function aiReviewWorkspaceContext(){
  const context=clone(chatContext(true));
  context.associated_history=currentAIWorkspace()===editorAIWorkspace()?chatHistory.filter(item=>item.mode!=='pure_chat').map(item=>({role:item.role,content:item.content})):[];
  return context;
}

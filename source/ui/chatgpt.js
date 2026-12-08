'use strict';
let chatState, chatBusy=false, chatLoginBusy=false, chatPending=null, chatPendingFilter=null;
let chatEditorRevision=0;
let aiNewChatReplaceOldEnabled=false;
let chatHistory=[], chatLeftTab='chat', chatModels=[];
let chatConversations={active:'',items:[]},chatRenameTarget=null,chatDeleteTarget=null;
let chatConversationProvider='',chatConversationWorkspace='',chatRenameRendering=false,chatRefreshEpoch=0;
const chatInputDrafts=new Map(),chatAttachmentDrafts=new Map();
const CHAT_EFFORT_LABELS={default:'接口默认',none:'关闭',minimal:'最低',low:'低',medium:'中',high:'高',xhigh:'极高',max:'Max',ultra:'Ultra'};

function chatContext(enabled=advancedPromptsActive()) {
  const full=clone(currentCoreReviewDraft()), scene=workflowActive?clone(workflowScene()):null;
  ensurePromptCores(full);
  const fields=owner=>({positive:owner.positive,negative:owner.negative});
  const core=owner=>enabled?clone(owner.core):emptyPromptCore();
  const blocks=owner=>Object.fromEntries(['positive','negative'].map(side=>[side,activePromptChunks(owner,side).map(c=>c.text).filter(t=>t.trim()).join(',\n')]));
  return {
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
function planChatReplacement(result, current, scene=null, filterSettings=effectiveSendFilter(),protectionSource=null,enabled=advancedPromptsActive()) {
  if(!result||typeof result.positive!=='string'||typeof result.negative!=='string'||!Array.isArray(result.characters))throw new Error('回复格式不完整，未替换');
  const owners=scene?scene.basis.characters:current.characters;
  if(scene&&result.characters.length!==owners.length)throw new Error('分镜中请先通过管理角色添加或移除人物，未替换');
  if(result.characters.length>(current.model.startsWith('nai-diffusion-5-')?22:6))throw new Error('回复人物超过当前模型数量限制');
  const source=protectionSource||(scene?{positive:scene.positive,negative:scene.negative,characters:scene.actions}:current);
  result=restoreOutboundResult(result,source,filterSettings,scene?scene.basis:current);
  if(scene&&result.characters.some((c,i)=>c.source_index!==i))throw new Error('分镜中请先通过管理角色添加或移除人物，未替换');
  const validate=proposed=>{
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
    const combined={...clone(current),core:clone(next.basis.core),
      positive:joinPrompts(next.basis.positive,next.positive),negative:joinPrompts(next.basis.negative,next.negative),
      characters:next.basis.characters.map((c,i)=>({...clone(c),positive:joinPrompts(c.positive,next.actions[i].positive),negative:joinPrompts(c.negative,next.actions[i].negative)}))};
    validate(combined);
    return {scene:next,draft:combined};
  }
  const next=clone(current);
  next.characters=result.characters.map(c=>({...clone(c.source_index===null?newPromptCharacter(c.name):current.characters[c.source_index]),name:c.name}));
  ensurePromptCores(next);
  applyChatCore(next,result.core,current,'scene',filterSettings,enabled);
  result.characters.forEach((c,i)=>applyChatCore(next.characters[i],c.core,c.source_index===null?{core:emptyPromptCore()}:current.characters[c.source_index],'character',characterFilterSettings(filterSettings,c.source_index??owners.length+i),enabled));
  for(const [index,owner] of [next,...next.characters].entries()){
    const output=index?result.characters[index-1]:result;
    for(const side of ['positive','negative'])setOrdinaryPromptText(owner,owner,side,chatOrdinaryPromptText(output,owner,side,enabled),enabled);
    cleanOwnerVariables(owner,enabled);
  }
  validate(next);
  return {draft:next};
}
function showLeftPanel(tab) {
  chatLeftTab=tab;
  $('leftSidebar').dataset.tab=tab;
  document.querySelectorAll('[data-left-tab]').forEach(button=>{
    const active=button.dataset.leftTab===tab;
    button.classList.toggle('active',active);button.setAttribute('aria-selected',String(active));
  });
}
function bindChatNewReplaceOld(enabled=false) {
  aiNewChatReplaceOldEnabled=enabled;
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
function appendChatViewWarning(next) {
  const conflicts=detectPromptViewConflicts(next);
  if(conflicts.length&&!$('chatStatus').textContent.includes('机位冲突')){
    $('chatStatus').textContent+=' · 机位冲突 '+conflicts.length+' 处（提示词检查可查看，不阻断）';
    $('chatStatus').title=conflicts.map(formatPromptViewConflict).join('\n');
  }
}
function chatStatus(text,error=false) {
  $('chatStatus').textContent=text;$('chatStatus').title='';$('chatStatus').classList.toggle('error',error);
  if(!error&&draft&&/已填入|已保存到 AI 编辑版/.test(text))appendChatViewWarning(currentCoreReviewDraft());
}
function chatOutputText(result) {
  const coreText=(owner,name)=>owner.core?['positive','negative'].filter(side=>typeof owner.core[side]==='string').map(side=>'【'+name+'核心 · '+(side==='positive'?'正面':'负面')+(owner.core[side+'_locked']?' · 已锁定':'')+'】\n'+owner.core[side]):[];
  return ['【画面正面】\n'+result.positive,'【画面负面】\n'+result.negative,...coreText(result,'画风'),
    ...result.characters.flatMap(c=>['【'+c.name+' · 人物正面】\n'+c.positive+'\n\n【'+c.name+' · 人物负面】\n'+c.negative,...coreText(c,c.name+' · ')])].join('\n\n');
}
function chatActionsBusy() {
  return chatBusy||chatLoginBusy||aiSelecting||aiModelSaving||aiModelsLoading||aiOptionsLoading||aiOptionsSaving||imagePromptVersionBusy;
}
function renderChatSessionControls() {
  const busy=chatActionsBusy();
  $('chatConversationList').querySelectorAll('button').forEach(button=>button.disabled=busy);
  $('chatNew').disabled=busy;
  $('conciseChatPicker').disabled=busy||!chatConversations.active;
  $('conciseChatNew').disabled=busy;
  $('conciseChatDelete').disabled=busy||!chatConversations.active;
  $('chatRename').disabled=busy||!chatConversations.active;
  if(chatRenameTarget)chatRenameTarget.input.readOnly=busy;
}
function renderChatTaskCounts() {
  const running=new Map();
  for(const task of aiRequests.values())if(task.workspaceId===chatConversationWorkspace&&task.pid===chatConversationProvider&&task.running)running.set(task.cid,(running.get(task.cid)||0)+1);
  for(const count of $('chatConversationList').querySelectorAll('[data-chat-conversation-count]')){
    const tasks=running.get(count.dataset.chatConversationCount)||0,turns=Number(count.dataset.turns);
    count.textContent=(turns?turns+' 轮':tasks?'':'空白')+(tasks?(turns?' · ':'')+tasks+' 进行中':'');
  }
  const picker=$('conciseChatPicker');
  for(const [index,item] of chatConversations.items.entries()){
    if(index===picker.options.length)picker.add(new Option());
    const option=picker.options[index],tasks=running.get(item.id)||0;
    option.value=item.id;option.textContent=item.title+(tasks?' · '+tasks+' 进行中':'');
  }
  while(picker.options.length>chatConversations.items.length)picker.remove(picker.options.length-1);
  picker.value=chatConversations.active;
  picker.title=picker.selectedOptions[0]?.textContent||'切换 AI 对话窗口';
}
function chatDraftKey(workspaceId,pid,cid){return JSON.stringify([workspaceId,pid,cid]);}
function stashChatConversationDraft(){
  clearArmedDelete('chat');
  if(!chatConversationWorkspace||!chatConversationProvider||!chatConversations.active)return;
  const key=chatDraftKey(chatConversationWorkspace,chatConversationProvider,chatConversations.active);
  chatInputDrafts.set(key,$('chatInput').value);
  chatAttachmentDrafts.set(key,[...aiAttachments]);
}
function setChatConversationListOpen(open) {
  $('chatConversationList').hidden=!open;
  $('chatConversationToggle').setAttribute('aria-expanded',String(open));
}
function renderChatConversations(state,replaceHistory=true,preserveScroll=false) {
  clearArmedDelete('chat');
  const workspaceId=currentAIWorkspace(),pid=currentAI(),changed=chatConversationWorkspace!==workspaceId||chatConversationProvider!==pid||chatConversations.active!==state.active;
  if(changed)++chatRefreshEpoch;
  if(replaceHistory&&changed) {
    if(chatConversationWorkspace===workspaceId)stashChatConversationDraft();
    const key=chatDraftKey(workspaceId,pid,state.active);
    $('chatInput').value=chatInputDrafts.get(key)||'';
    aiAttachments=[...(chatAttachmentDrafts.get(key)||[])];renderAIAttachments();
  }
  if(chatRenameTarget&&(chatRenameTarget.workspaceId!==workspaceId||chatRenameTarget.pid!==pid||!state.items.some(item=>item.id===chatRenameTarget.id)))chatRenameTarget=null;
  const editing=chatRenameTarget,refocus=editing&&document.activeElement===editing.input;
  const selection=refocus?[editing.input.selectionStart,editing.input.selectionEnd]:null;
  chatConversationProvider=pid;chatConversationWorkspace=workspaceId;
  chatConversations={active:state.active,items:state.items};
  const list=$('chatConversationList'),scrollTop=list.scrollTop;chatRenameRendering=true;list.replaceChildren();
  for(const item of state.items) {
    const row=document.createElement('div'),button=document.createElement('button'),title=document.createElement('span'),count=document.createElement('span'),remove=document.createElement('button'),rename=document.createElement('button');
    row.className='chat-conversation-row';row.classList.toggle('active',item.id===state.active);
    button.type='button';button.className='chat-conversation-item';button.dataset.chatConversation=item.id;
    button.classList.toggle('active',item.id===state.active);button.setAttribute('aria-current',item.id===state.active?'true':'false');
    button.title=item.title;button.onpointerdown=keepChatRenameFocus;button.onclick=async()=>{await changeChatConversation(item.id);if(chatConversations.active===item.id)setChatConversationListOpen(false);};
    title.className='chat-conversation-name';title.textContent=item.title;
    count.className='chat-conversation-count';count.dataset.chatConversationCount=item.id;count.dataset.turns=String(item.turns);
    rename.type='button';rename.className='text-btn chat-conversation-rename';rename.dataset.renameConversation=item.id;
    rename.textContent='改名';rename.title='重命名对话';rename.setAttribute('aria-label','重命名对话：'+item.title);
    rename.onclick=()=>openChatRename(item.id);
    remove.type='button';remove.className='chat-conversation-delete chat-conversation-remove';remove.dataset.deleteConversation=item.id;
    remove.title='删除对话';remove.setAttribute('aria-label','删除对话：'+item.title);
    remove.textContent='×';remove.setAttribute('aria-pressed','false');
    remove.onclick=()=>{
      if(chatActionsBusy())return;
      const target={workspaceId:currentAIWorkspace(),pid:currentAI(),id:item.id};
      if(armDeleteButton(remove,'chat',JSON.stringify(target),null,'再点一次 × 确认删除'))return executeChatDelete(target);
    };
    button.append(title,count);
    if(editing&&editing.id===item.id) {
      row.classList.add('renaming');
      editing.input.setAttribute('aria-current',item.id===state.active?'true':'false');
      row.append(editing.input,rename,remove);
    } else row.append(button,rename,remove);
    list.append(row);
  }
  chatRenameRendering=false;
  if(refocus){editing.input.focus({preventScroll:true});editing.input.setSelectionRange(...selection);}
  const currentTitle=state.items.find(item=>item.id===state.active).title;
  $('chatConversationTitle').textContent=currentTitle;
  $('chatCurrentConversationLabel').textContent=currentTitle;
  $('chatConversationToggle').title='切换对话 · '+state.items.length+' 段';
  list.scrollTop=editing||preserveScroll?scrollTop:list.querySelector('[aria-current="true"]').offsetTop;
  if(replaceHistory){chatHistory=state.history;renderChatHistory();}
  renderChatSessionControls();renderChatTaskCounts();
  if(typeof renderConcisePromptFeed==='function')renderConcisePromptFeed();
}
async function refreshChatConversations(replaceHistory=true) {
  const workspaceId=currentAIWorkspace(),pid=currentAI(),cid=chatConversations.active,epoch=++chatRefreshEpoch,state=await api.ai_conversations(pid,workspaceId);
  if(currentAIWorkspace()===workspaceId&&currentAI()===pid&&chatConversations.active===cid&&epoch===chatRefreshEpoch)renderChatConversations(state,replaceHistory);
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
  const hasRunning=()=>[...aiRequests.values()].some(task=>task.workspaceId===previous.workspaceId&&task.pid===previous.pid&&task.cid===previous.id&&(task.running||task.applying));
  const wasRunning=hasRunning();
  chatBusy=true;renderChatState(chatState);
  try {
    const state=id===null?await api.ai_new_chat(pid,workspaceId):await api.ai_select_chat(pid,id,workspaceId);
    if(currentAIWorkspace()!==workspaceId||aiWorkspaceRevision!==workspaceRevision||currentAI()!==pid)return;
    renderChatConversations(state);await clearChatTransient();
    if(currentAIWorkspace()!==workspaceId||aiWorkspaceRevision!==workspaceRevision||currentAI()!==pid)return;
    if(replaceOld&&previous.id&&state.active!==previous.id&&chatConversations.active===state.active){
      if(wasRunning||hasRunning()){
        chatStatus('已新开窗口，旧窗口仍有任务进行中暂未删除');
      }else{
        const remaining=await api.ai_delete_chat(previous.pid,previous.id,previous.workspaceId);
        const key=chatDraftKey(previous.workspaceId,previous.pid,previous.id);
        chatInputDrafts.delete(key);chatAttachmentDrafts.delete(key);
        if(currentAIWorkspace()!==workspaceId||aiWorkspaceRevision!==workspaceRevision||currentAI()!==pid)return;
        renderChatConversations(remaining,false);await clearChatTransient();
        chatStatus('已新开窗口并移除旧窗口');
      }
    }else chatStatus(id===null?'已新建对话，旧记录已保留':'已切换对话');
  } catch(error) {if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===pid)chatStatus(error.message||String(error),true);}
  finally {if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision){chatBusy=false;renderChatState(chatState);}}
}
function openChatDelete(id) {
  if(chatActionsBusy())return;
  const item=chatConversations.items.find(item=>item.id===id);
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
  chatBusy=true;renderChatState(chatState);$('chatDeleteConfirm').disabled=true;$('chatDeleteCancel').disabled=true;
  try {
    const state=await api.ai_delete_chat(target.pid,target.id,target.workspaceId);
    if(currentAIWorkspace()===target.workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===target.pid) {
      renderChatConversations(state,active);
    }
    const key=chatDraftKey(target.workspaceId,target.pid,target.id),attachments=chatAttachmentDrafts.get(key)||[];
    chatInputDrafts.delete(key);chatAttachmentDrafts.delete(key);
    // Keep request lifecycles intact; the concise feed only shows the active cid.
    for(const item of attachments)await api.ai_remove_attachment(item.id);
    if(chatDeleteTarget===target)$('chatDeleteDialog').close();
    if(currentAIWorkspace()===target.workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===target.pid&&active)await clearChatTransient();
    if(currentAIWorkspace()===target.workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===target.pid)chatStatus('已删除对话');
  } catch(error) {if(currentAIWorkspace()!==target.workspaceId||aiWorkspaceRevision!==workspaceRevision||currentAI()!==target.pid)return;if($('chatDeleteDialog').open)$('chatDeleteStatus').textContent=error.message||String(error);else chatStatus(error.message||String(error),true);}
  finally {if(currentAIWorkspace()===target.workspaceId&&aiWorkspaceRevision===workspaceRevision){chatBusy=false;$('chatDeleteConfirm').disabled=false;$('chatDeleteCancel').disabled=false;renderChatState(chatState);}}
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
    if(currentAIWorkspace()===target.workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===target.pid){renderChatConversations(state,false,true);chatStatus('对话已改名');}
    return true;
  } catch(error) {
    if(chatRenameTarget===target&&currentAIWorkspace()===target.workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===target.pid) {
      target.input.setAttribute('aria-invalid','true');target.input.focus({preventScroll:true});
      chatStatus(error.message||String(error),true);
    }
    return false;
  } finally {target.saving=false;if(currentAIWorkspace()===target.workspaceId&&aiWorkspaceRevision===workspaceRevision){chatBusy=false;renderChatState(chatState);}}
}
function renderChatHistory() {
  const list=$('chatMessages');list.replaceChildren();
  list.hidden=!chatHistory.length;$('chatEmptyState').hidden=!!chatHistory.length;
  for(const [index,item] of chatHistory.entries()) {
    const article=document.createElement('article');article.className='chat-message '+item.role;
    if(item.role==='assistant') {
      const details=document.createElement('details'),summary=document.createElement('summary'),pre=document.createElement('pre');
      const prompts=JSON.parse(item.content);
      const empty=![prompts,...prompts.characters].some(o=>o.positive.trim()||o.negative.trim());
      summary.textContent=empty?'空回复（旧记录）':'四类提示词';pre.textContent=empty?'这条记录没有生成可用提示词。':chatOutputText(prompts);
      const remove=document.createElement('button');remove.type='button';remove.className='text-btn chat-delete';
      remove.textContent='删除';remove.title='删除这一轮提示词';remove.dataset.chatDelete=String(index-1);
      remove.disabled=chatBusy||chatLoginBusy;remove.onclick=()=>deleteChatTurn(index-1);
      details.append(summary,pre);article.append(details,remove);
      if(item.model) {
        const settings=document.createElement('small');settings.className='chat-request-settings';settings.title='本次请求设置';
        const options=item.request_options||item.reasoning,parts=[item.model];
        if(options)for(const field of ['mode','effort','speed'])if(options[field]!==undefined)parts.push((field==='effort'?'思考 ':field==='speed'?'速度 ':'')+aiOptionLabel(field,options[field]));
        settings.textContent=parts.join(' · ');
        article.append(settings);
      }
    } else article.textContent=item.content;
    appendHistoryAttachments(article,item);
    list.append(article);
  }
  list.scrollTop=list.scrollHeight;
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
  $('chatModelControls').hidden=!state.sharing;
  $('chatSend').disabled=!state.sharing||busy||!$('chatModel').value;
  $('chatProfiles').disabled=busy;
  $('chatAddAccount').disabled=busy;
  $('chatLogout').disabled=busy;
  renderChatSessionControls();
  $('chatFixedPrompt').disabled=busy;
  $('chatUseCurrentImage').disabled=busy;
  document.querySelectorAll('[data-chat-delete]').forEach(button=>button.disabled=busy);
  $('chatModel').disabled=busy;renderAIOptionControls();
  renderAIControls();
  const model=currentAI()==='chatgpt'?$('chatModel'):$('apiModelPicker');
  const mode=$('chatReasoningMode');
  const summary=model.value?model.selectedOptions[0].textContent:'模型与账号';
  $('aiSettingsSummary').textContent=summary+(mode.value&&mode.value!=='default'?' · '+mode.selectedOptions[0].textContent:'');
  $('aiSettingsSummary').title=[$('aiSettingsSummary').textContent,...['chatReasoningEffort','chatSpeed'].map(id=>$(id).value?$(id).selectedOptions[0].textContent:'')].filter(Boolean).join(' · ');
  $('aiStatusClear').disabled=!!(selectedAIRequest()?.running||selectedAIRequest()?.applying);
  syncV2AIComposer();
  syncImageNamingUI();
  syncReversePromptUI();
  syncWorkflowCoreUI();
}
async function loadChatModels() {
  clearArmedDelete('chat');
  const workspaceId=currentAIWorkspace(),workspaceRevision=aiWorkspaceRevision,profileId=chatState.active,request=++aiOptionsRequest;
  $('chatModel').replaceChildren();chatModels=[];aiOptions=null;aiOptionsLoading=chatState.sharing;
  renderAIOptionChoices();renderChatState(chatState);
  if(!chatState.sharing)return;
  try {
    const models=await api.chatgpt_models(profileId);
    if(workspaceId!==currentAIWorkspace()||workspaceRevision!==aiWorkspaceRevision||request!==aiOptionsRequest||currentAI()!=='chatgpt')return;
    chatModels=models;
    for(const model of chatModels)$('chatModel').add(new Option(model.name,model.slug));
    if(chatModels.some(m=>m.slug===chatState.model))$('chatModel').value=chatState.model;
    $('chatModel').title=$('chatModel').value;
    await loadAIModelOptions();
    if(workspaceId===currentAIWorkspace()&&workspaceRevision===aiWorkspaceRevision&&!chatModels.length)chatStatus('当前账号没有可用模型',true);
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
    if(currentAIWorkspace()!==workspaceId||aiWorkspaceRevision!==workspaceRevision)return;
    renderChatState(state);
    if(state.sharing) {
      chatStatus('已连接 ChatGPT');
      if(state.welcome)$('chatWelcomeDialog').showModal();
      await loadChatModels();
      if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision)await rememberAIWorkspaceSelection();
    } else chatStatus('账号已登录，尚未授权使用订阅',true);
  } catch(error) {
    const state=await api.chatgpt_state(profileId);
    if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision){chatStatus(error.message||String(error),true);renderChatState(state);}
  } finally {if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision){chatLoginBusy=false;$('chatSignIn').disabled=false;$('chatCancelLogin').hidden=true;renderChatState(chatState);}}
}
async function applyChatResult(result, expectedStamp, filterSettings=effectiveSendFilter(),protectionSource=null) {
  if(chatEditorStamp()!==expectedStamp)return false;
  const plan=planChatReplacement(result,draft,workflowActive?workflowScene():null,filterSettings,protectionSource);
  await api.ai_validate_prompt_budget(plan.draft);
  if(chatEditorStamp()!==expectedStamp)return false;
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
  appendChatViewWarning(plan.draft);
  return true;
}
async function sendChatPrompt(reverseImages=null) {
  if(chatActionsBusy())return;
  if(switchingImage){chatStatus('图片切换完成后再发送');return;}
  const input=$('chatInput').value;
  const message=reverseImages&&!input.trim()?(reverseImages.action==='refine'?'根据示例与生成结果优化提示词。':'根据示例图反推完整提示词。'):input;
  if(!message.trim()){$('chatInput').focus();return;}
  let request=null,failure=null;
  try {
    if(aiAttachmentPending.has(aiAttachmentScope().key))throw new Error('例图正在读取，请等附件显示后再发送');
    const workspaceId=currentAIWorkspace(),selection=clone(aiRequestSelection()),{pid,model,reasoning}=selection,profileId=pid==='chatgpt'?chatState.active:null,skills=aiSkillSelection();
    const enabled=advancedPromptsActive(),filterSettings=effectiveSendFilter(sendFilter),context=chatContext(enabled),budgetDraft={...clone(currentCoreReviewDraft()),advanced_prompts_enabled:enabled};
    const protectionSource=workflowActive?clone({positive:workflowScene().positive,negative:workflowScene().negative,characters:workflowScene().actions}):clone(draft);
    const imageId=!reverseImages&&$('chatUseCurrentImage').checked?(selected?selected.id:null):null;
    if(!reverseImages&&$('chatUseCurrentImage').checked&&!imageId)throw new Error('请先选择要参考的图片');
    if(imageId&&selected.missing)throw new Error('当前图片文件缺失，请重新选择图片');
    if(aiOptions.image_input===false&&(imageId||reverseImages||aiAttachments.some(item=>item.kind==='image')))throw new Error('当前模型不支持图片，请换看图模型或移除图片；输入和附件已保留');
    const cid=chatConversations.active,target=captureChatTarget(),attachmentIds=aiAttachments.map(a=>a.id);
    request=beginAIRequest(selection,'prompt',{workspaceId,cid,target,profileId,filterSettings,protectionSource,context,budgetDraft,attachmentIds,imageId,message,reverseImages,skills});
    stashChatConversationDraft();
    await rememberSentAIInstruction(message);
    const sentDraftKey=chatDraftKey(workspaceId,pid,cid);
    if(chatInputDrafts.get(sentDraftKey)?.trim()===message.trim())chatInputDrafts.delete(sentDraftKey);
    if(chatAttachmentDrafts.has(sentDraftKey)){
      const remaining=chatAttachmentDrafts.get(sentDraftKey).filter(a=>!attachmentIds.includes(a.id));
      if(remaining.length)chatAttachmentDrafts.set(sentDraftKey,remaining);else chatAttachmentDrafts.delete(sentDraftKey);
    }
    if(currentAIWorkspace()===workspaceId&&currentAI()===pid&&chatConversations.active===cid){
      if($('chatInput').value.trim()===message.trim())$('chatInput').value='';
      aiAttachments=aiAttachments.filter(a=>!attachmentIds.includes(a.id));renderAIAttachments();chatStatus('正在发送…');
    }
    await flush();
    request.dispatched=true;
    const reply=await api.ai_ask(pid,message,model,context,reasoning,attachmentIds,request.id,imageId,budgetDraft,filterSettings,cid,profileId,workspaceId,reverseImages,skills);
    request.result=reply.prompts;request.conversationDeleted=reply.conversation_deleted;
    if(currentAIWorkspace()===workspaceId&&currentAI()===pid&&chatConversations.active===cid)await refreshChatConversations();
    const applied=await applyChatTargetResult(reply.prompts,target,filterSettings,protectionSource,request);
    request.applied=applied;
    request.message=applied?(target.kind==='image'?'已保存到 AI 编辑版':'已填入对应任务'):'原任务已编辑，结果已保留';
    await recordAIApply(request,applied,request.message);
    if(aiSelectedRequestId===request.id&&!(request.activity?.auto_generation||request.autoGenerationTaskId||request.autoGenerationError||request.autoGenerationSkipped))chatStatus(request.message);
  }catch(error){
    failure=error;
    if(request){
      request.error=error;request.message=error.message||String(error);
      if(request.result)await recordAIApply(request,false,request.message);
    }
    if(!request||aiSelectedRequestId===request.id)chatStatus(error.message||String(error),true);
  }finally{
    if(request)await endAIRequest(request,failure);
    renderChatState(chatState);
  }
}
async function deleteChatTurn(index) {
  if(chatActionsBusy())return;
  const workspaceId=currentAIWorkspace(),workspaceRevision=aiWorkspaceRevision,pid=currentAI(),cid=chatConversations.active,removed=chatHistory[index+1]?.activity?.request_id;
  chatBusy=true;renderChatState(chatState);
  try {
    const history=await api.ai_delete_turn(pid,index,cid,workspaceId);
    if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===pid&&chatConversations.active===cid){chatHistory=history;renderChatHistory();}
    if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===pid&&chatConversations.active===cid)await refreshChatConversations(false);
    const task=aiRequests.get(removed);if(task){task.result=null;renderAIRequests();}
    if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===pid&&chatConversations.active===cid)chatStatus('已删除');
  } catch(error) {if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision&&currentAI()===pid&&chatConversations.active===cid)chatStatus(error.message||String(error),true);}
  finally {if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===workspaceRevision){chatBusy=false;renderChatState(chatState);}}
}
async function applyPendingChatResult() {
  const task=selectedAIRequest();
  if(!task?.result||task.operation!=='prompt'||task.applying)return;
  task.applying=true;renderAIRequests();
  try {
    const applied=await applyChatTargetResult(task.result,task.target,task.filterSettings,task.protectionSource,task);
    const message=applied?'已填入对应任务':'原任务已编辑，结果已保留';
    await recordAIApply(task,applied,message);
    if(aiSelectedRequestId===task.id)chatStatus(message);
  } catch(error) {if(aiSelectedRequestId===task.id)chatStatus(error.message||String(error),true);}
  finally {task.applying=false;renderAIRequests();}
}
async function openChatInstructions() {
  try {
    const settings=await api.ai_instructions();
    $('chatFixedPromptText').value=settings.prompt;
    $('chatFixedPromptStatus').textContent='';
    $('chatFixedPromptDialog').showModal();
  } catch(error) {chatStatus(error.message||String(error),true);}
}
async function saveChatInstructions(reset=false) {
  const controls=['chatFixedPromptText','chatFixedPromptSave','chatFixedPromptReset','chatFixedPromptClose'];
  controls.forEach(id=>$(id).disabled=true);
  try {
    const settings=reset?await api.ai_reset_instructions():await api.ai_save_instructions($('chatFixedPromptText').value);
    $('chatFixedPromptText').value=settings.prompt;chatState.prompt=settings.prompt;
    $('chatFixedPromptStatus').classList.remove('error');
    $('chatFixedPromptStatus').textContent=reset?'已恢复默认并保存':'已保存';
  } catch(error) {
    $('chatFixedPromptStatus').classList.add('error');
    $('chatFixedPromptStatus').textContent=error.message||String(error);
  } finally {controls.forEach(id=>$(id).disabled=false);}
}
async function bindChatGPT() {
  $('chatConversationToggle').onclick=()=>setChatConversationListOpen($('chatConversationList').hidden);
  const state=await api.chatgpt_state();chatHistory=state.history;
  renderChatState(state);renderChatHistory();showLeftPanel('chat');
  for(const button of document.querySelectorAll('[data-left-tab]'))button.onclick=()=>showLeftPanel(button.dataset.leftTab);
  $('leftStoryTab').disabled=!workflowActive;
  new MutationObserver(()=>{
    $('leftStoryTab').disabled=!workflowActive;
    if(!workflowActive&&chatLeftTab==='story')showLeftPanel('chat');
  }).observe(document.body,{attributes:true,attributeFilter:['class']});
  $('chatSignIn').onclick=()=>connectChatGPT();
  $('chatAddAccount').onclick=()=>connectChatGPT(true);
  $('chatCancelLogin').onclick=()=>api.chatgpt_cancel_login();
  $('chatProfiles').onchange=async()=>{
    const workspaceId=currentAIWorkspace(),revision=aiWorkspaceRevision,profileId=$('chatProfiles').value;
    const state=await api.chatgpt_state(profileId);
    if(currentAIWorkspace()!==workspaceId||aiWorkspaceRevision!==revision)return;
    renderChatState(state);
    chatStatus(chatState.connected?'已切换 ChatGPT 账号':'请登录该账号');
    await loadChatModels();
    if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===revision)await rememberAIWorkspaceSelection();
  };
  $('chatLogout').onclick=async()=>{
    const workspaceId=currentAIWorkspace(),revision=aiWorkspaceRevision,profileId=chatState.active;
    const state=await api.chatgpt_sign_out(profileId);
    if(currentAIWorkspace()!==workspaceId||aiWorkspaceRevision!==revision||chatState.active!==profileId)return;
    renderChatState(state);$('chatModel').replaceChildren();chatStatus('已退出 ChatGPT');
    await rememberAIWorkspaceSelection();
  };
  $('chatManageUsage').onclick=()=>api.chatgpt_usage();
  $('chatWelcomeUsage').onclick=()=>api.chatgpt_usage();
  $('chatWelcomeOk').onclick=async()=>{
    const workspaceId=currentAIWorkspace(),revision=aiWorkspaceRevision,profileId=chatState.active;
    await api.chatgpt_welcome_seen(profileId);
    if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===revision&&chatState.active===profileId)$('chatWelcomeDialog').close();
  };
  $('chatModel').onchange=async()=>{
    const workspaceId=currentAIWorkspace(),revision=aiWorkspaceRevision;
    try{
      $('chatModel').title=$('chatModel').value;await loadAIModelOptions();
      if(currentAIWorkspace()!==workspaceId||aiWorkspaceRevision!==revision)return;
      await saveAIModelOptions();
      if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===revision)await rememberAIWorkspaceSelection();
    }catch(error){if(currentAIWorkspace()===workspaceId&&aiWorkspaceRevision===revision)chatStatus(error.message||String(error),true);}
  };
  $('chatReasoningMode').onchange=saveAIModelOptions;
  $('chatReasoningEffort').onchange=saveAIModelOptions;
  $('chatSpeed').onchange=saveAIModelOptions;
  $('chatSend').onclick=()=>sendChatPrompt();
  $('chatInput').addEventListener('keydown',event=>{
    if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)&&!event.isComposing){event.preventDefault();event.stopPropagation();sendChatPrompt();}
  });
  $('chatNew').onpointerdown=keepChatRenameFocus;
  $('chatNew').onclick=()=>changeChatConversation();
  for(const id of ['chatNewReplaceOldToggle','conciseChatNewReplaceOldToggle'])$(id).onclick=toggleChatNewReplaceOld;
  $('conciseChatPicker').onchange=()=>changeChatConversation($('conciseChatPicker').value);
  $('conciseChatNew').onpointerdown=keepChatRenameFocus;
  $('conciseChatNew').onclick=()=>changeChatConversation();
  $('conciseChatDelete').onpointerdown=keepChatRenameFocus;
  $('conciseChatDelete').onclick=()=>deleteChatConversationDirect();
  $('chatRename').onclick=()=>openChatRename();
  $('chatDeleteConfirm').onclick=confirmChatDelete;
  $('chatDeleteCancel').onclick=()=>$('chatDeleteDialog').close();
  $('chatDeleteDialog').addEventListener('cancel',event=>{if(chatBusy)event.preventDefault();});
  $('chatDeleteDialog').addEventListener('close',()=>{chatDeleteTarget=null;});
  $('chatFixedPrompt').onclick=openChatInstructions;
  $('chatFixedPromptSave').onclick=()=>saveChatInstructions();
  $('chatFixedPromptReset').onclick=()=>saveChatInstructions(true);
  $('chatFixedPromptCopy').onclick=()=>copyText($('chatFixedPromptText').value);
  $('chatFixedPromptClose').onclick=()=>$('chatFixedPromptDialog').close();
  $('chatManualApply').onclick=applyPendingChatResult;
  await bindAIIntegrations();
  if(state.sharing&&currentAI()==='chatgpt') {
    try {await loadChatModels();renderChatState(chatState);chatStatus('已连接 ChatGPT');}
    catch(error){chatStatus(error.message||String(error),true);}
  }
}

function aiReviewWorkspaceContext(){
  const context=clone(chatContext(true));
  context.associated_history=currentAIWorkspace()===editorAIWorkspace()?chatHistory.map(item=>({role:item.role,content:item.content})):[];
  return context;
}

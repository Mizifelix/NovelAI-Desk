'use strict';
let aiActivity=null,chatPendingRequest=null,aiPasteRequest=null,aiSelectedRequestId='',aiRequestSequence=0,aiActivityLoadEpoch=0;
const aiRequests=new Map();
const AI_STATUS_LABELS={sending:'发送中',waiting:'已连接 · 等待回复',thinking:'正在返回思考摘要',receiving:'正在返回正文',validating:'正在检查返回内容',retrying:'达到输出上限 · 正在重试',ready:'返回完成 · 尚未填入',applied:'已填入',not_applied:'已返回 · 未填入',empty:'空返回 · 未填入',refused:'AI 已拒绝 · 未填入',needs_input:'需要补充信息',incomplete:'回复不完整 · 未填入',error:'请求失败 · 未填入'};
const AI_LIVE_STATES=new Set(['sending','waiting','thinking','receiving','validating','retrying']);
function aiActivityStatusText(state){
  if(state.pid==='local_agy'&&state.status==='receiving'&&state.received_chars===0)return '正在读取附图';
  const naming={ready:'名称已生成',applied:'已命名',not_applied:'建议名已保留',error:'命名失败'};
  const cores={ready:'核心已识别',applied:'核心已填入',not_applied:'识别结果已保留',error:'核心识别失败'};
  const sorts={ready:'角色已识别',applied:'已按角色归档',not_applied:'未移动',error:'角色归档失败'};
  const base=(state.operation==='character_sort'&&sorts[state.status])||(state.operation==='workflow_core'&&cores[state.status])||(state.operation==='image_name'&&naming[state.status])||AI_STATUS_LABELS[state.status]||state.status;
  const generation=state.auto_generation,labels={submitted:'生图已提交',running:'排队 / 生图中',completed:'生图完成',error:'生图失败',cancelled:'生图已取消',skipped:'未自动生图'};
  return base+(generation?' · '+labels[generation.status]:'');
}
let galleryTaskOrderSignature='[]';
let galleryPreviousActiveTasks=new Set(),galleryPromotionSave=Promise.resolve();
let pendingGalleryPromotions=[];
function rememberGalleryTaskOrder(active){
  const added=[...active].filter(id=>!galleryPreviousActiveTasks.has(id));
  const finished=[...galleryPreviousActiveTasks].filter(id=>!active.has(id));
  galleryPreviousActiveTasks=active;
  const promoted=[...added,...finished];
  if(!promoted.length)return;
  const front=new Set(promoted);
  images=[...images.filter(image=>front.has(image.id)),...images.filter(image=>!front.has(image.id))];
  const queued=pendingGalleryPromotions.length;
  pendingGalleryPromotions=[...promoted,...pendingGalleryPromotions.filter(id=>!front.has(id))];
  if(queued)return;
  const save=async()=>{
    const ids=pendingGalleryPromotions;
    pendingGalleryPromotions=[];
    await api.promote_images(ids);
    await queueGalleryRefresh();
  };
  galleryPromotionSave=galleryPromotionSave.then(save,save).catch(error=>toast('任务图片排序未保存：'+(error.message||String(error)),true));
}
function aiRequestImageId(task){
  return task.target?.kind==='workflow'?(task.target.image_id??task.target.scene?.image_id):task.target?.kind==='image'?task.target.image_id:task.workspaceId?.startsWith('image:')?task.workspaceId.slice(6):null;
}
function isAIRequestGenerating(task){
  return ['submitted','running'].includes(task?.activity?.auto_generation?.status)||(task?.autoGenerationTaskId!=null&&typeof generationJobs!=='undefined'&&generationJobs.has(task.autoGenerationTaskId));
}
function isAIRequestActive(task){
  return !!(task&&(task.running||task.applying||isAIRequestGenerating(task)));
}
function galleryTaskImagePhases(){
  const phases=new Map();
  for(const id of continuousTaskImageIds())phases.set(id,'waiting');
  for(const task of aiRequests.values()){
    if(!isAIRequestActive(task))continue;
    const id=aiRequestImageId(task);
    if(!id)continue;
    if(isAIRequestGenerating(task))phases.set(id,'generating');
    else if(!phases.has(id))phases.set(id,'waiting');
  }
  if(typeof generationJobs!=='undefined'){
    for(const task of generationJobs.values()){
      const id=task.imageId??task.job.workflow?.scene.image_id;
      if(id&&(!task.cancelled||task.pending.size))phases.set(id,'generating');
    }
  }
  return phases;
}
function galleryTaskImageIds(){
  return new Set(galleryTaskImagePhases().keys());
}
function activeTaskWorkspaceSelection(workspaceId){
  if(!workspaceId)return null;
  let match=null;
  for(const task of aiRequests.values()){
    if(task.workspaceId===workspaceId&&isAIRequestActive(task)&&task.pid&&task.model)match=task;
  }
  if(match){
    return {
      pid:match.pid,
      entry:{
        model:match.model,
        options:clone(match.reasoning||match.activity?.request_options||{}),
        profile_id:match.pid==='chatgpt'?(match.profileId??null):null
      }
    };
  }
  if(workspaceId.startsWith('image:')&&typeof continuousViews!=='undefined'){
    const imageId=workspaceId.slice(6);
    for(const view of continuousViews.values()){
      if(!view.busy||view.imageId!==imageId)continue;
      const run=view.pendingRun?.model?view.pendingRun:view.run;
      if(run?.pid&&run?.model){
        return {
          pid:run.pid,
          entry:{
            model:run.model,
            options:clone(run.options||{}),
            profile_id:run.pid==='chatgpt'?(run.chatgpt_profile_id??null):null
          }
        };
      }
    }
  }
  return null;
}
function workspaceHasActiveTask(workspaceId){
  if(!workspaceId)return false;
  if(activeTaskWorkspaceSelection(workspaceId))return true;
  if(workspaceId.startsWith('image:')&&galleryTaskImagePhases().has(workspaceId.slice(6)))return true;
  if(typeof generationJobs!=='undefined'){
    for(const task of generationJobs.values()){
      if(task.sourceWorkspace===workspaceId&&(!task.cancelled||task.pending.size))return true;
    }
  }
  return false;
}
function galleryDisplayImages(){
  const active=galleryTaskImageIds();
  return [...images.filter(image=>active.has(image.id)),...images.filter(image=>!active.has(image.id))];
}
function refreshGalleryTaskOrder(){
  const active=galleryTaskImageIds();
  rememberGalleryTaskOrder(active);
  const signature=JSON.stringify(images.filter(image=>active.has(image.id)).map(image=>image.id));
  if(signature===galleryTaskOrderSignature||galleryDrag||galleryOrderBusy)return;
  renderGallery();
}
function renderOutboundDetails(detailsId,textId,audit){
  const details=$(detailsId);details.hidden=!audit;
  if(!audit){$(textId).textContent='';return;}
  const phase=audit.stage==='response_received'?'已收到接口响应':'待提交 / 未确认接口响应';
  const filter=audit.enabled?'发送过滤开启 · 按本次规则复检通过':'发送过滤关闭 · 未干预';
  $(textId).textContent=filter+'\n'+phase+'\n图片 '+audit.image_count+' 张（未做文字过滤）\n以下为用户/助手正文，不含系统协议、图片数据或连接凭证。\n请求 SHA-256：'+audit.payload_sha256+'\n\n'+audit.messages.map((m,i)=>(i+1)+'. '+m.role+'\n'+m.texts.join('\n\n')).join('\n\n');
}
function setAIRequestOpen(open){
  $('aiRequestBody').hidden=!open;
  $('aiRequestToggle').setAttribute('aria-expanded',String(open));
}
function setAIText(id,text){
  const node=$(id);
  if(node.textContent!==text)node.textContent=text;
}
function renderAIActivity(state,previous=null){
  aiActivity=state;
  const panel=$('aiRequestPanel');
  if(!previous)panel.hidden=!state;
  if(!previous||state.outbound?.payload_sha256!==previous.outbound?.payload_sha256||state.outbound?.stage!==previous.outbound?.stage)
    renderOutboundDetails('aiOutboundDetails','aiOutboundText',state?.outbound);
  const pure=state?.operation==='pure_chat';
  if(!previous)renderFailureAnalysis(pure?null:state);
  if(!state)return;
  // Only collapse completed work, not a pending action, live generation or failure.
  const complete=state.status==='applied'&&(!state.auto_generation||state.auto_generation.status==='completed');
  if(panel.dataset.request!==aiSelectedRequestId||panel.dataset.complete!==String(complete)){
    panel.dataset.request=aiSelectedRequestId;panel.dataset.complete=String(complete);
    setAIRequestOpen(!complete);
  }
  if(panel.dataset.status!==state.status)panel.dataset.status=state.status;
  setAIText('aiRequestState',aiActivityStatusText(state));
  setAIText('aiRequestTime',Number(state.elapsed).toFixed(1)+' s');
  const meta=state.model+' · '+(pure?'纯净对话':state.operation==='character_sort'?'角色归档':state.operation==='workflow_core'?'分镜核心识别':state.operation==='image_name'?'图片命名':state.operation==='paste'?'原文分框':state.operation==='filter'?'筛除':state.operation==='prompt_review'?'AI 深度审查':state.operation==='failure_diagnosis'?'失败分析':'提示词生成')+' · 收到 '+state.received_chars+' 字';
  const served=[state.service_tier?'档位 '+state.service_tier:'',state.speed?'速度 '+state.speed:''].filter(Boolean);
  setAIText('aiRequestMeta',meta+(served.length?' · 服务端返回：'+served.join(' / '):''));
  const summary=state.pid==='local_agy'&&state.status==='thinking'&&state.summary.slice(-200);
  const message=[state.message,summary,state.auto_generation?.message].filter(Boolean).join('\n');
  setAIText('aiRequestMessage',message);setAIText('aiRequestBrief',message);
  setAIText('aiResponseText',state.raw_text||state.preview||(AI_LIVE_STATES.has(state.status)?'尚未收到正文':'未收到正文'));
  setAIText('aiRequestTimeline',state.timeline.map(e=>AI_STATUS_LABELS[e.status]||e.status).join(' → '));
  const u=state.usage,parts=[];
  if(u.input_tokens!==undefined||u.prompt_tokens!==undefined)parts.push('输入 '+(u.input_tokens??u.prompt_tokens));
  if(u.output_tokens!==undefined||u.completion_tokens!==undefined)parts.push('输出 '+(u.output_tokens??u.completion_tokens));
  const reasoning=u.output_tokens_details?.reasoning_tokens??u.completion_tokens_details?.reasoning_tokens;
  if(reasoning!==undefined)parts.push('思考 '+reasoning);
  setAIText('aiRequestUsage',parts.length?parts.join(' · ')+' tokens':'');
}
function selectedAIRequest(){return aiRequests.get(aiSelectedRequestId);}
function aiRequestInputText(task){return task?(task.inputText??task.activity.input_text??task.paste?.text??''):'';}
function aiRequestLabel(task){
  return (task.operation==='pure_chat'?'纯净对话':task.operation==='character_sort'?'角色归档':task.operation==='workflow_core'?'核心识别':task.operation==='image_name'?'命名':task.operation==='paste'?'分框':task.operation==='filter'?'筛除':task.operation==='prompt_review'?'深度审查':task.operation==='failure_diagnosis'?'失败分析':'提示词')+' '+task.sequence+(task.conversationTitle?' · '+task.conversationTitle:'')+(task.workspaceTitle?' · '+task.workspaceTitle:'')+' · '+task.model+' · '+aiActivityStatusText(task.activity);
}
function renderAIRequests(){
  const picker=$('aiRequestSelect'),options=new Map([...picker.options].map(node=>[node.value,node]));
  for(const task of aiRequests.values()){
    const state=task.activity,label=aiRequestLabel(task);
    // A conversation failure must never start a second AI call or alter workspace filters.
    if(task.operation==='pure_chat'&&canAnalyzeFailure(state))failureAutoSeen.add(failureAnalysisKey(state));
    const option=options.get(task.id);
    if(!option)picker.add(new Option(label,task.id));
    else if(option.text!==label)option.text=label;
    options.delete(task.id);
  }
  for(const stale of options.values())stale.remove();
  picker.value=aiSelectedRequestId;
  const task=selectedAIRequest();
  renderAIActivity(task?task.activity:null);
  chatPending=task?.operation===aiChatMode&&!task.applied?task.result:null;
  chatPendingFilter=task?.filterSettings||null;chatPendingRequest=chatPending?task:null;
  $('chatManualApply').hidden=!chatPending;$('chatManualApply').disabled=!!(task?.applying||task?.running);
  $('aiRequestPaste').hidden=!task?.paste?.result;
  $('aiRequestCopy').hidden=!task?.text&&!task?.result&&!task?.paste?.result&&!task?.activity?.raw_text&&!task?.activity?.preview;
  $('aiRequestInputCopy').textContent=task?.operation==='pure_chat'?'复制我的消息':'复制我的指令';
  $('aiRequestInputCopy').hidden=!aiRequestInputText(task);
  $('aiStatusClear').disabled=isAIRequestActive(task);
  maybeAnalyzeFailures();
  renderChatTaskCounts();
  refreshGalleryTaskOrder();
  refreshV2WorkspaceTabs();
  syncImageNamingUI();
  syncWorkflowCoreUI();
  if(typeof renderConcisePromptFeed==='function')renderConcisePromptFeed();
}
function selectAIRequest(id){
  aiSelectedRequestId=id;renderAIRequests();
  const task=selectedAIRequest();if(task)chatStatus(task.message||task.activity.message,!!task.error);
}
function selectCurrentAIRequest(){
  const tasks=[...aiRequests.values()].filter(task=>task.workspaceId===currentAIWorkspace()&&task.pid===currentAI()&&task.cid===chatConversations.active&&
    (isPureChat()?task.operation==='pure_chat':task.operation!=='pure_chat'));
  selectAIRequest(tasks.length?tasks[tasks.length-1].id:'');
}
function onlyAIClockChanged(before,after){
  // Poll snapshots are fresh JSON objects. Compare nested values only when
  // the backend revision changed; don't reserialize the entire prompt.
  const sameRevision=before.updated!==undefined&&before.updated===after.updated;
  const keys=new Set([...Object.keys(before),...Object.keys(after)]);
  keys.delete('elapsed');keys.delete('updated');
  for(const key of keys){
    const a=before[key],b=after[key];
    if(a===b)continue;
    if(!a||!b||typeof a!=='object'||typeof b!=='object')return false;
    if(key==='outbound'&&a.payload_sha256===b.payload_sha256&&a.stage===b.stage)continue;
    if((!sameRevision||key==='auto_generation')&&JSON.stringify(a)!==JSON.stringify(b))return false;
  }
  return true;
}
function updateAIRequest(request,state){
  if(aiRequests.get(request.id)!==request)return;
  const previous=request.activity;
  if(typeof state.updated==='number'&&typeof previous.updated==='number'&&state.updated<previous.updated)return;
  if(!AI_LIVE_STATES.has(previous.status)&&AI_LIVE_STATES.has(state.status))return;
  if(request.generation&&state.auto_generation?.status!==request.generation.status)
    state={...state,auto_generation:request.generation};
  if(['applied','not_applied'].includes(previous.status)&&state.status==='ready'){
    if(!state.auto_generation)return;
    state={...state,status:previous.status,message:previous.message};
  }
  request.activity=state;request.activityRevision=(request.activityRevision||0)+1;
  if(onlyAIClockChanged(previous,state)){
    if(aiSelectedRequestId===request.id){
      aiActivity=state;
      const time=Number(state.elapsed).toFixed(1)+' s';
      if($('aiRequestTime').textContent!==time)$('aiRequestTime').textContent=time;
    }
    return;
  }
  const stageChanged=aiActivityStatusText(previous)!==aiActivityStatusText(state);
  if(AI_LIVE_STATES.has(state.status)){
    // Streaming changes neither gallery order nor tab ownership. Patch just the
    // visible task, including the pure-chat reply card and copy controls.
    if(stageChanged){
      const option=[...$('aiRequestSelect').options].find(item=>item.value===request.id);
      if(option)option.text=aiRequestLabel(request);
    }
    if(aiSelectedRequestId===request.id){
      renderAIActivity(state,previous);
      $('aiRequestCopy').hidden=!request.text&&!request.result&&!request.paste?.result&&!state.raw_text&&!state.preview;
      $('aiRequestInputCopy').hidden=!aiRequestInputText(request);
    }
    if(request.operation==='pure_chat'&&conciseModeEnabled){
      const card=[...$('concisePromptList').children].find(node=>node.dataset.requestId===request.id);
      card?.answer?.render(request.text||state.raw_text||state.preview||'',request.result);
    }
  }else renderAIRequests();
  if((stageChanged||previous.message!==state.message||previous.auto_generation?.message!==state.auto_generation?.message)
      &&typeof conciseModeEnabled!=='undefined'&&conciseModeEnabled&&aiSelectedRequestId===request.id&&typeof chatStatus==='function'){
    const msg=state.auto_generation?.message||state.message;
    const text=aiActivityStatusText(state)+(msg&&msg!==aiActivityStatusText(state)?' · '+msg:'');
    chatStatus(text,state.status==='error'||state.status==='refused'||state.auto_generation?.status==='error',request.viewCleanup||null);
  }
}
function watchAIRequest(request){
  clearTimeout(request.timer);
  const epoch=++request.watchEpoch;
  const active=()=>aiRequests.get(request.id)===request&&request.running&&request.watchEpoch===epoch;
  const poll=async()=>{
    const revision=request.activityRevision;
    try{
      const state=await api.ai_request_status(request.pid,request.id,request.workspaceId);
      if(active()&&request.activityRevision===revision){
        if(!request.owned&&(!state||!AI_LIVE_STATES.has(state.status))){
          request.running=false;++request.watchEpoch;
        }
        if(state)updateAIRequest(request,state);
        else if(!request.owned)updateAIRequest(request,{...request.activity,status:'incomplete',message:'任务记录已移除'});
      }
    }catch(error){
      if(active()&&request.activityRevision===revision){
        if(!request.owned){request.running=false;++request.watchEpoch;}
        updateAIRequest(request,{...request.activity,status:request.owned?request.activity.status:'incomplete',message:'状态读取失败：'+(error.message||String(error))});
      }
    }
    if(active())request.timer=setTimeout(poll,600);
  };
  request.timer=setTimeout(poll,200);
}
async function loadAIActivity(){
  const workspaceId=currentAIWorkspace(),pid=currentAI(),cid=chatConversations.active,view=chatRefreshEpoch,epoch=++aiActivityLoadEpoch;
  const selected=aiSelectedRequestId,sequence=aiRequestSequence;
  const matching=()=>[...aiRequests.values()].filter(task=>task.workspaceId===workspaceId&&task.pid===pid&&task.cid===cid);
  if(matching().length){selectCurrentAIRequest();return;}
  const state=await api.ai_request_status(pid,'',workspaceId);
  if(currentAIWorkspace()!==workspaceId||currentAI()!==pid||chatConversations.active!==cid||chatRefreshEpoch!==view||epoch!==aiActivityLoadEpoch)return;
  const canSelect=aiSelectedRequestId===selected&&aiRequestSequence===sequence;
  // A status fetch may return after a new submission. Never replace its live object.
  const existing=state&&aiRequests.get(state.request_id);
  if(existing||matching().length){
    if(canSelect)selectCurrentAIRequest();else renderAIRequests();
    return;
  }
  if(state&&(!state.conversation_id||state.conversation_id===cid)){
    const task={pid,workspaceId,id:state.request_id,cid,model:state.model,operation:state.operation,activity:state,
      conversationTitle:chatConversations.items.find(item=>item.id===cid)?.title||'',workspaceTitle:workspaceId,
      owned:false,running:AI_LIVE_STATES.has(state.status),watchEpoch:0,activityRevision:0,sequence:++aiRequestSequence};
    aiRequests.set(task.id,task);
    if(task.running)watchAIRequest(task);
    if(canSelect)selectCurrentAIRequest();else renderAIRequests();
  }else if(canSelect)selectCurrentAIRequest();
}
function beginAIRequest(selection,operation,snapshot={}){
  const id=snapshot.requestId??newPromptCoreId(),cid=snapshot.cid??chatConversations.active,workspaceId=snapshot.workspaceId??currentAIWorkspace();
  const request={...snapshot,inputText:snapshot.message??snapshot.paste?.text??'',pid:selection.pid,id,cid,workspaceId,model:selection.model,reasoning:clone(selection.reasoning||{}),operation,owned:true,running:true,
    conversationTitle:snapshot.conversationTitle??(workspaceId===currentAIWorkspace()&&selection.pid===currentAI()?chatConversations.items.find(item=>item.id===cid)?.title||cid:cid),workspaceTitle:snapshot.workspaceTitle||snapshot.target?.draft?.title||workspaceId,
    watchEpoch:0,activityRevision:0,sequence:++aiRequestSequence,
    activity:{pid:selection.pid,request_id:id,workspace_id:workspaceId,model:selection.model,operation,status:'sending',message:'',elapsed:0,
      received_chars:0,summary:'',preview:'',usage:{},timeline:[{status:'sending'}]}};
  aiRequests.set(id,request);
  if(workspaceId===currentAIWorkspace()&&selection.pid===currentAI()&&cid===chatConversations.active)selectAIRequest(id);else renderAIRequests();
  watchAIRequest(request);
  return request;
}
function endAIRequest(request,error=null){
  request.running=request.applying=false;
  ++request.watchEpoch;clearTimeout(request.timer);request.error=error;
  // Local completion owns the busy flags. An unavailable status bridge must not
  // leave tabs, buttons or the activity panel waiting on a bookkeeping read.
  if(!request.applyRevision){
    if(AI_LIVE_STATES.has(request.activity.status)||error&&request.activity.status==='ready'){
      const status=error?'error':request.applied?'applied':request.applied===false?'not_applied':'ready';
      request.activity={...request.activity,status,message:error?error.message||String(error):request.message||''};
    }
    void refreshFinishedAIRequest(request).catch(e=>toast('状态读取失败：'+(e.message||String(e)),true));
  }
  renderAIRequests();
}
async function refreshFinishedAIRequest(request){
  const state=await api.ai_request_status(request.pid,request.id,request.workspaceId);
  if(request.applyRevision||request.cleared)return;
  if(state&&!(request.error&&state.status==='ready'))updateAIRequest(request,state);
  if(request.pid==='local_agy'&&request.activity.refresh_models){
    aiModelCatalogs.delete(request.pid);invalidateModelOptions(request.pid);
    if(currentAI()===request.pid&&!aiModelsLoading)await refreshAPIModels();
  }
}
function recordAIApply(request,applied,message){
  request.applied=applied;request.message=message;
  if(applied)request.error=null;
  request.activity={...request.activity,status:applied?'applied':'not_applied',message};
  const revision=request.applyRevision=(request.applyRevision||0)+1;
  void saveAIApply(request,revision,applied,message).catch(error=>toast('AI 填入状态更新失败：'+(error.message||String(error)),true));
  if(applied)void maybeAutoGenerateAI(request).catch(error=>toast('自动生图未提交：'+(error.message||String(error)),true));
  if(!request.running&&!request.applying&&aiRequests.get(request.id)===request)renderAIRequests();
}
async function saveAIApply(request,revision,applied,message){
  const result=await api.ai_applied(request.pid,request.id,applied,message,request.workspaceId);
  if(request.applyRevision===revision)updateAIRequest(request,result);
}
function bindAIStatus(){
  $('aiRequestToggle').onclick=()=>setAIRequestOpen($('aiRequestBody').hidden);
  $('aiRequestSelect').onchange=()=>selectAIRequest($('aiRequestSelect').value);
  $('aiRequestPaste').onclick=()=>openAIPasteRequest(selectedAIRequest());
  $('aiRequestCopy').onclick=()=>{const task=selectedAIRequest();copyText(task.text||(task.result?chatOutputText(task.result):task.paste?.result?task.paste.result.groups.map(group=>outputAIPasteGroupText(group,task.paste.result)).join('\n\n'):task.activity.raw_text||task.activity.preview));};
  $('aiRequestInputCopy').onclick=()=>copyText(aiRequestInputText(selectedAIRequest()));
  $('aiStatusClear').onclick=async()=>{
    const task=selectedAIRequest();if(!task||isAIRequestActive(task))return;
    try{
      await api.ai_clear_status(task.pid,task.id,task.workspaceId);
      task.cleared=true;aiRequests.delete(task.id);
      if(aiSelectedRequestId===task.id)selectCurrentAIRequest();else renderAIRequests();
    }catch(error){toast('清除 AI 状态失败：'+(error.message||String(error)),true);}
  };
}

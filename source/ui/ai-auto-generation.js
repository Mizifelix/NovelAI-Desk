'use strict';
let aiAutoGenerateEnabled=false;
// The target survives background completion and paste -> filter handoff.
// Keep its pending quote out of the target serialized to the Python bridge.
const aiAutoGenerationCosts=new WeakMap();
function aiTargetWorkspace(target){
  return target.kind==='image'?'image:'+target.image_id:target.kind==='workflow'?`workflow:${target.project_id}:${target.scene_id}`:'draft';
}
async function quoteAIAutoGeneration(target){
  try{
    const workspace=aiTargetWorkspace(target),job=costDraft(target.draft,workspace);
    if(displayedCost&&displayedCost.key===costKey(job,workspace)&&displayedCost.count===job.count)
      return {maxCost:displayedCost.unit};
    const quote=await api.quote_cost(job,false);
    // An unknown account can authorize free frames only.
    return {maxCost:quote.known?quote.per_image:0};
  }catch(error){return {error:'提交报价读取失败：'+(error.message||String(error))};}
}
function rememberAIAppliedTarget(target,plan,applied,request=null){
  if(!request)return;
  const sourceWorkspace=aiTargetWorkspace(target);
  const receipt=applied?{enabled:aiAutoGenerateEnabled,...captureWorkspaceSendFilter(sourceWorkspace)}:null;
  request.autoGenerationReceipt=receipt;
  if(!receipt?.enabled)return;
  // Pin both the submission price and the just-committed branch, never the next
  // visible editor. Neither RPC belongs to the draft commit queue.
  const quote=aiAutoGenerationCosts.get(target)??quoteAIAutoGeneration(target);
  receipt.quote=quote.then(value=>{Object.assign(receipt,value);});
  receipt.capture=captureAIAutoSnapshot(receipt,target,plan);
}
async function captureAIAutoSnapshot(receipt,target,plan){
  try{
    // The bridge snapshot reads the persisted global filter. Only generation,
    // never AI dispatch or draft commit, waits for a pending filter edit.
    const rules=flushSendFilterWrites();
    if(rules)await rules;
    receipt.snapshot=await api.ai_auto_generation_snapshot(target,plan);
  }
  catch(error){receipt.snapshotError=error.message||String(error);}
}
function syncAIAutoGenerationUI(){
  const input=$('aiAutoGenerate');
  if(input){
    input.checked=aiAutoGenerateEnabled;
    input.closest('label').classList.toggle('active',aiAutoGenerateEnabled);
  }
  const btn=$('conciseAutoGenToggle');
  if(btn){
    btn.setAttribute('aria-pressed',String(!!aiAutoGenerateEnabled));
    btn.classList.toggle('is-on',!!aiAutoGenerateEnabled);
    btn.textContent=aiAutoGenerateEnabled?'填入后生图 · 开':'填入后生图 · 关';
  }
  if(typeof syncV2AIComposer==='function')syncV2AIComposer();
  if(typeof renderConcisePromptFeed==='function')renderConcisePromptFeed();
}
async function toggleAIAutoGenerate(next){
  const before=aiAutoGenerateEnabled,input=$('aiAutoGenerate'),btn=$('conciseAutoGenToggle');
  aiAutoGenerateEnabled=!!next;
  if(input)input.disabled=true;if(btn)btn.disabled=true;
  syncAIAutoGenerationUI();
  try{await api.save_ai_auto_generate(aiAutoGenerateEnabled);}
  catch(error){aiAutoGenerateEnabled=before;syncAIAutoGenerationUI();toast('自动生图开关未保存：'+(error.message||String(error)),true);}
  finally{if(input)input.disabled=false;if(btn)btn.disabled=false;}
}
function bindAIAutoGeneration(enabled){
  aiAutoGenerateEnabled=!!enabled;
  if(!$('aiAutoGenerate')){
    const label=document.createElement('label');label.className='ai-auto-generation';
    label.title='开启后，AI 成功填入提示词时，按对应任务当前参数自动生成；手动输入或切图不会触发。';
    label.innerHTML='<input id="aiAutoGenerate" type="checkbox"><span>AI 填入后生图</span>';
    $('imagePromptVersions').after(label);
  }
  const input=$('aiAutoGenerate');
  input.onchange=()=>toggleAIAutoGenerate(input.checked);
  const btn=$('conciseAutoGenToggle');
  if(btn)btn.onclick=()=>toggleAIAutoGenerate(!aiAutoGenerateEnabled);
  syncAIAutoGenerationUI();
}
function publishAIGenerationStatus(request,status,message,task=null){
  const completed=task?task.completed:0,taskId=task?task.id:null;
  // A late or failed status write cannot keep a finished job's busy dot alive.
  const generation=request.generation={status,message,task_id:taskId,completed};
  updateAIRequest(request,{...request.activity,auto_generation:generation});
  const write=async()=>{
    const state=await api.ai_generation_status(request.pid,request.id,status,message,taskId,completed,request.workspaceId);
    if(request.generation===generation)updateAIRequest(request,state);
  };
  request.autoGenerationStatusSave=(request.autoGenerationStatusSave||Promise.resolve()).then(write,write)
    .catch(error=>toast('自动生图状态更新失败：'+(error.message||String(error)),true));
  return request.autoGenerationStatusSave;
}
async function maybeAutoGenerateAI(request){
  const receipt=request.autoGenerationReceipt;
  if(!request.applied||!request.owned||!request.dispatched||!['prompt','pure_chat','paste','filter'].includes(request.operation)
    ||!receipt?.enabled||request.autoGenerationStarted)return;
  request.autoGenerationStarted=true;
  await receipt.capture;
  if(request.cleared)return;
  if(!aiAutoGenerateEnabled){void publishAIGenerationStatus(request,'cancelled','开关已关闭，未提交生图');return;}
  if(request.operation!=='pure_chat'&&request.imageInformation&&receipt.snapshot&&detectPromptViewConflicts(receipt.snapshot.draft).length){
    request.autoGenerationSkipped=true;
    void publishAIGenerationStatus(request,'skipped','AI 已填入；仍有机位冲突，未自动生图');return;
  }
  const snapshot=receipt.snapshot;
  let task=null;
  try{
    if(receipt.snapshotError)throw Error('生成快照未取得：'+receipt.snapshotError);
    if(!snapshot){request.autoGenerationSkipped=true;void publishAIGenerationStatus(request,'skipped','AI 已填入；目标内容已变化，未自动生图');return;}
    await receipt.quote;
    if(request.cleared)return;
    if(!aiAutoGenerateEnabled){void publishAIGenerationStatus(request,'cancelled','开关已关闭，未提交生图');return;}
    if(receipt.error)throw Error(receipt.error);
    const job={...clone(snapshot.draft),advanced_prompts_enabled:snapshot.advanced_prompts_enabled},count=Number(job.count);
    if(request.target.kind==='image')alignGenerationSize(job);
    if(!Number.isInteger(count)||count<1||count>50)throw new Error('张数范围 1–50');
    const frames=Array.from({length:count},(_,index)=>{
      const frame=clone(job);frame.count=1;
      frame.seed=String(job.seed).trim()===''?crypto.getRandomValues(new Uint32Array(1))[0]:(Number(job.seed)+index)>>>0;
      return frame;
    });
    task={id:++generationJobSerial,imageId:request.target.kind==='image'?request.target.image_id:null,
      autoGeneration:true,maxCost:receipt.maxCost??0,
      reviewSelection:{pid:request.pid,model:request.model,reasoning:request.reasoning,workspace_id:request.workspaceId,chatgpt_profile_id:request.profileId},
      reviewGoal:request.instructionText,
      sourceWorkspace:receipt.sourceWorkspace,sourceLocalFilter:clone(receipt.sourceLocalFilter),
      job,filter:mergeWorkspaceSendFilter(snapshot.filter,receipt.sourceLocalFilter),frames,folder:snapshot.folder,count,started:0,completed:0,cancelled:false,pending:new Set(),states:{},failed:[]};
    request.autoGenerationTaskId=task.id;
    void publishAIGenerationStatus(request,'submitted','已提交自动生图',task);
    const completion=runGenerationTask(task,false);
    void publishAIGenerationStatus(request,'running','排队 / 生成中',task);
    void completion.then(()=>publishAIGenerationStatus(request,task.cancelled?'cancelled':'completed',
      (task.cancelled?'已取消；':'')+generationSavedText(task),task),error=>{
      request.autoGenerationError=error.message||String(error);
      void publishAIGenerationStatus(request,'error',request.autoGenerationError,task);
      toast('AI 已填入；自动生图失败：'+request.autoGenerationError,true);
    });
  }catch(error){
    request.autoGenerationError=error.message||String(error);
    void publishAIGenerationStatus(request,'error',request.autoGenerationError,task);
    toast('AI 已填入；自动生图未提交：'+request.autoGenerationError,true);
  }
}

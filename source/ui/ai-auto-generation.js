'use strict';
let aiAutoGenerateEnabled=false;
const aiAutoGenerationRequests=new Set();
async function rememberAIAppliedTarget(target,plan,applied,request=null){
  if(!request)return;
  const receipt=applied?{enabled:aiAutoGenerateEnabled,snapshot:null,error:null}:null;
  request.autoGenerationReceipt=receipt;
  if(!receipt?.enabled)return;
  try{receipt.snapshot=await api.ai_auto_generation_snapshot(target,plan);}
  catch(error){receipt.error=error.message||String(error);}
}
function syncAIAutoGenerationUI(){
  const input=$('aiAutoGenerate');if(!input)return;
  input.checked=aiAutoGenerateEnabled;
  input.closest('label').classList.toggle('active',aiAutoGenerateEnabled);
}
function bindAIAutoGeneration(enabled){
  aiAutoGenerateEnabled=enabled;
  const label=document.createElement('label');label.className='ai-auto-generation';
  label.title='开启后，AI 成功填入提示词时，按对应任务当前参数自动生成；手动输入或切图不会触发。';
  label.innerHTML='<input id="aiAutoGenerate" type="checkbox"><span>AI 填入后生图</span>';
  $('imagePromptVersions').after(label);
  const input=$('aiAutoGenerate');
  input.onchange=async()=>{
    const before=aiAutoGenerateEnabled,next=input.checked;
    aiAutoGenerateEnabled=next;input.disabled=true;syncAIAutoGenerationUI();
    try{await api.save_ai_auto_generate(next);}
    catch(error){aiAutoGenerateEnabled=before;syncAIAutoGenerationUI();toast('自动生图开关未保存：'+(error.message||String(error)),true);}
    finally{input.disabled=false;}
  };
  syncAIAutoGenerationUI();
}
function publishAIGenerationStatus(request,status,message,task=null){
  const completed=task?task.completed:0,taskId=task?task.id:null;
  const write=async()=>{
    const state=await api.ai_generation_status(request.pid,request.id,status,message,taskId,completed,request.workspaceId);
    updateAIRequest(request,state);
  };
  request.autoGenerationStatusSave=(request.autoGenerationStatusSave||Promise.resolve()).then(write,write)
    .catch(error=>toast('自动生图状态更新失败：'+(error.message||String(error)),true));
  return request.autoGenerationStatusSave;
}
async function maybeAutoGenerateAI(request){
  const receipt=request.autoGenerationReceipt;
  if(!request.applied||!request.owned||!request.dispatched||!['prompt','paste','filter'].includes(request.operation)
    ||!receipt?.enabled||aiAutoGenerationRequests.has(request.id))return;
  aiAutoGenerationRequests.add(request.id);
  if(!aiAutoGenerateEnabled){void publishAIGenerationStatus(request,'cancelled','开关已关闭，未提交生图');return;}
  if(receipt.error){
    request.autoGenerationError=receipt.error;
    void publishAIGenerationStatus(request,'error','AI 已填入；生成快照未取得：'+receipt.error);
    toast('AI 已填入；生成快照未取得：'+receipt.error,true);return;
  }
  const snapshot=receipt.snapshot;
  if(!snapshot){request.autoGenerationSkipped=true;void publishAIGenerationStatus(request,'skipped','AI 已填入；目标内容已变化，未自动生图');return;}
  let task=null;
  try{
    const job={...clone(snapshot.draft),advanced_prompts_enabled:snapshot.advanced_prompts_enabled},count=Number(job.count);
    if(!Number.isInteger(count)||count<1||count>50)throw new Error('张数范围 1–50');
    const frames=Array.from({length:count},(_,index)=>{
      const frame=clone(job);frame.count=1;
      frame.seed=String(job.seed).trim()===''?crypto.getRandomValues(new Uint32Array(1))[0]:(Number(job.seed)+index)>>>0;
      return frame;
    });
    task={id:++generationJobSerial,imageId:request.target.kind==='image'?request.target.image_id:null,
      job,filter:clone(snapshot.filter),frames,folder:snapshot.folder,count,started:0,completed:0,cancelled:false,pending:new Set(),states:{},failed:[]};
    request.autoGenerationTaskId=task.id;
    void publishAIGenerationStatus(request,'submitted','已提交自动生图',task);
    const completion=runGenerationTask(task,false);
    void publishAIGenerationStatus(request,'running','排队 / 生成中',task);
    void completion.then(()=>publishAIGenerationStatus(request,task.cancelled?'cancelled':'completed',
      task.cancelled?'已取消；已保存 '+task.completed+' 张':'已保存 '+task.completed+' 张',task),error=>{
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

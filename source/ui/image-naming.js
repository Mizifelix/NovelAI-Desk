'use strict';
const imageNameJobs=new Map(),imageNamingModes=new Map();
function syncImageNamingUI(){
  const button=$('imageAINameBtn');if(!button)return;
  const id=selected?.id,job=id?imageNameJobs.get(id):null,model=currentAIModel();
  const running=!!job?.request.running;
  button.disabled=!id||selected.missing||running||switchingImage||chatActionsBusy()||!model||!aiOptionsReady();
  button.textContent=running?'命名中…':'AI 命名';
  $('imageAINameMode').disabled=!id||running;
  $('imageAINameMode').value=id?(imageNamingModes.get(id)||'image'):'image';
  const provider=$('aiProvider').selectedOptions[0];
  $('imageAINameModel').textContent=model||'先选择 AI 模型';
  $('imageAINameModel').title=(provider?provider.textContent+' · ':'')+model+'；使用 AI 助手当前连接';
  $('imageAINameStatus').textContent=job?.message||'';
  $('imageAINameStatus').classList.toggle('error',!!job?.error);
  $('imageAINameCandidate').hidden=!job?.result||job.result.renamed||running;
  $('imageAINameCandidate').disabled=!id||selected.missing;
}
async function requestImageAIName(){
  if(!selected||selected.missing||switchingImage||chatActionsBusy())return;
  const imageId=selected.id;
  if(imageNameJobs.get(imageId)?.request.running)return;
  let request=null,job=null,failure=null;
  try{
    const selection=clone(aiRequestSelection()),mode=$('imageAINameMode').value;
    const profileId=selection.pid==='chatgpt'?chatState.active:null,workspaceId='image:'+imageId;
    request=beginAIRequest(selection,'image_name',{workspaceId,cid:'',conversationTitle:'',
      workspaceTitle:selected.title,target:{kind:'image',image_id:imageId},profileId});
    job={request,result:null,error:null,inputTitle:$('imageTitle').value,message:mode==='image'?'正在看图命名…':'正在按图片记录的提示词命名…'};
    imageNameJobs.set(imageId,job);syncImageNamingUI();
    request.dispatched=true;
    const result=await api.ai_name_image(selection.pid,imageId,selection.model,selection.reasoning,request.id,mode,profileId,workspaceId);
    job.result=result;
    job.message=result.renamed?'已命名：'+result.title:'建议名：'+result.title+' · '+result.message;
    request.message=job.message;request.applied=result.renamed;
    // A background naming result belongs to its captured image, never the newly selected image.
    if(result.renamed&&selected?.id===imageId){
      selected=result.image;
      if($('imageTitle').value===job.inputTitle)$('imageTitle').value=selected.title;
      $('imageTitle').title=selected.path;
      if($('imagePreviewDialog').open)updateImagePreview();
    }
    await refreshImages(true);
    await recordAIApply(request,result.renamed,job.message);
    toast(result.renamed?'已为“'+result.old_title+'”命名：'+result.title:job.message,!result.renamed);
  }catch(error){
    failure=error;
    const message=(job?.result?.renamed?'图片已改名，后续刷新失败：':'AI 命名失败：')+(error.message||String(error));
    if(job){job.error=error;job.message=message;}
    if(request)request.message=message;
    toast(message,true);
  }finally{
    if(request)await endAIRequest(request,failure);
    syncImageNamingUI();
  }
}
function bindImageNaming(){
  const row=document.createElement('div');row.className='image-ai-name-row';
  const mode=document.createElement('select');mode.id='imageAINameMode';mode.setAttribute('aria-label','AI 命名依据');
  mode.add(new Option('看图命名','image'));mode.add(new Option('按提示词命名','prompt'));
  mode.title='看图：发送所选图片给当前 AI；按提示词：不发送图片，仅依据图片记录';
  mode.onchange=()=>{if(selected)imageNamingModes.set(selected.id,mode.value);};
  const button=document.createElement('button');button.id='imageAINameBtn';button.type='button';button.className='accent-btn';button.textContent='AI 命名';
  button.title='使用当前 AI 模型，一键同步修改图片名称、PNG 文件和参数文件；会调用 AI';
  button.onclick=requestImageAIName;
  const model=document.createElement('span');model.id='imageAINameModel';
  row.append(mode,button,model);
  const result=document.createElement('div');result.className='image-ai-name-result';
  const status=document.createElement('span');status.id='imageAINameStatus';status.setAttribute('role','status');
  const candidate=document.createElement('button');candidate.id='imageAINameCandidate';candidate.type='button';candidate.className='text-btn';candidate.textContent='填入名称';candidate.hidden=true;
  candidate.title='仅填入名称框，检查后点击“改名”';
  candidate.onclick=()=>{
    const job=selected&&imageNameJobs.get(selected.id);
    if(job?.result&&!job.result.renamed){$('imageTitle').value=job.result.title;$('imageTitle').focus();$('imageTitle').select();}
  };
  result.append(status,candidate);
  document.querySelector('.image-filebar').after(row,result);
  syncImageNamingUI();
}

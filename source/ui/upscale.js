'use strict';

for(const button of $('imageEditTools').querySelectorAll('[data-image-tool]')){
  button.onclick=()=>openImageTool(selected.id,button.dataset.imageTool);
}

function openImageTool(id,mode){
  if(mode!=='upscale')return openImageEdit(id,mode);
  if(!$('accountBtn').classList.contains('connected'))return $('accountDialog').showModal();
  return openUpscaleDialog(id);
}

function openUpscaleDialog(id){
  const dialog=$('upscaleDialog'),fit=$('upscaleFit');
  const confirm=$('upscaleConfirm'),balance=$('upscaleBalance');
  let ticket=0;
  const refresh=async()=>{
    const serial=++ticket;
    confirm.disabled=true;
    $('upscaleSizes').textContent='';
    $('upscaleFitRow').hidden=true;
    fit.checked=false;
    $('upscaleEstimate').textContent='';
    balance.textContent='正在核对尺寸和余额…';
    let quote;
    try{
      quote=await api.quote_upscale(id,2,true);
    }catch(error){
      if(dialog.open&&serial===ticket)balance.textContent=error.message;
      return;
    }
    if(!dialog.open||serial!==ticket)return;
    setAccount(quote.account);
    scheduleCost();
    $('upscaleSizes').textContent=quote.width+' × '+quote.height+' → '+quote.output_width+' × '+quote.output_height;
    $('upscaleFitRow').hidden=!quote.exceeds_limit;
    $('upscaleFitSize').textContent=quote.input_width+' × '+quote.input_height;
    $('upscaleEstimate').textContent=quote.reason;
    balance.textContent='预计 '+quote.total+' 点 · 当前余额 '+quote.balance+' 点'+(quote.affordable?'':' · 余额不足');
    confirm.textContent='确认 '+quote.scale+'× 放大 · '+quote.total+' 点';
    fit.onchange=()=>{confirm.disabled=!quote.affordable||(quote.exceeds_limit&&!fit.checked);};
    fit.onchange();
    confirm.onclick=()=>{
      confirm.disabled=true;
      dialog.close();
      return runUpscale(id,quote,fit.checked);
    };
  };
  $('upscaleCancel').onclick=()=>dialog.close();
  dialog.onclose=()=>{ticket++;};
  dialog.showModal();
  return refresh();
}

async function runUpscale(imageId,quote,fit){
  if([...generationJobs.values()].some(job=>job.upscaleSource===imageId))return toast('该图正在放大');
  const requestId='upscale:'+imageId+':'+newPromptCoreId();
  const task={id:++generationJobSerial,imageId,...captureWorkspaceSendFilter('image:'+imageId),
    upscaleSource:imageId,count:1,started:0,completed:0,pending:new Set(),states:{},cancelled:false};
  generationJobs.set(task.id,task);
  renderGenerationJobs();
  let message='';
  try{
    await flushSendFilterWrites();
    if(task.cancelled){message='已取消等待放大';return;}
    task.started=1;
    task.pending.add(requestId);
    renderGenerationJobs();watchGenerationStatus();
    const result=await api.upscale_image(imageId,quote.scale,quote.total,null,fit,requestId);
    task.pending.delete(requestId);
    if(result.status==='cancelled')message='已取消等待放大';
    else if(result.status==='generated'){
      task.completed=1;
      inheritWorkspaceSendFilter(task.sourceLocalFilter,result.ids);
      if(result.account)setAccount(result.account);
      message=quote.scale+'× 放大已入库';
      if(result.balance_error)message+=' · 刷新余额失败：'+result.balance_error;
      await revealImage(result.ids[0]);
    }else{
      setAccount(result.quote.account);
      message=result.status==='insufficient'?'余额不足，未放大':'尺寸或费用已变化，请重新确认放大';
    }
    toast(message,!!result.balance_error||!['generated','cancelled'].includes(result.status));
  }catch(error){
    message=(task.completed?'放大已入库，显示失败：':'放大失败：')+error.message;
    toast(message,true);
  }finally{
    generationJobs.delete(task.id);
    renderGenerationJobs(message);
    scheduleCost();
  }
}

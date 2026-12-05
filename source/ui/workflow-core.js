'use strict';
const workflowCoreJobs=new Map();
let workflowCoreReview=null;
const workflowCoreKey=(projectId,sceneId,imageId)=>JSON.stringify([projectId,sceneId,imageId]);
function workflowCoreState(scene){
  return scene.core_recognition?.scene_id===scene.id?scene.core_recognition:{scene_id:scene.id,automatic:true,images:{}};
}
function workflowCoreSignature(scene){
  return JSON.stringify({image_id:scene.image_id,locked:scene.locked,core:scene.basis.core,
    characters:scene.basis.characters.map(c=>({core_id:c.core_id,name:c.name,core:c.core}))});
}
function mergeWorkflowCore(scene,proposal,{overwrite=false,targets=null,unlock=false}={}){
  const next=clone(scene);ensurePromptCores(next.basis);
  let changed=0,skipped=0;
  const fill=(owner,source)=>{
    for(const side of ['positive','negative']){
      if((!overwrite&&!source[side].trim())||owner.core[side]===source[side])continue;
      if((advancedPromptsActive()&&owner.core[side+'_locked'])||(!overwrite&&owner.core[side].trim())){++skipped;continue;}
      owner.core[side]=source[side];++changed;
    }
  };
  fill(next.basis,proposal.core);
  const used=new Set();
  proposal.characters.forEach((character,index)=>{
    const target=targets?targets[index]:(index<scene.basis.characters.length?scene.basis.characters[index].core_id:'new');
    if(target==='skip'){++skipped;return;}
    if(target!=='new'&&used.has(target))throw new Error('同一个角色不能接收两份识别结果');
    used.add(target);
    let owner=target==='new'?null:next.basis.characters.find(c=>c.core_id===target);
    if(target!=='new'&&!owner)throw new Error('角色列表已改变，请重新打开识别结果');
    // Visual ordering alone cannot identify an already named character.
    if(!targets&&owner&&owner.name.trim()&&!/^角色\s*\d+$/.test(owner.name.trim())){++skipped;return;}
    if(!owner){
      if(next.locked&&!unlock){++skipped;return;}
      if(next.basis.characters.length>=22)throw new Error('单镜最多支持 22 个角色');
      if(unlock)next.locked=false;
      owner=newPromptCharacter(character.name);next.basis.characters.push(owner);
      next.actions.push({positive:'',negative:''});++changed;
    }
    fill(owner,character.core);
  });
  return {scene:next,changed,skipped};
}
function syncWorkflowCoreUI(){
  if(!$('workflowCoreRun'))return;
  if(!workflowActive){$('workflowCoreDialog').close();return;}
  const scene=workflowScene(),state=workflowCoreState(scene),record=state.images[scene.image_id];
  const job=workflowCoreJobs.get(workflowCoreKey(workflow.id,scene.id,scene.image_id)),running=!!job?.request.running;
  $('workflowCoreAuto').checked=state.automatic;
  $('workflowCoreRun').disabled=!scene.image_id||running||!aiWorkspaceReady||chatActionsBusy()||!currentAIModel()||!aiOptionsReady();
  $('workflowCoreRun').textContent=running?'识别中…':record?'重新识别':'识别核心';
  $('workflowCoreModel').textContent=currentAIModel()||'选择 AI';
  $('workflowCoreReview').hidden=!record?.result;
  $('workflowCoreStatus').textContent=!scene.image_id?'先为本镜选一张图片':job?.message||
    (record?.status==='running'?'上次识别未完成，可重新识别':record?.message||'');
  $('workflowCoreStatus').classList.toggle('error',!!job?.error||record?.status==='error');
  if(workflowCoreReview&&(workflowCoreReview.projectId!==workflow.id||workflowCoreReview.sceneId!==scene.id||workflowCoreReview.imageId!==scene.image_id))$('workflowCoreDialog').close();
}
function queueWorkflowCoreWrite(target,change){
  const write=async()=>{
    const project=clone(workflow?.id===target.projectId?workflow:await api.workflow(target.projectId));
    const scene=project.scenes.find(s=>s.id===target.sceneId);
    if(!scene)throw new Error('对应分镜已不存在，未写入其他分镜');
    if(scene.image_id!==target.imageId)throw new Error('本镜图片已更换，识别结果未写入');
    const before=clone(scene),result=change(scene);
    await api.save_workflow_core(project,target.sceneId,target.imageId);
    if(workflow?.id===target.projectId){
      const live=workflow.scenes.find(s=>s.id===target.sceneId);
      if(live&&live.image_id===target.imageId){
        const fields=['basis','actions','locked'],same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
        const changed=fields.some(key=>!same(scene[key],before[key]));
        const conflict=changed&&fields.some(key=>!same(live[key],before[key]));
        if(!conflict)for(const key of fields)if(!same(scene[key],before[key]))live[key]=clone(scene[key]);
        const previousRecord=workflowCoreState(before).images[target.imageId],record=workflowCoreState(scene).images[target.imageId];
        if(!same(record,previousRecord)&&same(workflowCoreState(live).images[target.imageId],previousRecord))saveWorkflowCoreRecord(live,target.imageId,clone(record));
        if(conflict){
          if(result){result.changed=0;result.localConflict=true;}
          const currentRecord=workflowCoreState(live).images[target.imageId];
          if(currentRecord)currentRecord.message='本镜正在编辑，识别结果已保留，请查看后填入';
          await api.save_workflow_core(clone(workflow),target.sceneId,target.imageId);
        }
      }
    }
    if(workflowActive&&workflow.id===target.projectId&&workflow.active===target.sceneId){
      draft=composeWorkflowDraft();renderWorkflowBasisSummary();renderWorkflowPromptFields();
      syncWorkflowCoreUI();schedulePromptTokens();renderPresetUndo();
    }
    return result;
  };
  saveChain=saveChain.then(write,write);return saveChain;
}
function saveWorkflowCoreRecord(scene,imageId,record){
  const state=workflowCoreState(scene);state.images[imageId]=record;scene.core_recognition=state;
}
async function requestWorkflowCore(manual=false){
  if(!workflowActive)return;
  const scene=workflowScene(),projectId=workflow.id,imageId=scene.image_id,state=workflowCoreState(scene);
  if(!imageId||(!manual&&(!state.automatic||state.images[imageId])))return;
  const key=workflowCoreKey(projectId,scene.id,imageId);
  if(workflowCoreJobs.get(key)?.request.running)return;
  if(!aiWorkspaceReady||chatActionsBusy()||!currentAIModel()||!aiOptionsReady())return;
  const target={projectId,sceneId:scene.id,imageId};
  let job=null,request=null,failure=null,coreSaved=false;
  try{
    const selection=clone(aiRequestSelection()),profileId=selection.pid==='chatgpt'?chatState.active:null;
    const workspaceId='workflow:'+projectId+':'+scene.id;
    request=beginAIRequest(selection,'workflow_core',{workspaceId,cid:'',conversationTitle:'',workspaceTitle:workflow.name+' · '+scene.title,
      target:{kind:'workflow',project_id:projectId,scene_id:scene.id,image_id:imageId},profileId});
    job={...target,request,signature:workflowCoreSignature(scene),message:'正在识别本镜画风与角色…',error:null};
    workflowCoreJobs.set(key,job);syncWorkflowCoreUI();
    await flush();
    await queueWorkflowCoreWrite(target,current=>{
      const previous=workflowCoreState(current).images[imageId];
      saveWorkflowCoreRecord(current,imageId,{...previous,status:'running',requested_model:selection.model,message:job.message});
    });
    request.dispatched=true;
    const result=await api.ai_recognize_workflow_core(selection.pid,projectId,target.sceneId,imageId,selection.model,selection.reasoning,request.id,profileId,workspaceId);
    job.result=result;
    const outcome=await queueWorkflowCoreWrite(target,current=>{
      let changed=0,skipped=0;
      const unchanged=workflowCoreSignature(current)===job.signature;
      if(!manual&&unchanged){
        const merged=mergeWorkflowCore(current,result);changed=merged.changed;skipped=merged.skipped;
        current.basis=merged.scene.basis;current.actions=merged.scene.actions;current.locked=merged.scene.locked;
      }
      job.message=manual?'识别完成，可编辑后填入':!unchanged?'识别完成；编辑内容已变化，请查看后填入':changed?
        (skipped?'已填入空白核心；已有或锁定内容已保留':'已填入本镜画风与角色核心'):'识别完成；已有或锁定内容已保留，可查看后填入';
      saveWorkflowCoreRecord(current,imageId,{status:'ready',model:selection.model,result:clone(result),message:job.message});
      return {changed};
    });
    coreSaved=!!outcome.changed;
    if(outcome.localConflict)job.message='本镜正在编辑，识别结果已保留，请查看后填入';
    await recordAIApply(request,!!outcome.changed,job.message);
    if(manual&&workflowActive&&workflow.id===projectId&&workflow.active===target.sceneId&&workflowScene().image_id===imageId)openWorkflowCoreReview();
  }catch(error){
    failure=error;
    if(job){job.error=error;job.message=(coreSaved?'核心已填入，后续状态记录失败：':'核心识别失败：')+(error.message||String(error));}
    if(request)request.message=job.message;
    if(job)await queueWorkflowCoreWrite(target,current=>{
      const previous=workflowCoreState(current).images[imageId];
      saveWorkflowCoreRecord(current,imageId,{...previous,status:'error',message:job.message});
    }).catch(saveError=>{job.message+='；状态未保存：'+(saveError.message||String(saveError));});
    toast(job?job.message:error.message||String(error),true);
  }finally{
    if(request)await endAIRequest(request,failure);
    syncWorkflowCoreUI();
  }
}
function openWorkflowCoreReview(){
  const scene=workflowScene(),record=workflowCoreState(scene).images[scene.image_id];
  workflowCoreReview={projectId:workflow.id,sceneId:scene.id,imageId:scene.image_id,signature:workflowCoreSignature(scene),result:clone(record.result)};
  const field=(index,side,value)=>'<label><span>'+ (side==='positive'?'正面核心':'负面核心')+'</span><textarea data-core-review="'+index+':'+side+'" spellcheck="false">'+escapeHTML(value)+'</textarea></label>';
  const owner=(entry,index)=>'<section><h3>'+escapeHTML(index<0?'画风核心':entry.name)+'</h3>'+(index<0?'':
    '<select data-core-target="'+index+'" aria-label="填入角色"><option value="new">新建角色</option>'+scene.basis.characters.map((c,i)=>'<option value="'+escapeHTML(c.core_id)+'" '+(i===index?'selected':'')+'>'+escapeHTML(c.name||'角色 '+(i+1))+'</option>').join('')+'<option value="skip">不填入</option></select>')+
    field(index,'positive',entry.core.positive)+field(index,'negative',entry.core.negative)+'</section>';
  $('workflowCoreReviewContent').innerHTML=owner({core:record.result.core},-1)+record.result.characters.map(owner).join('');
  $('workflowCoreOverwrite').checked=false;$('workflowCoreUnlock').checked=false;
  $('workflowCoreUnlockRow').hidden=!scene.locked;
  $('workflowCoreReviewTitle').textContent=scene.title+' · '+record.model;
  $('workflowCoreDialog').showModal();
}
async function applyWorkflowCoreReview(){
  const review=workflowCoreReview,result=clone(review.result),targets=[];
  for(const field of $('workflowCoreReviewContent').querySelectorAll('[data-core-review]')){
    const [index,side]=field.dataset.coreReview.split(':');
    (Number(index)<0?result.core:result.characters[Number(index)].core)[side]=field.value;
  }
  for(const select of $('workflowCoreReviewContent').querySelectorAll('[data-core-target]'))targets[Number(select.dataset.coreTarget)]=select.value;
  const options={overwrite:$('workflowCoreOverwrite').checked,unlock:$('workflowCoreUnlock').checked,targets};
  $('workflowCoreApply').disabled=true;
  try{
    const outcome=await queueWorkflowCoreWrite(review,scene=>{
      if(workflowCoreSignature(scene)!==review.signature)throw new Error('本镜核心或角色已变化，请重新打开识别结果再填入');
      const merged=mergeWorkflowCore(scene,result,options);
      scene.basis=merged.scene.basis;scene.actions=merged.scene.actions;scene.locked=merged.scene.locked;
      const record=workflowCoreState(scene).images[review.imageId];
      saveWorkflowCoreRecord(scene,review.imageId,{...record,message:merged.skipped?'已填入；未勾选替换或已锁定的核心保持不变':'已填入本镜核心'});
      return merged;
    });
    $('workflowCoreDialog').close();toast(outcome.changed?'已填入对应分镜；场景、动作和生图参数保持不变':'没有可写入的变化；请检查锁定及替换选项');
    const job=workflowCoreJobs.get(workflowCoreKey(review.projectId,review.sceneId,review.imageId));
    if(job){job.message=outcome.localConflict?'本镜正在编辑，识别结果已保留，请查看后填入':'已处理识别结果';if(!job.request.applied&&['ready','not_applied'].includes(job.request.activity.status))await recordAIApply(job.request,!!outcome.changed,job.message);}
  }catch(error){toast(error.message||String(error),true);}
  finally{$('workflowCoreApply').disabled=false;syncWorkflowCoreUI();}
}
function bindWorkflowCore(){
  const row=document.createElement('div');row.className='workflow-core-tools';
  row.innerHTML='<label><input id="workflowCoreAuto" type="checkbox" checked>自动识别核心</label><button id="workflowCoreRun" type="button" class="accent-btn">识别核心</button><button id="workflowCoreModel" type="button" class="text-btn" title="切换 AI 后可重新识别"></button><button id="workflowCoreReview" type="button" class="quiet" hidden>查看 / 填入</button><span id="workflowCoreStatus" role="status"></span>';
  $('basisBtn').after(row);
  const dialog=document.createElement('dialog');dialog.id='workflowCoreDialog';dialog.className='workflow-core-dialog';
  dialog.innerHTML='<div class="dialog-head"><h2 id="workflowCoreReviewTitle">核心识别结果</h2><button type="button" id="workflowCoreClose" class="quiet">关闭</button></div><div id="workflowCoreReviewContent"></div><div class="workflow-core-review-actions"><label><input id="workflowCoreOverwrite" type="checkbox">替换已有的未锁定核心</label><label id="workflowCoreUnlockRow"><input id="workflowCoreUnlock" type="checkbox">解锁本镜基础，允许添加角色</label><button id="workflowCoreApply" type="button" class="accent-btn">填入本镜</button></div>';
  document.body.append(dialog);
  $('workflowCoreRun').onclick=()=>requestWorkflowCore(true);
  $('workflowCoreReview').onclick=openWorkflowCoreReview;
  $('workflowCoreClose').onclick=()=>dialog.close();
  $('workflowCoreApply').onclick=applyWorkflowCoreReview;
  $('workflowCoreAuto').onchange=async()=>{
    const scene=workflowScene(),state=workflowCoreState(scene);state.automatic=$('workflowCoreAuto').checked;scene.core_recognition=state;
    await flush();syncWorkflowCoreUI();if(state.automatic)requestWorkflowCore();
  };
  $('workflowCoreModel').onclick=()=>{
    if(document.body.classList.contains('ai-hidden')||document.body.classList.contains('focus-editor'))$('toggleAI').click();
    document.querySelector('[data-left-tab="chat"]').click();$('aiProvider').focus();
  };
  syncWorkflowCoreUI();
}

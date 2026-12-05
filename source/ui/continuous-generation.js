'use strict';
const continuousViews=new Map();
let continuousView=null,continuousDisplayKey=null,continuousFollowingView=null;
function continuousTaskImageIds(){
  const ids=new Set();
  for(const view of continuousViews.values()){
    if(!view.busy)continue;
    const id=view.workspace.startsWith('image:')?view.workspace.slice(6):view.imageId;
    if(id)ids.add(id);
  }
  return ids;
}
function stashContinuousView(){
  if(!continuousView)return;
  continuousView.config=continuousConfig();
  continuousView.follow=$('continuousFollow').checked;
  continuousView.open=!$('continuousPanel').hidden;
  continuousView.steps=[...$('continuousSteps').querySelectorAll('textarea')].map(t=>t.value);
}
function renderContinuousView(view){
  if(view!==continuousView)return;
  const c=view.config;
  $('continuousOpening').value=c.opening;$('continuousEnding').value=c.ending;$('continuousNodes').value=c.nodes;
  $('continuousCount').value=c.count;$('continuousUseImage').checked=c.use_image;$('continuousUsePrompt').checked=c.use_prompt;
  $('continuousFollow').checked=view.follow;$('continuousPanel').hidden=!view.open;
  $('continuousOpen').setAttribute('aria-expanded',String(view.open));
  continuousRenderSteps(view.steps,view);continuousResults(view.results,view);
  continuousStatus(view.message,view.error,view);continuousControls(view);
}
function syncContinuousWorkspace(){
  const workspace=currentAIWorkspace(),pid=currentAI(),key=JSON.stringify([workspace,pid]);
  if(continuousDisplayKey===key)return;
  stashContinuousView();
  let view=continuousFollowingView?.pid===pid&&!continuousViews.get(key)?.busy?continuousFollowingView:continuousViews.get(key);
  if(!view){
    view={key,workspace,pid,run:null,busy:false,loading:true,config:{opening:'',ending:'',nodes:'',count:5,use_image:false,use_prompt:true},
      steps:[],results:{completed:[]},follow:true,open:false,message:'读取本分区记录…',error:false};
    continuousViews.set(key,view);
    view.loaded=api.continuous_last(workspace,pid).then(saved=>{
      if(saved){view.config=saved.config;view.steps=saved.steps;view.results=saved;
        view.message=`上次已保存 ${saved.completed.length}/${saved.config.count} 张${saved.error?' · '+saved.error:''}；重启不会自动继续扣费，请重新规划。`;}
      else view.message='';
    }).catch(error=>{view.message='连续出图记录读取失败：'+error.message;view.error=true;})
      .finally(()=>{view.loading=false;renderContinuousView(view);});
  }
  continuousView=view;continuousDisplayKey=key;renderContinuousView(view);
}
function continuousConfig(){
  return {opening:$('continuousOpening').value,ending:$('continuousEnding').value,nodes:$('continuousNodes').value,
    count:Number($('continuousCount').value),use_image:$('continuousUseImage').checked,use_prompt:$('continuousUsePrompt').checked};
}
function continuousStatus(message,error=false,view=continuousView){
  view.message=message;view.error=error;if(view!==continuousView)return;
  $('continuousStatus').textContent=message;$('continuousStatus').classList.toggle('error',error);
}
function continuousControls(view=continuousView){
  refreshGalleryTaskOrder();refreshV2WorkspaceTabs();
  if(view!==continuousView)return;
  const continuousRun=view.run,continuousBusy=view.busy||view.loading;
  for(const id of ['continuousOpening','continuousEnding','continuousNodes','continuousCount','continuousUseImage','continuousUsePrompt','continuousPlan'])$(id).disabled=continuousBusy;
  document.querySelectorAll('[data-continuous-count]').forEach(b=>b.disabled=continuousBusy);
  const fields=[...$('continuousSteps').querySelectorAll('textarea')];
  const ready=continuousRun?.status==='planned';
  $('continuousStart').disabled=continuousBusy||!ready||fields.length!==continuousRun.config.count||fields.some(t=>!t.value.trim());
  $('continuousStop').disabled=!view.busy||view.stopRequested||!!continuousRun?.stopping;
  fields.forEach(t=>{t.disabled=continuousBusy;t.setAttribute('aria-invalid',String(!t.value.trim()));});
}
function setContinuousPanelVisible(visible){
  const panel=$('continuousPanel');
  panel.hidden=!visible;
  $('continuousOpen').setAttribute('aria-expanded',String(visible));
  if(visible)panel.scrollIntoView({block:'nearest'});
}
function continuousRenderSteps(steps,view=continuousView){
  view.steps=steps;if(view!==continuousView)return;
  const host=$('continuousSteps');host.replaceChildren();
  steps.forEach((text,index)=>{
    const label=document.createElement('label'),caption=document.createElement('span'),input=document.createElement('textarea');
    caption.textContent=`第 ${index+1} 张`;input.value=text;input.rows=2;input.placeholder='填写这一张的动作与场景';input.dataset.continuousStep=String(index);
    label.append(caption,input);host.append(label);
  });
}
function continuousResults(state,view=continuousView){
  view.results=state;if(view!==continuousView)return;
  const host=$('continuousResults');host.replaceChildren();
  for(const frame of state.completed){
    for(const id of frame.ids){
      const button=document.createElement('button');button.type='button';button.textContent=`第 ${frame.frame} 张`;button.title=frame.instruction;
      button.onclick=()=>activateGalleryImage(id).catch(error=>continuousStatus(error.message,true));host.append(button);
    }
  }
}
async function planContinuousGeneration(){
  let view=continuousView;
  if(view.busy||view.loading)return;
  stashContinuousView();
  if(view.key!==continuousDisplayKey){
    // Following shows the old task, but a new plan belongs to the currently edited image.
    const input=clone({config:view.config,follow:view.follow,open:view.open});
    continuousDisplayKey=null;syncContinuousWorkspace();view=continuousView;
    if(view.busy)return;
    await view.loaded;
    if(view!==continuousView)return;
    Object.assign(view,input);renderContinuousView(view);
  }
  view.busy=true;view.run=null;view.stopRequested=false;view.imageId=draftImageId;
  continuousRenderSteps([],view);continuousResults({completed:[]},view);continuousControls(view);continuousStatus('正在准备分镜…',false,view);
  try{
    if(workflowActive||switchingImage)throw new Error('请在普通图片工作区启动，等待图片切换完成');
    const config=clone(view.config),selection=clone(aiRequestSelection());
    if(!config.opening.trim()||!config.ending.trim())throw new Error('请填写开头与结尾');
    if(!Number.isInteger(config.count)||config.count<2||config.count>50)throw new Error('总张数须为 2–50，包含开头与结尾');
    const base={...clone(currentCoreReviewDraft()),advanced_prompts_enabled:advancedPromptsActive(),continuous_folder:archiveFolder};
    const run=await api.continuous_create(config,selection,base,effectiveSendFilter(),draftImageId,aiSkillSelection());
    view.run={...run,stopping:false,configStamp:JSON.stringify(config)};continuousControls(view);
    if(view.stopRequested){Object.assign(view.run,await api.continuous_stop(run.id));continuousStatus('已停止，未开始规划或生图',false,view);return;}
    continuousStatus(`正在用 ${run.model} 规划 ${config.count} 张分镜…`,false,view);
    const planned=await api.continuous_plan(run.id);
    Object.assign(view.run,planned);continuousRenderSteps(planned.steps,view);continuousResults(planned,view);
    const missing=planned.steps.flatMap((step,index)=>step?[]:[index+1]);
    continuousStatus(planned.status!=='planned'?'已停止，未开始生图':missing.length
      ? `AI 未给出第 ${missing.join('、')} 张的有效内容。已保留其他分镜，补齐空白即可开始，不必重新规划。`
      : `已规划 ${planned.steps.length} 张 · ${planned.model}；可逐张修改，再开始生图。`,false,view);
  }catch(error){continuousStatus(error.message||String(error),true,view);}
  finally{view.busy=false;continuousControls(view);}
}
async function startContinuousGeneration(){
  const view=continuousView;
  if(view.busy||!view.run||view.run.status!=='planned')return;
  stashContinuousView();const run=view.run;view.busy=true;view.stopRequested=false;continuousControls(view);
  let startRequested=false;
  try{
    if(JSON.stringify(view.config)!==run.configStamp)throw new Error('设置已修改，请重新规划分镜后开始');
    const steps=view.steps.map(t=>t.trim());
    if(steps.length!==run.config.count||steps.some(t=>!t))throw new Error('请补齐所有分镜');
    const quote=await api.continuous_quote(run.id);setAccount(quote.account);
    if(!quote.affordable)throw new Error(`点数不足：预计 ${quote.total} 点，余额 ${quote.balance} 点`);
    if(run.stopping)return;
    if(!confirm(`开始连续生成 ${steps.length} 张？\nNovelAI 预计 ${quote.total} 点；每张另调用 ${run.model} 续写提示词，AI API 费用另计。\n本任务不调用角色识别或自动角色归档。`))return;
    startRequested=true;
    Object.assign(run,await api.continuous_start(run.id,steps,quote.per_image));
    while(!run.stopping&&run.status==='ready'){
      const followStamp=view===continuousView?chatEditorStamp():null;
      const reference=run.config.use_prompt?(run.config.use_image?'正在参考上一张图片和提示词续写':'正在读取上一张提示词并续写'):(run.config.use_image?'正在参考上一张图片生成提示词':'正在按分镜生成提示词');
      continuousStatus(`第 ${run.completed.length+1}/${steps.length} 张 · ${reference}…`,false,view);
      const prepared=await api.continuous_prompt(run.id);
      if(run.stopping||prepared.status==='stopped')break;
      const merged=planChatReplacement(prepared.prompts,prepared.draft,null,prepared.filter,prepared.draft,prepared.draft.advanced_prompts_enabled).draft;
      const frame={...clone(merged),count:1};
      const task={id:++generationJobSerial,imageId:prepared.source_id,job:frame,frames:[frame],filter:prepared.filter,
        folder:prepared.draft.continuous_folder,count:1,started:0,completed:0,cancelled:false,pending:new Set(),states:{},failed:[],
        maxCost:prepared.max_cost,characterSortOptions:null,resultIds:[],continuous:true,
        generateFrame:(value,approved,requestId)=>api.continuous_generate(run.id,value,requestId)};
      run.task=task;continuousStatus(`第 ${prepared.index+1}/${steps.length} 张 · 正在生图…`,false,view);
      await runGenerationTask(task,false);
      run.task=null;Object.assign(run,await api.continuous_state(run.id));continuousResults(run,view);
      if(view===continuousView&&$('continuousFollow').checked&&!run.stopping&&!workflowActive&&!switchingImage&&draftImageId===prepared.source_id&&chatEditorStamp()===followStamp&&task.resultIds.length===1){
        continuousFollowingView=view;
        try{await activateGalleryImage(task.resultIds[0],true);}
        finally{continuousFollowingView=null;}
      }
    }
    Object.assign(run,await api.continuous_state(run.id));continuousResults(run,view);
    continuousStatus(`${run.status==='completed'?'已完成':'已停止'} · 已保存 ${run.completed.length}/${run.config.count} 张`,false,view);
  }catch(error){
    if(startRequested){
      await api.continuous_stop(run.id);
      Object.assign(run,await api.continuous_state(run.id));continuousResults(run,view);
    }
    continuousStatus(`${startRequested?'已暂停':'未开始生图，分镜已保留'} · 已保存 ${run.completed.length}/${run.config.count} 张 · ${error.message||String(error)}`,true,view);
  }finally{view.busy=false;continuousControls(view);}
}
async function stopContinuousGeneration(view=continuousView){
  if(!view.busy)return;
  view.stopRequested=true;const run=view.run;
  if(run){run.stopping=true;if(run.task)run.task.cancelled=true;}
  continuousControls(view);continuousStatus('停止后续中；已发送的请求可能仍会完成并计费。',false,view);
  if(run)Object.assign(run,await api.continuous_stop(run.id));
}
async function bindContinuousGeneration(){
  const panel=document.createElement('section');panel.id='continuousPanel';panel.className='continuous-panel';panel.hidden=true;panel.setAttribute('aria-label','连续出图');
  panel.innerHTML=`<div class="continuous-window-title"><strong>连续出图</strong><button id="continuousClose" type="button" aria-label="收起连续出图面板">收起</button></div><div class="continuous-fields">
    <label>开头<textarea id="continuousOpening" rows="2" placeholder="第一张的场景与状态"></textarea></label>
    <label>结尾<textarea id="continuousEnding" rows="2" placeholder="最后一张希望到达的状态"></textarea></label>
    <label>中间节点（可选）<textarea id="continuousNodes" rows="2" placeholder="按顺序写关键变化；留空由 AI 推演"></textarea></label>
    <div class="continuous-row"><span>总张数</span><button type="button" data-continuous-count="5">5 张</button><button type="button" data-continuous-count="10">10 张</button><button type="button" data-continuous-count="20">20 张</button><input id="continuousCount" type="number" min="2" max="50" value="5" aria-label="总张数"></div>
    <div class="continuous-row"><span>参考上一张</span><label><input id="continuousUseImage" type="checkbox">实际图片</label><label><input id="continuousUsePrompt" type="checkbox" checked>提示词</label></div>
    <label class="continuous-follow"><input id="continuousFollow" type="checkbox" checked>生成后跟随新图（手动切图或编辑时不抢占）</label>
    <small>按所选图片或提示词理解场景并续写，不识别角色姓名。可单选、同时选择或都不选；首轮无上一张时按开头生成。规划及逐张续写、生图均可能计费。</small>
    <div class="continuous-row"><button id="continuousPlan" type="button">规划分镜</button><button id="continuousStart" type="button" disabled>开始连续出图</button><button id="continuousStop" type="button" disabled>停止后续</button></div>
    <div id="continuousStatus" role="status" aria-live="polite"></div><div id="continuousSteps"></div><div id="continuousResults" class="continuous-row"></div>
    </div>`;
  const open=document.createElement('button');open.id='continuousOpen';open.type='button';open.className='quiet continuous-launch';open.textContent='连续出图';
  open.setAttribute('aria-expanded','false');open.setAttribute('aria-controls','continuousPanel');
  open.title='展开连续出图；收起面板或切图不会停止后台任务';
  $('reversePromptPanel').before(open,panel);
  open.onclick=()=>setContinuousPanelVisible(panel.hidden);
  $('continuousClose').onclick=()=>setContinuousPanelVisible(false);
  $('continuousSteps').addEventListener('input',()=>continuousControls());
  document.querySelectorAll('[data-continuous-count]').forEach(b=>b.onclick=()=>{$('continuousCount').value=b.dataset.continuousCount;});
  $('continuousPlan').onclick=planContinuousGeneration;$('continuousStart').onclick=startContinuousGeneration;
  $('continuousStop').onclick=()=>{const view=continuousView;return stopContinuousGeneration(view).catch(error=>continuousStatus('停止请求失败：'+error.message,true,view));};
  syncContinuousWorkspace();
}

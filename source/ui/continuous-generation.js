'use strict';
const continuousViews=new Map();
const sequenceDisplayKeys={continuous:null,novel:null};
const sequenceActiveViews={continuous:null,novel:null};
let continuousView=null,continuousDisplayKey=null,continuousFollowingView=null;

const SEQUENCE_UI={
  continuous:{
    mode:'continuous',label:'连续出图',minCount:2,maxCount:50,defaultCount:5,
    openId:'continuousOpen',panelId:'continuousPanel',closeId:'continuousClose',
    countId:'continuousCount',rangeId:'continuousCountRange',countAttr:'data-continuous-count',
    useImageId:'continuousUseImage',usePromptId:'continuousUsePrompt',followId:'continuousFollow',
    planId:'continuousPlan',startId:'continuousStart',stopId:'continuousStop',
    outboundDetailsId:'continuousOutboundDetails',outboundTextId:'continuousOutboundText',
    statusId:'continuousStatus',stepsId:'continuousSteps',resultsId:'continuousResults',
    stepPlaceholder:'填写这一张的动作与场景',
  },
  novel:{
    mode:'novel',label:'小说生图',minCount:1,maxCount:50,defaultCount:5,
    openId:'novelGenOpen',panelId:'novelGenPanel',closeId:'novelGenClose',
    countId:'novelCount',rangeId:'novelCountRange',countAttr:'data-novel-count',
    useImageId:'novelUseImage',usePromptId:'novelUsePrompt',followId:'novelFollow',
    planId:'novelPlan',startId:'novelStart',stopId:'novelStop',
    outboundDetailsId:'novelOutboundDetails',outboundTextId:'novelOutboundText',
    statusId:'novelStatus',stepsId:'novelSteps',resultsId:'novelResults',
    stepPlaceholder:'填写这一幕小说分镜的画面、动作与构图',
  },
};

function sequenceMeta(mode='continuous'){return SEQUENCE_UI[mode==='novel'?'novel':'continuous'];}
function sequenceActiveView(mode='continuous'){return sequenceActiveViews[mode==='novel'?'novel':'continuous'];}
function setSequenceActiveView(mode,view){
  const key=mode==='novel'?'novel':'continuous';
  sequenceActiveViews[key]=view;
  if(key==='continuous')continuousView=view;
}
function sequenceDefaultConfig(mode){
  if(mode==='novel')return {mode:'novel',novel_text:'',guidance:'',count:5,use_image:false,use_prompt:true};
  return {opening:'',ending:'',nodes:'',count:5,use_image:false,use_prompt:true};
}
function sequenceClampCount(value,meta){
  const parsed=Number(value);
  if(!Number.isFinite(parsed))return meta.defaultCount;
  return Math.min(meta.maxCount,Math.max(meta.minCount,Math.round(parsed)));
}
function continuousTaskImageIds(){
  const ids=new Set();
  for(const view of continuousViews.values()){
    if(!view.busy)continue;
    const id=view.workspace.startsWith('image:')?view.workspace.slice(6):view.imageId;
    if(id)ids.add(id);
  }
  return ids;
}
function sequenceReadConfig(mode='continuous'){
  const meta=sequenceMeta(mode);
  const rawCount=$(meta.countId).value.trim();
  const count=rawCount===''?NaN:Number(rawCount);
  if(mode==='novel'){
    return {mode:'novel',novel_text:$('novelText').value,guidance:$('novelGuidance').value,
      count,use_image:$(meta.useImageId).checked,use_prompt:$(meta.usePromptId).checked};
  }
  return {opening:$('continuousOpening').value,ending:$('continuousEnding').value,nodes:$('continuousNodes').value,
    count,use_image:$(meta.useImageId).checked,use_prompt:$(meta.usePromptId).checked};
}
function continuousConfig(){return sequenceReadConfig('continuous');}

function sequenceSyncCountUI(mode,value){
  const meta=sequenceMeta(mode);
  const num=Number(value);
  const clamped=sequenceClampCount(Number.isFinite(num)?num:meta.defaultCount,meta);
  if($(meta.rangeId))$(meta.rangeId).value=String(clamped);
  document.querySelectorAll('['+meta.countAttr+']').forEach(b=>{
    b.classList.toggle('active',Number(b.getAttribute(meta.countAttr))===num);
  });
}
function updateNovelTextStats(){
  const counter=$('novelTextCount');
  if(!counter||!$('novelText'))return;
  const chars=$('novelText').value.trim().length;
  counter.textContent=chars?`${chars} 字`:'0 字';
}
function updateNovelBaseSource(){
  const badge=$('novelBaseSource');
  if(!badge)return;
  if(selected&&!workflowActive){
    const title=(selected.title||'当前图片').trim();
    badge.textContent=`接入当前图：${title.length>20?title.slice(0,20)+'…':title}`;
    badge.title=title;
  } else {
    badge.textContent='当前为空白画稿';
    badge.title='未选中图库图片时，将按当前画稿和小说文本生成';
  }
}
function stashSequenceView(mode='continuous'){
  const view=sequenceActiveView(mode);
  if(!view)return;
  const meta=sequenceMeta(mode);
  if(!$(meta.panelId))return;
  view.config=sequenceReadConfig(mode);
  view.follow=$(meta.followId).checked;
  view.open=!$(meta.panelId).hidden;
  view.steps=[...$(meta.stepsId).querySelectorAll('textarea')].map(t=>t.value);
}
function stashContinuousView(){
  stashSequenceView('continuous');
  stashSequenceView('novel');
}
function renderSequenceView(view){
  if(!view)return;
  const mode=view.mode||'continuous';
  if(view!==sequenceActiveView(mode))return;
  const meta=sequenceMeta(mode),c=view.config;
  if(mode==='novel'){
    $('novelText').value=c.novel_text||'';
    $('novelGuidance').value=c.guidance||'';
    updateNovelTextStats();
    updateNovelBaseSource();
  } else {
    $('continuousOpening').value=c.opening||'';
    $('continuousEnding').value=c.ending||'';
    $('continuousNodes').value=c.nodes||'';
  }
  const displayCount=Number.isFinite(c.count)?c.count:meta.defaultCount;
  $(meta.countId).value=displayCount;
  sequenceSyncCountUI(mode,displayCount);
  $(meta.useImageId).checked=!!c.use_image;
  $(meta.usePromptId).checked=!!c.use_prompt;
  $(meta.followId).checked=!!view.follow;
  $(meta.panelId).hidden=!view.open;
  $(meta.openId).setAttribute('aria-expanded',String(view.open));
  sequenceRenderSteps(view.steps,view);
  sequenceResults(view.results,view);
  sequenceStatus(view.message,view.error,view);
  sequenceControls(view);
}
function renderContinuousView(view){renderSequenceView(view);}

function syncSequenceMode(mode,workspace,pid){
  const key=JSON.stringify([workspace,pid,mode]);
  if(sequenceDisplayKeys[mode]===key){
    if(mode==='novel')updateNovelBaseSource();
    return;
  }
  stashSequenceView(mode);
  let view=continuousFollowingView?.mode===mode&&continuousFollowingView?.pid===pid&&!continuousViews.get(key)?.busy
    ? continuousFollowingView : continuousViews.get(key);
  if(!view){
    view={key,mode,workspace,pid,run:null,busy:false,loading:true,config:sequenceDefaultConfig(mode),
      steps:[],results:{completed:[]},follow:true,open:false,message:'读取本分区记录…',error:false};
    continuousViews.set(key,view);
    view.loaded=api.continuous_last(workspace,pid,mode).then(saved=>{
      if(saved){
        view.config=saved.config;view.steps=saved.steps;view.results=saved;
        view.message=`上次已保存 ${saved.completed.length}/${saved.config.count} 张${saved.error?' · '+saved.error:''}；重启不会自动继续扣费，请重新规划。`;
      } else view.message='';
    }).catch(error=>{view.message=`${sequenceMeta(mode).label}记录读取失败：`+error.message;view.error=true;})
      .finally(()=>{view.loading=false;renderSequenceView(view);});
  }
  setSequenceActiveView(mode,view);
  sequenceDisplayKeys[mode]=key;
  if(mode==='continuous')continuousDisplayKey=key;
  renderSequenceView(view);
}
function syncContinuousWorkspace(){
  const workspace=currentAIWorkspace(),pid=currentAI();
  syncSequenceMode('continuous',workspace,pid);
  syncSequenceMode('novel',workspace,pid);
}
function sequenceStatus(message,error=false,view=continuousView){
  if(!view)return;
  const meta=sequenceMeta(view.mode);
  view.message=message;view.error=error;
  if(view!==sequenceActiveView(view.mode))return;
  $(meta.statusId).textContent=message;
  $(meta.statusId).classList.toggle('error',error);
}
function continuousStatus(message,error=false,view=continuousView){sequenceStatus(message,error,view);}

function sequenceControls(view=continuousView){
  refreshGalleryTaskOrder();refreshV2WorkspaceTabs();
  if(!view)return;
  const mode=view.mode||'continuous',meta=sequenceMeta(mode);
  if(view!==sequenceActiveView(mode))return;
  const run=view.run,busy=view.busy||view.loading;
  renderOutboundDetails(meta.outboundDetailsId,meta.outboundTextId,(view.run||view.results).outbound);
  const ids=mode==='novel'
    ? ['novelText','novelGuidance',meta.countId,meta.rangeId,meta.useImageId,meta.usePromptId,meta.planId]
    : ['continuousOpening','continuousEnding','continuousNodes',meta.countId,meta.rangeId,meta.useImageId,meta.usePromptId,meta.planId];
  for(const id of ids)if($(id))$(id).disabled=busy;
  document.querySelectorAll('['+meta.countAttr+']').forEach(b=>b.disabled=busy);
  const fields=[...$(meta.stepsId).querySelectorAll('textarea')];
  const ready=run?.status==='planned';
  $(meta.startId).disabled=busy||!ready||fields.length!==run.config.count||fields.some(t=>!t.value.trim());
  $(meta.stopId).disabled=!view.busy||view.stopRequested||!!run?.stopping;
  $(meta.openId).classList.toggle('is-running',!!view.busy);
  fields.forEach(t=>{t.disabled=busy;t.setAttribute('aria-invalid',String(!t.value.trim()));});
}
function continuousControls(view=continuousView){sequenceControls(view);}

function setContinuousPanelVisible(visible,mode=null){
  if(mode===null){
    for(const key of ['continuous','novel']){
      const meta=sequenceMeta(key),panel=$(meta.panelId);
      if(!panel)continue;
      panel.hidden=!visible;
      $(meta.openId).setAttribute('aria-expanded',String(visible));
      const v=sequenceActiveView(key);if(v)v.open=visible;
    }
    if(visible&&$('continuousPanel'))$('continuousPanel').scrollIntoView({block:'nearest'});
    return;
  }
  const meta=sequenceMeta(mode),other=sequenceMeta(mode==='novel'?'continuous':'novel');
  const panel=$(meta.panelId),otherPanel=$(other.panelId);
  if(!panel)return;
  if(visible&&otherPanel&&!otherPanel.hidden){
    otherPanel.hidden=true;
    $(other.openId).setAttribute('aria-expanded','false');
    const ov=sequenceActiveView(other.mode);if(ov)ov.open=false;
  }
  panel.hidden=!visible;
  $(meta.openId).setAttribute('aria-expanded',String(visible));
  const v=sequenceActiveView(mode);if(v)v.open=visible;
  if(visible){
    if(mode==='novel')updateNovelBaseSource();
    panel.scrollIntoView({block:'nearest'});
  }
}
function sequenceRenderSteps(steps,view=continuousView){
  if(!view)return;
  const meta=sequenceMeta(view.mode);
  view.steps=steps;
  if(view!==sequenceActiveView(view.mode))return;
  const host=$(meta.stepsId);host.replaceChildren();
  steps.forEach((text,index)=>{
    const label=document.createElement('label'),caption=document.createElement('span'),input=document.createElement('textarea');
    caption.textContent=`第 ${index+1} 张`;input.value=text;input.rows=2;input.placeholder=meta.stepPlaceholder;input.dataset.continuousStep=String(index);
    label.append(caption,input);host.append(label);
  });
}
function continuousRenderSteps(steps,view=continuousView){sequenceRenderSteps(steps,view);}

function sequenceResults(state,view=continuousView){
  if(!view)return;
  const meta=sequenceMeta(view.mode);
  view.results=state;
  if(view!==sequenceActiveView(view.mode))return;
  const host=$(meta.resultsId);host.replaceChildren();
  for(const frame of state.completed){
    for(const id of frame.ids){
      const button=document.createElement('button');button.type='button';button.textContent=`第 ${frame.frame} 张`;button.title=frame.instruction;
      button.onclick=()=>activateGalleryImage(id).catch(error=>sequenceStatus(error.message,true,view));host.append(button);
    }
  }
}
function continuousResults(state,view=continuousView){sequenceResults(state,view);}

async function planSequenceGeneration(mode='continuous'){
  const meta=sequenceMeta(mode);
  let view=sequenceActiveView(mode);
  if(!view||view.busy||view.loading)return;
  stashSequenceView(mode);
  if(view.key!==sequenceDisplayKeys[mode]){
    // Following shows the old task, but a new plan belongs to the currently edited image.
    const input=clone({config:view.config,follow:view.follow,open:view.open});
    sequenceDisplayKeys[mode]=null;
    if(mode==='continuous')continuousDisplayKey=null;
    syncContinuousWorkspace();
    view=sequenceActiveView(mode);
    if(view.busy)return;
    await view.loaded;
    if(view!==sequenceActiveView(mode))return;
    Object.assign(view,input);renderSequenceView(view);
  }
  view.busy=true;view.run=null;view.stopRequested=false;view.imageId=draftImageId;
  sequenceRenderSteps([],view);sequenceResults({completed:[]},view);sequenceControls(view);sequenceStatus('正在准备分镜…',false,view);
  try{
    if(workflowActive||switchingImage)throw new Error('请在普通图片工作区启动，等待图片切换完成');
    const config=clone(view.config),selection=clone(aiRequestSelection());
    if(mode==='novel'){
      if(!config.novel_text.trim())throw new Error('请先粘贴小说文本');
      if(!Number.isInteger(config.count)||config.count<1||config.count>50)throw new Error('小说生图总张数须为 1–50');
    } else {
      if(!config.opening.trim()||!config.ending.trim())throw new Error('请填写开头与结尾');
      if(!Number.isInteger(config.count)||config.count<2||config.count>50)throw new Error('总张数须为 2–50，包含开头与结尾');
    }
    const base={...clone(currentCoreReviewDraft()),advanced_prompts_enabled:advancedPromptsActive(),continuous_folder:archiveFolder};
    const run=await api.continuous_create(config,selection,base,effectiveSendFilter(),draftImageId,aiSkillSelection());
    view.run={...run,stopping:false,configStamp:JSON.stringify(config)};sequenceControls(view);
    if(view.stopRequested){Object.assign(view.run,await api.continuous_stop(run.id));sequenceStatus('已停止，未开始规划或生图',false,view);return;}
    sequenceStatus(`正在用 ${run.model} 规划 ${config.count} 张${mode==='novel'?'小说':''}分镜…`,false,view);
    const planned=await api.continuous_plan(run.id);
    Object.assign(view.run,planned);sequenceRenderSteps(planned.steps,view);sequenceResults(planned,view);
    const missing=planned.steps.flatMap((step,index)=>step?[]:[index+1]);
    sequenceStatus(planned.status!=='planned'?'已停止，未开始生图':missing.length
      ? `AI 未给出第 ${missing.join('、')} 张的有效内容。已保留其他分镜，补齐空白即可开始，不必重新规划。`
      : `已规划 ${planned.steps.length} 张 · ${planned.model}；可逐张修改，再开始生图。`,false,view);
  }catch(error){
    sequenceStatus(error.message||String(error),true,view);
    if(view.run)Object.assign(view.run,await api.continuous_state(view.run.id));
  }
  finally{view.busy=false;sequenceControls(view);}
}
async function planContinuousGeneration(){return planSequenceGeneration('continuous');}

async function startSequenceGeneration(mode='continuous'){
  const meta=sequenceMeta(mode),view=sequenceActiveView(mode);
  if(!view||view.busy||!view.run||view.run.status!=='planned')return;
  stashSequenceView(mode);const run=view.run;view.busy=true;view.stopRequested=false;sequenceControls(view);
  let startRequested=false;
  let sourceFilter=captureWorkspaceSendFilter(view.workspace);
  try{
    if(JSON.stringify(view.config)!==run.configStamp)throw new Error('设置已修改，请重新规划分镜后开始');
    const steps=view.steps.map(t=>t.trim());
    if(steps.length!==run.config.count||steps.some(t=>!t))throw new Error('请补齐所有分镜');
    const quote=await api.continuous_quote(run.id);setAccount(quote.account);
    if(!quote.affordable)throw new Error(`点数不足：预计 ${quote.total} 点，余额 ${quote.balance} 点`);
    if(run.stopping)return;
    const actionName=mode==='novel'?'小说生图':'连续生成';
    if(!confirm(`开始${actionName} ${steps.length} 张？\nNovelAI 预计 ${quote.total} 点；每张另调用 ${run.model} 编写提示词，AI API 费用另计。\n本任务不调用角色识别或自动角色归档。`))return;
    startRequested=true;
    Object.assign(run,await api.continuous_start(run.id,steps,quote.per_image));
    while(!run.stopping&&run.status==='ready'){
      if(run.completed.length)sourceFilter=captureWorkspaceSendFilter('image:'+run.completed.at(-1).ids[0]);
      const followStamp=view===sequenceActiveView(mode)?chatEditorStamp():null;
      const reference=run.config.use_prompt?(run.config.use_image?'正在参考图片与提示词编写':'正在参考提示词编写'):(run.config.use_image?'正在看图生成提示词':'正在按分镜生成提示词');
      sequenceStatus(`第 ${run.completed.length+1}/${steps.length} 张 · ${reference}…`,false,view);
      const prepared=await api.continuous_prompt(run.id);
      if(run.stopping||prepared.status==='stopped')break;
      const merged=planChatReplacement(prepared.prompts,prepared.draft,null,prepared.filter,prepared.draft,prepared.draft.advanced_prompts_enabled).draft;
      const frame={...clone(merged),count:1};
      const task={id:++generationJobSerial,imageId:prepared.source_id,...sourceFilter,job:frame,frames:[frame],filter:prepared.filter,
        folder:prepared.draft.continuous_folder,count:1,started:0,completed:0,cancelled:false,pending:new Set(),states:{},failed:[],
        maxCost:prepared.max_cost,characterSortOptions:null,resultIds:[],continuous:true,
        generateFrame:(value,approved,requestId)=>api.continuous_generate(run.id,value,requestId)};
      run.task=task;sequenceStatus(`第 ${prepared.index+1}/${steps.length} 张 · 正在生图…`,false,view);
      await runGenerationTask(task,false);
      run.task=null;Object.assign(run,await api.continuous_state(run.id));sequenceResults(run,view);
      if(view===sequenceActiveView(mode)&&$(meta.followId).checked&&!run.stopping&&!workflowActive&&!switchingImage&&draftImageId===prepared.source_id&&chatEditorStamp()===followStamp&&task.resultIds.length===1){
        continuousFollowingView=view;
        try{await activateGalleryImage(task.resultIds[0],true);}
        finally{continuousFollowingView=null;}
      }
    }
    Object.assign(run,await api.continuous_state(run.id));sequenceResults(run,view);
    sequenceStatus(`${run.status==='completed'?'已完成':'已停止'} · 已保存 ${run.completed.length}/${run.config.count} 张`,false,view);
  }catch(error){
    if(startRequested){
      await api.continuous_stop(run.id);
      Object.assign(run,await api.continuous_state(run.id));sequenceResults(run,view);
    }
    sequenceStatus(`${startRequested?'已暂停':'未开始生图，分镜已保留'} · 已保存 ${run.completed.length}/${run.config.count} 张 · ${error.message||String(error)}`,true,view);
  }finally{view.busy=false;sequenceControls(view);}
}
async function startContinuousGeneration(){return startSequenceGeneration('continuous');}

async function stopContinuousGeneration(view=continuousView){
  if(!view||!view.busy)return;
  view.stopRequested=true;const run=view.run;
  if(run){run.stopping=true;if(run.task)run.task.cancelled=true;}
  sequenceControls(view);sequenceStatus('停止后续中；已发送的请求可能仍会完成并计费。',false,view);
  if(run)Object.assign(run,await api.continuous_stop(run.id));
}
function bindCountControls(mode){
  const meta=sequenceMeta(mode),input=$(meta.countId),range=$(meta.rangeId);
  const apply=val=>{
    input.value=String(val);
    sequenceSyncCountUI(mode,val);
  };
  document.querySelectorAll('['+meta.countAttr+']').forEach(b=>b.onclick=()=>apply(b.getAttribute(meta.countAttr)));
  range.oninput=()=>apply(range.value);
  input.oninput=()=>sequenceSyncCountUI(mode,input.value);
  input.onchange=()=>{
    if(!input.value.trim())return;
    apply(sequenceClampCount(input.value,meta));
  };
}
async function bindContinuousGeneration(){
  const launchBar=document.createElement('div');launchBar.className='continuous-launch-bar';
  const open=document.createElement('button');open.id='continuousOpen';open.type='button';open.className='quiet continuous-launch';open.textContent='连续出图';
  open.setAttribute('aria-expanded','false');open.setAttribute('aria-controls','continuousPanel');
  open.title='展开连续出图；收起面板或切图不会停止后台任务';

  const novelOpen=document.createElement('button');novelOpen.id='novelGenOpen';novelOpen.type='button';novelOpen.className='quiet continuous-launch';novelOpen.textContent='小说生图';
  novelOpen.setAttribute('aria-expanded','false');novelOpen.setAttribute('aria-controls','novelGenPanel');
  novelOpen.title='自由粘贴小说文本，由 AI 自动拆分分镜并逐张生图';
  launchBar.append(open,novelOpen);

  const panel=document.createElement('section');panel.id='continuousPanel';panel.className='continuous-panel';panel.hidden=true;panel.setAttribute('aria-label','连续出图');
  panel.innerHTML=`<div class="continuous-window-title"><strong>连续出图</strong><button id="continuousClose" type="button" aria-label="收起连续出图面板">收起</button></div><div class="continuous-fields">
    <label>开头<textarea id="continuousOpening" rows="2" placeholder="第一张的场景与状态"></textarea></label>
    <label>结尾<textarea id="continuousEnding" rows="2" placeholder="最后一张希望到达的状态"></textarea></label>
    <label>中间节点（可选）<textarea id="continuousNodes" rows="2" placeholder="按顺序写关键变化；留空由 AI 推演"></textarea></label>
    <div class="continuous-row continuous-count-row"><span>总张数</span><button type="button" data-continuous-count="5">5 张</button><button type="button" data-continuous-count="10">10 张</button><button type="button" data-continuous-count="20">20 张</button><span class="continuous-custom-count"><input id="continuousCountRange" type="range" min="2" max="50" value="5" aria-label="自定义总张数滑块"><input id="continuousCount" type="number" min="2" max="50" value="5" aria-label="总张数"><small>2–50 张</small></span></div>
    <div class="continuous-row"><span>参考上一张</span><label><input id="continuousUseImage" type="checkbox">实际图片</label><label><input id="continuousUsePrompt" type="checkbox" checked>提示词</label></div>
    <label class="continuous-follow"><input id="continuousFollow" type="checkbox" checked>生成后跟随新图（手动切图或编辑时不抢占）</label>
    <div class="continuous-row"><button id="continuousPlan" type="button">规划分镜</button><button id="continuousStart" type="button" disabled>开始连续出图</button><button id="continuousStop" type="button" disabled>停止后续</button></div>
    <details id="continuousOutboundDetails" class="ai-request-panel" hidden><summary>最近一次发送正文</summary><pre id="continuousOutboundText"></pre></details>
    <div id="continuousStatus" role="status" aria-live="polite"></div><div id="continuousSteps"></div><div id="continuousResults" class="continuous-row"></div>
    </div>`;

  const novelPanel=document.createElement('section');novelPanel.id='novelGenPanel';novelPanel.className='continuous-panel novel-gen-panel';novelPanel.hidden=true;novelPanel.setAttribute('aria-label','小说生图');
  novelPanel.innerHTML=`<div class="continuous-window-title"><strong>小说生图</strong><span id="novelBaseSource" class="novel-base-badge"></span><button id="novelGenClose" type="button" aria-label="收起小说生图面板">收起</button></div><div class="continuous-fields">
    <label class="novel-text-field"><span class="novel-label-row"><span>小说文本</span><small id="novelTextCount">0 字</small></span><textarea id="novelText" rows="6" placeholder="自由粘贴小说片段或章节内容，AI 将按设定张数自动拆分不同分镜并逐张生成"></textarea></label>
    <label>画面补充（可选）<textarea id="novelGuidance" rows="2" placeholder="可选：画风偏好、镜头节奏、人物设定补充"></textarea></label>
    <div class="continuous-row continuous-count-row"><span>分镜张数</span><button type="button" data-novel-count="3">3 张</button><button type="button" data-novel-count="5">5 张</button><button type="button" data-novel-count="10">10 张</button><button type="button" data-novel-count="20">20 张</button><span class="continuous-custom-count"><input id="novelCountRange" type="range" min="1" max="50" value="5" aria-label="自定义小说分镜张数滑块"><input id="novelCount" type="number" min="1" max="50" value="5" aria-label="小说分镜总张数"><small>1–50 张</small></span></div>
    <div class="continuous-row"><span>接入当前图</span><label><input id="novelUseImage" type="checkbox">实际画面（看图）</label><label><input id="novelUsePrompt" type="checkbox" checked>提示词 / 角色</label></div>
    <label class="continuous-follow"><input id="novelFollow" type="checkbox" checked>生成后跟随新图（手动切图或编辑时不抢占）</label>
    <div class="continuous-row"><button id="novelPlan" type="button">规划分镜</button><button id="novelStart" type="button" disabled>开始小说生图</button><button id="novelStop" type="button" disabled>停止后续</button></div>
    <details id="novelOutboundDetails" class="ai-request-panel" hidden><summary>最近一次发送正文</summary><pre id="novelOutboundText"></pre></details>
    <div id="novelStatus" role="status" aria-live="polite"></div><div id="novelSteps"></div><div id="novelResults" class="continuous-row"></div>
    </div>`;

  $('reversePromptPanel').before(launchBar,panel,novelPanel);

  open.onclick=()=>setContinuousPanelVisible(panel.hidden,'continuous');
  $('continuousClose').onclick=()=>setContinuousPanelVisible(false,'continuous');
  novelOpen.onclick=()=>setContinuousPanelVisible(novelPanel.hidden,'novel');
  $('novelGenClose').onclick=()=>setContinuousPanelVisible(false,'novel');

  $('continuousSteps').addEventListener('input',()=>sequenceControls(sequenceActiveView('continuous')));
  $('novelSteps').addEventListener('input',()=>sequenceControls(sequenceActiveView('novel')));
  $('novelText').addEventListener('input',updateNovelTextStats);

  bindCountControls('continuous');
  bindCountControls('novel');

  $('continuousPlan').onclick=()=>planSequenceGeneration('continuous');
  $('continuousStart').onclick=()=>startSequenceGeneration('continuous');
  $('continuousStop').onclick=()=>{const view=sequenceActiveView('continuous');return stopContinuousGeneration(view).catch(error=>sequenceStatus('停止请求失败：'+error.message,true,view));};

  $('novelPlan').onclick=()=>planSequenceGeneration('novel');
  $('novelStart').onclick=()=>startSequenceGeneration('novel');
  $('novelStop').onclick=()=>{const view=sequenceActiveView('novel');return stopContinuousGeneration(view).catch(error=>sequenceStatus('停止请求失败：'+error.message,true,view));};

  syncContinuousWorkspace();
}

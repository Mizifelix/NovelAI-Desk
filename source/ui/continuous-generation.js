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
    planId:'continuousPlan',startId:'continuousStart',rerunId:'continuousRerun',stopId:'continuousStop',
    outboundDetailsId:'continuousOutboundDetails',outboundTextId:'continuousOutboundText',
    statusId:'continuousStatus',stepsId:'continuousSteps',resultsId:'continuousResults',
    stepPlaceholder:'填写这一张的动作与场景',
  },
  novel:{
    mode:'novel',label:'小说生图',minCount:1,maxCount:50,defaultCount:5,
    openId:'novelGenOpen',panelId:'novelGenPanel',closeId:'novelGenClose',
    countId:'novelCount',rangeId:'novelCountRange',countAttr:'data-novel-count',
    useImageId:'novelUseImage',usePromptId:'novelUsePrompt',followId:'novelFollow',
    planId:'novelPlan',startId:'novelStart',rerunId:'novelRerun',stopId:'novelStop',
    outboundDetailsId:'novelOutboundDetails',outboundTextId:'novelOutboundText',
    statusId:'novelStatus',stepsId:'novelSteps',resultsId:'novelResults',
    stepPlaceholder:'填写这一幕小说分镜的画面、动作与构图',
  },
};

function sequenceMeta(mode='continuous'){return SEQUENCE_UI[mode==='novel'?'novel':'continuous'];}
function sequenceActiveView(mode='continuous'){return sequenceActiveViews[mode==='novel'?'novel':'continuous'];}
function setSequenceActiveView(mode,view){
  const key=mode==='novel'?'novel':'continuous';
  view.editRevision??=0;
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
    const id=view.imageId;
    if(id)ids.add(id);
  }
  return ids;
}
function sequenceReadConfig(mode='continuous'){
  const meta=sequenceMeta(mode);
  const rawCount=$(meta.countId).value.trim();
  const count=rawCount===''?NaN:Number(rawCount);
  const counts=$(mode+'AutoCount').checked?{count,auto_count:true}:{count};
  if(mode==='novel'){
    return {mode:'novel',novel_text:$('novelText').value,guidance:$('novelGuidance').value,
      ...counts,use_image:$(meta.useImageId).checked,use_prompt:$(meta.usePromptId).checked};
  }
  return {opening:$('continuousOpening').value,ending:$('continuousEnding').value,nodes:$('continuousNodes').value,
    ...counts,use_image:$(meta.useImageId).checked,use_prompt:$(meta.usePromptId).checked};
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
  if(!view?.open||view.dirty)return;
  const meta=sequenceMeta(mode);
  view.config=sequenceReadConfig(mode);
  view.follow=$(meta.followId).checked;
}
function stashContinuousView(){
  stashSequenceView('continuous');
  stashSequenceView('novel');
}
function sequencePanelVisible(view){
  if(view===sequenceActiveView(view.mode)&&view.open&&!$(sequenceMeta(view.mode).panelId).hidden&&!conciseModeEnabled&&
    !document.body.classList.contains('ai-hidden')&&$('leftSidebar').dataset.tab==='chat')return true;
  view.dirty=true;
  return false;
}
function refreshVisibleSequencePanels(){
  for(const view of Object.values(sequenceActiveViews)){
    if(view?.open&&view.dirty&&sequencePanelVisible(view))renderSequenceView(view);
  }
}
function renderSequenceView(view){
  if(!view)return;
  const mode=view.mode||'continuous';
  if(view!==sequenceActiveView(mode))return;
  const meta=sequenceMeta(mode),c=view.config;
  $(meta.panelId).hidden=!view.open;
  $(meta.openId).setAttribute('aria-expanded',String(view.open));
  $(meta.openId).classList.toggle('is-running',!!view.busy);
  if(!sequencePanelVisible(view))return;
  view.dirty=false;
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
  sequenceRenderSteps(view.steps,view);
  sequenceResults(view.results,view);
  sequenceStatus(view.message,view.error,view);
  sequenceControls(view);
}
function renderContinuousView(view){renderSequenceView(view);}

function loadSequenceView(view){
  if(view.loaded)return view.loaded;
  const revision=view.editRevision;
  view.loading=true;
  view.loaded=api.continuous_last(view.workspace,view.pid,view.mode).then(saved=>{
    if(view.editRevision!==revision)return;
    if(saved){
      if(saved.workspace_id!==view.workspace||saved.pid!==view.pid||(saved.config.mode||'continuous')!==view.mode)
        throw new Error('系列记录不属于当前分区');
      view.config=clone(saved.config);view.steps=saved.steps.slice();view.results=saved;
      view.message=saved.config.auto_count&&!saved.steps.length
        ? '上次未完成自动规划，请重新规划。'
        : `上次已保存 ${saved.completed.length}/${saved.config.count} 张${saved.error?' · '+saved.error:''}；重启不会自动继续扣费。`;
    }else view.message='';
  }).catch(error=>{view.message=`${sequenceMeta(view.mode).label}记录读取失败：`+error.message;view.error=true;})
    .finally(()=>{view.loading=false;renderSequenceView(view);});
  return view.loaded;
}
function syncSequenceMode(mode,workspace,pid){
  const key=JSON.stringify([workspace,pid,mode]);
  if(sequenceDisplayKeys[mode]===key){
    if(mode==='novel'&&sequencePanelVisible(sequenceActiveView(mode)))updateNovelBaseSource();
    return;
  }
  stashSequenceView(mode);
  let view=continuousFollowingView?.mode===mode&&continuousFollowingView?.pid===pid&&!continuousViews.get(key)?.busy
    ? continuousFollowingView : continuousViews.get(key);
  if(!view){
    view={key,mode,workspace,pid,run:null,busy:false,loading:false,config:sequenceDefaultConfig(mode),
      steps:[],results:{completed:[]},follow:true,open:false,message:'读取本分区记录…',error:false};
    continuousViews.set(key,view);
  }
  setSequenceActiveView(mode,view);
  sequenceDisplayKeys[mode]=key;
  if(mode==='continuous')continuousDisplayKey=key;
  renderSequenceView(view);
}
// Both panels edit the assistant's controls. Only a planned run owns a frozen selection.
const sequenceAIFields=[
  ['Provider','连接','aiProvider'],['Model','模型','apiModelPicker'],['Mode','模式','chatReasoningMode'],
  ['Effort','思考','chatReasoningEffort'],['Speed','速度','chatSpeed']
];
function sequenceAILabel(pid,model,options){
  const tiers=options?['mode','effort','speed'].filter(k=>options[k]&&options[k]!=='default')
    .map(k=>aiOptionLabel(k,options[k],pid)):[];
  return [pid==='local_codex'?'本机 Codex':'API',model,...tiers].filter(Boolean).join(' · ');
}
function syncSequenceAI(view){
  if(!view?.open)return;
  const base=view.mode+'Ai',pid=currentAI(),subscription=pid==='chatgpt';
  const ready=aiOptionsReady()&&!aiOptions.invalid;
  const label=subscription?'请选择本机 Codex 或 API':sequenceAILabel(pid,currentAIModel(),ready?selectedAIOptions():null);
  $(base+'Summary').textContent='跟随 AI 助手 · '+label;
  const active=view.pendingRun?.model?view.pendingRun:view.run,locked=$(base+'Locked');
  locked.hidden=!(active&&(view.busy||active.status==='planned'));
  if(!locked.hidden)locked.textContent='本轮已锁定：'+sequenceAILabel(active.pid,active.model,active.options);
  for(const [key,,id] of sequenceAIFields){
    const select=$(base+key),owner=$(id);
    select.parentElement.hidden=key!=='Provider'&&(subscription||key==='Mode'&&owner.options.length<2);
    if(select.parentElement.hidden)continue;
    if(select.innerHTML!==owner.innerHTML)select.innerHTML=owner.innerHTML;
    select.value=owner.value;select.disabled=owner.disabled;
    select.title=owner.selectedOptions[0]?.textContent||'';
  }
  $(base+'Refresh').hidden=subscription;
  $(base+'Refresh').disabled=$('apiRefreshModels').disabled;
}
function bindSequenceAI(mode){
  const base=mode+'Ai',area=document.createElement('details');
  area.className='sequence-ai';
  area.innerHTML='<summary id="'+base+'Summary"></summary><div class="sequence-ai-fields"></div>';
  const fields=area.lastElementChild;
  for(const [key,title,id] of sequenceAIFields){
    const field=document.createElement('label'),select=document.createElement('select');
    field.textContent=title;select.id=base+key;field.append(select);fields.append(field);
    select.onchange=async()=>{
      const owner=$(id),value=select.value;
      if(key==='Provider'&&!value.startsWith('setup:')){
        const before=sequenceActiveView(mode),workspace=currentAIWorkspace(),revision=aiWorkspaceRevision;
        try{
          await selectAI(value);
          if(isAIWorkspaceCurrent(workspace,revision)&&currentAI()===value&&before.open)setContinuousPanelVisible(true,mode);
        }catch(error){chatStatus(error.message,true);}
      }else{
        owner.value=value;owner.dispatchEvent(new Event('change',{bubbles:true}));
        if(key==='Provider')select.value=currentAI();
      }
    };
  }
  const refresh=document.createElement('button');
  refresh.type='button';refresh.className='quiet';refresh.id=base+'Refresh';refresh.textContent='刷新模型';
  refresh.onclick=()=>refreshAPIModels(true);fields.append(refresh);
  const locked=document.createElement('small');locked.id=base+'Locked';locked.hidden=true;
  $(mode+'Next').before(area,locked);
}
function syncContinuousWorkspace(){
  const workspace=currentAIWorkspace(),pid=currentAI();
  syncSequenceMode('continuous',workspace,pid);
  syncSequenceMode('novel',workspace,pid);
  for(const view of Object.values(sequenceActiveViews))syncSequenceAI(view);
}
function sequenceStatus(message,error=false,view=continuousView){
  if(!view)return;
  const meta=sequenceMeta(view.mode);
  view.message=message;view.error=error;
  if(!sequencePanelVisible(view))return;
  $(meta.statusId).textContent=message;
  $(meta.statusId).classList.toggle('error',error);
}
function continuousStatus(message,error=false,view=continuousView){sequenceStatus(message,error,view);}

function sequenceMissingField(mode,config){
  if(mode==='novel'){
    if(!config.novel_text.trim())return 'novelText';
  }else{
    if(!config.opening.trim())return 'continuousOpening';
    if(!config.ending.trim())return 'continuousEnding';
  }
  const meta=sequenceMeta(mode);
  if(!config.auto_count&&(!Number.isInteger(config.count)||config.count<meta.minCount||config.count>meta.maxCount))return meta.countId;
  return null;
}
function sequenceNextText(view){
  const {mode,config,run,steps}=view,meta=sequenceMeta(mode);
  if(view.loading||view.busy&&view.stopRequested)return '';
  if(view.busy)return '收起面板不会停止任务。要结束请点「停止」。';
  if(workflowActive)return '请先返回普通画稿，再规划分镜。';
  const missing=sequenceMissingField(mode,config);
  if(missing==='novelText')return '粘贴小说后点「规划分镜」。AI 规划可能收费，不会直接出图。';
  if(missing===meta.countId)return '总张数请填 '+meta.minCount+'–'+meta.maxCount+' 的整数。';
  if(missing){
    const field=missing==='continuousEnding'?'结尾':config.ending.trim()?'开头':'开头和结尾';
    return '填写'+field+'，再点「规划分镜」。AI 规划可能收费。';
  }
  if(view.pid==='chatgpt')return '请展开「跟随 AI 助手」选择本机 Codex 或已保存的 API。分镜不使用 ChatGPT 订阅。';
  if(!steps.length)return '点「规划分镜」调用 AI，可能收费。确认点数后才出图。';
  const ready=run?.status==='planned';
  if(steps.length!==config.count||!!config.auto_count!==!!(run||view.results).config?.auto_count||
      ready&&JSON.stringify(config)!==run.configStamp)
    return '设置已变，原分镜仍保留。请恢复设置或重新规划（AI 可能收费）。';
  if(view.emptySteps)return '请补齐第 '+(steps.findIndex(step=>!step.trim())+1)+' 张的分镜，无需重新规划。';
  if(!ready)return '重跑从第 1 张开始，不是续跑。需重新确认点数，AI 费用另计。';
  return '可直接修改下方分镜。点「开始」核对点数，逐张 AI 费用另计。';
}
function updateSequenceNext(view){
  const next=$(view.mode+'Next'),text=sequenceNextText(view);
  if(next.textContent!==text)next.textContent=text;
}
function sequenceActions(view){
  const meta=sequenceMeta(view.mode),ready=view.run?.status==='planned',busy=view.busy||view.loading;
  const matchesCountMode=!!view.config.auto_count===!!(view.run||view.results).config?.auto_count;
  const hasSteps=matchesCountMode&&view.steps.length>0&&view.steps.length===view.config.count&&!view.emptySteps;
  $(meta.startId).disabled=busy||!ready||!hasSteps||view.steps.length!==view.run.config.count;
  $(meta.startId).hidden=!ready&&hasSteps;
  $(meta.rerunId).hidden=ready||!hasSteps;
  $(meta.rerunId).disabled=busy||!hasSteps;
  updateSequenceNext(view);
}
function sequenceControls(view=continuousView){
  if(!view)return;
  if(view.wasBusy!==!!view.busy){
    view.wasBusy=!!view.busy;
    refreshGalleryTaskOrder();refreshV2WorkspaceTabs();
  }
  const mode=view.mode||'continuous',meta=sequenceMeta(mode);
  if(view!==sequenceActiveView(mode))return;
  $(meta.openId).classList.toggle('is-running',!!view.busy);
  // Keep action state in sync for an explicitly open run, even in compact mode.
  if(view.open&&!$(meta.panelId).hidden){sequenceActions(view);syncSequenceAI(view);}
  if(!sequencePanelVisible(view))return;
  const run=view.pendingRun||view.run,busy=view.busy||view.loading;
  renderOutboundDetails(meta.outboundDetailsId,meta.outboundTextId,(view.run||view.results).outbound);
  const ids=mode==='novel'
    ? ['novelText','novelGuidance',meta.useImageId,meta.usePromptId,meta.planId]
    : ['continuousOpening','continuousEnding','continuousNodes',meta.useImageId,meta.usePromptId,meta.planId];
  for(const id of ids)$(id).disabled=busy;
  const auto=$(mode+'AutoCount'),reason=$(mode+'CountReason');
  auto.checked=!!view.config.auto_count;auto.disabled=busy;
  $(meta.countId).disabled=$(meta.rangeId).disabled=busy||auto.checked;
  document.querySelectorAll('['+meta.countAttr+']').forEach(b=>b.disabled=busy||auto.checked);
  reason.hidden=!auto.checked;
  const record=view.run||view.results;
  reason.textContent=record.config?.auto_count&&record.steps.length
    ? 'AI 建议 '+record.config.count+' 张 · '+record.count_reason
    : '规划时由 AI 根据剧情决定（'+meta.minCount+'–'+meta.maxCount+' 张）';
  $(meta.stopId).disabled=!view.busy||view.stopRequested||!!run?.stopping;
  for(const field of $(meta.stepsId).querySelectorAll('textarea'))field.disabled=busy;
  syncSequenceStepCardStates(view);
}
function syncSequenceStepCardStates(view=continuousView){
  if(!view)return;
  const meta=sequenceMeta(view.mode||'continuous'),host=$(meta.stepsId);
  if(!host||view!==sequenceActiveView(view.mode||'continuous'))return;
  const completedCount=view.run?.completed?.length ?? view.results?.completed?.length ?? 0;
  const activeIndex=view.busy&&view.run&&view.run.status!=='planned'&&view.run.status!=='created'?completedCount:-1;
  const cards=[...host.querySelectorAll('.continuous-step-card')];
  const total=cards.length;
  cards.forEach((card,index)=>{
    const done=index<completedCount,active=index===activeIndex;
    card.classList.toggle('is-done',done);
    card.classList.toggle('is-active',active);
    const badge=card.querySelector('.continuous-step-state');
    if(badge){
      badge.textContent=active?'生成中':done?'已完成':(index===0?'首图起点':index===total-1?'结尾':'待生成');
    }
  });
}
function continuousControls(view=continuousView){sequenceControls(view);}

function setContinuousPanelVisible(visible,mode=null){
  if(mode===null){
    for(const key of ['continuous','novel'])setContinuousPanelVisible(visible,key);
    return;
  }
  const meta=sequenceMeta(mode),other=sequenceMeta(mode==='novel'?'continuous':'novel');
  const panel=$(meta.panelId),otherPanel=$(other.panelId);
  if(!panel)return;
  if(visible&&!otherPanel.hidden)setContinuousPanelVisible(false,other.mode);
  const view=sequenceActiveView(mode);
  if(!visible&&view.open){
    ++sequenceSeriesRequest;
    stashSequenceView(mode);
  }
  view.open=visible;
  if(visible&&!view.loaded)loadSequenceView(view);
  renderSequenceView(view);
  if(visible){
    panel.scrollIntoView({block:'nearest'});
  }
}
function sequenceRenderSteps(steps,view=continuousView){
  if(!view)return;
  const meta=sequenceMeta(view.mode);
  view.steps=steps.slice();
  if(!sequencePanelVisible(view))return;
  view.emptySteps=0;
  const host=$(meta.stepsId);host.replaceChildren();
  steps.forEach((text,index)=>{
    const label=document.createElement('label');label.className='continuous-step-card';
    const head=document.createElement('div');head.className='continuous-step-head';
    const caption=document.createElement('span');caption.className='continuous-step-index';caption.textContent=`第 ${index+1} 张`;
    const state=document.createElement('span');state.className='continuous-step-state';
    const input=document.createElement('textarea');
    input.value=text;input.rows=2;input.placeholder=meta.stepPlaceholder;input.dataset.continuousStep=String(index);
    const empty=!text.trim();if(empty)++view.emptySteps;
    input.setAttribute('aria-invalid',String(empty));
    head.append(caption,state);label.append(head,input);host.append(label);
  });
}
function continuousRenderSteps(steps,view=continuousView){sequenceRenderSteps(steps,view);}

function sequenceResults(state,view=continuousView){
  if(!view)return;
  const meta=sequenceMeta(view.mode);
  view.results=state;
  if(!sequencePanelVisible(view))return;
  const host=$(meta.resultsId);host.replaceChildren();
  const total=view.run?.config?.count||state?.config?.count||view.steps?.length||state?.completed?.length||0;
  for(const frame of state.completed||[]){
    for(const id of frame.ids){
      const button=document.createElement('button');button.type='button';button.className='continuous-result-card';
      button.dataset.continuousResultId=id;
      if(selected&&selected.id===id)button.classList.add('is-current');
      button.title=`第 ${frame.frame}${total?'/'+total:''} 张${frame.instruction?' · '+frame.instruction:''}`;
      const match=typeof images!=='undefined'?images.find(im=>im.id===id):null;
      if(match?.thumb){
        const img=document.createElement('img');img.src=match.thumb;img.alt=`第 ${frame.frame} 张`;button.append(img);
      }
      const badge=document.createElement('span');badge.className='continuous-result-index';
      badge.textContent=total?`${frame.frame}/${total}`:`第 ${frame.frame} 张`;
      button.append(badge);
      button.onclick=()=>activateGalleryImage(id,true).catch(error=>sequenceStatus(error.message,true,view));
      host.append(button);
    }
  }
}
function continuousResults(state,view=continuousView){sequenceResults(state,view);}
function refreshContinuousResultsUI(){
  for(const mode of ['continuous','novel']){
    const view=sequenceActiveView(mode),meta=sequenceMeta(mode),host=$(meta.resultsId);
    if(!view||!host||!sequencePanelVisible(view))continue;
    for(const btn of host.querySelectorAll('[data-continuous-result-id]')){
      const id=btn.dataset.continuousResultId;
      btn.classList.toggle('is-current',!!(selected&&selected.id===id));
      if(!btn.querySelector('img')&&typeof images!=='undefined'){
        const match=images.find(im=>im.id===id);
        if(match?.thumb){const img=document.createElement('img');img.src=match.thumb;img.alt=btn.textContent;btn.prepend(img);}
      }
    }
  }
}

function validateSequenceConfig(mode,config){
  if(workflowActive||switchingImage)throw new Error('请在普通图片工作区启动，等待图片切换完成');
  if(mode==='novel'){
    if(!config.novel_text.trim())throw new Error('请先粘贴小说文本');
    if(!Number.isInteger(config.count)||config.count<1||config.count>50)throw new Error('小说生图总张数须为 1–50');
  }else{
    if(!config.opening.trim()||!config.ending.trim())throw new Error('请填写开头与结尾');
    if(!Number.isInteger(config.count)||config.count<2||config.count>50)throw new Error('总张数须为 2–50，包含开头与结尾');
  }
}
// Capture identity, not a reference to mutable panel data. Check again before each paid step.
function sequenceBinding(view){
  const workspace=editorAIWorkspace(),aiWorkspace=currentAIWorkspace(),pid=currentAI(),model=currentAIModel(),revision=aiWorkspaceRevision;
  const selection=gallerySelectionRevision,draftRevision=draftDirtyRevision,editorRevision=chatEditorRevision,editRevision=view.editRevision;
  const series=selected?.continuous_series,runId=series?.run_id,sourceId=series?.initial_source_id;
  const record=view.run||view.results,boundId=record.id,boundSource=record.initial_source_id;
  return ()=>!workflowActive&&!switchingImage&&view===sequenceActiveView(view.mode)&&view.editRevision===editRevision&&
    workspace===editorAIWorkspace()&&aiWorkspace===currentAIWorkspace()&&pid===currentAI()&&model===currentAIModel()&&revision===aiWorkspaceRevision&&
    selection===gallerySelectionRevision&&draftRevision===draftDirtyRevision&&editorRevision===chatEditorRevision&&
    (view.run||view.results).id===boundId&&(view.run||view.results).initial_source_id===boundSource&&
    runId===selected?.continuous_series?.run_id&&sourceId===selected?.continuous_series?.initial_source_id;
}
async function prepareSequence(view,config,steps=null,source=null){
  const mode=view.mode,stillCurrent=sequenceBinding(view);
  const selection=clone(aiRequestSelection()),workspace=editorAIWorkspace();
  if(selection.pid==='chatgpt')throw new Error('分镜请选择本机 Codex 或已保存的 API');
  if((aiWorkspaceReady&&selection.workspace_id!==workspace)||view.pid!==selection.pid)throw new Error('AI 工作区已切换，请重新选择分镜');
  const following=view.workspace!==workspace;
  if(following){
    const target=continuousViews.get(JSON.stringify([workspace,selection.pid,mode]));
    if(target?.busy||target?.loading)throw new Error('当前图片有正在执行的操作，请稍候');
  }
  if(source&&source.pid!==selection.pid)throw new Error('请先切换到该系列原来的 AI 连接');
  const sourceId=source?source.initial_source_id:draftImageId;
  if(sourceId!==null&&sourceId!==draftImageId)throw new Error('未载入本轮首图，已取消重跑');
  const fromDraft=source&&sourceId===null;
  selection.workspace_id=fromDraft?'draft':workspace;
  if(source&&source.workspace_id!==selection.workspace_id)throw new Error('重跑工作区与原系列不一致');
  if(fromDraft&&!source.initial_draft)throw new Error('缺少起始画稿，未开始重跑');
  const base=fromDraft?clone(source.initial_draft):{...clone(currentCoreReviewDraft()),advanced_prompts_enabled:advancedPromptsActive(),continuous_folder:archiveFolder};
  const settings=mergeWorkspaceSendFilter(sendFilter,workspaceSendFilter(selection.workspace_id));
  // Do not stop, clear or mutate the confirmed plan until its replacement is usable.
  const previousMessage=view.message,previousError=view.error;
  view.busy=true;view.pendingRun={id:null};view.stopRequested=false;view.imageId=sourceId;
  sequenceControls(view);sequenceStatus(steps?'正在载入本轮分镜准备重跑…':'正在准备分镜…',false,view);
  try{
    const skills=aiSkillSelection();
    if(workspace==='draft'){
      await rememberAIWorkspaceSelection();
      if(view.stopRequested||!stillCurrent())return false;
    }
    const run=await api.continuous_create(config,selection,base,settings,sourceId,skills);
    // UI-only snapshot for the price confirmation; never publish private run settings to the gallery.
    run.options=selection.reasoning;
    view.pendingRun=run;
    if(run.initial_source_id!==sourceId||run.workspace_id!==selection.workspace_id||(run.pid&&run.pid!==selection.pid))
      throw new Error('分镜任务与来源不一致，未开始生图');
    if(view.stopRequested||!stillCurrent()){
      await api.continuous_stop(run.id);
      sequenceStatus('操作已取消，未开始规划或生图',false,view);return false;
    }
    if(!steps)sequenceStatus(config.auto_count
      ? `正在用 ${run.model} 决定张数并规划分镜…`
      : `正在用 ${run.model} 规划 ${config.count} 张${mode==='novel'?'小说':''}分镜…`,false,view);
    const planned=steps?await api.continuous_apply_steps(run.id,steps):await api.continuous_plan(run.id);
    if(view.stopRequested||planned.status!=='planned'||!stillCurrent()){
      sequenceStatus('已停止，原分镜已保留',false,view);return false;
    }
    if(planned.id!==run.id||planned.initial_source_id!==sourceId||(planned.workspace_id&&planned.workspace_id!==selection.workspace_id)||
      (planned.pid&&planned.pid!==selection.pid))throw new Error('分镜任务与来源不一致，原分镜已保留');
    if(config.auto_count){
      if(planned.config.auto_count!==true||!planned.count_reason)throw new Error('未收到 AI 建议张数与理由，原分镜已保留');
      if(!steps)config={...config,count:planned.config.count};
      validateSequenceConfig(mode,config);
    }
    if(planned.steps.length!==config.count||!planned.steps.some(step=>step.trim()))throw new Error('没有可用的新分镜，原分镜已保留');
    // Following keeps the previous source on screen until the replacement succeeds.
    const destination=following?viewerSequenceView(mode):view;
    if(following){
      destination.loaded=Promise.resolve();destination.open=view.open;destination.follow=view.follow;
      destination.manualCount=view.manualCount;
      view.message=previousMessage;view.error=previousError;
    }
    destination.run={...run,...planned,stopping:false,configStamp:JSON.stringify(config)};
    destination.config=config;destination.results=destination.run;destination.steps=planned.steps.slice();
    ++destination.editRevision;
    const missing=planned.steps.flatMap((step,index)=>step.trim()?[]:[index+1]);
    sequenceStatus(steps?`已就绪 ${planned.steps.length} 张 · 正在确认费用并重跑…`:missing.length
      ? `AI 未给出第 ${missing.join('、')} 张的有效内容。已保留其他分镜，补齐空白即可开始，不必重新规划。`
      : `已规划 ${planned.steps.length} 张 · ${planned.model}`,false,destination);
    renderSequenceView(destination);
    return true;
  }finally{view.pendingRun=null;view.busy=false;sequenceControls(view);}
}
async function planSequenceGeneration(mode='continuous'){
  const view=sequenceActiveView(mode);
  if(!view||view.busy||view.loading)return;
  stashSequenceView(mode);
  const config=clone(view.config);
  if(config.auto_count&&view.manualCount!==undefined)config.count=view.manualCount;
  try{
    const missing=sequenceMissingField(mode,config);
    if(missing&&view.open&&!workflowActive&&!switchingImage)$(missing).focus();
    validateSequenceConfig(mode,config);
    await prepareSequence(view,config);
  }catch(error){sequenceStatus(error.message||String(error),true,view);}
}
async function planContinuousGeneration(){return planSequenceGeneration('continuous');}

async function syncAfterSequenceRun(run){
  if(!run)return;
  const touchIds=[];
  if(run.initial_source_id)touchIds.push(run.initial_source_id);
  for(const frame of run.completed||[])for(const id of frame.ids||[])touchIds.push(id);
  if(touchIds.length&&typeof invalidateGalleryImages==='function')invalidateGalleryImages(touchIds);
  if(selected&&touchIds.includes(selected.id)&&typeof api?.continuous_run==='function'){
    const revision=gallerySelectionRevision;
    try{
      const refreshed=await cachedGalleryImage(selected.id);
      if(revision===gallerySelectionRevision&&selected?.id===refreshed.id){selected=refreshed;renderContinuousViewerBar();}
    }catch(error){
      if(revision===gallerySelectionRevision)toast('系列信息刷新失败：'+error.message,true);
    }
  }else renderContinuousViewerBar();
}

async function confirmSequenceQuote(actionName,count,model,quote,studyNote){
  const unlimited=quote.per_round===true;
  const quantity=` ${count} 张`;
  const title=unlimited?'开始持续反推？':`开始${actionName}${actionName.endsWith(quantity)?'':quantity}？`;
  const total=unlimited?`每轮预计 ${quote.total} 点 · 累计费用无上限`:`NovelAI 预计 ${quote.total} 点`;
  const balance=quote.balance??quote.account.anlas;
  const details=[`每张 ${quote.per_image} 点 × ${count} 张`,unlimited?`当前余额 ${balance} 点，这是每轮报价，不是总价。`:`余额 ${balance} 点，预计剩余 ${balance-quote.total} 点`,quote.reason].filter(Boolean).join('\n');
  const note=studyNote??(model===null?'按预览填入规则合并研究版和画稿锁定内容，沿用当前参数。不改画稿、不另调用 AI。':`每张另调用 ${model} 编写提示词，AI API 费用另计。\n本任务不调用角色识别或自动角色归档。`);
  // Offline clients can inject a synchronous approval stub; the app uses a native <dialog>.
  if(!Function.prototype.toString.call(window.confirm).includes('[native code]')){
    return window.confirm([title,total,details,note].join('\n'))===true;
  }
  if($('sequenceQuoteDialog'))return false;
  const dialog=document.createElement('dialog');dialog.id='sequenceQuoteDialog';
  dialog.setAttribute('aria-labelledby','sequenceQuoteTitle');dialog.setAttribute('aria-describedby','sequenceQuoteCost sequenceQuoteNote');
  dialog.innerHTML='<div class="dialog-head"><h2 id="sequenceQuoteTitle"></h2><button class="quiet" type="button" aria-label="关闭报价">×</button></div>'+
    '<section id="sequenceQuoteCost"><strong></strong><p></p></section><p id="sequenceQuoteNote"></p>'+
    '<div class="dialog-actions"><button type="button" id="sequenceQuoteCancel" class="quiet" autofocus>取消</button>'+
    '<button type="button" id="sequenceQuoteApprove" class="primary">确认并开始</button></div>';
  if(unlimited)dialog.querySelector('#sequenceQuoteApprove').textContent='确认持续计费并开始';
  dialog.querySelector('h2').textContent=title;
  dialog.querySelector('strong').textContent=total;
  dialog.querySelector('p').textContent=details;
  dialog.querySelector('#sequenceQuoteNote').textContent=note;
  document.body.append(dialog);
  return new Promise(resolve=>{
    const finish=approved=>{
      dialog.onclose=null;dialog.close();dialog.remove();resolve(approved);
    };
    dialog.querySelector('.dialog-head button').onclick=$('sequenceQuoteCancel').onclick=
      dialog.oncancel=dialog.onclose=()=>finish(false);
    $('sequenceQuoteApprove').onclick=()=>finish(true);
    dialog.showModal();
  });
}
async function startSequenceGeneration(mode='continuous', options={}){
  const view=sequenceActiveView(mode);
  if(!view||view.busy||!view.run||view.run.status!=='planned')return;
  const stillCurrent=sequenceBinding(view);
  stashSequenceView(mode);const run=view.run;view.busy=true;view.stopRequested=false;view.imageId=run.initial_source_id;sequenceControls(view);
  let startRequested=false;
  let sourceFilter=captureWorkspaceSendFilter(run.workspace_id||view.workspace);
  try{
    if(JSON.stringify(view.config)!==run.configStamp)throw new Error('设置已修改，请重新规划分镜后开始');
    const steps=view.steps.map(t=>t.trim());
    if(steps.length!==run.config.count||steps.some(t=>!t))throw new Error('请补齐所有分镜');
    const quote=await api.continuous_quote(run.id);setAccount(quote.account);
    if(!quote.affordable)throw new Error(`点数不足：预计 ${quote.total} 点，余额 ${quote.balance} 点`);
    if(run.stopping||view.stopRequested||!stillCurrent())return;
    const actionName=options?.isRerun?(mode==='novel'?'按本轮分镜重新小说生图':'按本轮分镜重新连续生成'):(mode==='novel'?'小说生图':'连续生成');
    const note=run.pid==='local_codex'?'逐张用 '+sequenceAILabel(run.pid,run.model,run.options)+' 写提示词，消耗 Codex 额度。图片由 NovelAI 生成，不调用角色识别或自动归档。':undefined;
    const approved=await confirmSequenceQuote(actionName,steps.length,run.model,quote,note);
    if(!approved||run.stopping||view.stopRequested||!stillCurrent()){
      sequenceStatus('已取消，本轮未开始生图，分镜已保留',false,view);return;
    }
    startRequested=true;
    Object.assign(run,await api.continuous_start(run.id,steps,quote.per_image));
    sequenceControls(view);
    while(!run.stopping&&run.status==='ready'){
      if(run.completed.length)sourceFilter=captureWorkspaceSendFilter('image:'+run.completed.at(-1).ids[0]);
      const followStamp=view===sequenceActiveView(mode)?chatEditorStamp():null;
      const reference=run.config.use_prompt?(run.config.use_image?'正在参考图片与提示词编写':'正在参考提示词编写'):(run.config.use_image?'正在看图生成提示词':'正在按分镜生成提示词');
      sequenceStatus(`第 ${run.completed.length+1}/${steps.length} 张 · ${reference}…`,false,view);
      const prepared=await api.continuous_prompt(run.id);
      if(run.stopping||prepared.status==='stopped')break;
      const merged=planChatReplacement(prepared.prompts,prepared.draft,null,prepared.filter,prepared.draft,prepared.draft.advanced_prompts_enabled,run.steps?.[prepared.index]||'').draft;
      const frame={...clone(merged),count:1};
      const task={id:++generationJobSerial,imageId:prepared.source_id,...sourceFilter,job:frame,frames:[frame],filter:prepared.filter,
        folder:prepared.draft.continuous_folder,count:1,started:0,completed:0,cancelled:false,pending:new Set(),states:{},failed:[],
        maxCost:prepared.max_cost,characterSortOptions:null,resultIds:[],continuous:true,
        generateFrame:(value,approved,requestId)=>api.continuous_generate(run.id,value,requestId)};
      run.task=task;sequenceStatus(`第 ${prepared.index+1}/${steps.length} 张 · 正在生图…`,false,view);
      await runGenerationTask(task,false);
      run.task=null;Object.assign(run,await api.continuous_state(run.id));sequenceResults(run,view);sequenceControls(view);
      if(view===sequenceActiveView(mode)&&view.follow&&!run.stopping&&!workflowActive&&!switchingImage&&draftImageId===prepared.source_id&&chatEditorStamp()===followStamp&&task.resultIds.length===1){
        continuousFollowingView=view;
        try{await activateGalleryImage(task.resultIds[0],true);}
        finally{continuousFollowingView=null;}
      }
    }
    Object.assign(run,await api.continuous_state(run.id));sequenceResults(run,view);
    sequenceStatus(`${run.status==='completed'?'已完成':'已停止'} · 已保存 ${run.completed.length}/${run.config.count} 张`,false,view);
    await syncAfterSequenceRun(run);
  }catch(error){
    if(startRequested){
      await api.continuous_stop(run.id);
      Object.assign(run,await api.continuous_state(run.id));sequenceResults(run,view);
      await syncAfterSequenceRun(run);
    }
    sequenceStatus(`${startRequested?'已停止':'未开始生图，分镜已保留'} · 已保存 ${run.completed.length}/${run.config.count} 张 · ${error.message||String(error)}`,true,view);
  }finally{view.busy=false;sequenceControls(view);}
}
async function startContinuousGeneration(){return startSequenceGeneration('continuous');}

async function rerunSequenceGeneration(mode='continuous',source=null){
  const view=sequenceActiveView(mode);
  if(!view||view.busy||view.loading)return;
  stashSequenceView(mode);
  try{
    const record=source||view.run||view.results;
    if(!source&&record.initial_source_id&&record.initial_source_id!==draftImageId){
      if(record.id!==selected?.continuous_series?.run_id)throw new Error('当前图片不属于这轮分镜，请返回首图重跑');
      return await rerunFromViewerSeries(selected.continuous_series);
    }
    const config=clone(source?source.config:view.config),steps=(source?source.steps:view.steps).map(t=>t.trim());
    validateSequenceConfig(mode,config);
    if(steps.length!==config.count||steps.some(t=>!t))throw new Error('当前分镜数量与总张数不一致或有空白；请补齐后再重跑，或点「规划分镜」');
    if(source){
      view.loaded=Promise.resolve();
      setContinuousPanelVisible(true,mode);
    }
    if(await prepareSequence(view,config,steps,record)){
      if(view===sequenceActiveView(mode)&&!view.stopRequested)await startSequenceGeneration(mode,{isRerun:true});
    }
  }catch(error){sequenceStatus(error.message||String(error),true,view);}
}

let sequenceSeriesRequest=0;
function viewerSequenceView(mode){
  const workspace=editorAIWorkspace(),pid=currentAI();
  if(sequenceActiveView(mode).workspace!==workspace||sequenceActiveView(mode).pid!==pid){
    // Following can leave a different source's task on display.
    sequenceDisplayKeys[mode]=null;
    syncSequenceMode(mode,workspace,pid);
  }
  return sequenceActiveView(mode);
}
async function readViewerSeries(series,rerun){
  if(!series?.run_id||workflowActive||switchingImage)return;
  const {run_id:runId,initial_source_id:sourceId}=series,mode=series.mode==='novel'?'novel':'continuous';
  if(selected?.continuous_series?.run_id!==runId||selected.continuous_series.initial_source_id!==sourceId)return;
  const pid=currentAI(),workspace=sourceId===null?'draft':'image:'+sourceId;
  const serial=++sequenceSeriesRequest;
  let view=sequenceActiveView(mode);
  if(view.busy)return;
  const stillCurrent=sequenceBinding(view);
  const run=await api.continuous_run(runId);
  if(serial!==sequenceSeriesRequest||!stillCurrent()||view.busy)return;
  if(!run||run.id!==runId||run.initial_source_id!==sourceId||run.workspace_id!==workspace||(run.config.mode||'continuous')!==mode)
    throw new Error('系列记录或起点已变化，请重新打开首图');
  if(run.pid!==pid)throw new Error('请先切换到该系列原来的 AI 连接');
  view=viewerSequenceView(mode);
  if(view.busy)return;
  const matches=panel=>{
    const record=panel.run||panel.results;
    return panel.pid===pid&&record.id===runId&&record.initial_source_id===sourceId&&record.workspace_id===workspace&&record.pid===pid;
  };
  if(!rerun){
    if(!matches(view)){
      ++view.editRevision;
      view.loaded=Promise.resolve();view.loading=false;
      view.config=clone(run.config);view.steps=run.steps.slice();view.results=run;view.run=null;
    }
    if(document.body.classList.contains('ai-hidden'))$('toggleAI').click();
    showLeftPanel('chat');
    setContinuousPanelVisible(true,mode);
    sequenceStatus(`已载入本轮 ${run.completed.length}/${run.config.count} 张分镜；可直接点击「重新再跑一遍」或微调分镜。`,false,view);
    return;
  }
  let edits=matches(view)?view.steps.slice():null;
  if(sourceId!==null){
    if(!series.initial_source_present||run.series?.initial_source_present===false)throw new Error('起点首图已删除，未开始重跑');
    if(draftImageId!==sourceId){
      const original=view,revision=view.editRevision,draftRevision=draftDirtyRevision;
      const sourceRevision=continuousViews.get(JSON.stringify([workspace,pid,mode]))?.editRevision??0;
      const activation=activateGalleryImage(sourceId,true),navigation=gallerySelectionRevision;
      await activation;
      await aiWorkspaceRestoring;
      if(serial!==sequenceSeriesRequest||navigation!==gallerySelectionRevision||draftDirtyRevision!==draftRevision||
        original.editRevision!==revision||workflowActive||switchingImage||pid!==currentAI()||workspace!==editorAIWorkspace()||
        selected?.id!==sourceId||selected.continuous_series?.run_id!==runId||selected.continuous_series.initial_source_id!==sourceId)return;
      view=viewerSequenceView(mode);
      if(view.busy||view.loading||view.editRevision!==sourceRevision)return;
      if(!edits&&matches(view))edits=view.steps.slice();
    }
    if(selected?.id!==sourceId||selected.missing)throw new Error('首图不可用，未开始重跑');
  }
  await rerunSequenceGeneration(mode,{...run,steps:edits||run.steps});
}
async function openSeriesRunInPanel(series){return readViewerSeries(series,false);}
async function rerunFromViewerSeries(series){return readViewerSeries(series,true);}

function renderContinuousViewerBar(){
  const bar=$('continuousViewerBar');
  if(!bar)return;
  if(!selected||(!selected.continuous&&!selected.continuous_root&&!selected.continuous_series)){
    bar.hidden=true;bar.replaceChildren();return;
  }
  const cg=selected.continuous,root=selected.continuous_root,series=selected.continuous_series;
  const mode=(series?.mode||root?.mode||cg?.mode)==='novel'?'novel':'continuous';
  const modeLabel=mode==='novel'?'小说生图':'连续出图';
  const isSourceRoot=!!(series?.initial_source_id&&selected.id===series.initial_source_id);
  const isFirstFrame=!!(cg&&cg.frame===1);
  const isRootOrFirst=isSourceRoot||isFirstFrame;
  const metaText=isSourceRoot
    ? `${modeLabel}首图 · 已完成 ${series?.completed_count??root?.completed_count??0}/${series?.count??root?.count??0} 张`
    : `${modeLabel} · 第 ${cg?.frame??1}/${cg?.total??series?.count??1} 张${isFirstFrame?'（首图）':''}`;

  bar.hidden=false;bar.replaceChildren();
  const metaSpan=document.createElement('span');metaSpan.className='continuous-viewer-meta';metaSpan.textContent=metaText;
  bar.append(metaSpan);

  if(series){
    const strip=document.createElement('div');strip.className='continuous-seq-strip';
    if(series.initial_source_id){
      const originBtn=document.createElement('button');originBtn.type='button';
      originBtn.className='quiet continuous-seq-chip is-root'+(isSourceRoot?' is-active':'');
      originBtn.textContent='首图';
      originBtn.disabled=!series.initial_source_present;
      originBtn.title=series.initial_source_present?('回到起点首图'+(series.initial_source_title?'：'+series.initial_source_title:'')):'起点首图已删除';
      originBtn.onclick=()=>activateGalleryImage(series.initial_source_id,false).catch(err=>toast(err.message||String(err),true));
      strip.append(originBtn);
    }
    for(const item of series.frames||[]){
      const chip=document.createElement('button');chip.type='button';
      chip.className='quiet continuous-seq-chip'+(selected.id===item.id?' is-active':'');
      chip.textContent=String(item.frame);
      chip.disabled=!item.present||!item.id;
      chip.title=item.present?`第 ${item.frame}/${series.count} 张${item.instruction?' · '+item.instruction:''}`:`第 ${item.frame} 张已删除`;
      chip.onclick=()=>activateGalleryImage(item.id,false).catch(err=>toast(err.message||String(err),true));
      strip.append(chip);
    }
    bar.append(strip);

    if(isRootOrFirst){
      const actions=document.createElement('div');actions.className='continuous-viewer-actions';
      const panelBtn=document.createElement('button');panelBtn.type='button';panelBtn.className='quiet';
      panelBtn.textContent='分镜详情';
      panelBtn.title='在左侧连续面板查看或微调本轮分镜';
      panelBtn.onclick=()=>openSeriesRunInPanel(series).catch(err=>toast(err.message||String(err),true));
      actions.append(panelBtn);
      const runningStatus=new Set(['planning','thinking','generating','ready','prepared']);
      if(series.has_steps&&!runningStatus.has(series.status)){
        const rerunBtn=document.createElement('button');rerunBtn.type='button';rerunBtn.id='continuousViewerRerunBtn';
        rerunBtn.className='primary continuous-viewer-rerun';
        rerunBtn.textContent=`↻ 重新再跑一遍 (${series.count}张)`;
        rerunBtn.title='直接沿用本轮分镜设置从首图重新生成一轮（仍先确认点数报价）';
        rerunBtn.onclick=()=>rerunFromViewerSeries(series).catch(err=>toast(err.message||String(err),true));
        actions.append(rerunBtn);
      }
      bar.append(actions);
    }
  }
}

async function stopContinuousGeneration(view=continuousView,run=view?.pendingRun||view?.run,id=run?.id){
  if(!view||!view.busy)return;
  view.stopRequested=true;
  if(run){run.stopping=true;if(run.task)run.task.cancelled=true;}
  sequenceControls(view);sequenceStatus('停止后续中；已发送的请求可能仍会完成并计费。',false,view);
  if(id){
    const state=await api.continuous_stop(id);
    if((view.pendingRun||view.run)===run&&run.id===id)Object.assign(run,state);
  }
}
function bindCountControls(mode){
  const meta=sequenceMeta(mode),input=$(meta.countId),range=$(meta.rangeId);
  const auto=$(mode+'AutoCount');
  auto.onchange=()=>{
    const view=sequenceActiveView(mode),record=view.run||view.results;
    ++view.editRevision;
    if(auto.checked){
      view.manualCount=sequenceClampCount(input.valueAsNumber,meta);
      input.value=record.config?.auto_count&&record.steps.length?record.config.count:view.manualCount;
    }else if(view.manualCount!==undefined)input.value=view.manualCount;
    view.config=sequenceReadConfig(mode);
    sequenceSyncCountUI(mode,view.config.count);
    sequenceControls(view);
  };
  const apply=val=>{
    const view=sequenceActiveView(mode);
    ++view.editRevision;
    input.value=String(val);
    sequenceSyncCountUI(mode,val);
    view.config.count=input.valueAsNumber;
    sequenceActions(view);
  };
  document.querySelectorAll('['+meta.countAttr+']').forEach(b=>b.onclick=()=>apply(b.getAttribute(meta.countAttr)));
  range.oninput=()=>apply(range.value);
  input.oninput=()=>apply(input.value);
  input.onchange=()=>{
    if(!input.value.trim())return;
    apply(sequenceClampCount(input.value,meta));
  };
  $(meta.panelId).addEventListener('input',event=>{
    const field=event.target,view=sequenceActiveView(mode);
    if(field===input||field===range||field===auto||field.closest('.sequence-ai'))return;
    if(field.id===meta.followId){view.follow=field.checked;return;}
    ++view.editRevision;
    if(field.dataset.continuousStep!==undefined){
      const index=Number(field.dataset.continuousStep),empty=!field.value.trim(),previous=!view.steps[index].trim();
      view.steps[index]=field.value;
      if(empty!==previous){
        view.emptySteps+=empty?1:-1;
        field.setAttribute('aria-invalid',String(empty));sequenceActions(view);
      }
    }else {view.config=sequenceReadConfig(mode);updateSequenceNext(view);}
  });
}
async function bindContinuousGeneration(){
  if($('continuousOpen')){
    $('reversePromptPanel').before($('continuousOpen').parentElement,$('continuousPanel'),$('novelGenPanel'));
    return;
  }
  const launchBar=document.createElement('div');launchBar.className='continuous-launch-bar';
  const open=document.createElement('button');open.id='continuousOpen';open.type='button';open.className='quiet continuous-launch';open.textContent='连续出图';
  open.setAttribute('aria-expanded','false');open.setAttribute('aria-controls','continuousPanel');
  open.title='展开连续出图；收起面板或切图不会停止后台任务';

  const novelOpen=document.createElement('button');novelOpen.id='novelGenOpen';novelOpen.type='button';novelOpen.className='quiet continuous-launch';novelOpen.textContent='小说生图';
  novelOpen.setAttribute('aria-expanded','false');novelOpen.setAttribute('aria-controls','novelGenPanel');
  novelOpen.title='自由粘贴小说文本，由 AI 自动拆分分镜并逐张生图';
  launchBar.append(open,novelOpen);
  bindReverseResearch(launchBar);

  const panel=document.createElement('section');panel.id='continuousPanel';panel.className='continuous-panel';panel.hidden=true;panel.setAttribute('aria-label','连续出图');
  panel.innerHTML=`<div class="continuous-window-title"><span class="continuous-title-group"><span class="continuous-mode-pill">连续系列</span><strong>连续出图</strong></span><button id="continuousClose" type="button" class="quiet continuous-close-btn" aria-label="收起连续出图面板">收起</button></div><div class="continuous-fields">
    <div class="continuous-next" id="continuousNext" aria-live="polite"></div>
    <label>开头<textarea id="continuousOpening" rows="2" placeholder="例如：清晨，帆船从小镇码头出发"></textarea></label>
    <label>结尾<textarea id="continuousEnding" rows="2" placeholder="例如：日落时，帆船抵达灯塔下"></textarea></label>
    <label>中间节点（可选）<textarea id="continuousNodes" rows="2" placeholder="例如：穿过薄雾，绕过礁石。留空由 AI 推演"></textarea></label>
    <div class="continuous-row continuous-count-row"><span>总张数</span><label><input id="continuousAutoCount" type="checkbox" aria-controls="continuousCountReason">AI 决定张数</label><small id="continuousCountReason" class="continuous-count-reason" aria-live="polite" hidden></small><button type="button" class="quiet" data-continuous-count="5">5 张</button><button type="button" class="quiet" data-continuous-count="10">10 张</button><button type="button" class="quiet" data-continuous-count="20">20 张</button><span class="continuous-custom-count"><input id="continuousCountRange" type="range" min="2" max="50" value="5" aria-label="自定义总张数滑块"><input id="continuousCount" type="number" min="2" max="50" value="5" aria-label="总张数"><small>2–50 张</small></span></div>
    <div class="continuous-row"><span>参考上一张</span><label><input id="continuousUseImage" type="checkbox">实际图片</label><label><input id="continuousUsePrompt" type="checkbox" checked>提示词</label></div>
    <label class="continuous-follow"><input id="continuousFollow" type="checkbox" checked>生成后跟随新图（手动切图或编辑时不抢占）</label>
    <div class="continuous-row continuous-actions-row"><button id="continuousPlan" type="button" class="accent-btn" aria-label="规划分镜">规划<span>分镜</span></button><button id="continuousStart" type="button" class="primary" disabled>开始连续出图</button><button id="continuousRerun" type="button" class="primary continuous-rerun-btn" hidden>重新再跑一遍</button><button id="continuousStop" type="button" class="quiet danger" aria-label="停止后续" disabled>停止<span>后续</span></button></div>
    <details id="continuousOutboundDetails" class="ai-request-panel" hidden><summary>最近一次发送正文</summary><pre id="continuousOutboundText"></pre></details>
    <div id="continuousStatus" role="status" aria-live="polite"></div><div id="continuousSteps"></div><div id="continuousResults" class="continuous-results-grid"></div>
    </div>`;

  const novelPanel=document.createElement('section');novelPanel.id='novelGenPanel';novelPanel.className='continuous-panel novel-gen-panel';novelPanel.hidden=true;novelPanel.setAttribute('aria-label','小说生图');
  novelPanel.innerHTML=`<div class="continuous-window-title"><span class="continuous-title-group"><span class="continuous-mode-pill">小说分镜</span><strong>小说生图</strong></span><span id="novelBaseSource" class="novel-base-badge"></span><button id="novelGenClose" type="button" class="quiet continuous-close-btn" aria-label="收起小说生图面板">收起</button></div><div class="continuous-fields">
    <div class="continuous-next" id="novelNext" aria-live="polite"></div>
    <label class="novel-text-field"><span class="novel-label-row"><span>小说文本</span><small id="novelTextCount">0 字</small></span><textarea id="novelText" rows="6" placeholder="粘贴片段或章节。例如：雨停了，她合上伞，沿着倒映灯火的小路走向车站。"></textarea></label>
    <label>画面补充（可选）<textarea id="novelGuidance" rows="2" placeholder="例如：水彩风格，先拍街景，再特写伞尖的水滴"></textarea></label>
    <div class="continuous-row continuous-count-row"><span>分镜张数</span><label><input id="novelAutoCount" type="checkbox" aria-controls="novelCountReason">AI 决定张数</label><small id="novelCountReason" class="continuous-count-reason" aria-live="polite" hidden></small><button type="button" class="quiet" data-novel-count="3">3 张</button><button type="button" class="quiet" data-novel-count="5">5 张</button><button type="button" class="quiet" data-novel-count="10">10 张</button><button type="button" class="quiet" data-novel-count="20">20 张</button><span class="continuous-custom-count"><input id="novelCountRange" type="range" min="1" max="50" value="5" aria-label="自定义小说分镜张数滑块"><input id="novelCount" type="number" min="1" max="50" value="5" aria-label="小说分镜总张数"><small>1–50 张</small></span></div>
    <div class="continuous-row"><span>接入当前图</span><label><input id="novelUseImage" type="checkbox">实际画面（看图）</label><label><input id="novelUsePrompt" type="checkbox" checked>提示词 / 角色</label></div>
    <label class="continuous-follow"><input id="novelFollow" type="checkbox" checked>生成后跟随新图（手动切图或编辑时不抢占）</label>
    <div class="continuous-row continuous-actions-row"><button id="novelPlan" type="button" class="accent-btn" aria-label="规划分镜">规划<span>分镜</span></button><button id="novelStart" type="button" class="primary" disabled>开始小说生图</button><button id="novelRerun" type="button" class="primary continuous-rerun-btn" hidden>重新再跑一遍</button><button id="novelStop" type="button" class="quiet danger" aria-label="停止后续" disabled>停止<span>后续</span></button></div>
    <details id="novelOutboundDetails" class="ai-request-panel" hidden><summary>最近一次发送正文</summary><pre id="novelOutboundText"></pre></details>
    <div id="novelStatus" role="status" aria-live="polite"></div><div id="novelSteps"></div><div id="novelResults" class="continuous-results-grid"></div>
    </div>`;

  $('reversePromptPanel').before(launchBar,panel,novelPanel);

  open.onclick=()=>setContinuousPanelVisible(panel.hidden,'continuous');
  $('continuousClose').onclick=()=>setContinuousPanelVisible(false,'continuous');
  novelOpen.onclick=()=>setContinuousPanelVisible(novelPanel.hidden,'novel');
  $('novelGenClose').onclick=()=>setContinuousPanelVisible(false,'novel');

  $('novelText').addEventListener('input',updateNovelTextStats);

  bindSequenceAI('continuous');bindSequenceAI('novel');
  bindCountControls('continuous');
  bindCountControls('novel');

  $('continuousPlan').onclick=()=>planSequenceGeneration('continuous');
  $('continuousStart').onclick=()=>startSequenceGeneration('continuous');
  $('continuousRerun').onclick=()=>rerunSequenceGeneration('continuous');
  $('continuousStop').onclick=()=>{const view=sequenceActiveView('continuous');return stopContinuousGeneration(view).catch(error=>sequenceStatus('停止请求失败：'+error.message,true,view));};

  $('novelPlan').onclick=()=>planSequenceGeneration('novel');
  $('novelStart').onclick=()=>startSequenceGeneration('novel');
  $('novelRerun').onclick=()=>rerunSequenceGeneration('novel');
  $('novelStop').onclick=()=>{const view=sequenceActiveView('novel');return stopContinuousGeneration(view).catch(error=>sequenceStatus('停止请求失败：'+error.message,true,view));};

  syncContinuousWorkspace();
  renderContinuousViewerBar();
}

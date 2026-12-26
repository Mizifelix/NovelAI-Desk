'use strict';
let aiState=null,aiConfigId='',aiAttachments=[],aiModelCatalog=[],aiPasteResult=null,aiPasteTarget=null,aiPasteViewId='',aiPasteRevision=0;
let aiSelecting=false,aiModelSaving=false,aiModelsLoading=false,aiModelsError=false,aiModelsRequest=0;
let aiOptions=null,aiOptionsLoading=false,aiOptionsSaving=false,aiOptionsRequest=0;
const aiModelCatalogs=new Map(),aiAttachmentPending=new Map();
const AI_FIELD_NAMES={positive:'画面正面',negative:'画面负面',character_positive:'人物正面',character_negative:'人物负面',skip:'不填入（标题 / 说明）',review:'待选择'};
const AI_FILTER_DEFAULT_KEYWORDS={
  positiveAdult:[
    'adult','adults','adult woman','adult women','adult female','adult females','adult man','adult men','adult male','adult males',
    'adult person','adult character','adult characters','grown woman','grown women','grown man','grown men','grown female','grown male',
    'grown-up','grown up','mature adult','mature woman','mature women','mature female','mature man','mature men','mature male',
    'young adult','legal adult','legal age','of legal age','above legal age','18+','18 plus','over 18','18 or older','aged 18 or older',
    '21+','over 21','all characters are adults','all characters are 18+','characters are adults','character is an adult',
    'consenting adult','consenting adults','clearly adult','confirmed adult','成年','成年人','成年女性','成年女子','成年男性',
    '成年男子','成年角色','成人','成人女性','成人男性','已成年','明确成年','年满18岁','18岁以上','十八岁以上',
    '达到法定年龄','法定年龄','非未成年','不是未成年','所有角色均为成年人','所有人物均已成年','18歳以上','成人済み','全員成人'
  ],
  negativeAge:[
    'loli','underage','underage person','underage people','underage character','underage characters','underage girl','underage boy',
    'underage female','underage male','minor','minors','minor character','minor characters','minor girl','minor boy','child','children',
    'kid','kids','child character','child characters','young child','little girl','little boy','preteen','pre-teen','juvenile',
    'schoolchild','toddler','infant','no minors','no minor','no underage','no underage characters','no children','no child',
    'exclude minors','minors excluded','without minors','not underage','not a minor','below 18','under 18','under 18 years old',
    'younger than 18','age below 18','未成年','未成年人','未成年女性','未成年男性','未成年角色','未满18岁','18岁以下',
    '十八岁以下','儿童','儿童角色','小孩','孩子','幼童','婴儿','萝莉','正太','幼女','幼男','无未成年人','不要未成年',
    '禁止未成年','排除未成年','不含未成年','无儿童','不要儿童','禁止儿童','未成年者','18歳未満','子供','幼児','ロリ','ショタ'
  ],
  negativeExposure:['no nudity','no revealing clothes','no exposed skin','不准暴露','禁止暴露']
};
let aiFilterSettings={
  enabled:false,
  scopes:{positive:true,negative:true,character_positive:true,character_negative:true},
  rules:{positiveAdult:true,negativeAge:true,negativeExposure:true},
  keywords:Object.fromEntries(Object.entries(AI_FILTER_DEFAULT_KEYWORDS).map(([key,values])=>[key,[...values]]))
};
let aiFilterRemoved=[],aiFilterUndone=false,aiFilterMode=null;
function currentAI(){return aiState?aiState.active:'chatgpt';}
const localAIProfiles={
  local_codex:{id:'local_codex',name:'本机 Codex',model:'Codex CLI'},
  local_agy:{id:'local_agy',name:'本机 Antigravity',model:''}
};
const AGY_EFFORT_LABELS={low:'低 · Low',medium:'中 · Medium',high:'高 · High',xhigh:'超高 · Extra',max:'最高 · Max'};
function aiProfile(pid){return localAIProfiles[pid]||aiState.profiles.find(p=>p.id===pid);}
function currentAIProfile(){return aiProfile(currentAI());}
function currentAIModel(){return currentAI()==='chatgpt'?$('chatModel').value:$('apiModel').value.trim();}
function aiOptionLabel(field,value,pid=currentAI()){
  if(pid==='local_agy'){
    if(value==='default')return '默认';
    if(field==='effort')return AGY_EFFORT_LABELS[value]||value;
  }
  if(pid==='local_codex'){
    if(value==='default')return 'CLI 默认';
    if(value==='persistent')return '持续思考 · Persistent';
    if(value==='fast')return '快速 · 更多额度';
  }
  if(field==='mode')return {default:'接口默认',standard:'普通',pro:'Pro',enabled:'开启思考',disabled:'关闭思考',adaptive:'自适应',between_tools:'仅工具间思考'}[value]||value;
  if(field==='effort')return CHAT_EFFORT_LABELS[value]||value;
  return {default:'接口默认',priority:pid==='chatgpt'?'快速 · 更多额度':'优先 · 额外计费',
    fast:'高速 · 额外计费',ultrafast:'极速',flex:'灵活调度'}[value]||value;
}
function aiOptionsReady(){
  return !aiOptionsLoading&&!aiOptionsSaving&&aiOptions!==null&&aiOptions.pid===currentAI()&&aiOptions.model===currentAIModel();
}
function selectedAIOptions(){
  return {mode:$('chatReasoningMode').value,effort:$('chatReasoningEffort').value,speed:$('chatSpeed').value};
}
function currentAIOptionLabel(field,value){
  if(currentAI()==='local_agy'&&field==='effort'&&value==='default'&&aiOptions.default_effort!=='default')
    return '默认 · '+aiOptionLabel(field,aiOptions.default_effort);
  return aiOptionLabel(field,value);
}
function renderAIOptionChoices(){
  for(const [field,id,plural] of [['mode','chatReasoningMode','modes'],['effort','chatReasoningEffort','efforts'],['speed','chatSpeed','speeds']]){
    const select=$(id);select.replaceChildren();
    if(aiOptions){
      const mode=$('chatReasoningMode').value;
      const values=field==='effort'?(aiOptions.modes.includes(mode)?aiOptions.efforts_by_mode[mode]:[]):aiOptions[plural];
      for(const value of values)select.add(new Option(currentAIOptionLabel(field,value),value));
      if(aiOptions.invalid&&!values.includes(aiOptions.selected[field])){
        const unavailable=new Option('已失效 · 请重选',aiOptions.selected[field]);unavailable.disabled=true;select.add(unavailable);
      }
      select.value=aiOptions.selected[field];select.title=currentAIOptionLabel(field,select.value);
    }else select.add(new Option(aiOptionsLoading?'读取中…':'先选择模型',''));
  }
  renderAIOptionControls();
}
function renderAIOptionControls(){
  const busy=chatActionsBusy(),ready=aiOptionsReady(),agy=currentAI()==='local_agy';
  $('aiOptionControls').style.gridTemplateColumns=agy?'1fr':'';
  for(const id of ['chatReasoningMode','chatReasoningEffort','chatSpeed']){
    const select=$(id);
    select.parentElement.hidden=agy&&select.options.length<2;
    select.disabled=busy||!ready||select.options.length<2;
  }
}
// Cache capabilities, never workspace-specific selections. Share in-flight reads.
const aiOptionCatalogs=new Map();
function modelOptionsFor(pid,account,model){
  const key=JSON.stringify([pid,account,model]);
  if(!aiOptionCatalogs.has(key)){
    const read=api.ai_model_options(pid,model,account).catch(error=>{
      if(aiOptionCatalogs.get(key)===read)aiOptionCatalogs.delete(key);
      throw error;
    });
    aiOptionCatalogs.set(key,read);
  }
  return aiOptionCatalogs.get(key);
}
function invalidateModelOptions(pid){
  for(const key of aiOptionCatalogs.keys())if(JSON.parse(key)[0]===pid)aiOptionCatalogs.delete(key);
}
function validAITiers(options,selected){
  return options.modes.includes(selected.mode)&&options.efforts_by_mode[selected.mode].includes(selected.effort)&&options.speeds.includes(selected.speed);
}
async function loadAIModelOptions(recent){
  const pid=currentAI(),model=currentAIModel(),workspace=currentAIWorkspace(),revision=aiWorkspaceRevision,request=++aiOptionsRequest;
  const account=pid==='chatgpt'?chatState.active:null;
  const current=()=>isAIWorkspaceCurrent(workspace,revision)&&request===aiOptionsRequest&&pid===currentAI()&&
    model===currentAIModel()&&(pid!=='chatgpt'||account===chatState.active);
  aiOptions=null;aiOptionsLoading=!!model;renderAIOptionChoices();renderChatState(chatState);
  if(!model)return true;
  try{
    const options=await modelOptionsFor(pid,account,model);
    if(!current())return false;
    const saved=aiWorkspaceProfile(pid);
    const useSaved=saved?.model===model&&(pid!=='chatgpt'||saved.profile_id===account)&&Object.keys(saved.options).length;
    const selected=recent?await recentAITiers(pid,recent,options):clone(useSaved?saved.options:options.selected);
    if(!current())return false;
    aiOptions={...options,pid,model,selected};
    if(!validAITiers(options,selected)){
      aiOptions.invalid=true;
      if(useSaved&&!aiModelsError)await forgetRecentAIModel(pid,saved);
      if(current())chatStatus(aiModelsError?'未获取模型目录，请刷新后再确认档位。':'模型档位已变，请重新选择标为「已失效」的档位。',true);
      return false;
    }
    return true;
  }catch(error){
    if(current())chatStatus('模型设置读取失败：'+(error.message||String(error)),true);
    return false;
  }finally{
    if(isAIWorkspaceCurrent(workspace,revision)&&request===aiOptionsRequest){aiOptionsLoading=false;renderAIOptionChoices();renderChatState(chatState);}
  }
}
async function saveAIModelOptions(){
  if(chatActionsBusy())return false;
  return commitAIModelOptions();
}
async function commitAIModelOptions(){
  if(!aiOptionsReady())return false;
  const confirmed=aiOptions;
  const pid=currentAI(),model=currentAIModel(),options=selectedAIOptions(),workspace=currentAIWorkspace(),revision=aiWorkspaceRevision;
  if(!aiOptions.modes.includes(options.mode)||!aiOptions.speeds.includes(options.speed))return false;
  const efforts=aiOptions.efforts_by_mode[options.mode];
  if(localAIProfiles[pid]&&!efforts.includes(options.effort))return false;
  if(!efforts.includes(options.effort))options.effort='default';
  $('chatReasoningEffort').replaceChildren();
  for(const effort of efforts)$('chatReasoningEffort').add(new Option(currentAIOptionLabel('effort',effort),effort));
  $('chatReasoningEffort').value=options.effort;
  aiOptionsSaving=true;renderChatState(chatState);
  try{
    aiOptions={...aiOptions,selected:options,pid,model,invalid:false};
    await rememberAIWorkspaceSelection(true);
    if(!isAIWorkspaceCurrent(workspace,revision)||pid!==currentAI()||model!==currentAIModel())return false;
    if(pid==='chatgpt'){chatState.model=model;chatState.reasoning[model]={...options};}
    else currentAIProfile().model=model;
    renderAIOptionChoices();chatStatus('');return true;
  }catch(error){
    if(isAIWorkspaceCurrent(workspace,revision)){aiOptions=confirmed;renderAIOptionChoices();chatStatus(error.message||String(error),true);}
    return false;
  }
  finally{if(isAIWorkspaceCurrent(workspace,revision)){aiOptionsSaving=false;renderChatState(chatState);}}
}
function aiRequestSelection(){
  if(imagePromptVersionBusy)throw new Error('提示词版本切换中，请稍后发送');
  const pid=currentAI(),model=currentAIModel();
  if(!model)throw new Error('先选择或填写模型 ID');
  if(!aiOptionsReady())throw new Error('模型设置尚未就绪，请等待或重新选择模型');
  if(aiOptions.invalid)throw new Error('请重新选择已失效的模型档位');
  return {pid,model,reasoning:selectedAIOptions(),workspace_id:currentAIWorkspace()};
}
// 只在启动和保存成功后更新顺序；重绘、切图和读取档位不改变记录。
let aiRecentModels=[],aiPinnedModels=[];
function loadAIRecentSelections(selections,pins=[]){
  aiRecentModels=selections.map(({pid,...entry})=>({pid,entry}));
  aiPinnedModels=pins;
}
function aiSelectionKey(pid,{model,profile_id,options}){
  return JSON.stringify([pid,model,profile_id||'',options.mode,options.effort,options.speed]);
}
function rememberRecentAIModel(pid,entry){
  const key=aiSelectionKey(pid,entry);
  aiRecentModels=[{pid,entry:clone(entry)},...aiRecentModels.filter(item=>aiSelectionKey(item.pid,item.entry)!==key)].slice(0,5);
}
async function forgetRecentAIModel(pid,entry){
  const key=aiSelectionKey(pid,entry);
  const index=aiRecentModels.findIndex(item=>aiSelectionKey(item.pid,item.entry)===key);
  if(index===-1)return;
  await api.forget_ai_recent_selection({pid,...entry});
  aiRecentModels=aiRecentModels.filter(item=>aiSelectionKey(item.pid,item.entry)!==key);
}
async function recentAITiers(pid,entry,options){
  const selected=Object.keys(entry.options).length?entry.options:options.selected;
  if(validAITiers(options,selected))return clone(selected);
  if(pid===currentAI()&&aiModelsError)throw new Error('未获取模型目录，请刷新后再确认档位。');
  await forgetRecentAIModel(pid,entry);
  throw new Error('最近使用的档位已失效，请重新选择。');
}
function recentAIModelAvailable({pid,entry}){
  if(pid==='chatgpt')return chatState.profiles.some(p=>p.id===entry.profile_id)&&
    (entry.profile_id!==chatState.active||chatState.sharing);
  if(localAIProfiles[pid])return !aiModelCatalogs.has(pid)||aiModelCatalogs.get(pid).some(m=>m.id===entry.model);
  return aiState.profiles.some(p=>p.id===pid);
}
async function recentChatTarget(entry){
  const account=entry.profile_id;
  const state=chatState.active===account?chatState:await api.chatgpt_status(account);
  if(!state.sharing||state.active!==account){
    await forgetRecentAIModel('chatgpt',entry);
    throw new Error('最近使用的账号已失效，请重新登录。');
  }
  const models=aiWorkspaceChatCatalogs.get(account)||await api.chatgpt_models(account);
  if(!models.some(m=>m.slug===entry.model)){
    await forgetRecentAIModel('chatgpt',entry);
    throw new Error('最近使用的模型已失效，请重新选择。');
  }
  aiWorkspaceChatCatalogs.set(account,models);
  return {state:{...state,model:entry.model},models};
}
async function restoreRecentChatAccount(entry){
  const workspace=currentAIWorkspace(),revision=aiWorkspaceRevision;
  const previous={state:chatState,models:chatModels,options:aiOptions};
  let saved=false;
  chatLoginBusy=true;renderChatState(chatState);
  try{
    const target=await recentChatTarget(entry);
    if(!isAIWorkspaceCurrent(workspace,revision))return;
    chatState=target.state;setChatModelCatalog(target.models);
    if(!await loadAIModelOptions(entry)||!isAIWorkspaceCurrent(workspace,revision))return;
    await rememberAIWorkspaceSelection(true);
    saved=true;
    if(isAIWorkspaceCurrent(workspace,revision))chatStatus('');
  }catch(error){
    if(isAIWorkspaceCurrent(workspace,revision))chatStatus(error.message,true);
  }finally{
    if(isAIWorkspaceCurrent(workspace,revision)){
      if(!saved){chatState=previous.state;setChatModelCatalog(previous.models);aiOptions=previous.options;renderAIOptionChoices();}
      chatLoginBusy=false;renderChatState(chatState);
    }
  }
}
function activeAISelectionKey(){
  if(!aiOptionsReady()||aiOptions.invalid)return;
  return aiSelectionKey(currentAI(),{model:currentAIModel(),profile_id:currentAI()==='chatgpt'?chatState.active:null,options:aiOptions.selected});
}
function chooseRecentAIModel(choice){
  if(!followsAssistantModel(currentAIWorkspace())||!aiRecentModels.includes(choice))return;
  return activateAIChoice(choice);
}
function activateAIChoice(choice){
  const workspace=currentAIWorkspace(),revision=aiWorkspaceRevision;
  if(chatActionsBusy()||aiQuickApplying||aiModelChange||switchingImage||!recentAIModelAvailable(choice))return;
  const {pid,entry}=choice;
  if(pid!==currentAI())return selectAI(pid,undefined,entry).catch(error=>{
    if(isAIWorkspaceCurrent(workspace,revision))chatStatus('模型切换失败：'+error.message,true);
  });
  if(pid==='chatgpt'&&(entry.profile_id!==chatState.active||!chatModels.some(m=>m.slug===entry.model)))
    return trackAIModelChange(restoreRecentChatAccount(entry));
  if(aiSelectionKey(pid,entry)===activeAISelectionKey())return;
  // 同模型也走完整的档位校验、保存和失败回滚，不能仅按模型名跳过。
  return pid==='chatgpt'?chooseChatModel(entry.model,entry):chooseAPIModel(entry.model,entry);
}
function recentAILabel(pid,entry,name){
  const peers=aiRecentModels.slice(0,3).filter(item=>item.entry!==entry&&item.entry.model===entry.model);
  const parts=[];
  if(peers.some(item=>item.pid!==pid))parts.push(name);
  if(pid==='chatgpt'&&peers.some(item=>item.pid===pid&&item.entry.profile_id!==entry.profile_id))
    parts.push('账号'+(chatState.profiles.findIndex(p=>p.id===entry.profile_id)+1));
  const fields=peers.some(item=>item.entry.options.effort===entry.options.effort)?['speed','mode','effort']:['effort','mode','speed'];
  const short={persistent:'Persistent',fast:'加速',priority:peers.some(item=>item.entry.options.speed==='fast')?'优先':'加速',
    ultrafast:'极速',enabled:'思考',disabled:'关闭',between_tools:'工具间'};
  for(const field of fields){
    const value=entry.options[field];
    if(!value||value==='default'||!peers.some(item=>item.entry.options[field]!==value))continue;
    const label=short[value]||aiOptionLabel(field,value,pid);
    parts.push(pid==='local_agy'?label.split(' · ')[0]:label);
  }
  return [...parts,entry.model].join(' · ');
}
function renderAIRecentModels(busy){
  const bar=$('aiRecentModels');
  if(!followsAssistantModel(currentAIWorkspace())){bar.hidden=true;return;}
  if(busy){
    for(const button of bar.children)button.disabled=true;
    return;
  }
  const active=activeAISelectionKey();
  aiRecentModels=aiRecentModels.filter(recentAIModelAvailable);
  bar.hidden=!aiRecentModels.length;
  if(bar.hidden){bar.replaceChildren();return;}
  const buttons=aiRecentModels.slice(0,3).map((item,index)=>{
    const {pid,entry}=item,button=bar.children[index]||document.createElement('button');
    const name=pid==='chatgpt'?'ChatGPT':aiProfile(pid).name;
    const account=pid==='chatgpt'?' · '+chatState.profiles.find(p=>p.id===entry.profile_id).label:'';
    const tiers=(pid==='local_agy'?['effort']:['mode','effort','speed']).map(field=>aiOptionLabel(field,entry.options[field]||'default',pid));
    if(!button.firstChild)button.append(document.createElement('span'));
    button.type='button';button.disabled=false;
    button.title=name+account+' · '+entry.model+' · '+tiers.join(' / ');
    button.setAttribute('aria-label',button.title);
    button.setAttribute('aria-pressed',String(aiSelectionKey(pid,entry)===active));
    button.firstChild.textContent=recentAILabel(pid,entry,name);
    button.onclick=()=>chooseRecentAIModel(item);
    return button;
  });
  if(buttons.length!==bar.childElementCount)bar.replaceChildren(...buttons);
}
function quickTierLabels(options,pid){
  return ['mode','effort','speed'].filter(field=>options[field]&&options[field]!=='default')
    .map(field=>aiOptionLabel(field,options[field],pid).split(' · ')[0]);
}
function renderAIQuickTrigger(busy){
  const pid=currentAI(),model=currentAIModel();
  $('aiQuickSwitcherBtn').disabled=busy;
  $('aiQuickProvider').translate=!!localAIProfiles[pid];
  $('aiQuickProvider').textContent=pid==='chatgpt'?'ChatGPT':currentAIProfile()?.name;
  $('aiQuickModel').translate=!model;
  $('aiQuickModel').textContent=model||'选择模型';
  $('aiQuickTiers').textContent=aiOptionsReady()&&!aiOptions.invalid?quickTierLabels(aiOptions.selected,pid).join(' · '):'';
}
function bindAIQuickSwitcher(){
  const trigger=$('aiQuickSwitcherBtn'),dialog=$('aiQuickSwitcherPopover'),search=$('aiQuickSwitcherSearch');
  const list=$('aiQuickSwitcherList'),status=$('aiQuickSwitcherStatus'),options=$('aiQuickSwitcherOptions');
  const filters=$('aiQuickSwitcherFilters');
  let selectedIndex=0,choices=[],working=false,filter='all';
  const button=(label,action)=>{
    const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=action;return b;
  };
  async function update(action){
    if(working||chatActionsBusy())return;
    working=true;status.textContent='';filters.inert=list.inert=options.inert=true;
    try{await action();}
    catch(error){status.textContent=error.message;}
    finally{
      working=false;filters.inert=list.inert=options.inert=false;
      if(dialog.open){render();search.focus();}
    }
  }
  function choose(pid,entry){
    if(working||switchingImage||chatActionsBusy()||aiQuickApplying||aiModelChange)return;
    dialog.close();
    return activateAIChoice({pid,entry});
  }
  function pin(pid,entry,existing){
    return update(async()=>{
      if(!existing&&aiPinnedModels.length===12)throw Error('收藏已满 12 套，请先取消一个星标');
      const items=existing?aiPinnedModels.filter(p=>p!==existing):[{pid,...entry,label:entry.model},...aiPinnedModels];
      aiPinnedModels=await api.save_ai_pinned_models(items);
      list.scrollTop=0;
    });
  }
  function refresh(pid,account){
    return update(async()=>{
      status.textContent='正在刷新模型…';
      if(pid==='chatgpt'){
        const models=await api.chatgpt_models(account);
        aiWorkspaceChatCatalogs.set(account,models);invalidateModelOptions(pid);
        if(account===chatState.active){
          setChatModelCatalog(models);
          if(currentAI()===pid)await loadAIModelOptions();
        }
      }else if(pid===currentAI()){
        await refreshAPIModels(true);
        if(aiModelsError)throw Error(DeskI18n.original($('chatStatus')));
      }else{
        const profile=aiProfile(pid),models=await api.ai_models(pid);
        if(aiProfile(pid)!==profile)throw Error('连接已变更，请重新刷新');
        aiModelCatalogs.set(pid,models);invalidateModelOptions(pid);
      }
      status.textContent='已刷新模型';
    });
  }
  function reloadButton(pid,account,title){
    const reload=button('刷新',()=>refresh(pid,account));
    reload.dataset.refresh=pid;reload.title='刷新 '+title;
    return reload;
  }
  async function configure(pid){
    dialog.close();
    if(pid==='chatgpt'){
      if(currentAI()!==pid)await selectAI(pid);
      $('aiSettingsDetails').open=true;$('chatProfiles').focus();
    }else if(localAIProfiles[pid]){
      $('aiSettings').click();$('aiLocalConnections').querySelector('[data-test-local="'+pid+'"]').focus();
    }else{
      editAIConnection(pid);$('aiSettingsDialog').showModal();$('aiConfigURL').focus();
    }
  }
  function badge(count){
    const span=document.createElement('span');span.className='ai-switch-count';span.textContent=count;
    return span;
  }
  function renderFilters(platforms){
    const items=new Map([['all',{title:'全部'}],['favorites',{title:'★ 收藏'}],['recent',{title:'最近'}],...platforms]);
    if(!items.has(filter))filter='all';
    filters.replaceChildren();
    for(const [key,{title,count}] of items){
      const chip=button('',()=>{
        filter=key;list.scrollTop=0;render();search.focus();
      });
      const label=document.createElement('strong');label.textContent=title;chip.append(label);
      chip.translate=!platforms.has(key)||!!localAIProfiles[key];
      if(count)chip.append(badge(count));
      chip.dataset.filter=key;chip.title=title;chip.setAttribute('aria-pressed',String(filter===key));
      filters.append(chip);
    }
  }
  function renderOptions(){
    options.replaceChildren();
    if(!aiOptionsReady()){options.textContent='选好模型后可在这里调整档位';return;}
    const title=document.createElement('strong');
    title.textContent='当前 · '+currentAIModel();options.append(title);
    for(const [label,id,field] of [['模式','chatReasoningMode','mode'],['思考','chatReasoningEffort','effort'],['速度','chatSpeed','speed']]){
      const select=$(id);
      if(select.options.length<2)continue;
      const line=document.createElement('div');line.textContent=label;
      for(const option of select.options){
        if(option.disabled)continue;
        const value=option.value;
        const optionLabel=DeskI18n.original(option);
        const caption=value==='default'?'默认':field==='effort'?optionLabel.split(' · ')[0]:optionLabel;
        const b=button(caption,()=>update(async()=>{
          select.value=value;
          if(!await saveAIModelOptions())throw Error(DeskI18n.original($('chatStatus'))||'档位未保存');
        }));
        b.title=optionLabel;b.dataset[field]=value;
        b.setAttribute('aria-pressed',String(option.selected));line.append(b);
      }
      options.append(line);
    }
    if(options.childElementCount===1)title.textContent+=' · 仅支持默认档位';
  }
  function highlight(index,scroll=true){
    if(!choices.length)return;
    choices[selectedIndex].classList.remove('is-highlighted');
    selectedIndex=(index+choices.length)%choices.length;
    const active=choices[selectedIndex];
    active.classList.add('is-highlighted');
    if(scroll)active.scrollIntoView({block:'nearest'});
    search.setAttribute('aria-activedescendant',active.id);
  }
  function render(){
    const words=search.value.trim().toLowerCase().split(/\s+/);
    const matches=text=>words.every(word=>text.toLowerCase().includes(word));
    const fragment=document.createDocumentFragment(),active=activeAISelectionKey();
    const allowed=new Set([...$('aiProvider').options].map(option=>option.value));
    const pins=new Map(aiPinnedModels.map(item=>[aiSelectionKey(item.pid,item),item]));
    const platforms=new Map(),catalogs=[],empty=[];
    choices=[];selectedIndex=0;search.removeAttribute('aria-activedescendant');
    function group(title,rows,provider,account){
      const section=document.createElement('section'),head=document.createElement('header');
      const heading=document.createElement('strong');
      heading.translate=!provider||!!localAIProfiles[provider];
      heading.textContent=title;head.append(heading);
      const searchTitle=heading.translate?title+' '+DeskI18n.translate(title):title;
      if(provider){
        section.dataset.platform=provider;
        const kind=aiProfile(provider)?.provider||provider;
        const hue={chatgpt:164,claude:21,gemini:212,deepseek:233,grok:272}[kind]??(kind.charCodeAt(0)*47+kind.length*17)%360;
        head.style.setProperty('--platform-hue',hue);
        head.append(reloadButton(provider,account,title));
      }
      section.append(head);
      for(const {pid,entry,name} of rows){
        const profile=aiProfile(pid),accountLabel=chatState.profiles.find(p=>p.id===entry.profile_id)?.label;
        const label=pid==='chatgpt'?'ChatGPT · '+(accountLabel||'未登录'):profile?.name||'连接已移除';
        if(!matches([searchTitle,label,profile?.provider,pid,entry.model,name].join(' ')))continue;
        const row=document.createElement('div'),key=aiSelectionKey(pid,entry),existing=pins.get(key);
        const pick=button('',()=>choose(pid,entry));
        pick.dataset.model=entry.model;pick.dataset.pid=pid;
        pick.disabled=!allowed.has(pid)||!recentAIModelAvailable({pid,entry});
        pick.setAttribute('aria-pressed',String(active===key));
        const main=document.createElement('strong');main.textContent=entry.model;pick.append(main);
        if(!provider||name&&name!==entry.model){
          const detail=document.createElement('small');detail.textContent=provider?name:label;pick.append(detail);
        }
        const tiers=quickTierLabels(entry.options,pid);
        for(const tier of tiers){
          const tag=document.createElement('span');tag.className='ai-switch-tier';tag.textContent=tier;pick.append(tag);
        }
        pick.title=[label,entry.model,...tiers].join(' · ');
        if(!pick.disabled){pick.id='aiSwitchChoice'+choices.length;choices.push(pick);}
        const star=button(existing?'★':'☆',()=>pin(pid,entry,existing));
        star.dataset.pin=entry.model;star.setAttribute('aria-pressed',String(!!existing));
        star.title=(existing?'取消收藏 · ':'收藏 · ')+pick.title;
        star.setAttribute('aria-label',star.title);row.append(pick,star);section.append(row);
      }
      if(section.childElementCount===1)return;
      if(provider)heading.after(badge(section.childElementCount-1));
      fragment.append(section);
    }
    // Read only local catalogs on open/search. A refresh is always explicit and scoped to one connection.
    function catalog(pid,account,title,models,configured){
      const saved=aiWorkspaceProfile(pid);
      const ids=new Map(models.map(m=>[pid==='chatgpt'?m.slug:m.id,m.name]));
      if(configured&&!ids.has(configured)&&!localAIProfiles[pid])ids.set(configured,configured);
      if(!ids.size){empty.push({pid,account,title});return;}
      platforms.set(pid,{title:pid==='chatgpt'?'ChatGPT':title,count:(platforms.get(pid)?.count||0)+ids.size});
      catalogs.push({pid,account,title,saved,ids});
    }
    for(const {id,label} of chatState.profiles){
      if(id===chatState.active&&!chatState.sharing)continue;
      const models=aiWorkspaceChatCatalogs.get(id)||(id===chatState.active?chatModels:[]);
      const saved=aiWorkspaceProfile('chatgpt');
      const configured=saved?.profile_id===id?saved.model:id===chatState.active?chatState.model:null;
      catalog('chatgpt',id,'ChatGPT · '+label,models,models.length?null:configured);
    }
    for(const {id,name,model} of [...aiState.profiles,...Object.values(localAIProfiles)]){
      if(allowed.has(id))catalog(id,null,name,aiModelCatalogs.get(id)||[],model);
    }
    renderFilters(platforms);
    if(filter==='all'||filter==='favorites')
      group('★ 收藏',aiPinnedModels.map(({pid,label,...entry})=>({pid,entry,name:label})));
    if(filter==='all'||filter==='recent')group('最近使用',aiRecentModels.filter(recentAIModelAvailable));
    for(const {pid,account,title,saved,ids} of catalogs){
      if(filter!=='all'&&filter!==pid)continue;
      const rows=Array.from(ids,([model,name])=>{
        const recent=aiRecentModels.find(item=>item.pid===pid&&item.entry.profile_id===account&&item.entry.model===model);
        const current=pid===currentAI()&&model===currentAIModel()&&(pid!=='chatgpt'||account===chatState.active);
        const options=current&&aiOptionsReady()&&!aiOptions.invalid?aiOptions.selected:
          saved?.model===model&&saved.profile_id===account?saved.options:recent?.entry.options||{};
        return {pid,name,entry:{model,profile_id:account,options}};
      });
      group(title,rows,pid,account);
    }
    if(filter==='all'&&empty.length){
      const fold=document.createElement('details'),summary=document.createElement('summary');
      fold.open=!!list.querySelector('details[open]');
      for(const {pid,account,title} of empty){
        if(!matches([title,localAIProfiles[pid]&&DeskI18n.translate(title),pid,aiProfile(pid)?.provider].join(' ')))continue;
        const row=document.createElement('div'),label=document.createElement('strong');
        const settings=button('配置',()=>configure(pid));settings.dataset.configure=pid;
        label.translate=!!localAIProfiles[pid];label.textContent=title;row.append(label,reloadButton(pid,account,title),settings);fold.append(row);
      }
      if(fold.childElementCount){
        summary.textContent='未拉取 / 空平台 ('+fold.childElementCount+')';
        fold.prepend(summary);fragment.append(fold);
      }
    }
    if(!fragment.childElementCount)fragment.append(filter==='favorites'&&!pins.size?'点击模型旁的 ☆ 添加收藏':'没有匹配的模型，试试平台名或刷新连接');
    list.replaceChildren(fragment);highlight(0,false);renderOptions();
  }
  trigger.onclick=()=>{
    if(dialog.open){dialog.close();return;}
    if(working||switchingImage||aiQuickApplying||document.querySelector('dialog[open]'))return;
    search.value=status.textContent='';filter='all';list.replaceChildren();
    dialog.showModal();render();list.scrollTop=filters.scrollTop=0;search.focus();
  };
  dialog.onbeforetoggle=event=>trigger.setAttribute('aria-expanded',String(event.newState==='open'));
  $('aiQuickClose').onclick=()=>dialog.close();
  $('aiQuickManage').onclick=()=>{dialog.close();$('aiSettings').click();};
  dialog.onclick=event=>{
    if(event.target!==dialog)return;
    const box=dialog.getBoundingClientRect();
    if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)dialog.close();
  };
  search.oninput=()=>{list.scrollTop=0;render();};
  dialog.onkeydown=event=>{
    if(event.isComposing||event.keyCode===229)return;
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();dialog.close();}
    if(event.target!==search||!['ArrowDown','ArrowUp','Enter'].includes(event.key))return;
    event.preventDefault();event.stopPropagation();
    if(event.key==='Enter'){if(!event.repeat)choices[selectedIndex]?.click();}
    else highlight(selectedIndex+(event.key==='ArrowDown'?1:-1));
  };
}
function renderAIControls(){
  if(!aiState)return;
  const external=currentAI()!=='chatgpt',local=localAIProfiles[currentAI()],busy=chatActionsBusy();
  $('aiProvider').innerHTML='<option value="chatgpt">ChatGPT · 订阅</option>'+aiState.profiles.map(p=>'<option value="'+escapeHTML(p.id)+'">'+escapeHTML(p.name)+' · API</option>').join('');
  if(isPureChat()||!currentAIWorkspace().startsWith('workflow:')||local){
    const option=new Option(isPureChat()?'本机 Codex · 纯净对话':aiChatMode==='strict'?'本机 Codex · 专注执行':'本机 Codex · 提示词','local_codex');
    option.title='使用已登录的 Codex CLI 写提示词，消耗模型额度；图片仍由 NovelAI 生成';
    $('aiProvider').add(option,1);
    $('aiProvider').add(new Option(isPureChat()?'本机 Antigravity · 纯净对话':'本机 Antigravity · Google 订阅','local_agy'),2);
  }
  for(const [label,providers] of AI_PRESET_GROUPS){
    const group=document.createElement('optgroup');group.label='新连接 · '+label;
    for(const provider of providers){
      if(aiState.presets[provider]&&!aiState.profiles.some(p=>p.provider===provider))
        group.append(new Option('＋ 连接 '+aiState.presets[provider].label,'setup:'+provider));
    }
    if(group.childElementCount)$('aiProvider').append(group);
  }
  $('aiProvider').value=currentAI();
  for(const selector of ['.chat-accounts','#chatSignIn','#chatCancelLogin','#chatPlan']){
    const item=document.querySelector(selector);
    if(external)item.hidden=true;
  }
  $('chatModelControls').hidden=external;
  $('apiModelControls').hidden=!external;$('apiBilling').hidden=!external;
  $('apiBilling').textContent=currentAI()==='local_agy'?'使用本机 Antigravity 订阅额度'+(isPureChat()?'':' · NovelAI 负责出图'):
    local?'需登录 Codex CLI · 消耗模型额度 · NovelAI 负责出图':'使用所选 API 额度';
  $('apiRefreshModels').title=local?'重新读取'+local.name+' CLI 的看图模型和档位':'从当前 API 地址刷新模型列表；中转站可选自动协议或 OpenAI 兼容';
  $('apiModelPicker').setAttribute('aria-label',local?'选择'+local.name+' 模型':'选择 API 模型');
  $('apiCustomModel').hidden=!external||!!local;
  for(const id of ['aiProvider','aiSettings','apiModel','apiModelPicker','apiRefreshModels','aiAttach','conciseAttach','aiPasteBtn','chatProfiles','chatAddAccount','chatLogout','chatSignIn','chatModel'])$(id).disabled=busy;
  renderAIOptionControls();
  $('chatSend').disabled=busy||!aiOptionsReady()||aiOptions.invalid||(external?!$('apiModel').value.trim():!chatState.sharing||!$('chatModel').value);
  $('apiModelPicker').disabled=busy||aiModelsLoading;
  $('apiRefreshModels').disabled=busy||aiModelsLoading;
  $('chatModel').disabled=busy||!chatState.sharing||!chatModels.length;
  if($('aiQuickPresetBar'))$('aiQuickPresetBar').inert=busy;
  renderAIRecentModels(busy);
  renderAIQuickTrigger(busy);
  if($('continuousPanel'))syncContinuousWorkspace();
  renderChatSessionControls();renderAIAttachments();
  document.querySelectorAll('[data-ai-remove]').forEach(b=>b.disabled=busy);
}
function renderAPIModelPicker(){
  const picker=$('apiModelPicker'),selected=$('apiModel').value.trim();
  picker.hidden=false;picker.replaceChildren();$('apiModelList').replaceChildren();
  const placeholder=new Option(aiModelsLoading?'正在读取模型…':aiModelsError?'加载失败，点击刷新':aiModelCatalog.length?'选择模型…':'接口未返回模型','');
  placeholder.disabled=true;picker.add(placeholder);
  for(const model of aiModelCatalog){
    picker.add(new Option(model.name===model.id?model.id:model.name+' · '+model.id,model.id));
    const option=document.createElement('option');option.value=model.id;option.label=model.name;$('apiModelList').append(option);
  }
  if(selected&&!aiModelCatalog.some(m=>m.id===selected))picker.add(new Option(selected+(localAIProfiles[currentAI()]?' · 已保存':' · 自定义 / 已保存'),selected));
  picker.value=selected;picker.title=selected;
}
function selectAI(pid,configuredModel,recent){
  if(chatActionsBusy()||aiQuickApplying)return Promise.resolve();
  return trackAIModelChange(commitSelectAI(pid,configuredModel,recent));
}
async function commitSelectAI(pid,configuredModel,recent){
  const workspace=currentAIWorkspace(),revision=aiWorkspaceRevision;
  let conversations,chat;
  if(!recent)beginChatRestore(workspace,pid);
  const saved=(currentAI()==='chatgpt'||currentAIProfile())&&rememberAIWorkspaceSelection(false);
  aiSelecting=true;renderAIControls();
  try{
    await saved;
    if(!isAIWorkspaceCurrent(workspace,revision))return;
    if(recent){
      // 跨连接只提交一次目标组合，不先保存目标平台的默认模型。失败时仍是原会话。
      // 冷启动时先读取目标目录，否则接口尚未声明的档位会被误判为失效。
      if(pid==='chatgpt')chat=await recentChatTarget(recent);
      else if(!aiModelCatalogs.has(pid)){
        aiModelCatalogs.set(pid,await api.ai_models(pid));
        invalidateModelOptions(pid);
      }
      if(!isAIWorkspaceCurrent(workspace,revision))return;
      if(!recentAIModelAvailable({pid,entry:recent})){
        await forgetRecentAIModel(pid,recent);
        throw new Error('最近使用的模型已不可用，请重新选择。');
      }
      const [options,target]=await Promise.all([modelOptionsFor(pid,recent.profile_id,recent.model),api.ai_conversations(pid,workspace)]);
      if(!isAIWorkspaceCurrent(workspace,revision))return;
      const selected=await recentAITiers(pid,recent,options);
      if(!isAIWorkspaceCurrent(workspace,revision))return;
      await saveAIWorkspaceSelection(workspace,pid,{...recent,options:selected},followsAssistantModel(workspace));
      if(!isAIWorkspaceCurrent(workspace,revision))return;
      conversations=target;
      beginChatRestore(workspace,pid);
    }
    ++aiModelsRequest;aiModelsLoading=false;aiModelsError=false;++aiOptionsRequest;aiOptions=null;renderAIOptionChoices();
    aiState.active=pid;aiModelCatalog=aiModelCatalogs.get(pid)||[];
    const profile=aiWorkspaceProfile(pid);
    if(chat){chatState=chat.state;setChatModelCatalog(chat.models);}
    else if(pid==='chatgpt')chatState.model=profile.model;
    else if(configuredModel!==undefined){
      currentAIProfile().model=configuredModel;
      if(aiWorkspaceReady)aiWorkspaceDefaults.profiles[pid]={model:configuredModel,options:{},profile_id:null};
    }else if(profile)currentAIProfile().model=profile.model;
    $('apiModel').value=pid==='chatgpt'?'':currentAIProfile().model;
    $('apiCustomModel').open=false;renderAPIModelPicker();
    if(recent)renderChatConversations(conversations);
    else await refreshChatConversations();
    if(!isAIWorkspaceCurrent(workspace,revision))return;
    await clearChatTransient();
    if(!isAIWorkspaceCurrent(workspace,revision))return;
    chatStatus('');
    if(recent){
      await loadSelectedAIModels();
      if(isAIWorkspaceCurrent(workspace,revision))await loadAIActivity();
      return;
    }
    await loadAIActivity();
    if(!isAIWorkspaceCurrent(workspace,revision))return;
    await loadSelectedAIModels();
    if(isAIWorkspaceCurrent(workspace,revision)&&aiOptionsReady()&&!aiOptions.invalid)await rememberAIWorkspaceSelection();
  }finally{if(isAIWorkspaceCurrent(workspace,revision)){cancelChatRestore();aiSelecting=false;renderChatState(chatState);}}
}
async function loadSelectedAIModels(){
  if(currentAI()!=='chatgpt')return refreshAPIModels(false);
  if(chatState.sharing&&!chatModels.length){await loadChatModels();renderChatState(chatState);}
  else {
    setChatModelCatalog(chatModels);
    await loadAIModelOptions();
  }
}
async function refreshAPIModels(force=true){
  const pid=currentAI(),workspace=currentAIWorkspace(),revision=aiWorkspaceRevision;
  if(pid==='chatgpt')return;
  const cached=aiModelCatalogs.get(pid);
  if(!force&&cached&&(pid!=='local_agy'||cached.some(m=>m.id===currentAIModel()))){
    aiModelCatalog=cached;renderAPIModelPicker();await loadAIModelOptions();renderAIControls();return;
  }
  const request=++aiModelsRequest;
  aiModelsLoading=true;aiModelsError=false;renderAPIModelPicker();renderAIControls();
  try{
    const models=await api.ai_models(pid);
    if(!isAIWorkspaceCurrent(workspace,revision)||request!==aiModelsRequest||currentAI()!==pid)return;
    invalidateModelOptions(pid);
    aiModelCatalog=models;aiModelCatalogs.set(pid,models);
    const previous=currentAIModel();
    if(pid==='local_agy'&&!models.some(m=>m.id===previous)){
      if(!models.length)throw new Error('本机 Antigravity 未列出可用模型，请检查登录状态后刷新。');
      currentAIProfile().model=$('apiModel').value=models[0].id;
      renderAPIModelPicker();
    }
    await loadAIModelOptions();
    if(pid==='local_agy'){
      if(!isAIWorkspaceCurrent(workspace,revision)||request!==aiModelsRequest||currentAI()!==pid||!aiOptionsReady()||aiOptions.invalid)return;
      const changed=previous!==currentAIModel();
      if(changed&&previous){
        const notice='本机 Antigravity 已不再列出「'+previous+'」，已切换至「'+currentAIModel()+'」，可在模型列表中改选。';
        chatStatus(notice);toast(notice);
      }else chatStatus('已读取本机 Antigravity 订阅的 '+models.length+' 个模型。');
      if(force&&changed)await rememberAIWorkspaceSelection();
    }else if(pid==='local_codex'){
      if(isAIWorkspaceCurrent(workspace,revision)&&currentAI()===pid&&aiOptionsReady()&&!aiOptions.invalid)chatStatus('已读取本机 Codex 看图模型。需登录 CLI，使用模型额度；出图仍由 NovelAI 完成。');
    }else if(isAIWorkspaceCurrent(workspace,revision)&&currentAI()===pid&&(!currentAIModel()||aiOptionsReady()&&!aiOptions.invalid))chatStatus(models.length?'已获取 '+models.length+' 个模型，请选择；自动协议、思考选项与看图能力以接口声明为准':'接口未返回模型，可手填模型 ID',!models.length);
  }catch(error){
    if(!isAIWorkspaceCurrent(workspace,revision)||request!==aiModelsRequest||currentAI()!==pid)return;
    aiModelsError=true;chatStatus('模型列表读取失败：'+DeskI18n.translate(error.message||String(error)),true);
    if(localAIProfiles[pid]){
      aiOptions=null;invalidateModelOptions(pid);aiModelCatalogs.delete(pid);aiModelCatalog=[];renderAIOptionChoices();
    }else if(currentAIModel()&&!aiOptionsReady())await loadAIModelOptions();
  }finally{
    if(isAIWorkspaceCurrent(workspace,revision)&&request===aiModelsRequest&&currentAI()===pid){aiModelsLoading=false;renderAPIModelPicker();renderChatState(chatState);}
  }
}
function chooseAPIModel(model,recent){
  model=model.trim();
  if(!model||chatActionsBusy()||aiQuickApplying)return;
  return trackAIModelChange(commitChooseAPIModel(model,recent));
}
async function commitChooseAPIModel(model,recent){
  const pid=currentAI(),profile=currentAIProfile(),workspace=currentAIWorkspace(),revision=aiWorkspaceRevision;
  const confirmed={model:profile.model,options:aiOptions};
  const current=()=>isAIWorkspaceCurrent(workspace,revision)&&pid===currentAI();
  let committed=false;
  aiModelSaving=true;$('apiModel').value=model;renderAIControls();
  try{
    if(!await loadAIModelOptions(recent)||!current())return;
    await rememberAIWorkspaceSelection(true);
    if(!current())return;
    profile.model=model;committed=true;chatStatus('');
  }catch(error){
    if(current())chatStatus('模型未保存：'+error.message,true);
  }finally{
    if(current()){
      if(!committed){$('apiModel').value=confirmed.model;aiOptions=confirmed.options;renderAIOptionChoices();}
      aiModelSaving=false;renderAPIModelPicker();renderChatState(chatState);
    }
  }
}
let aiConfigRevision=0,aiConfigModels=[];
const AI_PRESET_GROUPS=[
  ['国际官方',['openai','gemini','claude','grok','openrouter','groq','mistral','together','fireworks']],
  ['国内主流',['deepseek','siliconflow','dashscope','volcengine','zhipu','moonshot','minimax']],
  ['本地与中转',['ollama','lmstudio','azure','responses','compatible']]
];
function renderAIConfigTemplates(){
  const select=$('aiConfigProvider'),templates=$('aiConnectionTemplates');
  select.replaceChildren();templates.replaceChildren();
  for(const [label,providers] of AI_PRESET_GROUPS){
    const group=document.createElement('optgroup'),section=document.createElement('section'),title=document.createElement('h3');
    group.label=title.textContent=label;section.append(title);
    for(const provider of providers){
      const preset=aiState.presets[provider];
      if(!preset)continue;
      group.append(new Option(preset.label,provider));
      const button=document.createElement('button');
      button.type='button';button.dataset.aiTemplate=provider;button.textContent=preset.label;
      section.append(button);
    }
    select.append(group);templates.append(section);
  }
}
function syncAIConfigHints(){
  const provider=$('aiConfigProvider').value,protocol=$('aiConfigProtocol').value;
  const profile=aiConfigId&&aiProfile(aiConfigId),url=$('aiConfigURL').value.trim();
  const same=profile&&profile.provider===provider&&profile.base_url===url;
  const loopback=['ollama','lmstudio','compatible'].includes(provider)&&
    /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(url);
  $('aiConfigKey').placeholder=same&&profile.has_key?'留空保留已保存的 Key':
    loopback?'本机服务无鉴权时可留空':'在本机加密保存';
  $('aiConfigHeadersHint').textContent=same&&profile.has_extra_headers?'已保存请求头。留空保留，填写 {} 清空。':'例如 api-key、HTTP-Referer、X-Title。仅向可信地址发送。';
  $('aiWorkspaceLabel').hidden=protocol!=='anthropic'&&!(provider==='claude'&&protocol==='auto');
  $('aiConfigURLHint').hidden=protocol!=='azure_openai'&&provider!=='azure';
}
function normalizeAIConfigURL(){
  const input=$('aiConfigURL'),protocol=$('aiConfigProtocol').value;
  let url=input.value.trim().replace(/\/+$/,'');
  if(/^https?:\/\/[^/]+\//i.test(url)&&!/[?#]/.test(url)){
    // 自动协议需要原始端点后缀；后端识别协议后再保存基础地址。
    url=url.replace(protocol==='auto'?/\/+models$/i:/\/+(?:chat\/completions|messages|responses|models)$/i,'');
  }
  const native=protocol==='gemini'||(protocol==='auto'&&/\/v1(?:beta)?$/i.test(url)&&['gemini','responses','openai'].includes($('aiConfigProvider').value));
  if(!native&&/^https?:\/\/generativelanguage\.googleapis\.com(?::443)?(?:\/v1(?:beta)?(?:\/openai(?:\/chat\/completions)?)?)?$/i.test(url)){
    url='https://generativelanguage.googleapis.com/v1beta/openai';
  }
  return input.value=url;
}
function autoDetectGoogleAPI(source){
  if($('aiConfigProtocol').dataset.manual)return;
  const url=$('aiConfigURL').value.trim().replace(/\/+$/,'');
  const isGoogleURL=/^https?:\/\/generativelanguage\.googleapis\.com(?::443)?(?:\/|$)/i.test(url);
  if(!isGoogleURL&&!(source==='key'&&/^AIza[0-9A-Za-z_-]+$/.test($('aiConfigKey').value.trim())))return;
  const provider=$('aiConfigProvider').value,name=$('aiConfigName').value.trim(),presets=aiState.presets;
  const presetURL=!url||url==='http://localhost:11434/v1'||url==='https://api.openai.com/v1'||
    Object.values(presets).some(p=>p.base_url===url);
  if(isGoogleURL)normalizeAIConfigURL();
  else if(presetURL){
    $('aiConfigURL').value=presets.gemini.base_url;
    $('aiConfigExtraHeaders').value='';
  }
  if(!name||name===DeskI18n.translate(presets[provider].label)||name===({grok:'Grok',claude:'Claude',compatible:'本机 Ollama/vLLM'})[provider])
    $('aiConfigName').value=presets.gemini.label;
  $('aiConfigProvider').value='gemini';
  $('aiConfigProtocol').value=presets.gemini.protocol;
  syncAIConfigHints();markAIConfigTemplate('gemini');
  if(!isGoogleURL&&!presetURL)aiConfigStatus('已识别 Google Key · 已保留自定义地址，请确认地址可信后再测试或保存');
  else aiConfigStatus('已自动识别为 Google Gemini API','ok');
}
function readAIConnection(){
  const headers=$('aiConfigExtraHeaders').value.trim();
  return {id:aiConfigId,provider:$('aiConfigProvider').value,name:$('aiConfigName').value,
    protocol:$('aiConfigProtocol').value,...(headers?{extra_headers:headers}:{}),
    base_url:normalizeAIConfigURL(),key:$('aiConfigKey').value,model:$('aiConfigModel').value,workspace:$('aiConfigWorkspace').value};
}
function showAIConfigKey(visible){
  $('aiConfigKey').type=visible?'text':'password';
  $('aiConfigKeyToggle').textContent=visible?'👁 隐藏':'👁 显示';
  $('aiConfigKeyToggle').setAttribute('aria-pressed',String(visible));
}
function aiConfigStatus(text,level=''){
  $('aiConnectionTestStatus').textContent=text;
  $('aiConnectionTestStatus').dataset.level=level;
}
function renderAIConfigModels(){
  const query=$('aiConfigModelSearch').value.trim().toLowerCase(),list=$('aiConfigModels');
  const fragment=document.createDocumentFragment();
  for(const id of aiConfigModels){
    if(!id.toLowerCase().includes(query))continue;
    const button=document.createElement('button');
    button.type='button';button.dataset.aiModel=id;button.textContent=id;
    button.setAttribute('aria-pressed',String(id===$('aiConfigModel').value));
    fragment.append(button);
  }
  list.replaceChildren(fragment.childElementCount?fragment:'无匹配模型，可直接填写 ID');
}
function setAIConfigModels(ids){
  aiConfigModels=[...new Set(ids)];
  $('aiConfigModelPicker').hidden=!ids.length;
  $('aiConfigModelSearch').value='';
  renderAIConfigModels();
}
function resetAIConnectionTest(){
  ++aiConfigRevision;
  $('aiTestConnection').disabled=false;
  $('aiSettingsStatus').textContent='';
  aiConfigStatus('仅读取 /models · 不发送对话');
  setAIConfigModels([]);
}
function markAIConfigTemplate(template){
  for(const section of $('aiConnectionTemplates').children)for(const button of section.children){
    if(!button.dataset.aiTemplate)continue;
    button.setAttribute('aria-pressed',String(button.dataset.aiTemplate===template));
  }
}
function applyAIConfigTemplate(provider){
  const preset=aiState.presets[provider];
  $('aiConfigProvider').value=provider;
  $('aiConfigName').value=DeskI18n.translate(preset.label);$('aiConfigURL').value=preset.base_url;
  $('aiConfigProtocol').value=preset.protocol;delete $('aiConfigProtocol').dataset.manual;
  $('aiConfigKey').value=$('aiConfigExtraHeaders').value='';
  $('aiConfigModel').value='';$('aiConfigWorkspace').value='';
  syncAIConfigHints();showAIConfigKey(false);markAIConfigTemplate(provider);resetAIConnectionTest();
}
function editAIConnection(pid=''){
  aiConfigId=pid;
  const p=pid?aiProfile(pid):null;
  $('aiDeleteConnection').hidden=!pid;$('aiConfigAdvanced').open=false;
  applyAIConfigTemplate(p?p.provider:'openai');
  if(p){
    $('aiConfigName').value=p.name;$('aiConfigURL').value=p.base_url;
    $('aiConfigModel').value=p.model;$('aiConfigWorkspace').value=p.workspace;
    if(p.protocol){
      $('aiConfigProtocol').value=p.protocol;
      if(p.protocol!==aiState.presets[p.provider].protocol)$('aiConfigProtocol').dataset.manual='true';
    }
    syncAIConfigHints();
  }
  if(aiModelCatalogs.has(pid))setAIConfigModels(aiModelCatalogs.get(pid).map(m=>m.id));
  $('aiConnectionList').innerHTML='<button type="button" data-ai-edit="" class="'+(!pid?'active':'')+'">＋ 新连接</button>'+aiState.profiles.map(p=>'<button type="button" data-ai-edit="'+escapeHTML(p.id)+'" class="'+(p.id===pid?'active':'')+'">'+escapeHTML(p.name)+'</button>').join('');
}
async function testLocalAIConnection(button){
  const status=button.parentElement.querySelector('output');
  button.disabled=true;status.dataset.level='';status.textContent='正在测试本机 CLI…';
  try{
    const id=button.dataset.testLocal,result=await api.ai_test_profile({id});
    if(result.ok){
      aiModelCatalogs.delete(id);
      invalidateModelOptions(id);
    }
    status.dataset.level=result.ok?'ok':'error';
    status.textContent=(result.ok?result.model_count+' 个模型 · ':'')+result.message+' · '+result.latency_ms+' ms';
  }catch(error){
    status.dataset.level='error';status.textContent=error.message||String(error);
  }finally{button.disabled=false;}
}
async function testAIConnection(){
  if(!$('aiConnectionForm').reportValidity())return;
  const request=++aiConfigRevision;
  $('aiTestConnection').disabled=true;$('aiSettingsStatus').textContent='';
  aiConfigStatus('正在读取 /models…');setAIConfigModels([]);
  try{
    const r=await api.ai_test_profile(readAIConnection());
    if(request!==aiConfigRevision||!$('aiSettingsDialog').open)return;
    const detail=r.ok?r.model_count+' 个模型 · '+r.protocol_hint+' · ':'';
    aiConfigStatus(r.latency_ms+' ms · '+detail+r.message,r.ok?'ok':'error');
    if(r.ok)setAIConfigModels(r.sample_models);
  }catch(error){
    if(request===aiConfigRevision)aiConfigStatus('测试未完成，请检查本机服务与连接设置','error');
  }finally{if(request===aiConfigRevision)$('aiTestConnection').disabled=false;}
}
async function saveAIConnection(event){
  event.preventDefault();
  const value=readAIConnection(),fetchModels=event.submitter?.id==='aiSaveFetchModels',request=++aiConfigRevision;
  $('aiSaveConnection').disabled=true;$('aiSettingsStatus').textContent='';
  $('aiConnectionFields').disabled=true;$('aiConnectionList').inert=true;
  const workspace=currentAIWorkspace(),revision=aiWorkspaceRevision;
  try{
    const state=await api.ai_save_profile(value);
    if(!isAIWorkspaceCurrent(workspace,revision))return;
    const previous=aiState.profiles.find(p=>p.id===state.active);
    if(previous&&(value.key||value.extra_headers||previous.provider!==value.provider||previous.base_url!==value.base_url||
      previous.workspace!==value.workspace||previous.protocol&&previous.protocol!==value.protocol))
      aiRecentModels=aiRecentModels.filter(item=>item.pid!==state.active);
    const pid=state.active;aiState={...state,active:currentAI()};
    aiModelCatalogs.delete(pid);invalidateModelOptions(pid);
    if(request===aiConfigRevision){
      $('aiConfigKey').value=$('aiConfigExtraHeaders').value='';
      if(fetchModels){
        aiConfigId=pid;showAIConfigKey(false);setAIConfigModels([]);aiConfigStatus('已保存，正在读取模型…');
      }else $('aiSettingsDialog').close();
    }
    await selectAI(pid,value.model.trim());
    if(fetchModels&&request===aiConfigRevision&&isAIWorkspaceCurrent(workspace,revision)){
      editAIConnection(pid);
      if(aiModelCatalogs.has(pid))aiConfigStatus('已保存 · '+aiConfigModels.length+' 个模型','ok');
      else aiConfigStatus('已保存，模型读取失败。可测试连接或手填 ID。','error');
    }
  }catch(error){
    const message=error.message||String(error),key=value.key.trim();
    if(request===aiConfigRevision)$('aiSettingsStatus').textContent=key?message.replaceAll(key,'[Key]'):message;
  }finally{
    $('aiConnectionFields').disabled=false;$('aiConnectionList').inert=false;
    $('aiSaveConnection').disabled=false;$('aiTestConnection').disabled=false;
  }
}
function startReferenceRead(scope,card){
  card.pending=true;
  aiAttachmentPending.set(scope.key,(aiAttachmentPending.get(scope.key)||0)+1);
}
function finishReferenceRead(scope,card){
  if(!card.pending)return;
  card.pending=false;
  const pending=aiAttachmentPending.get(scope.key)-1;
  if(pending)aiAttachmentPending.set(scope.key,pending);else aiAttachmentPending.delete(scope.key);
}
function referenceCardText(card){
  const body={...card.prompt};
  if(card.currentArtist)body.current_artist=card.currentArtist;
  return JSON.stringify(body,null,2);
}
function editReferenceCard(card,scope){
  const dialog=$('aiReferenceDialog'),input=$('aiReferenceText'),error=$('aiReferenceError');
  input.value=referenceCardText(card);error.textContent='';
  $('aiReferenceSave').onclick=()=>{
    try{
      if(quicktagAIScope()!==scope.key||!chatReferenceDrafts.get(scope.key)?.includes(card))
        throw new Error('目标已切换，未修改引用');
      const data=JSON.parse(input.value);
      const valid=(owner,keys)=>owner&&Object.keys(owner).length===keys.length&&keys.every(k=>typeof owner[k]==='string');
      if(!data||!Array.isArray(data.characters)||typeof data.positive!=='string'||typeof data.negative!=='string'||
         Object.keys(data).some(k=>!['positive','negative','characters','current_artist'].includes(k))||
         !data.characters.every(c=>valid(c,['name','positive','negative']))||
         ('current_artist' in data&&(!card.currentArtist||typeof data.current_artist!=='string'||data.current_artist.length>4000)))
        throw new Error('请保留画面正负面和每个角色的名称、正负面文本');
      if(JSON.stringify(data).length>200000)throw new Error('引用资料超过 200000 字符');
      if(card.partial){
        const mask=card.selection;
        const split=splitArtistTags(data.positive);
        if(data.characters.length!==mask.characters.length||(!mask.artist&&split.artist)||(!mask.positive&&split.rest)||
          (!mask.negative&&data.negative)||data.characters.some((c,i)=>['positive','negative'].some(side=>!mask.characters[i][side]&&c[side])))
          throw new Error('部分引用请保留原角色槽位，仅编辑已选字段');
      }else card.selection=quicktagReferenceData(data).selection;
      card.prompt=quicktagFullData(data);card.currentArtist=data.current_artist||'';
      card.targets=[];card.excluded=[];card.adopt={positive:{},negative:{}};card.notice='已编辑本次引用';
      dialog.close();renderAIReferenceCards();
    }catch(e){error.textContent=e.message;}
  };
  dialog.showModal();input.focus();
}
function referenceStyleHits(card,side,settings){
  const source=card.currentArtist?(side==='positive'?card.currentArtist:''):card.prompt[side];
  if(!settings.enabled)return [];
  if(settings.filter_artist_references===false)return filterOutboundText(source,'scene_'+side,settings).protected;
  const rules=[settings['scene_'+side],settings['character_'+side],...Object.values(settings.character_rules||{}).map(r=>r[side])];
  return filterSendTags(source,rules.flatMap(splitSendFilterKeywords),settings.minor_protection!==false).protected;
}
function referenceTarget(owners,id){
  return {id,coreId:owners[id-1]?.core_id||null,mode:owners[id-1]?'action_only':'replace'};
}
function requestsReferenceReplacement(instructionText,owners,id){
  return instructionText.split(/[，,。；;！!\n]/).some(text=>{
    const clause=text.replace(/\s+/g,'');
    if(/不|别(?!的)|勿|禁止|保留|保持|只[换改](?:动作|姿势)/.test(clause))return false;
    // Naming the subject of an action (e.g. “角色 2 改成侧坐”) is not a request to replace them.
    const intent=clause.replace(/(?:人物|角色)\d*/g,'角色');
    if(!/换人(?!称)|换(?:掉)?(?:当前|原有|所有|全部|一个|个|新|别的)?角色(?=$|成|为|和|并|再)|角色(?:替换|更换|换掉)$|(?:换成|换为|改成|改为).*角色(?=$|和|并|再)/.test(intent))return false;
    const target=clause.match(/(?:角色|人物)(\d+)(?=替换|更换|换掉|换成|换为|改为|改成)|换(?:掉)?(?:角色|人物)(\d+)(?=$|成|为)/);
    if(target)return Number(target[1]||target[2])===id;
    return owners.length===1||/所有|全部/.test(clause);
  });
}
function requestsReferenceStyle(instructionText){
  return instructionText.split(/[，,。；;！\n]/).some(clause=>
    !/(?:不|别|勿|禁止|保持|保留)[^，。]{0,12}(?:换|改|采用|使用|套用|应用|画风|画师串)|(?:画风|画师串).*不变/.test(clause)&&
    /(?:换|改成|改用|改为|采用|使用|套用|应用|按参考)[^，。]{0,20}(?:画风|画师串(?!(?:里|中)?的?(?:角色|人物|动作|姿势|服装|服饰|构图|场景)))/.test(clause));
}
function adoptStyleHit(card,side,hit,changeStyle){
  const automatic=changeStyle&&side==='positive'&&/^artist\s*[:：]/i.test(hit.raw);
  return card.adopt[side][hit.index]??automatic;
}
function syncReferenceStyleChoice(){
  const boxes=$('aiReferenceCards').querySelectorAll('input[data-auto-artist]');
  if(boxes.length){
    const requested=requestsReferenceStyle($('chatInput').value);
    boxes.forEach(box=>{box.checked=requested;});
  }
}
function referenceSnapshot(card,context,draft,settings,instructionText){
  const full=card.purpose==='full',targets=[],target_modes=[],used=new Set(),adopt={positive:[],negative:[]};
  const prompt=clone(card.prompt),selection=clone(card.selection);
  for(const [i,mask] of selection.characters.entries()){
    const match=card.targets[i];
    if(full&&card.excluded?.[i])mask.positive=mask.negative=false;
    if(!full||!mask.positive&&!mask.negative){
      if(full)prompt.characters[i]={name:'',positive:'',negative:''};
      targets.push(null);target_modes.push(null);continue;
    }
    if(!match){targets.push(null);target_modes.push(null);continue;}
    if(used.has(match.id))throw new Error('请确认引用角色的唯一对应关系');
    if(match.id>context.character_limit||(context.story&&match.id>draft.characters.length))
      throw new Error('引用角色超过当前模型或分镜上限，未发送');
    if(referenceTarget(draft.characters,match.id).coreId!==match.coreId||
       (match.mode==='action_only'&&match.id>draft.characters.length))
      throw new Error('当前画稿的角色已变化，请重新确认引用角色映射');
    const actionOnly=match.mode==='action_only'&&!requestsReferenceReplacement(instructionText,draft.characters,match.id);
    targets.push(match.id);target_modes.push(actionOnly?'action_only':'replace');used.add(match.id);
  }
  if(!full){
    const changeStyle=settings.filter_artist_references===false&&requestsReferenceStyle(instructionText);
    for(const side of ['positive','negative'])for(const hit of referenceStyleHits(card,side,settings)){
      if(adoptStyleHit(card,side,hit,changeStyle))adopt[side].push(hit.index);
    }
  }
  return {...prompt,purpose:card.purpose,selection,targets,target_modes,adopt,
          ...(card.attachment?{image_id:card.attachment.id}:{}),
          ...(card.currentArtist?{current_artist:card.currentArtist}:{})};
}
function referenceSnapshots(cards,context,draft,settings,instructionText){
  const references=cards.map(card=>referenceSnapshot(card,context,draft,settings,instructionText));
  const targets=references.flatMap(ref=>ref.targets.filter(id=>id!==null));
  if(new Set(targets).size!==targets.length)throw new Error('多张引用资料卡对应同一角色，请重新确认映射');
  // Compact new targets on the submitted copies only, retaining their relative slot order.
  const count=draft.characters.length,added=targets.filter(id=>id>count).sort((a,b)=>a-b);
  for(const ref of references)ref.targets=ref.targets.map(id=>id>count?count+1+added.indexOf(id):id);
  return references;
}
function renderReferenceChoices(host,card){
  host.replaceChildren();
  if(card.purpose==='style'){
    const settings=effectiveSendFilter(),changeStyle=requestsReferenceStyle($('chatInput').value);
    for(const side of ['positive','negative'])for(const hit of referenceStyleHits(card,side,settings)){
      const line=document.createElement('label'),box=document.createElement('input');
      const automatic=settings.filter_artist_references===false&&side==='positive'&&/^artist\s*[:：]/i.test(hit.raw);
      box.type='checkbox';box.checked=adoptStyleHit(card,side,hit,automatic&&changeStyle);
      if(automatic&&!Object.hasOwn(card.adopt[side],hit.index))box.dataset.autoArtist='';
      box.onchange=()=>{delete box.dataset.autoArtist;card.adopt[side][hit.index]=box.checked;};
      line.append(box,(automatic?'采用画师（随换风指令）：':'采用画风保护项 · '+(side==='positive'?'正面':'负面')+'：')+hit.text);
      host.append(line);
    }
    return;
  }
  const draft=currentCoreReviewDraft(),owners=draft.characters;
  const limit=workflowActive?owners.length:draft.model.startsWith('nai-diffusion-5-')?22:6;
  const roles=card.selection.characters.flatMap((mask,i)=>mask.positive||mask.negative?[i]:[]);
  if(!roles.length)return;
  const excluded=card.excluded??=[],chosen=roles.filter(i=>!excluded[i]);
  const button=(text,click)=>{
    const node=document.createElement('button');
    node.type='button';node.className='quiet';node.textContent=text;node.onclick=click;
    return node;
  };
  const tools=document.createElement('div');tools.className='reference-mapping-tools';
  const confirm=button('按原编号确认对应',()=>{
    for(const i of chosen)card.targets[i]=referenceTarget(owners,i+1);
    renderReferenceChoices(host,card);
  });
  confirm.disabled=!chosen.length||chosen.at(-1)>=limit;
  const existing=()=>chosen.map(i=>card.targets[i]).filter(target=>target&&owners[target.id-1]);
  const setAll=mode=>{
    for(const target of existing())target.mode=mode;
    renderReferenceChoices(host,card);
  };
  const actions=button('全部只换动作',()=>setAll('action_only')),replace=button('全部替换角色',()=>setAll('replace'));
  const syncBatch=()=>{actions.disabled=replace.disabled=!existing().length;};
  syncBatch();
  tools.append(confirm,actions,replace);host.append(tools);
  for(const i of roles){
    const row=document.createElement('div'),label=document.createElement('label'),box=document.createElement('input');
    const name=document.createElement('span'),select=document.createElement('select'),modes=document.createElement('div');
    row.className='reference-mapping';modes.className='reference-modes';
    box.type='checkbox';box.checked=!excluded[i];
    box.onchange=()=>{excluded[i]=!box.checked;renderReferenceChoices(host,card);};
    const mask=card.selection.characters[i],part=mask.positive===mask.negative?'':mask.positive?'仅正面 · ':'仅负面 · ';
    name.textContent=(i+1)+' · '+part+card.prompt.characters[i].name;name.title=name.textContent;
    label.append(box,name);row.append(label,select,modes);host.append(row);
    select.setAttribute('aria-label','参考角色 '+(i+1)+' 的目标角色');
    select.disabled=!box.checked;
    select.add(new Option('按本轮要求自动对应',''));
    for(let id=1;id<=Math.min(limit,owners.length+roles.length);id++)
      select.add(new Option(id+' · '+(owners[id-1]?owners[id-1].name:'新增角色'),String(id)));
    if(card.targets[i])select.value=String(card.targets[i].id);
    const showModes=()=>{
      modes.replaceChildren();
      const target=card.targets[i];
      if(!box.checked||!target)return;
      if(!owners[target.id-1]){modes.textContent='新增该角色';return;}
      for(const [mode,text] of [['action_only','只换动作（保当前角色）'],['replace','替换当前角色']]){
        const choice=button(text,()=>{target.mode=mode;showModes();});
        choice.setAttribute('aria-pressed',String((target.mode??'replace')===mode));
        modes.append(choice);
      }
    };
    select.onchange=()=>{
      card.targets[i]=select.value?referenceTarget(owners,Number(select.value)):null;
      syncBatch();showModes();
    };
    showModes();
  }
}
async function removeReferenceCard(scope,card,onlyImage){
  if(!onlyImage){
    finishReferenceRead(scope,card);
    const rest=chatReferenceDrafts.get(scope.key).filter(c=>c!==card);
    if(rest.length)chatReferenceDrafts.set(scope.key,rest);else chatReferenceDrafts.delete(scope.key);
  }
  if(card.attachment){
    const id=card.attachment.id;
    card.attachment=null;
    updateAIAttachments(scope,items=>items.filter(a=>a.id!==id));
    await api.ai_remove_attachment(id,...scope.workspace);
  }else if(scope.key===quicktagAIScope())renderAIReferenceCards();
}
const IMAGE_INFO_INSTRUCTION='按图信息改写：以本轮图片资料为参考，整理完整的画面及各角色正负面提示词，保留有效权重和角色对应关系。遵守当前画稿的锁定与只读规则，不改生成参数。';
function imageInfoInstruction(){
  return isPureChat()?'按本轮图片信息填写画面及各角色正负面提示词。':IMAGE_INFO_INSTRUCTION;
}
function usesImageInformation(item){
  return !item.referenceId&&item.image_info&&item.mode!=='original';
}
function sendsImagePixels(item){
  return item.kind==='image'&&(!usesImageInformation(item)||item.mode==='info_image');
}
async function removeAIFile(item,scope){
  try{
    await api.ai_remove_attachment(item.id,...scope.workspace);
    updateAIAttachments(scope,items=>items.filter(a=>a.id!==item.id));
  }catch(error){toast(error.message,true);}
}
async function viewImageInfo(item,scope,filtered){
  const stamp=filtered&&chatEditorStamp();
  const text=filtered?await api.ai_preview_image_info(item.id,item.mode,...scope.workspace,effectiveSendFilter(),chatContext())
                     :JSON.stringify(item.image_info,null,2);
  if(scope.key!==quicktagAIScope()||!aiAttachments.includes(item))return;
  if(filtered&&stamp!==chatEditorStamp())throw Error('画稿或过滤规则已变化，请重新查看发送内容');
  $('aiImageInfoTitle').textContent=filtered?'过滤后发送内容':'原图信息 · 参数仅供参考';
  $('aiImageInfoText').textContent=text;
  const stage=$('aiImageRewrite'),input=$('chatInput');
  stage.hidden=!usesImageInformation(item)||!!input.value.trim();
  stage.onclick=()=>{
    $('aiImageInfoDialog').close();
    if(scope.key!==quicktagAIScope()||!aiAttachments.includes(item)||input.value.trim())return;
    input.value=imageInfoInstruction();input.dispatchEvent(new Event('input',{bubbles:true}));
    stashChatConversationDraft();input.focus();
  };
  $('aiImageInfoDialog').showModal();
}
function imageInfoCard(item,scope){
  const row=document.createElement('article'),info=item.image_info;
  row.className='ai-reference-card ai-image-card';
  row.innerHTML='<div class="ai-image-heading"><img alt=""><div><strong></strong><small></small></div>'+
    '<button class="text-btn" type="button" data-ai-remove aria-label="移除图片资料">×</button></div>';
  row.querySelector('img').src=item.preview;
  const remove=row.querySelector('[data-ai-remove]');
  remove.dataset.aiRemove=item.id;remove.disabled=chatActionsBusy();
  remove.onclick=()=>removeAIFile(item,scope);
  if(!info){
    row.querySelector('strong').textContent=item.name;
    row.querySelector('small').textContent=item.info_error;
    return row;
  }
  const {model,width,height}=info.parameters;
  const modelLabel=[...$('model').options].find(o=>o.value===model)?.textContent||model||'模型未记录';
  row.querySelector('strong').textContent=modelLabel;
  row.querySelector('strong').title=item.name+' · '+modelLabel;
  row.querySelector('small').textContent=width+'×'+height+' · '+info.characters.length+' 角色';
  for(const side of ['positive','negative']){
    const line=document.createElement('div');line.className='ai-image-summary';
    const values=[info,...info.characters].map(c=>c[side]).filter(Boolean);
    line.textContent=(side==='positive'?'正面：':'负面：')+(values.join(' · ')||'未记录');
    line.title=line.textContent;row.append(line);
  }
  const tools=document.createElement('div');tools.className='ai-image-tools';
  tools.innerHTML='<select aria-label="图片发送模式"><option value="info">仅图片信息</option>'+
    '<option value="info_image">信息＋净图</option><option value="original">普通附件</option></select>'+
    '<button class="quiet" type="button" data-image-params title="仅载入已有参数，不改提示词、锁定或张数">载入原图参数</button>'+
    '<button class="quiet" type="button" data-image-view>查看内容</button>'+
    '<button class="quiet" type="button" data-image-preview>查看过滤后发送内容</button>';
  const mode=tools.querySelector('select');
  mode.value=item.mode;
  mode.onchange=()=>updateAIAttachments(scope,items=>items.map(a=>a===item?{...a,mode:mode.value}:a));
  tools.querySelector('[data-image-view]').onclick=()=>viewImageInfo(item,scope,false);
  tools.querySelector('[data-image-preview]').onclick=()=>viewImageInfo(item,scope,true).catch(e=>toast(e.message,true));
  tools.querySelector('[data-image-params]').onclick=()=>loadImageParameters(item,scope).catch(e=>toast(e.message,true));
  for(const control of tools.children)control.disabled=chatActionsBusy();
  const note=document.createElement('div');note.className='reference-notice';
  if(sendsImagePixels(item)&&aiOptionsReady()&&aiOptions.image_input===false)
    note.textContent='当前模型不支持看图，请选「仅图片信息」';
  else if(item.mode==='original')note.textContent='发送原图，可能包含未过滤的元数据';
  else if(item.mode==='info_image')note.textContent='附去除元数据的 RGB 净图，参数仅供参考';
  else note.textContent='仅本轮 · 参数仅供参考，不发原图';
  row.append(tools,note);
  return row;
}
function renderAIReferenceCards(key=chatPendingRestore?null:aiAttachmentScope().key){
  const host=$('aiReferenceCards'),cards=chatReferenceDrafts.get(key)||[];
  const photos=key?aiAttachments.filter(a=>!a.referenceId&&(a.image_info||a.info_error)):[];
  const reveal=host.hidden&&!conciseModeEnabled;
  host.hidden=!cards.length&&!photos.length;host.replaceChildren();
  for(const item of photos)host.append(imageInfoCard(item,aiAttachmentScope(key)));
  for(const card of cards){
    const {scope}=card,row=document.createElement('article');
    row.className='ai-reference-card';
    row.innerHTML='<details><summary><strong>引用资料</strong><span></span><small></small></summary>'+
      '<div class="reference-tools"><select aria-label="引用用途"><option value="style">画风参考</option><option value="full">完整改图</option></select>'+
      '<button type="button" class="quiet" data-ref-copy>复制</button><button type="button" class="quiet" data-ref-edit>编辑全文</button></div>'+
      '<div class="reference-choices"></div><div class="reference-notice"></div><pre></pre></details>'+
      '<button type="button" class="text-btn" data-ref-remove aria-label="移除引用资料卡">×</button>';
    const details=row.querySelector('details'),summary=row.querySelector('summary'),tools=row.querySelector('.reference-tools');
    const choices=row.querySelector('.reference-choices'),purpose=tools.querySelector('select');
    summary.querySelector('span').textContent=card.title;summary.title=card.title;
    const image=card.pending?'例图仍在读取':card.attachment?'图＋词':card.imageNotice?'例图不可用':'仅词';
    summary.querySelector('small').textContent=(card.purpose==='style'?'画风':'改图')+' · '+image;
    if(card.attachment){
      const thumb=document.createElement('img');thumb.alt='例图';thumb.src=card.attachment.preview;
      summary.prepend(thumb);
      const drop=document.createElement('button');drop.type='button';drop.className='quiet';drop.textContent='移除例图';
      drop.onclick=()=>removeReferenceCard(scope,card,true).catch(e=>toast(e.message,true));tools.append(drop);
    }
    purpose.value=card.purpose;
    purpose.onchange=()=>{card.purpose=purpose.value;card.open=true;renderAIReferenceCards();};
    row.querySelector('[data-ref-copy]').onclick=()=>copyText(referenceCardText(card));
    row.querySelector('[data-ref-edit]').onclick=()=>editReferenceCard(card,scope);
    row.querySelector('[data-ref-remove]').onclick=()=>removeReferenceCard(scope,card,false).catch(e=>toast(e.message,true));
    row.querySelector('.reference-notice').textContent=[card.notice,card.imageNotice,
      card.attachment&&aiOptionsReady()&&aiOptions.image_input===false&&'当前模型不支持图片，请切换模型或移除例图'].filter(Boolean).join('；');
    row.querySelector('pre').textContent=referenceCardText(card);
    details.open=card.open;
    if(details.open)renderReferenceChoices(choices,card);
    details.ontoggle=()=>{
      if(!details.isConnected)return;
      card.open=details.open;
      if(card.open)renderReferenceChoices(choices,card);
    };
    host.append(row);
  }
  if(reveal&&!host.hidden)host.parentElement.scrollTop=host.parentElement.scrollHeight;
}
function renderAIAttachments(key){
  const files=aiAttachments.filter(item=>!item.referenceId&&!item.image_info&&!item.info_error);
  const list=$('aiAttachments');list.replaceChildren();list.hidden=!files.length;
  const compact=$('conciseAttachments');compact.replaceChildren();compact.hidden=!files.length;
  for(const item of files){
    const chip=document.createElement('div');chip.className='ai-attachment';
    if(item.kind==='image'){const img=document.createElement('img');img.src=item.preview;img.alt='';chip.append(img);}
    const name=document.createElement('span');name.textContent=item.name;name.title=item.name;chip.append(name);
    const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','移除 '+item.name);
    const scope=aiAttachmentScope(key);
    remove.dataset.aiRemove=item.id;remove.disabled=chatActionsBusy();remove.onclick=()=>removeAIFile(item,scope);
    chip.append(remove);list.append(chip);
    const copy=chip.cloneNode(true);copy.querySelector('button').onclick=remove.onclick;compact.append(copy);
  }
  if(aiOptionsReady()&&aiOptions.image_input===false&&files.some(item=>item.kind==='image')){
    const notice=document.createElement('small');notice.textContent='当前模型不支持图片，请换看图模型或移除图片；附件已保留';list.append(notice);compact.append(notice.cloneNode(true));
  }
  renderAIReferenceCards(key);
  syncV2AIComposer();
}
function aiAttachmentScope(key=chatDraftKey(currentAIWorkspace(),currentAI(),chatConversations.active)){
  // Mode separates local drafts; the bridge owns files by workspace, connection and conversation.
  const workspace=JSON.parse(key).slice(0,3);
  return {workspace,revision:aiWorkspaceRevision,key};
}
function updateAIAttachments(scope,update){
  const visible=!chatPendingRestore&&aiAttachmentScope().key===scope.key;
  const items=update(visible?aiAttachments:chatAttachmentDrafts.get(scope.key)||[]);
  chatAttachmentDrafts.set(scope.key,[...items]);
  if(visible){aiAttachments=items;renderAIAttachments();}
}
let aiDropModeRevision=0;
function aiDropBinding(scope){
  const revision=gallerySelectionRevision,imageId=selected?.id,editor=editorAIWorkspace();
  const chat=chatRefreshEpoch,tab=chatLeftTab,modeRevision=aiDropModeRevision;
  const concise=conciseModeEnabled,model=currentAIModel(),mode=$('chatReasoningMode').value;
  return ()=>scope.key===quicktagAIScope()&&isAIWorkspaceCurrent(scope.workspace[0],scope.revision)&&
    revision===gallerySelectionRevision&&imageId===selected?.id&&editor===editorAIWorkspace()&&
    chat===chatRefreshEpoch&&tab===chatLeftTab&&modeRevision===aiDropModeRevision&&
    concise===conciseModeEnabled&&model===currentAIModel()&&mode===$('chatReasoningMode').value;
}
async function addDroppedReferences(ids,artist){
  const scope=aiAttachmentScope(),current=aiDropBinding(scope),prepared=[],reading={},pure=isPureChat();
  const checkLimit=count=>{
    if(count+(chatReferenceDrafts.get(scope.key)?.length||0)>8)throw new Error('每次最多引用 8 张资料卡，请减少选择或移除已有资料卡');
  };
  if(ids.length>8)throw new Error('每次最多拖入 8 张图片，请分批引用');
  startReferenceRead(scope,reading);
  let count=0,committed=false;
  try{
    for(const id of ids){
      const ref=artist?artistAIReference(id):await api.ai_gallery_reference(id,false);
      if(!current())return;
      if(ref.prompt)checkLimit(++count);
      const includeImg=typeof artistIncludeExampleForAI==='function'?artistIncludeExampleForAI():true;
      let src=ref.prompt&&!includeImg?null:ref.ai_image;
      if(artist&&src){
        try{src=await src();}
        catch(error){ref.image_notice=error.message||String(error);src=null;}
        if(!current())return;
      }
      const name=artist?'画风例图.webp':ref.prompt?'图库例图.jpg':ref.title+'.jpg';
      const attachment=src?await api.ai_import_attachment_bytes(name,src.split(',',2)[1],...scope.workspace):null;
      prepared.push({title:ref.title,prompt:ref.prompt,currentArtist:ref.currentArtist,image_notice:ref.image_notice,attachment});
      if(!current())return;
    }
    // All reads are complete. Stage the entire selection synchronously, in drag order.
    checkLimit(count);
    await Promise.all(prepared.map(({title,prompt,currentArtist,image_notice,attachment})=>{
      if(prompt)return referFullPromptToAI(title,{...prompt,attachment,image_notice},null,null,currentArtist,false);
      updateAIAttachments(scope,items=>[...items,attachment]);
    }));
    committed=true;
    if(!current())return;
    const photos=ids.length-count,label='「'+prepared[0].title+'」';
    const message=count?'已引用'+(ids.length===1?label:count+' 张图片的')+'提示词到 AI'+
      (photos?'，另附 '+photos+' 张无词参考图':'')+(pure?'，请直接输入要求':'，可点「只换画风 / 只留角色重画」或输入要求'):
      (photos===1?label:photos+' 张图片')+'暂无保存提示词，已作为参考图片附给 AI';
    const warnings=new Set(prepared.map(item=>item.image_notice).filter(Boolean));
    if(prepared.some(item=>item.attachment)&&aiOptionsReady()&&aiOptions.image_input===false)
      warnings.add('当前模型不支持图片，请换模型或移除图片');
    toast([message,...warnings].join('；'),warnings.size>0);
  }finally{
    finishReferenceRead(scope,reading);
    if(!committed)await Promise.all(prepared.filter(item=>item.attachment).map(item=>api.ai_remove_attachment(item.attachment.id,...scope.workspace)));
  }
}
function bindAIReferenceDrop(){
  const panel=$('chatPanel'),viewer=document.querySelector('section.viewer');
  const kind=e=>[GALLERY_DRAG_MIME,ARTIST_DRAG_MIME,'Files'].find(type=>e.dataTransfer.types.includes(type));
  const clear=()=>panel.classList.remove('file-drag');
  let paused=null;
  for(const id of ['conciseModeToggle','chatReasoningMode'])$(id).addEventListener('change',()=>++aiDropModeRevision);
  for(const type of ['dragenter','dragover'])panel.addEventListener(type,e=>{
    const source=kind(e);
    if(!source)return;
    panel.classList.add('file-drag');$('imageStage').classList.remove('dragover');
    if(source==='Files'&&e.target.closest('#reversePromptDrop'))return;
    e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='copy';
  },true);
  panel.addEventListener('dragleave',e=>{
    if(panel.contains(e.relatedTarget))return;
    const rect=panel.getBoundingClientRect();
    if(!e.relatedTarget&&e.clientX>=rect.left&&e.clientX<rect.right&&e.clientY>=rect.top&&e.clientY<rect.bottom)return;
    clear();
    if(galleryDrag){paused=galleryDrag;clearGalleryDrag();}
  });
  // Leaving the assistant clears its marks, but the same gesture may return to a folder or thumbnail.
  for(const type of ['dragenter','dragover'])viewer.addEventListener(type,e=>{
    if(!paused||kind(e)!==GALLERY_DRAG_MIME)return;
    const drag=paused;paused=null;
    if(JSON.stringify(drag.view)===JSON.stringify(galleryView())&&drag.moveIds.every(id=>galleryCards.has(id)))showGalleryDrag(drag);
  },true);
  for(const type of ['dragstart','dragend'])document.addEventListener(type,()=>{paused=null;clear();},true);
  panel.addEventListener('drop',async e=>{
    clear();
    const source=kind(e);
    if(!source||source==='Files'&&e.target.closest('#reversePromptDrop'))return;
    e.preventDefault();e.stopPropagation();$('imageStage').classList.remove('dragover');
    const drag=galleryDrag||paused,artist=artistGalleryDrag;
    paused=null;
    if(drag){clearGalleryDrag();galleryIgnoreClickUntil=performance.now()+300;}
    if(artist)clearArtistGalleryDrag();
    const key=quicktagAIScope();
    if(!key||chatActionsBusy()||aiAttachmentPending.has(key)||[...aiRequests.values()].some(task=>
      task.running&&chatDraftKey(task.workspaceId,task.pid,task.cid,task.operation)===key)){
      toast('AI 助手正忙，请稍后再拖入',true);return;
    }
    try{
      if(source==='Files')return await addAIFiles([...e.dataTransfer.files]);
      const data=e.dataTransfer.getData(source);
      if(source===ARTIST_DRAG_MIME){
        if(artist&&artist.id!==data)throw new Error('画师串已变化，请重新拖入');
        await addDroppedReferences([data],true);
      }else{
        const ids=drag?drag.moveIds:[selected?.id];
        if((!drag&&(!selected||selected.missing))||data!==galleryDragData(ids))throw new Error('图片已变化，请重新拖入');
        await addDroppedReferences(ids,false);
      }
    }catch(error){
      if(source==='Files')chatStatus(error.message||String(error),true);
      else toast(error.message||String(error),true);
    }
  },true);
}
async function importAIFiles(files,scope){
  const current=aiDropBinding(scope);
  for(const file of files){
    if(file.size>20*1024*1024)throw new Error(file.name+' 超过 20 MB');
    const encoded=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});
    if(!current())return;
    const attachment=await api.ai_import_attachment_bytes(file.name,encoded,...scope.workspace);
    if(!current()){await api.ai_remove_attachment(attachment.id,...scope.workspace);return;}
    updateAIAttachments(scope,items=>[...items,attachment]);
  }
}
async function addAIFiles(files){
  if(chatActionsBusy())return;
  const scope=aiAttachmentScope();
  chatBusy=true;renderChatState(chatState);
  try {
    await importAIFiles(files,scope);
  } finally {if(isAIWorkspaceCurrent(scope.workspace[0],scope.revision)){chatBusy=false;renderChatState(chatState);}}
}
function appendHistoryAttachments(article,item){
  if(!item.attachments?.length)return;
  const list=document.createElement('div');list.className='chat-file-list';
  for(const a of item.attachments){
    if(a.kind==='reference'){
      const details=document.createElement('details'),summary=document.createElement('summary'),pre=document.createElement('pre');
      summary.textContent=a.name+' · '+(a.reference.purpose==='style'?'画风参考':'完整改图');
      pre.textContent=JSON.stringify(a.reference,null,2);details.append(summary,pre);list.append(details);continue;
    }
    const chip=document.createElement('span');chip.className='chat-file';
    if(a.kind==='image'){const img=document.createElement('img');img.src=a.preview;img.alt='';chip.append(img);}
    chip.append(document.createTextNode(a.name));list.append(chip);
  }
  article.append(list);
}
function normalizeAIFilterKeyword(value){return value.trim().replace(/\s+/g,' ').toLocaleLowerCase('en-US');}
function splitAIFilterTags(text){
  const parts=[];let start=0,index=0;
  while(index<text.length){
    const char=text[index];
    if(char!==','&&char!=='，'&&char!=='\n'&&char!=='\r'){index++;continue;}
    let end=index+1;
    if(char==='\r'&&text[end]==='\n')end++;
    while(end<text.length&&/[ \t]/.test(text[end]))end++;
    parts.push({value:text.slice(start,index),separator:text.slice(index,end)});start=end;index=end;
  }
  parts.push({value:text.slice(start),separator:''});return parts;
}
function rebuildAIFilterText(parts,removeIndexes,text){
  const removed=[],kept=[];
  for(let index=0;index<parts.length;index++){
    const value=parts[index].value.trim();
    if(value&&removeIndexes.has(index))removed.push(value);
    else if(value)kept.push(index);
  }
  if(!removed.length)return {text,removed};
  if(!kept.length)return {text:'',removed};
  let output=parts[kept[0]].value.trim();
  for(let position=1;position<kept.length;position++){
    const previous=kept[position-1],current=kept[position];
    const between=parts.slice(previous,current).map(part=>part.separator).join('');
    const separator=/[\r\n]/.test(between)?'\n':between.includes('，')?'， ' : ', ';
    output+=separator+parts[current].value.trim();
  }
  return {text:output,removed};
}
function filterAIPasteText(text,keywords){
  const matches=new Set(keywords.map(normalizeAIFilterKeyword).filter(Boolean)),parts=splitAIFilterTags(text),removeIndexes=new Set();
  for(let index=0;index<parts.length;index++)if(matches.has(normalizeAIFilterKeyword(parts[index].value)))removeIndexes.add(index);
  return rebuildAIFilterText(parts,removeIndexes,text);
}
function aiFilterAllowedFor(field,settings=aiFilterSettings){
  if(!settings.scopes[field])return [];
  if(field==='positive'||field==='character_positive')return settings.rules.positiveAdult?['adult_identity']:[];
  if(field==='negative'||field==='character_negative'){
    return [...(settings.rules.negativeAge?['age_exclusion']:[]),...(settings.rules.negativeExposure?['exposure_restriction']:[])];
  }
  return [];
}
function aiFilterKeywordsFor(field,settings=aiFilterSettings){
  if(!settings.scopes[field])return [];
  if(field==='positive'||field==='character_positive')return settings.rules.positiveAdult?settings.keywords.positiveAdult:[];
  if(field==='negative'||field==='character_negative'){
    return [...(settings.rules.negativeAge?settings.keywords.negativeAge:[]),
      ...(settings.rules.negativeExposure?settings.keywords.negativeExposure:[])];
  }
  return [];
}
function localAIPasteHeader(line){
  const text=line.trim();if(!text)return null;
  const split=text.match(/^(.{1,48}?)[：:]\s*(.*)$/),content=split?split[2]:'';
  let label=(split?split[1]:text).trim().replace(/^(?:[-*+]\s+|#{1,6}\s*)/,'').trim();
  if(label.startsWith('**')&&label.endsWith('**'))label=label.slice(2,-2).trim();
  let match=label.match(/^(?:人物|角色)\s*(\d+)?\s*(正面|负面)(?:提示词|标签)?$/);
  if(match)return {field:'character_'+(match[2]==='负面'?'negative':'positive'),character:Number(match[1]||1),content};
  match=label.match(/^(?:character|person)\s*(\d+)?\s*(positive|negative)(?:\s+(?:prompt|tags?))?$/i);
  if(match)return {field:'character_'+(match[2].toLowerCase()==='negative'?'negative':'positive'),character:Number(match[1]||1),content};
  match=label.match(/^(?:画面|场景|全局)\s*(正面|负面)(?:提示词|标签)?$/);
  if(match)return {field:match[1]==='负面'?'negative':'positive',character:0,content};
  match=label.match(/^(正面|负面)(?:提示词|标签)$/);
  if(match)return {field:match[1]==='负面'?'negative':'positive',character:0,content};
  match=label.match(/^(?:(?:scene|image|global)\s+)?(positive|negative)(?:\s+(?:prompt|tags?))?$/i);
  if(match)return {field:match[1].toLowerCase()==='negative'?'negative':'positive',character:0,content};
  return null;
}
function localAIPasteResult(text){
  const units=[],groups=[];let target={field:'review',character:0},lines=[];
  const flushGroup=()=>{
    const value=lines.join('\n').trim();lines=[];if(!value)return;
    units.push(value);groups.push({start:units.length,end:units.length,field:target.field,character:target.character});
  };
  for(const line of text.replace(/\r\n?/g,'\n').split('\n')){
    const heading=localAIPasteHeader(line);
    if(heading){flushGroup();target={field:heading.field,character:heading.character};if(heading.content.trim())lines.push(heading.content);}
    else if(line.trim())lines.push(line);
  }
  flushGroup();if(!groups.length)throw new Error('没有可识别的提示词');
  return {units,groups};
}
function originalAIPasteGroupText(group,result=aiPasteResult){return result.units.slice(group.start-1,group.end).join('');}
function outputAIPasteGroupText(group,result=aiPasteResult){return Object.hasOwn(group,'filteredText')?group.filteredText:originalAIPasteGroupText(group,result);}
function filterAIPasteResult(result,settings,mode,undone=false){
  const removed=[];
  for(const group of result.groups){delete group.filteredText;delete group.removedTags;}
  if((!settings.enabled&&mode!=='rule')||undone)return removed;
  for(const group of result.groups){
    const keywords=aiFilterKeywordsFor(group.field,settings);if(!keywords.length)continue;
    const filtered=filterAIPasteText(originalAIPasteGroupText(group,result),keywords);
    if(!filtered.removed.length)continue;
    group.filteredText=filtered.text;group.removedTags=filtered.removed;
    removed.push(...filtered.removed.map(tag=>({field:group.field,character:group.character,tag})));
  }
  return removed;
}
function saveAIPasteView(){
  const request=aiRequests.get(aiPasteViewId);if(!request?.paste)return;
  Object.assign(request.paste,{result:aiPasteResult,removed:aiFilterRemoved,mode:aiFilterMode,undone:aiFilterUndone});
}
function refreshAIPasteFilter(){
  aiFilterRemoved=aiPasteResult?filterAIPasteResult(aiPasteResult,aiFilterSettings,aiFilterMode,aiFilterUndone):[];
  saveAIPasteView();
}
function collectAIFilterCandidates(result,settings){
  const items=[],mapping=new Map();
  for(const [groupIndex,group] of result.groups.entries()){
    const allowed=aiFilterAllowedFor(group.field,settings);
    if(!allowed.length)continue;
    const parts=splitAIFilterTags(originalAIPasteGroupText(group,result));
    for(const [partIndex,part] of parts.entries()){
      const tag=part.value.trim();
      if(!tag||/::|[{}\[\]()]/.test(tag))continue;
      const id=items.length+1;items.push({id,field:group.field,text:tag,allowed:[...allowed]});mapping.set(id,{groupIndex,partIndex,tag});
    }
  }
  return {items,mapping};
}
function applyAIFilterChoices(remove,mapping,result){
  const removed=[];
  for(const group of result.groups){delete group.filteredText;delete group.removedTags;}
  const groups=new Map();
  for(const id of remove){const item=mapping.get(id);if(!groups.has(item.groupIndex))groups.set(item.groupIndex,new Set());groups.get(item.groupIndex).add(item.partIndex);}
  for(const [groupIndex,indexes] of groups){
    const group=result.groups[groupIndex],parts=splitAIFilterTags(originalAIPasteGroupText(group,result));
    const filtered=rebuildAIFilterText(parts,indexes,originalAIPasteGroupText(group,result));
    group.filteredText=filtered.text;group.removedTags=filtered.removed;
    removed.push(...filtered.removed.map(tag=>({field:group.field,character:group.character,tag})));
  }
  return removed;
}
async function runAITextFilter(selection,request){
  const paste=request.paste,{items,mapping}=collectAIFilterCandidates(paste.result,paste.settings);
  if(!items.length)throw new Error('当前作用范围没有可供 AI 判断的独立标签');
  request.dispatched=true;
  const result=await api.ai_filter(selection.pid,items,selection.model,selection.reasoning,request.id,request.profileId,request.workspaceId);
  paste.removed=applyAIFilterChoices(result.remove,mapping,paste.result);paste.mode='ai';
}
function renderAIFilterKeywords(){
  const targets={positiveAdult:'aiFilterPositiveKeywords',negativeAge:'aiFilterAgeKeywords',negativeExposure:'aiFilterExposureKeywords'};
  for(const [rule,id] of Object.entries(targets)){
    const list=$(id);list.replaceChildren();
    for(const [index,keyword] of aiFilterSettings.keywords[rule].entries()){
      const chip=document.createElement('span'),text=document.createElement('span'),remove=document.createElement('button');
      chip.className='ai-filter-keyword';text.textContent=keyword;remove.type='button';remove.textContent='×';
      remove.title='删除 '+keyword;remove.setAttribute('aria-label','删除 '+keyword);remove.dataset.aiFilterRemove=rule;remove.dataset.index=index;
      chip.append(text,remove);list.append(chip);
    }
  }
}
function renderAIFilterControls(){
  const busy=false,enabled=aiFilterSettings.enabled;
  $('aiFilterEnabled').checked=enabled;$('aiFilterEnabled').disabled=busy;
  for(const [id,key] of [['aiFilterPositive','positive'],['aiFilterNegative','negative'],['aiFilterCharacterPositive','character_positive'],['aiFilterCharacterNegative','character_negative']]){
    $(id).checked=aiFilterSettings.scopes[key];$(id).disabled=busy;
  }
  for(const [id,key] of [['aiFilterPositiveAdult','positiveAdult'],['aiFilterNegativeAge','negativeAge'],['aiFilterNegativeExposure','negativeExposure']]){
    $(id).checked=aiFilterSettings.rules[key];$(id).disabled=busy;
  }
  renderAIFilterKeywords();
  document.querySelectorAll('[data-ai-filter-add],[data-ai-filter-remove],.ai-filter-keyword-input').forEach(control=>control.disabled=busy);
  for(const id of ['aiFilterRuleRun','aiFilterAIRun'])$(id).disabled=busy;
  $('aiFilterUndo').disabled=busy||!aiFilterRemoved.length||aiFilterUndone;
  $('aiFilterRemoved').textContent=aiFilterUndone?'已撤销本次筛除':aiFilterRemoved.length?'本次移除：'+aiFilterRemoved.map(item=>item.tag).join('、'):aiFilterMode==='ai'?'AI 未建议移除标签':enabled?'本次未移除标签':'自动筛除未启用';
}
function changedAIFilterSettings(){
  aiFilterSettings.enabled=$('aiFilterEnabled').checked;
  for(const [id,key] of [['aiFilterPositive','positive'],['aiFilterNegative','negative'],['aiFilterCharacterPositive','character_positive'],['aiFilterCharacterNegative','character_negative']])aiFilterSettings.scopes[key]=$(id).checked;
  for(const [id,key] of [['aiFilterPositiveAdult','positiveAdult'],['aiFilterNegativeAge','negativeAge'],['aiFilterNegativeExposure','negativeExposure']])aiFilterSettings.rules[key]=$(id).checked;
  aiFilterMode=aiFilterSettings.enabled?'rule':null;aiFilterUndone=false;refreshAIPasteFilter();renderAIPaste();
  if(aiPasteResult)$('aiPasteStatus').textContent=aiFilterRemoved.length?`已筛除 ${aiFilterRemoved.length} 个标签，请查看前后差异`:aiFilterSettings.enabled?'未发现匹配的独立标签':'';
}
function addAIFilterKeyword(rule,input){
  const value=input.value.trim(),normalized=normalizeAIFilterKeyword(value);
  if(!normalized)return;
  if(!aiFilterSettings.keywords[rule].some(keyword=>normalizeAIFilterKeyword(keyword)===normalized))aiFilterSettings.keywords[rule].push(value);
  input.value='';aiFilterMode='rule';aiFilterUndone=false;refreshAIPasteFilter();renderAIPaste();input.focus();
}
function bindAIFilter(){
  for(const id of ['aiFilterEnabled','aiFilterPositive','aiFilterNegative','aiFilterCharacterPositive','aiFilterCharacterNegative','aiFilterPositiveAdult','aiFilterNegativeAge','aiFilterNegativeExposure'])$(id).onchange=changedAIFilterSettings;
  document.querySelectorAll('[data-ai-filter-add]').forEach(button=>button.onclick=()=>addAIFilterKeyword(button.dataset.aiFilterAdd,$(button.dataset.input)));
  document.querySelectorAll('.ai-filter-keyword-input').forEach(input=>input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();addAIFilterKeyword(input.dataset.rule,input);}}));
  $('aiFilterKeywordLists').onclick=event=>{
    const button=event.target.closest('[data-ai-filter-remove]');if(!button)return;
    aiFilterSettings.keywords[button.dataset.aiFilterRemove].splice(Number(button.dataset.index),1);
    aiFilterMode='rule';aiFilterUndone=false;refreshAIPasteFilter();renderAIPaste();
  };
  $('aiFilterRuleRun').onclick=runLocalAIPaste;
  $('aiFilterAIRun').onclick=()=>runAIPaste('ai');
  $('aiFilterUndo').onclick=()=>{aiFilterMode=null;aiFilterUndone=true;refreshAIPasteFilter();renderAIPaste();$('aiPasteStatus').textContent='已撤销本次筛除';};
  renderAIFilterControls();
}
function aiPasteTargets(){
  const current=aiPasteTarget?aiPasteTarget.draft:currentCoreReviewDraft(),names=current.characters.map(c=>c.name),limit=current.model.startsWith('nai-diffusion-5-')?22:6;
  const count=Math.min(limit,Math.max(names.length,1,...(aiPasteResult?aiPasteResult.groups.map(g=>g.character):[])));
  const options=[['positive:0','画面正面'],['negative:0','画面负面']];
  for(let i=1;i<=count;i++)for(const side of ['positive','negative'])options.push(['character_'+side+':'+i,(names[i-1]||'新人物 '+i)+' · '+(side==='positive'?'正面':'负面')]);
  options.push(['skip:0',AI_FIELD_NAMES.skip],['review:0',AI_FIELD_NAMES.review]);return options;
}
function renderAIPaste(){
  const list=$('aiPastePreview');list.replaceChildren();renderAIFilterControls();
  if(!aiPasteResult){$('aiPasteApply').hidden=true;return;}
  const options=aiPasteTargets();
  for(const [i,group] of aiPasteResult.groups.entries()){
    const card=document.createElement('section'),select=document.createElement('select');
    card.className='ai-route-card';select.setAttribute('aria-label','片段 '+(i+1)+' 填入位置');
    for(const [value,label] of options)select.add(new Option(label,value));
    select.value=group.field+':'+group.character;
    select.onchange=()=>{const [field,char]=select.value.split(':');group.field=field;group.character=Number(char);aiFilterMode=aiFilterSettings.enabled?'rule':null;aiFilterUndone=false;refreshAIPasteFilter();renderAIPaste();};
    card.append(select);
    const original=originalAIPasteGroupText(group);
    if(Object.hasOwn(group,'filteredText')){
      for(const [label,value,className] of [['筛除前',original,'before'],['筛除后',group.filteredText||'（空）','after']]){
        const block=document.createElement('div'),title=document.createElement('span'),pre=document.createElement('pre');
        block.className='ai-filter-diff '+className;title.textContent=label;pre.textContent=value;block.append(title,pre);card.append(block);
      }
    }else{const pre=document.createElement('pre');pre.textContent=original;card.append(pre);}
    list.append(card);
  }
  $('aiPasteApply').hidden=false;
}
function planAIPaste(result,current,scene=null,enabled=advancedPromptsActive()){ 
  const fields=new Map(),limit=current.model.startsWith('nai-diffusion-5-')?22:6;
  for(const group of result.groups){
    if(group.field==='review')throw new Error('还有待选择的片段，请指定填入位置');
    if(group.field==='skip')continue;
    if(!Object.hasOwn(AI_FIELD_NAMES,group.field)||group.character<0||group.character>limit)throw new Error('分框目标无效');
    const side=group.field.endsWith('negative')?'negative':'positive',slot=group.field.startsWith('character_')?group.character:0,key=slot+':'+side;
    if(!fields.has(key))fields.set(key,[]);
    fields.get(key).push(outputAIPasteGroupText(group,result));
  }
  if(!fields.size)throw new Error('没有可填入的提示词');
  const next=clone(current),nextScene=scene?clone(scene):null;ensurePromptCores(next);
  const maxSlot=Math.max(...[...fields.keys()].map(k=>Number(k.split(':')[0])));
  if(scene&&maxSlot>scene.basis.characters.length)throw new Error('分镜中请先添加对应人物，再填入');
  while(next.characters.length<maxSlot)next.characters.push(newPromptCharacter('角色 '+(next.characters.length+1)));
  for(const [key,parts] of fields){
    const [slotText,side]=key.split(':'),slot=Number(slotText),value=parts.join('\n').trim();
    const owner=slot?next.characters[slot-1]:next;
    if(scene){
      const basis=slot?nextScene.basis.characters[slot-1]:nextScene.basis;
      const target=slot?nextScene.actions[slot-1]:nextScene;
      setOrdinaryPromptText(target,basis,side,promptWithoutBasis(value,basis[side]),enabled);
      target[side]=variableWithoutCore(promptWithoutBasis(target[side],basis[side]),ownerProtectedText(basis,side,enabled));
      owner.core=clone(basis.core);owner[side]=joinPrompts(basis[side],target[side]);
    }else{
      setOrdinaryPromptText(owner,owner,side,value,enabled);
      owner[side]=variableWithoutCore(owner[side],ownerProtectedText(owner,side,enabled));
    }
  }
  return scene?{scene:nextScene,draft:next}:{draft:next};
}
function showAIPasteRequest(request){
  const paste=request.paste;
  aiPasteRequest=request;aiPasteViewId=request.id;aiPasteResult=paste.result;aiPasteTarget=request.target;
  aiFilterRemoved=paste.removed;aiFilterMode=paste.mode;aiFilterUndone=paste.undone;
  renderAIPaste();$('aiPasteStatus').textContent=request.message||'';
}
function openAIPasteRequest(request){
  ++aiPasteRevision;$('aiPasteInput').value=request.paste.text;
  $('aiPasteModel').textContent=request.model;showAIPasteRequest(request);
  $('aiPasteDialog').showModal();
}
async function applyAIPaste(){
  const request=aiPasteRequest,result=clone(aiPasteResult),target=aiPasteTarget,view=aiPasteViewId,revision=aiPasteRevision;
  const applied=await applyAIPasteTarget(result,target,request);
  const message=applied?(target.kind==='image'?'已保存到 AI 编辑版':'已填入对应任务'):'原任务已编辑，结果已保留';
  if(request)await recordAIApply(request,applied,message);
  if(view===aiPasteViewId&&revision===aiPasteRevision){$('aiPasteStatus').textContent=message;if(applied)$('aiPasteDialog').close();}
}
async function runLocalAIPaste(){
  const revision=++aiPasteRevision;
  let text=$('aiPasteInput').value;
  if(!text.trim()){
    try{
      text=await api.read_clipboard();
      if(revision!==aiPasteRevision)return;
      $('aiPasteInput').value=text;
    }catch(error){if(revision===aiPasteRevision)$('aiPasteStatus').textContent=error.message||String(error);return;}
  }
  if(!text.trim()){$('aiPasteStatus').textContent='剪贴板里没有可识别的文本';$('aiPasteInput').focus();return;}
  const target=captureChatTarget(),settings=clone(aiFilterSettings);
  aiPasteViewId='';aiPasteRequest=null;aiPasteTarget=target;aiPasteResult=null;renderAIPaste();
  $('aiPasteStatus').textContent='正在本地分框…';
  await new Promise(resolve=>setTimeout(resolve,80));
  if(revision!==aiPasteRevision)return;
  try{
    const result=localAIPasteResult(text),removed=filterAIPasteResult(result,settings,'rule');
    await flush();
    if(revision!==aiPasteRevision)return;
    aiPasteTarget=target;aiPasteResult=result;aiFilterMode='rule';aiFilterUndone=false;aiFilterRemoved=removed;renderAIPaste();
    $('aiPasteStatus').textContent=result.groups.some(group=>group.field==='review')?'本地识别完成；未识别片段请手动选择分区':removed.length?'本地已筛除 '+removed.length+' 个标签，请确认前后差异':'本地识别完成，未发现匹配标签；确认后填入';
  }catch(error){if(revision===aiPasteRevision)$('aiPasteStatus').textContent=error.message||String(error);}
}
async function runAIPaste(mode='normal'){
  let selection;
  try{selection=clone(aiRequestSelection());}catch(error){$('aiPasteStatus').textContent=error.message;return;}
  const text=$('aiPasteInput').value;
  if(!text.trim()){$('aiPasteInput').focus();return;}
  const ctx=chatContext(),revision=++aiPasteRevision;
  let request=beginAIRequest(selection,'paste',{workspaceId:selection.workspace_id,cid:chatConversations.active,target:captureChatTarget(),profileId:selection.pid==='chatgpt'?chatState.active:null,
    paste:{text,settings:clone(aiFilterSettings),mode:mode==='rule'?'rule':null,undone:false,removed:[],result:null}});
  aiPasteViewId=request.id;aiPasteRequest=request;aiPasteResult=null;aiFilterRemoved=[];renderAIPaste();
  $('aiPasteStatus').textContent='正在分配原文…';
  let failure=null;
  try{
    await flush();
    request.dispatched=true;
    request.paste.result=await api.ai_classify(selection.pid,text,selection.model,selection.reasoning,ctx.characters.map(c=>c.name),ctx.character_limit,request.id,request.profileId,request.workspaceId);
    if(mode==='ai'){
      const classified=request;await endAIRequest(classified);
      request=beginAIRequest(selection,'filter',{workspaceId:classified.workspaceId,cid:classified.cid,target:classified.target,profileId:classified.profileId,
        conversationTitle:classified.conversationTitle,workspaceTitle:classified.workspaceTitle,parentId:classified.id,paste:clone(classified.paste)});
      const savedView=aiWorkspaceViews.get(request.workspaceId);
      if(savedView?.viewId===classified.id){savedView.viewId=request.id;savedView.request=request;}
      if(aiPasteViewId===classified.id&&revision===aiPasteRevision){aiPasteViewId=request.id;aiPasteRequest=request;}
      await runAITextFilter(selection,request);
    }
    else request.paste.removed=filterAIPasteResult(request.paste.result,request.paste.settings,request.paste.mode);
    const paste=request.paste;
    if(paste.result.groups.some(g=>g.field==='review'||g.field==='skip'))request.message='请核对待选择或不填入的片段';
    else if(mode==='ai')request.message=paste.removed.length?'AI 建议移除 '+paste.removed.length+' 个标签，请确认前后差异':'AI 未建议移除标签，请确认后填入';
    else if(paste.removed.length)request.message='已筛除 '+paste.removed.length+' 个标签，请查看前后差异';
    else if(revision!==aiPasteRevision||aiPasteViewId!==request.id){
      await recordAIApply(request,false,'原文或预览已变化，结果已保留');
    }else {
      const applied=await applyAIPasteTarget(paste.result,request.target,request);
      await recordAIApply(request,applied,applied?(request.target.kind==='image'?'已保存到 AI 编辑版':'已填入对应任务'):'原任务已编辑，结果已保留');
    }
    if(aiPasteViewId===request.id&&revision===aiPasteRevision)showAIPasteRequest(request);
  }catch(error){
    failure=error;request.message=error.message||String(error);
    if(request.paste.result)await recordAIApply(request,false,request.message);
    if(aiPasteViewId===request.id&&revision===aiPasteRevision)showAIPasteRequest(request);
  }finally{
    await endAIRequest(request,failure);renderAIRequests();
  }
}
async function bindAIIntegrations(deferConversations=false){
  // Reverse and sequence tools also insert before the input during startup.
  $('chatInput').before($('conciseAttachments'),$('aiReferenceCards'));
  aiSelecting=true;renderChatState(chatState);
  try {
    aiState=await api.ai_state();aiState.active=aiWorkspaceStates.get(currentAIWorkspace()).active;bindAIFilter();
    if(currentAI()!=='chatgpt')$('apiModel').value=currentAIProfile().model;
    if(!deferConversations)await refreshChatConversations();
  } finally {aiSelecting=false;renderChatState(chatState);}
  $('aiProvider').onchange=()=>{
    const value=$('aiProvider').value;
    if(value.startsWith('setup:')){
      editAIConnection();$('aiConfigProvider').value=value.slice(6);$('aiConfigProvider').dispatchEvent(new Event('change'));
      $('aiSettingsDialog').showModal();$('aiProvider').value=currentAI();return;
    }
    selectAI(value).catch(e=>chatStatus(e.message,true));
  };
  $('aiSettings').onclick=()=>{editAIConnection(currentAI()==='chatgpt'||localAIProfiles[currentAI()]?'':currentAI());$('aiSettingsDialog').showModal();};
  renderAIConfigTemplates();
  bindAIQuickSwitcher();
  for(const button of $('aiLocalConnections').querySelectorAll('button'))button.onclick=()=>testLocalAIConnection(button);
  $('aiConnectionList').onclick=e=>{const b=e.target.closest('[data-ai-edit]');if(b)editAIConnection(b.dataset.aiEdit);};
  $('aiConfigProvider').onchange=()=>applyAIConfigTemplate($('aiConfigProvider').value);
  $('aiConnectionTemplates').onclick=e=>{
    const b=e.target.closest('[data-ai-template]');if(b)applyAIConfigTemplate(b.dataset.aiTemplate);
  };
  $('aiConfigKeyToggle').onclick=()=>showAIConfigKey($('aiConfigKey').type==='password');
  $('aiConfigURL').onblur=()=>{normalizeAIConfigURL();autoDetectGoogleAPI('url');};
  $('aiConfigURL').oninput=e=>{resetAIConnectionTest();syncAIConfigHints();if(e?.inputType==='insertFromPaste')autoDetectGoogleAPI('url');};
  $('aiConfigKey').oninput=()=>{resetAIConnectionTest();autoDetectGoogleAPI('key');};
  $('aiConfigWorkspace').oninput=resetAIConnectionTest;
  $('aiConfigProtocol').onchange=()=>{
    $('aiConfigProtocol').dataset.manual='true';syncAIConfigHints();resetAIConnectionTest();
  };
  $('aiConfigExtraHeaders').oninput=resetAIConnectionTest;
  $('aiTestConnection').onclick=testAIConnection;
  $('aiConfigModelSearch').oninput=renderAIConfigModels;
  $('aiConfigModelSearch').onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing){e.preventDefault();$('aiConfigModels').querySelector('button')?.click();}
  };
  $('aiConfigModel').oninput=()=>{
    for(const button of $('aiConfigModels').children)button.setAttribute('aria-pressed',String(button.dataset.aiModel===$('aiConfigModel').value));
  };
  $('aiConfigModels').onclick=e=>{
    const button=e.target.closest('[data-ai-model]');if(!button)return;
    $('aiConfigModel').value=button.dataset.aiModel;$('aiConfigModel').oninput();
  };
  $('aiConfigModels').ondblclick=e=>{
    if(e.target.closest('[data-ai-model]'))$('aiConnectionForm').requestSubmit($('aiSaveConnection'));
  };
  $('aiSettingsDialog').onbeforetoggle=event=>{
    if(event.newState==='closed'){$('aiConfigKey').value=$('aiConfigExtraHeaders').value='';showAIConfigKey(false);}
  };
  $('aiSettingsDialog').onclose=()=>{
    if($('aiSettingsDialog').open)return;
    $('aiConfigKey').value=$('aiConfigExtraHeaders').value='';showAIConfigKey(false);resetAIConnectionTest();
  };
  $('aiConnectionForm').onsubmit=saveAIConnection;
  $('aiDeleteConnection').onclick=async()=>{
    const workspace=currentAIWorkspace(),revision=aiWorkspaceRevision,state=await api.ai_delete_profile(aiConfigId);
    if(!isAIWorkspaceCurrent(workspace,revision))return;
    aiModelCatalogs.delete(aiConfigId);invalidateModelOptions(aiConfigId);
    const pid=state.active;aiState={...state,active:currentAI()};$('aiSettingsDialog').close();await selectAI(pid);
  };
  $('apiRefreshModels').onclick=()=>refreshAPIModels(true);
  $('apiModel').oninput=()=>renderAIControls();
  $('apiModel').onchange=()=>chooseAPIModel($('apiModel').value);
  $('apiModelPicker').onchange=()=>chooseAPIModel($('apiModelPicker').value);
  renderAPIModelPicker();
  $('conciseAttach').onclick=$('aiAttach').onclick=async()=>{
    if(chatActionsBusy())return;
    const scope=aiAttachmentScope();
    chatBusy=true;renderChatState(chatState);
    try{const attachments=await api.ai_import_attachments(...scope.workspace);updateAIAttachments(scope,items=>[...items,...attachments]);}
    catch(error){chatStatus(error.message||String(error),true);}
    finally{if(isAIWorkspaceCurrent(scope.workspace[0],scope.revision)){chatBusy=false;renderChatState(chatState);}}
  };
  bindAIReferenceDrop();
  $('chatInput').addEventListener('paste',async e=>{
    if(!e.clipboardData.files.length)return;e.preventDefault();e.stopPropagation();
    if(chatActionsBusy())return;
    try{await addAIFiles([...e.clipboardData.files]);}catch(error){chatStatus(error.message||String(error),true);}
  });
  $('aiPasteBtn').onclick=()=>{
    try{const s=aiRequestSelection();$('aiPasteModel').textContent=(s.pid==='chatgpt'?'ChatGPT':currentAIProfile().name)+' · '+s.model;$('aiPasteDialog').showModal();$('aiPasteInput').focus();}
    catch(error){chatStatus(error.message,true);showLeftPanel('chat');document.body.classList.remove('ai-hidden','focus-editor');}
  };
  $('aiPasteRun').onclick=()=>runAIPaste('normal');
  $('aiPasteApply').onclick=async()=>{try{await applyAIPaste();}catch(error){$('aiPasteStatus').textContent=error.message||String(error);}};
  $('aiPasteInput').oninput=()=>{++aiPasteRevision;aiPasteViewId='';aiPasteRequest=null;aiPasteTarget=null;aiPasteResult=null;aiFilterRemoved=[];aiFilterMode=null;aiFilterUndone=false;renderAIPaste();$('aiPasteStatus').textContent='';};
  $('aiPasteClipboard').onclick=async()=>{
    const revision=++aiPasteRevision;
    try{
      const text=await api.read_clipboard();
      if(revision!==aiPasteRevision)return;
      $('aiPasteInput').value=text;$('aiPasteInput').dispatchEvent(new Event('input'));
    }catch(error){if(revision===aiPasteRevision)$('aiPasteStatus').textContent=error.message||String(error);}
  };
  $('aiPasteDialog').addEventListener('close',()=>{if(!$('aiPasteDialog').open)++aiPasteRevision;});
  $('aiPasteClose').onclick=()=>$('aiPasteDialog').close();
}
const WORKBENCH_ICONS={
  panel:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  expand:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  paste:'<rect x="7" y="3" width="10" height="4" rx="1"/><path d="M7 5H4v16h16V5h-3M8 12h8m-8 4h6"/>',
  upload:'<path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5"/>',
  folder:'<path d="M3 7V5h6l2 2h10v13H3Z"/>',
  refresh:'<path d="M20 7v5h-5M4 17v-5h5"/><path d="M5 8a8 8 0 0 1 13-3l2 3M4 16l2 3a8 8 0 0 0 13-3"/>',
  settings:'<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>',
  swap:'<path d="M4 7h15l-4-4m5 14H5l4 4"/>',
  clip:'<path d="m9 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l8-8"/>'
};
function wbIcon(name){return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+WORKBENCH_ICONS[name]+'</svg>';}
function bindWorkbench(){
  for(const [id,icon,label] of [['toggleAI','panel','AI 助手'],['copyAll','copy','复制给 AI'],['promptPasteBtn','paste','整段粘贴'],['importBtn','upload','导入图片'],['aiAttach','clip','附件'],['advancedBtn','settings',''],['swapSize','swap',''],['randomSeed','refresh',''],['openGalleryFolder','folder','']]){
    $(id).innerHTML=wbIcon(icon)+(label?'<span>'+label+'</span>':'');$(id).classList.add('aligned-icon');
  }
  $('toggleAI').onclick=()=>{document.body.classList.remove('focus-editor');document.body.classList.toggle('ai-hidden');$('toggleAI').setAttribute('aria-pressed',String(!document.body.classList.contains('ai-hidden')));};
  for(const id of Object.keys(CORE_FIELDS)){
    const block=$(id).closest('.core-inline'),head=block.querySelector(':scope > span'),b=document.createElement('button');
    b.type='button';b.className='core-fold';b.setAttribute('aria-label','折叠核心');b.title='折叠 / 展开核心';b.innerHTML='<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m7 10 5 5 5-5"/></svg>';
    const update=()=>{const folded=block.dataset.folded==='true'||(!block.dataset.folded&&block.classList.contains('core-locked'));block.classList.toggle('core-collapsed',folded);b.setAttribute('aria-expanded',String(!folded));};
    b.onclick=e=>{e.preventDefault();block.dataset.folded=String(!block.classList.contains('core-collapsed'));update();};
    head.append(b);new MutationObserver(update).observe($('lock'+id),{attributes:true,attributeFilter:['aria-pressed']});update();
  }
}

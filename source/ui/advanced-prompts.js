'use strict';
let advancedPromptsEnabled=false;
let conciseModeEnabled=false;
let conciseAutoAuditEnabled=true;
let conciseFailAutoAIEnabled=true;
function conciseSilentAuditActive(){return !!conciseModeEnabled&&!!conciseAutoAuditEnabled;}
function conciseFailAutoAIActive(){return conciseSilentAuditActive()&&!!conciseFailAutoAIEnabled;}
function concisePromptStatus(request){
  const state=request.activity,generation=state.auto_generation;
  if(request.operation==='pure_chat'&&state.status==='ready'&&!request.result&&!request.target)return '对话完成';
  if(generation){
    if(generation.status==='completed')return Number.isInteger(generation.completed)?`已保存 ${generation.completed} 张`:'生图完成';
    return {submitted:'生图已提交',running:'排队 / 生图中',error:'生图失败',cancelled:'生图已取消',skipped:'已填入 · 未生图'}[generation.status]||'生图处理中';
  }
  if(request.autoGenerationError)return '生图失败';
  if(request.autoGenerationSkipped)return '已填入 · 未生图';
  if(request.autoGenerationTaskId)return '生图已提交';
  if(state.status==='refused')return '未通过';
  if(state.status==='needs_input')return '需补充';
  if(state.status==='incomplete')return '未完成';
  if(state.status==='empty')return '空回复';
  if(request.error||state.status==='error')return '失败';
  if(request.applied||state.status==='applied')return '已填入';
  if(state.status==='not_applied')return '已返回 · 未填入';
  if(AI_LIVE_STATES.has(state.status))return '等待回复';
  return '已返回 · 待填入';
}
function fillConcisePrompt(text){
  const input=$('chatInput');input.value=text;
  input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();
}
function renderConcisePromptFeed(){
  if(!conciseModeEnabled)return;
  const pure=isPureChat(),context=$('draftContextTag').textContent;
  if($('concisePromptContext').textContent!==context){
    $('concisePromptContext').textContent=context;$('concisePromptContext').title=context;
  }
  const list=$('concisePromptList'),scope=chatDraftKey(currentAIWorkspace(),currentAI(),chatConversations.active);
  const requests=[...aiRequests.values()].filter(request=>request.workspaceId===currentAIWorkspace()&&request.pid===currentAI()&&request.cid===chatConversations.active&&
    (request.operation==='pure_chat'||!pure&&request.operation==='prompt')).sort((a,b)=>b.sequence-a.sequence);
  // aiRequests contains live tasks, whereas history also survives closing and reopening the app.
  if(scope===visibleChatKey()){
    const known=new Map(requests.map((task,i)=>[task.id,i]));
    for(let i=chatHistory.length-1;i>0;i-=2){
      const answer=chatHistory[i];
      if(answer.mode!=='pure_chat')continue;
      const index=known.get(answer.request_id);
      if(index===undefined)requests.push({id:answer.request_id,operation:'pure_chat',inputText:chatHistory[i-1].content,
        ...pureChatContent(answer),activity:answer.activity||{operation:'pure_chat',status:'ready'}});
      else if(!requests[index].owned)requests[index]={...requests[index],...pureChatContent(answer)};
    }
  }
  if(requests.length){
    patchChatList(list,scope,requests,request=>request.id,(card,request)=>{
      if(!card){
        card=document.createElement('article');card.className='concise-prompt-card';card.dataset.requestId=request.id;
        const snippet=document.createElement('p');snippet.className='concise-prompt-snippet';
        const actions=document.createElement('div');actions.className='concise-prompt-actions';
        const status=document.createElement('span');status.className='concise-prompt-status';
        actions.append(status);card.append(snippet,actions);
        if(request.operation==='pure_chat'){
          card.dataset.mode='pure_chat';
          card.answer=pureChatAnswer(request.id);
          actions.append(card.answer.copy,card.answer.apply);card.append(card.answer.body);
        }else{
          const refill=document.createElement('button');refill.type='button';refill.textContent='回填';refill.onclick=()=>fillConcisePrompt(snippet.textContent);
          actions.append(refill);
        }
      }
      const text=aiRequestInputText(request),label=concisePromptStatus(request);
      const [snippet,actions]=card.children,status=actions.firstElementChild;
      if(card.answer){
        const content=request.text||request.activity.raw_text||request.activity.preview||'';
        card.answer.render(content,request.result);
      }
      if(snippet.textContent!==text){snippet.textContent=text;snippet.title=text;}
      if(status.textContent!==label)status.textContent=label;
      return card;
    });
    return;
  }
  const recent=pure?[]:aiQuickTools?.instructions.slice(0,3);
  const label=pure?'直接与 AI 对话，回复后自动填入提示词。':[conciseAutoAuditEnabled?'平时仅本地规则过滤':'审查过滤已关闭',conciseFailAutoAIActive()?'未过才用 AI':'未过不自动调用 AI',aiAutoGenerateEnabled?'填入后生图':'填入后手动生图'].join(' · ');
  const signature=JSON.stringify([label,recent?.map(item=>item.text)]);
  if(list.dataset.scope===scope&&list.firstElementChild?.emptySignature===signature)return;
  const empty=document.createElement('div');empty.className='concise-prompt-empty';
  const summary=document.createElement('p');summary.textContent=label;
  empty.emptySignature=signature;empty.append(summary);
  if(recent?.length){
    const chips=document.createElement('div');chips.className='concise-prompt-chips';
    for(const item of recent){
      const chip=document.createElement('button');chip.type='button';chip.textContent=item.text;chip.title=item.text;
      chip.onclick=()=>fillConcisePrompt(item.text);chips.append(chip);
    }
    empty.append(chips);
  }else{
    const hint=document.createElement('p');hint.textContent=pure?'可拖入图片或画师串，随当前画稿一起发送。':'在下方描述画面。发送后可在这里查看进度，点「回填」修改再发。';empty.append(hint);
  }
  patchChatList(list,scope,[empty],()=>'',()=>empty);
}
// Inspector and tag controls are injected after the static menu. Move each only once.
function arrangeConciseTools(){
  const tools=document.querySelectorAll('.editor-quickbar > :is(#promptInspectorBtn,#promptInspectorAIAuditBtn,#promptTagModeBar)');
  if(tools.length)$('editorMoreToolsLabel').before(...tools);
}
function renderConciseMode(){
  const changed=document.body.classList.contains('concise-mode-on')!==!!conciseModeEnabled;
  if(changed){
    saveChatListView($(conciseModeEnabled?'chatMessages':'concisePromptList'));
  }
  document.body.classList.toggle('concise-mode-on', !!conciseModeEnabled);
  if(typeof renderWorkspaceLayout==='function')renderWorkspaceLayout();
  if(changed)document.dispatchEvent(new Event('concisemodechange'));
  $('conciseModeToggle').checked=conciseModeEnabled;
  renderConciseAutoAudit();
  if(typeof syncV2AIComposer==='function')syncV2AIComposer();
  refreshVisibleSequencePanels();
}
function renderConciseFailAutoAI(){
  const btn=$('conciseFailAutoAIToggle');
  if(!btn)return;
  const pref=!!conciseFailAutoAIEnabled,on=pref&&!!conciseAutoAuditEnabled;
  btn.setAttribute('aria-pressed',String(pref));
  btn.classList.toggle('is-on',on);
  btn.classList.toggle('is-standby',pref&&!conciseAutoAuditEnabled);
  btn.textContent=pref?'没过才用 AI · 开':'没过才用 AI · 关';
}
function renderConciseAutoAudit(){
  const btn=$('conciseAuditToggle');
  if(!btn)return;
  const on=!!conciseAutoAuditEnabled;
  btn.setAttribute('aria-pressed',String(on));
  btn.classList.toggle('is-on',on);
  const count=conciseAuditTerms().length;
  btn.textContent=on?(count?`审查过滤 · 已滤 ${count} 词`:'审查过滤 · 已开'):'审查过滤：已关闭';
  const globalCount=countSendFilterTerms(sendFilter);
  if(on&&globalCount)btn.textContent+=` · 总规则 ${globalCount}`;
  renderConciseFailAutoAI();
  renderTopSendFilter();
  if(!conciseModeEnabled||conciseAuditWorkspace!==editorAIWorkspace())closeConciseAuditPopover();
  if(!$('conciseAuditPopover').hidden)renderConciseAuditPopover();
  if(typeof renderConcisePromptFeed==='function')renderConcisePromptFeed();
}
const conciseAuditFields={scene_positive:'画面正面',scene_negative:'画面负面',character_positive:'角色正面',character_negative:'角色负面'};
let conciseAuditWorkspace=null;
function conciseAuditTerms(){
  const rules=workspaceSendFilter();
  return Object.entries(conciseAuditFields).flatMap(([field,label])=>splitSendFilterKeywords(rules[field]).map(term=>({field,label,term})));
}
function closeConciseAuditPopover(returnFocus=false){
  $('conciseAuditPopover').hidden=true;
  $('conciseAuditPeekBtn').setAttribute('aria-expanded','false');
  if(returnFocus)$('conciseAuditPeekBtn').focus();
}
function positionConciseAuditPopover(){
  const pop=$('conciseAuditPopover'),anchor=$('conciseAuditPeekBtn').getBoundingClientRect();
  pop.style.left=Math.max(8,Math.min(innerWidth-pop.offsetWidth-8,anchor.left))+'px';
  pop.style.top=Math.max(8,Math.min(innerHeight-pop.offsetHeight-8,anchor.bottom+6))+'px';
}
function renderConciseAuditPopover(){
  const note=$('conciseAuditRuleNote');
  if(note){
    note.textContent=!conciseAutoAuditEnabled
      ?'审查过滤当前已关闭，不进行本地屏蔽与自动 AI 分析。'
      :conciseFailAutoAIEnabled
        ?'平时仅按正常本地规则过滤（不调 AI）；未通过或被拒时自动启用 AI 分析写入当前图过滤。'
        :'当前仅按本地规则过滤，未通过时也不自动调用 AI。';
    note.textContent+=` 总规则 ${countSendFilterTerms(sendFilter)} 条，当前图 ${conciseAuditTerms().length} 条；总规则和角色槽位请在顶部「总过滤 → 设置」修改。`;
  }
  const list=$('conciseAuditTerms'),terms=conciseAuditTerms();list.replaceChildren();
  for(const {field,label,term} of terms){
    const row=document.createElement('div');row.className='concise-audit-term';
    const region=document.createElement('small');region.textContent=label;
    const name=document.createElement('span');name.textContent=term;
    const release=document.createElement('button');release.type='button';release.textContent='× 放行';
    release.dataset.auditField=field;release.dataset.auditTerm=term;release.setAttribute('aria-label',`放行${label}：${term}`);
    row.append(region,name,release);list.append(row);
  }
  if(!terms.length){const empty=document.createElement('p');empty.textContent='仅按内置及基础过滤生效，当前图未额外屏蔽词';list.append(empty);}
  $('conciseAuditClear').hidden=!terms.length;
  positionConciseAuditPopover();
}
function refreshConciseAuditTerms(){
  renderConciseAutoAudit();renderSendFilterBadges();scheduleSendFilterPreview();
}
function bindConciseAuditPeek(){
  const pop=$('conciseAuditPopover'),peek=$('conciseAuditPeekBtn');
  peek.onclick=()=>{
    if(!pop.hidden){closeConciseAuditPopover();return;}
    conciseAuditWorkspace=editorAIWorkspace();pop.hidden=false;peek.setAttribute('aria-expanded','true');
    renderConciseAuditPopover();$('conciseAuditClose').focus();
  };
  $('conciseAuditClose').onclick=()=>closeConciseAuditPopover(true);
  $('conciseAuditTerms').onclick=event=>{
    const button=event.target.closest('[data-audit-field]');if(!button)return;
    const workspace=editorAIWorkspace(),rules=workspaceSendFilter(workspace),field=button.dataset.auditField;
    rules[field]=splitSendFilterKeywords(rules[field]).filter(term=>sendTagKey(term)!==sendTagKey(button.dataset.auditTerm)).join('\n');
    persistWorkspaceSendFilter(workspace);
    refreshConciseAuditTerms();
    const next=$('conciseAuditTerms').querySelector('button');(next||$('conciseAuditClose')).focus();
  };
  $('conciseAuditClear').onclick=()=>{
    const workspace=editorAIWorkspace(),rules=workspaceSendFilter(workspace);for(const field of Object.keys(conciseAuditFields))rules[field]='';
    persistWorkspaceSendFilter(workspace);
    refreshConciseAuditTerms();$('conciseAuditClose').focus();
  };
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&!event.isComposing&&!pop.hidden){event.preventDefault();closeConciseAuditPopover(true);}
  });
  document.addEventListener('pointerdown',event=>{if(!pop.hidden&&!pop.contains(event.target)&&!peek.contains(event.target))closeConciseAuditPopover();});
  window.addEventListener('resize',()=>{if(!pop.hidden)positionConciseAuditPopover();});
  document.addEventListener('scroll',()=>{if(!pop.hidden)positionConciseAuditPopover();},true);
}
function bindConciseMode(enabled){
  conciseModeEnabled=!!enabled;renderConciseMode();
  $('conciseModeToggle').onchange=()=>setConciseMode($('conciseModeToggle').checked)
    .catch(error=>toast('简洁模式未保存：'+error.message,true));
}
function bindConciseAutoAudit(enabled=true){
  conciseAutoAuditEnabled=enabled!==false;renderConciseAutoAudit();
  const btn=$('conciseAuditToggle');
  if(btn)btn.onclick=()=>setConciseAutoAudit(!conciseAutoAuditEnabled);
}
function bindConciseFailAutoAI(enabled=true){
  conciseFailAutoAIEnabled=enabled!==false;renderConciseFailAutoAI();
  const btn=$('conciseFailAutoAIToggle');
  if(btn)btn.onclick=()=>setConciseFailAutoAI(!conciseFailAutoAIEnabled);
}
async function setConciseMode(enabled){
  const control=$('conciseModeToggle'),previous=conciseModeEnabled;
  const apply=value=>{
    conciseModeEnabled=value;renderConciseMode();renderSendFilter();scheduleSendFilterPreview();
  };
  control.disabled=true;apply(enabled);
  try{
    if(api.save_concise_mode)await api.save_concise_mode(enabled);
  }catch(error){
    apply(previous);throw error;
  }finally{control.disabled=false;}
}
async function setConciseAutoAudit(enabled){
  const previous=conciseAutoAuditEnabled;
  const controls=['conciseAuditToggle','topSendFilterToggle','sendFilterEnabled','characterSendFilterEnabled'].map($);
  for(const control of controls)control.disabled=true;
  conciseAutoAuditEnabled=enabled;renderConciseAutoAudit();renderSendFilter();scheduleSendFilterPreview();
  try{
    if(api.save_concise_auto_audit)await api.save_concise_auto_audit(enabled);
  }catch(error){
    conciseAutoAuditEnabled=previous;renderConciseAutoAudit();renderSendFilter();scheduleSendFilterPreview();
    toast('审查过滤未保存：'+error.message,true);
  }finally{for(const control of controls)control.disabled=false;}
}
async function setConciseFailAutoAI(enabled){
  const btn=$('conciseFailAutoAIToggle'),previous=conciseFailAutoAIEnabled;
  btn.disabled=true;conciseFailAutoAIEnabled=enabled;renderConciseAutoAudit();
  try{
    if(api.save_concise_fail_auto_ai)await api.save_concise_fail_auto_ai(enabled);
  }catch(error){
    conciseFailAutoAIEnabled=previous;renderConciseAutoAudit();toast('AI 复核设置未保存：'+error.message,true);
  }finally{btn.disabled=false;}
}
// Persisted local rules, keyed by the same image/scene identity as the editor.
const workspaceSendFilters=new Map();
let workspaceSendFilterSave=Promise.resolve();
function bindWorkspaceSendFilters(saved){
  if(!saved)return; // Older offline bootstrap fixtures have no local-filter state.
  workspaceSendFilters.clear();
  for(const [workspace,rules] of Object.entries(saved))workspaceSendFilters.set(workspace,clone(rules));
}
function persistWorkspaceSendFilter(workspace){
  if(typeof api.save_workspace_send_filter!=='function')return workspaceSendFilterSave;
  const rules=workspaceSendFilters.get(workspace);
  const payload=!rules||(rules.enabled===true&&Object.keys(conciseAuditFields).every(field=>!rules[field].trim()))?null:clone(rules);
  workspaceSendFilterSave=workspaceSendFilterSave.then(()=>api.save_workspace_send_filter(workspace,payload))
    .catch(error=>toast('当前图过滤保存失败：'+(error.message||String(error)),true));
  return workspaceSendFilterSave;
}
function workspaceSendFilter(workspace=editorAIWorkspace()){
  if(!workspaceSendFilters.has(workspace))workspaceSendFilters.set(workspace,{enabled:true,scene_positive:'',scene_negative:'',character_positive:'',character_negative:''});
  return workspaceSendFilters.get(workspace);
}
function captureWorkspaceSendFilter(sourceWorkspace=editorAIWorkspace()){
  const rules=workspaceSendFilters.get(sourceWorkspace);
  return {sourceWorkspace,sourceLocalFilter:rules?clone(rules):null};
}
function inheritWorkspaceSendFilter(source,targetIds){
  const rules=typeof source==='string'?workspaceSendFilters.get(source):source;
  if(!rules||(!Object.keys(conciseAuditFields).some(field=>rules[field].trim())&&rules.enabled!==false))return;
  for(const id of targetIds){
    const workspace='image:'+id;
    if(!workspaceSendFilters.has(workspace)){
      workspaceSendFilters.set(workspace,clone(rules));
      persistWorkspaceSendFilter(workspace);
    }
  }
}
function advancedPromptsActive(){return advancedPromptsEnabled;}
function effectiveSendFilter(settings=sendFilter){
  return mergeWorkspaceSendFilter(settings,workspaceSendFilter());
}
function mergeWorkspaceSendFilter(settings,local){
  const silentConcise=conciseSilentAuditActive();
  const enabled=conciseModeEnabled?conciseAutoAuditEnabled:settings.enabled;
  const fields=['scene_positive','scene_negative','character_positive','character_negative'];
  const result=clone({...settings,enabled:!!enabled,minor_protection:silentConcise?true:settings.minor_protection});
  if(enabled&&local?.enabled)for(const key of fields)result[key]=[settings[key],local[key]].filter(Boolean).join('\n');
  return result;
}
function renderAdvancedPrompts(){
  document.body.classList.toggle('advanced-prompts-on',advancedPromptsEnabled);
  $('advancedPromptsToggle').checked=advancedPromptsEnabled;
}
function bindAdvancedPrompts(enabled){
  advancedPromptsEnabled=enabled;renderAdvancedPrompts();
  $('advancedPromptsToggle').onchange=()=>setAdvancedPromptsEnabled($('advancedPromptsToggle').checked);
}
async function setAdvancedPromptsEnabled(enabled){
  const control=$('advancedPromptsToggle');control.disabled=true;
  try{
    if(await flush()===false)return;
    advancedPromptsEnabled=await api.save_advanced_prompts(enabled);
    renderAdvancedPrompts();
    await refreshAdvancedPromptUI();
  }finally{
    renderAdvancedPrompts();control.disabled=false;
  }
}

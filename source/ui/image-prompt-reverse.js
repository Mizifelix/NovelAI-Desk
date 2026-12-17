'use strict';
let reversePromptState=null,reversePromptEpoch=0,reversePreviewEpoch=0,reverseImportBusy=false;
const reverseCompareChoices=new Map(),reverseCompareOpen=new Set();
function reversePromptContext(){
  return !workflowActive&&selected?.id===draftImageId&&reversePromptState?.image_id===draftImageId?reversePromptState:null;
}
function reverseResultId(state){
  const chosen=reverseCompareChoices.get(state.image_id);
  return state.results.some(item=>item.id===chosen)?chosen:state.results[0]?.id||null;
}
function syncReversePromptUI(){
  const panel=$('reversePromptPanel');if(!panel)return;
  const state=reversePromptContext(),busy=reverseImportBusy||switchingImage||chatActionsBusy();
  const imageSupported=!(aiOptions&&aiOptions.model===currentAIModel()&&aiOptions.image_input===false);
  const ready=!!state&&!state.example_missing&&!$('chatSend').disabled&&!busy&&imageSupported;
  $('reversePromptUse').disabled=!selected||selected.missing||workflowActive||busy;
  $('reversePromptImport').disabled=reverseImportBusy;
  $('reversePromptStart').disabled=!ready;$('reversePromptRefine').disabled=!ready||!state.results.length;
  $('reversePromptSource').textContent=state?state.example_title:'导入示例图或使用当前图片';
  $('reversePromptModel').textContent=currentAIModel()||'在上方选择看图模型';
  $('reverseCompareToggle').hidden=!state;$('reverseCompareToggle').disabled=!state||state.example_missing;
  const visible=!!state&&reverseCompareOpen.has(state.image_id);
  $('reverseCompareToggle').classList.toggle('active',visible);
  $('reversePromptComparison').hidden=!visible;
  $('imageStage').classList.toggle('reverse-comparing',visible);
}
async function loadReversePromptState(imageId,preferredResult=null){
  if(!$('reversePromptPanel'))return;
  const epoch=++reversePromptEpoch;
  reversePromptState=null;syncReversePromptUI();
  const state=await api.image_reverse_state(imageId);
  if(epoch!==reversePromptEpoch||selected?.id!==imageId)return;
  reversePromptState=state;
  if(preferredResult&&state?.results.some(item=>item.id===preferredResult))reverseCompareChoices.set(imageId,preferredResult);
  syncReversePromptUI();
  if(state&&reverseCompareOpen.has(imageId))await renderReverseComparison();
}
async function renderReverseComparison(){
  const state=reversePromptContext();if(!state)return;
  const epoch=++reversePreviewEpoch,resultId=reverseResultId(state),select=$('reverseCompareResult');
  select.replaceChildren();
  for(const row of state.results)select.add(new Option(row.title,row.id));
  select.value=resultId||'';select.disabled=!state.results.length;
  $('reverseCompareContinue').disabled=!resultId;
  for(const photo of [$('reverseCompareExample'),$('reverseCompareGenerated')]){
    photo.removeAttribute('src');delete photo.dataset.galleryId;
  }
  $('reverseCompareEmpty').hidden=false;$('reverseCompareEmpty').textContent=resultId?'正在载入…':'生成后在这里对比';
  const thumbs=await api.image_lineage_thumbnails(resultId?[state.example_id,resultId]:[state.example_id]);
  if(epoch!==reversePreviewEpoch||reversePromptContext()!==state||!reverseCompareOpen.has(state.image_id))return;
  if(!thumbs[state.example_id])throw new Error('示例图缩略图缺失');
  $('reverseCompareExample').dataset.galleryId=state.example_id;
  $('reverseCompareExample').src=thumbs[state.example_id];
  if(resultId){
    if(!thumbs[resultId]){$('reverseCompareEmpty').textContent='对比图缩略图缺失';return;}
    $('reverseCompareGenerated').dataset.galleryId=resultId;
    $('reverseCompareGenerated').src=thumbs[resultId];$('reverseCompareEmpty').hidden=true;
  }
}
async function refreshReversePromptResults(imageId,ids){
  if(imageId&&selected?.id===imageId&&reversePromptState?.image_id===imageId){
    await loadReversePromptState(imageId,ids[0]);
  }
}
async function useReversePromptImage(){
  const imageId=selected.id;
  if(draftImageId!==imageId)await activateGalleryImage(imageId);
  await api.image_reverse_use(imageId);
  if(selected?.id!==imageId)return;
  reverseCompareOpen.add(imageId);await loadReversePromptState(imageId);
}
async function importReversePromptImage(file,studyCurrent){
  if(reverseImportBusy)return;
  if(!file||!/^image\/(png|jpeg|webp)$/.test(file.type))throw new Error('请选择 PNG、JPG 或 WebP 图片');
  if(file.size>50*1024*1024)throw new Error('单张图片限 50 MB');
  const target=galleryImportBinding();
  const currentTask=()=>studyCurrent?studyCurrent():!document.querySelector('#reverseResearchDialog[open]');
  const importedOnly=()=>{
    const message='示例图导入成功，已保留在图库。';
    const notice=document.querySelector('#reverseResearchDialog[open] #studyImportNotice');
    if(notice){
      notice.textContent=message;
      setTimeout(()=>notice.textContent='',4000);
    }
    toast(message);
    return false;
  };
  reverseImportBusy=true;syncReversePromptUI();
  try{
    const encoded=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});
    const imageId=await api.image_reverse_import(file.name,encoded);
    await refreshImages(true);
    if(!currentTask()||!target())return importedOnly();
    const activation=activateGalleryImage(imageId),revision=gallerySelectionRevision;
    await activation;
    if(!currentTask()||revision!==gallerySelectionRevision||selected?.id!==imageId||draftImageId!==imageId)return importedOnly();
    const activated=galleryImportBinding();
    reverseCompareOpen.add(imageId);await loadReversePromptState(imageId);
    if(!currentTask()||!activated())return importedOnly();
    $('reversePromptPanel').open=true;
    if(!studyCurrent)$('chatInput').focus();
    return true;
  }finally{reverseImportBusy=false;syncReversePromptUI();}
}
function sendReversePrompt(action){
  const state=reversePromptContext();if(!state||state.example_missing)return;
  if(action==='refine'&&!$('chatInput').value.trim()){$('chatInput').focus();chatStatus('填写要调整的地方后再发送');return;}
  const spec={example_id:state.example_id,result_id:action==='refine'?reverseResultId(state):null,action};
  reverseCompareOpen.add(state.image_id);syncReversePromptUI();
  void renderReverseComparison().catch(error=>toast('对比图读取失败：'+error.message,true));
  return sendChatPrompt(spec);
}
function bindReversePrompt(){
  const panel=document.createElement('details');panel.id='reversePromptPanel';panel.className='reverse-prompt-panel';
  panel.innerHTML='<summary>示例图反推</summary><div id="reversePromptDrop" class="reverse-prompt-drop"><span id="reversePromptSource"></span><div class="reverse-prompt-actions"><button id="reversePromptImport" type="button" class="quiet">导入示例图</button><button id="reversePromptUse" type="button" class="quiet">使用当前图</button></div></div><div class="reverse-prompt-actions"><button id="reversePromptStart" type="button" class="accent-btn">看图反推并填入</button><button id="reversePromptRefine" type="button" class="quiet">按对比调整</button></div><span id="reversePromptModel" class="reverse-prompt-model"></span>';
  $('chatInput').before(panel);
  const input=document.createElement('input');input.type='file';input.accept='image/png,image/jpeg,image/webp';input.hidden=true;panel.append(input);
  const report=fn=>async()=>{try{await fn();}catch(error){toast(error.message||String(error),true);}};
  $('reversePromptImport').onclick=()=>input.click();
  input.onchange=report(async()=>{const file=input.files[0];input.value='';if(file)await importReversePromptImage(file);});
  const drop=$('reversePromptDrop');
  drop.addEventListener('dragover',event=>{event.preventDefault();event.stopPropagation();drop.classList.add('dragover');});
  drop.addEventListener('dragleave',()=>drop.classList.remove('dragover'));
  drop.addEventListener('drop',async event=>{
    event.preventDefault();event.stopPropagation();drop.classList.remove('dragover');
    try{if(event.dataTransfer.files.length!==1)throw new Error('每次拖入一张示例图');await importReversePromptImage(event.dataTransfer.files[0]);}
    catch(error){toast(error.message||String(error),true);}
  });
  $('reversePromptUse').onclick=report(useReversePromptImage);
  $('reversePromptStart').onclick=()=>sendReversePrompt('reverse');$('reversePromptRefine').onclick=()=>sendReversePrompt('refine');
  const toggle=document.createElement('button');toggle.id='reverseCompareToggle';toggle.type='button';toggle.className='quiet';toggle.textContent='示例对比';toggle.hidden=true;
  document.querySelector('.viewer-heading .inline-actions').prepend(toggle);
  const view=document.createElement('div');view.id='reversePromptComparison';view.className='reverse-prompt-comparison';view.hidden=true;
  view.innerHTML='<div class="reverse-compare-header"><span>示例 / 生成结果</span><select id="reverseCompareResult" aria-label="选择生成结果"></select><button id="reverseCompareContinue" type="button" class="quiet">以结果继续编辑</button></div><div class="reverse-compare-images"><figure><img id="reverseCompareExample" alt="反推示例图"><figcaption>示例图</figcaption></figure><figure><img id="reverseCompareGenerated" alt="生成对比图"><span id="reverseCompareEmpty">生成后在这里对比</span><figcaption>生成结果</figcaption></figure></div>';
  $('imageStage').append(view);
  toggle.onclick=report(async()=>{
    const state=reversePromptContext();if(!state)return;
    if(reverseCompareOpen.has(state.image_id))reverseCompareOpen.delete(state.image_id);else reverseCompareOpen.add(state.image_id);
    syncReversePromptUI();if(reverseCompareOpen.has(state.image_id))await renderReverseComparison();
  });
  $('reverseCompareResult').onchange=report(async()=>{reverseCompareChoices.set(reversePromptState.image_id,$('reverseCompareResult').value);await renderReverseComparison();});
  $('reverseCompareContinue').onclick=report(async()=>{
    const resultId=reverseResultId(reversePromptContext());if(!resultId)return;
    reverseCompareOpen.add(resultId);await activateGalleryImage(resultId);await loadReversePromptState(resultId);$('chatInput').focus();
  });
  syncReversePromptUI();
  if(selected)void loadReversePromptState(selected.id).catch(error=>toast('示例图状态读取失败：'+error.message,true));
}


function previewStudyPrompt(source,prompt){
  if(workflowActive||switchingImage||source!==draftImageId||selected?.id!==source||
     document.querySelector('dialog[open]:not(#reverseResearchDialog)'))return false;
  $('reverseResearchDialog').close();
  openPromptPaste(JSON.stringify(prompt,null,2));
  return true;
}

// Independent visual research: a run adds a version, never edits the active draft.
function bindReverseResearch(bar){
  const open=document.createElement('button');
  open.type='button';open.id='reverseResearchOpen';open.className='quiet continuous-launch';
  open.textContent='反推研究';open.setAttribute('aria-haspopup','dialog');bar.append(open);
  const dialog=document.createElement('dialog');
  dialog.id='reverseResearchDialog';dialog.setAttribute('aria-labelledby','reverseResearchTitle');
  dialog.innerHTML=`<div class="study-switcher">
    <nav id="studyTabs" aria-label="研究任务"></nav>
    <button id="studyNewTask" type="button" class="accent-btn" title="对当前示例另开一组研究，单独确认费用">＋ 新任务</button>
    <small id="studyImportNotice" role="status"></small>
  </div>`;
  document.body.append(dialog);
  const tabs=$('studyTabs'),add=$('studyNewTask'),tasks=new Set();
  let selectedTask=null,serial=0,epoch=0;
  const desk={
    dialog,
    visible:task=>dialog.open&&task===selectedTask,
    epoch:()=>epoch,
    otherIds:task=>new Set([...tasks].filter(t=>t!==task).map(t=>t.id)),
    refresh(){
      let count=0;
      for(const t of tasks){
        if(t.running)count++;
        t.close.disabled=t.running||t.busy||tasks.size===1;
        t.close.title=t.running?'请先停止此任务，再关闭标签':'关闭标签，不删除已保存的成果';
      }
      open.textContent=count?'研究中 '+count:'反推研究';
      open.classList.toggle('is-running',count>0);
      add.disabled=!selectedTask?.canCopy;
    },
    openSource
  };
  function select(task){
    if(selectedTask!==task){
      ++epoch;
      if(selectedTask){
        selectedTask.scroll=selectedTask.scrollers.map(el=>el.scrollTop);
        selectedTask.panel.remove();
        selectedTask.tab.setAttribute('aria-pressed','false');
      }
      selectedTask=task;
      dialog.append(task.panel);
      task.tab.setAttribute('aria-pressed','true');
      task.scroll?.forEach((y,i)=>task.scrollers[i].scrollTop=y);
    }
    const group=task.tab.parentNode;
    const offset=group.offsetLeft-tabs.scrollLeft;
    if(offset<0||offset+group.offsetWidth>tabs.clientWidth)tabs.scrollLeft=group.offsetLeft;
    desk.refresh();
    task.resume();
  }
  function register(source,primary){
    const group=document.createElement('div');
    group.className='study-tab-group';
    group.innerHTML='<button type="button" class="study-tab"><b></b><span></span><small></small></button><button type="button" class="study-dismiss">×</button>';
    const tab=group.firstElementChild,close=group.lastElementChild;
    const label='任务 '+(++serial);
    tab.querySelector('b').textContent=label;
    tab.querySelector('span').textContent=source.title;
    close.setAttribute('aria-label','关闭'+label+'标签');
    const task={...source,id:newPromptCoreId(),primary,tab,close,label};
    for(const sibling of tasks)sibling.siblings?.add(task.id);
    bindResearchTask(desk,task);
    tasks.add(task);
    tabs.append(group);
    tab.onclick=()=>select(task);
    close.onclick=()=>{
      if(task.busy||task.running||tasks.size===1)return;
      tasks.delete(task);group.remove();
      if(selectedTask===task)select([...tasks].at(-1));
      else desk.refresh();
    };
    select(task);
    return task;
  }
  // Create the controls at startup, but only capture the editor when research opens.
  register({image_id:null,title:'选择示例图'},true);
  new MutationObserver(()=>selectedTask.refreshControls()).observe($('accountBtn'),{attributes:true,attributeFilter:['class']});
  async function openSource(){
    const id=!workflowActive&&!switchingImage&&selected?.id===draftImageId?draftImageId:null;
    if(!id&&selectedTask.image_id){select(selectedTask);return;}
    const source={image_id:id,title:id?selected.title:'选择示例图',draft:id?clone(draft):null,
      filter:id?clone(effectiveSendFilter()):null,advanced:id&&advancedPromptsActive(),
      localFilter:id?captureWorkspaceSendFilter('image:'+id).sourceLocalFilter:null};
    let task=selectedTask.image_id===id?selectedTask:[...tasks].find(t=>t.primary&&t.image_id===id);
    if(!task)task=[...tasks].find(t=>!t.image_id&&!t.busy);
    if(!task)task=register(source,true);
    else{
      select(task);
      if(task.busy||task.running||!task.primary)return;
      Object.assign(task,source);
      task.tab.querySelector('span').textContent=source.title;
    }
    await task.init();
  }
  open.onclick=()=>{dialog.showModal();return openSource();};
  dialog.addEventListener('beforetoggle',e=>{if(e.newState==='closed')++epoch;});
  add.onclick=()=>{
    const task=register(selectedTask.snapshot(),false);
    return task.init();
  };
}

// One private set of controls and one execution loop per tab. Only the active DOM is attached.
function bindResearchTask(desk,context){
  const {dialog}=desk;
  const panel=context.panel=document.createElement('div');
  panel.className='study-pane';
  const visible=()=>desk.visible(context);
  panel.innerHTML=`<div class="study-head"><h2 id="reverseResearchTitle">反推研究</h2><select id="studyProvider" aria-label="研究接口">
      <option value="assistant">跟随当前助手</option><option value="codex" selected>本机 Codex · 单次看图</option>
      <option value="local_agy">本机 Antigravity · Google 订阅</option>
    </select>
    <label class="study-model">模型<select id="studyModel" aria-describedby="studyModelIssue studyProviderTip"></select></label>
    <input type="text" id="studyCustom" maxlength="200" placeholder="输入看图模型 ID" aria-label="自定义模型 ID" aria-describedby="studyModelIssue studyProviderTip" hidden>
    <button id="studyRefresh" type="button" class="quiet" title="重新读取模型和档位">刷新模型</button>
    <input type="file" id="studyFile" accept="image/png,image/jpeg,image/webp" hidden>
    <button id="studyImport" class="quiet" type="button">导入示例图</button><button id="studyClose" type="button" aria-label="返回主界面">← 返回主界面</button>
    <small class="study-issue" id="studyModelIssue" role="status"></small></div>
    <div class="study-tuning">
      <label class="study-strategy">反推方式<select id="studyStrategy">
        <option value="free" selected>L1 对话直推 · 1 次</option>
        <option value="assisted">L2 深度反推 · 2 次</option>
        <option value="classic">L3 原综合研究 · 2 次</option>
        <option value="legacy">原自由反推 · 1 次</option>
      </select></label>
      <div class="study-single"><button id="studyAutoOne" class="primary" type="button" aria-describedby="studySingleBudget studyAccountTip">反推并生成 1 张</button>
        <small id="studySingleBudget" role="status"></small></div>
      <div class="study-analysis"><button id="reverseResearchRun" class="quiet" type="button" aria-describedby="studyRunCost">只反推一次</button>
        <small id="studyRunCost"></small></div>
      <button id="studySavedSite" type="button" class="accent-btn" aria-controls="studySavedPicker" aria-expanded="false">网站画师串 · 已收藏</button>
      <div class="study-options" id="studyOptions" title="只影响本次反推，不改助手或 CLI 设置" hidden>
        <label>思考模式<select id="studyMode"></select></label>
        <label>思考强度<select id="studyEffort"></select></label>
        <label>速度<select id="studySpeed"></select></label>
      </div>
      <small id="studyProviderTip" role="status"></small>
      <small class="study-issue" id="studyAccountTip" role="status"></small>
    </div>
    <section id="studyAutomation" aria-label="自动迭代">
      <div class="study-runbar">
        <strong id="studyAutoSummary">自动迭代</strong>
        <div class="study-duration" role="radiogroup" aria-label="迭代方式">
          <label><input type="radio" name="studyDuration" id="studyFinite" checked><span>有限轮数</span></label>
          <label><input type="radio" name="studyDuration" id="studyContinuous"><span>∞ 无限迭代</span></label>
        </div>
        <div class="study-limits">
          <label>最多轮数<input id="studyRounds" type="number" min="1" value="4" list="studyRoundChoices" required></label>
          <label>每轮张数<input id="studyBatch" type="number" min="1" max="50" value="1" list="studyBatchChoices" required></label>
          <label title="0 点只允许零点报价">点数上限<input id="studyBudget" type="number" min="0" max="99999" value="100" required></label>
          <label title="连续多少轮没有提高就停止；填 0 不提前停">无提升停轮<input id="studyPatience" type="number" min="0" value="2" required></label>
        </div>
        <datalist id="studyBatchChoices"><option value="1"><option value="2"><option value="4"><option value="8"><option value="16"><option value="32"><option value="50"></datalist>
        <datalist id="studyRoundChoices"><option value="2"><option value="4"><option value="10"><option value="20"><option value="50"><option value="100"></datalist>
        <div class="study-actions">
          <button id="studyAutoStart" class="primary" type="button" aria-describedby="studyPlanSummary studyAccountTip">开始自动迭代</button>
          <button type="button" id="studyPause" hidden>暂停</button><button id="studyStop" type="button" hidden title="其他研究任务继续运行">停止当前任务</button>
        </div>
      </div>
      <div class="study-plan"><span id="studyPlanSummary" role="status"></span><small id="studyLimitHelp"></small></div>
    </section>
    <div class="study-main">
      <section class="study-source">
        <div class="study-pair">
          <figure><figcaption id="studyTitle">目标示例</figcaption><img id="studySample" alt="目标示例" hidden></figure>
          <figure><select id="studyResult" aria-label="选择实际生成结果" title="L2、原综合研究和自动实验可对照这张实图；L1 单次直推不带试图"></select><img id="studyGenerated" alt="生成结果" hidden><span id="studyNoResult">试生成后可对照画面</span></figure>
        </div>
        <div class="study-direction" id="studyDirection">
          <div class="study-direction-head">
            <strong>调整方向</strong>
            <button type="button" class="quiet" id="studySavedOpen" aria-controls="studySavedPicker" aria-expanded="false">＋ 画师串收藏</button>
            <button id="studySteer" type="button" class="primary" hidden>应用到下一轮</button>
          </div>
          <label id="studyDirectLine">L1 对话指令
            <input type="text" id="studyDirectCommand" maxlength="2000" aria-describedby="studyCommandIssue" value="给我反推novelai5这个图丝袜材质皮肤等画风给我完整提示词">
            <small class="study-issue" id="studyCommandIssue" role="status"></small>
          </label>
          <textarea id="studyGoal" rows="2" maxlength="2000" placeholder="例：保留原图的构图，用参考 1 的柔光和参考 2 的布料质感，不改变服装颜色。" aria-label="反推方向"></textarea>
          <div id="studySavedDrop">拖画师串到这里，或点卡片加入方向</div>
          <div id="studySavedChosen"></div>
          <small class="study-issue" id="studyReferenceIssue" role="status"></small>
          <small id="studySteerStatus" role="status"></small>
        </div>
        <small id="studyFlowHelp"></small>
        <div class="study-search-modes" id="studySearchModes">
          <label class="study-site"><input id="studyMaterialResearch" type="checkbox" checked> <span id="studyMaterialLabel">综合材质研究</span></label>
          <label class="study-site"><input id="studyOnline" type="checkbox" checked> 法典全库联网</label>
          <label class="study-site" id="studyRestrictedLine"><input id="studyRestricted" type="checkbox" checked> 含受限分类画风</label>
        </div>
        <small id="studySiteHelp">参考 V5 和其他非 V4.5 来源，仅取画风。AI 自选检索词、候选串和例图数量，附图越多用量可能越高。例图、目标图、试图和相关提示词发给模型，目标图不传法典。关闭联网只查收藏。研究一次调用两次 AI，不生图。</small>
        <small id="studyCodexInfo" hidden>本机 Codex 使用独立 CLI 请求，不是网页 Chat 或 Work，不读当前聊天。模型与额度以账号为准。</small>
        <small id="studyAgyInfo" hidden>本机 Antigravity 使用 Google 订阅额度，独立看图，不读当前聊天。NovelAI 负责出图。</small>
        <label class="study-site"><input id="studyClean" type="checkbox"> 试图只用研究词与锁定内容（不带旧角色变量、未锁定词块和精确参考）</label>
      </section>
      <section id="studySavedPicker" class="study-report" aria-label="画师串收藏" hidden>
        <div class="study-direction-head"><strong>画师串收藏</strong>
          <button type="button" class="quiet" id="studySavedBack" hidden>← 返回列表</button>
          <button type="button" id="studySavedClose">返回成果</button>
        </div>
        <div id="studySavedFilters">
          <select id="studySavedScope" aria-label="收藏来源">
            <option value="all">全部收藏</option><option value="site">网站已存</option><option value="picture">有例图</option>
          </select>
          <input type="search" id="studySavedQuery" placeholder="搜索名称、提示词、分区" aria-label="搜索画师串收藏">
        </div>
        <div id="studySavedList"></div>
        <div id="studySavedPreview" hidden></div>
      </section>
      <section class="study-report" id="studyReportPane">
        <div class="study-versions"><label>当前版本<select id="reverseResearchVersions" title="下一轮从这个版本继续优化"></select></label><label>版本对照<select id="studyCompare" title="仅切换历史版本对照，不影响 AI 逐张对照目标图评分"></select></label><button type="button" class="quiet" id="studyFollow" hidden>跟随最新</button></div>
        <div class="study-ab">
          <label><input id="studySameSeed" type="checkbox"> 同种子对照</label>
          <input id="studySeed" type="number" min="0" max="4294967295" step="1" aria-label="试图种子" aria-describedby="studySeedTip" hidden>
          <small id="studySeedTip">切换版本，分别试生成</small>
        </div>
        <details id="studyActual" hidden><summary>这张成果的实际生图词</summary><div></div></details>
        <div id="studyReport"></div>
        <details id="studyReading"><summary>如何对照和使用结果</summary>
          <p>L1 直接输出完整正负词，不查网站，不自动重排或限制权重。L2 先写初稿，再参考收藏和检索结果校对，最后提取复用词。L3 原综合研究保留分项检索和调权。所有档位都可选择有限或无限迭代。单张与自动迭代都先确认费用。</p>
          <p>点选或拖入收藏，可按编号指定参考方向。所选例图和已保存的正负面、角色提示词会发送给所选模型。运行时点「应用到下一轮」提交，后一次替换前一次。新方向生效后重新累计无提升轮数，不增加总轮数或点数上限。</p>
          <p>同种子对照：在同一任务下切换反推方式创建版本，勾选后分别试生成。共用起始参数与种子，仍需逐次确认费用。比较自动实验的两个版本时，点击种子评分可查看该对实图。AI 的风格判断与参数建议不代表原始设置。</p>
          <p>综合研究分开检索整体画风和可见的丝袜、衣料、皮肤。只加载 AI 需要的例图，索引不命中时补选不同画风供对照。检索不等于采用，实际配比见「画师串」。材质分仅诊断弱项，不重复计入总分。</p>
          <p>原综合研究按目标图可见细节分配材质词。可只用主串，联网时由 AI 按实际差异决定辅助串数量，按来源权重缩放。只查收藏时仍最多两组辅助串。自动迭代保留画稿的模型、尺寸、步数和采样设置，仅原综合研究可在起始 Guidance 上下 0.5 内调整；勾选同种子对照时固定起始值。每轮重复使用同组种子便于对照。</p>
          <p>「当前版本」决定启动时从哪版继续。「版本对照」用于并排看历史版本。自动迭代会逐张对照目标图评分；手动切换只影响查看，点击「跟随最新」回到当前试图。</p>
          <p>「复制提示词」不改画稿。「预览填入」确认后才写入。「试生成 1 张」用当前版本和生图设置出图，需另行确认报价。</p>
          <p>点「＋ 新任务」可用同一示例对比不同模型；导入另一张图会切入对应标签。切换或返回主界面不会中断。分析和评分可并行，同账号出图逐张排队。暂停、继续、停止只作用于当前任务。每批成果独立保存；分类变更时另建专属目录。</p>
          <p>自动迭代时，每张按构图、主体、画风和光色评分。分数是 AI 的判断，不是相似率。「最佳」指当前示例可用的历史最高分。</p>
        </details>
        <div class="study-actions"><button type="button" id="studyBest" hidden>最佳</button><button type="button" id="studyBestApply" hidden title="按当前示例的历史最高分预览，不自动改稿">预览填入最佳</button><button type="button" id="studyCopy" class="quiet">复制提示词</button><button type="button" id="studyApply" class="quiet">预览填入</button><button type="button" id="studyTrial" class="accent-btn">试生成 1 张</button></div>
      </section>
    </div><div id="studyProgress" hidden><progress aria-label="已评分张数"></progress><span></span></div>
    <div id="studyStatus" role="status"></div>
    <button type="button" id="studyViewSaved" class="quiet" hidden>查看已保存成果</button>`;
  const elements=new Map([...panel.querySelectorAll('[id]')].map(el=>[el.id,el]));
  const $=id=>elements.get(id);
  context.scrollers=[dialog,...panel.querySelectorAll('.study-source,.study-report,#studyReport,#studySavedList,#studySavedPreview')];
  const versions=$('reverseResearchVersions'),compare=$('studyCompare'),result=$('studyResult'),run=$('reverseResearchRun');
  const unlimited=$('studyContinuous');
  let execution=null;
  const currentJob=()=>execution&&!execution.done?execution:null;
  let book=null,busy=false,selectionRevision=0;
  const validResults=new Set();
  const byNumber=value=>book?.versions.find(v=>v.number===Number(value));
  const current=()=>byNumber(versions.value);
  const active=()=>book&&book.image_id===context.image_id;
  const status=(text,error=false)=>{
    const el=$('studyStatus');el.textContent=text;el.classList.toggle('error',error);
    context.tab.title=context.title+(text?' · '+text:'');
    context.tab.classList.toggle('error',error);
  };
  const chatDirect=()=>$('studyStrategy').value==='free';
  const freeMode=()=>chatDirect()||$('studyStrategy').value==='legacy';
  const chosen=new Map(),goal=$('studyGoal'),picker=$('studySavedPicker'),notice=$('studySteerStatus');
  const scope=$('studySavedScope'),list=$('studySavedList'),previewBox=$('studySavedPreview');
  const fromWebsite=item=>!!(item.source_key||item.source||item.source_codex);
  let saved=[],fetchSeq=0;
  function referenceIssue(){
    let number=0;
    for(const item of chosen.values()){
      const label='参考 '+(++number)+'「'+artistLabel(item)+'」';
      if(item.deleted)return label+'已失效，请移除该参考';
      if(!item.has_example&&item.thumb)return label+'例图文件缺失，请重新保存例图或移除该参考';
      if(!$('studyRestricted').checked&&(item.source_restricted||['v5_adult','v5_r18g'].includes(item.category)||item.source_codex==='suozhang_nai5_r18'))
        return label+'属于受限分类，'+(currentJob()?'运行中范围已锁定，请移除该参考或结束后调整范围':'请移除该参考或开启受限分类画风');
    }
    return '';
  }
  function toggleReference(item){
    if(goal.disabled)return;
    if(chosen.has(item.id))chosen.delete(item.id);else chosen.set(item.id,item);
    drawChosen();
  }
  function attachStyle(b,item){
    b.type='button';b.className='quiet';b.draggable=true;
    b.dataset.style=item.id;b.setAttribute('aria-pressed',String(chosen.has(item.id)));
    b.onclick=()=>toggleReference(item);
    b.ondragstart=e=>{
      e.dataTransfer.effectAllowed='copy';e.dataTransfer.setData(ARTIST_DRAG_MIME,item.id);
      drop.classList.add('is-dragging');
    };
    b.ondragend=()=>drop.classList.remove('is-dragging');
  }
  function showList(){
    previewBox.replaceChildren();previewBox.hidden=$('studySavedBack').hidden=true;
    list.hidden=$('studySavedFilters').hidden=false;
  }
  $('studySavedBack').onclick=showList;
  async function inspectStyle(item){
    list.hidden=$('studySavedFilters').hidden=true;
    previewBox.hidden=$('studySavedBack').hidden=false;
    previewBox.replaceChildren();
    const pick=entry(previewBox,'button',artistLabel(item));attachStyle(pick,item);
    const img=item.has_example?entry(pick,'img',''):null;
    if(img){img.alt=artistLabel(item);img.draggable=false;if(item.thumb)img.src=item.thumb;}
    entry(pick,'span','点击添加或移除 · 可直接拖入方向');
    const bundle=artistReference(item);
    if(item.site_match==='ambiguous'||item.site_match==='missing')entry(previewBox,'small','网站补全已失效，仅使用本地内容。');
    if(bundle){
      for(const [i,owner] of [bundle,...bundle.characters].entries()){
        entry(previewBox,'strong',i?'角色 '+i+' · '+owner.name:'画面');
        entry(previewBox,'p','正面：'+owner.positive);
        entry(previewBox,'p','负面：'+owner.negative);
      }
    }else entry(previewBox,'p',item.text);
    if(img){
      try{img.src=await api.artist_style_example(item.id);}
      catch(error){entry(pick,'small',error.message);}
    }
  }
  function directionChanged(){
    notice.classList.remove('error');
    notice.textContent=(currentJob()?'修改尚未提交。点「应用到下一轮」后生效。':'')+
      (chosen.size?'已选 '+chosen.size+' 项。例图与保存的提示词将发送给所选模型，可能增加用量。':'');
  }
  function drawChosen(){
    const host=$('studySavedChosen');host.replaceChildren();
    let n=0;
    for(const item of chosen.values()){
      const chip=entry(host,'button','');chip.type='button';chip.className='quiet';
      const label=artistLabel(item);
      if(item.thumb){const img=entry(chip,'img','');img.src=item.thumb;img.alt='';}
      entry(chip,'span',(++n)+' · '+label);
      entry(chip,'small',item.has_example?'图＋词':'仅词');
      entry(chip,'b','×');
      chip.title='移除参考：'+label+'\n'+artistCopyText(item);
      chip.onclick=()=>toggleReference(item);
    }
    for(const b of picker.querySelectorAll('[data-style]'))b.setAttribute('aria-pressed',String(chosen.has(b.dataset.style)));
    directionChanged();controls();
  }
  function drawSaved(){
    const host=$('studySavedList'),query=$('studySavedQuery').value.trim().toLowerCase();
    host.replaceChildren();
    const rows=saved.filter(item=>{
      const match=scope.value==='all'||(scope.value==='site'?fromWebsite(item):
        scope.value==='picture'?item.has_example:item.category===scope.value);
      return match&&(!query||artistSearchText(item).includes(query)||item.sectionLabel.toLowerCase().includes(query));
    });
    if(!rows.length)entry(host,'small',saved.length?'没有匹配的收藏，试试「全部收藏」':'还没有收藏，请先在画师串面板保存。');
    let cursor=0;
    function more(){
      for(const item of rows.slice(cursor,cursor+36)){
        const card=entry(host,'article','');
        const b=entry(card,'button','');attachStyle(b,item);
        if(item.thumb){const img=entry(b,'img','');img.src=item.thumb;img.alt='';img.draggable=false;img.loading='lazy';}
        else entry(b,'small','仅文字');
        entry(b,'span',artistLabel(item));b.title=artistCopyText(item);
        const detail=entry(card,'button',(fromWebsite(item)?'网站 · ':'')+(item.has_example?'放大看图和词':'查看提示词'));
        detail.type='button';detail.className='quiet study-inspect';detail.onclick=()=>inspectStyle(item);
      }
      cursor+=36;
      if(cursor<rows.length){
        const next=entry(host,'button','显示更多');next.type='button';next.onclick=()=>{next.remove();more();};
      }
    }
    more();
  }
  $('studySavedQuery').oninput=scope.onchange=drawSaved;
  function closeStyles(){
    ++fetchSeq;
    picker.hidden=true;$('studyReportPane').hidden=false;
    for(const id of ['studySavedSite','studySavedOpen'])$(id).setAttribute('aria-expanded','false');
    showList();list.replaceChildren();saved=[];controls();
  }
  async function openStyles(view){
    if(!picker.hidden&&scope.value===view){closeStyles();return;}
    const seq=++fetchSeq;
    picker.hidden=false;$('studyReportPane').hidden=true;
    for(const id of ['studySavedSite','studySavedOpen'])$(id).setAttribute('aria-expanded','true');
    showList();saved=[];controls();scope.value=view;$('studySavedQuery').value='';
    list.textContent='正在读取本机收藏…';
    $('studySavedQuery').focus({preventScroll:true});
    if(visible()){
      panel.querySelector('.study-source').scrollTop=0;
      drop.scrollIntoView({block:'nearest'});
    }
    try{
      const [items,categories]=await Promise.all([api.artist_styles(),api.artist_categories()]);
      if(seq!==fetchSeq)return;
      const names=new Map(categories.map(c=>[c.id,c.label]));
      while(scope.options.length>3)scope.remove(3);
      const available=new Set(items.map(i=>i.category));
      for(const [id,name] of names)if(available.has(id))scope.add(new Option(name,id));
      saved=items.map(item=>({...item,sectionLabel:names.get(item.category)||''}));
      if(chosen.size){
        const availableById=new Map(saved.map(item=>[item.id,item]));
        for(const [id,item] of chosen)chosen.set(id,availableById.get(id)??{...item,deleted:true});
        drawChosen();
      }
      drawSaved();
    }catch(error){if(seq===fetchSeq)list.textContent=error.message;}
  }
  $('studySavedOpen').onclick=()=>openStyles('all');
  $('studySavedSite').onclick=()=>openStyles('site');
  $('studySavedClose').onclick=closeStyles;
  const drop=$('studyDirection');
  drop.ondragover=e=>{
    if(![...e.dataTransfer.types].includes(ARTIST_DRAG_MIME))return;
    e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='copy';
  };
  drop.ondrop=e=>{
    const id=e.dataTransfer.getData(ARTIST_DRAG_MIME);
    if(!id)return;
    e.preventDefault();e.stopPropagation();
    drop.classList.remove('is-dragging');
    if(goal.disabled)return;
    const item=saved.find(row=>row.id===id);
    if(item){chosen.set(id,item);drawChosen();}
  };
  goal.oninput=directionChanged;
  async function submitDirection(job,text,ids){
    try{
      const receipt=await api.reverse_auto_steer(job.id,text,ids);
      if(currentJob()!==job||job.stopped)return false;
      job.steered=receipt.round;
      notice.classList.remove('error');
      notice.textContent='第 '+receipt.round+' 轮起采用 · '+ids.length+' 项参考。任务提前结束时不追加轮次。';
      if(text!==goal.value.trim()||JSON.stringify(ids)!==JSON.stringify([...chosen.keys()]))directionChanged();
      return true;
    }catch(error){
      if(currentJob()===job&&!job.stopped){
        notice.classList.add('error');
        notice.textContent='方向提交失败：'+error.message+(job.paused?'。仍保持暂停。':job.pauseRequested?'。仍将在当前步骤完成后暂停。':'');
      }
      return false;
    }
  }
  $('studySteer').onclick=async()=>{
    const job=currentJob();
    if(!job||job.stopped||job.steering||referenceIssue())return;
    notice.classList.remove('error');notice.textContent='正在提交方向…';
    job.steering=submitDirection(job,goal.value.trim(),[...chosen.keys()]);
    controls();jobControls();
    await job.steering;
    job.steering=null;
    if(currentJob()===job){controls();jobControls();}
  };
  const studySeed=$('studySeed');
  $('studySameSeed').onchange=()=>{
    const on=$('studySameSeed').checked;
    studySeed.hidden=!on;
    if(on&&studySeed.value===''){
      const s=context.draft.seed;
      studySeed.value=String(s).trim()===''?crypto.getRandomValues(new Uint32Array(1))[0]:Number(s)>>>0;
    }
    controls();
  };
  studySeed.oninput=$('studyDirectCommand').oninput=$('studyRestricted').onchange=controls;
  function initialSeed(base){
    if(!$('studySameSeed').checked)return String(base.seed).trim()===''?crypto.getRandomValues(new Uint32Array(1))[0]:Number(base.seed)>>>0;
    if(invalidNumber(studySeed))throw new Error('对照种子须为 0–4294967295 的整数');
    return studySeed.valueAsNumber;
  }
  const connected=()=>document.getElementById('accountBtn').classList.contains('connected');
  function modelIssue(){
    if(!readyModel)return '请先选好看图模型和档位';
    const name=custom.hidden?model.selectedOptions[0].textContent:'';
    return chatDirect()&&/(^|[^a-z0-9])work([^a-z0-9]|$)/i.test(readyModel.model+' '+name)?
      'L1 对话直推不支持 Work，请切换到 L2、原自由反推或其他看图模型。':'';
  }
  function commandIssue(){
    return chatDirect()&&!$('studyDirectCommand').value.trim()?'请填写 L1 对话指令':'';
  }
  function invalidNumber(field){
    const n=field.valueAsNumber;
    return !Number.isSafeInteger(n)||n<Number(field.min)||(field.max!==''&&n>Number(field.max));
  }
  function controls(){
    const has=!!current();
    const running=!!currentJob();
    const command=commandIssue(),modelError=modelIssue(),reference=referenceIssue();
    const offline=!connected(),badSeed=$('studySameSeed').checked&&invalidNumber(studySeed);
    const planError=explainPlan(),budget=$('studyBudget'),badBudget=invalidNumber(budget);
    $('studyModelIssue').textContent=readyModel?modelError:'';
    model.setAttribute('aria-invalid',String(!!readyModel&&!!modelError));
    $('studyCommandIssue').textContent=command;
    $('studyDirectCommand').setAttribute('aria-invalid',String(!!command));
    $('studyReferenceIssue').textContent=reference;
    $('studyAccountTip').textContent=offline?'未连接 NovelAI，生图前请先连接。仍可只反推一次。':'';
    studySeed.setAttribute('aria-invalid',String(badSeed));
    $('studySeedTip').classList.toggle('error',badSeed);
    $('studySeedTip').textContent=badSeed?'对照种子须为 0–4294967295 的整数':$('studySameSeed').checked?
      '试图共用此种子和起始参数，自动批次从此种子递增':'切换版本，分别试生成';
    run.disabled=busy||running||!book||book.example_missing||!!(modelError||command||reference);
    $('studyAutoOne').disabled=run.disabled||offline||badSeed||badBudget;
    $('studyAutoStart').disabled=run.disabled||offline||badSeed||!!planError;
    const singleBudget=badBudget?(unlimited.checked?'单张上限无效，请切回有限轮数调整点数上限':'单张上限须为 0–99999 的整数'):
      '单张上限 '+budget.valueAsNumber+' 点';
    $('studySingleBudget').textContent=singleBudget;
    $('studySingleBudget').classList.toggle('error',badBudget);
    $('studyAutoOne').title='只生成 1 张，不受每轮张数影响，沿用有限模式预算。'+singleBudget;
    $('studyAutoStart').textContent=unlimited.checked?'开始无限迭代':'开始自动迭代';
    $('studyAutomation').classList.toggle('is-infinite',unlimited.checked);
    $('studyStrategy').disabled=busy||running;
    $('studySameSeed').disabled=$('studySeed').disabled=busy||running||!context.draft;
    $('studyDirectLine').hidden=!chatDirect();
    $('studyDirectCommand').disabled=busy||running;
    $('studyGoal').disabled=(busy&&!running)||!!currentJob()?.single;
    $('studySavedSite').disabled=$('studySavedOpen').disabled=goal.disabled;
    $('studySavedSite').textContent='网站画师串'+(chosen.size?' · 已选 '+chosen.size:' · 已收藏');
    $('studyRestrictedLine').hidden=freeMode()&&!chosen.size&&picker.hidden;
    $('studySteer').hidden=!running||currentJob().single;
    $('studySteer').disabled=!!(currentJob()?.stopped||currentJob()?.steering||reference);
    $('studySearchModes').hidden=freeMode()&&$('studyRestrictedLine').hidden;
    $('studySiteHelp').hidden=$('studyMaterialResearch').parentElement.hidden=$('studyOnline').parentElement.hidden=freeMode();
    $('studyMaterialLabel').textContent=$('studyStrategy').value==='assisted'?'扩展材质检索':'综合材质研究';
    $('studyFlowHelp').textContent=freeMode()?'直推只参考目标、方向和你选的资料，不自动检索。可只反推、生成 1 张或连续迭代。':
      $('studyStrategy').value==='assisted'?'先看原图完成初稿，再参考试图和候选自由校对，最后才提取画风、材质与光照。':'沿用原流程：先分析检索，再按分项规则生成和调权。';
    for(const field of panel.querySelectorAll('#studyProvider,#studyModel,#studyRefresh,#studyCustom,.study-options select,#studyClean,#studyFinite,#studyContinuous,#studyBatch'))field.disabled=busy||running;
    for(const id of ['studyRounds','studyBudget','studyPatience'])$(id).disabled=busy||running||unlimited.checked;
    const best=book&&bestVersion();
    $('studyBest').hidden=!best;$('studyBest').disabled=busy;
    $('studyBestApply').hidden=!best;$('studyBestApply').disabled=busy;
    if(best)$('studyBest').textContent='历史最佳 V'+best.version+' · '+best.score+' 分';
    $('studyRunCost').textContent='消耗 '+(freeMode()?1:2)+' 次 AI 用量，不生图';
    run.title=command||modelError||reference||$('studyRunCost').textContent;
    $('studyFollow').hidden=!running||currentJob().follow;
    $('studyFollow').disabled=busy;
    $('studyCopy').disabled=$('studyApply').disabled=busy||!has;
    $('studyTrial').disabled=busy||!has||offline||badSeed;
    $('studyViewSaved').hidden=!execution?.scoreFailed||execution.example!==book?.example_id;
    $('studyViewSaved').disabled=busy;
    for(const id of ['studyOnline','studyMaterialResearch','studyRestricted'])$(id).disabled=busy||running;
    $('studyImport').disabled=busy;
    context.canCopy=!!book&&!book.example_missing;
    context.busy=busy;
    desk.refresh();
    versions.disabled=busy||!book?.versions.length;
    compare.disabled=busy||!has||book.versions.length<2;
    result.disabled=busy||!book?.results.length;
  }
  const perform=fn=>async()=>{
    if(busy)return;
    busy=true;controls();jobControls();
    try{await fn();}
    catch(error){
      status(error.message||String(error),true);
      if(!visible())toast(context.label+' · '+(error.message||String(error)),true);
    }
    finally{
      busy=false;controls();jobControls();
      if(execution?.finishView)void execution.finishView();
      else void updateComparison();
    }
  };
  function entry(host,tag,text){
    const el=document.createElement(tag);el.textContent=text;host.append(el);return el;
  }
  const trackNames={style:'整体画风',hosiery:'丝袜',fabric:'衣料',skin:'皮肤'};
  function researchBreakdown(host,v){
    const plan=v.reference_plan;
    if(plan){
      const info=entry(host,'details','');
      info.open=plan.used<plan.requested||plan.unavailable.length>0;
      info.className='study-reference';
      entry(info,'summary','联网参考 · AI 计划 '+plan.requested+' 张 · 实际 '+plan.used+' 张');
      entry(info,'p',plan.reason);
      if(plan.candidate_count!==undefined)entry(info,'p','画师串 · 计划比较 '+plan.candidate_count+' 组 · 实际 '+v.candidates.length+' 组'+(v.draft_prompt?' · 以成稿中的实际用词为准':' · 采用 '+v.artist_mix.length+' 组'));
      if(plan.compressed)entry(info,'p','按容量压缩了 '+plan.compressed+' 张网站例图，目标和试图不变。');
      if(plan.catalogs.length)entry(info,'small','目录：'+plan.catalogs.join(' / '));
      entry(info,'br','');
      entry(info,'small','遍历 '+plan.catalogs.length+' 个目录 · '+plan.scanned+' 条 · 可用画师串 '+plan.eligible+' 组 · 文字匹配 '+plan.matched+' 组');
      const explored=v.candidates.filter(c=>c.explore&&c.reference_image).length;
      if(explored)entry(info,'p','文字匹配不足，补看 '+explored+' 张不同画风的例图。');
      if(plan.size_limited)entry(info,'p','目标、试图与例图合计受 32 MB 附图容量限制。');
      if(plan.unavailable.length){
        const issues=entry(info,'details','');
        entry(issues,'summary','未读取 '+plan.unavailable.length+' 项 · 展开原因');
        for(const reason of plan.unavailable)entry(issues,'p',reason);
      }
      if(plan.used<plan.requested&&!plan.size_limited)entry(info,'p','仅使用当前可读取、去重后的候选。');
    }
    if(!v.material_tracks)return;
    const box=entry(host,'details','');
    box.className='study-fusion';
    entry(box,'summary','分项检索与融合'+(v.material_focus?' · 本轮重点：'+trackNames[v.material_focus]:''));
    for(const [key,track] of Object.entries(v.material_tracks)){
      const indices=v.candidates.flatMap((c,i)=>c.domains[key]?[i+1]:[]);
      entry(box,'strong',trackNames[key]+' · '+(indices.length?'候选 '+indices.join('、'):'无直接命中'));
      entry(box,'p',track.plan);
      entry(box,'small','检索词：'+track.keywords.join(' / '));
    }
    if(v.prompt_adjustments.length){
      const audit=entry(host,'details','');
      entry(audit,'summary','正负词与权重校对 · '+v.prompt_adjustments.length+' 项');
      for(const note of v.prompt_adjustments)entry(audit,'p',note);
    }
  }
  function reviewBreakdown(host,v,review){
    if(!review.prompt_feedback)return;
    const breakdown=entry(host,'details','');
    const scores=Object.entries(review.material_scores||{});
    const line=entry(breakdown,'summary','画面与角色复盘');
    for(const [key,row] of scores){
      const tag=entry(line,'span',trackNames[key]+' '+row.score);
      tag.className='study-mark'+(key===review.focus?' focus':'');
    }
    for(const [key,row] of scores)entry(breakdown,'p',trackNames[key]+' '+row.score+'/100 · '+row.fix);
    for(const [i,owner] of [v.prompt,...v.prompt.characters].entries()){
      const row=review.prompt_feedback[i?'role_'+i:'scene'];
      entry(breakdown,'strong',i?'角色 '+i+' · '+owner.name:'画面');
      entry(breakdown,'p','正面：'+row.positive);
      entry(breakdown,'p','负面：'+row.negative);
    }
  }
  const edits=new Map();
  function editNotice(v){
    return v&&edits.has(book.example_id+'@'+v.number)?'当前使用已保存 V'+v.number+'，修改尚未另存。':'';
  }
  function promptAudit(bundle){
    const notes=[];
    for(const owner of [bundle,...bundle.characters]){
      const label=owner===bundle?'画面':owner.name;
      for(const [key,side] of [['positive','正面'],['negative','负面']]){
        let open=false;
        for(const token of owner[key].matchAll(/([+-]?(?:\d+\.?\d*|\.\d+))?::/g)){
          if(open===!!token[1]){notes.push(label+side+'：检查权重起止');break;}
          open=!open;
        }
        if(open)notes.push(label+side+'：可能缺少结尾 ::');
      }
      const tags=value=>value.split(/[,，\n]/).map(t=>t.replace(/(?:[+-]?(?:\d+\.?\d*|\.\d+))?::/g,'').trim().toLowerCase()).filter(Boolean);
      const positive=new Set(tags(owner.positive));
      const both=tags(owner.negative).filter(t=>positive.has(t));
      if(both.length)notes.push(label+' 正负面可能冲突：'+both.join('、'));
    }
    return [...new Set(notes)].join('；');
  }
  function promptWorkbench(host,v){
    const label=v.direct_command?'L1 对话直推':v.direct?'原自由反推':v.edited?'手动微调':v.draft_prompt?'L2 深度反推':'原综合研究';
    const box=entry(host,'section','');box.className='study-workbench';
    const head=entry(box,'div','');head.className='study-direction-head';
    entry(head,'strong',label+' · V'+v.number);
    function button(parent,text,fn){
      const b=entry(parent,'button',text);b.className='quiet';b.type='button';b.onclick=fn;return b;
    }
    const warning=entry(box,'p',editNotice(v));
    warning.className='study-edit-warning';warning.setAttribute('role','status');
    const edit=entry(box,'details','');edit.className='study-editor';
    const summary=entry(edit,'summary','编辑提示词 · 另存新版本');
    const fieldBox=entry(edit,'div',''),audit=entry(edit,'p','');
    audit.className='study-audit';audit.setAttribute('role','status');
    const ownerKey=book.example_id+'@'+v.number;
    function rememberEdit(bundle){
      const revision=(edits.get(ownerKey)?.revision??0)+1;
      edits.set(ownerKey,{bundle,revision});
      if(revision!==1)return;
      summary.textContent='继续编辑 · 有未保存的修改';
      warning.textContent=editNotice(v);
      jobControls();
    }
    function startEdit(source){
      const bundle=clone(source);
      rememberEdit(bundle);renderEdit(bundle);
      edit.open=true;
    }
    function renderEdit(bundle){
      fieldBox.replaceChildren();
      function refresh(){audit.textContent=promptAudit(bundle);audit.hidden=!audit.textContent;}
      for(const [i,owner] of [bundle,...bundle.characters].entries()){
        const label=i?'角色 '+i+' · '+owner.name:'画面';
        for(const side of ['positive','negative']){
          const title=label+(side==='positive'?'正面':'负面');
          const field=entry(fieldBox,'label',title);
          const input=entry(field,'textarea','');input.value=owner[side];input.rows=i?3:5;
          input.setAttribute('aria-label',title);input.dataset.side=side;
          input.oninput=()=>{owner[side]=input.value;rememberEdit(bundle);refresh();};
        }
      }
      refresh();
    }
    edit.ontoggle=()=>{if(edit.open&&!fieldBox.children.length)renderEdit(edits.get(ownerKey)?.bundle||clone(v.prompt));};
    const foot=entry(edit,'div','');foot.className='study-direction-head';
    const saveNote=entry(edit,'small','运行中另存不会替换当前任务迭代基准。');
    saveNote.className='study-save-note';saveNote.hidden=!currentJob();
    button(foot,'恢复本版原词',()=>startEdit(v.prompt));
    button(foot,'另存为新版本',perform(async()=>{
      const pending=edits.get(ownerKey),revision=pending?.revision;
      const bundle=clone(pending?.bundle||v.prompt);
      if(!bundle.positive.trim())throw new Error('画面正面不能为空');
      const job=currentJob();
      if(job)job.follow=false;
      const baselineNote=job?'另存不会替换当前任务迭代基准。':'';
      const saved=await api.reverse_research_edit(book.image_id,book.example_id,v.number,bundle,context.id);
      if(edits.get(ownerKey)?.revision!==revision){
        // 不重建正在输入的编辑器，也不把后续修改挪到新分支。
        cacheVersion(saved);
        status('已另存为 V'+saved.number+'。等待期间的修改仍保留在 V'+v.number+'，尚未保存。'+baselineNote);
        return;
      }
      edits.delete(ownerKey);await load(saved.number);
      status('已另存为 V'+saved.number+'，原版和画稿未改。'+baselineNote);
    })).className='primary study-save-edit';
    if(edits.has(ownerKey)){summary.textContent='继续编辑 · 有未保存的修改';renderEdit(edits.get(ownerKey).bundle);}
    button(head,'复制正面',()=>copyText(v.prompt.positive));
    button(head,'复制负面',()=>copyText(v.prompt.negative));
    if(v.direct_command)entry(box,'small','指令：'+v.direct_command);
    if(v.raw_output)entry(box,'small','模型推测 · 用词和权重未经官方核验，按实图判断。');
    const issues=promptAudit(v.prompt);
    if(issues)entry(box,'p',issues+'（仅提示，未改词）').className='study-audit';
    if(v.saved_styles?.length){
      const info=entry(box,'details','');entry(info,'summary','手选参考 · '+v.saved_styles.length+' 项');
      v.saved_styles.forEach((s,i)=>entry(info,'p',(i+1)+' · '+s.name+(s.reference_image?' · 附图 '+s.reference_image:' · 仅信息')));
    }
    if(v.raw_output){
      const raw=entry(box,'details','');
      entry(raw,'summary','查看 AI 原始输出');
      entry(raw,'code',JSON.stringify(v.raw_output,null,2));
      button(raw,'复制原始输出',()=>copyText(JSON.stringify(v.raw_output,null,2)));
    }
    if(v.draft_prompt){
      const original=entry(box,'details','');
      entry(original,'summary','AI 独立初稿 · 查看与复用');entry(original,'p',v.draft_analysis);
      for(const [i,owner] of [v.draft_prompt,...v.draft_prompt.characters].entries()){
        entry(original,'strong',i?owner.name:'画面');
        entry(original,'p','正面：'+owner.positive);entry(original,'p','负面：'+owner.negative);
      }
      button(original,'复制初稿',()=>copyText(JSON.stringify(v.draft_prompt,null,2)));
      button(original,'用初稿编辑',()=>startEdit(v.draft_prompt));
    }
    if(v.modules){
      const parts=entry(box,'details','');
      entry(parts,'summary','从成稿提取 · 单独复用');
      for(const [key,name] of [['style_prompt','画风'],['material_prompt','材质'],['lighting_prompt','光照与渲染']]){
        const value=v.modules[key];if(!value)continue;
        const line=entry(parts,'div','');line.className='study-direction-head';
        entry(line,'b',name);button(line,'复制'+name,()=>copyText(value));entry(parts,'code',value);
      }
      if(v.modules.key_tags.length){
        entry(parts,'strong','核心用词与权重');
        for(const row of v.modules.key_tags)entry(parts,'p',row.tag+' · '+row.effect);
      }
      entry(parts,'strong','参数建议 · 不自动应用');entry(parts,'p',v.modules.recommended_settings);
    }
  }
  function report(){
    const v=current(),host=$('studyReport');host.replaceChildren();controls();
    if(!v){
      entry(host,'strong','从一张图开始');
      const path=entry(host,'ol','');path.className='study-welcome';
      const ready=book&&!book.example_missing;
      for(const [title,hint] of [
        [ready?'已选目标图':'先导入一张目标图',ready?'看一下左边的示例。想换一张就点「导入示例图」。':'点右上角「导入示例图」，支持 PNG、JPG 和 WebP。'],
        ['先拿一版完整提示词','选 L1 对话直推，点「只反推一次」或「反推并生成 1 张」。需要自动检索和提取复用词可选 L2。任一档都可点「网站画师串」拖入已存参考。'],
        ['各档均可连续出图','选择模型和反推方式，再设轮数、每轮张数和点数。点「开始自动迭代」，确认后才生图。每轮按相同种子顺序逐张评分。']
      ]){
        const step=entry(path,'li','');
        entry(step,'b',title);entry(step,'p',hint);
      }
      entry(host,'p','只反推一次也消耗 AI 用量，不生图。无限迭代没有累计费用上限，确认后才启动。');
      return;
    }
    entry(host,'small','V'+v.number+(v.parent?' ← V'+v.parent:'')+' · '+v.model+(v.result_id?' · 已对照实图':'')+(v.goal?' · '+v.goal:''));
    promptWorkbench(host,v);
    const peer=byNumber(compare.value);
    let matchingTrial;
    if(peer?.auto&&v.auto){
      const previous=new Map(peer.auto.reviews.filter(r=>validResults.has(r.image_id)&&Number.isInteger(r.seed)).map(r=>[r.seed,r]));
      const pairs=v.auto.reviews.filter(r=>validResults.has(r.image_id)&&previous.has(r.seed));
      const report=entry(host,'details','');report.className='study-pairs';report.open=true;
      entry(report,'summary','同种子评分 · '+pairs.length+' 对');
      let gain=0;
      for(const row of pairs){
        const before=previous.get(row.seed),delta=row.score-before.score;
        gain+=delta;
        const picked=row.image_id===result.value;
        if(picked)matchingTrial=before.image_id;
        const pair=entry(report,'button','Seed '+row.seed+' · V'+peer.number+' '+before.score+' → V'+v.number+' '+row.score+
          '（'+(delta>0?'+':'')+delta+'）'+(before.scale!==row.scale?' · Guidance 不同':''));
        pair.type='button';pair.className='quiet';pair.setAttribute('aria-pressed',String(picked));
        pair.title='查看这对实图及本版实际生图词';
        pair.onclick=()=>{if(busy)return;result.value=row.image_id;return result.onchange();};
      }
      if(!matchingTrial)entry(report,'small','当前展示的两张图没有配对。'+(pairs.length?'点击上方种子查看同种子实图。':''));
      if(pairs.length>1)entry(report,'strong','平均分差 '+(gain/pairs.length).toFixed(1)+' · 提升 '+pairs.filter(r=>r.score>previous.get(r.seed).score).length+'/'+pairs.length);
      entry(report,'small',pairs.length<2?'没有足够的共同种子判断稳定性。':'仅为 AI 评分对照，请核对模型、参数和画面差异。');
    }
    const columns=entry(host,'div','');columns.className='study-prompts';
    for(const item of [peer,v]){
      if(!item)continue;
      const block=entry(columns,'section','');entry(block,'h3','V'+item.number+' · 提示词');
      const trial=(item===peer&&matchingTrial)||(item===v&&item.trials.includes(result.value)&&result.value)||topReview(item)?.image_id||item.trials.findLast(id=>validResults.has(id));
      if(trial&&compare.value){
        const photo=entry(block,'img','');photo.alt='V'+item.number+' 对照试图';
        photo.dataset.trial=trial;photo.hidden=true;
        const review=item.auto?.reviews.find(r=>r.image_id===trial);
        if(review)entry(block,'small','Seed '+review.seed+' · '+review.score+' 分 · ');
      }
      if(item.auto)entry(block,'small','Guidance '+item.auto.scale);
      if(item.artist_mix?.length)entry(block,'p',item.artist_mix.map(m=>item.candidates[m.index-1].name+' '+m.percent+'%').join(' + '));
      for(const [i,owner] of [item.prompt,...item.prompt.characters].entries()){
        entry(block,'strong',i?'角色 '+i+' · '+owner.name:'画面');entry(block,'p','正面：'+owner.positive);
        if(owner.negative)entry(block,'p','负面：'+owner.negative).className='study-negative';
      }
    }
    if(v.folder&&v.trials.length){
      const folder=entry(host,'button','打开 '+v.folder);folder.type='button';folder.className='quiet study-folder';
      folder.dataset.folderLocation=v.folder;
      folder.onclick=()=>api.open_folder(v.folder).catch(error=>status(error.message,true));
    }
    if(v.auto){
      entry(host,'h3','自动研究 · 第 '+v.auto.round+' 轮'+(v.artist_mix?'':' · 画师 ×'+v.auto.artist_percent/100)+' · Guidance '+v.auto.scale);
      if(v.auto.base_scale!==undefined){
        const delta=Number((v.auto.scale-v.auto.base_scale).toFixed(2));
        entry(host,'small','起始 Guidance '+v.auto.base_scale+(delta?' · 本轮 '+(delta>0?'+':'')+delta:' · 本轮未调整'));
      }
      for(const review of v.auto.reviews){
        entry(host,'strong','AI 评分 '+review.score+'/100 · Seed '+review.seed);
        entry(host,'small',' · 构图 / 主体 / 画风 / 光色：'+review.marks.join(' / '));
        entry(host,'p',review.evidence+' · 下轮：'+review.fix);
        reviewBreakdown(host,v,review);
      }
    }
    researchBreakdown(host,v);
    if(!v.direct){entry(host,'h3','画面分析');entry(host,'p',v.analysis);}
    if(v.materials?.length){
      const materials=entry(host,'details','');
      materials.open=true;
      entry(materials,'summary','材质还原 · '+v.materials.length+' 处');
      for(const m of v.materials){
        const owner=m.owner?v.prompt.characters[m.owner-1].name:'画面';
        entry(materials,'strong',owner+' · '+m.part);
        entry(materials,'p',m.evidence);
        entry(materials,'code',m.tags.join(', '));
      }
    }
    if(v.direct||v.edited){
      entry(host,'small',v.rationale);
    }else{
      const match=v.candidates[v.choice-1];
      entry(host,'h3',v.draft_prompt?'初稿校对依据':match?'画师串 · '+match.source+' / '+match.name:'画师串 · 本轮未采用');
      if(v.artist_mix?.length){
        for(const [i,part] of v.artist_mix.entries()){
          const choice=v.candidates[part.index-1];
          entry(host,'small',(i?'辅助 · '+choice.source+' / '+choice.name:'主串')+' · 候选 '+part.index+' · '+part.percent+'%'+(part.substitute?' · 自动换串':''));
          entry(host,'code',part.tags);
        }
      }else if(match)entry(host,'code',match.text);
      entry(host,'p',v.rationale);
      if(v.site_comparison){entry(host,'h3','法典例图对照');entry(host,'p',v.site_comparison);}
      const details=entry(host,'details','');
      entry(details,'summary','检索依据 · '+v.candidates.length+' 组候选');
      entry(details,'p',v.keywords.join(' / '));
      for(const [i,c] of v.candidates.entries()){
        const picked=v.artist_mix?.find(m=>m.index===i+1);
        const label=(i+1)+' · '+c.source+(c.catalog?' / '+c.catalog:'')+' · '+c.name+(c.restricted?' · 受限分类':'')+
          (c.explore?' · 补样':'')+(c.reference_image?' · 已看附图 '+c.reference_image:'')+(picked?' · 已采用 '+picked.percent+'%':'');
        entry(details,'p',label+'：'+c.text);
        if(c.source_url){
          const copy=entry(details,'button','复制例图来源');copy.type='button';
          copy.onclick=()=>copyText(c.source_url);
        }
        if(c.matched_terms?.length)entry(details,'small','命中：'+c.matched_terms.join(' / '));
      }
    }
    if(!v.direct){entry(host,'h3','下轮建议');entry(host,'p',v.next_test);}
    host.scrollTop=0;
  }
  async function images(){
    const revision=++selectionRevision,source=$('studySample'),target=$('studyGenerated'),id=result.value;
    const actualBox=$('studyActual'),body=actualBox.querySelector('div'),empty=$('studyNoResult');
    for(const photo of [source,target]){
      photo.onerror=null;photo.hidden=true;photo.removeAttribute('src');delete photo.dataset.galleryId;
    }
    actualBox.hidden=true;body.replaceChildren();
    empty.hidden=false;empty.classList.remove('error');
    empty.textContent=id?'正在读取对照图…':'试生成后可对照画面';
    if(!book||book.example_missing)return;
    const trials=$('studyReport').querySelectorAll('img[data-trial]');
    const ids=new Set([book.example_id,...Array.from(trials,el=>el.dataset.trial)]);
    if(id)ids.add(id);
    let thumbs,actual;
    try{
      [thumbs,actual]=await Promise.all([
        api.gallery_previews([...ids],768),
        id?api.reverse_trial_prompt(book.image_id,book.example_id,id):null
      ]);
      if(revision!==selectionRevision)return;
      if(!thumbs[book.example_id]||(id&&!thumbs[id]))throw new Error('图片缺失，请重新选择');
    }catch(error){
      if(revision!==selectionRevision)return;
      empty.classList.add('error');empty.textContent='对照图片或实发词读取失败：'+error.message;
      return;
    }
    const failed=photo=>{
      if(revision!==selectionRevision)return;
      photo.onerror=null;photo.hidden=true;photo.removeAttribute('src');
      if(photo.dataset.trial){
        const error=document.createElement('small');error.textContent=photo.alt+'读取失败';error.className='error';
        photo.replaceWith(error);
      }else{
        empty.hidden=false;empty.classList.add('error');empty.textContent=photo.alt+'读取失败';
      }
    };
    for(const el of trials){
      const url=thumbs[el.dataset.trial];
      if(!url){failed(el);continue;}
      el.onerror=()=>failed(el);el.src=url;el.hidden=false;
    }
    source.dataset.galleryId=book.example_id;
    source.onerror=()=>failed(source);source.src=thumbs[book.example_id];source.hidden=false;
    if(id){
      target.dataset.galleryId=id;
      target.onerror=()=>failed(target);target.src=thumbs[id];target.hidden=false;
      empty.hidden=true;actualBox.hidden=false;
      if(!actual){entry(body,'p','这张图片没有实发记录。');return;}
      entry(body,'small',actual.model+' · '+actual.width+'×'+actual.height+' · Steps '+actual.steps+' · Guidance '+actual.scale+' · Seed '+actual.seed);
      for(const [i,owner] of [actual.prompt,...actual.prompt.characters].entries()){
        entry(body,'strong',i?'角色 '+i+' · '+owner.name:'画面');
        entry(body,'p','正面：'+owner.positive);
        if(owner.negative)entry(body,'p','负面：'+owner.negative);
      }
      const copy=entry(body,'button','复制实发词');copy.type='button';
      copy.onclick=()=>copyText(JSON.stringify(actual.prompt,null,2));
    }
  }
  function chooseVersion(preferred=null){
    const v=current();
    compare.replaceChildren(new Option(v?.auto?'仅对照目标图':'不对照',''));
    for(const item of book.versions)if(item!==v)compare.add(new Option('V'+item.number,String(item.number)));
    const peer=byNumber(v?.parent)||(v?.auto&&book.versions.findLast(item=>item!==v&&item.auto?.id===v.auto.id&&item.trials.some(id=>validResults.has(id))));
    if(peer)compare.value=String(peer.number);
    const trial=(v?.trials.includes(preferred)&&validResults.has(preferred)&&preferred)||
      (v&&topReview(v)?.image_id)||v?.trials.findLast(id=>validResults.has(id))||v?.result_id;
    result.value=validResults.has(trial)?trial:'';
    report();return images();
  }
  function trialLabel(v,id,title){
    if(!v)return title;
    const review=v.auto?.reviews.find(r=>r.image_id===id);
    const score=review?' · '+review.score+' 分':execution?.latest?.id!==id?'':execution.scoreFailed?' · 评分失败':
      currentJob()&&!execution.single?' · 对照评分中':'';
    return 'V'+v.number+' · 第 '+(v.trials.indexOf(id)+1)+' 张'+score+' · '+title;
  }
  async function load(number=null,preferred=null){
    const id=context.image_id;
    book=null;versions.replaceChildren(new Option('新建版本',''));
    result.replaceChildren(new Option('不对照实图',''));compare.replaceChildren();
    $('studyTitle').textContent='目标示例';
    report();await images();
    if(!id){
      status('请在普通图片区选择一张图，或导入示例图。');return;
    }
    book=await api.reverse_research_state(id);
    if(!active()){book=null;throw new Error('图片已切换，请重新打开研究');}
    // The original image retains past sessions. Take the sibling list once per open
    // so closing a different tab mid-run cannot add its versions to this task.
    const allowed=new Set(),other=new Set();
    book.versions=book.versions.filter(v=>{
      const own=v.window_id===context.id||(context.primary&&!context.siblings.has(v.window_id));
      for(const id of v.trials)(own?allowed:other).add(id);
      return own;
    });
    book.results=book.results.filter(row=>allowed.has(row.id)||(context.primary&&!other.has(row.id)));
    $('studyTitle').textContent='示例 · '+book.example_title;
    for(const item of book.versions)versions.add(new Option('V'+item.number+(item.parent?' ← V'+item.parent:''),String(item.number)));
    validResults.clear();
    const trialVersions=new Map();
    for(const v of book.versions)for(const id of v.trials)trialVersions.set(id,v);
    for(const row of book.results){
      validResults.add(row.id);
      const v=trialVersions.get(row.id);
      result.add(new Option(trialLabel(v,row.id,row.title),row.id));
    }
    if(book.versions.length)versions.value=String(number??book.versions.at(-1).number);
    await chooseVersion(preferred);
    status(book.example_missing?'原示例已删除，无法继续分析。':'',book.example_missing);
  }
  const formFields=['studyStrategy','studyDirectCommand','studyGoal','studyClean','studyRounds','studyBatch','studyBudget','studyPatience','studyOnline','studyMaterialResearch','studyRestricted','studyProvider'];
  function rememberForm(){
    const form=Object.fromEntries(formFields.map(id=>[id,$(id).type==='checkbox'?$(id).checked:$(id).value]));
    if(readyModel)form.choice={...readyModel,reasoning:readTiers(),label:$('studyProvider').selectedOptions[0].textContent,
      follow:provider.value==='assistant'&&readyModel.model===connection?.model};
    return form;
  }
  let readyModel=null;
  context.snapshot=()=>({image_id:context.image_id,title:context.title,draft:clone(context.draft),
    advanced:context.advanced,filter:clone(context.filter),localFilter:context.localFilter,form:rememberForm()});
  context.refreshControls=controls;
  context.resume=()=>{controls();void updateComparison();};
  context.init=perform(async()=>{
    context.siblings=desk.otherIds(context);
    const form=book?rememberForm():context.form||rememberForm();
    const number=current()?.number,previous=result.value;
    fillProviders(form);
    for(const id of formFields){
      const field=$(id);
      if(field.type==='checkbox')field.checked=form[id];else field.value=form[id];
    }
    $('studyFinite').checked=true;
    await Promise.all([load(number,previous),loadModels(form.choice)]);
    if(execution?.done)status(execution.message,execution.error);
  });
  $('studyClose').onclick=()=>dialog.close();
  function previewPrompt(prompt){
    if(!visible()||!previewStudyPrompt(context.image_id,prompt))
      throw new Error('请先在主界面选中本任务的原图，再预览填入');
  }
  async function generateStudyFrame(task){
    // The API rechecks the quote, account, cancellation and queue for every frame.
    if(task.cancelled)return;
    const request=newPromptCoreId();
    task.pending.add(request);
    try{
      const result=await task.generateFrame(task.job,task.maxCost,request);
      if(result.status==='retry_connection')return result;
      if(result.status==='cancelled')return;
      if(result.status==='insufficient')throw new Error('余额不足，未提交下一张');
      if(result.status==='approval_required')throw new Error('超出已确认点数，请重新确认');
      if(result.status!=='generated')throw new Error('生成结果状态异常');
      task.resultIds.push(...result.ids);
      task.folder=result.folder;
      // Keep editor refreshes out of the paid loop. Do not switch its selected comparison.
      inheritWorkspaceSendFilter(context.localFilter,result.ids);
      void refreshReversePromptResults(context.image_id,[]).catch(error=>toast('对比更新失败：'+error.message,true));
      void api.account().then(account=>{setAccount(account);scheduleCost();})
        .catch(error=>toast('图片已保存，余额刷新失败：'+error.message,true));
      void queueGalleryRefresh().catch(error=>toast('图库刷新失败：'+error.message,true));
    }finally{task.pending.delete(request);}
  }
  $('studyImport').onclick=()=>$('studyFile').click();
  $('studyFile').onchange=async()=>{
    const file=$('studyFile').files[0];$('studyFile').value='';if(!file)return;
    const stamp=desk.epoch();
    let imported=false;
    await perform(async()=>{
      if(workflowActive)throw new Error('请先返回普通图片工作区');
      if(reverseImportBusy)throw new Error('正在导入另一张示例图，请稍候');
      imported=await importReversePromptImage(file,()=>visible()&&stamp===desk.epoch());
    })();
    if(imported&&visible()&&stamp===desk.epoch())await desk.openSource();
  };
  function browse(){
    const job=currentJob();
    if(job)job.follow=false;
    controls();
  }
  // 浏览不占用提交操作的 busy 锁；后一次选择可立即取代仍在读取的对照。
  result.onchange=compare.onchange=()=>{if(busy)return;browse();report();return images();};
  versions.onchange=()=>{if(busy)return;browse();return chooseVersion();};
  $('studyFollow').onclick=perform(async()=>{
    const job=currentJob();job.follow=true;
    await load(job.latest?.version.number,job.latest?.id);
    status(job.message);
  });

  function cacheVersion(version){
    const row=byNumber(version.number);
    if(row){
      // A manual trial may have been linked to this version since the plan was read.
      const trials=[...new Set([...row.trials,...version.trials])];
      Object.assign(row,version,{trials});
      return;
    }
    book.versions.push(version);
    versions.add(new Option('V'+version.number+(version.parent?' ← V'+version.parent:''),String(version.number)));
    compare.add(new Option('V'+version.number,String(version.number)));
  }
  // Updating this tab's notebook must not redraw the user's selected version or editor.
  function cacheTrial(job){
    if(!active()||job.example!==book.example_id)return;
    const {version,id,title}=job.latest;
    if(version.auto.id!==job.id||version.window_id!==context.id)return;
    cacheVersion(version);
    if(!validResults.has(id)){
      validResults.add(id);book.results.unshift({id,title});
      result.add(new Option('',id),1);
    }
    const option=[...result.options].find(o=>o.value===id);
    option.textContent=trialLabel(version,id,title);
    controls();
    return true;
  }
  function updateComparison(){
    const job=currentJob();
    if(!job?.pendingView)return;
    if(!cacheTrial(job))return;
    if(!job.follow){job.pendingView=false;return;}
    if(busy||!visible())return;
    job.pendingView=false;
    return perform(async()=>{
      const {version,id}=job.latest;
      versions.value=String(version.number);
      await chooseVersion(id);
    })();
  }
  $('studyViewSaved').onclick=perform(async()=>{
    const {version,id}=execution.latest;
    closeStyles();
    await load(version.number,id);
    status(execution.message,true);
  });
  run.onclick=perform(async()=>{
    if(!active())throw new Error('请等待图片和模型就绪后重新选择');
    const selection=studySelection();
    const parent=current()?.number??null,source=book.image_id;
    status(freeMode()?'AI 正在看图并独立成稿…':'正在分析画面、检索画师串并优化提示词…');
    const v=await api.reverse_research_run(source,book.example_id,result.value||null,parent,$('studyGoal').value.trim(),
      !selection.direct&&$('studyOnline').checked,selection,context.filter);
    if(!visible())toast(context.label+' · 研究版本已保存到原图');
    closeStyles();await load(v.number);status('已保存 V'+v.number+'，未改动画稿。');
  });

  const provider=$('studyProvider'),model=$('studyModel'),custom=$('studyCustom'),tip=$('studyProviderTip');
  const tierFields={mode:$('studyMode'),effort:$('studyEffort'),speed:$('studySpeed')};
  const defaultTiers={mode:'default',effort:'default',speed:'default'};
  const cliDefault={id:'Codex CLI',name:'CLI 默认模型',selected:defaultTiers,modes:['default'],
    efforts_by_mode:{default:['default','low','medium','high','xhigh']},speeds:['default','fast']};
  let revision=0,connection=null,catalog=[],catalogMessage='';
  const readTiers=()=>Object.fromEntries(Object.entries(tierFields).map(([field,select])=>[field,select.value]));
  function tierLabel(field,value,pid){
    if(pid==='local_codex'){
      if(value==='persistent')return '持续思考 · Persistent';
      if(value==='default')return 'CLI 默认';
      if(value==='fast')return '快速 · 更多额度';
    }
    if(field==='speed'&&value==='flex')return '弹性 · Flex';
    if(field==='speed'&&value==='ultrafast')return '超快速 · UltraFast';
    return aiOptionLabel(field,value,pid);
  }
  function renderTiers(choice){
    const {caps,pid}=readyModel;
    for(const [field,select] of Object.entries(tierFields)){
      const items=field==='mode'?(caps.protocol==='compatible'?['default']:caps.modes):
        field==='speed'?caps.speeds:caps.efforts_by_mode[tierFields.mode.value];
      select.replaceChildren(...items.map(value=>{
        const label=field==='effort'&&value==='default'&&caps.default_effort?
          '默认 · '+aiOptionLabel('effort',caps.default_effort,pid):tierLabel(field,value,pid);
        return new Option(label,value);
      }));
      select.value=items.includes(choice[field])?choice[field]:'default';
      select.parentElement.hidden=items.length<2;
    }
    $('studyOptions').hidden=Object.values(tierFields).every(el=>el.parentElement.hidden);
    const note=$('studyOptions').hidden?'此接口未提供可切换的档位，使用接口默认。':
      model.value==='Codex CLI'?'选择具体模型可查看该模型全部档位。':
      ['max','ultra','persistent'].includes(tierFields.effort.value)||tierFields.speed.value!=='default'?'所选档位可能改变用量或费用。':'';
    tip.textContent=catalogMessage||note;
  }
  for(const field of Object.values(tierFields))field.onchange=()=>renderTiers(readTiers());
  function assistantChoice(){
    const pid=currentAI(),chat=pid==='chatgpt';
    return {pid,account:chat?chatState.active:null,model:currentAIModel(),
      catalog:(chat?chatModels:aiModelCatalog).map(({name,id,slug,image_input})=>({name,id:id||slug,image_input})),
      caps:aiOptionsReady()?{...aiOptions,selected:selectedAIOptions()}:null};
  }
  function connections(){
    return [...(aiState?.profiles||[]).map(({id,name,model})=>({key:'api:'+id,label:name+' · API',pid:id,account:null,model})),
      ...chatState.profiles.map(({id,label})=>({key:'chat:'+id,label:'ChatGPT · '+label,pid:'chatgpt',account:id,
        model:id===chatState.active?chatState.model:''}))];
  }
  function fillProviders(form){
    while(provider.options.length>3)provider.remove(3);
    for(const p of connections())provider.add(new Option(p.label,p.key));
    if(form.choice&&![...provider.options].some(o=>o.value===form.studyProvider))
      provider.add(new Option(form.choice.label+' · 已断开',form.studyProvider));
  }
  function resetModel(message){
    readyModel=null;tip.textContent=message;$('studyOptions').hidden=true;controls();
  }
  async function chooseModel(saved){
    const seq=++revision;
    custom.hidden=model.value!=='__custom__';
    const id=custom.hidden?model.value:custom.value.trim();
    model.title=id;
    resetModel(id?'正在读取档位…':catalogMessage||'选择或填写看图模型 ID');
    if(!id)return;
    const {pid,account}=connection;
    try{
      const caps=pid==='local_codex'?catalog.find(x=>x.id===id):
        connection.caps&&id===connection.model?connection.caps:await api.ai_model_options(pid,id,account);
      if(seq!==revision)return;
      if(caps.image_input===false)throw new Error('此模型不支持图片输入，请换看图模型。');
      readyModel={pid,chatgpt_profile_id:account,model:id,caps};
      const same=saved&&saved.pid===pid&&saved.chatgpt_profile_id===account&&saved.model===id;
      const follow=pid==='local_codex'&&provider.value==='assistant'&&id===connection.model&&connection.caps;
      renderTiers(same?saved.reasoning:follow?connection.caps.selected:caps.selected);
      controls();
    }catch(error){
      if(seq===revision)resetModel(error.message||String(error));
    }
  }
  async function loadModels(saved,refresh=false){
    const seq=++revision,key=provider.value;
    resetModel('正在读取模型…');catalogMessage='';custom.hidden=true;custom.value='';
    model.replaceChildren(new Option('读取中…',''));
    connection=key==='codex'?{pid:'local_codex',account:null,model:'Codex CLI'}:
      key==='local_agy'?{pid:key,account:null,model:''}:
      key==='assistant'?assistantChoice():connections().find(p=>p.key===key);
    const codex=connection?.pid==='local_codex',agy=connection?.pid==='local_agy',local=codex||agy;
    $('studyCodexInfo').hidden=!codex;
    $('studyAgyInfo').hidden=!agy;
    if(!connection||connection.pid==='chatgpt'&&!connection.account){
      model.replaceChildren(new Option('未连接',''));
      resetModel('请先在助手连接 API 或登录账号，也可以选本机 Codex 或本机 Antigravity。');return;
    }
    const {pid,account}=connection,external=!local&&pid!=='chatgpt';
    const same=saved&&saved.pid===pid&&saved.chatgpt_profile_id===account;
    const wanted=same&&!saved.follow?saved.model:connection.model;
    let rows;
    try{
      rows=codex?[cliDefault,...await api.reverse_codex_models()]:
        key==='assistant'&&!refresh&&(!agy||connection.catalog.length)?connection.catalog:
        pid==='chatgpt'?await api.chatgpt_models(account):await api.ai_models(pid);
    }catch(error){
      if(seq!==revision)return;
      catalogMessage=(error.message||String(error))+(external?'；也可以手填模型 ID。':'');
      rows=codex?[cliDefault]:[];
    }
    if(seq!==revision)return;
    if(refresh)connection.caps=null;
    catalog=rows.filter(x=>x.image_input!==false).map(x=>({...x,id:x.id||x.slug}));
    model.replaceChildren();
    for(const item of catalog){
      const name=!local&&item.name!==item.id?item.name+' · '+item.id:item.name;
      model.add(new Option(name,item.id));
    }
    const present=catalog.some(x=>x.id===wanted);
    const manual=external&&wanted&&!rows.some(x=>(x.id||x.slug)===wanted);
    if(manual)model.add(new Option(wanted+' · 自定义',wanted));
    if(external)model.add(new Option('自定义模型 ID…','__custom__'));
    if(wanted&&(present||manual))model.value=wanted;
    else if(!wanted&&(key!=='assistant'||agy)&&catalog.length)model.value=catalog[0].id;
    else if(!wanted&&external&&!catalog.length)model.value='__custom__';
    else{
      model.add(new Option('选择看图模型',''),0);model.value='';
      if(wanted&&!catalogMessage)catalogMessage='所选模型不可用或不支持看图，请重新选择。';
    }
    await chooseModel(saved);
  }
  provider.onchange=()=>loadModels(null);
  model.onchange=()=>{if(catalog.length)catalogMessage='';return chooseModel(null);};
  custom.oninput=()=>chooseModel(null);
  $('studyRefresh').onclick=()=>loadModels(rememberForm().choice,true);
  function studySelection(){
    const issue=modelIssue()||commandIssue()||referenceIssue();
    if(issue)throw new Error(issue);
    const {pid,chatgpt_profile_id,model}=readyModel;
    return {pid,chatgpt_profile_id,model,workspace_id:'image:'+book.image_id,reasoning:readTiers(),
      ...(chatDirect()?{direct_command:$('studyDirectCommand').value.trim()}:{}),
      fixed_parameters:$('studySameSeed').checked,direct:freeMode(),ai_first:$('studyStrategy').value==='assisted',generation_model:context.draft.model,saved_styles:[...chosen.keys()],
      window_id:context.id,material_research:$('studyMaterialResearch').checked,include_restricted:$('studyRestricted').checked};
  }
  function choiceLabel(selection){
    const tiers=Object.entries(selection.reasoning).filter(([,v])=>v!=='default')
      .map(([key,value])=>tierLabel(key,value,selection.pid));
    return [provider.selectedOptions[0].textContent,selection.model,...tiers].join(' · ');
  }
  function topReview(item){
    return item.auto?.reviews.filter(r=>validResults.has(r.image_id))
      .reduce((best,r)=>!best||r.score>best.score?r:best,null);
  }
  function bestVersion(){
    return book.versions.map(topReview).filter(Boolean).sort((a,b)=>b.score-a.score)[0];
  }
  $('studyBest').onclick=perform(async()=>{
    browse();versions.value=String(bestVersion().version);
    await chooseVersion();
    status('已定位历史最高分版本，未改动画稿。');
  });

  const limits=panel.querySelector('.study-limits');
  const limitFields=[...limits.querySelectorAll('input')];
  for(const field of limitFields)field.setAttribute('aria-describedby','studyPlanSummary');
  function explainPlan(){
    const batch=$('studyBatch').valueAsNumber,rounds=$('studyRounds').valueAsNumber;
    const budget=$('studyBudget').valueAsNumber,patience=$('studyPatience').valueAsNumber;
    const invalid=limitFields.filter(el=>(!unlimited.checked||el.id==='studyBatch')&&invalidNumber(el));
    const first=invalid[0];
    const summary=$('studyPlanSummary'),perRound=batch+(freeMode()?1:2),calls=rounds*perRound;
    const error=first?first.parentElement.textContent.trim()+'：请填 '+first.min+(first.max?'–'+first.max:' 或以上')+' 的整数':
      !unlimited.checked&&!Number.isSafeInteger(calls)?'计划数值过大，请减少轮数。':'';
    if(!first&&error)invalid.push($('studyRounds'));
    for(const field of limitFields)field.setAttribute('aria-invalid',String(invalid.includes(field)));
    summary.classList.toggle('error',!!error);
    summary.textContent=error||(unlimited.checked?'每轮 '+batch+' 张 · AI 每轮 '+perRound+' 次 · 无累计点数上限':
      '最多 '+(rounds*batch)+' 张 · AI 最多 '+calls+' 次 · NovelAI 上限 '+budget+' 点');
    $('studyLimitHelp').textContent=error?'请检查数字。':unlimited.checked?
      '不限轮数、总张数和无提升轮数。持续计费，手动停止、退出软件或异常时停止。AI 另计费。':
      (patience?'连续 '+patience+' 轮无提升即停，填 0 关闭早停。':'不因无提升提前停止。')+(budget===0?'仅零点报价。':'')+'AI 另计费。';
    return error;
  }
  $('studyStrategy').onchange=$('studyFinite').onchange=unlimited.onchange=controls;
  limits.addEventListener('input',controls);

  function studyBase(){
    const base=ensurePromptCores(clone(context.draft));
    alignGenerationSize(base);
    if(!$('studyClean').checked)return base;
    // Isolate the experiment on a copy. Never strip a locked core or locked chunk.
    base.precise_references=[];
    base.characters=base.characters.filter(c=>hasLockedCore(c));
    for(const owner of [base,...base.characters]){
      for(const side of ['positive','negative']){
        owner[side]='';
        if(!owner.core[side+'_locked'])owner.core[side]='';
        owner.prompt_chunks[side]=owner.prompt_chunks[side].filter(c=>c.locked);
      }
    }
    return base;
  }
  async function checkTrialReferences(base){
    const refs=preciseReferences(base).filter(ref=>ref.enabled);
    if(!refs.length)return;
    const local=await api.precise_reference_thumbnails(refs.map(ref=>ref.id));
    const missing=refs.find(ref=>!local[ref.id]);
    if(missing)throw new Error('精确参考「'+missing.name+'」文件缺失，请重新导入或移除该参考');
  }

  const pause=$('studyPause'),stop=$('studyStop');
  function jobControls(){
    const job=currentJob();
    context.running=!!job;
    const state=job?(job.stopped?'停止中':job.steering?'正在提交方向':job.paused?'已暂停':
      job.pauseRequested?'正在暂停':job.reconnecting?'等待重连':'运行中'):'';
    const badge=context.tab.querySelector('small');
    const label=job?state+' · '+job.scored+' 张':busy?'处理中':execution?.done?
      (execution.error?'异常':execution.stopped?'已停止':'已完成'):'';
    badge.textContent=[label,edits.size?'未保存':''].filter(Boolean).join(' · ');
    context.tab.classList.toggle('unsaved',edits.size>0);
    for(const note of panel.querySelectorAll('.study-save-note'))note.hidden=!job;
    context.tab.classList.toggle('running',!!job&&!job.paused&&!job.stopped);
    desk.refresh();
    $('studyClose').title='返回主界面，已启动的任务仍在后台运行';
    $('studyAutoSummary').textContent=job?context.label+' · '+state+(job.unlimited?' · ∞ 无限':''):'自动迭代';
    const progress=$('studyProgress');
    progress.hidden=pause.hidden=stop.hidden=!job;
    if(!job)return;
    const bar=progress.querySelector('progress');
    if(job.unlimited)bar.removeAttribute('value');
    else{bar.max=job.total;bar.value=job.scored;}
    progress.querySelector('span').textContent=job.single?'单张生成 · 不评分、不循环': '已评分 '+job.scored+(job.unlimited?' 张 · 持续计费':' / '+job.total+' 张')+' · 切换任务不停止 · 同账号出图排队';
    stop.disabled=job.stopped;
    pause.disabled=job.stopped||!!job.resuming;
    pause.textContent=job.resuming?'等待方向提交':job.pauseRequested?'继续':'暂停';
  }
  function updateJob(job,message,error=false){
    job.message=message;job.error=error;
    jobControls();
    status(message,error);
    if(!visible()&&(job.done||error))toast(context.label+' · '+context.title+' · '+message,error);
  }
  async function togglePause(job){
    if(job.stopped||job.resuming)return;
    if(job.pauseRequested){
      if(job.steering){
        job.resuming=true;jobControls();
        const applied=await job.steering;
        job.resuming=false;
        if(currentJob()!==job||job.stopped)return;
        if(!applied){jobControls();return;}
      }
      job.pauseRequested=job.paused=false;
      status(job.message);
      job.wake?.();
    }else{
      job.pauseRequested=true;
      if(job.reconnecting)job.wake?.();
      status('正在暂停，当前步骤完成后不再启动下一步。');
    }
    jobControls();
  }
  async function stopJob(job){
    job.stopped=true;job.wake?.();
    updateJob(job,'正在停止，已提交的请求仍可能计费。');
    const task=job.task;
    if(task)task.cancelled=true;
    try{
      await Promise.all([api.reverse_auto_stop(job.id),...(task?.pending.size?[api.cancel_generation([...task.pending])]:[])]);
    }catch(error){updateJob(job,'停止请求失败：'+error.message,true);}
  }
  pause.onclick=()=>togglePause(currentJob());
  stop.onclick=()=>stopJob(currentJob());

  $('studyAutoStart').onclick=perform(()=>startStudy(false));
  $('studyAutoOne').onclick=perform(()=>startStudy(true));
  async function startStudy(single){
    if(!active())throw new Error('请等待工作区就绪');
    if(!connected())throw new Error('请先连接 NovelAI 账号');
    const limitError=!single&&explainPlan();
    if(limitError)throw new Error(limitError);
    const stamp=desk.epoch(),base=studyBase(),advanced=context.advanced;
    const spec={single,image_id:book.image_id,example_id:book.example_id,result_id:single&&freeMode()?null:result.value||null,
      version:current()?.number??null,selection:studySelection(),settings:clone(context.filter),
      goal:$('studyGoal').value.trim(),online:!freeMode()&&$('studyOnline').checked};
    if(currentJob())throw new Error('此任务正在运行，可点「＋ 新任务」另开一组');
    spec.unlimited=!single&&unlimited.checked;
    spec.batch=single?1:$('studyBatch').valueAsNumber;
    if(single){
      const budget=$('studyBudget');
      if(invalidNumber(budget))throw new Error($('studySingleBudget').textContent);
      Object.assign(spec,{rounds:1,patience:0,budget:budget.valueAsNumber});
    }
    else if(!spec.unlimited)for(const name of ['Rounds','Budget','Patience'])spec[name.toLowerCase()]=$('study'+name).valueAsNumber;
    const seed=initialSeed(base);
    status('正在核对预算…');
    await checkTrialReferences(base);
    const {id,quote,ai_calls,folder}=await api.reverse_auto_prepare(spec,base);
    let accepted=false;
    try{
      if(!visible()||!active()||stamp!==desk.epoch()){
        status('任务已切换，未确认费用，未启动研究。');return;
      }
      const plan=single?
        '单张上限 '+spec.budget+' 点。'+choiceLabel(spec.selection)+' 看图 '+ai_calls+' 次，自动填入本次正负词及角色词，只出 1 张，不评分、不循环、不修改原画稿。':
        spec.unlimited?
        '每轮 '+spec.batch+' 张，不限轮数、总张数、总点数，也不因无提升停止。'+choiceLabel(spec.selection)+' 每轮分析和评分 '+ai_calls+' 次，AI 用量无上限。':
        spec.rounds+' 轮 × '+spec.batch+' 张。'+(spec.patience?'连续 '+spec.patience+' 轮无提升即停。':'不因无提升提前停止。')+'NovelAI 上限 '+spec.budget+' 点。'+choiceLabel(spec.selection)+' 分析和评分最多 '+ai_calls+' 次。';
      const usage=spec.selection.pid==='local_agy'?' 使用本机 Antigravity 订阅额度。':' AI 费用另计。';
      const note=editNotice(current())+context.label+' · '+$('studyStrategy').selectedOptions[0].textContent+
        (spec.selection.saved_styles.length?' · 手选收藏 '+spec.selection.saved_styles.length+' 项，含已存例图与提示词':'')+
        (spec.selection.material_research&&!spec.selection.direct?' · '+$('studyMaterialLabel').textContent:'')+(single?' · ':' · 确认后直接反推、生成，并逐张对照目标图评分。')+plan+' 保存至 '+folder+'。'+($('studyClean').checked?' 仅使用研究词及锁定内容。':' 合并画稿核心、词块和精确参考。')+usage+'临时断线且确认未发出的 NovelAI 请求会自动重连。涨价、余额不足或送达不明时停止。发送目标图、试图、提示词'+(spec.online?'及非 V4.5 法典例图（'+(spec.selection.include_restricted?'含受限分类画风，':'')+'AI 决定张数，用量随附图变化）':'')+'。\n'+
        '切换任务、切图或最小化仍在后台计费。「停止当前任务」不影响其他任务，退出软件全部停止。已提交的请求仍可能计费。';
      if(!await confirmSequenceQuote(context.label+(single?' · 反推并生成 1 张':' · 自动研究'),quote.count,null,{...quote,per_round:spec.unlimited},note)){
        status('已取消，未启动研究');return;
      }
      if(!visible()||!active()||stamp!==desk.epoch())throw new Error('画稿有变化，请重新确认');
      closeStyles();
      const job=execution={id,single,example:spec.example_id,follow:true,unlimited:spec.unlimited,
        total:quote.count,scored:0,pauseRequested:false,paused:false,stopped:false,task:null,done:false,message:'准备中'};
      directionChanged();notice.textContent=chosen.size?'当前采用 '+chosen.size+' 项手选收藏。':'';
      accepted=true;jobControls();
      void runStudy(job,spec,base,advanced,seed,quote).catch(error=>{
        job.done=true;controls();updateJob(job,'已停止 · '+error.message,true);
      });
    }finally{
      if(!accepted)await api.reverse_auto_close(id);
    }
  }
  async function runStudy(job,spec,base,advanced,seed,quote){
    const id=job.id;
    let state={phase:'plan',generated:0,round:0},finished='',retryDelay=0;
    async function waitForConnection(round,step){
      if(job.stopped||job.pauseRequested)return;
      retryDelay=retryDelay?Math.min(retryDelay*2,60):5;
      job.reconnecting=true;
      updateJob(job,'第 '+round+' 轮 · '+step+' · NovelAI 连接中断，请求尚未发送。'+retryDelay+' 秒后自动重连，可暂停或停止当前任务。');
      await new Promise(resolve=>{
        const timer=setTimeout(resolve,retryDelay*1000);
        job.wake=()=>{clearTimeout(timer);resolve();};
      });
      job.wake=null;job.reconnecting=false;
    }
    try{
      while(!job.stopped&&state.phase!=='done'){
        if(job.pauseRequested){
          job.paused=true;
          updateJob(job,'已暂停 · 已生成 '+state.generated+' 张，点继续恢复。');
          await new Promise(resolve=>job.wake=resolve);job.wake=null;
          continue;
        }
        const action=state.phase;
        const label=action==='plan'?'分析并优化提示词':action==='score'?'AI 对照评分':'试生成第 '+(state.generated%spec.batch+1)+' 张';
        const round=state.round+(action==='plan'?1:0);
        updateJob(job,spec.single?label+' · 单张生成':'第 '+round+(spec.unlimited?'':'/'+spec.rounds)+' 轮 · '+label+' · 已评 '+job.scored+' 张'+(state.best?' · 本方向最佳 V'+state.best.version+' · '+state.best.score+' 分':''));
        if(action==='generate'){
          const v=state.version;
          if(!job.task){
            const plan=planPromptImport(parseStructuredPromptImport(JSON.stringify(v.prompt)),base,null,advanced);
            const frame={...plan.draft,count:1,advanced_prompts_enabled:advanced,scale:v.auto.scale,seed:(seed+state.generated%spec.batch)>>>0};
            job.task={job:frame,cancelled:false,pending:new Set(),resultIds:[],maxCost:quote.per_image,
              generateFrame:(image,price,request)=>api.reverse_auto_generate(id,image,request)};
          }
          const task=job.task;
          const reply=await generateStudyFrame(task);
          if(reply?.status==='retry_connection'){
            await waitForConnection(round,label);continue;
          }
          job.task=null;
          if(!task.resultIds.length){job.stopped=true;break;}
          const latest=task.resultIds[0],version=clone(v);
          version.folder=task.folder;
          if(!version.trials.includes(latest))version.trials.push(latest);
          job.latest={version,id:latest,title:task.job.title||'第 '+state.round+' 轮'};
          job.pendingView=true;
          state={...state,phase:spec.single?'done':'score',generated:state.generated+1};
          if(spec.single)state.reason='已自动填入本张提示词并保存';
          await updateComparison();
        }else{
          const next=await api.reverse_auto_step(id,action);
          if(action==='plan'&&next.status==='retry_connection'){
            await waitForConnection(round,'核对本轮点数');continue;
          }
          state=next;
          if(action==='score'){
            job.scored=state.generated;job.best=state.best;jobControls();
            job.latest.version=state.version;job.pendingView=true;
            await updateComparison();
          }
        }
        retryDelay=0;
      }
      finished=(job.stopped?'已停止，再次启动需重新确认费用':state.reason)+' · 已生成 '+state.generated+' 张'+
        (state.best?' · 本方向最佳 V'+state.best.version+' · '+state.best.score+' 分':'');
    }catch(error){
      const message=error.message||String(error);
      if(job.stopped&&message.includes('自动研究已停止')){
        finished='已停止，已生成的图片保留在图库。再次启动需重新确认费用。';
      }else if(state.phase==='score'&&!job.stopped){
        job.scoreFailed=true;
        const saved='已保存 '+state.generated+' 张，V'+state.version.number+' 评分失败，未重复提交';
        finished=message.includes(saved)?message:saved+'：'+message;
      }else throw error;
    }finally{
      job.task=null;
      await api.reverse_auto_close(id);
      job.done=true;
      if(job.steered>state.round)notice.textContent='任务已结束，最新方向未进入下一轮。再次启动时使用当前输入。';
      else directionChanged();
      job.finishView=()=>perform(async()=>{
        job.finishView=null;
        if(job.follow){
          if(job.scoreFailed)await load(job.latest.version.number,job.latest.id);
          else await load(state.best?.version??state.version?.number,state.best?.image_id);
        }else{
          if(job.latest&&(job.pendingView||job.stopped||job.scoreFailed))cacheTrial(job);
          if(active()&&book.example_id===job.example&&state.version?.window_id===context.id&&!byNumber(state.version.number))
            cacheVersion(state.version);
        }
        if(job.message)status(job.message,job.error);
      })();
      if(!busy)await job.finishView();
      controls();jobControls();
    }
    updateJob(job,finished,!!job.scoreFailed);
  }

  $('studyBestApply').onclick=perform(async()=>{
    if(!active())throw new Error('请先选好示例图');
    const best=bestVersion(),stamp=desk.epoch();
    const saved=await api.reverse_trial_prompt(book.image_id,book.example_id,best.image_id);
    if(!active()||!visible()||stamp!==desk.epoch())return;
    if(!saved)throw new Error('最佳图缺少实发记录，请预览填入研究版');
    await previewPrompt(saved.prompt);
  });
  $('studyCopy').onclick=()=>copyText(JSON.stringify(current().prompt,null,2));
  $('studyApply').onclick=perform(async()=>{
    if(!active())throw new Error('图片已切换，请重新打开研究');
    await previewPrompt(current().prompt);
  });
  $('studyTrial').onclick=perform(async()=>{
    if(!active())throw new Error('图片已切换，请重新打开研究');
    if(!connected())throw new Error('请先连接 NovelAI 账号');
    const v=current(),stamp=desk.epoch(),source=book.image_id,example=book.example_id;
    const plan=planPromptImport(parseStructuredPromptImport(JSON.stringify(v.prompt)),studyBase(),null,context.advanced);
    const frame={...plan.draft,count:1,advanced_prompts_enabled:context.advanced};
    if(v.auto&&!$('studySameSeed').checked)frame.scale=v.auto.scale;
    frame.seed=initialSeed(frame);
    const settings=clone(context.filter);
    const task={job:frame,cancelled:false,pending:new Set(),resultIds:[],
      generateFrame:(image,price,request)=>api.reverse_trial_generate(source,example,v.number,image,price,settings,request)};
    await checkTrialReferences(frame);
    const quote=await api.quote_cost(frame,true);
    if(!quote.affordable)throw new Error('点数不足：预计 '+quote.total+' 点');
    if(!visible()||!active()||stamp!==desk.epoch()){
      status('任务已切换，未提交试生成。');return;
    }
    const mergeNote=$('studyClean').checked?'只用研究词与锁定内容，不带精确参考。':'按画稿规则合并，已有核心、词块、角色和精确参考可能影响画面。';
    if(!await confirmSequenceQuote('试生成 V'+v.number,1,null,quote,editNotice(v)+mergeNote+'不改原画稿、不另调用 AI。保存至 '+(v.folder||'新推理文件夹')+'。Seed '+frame.seed+' · Guidance '+frame.scale+'。')){status('已取消，未提交试生成');return;}
    if(!visible()||!active()||stamp!==desk.epoch())throw new Error('工作区已改变，未提交试生成');
    task.maxCost=quote.per_image;status('正在试生成 1 张…');
    await generateStudyFrame(task);
    if(!task.resultIds.length){status('试生成已取消，再次提交需重新确认费用。');return;}
    if(active()){await load(v.number,task.resultIds[0]);status('已关联 V'+v.number+' 的试生成图，可基于实图继续迭代。');}
  });
}

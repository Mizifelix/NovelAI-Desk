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
  $('reverseCompareExample').removeAttribute('src');$('reverseCompareGenerated').removeAttribute('src');
  $('reverseCompareEmpty').hidden=false;$('reverseCompareEmpty').textContent=resultId?'正在载入…':'生成后在这里对比';
  const thumbs=await api.image_lineage_thumbnails(resultId?[state.example_id,resultId]:[state.example_id]);
  if(epoch!==reversePreviewEpoch||reversePromptContext()!==state||!reverseCompareOpen.has(state.image_id))return;
  if(!thumbs[state.example_id])throw new Error('示例图缩略图缺失');
  $('reverseCompareExample').src=thumbs[state.example_id];
  if(resultId){
    if(!thumbs[resultId]){$('reverseCompareEmpty').textContent='对比图缩略图缺失';return;}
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
async function importReversePromptImage(file){
  if(reverseImportBusy)return;
  if(!file||!/^image\/(png|jpeg|webp)$/.test(file.type))throw new Error('请选择 PNG、JPG 或 WebP 图片');
  if(file.size>50*1024*1024)throw new Error('单张图片限 50 MB');
  reverseImportBusy=true;syncReversePromptUI();
  try{
    const encoded=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});
    const imageId=await api.image_reverse_import(file.name,encoded);
    await refreshImages(true);await activateGalleryImage(imageId);
    reverseCompareOpen.add(imageId);await loadReversePromptState(imageId);
    $('reversePromptPanel').open=true;$('chatInput').focus();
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
      <option value="assistant">当前助手 API</option><option value="codex">本机 Codex</option>
    </select>
    <label class="study-model">模型<select id="studyModel"></select></label>
    <input type="text" id="studyCustom" maxlength="200" placeholder="输入看图模型 ID" aria-label="自定义模型 ID" hidden>
    <button id="studyRefresh" type="button" class="quiet" title="重新读取模型和档位">刷新模型</button>
    <input type="file" id="studyFile" accept="image/png,image/jpeg,image/webp" hidden>
    <button id="studyImport" class="quiet" type="button">导入示例图</button><button id="studyClose" type="button" aria-label="返回主界面">← 返回主界面</button></div>
    <div class="study-tuning">
      <div class="study-options" id="studyOptions" title="只影响本次反推，不改助手或 CLI 设置" hidden>
        <label>思考模式<select id="studyMode"></select></label>
        <label>思考强度<select id="studyEffort"></select></label>
        <label>速度<select id="studySpeed"></select></label>
      </div>
      <small id="studyProviderTip" role="status"></small>
    </div>
    <section id="studyAutomation" aria-label="自动迭代">
      <div class="study-runbar">
        <strong id="studyAutoSummary">自动迭代</strong>
        <label class="study-site"><input type="checkbox" id="studyContinuous"> 不限轮数</label>
        <div class="study-limits">
          <label>最多轮数<input id="studyRounds" type="number" min="1" value="4" list="studyRoundChoices" required></label>
          <label>每轮张数<input id="studyBatch" type="number" min="1" max="50" value="1" list="studyBatchChoices" required></label>
          <label title="0 点只允许零点报价">点数上限<input id="studyBudget" type="number" min="0" max="99999" value="100" required></label>
          <label title="连续多少轮没有提高就停止；填 0 不提前停">无提升停轮<input id="studyPatience" type="number" min="0" value="2" required></label>
        </div>
        <datalist id="studyBatchChoices"><option value="1"><option value="2"><option value="4"><option value="8"><option value="16"><option value="32"><option value="50"></datalist>
        <datalist id="studyRoundChoices"><option value="2"><option value="4"><option value="10"><option value="20"><option value="50"><option value="100"></datalist>
        <div class="study-actions">
          <button id="studyAutoStart" class="primary" type="button">开始自动迭代</button>
          <button type="button" id="studyPause" hidden>暂停</button><button id="studyStop" type="button" hidden title="其他研究任务继续运行">停止当前任务</button>
          <button id="reverseResearchRun" class="quiet" type="button">只反推一次</button>
        </div>
      </div>
      <div class="study-plan"><span id="studyPlanSummary" role="status"></span><small id="studyLimitHelp"></small></div>
    </section>
    <div class="study-main">
      <section class="study-source">
        <div class="study-pair">
          <figure><figcaption id="studyTitle">目标示例</figcaption><img id="studySample" alt="目标示例" hidden></figure>
          <figure><select id="studyResult" aria-label="选择实际生成结果" title="选中的实图会随下一轮分析提交给模型"></select><img id="studyGenerated" alt="生成结果" hidden><span id="studyNoResult">试生成后可对照画面</span></figure>
        </div>
        <textarea id="studyGoal" rows="3" maxlength="2000" placeholder="本轮重点，例如：保留构图，调整衣料光泽和肤色过渡，尝试不同画师搭配" aria-label="本轮研究目标"></textarea>
        <div class="study-search-modes">
          <label class="study-site"><input id="studyMaterialResearch" type="checkbox" checked> 综合材质研究</label>
          <label class="study-site"><input id="studyOnline" type="checkbox" checked> 法典全库联网</label>
          <label class="study-site"><input id="studyRestricted" type="checkbox" checked> 含受限分类画风</label>
        </div>
        <small>参考 V5 和其他非 V4.5 来源，仅取画风。AI 自选检索词、候选串和例图数量，附图越多用量可能越高。例图、目标图、试图和相关提示词发给模型，目标图不传法典。关闭联网只查收藏。单轮分析调用两次 AI，不生图。</small>
        <small id="studyCodexInfo" hidden>本机 Codex 需安装并登录 CLI。使用独立临时会话，不读当前对话。模型来自内置目录，可用权限与实际用量以账号为准。</small>
        <label class="study-site"><input id="studyClean" type="checkbox"> 试图只用研究词与锁定内容（不带旧角色变量、未锁定词块和精确参考）</label>
      </section>
      <section class="study-report">
        <div class="study-versions"><label>当前版本<select id="reverseResearchVersions" title="下一轮从这个版本继续优化"></select></label><label>版本对照<select id="studyCompare" title="仅切换历史版本对照，不影响 AI 逐张对照目标图评分"></select></label><button type="button" class="quiet" id="studyFollow" hidden>跟随最新</button></div>
        <details id="studyActual" hidden><summary>这张成果的实际生图词</summary><div></div></details>
        <div id="studyReport"></div>
        <details id="studyReading"><summary>如何对照和使用结果</summary>
          <p>综合研究分开检索整体画风和可见的丝袜、衣料、皮肤。只加载 AI 需要的例图，索引不命中时补选不同画风供对照。检索不等于采用，实际配比见「画师串」。材质分仅诊断弱项，不重复计入总分。</p>
          <p>每版按目标图可见细节分配材质词。可只用主串，联网时由 AI 按实际差异决定辅助串数量，按来源权重缩放。只查收藏时仍最多两组辅助串。自动迭代保留画稿的模型、尺寸、步数和采样设置，Guidance 在起始值上下 0.5 内调整。每轮重复使用同组种子便于对照。</p>
          <p>「当前版本」决定启动时从哪版继续。「版本对照」用于并排看历史版本。自动迭代会逐张对照目标图评分；手动切换只影响查看，点击「跟随最新」回到当前试图。</p>
          <p>「复制提示词」不改画稿。「预览填入」确认后才写入。「试生成 1 张」用当前版本和生图设置出图，需另行确认报价。</p>
          <p>点「＋ 新任务」可用同一示例对比不同模型；导入另一张图会切入对应标签。切换或返回主界面不会中断。分析和评分可并行，同账号出图逐张排队。暂停、继续、停止只作用于当前任务。每批成果独立保存；分类变更时另建专属目录。</p>
          <p>自动迭代时，每张按构图、主体、画风和光色评分。分数是 AI 的判断，不是相似率。「最佳」指当前示例可用的历史最高分。</p>
        </details>
        <div class="study-actions"><button type="button" id="studyBest" hidden>最佳</button><button type="button" id="studyBestApply" hidden>预览填入最佳</button><button type="button" id="studyCopy" class="quiet">复制提示词</button><button type="button" id="studyApply" class="quiet">预览填入</button><button type="button" id="studyTrial" class="accent-btn">试生成 1 张</button></div>
      </section>
    </div><div id="studyProgress" hidden><progress aria-label="已评分张数"></progress><span></span></div>
    <div id="studyStatus" role="status"></div>`;
  const elements=new Map([...panel.querySelectorAll('[id]')].map(el=>[el.id,el]));
  const $=id=>elements.get(id);
  context.scrollers=[dialog,...panel.querySelectorAll('.study-source,.study-report,#studyReport')];
  const versions=$('reverseResearchVersions'),compare=$('studyCompare'),result=$('studyResult'),run=$('reverseResearchRun');
  const unlimited=$('studyContinuous');
  let execution=null;
  const currentJob=()=>execution&&!execution.done?execution:null;
  let book=null,busy=false,preview=0;
  const validResults=new Set();
  const byNumber=value=>book?.versions.find(v=>v.number===Number(value));
  const current=()=>byNumber(versions.value);
  const active=()=>book&&book.image_id===context.image_id;
  const status=(text,error=false)=>{
    const el=$('studyStatus');el.textContent=text;el.classList.toggle('error',error);
    context.tab.title=context.title+(text?' · '+text:'');
    context.tab.classList.toggle('error',error);
  };
  function controls(){
    const has=!!current();
    const running=!!currentJob();
    run.disabled=busy||running||!book||book.example_missing||!readyModel;
    $('studyAutoStart').disabled=run.disabled;
    for(const field of panel.querySelectorAll('#studyProvider,#studyModel,#studyRefresh,#studyCustom,.study-options select,#studyClean,#studyContinuous,#studyBatch'))field.disabled=busy||running;
    for(const id of ['studyRounds','studyBudget','studyPatience'])$(id).disabled=busy||running||unlimited.checked;
    const best=book&&bestVersion();
    $('studyBest').hidden=!best;$('studyBest').disabled=busy;
    $('studyBestApply').hidden=!best;$('studyBestApply').disabled=busy;
    if(best)$('studyBest').textContent='最佳 V'+best.version+' · '+best.score+' 分';
    run.textContent=has?'单轮分析 V'+versions.value:'只反推一次';
    run.title='只分析提示词，不生成图片';
    $('studyFollow').hidden=!running||currentJob().follow;
    $('studyFollow').disabled=busy;
    for(const id of ['studyCopy','studyApply','studyTrial'])$(id).disabled=busy||!has;
    for(const id of ['studyGoal','studyOnline','studyMaterialResearch','studyRestricted'])$(id).disabled=busy||running;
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
      if(plan.candidate_count!==undefined)entry(info,'p','画师串 · 计划比较 '+plan.candidate_count+' 组 · 实际 '+v.candidates.length+' 组 · 采用 '+v.artist_mix.length+' 组');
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
  function report(){
    const v=current(),host=$('studyReport');host.replaceChildren();controls();
    if(!v){
      entry(host,'strong','选好图片和模型，就能直接自动迭代');
      const path=entry(host,'ol','');path.className='study-welcome';
      const ready=book&&!book.example_missing;
      for(const [title,hint] of [
        [ready?'已选目标图':'先导入一张目标图',ready?'看一下左边的示例。想换一张就点「导入示例图」。':'点右上角「导入示例图」，支持 PNG、JPG 和 WebP。'],
        ['选择看图工具','在顶部选接口、看图模型和档位，或点击「＋ 新任务」对同一张图另做一组。只分析不用连接 NovelAI 生图账号。'],
        ['点「开始自动迭代」','设置每轮张数和轮数上限，或勾选不限轮数。确认费用后直接分析、试生成、逐张对照目标图评分，再从最佳图继续。']
      ]){
        const step=entry(path,'li','');
        entry(step,'b',title);entry(step,'p',hint);
      }
      entry(host,'p','只想拿提示词就点「只反推一次」，不会生图。');
      return;
    }
    entry(host,'small','V'+v.number+(v.parent?' ← V'+v.parent:'')+' · '+v.model+(v.result_id?' · 已对照实图':'')+(v.goal?' · '+v.goal:''));
    if(v.folder&&v.trials.length){
      const folder=entry(host,'button','打开 '+v.folder);folder.type='button';folder.className='quiet study-folder';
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
    entry(host,'h3','画面分析');entry(host,'p',v.analysis);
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
    const match=v.candidates[v.choice-1];
    entry(host,'h3',match?'画师串 · '+match.source+' / '+match.name:'画师串 · 本轮未采用');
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
    entry(host,'h3','下轮建议');entry(host,'p',v.next_test);
    const columns=entry(host,'div','');columns.className='study-prompts';
    for(const item of [byNumber(compare.value),v]){
      if(!item)continue;
      const block=entry(columns,'section','');entry(block,'h3','V'+item.number+' · 提示词');
      const trial=(item===v&&item.trials.includes(result.value)&&result.value)||topReview(item)?.image_id||item.trials.findLast(id=>validResults.has(id));
      if(trial&&compare.value){
        const photo=entry(block,'img','');photo.alt='V'+item.number+' 对照试图';
        photo.dataset.trial=trial;photo.hidden=true;
      }
      if(item.auto)entry(block,'small','Guidance '+item.auto.scale);
      if(item.artist_mix?.length)entry(block,'p',item.artist_mix.map(m=>item.candidates[m.index-1].name+' '+m.percent+'%').join(' + '));
      for(const [i,owner] of [item.prompt,...item.prompt.characters].entries()){
        entry(block,'strong',i?'角色 '+i+' · '+owner.name:'画面');entry(block,'p','正面：'+owner.positive);
        if(owner.negative)entry(block,'p','负面：'+owner.negative).className='study-negative';
      }
    }
    host.scrollTop=0;
  }
  async function images(){
    const revision=++preview,source=$('studySample'),target=$('studyGenerated'),id=result.value;
    const actualBox=$('studyActual'),body=actualBox.querySelector('div');
    actualBox.hidden=true;body.replaceChildren();
    $('studyNoResult').hidden=!!id;
    if(!book||book.example_missing){source.hidden=target.hidden=true;return;}
    if(!id)target.hidden=true;
    const trials=$('studyReport').querySelectorAll('img[data-trial]');
    const ids=new Set([book.example_id,...Array.from(trials,el=>el.dataset.trial)]);
    if(id)ids.add(id);
    const [thumbs,actual]=await Promise.all([
      api.gallery_previews([...ids],768),
      id?api.reverse_trial_prompt(book.image_id,book.example_id,id):null
    ]);
    if(preview!==revision)return;
    if(!thumbs[book.example_id]||(id&&!thumbs[id]))throw new Error('图片缺失，请重新选择');
    for(const el of trials){
      const url=thumbs[el.dataset.trial];
      if(url){el.src=url;el.hidden=false;}
    }
    source.src=thumbs[book.example_id];source.hidden=false;
    if(id){
      target.src=thumbs[id];target.hidden=false;actualBox.hidden=false;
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
    const score=review?' · '+review.score+' 分':currentJob()?.latest?.id===id?' · 对照评分中':'';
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
  const formFields=['studyGoal','studyClean','studyRounds','studyBatch','studyBudget','studyPatience','studyOnline','studyMaterialResearch','studyRestricted','studyProvider'];
  function rememberForm(){
    const form=Object.fromEntries(formFields.map(id=>[id,$(id).type==='checkbox'?$(id).checked:$(id).value]));
    if(readyModel)form.choice={...readyModel,reasoning:readTiers(),label:$('studyProvider').selectedOptions[0].textContent,
      follow:provider.value==='assistant'&&readyModel.model===connection?.model};
    return form;
  }
  let readyModel=null;
  context.snapshot=()=>({image_id:context.image_id,title:context.title,draft:clone(context.draft),
    advanced:context.advanced,filter:clone(context.filter),localFilter:context.localFilter,form:rememberForm()});
  context.resume=()=>{void updateComparison();};
  context.init=perform(async()=>{
    context.siblings=desk.otherIds(context);
    const form=book?rememberForm():context.form||rememberForm();
    const number=current()?.number,previous=result.value;
    fillProviders(form);
    for(const id of formFields){
      const field=$(id);
      if(field.type==='checkbox')field.checked=form[id];else field.value=form[id];
    }
    unlimited.checked=false;
    explainPlan();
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
      await importReversePromptImage(file);
      imported=true;
    })();
    if(imported&&visible()&&stamp===desk.epoch())await desk.openSource();
  };
  function browse(){
    const job=currentJob();
    if(job)job.follow=false;
    controls();
  }
  result.onchange=perform(()=>{browse();report();return images();});
  versions.onchange=perform(()=>{browse();return chooseVersion();});
  compare.onchange=perform(()=>{browse();report();return images();});
  $('studyFollow').onclick=perform(async()=>{
    const job=currentJob();job.follow=true;
    await load(job.latest?.version.number,job.latest?.id);
    status(job.message);
  });

  // Render just the trial already linked by this job; never guess by global version or gallery order.
  function updateComparison(){
    const job=currentJob();
    if(busy||!job?.pendingView||!job.follow||!visible()||!active()||job.example!==book.example_id)return;
    const {version,id,title}=job.latest;
    if(version.auto.id!==job.id||version.window_id!==context.id)return;
    job.pendingView=false;
    return perform(async()=>{
      const row=byNumber(version.number);
      if(row)Object.assign(row,version);
      else{
        book.versions.push(version);
        versions.add(new Option('V'+version.number+(version.parent?' ← V'+version.parent:''),String(version.number)));
      }
      if(!validResults.has(id)){
        validResults.add(id);book.results.unshift({id,title});
        result.add(new Option('',id),1);
      }
      const option=[...result.options].find(o=>o.value===id);
      option.textContent=trialLabel(version,id,title);
      versions.value=String(version.number);
      await chooseVersion(id);
    })();
  }
  run.onclick=perform(async()=>{
    if(!active())throw new Error('请等待图片和模型就绪后重新选择');
    const selection=studySelection();
    const parent=current()?.number??null,source=book.image_id;
    status('正在分析画面、检索画师串并优化提示词…');
    const v=await api.reverse_research_run(source,book.example_id,result.value||null,parent,$('studyGoal').value.trim(),
      $('studyOnline').checked,selection,context.filter);
    if(!visible())toast(context.label+' · 研究版本已保存到原图');
    await load(v.number);status('已保存 V'+v.number+'，未改动画稿。');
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
    while(provider.options.length>2)provider.remove(2);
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
      renderTiers(same?saved.reasoning:caps.selected);
      controls();
    }catch(error){
      if(seq===revision)resetModel(error.message||String(error));
    }
  }
  async function loadModels(saved,refresh=false){
    const seq=++revision,key=provider.value,local=key==='codex';
    resetModel('正在读取模型…');catalogMessage='';custom.hidden=true;custom.value='';
    $('studyCodexInfo').hidden=!local;
    model.replaceChildren(new Option('读取中…',''));
    connection=local?{pid:'local_codex',account:null,model:'Codex CLI'}:
      key==='assistant'?assistantChoice():connections().find(p=>p.key===key);
    if(!connection||connection.pid==='chatgpt'&&!connection.account){
      model.replaceChildren(new Option('未连接',''));
      resetModel('请先在助手连接 API 或登录账号，也可以选本机 Codex。');return;
    }
    const {pid,account}=connection,external=!local&&pid!=='chatgpt';
    const same=saved&&saved.pid===pid&&saved.chatgpt_profile_id===account;
    const wanted=same&&!saved.follow?saved.model:connection.model;
    let rows;
    try{
      rows=local?[cliDefault,...await api.reverse_codex_models()]:
        key==='assistant'&&!refresh?connection.catalog:
        external?await api.ai_models(pid):await api.chatgpt_models(account);
    }catch(error){
      if(seq!==revision)return;
      catalogMessage=(error.message||String(error))+(external?'；也可以手填模型 ID。':'');
      rows=local?[cliDefault]:[];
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
    else if(!wanted&&key!=='assistant'&&catalog.length)model.value=catalog[0].id;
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
    if(!readyModel)throw new Error('请先选好看图模型和档位');
    const {pid,chatgpt_profile_id,model}=readyModel;
    return {pid,chatgpt_profile_id,model,workspace_id:'image:'+book.image_id,reasoning:readTiers(),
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
  function explainPlan(){
    const batch=$('studyBatch').valueAsNumber,rounds=$('studyRounds').valueAsNumber;
    const budget=$('studyBudget').valueAsNumber,patience=$('studyPatience').valueAsNumber;
    const fields=unlimited.checked?[$('studyBatch')]:Array.from(limits.querySelectorAll('input'));
    const invalid=fields.find(el=>!Number.isSafeInteger(el.valueAsNumber)||el.valueAsNumber<Number(el.min)||(el.max!==''&&el.valueAsNumber>Number(el.max)));
    const summary=$('studyPlanSummary'),calls=rounds*(batch+2);
    const error=invalid?invalid.parentElement.textContent.trim()+'：请填 '+invalid.min+(invalid.max?'–'+invalid.max:' 或以上')+' 的整数':
      !unlimited.checked&&!Number.isSafeInteger(calls)?'计划数值过大，请减少轮数。':'';
    summary.classList.toggle('error',!!error);
    summary.textContent=error||(unlimited.checked?'每轮 '+batch+' 张 · AI 每轮 '+(batch+2)+' 次 · 无累计点数上限':
      '最多 '+(rounds*batch)+' 张 · AI 最多 '+calls+' 次 · NovelAI 上限 '+budget+' 点');
    $('studyLimitHelp').textContent=error?'请检查数字。':unlimited.checked?
      '持续计费，直到手动停止、退出软件或异常停止。AI 另计费。':
      (patience?'连续 '+patience+' 轮无提升即停，填 0 关闭早停。':'不因无提升提前停止。')+(budget===0?'仅零点报价。':'')+'AI 另计费。';
    return error;
  }
  unlimited.onchange=()=>{controls();explainPlan();};
  limits.addEventListener('input',explainPlan);
  explainPlan();

  function studyBase(){
    const base=ensurePromptCores(clone(context.draft));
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

  const pause=$('studyPause'),stop=$('studyStop');
  function jobControls(){
    const job=currentJob();
    context.running=!!job;
    const state=job?(job.stopped?'停止中':job.paused?'已暂停':job.reconnecting?'等待重连':'运行中'):'';
    const badge=context.tab.querySelector('small');
    badge.textContent=job?state+' · '+job.scored+' 张':busy?'处理中':execution?.done?
      (execution.error?'异常':execution.stopped?'已停止':'已完成'):'';
    context.tab.classList.toggle('running',!!job&&!job.paused&&!job.stopped);
    desk.refresh();
    $('studyClose').title='返回主界面，已启动的任务仍在后台运行';
    $('studyAutoSummary').textContent=job?context.label+' · '+state:'自动迭代';
    const progress=$('studyProgress');
    progress.hidden=pause.hidden=stop.hidden=!job;
    if(!job)return;
    const bar=progress.querySelector('progress');
    if(job.unlimited)bar.removeAttribute('value');
    else{bar.max=job.total;bar.value=job.scored;}
    progress.querySelector('span').textContent='已评分 '+job.scored+(job.unlimited?' 张 · 持续计费':' / '+job.total+' 张')+' · 切换任务不停止 · 同账号出图排队';
    pause.disabled=stop.disabled=job.stopped;
    pause.textContent=job.paused?'继续':'暂停';
  }
  function updateJob(job,message,error=false){
    job.message=message;job.error=error;
    jobControls();
    status(message,error);
    if(!visible()&&(job.done||error))toast(context.label+' · '+context.title+' · '+message,error);
  }
  function togglePause(job){
    job.paused=!job.paused;
    jobControls();
    if(!job.paused||job.reconnecting)job.wake?.();
    else if(currentJob()===job)status('当前步骤完成后暂停，不会启动下一步。');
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

  $('studyAutoStart').onclick=perform(async()=>{
    if(!active())throw new Error('请等待工作区就绪');
    if(!document.getElementById('accountBtn').classList.contains('connected'))throw new Error('请先连接 NovelAI 账号');
    const limitError=explainPlan();
    if(limitError)throw new Error(limitError);
    const stamp=desk.epoch(),base=studyBase(),advanced=context.advanced;
    const spec={image_id:book.image_id,example_id:book.example_id,result_id:result.value||null,
      version:current()?.number??null,selection:studySelection(),settings:clone(context.filter),
      goal:$('studyGoal').value.trim(),online:$('studyOnline').checked};
    if(currentJob())throw new Error('此任务正在运行，可点「＋ 新任务」另开一组');
    spec.unlimited=unlimited.checked;
    spec.batch=$('studyBatch').valueAsNumber;
    if(!spec.unlimited)for(const name of ['Rounds','Budget','Patience'])spec[name.toLowerCase()]=$('study'+name).valueAsNumber;
    const seed=String(base.seed).trim()===''?crypto.getRandomValues(new Uint32Array(1))[0]:Number(base.seed)>>>0;
    status('正在核对预算…');
    const {id,quote,ai_calls,folder}=await api.reverse_auto_prepare(spec,base);
    let accepted=false;
    try{
      if(!visible()||!active()||stamp!==desk.epoch()){
        status('任务已切换，未确认费用，未启动研究。');return;
      }
      const plan=spec.unlimited?
        '每轮 '+spec.batch+' 张，不限轮数、总张数、总点数，也不因无提升停止。'+choiceLabel(spec.selection)+' 每轮分析和评分 '+ai_calls+' 次，AI 用量无上限。':
        spec.rounds+' 轮 × '+spec.batch+' 张。'+(spec.patience?'连续 '+spec.patience+' 轮无提升即停。':'不因无提升提前停止。')+'NovelAI 上限 '+spec.budget+' 点。'+choiceLabel(spec.selection)+' 分析和评分最多 '+ai_calls+' 次。';
      const note=context.label+(spec.selection.material_research?' · 综合材质研究':'')+' · 确认后直接反推、生成，并逐张对照目标图评分。'+plan+' 保存至 '+folder+'。'+($('studyClean').checked?' 仅使用研究词及锁定内容。':' 合并画稿核心、词块和精确参考。')+' AI 费用另计。临时断线且确认未发出的 NovelAI 请求会自动重连。涨价、余额不足或送达不明时停止。发送目标图、试图、提示词'+(spec.online?'及非 V4.5 法典例图（'+(spec.selection.include_restricted?'含受限分类画风，':'')+'AI 决定张数，用量随附图变化）':'')+'。\\n'+
        '切换任务、切图或最小化仍在后台计费。「停止当前任务」不影响其他任务，退出软件全部停止。已提交的请求仍可能计费。';
      if(!await confirmSequenceQuote(context.label+' · 自动研究',quote.count,null,{...quote,per_round:spec.unlimited},note)){
        status('已取消，未启动研究');return;
      }
      if(!visible()||!active()||stamp!==desk.epoch())throw new Error('画稿有变化，请重新确认');
      const job=execution={id,example:spec.example_id,follow:true,unlimited:spec.unlimited,
        total:quote.count,scored:0,paused:false,stopped:false,task:null,done:false,message:'准备中'};
      accepted=true;jobControls();
      void runStudy(job,spec,base,advanced,seed,quote).catch(error=>{
        job.done=true;controls();updateJob(job,'已停止 · '+error.message,true);
      });
    }finally{
      if(!accepted)await api.reverse_auto_close(id);
    }
  });
  async function runStudy(job,spec,base,advanced,seed,quote){
    const id=job.id;
    let state={phase:'plan',generated:0,round:0},finished='',retryDelay=0;
    async function waitForConnection(round,step){
      if(job.stopped||job.paused)return;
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
        if(job.paused){
          updateJob(job,'已生成 '+state.generated+' 张，点继续恢复。');
          await new Promise(resolve=>job.wake=resolve);job.wake=null;
          if(job.stopped)break;
        }
        const action=state.phase;
        const label=action==='plan'?'分析并优化提示词':action==='score'?'AI 对照评分':'试生成第 '+(state.generated%spec.batch+1)+' 张';
        const round=state.round+(action==='plan'?1:0);
        updateJob(job,'第 '+round+(spec.unlimited?'':'/'+spec.rounds)+' 轮 · '+label+' · 已评 '+job.scored+' 张'+(state.best?' · 最佳 V'+state.best.version+' · '+state.best.score+' 分':''));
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
          state={...state,phase:'score',generated:state.generated+1};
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
      finished=(job.stopped?'已停止':state.reason)+' · 已生成 '+state.generated+' 张'+
        (state.best?' · 最佳 V'+state.best.version+' · '+state.best.score+' 分':'');
    }catch(error){
      if(!job?.stopped||!String(error.message||error).includes('自动研究已停止'))throw error;
      finished='已停止，已生成的图片保留在图库。';
    }finally{
      job.task=null;
      await api.reverse_auto_close(id);
      job.done=true;
      job.finishView=()=>perform(async()=>{
        job.finishView=null;
        await load(job.follow?(state.best?.version??state.version?.number):current()?.number,job.follow?state.best?.image_id:result.value);
        if(job.message)status(job.message,job.error);
      })();
      if(!busy)await job.finishView();
      controls();jobControls();
    }
    updateJob(job,finished);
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
    if(!document.getElementById('accountBtn').classList.contains('connected'))throw new Error('请先连接 NovelAI 账号');
    const v=current(),stamp=desk.epoch(),source=book.image_id,example=book.example_id;
    const plan=planPromptImport(parseStructuredPromptImport(JSON.stringify(v.prompt)),studyBase(),null,context.advanced);
    const frame={...plan.draft,count:1,advanced_prompts_enabled:context.advanced};
    if(v.auto)frame.scale=v.auto.scale;
    frame.seed=String(frame.seed).trim()===''?crypto.getRandomValues(new Uint32Array(1))[0]:Number(frame.seed)>>>0;
    const settings=clone(context.filter);
    const task={job:frame,cancelled:false,pending:new Set(),resultIds:[],
      generateFrame:(image,price,request)=>api.reverse_trial_generate(source,example,v.number,image,price,settings,request)};
    const quote=await api.quote_cost(frame,true);
    if(!quote.affordable)throw new Error('点数不足：预计 '+quote.total+' 点');
    if(!visible()||!active()||stamp!==desk.epoch()){
      status('任务已切换，未提交试生成。');return;
    }
    const mergeNote=$('studyClean').checked?'只用研究词与锁定内容，不带精确参考。':'按画稿规则合并，已有核心、词块、角色和精确参考可能影响画面。';
    if(!await confirmSequenceQuote('试生成 V'+v.number,1,null,quote,mergeNote+'不改原画稿、不另调用 AI。保存至 '+(v.folder||'新推理文件夹')+'。')){status('已取消，未提交试生成');return;}
    if(!visible()||!active()||stamp!==desk.epoch())throw new Error('工作区已改变，未提交试生成');
    task.maxCost=quote.per_image;status('正在试生成 1 张…');
    await generateStudyFrame(task);
    if(!task.resultIds.length){status('试生成已取消');return;}
    if(active()){await load(v.number,task.resultIds[0]);status('已关联 V'+v.number+' 的试生成图，可基于实图继续迭代。');}
  });
}

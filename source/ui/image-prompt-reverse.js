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


// Independent visual research: a run adds a version, never edits the active draft.
function bindReverseResearch(bar){
  const open=document.createElement('button');
  open.type='button';open.id='reverseResearchOpen';open.className='quiet continuous-launch';
  open.textContent='反推研究';open.setAttribute('aria-haspopup','dialog');bar.append(open);
  const dialog=document.createElement('dialog');
  dialog.id='reverseResearchDialog';dialog.setAttribute('aria-labelledby','reverseResearchTitle');
  dialog.innerHTML=`<div class="study-head"><h2 id="reverseResearchTitle">反推研究</h2><select id="studyProvider" aria-label="研究接口">
      <option value="assistant">当前助手 API</option><option value="codex">本机 Codex</option>
    </select><span id="studyModel"></span>
    <input type="file" id="studyFile" accept="image/png,image/jpeg,image/webp" hidden>
    <button id="studyImport" class="quiet" type="button">导入示例图</button><button id="studyClose" type="button" aria-label="关闭反推研究">×</button></div>
    <div class="study-main">
      <section class="study-source">
        <div class="study-pair">
          <figure><figcaption id="studyTitle">目标示例</figcaption><img id="studySample" alt="目标示例" hidden></figure>
          <figure><select id="studyResult" aria-label="选择实际生成结果" title="选中的实图会随下一轮分析提交给模型"></select><img id="studyGenerated" alt="生成结果" hidden><span id="studyNoResult">试生成后可对照画面</span></figure>
        </div>
        <textarea id="studyGoal" rows="3" maxlength="2000" placeholder="本轮重点，例如：保留构图，调整光影，找接近的水彩画师串" aria-label="本轮研究目标"></textarea>
        <label class="study-site"><input id="studyOnline" type="checkbox" checked> 收藏 + 法典图鉴 V5 联网检索</label>
        <small>取消勾选只查收藏。图片和相关提示词发给所选模型，不传给法典。单轮反推调用两次 AI，不生图。</small>
        <small id="studyProviderTip"></small><small id="studyCodexInfo" hidden>需本机安装并登录 Codex CLI。独立临时会话，联网消耗额度，不读取当前对话。</small>
        <button id="reverseResearchRun" class="primary" type="button">开始反推</button>
        <details id="studyAutomation"><summary id="studyAutoSummary">自动迭代 · 跑图与评分</summary>
          <div class="study-limits">
            <label>最多轮数<input id="studyRounds" type="number" min="1" max="20" value="4" required></label>
            <label>每轮张数<input id="studyBatch" type="number" min="1" max="4" value="1" required></label>
            <label>点数上限<input id="studyBudget" type="number" min="0" max="99999" value="100" required></label>
            <label title="最佳分数连续几轮没有提高就提前结束">无提升停轮<input id="studyPatience" type="number" min="1" max="20" value="2" required></label>
          </div>
          <div id="studyPlanSummary" role="status"></div>
          <small id="studyLimitHelp"></small>
          <div class="study-actions"><button id="studyAutoStart" class="primary" type="button">开始自动迭代</button>
          <button type="button" id="studyPause" hidden>暂停</button><button id="studyStop" type="button" hidden>停止</button></div>
        </details>
      </section>
      <section class="study-report">
        <div class="study-versions"><label>当前版本<select id="reverseResearchVersions" title="下一轮从这个版本继续优化"></select></label><label>对照版本<select id="studyCompare" title="只在这里并排查看，不改变下轮的起点"></select></label></div>
        <div id="studyReport"></div>
        <details id="studyReading"><summary>如何对照和使用结果</summary>
          <p>「当前版本」决定从哪版继续。「对照版本」只供并排查看；选中的实际生成图才会和目标图一起交给模型对比。</p>
          <p>「复制提示词」不改画稿。「预览填入」确认后才写入。「试生成 1 张」用当前版本和生图设置出图，需另行确认报价。</p>
          <p>自动迭代时，每张按构图、主体、画风和光色评分。分数是 AI 的判断，不是相似率。「最佳」指当前示例可用的历史最高分。</p>
        </details>
        <div class="study-actions"><button type="button" id="studyBest" hidden>最佳</button><button type="button" id="studyCopy" class="quiet">复制提示词</button><button type="button" id="studyApply" class="quiet">预览填入</button><button type="button" id="studyTrial" class="accent-btn">试生成 1 张</button></div>
      </section>
    </div><div id="studyProgress" hidden><progress aria-label="已评分张数"></progress><span></span></div>
    <div id="studyStatus" role="status"></div>`;
  document.body.append(dialog);
  const versions=$('reverseResearchVersions'),compare=$('studyCompare'),result=$('studyResult'),run=$('reverseResearchRun');
  let book=null,busy=false,preview=0;
  const current=()=>book?.versions[Number(versions.value)-1];
  const active=()=>book&&!workflowActive&&!switchingImage&&selected?.id===book.image_id&&draftImageId===book.image_id;
  const status=(text,error=false)=>{const el=$('studyStatus');el.textContent=text;el.classList.toggle('error',error);};
  function controls(){
    const has=!!current();
    run.disabled=busy||!book||book.example_missing;
    $('studyAutoStart').disabled=run.disabled;
    for(const field of dialog.querySelectorAll('#studyProvider,.study-limits input'))field.disabled=busy;
    const best=book&&bestVersion();
    $('studyBest').hidden=!best;$('studyBest').disabled=busy;
    if(best)$('studyBest').textContent='最佳 V'+best.version+' · '+best.score+' 分';
    run.textContent=has?'基于 V'+versions.value+' 迭代':'开始反推';
    for(const id of ['studyCopy','studyApply','studyTrial'])$(id).disabled=busy||!has;
    for(const id of ['studyGoal','studyImport','studyOnline'])$(id).disabled=busy;
    versions.disabled=busy||!book?.versions.length;
    compare.disabled=busy||!has||book.versions.length<2;
    result.disabled=busy||!book?.results.length;
  }
  const perform=fn=>async()=>{
    if(busy){if(!dialog.open)dialog.showModal();return;}
    busy=true;controls();
    try{await fn();}
    catch(error){
      status(error.message||String(error),true);
      if(!dialog.open)toast('反推研究：'+(error.message||String(error)),true);
    }
    finally{busy=false;controls();}
  };
  function entry(host,tag,text){
    const el=document.createElement(tag);el.textContent=text;host.append(el);return el;
  }
  function report(){
    const v=current(),host=$('studyReport');host.replaceChildren();controls();
    if(!v){
      entry(host,'strong','第一次用，先试单轮分析');
      const path=entry(host,'ol','');path.className='study-welcome';
      const ready=book&&!book.example_missing;
      for(const [title,hint] of [
        [ready?'已选目标图':'先导入一张目标图',ready?'看一下左边的示例。想换一张就点「导入示例图」。':'点右上角「导入示例图」，支持 PNG、JPG 和 WebP。'],
        ['选择看图工具','上方可选当前助手 API 或已登录的本机 Codex。只分析不用连接 NovelAI 生图账号。'],
        ['点「开始反推」','可以先写本轮重点，也可以留空。AI 分析画面、匹配画师串并给出提示词，不会直接出图。']
      ]){
        const step=entry(path,'li','');
        entry(step,'b',title);entry(step,'p',hint);
      }
      entry(host,'strong','想让它自己试图、比较、再改');
      entry(host,'p','展开「自动迭代」。首次可先试 2 轮、每轮 1 张。确认报价后才开始，点「停止」结束。');
      return;
    }
    entry(host,'small','V'+v.number+(v.parent?' ← V'+v.parent:'')+' · '+v.model+(v.result_id?' · 已对照实图':'')+(v.goal?' · '+v.goal:''));
    if(v.auto){
      entry(host,'h3','自动研究 · 第 '+v.auto.round+' 轮 · 画师 ×'+v.auto.artist_percent/100+' · Guidance '+v.auto.scale);
      for(const review of v.auto.reviews){
        entry(host,'strong','AI 评分 '+review.score+'/100 · Seed '+review.seed);
        entry(host,'small',' · 构图 / 主体 / 画风 / 光色：'+review.marks.join(' / '));
        entry(host,'p',review.evidence+' · 下轮：'+review.fix);
      }
    }
    entry(host,'h3','画面分析');entry(host,'p',v.analysis);
    const match=v.candidates[v.choice-1];
    entry(host,'h3',match?'画师串 · '+match.source+' / '+match.name:'画师串 · 本轮未采用');
    if(match)entry(host,'code',match.text);
    entry(host,'p',v.rationale);
    const details=entry(host,'details','');
    entry(details,'summary','检索依据 · '+v.candidates.length+' 组候选');
    entry(details,'p',v.keywords.join(' / '));
    for(const c of v.candidates)entry(details,'p',c.source+' · '+c.name+'：'+c.text);
    entry(host,'h3','下轮建议');entry(host,'p',v.next_test);
    const columns=entry(host,'div','');columns.className='study-prompts';
    for(const item of [book.versions[Number(compare.value)-1],v]){
      if(!item)continue;
      const block=entry(columns,'section','');entry(block,'h3','V'+item.number+' · 提示词');
      const trial=topReview(item)?.image_id||item.trials.findLast(id=>book.results.some(row=>row.id===id));
      if(trial&&compare.value){
        const photo=entry(block,'img','');photo.alt='V'+item.number+' 对照试图';
        photo.dataset.trial=trial;photo.hidden=true;
      }
      for(const [i,owner] of [item.prompt,...item.prompt.characters].entries()){
        entry(block,'strong',i?owner.name:'画面');entry(block,'p',owner.positive);
        if(owner.negative)entry(block,'p','负面：'+owner.negative).className='study-negative';
      }
    }
    host.scrollTop=0;
  }
  async function images(){
    const revision=++preview,source=$('studySample'),target=$('studyGenerated'),id=result.value;
    source.hidden=target.hidden=true;$('studyNoResult').hidden=!!id;
    if(!book||book.example_missing)return;
    const trials=$('studyReport').querySelectorAll('img[data-trial]');
    const ids=new Set([book.example_id,...Array.from(trials,el=>el.dataset.trial)]);
    if(id)ids.add(id);
    const thumbs=await api.image_lineage_thumbnails([...ids]);
    if(preview!==revision)return;
    if(!thumbs[book.example_id]||(id&&!thumbs[id]))throw new Error('图片缺失，请重新选择');
    for(const el of trials){
      const url=thumbs[el.dataset.trial];
      if(url){el.src=url;el.hidden=false;}
    }
    source.src=thumbs[book.example_id];source.hidden=false;
    if(id){target.src=thumbs[id];target.hidden=false;}
  }
  function chooseVersion(){
    const v=current();compare.replaceChildren(new Option('不对照',''));
    for(const item of book.versions)if(item!==v)compare.add(new Option('V'+item.number,String(item.number)));
    if(v?.parent)compare.value=String(v.parent);
    const trial=(v&&topReview(v)?.image_id)||v?.trials.at(-1)||v?.result_id;
    result.value=book.results.some(r=>r.id===trial)?trial:'';
    report();return images();
  }
  async function load(number=null){
    const id=draftImageId;
    book=null;versions.replaceChildren(new Option('新建版本',''));
    result.replaceChildren(new Option('不对照实图',''));compare.replaceChildren();
    $('studyTitle').textContent='目标示例';providerLabel();
    report();await images();
    if(workflowActive||switchingImage||!id||selected?.id!==id){
      status('请在普通图片区选择一张图，或导入示例图。');return;
    }
    book=await api.reverse_research_state(id);
    if(!active()){book=null;throw new Error('图片已切换，请重新打开研究');}
    $('studyTitle').textContent='示例 · '+book.example_title;
    for(const item of book.versions)versions.add(new Option('V'+item.number+(item.parent?' ← V'+item.parent:''),String(item.number)));
    for(const row of book.results){
      const v=book.versions.find(v=>v.trials.includes(row.id));
      const review=v?.auto?.reviews.find(r=>r.image_id===row.id);
      result.add(new Option((v?'V'+v.number+' · ':'')+(review?review.score+' 分 · ':'')+row.title,row.id));
    }
    if(book.versions.length)versions.value=String(number??book.versions.length);
    await chooseVersion();
    status(book.example_missing?'原示例已删除，无法继续分析。':'',book.example_missing);
  }
  open.onclick=perform(async()=>{dialog.showModal();$('studyGoal').value='';await load();});
  $('studyClose').onclick=()=>dialog.close();
  $('studyImport').onclick=()=>$('studyFile').click();
  $('studyFile').onchange=perform(async()=>{
    const file=$('studyFile').files[0];$('studyFile').value='';if(!file)return;
    if(workflowActive)throw new Error('请先返回普通图片工作区');
    await importReversePromptImage(file);$('studyGoal').value='';await load();
  });
  result.onchange=perform(images);versions.onchange=perform(chooseVersion);compare.onchange=perform(()=>{report();return images();});
  run.onclick=perform(async()=>{
    if(!active()||chatActionsBusy())throw new Error('请等待图片和模型就绪后重新选择');
    const selection=studySelection();
    const parent=current()?.number??null,source=book.image_id;
    status('正在分析画面、检索画师串并优化提示词…');
    const v=await api.reverse_research_run(source,book.example_id,result.value||null,parent,$('studyGoal').value.trim(),
      $('studyOnline').checked,selection,effectiveSendFilter());
    if(!dialog.open||!active()){toast('研究版本已保存到原图');return;}
    await load(v.number);status('已保存 V'+v.number+'，未改动画稿。');
  });

  function studySelection(){
    if($('studyProvider').value==='codex'){
      return {pid:'local_codex',model:'Codex CLI',workspace_id:'image:'+book.image_id,reasoning:{},chatgpt_profile_id:null};
    }
    const selection=aiRequestSelection();
    selection.chatgpt_profile_id=selection.pid==='chatgpt'?chatState.active:null;
    return selection;
  }
  function providerLabel(){
    const local=$('studyProvider').value==='codex';
    $('studyModel').textContent=local?'Codex CLI · 独立会话':currentAIModel()||'未选择看图模型';
    $('studyCodexInfo').hidden=!local;
    $('studyProviderTip').textContent=local||currentAIModel()?'':'使用助手时，请先在「连接与模型」选支持看图的模型。';
  }
  $('studyProvider').onchange=providerLabel;
  function topReview(item){
    return item.auto?.reviews.filter(r=>book.results.some(row=>row.id===r.image_id))
      .reduce((best,r)=>!best||r.score>best.score?r:best,null);
  }
  function bestVersion(){
    return book.versions.map(topReview).filter(Boolean).sort((a,b)=>b.score-a.score)[0];
  }
  $('studyBest').onclick=perform(async()=>{
    versions.value=String(bestVersion().version);
    await chooseVersion();
    status('已定位历史最高分版本，未改动画稿。');
  });

  const limits=dialog.querySelector('.study-limits');
  function explainPlan(){
    const fields=Array.from(limits.querySelectorAll('input'));
    const invalid=fields.find(el=>!Number.isInteger(el.valueAsNumber)||el.valueAsNumber<Number(el.min)||el.valueAsNumber>Number(el.max));
    const [rounds,batch,budget,patience]=fields.map(el=>el.valueAsNumber);
    const count=rounds*batch,summary=$('studyPlanSummary');
    const error=invalid?invalid.parentElement.textContent.trim()+'：请填 '+invalid.min+'–'+invalid.max+' 的整数':
      count>50?'共 '+count+' 张，超过 50 张。每轮 '+batch+' 张时，最多设 '+Math.floor(50/batch)+' 轮。':'';
    summary.classList.toggle('error',!!error);
    summary.textContent=error||'最多 '+count+' 张 · AI 最多 '+(2*rounds+count)+' 次 · NovelAI 上限 '+budget+' 点';
    $('studyLimitHelp').textContent=error?'请调整上面的数字，不会自动修改或提交。':
      '连续 '+patience+' 轮未提升即停。'+(budget===0?'0 点仅允许当前零点报价。':'')+'每轮分析 2 次，每张评分 1 次，AI 用量另计。';
    return error;
  }
  limits.addEventListener('input',explainPlan);
  $('studyAutomation').addEventListener('toggle',explainPlan);
  explainPlan();

  let autoJob=null;
  const pause=$('studyPause'),stop=$('studyStop');
  function jobControls(){
    open.classList.toggle('is-running',!!autoJob);
    open.textContent=autoJob?'研究中':'反推研究';
    const progress=$('studyProgress');
    progress.hidden=!autoJob;
    $('studyClose').title=autoJob?'收起窗口，自动迭代继续运行':'关闭反推研究';
    $('studyAutoSummary').textContent=autoJob?(autoJob.paused?'自动迭代 · 暂停中':'自动迭代 · 运行中，收起仍会继续'):'自动迭代 · 跑图与评分';
    if(autoJob){
      const bar=progress.querySelector('progress');
      bar.max=autoJob.total;bar.value=autoJob.scored;
      progress.querySelector('span').textContent='已评分 '+autoJob.scored+' / '+autoJob.total+' 张 · 收起窗口不会停止';
    }
    pause.hidden=stop.hidden=!autoJob;
    pause.disabled=stop.disabled=!!autoJob?.stopped;
    pause.textContent=autoJob?.paused?'继续':'暂停';
  }
  pause.onclick=()=>{
    autoJob.paused=!autoJob.paused;
    jobControls();
    if(autoJob.paused)status('当前步骤完成后暂停，不会启动下一步。');
    else autoJob.wake?.();
  };
  stop.onclick=async()=>{
    const job=autoJob;
    job.stopped=true;jobControls();job.wake?.();
    status('正在停止，已提交的请求仍可能返回并计费。');
    const task=job.task;
    if(task)task.cancelled=true;
    try{
      await Promise.all([api.reverse_auto_stop(job.id),...(task?.pending.size?[api.cancel_generation([...task.pending])]:[])]);
    }catch(error){status('停止请求失败：'+error.message,true);}
  };
  $('studyAutoStart').onclick=perform(async()=>{
    if(!active()||chatActionsBusy())throw new Error('请等待工作区就绪');
    if(!$('accountBtn').classList.contains('connected'))throw new Error('请先连接 NovelAI 账号');
    const limitError=explainPlan();
    if(limitError)throw new Error(limitError);
    const stamp=chatEditorStamp(),base=clone(draft),advanced=advancedPromptsActive();
    const spec={image_id:book.image_id,example_id:book.example_id,result_id:result.value||null,
      version:current()?.number??null,selection:studySelection(),settings:clone(effectiveSendFilter()),
      goal:$('studyGoal').value.trim(),online:$('studyOnline').checked,folder:archiveFolder};
    for(const name of ['Rounds','Batch','Budget','Patience'])spec[name.toLowerCase()]=$('study'+name).valueAsNumber;
    const workspace=captureWorkspaceSendFilter();
    const seed=String(base.seed).trim()===''?crypto.getRandomValues(new Uint32Array(1))[0]:Number(base.seed)>>>0;
    status('正在核对预算…');
    const {id,quote,ai_calls}=await api.reverse_auto_prepare(spec,base);
    let state={phase:'plan',generated:0,round:0},job=null,finished='';
    try{
      if(!dialog.open||!active()||stamp!==chatEditorStamp())return;
      const note=spec.rounds+' 轮 × '+spec.batch+' 张，连续 '+spec.patience+' 轮无提升即停。NovelAI 上限 '+spec.budget+' 点，涨价停止。\n'
        +spec.selection.model+' 分析和评分最多 '+ai_calls+' 次，AI 用量另计。发送目标图、试生成图和相关提示词。关闭窗口仍会继续；请用「停止」结束。';
      if(!await confirmSequenceQuote('自动研究',quote.count,null,quote,note)){status('已取消，未启动研究');return;}
      if(!dialog.open||!active()||stamp!==chatEditorStamp())throw new Error('画稿有变化，请重新确认');
      job=autoJob={id,paused:false,stopped:false,task:null,total:quote.count,scored:0};
      jobControls();
      while(!job.stopped&&state.phase!=='done'){
        if(job.paused){
          status('已暂停 · 已生成 '+state.generated+' 张，点继续恢复本批。');
          await new Promise(resolve=>job.wake=resolve);job.wake=null;
          if(job.stopped)break;
        }
        const action=state.phase;
        const label=action==='plan'?'分析并优化提示词':action==='score'?'AI 对照评分':'试生成第 '+(state.generated%spec.batch+1)+' 张';
        status('第 '+(state.round+(action==='plan'?1:0))+'/'+spec.rounds+' 轮 · '+label+(state.best?' · 最佳 V'+state.best.version+' · '+state.best.score+' 分':''));
        if(action==='generate'){
          const v=state.version;
          const plan=planPromptImport(parseStructuredPromptImport(JSON.stringify(v.prompt)),base,null,advanced);
          const frame={...plan.draft,count:1,advanced_prompts_enabled:advanced,scale:v.auto.scale,seed:(seed+state.generated%spec.batch)>>>0};
          const task=job.task={imageId:spec.image_id,...workspace,job:frame,frames:[frame],filter:spec.settings,
            folder:spec.folder,count:1,started:0,completed:0,cancelled:false,pending:new Set(),states:{},failed:[],
            characterSortOptions:null,resultIds:[],id:++generationJobSerial,maxCost:quote.per_image,continuous:true,
            generateFrame:(image,price,request)=>api.reverse_auto_generate(id,image,request)};
          await runGenerationTask(task,false);
          job.task=null;
          if(!task.resultIds.length){job.stopped=true;break;}
          state={...state,phase:'score',generated:state.generated+1};
        }else{
          state=await api.reverse_auto_step(id,action);
          if(action==='score'){
            job.scored=state.generated;jobControls();
            if(dialog.open&&active())await load(state.version.number);
          }
        }
      }
      finished=(job.stopped?'已停止':state.reason)+' · 已生成 '+state.generated+' 张'+
        (state.best?' · 最佳 V'+state.best.version+' · '+state.best.score+' 分':'');
    }catch(error){
      if(!job?.stopped||!String(error.message||error).includes('自动研究已停止'))throw error;
      finished='已停止，已生成的图片保留在图库。';
    }finally{
      autoJob=null;jobControls();
      await api.reverse_auto_close(id);
      if(job&&dialog.open&&active())await load(state.best?.version??state.version?.number);
    }
    status(finished);
    if(!dialog.open)toast('反推研究 · '+finished);
  });

  $('studyCopy').onclick=()=>copyText(JSON.stringify(current().prompt,null,2));
  $('studyApply').onclick=perform(async()=>{
    if(!active())throw new Error('图片已切换，请重新打开研究');
    dialog.close();openPromptPaste(JSON.stringify(current().prompt,null,2));
  });
  $('studyTrial').onclick=perform(async()=>{
    if(!active())throw new Error('图片已切换，请重新打开研究');
    if(!$('accountBtn').classList.contains('connected'))throw new Error('请先连接 NovelAI 账号');
    const v=current(),stamp=chatEditorStamp(),source=book.image_id,example=book.example_id;
    const plan=planPromptImport(parseStructuredPromptImport(JSON.stringify(v.prompt)),draft);
    const frame={...plan.draft,count:1,advanced_prompts_enabled:advancedPromptsActive()};
    if(v.auto)frame.scale=v.auto.scale;
    frame.seed=String(frame.seed).trim()===''?crypto.getRandomValues(new Uint32Array(1))[0]:Number(frame.seed)>>>0;
    const task={imageId:source,...captureWorkspaceSendFilter(),job:frame,frames:[frame],filter:effectiveSendFilter(),
      folder:archiveFolder,count:1,started:0,completed:0,cancelled:false,pending:new Set(),states:{},failed:[],characterSortOptions:null,resultIds:[]};
    const quote=await api.quote_cost(frame,true);
    if(!quote.affordable)throw new Error('点数不足：预计 '+quote.total+' 点');
    if(!dialog.open||!active()||stamp!==chatEditorStamp())return;
    if(!await confirmSequenceQuote('试生成 V'+v.number,1,null,quote)){status('已取消，未提交试生成');return;}
    if(!dialog.open||!active()||stamp!==chatEditorStamp())throw new Error('工作区已改变，未提交试生成');
    task.id=++generationJobSerial;task.maxCost=quote.per_image;status('正在试生成 1 张…');
    await runGenerationTask(task,false);
    if(!task.resultIds.length){status('试生成已取消');return;}
    await api.reverse_research_link(source,example,v.number,task.resultIds[0]);
    if(dialog.open&&active()){await load(v.number);status('已关联 V'+v.number+' 的试生成图，可基于实图继续迭代。');}
  });
}

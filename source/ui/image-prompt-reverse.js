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

// AI 助手连接与输入分组；按用户要求精简侧栏及对话入口，保留现有任务链路。
let reverseThumbKey='',reverseThumbEpoch=0;

function tidyAIPanel(){
  const panel=$('chatPanel');if(!panel||panel.dataset.tidy)return;
  const composer=panel.querySelector('.v2-ai-composer');
  if(!composer)return;
  panel.dataset.tidy='1';
  // 自动生图和写入目标同排，不再占用附件工具条的第二行。
  const auto=panel.querySelector('.ai-auto-generation');
  if(auto){
    const tools=document.createElement('div');tools.className='ai-prompt-tools';
    const target=$('v2AITarget');
    target.before(tools);tools.append(target,auto);
  }
  // 反推：缩略图与能力提示
  const drop=$('reversePromptDrop');
  if(drop&&!$('reverseExampleThumb')){
    const thumb=document.createElement('div');thumb.className='reverse-thumb';
    thumb.innerHTML='<img id="reverseExampleThumb" alt="示例图" hidden><span id="reverseThumbEmpty">拖入 / 粘贴</span>';
    drop.prepend(thumb);
    const hint=document.createElement('div');hint.id='reverseCapability';hint.className='reverse-capability';
    const model=$('reversePromptModel');if(model){model.replaceWith(hint);hint.append(model);}
    const badge=document.createElement('span');badge.id='reverseSummaryBadge';badge.className='reverse-summary-badge';
    $('reversePromptPanel')?.querySelector('summary')?.append(badge);
  }
}

function reverseCapabilityState(){
  const model=currentAIModel();
  if(!model)return {level:'warn',text:'先在上方选择看图模型'};
  const input=aiOptions&&aiOptions.model===model?aiOptions.image_input:undefined;
  if(input===false)return {level:'error',text:'当前模型不支持看图，请在上方换一个支持看图的模型'};
  if(input===true)return {level:'ok',text:'用 '+model+' 看图'};
  return {level:'warn',text:model+' 未声明看图能力，可以尝试'};
}

function tidyReverseUI(){
  const panel=$('reversePromptPanel');if(!panel||!$('reverseExampleThumb'))return;
  const state=typeof reversePromptContext==='function'?reversePromptContext():null;
  const cap=reverseCapabilityState();
  const hint=$('reverseCapability');hint.dataset.level=cap.level;$('reversePromptModel').textContent=cap.text;
  $('reverseSummaryBadge').textContent=state?(state.example_missing?'示例缺失':state.example_title):'';
  const key=state&&!state.example_missing?state.example_id:'';
  if(key===reverseThumbKey)return;
  reverseThumbKey=key;const epoch=++reverseThumbEpoch;
  const img=$('reverseExampleThumb'),empty=$('reverseThumbEmpty');
  img.hidden=true;img.removeAttribute('src');empty.hidden=false;empty.title='';empty.textContent=key?'读取中…':'拖入 / 粘贴';
  if(!key)return;
  api.image_lineage_thumbnails([key]).then(thumbs=>{
    if(epoch!==reverseThumbEpoch)return;
    if(!thumbs[key]){empty.textContent='缩略图缺失';return;}
    img.src=thumbs[key];img.hidden=false;empty.hidden=true;
  }).catch(error=>{
    if(epoch!==reverseThumbEpoch)return;
    empty.textContent='预览读取失败';empty.title=error.message||String(error);
  });
}

let uiTidyBound=false;
function bindUITidy(){
  tidyAIPanel();
  if(uiTidyBound)return;
  uiTidyBound=true;
  if(typeof syncReversePromptUI==='function'){
    const original=syncReversePromptUI;
    syncReversePromptUI=function(...args){const result=original.apply(this,args);tidyReverseUI();return result;};
  }
  if(typeof renderAIOptionChoices==='function'){
    const original=renderAIOptionChoices;
    renderAIOptionChoices=function(...args){const result=original.apply(this,args);syncReversePromptUI();return result;};
  }
  // 反推区展开时可直接 Ctrl+V 粘贴示例图（焦点不在输入框时）
  document.addEventListener('paste',event=>{
    const panel=$('reversePromptPanel');if(!panel||!panel.open)return;
    const active=document.activeElement;
    if(active&&(/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)||active.isContentEditable))return;
    if(document.querySelector('dialog[open]'))return;
    const file=[...(event.clipboardData?.files||[])].find(f=>/^image\/(png|jpeg|webp)$/.test(f.type));
    if(!file)return;
    event.preventDefault();
    void importReversePromptImage(file).catch(error=>toast(error.message||String(error),true));
  });
  tidyReverseUI();
}

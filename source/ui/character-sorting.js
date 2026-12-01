'use strict';
let characterSortSettings={mode:'auto',auto_generate:true},characterSortSettingsReady=false,characterSortSaving=Promise.resolve();
const generatedCharacterSortIds=new Set();
function characterSourceLabel(mode){return {image:'看图',prompt:'提示词',legacy:'旧记录'}[mode];}
function syncCharacterSortingUI(){
  const input=$('characterSortMode');if(!input)return;
  input.value=characterSortSettings.mode;$('generatedCharacterSort').checked=characterSortSettings.auto_generate;
  const support=imageNamingOptions?.image_input,mode=characterSortSettings.mode;
  $('characterSortSourceHint').textContent=mode==='prompt'?'仅按提示词':support===false?(mode==='image'?'所选模型不支持图片':'文字模型 · 按提示词'):support===true?'直接看图识别':'优先看图 · 能力未声明';
  $('characterSortRetry').disabled=!imageNamingReady()||!!imageOrganizeBatch?.running;
}
function saveCharacterSorting(){
  const snapshot={...characterSortSettings},write=()=>api.save_character_sort_settings(snapshot);
  characterSortSaving=characterSortSaving.then(write,write);return characterSortSaving;
}
async function bindCharacterSorting(){
  const row=document.createElement('div');row.className='character-sort-controls';
  row.innerHTML='<label>角色识别<select id="characterSortMode" aria-label="角色识别依据"><option value="auto">自动 · 优先看图</option><option value="image">始终看图</option><option value="prompt">仅提示词</option></select></label><button id="characterSortRetry" type="button" class="quiet">重试未识别</button><label class="character-sort-auto"><input id="generatedCharacterSort" type="checkbox">生图后自动归档</label><span id="characterSortSourceHint"></span>';
  $('imageAITools').append(row);$('characterSortRetry').title='只处理标记为未识别的图片，使用当前选择的模型；不会重跑已归档图片';
  $('generatedCharacterSort').title='生成图片先显示，角色归档在后台进行；每张图片一次 AI 请求，模型由上方选择';
  $('characterSortRetry').onclick=()=>requestImageAIBatchOrganize(true,true,true,true);
  const change=async()=>{
    const before={...characterSortSettings};characterSortSettings={mode:$('characterSortMode').value,auto_generate:$('generatedCharacterSort').checked};syncCharacterSortingUI();
    try{await saveCharacterSorting();}catch(error){characterSortSettings=before;syncCharacterSortingUI();toast('角色归档设置未保存：'+(error.message||String(error)),true);}
  };
  $('characterSortMode').onchange=change;$('generatedCharacterSort').onchange=change;
  characterSortSettings=await api.character_sort_settings();characterSortSettingsReady=true;syncCharacterSortingUI();
}
async function captureGeneratedCharacterSort(){
  const state=imageNamingState?clone(imageNamingState):null,settings=characterSortSettingsReady?{...characterSortSettings}:null;
  const ready=!!state&&imageNamingOptions?.pid===state.active&&imageNamingOptions?.model===state.profiles[state.active]?.model;
  try{return await api.generated_character_sort_options(state,settings,ready);}
  catch(error){return {error:error.message||String(error)};}
}
function queueGeneratedCharacterSort(jobs,title){
  for(const {image_id:id,request_id:requestId,options} of jobs){
    if(generatedCharacterSortIds.has(id))continue;generatedCharacterSortIds.add(id);
    if(options.error){toast('图片已生成；自动归档未提交：'+options.error,true);continue;}
    void runImageAIAction({id,title},{...options,requestId},true,true).catch(error=>toast('图片已生成；归档状态更新失败：'+(error.message||String(error)),true));
  }
}
function characterSortBadge(image){
  return image.character_sort?.status==='unrecognized'?'<em class="thumb-character-status" title="'+escapeHTML(image.character_sort.message)+'">未识别</em>':'';
}

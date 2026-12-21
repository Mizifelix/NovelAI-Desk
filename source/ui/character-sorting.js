'use strict';
let characterSortSettings={mode:'auto',auto_generate:true,auto_rename_folder_role:false},characterSortSettingsReady=false,characterSortSaving=Promise.resolve(),generatedAutoOrganizeEnabled=true;
const generatedCharacterSortIds=new Set();
function characterSourceLabel(mode){return {image:'看图',prompt:'提示词',legacy:'旧记录'}[mode];}
function applyGeneratedAutoOrganize(saved){
  generatedAutoOrganizeEnabled=saved!==false;
  if($('generatedAutoOrganize'))$('generatedAutoOrganize').checked=generatedAutoOrganizeEnabled;
}
function syncCharacterSortingUI(){
  const input=$('generatedCharacterSort');if(!input)return;
  input.checked=characterSortSettings.auto_generate;
  if($('generatedAutoOrganize'))$('generatedAutoOrganize').checked=generatedAutoOrganizeEnabled;
  if($('autoRenameFolderRole'))$('autoRenameFolderRole').checked=characterSortSettings.auto_rename_folder_role===true;
  if($('imageAINameMode')&&$('imageAINameMode').value!==characterSortSettings.mode)$('imageAINameMode').value=characterSortSettings.mode;
  const support=imageNamingOptions?.image_input,mode=characterSortSettings.mode;
  $('characterSortSourceHint').textContent=mode==='prompt'?'仅按提示词':support===false?(mode==='image'?'所选模型不支持图片':'文字模型 · 按提示词'):support===true?'直接看图识别':'优先看图 · 能力未声明';
  if($('characterSortRetry'))$('characterSortRetry').disabled=!imageNamingReady()||!!imageOrganizeBatch?.running;
}
function saveCharacterSorting(){
  const snapshot={...characterSortSettings},write=()=>api.save_character_sort_settings(snapshot);
  characterSortSaving=characterSortSaving.then(write,write);return characterSortSaving;
}
async function bindCharacterSorting(){
  const row=document.createElement('div');row.className='character-sort-controls';
  row.innerHTML='<label class="character-sort-auto"><input id="generatedCharacterSort" type="checkbox">生图后自动归档</label><label class="character-sort-auto"><input id="generatedAutoOrganize" type="checkbox">生图同时 AI 命名</label><label class="character-sort-auto"><input id="autoRenameFolderRole" type="checkbox">命中已有文件夹自动改名</label><button id="characterSortRetry" type="button" class="text-btn">重试未识别</button><span id="characterSortSourceHint"></span>';
  ($('imageAITools').querySelector('.image-ai-tools-body')||$('imageAITools')).append(row);
  $('generatedCharacterSort').title='生图完成后后台自动调用上方 AI 模型整理归档，不卡住生图';
  $('generatedAutoOrganize').title='生图自动归档时同时由 AI 生成中文名称并按首角色归入文件夹';
  $('characterSortRetry').title='只重跑先前未识别的图片';
  $('characterSortRetry').onclick=()=>requestImageAIBatchOrganize(generatedAutoOrganizeEnabled,true,!generatedAutoOrganizeEnabled,true,true,false);
  const change=async()=>{
    const before={...characterSortSettings};
    characterSortSettings={mode:$('imageAINameMode')?.value||characterSortSettings.mode,auto_generate:$('generatedCharacterSort').checked,auto_rename_folder_role:$('autoRenameFolderRole').checked};
    syncCharacterSortingUI();
    try{await saveCharacterSorting();}catch(error){characterSortSettings=before;syncCharacterSortingUI();toast('角色归档设置未保存：'+(error.message||String(error)),true);}
  };
  $('generatedCharacterSort').onchange=change;$('autoRenameFolderRole').onchange=change;
  $('generatedAutoOrganize').onchange=async()=>{
    const enabled=$('generatedAutoOrganize').checked;generatedAutoOrganizeEnabled=enabled;
    try{await api.set_generated_auto_organize(enabled);}catch(error){applyGeneratedAutoOrganize(!enabled);toast('自动命名设置未保存：'+(error.message||String(error)),true);}
  };
  characterSortSettings=await api.character_sort_settings();characterSortSettingsReady=true;syncCharacterSortingUI();
}
async function captureGeneratedCharacterSort(){
  const state=imageNamingState?clone(imageNamingState):null,settings=characterSortSettingsReady?{...characterSortSettings}:null;
  const ready=!!state&&imageNamingOptions?.pid===state.active&&imageNamingOptions?.model===state.profiles[state.active]?.model;
  try{return await api.generated_character_sort_options(state,settings,ready,$('autoCleanupEmptyFolders')?.checked!==false,generatedAutoOrganizeEnabled);}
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

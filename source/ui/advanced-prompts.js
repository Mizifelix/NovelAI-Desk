'use strict';
let advancedPromptsEnabled=false;
function advancedPromptsActive(){return advancedPromptsEnabled;}
function effectiveSendFilter(settings=sendFilter,enabled=advancedPromptsActive()){
  return clone({...settings,enabled:enabled&&settings.enabled});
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

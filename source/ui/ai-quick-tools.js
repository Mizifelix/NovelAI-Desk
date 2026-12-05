let aiQuickTools={instructions:[],presets:[],default_preset:null},aiQuickApplying=false,aiQuickSaveSnapshot=null,aiQuickSaving=false;
let aiSkills={items:[],enabled:[]},aiSkillsSaving=false;
const aiDefaultInstructionsStaged=new Set(),aiQuickWorkspacePresets=new Map();
let aiQuickPresetChange=Promise.resolve();
function aiSkillSelection(){return [...aiSkills.enabled];}
function renderAISkills(){
  if(!$('aiSkillList'))return;
  $('aiSkillList').replaceChildren(...aiSkills.items.map(item=>{
    const label=document.createElement('label'),input=document.createElement('input'),body=document.createElement('span'),title=document.createElement('strong'),description=document.createElement('small');
    label.className='ai-skill-item';input.type='checkbox';input.value=item.id;input.checked=aiSkills.enabled.includes(item.id);input.disabled=aiSkillsSaving;
    title.textContent=item.title;description.textContent=item.description;body.append(title,description);label.append(input,body);
    input.onchange=()=>saveAISkills();return label;
  }));
  const names=aiSkills.items.filter(item=>aiSkills.enabled.includes(item.id)).map(item=>item.title);
  $('aiSkillSummary').textContent=names.length?'技能：'+names.join('、'):'技能：未启用';
}
async function saveAISkills(){
  if(aiSkillsSaving)return;
  const enabled=[...$('aiSkillList').querySelectorAll('input:checked')].map(input=>input.value);
  aiSkillsSaving=true;renderAISkills();
  try{aiSkills=await api.save_ai_skills(enabled);renderAISkills();}
  catch(error){quickToolError(error);aiSkills=await api.ai_skills();renderAISkills();}
  finally{aiSkillsSaving=false;renderAISkills();}
}
function renderAIQuickTools(){
  if(!$('aiQuickPreset'))return;
  const preset=$('aiQuickPreset').value,managed=$('aiQuickManagePreset').value,instruction=$('aiSavedInstruction').value;
  const choices=aiQuickTools.presets.map(x=>`<option value="${escapeHTML(x.id)}">${escapeHTML(x.title)}${x.id===aiQuickTools.default_preset?' · 默认':''}</option>`).join('');
  $('aiQuickPreset').innerHTML='<option value="">选择 AI 快捷预设</option>'+choices;
  if(aiQuickTools.presets.some(x=>x.id===preset))$('aiQuickPreset').value=preset;
  $('aiQuickManagePreset').innerHTML=choices;
  const next=aiQuickTools.presets.some(x=>x.id===managed)?managed:aiQuickTools.presets.some(x=>x.id===preset)?preset:aiQuickTools.presets[0]?.id;
  if(next)$('aiQuickManagePreset').value=next;
  const query=$('aiInstructionSearch').value.trim().toLocaleLowerCase();
  $('aiSavedInstruction').innerHTML=aiQuickTools.instructions.filter(x=>(x.title+'\n'+x.text).toLocaleLowerCase().includes(query)).map(x=>`<option value="${escapeHTML(x.id)}">${x.saved?'★ ':''}${escapeHTML(x.title)}</option>`).join('');
  if([...$('aiSavedInstruction').options].some(x=>x.value===instruction))$('aiSavedInstruction').value=instruction;
  else if($('aiSavedInstruction').options.length)$('aiSavedInstruction').selectedIndex=0;
  syncAIQuickPreset();
}
function aiQuickSelectionLabel(selection){
  return selection.model+' · '+aiOptionLabel('mode',selection.options.mode)+' · '+aiOptionLabel('effort',selection.options.effort)+' · '+aiOptionLabel('speed',selection.options.speed);
}
function syncAIQuickPreset(){
  const item=aiQuickTools.presets.find(x=>x.id===$('aiQuickManagePreset').value);
  $('aiQuickDefault').checked=!!item&&item.id===aiQuickTools.default_preset;
  for(const id of ['aiQuickDefault','aiQuickDelete','aiQuickUpdate','aiQuickManageApply'])$(id).disabled=!item;
  $('aiQuickManagedSummary').textContent=item?aiQuickSelectionLabel(item.selection):'';
  $('aiQuickManagedInstruction').textContent=item?item.instruction:'';
  const active=aiQuickTools.presets.find(x=>x.id===$('aiQuickPreset').value);
  $('aiQuickPreset').title=active?aiQuickSelectionLabel(active.selection):'选择已保存的配置，立即恢复模型、思考选项和指令';
  $('aiQuickApply').disabled=!active||aiQuickApplying;
}
function syncAIQuickWorkspacePreset(){
  if(!$('aiQuickPreset')||!aiOptionsReady())return;
  const pid=currentAI(),model=currentAIModel(),options=selectedAIOptions(),profileId=pid==='chatgpt'?chatState.active:null;
  const matching=aiQuickTools.presets.filter(x=>x.selection.pid===pid&&x.selection.model===model&&x.selection.profile_id===profileId&&['mode','effort','speed'].every(k=>x.selection.options[k]===options[k]));
  const remembered=currentAIWorkspace().startsWith('image:')?aiQuickTools.default_preset:aiQuickWorkspacePresets.get(currentAIWorkspace());
  const match=matching.find(x=>x.id===remembered)||matching.find(x=>x.instruction===$('chatInput').value.trim());
  $('aiQuickPreset').value=match?match.id:'';
  syncAIQuickPreset();
}
function stageSavedAIInstruction(text){
  $('chatInput').value=text;stashChatConversationDraft();$('chatInput').focus();
}
async function rememberSentAIInstruction(message){
  aiQuickTools=await api.remember_ai_instruction(message);renderAIQuickTools();
}
async function stageDefaultAIInstruction(id,revision){
  if(!id.startsWith('image:')&&aiDefaultInstructionsStaged.has(id))return;
  const text=await api.ai_default_instruction(id);
  if(!isAIWorkspaceCurrent(id,revision))return;
  aiDefaultInstructionsStaged.add(id);
  if(text&&!$('chatInput').value.trim())stageSavedAIInstruction(text);
}
function openAIQuickPresetSave(shortcutId=null){
  const {pid,model,reasoning}=clone(aiRequestSelection());
  const item=shortcutId===null?null:aiQuickTools.presets.find(x=>x.id===shortcutId);
  if(shortcutId!==null&&!item)throw new Error('请选择要更新的预设');
  aiQuickSaveSnapshot={shortcutId,selection:{pid,model,options:reasoning,profile_id:pid==='chatgpt'?chatState.active:null},instruction:$('chatInput').value};
  $('aiQuickSaveTitle').textContent=item?'更新这套 AI 预设':'将当前配置存为 AI 预设';
  $('aiQuickName').value=item?item.title:'';
  $('aiQuickSaveSummary').textContent=aiQuickSelectionLabel(aiQuickSaveSnapshot.selection);
  $('aiQuickSaveInstruction').value=aiQuickSaveSnapshot.instruction;
  $('aiQuickSaveInstruction').readOnly=true;
  $('aiQuickIncludeInstruction').checked=!!aiQuickSaveSnapshot.instruction.trim();
  $('aiQuickSave').textContent=item?'更新这套预设':'保存为新预设';
  $('aiQuickSaveStatus').textContent='';
  $('aiQuickSaveDialog').showModal();$('aiQuickName').focus();
}
async function saveAIQuickPreset(){
  if(aiQuickSaving)return;
  const snapshot=clone(aiQuickSaveSnapshot),title=$('aiQuickName').value.trim(),instruction=$('aiQuickIncludeInstruction').checked?snapshot.instruction:'';
  aiQuickSaving=true;$('aiQuickSave').disabled=true;$('aiQuickSaveCancel').disabled=true;
  try{
    aiQuickTools=await api.save_ai_shortcut(title,snapshot.selection,instruction,snapshot.shortcutId);
    const saved=aiQuickTools.presets.find(x=>snapshot.shortcutId===null?x.title===title:x.id===snapshot.shortcutId);
    renderAIQuickTools();$('aiQuickManagePreset').value=saved.id;syncAIQuickWorkspacePreset();syncAIQuickPreset();
    $('aiQuickSaveDialog').close();chatStatus(snapshot.shortcutId===null?'已存为新预设：'+saved.title:'已更新预设：'+saved.title);
  }catch(error){$('aiQuickSaveStatus').textContent=error.message||String(error);}
  finally{aiQuickSaving=false;$('aiQuickSave').disabled=false;$('aiQuickSaveCancel').disabled=false;}
}
async function applyAIQuickPreset(iid=$('aiQuickPreset').value){
  if(!iid||aiQuickApplying)return;
  const workspace=currentAIWorkspace(),revision=aiWorkspaceRevision;
  let finishChange;aiQuickPresetChange=new Promise(resolve=>{finishChange=resolve;});
  aiQuickApplying=true;$('aiQuickPreset').disabled=true;$('aiQuickApply').disabled=true;
  try{
    stashChatConversationDraft();stashAIWorkspaceView();await (aiWorkspaceSaves.get(workspace)||Promise.resolve());
    const result=await api.apply_ai_shortcut(iid,workspace);
    aiQuickTools.default_preset=result.default_preset;renderAIQuickTools();
    aiWorkspaceStates.set(workspace,result.state);aiQuickWorkspacePresets.set(workspace,iid);
    if(!isAIWorkspaceCurrent(workspace,revision))return;
    await restoreAIWorkspace();
    if(!isAIWorkspaceCurrent(workspace,revision))return;
    if(result.instruction)stageSavedAIInstruction(result.instruction);
    $('aiQuickPreset').value=iid;syncAIQuickPreset();chatStatus('已调用：'+aiQuickTools.presets.find(x=>x.id===iid).title);
  }catch(error){quickToolError(error);}
  finally{aiQuickApplying=false;$('aiQuickPreset').disabled=false;syncAIQuickPreset();finishChange();}
}
function quickToolError(error){
  const message=error.message||String(error);chatStatus(message,true);
  if($('aiQuickLibrary').open)$('aiQuickManagerStatus').textContent=message;
}
async function bindAIQuickTools(){
  const panel=document.createElement('div');panel.id='aiQuickPresetBar';panel.className='ai-quick-tools';
  panel.innerHTML=`<div class="ai-quick-row"><select id="aiQuickPreset" aria-label="调用 AI 快捷预设"><option value="">选择 AI 快捷预设</option></select><button id="aiQuickApply" type="button" class="quiet">调用</button><button id="aiQuickSaveNew" type="button" class="quiet">存为预设</button><button id="aiSkillToggle" type="button" class="quiet"><span id="aiSkillSummary">技能：未启用</span></button><button id="aiQuickLibraryToggle" type="button" class="quiet">管理 / 指令</button></div>
  <dialog id="aiSkillDialog" aria-label="AI 技能"><div class="ai-quick-row"><strong>AI 技能</strong><button id="aiSkillClose" type="button" class="quiet">关闭</button></div><div id="aiSkillList"></div><small class="ai-skill-note">所选技能适用于任意 AI 连接的提示词生成、改写、看图反推和连续出图；不改变图片命名与角色归档。</small><div id="aiSkillStatus" class="chat-status error"></div></dialog>
  <dialog id="aiQuickLibrary" aria-label="指令库与 AI 预设"><div class="ai-quick-row"><strong>AI 快捷预设</strong><button id="aiQuickLibraryClose" type="button" class="quiet">关闭</button></div>
    <select id="aiQuickManagePreset" size="4" aria-label="管理已保存的 AI 预设"></select>
    <div id="aiQuickManagedSummary" class="ai-quick-summary"></div><div id="aiQuickManagedInstruction" class="ai-quick-instruction"></div>
    <div class="ai-quick-row"><button id="aiQuickManageApply" type="button">调用这套</button><button id="aiQuickUpdate" type="button">用当前配置更新</button><button id="aiQuickDelete" type="button" class="quiet">删除预设</button></div>
    <label class="ai-quick-default"><input id="aiQuickDefault" type="checkbox">切图默认使用这套</label>
    <div id="aiQuickManagerStatus" class="chat-status error"></div>
    <hr><strong>指令库</strong><input id="aiInstructionSearch" placeholder="搜索已保存 / 已发送指令" aria-label="搜索指令">
    <select id="aiSavedInstruction" size="4" aria-label="已存指令"></select>
    <div class="ai-quick-row"><input id="aiInstructionName" placeholder="指令名称" aria-label="指令名称"><button id="aiInstructionSave" type="button">保存输入框指令</button></div>
    <div class="ai-quick-row"><button id="aiInstructionUse" type="button">填入指令</button><button id="aiInstructionCopy" type="button" class="quiet">复制指令</button><button id="aiInstructionDelete" type="button" class="quiet">删除指令</button></div>
  </dialog>
  <dialog id="aiQuickSaveDialog" aria-labelledby="aiQuickSaveTitle"><form id="aiQuickSaveForm">
    <h2 id="aiQuickSaveTitle">将当前配置存为 AI 预设</h2><div id="aiQuickSaveSummary" class="ai-quick-summary"></div>
    <input id="aiQuickName" placeholder="给这套配置起个名字" aria-label="AI 预设名称" required>
    <label class="ai-quick-default"><input id="aiQuickIncludeInstruction" type="checkbox">同时保存当前输入框指令</label>
    <textarea id="aiQuickSaveInstruction" aria-label="当前指令快照" readonly></textarea><div id="aiQuickSaveStatus" class="chat-status error"></div>
    <div class="ai-quick-row"><button id="aiQuickSaveCancel" type="button" class="quiet">取消</button><button id="aiQuickSave" type="submit">保存为新预设</button></div>
  </form></dialog>`;
  $('aiProvider').closest('.ai-source-row').after(panel);
  document.body.append($('aiSkillDialog'),$('aiQuickLibrary'),$('aiQuickSaveDialog'));
  const run=fn=>async()=>{try{await fn();}catch(error){quickToolError(error);}};
  $('aiQuickLibraryToggle').onclick=()=>{
    if($('aiQuickPreset').value)$('aiQuickManagePreset').value=$('aiQuickPreset').value;
    $('aiQuickManagerStatus').textContent='';syncAIQuickPreset();$('aiQuickLibrary').showModal();
  };
  $('aiSkillToggle').onclick=()=>{$('aiSkillStatus').textContent='';renderAISkills();$('aiSkillDialog').showModal();};
  $('aiSkillClose').onclick=()=>$('aiSkillDialog').close();
  $('aiQuickLibraryClose').onclick=()=>$('aiQuickLibrary').close();
  $('aiQuickSaveNew').onclick=run(()=>openAIQuickPresetSave());
  $('aiQuickSaveForm').onsubmit=e=>{e.preventDefault();return saveAIQuickPreset();};
  $('aiQuickSaveCancel').onclick=()=>$('aiQuickSaveDialog').close();
  $('aiQuickSaveDialog').addEventListener('cancel',e=>{if(aiQuickSaving)e.preventDefault();});
  $('aiQuickPreset').onchange=()=>applyAIQuickPreset();$('aiQuickApply').onclick=()=>applyAIQuickPreset();
  $('aiQuickManagePreset').onchange=syncAIQuickPreset;
  $('aiQuickManageApply').onclick=()=>{const id=$('aiQuickManagePreset').value;$('aiQuickLibrary').close();return applyAIQuickPreset(id);};
  $('aiQuickUpdate').onclick=run(()=>openAIQuickPresetSave($('aiQuickManagePreset').value));
  $('aiInstructionSearch').oninput=renderAIQuickTools;
  $('aiInstructionUse').onclick=()=>{
    const item=aiQuickTools.instructions.find(x=>x.id===$('aiSavedInstruction').value);
    if(item){$('aiQuickLibrary').close();stageSavedAIInstruction(item.text);$('aiInstructionName').value=item.title;}
  };
  $('aiSavedInstruction').ondblclick=$('aiInstructionUse').onclick;
  $('aiInstructionCopy').onclick=()=>{const item=aiQuickTools.instructions.find(x=>x.id===$('aiSavedInstruction').value);if(item)copyText(item.text);};
  $('aiInstructionSave').onclick=run(async()=>{
    const body=$('chatInput').value.trim(),title=$('aiInstructionName').value.trim();
    aiQuickTools=await api.remember_ai_instruction(body,title||null);renderAIQuickTools();chatStatus('指令已保存');
  });
  $('aiInstructionDelete').onclick=run(async()=>{aiQuickTools=await api.delete_ai_shortcut('instructions',$('aiSavedInstruction').value);renderAIQuickTools();});
  $('aiQuickDefault').onchange=run(async()=>{
    if($('aiQuickDefault').checked)await applyAIQuickPreset($('aiQuickManagePreset').value);
    else{aiQuickTools=await api.default_ai_shortcut(null);renderAIQuickTools();}
  });
  $('aiQuickDelete').onclick=run(async()=>{aiQuickTools=await api.delete_ai_shortcut('presets',$('aiQuickManagePreset').value);renderAIQuickTools();});
  [aiQuickTools,aiSkills]=await Promise.all([api.ai_quick_tools(),api.ai_skills()]);renderAIQuickTools();renderAISkills();syncAIQuickWorkspacePreset();
}

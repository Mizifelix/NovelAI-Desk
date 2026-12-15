let aiQuickTools={instructions:[],presets:[],default_preset:null},aiQuickApplying=false,aiQuickSaveSnapshot=null,aiQuickSaving=false;
let aiSkills={items:[],enabled:[]},aiSkillsSaving=false,aiSkillInlineEditId=null,aiSkillEditingId=null;
const aiSkillDrafts=new Map();
const aiDefaultInstructionsStaged=new Set(),aiQuickWorkspacePresets=new Map();
let aiQuickPresetChange=Promise.resolve();
function aiSkillSelection(){return [...aiSkills.enabled];}
function setAISkillStatus(message,isError=false){
  if(!$('aiSkillStatus'))return;
  $('aiSkillStatus').className=isError?'chat-status error':'chat-status';
  $('aiSkillStatus').textContent=message||'';
}
function renderAISkills(){
  clearArmedDelete('skill');
  if(!$('aiSkillList'))return;
  $('aiSkillList').replaceChildren(...aiSkills.items.map(item=>{
    const card=document.createElement('div'),checkWrap=document.createElement('label'),input=document.createElement('input'),body=document.createElement('div'),head=document.createElement('div'),badge=document.createElement('span'),actions=document.createElement('div');
    card.className='ai-skill-item';card.dataset.skillId=item.id;
    checkWrap.className='ai-skill-check';input.type='checkbox';input.value=item.id;input.checked=aiSkills.enabled.includes(item.id);input.disabled=aiSkillsSaving;
    input.setAttribute('aria-label','启用技能：'+item.title);
    input.onchange=()=>saveAISkills();checkWrap.append(input);
    body.className='ai-skill-body';head.className='ai-skill-head';
    if(aiSkillInlineEditId===item.id){
      const nameInput=document.createElement('input');
      nameInput.type='text';nameInput.className='ai-skill-inline-name';nameInput.value=item.title;nameInput.maxLength=80;nameInput.autocomplete='off';
      nameInput.setAttribute('aria-label','技能名称');nameInput.disabled=aiSkillsSaving;
      let finished=false;
      const finish=async cancel=>{
        if(finished)return;finished=true;
        const next=nameInput.value.trim();
        if(cancel||!next||next===item.title){aiSkillInlineEditId=null;renderAISkills();return;}
        aiSkillInlineEditId=null;aiSkillsSaving=true;renderAISkills();
        try{
          aiSkills=await api.rename_ai_skill(item.id,next);
          setAISkillStatus('已更名为：'+next);
        }catch(error){
          setAISkillStatus(error.message||String(error),true);
          aiSkills=await api.ai_skills();
        }finally{aiSkillsSaving=false;renderAISkills();}
      };
      nameInput.onblur=()=>finish(false);
      nameInput.onkeydown=event=>{
        if(event.isComposing)return;
        if(event.key==='Enter'||event.key==='Escape'){event.preventDefault();event.stopPropagation();void finish(event.key==='Escape');}
      };
      head.append(nameInput);
      queueMicrotask(()=>{if(document.contains(nameInput)){nameInput.focus();nameInput.select();}});
    }else{
      const titleBtn=document.createElement('button');
      titleBtn.type='button';titleBtn.className='ai-skill-title-btn';titleBtn.textContent=item.title;titleBtn.title='点击直接改名';
      titleBtn.disabled=aiSkillsSaving;
      titleBtn.onclick=()=>{aiSkillInlineEditId=item.id;setAISkillStatus('');renderAISkills();};
      head.append(titleBtn);
    }
    badge.className='ai-skill-badge '+(item.builtin?'builtin':'custom');
    badge.textContent=item.builtin?'内置':'自定义';
    head.append(badge);
    actions.className='ai-skill-actions';
    if(!item.builtin){
      const editBtn=document.createElement('button'),delBtn=document.createElement('button');
      editBtn.type='button';editBtn.className='quiet ai-skill-edit-btn';editBtn.textContent=aiSkillEditingId===item.id?'收起':'编辑';editBtn.disabled=aiSkillsSaving;
      delBtn.type='button';delBtn.className='quiet ai-skill-del-btn';delBtn.textContent='删除';delBtn.disabled=aiSkillsSaving;delBtn.setAttribute('aria-pressed','false');
      editBtn.onclick=()=>{aiSkillInlineEditId=null;aiSkillEditingId=aiSkillEditingId===item.id?null:item.id;setAISkillStatus('');renderAISkills();};
      delBtn.onclick=()=>{if(!aiSkillsSaving&&armDeleteButton(delBtn,'skill',item.id,'再点删除','再点一次删除该技能'))return deleteAISkill(item.id);};
      actions.append(editBtn,delBtn);
      head.append(actions);
    }
    body.append(head);
    if(item.description){
      const description=document.createElement('small');
      description.className='ai-skill-desc';description.textContent=item.description;
      body.append(description);
    }
    if(aiSkillEditingId===item.id&&!item.builtin){
      const editor=document.createElement('div'),values=aiSkillDrafts.get(item.id)||item;
      editor.className='ai-skill-inline-editor';
      const titleInput=document.createElement('input'),descInput=document.createElement('input'),instArea=document.createElement('textarea'),row=document.createElement('div'),saveBtn=document.createElement('button'),cancelBtn=document.createElement('button');
      titleInput.type='text';titleInput.className='ai-skill-edit-title';titleInput.maxLength=80;titleInput.value=values.title;titleInput.placeholder='技能名称';titleInput.setAttribute('aria-label','编辑技能名称');
      descInput.type='text';descInput.className='ai-skill-edit-desc';descInput.maxLength=200;descInput.value=values.description||'';descInput.placeholder='一句话简介（选填）';descInput.setAttribute('aria-label','编辑技能简介');
      instArea.className='ai-skill-edit-instruction';instArea.rows=3;instArea.maxLength=8000;instArea.value=values.instruction||'';instArea.placeholder='技能规则 / 提示词';instArea.setAttribute('aria-label','编辑技能规则');
      row.className='ai-quick-row ai-skill-editor-actions';
      saveBtn.type='button';saveBtn.className='ai-skill-edit-save';saveBtn.textContent='保存修改';saveBtn.disabled=aiSkillsSaving;
      cancelBtn.type='button';cancelBtn.className='quiet ai-skill-edit-cancel';cancelBtn.textContent='取消';cancelBtn.disabled=aiSkillsSaving;
      const remember=()=>{
        const fields={skillId:item.id,title:titleInput.value,description:descInput.value,instruction:instArea.value};
        aiSkillDrafts.set(item.id,fields);
        return fields;
      };
      titleInput.oninput=descInput.oninput=instArea.oninput=remember;
      saveBtn.onclick=()=>saveCustomAISkill(remember());
      cancelBtn.onclick=()=>{aiSkillDrafts.delete(item.id);aiSkillEditingId=null;setAISkillStatus('');renderAISkills();};
      row.append(cancelBtn,saveBtn);editor.append(titleInput,descInput,instArea,row);
      body.append(editor);
    }
    card.append(checkWrap,body);
    return card;
  }));
  const names=aiSkills.items.filter(item=>aiSkills.enabled.includes(item.id)).map(item=>item.title);
  $('aiSkillSummary').textContent=names.length?'技能：'+names.join('、'):'技能：未启用';
  renderAISettingsSummary();
}
async function saveAISkills(){
  if(aiSkillsSaving)return;
  const enabled=[...$('aiSkillList').querySelectorAll('input[type="checkbox"]:checked')].map(input=>input.value);
  aiSkillsSaving=true;renderAISkills();
  try{aiSkills=await api.save_ai_skills(enabled);renderAISkills();}
  catch(error){quickToolError(error);aiSkills=await api.ai_skills();renderAISkills();}
  finally{aiSkillsSaving=false;renderAISkills();}
}
async function saveCustomAISkill({skillId=null,title,description,instruction,autoEnable=true}){
  if(aiSkillsSaving)return;
  const submitted=aiSkillDrafts.get(skillId);
  aiSkillsSaving=true;setAISkillStatus('');renderAISkills();
  try{
    aiSkills=await api.save_ai_skill(title,instruction,description,skillId,autoEnable);
    if(skillId){
      if(aiSkillDrafts.get(skillId)===submitted){
        aiSkillDrafts.delete(skillId);aiSkillEditingId=null;setAISkillStatus('技能已保存');
      }else setAISkillStatus('技能已保存，等待期间的新修改尚未保存');
    }else{
      if($('aiNewSkillTitle'))$('aiNewSkillTitle').value='';
      if($('aiNewSkillDesc'))$('aiNewSkillDesc').value='';
      if($('aiNewSkillInstruction'))$('aiNewSkillInstruction').value='';
      setAISkillStatus('已添加技能：'+title.trim());
    }
  }catch(error){
    quickToolError(error);
    aiSkills=await api.ai_skills();
  }finally{aiSkillsSaving=false;renderAISkills();}
}
async function deleteAISkill(skillId){
  if(aiSkillsSaving)return;
  aiSkillsSaving=true;setAISkillStatus('');renderAISkills();
  try{
    aiSkills=await api.delete_ai_skill(skillId);
    aiSkillDrafts.delete(skillId);
    if(aiSkillEditingId===skillId)aiSkillEditingId=null;
    setAISkillStatus('技能已删除');
  }catch(error){
    quickToolError(error);
    aiSkills=await api.ai_skills();
  }finally{aiSkillsSaving=false;renderAISkills();}
}
const instructionSearchIndex=new WeakMap();
let instructionSearchTimer;
function instructionMatches(item,query){
  if(!query)return true;
  if(!instructionSearchIndex.has(item))instructionSearchIndex.set(item,(item.title+'\n'+item.text).toLocaleLowerCase());
  return instructionSearchIndex.get(item).includes(query);
}
function renderAIQuickTools(){
  if(!$('aiQuickPreset'))return;
  const preset=$('aiQuickPreset').value,managed=$('aiQuickManagePreset').value;
  const choices=aiQuickTools.presets.map(x=>`<option value="${escapeHTML(x.id)}">${escapeHTML(x.title)}${x.id===aiQuickTools.default_preset?' · 默认':''}</option>`).join('');
  $('aiQuickPreset').innerHTML='<option value="">选择 AI 快捷预设</option>'+choices;
  if(aiQuickTools.presets.some(x=>x.id===preset))$('aiQuickPreset').value=preset;
  $('aiQuickManagePreset').innerHTML=choices;
  const next=aiQuickTools.presets.some(x=>x.id===managed)?managed:aiQuickTools.presets.some(x=>x.id===preset)?preset:aiQuickTools.presets[0]?.id;
  if(next)$('aiQuickManagePreset').value=next;
  renderInstructionResults();
  syncAIQuickPreset();
  renderConcisePromptFeed();
}
function renderInstructionResults(){
  clearTimeout(instructionSearchTimer);
  const instruction=$('aiSavedInstruction').value,query=$('aiInstructionSearch').value.trim().toLocaleLowerCase();
  $('aiSavedInstruction').innerHTML=aiQuickTools.instructions.filter(x=>instructionMatches(x,query)).map(x=>`<option value="${escapeHTML(x.id)}">${x.saved?'★ ':''}${escapeHTML(x.title)}</option>`).join('');
  if([...$('aiSavedInstruction').options].some(x=>x.value===instruction))$('aiSavedInstruction').value=instruction;
  else if($('aiSavedInstruction').options.length)$('aiSavedInstruction').selectedIndex=0;

}
function aiQuickSelectionLabel(selection){
  return (selection.pid==='local_codex'?'本机 Codex · ':'')+selection.model+' · '+aiOptionLabel('mode',selection.options.mode,selection.pid)+' · '+aiOptionLabel('effort',selection.options.effort,selection.pid)+' · '+aiOptionLabel('speed',selection.options.speed,selection.pid);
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
  const input=$('chatInput');
  input.value=text;input.dispatchEvent(new Event('input',{bubbles:true}));
  stashChatConversationDraft();input.focus();
}
async function rememberSentAIInstruction(message){
  aiQuickTools=await api.remember_ai_instruction(message);renderAIQuickTools();
}
async function stageDefaultAIInstruction(id,revision){
  if(!id.startsWith('image:')&&aiDefaultInstructionsStaged.has(id))return;
  const input=$('chatInput'),inputRevision=chatInputRevision,pid=currentAI(),cid=chatConversations.active;
  if(input.value||chatInputEdited())return;
  const text=await api.ai_default_instruction(id);
  if(!isAIWorkspaceCurrent(id,revision)||pid!==currentAI()||cid!==chatConversations.active)return;
  if(inputRevision!==chatInputRevision||input.value||chatInputEdited())return;
  aiDefaultInstructionsStaged.add(id);
  if(text){input.value=text;stashChatConversationDraft();}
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
  if(!iid||aiQuickApplying||aiModelChange)return;
  const workspace=currentAIWorkspace(),revision=aiWorkspaceRevision,inputRevision=chatInputRevision;
  let finishChange,submitted=false;aiQuickPresetChange=new Promise(resolve=>{finishChange=resolve;});
  aiQuickApplying=true;$('aiConnectCard').inert=true;$('aiQuickPreset').disabled=true;$('aiQuickApply').disabled=true;
  try{
    stashChatConversationDraft();stashAIWorkspaceView();await (aiWorkspaceSaves.get(workspace)||Promise.resolve());
    const result=await api.apply_ai_shortcut(iid,workspace);
    submitted=true;
    aiQuickTools.default_preset=result.default_preset;
    aiWorkspaceStates.set(workspace,result.state);aiQuickWorkspacePresets.set(workspace,iid);
    confirmAssistantModel(workspace,result.state);renderAIQuickTools();
    if(!isAIWorkspaceCurrent(workspace,revision))return;
    await restoreAIWorkspace();
    if(!isAIWorkspaceCurrent(workspace,revision))return;
    if(result.instruction&&inputRevision===chatInputRevision)stageSavedAIInstruction(result.instruction);
    $('aiQuickPreset').value=iid;syncAIQuickPreset();chatStatus('已调用：'+aiQuickTools.presets.find(x=>x.id===iid).title);
  }catch(error){
    const message=(submitted?'快捷预设已提交，但界面恢复失败：':'快捷预设提交失败：')+(error.message||String(error));
    if(isAIWorkspaceCurrent(workspace,revision)){
      $('aiQuickPreset').value='';
      if(!submitted)syncAIQuickWorkspacePreset();
      quickToolError(new Error(message));
    }else toast('原工作区：'+message,true);
  }finally{aiQuickApplying=false;$('aiConnectCard').inert=false;$('aiQuickPreset').disabled=false;finishChange();syncAIQuickPreset();}
}
function quickToolError(error){
  const message=error.message||String(error);chatStatus(message,true);
  if($('aiQuickLibrary').open)$('aiQuickManagerStatus').textContent=message;
  if($('aiSkillDialog')?.open)setAISkillStatus(message,true);
}
async function bindAIQuickTools(){
  const panel=document.createElement('div');panel.id='aiQuickPresetBar';panel.className='ai-quick-tools';
  panel.innerHTML=`<div class="ai-quick-row"><select id="aiQuickPreset" aria-label="调用 AI 快捷预设"><option value="">选择 AI 快捷预设</option></select><button id="aiQuickApply" type="button" class="quiet">调用</button><button id="aiQuickSaveNew" type="button" class="quiet">存为预设</button><button id="aiSkillToggle" type="button" class="quiet" title="勾选启用、新建或点技能名称无缝改名"><span id="aiSkillSummary">技能：未启用</span></button><button id="aiQuickLibraryToggle" type="button" class="quiet">管理 / 指令</button></div>
  <dialog id="aiSkillDialog" aria-label="AI 技能"><div class="ai-quick-row"><strong>AI 技能</strong><small class="ai-skill-tip">点名称可直接改名 · 可新建自定义技能</small><button id="aiSkillClose" type="button" class="quiet">关闭</button></div><div id="aiSkillList"></div><div class="ai-skill-add-box"><div class="ai-quick-row"><strong>＋ 新增自定义技能</strong></div><div class="ai-quick-row"><input id="aiNewSkillTitle" maxlength="80" placeholder="技能名称（例如：映画光影 / 赛博霓虹细节）" aria-label="新技能名称"><input id="aiNewSkillDesc" maxlength="200" placeholder="一句话简介（选填）" aria-label="新技能简介"></div><textarea id="aiNewSkillInstruction" rows="3" maxlength="8000" placeholder="写明给 AI 遵守的规则或风格偏好（例如：场景必须带环境光散射、先定焦距再写质感…）" aria-label="新技能规则"></textarea><div class="ai-quick-row ai-skill-add-footer"><label class="ai-quick-default"><input id="aiNewSkillAutoEnable" type="checkbox" checked>添加后立即启用</label><button id="aiNewSkillAdd" type="button">＋ 添加技能</button></div></div><small class="ai-skill-note">所选技能适用于任意 AI 连接的提示词生成、改写、看图反推和连续出图；不改变图片命名与角色归档。</small><div id="aiSkillStatus" class="chat-status"></div></dialog>
  <dialog id="aiQuickLibrary" aria-label="指令库与 AI 预设"><div class="ai-quick-row"><strong>AI 快捷预设</strong><button id="aiQuickLibraryClose" type="button" class="quiet">关闭</button></div>
    <select id="aiQuickManagePreset" size="4" aria-label="管理已保存的 AI 预设"></select>
    <div id="aiQuickManagedSummary" class="ai-quick-summary"></div><div id="aiQuickManagedInstruction" class="ai-quick-instruction"></div>
    <div class="ai-quick-row"><button id="aiQuickManageApply" type="button">调用这套</button><button id="aiQuickUpdate" type="button">用当前配置更新</button><button id="aiQuickDelete" type="button" class="quiet">删除预设</button></div>
    <label class="ai-quick-default"><input id="aiQuickDefault" type="checkbox" title="调用后沿用这套设置；手动改模型或档位后，切图跟随最近选择。">切图默认使用这套</label>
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
  $('aiOptionControls').after(panel);
  document.body.append($('aiSkillDialog'),$('aiQuickLibrary'),$('aiQuickSaveDialog'));
  const actions=document.createElement('div');actions.className='ai-preset-actions';
  actions.append($('aiQuickSaveNew'),$('aiQuickLibraryToggle'));
  panel.after(actions);
  const run=fn=>async()=>{try{await fn();}catch(error){quickToolError(error);}};
  $('aiQuickLibraryToggle').onclick=()=>{
    if($('aiQuickPreset').value)$('aiQuickManagePreset').value=$('aiQuickPreset').value;
    $('aiQuickManagerStatus').textContent='';syncAIQuickPreset();$('aiQuickLibrary').showModal();
  };
  $('aiSkillToggle').onclick=()=>{aiSkillInlineEditId=null;aiSkillEditingId=null;setAISkillStatus('');renderAISkills();$('aiSkillDialog').showModal();};
  $('aiSkillClose').onclick=()=>$('aiSkillDialog').close();
  $('aiNewSkillAdd').onclick=()=>saveCustomAISkill({
    title:$('aiNewSkillTitle').value,
    description:$('aiNewSkillDesc').value,
    instruction:$('aiNewSkillInstruction').value,
    autoEnable:$('aiNewSkillAutoEnable').checked,
  });
  $('aiNewSkillInstruction').onkeydown=event=>{
    if(event.isComposing||event.defaultPrevented)return;
    if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){
      event.preventDefault();event.stopPropagation();
      if(!event.repeat)$('aiNewSkillAdd').click();
    }
  };
  $('aiQuickLibraryClose').onclick=()=>$('aiQuickLibrary').close();
  $('aiQuickSaveNew').onclick=run(()=>openAIQuickPresetSave());
  $('aiQuickSaveForm').onsubmit=e=>{e.preventDefault();return saveAIQuickPreset();};
  $('aiQuickSaveCancel').onclick=()=>$('aiQuickSaveDialog').close();
  $('aiQuickSaveDialog').addEventListener('cancel',e=>{if(aiQuickSaving)e.preventDefault();});
  $('aiQuickPreset').onchange=()=>applyAIQuickPreset();$('aiQuickApply').onclick=()=>applyAIQuickPreset();
  $('aiQuickManagePreset').onchange=syncAIQuickPreset;
  $('aiQuickManageApply').onclick=()=>{const id=$('aiQuickManagePreset').value;$('aiQuickLibrary').close();return applyAIQuickPreset(id);};
  $('aiQuickUpdate').onclick=run(()=>openAIQuickPresetSave($('aiQuickManagePreset').value));
  $('aiInstructionSearch').oninput=()=>{
    clearTimeout(instructionSearchTimer);
    instructionSearchTimer=setTimeout(renderInstructionResults,100);
  };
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

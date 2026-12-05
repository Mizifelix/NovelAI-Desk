'use strict';
const workflowParameterKeys = ['model','width','height','steps','scale','seed','sampler','noise_schedule','cfg_rescale','count','precise_references'];
let normalDraft, workflowCharacter = 0, workflowPreviews = {}, workflowList = [];
let workflowOutputsSerial=0, workflowPreviewsSerial=0;
const workflowScene = () => workflow.scenes.find(s => s.id === workflow.active);
const joinPrompts = (base, current) => [base.trim(), current.trim()].filter(Boolean).join(', ');
const sceneStatusLabel = s => ({draft:'草稿',ready:'已出图',done:'已定稿'}[s.status]);

function composeWorkflowDraft() {
  const s = workflowScene(), index = workflow.scenes.indexOf(s), previous = workflow.scenes[index - 1];
  if(!Object.hasOwn(s.parameters,'precise_references'))s.parameters.precise_references=[];
  ensurePromptCores(s.basis);
  return {...clone(s.parameters), model:canonicalImageModel(s.parameters.model), title:`${workflow.name}_${String(index+1).padStart(2,'0')}_${s.title}`,
    core:clone(s.basis.core),prompt_chunks:clone(s.basis.prompt_chunks),core_review:s.core_review || '',
    positive:joinPrompts(s.basis.positive,s.positive), negative:joinPrompts(s.basis.negative,s.negative),
    characters:s.basis.characters.map((c,i)=>({...clone(c),core_review:s.actions[i].core_review || '',positive:joinPrompts(c.positive,s.actions[i].positive),negative:joinPrompts(c.negative,s.actions[i].negative)})),
    workflow:{project_id:workflow.id,project_name:workflow.name,scene_id:s.id,scene:clone(s),
      previous_state:previous ? previous.state : '',previous_image_id:previous ? previous.image_id : null}};
}
function syncWorkflowDraft() {
  const s = workflowScene();
  for (const key of workflowParameterKeys) s.parameters[key] = key==='precise_references'?clone(draft[key]):draft[key];
  draft = composeWorkflowDraft();
}
function flushWorkflow() {
  syncWorkflowDraft();
  const project = workflow;
  const write=()=>api.save_workflow(clone(project));
  saveChain=saveChain.then(write,write).then(result=>{$('saveStatus').textContent='● 分镜已保存';return result;});
  return saveChain;
}
function workflowEdited() { syncWorkflowDraft(); persist(); }

async function renderWorkflowIndex() {
  workflowList = await api.workflow_index();
  $('workflowSelect').innerHTML = workflowList.map(p=>`<option value="${escapeHTML(p.id)}">${escapeHTML(p.name)}</option>`).join('');
  if (workflow) $('workflowSelect').value = workflow.id;
}
function renderWorkflowFolder() {
  const value = JSON.stringify(workflow.folder);
  if (![...$('archiveFolder').options].some(o=>o.value===value)) $('archiveFolder').add(new Option(workflow.folder,value));
  $('archiveFolder').value = value;
  $('archiveFolder').disabled = true;
  $('newFolderBtn').disabled = true;
}
function renderWorkflowBasisSummary() {
  const s = workflowScene();
  $('basisLabel').textContent = s.locked ? '🔒 角色基础与画风已锁定' : '🔓 基础可编辑 · 点此锁定';
  $('basisSummary').textContent = [s.basis.core.positive || s.basis.positive || '未设画风',...s.basis.characters.map(c=>c.name)].join(' · ');
  $('basisSummary').title = [joinPrompts(s.basis.core.positive,s.basis.positive),...s.basis.characters.map(c=>`${c.name}：${joinPrompts(c.core.positive,c.positive)}`)].join('\n');
}
function renderWorkflowCharacters() {
  const s = workflowScene();
  workflowCharacter = Math.min(workflowCharacter,Math.max(0,s.actions.length-1));
  $('workflowCharacterTabs').innerHTML = s.basis.characters.length ? s.basis.characters.map((c,i)=>`<button data-workflow-char="${i}" class="${i===workflowCharacter?'active':''}">${escapeHTML(c.name || `角色 ${i+1}`)}</button>`).join('') : '<span class="empty-tab">点「管理角色」添加角色基础</span>';
  const action = s.actions[workflowCharacter];
  const owner=s.basis.characters[workflowCharacter];
  $('actionPositive').value = action ? ordinaryPromptText(action,owner,'positive') : '';
  $('actionNegative').value = action ? ordinaryPromptText(action,owner,'negative') : '';
  $('actionPositive').disabled = !action;
  $('actionNegative').disabled = !action;
  renderCoreFields();
  schedulePromptTokens();
  refreshPromptTags();
  renderPresetUndo();
}
function renderWorkflowPromptFields() {
  const s=workflowScene();
  for(const side of ['positive','negative'])$('scene'+(side==='positive'?'Positive':'Negative')).value=ordinaryPromptText(s,s.basis,side);
  renderWorkflowCharacters();
  refreshPromptTags();
}
function renderWorkflowTimeline() {
  $('sceneList').innerHTML = workflow.scenes.map((s,i)=>`<button data-scene="${s.id}" class="scene-card ${s.id===workflow.active?'active':''}"><span>${String(i+1).padStart(2,'0')}</span><strong>${escapeHTML(s.title)}</strong><small>${sceneStatusLabel(s)}</small></button>`).join('');
}
async function refreshWorkflowPreviews() {
  const projectId=workflow.id,sceneId=workflow.active,serial=++workflowPreviewsSerial;
  const previews=await api.workflow_previews(projectId);
  if(serial!==workflowPreviewsSerial||!workflowActive||workflow.id!==projectId||workflow.active!==sceneId)return false;
  workflowPreviews=previews;
  const index = workflow.scenes.findIndex(s=>s.id===workflow.active), previous = workflow.scenes[index-1];
  $('previousLabel').textContent = previous ? `上一镜 · ${index} ${previous.title}` : '上一镜';
  const preview = previous && workflowPreviews[previous.id];
  const visible = preview && preview.thumb && !preview.missing;
  $('previousImage').hidden = !visible;
  if (visible) $('previousImage').src = preview.thumb;
  else $('previousImage').removeAttribute('src');
  $('previousEmpty').hidden = !!visible;
  $('previousEmpty').textContent = !previous ? '这是第一镜' : (preview.id ? '图片已删除或原图缺失' : '上一镜尚未选图');
  $('previousImageBtn').disabled = !visible;
  $('previousState').textContent = previous ? previous.state || '上一镜未填写结束状态' : '—';
  $('previousPrompts').textContent = previous ? [composeCoreOwner({...previous.basis,positive:joinPrompts(previous.basis.positive,previous.positive)}).positive,...previous.basis.characters.map((c,i)=>`${c.name}：${composeCoreOwner({...c,positive:joinPrompts(c.positive,previous.actions[i].positive)}).positive}`)].join('\n\n') : '—';
  $('finishScene').disabled = !workflowPreviews[workflow.active].id || workflowPreviews[workflow.active].missing;
  return true;
}
async function renderWorkflow(selectCurrent = true) {
  const s = workflowScene(),projectId=workflow.id,sceneId=s.id;
  draft = composeWorkflowDraft();
  renderDraft(); renderWorkflowTimeline(); renderWorkflowBasisSummary(); renderWorkflowPromptFields(); renderWorkflowFolder();
  $('sceneNumber').textContent = `第 ${workflow.scenes.indexOf(s)+1} 镜`;
  $('sceneTitle').value = s.title;
  $('sceneStatus').textContent = sceneStatusLabel(s);
  $('sceneState').value = s.state;
  if(!await refreshWorkflowPreviews())return;
  if(!workflowActive||workflow.id!==projectId||workflow.active!==sceneId)return;
  if (selectCurrent) {
    const preview = workflowPreviews[s.id];
    if (preview.present) await selectImage(preview.id); else clearImage();
  }
  lockWorkflowControls();syncWorkflowCoreUI();renderPresetUndo();
}
async function enterWorkflow(project,recognize=true) {
  await flush();
  const load=async()=>{
    project=await api.workflow(project.id);
    if(!workflowActive)normalDraft=clone(draft);
    workflow=project;workflowActive=true;workflowCharacter=0;
    draft=composeWorkflowDraft();
    if(aiWorkspaceReady)await switchAIWorkspace(editorAIWorkspace());
  };
  saveChain=saveChain.then(load,load);await saveChain;
  document.body.classList.add('workflow-on');
  $('workflowToggle').textContent = '返回普通画稿';
  $('reuseBtn').textContent = '设为本镜'; $('inspectReuse').textContent = '设为本镜图片';
  await api.set_workflow_mode(true,workflow.id);
  await renderWorkflowIndex(); await renderWorkflow();
  if(recognize)requestWorkflowCore();
}
async function leaveWorkflow() {
  await flush();
  await api.set_workflow_mode(false,workflow.id);
  workflowActive = false; draft = normalDraft;
  if(aiWorkspaceReady)await switchAIWorkspace(editorAIWorkspace());
  document.body.classList.remove('workflow-on');
  $('workflowToggle').textContent = '分镜工作流';
  $('reuseBtn').textContent = '载入 ↗'; $('inspectReuse').textContent = '载入这张图';
  $('archiveFolder').disabled = false; $('newFolderBtn').disabled = false;
  renderDraft(); renderFolders();
  $('saveStatus').textContent = '● 已返回普通画稿';syncWorkflowCoreUI();
}
function openNewWorkflow() {
  $('workflowName').value = '';
  $('workflowFromImage').disabled = !selected || selected.missing;
  $('workflowFromImage').checked = !!selected && !selected.missing;
  $('newWorkflowDialog').showModal(); $('workflowName').focus();
}
async function createWorkflow() {
  const name = $('workflowName').value.trim();
  if (!name) { $('workflowName').focus(); return; }
  $('createWorkflow').disabled = true;
  try {
    await flush();
    const useImage = $('workflowFromImage').checked;
    const startDraft=useImage?ensurePromptCores(clone(selected.snapshot)):clone(draft);
    const project = await api.create_workflow(name,startDraft,useImage ? selected.id : null);
    $('newWorkflowDialog').close();
    await enterWorkflow(project); await refreshImages();
    toast('故事已创建 · 已继承核心与可变提示词');
  } finally { $('createWorkflow').disabled = false; }
}
async function switchWorkflowScene(id) {
  await flush(); workflow.active = id; workflowCharacter = 0;
  draft = composeWorkflowDraft();
  if(aiWorkspaceReady)await switchAIWorkspace(editorAIWorkspace());
  await flush(); await renderWorkflow();requestWorkflowCore();
}
async function nextWorkflowScene() {
  $('nextScene').disabled = true;
  try {
    await flush();
    workflow = await api.next_workflow_scene(workflow.id,workflow.active);
    workflowCharacter = 0; draft=composeWorkflowDraft();
    if(aiWorkspaceReady)await switchAIWorkspace(editorAIWorkspace());
    await renderWorkflow();
    $('scenePositive').focus(); toast('已继承角色、画风和参数 · 填写本镜内容');
  } finally { $('nextScene').disabled = false; }
}
async function useWorkflowImage() {
  await flush();
  workflow = await api.use_workflow_image(workflow.id,workflow.active,selected.id);
  $('inspectDialog').close(); await renderWorkflow(false);
  toast('已设为本镜图片 · 锁定基础不变');requestWorkflowCore();
}
async function refreshWorkflowOutputs(projectId) {
  if(!workflowActive||workflow.id!==projectId)return;
  const serial=++workflowOutputsSerial;
  const saved=await api.workflow(projectId);
  if(serial!==workflowOutputsSerial||!workflowActive||workflow.id!==projectId)return;
  for(const scene of workflow.scenes){
    const output=saved.scenes.find(item=>item.id===scene.id);
    if(output)for(const key of ['images','image_id','status'])scene[key]=clone(output[key]);
  }
  renderWorkflowTimeline(); $('sceneStatus').textContent = sceneStatusLabel(workflowScene());
  await refreshWorkflowPreviews();
}
function lockWorkflowControls() {
  $('archiveFolder').disabled=true; $('newFolderBtn').disabled=true;
  renderWorkflowCharacters();
  const p = workflowPreviews[workflow.active];
  $('finishScene').disabled = !p || !p.id || p.missing;
  const i = workflow.scenes.findIndex(s=>s.id===workflow.active);
  const previous = i ? workflowPreviews[workflow.scenes[i-1].id] : null;
  $('previousImageBtn').disabled = !previous || previous.missing;
  $('reuseBtn').disabled = !selected || selected.missing;
}

function renderBasisDialog() {
  const s = workflowScene(), c = s.basis.characters[workflowCharacter];
  $('basisLockState').textContent = s.locked ? '🔒 已锁定' : '🔓 可编辑';
  $('toggleBasisLock').textContent = s.locked ? '解锁修改' : '保存并锁定';
  $('basisPositive').value = s.basis.positive; $('basisNegative').value = s.basis.negative;
  $('basisCharacterSelect').innerHTML = s.basis.characters.map((ch,i)=>`<option value="${i}">${escapeHTML(ch.name || `角色 ${i+1}`)}</option>`).join('');
  $('basisCharacterSelect').value = workflowCharacter;
  for (const [id,key] of [['basisCharacterName','name'],['basisCharacterPositive','positive'],['basisCharacterNegative','negative']]) {$(id).value=c?c[key]:''; $(id).readOnly=s.locked; $(id).disabled=!c;}
  for (const id of ['basisPositive','basisNegative']) $(id).readOnly=s.locked;
  for (const id of ['addBasisCharacter','applyStylePreset','stylePreset','characterPreset']) $(id).disabled=s.locked;
  for (const id of ['removeBasisCharacter','applyCharacterPreset']) $(id).disabled=s.locked||!c;
  $('removeBasisCharacter').disabled=s.locked||!c||hasLockedCore(c);
  schedulePromptTokens();
  refreshPromptTags();
}
function openBasisDialog() {
  for (const [id,kind] of [['stylePreset','base'],['characterPreset','character']]) {
    $(id).innerHTML = '<option value="">从预设库选择…</option>' + presets.filter(p=>p.kind===kind).map(p=>`<option value="${escapeHTML(p.id)}">${escapeHTML(p.name)}</option>`).join('');
  }
  renderBasisDialog(); $('basisDialog').showModal();
}
async function applyWorkflowPreset(preset) { return togglePreset(preset); }
async function bindWorkflow(initial) {
  await renderWorkflowIndex();
  $('workflowToggle').onclick=async()=>{
    if (workflowActive) await leaveWorkflow();
    else if (workflowList.length) await enterWorkflow(await api.workflow(workflow ? workflow.id : workflowList[0].id));
    else openNewWorkflow();
  };
  $('newWorkflow').onclick=openNewWorkflow;
  $('newWorkflowDialog').querySelector('form').onsubmit=e=>{e.preventDefault();createWorkflow();};
  $('workflowSelect').onchange=async()=>{const id=$('workflowSelect').value;await flush();await enterWorkflow(await api.workflow(id));};
  $('sceneList').onclick=e=>{const b=e.target.closest('[data-scene]');if(b)switchWorkflowScene(b.dataset.scene);};
  $('nextScene').onclick=nextWorkflowScene;
  $('finishScene').onclick=async()=>{await flush();workflow=await api.finish_workflow_scene(workflow.id,workflow.active);renderWorkflowTimeline();$('sceneStatus').textContent=sceneStatusLabel(workflowScene());toast('本镜已定稿');};
  $('workflowFolder').onclick=()=>api.open_folder(workflow.folder);
  $('previousImageBtn').onclick=async()=>{const i=workflow.scenes.findIndex(s=>s.id===workflow.active);await selectImage(workflow.scenes[i-1].image_id);toast('正在查看上一镜 · 当前编辑分镜不变');};
  for (const [id,key] of [['sceneTitle','title'],['scenePositive','positive'],['sceneNegative','negative'],['sceneState','state']]) {
    $(id).oninput=()=>{
      if(key==='positive'||key==='negative'){if(!acceptPromptInput(promptEntries().find(e=>e.field===id),$(id)))return;}
      else workflowScene()[key]=$(id).value;
      workflowEdited();if(key==='title')renderWorkflowTimeline();
    };
  }
  $('workflowCharacterTabs').onclick=e=>{const b=e.target.closest('[data-workflow-char]');if(b){workflowCharacter=Number(b.dataset.workflowChar);renderWorkflowCharacters();}};
  for (const id of ['actionPositive','actionNegative']) $(id).oninput=()=>{if(acceptPromptInput(promptEntries().find(e=>e.field===id),$(id)))workflowEdited();};
  $('basisBtn').onclick=openBasisDialog; $('workflowAddCharacter').onclick=openBasisDialog;
  $('toggleBasisLock').onclick=async()=>{await flush();workflowScene().locked=!workflowScene().locked;await flush();renderBasisDialog();renderWorkflowBasisSummary();};
  for (const [id,key] of [['basisPositive','positive'],['basisNegative','negative']]) $(id).oninput=()=>{workflowScene().basis[key]=$(id).value;workflowEdited();renderWorkflowBasisSummary();};
  $('basisCharacterSelect').onchange=()=>{workflowCharacter=Number($('basisCharacterSelect').value);renderBasisDialog();renderWorkflowCharacters();};
  for (const [id,key] of [['basisCharacterName','name'],['basisCharacterPositive','positive'],['basisCharacterNegative','negative']]) $(id).oninput=()=>{const s=workflowScene();s.basis.characters[workflowCharacter][key]=$(id).value;workflowEdited();renderWorkflowBasisSummary();renderWorkflowCharacters();if(key==='name')$('basisCharacterSelect').selectedOptions[0].textContent=$(id).value;};
  $('addBasisCharacter').onclick=()=>{const s=workflowScene();s.basis.characters.push(newPromptCharacter(`角色 ${s.basis.characters.length+1}`));s.actions.push({positive:'',negative:''});workflowCharacter=s.actions.length-1;workflowEdited();renderBasisDialog();renderWorkflowCharacters();renderWorkflowBasisSummary();};
  $('removeBasisCharacter').onclick=()=>{const s=workflowScene();if(hasLockedCore(s.basis.characters[workflowCharacter])){toast(hasLockedChunks(s.basis.characters[workflowCharacter])?'先解锁该角色提示词块':'先解锁该角色核心');return;}s.basis.characters.splice(workflowCharacter,1);s.actions.splice(workflowCharacter,1);workflowCharacter=Math.max(0,workflowCharacter-1);workflowEdited();renderBasisDialog();renderWorkflowCharacters();renderWorkflowBasisSummary();};
  $('applyStylePreset').onclick=()=>{const p=presets.find(p=>p.id===$('stylePreset').value);if(p)applyWorkflowPreset(p);};
  $('applyCharacterPreset').onclick=()=>{const p=presets.find(p=>p.id===$('characterPreset').value);if(p)applyWorkflowPreset(p);};
  if (initial.workflow_mode && initial.workflow_id) await enterWorkflow(await api.workflow(initial.workflow_id),false);
}

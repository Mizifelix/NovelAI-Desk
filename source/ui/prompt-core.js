'use strict';
function emptyPromptCore() { return {positive:'',negative:'',positive_locked:false,negative_locked:false}; }
function newPromptCoreId() {
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
  return hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20);
}
function newPromptCharacter(name) {
  return {name,positive:'',negative:'',centers:[{x:.5,y:.5}],core:emptyPromptCore(),core_id:newPromptCoreId(),prompt_chunks:emptyPromptChunks()};
}
function ensurePromptCores(d) {
  d.core ??= emptyPromptCore();ensureChunkOwner(d);
  for(const c of d.characters){c.core ??= emptyPromptCore();c.core_id ??= newPromptCoreId();ensureChunkOwner(c);}
  return d;
}
function hasLockedCore(owner,enabled=advancedPromptsActive()) { return (enabled && !!owner.core && (owner.core.positive_locked || owner.core.negative_locked)) || hasLockedChunks(owner); }
function hasPromptCore(owner,enabled=advancedPromptsActive()) { return (enabled && !!owner.core && !!(owner.core.positive || owner.core.negative || hasLockedCore(owner,enabled))) || hasPromptChunks(owner); }
function coreUnits(text) {
  const ranges=promptProtectedRanges(text), parts=[]; let start=0;
  for(const m of text.matchAll(/[,，\n]/g)){
    if(ranges.some(r=>m.index>=r[0]&&m.index<r[1]))continue;
    parts.push({text:text.slice(start,m.index),raw:text.slice(start,m.index+1)});start=m.index+1;
  }
  parts.push({text:text.slice(start),raw:text.slice(start)});
  return parts;
}
const coreKey = text => text.trim().toLowerCase().replace(/\s+/g,' ');
function coreAtoms(text) {
  return text.replace(/[-+]?\d+(?:\.\d+)?::|::|[{}\[\]]/g,'').split(/[,，\n]/).map(coreKey).filter(Boolean);
}
function variableWithoutCore(value, core) {
  if(!core.trim())return value;
  const known=new Set(coreAtoms(core));
  const parts=coreUnits(value), kept=parts.filter(p=>{const atoms=coreAtoms(p.text);return !atoms.length || !atoms.every(t=>known.has(t));});
  return kept.length===parts.length?value:kept.map(p=>p.raw).join('').trim().replace(/[,，]\s*$/,'');
}
function exactCoreVariable(value,core) {
  const keys=new Set(coreUnits(core).map(p=>coreKey(p.text)).filter(Boolean));
  const parts=coreUnits(value),kept=parts.filter(p=>!keys.has(coreKey(p.text)));
  return kept.length===parts.length?value:kept.map(p=>p.raw).join('').trim().replace(/[,，]\s*$/,'');
}
function ordinaryPromptText(variableOwner,coreOwner,side,enabled=advancedPromptsActive()) {
  const core=coreOwner.core?coreOwner.core[side]:'',variable=exactCoreVariable(variableOwner[side],core);
  return enabled?variable:[core.trim(),variable.trim()].filter(Boolean).join(',\n');
}
function ordinaryPromptPrefix(coreOwner,side,enabled=advancedPromptsActive()) {
  const core=coreOwner.core?coreOwner.core[side].trim():'';
  return !enabled&&core?core.length+2:0;
}
function setOrdinaryPromptText(variableOwner,coreOwner,side,value,enabled=advancedPromptsActive()) {
  if(value===ordinaryPromptText(variableOwner,coreOwner,side,enabled))return;
  if(enabled){variableOwner[side]=value;return;}
  const core=coreOwner.core?coreOwner.core[side]:'',parts=coreUnits(core);
  const present=new Set(coreUnits(value).map(p=>coreKey(p.text)).filter(Boolean));
  const kept=parts.filter(p=>!p.text.trim()||present.has(coreKey(p.text)));
  const changed=kept.length!==parts.length;
  const next=!changed?core:kept.map(p=>p.raw).join('').trim().replace(/[,，]\s*$/,'');
  if(coreOwner.core)coreOwner.core[side]=next;
  variableOwner[side]=exactCoreVariable(value,next);
}
function cleanOwnerVariables(owner,enabled=advancedPromptsActive()) {
  for(const side of ['positive','negative'])owner[side]=variableWithoutCore(owner[side],ownerProtectedText(owner,side,enabled));
  return owner;
}
function composeCoreOwner(owner,enabled=advancedPromptsActive()) {
  const result=clone(owner);
  for(const side of ['positive','negative'])result[side]=composeChunkSide(owner,side,false,enabled);
  delete result.core;delete result.core_review;delete result.prompt_chunks;
  return result;
}
function composePromptCores(d,enabled=advancedPromptsActive()) {
  const result=composeCoreOwner(d,enabled);result.characters=d.characters.map(owner=>composeCoreOwner(owner,enabled));return result;
}
function archivedPromptDraft(snapshot) {
  const result=clone(snapshot);
  if(snapshot.advanced_prompts_enabled===false&&snapshot.core_layout_version!==1)
    for(const owner of [result,...result.characters])owner.core=emptyPromptCore();
  return result;
}
function coreConflictSource(owner,side,terms) {
  const label=side==='positive'?'正面':'负面',sources=[];
  if(advancedPromptsActive()&&terms.some(t=>coreAtoms(owner.core?owner.core[side]:'').includes(t)))sources.push('核心'+label);
  for(const chunk of activePromptChunks(owner,side))if(chunk.locked&&terms.some(t=>coreAtoms(chunk.text).includes(t)))sources.push('锁定块「'+chunk.name+'」'+label);
  return sources.join('、');
}
function coreOwnerConflicts(owner) {
  const source=owner;owner=chunkProtectedView(owner);
  const errors=[];
  for(const side of ['positive','negative']){
    const label=side==='positive'?'正面':'负面';
    const other=side==='positive'?'negative':'positive',same=new Set(coreAtoms(owner.core[side])),opposite=new Set(coreAtoms(owner.core[other]));
    const variable=variableWithoutCore(owner[side],owner.core[side]);
    for(const p of coreUnits(variable)){
      const atoms=coreAtoms(p.text),clashes=[...new Set(atoms.filter(t=>opposite.has(t)))],duplicates=[...new Set(atoms.filter(t=>same.has(t)))];
      if(clashes.length)errors.push(label+'「'+clashes.join('、')+'」与'+coreConflictSource(source,other,clashes)+'冲突');
      else if(duplicates.length)errors.push(label+'权重组重复包含'+coreConflictSource(source,side,duplicates)+'：「'+duplicates.join('、')+'」');
    }
    for(const p of coreUnits(owner.core[side])){
      const clashes=[...new Set(coreAtoms(p.text).filter(t=>opposite.has(t)))];
      if(clashes.length)errors.push(coreConflictSource(source,side,clashes)+'与'+coreConflictSource(source,other,clashes)+'重复：「'+clashes.join('、')+'」');
    }
  }
  return [...new Set(errors)];
}
function retainOwnerCore(incoming, before,enabled=advancedPromptsActive()) {
  const result=clone(incoming);
  if(before && before.core){
    result.core=clone(incoming.core || (enabled?before.core:emptyPromptCore()));
    for(const side of ['positive','negative'])if(enabled&&before.core[side+'_locked']){
      result.core[side]=before.core[side];result.core[side+'_locked']=true;
    }
    if(before.core_id)result.core_id=before.core_id;
  }
  if(!incoming.prompt_chunks&&before&&before.prompt_chunks)result.prompt_chunks=clone(before.prompt_chunks);
  retainOwnerChunks(result,before);
  return cleanOwnerVariables(result,enabled);
}
function replacePromptDraft(incoming,before,enabled=advancedPromptsActive()) {
  const result=retainOwnerCore(incoming,before,enabled), used=new Set();
  result.characters=incoming.characters.map(c=>{
    const match=before.characters.find(old=>c.core_id?old.core_id===c.core_id:old.name.trim()===c.name.trim());
    if(match)used.add(match);
    return retainOwnerCore(c,match,enabled);
  });
  for(const c of before.characters)if(hasPromptCore(c,enabled)&&!used.has(c))result.characters.push(clone(c));
  return ensurePromptCores(result);
}
function replacePromptCharacter(incoming,before) {
  if(before && hasLockedCore(before) && incoming.name!==before.name)throw new Error(hasLockedChunks(before)?'请先解锁当前角色提示词块，再替换为其他角色':'请先解锁当前角色核心，再替换为其他角色');
  return retainOwnerCore(incoming,before);
}
function coreWorkspace() { return workflowActive?workflowScene().basis:draft; }
function coreCharacterIndex() { return workflowActive?workflowCharacter:activeCharacter; }
function coreFieldOwner(field) {const d=ensurePromptCores(coreWorkspace());return field.startsWith('style')?d:d.characters[coreCharacterIndex()];}
function coreChanged() {if(workflowActive)workflowEdited();else persist();}
const CORE_FIELDS={styleCorePositive:'positive',styleCoreNegative:'negative',characterCorePositive:'positive',characterCoreNegative:'negative'};
const CORE_LOCK_ICON='<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';
const CORE_OPEN_ICON='<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7-2.6"/></svg>';
function renderCoreFields() {
  ensurePromptCores(coreWorkspace());
  if(!workflowActive)syncRemoveCharacter();
  const fields=workflowActive?['scenePositive','sceneNegative','actionPositive','actionNegative']:['positive','negative','characterPositive','characterNegative'];
  Object.keys(CORE_FIELDS).forEach((id,i)=>{
    const block=$(id).closest('.core-inline'),parent=$(fields[i]).closest('.prompt-parts');
    if(block.parentElement!==parent)parent.prepend(block);
  });
  for(const [id,side] of Object.entries(CORE_FIELDS)){
    const owner=coreFieldOwner(id), locked=!!owner&&owner.core[side+'_locked'];
    $(id).value=owner?owner.core[side]:'';$(id).readOnly=locked;$(id).disabled=!owner;
    const b=$('lock'+id);b.disabled=!owner;b.setAttribute('aria-pressed',String(locked));
    b.innerHTML=(locked?CORE_LOCK_ICON:CORE_OPEN_ICON)+'<span>'+(locked?'解锁':'锁定')+'</span>';
    b.title=locked?'已锁定，点击解锁':'未锁定，点击锁定';
    $(id).closest('.prompt').classList.toggle('core-locked',locked);
  }
  renderChunkInstances();
  refreshPromptTags();
}
async function togglePromptCore(owner,side) {
  await flush(); owner.core[side+'_locked']=!owner.core[side+'_locked'];
  coreChanged();renderCoreFields();schedulePromptTokens();await flush();
  if($('promptEditorDialog').open)showPromptEntry(promptEditorId,false);
}
function variableDraftForCopy() {
  const result=clone(workflowActive?composeWorkflowDraft():draft);
  delete result.workflow;
  for(const owner of [result,...result.characters]){for(const side of ['positive','negative'])owner[side]=composeChunkSide(owner,side,true);delete owner.core;delete owner.prompt_chunks;}
  return result;
}
function currentCoreReviewDraft() {return workflowActive?composeWorkflowDraft():draft;}
function assertPromptCoreConsistency(d) {
  const errors=[d,...d.characters].flatMap((o,i)=>coreOwnerConflicts(o).map(t=>(i?o.name:'画风')+' · '+t));
  if(errors.length)throw new Error(errors.join('\n'));
}
async function openFullPromptExport() {
  const full=composePromptCores(currentCoreReviewDraft());delete full.workflow;
  $('coreExportContent').innerHTML=[{name:'画面',...full},...full.characters].map((o,i)=>'<section><h3>'+escapeHTML(i?o.name:'画面')+'</h3>'+['positive','negative'].map(side=>'<label class="export-prompt"><span>'+(side==='positive'?'正面':'负面')+'<button type="button" class="quiet" data-export-copy="'+i+':'+side+'">复制</button></span><textarea readonly spellcheck="false">'+escapeHTML(o[side])+'</textarea></label>').join('')+'</section>').join('');
  $('coreExportAll').onclick=()=>copyText(formatForAI(full));
  $('coreExportContent').onclick=e=>{const b=e.target.closest('[data-export-copy]');if(b)copyText(b.closest('label').querySelector('textarea').value);};
  $('coreExportDialog').showModal();
}
function copyVariablePromptField(id) {
  const entry=promptEntries().find(p=>p.field===id);
  if(!entry||entry.isCore){copyText($(id).value);return;}
  copyText(chunkFieldCopy(entry));
}
function bindPromptCores() {
  for(const [id,side] of Object.entries(CORE_FIELDS)){
    $(id).addEventListener('input',()=>{const owner=coreFieldOwner(id);if(owner.core[side+'_locked']){renderCoreFields();return;}owner.core[side]=$(id).value;coreChanged();});
    $('lock'+id).onclick=e=>{e.preventDefault();return togglePromptCore(coreFieldOwner(id),side);};
  }
  $('coreExportBtn').onclick=openFullPromptExport;
  document.addEventListener('paste',e=>{
    const entry=e.target.id==='promptEditorText'?promptEntry():promptEntries().find(p=>p.field===e.target.id);
    if(!entry||entry.isCore||entry.isChunk||entry.readOnly||!advancedPromptsActive())return;
    const text=e.clipboardData.getData('text/plain'), d=coreWorkspace();
    const match=entry.id.match(/^(?:char|basisChar|action)(\d+):/),owner=match?d.characters[Number(match[1])]:d;
    if(!hasPromptCore(owner))return;
    e.preventDefault();const area=e.target, cleaned=variableWithoutCore(text,ownerProtectedText(owner,entry.side));
    area.setRangeText(cleaned,area.selectionStart,area.selectionEnd,'end');area.dispatchEvent(new Event('input',{bubbles:true}));
  },true);
  renderCoreFields();
}

const VIEW_ORIENTATION_SPECS = [
  ['back',
    ['from behind','back view','view from behind','over-the-shoulder','back of head','seen from behind',
      'behind-the-back view','camera behind','camera positioned directly behind','camera directly behind',
      'camera positioned behind','back to viewer','rear view'],
    ['full back view','back of head only',"girl's face hidden",'head completely turned away',
      'back turned','facing away','back view','seen from behind','back to viewer','rear view'],
    ['facing the camera','front view','seen from the front','facing viewer','facing forward','straight-on'],
    /背面|背后|从后|后方|背影|后脑|背对|从背后|\bbehind\b|from behind|back view|rear view|back to viewer/i],
  ['front',
    ['facing the camera','front view','seen from the front','facing viewer','facing forward','straight-on'],
    ['facing the camera','front view','seen from the front','facing viewer'],
    ['from behind','back view','view from behind','back of head','seen from behind',
      'behind-the-back view','camera behind','camera positioned directly behind','camera directly behind',
      'camera positioned behind','back to viewer','rear view'],
    /正面|面向镜头|正对镜头|正脸|面向屏幕|正视|front view|facing camera|facing viewer|seen from the front/i],
  ['side',
    ['side view','from the side','from side','side profile','profile view','sideways view'],
    ['side view','from the side','from side','side profile','profile view'],
    ['straight-on','front view','back to viewer','full back view'],
    /侧面|侧颜|侧脸|侧身|正侧|侧拍|side view|from the side|side profile|profile view/i],
  ['three_quarter',
    ['three-quarter view','3/4 view','oblique view'],
    ['three-quarter view','3/4 view','full back view','back of head only','straight-on'],
    ['straight-on','full back view','from directly behind'],
    /四分之三|斜侧|半侧|3\/4\s*侧|45度|three[- ]?quarter/i],
  ['above',
    ['from above','high angle','high-angle view','high-angle shot',"bird's-eye view",'birds-eye view',
      'overhead shot','overhead view','top-down','top-down view','aerial view','looking down at'],
    ['from above','high angle','high-angle view','high-angle shot',"bird's-eye view",'birds-eye view',
      'overhead shot','top-down'],
    ['from below','low angle','low-angle view','low-angle shot',"worm's-eye view",'worms-eye view',
      'looking up at','upshot','eye-level','eye level','eye-level shot','eye-level view'],
    /俯视|俯拍|鸟瞰|高角度|从上往下|高机位|顶视|from above|bird'?s?-?eye|high[- ]?angle|top[- ]?down|overhead|aerial/i],
  ['below',
    ['from below','low angle','low-angle view','low-angle shot',"worm's-eye view",'worms-eye view',
      'looking up at','upshot','ground-level view'],
    ['from below','low angle','low-angle view','low-angle shot',"worm's-eye view",'worms-eye view'],
    ['from above','high angle','high-angle view','high-angle shot',"bird's-eye view",'birds-eye view',
      'overhead shot','overhead view','top-down','top-down view','aerial view','eye-level','eye level',
      'eye-level shot','eye-level view'],
    /仰视|仰拍|低角度|从下往上|低机位|地面视角|虫视|from below|low[- ]?angle|worm'?s?-?eye|upshot/i],
  ['level',
    ['eye-level','eye level','eye-level shot','eye-level view','eye level view','level horizon','straight-level'],
    ['eye-level','eye level','eye-level view'],
    ['from above','high angle','high-angle view','high-angle shot',"bird's-eye view",'birds-eye view',
      'overhead shot','overhead view','top-down','top-down view','aerial view','from below','low angle',
      'low-angle view','low-angle shot',"worm's-eye view",'worms-eye view','upshot','dutch angle',
      'tilted frame','tilted horizon'],
    /平视|水平视角|齐眼|正平|平拍|水平构图|eye[- ]?level|level horizon/i],
  ['distance',
    ['in the distance','far from camera','smaller figure in the distance','wide shot','establishing shot','very wide shot'],
    ['distant tiny character'],
    ['extreme close-up','close-up','macro','headshot'],
    /远景|大远景|拉远|远拍|中远景|distant|wide shot|far from camera|establishing shot/i],
  ['dutch',
    ['dutch angle','tilted frame','tilted horizon'],
    ['dutch angle','tilted frame','tilted horizon'],
    ['level horizon','straight horizon'],
    /倾斜|歪斜|斜角|荷式|dutch angle|tilted frame|tilted horizon/i],
  ['pov',
    ['pov','first-person view','first person view','first-person pov','pov hands','pov feet'],
    ['pov','first-person view','first person view','first-person pov'],
    ['third-person view','third person view','third-person','third person','camera behind','camera positioned behind','camera directly behind','camera positioned directly behind'],
    /第一人称|主观视角|主视角|我眼中的|我的视角|\bpov\b|first[- ]?person|(?:站在|以|从|切换到)(?!(?:[^，。;；]*?(?:第三人称|旁观|客观|他人|第三方|背后|背面|后方|侧面|上方|下方|过肩|俯视|仰视)))[^，。;；]+?视角|用[^，。;；]+?眼睛看|(?:角色\s*)?[1-9][0-9]*看向(?:角色\s*)?[1-9][0-9]*的视角/i],
  ['second_person',
    ['looking at viewer','eye contact','reaching towards viewer','facing viewer'],
    ['looking at viewer','eye contact','facing viewer'],
    ['from behind','seen from behind','back view','back to viewer','rear view','facing away','looking away','back turned','no eye contact','avoiding eye contact',"girl's face hidden",'head completely turned away'],
    /第二人称|看着我|看向我|面向我|正对我|盯着我|跟我互动|对视|looking at viewer|facing viewer|towards viewer|eye contact|second[- ]?person/i],
  ['third_person',
    ['third-person view','third person view','third-person','third person'],
    ['third-person view','third person view','third-person'],
    ['pov','first-person view','first person view','first-person pov','pov hands','pov feet'],
    /第三人称|旁观视角|客观视角|他人视角|第三方视角|third[- ]?person/i],
];
const VIEW_FRAME_KINDS=['full','medium','tight','shoulder'];
// Mirror prompt_core.py. Exact tags take priority over semantic variants.
const VIEW_VARIANTS={
  back:/\b(?:(?:back|rear) (?:facing|angle|shot|perspective|camera)|(?:camera|view|shot|angle)(?: [a-z]+){0,4} (?:behind|at the rear)|(?:facing|faces|faced|turned)(?: [a-z]+){0,2} away|back (?:is |was )?(?:(?:fully|mostly|partly|slightly|completely) )?(?:turned|towards?|to) (?:the )?(?:camera|viewer|lens)|back (?:[a-z]+ ){0,2}turned|back of (?:[a-z]+ ){0,2}head)\b/,
  front:/\b(?:front(?:al)? (?:facing|camera|shot|angle|perspective|view)|(?:facing|faces|faced)(?: (?!away\b)[a-z]+){0,3} (?:camera|viewer|lens|forward)|camera (?:[a-z]+ ){0,3}in front|straight on)\b/,
  side:/\b(?:(?:side|sideways|profile) (?:angle|camera|view|shot|perspective)|(?:left|right|in|pure) profile)\b/,
  three_quarter:/\b(?:(?:three quarter|3\/4|oblique) (?:view|angle|perspective|shot))\b/,
  above:/\b(?:overhead(?! (?:light|lights|lighting|lamp|lamps|sun|wires))|(?:high|elevated|downward|downwards|aerial) (?:camera |view )?(?:angle|angled|view|shot|perspective|camera)|top down|bird'?s? eye|(?:camera|lens) (?:[a-z]+ ){0,4}(?:above|downwards?|down)|from (?:[a-z]+ ){0,2}above)\b/,
  below:/\b(?:(?:low|upward|upwards|ground level) (?:camera |view )?(?:angle|angled|view|shot|perspective|camera)|worm'?s? eye|(?:camera|lens) (?:[a-z]+ ){0,4}(?:below|upwards?|up)|from (?:[a-z]+ ){0,2}below)\b/,
  level:/\b(?:eye (?:height|level)|(?:level|horizontal) (?:camera|horizon|shot|angle)|camera (?:at )?(?:eye )?(?:level|height))\b/,
  distance:/\b(?:(?:wide|long|distant|far|establishing) (?:angle |camera )?(?:shot|view|framing|composition)|zoom(?:ed|ing)? (?:[a-z]+ ){0,2}out|(?:distant|tiny) (?:[a-z]+ ){0,2}(?:subject|character|figure))\b/,
  dutch:/\b(?:(?:dutch|canted|tilt(?:ed|ing)?) (?:camera |view )?(?:angle|shot|view|frame|framing|camera|horizon|perspective)|(?:camera|frame|horizon|lens) (?:[a-z]+ ){0,2}(?:tilt(?:ed|ing)?|canted)(?! (?:up|down|upwards?|downwards?)))\b/,
  pov:/\b(?:pov|first person|point of view)\b/,
  second_person:/\b(?:(?:looking|gazing|staring|gaze|eyes|glancing)(?: (?!away\b|averted\b)[a-z]+){0,4} (?:viewer|lens|camera)|facing (?:(?:the|directly) ){0,2}viewer|eye contact|second person)\b/,
  third_person:/\b(?:third person|external (?:camera|observer))\b/,
  full:/\b(?:full (?:body|length|figure)|head to toe|(?:wide|long|distant|far|establishing) (?:angle |camera )?(?:shot|view|framing|composition)|zoom(?:ed|ing)? (?:[a-z]+ ){0,2}out|^wide$)\b/,
  medium:/\b(?:(?:upper|half) body|(?:cowboy|medium|mid) (?:shot|framing|view|crop)|three quarter length|(?:knees?|waist|hips?) up)\b/,
  tight:/\b(?:close ?up|close (?:shot|view|framing|crop|portrait)|head ?shot|(?:head|face|bust) (?:focus|only|shot|crop|framing)|portrait(?! (?:orientation|ratio))|macro(?: shot)?|(?:tight|tightly|close|closely|face|head|bust) crop(?:ped|ping)?|crop(?:ped|ping)? (?:[a-z]+ ){0,2}(?:face|head|shoulders|tight|tightly)|zoom(?:ed|ing)? (?:[a-z]+ ){0,2}in|^(?:zoom(?:ed)?|crop(?:ped)?|close)$)\b/,
  shoulder:/\b(?:over (?:the |his |her |their |my |our )?(?:left |right )?shoulder|ots|foreground (?:[a-z]+ ){0,4}back (?:[a-z]+ ){0,3}(?:edge|frame)|out of focus foreground)\b/,
  turn:/\b(?:(?:look(?:s|ed|ing)?|glanc(?:e|ed|es|ing)|gaz(?:e|ed|es|ing)|turn(?:s|ed|ing)?|head turned) (?:(?:her|his|their|the|head|slightly|partly|directly|gently|casually) ){0,3}(?:back|over (?:[a-z]+ ){0,3}shoulder))\b/,
  hidden:/\b(?:(?:face|eyes?|head|facial features) (?:[a-z]+ ){0,3}(?:hidden|obscured|occluded|concealed|covered|unseen|out of frame)|(?:hidden|obscured|occluded|concealed) (?:face|head|eyes?))\b/,
  away:/\b(?:(?:look(?:s|ed|ing)?|gaz(?:e|es|ed|ing)|eyes?|face|head|gaze) (?:[a-z]+ ){0,2}(?:away|averted)|averted (?:eyes?|gaze))\b/,
};
const VIEW_AXES=[['back','front','side','three_quarter'],['above','below','level'],['level','dutch'],['pov','third_person']];
const VIEW_NEGATIVE_SPAN_RE=/(?:\b(?:negative(?:[ _-]*prompt)?|avoid|no)|负面(?:提示词)?)\s*[:：][^;；\n。]*|\b(?:no|avoid|without)[ _-]*[({\[][^)}\]\n]*[)}\]]|-\d+(?:\.\d+)?::[\s\S]*?::/gi;
const VIEW_NEGATION_RE=/不要|别画|别用|别再|^别|勿|避免|禁止|取消|去掉|删掉|删除|移除|无需|不用|负面[:：]|\b(?:negative(?:s)?|no|not|without|avoid(?:ing|ed|s)?|never|exclude(?:s|d)?|excluding|remove|drop)\b/i;
const VIEW_FACE_PATTERN=/\b(?:cheek and (?:one )?[^,;]*?eye (?:are|is) visible|slight three-quarter back view|[a-z-]*irises|iris|catchlights?|eyelashes|eyebrows|cheeks?|nose|lips|pupils?|eyelids?|eyeliner|mouth|(?<!bird\x27s-)(?<!worm\x27s-)eyes?(?![- ](?:level|height|patch|mask|glasses|of the storm))|facial (?:features|details?|expression)|face(?![- ](?:mask|cover|veil|paint))|head (?:fully )?visible|visible (?:head|bangs))\b/g;
const VIEW_SLOT_PATTERN=/\bcharacter\s*[1-9][0-9]*\b|角色\s*[1-9][0-9]*/g;
const VIEW_LOOKING_BACK_RE=/回头|回眸|转头看|斜回/;
const VIEW_FULL_INTENT_RE=/全身|全景|全身照|从头到脚|立绘|full[- ]?body|full[- ]?length|wide shot/i;
const VIEW_MEDIUM_INTENT_RE=/半身|七分身|齐膝|腰上|中景|upper[- ]?body|half[- ]?body|cowboy shot|medium shot|three[- ]?quarter length/i;
const VIEW_CLOSE_INTENT_RE=/过肩|肩后|特写|近景|大头|胸像|肖像|大脸|over[- ]?the[- ]?shoulder|close[- ]?up|extreme close[- ]?up|portrait|bust shot|headshot/i;
const VIEW_TIGHT_INTENT_RE=/特写|大头|极近景|脸部特写|肖像|胸像|close[- ]?up|extreme close[- ]?up|portrait|bust shot|headshot/i;
const VIEW_OVER_SHOULDER_INTENT_RE=/过肩|肩后|over[- ]?the[- ]?shoulder|\bots\b/i;
const VIEW_KEEP_DETAIL_INTENT_RE=/保留细节|保留五官|五官不变/i;
const VIEW_TRANSITION_RE=/(?:从|由|原(?:本|来)?(?:是)?)(.+?)(?:变成|换成|改成|转为|切换到|改为|变为|换为)(.+)$/;

function _viewRegexEscape(term){return term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}
function _viewAtoms(text){
  return (text||'').toLowerCase().replace(VIEW_NEGATIVE_SPAN_RE,'').replace(/[-+]?\d+(?:\.\d+)?::|::|[{}\[\]]/g,'').split(/[,，\n;；]/).map(part=>part.replace(/[_\s]+/g,' ').trim());
}
function _viewAsserted(part){
  return part&&!VIEW_NEGATION_RE.test(part)&&!/[|<>]/.test(part);
}
function _viewPositiveClauses(text){
  return _viewAtoms(text).filter(_viewAsserted);
}
function _viewWords(part){
  return part.toLowerCase().replace(/[-_‐–—\s]+/g,' ').trim();
}
function _viewMarkers(clauses){
  const markers={};
  for(const [kind,wants] of VIEW_ORIENTATION_SPECS){
    const term=_viewMatchTerm(clauses,wants);
    if(term)markers[kind]=term;
  }
  for(const part of clauses){
    const words=_viewWords(part);
    for(const [kind,pattern] of Object.entries(VIEW_VARIANTS))
      if(!markers[kind]&&pattern.test(words))markers[kind]=part;
  }
  return markers;
}
function _viewFaceTerms(part){
  const words=_viewWords(part);
  if(VIEW_VARIANTS.hidden.test(words)||/\b(?:bird|worm)'?s? eye\b/.test(words))return [];
  return [...part.matchAll(VIEW_FACE_PATTERN)].map(m=>m[0]);
}
const VIEW_EXACT=Object.fromEntries(VIEW_ORIENTATION_SPECS.map(([kind,terms])=>[kind,
  new RegExp('(^|[^a-z])(?:'+terms.map(_viewRegexEscape).join('|')+')(?![a-z])')]));
function _viewBlocks(part,kind){
  const words=_viewWords(part),exact=VIEW_EXACT[kind];
  if(kind==='back'&&VIEW_VARIANTS.hidden.test(words))return true;
  return VIEW_VARIANTS[kind].test(words)||(exact&&(exact.test(part)||exact.test(words)));
}
function _viewMatchTerm(clauses,terms){
  return terms.find(term=>clauses.some(part=>new RegExp('(^|[^a-z])'+_viewRegexEscape(term)+'(?![a-z])').test(part)));
}
function _viewMatchesAny(clause,terms){
  return terms.some(term=>new RegExp('(^|[^a-z])'+_viewRegexEscape(term)+'(?![a-z])').test(clause));
}

// Read-only; never rewrite prompts or block generation. Keep rules in sync with Python.
function detectPromptViewConflicts(draft) {
  const rules=[...VIEW_ORIENTATION_SPECS,...VIEW_FRAME_KINDS.map(k=>[k,[],[]])];
  const fields=(owner,path,side)=>{
    const result=[[path+side,owner[side]||'']];
    if(owner.core!=null)result.push([path+'core.'+side,owner.core[side]||'']);
    for(const [i,chunk] of (owner.prompt_chunks?.[side]||[]).entries())
      if(chunk.enabled)result.push([path+'prompt_chunks.'+side+'['+i+']',chunk.text||'']);
    return result;
  };
  const positives=(owner,path)=>fields(owner,path,'positive').map(([key,text])=>[key,_viewPositiveClauses(text)]);
  const result=[];
  // Preserve the existing five-field wire format; the opposite field can be positive.
  const add=(kind,positive_path,positive_term,negative_path,negative_term)=>result.push({kind,positive_path,positive_term,negative_path,negative_term});
  const globalNegative=fields(draft,'','negative'),globalPositive=positives(draft,'');
  const globalMarks=globalPositive.map(([key,parts])=>[key,_viewMarkers(parts)]);
  for(const [index,owner] of [draft,...draft.characters].entries()){
    const path=index?'characters['+(index-1)+'].':'',negatives=index?[...globalNegative,...fields(owner,path,'negative')]:globalNegative;
    const negativeFields=negatives.map(([key,text])=>[key,_viewPositiveClauses(text)]);
    const local=positives(owner,path),marks=local.map(([key,parts])=>[key,_viewMarkers(parts)]);
    for(const [positivePath,found] of marks){
      for(const [kind,,opposes] of rules){
        if(!found[kind]||(kind==='full'&&found.distance))continue;
        for(const [negativePath,terms] of negativeFields)
          for(const term of new Set(terms))
            if(opposes.includes(term)||_viewBlocks(term,kind))add(kind,positivePath,found[kind],negativePath,term);
      }
    }
    const localViews={};
    for(const [key,found] of marks)
      for(const [kind,term] of Object.entries(found))localViews[kind]??=[key,term];
    for(const axis of VIEW_AXES){
      const present=axis.filter(k=>localViews[k]);
      if(present.length<2||(present.includes('back')&&(localViews.turn||localViews.shoulder)))continue;
      for(const opposite of present.slice(1))add('orientation',...localViews[present[0]],...localViews[opposite]);
    }
    if(localViews.second_person&&!localViews.turn&&!localViews.shoulder){
      const kind=['back','away','hidden'].find(k=>localViews[k]);
      if(kind&&(kind!=='back'||!localViews.front))add('orientation',...localViews.second_person,...localViews[kind]);
    }
    for(const side of ['positive','negative'])
      for(const [fieldPath,text] of fields(owner,path,side))
        for(const term of new Set([...text.toLowerCase().matchAll(VIEW_SLOT_PATTERN)].map(m=>m[0])))
          add('slot_id',fieldPath,term,'','请改用 foreground/opponent 等通用空间关系（不写槽位编号，不串写他角外貌）');
    const context=index?[...globalPositive,...local]:local,contextMarks=index?[...globalMarks,...marks]:marks;
    const localPaths=new Set(local.map(([key])=>key));
    for(const [fullPath,found] of contextMarks){
      if(!found.full)continue;
      for(const [closePath,closeClauses] of context){
        if(index&&!localPaths.has(fullPath)&&!localPaths.has(closePath))continue;
        for(const term of new Set(closeClauses))
          if(!_viewBlocks(term,'turn')&&['medium','tight','shoulder'].some(k=>_viewBlocks(term,k)))
            add('framing',fullPath,found.full,closePath,term);
      }
    }
    let rear=localViews.back||localViews.hidden;
    if(!rear&&index&&!['front','side','second_person'].some(k=>localViews[k])){
      for(const [key,m] of globalMarks)if(m.back){rear=[key,m.back];break;}
    }
    if(rear&&!contextMarks.some(([,m])=>m.turn||(m.shoulder&&!m.full))){
      for(const [detailPath,clauses] of context){
        if(index&&!localPaths.has(rear[0])&&!localPaths.has(detailPath))continue;
        const terms=new Set(clauses.flatMap(_viewFaceTerms));
        for(const term of terms)add('face_detail',...rear,detailPath,term);
      }
    }
  }
  return result;
}
function formatPromptViewConflict(item) {
  const first=item.positive_path+'「'+item.positive_term+'」';
  return item.kind==='slot_id'?first+'：'+item.negative_term
    :first+' ↔ '+item.negative_path+'「'+item.negative_term+'」';
}

function parseViewInstructionIntent(instructionText) {
  const wants=Object.fromEntries(VIEW_ORIENTATION_SPECS.map(([kind])=>[kind,false]));
  const forbidden=Object.fromEntries(VIEW_ORIENTATION_SPECS.map(([kind])=>[kind,false]));
  let wants_looking_back=false,forbids_looking_back=false,wants_full=false,wants_medium=false;
  let wants_close=false,wants_tight=false,wants_over_shoulder=false,forbids_over_shoulder=false,keep_details=false;
  const applyPart=(text,negated=false)=>{
    const words=_viewWords(text),matching=negated?forbidden:wants;
    for(const [kind,,,,pattern] of VIEW_ORIENTATION_SPECS)
      if(pattern.test(text)||VIEW_VARIANTS[kind].test(words))matching[kind]=true;
    const shoulder=VIEW_OVER_SHOULDER_INTENT_RE.test(text)||VIEW_VARIANTS.shoulder.test(words);
    const turn=VIEW_LOOKING_BACK_RE.test(text)||VIEW_VARIANTS.turn.test(words);
    if(negated){
      forbids_looking_back||=turn;
      forbids_over_shoulder||=shoulder;
      return;
    }
    wants_looking_back||=turn||shoulder;
    wants_over_shoulder||=shoulder;
    wants_full||=VIEW_FULL_INTENT_RE.test(text)||VIEW_VARIANTS.full.test(words);
    wants_medium||=VIEW_MEDIUM_INTENT_RE.test(text)||VIEW_VARIANTS.medium.test(words);
    wants_tight||=VIEW_TIGHT_INTENT_RE.test(text)||VIEW_VARIANTS.tight.test(words);
    wants_close||=VIEW_CLOSE_INTENT_RE.test(text)||wants_tight||shoulder;
    keep_details||=VIEW_KEEP_DETAIL_INTENT_RE.test(text);
  };
  for(const raw of (instructionText||'').replace(VIEW_NEGATIVE_SPAN_RE,'').split(/[,，。.;；!\n]+/)){
    const clause=raw.trim().replaceAll('_',' ');
    if(!clause)continue;
    if(VIEW_NEGATION_RE.test(clause)){applyPart(clause,true);continue;}
    const transition=VIEW_TRANSITION_RE.exec(clause);
    if(transition){
      applyPart(transition[1].trim(),true);
      const right=transition[2].trim();
      applyPart(right,VIEW_NEGATION_RE.test(right));
      continue;
    }
    applyPart(clause,false);
  }
  return {wants,forbidden,wants_looking_back,forbids_looking_back,wants_full,wants_medium,wants_close,wants_tight,wants_over_shoulder,forbids_over_shoulder,keep_details};
}

function _splitTopPromptSegments(text) {
  const protectedRanges=[...text.matchAll(VIEW_NEGATIVE_SPAN_RE)].map(m=>[m.index,m.index+m[0].length]),stack=[];
  for(const m of text.matchAll(/[-+]?\d+(?:\.\d+)?::|::|[{}\[\]()]/g)){
    const tok=m[0];
    if(tok==='::'){
      if(stack.length&&stack[stack.length-1].type==='weight'){const start=stack.pop();protectedRanges.push([start.index,m.index+2]);}
    }else if(tok.endsWith('::'))stack.push({type:'weight',index:m.index});
    else if('{[('.includes(tok))stack.push({type:tok,index:m.index});
    else{
      const opener={'}':'{',']':'[',')':'('}[tok];
      if(stack.length&&stack[stack.length-1].type===opener){const start=stack.pop();protectedRanges.push([start.index,m.index+1]);}
    }
  }
  for(const item of stack)protectedRanges.push([item.index,text.length]);
  const inProtected=pos=>protectedRanges.some(([a,b])=>pos>=a&&pos<b);
  const segments=[];let idx=0,pendingSep='';const n=text.length;
  while(idx<n){
    const sepStart=idx;
    while(idx<n&&!inProtected(idx)&&',，;；\n\r \t'.includes(text[idx]))idx++;
    const sep=pendingSep+text.slice(sepStart,idx);
    if(idx>=n)break;
    const bodyStart=idx;
    while(idx<n&&(inProtected(idx)||!',，;；\n'.includes(text[idx])))idx++;
    const rawBody=text.slice(bodyStart,idx);
    const body=rawBody.replace(/[ \t\r]+$/,'');
    const trailing=rawBody.slice(body.length);
    segments.push({sep,body});
    pendingSep=trailing;
  }
  return segments;
}

function stripPromptClauses(text, predicate) {
  if(typeof text!=='string'||!text.trim())return [text,[]];
  const segments=_splitTopPromptSegments(text),kept=[],removed=[];
  const weightRe=/^([-+]?\d+(?:\.\d+)?::)([\s\S]*?)(::)$/;
  for(const seg of segments){
    const body=seg.body;
    if(!body)continue;
    if(body.search(VIEW_NEGATIVE_SPAN_RE)!==-1){kept.push(seg);continue;}
    const wm=weightRe.exec(body);
    if(wm){
      const [,prefix,inner,suffix]=wm;
      const innerParts=inner.split(/[,，\n;；]/).map(p=>p.trim());
      const surviving=[],droppedHere=[];
      for(const part of innerParts){
        if(!part)continue;
        const norm=part.toLowerCase().replace(/[{}\[\]]/g,'').replace(/[_\s]+/g,' ').trim();
        if(predicate(norm))droppedHere.push(part);
        else surviving.push(part);
      }
      if(!droppedHere.length)kept.push(seg);
      else if(surviving.length){removed.push(...droppedHere);kept.push({sep:seg.sep,body:prefix+surviving.join(', ')+suffix});}
      else removed.push(...droppedHere);
      continue;
    }
    const norm=body.toLowerCase().replace(/[-+]?\d+(?:\.\d+)?::|::|[{}\[\]]/g,'').replace(/[_\s]+/g,' ').trim();
    if(predicate(norm))removed.push(body);
    else kept.push(seg);
  }
  if(!removed.length)return [text,[]];
  if(!kept.length)return ['',removed];
  const out=kept.map((seg,i)=>{
    const sep=i===0?'':(/[,\n，;；]/.test(seg.sep)?seg.sep:', ');
    return sep+seg.body;
  });
  return [out.join('').trim(),removed];
}

function _ownerOrientations(owner) {
  let clauses=_viewPositiveClauses(owner?.positive||'');
  if(owner?.core!=null)clauses=clauses.concat(_viewPositiveClauses(owner.core.positive||''));
  for(const chunk of (owner?.prompt_chunks?.positive||[]))if(chunk.enabled)clauses=clauses.concat(_viewPositiveClauses(chunk.text||''));
  const markers=_viewMarkers(clauses);
  const present=new Set(VIEW_ORIENTATION_SPECS.filter(([kind])=>markers[kind]).map(([kind])=>kind));
  const explicit_rear=!!markers.hidden||!!markers.back&&markers.back!=='over-the-shoulder';
  return {clauses,present,explicit_rear,markers,looking_back:!!markers.turn,has_full:!!markers.full,
    has_close:!!(markers.medium||markers.tight||markers.shoulder)};
}

function reconcileViewConflictsForInstruction(draft, beforeDraft=null, instructionText='', options={}) {
  const copyVal=v=>typeof clone==='function'?clone(v):JSON.parse(JSON.stringify(v));
  const enabled=options.enabled!==undefined?!!options.enabled:(typeof advancedPromptsActive==='function'?advancedPromptsActive():true);
  const autoResolve=!!options.autoResolve,instructionOnly=options.instructionOnly&&!autoResolve;
  const result=copyVal(draft);
  instructionText=(instructionText||'').replace(VIEW_NEGATIVE_SPAN_RE,'');
  const globalIntent=parseViewInstructionIntent(instructionText);
  const cleaned=[];
  let skippedLocked=false;
  // A style example (including a new camera term echoed by the model) is not a view instruction.
  const beforeOwners=beforeDraft&&typeof beforeDraft==='object'?[beforeDraft,...(beforeDraft.characters||[])]:[];

  const applyStrip=(owner,ownerPath,side,match,reason)=>{
    const predicate=norm=>_viewAsserted(norm)&&match(norm);
    const [newVal,removed]=stripPromptClauses(owner[side]||'',predicate);
    if(removed.length){
      owner[side]=newVal;
      for(const term of removed)cleaned.push({path:ownerPath+side,term,reason});
    }
    if(owner.core&&typeof owner.core==='object'){
      const locked=!!(enabled&&owner.core[side+'_locked']);
      const curCore=owner.core[side]||'';
      const [newCore,coreRemoved]=stripPromptClauses(curCore,predicate);
      if(coreRemoved.length){
        if(locked)skippedLocked=true;
        else{
          owner.core[side]=newCore;
          for(const term of coreRemoved)cleaned.push({path:ownerPath+'core.'+side,term,reason});
        }
      }
    }
  };

  const owners=[result,...(result.characters||[])];
  let afterStates=owners.map(_ownerOrientations);
  const beforeStates=beforeOwners.map(o=>o&&typeof o==='object'?_ownerOrientations(o):null);
  const specMap=Object.fromEntries(VIEW_ORIENTATION_SPECS.map(s=>[s[0],s]));
  const ownerIntents=[globalIntent],namedTargets=[new Set()];
  for(let idx=1;idx<owners.length;idx++){
    const beforeOwner=beforeOwners[idx],sourceIndex=beforeOwner&&Object.hasOwn(beforeOwner,'source_index')?beforeOwner.source_index:idx-1;
    namedTargets.push(new Set());
    const clauses=(instructionText||'').split(/[,，。.;；!\n]+/).filter(clause=>{
      const roles=[...clause.matchAll(/(?:角色|character)\s*([1-9][0-9]*)/ig)].map(m=>Number(m[1])-1);
      if(roles.length===1&&roles[0]===sourceIndex)
        for(const [kind,value] of Object.entries(parseViewInstructionIntent(clause).wants))if(value)namedTargets[idx].add(kind);
      return !roles.length||roles.includes(sourceIndex)||parseViewInstructionIntent(clause).wants.pov;
    });
    ownerIntents.push(parseViewInstructionIntent(clauses.join('，')));
  }
  // Only one winner per axis: requested, then new, then inspector priority.
  for(let idx=0;idx<owners.length;idx++){
    const owner=owners[idx],path=idx?'characters['+(idx-1)+'].':'',st=afterStates[idx],intent=ownerIntents[idx];
    const bst=beforeStates[idx];
    const wanted=new Set(Object.keys(intent.wants).filter(k=>intent.wants[k]));
    const forbidden=new Set(Object.keys(intent.forbidden).filter(k=>intent.forbidden[k]&&!wanted.has(k)));
    const fresh=new Set([...st.present].filter(k=>bst&&!bst.present.has(k)));
    const targets=new Set(instructionOnly?[]:[...(autoResolve?st.present:fresh)].filter(k=>!forbidden.has(k)));
    for(const k of wanted)if(!idx||st.present.has(k)||namedTargets[idx].has(k)||k==='pov'||k==='third_person')targets.add(k);
    const turn=intent.wants_looking_back||(st.looking_back&&!intent.forbids_looking_back);
    const shoulder=intent.wants_over_shoulder||(st.markers.shoulder&&!intent.forbids_over_shoulder&&!intent.wants_full);
    if(!instructionOnly&&st.present.has('second_person')&&!forbidden.has('second_person')&&!(turn||shoulder||wanted.has('back'))){
      targets.add('second_person');targets.delete('back');
    }
    for(const axis of VIEW_AXES){
      const active=axis.filter(k=>targets.has(k));
      if(active.length<2)continue;
      const chosen=active.find(k=>wanted.has(k))||active.find(k=>fresh.has(k))||active[0];
      for(const k of active)if(k!==chosen)targets.delete(k);
    }
    if(targets.has('back')&&!(turn||shoulder))targets.delete('second_person');
    const ordered=Object.keys(specMap).filter(k=>targets.has(k));
    const negativeKinds=ordered.concat(VIEW_FRAME_KINDS.filter(k=>
      intent['wants_'+(k==='shoulder'?'over_shoulder':k)]||(autoResolve&&st.markers[k])));
    if(negativeKinds.length){
      const blocks=norm=>negativeKinds.some(k=>_viewBlocks(norm,k)||specMap[k]?.[2].includes(norm));
      applyStrip(owner,path,'negative',blocks,'opposing_negative');
      if(idx)applyStrip(result,'','negative',blocks,'global_opposing_negative');
    }
    for(const kind of ordered){
      const opposites=VIEW_AXES.filter(axis=>axis.includes(kind)).flat().filter(k=>k!==kind);
      if(kind==='second_person')opposites.push('back','away','hidden');
      if(kind==='back')opposites.push('second_person');
      applyStrip(owner,path,'positive',norm=>{
        const words=_viewWords(norm);
        if((turn||shoulder)&&['front','back','second_person'].includes(kind)){
          if(kind!=='back'||VIEW_VARIANTS.second_person.test(words)||VIEW_VARIANTS.front.test(words))return false;
        }
        if(['front','second_person'].includes(kind)&&wanted.has('back'))return false;
        if(kind==='pov'&&/\b(?:camera|lens)\b.*\bbehind\b/.test(words))return true;
        if(!_viewMatchesAny(norm,specMap[kind][3])&&!opposites.some(k=>_viewBlocks(norm,k)))return false;
        return wanted.has(kind)||autoResolve||kind==='second_person'||(bst&&bst.clauses.includes(norm));
      },'stale_'+kind+'_opposite');
    }
    if(intent.forbids_looking_back)applyStrip(owner,path,'positive',n=>_viewBlocks(n,'turn'),'forbids_looking_back');
    for(const kind of Object.keys(specMap))
      if(forbidden.has(kind))applyStrip(owner,path,'positive',n=>_viewBlocks(n,kind),'forbidden_'+kind);

    let full=intent.wants_full||intent.wants.distance,close=intent.wants_medium||intent.wants_close;
    if(!instructionOnly&&!full&&!close){
      const hasClose=st.has_close||afterStates[0].has_close;
      const hasFull=st.has_full||afterStates[0].has_full||(autoResolve&&!idx&&hasClose&&afterStates.some(subject=>subject.has_full));
      if(hasFull&&hasClose){
        if(bst){
          const oldFull=bst.has_full||beforeStates[0].has_full,oldClose=bst.has_close||beforeStates[0].has_close;
          full=oldClose&&!oldFull;close=oldFull&&!oldClose;
        }else if(autoResolve)full=true;
      }
    }
    if(intent.forbids_over_shoulder||(targets.has('pov')&&!intent.wants_over_shoulder&&!wanted.has('back')))
      applyStrip(owner,path,'positive',n=>_viewBlocks(n,'shoulder')&&!_viewBlocks(n,'turn'),
        intent.forbids_over_shoulder?'forbids_over_shoulder':'pov_clears_stale_ots');
    if(full&&!close){
      applyStrip(owner,path,'positive',n=>['medium','tight','shoulder'].some(k=>_viewBlocks(n,k))&&!_viewBlocks(n,'turn'),'framing_full_wins');
    }else if(close&&!full){
      applyStrip(owner,path,'positive',n=>_viewBlocks(n,'full'),'framing_close_wins');
      if(intent.wants_medium!==intent.wants_tight&&!intent.wants_over_shoulder){
        const other=intent.wants_medium?'tight':'medium';
        applyStrip(owner,path,'positive',n=>_viewBlocks(n,other),'framing_clear_'+other);
      }
    }
  }

  afterStates=owners.map(_ownerOrientations);
  const globalExplicitRear=afterStates[0].explicit_rear,globalLookingBack=afterStates[0].looking_back;
  for(let idx=0;idx<owners.length;idx++){
    const owner=owners[idx],path=idx?'characters['+(idx-1)+'].':'',st=afterStates[idx];
    const bst=idx<beforeStates.length?beforeStates[idx]:null;
    const isFrontLocal=idx>0&&(st.present.has('front')||st.present.has('second_person')),isSideLocal=idx>0&&st.present.has('side');
    const ownRear=st.explicit_rear,inheritedRear=idx>0&&!ownRear&&!isFrontLocal&&!isSideLocal&&globalExplicitRear;
    const intent=ownerIntents[idx];
    const distant=intent.wants.distance&&(st.present.has('distance')||afterStates[0].present.has('distance'));
    if(!(ownRear||inheritedRear||distant))continue;
    if(st.looking_back||globalLookingBack||intent.wants_looking_back||intent.wants.front||intent.wants.side||
        intent.keep_details||st.markers.shoulder||afterStates[0].markers.shoulder)continue;
    if(intent.wants.back||autoResolve||distant||(!instructionOnly&&((bst&&!bst.explicit_rear&&ownRear)||
        (inheritedRear&&beforeStates.length&&!beforeStates[0].explicit_rear))))
      applyStrip(owner,path,'positive',n=>_viewFaceTerms(n).length,'rear_invisible_face_detail');
  }

  for(let idx=0;idx<owners.length;idx++){
    const owner=owners[idx],path=idx?'characters['+(idx-1)+'].':'';
    for(const side of ['positive','negative'])
      applyStrip(owner,path,side,norm=>/^(?:character|角色)\s*[1-9][0-9]*$/.test(norm),'standalone_slot_id');
  }

  return {draft:result,cleaned,skippedLocked};
}

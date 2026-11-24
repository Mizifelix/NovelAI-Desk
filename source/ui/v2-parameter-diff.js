"use strict";
const V2_PARAMETER_FIELDS = [
  {id:'model',label:'模型',keys:['model'],event:'change'},
  {id:'size',label:'分辨率',keys:['width','height']},
  {id:'steps',label:'步数',keys:['steps'],event:'input'},
  {id:'scale',label:'Guidance',keys:['scale'],event:'input'},
  {id:'seed',label:'Seed',keys:['seed'],event:'input'},
  {id:'sampler',label:'采样器',keys:['sampler'],event:'change'},
  {id:'noise_schedule',label:'噪声调度',keys:['noise_schedule'],event:'change'}
];
const v2ParameterBaselines=new Map(),v2ParameterNodes=new Map();
let v2ParameterDiffBound=false;

function v2ParameterSnapshot() {
  return Object.freeze(Object.fromEntries(V2_PARAMETER_FIELDS.flatMap(field=>field.keys.map(key=>[key,draft[key]]))));
}
function v2ParameterComparable(key,value) {
  if(key==='seed'&&String(value).trim()==='')return '';
  return ['width','height','steps','scale','seed'].includes(key)?Number(value):value;
}
function v2ParameterChanged(field,baseline) {
  return field.keys.some(key=>!Object.is(v2ParameterComparable(key,draft[key]),v2ParameterComparable(key,baseline[key])));
}
function v2ParameterInitialText(field,baseline) {
  if(field.id==='size')return baseline.width+' × '+baseline.height;
  if(field.id==='seed'&&String(baseline.seed).trim()==='')return '随机';
  return String(baseline[field.keys[0]]);
}
function rememberV2ParameterBaseline() {
  // Only call after a workspace's loaded draft has been rendered, never from an input listener.
  if(!v2ParameterDiffBound)return;
  const workspace=editorAIWorkspace();
  if(!v2ParameterBaselines.has(workspace))v2ParameterBaselines.set(workspace,v2ParameterSnapshot());
  renderV2ParameterDiff();
}
function forgetV2ParameterBaseline(workspace) {
  v2ParameterBaselines.delete(workspace);renderV2ParameterDiff();
}
function renderV2ParameterDiff() {
  if(!v2ParameterDiffBound)return;
  const workspace=editorAIWorkspace(),baseline=v2ParameterBaselines.get(workspace);
  for(const field of V2_PARAMETER_FIELDS) {
    const node=v2ParameterNodes.get(field.id),changed=!!baseline&&v2ParameterChanged(field,baseline);
    node.workspace=workspace;node.button.hidden=!changed;
    node.control.classList.toggle('v2-parameter-control-changed',changed);
    if(baseline)node.button.title='还原'+field.label+'为 '+v2ParameterInitialText(field,baseline)+'（本次启动后首次打开此工作区时的值）';
  }
}
function restoreV2Parameter(fieldId,expectedWorkspace) {
  if(editorAIWorkspace()!==expectedWorkspace)throw new Error('工作区已切换，未还原其他图片的参数');
  if(switchingImage||imagePromptVersionBusy)throw new Error('正在切换图片或提示词版本，请稍后还原');
  const baseline=v2ParameterBaselines.get(expectedWorkspace);
  if(!baseline)throw new Error('工作区尚未完成载入，暂不能还原参数');
  const field=V2_PARAMETER_FIELDS.find(item=>item.id===fieldId);
  if(field.id==='size') {
    draft.width=baseline.width;draft.height=baseline.height;
    renderSize();persist();scheduleCost();
  } else {
    const control=$(field.id);
    control.value=String(baseline[field.keys[0]]);
    control.dispatchEvent(new Event(field.event,{bubbles:true}));
  }
  renderV2ParameterDiff();
}
function bindV2ParameterDiff() {
  for(const field of V2_PARAMETER_FIELDS) {
    const control=$(field.id),label=control.closest('label');
    const button=document.createElement('button');button.type='button';button.className='v2-parameter-restore';
    button.textContent='还原';button.hidden=true;button.setAttribute('aria-label','还原'+field.label+'到此工作区的初始值');
    const node={control,button,workspace:'',pointerWorkspace:''};
    button.addEventListener('pointerdown',()=>{node.pointerWorkspace=node.workspace;});
    button.addEventListener('click',event=>{
      event.preventDefault();event.stopPropagation();
      const expected=event.detail===0?node.workspace:node.pointerWorkspace;node.pointerWorkspace='';
      try{restoreV2Parameter(field.id,expected);}catch(error){toast(error.message,true);}
    });
    label.classList.add('v2-parameter-field');label.append(button);v2ParameterNodes.set(field.id,node);
  }
  v2ParameterDiffBound=true;rememberV2ParameterBaseline();
}

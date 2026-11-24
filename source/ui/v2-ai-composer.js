// Keep the existing request pipeline; shortcuts only prepare user-editable instructions.
function v2AIInstruction(key) {
  return {
    polish:'优化当前提示词的表达、层次和细节。保持既有角色身份、画风核心、锁定内容与正负面分区；不要无故添加角色。',
    composition:'只调整当前画面的镜头、构图与光线。保持角色身份、服饰、画风核心及已锁定内容不变。',
    variation:'基于当前图片任务的提示词制作一个新变化版本。保持角色身份和画风核心，保留负面提示词与锁定内容；场景变化以我补充的要求为准。'
  }[key];
}
function stageV2AIInstruction(key) {
  const input=$('chatInput'),instruction=v2AIInstruction(key);
  if(chatActionsBusy()||switchingImage)return;
  input.value=input.value.trim()?input.value.trimEnd()+'\n\n'+instruction:instruction;
  stashChatConversationDraft();
  input.focus();input.setSelectionRange(input.value.length,input.value.length);
}
function syncV2AIComposer() {
  const target=$('v2AITarget');
  if(!target)return;
  const id=editorAIWorkspace();
  const label=workflowActive?'本镜 · '+workflowScene().title:draftImageId?'本图 · '+draft.title:'普通画稿 · '+draft.title;
  target.textContent=label;target.title=label;
  target.dataset.workspace=id;
  for(const button of document.querySelectorAll('[data-v2-ai-action]'))button.disabled=chatActionsBusy()||switchingImage;
  $('chatSend').textContent=draftImageId&&!workflowActive?'发送并写入本图 AI 版':workflowActive?'发送并写入当前分镜':'发送并写入当前画稿';
}
function bindV2AIComposer() {
  const panel=$('chatPanel'),fold=$('aiSettingsDetails');
  panel.insertBefore($('apiModelControls'),fold);
  panel.insertBefore($('chatModelControls'),fold);
  const composer=document.createElement('section');
  composer.className='v2-ai-composer';composer.setAttribute('aria-label','当前工作区 AI 输入');
  const target=document.createElement('strong');target.id='v2AITarget';target.className='v2-ai-target';
  const quick=document.createElement('div');quick.className='v2-ai-quick-actions';
  for(const [key,title] of [['polish','优化提示词'],['composition','调整构图'],['variation','延展画面']]) {
    const button=document.createElement('button');
    button.type='button';button.className='quiet';button.dataset.v2AiAction=key;button.textContent=title;
    button.title='填入指令，可修改后发送';button.onclick=()=>stageV2AIInstruction(key);quick.append(button);
  }
  composer.append(target,quick);
  const start=panel.querySelector('.chat-controls');
  const nodes=[];for(let node=start;node;node=node.nextElementSibling)nodes.push(node);
  start.before(composer);composer.append(...nodes);
  syncV2AIComposer();
}

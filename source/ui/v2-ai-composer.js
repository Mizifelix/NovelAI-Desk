// Quick actions stage editable text; the persistent switch controls system instructions.
let aiReplaceCleanEnabled=true;
function syncV2ReplaceClean() {
  const button=$('v2ReplaceCleanToggle');
  if(!button)return;
  button.classList.toggle('is-on',aiReplaceCleanEnabled);
  button.setAttribute('aria-checked',String(aiReplaceCleanEnabled));
  button.textContent='换风清冲突 · '+(aiReplaceCleanEnabled?'开':'关');
}
function bindV2ReplaceClean(enabled=true) {
  aiReplaceCleanEnabled=enabled;
  syncV2ReplaceClean();
}
function v2AIInstruction(key) {
  return {
    viewpoint:'按本次描述换人称、机位、景别与互动。依空间协议分清五要素和遮挡，人称互换时观察者退隐、目标对调；按角色隔离，匿名不写编号，四区同步清冲突。',
    polish:'优化当前提示词的表达、层次和细节。保持既有角色身份、画风核心、锁定内容与正负面分区；不要无故添加角色。',
    composition:'只调整当前画面的镜头、构图与光线。保持角色身份、服饰、画风核心及已锁定内容不变。',
    variation:'基于当前图片任务的提示词制作一个新变化版本。保持角色身份和画风核心，保留负面提示词与锁定内容；场景变化以我补充的要求为准。',
    style:'只把当前画稿整体换成上方参考的新画风：提取画师串、媒介、线条笔触、光影质感与配套画风正负面，整块清除旧画师与旧画风及冲突负面，不要保留旧画师；权重配比与全稿权重密度一并按新画风调整并压平旧稿多余高权重长句；不要照抄参考里原本的人物、外貌、服装、动作与背景场景，完整保留当前图的角色与主体内容。',
  }[key];
}
function stageV2AIInstruction(key) {
  const input=$('chatInput'),instruction=v2AIInstruction(key);
  if(switchingImage)return;
  if(!input.value.includes(instruction))input.value+=input.value?'\n\n'+instruction:instruction;
  stashChatConversationDraft();
  input.focus();input.setSelectionRange(input.value.length,input.value.length);
}
function syncV2AIComposer() {
  const target=$('v2AITarget');
  if(!target)return;
  const id=editorAIWorkspace();
  const label=workflowActive?'本镜 · '+workflowScene().title:draftImageId?'本图 · '+(selected?.title?.trim() || '未命名图片'):'普通画稿 · '+draft.title;
  target.textContent=label;target.title=label;
  target.dataset.workspace=id;
  for(const button of document.querySelectorAll('[data-v2-ai-action]'))button.disabled=switchingImage;
  const autoGen=typeof aiAutoGenerateEnabled!=='undefined'&&!!aiAutoGenerateEnabled&&typeof conciseModeEnabled!=='undefined'&&!!conciseModeEnabled;
  $('chatSend').textContent=autoGen
    ?(draftImageId&&!workflowActive?'发送、写入 AI 版并生图':workflowActive?'发送、写入分镜并生图':'发送、写入画稿并生图')
    :(draftImageId&&!workflowActive?'发送并写入本图 AI 版':workflowActive?'发送并写入当前分镜':'发送并写入当前画稿');
}
function bindV2AIComposer() {
  const panel=$('chatPanel'),fold=$('aiSettingsDetails');
  if(!panel||panel.querySelector('.v2-ai-composer'))return;
  if(fold&&fold.parentElement){
    if($('apiModelControls'))fold.parentElement.insertBefore($('apiModelControls'),fold);
    if($('chatModelControls'))fold.parentElement.insertBefore($('chatModelControls'),fold);
  }
  const composer=document.createElement('section');
  composer.className='v2-ai-composer';composer.setAttribute('aria-label','当前工作区 AI 输入');
  const target=document.createElement('strong');target.id='v2AITarget';target.className='v2-ai-target';
  const quick=document.createElement('div');quick.className='v2-ai-quick-actions';
  for(const [key,title] of [['polish','优化提示词'],['composition','调整构图'],['variation','延展画面'],['style','换此画风'],['viewpoint','换视角']]) {
    const button=document.createElement('button');
    button.type='button';button.className='quiet';button.dataset.v2AiAction=key;button.textContent=title;
    button.title='填入指令，可修改后发送';button.onclick=()=>stageV2AIInstruction(key);quick.append(button);
  }
  const toggle=document.createElement('button');
  toggle.id='v2ReplaceCleanToggle';toggle.type='button';toggle.className='quiet v2-replace-clean-toggle';
  toggle.setAttribute('role','switch');toggle.setAttribute('aria-label','换风清冲突');
  toggle.title='默认开启并自动保存：发送时清理四区冲突；关闭仅停用换风强替换策略，通用换视角协议始终生效；不改输入框';
  toggle.onclick=async()=>{
    toggle.disabled=true;
    try {
      aiReplaceCleanEnabled=await api.save_ai_replace_clean(!aiReplaceCleanEnabled);
      syncV2ReplaceClean();
    } catch(error) {
      toast('换风清冲突保存失败：'+error.message,true);
    } finally {
      toggle.disabled=false;
    }
  };
  quick.append(toggle);
  composer.append(target,quick);
  const start=panel.querySelector('.chat-controls');
  if(start){
    const nodes=[];for(let node=start;node;node=node.nextElementSibling)nodes.push(node);
    start.before(composer);composer.append(...nodes);
  }else{
    panel.append(composer);
  }
  syncV2ReplaceClean();
  syncV2AIComposer();
}

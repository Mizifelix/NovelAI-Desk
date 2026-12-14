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
    viewpoint:'按本轮要求换人称、机位或景别。遵循常驻空间协议，分清五要素与遮挡；互换时观察者退隐、目标对调。朝向按角色隔离，匿名不写编号，四区清冲突。',
    polish:'优化当前提示词的层次和表达，合并重复修饰、消除矛盾。保留有效权重、角色身份与动作、画风、正负面分区和锁定内容，不擅自增删角色。',
    composition:'只调整镜头、取景、主体位置和画面层次，明确前后关系与视觉重心。保留动作、角色身份、服饰、互动、画风和锁定内容，不改剧情。',
    variation:'以当前画稿制作一个画面变体，不改尺寸或其他生成参数。保留角色身份、画风、有效负面和锁定内容；按本轮要求变化场景，未指定时只延展环境细节。',
    style:'只换此画风：完全替换可修改区域的旧画师和旧画风，旧的画师和画风全部去掉，不降权混留。采用本轮参考的画师配比、媒介、线条笔触、光影质感与配套正负面，四区同步清除直接冲突的负面。只弱化冲突或多余的旧渲染修饰，保留当前角色、外貌服饰、动作、构图、背景与主体必要权重，不照搬参考主体，不改锁定内容。',
  }[key];
}
function stageV2AIInstruction(key) {
  const input=$('chatInput'),instruction=v2AIInstruction(key);
  if(switchingImage)return;
  if(!input.value.includes(instruction)){
    input.value+=input.value?'\n\n'+instruction:instruction;
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }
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
  if(!$('chatInput').value.trim()&&aiAttachments.some(usesImageInformation)){
    $('chatSend').textContent=aiAutoGenerateEnabled?'按图信息填入并生成 '+draft.count+' 张':'按图信息发送并填入';
    return;
  }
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

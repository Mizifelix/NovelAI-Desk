// Quick actions stage editable text; the persistent switch controls system instructions.
let aiReplaceCleanEnabled=true;
function syncV2ReplaceClean() {
  const button=$('v2ReplaceCleanToggle');
  if(!button)return;
  button.classList.toggle('is-on',aiReplaceCleanEnabled);
  button.setAttribute('aria-checked',String(aiReplaceCleanEnabled));
  button.textContent='自动清旧冲突 · '+(aiReplaceCleanEnabled?'开':'关');
}
function bindV2ReplaceClean(enabled=true) {
  aiReplaceCleanEnabled=enabled;
  syncV2ReplaceClean();
}
function v2AIInstruction(key) {
  return {
    viewpoint:'换视角：按常驻空间协议调整五要素，四区清冲突，朝向负面按角色隔离，不写编号。互换人称时观察者退隐、与目标对调，兼顾本轮其他要求。',
    polish:'优化当前提示词的层次和表达，合并重复修饰、消除矛盾。保留有效权重、正负面分区和锁定内容；本轮未涉及的角色身份、动作和画风照旧，不擅自增删角色。',
    composition:'调整镜头、取景、主体位置和画面层次，明确前后关系与视觉重心。本轮无其他要求时保留动作、角色身份、服饰、互动和画风，不改剧情。',
    variation:'以当前画稿制作一个画面变体，不改尺寸或其他生成参数。按本轮要求变化角色、画风或场景，保留有效负面和锁定内容；未指定时只延展环境细节。',
    style:'只换画风：完全替换可修改区域的旧画师和旧画风，清除旧媒介、线条、上色、光影、色调、质感、年份与旧画质模板词，未锁核心也要检查，旧的画师和画风全部去掉，不降权混留。同步清除旧文字、对白、气泡、拟声词、标题、水印、署名和 logo，只画本轮明确要求保留或绘制的文字。采用本轮参考的画师配比、媒介、线条笔触、光影质感与配套正负面，四区同步清除直接冲突的负面。默认保留当前角色、外貌服饰、动作、构图、背景与主体必要权重，主体长句只弱化冲突或多余的旧渲染修饰。默认不照搬参考主体，本轮另有要求时优先按其执行；不改锁定内容、只读词块和分镜基础。',
    character_swap:'只留角色重画：默认仅保留当前角色身份、核心外貌设定，保护已锁定核心、只读词块和分镜基础。彻底删除可修改区（含未锁核心）的旧画师串、旧画风、旧文字、对白、气泡、拟声词、标题、水印、署名、logo、旧背景场景与环境道具、旧动作、构图、氛围及冲突负面。采用本轮参考的画师串和画风，默认不照搬参考人物，本轮另有要求时优先按其执行。只画本轮明确要求保留或绘制的文字。按本轮参考与需求从头重写画面及各角色四区正负面，未提及的旧内容也不保留，不改生成参数。',
  }[key];
}
function stageV2AIInstruction(key) {
  const input=$('chatInput'),instruction=v2AIInstruction(key);
  if(switchingImage||isPureChat())return;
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
  const id=editorAIWorkspace(),pure=isPureChat(),prefix=pure?'纯净':'';
  const label=workflowActive?'本镜 · '+workflowScene().title:draftImageId?'本图 · '+(selected?.title?.trim() || '未命名图片'):draft.title?'普通画稿 · '+draft.title:'独立新画稿';
  target.textContent=target.title=(pure?'纯净模式 · ':'')+label;
  target.dataset.workspace=id;
  for(const button of document.querySelectorAll('[data-v2-ai-action]'))button.disabled=switchingImage;
  if(!$('chatInput').value.trim()&&aiAttachments.some(usesImageInformation)){
    $('chatSend').textContent=prefix+(aiAutoGenerateEnabled?'按图信息填入并生成 '+draft.count+' 张':'按图信息发送并填入');
    return;
  }
  const autoGen=aiAutoGenerateEnabled&&(pure||conciseModeEnabled);
  $('chatSend').textContent=prefix+(autoGen
    ?(draftImageId&&!workflowActive?'发送、写入 AI 版并生图':workflowActive?'发送、写入分镜并生图':'发送、写入画稿并生图')
    :(draftImageId&&!workflowActive?'发送并写入本图 AI 版':workflowActive?'发送并写入当前分镜':'发送并写入当前画稿'));
}
function bindV2AIComposer() {
  const panel=$('chatPanel');
  if(!panel||panel.querySelector('.v2-ai-composer'))return;
  const composer=document.createElement('section');
  composer.className='v2-ai-composer';composer.setAttribute('aria-label','当前工作区 AI 输入');
  const target=document.createElement('strong');target.id='v2AITarget';target.className='v2-ai-target';
  const quick=document.createElement('div');quick.className='v2-ai-quick-actions';
  for(const [key,label,title] of [
    ['polish','优化提示词','优化提示词的层次与表达，合并重复词，保留当前角色、画风与构图（填入后可修改再发送）'],
    ['composition','调整构图','只调整镜头、取景和画面层次，不改角色、动作、剧情与画风（填入后可修改再发送）'],
    ['variation','延展画面','保留角色与画风，延展场景与环境细节生成变体，不改尺寸和生成参数（填入后可修改再发送）'],
    ['style','只换画风','只换成参考的画师与画风并清掉旧文字/水印，保留当前角色、服饰、动作、构图与背景'],
    ['character_swap','只留角色重画','只保留当前角色身份、核心外貌与锁定内容，画风、背景场景、动作构图与旧文字全部按参考重画'],
    ['viewpoint','换视角','切换人称、机位或景别（如正面/背面/俯视/特写），自动清理打架的旧方向与冲突词']
  ]) {
    const button=document.createElement('button');
    button.type='button';button.className='quiet';button.dataset.v2AiAction=key;button.textContent=label;
    button.title=title;button.onclick=()=>stageV2AIInstruction(key);quick.append(button);
  }
  const toggle=document.createElement('button');
  toggle.id='v2ReplaceCleanToggle';toggle.type='button';toggle.className='quiet v2-replace-clean-toggle';
  toggle.setAttribute('role','switch');toggle.setAttribute('aria-label','自动清旧冲突');
  toggle.title='默认开启并自动保存：换画风或改图时自动清理四区里会打架的旧画风与冲突词；关闭仅停用附加清理规则，不影响明确重画指令与换视角防冲突';
  toggle.onclick=async()=>{
    toggle.disabled=true;
    try {
      aiReplaceCleanEnabled=await api.save_ai_replace_clean(!aiReplaceCleanEnabled);
      syncV2ReplaceClean();
    } catch(error) {
      toast('自动清旧冲突保存失败：'+error.message,true);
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

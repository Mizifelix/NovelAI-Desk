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
    viewpoint:'换视角：按常驻空间协议拆五要素，强加权置顶新机位透视，重写构图和地平线，四区删旧视角与阻断负面，按角色隔离、不写编号；人称互换时观察者退隐、与目标对调，兼顾本轮其他要求。',
    polish:'优化提示词：按 NovelAI 的画师与画风 → 镜头构图 → 动作交互与视线 → 服饰细节 → 环境光影氛围梳理。合并重复与同义堆叠，将易冲突的冗长散文句拆成清晰英文短标签，压平异常堆叠高权，剔除无效画质词。画面框只留全局构图、环境、公共互动与画风，角色专属特征归入各自 characters[*]。四区核对，删除与正面矛盾的负面词，保留有效权重、正负面分区和锁定内容。保持当前角色身份、核心设定、动作、画风与构图不变，不擅自增删角色。',
    composition:'调整构图：实质改变镜头景别、取景裁切、主体位置与画面占比，按场景选用三分法、对角线、框架或留白，以前后景遮挡和纵深层次突出主体。把新构图与景别标签加权置顶于画面 positive 开头，删净冲突的旧景别和平庸居中词，清除四区阻断目标构图的负面。未另行指定时保留动作、角色身份、外貌服饰、互动与画风，不改剧情。',
    variation:'延展画面：以当前画稿为锚点制作画面变体，不改尺寸或其他生成参数。向空间外围与纵深延展环境细节：前景适度遮挡，中景用建筑或环境道具交代故事，远景延伸空间透视。分层安排光影与色温冷暖对比，按场景选用风、微尘、光斑等自然动态元素，增强画面完整度与故事张力。保持当前角色身份、核心外貌与主画风，保留有效负面和锁定内容；本轮另有指定变化方向时按指定执行。',
    style:'只换画风：完全替换可修改区域的旧画师和旧画风，清除旧媒介、线条、上色、光影、色调、质感、年份与旧画质模板词，未锁核心也要检查，旧的画师和画风全部去掉，不降权混留。同步清除旧文字、对白、气泡、拟声词、标题、水印、署名和 logo，只画本轮明确要求保留或绘制的文字。彻底剥离参考原图的人物外貌、体型、年龄、服装与具体场景，只抽取画师串与画师配比、媒介、线条笔触、上色方式、光影质感、色彩与配套正负面。按新画风权重配方重平衡全稿权重密度，四区同步清除直接冲突的负面。默认保留当前角色、外貌服饰、动作、构图、背景与主体必要权重，主体长句只弱化冲突或多余的旧渲染修饰。默认不照搬参考主体，本轮另有要求时优先按其执行；不改锁定内容、只读词块和分镜基础。',
    character_swap:'只留角色重画：默认仅保留当前角色身份、核心外貌设定与姓名，保护已锁定核心、只读词块和分镜基础。彻底删除可修改区（含未锁核心）的旧画师串、旧画风、旧文字、对白、气泡、拟声词、标题、水印、署名、logo、旧背景场景与环境道具、旧动作、构图、氛围及冲突负面。采用本轮参考的画师串和画风，默认不照搬参考人物，本轮另有要求时优先按其执行。只画本轮明确要求保留或绘制的文字。按本轮参考与需求从头重写画面及各角色四区正负面，构建全新的镜头构图、动作互动、环境光影与新画风，未提及的旧内容也不保留，不改生成参数。',
  }[key];
}
function stageV2AIInstruction(key) {
  if(switchingImage||isPureChat())return;
  stageAIInstructionText(v2AIInstruction(key));
}
function stageAIInstructionText(instruction){
  const input=$('chatInput');
  if(instruction&&!input.value.includes(instruction)){
    input.value+=input.value?'\n\n'+instruction:instruction;
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  stashChatConversationDraft();
  input.focus();input.setSelectionRange(input.value.length,input.value.length);
}
let aiFlowSource=null;
function syncAIActiveFlow(){
  const edit=aiActiveEdit(),source=edit?.source,refs=activeFlowReferences();
  const bar=$('v2AIActiveFlowBar'),toggle=$('aiUseEditSourceToggle'),hint=$('aiEditVisionHint');
  const unsupported=aiOptions?.image_input===false;
  // Consent belongs to the displayed base, not the next file or workspace.
  if(source!==aiFlowSource||unsupported)toggle.checked=false;
  aiFlowSource=source;
  bar.hidden=!edit&&!refs.length;
  if(bar.hidden)return;
  const status=edit?[activeFlowEditLabel()]:[];
  if(refs.length){
    const types=[...new Set(refs.map(ref=>preciseReferenceTypes[ref.type]))];
    status.push('精确参考 ×'+refs.length+'（'+types.join('、')+'）');
  }
  $('v2AIActiveFlowStatus').textContent=status.join(' · ');
  $('aiUseEditSourceLabel').hidden=!source;
  toggle.disabled=!source||unsupported;
  hint.hidden=!source||!unsupported;
  hint.textContent=hint.hidden?'':'当前模型不支持看图，仍会同步改图文字上下文';
}
function stageActiveFlowAIInstruction(kind){
  if(switchingImage)return;
  revealChatPanel();
  syncAIActiveFlow();
  const toggle=$('aiUseEditSourceToggle');
  if(kind!=='reference'&&aiActiveEdit()?.source&&aiOptions?.image_input===true&&!toggle.checked)toggle.click();
  const instructions={
    infill:'局部重绘：请只改涂抹区域相关的提示词，保留其他部分。需要改的是：',
    img2img:'图生图：请结合底图和重绘强度调整提示词，保留主体结构。想改成：',
    reference:'请配合已启用的精确参考图类型调整提示词，避免与参考设定冲突。具体要求：',
  };
  stageAIInstructionText(isPureChat()?null:DeskI18n.translate(instructions[kind]));
}
function syncV2AIComposer() {
  const target=$('v2AITarget');
  if(!target)return;
  syncAIActiveFlow();
  const id=editorAIWorkspace(),pure=isPureChat(),strict=aiChatMode==='strict',prefix=pure?'纯净':strict?'专注':'';
  const label=workflowActive?'本镜 · '+workflowScene().title:draftImageId?'本图 · '+(selected?.title?.trim() || '未命名图片'):draft.title?'普通画稿 · '+draft.title:'独立新画稿';
  target.textContent=target.title=(pure?'纯净模式 · ':strict?'专注执行 · ':'')+label;
  target.dataset.workspace=id;
  for(const button of document.querySelectorAll('[data-v2-ai-action]'))button.disabled=switchingImage;
  if(!$('chatInput').value.trim()&&aiAttachments.some(usesImageInformation)){
    $('chatSend').textContent=prefix+(aiAutoGenerateEnabled?'按图信息填入并生成 '+draft.count+' 张':'按图信息发送并填入');
    return;
  }
  const autoGen=aiAutoGenerateEnabled&&(pure||strict||conciseModeEnabled);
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
  $('aiUseEditSourceToggle').onchange=event=>{
    if(event.target.checked){
      $('chatUseCurrentImage').checked=false;
      syncConciseUseCurrentImage();
    }
  };
  $('chatUseCurrentImage').addEventListener('change',event=>{
    if(event.target.checked)$('aiUseEditSourceToggle').checked=false;
  });
  composer.append(target,$('v2AIActiveFlowBar'),quick);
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

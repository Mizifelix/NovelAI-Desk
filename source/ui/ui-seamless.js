'use strict';

// Reuse the controls' own click paths, including their validation and cost dialogs.
function quickCommandItems(){
  const needImage=()=>!selected?'请先选图':selected.missing?'原图缺失':switchingImage||draftCreation?'画稿切换中':'';
  const needDraft=()=>workflowActive?'请先退出分镜':'';
  const needPrompt=()=>isPureChat()?'请切到提示词模式':'';
  const sequenceReason=()=>needDraft()||(!conciseModeEnabled&&needPrompt());
  const generationReason=()=>switchingImage||imagePromptVersionBusy?'正在切换画稿':'';
  const folderOrderReason=()=>folderOperationBusy||movingImages?'正在整理文件夹':'';
  function revealAssistant(){
    if(document.body.classList.contains('ai-hidden'))$('toggleAI').click();
    showLeftPanel('chat');
  }
  function openSequence(button){
    revealAssistant();
    const panel=$(button.getAttribute('aria-controls'));
    if(panel.hidden)button.click();
    else panel.scrollIntoView({block:'nearest'});
  }
  function openRoll(){
    showArtistPanel(false);setArtistRollOpen(true);
  }
  const tuneRoll=id=>()=>{
    openRoll();
    if($('artistRollResult').hidden)return toast('请先抽一组画师串');
    $(id).click();
    $(id).scrollIntoView({block:'nearest'});
  };
  function toggleSection(button){
    closeEditorOverlays();
    button.click();
    button.scrollIntoView({block:'center'});
  }
  const group=label=>(name,aliases,id,key='',blocked,run)=>{
    const target=()=>typeof id==='string'?$(id):id();
    function reason(){
      const message=blocked?.();
      if(message)return message;
      const control=target();
      // Assistant and gallery controls are wired asynchronously after the editor.
      if(!control||(!control.onclick&&!control.onchange&&control.tagName!=='SUMMARY'))return '功能加载中';
      if(control.closest('[inert]'))return lineageBrowserOpen?'请回到编辑工作台':'正在切换画稿';
      if(control.matches(':disabled'))return '暂不可用';
      return '';
    }
    return {group:label,name,aliases,key,reason,enabled:()=>!reason(),
      execute:()=>run?run(target()):target().click()};
  };
  const view=group('界面模式'),edit=group('提示词与编辑'),image=group('改图与放大');
  const ai=group('AI 与高级创作'),gallery=group('图库与图片');
  return [
    view('切换简洁模式','普通 精简 concise compact','conciseModeToggle'),
    view('打开功能速览','帮助 指南 新手 guide help','appGuideBtn'),
    ...(!document.body.classList.contains('remote-web-client')?
      [view('开启/管理手机与安卓端扫码直连','手机 平板 配对 二维码 安卓 Android PWA','mobileConnectBtn')]:[]),
    view('收起或展开图库','折叠 gallery collapse','galleryCollapseBtn'),
    view('切换编辑工作台与图谱系','谱系 lineage workspace',()=>$(lineageBrowserOpen?'lineageEditorTab':'lineageBrowseTab')),
    view('显示或隐藏 AI 助手','侧栏 assistant sidebar','toggleAI'),

    edit('新建空白画稿','新画稿 blank draft','newDraftBtn'),
    edit('带词新建','复制画稿 duplicate clone','newCopyDraftBtn'),
    edit('打开画师串','画风 artist style','artistQuickBtn','Alt+A',null,()=>showArtistPanel()),
    edit('画师串随机混搭','抽卡 random roll mix','artistRollToggle','',null,openRoll),
    edit('画师串 · 强力融合（禁止画师合作 ×2）','禁合作 搅拌 artist collaboration fusion','artistAntiCollabBtn','',generationReason),
    edit('混搭画师串 · 加入当前图','我的图 画风 roll mix','artistRollToggle','',needImage,()=>openArtistRollWithCurrent()),
    edit('混搭画师串 · 主辅配比','阶梯 黄金配比 roll tiered','artistRollToggle','',null,tuneRoll('artistRollTiered')),
    edit('混搭画师串 · 只洗权重','随机权重 roll shuffle','artistRollToggle','',null,tuneRoll('artistRollShuffle')),
    edit('混搭画师串 · 追加一槽','增加画师 roll add','artistRollToggle','',null,tuneRoll('artistRollAddSlot')),
    edit('打开精确参考','参考图 reference precise','preciseReferenceQuickBtn','Alt+R',null,()=>setPreciseReferenceOpen(true)),
    edit('参考图 · 画师串','例图 画师 artist reference','preciseReferenceQuickBtn','',null,()=>openPreciseReferenceTab('artist')),
    edit('参考图 · 我的收藏','参考收藏 预设 favorites','preciseReferenceQuickBtn','',null,()=>openPreciseReferenceTab('favorites')),
    edit('参考图 · 图库收藏','星标 图库参考 gallery','preciseReferenceQuickBtn','',null,()=>openPreciseReferenceTab('gallery')),
    edit('整段粘贴提示词','导入 paste prompt','promptPasteBtn'),
    edit('复制提示词给 AI','复制给AI copy clipboard','copyAll'),
    edit('展开大窗提示词编辑','查找 搜词 editor find','promptEditorBtn','Ctrl+F'),
    edit('切换提示词分块 / 文本模式','标签 卡片 tags blocks',()=>$(promptTagMode==='tags'?'promptQuickTextMode':'promptQuickBlocksMode')),
    edit('切换提示词并排 / 宽框放大','上下 排版 layout','promptLayoutSideBtn','',null,()=>togglePromptLayout()),
    edit('原位放大 / 还原当前提示词框','单框 聚焦 promptzoom','promptLayoutSideBtn','Alt+Z',null,()=>togglePromptZoom()),
    edit('重置提示词框大小与比例','复位 高度 宽度 reset','promptSizeCompactBtn','',null,()=>resetPromptLayout()),
    edit('提示词检查','去重 冲突 inspect check','promptInspectorBtn'),
    edit('切换 Tag 联想开关','标签 补全 autocomplete','promptAutocompleteToggle'),
    edit('展开或收起角色 5×5 站位','坐标 位置 网格 coords grid', 'characterCoordsToggle','',needDraft,toggleSection),
    edit('展开或收起生成参数','模型 步数 尺寸 settings parameters',()=>document.querySelector('.parameter-drawer>summary'),'',null,toggleSection),
    edit('生成图片','生图 generate','generateBtn','Ctrl+Enter',generationReason),

    image('打开改图栏','图像编辑 edit','imageEditQuickBtn','Alt+E',null,()=>setImageEditOpen(true)),
    image('当前图 · 图生图','底图 img2img','img2imgBtn','',needImage),
    image('当前图 · 局部重绘','蒙版 修补 inpaint infill','inpaintBtn','',needImage),
    image('当前图 · 导演工具','director','directorBtn','',needImage),
    image('当前图 · 一键放大（2×）','超分 upscale 2倍 2x','upscaleBtn','',needImage),

    ...[['strict','专注执行模式（不自由发挥）','严格 strict'],
        ['prompt','提示词模式','写词 prompt'],
        ['pure_chat','纯净对话模式','聊天 pure chat']].map(([mode,label,aliases])=>
      ai('切换至'+label,aliases,()=>document.querySelector('#aiChatMode [data-chat-mode="'+mode+'"]'),'',null,button=>{
        revealAssistant();button.click();
      })),
    ai('让 AI 写改图/重绘提示词','局部重绘 图生图 infill img2img','imageEditAskAI','',
      ()=>aiActiveEdit()?generationReason():'请先开启图生图或局部重绘'),
    ai('让 AI 配合参考图改词','精确参考 reference','preciseReferenceAskAI','',
      ()=>activeFlowReferences().length?generationReason():'请先启用参考图'),
    ai('连续出图','连续生成 continuous sequence','continuousOpen','',sequenceReason,openSequence),
    ai('小说生图','小说出图 novel','novelGenOpen','',sequenceReason,openSequence),
    ai('反推研究','看图 反推提示词 reverse research','reverseResearchOpen'),
    ai('快速切换 AI 模型（Alt+M）','模型 常用 置顶 switch model','aiQuickSwitcherBtn','Alt+M'),
    ai('AI 连接与模型管理','接口 API model','aiSettings'),
    ai('系统提示词','固定指令 system instructions','chatFixedPrompt','',needPrompt),
    ai('总过滤设置','发送过滤 filter','topSendFilterSettingsBtn','',()=>$('topSendFilterSettingsBtn').hidden?'请先开启总过滤':''),
    ai('切换分镜工作流','故事 storyboard workflow','workflowToggle'),

    gallery('放大预览当前图','大图 zoom preview','zoomImageBtn','',needImage),
    gallery('载入当前图到编辑器','加载 原词 reuse load','reuseBtn','',()=>!selected?'请先选图':generationReason()),
    gallery('再来一张','重新生成 regen retry','quickRegenBtn','',generationReason),
    gallery('大画廊','浏览 theater gallery','galleryTheaterBtn'),
    gallery('打开漫画与分镜预览工坊','漫画 拼图 拼页 分镜 manga comic storyboard','batchMangaBtn'),
    gallery('撤回上次文件夹排序','撤销 拖动排序 folder undo','folderOrderUndoBtn','',
      ()=>folderOrderReason()||(galleryFolderOrderHistory.length?'':'本次没有可撤回的排序')),
    gallery('恢复文件夹初始排序','重置 默认排序 folder reset','folderOrderResetBtn','',
      ()=>folderOrderReason()||(galleryFolderOrder.length?'':'已是初始排序')),
    gallery('导入图片','导入图像 import','importBtn'),
    gallery('角色智能分组','整理 分类 sort organize','characterSortOrganizerBtn')
  ];
}

function quickCommandKey(text){
  return text.normalize('NFKC').toLowerCase().replace(/×/g,'x').replace(/[\s+·_-]/g,'');
}
function quickCommandScore(command,query){
  if(!query)return 1;
  const fields=[command.name,command.key,command.group,DeskI18n.translate(command.name),
    DeskI18n.translate(command.group),...command.aliases.split(' ')].map(quickCommandKey);
  if(fields.includes(query))return 3;
  if(fields.some(field=>field.includes(query)))return 2;
  // Ordered subsequence: e.g. “局绘” finds “局部重绘”.
  return fields.some(field=>{
    let index=0;
    for(const char of field)if(char===query[index])index++;
    return index===query.length;
  })?1:0;
}

let quickCommandOrigin;
function openQuickCommands(){
  if(document.querySelector('dialog[open]'))return;
  const field=document.activeElement;
  const selection=field?.selectionStart!=null?[field.selectionStart,field.selectionEnd,field.selectionDirection]:null;
  quickCommandOrigin={field,selection};
  $('quickCommandInput').value='';
  $('quickCommandDialog').showModal();
  $('quickCommandInput').dispatchEvent(new Event('input'));
}

function bindQuickCommands(){
  const dialog=$('quickCommandDialog'),input=$('quickCommandInput'),list=$('quickCommandList');
  const commands=quickCommandItems();
  let matches=[],index=-1,composing=false;
  function dismiss(){
    dialog.close();
    // showModal closes auto-popovers. Reopen the originating menu before
    // restoring focus, e.g. to the tag search field inside “更多”.
    const {field,selection}=quickCommandOrigin||{};
    const menu=field?.closest?.('.action-menu');
    if(menu?.isConnected&&!menu.matches(':popover-open'))menu.showPopover();
    if(field?.isConnected){
      field.focus?.({preventScroll:true});
      if(selection)try{field.setSelectionRange(...selection);}catch{}
    }
    quickCommandOrigin=null;
  }
  function select(next){
    if(index>=0)list.children[index].setAttribute('aria-selected','false');
    index=next;
    const row=list.children[index];
    row.setAttribute('aria-selected','true');
    input.setAttribute('aria-activedescendant',row.id);
    row.scrollIntoView({block:'nearest'});
  }
  function render(){
    const query=quickCommandKey(input.value);
    matches=commands.map(command=>({command,score:quickCommandScore(command,query)}))
      .filter(item=>item.score).sort((a,b)=>b.score-a.score).map(item=>item.command);
    index=-1;
    input.removeAttribute('aria-activedescendant');
    list.replaceChildren();
    if(!matches.length){
      list.innerHTML='<div class="quick-command-empty" role="status">没找到命令，换个关键词试试</div>';
      return;
    }
    matches.forEach((command,i)=>{
      const reason=command.reason(),row=document.createElement('div');
      row.id='quickCommandOption'+i;
      row.className='quick-command-item';
      row.setAttribute('role','option');
      row.setAttribute('aria-selected','false');
      row.setAttribute('aria-disabled',String(!!reason));
      row.innerHTML='<span class="quick-command-group">'+command.group+'</span>'+
        '<span class="quick-command-name">'+command.name+'</span>'+
        (reason?'<small class="quick-command-reason">'+reason+'</small>':'<kbd>'+command.key+'</kbd>');
      row.onclick=()=>execute(i);
      list.append(row);
    });
    select(0);
  }
  function execute(i){
    const command=matches[i];
    if(!command.enabled()){
      render();select(i);return;
    }
    dialog.close();
    quickCommandOrigin=null;
    closeAppGuide();
    command.execute();
  }
  input.oninput=render;
  dialog.oncancel=event=>{event.preventDefault();dismiss();};
  list.onmousedown=event=>{if(event.target.closest('[role=option]'))event.preventDefault();};
  $('quickCommandClose').onclick=dismiss;
  dialog.onclick=event=>{
    if(event.target!==dialog)return;
    const box=dialog.getBoundingClientRect();
    if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)dismiss();
  };
  document.addEventListener('compositionstart',()=>{composing=true;},true);
  document.addEventListener('compositionend',()=>{composing=false;},true);
  document.addEventListener('keydown',event=>{
    if(composing||event.isComposing||event.keyCode===229||event.defaultPrevented)return;
    const key=event.key;
    if(event.altKey&&!event.ctrlKey&&!event.shiftKey&&!event.metaKey&&key.toLowerCase()==='m'){
      if(document.querySelector('dialog[open]:not(#aiQuickSwitcherPopover)'))return;
      event.preventDefault();
      if(!event.repeat)$('aiQuickSwitcherBtn').click();
      return;
    }
    if(event.ctrlKey&&!event.altKey&&!event.shiftKey&&!event.metaKey&&key.toLowerCase()==='k'){
      if(document.querySelector('dialog[open]:not(#quickCommandDialog)'))return;
      event.preventDefault();
      if(!event.repeat)dialog.open?dismiss():openQuickCommands();
      return;
    }
    if(!dialog.open||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
    if(key==='Escape'){
      event.preventDefault();event.stopImmediatePropagation();dismiss();
    }else if(event.target===input&&['ArrowDown','ArrowUp','Enter'].includes(key)){
      event.preventDefault();event.stopImmediatePropagation();
      if(!matches.length)return;
      if(key!=='Enter')select((index+(key==='ArrowDown'?1:-1)+matches.length)%matches.length);
      else if(!event.repeat)execute(index);
    }
  },true);
}

function syncPreviewTitleBadge(){
  const badge=$('previewTitleBadge');
  badge.hidden=!selected;
  badge.disabled=!!selected?.missing;
  badge.firstElementChild.textContent=selected?.title||'';
  badge.title=badge.textContent+' · 点此改名（F2）';
}

function syncImageTitleState(){
  syncPreviewTitleBadge();
  const input=$('imageTitle'),button=$('renameImageBtn');
  const dirty=!!selected&&!selected.missing&&input.value.trim()!==selected.title;
  input.closest('.image-filebar').classList.toggle('is-dirty',dirty);
  button.classList.toggle('is-dirty',dirty);
  button.textContent=dirty?'保存':'改名';
}

function setViewerNamingDrawer(open){
  if(open){
    if(!$('galleryToolsDrawer').hidden)setGalleryToolsDrawer(false);
    if($('galleryBrowseDialog').open)closeGalleryBrowse();
    for(const menu of document.querySelectorAll('.action-menu:popover-open'))menu.hidePopover();
  }
  $('viewerNamingDrawer').hidden=!open;
  $('viewerNamingToggle').setAttribute('aria-expanded',String(open));
  // The naming module loads after the main editor.
  const tools=$('imageAITools');
  if(tools)tools.open=open;
}
function focusImageTitle(){
  $('imageTitle').focus({preventScroll:true});
  $('imageTitle').select();
}
function bindInlineImageTitle(){
  const input=$('imageTitle'),button=$('renameImageBtn');
  const drawer=$('viewerNamingDrawer'),toggle=$('viewerNamingToggle'),badge=$('previewTitleBadge');
  let composing=false;
  toggle.onclick=()=>setViewerNamingDrawer(drawer.hidden);
  badge.onclick=focusImageTitle;
  // Existing callers focus the field directly, including AI name suggestions.
  const focus=input.focus.bind(input);
  input.focus=options=>{
    if(drawer.hidden&&!input.disabled)setViewerNamingDrawer(true);
    focus(options);
  };
  const dismiss=event=>{
    if(drawer.hidden||drawer.contains(event.target)||toggle.contains(event.target)||badge.contains(event.target)||
       document.querySelector('dialog[open]'))return;
    if(!composing)setViewerNamingDrawer(false);
  };
  document.addEventListener('pointerdown',dismiss,true);
  document.addEventListener('click',dismiss,true);
  document.addEventListener('keydown',event=>{
    if(drawer.hidden||event.key!=='Escape'||composing||event.isComposing||event.keyCode===229||
       button.classList.contains('is-dirty')||document.querySelector('dialog[open],:popover-open'))return;
    event.preventDefault();event.stopPropagation();
    setViewerNamingDrawer(false);toggle.focus({preventScroll:true});
  },true);
  input.addEventListener('input',syncImageTitleState);
  input.addEventListener('compositionstart',()=>{composing=true;});
  input.addEventListener('compositionend',()=>{composing=false;syncImageTitleState();});
  input.addEventListener('keydown',event=>{
    if(composing||event.isComposing||event.keyCode===229)return;
    if(event.key==='Escape'){
      event.preventDefault();
      input.value=selected?.title||'';
      syncImageTitleState();
      input.blur();
    }else if(event.key==='Enter'){
      event.preventDefault();
      if(!event.repeat)renameImage();
    }
  });
  input.addEventListener('blur',event=>{
    if(composing||renamingImage||switchingImage||event.relatedTarget===button)return;
    if(button.classList.contains('is-dirty'))renameImage(true);
  });
  button.onclick=()=>renameImage();
}

// Several controls replace their entire text when a mode changes. A mask keeps
// that contract (and the accessible name) independent from the artwork.
function bindStudioIcons(){
  const more='M5 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2m7 0a1 1 0 1 0 0 2 1 1 0 1 0 0-2m7 0a1 1 0 1 0 0 2 1 1 0 1 0 0-2';
  const pencil='m4 16 12-12a2.83 2.83 0 0 1 4 4L8 20l-5 1 1-5ZM14 6l4 4';
  const landscape='M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM3 17l5-5 4 4 4-5 5 6M8 8h.1';
  const spark='M10 3c1 6 2 8 8 9-6 1-7 3-8 9-1-6-2-8-8-9 6-1 7-3 8-9Zm9-1v6m-3-3h6';
  const icons={
    artistQuickBtn:'M12 3a9 9 0 1 0 0 18c4 0-1-6 4-6h2c5 0 3-12-6-12ZM7 9v1m5-4v1m5 2v1M6 14v1',
    preciseReferenceQuickBtn:landscape,imageEditQuickBtn:pencil,newDraftBtn:'M12 4v16M4 12h16',editorMoreBtn:more,
    reuseBtn:'M20 13v6q0 2-2 2H5q-2 0-2-2V6q0-2 2-2h6M10 14 21 3m-8 0h8v8',
    quickRegenBtn:'M3 11a9 9 0 1 1 2 7M3 4v7h7',previewEditBtn:pencil,
    galleryCollapseBtn:'M3 4h18v16H3zM3 14h18M9 14v6m6-6v6',previewMoreBtn:more,
    generateBtn:spark,toggleAI:'M3 4h18v14H9l-5 3v-3H3zM7 9h10m-10 4h6',
    workflowToggle:'M3 5h7v6H3zM14 13h7v6h-7zM10 8h7v5M7 11v5h7',
    generate:spark,img2img:landscape,infill:'M9 3H5a2 2 0 0 0-2 2v4m12-6h4a2 2 0 0 1 2 2v4M3 15v4q0 2 2 2h4m6 0h4q2 0 2-2v-4M9 9h6v6H9z',
    director:'M3 8h18v13H3zM3 8l-1-4 18-3 1 4zM8 3l2 4m4-5 2 4M3 12h18'
  };
  for(const [key,path] of Object.entries(icons)){
    const button=$(key)||document.querySelector('[data-edit-mode="'+key+'"]');
    const svg='<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" viewBox="0 0 24 24" stroke="black" fill="none" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>';
    button.style.setProperty('--studio-icon','url("data:image/svg+xml,'+encodeURIComponent(svg)+'")');
    button.classList.add('studio-icon');
  }
}

function bindUISeamless(){
  bindStudioIcons();
  bindQuickCommands();
  $('emptyCommands').onclick=openQuickCommands;
  const total=$('costTotal');
  new MutationObserver(()=>$('costPanel').classList.toggle('free',/^预计 0 点/.test(DeskI18n.original(total))))
    .observe(total,{childList:true});
  // Capture the actual dock height (including attachments and a resized textarea)
  // before the layout hides its input controls. Do not remeasure on tab switch.
  $('chatPanel').addEventListener('click',event=>{
    if(!event.target.closest('#continuousOpen,#novelGenOpen'))return;
    const dock=event.target.closest('.v2-ai-composer');
    if(!dock.querySelector('.continuous-panel:not([hidden])')){
      const box=dock.getBoundingClientRect(),bottom=$('chatPanel').getBoundingClientRect().bottom;
      dock.style.setProperty('--sequence-dock-height',Math.min(box.height,bottom-box.top)+'px');
    }
  },true);
  bindInlineImageTitle();
  $('chatConversationToggle').addEventListener('dblclick',()=>{
    if(chatConversations.active)$('chatRename').click();
  });

  // Both modules append to the quickbar, sometimes in separate initialization steps.
  const bar=document.querySelector('.editor-quickbar'),menu=$('editorMoreMenu');
  const injected=new MutationObserver(placeTools);
  function placeTools(){
    arrangeConciseTools();
    if($('promptTagModeBar')&&$('promptInspectorAIAuditBtn'))injected.disconnect();
  }
  injected.observe(bar,{childList:true});
  placeTools();
  const updateToolHint=()=>{
    const active=promptTagMode!=='text'||!!$('promptTagSearch')?.value.trim();
    $('editorMoreBtn').classList.toggle('has-active-tool',active);
  };
  menu.addEventListener('input',updateToolHint);
  new MutationObserver(updateToolHint).observe(menu,{subtree:true,attributeFilter:['aria-pressed']});
  // Changing the active prompt field also clears the tag search programmatically.
  bar.closest('.editor').addEventListener('focusin',event=>{
    if(event.target.closest('.prompt'))updateToolHint();
  });

  const status=$('saveStatus');
  let fade;
  new MutationObserver(()=>{
    status.classList.add('is-updated');
    clearTimeout(fade);
    fade=setTimeout(()=>status.classList.remove('is-updated'),1400);
  }).observe(status,{childList:true});
}

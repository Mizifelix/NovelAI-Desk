'use strict';
let galleryCharacter=null,galleryCharacters=[],galleryBrowseKind='character',galleryRecentFilters=[],galleryContextFolderSynced=null;
let galleryBrowseManaging=false,galleryBrowseTrigger=null;
function galleryFilterLabel(kind,name){return name===null?'全部':kind==='folder'&&name===''?'未分类':name;}
function renderGalleryNavigation(){
  for(const [kind,id,value] of [['character','galleryCharacterBrowse',galleryCharacter],['folder','galleryFolderBrowse',galleryFolder]]){
    const button=$(id),type=kind==='character'?'角色':'文件夹',name=galleryFilterLabel(kind,value);
    button.lastElementChild.textContent=value===null?type:name;
    button.title=type+'：'+name+(kind==='folder'?' · 点击浏览，右键打开所在文件夹，拖入图片选择移动目标':' · 按已保存角色名和归档记录筛选');
    button.setAttribute('aria-label',type+'：'+name);
    button.setAttribute('aria-pressed',String(value!==null));
  }
  const hasFolder=typeof galleryFolder==='string'&&galleryFolder!=='';
  const contextBar=$('galleryFolderContextBar');
  if(contextBar){
    contextBar.hidden=!hasFolder;
    if(hasFolder){
      $('galleryFolderContextName').textContent='当前夹：'+galleryFolder;
      if(galleryContextFolderSynced!==galleryFolder){
        galleryContextFolderSynced=galleryFolder;
        $('folderRoleInlineInput').value=galleryFolder.split('/')[0];
      }
    }else galleryContextFolderSynced=null;
  }
  $('favoriteFilter').setAttribute('aria-pressed',String(favoriteOnly));
  $('galleryFilterReset').disabled=galleryCharacter===null&&galleryFolder===null&&!favoriteOnly&&!galleryLineage&&!$('imageSearch').value.trim();
  galleryRecentFilters=galleryRecentFilters.filter(item=>(item.kind==='character'?galleryCharacters:folders).some(entry=>entry.name===item.name));
  renderFolderCapsules();
  renderCharacterStrip();
  if($('galleryBrowseDialog').open)renderGalleryBrowseList();
}
function renderGalleryBrowseList(){
  const kind=galleryBrowseKind,query=$('galleryBrowseSearch').value.trim().toLocaleLowerCase(),current=kind==='character'?galleryCharacter:galleryFolder;
  $('galleryBrowseCharacters').setAttribute('aria-pressed',String(kind==='character'));
  $('galleryBrowseFolders').setAttribute('aria-pressed',String(kind==='folder'));
  $('galleryBrowseSearch').placeholder=kind==='character'?'搜索角色名':'搜索文件夹';
  const source=kind==='character'?galleryCharacters:sortedGalleryFolders();
  const managing=kind==='folder'&&galleryBrowseManaging;
  $('galleryBrowseManage').hidden=kind!=='folder';
  $('galleryBrowseManage').textContent=managing?'完成':'管理';
  $('galleryBrowseManage').setAttribute('aria-pressed',String(managing));
  $('galleryFolderTools').hidden=!managing;
  $('folderOrderUndoBtn').hidden=kind!=='folder'||!galleryFolderOrderHistory.length;
  $('folderOrderResetBtn').hidden=kind!=='folder'||!galleryFolderOrder.length;
  const sort=$('galleryFolderSort');
  sort.querySelector('[value=custom]').hidden=!galleryFolderOrder.length;
  sort.value=galleryFolderOrder.length?'custom':galleryFolderPreferences.sort;
  $('cleanupImageSidecars').disabled=folderOperationBusy;
  $('cleanupFoldersBtn').disabled=folderOperationBusy||!folders.some(item=>item.empty);
  $('cleanupFoldersBtn').hidden=!folders.some(item=>item.empty);
  $('galleryBrowseList').classList.toggle('folder-management-list',managing);
  const options=[{name:null,count:null},...source].filter(item=>!query||item.name!==null&&galleryFilterLabel(kind,item.name).toLocaleLowerCase().includes(query));
  const list=$('galleryBrowseList');list.replaceChildren();
  for(const item of options){
    const button=document.createElement('button');button.type='button';button.className='gallery-browse-option';button.dataset.value=JSON.stringify(item.name);
    button.setAttribute('aria-pressed',String(item.name===current));
    const name=document.createElement('span');
    name.textContent=name.title=item.name||DeskI18n.translate(galleryFilterLabel(kind,item.name));
    const count=document.createElement('small');count.textContent=item.count===null?'':item.count+' 张'+(item.empty?' · 空':item.name&&item.count===0?' · 含其他文件':'');count.title='整库图片数';
    if(kind==='folder'&&galleryFolderPreferences.pinned.includes(item.name))name.textContent='★ '+name.textContent;
    button.append(name,count);button.onclick=event=>chooseGalleryFilter(kind,item.name,event.detail===0).catch(error=>toast(error.message,true));
    let entry=button;
    if(managing&&item.name!==null){
      const row=document.createElement('div');row.className='folder-management-row';row.dataset.folderLocation=item.name;
      row.append(button,folderRowActions(item));entry=row;
    }else if(kind==='folder')button.dataset.folderLocation=item.name??'';
    if(kind==='folder'&&item.name!==null){
      bindFolderDropTarget(entry,()=>item.name);
      if(item.name&&!query&&!folderInlineEdit)makeFolderDraggable(entry,item.name);
    }
    list.append(entry);
  }
  if(!options.length){const empty=document.createElement('p');empty.className='empty-small';empty.textContent=kind==='character'?'没有匹配的已保存角色名，可切换文件夹查找':'没有匹配的文件夹';list.append(empty);}
}
function openGalleryBrowse(kind,toggle=false){
  if(toggle&&$('galleryBrowseDialog').open&&galleryBrowseKind===kind){closeGalleryBrowse();return;}
  if(toggle||!$('galleryBrowseDialog').open)galleryBrowseTrigger=$(kind==='folder'?'galleryFolderBrowse':'galleryCharacterBrowse');
  galleryBrowseManaging=false;
  galleryBrowseKind=kind;$('galleryBrowseSearch').value='';renderGalleryBrowseList();
  $('galleryBrowseDialog').hidden=false;positionGalleryBrowse();
  for(const [value,id] of [['character','galleryCharacterBrowse'],['folder','galleryFolderBrowse']])$(id).setAttribute('aria-expanded',String(value===kind));
  $('galleryBrowseSearch').focus();
}
async function chooseGalleryFilter(kind,name,restoreFocus=false){
  if(name!==null)galleryRecentFilters=[{kind,name},...galleryRecentFilters.filter(item=>item.kind!==kind||item.name!==name)].slice(0,6);
  closeGalleryBrowse(restoreFocus);
  if(kind==='folder'){const pending=browseFolder(name);renderGalleryNavigation();await pending;return;}
  ++galleryBrowseSerial;galleryCharacter=name;clearGalleryDrag();renderGalleryNavigation();await refreshImages('view');
}
async function resetGalleryFilters(){
  ++galleryBrowseSerial;clearTimeout(searchTimer);
  galleryCharacter=null;galleryFolder=null;galleryLineage=null;favoriteOnly=false;
  $('imageSearch').value='';$('favoriteFilter').textContent='☆';clearGalleryDrag();renderGalleryNavigation();
  const serial=galleryBrowseSerial,write=()=>api.set_gallery_folder(null);
  galleryFolderSave=galleryFolderSave.then(write,write);await galleryFolderSave;
  if(serial===galleryBrowseSerial)await refreshImages('view');
}
function positionGalleryBrowse(){
  const panel=$('galleryBrowseDialog'),anchor=$('galleryQuickFilters').getBoundingClientRect();
  const available=Math.max(0,Math.floor(innerHeight-anchor.bottom-8));
  panel.style.left=Math.max(4,anchor.left)+'px';
  panel.style.top=anchor.bottom+'px';panel.style.width=Math.min($('galleryFastActions').clientWidth,innerWidth-Math.max(4,anchor.left)-4)+'px';
  panel.style.maxHeight=available+'px';
  panel.classList.toggle('gallery-browse-short',available<240);
}
function closeGalleryBrowse(restoreFocus=false){
  const panel=$('galleryBrowseDialog');panel.hidden=true;
  for(const id of ['galleryCharacterBrowse','galleryFolderBrowse'])$(id).setAttribute('aria-expanded','false');
  panel.dispatchEvent(new Event('close'));
  if(restoreFocus)galleryBrowseTrigger?.focus({preventScroll:true});
  galleryBrowseTrigger=null;
}
async function saveGalleryArtists(ids){
  closeGalleryFolderMenu();
  let created=0,updated=0;
  const errors=[];
  for(const id of ids){
    try{
      const item=await api.artist_style_save_from_gallery(id);
      if(item.existed)updated++;else created++;
    }catch(error){errors.push(error.message);}
  }
  const result=ids.length===1
    ?errors.length?'存入画师串失败：'+errors[0]:updated?'已更新画师串（完整信息）':'已存入画师串 · 我的收藏（完整信息）'
    :'画师串：新增 '+created+' 条，更新 '+updated+' 条'+(errors.length?'，失败 '+errors.length+' 条：'+errors[0]:'');
  toast(result,errors.length>0);
  if(created+updated)await refreshArtistAfterGallerySave();
}
function bindGalleryArtistMenu(){
  const button=$('saveGalleryToArtist');
  // Resolve the displayed frame before the folder menu measures its popover.
  document.addEventListener('contextmenu',event=>{
    const target=event.target;
    const image=galleryFolderLocation(target)===undefined?galleryMenuImage(target):null;
    button.hidden=!image?.id||!!image.missing;
    if(button.hidden)return;
    const chosen=target.closest('#galleryTheaterDialog,#theaterPreview')?theater.chosen:batchSelection;
    const ids=chosen.has(image.id)?[...chosen]:[image.id];
    button.onclick=()=>saveGalleryArtists(ids);
  },true);
}
function bindGalleryNavigation(){
  bindGalleryArtistMenu();
  bindGalleryFolderMenu();
  bindFolderOrderDrag($('galleryBrowseList'),'browse');
  const panel=$('galleryBrowseDialog');
  // Preserve the old internal open/close interface without modal/top-layer behavior.
  Object.defineProperty(panel,'open',{get:()=>!panel.hidden,configurable:true});panel.close=closeGalleryBrowse;
  // Folder names are user data; refresh only this picker for its built-in labels and rename hints.
  document.addEventListener('desk-language-change',()=>{if(panel.open)renderGalleryBrowseList();});
  for(const id of ['galleryCharacterBrowse','galleryFolderBrowse']){
    $(id).setAttribute('aria-controls',panel.id);$(id).setAttribute('aria-expanded','false');
  }
  document.addEventListener('pointerdown',event=>{
    if(panel.open&&!panel.contains(event.target)&&!$('galleryQuickFilters').contains(event.target))closeGalleryBrowse();
  });
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&!event.isComposing&&panel.open&&!folderInlineEdit&&!document.querySelector('dialog[open]')){
      event.preventDefault();closeGalleryBrowse(true);
    }
  });
  let positionFrame=0;
  const reposition=()=>{
    if(panel.open&&!positionFrame)positionFrame=requestAnimationFrame(()=>{
      positionFrame=0;if(panel.open)positionGalleryBrowse();
    });
  };
  window.addEventListener('resize',reposition);
  document.addEventListener('scroll',event=>{if(!panel.contains(event.target))reposition();},true);
  $('galleryCharacterBrowse').onclick=()=>openGalleryBrowse('character',true);
  $('galleryFolderBrowse').onclick=()=>openGalleryBrowse('folder',true);
  if($('renameFolderRoleBtn'))$('renameFolderRoleBtn').onclick=()=>applyFolderRoleRename(galleryFolder,$('folderRoleInlineInput').value);
  if($('folderRoleInlineInput'))$('folderRoleInlineInput').onkeydown=event=>{
    if(event.key==='Enter'&&!event.isComposing){event.preventDefault();void applyFolderRoleRename(galleryFolder,$('folderRoleInlineInput').value);}
  };
  $('galleryBrowseCharacters').onclick=()=>openGalleryBrowse('character');
  $('galleryBrowseFolders').onclick=()=>openGalleryBrowse('folder');
  $('galleryBrowseClose').onclick=event=>closeGalleryBrowse(event.detail===0);
  $('galleryBrowseManage').onclick=()=>{galleryBrowseManaging=!galleryBrowseManaging;renderGalleryBrowseList();};
  panel.addEventListener('close',()=>{
    if(!panel.open){galleryBrowseManaging=false;cancelAnimationFrame(positionFrame);positionFrame=0;}
  });
  $('galleryBrowseSearch').oninput=renderGalleryBrowseList;
  $('galleryBrowseSearch').onkeydown=event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();$('galleryBrowseList').querySelector('button')?.click();}};
  $('galleryFilterReset').onclick=()=>resetGalleryFilters().catch(error=>toast(error.message,true));
  if(typeof bindGalleryQuickActions==='function')bindGalleryQuickActions();
  renderGalleryNavigation();
}
let galleryPromotionTimer;
function showGalleryPromotion(){
  const hint=$('galleryPromotion');
  hint.hidden=false;
  clearTimeout(galleryPromotionTimer);
  galleryPromotionTimer=setTimeout(()=>{hint.hidden=true;},5000);
}
function setGalleryToolsDrawer(open){
  const drawer=$('galleryToolsDrawer'),tools=$('imageAITools');
  if(open&&tools)tools.open=false;
  $('galleryToolsToggle').setAttribute('aria-expanded',String(open));
  drawer.hidden=!open;
  drawer.querySelector('.gallery-library-tools').open=open;
}
async function bindGalleryLayout(){
  if($('galleryDivider'))return;
  bindGalleryOrganizer();
  bindGalleryNavigation();
  const viewer=document.querySelector('.viewer'),gallery=$('gallery'),section=$('gallerySection');
  gallery.before($('seamlessDeleteBar'));
  const toggle=$('galleryToolsToggle'),drawer=$('galleryToolsDrawer');
  toggle.onclick=()=>setGalleryToolsDrawer(drawer.hidden);
  const dismissDrawer=event=>{
    if(!drawer.hidden&&!drawer.contains(event.target)&&!toggle.contains(event.target)&&!document.querySelector('dialog[open]'))
      setGalleryToolsDrawer(false);
  };
  document.addEventListener('pointerdown',dismissDrawer,true);
  document.addEventListener('click',dismissDrawer,true);
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&!event.isComposing&&!drawer.hidden&&!$('galleryBrowseDialog').open&&!document.querySelector('dialog[open],:popover-open')){
      event.preventDefault();event.stopPropagation();
      setGalleryToolsDrawer(false);toggle.focus({preventScroll:true});
    }
  },true);
  const roleToggle=$('batchRoleToggle');
  roleToggle.onclick=()=>{
    const expand=roleToggle.getAttribute('aria-expanded')==='false';
    roleToggle.setAttribute('aria-expanded',String(expand));
    if(expand)$('batchUnifiedRoleInput').focus();
  };
  const divider=document.createElement('div');divider.id='galleryDivider';divider.className='gallery-divider';divider.tabIndex=0;
  divider.setAttribute('role','separator');
  section.before(divider);
  const hint=document.createElement('button');
  hint.id='galleryPromotion';hint.type='button';hint.hidden=true;
  hint.textContent='↑ 新任务已置顶';hint.title='回到图库顶部';
  hint.onclick=()=>{gallery.scrollTop=0;hint.hidden=true;};
  section.append(hint);
  const label=document.createElement('label');label.className='gallery-size-control';label.title='调整缩略图大小 · Ctrl + 滚轮';
  const size=document.createElement('input');size.id='galleryThumbSize';size.type='range';size.min='64';size.max='280';size.step='4';size.setAttribute('aria-label','图库缩略图大小');
  const sizeReadout=document.createElement('em');sizeReadout.id='galleryThumbSizeLabel';
  label.append(size,sizeReadout);
  $('galleryFastActions').append(label);
  gallery.title='拖动图片排序；点击载入；Ctrl+点击多选，Shift+点击连选';
  const settings=await api.gallery_view(),content=$('viewerContent');
  let saving=Promise.resolve(),drag=null,dragFrame=0,wheelSaveTimer;
  const clampThumb=px=>Math.max(64,Math.min(280,Math.round(px/4)*4));
  const dock=$('galleryDockBtn');
  settings.collapsed=!!settings.collapsed;
  // Existing layouts had automatic splitting. Only an explicit choice docks right.
  if(settings.dock===undefined){
    settings.dock='bottom';
    if(settings.height===0.36)settings.height=0.30;
  }
  // Layouts saved before the side-by-side divider have no width. Once saved,
  // even a deliberately small slider setting must survive a restart.
  if(settings.width===undefined){
    settings.width=0.46;
    if(settings.height===0.4&&settings.thumb_size===88)settings.height=0.30;
    settings.thumb_size=Math.max(144,settings.thumb_size);
  }
  const save=()=>{
    clearTimeout(wheelSaveTimer);
    const snapshot={height:+settings.height.toFixed(4),width:+settings.width.toFixed(4),
      thumb_size:settings.thumb_size,collapsed:settings.collapsed,dock:settings.dock};
    const write=()=>{if(saving===pending)return api.save_gallery_view(snapshot);};
    const pending=saving.then(write,write);
    saving=pending;
    pending.catch(error=>toast('图库布局保存失败：'+error.message,true));
    return pending;
  };
  const split=()=>getComputedStyle(content).display==='grid';
  const limits=wide=>{
    if(wide){
      const total=content.clientWidth;
      return {total,min:Math.max(304,total*0.2),max:Math.min(total-332,total*0.8)};
    }
    // Reserve one full row plus the filter strip at the smallest desktop size.
    const h=viewer.clientHeight,total=Math.max(h,conciseModeEnabled?700:900);
    return {total,min:Math.max(130,total*0.16),max:Math.min(h-180,h*0.74)};
  };
  const extent=(pixels,{min,max})=>Math.round(Math.max(min,Math.min(max,pixels)));
  const render=()=>{
    viewer.classList.toggle('gallery-right',settings.dock==='right');
    viewer.classList.toggle('gallery-collapsed',settings.collapsed);section.hidden=settings.collapsed;
    $('galleryCollapseBtn').textContent=settings.collapsed?'展开图库':'收起图库';
    $('galleryCollapseBtn').setAttribute('aria-pressed',String(settings.collapsed));
    const wide=split(),vertical=limits(false),horizontal=limits(true),bounds=wide?horizontal:vertical;
    dock.textContent=wide?'放下方':'放右侧';
    dock.title=wide?'将图库放在主图下方':'将图库放在主图右侧';
    divider.textContent=settings.collapsed?'▴ 点击或双击展开图库':'';
    divider.setAttribute('aria-orientation',wide?'vertical':'horizontal');
    divider.setAttribute('aria-label',settings.collapsed?'展开图库':wide?'调整预览与图库宽度':'调整预览与图库高度');
    divider.title=settings.collapsed?'点击、双击或向上拖动展开图库':(wide?'向左拖':'向上拖')+'放大图库和图片 · 方向键微调 · 双击恢复';
    const thumbPx=clampThumb(settings.thumb_size);
    const height=extent(settings.height*vertical.total,vertical),width=extent(settings.width*horizontal.total,horizontal);
    for(const [key,value] of [['--gallery-pane-height',height+'px'],['--gallery-pane-width',width+'px'],['--gallery-thumb-size',thumbPx+'px']]){
      if(viewer.style.getPropertyValue(key)!==value)viewer.style.setProperty(key,value);
    }
    size.value=String(thumbPx);size.title='拖动放大或缩小图片（'+thumbPx+' px）';sizeReadout.textContent=thumbPx+'px';
    divider.setAttribute('aria-valuemin',Math.round(bounds.min));divider.setAttribute('aria-valuemax',Math.round(bounds.max));
    divider.setAttribute('aria-valuenow',wide?width:height);
  };
  dock.onclick=()=>{
    settings.dock=split()?'bottom':'right';
    render();
    if(activeGalleryButton)activeGalleryButton.scrollIntoView({block:'nearest'});
    return save();
  };
  const setCollapsed=collapsed=>{settings.collapsed=collapsed;render();return save();};
  $('galleryCollapseBtn').onclick=()=>setCollapsed(!settings.collapsed);
  divider.onclick=()=>{if(settings.collapsed)return setCollapsed(false);};
  // Anchor the card under Ctrl+wheel, or the visible selection, when columns reflow.
  const anchorFor=card=>{
    if(!card||!gallery.clientHeight)return null;
    const r=card.getBoundingClientRect(),g=gallery.getBoundingClientRect();
    if(r.bottom<=g.top||r.top>=g.bottom)return null;
    return {card,offset:r.top-g.top};
  };
  const zoom=(px,anchor)=>{
    settings.thumb_size=clampThumb(px);render();
    if(anchor&&anchor.card.isConnected){
      const offset=anchor.card.getBoundingClientRect().top-gallery.getBoundingClientRect().top;
      const maxTop=Math.max(0,gallery.clientHeight-anchor.card.offsetHeight);
      gallery.scrollTop+=offset-Math.min(maxTop,anchor.offset);
    }
  };
  const startResize=()=>{
    const wide=split(),bounds=limits(wide);
    const pixels=settings.collapsed?extent(settings.height*bounds.total,bounds):wide?section.offsetWidth:section.offsetHeight;
    return {wide,bounds,pixels,original:{...settings},anchor:anchorFor(activeGalleryButton)};
  };
  const resize=({wide,bounds,pixels,original,anchor},delta)=>{
    const next=extent(pixels+delta,bounds);
    settings[wide?'width':'height']=next/bounds.total;
    settings.collapsed=false;
    zoom(original.thumb_size+(next-pixels)*0.64,anchor);
  };
  divider.onpointerdown=event=>{
    if(event.button!==0||drag)return;
    drag=startResize();drag.id=event.pointerId;
    drag.origin=drag.wide?event.clientX:event.clientY;
    if(event.isTrusted)divider.setPointerCapture(event.pointerId);
    document.body.classList.add('gallery-resizing');event.preventDefault();
  };
  const paintDrag=()=>{
    dragFrame=0;
    if(settings.collapsed&&drag.delta<4)return;
    resize(drag,drag.delta);
  };
  divider.onpointermove=event=>{
    if(drag?.id!==event.pointerId)return;
    drag.delta=drag.origin-(drag.wide?event.clientX:event.clientY);
    if(!dragFrame)dragFrame=requestAnimationFrame(paintDrag);
  };
  divider.onpointerup=event=>{
    if(drag?.id!==event.pointerId)return;
    if(dragFrame){cancelAnimationFrame(dragFrame);paintDrag();}
    drag=null;
    if(divider.hasPointerCapture(event.pointerId))divider.releasePointerCapture(event.pointerId);
    document.body.classList.remove('gallery-resizing');
    return settings.collapsed?setCollapsed(false):save();
  };
  divider.onlostpointercapture=divider.onpointercancel=()=>{
    if(!drag)return;
    cancelAnimationFrame(dragFrame);dragFrame=0;
    Object.assign(settings,drag.original);
    drag=null;document.body.classList.remove('gallery-resizing');render();
  };
  const reset=()=>{
    if(settings.collapsed)return setCollapsed(false);
    settings.height=0.30;settings.width=0.46;
    zoom(144,anchorFor(activeGalleryButton));return save();
  };
  divider.onkeydown=event=>{
    if(settings.collapsed&&['Enter',' ','ArrowUp','Home'].includes(event.key)){event.preventDefault();return setCollapsed(false);}
    if(event.key==='Home'){event.preventDefault();return reset();}
    const keys=split()?['ArrowLeft','ArrowRight']:['ArrowUp','ArrowDown'];
    if(!keys.includes(event.key))return;
    event.preventDefault();resize(startResize(),event.key===keys[0]?16:-16);return save();
  };
  divider.ondblclick=reset;
  size.oninput=()=>zoom(Number(size.value),anchorFor(activeGalleryButton));size.onchange=save;
  gallery.addEventListener('wheel',event=>{
    if(!event.ctrlKey)return;
    event.preventDefault();
    if(!event.deltaY)return;
    zoom(settings.thumb_size+(event.deltaY<0?8:-8),anchorFor(event.target.closest('.thumbnail')||activeGalleryButton));
    clearTimeout(wheelSaveTimer);wheelSaveTimer=setTimeout(save,200);
  },{passive:false});
  // The outer workspace handles can resize the viewer in any pane order.
  let outerDrag=null,resizeFrame=0;
  const workspace=viewer.closest('.workspace');
  workspace.addEventListener('pointerdown',event=>{
    if(event.button===0&&!settings.collapsed&&event.target.matches('.workspace-divider'))
      outerDrag={width:viewer.clientWidth,thumb:settings.thumb_size,anchor:anchorFor(activeGalleryButton)};
  });
  const resizeViewer=()=>{
    resizeFrame=0;
    if(outerDrag)zoom(outerDrag.thumb+(viewer.clientWidth-outerDrag.width)*0.2,outerDrag.anchor);
    else render();
  };
  workspace.addEventListener('pointerup',()=>{
    if(!outerDrag)return;
    cancelAnimationFrame(resizeFrame);resizeViewer();
    if(settings.thumb_size!==outerDrag.thumb)save();
    outerDrag=null;
  });
  const cancelOuter=()=>{
    if(!outerDrag)return;
    zoom(outerDrag.thumb,outerDrag.anchor);outerDrag=null;
  };
  workspace.addEventListener('pointercancel',cancelOuter);
  workspace.addEventListener('lostpointercapture',cancelOuter);
  const observer=new ResizeObserver(()=>{
    if(!resizeFrame)resizeFrame=requestAnimationFrame(resizeViewer);
  });
  // The mode changes the height basis. Apply it before a bottom scroll can use the old limit.
  document.addEventListener('concisemodechange',render);
  observer.observe(viewer);observer.observe(divider);render();
}

'use strict';
let galleryCharacter=null,galleryCharacters=[],galleryBrowseKind='character',galleryRecentFilters=[],galleryContextFolderSynced=null;
let galleryBrowseManaging=false;
function galleryFilterLabel(kind,name){return name===null?'全部':kind==='folder'&&name===''?'未分类':name;}
function renderGalleryNavigation(){
  for(const [kind,id,value] of [['character','galleryCharacterBrowse',galleryCharacter],['folder','galleryFolderBrowse',galleryFolder]]){
    const label=(kind==='character'?'角色：':'文件夹：')+galleryFilterLabel(kind,value);
    $(id).textContent=label+' ▾';$(id).title=label+(kind==='folder'?' · 点击浏览，拖入图片选择移动目标':'');$(id).setAttribute('aria-pressed',String(value!==null));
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
  $('galleryFilterReset').disabled=galleryCharacter===null&&galleryFolder===null&&!favoriteOnly&&!galleryLineage&&!$('imageSearch').value.trim();
  galleryRecentFilters=galleryRecentFilters.filter(item=>(item.kind==='character'?galleryCharacters:folders).some(entry=>entry.name===item.name));
  renderFolderCapsules();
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
  $('galleryFolderSort').value=galleryFolderPreferences.sort;
  $('cleanupFoldersBtn').disabled=folderOperationBusy||!folders.some(item=>item.empty);
  $('cleanupFoldersBtn').hidden=!folders.some(item=>item.empty);
  $('galleryBrowseList').classList.toggle('folder-management-list',managing);
  const options=[{name:null,count:null},...source].filter(item=>!query||item.name!==null&&galleryFilterLabel(kind,item.name).toLocaleLowerCase().includes(query));
  const list=$('galleryBrowseList');list.replaceChildren();
  for(const item of options){
    const button=document.createElement('button');button.type='button';button.className='gallery-browse-option';button.dataset.value=JSON.stringify(item.name);
    button.setAttribute('aria-pressed',String(item.name===current));
    const name=document.createElement('span');name.textContent=galleryFilterLabel(kind,item.name);name.title=name.textContent;
    const count=document.createElement('small');count.textContent=item.count===null?'':item.count+' 张'+(item.empty?' · 空':item.name&&item.count===0?' · 含其他文件':'');count.title='整库图片数';
    if(kind==='folder'&&galleryFolderPreferences.pinned.includes(item.name))name.textContent='★ '+name.textContent;
    button.append(name,count);button.onclick=()=>chooseGalleryFilter(kind,item.name).catch(error=>toast(error.message,true));
    if(managing&&item.name!==null){
      const row=document.createElement('div');row.className='folder-management-row';row.append(button,folderRowActions(item));list.append(row);
    }else list.append(button);
  }
  if(!options.length){const empty=document.createElement('p');empty.className='empty-small';empty.textContent=kind==='character'?'没有匹配的已保存角色名，可切换文件夹查找':'没有匹配的文件夹';list.append(empty);}
}
function openGalleryBrowse(kind,toggle=false){
  if(toggle&&$('galleryBrowseDialog').open&&galleryBrowseKind===kind){closeGalleryBrowse();return;}
  galleryBrowseManaging=false;
  galleryBrowseKind=kind;$('galleryBrowseSearch').value='';renderGalleryBrowseList();
  $('galleryBrowseDialog').hidden=false;positionGalleryBrowse();
  for(const [value,id] of [['character','galleryCharacterBrowse'],['folder','galleryFolderBrowse']])$(id).setAttribute('aria-expanded',String(value===kind));
  $('galleryBrowseSearch').focus();
}
async function chooseGalleryFilter(kind,name){
  if(name!==null)galleryRecentFilters=[{kind,name},...galleryRecentFilters.filter(item=>item.kind!==kind||item.name!==name)].slice(0,6);
  $('galleryBrowseDialog').close();
  if(kind==='folder'){const pending=browseFolder(name);renderGalleryNavigation();await pending;return;}
  ++galleryBrowseSerial;galleryCharacter=name;clearGalleryDrag();renderGalleryNavigation();await refreshImages();
}
async function resetGalleryFilters(){
  ++galleryBrowseSerial;clearTimeout(searchTimer);
  galleryCharacter=null;galleryFolder=null;galleryLineage=null;favoriteOnly=false;
  $('imageSearch').value='';$('favoriteFilter').textContent='☆';clearGalleryDrag();renderGalleryNavigation();
  const serial=galleryBrowseSerial,write=()=>api.set_gallery_folder(null);
  galleryFolderSave=galleryFolderSave.then(write,write);await galleryFolderSave;
  if(serial===galleryBrowseSerial)await refreshImages();
}
function positionGalleryBrowse(){
  const panel=$('galleryBrowseDialog'),anchor=$('galleryQuickFilters').getBoundingClientRect();
  panel.style.left=Math.max(4,anchor.left)+'px';
  panel.style.top=anchor.bottom+'px';panel.style.width=Math.min(anchor.width,innerWidth-Math.max(4,anchor.left)-4)+'px';
  panel.style.maxHeight=Math.max(90,innerHeight-anchor.bottom-8)+'px';
}
function closeGalleryBrowse(){
  const panel=$('galleryBrowseDialog');panel.hidden=true;
  for(const id of ['galleryCharacterBrowse','galleryFolderBrowse'])$(id).setAttribute('aria-expanded','false');
  panel.dispatchEvent(new Event('close'));
}
function bindGalleryNavigation(){
  const panel=$('galleryBrowseDialog');
  // Preserve the old internal open/close interface without modal/top-layer behavior.
  Object.defineProperty(panel,'open',{get:()=>!panel.hidden,configurable:true});panel.close=closeGalleryBrowse;
  for(const id of ['galleryCharacterBrowse','galleryFolderBrowse']){
    $(id).setAttribute('aria-controls',panel.id);$(id).setAttribute('aria-expanded','false');
  }
  document.addEventListener('pointerdown',event=>{
    if(panel.open&&!panel.contains(event.target)&&!$('galleryQuickFilters').contains(event.target))closeGalleryBrowse();
  });
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&!event.isComposing&&panel.open&&!folderInlineEdit&&!document.querySelector('dialog[open]')){
      event.preventDefault();closeGalleryBrowse();
    }
  });
  window.addEventListener('resize',()=>{if(panel.open)positionGalleryBrowse();});
  document.addEventListener('scroll',()=>{if(panel.open)positionGalleryBrowse();},true);
  $('galleryCharacterBrowse').onclick=()=>openGalleryBrowse('character',true);
  $('galleryFolderBrowse').onclick=()=>openGalleryBrowse('folder',true);
  if($('renameFolderRoleBtn'))$('renameFolderRoleBtn').onclick=()=>applyFolderRoleRename(galleryFolder,$('folderRoleInlineInput').value);
  if($('folderRoleInlineInput'))$('folderRoleInlineInput').onkeydown=event=>{
    if(event.key==='Enter'&&!event.isComposing){event.preventDefault();void applyFolderRoleRename(galleryFolder,$('folderRoleInlineInput').value);}
  };
  $('galleryBrowseCharacters').onclick=()=>openGalleryBrowse('character');
  $('galleryBrowseFolders').onclick=()=>openGalleryBrowse('folder');
  $('galleryBrowseClose').onclick=()=>$('galleryBrowseDialog').close();
  $('galleryBrowseManage').onclick=()=>{galleryBrowseManaging=!galleryBrowseManaging;renderGalleryBrowseList();};
  $('galleryBrowseDialog').addEventListener('close',()=>{if(!$('galleryBrowseDialog').open){galleryBrowseManaging=false;renderGalleryBrowseList();}});
  $('galleryBrowseSearch').oninput=renderGalleryBrowseList;
  $('galleryBrowseSearch').onkeydown=event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();$('galleryBrowseList').querySelector('button')?.click();}};
  $('galleryFilterReset').onclick=()=>resetGalleryFilters().catch(error=>toast(error.message,true));
  if(typeof bindGalleryQuickActions==='function')bindGalleryQuickActions();
  renderGalleryNavigation();
}
async function bindGalleryLayout(){
  bindGalleryNavigation();
  const viewer=document.querySelector('.viewer'),gallery=$('gallery');
  const section=document.createElement('section');section.id='gallerySection';section.className='gallery-section';section.setAttribute('aria-label','图库选择');
  for(const node of [document.querySelector('.gallery-heading'),$('galleryQuickFilters'),$('galleryFolderContextBar'),document.querySelector('.folder-controls'),$('galleryDropHint'),$('galleryRecentFilters'),document.querySelector('.gallery-selection-heading'),$('batchBar'),$('seamlessDeleteBar'),gallery])if(node)section.append(node);
  const divider=document.createElement('div');divider.id='galleryDivider';divider.className='gallery-divider';divider.tabIndex=0;
  divider.setAttribute('role','separator');divider.setAttribute('aria-orientation','horizontal');divider.setAttribute('aria-label','调整预览与图库高度');divider.title='上下拖动拉伸图库并同步放大缩小下方图片 · 方向键微调 · 双击恢复';
  viewer.append(divider,section);
  const label=document.createElement('label');label.className='gallery-size-control';label.append('缩略图');
  const size=document.createElement('input');size.id='galleryThumbSize';size.type='range';size.min='64';size.max='220';size.step='4';size.setAttribute('aria-label','图库缩略图大小');
  const sizeReadout=document.createElement('em');sizeReadout.id='galleryThumbSizeLabel';
  label.append(size,sizeReadout);
  const heading=document.querySelector('.gallery-selection-heading');heading.title=heading.querySelector('span').title;heading.prepend(label);
  const settings=await api.gallery_view();let saving=Promise.resolve(),drag=null,wheelSaveTimer;
  settings.collapsed=!!settings.collapsed;
  const clampHeight=ratio=>Math.max(0.16,Math.min(0.74,ratio));
  const clampThumb=px=>Math.max(64,Math.min(220,Math.round(px/4)*4));
  const save=()=>{const snapshot={height:Number(settings.height.toFixed(4)),thumb_size:clampThumb(settings.thumb_size),collapsed:settings.collapsed};settings.height=snapshot.height;settings.thumb_size=snapshot.thumb_size;const write=()=>api.save_gallery_view(snapshot);saving=saving.then(write,write);return saving;};
  const render=()=>{
    viewer.classList.toggle('gallery-collapsed',settings.collapsed);section.hidden=settings.collapsed;
    $('galleryCollapseBtn').textContent=settings.collapsed?'展开图库':'收起图库';
    $('galleryCollapseBtn').setAttribute('aria-pressed',String(settings.collapsed));
    divider.textContent=settings.collapsed?'▴ 点击或双击展开图库':'';
    divider.setAttribute('aria-label',settings.collapsed?'展开图库':'调整预览与图库高度');
    divider.title=settings.collapsed?'点击、双击或向上拖动展开图库':'上下拖动拉伸图库并同步放大缩小下方图片 · 方向键微调 · 双击恢复';
    const viewerH=viewer.clientHeight||640;
    const height=Math.max(130,Math.min(Math.max(180,viewerH-180),Math.round(viewerH*clampHeight(settings.height))));
    const thumbPx=clampThumb(settings.thumb_size);
    for(const [key,value] of [['--gallery-pane-height',height+'px'],['--gallery-thumb-size',thumbPx+'px']]){
      if(viewer.style.getPropertyValue(key)!==value)viewer.style.setProperty(key,value);
    }
    size.value=String(thumbPx);size.title='拖动放大或缩小图片（'+thumbPx+' px）';sizeReadout.textContent=thumbPx+'px';
    divider.setAttribute('aria-valuemin','16');divider.setAttribute('aria-valuemax','74');divider.setAttribute('aria-valuenow',String(Math.round(settings.height*100)));
  };
  const setCollapsed=collapsed=>{settings.collapsed=collapsed;render();return save();};
  $('galleryCollapseBtn').onclick=()=>setCollapsed(!settings.collapsed);
  divider.onclick=()=>{if(settings.collapsed)return setCollapsed(false);};
  const resize=(pixels,startHeight,startThumb)=>{
    const viewerH=viewer.clientHeight||640;
    settings.height=clampHeight(pixels/viewerH);
    if(typeof startHeight==='number'&&typeof startThumb==='number'){
      const deltaPx=pixels-startHeight;
      settings.thumb_size=clampThumb(startThumb+deltaPx*0.35);
    }
    render();
  };
  divider.onpointerdown=event=>{if(event.button!==0)return;drag={y:event.clientY,height:settings.collapsed?Math.round(viewer.clientHeight*settings.height):section.clientHeight,ratio:settings.height,thumb:settings.thumb_size,collapsed:settings.collapsed};try{divider.setPointerCapture(event.pointerId);}catch(_){}document.body.classList.add('gallery-resizing');event.preventDefault();};
  divider.onpointermove=event=>{if(!drag)return;if(settings.collapsed){if(drag.y-event.clientY<4)return;settings.collapsed=false;}resize(drag.height+drag.y-event.clientY,drag.height,drag.thumb);};
  divider.onpointerup=event=>{if(!drag)return;drag=null;try{divider.releasePointerCapture(event.pointerId);}catch(_){}document.body.classList.remove('gallery-resizing');settings.collapsed=false;render();return save();};
  divider.onpointercancel=()=>{if(!drag)return;settings.height=drag.ratio;settings.thumb_size=drag.thumb;settings.collapsed=drag.collapsed;drag=null;document.body.classList.remove('gallery-resizing');render();};
  divider.onkeydown=event=>{if(settings.collapsed&&['Enter',' ','ArrowUp','Home'].includes(event.key)){event.preventDefault();return setCollapsed(false);}if(!['ArrowUp','ArrowDown','Home'].includes(event.key))return;event.preventDefault();if(event.key==='Home'){settings.height=0.4;settings.thumb_size=88;render();}else resize(section.clientHeight+(event.key==='ArrowUp'?16:-16),section.clientHeight,settings.thumb_size);return save();};
  divider.ondblclick=()=>{if(settings.collapsed)return setCollapsed(false);settings.height=0.4;settings.thumb_size=88;render();return save();};
  size.oninput=()=>{settings.thumb_size=clampThumb(Number(size.value));render();};size.onchange=save;
  gallery.addEventListener('wheel',event=>{
    if(!event.ctrlKey)return;
    event.preventDefault();
    if(!event.deltaY)return;
    settings.thumb_size=clampThumb(settings.thumb_size+(event.deltaY<0?8:-8));render();
    clearTimeout(wheelSaveTimer);wheelSaveTimer=setTimeout(save,200);
  },{passive:false});
  let resizeFrame=0;
  new ResizeObserver(()=>{if(!resizeFrame)resizeFrame=requestAnimationFrame(()=>{resizeFrame=0;render();});}).observe(viewer);render();
}

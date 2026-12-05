'use strict';
let galleryCharacter=null,galleryCharacters=[],galleryBrowseKind='character',galleryRecentFilters=[];
function galleryFilterLabel(kind,name){return name===null?'全部':kind==='folder'&&name===''?'未分类':name;}
function renderGalleryNavigation(){
  for(const [kind,id,value] of [['character','galleryCharacterBrowse',galleryCharacter],['folder','galleryFolderBrowse',galleryFolder]]){
    const label=(kind==='character'?'角色：':'文件夹：')+galleryFilterLabel(kind,value);
    $(id).textContent=label+' ▾';$(id).title=label;$(id).setAttribute('aria-pressed',String(value!==null));
  }
  $('galleryFilterReset').disabled=galleryCharacter===null&&galleryFolder===null&&!favoriteOnly&&!galleryLineage&&!$('imageSearch').value.trim();
  const recent=$('galleryRecentFilters');recent.replaceChildren();
  galleryRecentFilters=galleryRecentFilters.filter(item=>(item.kind==='character'?galleryCharacters:folders).some(entry=>entry.name===item.name));
  recent.hidden=!galleryRecentFilters.length;
  for(const item of galleryRecentFilters){
    const button=document.createElement('button');button.type='button';button.className='text-btn';
    button.textContent=galleryFilterLabel(item.kind,item.name);button.title='最近 · '+(item.kind==='character'?'角色':'文件夹')+'：'+button.textContent;
    const icon=document.createElement('span');icon.textContent=item.kind==='character'?'♙ ':'▱ ';icon.setAttribute('aria-hidden','true');button.prepend(icon);
    button.onclick=()=>chooseGalleryFilter(item.kind,item.name).catch(error=>toast(error.message,true));recent.append(button);
  }
  if($('galleryBrowseDialog').open)renderGalleryBrowseList();
}
function renderGalleryBrowseList(){
  const kind=galleryBrowseKind,query=$('galleryBrowseSearch').value.trim().toLocaleLowerCase(),current=kind==='character'?galleryCharacter:galleryFolder;
  $('galleryBrowseCharacters').setAttribute('aria-pressed',String(kind==='character'));
  $('galleryBrowseFolders').setAttribute('aria-pressed',String(kind==='folder'));
  $('galleryBrowseSearch').placeholder=kind==='character'?'搜索角色名':'搜索文件夹';
  const source=kind==='character'?galleryCharacters:folders;
  const options=[{name:null,count:null},...source].filter(item=>!query||item.name!==null&&galleryFilterLabel(kind,item.name).toLocaleLowerCase().includes(query));
  const list=$('galleryBrowseList');list.replaceChildren();
  for(const item of options){
    const button=document.createElement('button');button.type='button';button.className='gallery-browse-option';button.dataset.value=JSON.stringify(item.name);
    button.setAttribute('aria-pressed',String(item.name===current));
    const name=document.createElement('span');name.textContent=galleryFilterLabel(kind,item.name);name.title=name.textContent;
    const count=document.createElement('small');count.textContent=item.count===null?'':String(item.count);count.title='整库图片数';
    button.append(name,count);button.onclick=()=>chooseGalleryFilter(kind,item.name).catch(error=>toast(error.message,true));list.append(button);
  }
  if(!options.length){const empty=document.createElement('p');empty.className='empty-small';empty.textContent=kind==='character'?'没有匹配的已保存角色名，可切换文件夹查找':'没有匹配的文件夹';list.append(empty);}
}
function openGalleryBrowse(kind){
  galleryBrowseKind=kind;$('galleryBrowseSearch').value='';renderGalleryBrowseList();
  if(!$('galleryBrowseDialog').open)$('galleryBrowseDialog').showModal();$('galleryBrowseSearch').focus();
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
function bindGalleryNavigation(){
  $('galleryCharacterBrowse').onclick=()=>openGalleryBrowse('character');
  $('galleryFolderBrowse').onclick=()=>openGalleryBrowse('folder');
  $('galleryBrowseCharacters').onclick=()=>openGalleryBrowse('character');
  $('galleryBrowseFolders').onclick=()=>openGalleryBrowse('folder');
  $('galleryBrowseClose').onclick=()=>$('galleryBrowseDialog').close();
  $('galleryBrowseSearch').oninput=renderGalleryBrowseList;
  $('galleryBrowseSearch').onkeydown=event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();$('galleryBrowseList').querySelector('button')?.click();}};
  $('galleryFilterReset').onclick=()=>resetGalleryFilters().catch(error=>toast(error.message,true));
  renderGalleryNavigation();
}
async function bindGalleryLayout(){
  bindGalleryNavigation();
  const viewer=document.querySelector('.viewer'),gallery=$('gallery');
  const section=document.createElement('section');section.id='gallerySection';section.className='gallery-section';section.setAttribute('aria-label','图库选择');
  for(const node of [document.querySelector('.gallery-heading'),$('galleryQuickFilters'),document.querySelector('.folder-controls'),document.querySelector('.gallery-selection-heading'),$('batchBar'),gallery])section.append(node);
  const divider=document.createElement('div');divider.id='galleryDivider';divider.className='gallery-divider';divider.tabIndex=0;
  divider.setAttribute('role','separator');divider.setAttribute('aria-orientation','horizontal');divider.setAttribute('aria-label','调整预览与图库高度');divider.title='上下拖动调整预览与图库空间 · 方向键微调 · 双击恢复';
  viewer.append(divider,section);
  const label=document.createElement('label');label.className='gallery-size-control';label.append('缩略图');
  const size=document.createElement('input');size.id='galleryThumbSize';size.type='range';size.min='64';size.max='160';size.step='4';size.setAttribute('aria-label','图库缩略图大小');label.append(size);
  const heading=document.querySelector('.gallery-selection-heading');heading.title=heading.querySelector('span').title;heading.prepend(label);
  const settings=await api.gallery_view();let saving=Promise.resolve(),drag=null;
  const save=()=>{const snapshot={...settings},write=()=>api.save_gallery_view(snapshot);saving=saving.then(write,write);return saving;};
  const render=()=>{
    const height=Math.max(220,Math.round(viewer.clientHeight*settings.height));
    for(const [key,value] of [['--gallery-pane-height',height+'px'],['--gallery-thumb-size',settings.thumb_size+'px']]){
      if(viewer.style.getPropertyValue(key)!==value)viewer.style.setProperty(key,value);
    }
    size.value=String(settings.thumb_size);size.title=settings.thumb_size+' px';
    divider.setAttribute('aria-valuemin','18');divider.setAttribute('aria-valuemax','65');divider.setAttribute('aria-valuenow',String(Math.round(settings.height*100)));
  };
  const resize=pixels=>{settings.height=Math.max(0.18,Math.min(0.65,pixels/viewer.clientHeight));render();};
  divider.onpointerdown=event=>{if(event.button!==0)return;drag={y:event.clientY,height:section.clientHeight,ratio:settings.height};divider.setPointerCapture(event.pointerId);document.body.classList.add('gallery-resizing');event.preventDefault();};
  divider.onpointermove=event=>{if(drag)resize(drag.height+drag.y-event.clientY);};
  divider.onpointerup=event=>{if(!drag)return;drag=null;divider.releasePointerCapture(event.pointerId);document.body.classList.remove('gallery-resizing');return save();};
  divider.onpointercancel=()=>{if(!drag)return;settings.height=drag.ratio;drag=null;document.body.classList.remove('gallery-resizing');render();};
  divider.onkeydown=event=>{if(!['ArrowUp','ArrowDown','Home'].includes(event.key))return;event.preventDefault();if(event.key==='Home'){settings.height=0.4;render();}else resize(section.clientHeight+(event.key==='ArrowUp'?16:-16));return save();};
  divider.ondblclick=()=>{settings.height=0.4;render();return save();};
  size.oninput=()=>{settings.thumb_size=Number(size.value);render();};size.onchange=save;
  let resizeFrame=0;
  new ResizeObserver(()=>{if(!resizeFrame)resizeFrame=requestAnimationFrame(()=>{resizeFrame=0;render();});}).observe(viewer);render();
}

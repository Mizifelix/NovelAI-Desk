'use strict';

// The strip browses physical folders. The character picker remains a tag filter.
let stripSource;
function renderCharacterStrip(){
  // The current cards stay mounted while a new filter or debounced search loads.
  for(const card of galleryCards.values())syncGalleryFolderJump(card);
  const strip=$('galleryCharacterStrip'),pins=galleryFolderPreferences.pinned;
  const parent=galleryFolder?.split('/')[0],value=JSON.stringify(galleryFolder);
  const source=JSON.stringify([folders,pins,galleryFolderPreferences.sort,galleryFolderOrder,parent]);
  const changed=strip.dataset.current!==value;
  if(stripSource!==source){
    stripSource=source;
    const focused=strip.contains(document.activeElement)?document.activeElement.dataset.value:null;
    const chip=(name,label)=>{
      const b=document.createElement('button');
      b.type='button';b.className='quiet';
      if(name){
        const caption=document.createElement('span');caption.translate=false;caption.textContent=label;
        b.append(caption);
      }else b.textContent=label;
      b.dataset.kind='folder';b.dataset.value=JSON.stringify(name);
      b.dataset.folderLocation=name??'';
      b.title=(name===null?'浏览全部文件夹':'浏览或拖入图片移至：'+folderLabel(name))+' · 右键打开所在文件夹';
      if(name!==null)bindFolderDropTarget(b,()=>name);
      if(name)makeFolderDraggable(b,name);
      return b;
    };
    const folderChip=({name,count})=>chip(name,(pins.includes(name)?'★ ':'')+folderLabel(name,true)+' · '+count);
    const allCount=folders.reduce((sum,f)=>sum+(f.count||0),0);
    const count=folders.find(f=>!f.name)?.count||0;
    const chips=[chip(null,allCount>0?'全部 · '+allCount:'全部'),chip('','未分类 ('+count+')')];
    for(const folder of sortedGalleryFolders()){
      if(!folder.name)continue;
      const child=folder.name.includes('/');
      if(child&&folder.name.split('/')[0]!==parent)continue;
      const b=folderChip(folder);
      if(child)b.classList.add('folder-child-option');
      chips.push(b);
    }
    strip.replaceChildren(...chips);strip.hidden=chips.length===2;
    if(focused)chips.find(b=>b.dataset.value===(changed?value:focused))?.focus({preventScroll:true});
  }
  strip.dataset.current=value;
  for(const b of strip.children){
    const active=b.dataset.value===value;
    b.setAttribute('aria-pressed',String(active));
    if(active&&changed){
      const box=strip.getBoundingClientRect(),tab=b.getBoundingClientRect();
      const next=b.nextElementSibling;
      const right=next?.classList.contains('folder-child-option')?next.getBoundingClientRect().right:tab.right;
      const space=box.width-(right-tab.left);
      if(tab.left<box.left||right>box.right)strip.scrollLeft+=tab.left-box.left-Math.max(0,space/2);
    }
  }
}

// Unlike browseFolder(), browsing only the list must not activate another draft.
async function quickBrowseFolder(name){
  const serial=++galleryBrowseSerial;
  clearTimeout(searchTimer);clearArmedDelete('gallery');
  galleryCharacter=null;galleryFolder=name;
  renderGalleryNavigation();
  const write=()=>api.set_gallery_folder(name);
  galleryFolderSave=galleryFolderSave.then(write,write);await galleryFolderSave;
  return serial===galleryBrowseSerial&&await refreshImages('view')&&serial===galleryBrowseSerial;
}

function inImageFolder(folder){
  return galleryFolder===folder&&galleryCharacter===null&&!galleryLineage&&!favoriteOnly&&!$('imageSearch').value.trim();
}
function syncGalleryFolderJump({image,jump}){
  const hidden=batchSelecting||inImageFolder(image.folder);
  if(jump.hidden!==hidden)jump.hidden=hidden;
}
function syncPreviewFolder(){
  closeGalleryFolderMenu();
  syncPreviewTitleBadge();
  const button=$('previewFolderBtn'),locator=$('galleryLocatedPreview');
  button.hidden=!selected||selected.missing;
  if(locator&&(locator.dataset.previewImage!==selected?.id||!inImageFolder(selected.folder)||galleryCards.has(selected.id)||!galleryHasMore))locator.remove();
  if(!selected)return;
  const name=folderLabel(selected.folder);
  button.firstElementChild.textContent='📁 '+name;
  button.title='切入所属文件夹并定位当前图片：'+name+' · 右键打开所在文件夹';
  button.setAttribute('aria-label','所属文件夹：'+name);
}

async function jumpToImageFolder(id){
  if(switchingImage||deletingImage||movingImages||galleryDrag||$('galleryTheaterDialog').open)return;
  const image=selected?.id===id?selected:images.find(row=>row.id===id);
  if(!image)return;
  const {folder}=image,same=galleryFolder===folder,revision=gallerySelectionRevision;
  if($('gallerySection').hidden)$('galleryCollapseBtn').click();
  if(!inImageFolder(folder)||galleryLoadedView!==JSON.stringify(galleryView())||!galleryCards.has(id)&&!$('galleryLocatedPreview')){
    galleryLineage=null;favoriteOnly=false;$('imageSearch').value='';$('favoriteFilter').textContent='☆';
    if(!await quickBrowseFolder(folder)||revision!==gallerySelectionRevision||!inImageFolder(folder))return;
  }
  if(selected?.id!==id){
    if(batchSelecting||switchingImage||deletingImage||movingImages||$('galleryTheaterDialog').open)return;
    if(!galleryCards.has(id)&&!galleryHasMore){toast('当前图片已不在此文件夹');return;}
    galleryRangeAnchor=id;
    await activateGalleryImage(id);
  }
  if(selected?.id!==id||selected.folder!==folder||!inImageFolder(folder))return;
  let item=galleryCards.get(id)?.item||$('galleryLocatedPreview');
  if(!item&&galleryHasMore){
    // A theater selection can fall outside the loaded cards. Show a
    // temporary preview without changing the reorder, select-all or tail IDs.
    item=document.createElement('div');item.id='galleryLocatedPreview';item.className='thumb-item';
    item.dataset.previewImage=id;
    item.innerHTML='<div class="thumbnail active" aria-current="true"><img draggable="false"><small class="thumb-caption"></small></div>';
    const image=item.querySelector('img');
    if(!selected.missing)image.src=selected.image;
    image.alt=item.querySelector('small').textContent=selected.title;
    $('gallery').insertBefore(item,$('galleryMoreBar'));
  }
  if(!item){toast('当前图片已不在此文件夹');return;}
  item.scrollIntoView({block:'nearest',behavior:'smooth'});
  if(same)toast('已定位当前图片 · '+folderLabel(folder));
}

function bindCharacterStrip(){
  const strip=$('galleryCharacterStrip'),section=$('gallerySection');
  $('previewFolderBtn').onclick=()=>jumpToImageFolder(selected?.id).catch(error=>toast(error.message,true));
  strip.onwheel=event=>{
    event.preventDefault();event.stopPropagation();
    const delta=Math.abs(event.deltaX)>Math.abs(event.deltaY)?event.deltaX:event.deltaY;
    strip.scrollLeft+=delta*(event.deltaMode===1?16:event.deltaMode===2?strip.clientWidth:1);
  };
  bindFolderOrderDrag(strip,'strip');
  let drag,scrolled=false;
  strip.onpointerdown=e=>{
    if(e.button!==0||galleryDrag)return;
    scrolled=false;
    if(e.isTrusted&&e.target.closest('[draggable="true"]'))return;
    drag={id:e.pointerId,x:e.clientX,start:strip.scrollLeft};
    if(e.isTrusted)e.target.setPointerCapture(e.pointerId);
  };
  strip.onpointermove=e=>{
    if(drag?.id!==e.pointerId||(!scrolled&&Math.abs(e.clientX-drag.x)<=6))return;
    scrolled=true;strip.scrollLeft=drag.start+drag.x-e.clientX;
  };
  const endDrag=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    if(e.type!=='pointerup'||Math.abs(e.clientX-drag.x)>6)scrolled=true;
    drag=null;
  };
  strip.onpointerup=strip.onpointercancel=endDrag;
  // A refresh can detach the captured chip; in that case the document gets the event.
  document.addEventListener('lostpointercapture',endDrag,true);
  strip.onkeydown=e=>{if(e.key==='Enter'||e.key===' ')scrolled=false;};
  strip.onclick=e=>{
    const b=e.target.closest('button');
    if(scrolled){scrolled=false;return;}
    if(!b||galleryDrag||deletingImage||e.detail&&performance.now()<galleryIgnoreClickUntil)return;
    return quickBrowseFolder(JSON.parse(b.dataset.value)).catch(error=>toast(error.message,true));
  };
  section.addEventListener('keydown',e=>{
    if(!e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.repeat||e.defaultPrevented||
       !['[',']'].includes(e.key)||galleryDrag||deletingImage||drag||section.hidden)return;
    if(!section.contains(document.activeElement)||isTextEntry(document.activeElement)||isTextEntry(e.target))return;
    if(document.querySelector('dialog[open],:popover-open,:is(#galleryBrowseDialog,#conciseAuditPopover,#appGuidePopover,#starterHint,#lineageWorkspace):not([hidden])'))return;
    e.preventDefault();
    const current=strip.querySelector('[aria-pressed=true]');
    const target=e.key==='['?current?.previousElementSibling:current?.nextElementSibling;
    if(!target)return;
    // A thumbnail can disappear during the refresh. Keep subsequent shortcuts in the gallery.
    target.focus({preventScroll:true});
    void quickBrowseFolder(JSON.parse(target.dataset.value)).catch(error=>toast(error.message,true));
  });
}

// Dialog thumbnails share a bounded bridge queue. Detached or scrolled-out
// images are not filled by late batches. Only theater cards request extra detail.
function dialogThumbnails(root,status){
  const waiting=new Set(),nearby=new Set();
  let reading=false;
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(isIntersecting&&root.contains(target)){
        nearby.add(target);waiting.add(target);
      }else{
        waiting.delete(target);nearby.delete(target);target.removeAttribute('src');
      }
    }
    void read();
  },{root,rootMargin:'180px'});
  async function read(){
    if(reading)return;
    reading=true;
    try{
      while(waiting.size){
        const batch=[...waiting].slice(0,24);
        batch.forEach(node=>waiting.delete(node));
        const result=await api.image_lineage_thumbnails(batch.map(node=>node.dataset.thumb));
        for(const node of batch){
          const src=result[node.dataset.thumb];
          if(nearby.has(node)&&src)node.src=src;
        }
      }
    }catch(error){status.textContent='缩略图读取失败：'+error.message;}
    finally{reading=false;}
  }
  return {
    observe(node,id){
      node.dataset.thumb=id;observer.observe(node);
      if(root.id==='theaterGrid')galleryDetail.watch(node,id);
    },
    clear(){
      if(root.id==='theaterGrid')for(const node of root.querySelectorAll('img[data-thumb]'))galleryDetail.remove(node);
      observer.disconnect();nearby.clear();waiting.clear();root.replaceChildren();
    }
  };
}

let sortThumbs,sortRevision=0,sortBusy=false,sortPreview=[];
function syncOrganizer(){
  const cards=[...$('sortGroups').querySelectorAll('.sort-card')];
  const checked=cards.filter(card=>card.querySelector('.sort-pick').checked);
  const known=cards.filter(card=>!card.classList.contains('unknown'));
  const count=known.filter(card=>checked.includes(card)).length;
  $('sortAll').checked=count>0&&count===known.length;
  $('sortAll').indeterminate=count>0&&count<known.length;
  $('sortAll').disabled=sortBusy||!known.length;
  $('sortApply').disabled=sortBusy||!checked.length;
  $('sortApply').textContent='一键应用所选 '+checked.length+' 组（0 额度）';
  $('sortGroups').inert=sortBusy;
  for(const id of ['sortClose','sortScope','sortRefresh'])$(id).disabled=sortBusy;
}
function renderSortCard(group,index,unknown=false){
  const card=document.createElement('article');
  card.className='sort-card'+(unknown?' unknown':'');card.dataset.group=index;
  card.innerHTML='<header><input class="sort-pick" type="checkbox" aria-label="勾选这组"><strong></strong><small></small></header>'+
    '<div class="sort-samples"></div>'+
    '<div class="sort-fields"><label>角色名<input class="sort-role" maxlength="120" required autocomplete="off"></label>'+
    '<label>目标夹 <small></small><input class="sort-target" list="sortTargets" placeholder="角色 / 子级" maxlength="129" required autocomplete="off"></label>'+
    '<footer><label><input type="checkbox" class="sort-rename" checked>同步规范命名</label><button class="sort-one quiet">只归这组</button></footer></div>';
  const pick=card.querySelector('.sort-pick'),role=card.querySelector('.sort-role'),target=card.querySelector('.sort-target');
  card.querySelector('strong').textContent=(unknown?'无法识别 · ':'')+group.count+' 张';
  card.querySelector('header small').textContent=unknown?'本地依据不足':group.source_summary;
  pick.checked=!unknown;pick.hidden=unknown;pick.onchange=syncOrganizer;
  for(const id of group.sample_ids.slice(0,4)){
    const img=document.createElement('img');img.alt='';
    card.querySelector('.sort-samples').append(img);sortThumbs.observe(img,id);
  }
  role.value=unknown?'':group.role_name;
  target.value=unknown?'':group.target_folder;
  function badge(){
    const path=target.value.trim();
    const exists=path===group.target_folder?group.folder_exists:folders.some(f=>f.name&&f.name.toLowerCase()===path.toLowerCase());
    card.dataset.create=String(!exists);
    card.querySelector('label small').textContent=path?(exists?'已有':'将新建'):'';
  }
  let follow=unknown||target.value===role.value;
  target.oninput=()=>{follow=false;badge();};
  role.oninput=()=>{if(follow){target.value=role.value;badge();}};
  badge();
  card.querySelector('.sort-one').onclick=()=>applySortGroups([card]);
  if(unknown){
    const fields=card.querySelector('.sort-fields');fields.hidden=true;
    const actions=document.createElement('div');actions.className='sort-unknown-actions';
    actions.innerHTML='<button class="quiet" id="sortManual">手动填角色归档</button><button id="sortAI" class="accent-btn"></button><small></small>';
    actions.children[0].onclick=()=>{
      fields.hidden=false;pick.hidden=false;pick.checked=true;actions.hidden=true;
      syncOrganizer();role.focus();
    };
    const ai=actions.children[1];
    ai.textContent='转交 AI 批量识别（'+group.count+' 张）';
    actions.lastChild.textContent='命名模型：'+(imageNamingReady()?imageNamingOptions.model:'待设置')+' · 可能消耗额度';
    ai.onclick=()=>{
      if(!imageNamingReady()){
        $('sortStatus').textContent='请先在「AI 命名 / 整理」中选择可用的命名模型';return;
      }
      if(imageOrganizeBatch?.running||deletingImage||movingImages){
        $('sortStatus').textContent='已有批次或移图操作进行中，请稍后再试';return;
      }
      $('characterSortOrganizerDialog').close();
      setViewerNamingDrawer(true);
      return requestImageAIBatchOrganize(true,false,false,false,true,false,group.image_ids.slice());
    };
    card.append(actions);
  }
  return card;
}
async function scanSortGroups(){
  const revision=++sortRevision,scope=$('sortScope').value;
  const ids=scope==='selected'?($('galleryTheaterDialog').open?theater.visible:images).map(row=>row.id):null;
  sortThumbs.clear();sortPreview=[];syncOrganizer();
  $('sortSummary').textContent='正在本地匹配…';$('sortStatus').textContent='';
  try{
    await flushPendingImageDraft();
    const result=await api.preview_character_sort_groups(scope,ids);
    if(revision!==sortRevision||!$('characterSortOrganizerDialog').open)return;
    const {groups,unrecognized}=result;
    $('sortSummary').textContent=groups.length+' 组 · '+unrecognized.count+' 张无法识别';
    $('sortTargets').replaceChildren(...folders.filter(f=>f.name).map(f=>new Option(f.name,f.name)));
    sortPreview=groups.slice();
    const grid=$('sortGroups');
    groups.forEach((group,i)=>grid.append(renderSortCard(group,i)));
    if(unrecognized.count)grid.append(renderSortCard(unrecognized,sortPreview.push(unrecognized)-1,true));
    if(!sortPreview.length)grid.textContent='当前范围没有待整理的图片';
    syncOrganizer();
  }catch(error){
    if(revision===sortRevision){$('sortSummary').textContent='扫描失败';$('sortStatus').textContent=error.message;}
  }
}
async function applySortGroups(cards){
  if(sortBusy||!cards.length)return;
  if(movingImages||folderOperationBusy||deletingImage||renamingImage){
    $('sortStatus').textContent='请等待当前文件操作完成';return;
  }
  const groups=[];
  for(const card of cards){
    const {image_ids,preview_token}=sortPreview[card.dataset.group];
    if(image_ids.some(id=>imageNameJobs.get(id)?.request.running||imageOrganizeQueued.has(id))){
      $('sortStatus').textContent='所选图片正在 AI 整理中，请等完成后刷新';return;
    }
    const role=card.querySelector('.sort-role'),target=card.querySelector('.sort-target');
    for(const field of [role,target]){
      if(!field.value.trim()){$('sortStatus').textContent='请填写角色名和目标夹';field.focus();return;}
    }
    groups.push({image_ids,preview_token,role_name:role.value.trim(),target_folder:target.value.trim(),
      rename_titles:card.querySelector('.sort-rename').checked,create_folder:card.dataset.create==='true'});
  }
  sortBusy=folderOperationBusy=true;syncOrganizer();$('sortStatus').textContent='正在归档…';
  let committed=false;
  try{
    await flushPendingImageDraft();await galleryFolderSave;await archiveFolderSave;await folderPreferenceSave;await folderOrderSave;
    const result=await api.apply_character_sort_groups(groups,$('autoCleanupEmptyFolders').checked);
    committed=true;
    for(const card of cards)card.remove();
    for(const item of result.items)applyNamingItem(item,item.renamed_roles);
    if(result.cleaned_folders.length)await syncAutoCleanedFolders();
    await refreshImages('view');
    $('sortStatus').textContent=result.cleanup_warning||'已处理 '+result.updated+' 张 · 移动 '+result.archived+' 张 · 角色更新 '+result.role_updated+' 张';
    const grid=$('sortGroups');
    $('sortSummary').textContent='剩余 '+grid.childElementCount+' 组';
    if(!grid.childElementCount)grid.textContent='所选分组已全部整理完成';
  }catch(error){$('sortStatus').textContent=(committed?'已归档，刷新失败：':'')+error.message;}
  finally{sortBusy=folderOperationBusy=false;syncOrganizer();renderGalleryNavigation();}
}
function openSortOrganizer(){
  $('sortScope').value='unclassified';
  $('characterSortOrganizerDialog').showModal();
  return scanSortGroups();
}

// The full gallery has its own view, selection and zoom. Only the explicit
// load button enters an editor workspace. File actions use the existing paths.
const theater={chosen:new Set(),rows:[],visible:[],multiple:false,revision:0,zoom:null};
let theaterThumbs;
function theaterSyncSelection(){
  const count=theater.chosen.size;
  $('theaterCount').textContent=theater.visible.length+' 张'+(theater.multiple?' · 已选 '+count:'');
  $('theaterSelect').textContent=theater.multiple?'取消多选':'多选';
  $('theaterSelect').setAttribute('aria-pressed',String(theater.multiple));
  $('theaterAll').disabled=!theater.visible.length;
  for(const id of ['theaterClear','theaterMove','theaterDelete'])$(id).disabled=!count;
  $('theaterGrid').classList.toggle('selecting',theater.multiple);
  for(const b of $('theaterGrid').querySelectorAll('[data-view-image]')){
    b.setAttribute('aria-pressed',String(theater.chosen.has(b.dataset.viewImage)));
  }
}
function theaterNav(parent,kind,name,label,count){
  const b=document.createElement('button');
  b.type='button';b.className='quiet';b.dataset.kind=kind;b.dataset.name=name;
  b.innerHTML='<span></span><small></small>';
  b.firstChild.textContent=label;b.title=label;b.lastChild.textContent=count;
  b.onclick=()=>{
    theater.kind=kind;theater.name=name;
    renderTheaterGrid(true);
  };
  parent.append(b);
  return b;
}
function theaterHasTask(row,tasks){
  return row.continuous||row.continuous_root||tasks.has(row.id);
}
function renderTheaterNavigation(state){
  const quick=$('theaterQuick'),roles=$('theaterRoles');
  quick.replaceChildren();roles.replaceChildren();
  const tasks=galleryTaskImageIds();
  theaterNav(quick,'quick','all','全部图片',theater.rows.length).dataset.folderLocation='';
  theaterNav(quick,'quick','uncategorized','未分类',theater.rows.filter(r=>!r.folder).length).dataset.folderLocation='';
  theaterNav(quick,'quick','favorite','★ 已收藏',theater.rows.filter(r=>r.favorite).length);
  theaterNav(quick,'quick','tasks','连续生图 / 有任务',theater.rows.filter(r=>theaterHasTask(r,tasks)).length);
  const folderNames=new Set(state.folders.map(f=>f.name));
  for(const {name,count} of state.characters){
    const role=theaterNav(roles,'role',name,name,count);
    if(folderNames.has(name))role.dataset.folderLocation=name;
  }
  renderTheaterFolders(state.folders);
  const active=[...document.querySelectorAll('.theater-side [data-kind]')].some(b=>b.dataset.kind===theater.kind&&b.dataset.name===theater.name);
  if(!active){theater.kind='quick';theater.name='all';}
}
function renderTheaterFolders(source){
  const tree=$('theaterFolders');
  $('theaterResetFolderOrder').hidden=!galleryFolderOrder.length;
  tree.replaceChildren();
  for(const {name,count} of sortedGalleryFolders(source)){
    const line=document.createElement('div');line.className='theater-folder';line.dataset.folderLocation=name;
    const label=(galleryFolderPreferences.pinned.includes(name)?'★ ':'')+folderLabel(name,true);
    const b=theaterNav(line,'folder',name,label,count);
    b.dataset.dropFolder=name;b.title=folderLabel(name)+' · 拖入图片移动';
    b.setAttribute('aria-pressed',String(theater.kind==='folder'&&theater.name===name));
    if(name){
      b.firstChild.translate=false;
      makeFolderDraggable(line,name);
      b.title+=' · 拖动可改排序';
      const edit=document.createElement('button');edit.className='quiet theater-rename';
      edit.textContent='✎';edit.title='重命名 '+name;edit.setAttribute('aria-label',edit.title);
      edit.onclick=()=>openFolderManagement('rename',name);
      line.append(edit);
    }
    tree.append(line);
  }
}
function paintTheaterStar(star,favorite){
  star.textContent=favorite?'★':'☆';
  star.title=favorite?'取消收藏':'收藏';
  star.setAttribute('aria-pressed',String(!!favorite));
}
function appendTheaterCards(){
  const grid=$('theaterGrid'),start=grid.childElementCount;
  for(const row of theater.visible.slice(start,start+96)){
    const card=document.createElement('article');card.className='theater-card';
    card.innerHTML='<button class="theater-image" draggable="true"><img alt="" draggable="false"><strong></strong><span><small></small><small></small></span></button><button class="theater-star"></button>';
    const [b,star]=card.children;
    b.dataset.viewImage=row.id;b.title=row.title+' · '+folderLabel(row.folder);
    b.setAttribute('aria-pressed',String(theater.chosen.has(row.id)));
    b.querySelector('strong').textContent=row.title;
    const [names,family]=b.querySelectorAll('small');
    names.textContent=names.title=row.character_names.join('、')||folderLabel(row.folder);
    names.dataset.folderLocation=row.folder;
    family.textContent=imageLineageLabel(row.lineage);
    star.dataset.star=row.id;paintTheaterStar(star,row.favorite);
    grid.append(card);theaterThumbs.observe(b.firstChild,row.id);
  }
}
function renderTheaterGrid(reset=false){
  const {kind,name,rows}=theater,grid=$('theaterGrid'),tasks=galleryTaskImageIds();
  const query=$('theaterSearch').value.trim().toLowerCase(),order=$('theaterSort').value;
  for(const b of document.querySelectorAll('.theater-side [data-kind]')){
    b.setAttribute('aria-pressed',String(kind===b.dataset.kind&&name===b.dataset.name));
  }
  theater.visible=rows.filter(r=>{
    if(query&&![r.title,r.folder,...r.character_names].some(s=>s.toLowerCase().includes(query)))return false;
    if(kind==='role')return r.character_names.includes(name);
    if(kind==='folder')return r.folder===name;
    if(name==='tasks')return theaterHasTask(r,tasks);
    if(name==='favorite')return r.favorite;
    if(name==='uncategorized')return !r.folder;
    return true;
  });
  if(order==='title')theater.visible.sort((a,b)=>a.title.localeCompare(b.title,'zh-CN',{numeric:true}));
  if(order==='recent'||order==='oldest')theater.visible.sort((a,b)=>(order==='recent'?-1:1)*(a.created-b.created));
  const ids=new Set(theater.visible.map(row=>row.id));
  for(const id of theater.chosen)if(!ids.has(id))theater.chosen.delete(id);
  const top=reset?0:grid.scrollTop,keep=reset?0:grid.childElementCount;
  theaterThumbs.clear();
  if(!ids.size)grid.innerHTML='<p class="empty-small">没有符合条件的图片</p>';
  else do{appendTheaterCards();}while(grid.childElementCount<ids.size&&
    (grid.childElementCount<keep||grid.scrollHeight<=grid.clientHeight));
  grid.scrollTop=top;theaterSyncSelection();
}
async function refreshTheater(afterFavorite=false){
  const revision=++theater.revision;
  try{
    const state=await api.gallery_snapshot('',false,null,null,null,imageLineages.version,false,true);
    if(revision!==theater.revision||!$('galleryTheaterDialog').open)return;
    theater.rows=state.images;
    renderTheaterNavigation(state);renderTheaterGrid();
  }catch(error){
    if(revision!==theater.revision||!$('galleryTheaterDialog').open)return;
    if(afterFavorite)throw error;
    $('theaterStatus').textContent='画廊读取失败：'+error.message;
  }
}
async function openTheater(){
  theater.kind='quick';theater.name='all';theater.multiple=false;theater.chosen.clear();
  $('theaterSearch').value='';$('theaterStatus').textContent='';
  $('galleryTheaterDialog').showModal();
  $('theaterCount').textContent='读取图库…';
  await refreshTheater();
}
async function theaterZoom(id){
  closeGalleryFolderMenu();
  const dialog=$('theaterPreview'),index=theater.visible.findIndex(r=>r.id===id);
  theater.zoom=id;
  $('theaterPrev').disabled=index===0;$('theaterNext').disabled=index===theater.visible.length-1;
  $('theaterPreviewTitle').textContent=theater.visible[index].title;
  $('theaterPicture').removeAttribute('src');$('theaterLoad').disabled=true;
  if(!dialog.open)dialog.showModal();
  try{
    const row=await cachedGalleryImage(id);
    if(theater.zoom!==id||!dialog.open)return;
    if(row.missing){$('theaterPreviewTitle').textContent='原文件缺失';return;}
    $('theaterPicture').src=row.image;$('theaterLoad').disabled=false;
  }catch(error){if(theater.zoom===id)$('theaterPreviewTitle').textContent=error.message;}
}
function stepTheater(delta){
  const index=theater.visible.findIndex(r=>r.id===theater.zoom);
  if(index>=0&&theater.visible[index+delta])return theaterZoom(theater.visible[index+delta].id);
}
function clearTheaterDrag(){
  theater.drag=null;
  $('theaterFolders').querySelector('.drop-here')?.classList.remove('drop-here');
}
function bindTheater(){
  const dialog=$('galleryTheaterDialog'),grid=$('theaterGrid'),tree=$('theaterFolders');
  theaterThumbs=dialogThumbnails(grid,$('theaterStatus'));
  $('galleryTheaterBtn').onclick=openTheater;
  $('theaterBack').onclick=()=>dialog.close();
  dialog.onclose=()=>{
    if(dialog.open)return;
    ++theater.revision;clearTheaterDrag();theaterThumbs.clear();
    if(dialog.contains($('toast')))document.body.append($('toast'));
    theater.chosen.clear();theater.visible=[];theater.rows=[];theaterSyncSelection();
    for(const id of ['theaterQuick','theaterRoles','theaterFolders'])$(id).replaceChildren();
  };
  $('theaterResetFolderOrder').onclick=resetFolderOrder;
  $('theaterNewFolder').onclick=()=>{
    fillFolderParents('folderParent',theater.kind==='folder'?theater.name.split('/')[0]:'');
    $('folderName').value='';updateFolderPreview();
    $('confirmFolder').textContent='创建';
    $('folderDialog').addEventListener('close',()=>{$('confirmFolder').textContent='创建并存入';},{once:true});
    $('folderDialog').showModal();$('folderName').focus();
  };
  $('theaterOrganizer').onclick=openSortOrganizer;
  $('theaterSearch').oninput=$('theaterSort').onchange=()=>renderTheaterGrid(true);
  $('theaterSize').oninput=e=>{
    grid.style.setProperty('--theater-size',e.target.value+'px');
    while(grid.childElementCount<theater.visible.length&&grid.scrollHeight<=grid.clientHeight)appendTheaterCards();
  };
  grid.onscroll=()=>{
    if(grid.scrollTop+grid.clientHeight>grid.scrollHeight-480)appendTheaterCards();
  };
  grid.onclick=async e=>{
    const star=e.target.closest('[data-star]'),b=e.target.closest('[data-view-image]');
    if(star){
      const id=star.dataset.star,row=theater.rows.find(r=>r.id===id);
      star.disabled=true;$('theaterStatus').textContent='';
      let saved=false;
      try{
        const result=await toggleGalleryFavorite(row);
        if(!result)return;
        saved=result.saved;
        const current=theater.rows.find(r=>r.id===id);
        if(current){
          current.favorite=result.confirmed;
          const button=grid.querySelector('[data-star="'+CSS.escape(id)+'"]');
          if(button)paintTheaterStar(button,result.confirmed);
        }
        if(!saved)return;
        if(favoriteOnly)await refreshImages('favorite');
        else if(dialog.open)await refreshTheater(true);
      }catch(error){
        toast((saved?'收藏已保存，但列表刷新失败：':'收藏写入失败：')+(error.message||String(error)),true);
      }finally{
        if(star.isConnected&&star.dataset.star===id)star.disabled=false;
      }
    }else if(b){
      const id=b.dataset.viewImage;
      if(!theater.multiple)return theaterZoom(id);
      if(theater.chosen.has(id))theater.chosen.delete(id);else theater.chosen.add(id);
      theaterSyncSelection();
    }
  };
  $('theaterSelect').onclick=()=>{
    theater.multiple=!theater.multiple;theater.chosen.clear();theaterSyncSelection();
  };
  $('theaterAll').onclick=()=>{
    theater.multiple=true;theater.chosen=new Set(theater.visible.map(row=>row.id));theaterSyncSelection();
  };
  $('theaterClear').onclick=()=>{theater.chosen.clear();theaterSyncSelection();};
  $('theaterMove').onclick=()=>openMoveDialog([...theater.chosen]);
  $('theaterDelete').onclick=async e=>{
    if(!theater.chosen.size||movingImages||folderOperationBusy||deletingImage)return;
    try{await requestPermanentDelete('batch',[...theater.chosen],'',e.currentTarget,theater.rows);}
    catch(error){$('theaterStatus').textContent=error.message;}
  };
  grid.ondragstart=e=>{
    const b=e.target.closest('[data-view-image]');
    if(!b||movingImages||deletingImage||folderOperationBusy){e.preventDefault();return;}
    const id=b.dataset.viewImage;
    theater.drag=theater.chosen.has(id)?[...theater.chosen]:[id];
    e.dataTransfer.effectAllowed='copyMove';
    e.dataTransfer.setData('application/x-gallery-theater',id);
    e.dataTransfer.setData(GALLERY_DRAG_MIME,galleryDragData(theater.drag));
    const first=selected?.id===theater.drag[0]?selected:theater.visible.find(row=>row.id===theater.drag[0]);
    if(!first.missing)attachExternalImageDrag(e.dataTransfer,first.id,first.title);
  };
  grid.ondragend=clearTheaterDrag;
  bindFolderOrderDrag(tree,'theater');
  tree.ondragover=event=>{
    const b=event.target.closest('[data-drop-folder]');
    if(folderOrderDrag||!theater.drag||!b||!event.dataTransfer.types.includes('application/x-gallery-theater'))return;
    event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='move';
    tree.querySelector('.drop-here')?.classList.remove('drop-here');b.classList.add('drop-here');
  };
  tree.ondragleave=e=>{if(!tree.contains(e.relatedTarget))tree.querySelector('.drop-here')?.classList.remove('drop-here');};
  tree.ondrop=async event=>{
    const b=event.target.closest('[data-drop-folder]');
    if(folderOrderDrag||!theater.drag||!b||!event.dataTransfer.types.includes('application/x-gallery-theater'))return;
    event.preventDefault();event.stopPropagation();
    const ids=theater.drag;clearTheaterDrag();
    await moveImagesToFolder(ids,b.dataset.dropFolder);
  };
  $('theaterPrev').onclick=()=>stepTheater(-1);$('theaterNext').onclick=()=>stepTheater(1);
  $('theaterPreview').onkeydown=e=>{
    if(['ArrowRight','ArrowLeft'].includes(e.key)){e.preventDefault();void stepTheater(e.key==='ArrowRight'?1:-1);}
  };
  $('theaterPreview').onclose=()=>{if(!$('theaterPreview').open){theater.zoom=null;$('theaterPicture').removeAttribute('src');}};
  $('theaterClosePreview').onclick=$('theaterPicture').onclick=()=>$('theaterPreview').close();
  $('theaterLoad').onclick=()=>{
    const id=theater.zoom;
    $('theaterPreview').close();dialog.close();
    return activateGalleryImage(id);
  };
}
function bindGalleryOrganizer(){
  bindCharacterStrip();bindTheater();
  sortThumbs=dialogThumbnails($('sortGroups'),$('sortStatus'));
  $('characterSortOrganizerBtn').onclick=openSortOrganizer;
  $('sortScope').onchange=$('sortRefresh').onclick=scanSortGroups;
  const dialog=$('characterSortOrganizerDialog');
  $('sortClose').onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(sortBusy)e.preventDefault();};
  dialog.onclose=()=>{if(!dialog.open){++sortRevision;sortThumbs.clear();sortPreview=[];}};
  $('sortAll').onchange=()=>{
    for(const b of document.querySelectorAll('#sortGroups .sort-card:not(.unknown) .sort-pick'))b.checked=$('sortAll').checked;
    syncOrganizer();
  };
  $('sortApply').onclick=()=>applySortGroups([...$('sortGroups').children].filter(card=>card.querySelector('.sort-pick').checked));
}

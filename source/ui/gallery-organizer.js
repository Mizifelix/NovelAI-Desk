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
const theater={chosen:new Set(),rows:[],visible:[],multiple:false,revision:0,zoom:null,
  cards:[],headers:new Map(),cursor:0,culling:false,rejected:new Set(),visibleRejected:new Set()};
let theaterThumbs;
function selectedGalleryRows(rows,selection){
  const picked=new Map();
  for(const row of rows)if(selection.has(row.id))picked.set(row.id,row);
  return [...selection].map(id=>picked.get(id));
}
function galleryMangaItems(){
  const inTheater=$('galleryTheaterDialog').open;
  const rows=inTheater?theater.visible:galleryDisplayImages(),selection=inTheater?theater.chosen:batchSelection;
  return selection.size?selectedGalleryRows(rows,selection):rows.slice(0,4);
}
function theaterSyncSelection(){
  const count=theater.chosen.size;
  $('theaterCount').textContent=theater.visible.length+' 张'+(theater.multiple?' · 已选 '+count:'');
  $('theaterSelect').textContent=theater.multiple?'取消多选':'多选';
  $('theaterSelect').setAttribute('aria-pressed',String(theater.multiple));
  $('theaterAll').disabled=!theater.visible.length;
  const compare=$('theaterCompareBtn');
  compare.disabled=theater.multiple?count!==2:theater.visible.length<2;
  compare.title=theater.multiple?'按点选顺序比较两张图':'对比当前图和下一张';
  $('theaterMangaBtn').disabled=!theater.visible.length;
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
async function syncTheaterFavorite(id,result){
  const current=theater.rows.find(r=>r.id===id);
  if(current){
    current.favorite=result.confirmed;
    const button=$('theaterGrid').querySelector('[data-star="'+CSS.escape(id)+'"]');
    if(button)paintTheaterStar(button,result.confirmed);
  }
  if(!result.saved)return;
  if(favoriteOnly)return refreshImages('favorite');
  if(!current||!$('galleryTheaterDialog').open)return;
  if(!theater.culling)return refreshTheater(true);
  // In culling mode a single star need not invalidate every thumbnail.
  const counter=$('theaterQuick').querySelector('[data-name=favorite] small');
  counter.textContent=theater.rows.reduce((n,r)=>n+Number(!!r.favorite),0);
  if(theater.kind==='quick'&&theater.name==='favorite'||
     $('theaterQuickFilters').querySelector('[data-filter=favorite][aria-pressed=true]'))renderTheaterGrid();
}
// Calendar boundaries are local midnights; UTC or fixed 24h increments
// would put some pictures in the wrong group near midnight or DST changes.
function theaterDates(){
  const now=new Date();
  const day=n=>new Date(now.getFullYear(),now.getMonth(),now.getDate()-n).getTime()/1000;
  return {today:day(0),tomorrow:day(-1),yesterday:day(1),week:day((now.getDay()+6)%7),last7:day(6)};
}
function theaterMatches(row,filter,orientation,dates){
  if(filter==='favorite'&&!row.favorite||filter==='uncategorized'&&row.folder)return false;
  if(filter==='today'||filter==='week'){
    if(!(row.created>=(filter==='today'?dates.today:dates.last7)&&row.created<dates.tomorrow))return false;
  }
  if(orientation==='all')return true;
  const {width,height}=row;
  return width>0&&height>0&&orientation===(width>height?'landscape':width<height?'portrait':'square');
}
function groupTheaterByDate(dates){
  const groups={'今天':[],'昨天':[],'本周':[],'更早':[]};
  for(const row of theater.visible){
    groups[row.created>=dates.today?'今天':row.created>=dates.yesterday?'昨天':row.created>=dates.week?'本周':'更早'].push(row);
  }
  theater.visible=[];
  for(const [label,rows] of Object.entries(groups)){
    if(!rows.length)continue;
    const head=document.createElement('header');head.className='theater-date-header';
    head.innerHTML='<strong></strong><button class="quiet">全选本组</button>';
    head.firstChild.textContent=label+' · '+rows.length+' 张';
    head.lastChild.onclick=()=>{
      theater.multiple=true;
      for(const row of rows)theater.chosen.add(row.id);
      theaterSyncSelection();
    };
    theater.headers.set(theater.visible.length,head);
    for(const row of rows)theater.visible.push(row);
  }
}
function appendTheaterCards(){
  const fragment=document.createDocumentFragment(),start=theater.cards.length;
  for(const row of theater.visible.slice(start,start+96)){
    const index=theater.cards.length,head=theater.headers.get(index);
    if(head)fragment.append(head);
    const card=document.createElement('article');card.className='theater-card';
    card.innerHTML='<button class="theater-image" draggable="true"><img alt="" draggable="false"><strong></strong><span><small></small><small></small></span></button><button class="theater-star"></button><b class="theater-reject">待清</b>';
    const [b,star]=card.children;
    card.classList.toggle('rejected',theater.rejected.has(row.id));
    b.dataset.index=index;
    if(index===theater.cursor)b.setAttribute('aria-current','true');
    b.dataset.viewImage=row.id;b.title=row.title+' · '+folderLabel(row.folder);
    b.setAttribute('aria-pressed',String(theater.chosen.has(row.id)));
    b.querySelector('strong').textContent=row.title;
    const [names,family]=b.querySelectorAll('small');
    names.textContent=names.title=row.character_names.join('、')||folderLabel(row.folder);
    names.dataset.folderLocation=row.folder;
    family.textContent=imageLineageLabel(row.lineage);
    star.dataset.star=row.id;paintTheaterStar(star,row.favorite);
    theater.cards.push(b);fragment.append(card);theaterThumbs.observe(b.firstChild,row.id);
  }
  $('theaterGrid').append(fragment);
}
function renderTheaterGrid(reset=false){
  const {kind,name,rows}=theater,grid=$('theaterGrid'),tasks=galleryTaskImageIds();
  const query=$('theaterSearch').value.trim().toLowerCase(),order=$('theaterSort').value;
  const filters=$('theaterQuickFilters'),dates=theaterDates();
  const filter=filters.querySelector('[data-filter][aria-pressed=true]').dataset.filter;
  const orientation=filters.querySelector('[data-orientation][aria-pressed=true]').dataset.orientation;
  const current=theater.visible[theater.cursor]?.id;
  for(const b of document.querySelectorAll('.theater-side [data-kind]')){
    b.setAttribute('aria-pressed',String(kind===b.dataset.kind&&name===b.dataset.name));
  }
  theater.visible=rows.filter(r=>{
    if(!theaterMatches(r,filter,orientation,dates))return false;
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
  theater.headers.clear();
  if($('theaterGroupByDate').getAttribute('aria-pressed')==='true')groupTheaterByDate(dates);
  const ids=new Set(theater.visible.map(row=>row.id));
  for(const id of theater.chosen)if(!ids.has(id))theater.chosen.delete(id);
  theater.visibleRejected=new Set([...theater.rejected].filter(id=>ids.has(id)));
  const top=reset?0:grid.scrollTop,keep=reset?0:theater.cards.length;
  const cursor=reset?-1:theater.visible.findIndex(row=>row.id===current);
  theater.cursor=reset?0:cursor>=0?cursor:Math.max(0,Math.min(theater.cursor,ids.size-1));
  theater.cards.length=0;
  theaterThumbs.clear();
  if(!ids.size)grid.innerHTML='<p class="empty-small">没有符合条件的图片</p>';
  else do{appendTheaterCards();}while(theater.cards.length<ids.size&&
    (theater.cards.length<keep||grid.scrollHeight<=grid.clientHeight));
  grid.scrollTop=top;theaterSyncSelection();syncTheaterCull();
}
async function refreshTheater(afterFavorite=false){
  const revision=++theater.revision;
  try{
    const state=await api.gallery_snapshot('',false,null,null,null,imageLineages.version,false,true);
    if(revision!==theater.revision||!$('galleryTheaterDialog').open)return;
    theater.rows=state.images;
    if(theater.rejected.size){
      const ids=new Set(theater.rows.map(row=>row.id));
      for(const id of theater.rejected)if(!ids.has(id))theater.rejected.delete(id);
    }
    renderTheaterNavigation(state);renderTheaterGrid();
  }catch(error){
    if(revision!==theater.revision||!$('galleryTheaterDialog').open)return;
    if(afterFavorite)throw error;
    $('theaterStatus').textContent='画廊读取失败：'+error.message;
  }
}
async function openTheater(){
  theater.kind='quick';theater.name='all';theater.multiple=false;theater.chosen.clear();
  theater.cursor=0;theater.culling=false;theater.rejected.clear();theater.visibleRejected.clear();
  for(const chip of $('theaterQuickFilters').querySelectorAll('button')){
    chip.setAttribute('aria-pressed',String((chip.dataset.filter||chip.dataset.orientation)==='all'));
  }
  syncTheaterCull();
  $('theaterSearch').value='';$('theaterStatus').textContent='';
  $('galleryTheaterDialog').showModal();
  $('theaterCount').textContent='读取图库…';
  await refreshTheater();
}
async function theaterZoom(id){
  closeGalleryFolderMenu();
  const dialog=$('theaterPreview'),index=theater.visible.findIndex(r=>r.id===id);
  theater.zoom=id;
  focusTheaterCard(index,false);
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

// Keep both full-resolution files outside the editor's active draft. Compare
// scene and character tags separately, so a negative tag never cancels a positive.
let imageCompare;
function comparePromptTags(owner,side){
  if(!owner)return [];
  const source=[owner.core?.[side],...activePromptChunks(owner,side).map(chunk=>chunk.text),owner[side]];
  return coreUnits(source.filter(Boolean).join(', ')).map(part=>part.text.trim()).filter(Boolean);
}
function renderComparePrompt(container,source,other){
  const owners=source.composed_manga?[]:[source,...(source.characters||[])];
  const against=other.composed_manga?[]:[other,...(other.characters||[])];
  for(const [i,owner] of owners.entries()){
    for(const side of ['positive','negative']){
      const tags=comparePromptTags(owner,side);
      if(!tags.length)continue;
      const peers=new Map();
      for(const tag of comparePromptTags(against[i],side))peers.set(tag,(peers.get(tag)||0)+1);
      const line=document.createElement('div'),label=document.createElement('b');
      label.textContent=(i?(owner.name||'角色 '+i)+' · ':'')+(side==='positive'?'正面':'负面')+'　';
      line.append(label);
      tags.forEach((tag,index)=>{
        if(index)line.append(', ');
        if(peers.get(tag)){
          line.append(tag);peers.set(tag,peers.get(tag)-1);
        }else{
          const mark=document.createElement('mark');mark.textContent=tag;line.append(mark);
        }
      });
      container.append(line);
    }
  }
  if(!container.childElementCount)container.textContent='无提示词';
}
function paintComparison(){
  const {views,actual,zoom,x,y}=imageCompare;
  for(const view of views){
    const {pane,img}=view,w=img.naturalWidth,h=img.naturalHeight;
    const k=zoom*(actual?1:Math.min(pane.clientWidth/w,pane.clientHeight/h));
    view.width=w*k;view.height=h*k;
    const dx=Math.max(0,(view.width-pane.clientWidth)/2),dy=Math.max(0,(view.height-pane.clientHeight)/2);
    view.x=Math.max(-dx,Math.min(dx,x*view.width));view.y=Math.max(-dy,Math.min(dy,y*view.height));
    img.style.transform='translate(-50%,-50%) translate('+view.x+'px,'+view.y+'px) scale('+k+')';
  }
}
function resetComparison(actual){
  Object.assign(imageCompare,{actual,zoom:1,x:0,y:0,drag:null});
  paintComparison();
}
function bindImageCompare(){
  const dialog=$('imageCompareDialog'),panes=dialog.querySelectorAll('.compare-pane');
  $('compareClose').onclick=()=>dialog.close();
  dialog.onclose=()=>{
    if(dialog.open)return;
    imageCompare=null;
    for(const pane of panes)pane.firstElementChild.removeAttribute('src');
  };
  $('compareActual').onclick=()=>resetComparison(true);
  $('compareFit').onclick=()=>resetComparison(false);
  window.addEventListener('resize',()=>{if(imageCompare?.ready)paintComparison();});
  panes.forEach((pane,i)=>{
    pane.onwheel=e=>{
      e.preventDefault();
      if(!imageCompare?.ready)return;
      const state=imageCompare,view=state.views[i],box=pane.getBoundingClientRect();
      const zoom=Math.max(.1,Math.min(32,state.zoom*(e.deltaY<0?1.2:1/1.2)));
      const ratio=1-state.zoom/zoom;
      state.x=(view.x-(e.clientX-box.left-box.width/2)*ratio)/view.width;
      state.y=(view.y-(e.clientY-box.top-box.height/2)*ratio)/view.height;
      state.zoom=zoom;paintComparison();
    };
    pane.onpointerdown=e=>{
      if(e.button!==0||!imageCompare?.ready)return;
      const view=imageCompare.views[i];
      imageCompare.drag={id:e.pointerId,x:e.clientX-view.x,y:e.clientY-view.y};
      if(e.isTrusted)pane.setPointerCapture(e.pointerId);
    };
    pane.onpointermove=e=>{
      const drag=imageCompare?.drag;
      if(!drag||drag.id!==e.pointerId)return;
      const view=imageCompare.views[i];
      imageCompare.x=(e.clientX-drag.x)/view.width;
      imageCompare.y=(e.clientY-drag.y)/view.height;
      paintComparison();
    };
    pane.onpointerup=pane.onpointercancel=pane.onlostpointercapture=()=>{if(imageCompare)imageCompare.drag=null;};
    const [star,keep]=dialog.querySelectorAll('.compare-info')[i].querySelectorAll('button');
    star.onclick=async()=>{
      const state=imageCompare,{id}=state.rows[i];
      star.disabled=true;
      const result=await toggleGalleryFavorite(state.rows[i]);
      if(state===imageCompare){
        star.disabled=!!result?.confirmed;
        star.setAttribute('aria-pressed',String(star.disabled));
        $('compareStatus').textContent=star.disabled?'已收藏'+(i?'右图':'左图'):'收藏失败，请重试';
      }
      if(result){
        try{await syncTheaterFavorite(id,result);}
        catch(error){$('compareStatus').textContent='收藏已保存，但列表刷新失败：'+error.message;}
      }
    };
    keep.onclick=async()=>{
      if(movingImages||folderOperationBusy||deletingImage)return;
      const state=imageCompare,drop=state.rows[1-i];
      try{
        const deleted=await requestPermanentDelete('image',drop.id,drop.title,keep,state.rows,true);
        if(deleted&&state===imageCompare)dialog.close();
      }catch(error){if(state===imageCompare)$('compareStatus').textContent=error.message;}
    };
  });
}
async function openImageCompare(rows){
  const dialog=$('imageCompareDialog'),status=$('compareStatus');
  if(rows.length!==2||dialog.open)return;
  const views=[...dialog.querySelectorAll('.compare-pane')].map((pane,i)=>({
    pane,img:pane.firstElementChild,info:dialog.querySelectorAll('.compare-info')[i]
  }));
  const state=imageCompare={rows,views,ready:false};
  for(const button of dialog.querySelectorAll('#compareActual,#compareFit,.compare-info button'))button.disabled=true;
  views.forEach(({img,info},i)=>{
    img.removeAttribute('src');img.style.transform='';
    info.firstElementChild.textContent=(i?'B　':'A　')+rows[i].title;
    info.querySelector('.compare-meta').textContent='';
    info.querySelector('.compare-prompts').replaceChildren();
    info.querySelector('button').setAttribute('aria-pressed',String(!!rows[i].favorite));
  });
  status.textContent='正在读取原图…';dialog.showModal();
  try{
    const pair=await Promise.all(rows.map(row=>cachedGalleryImage(row.id)));
    if(state!==imageCompare||!dialog.open)return;
    if(pair.some(image=>image.missing))throw Error('原图缺失，无法对比');
    await Promise.all(views.map(({img},i)=>{img.src=pair[i].image;return img.decode();}));
    if(state!==imageCompare||!dialog.open)return;
    views.forEach(({img,info},i)=>{
      const d=pair[i].snapshot;
      const size=(rows[i].width||d.width||img.naturalWidth)+' × '+(rows[i].height||d.height||img.naturalHeight);
      info.querySelector('.compare-meta').textContent=d.composed_manga?size+' · 本地漫画拼页':
        [size,'模型 '+(d.model||'—'),'步数 '+(d.steps??'—'),'Seed '+(d.seed??'—')].join(' · ');
      renderComparePrompt(info.querySelector('.compare-prompts'),d,pair[1-i].snapshot);
      const [star,keep]=info.querySelectorAll('button');
      star.disabled=!!rows[i].favorite;keep.disabled=false;
    });
    state.ready=true;resetComparison(false);
    $('compareActual').disabled=$('compareFit').disabled=false;
    status.textContent='滚轮同步缩放 · 拖动同步平移 · 高亮仅此图含有的提示词';
  }catch(error){if(state===imageCompare)status.textContent='对比失败：'+error.message;}
}
function clearTheaterDrag(){
  theater.drag=null;
  $('theaterFolders').querySelector('.drop-here')?.classList.remove('drop-here');
}
function focusTheaterCard(index,reveal){
  if(!theater.visible[index])return;
  const {cards}=theater;
  cards[theater.cursor]?.removeAttribute('aria-current');
  theater.cursor=index;
  while(index>=cards.length)appendTheaterCards();
  cards[index].setAttribute('aria-current','true');
  if(reveal){
    cards[index].focus({preventScroll:true});
    cards[index].scrollIntoView({block:'nearest'});
  }
}
function syncTheaterCull(){
  const {culling,rejected,visibleRejected}=theater,count=visibleRejected.size,hidden=rejected.size-count;
  $('theaterCullToggle').setAttribute('aria-pressed',String(culling));
  $('theaterGrid').classList.toggle('culling',culling);
  $('theaterCullBar').hidden=!culling;
  $('theaterCullCount').textContent='已标废 '+count+' 张'+(hidden?' · 筛选外另 '+hidden+' 张不清理':'');
  const button=$('theaterCullDelete');
  if(armedDelete?.button===button&&armedDelete.key!==JSON.stringify(['batch',[...visibleRejected]]))clearArmedDelete();
  if(armedDelete?.button!==button)button.textContent='清理 '+count+' 张废片';
  button.disabled=!count;
}
function theaterCullKey(e){
  if(!theater.culling||e.defaultPrevented||e.isComposing||e.altKey||e.metaKey||e.ctrlKey||
     isTextEntry(e.target)||isTextEntry(document.activeElement)||!$('galleryTheaterDialog').open||
     document.querySelector('dialog[open]:not(#galleryTheaterDialog),:popover-open'))return;
  const {cursor,cards,rejected,visibleRejected}=theater,key=e.key.toLowerCase(),card=cards[cursor];
  if(!card||!['arrowleft','arrowright','f','x','m'].includes(key))return;
  e.preventDefault();clearArmedDelete();
  if(key.startsWith('arrow'))return focusTheaterCard(cursor+(key==='arrowleft'?-1:1),true);
  if(e.repeat)return;
  const id=card.dataset.viewImage;
  if(key==='m')return openMoveDialog([id]);
  if(key==='f')return card.nextElementSibling.click();
  const mark=!rejected.has(id);
  for(const ids of [rejected,visibleRejected])mark?ids.add(id):ids.delete(id);
  card.parentElement.classList.toggle('rejected',mark);
  syncTheaterCull();
}
function bindTheaterReview(){
  const filters=$('theaterQuickFilters'),group=$('theaterGroupByDate');
  filters.onclick=e=>{
    const button=e.target.closest('button');
    if(!button)return;
    if(button===group)group.setAttribute('aria-pressed',String(group.getAttribute('aria-pressed')!=='true'));
    else{
      if(button.getAttribute('aria-pressed')==='true')return;
      for(const chip of button.parentElement.children)chip.setAttribute('aria-pressed',String(chip===button));
    }
    renderTheaterGrid(true);
  };
  $('theaterCullToggle').onclick=()=>{
    theater.culling=!theater.culling;syncTheaterCull();
    if(theater.culling)focusTheaterCard(theater.cursor,true);
  };
  document.addEventListener('keydown',theaterCullKey);
  $('theaterCullDelete').onclick=async e=>{
    if(!theater.visibleRejected.size||movingImages||folderOperationBusy||deletingImage)return;
    try{await requestPermanentDelete('batch',[...theater.visibleRejected],'',e.currentTarget,theater.rows,true);}
    catch(error){$('theaterStatus').textContent=error.message;}
  };
  $('theaterCompareBtn').onclick=()=>{
    const {visible,cursor,multiple,chosen}=theater;
    return openImageCompare(multiple?selectedGalleryRows(visible,chosen):[visible[cursor],visible[(cursor+1)%visible.length]]);
  };
  $('theaterMangaBtn').onclick=()=>openMangaStudio(galleryMangaItems());
}
function bindTheater(){
  const dialog=$('galleryTheaterDialog'),grid=$('theaterGrid'),tree=$('theaterFolders');
  theaterThumbs=dialogThumbnails(grid,$('theaterStatus'));
  bindTheaterReview();bindImageCompare();
  $('galleryTheaterBtn').onclick=openTheater;
  $('theaterBack').onclick=()=>dialog.close();
  dialog.onclose=()=>{
    if(dialog.open)return;
    ++theater.revision;clearTheaterDrag();theaterThumbs.clear();
    theater.culling=false;theater.rejected.clear();theater.visibleRejected.clear();syncTheaterCull();
    theater.cards.length=0;theater.headers.clear();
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
    while(theater.cards.length<theater.visible.length&&grid.scrollHeight<=grid.clientHeight)appendTheaterCards();
  };
  grid.onscroll=()=>{
    if(theater.cards.length<theater.visible.length&&grid.scrollTop+grid.clientHeight>grid.scrollHeight-480)appendTheaterCards();
  };
  grid.onfocusin=e=>{
    const card=e.target.closest('.theater-card')?.firstElementChild;
    if(card)focusTheaterCard(Number(card.dataset.index),false);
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
        await syncTheaterFavorite(id,result);
      }catch(error){
        toast((saved?'收藏已保存，但列表刷新失败：':'收藏写入失败：')+(error.message||String(error)),true);
      }finally{
        if(star.isConnected&&star.dataset.star===id)star.disabled=false;
      }
    }else if(b){
      const id=b.dataset.viewImage;
      focusTheaterCard(Number(b.dataset.index),theater.culling);
      if(theater.culling&&!theater.multiple&&e.detail<2)return;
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

'use strict';
let galleryLineage=null,imageLineages={images:[],families:[],nodes:[]},lineageEditIds=[],lineageEditParent='',lineageSaving=false,lineageEditContext=null;
function imageLineageLabel(item){return item.generation===0?'母图':item.generation===1?'子图':'第 '+item.generation+' 代子图';}
function imageLineageBadge(image){
  const item=image.lineage,label=imageLineageLabel(item);
  const note=item.parent_id&&!item.parent_present?' · 上级已删除':item.root_present===false?' · 母图已删除':'';
  return '<i class="thumb-lineage" title="'+escapeHTML(label+note)+'">'+label+'</i>';
}
let lineageIndex=null,lineagePickerVersion=null;
function lineageCatalogIndex(){
  const version=imageLineages.version??imageLineages;
  if(lineageIndex?.version!==version){
    lineageIndex={version,images:new Map(imageLineages.images.map(item=>[item.id,item])),
      families:new Map(imageLineages.families.map(item=>[item.id,item]))};
    lineageBrowserSignature='';
  }
  return lineageIndex;
}
function pruneDeletedLineages(ids){
  // Update only the touched counts while the authoritative catalog is in flight.
  const index=lineageCatalogIndex();
  for(const id of ids){
    lineageThumbCache.delete(id);lineageThumbPending.delete(id);
    const member=index.images.get(id);
    index.images.delete(id);
    const family=index.families.get(member?.root_id);
    if(!family)continue;
    if(family.count===1)index.families.delete(family.id);
    else index.families.set(family.id,{...family,count:family.count-1});
  }
  lineagePickerVersion=null;
}
function applyGalleryLineages(state){
  if(!state||state.version<imageLineages.version)return;
  imageLineages=state;
  const index=lineageCatalogIndex();
  for(const image of images){
    const item=index.images.get(image.id),old=image.lineage;
    if(!item)continue;
    image.lineage=item;
    if(old?.generation!==item.generation||old?.parent_present!==item.parent_present||old?.root_present!==item.root_present)
      patchGalleryCard(image);
  }
  renderImageLineageControls();
}
function renderImageLineageControls(){
  const picker=$('galleryLineage'),value=galleryLineage||'',index=lineageCatalogIndex();
  if(lineagePickerVersion!==index.version||picker.dataset.filter!==value){
    const options=document.createDocumentFragment();
    options.append(new Option('全部图片',''),new Option('仅母图','@roots'));
    for(const family of index.families.values()){
      if(family.count>1||family.id===value)options.append(new Option(family.title+' · '+family.count+' 张',family.id));
    }
    if(value&&value!=='@roots'&&!index.families.has(value))options.append(new Option('该系暂无图片',value));
    picker.replaceChildren(options);picker.value=value;picker.dataset.filter=value;
    lineagePickerVersion=index.version;
  }
  const present=selected&&index.images.has(selected.id);
  $('showImageLineage').disabled=!present;
  $('manageImageLineage').disabled=lineageSaving||(!batchSelection.size&&!present);
  if(lineageBrowserOpen)renderLineageBrowser();
}
async function browseImageLineage(root){
  // A quick family view spans folders; normal folder browsing resets this filter.
  galleryLineage=root;galleryFolder=null;galleryCharacter=null;favoriteOnly=false;$('imageSearch').value='';
  $('favoriteFilter').textContent='☆';
  clearGalleryDrag();
  const serial=++galleryBrowseSerial,write=()=>api.set_gallery_folder(null);
  galleryFolderSave=galleryFolderSave.then(write,write);await galleryFolderSave;
  if(serial===galleryBrowseSerial)await refreshImages('view');
}
function renderLineageParents(){
  const query=$('lineageParentSearch').value.trim().toLocaleLowerCase(),picker=$('lineageParent');
  const excluded=new Set(lineageEditIds),index=lineageCatalogIndex(),options=document.createDocumentFragment();
  options.append(new Option('独立母图',''));
  for(const item of index.images.values()){
    if(excluded.has(item.id))continue;
    if(query&&!item.display_name.toLocaleLowerCase().includes(query)&&!item.title.toLocaleLowerCase().includes(query)&&item.id!==lineageEditParent)continue;
    options.append(new Option(item.display_name+' · '+imageLineageLabel(item)+' · '+item.id.slice(0,8),item.id));
  }
  if(lineageEditParent&&!index.images.has(lineageEditParent)){
    const missing=new Option('上级已删除 · 请选择新归属',lineageEditParent);missing.disabled=true;options.append(missing);
  }
  picker.replaceChildren(options);
  picker.value=lineageEditParent;
}
function renderLineageTree(root){
  const family=lineageCatalogIndex().families.get(root),tree=$('imageLineageTree');
  tree.replaceChildren();
  if(!family)return;
  if(!family.present){const note=document.createElement('div');note.className='subtle';note.textContent='母图已删除 · 子系保留';tree.append(note);}
  const members=imageLineages.images.filter(item=>item.root_id===root),byParent=new Map();
  for(const item of members){const key=item.parent_present?item.parent_id:null;if(!byParent.has(key))byParent.set(key,[]);byParent.get(key).push(item);}
  const pending=[...(byParent.get(null)||[])].reverse();
  while(pending.length){
    const item=pending.pop(),button=document.createElement('button');button.type='button';button.className='quiet lineage-node';
    button.style.paddingInlineStart=(10+Math.min(item.generation,6)*14)+'px';
    button.textContent=imageLineageLabel(item)+' · '+item.display_name+(item.parent_id&&!item.parent_present?' · 上级已删除':'');
    button.dataset.lineageImage=item.id;tree.append(button);
    pending.push(...[...(byParent.get(item.id)||[])].reverse());
  }
}
async function openImageLineage(ids=null){
  if(lineageSaving)return;
  lineageEditIds=ids===null?(batchSelection.size?[...batchSelection]:[selected.id]):ids.slice();
  lineageEditContext={open:lineageBrowserOpen,epoch:lineageBrowserEpoch};
  applyGalleryLineages(await api.image_lineages(imageLineages.version));
  const target=lineageCatalogIndex().images.get(lineageEditIds[0]);
  if(!target){toast('所选图片已删除，请重新选择',true);return;}
  lineageEditParent=lineageEditIds.length===1?(target.parent_id||''):'';
  $('lineageBranchNameRow').hidden=lineageEditIds.length!==1;
  $('lineageBranchName').value=lineageEditIds.length===1?target.label:'';
  $('lineageParentSearch').value='';$('lineageEditCount').textContent='归类 '+lineageEditIds.length+' 张图片';
  $('lineageEditStatus').textContent='';renderLineageParents();renderLineageTree(target.root_id);
  $('imageLineageDialog').showModal();
}
async function saveImageLineage(){
  if(lineageSaving)return;
  const ids=lineageEditIds.slice(),parent=lineageEditParent||null,name=ids.length===1?$('lineageBranchName').value:null,context=lineageEditContext;
  lineageSaving=true;$('lineageSave').disabled=true;$('lineageParent').disabled=true;
  $('lineageEditStatus').textContent='';
  try{
    applyGalleryLineages(await api.save_image_lineage_settings(ids,parent,name));
    $('imageLineageDialog').close();
    const root=lineageCatalogIndex().images.get(ids[0]).root_id;
    if(context.open){
      if(lineageBrowserOpen&&context.epoch===lineageBrowserEpoch)openLineageBranch(ids[0]);
      else if(lineageBrowserOpen)renderLineageBrowser(true);
      renderImageLineageControls();
    }else await browseImageLineage(root);
    toast('谱系设置已保存');
  }catch(error){$('lineageEditStatus').textContent=error.message||String(error);toast(error.message||String(error),true);}
  finally{lineageSaving=false;$('lineageSave').disabled=false;$('lineageParent').disabled=false;renderImageLineageControls();}
}
function bindImageLineage(){
  $('galleryLineage').onchange=()=>browseImageLineage($('galleryLineage').value||null);
  $('showImageLineage').onclick=()=>openLineageBrowser(lineageCatalogIndex().images.get(selected.id).root_id);
  $('manageImageLineage').onclick=()=>openImageLineage();
  let parentSearchTimer;
  $('lineageParentSearch').oninput=()=>{
    clearTimeout(parentSearchTimer);
    parentSearchTimer=setTimeout(renderLineageParents,120);
  };
  $('imageLineageDialog').addEventListener('close',()=>clearTimeout(parentSearchTimer));
  $('lineageParent').onchange=()=>{lineageEditParent=$('lineageParent').value;};
  $('lineageSave').onclick=saveImageLineage;
  $('imageLineageTree').onclick=async event=>{
    const node=event.target.closest('[data-lineage-image]');if(!node||lineageSaving)return;
    $('imageLineageDialog').close();await activateGalleryImage(node.dataset.lineageImage);
  };
  bindLineageBrowser();
}

let lineageBrowserOpen=false,lineageBrowserFocus=null,lineageBrowserScope='direct',lineageBrowserEpoch=0,lineageBrowserLoad=0,lineageBrowserSignature='';
let lineageRootQuery='',lineageBranchQuery='',lineageThumbObserver=null,lineageThumbLoading=false,lineageSearchTimer;
const lineageCollapsedBranches=new Set(),lineageThumbCache=new Map(),lineageThumbPending=new Set(),lineageThumbTargets=new Map();
function lineageBrowserIndex(){
  const index=lineageCatalogIndex();
  if(index.tree)return index.tree;
  const nodes=new Map(imageLineages.nodes.map(node=>[node.id,node])),children=new Map(),counts=new Map(),texts=new Map();
  for(const node of nodes.values()){
    if(!children.has(node.parent_id))children.set(node.parent_id,[]);
    children.get(node.parent_id).push(node);counts.set(node.id,0);
    texts.set(node.id,(node.display_name+' '+node.title).toLocaleLowerCase());
  }
  for(const list of children.values())list.sort((a,b)=>b.created-a.created||a.id.localeCompare(b.id));
  for(const node of [...nodes.values()].sort((a,b)=>b.generation-a.generation)){
    if(node.parent_id!==null)counts.set(node.parent_id,counts.get(node.parent_id)+counts.get(node.id)+(node.present?1:0));
  }
  index.tree={nodes,children,counts,texts};
  return index.tree;
}
function setLineageBrowserVisible(open){
  lineageBrowserOpen=open;document.body.classList.toggle('lineage-view',open);
  $('lineageWorkspace').hidden=!open;document.querySelector('.workspace').inert=open;
  for(const [id,active] of [['lineageEditorTab',!open],['lineageBrowseTab',open]]){
    $(id).classList.toggle('active',active);$(id).setAttribute('aria-pressed',String(active));
  }
}
function showLineageEditor(){
  if(!lineageBrowserOpen)return;
  ++lineageBrowserEpoch;++lineageBrowserLoad;setLineageBrowserVisible(false);lineageThumbObserver.disconnect();
  $('lineageBrowserStatus').textContent='';
  clearTimeout(lineageSearchTimer);lineageThumbPending.clear();lineageThumbTargets.clear();
}
async function openLineageBrowser(root=null){
  ++lineageBrowserEpoch;
  lineageBrowserFocus=root;lineageBrowserScope='direct';lineageBranchQuery='';
  setLineageBrowserVisible(true);
  renderLineageBrowser(true);
  return refreshLineageBrowserCatalog();
}
async function refreshLineageBrowserCatalog(){
  const load=++lineageBrowserLoad;$('lineageBrowserStatus').textContent='正在读取谱系…';
  try{
    const catalog=await api.image_lineages(imageLineages.version);
    if(load!==lineageBrowserLoad||!lineageBrowserOpen)return;
    $('lineageBrowserStatus').textContent='';
    applyGalleryLineages(catalog);
  }catch(error){if(load===lineageBrowserLoad&&lineageBrowserOpen)$('lineageBrowserStatus').textContent=error.message||String(error);}
}
function openLineageBranch(id){
  ++lineageBrowserEpoch;
  lineageBrowserFocus=id;lineageBrowserScope='direct';lineageBranchQuery='';
  const {nodes}=lineageBrowserIndex();let node=nodes.get(id);
  while(node){lineageCollapsedBranches.delete(node.id);node=nodes.get(node.parent_id);}
  $('lineageBrowserScroll').scrollTop=0;renderLineageBrowser(true);
}
function lineageThumbMarkup(node){
  if(!node.present)return '<span class="lineage-picture missing">图片已删除</span>';
  const cached=lineageThumbCache.get(node.id),loaded=typeof cached==='string';
  return '<span class="lineage-picture '+(cached===null?'missing':'')+'"><img alt="'+escapeHTML(node.title)+'" data-lineage-thumb="'+escapeHTML(node.id)+'"'+(loaded?' src="'+cached+'"':'')+'><span class="lineage-picture-state">'+(cached===null?'缩略图缺失':'载入预览…')+'</span></span>';
}
function lineageCardMarkup(node,index){
  const direct=(index.children.get(node.id)||[]).filter(item=>item.present).length;
  return '<button class="lineage-picture-card" data-lineage-enter="'+escapeHTML(node.id)+'">'+lineageThumbMarkup(node)+'<strong title="'+escapeHTML(node.display_name)+'">'+escapeHTML(node.display_name)+'</strong><span>'+imageLineageLabel(node)+' · 直接子图 '+direct+' · 后代 '+index.counts.get(node.id)+'</span></button>';
}
function lineageDescendants(id,children){
  const result=[],pending=[...(children.get(id)||[])].reverse();
  while(pending.length){const node=pending.pop();result.push(node);pending.push(...[...(children.get(node.id)||[])].reverse());}
  return result;
}
function renderLineageBrowser(force=false){
  if(!lineageBrowserOpen)return;
  const index=lineageBrowserIndex();
  const signature=JSON.stringify([lineageBrowserFocus,lineageBrowserScope,lineageRootQuery,lineageBranchQuery,$('lineageFamilyFilter').value,[...lineageCollapsedBranches]]);
  if(!force&&signature===lineageBrowserSignature)return;
  lineageBrowserSignature=signature;
  const content=$('lineageBrowserContent'),scroll=$('lineageBrowserScroll'),top=scroll.scrollTop;
  const active=document.activeElement,region=active.closest('#lineageBrowserContent,#lineageBranchTree,#lineageBreadcrumbs');
  const focusAttribute=active.getAttributeNames().find(name=>name.startsWith('data-lineage-'));
  const focusSelector=region&&focusAttribute?'#'+region.id+' ['+focusAttribute+'="'+CSS.escape(active.getAttribute(focusAttribute))+'"]':null;
  if(lineageBrowserFocus!==null&&!index.nodes.has(lineageBrowserFocus))lineageBrowserFocus=null;
  const focus=index.nodes.get(lineageBrowserFocus),home=!focus;
  $('lineageBrowserBody').classList.toggle('at-home',home);$('lineageBranchRail').hidden=home;$('lineageFamilyFilter').hidden=!home;
  $('lineageBrowserSearch').placeholder=home?'搜索母系或分支名称':'搜索当前分支的后代';
  $('lineageBrowserSearch').value=home?lineageRootQuery:lineageBranchQuery;
  let crumbs='<button data-lineage-home>全部母系</button>';
  if(home){
    const query=lineageRootQuery.trim().toLocaleLowerCase(),matches=new Set();
    if(query)for(const node of index.nodes.values())if(index.texts.get(node.id).includes(query))matches.add(node.root_id);
    const families=imageLineages.families.filter(family=>(!query||matches.has(family.id))&&($('lineageFamilyFilter').value!=='branched'||index.counts.get(family.id)>0));
    $('lineageBrowserCount').textContent=families.length+' 个母系 · '+imageLineages.images.length+' 张图片';
    content.innerHTML=families.length?'<div class="lineage-picture-grid">'+families.map(family=>lineageCardMarkup(index.nodes.get(family.id),index)).join('')+'</div>':'<div class="lineage-empty">没有匹配的母系</div>';
    $('lineageBranchTree').replaceChildren();
  }else{
    const path=[];let ancestor=focus;
    while(ancestor){path.unshift(ancestor);ancestor=index.nodes.get(ancestor.parent_id);}
    crumbs+=path.map(node=>'<span aria-hidden="true">›</span><button data-lineage-enter="'+escapeHTML(node.id)+'"'+(node.id===focus.id?' aria-current="page"':'')+'>'+escapeHTML(node.display_name)+'</button>').join('');
    const query=lineageBranchQuery.trim().toLocaleLowerCase();
    let members=query||lineageBrowserScope==='all'?lineageDescendants(focus.id,index.children):(index.children.get(focus.id)||[]);
    if(query)members=members.filter(node=>index.texts.get(node.id).includes(query));
    $('lineageBrowserCount').textContent='母系 '+index.nodes.get(focus.root_id).display_name;
    content.innerHTML='<section class="lineage-hero">'+lineageThumbMarkup(focus)+'<div><span class="subtle">'+imageLineageLabel(focus)+'</span><h2>'+escapeHTML(focus.display_name)+'</h2><p>'+escapeHTML(focus.title)+'</p><p>直接子图 '+(index.children.get(focus.id)||[]).filter(item=>item.present).length+' · 后代 '+index.counts.get(focus.id)+'</p><div class="lineage-hero-actions"><button class="primary" data-lineage-edit="'+escapeHTML(focus.id)+'"'+(!focus.present?' disabled':'')+'>以此图编辑</button><button class="quiet" data-lineage-settings="'+escapeHTML(focus.id)+'"'+(!focus.present?' disabled':'')+'>分支设置</button>'+(focus.parent_id!==null?'<button class="quiet" data-lineage-enter="'+escapeHTML(focus.parent_id)+'">返回上级</button>':'')+'</div></div></section><div class="lineage-children-heading"><div class="segmented"><button data-lineage-scope="direct" class="'+(lineageBrowserScope==='direct'?'active':'')+'">直接子图</button><button data-lineage-scope="all" class="'+(lineageBrowserScope==='all'?'active':'')+'">全部后代</button></div><span class="subtle">'+(query?'搜索结果 · ':'')+members.filter(item=>item.present).length+' 张</span></div>'+(members.length?'<div class="lineage-picture-grid">'+members.map(node=>lineageCardMarkup(node,index)).join('')+'</div>':'<div class="lineage-empty">'+(query?'没有匹配的后代图片':'此图还没有子图')+'</div>');
    const tree=[],pending=[index.nodes.get(focus.root_id)];
    while(pending.length){
      const node=pending.pop(),children=index.children.get(node.id)||[],collapsed=lineageCollapsedBranches.has(node.id);
      tree.push('<div class="lineage-tree-row '+(node.id===focus.id?'active':'')+'" style="padding-inline-start:'+Math.min(node.generation,8)*12+'px"><button class="lineage-tree-fold" data-lineage-fold="'+escapeHTML(node.id)+'" aria-label="'+(collapsed?'展开':'收起')+'分支" aria-expanded="'+!collapsed+'"'+(!children.length?' disabled':'')+'>'+(children.length?(collapsed?'▸':'▾'):'·')+'</button><button class="lineage-tree-link" data-lineage-enter="'+escapeHTML(node.id)+'" title="'+escapeHTML(node.display_name)+'">'+escapeHTML(node.display_name)+'<small>'+index.counts.get(node.id)+'</small></button></div>');
      if(!collapsed)pending.push(...children.slice().reverse());
    }
    $('lineageBranchTree').innerHTML=tree.join('');
  }
  $('lineageBreadcrumbs').innerHTML=crumbs;scroll.scrollTop=top;observeLineageThumbnails();
  if(focusSelector)document.querySelector(focusSelector)?.focus({preventScroll:true});
}
function paintLineageThumbnail(img,value){
  if(value!==null)img.src=value;
  else{img.parentElement.classList.add('missing');img.nextElementSibling.textContent='缩略图缺失';}
}
async function loadLineageThumbnails(){
  if(lineageThumbLoading)return;
  lineageThumbLoading=true;
  try{
    while(lineageThumbPending.size){
      const ids=[...lineageThumbPending].slice(0,24);
      for(const id of ids){
        lineageThumbPending.delete(id);
        lineageThumbObserver.unobserve(lineageThumbTargets.get(id));
      }
      const values=await api.image_lineage_thumbnails(ids);
      for(const id of ids){
        const img=lineageThumbTargets.get(id);
        if(!img||!lineageCatalogIndex().images.has(id))continue;
        lineageThumbPending.delete(id);lineageThumbObserver.unobserve(img);
        lineageThumbCache.set(id,values[id]);
        if(lineageThumbCache.size>96)lineageThumbCache.delete(lineageThumbCache.keys().next().value);
        paintLineageThumbnail(img,values[id]);
      }
    }
  }catch(error){lineageThumbPending.clear();if(lineageBrowserOpen)$('lineageBrowserStatus').textContent='预览读取失败：'+(error.message||String(error));}
  finally{lineageThumbLoading=false;}
}
function observeLineageThumbnails(){
  lineageThumbObserver.disconnect();lineageThumbTargets.clear();lineageThumbPending.clear();
  for(const img of $('lineageWorkspace').querySelectorAll('[data-lineage-thumb]')){
    const id=img.dataset.lineageThumb;
    lineageThumbTargets.set(id,img);
    if(!lineageThumbCache.has(id))lineageThumbObserver.observe(img);
  }
}
function bindLineageBrowser(){
  lineageThumbObserver=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      const id=target.dataset.lineageThumb;
      if(lineageThumbTargets.get(id)!==target||lineageThumbCache.has(id))continue;
      if(isIntersecting)lineageThumbPending.add(id);else lineageThumbPending.delete(id);
    }
    void loadLineageThumbnails();
  },{root:$('lineageBrowserScroll'),rootMargin:'250px'});
  $('lineageEditorTab').onclick=showLineageEditor;$('lineageReturnEditor').onclick=showLineageEditor;
  $('lineageBrowseTab').onclick=()=>openLineageBrowser();
  $('lineageBrowserRefresh').onclick=()=>{
    for(const [id,value] of lineageThumbCache)if(value===null)lineageThumbCache.delete(id);
    renderLineageBrowser(true);
    return refreshLineageBrowserCatalog();
  };
  $('lineageBrowserSearch').oninput=()=>{
    if(lineageBrowserFocus===null)lineageRootQuery=$('lineageBrowserSearch').value;else lineageBranchQuery=$('lineageBrowserSearch').value;
    clearTimeout(lineageSearchTimer);
    lineageSearchTimer=setTimeout(renderLineageBrowser,120);
  };
  $('lineageFamilyFilter').onchange=()=>renderLineageBrowser();
  $('lineageExpandBranches').onclick=()=>{lineageCollapsedBranches.clear();renderLineageBrowser(true);};
  $('lineageWorkspace').addEventListener('click',async event=>{
    const button=event.target.closest('button');if(!button||button.disabled)return;
    if(button.hasAttribute('data-lineage-home')){++lineageBrowserEpoch;lineageBrowserFocus=null;$('lineageBrowserScroll').scrollTop=0;renderLineageBrowser(true);}
    else if(button.hasAttribute('data-lineage-enter'))openLineageBranch(button.dataset.lineageEnter);
    else if(button.hasAttribute('data-lineage-edit'))await activateGalleryImage(button.dataset.lineageEdit);
    else if(button.hasAttribute('data-lineage-settings'))await openImageLineage([button.dataset.lineageSettings]);
    else if(button.hasAttribute('data-lineage-scope')){lineageBrowserScope=button.dataset.lineageScope;lineageBranchQuery='';renderLineageBrowser(true);}
    else if(button.hasAttribute('data-lineage-fold')){const id=button.dataset.lineageFold;if(lineageCollapsedBranches.has(id))lineageCollapsedBranches.delete(id);else lineageCollapsedBranches.add(id);renderLineageBrowser(true);}
  });
}

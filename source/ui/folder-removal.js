let galleryFolderPreferences={pinned:[],sort:'count',stay:true};
let folderPreferenceSave=Promise.resolve(),archiveFolderSave=Promise.resolve();
let recentMoveTargets=[],folderOperationBusy=false,folderManagementAction=null,folderInlineEdit=null;

function folderLabel(name,indented=false){
  if(!name)return '未分类';
  const parts=name.split('/');
  return parts.length===1?name:indented?'　└ '+parts[1]:parts.join(' / ');
}
// A blank path opens images/. Undefined means this isn't a physical folder.
function galleryFolderLocation(target){
  if(target.closest('#galleryFolderBrowse,#galleryBrowseFolders,#galleryFolderContextBar,#openGalleryFolder'))return galleryFolder??'';
  if(target.closest('#previewFolderBtn'))return selected?.folder;
  if(target.closest('#workflowFolder'))return workflow?.folder;
  if(target.closest('#folderManageText'))return folderManagementAction?.name??undefined;
  if(target.closest('#removeFolderText'))return removeFolderTarget;
  const option=target.closest('option');
  const dropdown=target.closest('#archiveFolder,#folderMergeTarget');
  if(dropdown&&(option||dropdown).value)return JSON.parse((option||dropdown).value)??undefined;
  const parent=target.closest('#folderParent,#folderRenameParent');
  if(parent)return (option||parent).value;
  return target.closest('[data-folder-location]')?.dataset.folderLocation;
}
function galleryMenuImage(target){
  if(target.matches('#mainImage,#imageStage')||target.closest('#imageEmpty'))return selected;
  // The zoom image itself has pointer-events:none so panning hits its viewport.
  if(target.closest('#previewViewport'))target=$('previewImage');
  const card=target.closest('.theater-card');
  if(card||target.id==='theaterPicture'){
    const id=card?card.querySelector('[data-view-image]').dataset.viewImage:theater.zoom;
    return theater.visible.find(row=>row.id===id);
  }
  const thumb=target.closest('.thumb-item');
  if(thumb&&!thumb.dataset.previewImage)return galleryCards.get(thumb.querySelector('[data-image]').dataset.image).image;
  // Use the displayed frame's ID, not the draft (preview decoding may still be pending).
  const data=target.closest('[data-gallery-id],[data-preview-image],[data-workspace-image],[data-continuous-result-id],'+
    'img[data-trial],img[data-thumb],[data-lineage-thumb],.lineage-picture-card,[data-lineage-image]')?.dataset;
  if(!data)return;
  const id=data.galleryId||data.previewImage||data.workspaceImage||data.continuousResultId||
    data.trial||data.thumb||data.lineageThumb||data.lineageEnter||data.lineageImage;
  if(id)return selected?.id===id?selected:galleryCards.get(id)?.image||{id};
}
function closeGalleryFolderMenu(){
  const menu=$('galleryFolderMenu');
  if(menu.matches(':popover-open'))menu.hidePopover();
}
function bindPreciseReferenceDrops(){
  const favorites=$('preciseReferenceFavoritesView');
  const targets=[$('preciseReferenceQuickBtn'),$('preciseReferenceDropZone'),favorites];
  const source=event=>[GALLERY_DRAG_MIME,ARTIST_DRAG_MIME,'Files'].find(type=>event.dataTransfer.types.includes(type));
  // 路过 AI 助手时图库会暂时清除移动标记；留住本次拖动的有序选区。
  let gallerySource,mainImageId;
  document.addEventListener('dragstart',event=>{
    gallerySource=galleryDrag;
    mainImageId=event.target===$('mainImage')&&!event.defaultPrevented?selected.id:null;
  });
  document.addEventListener('dragend',()=>{
    gallerySource=null;mainImageId=null;
    for(const target of targets)target.classList.remove('is-dragover');
  },true);
  for(const target of targets){
    for(const type of ['dragenter','dragover'])target.addEventListener(type,event=>{
      if(!source(event))return;
      event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='copy';
      $('imageStage').classList.remove('dragover');target.classList.add('is-dragover');
    });
    target.addEventListener('dragleave',event=>{
      if(!target.contains(event.relatedTarget))target.classList.remove('is-dragover');
    });
    target.addEventListener('drop',event=>{
      const kind=source(event);if(!kind)return;
      event.preventDefault();event.stopPropagation();
      $('imageStage').classList.remove('dragover');target.classList.remove('is-dragover');
      if(kind==='Files'){
        const files=[...event.dataTransfer.files];
        return target===favorites?favoriteReferenceFiles(files):addPreciseReferenceFiles(files);
      }
      const data=event.dataTransfer.getData(kind);
      if(kind===ARTIST_DRAG_MIME){
        const artist=artistGalleryDrag;
        clearArtistGalleryDrag();
        if(artist?.id!==data)return toast('画师串已变化，请重新拖入',true);
        if(!artist.hasExample)return toast('这个画师串没有例图',true);
        if(target===favorites)return api.artist_style_example(data).then(src=>changeReferenceFavorites(async()=>
          (await api.favorite_precise_reference_from_bytes('画师例图',src.split(',')[1])).favorites,'已收藏画师例图'));
        return addPreciseReferenceArtist(data);
      }
      const drag=galleryDrag||gallerySource,ids=drag?drag.moveIds:[mainImageId];
      gallerySource=null;mainImageId=null;
      if(drag){clearGalleryDrag();galleryIgnoreClickUntil=performance.now()+300;}
      if((!drag&&(selected?.id!==ids[0]||selected.missing))||data!==galleryDragData(ids))return toast('图片已变化，请重新拖入',true);
      return target===favorites?favoriteReferenceImages(ids):addPreciseReferenceImages(ids);
    });
  }
  // 图片优先交给当前栏目，文本与输入框粘贴仍沿用原路径。
  document.addEventListener('paste',event=>{
    if(!$('preciseReferencePanel').open||preciseReferenceInputBlocked(event))return;
    const files=[...event.clipboardData.files].filter(file=>file.type.startsWith('image/'));
    if(!files.length)return;
    event.preventDefault();event.stopImmediatePropagation();
    return favorites.hidden?addPreciseReferenceFiles(files):favoriteReferenceFiles(files);
  },true);
}
function bindGalleryFolderMenu(){
  bindPreciseReferenceDrops();
  const menu=$('galleryFolderMenu'),label=$('galleryFolderTarget'),open=$('openFolderLocation');
  const locate=$('locateFolderImage'),notice=$('galleryFolderNotice');
  const reference=$('setPreciseReferenceImage'),favoriteReference=$('favoritePreciseReferenceImage');
  let returnFocus,serial=0;
  menu.addEventListener('toggle',event=>{
    if(event.newState==='closed'&&menu.parentElement!==document.body)document.body.append(menu);
  });
  document.addEventListener('contextmenu',async event=>{
    closeGalleryFolderMenu();
    const target=event.target;
    if(target.closest('input,textarea,[contenteditable]')||galleryDrag||theater.drag||artistGalleryDrag||previewDrag)return;
    // An explicit folder chip wins over its surrounding image; empty grids come last.
    let folder=galleryFolderLocation(target);
    const image=folder===undefined?galleryMenuImage(target):null;
    if(image)folder=image.folder;
    else if(folder===undefined){
      if(target.closest('#gallery'))folder=galleryFolder??'';
      else if(target.closest('#theaterGrid'))folder=theater.kind==='folder'?theater.name:'';
      else return;
    }
    event.preventDefault();
    const ticket=++serial,id=image?.id;
    const active=()=>ticket===serial&&menu.matches(':popover-open');
    returnFocus=target.closest('button,select,[tabindex]')||document.activeElement;
    // The browser panel must count the menu as inside; modal dialogs make the body inert.
    const host=target.closest('dialog[open],#galleryBrowseDialog')||document.body;
    host.append(menu);
    const position=()=>{
      menu.style.left=Math.max(6,Math.min(event.clientX,innerWidth-menu.offsetWidth-6))+'px';
      menu.style.top=Math.max(6,Math.min(event.clientY,innerHeight-menu.offsetHeight-6))+'px';
    };
    const showFolder=()=>{
      open.disabled=folder===undefined;
      label.textContent=label.title=open.disabled?'正在读取所属文件夹…':folder?
        (image?'所属文件夹 · ':'')+folderLabel(folder):'图库根目录 · images';
    };
    showFolder();
    locate.hidden=!image;
    locate.disabled=!id||image.missing;
    reference.hidden=favoriteReference.hidden=!id;
    reference.disabled=favoriteReference.disabled=locate.disabled;
    favoriteReference.onclick=()=>{
      closeGalleryFolderMenu();
      return favoriteReferenceImages([id]);
    };
    reference.onclick=()=>{
      closeGalleryFolderMenu();
      return addPreciseReferenceImages([id],false);
    };
    // Bind every tool (including Director Tools) to the displayed frame, not the selected draft.
    for(const button of menu.querySelectorAll('[data-image-tool]')){
      button.hidden=!id;
      button.disabled=locate.disabled;
      button.onclick=()=>{
        closeGalleryFolderMenu();
        if(host===$('galleryBrowseDialog'))closeGalleryBrowse();
        else if(host!==document.body)host.close();
        if(host===$('theaterPreview'))$('galleryTheaterDialog').close();
        return openImageTool(id,button.dataset.imageTool);
      };
    }
    notice.textContent=image&&locate.disabled?'原图暂不可用，可直接打开所在文件夹。':'';
    locate.onclick=async()=>{
      locate.disabled=true;
      try{
        await api.locate_image(id);
        if(active())closeGalleryFolderMenu();
      }catch(error){
        if(!active())return;
        notice.textContent=error.message;
        position();open.focus({preventScroll:true});
      }
    };
    open.onclick=async()=>{
      closeGalleryFolderMenu();
      try{await api.open_folder(folder);}
      catch(error){toast(error.message,true);}
    };
    menu.showPopover();
    position();
    (locate.disabled?open:locate).focus({preventScroll:true});
    // Results and task tabs may be outside the filtered/paged gallery.
    if(folder===undefined){
      try{
        folder=await api.image_folder(id);
        if(!active())return;
        showFolder();
      }catch(error){
        if(!active())return;
        label.textContent=label.title=error.message;
      }
      position();
    }
  });
  document.addEventListener('click',event=>{if(!menu.contains(event.target))closeGalleryFolderMenu();},true);
  window.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||event.isComposing||!menu.matches(':popover-open'))return;
    event.preventDefault();event.stopImmediatePropagation();closeGalleryFolderMenu();
    returnFocus.focus({preventScroll:true});
  },true);
  window.addEventListener('scroll',closeGalleryFolderMenu,true);
  window.addEventListener('wheel',closeGalleryFolderMenu,{capture:true,passive:true});
  window.addEventListener('resize',closeGalleryFolderMenu);
  window.addEventListener('blur',closeGalleryFolderMenu);
  document.addEventListener('close',closeGalleryFolderMenu,true);
}
async function cleanupImageSidecars(){
  if(folderOperationBusy||movingImages||deletingImage)return;
  const button=$('cleanupImageSidecars');
  folderOperationBusy=button.disabled=true;
  button.textContent='正在核验 PNG…';
  try{
    await flushPendingImageDraft();
    const {checked,rewritten,removed,bytes_freed,skipped,errors}=await api.cleanup_redundant_image_sidecars();
    const summary=`检查 ${checked} 张，补写 PNG ${rewritten} 张，清理 JSON ${removed} 个，释放 ${bytes_freed.toLocaleString('zh-CN')} 字节，跳过 ${skipped} 张。`;
    button.title=summary+(errors.length?'首个原因：'+errors[0]:'');
    toast(button.title,skipped>0);
  }catch(error){toast('图库清理失败：'+error.message,true);}
  finally{
    folderOperationBusy=button.disabled=false;
    button.textContent='清理图库多余 JSON';
    renderGalleryNavigation();
  }
}
function hierarchicalFolders(items,compare){
  const roots=items.filter(item=>!item.name.includes('/')).sort(compare);
  return roots.flatMap(root=>[root,...items.filter(item=>item.name.startsWith(root.name+'/')).sort(compare)]);
}
function sortedGalleryFolders(source=folders){
  const pins=galleryFolderPreferences.pinned;
  const compare=(a,b)=>{
    if(a.name==='')return b.name===''?0:-1;if(b.name==='')return 1;
    const pinned=Number(pins.includes(b.name))-Number(pins.includes(a.name));
    return pinned||(galleryFolderPreferences.sort==='count'?b.count-a.count:0)||a.name.localeCompare(b.name,'zh-CN',{numeric:true});
  };
  return hierarchicalFolders(source,compare);
}
// Extend the existing browser renderer without changing the shared layout module.
function bindFolderHierarchy(){
const renderFlatGalleryBrowseList=renderGalleryBrowseList;
renderGalleryBrowseList=function(){
  clearArmedDelete('folder');
  if(folderInlineEdit)return;
  renderFlatGalleryBrowseList();
  if(galleryBrowseKind!=='folder')return;
  for(const button of $('galleryBrowseList').querySelectorAll('[data-value]')){
    const name=JSON.parse(button.dataset.value);
    if(name===null)continue;
    const label=button.querySelector('span');
    label.textContent=(galleryFolderPreferences.pinned.includes(name)?'★ ':'')+folderLabel(name, true);
    label.title=folderLabel(name);button.classList.toggle('folder-child-option',name.includes('/'));
    if(galleryBrowseManaging&&name){
      label.classList.add('folder-inline-label');label.title='点击改名 · '+folderLabel(name);
      label.onclick=event=>{event.preventDefault();event.stopPropagation();beginFolderInlineEdit(button,name);};
    }
  }
};
}
function beginFolderInlineEdit(button,name){
  if(folderOperationBusy||movingImages||folderInlineEdit)return;
  const original=name.split('/').at(-1),input=document.createElement('input');
  input.className='folder-inline-name';input.value=original;input.maxLength=64;input.autocomplete='off';
  input.setAttribute('aria-label','文件夹名称');button.querySelector('span').replaceWith(input);
  folderInlineEdit=input;let finished=false;
  input.onclick=event=>{event.preventDefault();event.stopPropagation();};
  const finish=async cancel=>{
    if(finished)return;finished=true;
    const value=input.value.trim();
    if(cancel||!value||value===original){folderInlineEdit=null;renderGalleryBrowseList();return;}
    const parts=name.split('/');parts[parts.length-1]=value;const target=parts.join('/');
    folderOperationBusy=true;input.disabled=true;let committed=false;
    try{
      await flush();await galleryFolderSave;await archiveFolderSave;await folderPreferenceSave;
      const result=await api.rename_folder(name,target);committed=true;
      await syncFolderChange(name,target,result.ids,result.renames);await refreshImages('view');
    }catch(error){toast((committed?'目录已改名，刷新失败：':'')+(error.message||String(error)),true);}
    finally{folderInlineEdit=null;folderOperationBusy=false;renderGalleryNavigation();}
  };
  input.onblur=()=>finish(false);
  input.onkeydown=event=>{
    if(event.isComposing)return;
    if(event.key==='Enter'||event.key==='Escape'){event.preventDefault();event.stopPropagation();void finish(event.key==='Escape');}
  };
  input.focus();input.select();
}
function fillFolderParents(id,current='',exclude=null){
  $(id).replaceChildren(new Option('顶层（角色文件夹）',''),...folders.filter(item=>item.name&&!item.name.includes('/')&&item.name!==exclude)
    .map(item=>new Option(item.name,item.name)));
  $(id).value=current;
}
function folderInputPath(input,parent){
  const name=$(input).value;
  return name.includes('/')||!$(parent).value?name:$(parent).value+'/'+name;
}
function validFolderPath(path){
  const parts=path.split('/');
  if(parts.length>2||parts.some(part=>!part||[...part].length>64||part.trim()!==part)){
    toast('文件夹最多两级，每段限 1–64 字，不能有空段或首尾空格',true);
    return false;
  }
  return true;
}
function updateFolderPreview(){
  const path=folderInputPath('folderName','folderParent');
  $('folderParent').disabled=$('folderName').value.includes('/');
  $('folderPathPreview').textContent='将创建：'+(path?path.split('/').join(' / '):'—');
}
function bindArchiveFolders(){
  $('autoCleanupEmptyFolders').onchange=async event=>{
    const control=event.target,enabled=control.checked;control.disabled=true;
    try{await api.set_auto_cleanup_empty_folders(enabled);}
    catch(error){control.checked=!enabled;toast(error.message,true);}
    finally{control.disabled=false;}
  };

  $('archiveSubfolderMode').onchange=async()=>{
    const control=$('archiveSubfolderMode'),enabled=control.checked;
    control.disabled=true;
    try{await api.set_archive_subfolder_mode(enabled);}
    catch(error){control.checked=!enabled;toast(error.message||String(error),true);}
    finally{control.disabled=false;}
  };
  $('newFolderBtn').onclick=()=>{
    fillFolderParents('folderParent');
    $('folderName').value=draft.characters.length?draft.characters[activeCharacter].name:'';
    updateFolderPreview();$('folderDialog').showModal();$('folderName').focus();$('folderName').select();
  };
  $('folderParent').onchange=$('folderName').oninput=updateFolderPreview;
  // 超长粘贴不能让 maxlength 截成另一个合法目录；保留原文交给逐段校验。
  for(const input of [$('folderName'),$('moveFolderSearch')]){
    input.addEventListener('beforeinput',event=>{
      if(!event.data||!event.cancelable||event.isComposing)return;
      const {selectionStart:start,selectionEnd:end}=input;
      if(input.value.length-(end-start)+event.data.length<=input.maxLength)return;
      event.preventDefault();
      input.setRangeText(event.data,start,end,'end');
      input.dispatchEvent(new Event('input',{bubbles:true}));
    });
  }
  const create=()=>{
    if(validFolderPath(folderInputPath('folderName','folderParent')))
      return createFolder().catch(error=>toast(error.message||String(error),true));
  };
  $('confirmFolder').onclick=create;
  $('folderDialog').querySelector('form').onsubmit=event=>{event.preventDefault();return create();};
}
function saveFolderPreferences(change){
  if(folderOperationBusy)return Promise.reject(new Error('文件夹操作进行中，请稍后调整偏好'));
  const write=async()=>{
    const next={...galleryFolderPreferences,...change};
    const saved=await api.save_folder_preferences(next);
    galleryFolderPreferences=saved;renderGalleryNavigation();return saved;
  };
  folderPreferenceSave=folderPreferenceSave.then(write,write);
  return folderPreferenceSave;
}
async function applyFolderRoleRename(folder,roleName){
  if(folderOperationBusy||movingImages||!folder)return;
  const target=(roleName||'').trim();
  if(!target){toast('请填写角色名',true);return;}
  folderOperationBusy=true;
  if($('renameFolderRoleBtn'))$('renameFolderRoleBtn').disabled=true;
  try{
    await flush();
    const first=draft.characters[0],before=first?.name;
    const result=await api.batch_rename_folder_character(folder,target);
    if(selected&&result.ids.includes(selected.id)){
      const fresh=await api.image(selected.id);
      if(selected?.id===fresh.id){selected=fresh;syncImageNamingUI();}
    }
    if(result.ids.includes(draftImageId)&&first&&draft.characters[0]===first&&first.name===before){
      first.name=result.role;renderCharacters();
    }
    await refreshImages('view');
    toast('已将「'+result.folder+'」内 '+result.updated+' 张图角色名改为「'+result.role+'」');
  }catch(error){toast(error.message||String(error),true);}
  finally{
    folderOperationBusy=false;
    if($('renameFolderRoleBtn'))$('renameFolderRoleBtn').disabled=false;
    renderGalleryNavigation();
  }
}
function folderRowActions(item){
  const actions=document.createElement('div');actions.className='folder-row-actions';
  const renderMain=()=>{
    actions.replaceChildren();
    const add=(label,fn)=>{
      const button=document.createElement('button');button.type='button';button.className='text-btn';button.textContent=label;
      button.disabled=folderOperationBusy;
      button.onclick=()=>{if(folderOperationBusy)return;try{const pending=fn();if(pending&&typeof pending.then==='function')return pending.catch(error=>toast(error.message||String(error),true));}catch(error){toast(error.message||String(error),true);}};actions.append(button);return button;
    };
    if(item.name){
      add(galleryFolderPreferences.pinned.includes(item.name)?'取消置顶':'置顶',async()=>{
        const pinned=galleryFolderPreferences.pinned.includes(item.name)?galleryFolderPreferences.pinned.filter(n=>n!==item.name):[...galleryFolderPreferences.pinned,item.name];
        await saveFolderPreferences({pinned});
      });
      add('改角色名',()=>{
        actions.replaceChildren();
        const input=document.createElement('input');input.type='text';input.className='folder-inline-role';input.maxLength=120;input.value=item.name.split('/')[0];input.setAttribute('aria-label','夹内角色名');
        const submit=()=>applyFolderRoleRename(item.name,input.value);
        input.onkeydown=event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();void submit();}else if(event.key==='Escape'){event.stopPropagation();renderMain();}};
        const ok=document.createElement('button');ok.type='button';ok.className='text-btn';ok.textContent='确认';ok.onclick=submit;
        const cancel=document.createElement('button');cancel.type='button';cancel.className='text-btn';cancel.textContent='取消';cancel.onclick=renderMain;
        actions.append(input,ok,cancel);input.focus();input.select();
      });
      add('重命名',()=>openFolderManagement('rename',item.name));
      add('合并到…',()=>openFolderManagement('merge',item.name));
    }
    add('设为存入目录',async()=>{
      const write=()=>api.set_archive_folder(item.name);archiveFolderSave=archiveFolderSave.then(write,write);await archiveFolderSave;
      archiveFolder=item.name;renderFolders();toast('存入：'+(item.name||'未分类'));
    });
    add('打开系统文件夹',()=>api.open_folder(item.name));
    if(item.name){
      const remove=add('删除分类',async()=>{
        if(!armDeleteButton(remove,'folder',item.name,item.empty?'再点删除·空夹':`再点删除·${item.count}图→未分类`,'再点一次删除分类'))return;
        folderOperationBusy=true;let committed=false;
        try{
          await flush();await galleryFolderSave;await archiveFolderSave;await folderPreferenceSave;
          if(item.empty){
            const removed=await api.cleanup_empty_folders([item.name]);committed=true;
            for(const name of removed)await syncFolderChange(name,'');
            toast('已无缝删除空文件夹「'+item.name+'」');
          }else{
            const result=await api.delete_folder(item.name);committed=true;
            await syncFolderChange(item.name,'',result.ids);
            toast('已删除分类，'+result.count+' 张图片已移到未分类');
          }
          await refreshImages('view');
        }catch(error){toast((committed?'目录操作已完成，刷新失败：':'')+(error.message||String(error)),true);}
        finally{folderOperationBusy=false;renderGalleryNavigation();}
      });
      remove.classList.add('folder-delete-btn');remove.setAttribute('aria-pressed','false');
    }
  };
  renderMain();
  return actions;
}
function moveFolderChoices(){
  const pins=galleryFolderPreferences.pinned;
  const recentRank=name=>{const index=recentMoveTargets.indexOf(name);return index<0?recentMoveTargets.length:index;};
  return hierarchicalFolders(sortedGalleryFolders(),(a,b)=>Number(pins.includes(b.name))-Number(pins.includes(a.name))||recentRank(a.name)-recentRank(b.name));
}
function renderMoveTargets(){
  const text=$('moveFolderSearch').value.trim(),query=text.toLocaleLowerCase();
  const matches=moveFolderChoices().filter(item=>(item.name||'未分类').toLocaleLowerCase().includes(query));
  const create=$('moveCreateTarget');
  create.hidden=!text||folders.some(item=>(item.name||'未分类').toLocaleLowerCase()===query);
  create.textContent='＋ 新建“'+text+'”并移入';
  const list=$('moveFolderMatches');list.replaceChildren();
  for(const item of matches){
    const button=document.createElement('button');button.type='button';button.className='gallery-browse-option';button.dataset.moveFolder=JSON.stringify(item.name);
    button.dataset.folderLocation=item.name;
    const name=document.createElement('span');name.textContent=(galleryFolderPreferences.pinned.includes(item.name)?'★ ':'')+folderLabel(item.name);name.title=name.textContent;button.classList.toggle('folder-child-option',item.name.includes('/'));
    const count=document.createElement('small');count.textContent=item.count+' 张'+(item.empty?' · 空':'');
    button.append(name,count);button.onclick=()=>moveImage(item.name);list.append(button);
  }
  if(!matches.length){const empty=document.createElement('p');empty.className='empty-small';empty.textContent='没有匹配的文件夹';list.append(empty);}
  renderMoveControls();
}
function submitMoveTarget(){
  if(movingImages)return;
  const text=$('moveFolderSearch').value;
  if(text&&!validFolderPath(text))return;
  if(!$('moveCreateTarget').hidden)return moveImage(text,true);
  const exact=[...$('moveFolderMatches').querySelectorAll('button')].find(button=>(JSON.parse(button.dataset.moveFolder)||'未分类').toLocaleLowerCase()===text.toLocaleLowerCase());
  (exact||$('moveFolderMatches').querySelector('button'))?.click();
}
function bindFolderDropTarget(node,getName){
  node.dataset.dropPrompt=getName()===null?'释放以选择目标文件夹':'释放以移入此文件夹';
  const accepts=event=>galleryDrag&&!movingImages&&!folderOperationBusy&&[...event.dataTransfer.types].includes('application/x-novelai-gallery');
  const defaultHint=()=>galleryDrag?'拖动 '+galleryDrag.moveIds.length+' 张图片到下方文件夹，松手即移入':'';
  node.ondragenter=node.ondragover=event=>{
    if(!accepts(event))return;
    event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='move';
    document.querySelectorAll('.folder-drop-hover').forEach(other=>{if(other!==node)other.classList.remove('folder-drop-hover');});
    node.classList.add('folder-drop-hover');galleryScrollStep=0;clearGalleryDropMark();
    const name=getName();
    $('galleryDropHint').textContent=name===null?'释放以选择目标文件夹（'+galleryDrag.moveIds.length+' 张）':'释放以移入「'+(name||'未分类')+'」（'+galleryDrag.moveIds.length+' 张）';
  };
  node.ondragleave=event=>{
    if(node.contains(event.relatedTarget))return;
    const rect=node.getBoundingClientRect();
    if(event.relatedTarget===null&&event.clientX>=rect.left&&event.clientX<rect.right&&event.clientY>=rect.top&&event.clientY<rect.bottom)return;
    const hovered=node.classList.contains('folder-drop-hover');
    node.classList.remove('folder-drop-hover');
    if(hovered&&galleryDrag)$('galleryDropHint').textContent=defaultHint();
  };
  node.ondrop=event=>{
    if(!accepts(event))return;
    event.preventDefault();event.stopPropagation();
    const ids=galleryDrag.moveIds.slice(),name=getName();
    clearGalleryDrag();galleryIgnoreClickUntil=performance.now()+300;
    if(name===null){openMoveDialog(ids);return;}
    return moveImagesToFolder(ids,name);
  };
}
function renderFolderCapsules(){
  const strip=$('galleryRecentFilters');strip.replaceChildren();
  const dragging=!!galleryDrag,pins=galleryFolderPreferences.pinned;
  const recentFolders=galleryRecentFilters.filter(item=>item.kind==='folder'&&item.name).map(item=>item.name);
  const recentMoves=recentMoveTargets.filter(Boolean);
  const popular=dragging?folders.filter(item=>item.name).sort((a,b)=>b.count-a.count).slice(0,12).map(item=>item.name):[];
  const names=[...new Set([...pins,...recentMoves,...recentFolders,...popular])].filter(name=>name&&folders.some(item=>item.name===name));
  strip.classList.toggle('folder-drop-active',dragging);
  $('galleryFolderBrowse').classList.toggle('folder-drop-ready',dragging);
  $('galleryDropHint').hidden=!dragging;
  $('galleryDropHint').textContent=dragging?'拖动 '+galleryDrag.moveIds.length+' 张图片到下方文件夹，松手即移入':'';
  for(const name of names){
    const info=folders.find(item=>item.name===name);
    const button=document.createElement('button');button.type='button';button.className='quiet folder-capsule'+(dragging?' folder-drop-card':'');button.dataset.folder=JSON.stringify(name);
    button.dataset.folderLocation=name;
    if(dragging){
      const title=document.createElement('span');title.className='folder-drop-name';title.textContent=(pins.includes(name)?'★ ':'📁 ')+folderLabel(name);
      const count=document.createElement('small');count.className='folder-drop-count';count.textContent=(info?info.count:0)+' 张';
      const action=document.createElement('span');action.className='folder-drop-action';action.textContent='释放以移入此文件夹';
      button.append(title,count,action);
    }else{
      button.textContent=(pins.includes(name)?'★ ':'')+folderLabel(name);
    }
    button.title='点击浏览 · 拖入图片移动至：'+name;
    button.onclick=()=>{if(performance.now()<galleryIgnoreClickUntil)return;return chooseGalleryFilter('folder',name).catch(error=>toast(error.message,true));};
    bindFolderDropTarget(button,()=>name);strip.append(button);
  }
  if(dragging){
    const more=document.createElement('button');more.type='button';more.className='quiet folder-drop-card folder-drop-more';more.dataset.moreFolders='true';
    const title=document.createElement('span');title.className='folder-drop-name';title.textContent='＋ 更多文件夹…';
    const count=document.createElement('small');count.className='folder-drop-count';count.textContent='全部 / 新建';
    const action=document.createElement('span');action.className='folder-drop-action';action.textContent='释放以选择目标文件夹';
    more.append(title,count,action);
    bindFolderDropTarget(more,()=>null);strip.append(more);
  }else{
    for(const item of galleryRecentFilters.filter(item=>item.kind==='character')){
      const button=document.createElement('button');button.type='button';button.className='quiet';button.textContent='♙ '+item.name;button.title='最近角色：'+item.name;
      button.onclick=()=>chooseGalleryFilter('character',item.name).catch(error=>toast(error.message,true));strip.append(button);
    }
  }
  strip.hidden=!dragging&&!strip.childElementCount;
}
async function syncFolderChange(oldName,newName,ids=[],renames={}){
  const same=value=>typeof value==='string'&&(value.toLocaleLowerCase()===oldName.toLocaleLowerCase()||value.toLocaleLowerCase().startsWith(oldName.toLocaleLowerCase()+'/'));
  const exact=new Map(Object.entries(renames).map(([old,target])=>[old.toLocaleLowerCase(),target]));
  const mapped=value=>typeof value==='string'&&exact.has(value.toLocaleLowerCase())?exact.get(value.toLocaleLowerCase()):same(value)?newName+value.slice(oldName.length):value;
  ++galleryRefreshSerial;++galleryBrowseSerial;
  for(const [folder,id] of [...galleryFolderSelections]){
    if(!same(folder))continue;
    galleryFolderSelections.delete(folder);
    const target=mapped(folder);
    if(target&&!galleryFolderSelections.has(target))galleryFolderSelections.set(target,id);
  }
  galleryFolder=mapped(galleryFolder);
  archiveFolder=mapped(archiveFolder);
  if(workflow)workflow.folder=mapped(workflow.folder);
  for(const task of generationJobs.values())task.folder=mapped(task.folder);
  for(const task of failedGenerationJobs.values())task.folder=mapped(task.folder);
  galleryRecentFilters=galleryRecentFilters.map(item=>item.kind==='folder'&&same(item.name)?{...item,name:mapped(item.name)}:item)
    .filter((item,index,all)=>all.findIndex(other=>other.kind===item.kind&&other.name===item.name)===index).slice(0,6);
  recentMoveTargets=[...new Set(recentMoveTargets.map(name=>mapped(name)))].slice(0,6);
  galleryFolderPreferences.pinned=[...new Set(galleryFolderPreferences.pinned.map(name=>mapped(name)).filter(Boolean))];
  const id=selected?.id;
  if(id&&(ids.includes(id)||same(selected.folder))){
    const fresh=await api.image(id);
    if(selected?.id===id){selected=fresh;$('imageTitle').title=fresh.path;syncImageNamingUI();}
  }
}
function openFolderManagement(kind,name,names=[],summary=''){
  if(folderOperationBusy||movingImages)return;
  folderManagementAction={kind,name,names};
  const rename=kind==='rename',merge=kind==='merge',reclassify=kind==='reclassify';
  $('folderManageTitle').textContent=rename?'重命名文件夹':merge?'合并文件夹':reclassify?'按首角色重新整理图库':'清理空文件夹';
  $('folderManageText').textContent=rename?'重命名“'+name+'”，同步图库和任务目录引用。':merge?'将“'+name+'”的全部图片合并到目标，重名时自动编号避免覆盖，完成后删除源空目录。':reclassify?summary:'仅清理以下真正空文件夹（确认时会重新检查）：\n'+names.join('\n');
  $('folderRenameRow').hidden=!rename;$('folderMergeRow').hidden=!merge;
  $('folderRenameInput').value=rename?name.split('/').at(-1):'';
  $('folderRenameParentRow').hidden=!rename;
  fillFolderParents('folderRenameParent',rename&&name.includes('/')?name.split('/')[0]:'',name);
  $('folderRenameParent').disabled=rename&&folders.some(item=>item.name.startsWith(name+'/'));
  $('folderMergeTarget').replaceChildren(...folders.filter(item=>item.name!==name).map(item=>new Option(folderLabel(item.name),JSON.stringify(item.name))));
  $('folderManageDialog').showModal();
  if(rename){$('folderRenameInput').focus();$('folderRenameInput').select();}
}
async function openReclassifyByFirstCharacter(){
  if(folderOperationBusy||movingImages)return;
  try{
    const preview=await api.preview_reclassify_by_first_character();
    if(!preview.move_count){toast('当前有角色记录的图片均已按首个角色归类，无需移动');return;}
    const topTargets=preview.targets.slice(0,8).map(item=>item.folder+'（'+item.count+' 张）').join('、');
    const summary='将按首个有效角色移动 '+preview.move_count+' 张图片（已有 '+preview.unchanged+' 张在目标夹，跳过无角色记录 '+preview.skipped+' 张）。\n目标文件夹：'+topTargets+(preview.targets.length>8?' 等共 '+preview.targets.length+' 个':'')+'\n仅修改所属文件夹并清理变空旧夹，不改提示词、名称或参数。';
    openFolderManagement('reclassify',null,[],summary);
  }catch(error){toast(error.message||String(error),true);}
}
async function confirmFolderManagement(){
  if(folderOperationBusy)return;
  const action=folderManagementAction, target=action.kind==='rename'?folderInputPath('folderRenameInput','folderRenameParent'):action.kind==='merge'?JSON.parse($('folderMergeTarget').value):'';
  folderOperationBusy=true;setFolderManagementBusy(true);
  let committed=false;
  try{
    await flush();await galleryFolderSave;await archiveFolderSave;await folderPreferenceSave;
    if(action.kind==='cleanup'){
      const removed=await api.cleanup_empty_folders(action.names);committed=true;
      for(const name of removed)await syncFolderChange(name,'');
      toast('已清理 '+removed.length+' 个空文件夹');
    }else if(action.kind==='reclassify'){
      const result=await api.reclassify_by_first_character($('autoCleanupEmptyFolders').checked);committed=true;
      await syncAutoCleanedFolders();
      if(selected){const fresh=await api.image(selected.id);if(selected?.id===fresh.id){selected=fresh;$('imageTitle').title=fresh.path;syncImageNamingUI();}}
      toast('已按首角色整理 '+result.moved+' 张图片'+(result.cleaned_folders?.length?'，清理空夹 '+result.cleaned_folders.length+' 个':''));
    }else{
      const result=action.kind==='rename'?await api.rename_folder(action.name,target):await api.merge_folders(action.name,target);committed=true;
      await syncFolderChange(action.name,target,result.ids,result.renames);
      toast(action.kind==='rename'?'文件夹已重命名':'已合并 '+result.count+' 张图片');
    }
    $('folderManageDialog').close();await refreshImages('view');
  }catch(error){toast((committed?'目录操作已完成，刷新失败：':'')+(error.message||String(error)),true);}
  finally{folderOperationBusy=false;setFolderManagementBusy(false);renderGalleryNavigation();}
}
function setFolderManagementBusy(busy){
  for(const node of $('folderManageDialog').querySelectorAll('button,input,select'))node.disabled=busy;
  $('folderManageConfirm').textContent=busy?'处理中…':'确认';
}
function bindFolderManagement(){
  bindFolderHierarchy();bindArchiveFolders();
  $('cleanupImageSidecars').onclick=cleanupImageSidecars;
  $('moveImageBtn').onclick=()=>openMoveDialog();
  $('moveBatchBtn').onclick=()=>openMoveDialog([...batchSelection]);
  $('moveDialogClose').onclick=()=>{if(!movingImages)$('moveDialog').close();};
  $('moveDialog').querySelector('form').onsubmit=event=>{event.preventDefault();submitMoveTarget();};
  $('moveDialog').addEventListener('cancel',event=>{if(movingImages)event.preventDefault();});
  $('moveDialog').addEventListener('close',()=>{if(!$('moveDialog').open)moveTargetIds=[];});
  $('moveFolderSearch').oninput=renderMoveTargets;
  $('moveCreateTarget').onclick=submitMoveTarget;
  bindFolderDropTarget($('galleryFolderBrowse'),()=>null);
  $('moveFolderSearch').onkeydown=event=>{
    if(event.key==='Enter'&&!event.isComposing){
      event.preventDefault();submitMoveTarget();
    }
  };
  $('galleryFolderSort').onchange=()=>saveFolderPreferences({sort:$('galleryFolderSort').value}).catch(error=>{renderGalleryNavigation();toast(error.message,true);});
  $('cleanupFoldersBtn').onclick=async()=>{
    try{const names=await api.empty_folders();if(!names.length){toast('没有可清理的空文件夹');return;}openFolderManagement('cleanup',null,names);}
    catch(error){toast(error.message,true);}
  };
  $('reclassifyFirstCharBtn').onclick=openReclassifyByFirstCharacter;
  $('galleryReclassifyBtn').onclick=openReclassifyByFirstCharacter;
  const dialog=document.createElement('dialog');dialog.id='folderManageDialog';
  dialog.innerHTML='<form class="modal-content"><div class="modal-heading"><h2 id="folderManageTitle"></h2><button type="button" id="folderManageClose" class="close" aria-label="取消">×</button></div><p id="folderManageText" style="white-space:pre-wrap"></p><label id="folderRenameParentRow">所属角色文件夹（父级）<select id="folderRenameParent"></select></label><label id="folderRenameRow">新名称<input id="folderRenameInput" maxlength="129" autocomplete="off"></label><label id="folderMergeRow">合并到<select id="folderMergeTarget"></select></label><div class="modal-actions"><button type="submit" id="folderManageConfirm" class="primary">确认</button></div></form>';
  document.body.append(dialog);
  dialog.querySelector('form').onsubmit=event=>{event.preventDefault();void confirmFolderManagement();};
  $('folderManageClose').onclick=()=>dialog.close();
  dialog.addEventListener('cancel',event=>{if(folderOperationBusy)event.preventDefault();});
}
let removeFolderTarget=null;
function openFolderRemoval(name){
  if(!name||folderOperationBusy||movingImages)return;
  removeFolderTarget=name;
  const count=folders.find(f=>f.name===name).count;
  $('removeFolderText').textContent='删除“'+name+'”，保留其中 '+count+' 张图片并移到“未分类”。';
  $('removeFolderDialog').showModal();
}
function bindFolderRemoval(){
  bindFolderManagement();
  const dialog=document.createElement('dialog');dialog.id='removeFolderDialog';
  dialog.innerHTML='<form method="dialog"><h2>删除分类</h2><p id="removeFolderText"></p><div class="actions"><button value="cancel">取消</button><button id="removeFolderConfirm" type="button">移到未分类并删除文件夹</button></div></form>';
  document.body.append(dialog);
  dialog.addEventListener('cancel',event=>{if(folderOperationBusy)event.preventDefault();});
  $('removeFolderConfirm').onclick=async()=>{
    if(folderOperationBusy)return;
    const target=removeFolderTarget;
    folderOperationBusy=true;for(const button of dialog.querySelectorAll('button'))button.disabled=true;
    let committed=false;
    try{
      await flush();await galleryFolderSave;await archiveFolderSave;await folderPreferenceSave;
      const result=await api.delete_folder(target);committed=true;
      await syncFolderChange(target,'',result.ids);
      await refreshImages('view');dialog.close();toast('已删除分类，'+result.count+' 张图片已移到未分类');
    }catch(error){toast((committed?'目录操作已完成，刷新失败：':'')+(error.message||String(error)),true);}
    finally{folderOperationBusy=false;for(const button of dialog.querySelectorAll('button'))button.disabled=false;renderGalleryNavigation();}
  };
}

async function syncAutoCleanedFolders(){
  const next=await api.folders(),names=new Set(next.map(item=>item.name));
  const removed=folders.filter(item=>item.name&&!names.has(item.name)).map(item=>item.name),gone=new Set(removed);
  if(!removed.length)return [];
  for(const name of removed)galleryFolderSelections.delete(name);
  ++galleryRefreshSerial;++galleryBrowseSerial;
  if(gone.has(galleryFolder)){galleryFolder=null;await api.set_gallery_folder(null);}
  if(gone.has(archiveFolder))archiveFolder='';
  if(workflow&&gone.has(workflow.folder))workflow.folder='';
  for(const task of [...generationJobs.values(),...failedGenerationJobs.values()])if(gone.has(task.folder))task.folder='';
  galleryRecentFilters=galleryRecentFilters.filter(item=>item.kind!=='folder'||!gone.has(item.name));
  recentMoveTargets=recentMoveTargets.filter(name=>!gone.has(name));
  galleryFolderPreferences.pinned=galleryFolderPreferences.pinned.filter(name=>!gone.has(name));
  folders=next;
  if(workflowActive)await refreshWorkflowPreviews();
  renderFolders();return removed;
}

function applyAutoCleanupSetting(saved){$('autoCleanupEmptyFolders').checked=saved!==false;}

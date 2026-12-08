// Offline interaction suite against the exact HTML and scripts rendered by app.main.
(async()=>{
  const checks=[],calls=[],errors=window.__galleryErrors;
  const originalFlush=flush,originalActivateGalleryImage=activateGalleryImage,originalClearImage=clearImage;
  let manualSlotChecks,replaceCleanSaved=true;
  const localFilterSaves=[],localFilterDB=new Map();
  const saveLocalFixture=async(workspace,value)=>{
    localFilterSaves.push([workspace,clone(value)]);
    if(value===null)localFilterDB.delete(workspace);else localFilterDB.set(workspace,clone(value));
    return clone(value);
  };
  const savedLocal=workspace=>localFilterSaves.findLast(item=>item[0]===workspace)?.[1];
  const ok=(value,label)=>{if(!value)throw new Error(label);checks.push(label);};
  const armedGeometry=(button,before,label)=>{
    const rect=button.getBoundingClientRect(),style=getComputedStyle(button);
    ok(button.isConnected&&button.classList.contains('is-armed')&&button.getAttribute('aria-pressed')==='true'&&button.title.includes('再点一次'),label+' accessible armed trigger');
    ok(['x','y','width','height'].every(key=>Math.abs(rect[key]-before[key])<.1),label+' same position and size');
    ok(rect.width>0&&rect.left>=0&&rect.right<=innerWidth&&button.scrollWidth<=button.clientWidth+1,label+' no button clipping or viewport overflow');
    const lum=color=>{const rgb=color.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;});return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;};
    const fg=lum(style.color),bg=lum(style.backgroundColor),gold=lum(style.outlineColor);
    ok((Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)>=4.5&&(Math.max(gold,bg)+.05)/(Math.min(gold,bg)+.05)>=3&&style.opacity==='1',label+' text >=4.5 and gold outline >=3 contrast, fully opaque');
  };
  const closeDeleteDialog=async dialog=>{dialog.close();dialog.dispatchEvent(new Event('close'));await settle();};
  const escapeDelete=()=>document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
  const noDeletePrompt=label=>ok(!$('deleteDialog').open&&$('seamlessDeleteBar').hidden&&!$('chatDeleteDialog').open&&!$('removeFolderDialog').open,label+' zero delete modal and bar');
  const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
  const settle=async()=>{for(let i=0;i<4;i++)await tick();};
  let allImages=[],folderNames=[],taskIds=new Set(),rejectMove=false,releaseMove=null;
  const thumb='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const folderRows=()=>folderNames.map(name=>({name,count:allImages.filter(im=>im.folder===name).length,empty:!!name&&!allImages.some(im=>im.folder===name)}));
  const visible=folder=>allImages.filter(im=>folder===null||im.folder===folder).map(im=>({...im,character_names:im.character_names||[]}));
  const countCalls=kind=>calls.filter(c=>c[0]===kind).length;
  const seed=async()=>{
    for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();await settle();
    folderNames=['','甲','乙','空',...Array.from({length:12},(_,i)=>'目录'+(i+1))];
    allImages=['a','b','c'].map((id,index)=>({id,title:'图片'+id,folder:index===2?'乙':'甲',path:'fixture/'+id+'.png',thumb,favorite:false,missing:false,snapshot:{}}));
    selected={...allImages[0]};images=visible(null);galleryFolder=null;archiveFolder='甲';galleryCharacter=null;galleryLineage=null;favoriteOnly=false;
    $('imageSearch').value='';galleryCharacters=[{name:'角色甲',count:2}];galleryRecentFilters=[];recentMoveTargets=[];
    galleryFolderPreferences={pinned:['甲'],sort:'count',stay:false};
    batchSelecting=false;batchSelection.clear();galleryRangeAnchor=null;galleryTaskOrderSignature='[]';
    galleryIgnoreClickUntil=0;movingImages=false;deletingImage=false;galleryOrderBusy=false;folderOperationBusy=false;taskIds.clear();
    workflow=null;workflowActive=false;generationJobs.clear();failedGenerationJobs.clear();
    $('moveImageBtn').disabled=false;await refreshImages();
  };
  const imageButton=id=>$('gallery').querySelector('[data-image="'+id+'"]');
  const capsule=name=>[...$('galleryRecentFilters').querySelectorAll('[data-folder]')].find(node=>JSON.parse(node.dataset.folder)===name);
  const moveButton=name=>[...$('moveFolderMatches').querySelectorAll('button')].find(node=>JSON.parse(node.dataset.moveFolder)===name);
  const dragStart=id=>{
    const node=imageButton(id),transfer=new DataTransfer();
    node.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:transfer}));
    return transfer;
  };
  const drop=async(node,transfer)=>{
    node.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:transfer}));
    node.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));await settle();
  };
  try{
    api={
      save_workspace_send_filter:saveLocalFixture,
      save_ai_replace_clean:async enabled=>{calls.push(['replace-clean',enabled]);replaceCleanSaved=enabled;return enabled;},
      checkpoint:async(value,label)=>{calls.push(['checkpoint',clone(value),label]);},
      ai_review_settings:async()=>({prompt_inspector_ai_review:reviewDefault(),ai_failure_diagnosis:reviewDefault()}),
      save_ai_review_settings:async(key,value)=>{calls.push(['review-settings',key,clone(value)]);return value;},
      ai_state:async()=>({profiles:[{id:'fixture-api',name:'Fixture API'}]}),
      chatgpt_status:async()=>({profiles:[{id:'account-two',label:'Fixture account'}]}),
      ai_models:async()=>[{id:'fixture-model',name:'Fixture model'}],
      image_reverse_state:async()=>null,
      chatgpt_models:async()=>[{slug:'fixture-subscription',name:'Subscription fixture'}],
      ai_model_options:async()=>({modes:['default','standard'],speeds:['default'],efforts_by_mode:{default:['default'],standard:['low','high']},selected:{mode:'default',effort:'default',speed:'default'}}),
      set_auto_cleanup_empty_folders:async enabled=>{calls.push(['auto-cleanup',enabled]);return enabled;},
      set_seamless_delete:async enabled=>{calls.push(['seamless-delete',enabled]);return enabled;},
      set_generated_auto_organize:async enabled=>{calls.push(['generated-auto-organize',enabled]);return enabled;},
      generated_character_sort_options:async(state,settings,ready,cleanup,autoOrganize)=>({enabled:!!settings?.auto_generate,autoOrganize:!!autoOrganize}),
      ai_unclassified_image_targets:async()=>{calls.push(['unclassified-targets']);return [{id:'a',title:'图片a'}];},
      ai_image_processing_targets:async action=>{calls.push(['processing-targets',action]);return [{id:'a',title:'图片a'},{id:'b',title:'图片b'}];},
      ai_organize_image:async(...args)=>{calls.push(['ai-organize',...args]);return {organized:true,title:'整理新图',folder:'殇',cleaned_folders:[]};},
      character_sort_statuses:async()=>({}),
      auto_name_image_from_prompt:async(id,cleanup)=>{calls.push(['auto-name-prompt',id,cleanup]);const im=allImages.find(x=>x.id===id);im.title='殇、凛 · red dress';im.renamed_roles=[{index:0,before:'角色 1',after:'殇'},{index:1,before:'角色 2',after:'凛'}];im.auto_archived_to='殇';im.folder='殇';return {...im};},
      batch_auto_name_from_prompt:async(ids,cleanup)=>{calls.push(['batch-auto-name-prompt',ids,cleanup]);return {updated:ids.length,archived:1,role_updated:1,cleaned_folders:[],items:ids.map(id=>({...allImages.find(x=>x.id===id),title:'殇 · batch'}))};},
      unify_naming_from_reference:async(refId,scope,ids,cleanup)=>{calls.push(['unify-from-ref',refId,scope,ids,cleanup]);return {reference_id:refId,matched:1,updated:1,archived:1,role_updated:1,cleaned_folders:[],items:[{...allImages.find(x=>x.id===refId),title:'殇 · 统一参考',renamed_roles:[{index:0,before:'角色 1',after:'殇'}]}]};},
      batch_unify_name_images:async(ids,baseName,refId,cleanup,roleNames=null,createFolder=false)=>{calls.push(['batch-unify-name',ids,baseName,refId,cleanup,roleNames,createFolder]);return {updated:ids.length,title:baseName||'殇 · 统一',archived:1,role_updated:1,cleaned_folders:[],items:ids.map((id,idx)=>({...allImages.find(x=>x.id===id),title:(baseName||'殇 · 统一')+(idx?'（'+(idx+1)+'）':''),renamed_roles:[{index:0,before:'角色 1',after:roleNames||'殇'}]}))};},
      batch_rename_folder_character:async(folder,role)=>{calls.push(['batch-rename-role',folder,role]);return {folder,role,updated:2,ids:['a','b']};},
      preview_reclassify_by_first_character:async()=>({total:2,move_count:1,unchanged:1,skipped:0,targets:[{folder:'殇',count:1}],sample:[]}),
      reclassify_by_first_character:async cleanup=>{calls.push(['reclassify',cleanup]);folderNames=['殇','乙'];allImages.forEach(im=>{if(im.folder==='甲')im.folder='殇';});return {total:2,moved:1,unchanged:1,skipped:0,cleaned_folders:cleanup?['甲']:[]};},
      images:async(query,favorite,folder)=>visible(folder),
      folders:async()=>folderRows(),
      image_lineages:async()=>({images:allImages.map(im=>({id:im.id,root_id:im.id,parent_id:null})),families:[],nodes:[]}),
      gallery_characters:async()=>[{name:'角色甲',count:2}],
      gallery_view:async()=>({height:0.4,thumb_size:88}),
      save_gallery_view:async value=>value,
      set_gallery_folder:async name=>calls.push(['browse',name]),
      set_archive_folder:async name=>calls.push(['archive',name]),
      set_archive_subfolder_mode:async enabled=>{calls.push(['subfolder',enabled]);return enabled;},
      save_folder_preferences:async value=>{calls.push(['prefs',clone(value)]);return clone(value);},
      move_images:async(ids,name,number)=>{
        calls.push(['move',ids.slice(),name,number]);
        if(releaseMove)await releaseMove;
        if(rejectMove)throw new Error('fixture refused');
        for(const im of allImages)if(ids.includes(im.id)){im.folder=name;im.path='fixture/'+name+'/'+im.id+'.png';}
        return ids.map(id=>({id,folder:name,path:'fixture/'+name+'/'+id+'.png'}));
      },
      create_folder:async name=>{
        calls.push(['create',name]);if(name.split('/').length>2)throw new Error('文件夹最多两级');
        if(name.includes('/')&&!folderNames.includes(name.split('/')[0]))folderNames.push(name.split('/')[0]);
        folderNames.push(name);return name;
      },
      reorder_images:async ids=>{
        calls.push(['reorder',ids]);allImages=ids.map(id=>allImages.find(im=>im.id===id));return visible(galleryFolder);
      },
      image:async id=>({...allImages.find(im=>im.id===id)}),
      empty_folders:async()=>folderRows().filter(f=>f.empty).map(f=>f.name),
      cleanup_empty_folders:async names=>{calls.push(['cleanup',names]);folderNames=folderNames.filter(n=>!names.includes(n));return names;},
      rename_folder:async(old,name)=>{
        calls.push(['rename',old,name]);const matches=n=>n===old||n.startsWith(old+'/');
        const mapped=n=>{
          if(n===old)return name;if(!n.startsWith(old+'/'))return n;
          let leaf=n.slice(old.length+1),suffix=leaf.slice(old.length);
          if(leaf.slice(0,old.length).toLowerCase()===old.toLowerCase()&&(suffix.startsWith(' + ')||suffix.startsWith('+')))leaf=name+suffix;
          return name+'/'+leaf;
        };
        const renames=Object.fromEntries(folderNames.filter(matches).map(n=>[n,mapped(n)]));
        folderNames=folderNames.map(mapped);
        const ids=allImages.filter(im=>matches(im.folder)).map(im=>im.id);
        for(const im of allImages)if(matches(im.folder)){im.folder=mapped(im.folder);im.path='fixture/'+im.folder+'/'+im.id+'.png';}
        return {ids,count:ids.length,renames};
      },
      merge_folders:async(old,name)=>{
        calls.push(['merge',old,name]);folderNames=folderNames.filter(n=>n!==old);
        const ids=allImages.filter(im=>im.folder===old).map(im=>im.id);
        for(const im of allImages)if(im.folder===old){im.folder=name;im.path='fixture/'+name+'/'+im.id+'.png';}
        return {ids,count:ids.length};
      },
      delete_folder:async name=>api.merge_folders(name,''),
      open_folder:async name=>calls.push(['open',name]),
      ai_quick_tools:async()=>({instructions:[],presets:[],default_preset:null}),
      ai_skills:async()=>{calls.push(['ai-skills']);return {items:skillItems.map(x=>({...x})),enabled:[...skillEnabled]};},
      save_ai_skills:async enabled=>{calls.push(['save-ai-skills',[...enabled]]);skillEnabled=[...enabled];return {items:skillItems.map(x=>({...x})),enabled:[...skillEnabled]};},
      save_ai_skill:async(title,instruction,description='',skillId=null,autoEnable=true)=>{
        calls.push(['save-ai-skill',title,skillId,autoEnable]);
        if(skillId){
          const target=skillItems.find(x=>x.id===skillId);if(!target)throw new Error('未找到技能');
          target.title=title.trim();target.description=(description||'').trim();target.instruction=instruction.trim();
          return {items:skillItems.map(x=>({...x})),enabled:[...skillEnabled],skill_id:skillId};
        }
        const id='custom:fixture_'+(skillSeq++);
        skillItems.push({id,title:title.trim(),description:(description||'').trim(),instruction:instruction.trim(),builtin:false});
        if(autoEnable)skillEnabled.push(id);
        return {items:skillItems.map(x=>({...x})),enabled:[...skillEnabled],skill_id:id};
      },
      rename_ai_skill:async(skillId,title)=>{
        calls.push(['rename-ai-skill',skillId,title]);
        const target=skillItems.find(x=>x.id===skillId);if(!target)throw new Error('未知技能');
        target.title=title.trim();
        return {items:skillItems.map(x=>({...x})),enabled:[...skillEnabled]};
      },
      delete_ai_skill:async skillId=>{
        calls.push(['delete-ai-skill',skillId]);
        skillItems=skillItems.filter(x=>x.id!==skillId);
        skillEnabled=skillEnabled.filter(x=>x!==skillId);
        return {items:skillItems.map(x=>({...x})),enabled:[...skillEnabled]};
      }
    };
    api=galleryCacheAPI(api);
    let skillSeq=1,skillItems=[{id:'manga_storyboard',title:'漫画分镜技巧',description:'内置分镜技巧',instruction:'内置',builtin:true}],skillEnabled=[];
    // Keep actual gallery rendering, drag handlers, move code, sorting and refresh.
    // Only unrelated AI/editor presentation and the external backend are fixtures.
    galleryTaskImageIds=()=>taskIds;galleryDisplayImages=()=>images;
    characterSortBadge=()=>'';imageLineageBadge=()=>'';
    refreshV2WorkspaceTabs=()=>{};syncImageNamingUI=()=>{};renderImageLineageControls=()=>{};
    refreshGalleryTaskOrder=()=>{};renderWorkflowFolder=()=>{};
    flush=async()=>{};activateGalleryImage=async()=>{};clearImage=()=>{};
    toast=(message,error)=>calls.push(['toast',message,!!error]);
    await seed();await bindGalleryLayout();bindFolderRemoval();bindGalleryDrag();
    ok(!errors.length,'all real injected scripts evaluated');
    const removed=['imageFolderBadge','imageFolderMove','galleryFolder','deleteFolderBtn','moveFolder','moveNumberConflicts','moveStay','moveNewFolder','confirmMove','moveRecentTargets'];
    ok(removed.every(id=>!$(id)),'redundant controls removed from DOM, not hidden');
    ok(equal([...document.querySelector('.image-filebar').children].map(n=>n.id),['imageTitle','renameImageBtn','locateImageBtn']),'clean original file bar');
    ok(!!$('moveImageBtn')&&typeof $('moveImageBtn').onclick==='function','title-bar move retained and bound');
    ok(equal([...$('galleryQuickFilters').children].map(n=>n.id),['galleryFolderBrowse','galleryCharacterBrowse','galleryFilterReset']),'one filter row only');
    ok(document.querySelector('.folder-controls').querySelectorAll('select').length===1&&$('newFolderBtn').textContent==='＋新建','compact archive row without duplicate browse');
    const row=document.querySelector('.folder-controls'),rects=[...row.children].map(n=>n.getBoundingClientRect());
    ok(rects.every(r=>Math.abs((r.top+r.bottom)/2-(rects[0].top+rects[0].bottom)/2)<2)&&row.scrollWidth<=row.clientWidth+1,'archive controls stay on one line at '+innerWidth+' '+JSON.stringify({width:[row.scrollWidth,row.clientWidth],columns:getComputedStyle(row).gridTemplateColumns,rects:rects.map(r=>[r.x,r.y,r.width,r.height])}));
    ok($('galleryRecentFilters').previousElementSibling.id==='galleryDropHint'&&$('galleryDropHint').previousElementSibling===row,'capsule strip below archive row');
    ok($('galleryFilterReset').disabled,'clear disabled without filters');
    ok(capsule('甲').textContent.includes('★')&&!capsule(''),'pinned capsule visible without uncategorized shortcut');
    galleryFolderPreferences={pinned:[],sort:'count',stay:true};galleryRecentFilters=[];recentMoveTargets=[];renderFolderCapsules();
    ok($('galleryRecentFilters').hidden,'capsule strip hidden when no pinned or recent items');
    galleryFolderPreferences={pinned:['甲'],sort:'count',stay:true};renderFolderCapsules();
    openGalleryBrowse('folder');
    ok(!$('galleryBrowseList').querySelector('.folder-row-actions')&&$('galleryFolderTools').hidden,'default browser has zero management controls');
    ok(getComputedStyle($('galleryBrowseList')).gridTemplateColumns.split(' ').length===2,'default folder browser compact two columns');
    ok($('galleryBrowseList').textContent.includes('0 张 · 空'),'empty folders identified without noise');
    $('galleryBrowseManage').click();
    ok(galleryBrowseManaging&&$('galleryBrowseManage').textContent==='完成'&&!$('galleryFolderTools').hidden,'management explicitly enabled');
    ok($('galleryBrowseList').querySelector('.folder-row-actions').textContent.includes('设为存入目录'),'management keeps inline archive/open actions');
    ok(['置顶','重命名','合并到…','删除分类'].every(label=>$('galleryBrowseList').textContent.includes(label)),'all folder management capabilities retained');
    $('galleryFolderSort').value='name';await $('galleryFolderSort').onchange();
    ok(galleryFolderPreferences.sort==='name'&&countCalls('prefs')>0,'sort preference still persisted');
    $('galleryBrowseManage').click();
    ok(!galleryBrowseManaging&&!$('galleryBrowseList').querySelector('.folder-row-actions'),'done returns to clean grid');
    $('galleryBrowseManage').click();$('galleryBrowseClose').click();await settle();openGalleryBrowse('folder');
    ok(!galleryBrowseManaging&&$('galleryFolderTools').hidden,'closing restores default browse mode');
    $('galleryBrowseCharacters').click();
    ok($('galleryBrowseManage').hidden&&$('galleryBrowseList').textContent.includes('角色甲'),'character tab retained');
    $('galleryBrowseFolders').click();$('galleryBrowseSearch').value='乙';$('galleryBrowseSearch').oninput();
    $('galleryBrowseSearch').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await settle();
    ok(galleryFolder==='乙'&&galleryRecentFilters.some(x=>x.name==='乙'),'Enter browsing and recent filters retained');
    await resetGalleryFilters();
    ok(galleryFolder===null&&archiveFolder==='甲','clear filters does not change archive destination');

    await seed();$('moveImageBtn').click();
    ok($('moveDialog').open&&$('moveDialog').querySelectorAll('input').length===1&&!$('moveDialog').querySelector('select,input[type="checkbox"]'),'one-input move dialog');
    ok($('moveFolderMatches').querySelectorAll('button').length===folderNames.length,'all folders available, not truncated to first eight');
    ok(getComputedStyle($('moveFolderMatches')).gridTemplateColumns.split(' ').length===2,'move target grid uses two columns');
    const browseCount=countCalls('browse');moveButton('乙').click();await settle();
    ok(!$('moveDialog').open&&allImages[0].folder==='乙','single click moves and closes without confirmation');
    ok(galleryFolder===null&&countCalls('browse')===browseCount&&calls.filter(c=>c[0]==='move').at(-1)[3]===true,'numbering always on and no view jump despite legacy stay=false');
    ok(selected.folder==='乙'&&selected.path.includes('乙'),'selected image path refreshed without badge');
    $('moveImageBtn').click();
    ok($('moveFolderMatches').querySelectorAll('button')[1].dataset.moveFolder===JSON.stringify('乙'),'recent target promoted behind pin');
    $('moveFolderSearch').value='目录12';$('moveFolderSearch').oninput();
    ok($('moveFolderMatches').querySelectorAll('button').length===1&&$('moveCreateTarget').hidden,'search filters grid and exact folder does not offer duplicate create');
    $('moveFolderSearch').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await settle();
    ok(allImages[0].folder==='目录12','Enter moves to existing exact match');
    $('moveImageBtn').click();$('moveFolderSearch').value='未分类';$('moveFolderSearch').oninput();
    ok($('moveCreateTarget').hidden,'uncategorized search is not offered as a new folder');
    $('moveFolderSearch').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await settle();
    ok(allImages[0].folder==='','Enter moves to uncategorized, not a same-labelled new category');
    $('moveImageBtn').click();$('moveFolderSearch').value='新目录';$('moveFolderSearch').oninput();
    ok(!$('moveCreateTarget').hidden&&$('moveCreateTarget').textContent.includes('新目录'),'single inline create-and-move button');
    $('moveFolderSearch').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await settle();
    ok(folderNames.includes('新目录')&&allImages[0].folder==='新目录'&&!$('moveDialog').open,'Enter creates and moves in one step');
    $('moveImageBtn').click();$('moveFolderSearch').value='bad/path/third';$('moveFolderSearch').oninput();$('moveCreateTarget').click();await settle();
    ok($('moveDialog').open&&!movingImages&&calls.at(-1)[0]==='toast','invalid new folder reports error and keeps dialog usable');
    $('moveDialogClose').click();await settle();

    await seed();batchSelecting=true;batchSelection=new Set(['a','b']);renderGallery();$('moveBatchBtn').click();moveButton('乙').click();await settle();
    ok(equal(calls.filter(c=>c[0]==='move').at(-1)[1],['a','b'])&&!batchSelection.size&&galleryFolder===null,'batch click moves selection and stays');
    ok($('batchBar').textContent.includes('直接拖动所选图'),'batch hint explains direct drag alternative');

    await seed();let transfer=dragStart('a');
    ok(galleryDrag.moveIds.length===1&&!$('galleryDropHint').hidden&&$('galleryDropHint').textContent.includes('1 张'),'single drag reveals drop strip and count');
    ok($('galleryRecentFilters').classList.contains('folder-drop-active')&&getComputedStyle($('galleryRecentFilters')).display==='grid'&&capsule('乙').getBoundingClientRect().height>=58,'drop zone expands into large folder grid cards');
    const dest=capsule('乙');dest.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:transfer}));
    ok(dest.classList.contains('folder-drop-hover')&&!capsule('')&&$('galleryDropHint').textContent.includes('释放以移入「乙」'),'folder drop card highlights and previews target name');

    ok(getComputedStyle(dest.querySelector('span')).pointerEvents==='none','card children never intercept drag hit testing');
    ok(getComputedStyle(dest.querySelector('.folder-drop-action')).visibility==='visible'&&dest.textContent.includes('释放以移入此文件夹'),'hover reveals reserved inline instruction');
    ok(parseFloat(getComputedStyle(dest).borderTopWidth)>=2&&getComputedStyle(dest).borderTopStyle==='solid','high contrast solid hover border');

    const luminance=color=>color.match(/[\d.]+/g).slice(0,3).map(value=>Number(value)/255).map(value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4).reduce((sum,value,index)=>sum+value*[.2126,.7152,.0722][index],0);
    const contrastNode=dest.cloneNode(true);contrastNode.style.transition='none';dest.parentNode.append(contrastNode);
    const contrastStyle=getComputedStyle(contrastNode),light=luminance(contrastStyle.color),dark=luminance(contrastStyle.backgroundColor);
    ok((Math.max(light,dark)+.05)/(Math.min(light,dark)+.05)>=4.5,'hover foreground/background contrast at least 4.5:1');
    contrastNode.remove();
    const targetHint=$('galleryDropHint').textContent;
    dest.dispatchEvent(new DragEvent('dragleave',{bubbles:true,relatedTarget:dest.querySelector('small'),dataTransfer:transfer}));
    ok(dest.classList.contains('folder-drop-hover')&&$('galleryDropHint').textContent===targetHint,'crossing card icon or text does not flicker');
    const inside=dest.getBoundingClientRect();
    dest.dispatchEvent(new DragEvent('dragleave',{bubbles:true,clientX:inside.left+5,clientY:inside.top+5,dataTransfer:transfer}));
    ok(dest.classList.contains('folder-drop-hover'),'null relatedTarget inside card preserves hover');
    dest.dispatchEvent(new DragEvent('dragleave',{bubbles:true,relatedTarget:$('gallery'),dataTransfer:transfer}));
    ok(!dest.classList.contains('folder-drop-hover')&&$('galleryDropHint').textContent.includes('拖动 1 张'),'leaving resets target and top hint');
    const more=$('galleryRecentFilters').querySelector('[data-more-folders]');
    more.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:transfer}));
    ok(more.classList.contains('folder-drop-hover')&&getComputedStyle(more.querySelector('.folder-drop-action')).visibility==='visible','more folders has equally clear hover target');
    $('galleryFolderBrowse').dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:transfer}));
    ok($('galleryFolderBrowse').getBoundingClientRect().height>=58&&!more.classList.contains('folder-drop-hover'),'top folder entry enlarged and only one target highlighted');
    ok(getComputedStyle($('galleryFolderBrowse'),'::after').content.includes('释放以选择目标文件夹'),'top entry displays honest choose-target instruction');
    await drop(dest,transfer);
    ok(allImages[0].folder==='乙'&&galleryFolder===null&&!galleryDrag,'single drag moves to folder capsule');
    ok($('galleryDropHint').hidden&&!$('galleryRecentFilters').classList.contains('folder-drop-active'),'drop clears hint and highlight');
    ok(calls.filter(c=>c[0]==='toast').at(-1)[1]==='已移入 乙（1 张）','concise drag success toast');

    await seed();batchSelecting=true;batchSelection=new Set(['a','b']);renderGallery();transfer=dragStart('b');
    ok(equal(galleryDrag.moveIds,['a','b'])&&imageButton('b').draggable&&$('galleryDropHint').textContent.includes('2 张'),'drag selected image carries full batch');
    ok(!galleryDrag.reorder,'multi-select drag never changes thumbnail order');
    await drop(capsule('乙'),transfer);
    ok(allImages.filter(im=>im.folder==='乙').length===3&&!batchSelection.size&&galleryFolder===null,'multi-drag moves all selected and clears moved selection');

    await seed();batchSelecting=true;batchSelection=new Set(['a','b']);renderGallery();transfer=dragStart('c');await drop(capsule('乙'),transfer);
    ok(equal(calls.filter(c=>c[0]==='move').at(-1)[1],['c'])&&equal([...batchSelection],['a','b']),'unselected dragged image moves alone');

    await seed();galleryFolder='甲';await refreshImages();transfer=dragStart('a');await drop($('galleryFolderBrowse'),transfer);
    ok($('moveDialog').open&&equal(moveTargetIds,['a']),'active folder selector also opens destination picker, avoiding a same-folder no-op');
    moveButton('乙').click();await settle();
    ok(allImages[0].folder==='乙'&&galleryFolder==='甲','selector drop chooses another folder without leaving current view');

    await seed();transfer=dragStart('a');await drop($('galleryFolderBrowse'),transfer);
    ok($('moveDialog').open&&equal(moveTargetIds,['a']),'all-folders button drop opens target picker');
    moveButton('乙').click();await settle();
    ok(allImages[0].folder==='乙','drop-to-picker completes with one target click');

    await seed();batchSelecting=true;batchSelection=new Set(['a','b']);renderGallery();transfer=dragStart('a');
    await drop($('galleryRecentFilters').querySelector('[data-more-folders]'),transfer);
    ok($('moveDialog').open&&equal(moveTargetIds,['a','b']),'more folders drop keeps entire batch');
    moveButton('目录12').click();await settle();
    ok(allImages.filter(im=>im.folder==='目录12').length===2,'more folders can move to any target');

    await seed();galleryRecentFilters=[{kind:'folder',name:'乙'}];renderGalleryNavigation();transfer=dragStart('a');await drop(capsule('乙'),transfer);
    ok(allImages[0].folder==='乙','recent folder capsule is also a drop target');

    await seed();const orderBefore=countCalls('reorder');transfer=dragStart('a');
    const target=imageButton('c'),rect=target.getBoundingClientRect();
    target.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:transfer,clientX:rect.right-1,clientY:rect.top+rect.height/2}));
    ok(target.closest('.thumb-item').classList.contains('drop-after'),'single-thumbnail ordering feedback retained');
    target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer,clientX:rect.right-1}));await settle();
    ok(countCalls('reorder')===orderBefore+1&&equal(images.map(im=>im.id),['b','c','a']),'single-thumbnail drag persists original reorder semantics');

    await seed();batchSelecting=true;batchSelection=new Set(['a','b']);renderGallery();const noReorder=countCalls('reorder');transfer=dragStart('a');await drop(imageButton('c'),transfer);
    ok(countCalls('reorder')===noReorder&&equal(images.map(im=>im.id),['a','b','c']),'multi drag onto thumbnail does not reorder or move');

    await seed();taskIds.add('a');renderGallery();transfer=dragStart('a');
    ok(!!galleryDrag&&!galleryDrag.reorder,'running-task image may move but cannot reorder task placement');
    await drop(capsule('乙'),transfer);
    ok(allImages[0].folder==='乙'&&taskIds.has('a'),'moving task image does not cancel its task');

    await seed();transfer=dragStart('a');const movesBefore=countCalls('move');imageButton('a').dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:transfer}));
    ok(!galleryDrag&&$('galleryDropHint').hidden&&countCalls('move')===movesBefore,'cancelled drag does not move anything');
    const external=new DataTransfer();external.setData('text/plain','a');await drop(capsule('甲'),external);
    ok(countCalls('move')===movesBefore,'external text drop cannot trigger a gallery move');

    await seed();batchSelecting=true;batchSelection=new Set(['a','b']);renderGallery();rejectMove=true;transfer=dragStart('a');await drop(capsule('乙'),transfer);rejectMove=false;
    ok(equal([...batchSelection],['a','b'])&&allImages[0].folder==='甲'&&!movingImages,'failed drag leaves selection and images intact, releases busy state');

    await seed();let release;releaseMove=new Promise(resolve=>release=resolve);$('moveImageBtn').click();const countBefore=countCalls('move');
    moveButton('乙').click();await tick();moveButton('甲').click();
    ok(countCalls('move')===countBefore+1&&$('moveDialogClose').disabled,'busy move prevents repeated clicks and close');
    release();releaseMove=null;await settle();
    ok(!movingImages&&!$('moveDialog').open,'busy state clears after completed move');

    await seed();galleryFolder='甲';archiveFolder='甲';workflow={folder:'甲'};generationJobs.set('live',{folder:'甲',cancelled:false});failedGenerationJobs.set('failed',{folder:'甲'});
    openFolderManagement('rename','甲');$('folderRenameInput').value='新名';await confirmFolderManagement();
    ok(galleryFolder==='新名'&&archiveFolder==='新名'&&workflow.folder==='新名'&&selected.folder==='新名','management still syncs view/archive/workflow/selected path');
    ok(generationJobs.get('live').folder==='新名'&&!generationJobs.get('live').cancelled&&failedGenerationJobs.get('failed').folder==='新名','management preserves running and failed task mapping');
    openFolderManagement('merge','新名');$('folderMergeTarget').value=JSON.stringify('乙');await confirmFolderManagement();
    ok(galleryFolder==='乙','merge still available in management');
    openGalleryBrowse('folder');$('galleryBrowseManage').click();await $('cleanupFoldersBtn').onclick();
    ok($('folderManageDialog').open&&$('folderManageText').textContent.includes('空'),'empty cleanup still confirms names');
    await confirmFolderManagement();ok(countCalls('cleanup')>0,'confirmed empty cleanup still executes');
    openFolderRemoval('乙');await $('removeFolderConfirm').onclick();
    ok(galleryFolder===''&&allImages.every(im=>im.folder===''),'delete classification retains images in uncategorized');

    await seed();for(let i=1;i<=9;i++)await chooseGalleryFilter('folder','目录'+i);
    ok(galleryRecentFilters.length===6,'recent browsing remains bounded to six');
    ok(!errors.length,'no uncaught errors across simplified UI and drag routes');


    // 2.0.64: two-level controls, references and direct drop targets.
    await seed();folderNames.push('角色1','角色1/变种','角色1/泳装','变种');
    allImages[0].folder='角色1/变种';selected={...allImages[0]};await refreshImages();
    const archiveOptions=[...$('archiveFolder').options];
    const parentIndex=archiveOptions.findIndex(o=>o.value===JSON.stringify('角色1'));
    ok(archiveOptions[0].textContent==='按角色自动'&&archiveOptions[1].textContent.includes('未分类'),'archive auto/root options retained');
    ok(archiveOptions[parentIndex+1].textContent.includes('└')&&archiveOptions[parentIndex+1].textContent.includes('变种'),'archive child indented directly after parent');
    ok(!$('archiveSubfolderMode').checked,'subfolder mode initially off');
    $('archiveSubfolderMode').checked=true;await $('archiveSubfolderMode').onchange();
    ok(equal(calls.at(-1),['subfolder',true])&&!$('archiveSubfolderMode').disabled,'subfolder switch persists immediately');
    $('archiveSubfolderMode').checked=false;await $('archiveSubfolderMode').onchange();
    ok(equal(calls.at(-1),['subfolder',false]),'subfolder switch can persist legacy mode');
    openGalleryBrowse('folder');
    const childRow=[...$('galleryBrowseList').querySelectorAll('[data-value]')].find(n=>JSON.parse(n.dataset.value)==='角色1/变种');
    ok(childRow.textContent.includes('└')&&childRow.querySelector('span').title==='角色1 / 变种','browser shows hierarchy with full path title');
    for(const query of ['角色1','变种','角色1/变种']){
      $('galleryBrowseSearch').value=query;$('galleryBrowseSearch').oninput();
      ok([...$('galleryBrowseList').querySelectorAll('[data-value]')].some(n=>JSON.parse(n.dataset.value)==='角色1/变种'),'folder search matches '+query);
    }
    $('galleryBrowseDialog').close();await settle();
    galleryFolder='角色1/变种';archiveFolder='角色1/泳装';workflow={folder:'角色1/变种'};
    galleryFolderPreferences.pinned=['角色1/变种'];recentMoveTargets=['角色1/泳装'];galleryRecentFilters=[{kind:'folder',name:'角色1/变种'}];
    generationJobs.set('tree-live',{folder:'角色1/变种',cancelled:false});failedGenerationJobs.set('tree-failed',{folder:'角色1/泳装'});
    openFolderManagement('rename','角色1');$('folderRenameInput').value='殇';await confirmFolderManagement();
    ok(folderNames.includes('殇/变种')&&galleryFolder==='殇/变种'&&archiveFolder==='殇/泳装'&&workflow.folder==='殇/变种','parent rename synchronizes descendants and destinations');
    ok(selected.folder==='殇/变种'&&selected.path.includes('殇/变种'),'parent rename reloads selected child path');
    ok(galleryFolderPreferences.pinned.includes('殇/变种')&&recentMoveTargets.includes('殇/泳装')&&galleryRecentFilters.some(x=>x.name==='殇/变种'),'parent rename maps pins and both recent lists');
    ok(generationJobs.get('tree-live').folder==='殇/变种'&&!generationJobs.get('tree-live').cancelled&&failedGenerationJobs.get('tree-failed').folder==='殇/泳装','parent rename maps live and failed tasks without cancellation');
    openFolderManagement('rename','变种');$('folderRenameInput').value='细分';$('folderRenameParent').value='殇';await confirmFolderManagement();
    ok(folderNames.includes('殇/细分')&&!folderNames.includes('变种'),'rename parent picker reparents flat folder');
    draft={characters:[]};$('newFolderBtn').click();
    ok([...$('folderParent').options].every(o=>!o.value.includes('/'))&&$('folderParent').value==='','create parent picker only lists top levels and defaults to top');
    $('folderName').value='夏装';$('folderParent').value='殇';$('folderName').oninput();
    ok($('folderPathPreview').textContent==='将创建：殇 / 夏装','create previews complete parent/child path');
    await $('confirmFolder').onclick();
    ok(folderNames.includes('殇/夏装')&&archiveFolder==='殇/夏装'&&!$('folderDialog').open,'parent picker creates child and selects archive destination');
    $('newFolderBtn').click();$('folderParent').value='甲';$('folderName').value='殇/冬装';$('folderName').oninput();
    ok($('folderParent').disabled&&$('folderPathPreview').textContent==='将创建：殇 / 冬装','explicit two-level input takes precedence without duplicate parent');
    await $('confirmFolder').onclick();ok(folderNames.includes('殇/冬装')&&archiveFolder==='殇/冬装','direct path creates child');
    galleryFolder=null;selected={...allImages[0]};await refreshImages();$('moveImageBtn').click();
    ok(moveButton('殇/变种').textContent.includes('殇 / 变种'),'move targets show complete hierarchy');
    $('moveFolderSearch').value='殇/新变种';$('moveFolderSearch').oninput();$('moveCreateTarget').click();await settle();
    ok(allImages[0].folder==='殇/新变种','one-step move creates two-level destination');
    galleryFolderPreferences.pinned=['殇/泳装'];await refreshImages();const treeTransfer=dragStart('a');
    ok(capsule('殇/泳装').textContent.includes('殇 / 泳装'),'large drop card shows full two-level label');
    await drop(capsule('殇/泳装'),treeTransfer);
    ok(allImages[0].folder==='殇/泳装'&&!galleryDrag,'gallery card drop moves directly into child folder');
    await seed();

    const pageWidthBeforePresets=document.documentElement.scrollWidth;
    const saved=[];
    draft=ensurePromptCores({model:'nai-diffusion-5-full',positive:'loli, landscape',negative:'',characters:[]});
    api.save_send_filter=async value=>{saved.push(clone(value));return value;};
    sendFilter={enabled:true,minor_protection:true,scene_positive:'custom scene, 2::red hair ribbon::',scene_negative:'custom negative',character_positive:'custom character',character_negative:'custom char negative'};
    advancedPromptsEnabled=true;renderAdvancedPrompts();renderSendFilter();bindSendFilterControls();
    const assertFilterFits=()=>{
      const bar=document.querySelector('.topbar'),dialog=$('sendFilterDialog');
      ok(bar.scrollWidth<=bar.clientWidth&&document.documentElement.scrollWidth<=innerWidth,'topbar and document fit at '+innerWidth);
      ok(dialog.open&&dialog.clientWidth>0&&dialog.scrollWidth<=dialog.clientWidth,'open filter dialog has zero horizontal overflow at '+innerWidth);
      ok(document.querySelector('.topbar-left').getBoundingClientRect().right<=document.querySelector('.top-actions').getBoundingClientRect().left,'topbar groups do not overlap');
      ok(getComputedStyle(dialog).color!==getComputedStyle(dialog).backgroundColor,'filter dialog text contrasts with background');
    };
    api.preview_send_filter=async(context,current,rules)=>{calls.push(['filter-preview',clone(rules)]);return {context:filterOutboundContext(context,rules),draft:current};};
    advancedPromptsEnabled=false;renderAdvancedPrompts();
    $('topSendFilterToggle').click();await saveChain;
    ok(!sendFilter.enabled&&!effectiveSendFilter().enabled&&$('topSendFilterSettingsBtn').hidden&&saved.at(-1).enabled===false,'top filter disables and persists independently of advanced prompts');
    $('topSendFilterToggle').click();await saveChain;
    ok(sendFilter.enabled&&effectiveSendFilter().enabled&&!$('topSendFilterSettingsBtn').hidden&&saved.at(-1).enabled===true,'top filter enables and persists independently of advanced prompts');
    $('topSendFilterSettingsBtn').click();await settle();assertFilterFits();
    ok(['sendFilterBox','characterSendFilterBox','sendFilterAIHub','sendFilterPresets','sendFilterMinorProtection','sendFilterPreview','characterSendFilterList','characterRulePositive','characterRuleNegative','characterSendFilterPreview'].every(id=>$('sendFilterDialog').contains($(id))),'complete legacy filter controls moved into one top dialog');
    ok(!document.querySelector('.editor #sendFilterBox')&&!document.querySelector('.editor #characterSendFilterBox'),'filter panels occupy no editor space');
    ok($('topSendFilterSettingsBtn').getAttribute('aria-expanded')==='true','filter settings entry reports open state');
    $('sendFilterBox').open=true;
    const preset=term=>[...$('sendFilterPresetGroups').querySelectorAll('input')].find(input=>input.dataset.preset===term);
    ok($('sendFilterPresets').open&&$('sendFilterPresetGroups').querySelectorAll('input').length>=30,'preset panel expanded with grouped safety terms');
    preset('child').click();await saveChain;
    ok(sendFilter.scene_positive.includes('child')&&sendFilter.character_positive.includes('child')&&!sendFilter.scene_negative.includes('child'),'one click immediately writes default positive regions');
    ok(sendFilter.scene_positive.includes('2::red hair ribbon::')&&saved.at(-1).scene_positive===sendFilter.scene_positive,'custom weighted rule preserved and panel change persisted');
    preset('child').click();await saveChain;
    ok(!sendFilter.scene_positive.includes('child')&&sendFilter.scene_positive.includes('custom scene'),'uncheck removes only selected preset');
    $('sendFilterPresetAll').click();await saveChain;
    ok([...$('sendFilterPresetGroups').querySelectorAll('input')].every(input=>input.checked),'select all checks every preset');
    const full=sendFilter.scene_positive;$('sendFilterPresetAll').click();await saveChain;
    ok(sendFilter.scene_positive===full,'select all repeated does not duplicate');
    $('sendFilterPresetNone').click();await saveChain;
    ok(!preset('child').checked&&sendFilter.scene_positive==='custom scene, 2::red hair ribbon::'&&sendFilter.character_positive==='custom character','clear all retains custom text and weights');
    $('sendFilterScenePositive').value='custom scene, 2::CHILD::';$('sendFilterScenePositive').dispatchEvent(new Event('input',{bubbles:true}));await saveChain;
    ok(preset('child').indeterminate&&!preset('child').checked,'partial regional selection is visibly mixed');
    $('sendFilterCharacterPositive').value='custom character, child';$('sendFilterCharacterPositive').dispatchEvent(new Event('input',{bubbles:true}));await saveChain;
    ok(preset('child').checked&&!preset('child').indeterminate,'manual input reflects normalized weighted preset in both regions');
    $('sendFilterCharacterPositive').value='custom character';$('sendFilterCharacterPositive').dispatchEvent(new Event('input',{bubbles:true}));await saveChain;
    ok(preset('child').indeterminate,'manual deletion updates checkbox immediately');
    $('sendFilterPresetTarget').value='scene_negative';$('sendFilterPresetTarget').dispatchEvent(new Event('change'));preset('schoolgirl').click();await saveChain;
    ok(sendFilter.scene_negative.includes('schoolgirl')&&!sendFilter.character_negative.includes('schoolgirl'),'single-region target is explicit');
    $('sendFilterPresetTarget').value='all';$('sendFilterPresetTarget').dispatchEvent(new Event('change'));$('sendFilterPresetAll').click();await saveChain;
    ok(Object.values(SEND_FILTER_FIELDS).every(key=>sendFilter[key].includes('loli')),'all-region target writes four fields');
    const persisted=clone(saved.at(-1));sendFilter={...persisted,scene_positive:''};renderSendFilter();sendFilter=clone(persisted);renderSendFilter();
    ok(preset('child').checked,'saved rules rebuild preset state on reopen');
    $('sendFilterMinorProtection').click();await saveChain;
    ok(saved.at(-1).minor_protection===false,'compliance toggle persisted independently');
    $('sendFilterMinorProtection').click();await saveChain;
    ok(filterOutboundText('cute l-o-l-i, 1girl','scene_positive',effectiveSendFilter()).text==='1girl','front-end preview uses enhanced engine');
    advancedPromptsEnabled=false;
    ok(filterOutboundText('loli','scene_positive',effectiveSendFilter()).text==='','advanced master off still filters');
    advancedPromptsEnabled=true;sendFilter.enabled=false;
    ok(filterOutboundText('loli','scene_positive',effectiveSendFilter()).text==='loli','send filter off does not filter');
    const local=workspaceSendFilter();local.scene_positive='custom scene';
    ok(!effectiveSendFilter().enabled&&filterOutboundText('custom scene','scene_positive',effectiveSendFilter()).text==='custom scene','master off disables current-image rules too');
    local.scene_positive='';
    sendFilter.enabled=true;renderSendFilter();$('topSendFilterSettingsBtn').click();
    $('sendFilterPreview').open=true;await showSendFilterPreview();
    ok(calls.at(-1)[0]==='filter-preview'&&calls.at(-1)[1].enabled,'normal-mode preview receives enabled rules with advanced prompts off');
    $('sendFilterPreview').open=false;
    $('sendFilterDialogClose').click();await settle();
    ok(!$('sendFilterDialog').open&&document.activeElement===$('topSendFilterSettingsBtn'),'close returns focus to settings: '+document.activeElement.id+' open='+$('sendFilterDialog').open);
    $('topSendFilterSettingsBtn').click();$('sendFilterDialog').requestClose();await settle();
    ok(!$('sendFilterDialog').open,'native cancel close path closes filter dialog');
    advancedPromptsEnabled=true;renderAdvancedPrompts();

    const restoreSettings={enabled:true,minor_protection:true,scene_positive:'red hair',scene_negative:'',character_positive:'red hair',character_negative:''};
    const source=ensurePromptCores({model:'nai-diffusion-5-full',positive:'2::red hair, loli::',negative:'',characters:[{name:'Alice',positive:'{red hair, child}',negative:''}]});
    const original=JSON.stringify(source);
    const response={positive:'solo',negative:'',characters:[{id:1,name:'Alice',positive:'adult',negative:''}]};
    const plan=planChatReplacement(response,source,null,restoreSettings,null,true);
    ok(plan.draft.positive.includes('2::red hair')&&plan.draft.positive.includes('loli::'),'real plan restores ordinary and enhanced filtered tags with original weights');
    ok(plan.draft.characters[0].positive.includes('{red hair')&&plan.draft.characters[0].positive.includes('child}'),'real plan keeps per-character weighted restoration for all filtered hits');
    ok(JSON.stringify(source)===original,'filter and replacement planning never mutate original draft');
    const onlyRisk=ensurePromptCores({model:'nai-diffusion-5-full',positive:'2::l-o-l-i::',negative:'',characters:[]});
    const empty={positive:'',negative:'',characters:[]};
    ok(planChatReplacement(empty,onlyRisk,null,restoreSettings,null,true).draft.positive==='2::l-o-l-i::','enhanced-only filtered tag restores with original weight on empty reply');
    onlyRisk.core.positive='{child}';onlyRisk.positive='';
    const corePlan=planChatReplacement({...empty,core:{positive:'',negative:''}},onlyRisk,null,restoreSettings,null,true);
    ok(corePlan&&corePlan.draft.core.positive==='{child}','core filtered tag restores cleanly on empty core reply');
    const box=$('sendFilterPresets');
    ok(box.scrollWidth<=box.clientWidth+1&&document.documentElement.scrollWidth<=Math.max(innerWidth,pageWidthBeforePresets),'preset panel has no horizontal overflow at '+innerWidth+' '+JSON.stringify({box:[box.clientWidth,box.scrollWidth],root:document.documentElement.scrollWidth,before:pageWidthBeforePresets,wide:[...box.querySelectorAll('*')].filter(n=>n.scrollWidth>box.clientWidth).map(n=>[n.tagName,n.id,n.clientWidth,n.scrollWidth])}));

    // 2.0.62: Continuous custom count (up to 50) & Novel-to-images panel beside Continuous button.
    api.continuous_last=async ()=>null;
    if(!$('reversePromptPanel')){
      const host=document.createElement('div');host.id='reversePromptPanel';
      (document.querySelector('.ai-pane')||document.body).append(host);
    }
    if(!$('continuousOpen'))await bindContinuousGeneration();
    ok($('continuousOpen')&&$('novelGenOpen')&&$('continuousOpen').nextElementSibling===$('novelGenOpen'),'novel-to-images button sits directly beside continuous generation button');
    $('continuousOpen').click();
    ok(!$('continuousPanel').hidden&&$('novelGenPanel').hidden,'clicking continuous opens continuous panel only');
    $('continuousCountRange').value='37';$('continuousCountRange').dispatchEvent(new Event('input',{bubbles:true}));
    ok($('continuousCount').value==='37'&&continuousConfig().count===37,'continuous custom range updates count up to 50');
    $('continuousCount').value='50';$('continuousCount').dispatchEvent(new Event('input',{bubbles:true}));
    ok($('continuousCountRange').value==='50'&&continuousConfig().count===50,'continuous custom count supports 50 max');
    $('continuousOpening').value='起点草稿';
    $('novelGenOpen').click();
    ok(!$('novelGenPanel').hidden&&$('continuousPanel').hidden,'clicking novel opens novel panel and collapses continuous without losing draft');
    $('novelText').value='夜色降临，主角推开古旧的图书馆大门，发现一盏悬浮的蓝灯。';
    $('novelText').dispatchEvent(new Event('input',{bubbles:true}));
    ok($('novelTextCount').textContent.includes('28'),'novel textarea updates character count live');
    $('novelCount').value='1';$('novelCount').dispatchEvent(new Event('change',{bubbles:true}));
    ok($('novelCountRange').value==='1'&&sequenceReadConfig('novel').count===1,'novel count allows 1 frame');
    $('novelCount').value='80';$('novelCount').dispatchEvent(new Event('change',{bubbles:true}));
    ok($('novelCount').value==='50'&&$('novelCountRange').value==='50','novel custom count clamps cleanly to 50 max');
    ok($('novelBaseSource').textContent.length>0,'novel panel clearly indicates current image attachment status');
    $('continuousOpen').click();
    ok($('continuousOpening').value==='起点草稿','switching panels preserves continuous draft text');
    setContinuousPanelVisible(false);
    ok($('continuousPanel').hidden&&$('novelGenPanel').hidden,'closing collapses both sequence panels');

    // 2.0.63: Drag saved artist style card/preview image directly to right viewer/gallery.
    const artistImports=[],artistThumb=allImages[0].thumb;
    api.artist_styles=async ()=>[
      {id:'a1'.padEnd(24,'0'),name:'星夜收藏',text:'artist:star',category:'v5_artist',section_known:true,has_example:true,thumb:artistThumb,prompt_data:{positive:'artist:star',negative:'lowres',characters:[]}},
      {id:'a2'.padEnd(24,'0'),name:'无例图条目',text:'artist:none',category:'v5_artist',section_known:true,has_example:false,thumb:null,prompt_data:null},
    ];
    api.artist_categories=async ()=>[{id:'v5_artist',label:'V5 画师'}];
    api.artist_style_example=async ()=>artistThumb;
    api.artist_style_import_to_gallery=async (sid,folder=null)=>{artistImports.push({sid,folder});return {id:'a',title:'星夜收藏',folder:folder||'',existed:false};};
    api.load_image_draft=async ()=>ensurePromptCores({model:'nai-diffusion-5-full',positive:'artist:star',negative:'lowres',characters:[]});
    bindArtistStyles();await loadArtistStyles(false);showArtistPanel(false);
    const dragCard=$('artistList').querySelector('.artist-card[data-id="'+'a1'.padEnd(24,'0')+'"]');
    const noImgCard=$('artistList').querySelector('.artist-card[data-id="'+'a2'.padEnd(24,'0')+'"]');
    ok(dragCard&&dragCard.draggable===true&&noImgCard&&noImgCard.draggable===false,'artist cards with examples are draggable while text-only cards are not');
    const viewer=document.querySelector('section.viewer');
    const artistDt=new DataTransfer();
    dragCard.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:artistDt}));
    ok(viewer.classList.contains('artist-drop-ready')&&!$('artistGalleryDropHint').hidden,'dragging artist card activates right viewer drop zone');
    viewer.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:artistDt}));
    ok(viewer.classList.contains('artist-drop-hover')&&$('artistGalleryDropHint').textContent.includes('含完整提示词'),'hovering right viewer highlights and previews full prompt import');
    viewer.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:artistDt}));
    await settle();
    ok(artistImports.length===1&&artistImports[0].sid==='a1'.padEnd(24,'0')&&artistImports[0].folder===null,'dropping artist card on viewer imports into gallery');
    ok(!viewer.classList.contains('artist-drop-hover')&&$('artistGalleryDropHint').hidden&&!$('artistPanel').hidden,'drop clears highlights and keeps artist panel open for further drags');
    await previewArtistStyle('a1'.padEnd(24,'0'));
    ok($('artistPreviewImage').draggable===true,'inline artist preview image is also draggable');
    const previewDt=new DataTransfer();
    $('artistPreviewImage').dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:previewDt}));
    await seed();
    const targetCapsule=capsule('甲');
    targetCapsule.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:previewDt}));
    ok($('artistGalleryDropHint').textContent.includes('甲'),'hovering folder capsule previews direct folder import');
    targetCapsule.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:previewDt}));
    await settle();
    ok(artistImports.length===2&&artistImports[1].folder==='甲','dropping preview image onto folder capsule imports directly into that folder');
    folderNames.push('殇','殇/变种');galleryFolderPreferences.pinned=['殇/变种'];await refreshImages();
    const childArtistDt=new DataTransfer();
    $('artistPreviewImage').dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:childArtistDt}));
    await drop(capsule('殇/变种'),childArtistDt);
    ok(artistImports.length===3&&artistImports[2].folder==='殇/变种','artist preview drop keeps full two-level destination');
    closeArtistPreview();closeArtistPanel();


    // Follow-up: management inline rename consumes the server's exact prefix mapping.
    await seed();folderNames.push('角色1','角色1/角色1 + 变种','角色1/草稿');
    allImages[0].folder='角色1/角色1 + 变种';selected={...allImages[0]};
    archiveFolder='角色1/角色1 + 变种';galleryFolderPreferences.pinned=['角色1/角色1 + 变种'];
    recentMoveTargets=['角色1/角色1 + 变种'];workflow={folder:'角色1/角色1 + 变种'};
    generationJobs.set('prefix-live',{folder:'角色1/角色1 + 变种'});failedGenerationJobs.set('prefix-failed',{folder:'角色1/角色1 + 变种'});
    await refreshImages();openGalleryBrowse('folder');$('galleryBrowseManage').click();
    const folderRow=name=>[...$('galleryBrowseList').querySelectorAll('[data-value]')].find(n=>JSON.parse(n.dataset.value)===name);
    folderRow('角色1').querySelector('span').click();
    let inline=$('galleryBrowseList').querySelector('.folder-inline-name');
    ok(inline&&inline.value==='角色1'&&inline.selectionStart===0&&inline.selectionEnd===3&&!$('folderManageDialog').open,'one click edits folder segment inline with all text selected');
    inline.value='殇';inline.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await settle();
    ok(folderNames.includes('殇/殇 + 变种')&&folderNames.includes('殇/草稿'),'inline parent rename replaces matching child prefix only');
    ok(archiveFolder==='殇/殇 + 变种'&&workflow.folder==='殇/殇 + 变种'&&selected.folder==='殇/殇 + 变种','exact renames map updates archive workflow and selected child');
    ok(galleryFolderPreferences.pinned.includes('殇/殇 + 变种')&&recentMoveTargets.includes('殇/殇 + 变种')&&generationJobs.get('prefix-live').folder==='殇/殇 + 变种'&&failedGenerationJobs.get('prefix-failed').folder==='殇/殇 + 变种','exact renames map updates pins recent and live/failed tasks');
    folderRow('殇/草稿').querySelector('span').click();inline=$('galleryBrowseList').querySelector('input');
    ok(inline.value==='草稿','child inline editor selects leaf only');
    inline.value='取消';inline.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await settle();
    ok(folderNames.includes('殇/草稿')&&!$('galleryBrowseList').querySelector('input'),'Escape cancels folder inline rename');
    const renamesBefore=countCalls('rename');
    for(const value of ['草稿','']){
      folderRow('殇/草稿').querySelector('span').click();inline=$('galleryBrowseList').querySelector('input');inline.value=value;inline.blur();await settle();
    }
    ok(countCalls('rename')===renamesBefore,'empty and unchanged inline names do not call backend');
    folderRow('殇/草稿').querySelector('span').click();inline=$('galleryBrowseList').querySelector('input');inline.value='线稿';inline.blur();await settle();
    ok(folderNames.includes('殇/线稿')&&!folderOperationBusy,'blur commits child rename without a dialog');
    folderRow('殇/线稿').querySelector('span').click();inline=$('galleryBrowseList').querySelector('input');inline.value='输入中';
    inline.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true}));
    ok(!!$('galleryBrowseList').querySelector('input'),'IME Enter does not submit folder rename');
    inline.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await settle();
    const realRename=api.rename_folder;api.rename_folder=async()=>{throw new Error('inline fixture refusal');};
    folderRow('殇/线稿').querySelector('span').click();inline=$('galleryBrowseList').querySelector('input');inline.value='失败';inline.blur();await settle();
    ok(folderNames.includes('殇/线稿')&&!folderOperationBusy&&!folderInlineEdit&&calls.at(-1)[0]==='toast','failed inline rename reports error and restores usable row');api.rename_folder=realRename;
    ok($('galleryBrowseList').textContent.includes('重命名'),'parent-picker dialog action remains available alongside inline editing');
    $('galleryBrowseDialog').close();await settle();

    // Persisted opt-in setting defaults off for old two-key state.
    let storedCharacterSettings={mode:'prompt',auto_generate:true};const settingWrites=[];
    api.character_sort_settings=async()=>clone(storedCharacterSettings);
    api.save_character_sort_settings=async value=>{settingWrites.push(clone(value));storedCharacterSettings=clone(value);return clone(value);};
    api.image_organizing_settings=async()=>({repeat:'skip',parallel_count:4,operation:'organize',scope:'all'});
    api.ai_workspace_state=async()=>({active:'offline',profiles:{offline:{model:'m',options:{}}}});
    await bindImageNaming();
    ok(!$('autoRenameFolderRole').checked&&$('autoRenameFolderRole').parentElement.textContent==='命中已有文件夹自动改名','new rename switch is concise and defaults off with legacy settings');
    $('autoRenameFolderRole').checked=true;await $('autoRenameFolderRole').onchange();
    ok(storedCharacterSettings.auto_rename_folder_role===true&&storedCharacterSettings.mode==='prompt'&&storedCharacterSettings.auto_generate===true,'rename setting persists without changing source or auto-generation');
    characterSortSettings=await api.character_sort_settings();syncCharacterSortingUI();
    ok($('autoRenameFolderRole').checked,'persisted rename setting restores on reload');
    const oldReady=imageNamingReady,oldNamingState=imageNamingState;
    imageNamingReady=()=>true;imageNamingState={active:'fixture',profiles:{fixture:{model:'m',options:{}}}};
    const capturedSelection=imageNamingSelection(true);characterSortSettings.auto_rename_folder_role=false;
    ok(capturedSelection.autoRenameFolderRole===true,'batch naming selection captures option instead of reading later toggles');
    imageNamingReady=oldReady;imageNamingState=oldNamingState;syncCharacterSortingUI();
    $('autoRenameFolderRole').checked=false;await $('autoRenameFolderRole').onchange();
    ok(storedCharacterSettings.auto_rename_folder_role===false,'rename setting can be switched back to legacy mode');

    // Real role-tab handlers and real bound-draft persistence, with unrelated presentation isolated.
    await seed();const draftWrites=[];
    api.save_draft=async value=>{draftWrites.push(clone(value));return {saved:true,image_id:null};};
    flush=originalFlush;workflowActive=false;draftImageId=null;activeCharacter=0;
    const renderHooks=[renderCoreFields,schedulePromptTokens,refreshPromptTags,renderPresetUndo,renderV2ParameterDiff,scheduleSendFilterPreview];
    renderCoreFields=()=>{};schedulePromptTokens=()=>{};refreshPromptTags=()=>{};renderPresetUndo=()=>{};renderV2ParameterDiff=()=>{};scheduleSendFilterPreview=()=>{};
    draft=ensurePromptCores({model:'nai-diffusion-5-full',positive:'keep scene',negative:'keep negative',characters:[{name:'角色 1',positive:'keep first',negative:'keep neg'},{name:'角色 2',positive:'keep second',negative:''}]});
    const originalRole=clone(draft.characters[0]);bindCharacterTabEditing();renderCharacters();
    $('characterTabs').querySelector('[data-char="0"]').click();let roleInput=$('characterTabs').querySelector('input');
    ok(roleInput&&roleInput.selectionStart===0&&roleInput.selectionEnd===4,'active role tab single click becomes selected inline text');
    roleInput.value='殇';roleInput.dispatchEvent(new Event('input',{bubbles:true}));
    ok(draft.characters[0].name==='殇'&&$('characterName').value==='殇','inline typing updates draft and existing name field immediately');
    roleInput.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await settle();
    ok(!$('characterTabs').querySelector('input')&&draftWrites.at(-1).characters[0].name==='殇','Enter commits role name through real save_draft');
    ok(equal({...draft.characters[0],name:originalRole.name},originalRole),'role rename preserves prompts cores and other character fields');
    $('characterTabs').querySelector('[data-char="1"]').click();
    ok(activeCharacter===1&&!$('characterTabs').querySelector('input'),'first click on inactive role only switches character');
    $('characterTabs').querySelector('[data-char="1"]').click();roleInput=$('characterTabs').querySelector('input');roleInput.value='任意命名角色';roleInput.dispatchEvent(new Event('input'));roleInput.blur();await settle();
    ok(draftWrites.at(-1).characters[1].name==='任意命名角色','blur commits role rename without extra button');
    $('characterTabs').querySelector('[data-char="0"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));roleInput=$('characterTabs').querySelector('input');
    ok(activeCharacter===0&&roleInput.value==='殇','double click arbitrary role starts inline edit');
    roleInput.value='取消的名称';roleInput.dispatchEvent(new Event('input'));roleInput.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await settle();
    ok(draft.characters[0].name==='殇'&&$('characterName').value==='殇'&&draftWrites.at(-1).characters[0].name==='殇','Escape restores and persists original role name');
    $('characterTabs').querySelector('[data-char="0"]').click();roleInput=$('characterTabs').querySelector('input');roleInput.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}));
    ok(!!$('characterTabs').querySelector('input'),'IME Enter does not submit role rename');roleInput.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await settle();
    // Created-role filtering: real controls and replacement planner, no network.
    const beforeCharacterPanelWidth=document.documentElement.scrollWidth;
    advancedPromptsEnabled=true;renderAdvancedPrompts();
    const workspaceRules=workspaceSendFilter();workspaceRules.enabled=false;
    sendFilter={enabled:true,minor_protection:false,scene_positive:'',scene_negative:'',character_positive:'private alias',character_negative:''};
    draft=ensurePromptCores({model:'nai-diffusion-5-full',positive:'scene',negative:'',characters:[{name:'private alias',positive:'2::private tag::, smile',negative:'private neg'},{name:'殇',positive:'private tag, wave',negative:''}]});
    draft.characters[0].core.positive='1.5::private core::';draft.characters[0].core.positive_locked=true;
    draft.characters[0].prompt_chunks.positive=[{id:'block1',name:'fixture',text:'3::private block::',enabled:true,locked:true}];
    activeCharacter=0;renderCharacters();renderSendFilter();bindCharacterSendFilter();
    ok(!$('characterSendFilterBox').open,'created-role filter starts collapsed');
    $('topSendFilterSettingsBtn').click();$('characterSendFilterBox').open=true;await settle();assertFilterFits();
    ok($('characterSendFilterSummary').textContent.includes('2 位')&&$('characterSendFilterSummary').textContent.includes('private alias'),'summary names current role and all created roles');
    ok($('characterSendFilterList').children.length===2,'all created roles listed in local filter panel');
    $('characterRulePositive').value='private tag, private core, private block';$('characterRulePositive').dispatchEvent(new Event('input'));await saveChain;
    $('characterRuleNegative').value='private neg';$('characterRuleNegative').dispatchEvent(new Event('input'));await saveChain;
    ok(saved.at(-1).character_rules['1'].positive.includes('private core'),'per-slot positive and negative rules persist without changing global rules');
    const localFilterSnapshot=clone(saved.at(-1)),unfiltered=clone(draft),outbound=filterOutboundDraft(draft,effectiveSendFilter());
    ok(outbound.characters[0].name==='角色 1'&&draft.characters[0].name==='private alias','role name filtered only on copy with stable placeholder');
    ok(outbound.characters[0].positive==='smile'&&outbound.characters[0].negative===''&&outbound.characters[0].core.positive===''&&outbound.characters[0].prompt_chunks.positive[0].text==='','per-role body core and blocks filtered together');
    ok(outbound.characters[1].positive==='private tag, wave','specific rules never leak into another role');
    ok($('characterSendFilterPreview').textContent.includes('private alias → 角色 1')&&$('characterSendFilterPreview').textContent.includes('殇 → 角色 2')&&$('characterSendFilterPreview').textContent.includes('词块正面'),'preview exposes every role name core body and block');
    const returned={positive:'new scene',negative:'',characters:[{id:1,name:'角色 1',positive:'wave',negative:'',core:{positive:'',negative:''}},{id:2,name:'角色 2',positive:'wave',negative:''}]};
    const planned=planChatReplacement(returned,draft,null,effectiveSendFilter()).draft;
    ok(planned.characters[0].name==='private alias'&&planned.characters[0].positive.includes('2::private tag::')&&planned.characters[0].negative==='private neg','AI aliases restore original name and weighted original body areas');
    ok(planned.characters[0].core.positive==='1.5::private core::'&&equal(planned.characters[0].prompt_chunks,draft.characters[0].prompt_chunks),'locked role core and blocks survive reply unchanged');
    ok(equal(draft,unfiltered),'replacement planning does not mutate original local role');
    let wrongRoleRejected=false;try{planChatReplacement({...returned,characters:[{...returned.characters[0],name:'殇'},returned.characters[1]]},draft,null,effectiveSendFilter());}catch(error){wrongRoleRejected=error.message.includes('人物对应');}
    ok(wrongRoleRejected,'conflicting existing reply identity is still rejected');
    {
      const originalDraft=clone(draft),names=['芙宁娜','Alice','殇'];
      const localRules={enabled:true,minor_protection:false,scene_positive:'',scene_negative:'',character_positive:'',character_negative:'',
        character_rules:Object.fromEntries(names.map((_,i)=>[String(i+1),{positive:'private body '+i+', private core '+i+', private block '+i,negative:'private negative '+i+', private core negative '+i}]))};
      const original=ensurePromptCores({model:'nai-diffusion-5-full',positive:'scene',negative:'',characters:names.map((name,i)=>({
        name,core_id:'identity-'+i,centers:[{x:0.2+i*0.2,y:0.5}],positive:'private body '+i+', pose',negative:'private negative '+i,
        core:{positive:'private core '+i,negative:'private core negative '+i,positive_locked:true,negative_locked:false},
        prompt_chunks:{positive:[{id:'block-'+i,name:'fixture',text:'private block '+i,enabled:true,locked:true}],negative:[]}}))});
      const snapshot=clone(original);draft=clone(original);
      const context=chatContext(),sent=filterOutboundContext(context,localRules);
      ok(equal(sent.characters.map(c=>c.name),['角色 1','角色 2','角色 3'])&&equal(sent.readonly.characters.map(c=>c.name),['角色 1','角色 2','角色 3']),'all existing context names become numbered aliases');
      ok(equal(filterOutboundContext(context,{...localRules,enabled:false}),context)&&equal(context.characters.map(c=>c.name),names),'disabled filter and original context retain every local name');
      for(const keep of [[0,2],[1,2],[1],[]])for(const compact of [false,true]){
        const response={positive:'landscape',negative:'',characters:keep.map((index,i)=>({id:compact?i+1:index+1,name:'角色'+(index+1),positive:'wave',negative:'',core:{positive:'ignored locked change',negative:''}}))};
        const restored=restoreOutboundResult(response,original,localRules);
        ok(equal(restored.characters.map(c=>c.source_index),keep)&&equal(restored.characters.map(c=>c.id),keep.map((_,i)=>i+1)),'deletion source slots survive '+keep+' compact='+compact);
        const planned=planChatReplacement(response,original,null,localRules).draft;
        ok(equal(planned.characters.map(c=>c.name),keep.map(i=>names[i])),'deleted roles never revive '+keep+' compact='+compact);
        ok(planned.characters.every((c,j)=>{
          const i=keep[j],before=original.characters[i];
          return c.core_id===before.core_id&&equal(c.centers,before.centers)&&equal(c.core,before.core)&&equal(c.prompt_chunks,before.prompt_chunks)
            &&c.positive.includes('private body '+i)&&c.negative.includes('private negative '+i)
            &&names.every((_,k)=>k===i||(!JSON.stringify(c).includes('private body '+k)&&!JSON.stringify(c).includes('private core '+k)&&!JSON.stringify(c).includes('private block '+k)&&!JSON.stringify(c).includes('private negative '+k)));
        }),'retained names identity centers locks chunks and protected words never cross slots '+keep+' compact='+compact);
        const normalized={...response,characters:keep.map((index,i)=>({...response.characters[i],id:i+1,name:names[index],source_index:index}))};
        ok(equal(planChatReplacement(normalized,original,null,localRules).draft,planned),'server source_index follows the same deletion plan '+keep+' compact='+compact);
        draft=clone(planned);activeCharacter=0;renderCharacters();
        ok($('characterTabs').querySelectorAll('[data-char]').length===keep.length,'role tabs refresh after deletion '+keep+' compact='+compact);
      }
      const ordinary=planChatReplacement({positive:'scene',negative:'',characters:[{id:3,name:'殇',positive:'wave',negative:''}]},original,null,{...localRules,enabled:false}).draft;
      ok(ordinary.characters.length===1&&ordinary.characters[0].core_id==='identity-2','unfiltered ordinary deletion also uses original source slot');
      const scene={basis:clone(original),actions:original.characters.map(c=>({positive:c.positive,negative:c.negative})),positive:'scene',negative:'',parameters:{}};
      let storyRejected=false;try{planChatReplacement({positive:'scene',negative:'',characters:[]},original,scene,localRules);}catch(error){storyRejected=error.message.includes('分镜');}
      ok(storyRejected,'story mode still rejects removal');
      let duplicateRejected=false;try{planChatReplacement({positive:'scene',negative:'',characters:[1,2].map(id=>({id,name:'角色 2',positive:'wave',negative:''}))},original,null,localRules);}catch(error){duplicateRejected=error.message.includes('人物对应');}
      ok(duplicateRejected,'duplicate sources are rejected rather than borrowing a deleted slot');
      let forgedRejected=false;try{planChatReplacement({positive:'scene',negative:'',characters:[{id:1,name:'角色 3',source_index:1,positive:'wave',negative:''}]},original,null,localRules);}catch(error){forgedRejected=error.message.includes('人物对应');}
      ok(forgedRejected,'contradictory source_index and identity are rejected');
      const emptyScene={...original,positive:'',negative:''};
      let emptyRejected=false;try{planChatReplacement({positive:'',negative:'',characters:[]},emptyScene,null,localRules);}catch(error){emptyRejected=error.message.includes('全部为空');}
      ok(emptyRejected,'deleted role protection does not validate a wholly empty scene');
      const add=planChatReplacement({positive:'scene',negative:'',characters:[{id:1,name:'殇',source_index:2,positive:'wave',negative:''},{id:2,name:'New role',source_index:null,positive:'smile',negative:''}]},original,null,localRules).draft;
      ok(add.characters.length===2&&add.characters[0].core_id==='identity-2'&&add.characters[1].name==='New role'&&!add.characters[1].positive.includes('private'),'delete plus add keeps new role independent of removed roles');
      const placeholders=clone(original);placeholders.characters.forEach((c,i)=>c.name='角色 '+(i+1));
      const rulesBefore=clone(localRules),globalRulesBefore=clone(sendFilter);
      for(const enabled of [false,true])for(const filtering of [false,true]){
        const rules={...localRules,enabled:filtering};
        const response={positive:'scene',negative:'',characters:[{id:1,name:'角色 1',positive:'wave',negative:''},{id:2,name:'角色 3',positive:'smile',negative:''}]};
        const restored=restoreOutboundResult(response,placeholders,rules);
        ok(equal(restored.characters.map(c=>[c.id,c.name,c.source_index]),[[1,'角色 1',0],[2,'角色 2',2]]),'default labels normalize after restoration '+enabled+filtering);
        const plan=planChatReplacement(restored,placeholders,null,rules,null,enabled);
        ok(equal(plan.draft.characters.map(c=>c.name),['角色 1','角色 2'])&&plan.draft.characters[1].core_id==='identity-2'&&equal(plan.draft.characters[1].prompt_chunks,placeholders.characters[2].prompt_chunks),'normalized server result keeps original core and chunks '+enabled+filtering);
        if(filtering)ok(plan.draft.characters[1].positive.includes('private body 2')&&!plan.draft.characters[1].positive.includes('private body 1'),'protected positive stays with source 3 '+enabled);
        const added=planChatReplacement({...response,characters:[...response.characters,{id:3,name:'狂三',positive:'new identity',negative:''}]},placeholders,null,rules,null,enabled).draft;
        ok(equal(added.characters.map(c=>c.name),['角色 1','角色 2','狂三'])&&added.characters[1].core_id==='identity-2'&&!JSON.stringify(added.characters[2]).includes('private'),'compact delete plus add has independent new identity '+enabled+filtering);
      }
      for(const originalName of ['角色 3','Alice'])for(const name of ['狂三','时崎狂三','人物 3','Role 3']){
        const current=clone(placeholders);current.characters[2].name=originalName;
        const response={positive:'scene',negative:'',characters:current.characters.map((c,i)=>({id:i+1,name:i===2?name:'角色 '+(i+1),positive:'pose',negative:''}))};
        const planned=planChatReplacement(response,current,null,localRules).draft;
        ok(planned.characters[2].name===(['狂三','时崎狂三'].includes(name)?name:originalName),'explicit name vs anonymous privacy alias '+originalName+name);
      }
      manualSlotChecks=async()=>{
      const savedDraft=clone(draft),savedActive=activeCharacter,savedRules=clone(sendFilter);
      for(const names of [['角色 1','角色 2','角色3'],['芙宁娜','Alice','狂三'],[' ','角色 2','角色 3']]){
        draft=clone(placeholders);draft.characters.forEach((c,i)=>{c.name=names[i];c.core.positive_locked=false;c.prompt_chunks.positive[0].locked=false;});
        const survivor=clone(draft.characters[2]);activeCharacter=1;renderCharacters();
        await $('removeCharacter').onclick();await flush();await saveChain;
        ok(equal(draft.characters.map(c=>c.name),names[0]==='芙宁娜'?['芙宁娜','狂三']:['角色 1','角色 2']),'manual remove renumbers only default labels '+names);
        ok(equal({...draft.characters[1],name:survivor.name},survivor),'manual remove retains exact surviving fields '+names);
      }
      ok(equal(sendFilter,savedRules),'manual deletion never mutates global slot presets');
      draft=savedDraft;activeCharacter=savedActive;renderDraft();
      };
      ok(equal(localRules,rulesBefore)&&equal(sendFilter,globalRulesBefore),'AI deletion never mutates global slot presets');
      ok(equal(original,snapshot),'all deletion plans leave original local draft bytes logically unchanged');
      draft=originalDraft;activeCharacter=0;renderCharacters();renderSendFilter();
    }
    $('characterSendFilterList').querySelector('[data-filter-character="1"]').click();
    ok(activeCharacter===1&&$('characterName').value==='殇'&&$('characterRulePositive').value==='','clicking role in filter list switches editor and rules');
    $('characterFilterPositive').value='private alias, global term';$('characterFilterPositive').dispatchEvent(new Event('input'));await saveChain;
    ok($('sendFilterCharacterPositive').value===sendFilter.character_positive,'role global rule editor synchronizes scene editor');
    $('sendFilterCharacterNegative').value='global negative';$('sendFilterCharacterNegative').dispatchEvent(new Event('input'));await saveChain;
    ok($('characterFilterNegative').value==='global negative','scene global rule editor synchronizes role editor');
    $('characterSendFilterEnabled').click();await saveChain;
    ok(!sendFilter.enabled&&!$('sendFilterEnabled').checked&&equal(filterOutboundDraft(draft,effectiveSendFilter()),draft),'role switch disables filtering everywhere without mutating draft');
    $('sendFilterEnabled').click();await saveChain;
    ok($('characterSendFilterEnabled').checked,'scene enabled switch updates role switch');
    $('characterSendFilterMinorProtection').click();await saveChain;
    ok($('sendFilterMinorProtection').checked&&saved.at(-1).minor_protection,'role protection switch persists and syncs scene');
    $('sendFilterMinorProtection').click();await saveChain;ok(!$('characterSendFilterMinorProtection').checked,'scene protection switch syncs back');
    $('characterFilterPresetTarget').value='positive';$('characterFilterPresetTarget').dispatchEvent(new Event('change'));
    const rolePreset=[...$('characterFilterPresets').querySelectorAll('input')].find(input=>input.dataset.preset==='child');rolePreset.click();await saveChain;
    ok(sendFilter.character_rules['2'].positive==='child'&&!sendFilter.character_positive.includes('child'),'role preset applies only to selected slot');
    sendFilter=clone(localFilterSnapshot);activeCharacter=0;renderSendFilter();
    ok($('characterRulePositive').value.includes('private tag'),'persisted per-slot rules reappear on reload');
    workspaceRules.enabled=true;workspaceRules.scene_positive='scene';
    ok(effectiveSendFilter().character_rules['1'].positive.includes('private tag')&&effectiveSendFilter().scene_positive==='scene','per-slot rules merge with independent current-image shortcuts');
    sendFilter.enabled=false;
    ok(!effectiveSendFilter().character_rules&&!effectiveSendFilter().enabled,'current-image shortcut cannot reactivate disabled master');
    sendFilter.enabled=true;workspaceRules.enabled=false;
    const context=filterOutboundContext(chatContext(),effectiveSendFilter());
    ok(context.characters[0].name==='角色 1'&&context.readonly.characters[0].name==='角色 1'&&previewContextText(context).includes('角色 1 · 人物正面'),'full AI context preview uses filtered names in variable and readonly roles');
    for(const only of ['name','core','block']){
      const source=ensurePromptCores({model:'nai-diffusion-5-full',positive:'',negative:'',characters:[{name:only==='name'?'private alias':'Alice',positive:'',negative:''}]});
      if(only==='core')source.characters[0].core.positive='private alias';
      if(only==='block')source.characters[0].prompt_chunks.positive=[{id:'only',name:'fixture',text:'private alias',enabled:true,locked:true}];
      const reply={positive:'',negative:'',characters:[{id:1,name:only==='name'?'角色 1':'Alice',positive:'',negative:''}]};
      const result=planChatReplacement(reply,source,null,effectiveSendFilter()).draft;
      ok(result.characters[0].name===source.characters[0].name,only+'-only protection accepts empty AI variables and keeps local content');
    }
    ok($('characterSendFilterBox').scrollWidth<=$('characterSendFilterBox').clientWidth+1&&document.documentElement.scrollWidth<=beforeCharacterPanelWidth,'role filter panel introduces no horizontal overflow at '+innerWidth);
    advancedPromptsEnabled=false;renderAdvancedPrompts();
    ok(getComputedStyle($('characterSendFilterBox')).display!=='none'&&!equal(filterOutboundDraft(draft,effectiveSendFilter()),draft),'advanced master does not hide or disable role filtering');
    advancedPromptsEnabled=true;renderAdvancedPrompts();
    ok(getComputedStyle($('characterSendFilterBox')).display!=='none','role filter panel returns with rules after master reenabled');
    $('sendFilterDialog').close();
    [renderCoreFields,schedulePromptTokens,refreshPromptTags,renderPresetUndo,renderV2ParameterDiff,scheduleSendFilterPreview]=renderHooks;flush=async()=>{};

    // 2.0.65: anchored, non-modal and non-blocking gallery picker.
    await seed();$('galleryBrowseDialog').close();
    $('galleryCharacterBrowse').click();
    ok($('galleryBrowseDialog').tagName==='DIV'&&$('galleryBrowseDialog').open&&!$('galleryBrowseDialog').matches(':modal'),'picker is non-modal div');
    ok(document.activeElement===$('galleryBrowseSearch'),'picker focuses search');
    const anchor=$('galleryQuickFilters').getBoundingClientRect(),popover=$('galleryBrowseDialog').getBoundingClientRect();
    ok(Math.abs(anchor.bottom-popover.top)<2&&Math.abs(anchor.left-popover.left)<5,'picker is anchored immediately below filters');
    ok(popover.right<=innerWidth+1&&$('galleryBrowseDialog').scrollWidth<=$('galleryBrowseDialog').clientWidth+1,'picker fits viewport');
    $('galleryFolderBrowse').click();ok(galleryBrowseKind==='folder'&&$('galleryBrowseDialog').open,'other button switches without modal');
    $('galleryFolderBrowse').click();ok(!$('galleryBrowseDialog').open,'same button toggles closed');
    $('galleryCharacterBrowse').click();document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
    ok(!$('galleryBrowseDialog').open,'outside click closes picker');
    $('galleryFolderBrowse').click();document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    ok(!$('galleryBrowseDialog').open,'Escape closes picker');
    $('galleryFolderBrowse').click();$('galleryBrowseManage').click();
    let inlineRow=[...$('galleryBrowseList').querySelectorAll('[data-value]')].find(n=>JSON.parse(n.dataset.value)==='甲');
    inlineRow.querySelector('span').click();folderInlineEdit.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    ok(!folderInlineEdit&&$('galleryBrowseDialog').open,'Escape cancels inline rename before closing picker');
    $('galleryBrowseManage').click();$('galleryBrowseSearch').value='乙';$('galleryBrowseSearch').oninput();
    $('galleryBrowseSearch').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await settle();
    ok(galleryFolder==='乙'&&!$('galleryBrowseDialog').open,'Enter selects first match and closes');

    // Audit API substitutes; no remote connection or generation.
    await loadAIReviewSettings();let previewUpdates=0;
    const previewHook=scheduleSendFilterPreview;scheduleSendFilterPreview=()=>{previewUpdates++;};
    const audited=clone(draft),snapshotBefore=JSON.stringify(draft),workspace=editorAIWorkspace();
    api.ai_review_prompt=async(snapshot,scope)=>{calls.push(['review',clone(snapshot),scope]);return {summary:'只读审查',findings:[
      {risk_type:'under_21',field:'scene_positive',terms:['fixture age','fixture second'],reason:'年龄需核对'}]};};
    api.ai_analyze_failure=async(pid,rid,automatic)=>{calls.push(['diagnosis',pid,rid,automatic]);return {cause:'可能为格式错误，不确定是否内容限制',suspected_terms:[
      {term:'failure fixture',field:'instruction',reason:'仅线索',confidence:0.2}]};};
    const reviewHost=document.createElement('div');document.body.append(reviewHost);renderAIReviewPanel(reviewHost);await settle();
    ok(!$('promptReviewEnabled').checked&&!aiReviewSettings.ai_failure_diagnosis.automatic,'both paid audit toggles default off');
    ok($('promptReviewAutoFill').checked&&$('promptReviewAutoFillTarget').value==='current','auto-fill defaults on targeting current image');
    const reviewCalls=countCalls('review');$('promptReviewRun').click();await settle();
    ok(countCalls('review')===reviewCalls,'disabled audit cannot invoke provider');
    $('promptReviewEnabled').click();await settle();
    ok(calls.some(c=>c[0]==='review-settings'&&c[2].enabled),'audit checkbox persists to backend');
    const conn=$('promptReviewConnection');conn.value=JSON.stringify({pid:'fixture-api',chatgpt_profile_id:null});await conn.onchange();
    $('promptReviewModel').value='fixture-model';await $('promptReviewModel').onchange();
    ok(aiReviewSettings.prompt_inspector_ai_review.pid==='fixture-api'&&aiReviewSettings.prompt_inspector_ai_review.model==='fixture-model','audit selects independent API and model');
    const mode=reviewHost.querySelector('[data-review-option=mode]');mode.value='standard';await mode.onchange();
    ok(reviewHost.querySelector('[data-review-option=effort]').options.length===2,'reasoning options follow model mode');
    const assistantBefore=[currentAI(),currentAIModel()];
    workspaceSendFilters.delete(workspace);sendFilter={enabled:true,minor_protection:false,scene_positive:'',scene_negative:'',character_positive:'',character_negative:''};
    $('promptReviewRun').click();await settle();
    ok(countCalls('review')===reviewCalls+1&&calls.findLast(c=>c[0]==='review')[2]===workspace,'only explicit click sends bound snapshot');
    ok(JSON.stringify(draft)===snapshotBefore&&equal([currentAI(),currentAIModel()],assistantBefore),'audit leaves draft and assistant selection intact');
    const captured=calls.findLast(c=>c[0]==='review')[1];
    ok(Object.keys(captured.fields).length===4&&captured.fields.character_positive.includes(draft.characters[0].name)&&captured.context.readonly,'snapshot includes names, all fields, core and context');
    ok(workspaceSendFilter().scene_positive==='fixture age\nfixture second'&&!sendFilter.scene_positive&&previewUpdates>0,'auto-fill defaults to adding review terms to current image');
    await workspaceSendFilterSave;ok(equal(savedLocal(workspace),workspaceSendFilter()),'AI automatic fill persists current-image rule');
    let resultRow=reviewHost.querySelector('.ai-review-result'),termChecks=resultRow.querySelectorAll('input');
    ok(termChecks.length===3&&termChecks[0].checked&&termChecks[1].checked&&termChecks[2].checked,'auto-filled terms render pre-checked for easy review');
    $('promptReviewAutoFill').click();await settle();
    workspaceSendFilters.delete(workspace);
    $('promptReviewRun').click();await settle();
    ok(!workspaceSendFilter().scene_positive,'disabling auto-fill prevents automatic addition');
    resultRow=reviewHost.querySelector('.ai-review-result');termChecks=resultRow.querySelectorAll('input');
    ok(termChecks.length===3&&!termChecks[0].checked&&!termChecks[1].checked,'manual mode starts finding and each term unselected');
    termChecks[1].click();resultRow.querySelectorAll('button')[0].click();await settle();
    ok(workspaceSendFilter().scene_positive==='fixture age'&&!sendFilter.scene_positive,'selected term goes only to current image and refreshes preview');
    await workspaceSendFilterSave;ok(savedLocal(workspace).scene_positive==='fixture age','AI manually selected row persists current-image rule');
    resultRow.querySelectorAll('button')[0].click();await settle();
    ok(splitSendFilterKeywords(workspaceSendFilter().scene_positive).length===1,'audit additions deduplicate');
    const auditTarget=reviewHost.querySelector('select[aria-label="加入过滤目标区"]');auditTarget.value='character_negative';
    resultRow.querySelectorAll('button')[1].click();await settle();await saveChain;
    ok(sendFilter.character_negative==='fixture age'&&!sendFilter.scene_positive,'selected target goes to global filter only');
    $('promptReviewAutoFill').click();$('promptReviewAutoFillTarget').value='global';await $('promptReviewAutoFillTarget').onchange();
    $('promptReviewRun').click();await settle();await saveChain;
    ok(sendFilter.scene_positive==='fixture age\nfixture second','auto-fill can target global filter directly');
    sendFilter={enabled:true,minor_protection:false,scene_positive:'',scene_negative:'',character_positive:'',character_negative:''};
    ok(JSON.stringify(draft)===snapshotBefore,'filter selection never overwrites source draft');
    reviewHost.remove();

    const failure={pid:'refusing-fixture',request_id:'failure-one',operation:'prompt',status:'refused',message:'blocked fixture',workspace_id:workspace,outbound:{messages:[{texts:['failure fixture']}]}};
    aiActivity=failure;renderFailureAnalysis(failure);await settle();
    ok(!$('aiFailureAnalysis').hidden&&$('aiFailureAnalyze').textContent.includes('失败'),'failure panel always offers manual analysis');
    const failureConn=$('failureAnalysisConnection');failureConn.value=JSON.stringify({pid:'fixture-api',chatgpt_profile_id:null});await failureConn.onchange();
    $('failureAnalysisModel').value='fixture-model';await $('failureAnalysisModel').onchange();
    workspaceSendFilters.delete(workspace);
    await analyzeFailureState(failure);await settle();
    ok(calls.some(c=>c[0]==='diagnosis'&&c[1]==='refusing-fixture'&&!c[3])&&$('aiFailureResult').textContent.includes('格式错误'),'manual diagnosis uses failed identity independently of analysis connection');
    ok(workspaceSendFilter().scene_positive.includes('failure fixture'),'diagnosis auto-fills suspected term into current-image rule');
    await workspaceSendFilterSave;ok(savedLocal(workspace).scene_positive.includes('failure fixture'),'refusal diagnosis auto-fill persists local rules');
    const diagnosisChecks=$('aiFailureResult').querySelectorAll('.ai-review-result input');diagnosisChecks[1].click();
    renderFailureAnalysis(failure);ok(!diagnosisChecks[1].checked,'polling retains user unchecked diagnostic terms');
    diagnosisChecks[1].click();$('aiFailureResult').querySelectorAll('.ai-review-result button')[0].click();await settle();
    ok(workspaceSendFilter().scene_positive.includes('failure fixture'),'instruction term stays in current-picture rule');
    for(const status of ['refused','empty','incomplete','error'])ok(canAnalyzeFailure({...failure,status}),'diagnosis supports '+status);
    for(const operation of ['prompt_review','failure_diagnosis'])ok(!canAnalyzeFailure({...failure,operation}),'self analysis never recurses '+operation);
    aiRequests.clear();aiRequests.set('failure',{activity:failure});aiReviewSettings.ai_failure_diagnosis.automatic=true;
    const n=countCalls('diagnosis');maybeAnalyzeFailures();maybeAnalyzeFailures();await settle();maybeAnalyzeFailures();
    ok(countCalls('diagnosis')===n+1,'automatic diagnosis sends once across repeated polling');
    aiRequests.clear();aiReviewSettings.ai_failure_diagnosis.automatic=false;aiActivity=null;renderFailureAnalysis(null);
    scheduleSendFilterPreview=previewHook;

    await seed();ok($('autoCleanupEmptyFolders').checked,'zero-image cleanup defaults on in UI');
    applyAutoCleanupSetting(false);ok(!$('autoCleanupEmptyFolders').checked,'explicit saved false is not overridden on startup');
    applyAutoCleanupSetting(null);ok($('autoCleanupEmptyFolders').checked,'missing setting defaults true');
    $('autoCleanupEmptyFolders').checked=false;await $('autoCleanupEmptyFolders').onchange({target:$('autoCleanupEmptyFolders')});
    ok(calls.some(c=>c[0]==='auto-cleanup'&&c[1]===false),'cleanup switch immediately persists false');
    $('autoCleanupEmptyFolders').checked=true;await $('autoCleanupEmptyFolders').onchange({target:$('autoCleanupEmptyFolders')});
    ok(calls.some(c=>c[0]==='auto-cleanup'&&c[1]===true),'cleanup switch immediately persists true');
    const originalMove=api.move_images,originalDelete=api.delete_images;
    api.move_images=async(ids,name,number,cleanup)=>{
      calls.push(['cleanup-move-flag',cleanup]);const sources=allImages.filter(im=>ids.includes(im.id)).map(im=>im.folder);
      const result=await originalMove(ids,name,number);
      if(cleanup)folderNames=folderNames.filter(folder=>!sources.includes(folder)||allImages.some(im=>im.folder===folder));return result;
    };
    galleryFolder='甲';archiveFolder='甲';recentMoveTargets=['甲'];galleryRecentFilters=[{kind:'folder',name:'甲'}];
    await moveImagesToFolder(['a','b'],'乙');
    ok(calls.some(c=>c[0]==='cleanup-move-flag'&&c[1]===true),'move explicitly sends cleanup toggle');
    ok(!folders.some(f=>f.name==='甲')&&galleryFolder===null&&archiveFolder===''&&!galleryFolderPreferences.pinned.includes('甲'),'moving last images synchronizes folders/filter/archive/pins');
    ok(!recentMoveTargets.includes('甲')&&!galleryRecentFilters.some(item=>item.name==='甲'),'automatic cleanup removes recent references');
    await seed();api.delete_images=async(ids,cleanup)=>{
      calls.push(['cleanup-delete-flag',cleanup]);const sources=allImages.filter(im=>ids.includes(im.id)).map(im=>im.folder);
      allImages=allImages.filter(im=>!ids.includes(im.id));
      if(cleanup)folderNames=folderNames.filter(folder=>!sources.includes(folder)||allImages.some(im=>im.folder===folder));return ids.length;
    };
    selected=null;draftImageId=null;pendingDelete={kind:'batch',id:['a','b']};galleryFolder='甲';archiveFolder='甲';
    await confirmPermanentDelete();
    ok(calls.some(c=>c[0]==='cleanup-delete-flag'&&c[1]===true)&&galleryFolder===null&&!folders.some(f=>f.name==='甲'),'deleting last images passes toggle and clears invalid view');
    api.move_images=originalMove;api.delete_images=originalDelete;

    await seed();galleryFolder='甲';await $('galleryReclassifyBtn').click();await settle();
    ok($('folderManageDialog').open&&$('folderManageTitle').textContent.includes('首角色'),'reclassify button opens confirmation preview');
    await confirmFolderManagement();await settle();
    ok(calls.some(c=>c[0]==='reclassify'&&c[1]===true)&&folders.some(f=>f.name==='殇')&&!folders.some(f=>f.name==='甲'),'confirming reclassify moves images and cleans emptied folder');

    await seed();galleryFolder='甲';renderGalleryNavigation();
    ok(!$('galleryFolderContextBar').hidden&&$('folderRoleInlineInput').value==='甲','selecting folder reveals role rename bar prefilled with root name');
    $('folderRoleInlineInput').value='新角';draftImageId='a';draft.characters=[{name:'旧角',positive:'',negative:''}];
    $('renameFolderRoleBtn').click();await settle();
    ok(calls.some(c=>c[0]==='batch-rename-role'&&c[1]==='甲'&&c[2]==='新角')&&draft.characters[0].name==='新角','folder role rename updates backend and active draft');
    openGalleryBrowse('folder');$('galleryBrowseManage').click();
    const rowDelete=[...$('galleryBrowseList').querySelectorAll('button')].find(b=>b.textContent==='删除分类');
    rowDelete.click();
    ok(!$('removeFolderDialog').open&&rowDelete.classList.contains('is-armed')&&rowDelete.textContent.startsWith('再点删除·'),'folder delete arms the original button without modal');
    rowDelete.click();await settle();
    ok(!$('removeFolderDialog').open,'seamless folder delete completes without modal');
    $('galleryBrowseDialog').close();

    await seed();selected={...allImages[0]};$('seamlessDirectDelete').checked=false;
    deleteImage('a');
    ok(!$('deleteDialog').open&&$('seamlessDeleteBar').hidden&&$('deleteImageBtn').classList.contains('is-armed'),'image delete arms original toolbar button with no modal or bar');
    $('seamlessDeleteCancel').click();
    ok($('seamlessDeleteBar').hidden&&!pendingDelete,'seamless delete cancel hides confirm bar');
    $('seamlessDirectDelete').checked=true;await $('seamlessDirectDelete').onchange({target:$('seamlessDirectDelete')});
    ok(calls.some(c=>c[0]==='seamless-delete'&&c[1]===true),'direct delete toggle persists');
    let deletedDirect=0;const origDelOne=api.delete_image;api.delete_image=async id=>{deletedDirect++;allImages=allImages.filter(im=>im.id!==id);};
    deleteImage('a');await settle();
    ok(deletedDirect===1&&!$('deleteDialog').open&&$('seamlessDeleteBar').hidden,'direct delete mode removes image in one click with no modal or confirm bar');
    api.delete_image=origDelOne;$('seamlessDirectDelete').checked=false;

    await seed();selected={...allImages[0]};draftImageId='a';draft.characters=[{name:'角色 1',positive:'',negative:''},{name:'角色 2',positive:'',negative:''}];
    $('promptAutoNameBtn').disabled=false;
    $('promptAutoNameBtn').click();await settle();
    ok(calls.some(c=>c[0]==='auto-name-prompt'&&c[1]==='a')&&$('imageTitle').value==='殇、凛 · red dress'&&draft.characters[0].name==='殇'&&draft.characters[1].name==='凛','prompt auto-name updates image title, active draft characters, and returns folder');

    const aiButtons=[...document.querySelectorAll('#imageAITools .image-ai-name-row button')].map(b=>b.id);
    ok(equal(aiButtons,['imageAICharacterBtn','imageAIOrganizeAll','imageAIOrganizeBtn']),'streamlined AI organizing panel exposes exactly three action buttons');
    ok(!$('imageAINameBtn')&&!$('imageAINameAll')&&!$('imageAICharacterAll')&&!$('characterSortMode')&&!document.querySelector('.image-parallel-tools'),'removed redundant naming buttons, duplicate mode select, and nested parallel details');
    ok(!!$('imageAIParallelScope')&&!!$('imageAIParallelCount')&&['unclassified','skip','force','selected'].every(v=>!!$('imageAIParallelScope').querySelector('option[value="'+v+'"]')),'inline parallel scope and concurrency selectors available');
    applyGeneratedAutoOrganize(null);
    ok($('generatedAutoOrganize').checked&&$('generatedAutoOrganize').parentElement.textContent==='生图同时 AI 命名','generated auto organize defaults on when unset');
    $('generatedAutoOrganize').checked=false;await $('generatedAutoOrganize').onchange();
    ok(calls.some(c=>c[0]==='generated-auto-organize'&&c[1]===false)&&(await captureGeneratedCharacterSort()).autoOrganize===false,'generated auto organize persists toggle and feeds capture');
    $('generatedAutoOrganize').checked=true;await $('generatedAutoOrganize').onchange();
    ok((await captureGeneratedCharacterSort()).autoOrganize===true,'re-enabling generated auto organize updates capture');
    $('imageAINameMode').value='image';await $('imageAINameMode').onchange();
    ok(storedCharacterSettings.mode==='image'&&storedCharacterSettings.auto_generate===true,'unified AI mode dropdown syncs characterSortSettings mode');
    const oldBatchReady=imageNamingReady,oldBatchState=imageNamingState;
    imageNamingReady=()=>true;imageNamingState={active:'fixture',profiles:{fixture:{id:'fixture',model:'m',options:{}}}};
    imageNamingOptions={pid:'fixture',model:'m',image_input:true};
    $('imageAIParallelScope').value='unclassified';$('imageAIOrganizeAll').click();await settle();
    ok(calls.some(c=>c[0]==='unclassified-targets')&&calls.some(c=>c[0]==='ai-organize'&&c[2]==='a'),'batch button with unclassified scope fetches unclassified targets and runs organize');
    imageNamingReady=oldBatchReady;imageNamingState=oldBatchState;imageNamingOptions=null;

    await seed();batchSelecting=true;batchSelection=new Set(['a','b']);imageNamingReady=()=>false;syncImageOrganizingBatchUI();
    ok(!!$('promptAutoNameBatch')&&!$('promptAutoNameBatch').disabled&&$('promptAutoNameBatch').textContent.includes('0额度'),'batch 0-cost prompt naming button stays available without AI model');
    $('promptAutoNameBatch').click();await settle();
    ok(calls.some(c=>c[0]==='batch-auto-name-prompt'&&equal(c[1],['a','b'])),'batch prompt naming button dispatches batch_auto_name_from_prompt');
    ok(!!$('unifySimilarBtn')&&!$('unifySimilarBtn').disabled&&!!$('unifySimilarScope'),'reference similarity unify controls stay available without AI model');
    $('unifySimilarScope').value='all';$('unifySimilarBtn').click();await settle();
    ok(calls.some(c=>c[0]==='unify-from-ref'&&c[1]==='a'&&c[2]==='all'),'reference unify button dispatches unify_naming_from_reference with selected scope');
    ok(!!$('batchUnifiedRoleInput')&&!!$('batchUnifiedNameInput')&&!!$('batchUnifiedCreateFolder')&&!!$('batchUnifiedNameBtn')&&!$('batchUnifiedNameBtn').disabled,'batch custom role assignment and unified naming controls visible in batch bar');
    $('batchUnifiedRoleInput').value='殇、凛';$('batchUnifiedNameInput').value='雪夜合集';$('batchUnifiedCreateFolder').checked=true;$('batchUnifiedNameBtn').click();await settle();
    ok(calls.some(c=>c[0]==='batch-unify-name'&&equal(c[1],['a','b'])&&c[2]==='雪夜合集'&&c[5]==='殇、凛'&&c[6]===true),'batch unified naming dispatches custom role assignment, createFolder, and optional title');
    imageNamingReady=oldBatchReady;batchSelecting=false;batchSelection.clear();

    ok(!!$('galleryDivider')&&$('galleryDivider').getBoundingClientRect().height>=10,'gallery resize divider mounted and visible');
    ok(!!$('galleryThumbSize')&&$('galleryThumbSize').getBoundingClientRect().width>20,'gallery thumbnail size slider mounted and visible');
    $('galleryThumbSize').value='120';$('galleryThumbSize').oninput();
    ok($('galleryThumbSize').closest('.viewer').style.getPropertyValue('--gallery-thumb-size')==='120px'&&$('galleryThumbSizeLabel').textContent==='120px','thumbnail zoom slider resizes thumbnails and readout live');
    const divNode=$('galleryDivider'),viewerNode=divNode.closest('.viewer'),startThumb=parseInt($('galleryThumbSize').value,10);
    const startH=parseInt(viewerNode.style.getPropertyValue('--gallery-pane-height'),10),divRect=divNode.getBoundingClientRect();
    divNode.dispatchEvent(new PointerEvent('pointerdown',{button:0,clientY:divRect.top,pointerId:1,bubbles:true}));
    divNode.dispatchEvent(new PointerEvent('pointermove',{button:0,clientY:divRect.top-80,pointerId:1,bubbles:true}));
    divNode.dispatchEvent(new PointerEvent('pointerup',{button:0,clientY:divRect.top-80,pointerId:1,bubbles:true}));
    await settle();
    const grownH=parseInt(viewerNode.style.getPropertyValue('--gallery-pane-height'),10),grownThumb=parseInt($('galleryThumbSize').value,10);
    ok(grownH>startH&&grownThumb>startThumb&&viewerNode.scrollHeight<=viewerNode.clientHeight+2,'dragging gallery divider up grows both gallery pane height and gallery thumbnails without viewer overflow');
    divNode.ondblclick();await settle();
    ok(parseInt($('galleryThumbSize').value,10)===88,'double click divider resets height and thumbnail zoom');
    ok($('galleryQuickFilters').getBoundingClientRect().height>20&&$('galleryCharacterBrowse').getBoundingClientRect().width>40,'gallery category filter row visible with positive geometry');

    bindReversePrompt();await bindContinuousGeneration();
    if(typeof bindUITidy==='function')bindUITidy();
    if(typeof bindV2AIComposer==='function')bindV2AIComposer();
    if(typeof bindUITidy==='function')bindUITidy();
    ok(!!document.querySelector('#chatPanel .v2-ai-composer'),'ui-tidy and v2-ai-composer startup order never throws null querySelector or insertBefore');

    bindAppGuide();
    const topbar=document.querySelector('.topbar');
    ok(!!$('appGuideBtn')&&topbar.scrollWidth<=topbar.clientWidth+1,'topbar fits app guide button without horizontal overflow at '+innerWidth);
    $('appGuideBtn').click();
    ok(!$('appGuidePopover').hidden&&$('appGuideBtn').getAttribute('aria-expanded')==='true'&&!document.querySelector('dialog[open]'),'app guide opens seamlessly as non-modal popover');
    $('appGuideSearch').value='并发';$('appGuideSearch').oninput();
    ok($('appGuideList').querySelectorAll('.app-guide-card').length>=1&&$('appGuideList').textContent.includes('并发'),'app guide search filters relevant human-readable cards');
    $('appGuideSearch').value='';$('appGuideSearch').oninput();
    document.querySelector('#appGuideTabs [data-guide-group="mid"]').click();
    ok([...$('appGuideList').querySelectorAll('.app-guide-card')].every(c=>c.textContent.includes('核心')||c.textContent.includes('过滤')||c.textContent.includes('画师')),'app guide tabs filter cards by region');
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    ok($('appGuidePopover').hidden&&$('appGuideBtn').getAttribute('aria-expanded')==='false','Escape closes seamless app guide cleanly');

    await bindAIQuickTools();
    ok(!!$('aiSkillToggle')&&$('aiSkillSummary').textContent==='技能：未启用','AI skill summary mounts with default disabled label');
    $('aiSkillToggle').click();
    ok($('aiSkillDialog').open&&$('aiSkillList').querySelectorAll('.ai-skill-item').length===1,'AI skill dialog opens with built-in skill');
    ok(!$('aiSkillList').querySelector('.ai-skill-item .ai-skill-del-btn'),'built-in skill cannot be deleted');
    $('aiNewSkillTitle').value='电影广角';$('aiNewSkillDesc').value='强化前景与景深';$('aiNewSkillInstruction').value='采用广角镜头与前景纵深';
    $('aiNewSkillAdd').click();await settle();
    const addedSkill=skillItems.find(x=>!x.builtin);
    ok(!!addedSkill&&aiSkillSelection().includes(addedSkill.id)&&$('aiSkillSummary').textContent==='技能：电影广角','adding custom skill updates catalog, auto-enables selection, and updates summary');
    const customTitleBtn=$('aiSkillList').querySelector('[data-skill-id="'+addedSkill.id+'"] .ai-skill-title-btn');
    customTitleBtn.click();
    const inlineInput=$('aiSkillList').querySelector('[data-skill-id="'+addedSkill.id+'"] .ai-skill-inline-name');
    ok(!!inlineInput,'clicking skill name opens seamless inline rename input');
    inlineInput.value='误改名';inlineInput.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await settle();
    ok(skillItems.find(x=>x.id===addedSkill.id).title==='电影广角'&&!$('aiSkillList').querySelector('.ai-skill-inline-name'),'Escape cancels inline skill rename without saving');
    $('aiSkillList').querySelector('[data-skill-id="'+addedSkill.id+'"] .ai-skill-title-btn').click();
    const inlineInput2=$('aiSkillList').querySelector('[data-skill-id="'+addedSkill.id+'"] .ai-skill-inline-name');
    inlineInput2.value='宽银幕构图';
    inlineInput2.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true}));
    ok(!!$('aiSkillList').querySelector('.ai-skill-inline-name')&&skillItems.find(x=>x.id===addedSkill.id).title==='电影广角','IME Enter does not commit inline rename prematurely');
    inlineInput2.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:false,bubbles:true,cancelable:true}));await settle();
    ok(skillItems.find(x=>x.id===addedSkill.id).title==='宽银幕构图'&&$('aiSkillSummary').textContent==='技能：宽银幕构图','Enter commits seamless skill rename and refreshes summary');
    $('aiSkillList').querySelector('[data-skill-id="'+addedSkill.id+'"] .ai-skill-edit-btn').click();
    const inlineEditor=$('aiSkillList').querySelector('[data-skill-id="'+addedSkill.id+'"] .ai-skill-inline-editor');
    ok(!!inlineEditor,'Edit button expands inline custom skill editor cleanly');
    inlineEditor.querySelector('.ai-skill-edit-instruction').value='采用 2.39:1 宽银幕构图并突出主体';
    inlineEditor.querySelector('.ai-skill-edit-save').click();await settle();
    ok(skillItems.find(x=>x.id===addedSkill.id).instruction.includes('2.39:1'),'inline editor persists updated custom skill instruction');
    for(const compact of [false,true]){
      bindConciseMode(compact);
      let del=$('aiSkillList').querySelector('.ai-skill-del-btn');const box=del.getBoundingClientRect();
      del.click();armedGeometry(del,box,'skill compact='+compact);
      ok(!$('aiSkillList').querySelector('.ai-skill-confirm-del,.ai-skill-cancel-del'),'skill never replaces action controls');
      escapeDelete();ok(del.textContent==='删除','skill Escape resets');
      del.click();$('aiSkillDialog').dispatchEvent(new MouseEvent('click',{bubbles:true}));ok(del.textContent==='删除','skill blank click resets');
      del.click();$('aiSkillList').querySelector('.ai-skill-edit-btn').click();ok(!armedDelete,'skill editing cancels');
      del=$('aiSkillList').querySelector('.ai-skill-del-btn');del.click();$('aiSkillList').querySelector('[data-skill-id="'+addedSkill.id+'"] .ai-skill-title-btn').click();ok(!armedDelete,'skill rename cancels');
      aiSkillInlineEditId=null;renderAISkills();del=$('aiSkillList').querySelector('.ai-skill-del-btn');del.click();await closeDeleteDialog($('aiSkillDialog'));ok(!armedDelete,'skill close cancels');$('aiSkillDialog').showModal();
    }
    bindConciseMode(false);
    $('aiSkillList').querySelector('[data-skill-id="'+addedSkill.id+'"] .ai-skill-del-btn').click();
    $('aiSkillList').querySelector('[data-skill-id="'+addedSkill.id+'"] .ai-skill-del-btn').click();await settle();
    ok(skillItems.length===1&&$('aiSkillSummary').textContent==='技能：未启用','inline two-step delete removes custom skill cleanly');
    $('aiSkillClose').click();

    if(typeof bindPromptInspector==='function'&&!$('promptInspectorDialog'))bindPromptInspector();
    renderSendFilterBadges();
    ok($('sendFilterBadges').textContent.includes('过滤：')&&$('sendFilterAIHub').textContent.includes('额外 AI 审查')&&$('sendFilterAIHub').textContent.includes('拒图自动 AI 分析'),'filter bar shows visible toggle pills and both AI audit hubs without opening popup');
    sendFilter.enabled=true;renderSendFilter();$('topSendFilterSettingsBtn').click();$('sendFilterBox').open=true;
    ok(!!$('promptInspectorAIAuditBtn')&&$('sendFilterBox').scrollWidth<=$('sendFilterBox').clientWidth+1,'quick AI audit button visible in editor bar and filter box has zero overflow at '+innerWidth);
    $('openAIReviewConfigBtn').click();await settle();
    ok($('promptInspectorDialog').open&&promptInspectorMode==='ai'&&!!$('promptFailureDefaultConfig'),'clicking filter AI hub opens dedicated AI audit/filter interface tab even before any request failure');
    ok($('sendFilterDialog').open,'AI settings nested above still-open filter dialog');
    $('promptInspectorDialog').close();$('promptInspectorDialog').dispatchEvent(new Event('close'));await settle();
    ok($('sendFilterDialog').open&&document.activeElement===$('sendFilterDialogClose'),'AI dialog closes back to filter settings without focus trap');
    assertFilterFits();$('sendFilterDialogClose').click();$('sendFilterBox').open=false;


    // Run only after bindV2AIComposer + bindUITidy have built the production DOM.
    bind();await seed();draftImageId=null;activeCharacter=0;flush=originalFlush;
    const beforeDeleteChecksFlush=flush;flush=async()=>{};
    const deleteFixtureAPI=Object.fromEntries(['delete_image','delete_images','deleted_images','purge_deleted_image','empty_trash'].map(key=>[key,api[key]]));
    let galleryDeleteCalls=0,trashRecords=[];
    api.delete_images=async ids=>{galleryDeleteCalls++;allImages=allImages.filter(im=>!ids.includes(im.id));return ids.length;};
    api.delete_image=async id=>api.delete_images([id]);
    api.deleted_images=async()=>trashRecords;
    api.purge_deleted_image=async id=>{galleryDeleteCalls++;trashRecords=trashRecords.filter(im=>im.id!==id);};
    api.empty_trash=async()=>{galleryDeleteCalls++;trashRecords=[];};
    let forbiddenDeletePrompts=0;
    const oldShowModal=HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal=function(){if(['deleteDialog','chatDeleteDialog','removeFolderDialog'].includes(this.id))forbiddenDeletePrompts++;return oldShowModal.call(this);};
    for(const compact of [false,true]){
      bindConciseMode(compact);
      for(const route of ['thumb','toolbar','batch','preview','trash','all']){
        await seed();$('autoCleanupEmptyFolders').checked=false;draftImageId=null;$('deleteImageBtn').disabled=false;
        let button;
        if(route==='thumb')button=$('gallery').querySelector('[data-delete-image="a"]');
        if(route==='toolbar')button=$('deleteImageBtn');
        if(route==='batch'){batchSelecting=true;batchSelection=new Set(['a','b']);renderGallery();button=$('deleteBatchBtn');}
        if(route==='preview'){updateImagePreview();$('imagePreviewDialog').showModal();button=$('previewDelete');}
        if(route==='trash'||route==='all'){trashRecords=[{id:'old-a',title:'旧图',folder:'甲',deleted:1,thumb},{id:'old-b',title:'旧图乙',folder:'乙',deleted:2,thumb}];await showTrash();button=route==='all'?$('emptyTrashBtn'):$('trashList').querySelector('[data-purge-image]');}
        button.scrollIntoView({block:'nearest'});
        const before=button.getBoundingClientRect(),callsBefore=galleryDeleteCalls,label=route+' compact='+compact;
        button.click();armedGeometry(button,before,label);noDeletePrompt(label);
        ok(galleryDeleteCalls===callsBefore,label+' first click never deletes');
        if(route==='thumb'){document.body.dispatchEvent(new PointerEvent('pointermove',{bubbles:true}));ok(getComputedStyle(button).opacity==='1',label+' remains visible after pointer movement');}
        if(route==='batch'){syncGalleryControls();ok(button.textContent==='再点删除（2）'&&button.classList.contains('is-armed'),'batch refresh preserves armed count');}
        escapeDelete();ok(!button.classList.contains('is-armed')&&button.getAttribute('aria-pressed')==='false',label+' Escape restores');
        button.click();document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));ok(!button.classList.contains('is-armed'),label+' outside pointer cancels');
        button.click();document.body.click();ok(!button.classList.contains('is-armed'),label+' outside click cancels');
        button.click();button.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));button.click();await settle();
        ok(galleryDeleteCalls===callsBefore+1&&!button.classList.contains('is-armed'),label+' second same button deletes once');noDeletePrompt(label+' completed');
      }
      for(const route of ['thumb','toolbar','batch','keyboard']){
        await seed();$('deleteImageBtn').disabled=false;$('seamlessDirectDelete').checked=true;
        if(route==='batch'){batchSelecting=true;batchSelection=new Set(['a','b']);renderGallery();}
        const before=galleryDeleteCalls;
        if(route==='keyboard')document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true}));
        else (route==='thumb'?$('gallery').querySelector('[data-delete-image="a"]'):route==='batch'?$('deleteBatchBtn'):$('deleteImageBtn')).click();
        await settle();ok(galleryDeleteCalls===before+1,'direct one-click '+route+' compact='+compact);noDeletePrompt('direct '+route);
      }
      $('seamlessDirectDelete').checked=false;
      await seed();$('deleteImageBtn').disabled=false;
      let redrawButton=$('gallery').querySelector('[data-delete-image="a"]');
      redrawButton.click();const redrawBefore=galleryDeleteCalls,redrawRect=redrawButton.getBoundingClientRect();
      renderGallery();
      const replacement=$('gallery').querySelector('[data-delete-image="a"]');
      ok(replacement!==redrawButton&&armedDelete.button===replacement,'redraw migrates physical thumbnail delete owner '+compact);
      armedGeometry(replacement,redrawRect,'redrawn thumbnail '+compact);
      replacement.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));replacement.click();await settle();
      ok(galleryDeleteCalls===redrawBefore+1&&!allImages.some(im=>im.id==='a'),'second click after redraw permanently deletes '+compact);noDeletePrompt('redraw');
      await seed();$('gallery').querySelector('[data-delete-image="a"]').click();
      images=images.filter(im=>im.id!=='a');renderGallery();
      ok(!armedDelete&&!$('gallery').querySelector('.is-armed'),'disappearing thumbnail clears armed state '+compact);
      await seed();selected.character_names=[];$('deleteImageBtn').disabled=false;
      images=images.filter(im=>im.id!=='a');renderGallery();const hiddenSelectionDeletes=galleryDeleteCalls;
      $('deleteImageBtn').click();renderGallery();
      ok(armedDelete?.button===$('deleteImageBtn'),'filtered-out current image keeps toolbar two-click contract '+compact);
      $('deleteImageBtn').click();await settle();
      ok(galleryDeleteCalls===hiddenSelectionDeletes+1&&!allImages.some(im=>im.id==='a'),'toolbar still deletes selected image outside current list '+compact);
      for(const focus of ['thumbnail','gallery']){
        await seed();$('deleteImageBtn').disabled=false;
        const target=focus==='gallery'?$('gallery'):imageButton('a');target.focus();
        ok(document.activeElement===target,'Delete focus really reaches '+focus);
        const key=()=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true}));
        const before=galleryDeleteCalls;key();
        let mirror=$('gallery').querySelector('[data-delete-image="a"]');
        ok(armedDelete.button===$('deleteImageBtn')&&mirror.classList.contains('is-armed-mirror')&&!mirror.classList.contains('is-armed'),'keyboard mirrors thumbnail without transferring owner '+focus);
        const style=getComputedStyle(mirror);
        ok(style.opacity==='1'&&style.backgroundColor==='rgb(155, 23, 40)'&&style.outlineColor==='rgb(255, 214, 90)','keyboard mirror stays red and gold in both themes '+focus);
        renderGallery();mirror=$('gallery').querySelector('[data-delete-image="a"]');
        ok(mirror.classList.contains('is-armed-mirror')&&armedDelete.button===$('deleteImageBtn'),'redraw restores keyboard mirror and toolbar ownership '+focus);
        (focus==='gallery'?$('gallery'):imageButton('a')).focus();key();await settle();
        ok(galleryDeleteCalls===before+1&&!allImages.some(im=>im.id==='a')&&!$('gallery').querySelector('.is-armed-mirror'),'second Delete deletes and clears mirror '+focus);noDeletePrompt(focus);
        await seed();$('deleteImageBtn').disabled=false;imageButton('a').focus();key();escapeDelete();
        ok(!armedDelete&&!$('gallery').querySelector('.is-armed-mirror'),'Escape clears keyboard mirror '+focus);
      }
      for(const batch of [false,true]){
        await seed();$('deleteImageBtn').disabled=false;
        if(batch){batchSelecting=true;batchSelection=new Set(['a','b']);renderGallery();}
        const button=batch?$('deleteBatchBtn'):$('deleteImageBtn'),before=galleryDeleteCalls;
        const key=()=>document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true}));
        key();ok(button.classList.contains('is-armed')&&galleryDeleteCalls===before,'keyboard first arms batch='+batch);
        document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',repeat:true,bubbles:true}));ok(galleryDeleteCalls===before,'held Delete never confirms');
        key();await settle();ok(galleryDeleteCalls===before+1,'keyboard second deletes batch='+batch);noDeletePrompt('keyboard');
      }
      await seed();$('deleteImageBtn').disabled=false;
      const a=$('gallery').querySelector('[data-delete-image="a"]'),b=$('gallery').querySelector('[data-delete-image="b"]'),before=galleryDeleteCalls;
      a.click();b.click();ok(!a.classList.contains('is-armed')&&b.classList.contains('is-armed')&&galleryDeleteCalls===before,'A then B transfers arm without deletion');
      $('deleteImageBtn').click();ok(!b.classList.contains('is-armed')&&$('deleteImageBtn').classList.contains('is-armed'),'same image different trigger also needs two clicks');
      switchingImage=true;$('deleteImageBtn').click();switchingImage=false;ok(galleryDeleteCalls===before,'switching image lock blocks deletion');clearArmedDelete();
      a.click();toggleBatchImage('a');ok(!armedDelete,'entering selection cancels arm');
      $('deleteBatchBtn').click();toggleBatchImage('b');ok(!armedDelete,'changing selected ids cancels arm');
      $('deleteBatchBtn').click();batchSelection=new Set(['b','c']);syncGalleryControls();ok(!armedDelete,'same count different selected ids cancels arm');
      $('deleteBatchBtn').click();cancelGallerySelection();ok(!armedDelete,'leaving selection cancels arm');
      $('deleteImageBtn').click();$('seamlessDirectDelete').checked=true;await $('seamlessDirectDelete').onchange({target:$('seamlessDirectDelete')});ok(!armedDelete,'direct toggle cancels arm');$('seamlessDirectDelete').checked=false;
      updateImagePreview();$('imagePreviewDialog').showModal();$('previewDelete').click();await closeDeleteDialog($('imagePreviewDialog'));ok(!armedDelete,'preview close cancels arm');
      trashRecords=[{id:'old',title:'旧图',folder:'',deleted:1,thumb}];await showTrash();$('emptyTrashBtn').click();await closeDeleteDialog($('trashDialog'));ok(!armedDelete,'trash close cancels arm');
      await seed();$('deleteImageBtn').disabled=false;
      const unlockedDeleteAPI=api.delete_image;let releaseDeletion;
      api.delete_image=async id=>{await new Promise(resolve=>{releaseDeletion=resolve;});return unlockedDeleteAPI(id);};
      const lockButton=$('deleteImageBtn'),beforeLock=galleryDeleteCalls;
      lockButton.click();lockButton.click();await settle();lockButton.click();
      ok(deletingImage&&!armedDelete&&galleryDeleteCalls===beforeLock,'in-flight delete lock blocks repeat arming');
      releaseDeletion();await settle();ok(!deletingImage&&galleryDeleteCalls===beforeLock+1,'in-flight delete completes exactly once');api.delete_image=unlockedDeleteAPI;
      // Folder operations keep their original node and API/data semantics.
      for(const name of ['空','甲']){
        await seed();openGalleryBrowse('folder');$('galleryBrowseManage').click();
        const row=[...$('galleryBrowseList').querySelectorAll('.gallery-browse-option')].find(node=>JSON.parse(node.dataset.value)===name).parentElement;
        let button=row.querySelector('.folder-delete-btn');button.scrollIntoView({block:'nearest'});const box=button.getBoundingClientRect();
        button.click();armedGeometry(button,box,'folder '+name+' compact='+compact);noDeletePrompt('folder');
        escapeDelete();ok(button.textContent==='删除分类','folder Escape resets label');
        openGalleryBrowse('folder');if(!galleryBrowseManaging)$('galleryBrowseManage').click();
        button=[...$('galleryBrowseList').querySelectorAll('.gallery-browse-option')].find(node=>JSON.parse(node.dataset.value)===name).parentElement.querySelector('.folder-delete-btn');
        button.click();$('galleryBrowseList').click();ok(!button.classList.contains('is-armed'),'folder outside cancels');
        button.click();renderGalleryBrowseList();ok(!armedDelete,'folder refresh cancels');
        const next=[...$('galleryBrowseList').querySelectorAll('.gallery-browse-option')].find(node=>JSON.parse(node.dataset.value)===name).parentElement.querySelector('.folder-delete-btn');
        next.click();next.click();await settle();
        ok(!folderNames.includes(name)&&allImages.length===3&&(name==='空'||allImages.filter(im=>im.id==='a'||im.id==='b').every(im=>im.folder==='')),'folder double click keeps images and removes '+name);
        noDeletePrompt('folder completed');$('galleryBrowseDialog').close();
      }
    }
    ok(forbiddenDeletePrompts===0,'all gallery and folder routes invoked zero confirmation dialogs');
    HTMLDialogElement.prototype.showModal=oldShowModal;Object.assign(api,deleteFixtureAPI);bindConciseMode(false);

    flush=beforeDeleteChecksFlush;

    await manualSlotChecks();
    let workspacePrefs={left:.24,right:.34,core_open:false};
    let conciseWorkspacePrefs={left:.19,right:.54};
    conciseWorkspaceLayout=clone(conciseWorkspacePrefs);
    api.workspace_ui=async()=>clone(workspacePrefs);
    api.save_workspace_ui=async value=>{workspacePrefs=clone(value);calls.push(['workspace-ui',clone(value)]);return true;};
    api.save_concise_workspace_ui=async value=>{conciseWorkspacePrefs=clone(value);calls.push(['concise-workspace-ui',clone(value)]);return value;};
    await bindWorkspaceLayout();bindV2EditorFocus();
    ok(equal(workspaceLayout.order,['ai','editor','viewer']),'legacy three-key workspace layout restores default pane order');
    draft=ensurePromptCores({...draft,positive:'concise baseline',negative:'keep negative',characters:[{name:'Alice',positive:'smile',negative:'blur'}]});
    draft.core.positive='locked style';draft.core.positive_locked=true;
    advancedPromptsEnabled=true;renderAdvancedPrompts();
    $('styleCorePositive').value=draft.core.positive;
    $('positive').value=draft.positive;$('negative').value=draft.negative;renderCharacters();
    $('chatModelControls').hidden=false;$('apiModelControls').hidden=true;
    $('chatModel').innerHTML='<option value="fixture-subscription" selected>Subscription fixture</option>';
    $('apiModelPicker').innerHTML='<option value="fixture-model" selected>API fixture</option>';
    $('chatStatus').textContent='已自动填入中间';
    $('chatInput').value='保留此输入';$('chatSend').disabled=false;
    // Exercise panels that are normally conditional, then verify exact restoration.
    for(const id of ['aiRequestPanel','aiAttachments','imagePromptVersions'])$(id).hidden=false;
    const shown=node=>!!node&&node.checkVisibility()&&node.getBoundingClientRect().width>0&&node.getBoundingClientRect().height>0;
    const hideSelectors=['#leftSidebar .sidebar-tabs','#workflowPanel',
      '.ai-source-label','#aiSettings','#apiRefreshModels','#aiSettingsDetails','#aiQuickPresetBar','#imagePromptVersions',
      '.chat-conversations','#aiRequestPanel','.chat-conversation-current','#chatEmptyState','#chatMessages','#aiAttachments',
      '.v2-ai-target','.ai-composer-tools','#chatManualApply','#reversePromptPanel',
      '.continuous-launch-bar','#continuousPanel','#novelGenPanel','#reverseCompareToggle','#reversePromptComparison',
      '#copyAll','#coreExportBtn','#aiPasteBtn','#promptPasteBtn','#promptEditorBtn','#saveFull','#workflowEditor','.core-inline','.base-section .text-btn',
      '.feature-help-mark','#saveCharacter','#preciseReferencePanel',
      '#moveImageBtn','#exportBtn','#locateImageBtn','#promptAutoNameBtn','#inspectBtn',
      '#galleryQuickFilters','#galleryFolderContextBar','.folder-controls.gallery-folder-controls','#galleryRecentFilters',
      '.gallery-library-tools','.gallery-selection-heading','#batchBar','#aiOrganizeBox','#imageAITools'];
    const hiddenNodes=[...new Set(hideSelectors.flatMap(selector=>[...document.querySelectorAll(selector)]))];
    const beforeVisibility=hiddenNodes.map(node=>[node,shown(node),node.hidden]);
    const coreNodes=[...document.querySelectorAll('.core-inline')];
    const coreBefore=coreNodes.map(node=>[node,node.innerHTML,[...node.querySelectorAll('textarea')].map(input=>input.value)]);
    const filterBefore=JSON.stringify(sendFilter),coreDataBefore=JSON.stringify(draft.core);
    const handlersBefore=[sendChatPrompt,applyChatResult,$('chatSend').onclick];
    api.save_concise_mode=async enabled=>{calls.push(['concise-mode',enabled]);return enabled;};
    bindConciseMode(false);
    ok(!shown($('concisePromptFeed')),'prompt feed is hidden in normal mode');
    ok(['conciseChatPicker','conciseChatNew','conciseChatDelete'].every(id=>!shown($(id))),'concise window controls are hidden in normal mode');
    const fitsTop=label=>{
      const bar=document.querySelector('.topbar'),r=bar.getBoundingClientRect();
      ok(bar.scrollWidth<=bar.clientWidth+1,'concise topbar zero overflow '+label+' at '+innerWidth+' '+bar.scrollWidth+'/'+bar.clientWidth);
      for(const node of [$('conciseModeToggle').closest('label'),$('appGuideBtn')]){
        const b=node.getBoundingClientRect();
        ok(shown(node)&&b.left>=r.left&&b.right<=r.right+1&&b.top>=r.top&&b.bottom<=r.bottom+1,'concise topbar control unclipped '+label+' '+(node.id||'toggle'));
      }
    };
    // Earlier modal focus tests can leave the document scrolled; start at the topbar.
    window.scrollTo(0,0);await settle();
    fitsTop('off');
    const paneBox=node=>{const r=node.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(v=>Math.round(v*100)/100);};
    const topControls=[...document.querySelectorAll('.topbar button,.topbar label,.lineage-major-tabs')].filter(shown);
    const topBefore=topControls.map(paneBox);
    const panes=[...document.querySelectorAll('.workspace>[data-workspace-pane]')];
    const paneWidthsBefore=panes.map(node=>node.getBoundingClientRect().width);
    const normalLayoutBefore=clone(workspaceLayout);
    ok($('advancedPromptsToggle').closest('label').nextElementSibling===$('conciseModeToggle').closest('label'),'concise switch immediately follows advanced switch');
    $('conciseModeToggle').click();await settle();
    ok(conciseModeEnabled&&document.body.classList.contains('concise-mode-on')&&calls.some(c=>c[0]==='concise-mode'&&c[1]===true),'concise switch applies class and persists true');
    fitsTop('on');
    ok(shown($('concisePromptFeed'))&&shown($('concisePromptList')),'concise prompt feed and scroll list are visible');
    ok(['conciseChatPicker','conciseChatNew','conciseChatDelete'].every(id=>shown($(id))),'concise window controls are visible in prompt feed');
    ok(document.querySelectorAll('#draftContextTag').length===1&&$('concisePromptContext').textContent===$('draftContextTag').textContent,'feed context mirrors the target without duplicating its ID');
    ok(topControls.every(shown)&&equal(topControls.map(paneBox),topBefore),'concise keeps every topbar button visible at identical coordinates '+JSON.stringify(topControls.map((node,i)=>({id:node.id||node.className,shown:shown(node),before:topBefore[i],after:paneBox(node)}))));
    const conciseWidths=panes.map(node=>node.getBoundingClientRect().width);
    ok(conciseWidths[2]>paneWidthsBefore[2]*1.25&&conciseWidths[0]<paneWidthsBefore[0]&&conciseWidths[1]<paneWidthsBefore[1],'concise substantially enlarges viewer while compressing AI and editor '+JSON.stringify({normal:paneWidthsBefore,concise:conciseWidths}));
    ok(equal(workspaceLayout,normalLayoutBefore)&&equal(conciseWorkspaceLayout,{left:.19,right:.54}),'mode toggle keeps normal and concise preferences independent');
    for(const node of panes)ok(node.scrollWidth<=node.clientWidth+1,'default concise pane has zero horizontal overflow '+node.dataset.workspacePane+' '+node.scrollWidth+'/'+node.clientWidth);
    const compactWeights=clone(conciseWorkspaceLayout),parameterDrawer=document.querySelector('.parameter-drawer'),parametersWereOpen=parameterDrawer.open;
    conciseWorkspaceLayout={left:.10,right:.80};parameterDrawer.open=true;renderWorkspaceLayout();
    ok(Math.abs(panes[0].getBoundingClientRect().width-200)<1&&Math.abs(panes[1].getBoundingClientRect().width-265)<1,'concise resizing respects compressed AI/editor minima 200/265');
    for(const node of panes)ok(node.scrollWidth<=node.clientWidth+1,'minimum-width concise pane with open parameters has zero horizontal overflow '+node.dataset.workspacePane+' '+node.scrollWidth+'/'+node.clientWidth);
    const windowBar=document.querySelector('.concise-chat-bar');
    ok(windowBar.scrollWidth<=windowBar.clientWidth+1&&$('leftSidebar').scrollWidth<=$('leftSidebar').clientWidth+1,'compact conversation bar has zero horizontal overflow at 200px AI width');
    const minInput=$('chatInput').getBoundingClientRect(),minSend=$('chatSend').getBoundingClientRect(),minPanel=$('chatPanel').getBoundingClientRect();
    ok(minInput.height>=112&&minInput.height<=260&&minSend.top-minInput.bottom<=48&&minPanel.bottom-minSend.bottom<=24&&minSend.bottom<=innerHeight,'window controls preserve composer size and bottom docking at 200px');
    conciseWorkspaceLayout=compactWeights;parameterDrawer.open=parametersWereOpen;renderWorkspaceLayout();
    ok(['toggleAI','workflowToggle','lineageEditorTab','lineageBrowseTab'].every(id=>shown($(id))),'concise topbar AI workflow and lineage controls remain visible');
    for(const node of hiddenNodes)ok(!shown(node),'concise hides '+(node.id||node.className));
    const retained=['#leftSidebar','#leftDivider','#aiProvider','#chatModel','#chatInput','#chatStatus','#chatSend','#draftTitle',
      '#positive','#negative','#characterName','#characterPositive','#characterNegative','.parameter-drawer','#costPanel',
      '#generateBtn','#generationStatus','#imageStage','#gallery','#galleryDivider','#imageTitle','#renameImageBtn',
      '#imageSearch','#favoriteFilter','#zoomImageBtn','#reuseBtn'];
    for(const selector of retained)ok(shown(document.querySelector(selector)),'concise retains positive geometry '+selector);
    const inputRect=$('chatInput').getBoundingClientRect(),sendRect=$('chatSend').getBoundingClientRect();
    ok(inputRect.height>=112&&inputRect.height<=260&&sendRect.top>=inputRect.bottom&&sendRect.top-inputRect.bottom<=48&&sendRect.bottom<=innerHeight,'concise input stays comfortably bounded right above send button '+JSON.stringify({inputH:inputRect.height,gap:sendRect.top-inputRect.bottom,sendBottom:sendRect.bottom,innerHeight}));
    const panelRect=$('chatPanel').getBoundingClientRect(),composerRect=document.querySelector('.v2-ai-composer').getBoundingClientRect(),feedRect=$('concisePromptFeed').getBoundingClientRect();
    ok(panelRect.bottom-sendRect.bottom>=-1&&panelRect.bottom-sendRect.bottom<=24&&Math.abs(panelRect.bottom-composerRect.bottom)<=24,'concise composer docks with no dead bottom void '+JSON.stringify({void:panelRect.bottom-sendRect.bottom,composerBottom:composerRect.bottom,panelBottom:panelRect.bottom}));
    ok(feedRect.height>=96&&feedRect.bottom<=composerRect.top&&getComputedStyle($('concisePromptList')).overflowY==='auto','feed owns the flexible middle and scrolls independently');
    ok($('chatPanel').scrollWidth<=$('chatPanel').clientWidth+1,'concise composer has no horizontal overflow or inherited negative margins');
    const columns=['#leftSidebar','.editor','.viewer'].map(selector=>document.querySelector(selector).getBoundingClientRect());
    ok(columns[0].right<=columns[1].left&&columns[1].right<=columns[2].left&&columns[2].right<=innerWidth,'concise preserves three non-overlapping columns');
    $('chatModelControls').hidden=true;$('apiModelControls').hidden=false;
    ok(shown($('apiModelPicker'))&&!shown($('chatModel'))&&$('apiModelPicker').value==='fixture-model','concise exposes only active API model');
    $('chatModelControls').hidden=false;$('apiModelControls').hidden=true;
    ok(shown($('chatModel'))&&!shown($('apiModelPicker'))&&$('chatModel').value==='fixture-subscription','concise preserves subscription model selection');
    $('toggleAI').click();await settle();
    ok(!shown($('leftSidebar'))&&shown($('leftDivider'))&&!shown($('rightDivider'))&&shown(document.querySelector('.viewer')),'concise retains functional AI visibility toggle and aligned two-pane layout');
    $('toggleAI').click();await settle();$('leftSidebar').dataset.tab='story';
    ok(shown($('chatInput'))&&!shown($('workflowPanel')),'concise shows composer even after story tab');
    $('leftSidebar').dataset.tab='chat';
    ok(advancedPromptsEnabled&&$('advancedPromptsToggle').checked&&JSON.stringify(sendFilter)===filterBefore&&JSON.stringify(draft.core)===coreDataBefore,'concise leaves advanced mode, filters and locked core data intact');
    for(const [node,html,values] of coreBefore)ok(node.isConnected&&node.innerHTML===html&&equal([...node.querySelectorAll('textarea')].map(input=>input.value),values),'concise preserves core DOM and values');
    ok(handlersBefore[0]===sendChatPrompt&&handlersBefore[1]===applyChatResult&&handlersBefore[2]===$('chatSend').onclick,'concise keeps AI send and automatic apply handlers unchanged');
    $('positive').value='edited in concise mode';$('positive').dispatchEvent(new Event('input',{bubbles:true}));await flush();
    ok(draft.positive==='edited in concise mode'&&draftWrites.at(-1).positive==='edited in concise mode','concise positive input persists through real bound handler');
    // External image read stays mocked; production gallery click and preview render run.
    const previousActivate=activateGalleryImage;activateGalleryImage=selectImage;
    allImages.forEach(im=>im.image=thumb);galleryIgnoreClickUntil=0;
    imageButton('b').click();await settle();
    ok(selected.id==='b'&&$('imageTitle').value===selected.title&&shown($('mainImage')),'concise gallery click updates real preview');
    activateGalleryImage=previousActivate;
    const conciseHeight=parseInt(viewerNode.style.getPropertyValue('--gallery-pane-height'),10),conciseDivider=divNode.getBoundingClientRect();
    divNode.dispatchEvent(new PointerEvent('pointerdown',{button:0,clientY:conciseDivider.top,pointerId:2,bubbles:true}));
    divNode.dispatchEvent(new PointerEvent('pointermove',{button:0,clientY:conciseDivider.top-30,pointerId:2,bubbles:true}));
    divNode.dispatchEvent(new PointerEvent('pointerup',{button:0,clientY:conciseDivider.top-30,pointerId:2,bubbles:true}));await settle();
    ok(parseInt(viewerNode.style.getPropertyValue('--gallery-pane-height'),10)>conciseHeight&&shown($('galleryDivider')),'concise gallery divider remains draggable');
    divNode.ondblclick();await settle();
    $('conciseModeToggle').click();await settle();
    ok(!conciseModeEnabled&&!document.body.classList.contains('concise-mode-on')&&calls.some(c=>c[0]==='concise-mode'&&c[1]===false),'concise off persists false and removes only its presentation class');
    fitsTop('restored');
    ok(panes.every((node,i)=>Math.abs(node.getBoundingClientRect().width-paneWidthsBefore[i])<1),'turning concise off immediately restores exact normal widths');
    ok(!shown($('concisePromptFeed')),'prompt feed hides again when concise mode is turned off');
    ok(['conciseChatPicker','conciseChatNew','conciseChatDelete'].every(id=>!shown($(id))),'window controls hide again with concise mode off');
    for(const [node,wasVisible,wasHidden] of beforeVisibility)ok(shown(node)===wasVisible&&node.hidden===wasHidden,'concise restores original visibility '+(node.id||node.className));
    ok($('positive').value==='edited in concise mode'&&$('chatInput').value==='保留此输入'&&advancedPromptsEnabled&&JSON.stringify(draft.core)===coreDataBefore,'concise off preserves edited inputs and advanced core');
    bindConciseMode(true);ok(document.body.classList.contains('concise-mode-on')&&$('conciseModeToggle').checked,'concise bootstrap binding restores saved true');
    api.ai_validate_prompt_budget=async()=>({});api.checkpoint=async()=>{};
    const reply={positive:'AI updated scene',negative:'AI updated negative',characters:[{id:1,name:'Alice',positive:'wave',negative:'blur'}]};
    const applied=await applyChatResult(reply,chatEditorStamp());
    ok(applied&&$('positive').value==='AI updated scene'&&$('negative').value==='AI updated negative'&&$('characterPositive').value==='wave','concise real AI apply renders scene and character prompts automatically');
    ok(draftWrites.at(-1).positive==='AI updated scene'&&JSON.stringify(draft.core)===coreDataBefore&&JSON.stringify(sendFilter)===filterBefore,'concise AI apply persists while retaining locked core and filters');
    bindConciseMode(false);
    delete api.save_concise_mode;await setConciseMode(true);await setConciseMode(false);
    ok(!conciseModeEnabled&&!$('conciseModeToggle').disabled,'concise supports legacy mocks without persistence method');
    api.save_concise_mode=async()=>{throw new Error('fixture concise save failed');};
    let conciseRejected=false;try{await setConciseMode(true);}catch(error){conciseRejected=error.message==='fixture concise save failed';}
    ok(conciseRejected&&!conciseModeEnabled&&!$('conciseModeToggle').checked&&!$('conciseModeToggle').disabled,'concise persistence error propagates and restores switch');
    ok(APP_GUIDE_ITEMS.some(item=>item.title.includes('简洁模式')&&item.text.includes('自动填入')&&item.text.includes('不删除')),'concise guide explains all three columns and data preservation');


    // Slot-based layout: both modes share the same order, widths and dedicated drag handles.
    const pane=key=>document.querySelector('[data-workspace-pane="'+key+'"]');
    const grip=key=>document.querySelector('[data-pane-grip="'+key+'"]');
    const dragPane=async(source,target)=>{
      const transfer=new DataTransfer();
      grip(source).dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:transfer}));
      const destination=pane(target);
      destination.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:transfer}));
      ok(destination.classList.contains('pane-drop-target'),'pane drag highlights destination '+target);
      destination.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));
      grip(source).dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:transfer}));await settle();
      ok(!galleryDrag&&!document.querySelector('.pane-drop-target'),'pane drag does not enter gallery image drag and clears highlights');
    };
    const resizePane=async(id,delta,cancel=false)=>{
      const bar=$(id),rect=bar.getBoundingClientRect(),capture=bar.setPointerCapture,release=bar.releasePointerCapture;
      // Synthetic pointer events cannot own native pointer capture; all app handlers still run.
      bar.setPointerCapture=()=>{};bar.releasePointerCapture=()=>{};
      bar.dispatchEvent(new PointerEvent('pointerdown',{button:0,clientX:rect.x,pointerId:77,bubbles:true,cancelable:true}));
      bar.dispatchEvent(new PointerEvent('pointermove',{button:0,clientX:rect.x+delta,pointerId:77,bubbles:true}));
      if(cancel)bar.dispatchEvent(new PointerEvent('pointercancel',{pointerId:77,bubbles:true}));
      else await bar.onpointerup(new PointerEvent('pointerup',{pointerId:77}));
      bar.setPointerCapture=capture;bar.releasePointerCapture=release;await settle();
    };
    const visualOrder=()=>[...panes].filter(shown).sort((a,b)=>a.getBoundingClientRect().x-b.getBoundingClientRect().x).map(node=>node.dataset.workspacePane);
    const permutations=[['viewer','editor','ai'],['ai','viewer','editor'],['editor','ai','viewer'],['viewer','ai','editor'],['editor','viewer','ai'],['ai','editor','viewer']];
    for(const concise of [false,true]){
      bindConciseMode(concise);
      for(const target of permutations){
        for(let i=0;i<3;i++)if(workspaceLayout.order[i]!==target[i])await dragPane(target[i],workspaceLayout.order[i]);
        ok(equal(visualOrder(),target)&&target.every((key,i)=>pane(key).style.gridColumn===String(2*i+1)),'pane order matches grid columns '+concise+' '+target.join(','));
        ok(equal(workspacePrefs.order,target)&&calls.some(call=>call[0]==='workspace-ui'&&equal(call[1].order,target)),'pane order persisted '+concise+' '+target.join(','));
        // Restore from the API payload through the same shared renderer used at startup.
        workspaceLayout=await api.workspace_ui();renderWorkspaceLayout();
        ok(equal(visualOrder(),target),'persisted pane order restored '+concise+' '+target.join(','));
        await $('leftDivider').ondblclick();
        const otherLayout=clone(concise?workspaceLayout:conciseWorkspaceLayout);
        if(concise){
          ok(equal(conciseWorkspaceLayout,{left:.19,right:.54})&&equal(conciseWorkspacePrefs,conciseWorkspaceLayout),'concise divider double click resets and persists its own weights');
          // Leave drag room on both sides; the default compact editor is near its minimum.
          conciseWorkspaceLayout={left:.30,right:.30};renderWorkspaceLayout();
        }
        const start=panes.map(node=>node.getBoundingClientRect().width);
        await resizePane('leftDivider',24);
        const first=pane(target[0]).getBoundingClientRect().width;
        ok(first>=start[panes.indexOf(pane(target[0]))]+15,'first divider resizes first slot after reorder '+target.join(','));
        const endBefore=pane(target[2]).getBoundingClientRect().width;
        await resizePane('rightDivider',-24);
        ok(pane(target[2]).getBoundingClientRect().width>=endBefore+15,'second divider resizes third slot after reorder '+target.join(','));
        ok(equal(concise?workspaceLayout:conciseWorkspaceLayout,otherLayout),'divider drags leave the other mode weights untouched '+concise);
        ok(equal(concise?conciseWorkspacePrefs:workspacePrefs,activeWorkspaceLayout()),'divider drags persist only the active layout '+concise);
        const sizesBeforeCancel=panes.map(paneBox),savedBeforeCancel=clone(workspacePrefs);
        const conciseBeforeCancel=clone(conciseWorkspacePrefs);
        await resizePane('rightDivider',30,true);
        ok(equal(panes.map(paneBox),sizesBeforeCancel)&&equal(workspacePrefs,savedBeforeCancel),'cancelled resize restores geometry without persisting');
        ok(equal(conciseWorkspacePrefs,conciseBeforeCancel),'cancelled resize also preserves concise saved weights');
        $('toggleAI').click();await settle();
        const two=target.filter(key=>key!=='ai');
        ok(equal(visualOrder(),two)&&!shown(pane('ai'))&&shown($('leftDivider'))&&!shown($('rightDivider')),'AI hidden leaves exactly two aligned panes in order '+target.join(','));
        const beforeTwo=pane(two[0]).getBoundingClientRect().width;
        await resizePane('leftDivider',-20);
        ok(pane(two[0]).getBoundingClientRect().width<beforeTwo-10,'remaining divider resizes two visible panes');
        $('toggleAI').click();await settle();
        ok(equal(visualOrder(),target)&&shown($('rightDivider')),'showing AI restores saved three-pane order');
      }
    }
    // Comfortable preview scaling beyond the removed 32vw cap, with independent gallery height.
    workspaceLayout={left:.24,right:.30,core_open:false,order:['ai','editor','viewer']};conciseWorkspaceLayout={left:.24,right:.30};renderWorkspaceLayout();bindConciseMode(true);
    $('mainImage').hidden=false;$('imageEmpty').hidden=true;
    const stageBefore=$('imageStage').getBoundingClientRect(),imageBefore=$('mainImage').getBoundingClientRect();
    await resizePane('rightDivider',-150);
    const stageAfter=$('imageStage').getBoundingClientRect(),imageAfter=$('mainImage').getBoundingClientRect();
    ok(pane('viewer').getBoundingClientRect().width>innerWidth*.32+30,'concise viewer freely expands beyond 32vw');
    ok(stageAfter.width>stageBefore.width+60&&imageAfter.width>imageBefore.width+60&&stageAfter.height>=stageBefore.height-1,'resizing viewer expands preview and image without squeezing preview height');
    const previewBeforeHeight=$('imageStage').getBoundingClientRect().height,thumbBeforeHeight=Number($('galleryThumbSize').value),dividerHeight=$('galleryDivider').getBoundingClientRect();
    divNode.dispatchEvent(new PointerEvent('pointerdown',{button:0,clientY:dividerHeight.y,pointerId:3,bubbles:true}));
    divNode.dispatchEvent(new PointerEvent('pointermove',{button:0,clientY:dividerHeight.y-100,pointerId:3,bubbles:true}));
    await divNode.onpointerup(new PointerEvent('pointerup',{pointerId:3}));
    ok($('imageStage').getBoundingClientRect().height<previewBeforeHeight-50&&Number($('galleryThumbSize').value)>thumbBeforeHeight,'gallery divider trades substantial preview height for larger gallery and thumbnails');
    divNode.dispatchEvent(new PointerEvent('pointerdown',{button:0,clientY:dividerHeight.y-100,pointerId:4,bubbles:true}));
    divNode.dispatchEvent(new PointerEvent('pointermove',{button:0,clientY:dividerHeight.y+50,pointerId:4,bubbles:true}));
    await divNode.onpointerup(new PointerEvent('pointerup',{pointerId:4}));
    ok($('imageStage').getBoundingClientRect().height>previewBeforeHeight+20&&viewerNode.scrollHeight<=viewerNode.clientHeight+2,'gallery divider expands main preview without viewer clipping');
    await resizePane('rightDivider',100);
    ok($('imageStage').getBoundingClientRect().width<stageAfter.width-60,'viewer preview also shrinks smoothly');
    // Neither changing platform nor image drag is hijacked by the pane handles.
    bindConciseMode(false);await seed();
    const orderBeforeImageDrag=clone(workspaceLayout.order),imageTransfer=dragStart('a');
    pane('editor').dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:imageTransfer}));
    pane('editor').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:imageTransfer}));await settle();
    ok(equal(workspaceLayout.order,orderBeforeImageDrag)&&!document.querySelector('.pane-drop-target'),'image drags never reorder workspace panes');clearGalleryDrag();
    const folderRect=$('galleryFolderBrowse').getBoundingClientRect(),characterRect=$('galleryCharacterBrowse').getBoundingClientRect();
    ok(folderRect.left<characterRect.left,'folder browse is physically left of character browse');
    await $('leftDivider').ondblclick();bindConciseMode(false);


    // Use the real platform change handler, with only external API results mocked.
    const connection={id:'fixture-api',name:'Fixture API',provider:'compatible',model:'fixture-model'};
    api.ai_state=async()=>({active:'chatgpt',profiles:[connection],presets:Object.fromEntries(['grok','deepseek','claude','responses','compatible'].map(key=>[key,{label:key,base_url:'https://fixture.invalid'}]))});
    api.ai_workspace_state=async()=>({active:'chatgpt',profiles:{chatgpt:{model:'fixture-subscription',options:{},profile_id:'account-two'},'fixture-api':{model:'fixture-model',options:{},profile_id:null}}});
    api.save_ai_workspace=async(id,value)=>{calls.push(['ai-workspace-selection',id,clone(value)]);return value;};
    api.ai_conversations=async()=>({active:'fixture-conversation',items:[{id:'fixture-conversation',title:'Fixture conversation',turns:0}],history:[]});
    api.ai_request_status=async()=>null;
    chatState={profiles:[{id:'account-two',label:'Fixture account'}],active:'account-two',model:'fixture-subscription',connected:true,sharing:true,reasoning:{},history:[]};
    chatModels=[{slug:'fixture-subscription',name:'Subscription fixture'}];
    $('chatModel').innerHTML='<option value="fixture-subscription" selected>Subscription fixture</option>';
    await initializeAIWorkspace('draft');await bindAIIntegrations();bindConciseMode(true);
    $('aiProvider').value='fixture-api';$('aiProvider').dispatchEvent(new Event('change',{bubbles:true}));await settle();
    ok(currentAI()==='fixture-api'&&shown($('aiProvider'))&&shown($('apiModelPicker'))&&!shown($('chatModel'))&&$('apiModelPicker').value==='fixture-model','concise platform dropdown switches to API and restores its selected model through production handler');
    $('aiProvider').value='chatgpt';$('aiProvider').dispatchEvent(new Event('change',{bubbles:true}));await settle();
    ok(currentAI()==='chatgpt'&&shown($('aiProvider'))&&shown($('chatModel'))&&!shown($('apiModelPicker'))&&$('chatModel').value==='fixture-subscription','concise platform dropdown switches back to subscription model through production handler');
    ok(calls.some(call=>call[0]==='ai-workspace-selection'&&call[2].active==='fixture-api')&&calls.some(call=>call[0]==='ai-workspace-selection'&&call[2].active==='chatgpt'),'platform selections persist through original AI workspace API');

    // Concise auto-audit toggle: local filtering upfront (no pre-send AI), failure fallback AI toggle, and concise auto-gen toggle.
    api.save_concise_auto_audit=async enabled=>{calls.push(['concise-auto-audit',enabled]);return enabled;};
    api.save_concise_fail_auto_ai=async enabled=>{calls.push(['concise-fail-auto-ai',enabled]);return enabled;};
    api.save_ai_auto_generate=async enabled=>{calls.push(['save-ai-auto-generate',enabled]);return enabled;};
    advancedPromptsEnabled=false;renderAdvancedPrompts();
    sendFilter={enabled:false,minor_protection:false,scene_positive:'custom concise tag',scene_negative:'',character_positive:'',character_negative:''};
    workspaceSendFilters.delete(editorAIWorkspace());
    aiReviewSettings.prompt_inspector_ai_review={...reviewDefault(),enabled:false,pid:'fixture-api',model:'fixture-model'};
    aiReviewSettings.ai_failure_diagnosis=reviewDefault();aiReviewLoaded=true;
    api.ai_review_prompt=async()=>{calls.push(['unexpected-pre-send-review']);throw new Error('pre-send review must not run');};
    api.ai_analyze_failure=async(pid,rid,automatic,fallback=false)=>{calls.push(['concise-diagnosis',pid,rid,automatic,fallback]);return {cause:'疑似拒绝词',suspected_terms:[{term:'suspected failure cue',field:'scene_positive',reason:'clue',confidence:0.8}]};};
    bindAIAutoGeneration(false);bindConciseFailAutoAI(true);bindConciseAutoAudit(true);bindConciseMode(true);
    ok(shown($('conciseAuditToggle'))&&shown($('conciseFailAutoAIToggle'))&&shown($('conciseAutoGenToggle'))&&conciseSilentAuditActive()&&conciseFailAutoAIActive()&&$('conciseAuditToggle').textContent.startsWith('审查过滤 · 已开'),'concise audit, fail-only AI and auto-gen toggles are visible inside concise mode');
    ok(effectiveSendFilter().enabled&&effectiveSendFilter().minor_protection&&effectiveSendFilter().scene_positive.includes('custom concise tag')&&!advancedPromptsEnabled,'concise silent audit activates outbound filter and minor protection without modifying saved normal toggles');
    const normalFilterBefore=clone(sendFilter);
    $('topSendFilterToggle').click();await settle();
    ok(!conciseAutoAuditEnabled&&$('conciseAuditToggle').getAttribute('aria-pressed')==='false'&&!effectiveSendFilter().enabled&&$('topSendFilterSettingsBtn').hidden,'top switch disables concise audit and hides settings');
    $('conciseAuditToggle').click();await settle();
    ok($('topSendFilterToggle').checked&&!$('topSendFilterSettingsBtn').hidden&&equal(sendFilter,normalFilterBefore),'left concise toggle syncs top switch without changing normal filter config');
    $('topSendFilterSettingsBtn').click();await settle();assertFilterFits();
    ok(getComputedStyle($('sendFilterBox')).display!=='none'&&getComputedStyle($('characterSendFilterBox')).display!=='none','full filter panels stay accessible in concise mode');
    const conciseCountBefore=countSendFilterTerms(sendFilter);
    $('sendFilterSceneNegative').value='concise edited rule';$('sendFilterSceneNegative').dispatchEvent(new Event('input'));await saveChain;
    ok(sendFilter.scene_negative==='concise edited rule'&&saved.at(-1).enabled===normalFilterBefore.enabled&&effectiveSendFilter().scene_negative==='concise edited rule','concise modal edits rules and persists without enabling normal master');
    ok($('conciseAuditToggle').textContent.includes('总规则 '+(conciseCountBefore+1)),'concise toggle refreshes global rule count after modal edits');
    $('sendFilterPreview').open=true;await showSendFilterPreview();
    ok(calls.at(-1)[0]==='filter-preview'&&calls.at(-1)[1].scene_negative==='concise edited rule','concise edited rules refresh preview');
    $('sendFilterPreview').open=false;$('sendFilterDialogClose').click();await settle();
    bindConciseMode(false);
    ok(!$('topSendFilterToggle').checked&&!effectiveSendFilter().enabled,'leaving concise restores saved normal off state');
    bindConciseMode(true);
    ok($('topSendFilterToggle').checked&&effectiveSendFilter().enabled,'returning concise restores its independent on state');
    aiRequests.clear();failureAutoSeen.clear();
    const prevAsk=api.ai_ask,prevApplyTarget=api.ai_apply_target,prevApplied=api.ai_applied,prevGenStatus=api.ai_generation_status,prevAutoSnap=api.ai_auto_generation_snapshot,prevRemember=api.remember_ai_instruction,prevAccount=api.account;
    const prevQuote=api.quote_cost,prevGen=api.generate,prevDraftImageId=draftImageId,prevAutoGen=aiAutoGenerateEnabled;
    const autoAccount={tier:3,anlas:1000,active:true,usage:null};setAccount(autoAccount);draftImageId=null;
    const feedQuickTools=aiQuickTools,feedInput=$('chatInput').value;
    aiQuickTools={...aiQuickTools,instructions:Array.from({length:4},(_,i)=>({id:'feed-'+i,title:'最近指令 '+i,text:'最近画面指令 '+i}))};renderAIQuickTools();
    ok($('concisePromptList').textContent.includes('平时仅本地规则过滤')&&$('concisePromptList').textContent.includes('未过才用 AI')&&$('concisePromptList').textContent.includes('填入后手动生图'),'empty feed summarizes active local audit and generation toggles');
    const feedChips=$('concisePromptList').querySelectorAll('.concise-prompt-chips button');
    ok(feedChips.length===3,'empty feed offers at most three recent instruction chips');feedChips[0].click();
    ok($('chatInput').value==='最近画面指令 0'&&document.activeElement===$('chatInput'),'recent instruction chip refills and focuses composer');
    aiQuickTools=feedQuickTools;$('chatInput').value=feedInput;renderAIQuickTools();
    api.account=async()=>clone(autoAccount);
    api.remember_ai_instruction=async()=>({instructions:[],presets:[],default_preset:null});
    draft.characters=[0,1,2].map(i=>({...newPromptCharacter('角色 '+(i+1)),positive:'source pose '+i}));
    api.ai_ask=async()=>({prompts:{positive:'concise generated sky',negative:'blur',characters:[{id:1,name:'角色 1',source_index:0,positive:'retained pose',negative:''},{id:2,name:'狂三',source_index:2,positive:'new identity',negative:''}]},conversation_deleted:false});
    api.ai_apply_target=async()=>true;
    api.ai_applied=async(_p,_r,applied,message)=>{
      // Force the apply reply to arrive AFTER auto-generation published progress.
      await aiRequests.get(_r).autoGenerationStatusSave;
      return {request_id:_r,model:'fixture-subscription',operation:'prompt',received_chars:20,elapsed:0.1,updated:1,usage:{},status:applied?'applied':'not_applied',message,timeline:[{status:'applied'}]};
    };
    api.ai_generation_status=async(_p,_r,status,message,_task,completed)=>({request_id:_r,model:'fixture-subscription',operation:'prompt',received_chars:20,elapsed:0.2,updated:2,usage:{},status:'applied',message:'已填入',auto_generation:{status,message,completed},timeline:[{status:'applied'}]});
    api.ai_auto_generation_snapshot=async(t,plan)=>({draft:{...clone(draft),...clone(plan.draft),count:1},filter:clone(sendFilter),folder:null,advanced_prompts_enabled:false});
    api.quote_cost=async job=>({known:false,affordable:true,per_image:0,total:0,balance:1000,account:clone(autoAccount)});
    let finishFeedGeneration;
    api.generate=async(frame,approved,flt)=>{calls.push(['concise-auto-gen-run',clone(frame),clone(flt)]);await new Promise(resolve=>{finishFeedGeneration=resolve;});return {status:'generated',ids:[],character_sorts:[]};};
    $('conciseAutoGenToggle').click();await settle();
    ok(aiAutoGenerateEnabled&&$('aiAutoGenerate').checked&&$('conciseAutoGenToggle').textContent==='填入后生图 · 开'&&$('chatSend').textContent.includes('并生图')&&calls.some(c=>c[0]==='save-ai-auto-generate'&&c[1]===true),'concise auto-gen toggle syncs with #aiAutoGenerate and updates send label');
    ok($('concisePromptList').textContent.includes('填入后生图')&&!$('concisePromptList').textContent.includes('填入后手动生图'),'empty feed immediately reflects auto-generation toggle');
    $('chatInput').value='draw sky without calling review AI upfront';$('chatSend').disabled=false;
    await sendChatPrompt();
    ok($('chatStatus').textContent.includes('生图')&&!['已保存到 AI 编辑版','已填入对应任务'].includes($('chatStatus').textContent),'send completion cannot clobber already-published auto-generation status');
    await settle();
    ok(!calls.some(c=>c[0]==='unexpected-pre-send-review'),'initial send in concise mode uses local filtering only without calling AI review upfront');
    ok(calls.some(c=>c[0]==='concise-auto-gen-run'&&c[1].positive==='concise generated sky'&&c[2].enabled===true&&c[2].minor_protection===true),'concise send with auto-gen enabled runs generation with active concise filter');
    ok(equal(calls.filter(c=>c[0]==='concise-auto-gen-run').at(-1)[1].characters.map(c=>[c.name,c.positive]),[['角色 1','retained pose'],['狂三','new identity']]),'concise automatic generation consumes applied deletion and rename without stale slots');
    ok($('chatStatus').textContent.includes('生图')||$('chatStatus').textContent.includes('已保存'),'concise chatStatus surfaces auto-generation progress cleanly');
    const feedTask=selectedAIRequest(),sentPrompt='draw sky without calling review AI upfront';
    const feedCard=$('concisePromptList').querySelector('.concise-prompt-card');
    ok(feedCard.querySelector('.concise-prompt-snippet').textContent===sentPrompt&&feedCard.querySelector('.concise-prompt-snippet').title===sentPrompt&&feedCard.querySelector('.concise-prompt-status').textContent.includes('生图'),'sent prompt survives cleared input as a concise progress card');
    ok(getComputedStyle(feedCard.querySelector('.concise-prompt-snippet')).webkitLineClamp==='2','sent prompt snippet is clamped to two lines');
    ok(!$('chatInput').value&&feedCard.querySelector('button').type==='button','sent prompt is cleared only from composer, with a non-submit refill button');
    feedCard.querySelector('button').click();
    ok($('chatInput').value===sentPrompt&&document.activeElement===$('chatInput'),'prompt card refill restores exact sent text and focuses input');
    feedTask.activity.raw_text='PRIVATE_AI_BODY';feedTask.activity.preview='PRIVATE_THINKING';feedTask.activity.usage={output_tokens:123456};feedTask.activity.outbound={payload:'PRIVATE_JSON'};
    renderConcisePromptFeed();
    ok(!/PRIVATE_|123456|concise generated sky/.test($('concisePromptFeed').textContent),'feed never exposes response body, thinking, tokens or outbound JSON');
    for(const [id,fields] of [['other-workspace',{workspaceId:'image:feed-other'}],['other-provider',{pid:'feed-other'}],['other-conversation',{cid:'feed-other'}],['other-operation',{operation:'paste'}]])aiRequests.set(id,{...feedTask,id,...fields});
    renderConcisePromptFeed();ok($('concisePromptList').querySelectorAll('.concise-prompt-card').length===1,'feed isolates current workspace, provider, active conversation and prompt operations');
    for(const id of ['other-workspace','other-provider','other-conversation','other-operation'])aiRequests.delete(id);
    const longFeedPrompt='<img src=x onerror=alert(1)> '+ 'long-unbroken-prompt-'.repeat(70);
    for(let i=0;i<24;i++)aiRequests.set('feed-scroll-'+i,{...feedTask,id:'feed-scroll-'+i,sequence:feedTask.sequence+i+1,inputText:longFeedPrompt});
    renderConcisePromptFeed();
    const fullFeedRect=$('chatPanel').getBoundingClientRect(),fullSendRect=$('chatSend').getBoundingClientRect();
    ok($('concisePromptList').scrollHeight>$('concisePromptList').clientHeight&&fullFeedRect.bottom-fullSendRect.bottom<=24&&fullSendRect.bottom<=innerHeight,'long history scrolls without displacing docked composer');
    ok($('concisePromptList').firstElementChild.dataset.requestId==='feed-scroll-23'&&!$('concisePromptFeed').querySelector('img')&&$('chatPanel').scrollWidth<=$('chatPanel').clientWidth+1,'newest prompt is first and long HTML-like input stays text without horizontal overflow');
    for(let i=0;i<24;i++)aiRequests.delete('feed-scroll-'+i);
    renderConcisePromptFeed();
    delete feedTask.activity.outbound;
    finishFeedGeneration();await settle();await feedTask.autoGenerationStatusSave;
    ok($('concisePromptList').querySelector('.concise-prompt-status').textContent==='已保存 1 张'&&$('chatStatus').textContent.includes('已保存 1 张'),'completed generation updates feed saved count and preserves chat status');
    $('conciseAutoGenToggle').click();await settle();
    ok(!aiAutoGenerateEnabled&&!$('aiAutoGenerate').checked&&$('conciseAutoGenToggle').textContent==='填入后生图 · 关','concise auto-gen toggle switches cleanly back off');
    api.ai_ask=prevAsk;api.ai_apply_target=prevApplyTarget;api.ai_applied=prevApplied;api.ai_generation_status=prevGenStatus;api.ai_auto_generation_snapshot=prevAutoSnap;api.remember_ai_instruction=prevRemember;api.account=prevAccount;api.quote_cost=prevQuote;api.generate=prevGen;
    draftImageId=prevDraftImageId;aiAutoGenerateEnabled=prevAutoGen;syncAIAutoGenerationUI();renderAIControls();
    $('conciseFailAutoAIToggle').click();await settle();
    ok(!conciseFailAutoAIEnabled&&!conciseFailAutoAIActive()&&conciseSilentAuditActive()&&$('conciseFailAutoAIToggle').textContent==='没过才用 AI · 关'&&calls.some(c=>c[0]==='concise-fail-auto-ai'&&c[1]===false),'toggling fail-only AI off keeps local filtering active while disabling failure fallback AI');
    aiRequests.clear();failureAutoSeen.clear();
    const skippedFail={pid:'fixture-api',request_id:'concise-refusal-skip',operation:'prompt',status:'refused',message:'refused',workspace_id:editorAIWorkspace(),outbound:{messages:[{texts:['suspected failure cue']}]}};
    aiRequests.set(skippedFail.request_id,{activity:skippedFail});aiSelectedRequestId=skippedFail.request_id;
    maybeAnalyzeFailures();await settle();
    ok(!calls.some(c=>c[2]==='concise-refusal-skip'),'failure does not invoke AI when fail-only AI switch is OFF');
    $('conciseFailAutoAIToggle').click();await settle();
    ok(conciseFailAutoAIEnabled&&conciseFailAutoAIActive()&&$('conciseFailAutoAIToggle').textContent==='没过才用 AI · 开','toggling fail-only AI back ON enables fallback diagnosis on failure');
    aiRequests.clear();failureAutoSeen.clear();
    const conciseFail={pid:'fixture-api',request_id:'concise-refusal-1',operation:'prompt',status:'refused',message:'refused',workspace_id:editorAIWorkspace(),outbound:{messages:[{texts:['suspected failure cue']}]}};
    aiRequests.set(conciseFail.request_id,{activity:conciseFail});aiSelectedRequestId=conciseFail.request_id;
    maybeAnalyzeFailures();await settle();
    ok(calls.some(c=>c[0]==='concise-diagnosis'&&c[2]==='concise-refusal-1'&&c[4]===true),'concise refusal triggers automatic fallback diagnosis without separate config');
    ok(workspaceSendFilter().scene_positive.includes('suspected failure cue')&&!shown($('aiFailureAnalysis'))&&!document.querySelector('dialog[open]'),'concise silent refusal auto-fills current image filter without showing popup or failure card');
    $('conciseAuditToggle').click();await settle();
    ok(!conciseAutoAuditEnabled&&!conciseSilentAuditActive()&&$('conciseAuditToggle').textContent==='审查过滤：已关闭'&&$('conciseFailAutoAIToggle').classList.contains('is-standby')&&!effectiveSendFilter().enabled&&calls.some(c=>c[0]==='concise-auto-audit'&&c[1]===false),'clicking concise audit toggle off disables silent concise filtering cleanly');
    bindConciseFailAutoAI(true);bindConciseAutoAudit(true);bindConciseMode(false);
    ok(!shown($('conciseAuditToggle'))&&!shown($('conciseFailAutoAIToggle'))&&!shown($('conciseAutoGenToggle'))&&!conciseSilentAuditActive(),'concise toggles hide cleanly outside concise mode');
    aiRequests.clear();failureAutoSeen.clear();workspaceSendFilters.delete(editorAIWorkspace());

    // Production conversation bindings; only external API calls are stubbed.
    const windowAPI=Object.fromEntries(['chatgpt_state','ai_conversations','ai_new_chat','ai_select_chat','ai_delete_chat'].map(key=>[key,api[key]]));
    const windowBefore={...chatConversations,history:clone(chatHistory)},windowInput=$('chatInput').value,windowMode=conciseModeEnabled;
    const windowDrafts=new Map(chatInputDrafts),windowAttachments=new Map(chatAttachmentDrafts),windowRequests=new Map(aiRequests),windowSelected=aiSelectedRequestId;
    let windowState=clone(windowBefore),windowSerial=0,finishNewWindow;
    const windowWorkspace=currentAIWorkspace(),windowProvider=currentAI(),oldWindow=windowState.active;
    try{
      windowState.items.find(item=>item.id===oldWindow).title='旧窗口很长的标题'.repeat(8);
      api.chatgpt_state=async()=>clone(chatState);
      api.ai_conversations=async()=>clone(windowState);
      api.ai_new_chat=async(pid,workspace)=>{
        calls.push(['window-new',pid,workspace]);
        await new Promise(resolve=>{finishNewWindow=resolve;});
        const id='concise-new-window-'+(++windowSerial);
        windowState.items.push({id,title:'新对话',turns:0});windowState.active=id;windowState.history=[];
        return clone(windowState);
      };
      api.ai_select_chat=async(pid,id,workspace)=>{calls.push(['window-select',pid,id,workspace]);windowState.active=id;windowState.history=[];return clone(windowState);};
      api.ai_delete_chat=async(pid,id,workspace)=>{
        calls.push(['window-delete',pid,id,workspace]);windowState.items=windowState.items.filter(item=>item.id!==id);
        if(!windowState.items.length)windowState.items.push({id:'concise-fresh-window-'+(++windowSerial),title:'新对话',turns:0});
        if(windowState.active===id)windowState.active=windowState.items[0].id;
        windowState.history=[];return clone(windowState);
      };
      await bindChatGPT();renderChatConversations(windowState);bindConciseMode(true);
      const idleWindowTask={...feedTask,id:'concise-window-idle',workspaceId:windowWorkspace,pid:windowProvider,cid:oldWindow,running:false,applying:false};
      const runningWindowTask={...idleWindowTask,id:'concise-window-running',running:true};
      aiRequests.set(idleWindowTask.id,idleWindowTask);aiRequests.set(runningWindowTask.id,runningWindowTask);renderAIRequests();
      ok($('concisePromptList').querySelectorAll('.concise-prompt-card').length===2&&$('conciseChatPicker').selectedOptions[0].textContent.includes('1 进行中'),'picker task counts and feed reflect active window');
      const populatedWindowWeights=clone(conciseWorkspaceLayout);conciseWorkspaceLayout={left:.10,right:.80};renderWorkspaceLayout();
      const populatedWindowBar=document.querySelector('.concise-chat-bar'),populatedBarRect=populatedWindowBar.getBoundingClientRect();
      ok(populatedWindowBar.scrollWidth<=populatedWindowBar.clientWidth+1&&$('leftSidebar').scrollWidth<=$('leftSidebar').clientWidth+1&&['conciseChatPicker','conciseChatNew','conciseChatDelete'].every(id=>{const rect=$(id).getBoundingClientRect();return rect.width>0&&rect.left>=populatedBarRect.left&&rect.right<=populatedBarRect.right+1;}),'long window title and live count keep all three controls unclipped at 200px');
      conciseWorkspaceLayout=populatedWindowWeights;renderWorkspaceLayout();
      runningWindowTask.running=false;renderChatTaskCounts();
      ok(!$('conciseChatPicker').selectedOptions[0].textContent.includes('进行中'),'picker updates completed task counts without a conversation refresh');
      runningWindowTask.running=true;renderChatTaskCounts();
      ok($('conciseChatNew').onpointerdown===keepChatRenameFocus&&$('conciseChatDelete').onpointerdown===keepChatRenameFocus,'new and delete preserve inline rename focus');
      $('chatInput').value='旧窗口未发送草稿';
      const newCalls=countCalls('window-new');$('conciseChatNew').click();
      ok(countCalls('window-new')===newCalls+1&&!document.querySelector('dialog[open]'),'new window calls API immediately without modal');
      ok(['conciseChatPicker','conciseChatNew','conciseChatDelete'].every(id=>$(id).disabled),'all concise window controls disable while session API is busy');
      const deletesWhileBusy=countCalls('window-delete');await deleteChatConversationDirect();
      ok(countCalls('window-delete')===deletesWhileBusy,'direct deletion cannot race a busy conversation switch');
      finishNewWindow();await settle();
      const newWindow=chatConversations.active;
      ok(newWindow!==oldWindow&&$('conciseChatPicker').value===newWindow&&[...$('conciseChatPicker').options].some(option=>option.value===oldWindow),'new window switches active selection while preserving old window');
      ok(!$('concisePromptList').querySelector('.concise-prompt-card')&&!$('chatInput').value&&chatInputDrafts.get(chatDraftKey(windowWorkspace,windowProvider,oldWindow))==='旧窗口未发送草稿','new window starts clean and stashes the old unsent prompt');
      $('chatInput').value='新窗口未发送草稿';$('conciseChatPicker').value=oldWindow;$('conciseChatPicker').dispatchEvent(new Event('change',{bubbles:true}));await settle();
      ok(calls.some(call=>call[0]==='window-select'&&call[1]===windowProvider&&call[2]===oldWindow&&call[3]===windowWorkspace)&&chatConversations.active===oldWindow,'picker switches through original workspace-scoped selection API');
      ok($('chatInput').value==='旧窗口未发送草稿'&&$('concisePromptList').querySelectorAll('.concise-prompt-card').length===2,'switching back restores old window draft and prompt cards');
      const directDeletes=countCalls('window-delete');$('conciseChatDelete').click();
      ok(countCalls('window-delete')===directDeletes+1&&!$('chatDeleteDialog').open&&!document.querySelector('dialog[open]'),'concise delete calls API immediately with zero confirmation modal');
      await settle();
      ok(chatConversations.active===newWindow&&![...$('conciseChatPicker').options].some(option=>option.value===oldWindow)&&$('chatStatus').textContent==='已删除对话','direct delete removes picker entry, selects remaining window and reports success');
      ok(!$('concisePromptList').querySelector('.concise-prompt-card')&&$('chatInput').value==='新窗口未发送草稿'&&!chatInputDrafts.has(chatDraftKey(windowWorkspace,windowProvider,oldWindow)),'delete cleans old drafts and restores remaining window without stale cards');
      ok(aiRequests.get(runningWindowTask.id)===runningWindowTask&&runningWindowTask.running,'deleting conversation never cancels or detaches its running request');
      $('conciseChatDelete').click();await settle();
      ok(chatConversations.items.length===1&&chatConversations.active!==newWindow&&$('conciseChatPicker').value===chatConversations.active&&!$('concisePromptList').querySelector('.concise-prompt-card')&&!document.querySelector('dialog[open]'),'deleting last conversation cleanly adopts backend-created fresh window');
      runningWindowTask.running=false;renderAIRequests();
      ok(!$('concisePromptList').querySelector('.concise-prompt-card'),'late completion from deleted conversation never resurfaces in fresh window');
      const deleteAPI=api.ai_delete_chat,freshWindow=chatConversations.active;
      api.ai_delete_chat=async()=>{throw new Error('fixture direct delete failed');};$('conciseChatDelete').click();await settle();
      ok(chatConversations.active===freshWindow&&$('chatStatus').textContent==='fixture direct delete failed'&&!document.querySelector('dialog[open]')&&['conciseChatPicker','conciseChatNew','conciseChatDelete'].every(id=>!$(id).disabled),'failed direct delete retains window, reports inline and releases busy controls');
      api.ai_delete_chat=deleteAPI;bindConciseMode(false);
      const normalDeletes=countCalls('window-delete');setChatConversationListOpen(true);
      let remove=$('chatConversationList').querySelector('.chat-conversation-remove');remove.scrollIntoView({block:'nearest'});const removeBox=remove.getBoundingClientRect();
      remove.click();armedGeometry(remove,removeBox,'normal chat X');noDeletePrompt('normal chat');
      ok(countCalls('window-delete')===normalDeletes&&remove.textContent==='×','normal first X preserves conversation');
      escapeDelete();ok(!remove.classList.contains('is-armed'),'chat Escape cancels');
      remove.click();document.body.click();ok(!armedDelete,'chat outside cancels');
      remove.click();$('chatModel').dispatchEvent(new Event('change',{bubbles:true}));await settle();ok(!armedDelete,'chat model change cancels');
      renderChatConversations(clone(windowState));setChatConversationListOpen(true);remove=$('chatConversationList').querySelector('.chat-conversation-remove');
      remove.click();const normalNew=changeChatConversation();await tick();finishNewWindow();await normalNew;ok(!armedDelete,'chat new conversation cancels');
      setChatConversationListOpen(true);const removes=[...$('chatConversationList').querySelectorAll('.chat-conversation-remove')];
      removes[0].click();removes[1].click();ok(!removes[0].classList.contains('is-armed')&&removes[1].classList.contains('is-armed')&&countCalls('window-delete')===normalDeletes,'chat A then B only arms B');
      await changeChatConversation(freshWindow);ok(!armedDelete,'chat conversation switch cancels');
      setChatConversationListOpen(true);remove=$('chatConversationList').querySelector('.chat-conversation-remove');
      remove.click();stashChatConversationDraft();ok(!armedDelete,'workspace draft handoff clears chat arm');
      remove.click();remove.click();await settle();
      ok(!$('chatDeleteDialog').open&&countCalls('window-delete')===normalDeletes+1&&$('chatStatus').textContent==='已删除对话','normal second X uses shared deletion helper without modal');
      openChatDelete(chatConversations.active);$('chatDeleteCancel').click();await settle();ok(!$('chatDeleteDialog').open,'legacy openChatDelete helper stays callable');
      const toggleAPI=api.save_ai_new_chat_replace_old;
      api.save_ai_new_chat_replace_old=async value=>{calls.push(['new-replace',value]);return value;};
      bindChatNewReplaceOld();ok(!aiNewChatReplaceOldEnabled,'new replace defaults false');
      for(const concise of [false,true]){
        bindConciseMode(concise);renderWorkspaceLayout();
        const toggle=$(concise?'conciseChatNewReplaceOldToggle':'chatNewReplaceOldToggle');
        toggle.click();await settle();
        ok(aiNewChatReplaceOldEnabled&&['chatNewReplaceOldToggle','conciseChatNewReplaceOldToggle'].every(id=>$(id).getAttribute('aria-checked')==='true'),'both new-replace switches sync and persist '+concise);
        const previous=chatConversations.active,key=chatDraftKey(windowWorkspace,windowProvider,previous);
        $('chatInput').value='remove only old draft';chatAttachmentDrafts.set(key,[]);stashChatConversationDraft();
        const before=countCalls('window-delete');$(concise?'conciseChatNew':'chatNew').click();await tick();
        ok(countCalls('window-delete')===before,'old window never deleted before new succeeds');
        finishNewWindow();await settle();
        ok(chatConversations.active!==previous&&!chatConversations.items.some(item=>item.id===previous)&&countCalls('window-delete')===before+1,'new then delete exactly previous window '+concise);
        ok(!chatInputDrafts.has(key)&&!chatAttachmentDrafts.has(key)&&!$('concisePromptList').querySelector('.concise-prompt-card')&&!$('chatDeleteDialog').open&&$('chatStatus').textContent==='已新开窗口并移除旧窗口','replace cleans local drafts and feed without modal '+concise);
        toggle.click();await settle();ok(!aiNewChatReplaceOldEnabled&&$('chatNewReplaceOldToggle').getAttribute('aria-checked')==='false','reverse toggle synchronizes '+concise);
      }
      bindChatNewReplaceOld(true);
      const protectedWindow=chatConversations.active;
      const protectedTask={...runningWindowTask,id:'protect-new',cid:protectedWindow,running:true};aiRequests.set(protectedTask.id,protectedTask);
      const protectedDeletes=countCalls('window-delete'),protectedNew=changeChatConversation();await tick();finishNewWindow();await protectedNew;
      ok(chatConversations.active!==protectedWindow&&chatConversations.items.some(item=>item.id===protectedWindow)&&countCalls('window-delete')===protectedDeletes&&$('chatStatus').textContent==='已新开窗口，旧窗口仍有任务进行中暂未删除','running old task retained without hard deletion');
      aiRequests.delete(protectedTask.id);
      const lateOld=chatConversations.active,lateDeletes=countCalls('window-delete'),lateNew=changeChatConversation();await tick();
      protectedTask.cid=lateOld;aiRequests.set(protectedTask.id,protectedTask);finishNewWindow();await lateNew;
      ok(countCalls('window-delete')===lateDeletes&&chatConversations.items.some(item=>item.id===lateOld),'task starting while new window RPC waits also prevents deletion');
      aiRequests.delete(protectedTask.id);
      const failedOld=chatConversations.active;
      api.ai_delete_chat=async()=>{throw new Error('fixture auto delete failed');};
      const failedNew=changeChatConversation();await tick();finishNewWindow();await failedNew;
      ok(chatConversations.active!==failedOld&&chatConversations.items.some(item=>item.id===failedOld)&&$('chatStatus').classList.contains('error')&&$('chatStatus').textContent==='fixture auto delete failed','failed automatic deletion retains both windows and reports inline');
      api.ai_delete_chat=deleteAPI;
      const newAPI=api.ai_new_chat,notCreated=chatConversations.active,failedCount=countCalls('window-delete');
      api.ai_new_chat=async()=>{throw new Error('fixture new failed');};await changeChatConversation();
      ok(chatConversations.active===notCreated&&countCalls('window-delete')===failedCount,'failed new never deletes old');
      api.ai_new_chat=async()=>clone(windowState);await changeChatConversation();
      ok(chatConversations.active===notCreated&&countCalls('window-delete')===failedCount,'same active ID never deletes old');
      api.ai_new_chat=newAPI;
      const revisionBefore=aiWorkspaceRevision,raced=changeChatConversation();await tick();++aiWorkspaceRevision;finishNewWindow();await raced;
      ok(countCalls('window-delete')===failedCount,'workspace revision change prevents old deletion');
      aiWorkspaceRevision=revisionBefore;chatBusy=false;renderChatConversations(windowState);renderChatState(chatState);
      api.save_ai_new_chat_replace_old=async()=>{throw new Error('fixture toggle failed');};
      await toggleChatNewReplaceOld();
      ok(aiNewChatReplaceOldEnabled&&['chatNewReplaceOldToggle','conciseChatNewReplaceOldToggle'].every(id=>!$(id).disabled&&$(id).getAttribute('aria-checked')==='true')&&$('chatStatus').textContent==='fixture toggle failed','failed toggle preserves saved bool and releases both controls');
      bindChatNewReplaceOld(false);api.save_ai_new_chat_replace_old=toggleAPI;

    }finally{
      Object.assign(api,windowAPI);aiRequests.clear();for(const [id,task] of windowRequests)aiRequests.set(id,task);aiSelectedRequestId=windowSelected;
      renderChatConversations(windowBefore);$('chatInput').value=windowInput;
      chatInputDrafts.clear();for(const [key,value] of windowDrafts)chatInputDrafts.set(key,value);
      chatAttachmentDrafts.clear();for(const [key,value] of windowAttachments)chatAttachmentDrafts.set(key,value);
      bindConciseMode(windowMode);renderAIRequests();
    }

    // Everyday UX: production bindings, no replacement of generation or filter logic.
    conciseWorkspaceLayout={left:.19,right:.54};
    api.save_gallery_view=async value=>{calls.push(['gallery-collapse-view',clone(value)]);return value;};
    for(const concise of [false,true]){
      bindConciseMode(concise);
      await divNode.ondblclick();await settle();
      const stageExpanded=$('imageStage').getBoundingClientRect(),galleryBeforeCollapse=paneBox($('gallerySection'));
      const collapseBtn=$('galleryCollapseBtn');
      ok(shown(collapseBtn)&&collapseBtn.type==='button'&&collapseBtn.getAttribute('aria-pressed')==='false','gallery collapse control available in mode '+concise);
      collapseBtn.click();await settle();
      const stageCollapsed=$('imageStage').getBoundingClientRect();
      ok(viewerNode.classList.contains('gallery-collapsed')&&$('gallerySection').hidden&&!shown($('gallerySection'))&&collapseBtn.textContent==='展开图库'&&collapseBtn.getAttribute('aria-pressed')==='true','collapse completely hides gallery and updates button in mode '+concise);
      ok(stageCollapsed.height>stageExpanded.height*1.35,'collapsed gallery substantially expands current image stage '+JSON.stringify({concise,expanded:stageExpanded.height,collapsed:stageCollapsed.height}));
      ok(calls.filter(c=>c[0]==='gallery-collapse-view').at(-1)[1].collapsed===true,'gallery collapse persists true');
      const cueRect=divNode.getBoundingClientRect(),viewerRect=viewerNode.getBoundingClientRect();
      ok(shown(divNode)&&cueRect.height===22&&viewerRect.bottom-cueRect.bottom<=2&&divNode.textContent.includes('展开图库'),'collapsed divider remains a clickable 22px bottom expand cue');
      ok(viewerNode.scrollWidth<=viewerNode.clientWidth+1&&viewerNode.scrollHeight<=viewerNode.clientHeight+2,'collapsed viewer has zero overflow');
      collapseBtn.click();await settle();
      ok(!$('gallerySection').hidden&&shown($('gallerySection'))&&collapseBtn.textContent==='收起图库'&&equal(paneBox($('gallerySection')),galleryBeforeCollapse)&&calls.filter(c=>c[0]==='gallery-collapse-view').at(-1)[1].collapsed===false,'button restores exact gallery height and saves false');
      collapseBtn.click();await settle();divNode.click();await settle();
      ok(!$('gallerySection').hidden&&calls.filter(c=>c[0]==='gallery-collapse-view').at(-1)[1].collapsed===false,'single divider click restores gallery');
      collapseBtn.click();await settle();await divNode.ondblclick();
      ok(!$('gallerySection').hidden,'double divider click restores gallery');
      collapseBtn.click();await settle();
      const collapsedY=divNode.getBoundingClientRect().top;
      divNode.dispatchEvent(new PointerEvent('pointerdown',{button:0,clientY:collapsedY,pointerId:91,bubbles:true}));
      divNode.dispatchEvent(new PointerEvent('pointermove',{button:0,clientY:collapsedY-40,pointerId:91,bubbles:true}));
      await divNode.onpointerup(new PointerEvent('pointerup',{pointerId:91}));
      ok(!$('gallerySection').hidden&&!viewerNode.classList.contains('gallery-collapsed')&&calls.filter(c=>c[0]==='gallery-collapse-view').at(-1)[1].collapsed===false,'dragging collapsed divider upwards restores and persists gallery');
      await divNode.ondblclick();await settle();
      for(const handle of document.querySelectorAll('.workspace-pane-handle')){
        const r=handle.getBoundingClientRect();
        ok(r.height>0&&r.height<=22&&handle.draggable&&handle.dataset.paneGrip&&handle.getAttribute('aria-label'),'compact accessible draggable grip '+handle.dataset.paneGrip+' concise='+concise);
      }
      const toolbar=document.querySelector('.image-toolbar'),topbar=document.querySelector('.topbar');
      ok(toolbar.scrollWidth<=toolbar.clientWidth+1&&topbar.scrollWidth<=topbar.clientWidth+1,'toolbar and topbar zero horizontal overflow concise='+concise+' width='+innerWidth);
      ok(shown($('quickRegenBtn')),'single-image shortcut visible in both modes '+concise);
      if(concise){
        const buttons=['zoomImageBtn','reuseBtn','quickRegenBtn','galleryCollapseBtn'].map(id=>$(id).getBoundingClientRect());
        ok(buttons.every(r=>Math.abs(r.top-buttons[0].top)<1&&r.right<=toolbar.getBoundingClientRect().right+1),'concise image actions stay on one unclipped row');
        for(const pane of document.querySelectorAll('[data-workspace-pane]'))ok(pane.scrollWidth<=pane.clientWidth+1,'concise pane has no horizontal overflow '+pane.dataset.workspacePane);
      }
    }
    const auditDraftBefore=JSON.stringify(draft),auditGlobalBefore=JSON.stringify(sendFilter),auditWorkspace=editorAIWorkspace();
    bindConciseAutoAudit(true);
    await addAIReviewTerms([{field:'scene_positive',term:'muted colors'},{field:'character_negative',term:'busy background'}],false,null,auditWorkspace);
    ok($('conciseAuditToggle').textContent.startsWith('审查过滤 · 已滤 2 词'),'audit count updates to two via production addAIReviewTerms');
    ok(equal(savedLocal(auditWorkspace),workspaceSendFilter()),'local AI audit writes exact workspace payload');
    $('conciseAuditPeekBtn').click();
    ok(shown($('conciseAuditPopover'))&&!document.querySelector('dialog[open]')&&$('conciseAuditPeekBtn').getAttribute('aria-expanded')==='true','current terms open as nearby nonmodal popover');
    ok($('conciseAuditTerms').textContent.includes('画面正面')&&$('conciseAuditTerms').textContent.includes('角色负面'),'current terms display region labels');
    const auditPopRect=$('conciseAuditPopover').getBoundingClientRect();
    ok(auditPopRect.left>=0&&auditPopRect.right<=innerWidth&&auditPopRect.bottom<=innerHeight,'audit popover stays inside viewport');
    $('conciseAuditTerms').querySelector('[data-audit-field]').click();
    ok($('conciseAuditToggle').textContent.startsWith('审查过滤 · 已滤 1 词')&&!workspaceSendFilter().scene_positive&&workspaceSendFilter().character_negative==='busy background','release removes only selected current-image term');
    await workspaceSendFilterSave;
    ok(savedLocal(auditWorkspace).scene_positive===''&&savedLocal(auditWorkspace).character_negative==='busy background','concise single release persists only remaining local term');
    $('conciseAuditClear').click();await workspaceSendFilterSave;
    ok(savedLocal(auditWorkspace)===null&&!localFilterDB.has(auditWorkspace),'concise clear sends null to remove default record');
    ok($('conciseAuditToggle').textContent.startsWith('审查过滤 · 已开')&&conciseAuditTerms().length===0&&$('conciseAuditTerms').textContent.includes('仅按内置及基础过滤生效，当前图未额外屏蔽词'),'clear current terms updates count and explains base filtering');
    ok(JSON.stringify(draft)===auditDraftBefore&&JSON.stringify(sendFilter)===auditGlobalBefore,'releasing and clearing terms preserve draft text and global rules');
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    ok($('conciseAuditPopover').hidden&&document.activeElement===$('conciseAuditPeekBtn'),'Escape closes term popover and returns keyboard focus');
    $('conciseAuditPeekBtn').click();$('positive').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
    ok($('conciseAuditPopover').hidden,'outside pointer closes term popover');
    workspaceSendFilter().scene_positive='one, two';renderDraft();
    ok($('conciseAuditToggle').textContent.startsWith('审查过滤 · 已滤 2 词'),'renderDraft refreshes manual current-image terms');
    $('conciseAuditToggle').click();await settle();
    ok($('conciseAuditToggle').textContent==='审查过滤：已关闭'&&conciseAuditTerms().length===2,'disabled audit label does not erase current terms');
    $('conciseAuditPeekBtn').click();bindConciseMode(false);
    ok($('conciseAuditPopover').hidden&&!shown(document.querySelector('.concise-audit-row')),'normal mode hides full audit row and closes popover');
    workspaceSendFilters.delete(auditWorkspace);bindConciseAutoAudit(true);

    await seed();draftImageId=null;archiveFolder=null;
    draft=ensurePromptCores({title:'UX fixture',model:'nai-diffusion-5-full',positive:'soft light',negative:'blur',characters:[],width:832,height:1216,steps:28,scale:5,seed:'42',count:3,sampler:'k_euler_ancestral',noise_schedule:'native'});
    renderDraft();
    ok($('draftContextTag').textContent==='独立新画稿'&&$('generateDestHint').textContent==='将存入：未分类','new draft context and empty auto destination');
    draft.characters=[{name:'角色 1',positive:'',negative:''},{name:'   ',positive:'',negative:''},{name:' Alice ',positive:'smile',negative:''}];renderCharacters();
    ok($('generateDestHint').textContent==='将存入：Alice','destination uses first valid named role, skipping blanks and default names');
    archiveFolder='甲';renderFolders();
    ok($('generateDestHint').textContent==='将存入：甲','fixed folder overrides automatic role destination');
    $('archiveFolder').value='""';$('archiveFolder').dispatchEvent(new Event('change',{bubbles:true}));await settle();
    ok($('generateDestHint').textContent==='将存入：未分类'&&archiveFolder==='','unclassified manual folder updates through real change handler');
    $('archiveFolder').value='null';$('archiveFolder').dispatchEvent(new Event('change',{bubbles:true}));await settle();
    ok($('generateDestHint').textContent==='将存入：Alice','returning to automatic archive restores named role destination');
    allImages[0].snapshot=clone(draft);draftImageId='a';await selectImage('a');renderDraft();
    ok($('draftContextTag').textContent==='联动本图 · 图片a','selected and bound gallery image shows exact linked title');
    bindConciseMode(true);ok($('concisePromptContext').textContent==='联动本图 · 图片a','feed follows linked image title');
    draftImageId=null;renderDraft();
    ok($('draftContextTag').textContent==='独立新画稿','selected preview alone never labels an independent draft as linked');
    ok($('concisePromptContext').textContent==='独立新画稿','feed follows independent draft context');
    workflowActive=true;renderDraftContext();
    ok($('concisePromptContext').textContent==='分镜场景','feed follows workflow scene context');
    ok($('draftContextTag').textContent==='分镜场景','workflow context is explicit');workflowActive=false;renderDraftContext();

    const uxAccount={tier:3,anlas:1000,active:true,usage:null};
    api.account=async()=>clone(uxAccount);
    api.quote_cost=async(job,refresh)=>{calls.push(['ux-quote',clone(job),refresh]);return {known:false,affordable:true,per_image:2,total:2*job.count,balance:1000,account:clone(uxAccount)};};
    api.generate=async(...args)=>{calls.push(['ux-generate',...args.map(value=>clone(value))]);return {status:'generated',ids:[],character_sorts:[]};};
    $('accountBtn').classList.remove('connected');$('quickRegenBtn').click();await settle();
    ok($('accountDialog').open&&countCalls('ux-generate')===0,'quick regeneration uses original account guard');$('accountDialog').close();
    setAccount(uxAccount);bindConciseMode(true);
    const uxDraftBefore=JSON.stringify(draft),uxWritesBefore=draftWrites.length;
    $('quickRegenBtn').click();await settle();
    ok(countCalls('ux-generate')===1&&calls.find(c=>c[0]==='ux-generate')[1].count===1&&generationJobs.size===0,'quick regeneration runs exactly one production generation frame');
    ok(JSON.stringify(draft)===uxDraftBefore&&draft.count===3&&$('count').value==='3','single regeneration leaves entire draft and count input unchanged');
    ok(draftWrites.length>uxWritesBefore&&draftWrites.at(-1).count===3&&calls.some(c=>c[0]==='ux-quote'&&c[1].count===1&&c[2]===true),'quick regeneration preserves draft save and single-image fresh quote');
    const uxFrame=calls.find(c=>c[0]==='ux-generate');
    ok(uxFrame[2]===2&&equal(uxFrame[3],effectiveSendFilter())&&equal(uxFrame[4],{folder:archiveFolder}),'quick regeneration reuses approved cost, filtering and archive destination');
    $('generateBtn').click();await settle();
    ok(countCalls('ux-generate')===4&&draft.count===3,'normal generation click still generates original three frames, not its MouseEvent');
    const uxQuote=api.quote_cost;
    api.quote_cost=async(job,refresh)=>({...await uxQuote(job,refresh),affordable:false});
    let uxRejection='';try{await $('quickRegenBtn').onclick();}catch(error){uxRejection=error.message;}
    ok(uxRejection.includes('点数不足')&&countCalls('ux-generate')===4&&draft.count===3,'quick regeneration cannot bypass insufficient-cost guard');api.quote_cost=uxQuote;

    api.save_gallery_view=async value=>{calls.push(['ux-gallery-view',clone(value)]);return value;};
    $('galleryThumbSize').value='88';$('galleryThumbSize').dispatchEvent(new Event('input',{bubbles:true}));
    const uxWheel=new WheelEvent('wheel',{ctrlKey:true,deltaY:-100,bubbles:true,cancelable:true});$('gallery').dispatchEvent(uxWheel);
    ok(uxWheel.defaultPrevented&&$('galleryThumbSize').value==='96'&&$('galleryThumbSizeLabel').textContent==='96px'&&getComputedStyle($('gallery')).getPropertyValue('--gallery-thumb-size').trim()==='96px','Ctrl wheel grows thumbnails by eight and updates hidden slider/readout/CSS');
    $('gallery').dispatchEvent(new WheelEvent('wheel',{ctrlKey:true,deltaY:-100,bubbles:true,cancelable:true}));
    await new Promise(resolve=>setTimeout(resolve,250));
    ok(countCalls('ux-gallery-view')===1&&calls.find(c=>c[0]==='ux-gallery-view')[1].thumb_size===104,'Ctrl wheel burst uses one debounced persistent save');
    const uxNormalWheel=new WheelEvent('wheel',{ctrlKey:false,deltaY:100,bubbles:true,cancelable:true});$('gallery').dispatchEvent(uxNormalWheel);
    ok(!uxNormalWheel.defaultPrevented&&$('galleryThumbSize').value==='104','ordinary gallery wheel retains native scrolling and thumbnail size');
    $('gallery').dispatchEvent(new WheelEvent('wheel',{ctrlKey:true,deltaY:100,bubbles:true,cancelable:true}));
    ok($('galleryThumbSize').value==='96','Ctrl downward wheel shrinks thumbnails by eight');
    for(const [limit,delta] of [[64,100],[220,-100]]){
      $('galleryThumbSize').value=String(limit);$('galleryThumbSize').dispatchEvent(new Event('input',{bubbles:true}));
      $('gallery').dispatchEvent(new WheelEvent('wheel',{ctrlKey:true,deltaY:delta,bubbles:true,cancelable:true}));
      ok(Number($('galleryThumbSize').value)===limit,'Ctrl wheel respects thumbnail bound '+limit);
    }
    await new Promise(resolve=>setTimeout(resolve,250));
    ok(document.querySelector('.gallery-library-tools>summary').textContent==='整理与维护…'&&!document.querySelector('.gallery-library-tools').open,'maintenance tools remain default collapsed with clear label');
    ok(APP_GUIDE_ITEMS.some(item=>item.text.includes('Ctrl')&&item.text.includes('再来一张'))&&APP_GUIDE_ITEMS.some(item=>item.text.includes('逐条放行')&&item.text.includes('悬停')),'quick guide explains new lightweight affordances');
    ok(APP_GUIDE_ITEMS.some(item=>item.title.includes('简洁模式')&&item.text.includes('54%')&&item.text.includes('收起图库')),'guide explains enlarged concise preview and collapsible gallery');
    ok(APP_GUIDE_ITEMS.some(item=>item.title.includes('简洁模式')&&item.text.includes('＋新窗')&&item.text.includes('删窗')&&item.text.includes('不弹确认框')),'guide explains seamless new and direct-delete window controls');
    bindConciseMode(false);


    // Four UX regressions: real controls and layout, no network/provider dependency.
    await seed();draftImageId='a';selected.title='   ';draft.title='';
    const busyBefore=[aiModelsLoading,aiOptionsLoading,aiSelecting,aiModelSaving,aiOptionsSaving,chatBusy];
    for(let busyIndex=0;busyIndex<7;busyIndex++){
      [aiModelsLoading,aiOptionsLoading,aiSelecting,aiModelSaving,aiOptionsSaving,chatBusy]=Array.from({length:6},(_,index)=>busyIndex===index);
      syncV2AIComposer();
      ok($('v2AITarget').textContent==='本图 · 未命名图片','empty image title falls back during background state '+busyIndex);
      for(const button of document.querySelectorAll('[data-v2-ai-action]')){
        $('chatInput').value='保留原指令';button.click();
        ok(!button.disabled&&$('chatInput').value==='保留原指令\n\n'+v2AIInstruction(button.dataset.v2AiAction),'editable shortcut works during state '+busyIndex+' '+button.dataset.v2AiAction);
      }
    }
    bindConciseMode(false);
    for(const button of document.querySelectorAll('[data-v2-ai-action]')){
      const style=getComputedStyle(button),fg=luminance(style.color),bg=luminance(style.backgroundColor),border=luminance(style.borderColor);
      ok((Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)>=4.5&&Number(style.opacity)===1,'quick action has readable non-disabled contrast '+button.dataset.v2AiAction);
      ok((Math.max(border,bg)+.05)/(Math.min(border,bg)+.05)>=3,'quick action has distinguishable border '+button.dataset.v2AiAction);
    }
    switchingImage=true;syncV2AIComposer();
    ok([...document.querySelectorAll('[data-v2-ai-action]')].every(button=>button.disabled),'only image target switching disables shortcut buttons');
    const switchingInput=$('chatInput').value,switchingDrafts=JSON.stringify([...chatInputDrafts]);
    for(const button of document.querySelectorAll('[data-v2-ai-action]')){
      button.click();stageV2AIInstruction(button.dataset.v2AiAction);
      ok($('chatInput').value===switchingInput&&JSON.stringify([...chatInputDrafts])===switchingDrafts,'image switching blocks click and direct staging '+button.dataset.v2AiAction);
    }
    switchingImage=false;[aiModelsLoading,aiOptionsLoading,aiSelecting,aiModelSaving,aiOptionsSaving,chatBusy]=busyBefore;syncV2AIComposer();
    ok($('advancedPromptsToggle').getAttribute('aria-label')==='核心锁定'&&$('advancedPromptsToggle').closest('label').textContent==='核心锁定','core toggle renamed without changing ID');
    ok($('advancedPromptsToggle').closest('label').title.includes('关闭后原有核心仍参与生图且不受锁定拦截'),'core toggle explains preserved core and lock semantics');
    const localRules=document.createElement('div');renderPromptLocalFilters(localRules);
    ok(localRules.textContent.includes('顶部「总过滤」')&&!localRules.textContent.includes('高级提示词'),'local filter guidance independent of core visibility');
    ok(!APP_GUIDE_ITEMS.some(item=>JSON.stringify(item).includes('高级提示词')),'quick guide has no obsolete advanced prompt label');
    const within=(node,label)=>{
      const rect=node.getBoundingClientRect();
      ok(node.scrollWidth<=node.clientWidth+1&&rect.left>=-1&&rect.right<=innerWidth+1,label+' no horizontal overflow '+innerWidth+' '+node.scrollWidth+'/'+node.clientWidth);
    };
    // Quick commands use the live composer in both modes and the 200px minimum sidebar.
    const quickBar=document.querySelector('.v2-ai-quick-actions'),quickButtons=[...quickBar.querySelectorAll('[data-v2-ai-action]')];
    ok(equal(quickButtons.map(b=>[b.dataset.v2AiAction,b.textContent]),[['polish','优化提示词'],['composition','调整构图'],['variation','延展画面'],['style','换此画风'],['viewpoint','换视角']]),'exactly five ordered text-staging shortcuts');
    ok(v2AIInstruction('style')==='只把当前画稿整体换成上方参考的新画风：提取画师串、媒介、线条笔触、光影质感与配套画风正负面，整块清除旧画师与旧画风及冲突负面，不要保留旧画师；权重配比与全稿权重密度一并按新画风调整并压平旧稿多余高权重长句；不要照抄参考里原本的人物、外貌、服装、动作与背景场景，完整保留当前图的角色与主体内容。','style shortcut uses the complete requested instruction');
    const replaceToggle=$('v2ReplaceCleanToggle');
    ok(quickButtons[4].nextElementSibling===replaceToggle&&replaceToggle.parentElement===quickBar&&!replaceToggle.hasAttribute('data-v2-ai-action'),'switch immediately follows the five shortcuts');
    ok(replaceToggle.getAttribute('role')==='switch'&&replaceToggle.getAttribute('aria-checked')==='true'&&replaceToggle.classList.contains('is-on'),'switch defaults on without a click');
    bindV2ReplaceClean(false);ok(replaceToggle.getAttribute('aria-checked')==='false','bootstrap false restores disabled policy');
    bindV2ReplaceClean();ok(replaceToggle.getAttribute('aria-checked')==='true','old bootstrap fixture missing field defaults on');
    bindV2AIComposer();ok(document.querySelectorAll('#v2ReplaceCleanToggle').length===1,'repeated composer binding does not duplicate the switch');
    ok(APP_GUIDE_ITEMS.some(item=>item.text.includes('四区')&&item.text.includes('重复点击不会叠写')&&item.text.includes('换模型不丢')),'guide explains default cleanup, lossless staging and retained references');
    ok(APP_GUIDE_ITEMS.some(item=>item.text.includes('换此画风')&&item.text.includes('权重按新画风调整')&&item.text.includes('不照抄参考人物')&&item.text.includes('五枚快捷按钮')),'guide explains style-only replacement and new-style weights');
    const quickLayoutBefore=clone(conciseWorkspaceLayout),quickInputBefore=$('chatInput').value;
    const hitVisible=(node,label)=>{
      within(node,label);const r=node.getBoundingClientRect();
      ok(shown(node)&&r.top>=0&&r.bottom<=innerHeight&&r.height>0,label+' fully inside viewport '+JSON.stringify({x:r.x,y:r.y,w:r.width,h:r.height}));
      for(const [x,y] of [[r.left+r.width*.25,r.top+r.height*.25],[r.right-r.width*.25,r.top+r.height*.25],[(r.left+r.right)/2,(r.top+r.bottom)/2],[r.left+r.width*.25,r.bottom-r.height*.25],[r.right-r.width*.25,r.bottom-r.height*.25]])
        ok(node.contains(document.elementFromPoint(x,y)),label+' unobstructed hit point '+x+','+y);
    };
    for(const mode of ['normal','concise','minimum']){
      conciseWorkspaceLayout=mode==='minimum'?{left:.10,right:.80}:{left:.19,right:.54};
      bindConciseMode(mode!=='normal');renderWorkspaceLayout();$('chatPanel').scrollTop=0;
      within($('chatPanel'),'chat panel '+mode);within(quickBar,'quick bar '+mode);
      const newControls=mode==='normal'?['chatNew','chatNewReplaceOldToggle']:['conciseChatPicker','conciseChatNew','conciseChatNewReplaceOldToggle','conciseChatDelete'];
      const controls=newControls.map($),boxes=controls.map(node=>node.getBoundingClientRect());
      for(const [i,node] of controls.entries()){
        hitVisible(node,'new window control '+mode+' '+node.id);
        if(node.tagName!=='SELECT')ok(node.scrollWidth<=node.clientWidth+1,'new window label unclipped '+node.id+' '+mode);
        if(i)ok(boxes[i].left>=boxes[i-1].right&&Math.abs(boxes[i].top-boxes[i-1].top)<1,'window controls on one non-overlapping line '+mode+' '+node.id);
      }
      const newToggle=controls.find(node=>node.classList.contains('chat-new-replace-toggle'));
      for(const state of [true,false]){
        bindChatNewReplaceOld(state);for(const animation of newToggle.getAnimations())animation.finish();
        const colors=getComputedStyle(newToggle),fg=luminance(colors.color),bg=luminance(colors.backgroundColor);
        ok((Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)>=4.5,'new replace contrast '+mode+' '+state);
      }
      ok(shown(quickBar)&&quickBar.closest('.v2-ai-composer'),'quick bar visible inside composer '+mode);
      if(mode!=='normal'){
        ok(!shown($('v2AITarget'))&&shown($('concisePromptContext')),'concise avoids duplicate target '+mode);
        const feed=$('concisePromptFeed').getBoundingClientRect();
        ok(feed.height>=160&&feed.bottom<=quickBar.getBoundingClientRect().top&&getComputedStyle($('concisePromptList')).overflowY==='auto','feed remains comfortable and independently scrollable '+mode+' height '+feed.height);
      }
      for(const button of quickButtons){
        hitVisible(button,'quick chip '+mode+' '+button.dataset.v2AiAction);
        ok(button.scrollWidth<=button.clientWidth+1&&getComputedStyle(button).whiteSpace==='nowrap','chip label fits without clipping '+mode+' '+button.dataset.v2AiAction);
        const style=getComputedStyle(button),fg=luminance(style.color),bg=luminance(style.backgroundColor),border=luminance(style.borderColor);
        ok((Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)>=4.5&&(Math.max(border,bg)+.05)/(Math.min(border,bg)+.05)>=3,'readable text and border '+mode+' '+button.dataset.v2AiAction);
        for(const reference of ['', '  参考「artist:test, 1.2::watercolor::」\n保留末尾空白  \n', '{"positive":"artist:test", "negative":"blurry", "characters":[]}']){
          const instruction=v2AIInstruction(button.dataset.v2AiAction);$('chatInput').value=reference;
          button.click();const staged=$('chatInput').value;button.click();
          ok(staged===(reference?reference+'\n\n':'')+instruction&&$('chatInput').value===staged,'preserve exact reference bytes and append once '+mode+' '+button.dataset.v2AiAction+' '+reference.length);
          ok(document.activeElement===$('chatInput')&&$('chatInput').selectionStart===staged.length&&!document.querySelector('dialog[open]'),'staging keeps focus without dialog '+mode);
          ok(chatInputDrafts.get(chatDraftKey(chatConversationWorkspace,chatConversationProvider,chatConversations.active))===staged,'staged input persists in conversation '+mode);
        }
        const present=v2AIInstruction(button.dataset.v2AiAction)+'\n已有参考';$('chatInput').value=present;button.click();
        ok($('chatInput').value===present,'existing instruction before reference is not repeated '+mode);
      }
      for(const enabled of [false,true]){
        const input='  已输入参考词\n保持尾部空格  ';$('chatInput').value=input;
        const savedDrafts=JSON.stringify([...chatInputDrafts]);
        replaceToggle.click();await settle();
        // Headless virtual time does not advance compositor transitions reliably.
        getComputedStyle(replaceToggle).backgroundColor;
        for(const animation of replaceToggle.getAnimations())animation.finish();
        ok(aiReplaceCleanEnabled===enabled&&replaceCleanSaved===enabled&&equal(calls.filter(c=>c[0]==='replace-clean').at(-1),['replace-clean',enabled]),'toggle saves exact bool '+mode+' '+enabled);
        ok(replaceToggle.getAttribute('aria-checked')===String(enabled)&&replaceToggle.classList.contains('is-on')===enabled&&replaceToggle.textContent==='换风清冲突 · '+(enabled?'开':'关'),'switch semantics and label '+mode+' '+enabled);
        ok($('chatInput').value===input&&JSON.stringify([...chatInputDrafts])===savedDrafts,'switch never writes or stashes input '+mode+' '+enabled);
        bindV2ReplaceClean(replaceCleanSaved);
        hitVisible(replaceToggle,'replace switch '+mode+' '+enabled);
        ok(replaceToggle.scrollWidth<=replaceToggle.clientWidth+1&&getComputedStyle(replaceToggle).whiteSpace==='nowrap','switch label fits without clipping '+mode+' '+enabled);
        const last=quickButtons[4].getBoundingClientRect(),r=replaceToggle.getBoundingClientRect();
        ok(r.left>=last.right&&Math.abs(r.top-last.top)<1,'switch visually to the right of viewpoint '+mode);
        const style=getComputedStyle(replaceToggle),fg=luminance(style.color),bg=luminance(style.backgroundColor),border=luminance(style.borderColor);
        ok((Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)>=4.5&&(Math.max(border,bg)+.05)/(Math.min(border,bg)+.05)>=3,'switch text and border contrast '+mode+' '+enabled);
        ok(document.documentElement.scrollWidth<=innerWidth,'quick controls zero page overflow '+mode+' '+enabled);
        if(!enabled)replaceToggle.dataset.offBackground=style.backgroundColor;
        else ok(style.backgroundColor!==replaceToggle.dataset.offBackground,'on and off have distinct visual states '+mode+' '+style.backgroundColor+'/'+replaceToggle.dataset.offBackground);
        bindConciseMode(mode==='normal');
        ok(replaceToggle.getAttribute('aria-checked')===String(enabled),'mode change preserves switch '+mode+' '+enabled);
        bindConciseMode(mode!=='normal');
      }
      hitVisible($('chatSend'),'send button '+mode);
      if(mode==='minimum')ok(Math.abs($('leftSidebar').getBoundingClientRect().width-200)<1,'quick commands tested at actual 200px sidebar');
    }
    conciseWorkspaceLayout=quickLayoutBefore;$('chatInput').value=quickInputBefore;stashChatConversationDraft();bindConciseMode(false);renderWorkspaceLayout();
    for(const concise of [false,true]){
      bindConciseMode(concise);closeArtistPanel();closeArtistPreview();
      ok(shown($('artistQuickBtn'))&&shown($('seamlessDirectDelete')),'artist and direct-delete controls visible mode '+concise);
      const heading=document.querySelector('.viewer-heading');within(heading,'viewer heading mode '+concise);
      const headingRects=[...heading.querySelectorAll('h2,button,label')].filter(shown).map(node=>node.getBoundingClientRect());
      ok(Math.max(...headingRects.map(r=>r.top))<Math.min(...headingRects.map(r=>r.bottom)),'viewer actions stay on a single line mode '+concise);
      if(concise)ok(['copyAll','coreExportBtn','aiPasteBtn','promptPasteBtn'].every(id=>!shown($(id))),'concise quickbar exposes artist button only');
      $('artistQuickBtn').click();ok(shown($('artistPanel'))&&!shown(document.querySelector('.editor-scroll')),'artist click opens usable panel mode '+concise);
      for(const id of ['artistPanel','artistSearch','artistSections','artistList'])within($(id),id+' mode '+concise);
      $('artistSearch').value='无例图';$('artistSearch').dispatchEvent(new Event('input',{bubbles:true}));
      ok($('artistList').querySelectorAll('.artist-card').length===1,'artist search works mode '+concise);
      $('artistSearch').value='';$('artistSearch').dispatchEvent(new Event('input',{bubbles:true}));
      $('artistSections').querySelector('[data-section="v5_artist"]').click();
      ok(artistSection==='v5_artist','artist category switches mode '+concise);
      draftImageId=null;chunkTarget=null;draft.positive='base prompt';renderDraft();
      $('artistList').querySelector('[data-id="'+'a2'.padEnd(24,'0')+'"] [data-artist-insert]').click();
      ok($('artistPanel').hidden&&$('positive').value.includes('artist:none'),'text-only artist fills positive and closes panel mode '+concise);
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'a',altKey:true,bubbles:true,cancelable:true}));
      ok(shown($('artistPanel')),'Alt+A opens panel mode '+concise);
      await previewArtistStyle('a1'.padEnd(24,'0'));
      $('artistPreviewText').closest('details').open=true;
      for(const id of ['artistPanel','artistPreviewPanel','artistPreviewText'])within($(id),id+' preview mode '+concise);
      $('artistPreviewInsert').click();await settle();
      ok($('artistPanel').hidden&&$('promptPasteDialog').open,'complete artist opens original paste dialog mode '+concise);
      within($('promptPasteDialog'),'artist paste dialog mode '+concise);$('promptPasteDialog').close();closeArtistPreview();
      const importsBefore=artistImports.length;showArtistPanel(false);
      const card=$('artistList').querySelector('.artist-card[draggable="true"]'),transfer=new DataTransfer();
      card.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:transfer}));
      await drop(document.querySelector('section.viewer'),transfer);
      ok(artistImports.length===importsBefore+1,'artist gallery drag import retained mode '+concise);closeArtistPanel();
      await seed();$('seamlessDirectDelete').checked=false;
      if($('galleryCollapseBtn').getAttribute('aria-pressed')!=='true')$('galleryCollapseBtn').click();
      deleteImage('a');
      ok(!shown($('gallerySection'))&&$('seamlessDeleteBar').hidden&&!$('deleteDialog').open&&$('deleteImageBtn').classList.contains('is-armed'),'collapsed gallery deletion arms visible toolbar without modal or bar mode '+concise);
      within($('deleteImageBtn'),'armed delete button mode '+concise);cancelSeamlessDelete();
      $('galleryCollapseBtn').click();
      within(document.querySelector('.editor'),'editor mode '+concise);
      ok(document.documentElement.scrollWidth<=innerWidth,'page has zero horizontal overflow mode '+concise);
    }
    bindConciseMode(true);
    const savedImagesAPI=api.images,savedFoldersAPI=api.folders,savedDeleteAPI=api.delete_images,savedDeleteOneAPI=api.delete_image;
    const savedRenderGallery=renderGallery,savedActivate=activateGalleryImage,savedClearImage=clearImage;
    let imagesReads=0,foldersReads=0,galleryRenders=0;
    api.images=async(...args)=>{imagesReads++;return savedImagesAPI(...args);};
    api.folders=async()=>{foldersReads++;return savedFoldersAPI();};
    renderGallery=(...args)=>{galleryRenders++;return savedRenderGallery(...args);};
    activateGalleryImage=async id=>{await selectImage(id);};
    clearImage=()=>{selected=null;};
    api.delete_images=async(ids,cleanup)=>{
      const sources=allImages.filter(im=>ids.includes(im.id)).map(im=>im.folder);
      allImages=allImages.filter(im=>!ids.includes(im.id));
      if(cleanup)folderNames=folderNames.filter(folder=>!sources.includes(folder)||allImages.some(im=>im.folder===folder));
      return ids.length;
    };
    api.delete_image=async(id,cleanup)=>api.delete_images([id],cleanup);
    for(const ids of [['a'],['a','b'],['a','b','c']]){
      await seed();draftImageId=null;aiWorkspaceReady=false;
      allImages.forEach(im=>{im.character_names=['角色甲'];im.snapshot=clone(draft);});
      images=visible(null);galleryCharacters=[{name:'角色甲',count:3}];
      $('autoCleanupEmptyFolders').checked=true;
      imagesReads=foldersReads=galleryRenders=0;
      pendingDelete={kind:ids.length===1?'image':'batch',id:ids.length===1?ids[0]:ids};
      await confirmPermanentDelete();
      ok(imagesReads===0&&galleryRenders===0,'delete '+ids.length+' images uses zero list RPC and zero gallery rebuilds');
      ok(foldersReads===(ids.length===1?0:1),'folder cleanup sync only for potentially empty subfolder '+ids.length);
      ok(images.length===3-ids.length&&$('imageCount').textContent===String(3-ids.length),'incremental image list and count '+ids.length);
      ok((galleryCharacters[0]?.count||0)===3-ids.length,'incremental character counts '+ids.length);
      ok(ids.length===3?selected===null:selected.id===(ids.length===1?'b':'c'),'neighbor navigation or empty selection '+ids.length);
    }
    await seed();draftImageId=null;imagesReads=foldersReads=galleryRenders=0;
    $('autoCleanupEmptyFolders').checked=false;pendingDelete={kind:'batch',id:['a','b']};await confirmPermanentDelete();
    ok(imagesReads===0&&foldersReads===0&&folders.find(f=>f.name==='甲').count===0,'cleanup off skips folder RPC and decrements cached count');
    await seed();draftImageId=null;imagesReads=foldersReads=galleryRenders=0;
    $('seamlessDirectDelete').checked=true;deleteImage('a');await settle();
    ok(imagesReads===0&&galleryRenders===0&&!$('deleteDialog').open&&$('seamlessDeleteBar').hidden&&!images.some(im=>im.id==='a'),'concise direct-delete works in one click without confirmation or list reload');
    $('seamlessDirectDelete').checked=false;
    await seed();draftImageId=null;imagesReads=0;
    const folderFailureAPI=api.folders;api.folders=async()=>{api.folders=folderFailureAPI;throw new Error('fixture cleanup sync denied');};
    pendingDelete={kind:'batch',id:['a','b']};$('autoCleanupEmptyFolders').checked=true;
    let cleanupFailure='';try{await confirmPermanentDelete();}catch(error){cleanupFailure=error.message;}
    ok(imagesReads===1&&cleanupFailure==='fixture cleanup sync denied'&&images.length===1,'cleanup synchronization failure falls back to one full reload');cancelSeamlessDelete();
    await seed();draftImageId=null;imagesReads=0;
    api.delete_image=async()=>{throw new Error('fixture delete denied');};pendingDelete={kind:'image',id:'a'};
    let deleteFailure='';try{await confirmPermanentDelete();}catch(error){deleteFailure=error.message;}
    ok(imagesReads===1&&deleteFailure==='fixture delete denied'&&images.length===3&&!deletingImage,'delete failure refreshes disk view once and releases busy state');cancelSeamlessDelete();
    api.images=savedImagesAPI;api.folders=savedFoldersAPI;api.delete_images=savedDeleteAPI;api.delete_image=savedDeleteOneAPI;
    renderGallery=savedRenderGallery;activateGalleryImage=savedActivate;clearImage=savedClearImage;
    bindConciseMode(false);


    const viewBefore=clone(draft),viewSnapshot={positive:'from behind',negative:'full back view, facing the camera, distant tiny character',characters:[{name:'Opponent',positive:'facing the camera, in the distance',negative:''}]};
    Object.assign(draft,viewSnapshot);ensurePromptCores(draft);
    const viewBytes=JSON.stringify(draft),conflicts=detectPromptViewConflicts(draft);
    ok(conflicts.length===3&&conflicts.some(item=>item.positive_path==='characters[0].positive'&&item.negative_path==='negative'),'view conflicts detect global negative killing other front-facing subject');
    for(const mode of ['duplicates','age']){
      promptInspectorMode=mode;renderPromptInspector();
      ok(!$('promptInspectorViewConflicts').hidden&&$('promptInspectorViewConflicts').textContent.includes('full back view')&&$('promptInspectorViewConflicts').textContent.includes('characters[0].positive'),'local inspector reports exact conflict positions '+mode);
    }
    chatStatus('已填入对应任务');ok($('chatStatus').textContent.includes('机位冲突 3 处')&&!$('chatStatus').classList.contains('error'),'AI fill success appends nonblocking local warning');
    chatStatus('fixture original failure',true);appendChatViewWarning(draft);
    ok($('chatStatus').textContent.startsWith('fixture original failure')&&$('chatStatus').classList.contains('error'),'warning preserves original error and error styling');
    ok(JSON.stringify(draft)===viewBytes,'inspector and status leave prompt bytes unchanged');
    draft.negative='blurry';renderPromptInspector();ok($('promptInspectorViewConflicts').hidden&&detectPromptViewConflicts(draft).length===0,'clean draft does not show conflict warning');
    draft=viewBefore;renderDraft();promptInspectorMode='duplicates';

    // Follow-up: real latest-wins navigation and bounded, mutation-aware image cache.
    await seed();await saveChain.catch(()=>{});clearTimeout(saveTimer);draftDirty=false;draftSavePending=null;saveChain=Promise.resolve();
    activateGalleryImage=originalActivateGalleryImage;clearImage=originalClearImage;flush=originalFlush;
    draftImageId=null;workflowActive=false;aiWorkspaceReady=false;
    const navigationDraft=clone(draft),imageRPCs=[],loadRPCs=[],saveRPCs=[],versionSwitches=[];
    let holdImage=null,holdLoad=null,holdSave=null;
    allImages=Array.from({length:150},(_,index)=>({id:'nav-'+index,title:'Nav '+index,folder:'甲',path:'fixture/nav-'+index+'.png',thumb,image:thumb,missing:false,favorite:false,character_names:[],snapshot:{...clone(navigationDraft),title:'Nav '+index,positive:'prompt '+index}}));
    api.image=async id=>{imageRPCs.push(id);const image=clone(allImages.find(im=>im.id===id));if(holdImage)await holdImage(id);return image;};
    api.switch_image_prompt_version=async id=>{versionSwitches.push(id);return clone(allImages.find(im=>im.id===id).snapshot);};
    api.load_image_draft=async id=>{loadRPCs.push(id);if(holdLoad)await holdLoad(id);return clone(allImages.find(im=>im.id===id).snapshot);};
    api.save_draft=async(value,id)=>{saveRPCs.push({id,value:clone(value)});if(holdSave)await holdSave();return {saved:true,image_id:id,prompt_changed:false,prompt_version:'original',prompt_revision:0,prompt_digest:'fixture'};};
    api.image_reverse_state=async()=>null;
    await refreshImages();
    const originalThumbs=new Map([...$('gallery').querySelectorAll('.thumbnail')].map(node=>[node.dataset.image,node]));
    const originalThumbImages=new Map([...originalThumbs].map(([id,node])=>[id,node.querySelector('img')]));
    for(const id of ['nav-0','nav-1','nav-0'])await activateGalleryImage(id);
    ok(equal(imageRPCs,['nav-0','nav-1','nav-2']),'adjacent image preheat shares LRU RPCs without duplicate reads');
    ok(galleryImageCache.has('nav-2')&&selected.id==='nav-0','prefetch warms adjacent only without changing active image');
    ok(saveRPCs.length===0&&!switchingImage,'clean navigation performs no redundant draft save and releases switching immediately');
    const versionCount=versionSwitches.length;await $('reuseBtn').onclick();
    ok(versionSwitches.length===versionCount&&selected.id==='nav-0'&&!switchingImage,'explicit reuse preserves the current prompt branch while using fast navigation');
    ok([...originalThumbs].every(([id,node])=>imageButton(id)===node&&node.querySelector('img')===originalThumbImages.get(id)),'all 150 thumbnail and img DOM references survive navigation');
    ok($('gallery').querySelectorAll('.thumbnail.active').length===1&&imageButton('nav-0').getAttribute('aria-current')==='true'&&!imageButton('nav-1').hasAttribute('aria-current'),'only active class and aria-current migrate');
    selected.snapshot.positive='local-only';await selectImage('nav-0');
    ok(selected.snapshot.positive==='prompt 0','cached snapshot isolated from local selected object edits');
    for(let index=2;index<15;index++)await selectImage('nav-'+index);
    ok(galleryImageCache.size===12&&!galleryImageCache.has('nav-0'),'LRU bounded to 12 images and evicts oldest');
    const missesBefore=imageRPCs.length;await selectImage('nav-0');
    ok(imageRPCs.length===missesBefore+1,'evicted image is fetched again');

    invalidateGalleryImages();let releaseSlowImage;
    holdImage=id=>id==='nav-0'?new Promise(resolve=>{releaseSlowImage=resolve;}):Promise.resolve();
    const slowA=activateGalleryImage('nav-0');await settle();const fastB=activateGalleryImage('nav-1');await fastB;
    ok(selected.id==='nav-1'&&draftImageId==='nav-1'&&!switchingImage,'B becomes active before slow A image RPC resolves');
    ok(!document.querySelector('.editor').inert,'latest completed local switch unlocks editor even while old request is pending');
    releaseSlowImage();await slowA;holdImage=null;
    ok(selected.id==='nav-1'&&draftImageId==='nav-1'&&draft.positive==='prompt 1','late A response cannot flash back or replace B draft');
    invalidateGalleryImages();let releaseSlowDraft;
    holdLoad=id=>id==='nav-2'?new Promise(resolve=>{releaseSlowDraft=resolve;}):Promise.resolve();
    const slowDraftA=activateGalleryImage('nav-2');await settle();
    const newerB=activateGalleryImage('nav-3'),latestC=activateGalleryImage('nav-4');await settle();
    ok(selected.id==='nav-4','latest preview is not held behind slow earlier local draft commit');
    ok(document.querySelector('.editor').inert,'unsettled target temporarily protects old draft from accidental edits');
    releaseSlowDraft();await Promise.all([slowDraftA,newerB,latestC]);holdLoad=null;
    ok(draftImageId==='nav-4'&&draft.positive==='prompt 4'&&loadRPCs.at(-1)==='nav-4','latest local commit wins after older draft response');
    invalidateGalleryImages();let rejectStaleImage;
    holdImage=id=>id==='nav-5'?new Promise((_,reject)=>{rejectStaleImage=reject;}):Promise.resolve();
    const staleFailure=activateGalleryImage('nav-5');await settle();await activateGalleryImage('nav-6');
    rejectStaleImage(new Error('expired image failure'));await staleFailure;holdImage=null;
    ok(selected.id==='nav-6'&&!switchingImage,'obsolete image failure is discarded without reverting the current image');

    let releaseReverse;
    api.image_reverse_state=async id=>{if(id==='nav-7')await new Promise(resolve=>{releaseReverse=resolve;});return null;};
    await activateGalleryImage('nav-7');const reverseRevisionBefore=reversePromptEpoch;
    await activateGalleryImage('nav-8');releaseReverse();await settle();
    ok(selected.id==='nav-8'&&reversePromptEpoch>reverseRevisionBefore&&reversePromptState===null,'reverse state response is guarded by target and revision');
    api.image_reverse_state=async()=>null;
    draft.positive='unsaved edit';persist();clearTimeout(saveTimer);
    let releaseDirtySave;holdSave=()=>new Promise(resolve=>{releaseDirtySave=resolve;});
    const dirtyNavigation=activateGalleryImage('nav-9');await settle();
    ok(selected.id==='nav-9'&&draftImageId==='nav-8'&&saveRPCs.at(-1).id==='nav-8'&&saveRPCs.at(-1).value.positive==='unsaved edit','dirty old draft saved to its captured image while new preview is immediate');
    releaseDirtySave();await dirtyNavigation;holdSave=null;
    const savedCount=saveRPCs.length;await activateGalleryImage('nav-10');
    ok(saveRPCs.length===savedCount&&draftImageId==='nav-10'&&!draftDirty,'next clean navigation does not resave the loaded draft');

    $('seamlessDirectDelete').checked=false;deleteImage(selected.id);const beforeNavigationButton=$('deleteImageBtn');
    ok(beforeNavigationButton.classList.contains('is-armed'),'real navigation starts with an armed delete');
    await activateGalleryImage('nav-11');ok(!armedDelete&&!beforeNavigationButton.classList.contains('is-armed'),'real image activation cancels toolbar arm');
    deleteImage(selected.id);await selectImage('nav-10');ok(!armedDelete,'direct selectImage also cancels arm');
    await selectImage('nav-11');
    const untouchedEntry=galleryImageCache.get('nav-11');
    api.favorite=async(id,value)=>{allImages.find(im=>im.id===id).favorite=value;return true;};
    await api.favorite('nav-10',true);
    ok(!galleryImageCache.has('nav-10')&&galleryImageCache.get('nav-11')===untouchedEntry,'favorite invalidates only changed image cache');
    await selectImage('nav-10');ok(selected.favorite===true,'favorite cache miss displays fresh state');
    api.rename_image=async(id,title)=>{const im=allImages.find(im=>im.id===id);im.title=title;return clone(im);};
    await api.rename_image('nav-10','renamed');await selectImage('nav-10');
    ok(selected.title==='renamed'&&galleryImageCache.get('nav-11')===untouchedEntry,'rename invalidation displays fresh title and retains other cache');
    api.move_images=async(ids,folder)=>ids.map(id=>{const im=allImages.find(im=>im.id===id);im.folder=folder;im.path='fixture/'+folder+'/'+id+'.png';return {id,folder,path:im.path};});
    await api.move_images(['nav-10'],'乙');await selectImage('nav-10');
    ok(selected.folder==='乙'&&selected.path.includes('/乙/')&&galleryImageCache.get('nav-11')===untouchedEntry,'move invalidation displays fresh path without discarding siblings');
    await api.save_draft(clone(draft),'nav-10');ok(!galleryImageCache.has('nav-10'),'draft write invalidates matching image snapshot');
    await selectImage('nav-10');api.ai_apply_target=async(target)=>{allImages.find(im=>im.id===target.image_id).snapshot.positive='updated snapshot';return true;};
    await api.ai_apply_target({kind:'image',image_id:'nav-10'},{});await selectImage('nav-10');
    ok(selected.snapshot.positive==='updated snapshot'&&galleryImageCache.get('nav-11')===untouchedEntry,'AI image write invalidates matching snapshot only');
    api.generate=async()=>({status:'generated',ids:['nav-10']});await api.generate();
    ok(!galleryImageCache.has('nav-10')&&galleryImageCache.has('nav-11'),'normal generated IDs invalidate exact cached images');
    await selectImage('nav-10');api.continuous_generate=async()=>({status:'generated',ids:['nav-10']});await api.continuous_generate();
    ok(!galleryImageCache.has('nav-10')&&galleryImageCache.has('nav-11'),'continuous generated IDs invalidate exact cached images');
    await refreshImages();ok(galleryImageCache.size===0,'full refresh explicitly clears image cache');
    let finishOldRead;holdImage=id=>id==='nav-12'?new Promise(resolve=>{finishOldRead=resolve;holdImage=null;}):Promise.resolve();
    const staleRead=selectImage('nav-12');await settle();await api.rename_image('nav-12','new during read');finishOldRead();await staleRead;
    ok(selected.title==='new during read','in-flight pre-mutation read cannot repopulate cache with stale metadata');

    const legacyBridge=api,mergedCalls=[];
    const mergedBridge={image:legacyBridge.image,activate_image_draft:async(id,version)=>{mergedCalls.push([id,version]);return clone(allImages.find(im=>im.id===id).snapshot);},
      load_image_draft:legacyBridge.load_image_draft,switch_image_prompt_version:legacyBridge.switch_image_prompt_version};
    // Forward the remaining fixture APIs, keeping the legacy method identities stable.
    api=galleryCacheAPI(new Proxy(mergedBridge,{get:(target,key)=>key in target?target[key]:legacyBridge[key]}));
    await activateGalleryImage('nav-30');await settle();
    ok(equal(mergedCalls,[['nav-30','original']])&&draftImageId==='nav-30','single merged activation RPC used on unmodified bridge');
    ok(galleryImageCache.has('nav-29')&&galleryImageCache.has('nav-31')&&galleryImageCache.size<=12,'both adjacent images preheated with bounded LRU');
    const reads=imageRPCs.length;await activateGalleryImage('nav-31');
    ok(imageRPCs.filter(id=>id==='nav-31').length===1&&imageRPCs.length<=reads+1,'next cached neighbor needs zero additional image RPC');
    const baseMergedLoad=mergedBridge.load_image_draft;
    mergedBridge.load_image_draft=async id=>clone(allImages.find(im=>im.id===id).snapshot);
    const mergedCount=mergedCalls.length;await activateGalleryImage('nav-32');
    ok(mergedCalls.length===mergedCount,'independently overridden legacy load forces compatible fallback');
    mergedBridge.load_image_draft=baseMergedLoad;mergedBridge.switch_image_prompt_version=async()=>true;
    await activateGalleryImage('nav-33');
    ok(mergedCalls.length===mergedCount,'independently overridden legacy switch forces compatible fallback');
    api=legacyBridge;
    const prefetchImage=api.image;
    api.image=async id=>{if(id==='nav-41')throw new Error('prefetch fixture failed');return prefetchImage(id);};
    await activateGalleryImage('nav-40');await settle();
    ok(draftImageId==='nav-40'&&!switchingImage&&!galleryImageCache.has('nav-41'),'prefetch failure evicts failed entry and never blocks active image');
    api.image=prefetchImage;

    // Real AI restore: slow status, conversation and selection persistence are background-only.
    const realStatus=api.chatgpt_status,realConversations=api.ai_conversations,realSaveWorkspace=api.save_ai_workspace;
    const realWorkspaceState=api.ai_workspace_state,realModels=api.ai_models;
    const currentChat=clone(chatState),workspaceTemplate={active:'fixture-api',profiles:{'fixture-api':{model:'fixture-model',options:{},profile_id:null},chatgpt:{model:currentChat.model,options:{},profile_id:currentChat.active}}};
    api.ai_workspace_state=async()=>clone(workspaceTemplate);
    let releaseStatus,releaseConversations,releaseSelection,modelFetches=0;
    api.chatgpt_status=async()=>{await new Promise(resolve=>{releaseStatus=resolve;});return clone(currentChat);};
    api.ai_conversations=async()=>{await new Promise(resolve=>{releaseConversations=resolve;});return {active:'nav-chat',items:[{id:'nav-chat',title:'Nav chat',turns:0}],history:[]};};
    api.save_ai_workspace=async()=>new Promise(resolve=>{releaseSelection=resolve;});
    api.ai_models=async()=>{modelFetches++;return [{id:'fixture-model',name:'Fixture model'}];};
    aiModelCatalogs.set('fixture-api',[{id:'fixture-model',name:'Fixture model'}]);
    aiWorkspaceReady=true;
    setChatConversationListOpen(true);const beforeWorkspaceDelete=$('chatConversationList').querySelector('.chat-conversation-remove');
    beforeWorkspaceDelete.click();ok(armedDelete?.scope==='chat','real workspace transition starts with armed chat X');
    await activateGalleryImage('nav-13');await settle();
    ok(!armedDelete&&!beforeWorkspaceDelete.classList.contains('is-armed'),'real workspace switch cancels chat delete before status RPC completes');
    ok(selected.id==='nav-13'&&draftImageId==='nav-13'&&!switchingImage&&typeof releaseStatus==='function','real slow chatgpt_status does not block local navigation');
    releaseStatus();await settle();
    ok(!switchingImage&&typeof releaseConversations==='function','slow conversation restoration does not keep image controls locked');
    releaseConversations();await settle();
    ok(!switchingImage&&modelFetches===0&&typeof releaseSelection==='function','cached API model catalog skips model fetch and selection persistence stays background');
    releaseSelection();await settle();
    api.chatgpt_status=realStatus;api.ai_conversations=realConversations;api.save_ai_workspace=realSaveWorkspace;api.ai_workspace_state=realWorkspaceState;api.ai_models=realModels;
    aiWorkspaceReady=false;await saveChain;clearTimeout(saveTimer);draftDirty=false;

    // Repeated delete + select keeps surviving nodes and never calls api.images.
    const lastImagesAPI=api.images;let deletionImageLists=0;
    api.images=async(...args)=>{deletionImageLists++;return lastImagesAPI(...args);};
    api.delete_images=async ids=>{
      for(const id of ids){ok(localFilterDB.has('image:'+id),'delete waits for pending local-filter save');localFilterDB.delete('image:'+id);}
      allImages=allImages.filter(im=>!ids.includes(im.id));return ids.length;
    };
    api.delete_image=async id=>api.delete_images([id]);
    await refreshImages();deletionImageLists=0;$('autoCleanupEmptyFolders').checked=false;
    const survivor=imageButton('nav-149'),survivorImage=survivor.querySelector('img');
    const deletionLineages=api.image_lineages;let releaseLineages;
    api.image_lineages=async()=>{await new Promise(resolve=>{releaseLineages=resolve;});return deletionLineages();};

    for(const concise of [false,true]){
      bindConciseMode(concise);
      for(let count=0;count<8;count++){
        await activateGalleryImage(images[0].id);const removedID=selected.id;
        workspaceSendFilter('image:'+removedID).scene_positive='delete pending save';
        persistWorkspaceSendFilter('image:'+removedID);
        draft.positive='discard deleted draft';draftDirty=true;const writesBefore=saveRPCs.length;
        pendingDelete={kind:'image',id:removedID};await confirmPermanentDelete();await settle();
        ok(saveRPCs.length===writesBefore,'deleting active dirty image skips redundant disk save');
        ok(!deletingImage&&!switchingImage&&typeof releaseLineages==='function','slow background lineage scan cannot hold deletion controls');
        releaseLineages();await settle();
        ok(!workspaceSendFilters.has('image:'+removedID),'successful deletion clears local filter Map after pending save');
        ok(!galleryImageCache.has(removedID)&&!imageButton(removedID)&&!deletingImage&&!switchingImage,'continuous delete releases gates and invalidates removed image mode '+concise+' step '+count);
      }
    }
    api.image_lineages=deletionLineages;
    ok(deletionImageLists===0&&imageButton('nav-149')===survivor&&survivor.querySelector('img')===survivorImage,'16 delete/select cycles keep unrelated DOM nodes and perform zero full-library RPC');
    ok($('gallery').querySelectorAll('.thumbnail').length===134&&$('imageCount').textContent==='134','incremental DOM and count agree after 16 deletions from 150');
    await activateGalleryImage(images[0].id);const keepEdited=draftImageId,deleteOther=images[2].id;
    draft.positive='keep surviving edit';draftDirty=true;const otherWrites=saveRPCs.length;
    workspaceSendFilter('image:'+deleteOther).scene_positive='delete other';persistWorkspaceSendFilter('image:'+deleteOther);
    pendingDelete={kind:'image',id:deleteOther};await confirmPermanentDelete();
    ok(saveRPCs.length===otherWrites+1&&saveRPCs.at(-1).id===keepEdited&&saveRPCs.at(-1).value.positive==='keep surviving edit','deleting other image flushes surviving dirty draft');
    const batchRemoved=[keepEdited,images[1].id];
    for(const id of batchRemoved){workspaceSendFilter('image:'+id).scene_positive='batch delete';persistWorkspaceSendFilter('image:'+id);}
    draft.positive='discard batch active';draftDirty=true;const batchWrites=saveRPCs.length;
    pendingDelete={kind:'batch',id:batchRemoved};await confirmPermanentDelete();
    ok(saveRPCs.length===batchWrites&&!batchRemoved.includes(draftImageId)&&batchRemoved.every(id=>!imageButton(id)),'batch deleting active skips disk write and activates surviving neighbor');
    bindConciseMode(false);

    // Generation lineage: real DOM handlers/navigation, only backend I/O is a fixture.
    const lineageSource='nav-100',lineageOther='nav-101';
    const sourceRules={enabled:true,scene_positive:'termA',scene_negative:'sceneNegA',character_positive:'charA',character_negative:'negA'};
    const lineageGlobal=clone(sendFilter);sendFilter={...sendFilter,enabled:true,scene_positive:'',scene_negative:'',character_positive:'',character_negative:''};
    const lineageAccount={tier:3,anlas:1000,active:true,usage:null};setAccount(lineageAccount);
    api.account=async()=>clone(lineageAccount);
    api.quote_cost=async job=>({known:false,affordable:true,per_image:0,total:0,balance:1000,account:clone(lineageAccount)});
    const addGenerated=(id,frame)=>{allImages.push({id,title:id,folder:'甲',path:'fixture/'+id+'.png',thumb,image:thumb,missing:false,favorite:false,character_names:[],snapshot:clone(frame)});return {status:'generated',ids:[id],character_sorts:[]};};
    const physicalClick=button=>{button.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));button.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));button.click();};
    for(const mode of [false,true])for(const trigger of ['generateBtn','quickRegenBtn']){
      bindConciseMode(mode);bindConciseAutoAudit(true);await activateGalleryImage(lineageSource);
      workspaceSendFilters.set('image:'+lineageSource,clone(sourceRules));workspaceSendFilters.delete('image:'+lineageOther);
      draft.count=trigger==='generateBtn'?2:3;
      const sourceBefore=clone(workspaceSendFilter()),produced=[],releases=[];
      api.generate=async(frame,approved,filter,folder,rid,parent)=>{
        const id='inherit-'+mode+'-'+trigger+'-'+produced.length;produced.push(id);
        ok(parent===lineageSource&&filter.scene_positive==='termA'&&filter.character_negative==='negA','submission uses original source and filter '+id);
        await new Promise(resolve=>releases.push(resolve));return addGenerated(id,frame);
      };
      const completion=$(trigger).onclick();await settle();
      ok(produced.length===(trigger==='generateBtn'?2:1),'real generation handler submits requested frames '+trigger+' '+mode);
      await activateGalleryImage(lineageOther);workspaceSendFilter().scene_positive='onlyC';
      workspaceSendFilter('image:'+lineageSource).scene_positive='edited during generation';
      releases.forEach(release=>release());await completion;await settle();
      await workspaceSendFilterSave;
      for(const id of produced)ok(equal(savedLocal('image:'+id),sourceBefore),'generation persists independent submitted rule snapshot '+id);
      const B=produced[0],bRules=workspaceSendFilter('image:'+B);
      ok(equal(bRules,sourceBefore)&&bRules!==workspaceSendFilter('image:'+lineageSource),'result inherits submission snapshot, not later A or visible C '+trigger+' '+mode);
      if(produced.length>1)ok(equal(bRules,workspaceSendFilter('image:'+produced[1]))&&bRules!==workspaceSendFilter('image:'+produced[1]),'batch siblings receive separate rule objects');
      ok(draftImageId===lineageOther&&workspaceSendFilter().scene_positive==='onlyC','completion never contaminates or selects C');
      await activateGalleryImage(B);
      ok($('conciseAuditToggle').textContent.includes('已滤 4 词')&&$('sendFilterBadges').textContent.includes('当前图4'),'real navigation refreshes both audit count and ordinary badges');
      draft.positive='termA, keep';draft.characters=[{...newPromptCharacter('角色'),negative:'negA, keepNeg'}];
      const outgoing=filterOutboundContext(chatContext(false),effectiveSendFilter());
      ok(!JSON.stringify(outgoing).includes('termA')&&!JSON.stringify(outgoing).includes('negA'),'inherited rules actually filter outgoing context');
      $('sendFilterPreview').open=true;$('sendFilterPreviewTarget').value='context';await showSendFilterPreview();
      ok(!$('sendFilterPreviewContent').textContent.includes('termA')&&calls.filter(c=>c[0]==='filter-preview').at(-1)[1].character_negative==='negA','send preview uses inherited image rules');$('sendFilterPreview').open=false;
      const aUnchanged=clone(workspaceSendFilter('image:'+lineageSource));
      bRules.scene_positive+='\nonlyB';refreshConciseAuditTerms();
      $('conciseAuditPeekBtn').click();$('conciseAuditTerms').querySelector('[data-audit-field="character_negative"]').click();
      ok(!bRules.character_negative&&equal(workspaceSendFilter('image:'+lineageSource),aUnchanged),'release on B leaves all A fields unchanged');
      $('conciseAuditClear').click();closeConciseAuditPopover();
      ok(Object.keys(conciseAuditFields).every(field=>bRules[field]==='')&&equal(workspaceSendFilter('image:'+lineageSource),aUnchanged),'clear on B leaves A intact');
      const bUnchanged=clone(bRules);await activateGalleryImage(lineageSource);workspaceSendFilter().character_negative='changed only on A';refreshConciseAuditTerms();
      ok(equal(bRules,bUnchanged),'editing A does not change B');
      await activateGalleryImage(lineageOther);ok(workspaceSendFilter().scene_positive==='onlyC'&&!workspaceSendFilter().character_negative,'C retains only its own rules');
    }
    inheritWorkspaceSendFilter(null,['clean-child']);
    inheritWorkspaceSendFilter({...sourceRules,scene_positive:'  ',scene_negative:'',character_positive:'',character_negative:''},['clean-child']);
    ok(!workspaceSendFilters.has('image:clean-child'),'absent and whitespace default source does not pollute new image cache');
    inheritWorkspaceSendFilter({...sourceRules,enabled:false},['disabled-child','disabled-sibling']);
    ok(!workspaceSendFilter('image:disabled-child').enabled&&workspaceSendFilter('image:disabled-child')!==workspaceSendFilter('image:disabled-sibling'),'disabled local state is preserved independently');
    const existing=workspaceSendFilter('image:disabled-child');inheritWorkspaceSendFilter(sourceRules,['disabled-child']);
    ok(existing===workspaceSendFilter('image:disabled-child')&&!existing.enabled,'explicit target entry is never overwritten');
    const emptyDisabled={enabled:false,scene_positive:'',scene_negative:'',character_positive:'',character_negative:''};
    inheritWorkspaceSendFilter(emptyDisabled,['empty-disabled']);ok(equal(workspaceSendFilter('image:empty-disabled'),emptyDisabled),'empty custom disabled state is retained');

    // Retrying a failed task retains the original local snapshot, even while C is active.
    await activateGalleryImage(lineageSource);workspaceSendFilters.set('image:'+lineageSource,clone(sourceRules));
    api.generate=async()=>{throw new Error('fixture generation failure');};
    let rejected=false;try{await generate(1);}catch(error){rejected=error.message.includes('fixture generation failure');}
    const failedTask=[...failedGenerationJobs.values()].at(-1);
    ok(rejected&&equal(failedTask.sourceLocalFilter,sourceRules),'failure retains immutable source snapshot');
    await activateGalleryImage(lineageOther);workspaceSendFilter('image:'+lineageSource).scene_positive='later A';
    api.generate=async frame=>addGenerated('retry-child',frame);
    await openGenerationRetry(failedTask.id);await $('generationRetryConfirm').onclick();
    ok(equal(workspaceSendFilter('image:retry-child'),sourceRules)&&!failedGenerationJobs.has(failedTask.id),'retry inherits failed submission snapshot rather than active C');

    // AI receipt is captured before its asynchronous snapshot RPC resolves.
    bindConciseMode(true);aiAutoGenerateEnabled=true;
    workspaceSendFilters.set('image:'+lineageSource,clone(sourceRules));await activateGalleryImage(lineageSource);
    const autoTarget=captureChatTarget(),autoDraft={...clone(draft),count:1},autoRequest={id:'lineage-auto',pid:'fixture-api',workspaceId:'image:'+lineageSource,target:autoTarget,applied:true,owned:true,dispatched:true,operation:'prompt'};
    let releaseSnapshot,releaseAutomatic;
    api.ai_auto_generation_snapshot=async()=>{await new Promise(resolve=>releaseSnapshot=resolve);return {draft:autoDraft,filter:clone(sendFilter),folder:null,advanced_prompts_enabled:false};};
    api.ai_generation_status=async(...args)=>{calls.push(['lineage-auto-status',...args]);return {};};
    const receiptPending=rememberAIAppliedTarget(autoTarget,{},true,autoRequest);await settle();
    await activateGalleryImage(lineageOther);workspaceSendFilter('image:'+lineageSource).scene_positive='changed while snapshot pending';releaseSnapshot();await receiptPending;
    api.generate=async(frame,cost,filter)=>{ok(filter.scene_positive==='termA'&&!filter.scene_positive.includes('onlyC'),'AI submission merges captured A filter, not visible C');await new Promise(resolve=>releaseAutomatic=resolve);return addGenerated('auto-child',frame);};
    await maybeAutoGenerateAI(autoRequest);await settle();releaseAutomatic();await settle();await autoRequest.autoGenerationStatusSave;
    ok(equal(workspaceSendFilter('image:auto-child'),sourceRules)&&!autoRequest.autoGenerationError,'AI auto-generated image inherits original A snapshot');
    await maybeAutoGenerateAI(autoRequest);ok(calls.filter(c=>c[0]==='lineage-auto-status'&&c[3]==='completed').length===1,'automatic request deduplicates generation');

    // Draft temporary rules also propagate through the ordinary submission path.
    await clearImage();draftImageId=null;workflowActive=false;draft={...clone(autoDraft),count:1};renderDraft();
    workspaceSendFilters.set('draft',clone(sourceRules));api.generate=async frame=>addGenerated('draft-child',frame);
    await $('quickRegenBtn').onclick();ok(equal(workspaceSendFilter('image:draft-child'),sourceRules),'temporary draft filter independently inherited by generated image');

    // Exercise the actual continuous/novel start loop, including A -> B -> next.
    const savedSequenceConfirm=window.confirm;window.confirm=()=>true;
    for(const mode of ['continuous','novel']){
      await activateGalleryImage(lineageSource);workspaceSendFilters.set('image:'+lineageSource,clone(sourceRules));
      const config=mode==='novel'?{mode,novel_text:'fixture story',guidance:'',count:2,use_image:false,use_prompt:true}:{opening:'start',ending:'end',nodes:'',count:2,use_image:false,use_prompt:true};
      const run={id:'lineage-'+mode,config,configStamp:JSON.stringify(config),status:'planned',completed:[],model:'fixture'};
      const view={mode,workspace:'image:'+lineageSource,pid:'fixture-api',run,config,steps:['first','second'],results:{completed:[]},follow:false,open:true,loading:false,busy:false,message:'',error:false};
      setSequenceActiveView(mode,view);renderSequenceView(view);
      api.continuous_quote=async()=>({affordable:true,per_image:0,total:0,account:clone(lineageAccount)});
      api.continuous_start=async()=>({status:'ready'});api.continuous_state=async()=>({status:run.completed.length===2?'completed':'ready',completed:clone(run.completed)});
      let releasePrompt;
      api.continuous_prompt=async()=>{const index=run.completed.length;if(index===0)await new Promise(resolve=>releasePrompt=resolve);return {status:'ready',index,source_id:index?run.completed[index-1].ids[0]:lineageSource,draft:clone(autoDraft),prompts:{positive:'next scene',negative:'',characters:[]},filter:clone(sendFilter),max_cost:0};};
      api.continuous_generate=async(id,frame)=>{const child='sequence-'+mode+'-'+run.completed.length;const result=addGenerated(child,frame);run.completed.push({frame:run.completed.length+1,instruction:'step',ids:[child]});return result;};
      const sequenceDone=startSequenceGeneration(mode);await settle();await activateGalleryImage(lineageOther);
      workspaceSendFilter('image:'+lineageSource).scene_positive='changed after sequence submitted';releasePrompt();await sequenceDone;
      const first=workspaceSendFilter('image:sequence-'+mode+'-0'),second=workspaceSendFilter('image:sequence-'+mode+'-1');
      ok(run.completed.length===2&&equal(first,sourceRules)&&equal(second,sourceRules)&&first!==second,'real '+mode+' loop inherits independently across two generations despite switching to C');
      first.character_negative='first only';ok(second.character_negative==='negA'&&workspaceSendFilter('image:'+lineageOther).scene_positive==='onlyC','sequence siblings and unrelated C stay isolated '+mode);
    }
    window.confirm=savedSequenceConfirm;sendFilter=lineageGlobal;

    // Restore persisted local rules and exercise all inspector mutation controls.
    await workspaceSendFilterSave;
    const restoredWorkspace=editorAIWorkspace(),savedWorkspaceMap=Object.fromEntries(workspaceSendFilters),persistedGlobal=clone(sendFilter);
    const restoreRule={enabled:true,scene_positive:'persisted scene',scene_negative:'',character_positive:'',character_negative:'persisted negative'};
    const initial={workspace_send_filters:{[restoredWorkspace]:clone(restoreRule),'image:other-restored':{...restoreRule,scene_positive:'other only'}}};
    bindWorkspaceSendFilters(initial.workspace_send_filters);bindConciseMode(true);bindConciseAutoAudit(true);
    sendFilter={enabled:true,minor_protection:false,scene_positive:'',scene_negative:'',character_positive:'',character_negative:''};
    renderDraft();renderSendFilter();
    ok($('conciseAuditToggle').textContent.includes('已滤 2 词'),'bootstrap saved rules restore visible term count');
    ok(filterOutboundText('persisted scene, keep','scene_positive',effectiveSendFilter()).text==='keep','bootstrap restored local rule actually filters outbound text');
    workspaceSendFilter().scene_positive='edited';
    ok(initial.workspace_send_filters[restoredWorkspace].scene_positive==='persisted scene'&&workspaceSendFilter('image:other-restored').scene_positive==='other only','bootstrap binding deep copies every workspace');
    bindWorkspaceSendFilters();ok(workspaceSendFilter().scene_positive==='edited','old bootstrap fixture without field is safely ignored');
    bindConciseMode(false);
    const ageBefore=clone(draft),beforeInspectorMode=promptInspectorMode;
    draft.positive='14 years old, walking';workspaceSendFilters.delete(restoredWorkspace);
    promptInspectorMode='age';renderPromptInspector();$('promptInspectorDialog').showModal();
    const ageButton=$('promptInspectorList').querySelector('[data-age-filter]');
    ok(!!ageButton,'local age finding exposes production add-filter button');ageButton.click();await workspaceSendFilterSave;
    ok(savedLocal(restoredWorkspace).scene_positive==='14 years old','age-rule DOM button persists complete tag');
    const localToggle=()=>$('promptInspectorList').querySelector('[aria-label="启用当前图过滤"]');
    localToggle().click();await workspaceSendFilterSave;
    ok(savedLocal(restoredWorkspace).enabled===false,'local enable switch persists disabled state');
    localToggle().click();await workspaceSendFilterSave;
    ok(savedLocal(restoredWorkspace).enabled===true,'local enable switch persists enabled state');
    const inspectorButton=label=>[...$('promptInspectorList').querySelectorAll('button')].find(button=>button.textContent===label);
    inspectorButton('移除').click();await workspaceSendFilterSave;
    ok(savedLocal(restoredWorkspace)===null,'inspector single remove clears empty default database entry');
    $('promptInspectorList').querySelector('[data-age-filter]').click();await workspaceSendFilterSave;
    inspectorButton('清空当前图过滤').click();await workspaceSendFilterSave;
    ok(savedLocal(restoredWorkspace)===null&&!localFilterDB.has(restoredWorkspace),'inspector clear persists null');
    localToggle().click();await workspaceSendFilterSave;
    ok(savedLocal(restoredWorkspace).enabled===false&&Object.keys(conciseAuditFields).every(field=>savedLocal(restoredWorkspace)[field]===''),'disabled empty rule is stored, not mistaken for default');
    localToggle().click();await workspaceSendFilterSave;
    ok(savedLocal(restoredWorkspace)===null,'reenabling empty rule removes default from storage');
    ok($('promptInspectorList').textContent.includes('重启客户端后依然保留')&&!$('promptInspectorList').textContent.includes('重启清空'),'inspector accurately describes persistent independent rules');
    ok(document.documentElement.scrollWidth<=innerWidth&&$('promptInspectorDialog').scrollWidth<=$('promptInspectorDialog').clientWidth+1,'persistent-rule inspector has no horizontal overflow');
    $('promptInspectorDialog').close();draft=ageBefore;promptInspectorMode=beforeInspectorMode;

    // Save snapshots are serialized; rejection is visible and does not poison later saves.
    let releaseLocalSave,localInFlight=0,localPeak=0;const serialPayloads=[];
    api.save_workspace_send_filter=async(workspace,value)=>{
      localInFlight++;localPeak=Math.max(localPeak,localInFlight);serialPayloads.push([workspace,clone(value)]);
      if(serialPayloads.length===1)await new Promise(resolve=>releaseLocalSave=resolve);
      await saveLocalFixture(workspace,value);localInFlight--;return value;
    };
    workspaceSendFilters.set(restoredWorkspace,clone(restoreRule));persistWorkspaceSendFilter(restoredWorkspace);await settle();
    workspaceSendFilter().scene_positive='second snapshot';persistWorkspaceSendFilter(restoredWorkspace);
    workspaceSendFilters.delete(restoredWorkspace);persistWorkspaceSendFilter(restoredWorkspace);await settle();
    ok(serialPayloads.length===1&&localPeak===1,'slow save prevents later writes from overtaking it');releaseLocalSave();await workspaceSendFilterSave;
    ok(serialPayloads[0][1].scene_positive==='persisted scene'&&serialPayloads[1][1].scene_positive==='second snapshot'&&serialPayloads[2][1]===null&&localPeak===1,'serialized writes capture deep-copy snapshots and clear in order');
    api.save_workspace_send_filter=async()=>{throw new Error('fixture local persistence refused');};
    workspaceSendFilters.set(restoredWorkspace,clone(restoreRule));await persistWorkspaceSendFilter(restoredWorkspace);
    ok(calls.some(call=>call[0]==='toast'&&call[1].includes('fixture local persistence refused')&&call[2]),'save failure reports error toast without uncaught rejection');
    api.save_workspace_send_filter=saveLocalFixture;await persistWorkspaceSendFilter(restoredWorkspace);
    ok(equal(localFilterDB.get(restoredWorkspace),restoreRule),'save queue recovers after rejected RPC');
    delete api.save_workspace_send_filter;await persistWorkspaceSendFilter(restoredWorkspace);
    ok(equal(workspaceSendFilter(),restoreRule),'old RPC fixture missing method retains local rule without error');
    api.save_workspace_send_filter=saveLocalFixture;bindWorkspaceSendFilters(savedWorkspaceMap);sendFilter=persistedGlobal;renderDraft();renderSendFilter();

    // Artist deletion: native DOM click/pointer/Escape; never a system confirm.
    const savedArtistConfirm=window.confirm;let artistConfirmCalls=0;
    window.confirm=()=>{artistConfirmCalls++;throw new Error('artist module must not call confirm');};
    const deleteCalls=[];let finishArtistDelete=null,failArtistDelete=false;
    api.artist_style_delete=async id=>{deleteCalls.push(id);if(finishArtistDelete)await finishArtistDelete;if(failArtistDelete)throw new Error('fixture delete refused');};
    for(const mode of [false,true]){
      bindConciseMode(mode);conciseWorkspaceLayout={left:.1,right:.8};renderWorkspaceLayout();
      artistStyles=await api.artist_styles();artistSection='all';$('artistSearch').value='';renderArtistStyles();showArtistPanel(false);
      const id=artistStyles[0].id,secondID=artistStyles[1].id;
      const deleteX=target=>$('artistList').querySelector('[data-id="'+target+'"] [data-artist-delete]');
      let button=deleteX(id),before=deleteCalls.length;const beforeBox=button.getBoundingClientRect();
      physicalClick(button);
      ok(deleteCalls.length===before&&button.classList.contains('is-armed')&&button.getAttribute('aria-label').includes('再点一次 ×'),'first X arms accessibly without deleting '+mode);
      const armedBox=button.getBoundingClientRect();ok(beforeBox.width===armedBox.width&&beforeBox.height===armedBox.height,'arming does not resize delete button');
      const drag=new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:new DataTransfer()});button.dispatchEvent(drag);ok(drag.defaultPrevented,'action drag cannot hijack X');
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));ok(!button.classList.contains('is-armed'),'Escape cancels delete arm');
      physicalClick(button);$('artistSearch').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));ok(!button.classList.contains('is-armed'),'outside pointer cancels delete arm');
      physicalClick(button);physicalClick(deleteX(secondID));ok(!button.classList.contains('is-armed')&&deleteX(secondID).classList.contains('is-armed')&&deleteCalls.length===before,'another card requires its own two clicks');
      $('artistSearch').value='星';$('artistSearch').dispatchEvent(new Event('input',{bubbles:true}));ok(artistArmedDeleteId===null,'search cancels delete arm');
      $('artistSearch').value='';$('artistSearch').dispatchEvent(new Event('input',{bubbles:true}));button=deleteX(id);physicalClick(button);
      $('artistSections').querySelector('[data-section="v5_artist"]').click();ok(artistArmedDeleteId===null,'category switch cancels delete arm');
      button=deleteX(id);physicalClick(button);closeArtistPanel();ok(artistArmedDeleteId===null,'closing panel cancels delete arm');showArtistPanel(false);
      for(const card of $('artistList').querySelectorAll('.artist-card')){
        within(card,'artist card '+mode);const actions=card.querySelector('.artist-actions');within(actions,'artist actions '+mode);
        const boxes=[...actions.children].map(node=>node.getBoundingClientRect());ok(boxes.every(box=>Math.abs((box.top+box.bottom)-(boxes[0].top+boxes[0].bottom))<2&&box.right<=actions.getBoundingClientRect().right+1),'five artist actions stay on one row '+mode);
      }
      await previewArtistStyle(id);button=deleteX(id);
      let releaseDelete;finishArtistDelete=new Promise(resolve=>releaseDelete=resolve);
      physicalClick(button);physicalClick(button);physicalClick(button);
      ok(deleteCalls.length===before+1&&button.disabled,'second X invokes delete exactly once and blocks in-flight repeats');
      releaseDelete();await settle();finishArtistDelete=null;
      ok(!deleteX(id)&&$('artistPreviewPanel').hidden&&!artistStyles.some(item=>item.id===id),'deletion removes card immediately and closes matching preview');
      // Editor uses the same two-step state and does not call confirm either.
      openArtistDialog(secondID);physicalClick($('artistDelete'));
      ok($('artistDialog').open&&$('artistDelete').classList.contains('is-armed')&&deleteCalls.length===before+1,'editor first click arms without deletion');
      $('artistName').dispatchEvent(new Event('input',{bubbles:true}));ok(artistArmedDeleteId===null,'editing cancels editor delete arm');
      physicalClick($('artistDelete'));physicalClick($('artistDelete'));await settle();
      ok(!$('artistDialog').open&&!deleteX(secondID)&&deleteCalls.length===before+2,'editor second click deletes without a system dialog');
      artistStyles=await api.artist_styles();renderArtistStyles();button=deleteX(id);failArtistDelete=true;
      physicalClick(button);physicalClick(button);await settle();failArtistDelete=false;
      ok(deleteX(id)&&!button.disabled&&!button.classList.contains('is-armed')&&calls.some(call=>call[0]==='toast'&&call[1]==='fixture delete refused'),'failed delete retains card, reports failure and permits deliberate retry');
      closeArtistPanel();closeArtistPreview();ok(document.documentElement.scrollWidth<=innerWidth,'artist deletion zero page overflow '+mode);
    }
    ok(artistConfirmCalls===0,'entire card/editor delete sequence made zero window.confirm calls');window.confirm=savedArtistConfirm;
    bindConciseMode(false);

    // Artist zoom is isolated from gallery selection/deletion and uses the visible list.
    const zoomFull=id=>'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200"><rect width="1600" height="1200" fill="'+(id==='zoom-a'?'navy':'teal')+'"/></svg>');
    const zoomItems=[
      {id:'zoom-a',name:'放大甲',text:'artist:a',category:'v5_artist',has_example:true,thumb,prompt_data:{positive:'场景正面',negative:'场景负面',characters:[{name:'甲',positive:'角色正面',negative:'角色负面'}]}},
      {id:'zoom-none',name:'无例图',text:'artist:none',category:'v5_artist',has_example:false,thumb:null,prompt_data:null},
      {id:'zoom-b',name:'放大乙',text:'artist:b',category:'v5_artist',has_example:true,thumb:null,prompt_data:null},
      {id:'zoom-thumb',name:'仅缩略图',text:'artist:thumb',category:'v5_artist',has_example:false,thumb,prompt_data:null},
      {id:'zoom-outside',name:'其他分类',text:'artist:outside',category:'legacy',has_example:true,thumb,prompt_data:null}
    ];
    const fullRequests=[],pendingFull=[];let deferFull=false,failFull=false;
    api.artist_style_example=async id=>{
      fullRequests.push(id);
      if(failFull)throw new Error('fixture example refused');
      if(deferFull)return new Promise(resolve=>pendingFull.push({id,resolve}));
      return zoomFull(id);
    };
    const zoomClick=node=>{node.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));node.click();};
    const zoomCard=id=>$('artistList').querySelector('[data-id="'+id+'"]');
    const previewKey=key=>$('imagePreviewDialog').dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
    const closeZoom=async()=>{$('previewClose').click();ok(!$('imagePreviewDialog').open,'preview close button closes dialog');$('imagePreviewDialog').dispatchEvent(new Event('close'));await settle();};
    const savedZoomDelete=api.delete_image;let forbiddenGalleryDeletes=0;
    api.delete_image=async()=>{forbiddenGalleryDeletes++;};
    for(const compact of [false,true]){
      bindConciseMode(compact);artistStyles=clone(zoomItems);artistSection='v5_artist';$('artistSearch').value='';renderArtistStyles();showArtistPanel(false);closeArtistPreview();
      const originalSelection=selected,originalGalleryIDs=images.map(im=>im.id);
      const first=zoomCard('zoom-a'),none=zoomCard('zoom-none');
      ok(first.querySelector('[data-artist-zoom]')===first.querySelector('.artist-thumb')&&!first.querySelector('.artist-thumb').hasAttribute('data-artist-preview'),'artist image and text use separate action attributes '+compact);
      ok(first.querySelector('.artist-thumb').title==='点击放大查看例图（支持拖拽到右侧图库导入）'&&none.querySelector('.artist-thumb').getAttribute('aria-label')==='无例图 · 点击查看详情','artist thumbnails expose zoom or fallback hints '+compact);
      deferFull=true;zoomClick(first.querySelector('.artist-thumb'));
      ok($('imagePreviewDialog').open&&previewMode==='artist'&&$('previewImage').src===thumb&&$('artistPreviewPanel').hidden,'thumbnail opens immediate modal without narrow details '+compact);
      ok($('previewTitle').textContent==='放大甲'&&$('previewDelete').hidden&&$('previewPrevious').disabled&&!$('previewNext').disabled,'artist title and navigation with delete hidden '+compact);
      for(const direct of [false,true]){
        $('seamlessDirectDelete').checked=direct;previewKey('Delete');previewKey('Delete');$('previewDelete').click();await settle();
        ok(!armedDelete&&forbiddenGalleryDeletes===0&&selected===originalSelection&&equal(images.map(im=>im.id),originalGalleryIDs),'artist Delete cannot touch background gallery direct='+direct+' compact='+compact);
      }
      $('seamlessDirectDelete').checked=false;
      pendingFull.shift().resolve(zoomFull('zoom-a'));await settle();await $('previewImage').decode();
      ok($('previewImage').src===zoomFull('zoom-a')&&$('previewImage').naturalWidth===1600&&previewFit,'full example replaces thumbnail at fitted scale '+compact);
      within($('imagePreviewDialog'),'artist zoom dialog '+compact);within($('previewViewport'),'artist zoom viewport '+compact);
      const fitted=previewScale;previewKey('1');ok(previewScale===1&&!previewFit,'artist 1 selects 100 percent');
      previewKey('-');ok(previewScale<1,'artist minus zooms out');previewKey('+');ok(Math.abs(previewScale-1)<.001,'artist plus zooms in');
      previewKey('0');ok(previewFit&&$('previewImage').offsetWidth<=$('previewViewport').clientWidth&&$('previewImage').offsetHeight<=$('previewViewport').clientHeight,'artist zero fits original');
      const stage=$('previewViewport');stage.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));ok(previewScale===1&&!previewFit,'artist double-click switches to actual size');
      stage.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));ok(previewFit,'artist double-click switches back to fit');
      stage.dispatchEvent(new WheelEvent('wheel',{deltaY:-100,bubbles:true,cancelable:true}));ok(!previewFit&&previewScale>fitted,'artist wheel zoom uses shared viewer');
      previewKey('1');
      const nativeCapture=stage.setPointerCapture;stage.setPointerCapture=()=>{};
      stage.dispatchEvent(new PointerEvent('pointerdown',{button:0,clientX:160,clientY:160,pointerId:1,bubbles:true}));
      const startLeft=stage.scrollLeft,startTop=stage.scrollTop;
      stage.dispatchEvent(new PointerEvent('pointermove',{clientX:100,clientY:110,pointerId:1,bubbles:true}));
      ok(stage.scrollLeft>startLeft&&stage.scrollTop>startTop&&stage.classList.contains('dragging'),'artist pointer handlers pan enlarged image');
      stage.dispatchEvent(new PointerEvent('pointerup',{pointerId:1,bubbles:true}));stage.setPointerCapture=nativeCapture;
      ok(!previewDrag&&!stage.classList.contains('dragging'),'artist pan releases cleanly');
      previewKey('ArrowRight');
      ok(previewArtist.item.id==='zoom-b'&&$('previewTitle').textContent==='放大乙','right skips text-only card in current visible category');
      const delayedB=pendingFull.shift();previewKey('ArrowLeft');
      ok(previewArtist.item.id==='zoom-a','left returns to previous example');
      delayedB.resolve(zoomFull('zoom-b'));await settle();
      ok($('previewImage').src===thumb,'stale full result cannot replace newly selected artist');
      pendingFull.shift().resolve(zoomFull('zoom-a'));await settle();deferFull=false;
      $('previewNext').click();await settle();await $('previewImage').decode();
      ok($('previewImage').naturalWidth===1600&&$('previewImage').src===zoomFull('zoom-b'),'next button loads example even without thumbnail');
      const requestCount=fullRequests.length;$('previewNext').click();await settle();
      ok(previewArtist.item.id==='zoom-thumb'&&$('previewNext').disabled&&fullRequests.length===requestCount,'thumb-only supported, outside category excluded, no full RPC');
      $('previewPrevious').click();await settle();ok(previewArtist.item.id==='zoom-b','previous button navigates examples');
      await closeZoom();ok(previewMode==='gallery'&&!$('previewDelete').hidden&&!previewArtist,'closing restores gallery mode and delete visibility');
      zoomClick(none.querySelector('.artist-thumb'));await settle();
      ok(!$('imagePreviewDialog').open&&!$('artistPreviewPanel').hidden&&$('artistPreviewPanel').dataset.id==='zoom-none'&&$('artistPreviewText').closest('details').open,'text-only thumbnail falls back to expanded details');
      $('artistPreviewText').closest('details').open=false;zoomClick(first.querySelector('.artist-body'));await settle();
      ok(!$('imagePreviewDialog').open&&!$('artistPreviewPanel').hidden&&$('artistPreviewText').closest('details').open,'text area opens expanded complete prompts');
      ok(['画面正面','画面负面','角色 1 · 甲 · 正面','角色 1 · 甲 · 负面'].every(text=>$('artistPreviewText').textContent.includes(text)),'details includes all scene and character prompt regions');
      ok($('artistPreviewImage').title==='点击放大观看 · 可拖到右侧图库导入'&&getComputedStyle($('artistPreviewImage')).cursor==='zoom-in','details image advertises zoom and import');
      zoomClick($('artistPreviewImage'));await settle();ok($('imagePreviewDialog').open&&previewArtist.item.id==='zoom-a','details image opens same full viewer');await closeZoom();
      for(const source of [first,$('artistPreviewImage')]){
        const transfer=new DataTransfer();source.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:transfer}));
        ok(transfer.getData(ARTIST_DRAG_MIME)==='zoom-a'&&source.classList.contains('dragging'),'existing artist drag payload retained');
        source.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:transfer}));
        (source===first?source.querySelector('.artist-thumb'):source).click();
        ok(!$('imagePreviewDialog').open&&!artistGalleryDrag,'drag completion suppresses accidental image click');
      }
      zoomClick(first.querySelector('.artist-thumb'));ok($('imagePreviewDialog').open,'next deliberate click after drag still opens');await closeZoom();
      deferFull=true;zoomClick(first.querySelector('.artist-thumb'));const oldSession=pendingFull.shift();await closeZoom();
      zoomClick(first.querySelector('.artist-thumb'));oldSession.resolve(zoomFull('zoom-b'));await settle();
      ok($('previewImage').src===thumb,'same id reopened ignores prior session result');
      await closeZoom();openImagePreview();const gallerySrc=$('previewImage').src;
      pendingFull.shift().resolve(zoomFull('zoom-a'));await settle();deferFull=false;
      ok(previewMode==='gallery'&&!$('previewDelete').hidden&&$('previewTitle').textContent===selected.title&&$('previewImage').src===gallerySrc,'gallery reopen remains intact after late artist response');await closeZoom();
      failFull=true;zoomClick(first.querySelector('.artist-thumb'));await settle();failFull=false;
      ok($('imagePreviewDialog').open&&$('previewImage').src===thumb&&calls.some(call=>call[0]==='toast'&&call[1]==='例图加载失败：fixture example refused'),'example API failure reports error and retains thumbnail');
      // Synthetic key events do not invoke Chrome's native Esc default action; exercise its cancel event.
      const cancel=new Event('cancel',{cancelable:true});$('imagePreviewDialog').dispatchEvent(cancel);if(!cancel.defaultPrevented)$('imagePreviewDialog').close();$('imagePreviewDialog').dispatchEvent(new Event('close'));await settle();
      ok(!$('imagePreviewDialog').open&&previewMode==='gallery'&&!$('previewDelete').hidden,'native Escape cancel path restores gallery mode');
      zoomClick(zoomCard('zoom-b').querySelector('.artist-body'));await settle();
      ok(!$('artistPreviewImage').hidden&&$('artistPreviewImage').src===zoomFull('zoom-b'),'details shows full-only example without thumbnail');
      closeArtistPreview();
      for(const card of $('artistList').querySelectorAll('.artist-card')){
        const actions=card.querySelector('.artist-actions');ok(actions.children.length===5,'five artist action buttons retained');within(actions,'zoom artist actions '+compact);
        const boxes=[...actions.children].map(node=>node.getBoundingClientRect());
        ok(boxes.every(box=>box.width>0&&Math.abs((box.top+box.bottom)-(boxes[0].top+boxes[0].bottom))<2&&box.right<=actions.getBoundingClientRect().right+1),'five artist actions remain visible on one row '+compact);
      }
      closeArtistPreview();closeArtistPanel();ok(document.documentElement.scrollWidth<=innerWidth,'artist zoom zero page overflow '+compact);
    }
    api.delete_image=savedZoomDelete;bindConciseMode(false);
    ok(!errors.length,'filter panel interactions have no uncaught errors');
    const output=document.createElement('pre');output.id='gallery-test-result';output.textContent=JSON.stringify({passed:checks.length,viewport:{width:innerWidth,height:innerHeight},checks,errors});document.body.append(output);
  }catch(error){
    const output=document.createElement('pre');output.id='gallery-test-result';output.textContent=JSON.stringify({passed:checks.length,viewport:{width:innerWidth,height:innerHeight},checks,error:String(error.stack),errors});document.body.append(output);
  }
})();

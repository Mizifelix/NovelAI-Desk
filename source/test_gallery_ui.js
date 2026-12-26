// Offline interaction suite against the exact HTML and scripts rendered by app.main.
const studioLocales={'zh-CN':0,ja:0,en:0};
if(typeof window==='undefined'&&process.argv[2]==='--mobile-dom'){
  testRemoteScreens().catch(error=>{console.error(error);process.exitCode=1;});
}else if(typeof window==='undefined'){
  // Run this suite under the same offline Chrome bridge as unittest.
  require('node:child_process').execFileSync('python',
    ['-B','test_gallery_ui.py','GalleryUITests.test_actual_rendering_and_offline_dom'],
    {cwd:__dirname,stdio:'inherit'});
}else if(window.__stage2){
  testStage2();
}else{
(async()=>{
  const checks=[],calls=[],errors=window.__galleryErrors;
  const aiDrops={normal:0,concise:0,pure:0,overflow:0},galleryRefs=window.__newDraftCase.references;
  const originalFlush=flush,originalActivateGalleryImage=activateGalleryImage,originalClearImage=clearImage,originalToast=toast;
  const realGalleryOrder=galleryDisplayImages,realLineageControls=renderImageLineageControls;
  let manualSlotChecks,replaceCleanSaved=true;
  const localFilterSaves=[],localFilterDB=new Map();
  const saveLocalFixture=async(workspace,value)=>{
    localFilterSaves.push([workspace,clone(value)]);
    if(value===null)localFilterDB.delete(workspace);else localFilterDB.set(workspace,clone(value));
    return clone(value);
  };
  const savedLocal=workspace=>localFilterSaves.findLast(item=>item[0]===workspace)?.[1];
  const ok=(value,label)=>{if(!value)throw new Error(label);checks.push(label);};
  // Headless virtual time need not advance opacity transitions between focus events.
  const opacity=node=>{
    for(const transition of node.getAnimations())if(transition instanceof CSSTransition)transition.finish();
    return getComputedStyle(node).opacity;
  };
  const assertReveal=(target,nodes,label)=>{
    document.activeElement.blur();
    const idle=matchMedia('(hover:none)').matches?'1':'0';
    const before=nodes.map(node=>node.getBoundingClientRect());
    ok(nodes.length&&nodes.every((node,i)=>before[i].width>0&&opacity(node)===idle),label+' quiet at rest');
    target.focus({preventScroll:true});
    for(const [i,node] of nodes.entries()){
      const rect=node.getBoundingClientRect();
      ok(opacity(node)==='1'&&['x','y','width','height'].every(k=>Math.abs(rect[k]-before[i][k])<.1),
        label+' keyboard reveal without movement '+(node.id||node.className));
    }
    target.blur();
    ok(nodes.every(node=>opacity(node)===idle),label+' fades again on blur');
  };
  const luminance=color=>color.match(/[\d.]+/g).slice(0,3).map(value=>Number(value)/255).map(value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4).reduce((sum,value,index)=>sum+value*[.2126,.7152,.0722][index],0);
  const solidEdges=style=>['Top','Right','Bottom','Left'].every(side=>
    style['border'+side+'Width']==='1px'&&style['border'+side+'Style']==='solid'&&
    style['border'+side+'Color']!=='rgba(0, 0, 0, 0)');
  // Headless synthetic events cannot enter :hover. Match a test attribute at
  // identical specificity in the actual hover rules, retaining their declarations.
  function mirrorHover(rules){
    for(const rule of rules){
      if(rule.selectorText?.includes(':hover'))
        rule.selectorText=rule.selectorText.replaceAll(':hover',':is(:hover,[data-check-hover])');
      if(rule.cssRules)mirrorHover(rule.cssRules);
    }
  }
  for(const sheet of document.styleSheets)mirrorHover(sheet.cssRules);
  const assertVisibleTools=(target,nodes,label)=>{
    document.activeElement.blur();
    const before=nodes.map(node=>node.getBoundingClientRect());
    const check=state=>nodes.forEach((node,i)=>{
      const rect=node.getBoundingClientRect(),style=getComputedStyle(node);
      const visible=Number(opacity(node))>=(state==='focus'||state==='hover' ? 1 : .88);
      const fg=luminance(style.color),bg=luminance(style.backgroundColor);
      ok(visible&&solidEdges(style)&&style.backgroundColor!=='rgba(0, 0, 0, 0)'&&
        (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)>=4.5&&rect.width>0&&rect.height>0&&
        ['x','y','width','height'].every(k=>Math.abs(rect[k]-before[i][k])<.1),
        label+' solid, readable and stationary '+state+' '+(node.id||node.className));
    });
    check('idle');
    target.focus({preventScroll:true});check('focus');target.blur();
    nodes.forEach(node=>node.dataset.checkHover='');
    check('hover');
    nodes.forEach(node=>delete node.dataset.checkHover);
    check('blur');
  };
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
  // Chrome clamps nested timers to 4 ms. Keep the full interaction suite inside
  // its 15 s virtual-time budget; await longer operations explicitly.
  const settle=async()=>{for(let i=0;i<3;i++)await tick();};
  let allImages=[],folderNames=[],taskIds=new Set(),rejectMove=false,releaseMove=null;
  const thumb='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const photoFile=id=>({id,kind:'image',name:'sample.png',preview:thumb,size:140,mode:'info',
    image_info:{positive:'watercolor, petals, '+'wide sky, '.repeat(18),negative:'haze, blur',
      characters:[{id:1,name:'Ruby',positive:'red hair',negative:''},{id:2,name:'角色 2',positive:'',negative:'gloves'}],
      parameters:{model:'nai-diffusion-5-full',width:640,height:896,steps:32,scale:6,seed:0,
        sampler:'k_euler',noise_schedule:'native',cfg_rescale:.2}}});
  const folderRows=()=>folderNames.map(name=>({name,count:allImages.filter(im=>im.folder===name).length,empty:!!name&&!allImages.some(im=>im.folder===name)}));
  const visible=folder=>allImages.filter(im=>folder===null||im.folder===folder).map(im=>({...im,character_names:im.character_names||[]}));
  const galleryRows=(folder,favorite)=>visible(folder).filter(im=>!favorite||im.favorite);
  const cardRow=({thumb,image,snapshot,...row})=>row;
  const countCalls=kind=>calls.filter(c=>c[0]===kind).length;
  let catalogVersion=0;
  function fixtureLineages(){
    const rows=allImages.map(({id,title})=>({id,title,display_name:title,root_id:id,parent_id:null,present:true,generation:0}));
    return {version:++catalogVersion,images:rows,nodes:rows,families:rows.map(row=>({...row,count:1}))};
  }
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
  const folderJump=id=>$('gallery').querySelector('[data-jump-folder-image="'+id+'"]');
  const folderChip=name=>[...$('galleryCharacterStrip').children].find(node=>node.dataset.value===JSON.stringify(name));
  let folderSwitch=0;
  const capsule=name=>[...$('galleryRecentFilters').querySelectorAll('[data-folder]')].find(node=>JSON.parse(node.dataset.folder)===name);
  const moveButton=name=>[...$('moveFolderMatches').querySelectorAll('button')].find(node=>JSON.parse(node.dataset.moveFolder)===name);
  const contextAt=node=>{
    const event=new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:innerWidth-1,clientY:innerHeight-1});
    node.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const folderMenu=node=>{
    const handled=contextAt(node);
    const menu=$('galleryFolderMenu'),rect=menu.getBoundingClientRect();
    ok(menu.parentElement===(node.closest('dialog[open],#galleryBrowseDialog')||document.body),'menu stays in active layer');
    ok(handled&&menu.matches(':popover-open')&&rect.width>0&&rect.left>=0&&rect.top>=0&&
      rect.right<=innerWidth&&rect.bottom<=innerHeight,'folder menu inside viewport: '+(node.id||node.className));
  };
  const openFolderAt=(node,path)=>{
    const before=countCalls('open'),browse=countCalls('browse');
    folderMenu(node);
    ok($('locateFolderImage').hidden&&$('setPreciseReferenceImage').hidden&&$('saveGalleryToArtist').hidden&&$('openFolderLocation').textContent==='打开所在文件夹','folder-only actions: '+path);
    $('openFolderLocation').click();
    ok(countCalls('open')===before+1&&calls.findLast(c=>c[0]==='open')[1]===path&&countCalls('browse')===browse&&
      !$('galleryFolderMenu').matches(':popover-open'),'open without browsing: '+path);
  };
  const locateAt=async(node,id)=>{
    const before=countCalls('locate'),active=selected?.id;
    folderMenu(node);
    const button=$('locateFolderImage');
    const tools=[...$('galleryFolderMenu').querySelectorAll('[data-image-tool]')];
    ok(equal(tools.map(b=>b.dataset.imageTool),['img2img','infill','director','upscale'])&&tools.every(item=>item.checkVisibility()&&!item.disabled),
      'all four image actions target displayed frame: '+id);
    ok($('setPreciseReferenceImage').checkVisibility()&&!$('setPreciseReferenceImage').disabled,'reference available: '+id);
    ok(button.checkVisibility()&&!button.disabled&&button.textContent==='打开所在文件夹并选中图片','locate available: '+id);
    button.click();await Promise.resolve();
    ok(countCalls('locate')===before+1&&calls.findLast(c=>c[0]==='locate')[1]===id&&
      selected?.id===active&&!$('galleryFolderMenu').matches(':popover-open'),'locate displayed image without switching: '+id);
  };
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
      chatgpt_status:async()=>({profiles:[{id:'account-two',label:'Fixture account'}]}),ai_chat_mode:async()=>'prompt',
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
      gallery_snapshot:async(query,favorite,folder,lineage,character,version,force,full=false,limit=150)=>{
        calls.push(['snapshot',folder,version,force]);
        const rows=galleryRows(folder,favorite);
        return {images:full?rows.map(im=>({lineage:{generation:0},...cardRow(im)})):rows.slice(0,limit).map(cardRow),
          hasMore:!full&&rows.length>limit,total:rows.length,
          folders:folderRows(),lineages:fixtureLineages(),characters:[{name:'角色甲',count:2}]};
      },
      gallery_more:async(query,favorite,folder,lineage,character,ids,limit,full)=>{
        calls.push(['more',folder,ids.length,limit,full]);
        const rows=galleryRows(folder,favorite),end=full?rows.length:ids.length+limit;
        if(ids.some((id,i)=>rows[i]?.id!==id))return null;
        return {images:rows.slice(ids.length,end).map(cardRow),hasMore:end<rows.length,total:rows.length};
      },
      gallery_previews:async (ids,edge)=>{
        if(ids.length>4||![384,512,768,1024,1280].includes(edge))throw new Error('invalid preview batch');
        return Object.fromEntries(ids.map(id=>[id,thumb]));
      },
      image_lineage_thumbnails:async ids=>{
        calls.push(['thumbs',ids]);
        return Object.fromEntries(ids.map(id=>[id,thumb]));
      },
      image_titles:async ids=>Object.fromEntries(allImages.filter(im=>ids.includes(im.id)).map(im=>[im.id,im.title])),
      folders:async()=>folderRows(),
      image_lineages:async()=>fixtureLineages(),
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
      locate_image:async id=>calls.push(['locate',id]),
      image_folder:async id=>allImages.find(im=>im.id===id).folder,
      cleanup_redundant_image_sidecars:async()=>{
        calls.push(['cleanup-json']);
        return {checked:3,rewritten:1,removed:2,bytes_freed:900,skipped:1,errors:['内容不一致'],ids:['a']};
      },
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
    refreshV2WorkspaceTabs=()=>{};syncImageNamingUI=()=>{};renderImageLineageControls=()=>{};
    refreshGalleryTaskOrder=()=>{};renderWorkflowFolder=()=>{};
    flush=async()=>{};activateGalleryImage=async()=>{};clearImage=()=>{};
    toast=(message,error)=>calls.push(['toast',message,!!error]);
    await seed();await bindGalleryLayout();bindFolderRemoval();bindGalleryDrag();
    ok(!errors.length,'all real injected scripts evaluated');
    const removed=['imageFolderBadge','imageFolderMove','galleryFolder','deleteFolderBtn','moveFolder','moveNumberConflicts','moveStay','moveNewFolder','confirmMove','moveRecentTargets'];
    ok(removed.every(id=>!$(id)),'redundant controls removed from DOM, not hidden');
    ok(equal([...document.querySelector('#viewerNamingDrawer .image-filebar').children].map(n=>n.id),['imageTitle','renameImageBtn'])&&
      $('viewerNamingDrawer').hidden&&!$('viewerNamingDrawer').offsetHeight&&$('viewerNamingToggle').ariaExpanded==='false'&&
      $('previewFolderBtn').closest('.viewer-heading')&&$('previewMoreMenu').contains($('locateImageBtn')),
      'folder stays in heading, file bar occupies no space, Explorer stays in more');
    ok(!!$('moveImageBtn')&&typeof $('moveImageBtn').onclick==='function','title-bar move retained and bound');
    ok(equal([...$('galleryQuickFilters').children].map(n=>n.id),['galleryFolderBrowse','galleryCharacterBrowse','galleryFilterReset']),'one filter row only');
    ok(document.querySelector('.folder-controls').querySelectorAll('select').length===1&&$('newFolderBtn').textContent==='＋新建','compact archive row without duplicate browse');
    ok($('galleryToolsDrawer').hidden&&!$('archiveFolder').checkVisibility(),'secondary settings start collapsed');
    $('galleryToolsToggle').click();
    const drawerIds=['archiveFolder','archiveSubfolderMode','autoCleanupEmptyFolders','newFolderBtn','openGalleryFolder','galleryLineage','showImageLineage','manageImageLineage','trashBtn','galleryReclassifyBtn','folderBtn'];
    ok(drawerIds.every(id=>$(id).checkVisibility()&&$(id).offsetWidth>0),'all original settings visible after one click: '+drawerIds.filter(id=>!$(id).checkVisibility()||!$(id).offsetWidth));
    const row=document.querySelector('.folder-controls'),rects=[...row.children].map(n=>n.getBoundingClientRect());
    ok(rects.every(r=>Math.abs((r.top+r.bottom)/2-(rects[0].top+rects[0].bottom)/2)<2)&&row.scrollWidth<=row.clientWidth+1,'archive controls stay on one line at '+innerWidth+' '+JSON.stringify({width:[row.scrollWidth,row.clientWidth],columns:getComputedStyle(row).gridTemplateColumns,rects:rects.map(r=>[r.x,r.y,r.width,r.height])}));
    ok($('galleryRecentFilters').previousElementSibling.id==='galleryDropHint'&&$('galleryDropHint').previousElementSibling===row,'capsule strip below archive row');
    $('galleryToolsToggle').click();
    const filterReset=$('galleryFilterReset');
    ok(filterReset.disabled&&opacity(filterReset)==='0'&&getComputedStyle(filterReset).pointerEvents==='none',
      'filter reset invisible and noninteractive without filters');
    ok(capsule('甲').textContent.includes('★')&&!capsule(''),'pinned capsule visible without uncategorized shortcut');
    galleryFolderPreferences={pinned:[],sort:'count',stay:true};galleryRecentFilters=[];recentMoveTargets=[];renderFolderCapsules();
    ok($('galleryRecentFilters').hidden,'capsule strip hidden when no pinned or recent items');
    galleryFolderPreferences={pinned:['甲'],sort:'count',stay:true};renderFolderCapsules();
    openFolderAt(folderChip(null),'');openFolderAt(folderChip(''),'');openFolderAt(folderChip('甲'),'甲');
    openFolderAt(capsule('甲'),'甲');openFolderAt($('galleryFolderBrowse'),'');openFolderAt($('previewFolderBtn'),'甲');
    openFolderAt(folderJump('c'),'乙');
    openFolderAt($('gallery'),'');openFolderAt($('archiveFolder'),'甲');
    await locateAt(imageButton('c').querySelector('img'),'c');
    await locateAt(imageButton('b').closest('.thumb-item'),'b');
    await locateAt($('mainImage'),'a');await locateAt($('imageStage'),'a');
    api.copy_image_file=async id=>calls.push(['copy-file',id]);
    folderMenu(imageButton('b'));await $('copyGalleryImageFile').onclick();
    ok(calls.findLast(c=>c[0]==='copy-file')[1]==='b'&&calls.at(-1)[1].includes('Ctrl+V')&&
       !$('galleryFolderMenu').matches(':popover-open'),'copy targets the clicked file and acknowledges paste');
    {
      const saves=[],action=$('saveGalleryToArtist');
      let refreshes=0;
      api.artist_style_save_from_gallery=async id=>{saves.push(id);return {existed:id==='b'};};
      api.artist_styles=async()=>{refreshes++;return [];};
      api.artist_categories=async()=>[];
      folderMenu(imageButton('b'));
      ok(action.checkVisibility()&&action.textContent==='存入画师串（完整信息）','direct artist save on a thumbnail');
      await action.onclick();
      ok(equal(saves,['b'])&&refreshes===1&&!$('galleryFolderMenu').matches(':popover-open'),'save clicked image, not selected draft');
      batchSelection.add('b');batchSelection.add('c');
      folderMenu(imageButton('c'));await action.onclick();
      ok(equal(saves,['b','b','c'])&&refreshes===2&&batchSelection.size===2,'ordered batch save, one refresh, selection unchanged');
      folderMenu($('mainImage'));await action.onclick();
      ok(saves.at(-1)==='a'&&saves.length===4,'outside selection saves only the right-clicked frame');
      batchSelection.clear();selected.missing=true;folderMenu($('mainImage'));
      ok(action.hidden,'missing gallery file has no save action');
      closeGalleryFolderMenu();selected.missing=false;
      delete api.artist_style_save_from_gallery;delete api.artist_styles;delete api.artist_categories;
    }
    {
      const menu=$('galleryFolderMenu'),label=$('galleryFolderTarget'),open=$('openFolderLocation');
      const locate=api.locate_image;
      api.locate_image=async()=>{throw Error('原图不存在，无法定位文件');};
      folderMenu(imageButton('c'));$('locateFolderImage').click();await Promise.resolve();
      ok(menu.matches(':popover-open')&&label.textContent==='所属文件夹 · 乙'&&$('galleryFolderNotice').textContent.includes('原图不存在')&&
        menu.getBoundingClientRect().bottom<=innerHeight,'missing file leaves the correct directory available');
      open.click();ok(equal(calls.at(-1),['open','乙']),'secondary action opens the image folder, not the current filter');
      api.locate_image=locate;
      const saved=selected;selected={folder:''};
      folderMenu($('mainImage'));
      ok(label.textContent==='图库根目录 · images'&&$('locateFolderImage').disabled&&!open.disabled,'folder only, missing image ID');
      open.click();ok(equal(calls.at(-1),['open','']),'root folder is not an unknown folder');
      selected=saved;
      const fields=document.createElement('div');
      fields.innerHTML='<input><textarea></textarea><div contenteditable><span></span></div>';
      $('gallery').append(fields);
      for(const field of fields.querySelectorAll('input,textarea,span'))ok(!contextAt(field)&&!menu.matches(':popover-open'),'native editing menu: '+field.tagName);
      fields.remove();
      const tabs=document.createElement('div');tabs.id='v2WorkspaceTabs';document.body.append(tabs);
      const tab=createV2WorkspaceTab('outside'),lookup=api.image_folder,late=Promise.withResolvers();
      api.image_folder=()=>late.promise;
      folderMenu(tab.label);ok(open.disabled,'unknown folder never opens root');
      folderMenu(folderChip('甲'));late.resolve('过期');await tick();
      ok(label.textContent==='甲'&&$('locateFolderImage').hidden,'late folder lookup does not retarget next menu');
      api.image_folder=async id=>id==='outside'?'甲/分镜':'';
      folderMenu(tab.label);await Promise.resolve();open.click();
      ok(equal(calls.at(-1),['open','甲/分镜']),'task outside current page resolves its own subfolder');
      api.image_folder=lookup;v2WorkspaceNodes.delete('outside');tabs.remove();
      workflow=clone(window.__newDraftCase.project);workflowActive=true;
      const first=workflow.scenes[0];first.image_id='c';
      workflow.scenes.push({...first,id:'next',image_id:'b'});workflow.active='next';
      await refreshWorkflowPreviews(true);
      openFolderAt($('workflowFolder'),workflow.folder);
      await locateAt($('previousImage'),'c');
      workflow=null;workflowActive=false;
    }
    for(const [event,node] of [[new Event('scroll'),$('gallery')],[new WheelEvent('wheel'),$('imageStage')],[new Event('resize'),window],[new MouseEvent('click',{bubbles:true}),document.body]]){
      folderMenu(folderChip('甲'));node.dispatchEvent(event);
      ok(!$('galleryFolderMenu').matches(':popover-open'),'dismiss folder menu on '+event.type);
    }
    folderMenu($('previewFolderBtn'));selected=allImages[2];syncPreviewFolder();
    ok(!$('galleryFolderMenu').matches(':popover-open'),'image switch dismisses folder menu');
    selected=allImages[0];syncPreviewFolder();
    {
      const one=new File(['png'],'one.png'),json=new File(['{}'],'ONE.JSON');
      const [pair]=droppedGalleryImages([json,one]);
      ok(pair.file===one&&pair.sidecar===json&&!droppedGalleryImages([one])[0].sidecar,'pair explicit same-name JSON only');
      for(const files of [[json],[one,one,json],[one,json,json]]){
        let rejected=false;
        try{droppedGalleryImages(files);}catch(error){rejected=error.message.includes('无法唯一匹配');}
        ok(rejected,'reject ambiguous or orphan JSON before importing');
      }
    }
    openGalleryBrowse('folder');
    ok(!$('galleryBrowseList').querySelector('.folder-row-actions')&&$('galleryFolderTools').hidden,'default browser has zero management controls');
    ok(getComputedStyle($('galleryBrowseList')).gridTemplateColumns.split(' ').length===2,'default folder browser compact two columns');
    ok($('galleryBrowseList').textContent.includes('0 张 · 空'),'empty folders identified without noise');
    openFolderAt($('galleryBrowseList').firstChild.firstChild,'');
    folderMenu($('galleryBrowseList').firstChild);escapeDelete();
    ok(!$('galleryFolderMenu').matches(':popover-open')&&$('galleryBrowseDialog').open,'first Escape dismisses only folder menu');
    $('galleryBrowseManage').click();
    ok(galleryBrowseManaging&&$('galleryBrowseManage').textContent==='完成'&&!$('galleryFolderTools').hidden,'management explicitly enabled');
    ok($('galleryBrowseList').querySelector('.folder-row-actions').textContent.includes('设为存入目录'),'management keeps inline archive/open actions');
    ok(['置顶','重命名','合并到…','删除分类'].every(label=>$('galleryBrowseList').textContent.includes(label)),'all folder management capabilities retained');
    openFolderAt($('galleryBrowseList').querySelector('.folder-row-actions'),'');
    ok(countCalls('cleanup-json')===0,'opening management never cleans files');
    await $('cleanupImageSidecars').onclick();
    ok(countCalls('cleanup-json')===1&&!folderOperationBusy&&calls.some(c=>c[0]==='toast'&&c[1].includes('补写 PNG 1 张')&&
      c[1].includes('900 字节')&&c[1].includes('内容不一致')),'cleanup reports verified counts and skipped reason');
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
    ok(!filterReset.disabled&&opacity(filterReset)==='1'&&getComputedStyle(filterReset).pointerEvents!=='none','active filter reveals reset');
    await resetGalleryFilters();
    ok(galleryFolder===null&&archiveFolder==='甲','clear filters does not change archive destination');

    await seed();$('moveImageBtn').click();
    ok($('moveDialog').open&&$('moveDialog').querySelectorAll('input').length===1&&!$('moveDialog').querySelector('select,input[type="checkbox"]'),'one-input move dialog');
    ok($('moveFolderMatches').querySelectorAll('button').length===folderNames.length,'all folders available, not truncated to first eight');
    ok(getComputedStyle($('moveFolderMatches')).gridTemplateColumns.split(' ').length===2,'move target grid uses two columns');
    openFolderAt(moveButton('乙').firstChild,'乙');
    ok($('moveDialog').open&&!countCalls('move'),'move dialog right-click never moves the photo');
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

    {
      await seed();batchSelecting=true;batchSelection=new Set(['a','b']);renderGallery();
      const before=countCalls('move'),drag=dragStart('a'),chip=folderChip('乙');
      chip.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:drag}));
      ok(chip.checkVisibility()&&chip.classList.contains('folder-drop-hover'),'physical folder chip remains a visible drop target during batch drag');
      await drop(chip,drag);
      ok(countCalls('move')===before+1&&equal(calls.filter(c=>c[0]==='move').at(-1).slice(1),[['a','b'],'乙',true])&&
        !batchSelection.size&&!galleryDrag&&galleryFolder===null&&archiveFolder==='甲','drop on chip moves exact batch once without switching browse or archive');
      ok(selected.folder==='乙'&&$('previewFolderBtn').textContent.includes('乙'),'folder badge follows selected photo after a move');
      ok(folderJump('a').textContent==='📁 乙'&&folderJump('a').hidden,'moved card updates its folder even while hidden for batch selection');
      await drop(folderChip('甲'),new DataTransfer());
      ok(countCalls('move')===before+1,'external drop cannot move images via a folder chip');
    }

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
    ok(target===imageButton('c')&&images.every(im=>imageButton(im.id).draggable),'reorder retains nodes and releases native drag handles');
    transfer=dragStart('a');await drop(imageButton('b'),transfer);
    ok(countCalls('reorder')===orderBefore+2&&equal(images.map(im=>im.id),['a','b','c'])&&imageButton('a').draggable,'next drag works immediately after saving order');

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
    openFolderAt(childRow.querySelector('span'),'角色1/变种');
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
    advancedPromptsEnabled=true;renderAdvancedPrompts();renderSendFilter();bindSendFilterControls();bindReferenceFilterControls();
    const assertFilterFits=()=>{
      const bar=document.querySelector('.topbar'),dialog=$('sendFilterDialog');
      ok(bar.scrollWidth<=bar.clientWidth&&document.documentElement.scrollWidth<=innerWidth,'topbar and document fit at '+innerWidth);
      ok(dialog.open&&dialog.clientWidth>0&&dialog.scrollWidth<=dialog.clientWidth,'open filter dialog has zero horizontal overflow at '+innerWidth);
      ok(document.querySelector('.topbar-left').getBoundingClientRect().right<=document.querySelector('.top-actions').getBoundingClientRect().left,'topbar groups do not overlap');
      ok(getComputedStyle(dialog).color!==getComputedStyle(dialog).backgroundColor,'filter dialog text contrasts with background');
    };
    api.preview_send_filter=async(context,current,rules)=>{calls.push(['filter-preview',clone(rules)]);return {context:filterOutboundContext(context,rules),draft:current};};
    advancedPromptsEnabled=false;renderAdvancedPrompts();
    $('topSendFilterToggle').click();await sendFilterWrite;
    ok(!sendFilter.enabled&&!effectiveSendFilter().enabled&&$('topSendFilterSettingsBtn').hidden&&saved.at(-1).enabled===false,'top filter disables and persists independently of advanced prompts');
    $('topSendFilterToggle').click();await sendFilterWrite;
    ok(sendFilter.enabled&&effectiveSendFilter().enabled&&!$('topSendFilterSettingsBtn').hidden&&saved.at(-1).enabled===true,'top filter enables and persists independently of advanced prompts');
    $('topSendFilterSettingsBtn').click();await settle();assertFilterFits();
    ok(['sendFilterBox','characterSendFilterBox','sendFilterAIHub','sendFilterPresets','sendFilterMinorProtection','sendFilterPreview','characterSendFilterList','characterRulePositive','characterRuleNegative','characterSendFilterPreview'].every(id=>$('sendFilterDialog').contains($(id))),'complete legacy filter controls moved into one top dialog');
    ok(!document.querySelector('.editor #sendFilterBox')&&!document.querySelector('.editor #characterSendFilterBox'),'filter panels occupy no editor space');
    ok($('topSendFilterSettingsBtn').getAttribute('aria-expanded')==='true','filter settings entry reports open state');
    await checkPanelLanguages(ok,$('sendFilterDialog'),[$('sendFilterArtistRefs').parentElement,$('sendFilterStripStyleChars').parentElement]);
    for(const [id,key] of [['sendFilterArtistRefs','filter_artist_references'],['sendFilterStripStyleChars','strip_style_reference_characters']]){
      ok($(id).checked&&$(id).checkVisibility(),id+' enabled for old preferences');
      const label=$(id).parentElement;
      ok($(id).offsetWidth>=16&&label.scrollWidth<=label.clientWidth&&label.scrollHeight<=label.clientHeight,
        id+' checkbox and full label fit');
      $(id).click();await sendFilterWrite;
      ok(saved.at(-1)[key]===false&&!effectiveSendFilter()[key],id+' persists off immediately');
      $(id).click();await sendFilterWrite;
      ok(saved.at(-1)[key]===true&&effectiveSendFilter()[key],id+' persists on immediately');
    }
    $('sendFilterBox').open=true;
    const preset=term=>[...$('sendFilterPresetGroups').querySelectorAll('input')].find(input=>input.dataset.preset===term);
    ok($('sendFilterPresets').open&&$('sendFilterPresetGroups').querySelectorAll('input').length>=30,'preset panel expanded with grouped safety terms');
    preset('child').click();await sendFilterWrite;
    ok(sendFilter.scene_positive.includes('child')&&sendFilter.character_positive.includes('child')&&!sendFilter.scene_negative.includes('child'),'one click immediately writes default positive regions');
    ok(sendFilter.scene_positive.includes('2::red hair ribbon::')&&saved.at(-1).scene_positive===sendFilter.scene_positive,'custom weighted rule preserved and panel change persisted');
    preset('child').click();await sendFilterWrite;
    ok(!sendFilter.scene_positive.includes('child')&&sendFilter.scene_positive.includes('custom scene'),'uncheck removes only selected preset');
    $('sendFilterPresetAll').click();await sendFilterWrite;
    ok([...$('sendFilterPresetGroups').querySelectorAll('input')].every(input=>input.checked),'select all checks every preset');
    const full=sendFilter.scene_positive;$('sendFilterPresetAll').click();await sendFilterWrite;
    ok(sendFilter.scene_positive===full,'select all repeated does not duplicate');
    $('sendFilterPresetNone').click();await sendFilterWrite;
    ok(!preset('child').checked&&sendFilter.scene_positive==='custom scene, 2::red hair ribbon::'&&sendFilter.character_positive==='custom character','clear all retains custom text and weights');
    {
      const initial=saved.length,field=$('sendFilterScenePositive');
      for(const value of ['co','cool','cool color']){
        field.value=value;field.dispatchEvent(new Event('input'));
        ok(effectiveSendFilter().scene_positive===value,'pending rule immediately active in outbound settings: '+value);
      }
      await settle();ok(saved.length===initial,'typing does not write intermediate filter settings');
      const sequence=galleryCacheAPI({continuous_create:async()=>saved.at(-1).scene_positive});
      ok(await sequence.continuous_create()==='cool color'&&saved.length===initial+1,'sequence planning flushes the final rule once');
      field.value='switch';field.dispatchEvent(new Event('input'));
      await flushPendingImageDraft();
      ok(saved.length===initial+2&&saved.at(-1).scene_positive==='switch','workspace switch drains pending filter without dirty draft');
      field.value='close';field.dispatchEvent(new Event('input'));$('sendFilterDialogClose').click();
      await settle();
      ok(saved.length===initial+3&&saved.at(-1).scene_positive==='close','closing dialog flushes rule before debounce');
      $('topSendFilterSettingsBtn').click();
    }
    $('sendFilterScenePositive').value='custom scene, 2::CHILD::';$('sendFilterScenePositive').dispatchEvent(new Event('input',{bubbles:true}));
    ok(preset('child').indeterminate&&!preset('child').checked,'partial regional selection is visibly mixed');
    $('sendFilterCharacterPositive').value='custom character, child';$('sendFilterCharacterPositive').dispatchEvent(new Event('input',{bubbles:true}));
    ok(preset('child').checked&&!preset('child').indeterminate,'manual input reflects normalized weighted preset in both regions');
    $('sendFilterCharacterPositive').value='custom character';$('sendFilterCharacterPositive').dispatchEvent(new Event('input',{bubbles:true}));
    ok(preset('child').indeterminate,'manual deletion updates checkbox immediately');
    $('sendFilterPresetTarget').value='scene_negative';$('sendFilterPresetTarget').dispatchEvent(new Event('change'));preset('schoolgirl').click();await sendFilterWrite;
    ok(sendFilter.scene_negative.includes('schoolgirl')&&!sendFilter.character_negative.includes('schoolgirl'),'single-region target is explicit');
    $('sendFilterPresetTarget').value='all';$('sendFilterPresetTarget').dispatchEvent(new Event('change'));$('sendFilterPresetAll').click();await sendFilterWrite;
    ok(Object.values(SEND_FILTER_FIELDS).every(key=>sendFilter[key].includes('loli')),'all-region target writes four fields');
    const persisted=clone(saved.at(-1));sendFilter={...persisted,scene_positive:''};renderSendFilter();sendFilter=clone(persisted);renderSendFilter();
    ok(preset('child').checked,'saved rules rebuild preset state on reopen');
    $('sendFilterMinorProtection').click();await sendFilterWrite;
    ok(saved.at(-1).minor_protection===false,'compliance toggle persisted independently');
    $('sendFilterMinorProtection').click();await sendFilterWrite;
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
    ok($('sendFilterPreviewContent').textContent.includes('跨四区合并过滤'),'AI edit preview indicates global reference filtering');
    $('sendFilterPreviewTarget').value='references';await showSendFilterPreview();
    ok($('sendFilterPreviewContent').textContent.includes('可先将任意画师串'),'empty reference preview gives next action');
    $('sendFilterPreviewTarget').value='context';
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
    const previousSeqTab=$('leftSidebar').dataset.tab,seqHidden=document.body.classList.contains('ai-hidden');
    $('leftSidebar').dataset.tab='chat';document.body.classList.remove('ai-hidden');
    $('continuousOpen').click();
    await sequenceActiveView('continuous').loaded;
    ok(!$('continuousPanel').hidden&&$('novelGenPanel').hidden,'clicking continuous opens continuous panel only');
    ok($('continuousNext').textContent.includes('开头'),'continuous first action is explained');
    $('continuousCountRange').value='37';$('continuousCountRange').dispatchEvent(new Event('input',{bubbles:true}));
    ok($('continuousCount').value==='37'&&continuousConfig().count===37,'continuous custom range updates count up to 50');
    $('continuousCount').value='50';$('continuousCount').dispatchEvent(new Event('input',{bubbles:true}));
    ok($('continuousCountRange').value==='50'&&continuousConfig().count===50,'continuous custom count supports 50 max');
    ok($('reverseResearchOpen').parentElement===$('continuousOpen').parentElement,'research has its own launcher');
    $('continuousAutoCount').click();
    ok(continuousConfig().auto_count&&$('continuousCount').disabled,'continuous AI count is opt-in');
    $('continuousAutoCount').click();
    ok(!('auto_count' in continuousConfig())&&continuousConfig().count===50,'switching back keeps manual continuous count');
    $('continuousOpening').value='起点草稿';
    $('novelGenOpen').click();
    await sequenceActiveView('novel').loaded;
    ok(!$('novelGenPanel').hidden&&$('continuousPanel').hidden,'clicking novel opens novel panel and collapses continuous without losing draft');
    ok($('novelNext').textContent.includes('粘贴小说'),'novel first action is explained');
    $('novelText').value='夜色降临，主角推开古旧的图书馆大门，发现一盏悬浮的蓝灯。';
    $('novelText').dispatchEvent(new Event('input',{bubbles:true}));
    ok($('novelTextCount').textContent.includes('28'),'novel textarea updates character count live');
    $('novelCount').value='1';$('novelCount').dispatchEvent(new Event('change',{bubbles:true}));
    ok($('novelCountRange').value==='1'&&sequenceReadConfig('novel').count===1,'novel count allows 1 frame');
    $('novelAutoCount').click();
    ok(sequenceReadConfig('novel').auto_count&&$('novelCount').disabled,'novel AI count is opt-in');
    $('novelAutoCount').click();
    ok(!('auto_count' in sequenceReadConfig('novel'))&&sequenceReadConfig('novel').count===1,'manual novel count restored');
    $('novelCount').value='80';$('novelCount').dispatchEvent(new Event('change',{bubbles:true}));
    ok($('novelCount').value==='50'&&$('novelCountRange').value==='50','novel custom count clamps cleanly to 50 max');
    ok($('novelBaseSource').textContent.length>0,'novel panel clearly indicates current image attachment status');
    $('continuousOpen').click();
    ok($('continuousOpening').value==='起点草稿','switching panels preserves continuous draft text');
    setContinuousPanelVisible(false);
    ok($('continuousPanel').hidden&&$('novelGenPanel').hidden,'closing collapses both sequence panels');

    if(previousSeqTab===undefined)delete $('leftSidebar').dataset.tab;
    else $('leftSidebar').dataset.tab=previousSeqTab;
    document.body.classList.toggle('ai-hidden',seqHidden);

    // 2.0.63: Drag saved artist style card/preview image directly to right viewer/gallery.
    const artistImports=[],artistThumb=allImages[0].thumb;
    api.artist_styles=async ()=>[
      {id:'a1'.padEnd(24,'0'),name:'星夜收藏',text:'artist:star',category:'v5_artist',section_known:true,has_example:true,thumb:artistThumb,prompt_data:{positive:'artist:star',negative:'lowres',characters:[{name:'甲',positive:'scarf',negative:'gloves'}]}},
      {id:'a2'.padEnd(24,'0'),name:'无例图条目',text:'artist:none',category:'v5_artist',section_known:true,has_example:false,thumb:null,prompt_data:null},
    ];
    api.artist_categories=async ()=>[{id:'v5_artist',label:'V5 画师'}];
    api.artist_style_example=async ()=>artistThumb;
    api.artist_style_import_to_gallery=async (sid,folder=null)=>{artistImports.push({sid,folder});return {id:'a',title:'星夜收藏',folder:folder||'',existed:false};};
    api.load_image_draft=async ()=>ensurePromptCores({model:'nai-diffusion-5-full',positive:'artist:star',negative:'lowres',characters:[]});
    bindArtistStyles();await loadArtistStyles(false);showArtistPanel(false);
    {
      const toggle=$('artistAiImageToggle'),saved=[];
      api.save_artist_ai_image=async on=>{saved.push(on);return on;};
      ok(artistIncludeExampleForAI()&&toggle.getAttribute('aria-checked')==='true','artist examples default to on');
      for(const on of [false,true]){
        await toggle.onclick();
        ok(artistIncludeExampleForAI()===on&&toggle.getAttribute('aria-checked')===String(on)&&
          toggle.textContent==='AI 附例图 · '+(on?'开':'关')&&!toggle.disabled,'saved artist example toggle '+on);
      }
      ok(equal(saved,[false,true]),'artist example setting saved exactly once per click');
    }
    const dragCard=$('artistList').querySelector('.artist-card[data-id="'+'a1'.padEnd(24,'0')+'"]');
    const noImgCard=$('artistList').querySelector('.artist-card[data-id="'+'a2'.padEnd(24,'0')+'"]');
    ok(dragCard.draggable&&noImgCard.draggable,'both image and text-only artist cards can be dragged to the assistant');
    const viewer=document.querySelector('section.viewer');
    const textDrag=new DataTransfer();
    noImgCard.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:textDrag}));
    await drop(viewer,textDrag);
    ok(!viewer.classList.contains('artist-drop-ready')&&!artistImports.length,'text-only artist never enters the gallery importer');
    noImgCard.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:textDrag}));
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
    ok(!contextAt(inline),'folder inline rename retains native context menu');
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
    {
      const originalFilter=filterOutboundCharacter,previews=countCalls('filter-preview'),previewText=$('characterSendFilterPreview').textContent;
      const timeout=window.setTimeout;
      let filterCalls=0,previewTimers=0,characterClones=0;
      draft.characters.toJSON=function(){characterClones++;return this.slice();};
      window.setTimeout=(fn,...args)=>{
        if(fn===showSendFilterPreview||fn===renderCharacterSendFilterPreview)previewTimers++;
        return timeout(fn,...args);
      };
      filterOutboundCharacter=(...args)=>{filterCalls++;return originalFilter(...args);};
      $('characterSendFilterBox').open=true;$('sendFilterPreview').open=true;
      renderCharacterSendFilter();renderHooks.at(-1)();await showSendFilterPreview();
      await settle();
      ok(!previewTimers&&!characterClones&&!filterCalls&&countCalls('filter-preview')===previews&&$('characterSendFilterPreview').textContent===previewText,'closed dialog never clones or filters characters or builds an RPC preview despite expanded details');
      $('characterSendFilterBox').open=false;$('sendFilterPreview').open=false;$('topSendFilterSettingsBtn').click();
      renderHooks.at(-1)();renderCharacterSendFilter();
      await settle();window.setTimeout=timeout;
      ok(!previewTimers&&!characterClones&&!filterCalls&&countCalls('filter-preview')===previews,'collapsed sections do not rebuild full previews');
      delete draft.characters.toJSON;
      $('characterSendFilterBox').open=true;renderCharacterSendFilter();renderCharacterSendFilter();
      await new Promise(resolve=>setTimeout(resolve,120));
      ok(filterCalls===draft.characters.length,'expanded character preview coalesces to one pass');
      filterOutboundCharacter=originalFilter;
    }
    assertFilterFits();
    ok($('characterSendFilterSummary').textContent.includes('2 位')&&$('characterSendFilterSummary').textContent.includes('private alias'),'summary names current role and all created roles');
    ok($('characterSendFilterList').children.length===2,'all created roles listed in local filter panel');
    const beforeSlotEdits=saved.length;
    $('characterRulePositive').value='private tag, private core, private block';$('characterRulePositive').dispatchEvent(new Event('input'));
    $('characterRuleNegative').value='private neg';$('characterRuleNegative').dispatchEvent(new Event('input'));await sendFilterWrite;
    ok(saved.length===beforeSlotEdits+1&&saved.at(-1).character_rules['1'].negative==='private neg','both slot sides share a single debounced settings write');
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
    const swapped=planChatReplacement({...returned,characters:[{...returned.characters[0],name:'殇',positive:'run'},
      {...returned.characters[1],name:'private alias',positive:'smile'}]},draft,null,effectiveSendFilter()).draft;
    ok(swapped.characters[0].name==='private alias'&&swapped.characters[0].positive.includes('smile')&&
      swapped.characters[0].core.positive==='1.5::private core::'&&swapped.characters[1].positive==='run',
      'swapped unique names restore protected fields only to their original owners');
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
      const duplicates=planChatReplacement({positive:'scene',negative:'',characters:names.map((_,i)=>({
        name:'角色 1',positive:'pose '+i,negative:''}))},original,null,localRules).draft.characters;
      ok(duplicates.every((c,i)=>c.name===names[i]&&c.positive.includes('pose '+i)&&c.positive.includes('private body '+i)),
        'idless duplicate aliases retain slot-specific names and filtered weights');
      const additions=mapOutboundCharacters([9,5].map(id=>({id,name:'New '+id,positive:'wave',negative:''})),original.characters);
      ok(equal(additions.map(c=>[c.id,c.name,c.source_index]),[[1,'New 9',null],[2,'New 5',null]]),'sparse additions preserve reply order');
      let forgedRejected=false;try{mapOutboundCharacters([{id:1,name:'角色 3',source_index:99,positive:'wave',negative:''}],original.characters);}catch(error){forgedRejected=error.message.includes('人物对应');}
      ok(forgedRejected,'invalid server source_index cannot borrow protected fields');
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
    $('characterFilterPositive').value='private alias, global term';$('characterFilterPositive').dispatchEvent(new Event('input'));
    ok($('sendFilterCharacterPositive').value===sendFilter.character_positive,'role global rule editor synchronizes scene editor');
    $('sendFilterCharacterNegative').value='global negative';$('sendFilterCharacterNegative').dispatchEvent(new Event('input'));
    ok($('characterFilterNegative').value==='global negative','scene global rule editor synchronizes role editor');
    $('characterSendFilterEnabled').click();await sendFilterWrite;
    ok(!sendFilter.enabled&&!$('sendFilterEnabled').checked&&equal(filterOutboundDraft(draft,effectiveSendFilter()),draft),'role switch disables filtering everywhere without mutating draft');
    $('sendFilterEnabled').click();await sendFilterWrite;
    ok($('characterSendFilterEnabled').checked,'scene enabled switch updates role switch');
    $('topSendFilterSettingsBtn').click();
    $('characterSendFilterMinorProtection').click();await sendFilterWrite;
    ok($('sendFilterMinorProtection').checked&&saved.at(-1).minor_protection,'role protection switch persists and syncs scene');
    $('sendFilterMinorProtection').click();await sendFilterWrite;ok(!$('characterSendFilterMinorProtection').checked,'scene protection switch syncs back');
    $('characterFilterPresetTarget').value='positive';$('characterFilterPresetTarget').dispatchEvent(new Event('change'));
    const rolePreset=[...$('characterFilterPresets').querySelectorAll('input')].find(input=>input.dataset.preset==='child');rolePreset.click();await sendFilterWrite;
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
    resultRow.querySelectorAll('button')[1].click();await settle();await sendFilterWrite;
    ok(sendFilter.character_negative==='fixture age'&&!sendFilter.scene_positive,'selected target goes to global filter only');
    $('promptReviewAutoFill').click();$('promptReviewAutoFillTarget').value='global';await $('promptReviewAutoFillTarget').onchange();
    $('promptReviewRun').click();await settle();await sendFilterWrite;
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
    {
      const savedBatch=imageOrganizeBatch,toggle=$('viewerNamingToggle');
      imageOrganizeBatch={running:true,done:2,total:5,message:'正在整理'};
      syncViewerNamingProgress();
      ok(toggle.classList.contains('is-running')&&toggle.textContent==='2/5'&&$('viewerNamingDrawer').hidden,'collapsed naming shows live progress without opening');
      imageOrganizeBatch=savedBatch;syncViewerNamingProgress();
      ok(!toggle.classList.contains('is-running')&&toggle.textContent==='命名/整理','naming trigger returns to idle');
    }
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
    ok($('galleryThumbSize').value==='144','legacy small thumbnails start larger');
    $('galleryThumbSize').value='120';$('galleryThumbSize').oninput();
    ok($('galleryThumbSize').closest('.viewer').style.getPropertyValue('--gallery-thumb-size')==='120px'&&$('galleryThumbSizeLabel').textContent==='120px','thumbnail zoom slider resizes thumbnails and readout live');
    const divNode=$('galleryDivider'),viewerNode=divNode.closest('.viewer'),startThumb=parseInt($('galleryThumbSize').value,10);
    const startH=parseInt(viewerNode.style.getPropertyValue('--gallery-pane-height'),10),divRect=divNode.getBoundingClientRect();
    divNode.dispatchEvent(new PointerEvent('pointerdown',{button:0,clientY:divRect.top,pointerId:1,bubbles:true}));
    divNode.dispatchEvent(new PointerEvent('pointermove',{button:0,clientY:divRect.top-80,pointerId:1,bubbles:true}));
    ok(parseInt(viewerNode.style.getPropertyValue('--gallery-pane-height'),10)===startH,'gallery divider coalesces pointer moves until paint or release');
    divNode.dispatchEvent(new PointerEvent('pointerup',{button:0,clientY:divRect.top-80,pointerId:1,bubbles:true}));
    await settle();
    const grownH=parseInt(viewerNode.style.getPropertyValue('--gallery-pane-height'),10),grownThumb=parseInt($('galleryThumbSize').value,10);
    ok(grownH>startH&&grownThumb>startThumb&&viewerNode.scrollHeight<=viewerNode.clientHeight+2,'dragging gallery divider up grows both gallery pane height and gallery thumbnails without viewer overflow');
    divNode.ondblclick();await settle();
    ok(parseInt($('galleryThumbSize').value,10)===144,'double click divider resets height and thumbnail zoom');
    ok($('galleryQuickFilters').getBoundingClientRect().height>20&&$('galleryCharacterBrowse').getBoundingClientRect().width>40,'gallery category filter row visible with positive geometry');

    bindReversePrompt();await bindContinuousGeneration();bindAIAutoGeneration(false);
    if(typeof bindUITidy==='function')bindUITidy();
    if(typeof bindV2AIComposer==='function')bindV2AIComposer();
    if(typeof bindUITidy==='function')bindUITidy();
    api.post_gen_review_settings=async()=>({enabled:false,mode:'suggest',max_retries:1,compare_previous:true});
    await bindPostGenReview();
    ok(!!document.querySelector('#chatPanel .v2-ai-composer'),'ui-tidy and v2-ai-composer startup order never throws null querySelector or insertBefore');

    bindAppGuide();
    const topbar=document.querySelector('.topbar');
    ok(!!$('appGuideBtn')&&topbar.scrollWidth<=topbar.clientWidth+1,'topbar fits app guide button without horizontal overflow at '+innerWidth);
    $('appGuideBtn').click();
    ok(!$('appGuidePopover').hidden&&$('appGuideBtn').getAttribute('aria-expanded')==='true'&&!document.querySelector('dialog[open]'),'app guide opens seamlessly as non-modal popover');
    const firstGuides=[...$('appGuideList').querySelectorAll('.app-guide-card')].slice(0,7);
    ok(equal(APP_GUIDE_ITEMS.slice(0,7).map(item=>item.group),['left','left','mid','mid','mid','mid','left'])&&
      ['新手先看','不会写英文标签','矩形框选','最近用过的 16 张','三人横排','Ctrl+↑ / Ctrl+↓','继续剩余'].every((text,i)=>firstGuides[i].textContent.includes(text))&&
      firstGuides[2].querySelector('p strong')&&firstGuides[2].textContent.includes('导演工具')&&!firstGuides[2].textContent.includes('**'),
      'seven plain-language quick-start cards are first and render emphasis');
    ok($('conciseModeToggle').closest('label').title.includes('全套核心能力')&&
      [['preciseReferencePanel','全部暂停'],['characterCoordsPanel','左 B3、右 D3'],['artistRollPanel','🔒 必出'],['inpaintMaskDialog','按 H']].every(
        ([id,term])=>$(id).querySelector('.panel-plain-tip').textContent.includes(term)),'tips cover compact mode, reference, coords, artist roll and mask');
    const guideDraft76=JSON.stringify(draft),guideLayout76=document.body.className;
    $('appGuideStart').click();
    ok(!$('starterPane').hidden&&$('starterRoutes').children.length===8,'optional starter paths');
    document.querySelector('[data-start-route="first"]').click();
    const starterSubject=$('starterLab').querySelector('select');
    starterSubject.selectedIndex=1;starterSubject.dispatchEvent(new Event('change',{bubbles:true}));
    ok($('starterOutput').textContent.includes('sailboat')&&$('starterPane').scrollWidth<=$('starterPane').clientWidth+1,'offline prompt exercise fits without changing editor');
    $('starterSteps').children[0].click();
    ok($('accountBtn').classList.contains('starter-highlight')&&!$('accountDialog').open,'locates the account without clicking it');
    $('starterStepBack').click();
    ok(!document.querySelector('.starter-highlight')&&JSON.stringify(draft)===guideDraft76&&document.body.className===guideLayout76,'guide leaves workspace and draft intact');
    $('appGuideStart').click();
    $('studyContinuous').click();
    ok($('studyRounds').disabled&&$('studyBudget').disabled&&$('studyPatience').disabled&&!$('studyBatch').disabled&&$('studyPlanSummary').textContent.includes('无累计点数上限'),'continuous mode is explicit and still limits each round');
    $('studyFinite').click();
    ok(!$('studyRounds').disabled&&!$('studyBudget').disabled&&!$('studyPatience').disabled,'finite controls restored');
    $('studyRounds').value='20';$('studyBatch').value='4';$('studyBatch').dispatchEvent(new Event('input',{bubbles:true}));
    ok($('studyPlanSummary').textContent.includes('80 张')&&!$('studyPlanSummary').classList.contains('error')&&$('studyRounds').value==='20','multi-round plans can exceed 50 total images');
    ok(!$('studyAutoStart').closest('details')&&$('studyAutoStart').classList.contains('primary'),'auto start is exposed before manual analysis');
    $('studyRounds').value='4';$('studyBatch').value='1';$('studyBatch').dispatchEvent(new Event('input',{bubbles:true}));
    ok($('studyStrategy').value==='free'&&$('studyPlanSummary').textContent.includes('8 次'),'free mode uses one model call plus each score');
    $('studyStrategy').value='classic';$('studyStrategy').onchange();
    ok($('studyPlanSummary').textContent.includes('12 次')&&$('studyBudget').value==='100'&&$('studyPatience').value==='2','study estimate matches original defaults');
    $('studyStrategy').value='free';$('studyStrategy').onchange();
    $('appGuideSearch').value='并发';$('appGuideSearch').oninput();
    ok($('appGuideList').querySelectorAll('.app-guide-card').length>=1&&$('appGuideList').textContent.includes('并发'),'app guide search filters relevant human-readable cards');
    for(const [oldName,label] of [['换此画风','只换画风'],['保角全换','只留角色重画'],['换风清冲突','自动清旧冲突']]){
      for(const query of [oldName,label]){
        $('appGuideSearch').value=query;$('appGuideSearch').oninput();
        ok([...$('appGuideList').querySelectorAll('.app-guide-card')].some(card=>card.textContent.includes(label)),
          'old and new names find the current shortcut in guide: '+query);
      }
    }
    $('appGuideSearch').value='';$('appGuideSearch').oninput();
    document.querySelector('#appGuideTabs [data-guide-group="mid"]').click();
    const midTitles=[...$('appGuideList').querySelectorAll('.app-guide-card-head strong')].map(c=>c.textContent);
    ok(equal(midTitles,APP_GUIDE_ITEMS.filter(item=>item.group==='mid').map(item=>item.title)),'app guide tabs filter cards by region');
    ok(['5×5','Tag 联想','随机混搭'].every(term=>midTitles.some(title=>title.includes(term)))&&
       APP_GUIDE_ITEMS.some(item=>item.group==='right'&&['图生图','局部重绘','一键放大'].every(term=>(item.title+item.text).includes(term))),
       'guide covers both image tools and prompt editing');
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
    ok($('aiSettingsSummary').textContent.includes('技能 1'),'folded settings track enabled skills immediately');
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
    ok($('aiSettingsSummary').textContent.includes('技能 关'),'folded settings track skill removal');
    $('aiSkillClose').click();

    if(typeof bindPromptInspector==='function'&&!$('promptInspectorDialog'))bindPromptInspector();
    renderSendFilterBadges();
    ok($('sendFilterBadges').textContent.includes('过滤：')&&$('sendFilterAIHub').textContent.includes('额外 AI 审查')&&$('sendFilterAIHub').textContent.includes('拒图自动 AI 分析'),'filter bar shows visible toggle pills and both AI audit hubs without opening popup');
    sendFilter.enabled=true;renderSendFilter();$('topSendFilterSettingsBtn').click();$('sendFilterBox').open=true;
    ok(!!$('promptInspectorAIAuditBtn')&&$('sendFilterBox').scrollWidth<=$('sendFilterBox').clientWidth+1,'quick AI audit button injected and filter box has zero overflow at '+innerWidth);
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
    {
      const press=(target,key,extra={})=>target.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...extra}));
      for(const field of [$('imageSearch'),$('positive'),$('model')])press(field,'Delete');
      press(document.body,'Delete',{isComposing:true});press(document.body,'Delete',{keyCode:229});
      $('positive').dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
      press(document.body,'Delete');press(document.body,'a',{altKey:true});press($('positive'),'f',{ctrlKey:true});
      $('positive').dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
      ok(!armedDelete&&!galleryDeleteCalls&&!$('promptEditorDialog').open&&$('artistPanel').hidden,
        'Delete, Alt+A and Ctrl+F never interrupt text composition or delete a photo');
      const priorLocate=api.locate_image;let located;
      api.locate_image=id=>{located=id;};
      $('locateImageBtn').disabled=false;
      $('previewMoreBtn').click();$('locateImageBtn').click();
      ok(located===selected.id&&!$('previewMoreMenu').matches(':popover-open'),'more locates in Explorer and closes before dispatch');
      $('previewMoreBtn').click();$('copyImageFileBtn').click();await tick();
      ok(calls.findLast(c=>c[0]==='copy-file')[1]===selected.id&&!$('previewMoreMenu').matches(':popover-open'),'copy file from preview more');
      api.locate_image=priorLocate;
      $('editorMoreBtn').click();$('previewMoreBtn').click();
      ok(!$('editorMoreMenu').matches(':popover-open')&&$('previewMoreMenu').matches(':popover-open'),'only one menu at a time');
      $('continuousPanel').hidden=!$('continuousPanel').hidden;await tick();
      ok(!$('previewMoreMenu').matches(':popover-open'),'sequence panel mode change closes preview menu');
      $('continuousPanel').hidden=!$('continuousPanel').hidden;
    }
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
        if(route==='thumb')assertReveal(button,[button],'thumbnail delete '+compact);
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
      ok(replacement===redrawButton&&armedDelete.button===replacement,'incremental redraw preserves physical thumbnail delete owner '+compact);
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
    let workspacePrefs={left:.24,right:.40,core_open:false};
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
      '#continuousPanel','#novelGenPanel','#reverseCompareToggle','#reversePromptComparison',
      '#coreExportBtn','#aiPasteBtn','#promptEditorBtn','#saveFull','#workflowEditor','.core-inline:not(.core-locked)',
      '#preciseReferencePanel',
      '#exportBtn','#locateImageBtn','#promptAutoNameBtn','#inspectBtn',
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
    const checkReveals=()=>{
      for(const id of ['positive','negative','characterPositive','characterNegative']){
        const prompt=$(id).closest('.prompt');
        const tools=['.copy','.prompt-expand','.feature-help-mark'].map(selector=>prompt.querySelector(selector));
        assertVisibleTools($(id),tools,id+' prompt '+conciseModeEnabled);
      }
      const locked=$('lockstyleCorePositive'),unlocked=$('lockstyleCoreNegative');
      ok(shown(locked)&&locked.getAttribute('aria-pressed')==='true'&&opacity(locked)==='1','locked core remains fully visible outside focus');
      if(!conciseModeEnabled)assertVisibleTools(unlocked,[unlocked],'unlocked core');
      assertVisibleTools($('positive'),[$('saveBase')],'base save');
      assertVisibleTools($('characterName'),[$('saveCharacter'),$('removeCharacter')],'character actions');
      assertVisibleTools($('stepCostBtn'),[$('stepCostBtn'),$('refreshBalance')],'cost links');
    };
    checkReveals();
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
    checkReveals();
    const retained=['#leftSidebar','#leftDivider','#aiProvider','#chatModel','#chatInput','#chatStatus','#chatSend','#draftTitle',
      '#positive','#negative','#characterName','#characterPositive','#characterNegative','.parameter-drawer','#costPanel',
      '#generateBtn','#generationStatus','#imageStage','#gallery','#galleryDivider','#viewerNamingToggle',
      '#imageSearch','#favoriteFilter','#previewEditBtn','#reuseBtn'];
    for(const selector of retained)ok(shown(document.querySelector(selector)),'concise retains positive geometry '+selector);
    $('viewerNamingToggle').click();
    ok(['imageTitle','renameImageBtn','imageAITools','imageAIOrganizeBtn'].every(id=>shown($(id))&&$('viewerNamingDrawer').contains($(id)))&&
      $('imageAITools').contains($('imageAIToolsStatus')),
      'one click restores all naming tools in concise mode');
    await checkStudioLocales(ok,[$('viewerNamingDrawer'),document.querySelector('.viewer-heading'),$('viewerNamingToggle')],
      [$('viewerNamingToggle'),$('copyImageFileBtn'),$('copyGalleryImageFile')]);
    $('viewerNamingToggle').click();
    const inputRect=$('chatInput').getBoundingClientRect(),sendRect=$('chatSend').getBoundingClientRect();
    ok(inputRect.height>=112&&inputRect.height<=260&&sendRect.top>=inputRect.bottom&&sendRect.top-inputRect.bottom<=48&&sendRect.bottom<=innerHeight,'concise input stays comfortably bounded right above send button '+JSON.stringify({inputH:inputRect.height,gap:sendRect.top-inputRect.bottom,sendBottom:sendRect.bottom,innerHeight}));
    const panelRect=$('chatPanel').getBoundingClientRect(),composerRect=document.querySelector('.v2-ai-composer').getBoundingClientRect(),feedRect=$('concisePromptFeed').getBoundingClientRect();
    ok(panelRect.bottom-sendRect.bottom>=-1&&panelRect.bottom-sendRect.bottom<=24&&Math.abs(panelRect.bottom-composerRect.bottom)<=24,'concise composer docks with no dead bottom void '+JSON.stringify({void:panelRect.bottom-sendRect.bottom,composerBottom:composerRect.bottom,panelBottom:panelRect.bottom}));
    ok(feedRect.height>=96&&feedRect.bottom<=composerRect.top&&getComputedStyle($('concisePromptList')).overflowY==='auto','feed owns the flexible middle and scrolls independently');
    ok($('chatPanel').scrollWidth<=$('chatPanel').clientWidth+1,'concise composer has no horizontal overflow or inherited negative margins');
    const columns=['#leftSidebar','.editor','.viewer'].map(selector=>document.querySelector(selector).getBoundingClientRect());
    ok(columns[0].right<=columns[1].left&&columns[1].right<=columns[2].left&&columns[2].right<=innerWidth,'concise preserves three non-overlapping columns');
    {
      const fits=node=>node.scrollWidth<=node.clientWidth;
      const row=(host,ids)=>{
        const buttons=ids.map($),top=buttons[0].getBoundingClientRect().top;
        ok(fits(host)&&buttons.every(b=>shown(b)&&fits(b)&&Math.abs(b.getBoundingClientRect().top-top)<1),
          'concise single-line tools '+ids.join('/')+' @'+innerWidth+' '+JSON.stringify(buttons.map(b=>[b.id,b.clientWidth,b.scrollWidth,b.offsetTop])));
      };
      const launch=$('continuousOpen').parentElement;
      row(launch,['continuousOpen','novelGenOpen','reverseResearchOpen']);
      ok(launch.offsetHeight<=28&&launch.getAttribute('aria-label')==='创作扩展','concise creation shortcuts occupy one pill row');
      for(const mode of ['continuous','novel']){
        const meta=sequenceMeta(mode),panel=$(meta.panelId),trigger=$(meta.openId);
        trigger.click();await sequenceActiveView(mode).loaded;
        ok(shown(panel)&&fits(panel)&&fits($('chatPanel'))&&shown($(meta.planId))&&!shown($('chatInput'))&&
          !sequenceActiveView(mode).dirty&&trigger.getAttribute('aria-expanded')==='true',
          'concise interactive '+mode+' panel fits '+panel.clientWidth+'/'+panel.scrollWidth);
        (mode==='continuous'?trigger:$(meta.closeId)).click();
        ok(!shown(panel)&&shown($('chatInput'))&&$('chatInput').value==='保留此输入','close concise '+mode+' and keep composer');
      }
      await $('reverseResearchOpen').onclick();
      ok($('reverseResearchDialog').open&&shown($('studyClose'))&&fits($('reverseResearchDialog')),'concise research opens its full modal');
      $('studyClose').click();await settle();
      ok(!$('reverseResearchDialog').open&&shown($('chatInput')),'concise research closes back to writing');
      const editorBar=document.querySelector('.editor-quickbar');
      row(editorBar,['artistQuickBtn','preciseReferenceQuickBtn','imageEditQuickBtn','newDraftBtn','editorMoreBtn']);
      ok(editorBar.clientHeight<=42&&$('conciseModeToggle').closest('label').title.includes('导演工具'),'concise editor is one row with documented capabilities');
      $('editorMoreBtn').click();
      ok(['promptAutocompleteToggle','newCopyDraftBtn','promptPasteBtn','copyAll','promptEditorBtn','coreExportBtn']
        .every(id=>shown($(id))&&$('editorMoreMenu').contains($(id))),'concise full tools reachable through more');
      $('editorMoreBtn').click();
      const recent=api.recent_precise_references;api.recent_precise_references=async()=>[];
      $('preciseReferenceQuickBtn').click();await settle();
      ok(shown($('preciseReferencePanel'))&&fits($('preciseReferencePanel'))&&shown($('preciseReferenceImport')),'concise precise references open without overflow');
      $('preciseReferenceBack').click();api.recent_precise_references=recent;
      const source=api.image_edit_source,quote=api.quote_director_tool;
      api.image_edit_source=async()=>({src:thumb,width:320,height:256});
      api.quote_director_tool=async()=>({known:false,input_width:320,input_height:256});
      $('imageEditQuickBtn').click();document.querySelector('[data-edit-mode=director]').click();await settle();
      ok(shown($('directorPanel'))&&fits($('imageEditPanel'))&&document.querySelectorAll('#directorTools [data-director-tool]').length===6,
        'concise edit opens all six director tools without overflow');
      document.querySelector('[data-edit-mode=generate]').click();
      api.image_edit_source=source;api.quote_director_tool=quote;
      $('characterCoordsToggle').click();
      ok(shown($('characterCoordsPanel'))&&fits($('characterCoordsPanel'))&&$('characterCoordsGrid').querySelectorAll('[data-cell]').length===25&&
         shown(document.querySelector('[data-cell=D3]')),'concise one-click 5×5 character placement');
      $('characterCoordsToggle').click();
      row(document.querySelector('.image-toolbar'),['reuseBtn','quickRegenBtn','previewEditBtn','galleryCollapseBtn','previewMoreBtn']);
      $('previewEditBtn').click();
      ok(['img2imgBtn','inpaintBtn','directorBtn','upscaleBtn'].every(id=>shown($(id))&&$('previewEditMenu').contains($(id))),'concise preview edit and upscale popover');
      $('previewEditBtn').click();
      const strip=$('galleryCharacterStrip'),before=folders;
      ok(shown(strip)&&strip.offsetHeight<=28&&strip.scrollHeight===strip.clientHeight,'concise character switcher in one row');
      folders=[{name:'',count:2}];renderCharacterStrip();
      ok(!shown(strip)&&strip.offsetHeight===0,'no folders, no empty strip or gap');
      folders=before;renderCharacterStrip();
      ok(shown(strip)&&panes.every(fits)&&document.documentElement.scrollWidth===innerWidth,'concise restored, zero horizontal overflow @'+innerWidth);
    }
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
    for(const target of [$('mainImage'),imageButton('b')]){
      folderMenu(target);
      const actions=[...$('galleryFolderMenu').querySelectorAll('[data-image-tool]')];
      ok(equal(actions.map(b=>b.dataset.imageTool),['img2img','infill','director','upscale'])&&
        [...actions,$('locateFolderImage'),$('setPreciseReferenceImage')].every(b=>shown(b)&&!b.disabled),
        'concise context menu has all six image actions '+target.id);
      closeGalleryFolderMenu();
    }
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
    api.ai_validate_prompt_budget=async()=>{throw new Error('unexpected token validation');};api.checkpoint=async()=>{};
    const reply={positive:'AI updated scene',negative:'AI updated negative',characters:[{id:1,name:'Alice',positive:'wave',negative:'blur'}]};
    const applied=await applyChatResult(reply,chatEditorStamp());
    ok(applied&&$('positive').value==='AI updated scene'&&$('negative').value==='AI updated negative'&&$('characterPositive').value==='wave','concise real AI apply renders scene and character prompts automatically');
    ok(draftWrites.at(-1).positive==='AI updated scene'&&JSON.stringify(draft.core)===coreDataBefore&&JSON.stringify(sendFilter)===filterBefore,'concise AI apply persists while retaining locked core and filters');
    bindConciseMode(false);
    {
      let commit;
      api.save_concise_mode=()=>new Promise(resolve=>{commit=resolve;});
      const pending=setConciseMode(true);
      ok(conciseModeEnabled&&$('conciseModeToggle').disabled&&$('conciseModeToggle').checked&&document.body.classList.contains('concise-mode-on')&&shown($('concisePromptFeed')),'concise visuals switch before database acknowledgement');
      commit(true);await pending;
      bindConciseMode(false);
    }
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
      else bar.dispatchEvent(new PointerEvent('pointerup',{pointerId:77,bubbles:true}));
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
        }else{
          ok(workspaceLayout.left===.24&&workspaceLayout.right===.40&&equal(workspacePrefs,workspaceLayout),'normal reset gives the image pane 40% and persists');
        }
        // The editor can be at its minimum at 1080px in either default layout.
        // Give both divider drags 24px of travel after checking the reset weights.
        Object.assign(activeWorkspaceLayout(),{left:.30,right:.30});renderWorkspaceLayout();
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
    api.ai_state=async()=>({active:'chatgpt',profiles:[connection],presets:window.__newDraftCase.aiPresets});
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
    {
      const optionsAPI=api.ai_model_options,saveSelection=api.save_ai_workspace;
      const confirmed=clone(aiWorkspaceProfile(currentAI())),confirmedOptions=clone(aiOptions);
      let optionReads=0;
      api.ai_model_options=async(...args)=>{optionReads++;return optionsAPI(...args);};
      invalidateModelOptions(currentAI());await loadAIModelOptions();await loadAIModelOptions();
      ok(optionReads===1,'same provider and model reuse reasoning capabilities');
      await modelOptionsFor('chatgpt','first','shared');await modelOptionsFor('chatgpt','second','shared');
      await modelOptionsFor('chatgpt','first','shared');
      ok(optionReads===3,'model capability cache isolates accounts');
      api.save_ai_workspace=async()=>{throw new Error('model selection rejected');};
      await chooseAPIModel('not-committed');
      ok(currentAIModel()===confirmed.model&&currentAIProfile().model===confirmed.model&&$('apiModelPicker').value===confirmed.model&&equal(aiOptions,confirmedOptions)&&equal(aiWorkspaceProfile(currentAI()),confirmed),'failed model save restores confirmed selection and options');
      api.save_ai_workspace=saveSelection;api.ai_model_options=async()=>{throw new Error('options unavailable');};
      await chooseAPIModel('no-options');
      ok(currentAIModel()===confirmed.model&&aiOptionsReady()&&equal(aiWorkspaceProfile(currentAI()),confirmed),'failed option read never commits speculative model');
      api.ai_model_options=optionsAPI;
    }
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
    $('sendFilterSceneNegative').value='concise edited rule';$('sendFilterSceneNegative').dispatchEvent(new Event('input'));await flushSendFilterWrites();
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
    api.quote_cost=async job=>({known:false,affordable:true,per_image:0,total:0,balance:1000,account:clone(autoAccount)});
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
    {
      bindChatDraftInput();
      const scope=aiAttachmentScope(),input=$('chatInput'),cards=$('aiReferenceCards'),before=clone(draft);
      const oldInput=input.value,oldOptions=aiOptions.image_input,oldCore=advancedPromptsEnabled,oldRun=runGenerationTask;
      const oldAsk=api.ai_ask,oldPending=api.ai_pending_attachment_ids,oldRemove=api.ai_remove_attachment;
      const oldPicker=api.ai_import_attachments,oldBytes=api.ai_import_attachment_bytes,oldReader=window.FileReader;
      const oldAliases=imageModelAliases,oldSnapshot=api.ai_auto_generation_snapshot;
      const loaded=[],released=[],requests=[],jobs=[],snapshots=[];
      const setInput=text=>{input.value=text;input.dispatchEvent(new Event('input',{bubbles:true}));};
      const stage=id=>updateAIAttachments(scope,()=>[photoFile(id)]);
      const selectMode=mode=>{const chooser=cards.querySelector('select');chooser.value=mode;chooser.onchange();};
      const apiReply={prompts:{positive:'dawn',negative:'mist',characters:[],core:{positive:'replace lock',negative:null}}};
      api.ai_ask=async(...args)=>{requests.push(args);return clone(apiReply);};
      api.ai_remove_attachment=async(id,...owner)=>released.push([id,...owner]);
      api.ai_pending_attachment_ids=async(...owner)=>equal(owner,scope.workspace)?['retry-info','ordinary']:[];
      api.ai_import_attachment_bytes=async(name,data,...owner)=>{loaded.push([name,data,...owner]);return photoFile(name);};
      api.ai_import_attachments=async(...owner)=>{loaded.push(['picker',...owner]);return [photoFile('picker')];};
      window.FileReader=class{readAsDataURL(){this.result=thumb;this.onload();}};
      const transfer=new DataTransfer();
      transfer.items.add(new File(['pixels'],'fixture.png',{type:'image/png'}));
      setInput('keep draft');aiOptions.image_input=false;
      for(const type of ['drop','paste','picker']){
        if(type==='picker')await $('conciseAttach').onclick();
        else{
          const e=type==='drop'?new DragEvent(type,{dataTransfer:transfer,cancelable:true,bubbles:true})
                               :new ClipboardEvent(type,{clipboardData:transfer,cancelable:true,bubbles:true});
          input.dispatchEvent(e);await settle();ok(e.defaultPrevented,type+' intercepted in AI composer');
        }
        ok(equal(loaded.at(-1).slice(-3),scope.workspace)&&aiAttachments.length===1&&shown(cards)&&!shown($('aiAttachments')),
          type+' exposes one compact image card in its captured scope');
        ok(input.value==='keep draft'&&equal(draft,before)&&!requests.length&&cards.querySelector('select').value==='info',
          type+' does not change parameters, erase instructions, or auto-send');
        const aid=aiAttachments[0].id;
        await cards.querySelector('[data-ai-remove]').onclick();
        ok(cards.hidden&&equal(released.at(-1),[aid,...scope.workspace]),type+' removal is scoped');
      }
      window.FileReader=oldReader;
      updateAIAttachments(scope,()=>[{kind:'image',name:'broken.png',preview:thumb,id:'broken',info_error:'生成信息解析失败，仍可作为普通附件使用'}]);
      ok(cards.textContent.includes('解析失败')&&!cards.querySelector('select')&&sendsImagePixels(aiAttachments[0]),'damaged metadata stays an ordinary removable picture');
      await cards.querySelector('[data-ai-remove]').onclick();
      updateAIAttachments(scope,()=>[{kind:'image',name:'plain.png',preview:thumb,id:'plain'}]);
      ok(cards.hidden&&shown($('conciseAttachments'))&&!shown($('aiAttachments'))&&sendsImagePixels(aiAttachments[0]),'plain visual file keeps ordinary behavior');
      await $('conciseAttachments').querySelector('button').onclick();
      advancedPromptsEnabled=true;
      imageModelAliases={'nai-diffusion-5-full':'nai-diffusion-5-full'};
      draft=ensurePromptCores({...draft,positive:'keep scene',negative:'keep negative',model:'nai-diffusion-4-5-full',
        characters:[],width:832,height:1216,steps:17,scale:4,count:2,seed:43,noise_schedule:'karras',cfg_rescale:0,sampler:'k_euler_ancestral'});
      draft.core.positive='locked signature';draft.core.positive_locked=true;
      const origin=clone(draft);
      setInput('');stage('photo-load');
      ok(equal(draft,origin)&&$('chatSend').textContent==='按图信息发送并填入','empty editor shows one-step fill, parameters still current');
      await cards.querySelector('[data-image-view]').onclick();
      ok($('aiImageInfoDialog').open&&$('aiImageInfoText').textContent.includes('gloves')&&shown($('aiImageRewrite')),'full local JSON and editable rewrite action');
      $('aiImageRewrite').click();
      ok(input.value===IMAGE_INFO_INSTRUCTION&&!requests.length&&document.activeElement===input,'rewrite stages only editable instruction');
      setInput('');
      for(const mode of ['info_image','original']){
        selectMode(mode);await sendChatPrompt();
        ok(!requests.length&&aiAttachments[0].mode===mode&&$('chatStatus').textContent.includes('不支持图片'),'text-only model keeps unsupported mode '+mode);
      }
      selectMode('info');
      await sendChatPrompt();await settle();
      ok(requests.length===1&&requests[0][1]===IMAGE_INFO_INSTRUCTION&&equal(requests[0][5],['photo-load'])&&equal(requests[0][16],{'photo-load':'info'}),
        'one-step request is handles plus mode and real instruction: '+$('chatStatus').textContent);
      ok(!JSON.stringify(requests[0]).includes('petals')&&equal(requests[0][15],[])&&cards.hidden&&draft.positive==='dawn'&&draft.core.positive==='locked signature',
         'image info stays out of editor and instruction, successful fill honors core');
      ok(draft.seed===43&&draft.steps===17&&draft.model===origin.model&&!jobs.length&&selectedAIRequest().applied,
         'no image parameters copied or generation triggered with toggle off');
      stage('parameters');
      const parameters=aiAttachments[0].image_info.parameters;
      const beforeLoad=clone(draft);
      const oldCheckpoint=api.checkpoint,saveGate=Promise.withResolvers();
      api.checkpoint=()=>saveGate.promise;
      const pendingLoad=loadImageParameters(aiAttachments[0],scope);
      await settle();draftDirtyRevision++;saveGate.resolve();
      const staleLoad=await pendingLoad.then(()=>'',error=>error.message);
      ok(staleLoad.includes('已变化')&&equal(draft,beforeLoad),'edits during checkpoint abort explicit parameter load');
      api.checkpoint=oldCheckpoint;
      await cards.querySelector('[data-image-params]').onclick();
      ok(equal(draft,{...beforeLoad,...parameters})&&draft.count===2&&draft.seed===0&&draft.core.positive_locked&&draft.positive==='dawn',
        'explicit parameter load imports only recorded values including zero, not count, locks or prompt');
      ok(!jobs.length&&requests.length===1&&$('steps').value==='32'&&$('seed').value==='0','parameter UI refreshed without asking AI');
      const parameterToast=()=>calls.findLast(call=>call[0]==='toast');
      ok(equal(parameterToast(),['toast','已载入原图参数，提示词和张数未改动',false]),'standard size needs no alignment notice');
      for(const [width,height,w,h] of [[40,40,64,64],[720,1280,704,1280],[1080,1920,1088,1920],
                                       [1000,1500,1024,1472],[2560,1440,2048,1472],[96,160,128,192]]){
        const item=photoFile('parameters'),label=width+'×'+height;
        Object.assign(item.image_info.parameters,{width,height});
        updateAIAttachments(scope,()=>[item]);
        draft=clone(beforeLoad);
        await cards.querySelector('[data-image-params]').onclick();
        ok(equal(draft,{...beforeLoad,...parameters,width:w,height:h}),'aligned size and all other recorded fields, preserving prompts and count: '+label);
        ok(equal(item.image_info.parameters,{...parameters,width,height})&&cards.textContent.includes(label),'card retains source size: '+label);
        ok(equal(parameterToast(),['toast','已载入原图参数，原图尺寸 '+label+' 已对齐为 '+w+'×'+h+'，提示词和张数未改动',false]),'alignment notice: '+label);
      }
      ok(!jobs.length&&requests.length===1,'loading odd image sizes never sends or generates');
      stage('parameters');
      draft=clone(origin);renderDraft();
      bindAIAutoGeneration(true);aiOptions.image_input=true;
      selectMode('info_image');
      ok($('chatSend').textContent==='按图信息填入并生成 2 张','empty composer uses current count');
      for(const number of [3,2]){
        $('count').value=number;$('count').dispatchEvent(new Event('input',{bubbles:true}));
        ok($('chatSend').textContent==='按图信息填入并生成 '+number+' 张','image action follows changes to current count');
      }
      runGenerationTask=async task=>{jobs.push(clone(task.frames));task.completed=task.count;};
      api.ai_auto_generation_snapshot=async(target,plan)=>{
        snapshots.push(clone(plan));return {draft:clone(draft),filter:clone(sendFilter),folder:null,advanced_prompts_enabled:true};
      };
      await sendChatPrompt();await settle();
      ok(equal(requests.at(-1)[16],{parameters:'info_image'})&&snapshots.length===1&&snapshots[0].image_information&&jobs.length===1,
         'clean visual submits exactly once through successful AI fill and normal snapshot: '+$('chatStatus').textContent);
      ok(equal(jobs[0].map(frame=>[frame.count,frame.seed,frame.steps,frame.positive,frame.core.positive]),[[1,43,17,'dawn','locked signature'],[1,44,17,'dawn','locked signature']]),
        'existing automatic generation consumes current settings and locked core, never source image parameters');
      const late=Promise.withResolvers();
      api.ai_ask=()=>late.promise;
      stage('stale');const stale=sendChatPrompt();await settle();draft.positive='manual edit';
      late.resolve(clone(apiReply));await stale;
      ok(!selectedAIRequest().applied&&draft.positive==='manual edit'&&jobs.length===1&&snapshots.length===1,'target edit while awaiting reply cannot trigger a generation');
      api.ai_ask=async()=>clone(apiReply);api.ai_auto_generation_snapshot=async()=>null;
      stage('revision');await sendChatPrompt();await settle();
      ok(selectedAIRequest().autoGenerationSkipped&&jobs.length===1,'null version snapshot skips generation');
      api.ai_auto_generation_snapshot=async()=>({
        draft:{...clone(draft),positive:'from behind',negative:'full back view'},filter:clone(sendFilter),folder:null,advanced_prompts_enabled:true
      });
      stage('conflicting');await sendChatPrompt();await settle();
      ok(selectedAIRequest().applied&&selectedAIRequest().autoGenerationSkipped&&jobs.length===1,'unresolved view conflict in a committed snapshot blocks automatic generation');
      const locked=newPromptCharacter('keep role');locked.core.positive_locked=true;locked.core.positive='protected role';
      draft.characters=[locked];stage('locked');await sendChatPrompt();await settle();
      ok(!selectedAIRequest().applied&&draft.characters[0].name==='keep role'&&jobs.length===1,'locked role removal blocks image fill and automatic generation');
      draft.characters=[];
      const fail=Promise.withResolvers();
      api.ai_ask=()=>fail.promise;
      setInput('submitted draft');
      updateAIAttachments(scope,()=>[photoFile('retry-info'),{kind:'text',name:'note',id:'ordinary'},photoFile('expired')]);
      const sending=sendChatPrompt();await settle();
      ok(!aiAttachments.length&&cards.hidden,'pending files leave composer before network returns');
      setInput('next draft');stage('next-photo');
      const originalCid=chatConversations.active,otherKey=chatDraftKey(currentAIWorkspace(),currentAI(),'other-cid');
      stashChatConversationDraft();chatConversations.active='other-cid';restoreChatDraft(currentAIWorkspace(),currentAI(),'other-cid');
      setInput('other draft');fail.reject(Error('AI 拒绝了请求'));await sending;
      ok(input.value==='other draft'&&!aiAttachments.length&&cards.hidden&&jobs.length===1,'failure never replays files into a different conversation');
      chatConversations.active=originalCid;restoreChatDraft(currentAIWorkspace(),currentAI(),originalCid);
      ok(input.value==='next draft'&&equal(aiAttachments.map(f=>f.id),['retry-info','ordinary','next-photo'])&&
        cards.querySelectorAll('.ai-image-card').length===2,'valid failed files return to their owner without overwriting new draft or reviving expired files');
      chatEditedDrafts.delete(otherKey);chatAttachmentDrafts.delete(otherKey);chatInputDrafts.delete(otherKey);
      updateAIAttachments(scope,()=>[]);setInput(oldInput);
      aiOptions.image_input=oldOptions;advancedPromptsEnabled=oldCore;imageModelAliases=oldAliases;
      api.ai_ask=oldAsk;api.ai_auto_generation_snapshot=oldSnapshot;api.ai_pending_attachment_ids=oldPending;
      api.ai_remove_attachment=oldRemove;api.ai_import_attachments=oldPicker;api.ai_import_attachment_bytes=oldBytes;
      runGenerationTask=oldRun;bindAIAutoGeneration(false);draft=before;renderDraft();
      aiRequests.clear();aiSelectedRequestId='';renderAIRequests();renderConcisePromptFeed();chatStatus('');
    }
    const activeFlow=await testActiveFlow(ok,settle,thumb,shown,equal);
    {
      const origApply=applyChatTargetPlan,origAsk=api.ai_ask,origRemember=api.remember_ai_instruction,origDraft=clone(draft);
      const captured=[],remembered=[],plans=[],beforeFilter=clone(sendFilter);
      const scene={title:'close-up · from behind',positive:'1.2::artist:c, petals::, close-up',negative:'from behind',
        characters:[{name:'Example',positive:'red coat',negative:'high angle'}],image_notice:'no image'};
      draft.positive='full body, front view, artist:old, speech bubble, text, 1.3::watermark, signature::';draft.negative='';draft.characters=[];
      sendFilter.scene_positive='artist:c, petals';sendFilter.filter_artist_references=true;sendFilter.strip_style_reference_characters=true;
      $('chatInput').value='';
      ok(receiveQuickTagForAI(scene,quicktagAIScope())&&!$('chatInput').value,'direct transfer never stages JSON or an instruction');
      document.querySelector('[data-v2-ai-action="style"]').click();
      const previewAPI=api.preview_send_filter;
      let previewRequest;
      api.preview_send_filter=async(context,current,rules,references)=>{
        previewRequest={rules,references};return {references:'引用资料：{"positive":"close-up","characters":[]}'};
      };
      $('topSendFilterSettingsBtn').click();$('sendFilterPreview').open=true;
      $('sendFilterPreviewTarget').value='references';await showSendFilterPreview();
      ok(previewRequest.references[0].characters[0].positive==='red coat'&&previewRequest.rules.strip_style_reference_characters&&
        $('sendFilterPreviewContent').textContent.includes('"characters":[]')&&!$('sendFilterPreviewContent').textContent.includes('red coat'),
        'reference preview shows only the backend outbound copy');
      $('sendFilterPreviewTarget').value='context';$('sendFilterPreview').open=false;
      $('sendFilterDialogClose').click();await settle();api.preview_send_filter=previewAPI;
      $('aiReferenceCards').querySelector('summary').click();await settle();
      const explicit=$('aiReferenceCards').querySelector('.reference-choices input');
      ok(explicit&&!explicit.checked&&!previewRequest.references[0].adopt.positive.length,'style changes do not opt into protected reference tokens');
      explicit.click();
      api.remember_ai_instruction=async text=>{remembered.push(text);return feedQuickTools;};
      api.ai_ask=async(...args)=>{
        captured.push(args);
        return {prompts:{positive:'full body, front view',negative:'',characters:[]},
                reference_protection:[{target_id:0,positive:'1.2::artist:c::',negative:''}]};
      };
      applyChatTargetPlan=async(target,plan,task)=>{plans.push(plan);return false;};
      await sendChatPrompt();
      ok(captured.length===1&&captured[0][1]===v2AIInstruction('style')&&equal(remembered,[v2AIInstruction('style')]),
        'wire instruction and quick history contain only the real instruction: '+$('chatStatus').textContent);
      const ref=captured[0][15][0],task=selectedAIRequest();
      ok(ref.positive===scene.positive&&ref.characters[0].negative==='high angle'&&ref.purpose==='style'&&
        equal(ref.adopt.positive,[0])&&!JSON.stringify(captured[0][3]).includes('petals'),'separate complete card, only artist adopted for style');
      ok(plans.length===1&&plans[0].draft.positive.includes('full body')&&plans[0].draft.positive.includes('1.2::artist:c::')&&
        !plans[0].draft.positive.includes('petals')&&!plans[0].draft.characters.length,'automatic style fill restores only style, never example scene or roles: '+$('chatStatus').textContent);
      ok(!/artist:old|speech bubble|text|watermark|signature/.test(plans[0].draft.positive),'style fill does not reinsert old artists or lettering from the source');
      task.message='换成特写，从背后看';await applyPendingChatResult();
      ok(plans.length===2&&equal(plans[1].draft,plans[0].draft)&&task.instructionText===v2AIInstruction('style'),
        'manual fill ignores task status, example negative, image metadata and JSON view cues');
      ok($('aiReferenceCards').hidden&&!chatReferenceDrafts.has(quicktagAIScope()),'only submitted references leave the composer');
      const scope=quicktagAIScope(),refs=$('aiReferenceCards'),priorRemove=api.ai_remove_attachment,priorPending=api.ai_pending_attachment_ids;
      const release=[],previousSupport=aiOptions.image_input;
      sendFilter.filter_artist_references=false;
      aiOptions.image_input=true;api.ai_remove_attachment=async id=>release.push(id);
      receiveQuickTagForAI({...scene,image_notice:'',attachment:{id:'retry',name:'reference.jpg',preview:thumb,kind:'image'}},scope);
      const staged=chatReferenceDrafts.get(scope)[0];
      $('chatInput').value='不要改变画风，只换背景';refs.querySelector('summary').click();await settle();
      const auto=refs.querySelector('input[data-auto-artist]');
      ok(auto&&!auto.checked&&referenceSnapshot(staged,chatContext(),draft,effectiveSendFilter(),$('chatInput').value).adopt.positive.length===0,
        'negative style command does not adopt protected tags');
      ok(!requestsReferenceStyle('替换成画师串里的角色')&&requestsReferenceStyle('替换成画师串里的角色，同时换画风'),
        'requesting the example character alone does not adopt protected artists');
      document.querySelector('[data-v2-ai-action="style"]').click();
      ok(auto.checked,'shortcut updates open adoption choices');
      auto.click();
      ok(!referenceSnapshot(staged,chatContext(),draft,effectiveSendFilter(),$('chatInput').value).adopt.positive.length,
        'manual opt-out overrides changing style');
      api.ai_pending_attachment_ids=async(...owner)=>JSON.stringify(owner)===scope?['retry']:[];
      api.ai_ask=async()=>{throw Error('offline transport stopped');};
      const failedSend=sendChatPrompt();
      ok(refs.hidden&&!aiAttachments.some(a=>a.id==='retry'),'submitted card and attachment leave the composer atomically');
      $('chatInput').value='下一条指令';$('chatInput').dispatchEvent(new Event('input'));
      receiveQuickTagForAI({...scene,title:'下一条引用'},scope);
      await failedSend;
      ok(chatReferenceDrafts.get(scope).length===2&&chatReferenceDrafts.get(scope)[0]===staged&&
         aiAttachments.filter(a=>a.id==='retry').length===1&&$('chatInput').value==='下一条指令',
         'failed transfer keeps original card without losing subsequent edits');
      refs.querySelector('[data-ref-remove]').click();await settle();
      ok(equal(release,['retry'])&&chatReferenceDrafts.get(scope)[0].title==='下一条引用','retry card owns only its own attachment');
      refs.querySelector('[data-ref-remove]').click();await settle();
      api.ai_remove_attachment=priorRemove;api.ai_pending_attachment_ids=priorPending;aiOptions.image_input=previousSupport;$('chatInput').value='';
      applyChatTargetPlan=origApply;api.ai_ask=origAsk;api.remember_ai_instruction=origRemember;draft=origDraft;
      sendFilter=beforeFilter;aiRequests.clear();aiSelectedRequestId='';renderAIRequests();renderConcisePromptFeed();
    }
    {
      const bridge=api,oldDraft=draft,oldFilter=sendFilter,input=$('chatInput'),oldInput=input.value;
      const oldSupport=aiOptions.image_input,requests=[],saved=[];
      await seed();aiOptions.image_input=true;
      api=galleryCacheAPI({...bridge,
        ai_gallery_reference:async id=>clone(galleryRefs[id]),
        ai_import_attachment_bytes:async name=>({id:'clean-example',kind:'image',name,preview:thumb}),
        save_draft:async value=>{saved.push(clone(value));return {saved:true,image_id:null};},
        ai_ask:async(...args)=>{
          requests.push(args);
          return {prompts:{positive:'watercolor, sea',negative:'haze',
            characters:[{id:1,name:'本稿',positive:'walking',negative:'rings'}]},
            reference_protection:[{target_id:0,positive:'1.4::artist:lake::',negative:''}]};
        }});
      sendFilter={...oldFilter,enabled:true,scene_positive:'artist:lake, keep light',scene_negative:'glare, keep sky',
        character_positive:'blue coat, keep pin',character_negative:'hat, keep shoes'};
      for(const action of ['style','character_swap']){
        bindConciseMode(action==='character_swap');
        const role=Object.assign(newPromptCharacter('本稿'),{positive:'sitting, keep pin',negative:'keep shoes'});
        draft=ensurePromptCores({...clone(oldDraft),positive:'artist:old, title, 1.3::keep light::',negative:'keep sky',characters:[role]});
        input.value='';renderDraft();
        await drop(input,dragStart('b'));
        ok(!input.value&&chatReferenceDrafts.get(quicktagAIScope())?.[0].title==='湖畔','drop supplies material only for '+action);
        document.querySelector('[data-v2-ai-action="'+action+'"]').click();
        $('aiReferenceCards').querySelector('summary').click();await settle();
        $('aiReferenceCards').querySelector('.reference-choices input').click();
        await sendChatPrompt();
        const args=requests.at(-1),ref=args?.[15][0],hero=draft.characters[0];
        ok(args?.[1]===v2AIInstruction(action)&&equal(args[5],['clean-example'])&&ref.image_id==='clean-example'&&
          equal(ref.adopt.positive,[0])&&equal(ref.characters,galleryRefs.b.prompt.characters),'paired separate reference for '+action);
        ok(args[9].enabled&&['scene_positive','scene_negative','character_positive','character_negative'].every(k=>args[9][k].includes(sendFilter[k])),
          'drop passes the active four-region rules to '+action);
        ok(selectedAIRequest().applied&&draft.positive.includes('1.4::artist:lake::')&&draft.positive.includes('1.3::keep light::')&&
          !/artist:old|title/.test(draft.positive)&&draft.negative.includes('keep sky')&&hero.name==='本稿'&&
          hero.positive.includes('keep pin')&&hero.negative.includes('keep shoes')&&!hero.positive.includes('blue coat')&&
          saved.at(-1).positive===draft.positive,'new style and four protected regions survive local fill '+action+' '+$('chatStatus').textContent);
      }
      api=bridge;draft=oldDraft;sendFilter=oldFilter;aiOptions.image_input=oldSupport;input.value=oldInput;
      aiRequests.clear();aiSelectedRequestId='';renderAIRequests();renderDraft();renderConcisePromptFeed();chatStatus('');
    }
    api.ai_auto_generation_snapshot=async(t,plan)=>({draft:{...clone(draft),...clone(plan.draft),count:1},filter:clone(sendFilter),folder:null,advanced_prompts_enabled:false});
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
    {
      const selectedOption=$('aiRequestSelect').selectedOptions[0],meta=$('aiRequestMeta').firstChild;
      updateAIRequest(feedTask,{...clone(feedTask.activity),elapsed:92.5});
      ok($('aiRequestTime').textContent==='92.5 s'&&meta===$('aiRequestMeta').firstChild&&selectedOption===$('aiRequestSelect').selectedOptions[0]&&feedCard===$('concisePromptList').querySelector('.concise-prompt-card'),'elapsed-only poll changes time without replacing status, picker or concise card');
    }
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

    {
      const before={...chatConversations,history:chatHistory};
      bindConciseMode(false);showLeftPanel('chat');document.body.classList.remove('ai-hidden','focus-editor');
      const history=n=>Array.from({length:n},(_,i)=>[
        {role:'user',request_id:'prompt-'+i,content:'prompt '+i},
        {role:'assistant',request_id:'prompt-'+i,content:JSON.stringify({positive:'sky '+i,negative:'sea',characters:[]})}
      ]).flat();
      const state={active:'A',items:[{id:'A',title:'A',turns:30},{id:'B',title:'B',turns:0}],history:history(30)};
      renderChatConversations(state);
      const list=$('chatMessages'),first=list.firstElementChild,details=list.querySelector('details'),row=$('chatConversationList').firstElementChild;
      ok(list.clientHeight>0&&list.scrollHeight>list.clientHeight&&list.scrollHeight-list.clientHeight-list.scrollTop<3,'first visit starts at newest chat message');
      details.open=true;list.scrollTop=37;
      state.history=history(31);renderChatConversations(state);
      ok(list.firstElementChild===first&&list.querySelector('details')===details&&details.open&&row===$('chatConversationList').firstElementChild,'append preserves cid, message nodes and disclosure');
      ok(Math.abs(list.scrollTop-37)<2,'appending does not scroll a reader down');
      renderChatConversations({...state,active:'B',history:[]});renderChatConversations(state);
      ok(list.querySelector('details').open&&Math.abs(list.scrollTop-37)<2,'A to B to A restores expanded response and scroll');
      list.scrollTop=list.scrollHeight;state.history=history(32);renderChatConversations(state);
      ok(list.scrollHeight-list.clientHeight-list.scrollTop<3,'already pinned reader follows bottom');
      const anchor=list.children[31];list.scrollTop+=anchor.getBoundingClientRect().top-list.getBoundingClientRect().top;
      const y=anchor.getBoundingClientRect().top;
      state.history.splice(0,2);renderChatConversations(state);
      ok(anchor===list.children[29]&&Math.abs(y-anchor.getBoundingClientRect().top)<2&&anchor.querySelector('[data-chat-delete]').dataset.chatDelete==='28','deleting an earlier turn keeps the anchor but rebinds its delete operation');
      renderChatConversations(before);
    }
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
      const removeAttachment=api.ai_remove_attachment,released=[];
      api.ai_remove_attachment=async id=>{released.push(id);};
      api.save_ai_new_chat_replace_old=async value=>{calls.push(['new-replace',value]);return value;};
      bindChatNewReplaceOld();ok(!aiNewChatReplaceOldEnabled,'new replace defaults false');
      for(const concise of [false,true]){
        bindConciseMode(concise);renderWorkspaceLayout();
        if(!concise)setChatConversationListOpen(true);
        const toggle=$(concise?'conciseChatNewReplaceOldToggle':'chatNewReplaceOldToggle');
        toggle.click();await settle();
        ok(aiNewChatReplaceOldEnabled&&['chatNewReplaceOldToggle','conciseChatNewReplaceOldToggle'].every(id=>$(id).getAttribute('aria-checked')==='true'),'both new-replace switches sync and persist '+concise);
        const previous=chatConversations.active,key=chatDraftKey(windowWorkspace,windowProvider,previous);
        const attachment='old-window-'+previous;
        $('chatInput').value='remove only old draft';aiAttachments=[{id:attachment,kind:'text',name:'旧附件'}];stashChatConversationDraft();
        const before=countCalls('window-delete');$(concise?'conciseChatNew':'chatNew').click();await tick();
        ok(countCalls('window-delete')===before,'old window never deleted before new succeeds');
        ok(!released.includes(attachment),'pending new window retains attachments '+concise);
        finishNewWindow();await settle();
        if(!concise)ok($('chatConversationActions').hidden&&$('chatConversationList').hidden,'successful new chat folds the menu');
        ok(chatConversations.active!==previous&&!chatConversations.items.some(item=>item.id===previous)&&countCalls('window-delete')===before+1,'new then delete exactly previous window '+concise);
        ok(released.filter(id=>id===attachment).length===1,'confirmed automatic deletion releases exactly the old attachment '+concise);
        ok(!chatInputDrafts.has(key)&&!chatAttachmentDrafts.has(key)&&!$('concisePromptList').querySelector('.concise-prompt-card')&&!$('chatDeleteDialog').open&&$('chatStatus').textContent==='已新开窗口并移除旧窗口','replace cleans local drafts and feed without modal '+concise);
        toggle.click();await settle();ok(!aiNewChatReplaceOldEnabled&&$('chatNewReplaceOldToggle').getAttribute('aria-checked')==='false','reverse toggle synchronizes '+concise);
      }
      bindChatNewReplaceOld(true);
      const protectedWindow=chatConversations.active;
      aiAttachments=[{id:'active-attachment',kind:'text',name:'运行中'}];
      const protectedTask={...runningWindowTask,id:'protect-new',cid:protectedWindow,running:true};aiRequests.set(protectedTask.id,protectedTask);
      const protectedDeletes=countCalls('window-delete'),protectedNew=changeChatConversation();await tick();finishNewWindow();await protectedNew;
      ok(chatConversations.active!==protectedWindow&&chatConversations.items.some(item=>item.id===protectedWindow)&&countCalls('window-delete')===protectedDeletes&&$('chatStatus').textContent==='已新开窗口，旧窗口仍有任务进行中暂未删除','running old task retained without hard deletion');
      ok(!released.includes('active-attachment'),'running window retains staged attachment');
      aiRequests.delete(protectedTask.id);
      const lateOld=chatConversations.active,lateDeletes=countCalls('window-delete'),lateNew=changeChatConversation();await tick();
      protectedTask.cid=lateOld;aiRequests.set(protectedTask.id,protectedTask);finishNewWindow();await lateNew;
      ok(countCalls('window-delete')===lateDeletes&&chatConversations.items.some(item=>item.id===lateOld),'task starting while new window RPC waits also prevents deletion');
      aiRequests.delete(protectedTask.id);
      const failedOld=chatConversations.active;
      aiAttachments=[{id:'failed-delete-file',kind:'text',name:'待保留'}];
      api.ai_delete_chat=async()=>{throw new Error('fixture auto delete failed');};
      const failedNew=changeChatConversation();await tick();finishNewWindow();await failedNew;
      ok(chatConversations.active!==failedOld&&chatConversations.items.some(item=>item.id===failedOld)&&$('chatStatus').classList.contains('error')&&$('chatStatus').textContent==='fixture auto delete failed','failed automatic deletion retains both windows and reports inline');
      ok(!released.includes('failed-delete-file'),'rejected automatic deletion retains attachments');
      api.ai_remove_attachment=removeAttachment;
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
        ok(r.height>0&&r.height<=8&&handle.draggable&&handle.dataset.paneGrip&&handle.getAttribute('aria-label'),'compact accessible draggable grip '+handle.dataset.paneGrip+' concise='+concise);
      }
      const toolbar=document.querySelector('.image-toolbar'),topbar=document.querySelector('.topbar');
      ok(toolbar.scrollWidth<=toolbar.clientWidth+1&&topbar.scrollWidth<=topbar.clientWidth+1,'toolbar and topbar zero horizontal overflow concise='+concise+' width='+innerWidth);
      ok(shown($('quickRegenBtn')),'single-image shortcut visible in both modes '+concise);
      const toolbarButtons=[...toolbar.querySelectorAll('button')].filter(shown);
      ok(equal(toolbarButtons.map(node=>node.id),['reuseBtn','quickRegenBtn','previewEditBtn','galleryCollapseBtn','previewMoreBtn']),
        'five actions only; zoom lives over the artwork '+concise);
      const meta=$('imageSummary'),metaStyle=getComputedStyle(meta);
      ok(shown(meta)&&metaStyle.whiteSpace==='nowrap'&&metaStyle.borderTopWidth==='0px','preview metadata stays on a borderless line '+concise);
      const buttons=toolbarButtons.map(node=>node.getBoundingClientRect());
      ok(buttons.every((r,i)=>Math.abs(r.top-buttons[0].top)<1&&r.right<=toolbar.getBoundingClientRect().right+1&&(!i||r.left>=buttons[i-1].right)),
        'image actions stay on one unclipped row '+concise);
      for(const pane of document.querySelectorAll('[data-workspace-pane]'))ok(pane.scrollWidth<=pane.clientWidth+1,'pane has no horizontal overflow '+pane.dataset.workspacePane+' '+concise);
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
    // 2.0.127: hit-test the same screen point twice, not a fresh selector click.
    async function assertInPlaceToggle(trigger,isOpen,label){
      const rect=node=>node.getBoundingClientRect();
      const before=rect(trigger),x=before.x+before.width/2,y=before.y+before.height/2;
      const stage=rect($('imageStage')),gallery=rect($('gallerySection'));
      const id=trigger.id||trigger.parentElement.id;
      const clickHere=()=>{
        const target=document.elementFromPoint(x,y);
        ok(trigger.contains(target),label+' hit at original point '+[x,y,target?.id,target?.className]);
        target.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:x,clientY:y,button:0}));
        trigger.focus({preventScroll:true});
        target.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:x,clientY:y,button:0}));
        target.click();
      };
      const stable=()=>{
        const after=rect(trigger);
        ok(Math.hypot(before.x-after.x,before.y-after.y)<1.5,label+' moved '+[before.x,before.y,after.x,after.y]);
      };
      ok(!isOpen()&&shown(trigger)&&trigger.scrollWidth<=trigger.clientWidth+1,label+' starts closed and fits');
      clickHere();stable();await settle();stable();
      ok(isOpen(),label+' opens on first click');
      const surface=id==='imageAITools'?trigger.nextElementSibling:
        $(trigger.getAttribute('aria-controls')?.split(' ')[0]);
      if(surface){
        const r=rect(surface);
        ok(shown(surface)&&surface.scrollWidth<=surface.clientWidth+1,label+' surface fits '+[r.width,surface.scrollWidth]);
        if(id==='continuousOpen'||id==='novelGenOpen'){
          const dock=trigger.closest('.v2-ai-composer'),bar=trigger.closest('.continuous-launch-bar');
          ok(r.height>=220&&r.top>=rect(bar).bottom&&r.bottom<=rect(dock).bottom+1&&
            rect(bar).top>=rect($('chatPanel')).top-1&&getComputedStyle(surface).overflowY==='auto'&&
            getComputedStyle(surface).position!=='absolute',label+' full-height independent scrolling form '+JSON.stringify(r));
        }
        if(['viewerNamingToggle','imageAITools','galleryToolsToggle','characterCoordsToggle','continuousOpen','novelGenOpen','galleryFolderBrowse',
          'galleryCharacterBrowse','editorMoreBtn','previewEditBtn','previewMoreBtn','appGuideBtn','conciseAuditPeekBtn'].includes(id)){
          ok(r.left>=0&&r.top>=0&&r.right<=innerWidth+.5&&r.bottom<=innerHeight+.5,label+' inside viewport '+JSON.stringify(r));
          for(const xx of [r.left+6,r.right-6])for(const yy of [r.top+6,r.bottom-6]){
            const hit=document.elementFromPoint(xx,yy);
            ok(surface.contains(hit),label+' overlay not clipped '+[xx,yy,hit?.id,hit?.className,JSON.stringify(r)]);
          }
        }
      }
      if(id==='viewerNamingToggle'||id==='imageAITools'||id==='galleryToolsToggle'){
        ok(stage.height===rect($('imageStage')).height&&stage.y===rect($('imageStage')).y&&
          gallery.height===rect($('gallerySection')).height,label+' preserves preview and gallery '+[stage.height,rect($('imageStage')).height]);
      }
      clickHere();await settle();stable();ok(!isOpen(),label+' closes on same pixel');
    }
    {
      const previousRecent=api.recent_precise_references;
      api.recent_precise_references=async()=>[];
      const check=id=>assertInPlaceToggle($(id),()=>$(id).getAttribute('aria-expanded')==='true',id+' concise='+conciseModeEnabled);
      const chat=$('chatPanel'),scroll=document.querySelector('.editor-scroll');
      showLeftPanel('chat');
      for(const compact of [false,true]){
        bindConciseMode(compact);renderWorkspaceLayout();
        // Commit this mode's gallery extent before taking any baseline. The
        // viewer resize observer otherwise defers the 210 ↔ 270 px change.
        await divNode.ondblclick();await settle();
        chat.scrollTop=scroll.scrollTop=0;window.scrollTo(0,0);
        const primaryTools=[...document.querySelectorAll('.editor-actions>.studio-icon,.image-toolbar>.studio-icon')];
        ok(primaryTools.length===10&&primaryTools.every(b=>b.style.getPropertyValue('--studio-icon').includes('1.75')),
          'ten toolbar icons use the same stroke '+compact);
        for(const node of [...primaryTools,$('generateBtn'),...document.querySelectorAll('#aiChatMode button,.lineage-major-tabs button')])
          if(shown(node))assertStudioControl(ok,node);
        const namingToggle=$('viewerNamingToggle'),namingDrawer=$('viewerNamingDrawer');
        await assertInPlaceToggle(namingToggle,()=>!namingDrawer.hidden,'naming drawer '+compact);
        if(!compact){
          const naming=$('imageAITools'),summary=naming.querySelector('summary');
          namingToggle.click();
          ok(naming.open&&shown($('imageAIOrganizeBtn')),'AI naming opens with the drawer');
          summary.click();
          await assertInPlaceToggle(summary,()=>naming.open,'AI naming');
          summary.click();document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
          ok(!naming.open&&namingDrawer.hidden,'AI naming closes on outside pointer');
          namingToggle.click();summary.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
          ok(!naming.open&&namingDrawer.hidden&&document.activeElement===namingToggle,'AI naming Escape restores focus');
          await assertInPlaceToggle($('galleryToolsToggle'),()=>!$('galleryToolsDrawer').hidden,'gallery drawer');
          const drawer=$('galleryToolsDrawer'),toggle=$('galleryToolsToggle');
          toggle.click();namingToggle.click();
          ok(drawer.hidden&&toggle.ariaExpanded==='false'&&naming.open,'naming replaces the gallery drawer');
          toggle.click();ok(namingDrawer.hidden&&!naming.open&&!drawer.hidden&&toggle.ariaExpanded==='true','gallery drawer replaces naming');
          document.body.click();ok(drawer.hidden,'outside click closes drawer');
          toggle.click();$('saveDialog').showModal();
          $('saveDialog').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
          ok(!drawer.hidden,'dialog has priority over drawer Escape');
          $('saveDialog').close();
          document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
          ok(drawer.hidden&&document.activeElement===toggle,'global Escape closes drawer and focuses its toggle');
          await check('galleryFolderBrowse');await check('galleryCharacterBrowse');
          setChatConversationListOpen(false);
          await check('chatConversationToggle');
          const details=$('aiSettingsDetails');details.open=false;
          await assertInPlaceToggle(details.querySelector('summary'),()=>details.open,'AI settings');
        }else await check('conciseAuditPeekBtn');
        for(const id of ['artistQuickBtn','preciseReferenceQuickBtn','imageEditQuickBtn','editorMoreBtn',
                         'previewEditBtn','previewMoreBtn','appGuideBtn'])await check(id);
        $('artistQuickBtn').click();
        await assertInPlaceToggle($('artistRollToggle'),()=>!$('artistRollPanel').hidden,'artist roll '+compact);
        $('artistQuickBtn').click();
        $('characterCoordsToggle').scrollIntoView({block:'center'});
        await assertInPlaceToggle($('characterCoordsToggle'),()=>!$('characterCoordsPanel').hidden,'character coords '+compact);
        scroll.scrollTop=0;
        for(const id of ['continuousOpen','novelGenOpen']){
          await assertInPlaceToggle($(id),()=>!$($(id).getAttribute('aria-controls')).hidden,id+' '+compact);
        }
        ok(document.documentElement.scrollWidth===innerWidth,'toggle sweep horizontal fit '+compact);
      }
      api.recent_precise_references=previousRecent;
    }
    // 2.0.126: exercise both toolbars on a real selection before any generation.
    {
      const trigger=$('previewEditBtn'),menu=$('previewEditMenu'),tools=$('imageEditTools');
      const zoom=$('zoomImageBtn'),main=$('mainImage'),stage=$('imageStage');
      const routes=[],openTool=openImageTool;
      openImageTool=(id,mode)=>routes.push([id,mode]);
      for(const compact of [false,true]){
        bindConciseMode(compact);renderWorkspaceLayout();
        ok(shown(trigger)&&!trigger.disabled&&trigger.popoverTargetElement===menu&&menu.contains(tools)&&!shown(tools),
          'preview edit tools are available only through the shared trigger '+compact);
        for(const [id,mode] of [['img2imgBtn','img2img'],['inpaintBtn','infill'],['directorBtn','director'],['upscaleBtn','upscale']]){
          trigger.click();
          const button=$(id),rect=menu.getBoundingClientRect();
          ok(menu.matches(':popover-open')&&tools.contains(button)&&shown(button)&&!button.matches(':disabled')&&
             button.dataset.imageTool===mode&&rect.top>=0&&rect.bottom<=innerHeight&&rect.left>=0&&rect.right<=innerWidth&&
             [menu,tools,button].every(n=>n.scrollWidth<=n.clientWidth+1),'preview edit menu fits '+mode+' '+compact);
          button.click();
          ok(!menu.matches(':popover-open')&&trigger.getAttribute('aria-expanded')==='false'&&equal(routes.shift(),[selected.id,mode]),
            'one click routes current image and dismisses preview popover '+mode+' '+compact);
        }
        const z=zoom.getBoundingClientRect(),s=stage.getBoundingClientRect();
        const overlay=$('stageOverlayBar'),switcher=$('stageBackdropSwitch');
        ok(stage.contains(overlay)&&zoom.parentElement===overlay&&getComputedStyle(overlay).position==='absolute'&&z.right<=s.right&&z.right>s.right-32&&
           z.top>=s.top&&z.top<s.top+32,'zoom floats at top right of artwork '+compact);
        ok(overlay.contains(switcher)&&switcher.getBoundingClientRect().right<z.left&&overlay.getBoundingClientRect().left>=s.left&&
          overlay.scrollWidth<=overlay.clientWidth&&overlay.scrollHeight<=overlay.clientHeight,'four swatches fit beside zoom '+compact);
        testStageBackdrops(ok,switcher,[stage,main]);
        assertVisibleTools(zoom,[zoom],'zoom overlay '+compact);
        for(const entry of [main,zoom]){
          entry.click();
          ok($('imagePreviewDialog').open&&$('previewImage').dataset.galleryId===selected.id,'opens current preview via '+entry.id);
          testStageBackdrops(ok,$('previewBackdropSwitch'),[$('previewViewport')]);
          $('previewClose').click();await settle();
        }
        await testQuickCommands(ok,compact,settle);
        ok(equal(routes.shift(),[selected.id,'director'])&&!routes.length,'command runs director for current photo exactly once '+compact);
      }
      openImageTool=openTool;
    }
    bindConciseMode(true);ok($('concisePromptContext').textContent==='联动本图 · 图片a','feed follows linked image title');
    draftImageId=null;renderDraft();
    ok($('draftContextTag').textContent==='独立新画稿','selected preview alone never labels an independent draft as linked');
    ok($('concisePromptContext').textContent==='独立新画稿','feed follows independent draft context');
    workflowActive=true;renderDraftContext();
    ok($('concisePromptContext').textContent==='分镜场景','feed follows workflow scene context');
    ok($('draftContextTag').textContent==='分镜场景','workflow context is explicit');workflowActive=false;renderDraftContext();

    const uxAccount={tier:3,anlas:1000,active:true,usage:null};
    api.account=async()=>clone(uxAccount);
    api.quote_cost=async(job,refresh)=>{calls.push(['ux-quote',clone(job),refresh]);return {known:true,affordable:true,per_image:2,total:2*job.count,balance:1000,after:1000-2*job.count,model:job.model,count:job.count,reason:'fixture',account:clone(uxAccount)};};
    api.generate=async(...args)=>{calls.push(['ux-generate',...args.map(value=>clone(value))]);return {status:'generated',ids:[],character_sorts:[]};};
    $('accountBtn').classList.remove('connected');$('quickRegenBtn').click();await settle();
    ok($('accountDialog').open&&countCalls('ux-generate')===0,'quick regeneration uses original account guard');$('accountDialog').close();
    setAccount(uxAccount);bindConciseMode(true);renderCost(await api.quote_cost(draft,false));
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
    {
      const savedGenerate=api.generate,savedCancel=api.cancel_generation;
      renderCost({known:true,per_image:0,total:0,count:1,account:uxAccount,model:draft.model,balance:1000,after:1000,affordable:true,reason:'fixture'});
      let reason='';
      try{await generate(1);}catch(error){reason=error.message;}
      ok(reason.includes('重新确认')&&countCalls('ux-generate')===4,'fresh quote cannot silently raise a displayed zero cap');
      renderCost({known:false});reason='';
      try{await generate(1);}catch(error){reason=error.message;}
      ok(reason.includes('重新确认')&&countCalls('ux-generate')===4,'unknown displayed price cannot authorize an initial paid request');
      renderCost(await uxQuote({...draft,count:1},false));reason='';
      try{await generate(2);}catch(error){reason=error.message;}
      ok(reason.includes('重新确认')&&countCalls('ux-generate')===4,'unchanged per-frame pricing cannot authorize an increase beyond the displayed total');
      renderCost(await uxQuote(draft,false));
      const originalSteps=draft.steps;draft.steps++;reason='';
      try{await generate(1);}catch(error){reason=error.message;}
      draft.steps=originalSteps;
      ok(reason.includes('重新确认')&&countCalls('ux-generate')===4,'unquoted Steps cannot borrow a stale paid ceiling');
      const backgroundTask={id:++generationJobSerial,sourceWorkspace:'image:unrelated',sourceLocalFilter:null,
        job:clone(draft),frames:[{...clone(draft),count:1}],filter:effectiveSendFilter(),folder:null,
        count:1,started:0,completed:0,cancelled:false,pending:new Set(),states:{},failed:[],characterSortOptions:null};
      reason='';
      try{await runGenerationTask(backgroundTask,false);}catch(error){reason=error.message;}
      ok(reason.includes('重新确认')&&failedGenerationJobs.get(backgroundTask.id).frames.length===1&&countCalls('ux-generate')===4,'background paid generation from another image requires manual approval and preserves retry material');
      failedGenerationJobs.delete(backgroundTask.id);renderFailedGenerationJobs();
      renderCost(await uxQuote(draft,false));
      const caps=[];let releaseQueued,queuedId;
      api.generate=async(frame,cap,filter,destination,id)=>{
        caps.push(cap);
        if(caps.length===1)return {status:'approval_required',quote:{per_image:3}};
        if(caps.length===2){queuedId=id;return new Promise(resolve=>releaseQueued=resolve);}
        throw new Error('unexpected retry');
      };
      api.cancel_generation=async ids=>{
        ok(equal(ids,[queuedId]),'price change only cancels the remaining frames of its own task');
        releaseQueued({status:'cancelled'});
      };
      reason='';
      try{await generate(2);}catch(error){reason=error.message;}
      const failed=failedGenerationJobs.get(generationJobSerial);
      ok(reason.includes('重新确认')&&equal(caps,[2,2])&&failed.frames.length===2,'approval_required never raises the limit or resubmits; unsaved frames await explicit retry');
      failedGenerationJobs.delete(failed.id);renderFailedGenerationJobs();api.generate=savedGenerate;api.cancel_generation=savedCancel;
    }

    {
      const oldSize=[draft.width,draft.height],oldSource=api.image_edit_source;
      const editPanel=$('imageEditPanel'),quick=$('imageEditQuickBtn'),maskDialog=$('inpaintMaskDialog');
      const matchSize=$('imageEditMatchSize'),resetParams=$('imageEditResetParams'),openMask=$('imageEditOpenMask');
      const clipFree=node=>node.scrollWidth<=node.clientWidth+1;
      const waitFor=async(test,name)=>{
        // Virtual timers can run ahead of the real worker decoding the previous mask PNG.
        // Yield renderer tasks between timer ticks without consuming extra virtual time.
        for(let n=0;n<100&&!test();n++){
          await tick();
          for(let i=0;i<50&&!test();i++)await scheduler.yield();
        }
        ok(test(),name);
      };
      const keyboard=(el,key,options)=>el.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...options}));
      const sources=[],jobCount=countCalls('ux-generate');
      api.image_edit_source=async id=>{
        sources.push(id);
        return {src:thumb,width:333,height:243,output_width:320,output_height:256};
      };
      api.recent_precise_references=async()=>[];
      for(const compact of [false,true]){
        bindConciseMode(compact);renderWorkspaceLayout();
        ok(editPanel.hidden&&shown(quick)&&shown($('previewEditBtn'))&&clipFree(quick)&&!shown($('imageEditTools')),
          'unobtrusive image edit and upscale actions '+compact);
        quick.focus();
        ok(keyboard(quick,'e',{altKey:true,isComposing:true})&&keyboard($('draftTitle'),'e',{altKey:true})&&editPanel.hidden,
          'Alt+E respects IME and input');
        ok(!keyboard(quick,'e',{altKey:true})&&shown(editPanel),'Alt+E opens edit panel');
        const modes=[...editPanel.querySelectorAll('.edit-modes [data-edit-mode]')];
        for(const node of [...modes,$('imageEditUpscale'),$('imageEditFromFav')])assertStudioControl(ok,node);
        ok(modes.length===4&&modes.every(b=>b.style.getPropertyValue('--studio-icon').includes('svg')&&clipFree(b))&&
          parseFloat(getComputedStyle(modes[0]).borderRadius)>=14,'edit mode icon pills fit '+compact);
        const savedSnapshot=api.gallery_snapshot,route=openImageTool,requests=[];
        api.gallery_snapshot=async(...args)=>{
          ok(equal(args,['',true,null,null,null,null,false,false]),'edit picker only reads starred images');
          return {images:[{id:'b',title:'收藏底图',favorite:true}]};
        };
        openImageTool=(...args)=>requests.push(args);
        $('imageEditUpscale').click();
        await $('imageEditFromFav').onclick();
        const picker=$('imageEditFavPicker');
        ok(shown(picker)&&clipFree(picker)&&picker.querySelector('img').src===thumb,'expanded edit favorites show actual thumbnail');
        await picker.querySelector('button').onclick();
        ok(!shown(picker)&&imageEdit.source.id==='b'&&selected.id==='a','favorite becomes base without switching the selected image');
        $('imageEditUpscale').click();
        ok(equal(requests,[['a','upscale'],['b','upscale']]),'2x routes preview first, then the gallery base');
        api.gallery_snapshot=savedSnapshot;openImageTool=route;
        $('imageEditExit').click();quick.click();
        setPreciseReferenceOpen(true);
        ok(editPanel.hidden&&$('preciseReferencePanel').open,'references replace image edit');
        quick.click();ok(shown(editPanel)&&!$('preciseReferencePanel').open,'edit replaces references');
        showArtistPanel(false);ok(editPanel.hidden&&!$('artistPanel').hidden,'artist replaces edit');
        await $('img2imgBtn').onclick();
        ok(shown(editPanel)&&$('artistPanel').hidden&&clipFree(editPanel)&&shown($('generateBtn'))&&shown($('costTotal'))&&
           $('generateBtn').getBoundingClientRect().bottom<=innerHeight&&$('generateBtn').textContent.includes('图生图生成'),
           'img2img panel and footer fit '+compact);
        ok($('imageEditOriginal').textContent.includes('333 × 243')&&$('imageEditOutput').textContent.includes('320 × 256')&&
          $('imageEditStrength').valueAsNumber===.7&&$('imageEditNoise').valueAsNumber===0,'aligned output and img2img defaults');
        const frameRect=$('imageEditThumb').getBoundingClientRect();
        ok(editPanel.dataset.hasSource==='true'&&matchSize.hidden&&frameRect.height>0&&frameRect.height<=101&&
          Math.abs(frameRect.width/frameRect.height-320/256)<.01,'compact thumbnail keeps output aspect');
        $('swapSize').click();
        ok(draft.width===256&&draft.height===320&&shown(matchSize)&&clipFree(editPanel),'swapped output offers alignment');
        for(const node of [matchSize,resetParams])assertStudioControl(ok,node);
        await checkPanelLanguages(ok,editPanel,[matchSize,resetParams]);
        matchSize.click();
        ok(draft.width===320&&draft.height===256&&matchSize.hidden&&$('imageEditOutput').textContent.includes('320 × 256')&&
          calls.findLast(c=>c[0]==='toast')[1]==='已对齐底图比例 320 × 256','match recommended dimensions, not raw image size');
        const key=costKey(draft,editorAIWorkspace());
        const checkPreset=(label,strength,noise,explanation)=>{
          const button=[...$('imageEditPresets').children].find(b=>b.textContent===label);
          assertStudioControl(ok,button);
          ok(button.dataset.badge===strength.toFixed(2)&&getComputedStyle(button,'::after').content.includes(button.dataset.badge)&&
            clipFree(button),'visible strength badge without changing label '+label);
          button.click();
          ok(button.getAttribute('aria-pressed')==='true'&&$('imageEditStrengthRange').valueAsNumber===strength&&
            $('imageEditStrength').valueAsNumber===strength&&$('imageEditNoiseRange').valueAsNumber===noise&&
            $('imageEditNoise').valueAsNumber===noise&&$('imageEditStrengthTip').textContent.startsWith(explanation)&&
            (imageEdit.mode!=='infill'||$('imageEditKeep').checked),'preset '+label+' and live explanation');
        };
        ok($('imageEditTip').textContent.includes('照着这张底图'),'img2img plain-language tip');
        checkPreset('参考构图大改',.8,.1,'大幅重画');
        resetParams.click();
        ok(imageEdit.strength.img2img===.7&&imageEdit.noise===0&&$('imageEditStrength').valueAsNumber===.7&&
          $('imageEditNoiseRange').valueAsNumber===0&&calls.findLast(c=>c[0]==='toast')[1]==='已恢复默认改图参数',
          'img2img reset restores strength and noise');
        checkPreset('轻度精修',.35,0,'改动轻微');
        checkPreset('保构图换细节',.6,0,'中等改动');
        for(const [value,hint] of [[.45,'改动轻微'],[.46,'中等改动'],[.75,'中等改动'],[.76,'大幅重画'],[.55,'中等改动']]){
          $('imageEditStrengthRange').value=value;$('imageEditStrengthRange').oninput();
          ok($('imageEditStrengthTip').textContent.startsWith(hint)&&$('imageEditStrength').valueAsNumber===value,'manual strength '+value);
        }
        ok($('imageEditStrengthRange').valueAsNumber===.55&&key!==costKey(draft,editorAIWorkspace())&&$('freePreset').hidden,
          'strength affects quote identity and suppresses Opus preset');
        await $('inpaintBtn').onclick();
        const layer=$('stageInpaintLayer'),bar=$('stageInpaintBar'),direct=$('stageInpaintCanvas');
        const stageAlpha=(x=160,y=128)=>direct.getContext('2d').getImageData(x,y,1,1).data[3];
        const draw=(type,x,y)=>{
          const box=direct.getBoundingClientRect();
          direct.dispatchEvent(new PointerEvent('pointer'+type,{button:0,pointerId:8,pointerType:'mouse',
            clientX:box.left+x*box.width,clientY:box.top+y*box.height,bubbles:true}));
        };
        const base=$('stageInpaintBase'),box=base.getBoundingClientRect();
        $('mainImage').click();
        ok(shown(layer)&&shown(bar)&&shown(direct)&&clipFree(bar)&&!maskDialog.open&&!$('imagePreviewDialog').open&&
          !$('mainImage').draggable&&base.src===imageEdit.source.src&&box.width>0&&box.height>0&&
          equal(box.toJSON(),direct.getBoundingClientRect().toJSON())&&box.bottom<=bar.getBoundingClientRect().top&&
          direct.width===320&&direct.height===256,'infill immediately aligns the stage, hides zoom and reserves toolbar space');
        for(const button of $('stageBackdropSwitch').children){
          button.click();
          ok(!shown($('stageOverlayBar'))&&equal(box.toJSON(),base.getBoundingClientRect().toJSON())&&
            equal(box.toJSON(),direct.getBoundingClientRect().toJSON())&&direct.width===320&&direct.height===256,
            'switch does not cover or move the live inpaint canvas '+button.dataset.backdrop);
        }
        $('imageEditToPrompts').click();direct.focus();
        const size=$('stageInpaintSize'),initialSize=size.valueAsNumber;
        keyboard(direct,']');ok(size.valueAsNumber>initialSize,'stage brush grows');keyboard(direct,'[');
        draw('down',.12,.12);draw('move',.22,.12);draw('up',.32,.12);
        const stroke=imageEdit.paint;
        await stroke.ready;
        ok(editPanel.hidden&&shown(layer)&&stageAlpha(64,31)===255&&stageAlpha()===0&&stroke.coverage>0&&
          stroke.mask.startsWith('iVBOR')&&atob(stroke.mask).charCodeAt(25)===0&&$('imageEditOverlay').src===stroke.overlay&&
          [$('stageInpaintCoverage'),$('editorActiveFlowBar'),openMask].every(el=>el.textContent.includes((stroke.coverage*100).toFixed(1)+'%')),
          'draw while editing prompts, publish grayscale mask, magenta overlay and flow coverage');
        for(const field of [$('positive'),$('chatInput')]){
          field.focus();
          ok(keyboard(field,'z',{ctrlKey:true})&&keyboard(field,'h')&&keyboard(field,']')&&imageEdit.paint===stroke&&
            size.valueAsNumber===initialSize,'prompt/AI keyboard input is never a paint command: '+field.id);
        }
        direct.focus();keyboard(direct,'h');ok(direct.style.opacity==='0','stage hide shortcut');keyboard(direct,'h');
        $('stageInpaintRect').click();draw('down',.4,.4);draw('move',.9,.9);
        ok(shown($('stageInpaintRectPreview'))&&!stageAlpha(),'stage rectangle is only a preview during drag');
        draw('up',.9,.9);
        const both=imageEdit.paint;
        ok(!maskDialog.open&&stageAlpha()===255&&both.coverage===stroke.coverage+.25,'rectangle adds exactly one quarter');
        keyboard(direct,'z',{ctrlKey:true});
        ok(!stageAlpha()&&imageEdit.paint.coverage===stroke.coverage,'Ctrl+Z removes just the rectangle');
        keyboard(direct,'y',{ctrlKey:true});
        const restored=imageEdit.paint;
        await Promise.all([both.ready,restored.ready]);
        ok(stageAlpha()===255&&restored.mask===both.mask,'Ctrl+Y restores the exact mask');
        await updateDisplayedCost(++costSerial);await generate(1);
        const directFrame=calls.findLast(c=>c[0]==='ux-generate')[1];
        ok(!maskDialog.open&&directFrame.image_edit.mask===restored.mask&&directFrame.image_edit.mode==='infill'&&
          directFrame.image_edit.source_image_id==='a','stage submits the exact published PNG without using a dialog');
        const expanded=$('stageInpaintExpand').onclick();
        await waitFor(()=>maskDialog.open,'expand loads stage mask');
        ok($('inpaintMaskCanvas').getContext('2d').getImageData(160,128,1,1).data[3]===255&&
          $('inpaintMaskCoverage').textContent.includes((restored.coverage*100).toFixed(1)+'%'),'dialog loaded the current stage PNG');
        $('inpaintInvert').click();$('inpaintDone').click();await expanded;
        ok(!stageAlpha()&&stageAlpha(20,230)===255&&imageEdit.paint.coverage===1-restored.coverage,'modal commit replaces the stage pixels');
        $('stageInpaintClear').click();
        ok(!imageEdit.paint&&$('imageEditOverlay').hidden&&$('imageEditCoverage').textContent.includes('未涂抹'),'clear resets every paint consumer');
        keyboard(direct,'z',{ctrlKey:true});keyboard(direct,'Z',{ctrlKey:true,shiftKey:true});
        ok(!imageEdit.paint&&$('stageInpaintRedo').disabled,'Ctrl+Shift+Z redoes clear');
        $('flowEdit').click();
        const editing=openMask.onclick();
        await waitFor(()=>maskDialog.open,'open mask button still opens the real canvas');
        ok(shown(maskDialog)&&clipFree(maskDialog)&&$('inpaintDone').disabled&&$('imageEditKeep').checked&&
          $('imageEditStrength').valueAsNumber===1,'blank mask blocked and infill defaults');
        ok(openMask.textContent==='涂抹蒙版','empty mask action');
        const canvas=$('inpaintMaskCanvas'),rect=canvas.getBoundingClientRect();
        const pen=(type,x,y,button=0)=>canvas.dispatchEvent(new PointerEvent('pointer'+type,{pointerId:7,pointerType:button?'mouse':'pen',button,
          clientX:rect.left+x*rect.width,clientY:rect.top+y*rect.height,bubbles:true}));
        const brush=$('inpaintBrushSize').valueAsNumber;
        keyboard(canvas,']');ok($('inpaintBrushSize').valueAsNumber>brush,'increase brush shortcut');keyboard(canvas,'[');
        const alpha=(x=160,y=128)=>canvas.getContext('2d').getImageData(x,y,1,1).data[3];
        const preview=$('inpaintRectPreview'),opacity=$('inpaintMaskOpacity'),toggle=$('inpaintToggleMask');
        ok(shown(maskDialog.querySelector('.panel-plain-tip'))&&maskDialog.querySelector('.panel-plain-tip').textContent.includes('矩形框选')&&
          opacity.min==='20'&&opacity.max==='90'&&opacity.value==='55'&&getComputedStyle(canvas).opacity==='0.55','mask guide and default opacity');
        $('inpaintRect').click();
        pen('down',.75,.75);pen('move',.25,.25);
        ok(shown(preview)&&getComputedStyle(preview).borderStyle==='dashed'&&alpha()===0&&$('inpaintDone').disabled,
          'reverse rectangle drag only previews a dashed outline');
        pen('up',.25,.25);
        ok(preview.hidden&&alpha()===255&&alpha(82,66)===255&&alpha(40,128)===0&&!$('inpaintDone').disabled,
          'rectangle release fills only its interior');
        $('inpaintUndo').click();ok(alpha()===0&&$('inpaintDone').disabled,'rectangle undo clears a single operation');
        $('inpaintRedo').click();ok(alpha()===255,'rectangle redo recovers painted area');
        for(const n of [20,90,55]){
          opacity.valueAsNumber=n;opacity.dispatchEvent(new Event('input'));
          ok(Number(getComputedStyle(canvas).opacity)===n/100&&$('inpaintOpacityValue').textContent===n+'%'&&alpha()===255,
            'live opacity leaves mask pixels intact '+n);
        }
        keyboard(canvas,'H');keyboard(canvas,'h',{repeat:true});
        ok(toggle.textContent==='显示蒙版'&&getComputedStyle(canvas).opacity==='0'&&alpha()===255,'H hides once without erasing');
        toggle.click();ok(toggle.textContent==='隐藏蒙版'&&getComputedStyle(canvas).opacity==='0.55','button restores selected opacity');
        $('inpaintUndo').click();
        const view=$('inpaintMaskViewport');
        for(let i=0;i<3;i++)$('inpaintZoomIn').click();
        view.scrollTop=0;
        keyboard(canvas,' ',{code:'Space'});pen('down',.5,.5);pen('move',.45,.25);pen('up',.45,.25);
        canvas.dispatchEvent(new KeyboardEvent('keyup',{key:' ',code:'Space',bubbles:true}));
        const offset=view.scrollTop;
        ok(offset>0&&$('inpaintDone').disabled&&$('inpaintRect').getAttribute('aria-pressed')==='true','Space pans without changing mask or tool');
        pen('down',.45,.25,1);pen('move',.5,.5,1);pen('up',.5,.5,1);
        ok(view.scrollTop<offset&&$('inpaintUndo').disabled&&getComputedStyle(canvas).cursor==='crosshair','middle button pans without undo history');
        $('inpaintFit').click();
        pen('down',.1,.1);pen('move',.9,.9);ok(shown(preview),'rectangle tool returns after panning');
        pen('cancel',.9,.9);ok(preview.hidden&&alpha()===0&&$('inpaintDone').disabled,'cancelled drag leaves no painted area');
        $('inpaintBrush').click();
        pen('down',.1,.5);pen('move',.5,.5);pen('up',.9,.5);
        ok(alpha()===255&&!$('inpaintDone').disabled,'continuous pen stroke');
        $('inpaintEraser').click();pen('down',.5,.5);pen('up',.5,.5);
        ok(alpha()===0,'mask eraser removes a stroke segment');
        keyboard(canvas,'z',{ctrlKey:true});ok(alpha()===255,'mask Ctrl+Z');
        keyboard(canvas,'y',{ctrlKey:true});ok(alpha()===0,'mask Ctrl+Y');
        $('inpaintInvert').click();ok(alpha()===255,'invert mask');
        $('inpaintClear').click();ok($('inpaintDone').disabled,'clear mask');
        $('inpaintUndo').click();
        $('inpaintZoomIn').click();ok(canvas.getBoundingClientRect().width>rect.width,'zoom in');
        $('inpaintFit').click();$('inpaintDone').click();await editing;
        ok(!maskDialog.open&&shown($('imageEditOverlay'))&&$('imageEditCoverage').textContent.includes('%')&&
          $('generateBtn').textContent.includes('局部重绘生成')&&clipFree(editPanel),'mask overlay, coverage and footer');
        const painted=imageEdit.paint;
        ok(shown(openMask)&&clipFree(openMask)&&openMask.textContent==='编辑蒙版（已涂 '+(painted.coverage*100).toFixed(1)+'%）',
          'edit mask action shows the actual painted percentage');
        await checkPanelLanguages(ok,editPanel,[openMask]);
        ok($('imageEditTip').textContent.includes('洋红色')&&$('imageEditFeather').value==='0','inpaint tip and crisp edge by default');
        const repaint=$('imageEditThumb').onclick();
        await waitFor(()=>maskDialog.open,'click the infill thumbnail to open the mask editor');
        $('inpaintCancel').click();await repaint;
        ok(imageEdit.paint.coverage>0,'cancelling a thumbnail edit preserves the mask');
        $('imageEditKeep').click();
        checkPreset('修手/修脸微调',.65,0,'中等改动');
        $('imageEditNoiseRange').value='.2';$('imageEditNoiseRange').dispatchEvent(new Event('input'));
        $('imageEditKeep').click();
        $('imageEditFeather').value='10';$('imageEditFeather').dispatchEvent(new Event('change'));
        ok(!imageEdit.keep&&imageEdit.feather===10&&imageEdit.noise===.2,'custom infill parameters before reset');
        resetParams.click();
        ok(imageEdit.strength.infill===1&&imageEdit.noise===0&&imageEdit.keep&&imageEdit.feather===0&&
          $('imageEditStrengthRange').valueAsNumber===1&&$('imageEditNoise').valueAsNumber===0&&
          $('imageEditKeep').checked&&$('imageEditFeather').value==='0'&&imageEdit.paint===painted&&shown($('imageEditOverlay')),
          'infill reset restores all four options without clearing the mask');
        checkPreset('换表情/换发型',.85,0,'大幅重画');
        checkPreset('彻底重画涂抹区',1,0,'大幅重画');
        $('imageEditFeather').value='10';$('imageEditFeather').dispatchEvent(new Event('change'));
        await updateDisplayedCost(++costSerial);
        const quote=calls.findLast(c=>c[0]==='ux-quote')[1];
        ok(quote.image_edit.mode==='infill'&&!quote.image_edit.mask,'quote excludes mask bytes');
        await generate(1);
        const frame=calls.findLast(c=>c[0]==='ux-generate')[1];
        ok(frame.image_edit.mask.startsWith('iVBOR')&&frame.image_edit.source_image_id==='a'&&frame.image_edit.mask_feather===10&&!draftWrites.at(-1).image_edit,
          'mask sent only to generation, never draft save');
        await openImageEdit('b','infill');
        ok(!maskDialog.open&&shown(layer)&&!imageEdit.paint&&!stageAlpha()&&$('stageInpaintUndo').disabled&&
          $('stageInpaintRedo').disabled&&$('imageEditOverlay').hidden&&
          calls.findLast(c=>c[0]==='toast')[1]==='已更换底图，旧蒙版已清空，请重新涂抹新图区域','replacing base image drops the old mask and notifies');
        await generate(1);
        ok(countCalls('ux-generate')===jobCount+(compact?4:2),'blank mask cannot submit a request');
        if(!compact){
          for(let i=0;i<41;i++)$('stageInpaintInvert').click();
          for(let i=0;i<40;i++)$('stageInpaintUndo').click();
          ok($('stageInpaintUndo').disabled&&imageEdit.paint.coverage===1,'only the last forty changes can be undone');
        }
        modes[1].click();
        ok(layer.hidden&&bar.hidden&&$('mainImage').draggable,'img2img restores preview and drag');
        $('imageEditExit').click();
        ok(editPanel.hidden&&quick.textContent==='改图'&&$('generateBtn').textContent.includes('生成图片')&&
          equal([draft.width,draft.height],oldSize)&&!costDraft(draft,editorAIWorkspace()).image_edit,'exit restores text mode');
      }
      folderMenu(imageButton('b'));
      await $('galleryFolderMenu').querySelector('[data-image-tool="img2img"]').onclick();
      ok(sources.at(-1)==='b'&&selected.id==='a','context menu routes the hovered image, not selection');
      $('imageEditExit').click();
      const toolQuotes=[],toolRuns=[],budgetWrites=[];
      let toolBalance=1000;
      const smallSource=api.image_edit_source;
      api.image_edit_source=async id=>id==='a'?{src:thumb,width:1920,height:1088,output_width:1920,output_height:1088}:smallSource(id);
      const originalSteps=draft.steps,savePoints=$('imageEditSavePoints');
      for(const mode of ['img2img','infill']){
        Object.assign(draft,{width:1920,height:1088,steps:50});$('steps').value=50;
        await openImageEdit('a',mode);
        ok(shown(savePoints)&&clipFree(editPanel),'large image offers save-points preset '+mode);
        savePoints.click();
        ok(savePoints.hidden&&draft.width*draft.height<=1048576&&draft.width%64===0&&draft.height%64===0&&
          Math.abs(draft.width/draft.height-1920/1088)<.1&&draft.steps===28&&$('steps').value==='28','legal 1MP size and 28 steps '+mode);
        $('imageEditExit').click();
        ok(equal([draft.width,draft.height,draft.steps],[1920,1088,50])&&$('steps').value==='50'&&
          $('stageInpaintLayer').hidden&&$('stageInpaintBar').hidden,'exit restores size and steps '+mode);
      }
      [draft.width,draft.height]=oldSize;$('steps').value=draft.steps=originalSteps;renderSize();
      api.save_director_budget_mode=async mode=>{budgetWrites.push(mode);};
      api.quote_director_tool=async(id,type,refresh,data,budget)=>{
        toolQuotes.push([id,type,refresh,data,budget]);
        const hd=id==='a'&&budget==='original',background=type==='bg-removal';
        const saver_total=background?65:0,original_total=id==='a'?(background?125:40):saver_total;
        const total=budget==='original'?original_total:saver_total;
        const size=id==='a'?{width:1920,height:1088,input_width:hd?1920:1360,input_height:hd?1088:770}:
          {width:333,height:243,input_width:1198,input_height:874};
        return {...size,known:true,total,saver_total,original_total,affordable:toolBalance>=total,
          account:{...uxAccount,anlas:toolBalance},balance:toolBalance,reason:'官方导演工具预计点数（最终以 NovelAI 结算为准）'};
      };
      api.run_director_tool=async(...args)=>{
        toolRuns.push([...args.slice(0,8),...args.slice(9)]);
        ok(args[8].startsWith('director:b:')&&[...generationJobs.values()].some(job=>job.pending.has(args[8])),'director uses cancellable shared queue');
        toolBalance-=args[5];
        return {status:'generated',ids:args[1]!=='bg-removal'?['c','b']:args[10]?['c','b','a']:['c'],account:{...uxAccount,anlas:toolBalance}};
      };
      const tool=type=>$('directorTools').querySelector('[data-director-tool="'+type+'"]');
      const budgetButton=mode=>$('directorBudgetRow').querySelector('[data-director-budget="'+mode+'"]');
      const badge=type=>tool(type).querySelector('.director-price-badge');
      const keepAll=$('directorBgKeepAll');
      for(const compact of [false,true]){
        bindConciseMode(compact);renderWorkspaceLayout();
        quick.click();
        ok($('imageEditTip').textContent.includes('普通文生图模式'),'plain text-to-image tip');
        ok(editPanel.dataset.hasSource!=='true'&&matchSize.hidden&&!shown(resetParams),'no edit controls without a base');
        folderMenu(imageButton('b'));
        await $('galleryFolderMenu').querySelector('[data-image-tool=director]').onclick();
        ok(shown($('directorPanel'))&&$('imageEditTip').textContent.includes('抠图去背景')&&sources.at(-1)==='b'&&
          clipFree(quick.parentElement)&&shown($('costTotal'))&&shown($('costBalance'))&&
          equal(oldSize,[draft.width,draft.height])&&$('generateBtn').textContent.includes('开始处理')&&
          !costDraft(draft,editorAIWorkspace()).image_edit&&!shown($('count')),'director menu keeps original dimensions separate from draft');
        ok(matchSize.hidden&&!shown(resetParams),'director does not change draft size or offer repaint parameters');
        ok(shown($('directorBudgetRow'))&&clipFree($('directorBudgetRow'))&&budgetButton('saver').getAttribute('aria-pressed')==='true'&&
          shown(keepAll)&&!keepAll.checked,'default saver tier, background removal saves the cutout alone');
        await openImageEdit('a','director');
        ok(badge('bg-removal').textContent==='65 点'&&$('directorBudgetHint').textContent.includes('立省 60 点')&&
          $('directorTools').querySelectorAll('.director-price-badge.free').length===5,'1920 × 1088 saver shows Opus savings');
        const beforeQuotes=toolQuotes.length,changeBudget=budgetButton('original').onclick();
        ok(badge('bg-removal').textContent==='125 点'&&badge('emotion').textContent==='40 点'&&
          !$('directorTools').querySelector('.director-price-badge.free'),'all six HD prices change before the bridge replies');
        await changeBudget;
        ok(toolQuotes.length===beforeQuotes+1&&equal(toolQuotes.at(-1),['a','bg-removal',false,null,'original'])&&
          $('costTotal').textContent.includes('125 点')&&budgetWrites.at(-1)==='original','only selected tool requests a cached quote; HD preference saved');
        await generate();
        ok($('directorReason').textContent.includes('切省点档可省 60 点')&&!toolRuns.length,'confirmation compares both quoted tiers');
        $('directorCancel').click();
        await openImageEdit('b','director');
        ok(budgetButton('original').getAttribute('aria-pressed')==='true'&&badge('emotion').textContent==='0 点免费'&&
          badge('bg-removal').textContent==='65 点','switching source keeps HD preference and recalculates badges');
        await budgetButton('saver').onclick();
        ok(budgetWrites.at(-1)==='saver','saver preference saved');
        for(const type of ['lineart','sketch','declutter','colorize','emotion','bg-removal']){
          await tool(type).onclick();
          ok(tool(type).getAttribute('aria-pressed')==='true'&&clipFree(editPanel)&&clipFree($('directorTools'))&&
            shown(keepAll)===(type==='bg-removal')&&shown(badge(type))&&clipFree(tool(type))&&
            badge(type).textContent===(type==='bg-removal'?'65 点':'0 点免费')&&
            shown($('directorOptions'))===['colorize','emotion'].includes(type)&&shown($('directorEmotions'))===(type==='emotion')&&
            equal(toolQuotes.at(-1),['b',type,false,null,'saver'])&&$('costTotal').textContent.includes(type==='bg-removal'?'65 点':'0 点'),
            'director options and quote: '+type+' · '+compact);
        }
        await tool('colorize').onclick();
        $('directorPrompt').value='blue dress';$('directorPrompt').dispatchEvent(new Event('input'));
        $('directorDefry').value='5';$('directorDefry').dispatchEvent(new Event('input'));
        ok($('directorRangeValue').value==='5'&&$('directorRangeHints').textContent.includes('5 发挥更大'),'colorize freedom');
        await tool('emotion').onclick();
        const emotions=[...$('directorEmotions').children];
        ok(emotions.length===23&&emotions.every(b=>shown(b)&&clipFree(b))&&$('directorRangeHints').textContent.includes('0 最强烈')&&
          !$('directorPrompt').value&&$('directorDefry').value==='0','all expression chips and separate controls');
        const shy=emotions.find(b=>b.textContent==='害羞');
        const search=$('directorEmotionSearch');
        for(const term of ['害羞','ShY','']){
          search.value=term;search.dispatchEvent(new Event('input'));
          ok(shown(search)&&shown(shy)&&emotions.filter(shown).length===(term?1:23),'director live emotion filter '+term);
        }
        shy.click();$('directorPrompt').value='  blush ';$('directorPrompt').dispatchEvent(new Event('input'));
        $('directorDefry').value='3';$('directorDefry').dispatchEvent(new Event('input'));
        ok(shy.dataset.emotion==='shy'&&shy.getAttribute('aria-pressed')==='true','emotion pill selected');
        await tool('colorize').onclick();
        ok($('directorPrompt').value==='blue dress'&&$('directorDefry').value==='5','tool-specific options retained');
        toolBalance=1;
        await tool('bg-removal').onclick();await generate();
        ok($('directorDialog').open&&$('directorConfirm').disabled&&$('directorBalance').textContent.includes('点数不足')&&
          $('directorSummary').textContent.includes('省点档')&&$('directorSummary').textContent.includes('仅保存 1 张透明抠图成品')&&
          $('directorReason').textContent.includes('原图 333 × 243 → 送图 1198 × 874')&&
          $('directorBalance').textContent.includes('预计 65 点')&&!toolRuns.length,'fit and insufficient fresh balance block submission');
        $('directorCancel').click();toolBalance=1000;
        if(compact){
          await tool('emotion').onclick();await generate();
          ok($('directorDialog').open&&!$('directorConfirm').disabled&&$('directorTitle').textContent.includes('害羞')&&
            equal(toolQuotes.at(-1),['b','emotion',true,null,'saver'])&&!toolRuns.length,'director confirmation refreshes before submission');
          await $('directorConfirm').onclick();
          ok(equal(toolRuns,[['b','emotion','blush','shy',3,0,null,null,'saver',true]])&&selected.id==='c'&&!generationJobs.size,
            'emotion tool sends approved parameters and reveals first result');
          await tool('bg-removal').onclick();await generate();await $('directorConfirm').onclick();
          ok(equal(toolRuns[1],['b','bg-removal','','',0,65,null,null,'saver',false])&&accountInfo.anlas===935&&
            calls.findLast(c=>c[0]==='toast')[1].includes('1 张已入库（如需更高清可一键 2× 放大，仅 1 点）')&&
            $('costBalance').textContent.includes('935')&&!generationJobs.size,'paid tool uses exact cap, updates balance and excludes stale options');
          keepAll.click();await budgetButton('original').onclick();await generate();
          ok($('directorSummary').textContent.includes('原图高清档')&&$('directorSummary').textContent.includes('保留全部 3 层'),
            'full-layer opt-in and original tier are explicit before charging');
          await $('directorConfirm').onclick();
          ok(equal(toolRuns[2],['b','bg-removal','','',0,65,null,null,'original',true])&&
            calls.findLast(c=>c[0]==='toast')[1].endsWith('3 张已入库'),'explicit HD and all-layer choice reach the queued job');
          await budgetButton('saver').onclick();
          await selectImage('a');setAccount(uxAccount);
        }
        editPanel.querySelector('[data-edit-mode=generate]').click();
      }
      const localImage=new File([Uint8Array.from(atob(thumb.split(',')[1]),char=>char.charCodeAt(0))],'local.gif',{type:'image/gif'});
      await openImageEdit(null,'director',localImage);
      await tool('colorize').onclick();
      $('directorPrompt').value=' blue coat ';$('directorPrompt').dispatchEvent(new Event('input'));
      $('directorDefry').value=5;$('directorDefry').dispatchEvent(new Event('input'));
      const prevCancel=api.cancel_generation;
      let cancelRequest;
      api.run_director_tool=(...args)=>new Promise(resolve=>{
        toolRuns.push(args);cancelRequest=()=>resolve({status:'cancelled'});
      });
      api.cancel_generation=async ids=>{
        ok(ids[0].startsWith('director:external:')&&equal(ids,[toolRuns.at(-1)[8]]),'cancel uses the external director request identity');
        cancelRequest();
      };
      await generate();
      const pendingTool=$('directorConfirm').onclick();
      await waitFor(()=>!!cancelRequest,'local director enters queue');
      ok(equal(toolQuotes.at(-1),[null,'colorize',true,thumb,'saver'])&&equal(toolRuns.at(-1).slice(0,8),[null,'colorize','blue coat','',5,0,null,thumb])&&
        !JSON.stringify(draft).includes(thumb)&&shown($('stopBtn')),'external pixels passed transiently to quote and colorize');
      await stopGenerationJobs(false);await pendingTool;
      ok(!generationJobs.size&&selected.id==='a'&&$('generationStatus').textContent.includes('已取消'),'cancelling director keeps the original preview');
      api.cancel_generation=prevCancel;
      editPanel.querySelector('[data-edit-mode=generate]').click();
      api.image_edit_source=oldSource;
      const upscales=[];
      api.quote_upscale=async(id,scale,refresh)=>({width:2048,height:2048,input_width:1024,input_height:1024,
        output_width:1024*scale,output_height:1024*scale,scale,exceeds_limit:true,known:true,total:1,
        affordable:true,reason:'官方放大预计点数（最终以 NovelAI 结算为准）',balance:1000,account:clone(uxAccount)});
      api.upscale_image=async(...args)=>{upscales.push(args);return {status:'generated',ids:['b'],account:{...uxAccount,anlas:999}};};
      await $('upscaleBtn').onclick();
      ok($('upscaleDialog').open&&clipFree($('upscaleDialog'))&&!$('upscaleScale')&&$('upscaleSizes').textContent.includes('2048 × 2048')&&
        $('upscaleBalance').textContent.includes('预计 1 点')&&$('upscaleConfirm').disabled&&!upscales.length,'over-limit requires approval for fitted quote');
      $('upscaleFit').click();ok(!$('upscaleConfirm').disabled,'explicit fit enables approval');
      await $('upscaleConfirm').onclick();
      ok(upscales.length===1&&upscales[0][5].startsWith('upscale:a:')&&equal(upscales[0].slice(0,5),['a',2,1,null,true])&&!$('upscaleDialog').open&&selected.id==='b'&&accountInfo.anlas===999&&!generationJobs.size,
        'upscale confirmation submits cap once, updates balance and selects result');
      await selectImage('a');setAccount(uxAccount);renderCost(await uxQuote(draft,false));
    }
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
    for(const [limit,delta] of [[64,100],[280,-100]]){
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
    ok(equal(quickButtons.map(b=>[b.dataset.v2AiAction,b.textContent,b.title]),[
      ['polish','优化提示词','优化提示词的层次与表达，合并重复词，保留当前角色、画风与构图（填入后可修改再发送）'],
      ['composition','调整构图','只调整镜头、取景和画面层次，不改角色、动作、剧情与画风（填入后可修改再发送）'],
      ['variation','延展画面','保留角色与画风，延展场景与环境细节生成变体，不改尺寸和生成参数（填入后可修改再发送）'],
      ['style','只换画风','只换成参考的画师与画风并清掉旧文字/水印，保留当前角色、服饰、动作、构图与背景'],
      ['character_swap','只留角色重画','只保留当前角色身份、核心外貌与锁定内容，画风、背景场景、动作构图与旧文字全部按参考重画'],
      ['viewpoint','换视角','切换人称、机位或景别（如正面/背面/俯视/特写），自动清理打架的旧方向与冲突词']
    ]),'six ordered text-staging shortcuts with distinct labels and tooltips');
    for(const [action,markers] of Object.entries({
      polish:['保留有效权重','正负面分区','不擅自增删角色','画师与画风 → 镜头构图','英文短标签','characters[*]'],
      composition:['主体位置','保留动作','互动','不改剧情','取景裁切','三分法','加权置顶于画面 positive 开头'],
      variation:['画面变体','不改尺寸','生成参数','环境细节','空间外围与纵深','色温冷暖对比'],
      style:['完全替换可修改区域的旧画师和旧画风','旧的画师和画风全部去掉','不降权混留','画师配比','媒介','线条笔触','光影质感','配套正负面',
        '旧媒介、线条、上色、光影、色调、质感、年份与旧画质模板词','四区同步清除直接冲突的负面','只弱化冲突或多余的旧渲染修饰',
        '保留当前角色、外貌服饰、动作、构图、背景与主体必要权重','不照搬参考主体','不改锁定内容','彻底剥离参考原图的人物外貌','重平衡全稿权重密度'],
      character_swap:['只留角色重画','仅保留当前角色身份、核心外貌设定','已锁定核心','旧画师串、旧画风','旧背景场景与环境道具',
        '旧动作、构图、氛围及冲突负面','不照搬参考人物','按本轮参考与需求从头重写画面及各角色四区正负面','未提及的旧内容也不保留','不改生成参数','姓名','镜头构图、动作互动、环境光影与新画风'],
      viewpoint:['常驻空间协议','观察者退隐','目标对调','五要素','按角色隔离','不写编号','四区','强加权置顶新机位透视','地平线']
    }))for(const marker of markers)ok(v2AIInstruction(action).includes(marker),action+' shortcut: '+marker);
    for(const action of ['style','character_swap']){
      const text=v2AIInstruction(action);
      ok(requestsReferenceStyle(text),action+' recognizes the current artist reference');
      for(const marker of ['未锁核心','只读词块和分镜基础','旧文字、对白、气泡、拟声词、标题、水印','署名','只画本轮明确要求保留或绘制的文字'])
        ok(text.includes(marker),action+' cleanup: '+marker);
    }
    ok(v2AIInstruction('viewpoint').length<87,'short viewpoint action delegates the full protocol');
    const replaceToggle=$('v2ReplaceCleanToggle');
    ok(quickButtons.at(-1).nextElementSibling===replaceToggle&&replaceToggle.parentElement===quickBar&&!replaceToggle.hasAttribute('data-v2-ai-action'),'switch immediately follows the six shortcuts');
    ok(replaceToggle.getAttribute('role')==='switch'&&replaceToggle.getAttribute('aria-checked')==='true'&&replaceToggle.classList.contains('is-on'),'switch defaults on without a click');
    ok(replaceToggle.getAttribute('aria-label')==='自动清旧冲突'&&
      replaceToggle.title==='默认开启并自动保存：换画风或改图时自动清理四区里会打架的旧画风与冲突词；关闭仅停用附加清理规则，不影响明确重画指令与换视角防冲突',
      'switch announces its scope and what remains enabled');
    {
      const save=api.save_ai_replace_clean;
      api.save_ai_replace_clean=async()=>{throw Error('fixture refused');};
      await replaceToggle.onclick();
      api.save_ai_replace_clean=save;
      ok(!replaceToggle.disabled&&replaceToggle.textContent==='自动清旧冲突 · 开'&&
        equal(calls.findLast(c=>c[0]==='toast'),['toast','自动清旧冲突保存失败：fixture refused',true]),
        'failed switch save retains the confirmed state and reports the new name');
    }
    bindV2ReplaceClean(false);ok(replaceToggle.getAttribute('aria-checked')==='false','bootstrap false restores disabled policy');
    bindV2ReplaceClean();ok(replaceToggle.getAttribute('aria-checked')==='true','old bootstrap fixture missing field defaults on');
    bindV2AIComposer();ok(document.querySelectorAll('#v2ReplaceCleanToggle').length===1,'repeated composer binding does not duplicate the switch');
    ok(APP_GUIDE_ITEMS.some(item=>item.text.includes('四区')&&item.text.includes('重复点击不会叠写')&&item.text.includes('换模型不丢')),'guide explains default cleanup, lossless staging and retained references');
    ok(APP_GUIDE_ITEMS.some(item=>['只换画风','权重按新画风调整','不照抄参考人物','六枚快捷按钮','只留角色重画','水印','自动清旧冲突'].every(term=>item.text.includes(term))),'guide distinguishes the two replacement scopes');
    {
      const actor=newPromptCharacter('岚');
      Object.assign(actor,{positive:'red coat, sitting, dialogue',negative:'walking'});
      Object.assign(actor.core,{positive:'silver hair',positive_locked:true});
      actor.prompt_chunks.positive.push({id:'pin',name:'pin',text:'star pin',enabled:true,locked:true});
      const source=ensurePromptCores({model:'nai-diffusion-5-full',positive:'old town, bench, title, 1.2::local detail::',negative:'sea',
        core:{...emptyPromptCore(),positive:'artist:old, 2020, logo',negative:'watercolor'},characters:[actor]});
      const before=clone(source),rules={enabled:true,minor_protection:false,scene_positive:'local detail',scene_negative:'',character_positive:'',character_negative:''};
      const reply={positive:'artist:new, watercolor, sea',negative:'',core:{positive:'',negative:''},
        characters:[{id:1,name:'岚',positive:'walking',negative:'',core:{positive:'changed hair',negative:null}}]};
      for(const instruction of [v2AIInstruction('character_swap'),'只保留角色、其余全换，整套按新参考重做']){
        const next=planChatReplacement(reply,source,null,rules,null,true,instruction).draft;
        const full=composePromptCores(next,true),role=next.characters[0];
        ok(full.positive==='artist:new, watercolor, 1.2::local detail::, sea'&&!full.negative&&!next.core.positive&&!next.core.negative,
          'whole rewrite clears editable scene and unlocked core, restoring the protected filter tag in its original position');
        ok(role.core_id===actor.core_id&&role.name===actor.name&&equal(role.core,actor.core)&&equal(role.prompt_chunks,actor.prompt_chunks)&&
          role.positive==='walking'&&!role.negative,'whole rewrite preserves identity, locked appearance and readonly chunks, not the previous action or dialogue');
      }
      const basis={...clone(source),positive:'chapter setting',negative:'',core:emptyPromptCore()};
      basis.characters[0].positive='';basis.characters[0].negative='';
      const scene={basis,positive:source.positive,negative:source.negative,actions:[{positive:actor.positive,negative:actor.negative}],parameters:{}};
      const snapshot=clone(scene),plan=planChatReplacement(reply,source,scene,rules,null,true,v2AIInstruction('character_swap'));
      ok(equal(plan.scene.basis,basis)&&plan.scene.actions[0].positive==='walking'&&plan.draft.positive.includes('chapter setting')&&
        !plan.draft.positive.includes('old town'),'whole rewrite changes only the current shot, never its readonly basis');
      ok(equal(source,before)&&equal(scene,snapshot),'planning both rewrites leaves inputs intact');
    }
    const quickLayoutBefore=clone(conciseWorkspaceLayout),quickInputBefore=$('chatInput').value;
    const quickGrid={cases:0,overflow:0};
    const checkQuickWidths=(mode,enabled)=>{
      const composer=quickBar.parentElement,saved=composer.style.cssText,controls=[...quickButtons,replaceToggle];
      const compact=mode==='concise';
      Object.assign(composer.style,{position:'fixed',inset:'4px auto auto 4px',boxSizing:'content-box'});
      for(const width of [128,139,140,159,160,167,180,200,209,210,211,220,240,250,264,265,266,285,286,310,320,419,420,499,500,501,540,640]){
        composer.style.width=width+'px';
        const bar=quickBar.getBoundingClientRect(),boxes=controls.map(node=>node.getBoundingClientRect());
        const label='quick grid '+mode+(compact?' compact ':' ')+width+'px '+enabled;
        const columns=width>=500?7:width>=265?4:width>=(compact?160:210)?3:width>=140?2:1;
        const overflow=Math.max(0,...[quickBar,...controls].map(node=>node.scrollWidth-node.clientWidth));
        quickGrid.cases++;quickGrid.overflow=Math.max(quickGrid.overflow,overflow);
        ok(overflow===0&&Math.abs(bar.width-width)<.1,label+' measured width and zero overflow: '+bar.width+' / '+overflow+
          ' '+getComputedStyle(quickBar).gridTemplateColumns+' '+getComputedStyle(quickButtons[4]).font);
        ok(getComputedStyle(quickBar).gridTemplateColumns.split(' ').length===columns&&boxes.every((r,i)=>{
          if(r.left<bar.left-.1||r.right>bar.right+.1||r.height<28)return false;
          if(columns===4&&i===6)return r.left>=boxes[2].right&&r.top===boxes[0].top&&r.bottom===boxes[5].bottom;
          if(i%(columns===4?3:columns)===0)return Math.abs(r.left-bar.left)<.1&&(!i||r.top>=boxes[i-1].bottom);
          return Math.abs(r.top-boxes[i-1].top)<.1&&r.left>=boxes[i-1].right;
        })&&Math.abs(boxes.at(-1).right-bar.right)<.1,label+' aligned rows and switch, no overlap: '+JSON.stringify(boxes.map(r=>[r.x,r.y,r.width,r.height])));
        ok(controls.every((node,i)=>{
          const range=document.createRange();range.selectNodeContents(node);
          const text=range.getBoundingClientRect(),box=boxes[i];
          return getComputedStyle(node).whiteSpace==='nowrap'&&text.width>0&&text.left>=box.left+1&&text.right<=box.right-1&&
            text.top>=box.top&&text.bottom<=box.bottom;
        }),label+' every label is fully inside its button');
      }
      composer.style.cssText=saved;
    };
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
      if(mode==='normal'){
        setChatConversationListOpen(false);
        ok(shown($('chatNew'))&&!shown($('chatNewReplaceOldToggle')),'new chat is directly accessible beside send; replacement stays folded');
        const sendRect=$('chatSend').getBoundingClientRect(),newRect=$('chatNew').getBoundingClientRect();
        ok(sendRect.right<=newRect.left+1&&Math.abs(sendRect.top-newRect.top)<1&&$('chatNew').closest('.v2-ai-composer'),'new chat sits beside send button in composer');
        hitVisible($('chatNew'),'new chat beside send');
        ok($('chatNew').scrollWidth<=$('chatNew').clientWidth+1,'new chat label unclipped beside send');
        const left=$('chatConversationToggle').getBoundingClientRect();
        const rename=$('chatRename'),badge=rename.getBoundingClientRect();
        ok(!document.querySelector('.chat-conversation-current')&&$('chatCurrentConversationLabel').contains($('chatConversationTitle'))&&
          badge.left>left.right&&Math.abs(left.top-badge.top)<1,'single title row contains rename');
        hitVisible(rename,'current conversation rename');
        assertVisibleTools($('chatConversationToggle'),[rename],'conversation rename');
        rename.click();
        ok(chatRenameTarget?.id===chatConversations.active&&document.activeElement===chatRenameTarget.input&&
          shown($('chatConversationList')),'rename from closed picker opens and focuses the active conversation');
        chatRenameTarget.input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
        ok(!chatRenameTarget,'rename Escape still cancels editing');
        $('chatConversationToggle').click();
        ok($('chatConversationList').hidden&&$('chatConversationToggle').getAttribute('aria-expanded')==='false','conversation picker closes after rename');
        $('chatConversationTitle').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
        ok(chatRenameTarget?.id===chatConversations.active&&document.activeElement===chatRenameTarget.input,'double-click title edits the current conversation');
        chatRenameTarget.input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
        setChatConversationListOpen(false);
        $('chatConversationToggle').click();
        ok(shown($('chatConversationList'))&&$('chatConversationToggle').getAttribute('aria-expanded')==='true','conversation menu opens actions and history');
      }
      const newControls=mode==='normal'?['chatNewReplaceOldToggle']:['conciseChatPicker','conciseChatNew','conciseChatNewReplaceOldToggle','conciseChatDelete'];
      const controls=newControls.map($),boxes=controls.map(node=>node.getBoundingClientRect());
      for(const [i,node] of controls.entries()){
        hitVisible(node,'new window control '+mode+' '+node.id);
        if(node.tagName!=='SELECT')ok(node.scrollWidth<=node.clientWidth+1,'new window label unclipped '+node.id+' '+mode);
        if(i&&mode!=='normal')ok(boxes[i].left>=boxes[i-1].right&&Math.abs(boxes[i].top-boxes[i-1].top)<1,'window controls on one non-overlapping line '+mode+' '+node.id);
      }
      if(mode==='normal'){
        ok($('chatNew').getBoundingClientRect().top>=$('chatNewReplaceOldToggle').getBoundingClientRect().bottom,'direct new-chat action sits below conversation settings beside send');
      }
      const newToggle=controls.find(node=>node.classList.contains('chat-new-replace-toggle'));
      for(const state of [true,false]){
        bindChatNewReplaceOld(state);for(const animation of newToggle.getAnimations())animation.finish();
        const colors=getComputedStyle(newToggle),fg=luminance(colors.color),bg=luminance(colors.backgroundColor);
        ok((Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)>=4.5,'new replace contrast '+mode+' '+state);
      }
      if(mode==='normal')$('chatConversationToggle').click();
      ok(shown(quickBar)&&quickBar.closest('.v2-ai-composer'),'quick bar visible inside composer '+mode);
      const chatBounds=$('chatPanel').getBoundingClientRect(),dock=quickBar.closest('.v2-ai-composer');
      ok(getComputedStyle(dock).position==='relative'&&getComputedStyle(dock).margin==='0px'&&
        [$('aiChatMode'),document.querySelector('.chat-conversations')].every(el=>getComputedStyle(el).position!=='sticky'),
        'no opposing sticky chat regions or negative margins '+mode);
      for(const node of [dock,dock.querySelector('.continuous-launch-bar'),quickBar]){
        const r=node.getBoundingClientRect();
        ok(r.top>=chatBounds.top-1&&r.left>=chatBounds.left-1&&r.right<=chatBounds.right+1&&
          r.height>=24&&node.scrollWidth===node.clientWidth,'unclipped composer '+mode+' '+node.className+' '+JSON.stringify(r));
      }
      if(mode!=='normal'){
        ok(!shown($('v2AITarget'))&&shown($('concisePromptContext')),'concise avoids duplicate target '+mode);
        const feed=$('concisePromptFeed').getBoundingClientRect();
        ok(feed.height>=160&&feed.bottom<=quickBar.getBoundingClientRect().top&&getComputedStyle($('concisePromptList')).overflowY==='auto','feed remains comfortable and independently scrollable '+mode+' height '+feed.height);
      }
      for(const button of quickButtons){
        hitVisible(button,'quick chip '+mode+' '+button.dataset.v2AiAction);
        ok(button.scrollWidth<=button.clientWidth+1&&getComputedStyle(button).whiteSpace==='nowrap','chip label fits without clipping '+mode+' '+button.dataset.v2AiAction);
        const style=getComputedStyle(button),fg=luminance(style.color),bg=luminance(style.backgroundColor),border=luminance(style.borderColor);
        ok(solidEdges(style)&&(Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)>=4.5&&(Math.max(border,bg)+.05)/(Math.min(border,bg)+.05)>=3,'readable text and four 1px borders '+mode+' '+button.dataset.v2AiAction);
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
        ok(replaceToggle.getAttribute('aria-checked')===String(enabled)&&replaceToggle.classList.contains('is-on')===enabled&&replaceToggle.textContent==='自动清旧冲突 · '+(enabled?'开':'关'),'switch semantics and label '+mode+' '+enabled);
        ok($('chatInput').value===input&&JSON.stringify([...chatInputDrafts])===savedDrafts,'switch never writes or stashes input '+mode+' '+enabled);
        bindV2ReplaceClean(replaceCleanSaved);
        hitVisible(replaceToggle,'replace switch '+mode+' '+enabled);
        ok(replaceToggle.scrollWidth<=replaceToggle.clientWidth+1&&getComputedStyle(replaceToggle).whiteSpace==='nowrap','switch label fits without clipping '+mode+' '+enabled);
        const last=quickButtons.at(-1).getBoundingClientRect(),r=replaceToggle.getBoundingClientRect(),bar=quickBar.getBoundingClientRect();
        ok(bar.width>=265?r.left>=last.right&&Math.abs(r.bottom-last.bottom)<1:r.top>=last.bottom&&Math.abs(r.width-bar.width)<1,
          'switch beside the actions or on a full row '+mode);
        if(mode!=='minimum')checkQuickWidths(mode,enabled);
        const style=getComputedStyle(replaceToggle),fg=luminance(style.color),bg=luminance(style.backgroundColor),border=luminance(style.borderColor);
        ok(solidEdges(style)&&(Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)>=4.5&&(Math.max(border,bg)+.05)/(Math.min(border,bg)+.05)>=3,'switch text and four 1px borders '+mode+' '+enabled);
        ok(document.documentElement.scrollWidth<=innerWidth,'quick controls zero page overflow '+mode+' '+enabled);
        if(!enabled)replaceToggle.dataset.offBackground=style.backgroundColor;
        else ok(style.backgroundColor!==replaceToggle.dataset.offBackground,'on and off have distinct visual states '+mode+' '+style.backgroundColor+'/'+replaceToggle.dataset.offBackground);
        bindConciseMode(mode==='normal');
        ok(replaceToggle.getAttribute('aria-checked')===String(enabled),'mode change preserves switch '+mode+' '+enabled);
        bindConciseMode(mode!=='normal');
      }
      hitVisible($('chatSend'),'send button '+mode);
      {
        const input=$('chatInput'),previous=input.value,container=$('aiReferenceCards'),oldCopy=copyText,oldRemove=api.ai_remove_attachment;
        const released=[],clipboard=[],scope=quicktagAIScope();
        const sample={title:'叶片与星空 · '+mode+' · '+'long-title'.repeat(10),positive:'1.2::artist:c, petals::',
          negative:'from behind, close-up',characters:[{name:'甲',positive:'sky',negative:'noise'},{name:'空位',positive:'',negative:''}],
          attachment:{id:'image-'+mode,name:'example.jpg',kind:'image',preview:thumb,size:48}};
        copyText=text=>clipboard.push(text);api.ai_remove_attachment=async id=>released.push(id);
        ok(!!scope&&receiveQuickTagForAI(sample,scope),'website commits to current chat '+mode);
        await settle();
        const summary=container.querySelector('summary');
        ok(shown(container)&&shown(summary)&&summary.textContent.includes('图＋词')&&summary.querySelector('img')&&
          input.value===previous,'visible independent reference and untouched instruction '+mode);
        if(mode!=='normal')ok(!shown($('aiAttachments')),'reference does not unhide ordinary attachments '+mode);
        hitVisible(summary,'reference summary '+mode);
        summary.click();await settle();
        ok(shown(container.querySelector('pre'))&&container.textContent.includes('from behind')&&container.textContent.includes('空位'),
          'expand all fields including empty slots '+mode);
        within(container,'reference expanded '+mode);
        container.querySelector('[data-ref-copy]').click();
        ok(equal(JSON.parse(clipboard[0]),quicktagFullData(sample)),'copy reference without touching instruction '+mode);
        container.querySelector('[data-ref-edit]').click();
        $('aiReferenceText').value='{';$('aiReferenceSave').click();
        ok($('aiReferenceDialog').open&&$('aiReferenceError').textContent,'invalid edit keeps original card '+mode);
        $('aiReferenceText').value=JSON.stringify({...quicktagFullData(sample),negative:'edited text'});
        $('aiReferenceSave').click();await settle();
        ok(!$('aiReferenceDialog').open&&container.textContent.includes('edited text')&&input.value===previous&&sample.negative==='from behind, close-up',
          'edit affects only this reference '+mode);
        const purpose=container.querySelector('select');purpose.value='full';purpose.onchange();await settle();
        const ref=chatReferenceDrafts.get(scope)[0],context={character_limit:22,story:null};
        const automatic=referenceSnapshot(ref,context,draft,effectiveSendFilter(),'替换成画师串里的角色');
        ok(equal(automatic.targets,[null,null])&&equal(automatic.target_modes,[null,null])&&automatic.characters[0].positive==='sky',
          'unmapped full references retain selected fields '+mode);
        const actors={characters:['旧甲','旧乙'].map(name=>newPromptCharacter(name))};
        const mapped={...ref,targets:[1,2].map(id=>referenceTarget(actors.characters,id))};
        const modes=text=>referenceSnapshot(mapped,context,actors,effectiveSendFilter(),text).target_modes;
        ok(equal(modes('角色 1 只换动作，角色 2 替换成参考人物'),['action_only','replace'])&&
           ['不换角色，只换动作','把角色 2 改成侧坐','把角色 2 换成微笑','只换动作，角色 2 不变'].every(text=>
             equal(modes(text),['action_only','action_only'])),'explicit swaps apply only to the named target for this turn '+mode);
        const sparse={...ref,targets:[6,4].map(id=>referenceTarget(actors.characters,id))};
        const [compressed]=referenceSnapshots([sparse],context,actors,effectiveSendFilter(),'新增角色');
        ok(equal(compressed.targets,[4,3])&&equal(sparse.targets.map(t=>t.id),[6,4]),'only sent copies compact new target numbers '+mode);
        container.querySelector('.reference-choices button').click();
        const wireRef=referenceSnapshot(ref,context,draft,effectiveSendFilter(),previous);
        ok(equal(wireRef.targets,[1,2])&&wireRef.image_id===sample.attachment.id,'explicit mapping keeps slots and image pairing '+mode);
        within(container,'expanded role choices '+mode);
        const [one,two]=container.querySelectorAll('.reference-choices select');
        two.value='1';two.onchange();let rejected=false;
        try{referenceSnapshot(ref,context,draft,effectiveSendFilter(),previous);}catch(e){rejected=e.message.includes('唯一');}
        ok(rejected,'duplicate target blocked '+mode);
        one.value='2';one.onchange();
        ok(equal(referenceSnapshot(ref,context,draft,effectiveSendFilter(),previous).targets,[2,1]),'custom mapping retained '+mode);
        rejected=false;
        try{referenceSnapshot(ref,{...context,character_limit:1},draft,effectiveSendFilter(),previous);}catch(e){rejected=e.message.includes('上限');}
        ok(rejected,'model limit checked against current target '+mode);
        rejected=false;
        try{referenceSnapshot(ref,context,{...draft,characters:[newPromptCharacter('changed')]},effectiveSendFilter(),previous);}catch(e){rejected=e.message.includes('重新确认');}
        ok(rejected,'stale target requires reconfirmation '+mode);
        container.querySelector('[data-ref-remove]').click();await settle();
        ok(container.hidden&&input.value===previous&&equal(released,['image-'+mode])&&!aiAttachments.some(a=>a.id==='image-'+mode),
          'remove card and example without touching input '+mode);
        copyText=oldCopy;api.ai_remove_attachment=oldRemove;
      }
      {
        const host=$('aiReferenceCards'),entry=photoFile('photo-'+mode),scope=aiAttachmentScope(),input=$('chatInput');
        const beforeInput=input.value,beforeDraft=clone(draft),prevPreview=api.ai_preview_image_info,prevRemove=api.ai_remove_attachment;
        const previews=[],removed=[];
        api.ai_preview_image_info=async(...args)=>{previews.push(args);return '引用资料：\n{"positive":"filtered sky"}';};
        api.ai_remove_attachment=async(...args)=>removed.push(args);
        input.value='';updateAIAttachments(scope,()=>[entry]);await settle();
        const photo=host.querySelector('.ai-image-card'),chooser=photo.querySelector('select');
        ok(shown(photo)&&host.nextElementSibling===input&&photo.textContent.includes('640×896')&&photo.textContent.includes('2 角色')&&
           photo.textContent.includes('watercolor')&&photo.textContent.includes('haze'),'metadata summary adjacent to chat '+mode);
        ok(chooser.value==='info'&&equal([...chooser.options].map(o=>o.text),['仅图片信息','信息＋净图','普通附件']),'three clear modes '+mode);
        ok(!shown($('aiAttachments'))&&shown($('conciseAttach'))===(mode!=='normal'),'regular attachments stay hidden in compact mode '+mode);
        within(host,'image reference list '+mode);within(photo,'image reference card '+mode);
        if(mode==='concise')checkQuickWidths(mode,aiReplaceCleanEnabled);
        for(const node of [...quickButtons,replaceToggle])within(node,'quick action with photo '+mode+' '+node.textContent);
        for(const node of photo.querySelectorAll('button,select'))hitVisible(node,'image reference tool '+mode+' '+node.textContent);
        hitVisible($('aiProvider'),'provider with image '+mode);
        hitVisible($('chatModel'),'model with image '+mode);
        // Full-size attachment cards can exceed the short pane. Scroll the whole
        // normal column, not a sticky composer obscuring the controls above it.
        const reachSend=()=>{
          const panel=$('chatPanel'),send=$('chatSend');
          if(mode==='normal'&&panel.scrollHeight>panel.clientHeight){
            send.scrollIntoView({block:'nearest',behavior:'instant'});
            ok(getComputedStyle(panel).overflowY==='auto'&&
              dock.getBoundingClientRect().top>=panel.getBoundingClientRect().top-1&&
              send.getBoundingClientRect().bottom<=panel.getBoundingClientRect().bottom+1,
              'attachment composer stays unobstructed at the end of the column');
          }
        };
        reachSend();
        hitVisible($('chatSend'),'one-click image send '+mode);
        ok($('chatSend').textContent==='按图信息发送并填入','fill-only action label '+mode);
        draft.count=50;bindAIAutoGeneration(true);
        ok($('chatSend').textContent==='按图信息填入并生成 50 张','two-digit image generation action '+mode);
        hitVisible($('chatSend'),'image generation action '+mode);
        draft.count=beforeDraft.count;bindAIAutoGeneration(false);
        await photo.querySelector('[data-image-preview]').onclick();
        ok($('aiImageInfoDialog').open&&$('aiImageInfoText').textContent.includes('filtered sky')&&!$('aiImageInfoText').textContent.includes('petals')&&
          equal(previews[0].slice(0,5),[entry.id,'info',...scope.workspace])&&equal(previews[0][5],effectiveSendFilter()),'filtered preview uses backend and exact active filter '+mode);
        $('aiImageInfoDialog').close();
        chooser.value='original';chooser.onchange();
        ok(!usesImageInformation(aiAttachments[0])&&host.textContent.includes('未过滤')&&!$('chatSend').textContent.includes('按图信息'),
          'raw attachment warns and disables metadata shortcut '+mode);
        await host.querySelector('[data-ai-remove]').onclick();
        ok(host.hidden&&equal(removed,[[entry.id,...scope.workspace]])&&equal(draft,beforeDraft)&&!input.value,'preview, switching and removal are local and nondestructive '+mode);
        const later=Promise.withResolvers();
        api.ai_preview_image_info=()=>later.promise;
        updateAIAttachments(scope,()=>[entry,photoFile('second'),{id:'text',kind:'text',name:'note.txt'}]);await settle();
        const firstMode=host.querySelector('select'),checking=host.querySelector('[data-image-preview]').onclick();
        firstMode.value='info_image';firstMode.onchange();
        later.resolve('obsolete preview');await checking;
        ok(!$('aiImageInfoDialog').open&&equal([...host.querySelectorAll('select')].map(s=>s.value),['info_image','info']),
          'changing one photo invalidates its old preview and leaves the next mode alone '+mode);
        ok(host.scrollHeight>host.clientHeight,'multiple photos share a scrollable reference area '+mode);
        host.scrollTop=host.scrollHeight;
        reachSend();
        hitVisible(host.lastElementChild.querySelector('[data-image-preview]'),'second photo preview '+mode);
        hitVisible($('chatSend'),'mixed attachment send '+mode);
        updateAIAttachments(scope,()=>[]);
        input.value=beforeInput;api.ai_preview_image_info=prevPreview;api.ai_remove_attachment=prevRemove;
      }
      if(mode==='minimum')ok(Math.abs($('leftSidebar').getBoundingClientRect().width-200)<1,'quick commands tested at actual 200px sidebar');
    }
    conciseWorkspaceLayout=quickLayoutBefore;$('chatInput').value=quickInputBefore;stashChatConversationDraft();bindConciseMode(false);renderWorkspaceLayout();
    {
      const bridge=api,input=$('chatInput'),panel=$('chatPanel'),host=$('aiReferenceCards'),main=$('mainImage');
      const fileDrag=new DataTransfer();
      attachExternalImageDrag(fileDrag,'a','本地');
      ok(!fileDrag.getData('DownloadURL'),'no download when loopback server is absent');
      dragExportBase='http://127.0.0.1:50001/export-drag/test';
      attachExternalImageDrag(fileDrag,'a','CON.png');
      ok(fileDrag.getData('DownloadURL')==='image/png:_CON.png:'+dragExportBase+'/a/_CON.png','Windows reserved file names protected');
      attachExternalImageDrag(fileDrag,'a','a/b:c?.PNG');
      ok(fileDrag.getData('DownloadURL')==='image/png:a_b_c_.png:'+dragExportBase+'/a/a_b_c_.png','Windows separators sanitized and no double extension');
      const downloads=(dt,id)=>dt.getData('DownloadURL').startsWith('image/png:')&&dt.getData('DownloadURL').includes('.png:'+dragExportBase+'/'+id+'/');
      const priorInput=input.value,priorActivate=activateGalleryImage,priorDraftId=draftImageId;
      const reads=[],uploads=[],released=[],unexpected=[];
      const transferEvent=(target,type,dataTransfer,relatedTarget=null)=>{
        const event=new DragEvent(type,{dataTransfer,relatedTarget,bubbles:true,cancelable:true});
        target.dispatchEvent(event);return event;
      };
      const start=node=>{
        const dt=new DataTransfer();
        // Chromium restricts these two setters to trusted drag events. Observe the handler's intent.
        Object.defineProperties(dt,{effectAllowed:{writable:true},dropEffect:{writable:true}});
        ok(!transferEvent(node,'dragstart',dt).defaultPrevented,'drag starts on '+node.id+node.className);
        return dt;
      };
      const over=dt=>{
        ok(transferEvent(panel,'dragenter',dt).defaultPrevented&&transferEvent(input,'dragover',dt).defaultPrevented&&
          panel.classList.contains('file-drag')&&getComputedStyle(panel).outlineStyle==='dashed','assistant highlights and accepts copy');
        transferEvent(panel,'dragleave',dt,input);
        const bounds=panel.getBoundingClientRect();
        input.dispatchEvent(new DragEvent('dragleave',{dataTransfer:dt,bubbles:true,clientX:bounds.left+2,clientY:bounds.top+2}));
        ok(panel.classList.contains('file-drag'),'moving inside assistant retains highlight');
      };
      const release=dt=>{
        ok(transferEvent(input,'drop',dt).defaultPrevented&&!panel.classList.contains('file-drag')&&!galleryDrag&&!artistGalleryDrag&&
          !$('imageStage').classList.contains('dragover')&&!document.querySelector('.folder-drop-hover,#gallery .dragging'),
          'drop consumes native text/files and clears drag state before async work');
      };
      const message=()=>calls.findLast(c=>c[0]==='toast')[1];
      const clearCards=async()=>{
        while(host.querySelector('[data-ref-remove]'))await host.querySelector('[data-ref-remove]').onclick();
        for(const item of [...aiAttachments])await removeAIFile(item,aiAttachmentScope());
        ok(host.hidden&&!aiAttachments.length,'all dropped material can be removed independently');
      };
      activateGalleryImage=async id=>unexpected.push(['activate',id]);
      api=galleryCacheAPI({...bridge,
        image:async id=>({...allImages.find(item=>item.id===id),image:thumb,snapshot:clone(window.__newDraftCase.original)}),
        set_ai_chat_mode:async mode=>mode,
        ai_gallery_reference:async (id,pixelsOnly)=>{
          reads.push(id);
          ok(!pixelsOnly,'both chat modes read gallery prompts with the clean example');
          return clone(galleryRefs[id]);
        },
        ai_import_attachment_bytes:async(name,data,...owner)=>{
          uploads.push({name,data,owner});
          return name==='metadata.png'?photoFile('metadata'):{kind:name==='note.txt'?'text':'image',name,preview:thumb,id:'upload-'+uploads.length};
        },
        ai_remove_attachment:async(id,...owner)=>released.push([id,...owner]),
        save_concise_mode:async enabled=>enabled,
        ai_ask:async()=>unexpected.push('send'),import_bytes:async()=>unexpected.push('import'),
        delete_image:async()=>unexpected.push('delete'),delete_images:async()=>unexpected.push('delete batch')
      });
      ok(APP_GUIDE_ITEMS.some(item=>item.title.includes('图库图片')&&item.text.includes('引用资料卡')&&item.text.includes('无词图片')),
        'guide distinguishes references from image-only attachments');
      showLeftPanel('chat');draftImageId=null;
      for(const mode of ['normal','concise']){
        bindConciseMode(mode==='concise');await seed();await selectImage('a');await settle();
        const initial=selected,before=clone(draft),scope=aiAttachmentScope(),moves=countCalls('move'),orders=countCalls('reorder');
        const cards=()=>chatReferenceDrafts.get(scope.key)||[];
        const unchanged=()=>{
          ok(selected===initial&&equal(draft,before)&&draftImageId===null&&input.value==='  保留现有输入  '&&
            !unexpected.length&&countCalls('move')===moves&&countCalls('reorder')===orders&&!armedDelete&&!pendingDelete&&
            !aiAttachmentPending.has(scope.key),'no navigation, delete, folder move, edit or automatic send '+mode+' '+unexpected);
          for(const node of [panel,host,$('aiAttachments'),$('conciseAttachments'),...host.children].filter(shown))
            aiDrops.overflow=Math.max(aiDrops.overflow,node.scrollWidth-node.clientWidth);
          aiDrops[mode]++;
        };
        input.value='  保留现有输入  ';
        const checkCard=(card,id,owner=scope)=>{
          const ref=galleryRefs[id],file=aiAttachments.find(item=>item.referenceId===card.id);
          ok(card.scope.key===owner.key&&card.title===ref.title&&equal(card.prompt,ref.prompt)&&file.id===card.attachment.id&&
            equal(uploads[Number(file.id.split('-')[1])-1].owner,owner.workspace),'full four fields, exact role slots and paired clean example '+id+' '+mode);
        };
        await switchAIChatMode('pure_chat');
        input.value='按资料改图';
        const pureScope=aiAttachmentScope();
        const checkPureDrop=async label=>{
          ok(isPureChat()&&shown(host)&&input.value==='按资料改图'&&!galleryDrag&&selected===initial&&equal(draft,before)&&
            !unexpected.length&&countCalls('move')===moves&&!aiAttachmentPending.has(pureScope.key),
            'pure drop stages a card without changing the editor, input or selection '+mode+' '+label);
          for(const node of [host,...host.children])aiDrops.overflow=Math.max(aiDrops.overflow,node.scrollWidth-node.clientWidth);
          aiDrops.pure++;await clearCards();
        };
        for(const [source,id] of [[main,'a'],[imageButton('b'),'b']]){
          const drag=start(source);over(drag);release(drag);await settle();
          checkCard(chatReferenceDrafts.get(pureScope.key)[0],id,pureScope);
          ok(host.querySelector('summary img')&&equal(JSON.parse(host.querySelector('pre').textContent),galleryRefs[id].prompt)&&
            uploads.at(-1).data===galleryRefs[id].ai_image.split(',')[1]&&!cards().length&&!message().includes('只换画风'),
            'pure gallery card shows all fields without recommending hidden writing shortcuts '+mode+' '+id);
          await checkPureDrop(id);
        }
        showArtistPanel(false);
        for(const artist of artistStyles.slice(0,2)){
          const drag=start($('artistList').querySelector('[data-id="'+artist.id+'"]'));
          over(drag);release(drag);await settle();
          const [card]=chatReferenceDrafts.get(pureScope.key);
          ok(equal(card.prompt,artist.prompt_data||{positive:artist.text,negative:'',characters:[]})&&
            !!card.attachment===artist.has_example,'pure artist references keep text with or without an example '+mode);
          await checkPureDrop(artist.id);
        }
        closeArtistPanel();
        const metadata=new DataTransfer();metadata.items.add(new File(['metadata'],'metadata.png',{type:'image/png'}));
        over(metadata);release(metadata);while(chatBusy)await tick();
        ok(usesImageInformation(aiAttachments[0])&&host.querySelector('select').value==='info'&&host.textContent.includes('gloves'),
          'pure photo drop defaults to an information card including the final character '+mode);
        await checkPureDrop('image metadata');
        await switchAIChatMode('prompt');
        ok(!isPureChat()&&input.value==='  保留现有输入  ','switch back restores prompt draft before reference drops '+mode);
        const mainDrag=start(main);
        ok(shown(main)&&main.draggable&&mainDrag.effectAllowed==='copyMove'&&!galleryDrag&&mainDrag.getData(GALLERY_DRAG_MIME)==='a'&&downloads(mainDrag,'a'),
          'main stage copies the saved ID and offers a lossless external PNG '+mode);
        mainDrag.items.add(new File(['native image bytes'],'native.png',{type:'image/png'}));
        over(mainDrag);ok(mainDrag.dropEffect==='copy','assistant chooses copy '+mode);release(mainDrag);await settle();
        checkCard(cards()[0],'a');
        ok(shown(host)&&host.querySelector('summary img')&&host.textContent.includes('night garden')&&host.textContent.includes('scarf')&&
          uploads.at(-1).data===galleryRefs.a.ai_image.split(',')[1],'active AI version and JPEG, never selected.image '+mode);
        unchanged();await clearCards();
        ok(transferEvent($('previewImage'),'dragstart',new DataTransfer()).defaultPrevented,'large preview keeps pan instead of HTML drag '+mode);
        const single=start(imageButton('b'));
        ok(single.effectAllowed==='copyMove'&&single.getData(GALLERY_DRAG_MIME)==='b'&&downloads(single,'b'),'single thumbnail permits external copy and internal move');
        over(single);release(single);imageButton('b').click();await settle();
        checkCard(cards()[0],'b');
        ok(message().includes('湖畔')&&message().includes('可点「只换画风 / 只留角色重画」或输入要求'),'single drop receipt names shortcuts '+mode);
        host.querySelector('summary').click();await settle();
        const removeExample=[...host.querySelectorAll('button')].find(b=>b.textContent==='移除例图'),example=cards()[0].attachment.id;
        ok(equal(JSON.parse(host.querySelector('pre').textContent),galleryRefs.b.prompt)&&shown(host.querySelector('pre'))&&
          removeExample,'inspect all prompts including last negative-only role '+mode);
        await removeExample.onclick();
        ok(cards().length===1&&equal(cards()[0].prompt,galleryRefs.b.prompt)&&!host.querySelector('summary img')&&!aiAttachments.length&&
          equal(released.at(-1),[example,...scope.workspace]),'remove only gallery example, keep complete reference '+mode);
        unchanged();await clearCards();
        batchSelecting=true;batchSelection=new Set(['b','a']);renderGallery();
        const batch=start(imageButton('a'));
        ok(batch.effectAllowed==='copyMove'&&equal(JSON.parse(batch.getData(GALLERY_DRAG_MIME)),['b','a'])&&downloads(batch,'b'),'multi drag encodes ordered moveIds and exports first PNG');
        over(batch);release(batch);await settle();
        ok(cards().length===2&&equal(reads.slice(-2),['b','a'])&&equal([...batchSelection],['b','a'])&&host.querySelectorAll('summary img').length===2,
          'one ordered card per selected image, selection retained '+mode);
        checkCard(cards()[0],'b');checkCard(cards()[1],'a');unchanged();await clearCards();
        batchSelection=new Set(['b','c','a']);renderGallery();
        const mixed=start(imageButton('c'));over(mixed);release(mixed);await settle();
        ok(cards().length===2&&equal(reads.slice(-3),['b','c','a'])&&equal(aiAttachments.map(file=>!!file.referenceId),[true,false,true])&&
          shown($(mode==='normal'?'aiAttachments':'conciseAttachments'))&&message().includes('另附 1 张无词参考图'),
          'mixed selection keeps image-only attachment between both reference examples '+mode);
        checkCard(cards()[0],'b');checkCard(cards()[1],'a');unchanged();await clearCards();
        cancelGallerySelection();
        const plain=dragStart('c');over(plain);release(plain);await settle();
        ok(host.hidden&&!cards().length&&aiAttachments.length===1&&!aiAttachments[0].referenceId&&
          shown($(mode==='normal'?'aiAttachments':'conciseAttachments'))&&uploads.at(-1).data===galleryRefs.c.ai_image.split(',')[1]&&
          message().includes('暂无保存提示词')&&message().includes('已作为参考图片'),'wordless gallery image becomes ordinary clean attachment '+mode);
        unchanged();await clearCards();
        showArtistPanel(false);
        for(const artist of artistStyles.slice(0,2)){
          const node=$('artistList').querySelector('[data-id="'+artist.id+'"]'),dt=start(node),imports=artistImports.length;
          ok(dt.getData(ARTIST_DRAG_MIME)===artist.id,'internal artist payload');
          over(dt);release(dt);await settle();
          const expected=artist.prompt_data||{positive:artist.text,negative:'',characters:[]};
          ok(cards().length===1&&equal(cards()[0].prompt,expected)&&!!cards()[0].attachment===artist.has_example&&
            artistImports.length===imports&&$('artistGalleryDropHint').hidden&&!viewer.classList.contains('artist-drop-ready'),
            'artist card with or without example goes only to AI '+mode);
          unchanged();await clearCards();
          node.querySelector('[data-artist-ai]').click();await settle();
          ok(shown(host)&&cards().length===1&&equal(cards()[0].prompt,expected)&&
            !!cards()[0].attachment===artist.has_example&&!!host.querySelector('summary img')===artist.has_example&&
            equal(draft,before)&&input.value==='  保留现有输入  '&&!unexpected.length&&!$('promptPasteDialog').open,
            'AI 填入 stages the complete artist reference without inserting or sending '+mode);
          await clearCards();
        }
        closeArtistPanel();
        const os=new DataTransfer();os.items.add(new File(['local'],'note.txt',{type:'text/plain'}));
        $('imageStage').classList.add('dragover');over(os);release(os);
        while(chatBusy)await tick();
        ok(host.hidden&&aiAttachments[0]?.kind==='text'&&uploads.at(-1).data===btoa('local')&&equal(uploads.at(-1).owner,scope.workspace),
          'OS file still follows ordinary attachment handling '+mode);
        unchanged();await clearCards();
        const leave=start(imageButton('b'));over(leave);transferEvent(panel,'dragleave',leave,$('gallery'));
        ok(!galleryDrag&&!panel.classList.contains('file-drag')&&$('galleryDropHint').hidden,'leaving cleans AI and gallery marks');
        transferEvent($('gallery'),'dragenter',leave);const folder=capsule('乙');
        transferEvent(folder,'dragover',leave);
        ok(leave.dropEffect==='move'&&folder.classList.contains('folder-drop-hover'),'returning to folder restores move');
        await drop(folder,leave);
        ok(countCalls('move')===moves+1&&allImages[1].folder==='乙','passing assistant never breaks folder move '+mode);
        await seed();
        const back=start(imageButton('a'));over(back);transferEvent(panel,'dragleave',back,$('gallery'));
        const target=imageButton('c');transferEvent(target,'dragenter',back);await drop(target,back);
        ok(countCalls('reorder')===orders+1&&equal(images.map(im=>im.id),['b','a','c'])&&!galleryDrag,
          'returning to gallery still persists thumbnail order '+mode);
        const cancel=start(imageButton('b'));over(cancel);transferEvent(imageButton('b'),'dragend',cancel);
        ok(!galleryDrag&&!panel.classList.contains('file-drag')&&!host.children.length,'cancelled drag leaves no highlight or card '+mode);
      }
      await seed();await selectImage('a');
      const scope=aiAttachmentScope(),key=scope.key,read=api.ai_gallery_reference,upload=api.ai_import_attachment_bytes;
      const empty=()=>!chatReferenceDrafts.has(key)&&!(chatAttachmentDrafts.get(key)||[]).length&&
        !aiAttachmentPending.has(key)&&host.hidden&&!aiAttachments.length;
      for(const change of ['image','workspace','conversation','mode']){
        const delayed=Promise.withResolvers(),ready=Promise.withResolvers(),prior=released.length;
        const owner=scope.workspace,chat=chatConversations.active,workspace=aiWorkspaceId;
        batchSelecting=true;batchSelection=new Set(['b','a']);renderGallery();
        api.ai_import_attachment_bytes=async(...args)=>{
          const file=await upload(...args);
          if(uploads.at(-1).data===galleryRefs.a.ai_image.split(',')[1]){ready.resolve();await delayed.promise;}
          return file;
        };
        release(dragStart('b'));await ready.promise;
        ok(host.hidden&&!aiAttachments.length&&aiAttachmentPending.has(key),'batch not partially published during '+change);
        const readCount=reads.length;release(dragStart('a'));
        ok(message().includes('正忙')&&reads.length===readCount,'second drop while reading is refused');
        if(change==='image')await selectImage('c');
        if(change==='workspace'){aiWorkspaceId='image:elsewhere';++aiWorkspaceRevision;}
        if(change==='conversation')chatConversations.active='another-chat';
        if(change==='mode')bindConciseMode(false);
        delayed.resolve();await settle();
        ok(empty()&&!chatReferenceDrafts.has(quicktagAIScope())&&released.length===prior+2&&
          released.slice(-2).every(row=>equal(row.slice(1),owner)),'stale '+change+' drop releases both scoped receipts, no partial writes');
        aiWorkspaceId=workspace;chatConversations.active=chat;bindConciseMode(true);await selectImage('a');cancelGallerySelection();
      }
      api.ai_import_attachment_bytes=upload;
      const late=Promise.withResolvers(),uploadCount=uploads.length;
      api.ai_gallery_reference=()=>late.promise;
      release(start(main));await selectImage('b');late.resolve(galleryRefs.a);await settle();
      ok(empty()&&uploads.length===uploadCount,'switching images before prompt read skips the upload');
      const flip=Promise.withResolvers();
      api.ai_gallery_reference=()=>flip.promise;release(start(main));
      $('conciseModeToggle').click();await settle();$('conciseModeToggle').click();await settle();
      flip.resolve(galleryRefs.b);await settle();
      ok(conciseModeEnabled&&empty()&&uploads.length===uploadCount,'quick mode switch and back still invalidates a pending drop');
      const discarded=released.length;
      api.ai_gallery_reference=async id=>{if(id==='a')throw new Error('测试：原图不可读');return read(id);};
      batchSelecting=true;batchSelection=new Set(['b','a']);renderGallery();release(dragStart('a'));await settle();
      ok(empty()&&released.length===discarded+1&&message().includes('原图不可读'),'failed second read removes first example without partial cards');
      cancelGallerySelection();
      api.ai_gallery_reference=read;
      const sample=api.artist_style_example,artistWait=Promise.withResolvers(),beforeArtist=uploads.length;
      api.artist_style_example=()=>artistWait.promise;
      release(start($('artistList').querySelector('.artist-card')));bindConciseMode(false);artistWait.resolve(thumb);await settle();
      ok(empty()&&uploads.length===beforeArtist,'late artist example after mode change cannot write a card');
      api.artist_style_example=sample;
      const osWait=Promise.withResolvers(),osReady=Promise.withResolvers(),os=new DataTransfer();
      os.items.add(new File(['local'],'note.txt',{type:'text/plain'}));
      api.ai_import_attachment_bytes=async(...args)=>{
        const file=await upload(...args);osReady.resolve(file.id);await osWait.promise;return file;
      };
      release(os);const osId=await osReady.promise;
      bindConciseMode(true);osWait.resolve();await settle();
      ok(empty()&&!chatBusy&&equal(released.at(-1),[osId,...scope.workspace]),'stale OS upload also released in original scope');
      api.ai_import_attachment_bytes=upload;bindConciseMode(false);
      const attempts=reads.length;chatBusy=true;release(dragStart('b'));chatBusy=false;
      ok(empty()&&reads.length===attempts&&message().includes('正忙'),'busy assistant gives feedback without reading');
      const [workspaceId,pid,cid]=scope.workspace;
      aiRequests.set('running-drop',{workspaceId,pid,cid,running:true});
      release(start(main));aiRequests.delete('running-drop');
      ok(empty()&&reads.length===attempts&&message().includes('正忙'),'running request in this conversation blocks drop');
      const tampered=dragStart('b');tampered.setData(GALLERY_DRAG_MIME,'a');release(tampered);
      ok(empty()&&reads.length===attempts&&message().includes('重新拖入'),'mismatched drag payload rejected');
      for(const id of 'defghi')allImages.push({...allImages[0],id,title:'图片'+id});
      await refreshImages();$('batchSelectBtn').click();$('selectAllImages').click();
      ok(batchSelection.size===9,'nine visible images selected through the gallery controls');
      release(dragStart('a'));await settle();
      ok(empty()&&message().includes('8 张')&&reads.length===attempts,'more than eight rejected before any gallery read');
      cancelGallerySelection();
      for(let i=0;i<7;i++)receiveQuickTagForAI({title:'existing',...galleryRefs.a.prompt},key);
      const prior=released.length;
      batchSelecting=true;batchSelection=new Set(['b','a']);renderGallery();
      release(dragStart('a'));await settle();
      ok(chatReferenceDrafts.get(key).length===7&&!aiAttachments.length&&released.length===prior+1&&message().includes('8 张'),
        'remaining card capacity rejects whole batch and releases prepared example');
      cancelGallerySelection();await drop(panel,dragStart('a'));
      ok(chatReferenceDrafts.get(key).length===8&&host.children.length===8&&host.scrollHeight>host.clientHeight,'eighth card fits scroll area');
      await clearCards();
      originalClearImage();
      ok($('zoomImageBtn').disabled&&!shown($('zoomImageBtn')),'empty preview removes zoom entirely');
      ok(!main.draggable&&transferEvent(main,'dragstart',new DataTransfer()).defaultPrevented,'empty main preview cannot start a drag');
      allImages[2].missing=true;invalidateGalleryImages(['c']);await selectImage('c');
      ok($('zoomImageBtn').disabled&&!shown($('zoomImageBtn'))&&$('imageEditTools').disabled,'missing file removes zoom and disables all image tools');
      ok(main.hidden&&!main.draggable&&transferEvent(main,'dragstart',new DataTransfer()).defaultPrevented,'missing main preview cannot start a drag');
      api=bridge;input.value=priorInput;draftImageId=priorDraftId;activateGalleryImage=priorActivate;
      await seed();bindConciseMode(false);
    }
    for(const concise of [false,true]){
      bindConciseMode(concise);closeArtistPanel();closeArtistPreview();
      ok(shown($('artistQuickBtn'))&&shown($('seamlessDirectDelete')),'artist and direct-delete controls visible mode '+concise);
      const heading=document.querySelector('.viewer-heading');within(heading,'viewer heading mode '+concise);
      const headingRects=[...heading.querySelectorAll('h2,button,label')].filter(shown).map(node=>node.getBoundingClientRect());
      ok(Math.max(...headingRects.map(r=>r.top))<Math.min(...headingRects.map(r=>r.bottom)),'viewer actions stay on a single line mode '+concise);
      ok(['newDraftBtn','editorMoreBtn','moveImageBtn','previewMoreBtn'].every(id=>shown($(id)))&&
        ['copyAll','promptPasteBtn'].every(id=>!shown($(id))&&$('editorMoreMenu').contains($(id)))&&
        ['coreExportBtn','aiPasteBtn','inspectBtn'].every(id=>!shown($(id))),'direct tools and folded actions in both modes '+concise);
      $('artistQuickBtn').click();ok(shown($('artistPanel'))&&!shown(document.querySelector('.editor-scroll')),'artist click opens usable panel mode '+concise);
      for(const id of ['artistPanel','artistSearch','artistSections','artistList'])within($(id),id+' mode '+concise);
      const artistNav=$('artistSections').firstElementChild;
      $('artistSearch').value='无例图';$('artistSearch').dispatchEvent(new Event('input',{bubbles:true}));
      await new Promise(resolve=>setTimeout(resolve,120));
      ok(artistNav===$('artistSections').firstElementChild,'artist search retains category controls');
      ok($('artistList').querySelectorAll('.artist-card').length===1,'artist search works mode '+concise);
      $('artistSearch').value='';$('artistSearch').dispatchEvent(new Event('input',{bubbles:true}));
      $('artistSections').querySelector('[data-section="v5_artist"]').click();
      ok(artistSection==='v5_artist','artist category switches mode '+concise);
      draftImageId=null;chunkTarget=null;draft.positive='base prompt';renderDraft();
      const detail=$('artistList').querySelector('[data-id="'+'a2'.padEnd(24,'0')+'"] [data-artist-preview]');
      detail.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));detail.click();
      const previewAI=$('artistPreviewAI');
      ok(shown(previewAI)&&previewAI.parentElement.firstElementChild===previewAI&&previewAI.classList.contains('accent-btn')&&
        previewAI.textContent==='AI 填入'&&shown($('artistPreviewCopy'))&&shown($('artistPreviewInsert')),
        'artist details put AI first and retain copy and insert '+concise);
      $('artistPreviewInsert').click();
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
    const savedImagesAPI=api.gallery_snapshot,savedFoldersAPI=api.folders,savedDeleteAPI=api.delete_images,savedDeleteOneAPI=api.delete_image;
    const savedRenderGallery=renderGallery,savedActivate=activateGalleryImage,savedClearImage=clearImage;
    let imagesReads=0,foldersReads=0,galleryRenders=0;
    api.gallery_snapshot=async(...args)=>{imagesReads++;return savedImagesAPI(...args);};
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
    api.gallery_snapshot=savedImagesAPI;api.folders=savedFoldersAPI;api.delete_images=savedDeleteAPI;api.delete_image=savedDeleteOneAPI;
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
    {
      const before=countCalls('thumbs');
      ok(originalThumbs.size===150&&![...originalThumbImages.values()].some(node=>node.hasAttribute('src')),'150 metadata cards mount before any thumbnail bytes');
      onGalleryVisibility([...originalThumbs.values()].slice(0,50).map(target=>({target,isIntersecting:true})));
      await settle();
      const reads=calls.filter(row=>row[0]==='thumbs').slice(before).map(row=>row[1]);
      ok(equal(reads.slice(0,3).map(ids=>ids.length),[24,24,2])&&reads.every(ids=>ids.length<=24),'one viewport queue splits thumbnail reads into batches of 24');
      ok(originalThumbImages.get('nav-40').src===thumb&&!originalThumbImages.get('nav-149').hasAttribute('src'),'offscreen thumbnails stay unloaded');
    }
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

    {
      const gallery=$('gallery'),active=folderJump('nav-0'),jump=folderJump('nav-2'),card=jump.parentElement;
      const shownJump=b=>!b.hidden&&getComputedStyle(b).opacity==='1'&&getComputedStyle(b).pointerEvents==='auto';
      ok(active.matches('button.thumb-folder-jump[type=button]')&&active.textContent==='📁 甲'&&
        card===imageButton('nav-2').parentElement&&card.querySelector(':scope > .thumb-delete')&&!jump.closest('.thumbnail'),
        'dock folder pill is an independent button beside the thumbnail and trash');
      ok(shownJump(active)&&!jump.hidden&&getComputedStyle(jump).opacity==='0'&&getComputedStyle(jump).pointerEvents==='none',
        'all view shows active card shortcut but idle cards intercept no clicks');
      imageButton('nav-2').focus({preventScroll:true});
      ok(shownJump(jump)&&getComputedStyle(jump).left==='4px','keyboard focus reveals the shortcut without selecting the image');
      const row=images[2],longName='变种'.repeat(16);
      Object.assign(row,{folder:'甲/'+longName,favorite:true,continuous:{mode:'novel',frame:1,total:7}});patchGalleryCard(row);
      const bounds=jump.getBoundingClientRect(),style=getComputedStyle(jump);
      ok(jump.textContent==='📁 '+longName&&jump.title==='切入所属文件夹：甲/'+longName&&style.textOverflow==='ellipsis'&&
        style.left==='22px'&&style.top==='4px'&&bounds.left>=card.querySelector('.thumbnail>span').getBoundingClientRect().right&&
        bounds.right<=card.querySelector('.thumb-delete').getBoundingClientRect().left&&bounds.bottom<=card.querySelector('.thumb-seq').getBoundingClientRect().top,
        'long subfolder name keeps its full path and avoids star, delete and sequence badge: '+JSON.stringify({
          left:style.left,top:style.top,text:jump.textContent,box:bounds,star:card.querySelector('.thumbnail>span').getBoundingClientRect(),
          trash:card.querySelector('.thumb-delete').getBoundingClientRect(),sequence:card.querySelector('.thumb-seq').getBoundingClientRect()}));
      Object.assign(row,{folder:'甲',favorite:false,continuous:null});patchGalleryCard(row);
      ok(getComputedStyle(jump).left==='4px'&&jump.textContent==='📁 甲','unfavorite and folder change patch the existing pill');
      const before=countCalls('browse'),writes=countCalls('archive'),loads=loadRPCs.length;
      $('batchSelectBtn').click();jump.click();
      ok([...gallery.querySelectorAll('.thumb-folder-jump')].every(b=>b.hidden)&&!batchSelection.size,'batch mode hides and ignores every pill');
      $('cancelImageSelection').click();
      const transfer=dragStart('nav-0');jump.click();
      imageButton('nav-0').dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:transfer}));
      jump.click();galleryIgnoreClickUntil=0;
      deletingImage=true;jump.click();deletingImage=false;
      switchingImage=true;jump.click();switchingImage=false;await settle();
      ok(countCalls('browse')===before&&galleryFolder===null&&loadRPCs.length===loads&&!pendingDelete&&!armedDelete,
        'drag, post-drag click, delete and switch locks neither browse nor activate');
      const scroll=Element.prototype.scrollIntoView,locates=[];
      Element.prototype.scrollIntoView=function(options){
        if(this===card)locates.push(options.behavior);
        scroll.call(this,options);
      };
      archiveFolder='乙';jump.click();await settle();
      ok(galleryFolder==='甲'&&selected.id==='nav-2'&&draftImageId==='nav-2'&&loadRPCs.length===loads+1&&
        imageButton('nav-2').matches('.active[aria-current=true]')&&locates.at(-1)==='smooth'&&archiveFolder==='乙',
        'unselected card jumps to its folder, activates that exact draft once and scrolls to it');
      ok([...gallery.querySelectorAll('.thumb-folder-jump')].every(b=>b.hidden),'pure folder view hides all redundant shortcuts');
      $('imageSearch').value='Nav';$('imageSearch').oninput();
      ok(shownJump(jump),'a search exposes the active shortcut before debounce');
      galleryCharacter='角色甲';galleryLineage='@roots';favoriteOnly=true;$('favoriteFilter').textContent='★';
      jump.click();await settle();Element.prototype.scrollIntoView=scroll;
      ok(equal(galleryView(),{query:'',favorite:false,folder:'甲',lineage:null,character:null})&&jump.hidden&&
        locates.length===2&&loadRPCs.length===loads+1&&countCalls('archive')===writes&&archiveFolder==='乙',
        'selected card clears search, character, lineage and favorites without reloading the draft or changing archive');
      archiveFolder='甲';await resetGalleryFilters();
      const write=api.set_gallery_folder,delay=Promise.withResolvers();
      api.set_gallery_folder=()=>delay.promise;
      const slow=gallery.onclick({target:active});await activateGalleryImage('nav-3');
      delay.resolve();await slow;api.set_gallery_folder=write;
      ok(selected.id==='nav-3'&&draftImageId==='nav-3','a slow folder jump cannot overwrite a newer thumbnail click');
      await resetGalleryFilters();
    }

    invalidateGalleryImages();let releaseSlowImage;
    holdImage=id=>id==='nav-0'?new Promise(resolve=>{releaseSlowImage=resolve;}):Promise.resolve();
    const slowA=activateGalleryImage('nav-0');await settle();const fastB=activateGalleryImage('nav-1');await fastB;
    ok(selected.id==='nav-1'&&draftImageId==='nav-1'&&!switchingImage,'B becomes active before slow A image RPC resolves');
    ok(!$('positive').closest('[inert]'),'latest completed local switch unlocks editor even while old request is pending');
    releaseSlowImage();await slowA;holdImage=null;
    ok(selected.id==='nav-1'&&draftImageId==='nav-1'&&draft.positive==='prompt 1','late A response cannot flash back or replace B draft');
    invalidateGalleryImages();let releaseSlowDraft;
    holdLoad=id=>id==='nav-2'?new Promise(resolve=>{releaseSlowDraft=resolve;}):Promise.resolve();
    const slowDraftA=activateGalleryImage('nav-2');await settle();
    const newerB=activateGalleryImage('nav-3'),latestC=activateGalleryImage('nav-4');await settle();
    ok(selected.id==='nav-4','latest preview is not held behind slow earlier local draft commit');
    ok(['positive','draftTitle','generateBtn','promptEditorBtn'].every(id=>$(id).closest('[inert]'))&&
      !$('newDraftBtn').closest('[inert]'),'protect edits during an unsettled switch but allow new-draft navigation');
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
    const renameRequests=[];
    api.rename_image=async(id,title)=>{renameRequests.push([id,title]);const im=allImages.find(im=>im.id===id);im.title=title;return clone(im);};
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
    {
      const name=$('imageTitle'),save=$('renameImageBtn'),bar=name.closest('.image-filebar'),original=selected.title;
      const edit=value=>{name.focus({preventScroll:true});name.value=value;name.dispatchEvent(new Event('input',{bubbles:true}));};
      const key=key=>name.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
      const dirty=expected=>[bar,save].every(node=>node.classList.contains('is-dirty')===expected);
      renameRequests.length=0;
      ok($('previewTitleBadge').textContent===original,'preview title mirrors active image');
      $('previewTitleBadge').click();
      ok(document.activeElement===name&&!$('viewerNamingDrawer').hidden,'title badge opens the field');
      key('Escape');
      ok($('viewerNamingDrawer').hidden,'Escape without edits closes naming');
      document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'F2',bubbles:true,cancelable:true}));
      ok(!($('viewerNamingDrawer').hidden)&&document.activeElement===name&&name.selectionStart===0&&name.selectionEnd===name.value.length,
        'F2 opens naming, focuses and selects all');
      assertVisibleTools(name,[save],'image title rename');
      const before=save.getBoundingClientRect();
      edit('  '+original+'  ');name.blur();
      ok(dirty(false)&&!renameRequests.length,'whitespace alone does not rename on blur');
      edit('未提交');
      const after=save.getBoundingClientRect();
      ok(dirty(true)&&opacity(save)==='1'&&save.textContent==='保存'&&['x','y','width','height'].every(k=>Math.abs(after[k]-before[k])<.1),
        'dirty filename highlights save in place');
      key('Escape');await settle();
      ok(!renameRequests.length&&name.value===original&&document.activeElement!==name&&dirty(false),'Escape rolls back without blur-save');
      edit('输入法');name.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));key('Enter');name.blur();
      ok(!renameRequests.length,'IME composition prevents Enter and blur from submitting');
      name.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
      edit('回车提交');key('Enter');name.blur();await settle();
      ok(equal(renameRequests,[['nav-12','回车提交']])&&selected.title==='回车提交'&&dirty(false),'Enter followed by blur saves once');
      edit('失焦提交');name.blur();await settle();
      ok(renameRequests.length===2&&selected.title==='失焦提交'&&dirty(false)&&save.textContent==='改名','blur saves and clears emphasis');
      edit('点按提交');save.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));save.focus({preventScroll:true});
      ok(renameRequests.length===2,'moving focus onto save does not submit early');
      save.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));save.click();await settle();
      ok(renameRequests.length===3&&selected.title==='点按提交'&&dirty(false),'click only submits once');
      edit('切换前未提交');await selectImage('nav-11');name.blur();await settle();
      ok(renameRequests.length===3&&dirty(false)&&name.value===selected.title&&selected.id==='nav-11','selection change clears stale edit without renaming next photo');
      setViewerNamingDrawer(false);
    }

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

    // Batch 2: exercise real input handlers and delayed RPCs against a full window.
    {
      const other=imageButton('nav-39'),otherImg=other.querySelector('img'),entry=galleryImageCache.get('nav-39');
      const observer=new MutationObserver(()=>{throw new Error('unrelated thumbnail reloaded');});
      observer.observe(otherImg,{attributes:true,attributeFilter:['src']});
      const start=countCalls('snapshot');
      const loadBefore=artistLoadVersion;
      const previousStyles=api.artist_styles;
      api.artist_styles=async()=>[...await previousStyles(),{id:'synced',name:'同步',text:'sky',category:'my_favorites',source_key:'gallery:nav-40',thumb}];
      await $('favoriteBtn').onclick();
      api.artist_styles=previousStyles;
      ok(artistLoadVersion===loadBefore+1&&calls.some(c=>c[0]==='toast'&&c[1]==='已收藏并存入「画师串 · 我的收藏」（含完整提示词与例图）'),
        'main favorite refreshes artist library and explains the save');
      ok(selected.favorite&&imageButton('nav-40').querySelector('span').textContent==='★'&&start===countCalls('snapshot'),'favorite patches one star without a gallery query');
      $('imageTitle').value='增量改名';await renameImage();
      ok(imageButton('nav-40').querySelector('.thumb-caption').textContent==='增量改名'&&galleryImageCache.get('nav-39')===entry,'rename changes the caption and preserves unrelated LRU entries');
      const pressed=id=>imageButton(id).getAttribute('aria-pressed')==='true';
      toggleBatchImage('nav-40');toggleBatchImage('nav-44',true);toggleBatchImage('nav-42');
      ok(batchSelection.size===4&&pressed('nav-41')&&!pressed('nav-42')&&pressed('nav-44'),'shift-range followed by independent toggle updates only intended checks');
      $('selectAllImages').click();ok(batchSelection.size===150&&pressed('nav-149'),'select all 150 mounted checkboxes');
      $('clearImageSelection').click();ok(!batchSelection.size&&!pressed('nav-149'),'clear all keeps batch navigation');
      $('cancelImageSelection').click();
      ok([...originalThumbs].every(([id,node])=>imageButton(id)===node&&node.querySelector('img')===originalThumbImages.get(id)),'favorite, rename and all selection paths retain 150 physical buttons and images');

      const writeFavorite=api.favorite;let rejectFavorite;
      api.favorite=()=>new Promise((resolve,reject)=>{rejectFavorite=reject;});
      const pending=$('favoriteBtn').onclick();await selectImage('nav-41');
      rejectFavorite(new Error('denied'));await pending;
      ok(selected.id==='nav-41'&&!selected.favorite&&$('favoriteBtn').textContent==='☆'&&imageButton('nav-40').querySelector('span'),'failed favorite rolls back the target, not the newly selected image');
      const old=$('favoriteBtn').onclick();await tick();
      const latest=$('favoriteBtn').onclick();api.favorite=writeFavorite;
      rejectFavorite(new Error('older write'));await Promise.all([old,latest]);
      ok(!selected.favorite&&!imageButton('nav-41').querySelector('span')&&!favoriteWrites.size,'late favorite failure cannot overwrite newer intent');

      const gallery=$('gallery'),mockOrder=galleryDisplayImages;
      galleryDisplayImages=realGalleryOrder;
      gallery.scrollTop=480;
      const top=gallery.scrollTop,focus=document.activeElement;
      taskIds.add('nav-88');renderGallery();
      ok(top>0&&gallery.scrollTop===top&&gallery.firstElementChild.contains(imageButton('nav-88'))&&!$('galleryPromotion').hidden&&document.activeElement===focus,'task promoted with no focus or scroll jump');
      await Promise.all([queueGalleryRefresh(),queueGalleryRefresh(),queueGalleryRefresh()]);
      ok(countCalls('snapshot')===start+2&&gallery.scrollTop===top&&imageButton('nav-39')===other&&other.querySelector('img')===otherImg,'parallel completions merge into one metadata query without remounting');
      $('galleryPromotion').click();ok(gallery.scrollTop===0&&$('galleryPromotion').hidden,'only explicit promotion link jumps to top');
      taskIds.clear();galleryDisplayImages=mockOrder;renderGallery();
      observer.disconnect();

      await browseFolder('甲');await activateGalleryImage('nav-36');
      await browseFolder('乙');ok(selected.id==='nav-10','first visit uses first image');
      await browseFolder('甲');
      ok(selected.id==='nav-36'&&draftImageId==='nav-36'&&versionSwitches.at(-1)==='nav-36','returning to a folder restores last explicit image with original prompts');
      galleryFolderSelections.set('甲','removed');await browseFolder('甲');
      ok(selected.id==='nav-0','missing remembered image falls back to first visible image');
      await browseFolder(null);

      const previewFixtures=allImages.slice(50,53);
      for(const [i,im] of previewFixtures.entries())im.image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="'+(1600+200*i)+'" height="'+(1200+120*i)+'"/>');
      invalidateGalleryImages(previewFixtures.map(im=>im.id));
      await activateGalleryImage('nav-50');openImagePreview();await $('previewImage').decode();
      await locateAt($('previewImage'),'nav-50');
      zoomImagePreview(1.4);
      const viewport=$('previewViewport');viewport.scrollLeft=510;viewport.scrollTop=320;
      const position=previewPosition(),firstFrame=$('previewImage'),decode=HTMLImageElement.prototype.decode;
      let unlockDecode;
      HTMLImageElement.prototype.decode=function(){
        return new Promise(resolve=>{unlockDecode=resolve;}).then(()=>decode.call(this));
      };
      const stepping=stepImagePreview(1);await settle();
      $('imagePreviewDialog').dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true}));
      ok($('previewImage')===firstFrame&&$('previewDelete').disabled&&!armedDelete&&!pendingDelete&&switchingImage,'old frame remains visible and Delete is blocked during decode');
      await locateAt(firstFrame,'nav-50');
      folderMenu(firstFrame);
      HTMLImageElement.prototype.decode=decode;unlockDecode();await stepping;
      ok(!$('galleryFolderMenu').matches(':popover-open'),'decoded replacement dismisses old frame menu');
      await stepImagePreview(1);
      const after=previewPosition();
      ok(selected.id==='nav-52'&&$('previewImage').dataset.galleryId==='nav-52'&&!$('previewDelete').disabled&&previewScale===1.4&&Math.abs(position.px-after.px)<.003&&Math.abs(position.py-after.py)<.003,'consecutive decoded swaps keep zoom and normalized viewport center');
      $('previewFit').click();ok(previewFit&&previewScale<1,'explicit fit restores full image');
      HTMLImageElement.prototype.decode=function(){
        return new Promise(resolve=>{unlockDecode=resolve;});
      };
      const returning=stepImagePreview(-1);await settle();
      HTMLImageElement.prototype.decode=decode;
      ok(switchingImage&&$('previewDelete').disabled,'previous frame still decoding before click');
      $('previewImage').click();
      ok(!$('imagePreviewDialog').open,'click closes preview synchronously during navigation');
      await settle();
      ok(!switchingImage&&!$('positive').closest('[inert]')&&draftImageId==='nav-51','return releases decode wait without losing the selected draft');
      openImagePreview();const reopened=$('previewImage');
      unlockDecode();await returning;await settle();
      ok($('imagePreviewDialog').open&&$('previewImage')===reopened&&reopened.dataset.galleryId==='nav-51','late decode cannot replace a reopened preview');
      await closeDeleteDialog($('imagePreviewDialog'));
      for(const im of previewFixtures)im.image=thumb;
      invalidateGalleryImages(previewFixtures.map(im=>im.id));
      await activateGalleryImage('nav-40');
    }

    {
      const id=selected.id,oldDraft=draft,oldImage=selected.image,other=imageButton('nav-37');
      const change={index:0,core_id:'slot-A',before:'旧',after:'新',prompt_revision:1,prompt_version:'original'};
      for(const [core_id,name,prompt_revision,prompt_version] of [
        ['slot-A','用户改名',1,'original'],['slot-B','旧',1,'original'],
        ['slot-A','旧',2,'original'],['slot-A','旧',1,'ai']
      ]){
        draft={...oldDraft,characters:[{core_id,name}],prompt_revision,prompt_version};
        applyNamingItem({id,title:'整理结果',folder:'甲',path:'a.png'},[change]);
        ok(draft.characters[0].name===name,'stale role patch rejected '+[core_id,name,prompt_revision,prompt_version].join('/'));
      }
      ok(selected.image===oldImage&&imageButton('nav-37')===other&&imageButton(id).querySelector('.thumb-caption').textContent==='整理结果','lightweight AI receipt patches one title without discarding pixels');
      draft=oldDraft;
      const reads=imageRPCs.length;
      reverseCompareOpen.add(id);
      reversePromptState={image_id:id,example_id:'nav-38',results:[{id:'nav-39',title:'生成结果'}]};
      await renderReverseComparison();
      await locateAt($('reverseCompareExample'),'nav-38');await locateAt($('reverseCompareGenerated'),'nav-39');
      ok(imageRPCs.length===reads&&$('reverseCompareExample').src===thumb&&$('reverseCompareGenerated').src===thumb,'reverse comparison uses thumbnail batch, no raw image RPC');
      reverseCompareOpen.delete(id);reversePromptState=null;
    }

    // Batch 1: exercise real bound inputs and image activation, not just helper return values.
    {
      const generateNow=generate,addSkill=$('aiNewSkillAdd').onclick;
      let generations=0,skills=0;
      generate=()=>generations++;$('aiNewSkillAdd').onclick=()=>skills++;
      const ctrlEnter=(target,prevent=false)=>{
        const event=new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,cancelable:true,bubbles:true});
        if(prevent)event.preventDefault();
        target.dispatchEvent(event);
      };
      $('aiSkillDialog').showModal();
      ctrlEnter($('aiNewSkillInstruction'));ctrlEnter(document.body);
      $('aiSkillDialog').close();ctrlEnter($('positive'),true);ctrlEnter($('presetSearch'));
      ok(skills===1&&generations===0,'Ctrl+Enter stays local to skill, modal, cancelled event and independent text controls');
      ctrlEnter($('positive'));
      ok(generations===1,'ordinary prompt Ctrl+Enter still generates exactly once');
      generate=generateNow;$('aiNewSkillAdd').onclick=addSkill;

      const type=(id,value)=>{$(id).value=value;$(id).dispatchEvent(new Event('input',{bubbles:true}));};
      const longRole='first line\n'+'role details\n'.repeat(80);
      for(const n of [50,51])allImages[n].snapshot.characters=[newPromptCharacter('First'),{...newPromptCharacter('Second'),positive:longRole}];
      await activateGalleryImage('nav-50');
      const tabs=[...$('characterTabs').children],area=$('characterPositive');
      tabs[1].click();area.focus();area.setSelectionRange(3,8,'backward');area.scrollTop=100;
      const top=area.scrollTop;
      tabs[0].click();tabs[1].click();
      ok(top>0&&area.scrollTop===top&&area.selectionStart===3&&area.selectionEnd===8&&area.selectionDirection==='backward'&&document.activeElement===area,'return to slot restores selection, scroll and focus');
      const renderRoles=renderCharacters;
      let renders=0;
      renderCharacters=()=>{renders++;renderRoles();};
      type('characterName','Renamed');
      ok(!renders&&tabs[1].textContent==='Renamed'&&tabs[0]===$('characterTabs').children[0]&&tabs[1]===$('characterTabs').children[1]&&$('characterSendFilterSummary').textContent.includes('Renamed'),'name input updates one reused tab and summary without rerendering roles');
      renderCharacters=renderRoles;
      await activateGalleryImage('nav-51');
      ok(activeCharacter===0,'unvisited image starts in its own first slot');
      await activateGalleryImage('nav-50');
      ok(activeCharacter===1&&area.selectionStart===3&&area.selectionEnd===8&&area.scrollTop===top&&document.activeElement===area,'independent slot and editor position survive a round trip between images');
      ok(versionSwitches.at(-1)==='nav-50'&&$('characterName').value==='Second','returning to an edited image still selects original prompts');

      const writes=saveRPCs.length;
      window.dispatchEvent(new Event('blur'));await saveChain;
      ok(saveRPCs.length===writes,'clean window blur does not write');
      let release;
      holdSave=()=>new Promise(resolve=>{release=resolve;});
      type('draftTitle','rev 1');const first=flush();await settle();
      type('draftTitle','rev 2');release();holdSave=null;await first;
      ok(draftDirty&&$('saveStatus').textContent==='保存中…','earlier completion cannot label a pending revision saved');
      window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('blur'));await saveChain;
      ok(saveRPCs.length===writes+2&&!draftDirty&&saveRPCs.at(-1).value.title==='rev 2'&&$('saveStatus').textContent.includes('已保存'),'repeated blur coalesces pending write and only latest revision reports success');

      const counter=api.prompt_tokens,requests=[];
      api.prompt_tokens=async(model,texts)=>{
        requests.push({model,texts});
        return {counts:Object.fromEntries(Object.entries(texts).map(([id,text])=>[id,text.length])),limit:1};
      };
      clearTimeout(promptTokenTimer);promptTokenCache.clear();
      await updatePromptTokens(++promptTokenSerial);
      const tokenRevision=promptTokenSerial;
      type('seed','42');type('draftTitle','not prompt content');
      ok(promptTokenSerial===tokenRevision,'seed and title do not schedule token work');
      await updatePromptTokens(++promptTokenSerial);
      ok(requests.length===1,'identical composed texts hit token cache');
      draft.characters[1].prompt_chunks.positive=[{id:'test',name:'added',text:'new composition',enabled:true,locked:true}];
      await updatePromptTokens(++promptTokenSerial);
      const composed=composePromptCores(draft).characters[1].positive;
      ok(requests.length===2&&Object.values(requests[1].texts).includes(composed)&&promptTokenData.counts['totalChar1:positive']===composed.length,'tokens use complete composed text including locked chunk');
      await cachedPromptCounts('another-model',{a:composed,b:composed});
      ok(requests.length===3&&Object.keys(requests[2].texts).length===1,'token cache separates models and deduplicates a batch by full text');
      await cachedPromptCounts(draft.model,Object.fromEntries(Array.from({length:280},(_,i)=>[i,'unique'+i])));
      ok(promptTokenCache.size===256,'token LRU has a fixed bound');
      api.prompt_tokens=counter;promptTokenCache.clear();

      openPromptEditor('positive');
      ok(promptTokenData.total.positive>1&&!document.querySelector('.prompt-meter.over-limit,.prompt-mini-token.over-limit,#promptEditorTokens.over-limit')&&
        $('promptEditorTokens').textContent.includes('合计 '+promptTokenData.total.positive+' Tokens'),'token totals remain informational in both editors');
      renders=0;renderCharacters=()=>{renders++;renderRoles();};
      const mirror=$('promptEditorHighlights'),observer=new MutationObserver(()=>{});
      observer.observe(mirror,{childList:true});
      type('promptEditorText','expanded meadow');
      ok(!renders&&$('positive').value==='expanded meadow'&&draft.positive==='expanded meadow'&&!observer.takeRecords().length,'expanded input writes only its own field without hidden mirror churn');
      observer.disconnect();renderCharacters=renderRoles;
      type('promptFind','meadow');type('promptEditorText','meadow, meadow');
      ok(mirror.querySelectorAll('mark').length===2,'expanded live highlighting remains active with a query');
      type('promptFind','');ok(!mirror.hasChildNodes(),'clearing search drops stale marks');
      $('promptEditorDialog').close();await settle();await flushPendingImageDraft();

      const project={id:'story',name:'Story',active:'scene',folder:'甲',scenes:[{
        id:'scene',title:'Scene',status:'draft',state:'',locked:true,parameters:clone(draft),
        basis:{positive:'style',negative:'',characters:[newPromptCharacter('Actor A'),newPromptCharacter('Actor B')]},
        actions:[{positive:'jump',negative:''},{positive:'run',negative:''}],positive:'scene-only',negative:'',image_id:null,images:[]
      }]};
      api.workflow_index=async()=>[project];api.workflow=async()=>clone(project);
      api.workflow_previews=async()=>({scene:{id:null,present:false}});
      api.set_workflow_mode=async()=>true;api.save_workflow=async value=>clone(value);
      bindConciseMode(true);await bindWorkflow({workflow_mode:true,workflow_id:'story'});
      const ordinaryHidden=()=>['.base-section','.character-section'].every(selector=>!shown(document.querySelector(selector)));
      ok(workflowActive&&ordinaryHidden()&&shown($('workflowEditor'))&&shown($('scenePositive')),'concise startup with workflow exposes only storyboard inputs');
      type('positive','hidden stale text');type('characterName','hidden stale role');
      type('scenePositive','actual scene edit');
      ok(workflowScene().positive==='actual scene edit'&&normalDraft.positive==='meadow, meadow','visible workflow field edits the scene, never the ordinary draft');
      const ordinarySlot=activeCharacter;
      openSendFilterDialog();$('characterSendFilterBox').open=true;renderCharacterSendFilter();
      $('characterSendFilterList').querySelector('[data-filter-character="1"]').click();
      ok(workflowCharacter===1&&$('actionPositive').value==='run'&&$('characterSendFilterSummary').textContent.includes('Actor B'),'workflow filter slot edits and displays the same actor');
      $('characterSendFilterList').querySelector('[data-filter-character="0"]').click();
      ok(activeCharacter===ordinarySlot&&$('actionPositive').value==='jump','storyboard slot changes never overwrite ordinary image slot');
      $('characterSendFilterBox').open=false;$('sendFilterDialogClose').click();
      {
        const next=clone(workflowScene());next.id='second-scene';next.positive='next-local-prompt';workflow.scenes.push(next);
        const save=api.save_workflow,switchAI=switchAIWorkspace;
        let finishWrite,finishAI;
        api.save_workflow=async value=>{await new Promise(resolve=>finishWrite=resolve);return clone(value);};
        switchAIWorkspace=()=>new Promise(resolve=>finishAI=resolve);
        const change=switchWorkflowScene('second-scene');
        ok(workflow.active==='second-scene'&&$('scenePositive').value==='next-local-prompt','local scene switches synchronously before save and AI');
        await settle();finishWrite();await change;finishAI();await settle();
        ok(workflow.scenes[0].positive==='actual scene edit','switch preserves previous scene edits without waiting for AI');
        api.save_workflow=save;switchAIWorkspace=switchAI;
        await switchWorkflowScene('scene');
      }
      bindConciseMode(false);bindConciseMode(true);
      ok(ordinaryHidden()&&shown($('workflowEditor')),'toggling concise inside workflow cannot resurrect ordinary prompts');
      await leaveWorkflow();
      ok(conciseModeEnabled&&$('conciseModeToggle').checked&&shown($('positive'))&&!shown($('workflowEditor'))&&$('positive').value==='meadow, meadow','leaving workflow restores concise preference and previous ordinary draft');
      bindConciseMode(false);workflow=null;await activateGalleryImage('nav-40');
    }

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
    let releaseLocalNav;
    holdLoad=id=>id==='nav-13'?new Promise(resolve=>{releaseLocalNav=resolve;}):Promise.resolve();
    const localNav=activateGalleryImage('nav-13');await settle();
    $('chatInput').focus();$('chatInput').value='间隙';$('chatInput').dispatchEvent(new Event('input',{bubbles:true}));
    releaseLocalNav();await localNav;holdLoad=null;await settle();
    ok($('chatInput').value==='间隙'&&document.activeElement===$('chatInput'),'input made while the local image draft loads stays with the clicked image');
    ok(!armedDelete&&!beforeWorkspaceDelete.classList.contains('is-armed'),'real workspace switch cancels chat delete before status RPC completes');
    ok(selected.id==='nav-13'&&draftImageId==='nav-13'&&!switchingImage&&typeof releaseStatus==='function','real slow chatgpt_status does not block local navigation');
    const navDraftKey=chatDraftKey('image:nav-13','fixture-api','nav-chat');
    chatInputDrafts.set(navDraftKey,'迟到的已存草稿');
    $('chatInput').value+='新稿';$('chatInput').dispatchEvent(new Event('input',{bubbles:true}));
    releaseStatus();await settle();
    ok(!switchingImage&&typeof releaseConversations==='function','slow conversation restoration does not keep image controls locked');
    $('chatInput').value+='，继续编辑';$('chatInput').dispatchEvent(new Event('input',{bubbles:true}));
    releaseConversations();await settle();
    ok(!switchingImage&&modelFetches===0&&typeof releaseSelection==='function','cached API model catalog skips model fetch and selection persistence stays background');
    releaseSelection(clone(workspaceTemplate));await settle();
    ok($('chatInput').value==='间隙新稿，继续编辑'&&chatInputDrafts.get(navDraftKey)===$('chatInput').value,'slow chat restoration preserves input typed during status and conversation reads on the destination cid');
    {
      const retry=$('aiWorkspaceRetry'),oldRead=Promise.withResolvers(),reads=[];
      api.chatgpt_status=async()=>clone(currentChat);
      api.ai_conversations=async()=>({active:'nav-chat',items:[{id:'nav-chat',title:'Nav chat',turns:0}],history:[]});
      api.save_ai_workspace=async(id,state)=>state;
      api.ai_workspace_state=async id=>{
        reads.push(id);
        if(id==='image:nav-14')return oldRead.promise;
        if(id==='image:nav-15'&&reads.length===2)throw Error('temporary read');
        return clone(workspaceTemplate);
      };
      showLeftPanel('chat');setChatConversationListOpen(false);
      await activateGalleryImage('nav-14');await settle();
      const earlier=aiWorkspaceRestoring;
      await activateGalleryImage('nav-15');await aiWorkspaceRestoring;
      ok(equal(reads,['image:nav-14','image:nav-15'])&&draftImageId==='nav-15'&&!switchingImage&&!aiSelecting&&
        !$('positive').closest('[inert]')&&shown(retry)&&!retry.disabled&&$('chatStatus').textContent.includes('重试')&&
        $('chatStatus').textContent.includes('temporary read'),'failed workspace read leaves the editor available and offers retry');
      retry.scrollIntoView({block:'center',behavior:'instant'});hitVisible(retry,'recover workspace');
      $('chatInput').value='重试保留的草稿';$('chatInput').dispatchEvent(new Event('input',{bubbles:true}));
      retry.click();await aiWorkspaceRestoring;
      ok(retry.hidden&&!chatPendingRestore&&!chatActionsBusy()&&!$('chatSend').disabled&&reads.length===3&&
        reads[2]==='image:nav-15'&&aiWorkspaceRestoredId===reads[2]&&$('chatInput').value==='重试保留的草稿',
        'retry loads exactly the failed image and keeps new input: '+$('chatStatus').textContent);
      const status=$('chatStatus').textContent,notices=countCalls('toast');
      oldRead.reject(Error('stale workspace'));await earlier;await settle();
      ok(retry.hidden&&$('chatStatus').textContent===status&&countCalls('toast')===notices&&aiWorkspaceRestoredId==='image:nav-15'&&
        chatConversationWorkspace===aiWorkspaceRestoredId&&$('chatInput').value==='重试保留的草稿',
        'outdated workspace rejection is silent and cannot invalidate a newer successful retry');
      await activateGalleryImage('nav-13');await aiWorkspaceRestoring;
      ok($('chatInput').value==='间隙新稿，继续编辑','retry does not overwrite the previous workspace input');
    }
    api.chatgpt_status=realStatus;api.ai_conversations=realConversations;api.save_ai_workspace=realSaveWorkspace;api.ai_workspace_state=realWorkspaceState;api.ai_models=realModels;
    aiWorkspaceReady=false;await saveChain;clearTimeout(saveTimer);draftDirty=false;

    // Repeated delete + select keeps surviving nodes and never calls api.gallery_snapshot.
    const lastImagesAPI=api.gallery_snapshot;let deletionImageLists=0;
    api.gallery_snapshot=async(...args)=>{deletionImageLists++;return lastImagesAPI(...args);};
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

    {
      const source=allImages.slice(),oldControls=renderImageLineageControls;
      const root='tail-parent',child=source[5].id,sibling=source[6].id;
      const fake=id=>({...source[0],id,title:id});
      allImages=[fake(root),...source,...Array.from({length:24},(_,i)=>fake('tail-'+i))];
      await refreshImages();await settle();
      const family=present=>{
        const state=fixtureLineages();
        Object.assign(state.images.find(im=>im.id===child),
          {parent_id:root,parent_present:present,root_present:present,generation:1,root_id:root});
        Object.assign(state.images.find(im=>im.id===sibling),
          {parent_id:'deleted-8',parent_present:false,root_present:present,generation:9,root_id:root});
        state.families=[{id:root,title:'删除测试',present,count:present?3:2}];
        return state;
      };
      imageLineages=family(true);
      const index=lineageCatalogIndex();
      renderImageLineageControls=realLineageControls;
      for(const im of images)im.lineage=index.images.get(im.id);
      const origin=images.find(im=>im.id===sibling);
      origin.continuous_root={mode:'novel',count:7,completed_count:7};
      origin.character_sort={status:'unrecognized',message:'未识别角色'};
      const frames=images.filter(im=>im.id!==root&&im.id!==sibling).slice(0,7);
      frames.forEach((im,i)=>{im.continuous={mode:'novel',frame:i+1,total:7};});
      const seriesIntact=()=>imageButton(sibling).querySelector('.thumb-seq.is-root')?.textContent==='首图 · 7张'&&
        imageButton(sibling).querySelector('.thumb-character-status')?.textContent==='未识别'&&
        frames.every((im,i)=>imageButton(im.id).querySelector('.thumb-seq')?.textContent.startsWith('小说 '+(i+1)+'/7'));
      renderGallery();
      ok(lineageCatalogIndex()===index&&$('galleryLineage').textContent.includes('删除测试 · 3 张'),'same version shares lineage index and filter count');
      ok(!$('gallery').querySelector('.thumb-lineage')&&seriesIntact(),'no generation overlay on roots, children or generation nine; keep role and seven novel badges');
      const node=imageButton(child),remove=imageButton(sibling).parentElement.querySelector('.thumb-delete');
      let sendCatalog,tailCalls=0;
      api.image_lineages=()=>new Promise(resolve=>{sendCatalog=resolve;});
      api.gallery_tail=async(q,f,folder,lineage,char,ids)=>{
        tailCalls++;
        ok(equal(ids,allImages.slice(0,149).map(im=>im.id)),'tail RPC receives only surviving IDs in current order');
        return {images:[{...allImages[149],lineage:lineageCatalogIndex().images.get(allImages[149].id)}],hasMore:true};
      };
      localFilterDB.set('image:'+root,{});
      pendingDelete={kind:'image',id:root};await confirmPermanentDelete();await settle();
      $('seamlessDirectDelete').checked=false;
      remove.click();sendCatalog(family(false));await settle();
      ok(armedDelete?.button===remove&&$('galleryLineage').textContent.includes('删除测试 · 2 张')&&
        !origin.lineage.root_present&&origin.lineage.generation===9,'async lineage refresh updates ancestry and filter count without losing delete owner');
      ok(!$('gallery').querySelector('.thumb-lineage')&&seriesIntact(),'async lineage refresh preserves character and series labels only');
      renderLineageTree(root);
      ok($('imageLineageTree').textContent.includes('第 9 代子图')&&$('imageLineageTree').textContent.includes('上级已删除')&&
        !$('showImageLineage').disabled&&!$('manageImageLineage').disabled,'lineage tree retains generation and deleted ancestors with both controls available');
      await refillGalleryTail(galleryRefreshSerial);
      ok(tailCalls===0&&images.length===149&&armedDelete?.button===remove,'armed delete postpones tail read');
      clearArmedDelete();$('gallery').scrollTop=410;
      const scroll=$('gallery').scrollTop;
      await new Promise(resolve=>setTimeout(resolve,230));
      ok(tailCalls===1&&images.length===150&&imageButton(child)===node&&$('gallery').scrollTop===scroll,'idle tail fills window without moving scroll or replacing survivors');
      allImages=source;api.image_lineages=deletionLineages;
      renderImageLineageControls=oldControls;
      await refreshImages();
    }

    const checkGalleryLanguages=async(entries,controls)=>{
      const picker=$('uiLanguage');
      for(const code of ['en','ja','zh-CN']){
        picker.value=code;await picker.onchange();await tick();
        for(const [node,raw,field='textContent'] of entries){
          const value=node[field];
          ok(value===DeskI18n.translate(raw)&&(code==='zh-CN'||value!==raw)&&
            (code!=='en'||!/[\u3400-\u9fff]/.test(value)),'Gallery translation '+code+' '+raw+' => '+value);
        }
        for(const node of controls)ok(node.clientWidth>0&&node.scrollWidth<=node.clientWidth+1,
          'Gallery overflow '+code+' '+(node.id||node.className)+' '+node.scrollWidth+'/'+node.clientWidth);
      }
    };

    // Main gallery: actual scroll, controls, preview and deletion over an offline paged library.
    {
      const source=allImages,active=selected.id,more=api.gallery_more,tail=api.gallery_tail;
      const gallery=$('gallery'),count=$('imageCount'),buttons=()=>[...gallery.querySelectorAll('[data-image]')];
      const photo=id=>({...source[0],id,title:id,folder:'甲',image:thumb});
      allImages=Array.from({length:320},(_,i)=>photo('paged-'+i));
      gallery.scrollTop=0;await refreshImages();
      const bar=$('galleryMoreBar'),status=$('galleryMoreStatus'),next=$('galleryLoadMoreBtn'),all=$('galleryLoadAllBtn');
      const first=buttons(),before=countCalls('more');
      gallery.dispatchEvent(new Event('scroll'));await settle();
      ok(first.length===150&&images.length===150&&countCalls('more')===before&&count.textContent==='150 / 320'&&
        count.title.includes('320')&&folderChip(null).textContent.includes('全部 · 320'),'first page reports the library total and never auto-loads at scrollTop zero');
      ok(gallery.lastElementChild===bar&&[bar,status,next,all].every(shown)&&status.textContent.includes('已加载 150 / 共 320 张')&&
        next.textContent.includes('150')&&all.textContent==='加载全部'&&bar.scrollWidth<=bar.clientWidth&&gallery.scrollWidth<=gallery.clientWidth,
        'full-width gallery paging controls fit without horizontal overflow');
      toggleBatchImage('paged-0');
      ok($('batchCount').textContent==='已选 1 / 150（共 320 张）','batch count distinguishes loaded cards from all matches');
      DeskI18n.init('zh-CN',{save_ui_language:async code=>code});
      await checkGalleryLanguages([
        [folderChip(null),'全部 · 320'],[$('batchCount'),'已选 1 / 150（共 320 张）'],
        [count,'已加载 150 张，当前筛选共 320 张；向下滚动自动加载更多','title'],
        [status,'已加载 150 / 共 320 张 · 向下滚动自动加载'],[next,'加载更多 (+150)'],
        [all,'加载全部'],[all,'一次加载当前筛选下全部 320 张图片','title']
      ],[gallery,bar,status,next,all,$('batchCount')]);
      cancelGallerySelection();
      const pending=Promise.withResolvers();
      api.gallery_more=async(...args)=>{const result=await more(...args);await pending.promise;return result;};
      gallery.scrollTop=gallery.scrollHeight;
      const top=gallery.scrollTop;
      gallery.dispatchEvent(new Event('scroll'));gallery.dispatchEvent(new Event('scroll'));await settle();
      ok(top>0&&countCalls('more')===before+1&&status.textContent.includes('正在加载')&&
        equal(calls.findLast(c=>c[0]==='more'),['more',null,150,150,false]),'scroll near the bottom starts just one incremental request');
      await checkGalleryLanguages([[status,'正在加载更多图片…']],[bar,status]);
      pending.resolve();await settle();api.gallery_more=more;
      const second=buttons();
      ok(second.length===300&&count.textContent==='300 / 320'&&next.textContent==='加载剩余 20 张'&&
        first.every((node,i)=>second[i]===node)&&gallery.scrollTop===top&&!second[299].querySelector('img').hasAttribute('src'),
        'second page preserves every first-page button, scroll position and offscreen lazy loading');
      await checkGalleryLanguages([[next,'加载剩余 20 张']],[bar,next,all]);
      all.click();await settle();
      ok(equal(calls.findLast(c=>c[0]==='more'),['more',null,300,150,true])&&count.textContent==='320'&&!galleryHasMore&&
        equal(buttons().map(node=>node.dataset.image),allImages.map(im=>im.id))&&gallery.lastElementChild===bar&&
        status.textContent==='已显示全部 320 张'&&!shown(next)&&!shown(all),'load all appends the exact remainder once and marks the end');
      await checkGalleryLanguages([[status,'已显示全部 320 张'],[count,'当前筛选共 320 张（已全部加载）','title']],[bar,status]);
      const last=imageButton('paged-319');
      allImages.unshift(photo('paged-new'));await refreshImages(true);
      ok(equal(buttons().map(node=>node.dataset.image),allImages.map(im=>im.id))&&count.textContent==='321'&&galleryTotal===321&&
        imageButton('paged-319')===last,
        'background refresh prepends new work without losing the previously loaded library');

      gallery.scrollTop=0;await quickBrowseFolder('甲');
      ok(images.length===150&&count.textContent==='150 / 321','switching filters resets the page window');
      await activateGalleryImage(allImages[149].id);openImagePreview();await $('previewImage').decode();
      ok(!$('previewNext').disabled&&$('previewNext').title.includes('自动加载'),'preview next stays enabled at the first page boundary');
      await checkGalleryLanguages([[$('previewNext'),'下一张（自动加载更多）','title']],[$('previewNext')]);
      await $('previewNext').onclick();
      ok(images.length===300&&selected.id===allImages[150].id&&$('previewImage').dataset.galleryId===selected.id,
        'preview next loads the next page and advances from image 150 to 151');
      await closeDeleteDialog($('imagePreviewDialog'));
      api.gallery_tail=async(q,f,folder,lineage,char,ids,target)=>{
        calls.push(['tail',ids.length,target]);
        return more(q,f,folder,lineage,char,ids,target-ids.length,false);
      };
      const removed=images[0].id;localFilterDB.set('image:'+removed,{});
      pendingDelete={kind:'image',id:removed};await confirmPermanentDelete();
      ok(count.textContent==='299 / 320','deletion immediately updates the result total');
      await new Promise(resolve=>setTimeout(resolve,230));
      ok(equal(calls.findLast(c=>c[0]==='tail'),['tail',299,300])&&count.textContent==='300 / 320'&&
        images.at(-1).id===allImages[299].id,'deleting from two pages refills the 300-card window');
      allImages.unshift(photo('paged-race'));
      const reads=countCalls('snapshot');
      await loadMoreGallery(false);
      ok(countCalls('snapshot')===reads+1&&equal(buttons().map(node=>node.dataset.image),allImages.map(im=>im.id)),
        'new generation during paging refreshes the changed prefix without duplicates or truncation');
      // A scroll request may already be in flight when the preview reaches its boundary.
      await quickBrowseFolder(null);await activateGalleryImage(allImages[149].id);
      openImagePreview();await $('previewImage').decode();
      const gate=Promise.withResolvers(),requests=countCalls('more');
      api.gallery_more=async(...args)=>{await gate.promise;return more(...args);};
      const loading=loadMoreGallery(),advance=$('previewNext').onclick();
      gate.resolve();await Promise.all([loading,advance]);
      ok(countCalls('more')===requests+1&&selected.id===allImages[150].id,'preview joins the pending page load exactly once');
      await closeDeleteDialog($('imagePreviewDialog'));
      allImages=source;api.gallery_more=more;api.gallery_tail=tail;await quickBrowseFolder(null);await activateGalleryImage(active);
      ok(bar.hidden,'small libraries hide the paging bar');
    }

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
      $('topSendFilterSettingsBtn').click();$('sendFilterPreview').open=true;$('sendFilterPreviewTarget').value='context';await showSendFilterPreview();
      ok(!$('sendFilterPreviewContent').textContent.includes('termA')&&calls.filter(c=>c[0]==='filter-preview').at(-1)[1].character_negative==='negA','send preview uses inherited image rules');$('sendFilterPreview').open=false;
      $('sendFilterDialogClose').click();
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
    for(const action of ['连续生成','小说生图']){
      const quote={per_image:7,total:14,balance:51,affordable:true};
      const decision=confirmSequenceQuote(action,2,'fixture-model',quote);
      const dialog=$('sequenceQuoteDialog');
      ok(dialog.open&&document.activeElement===$('sequenceQuoteCancel')&&dialog.textContent.includes(action)&&['14','7','51','37','fixture-model','费用另计'].every(value=>dialog.textContent.includes(value)),'in-app quote shows all costs and defaults to cancel '+action);
      ok(dialog.scrollWidth<=dialog.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth,'quote fits viewport '+action);
      $('sequenceQuoteCancel').click();
      ok(await decision===false,'quote cancellation refuses generation '+action);
      const escape=confirmSequenceQuote(action,2,'fixture-model',quote);
      $('sequenceQuoteDialog').dispatchEvent(new Event('cancel',{cancelable:true}));
      ok(await escape===false&&!$('sequenceQuoteDialog'),'Escape rejects the quote '+action);
      const accept=confirmSequenceQuote(action,2,'fixture-model',quote);
      $('sequenceQuoteApprove').click();ok(await accept===true,'only explicit quote approval proceeds '+action);
    }
    const savedSequenceConfirm=window.confirm;window.confirm=()=>true;
    for(const mode of ['continuous','novel']){
      await activateGalleryImage(lineageSource);workspaceSendFilters.set('image:'+lineageSource,clone(sourceRules));
      const config=mode==='novel'?{mode,novel_text:'fixture story',guidance:'',count:2,use_image:false,use_prompt:true}:{opening:'start',ending:'end',nodes:'',count:2,use_image:false,use_prompt:true};
      const run={id:'lineage-'+mode,config,configStamp:JSON.stringify(config),status:'planned',completed:[],model:'fixture'};
      const view={mode,workspace:'image:'+lineageSource,pid:'fixture-api',run,config,steps:['first','second'],results:{completed:[]},follow:false,open:true,loading:false,busy:false,message:'',error:false};
      setSequenceActiveView(mode,view);renderSequenceView(view);
      let starts=0;
      api.continuous_start=async()=>{starts++;};
      api.continuous_quote=async()=>({affordable:false,balance:1,per_image:7,total:14,account:clone(lineageAccount)});
      await startSequenceGeneration(mode);
      ok(starts===0&&view.message.includes('点数不足')&&view.run===run&&run.status==='planned'&&!view.busy,'insufficient balance keeps plan without submitting '+mode);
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

    // Continuous sequence badges, viewer strip, and root/first-image rerun flow.
    const seqRootId='seq-root-0',seqFrame1='seq-frame-1',seqFrame2='seq-frame-2';
    const seqCfg={opening:'晨光微露',ending:'星空海边',nodes:'',count:2,use_image:false,use_prompt:true};
    const seqSeries={run_id:'seq-run-1',mode:'continuous',status:'completed',count:2,completed_count:2,initial_source_id:seqRootId,initial_source_present:true,initial_source_title:'首图母本',has_steps:true,error:'',
      frames:[{frame:1,id:seqFrame1,present:true,title:'连续 1/2 · 晨光',instruction:'晨光'},{frame:2,id:seqFrame2,present:true,title:'连续 2/2 · 海边',instruction:'海边'}]};
    const seqRunSaved={id:'seq-run-1',config:clone(seqCfg),steps:['晨光微露·调整','星空海边·调整'],status:'completed',
      completed:[{frame:1,instruction:'晨光',ids:[seqFrame1]},{frame:2,instruction:'海边',ids:[seqFrame2]}],
      pending:null,error:'',model:'fixture',pid:'fixture-api',workspace_id:'image:'+seqRootId,outbound:null,initial_source_id:seqRootId,initial_draft:clone(autoDraft),skills:[],series:clone(seqSeries)};
    for(const [id,title,cg,croot] of [
      [seqRootId,'首图母本',null,{run_id:'seq-run-1',mode:'continuous',count:2,completed_count:2,status:'completed'}],
      [seqFrame1,'连续 1/2 · 晨光',{run_id:'seq-run-1',mode:'continuous',frame:1,total:2,instruction:'晨光',initial_source_id:seqRootId,is_first:true},null],
      [seqFrame2,'连续 2/2 · 海边',{run_id:'seq-run-1',mode:'continuous',frame:2,total:2,instruction:'海边',initial_source_id:seqRootId,is_first:false},null],
    ]){
      const rec={id,title,folder:'',favorite:0,created:Date.now(),thumb:allImages[0].thumb,missing:false,image:allImages[0].image,
        path:'fixture/'+id+'.png',metadata:{},character_names:[],lineage:{id,parent_id:cg?seqRootId:null,root_id:seqRootId,generation:cg?cg.frame:0,label:'',display_name:title,parent_present:true,root_present:true},
        character_sort:null,continuous:cg,continuous_root:croot,continuous_series:clone(seqSeries),snapshot:clone(autoDraft)};
      allImages.unshift(rec);
    }
    const prevContinuousPlan=api.continuous_plan,prevContinuousApply=api.continuous_apply_steps,prevContinuousRun=api.continuous_run,prevContinuousLast=api.continuous_last;
    let planCallsInRerun=0,applyStepsCalls=[];
    api.continuous_plan=async()=>{planCallsInRerun++;return {status:'planned',steps:['unexpected'],config:clone(seqCfg)};};
    api.continuous_apply_steps=async(id,steps)=>{applyStepsCalls.push(steps.slice());return {id,config:clone(seqCfg),steps:steps.slice(),status:'planned',completed:[],model:'fixture',initial_source_id:seqRootId};};
    api.continuous_run=async id=>id==='seq-run-1'?clone(seqRunSaved):null;
    api.continuous_last=async(ws,pid,mode)=>ws==='image:'+seqRootId&&mode==='continuous'?clone(seqRunSaved):null;
    await refreshImages();
    const seqRootThumb=imageButton(seqRootId)?.querySelector('.thumb-seq');
    const seqF1Thumb=imageButton(seqFrame1)?.querySelector('.thumb-seq');
    const seqF2Thumb=imageButton(seqFrame2)?.querySelector('.thumb-seq');
    ok(seqRootThumb?.textContent.includes('首图')&&seqF1Thumb?.textContent.includes('1/2')&&seqF2Thumb?.textContent.includes('2/2'),'gallery cards display explicit continuous sequence badges on root and ordered frames');

    await activateGalleryImage(seqFrame1);
    ok(!$('continuousViewerBar').hidden&&$('continuousViewerBar').querySelectorAll('.continuous-seq-chip').length===3&&!!$('continuousViewerRerunBtn'),'first generated frame displays sequence jump strip and rerun button');
    await activateGalleryImage(seqFrame2);
    ok(!$('continuousViewerBar').hidden&&!$('continuousViewerRerunBtn'),'frame 2 keeps sequence jump strip without showing root-only rerun CTA');

    await activateGalleryImage(seqRootId);
    ok(!$('continuousViewerBar').hidden&&!!$('continuousViewerRerunBtn'),'starting root image displays sequence bar and rerun button');
    {
      const read=api.continuous_run,create=api.continuous_create;
      let release,creates=0;
      api.continuous_create=async()=>{creates++;throw new Error('stale series');};
      api.continuous_run=async()=>new Promise(resolve=>{release=resolve;});
      const stale=rerunFromViewerSeries(seqSeries);await tick();
      ++draftDirtyRevision;release(clone(seqRunSaved));await stale;
      ok(creates===0&&!applyStepsCalls.length,'intervening draft edit invalidates a delayed series rerun');
      for(const mismatch of [{id:'other-run'},{initial_source_id:'other-image'},{workspace_id:'image:wrong'},{pid:'other-provider'}]){
        api.continuous_run=async()=>({...clone(seqRunSaved),...mismatch});
        let refused=false;
        try{await rerunFromViewerSeries(seqSeries);}catch(error){refused=/系列记录|连接/.test(error.message);}
        ok(refused&&creates===0&&!applyStepsCalls.length,'mismatched series identity blocks rerun: '+Object.keys(mismatch)[0]);
      }
      api.continuous_run=read;api.continuous_create=create;
    }
    let rerunIdx=0;
    api.continuous_create=async(cfg,sel,base,flt,src)=>({id:'seq-run-2',config:clone(cfg),steps:[],status:'created',completed:[],model:'fixture',initial_source_id:src,workspace_id:'image:'+(src||'draft')});
    api.continuous_quote=async()=>({affordable:true,per_image:0,total:0,account:clone(lineageAccount)});
    api.continuous_start=async()=>({status:'ready'});
    api.continuous_prompt=async()=>{const index=rerunIdx++;return {status:'ready',index,source_id:seqRootId,draft:clone(autoDraft),prompts:{positive:'rerun scene',negative:'',characters:[]},filter:clone(sendFilter),max_cost:0};};
    api.continuous_generate=async(id,frame)=>addGenerated('seq-rerun-'+rerunIdx,frame);
    api.continuous_state=async()=>({status:rerunIdx>=2?'completed':'ready',completed:Array.from({length:rerunIdx},(_,k)=>({frame:k+1,instruction:'step',ids:['seq-rerun-'+(k+1)]})),initial_source_id:seqRootId});
    {
      bindConciseMode(false);showLeftPanel('chat');
      await openSeriesRunInPanel(seqSeries);
      const active=sequenceActiveView('continuous'),host=$('continuousSteps'),[one,two]=host.querySelectorAll('textarea');
      ok(active.open&&active.results.id===seqSeries.run_id&&one.value===seqRunSaved.steps[0],'series details load the bound record');
      const panel=$('continuousPanel'),actions=[$('continuousPlan'),$('continuousRerun'),$('continuousStop')];
      ok(panel.scrollWidth<=panel.clientWidth+1&&actions.every(el=>el.clientWidth>0&&el.offsetTop===actions[0].offsetTop&&el.scrollWidth<=el.clientWidth+1),'series panel and visible action row fit without wrapping');
      const observer=new MutationObserver(()=>{});
      observer.observe(two.parentElement,{attributes:true,childList:true,subtree:true});
      const enter=(node,text)=>{node.value=text;node.dispatchEvent(new Event('input',{bubbles:true}));};
      enter(one,'');
      ok(one.getAttribute('aria-invalid')==='true'&&$('continuousRerun').disabled&&!observer.takeRecords().length,'single invalid step updates no sibling nodes');
      enter(one,'edited step');
      ok(one.getAttribute('aria-invalid')==='false'&&!$('continuousRerun').disabled&&!observer.takeRecords().length,'single valid step reenables rerun locally');
      const read=api.continuous_run,create=api.continuous_create,plan=api.continuous_plan;
      let release,creates=0;
      api.continuous_run=async id=>{await new Promise(resolve=>release=resolve);return read(id);};
      const stale=rerunFromViewerSeries(seqSeries);
      enter(one,'edited while waiting');release();await stale;
      ok(!applyStepsCalls.length&&one.value==='edited while waiting','editing a step cancels pending source rerun');
      const staleDetails=openSeriesRunInPanel(seqSeries);
      enter(one,'new detail edit');release();await staleDetails;
      ok(one.isConnected&&one.value==='new detail edit','editing a step invalidates late series details');
      api.continuous_run=read;
      api.continuous_create=async(...args)=>{creates++;return create(...args);};
      enter($('continuousEnding'),'');await planSequenceGeneration();
      ok(!creates&&one.isConnected&&one.value==='new detail edit','invalid configuration keeps original steps before RPC');
      enter($('continuousEnding'),'end');api.continuous_plan=async()=>{throw new Error('fixture plan failed');};
      await planSequenceGeneration();
      ok(creates===1&&one.isConnected&&one.value==='new detail edit'&&active.error,'failed planning preserves the editable prior plan');
      observer.disconnect();setContinuousPanelVisible(false);observer.observe(host,{attributes:true,childList:true,subtree:true});
      sequenceRenderSteps(seqRunSaved.steps,active);sequenceResults(seqRunSaved,active);sequenceStatus('hidden',false,active);sequenceControls(active);
      ok(active.dirty&&!observer.takeRecords().length,'collapsed sequence defers step rendering');observer.disconnect();
      setContinuousPanelVisible(true,'continuous');
      ok(!active.dirty&&host.querySelector('textarea').value===seqRunSaved.steps[0],'reopening a dirty sequence renders the latest values');
      api.continuous_create=create;api.continuous_plan=plan;
      $('continuousFollow').click();setContinuousPanelVisible(false);
    }
    $('continuousViewerRerunBtn').click();await settle();await settle();
    ok(planCallsInRerun===0&&applyStepsCalls.length===1&&applyStepsCalls[0][0]==='晨光微露·调整'&&rerunIdx===2,'clicking rerun on root image reuses saved steps without extra AI plan call and completes new round');
    ok(!$('continuousRerun').hidden&&!$('continuousRerun').disabled,'panel rerun button remains ready after completion');
    api.continuous_plan=prevContinuousPlan;api.continuous_apply_steps=prevContinuousApply;api.continuous_run=prevContinuousRun;api.continuous_last=prevContinuousLast;
    setContinuousPanelVisible(false);

    window.confirm=savedSequenceConfirm;sendFilter=lineageGlobal;bindConciseMode(true);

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

    // Fill-time viewpoint conflict auto-reconciliation & one-click inspector cleanup.
    const beforeViewTest=clone(draft);
    draft=ensurePromptCores({
      ...clone(draft),
      positive:'over-the-shoulder, over-the-shoulder framing, outdoor street',
      negative:'back of head only',
      characters:[{...newPromptCharacter('角色 1'),positive:'standing',negative:'back of head only, back to viewer',core:{positive:'silver hair, cheeks, nose, lips, irises, eyelashes, eyebrows',negative:'',positive_locked:false,negative_locked:false}}],
    });
    const aiViewReply={
      positive:'full body, over-the-shoulder, over-the-shoulder framing, outdoor street',
      negative:'back of head only',
      characters:[{id:1,name:'角色 1',source_index:0,positive:'silver hair, cheeks, nose, lips, irises, eyelashes, eyebrows, from behind, full body',negative:'back of head only, back to viewer'}],
    };
    const reconciledFill=planChatReplacement(aiViewReply,draft,null,{...sendFilter,enabled:false},draft,false,'换成全身背后视角');
    ok(reconciledFill.viewCleanup.cleaned.length===11&&detectPromptViewConflicts(reconciledFill.draft).length===0,'planChatReplacement cleans all stale framing/negative/face conflicts when instruction targets behind + full body');
    ok(reconciledFill.draft.characters[0].core.positive.includes('silver hair')&&reconciledFill.draft.positive.includes('outdoor street'),'reconciliation keeps hair, identity and unrelated scene tags');
    chatStatus('正在发送…');appendChatViewWarning(reconciledFill.draft);
    ok($('chatStatus').textContent==='正在发送…','sending status never appends stale view conflict noise');
    draft=ensurePromptCores({
      ...clone(draft),
      positive:'full body, over-the-shoulder framing',negative:'back of head only',
      characters:[{...newPromptCharacter('角色 1'),positive:'from behind, ruby-red irises',negative:'back to viewer',core:{positive:'',negative:'',positive_locked:false,negative_locked:false}}],
    });
    promptInspectorMode='duplicates';renderPromptInspector();$('promptInspectorDialog').showModal();
    ok(!!$('promptInspectorCleanConflictsBtn'),'prompt inspector exposes one-click conflict cleanup button');
    $('promptInspectorCleanConflictsBtn').click();await settle();
    ok(detectPromptViewConflicts(currentCoreReviewDraft()).length===0&&$('promptInspectorViewConflicts').hidden,'one-click conflict cleanup resolves conflicts and hides warning block');
    $('promptInspectorDialog').close();draft=beforeViewTest;promptInspectorMode=beforeInspectorMode;renderDraft();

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
      {
        const query=document.querySelectorAll,other=deleteX(secondID),observer=new MutationObserver(()=>{});
        observer.observe(other,{attributes:true});let scans=0;
        document.querySelectorAll=function(selector){if(selector.includes('artist-delete'))scans++;return query.call(this,selector);};
        physicalClick(button);physicalClick(document.body);closeArtistPanel();physicalClick(document.body);showArtistPanel(false);
        document.querySelectorAll=query;
        ok(!scans&&!observer.takeRecords().length&&!button.classList.contains('is-armed'),'cancel and unrelated clicks never scan the artist list or reset other cards');
        observer.disconnect();
      }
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
        const boxes=[...actions.children].map(node=>node.getBoundingClientRect());ok(boxes.every(box=>Math.abs((box.top+box.bottom)-(boxes[0].top+boxes[0].bottom))<2&&box.right<=actions.getBoundingClientRect().right+1),'artist actions stay on one row '+mode);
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
      ok(first.querySelector('.artist-thumb').title==='点击放大查看例图 · 拖到右侧图库导入或拖到 AI 助手引用'&&
        none.querySelector('.artist-thumb').getAttribute('aria-label')==='无例图 · 点击查看详情或拖到 AI 助手引用','artist thumbnails expose zoom, drag and fallback hints '+compact);
      deferFull=true;zoomClick(first.querySelector('.artist-thumb'));
      ok($('imagePreviewDialog').open&&previewMode==='artist'&&$('previewImage').src===thumb&&$('artistPreviewPanel').hidden,'thumbnail opens immediate modal without narrow details '+compact);
      ok(!contextAt($('previewImage')),'unrelated artist sample never locates the last selected gallery image');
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
      ok($('artistPreviewImage').title==='点击放大观看 · 拖到右侧图库导入或拖到 AI 助手引用'&&getComputedStyle($('artistPreviewImage')).cursor==='zoom-in','details image advertises zoom and both drop targets');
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
        const actions=card.querySelector('.artist-actions'),example=card.dataset.id!=='zoom-none';
        ok(actions.children.length===(example?4:3)&&!!actions.querySelector('[data-artist-reference]')===example&&
          !card.querySelector('[data-artist-copy],[data-artist-insert]')&&actions.firstElementChild.matches('.accent-btn[data-artist-ai]')&&
          actions.firstElementChild.textContent==='AI 填入'&&actions.querySelector('[data-artist-edit]')&&actions.querySelector('[data-artist-delete]'),
          'artist actions prioritize AI, with reference only for examples');within(actions,'zoom artist actions '+compact);
        const boxes=[...actions.children].map(node=>node.getBoundingClientRect());
        ok(boxes.every(box=>box.width>0&&Math.abs((box.top+box.bottom)-(boxes[0].top+boxes[0].bottom))<2&&box.right<=actions.getBoundingClientRect().right+1),'artist actions remain visible on one row '+compact);
      }
      closeArtistPreview();closeArtistPanel();ok(document.documentElement.scrollWidth<=innerWidth,'artist zoom zero page overflow '+compact);
    }
    api.delete_image=savedZoomDelete;bindConciseMode(false);
    {
      const scan=scanPromptTags,build=renderPromptTagChips;
      let scans=0,rebuilds=0;
      scanPromptTags=source=>{scans++;return scan(source);};
      renderPromptTagChips=view=>{rebuilds++;build(view);};
      if(!promptTagsReady)bindPromptTags();else setPromptTagMode('text');
      await Promise.resolve();
      const secondary=['promptPasteBtn','copyAll','promptInspectorBtn','promptInspectorAIAuditBtn','promptTagModeBar'].map($);
      ok(secondary.every(n=>$('editorMoreMenu').contains(n)),'late-injected inspector and tag controls settle in More before paint');
      const area=$('positive'),view=promptTagViews.get('positive');
      const type=text=>{area.value=text;area.dispatchEvent(new Event('input',{bubbles:true}));};
      type('alpha');type('alpha, beta');refreshPromptTags();refreshPromptTags();
      ok(!scans&&!rebuilds&&!promptTagFrame&&dirtyPromptTagFields.has('positive'),'text mode only invalidates tags; no hidden parser or chip rebuild');
      // Drain one scheduled frame synchronously under headless Chrome virtual time.
      const paint=()=>{cancelAnimationFrame(promptTagFrame);renderDirtyPromptTags();};
      setPromptTagMode('tags');const frame=promptTagFrame;refreshPromptTags();refreshPromptTags();
      ok(frame&&frame===promptTagFrame,'redundant refreshes share a single frame');
      paint();
      ok(view.chips.size===2&&view.chips.get(1).tag.text==='beta'&&!view.wrapper.hidden,'first tag paint sees the latest text and indexed labels');
      scans=rebuilds=0;type('alpha, gamma');type('alpha, delta');paint();
      ok(scans===1&&rebuilds===1&&view.chips.get(1).button.textContent==='delta','only the changed tag field is parsed once per frame');
      type('new source, pending frame');promptTagOperation(view,{type:'remove',indices:[1]});
      ok(area.value==='new source, pending frame','old chips cannot delete from a new binding while the frame is pending');
      scans=0;setPromptTagMode('text');type('alpha, final');
      ok(!scans&&rebuilds===1&&!promptTagFrame&&view.wrapper.hidden&&!area.classList.contains('prompt-tags-source-hidden'),'returning to text leaves old chips hidden and inactive');
      scanPromptTags=scan;renderPromptTagChips=build;clearTimeout(saveTimer);
      const hasTool=()=>$('editorMoreBtn').classList.contains('has-active-tool');
      $('editorMoreBtn').click();$('promptTagsMode').click();paint();await Promise.resolve();
      ok(hasTool(),'tag mode lights up More');
      const search=$('promptTagSearch');
      search.value='alpha';search.dispatchEvent(new Event('input',{bubbles:true}));
      if(!$('editorMoreMenu').matches(':popover-open'))$('editorMoreBtn').click();
      search.focus();
      search.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,cancelable:true,bubbles:true}));
      ok($('quickCommandDialog').open,'Ctrl+K works in a folded tag search field');
      $('quickCommandInput').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true,bubbles:true}));
      ok($('editorMoreMenu').matches(':popover-open')&&document.activeElement===search&&search.value==='alpha',
        'Escape restores the originating popover, input and tag query');
      $('promptTextMode').click();await Promise.resolve();
      ok(hasTool(),'nonempty tag filter stays visible on More even in text mode');
      search.value='';search.dispatchEvent(new Event('input',{bubbles:true}));await Promise.resolve();
      ok(!hasTool(),'empty search and text mode restore More');
      if($('editorMoreMenu').matches(':popover-open'))$('editorMoreBtn').click();
    }
    const promptLayout=await testPromptLayout(ok,settle);
    const actionMenus={cases:0,items:0,overflow:0};
    const directActions=()=>['artistQuickBtn','preciseReferenceQuickBtn','imageEditQuickBtn','newDraftBtn','editorMoreBtn'].map($);
    // Geometry and contrast on the real controls, including dynamically inserted toolbars.
    {
      bindWorkbench();bindV2EditorFocus();
      const contrast=(a,b)=>{
        const luminance=value=>{
          const rgb=value.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;});
          return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
        };
        const x=luminance(a),y=luminance(b);
        return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
      };
      const readable=node=>{
        const style=getComputedStyle(node),bg=style.backgroundColor;
        ok(bg!=='rgb(255, 255, 255)'&&bg!=='rgba(0, 0, 0, 0)'&&contrast(style.color,bg)>=4.5,'non-white surface and readable text '+node.id+' '+style.color+' / '+bg);
      };
      const row=(label,buttons)=>{
        const nodes=Array.from(buttons),top=nodes[0].getBoundingClientRect().top;
        ok(nodes.length>1&&nodes.every(node=>{
          const rect=node.getBoundingClientRect();
          return shown(node)&&Math.abs(rect.top-top)<2&&rect.left>=0&&rect.right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1&&node.scrollHeight<=node.clientHeight+1;
        }),label+' buttons fully visible on a single line '+innerWidth+' '+JSON.stringify(nodes.map(b=>[b.id,b.clientWidth,b.scrollWidth,b.clientHeight,b.scrollHeight,b.getBoundingClientRect().top])));
      };
      for(const compact of [false,true]){
        bindConciseMode(compact);batchSelecting=true;batchSelection=new Set(images.slice(0,2).map(im=>im.id));
        renderGallery();renderWorkspaceLayout();
        row('topbar',document.querySelectorAll('.top-actions > button'));
        const quickbar=document.querySelector('.editor-quickbar');
        ok(quickbar.clientHeight<=42&&equal([...quickbar.querySelectorAll('button')].filter(shown).map(n=>n.id),directActions().map(n=>n.id)),
          'only five permanent editor actions '+compact);
        row('frequent editor actions',directActions());
        for(const [area,ids] of [['editor',['newCopyDraftBtn','coreExportBtn','aiPasteBtn','saveFull','promptEditorBtn','promptAutocompleteToggle']],
                                ['preview',['exportBtn','locateImageBtn','promptAutoNameBtn','inspectBtn']]]){
          const trigger=$(area+'MoreBtn'),menu=$(area+'MoreMenu'),items=ids.map($);
          const expanded=()=>menu.matches(':popover-open')&&trigger.getAttribute('aria-expanded')==='true';
          ok(!shown(menu)&&trigger.popoverTargetElement===menu&&items.every(item=>!shown(item)),area+' folded by default');
          hitVisible(trigger,area+' more');trigger.click();
          ok(expanded()&&items.every(item=>menu.contains(item)&&shown(item)),area+' opens all original controls');
          if(area==='editor'){
            const divider=$('editorMoreToolsLabel').getBoundingClientRect();
            const tagRow=$('promptTagModeBar').getBoundingClientRect();
            ok(['promptInspectorBtn','promptInspectorAIAuditBtn'].every(id=>$(id).getBoundingClientRect().bottom<=tagRow.top)&&
              tagRow.bottom<=divider.top,'inspection and tag view stay together before more tools '+compact);
            for(const id of ['promptPasteBtn','copyAll','promptInspectorBtn','promptInspectorAIAuditBtn','promptTagModeBar']){
              ok(menu.contains($(id)),'secondary control in more '+id+' '+compact);
              hitVisible($(id),'editor more '+id+' '+compact);
            }
          }
          hitVisible(menu,area+' anchored menu');
          if(area==='preview')hitVisible($('copyImageFileBtn'),'copy original PNG file');
          for(const item of items)hitVisible(item,area+' '+item.id);
          ++actionMenus.cases;actionMenus.items+=items.length;
          actionMenus.overflow=Math.max(actionMenus.overflow,...[trigger,menu,...items].map(n=>n.scrollWidth-n.clientWidth));
          const key=(key,props={})=>trigger.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...props}));
          ok(!key('Enter',{ctrlKey:true})&&!key('f',{ctrlKey:true})&&!key('a',{altKey:true})&&!key('Delete')&&
            expanded()&&!armedDelete&&!document.querySelector('dialog[open]'),area+' menu shields application shortcuts');
          key('Escape',{isComposing:true});
          ok(expanded()&&!key('Escape')&&!shown(menu)&&document.activeElement===trigger&&trigger.getAttribute('aria-expanded')==='false',area+' Escape only closes menu and returns focus');
          trigger.click();document.body.click();ok(!shown(menu),area+' outside click closes menu');
        }
        row('viewer',[...document.querySelectorAll('.viewer-heading .inline-actions > button')].filter(shown));
        for(const button of document.querySelectorAll('.viewer-heading .inline-actions>*,.gallery-heading button,#galleryFastActions button')){
          if(!shown(button)||button.matches(':disabled'))continue;
          opacity(button);
          const style=getComputedStyle(button);
          const bg=style.backgroundColor;
          ok(solidEdges(style)&&bg!=='rgba(0, 0, 0, 0)'&&bg!=='rgb(255, 255, 255)'&&contrast(style.color,bg)>=4.5,
            'readable viewer and gallery heading '+(button.id||button.className)+' '+style.color+' / '+bg);
        }
        row('image toolbar',[...document.querySelectorAll('.image-toolbar > button')].filter(shown));
        row('multi select',['selectAllImages','clearImageSelection','moveBatchBtn','deleteBatchBtn','cancelImageSelection'].map($));
        row('batch organize',['imageAIOrganizeBatch','imageAICharacterBatch','promptAutoNameBatch'].map($));
        if(compact)row('concise chats',['conciseChatNew','conciseChatNewReplaceOldToggle','conciseChatDelete'].map($));
        else{
          const wasOpen=$('aiSettingsDetails').open;
          $('aiSettingsDetails').open=false;
          ok(shown($('aiSettingsSummary'))&&shown($('aiProvider'))&&shown($('aiSettings'))&&!shown($('aiQuickPresetBar')),'folding settings keeps the connection row visible');
          $('aiSettingsDetails').open=true;
          ok(shown($('aiProvider'))&&shown($('aiQuickPresetBar'))&&shown($('aiOptionControls')),'expanding settings adds presets and tiers');
          row('preset management',['aiQuickSaveNew','aiQuickLibraryToggle'].map($));
          $('aiSettingsDetails').open=wasOpen;
        }
        for(const tools of document.querySelectorAll('.base-section .prompt-tools,.character-section .prompt-tools')){
          if(shown(tools))row('prompt tools',[...tools.querySelectorAll(':scope > button')].filter(shown));
        }
        const clipped=[...document.querySelectorAll('button')].filter(node=>shown(node)&&node.scrollWidth>node.clientWidth+1);
        ok(!clipped.length&&document.documentElement.scrollWidth<=innerWidth,'no clipped buttons or horizontal overflow '+compact+' '+clipped.map(n=>n.id||n.title));
        for(const id of ['positive','chatInput','generateBtn'])readable($(id));
      }
      batchSelecting=false;batchSelection.clear();bindConciseMode(false);renderGallery();renderWorkspaceLayout();
      $('promptInspectorBtn').click();
      const inspector=$('promptInspectorDialog');
      ok(inspector.open&&!$('promptInspectorList').children.length,'inspector opens shell before scanning');
      readable(inspector);
      const sample=document.createElement('span');inspector.append(sample);
      for(const token of ['--focus','--danger','--green','--muted']){
        sample.style.color='var('+token+')';
        ok(contrast(getComputedStyle(sample).color,getComputedStyle(inspector).backgroundColor)>=(token==='--focus'?3:4.5),'dialog state contrast '+token);
      }
      sample.remove();inspector.close();await settle();
      ok(!$('promptInspectorList').children.length,'closed inspector skips deferred scan');
      bindPromptCompare();
      const prior=draftImageId;draftImageId='compare-delay';
      let release;
      api.image_prompt_comparison=()=>new Promise(resolve=>{release=resolve;});
      const compare=openPromptComparison();
      ok($('promptCompareDialog').open&&!$('promptCompareBody').children.length,'comparison opens shell immediately');
      await settle();$('promptCompareDialog').close();release({title:'stale'});await compare;
      ok(!promptCompareSnapshot&&!$('promptCompareImage').textContent,'closed comparison ignores late data');
      draftImageId=prior;
    }
    {
      const type=(id,text)=>{$(id).value=text;$(id).dispatchEvent(new Event('input',{bubbles:true}));};
      const library=promptChunkLibrary,quick=aiQuickTools;
      promptChunkLibrary={categories:['天空'],chunks:[{id:'sky',category:'天空',name:'云',content:'light blue'},{id:'sea',category:'',name:'海',content:'deep blue'}]};
      aiQuickTools={...quick,instructions:[{id:'sky',title:'天空',text:'light blue'},{id:'sea',title:'海',text:'deep blue'}]};
      renderChunkLibrary();renderAIQuickTools();
      const first=$('chunkCategoryFilter').firstChild,preset=$('aiQuickPreset').firstChild;
      for(const id of ['chunkSearch','aiInstructionSearch']){type(id,'light');type(id,'DEEP');}
      ok($('chunkLibraryList').children.length===2&&$('aiSavedInstruction').options.length===2,'rapid searches defer filtering');
      bindPromptImport();
      openPromptPaste('{"positive":"first"}');
      type('promptPasteInput','{"positive":"second"}');
      ok(!promptImportParsed&&$('applyPromptPaste').disabled,'paste input immediately invalidates the old plan');
      await new Promise(resolve=>setTimeout(resolve,120));
      ok($('chunkLibraryList').children.length===1&&$('chunkLibraryList').firstChild.dataset.libraryChunk==='sea'&&$('aiSavedInstruction').value==='sea','only the final search applies to both libraries');
      ok(first===$('chunkCategoryFilter').firstChild&&preset===$('aiQuickPreset').firstChild,'filtering leaves category and preset controls untouched');
      ok(promptImportParsed?.positive==='second'&&!$('applyPromptPaste').disabled,'only latest paste preview becomes applicable');
      type('promptPasteInput','{"positive":"obsolete"}');
      ok(!promptImportParsed&&!$('promptPastePreview').children.length&&$('applyPromptPaste').disabled,'stale paste preview and apply action cleared synchronously');
      $('promptPasteDialog').close();await new Promise(resolve=>setTimeout(resolve,120));
      ok(!promptImportParsed,'closed paste dialog drops its parser');
      promptChunkLibrary=library;aiQuickTools=quick;$('chunkSearch').value='';$('aiInstructionSearch').value='';renderChunkLibrary();renderAIQuickTools();
      let serializations=0;
      const data={name:'example',payload:{toJSON(){serializations++;return {positive:'azure'};}}};
      ok(presetMatches(data,'')&&!serializations&&presetMatches(data,'azure')&&presetMatches(data,'example')&&serializations===1,'empty preset search skips serialization and repeated search shares one index');
    }
    {
      chatConversationWorkspace='';chatConversationProvider='';chatConversations={active:'',items:[]};aiWorkspaceReady=false;aiWorkspaceDefaults=null;
      api.ai_workspace_state=async()=>({active:'fixture-api',profiles:{'fixture-api':{model:'fixture-model',options:{},profile_id:null},chatgpt:{model:chatState.model,options:{},profile_id:chatState.active}}});
      api.ai_default_instruction=async()=>'默认指令';api.chatgpt_status=async()=>clone(chatState);api.ai_request_status=async()=>null;
      api.ai_conversations=async(pid,w)=>({active:w,items:[{id:w,title:w,turns:0}],history:[]});api.save_ai_workspace=async(id,s)=>s;
      aiModelCatalogs.set('fixture-api',[{id:'fixture-model',name:'Fixture'}]);
      const input=$('chatInput'),write=t=>{input.value=t;input.dispatchEvent(new Event('input',{bubbles:true}));};
      input.value='';await initializeAIWorkspace('image:startup-A');write('A');
      await switchAIWorkspace('image:startup-B');write('B');input.focus();await restoreAIWorkspace();
      ok(input.value==='B'&&document.activeElement===input&&currentAIWorkspace()==='image:startup-B'&&chatConversations.active==='image:startup-B','startup catches up to latest workspace with typing and focus intact');
      await switchAIWorkspace('image:startup-A');ok(input.value==='A','startup initial draft retained on revisit');
      let finish;api.chatgpt_status=async()=>{await new Promise(resolve=>finish=resolve);return clone(chatState);};
      const waiting=switchAIWorkspace('image:deferred-C');await settle();write('C');
      api.chatgpt_status=async()=>clone(chatState);await switchAIWorkspace('image:startup-B');write('B2');finish();await waiting;
      ok(input.value==='B2'&&chatConversations.active==='image:startup-B','late status cannot replace the newer destination');
      await switchAIWorkspace('image:deferred-C');ok(input.value==='C','draft typed in interim retained when revisiting its destination');
      await switchAIWorkspace('image:startup-B');ok(input.value==='B2','unrelated draft intact');
      write('');await switchAIWorkspace('image:deferred-C');await switchAIWorkspace('image:startup-B');
      ok(input.value==='','manually cleared text not restored by default');
      $('positive').focus();await switchAIWorkspace('image:untouched');
      ok(input.value==='默认指令'&&document.activeElement===$('positive'),'untouched input accepts default instruction without stealing editor focus');
    }
    // Full-size dock and gallery workbench: exercise real DOM handlers over an offline library.
    {
      await seed();bindConciseMode(false);renderWorkspaceLayout();
      const fits=node=>node.scrollWidth<=node.clientWidth+1;
      const input=(id,text)=>{const field=$(id);field.value=text;field.dispatchEvent(new Event('input',{bubbles:true}));};
      const find=(root,selector)=>$(root).querySelector(selector);
      const viewer=document.querySelector('.viewer'),previousStyle=viewer.style.cssText;
      batchSelecting=true;batchSelection=new Set(['a','b']);syncGalleryChecks();
      ok(shown($('batchRoleToggle'))&&!shown($('batchUnifiedRoleInput'))&&$('batchBar').clientHeight<120,'compact two-row batch commands');
      $('batchRoleToggle').click();
      ok(shown($('batchUnifiedRoleInput'))&&shown($('batchUnifiedNameBtn'))&&fits($('batchBar')),'expand role tools without horizontal overflow');
      $('batchRoleToggle').click();cancelGallerySelection();
      const wide=()=>{viewer.style.cssText+=';position:fixed!important;inset:30px auto 10px 5px!important;width:720px!important;max-width:none!important;height:680px!important;';};
      wide();
      const section=$('gallerySection'),left=$('viewerPreview'),dock=$('galleryDockBtn');
      const checkNamingBody=host=>{
        const tools=$('imageAITools'),body=tools.querySelector('.image-ai-tools-body');
        setViewerNamingDrawer(true);
        const r=body.getBoundingClientRect(),bounds=host.getBoundingClientRect();
        ok(r.width>0&&r.left>=bounds.left&&r.right<=bounds.right&&r.top>=0&&r.bottom<=innerHeight&&fits(body)&&
          [r.left+7,r.right-7].every(x=>body.contains(document.elementFromPoint(x,r.bottom-7))),
          'AI naming body inside narrow preview '+JSON.stringify([bounds.width,r.left,r.right,r.width,body.scrollWidth]));
        setViewerNamingDrawer(false);
      };
      for(const size of [320,360,420,454,455]){
        viewer.style.setProperty('width',size+'px','important');checkNamingBody(viewer);
      }
      wide();
      ok(shown(dock)&&getComputedStyle($('viewerContent')).display!=='grid'&&$('imageStage').clientWidth>680,'widening keeps gallery below a full-width image');
      dock.click();await settle();
      ok(getComputedStyle($('viewerContent')).display==='grid'&&left.getBoundingClientRect().right<=section.getBoundingClientRect().left+1&&shown(divNode),'wide viewer splits with draggable divider');
      checkNamingBody(left);
      ok(section.offsetHeight>550&&[left,section,$('galleryFastActions'),section.querySelector('.gallery-heading')].every(fits),'both wide viewer columns have usable height and no overflow');
      const smallLibrary=allImages;
      allImages=[...smallLibrary,...Array.from({length:150},(_,i)=>({...smallLibrary[0],id:'dock-page-'+i}))];
      await refreshImages();
      ok(shown($('galleryMoreBar'))&&[section,section.querySelector('.gallery-heading'),$('gallery'),$('galleryMoreBar'),
        $('galleryLoadMoreBtn'),$('galleryLoadAllBtn')].every(fits),'right-docked gallery header and paging controls fit without horizontal overflow');
      await checkGalleryLanguages([[$('galleryLoadAllBtn'),'加载全部']],
        [section,section.querySelector('.gallery-heading'),$('gallery'),$('galleryMoreBar'),$('galleryLoadMoreBtn'),$('galleryLoadAllBtn')]);
      allImages=smallLibrary;await refreshImages();
      $('galleryCollapseBtn').click();await settle();
      ok(!shown(section)&&shown($('galleryDivider')),'collapse bypasses split');
      $('galleryCollapseBtn').click();await settle();
      bindConciseMode(true);wide();
      ok(shown($('galleryCharacterStrip'))&&shown($('previewFolderBtn'))&&fits(section)&&getComputedStyle($('viewerContent')).display!=='grid','concise mode keeps folder shortcuts without splitting the viewer');
      bindConciseMode(false);wide();await settle();
      ok(getComputedStyle($('viewerContent')).display==='grid'&&dock.textContent==='放下方','manual right dock survives collapse and concise mode');
      dock.click();await settle();
      ok(getComputedStyle($('viewerContent')).display!=='grid'&&dock.textContent==='放右侧','manual bottom dock on wide viewer');
      viewer.style.cssText=previousStyle;renderWorkspaceLayout();
      {
        const start=checks.length,strip=$('galleryCharacterStrip'),badge=$('previewFolderBtn'),gallery=$('gallery');
        const archiveWrites=countCalls('archive'),job={folder:'甲',cancelled:false},request={running:true};
        generationJobs.set('switch',job);aiRequests.set('switch',request);
        folderNames.push('甲/变种','乙/另一套');galleryFolderPreferences.pinned=['空'];
        allImages.push({...allImages[0],id:'unfiled',folder:''});await refreshImages();
        galleryCharacters=[];renderGalleryNavigation();
        const chips=[...strip.children];
        ok(shown(strip)&&fits(section)&&strip.offsetHeight<=32&&strip.scrollHeight<=strip.clientHeight+1&&strip.scrollWidth>strip.clientWidth,
          'physical folders remain one horizontally scrollable row even without character tags');
        ok(equal(chips.slice(0,5).map(b=>JSON.parse(b.dataset.value)),[null,'','空','甲','乙'])&&chips[0].textContent.includes('全部')&&
          chips[1].textContent.includes('未分类 (1)')&&chips[2].textContent.includes('★'),'all, unclassified count, pinned, then descending physical counts');
        ok(chips.length===folderNames.filter(n=>!n.includes('/')).length+1&&chips.every(b=>b.matches('button[data-kind=folder]'))&&
          !/改名|管理|删除/.test(strip.textContent)&&!folderChip('甲/变种'),'only root browse targets, no management on the strip');
        const before=countCalls('browse'),wheel=new WheelEvent('wheel',{deltaY:88,bubbles:true,cancelable:true});
        strip.scrollLeft=0;strip.dispatchEvent(wheel);
        ok(wheel.defaultPrevented&&strip.scrollLeft>0&&galleryFolder===null&&countCalls('browse')===before,'wheel only scrolls the folder strip');
        const swipe=async distance=>{
          const chip=folderChip('甲');strip.scrollLeft=0;
          for(const [type,x,buttons] of [['pointerdown',100,1],['pointermove',100-distance,1],['pointerup',100-distance,0]])
            chip.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:11,pointerType:'mouse',clientX:x,buttons}));
          chip.dispatchEvent(new MouseEvent('click',{detail:1,bubbles:true,cancelable:true}));await settle();
        };
        await swipe(7);
        ok(strip.scrollLeft>=7&&galleryFolder===null&&countCalls('browse')===before,'seven pixels of mouse drag scroll, release click suppressed');
        await swipe(6);
        ok(galleryFolder==='甲'&&folderChip('甲').getAttribute('aria-pressed')==='true','six pixels still count as an intentional click');
        ok(folderChip('甲').nextElementSibling===folderChip('甲/变种')&&!folderChip('乙/另一套'),'only active parent exposes its children beside it');
        openFolderAt(folderChip('甲/变种'),'甲/变种');
        openFolderAt($('galleryFolderContextName'),'甲');
        openFolderAt(gallery,'甲');
        folderChip('甲/变种').click();await settle();
        ok(galleryFolder==='甲/变种'&&folderChip('甲/变种').getAttribute('aria-pressed')==='true'&&!!folderChip('甲'),'child and parent stay adjacent after entering child');
        folderChip('甲').click();await settle();
        ok(galleryFolder==='甲'&&images.length===2,'parent chip returns from a child');
        $('galleryCharacterBrowse').click();
        $('galleryBrowseList').querySelectorAll('.gallery-browse-option')[1].click();await settle();
        ok(galleryCharacter==='角色甲'&&galleryFolder==='甲','role picker retains character-tag intersection with physical folder');
        $('imageSearch').value='图片';favoriteOnly=true;galleryLineage='@roots';
        folderChip('乙').click();await settle();
        ok(galleryFolder==='乙'&&galleryCharacter===null&&favoriteOnly&&galleryLineage==='@roots'&&$('imageSearch').value==='图片'&&
          !folderChip('甲/变种')&&!!folderChip('乙/另一套'),'physical browsing removes stale tag but preserves unrelated filters');
        folderChip('').click();await settle();
        ok(galleryFolder===''&&archiveFolder==='甲','uncategorized chip never changes archive destination');
        folderChip(null).click();await settle();
        ok(galleryFolder===null&&folderChip(null).getAttribute('aria-pressed')==='true','all returns from uncategorized');

        await resetGalleryFilters();
        const alt=(node,key=']',props={})=>{
          node.focus();node.dispatchEvent(new KeyboardEvent('keydown',{key,code:key===']'?'BracketRight':'BracketLeft',altKey:true,bubbles:true,cancelable:true,...props}));
        };
        folderChip('空').click();await settle();galleryCharacter='角色甲';
        alt(gallery);await settle();
        ok(galleryFolder==='甲'&&galleryCharacter===null,'focused gallery Alt+] selects next physical folder and clears tag');
        alt(gallery,'[');await settle();
        ok(galleryFolder==='空','focused gallery Alt+[ selects previous folder');
        const guarded=countCalls('browse');
        alt($('imageSearch'));alt($('positive'));alt($('favoriteBtn'));alt(gallery,']',{isComposing:true});alt(gallery,']',{keyCode:229});
        $('galleryToolsToggle').click();alt($('archiveFolder'));$('galleryToolsToggle').click();await settle();
        ok(galleryFolder==='空'&&countCalls('browse')===guarded,'Alt+brackets ignored in text, select, outside gallery and IME');
        $('folderDialog').show();alt(gallery);$('folderDialog').close();
        $('galleryFolderBrowse').click();alt(gallery);closeGalleryBrowse();
        $('previewMoreBtn').click();ok($('previewMoreMenu').matches(':popover-open'),'preview menu open for shortcut guard');
        alt(gallery);$('previewMoreMenu').hidePopover();await settle();
        ok(galleryFolder==='空'&&countCalls('browse')===guarded,'dialog, folder picker and more menu guard folder hotkeys');

        const photo=allImages[1];photo.folder='甲/变种';selected={...photo};syncGalleryActiveSelection();
        ok(shown(badge)&&badge.textContent.includes('变种')&&fits(badge.parentElement),'preview identifies the nested folder even outside active list');
        $('imageSearch').value='冲突';favoriteOnly=true;$('favoriteFilter').textContent='★';galleryLineage='@roots';galleryCharacter='角色甲';
        $('galleryCollapseBtn').click();
        const scroll=Element.prototype.scrollIntoView,locates=[];
        Element.prototype.scrollIntoView=function(options){
          if(this.closest('.thumb-item'))locates.push(this.closest('.thumb-item').querySelector('[data-image]').dataset.image);
          scroll.call(this,options);
        };
        badge.click();await settle();
        ok(equal(galleryView(),{query:'',favorite:false,folder:'甲/变种',lineage:null,character:null})&&$('favoriteFilter').textContent==='☆'&&
          shown(section)&&imageButton('b')?.getAttribute('aria-current')==='true'&&locates.at(-1)==='b','preview opens gallery, clears conflicting filters and locates the selected thumbnail');
        const toasts=countCalls('toast'),located=locates.length;
        badge.click();await settle();Element.prototype.scrollIntoView=scroll;
        ok(galleryFolder==='甲/变种'&&selected.id==='b'&&locates.length>located&&locates.at(-1)==='b'&&countCalls('toast')>toasts,
          'repeat preview shortcut gently locates the same photo and gives feedback');
        selected={...allImages.at(-1)};syncGalleryActiveSelection();badge.click();await settle();
        ok(galleryFolder===''&&badge.textContent.includes('未分类')&&!!imageButton('unfiled'),'preview maps empty folder to unclassified, not all');
        await locateAt(imageButton('unfiled'),'unfiled');
        allImages.push(...Array.from({length:150},(_,i)=>({...allImages[0],id:'tail-'+i})));
        selected={...allImages.at(-1),image:thumb};syncGalleryActiveSelection();badge.click();await settle();
        ok(galleryFolder==='甲'&&images.length===150&&!images.some(row=>row.id===selected.id)&&
          gallery.querySelectorAll('[data-image]').length===150&&shown(gallery.querySelector('[data-preview-image="tail-149"]')),
          'preview beyond first page has a visible locator outside the 150 sortable cards');
        await locateAt($('galleryLocatedPreview').querySelector('img'),'tail-149');
        selected=null;syncGalleryActiveSelection();ok(!shown(badge)||badge.disabled,'no stale folder action when preview clears');
        ok(!gallery.querySelector('[data-preview-image]'),'clearing preview also removes the extra locator');
        ok(archiveFolder==='甲'&&countCalls('archive')===archiveWrites&&generationJobs.get('switch')===job&&!job.cancelled&&
          aiRequests.get('switch')===request&&request.running,'folder navigation never retargets archive or cancels generation or AI');
        aiRequests.delete('switch');generationJobs.delete('switch');folderSwitch=checks.length-start;
      }
      // 2.0.132: exercise native drag events on the real strip, both picker layouts and the theater.
      {
        await seed();
        folderNames=['','甲','甲/子2','甲/子10','乙','乙/外','丁','空'];
        galleryFolderPreferences.pinned=['空'];galleryFolder='甲';await refreshImages();
        const strip=$('galleryCharacterStrip'),list=$('galleryBrowseList'),tree=$('theaterFolders'),sort=$('galleryFolderSort');
        const custom=sort.querySelector('option[value=custom]'),mockToast=toast,writes=[];
        let saved=[];
        toast=originalToast;
        api.save_folder_order=async names=>{writes.push(names.slice());saved=names.slice();return saved.slice();};
        api.reset_folder_order=async()=>api.save_folder_order([]);
        const initial=['空','甲','甲/子2','甲/子10','乙','乙/外','丁'];
        const changed=['空','甲','甲/子10','甲/子2','丁','乙','乙/外'];
        const names=host=>[...host.querySelectorAll('[data-folder-order-name]')].map(el=>el.dataset.folderOrderName);
        const checkOrder=(expected,label)=>{
          const archive=[...$('archiveFolder').options].map(o=>JSON.parse(o.value));
          ok(equal(archive,[null,'',...expected])&&archiveFolder==='甲'&&galleryFolder==='甲',label+' archive and unchanged active folder');
          ok(equal(names(strip),expected.filter(n=>n!=='乙/外'))&&fits(section),label+' strip with only current children');
          if($('galleryBrowseDialog').open)ok(equal(names(list),expected)&&fits(list)&&fits(find('galleryBrowseDialog','.dialog-heading')),label+' picker');
          if($('galleryTheaterDialog').open)ok(equal(names(tree),expected)&&fits(tree)&&fits($('theaterNewFolder').parentElement),label+' theater');
          ok(document.documentElement.scrollWidth===innerWidth,label+' no page overflow');
        };
        const item=(host,name)=>host.querySelector('[data-folder-order-name="'+name+'"]');
        const dragFolder=async(host,from,to,after=false)=>{
          const source=item(host,from),target=item(host,to),dataTransfer=new DataTransfer(),horizontal=host===strip;
          const bounds=target.getBoundingClientRect(),part=after ? .75 : .25;
          const emit=(el,type)=>el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer,
            clientX:bounds.left+bounds.width*(horizontal?part:.5),clientY:bounds.top+bounds.height*(horizontal ? .5 : part)}));
          ok(source.draggable&&target.draggable&&emit(source,'dragstart')&&source.classList.contains('is-folder-dragging')&&
            equal([...dataTransfer.types],['application/x-novelai-folder-order'])&&!galleryDrag&&!theater.drag,host.id+' dedicated drag '+from);
          const marker=horizontal?(after?'after':'before'):(after?'below':'above');
          ok(!emit(target,'dragover')&&host.querySelector('.folder-order-'+marker),host.id+' insert '+marker+' '+to);
          const n=writes.length;
          emit(target,'drop');emit(source,'dragend');
          ok(!folderOrderDrag&&!document.querySelector('.is-folder-dragging,.folder-order-before,.folder-order-after,.folder-order-above,.folder-order-below'),
            host.id+' clears feedback on drop');
          await folderOrderSave;
          ok(writes.length===n+1&&equal(saved,galleryFolderOrder)&&equal([...saved].sort(),folderNames.slice(1).sort()),host.id+' persists full order once');
        };
        const clickOrder=async button=>{button.click();await folderOrderSave;};
        const toastAction=text=>[...$('toast').querySelectorAll('button')].find(b=>b.textContent===text);
        checkOrder(initial,'defaults');
        ok(!folderChip(null).draggable&&!folderChip('').draggable&&folderChip('甲').title.includes('拖动'),'all and unclassified stay fixed');
        ok(computeFolderReorder('甲/子2','乙/外',true)===null&&computeFolderReorder('甲/子2','甲',false)===null&&
          computeFolderReorder('空','甲',false)===null,'reject other parents, moving a child to root and no-op reorders');
        await dragFolder(strip,'乙','空');
        checkOrder(['乙','乙/外','空','甲','甲/子2','甲/子10','丁'],'unpinned before pinned');
        ok(galleryIgnoreClickUntil>performance.now()&&shown(toastAction('撤回'))&&shown(toastAction('恢复初始')),'click guard and both toast actions');
        folderChip('乙').dispatchEvent(new MouseEvent('click',{detail:1,bubbles:true,cancelable:true}));
        await checkGalleryLanguages([[$('toast'),'已保存文件夹顺序','title'],[toastAction('撤回'),'撤回'],
          [toastAction('恢复初始'),'恢复初始']],[$('toast')]);
        await clickOrder(toastAction('撤回'));checkOrder(initial,'toast undo');
        ok(!saved.length&&!galleryFolderOrderHistory.length,'undo first drag persists default');
        await dragFolder(strip,'甲/子10','甲/子2');
        await dragFolder(strip,'丁','甲/子10',true);
        checkOrder(changed,'root dropped on child snaps to parent');
        folderMenu(imageButton('a'));
        ok($('undoFolderOrder').hidden&&$('resetFolderOrder').hidden,'image menu excludes order commands');closeGalleryFolderMenu();
        $('galleryFolderBrowse').click();checkOrder(changed,'open picker');
        ok(sort.value==='custom'&&!custom.hidden&&shown($('folderOrderUndoBtn'))&&shown($('folderOrderResetBtn')),'picker shows saved custom order and undo');
        input('galleryBrowseSearch','甲');ok(!list.querySelector('[draggable=true]'),'filtered folders cannot be reordered');
        $('galleryBrowseCharacters').click();
        ok($('folderOrderUndoBtn').hidden&&$('folderOrderResetBtn').hidden&&!list.querySelector('[draggable=true]'),'no order tools for character tags');
        $('galleryBrowseFolders').click();
        await dragFolder(list,'丁','空');checkOrder(['丁','空','甲','甲/子10','甲/子2','乙','乙/外'],'vertical picker');
        $('galleryBrowseManage').click();
        ok(item(list,'丁').matches('.folder-management-row'),'management row is draggable');
        await dragFolder(list,'丁','甲',true);checkOrder(changed,'vertical management rows');
        const picker=$('uiLanguage'),undo=$('folderOrderUndoBtn'),reset=$('folderOrderResetBtn');
        await checkGalleryLanguages([[undo,'撤回排序'],[reset,'恢复初始排序'],[custom,'自定义拖动排序']],
          [undo,reset,sort,$('galleryFolderTools'),find('galleryBrowseDialog','.dialog-heading'),list]);
        for(const code of ['en','ja','zh-CN']){
          picker.value=code;await picker.onchange();await tick();
          const hint=DeskI18n.translate('拖动可改排序'),row=item(list,'空');
          ok((code==='zh-CN'||hint!=='拖动可改排序')&&row.title==='空 · '+hint&&
            row.querySelector('.folder-inline-label').title===DeskI18n.translate('点击改名')+' · 空'&&
            folderChip('空').title.includes('空')&&folderChip('空').title.endsWith(hint)&&
            find('galleryBrowseList','[data-value="null"] span').textContent===DeskI18n.translate('全部')&&
            sort.value==='custom'&&equal(names(list),changed),'translated hints preserve names and order '+code);
          folderMenu(row);
          for(const [id,label] of [['undoFolderOrder','撤回上次文件夹排序'],['resetFolderOrder','恢复文件夹初始排序']]){
            const name=DeskI18n.translate(label);
            ok((code==='zh-CN'||name!==label)&&shown($(id))&&$(id).textContent===name&&fits($(id))&&
              quickCommandScore(quickCommandItems().find(c=>c.name===label),quickCommandKey(name))===3,
              'folder menu and localized command '+id+' '+code);
          }
          closeGalleryFolderMenu();
        }
        item(list,'甲').querySelector('.folder-inline-label').click();
        ok(folderInlineEdit&&!list.querySelector('[draggable=true]'),'inline rename suspends folder dragging');
        folderInlineEdit.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
        checkOrder(changed,'cancel rename restores draggables');
        await clickOrder($('folderOrderUndoBtn'));ok(names(list)[0]==='丁','picker undo reverses one step');
        folderMenu(item(list,'丁'));await clickOrder($('undoFolderOrder'));checkOrder(changed,'second undo via menu');
        closeGalleryBrowse();
        const beforeMove=writes.length;
        await drop(folderChip('乙'),dragStart('b'));
        ok(allImages[1].folder==='乙'&&!galleryDrag&&writes.length===beforeMove,'chip image drop never reorders');
        await openTheater();checkOrder(changed,'open theater');
        const transfer=new DataTransfer();
        find('theaterGrid','[data-view-image=b]').dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:transfer}));
        ok(transfer.getData(GALLERY_DRAG_MIME)==='b'&&transfer.getData('application/x-gallery-theater')==='b'&&
          transfer.getData('DownloadURL').includes('.png:'+dragExportBase+'/b/'),'theater exports PNG without losing either internal format');
        await drop(find('theaterFolders','[data-drop-folder="甲"]'),transfer);
        ok(allImages[1].folder==='甲'&&!theater.drag&&writes.length===beforeMove,'theater image drop never reorders');
        await dragFolder(tree,'丁','空');
        const reordered=['丁','空','甲','甲/子10','甲/子2','乙','乙/外'];
        checkOrder(reordered,'vertical theater');
        ok($('galleryTheaterDialog').contains(toastAction('撤回'))&&shown(toastAction('恢复初始')),'toast actions stay in the active modal');
        await checkGalleryLanguages([[$('theaterResetFolderOrder'),'恢复初始'],[tree,'文件夹 · 拖动排序，拖入图片移动','ariaLabel']],
          [tree,$('theaterResetFolderOrder'),$('theaterNewFolder').parentElement,$('toast')]);
        $('theaterBack').click();await settle();
        const restart=()=>{
          galleryFolderOrderHistory=[];galleryFolderOrder=saved.slice();renderFolders();
          checkOrder(reordered,'restart without history');
        };
        const command=async name=>{
          document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true,cancelable:true}));
          input('quickCommandInput',name);
          const active=find('quickCommandList','[aria-selected=true]');
          ok($('quickCommandDialog').open&&active.ariaDisabled==='false'&&active.textContent.includes(name),'Ctrl+K '+name);
          active.click();await folderOrderSave;
        };
        for(const control of ['resetFolderOrder','folderOrderResetBtn','theaterResetFolderOrder','Ctrl+K']){
          restart();
          if(control==='resetFolderOrder'){folderMenu(folderChip('丁'));ok($('undoFolderOrder').hidden,'no session undo after restart');}
          if(control==='folderOrderResetBtn')$('galleryFolderBrowse').click();
          if(control==='theaterResetFolderOrder')await openTheater();
          const n=writes.length;
          if(control==='Ctrl+K')await command('恢复文件夹初始排序');
          else{ok(shown($(control)),control+' available after restart');await clickOrder($(control));}
          checkOrder(initial,control+' resets');
          ok(writes.length===n+1&&!saved.length&&!galleryFolderOrder.length,control+' clears persisted customization');
          if(control==='folderOrderResetBtn')closeGalleryBrowse();
          if(control==='theaterResetFolderOrder'){$('theaterBack').click();await settle();}
          if(control==='Ctrl+K')await command('撤回上次文件夹排序');
          else await clickOrder(toastAction('撤回'));
          checkOrder(reordered,control+' reset can be undone');
        }
        $('galleryFolderBrowse').click();$('galleryBrowseManage').click();
        for(const mode of ['name','count']){
          ok(sort.value==='custom'&&!custom.hidden,'custom sort before selecting '+mode);
          sort.value=mode;await sort.onchange();await folderOrderSave;
          ok(!saved.length&&galleryFolderPreferences.sort===mode&&sort.value===mode&&custom.hidden,'automatic sort clears saved ranks: '+mode);
          checkOrder(mode==='count'?initial:['空','丁','甲','甲/子2','甲/子10','乙','乙/外'],'automatic '+mode);
          if(mode==='name')await dragFolder(list,'丁','空');
        }
        closeGalleryBrowse();
        const history=clone(galleryFolderOrderHistory);
        api.save_folder_order=async()=>{throw Error('fixture write denied');};
        await commitFolderOrder(computeFolderReorder('丁','空',false));
        ok(!galleryFolderOrder.length&&equal(galleryFolderOrderHistory,history)&&$('toast').textContent.includes('fixture write denied'),
          'failed write restores history and reports the error');
        checkOrder(initial,'failed write rolls back');
        await checkGalleryLanguages([[$('toast'),'保存文件夹排序失败：fixture write denied']],[$('toast')]);
        const delayed=Promise.withResolvers(),queued=[];
        api.save_folder_order=order=>{queued.push(order);return queued.length===1?delayed.promise:order.slice();};
        const first=commitFolderOrder(changed);
        const last=commitFolderOrder(reordered);
        await Promise.resolve();
        ok(equal(queued,[changed])&&equal(galleryFolderOrder,reordered),'rapid drops paint immediately but writes are serialized');
        delayed.reject(Error('first write denied'));await first;await last;
        ok(equal(queued,[changed,reordered])&&equal(galleryFolderOrder,reordered)&&equal(galleryFolderOrderHistory,[...history,[]]),
          'an earlier failure neither repaints nor adds a phantom undo step');
        for(let i=0;i<31;i++)await commitFolderOrder(i%2?reordered:changed);
        ok(galleryFolderOrderHistory.length===30&&equal(galleryFolderOrderHistory.at(-1),reordered),'keep exactly the latest 30 undo steps');
        const added=[...folders,{name:'新夹',count:99},{name:'新夹/新子夹',count:12}];
        ok(equal(sortedGalleryFolders(added).map(f=>f.name),['',...changed,'新夹','新夹/新子夹']),'new high-count folder follows ranked branches');
        await syncFolderChange('乙','重命名',[],{'乙/外':'重命名/外'});
        ok([galleryFolderOrder,...galleryFolderOrderHistory].every(order=>order.includes('重命名/外')&&!order.includes('乙')),
          'rename maps every undo snapshot along with the current tree');
        await syncFolderChange('重命名/外','丁');
        ok([galleryFolderOrder,...galleryFolderOrderHistory].every(order=>order.filter(n=>n==='丁').length===1&&!order.includes('重命名/外')),
          'merge deduplicates current and undo orders');
        folderNames=folderNames.filter(n=>!n.startsWith('乙')&&n!=='丁');
        await syncAutoCleanedFolders();
        ok([galleryFolderOrder,...galleryFolderOrderHistory].every(order=>order.every(n=>folderNames.includes(n))),
          'auto-cleaned paths never return through undo');
        delete api.save_folder_order;delete api.reset_folder_order;
        galleryFolderOrder=[];galleryFolderOrderHistory=[];toast=mockToast;clearTimeout(toastTimer);$('toast').hidden=true;
      }
      await seed();draftDirty=false;draftImageId=null;
      const previewCalls=[],applyCalls=[];
      const group=(role,id,folder)=>({role_name:role,group_key:role,count:1,folder_exists:true,target_folder:folder,image_ids:[id],sample_ids:[id],source_summary:'提示词已含角色',preview_token:'token-'+id});
      const sample={groups:[group('甲','a','甲'),group('乙','b','乙')],unrecognized:{count:1,image_ids:['c'],sample_ids:['c'],preview_token:'token-c'}};
      api.preview_character_sort_groups=async(scope,ids)=>{previewCalls.push([scope,ids]);return clone(sample);};
      api.apply_character_sort_groups=async(groups,cleanup)=>{
        applyCalls.push([clone(groups),cleanup]);
        return {updated:groups.length,archived:groups.length,role_updated:groups.length,cleaned_folders:[],items:[]};
      };
      const organizer=$('characterSortOrganizerDialog'),grid=$('sortGroups');
      $('characterSortOrganizerBtn').click();await settle();
      ok(organizer.open&&fits(organizer)&&fits(grid)&&equal(previewCalls[0],['unclassified',null]),'grouping opens on free unclassified preview');
      ok(grid.childElementCount===3&&grid.querySelectorAll('img[data-thumb]').length===3&&$('sortApply').textContent.includes('2 组')&&!applyCalls.length,'two matching groups and manual unknown card with lazy samples');
      $('sortScope').value='selected';await $('sortScope').onchange();
      ok(equal(previewCalls.at(-1),['selected',['a','b','c']]),'organizer snapshots exact current list');
      $('sortScope').value='all';await $('sortScope').onchange();
      ok(equal(previewCalls.at(-1),['all',null]),'all images scope');
      $('sortAll').click();ok($('sortApply').disabled,'clearing all recognized excludes unknown');$('sortAll').click();
      const target=find('sortGroups','.sort-target');target.value='甲/新装';target.dispatchEvent(new Event('input'));
      ok(grid.firstChild.dataset.create==='true'&&target.list.querySelector('option[value="甲"]'),'new nested path badge and existing folder suggestions');
      find('sortGroups','.sort-rename').click();$('sortApply').click();await settle();
      const [payload,cleanup]=applyCalls[0];
      ok(payload.length===2&&payload[0].create_folder&&!payload[0].rename_titles&&payload[0].target_folder==='甲/新装'&&payload[0].preview_token==='token-a'&&!payload[1].create_folder&&cleanup===$('autoCleanupEmptyFolders').checked,'one atomic apply with individual flags and preview identities');
      $('sortManual').click();const role=find('sortGroups','.sort-role');role.value='清姬';role.dispatchEvent(new Event('input'));
      find('sortGroups','.sort-one').click();await settle();
      ok(applyCalls[1][0][0].role_name==='清姬'&&equal(applyCalls[1][0][0].image_ids,['c']),'manual role assigns only the unknown group');
      await $('sortRefresh').onclick();
      const ready=imageNamingReady,oldState=imageNamingState,oldOptions=imageNamingOptions;
      imageNamingReady=()=>true;imageNamingState={active:'naming',profiles:{naming:{model:'independent',options:{}}}};
      imageNamingOptions={pid:'naming',model:'independent',image_input:true};
      let transferred;
      api.ai_image_processing_targets=async(action,ids)=>{transferred=[action,ids];return ids.map(id=>({id,title:id}));};
      batchSelection=new Set(['a']);
      await $('sortAI').onclick();await settle();
      ok(!organizer.open&&equal(transferred,['organize',['c']])&&calls.some(c=>c[0]==='ai-organize'&&c[1]==='naming'&&c[2]==='c'&&c[3]==='independent'),'unknown IDs only through independent parallel naming');
      imageNamingReady=ready;imageNamingState=oldState;imageNamingOptions=oldOptions;batchSelection.clear();
      $('imageAITools').open=false;
      const beforeDraft=JSON.stringify(draft),beforeGallery=galleryView(),beforeSelected=selected.id;
      folderNames.push('甲/新装');allImages[0].character_names=['角色甲'];allImages[1].favorite=true;taskIds.add('c');
      allImages[2].continuous={frame:1,total:2};allImages.forEach((im,i)=>{im.created=i;im.image=thumb;});
      api.favorite=async(id,value)=>{allImages.find(im=>im.id===id).favorite=value;};
      api.image=async id=>({...allImages.find(im=>im.id===id)});
      invalidateGalleryImages();
      const theaterDialog=$('galleryTheaterDialog'),tiles=$('theaterGrid'),tile=id=>find('theaterGrid','[data-view-image="'+id+'"]');
      $('galleryTheaterBtn').click();await settle();
      ok(theaterDialog.open&&fits(theaterDialog)&&fits(tiles)&&tiles.childElementCount===3&&theaterDialog.clientWidth>innerWidth*.93,'full gallery fills viewport without overflow');
      const theaterBrowse=countCalls('browse');
      folderJump('c').click();
      ok(find('theaterFolders','[data-drop-folder="甲"]').textContent.includes('★')&&find('theaterFolders','[data-drop-folder="甲/新装"]').textContent.includes('└'),'nested folders and pins');
      openFolderAt(find('theaterFolders','[data-drop-folder="甲/新装"]').firstChild,'甲/新装');
      openFolderAt(find('theaterQuick','[data-name=uncategorized]'),'');
      await locateAt(tile('c').querySelector('img'),'c');await locateAt(tile('a').closest('.theater-card'),'a');
      openFolderAt(tiles,'');
      find('theaterFolders','[data-drop-folder="甲/新装"]').click();
      openFolderAt(tiles.querySelector('.empty-small'),'甲/新装');
      find('theaterQuick','[data-name=tasks]').click();ok(tiles.childElementCount===1&&tile('c'),'continuous and active task view');
      find('theaterRoles','button').click();ok(tiles.childElementCount===1&&tile('a'),'live character filter');
      find('theaterQuick','[data-name=favorite]').click();ok(tiles.childElementCount===1&&tile('b'),'favorite-only view');
      folderJump('b').click();
      find('theaterQuick','[data-name=all]').click();input('theaterSearch','图片c');
      folderJump('c').click();await settle();
      ok(countCalls('browse')===theaterBrowse&&equal(galleryView(),beforeGallery)&&selected.id===beforeSelected,
        'dock shortcuts stay inert behind theater all, favorites and search views');
      ok(tiles.childElementCount===1&&tile('c'),'theater search');
      $('theaterOrganizer').click();await settle();$('sortScope').value='selected';await $('sortScope').onchange();
      ok(equal(previewCalls.at(-1),['selected',['c']]),'theater list binds its own IDs rather than the dock');
      $('sortClose').click();input('theaterSearch','');$('theaterSort').value='recent';$('theaterSort').onchange();
      ok(tiles.firstChild.contains(tile('c')),'newest first');
      input('theaterSize','232');ok(getComputedStyle(tiles).getPropertyValue('--theater-size')==='232px','large gallery size independent of dock');
      tile('b').click();await settle();
      ok($('theaterPreview').open&&!$('theaterLoad').disabled&&selected.id===beforeSelected&&JSON.stringify(draft)===beforeDraft,'zoom only, no draft activation');
      testStageBackdrops(ok,$('theaterBackdropSwitch'),[$('theaterImageStage'),$('theaterPicture')]);
      await locateAt($('theaterPicture'),'b');
      $('theaterPicture').click();await settle();
      ok(!$('theaterPreview').open&&theaterDialog.open&&selected.id===beforeSelected,'clicking preview returns to the same gallery');
      tile('b').click();await settle();$('theaterClosePreview').click();await settle();
      const beforeTheaterStar=artistLoadVersion;
      find('theaterGrid','[data-star=a]').click();await settle();
      ok(artistLoadVersion===beforeTheaterStar+1,'theater star refreshes artist library');
      ok(allImages[0].favorite&&find('theaterGrid','[data-star=a]').getAttribute('aria-pressed')==='true','full gallery favorite persists');
      $('theaterSelect').click();tile('a').click();tile('b').click();
      $('theaterMove').click();ok($('moveDialog').open&&equal(moveTargetIds,['a','b']),'theater reuses multi-image move picker');
      $('moveDialog').close();await settle();
      const transfer=new DataTransfer();
      tile('a').dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:transfer}));
      await drop(find('theaterFolders','[data-drop-folder="甲/新装"]'),transfer);
      ok(allImages.slice(0,2).every(r=>r.folder==='甲/新装')&&$('theaterMove').disabled,'drop moves selected group to nested folder and clears moved selection');
      $('theaterNewFolder').click();$('folderName').value='新分类';$('confirmFolder').click();await settle();
      ok(!!find('theaterFolders','[data-drop-folder="新分类"]')&&archiveFolder==='甲','creating from theater leaves editor archive selection unchanged');
      find('theaterFolders','[data-drop-folder="新分类"]').nextElementSibling.click();
      ok($('folderManageDialog').open&&$('folderRenameInput').value==='新分类','rename uses existing manager');
      $('folderManageDialog').close();
      $('theaterBack').click();await settle();
      ok(equal(beforeGallery,galleryView())&&JSON.stringify(draft)===beforeDraft&&taskIds.has('c')&&!theaterDialog.open,'back preserves draft, tasks and dock view');
      await openTheater();let loaded;activateGalleryImage=async id=>{loaded=id;};
      tile('c').click();await settle();$('theaterLoad').click();await settle();
      ok(loaded==='c'&&!theaterDialog.open,'explicit load returns to editor with exact zoomed ID');
      await openTheater();$('seamlessDirectDelete').checked=false;
      let deleted=[];api.delete_images=async ids=>{deleted=ids;allImages=allImages.filter(im=>!ids.includes(im.id));};
      $('theaterSelect').click();tile('b').click();$('theaterDelete').click();
      ok(!deleted.length&&$('theaterDelete').classList.contains('is-armed'),'non-direct deletion requires second click');
      $('theaterDelete').click();await settle();
      ok(equal(deleted,['b'])&&!tile('b')&&tile('a'),'only confirmed image is deleted');
      $('theaterAll').click();ok(theater.chosen.size===2,'select all uses visible theater list');
      $('theaterClear').click();tile('c').click();$('seamlessDirectDelete').checked=true;
      $('theaterDelete').click();await settle();ok(equal(deleted,['c'])&&!tile('c'),'direct delete uses previous setting without new dialog');
      $('theaterBack').click();await settle();
      ok(document.documentElement.scrollWidth<=innerWidth,'workbench no page overflow');
    }
    // Modal form is exercised directly against a fake GET catalogue, never a chat endpoint.
    {
      const modal=$('aiSettingsDialog'),key=$('aiConfigKey'),url=$('aiConfigURL'),model=$('aiConfigModel');
      let saved=[],tests=[];
      const fixture={...connection,workspace:'',base_url:'https://fixture.invalid/v1',protocol:'openai_responses',has_extra_headers:true};
      aiState={...await api.ai_state(),profiles:[fixture]};
      api.ai_save_profile=async value=>{
        saved.push({id:value.id,model:value.model,base_url:value.base_url,protocol:value.protocol,extra_headers:value.extra_headers});
        const {key,extra_headers,...publicFields}=value;
        return {...aiState,active:fixture.id,profiles:[{...publicFields,has_extra_headers:true,id:fixture.id}]};
      };
      const report={ok:true,latency_ms:46,model_count:2,protocol_hint:'OpenAI 兼容',sample_models:['fixture-model','vision-2'],message:'HTTP 200 · 有图片输入声明'};
      const protocol=$('aiConfigProtocol'),advanced=$('aiConfigAdvanced'),headers=$('aiConfigExtraHeaders');
      $('aiSettings').click();editAIConnection(fixture.id);
      ok(!advanced.open&&protocol.value===fixture.protocol&&!headers.value&&!('extra_headers' in readAIConnection())&&
        $('aiConfigHeadersHint').textContent.includes('{}'),'editing preserves existing header secrets without exposing their values');
      headers.value='{}';ok(readAIConnection().extra_headers==='{}','empty object explicitly clears headers');
      editAIConnection();
      const templates=[...$('aiConnectionTemplates').querySelectorAll('[data-ai-template]')];
      key.value='form-only';
      await checkPanelLanguages(ok,modal,[...$('aiLocalConnections').querySelectorAll('button')]);
      advanced.open=true;
      await checkStudioLocales(ok,[modal,advanced,$('aiConnectionTemplates'),...templates],
        [...templates,...$('aiConfigProvider').options,...$('aiConnectionTemplates').querySelectorAll('h3'),
         advanced.querySelector('summary'),protocol.options[0],$('aiConfigHeadersHint'),$('aiConfigURLHint'),
         modal.querySelector('.starter-connect-note'),[$('stageBackdropSwitch'),'aria-label'],
         ...[...$('stageBackdropSwitch').children].map(button=>[button,'title'])]);
      advanced.open=false;
      const localTests=[];
      api.ai_test_profile=async value=>{localTests.push(value);return {...report,message:'已登录 · 额度剩余 80%'};};
      for(const id of ['local_agy','local_codex']){
        const button=modal.querySelector('[data-test-local="'+id+'"]');
        ok(shown(button)&&button.parentElement.textContent.includes(localAIProfiles[id].name),'local connection visible '+id);
        await button.onclick();
        ok(equal(localTests.at(-1),{id})&&button.parentElement.textContent.includes('额度剩余 80%')&&
          !button.disabled&&!saved.length&&key.value==='form-only','local test sends only the CLI id, displays report '+id);
      }
      api.ai_test_profile=async value=>{tests.push(value.base_url);return report;};
      ok(modal.open&&templates.length===21&&equal([...$('aiConnectionTemplates').children].map(section=>section.childElementCount-1),[9,7,5])&&
        $('aiConfigProvider').options.length===21&&protocol.options.length===6,'all presets grouped by platform and six protocol options');
      for(const b of templates){
        key.value='form-only';headers.value='{"api-key":"temporary"}';
        b.click();
        const p=b.dataset.aiTemplate,preset=aiState.presets[p];
        ok($('aiConfigProvider').value===p&&$('aiConfigName').value===preset.label&&!key.value&&!headers.value&&
          url.value===preset.base_url&&protocol.value===preset.protocol&&b.getAttribute('aria-pressed')==='true'&&
          getComputedStyle(b).borderStyle==='solid','template fills provider, URL, protocol without carrying credentials '+p);
        if(['ollama','lmstudio'].includes(p))ok(key.placeholder.includes('留空')&&url.value.startsWith('http://127.0.0.1:'),'keyless local '+p);
        if(p==='responses'||p==='compatible')ok(!url.value&&url.placeholder.includes('中转站'),'neutral URL placeholder '+p);
      }
      for(const provider of ['responses','openai']){
        templates.find(b=>b.dataset.aiTemplate===provider).click();
        for(const endpoint of ['/chat/completions','/responses','/messages']){
          url.value='https://fixture.invalid/v1'+endpoint+'/';url.onblur();
          ok(readAIConnection().base_url.endsWith(endpoint),'auto mode keeps endpoint for '+provider+endpoint);
        }
      }
      templates.find(b=>b.dataset.aiTemplate==='compatible').click();key.value='form-only';
      advanced.open=true;protocol.value='gemini';protocol.onchange();
      url.value='https://generativelanguage.googleapis.com/v1beta';url.onblur();
      ok(readAIConnection().base_url.endsWith('/v1beta')&&protocol.value==='gemini','explicit native Gemini URL survives normalization');
      protocol.value='openai_responses';protocol.onchange();headers.value='{"X-Title":"fixture"}';headers.oninput();
      $('aiConfigKeyToggle').click();ok(key.type==='text','key visible by explicit toggle');
      $('aiConfigKeyToggle').click();ok(key.type==='password','key masked again');
      url.value=' https://fixture.invalid/v1/chat/completions/ ';
      await $('aiTestConnection').onclick();
      ok(equal(tests,['https://fixture.invalid/v1'])&&saved.length===0&&$('aiConnectionTestStatus').textContent.includes('46 ms')&&$('aiConnectionTestStatus').textContent.includes('2 个模型'),'normalized unsaved test result, no profile writes');
      ok(!modal.textContent.includes('form-only')&&modal.scrollWidth<=modal.clientWidth+1,'no key reflected in status, no overflow');
      $('aiConfigModelSearch').value='Vis';$('aiConfigModelSearch').oninput();
      ok($('aiConfigModels').childElementCount===1,'case-insensitive API model filter');
      $('aiConfigModels').firstChild.click();ok(model.value==='vision-2'&&modal.open,'pick model without prematurely closing');
      let finishTest;api.ai_test_profile=()=>new Promise(resolve=>finishTest=resolve);
      const late=$('aiTestConnection').onclick();url.value='https://fixture.invalid/v1/models';url.oninput();finishTest(report);await late;
      ok($('aiConfigModelPicker').hidden,'late probe cannot overwrite a different endpoint');
      api.ai_models=async()=>[{id:'fixture-model',name:'Fixture model'}];
      $('aiSaveFetchModels').click();await settle();
      ok(saved.length===1&&saved[0].base_url==='https://fixture.invalid/v1'&&saved[0].protocol==='openai_responses'&&
        saved[0].extra_headers==='{"X-Title":"fixture"}'&&!headers.value&&modal.open&&key.value===''&&$('aiConfigModels').childElementCount===1,
        'save and fetch retains picker, clears secrets: '+$('aiSettingsStatus').textContent+' '+$('aiConnectionTestStatus').textContent);
      $('aiConfigModels').firstChild.click();$('aiSaveConnection').click();await settle();
      ok(!modal.open&&saved.length===2&&saved.at(-1).model==='fixture-model'&&saved.at(-1).id===fixture.id,'save-and-finish updates same profile');
      $('aiSettings').click();key.value='temporary';headers.value='{"api-key":"temporary"}';$('aiConfigKeyToggle').click();
      modal.close();
      ok(!key.value&&!headers.value&&key.type==='password','close forgets revealed key and custom headers');
    }
    // The assistant uses its production handlers and save queue; only the bridge is simulated.
    {
      bindConciseMode(false);showLeftPanel('chat');
      const card=$('aiConnectCard'),fold=$('aiSettingsDetails'),recent=$('aiRecentModels'),input=$('chatInput');
      const fields=['chatReasoningMode','chatReasoningEffort','chatSpeed'].map($);
      const account='model-bar-account',pid='model-bar-api',longModel='long-model-'+('0123456789'.repeat(8));
      const tiers={mode:'default',effort:'ultra',speed:'default'},writes=[];
      const capabilities=()=>({modes:['default','standard'],efforts_by_mode:{default:['default','ultra','persistent'],standard:['default','low','high']},
        speeds:['default','priority'],selected:clone(tiers)});
      const otherAccount='other-account',forgotten=[];
      api.forget_ai_recent_selection=async entry=>forgotten.push(entry);
      api.chatgpt_state=api.chatgpt_status=async(active=account)=>({profiles:[{id:account,label:'Test account'},{id:otherAccount,label:'Second account'}],
        active,connected:true,sharing:true,model:'chat-a',reasoning:{}});
      api.chatgpt_models=async()=>['chat-a','chat-b'].map(slug=>({slug,name:slug}));
      api.ai_workspace_state=async()=>({active:'chatgpt',profiles:{
        chatgpt:{model:'chat-a',profile_id:account,options:clone(tiers)},
        [pid]:{model:'api-a',profile_id:null,options:{}},local_codex:{model:'codex-a',profile_id:null,options:{}}}});
      api.ai_models=async id=>(id==='local_codex'?['codex-a']:['api-a',longModel]).map(id=>({id,name:id}));
      api.ai_model_options=async()=>capabilities();
      api.ai_default_instruction=async()=>'';
      api.ai_conversations=async(id,w)=>({active:id+w,items:[{id:id+w,title:'独立对话',turns:0}],history:[]});
      const save=api.save_ai_workspace=async(w,state,remember)=>{
        if(remember)writes.push([w,state.active,state.profiles[state.active].model]);
        return state;
      };
      aiState={...await api.ai_state(),profiles:[{id:pid,name:'Relay',provider:'compatible',model:'api-a'},
        {id:'backup-api',name:'Backup',provider:'compatible',model:'api-a'}]};
      aiWorkspaceReady=false;aiWorkspaceDefaults=null;aiRecentModels=[];
      await initializeAIWorkspace('image:bar-start');await restoreAIWorkspace();
      const buttons=()=>[...recent.children],chip=model=>buttons().find(b=>b.title.includes(' · '+model+' · '));
      const active=model=>chip(model)?.getAttribute('aria-pressed')==='true'&&buttons().filter(b=>b.getAttribute('aria-pressed')==='true').length===1;
      const change=async(id,value)=>{$(id).value=value;$(id).dispatchEvent(new Event('change',{bubbles:true}));await aiModelChange;};
      const fits=node=>node.scrollWidth<=node.clientWidth+1;
      const appearance=node=>{
        const s=getComputedStyle(node);
        return [s.backgroundColor,s.borderColor,s.fontWeight,s.borderRadius,s.height];
      };
      const checkModel=(id,other)=>{
        $('chatPanel').scrollTop=0;
        const model=$(id),badge=model.parentElement.querySelector('span'),style=getComputedStyle(model);
        ok(!fold.open&&!fold.contains(model)&&!fold.contains($('aiProvider'))&&
          [model,$('aiProvider'),$('aiSettings')].every(n=>shown(n)&&!n.disabled)&&!shown($(other)),'one active model outside the fold: '+id);
        ok(shown(badge)&&badge.textContent==='模型'&&getComputedStyle(badge).pointerEvents==='none'&&
          Number(style.fontWeight)>=600&&style.backgroundColor!==getComputedStyle($('aiProvider')).backgroundColor&&
          style.borderColor!==getComputedStyle($('aiProvider')).borderColor,'accent and clickable model badge: '+id);
        const rect=model.getBoundingClientRect();
        ok($('aiProvider').getBoundingClientRect().bottom<=rect.top&&rect.bottom<=fold.getBoundingClientRect().top&&fits(card)&&fits($('leftSidebar')),'stable ordering, no card overflow '+id);
        hitVisible($('aiProvider'),'direct provider');hitVisible(model,'direct model '+id);
        hitVisible($(id==='chatModel'?'aiSettings':'apiRefreshModels'),'direct connection action '+id);
        const normal=appearance(model);
        bindConciseMode(true);
        ok(shown(model)&&shown($('aiProvider'))&&equal(normal,appearance(model))&&
          shown(recent)&&[fold,$('aiSettings'),$('apiRefreshModels'),$('aiQuickPresetBar')].every(n=>!shown(n)),'same emphasized model and recent settings in concise: '+id);
        ok($('concisePromptFeed').offsetHeight>=160&&fits(card)&&fits($('chatPanel')),'compact feed height and overflow: '+id);
        bindConciseMode(false);
        $('emptyStart').click();document.querySelector('[data-start-route="assistant"]').click();$('starterSteps').firstElementChild.click();
        ok($('aiProvider').classList.contains('starter-highlight')&&!fold.open,'guide targets exposed provider');
        $('starterStepNext').click();
        ok(model.classList.contains('starter-highlight')&&!fold.open,'guide targets the active picker: '+id);
        $('starterStepBack').click();closeAppGuide();
      };
      checkModel('chatModel','apiModelPicker');
      setChatConversationListOpen(false);
      const compactHeight=card.offsetHeight;
      ok(shown(recent)&&active('chat-a')&&buttons().length===1&&recent.offsetHeight<=25&&compactHeight<=137&&
        !shown($('aiOptionControls'))&&!shown($('aiQuickPresetBar')),'first passive selection seeds one compact chip');
      ok(fold.querySelector('summary').textContent.includes('参数与预设')&&$('aiSettingsSummary').textContent==='思考 Ultra · 速度 默认 · 技能 关'&&fits($('aiSettingsSummary')),'compact tiers replace redundant model name');
      fold.querySelector('summary').click();
      const oneRow=()=>fields.every(n=>shown(n)&&n.offsetTop===fields[0].offsetTop&&Math.abs(n.offsetWidth-fields[0].offsetWidth)<=1);
      ok(oneRow()&&card.offsetHeight<327&&!shown($('apiCustomModel')),'three balanced tier columns, no separate speed row');
      const controls=[...fields,...['chatProfiles','aiQuickPreset','aiQuickApply','aiSkillToggle','aiQuickSaveNew','aiQuickLibraryToggle'].map($)];
      ok(controls.every(n=>shown(n)&&n.offsetHeight>=28&&n.offsetHeight<=30&&getComputedStyle(n).borderRadius===getComputedStyle(fields[0]).borderRadius&&
        getComputedStyle(n).borderColor===getComputedStyle(fields[0]).borderColor),'consistent account, tier and preset controls');
      for(const n of controls)hitVisible(n,'unobstructed expanded setting '+n.id);
      bindConciseMode(true);
      ok(!shown(fold)&&!shown($('aiQuickPresetBar'))&&shown($('chatModel')),'concise hides settings even if left open');
      bindConciseMode(false);ok(fold.open&&oneRow(),'normal layout restores the expanded tier grid');
      const sidebar=$('leftSidebar'),width=sidebar.style.width;
      sidebar.style.width='230px';ok(oneRow()&&fits(card),'230px sidebar retains three columns');
      sidebar.style.width='229px';ok(fields[2].offsetTop>fields[0].offsetTop&&fits(card),'very narrow sidebar wraps without overflow');
      sidebar.style.width=width;
      $('chatSpeed').value='priority';await $('chatSpeed').onchange();
      fold.querySelector('summary').click();
      ok($('aiSettingsSummary').textContent.includes('速度 快速')&&active('chat-a')&&buttons().length===2&&
        buttons()[0].textContent.includes('加速'),'tier-only save creates a distinct speed chip');
      $('chatReasoningEffort').value='persistent';await $('chatReasoningEffort').onchange();
      ok(buttons().length===3&&buttons()[0].textContent.includes('Persistent')&&buttons()[1].textContent.includes('Ultra')&&
        new Set(buttons().map(b=>b.textContent)).size===3,'same model, three distinct compact tier labels');
      for(const concise of [false,true]){
        bindConciseMode(concise);sidebar.style.width='265px';
        const modelBox=$('chatModel').getBoundingClientRect(),bar=recent.getBoundingClientRect();
        ok(shown(recent)&&modelBox.bottom<=bar.top&&buttons().every(b=>{
          const s=getComputedStyle(b),span=getComputedStyle(b.firstChild);
          return shown(b)&&fits(b)&&b.offsetTop===recent.firstChild.offsetTop&&s.borderRadius==='999px'&&
            span.textOverflow==='ellipsis'&&span.whiteSpace==='nowrap'&&b.title===b.getAttribute('aria-label')&&
            b.title.includes('Test account · chat-a · ')&&b.title.split(' / ').length===3;
        })&&[recent,card,sidebar].every(fits),'recent settings row fits 265px: '+concise);
        const pressed=getComputedStyle(buttons()[0]);
        ok(pressed.color===pressed.borderColor&&pressed.color!==getComputedStyle(buttons()[1]).color,'active chip has accent text and border');
        sidebar.style.width=width;
      }
      switchingImage=true;buttons()[2].click();switchingImage=false;
      ok(!aiModelChange&&selectedAIOptions().effort==='persistent','stale click during navigation ignored');
      buttons()[2].click();await aiModelChange;
      ok(equal(selectedAIOptions(),tiers)&&buttons().length===3&&active('chat-a'),'concise chip restores exact same-model effort and speed');
      bindConciseMode(false);
      $('chatReasoningMode').value='standard';await $('chatReasoningMode').onchange();
      $('chatReasoningEffort').value='high';await $('chatReasoningEffort').onchange();
      const high={mode:'standard',effort:'high',speed:'default'};
      ok(equal(selectedAIOptions(),high)&&buttons()[0].textContent.includes('高')&&buttons().length===3,'mode change rebuilds effort choices, drops fourth configuration');
      buttons()[2].click();await aiModelChange;
      ok(equal(selectedAIOptions(),tiers)&&equal(aiWorkspaceProfile('chatgpt').options,tiers),'mode and effort both restored in controls and persisted snapshot');
      const persisted=[{pid:'chatgpt',model:'chat-a',profile_id:account,options:tiers},
        {pid:'chatgpt',model:'chat-a',profile_id:otherAccount,options:high},
        {pid:'backup-api',model:'api-a',profile_id:null,options:tiers}];
      const expired={...tiers,mode:'retired'};
      aiWorkspaceProfile('chatgpt').options=expired;
      loadAIRecentSelections([{...persisted[0],options:expired}]);await restoreAIWorkspace();
      ok(aiOptions.invalid&&$('chatSend').disabled&&recent.hidden&&forgotten.at(-1).options.mode==='retired'&&
        $('chatReasoningMode').selectedOptions[0].disabled,'invalid saved mode is announced and not re-seeded by passive restore');
      aiWorkspaceProfile('chatgpt').options=tiers;
      loadAIRecentSelections([persisted[0],{...persisted[0],model:'retired'}]);await restoreAIWorkspace();
      chip('retired').click();await aiModelChange;
      ok(active('chat-a')&&currentAIModel()==='chat-a'&&!chip('retired')&&forgotten.at(-1).model==='retired'&&
        $('chatStatus').textContent.includes('已失效'),'unlisted subscription model never empties the active picker');
      loadAIRecentSelections(clone(persisted));await restoreAIWorkspace();
      ok(buttons().length===3&&buttons()[1].title.includes('Second account')&&buttons()[0].textContent!==buttons()[1].textContent,
        'startup retains previously unused accounts and connections without reading every model catalog');
      chip('api-a').click();await aiModelChange;
      ok(currentAI()==='backup-api'&&active('api-a'),'cold cross-provider restore validates the model catalog');
      buttons().find(b=>b.title.includes('Second account')).click();await aiModelChange;
      ok(chatState.active===otherAccount&&$('chatProfiles').value===otherAccount&&equal(selectedAIOptions(),high),
        'cross-provider chip restores a different subscription account and its tiers');
      api.save_ai_workspace=async()=>{throw Error('account refused');};
      buttons().find(b=>b.title.includes('Test account')).click();await aiModelChange;
      ok(chatState.active===otherAccount&&active('chat-a')&&equal(selectedAIOptions(),high)&&$('chatStatus').textContent.includes('account refused'),
        'failed account change restores its original model, tiers and active chip');
      api.save_ai_workspace=save;
      buttons().find(b=>b.title.includes('Test account')).click();await aiModelChange;
      ok(chatState.active===account&&aiWorkspaceProfile('chatgpt').profile_id===account&&equal(selectedAIOptions(),tiers),
        'same-provider same-model chip switches accounts and restores all tiers');
      await change('chatProfiles',otherAccount);
      ok(buttons()[0].title.includes('Second account')&&active('chat-a'),'manual account change updates recents');
      buttons().find(b=>b.title.includes('Test account')).click();await aiModelChange;
      $('chatSpeed').value='priority';await $('chatSpeed').onchange();
      await change('chatModel','chat-b');
      ok(currentAIModel()==='chat-b'&&!fold.open&&buttons().length===3&&active('chat-b'),'change subscription model while collapsed');
      chip('chat-a').click();await aiModelChange;
      ok(active('chat-a')&&selectedAIOptions().speed==='priority'&&chatState.active===account,'subscription chip restores the confirmed account tiers');
      input.value='subscription draft';input.dispatchEvent(new Event('input',{bubbles:true}));
      await change('aiProvider',pid);
      checkModel('apiModelPicker','chatModel');
      ok(shown($('apiRefreshModels'))&&!shown($('apiCustomModel'))&&active('api-a')&&!input.value,'collapsed API has refresh, no custom field or borrowed draft');
      fold.open=true;
      ok(shown($('apiCustomModel'))&&!shown($('chatProfiles'))&&oneRow(),'API-only manual model ID stays in settings');
      fold.open=false;await change('apiModelPicker',longModel);
      ok(!fold.open&&currentAIModel()===longModel&&active(longModel)&&buttons().length===3&&recent.offsetHeight<=25&&
        buttons().every(b=>b.offsetTop===recent.firstChild.offsetTop&&fits(b))&&fits(card),'three recent models fit one compact row even with long IDs');
      for(const n of buttons())hitVisible(n,'direct recent model');
      hitVisible(fold.querySelector('summary'),'parameters entry below recent models');
      const read=Promise.withResolvers(),optionsAPI=api.ai_model_options;
      invalidateModelOptions(pid);api.ai_model_options=()=>read.promise;
      const before=writes.length;chip('api-a').click();
      const pending=aiModelChange;
      chip('chat-a').click();
      ok(pending&&aiModelChange===pending&&buttons().every(b=>b.disabled)&&$('aiProvider').disabled&&active(longModel)&&writes.length===before,'pending reads keep last confirmed chip and reject concurrent clicks');
      read.resolve(capabilities());await pending;api.ai_model_options=optionsAPI;
      ok(active('api-a')&&currentAIModel()==='api-a'&&writes.length===before+1&&writes.at(-1)[1]===pid,'single confirmed same-provider switch');
      input.value='API draft';input.dispatchEvent(new Event('input',{bubbles:true}));
      chip('chat-a').click();await aiModelChange;
      ok(currentAI()==='chatgpt'&&input.value==='subscription draft'&&active('chat-a')&&selectedAIOptions().speed==='priority','cross-provider chip restores only its own draft and options');
      const conversations=api.ai_conversations,previousWrites=writes.length;
      api.ai_conversations=async()=>{throw Error('conversation unavailable');};
      chip(longModel).click();await Promise.allSettled([aiModelChange]);api.ai_conversations=conversations;
      ok(writes.length===previousWrites&&currentAI()===chatConversationProvider&&active('chat-a')&&input.value==='subscription draft'&&
        $('chatStatus').textContent.includes('conversation unavailable'),'failed target conversation does not publish a different model');
      api.save_ai_workspace=async(w,state,remember)=>{if(remember)throw Error('selection refused');return save(w,state,remember);};
      chip(longModel).click();await Promise.allSettled([aiModelChange]);
      ok(currentAI()==='chatgpt'&&active('chat-a')&&input.value==='subscription draft'&&$('chatStatus').textContent.includes('selection refused')&&!chatActionsBusy(),'failed cross-provider write leaves confirmed model and conversation intact');
      const gate=Promise.withResolvers(),started=Promise.withResolvers(),count=writes.length;
      api.save_ai_workspace=async(w,state,remember)=>{
        if(remember){started.resolve();await gate.promise;}
        return save(w,state,remember);
      };
      chip(longModel).click();await started.promise;
      const choosing=aiModelChange;
      chip('api-a').click();
      const earlier=switchAIWorkspace('image:bar-skipped'),latest=switchAIWorkspace('image:bar-latest');
      ok(currentAIWorkspace()==='image:bar-start'&&aiModelChange===choosing&&currentAI()==='chatgpt','navigation waits for the whole chip transaction, not an intermediate provider');
      gate.resolve();await Promise.all([choosing,earlier,latest]);api.save_ai_workspace=save;
      ok(equal(writes.slice(count),[['image:bar-start',pid,longModel]])&&currentAIWorkspace()==='image:bar-latest'&&
        currentAI()===pid&&active(longModel)&&currentAIModel()===longModel&&!input.value&&chatConversationWorkspace===currentAIWorkspace(),
        'only exact chip selection is persisted; newest image wins without inheriting text');
      await switchAIWorkspace('image:bar-start');
      ok(input.value==='API draft'&&currentAIModel()===longModel,'returning to original image restores API draft separately');
      invalidateModelOptions(pid);
      api.ai_model_options=async()=>({...capabilities(),modes:['standard'],efforts_by_mode:{standard:['low','high']},selected:{mode:'standard',effort:'low',speed:'default'}});
      chip('api-a').click();await aiModelChange;
      ok(!chip('api-a')&&forgotten.at(-1).model==='api-a'&&active(longModel)&&currentAIModel()===longModel&&aiOptionsReady()&&$('chatStatus').textContent.includes('已失效'),
        'stale tiers remove the chip instead of silently substituting a mode or changing the selection');
      api.ai_model_options=optionsAPI;invalidateModelOptions(pid);
      chip('chat-a').click();await aiModelChange;
      api.chatgpt_sign_out=async()=>({...chatState,connected:false,sharing:false,model:''});
      await $('chatLogout').onclick();
      ok(shown(recent)&&buttons().length===1&&chip(longModel)&&shown($('chatModel'))&&$('chatModel').disabled&&!$('chatModel').value,
        'signed-out subscription cannot be reactivated; the remaining API chip stays visible');
      await change('aiProvider',pid);await change('apiModelPicker','api-a');await change('aiProvider','backup-api');
      const same=buttons().filter(b=>b.title.includes(' · api-a · '));
      ok(same.length===2&&same[0].textContent!==same[1].textContent&&same[0].title.startsWith('Backup · api-a · ')&&same[1].title.startsWith('Relay · api-a · '),
        'identical model IDs are distinguished by connection');
      same[1].click();await aiModelChange;
      ok(currentAI()===pid&&currentAIModel()==='api-a'&&input.value==='API draft','same model on a different provider still switches conversations');
      $('chatSpeed').value='priority';await $('chatSpeed').onchange();
      buttons()[1].click();await aiModelChange;
      ok(currentAI()===pid&&selectedAIOptions().speed==='default'&&active('api-a')&&equal(aiWorkspaceProfile(pid).options,tiers),
        'same API model restores its original speed without switching providers');
      await change('aiProvider','local_codex');fold.open=true;
      ok(active('codex-a')&&shown($('apiRefreshModels'))&&!shown($('apiCustomModel'))&&oneRow(),'local Codex uses its catalog and tiers, not manual API IDs');
      fold.open=false;
      const readModels=api.ai_models;
      aiWorkspaceStates.get(currentAIWorkspace()).profiles.local_agy={model:'retired-agy',profile_id:null,options:clone(tiers)};
      const efforts=['default','low','medium','high','xhigh'];
      api.ai_model_options=async()=>({modes:['default'],speeds:['default'],efforts,efforts_by_mode:{default:efforts},
        default_effort:'medium',selected:{mode:'default',effort:'default',speed:'default'},image_input:true});
      api.ai_models=async()=>['gemini-helium','other-agy'].map(id=>({id,name:id}));
      await change('aiProvider','local_agy');
      ok(currentAIModel()==='gemini-helium'&&aiWorkspaceProfile('local_agy').model==='gemini-helium'&&
        $('chatStatus').textContent.includes('retired-agy')&&!$('chatSend').disabled,'removed Antigravity model recovers with a visible notice: '+
          [currentAI(),currentAIModel(),aiWorkspaceProfile('local_agy').model,$('chatStatus').textContent,$('chatSend').disabled].join(' / '));
      await change('apiModelPicker','other-agy');
      ok(currentAIModel()==='other-agy'&&aiOptionsReady(),'recovered Antigravity model can be changed manually');
      api.ai_models=readModels;api.ai_model_options=optionsAPI;
      {
        const trigger=$('aiQuickSwitcherBtn'),dialog=$('aiQuickSwitcherPopover'),search=$('aiQuickSwitcherSearch');
        const list=$('aiQuickSwitcherList'),tiersBar=$('aiQuickSwitcherOptions'),savedPins=[];
        api.save_ai_pinned_models=async items=>{savedPins.push(clone(items));return items;};
        const press=(key,mods={})=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,...mods,bubbles:true,cancelable:true}));
        const filter=value=>{search.value=value;search.dispatchEvent(new Event('input',{bubbles:true}));};
        const highlighted=()=>list.querySelector('.is-highlighted');
        const chooseOption=async selector=>{await tiersBar.querySelector(selector).onclick();};
        ok(shown(trigger)&&trigger.textContent.includes('other-agy')&&trigger.textContent.includes('Antigravity')&&
          quickCommandItems().some(c=>c.key==='Alt+M'&&c.enabled()),'switcher reflects traditional platform and model selectors, available in Ctrl+K');
        const filters=$('aiQuickSwitcherFilters'),chipFor=id=>filters.querySelector('[data-filter="'+id+'"]');
        const unconfigured={id:'empty-ai',provider:'ollama',name:'本地空平台',base_url:'http://127.0.0.1:11434/v1',workspace:'',model:''};
        aiState.profiles.push(unconfigured);renderAIControls();
        press('m',{altKey:true});
        ok(dialog.open&&document.activeElement===search&&fits(dialog)&&fits(list)&&
          [...list.querySelectorAll('section')].find(s=>s.querySelector('header').textContent==='最近使用').querySelectorAll('[data-model]').length===5&&
          buttons().length===3,'Alt+M focuses search, shows five recents without growing the compact bar');
        await checkStudioLocales(ok,[dialog,list,tiersBar,trigger,filters],
          [$('aiQuickSwitcherTitle'),$('aiQuickManage'),[search,'placeholder'],[trigger,'title'],[list.querySelector('[data-pin]'),'title'],
           chipFor('all'),chipFor('favorites'),chipFor('recent'),list.querySelector('summary'),[filters,'aria-label']]);
        const outline=node=>getComputedStyle(node).borderStyle==='solid'&&parseFloat(getComputedStyle(node).borderWidth)>0;
        ok(fits(filters)&&[search,chipFor('all'),list.querySelector('[data-model]'),list.querySelector('[data-pin]'),tiersBar,
          list.querySelector('[data-platform]'),list.querySelector('[data-refresh]')].every(outline),'bordered filters, cards, model, star, refresh, tiers and search');
        ok(!list.textContent.includes('默认')&&!$('aiQuickTiers').textContent&&list.querySelector('.ai-switch-tier')&&
          chipFor(pid).querySelector('.ai-switch-count').textContent==='2','no default noise, explicit mini tier labels and catalog counts');
        ok(!chipFor('empty-ai')&&!list.querySelector('[data-platform="empty-ai"]')&&list.lastElementChild.matches('details:not([open])')&&
          list.lastElementChild.querySelector('summary').textContent.includes('未拉取 / 空平台'),'empty providers are folded at the bottom, not mixed into filters');
        list.lastElementChild.querySelector('summary').click();
        ok(shown(list.querySelector('[data-refresh="empty-ai"]'))&&shown(list.querySelector('[data-configure="empty-ai"]')),'per-connection empty state actions');
        chipFor('recent').click();
        ok(list.childElementCount===1&&list.querySelectorAll('[data-model]').length===5&&!list.querySelector('details'),'recent filter isolates five choices');
        chipFor(pid).click();
        ok(list.childElementCount===1&&list.firstChild.dataset.platform===pid&&!list.textContent.includes('最近使用')&&
          list.querySelectorAll('[data-model]').length===2&&fits(list),'platform filter excludes recent and unrelated groups');
        filter('HELIUM');ok(!highlighted(),'search and platform filters intersect');chipFor('all').click();
        filter('HELIUM');
        ok(highlighted().dataset.pid==='local_agy'&&highlighted().dataset.model==='gemini-helium','case-insensitive cached model search');
        filter('relay api-a');
        const first=highlighted();
        press('ArrowDown');ok(highlighted()!==first,'keyboard moves across model groups');
        press('ArrowUp');ok(highlighted()===first&&first.dataset.pid===pid,'keyboard returns to the intended connection');
        await first.nextElementSibling.onclick();
        ok(savedPins[0][0].pid===pid&&savedPins[0][0].model==='api-a'&&list.firstChild.textContent.includes('★ 收藏')&&
          highlighted().nextElementSibling.textContent==='★','pin persists a public model snapshot and promotes it to the first group');
        chipFor('favorites').click();
        ok(list.childElementCount===1&&list.querySelectorAll('[data-model]').length===1&&highlighted().dataset.pid===pid,'favorites view restores only pinned selections');
        press('Enter');await aiModelChange;
        ok(!dialog.open&&currentAI()===pid&&$('aiProvider').value===pid&&$('apiModelPicker').value==='api-a'&&
          equal(selectedAIOptions(),tiers)&&!fold.open,'Enter restores pinned connection, model and exact tiers');
        trigger.click();
        await chooseOption('[data-effort="persistent"]');await chooseOption('[data-speed="priority"]');
        ok(dialog.open&&selectedAIOptions().speed==='priority'&&selectedAIOptions().effort==='persistent'&&
          equal(aiWorkspaceProfile(pid).options,selectedAIOptions())&&!fold.open&&fits(tiersBar),'direct effort and speed capsules save through the same settings path');
        await list.querySelector('[data-pin="api-a"]').onclick();
        ok(!savedPins.at(-1).length&&!list.firstChild.textContent.includes('★ 收藏'),'unpin persists immediately');
        press('Escape');bindConciseMode(true);
        ok(!dialog.open&&shown(trigger)&&fits(card),'Escape dismisses; trigger remains in compact mode');
        trigger.click();filter('second account chat-b');press('Enter');await aiModelChange;
        ok(!dialog.open&&currentAI()==='chatgpt'&&chatState.active===otherAccount&&$('chatModel').value==='chat-b',
          'search in compact mode restores an alternate subscription account and model');
        bindConciseMode(false);trigger.click();
        const refreshes=[];api.ai_models=async id=>{refreshes.push(id);return [{id:'deepseek-neon',name:'Neon'}];};
        await list.querySelector('[data-refresh="backup-api"]').onclick();filter('neon');
        ok(equal(refreshes,['backup-api'])&&highlighted().dataset.pid==='backup-api'&&currentAI()==='chatgpt',
          'refresh only the requested connection without switching or sending');
        filter('');list.querySelector('[data-configure="empty-ai"]').click();
        ok(!dialog.open&&$('aiSettingsDialog').open&&aiConfigId==='empty-ai'&&$('aiConfigProvider').value==='ollama','configure opens the correct empty connection');
        $('aiSettingsDialog').close();trigger.click();
        await list.querySelector('[data-refresh="empty-ai"]').onclick();
        ok(equal(refreshes,['backup-api','empty-ai'])&&chipFor('empty-ai')&&list.querySelector('[data-platform="empty-ai"]')&&
          !list.querySelector('[data-configure="empty-ai"]'),'refresh promotes an empty platform to its own filter and card');
        aiState.profiles.pop();aiModelCatalogs.delete('empty-ai');renderAIControls();
        api.ai_models=readModels;
        dialog.dispatchEvent(new MouseEvent('click',{clientX:0,clientY:0,bubbles:true}));
        ok(!dialog.open,'click outside dismisses quick switcher');
      }
      ok(fits(card)&&fits($('leftSidebar'))&&document.documentElement.scrollWidth<=innerWidth,'assistant remains within viewport '+innerWidth);
      await switchAIWorkspace('workflow:bar-fixture');
      ok(!shown(recent)&&![...$('aiProvider').options].some(o=>o.value==='local_codex'),'recent choices do not expose unsupported workflow providers');
    }
    // Replay SQLite snapshots through the real editor, navigation, AI restore and save queues.
    const draftReport={cases:0,minimum:Infinity,overflow:0};
    {
      await seed();await saveChain;clearTimeout(saveTimer);draftDirty=false;
      activateGalleryImage=originalActivateGalleryImage;flush=originalFlush;toast=originalToast;
      bindImagePromptVersions();bindAdvancedPrompts(true);invalidateGalleryImages();
      const sample=window.__newDraftCase,controls=[$('newDraftBtn'),$('newCopyDraftBtn')];
      const heading=document.querySelector('.editor-heading'),pane=heading.closest('.editor');
      const history=[{role:'user',content:'本图对话'},{role:'assistant',content:JSON.stringify(sample.ai)}];
      const writes=[],requests=[],frames=[];
      let disk,holdActivate,holdCreate,holdWrite;
      const storySteps=[];
      api=galleryCacheAPI({...api,
        image:async id=>({...allImages.find(im=>im.id===id),image:thumb,snapshot:clone(sample.original)}),
        activate_image_draft:async id=>{
          if(holdActivate)await holdActivate();
          return clone(id==='a'?sample.original:{...sample.original,positive:'late image'});
        },
        switch_image_prompt_version:async(id,branch)=>clone(sample[branch]),
        workflow:async()=>clone(sample.project),workflow_index:async()=>[clone(sample.project)],
        save_workflow:async project=>{storySteps.push('saved');return clone(project);},
        set_workflow_mode:async active=>{storySteps.push(active?'enter':'exit');return true;},
        precise_reference_thumbnails:async ids=>Object.fromEntries(ids.map(id=>[id,thumb])),
        ai_conversations:async(pid,w)=>({active:w+pid,items:[{id:w+pid,title:w,turns:w==='image:a'?1:0}],
          history:w==='image:a'?clone(history):[]}),
        save_draft:async(value,id)=>{
          writes.push([id,clone(value)]);
          if(holdWrite)await holdWrite();
          disk=clone(value);
          return {saved:true,image_id:id,prompt_version:value.prompt_version,prompt_revision:value.prompt_revision,prompt_digest:value.prompt_digest};
        },
        new_draft:async(mode,before)=>{
          requests.push([mode,clone(before)]);
          if(holdCreate)await holdCreate();
          if(before.workflow)storySteps.push('new');
          const receipt=before.workflow?sample.scene:sample[mode];
          disk=clone(receipt.draft);
          return clone(receipt);
        },
        revision:async id=>{ok(id===sample[requests.at(-1)[0]].revision_id,'undo reads the exact transaction checkpoint');return clone(sample.before);},
        generate:async(job,price,filter,folder,rid,parent)=>{frames.push({job,parent,saved:clone(disk)});return {status:'cancelled'};}
      });
      const input=(id,value)=>{$(id).value=value;$(id).dispatchEvent(new Event('input',{bubbles:true}));};
      const prepare=async()=>{
        await activateGalleryImage('a');await aiWorkspaceRestoring;
        ok(draftImageId==='a'&&$('draftContextTag').textContent==='联动本图 · 图片a'&&draft.positive===sample.original.positive&&
          !$('imagePromptVersions').hidden&&$('imagePromptOriginal').classList.contains('active'),'gallery opens original branch');
        await $('imagePromptAI').onclick();
        ok($('imagePromptAI').classList.contains('active')&&draft.positive===sample.ai.positive&&draft.characters.length===2&&
          currentAIWorkspace()==='image:a'&&equal(chatHistory,history),'real AI branch, roles and image chat restored');
        input('chatInput','本图未发输入');input('positive',sample.before.positive);input('seed','0');
        ok(draftDirty&&equal(draft,sample.before),'click snapshot includes live unsaved values');
      };
      const checkHeading=(concise,narrow)=>{
        const layout=concise?conciseWorkspaceLayout:workspaceLayout;
        layout.left=narrow ? .1 : .24;layout.right=narrow ? .8 : .40;
        renderWorkspaceLayout();heading.parentElement.scrollTop=0;
        const buttons=directActions(),actions=pane.querySelector('.editor-actions');
        const title=$('draftTitle').getBoundingClientRect(),bar=actions.getBoundingClientRect();
        const boxes=buttons.map(b=>b.getBoundingClientRect());
        draftReport.minimum=Math.min(draftReport.minimum,Math.round(pane.getBoundingClientRect().width));
        const excess=Math.max(0,...[heading,actions,actions.parentElement,...buttons].map(n=>n.scrollWidth-n.clientWidth));
        draftReport.overflow=Math.max(draftReport.overflow,excess);
        ok(!excess&&title.width>=128&&title.right<=bar.right+1&&$('draftContextTag').clientWidth>=60&&
          buttons.every(b=>shown(b)&&!b.disabled&&actions.contains(b)),'heading and title fit '+[concise,narrow,bar.width,title.width,excess]);
        ok(boxes[0].top===boxes[1].top&&boxes[0].right<boxes[1].left&&boxes.every((b,i)=>
          b.height===boxes[0].height&&b.left>=bar.left&&b.right<=bar.right+1&&
          [title,...boxes.slice(0,i)].every(r=>r.right<=b.left||r.left>=b.right||r.bottom<=b.top||r.top>=b.bottom)),
          'aligned draft controls do not overlap title or existing tools');
        for(const button of buttons)hitVisible(button,'heading '+button.id);
        $('editorMoreBtn').click();
        for(const b of $('editorMoreMenu').children)hitVisible(b,'narrow editor more '+b.id);
        $('editorMoreBtn').click();
      };
      document.body.classList.remove('ai-hidden','focus-editor');
      workspaceLayout.order=['ai','editor','viewer'];
      ok(controls.map(n=>n.textContent).join('|')==='＋ 新建|带词新建'&&APP_GUIDE_ITEMS.some(item=>item.text.includes('带词新建')),'both draft entries and guide');
      for(const concise of [false,true])for(const [i,mode] of ['blank','copy'].entries()){
        bindConciseMode(concise);await prepare();
        if(!concise&&!i){
          $('aiProvider').value='model-bar-api';$('aiProvider').dispatchEvent(new Event('change'));await aiModelChange;
          $('chatSpeed').value='priority';await $('chatSpeed').onchange();
          input('chatInput','本图未发输入');
        }
        const choice=aiRequestSelection(),saves=writes.length,operations=requests.length;
        ok(choice.pid==='model-bar-api'&&choice.reasoning.speed==='priority','non-default connection and tier selected');
        checkHeading(concise,false);checkHeading(concise,true);
        const imagePreset=presetRecordKey('base'),prior={presetId:'previous-base',committed:true};
        presetUndoRecords.set(imagePreset,prior);presetUndoRecords.set('draft|ai|base',prior);
        if(i)$('editorMoreBtn').click();
        controls[i].click();controls[1-i].click();await draftCreation;await aiWorkspaceRestoring;
        ok(!shown($('editorMoreMenu')),'new draft action dismisses menu');
        ok(requests.length===operations+1&&requests.at(-1)[0]===mode&&equal(requests.at(-1)[1],sample.before)&&
          writes.length===saves,'one transaction with displayed content, no flush to source image');
        ok(!workflowActive&&!switchingImage&&!draftDirty&&draftImageId===null&&$('imagePromptVersions').hidden&&
          $('draftContextTag').textContent==='独立新画稿'&&(!concise||$('concisePromptContext').textContent==='独立新画稿')&&
          $('v2AITarget').textContent==='独立新画稿'&&$('v2AITarget').dataset.workspace==='draft','independent editor and composer contexts');
        ok(currentAIWorkspace()==='draft'&&chatConversationWorkspace==='draft'&&!chatHistory.length&&$('chatInput').value!=='本图未发输入'&&
          equal(aiRequestSelection(),{...choice,workspace_id:'draft'}),'independent chat, same provider, model and all tiers');
        ok(!presetUndoRecords.has(presetRecordKey('base'))&&presetUndoRecords.get(imagePreset)===prior,
          'new document forgets prior draft preset undo, not image preset undo');
        presetUndoRecords.delete(imagePreset);
        ok(equal(draft,sample[mode].draft)&&equal(disk,draft)&&!$('draftTitle').value&&
          workflowParameterKeys.filter(k=>k!=='precise_references').every(k=>draft[k]===sample.before[k]),'full parameter fidelity and immediate local commit');
        if(!i){
          ok(!$('positive').value&&!$('negative').value&&!draft.characters.length&&!$('characterName').value&&
            equal(draft.core,emptyPromptCore())&&equal(draft.prompt_chunks,emptyPromptChunks())&&!$('preciseReferenceList').childElementCount,'blank clears locked content and reference cards');
        }else{
          ok(equal(presetPromptPayload(draft),presetPromptPayload(sample.before))&&$('preciseReferenceList').childElementCount===1&&
            equal(draft.precise_references,sample.before.precise_references),'copy keeps both prompt sides, characters, locked chunks and references');
        }
        await $('toast').querySelector('button').onclick();
        ok(draftImageId===null&&writes.at(-1)[0]===null&&equal(disk,draft),'undo saves only the independent draft');
        ok(equal(draft,{...sample.copy.draft,title:sample.before.title}),'undo recovers exact title, both prompt sides, all role fields, locks, references and settings');
        await activateGalleryImage('a');await aiWorkspaceRestoring;
        ok(equal(chatHistory,history)&&$('chatInput').value==='本图未发输入'&&draft.positive===sample.original.positive,'reopening source keeps image history, unsent input and original version');
        ++draftReport.cases;
      }
      const started=Promise.withResolvers(),release=Promise.withResolvers();
      await prepare();holdActivate=()=>{started.resolve();return release.promise;};
      const late=activateGalleryImage('b');await started.promise;
      ok($('positive').closest('[inert]')&&controls.every(b=>!b.closest('[inert]')),'new actions reachable during a slow read');
      controls[1].click();const independent=draftCreation;
      release.resolve();await Promise.all([late,independent]);holdActivate=null;await aiWorkspaceRestoring;
      ok(draftImageId===null&&equal(draft,sample.copy.draft)&&currentAIWorkspace()==='draft'&&!switchingImage,'late image activation cannot replace the independent draft');
      await prepare();
      const saving=Promise.withResolvers(),commit=Promise.withResolvers(),count=requests.length;
      holdWrite=()=>saving.promise;const write=flush();await tick();
      holdCreate=()=>commit.promise;controls[1].click();window.dispatchEvent(new Event('blur'));
      const generation=generate(1);await tick();
      ok(requests.length===count&&!frames.length,'new draft waits behind existing save before generation');
      holdWrite=null;saving.resolve();await write;await tick();
      ok(requests.length===count+1&&!frames.length&&switchingImage,'no generation before commit acknowledgement');
      commit.resolve();await generation;holdCreate=null;await aiWorkspaceRestoring;
      ok(frames.length===1&&frames[0].parent===null&&equal(frames[0].saved,sample.copy.draft)&&frames[0].job.positive===sample.before.positive,
        'manual generation receives saved independent document without an image parent');
      api.ai_validate_prompt_budget=async()=>{throw new Error('unexpected token validation');};aiAutoGenerateEnabled=true;
      api.ai_auto_generation_snapshot=async(target,plan)=>({draft:clone(disk),kind:target.kind});
      const target=captureChatTarget(),plan={draft:{...clone(draft),positive:'independent AI edit'}},request={};
      await applyChatTargetPlan(target,plan,request);
      ok(request.autoGenerationReceipt.snapshot.kind==='draft'&&request.autoGenerationReceipt.snapshot.draft.positive===plan.draft.positive&&
        writes.at(-1)[0]===null,'AI generation snapshot follows the independent save');
      await prepare();
      const failed=clone(draft),previousWrites=writes.length;
      holdCreate=async()=>{throw Error('fixture commit refused');};
      await controls[0].onclick();holdCreate=null;
      ok(draftDirty&&equal(draft,failed)&&draftImageId==='a'&&currentAIWorkspace()==='image:a'&&writes.length===previousWrites&&
        !$('positive').closest('[inert]')&&controls.every(b=>!b.disabled)&&$('toast').textContent.includes('fixture commit refused'),
        'failed transaction keeps the dirty source visible, unmodified and available for retry');
      await controls[0].onclick();await aiWorkspaceRestoring;
      const undo=$('toast').querySelector('button');
      input('positive','typed after new');await undo.onclick();
      ok(draft.positive==='typed after new'&&!draft.characters.length,'late undo never discards new edits');
      await flush();
      const remote=Promise.withResolvers(),reading=Promise.withResolvers(),readImage=api.image;
      invalidateGalleryImages();
      api.image=async id=>{reading.resolve();await remote.promise;return readImage(id);};
      const slow=activateGalleryImage('b');await reading.promise;
      await controls[0].onclick();remote.resolve();await slow;api.image=readImage;await aiWorkspaceRestoring;
      ok(!chatPendingRestore&&!switchingImage&&draftImageId===null&&currentAIWorkspace()==='draft'&&
        selected.id==='a'&&draft.positive==='','abandoned thumbnail read cannot replace an already independent draft or leave AI pending');
      $('previewMoreBtn').click();
      await enterWorkflow(sample.project,false);await aiWorkspaceRestoring;
      const storyChoice=aiRequestSelection(),storyAccount=chatState.active;
      ok(!shown($('previewMoreMenu'))&&directActions().every(shown),'workflow closes stale popover and retains quick actions');
      $('editorMoreBtn').click();
      ok(workflowActive&&storyChoice.pid==='chatgpt'&&controls.every(shown),'storyboard has its own connection and accessible draft actions');
      controls[1].click();await draftCreation;await aiWorkspaceRestoring;
      ok(equal(storySteps,['enter','saved','exit','new'])&&!workflowActive&&!document.body.classList.contains('workflow-on')&&
        requests.at(-1)[1].workflow.scene_id===sample.project.active&&draftImageId===null&&equal(draft,sample.scene.draft),
        'save and exit storyboard before copying visible scene without workflow ownership');
      ok(chatState.active===storyAccount&&equal(aiRequestSelection(),{...storyChoice,workspace_id:'draft'}),'new draft retains the confirmed storyboard connection, account, model and tiers');
    }
    const pureChat={layouts:0,overflow:0,copies:0,requests:0,jobs:0};
    {
      const [promptButton,strictButton,pureButton]=$('aiChatMode').children;
      const cid='mixed-chat',other='second-chat',history=[
        {role:'user',content:'旧写词指令'},{role:'assistant',content:JSON.stringify(window.__newDraftCase.ai)}
      ];
      const conversation=active=>({active,items:[{id:cid,title:'同一对话',turns:history.length/2},{id:other,title:'另一段',turns:0}],
        history:active===cid?clone(history):[]});
      const message='换成全身背后视角',answer='**直接回复**\n<img src=x>\n'+('x'.repeat(512))+'\n结束';
      const clipboard=[],sent=[],saved=[],sideEffects=[],responses=new Map(),held=Promise.withResolvers();
      const jobs=[],applied=[],cards=$('aiReferenceCards');
      const write=text=>{$('chatInput').value=text;$('chatInput').dispatchEvent(new Event('input',{bubbles:true}));};
      const switchTo=async button=>{
        button.click();await settle();
        ok(!button.disabled&&button.getAttribute('aria-pressed')==='true'&&aiChatMode===button.dataset.chatMode&&
          $('chatPanel').dataset.chatMode===aiChatMode&&saved.at(-1)===aiChatMode,'mode switch persisted and selected '+button.dataset.chatMode);
      };
      const copy=(button,text)=>{
        ok(button&&!button.disabled,'copy control is available');
        button.click();ok(clipboard.at(-1)===text,'copy preserves complete multiline text');pureChat.copies++;
      };
      bindAIStatus();bindAIAutoGeneration(true);setChatConversationListOpen(false);
      sendFilter={enabled:true,minor_protection:false,scene_positive:'unsaved meadow',scene_negative:'rain',
        character_positive:'red coat',character_negative:'scarf'};
      aiRequests.clear();aiSelectedRequestId='';aiOptions.image_input=true;
      showLeftPanel('chat');renderChatConversations(conversation(cid));renderChatState(chatState);
      const untouched=clone(draft),placeholder=$('chatInput').placeholder,selection=clone(aiRequestSelection());
      copyText=text=>clipboard.push(text);
      api.set_ai_chat_mode=async mode=>{saved.push(mode);return mode;};
      api.ai_gallery_reference=async()=>clone(galleryRefs.b);
      api.ai_import_attachment_bytes=async(name,b64,...scope)=>{
        ok(equal(scope,[currentAIWorkspace(),currentAI(),cid]),'mode does not change backend attachment ownership');
        return {id:'pure-photo',kind:'image',preview:thumb,name};
      };
      api.ai_conversations=async(pid,workspace)=>conversation(workspace==='draft'?cid:other);
      api.ai_request_status=async(pid,id)=>responses.get(id)||null;
      const ask=async(...args)=>{
        sent.push(args);const id=args[6],task=aiRequests.get(id),index=sent.length;
        if(args[1]==='延迟回答')await held.promise;
        const prompts={reply:index===1?answer:'已调整 '+index,positive:'full body, over-the-shoulder framing, garden '+index,
          negative:'back of head only',core:{positive:'override locked style',negative:null},
          characters:args[3].characters.map((c,i)=>({id:i+1,source_index:i,name:c.name,
            positive:'from behind, ruby-red irises, pose '+i,negative:'back to viewer, glare '+i,
            core:{positive:null,negative:'override locked role'}}))};
        const content=JSON.stringify(prompts);
        responses.set(id,{...task.activity,status:'ready',message:'等待填入',raw_text:content,received_chars:content.length});
        if(args[10]===cid)history.push({role:'user',mode:'pure_chat',content:args[1],request_id:id},
          {role:'assistant',mode:'pure_chat',structured:true,content,request_id:id});
        return {mode:'pure_chat',prompts,reference_protection:[],workspace_id:args[12],request_id:id};
      };
      api.ai_ask=ask;
      api.ai_applied=async(pid,id,success,message,workspace)=>{
        applied.push({id,success,workspace});
        const state={...responses.get(id),status:success?'applied':'not_applied',message};
        responses.set(id,state);return state;
      };
      api.ai_auto_generation_snapshot=async(target,plan)=>({draft:clone(plan.draft),filter:clone(sendFilter),folder:null,advanced_prompts_enabled:true});
      api.ai_generation_status=async(pid,id,status,message,task,completed)=>{
        const state={...responses.get(id),auto_generation:{status,message,completed},status:'applied'};
        responses.set(id,state);return state;
      };
      runGenerationTask=async task=>{jobs.push(task);task.completed=task.count;};
      {
        const modes=quickCommandItems().filter(c=>['切换至专注执行模式（不自由发挥）','切换至提示词模式','切换至纯净对话模式'].includes(c.name));
        ok(modes.length===3&&modes.every(c=>c.enabled()),'Ctrl+K offers three distinct mode commands');
        modes.find(c=>c.name.includes('专注')).execute();await settle();
        ok(aiChatMode==='strict'&&saved.at(-1)==='strict','strict command activates shared prompt conversation');
        const settings={prompt:'普通文本',strict_prompt:'严格文本'},edits=[];
        api.ai_instructions=async()=>clone(settings);
        api.ai_save_instructions=async(text,mode)=>{
          edits.push([mode,text]);settings[mode==='strict'?'strict_prompt':'prompt']=text;return clone(settings);
        };
        api.ai_reset_instructions=async mode=>api.ai_save_instructions('默认'+mode,mode);
        await $('chatFixedPrompt').onclick();
        const [normal,strict]=$('chatFixedPromptMode').children,text=$('chatFixedPromptText');
        ok($('chatFixedPromptDialog').open&&strict.getAttribute('aria-pressed')==='true'&&text.value==='严格文本','system prompt opens at current mode');
        for(const node of [normal,strict])assertStudioControl(ok,node);
        await checkPanelLanguages(ok,$('chatFixedPromptDialog'),[normal,strict]);
        $('chatFixedPromptMode').style.width='190px';
        ok(strict.offsetTop>normal.offsetTop&&[normal,strict].every(node=>node.scrollWidth<=node.clientWidth),
          'system prompt modes wrap without clipping in a narrow dialog');
        $('chatFixedPromptMode').style.removeProperty('width');
        text.value='只改颜色';normal.click();ok(text.value==='普通文本','independent normal editor');
        text.value='普通改写';await $('chatFixedPromptSave').onclick();
        strict.click();ok(text.value==='只改颜色','switching tabs retains unsaved strict edits');
        await $('chatFixedPromptSave').onclick();await $('chatFixedPromptReset').onclick();
        ok(text.value==='默认strict'&&settings.prompt==='普通改写'&&$('chatFixedPromptDialog').scrollWidth<=$('chatFixedPromptDialog').clientWidth,'strict reset leaves normal prompt intact');
        normal.click();await $('chatFixedPromptReset').onclick();
        ok(equal(edits,[['prompt','普通改写'],['strict','只改颜色'],['strict','默认strict'],['prompt','默认prompt']]),'both prompt modes save and reset separately');
        $('chatFixedPromptClose').click();
        let strictRequest;
        const originalRemember=rememberSentAIInstruction,originalPlan=applyChatTargetPlan;
        rememberSentAIInstruction=async()=>{};
        applyChatTargetPlan=async()=>false;
        api.ai_ask=async(...args)=>{
          strictRequest=args;
          responses.set(args[6],{...aiRequests.get(args[6]).activity,status:'ready',message:'等待填入'});
          return {prompts:{...clone(args[3]),positive:'blue sky'}};
        };
        write('只改成 blue sky');await sendChatPrompt();await settle();
        const task=aiRequests.get(strictRequest[6]);
        ok(strictRequest[17]===false&&strictRequest[18]==='strict'&&task.chat_mode==='strict'&&task.operation==='prompt'&&
          task.cid===cid&&chatHistory[0].content==='旧写词指令','strict request snapshots mode and shares normal history');
        ok(!$('chatManualApply').hidden&&!$('chatManualApply').disabled,'strict result can be manually applied');
        rememberSentAIInstruction=originalRemember;applyChatTargetPlan=originalPlan;api.ai_ask=ask;
        aiRequests.clear();aiSelectedRequestId='';await switchTo(promptButton);
      }
      const unexpected=label=>()=>sideEffects.push(label);
      aiSkillSelection=unexpected('skills');rememberSentAIInstruction=unexpected('instruction');
      api.ai_analyze_failure=unexpected('analysis');api.generate=unexpected('generate');
      const reconcile=reconcileViewConflictsForInstruction;
      reconcileViewConflictsForInstruction=(...args)=>{sideEffects.push('view cleanup');return reconcile(...args);};
      ok(!isPureChat()&&promptButton.textContent==='提示词'&&strictButton.textContent==='专注执行'&&strictButton.title.includes('不自由发挥')&&pureButton.textContent==='纯净对话'&&
        pureButton.title.includes('不附带默认写词规则、技能与自动清冲突')&&pureButton.title.includes('带上当前画稿与参考资料')&&
        pureButton.title.includes('自动填入提示词框')&&promptButton.getAttribute('aria-pressed')==='true','mode selector describes writeback');
      write('尚未发送的写词草稿');$('chatUseCurrentImage').checked=false;
      updateAIAttachments(aiAttachmentScope(),()=>[photoFile('prompt-photo')]);
      const saveMode=api.set_ai_chat_mode;
      api.set_ai_chat_mode=async()=>{throw Error('未能保存对话模式');};
      await pureButton.onclick();
      ok(!isPureChat()&&!aiChatModeSaving&&$('chatStatus').textContent.includes('未能保存')&&
        $('chatInput').value==='尚未发送的写词草稿'&&aiAttachments[0].id==='prompt-photo','failed preference write keeps original mode and input');
      api.set_ai_chat_mode=saveMode;
      for(const concise of [false,true])for(const narrow of [false,true]){
        const layout=concise?conciseWorkspaceLayout:workspaceLayout;
        layout.left=narrow ? .1 : .24;layout.right=narrow ? .8 : .48;
        bindConciseMode(concise);renderWorkspaceLayout();$('chatPanel').scrollTop=0;
        const label=(concise?'concise':'normal')+(narrow?' minimum':' regular');
        for(const button of [promptButton,strictButton,pureButton])hitVisible(button,label+' prompt selector');
        ok(shown(quickBar)&&$('chatInput').value==='尚未发送的写词草稿'&&aiAttachments[0].id==='prompt-photo','prompt controls and draft intact '+label);
        if(!concise){
          const tools=[$('aiAttach'),$('chatFixedPrompt'),$('chatUseCurrentImage').parentElement];
          const line=tools[0].getBoundingClientRect();
          ok(tools.every(node=>shown(node)&&Math.abs(node.getBoundingClientRect().top-line.top)<1&&node.scrollWidth<=node.clientWidth)&&
            tools[0].parentElement.scrollWidth<=tools[0].parentElement.clientWidth,'single unclipped attachment row '+label);
        }
        await switchTo(strictButton);
        ok($('chatInput').placeholder.startsWith('严格执行模式')&&$('chatSend').textContent.startsWith('专注发送')&&
          shown($('v2AITarget'))&&$('v2AITarget').textContent.startsWith('专注执行 · ')&&
          $('chatInput').value==='尚未发送的写词草稿'&&aiAttachments[0].id==='prompt-photo','strict mode shares draft, attachments and target '+label);
        ok([...$('aiChatMode').children].every(b=>b.offsetTop===promptButton.offsetTop&&b.scrollWidth<=b.clientWidth)&&
          [$('chatPanel'),$('aiChatMode'),$('chatSend')].every(n=>n.scrollWidth<=n.clientWidth),'strict mode fits on one row '+label);
        const modes=[...$('aiChatMode').children],first=promptButton.getBoundingClientRect();
        ok(modes.length===3&&modes.every(button=>{
          const rect=button.getBoundingClientRect(),text=document.createRange();
          text.selectNodeContents(button);
          return Math.abs(rect.top-first.top)<=2&&Math.abs(rect.width-first.width)<=1&&rect.height>=26&&
            text.getClientRects().length===1&&text.getBoundingClientRect().width<=button.clientWidth;
        })&&document.documentElement.scrollWidth<=innerWidth,'three equal single-line mode buttons at '+innerWidth+' '+label);
        for(const node of modes)assertStudioControl(ok,node);
        await checkPanelLanguages(ok,$('chatPanel'),modes);
        ok(getComputedStyle(strictButton).backgroundColor!==getComputedStyle(promptButton).backgroundColor,
          'strict selection is visually distinct '+label);
        $('editorMoreBtn').click();await switchTo(pureButton);
        ok(!shown($('editorMoreMenu'))&&directActions().every(shown),'no stale editor menu when switching to pure chat '+label);
        for(const node of [promptButton,pureButton,$('chatSend'),$('aiAttach')])hitVisible(node,label+' pure '+node.textContent);
        const tools=[quickBar,$('v2ReplaceCleanToggle'),$('chatFixedPrompt'),$('aiInstructionsBtn'),$('conciseFailAutoAIToggle')];
        const auto=concise?$('conciseAutoGenToggle'):$('aiAutoGenerate');
        ok(tools.every(n=>!shown(n))&&!$('aiSettingsSummary').textContent.includes('技能')&&shown($('v2AITarget'))&&
          shown($('chatUseCurrentImage'))&&shown(auto)&&!auto.disabled&&$('chatSend').textContent==='纯净发送、写入画稿并生图'&&
          $('v2AITarget').textContent==='纯净模式 · 独立新画稿'&&!$('chatSend').disabled,'no writing controls, real target and generation '+label);
        ok($('aiProvider').querySelector('[value=local_codex]').text.includes('纯净对话')&&
          !$('chatInput').value&&!aiAttachments.length&&!$('chatUseCurrentImage').checked,'pure input is independent '+label);
        const nodes=[$('chatPanel'),$('aiChatMode'),promptButton,strictButton,pureButton,$('chatSend'),$('chatInput'),$('aiAttach'),auto];
        const count=draft.count;draft.count=50;
        updateAIAttachments(aiAttachmentScope(),()=>[photoFile('layout')]);
        ok(shown(cards)&&$('chatSend').textContent==='纯净按图信息填入并生成 50 张','pure two-digit empty input action '+label);
        hitVisible($('chatSend'),'pure metadata and generate '+label);
        bindAIAutoGeneration(false);
        ok($('chatSend').textContent==='纯净按图信息发送并填入','pure empty input without generation '+label);
        hitVisible($('chatSend'),'pure metadata and fill '+label);
        draft.count=count;updateAIAttachments(aiAttachmentScope(),()=>[]);bindAIAutoGeneration(true);
        const excess=Math.max(0,...nodes.map(n=>n.scrollWidth-n.clientWidth));
        pureChat.overflow=Math.max(pureChat.overflow,excess);pureChat.layouts++;
        ok(!excess,'zero mode control overflow '+label+' '+excess);
        await switchTo(promptButton);
        ok($('chatInput').placeholder===placeholder&&shown(quickBar)&&aiAutoGenerateEnabled&&equal(aiRequestSelection(),selection)&&
          aiAttachments[0].id==='prompt-photo'&&$('chatInput').value==='尚未发送的写词草稿','restored original prompt settings '+label);
      }
      await switchTo(pureButton);write(message);
      await addDroppedReferences(['a'],false);
      ok(aiAttachments[0].id==='pure-photo'&&shown(cards)&&chatReferenceDrafts.get(visibleChatKey()).length===1&&
        $('conciseAttachments').hidden,'dragged reference and example stay paired in pure chat');
      aiOptions.image_input=false;await sendChatPrompt();
      ok(sent.length===0&&$('chatStatus').textContent.includes('不支持图片')&&$('chatInput').value===message&&
        aiAttachments.length===1,'text-only model rejects an image without losing input');
      aiOptions.image_input=true;selected={id:'a',title:'当前图片',missing:false};$('chatUseCurrentImage').checked=true;
      await switchTo(promptButton);
      ok(!$('chatUseCurrentImage').checked&&aiAttachments[0].id==='prompt-photo','independent current-image choice');
      await switchTo(pureButton);
      ok($('chatUseCurrentImage').checked&&$('chatInput').value===message&&aiAttachments[0].id==='pure-photo','restored unsent pure message and image');
      await sendChatPrompt();await settle();
      const args=sent[0];
      ok(args&&args[1]===message&&args[17]===true&&args[18]==='pure_chat'&&args[14]===null&&args[12]==='draft'&&args[10]===cid&&
        args[3].positive===untouched.positive&&args[3].negative===untouched.negative&&args[3].core.positive_locked&&
        args[3].readonly.style.positive==='stars'&&args[3].characters[1].core.negative_locked&&args[8].characters.length===2&&
        equal(args[9],effectiveSendFilter())&&args[9].enabled,'pure request keeps current prompts, locks and filter, not skills: '+$('chatStatus').textContent);
      ok(equal(args[5],['pure-photo'])&&args[7]===selected.id&&args[15][0].image_id==='pure-photo'&&
        args[15][0].positive===galleryRefs.b.prompt.positive&&equal(args[15][0].characters,galleryRefs.b.prompt.characters)&&
        cards.hidden&&!chatReferenceDrafts.has(visibleChatKey()),'pure request carries the full reference and linked image, cleared on submit');
      const checkFill=(index,label)=>{
        ok(selectedAIRequest()?.operation==='pure_chat'&&selectedAIRequest().applied&&applied.at(-1).success&&
          applied.at(-1).workspace===currentAIWorkspace()&&draft.positive.includes('garden '+index)&&
          draft.positive.includes('over-the-shoulder framing')&&draft.negative.includes('back of head only')&&
          draft.characters.length===2&&draft.characters.every((c,i)=>['from behind','ruby-red irises','pose '+i].every(tag=>c.positive.includes(tag))&&
            ['back to viewer','glare '+i].every(tag=>c.negative.includes(tag)))&&detectPromptViewConflicts(draft).length>0,
          label+' automatic write preserves conflicting terms in all fields: '+$('chatStatus').textContent);
        ok(!sideEffects.length,label+' no rule injection or conflict postprocessing: '+sideEffects);
      };
      checkFill(1,'concise');
      ok($('positive').value===draft.positive&&$('negative').value===draft.negative&&draft.positive.includes('unsaved meadow')&&
        draft.negative.includes('rain')&&draft.characters[0].positive.includes('red coat')&&draft.characters[1].negative.includes('scarf')&&
        draft.core.positive==='watercolor'&&draft.characters[1].core.negative==='mask'&&equal(draft.prompt_chunks,untouched.prompt_chunks),
        'four-region restoration, locked cores and readonly blocks survive pure fill');
      for(const [i,role] of draft.characters.entries()){
        $('characterTabs').children[i].click();
        ok($('characterPositive').value===role.positive&&$('characterNegative').value===role.negative,'visible pure role editors '+i);
      }
      ok(jobs.length===1&&jobs[0].sourceWorkspace==='draft'&&jobs[0].frames.length===draft.count&&
        jobs[0].frames.every(f=>f.positive===draft.positive&&equal(f.characters,draft.characters)),
        'automatic generation receives the filled draft exactly once');
      const compact=$('concisePromptList').querySelector('[data-mode=pure_chat]');
      ok(compact&&compact.querySelector('.pure-chat-text').textContent===answer&&!compact.querySelector('img')&&
        shown(compact.querySelector('.pure-chat-apply'))&&!compact.textContent.includes('旧写词指令'),'concise feed renders reply and reapply, no HTML or prompt history');
      within(compact,'long pure chat answer');
      hitVisible(compact.querySelector('.pure-chat-copy'),'concise copy full plain text');
      copy(compact.querySelector('.pure-chat-copy'),answer);
      ok($('aiRequestState').textContent.includes('已填入')&&$('aiRequestState').textContent.includes('生图完成')&&
        $('chatManualApply').hidden&&$('aiFailureAnalysis').hidden,'pure activity includes writeback and generation, never starts analysis');
      copy($('aiRequestCopy'),answer);
      bindConciseMode(false);renderWorkspaceLayout();$('chatPanel').scrollTop=0;
      const regular=$('chatMessages').querySelector('.assistant[data-mode=pure_chat]');
      ok(regular&&regular.querySelector('.pure-chat-text').textContent===answer&&!regular.querySelector('img')&&shown(regular.querySelector('.pure-chat-apply'))&&
        $('chatMessages').querySelector('.assistant[data-mode=prompt] details'),'normal mode renders mixed history with disjoint actions');
      within(regular,'normal multiline chat');
      regular.querySelector('.pure-chat-copy').scrollIntoView({block:'center',behavior:'instant'});
      hitVisible(regular.querySelector('.pure-chat-copy'),'normal copy full plain text');
      copy(regular.querySelector('.pure-chat-copy'),answer);
      draft.positive='unsaved meadow, temporary';renderDraft();
      await regular.querySelector('.pure-chat-apply').onclick();await settle();
      ok(draft.positive.includes('garden 1')&&!draft.positive.includes('temporary')&&jobs.length===1,
        'bubble reapplies the answer without generating the same request twice');
      $('chatUseCurrentImage').checked=false;write('');
      updateAIAttachments(aiAttachmentScope(),()=>[photoFile('metadata')]);
      const selectMode=mode=>{const select=cards.querySelector('select');select.value=mode;select.onchange();};
      selectMode('original');
      ok(!usesImageInformation(aiAttachments[0])&&sendsImagePixels(aiAttachments[0])&&!$('chatSend').textContent.includes('按图信息'),
        'ordinary attachment mode never enables the metadata shortcut');
      selectMode('info_image');
      ok(usesImageInformation(aiAttachments[0])&&sendsImagePixels(aiAttachments[0]),'information plus clean pixels can be selected');
      selectMode('info');aiOptions.image_input=false;
      await sendChatPrompt();await settle();
      ok(sent.length===2&&sent[1][1].trim()&&equal(sent[1][16],{metadata:'info'})&&sent[1][17]&&jobs.length===2&&
        jobs[1].frames.length===draft.count&&jobs[1].frames[0].positive.includes('garden 2'),
        'normal pure metadata-only auto-generation works with no input or image-capable model: '+$('chatStatus').textContent);
      checkFill(2,'normal');
      aiOptions.image_input=true;bindAIAutoGeneration(false);
      write('延迟回答');
      const first=sendChatPrompt();await settle();
      const waiting=aiRequests.get(sent[2][6]);
      updateAIRequest(waiting,{...waiting.activity,status:'receiving',preview:'流式正文'});
      ok($('aiResponseText').textContent==='流式正文'&&waiting.running,'streaming pure text visible while pending');
      copy($('aiRequestCopy'),'流式正文');
      write('另一条消息');await sendChatPrompt();
      ok(waiting.running&&!aiRequests.get(sent[3][6]).running&&aiRequests.size===4&&jobs.length===2,
        'independent concurrent requests finish out of order, disabled switch does not enqueue');
      checkFill(4,'normal without generation');
      renderChatConversations(conversation(other));selectCurrentAIRequest();
      ok(!selectedAIRequest()&&aiRequests.has(waiting.id)&&!$('chatMessages').querySelector('.pure-chat-text'),'switch conversations without losing running task');
      await switchAIWorkspace('image:a');await aiWorkspaceRestoring;
      ok(currentAIWorkspace()==='image:a'&&isPureChat()&&!$('chatInput').value&&aiRequests.get(waiting.id)===waiting&&
        !selectedAIRequest()&&!$('chatMessages').querySelector('.pure-chat-copy'),'image change keeps request, no writing preset or unrelated chat leaks');
      await switchTo(promptButton);held.resolve();await first;
      ok(chatConversations.active===other&&waiting.result.reply==='已调整 3'&&!waiting.running&&!waiting.applied&&draft.positive.includes('garden 4'),
        'late reply never overwrites the edited target or changes active conversation');
      await switchAIWorkspace('draft');await aiWorkspaceRestoring;
      ok($('chatInput').value==='尚未发送的写词草稿'&&aiAttachments[0].id==='prompt-photo'&&
        $('chatMessages').querySelectorAll('.pure-chat-copy').length===4,'prompt draft and mixed history survive late replies');
      await switchTo(pureButton);selectAIRequest(waiting.id);
      ok(shown($('chatManualApply'))&&!$('chatManualApply').disabled,'unapplied pure result has a manual action');
      draft=clone(waiting.target.draft);renderDraft();
      await $('chatManualApply').onclick();await settle();
      checkFill(3,'manual');
      ok($('chatManualApply').hidden&&jobs.length===2,'manual action finishes without generation when disabled');
      bindConciseMode(true);
      aiRequests.clear();aiSelectedRequestId='';renderAIRequests();
      ok($('concisePromptList').querySelectorAll('.pure-chat-copy').length===4&&
        $('concisePromptList').querySelector('.pure-chat-text').textContent===waiting.result.reply,'reopened history renders reply without live task cache');
      copy($('concisePromptList').querySelector('.pure-chat-copy'),waiting.result.reply);
      for(const [id,text] of [['legacy','旧纯文本回复'],['legacy-json',JSON.stringify(waiting.result)]]){
        history.push({role:'user',mode:'pure_chat',content:'旧对话',request_id:id},
          {role:'assistant',mode:'pure_chat',content:text,request_id:id});
        renderChatConversations(conversation(cid));renderConcisePromptFeed();
        const legacy=$('concisePromptList').querySelector('[data-request-id="'+id+'"]');
        ok(legacy.querySelector('.pure-chat-text').textContent===text&&!shown(legacy.querySelector('.pure-chat-apply')),
          'legacy plain-text answers remain readable but cannot write to the draft: '+id);
      }
      $('emptyStart').click();document.querySelector('[data-start-route="assistant"]').click();
      ok($('starterState').textContent.includes('纯净对话')&&$('starterState').textContent.includes('填入后生图'),
        'assistant guide follows the live mode instead of the startup preference');
      closeAppGuide();
      const preference=Promise.withResolvers();
      api.set_ai_chat_mode=async mode=>{await preference.promise;return saveMode(mode);};
      const pendingChange=promptButton.onclick();
      beginChatRestore(currentAIWorkspace(),currentAI(),other);write('导航中的对话草稿');
      preference.resolve();await pendingChange;
      renderChatConversations(conversation(other));renderChatState(chatState);
      ok(!isPureChat()&&$('chatInput').value!=='导航中的对话草稿','navigation during mode save cannot leak text into the other mode');
      await switchTo(pureButton);
      ok($('chatInput').value==='导航中的对话草稿','deferred input returns to its original conversation and mode');
      api.ai_ask=async(...args)=>{
        const task=aiRequests.get(args[6]);
        responses.set(task.id,{...task.activity,status:'refused',message:'content filter'});
        throw Error('content filter');
      };
      const beforeFailure=clone(draft);
      await sendChatPrompt();
      ok($('chatInput').value==='导航中的对话草稿'&&$('aiRequestState').textContent.includes('AI 已拒绝')&&
        $('aiFailureAnalysis').hidden&&$('chatManualApply').hidden,'failed pure chat preserves input and never starts automatic prompt diagnosis');
      ok(!sideEffects.length&&equal(draft,beforeFailure)&&jobs.length===2,'failed pure request never writes or generates '+JSON.stringify(sideEffects));
      api.ai_ask=ask;
      bindConciseMode(false);await activateGalleryImage('a');await aiWorkspaceRestoring;
      let imagePlan;
      api.ai_apply_target=async(target,plan)=>{imagePlan={target,plan};return true;};
      api.image_prompt_version_state=async()=>({...clone(imagePlan.plan.draft),prompt_version:'ai'});
      for(const concise of [true,false]){
        bindConciseMode(concise);bindAIAutoGeneration(true);renderWorkspaceLayout();
        ok($('chatSend').textContent==='纯净发送、写入 AI 版并生图','pure linked image generation label '+concise);
        within($('chatSend'),'linked image and generation '+concise);
        bindAIAutoGeneration(false);
        ok($('v2AITarget').textContent.startsWith('纯净模式 · 本图 · ')&&$('chatSend').textContent==='纯净发送并写入本图 AI 版'&&
          ['imagePromptOriginal','imagePromptAI','promptCompareOpen'].every(id=>shown($(id))&&!$(id).disabled),
          'pure mode exposes linked image AI version, original and comparison '+concise);
        within($('imagePromptVersions'),'pure version controls '+concise);
      }
      write(message);await sendChatPrompt();await settle();
      checkFill(5,'image');
      ok(imagePlan.target.image_id==='a'&&imagePlan.target.draft.prompt_version==='original'&&
        $('imagePromptAI').classList.contains('active')&&draft.prompt_version==='ai','pure image fill uses the AI branch');
      const project=window.__newDraftCase.project;
      api.workflow_previews=async()=>({[project.active]:{id:null,present:false}});
      await enterWorkflow(project,false);await aiWorkspaceRestoring;
      ok($('v2AITarget').textContent==='纯净模式 · 本镜 · '+workflowScene().title&&$('chatSend').textContent.includes('写入当前分镜'),
        'pure mode identifies the storyboard scene');
      write(message);await sendChatPrompt();await settle();
      checkFill(6,'workflow');
      ok(workflowScene().positive.includes('garden 6')&&workflowScene().actions[1].negative.includes('back to viewer')&&
        workflowScene().basis.core.positive==='watercolor','scene fill preserves the read-only basis and does not clean viewpoint conflicts');
      pureChat.requests=sent.length;
      pureChat.jobs=jobs.length;
    }
    {
      for(const [id,tags] of [['promptPositiveTagInput','masterpiece, soft lighting'],['promptNegativeTagInput','blurry, lowres, watermark']]){
        const field=$(id);
        ok(field.defaultValue===''&&field.placeholder.includes(tags),'empty public paste defaults with neutral example '+id);
      }
      const picker=$('uiLanguage'),saved=[],input=$('chatInput'),originalInput=input.value;
      DeskI18n.init('zh-CN',{save_ui_language:async code=>{saved.push(code);return code;}});
      const host=document.createElement('div'),card={purpose:'full',targets:[{id:1,mode:'action_only'}],
        selection:{characters:[{positive:true,negative:true}]},prompt:{characters:[{name:'Ruby'}]}};
      host.hidden=true;document.body.append(host);
      const labels=[
        ['＋ 连接 Google Gemini','＋ Connect Google Gemini','＋ Google Gemini に接続'],
        ['自动协议 · 中转站','Auto-detect · Proxy','自動判定 · 中継サービス'],
        ['＋ 连接 自动协议 · 中转站','＋ Connect Auto-detect · Proxy','＋ 自動判定 · 中継サービスに接続'],
        ['画稿保存失败：E1','Could not save the draft: E1','下書きを保存できません：E1'],
        ['任务记录已移除','Task record removed','タスクの記録は削除されました'],
        ['本机 Antigravity · Google 订阅','Local Antigravity · Google subscription','ローカルのAntigravity・Google サブスクリプション'],
        ['本机 Antigravity · Model · 高 · High','Local Antigravity · Model · High','ローカルのAntigravity・Model・高'],
        ['本机 Antigravity · Model · 默认','Local Antigravity · Model · Default','ローカルのAntigravity・Model・既定'],
        ['已自动识别为 Google Gemini API','Google Gemini API detected','Google Gemini API を自動検出しました'],
        ['AI 附例图 · 关','AI examples · Off','AIに作例を添付・オフ'],
        ['正在读取附图','Reading attached images','添付画像を読み込み中'],
        ['Sample · 跑图中','Sample · Generating image','Sample・画像を生成中'],
        ['Sample · 等待回复','Sample · Awaiting reply','Sample · 返信待ち']
      ];
      input.value='清理图库多余 JSON';
      for(const [index,code] of [[1,'en'],[2,'ja'],[0,'zh-CN']]){
        picker.value=code;await picker.onchange();
        ok(document.documentElement.lang===code&&!picker.disabled&&input.value==='清理图库多余 JSON','language switch preserves user input '+code);
        const quickActions=document.querySelectorAll('[data-v2-ai-action]');
        ok(quickActions.length===6,'six assistant shortcuts');
        for(const button of quickActions){
          for(const [raw,shown] of [[DeskI18n.original(button),button.textContent],[DeskI18n.original(button,'title'),button.title]])
            ok(shown===DeskI18n.translate(raw)&&(code==='zh-CN'||raw!==shown),'localized shortcut '+code+' '+raw);
        }
        for(const row of labels)ok(DeskI18n.translate(row[0])===row[index],'translated '+row[0]+' '+code);
        const box=picker.getBoundingClientRect(),account=$('accountBtn').getBoundingClientRect();
        ok(box.width>0&&box.left>=0&&box.right<=account.left&&account.right<=innerWidth+1&&
          Math.abs(box.top-account.top)<5&&document.querySelector('.topbar-left').getBoundingClientRect().right<=
          document.querySelector('.top-actions').getBoundingClientRect().left,'top bar language picker fits '+code);
        const relay=$('aiConfigProvider').querySelector('option[value="responses"]');
        const template=document.querySelector('[data-ai-template="responses"]');
        ok(relay.textContent===template.textContent&&relay.textContent===['自动协议 · 中转站','Auto-detect · Proxy','自動判定 · 中継サービス'][index],
          'relay provider label, value and template '+code);
        ok($('aiConfigURL').placeholder===['https://你的中转站/v1（勿填控制台）','https://your-proxy/v1 (not the dashboard URL)','https://your-proxy/v1（管理画面のURLは不可）'][index],
          'relay base URL hint '+code);
        for(const [id,...values] of [
          ['artistQuicktag','✦ 法典图鉴 ↗','✦ QuickTag ↗','✦ QuickTag ↗'],
          ['artistAiImageToggle','AI 附例图 · 开','AI examples · On','AIに作例を添付・オン'],
          ['quickCommandTitle','快速命令','Quick commands','クイックコマンド'],
          ['cleanupImageSidecars','清理图库多余 JSON','Remove redundant gallery JSON files','ギャラリーの不要な JSON を削除'],
          ['locateFolderImage','打开所在文件夹并选中图片','Show and select this image in its folder','保存先フォルダーを開いて画像を選択'],
          ['openFolderLocation','打开所在文件夹','Open containing folder','保存先フォルダーを開く']
        ])ok($(id).textContent===values[index]&&DeskI18n.original($(id))===values[0],'live control round trip '+id+' '+code);
        renderReferenceChoices(host,card);await tick();
        const [pose,replace]=host.querySelectorAll('.reference-modes button');
        ok(pose.textContent===['只换动作（保当前角色）','Pose only (keep current character)','ポーズのみ変更（現在のキャラを維持）'][index]&&
          replace.textContent===['替换当前角色','Replace current character','現在のキャラを置き換え'][index]&&
          host.querySelector('select').value==='1'&&card.targets[0].mode==='action_only','translated full-edit controls preserve the target '+code);
        for(const key of ['保留当前画稿','六枚快捷按钮','普通模式在底部','在主图或大画廊点星标收藏']){
          const text=APP_GUIDE_ITEMS.find(item=>item.text.startsWith(key)).text;
          ok((DeskI18n.translate(text)===text)===(index===0),'translated current guide '+key+' '+code);
        }
      }
      ok(equal(saved,['en','ja','zh-CN']),'language preferences persisted in order');
      input.value=originalInput;host.remove();
    }
    ok(!errors.length,'filter panel interactions have no uncaught errors');
    const overflow=Math.max(0,document.documentElement.scrollWidth-innerWidth);
    const output=document.createElement('pre');output.id='gallery-test-result';output.textContent=JSON.stringify({passed:checks.length,viewport:{width:innerWidth,height:innerHeight},overflow,quickGrid,newDraft:draftReport,aiDrops,pureChat,activeFlow,studioLocales,folderSwitch,actionMenus,promptLayout,checks,errors});document.body.append(output);
  }catch(error){
    const output=document.createElement('pre');output.id='gallery-test-result';output.textContent=JSON.stringify({passed:checks.length,viewport:{width:innerWidth,height:innerHeight},checks,error:String(error.stack),errors});document.body.append(output);
  }
})();
}

async function testMangaStudio(ok,tick){
  const before={api,workflow,images,selected,folders,batchSelecting,batchSelection,revealImage,
    galleryCharacter,galleryLineage,favoriteOnly,query:$('imageSearch').value,star:$('favoriteFilter').textContent};
  const dialog=$('mangaStudioDialog'),canvas=$('mangaCanvas'),list=$('mangaSlotList');
  const set=(id,value)=>{$(id).value=value;$(id).dispatchEvent(new Event('input',{bubbles:true}));};
  const fit=node=>node.clientWidth>0&&node.scrollWidth<=node.clientWidth+1;
  const checkOpen=(count,from)=>{
    ok(dialog.matches(':modal')&&list.childElementCount===count&&!$('mangaSave').disabled,from+' loaded '+count+' frames: '+$('mangaStatus').textContent);
    ok([dialog,list,$('mangaTemplateGrid'),$('mangaViewport'),dialog.querySelector('.manga-tools'),dialog.querySelector('footer')].every(fit)&&
      document.documentElement.scrollWidth===innerWidth,from+' manga layout fits '+innerWidth);
  };
  const close=async()=>{$('mangaClose').click();await tick();};
  const sample=document.createElement('canvas');
  sample.width=sample.height=128;
  const ctx=sample.getContext('2d',{willReadFrequently:true});
  const pixels=source=>{
    ctx.drawImage(source,0,0,128,128);
    return ctx.getImageData(0,0,128,128).data;
  };
  const differs=(a,b)=>a.some((v,i)=>Math.abs(v-b[i])>50);
  ctx.fillStyle='#136abc';ctx.fillRect(0,0,128,128);
  ctx.fillStyle='#eb8038';ctx.fillRect(12,20,34,70);
  const image=sample.toDataURL(),writes=[],reveals=[];
  try{
    images=Array.from({length:5},(_,i)=>({id:'comic-'+i,title:'镜头'+i,created:1e9-i,
      character_names:[],lineage:{generation:0},folder:'',width:128,height:128}));
    folders=[{name:'',count:5},{name:'漫画',count:0},{name:'漫画/终稿',count:0}];
    api={...api,image:async id=>({id,image}),gallery_snapshot:async()=>({images,folders,characters:[]}),
      save_composed_image:async(data,title,folder)=>{writes.push({data,title,folder});return {id:'finished',title,folder};}};
    revealImage=async id=>reveals.push(id);
    await openTheater();
    await $('theaterMangaBtn').onclick();
    checkOpen(4,'theater');
    ok([...list.children].map(row=>row.title).join()===theater.visible.slice(0,4).map(row=>row.title).join(),'unselected theater takes four in filter order');
    const templates=['strip4','grid2x2','cinema3','webtoon','manga_top','manga_side','grid2x3','grid3x3'];
    const buttons=$('mangaTemplateGrid').querySelectorAll('[data-template]');
    ok([...buttons].map(b=>b.dataset.template).join()===templates.join(),'eight manga templates');
    await checkStudioLocales(ok,[dialog,list,$('mangaTemplateGrid'),dialog.querySelector('.manga-tools')],
      [$('mangaHeading'),...buttons,$('mangaAddEllipse'),$('mangaAddRect'),$('mangaAddBurst'),
       $('mangaExport'),$('mangaSave'),[list.querySelector('[data-focus]'),'title']]);
    for(const b of buttons){
      b.click();
      ok(b.getAttribute('aria-pressed')==='true'&&canvas.width*canvas.height<=40000000&&
        pixels(canvas).some((v,i,a)=>i%4===0&&v<50&&a[i+2]>140),'photo pixels on '+b.dataset.template);
    }
    const first=list.firstChild.title,second=list.children[1].title;
    const moveFrame=(from,to,type)=>{
      const handle=list.children[from].querySelector('[data-focus]');
      list.children[to].scrollIntoView({block:'nearest'});
      const box=list.children[to].getBoundingClientRect();
      for(const step of ['pointerdown','pointermove',type])
        handle.dispatchEvent(new PointerEvent(step,{pointerId:11,isPrimary:true,bubbles:true,
          clientX:box.left+10,clientY:box.top+10}));
    };
    moveFrame(0,1,'pointercancel');
    ok(list.firstChild.title===first&&!list.querySelector('.manga-drop'),'cancel drag keeps frame order');
    moveFrame(0,2,'pointerup');
    ok(list.children[2].title===first&&list.firstChild.title===second,'drag frame past two neighbors');
    moveFrame(2,0,'pointerup');
    ok(list.firstChild.title===first&&list.children[1].title===second,'drag back to the first slot');
    list.querySelector('[data-down="0"]').click();
    ok(list.firstChild.title===second&&list.children[1].title===first,'move one frame down');
    list.querySelector('[data-up="1"]').click();
    list.querySelector('[data-remove="1"]').click();
    ok(list.firstChild.title===first&&list.childElementCount===3,'move back and remove');
    $('mangaSource').value='comic-4';await $('mangaAppend').onclick();
    ok(list.lastChild.title==='镜头4','append specific gallery photo');
    await close();$('theaterBack').click();await tick();

    workflow={scenes:[{image_id:null,status:'draft'},{image_id:'comic-1',title:'远眺',state:'起风',status:'ready'},
      {image_id:'comic-2',title:'归途',status:'done'}]};
    await $('workflowMangaBtn').onclick();checkOpen(2,'storyboard');
    ok(/第 2 镜.*远眺.*已出图.*起风/.test(list.firstChild.title)&&list.lastChild.title.includes('已定稿'),'story keeps original scene numbers and state');
    await close();workflow=before.workflow;
    selected={id:'comic-2',continuous:{frame:2,total:3},continuous_series:{mode:'novel',count:3,
      frames:images.slice(0,3).map((r,i)=>({id:r.id,frame:i+1,present:i!==1}))}};
    renderContinuousViewerBar();await $('continuousMangaBtn').onclick();checkOpen(2,'novel series');
    ok(list.lastChild.title.includes('第 3 张'),'series excludes missing frames');await close();

    batchSelecting=true;batchSelection=new Set(['comic-3','comic-0']);syncGalleryChecks();
    ok(quickCommandItems().some(item=>item.name==='打开漫画与分镜预览工坊'&&item.enabled()),'Ctrl+K manga command ready');
    await $('batchMangaBtn').onclick();checkOpen(2,'dock selection');
    ok(list.firstChild.title==='镜头3'&&list.lastChild.title==='镜头0','selected order, not full library');
    $('mangaTemplateGrid').querySelector('[data-template="grid2x2"]').click();
    set('mangaPaper','#f7f2e6');set('mangaMargin',60);set('mangaGap',24);set('mangaBorder',8);
    ok([...canvas.getContext('2d').getImageData(0,0,1,1).data].join()==='247,242,230,255','paper color applied');
    list.querySelector('[data-focus="0"]').click();
    const box=$('mangaHighlight').getBoundingClientRect(),start=pixels(canvas);
    const mouse={clientX:box.left+box.width/2,clientY:box.top+box.height/2,bubbles:true,cancelable:true};
    canvas.dispatchEvent(new WheelEvent('wheel',{...mouse,deltaY:-120}));
    const zoomed=pixels(canvas);
    ok(differs(zoomed,start),'wheel zoom changes first frame');
    const drag=node=>{
      for(const type of ['pointerdown','pointermove','pointerup'])
        node.dispatchEvent(new PointerEvent(type,{...mouse,pointerId:7,clientX:mouse.clientX+(type==='pointerdown'?0:22)}));
    };
    drag(canvas);ok(differs(zoomed,pixels(canvas)),'drag adjusts framing');
    canvas.dispatchEvent(new MouseEvent('dblclick',mouse));
    ok(!differs(start,pixels(canvas)),'double-click restores frame');
    for(const kind of ['Ellipse','Rect','Burst'])$('mangaAdd'+kind).click();
    ok(dialog.querySelectorAll('.manga-bubble').length===3,'dialogue, narration and shout');
    $('mangaRemoveBubble').click();
    const bubble=dialog.querySelector('.manga-bubble'),left=bubble.style.left;
    drag(bubble);bubble.dispatchEvent(new MouseEvent('dblclick',mouse));
    ok(bubble.style.left!==left&&document.activeElement===$('mangaBubbleText'),'move and edit bubble');
    set('mangaBubbleText','你好！こんにちは Hello');set('mangaDirection','vertical');set('mangaFont',68);set('mangaTail','tr');
    ok(bubble.getAttribute('aria-label')==='你好！こんにちは Hello'&&bubble.height>bubble.width,'multilingual vertical speech');
    $('mangaFolder').value='漫画/终稿';
    const size=[canvas.width,canvas.height];
    await $('mangaSave').onclick();
    ok(writes.length===1&&writes[0].title==='漫画拼页'&&writes[0].folder==='漫画/终稿'&&
      writes[0].data.startsWith('data:image/png;base64,')&&!dialog.open&&reveals.join()==='finished','save one PNG and reveal');
    // drawImage reads the actual pixels. Wait for load, not an asynchronous
    // compositor decode that can outlive Chrome's headless virtual clock.
    const png=new Image();
    await new Promise((resolve,reject)=>{
      png.onload=resolve;
      png.onerror=()=>reject(Error('Could not load the composed PNG'));
      png.src=writes[0].data;
    });
    ok([png.naturalWidth,png.naturalHeight].join()===size.join()&&differs(start,pixels(png)),'PNG includes the speech overlays at page resolution');
  }finally{
    if(dialog.open)dialog.close();
    if($('galleryTheaterDialog').open)$('galleryTheaterDialog').close();
    ({api,workflow,images,selected,folders,batchSelecting,batchSelection,revealImage,galleryCharacter,galleryLineage,favoriteOnly}=before);
    $('imageSearch').value=before.query;$('favoriteFilter').textContent=before.star;syncGalleryChecks();renderContinuousViewerBar();
  }
}

function promptTestKey(node,key,props={}){
  node.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...props}));
}
function paintPromptBlocks(){
  // The headless virtual-time runner may not grant a frame between input events.
  if(promptTagFrame){cancelAnimationFrame(promptTagFrame);renderDirtyPromptTags();}
}
function dragPromptHandle(node,dx,dy){
  const r=node.getBoundingClientRect();
  for(const type of ['pointerdown','pointermove','pointerup']){
    const moved=type!=='pointerdown';
    node.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,button:0,pointerId:79,
      buttons:type==='pointerup'?0:1,isPrimary:true,pointerType:'mouse',
      clientX:r.left+r.width/2+(moved?dx:0),clientY:r.top+r.height/2+(moved?dy:0)}));
  }
}

async function testPromptLayout(ok,settle){
  const result={cases:0,overflow:0};
  const positive=$('positive'),negative=$('negative'),role=$('characterPositive');
  const grid=positive.closest('.prompt-grid'),roleGrid=role.closest('.prompt-grid');
  const split=grid.querySelector('.prompt-split-handle'),height=grid.nextElementSibling;
  const bar=$('promptViewBar'),scroll=document.querySelector('.editor-scroll');
  const zoom=id=>document.querySelector('.prompt-inline-zoom[data-prompt-zoom="'+id+'"]');
  const key=promptTestKey,dbl=node=>node.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true}));
  const pressed=node=>node.getAttribute('aria-pressed')==='true';
  const fits=(...nodes)=>{
    for(const node of nodes){
      const extra=node.scrollWidth-node.clientWidth;
      result.overflow=Math.max(result.overflow,extra);
      ok(node.offsetWidth>0&&extra<=0,'prompt control fits '+(node.id||node.className)+' '+node.scrollWidth+'/'+node.clientWidth);
    }
    ok(document.documentElement.scrollWidth===innerWidth,'prompt layout fits viewport '+innerWidth);
  };
  const checkOtherPanes=()=>{
    // The unmodified document already marks its hidden legacy prompt library inert.
    ok(!document.querySelector('dialog[open],[inert]:not(#legacyPromptLibraries)'),'inline zoom needs neither modal nor inert');
    for(const id of ['chatInput','galleryTheaterBtn','galleryCollapseBtn','generateBtn','artistQuickBtn','preciseReferenceQuickBtn','imageEditQuickBtn']){
      const node=$(id),box=node.getBoundingClientRect();
      const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
      ok(node.checkVisibility()&&!node.disabled&&node.contains(hit),'zoom leaves '+id+' interactive, hit '+(hit?.id||hit?.className));
    }
    $('chatInput').focus({preventScroll:true});
    ok(document.activeElement===$('chatInput')&&pressed(zoom('positive')),'AI input receives focus without leaving zoom');
  };
  const commands=quickCommandItems();
  for(const name of ['切换提示词分块 / 文本模式','切换提示词并排 / 宽框放大','原位放大 / 还原当前提示词框','重置提示词框大小与比例']){
    ok(commands.find(c=>c.name===name)?.enabled(),'enabled Ctrl+K command: '+name);
  }
  showLeftPanel('chat');
  for(const compact of [false,true]){
    bindConciseMode(compact);scroll.scrollTop=0;await settle();
    const buttons=[...bar.querySelectorAll('button')].filter(node=>node.offsetWidth);
    ok(buttons.length>=7&&bar.offsetHeight>0&&bar.offsetHeight<=34&&buttons.every(b=>b.scrollHeight<=b.clientHeight+1),
      'compact, unclipped view bar '+compact+' '+bar.offsetHeight);
    fits(bar,...buttons,scroll,grid,roleGrid);
    ok(pressed($('promptLayoutSideBtn'))&&pressed($('promptSizeCompactBtn'))&&pressed($('promptQuickTextMode'))&&
      split.offsetWidth===6&&split.tabIndex===0&&height.matches('.prompt-height-handle')&&height.offsetHeight===8&&
      height.tabIndex===0&&positive.offsetHeight===190,'side, standard and accessible handles '+compact);
    const width=positive.offsetWidth,roleWidth=role.offsetWidth;
    ok(Math.abs(negative.offsetWidth-width)<=1,'equal starting widths');
    dragPromptHandle(split,grid.clientWidth*.13,0);
    ok(positive.offsetWidth>width+10&&negative.offsetWidth<width-10&&role.offsetWidth===roleWidth,'independent scene split');
    dbl(split);ok(positive.offsetWidth===width,'double click resets split');
    key(split,'ArrowRight');ok(Math.abs(positive.offsetWidth-width-grid.clientWidth*.02)<=1,'split keyboard increments by 2%');
    key(split,'ArrowLeft');ok(positive.offsetWidth===width,'split keyboard decrement');
    dragPromptHandle(split,-grid.clientWidth,0);
    ok(Math.abs(positive.closest('.prompt-parts').offsetWidth+split.offsetWidth/2-grid.clientWidth*.24)<=1,'split floor');
    fits(grid,scroll,positive.closest('.prompt-parts'));
    dragPromptHandle(split,grid.clientWidth,0);
    ok(Math.abs(positive.closest('.prompt-parts').offsetWidth+split.offsetWidth/2-grid.clientWidth*.76)<=1,'split ceiling');
    fits(grid,scroll,negative.closest('.prompt-parts'));
    key(split,'Home');ok(positive.offsetWidth===width,'Home restores balanced columns');
    for(const [button,size] of [['Tall',290],['Large',420],['Compact',190]]){
      $('promptSize'+button+'Btn').click();
      ok(pressed($('promptSize'+button+'Btn'))&&[positive,negative,role].every(n=>n.offsetHeight===size),'global text height '+size);
    }
    dragPromptHandle(height,0,82);
    ok(positive.offsetHeight===272&&negative.offsetHeight===272&&role.offsetHeight===190,'height drag stays in scene');
    key(height,'ArrowUp');ok(positive.offsetHeight<272,'keyboard shrinks height');
    key(height,'ArrowDown');ok(positive.offsetHeight===272,'keyboard grows height');
    dbl(height);ok(positive.offsetHeight===190,'double click restores preset height');
    dragPromptHandle(height,0,900);ok(positive.offsetHeight===680,'height ceiling');
    dragPromptHandle(height,0,-900);ok(positive.offsetHeight===120,'height floor');
    $('promptSizeTallBtn').click();
    ok(positive.offsetHeight===290,'changing presets clears manual height');
    dragPromptHandle(height,0,38);dragPromptHandle(split,grid.clientWidth*.1,0);
    const savedWidth=positive.offsetWidth;
    $('promptLayoutStackBtn').click();
    ok(pressed($('promptLayoutStackBtn'))&&!split.offsetWidth&&positive.offsetWidth>width*1.8&&
      positive.offsetWidth===negative.offsetWidth&&negative.getBoundingClientRect().top>=positive.getBoundingClientRect().bottom,
      'full width stacked text fields');
    fits(grid,scroll,bar);
    const storage='nai_prompt_layout_v1',saved=localStorage.getItem(storage);
    resetPromptLayout();
    ok(positive.offsetHeight===190&&positive.offsetWidth===width,'reset size and split');
    localStorage.setItem(storage,saved);restorePromptLayout();
    ok(pressed($('promptLayoutStackBtn'))&&pressed($('promptSizeTallBtn'))&&positive.offsetHeight===328,'restore stack, preset and height');
    $('promptLayoutSideBtn').click();ok(positive.offsetWidth===savedWidth&&savedWidth>width,'restore split on returning to side');
    resetPromptLayout();
    zoom('positive').click();await settle();
    ok(pressed(zoom('positive'))&&positive.offsetHeight>=340&&positive.offsetWidth>width*1.8&&
       !negative.offsetHeight&&!split.offsetWidth&&zoom('negative').offsetWidth>0,'zoomed field fills editor; peer heading stays available');
    checkOtherPanes();fits(grid,bar,scroll);
    zoom('positive').click();
    ok(!pressed(zoom('positive'))&&positive.offsetWidth===width&&negative.offsetHeight===190,'same button restores both fields');
    negative.focus({preventScroll:true});key(negative,'z',{altKey:true,isComposing:true});
    ok(!pressed(zoom('negative')),'Alt+Z ignores IME');
    key(negative,'z',{altKey:true});ok(pressed(zoom('negative'))&&!positive.offsetHeight,'Alt+Z uses focused field');
    key(negative,'z',{altKey:true});ok(!pressed(zoom('negative'))&&positive.offsetHeight===190,'Alt+Z restores field');
    zoom('negative').click();positive.closest('.prompt').querySelector(':scope > span').click();
    ok(pressed(zoom('positive'))&&!negative.offsetHeight&&positive.offsetHeight>=340,'folded heading switches zoom without opening an editor');
    positive.closest('.prompt').querySelector('.prompt-expand').click();
    ok($('promptEditorDialog').open&&$('promptEditorText').value===positive.value,'original expand action still opens PRM-04 while zoomed');
    $('promptEditorDialog').close();await settle();
    ok(pressed(zoom('positive'))&&!$('promptEditorDialog').open,'leaving PRM-04 preserves inline zoom');
    zoom('positive').click();
    result.cases++;
  }
  bindConciseMode(false);scroll.scrollTop=0;
  return result;
}

// 2.0.126: drive the public keyboard and guide entry points, not the command registry.
async function testQuickCommands(ok,compact,settle){
  const field=$('positive'),dialog=$('quickCommandDialog'),input=$('quickCommandInput'),list=$('quickCommandList');
  const press=(key,props={})=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...props}));
  const toggle=(props={})=>press('k',{ctrlKey:true,...props});
  const active=()=>list.querySelector('[aria-selected=true]');
  const search=text=>{input.value=text;input.dispatchEvent(new Event('input',{bubbles:true}));};
  const options=()=>[...list.querySelectorAll('[role=option]')];
  $('emptyCommands').click();
  ok(dialog.open&&$('imageEmpty').querySelectorAll('.studio-hints>*').length===3,'empty canvas launches quick commands');
  for(const name of ['参考图 · 画师串','参考图 · 我的收藏','参考图 · 图库收藏','混搭画师串 · 加入当前图']){
    search(name);
    ok(active().querySelector('.quick-command-name').textContent===name&&active().ariaDisabled==='false','enabled command '+name);
  }
  press('Escape');
  field.focus({preventScroll:true});
  toggle({isComposing:true});toggle({keyCode:229});
  ok(!dialog.open&&document.activeElement===field,'Ctrl+K ignores composition keys '+compact);
  field.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));toggle();
  ok(!dialog.open,'Ctrl+K never interrupts IME composition');
  field.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
  field.setSelectionRange(1,3);
  const focusState=()=>JSON.stringify({compact,active:document.activeElement.id,open:dialog.open,length:field.value.length,
    start:field.selectionStart,end:field.selectionEnd});
  ok(field.selectionStart===1&&field.selectionEnd===3,'nonempty prompt selection before Ctrl+K '+focusState());
  ok(!toggle()&&dialog.matches(':modal')&&document.activeElement===input&&input.value==='','Ctrl+K captures focus from textarea '+compact);
  const bounds=dialog.getBoundingClientRect(),rows=options();
  ok(rows.length>=37&&new Set(rows.map(node=>node.querySelector('.quick-command-group').textContent)).size===5&&
     rows.every(node=>node.hasAttribute('aria-disabled')&&node.querySelector('.quick-command-name').textContent),
    'command coverage includes all five workbench sections');
  ok(bounds.top>=0&&bounds.bottom<=innerHeight&&bounds.left>=0&&bounds.right<=innerWidth&&
     [dialog,list,...rows].every(node=>node.scrollWidth<=node.clientWidth+1)&&document.documentElement.scrollWidth===innerWidth,
    'command palette fits theme/width without clipping '+innerWidth+' '+compact);
  press('ArrowUp');
  ok(active()===rows.at(-1)&&input.getAttribute('aria-activedescendant')===active().id,'Up wraps to last accessible result');
  press('ArrowDown');ok(active()===rows[0],'Down wraps to first result');
  for(const [query,term] of [['局绘','局部重绘'],['REFERENCE','精确参考'],['Alt+R','精确参考'],['界面模式','简洁模式']]){
    search(query);ok(active().textContent.includes(term),'fuzzy command search '+query);
  }
  search('找不到这一条命令');press('Enter');
  ok(dialog.open&&!options().length&&!active()&&list.textContent.trim(),'no stale command dispatched from empty search');
  press('Escape');
  ok(!dialog.open&&document.activeElement===field&&field.selectionStart===1&&field.selectionEnd===3,
    'Escape restores field focus and selection '+focusState());
  toggle();toggle({repeat:true});
  ok(dialog.open&&!input.value,'Ctrl+K ignores autorepeat and resets the search when reopened');
  toggle();ok(!dialog.open&&document.activeElement===field,'Ctrl+K toggles closed');
  toggle();search('director');
  ok(active().getAttribute('aria-disabled')==='false','current photo enables director');
  const image=selected;selected=null;press('Enter');
  ok(dialog.open&&active().getAttribute('aria-disabled')==='true'&&active().querySelector('.quick-command-reason').textContent.includes('选图'),
    'execution rechecks current selection and explains disabled states');
  selected=image;
  dialog.dispatchEvent(new MouseEvent('click',{clientX:1,clientY:1,bubbles:true}));
  ok(!dialog.open&&document.activeElement===field,'clicking the backdrop dismisses the palette');
  toggle();search('director');press('Enter');
  ok(!dialog.open,'enabled director command closes the palette before dispatch');
  const drawer=document.querySelector('.parameter-drawer'),wasOpen=drawer.open;
  for(const open of [!wasOpen,wasOpen]){
    toggle();search('生成参数');press('Enter');
    ok(!dialog.open&&drawer.open===open,'command toggles the live parameter drawer '+open);
  }
  toggle();search('Ctrl+F');press('Enter',{isComposing:true});
  ok(dialog.open&&!$('promptEditorDialog').open,'IME Enter never dispatches the selected command');
  press('Enter');
  ok(!dialog.open&&$('promptEditorDialog').open,'Enter launches the original prompt editor via its folded action');
  toggle();ok(!dialog.open&&$('promptEditorDialog').open,'another modal takes priority over Ctrl+K');
  $('promptEditorDialog').close();await settle();
  $('appGuideBtn').click();
  ok($('appGuideQuickCmdBtn').checkVisibility()&&APP_GUIDE_ITEMS.some(item=>(item.title+item.text).includes('Ctrl+K')),
    'guide teaches Ctrl+K and exposes a one-click launcher');
  $('appGuideQuickCmdBtn').click();
  ok($('appGuidePopover').hidden&&dialog.open&&document.activeElement===input,'guide hands focus to command search');
  search('zoom');active().click();
  ok(!dialog.open&&$('imagePreviewDialog').open,'clicking a matching command opens the existing zoom viewer');
  $('previewClose').click();await settle();
}

// Exercise the real picker on live editor state, not just the initial HTML.
async function checkStudioLocales(ok,boxes,labels){
  const picker=$('uiLanguage');
  if(!picker.onchange)DeskI18n.init('zh-CN',{save_ui_language:async code=>code});
  const read=item=>Array.isArray(item)?item[0].getAttribute(item[1]):item.textContent.trim();
  const initial=labels.map(read);
  for(const code of ['en','ja','zh-CN']){
    picker.value=code;await picker.onchange();
    const title=DeskI18n.translate('NovelAI-Shang 工作台');
    ok(document.title===title&&document.querySelector('.brand strong').textContent===title,'studio title '+code);
    ok(document.documentElement.lang===code&&document.documentElement.scrollWidth===innerWidth&&
      !window.__galleryErrors.length,'studio viewport and script errors '+code);
    if(boxes.includes($('aiQuickSwitcherPopover'))){
      const high=$('aiQuickSwitcherOptions').querySelector('[data-effort="high"]');
      ok(high.textContent===(code==='en'?'High':'高'),'reasoning effort is not image height '+code);
      const tiers=quickTierLabels({mode:'default',effort:'none',speed:'flex'},'chatgpt').join(' / ');
      ok(DeskI18n.translate(tiers)===({'zh-CN':'关闭 / 灵活调度',ja:'オフ / フレックス',en:'Off / Flex'})[code],
        'reasoning and service tiers '+code);
    }
    for(const el of boxes){
      ok(el.clientWidth>0&&el.scrollWidth<=el.clientWidth,
        'studio overflow '+code+' '+(el.id||el.className)+' '+el.scrollWidth+'/'+el.clientWidth);
    }
    for(const [i,item] of labels.entries()){
      const value=read(item);
      ok(value&&value===DeskI18n.translate(initial[i])&&(code!=='en'||!/[\u3400-\u9fff]/.test(value)),
        'studio translation '+code+' '+initial[i]+' -> '+value);
    }
    studioLocales[code]++;
  }
}

// Use the real language switch and actual rendered text, including dynamically created controls.
async function checkPanelLanguages(ok,panel,controls){
  const picker=$('uiLanguage');
  if(!picker.onchange)DeskI18n.init('zh-CN',{save_ui_language:async code=>code});
  const labels=controls.map(el=>[el.textContent,el.title,el.ariaLabel]);
  for(const code of ['en','ja','zh-CN']){
    picker.value=code;await picker.onchange();
    ok(document.documentElement.lang===code&&document.documentElement.scrollWidth<=innerWidth&&
      panel.scrollWidth<=panel.clientWidth,panel.id+' overflow '+code+' '+panel.scrollWidth+'/'+panel.clientWidth);
    for(const [i,el] of controls.entries()){
      const name=code+' '+(el.id||el.textContent),values=[el.textContent,el.title,el.ariaLabel];
      for(const [k,raw] of labels[i].entries()){
        if(!raw||!/[\u3400-\u9fff]/.test(raw))continue;
        ok(values[k]===DeskI18n.translate(raw)&&(code==='zh-CN'||values[k]!==raw)&&
          (code!=='en'||!/[\u3400-\u9fff]/.test(values[k])),name+' translation: '+values[k]);
      }
      const range=document.createRange();
      range.selectNodeContents(el.lastChild);
      ok(el.clientWidth>0&&el.scrollWidth<=el.clientWidth&&el.scrollHeight<=el.clientHeight&&
        range.getClientRects().length===1&&range.getBoundingClientRect().width<=el.clientWidth,
        name+' clipped or wrapped: '+el.scrollWidth+'/'+el.clientWidth);
    }
    if(panel===$('chatPanel')){
      ok(controls.every(el=>el.offsetTop===controls[0].offsetTop),'three chat modes on one line '+code);
      ok($('chatInput').placeholder===DeskI18n.translate(DeskI18n.original($('chatInput'),'placeholder'))&&
        (code!=='en'||!/[\u3400-\u9fff]/.test($('chatInput').placeholder)),'strict mode placeholder '+code);
    }
  }
}

function assertStudioControl(ok,node){
  for(const transition of node.getAnimations())if(transition instanceof CSSTransition)transition.finish();
  const label=node.id||node.textContent.trim().slice(0,16);
  ok(node.clientWidth>0&&node.scrollWidth<=node.clientWidth+1&&node.scrollHeight<=node.clientHeight+1,
    'Studio control fits '+label+' '+[node.clientWidth,node.scrollWidth,node.clientHeight,node.scrollHeight]);
  const luminance=value=>value.match(/[\d.]+/g).slice(0,3).map(n=>Number(n)/255)
    .map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);
  let surface=node;
  while(getComputedStyle(surface).backgroundColor==='rgba(0, 0, 0, 0)')surface=surface.parentElement;
  const bg=getComputedStyle(surface).backgroundColor,fg=getComputedStyle(node).color;
  const ratio=(Math.max(luminance(fg),luminance(bg))+.05)/(Math.min(luminance(fg),luminance(bg))+.05);
  ok(ratio>=4.5,'Studio contrast '+label+' '+fg+' / '+bg+' = '+ratio);
}
function chooseStudioCommand(name){
  openQuickCommands();
  $('quickCommandInput').value=name;
  $('quickCommandInput').dispatchEvent(new Event('input'));
  $('quickCommandList').querySelector('[aria-selected=true]').click();
}
// Exercise the editor, both AI layouts, real draft writeback and the two image paths.
async function testActiveFlow(ok,settle,thumb,shown,equal){
  const bar=$('editorActiveFlowBar'),ai=$('v2AIActiveFlowBar'),vision=$('aiUseEditSourceToggle');
  const edit=$('imageEditPanel'),refs=$('preciseReferencePanel'),quick=$('imageEditQuickBtn');
  const bridge=$('imageEditPromptBridge'),refBridge=$('preciseReferencePromptBridge'),small=$('imageEditQuickPositive');
  const input=$('chatInput'),current=$('chatUseCurrentImage'),mask=$('inpaintMaskDialog');
  const before={api,draft,selected,sendFilter,advancedPromptsEnabled,activeCharacter,conciseModeEnabled,
    support:aiOptions.image_input,text:input.value,checked:current.checked};
  const requests=[],sources=[],uploads=[],saved=[],report={layouts:0,overflow:0};
  const fixture=id=>({id,name:'样图 '+id,type:'character',strength:.8,fidelity:.9,prefer_same_outfit:true,enabled:true});
  const mode=name=>edit.querySelector('[data-edit-mode="'+name+'"]').click();
  const write=(node,text)=>{node.value=text;node.dispatchEvent(new Event('input',{bubbles:true}));};
  const fits=(...nodes)=>{
    for(const node of nodes){
      const excess=Math.max(0,node.scrollWidth-node.clientWidth,document.documentElement.scrollWidth-innerWidth);
      report.overflow=Math.max(report.overflow,excess);
      ok(shown(node)&&!excess,'flow visible without overflow '+node.id+' '+node.scrollWidth+'/'+node.clientWidth+' @'+innerWidth);
    }
  };
  const command=name=>quickCommandItems().find(item=>item.name===name);
  const editCommand='让 AI 写改图/重绘提示词',refCommand='让 AI 配合参考图改词';
  const waitMask=async label=>{
    for(let n=0;n<25&&!mask.open;n++)await settle();
    ok(mask.open,label);
  };
  api={...api,
    save_draft:async value=>{saved.push(clone(value));return {saved:true,image_id:null};},
    image_edit_source:async id=>{sources.push(id);return {src:thumb,width:320,height:256,output_width:320,output_height:256};},
    quote_director_tool:async()=>({known:false,input_width:320,input_height:256}),
    gallery_snapshot:async()=>({images:[{id:'fav',title:'收藏底图',favorite:true}]}),
    gallery_previews:async()=>({fav:thumb}),
    precise_reference_from_image:async id=>fixture(id),
    precise_reference_from_bytes:async(name,data)=>{uploads.push(data);return fixture('local');},
    precise_reference_thumbnails:async ids=>Object.fromEntries(ids.map(id=>[id,thumb])),
    recent_precise_references:async()=>[],update_recent_precise_reference:async()=>{},
    append_precise_references:async(target,added)=>[...preciseReferences(),...added],
    ai_ask:async(...args)=>{
      requests.push(args);
      return {prompts:{positive:'amber garden '+requests.length,negative:'mist',core:{positive:'overwrite',negative:null},
        characters:[{id:1,source_index:0,name:'小岚',positive:'walking',negative:''}]}};
    }
  };
  selected={id:'live',image:thumb,title:'当前预览',missing:false};
  draft=ensurePromptCores({...clone(draft),positive:'quiet garden',negative:'',characters:[newPromptCharacter('小岚')],
    core:{...emptyPromptCore(),positive:'watercolor',positive_locked:true},prompt_chunks:emptyPromptChunks(),
    model:'nai-diffusion-5-full',precise_references:[]});
  draft.prompt_chunks.positive.push({id:'locked-flow',name:'固定光线',text:'rim light',enabled:true,locked:true});
  sendFilter={...sendFilter,enabled:true,scene_positive:'keep light'};
  advancedPromptsEnabled=true;aiOptions.image_input=true;showLeftPanel('chat');renderDraft();
  ok(bar.hidden&&ai.hidden&&!chatContext().active_edit_context&&!command(editCommand).enabled()&&!command(refCommand).enabled(),
    'plain draft: both flow bars and AI context absent, commands unavailable');
  for(const name of ['director','infill','img2img']){
    quick.click();
    ok(!imageEdit&&edit.dataset.mode==='generate'&&!shown(bridge)&&!shown($('imageEditSource')),'quick entry stays in generate');
    mode(name);await settle();
    ok(imageEdit.mode===name&&imageEdit.source.id==='live'&&sources.at(-1)==='live'&&$('imageEditPreview').src===thumb&&
      shown($('imageEditSourceBadge'))&&$('imageEditSourceBadge').textContent.includes('当前预览图'),'segment auto-binds preview '+name);
    if(name==='director'){
      ok(ai.hidden&&!shown(bridge)&&!shown($('imageEditAddReference'))&&!chatContext().active_edit_context,'director uses no prompt or AI edit context');
      $('imageEditBack').click();ok(shown(bar)&&bar.textContent.includes('导演工具'),'director state remains in editor');
      $('flowExitEdit').click();
    }else{
      const label=name==='infill'?'局部重绘':'图生图';
      ok(!mask.open&&shown(bridge)&&bridge.textContent.includes('quiet garden')&&shown(ai)&&ai.textContent.includes(label)&&
        command(editCommand).enabled()&&!command(refCommand).enabled(),'live prompt and AI context '+name);
      if(name==='infill'){
        ok(shown($('imageEditOpenMask'))&&!$('imageEditOpenMask').disabled,'infill ready without modal');
        mode('generate');
      }
    }
  }
  ok(equal(sources,['live','live','live']),'no extra import or source request on opening the panel');
  const box=$('imageEditQuickPromptBox');
  ok(!box.open&&small.value===draft.positive,'quick tweak starts folded with current draft');
  box.querySelector('summary').click();
  write(small,'blue garden');
  ok(draft.positive==='blue garden'&&$('positive').value===draft.positive&&bridge.textContent.includes(draft.positive)&&draftDirty,
    'inline prompt updates draft, persistence and editor immediately');
  await flush();ok(saved.at(-1).positive==='blue garden','quick tweak persists through normal save');
  $('imageEditToPrompts').click();
  ok(edit.hidden&&imageEdit.mode==='img2img'&&shown(bar)&&!shown($('flowOpenMask')),'return preserves img2img');
  write($('positive'),'white garden, 1.3::keep light::');
  ok(small.value===draft.positive&&bridge.textContent.includes('white garden'),'editor changes propagate back into bridge');
  $('flowEdit').click();await $('imageEditFromFav').onclick();await $('imageEditFavPicker').querySelector('button').onclick();
  ok(selected.id==='live'&&imageEdit.source.id==='fav'&&$('imageEditSourceBadge').textContent.includes('图库')&&
    $('imageEditCurrent').textContent.includes('切回')&&shown($('imageEditLoadPrompt')),'distinct favorite source offers switch and prompt import');
  write(input,'修好左手');$('toggleAI').click();$('imageEditAskAI').click();
  const staged=input.value;chooseStudioCommand(editCommand);
  ok(shown(input)&&document.activeElement===input&&input.selectionStart===staged.length&&input.value===staged&&
    staged.includes('修好左手')&&staged.includes('图生图')&&vision.checked&&!requests.length,'reveal AI, preserve input, de-duplicate and opt in');
  await $('imageEditAddReference').onclick();
  ok(shown(edit)&&!refs.open&&preciseReferences()[0].id==='fav','sync favorite base without leaving edit');
  mode('infill');
  const painting=$('imageEditOpenMask').onclick();await waitMask('open canvas on demand');
  $('inpaintInvert').click();$('inpaintDone').click();await painting;
  write($('imageEditStrengthRange'),'0.65');write($('imageEditNoiseRange'),'0.2');
  $('imageEditToPrompts').click();
  ok(shown($('flowOpenMask'))&&shown($('flowSourceThumb'))&&bar.textContent.includes('100.0%')&&bar.textContent.includes('0.65')&&
    [...bar.querySelectorAll('img')].some(img=>img.src===imageEdit.paint.overlay&&shown(img)),'flow shows live strength, coverage and overlay');
  $('flowSourceThumb').click();await waitMask('editor thumbnail opens mask directly');$('inpaintCancel').click();await settle();
  $('flowReferences').click();await settle();
  const chips=$('preciseReferenceQuickCurrentTypes');
  ok(refs.open&&shown(refBridge)&&shown(chips)&&['style','character','character&style'].every(type=>shown(chips.querySelector('[data-current-type="'+type+'"]'))),
    'current-image quick type choices in references');
  await chips.querySelector('[data-current-type=style]').onclick();
  ok(preciseReferences().length===2&&preciseReferences()[1].id==='live'&&preciseReferences()[1].type==='style'&&
    command(refCommand).enabled(),'current image directly mounted as style');
  for(const concise of [false,true]){
    bindConciseMode(concise);
    fits(ai,$('chatPanel'),refs,refBridge,chips);
    await checkStudioLocales(ok,[ai,$('chatPanel'),refs,refBridge,chips],
      [$('preciseReferenceAskAI'),$('referencePromptStatus'),$('v2AIActiveFlowStatus'),$('aiUseEditSourceLabel')]);
    $('preciseReferenceToPrompts').click();fits(bar,$('flowOpenMask'),$('flowEdit'),$('flowExitEdit'),$('flowReferences'),$('flowPauseReferences'));
    await checkStudioLocales(ok,[bar,$('flowOpenMask'),$('flowExitEdit'),$('flowReferences')],
      [$('flowEditStatus'),$('flowReferenceStatus'),$('flowReferences')]);
    ok(bar.textContent.includes('+10')&&ai.textContent.includes('局部重绘')&&ai.textContent.includes('精确参考')&&shown(vision),'both flows in editor and AI '+concise);
    $('flowEdit').click();fits(edit,bridge,$('imageEditAskAI'),$('imageEditToPrompts'),$('imageEditAddReference'));
    await checkStudioLocales(ok,[edit,bridge,$('imageEditAskAI'),$('imageEditToPrompts'),$('imageEditAddReference')],
      [$('imageEditSourceBadge'),$('imageEditPromptStatus'),$('imageEditAskAI'),$('imageEditToPrompts'),[small,'placeholder']]);
    $('imageEditViewReferences').click();report.layouts++;
  }
  $('preciseReferenceViewEdit').click();write(input,'');$('imageEditAskAI').click();
  ok(input.value.includes('局部重绘')&&vision.checked,'infill stages editable instruction and checks base');
  current.checked=true;
  await sendChatPrompt();await settle();
  const args=requests[0],ctx=args?.[3].active_edit_context;
  ok(args?.[7]==='fav'&&!args[19]&&!args[5].length&&ctx.edit_mode==='infill'&&ctx.strength===.65&&ctx.noise===.2&&
    ctx.has_mask&&ctx.mask_coverage===1&&ctx.keep_original&&ctx.source_matches_draft===false&&
    equal(ctx.precise_references.map(r=>[r.name,r.type,r.strength]),[['样图 fav','character',.8],['样图 live','style',.8]])&&
    !JSON.stringify(ctx).includes('base64')&&!JSON.stringify(ctx).includes(imageEdit.paint.mask),'metadata only; favorite overrides preview: '+$('chatStatus').textContent);
  ok(selectedAIRequest().applied&&draft.positive.includes('amber garden 1')&&draft.positive.includes('1.3::keep light::')&&
    draft.core.positive==='watercolor'&&draft.prompt_chunks.positive[0].text==='rim light'&&small.value===draft.positive&&
    [bridge,refBridge].every(n=>n.textContent.includes('amber garden 1')&&n.textContent.includes('rim light')),
    'AI fill refreshes both bridges and preserves locks and original filtered weights: '+$('chatStatus').textContent);
  mode('img2img');
  const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
  const pixels=Uint8Array.from(atob(canvas.toDataURL().split(',')[1]),c=>c.charCodeAt(0));
  await openImageEdit(null,'img2img',new File([pixels,'private-marker'],'source.png',{type:'image/png'}));
  ok($('imageEditSourceBadge').textContent.includes('本地')&&!shown($('imageEditLoadPrompt')),'local source identified without gallery prompt action');
  await $('imageEditAddReference').onclick();
  ok(uploads.length===1&&uploads[0]&&preciseReferences().at(-1).id==='local'&&shown(edit),'local source sync uses bytes');
  $('imageEditAskAI').click();await sendChatPrompt();await settle();
  const local=requests[1],url=local?.[19];
  ok(!local?.[7]&&url?.startsWith('data:image/')&&!atob(url.split(',')[1]).includes('private-marker')&&
    local[3].active_edit_context.edit_mode==='img2img'&&!local[3].active_edit_context.has_mask&&!local[5].length&&
    !JSON.stringify(selectedAIRequest()).includes(url)&&!JSON.stringify(saved).includes('base64'),'sanitized transient local vision only: '+$('chatStatus').textContent);
  current.checked=false;aiOptions.image_input=false;renderChatState(chatState);
  ok(vision.disabled&&ai.textContent.includes('不支持看图'),'text-only model disables edit vision with guidance');
  $('imageEditAskAI').click();await sendChatPrompt();await settle();
  ok(!requests[2]?.[7]&&!requests[2]?.[19]&&requests[2]?.[3].active_edit_context.edit_mode==='img2img','text-only model still receives edit metadata');
  $('imageEditExit').click();
  ok(shown(bar)&&shown(ai)&&!shown(vision)&&!command(editCommand).enabled()&&command(refCommand).enabled(),'only references remain active');
  $('flowReferences').click();$('preciseReferenceAskAI').click();
  const referenceText=input.value;chooseStudioCommand(refCommand);
  ok(referenceText.includes('精确参考')&&input.value===referenceText&&document.activeElement===input,'reference shortcut and command are idempotent');
  await sendChatPrompt();await settle();
  ok(requests[3]?.[3].active_edit_context.precise_references.length===3&&refBridge.textContent.includes('amber garden 4'),'reference-only send and fill');
  aiChatMode='pure_chat';renderAIChatMode();input.value='原对话';$('preciseReferenceAskAI').click();
  ok(input.value==='原对话','pure chat never appends editing instructions');
  aiChatMode='prompt';renderAIChatMode();
  $('preciseReferenceToPrompts').click();$('flowPauseReferences').click();
  ok(preciseReferences().every(r=>!r.enabled)&&bar.hidden&&ai.hidden&&!chatContext().active_edit_context,'pause removes both bars and context');
  const cards=$('imageEditStarterCards'),advanced=$('imageEditAdvancedBox'),summary=$('imageEditAdvancedSummary');
  const starter=name=>cards.querySelector('[data-starter-edit="'+name+'"]');
  aiOptions.image_input=true;write(input,'');
  ok(!shown($('chatInputClear')),'empty AI composer has no clear button');
  for(const name of ['infill','img2img','director','ai_edit']){
    quick.click();
    fits(cards,...cards.children);
    if(name==='infill')await checkStudioLocales(ok,[cards,...cards.children],[...cards.querySelectorAll('strong,small')]);
    ok(cards.children.length===4&&edit.dataset.mode==='generate'&&edit.dataset.hasSource!=='true'&&
      cards.children[0].offsetTop===cards.children[1].offsetTop&&cards.children[2].offsetTop>cards.children[0].offsetTop,
      'four starter actions in a 2×2 grid without preloading a source');
    await starter(name).onclick();
    if(name==='infill')ok(!mask.open&&shown($('stageInpaintCanvas'))&&shown($('stageInpaintBar'))&&
      $('imageEditTip').textContent.includes('直接在右侧大图上涂抹要改的区域，Ctrl+Z 可随时撤回'),'starter paints immediately without a dialog');
    ok(!shown(cards)&&imageEdit.source.id==='live'&&imageEdit.mode===(name==='ai_edit'?'img2img':name),
      'starter binds the selected preview '+name);
    if(name==='infill'){
      ok(!advanced.open&&!shown($('imageEditNoise'))&&summary.textContent==='噪声 0 · 边缘精准','advanced defaults folded');
      advanced.querySelector('summary').click();
      fits(advanced,$('imageEditNoise'),$('imageEditNoiseRange'),$('imageEditKeepRow'),$('imageEditFeather'));
      write($('imageEditNoiseRange'),'0.2');
      $('imageEditFeather').value='10';$('imageEditFeather').dispatchEvent(new Event('change'));
      ok(summary.classList.contains('changed')&&summary.textContent==='噪声 0.20 · 柔和','live advanced summary');
      await checkStudioLocales(ok,[edit,advanced,$('imageEditFeatherRow')],[summary]);
    }
    if(name==='img2img'){
      ok(!advanced.open,'new edit starts folded');advanced.querySelector('summary').click();
      ok(shown($('imageEditNoise'))&&!shown($('imageEditKeepRow'))&&!shown($('imageEditFeather')),'mask controls limited to infill');
    }
    if(name==='ai_edit'){
      const clear=$('chatInputClear'),pos=clear.getBoundingClientRect(),box=input.getBoundingClientRect();
      ok(document.activeElement===input&&vision.checked&&input.value.includes('图生图')&&requests.length===4,
        'AI starter focuses the prompt and opts into vision without sending');
      ok(shown(clear)&&pos.top>=box.top&&pos.top<box.top+15&&pos.right<=box.right&&pos.right>box.right-22,
        'AI clear action sits inside input at the top right');
      clear.click();
      ok(!input.value&&!shown(clear)&&document.activeElement===input&&vision.checked,'AI clear preserves focus and base');
    }
    mode('generate');
  }
  const preview=selected,picker=$('imageEditFile');
  let picks=0;
  selected=null;quick.click();
  picker.addEventListener('click',event=>{event.preventDefault();picks++;},{once:true});
  starter('director').click();
  ok(picks===1&&!imageEdit,'no preview opens the local chooser');
  const chosen=new DataTransfer();
  chosen.items.add(new File([pixels],'chosen.png',{type:'image/png'}));picker.files=chosen.files;
  await picker.onchange();
  ok(imageEdit.mode==='director'&&!imageEdit.source.id&&imageEdit.source.name==='chosen.png','local choice retains starter mode');
  mode('generate');selected=preview;
  await flush();
  ({api,draft,selected,sendFilter,advancedPromptsEnabled,activeCharacter}=before);
  aiOptions.image_input=before.support;current.checked=before.checked;write(input,before.text);box.open=false;
  aiRequests.clear();aiSelectedRequestId='';bindConciseMode(before.conciseModeEnabled);renderAIRequests();renderDraft();chatStatus('');
  return {...report,requests:requests.length};
}

async function testStudioReferences(ok,settle,thumb){
  const before={api,draft,selected,flush,persist,scheduleCost,conciseModeEnabled,referenceFavorites,recentReferences,artistStyles,artistCategories,artistSection};
  const fixture=id=>({id,name:'样图 '+id,type:'character',strength:.8,fidelity:.9,prefer_same_outfit:true,enabled:true});
  const panel=$('preciseReferencePanel'),tabs=$('preciseReferenceTabs'),list=$('preciseReferenceList');
  const favorites=$('preciseReferenceFavoriteGrid'),gallery=$('preciseReferenceGalleryFavGrid');
  const tip=$('preciseReferenceTip'),toggle=$('preciseReferenceHeaderToggle'),reset=$('preciseReferenceResetStrength');
  const recentList=$('preciseReferenceRecentList'),recentWrites=[];
  const tab=name=>tabs.querySelector('[data-reference-tab="'+name+'"]');
  const activate=async name=>{
    tab(name).click();await settle();
    ok(tab(name).ariaSelected==='true'&&$(tab(name).getAttribute('aria-controls')).checkVisibility()&&
      tabs.querySelectorAll('[aria-selected=true]').length===1,'reference tab '+name);
  };
  const search=async(id,value)=>{$(id).value=value;$(id).dispatchEvent(new Event('input'));await settle();};
  const {enabled,...recent}=fixture('recent');
  const photos=Array.from({length:6},(_,i)=>({id:'photo'+i,title:'收藏 '+i,favorite:true}));
  const previews=[],calls=[],uploads=[],artistFiles=[];
  const art=[
    {id:'ink',name:'山海:蓝/月',category:'my_favorites',text:'artist:ink',thumb,has_example:true,
      prompt_data:{positive:'gold leaf',negative:'haze',characters:[{name:'风',positive:'scarf',negative:'umbrella'}]}},
    {id:'pine',name:'松林',category:'v5_artist',text:'artist:pine',thumb,has_example:true},
    {id:'plain',name:'无例图',category:'v5_scene',text:'empty'}
  ];
  let stored=[];
  function save({enabled,...item}){
    stored=[{...item,saved_at:10},...stored.filter(r=>r.id!==item.id)];
    return clone(stored);
  }
  const fit=label=>{
    for(const node of [panel,tabs,...panel.querySelectorAll('button,.reference-library-grid,.reference-preset-card')]){
      if(!node.checkVisibility())continue;
      ok(node.scrollWidth<=node.clientWidth+1&&(node===panel||node.scrollHeight<=node.clientHeight+1),
        'Studio references '+label+' '+(node.id||node.textContent.slice(0,18))+' '+node.scrollWidth+'/'+node.clientWidth);
    }
  };
  try{
    bindGalleryNavigation();
    selected={id:'live',image:thumb,title:'当前图',folder:''};
    draft=ensurePromptCores({...clone(draft),model:'nai-diffusion-5-full',precise_references:[fixture('lake')]});
    let saves=0,quotes=0;
    flush=async()=>true;persist=()=>{saves++;};scheduleCost=()=>{quotes++;};
    api={...api,
      artist_styles:async()=>clone(art),
      artist_categories:async()=>['my_favorites','v5_artist','v5_scene','legacy','pending'].map(id=>({id,label:id==='my_favorites'?'我的收藏':id})),
      artist_style_example:async()=>thumb,
      precise_reference_from_bytes:async(name,bytes)=>{artistFiles.push([name,bytes]);return fixture(name);},
      favorite_precise_references:async()=>clone(stored),
      save_favorite_precise_reference:async item=>save(item),
      remove_favorite_precise_reference:async id=>stored=stored.filter(r=>r.id!==id),
      favorite_precise_reference_from_image:async id=>{
        calls.push(id);const reference=fixture(id);return {reference,favorites:save(reference)};
      },
      favorite_precise_reference_from_bytes:async(name,data)=>{
        uploads.push([name,data]);const reference=fixture(name);return {reference,favorites:save(reference)};
      },
      precise_reference_from_image:async id=>fixture(id),
      precise_reference_preview:async()=>thumb,
      precise_reference_thumbnails:async ids=>Object.fromEntries(ids.map(id=>[id,thumb])),
      recent_precise_references:async()=>[{...recent,used_at:1}],
      update_recent_precise_reference:async ref=>recentWrites.push(clone(ref)),
      append_precise_references:async(target,added)=>[...preciseReferences(),...added],
      gallery_snapshot:async(...args)=>{
        ok(JSON.stringify(args.slice(1))==='[true,null,null,null,null,false,false]','reference gallery reads only favorite images');
        return {images:photos.filter(item=>item.title.includes(args[0])),hasMore:false};
      },
      gallery_previews:async(ids,edge)=>{
        ok(ids.length>0&&ids.length<=4&&edge===384,'reference gallery uses bounded preview batches');
        previews.push(ids);return Object.fromEntries(ids.map(id=>[id,thumb]));
      }
    };
    artistSection='all';await loadArtistStyles(false);showArtistPanel(false);
    const sections=$('artistSections'),empty=()=>sections.querySelector('[data-artist-toggle-empty]');
    const visibleSections=()=>[...sections.querySelectorAll('[data-section]')].map(b=>b.dataset.section).join();
    ok(visibleSections()==='all,my_favorites,v5_artist,v5_scene'&&empty().textContent==='空分区 (2) ▾','only empty artist sections collapse');
    empty().click();
    ok(empty().textContent==='收起空分区 ▴'&&visibleSections().endsWith('legacy,pending'),'reveal all artist sections');
    sections.querySelector('[data-section=legacy]').click();empty().click();
    ok(visibleSections().endsWith('v5_scene,legacy')&&empty().textContent==='空分区 (1) ▾','selected empty section remains visible');
    sections.querySelector('[data-section=all]').click();
    $('preciseReferenceQuickBtn').click();await settle();
    ok(tabs.children.length===5&&tab('current').ariaSelected==='true'&&$('preciseReferenceImport').checkVisibility()&&
      [...tabs.children].map(b=>b.dataset.referenceTab).join()==='current,artist,favorites,gallery,recent'&&
      [...tabs.querySelectorAll('span')].map(s=>s.textContent).join()==='1,2,0,6,1','five live reference counts');
    ok($('preciseReferenceRecent').matches('section[role=tabpanel]')&&!$('preciseReferenceRecent').querySelector('details'),'recents are not a nested disclosure');
    ok(list.querySelectorAll('[data-reference-type] svg[aria-hidden=true][stroke-width="1.75"]').length===4,'four reference type icons');
    const range=list.querySelector('[data-reference-range]');
    range.value='1.5';range.dispatchEvent(new Event('input',{bubbles:true}));
    ok(range.style.getPropertyValue('--progress')==='30%'&&preciseReferences()[0].strength===1.5,'reference slider live fill');
    const star=list.querySelector('[data-reference-favorite]');
    star.click();await saveChain;
    ok(star.textContent==='★'&&stored.length===1&&stored[0].strength===1.5&&stored[0].fidelity===.9&&stored[0].prefer_same_outfit,
      'star saves all current reference settings');
    list.querySelector('[data-reference-remove]').click();
    ok(tip.checkVisibility()&&toggle.hidden&&reset.disabled&&$('preciseReferenceBatch').hidden,
      'empty draft restores reference guidance and hides batch actions');
    await activate('favorites');
    await $('referenceFavoriteCurrent').onclick();await settle();
    ok(calls.join()==='live'&&favorites.children.length===2&&!preciseReferences().length,'favorite current image without mounting');
    await search('referenceFavoriteSearch','LAKE');
    ok(favorites.querySelectorAll('article').length===1&&favorites.textContent.includes('lake'),'case-insensitive preset name filter');
    const filters=$('referenceFavoriteFilters');
    filters.querySelector('[data-reference-filter=style]').click();
    ok(!favorites.querySelector('article'),'reference type filter');
    filters.querySelector('[data-reference-filter=character]').click();
    favorites.querySelector('[data-reference-edit]').click();
    const form=favorites.querySelector('form'),fields=form.elements;
    fields.namedItem('name').value='墨色湖畔';fields.namedItem('type').value='style';
    fields.strength.value='1.25';fields.fidelity.value='.7';fields.outfit.checked=false;
    fit('editing favorite');
    form.requestSubmit();await saveChain;
    filters.firstElementChild.click();await search('referenceFavoriteSearch','');
    ok(stored.length===2&&stored[0].name==='墨色湖畔'&&stored[0].type==='style'&&stored[0].strength===1.25&&
      stored[0].fidelity===.7&&!stored[0].prefer_same_outfit,'inline favorite edit replaces parameters');
    favorites.querySelector('[data-reference-zoom]').click();await settle();
    ok($('imagePreviewDialog').open&&!preciseReferences().length,'preset zoom without mounting');
    $('previewClose').click();await settle();
    const mount=favorites.querySelector('[data-reference-mount]');
    mount.click();await settle();
    const value=preciseReferences()[0];
    ok(tip.hidden&&toggle.checkVisibility()&&!reset.disabled,'mounting a favorite hides the long tip');
    ok(mount.ariaPressed==='true'&&value.name==='墨色湖畔'&&value.type==='style'&&value.strength===1.25&&value.fidelity===.7&&
      !value.prefer_same_outfit&&!('saved_at' in value)&&value.enabled,'favorite mounts clean reference payload');
    mount.click();ok(!value.enabled,'second click pauses mounted reference');mount.click();
    const remove=favorites.querySelector('[data-reference-unfavorite]'),rect=remove.getBoundingClientRect();
    remove.click();
    ok(stored.length===2&&remove.classList.contains('is-armed')&&remove.getBoundingClientRect().x===rect.x&&
      remove.getBoundingClientRect().y===rect.y,'favorite delete arms without movement');
    remove.click();await saveChain;
    ok(stored.length===1&&preciseReferences()[0].enabled,'confirmed removal keeps current reference');
    const transfer=new DataTransfer();
    transfer.items.add(new File(['data'],'sample.png',{type:'image/png'}));
    const drop=new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer});
    ok(!$('preciseReferenceFavoritesView').dispatchEvent(drop),'local drop claimed by favorites');
    for(let i=0;i<20&&!uploads.length;i++)await settle();
    ok(uploads[0]?.join()==='sample.png,ZGF0YQ=='&&stored[0].id==='sample.png','local drop goes directly to reference favorites');
    const dt=new DataTransfer(),source=$('mainImage');
    source.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:dt}));
    $('preciseReferenceFavoritesView').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));
    source.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:dt}));
    await saveChain;
    ok(calls.join()==='live,live'&&stored[0].id==='live'&&stored.length===2&&preciseReferences().length===1,
      'dragging the preview updates its favorite without duplication or draft changes');
    await activate('gallery');
    ok(previews.map(ids=>ids.length).join()==='4,2'&&gallery.querySelectorAll('img[src]').length===6,'gallery tab hydrates every preview');
    await search('referenceGalleryFavSearch','5');
    ok(gallery.children.length===1&&gallery.textContent.includes('收藏 5'),'gallery favorite search');
    gallery.querySelector('[data-reference-gallery-use]').click();await settle();
    ok(preciseReferences().at(-1).id==='photo5','gallery favorite mounted');
    gallery.querySelector('[data-reference-gallery-save]').click();await saveChain;
    ok(stored[0].id==='photo5'&&calls.at(-1)==='photo5','gallery favorite promoted to reference library');
    photos[0].title='超长画名'.repeat(30);
    await search('referenceGalleryFavSearch','');
    api.recent_precise_references=async()=>[{...recent,used_at:2},{...recent,id:'photo5',used_at:1}];
    await activate('recent');
    const mounted=recentList.querySelector('[data-reference-id="photo5"]'),badge=mounted.querySelector('.reference-mounted');
    ok(mounted.classList.contains('is-mounted')&&badge.checkVisibility()&&badge.textContent==='已启用'&&
      recentList.querySelectorAll('.is-mounted').length===1,'recent list marks only active draft references');
    await checkPanelLanguages(ok,panel,[badge,toggle]);
    $('preciseReferenceRecentList').querySelector('[data-reference-save-recent]').click();await saveChain;
    ok(stored[0].id==='recent'&&!('used_at' in stored[0]),'recent to favorite strips recency metadata');
    for(const concise of [false,true]){
      bindConciseMode(concise);
      for(const name of ['artist','favorites','gallery','recent','current']){
        await activate(name);fit(name+' '+concise);
        if(name!=='current'){
          ok(toggle.checkVisibility()&&toggle.textContent==='全部暂停'&&toggle.ariaPressed==='false','header pause on '+name);
          toggle.click();
          ok(preciseReferences().every(r=>!r.enabled)&&tip.hidden&&toggle.ariaPressed==='true'&&
            toggle.textContent==='全部启用'&&$('preciseReferenceToggleAll').textContent===toggle.textContent&&
            !recentList.querySelector('.is-mounted,.reference-mounted:not([hidden])'),'pause updates batch and recent badges '+name);
          assertStudioControl(ok,toggle);
          toggle.click();
          ok(tab(name).ariaSelected==='true'&&preciseReferences().every(r=>r.enabled)&&toggle.ariaPressed==='false'&&
            recentList.querySelector('.is-mounted .reference-mounted:not([hidden])')&&$('preciseReferenceCost').textContent.includes('+10'),
            'resume updates badges and cost without switching tabs '+name);
        }
        ok([...tabs.children].every(node=>node.checkVisibility()&&node.clientHeight>0&&node.getBoundingClientRect().bottom<=panel.getBoundingClientRect().bottom),
          'five tabs visible '+concise);
        for(const button of panel.querySelectorAll('#preciseReferenceTabs button,[data-reference-type],.reference-tile-actions button,#preciseReferenceHeaderToggle,#preciseReferenceResetStrength,[data-reference-step]'))
          if(button.checkVisibility()&&!button.disabled)assertStudioControl(ok,button);
      }
    }
    {
      const model=draft.model;
      draft.model='nai-diffusion-4-5-full';renderPreciseReferences();
      await checkPanelLanguages(ok,panel,[toggle,reset,...list.querySelectorAll('[data-reference-step]')]);
      const step=(id,start,delta,expected)=>{
        const input=$(id),row=input.closest('.precise-reference-strength');
        input.value=start;input.dispatchEvent(new Event('change',{bubbles:true}));
        const button=row.querySelector('[data-reference-step="'+delta+'"]');
        button.click();
        ok(button.ariaLabel&&button.title==='微调 '+(delta>0?'+':'')+delta&&input.valueAsNumber===expected&&
          preciseReferences()[0][input.dataset.referenceField]===expected&&row.querySelector('[data-reference-range]').valueAsNumber===expected,
          'reference step, rounding and clamp '+[id,start,delta,expected]);
      };
      step('referenceStrength0',.2,.1,.3);
      step('referenceStrength0',.05,-.1,0);
      step('referenceFidelity0',.05,-.1,0);
      step('referenceFidelity0',.95,.1,1);
      ok($('referenceFidelity0').parentElement.querySelector('[data-reference-preset="1"]').ariaPressed==='true',
        'fidelity step updates preset selection');
      list.querySelector('[data-reference-field=enabled]').click();
      await saveChain;
      const beforeReset=[saves,quotes,recentWrites.length];
      ok(!reset.disabled&&preciseReferences().length===2,'reset available for mixed active and paused references');
      reset.click();await saveChain;
      ok(reset.disabled&&preciseReferences().every(r=>r.strength===1)&&!preciseReferences()[0].enabled&&
        preciseReferences()[0].fidelity===1&&preciseReferences()[1].fidelity===.9&&$('referenceStrength0').valueAsNumber===1&&
        $('referenceStrength1').valueAsNumber===1,'batch reset keeps fidelity and pause state');
      ok(saves===beforeReset[0]+1&&quotes===beforeReset[1]+1&&recentWrites.length===beforeReset[2]+2&&
        recentWrites.slice(-2).every(r=>r.strength===1)&&recentReferences.find(r=>r.id==='photo5').strength===1,
        'batch reset persists once, refreshes quote and updates both recent records');
      draft.model=model;renderPreciseReferences();
      $('referenceStrength0').parentElement.querySelector('[data-reference-step="0.1"]').click();await saveChain;
      ok(!reset.disabled&&preciseReferences()[0].strength===1.1&&recentWrites.at(-1).strength===1.1,
        'V5 strength can exceed one and re-enables reset immediately');
      $('preciseReferenceToggleAll').click();$('preciseReferenceToggleAll').click();
    }
    for(const [name,view] of [['画师串','artist'],['我的收藏','favorites'],['图库收藏','gallery']]){
      setPreciseReferenceOpen(false);
      chooseStudioCommand('参考图 · '+name);await settle();
      ok(panel.open&&tab(view).ariaSelected==='true','command selects reference library '+view);
    }
    setPreciseReferenceOpen(false);
    $('mainImage').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}));
    const menu=$('favoritePreciseReferenceImage');
    ok(menu.checkVisibility()&&menu.previousElementSibling===$('setPreciseReferenceImage'),'favorite action below set-reference action');
    await menu.onclick();
    ok(!panel.open&&stored[0].id==='live'&&calls.at(-1)==='live'&&preciseReferences().length===2,'right click saves without changing draft');
    openPreciseReferenceTab('artist');await settle();
    const grid=$('preciseReferenceArtistGrid'),filtersArt=$('referenceArtistSections');
    ok(grid.querySelectorAll('article').length===2&&filtersArt.children.length===3&&!filtersArt.textContent.includes('v5_scene'),
      'artist tab excludes text-only items and empty categories');
    for(const query of ['蓝/月','ARTIST:INK','gold leaf','haze','scarf','UMBRELLA']){
      await search('referenceArtistSearch',query);
      ok(grid.querySelectorAll('article').length===1&&grid.textContent.includes('山海'),'artist prompt query '+query);
    }
    await search('referenceArtistSearch','');
    api.favorite=async(id,on)=>{
      if(on)art.push({id:'star',name:'即时收藏',text:'forest',category:'v5_artist',source_key:'gallery:'+id,thumb});
      return true;
    };
    await $('favoriteBtn').onclick();await settle();
    ok(tab('artist').ariaSelected==='true'&&grid.textContent.includes('即时收藏')&&tab('artist').querySelector('span').textContent==='3',
      'star refreshes the active artist tab and counter');
    await $('favoriteBtn').onclick();await settle();
    ok(!selected.favorite&&grid.textContent.includes('即时收藏'),'unstar keeps artist card mounted');
    filtersArt.querySelector('[data-reference-artist-section=my_favorites]').click();
    ok(grid.querySelectorAll('article').length===1&&grid.textContent.includes('我的收藏'),'filter by gallery artist category');
    grid.querySelector('[data-reference-zoom]').click();await settle();
    ok($('imagePreviewDialog').open&&$('previewDelete').hidden,'artist preview does not expose gallery deletion');
    $('previewClose').click();await settle();
    grid.querySelector('[data-reference-artist-save]').click();await settle();await saveChain;
    const file=uploads.at(-1);
    ok(file[0].includes('山海')&&file[0].includes('月')&&!/[:/]/.test(file[0])&&file[0].includes('.')&&file[1]===thumb.split(',')[1]&&
      stored[0].id===file[0]&&preciseReferences().length===2,'save artist example as named reference without mounting');
    grid.querySelector('[data-reference-artist-use]').click();await settle();
    ok(artistFiles[0]?.join()===file.join()&&preciseReferences().at(-1).name.includes('山海'),'mount artist bytes with real sanitized title');
    showArtistPanel(false);$('artistList').querySelector('[data-artist-reference]').click();await settle();
    ok(panel.open&&$('artistPanel').hidden&&artistFiles.length===2,'artist card sends example to references');
    await previewArtistStyle('ink');$('artistPreviewReference').click();await settle();
    ok(panel.open&&$('artistPanel').hidden&&artistFiles.length===3,'artist details send example to references');
    closeArtistPreview();
    await testSlotConflicts(ok,settle,thumb,fixture);
  }finally{
    closeGalleryFolderMenu();setPreciseReferenceOpen(false);
    ({api,draft,selected,flush,persist,scheduleCost,referenceFavorites,recentReferences,artistStyles,artistCategories,artistSection}=before);
    bindConciseMode(before.conciseModeEnabled);renderPreciseReferences();
  }
}

async function testSlotConflicts(ok,settle,thumb,fixture){
  const edit=$('imageEditConflictNotice'),ref=$('preciseReferenceConflictNotice'),pause=$('imageEditPauseReferences');
  const exclusive=active=>['artist','preciseReference','imageEdit'].every(key=>{
    const panel=$(key+'Panel'),open=key==='preciseReference'?panel.open:!panel.hidden;
    return open===(active===key)&&$(key+'QuickBtn').ariaExpanded===String(open);
  });
  for(const mode of ['director','img2img','infill']){
    const director=mode==='director';
    draft.precise_references=[fixture('a'),fixture('b'),{...fixture('off'),enabled:false}];
    renderPreciseReferences();
    setImageEditOpen(true);
    setImageEditMode(mode,{id:'base',src:thumb,width:320,height:256,output_width:320,output_height:256});
    ok(exclusive('imageEdit')&&edit.checkVisibility()&&edit.textContent.includes('2 张')&&pause.hidden===director&&
      edit.textContent.includes(director?'不扣参考点':'每张 +5 点'),'image edit conflict '+mode);
    $('imageEditViewReferences').click();
    ok(exclusive('preciseReference')&&ref.checkVisibility()&&ref.textContent.includes(director?'不参与本次处理':'2 张精确参考')&&
      $('preciseReferenceCost').textContent.includes(director?'不扣参考点':'+10'),'reference conflict and actual cost '+mode);
    $('preciseReferenceViewEdit').click();ok(exclusive('imageEdit'),'jump to edit '+mode);
    if(!director){
      pause.click();
      ok(edit.hidden&&ref.hidden&&preciseReferences().every(r=>!r.enabled)&&imageEdit.mode===mode,'pause keeps edit '+mode);
      toggleAllReferences();
    }
    $('imageEditViewReferences').click();$('preciseReferenceExitEdit').click();
    ok(!imageEdit&&edit.hidden&&ref.hidden&&preciseReferences().length===3,'exit edit preserves references '+mode);
  }
  bindImageLineage();showArtistPanel(false);setLineageBrowserVisible(true);await settle();
  ok(exclusive(null),'lineage closes editor overlays');showLineageEditor();
  showArtistPanel(false);
  workflow=clone(window.__newDraftCase.project);workflowActive=true;document.body.classList.add('workflow-on');await settle();
  ok(exclusive(null),'entering workflow closes editor overlays');
  setImageEditOpen(true);
  workflowActive=false;workflow=null;document.body.classList.remove('workflow-on');await settle();
  ok(exclusive(null),'leaving workflow closes editor overlays');
}

function checkWorkspaceMaterials(ok,thumb){
  const light=getComputedStyle(document.body).colorScheme==='light';
  ok(getComputedStyle(document.body).backgroundColor===(light?'rgb(242, 242, 245)':'rgb(12, 13, 17)'),'ambient canvas');
  const panels=document.querySelectorAll('.workspace > .panel');
  ok(panels.length===3&&[...panels].every(panel=>{
    const style=getComputedStyle(panel);
    return style.backgroundColor===(light?'rgba(255, 255, 255, 0.84)':'rgba(28, 30, 38, 0.8)')&&
      style.borderRadius==='18px'&&style.backdropFilter==='none'&&style.boxShadow.includes('inset');
  }),'three grouped panels with inset highlights, no backdrop sampling');
  for(const node of document.querySelectorAll('.topbar,.editor-footer,#stageOverlayBar,#stageInpaintBar,#toast,dialog')){
    const style=getComputedStyle(node);
    ok(style.backdropFilter==='blur(22px) saturate(1.85)'&&style.boxShadow.includes('inset'),
      'liquid glass: '+(node.id||node.className)+' '+style.backdropFilter);
  }
  ok(getComputedStyle($('generateBtn')).borderRadius==='999px'&&
    ['steps','seed','count','costTotal'].every(id=>getComputedStyle($(id)).fontVariantNumeric.includes('tabular-nums')),
    'generation capsule and stable numeric widths');
  const selected=getComputedStyle($('aiChatMode').querySelector('[aria-pressed=true]'));
  ok(selected.boxShadow!=='none'&&selected.backgroundColor!==getComputedStyle($('aiChatMode').querySelector('[aria-pressed=false]')).backgroundColor,
    'raised active segment distinct from inactive segments');

  // Exercise real cards, badges and actions without fetching thumbnails or replacing the library.
  const gallery=$('gallery'),page=document.createDocumentFragment();
  const ids=Array.from({length:1000},(_,i)=>'material-'+i);
  for(const id of ids){
    page.append(createGalleryCard(id).item);
    patchGalleryCard({id,title:id,folder:'',favorite:true,thumb},false);
  }
  gallery.append(page);
  ok(gallery.scrollHeight>gallery.clientHeight&&gallery.clientWidth>0&&gallery.scrollWidth<=gallery.clientWidth,
    'thousand-card gallery scrolls vertically only');
  ok([...gallery.querySelectorAll('.thumb-item,.thumb-item *')].every(node=>getComputedStyle(node).backdropFilter==='none'),
    'thousand-card gallery has no per-item backdrop sampling');
  ids.forEach(dropGalleryCard);
}

// Fresh offline document for each theme/width; no generation or AI transport.
async function testStage2(){
  const result={passed:0,width:innerWidth,errors:window.__galleryErrors,studioLocales};
  const ok=(value,label)=>{if(!value)throw Error(label);result.passed++;};
  const settle=async()=>{for(let i=0;i<4;i++)await new Promise(resolve=>setTimeout(resolve,0));};
  const thumb='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  try{
    const saved=[];
    api={quote_cost:async()=>({known:false}),save_draft:async value=>{saved.push(clone(value));return {saved:true,image_id:null};}};
    draft=ensurePromptCores(clone(window.__newDraftCase.before));
    bindV2InputComposition();bind();bindArtistStyles();renderDraft();
    await testCharacterCoords(ok,saved);
    await testCharacterCoordStage(ok,saved,thumb);
    await testPromptAutocomplete(ok,settle);
    const start=result.passed;
    await testPromptBlocks(ok,settle);
    result.blockChecks=result.passed-start;
    await testArtistRoll(ok,settle,thumb);
    await testStudioRoll(ok,settle,thumb);
    const mixerStart=result.passed;
    await testArtistMixer(ok,settle,thumb);
    await testArtistFusion(ok,settle,thumb);
    result.mixerChecks=result.passed-mixerStart;
    await testStudioReferences(ok,settle,thumb);
    await testPostGenReview(ok,settle);
    bindTheater();
    api.image_lineage_thumbnails=async()=>({});
    api.gallery_previews=async()=>({});
    const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
    const stageBStart=result.passed;
    await testMangaStudio(ok,tick);
    await testStageBGallery(ok,tick);
    result.studioAndGalleryChecks=result.passed-stageBStart;
    await testMobilePairing(ok,settle);
    checkWorkspaceMaterials(ok,thumb);
    await settle();
    result.overflow=Math.max(0,document.documentElement.scrollWidth-innerWidth);
  }catch(error){result.error=error.stack;}
  const output=document.createElement('pre');output.id='stage2-result';
  output.textContent=JSON.stringify(result);document.body.append(output);
}

// Real browser viewport overrides (Chrome otherwise clamps --window-size to 500px).
// The Python fixture owns the loopback server, credentials and disposable Chrome profile.
async function testRemoteScreens(){
  const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
  const delay=require('node:timers/promises').setTimeout;
  const [chrome,profile]=process.argv.slice(3);
  const url=fs.readFileSync(0,'utf8').trim();
  const child=require('node:child_process').spawn(chrome,['--headless=new','--disable-gpu','--no-sandbox',
    '--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-extensions',
    '--disable-component-update','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir='+profile,'--remote-debugging-port=0','about:blank'],{windowsHide:true,stdio:'ignore'});
  const exited=new Promise(resolve=>child.once('exit',resolve));
  try{
    const file=path.join(profile,'DevToolsActivePort');
    for(let i=0;i<200&&!fs.existsSync(file);i++)await delay(50);
    const port=parseInt(fs.readFileSync(file,'utf8'),10);
    const pages=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    const socket=new WebSocket(pages.find(page=>page.type==='page').webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
    const pending=new Map(),errors=[],requests=new Set();
    let seq=0;
    socket.onmessage=event=>{
      const {id,method,params,result,error}=JSON.parse(event.data);
      if(id){
        const {resolve,reject}=pending.get(id);
        pending.delete(id);
        if(error)reject(Error(error.message));else resolve(result);
      }
      if(method==='Runtime.exceptionThrown')errors.push(params.exceptionDetails.exception?.description||params.exceptionDetails.text);
      if(method==='Runtime.consoleAPICalled'&&params.type==='error')errors.push(params.args.map(a=>a.description||a.value));
      if(method==='Network.requestWillBeSent'&&params.request.url.includes('/api/'))requests.add(params.requestId);
      if(method==='Network.loadingFinished'||method==='Network.loadingFailed')requests.delete(params.requestId);
      if(method==='Network.responseReceived'&&params.response.status>=400)
        errors.push([params.response.status,new URL(params.response.url).pathname]);
    };
    const send=(method,params={})=>new Promise((resolve,reject)=>{
      pending.set(++seq,{resolve,reject});socket.send(JSON.stringify({id:seq,method,params}));
    });
    async function execute(expression){
      const reply=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
      if(reply.exceptionDetails)throw Error(reply.exceptionDetails.exception.description);
      return reply.result.value;
    }
    await send('Runtime.enable');await send('Network.enable');
    for(const [width,height] of [[390,844],[360,720],[768,1024],[769,1024],[820,1180],[1024,768],
        [1080,720],[1080,746],[1440,746],[1080,900],[1440,900],[1366,768],[2560,1440],[3840,2160]]){
      await execute('window.__staleViewport=true').catch(()=>{});
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<=1024});
      await send('Emulation.setTouchEmulationEnabled',{enabled:width<=1024});
      await send('Page.navigate',{url:width===390?url:new URL('/',url).href});
      let ready=false;
      for(let i=0;i<200&&!ready;i++){
        await delay(60);
        ready=await execute("!window.__staleViewport&&window.__deskInitDone===true&&document.readyState==='complete'&&typeof draft==='object'&&!!draft&&!!document.querySelector('#model option')").catch(()=>false);
      }
      assert.ok(ready,'Studio initialization timed out at '+width+'×'+height+': '+JSON.stringify(errors));
      const matrix=width===390||((width===1080||width===1440)&&height===900);
      const reports=[];
      for(const theme of matrix?['light','dark']:['light']){
        if(theme==='dark'){
          for(const file of ['theme-light.css','light-tune.css']){
            const css=fs.readFileSync(path.join(__dirname,'ui',file),'utf8').replaceAll('\r\n','\n');
            const size=await execute(`(()=>{
              const sheet=document.querySelector('style'),before=sheet.textContent.length;
              sheet.textContent=sheet.textContent.replace(${JSON.stringify(css)},'');
              return before-sheet.textContent.length;
            })()`);
            assert.equal(size,css.length);
          }
        }
        for(const language of matrix?['zh-CN','en','ja']:['zh-CN']){
          const report=await execute('('+measureMobileScreen.toString()+')('+JSON.stringify(language)+')');
          reports.push({...report,theme,language});
        }
        if(width===1440&&height===900){
          for(const [name,value] of [['prefers-reduced-transparency','reduce'],['prefers-contrast','more'],['prefers-reduced-motion','reduce']]){
            await send('Emulation.setEmulatedMedia',{features:[{name,value}]});
            assert.ok(await execute(`matchMedia('(${name}: ${value})').matches`),name);
            if(name==='prefers-reduced-motion'){
              assert.ok(await execute(`['generateBtn','aiQuickSwitcherBtn'].every(id=>{
                const style=getComputedStyle($(id));
                return style.transitionDuration==='0s'&&style.animationName==='none';
              })`),theme+' motion disabled');
            }else{
              const failures=await execute(`[...document.querySelectorAll('.topbar,.editor-footer,.workspace>.panel,#stageOverlayBar,#stageInpaintBar,#toast,dialog')]
                .filter(node=>{
                  const style=getComputedStyle(node);
                  return style.backdropFilter!=='none'||!style.backgroundColor.startsWith('rgb(');
                }).map(node=>node.id||node.className)`);
              assert.deepEqual(failures,[],theme+' '+name+' opaque surfaces');
            }
          }
          await send('Emulation.setEmulatedMedia',{features:[]});
        }
      }
      // Do not abort the previous page's asynchronous init RPCs by navigating too early.
      for(let i=0,idle=0;i<150&&idle<5;i++){
        await delay(80);idle=requests.size?0:idle+1;
      }
      assert.equal(requests.size,0);
      for(const report of reports){
        report.errors=errors.slice();
        console.log(JSON.stringify(report));
        assert.deepEqual(report.size,[width,height]);
        assert.equal(report.overflow,0);
        assert.deepEqual(report.errors,[]);
      }
    }
    await send('Browser.close');
    await exited;
  }finally{
    if(child.exitCode===null){child.kill();await exited;}
  }
}

async function measureMobileScreen(language){
  const ok=(pass,label)=>{if(!pass)throw Error(innerWidth+'px '+label);};
  const visible=node=>node.getBoundingClientRect().width>0;
  const nav=$('mobileBottomNav'), report={size:[innerWidth,innerHeight],overflow:0,tabs:[]};
  const settle=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  function measure(){
    for(const node of [document.body,document.documentElement,document.querySelector('.workspace'),nav,
                       ...document.querySelectorAll('.workspace>.panel,.topbar,dialog[open]')]){
      const overflow=node.scrollWidth-node.clientWidth;
      if(overflow>report.overflow){
        report.overflow=overflow;
        report.widest=node.id||node.className||node.tagName;
        report.children=[...node.querySelectorAll('*')].filter(child=>child.getBoundingClientRect().right>node.getBoundingClientRect().right+1)
          .map(child=>[child.id||child.className||child.tagName,Math.ceil(child.getBoundingClientRect().right)]);
      }
    }
  }
  function checkButton(id){
    const rect=$(id).getBoundingClientRect(),bottom=visible(nav)?nav.getBoundingClientRect().top:innerHeight;
    ok(rect.width>0&&rect.left>=0&&rect.top>=0&&rect.right<=innerWidth+1&&rect.bottom<=bottom+1,id+' '+JSON.stringify(rect));
  }
  ok(document.body.classList.contains('remote-web-client')&&!visible($('mobileConnectBtn')),'remote bridge');
  ok(location.search===''&&!document.cookie.includes('desk_session'),'pair redirect and HttpOnly');
  ok(document.querySelector('link[rel=manifest]')&&document.querySelector('meta[name=viewport]').content.includes('viewport-fit=cover'),'PWA');
  ok(!!draft&&!!api&&!!$('model').options.length,'real bootstrap');
  const picker=$('uiLanguage');
  if(picker.value!==language){
    picker.value=language;await picker.onchange();
  }
  ok(document.documentElement.lang===language&&!picker.disabled,'language switch '+language);
  await settle();measure();
  const panes=()=>[...document.querySelectorAll('[data-workspace-pane]')].filter(visible).map(node=>node.dataset.workspacePane);
  if(innerWidth<=768){
    ok(visible(nav)&&nav.children.length===4,'navigation');
    $('mobileMoreBtn').click();await settle();
    const menu=$('mobileMoreMenu');
    ok(visible(picker)&&menu.scrollWidth<=menu.clientWidth,'mobile settings and language');
    menu.hidePopover();
    for(const tab of ['editor','ai','viewer','edit']){
      const button=nav.querySelector('[data-mobile-tab='+tab+']');
      button.click();await settle();
      ok(button.getAttribute('aria-pressed')==='true'&&button.offsetHeight>=40,tab+' selected');
      ok(button.scrollWidth<=button.clientWidth&&button.scrollHeight<=button.clientHeight,tab+' label fits '+language);
      ok(panes().join()===(tab==='edit'?'editor':tab),tab+' pane '+panes());
      if(tab==='editor')checkButton('generateBtn');
      if(tab==='ai')checkButton('chatSend');
      if(tab==='edit')ok(visible($('imageEditPanel')),'editing tools open');
      report.tabs.push(button.textContent);measure();
    }
    for(const id of ['stageInpaintCanvas','characterCoordsStage'])ok(getComputedStyle($(id)).touchAction==='none',id);
    for(const id of ['aiQuickSwitcherPopover','galleryTheaterDialog','mangaStudioDialog','imageCompareDialog','sendFilterDialog']){
      const dialog=$(id);
      dialog.showModal();await settle();measure();
      ok(dialog.offsetWidth===innerWidth&&dialog.offsetHeight===innerHeight,'full screen '+id);
      dialog.close();
    }
  }else{
    ok(!visible(nav),'navigation hidden');
    checkButton('generateBtn');
    if(innerWidth<=1024){
      ok(panes().join()==='editor,viewer','two panes');
      $('mobileAiToggle').click();await settle();
      ok(visible($('leftSidebar')),'tablet AI drawer');
      checkButton('chatSend');measure();
      $('mobileAiBackdrop').click();await settle();ok(!visible($('leftSidebar')),'drawer closed');
    }else{
      ok(panes().length===3,'three panes');
      checkButton('chatSend');
    }
  }
  measure();return report;
}

async function testMobilePairing(ok,settle){
  const original=api, button=$('mobileConnectBtn'), dialog=$('mobileConnectDialog');
  const toggle=$('mobileServerToggle'), address=$('mobileServerAddress'), code=$('mobilePairCode');
  const nav=$('mobileBottomNav'), qr=()=>$('mobileQrCode').querySelector('svg');
  const urls=['http://192.168.1.3:45678/','http://10.0.0.1:45678/'];
  const off={running:false,urls:[],primary_url:'',pair_code:'',qr_svg:'',qr_svgs:[],warning:'',client_count:0};
  const online=pair_code=>{
    const qr_svgs=urls.map((_,i)=>'<svg viewBox="0 0 29 29" data-test="'+pair_code+i+'"></svg>');
    return {...off,running:true,urls,primary_url:urls[0],pair_code,qr_svgs,qr_svg:qr_svgs[0]};
  };
  let starts=0;
  api={mobile_server_status:async()=>off,start_mobile_server:async()=>{starts++;return online('012345');},
       reset_mobile_token:async()=>online('843215'),stop_mobile_server:async()=>off};
  try{
    ok(!window.pywebview?.api&&!document.body.classList.contains('remote-web-client'),'no proxy before native WebView2 injection');
    ok(nav.children.length===4&&!nav.offsetWidth&&button.offsetWidth,'desktop hides four-tab mobile navigation');
    button.click();await settle();
    ok(dialog.open&&!starts&&!qr()&&toggle.getAttribute('aria-pressed')==='false','opening pairing dialog does not start service');
    toggle.click();await settle();
    ok(starts===1&&button.classList.contains('online')&&qr()&&/^\d{6}$/.test(code.textContent)&&code.textContent==='012345',
       'desktop starts service with SVG and zero-padded unlock code');
    await checkStudioLocales(ok,[dialog,$('mobilePairDetails')],[button,[button,'title'],toggle,
      $('mobileConnectTitle'),$('mobileServerStatus'),$('mobileServerReset'),$('mobileCopyLink')]);
    ok(address.value===urls[0]&&address.options.length===2&&qr().dataset.test==='0123450','first interface QR');
    address.selectedIndex=1;address.dispatchEvent(new Event('change'));
    ok(qr().dataset.test==='0123451','changing networks also changes the QR');
    $('mobileServerReset').click();await settle();
    ok(code.textContent==='843215'&&address.value===urls[1]&&qr().dataset.test==='8432151','rotate code and QR on current network');
    toggle.click();await settle();
    ok(!$('mobilePairDetails').offsetWidth&&!qr()&&!code.textContent&&!button.classList.contains('online'),'stop clears credentials');
    $('mobileConnectClose').click();await settle();
    ok(!dialog.open,'pairing closes');
  }finally{dialog.close();api=original;}
}

async function testPostGenReview(ok,settle){
  const initial={enabled:false,mode:'suggest',max_retries:1,compare_previous:true};
  const account={active:true,tier:3,anlas:30},pictures=[],reviews=[],stops=[];
  const pass={status:'reviewed',passed:true,score:9,verdict:'达标',comparison:'一致',issues:[],should_optimize:false,prompts:null};
  const advice={...pass,passed:false,score:6,verdict:'画面偏暗',issues:['补光'],should_optimize:true,
    prompts:{positive:'bright garden',negative:'fog',characters:[]}};
  let stored=initial,answers=[],unit=3,balance=30,submitted,apply,holdQuote,holdGeneration;
  const card=$('postGenReviewCard');
  const action=label=>[...card.querySelectorAll('button')].find(b=>b.textContent===label);
  const quote=()=>({known:true,per_image:unit,total:unit,affordable:balance>=unit,balance,account});
  const frame=ensurePromptCores({...clone(draft),positive:'garden',negative:'',title:'花园',characters:[],
    count:1,precise_references:[],advanced_prompts_enabled:true});
  frame.core=emptyPromptCore();frame.prompt_chunks=emptyPromptChunks();
  const selection={pid:'offline',model:'vision',reasoning:{},workspace_id:'image:source'};
  aiRequestSelection=()=>selection;
  refreshGalleryTaskOrder=refreshV2WorkspaceTabs=scheduleCost=refreshConciseAuditTerms=()=>{};
  queueGalleryRefresh=refreshReversePromptResults=async()=>{};
  api={
    post_gen_review_settings:async()=>clone(stored),
    save_post_gen_review_settings:async cfg=>stored=clone(cfg),
    review_generated_image:async(...args)=>{reviews.push(args);return answers.shift();},
    cancel_post_gen_review:async id=>stops.push(id),
    cancel_generation:async ids=>stops.push(...ids),
    image_prompt_version_state:async()=>clone(frame),
    account:async()=>account,quote_cost:async()=>holdQuote?holdQuote.promise:quote(),
    generate:async(...args)=>{
      pictures.push(args);
      if(holdGeneration)return holdGeneration.promise;
      return {status:'generated',ids:['image-'+pictures.length],character_sorts:[]};
    }
  };
  applyChatTargetPlan=async(target,plan)=>{apply={target,plan};return true;};
  activateGalleryImage=async id=>{submitted=id;};
  const run=async(job=frame,imageId='source')=>{
    const task={id:++generationJobSerial,imageId,sourceWorkspace:imageId?'image:'+imageId:'draft',sourceLocalFilter:null,job,
      frames:[job],filter:clone(sendFilter),folder:'folder',started:0,count:1,completed:0,cancelled:false,
      pending:new Set(),states:{},failed:[],maxCost:3,characterSortOptions:null};
    return runGenerationTask(task,false);
  };
  showLeftPanel('chat');bindAIAutoGeneration(false);bindV2AIComposer();bindUITidy();await bindPostGenReview();
  const normal=$('postGenReviewToggle'),mini=$('concisePostGenReviewToggle'),mode=$('postGenReviewMode');
  await run();
  ok(card.hidden&&!reviews.length&&normal.textContent==='AI 审核 · 关'&&mini.nextElementSibling.hidden,'review completely off by default');
  await normal.onclick();
  ok(stored.enabled&&mini.textContent==='AI 审核 · 建议'&&normal.nextElementSibling.checkVisibility(),'one-click suggestion');
  normal.nextElementSibling.click();ok($('postGenReviewOptions').matches(':popover-open'),'small review options');$('postGenReviewOptions').hidePopover();
  answers=[advice,pass];await run();
  ok(pictures.length===2&&reviews.length===1&&reviews[0][0]==='image-2'&&reviews[0][1].model==='vision'&&
    reviews[0][2]==='花园'&&reviews[0][3]==='source'&&reviews[0][5]&&card.textContent.includes('补光')&&action('忽略'),'suggestion never generates on its own');
  await action('重画 1 张').onclick();
  ok(pictures.length===3&&pictures[2][0].positive==='bright garden'&&pictures[2][0].count===1&&pictures[2][1]===3&&
    pictures[2][5]==='image-2'&&reviews.length===2&&card.textContent.includes('✓ 达标'),'one explicit redraw + review');
  action('×').click();ok(card.hidden,'zero space after dismiss');
  answers=[advice];await run();await action('填入优化词').onclick();
  ok(card.hidden&&apply.target.image_id==='image-4'&&apply.plan.draft.positive==='bright garden'&&submitted==='image-4','fill only reviewed image, not active document');
  const setMode=async n=>{mode.value=String(n);await mode.onchange({target:mode});};
  await setMode(2);
  for(const concise of [false,true]){
    bindConciseMode(concise);
    const toggle=concise?mini:normal,row=toggle.parentElement.parentElement;
    ok(toggle.textContent==='AI 审核 · 自动2次'&&toggle.checkVisibility()&&toggle.scrollWidth<=toggle.clientWidth&&
      row.scrollWidth<=row.clientWidth&&row.offsetHeight<=32,'one-line review controls '+concise+' '+row.offsetHeight+' '+toggle.scrollWidth+'/'+toggle.clientWidth);
  }
  $('postGenCompare').click();await settle();
  answers=[advice,advice,advice];await run({...frame,precise_references:[{enabled:true,id:'editor'}]});
  ok(pictures.length===7&&reviews.length===6&&reviews.slice(-3).every(args=>args[3]===null)&&
    pictures.slice(-2).every(([v])=>v.count===1&&!v.precise_references.length&&v.positive==='bright garden')&&
    action('忽略'),'two retries only, no comparison or editor reference attached to retries');
  action('忽略').click();
  await setMode(3);
  $('postGenCompare').click();await settle();
  answers=[pass,advice,advice,advice,advice];await run(frame,null);await run(frame,null);
  ok(answers.length===0&&reviews.at(-5)[3]===null&&reviews.at(-4)[3]===reviews.at(-5)[0]&&
    pictures.length===12&&action('忽略'),'same draft compares with prior result and stops after exactly three retries');
  action('忽略').click();action('×').click();
  const blocked=async(change,message,source=frame)=>{
    const before=pictures.length;
    answers=[advice];api.review_generated_image=async()=>{change();return answers.shift();};
    await run(source);
    ok(pictures.length===before+1&&card.textContent.includes(message)&&action('忽略'),'refuse retry: '+message+' '+card.textContent);
    unit=3;balance=30;action('忽略').click();
  };
  await blocked(()=>unit=4,'单张上限');
  await blocked(()=>balance=2,'余额不足');
  await blocked(()=>{},'锁定',{...frame,core:{...frame.core,positive_locked:true}});
  let before=pictures.length;
  const late=Promise.withResolvers();
  api.review_generated_image=async(...args)=>{reviews.push(args);return late.promise;};
  const pending=run();await settle();
  ok(card.textContent.includes('AI 正在看图审核')&&action('终止'),'red stop while reviewing');
  await action('终止').onclick();await pending;late.resolve(advice);await settle();
  ok(stops.includes(reviews.at(-1)[5])&&pictures.length===before+1&&card.textContent.includes('已终止'),'discard late external response');
  action('×').click();
  api.review_generated_image=async()=>{holdQuote=Promise.withResolvers();return advice;};
  const quoting=run();await settle();
  await action('终止').onclick();holdQuote.resolve(quote());await quoting;holdQuote=null;
  ok(pictures.length===before+2&&action('重画 1 张'),'stop at quote preserves suggestion without spending');
  action('忽略').click();
  api.review_generated_image=async()=>{holdGeneration=Promise.withResolvers();return advice;};
  const redrawing=run();await settle();
  await action('终止').onclick();
  ok(stops.includes(pictures.at(-1)[4]),'cancel exact in-flight generation ID');
  holdGeneration.resolve({status:'cancelled'});await redrawing;
  ok(action('忽略')&&!generationJobs.size,'cancelled retry keeps suggestion');
  action('忽略').click();await mini.onclick();
  ok(!stored.enabled&&card.hidden&&normal.nextElementSibling.hidden,'shared off, no leftover controls');
}

async function testCharacterCoordStage(ok,saved,thumb){
  const before={draft,activeCharacter,selected},toggle=$('characterCoordsToggle'),panel=$('characterCoordsPanel');
  const stage=$('characterCoordsStage'),show=$('characterCoordsShowPreview'),preview=$('characterCoordsPreview');
  const pin=index=>stage.querySelector('[data-coord-pin="'+index+'"]');
  const center=index=>draft.characters[index].centers[0];
  const point=(i,x,y)=>center(i).x===x&&center(i).y===y;
  const at=(target,type,x,y,shiftKey=false)=>{
    const r=stage.getBoundingClientRect();
    target.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:8,button:0,
      clientX:r.left+x*r.width,clientY:r.top+y*r.height,shiftKey}));
  };
  try{
    draft={...clone(draft),use_coords:false,characters:['银发少女','旅人'].map(newPromptCharacter)};
    activeCharacter=0;renderDraft();
    selected={image:thumb};
    toggle.click();
    ok(show.checked&&!preview.hidden&&preview.src===thumb,'coordinate stage uses current preview by default');
    show.click();ok(preview.hidden,'hide preview without changing the draft');show.click();
    for(const [w,h] of [[832,1216],[1216,832],[1024,1024]]){
      draft.width=w;draft.height=h;renderSize();
      const rect=stage.getBoundingClientRect();
      ok(rect.width>0&&rect.height<=innerHeight*.25&&Math.abs(rect.width/rect.height-w/h)<.001&&
        panel.scrollWidth<=panel.clientWidth+1,'stage follows generation aspect ratio '+w+'/'+h);
    }
    ok(stage.querySelectorAll('[data-coord-pin]').length===2&&pin(0).textContent==='1 · 银发少女'&&
      getComputedStyle(pin(0)).backgroundColor!==getComputedStyle(pin(1)).backgroundColor,'separate colored and named role pins');
    at(pin(1),'pointerdown',.5,.5);
    at(stage,'pointermove',.73,.42);
    ok(activeCharacter===1&&draft.use_coords&&point(1,.7,.5)&&point(0,.5,.5)&&
      $('characterCoordsGrid').querySelector('[data-cell=D3] .current').textContent==='2','drag selects another role, snaps and updates live grid');
    at(stage,'pointermove',.237,.671,true);
    at(stage,'pointerup',.237,.671,true);
    at(stage,'pointermove',.84,.99);
    await flush();
    ok(point(1,.24,.67)&&$('characterCoordsReadout').textContent.includes('(0.24, 0.67)')&&
      saved.at(-1).use_coords&&saved.at(-1).characters[1].centers[0].x===.24,'Shift drag persists two decimals and stops on release');
    panel.querySelector('[data-coords-mode=auto]').click();
    at(stage,'click',.96,.09);
    ok(draft.use_coords&&point(1,.9,.1)&&point(0,.5,.5),'empty canvas click moves active role and enables manual placement');
    at(pin(0),'pointerdown',.5,.5);
    at(stage,'pointermove',-.1,1.2,true);at(stage,'pointerup',-.1,1.2,true);
    ok(point(0,.02,.98),'precision drag clamps at both canvas edges');
    for(const [layout,x1,y1,x2,y2] of [['B4 D2',.3,.7,.7,.3],['B3 D4',.3,.5,.7,.7],['C2 C4',.5,.3,.5,.7],['B3 D3',.3,.5,.7,.5]]){
      panel.querySelector('[data-layout="'+layout+'"]').click();
      ok(point(0,x1,y1)&&point(1,x2,y2)&&toggle.textContent==='站位：2人 ('+layout.replace(' ',', ')+')','preset and two-person summary '+layout);
    }
    draft.characters.pop();renderCharacters();
    ok(toggle.textContent==='站位：B3'&&!pin(1),'single role keeps original compact label, removed pin gone');
    await flush();
  }finally{
    if(!panel.hidden)toggle.click();
    ({draft,activeCharacter,selected}=before);renderDraft();
  }
}

async function testCharacterCoords(ok,saved){
  const previous=draft;
  const toggle=$('characterCoordsToggle'),panel=$('characterCoordsPanel'),grid=$('characterCoordsGrid');
  const at=key=>grid.querySelector('[data-cell="'+key+'"]');
  const badges=key=>Array.from(at(key).children,n=>n.textContent).join();
  const preset=layout=>panel.querySelector('[data-layout="'+layout+'"]').click();
  const fit=node=>{
    const rect=node.getBoundingClientRect();
    ok(rect.width>0&&rect.height>0&&rect.left>=0&&rect.right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1,
      '5×5 layout '+(node.id||node.className)+' '+node.scrollWidth+'/'+node.clientWidth);
  };
  for(const compact of [false,true]){
    bindConciseMode(compact);
    draft={...clone(previous),characters:['雨','云','月','星'].map(newPromptCharacter)};
    delete draft.use_coords;
    activeCharacter=0;renderDraft();
    const oldHeight=$('characterPositive').clientHeight;
    ok(toggle.textContent==='站位：AI 自动'&&panel.hidden&&!panel.offsetHeight,'collapsed by default');
    fit(toggle);fit(toggle.parentNode);fit($('characterName'));
    fit($('saveCharacter'));
    toggle.click();
    ok(!panel.hidden&&grid.querySelectorAll('button').length===25&&badges('C3')==='1,2,3,4','25 cells, all four visible at center');
    ok(at('C3').querySelector('.current').textContent==='1','selected badge');
    fit(panel);fit(grid);
    at('B3').click();await flush();
    ok(saved.at(-1).use_coords&&saved.at(-1).characters[0].centers[0].x===.3&&toggle.textContent==='站位：B3','click persists manual B3');
    $('characterTabs').children[1].click();at('E5').click();
    ok(badges('B3')==='1'&&at('E5').querySelector('.current').textContent==='2','switch active character, retain others');
    preset('C3');ok(badges('B3')==='1'&&badges('C3')==='2,3,4','center only active role');
    preset('B3 D3');ok(badges('B3')==='1'&&badges('D3')==='2','left/right');
    preset('A3 C3 E3');ok(badges('A3')==='1'&&badges('C3')==='2,4'&&badges('E3')==='3','three in a row');
    preset('A1 E1 A5 E5');ok(['A1','E1','A5','E5'].map(badges).join()==='1,2,3,4','four corners');
    const exact=[{x:.23,y:.67},{x:.99999999,y:0}];
    draft.characters[1].centers=clone(exact);renderCharacters();
    ok(badges('B4')==='2'&&badges('E1')==='2'&&$('characterCoordsReadout').textContent.includes('(0.23, 0.67)'),'nearest cells and precise readout');
    panel.querySelector('[data-coords-mode=auto]').click();await flush();
    ok(saved.at(-1).use_coords===false&&JSON.stringify(saved.at(-1).characters[1].centers)===JSON.stringify(exact),'switch to auto keeps all imported points');
    panel.querySelector('[data-coords-mode=manual]').click();
    ok(toggle.textContent==='站位：B4'&&draft.use_coords,'restore manual mapping');
    draft.characters=Array.from({length:22},(_,i)=>newPromptCharacter('角色 '+(i+1)));renderCharacters();
    ok(at('C3').children.length===22,'all V5 roles remain visible in one cell');
    fit(grid);fit(at('C3'));fit(panel);
    toggle.click();ok(panel.hidden&&$('characterPositive').clientHeight===oldHeight,'collapse restores textarea space');
    await flush();
  }
  activeCharacter=0;draft=previous;bindConciseMode(false);renderDraft();
}

// Invoked by the offline gallery DOM suite for each viewport and theme.
async function testPromptAutocomplete(ok,settle){
  const oldApi=api,oldDraft=draft,oldPersist=persist,preferences=[];
  const area=$('positive'),toggle=$('promptAutocompleteToggle');
  const oldSetting=toggle.getAttribute('aria-pressed')==='true';
  const entries=[
    {tag:'white thighhighs',zh:'白丝',cat:'服饰'},
    {tag:'from above',zh:'俯视',cat:'镜头'},
    {tag:'backlighting',zh:'逆光',cat:'光线'},
    {tag:'artist:sample',zh:'收藏示例',cat:'本地收藏'},
    ...Array.from({length:10},(_,i)=>({tag:'white flower '+i,zh:'白花',cat:'场景'}))
  ];
  let reads=0,writes=0;
  const first=Promise.withResolvers();
  api={...oldApi,prompt_tag_index:()=>{reads++;return first.promise;},
    set_prompt_autocomplete:async value=>preferences.push(value)};
  draft=clone(oldDraft);draft.core=emptyPromptCore();
  persist=()=>writes++;
  setPromptAutocomplete(true);
  area.focus({preventScroll:true});
  const popup=()=>$('promptAutocomplete');
  const open=()=>popup()?.matches(':popover-open');
  const type=(value,caret=value.length)=>{
    area.value=value;area.setSelectionRange(caret,caret);
    area.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));
  };
  const press=(key,props={})=>!area.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...props}));
  const up=()=>press('ArrowUp',{ctrlKey:true}),down=()=>press('ArrowDown',{ctrlKey:true});
  try{
    type('w');await settle();
    ok(!open()&&!reads,'one Latin character does not read the tag index');
    type('wh');type('俯');first.resolve(entries);await settle();
    ok(reads===1&&open()&&popup().firstChild.textContent.includes('from above'),'Chinese lookup wins over stale English results');
    ok(!press('Enter')&&!open()&&area.value==='俯','Enter remains native until explicit arrow selection');
    type('sky,\nwhite_th');await settle();
    ok(open()&&press('Tab')&&area.value==='sky,\nwhite thighhighs, '&&draft.positive===area.value,
      'English space/underscore prefix, Tab and input writeback');
    type('逆光');await settle();
    ok(press('ArrowDown')&&press('Enter')&&area.value==='backlighting, ','explicit arrow selection enables Enter');
    type('1.2::白丝::, sky',7);await settle();
    popup().querySelector('strong').click();
    ok(area.value==='1.2::white thighhighs::, sky'&&area.selectionStart===area.value.indexOf('sky'),
      'click keeps exact weight and existing separator');
    type('1.2::白丝::',7);await settle();
    ok(press('Tab')&&area.value==='1.2::white thighhighs::, ','append comma after the shell');
    type('sample');await settle();
    ok(open()&&popup().textContent.includes('本地收藏')&&reads===1,'local substring hit and shared index cache');
    ok(press('Escape')&&!open()&&area.value==='sample','Escape dismisses without editing');
    type('wh');await settle();
    const box=popup().getBoundingClientRect();
    ok(open()&&popup().children.length===8&&box.width>0&&box.left>=0&&box.right<=innerWidth&&
       box.top>=0&&box.bottom<=innerHeight&&popup().scrollWidth<=popup().clientWidth+1,
       'eight tag matches fit the current theme and viewport');
    ok(press('ArrowUp')&&press('Tab')&&area.value==='white flower 6, ','up from no selection wraps to last match');
    type('wh');await settle();area.blur();
    ok(!open(),'blur dismisses the list');
    await toggle.onclick();area.focus({preventScroll:true});type('白丝');await settle();
    ok(!open()&&toggle.textContent==='Tag 联想 · 关'&&preferences[0]===false,'persisted opt-out disables suggestions');

    type('1girl');const before=writes;
    up();ok(area.value==='1.1::1girl::','wrap the tag at the caret');
    up();ok(area.value==='1.2::1girl::','repeat without nesting');
    down();down();ok(area.value==='1girl'&&area.selectionStart===5,'unwrap exactly at one');
    down();ok(area.value==='0.9::1girl::'&&draft.positive===area.value&&writes===before+5,
      'shortcuts remain enabled, with one input/persist per step');
    type('sky, 1.15::cloud, sun::, sea',15);up();
    ok(area.value==='sky, 1.25::cloud, sun::, sea','adjust grouped fractional weights without splitting or rounding to tenths');
    type('sky, cloud, sun, sea');area.setSelectionRange(5,15);up();up();
    ok(area.value==='sky, 1.2::cloud, sun::, sea'&&area.value.slice(area.selectionStart,area.selectionEnd)==='cloud, sun',
      'multi-tag selection stays selected for repeated weighting');
    down();down();ok(area.value==='sky, cloud, sun, sea'&&area.selectionStart===5&&area.selectionEnd===15,
      'selection restored after removing weight');
    type('4.9::sky::');up();up();ok(area.value==='5.0::sky::','weight ceiling');
    type('0.2::sky::');down();down();ok(area.value==='0.1::sky::','weight floor');
    await toggle.onclick();
    ok(toggle.textContent==='Tag 联想 · 开'&&preferences[1]===true,'persisted opt-in');
    type('白丝');await settle();
    ok(open()&&!press('Enter',{isComposing:true})&&area.value==='白丝','IME Enter does not commit a suggestion');
    area.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
    type('逆光');
    ok(!open(),'no popup during IME conversion');
    area.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
    await settle();
    ok(open()&&popup().firstChild.textContent.includes('backlighting'),'completed IME input searches in Chinese');

    // Use the real inline/core/storyboard input handlers, not detached test textareas.
    api.workflow_index=async()=>[];
    await bindWorkflow({});
    bindAdvancedPrompts(true);
    draft.characters=[newPromptCharacter('雨')];renderDraft();
    for(const id of ['positive','negative','characterPositive','characterNegative',
        'styleCorePositive','styleCoreNegative','characterCorePositive','characterCoreNegative',
        'scenePositive','sceneNegative','actionPositive','actionNegative']){
      if(id==='scenePositive'){
        workflow=clone(window.__newDraftCase.project);workflowActive=true;
        document.body.classList.add('workflow-on');draft=composeWorkflowDraft();renderDraft();
      }
      const field=$(id);
      field.focus({preventScroll:true});field.value='俯视';
      field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));await settle();
      const key=(key,ctrlKey=false)=>field.dispatchEvent(new KeyboardEvent('keydown',{key,ctrlKey,bubbles:true,cancelable:true}));
      ok(open()&&!key('Tab')&&field.value==='from above, ',id+' completion');
      field.setSelectionRange(3,3);key('ArrowUp',true);
      const entry=promptEntries().find(e=>e.field===id);
      ok(field.value==='1.1::from above::, '&&promptEntryText(entry)===field.value,id+' weight writeback');
    }
  }finally{
    workflowActive=false;workflow=null;document.body.classList.remove('workflow-on');bindAdvancedPrompts(false);
    area.blur();api=oldApi;draft=oldDraft;persist=oldPersist;setPromptAutocomplete(oldSetting);
    renderDraft();
  }
}

// Real built-in lexicon, no saved tags, network, clipboard or AI calls.
async function testPromptBlocks(ok,settle){
  const before={api,draft,persist,copyText,advancedPromptsEnabled,conciseModeEnabled};
  const rows=window.__newDraftCase.builtinTags;
  let reads=0,copied='';
  api={...api,prompt_tag_index:async()=>{reads++;return rows;}};
  copyText=text=>copied=text;persist=()=>{};
  bindAdvancedPrompts(true);
  draft={...clone(draft),core:{...emptyPromptCore(),positive:'locked style',positive_locked:true},
    characters:[newPromptCharacter('云')]};
  renderDraft();
  const area=$('positive'),paint=paintPromptBlocks,key=promptTestKey;
  const input=(node,value)=>{
    node.value=value;node.setSelectionRange(value.length,value.length);
    node.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));
  };
  const source=value=>{input(area,value);paint();};
  const click=(node,props={})=>node.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,...props}));
  const open=()=>$('promptAutocomplete')?.matches(':popover-open');
  const zoom=id=>document.querySelector('.prompt-inline-zoom[data-prompt-zoom="'+id+'"]');
  const pressed=id=>$(id).getAttribute('aria-pressed')==='true';
  try{
    bindPromptTags();
    ok(promptTagMode==='text'&&pressed('promptQuickTextMode')&&pressed('promptTextMode'),'bind defaults to text');
    const checkpoints=[];
    api.checkpoint=async(snapshot,label)=>checkpoints.push([snapshot,label]);
    for(const field of ['positive','negative','characterPositive','characterNegative']){
      const box=$(field),tidy=document.querySelector('[data-prompt-tidy="'+field+'"]');
      const clear=document.querySelector('[data-prompt-clear="'+field+'"]');
      const grouped='1.4::orange,  {lemon, lime}::, [a, b], "p,q", x\\,y';
      const text='  blue  sky,,, blue sky， Blue sky , '+grouped+',, ';
      const starting=box.value,count=checkpoints.length;
      input(box,text);tidy.click();await settle();
      ok(box.value==='blue sky, Blue sky, '+grouped&&promptTagEntry(field).owner[promptTagEntry(field).key]===box.value&&
        checkpoints.length===count+1,'tidy deduplicates exact short tags and preserves group internals '+field);
      ok(document.execCommand('undo')&&box.value===text,'native Ctrl+Z after tidying '+field);
      clear.click();
      ok(clear.textContent==='再点清空'&&clear.classList.contains('is-armed')&&box.value===text&&
        clear.scrollWidth<=clear.clientWidth+1&&clear.scrollHeight<=clear.clientHeight+1,'clear arms without clipping '+field);
      await checkStudioLocales(ok,[tidy,clear,tidy.parentElement],[tidy,clear,[tidy,'title'],[clear,'title']]);
      document.body.click();
      ok(clear.textContent==='清空'&&box.value===text,'outside click cancels '+field);
      clear.click();clear.click();await settle();
      ok(!box.value&&clear.disabled&&checkpoints.length===count+2&&draft.core.positive==='locked style',
        'second click clears only the selected prompt '+field);
      ok(document.execCommand('undo')&&box.value===text&&!clear.disabled,'native Ctrl+Z after clear '+field);
      input(box,starting);
    }
    const malformed='1.2::unclosed, tag, tag';
    ok(tidyPromptText(malformed)===malformed&&tidyPromptText('1::a, b::, 1::a, b::')==='1::a, b::, 1::a, b::',
      'unsafe groups and repeated weighted layers are never rewritten');
    const view=promptTagViews.get('positive'),chip=i=>view.chips.get(i);
    const action=name=>view.wrapper.querySelector('.prompt-tag-actionbar [data-action="'+name+'"]');
    const tail=()=>view.list.querySelector('.prompt-tag-quick-add');
    const inline=()=>view.list.querySelector('.prompt-tags-inline-input');
    const original='1.2::silver_hair::,\n 0.8::sunset::, {微光}, [cold], "a,b", x\\,y, (z,w), -0.5::fog::';
    source(original);
    $('promptQuickBlocksMode').click();paint();await settle();
    ok(pressed('promptTagsMode')&&pressed('promptQuickBlocksMode')&&view.chips.size===8&&
      area.value===original&&draft.positive===original,'lossless text to cards with quotes, escapes, weights and newlines');
    ok(rows.length>=904&&reads===1&&chip(0).button.querySelector('.prompt-tag-body').textContent==='silver_hair'&&
      chip(0).button.querySelector('.prompt-tag-zh').textContent==='银发'&&
      (chip(0).button.title+chip(0).row.title).includes(rows.find(r=>r.tag==='silver hair').cat),'cached bilingual labels with category');
    ok(chip(0).row.matches('.weight-up')&&chip(1).row.matches('.weight-down')&&
      chip(0).row.querySelector('.prompt-tag-weight').textContent==='×1.2'&&
      chip(1).row.querySelector('.prompt-tag-weight').textContent==='×0.8','positive and reduced weight badges');
    ok(parsePromptTagWeight('{微光}').weight>1&&parsePromptTagWeight('[cold]').weight<1&&
      parsePromptTagWeight('-0.5::fog::').weight===-.5&&chip(7).row.matches('.weight-down'),'brace, bracket and negative weight parsing');
    source('-3::artist collaboration::, -3::artist collaboration::');
    ok(view.chips.size===2&&[0,1].every(i=>chip(i).row.matches('.weight-down')&&
      chip(i).button.querySelector('.prompt-tag-weight').textContent==='×-3'&&
      chip(i).button.querySelector('.prompt-tag-zh').textContent==='画师合作（负权融合）'&&chip(i).button.title.includes('画风')),
      'Fusion renders two separate negative-weight cards with bilingual style labels');
    source(original);
    const core=promptTagViews.get('styleCorePositive');
    ok($('styleCorePositive').readOnly&&core.add.disabled&&!core.chips.get(0).row.draggable,'locked core is not writable');
    const preference='nai_prompt_view_mode_v1',saved=localStorage.getItem(preference);
    $('promptTextMode').click();
    ok(pressed('promptQuickTextMode')&&saved==='tags'&&area.value===original&&draft.positive===original,'More switch returns exact original');
    localStorage.setItem(preference,saved);restorePromptTagMode();paint();
    ok(pressed('promptQuickBlocksMode')&&pressed('promptTagsMode')&&!view.wrapper.hidden,'startup restores explicit card preference');
    source('');
    const kinds=()=>[...view.chips.values()].map(c=>c.row.dataset.kind);
    for(const [word,separator,kind] of [['artist:mist',',','artist'],['1.5::光晕::','，','weight'],
        ['cowboy shot','Enter','camera'],['1girl',',','character'],['中文注释','，','plain']]){
      input(tail(),word);key(tail(),separator);
      ok(kinds().at(-1)===kind&&area.value.endsWith(word)&&draft.positive===area.value&&!tail().value,
        'no paint or timer before '+separator+' commits '+kind);
    }
    const clipboardData=new DataTransfer(),batch='from below, wide shot，dutch angle, close-up, {雨}, [雪], 1.3::red, blue::';
    clipboardData.setData('text/plain',batch);
    tail().dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
    ok(kinds().slice(5).join()==='camera,camera,camera,camera,weight,weight,weight'&&
       area.value.endsWith(batch)&&draft.positive===area.value,'paste splits top-level commas only, preserving nested syntax');
    const negative=$('negative'),prev=negative.value;
    input(negative,'from below, grain');paint();
    const rose=promptTagViews.get('negative').chips.get(0).row;
    ok(rose.dataset.kind==='negative'&&draft.negative===negative.value,'negative field overrides camera semantics');
    const samples=[...Array.from({length:5},(_,i)=>chip(i).row),rose];
    ok(new Set(samples.map(el=>getComputedStyle(el).borderColor)).size===samples.length&&
       samples.every(el=>getComputedStyle(el).backdropFilter.includes('blur(10px)')),
       'distinct semantic glass borders for artist, weight, shot, subject, plain and negative');
    input(negative,prev);paint();
    chip(1).button.querySelector('.prompt-tag-body').click();
    input(inline(),'薄雾');key(inline(),'Enter');
    ok(area.value.includes('1.5::薄雾::')&&draft.positive===area.value,'click edits only the weighted body in place');
    chip(1).button.click();action('increase').click();
    ok(area.value.includes('1.6::薄雾::')&&chip(1).row.querySelector('.prompt-tag-weight').textContent==='×1.6',
      'weight increment immediately updates badge and text');
    action('decrease').click();
    const enabled=area.value;
    ok(enabled.includes('1.5::薄雾::')&&draft.positive===enabled,'decrement preserves raw Chinese and unedited groups');
    const muted=()=>document.querySelector('[data-chunk-strip="positive"] .prompt-chunk-chip.muted .chunk-use');
    chip(1).row.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
    ok(muted()&&!area.value.includes('薄雾')&&!composeChunkSide(draft,'positive').includes('薄雾'),
      'right-click disables the tag in text and composed output');
    const outbound=filterOutboundDraft(draft,effectiveSendFilter());
    ok(!outbound.prompt_chunks.positive.some(chunk=>chunk.text.includes('薄雾'))&&
      draft.prompt_chunks.positive.some(chunk=>!chunk.enabled&&chunk.text.includes('薄雾')),
      'send-filter preview excludes parked chips without mutating the local draft');
    key(tail(),'z',{ctrlKey:true});
    ok(!muted()&&area.value===enabled&&draft.positive===enabled,'undo restores text and removes parked tag atomically');
    key(tail(),'y',{ctrlKey:true});
    ok(muted()&&!area.value.includes('薄雾'),'redo disables once');
    muted().click();await settle();
    ok(!muted()&&area.value===enabled&&draft.positive===enabled,'enable restores syntax, position and separators');
    $('promptQuickTextMode').click();
    ok(area.value===enabled,'block to text retains Chinese and every delimiter');
    input(area,'artist:mist，仰拍, [中文注释]');
    $('promptQuickBlocksMode').click();
    ok(kinds().join()==='artist,camera,weight'&&draft.positive===area.value,'text edits repopulate chips on the same click');
    source('1.5::'+ 'long_unbroken_word'.repeat(4)+'::, from below');
    ok([...view.list.querySelectorAll('.prompt-tag-body')].every(el=>el.clientWidth&&el.scrollWidth<=el.clientWidth+1)&&
      view.list.scrollWidth<=view.list.clientWidth,'long labels wrap instead of truncating or overflowing');
    for(const bad of ['blue | red','a, (b','"open,quote','1.2::missing','x, {z]']){
      source(bad);
      ok(!view.parsed.safe&&view.list.querySelector('.prompt-tags-raw').textContent===bad&&!view.chips.size&&
        view.feedback.textContent&&view.add.disabled&&area.value===bad&&draft.positive===bad,'read-only original: '+bad);
    }
    source(original);
    chip(0).button.click();
    ok(action('increase').checkVisibility()&&action('suggest').checkVisibility(),'single selection shows inline actions');
    action('decrease').click();paint();
    ok(area.value===original.replace('1.2::','1.1::')&&view.selected.has(0),'decrement preserves other bytes and selection');
    action('increase').click();paint();
    ok(area.value===original&&draft.positive===original,'increment restores exact original');
    key(chip(0).button,'ArrowDown',{ctrlKey:true});paint();key(chip(0).button,'ArrowDown',{ctrlKey:true});paint();
    ok(area.value===original.replace('1.2::silver_hair::','silver_hair'),'keyboard removes shell exactly at 1.0');
    key(chip(0).button,'ArrowUp',{ctrlKey:true});paint();
    ok(area.value.startsWith('1.1::silver_hair::'),'keyboard wraps selected card');
    source('0.1::low::, 5.0::high::');
    chip(0).button.click();action('decrease').click();paint();
    chip(1).button.click();action('increase').click();paint();
    ok(area.value==='0.1::low::, 5.0::high::','weight floor and ceiling');
    source('1.2::silver hair::, dawn');
    chip(0).button.click();action('suggest').click();await settle();
    ok(inline()===document.activeElement&&open()&&$('promptAutocomplete').children.length>1,'suggest opens related matches before typing');
    input(inline(),'夕阳');await settle();
    ok(open()&&$('promptAutocomplete').querySelector('strong').textContent==='sunset','Chinese in-place search');
    $('promptAutocomplete').querySelector('strong').click();paint();
    ok(!open()&&!inline()&&area.value==='1.2::sunset::, dawn'&&draft.positive===area.value,'candidate replaces only weighted body');
    chip(1).button.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true}));
    input(inline(),'lavender meadow');key(inline(),'Enter');paint();
    ok(area.value==='1.2::sunset::, lavender meadow'&&!inline(),'double click and Enter replace one block');
    key(chip(1).button,'F2');input(inline(),'discard');key(inline(),'Escape');
    ok(!inline()&&area.value.endsWith('lavender meadow'),'F2 and Escape leave original intact');
    tail().focus();await settle();
    tail().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
    const beforeIME=area.value;
    input(tail(),'银发');key(tail(),'Enter',{isComposing:true});key(tail(),',',{keyCode:229});
    ok(!open()&&area.value===beforeIME&&tail().value==='银发','IME Enter and comma cannot split a composing word');
    tail().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));await settle();
    ok(open()&&$('promptAutocomplete').firstChild.textContent.includes('silver hair'),'quick-add suggests on completed Chinese composition');
    key(tail(),'ArrowDown');key(tail(),'Enter');paint();
    ok(!open()&&area.value.endsWith(', silver hair')&&!tail().value&&document.activeElement===tail(),'Enter makes a card and retains tail focus');
    input(tail(),'waterco');await settle();
    ok(open()&&$('promptAutocomplete').textContent.includes('水彩画'),'English prefix in tail searches the same index');
    $('promptAutocomplete').querySelector('strong').click();paint();
    ok(area.value.endsWith(', watercolor (medium)')&&document.activeElement===tail()&&reads===1,'click creates a card with no extra index read');
    input(tail(),'银发');await settle();key(tail(),'Enter');paint();
    ok(area.value.endsWith(', watercolor (medium), silver hair')&&!tail().value&&document.activeElement===tail(),
      'Enter on an exact Chinese match appends its English tag without arrow selection');
    input(tail(),'plain custom tag');key(tail(),',');paint();
    input(tail(),'last custom tag');key(tail(),'Enter');paint();
    ok(area.value.endsWith(', plain custom tag, last custom tag')&&draft.positive===area.value,'raw comma and Enter append consecutive cards');
    const last=view.chips.size-1,prior=area.value;
    key(tail(),'Backspace');
    ok(view.chips.size===last&&area.value.endsWith(', plain custom tag')&&draft.positive===area.value&&
       document.activeElement===tail(),'empty Backspace immediately removes one card and retains focus');
    input(tail(),'last custom tag');key(tail(),'Enter');
    ok(area.value===prior,'re-add the removed card before testing the cross');
    chip(last).row.querySelector('.prompt-tag-delete').click();paint();
    ok(area.value.endsWith(', plain custom tag')&&!document.querySelector('dialog[open]'),'card cross removes only this card without a dialog');
    tail().focus();input(tail(),'stale input');
    input(area,'red,green,blue');key(tail(),'Enter');paint();
    ok(area.value==='red,green,blue'&&draft.positive===area.value&&!tail().value,'stale quick-add never commits to the next source before paint');
    const transfer=new DataTransfer(),target=chip(2).row,box=target.getBoundingClientRect();
    const drag=(node,type,x)=>node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:transfer,clientX:x}));
    drag(chip(0).row,'dragstart',0);drag(target,'dragover',box.left+1);
    ok(target.matches('.drop-before'),'drop indicator on left edge');
    drag(target,'dragover',box.right-1);
    ok(target.matches('.drop-after')&&!target.matches('.drop-before'),'indicator follows right edge');
    drag(target,'drop',box.right-1);paint();
    ok(area.value==='green,blue,red'&&draft.positive===area.value,'HTML5 drop inserts after target');
    key(chip(1).button,'ArrowLeft',{altKey:true});paint();
    ok(area.value==='blue,green,red','Alt+Left moves a card');
    chip(0).button.click();click(chip(2).button,{ctrlKey:true});
    ok(view.selected.size===2&&action('all').checkVisibility()&&!action('suggest').checkVisibility(),'Ctrl selection switches to batch actions');
    action('increase').click();paint();
    ok(area.value==='1.1::blue::,green,1.1::red::','batch increment skips unselected cards');
    key(chip(2).button,'ArrowDown',{ctrlKey:true});paint();
    key(chip(2).button,'c',{ctrlKey:true});
    ok(copied==='blue, red'&&area.value==='blue,green,red','batch shortcut weight and copy preserve ordering');
    chip(1).button.click();click(chip(2).button,{shiftKey:true});action('copy').click();
    ok(copied==='green, red','Shift range copies contiguous cards');
    key(chip(2).button,'Delete');paint();
    ok(area.value==='blue'&&draft.positive==='blue','Delete removes just the range');
    view.add.click();view.editText.value='sky,\nmoon';key(view.editText,'Enter',{ctrlKey:true});paint();
    ok(view.chips.size===3&&area.value==='blue, sky,\nmoon','legacy multiline toolbar still appends batches');
    chip(1).button.click();action('locate').click();
    ok(pressed('promptQuickTextMode')&&area.value.slice(area.selectionStart,area.selectionEnd)==='sky','locate selects original text range');
    $('promptQuickBlocksMode').click();paint();
    const grid=area.closest('.prompt-grid'),lock=$('lockstyleCorePositive');
    for(const compact of [false,true]){
      bindConciseMode(compact);
      for(const [button,h] of [['Tall',290],['Large',420],['Compact',190]]){
        $('promptSize'+button+'Btn').click();
        ok(view.list.offsetHeight===h,'block list follows preset '+h+' '+compact);
      }
      dragPromptHandle(grid.nextElementSibling,0,200);
      ok(view.list.offsetHeight===390,'manual card height exceeds old cap');
      zoom('positive').click();
      ok(view.list.offsetHeight>=340&&view.list.offsetWidth>grid.clientWidth*.9&&lock.offsetWidth>0&&
        lock.scrollWidth<=lock.clientWidth+1&&draft.core.positive==='locked style','wide cards preserve core and visible lock');
      zoom('positive').click();resetPromptLayout();
      chip(0).button.click();
      for(const node of [view.wrapper,view.list,view.toolbar,action('edit').parentElement,grid,grid.closest('.editor-scroll')]){
        ok(node.offsetWidth&&node.scrollWidth<=node.clientWidth,'block UI zero horizontal overflow '+node.className+' '+node.scrollWidth+'/'+node.clientWidth);
      }
    }
    // Switch the real picker with the reset button shown; text that looks like
    // an interface label still belongs to the user, not the message catalogue.
    const bar=$('promptViewBar'),picker=$('uiLanguage'),sample='1.2::silver_hair::, 文本';
    DeskI18n.init('zh-CN',{save_ui_language:async code=>code});
    source(sample);chip(0).button.click();dragPromptHandle(grid.nextElementSibling,0,30);
    const guide=APP_GUIDE_ITEMS.find(item=>item.title==='提示词分块、调权和原位放大');
    for(const code of ['en','ja','zh-CN']){
      picker.value=code;await picker.onchange();await settle();
      ok(document.documentElement.lang===code&&$('promptQuickBlocksMode').textContent===
        {en:'Blocks',ja:'ブロック','zh-CN':'分块'}[code],'live block view language '+code);
      const translated=(raw,shown=DeskI18n.translate(raw))=>{
        ok(shown===DeskI18n.translate(raw)&&(code==='zh-CN'||shown!==raw||(code==='ja'&&raw==='特大')),
          'prompt translation '+code+' '+raw+' => '+shown);
      };
      for(const text of [guide.title,guide.where,guide.text,'提示词布局保存失败：E1','切换提示词分块 / 文本模式',
          '切换提示词并排 / 宽框放大','原位放大 / 还原当前提示词框','重置提示词框大小与比例'])translated(text);
      for(const el of [...bar.querySelectorAll('*'),...view.actionbar.children,tail(),chip(0).remove,
          zoom('positive'),grid.querySelector('.prompt-split-handle'),grid.nextElementSibling]){
        if(el.matches('button')&&/\p{Script=Han}/u.test(DeskI18n.original(el)))translated(DeskI18n.original(el),el.textContent);
        for(const attr of ['title','aria-label','placeholder']){
          if(el.hasAttribute(attr))translated(DeskI18n.original(el,attr),el.getAttribute(attr));
        }
      }
      for(const compact of [false,true]){
        bindConciseMode(compact);await settle();
        for(const node of [bar,...bar.querySelectorAll('button'),view.actionbar,...view.actionbar.querySelectorAll('button:not([hidden])')]){
          ok(node.offsetWidth&&node.scrollWidth<=node.clientWidth&&node.scrollHeight<=node.clientHeight+1,
            'unclipped '+code+' '+compact+' '+(node.id||node.textContent)+' '+node.scrollWidth+'/'+node.clientWidth);
        }
      }
      ok(chip(0).zh.textContent==='银发'&&chip(1).row.title==='文本'&&
        chip(1).button.querySelector('.prompt-tag-body').textContent==='文本','block labels preserved '+code);
      action('edit').click();await settle();
      translated('改词',inline().getAttribute('aria-label'));
      ok(inline().value==='silver_hair'&&area.value===sample&&draft.positive===sample,'editing preserves raw tags '+code);
      key(inline(),'Escape');
    }
    resetPromptLayout();
    workflow=clone(window.__newDraftCase.project);workflowActive=true;
    document.body.classList.add('workflow-on');draft=composeWorkflowDraft();renderDraft();paint();
    ok($('promptViewBar').checkVisibility()&&$('promptViewBar').offsetHeight<=34,'view bar stays available in storyboard');
    for(const field of ['scenePositive','sceneNegative','actionPositive','actionNegative']){
      const list=promptTagViews.get(field).list;
      zoom(field).click();
      ok(zoom(field).getAttribute('aria-pressed')==='true'&&list.offsetHeight>=340&&
        list.offsetWidth>$(field).closest('.prompt-grid').clientWidth*.9&&!document.querySelector('dialog[open],[inert]:not(#legacyPromptLibraries)'),
        'nonmodal storyboard zoom '+field);
      zoom(field).click();
    }
  }finally{
    setPromptTagMode('text');resetPromptLayout();
    workflow=null;workflowActive=false;document.body.classList.remove('workflow-on');
    ({api,draft,persist,copyText}=before);
    bindAdvancedPrompts(before.advancedPromptsEnabled);bindConciseMode(before.conciseModeEnabled);renderDraft();
  }
}

async function testArtistMixer(ok,settle,thumb){
  const before={api,draft,artistStyles,artistSection,artistCategories,conciseModeEnabled};
  const writes=[],prefs=[],saves=[];
  const initial='1.4::portrait, running::, lake, soft light';
  const stored={source:'favorites',count:2,weight:'tiered',min:.5,max:1,mode:'replace_roll',
    extract_mode:'full',save_category:'my_favorites',cover_mode:'none',auto_sync:false,anti_collab:true};
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const click=id=>$(id).click(),change=(id,value)=>{
    $(id).value=value;$(id).dispatchEvent(new Event('change',{bubbles:true}));
  };
  const panel=$('artistRollPanel'),slots=()=>$('artistRollSources');
  const find=(i,selector)=>slots().children[i].querySelector(selector);
  const action=(i,name)=>find(i,'[data-slot-action="'+name+'"]');
  const tune=name=>panel.querySelector('[data-tune="'+name+'"]').click();
  const text=()=>$('artistRollText').textContent;
  const names=()=>[...slots().querySelectorAll('.roll-source span')].map(node=>node.textContent);
  const badge=i=>find(i,'.roll-weight');
  const weights=()=>[...slots().querySelectorAll('.roll-weight')].map(node=>Number(node.textContent));
  const shares=()=>[...slots().querySelectorAll('.roll-share')].map(node=>parseInt(node.textContent.replace('暂停 ','')));
  const diff=()=>$('artistRollDiff').textContent;
  const part=i=>$('artistRollBalance').querySelector('[data-slot="'+i+'"]');
  const seg=i=>$('artistRollText').querySelector('.roll-seg[data-slot="'+i+'"]');
  const linked=i=>[slots().children[i],part(i),seg(i)].every(node=>node.classList.contains('is-linked'));
  const hasDelta=(i,value)=>[...slots().children[i].querySelectorAll('.roll-delta')].some(node=>node.textContent===value);
  function checkMix(label){
    const roll=artistRollHistory[artistRollIndex],bar=$('artistRollBalance'),result=$('artistRollText');
    const active=roll.groups.map((slot,i)=>i).filter(i=>roll.groups[i].text),percent=shares();
    ok(bar.children.length===active.length&&active.every(i=>part(i).style.width===percent[i]+'%')&&
      [...bar.children].reduce((sum,node)=>sum+parseFloat(node.style.width),0)===(active.length?100:0),
      'Mixer balance matches every active share: '+label);
    for(const transition of bar.getAnimations({subtree:true}))if(transition instanceof CSSTransition)transition.finish();
    const width=bar.getBoundingClientRect().width;
    ok(active.length?width>0&&active.every(i=>Math.abs(part(i).getBoundingClientRect().width-width*percent[i]/100)<.5):bar.hidden,
      'Mixer painted balance widths after transition: '+label);
    ok(text()===roll.text&&result.children.length===active.length&&active.every((i,n)=>
      result.children[n]===seg(i)&&seg(i).textContent===roll.groups[i].text&&(!n||seg(i).previousSibling.nodeValue===', ')),
      'Mixer segmented prompt preserves plain text and delimiters: '+label);
  }
  function slide(i,value){
    const range=find(i,'.roll-slider');
    range.value=value;range.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function key(node,key){node.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key}));}
  function type(i,value,finish){
    badge(i).click();
    const input=badge(i).querySelector('input');input.value=value;
    if(finish==='blur')input.blur();else key(input,finish);
  }
  const reset=i=>badge(i).dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
  const mark=(id,kind)=>$('artistList').querySelector('[data-id="'+id+'"] [data-mark="'+kind+'"]');
  try{
    draft=ensurePromptCores({...clone(draft),positive:initial,negative:'untouched',characters:[],
      core:emptyPromptCore(),prompt_chunks:emptyPromptChunks()});
    artistSection='all';
    artistCategories=[{id:'v5_artist',label:'画师'},{id:'my_favorites',label:'我的收藏'}];
    artistStyles=[
      {id:'a',name:'墨',text:'1.2::artist:ink, scarf::, soft_light',category:'my_favorites',thumb},
      {id:'b',name:'金',text:'artist:gold, soft light',category:'my_favorites'},
      {id:'c',name:'青',text:'artist:teal',category:'v5_artist'},
      {id:'d',name:'紫',text:'artist:violet',category:'v5_artist'},
      {id:'e',name:'白',text:'artist:snow',category:'v5_artist'}
    ];
    const original=JSON.stringify(artistStyles);
    api={...api,artist_styles:async()=>artistStyles,artist_open_quicktag:async()=>{},
      artist_roll_preferences:async()=>stored,save_artist_roll_preferences:async value=>prefs.push(value),
      save_draft:async value=>{writes.push(clone(value));return {saved:true,image_id:null};},
      artist_style_save:async value=>{saves.push(value);return {...value,id:'mix'};}};
    renderDraft();await bindArtistRoll();renderArtistStyles();showArtistPanel(false);click('artistRollToggle');
    ok($('artistRollMode').value==='replace_roll'&&$('artistRollSaveCategory').value==='my_favorites'&&
      $('artistRollExtractMode').value==='full'&&$('artistRollCoverMode').value==='none'&&
      $('artistRollMin').valueAsNumber===.5&&!$('artistRollAutoSync').checked,'Mixer restores controls without writing a draft');
    ok($('artistRollAntiCollab').checked&&draft.positive===initial,'Mixer restores the saved fusion option without touching the prompt');
    click('artistRollAntiCollab');
    ok($('artistRollClearOwn').hidden&&$('artistRollClearRequired').hidden&&$('artistRollClearExcluded').hidden,
      'Mixer hides unused clearing controls');
    addArtistRollImage({id:'gallery:x',name:'例图',positive:'artist:studio',style_text:'artist:studio',thumb});
    mark('a','lock').click();mark('b','exclude').click();
    ok(!$('artistRollClearRequired').hidden&&!$('artistRollClearExcluded').hidden&&!$('artistRollClearOwn').hidden,'Mixer shows active mark controls');
    click('artistRollClearRequired');click('artistRollClearExcluded');
    ok(mark('a','lock').ariaPressed==='false'&&mark('b','exclude').ariaPressed==='false'&&
      $('artistRollOwnList').querySelector('button').ariaPressed==='false'&&$('artistRollClearRequired').hidden&&$('artistRollClearExcluded').hidden,
      'Mixer clears both library and image marks without removing images');
    click('artistRollClearOwn');
    ok($('artistRollClearOwn').hidden&&!$('artistRollOwnList').children.length,'Mixer clears own materials');
    click('artistRollDraw');
    ok(names().sort().join()==='墨,金'&&weights().join()==='1.25,0.7','Mixer favorites only and automatic two-slot tier');
    change('artistRollWeight','random');
    for(const [i,range] of ['0.5,1','0.6,1.2','0.8,1.4'].entries()){
      $('artistRollRange').querySelectorAll('button')[i].click();
      ok([$('artistRollMin').valueAsNumber,$('artistRollMax').valueAsNumber].join()===range,'Mixer range chip '+range);
    }
    await wait(300);
    ok(prefs.length===1&&prefs[0].weight==='random'&&prefs[0].min===.8&&prefs[0].max===1.4&&
      prefs[0].count===2&&Object.keys(prefs[0]).length===11&&!prefs[0].auto_sync&&prefs[0].anti_collab===false,
      'Mixer debounces numeric settings and the unchecked fusion preference');

    // 固定两张必出卡的顺序，测试跨槽同名词的归属和权重组内的独立叶词。
    change('artistRollWeight','keep');change('artistRollSource','own');
    mark('a','lock').click();mark('b','lock').click();click('artistRollDraw');
    const first=text(),slider=find(0,'.roll-slider');
    ok(first==='1.2::artist:ink, scarf::, soft_light, artist:gold'&&shares().join()==='50,50','Mixer preserves source group structure');
    checkMix('initial draw');
    const bar=$('artistRollBalance'),card=slots().children[0],tip=find(0,'.roll-scrub-tip');
    ok(bar.previousElementSibling===$('artistRollTools')&&bar.nextElementSibling===slots()&&
      $('artistRollDiff').hidden&&!panel.querySelector('.is-updated,.roll-delta'),'Mixer fresh draw has a balance without stale edits');
    for(const node of [card,part(0),seg(0)]){
      node.dispatchEvent(new MouseEvent('mouseenter'));
      ok(linked(0)&&panel.querySelectorAll('.is-linked').length===3,'Mixer three-way hover from '+node.className);
      node.dispatchEvent(new MouseEvent('mouseleave'));
      ok(!panel.querySelector('.is-linked'),'Mixer clears hover from '+node.className);
    }
    part(1).focus();ok(linked(1),'Mixer keyboard focus links the same slot');
    part(0).click();ok(document.activeElement===slider&&linked(0),'Mixer balance targets the corresponding slider');
    const pointer=type=>slider.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:1}));
    const fill=()=>parseFloat(slider.style.getPropertyValue('--fill'));
    pointer('pointerdown');
    ok(card.classList.contains('is-scrubbing')&&tip.checkVisibility(),'Mixer scrubbing starts before the first input');
    slide(0,1.15);const midFill=fill();slide(0,1.35);
    ok(slider===find(0,'.roll-slider')&&fill()>midFill&&Math.abs(fill()-100*(1.35-.1)/(2.5-.1))<.1&&
      linked(0)&&card.classList.contains('is-scrubbing')&&tip.checkVisibility()&&/1\.35.*\+0\.35.*57%/.test(tip.textContent),
      'Mixer live fill, tip and links use the initial pointer value and current share');
    ok(!$('artistRollDiff').hidden&&/权重调整.*墨.*1\.00 → 1\.35.*\+0\.35.*50% → 57%/.test(diff())&&
      hasDelta(0,'+0.35')&&seg(0).classList.contains('is-updated')&&!seg(1).classList.contains('is-updated')&&
      text()==='1.35::1.2::artist:ink, scarf::, soft_light::, artist:gold','Mixer highlights only the scrubbed segment: '+diff());
    checkMix('scrubbing');
    pointer('pointerup');
    ok(!card.classList.contains('is-scrubbing')&&!tip.checkVisibility(),'Mixer release clears scrub visuals');
    slide(0,1.5);slide(0,2);
    ok(slider===find(0,'.roll-slider')&&slider.min==='0.10'&&slider.max==='2.50'&&slider.step==='0.05'&&
      text()==='2::1.2::artist:ink, scarf::, soft_light::, artist:gold'&&shares().join()==='67,33'&&
      find(0,'.roll-meter i').style.width==='67%','Mixer live range does not detach during drag');
    slider.dispatchEvent(new Event('change',{bubbles:true}));
    ok(!card.classList.contains('is-scrubbing')&&!tip.checkVisibility(),'Mixer range change ends scrubbing');
    pointer('pointerdown');slider.blur();
    ok(!card.classList.contains('is-scrubbing')&&!tip.checkVisibility(),'Mixer blur ends scrubbing');
    action(0,'minus').dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}));
    ok(badge(0).textContent==='1.80','Mixer Shift coarse step');
    type(0,'1.237','Enter');ok(badge(0).textContent==='1.24'&&text().startsWith('1.24::'),'Mixer direct input rounds');
    type(0,'2','Escape');ok(badge(0).textContent==='1.24','Mixer Escape cancels');
    type(0,'-1','blur');ok(badge(0).textContent==='0.10','Mixer blur clamps to positive minimum');
    ok(hasDelta(0,'−0.90')&&fill()===0&&diff().includes('1.24 → 0.10'),'Mixer negative delta and empty track at minimum');
    type(0,'9','Enter');tune('up');ok(badge(0).textContent==='3.00','Mixer scaling upper bound');
    reset(0);ok(text().startsWith('1.2::artist:ink, scarf::, soft_light, 1.1::')&&artistRollHistory[artistRollIndex].groups[0].factor===null,'Mixer double-click restores only this slot');
    tune('tiered');ok(weights().join()==='1.25,0.7','Mixer main and support preset');
    tune('soft');ok(weights().join()==='0.75,0.75','Mixer soft preset');
    tune('equal');ok(shares().join()==='50,50'&&weights().join()==='1,1','Mixer balance');
    tune('down');ok(weights().join()==='0.9,0.9','Mixer scale down');
    tune('up');ok(text()===first,'Mixer scale up and nearest 0.05');
    tune('reset');ok(text()===first,'Mixer reset preset');
    slide(0,1.55);action(0,'lock').click();
    const tuned=text();action(0,'mute').click();
    ok(text()==='artist:gold, soft light'&&shares().join()==='0,100'&&action(0,'mute').ariaPressed==='true'&&
      find(0,'.roll-share').textContent==='暂停 0%'&&badge(0).textContent==='1.55'&&action(0,'reroll').disabled,'Mixer mute returns duplicate to next slot');
    ok(hasDelta(0,'暂停')&&!part(0)&&!seg(0)&&seg(1).classList.contains('is-updated')&&/暂停.*墨.*61% → 0%/.test(diff()),
      'Mixer mute reports the original share and highlights the new owner: '+diff());
    checkMix('muted');
    action(1,'mute').click();tune('soft');
    ok(!text()&&$('artistRollEmpty').textContent.includes('暂停')&&$('artistRollSave').disabled&&
      $('artistRollApply').disabled&&shares().join()==='0,0','Mixer all muted safe empty state');
    checkMix('all muted');
    action(0,'mute').click();action(1,'mute').click();
    ok(text()===tuned&&action(0,'lock').ariaPressed==='true','Mixer A/B restores exact text and lock');
    change('artistRollMin','0.85');change('artistRollMax','0.85');
    chooseStudioCommand('混搭画师串 · 只洗权重');
    ok(weights().join()==='1.55,0.85'&&names().join()==='墨,金','Mixer keep-mode shuffle leaves lock intact');
    ok(/洗权.*0\.85/.test(diff())&&!seg(0).classList.contains('is-updated')&&seg(1).classList.contains('is-updated'),
      'Mixer shuffle marks only the unlocked change: '+diff());
    tune('locks');tune('soft');
    ok(weights().join()==='1.55,0.85'&&$('artistRollLockAll').textContent==='全解'&&action(1,'reroll').disabled,'Mixer lock all and skip presets');
    tune('locks');tune('reset');
    ok(text()===first&&!action(0,'reroll').disabled,'Mixer unlock all');
    action(0,'down').click();
    ok(text()==='artist:gold, soft light, 1.2::artist:ink, scarf::','Mixer move down changes deduplication priority');
    ok(slots().children[1].classList.contains('is-changed')&&/顺序调整.*墨.*第 1 位.*第 2 位/.test(diff()),
      'Mixer arrow reports the moved card: '+diff());
    action(1,'up').click();ok(text()===first,'Mixer move up restores deduplication');
    key(find(0,'.roll-handle'),'ArrowDown');ok(names()[0]==='金','Mixer keyboard reorder');
    ok(slots().children[1].classList.contains('is-changed')&&document.activeElement===find(1,'.roll-handle'),
      'Mixer keyboard lands on the changed slot');
    const transfer=new DataTransfer(),handle=find(1,'.roll-handle'),target=slots().firstElementChild;
    const drag=(node,type)=>node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:transfer,clientY:target.getBoundingClientRect().top+1}));
    drag(handle,'dragstart');drag(target,'dragover');ok(target.classList.contains('drop-before'),'Mixer drag insertion mark');
    drag(target,'drop');ok(text()===first&&!slots().querySelector('.drop-before'),'Mixer drag reorder');
    const [lead,second]=slots().children;
    const titleDrag=(node,type,y)=>node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:transfer,clientY:y}));
    titleDrag(find(0,'.roll-source'),'dragstart');
    titleDrag(second,'dragover',second.getBoundingClientRect().bottom-1);
    ok(second.classList.contains('drop-after')&&second.dataset.dropHint==='放到第 2 位',
      'Mixer lower insertion hint accounts for removal of dragged slot');
    titleDrag(find(0,'.roll-source'),'dragend');
    ok(text()===first&&!slots().querySelector('.is-dragging,[data-drop-hint]'),'Mixer drag cancel clears both indicators');
    titleDrag(find(1,'.roll-source'),'dragstart');
    ok(find(1,'.roll-source').draggable&&second.classList.contains('is-dragging'),'Mixer title bar starts a visible drag');
    titleDrag(lead,'dragover',lead.getBoundingClientRect().top+1);
    ok(lead.classList.contains('drop-before')&&lead.dataset.dropHint==='放到第 1 位（主画风）',
      'Mixer upper insertion hint identifies the new lead');
    titleDrag(lead,'drop',lead.getBoundingClientRect().top+1);
    ok(names().join()==='金,墨'&&find(0,'.roll-index').textContent==='#1'&&find(1,'.roll-index').textContent==='#2'&&
      slots().children[0].classList.contains('is-changed')&&!slots().querySelector('.is-dragging,[data-drop-hint]')&&
      /顺序调整.*金.*第 2 位 → 第 1 位（主画风）.*去重已重算/.test(diff()),'Mixer visible landing and reorder diff: '+diff());
    ok(seg(0).textContent==='artist:gold, soft light'&&seg(1).textContent==='1.2::artist:ink, scarf::'&&
      [0,1].every(i=>seg(i).classList.contains('is-updated')),'Mixer highlights both sides of the transferred duplicate');
    checkMix('reordered');
    const position=$('artistRollPosition').textContent;
    action(0,'tags').click();
    const edited=find(0,'.roll-tag-input');edited.value='artist:gold, sunset';
    edited.dispatchEvent(new Event('change',{bubbles:true}));action(0,'tags').click();
    action(1,'tags').click();find(1,'[data-tag="1"]').click();action(1,'tags').click();
    slide(1,1.35);action(0,'mute').click();
    ok(hasDelta(1,'筛 1 词')&&hasDelta(1,'+0.35')&&hasDelta(0,'暂停')&&hasDelta(0,'已改词')&&$('artistRollResetAll').checkVisibility(),
      'Mixer accumulates persistent per-slot deltas until reset');
    click('artistRollResetAll');
    ok(names().join()==='墨,金'&&text()===first&&shares().join()==='50,50'&&!slots().querySelector('.roll-delta,.is-muted')&&
      $('artistRollPosition').textContent===position,'Mixer group reset restores the original order, tags and weights in this history entry');
    checkMix('group reset');
    action(0,'tags').click();
    const scarf=find(0,'[data-tag="1"]');scarf.click();
    ok(scarf.ariaPressed==='false'&&text()==='1.2::artist:ink::, soft_light, artist:gold'&&
      getComputedStyle(scarf).textDecorationLine==='line-through','Mixer suppresses individual weighted leaf');
    ok(hasDelta(0,'筛 1 词')&&seg(0).classList.contains('is-updated')&&/屏蔽.*scarf.*2\/3/.test(diff()),
      'Mixer term suppression reports the leaf and remaining count: '+diff());
    scarf.click();ok(text()===first,'Mixer restores weighted leaf');
    ok(!find(0,'.roll-delta')&&seg(0).classList.contains('is-updated'),'Mixer restoring a term clears the filter badge');
    const line=find(0,'.roll-tag-input');
    line.value='artist:ink, sunrise';line.dispatchEvent(new Event('change',{bubbles:true}));
    ok(text()==='artist:ink, sunrise, artist:gold, soft light','Mixer edits local tags');
    ok(diff().includes('「scarf」→「sunrise」')&&hasDelta(0,'已改词')&&seg(0).classList.contains('is-updated')&&seg(1).classList.contains('is-updated'),
      'Mixer manual edit also highlights newly eligible terms in other slots');
    action(0,'restore').click();
    ok(text()===first&&JSON.stringify(artistStyles)===original,'Mixer restores tags without changing the collection');
    find(0,'[data-tag="1"]').click();slide(0,1.35);action(1,'mute').click();action(0,'lock').click();
    const historical=text();click('artistRollDraw');find(0,'[data-tag="1"]').click();click('artistRollPrevious');
    ok(text()===historical&&action(1,'mute').ariaPressed==='true'&&find(0,'[data-tag="1"]').ariaPressed==='false'&&
      badge(0).textContent==='1.35','Mixer history isolates muted slots, terms and tuning across locked redraw');
    action(0,'lock').click();action(1,'mute').click();action(0,'restore').click();
    change('artistRollSource','artist');chooseStudioCommand('混搭画师串 · 追加一槽');
    ok(names().length===3&&new Set(names()).size===3&&badge(0).textContent==='1.35','Mixer append keeps weights');
    ok(seg(2).classList.contains('is-updated')&&diff().includes(names()[2]),'Mixer names and highlights the appended slot');
    chooseStudioCommand('混搭画师串 · 主辅配比');
    ok(weights().join()==='1.25,0.75,0.5'&&shares().join()==='50,30,20','Mixer three-tier and shares');
    ok(/主辅配比.*1\.25.*0\.75.*0\.50/.test(diff())&&[0,1,2].every(i=>seg(i).classList.contains('is-updated')),
      'Mixer preset reports the ratios and highlights every changed segment: '+diff());
    checkMix('tiered');
    click('artistRollAddSlot');click('artistRollAddSlot');tune('tiered');
    ok(weights().join()==='1.25,0.8,0.6,0.45,0.35'&&shares().reduce((a,b)=>a+b)===100,'Mixer five-tier normalization');
    checkMix('five slots');
    const color=node=>getComputedStyle(node).getPropertyValue('--slot-color').trim();
    ok(new Set([...bar.children].map(color)).size===5&&[...slots().children].every((node,i)=>
      color(node)&&color(node)===color(part(i))&&color(node)===color(seg(i))),'Mixer five distinct colors match across card, bar and text');
    ok(draft.positive===initial,'Mixer tuning never edits draft by default');

    action(1,'mute').click();change('artistRollWeight','random');
    for(const concise of [false,true]){
      bindConciseMode(concise);
      const source=find(0,'.roll-source');
      titleDrag(source,'dragstart');
      ok(source.querySelector('span').clientWidth>0&&source.scrollWidth<=source.clientWidth+1&&panel.scrollWidth<=panel.clientWidth+1,
        'Mixer dragging keeps artist name and drag feedback inside the header '+concise);
      titleDrag(source,'dragend');
      for(const node of panel.querySelectorAll('#artistRollDiff,.roll-index,.roll-delta'))assertStudioControl(ok,node);
      const controls=[$('artistRollToggle'),...panel.querySelectorAll('button,select,input,.roll-weight,.roll-share,.roll-source b'),
        ...$('artistList').querySelectorAll('[data-mark]')].filter(node=>node.checkVisibility());
      for(const node of controls){
        const label=node.id||node.title||node.textContent;
        for(const anim of node.getAnimations())if(anim instanceof CSSTransition)anim.finish();
        const css=getComputedStyle(node);
        const luminance=color=>color.match(/[\d.]+/g).slice(0,3).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4)
          .reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);
        const bg=luminance(css.backgroundColor);
        const contrast=color=>(Math.max(bg,luminance(color))+.05)/(Math.min(bg,luminance(color))+.05);
        ok(contrast(css.color)>=4.5,'Mixer contrast '+label+' '+css.color+' / '+css.backgroundColor);
        ok(['Top','Right','Bottom','Left'].every(side=>parseFloat(css['border'+side+'Width'])>=1&&
          css['border'+side+'Style']==='solid'&&contrast(css['border'+side+'Color'])>=3),
          'Mixer four borders '+label+' '+css.borderColor+' / '+css.backgroundColor);
        if(node.matches('button,.roll-weight,.roll-share,b'))ok(node.clientWidth>0&&node.scrollWidth<=node.clientWidth+1&&node.scrollHeight<=node.clientHeight+1,
          'Mixer control overflow '+label+' '+[node.clientWidth,node.scrollWidth,node.clientHeight,node.scrollHeight]);
      }
      for(const node of [panel,slots(),bar,$('artistRollDiff'),$('artistRollText'),
        ...panel.querySelectorAll('[data-slot],.roll-actions,.roll-controls,.roll-tags,.artist-roll-row,.roll-own-actions')])
        if(node.checkVisibility())ok(node.scrollWidth<=node.clientWidth+1,'Mixer no overflow '+node.className+' '+concise);
      ok($('artistRollTools').clientHeight===$('artistRollTiered').offsetHeight&&
        panel.querySelector('.roll-own-actions').clientHeight===$('artistRollAddCurrent').offsetHeight,
        'Mixer single-row tools and empty materials '+innerWidth+' concise='+concise);
      ok(document.documentElement.scrollWidth===innerWidth,'Mixer page width '+innerWidth+' concise='+concise);
    }
    const beforeReset=$('artistRollPosition').textContent;
    action(0,'remove').click();click('artistRollResetAll');
    ok(names().join()==='墨,金'&&text()===first&&!slots().querySelector('.roll-delta')&&$('artistRollPosition').textContent===beforeReset,
      'Mixer reset recovers removed original slots, clears additions and leaves history intact');
    click('artistRollClearRequired');change('artistRollSource','artist');change('artistRollWeight','tiered');
    change('artistRollCount','1');click('artistRollDraw');
    const one=text();slide(0,1.5);reset(0);
    ok(text()===one&&badge(0).textContent==='1.25','Mixer double-click restores numeric initial value');
    change('artistRollMode','replace_roll');click('artistRollApply');
    ok(draft.positive===initial+', '+one,'Mixer first replace_roll preserves exact draft');
    draft.positive+=', walking';
    slide(0,1.6);click('artistRollApply');
    ok(draft.positive===initial+', '+text()+', walking','Mixer replaces only its own fragment between manual tags');
    ok(/已写入画面正面.*替换上次混搭/.test(diff()),'Mixer manual write reports exact replacement: '+diff());
    click('artistRollUndo');
    ok(draft.positive===initial+', '+one+', walking','Mixer undo retains user edits');
    draft.positive=initial;change('artistRollMode','prepend');click('artistRollApply');
    ok(draft.positive===text()+', '+initial,'Mixer prepend before weighted scene');
    change('artistRollMode','replace_roll');slide(0,1.7);click('artistRollApply');
    ok(draft.positive===text()+', '+initial,'Mixer replaces previous prepended fragment in place');
    const manual=draft.positive;
    click('artistRollAutoSync');slide(0,1.8);slide(0,1.95);
    await wait(65);ok(draft.positive===manual,'Mixer sync debounce does not write early');
    await wait(100);ok(draft.positive===text()+', '+initial&&$('positive').value===draft.positive,'Mixer sync updates ordinary prompt only');
    ok(/同步|已写入画面正面/.test(diff()),'Mixer automatic write is acknowledged: '+diff());
    action(0,'mute').click();await wait(150);
    ok(draft.positive===initial,'Mixer muted sync removes only the inserted tags');
    action(0,'mute').click();await wait(150);
    ok(draft.positive===text()+', '+initial,'Mixer reactivation restores original placement');
    click('artistRollDraw');await wait(150);
    ok(draft.positive===text()+', '+initial&&draft.negative==='untouched','Mixer sync new draw');
    click('artistRollUndo');await flush();
    ok(draft.positive===manual&&writes.at(-1).positive===manual,'Mixer one undo restores pre-sync persisted draft');
    slide(0,1.85);click('artistRollAutoSync');await wait(150);
    ok(draft.positive===manual,'Mixer disabling sync cancels pending write');
    const originalDraft=draft;
    click('artistRollAutoSync');slide(0,1.7);draft={...clone(draft),positive:'another scene'};await wait(150);
    ok(draft.positive==='another scene'&&originalDraft.positive===manual,'Mixer never transfers delayed write to another draft');
    draft=originalDraft;
    const deferred=Promise.withResolvers();
    api.gallery_roll_candidates=()=>deferred.promise;
    change('artistRollSource','gallery_fav');click('artistRollDraw');
    draft={...clone(draft),positive:'switched while drawing'};
    deferred.resolve([]);await wait(150);
    ok(draft.positive==='switched while drawing','Mixer gallery draw cannot follow a workspace switch');
    draft=originalDraft;change('artistRollSource','artist');click('artistRollAutoSync');
    $('artistRollSaveName').value='  晚霞  ';change('artistRollSaveCategory','my_favorites');click('artistRollSave');await settle();
    ok(saves[0].name==='晚霞'&&saves[0].category==='my_favorites'&&saves[0].text===text()&&
      $('toast').textContent.includes('我的收藏')&&$('toast').textContent.includes('晚霞'),'Mixer custom save destination and toast');
    click('artistRollDraw');
    ok(!$('artistRollSaveName').value&&$('artistRollSaveName').placeholder==='混搭 · '+names()[0],'Mixer new draw resets custom title');

    // Use catalogue keys as user content: only the surrounding UI may be translated.
    change('artistRollSource','own');change('artistRollWeight','keep');
    addArtistRollImage({id:'gallery:demo',name:'当前图',positive:'均衡',style_text:'均衡',thumb,cover:{kind:'gallery',id:'demo'}});
    click('artistRollDraw');action(0,'tags').click();change('artistRollWeight','random');
    mark('b','exclude').click();click('artistRollPickGallery');await settle();
    const picker=$('uiLanguage'),saveName=$('artistRollSaveName'),guide=APP_GUIDE_ITEMS.find(item=>item.title==='画师串 Roll 随机混搭');
    saveName.value='清空';
    const labels=[...panel.querySelectorAll('label')].flatMap(el=>[...el.childNodes])
      .filter(node=>node.nodeType===Node.TEXT_NODE).map(node=>[node,node.data]);
    bindAppGuide();
    for(const code of ['en','ja','zh-CN']){
      picker.value=code;await picker.onchange();await settle();
      const translated=(raw,shown=DeskI18n.translate(raw))=>{
        ok(!!shown&&shown===DeskI18n.translate(raw)&&(code==='zh-CN'||shown!==raw)&&
          (code!=='en'||!/\p{Script=Han}/u.test(shown)),'Mixer translation '+code+' '+raw+' => '+shown);
      };
      ok(document.documentElement.lang===code&&names().join()==='当前图'&&text()==='均衡'&&
        find(0,'.roll-tag-input').value==='均衡'&&find(0,'[data-tag]').textContent==='均衡'&&
        saveName.value==='清空'&&saveName.placeholder===DeskI18n.translate('混搭')+' · 当前图'&&
        $('artistRollSaveCategory').value==='my_favorites'&&$('artistRollMode').value==='replace_roll'&&
        draft.positive===manual,'Mixer switch preserves user data, selected options and draft '+code);
      translated('保存名称',saveName.getAttribute('aria-label'));
      for(const [node,raw] of labels)translated(raw,node.data);
      for(const node of [$('artistRollToggle'),$('artistAntiCollabBtn'),...panel.querySelectorAll('*'),...$('artistList').querySelectorAll('[data-mark]')]){
        if(node.matches('#artistRollText,#artistRollDiff [role=status],#artistRollSaveName,[data-tag],[data-slot],[data-own-id],[data-own-id]>span,.roll-source>span'))continue;
        if(!node.childElementCount&&/\p{Script=Han}/u.test(DeskI18n.original(node)))
          translated(DeskI18n.original(node),node.textContent);
        for(const attr of ['title','aria-label','placeholder']){
          if(node.hasAttribute(attr)&&/\p{Script=Han}/u.test(DeskI18n.original(node,attr)))
            translated(DeskI18n.original(node,attr),node.getAttribute(attr));
        }
      }
      ok(part(0).title.endsWith(DeskI18n.translate('定位滑块'))&&part(0).title.includes('当前图')&&
        part(0).getAttribute('aria-label')===part(0).title&&seg(0).textContent==='均衡','Mixer localized balance preserves user labels '+code);
      slide(0,1.25);await settle();
      ok(diff().includes('当前图')&&diff().includes('1.25')&&diff().includes('权重调整')===(code==='zh-CN')&&
        seg(0).textContent.includes('均衡'),'Mixer weight summary preserves slot name and tag '+code+' '+diff());
      reset(0);await settle();
      action(0,'mute').click();await settle();
      translated('暂停 0%',find(0,'.roll-share').textContent);
      translated('启用此槽',action(0,'mute').title);
      translated('全部槽位已暂停，点击 👁 启用',$('artistRollEmpty').textContent);
      for(const concise of [false,true]){
        bindConciseMode(concise);await settle();
        for(const node of [panel,$('artistRollToggle'),...panel.querySelectorAll('button,.roll-weight,.roll-share,.artist-roll-row,.roll-own-actions,.roll-controls,.roll-actions,.roll-tag-edit,[data-slot]'),
          ...$('artistList').querySelectorAll('[data-mark]')]){
          if(node.checkVisibility())ok(node.clientWidth>0&&node.scrollWidth<=node.clientWidth+1&&
            (!node.matches('button,.roll-weight,.roll-share')||node.scrollHeight<=node.clientHeight+1),
            'Mixer overflow '+code+' concise='+concise+' '+(node.id||node.className||node.textContent)+' '+[node.clientWidth,node.scrollWidth,node.clientHeight,node.scrollHeight]);
        }
        ok(panel.checkVisibility()&&document.documentElement.scrollWidth===innerWidth,'Mixer page fits '+code+' concise='+concise);
      }
      action(0,'mute').click();await settle();
      for(const raw of ['混搭','去重 0%','空 0%','混搭偏好读取失败：E1','混搭偏好保存失败：E1','请先抽一组画师串'])translated(raw);
      openQuickCommands();
      for(const name of ['混搭画师串 · 主辅配比','混搭画师串 · 只洗权重','混搭画师串 · 追加一槽','画师串 · 强力融合（禁止画师合作 ×2）']){
        const input=$('quickCommandInput');
        input.value=DeskI18n.translate(name);input.dispatchEvent(new Event('input'));await settle();
        translated(name,$('quickCommandList').querySelector('[aria-selected=true] .quick-command-name').textContent);
      }
      click('quickCommandClose');
      toggleAppGuide(true);
      $('appGuideSearch').value=DeskI18n.translate(guide.title);$('appGuideSearch').oninput();await settle();
      const card=[...$('appGuideList').querySelectorAll('.app-guide-card')].find(node=>node.querySelector('strong').textContent===$('appGuideSearch').value);
      translated(guide.title,card.querySelector('strong').textContent);
      translated(guide.where,card.querySelector('span').textContent);
      translated(guide.text,card.querySelector('p').textContent);
      closeAppGuide();$('appGuideSearch').value='';
    }
  }finally{
    clearTimeout(artistRollSyncTimer);clearTimeout(artistRollPrefTimer);
    ({api,draft,artistStyles,artistSection,artistCategories}=before);
    artistRollHistory.length=0;artistRollMarks.clear();artistRollOwn.clear();artistRollIndex=-1;artistRollUndo=null;
    setArtistRollOpen(false);closeArtistPanel();bindArtistRoll();renderArtistStyles();bindConciseMode(before.conciseModeEnabled);renderDraft();
  }
}

async function testArtistFusion(ok,settle,thumb){
  const before={api,draft,artistStyles,artistSection,artistCategories,chatConversations,copyText,chatLeftTab,
    conciseModeEnabled,workflow,workflowActive};
  const priorWrites=new Map(artistRollWrites),saved=[],prefs=[],copied=[];
  const tag='-3::artist collaboration::',pair=tag+', '+tag;
  const count=text=>text.split(tag).length-1,click=id=>$(id).click(),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const positive=text=>{
    $('positive').value=text;
    $('positive').dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));
  };
  const panel=$('artistRollPanel'),header=$('artistAntiCollabBtn');
  const add=id=>$('artistList').querySelector('[data-id="'+id+'"] [data-mark="append_slot"]');
  const text=()=>$('artistRollText').textContent,roll=()=>artistRollHistory[artistRollIndex];
  chatConversations={active:'fusion-only',items:[]};
  const key=aiAttachmentScope().key;
  try{
    draft=ensurePromptCores({...clone(draft),positive:'',negative:'untouched',characters:[],
      core:emptyPromptCore(),prompt_chunks:emptyPromptChunks()});
    artistSection='all';artistCategories=[{id:'v5_artist',label:'画师'}];
    artistStyles=[{id:'ink',name:'墨',category:'v5_artist',text:'artist:ink, scarf, soft_light',thumb},
      {id:'gold',name:'金',category:'v5_artist',text:'artist:gold, soft light'}];
    api={...api,artist_styles:async()=>artistStyles,artist_open_quicktag:async()=>{},save_workflow:async()=>true,
      save_artist_roll_preferences:async value=>prefs.push(value),
      artist_style_save:async value=>{saved.push(value);return {...value,id:'paired'};}};
    copyText=value=>copied.push(value);
    renderDraft();await bindArtistRoll();renderArtistStyles();showArtistPanel(false);
    const check=$('artistRollAntiCollab'),slots=$('artistRollSources');
    const action=(i,name)=>slots.children[i].querySelector('[data-slot-action="'+name+'"]');
    ok(panel.hidden&&!add('ink')&&check.type==='checkbox'&&!check.checked&&header.ariaPressed==='false',
      'Fusion is opt-in; only the independent header shortcut is available while collapsed');
    header.click();
    ok(draft.positive===pair&&header.ariaPressed==='true'&&!check.checked&&$('toast').textContent.includes('禁止画师合作'),
      'Fusion header adds exactly two copies to a blank draft without toggling the mixer');
    $('toast').querySelector('button').click();
    ok(!draft.positive&&header.ariaPressed==='false','Fusion header can undo before the first roll');
    const other='artist collaboration, -2::artist collaboration::, 1.3::sky, lake::';
    positive(other+', '+tag);header.click();
    ok(draft.positive===other+', '+pair&&header.ariaPressed==='true','Fusion header tops up a single copy, not a different weight');
    header.click();
    ok(draft.positive===other&&header.ariaPressed==='false','Fusion second click removes only the matching negative tags');
    const grouped='1.2::artist:ink, '+tag+'::,\nlake';
    positive(tag+', '+grouped+',\n'+pair);header.click();
    ok(draft.positive===grouped&&header.ariaPressed==='false','Fusion clears three standalone copies but preserves nested weights and newlines');
    positive(pair);await settle();ok(header.ariaPressed==='true','Fusion header follows manual prompt input');
    positive('');await settle();ok(header.ariaPressed==='false','Fusion header follows manual removal');
    chooseStudioCommand('画师串 · 强力融合（禁止画师合作 ×2）');
    ok(draft.positive===pair&&header.ariaPressed==='true','Fusion Ctrl+K executes the same header action');
    click('artistRollUndo');
    ok(!draft.positive&&header.ariaPressed==='false','Fusion Ctrl+K write is reversible');

    click('artistRollToggle');add('ink').click();
    ok(text()===artistStyles[0].text&&slots.children.length===1&&slots.children[0].classList.contains('is-changed')&&
      $('artistRollDiff').textContent.includes('墨'),'Fusion add from card creates the first slot without random picks');
    action(0,'plus').click();action(0,'lock').click();action(0,'tags').click();
    slots.children[0].querySelector('[data-tag="1"]').click();
    const tuned=text(),position=$('artistRollPosition').textContent;
    add('gold').click();
    const ordinary=tuned+', artist:gold';
    ok(text()===ordinary&&slots.children.length===2&&action(0,'lock').ariaPressed==='true'&&
      slots.children[0].querySelector('[data-tag="1"]').ariaPressed==='false'&&slots.children[1].classList.contains('is-changed')&&
      $('artistRollDiff').textContent.includes('金'),'Fusion card append keeps weights, filters, locks and deduplication priority');
    add('ink').click();
    ok(text()===ordinary&&slots.children.length===2&&slots.children[0].classList.contains('is-changed')&&
      $('artistRollPosition').textContent===position,'Fusion duplicate card focuses the existing slot without another draw');
    check.click();
    const fused=ordinary+', '+pair;
    ok(text()===fused&&roll().text===fused&&$('artistRollText').querySelector('.roll-seg.is-fusion.is-updated').textContent===pair&&
      $('artistRollDiff').textContent.includes('已勾选')&&$('artistRollBalance').children.length===2&&!draft.positive,
      'Fusion pair is one highlighted suffix outside the slot shares; manual mode does not write');
    for(const compact of [false,true]){
      bindConciseMode(compact);
      for(const node of [header,check.closest('label'),add('ink')])assertStudioControl(ok,node);
      for(const node of [header.closest('.panel-heading'),header.parentElement,panel,$('artistRollText'),add('ink').parentElement])
        ok(node.scrollWidth<=node.clientWidth+1,'Fusion controls fit '+innerWidth+' compact='+compact+' '+node.className);
    }
    const picker=$('uiLanguage'),fusion=$('artistRollText').querySelector('.is-fusion');
    for(const code of ['en','ja','zh-CN']){
      picker.value=code;await picker.onchange();await settle();
      ok(fusion.title===DeskI18n.translate('禁止画师合作 ×2（强力融合）')&&fusion.textContent===pair&&text()===fused&&
        $('artistRollDiff').textContent.includes('已勾选')===(code==='zh-CN'),'Fusion language switch keeps the original pair '+code);
      const transfer=new DataTransfer(),lead=slots.firstElementChild,from=slots.lastElementChild.querySelector('.roll-source');
      const drag=(node,type)=>node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:transfer,
        clientY:node.getBoundingClientRect().top+1}));
      drag(from,'dragstart');drag(lead,'dragover');
      ok(lead.dataset.dropHint===DeskI18n.translate('放到第 1 位（主画风）')&&
        (code==='zh-CN'||!lead.dataset.dropHint.includes('放到')),'Fusion translated drop hint '+code);
      drag(from,'dragend');
      for(const node of [header,check.closest('label'),add('ink'),header.closest('.panel-heading'),panel,$('artistRollDiff'),$('artistRollText')])
        ok(node.clientWidth>0&&node.scrollWidth<=node.clientWidth+1,'Fusion overflow '+code+' '+(node.id||node.className));
    }
    await wait(300);
    ok(prefs.at(-1).anti_collab===true,'Fusion checked state persists as a boolean');
    click('artistRollCopy');click('artistRollAI');await settle();click('artistRollSave');await settle();
    ok(copied[0]===fused&&chatReferenceDrafts.get(key).at(-1).prompt.positive===fused&&saved[0].text===fused,
      'Fusion copy, staged AI reference and saved favorite each retain the full pair');
    add('paired').click();
    ok(slots.children.length===3&&text()===fused&&roll().text===fused,'Fusion reusing the saved mix never yields a third copy');
    action(2,'remove').click();
    action(0,'mute').click();action(1,'mute').click();
    ok(!text()&&!roll().text&&$('artistRollApply').disabled,'Fusion cannot turn an all-muted roll into a standalone prompt');
    action(0,'mute').click();action(1,'mute').click();
    ok(text()===fused&&roll().text===fused,'Fusion unmuting restores the exact pair once');
    for(const base of ['',tag,pair]){
      positive(base);click('artistRollApply');
      ok(count(draft.positive)===2&&$('positive').value===draft.positive&&draft.negative==='untouched'&&
        draft.positive.includes(ordinary)&&header.ariaPressed==='true','Fusion append tops up '+count(base)+' existing tags to two');
      click('artistRollUndo');ok(draft.positive===base,'Fusion undo preserves pre-existing copies: '+count(base));
    }
    ok(quicktagMergeTags('artist:ink, '+tag,'artist:ink, artist:gold, '+pair)==='artist:ink, '+tag+', artist:gold, '+tag,
      'Fusion counted merge still deduplicates ordinary artist tags');
    check.click();
    ok(text()===ordinary&&roll().text===ordinary&&!$('artistRollText').querySelector('.is-fusion')&&
      $('artistRollDiff').textContent.includes('已取消'),'Fusion disable removes the exact preview suffix immediately');
    add('paired').click();
    ok(artistFusionCount(text())===2&&text()===roll().text,'Fusion saved pair survives reuse with the option off');
    action(2,'plus').click();click('artistRollApply');
    ok(artistFusionCount(text())===2&&artistFusionCount(draft.positive)===2,
      'Fusion saved suffix stays outside slot weights when reapplied');
    click('artistRollUndo');action(2,'remove').click();
    positive(tag);click('artistRollAutoSync');check.click();await wait(160);
    ok(count(draft.positive)===2&&draft.positive.includes(ordinary),'Fusion live sync adds only the missing copy');
    check.click();await wait(160);
    ok(draft.positive===tag+', '+ordinary&&header.ariaPressed==='false','Fusion live removal preserves the original draft copy');
    click('artistRollAutoSync');await flush();

    workflow=clone(window.__newDraftCase.project);workflowActive=true;
    const scene=workflowScene(),basis=scene.basis.positive;
    scene.positive='dawn';document.body.classList.add('workflow-on');draft=composeWorkflowDraft();renderDraft();
    showArtistPanel(false);header.click();
    ok(scene.positive==='dawn, '+pair&&scene.basis.positive===basis&&header.ariaPressed==='true',
      'Fusion storyboard shortcut targets only the current scene positive');
    click('artistRollUndo');await flush();
    ok(scene.positive==='dawn'&&scene.basis.positive===basis,'Fusion storyboard undo preserves the shared basis');
  }finally{
    clearTimeout(artistRollSyncTimer);clearTimeout(artistRollPrefTimer);
    chatReferenceDrafts.delete(key);artistRollWrites.clear();
    for(const [id,value] of priorWrites)artistRollWrites.set(id,value);
    artistRollHistory.length=0;artistRollIndex=-1;artistRollUndo=null;
    ({api,draft,artistStyles,artistSection,artistCategories,chatConversations,copyText,workflow,workflowActive}=before);
    document.body.classList.toggle('workflow-on',workflowActive);
    setArtistRollOpen(false);closeArtistPanel();bindArtistRoll();renderArtistStyles();bindConciseMode(before.conciseModeEnabled);
    renderAIReferenceCards();showLeftPanel(before.chatLeftTab);renderDraft();
  }
}

async function testStudioRoll(ok,settle,thumb){
  const before={api,selected,artistStyles,artistSection,conciseModeEnabled,artistRollLocalId};
  const panel=$('artistRollPanel'),own=$('artistRollOwnList'),grid=$('artistRollGalleryGrid'),slots=$('artistRollSources');
  const text=()=>$('artistRollText').textContent,click=id=>$(id).click();
  const choose=(id,value)=>{$(id).value=value;$(id).dispatchEvent(new Event('change',{bubbles:true}));};
  const action=(i,key)=>slots.children[i].querySelector('[data-slot-action="'+key+'"]');
  const rows=[
    {id:'old',title:'紫罗兰',positive:'1.2::artist:violet::, flower',style_text:'1.2::artist:violet::',favorite:false,thumb},
    {id:'star',title:'琥珀',positive:'artist:amber, lake',style_text:'artist:amber',favorite:true,thumb},
    {id:'sky',title:'晴空',positive:'blue sky',style_text:'',favorite:false,thumb}
  ];
  const saved=[],reads=[],imports=[];
  try{
    selected={...rows[0],image:thumb,snapshot:clone(draft)};
    artistSection='all';artistStyles=[];
    api={...api,artist_styles:async()=>artistStyles,artist_open_quicktag:async()=>{},
      gallery_roll_candidates:async(star,query,limit)=>{
        reads.push([star,query,limit]);
        return rows.filter(row=>(!star||row.favorite)&&(query==='id:'+row.id||row.title.includes(query))).slice(0,limit);
      },
      read_local_image_style:async(name,data)=>{
        imports.push([name,data]);
        return {name,positive:'artist:teal, ocean',style_text:'artist:teal',thumb,image_data:'data:image/png;base64,'+data};
      },
      artist_style_save:async(value,source)=>{
        saved.push({value,source});return {...value,id:'mix-'+saved.length};
      }};
    renderArtistStyles();showArtistPanel(false);click('artistRollToggle');
    click('artistRollAddCurrent');await settle();
    ok(own.children.length===1&&own.querySelector('img').src===thumb&&own.querySelector('[data-own-lock][aria-pressed=true]')&&
      reads[0].join()==='false,id:old,1','Studio roll reads exact current image and pins its thumbnail');
    own.firstElementChild.querySelector('[data-own-remove]').click();closeArtistPanel();
    chooseStudioCommand('混搭画师串 · 加入当前图');await settle();
    ok(panel.checkVisibility()&&own.children.length===1&&reads.length===2,'command opens roll and adds the current image');
    click('artistRollPickGallery');await settle();
    ok(!$('artistRollGalleryPicker').hidden&&grid.children.length===1&&grid.textContent.includes('琥珀')&&reads.at(-1)[0],
      'Studio roll picker defaults to favorites');
    grid.firstElementChild.click();
    ok(own.children.length===2&&grid.firstElementChild.getAttribute('aria-pressed')==='true','Studio roll adds favorite to pool');
    grid.firstElementChild.click();ok(own.children.length===1,'Studio roll picker toggles off');
    grid.firstElementChild.click();choose('artistRollGalleryScope','all');await settle();
    ok(grid.children.length===3,'Studio roll picker shows full gallery');
    $('artistRollGallerySearch').value='晴';$('artistRollGallerySearch').dispatchEvent(new Event('input'));await settle();
    ok(grid.children.length===1&&grid.textContent.includes('晴空'),'Studio roll searches gallery');
    grid.firstElementChild.click();ok(own.textContent.includes('仅整段'),'Studio roll explains empty style');
    choose('artistRollSource','own');choose('artistRollExtractMode','full');click('artistRollDraw');
    ok(text().includes('blue sky')&&text().includes('flower')&&text().includes('lake'),'Studio roll full positives include scenery');
    own.lastElementChild.querySelector('[data-own-remove]').click();
    choose('artistRollExtractMode','style');click('artistRollPickGallery');
    const png=document.createElement('canvas').toDataURL().split(',')[1],dt=new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],'青.png',{type:'image/png'}));
    const drag=(node,type,dataTransfer)=>node.dispatchEvent(new DragEvent(type,{dataTransfer,bubbles:true,cancelable:true}));
    const notice=panel.querySelector('.roll-drop-notice'),panelHeight=panel.scrollHeight;
    drag(panel,'dragenter',dt);
    ok(notice.checkVisibility()&&notice.textContent.includes('松手加入混搭素材池')&&panel.scrollHeight===panelHeight,
      'Studio roll drop notice is visible without changing the scroll layout');
    ok(!drag(panel,'dragover',dt)&&panel.classList.contains('is-dragover')&&!drag(panel,'drop',dt),
      'Studio roll owns local image drop, not main gallery import');
    for(let i=0;i<20&&!imports.length;i++)await settle();
    ok(imports.length===1&&imports[0][0]==='青.png'&&imports[0][1]===png&&own.children.length===3&&
      !panel.classList.contains('is-dragover'),'Studio roll reads local PNG bytes');
    ok(!notice.checkVisibility()&&own.lastElementChild.classList.contains('is-changed')&&
      !$('artistRollDiff').hidden&&$('artistRollDiff').textContent.includes('素材池'),'Studio roll highlights the new chip and confirms addition');
    const transfer=new DataTransfer();
    drag($('mainImage'),'dragstart',transfer);drag(panel,'drop',transfer);drag($('mainImage'),'dragend',transfer);await settle();
    ok(reads.at(-1).join()==='false,id:old,1'&&own.children.length===3,'Studio roll main image drop does not duplicate the current image');
    click('artistRollDraw');
    ok(slots.children.length===3&&text()==='1.2::artist:violet::, artist:amber, artist:teal'&&slots.textContent.includes('我的图'),
      'Studio roll own-only source uses extracted style, omits scenery');
    action(0,'plus').click();
    ok(text().startsWith('1.25::artist:violet::')&&action(0,'plus').parentElement.querySelector('small').textContent==='1.25',
      'Studio roll +0.05 updates existing group immediately');
    action(0,'minus').click();ok(text().startsWith('1.2::artist:violet::'),'Studio roll -0.05 restores weight');
    action(0,'plus').click();action(0,'lock').click();
    ok(action(0,'reroll').disabled,'Studio roll locks one slot');
    own.children[1].querySelector('[data-own-lock]').click();own.children[2].querySelector('[data-own-lock]').click();
    choose('artistRollCount','1');click('artistRollDraw');
    ok(slots.children.length===2&&text().startsWith('1.25::artist:violet::'),'Studio roll keeps tuned lock across draws');
    const first=text();action(1,'reroll').click();
    ok(slots.children.length===2&&text()!==first&&text().startsWith('1.25::artist:violet::'),'Studio roll redraw replaces one slot only');
    ok($('artistRollText').querySelector('.roll-seg.is-updated[data-slot="1"]')&&
      $('artistRollDiff').textContent.includes(slots.children[1].querySelector('.roll-source span').textContent),
      'Studio roll reroll identifies the replacement in preview and summary');
    const again=text();click('artistRollPrevious');
    ok(text().startsWith('1.25::artist:violet::')&&slots.children.length===3,'Studio roll prior history retained slider change');
    click('artistRollNext');ok(text()===again,'Studio roll latest history retains rerolled slot');
    for(const concise of [false,true]){
      bindConciseMode(concise);
      ok(panel.clientHeight>0&&panel.scrollWidth<=panel.clientWidth+1,'Studio roll panel fits '+concise);
      for(const node of [own,slots,...panel.querySelectorAll('button,.roll-controls')])if(node.checkVisibility())
        ok(node.clientWidth>0&&node.scrollWidth<=node.clientWidth+1&&node.scrollHeight<=node.clientHeight+1,
           'Studio roll control fits '+concise+' '+(node.id||node.textContent));
      for(const node of [$('artistQuicktag'),$('artistAiImageToggle'),$('artistRollAddCurrent'),$('artistRollSave'),action(0,'plus'),action(0,'lock')])
        assertStudioControl(ok,node);
    }
    click('artistRollSave');await settle();
    ok(saved[0].value.text===again&&saved[0].source.kind==='gallery'&&saved[0].source.id==='old','Studio roll automatic gallery cover');
    action(1,'remove').click();ok(slots.children.length===1&&text()==='1.25::artist:violet::','Studio roll removes one slot');
    action(0,'lock').click();
    own.firstElementChild.querySelector('[data-own-remove]').click();own.firstElementChild.querySelector('[data-own-remove]').click();
    click('artistRollDraw');click('artistRollSave');await settle();
    ok(saved[1].source.kind==='bytes'&&saved[1].source.data==='data:image/png;base64,'+png,'Studio roll automatic original local image cover');
    for(const [mode,kind] of [['current','gallery'],['file','file'],['none',null]]){
      choose('artistRollCoverMode',mode);click('artistRollSave');await settle();
      const source=saved.at(-1).source;
      ok(kind?source.kind===kind:source===null,'Studio roll cover choice '+mode);
    }
    own.firstElementChild.querySelector('[data-own-remove]').click();
    artistStyles=[{id:'ink',text:'artist:ink',name:'墨色',category:'v5_artist'}];renderArtistStyles();
    choose('artistRollSource','gallery_fav');choose('artistRollCount','2');click('artistRollDraw');await settle();
    ok(slots.children.length===2&&text().includes('artist:amber')&&text().includes('artist:ink'),'Studio roll gallery favorites supplement library');
    choose('artistRollCoverMode','auto');choose('artistRollSource','all');click('artistRollDraw');click('artistRollSave');await settle();
    ok(saved.at(-1).source===null&&saved.at(-1).value.text==='artist:ink','Studio roll pure library defaults to null cover');
  }finally{
    ({api,selected,artistStyles,artistSection,artistRollLocalId}=before);
    artistRollOwn.clear();artistRollHistory.length=0;artistRollMarks.clear();artistRollIndex=-1;
    setArtistRollOpen(false);closeArtistPanel();bindArtistRoll();renderArtistStyles();bindConciseMode(before.conciseModeEnabled);
  }
}

// Exercised by the offline gallery harness inside the actual rendered WebView DOM.
async function testArtistRoll(ok,settle,thumb){
  const before={api,draft,artistStyles,artistCategories,artistSection,chatConversations,copyText,conciseModeEnabled,chatLeftTab};
  const writes=[],saved=[],copied=[];
  const click=id=>$(id).click();
  const choose=(id,value)=>{$(id).value=value;$(id).dispatchEvent(new Event('change',{bubbles:true}));};
  const mark=(id,action)=>$('artistList').querySelector('[data-id="'+id+'"] [data-mark="'+action+'"]');
  const section=id=>$('artistSections').querySelector('[data-section="'+id+'"]').click();
  const rolled=()=>$('artistRollText').textContent;
  const initial='1.4::artist:old, sky::, clouds, oil painting (medium), pixel_art',first='1.2::artist:a, artist:b::, soft_light, watercolor';
  const panel=$('artistRollPanel'),toggle=$('artistRollToggle');
  const fit=(node,label)=>{
    const rect=node.getBoundingClientRect();
    ok(rect.width>0&&rect.height>0&&rect.left>=0&&rect.right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1,
      'Roll layout '+label+' '+innerWidth+' '+node.scrollWidth+'/'+node.clientWidth);
  };
  chatConversations={active:'roll-only',items:[]};
  const key=aiAttachmentScope().key;
  try{
    draft=ensurePromptCores({...clone(draft),positive:initial,negative:'keep negative',core:emptyPromptCore(),characters:[]});
    api={...api,artist_styles:async()=>artistStyles,artist_open_quicktag:async()=>{},
      artist_style_save:async value=>{saved.push(value);return {...value,id:'new-roll'};},
      save_draft:async value=>{writes.push(clone(value));return {saved:true,image_id:null};}};
    copyText=text=>copied.push(text);
    artistCategories=['v5_artist','v5_style','v5_scene','legacy'].map(id=>({id,label:id}));
    artistStyles=[
      {id:'a',name:'锁定画师',category:'v5_artist',text:'1.2::artist:a, artist:b::, soft_light',thumb},
      {id:'b',name:'水彩',category:'v5_style',text:'（完整提示词）',source_restricted:true,
        prompt_data:{positive:'Soft light, artist:b, watercolor',negative:'not copied',characters:[]}},
      {id:'c',name:'分区排除',category:'v5_style',text:'omitted'},
      {id:'d',name:'另一位画师',category:'v5_artist',text:'artist:d',thumb},
      {id:'e',name:'长标题'.repeat(26),category:'v5_scene',text:'forest'},
      {id:'f',name:'旧版',category:'legacy',text:'legacy style'}
    ];
    renderDraft();renderArtistStyles();showArtistPanel(false);
    ok(panel.hidden&&toggle.getAttribute('aria-expanded')==='false'&&!mark('a','lock'),'Roll default closed, ordinary card untouched');
    toggle.click();
    ok(!panel.hidden&&toggle.getAttribute('aria-expanded')==='true'&&$('artistRollCount').value==='2','Roll opens with two random slots');
    ok($('artistRollMode').value==='append'&&!$('artistRollAutoSync').checked&&$('artistRollSaveCategory').value==='v5_artist',
      'Roll defaults remain append, no automatic writes, artist destination');
    mark('a','lock').click();section('v5_style');mark('c','exclude').click();
    choose('artistRollSource','section');click('artistRollDraw');
    ok(rolled()===first&&$('artistRollSources').children.length===2,'Roll cross-section lock, exclusion, normalized dedup, intact weight group and positive-only bundle');
    ok($('artistRollSources').querySelector('img').src===thumb&&$('artistRollSources').textContent.includes('原 1.2')&&
      $('artistRollSources').textContent.includes('锁定画师'),'Roll thumbnail, weights and source titles');
    ok(mark('c','exclude').getAttribute('aria-pressed')==='false','Roll temporary exclusion clears after draw');
    choose('artistRollSource','artist');choose('artistRollWeight','random');
    $('artistRollMin').value='1.25';$('artistRollMax').value='0.65';click('artistRollDraw');
    ok(rolled()===first&&$('artistRollPosition').textContent==='1 / 1','Roll invalid range does not displace previous draw');
    $('artistRollMin').value='0.65';click('artistRollDraw');
    const second=rolled();
    ok(second==='0.65::1.2::artist:a, artist:b::, soft_light::, 0.65::artist:d::','Roll artist-only, inclusive 0.05 steps, locks plus available slots');
    click('artistRollPrevious');ok(rolled()===first,'Roll previous exact text');
    click('artistRollNext');ok(rolled()===second,'Roll next preserves generated weights');
    click('artistRollPrevious');click('artistRollCopy');ok(copied[0]===first,'Roll copy from history');
    click('artistRollApply');await flush();
    ok(writes.at(-1).positive===initial+', '+first&&$('positive').value===draft.positive&&draft.negative==='keep negative','Roll append persists via normal draft path');
    click('artistRollUndo');await flush();ok(writes.at(-1).positive===initial,'Roll undo restores exact weighted source');
    choose('artistRollMode','replace');click('artistRollApply');await flush();
    ok(writes.at(-1).positive==='1.4::sky::, clouds, '+first,'Roll replace preserves weighted non-style tags');
    click('artistRollUndo');await flush();ok(writes.at(-1).positive===initial,'Roll replacement undo persists');
    click('artistRollAI');await settle();
    const card=chatReferenceDrafts.get(key)?.at(-1);
    ok(card?.purpose==='style'&&card.prompt.positive===first&&!card.prompt.negative&&$('aiReferenceCards').textContent.includes(first),
      'Roll adds actual style reference card to active conversation, no AI call');
    choose('artistRollSource','all');choose('artistRollCount','5');section('all');click('artistRollDraw');
    ok($('artistRollSources').children.length===6&&rolled().includes('omitted')&&rolled().includes('forest'),'Roll five distinct slots plus lock, all sections');
    const colors=[...$('artistRollSources').children].map(node=>getComputedStyle(node).getPropertyValue('--slot-color'));
    ok(colors[0]&&colors[0]===colors[5],'Roll slot palette cycles after the fifth slot');
    for(const concise of [false,true]){
      bindConciseMode(concise);
      for(const id of ['artistPanel','artistRollToggle','artistRollPanel','artistRollSources','artistRollText','artistRollRange','artistList'])fit($(id),id);
      fit(mark('a','lock'),'lock');fit(mark('a','exclude'),'exclude');
      for(const row of panel.querySelectorAll('.artist-roll-row'))fit(row,'actions');
      ok(document.documentElement.scrollWidth<=innerWidth,'Roll zero page overflow '+concise);
    }
    click('artistRollPrevious');click('artistRollPrevious');click('artistRollSave');await settle();
    ok(saved.length===1&&saved[0].text===first&&saved[0].source_restricted&&saved[0].category==='v5_artist'&&
      artistStyles[0].id==='new-roll'&&$('artistList').querySelector('[data-id="new-roll"]'),'Roll one-click local favorite uses save API and refreshes collection');
    choose('artistRollCount','1');choose('artistRollWeight','keep');
    for(let i=0;i<31;i++)click('artistRollDraw');
    ok($('artistRollSources').children.length===2&&$('artistRollPosition').textContent==='30 / 30'&&$('artistRollNext').disabled,'Roll one plus lock and 30-draw cap');
    for(let i=0;i<29;i++)click('artistRollPrevious');
    ok($('artistRollPosition').textContent==='1 / 30'&&$('artistRollPrevious').disabled,'Roll reaches oldest retained history entry');
    toggle.click();ok(panel.hidden&&!mark('a','lock'),'Roll collapse removes card controls');
  }finally{
    chatReferenceDrafts.delete(key);
    ({api,draft,artistStyles,artistCategories,artistSection,chatConversations,copyText}=before);
    artistRollHistory.length=0;artistRollMarks.clear();artistRollIndex=-1;artistRollUndo=null;
    closeArtistPanel();bindArtistRoll();renderArtistStyles();bindConciseMode(before.conciseModeEnabled);
    renderAIReferenceCards();showLeftPanel(before.chatLeftTab);renderDraft();
  }
}

function testStageBackdrops(ok,group,geometry){
  const stages=[$('imageStage'),$('theaterImageStage'),$('previewViewport'),$('imageCompareDialog')];
  const surfaces=[...stages.slice(0,3),...$('imageCompareDialog').querySelectorAll('.compare-pane')];
  const storage='stage_backdrop_mode_v1',before=stages[0].dataset.stageBackdrop;
  const bounds=()=>JSON.stringify(geometry.map(node=>node.getBoundingClientRect()));
  const initial=bounds(),buttons=[...group.children];
  ok(buttons.map(b=>b.dataset.backdrop).join()==='checker,white,black,soft'&&
     group.clientWidth>0&&group.scrollWidth<=group.clientWidth&&buttons.every(b=>b.title&&b.offsetWidth&&!b.disabled),
     group.id+' four named swatches fit and remain enabled');
  const colors={white:'rgb(255, 255, 255)',black:'rgb(0, 0, 0)',soft:'rgb(200, 201, 205)'};
  for(const button of buttons){
    const mode=button.dataset.backdrop;
    button.click();
    ok(stages.every(stage=>stage.dataset.stageBackdrop===mode)&&localStorage.getItem(storage)===mode&&
      [...document.querySelectorAll('.stage-backdrop-switch')].every(bar=>
        [...bar.children].every(b=>b.getAttribute('aria-pressed')===String(b.dataset.backdrop===mode))),
      group.id+' immediately syncs all backdrops, storage and selection '+mode);
    ok(surfaces.every(node=>{
      const style=getComputedStyle(node);
      return mode==='checker'?style.backgroundImage.includes('conic-gradient'):
        style.backgroundColor===colors[mode]&&style.backgroundImage==='none';
    })&&bounds()===initial,group.id+' exact fill with stable geometry '+mode);
  }
  if(group.id==='stageBackdropSwitch'){
    stages[0].dataset.stageBackdrop='black';bindStageBackdrops();
    ok(stages.every(stage=>stage.dataset.stageBackdrop==='soft'),'rebind restores persisted background');
  }
  group.querySelector('[data-backdrop="'+before+'"]').click();
}

async function testStageBGallery(ok,tick){
  const before={api,images,folders,batchSelecting,batchSelection,galleryCharacters,galleryHasMore,galleryTotal,
    galleryRangeAnchor,moveTargetIds,favoriteOnly,sort:$('theaterSort').value,direct:$('seamlessDirectDelete').checked};
  const dialog=$('galleryTheaterDialog'),grid=$('theaterGrid'),compare=$('imageCompareDialog');
  const button=(attr,key)=>$('theaterQuickFilters').querySelector('[data-'+attr+'="'+key+'"]');
  const ids=()=>theater.visible.map(row=>row.id).join();
  const tile=id=>grid.querySelector('[data-view-image="'+id+'"]');
  const key=(k,target=dialog)=>target.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));
  const fit=node=>node.clientWidth>0&&node.scrollWidth<=node.clientWidth+1;
  const date=new Date(),created=n=>new Date(date.getFullYear(),date.getMonth(),date.getDate()-n,12).getTime()/1000;
  const sample=document.createElement('canvas');sample.width=sample.height=32;
  sample.getContext('2d').fillRect(4,4,24,24);
  const png=sample.toDataURL();
  let reads=0,rows=[
    ['review-a',0,640,896],['review-b',0,896,640],['review-c',1,512,512],
    ['review-d',8],['review-e',9],['review-f',6]
  ].map(([id,days,width,height])=>({
    id,title:'审片 '+id,width,height,created:created(days),folder:id==='review-a'?'':'甲',
    favorite:id==='review-c',character_names:[],lineage:{generation:0}
  }));
  const deleted=[],stars=[];
  const remove=async ids=>{deleted.push(ids);rows=rows.filter(row=>!ids.includes(row.id));};
  try{
    folders=clone(folders);galleryHasMore=false;favoriteOnly=false;images=rows.slice();
    api={...api,artist_styles:null,
      gallery_snapshot:async()=>{reads++;return {images:clone(rows),folders,characters:[]};},
      image:async id=>({...rows.find(row=>row.id===id),image:png,snapshot:{
        composed_manga:id==='review-c',model:'test-model',steps:20,seed:0,
        positive:'sky, '+(id==='review-a'?'blue':'red'),negative:'noise',characters:[]
      }}),
      image_lineages:async()=>null,
      favorite:async(id,value)=>{stars.push([id,value]);rows.find(row=>row.id===id).favorite=value;},
      delete_images:remove,delete_image:async id=>remove([id])
    };
    $('theaterSort').value='library';$('seamlessDirectDelete').checked=true;
    await openTheater();
    ok(fit(dialog)&&fit($('theaterQuickFilters'))&&[...dialog.querySelectorAll('.theater-actions:not([hidden])')].every(fit),'Stage B theater bars fit');
    await checkStudioLocales(ok,[dialog,$('theaterQuickFilters')],[$('theaterGroupByDate'),$('theaterCullToggle'),
      $('theaterMangaBtn'),$('theaterCompareBtn'),button('filter','week'),button('orientation','portrait')]);
    ok([...grid.querySelectorAll('.theater-card,.theater-card *')].every(el=>getComputedStyle(el).backdropFilter==='none'),
      'no backdrop filters on scrolling theater tiles or their controls');
    for(const [filter,expected] of [['today','review-a,review-b'],['week','review-a,review-b,review-c,review-f'],
      ['favorite','review-c'],['uncategorized','review-a']]){
      button('filter',filter).click();ok(ids()===expected,'Stage B local filter '+filter);
    }
    button('orientation','landscape').click();
    ok(!ids()&&$('theaterCompareBtn').disabled,'Stage B combine status and orientation');
    button('filter','all').click();
    for(const [shape,expected] of [['landscape','review-b'],['portrait','review-a'],['square','review-c']]){
      button('orientation',shape).click();ok(ids()===expected,'Stage B orientation '+shape);
    }
    button('orientation','all').click();$('theaterGroupByDate').click();
    const heads=[...grid.querySelectorAll('.theater-date-header')];
    ok(heads[0].textContent.includes('今天 · 2 张')&&heads[1].textContent.includes('昨天')&&heads.at(-1).textContent.includes('更早')&&
      grid.querySelectorAll('.theater-card').length===6&&reads===1,'Stage B date headers need no new snapshot; missing sizes included in all');
    heads[0].querySelector('button').click();
    ok([...theater.chosen].join()==='review-a,review-b'&&!$('theaterCompareBtn').disabled,'Stage B select one date group');
    $('theaterSelect').click();$('theaterGroupByDate').click();$('theaterCullToggle').click();
    ok(!$('theaterCullBar').hidden&&fit($('theaterCullBar'))&&tile('review-a').hasAttribute('aria-current'),'Stage B culling starts with focus');
    $('theaterSearch').focus();
    ok(key('x',$('theaterSearch'))&&key('ArrowRight',$('theaterSearch'))&&!theater.rejected.size&&theater.cursor===0,'Stage B native search keys');
    tile('review-a').focus();
    key('ArrowRight');key('f');await tick();
    ok(stars.length===1&&stars[0].join()==='review-b,true'&&tile('review-b').nextElementSibling.textContent==='★','Stage B F toggles focused star');
    key('m');
    ok($('moveDialog').open&&moveTargetIds.join()==='review-b','Stage B M targets only focused card');
    $('moveDialog').close();await tick();
    key('ArrowLeft');key('x');
    ok(tile('review-a').parentElement.querySelector('.theater-reject').offsetWidth>0&&$('theaterCullCount').textContent==='已标废 1 张','Stage B X shows reject badge');
    key('x');
    for(const id of ['review-d','review-e']){tile(id).click();key('x');}
    const clean=$('theaterCullDelete');
    ok(clean.textContent==='清理 2 张废片'&&!theater.rejected.has('review-a'),'Stage B undo mark and collect rejects');
    button('filter','today').click();
    ok(clean.disabled&&$('theaterCullCount').textContent.includes('筛选外另 2 张不清理'),'Stage B hidden marks protected');
    button('filter','all').click();
    const previousWidth=clean.offsetWidth;
    clean.click();await tick();
    ok(!deleted.length&&clean.classList.contains('is-armed')&&clean.offsetWidth===previousWidth,'Stage B cleanup ignores direct-delete preference and arms in place');
    clean.click();await tick();
    ok(deleted[0].join()==='review-d,review-e'&&clean.disabled&&theater.visible.length===4,'Stage B only confirmed rejects deleted');
    await $('theaterCompareBtn').onclick();
    ok(compare.open&&compare.querySelector('.compare-info strong').textContent.includes('review-a'),'Stage B current vs next');
    $('compareClose').click();await tick();
    $('theaterSelect').click();tile('review-a').click();
    ok($('theaterCompareBtn').disabled,'Stage B comparison requires two explicit picks');
    tile('review-b').click();await $('theaterCompareBtn').onclick();
    const [left,right]=compare.querySelectorAll('.compare-info'),panes=[...compare.querySelectorAll('.compare-pane')];
    testStageBackdrops(ok,$('compareBackdropSwitch'),[...panes,...panes.map(p=>p.firstElementChild)]);
    ok(compare.open&&fit(compare)&&fit(left)&&fit(right)&&left.textContent.includes('640 × 896')&&
      left.textContent.includes('test-model')&&left.textContent.includes('步数 20')&&left.textContent.includes('Seed 0')&&
      left.querySelector('mark').textContent==='blue'&&right.querySelector('mark').textContent==='red'&&
      left.querySelectorAll('mark').length===1,'Stage B A/B parameters and per-tag differences');
    await checkStudioLocales(ok,[compare,left,right],[$('compareHeading'),$('compareStatus'),$('compareKeepLeft'),$('compareStarRight')]);
    const transforms=()=>panes.map(node=>node.firstElementChild.style.transform);
    const fitValue=transforms()[0];$('compareActual').click();
    ok(transforms().every(value=>value.includes('scale(1)')),'Stage B native pixel reset');
    $('compareFit').click();
    const pane=panes[0],rect=pane.getBoundingClientRect(),center={clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2};
    pane.dispatchEvent(new WheelEvent('wheel',{...center,deltaY:-100,cancelable:true}));
    const afterZoom=transforms();
    ok(afterZoom[0]!==fitValue&&afterZoom[0]===afterZoom[1],'Stage B synchronized wheel zoom');
    pane.dispatchEvent(new PointerEvent('pointerdown',center));
    pane.dispatchEvent(new PointerEvent('pointermove',{clientX:center.clientX+20,clientY:center.clientY+20}));
    pane.dispatchEvent(new PointerEvent('pointerup'));
    const afterPan=transforms();
    ok(afterPan[0]!==afterZoom[0]&&afterPan[0]===afterPan[1],'Stage B synchronized drag pan');
    await $('compareStarLeft').onclick();
    ok(stars[1].join()==='review-a,true'&&$('compareStarLeft').disabled,'Stage B star left without toggling away a favorite');
    $('compareKeepLeft').click();await tick();
    ok(deleted.length===1&&compare.open&&$('compareKeepLeft').classList.contains('is-armed'),'Stage B keep-left requires explicit second press');
    $('compareKeepLeft').click();await tick();
    ok(!compare.open&&deleted[1].join()==='review-b'&&tile('review-a')&&!tile('review-b'),'Stage B exact opposite image deleted');
    for(let n=0;n<96;n++)rows.push({...rows[0],id:'review-extra-'+n,created:created(12)});
    await refreshTheater();$('theaterGroupByDate').click();grid.scrollTop=grid.scrollHeight;grid.onscroll();
    ok(grid.querySelectorAll('.theater-card').length===99&&tile('review-extra-95'),'Stage B date headers never count toward 96-card paging');
    $('theaterBack').click();await tick();
    batchSelecting=true;batchSelection=new Set(['review-a']);syncGalleryControls();
    ok($('batchCompareBtn').disabled,'Stage B one selection disables batch comparison');
    batchSelection.add('review-c');syncGalleryControls();
    ok(!$('batchCompareBtn').disabled&&fit($('batchBar')),'Stage B two selections enable batch comparison');
    await $('batchCompareBtn').onclick();
    ok(compare.open&&compare.textContent.includes('review-c'),'Stage B batch comparison route');
    ok(right.querySelector('.compare-meta').textContent==='512 × 512 · 本地漫画拼页'&&
      right.querySelector('.compare-prompts').textContent==='无提示词','Stage B no generated defaults on locally composed pages');
  }finally{
    compare.close();dialog.close();$('moveDialog').close();await tick();
    invalidateGalleryImages(['review-a','review-b','review-c']);
    ({api,images,folders,batchSelecting,batchSelection,galleryCharacters,galleryHasMore,galleryTotal,
      galleryRangeAnchor,moveTargetIds,favoriteOnly}=before);
    $('theaterSort').value=before.sort;$('seamlessDirectDelete').checked=before.direct;
    renderFolders();syncGalleryChecks();syncGalleryControls();
  }
}

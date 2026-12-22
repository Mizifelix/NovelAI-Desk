'use strict';
// 素材只在本次工作台会话中保留。图库例图用 ID，直到保存封面才读取原图。
const artistRollMarks=new Map(),artistRollHistory=[],artistRollOwn=new Map();
let artistRollIndex=-1,artistRollUndo=null;
let artistRollGalleryRequest=0,artistRollLocalId=0,artistRollDrag;
const artistRollWrites=new Map();
let artistRollSyncTimer,artistRollPrefTimer;

// 历史中保留消息模板；只翻译模板和嵌套消息，绝不把用户名称或提示词当成词典键。
function artistRollMessage(message){
  if(!Array.isArray(message))return DeskI18n.translate(message);
  const [key,...args]=message;
  return DeskI18n.translate(key).replace(/\{(\d+)\}/g,(_,i)=>Array.isArray(args[i])?artistRollMessage(args[i]):args[i]);
}
function artistRollName(title){
  return title||['图库图片'];
}
function renderArtistRollDiff(diff){
  diff.firstElementChild.textContent=diff.messages.map(artistRollMessage).join(' · ');
}
function showArtistRollDiff(message,receipt){
  const diff=$('artistRollDiff');
  const roll=artistRollHistory[artistRollIndex];
  if(roll)roll.summary=message;
  diff.hidden=!message&&!receipt;
  diff.messages=[message,receipt].filter(Boolean);
  renderArtistRollDiff(diff);
  $('artistRollResetAll').hidden=artistRollIndex<0;
}
function pulseArtistRoll(node){
  node.classList.add('is-changed');
  setTimeout(()=>node.classList.remove('is-changed'),1100);
}
function artistRollText(item){
  return (item.prompt_data?item.prompt_data.positive:item.text).trim();
}
function artistRollLibrarySource(item){
  return {id:item.id,title:artistLabel(item),thumb:item.thumb,raw:artistRollText(item),restricted:item.source_restricted};
}
function setArtistRollOpen(open){
  if(open)closeArtistPreview();
  $('artistRollPanel').hidden=!open;
  $('artistRollToggle').setAttribute('aria-expanded',String(open));
  renderArtistResults();
}
function syncArtistRollMarks(){
  syncArtistRollCategories();
  const available=new Set(artistStyles.filter(artistRollText).map(item=>item.id));
  for(const id of artistRollMarks.keys())if(!available.has(id))artistRollMarks.delete(id);
  const locks=[...artistRollMarks.values()].filter(mark=>mark==='lock').length;
  const own=[...artistRollOwn.values()].filter(item=>item.required&&artistRollImageText(item)).length;
  const excluded=artistRollMarks.size-locks;
  $('artistRollStatus').textContent='另加必出 '+(locks+own)+' · 本次排除 '+excluded;
  $('artistRollClearRequired').hidden=!locks&&![...artistRollOwn.values()].some(item=>item.required);
  $('artistRollClearExcluded').hidden=!excluded;
}
function clearArtistRollMarks(kind){
  for(const [id,mark] of artistRollMarks)if(mark===kind)artistRollMarks.delete(id);
  for(const button of $('artistList').querySelectorAll('[data-mark="'+kind+'"][aria-pressed="true"]'))
    button.setAttribute('aria-pressed','false');
  if(kind==='lock'){
    for(const item of artistRollOwn.values())item.required=false;
    renderArtistRollOwn();
  }else syncArtistRollMarks();
}

function artistRollImageText(item){
  return $('artistRollExtractMode').value==='full'?item.positive:item.style_text;
}
function artistRollGalleryItem(item){
  return {...item,id:'gallery:'+item.id,name:item.title,cover:{kind:'gallery',id:item.id}};
}
function renderArtistRollOwn(added){
  const list=$('artistRollOwnList');
  const recent=new Set([...list.querySelectorAll('.is-changed')].map(chip=>chip.dataset.ownId));
  $('artistRollClearOwn').hidden=!artistRollOwn.size;
  list.replaceChildren();
  for(const item of artistRollOwn.values()){
    const chip=document.createElement('div');
    chip.dataset.ownId=item.id;
    chip.innerHTML='<img draggable="false" alt=""><span></span><button type="button" data-own-lock></button>'+
      '<button type="button" data-own-remove title="移出素材池">×</button>';
    if(item.thumb)chip.querySelector('img').src=item.thumb;
    const text=artistRollImageText(item);
    const name=item.name||DeskI18n.translate('图库图片');
    chip.title=name+'\n'+(text||'无独立画风词，请切到「整段正面词」');
    chip.querySelector('span').textContent=text?name:'仅整段 · '+name;
    const lock=chip.querySelector('[data-own-lock]');
    lock.textContent=item.required?'🔒 必出':'参与随机';
    lock.title=item.required?'改为参与随机':'每次抽取都包含这张图';
    lock.setAttribute('aria-pressed',String(item.required));
    if(item.id===added||recent.has(item.id))pulseArtistRoll(chip);
    list.append(chip);
  }
  for(const button of $('artistRollGalleryGrid').querySelectorAll('[data-roll-image]'))
    button.setAttribute('aria-pressed',String(artistRollOwn.has(button.dataset.rollImage)));
  syncArtistRollMarks();
}
function addArtistRollImage(item){
  if(!item.positive.trim())throw new Error('这张图里没有可用的正面提示词');
  const present=artistRollOwn.has(item.id);
  artistRollOwn.set(item.id,{...item,required:true});
  renderArtistRollOwn(item.id);
  showArtistRollDiff([present?'素材池已设必出：{0}（共 {1} 张）':'已加入素材池：{0}（共 {1} 张）',
    artistRollName(item.name),artistRollOwn.size]);
  if(!artistRollImageText(item))toast('未找到独立画风词，切到「整段正面词」即可使用');
}
async function addArtistRollGalleryImage(id){
  const [item]=await api.gallery_roll_candidates(false,'id:'+id,1);
  if(!item)throw new Error('这张图库图没有可用的正面提示词');
  addArtistRollImage(artistRollGalleryItem(item));
}
async function openArtistRollWithCurrent(){
  if(!selected||selected.missing)return toast('请先在右侧选择有原图的图库图片',true);
  showArtistPanel(false);
  setArtistRollOpen(true);
  $('artistRollPanel').scrollTop=0;
  try{await addArtistRollGalleryImage(selected.id);}
  catch(error){toast(error.message,true);}
}
async function importArtistRollFiles(files){
  for(const file of files){
    if(file.size>50*1024*1024)throw new Error('混搭图片不能超过 50 MB');
    const {name,positive,style_text,thumb,image_data}=await api.read_local_image_style(file.name,await readDroppedFile(file));
    addArtistRollImage({id:'local:'+(++artistRollLocalId),name,positive,style_text,thumb,cover:{kind:'bytes',data:image_data}});
  }
}
async function loadArtistRollGallery(){
  const request=++artistRollGalleryRequest,grid=$('artistRollGalleryGrid');
  grid.textContent='正在读取本地图库…';
  const favorite=$('artistRollGalleryScope').value==='fav',query=$('artistRollGallerySearch').value.trim();
  const images=await api.gallery_roll_candidates(favorite,query,60);
  if(request!==artistRollGalleryRequest)return;
  grid.replaceChildren();
  if(!images.length)grid.textContent='没有带正面词的图片，试试全部图库或换个关键词。';
  for(const item of images.map(artistRollGalleryItem)){
    const button=document.createElement('button');
    button.type='button';button.dataset.rollImage=item.id;
    button.setAttribute('aria-pressed',String(artistRollOwn.has(item.id)));
    button.title=item.style_text||'无独立画风词，可用整段正面词';
    button.innerHTML='<img draggable="false" alt=""><span></span>';
    if(item.thumb)button.querySelector('img').src=item.thumb;
    const label=button.querySelector('span');
    if(!item.name)label.dataset.untitled=item.favorite?'★ ':'';
    label.textContent=(item.favorite?'★ ':'')+(item.name||DeskI18n.translate('图库图片'));
    button.onclick=()=>{
      if(artistRollOwn.delete(item.id)){
        renderArtistRollOwn();
        showArtistRollDiff(['已移出素材池：{0}',artistRollName(item.name)]);
      }
      else addArtistRollImage(item);
    };
    grid.append(button);
  }
}
function rememberArtistRollDrag(event){
  // 路经 AI 侧栏时 galleryDrag 可能先被清空，保留起拖时的选区并在投递时复核。
  artistRollDrag=galleryDrag?.moveIds;
  if(event.target===$('mainImage')&&!event.defaultPrevented&&selected?.id)artistRollDrag=[selected.id];
}
function endArtistRollDrag(){
  artistRollDrag=null;
  $('artistRollPanel').classList.remove('is-dragover');
}
function bindArtistRollImages(panel){
  const showError=error=>toast(error.message,true);
  $('artistRollAddCurrent').onclick=openArtistRollWithCurrent;
  $('artistRollImportFile').onclick=()=>$('artistRollLocalFile').click();
  $('artistRollLocalFile').onchange=event=>{
    const files=[...event.target.files];event.target.value='';
    return importArtistRollFiles(files).catch(showError);
  };
  $('artistRollClearOwn').onclick=()=>{artistRollOwn.clear();renderArtistRollOwn();showArtistRollDiff('已清空素材池');};
  $('artistRollOwnList').onclick=event=>{
    const button=event.target.closest('button');if(!button)return;
    const id=button.closest('[data-own-id]').dataset.ownId,item=artistRollOwn.get(id);
    if(button.hasAttribute('data-own-remove')){
      artistRollOwn.delete(id);
      showArtistRollDiff(['已移出素材池：{0}',artistRollName(item.name)]);
    }else{
      item.required=!item.required;
      showArtistRollDiff([item.required?'素材池：{0} 已设为必出':'素材池：{0} 改为参与随机',artistRollName(item.name)]);
    }
    renderArtistRollOwn();
  };
  const load=()=>loadArtistRollGallery().catch(showError);
  $('artistRollPickGallery').onclick=()=>{
    const picker=$('artistRollGalleryPicker');
    picker.hidden=!picker.hidden;
    $('artistRollPickGallery').setAttribute('aria-expanded',String(!picker.hidden));
    if(!picker.hidden)return load();
  };
  $('artistRollGalleryScope').onchange=load;
  $('artistRollGallerySearch').oninput=load;
  document.addEventListener('dragstart',rememberArtistRollDrag);
  document.addEventListener('dragend',endArtistRollDrag,true);
  const kind=event=>[GALLERY_DRAG_MIME,'Files'].find(type=>event.dataTransfer.types.includes(type));
  panel.ondragover=panel.ondragenter=event=>{
    if(!kind(event))return;
    event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='copy';
    $('imageStage').classList.remove('dragover');panel.classList.add('is-dragover');
  };
  panel.ondragleave=event=>{
    if(!panel.contains(event.relatedTarget))panel.classList.remove('is-dragover');
  };
  panel.ondrop=async event=>{
    const type=kind(event);if(!type)return;
    event.preventDefault();event.stopPropagation();
    const ids=artistRollDrag;
    endArtistRollDrag();$('imageStage').classList.remove('dragover');
    try{
      if(type==='Files')return await importArtistRollFiles([...event.dataTransfer.files]);
      if(galleryDrag){clearGalleryDrag();galleryIgnoreClickUntil=performance.now()+300;}
      if(!ids||event.dataTransfer.getData(type)!==galleryDragData(ids))throw new Error('图片已变化，请重新拖入');
      for(const id of ids)await addArtistRollGalleryImage(id);
    }catch(error){showError(error);}
  };
}
function addArtistRollControls(card,item){
  const row=document.createElement('div');
  row.className='artist-roll-marks';
  for(const [mark,label,hint] of [['lock','🔒 必出','不受分区及抽取组数限制'],['exclude','排除','仅跳过下一抽'],
    ['append_slot','＋ 入槽','直接加入当前混搭，保留已调好的槽位']]){
    const button=document.createElement('button');
    button.type='button';button.textContent=label;button.dataset.mark=mark;
    button.disabled=!artistRollText(item);
    button.title=button.disabled?'这条收藏没有画面正面词':hint;
    if(mark!=='append_slot')button.setAttribute('aria-pressed',String(artistRollMarks.get(item.id)===mark));
    row.append(button);
  }
  row.onclick=event=>{
    const mark=event.target.dataset.mark;
    if(!mark||mark==='append_slot')return;
    if(artistRollMarks.get(item.id)===mark)artistRollMarks.delete(item.id);
    else artistRollMarks.set(item.id,mark);
    for(const b of row.querySelectorAll('[aria-pressed]'))b.setAttribute('aria-pressed',String(artistRollMarks.get(item.id)===b.dataset.mark));
    syncArtistRollMarks();
  };
  card.querySelector('.artist-thumb').after(row);
}

function artistRollRange(){
  const min=$('artistRollMin'),max=$('artistRollMax');
  if(!min.checkValidity()||!max.checkValidity()||min.valueAsNumber>max.valueAsNumber)
    throw new Error('请按 0.05 步进填写权重，最小值不能高于最大值');
  return [min,max].map(input=>Math.round(input.valueAsNumber*20));
}
function artistRollPool(gallery){
  const source=$('artistRollSource').value;
  const required=[],pool=[];
  for(const item of artistStyles){
    const mark=artistRollMarks.get(item.id),candidate=artistRollLibrarySource(item);
    if(mark==='exclude'||!candidate.raw)continue;
    if(mark!=='lock'&&(
      source==='own'||(source==='section'&&artistSection!=='all'&&item.category!==artistSection)||
      (source==='artist'&&item.category!=='v5_artist')||
      (source==='favorites'&&item.category!=='my_favorites')))continue;
    (mark==='lock'?required:pool).push(candidate);
  }
  const images=new Map(artistRollOwn);
  for(const image of gallery.map(artistRollGalleryItem))if(!images.has(image.id))images.set(image.id,image);
  for(const item of images.values()){
    if(source==='favorites'&&!item.required)continue;
    const raw=artistRollImageText(item);
    if(!raw)continue;
    (item.required?required:pool).push({id:item.id,title:item.name,thumb:item.thumb,raw,cover:item.cover});
  }
  return {required,pool};
}
function tieredArtistWeight(i,count){
  const tiers=count===2?[1.25,.70]:count===3?[1.25,.75,.50]:[1.25,.80,.60,.45,.35];
  return tiers[Math.min(i,tiers.length-1)];
}
function randomArtistWeight([low,high]){
  return (low+Math.floor(Math.random()*(high-low+1)))/20;
}
function setArtistRollTerms(slot,raw){
  slot.raw=raw;
  const tags=splitSendFilterKeywords(raw);
  const weights=new Set(tags.map(tag=>tag.match(/^[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?=::)/)?.[0]||'1'));
  slot.weights=[...weights];
  const outer=scanSendTags(raw).pairs.get(0);
  slot.outer=slot.keep&&outer?.kind==='weight'&&outer.after===raw.length?raw.slice(0,outer.content):'';
  // 保留每个叶词的外层引用；屏蔽同一权重组里的单词时，其余词仍共用原来的括号。
  slot.terms=tags.flatMap(tag=>{
    const leaves=sendTagLeaves(tag);
    if(tag===artistFusionTag)leaves[0].fusion=true;
    return leaves;
  });
}
function newArtistRollSlot(item,index,count){
  const mode=$('artistRollWeight').value,keep=mode==='keep';
  const slot={...item,locked:false,muted:false,keep,originalRaw:item.raw,excluded:new Set(),expanded:false};
  setArtistRollTerms(slot,item.raw);
  slot.initial=mode==='random'?randomArtistWeight(artistRollRange()):
    mode==='tiered'?tieredArtistWeight(index,count):slot.outer?parseFloat(slot.outer):1;
  slot.factor=keep?null:slot.initial;
  slot.startWeight=slot.initial;
  return slot;
}
function artistSlotValue(slot){
  return slot.factor??slot.initial;
}
function setArtistSlotWeight(slot,value){
  const factor=Math.max(.10,Math.min(3,Math.round((value+Number.EPSILON)*100)/100));
  slot.factor=slot.keep&&factor===slot.initial?null:factor;
}
function resetArtistSlotWeight(slot){
  slot.factor=slot.keep?null:slot.initial;
}
function artistWeightDelta(delta){
  return (delta>0?'+':delta<0?'−':'')+Math.abs(delta).toFixed(2);
}
function artistWeightStart(slot){
  return {value:artistSlotValue(slot),share:slot.share};
}
function changeArtistWeight(roll,slot,value,before=artistWeightStart(slot)){
  if(value===null)resetArtistSlotWeight(slot);
  else setArtistSlotWeight(slot,value);
  refreshArtistRoll(roll,new Set([slot]));
  const current=artistSlotValue(slot);
  showArtistRollDiff(['权重调整：{0} {1} → {2}（{3}，占比 {4}% → {5}%）',artistRollName(slot.title),
    before.value.toFixed(2),current.toFixed(2),artistWeightDelta(current-before.value),before.share,slot.share]);
}
function rebuildArtistRoll(roll){
  // 初抽保留锁定槽优先级，替换只让新槽捡取余词；手动移位后改按可见顺序。
  const seen=new Set();
  roll.fusion=$('artistRollAntiCollab').checked;
  let reassigned=false,fusionLeft=roll.fusion?0:2;
  for(const slot of roll.priority){
    slot.fusionSuffix='';
    const unique=slot.muted?[]:slot.terms.filter(({key,fusion},i)=>{
      if(slot.excluded.has(i))return false;
      // 开启时统一追加两份；关闭时保留收藏自带的独立融合词，不给它们套上槽位倍率。
      if(fusion){
        if(!fusionLeft)return false;
        fusionLeft--;
        slot.fusionSuffix=slot.fusionSuffix?artistFusionPair:artistFusionTag;
        return true;
      }
      if(seen.has(key))return false;
      seen.add(key);
      return true;
    });
    const body=unique.length&&unique.length===slot.terms.length?slot.raw:renderSendTags(unique);
    if(body!==slot.body)reassigned=true;
    slot.activeCount=unique.length;
    slot.body=body;
    slot.inner=slot.fusionSuffix?removeArtistFusion(body):slot.outer?body.slice(slot.outer.length,-2):body;
  }
  roll.restricted=roll.groups.some(group=>group.restricted);
  return reassigned;
}
function initialArtistPriority(groups){
  return [...groups].sort((a,b)=>Number(b.locked)-Number(a.locked));
}
function drawArtistRoll(gallery){
  const {required,pool}=artistRollPool(gallery);
  const current=artistRollHistory[artistRollIndex];
  const pinned=new Set(current?.groups.filter(group=>group.locked).map(group=>group.id));
  const picked=required.filter(item=>!pinned.has(item.id));
  const available=pool.filter(item=>!pinned.has(item.id));
  const count=Number($('artistRollCount').value)-pool.filter(item=>pinned.has(item.id)).length;
  for(let i=0;i<count&&available.length;i++)picked.push(...available.splice(Math.floor(Math.random()*available.length),1));
  const groups=picked.map((item,i)=>newArtistRollSlot(item,i,picked.length));
  current?.groups.forEach((group,index)=>{
    if(group.locked)groups.splice(index,0,{...group,startWeight:artistSlotValue(group),excluded:new Set(group.excluded)});
  });
  if(!groups.length)throw new Error('没有可抽取的正面词，请切换到「整段正面词」或更换范围');
  startArtistRoll(groups);
  clearArtistRollMarks('exclude');
}
function startArtistRoll(groups){
  // 每条历史独立记录初抽阵容和倍率。锁定带来的筛词、静音不带入还原结果。
  const initial=groups.map(slot=>({...slot,excluded:new Set(),muted:false,expanded:false}));
  const roll={groups,initial,priority:initialArtistPriority(groups)};
  artistRollHistory.push(roll);
  if(artistRollHistory.length>30)artistRollHistory.shift();
  showArtistRoll(artistRollHistory.length-1);
}
function resetArtistRoll(roll){
  const previous=roll.groups;
  roll.groups=roll.initial.map((original,i)=>{
    const slot={...original,excluded:new Set()};
    setArtistRollTerms(slot,slot.originalRaw);
    slot.text=previous[i]?.id===slot.id?previous[i].text:undefined;
    return slot;
  });
  roll.priority=initialArtistPriority(roll.groups);
  rebuildArtistRoll(roll);
  renderArtistRollSlots(roll);
  showArtistRollDiff('已还原这组：初抽顺序、权重和原词，全部启用');
}
function pickArtistRollSlot(roll,index,gallery){
  const {required,pool}=artistRollPool(gallery),groups=roll.groups;
  const ids=new Set(groups.map(group=>group.id));
  const available=[...required,...pool].filter(item=>!ids.has(item.id));
  if(!available.length)throw new Error('没有其他素材，请增加素材或扩大来源范围');
  const item=available[Math.floor(Math.random()*available.length)];
  placeArtistRollSlot(roll,index,item);
}
function appendArtistRollItem(item){
  const roll=artistRollHistory[artistRollIndex],source=artistRollLibrarySource(item);
  let index=0;
  if(!roll){
    startArtistRoll([newArtistRollSlot(source,0,1)]);
    pulseArtistRoll($('artistRollSources').firstElementChild);
    $('artistRollText').querySelector('[data-slot="0"]')?.classList.add('is-updated');
    showArtistRollDiff(['已加入第 1 槽：{0}（主画风）',source.title]);
  }else{
    index=roll.groups.findIndex(slot=>slot.id===item.id);
    if(index<0){
      index=roll.groups.length;
      placeArtistRollSlot(roll,index,source);
    }else{
      toast(artistRollMessage(['{0} 已在第 {1} 槽',source.title,index+1]));
      pulseArtistRoll($('artistRollSources').children[index]);
    }
  }
  $('artistRollSources').children[index].scrollIntoView({block:'center'});
}
function placeArtistRollSlot(roll,index,item){
  const groups=roll.groups;
  const previous=groups[index],slot=newArtistRollSlot(item,index,Math.max(groups.length,index+1));
  roll.priority=roll.priority.filter(other=>other!==groups[index]);
  roll.priority.push(slot);
  groups[index]=slot;
  rebuildArtistRoll(roll);
  renderArtistRollSlots(roll);
  pulseArtistRoll($('artistRollSources').children[index]);
  showArtistRollDiff(previous?
    ['更换画师：第 {0} 位 {1} → {2}（占比 {3}%）',index+1,artistRollName(previous.title),artistRollName(slot.title),slot.share]:
    ['追加第 {0} 槽：{1}（占比 {2}%）',index+1,artistRollName(slot.title),slot.share]);
}
function tuneArtistRoll(roll,action){
  const {groups}=roll;
  if(action==='locks'){
    const locked=!groups.every(slot=>slot.locked);
    for(const slot of groups)slot.locked=locked;
    showArtistRollDiff(locked?'已锁定全部槽位':'已解锁全部槽位');
    return refreshArtistRoll(roll,new Set(),false);
  }
  const active=groups.filter(slot=>!slot.locked&&!slot.muted);
  if(!active.length)return toast('请先解锁或启用至少一个槽位');
  const range=action==='shuffle'&&artistRollRange();
  const previous=active.map(slot=>slot.factor);
  const ratios=()=>active.map(slot=>artistSlotValue(slot).toFixed(2)).join(' / ');
  const before=ratios();
  active.forEach((slot,i)=>{
    switch(action){
      case 'tiered':slot.factor=tieredArtistWeight(i,active.length);break;
      case 'equal':slot.factor=1;break;
      case 'soft':slot.factor=.75;break;
      case 'reset':resetArtistSlotWeight(slot);break;
      case 'shuffle':slot.factor=randomArtistWeight(range);break;
      case 'down':case 'up':
        setArtistSlotWeight(slot,Math.round(artistSlotValue(slot)*(action==='down'?18:22))/20);break;
    }
  });
  const changed=new Set(active.filter((slot,i)=>previous[i]!==slot.factor));
  const labels={tiered:'主辅配比',equal:'均衡配比',soft:'柔和配比',reset:'权重归原',shuffle:'只洗权重',down:'缩放 ×0.9',up:'缩放 ×1.1'};
  showArtistRollDiff(['{0}：{1} → {2}（{3} 槽已更新）',[labels[action]],before,ratios(),changed.size]);
  refreshArtistRoll(roll,changed);
}
function artistRollPositionText(index){
  return '第 '+(index+1)+' 位'+(index===0?'（主画风）':'');
}
function moveArtistRollSlot(roll,from,to){
  const {groups}=roll;
  if(from===to||to<0||to>=groups.length)return;
  groups.splice(to,0,...groups.splice(from,1));
  roll.priority=[...groups];
  const reassigned=rebuildArtistRoll(roll);
  renderArtistRollSlots(roll,new Set(groups.slice(Math.min(from,to),Math.max(from,to)+1)));
  showArtistRollDiff(['顺序调整：{0} 第 {1} 位 → {2}',artistRollName(groups[to].title),from+1,[artistRollPositionText(to)]],
    reassigned?'去重已重算':'');
  const card=$('artistRollSources').children[to];
  pulseArtistRoll(card);
  card.querySelector('.roll-handle').focus({preventScroll:true});
  card.scrollIntoView({block:'nearest'});
}
function editArtistRollSlot(roll,index,action,shift){
  const {groups}=roll,slot=groups[index];
  const card=$('artistRollSources').children[index];
  switch(action){
    case 'up':case 'down':return moveArtistRollSlot(roll,index,index+(action==='up'?-1:1));
    case 'remove':
      groups.splice(index,1);
      roll.priority.splice(roll.priority.indexOf(slot),1);
      if(!groups.length){
        artistRollHistory.splice(artistRollIndex,1);
        showArtistRoll(Math.min(artistRollIndex,artistRollHistory.length-1));
        return showArtistRollDiff(['已移除本组最后一槽：{0}',artistRollName(slot.title)]);
      }
      rebuildArtistRoll(roll);
      showArtistRollDiff(['已移除第 {0} 槽：{1}（剩余 {2} 槽）',index+1,artistRollName(slot.title),groups.length]);
      return renderArtistRollSlots(roll,new Set(groups.slice(index)));
    case 'lock':
      slot.locked=!slot.locked;
      showArtistRollDiff([slot.locked?'已锁定：{0}':'已解锁：{0}',artistRollName(slot.title)]);
      return refreshArtistRoll(roll,new Set(),false);
    case 'mute':{
      const before=slot.share;
      slot.muted=!slot.muted;
      rebuildArtistRoll(roll);
      refreshArtistRoll(roll,new Set([slot]));
      return showArtistRollDiff([slot.muted?'已暂停：{0}（原 {1}% → {2}%）':'已启用：{0}（原 {1}% → {2}%）',
        artistRollName(slot.title),before,slot.share],groups.length>1?'其余槽位占比已重算':'');
    }
    case 'tags':
      slot.expanded=!slot.expanded;
      return renderArtistRollDrawer(card,slot);
    case 'restore':return updateArtistRollTerms(roll,index,slot.originalRaw);
    case 'minus':case 'plus':
      return changeArtistWeight(roll,slot,artistSlotValue(slot)+(action==='plus'?1:-1)*(shift?0.20:0.05));
  }
}
function showArtistTermChange(roll,slot,detail){
  rebuildArtistRoll(roll);
  refreshArtistRoll(roll,new Set([slot]));
  showArtistRollDiff(['词条微调：{0} {1}（当前 {2}/{3} 词生效）',artistRollName(slot.title),detail,slot.activeCount,slot.terms.length]);
}
function updateArtistRollTerms(roll,index,raw){
  const slot=roll.groups[index],before=slot.terms;
  setArtistRollTerms(slot,raw);
  slot.excluded.clear();
  renderArtistRollDrawer($('artistRollSources').children[index],slot);
  const first=before.findIndex((term,i)=>term.raw!==slot.terms[i]?.raw);
  const i=first===-1?before.length:first;
  const change=before[i]||slot.terms[i]?['编辑「{0}」→「{1}」',before[i]?.raw||['空'],slot.terms[i]?.raw||['空']]:['编辑权重或分组'];
  showArtistTermChange(roll,slot,raw===slot.originalRaw?['恢复原词']:change);
}
function renderArtistRollDrawer(card,slot){
  const drawer=card.querySelector('.roll-drawer');
  card.querySelector('[data-slot-action="tags"]').setAttribute('aria-expanded',String(slot.expanded));
  drawer.hidden=!slot.expanded;
  if(!slot.expanded)return;
  drawer.querySelector('.roll-tag-input').value=slot.raw;
  const tags=drawer.querySelector('.roll-tags');
  tags.replaceChildren();
  slot.terms.forEach((term,index)=>{
    const button=document.createElement('button');
    button.type='button';button.dataset.tag=index;
    button.textContent=term.raw;
    button.title=renderSendTags([term]);
    button.setAttribute('aria-pressed',String(!slot.excluded.has(index)));
    tags.append(button);
  });
}
function showArtistRoll(index){
  endArtistScrub();
  artistRollIndex=index;
  const roll=artistRollHistory[index];
  $('artistRollPrevious').disabled=index<=0;
  $('artistRollNext').disabled=index>=artistRollHistory.length-1;
  $('artistRollPosition').textContent=(index+1)+' / '+artistRollHistory.length;
  $('artistRollResult').hidden=!roll;
  (roll?$('artistRollText'):$('artistRollResult')).before($('artistRollDiff'));
  showArtistRollDiff(roll?.summary);
  $('artistRollSaveName').value='';
  clearTimeout(artistRollSyncTimer);
  if(roll){
    rebuildArtistRoll(roll);
    renderArtistRollSlots(roll);
  }
  else{
    $('artistRollText').textContent='';
    $('artistRollBalance').replaceChildren();
    $('artistRollSources').replaceChildren();
  }
}
function renderArtistRollSlots(roll,changed){
  endArtistScrub();
  const sources=$('artistRollSources');
  sources.replaceChildren();
  for(const [i,slot] of roll.groups.entries()){
    const card=document.createElement('div');
    bindArtistRollLink(card,i);
    card.innerHTML=
      '<div class="roll-source" draggable="true"><button type="button" class="roll-handle" draggable="true" title="拖动排序，或按 ↑ ↓ 移动" aria-label="移动槽位">⋮⋮</button>'+
        '<em class="roll-index'+(i===0?' is-lead':'')+'" title="'+artistRollPositionText(i)+'">#'+(i+1)+'</em>'+
        '<span></span><b></b><output class="roll-share" aria-label="权重占比"></output></div>'+
      '<div class="roll-meter"><i></i></div>'+
      '<div class="roll-controls">'+
        '<button type="button" data-slot-action="minus" title="−0.05 · Shift −0.20">−</button>'+
        '<small class="roll-weight" tabindex="0" role="button" aria-label="输入权重，双击归原"></small>'+
        '<button type="button" data-slot-action="plus" title="+0.05 · Shift +0.20">+</button>'+
        '<div class="roll-track"><input type="range" class="roll-slider" min="0.10" max="2.50" step="0.05" aria-label="槽位权重">'+
          '<output class="roll-scrub-tip" hidden></output></div></div>'+
      '<div class="roll-actions">'+
        '<button type="button" data-slot-action="up" title="上移">↑</button>'+
        '<button type="button" data-slot-action="down" title="下移">↓</button>'+
        '<button type="button" data-slot-action="lock" title="锁定此槽，下次抽取时保留">🔒</button>'+
        '<button type="button" data-slot-action="mute" title="暂停此槽">👁</button>'+
        '<button type="button" data-slot-action="reroll" title="只重抽这一槽">🎲</button>'+
        '<button type="button" data-slot-action="tags" title="调整词条">✎</button>'+
        '<button type="button" data-slot-action="remove" title="移除此槽">×</button></div>'+
      '<div class="roll-deltas"></div>'+
      '<div class="roll-drawer" hidden><div class="roll-tags" translate="no"></div><div class="roll-tag-edit">'+
        '<input class="roll-tag-input" aria-label="编辑槽内词条" placeholder="逗号分隔，回车生效">'+
        '<button type="button" data-slot-action="restore">↺ 恢复原词</button></div></div>';
    if(slot.thumb){
      const img=document.createElement('img');img.alt='';img.src=slot.thumb;img.draggable=false;
      card.querySelector('.roll-index').after(img);
    }
    card.querySelector('span').textContent=slot.title||DeskI18n.translate('图库图片');
    card.querySelector('b').textContent=slot.cover?'我的图':'画师库';
    card.querySelector('[data-slot-action="up"]').disabled=i===0;
    card.querySelector('[data-slot-action="down"]').disabled=i===roll.groups.length-1;
    bindArtistSlider(card,roll,slot);
    renderArtistRollDrawer(card,slot);
    sources.append(card);
  }
  refreshArtistRoll(roll,changed);
}
function artistRollShares(groups){
  // 用最大余数分配取整差，三个均衡槽也恰好加到 100%。
  const values=groups.map(slot=>slot.body?Math.abs(artistSlotValue(slot)):0);
  const sum=values.reduce((a,b)=>a+b,0);
  if(!sum)return values;
  const exact=values.map(value=>value*100/sum),shares=exact.map(Math.floor);
  const rest=100-shares.reduce((a,b)=>a+b,0);
  const indices=Array.from(groups.keys()).sort((a,b)=>(exact[b]-shares[b])-(exact[a]-shares[a]));
  for(const i of indices.slice(0,rest))shares[i]++;
  return shares;
}
function artistRollBadge(badge,slot){
  const value=artistSlotValue(slot).toFixed(2);
  badge.title='倍率 '+value+' · 原 '+slot.weights.join(' / ')+' · 点击输入，双击归原';
  badge.textContent=slot.factor===null?'原 '+(slot.weights.length>1?slot.weights[0]+'…':value):value;
}
// 用户名称和词条不经过词典。只更新自动名称和提示，不重建滑块或写入画稿。
function syncArtistRollLabels(){
  const name=$('artistRollSaveName');
  name.setAttribute('aria-label',DeskI18n.translate('保存名称'));
  const roll=artistRollHistory[artistRollIndex];
  if(!roll){name.placeholder='';return;}
  const cards=$('artistRollSources').children;
  const titles=roll.groups.map((slot,i)=>{
    const title=slot.title||DeskI18n.translate('图库图片');
    if(!slot.title)cards[i].querySelector('span').textContent=title;
    cards[i].title=title+'\n'+(slot.text||DeskI18n.translate(slot.muted?'暂停':'无有效词条'));
    return title;
  });
  const title=DeskI18n.translate('混搭')+' · '+titles.join(' + ');
  name.placeholder=roll.title=[...title].slice(0,80).join('');
  const parts=$('artistRollBalance').children,segments=$('artistRollText').children;
  for(let n=0;n<parts.length;n++){
    const part=parts[n],i=Number(part.dataset.slot);
    const label='#'+(i+1)+' '+titles[i]+' · '+roll.groups[i].share+'%';
    part.title=label+' · '+DeskI18n.translate('定位滑块');
    part.setAttribute('aria-label',part.title);
    segments[n].title=label;
  }
  if(roll.fusion&&parts.length)segments[parts.length].title=DeskI18n.translate('禁止画师合作 ×2（强力融合）');
}
document.addEventListener('desk-language-change',()=>{
  if(!$('artistRollSaveName'))return;
  syncArtistRollLabels();
  if(!$('artistRollDiff').hidden)renderArtistRollDiff($('artistRollDiff'));
  if([...artistRollOwn.values()].some(item=>!item.name))renderArtistRollOwn();
  for(const label of $('artistRollGalleryGrid').querySelectorAll('[data-untitled]'))
    label.textContent=label.dataset.untitled+DeskI18n.translate('图库图片');
});
function linkArtistRoll(node){
  const result=$('artistRollResult');
  const index=(result.querySelector('.is-scrubbing')||node)?.dataset.slot;
  for(const part of result.querySelectorAll('[data-slot]'))
    part.classList.toggle('is-linked',part.dataset.slot===index);
}
function bindArtistRollLink(node,i){
  node.dataset.slot=i;
  node.style.setProperty('--slot-color','var(--roll-slot-'+(i%5+1)+')');
  node.onmouseenter=()=>linkArtistRoll(node);
  node.addEventListener('focusin',node.onmouseenter);
  node.onmouseleave=()=>linkArtistRoll(document.activeElement.closest('[data-slot]'));
  node.addEventListener('focusout',event=>linkArtistRoll(event.relatedTarget?.closest('[data-slot]')));
}
function renderArtistRollPreview(roll,changed){
  const bar=$('artistRollBalance'),result=$('artistRollText');
  const active=roll.groups.map((slot,i)=>i).filter(i=>roll.groups[i].text);
  const fusion=roll.fusion&&active.length>0;
  const parts=active.map(i=>roll.groups[i].text);
  if(fusion)parts.push(artistFusionPair);
  roll.text=parts.join(', ');
  // 静音时保留其余色段的起始宽度；连续调权不重建彩条和提示词节点。
  if(result.children.length!==parts.length||bar.children.length!==active.length||
    active.some((i,n)=>Number(bar.children[n].dataset.slot)!==i)){
    for(const part of [...bar.children])if(!active.includes(Number(part.dataset.slot)))part.remove();
    result.replaceChildren();
    for(const [n,i] of active.entries()){
      if(bar.children[n]?.dataset.slot!==String(i)){
        const part=document.createElement('div');
        part.className='roll-part';part.translate=false;part.tabIndex=0;part.setAttribute('role','button');
        part.onclick=()=>{
          const slider=$('artistRollSources').children[i].querySelector('.roll-slider');
          slider.scrollIntoView({block:'center'});
          slider.focus({preventScroll:true});
        };
        part.onkeydown=event=>{
          if(event.key==='Enter'||event.key===' '){event.preventDefault();part.click();}
        };
        bindArtistRollLink(part,i);
        bar.insertBefore(part,bar.children[n]||null);
      }
      const seg=document.createElement('span');
      seg.className='roll-seg';seg.tabIndex=0;
      bindArtistRollLink(seg,i);
      if(result.childNodes.length)result.append(', ');
      result.append(seg);
    }
    if(fusion){
      const seg=document.createElement('span');
      seg.className='roll-seg is-fusion';
      seg.textContent=artistFusionPair;
      result.append(', ',seg);
    }
  }
  if(fusion)result.lastElementChild.classList.remove('is-updated');
  active.forEach((i,n)=>{
    const slot=roll.groups[i],part=bar.children[n],seg=result.children[n];
    part.style.width=slot.share+'%';
    if(seg.textContent!==slot.text)seg.textContent=slot.text;
    seg.classList.toggle('is-updated',changed.has(slot));
    const linked=$('artistRollSources').children[i].classList.contains('is-linked');
    part.classList.toggle('is-linked',linked);
    seg.classList.toggle('is-linked',linked);
  });
  bar.hidden=result.hidden=!active.length;
}
function renderArtistDeltas(card,slot){
  const row=card.querySelector('.roll-deltas'),delta=artistSlotValue(slot)-slot.startWeight;
  const labels=[];
  if(delta)labels.push(artistWeightDelta(delta));
  if(slot.excluded.size)labels.push('筛 '+slot.excluded.size+' 词');
  if(slot.raw!==slot.originalRaw)labels.push('已改词');
  if(slot.muted)labels.push('暂停');
  if(row.textContent===labels.join(''))return;
  row.replaceChildren(...labels.map((label,i)=>{
    const badge=document.createElement('em');
    badge.className='roll-delta';
    if(i===0&&delta)badge.classList.add(delta>0?'is-up':'is-down');
    badge.textContent=label;
    return badge;
  }));
}
let artistScrubCard;
function endArtistScrub(){
  if(!artistScrubCard)return;
  artistScrubCard.classList.remove('is-scrubbing');
  artistScrubCard.querySelector('.roll-scrub-tip').hidden=true;
  artistScrubCard=null;
  linkArtistRoll(document.activeElement.closest('[data-slot]'));
}
function bindArtistSlider(card,roll,slot){
  const slider=card.querySelector('.roll-slider'),tip=card.querySelector('.roll-scrub-tip');
  let before;
  function scrub(event){
    if(artistScrubCard!==card){
      endArtistScrub();
      artistScrubCard=card;
      before=artistWeightStart(slot);
      card.classList.add('is-scrubbing');
      linkArtistRoll(card);
    }
    if(event.type==='input')changeArtistWeight(roll,slot,slider.valueAsNumber,before);
    const value=artistSlotValue(slot);
    tip.textContent=value.toFixed(2)+' ('+artistWeightDelta(value-before.value)+') · '+slot.share+'%';
    tip.hidden=false;
  }
  slider.onpointerdown=slider.oninput=scrub;
  slider.onpointerup=slider.onpointercancel=slider.onchange=slider.onblur=endArtistScrub;
}
function refreshArtistRoll(roll,changed=new Set(),sync=true){
  // 不重建滑块节点，连续 input 期间保持指针捕获、焦点和抽屉内的编辑状态。
  const {groups}=roll,shares=artistRollShares(groups),cards=$('artistRollSources').children;
  groups.forEach((slot,i)=>{
    const {factor,body}=slot,card=cards[i];
    slot.share=shares[i];
    const state=slot.muted?'暂停 ':body?'':slot.terms.length>slot.excluded.size?'去重 ':'空 ';
    const share=card.querySelector('.roll-share'),percent=slot.share+'%';
    if(share.textContent!==state+percent){
      share.textContent=state+percent;
      card.querySelector('.roll-meter i').style.width=percent;
    }
    if(artistScrubCard&&card!==artistScrubCard)return;
    const inner=slot.inner;
    let text=body;
    if(factor!==null){
      text=inner&&factor+'::'+inner+'::';
      if(slot.fusionSuffix)text+=(text?', ':'')+slot.fusionSuffix;
    }
    // 静音、排序和筛词还会改变其他槽的去重归属，按实际输出补齐联动高亮。
    if(roll.text!==undefined&&slot.text!==text)changed.add(slot);
    slot.text=text;
    card.classList.toggle('is-muted',slot.muted);
    const lock=card.querySelector('[data-slot-action="lock"]'),mute=card.querySelector('[data-slot-action="mute"]');
    lock.setAttribute('aria-pressed',String(slot.locked));
    lock.title=slot.locked?'解锁此槽':'锁定此槽，下次抽取时保留';
    mute.setAttribute('aria-pressed',String(slot.muted));
    mute.title=slot.muted?'启用此槽':'暂停此槽';
    card.querySelector('[data-slot-action="reroll"]').disabled=slot.locked;
    const slider=card.querySelector('.roll-slider');
    slider.value=artistSlotValue(slot);
    const fill=(slider.valueAsNumber-slider.min)*100/(slider.max-slider.min)+'%';
    slider.style.setProperty('--fill',fill);
    slider.parentElement.style.setProperty('--fill',fill);
    renderArtistDeltas(card,slot);
    const badge=card.querySelector('.roll-weight');
    if(!badge.firstElementChild)artistRollBadge(badge,slot);
  });
  renderArtistRollPreview(roll,changed);
  const empty=$('artistRollEmpty');
  empty.hidden=!!roll.text;
  if(!roll.text)empty.textContent=groups.every(slot=>slot.muted)?'全部槽位已暂停，点击 👁 启用':'没有启用的词条，请恢复原词或启用槽位';
  for(const id of ['artistRollApply','artistRollAI','artistRollCopy'])$(id).disabled=!roll.text;
  $('artistRollSave').disabled=!roll.text||$('artistRollSave').ariaBusy==='true';
  $('artistRollLockAll').textContent=groups.every(slot=>slot.locked)?'全解':'全锁';
  syncArtistRollLabels();
  if(sync)scheduleArtistRollSync(roll);
}
function editArtistRollWeight(roll,slot,badge){
  if(badge.firstElementChild)return;
  const input=document.createElement('input');
  input.type='number';input.min='.10';input.max='3';input.step='.01';
  input.setAttribute('aria-label','精确权重');
  input.value=artistSlotValue(slot).toFixed(2);
  badge.replaceChildren(input);
  input.onblur=()=>{
    const value=input.valueAsNumber;
    input.remove();
    if(Number.isFinite(value)){
      changeArtistWeight(roll,slot,value);
    }else artistRollBadge(badge,slot);
  };
  input.onkeydown=event=>{
    if(event.key!=='Escape'&&event.key!=='Enter')return;
    event.preventDefault();event.stopPropagation();
    if(event.key==='Escape')input.value='';
    input.blur();badge.focus({preventScroll:true});
  };
  input.focus({preventScroll:true});input.select();
}
function bindArtistRollSlots(){
  const sources=$('artistRollSources');
  const indexOf=node=>Number(node.closest('[data-slot]').dataset.slot);
  sources.ondblclick=event=>{
    const badge=event.target.closest('.roll-weight');if(!badge)return;
    const roll=artistRollHistory[artistRollIndex],input=badge.firstElementChild;
    if(input){input.onblur=null;input.remove();}
    endArtistScrub();
    changeArtistWeight(roll,roll.groups[indexOf(badge)],null);
  };
  sources.onchange=event=>{
    const input=event.target;
    if(input.matches('.roll-tag-input'))updateArtistRollTerms(artistRollHistory[artistRollIndex],indexOf(input),input.value.trim());
  };
  sources.onkeydown=event=>{
    const target=event.target,roll=artistRollHistory[artistRollIndex];
    if(event.isComposing)return;
    if(target.matches('.roll-tag-input')&&['Escape','Enter'].includes(event.key)){
      event.preventDefault();event.stopPropagation();
      if(event.key==='Escape')target.value=roll.groups[indexOf(target)].raw;
      target.blur();
    }else if(target.matches('.roll-weight')&&['Enter',' '].includes(event.key)){
      event.preventDefault();target.click();
    }else if(target.matches('.roll-handle')&&['ArrowUp','ArrowDown'].includes(event.key)){
      event.preventDefault();event.stopPropagation();
      const from=indexOf(target);
      moveArtistRollSlot(roll,from,from+(event.key==='ArrowUp'?-1:1));
    }
  };
  let dragging,marker,destination;
  function clearMarker(){
    if(!marker)return;
    marker.classList.remove('drop-before','drop-after');
    delete marker.dataset.dropHint;
    marker=null;
  }
  sources.ondragstart=event=>{
    if(!event.target.matches('.roll-handle,.roll-source'))return;
    endArtistScrub();
    dragging=event.target.closest('[data-slot]');
    dragging.classList.add('is-dragging');
    event.dataTransfer.effectAllowed='move';
    event.dataTransfer.setData('application/x-artist-roll-slot',dragging.dataset.slot);
  };
  sources.ondragend=()=>{
    dragging?.classList.remove('is-dragging');
    dragging=null;clearMarker();
  };
  sources.ondragleave=event=>{if(!sources.contains(event.relatedTarget))clearMarker();};
  sources.ondragover=event=>{
    if(!dragging)return;
    event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='move';
    const target=event.target.closest('[data-slot]');
    if(!target)return clearMarker();
    const rect=target.getBoundingClientRect(),after=event.clientY>=rect.top+rect.height/2;
    const side=after?'drop-after':'drop-before';
    if(marker===target&&marker.classList.contains(side))return;
    clearMarker();
    marker=target;
    const insert=Number(target.dataset.slot)+Number(after);
    destination=insert-Number(Number(dragging.dataset.slot)<insert);
    marker.classList.add(side);
    marker.dataset.dropHint=DeskI18n.translate('放到'+artistRollPositionText(destination));
  };
  sources.ondrop=event=>{
    if(!dragging)return;
    event.preventDefault();event.stopPropagation();
    const from=Number(dragging.dataset.slot),to=marker?destination:from;
    sources.ondragend();
    moveArtistRollSlot(artistRollHistory[artistRollIndex],from,to);
  };
}

// Only remove unambiguous media/style tags. A favorite may also contain poses or scenery.
const rollStyleTags=new Set(['watercolor','oil painting','ink wash painting','anime style',
  'anime coloring','manga','pixel art','digital art','digital painting','traditional media',
  'sketch','lineart','cel shading','painterly','retro artstyle','ukiyo-e']);
function artistRollSpan(text,last){
  if(!last)return;
  if(last.after===text)return last.start;
  // 允许用户在混搭前后继续写词。已改写、移入权重组或有歧义的片段不再归调音台所有。
  if(!last.inserted)return;
  const start=text.indexOf(last.inserted);
  if(start<0||start!==text.lastIndexOf(last.inserted))return;
  const end=start+last.inserted.length,separators=new Set(scanSendTags(text).separators);
  let left=start,right=end;
  while(left>0&&/[ \t]/.test(text[left-1]))left--;
  while(right<text.length&&/[ \t]/.test(text[right]))right++;
  if((!left||separators.has(left-1))&&(right===text.length||separators.has(right)))return start;
}
function toggleArtistAntiCollab(){
  if(switchingImage||draftCreation||imagePromptVersionBusy)return toast('正在切换画稿，请稍后再试');
  clearTimeout(artistRollSyncTimer);
  const entry=quicktagPositiveEntry(),snapshot=promptInspectorSnapshot(entry);
  const {before,owner,workspace,version}=snapshot,key=workspace+':'+version;
  const previous=artistRollWrites.get(key),clear=artistFusionCount(before)>=2;
  const after=clear?removeArtistFusion(before):quicktagMergeTags(before,artistFusionPair);
  promptInspectorWrite(entry,after);
  syncArtistAntiCollab();
  // 顶栏独立于混搭开关，清除尾缀后跟踪的仍须是原来的混搭片段，不能接管整份画稿。
  if(clear&&previous&&(workspace!=='draft'||previous.owner===owner)&&
     artistFusionCount(previous.inserted)&&artistRollSpan(before,previous)!==undefined){
    const inserted=removeArtistFusion(previous.inserted);
    if(inserted)artistRollWrites.set(key,{...previous,inserted,after:null});
    else artistRollWrites.delete(key);
  }
  artistRollUndo={...snapshot,key,previous,after,fusion:true};
  $('artistRollUndo').disabled=false;
  const message=clear?'已清除禁止画师合作':'已加入 2× 禁止画师合作（强力融合画风）';
  if(!$('artistRollPanel').hidden)showArtistRollDiff(message);
  toast(message);
  const undo=document.createElement('button');
  undo.type='button';undo.textContent='撤回';
  undo.onclick=()=>$('artistRollUndo').click();
  $('toast').append(undo);
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,7000);
}
function applyArtistRoll(roll,auto=false){
  clearTimeout(artistRollSyncTimer);
  // 只写普通正面。记录实际新增的片段，而非可能含有画稿原词的整段预览。
  const entry=quicktagPositiveEntry(),snapshot=promptInspectorSnapshot(entry);
  const {owner,workspace,version,before}=snapshot;
  // 图片与分镜在重新载入后会换 JS 对象；独立空稿则不能跨新建操作共用片段。
  const key=workspace+':'+version;
  const previous=artistRollWrites.get(key);
  const mode=auto?'replace_roll':$('artistRollMode').value;
  const last=workspace==='draft'&&previous?.owner!==owner?null:previous;
  const start=mode==='replace_roll'?artistRollSpan(before,last):undefined;
  let left='',right='',base=before,prepend=mode==='prepend';
  if(start!==undefined){
    left=before.slice(0,start);
    right=before.slice(start+last.inserted.length);
    base=left+right;
    prepend=last.prepend;
  }else if(mode==='replace'){
    if(artistRollUndo?.owner===owner&&!artistRollUndo.fusion&&artistRollUndo.after===base)base=artistRollUndo.before;
    const keep=sendTagLeaves(base).filter(({key})=>!rollStyleTags.has(key)&&
      !/^(artist|style)\s*[:：]|\s\((style|medium)\)$/.test(key));
    base=renderSendTags(keep);
  }
  const merged=quicktagMergeTags(base,roll.text);
  const prefix=base.trim()?base.replace(/[\s,，]*$/,'')+', ':'';
  const inserted=merged===base?'':merged.slice(prefix.length);
  if(start===undefined){
    if(!inserted&&mode!=='replace'){
      if(!auto)toast('正面已包含这组提示词');
      return;
    }
    if(prepend)right=base.trim()?', '+base:base;
    else if(mode==='replace_roll')left=base+(base.trim()?', ':'');
    else left=inserted?prefix:base;
  }else if(!inserted){
    if((prepend||!left)&&right.startsWith(', ')){right=right.slice(2);prepend=true;}
    else if(left.endsWith(', ')){left=left.slice(0,-2);prepend=false;}
  }else if(!last.inserted){
    if(prepend&&right)right=', '+right;
    else if(!prepend&&left)left+=', ';
  }
  const after=left+inserted+right;
  if(after===before){
    if(!auto)toast('正面已包含这组提示词');
    return;
  }
  promptInspectorWrite(entry,after);
  syncArtistAntiCollab();
  artistRollWrites.set(key,{owner:workspace==='draft'?owner:null,inserted,after,start:left.length,prepend});
  // 连续同步合并为一次撤回；画稿另有手工编辑时从该次编辑后重新起算。
  if(auto&&artistRollUndo?.auto&&artistRollUndo.key===key&&artistRollUndo.owner===owner&&artistRollUndo.after===before)
    artistRollUndo.after=after;
  else artistRollUndo={...snapshot,key,previous,after,auto};
  $('artistRollUndo').disabled=false;
  const operation=start!==undefined?'替换上次混搭（保留原稿其余词）':
    mode==='replace'?'替换画风词':prepend?'置顶到画风位':'追加到正面';
  const receipt=[(auto?'已同步':'已写入')+(entry.id==='scene:positive'?'分镜正面':'画面正面')+'：{0}',[operation]];
  if(auto)showArtistRollDiff(roll.summary,receipt);
  else showArtistRollDiff(receipt);
  if(!auto)toast('已填入'+entry.title+'，可撤回');
}
function scheduleArtistRollSync(roll){
  clearTimeout(artistRollSyncTimer);
  if(!$('artistRollAutoSync').checked)return;
  const entry=quicktagPositiveEntry(),owner=entry.owner,current=draftEditBinding();
  const version=draft.prompt_version,positive=owner[entry.key];
  artistRollSyncTimer=setTimeout(()=>{
    if(switchingImage||draftCreation||imagePromptVersionBusy||!current()||draft.prompt_version!==version||quicktagPositiveEntry().owner!==owner||
       owner[entry.key]!==positive||!$('artistRollAutoSync').checked)return;
    try{applyArtistRoll(roll,true);}
    catch(error){toast(error.message,true);}
  },120);
}
function undoArtistRoll(){
  clearTimeout(artistRollSyncTimer);
  const entry=promptInspectorCurrent(artistRollUndo,artistRollUndo.after);
  promptInspectorWrite(entry,artistRollUndo.before);
  syncArtistAntiCollab();
  if(artistRollUndo.previous)artistRollWrites.set(artistRollUndo.key,artistRollUndo.previous);
  else artistRollWrites.delete(artistRollUndo.key);
  artistRollUndo=null;$('artistRollUndo').disabled=true;
  showArtistRollDiff('已撤回本次填入，恢复写入前的正面词');
  toast('已撤回本次填入');
}
async function saveArtistRoll(roll){
  const category=$('artistRollSaveCategory'),label=DeskI18n.original(category.selectedOptions[0]);
  const value={name:$('artistRollSaveName').value.trim()||roll.title,text:roll.text,category:category.value,source_restricted:roll.restricted};
  let cover=null;
  switch($('artistRollCoverMode').value){
    case 'auto':cover=roll.groups.find(group=>group.cover)?.cover||null;break;
    case 'current':
      if(!selected||selected.missing)throw new Error('请先选择一张有原图的图库图片作封面');
      cover={kind:'gallery',id:selected.id};break;
    case 'file':cover={kind:'file'};break;
  }
  // 超出普通画师串的长度时沿用完整提示词收藏格式，不截断结果。
  if(roll.text.length>4000)value.prompt_data={positive:roll.text,negative:'',characters:[]};
  $('artistRollSave').disabled=true;
  $('artistRollSave').ariaBusy='true';
  try{
    const saved=await api.artist_style_save(value,cover);
    if(!saved)return; // 本地封面选择框取消
    artistStyles.unshift(saved);renderArtistStyles();
    const fields=[DeskI18n.translate(label),saved.name];
    toast(DeskI18n.translate('已存入「{0}」分区：{1}').replace(/\{(\d)\}/g,(_,i)=>fields[i]));
  }finally{
    $('artistRollSave').ariaBusy='false';
    $('artistRollSave').disabled=!artistRollHistory[artistRollIndex]?.text;
  }
}

function syncArtistRollCategories(){
  const select=$('artistRollSaveCategory');
  if(artistCategories.length){
    select.replaceChildren(...artistCategories.map(({id,label})=>new Option(label,id)));
    select.value=select.dataset.preferred;
  }
}
function bindArtistRollPreferences(){
  const fields={source:'Source',count:'Count',weight:'Weight',min:'Min',max:'Max',mode:'Mode',
    extract_mode:'ExtractMode',cover_mode:'CoverMode',save_category:'SaveCategory',auto_sync:'AutoSync',anti_collab:'AntiCollab'};
  const controls=Object.entries(fields).map(([key,suffix])=>[key,$('artistRoll'+suffix)]);
  const category=$('artistRollSaveCategory'),changed=new Set();
  const updateRange=()=>$('artistRollRange').hidden=$('artistRollWeight').value!=='random';
  syncArtistRollCategories();
  clearTimeout(artistRollPrefTimer);
  for(const [key,node] of controls)node.onchange=()=>{
    changed.add(key);
    if(key==='weight')updateRange();
    if(key==='auto_sync')clearTimeout(artistRollSyncTimer);
    if(key==='anti_collab'){
      const roll=artistRollHistory[artistRollIndex];
      if(roll){
        rebuildArtistRoll(roll);
        refreshArtistRoll(roll);
        if(node.checked&&roll.text){
          const result=$('artistRollText');
          result.lastElementChild.classList.add('is-updated');
          result.scrollTop=result.scrollHeight;
        }
      }
      if(!node.checked)pulseArtistRoll(node.closest('label'));
      showArtistRollDiff(node.checked?'已勾选禁画师合作 ×2：附加 2× '+artistFusionTag+'（强力融合搅拌）':'已取消禁画师合作 ×2');
    }
    if(key==='extract_mode')renderArtistRollOwn();
    if(key==='save_category')category.dataset.preferred=node.value;
    if(!api.save_artist_roll_preferences)return;
    clearTimeout(artistRollPrefTimer);
    artistRollPrefTimer=setTimeout(async()=>{
      const prefs={};
      for(const [key,input] of controls){
        if(input.type==='checkbox')prefs[key]=input.checked;
        else if(key==='save_category')prefs[key]=category.dataset.preferred;
        else prefs[key]=['count','min','max'].includes(key)?Number(input.value):input.value;
      }
      try{await api.save_artist_roll_preferences(prefs);}
      catch(error){toast('混搭偏好保存失败：'+DeskI18n.translate(error.message),true);}
    },250);
  };
  if(!api.artist_roll_preferences)return;
  // 画师分区和偏好并行加载，迟到的偏好不能覆盖刚刚手调的控件。
  return api.artist_roll_preferences().then(prefs=>{
    if(!category.isConnected)return;
    for(const [key,input] of controls){
      if(changed.has(key))continue;
      if(input.type==='checkbox')input.checked=prefs[key];
      else if(key==='save_category')category.dataset.preferred=prefs[key];
      else input.value=prefs[key];
    }
    updateRange();
    renderArtistRollOwn();
    const roll=artistRollHistory[artistRollIndex];
    if(roll&&roll.fusion!==$('artistRollAntiCollab').checked){
      rebuildArtistRoll(roll);
      refreshArtistRoll(roll,new Set(),false);
    }
  }).catch(error=>toast('混搭偏好读取失败：'+DeskI18n.translate(error.message),true));
}
function bindArtistRoll(){
  const panel=$('artistRollPanel');
  panel.innerHTML=
    '<div class="roll-drop-notice">松手加入混搭素材池</div>'+
    '<p class="panel-plain-tip">拖图到此，或点收藏上的「🔒 必出」。</p>'+
    '<section id="artistRollOwnBar" aria-label="我的图素材">'+
      '<div class="roll-own-actions"><strong data-short="我的图"><span>我的图素材</span></strong>'+
      '<select id="artistRollExtractMode" aria-label="图片提取模式"><option value="style">画师/画风词</option><option value="full">整段正面词</option></select>'+
      '<button type="button" class="quiet" id="artistRollAddCurrent" title="加入当前图">当前图</button>'+
      '<button type="button" class="quiet" id="artistRollPickGallery" aria-expanded="false" aria-controls="artistRollGalleryPicker" title="选图库 / 收藏图">图库</button>'+
      '<button type="button" class="quiet" id="artistRollImportFile" title="导入本地图">导入</button>'+
      '<button type="button" id="artistRollClearOwn" title="清空已选图" hidden>清空</button>'+
      '<input type="file" id="artistRollLocalFile" accept="image/png,image/jpeg,image/webp" multiple hidden></div>'+
      '<div id="artistRollOwnList"></div>'+
      '<div id="artistRollGalleryPicker" hidden><div class="roll-own-actions">'+
      '<select id="artistRollGalleryScope" aria-label="图库范围"><option value="fav">只看收藏 ★</option><option value="all">全部图库</option></select>'+
      '<input type="search" id="artistRollGallerySearch" aria-label="搜索图库" placeholder="搜索图名或正面词"></div>'+
      '<div id="artistRollGalleryGrid"></div></div></section>'+
    '<div class="artist-roll-row">'+
      '<select id="artistRollSource" aria-label="来源范围"><option value="all">全部收藏</option><option value="section">当前分区</option><option value="artist">仅画师类收藏</option>'+
      '<option value="favorites">仅「我的收藏」分区</option><option value="gallery_fav">含我的图库收藏 ★</option><option value="own">仅我的已选图 + 必出</option></select>'+
      '<label>抽 <select id="artistRollCount" aria-label="抽取组数"><option>1</option><option selected>2</option><option>3</option><option>4</option><option>5</option></select> 组</label>'+
      '<select id="artistRollWeight" aria-label="权重模式"><option value="keep">保持原权重</option><option value="random">随机数值权重</option><option value="tiered">主辅自动阶梯</option></select>'+
      '<span id="artistRollRange" hidden><input type="number" required min="0.10" max="3" step="0.05" id="artistRollMin" aria-label="最小权重" value="0.6"> – '+
      '<input type="number" required min="0.10" max="3" step="0.05" id="artistRollMax" aria-label="最大权重" value="1.2">'+
      '<button type="button" data-range="0.5,1.0">0.5–1.0</button><button type="button" data-range="0.6,1.2">0.6–1.2</button><button type="button" data-range="0.8,1.4">0.8–1.4</button></span>'+
      '<span id="artistRollStatus"></span><button type="button" id="artistRollClearRequired" hidden>清必出</button>'+
      '<button type="button" id="artistRollClearExcluded" hidden>清排除</button></div>'+
    '<div class="artist-roll-row"><button type="button" class="accent-btn" id="artistRollDraw">🎲 再抽一组</button>'+
      '<button type="button" class="quiet" disabled id="artistRollPrevious">← 上一组</button><span id="artistRollPosition" aria-live="polite">0 / 0</span>'+
      '<button type="button" class="quiet" disabled id="artistRollNext">下一组 →</button></div>'+
    '<label class="roll-fusion-toggle" title="勾选后在混搭串末尾自动附加两段 -3::artist collaboration::（禁止画师合作），把画风冲突的多组画师串强制融合搅拌">'+
      '<input type="checkbox" id="artistRollAntiCollab"><span>禁画师合作 ×2</span>（强力融合）</label>'+
    '<div id="artistRollDiff" hidden><span role="status" translate="no"></span><button type="button" id="artistRollResetAll">↺ 还原这组</button></div>'+
    '<div id="artistRollResult" hidden>'+
      '<div class="artist-roll-row" id="artistRollTools" role="group" aria-label="Studio 画师混搭调音台">'+
      '<button type="button" id="artistRollTiered" data-tune="tiered" title="主辅配比" data-short="主辅"><span>主辅配比</span></button><button type="button" data-tune="equal">均衡</button>'+
      '<button type="button" data-tune="soft" title="柔和配比" data-short="柔和"><span>柔和配比</span></button><button type="button" data-tune="reset">归原</button>'+
      '<button type="button" data-tune="down">×0.9</button><button type="button" data-tune="up">×1.1</button>'+
      '<button type="button" id="artistRollShuffle" data-tune="shuffle" title="只洗权重" data-short="洗权"><span>🎲 只洗权重</span></button>'+
      '<button type="button" id="artistRollAddSlot" title="追加一槽" data-short="＋槽"><span>＋ 追加一槽</span></button><button type="button" id="artistRollLockAll" data-tune="locks">全锁</button></div>'+
      '<div id="artistRollBalance" role="group" aria-label="混搭占比，点击定位槽位" hidden></div>'+
      '<div id="artistRollSources"></div><div id="artistRollEmpty" role="status" hidden></div><pre id="artistRollText"></pre>'+
      '<div class="artist-roll-row"><select id="artistRollMode" aria-label="填入方式"><option value="append">追加到正面</option>'+
      '<option value="replace_roll">仅替换上次混搭</option><option value="prepend">置顶到画风位</option><option value="replace">替换画风词</option></select>'+
      '<button type="button" class="accent-btn" id="artistRollApply">填入画面正面</button><button type="button" class="quiet" id="artistRollUndo" disabled>撤回</button>'+
      '<label><input type="checkbox" id="artistRollAutoSync">同步画稿</label>'+
      '<button type="button" class="quiet" id="artistRollAI">引用给 AI</button><button type="button" class="quiet" id="artistRollCopy">复制提示词</button></div>'+
      '<div class="artist-roll-row"><input id="artistRollSaveName" translate="no" maxlength="80" aria-label="保存名称">'+
      '<select id="artistRollSaveCategory" data-preferred="v5_artist" aria-label="目标分区"><option value="v5_artist">画师</option></select>'+
      '<select id="artistRollCoverMode" aria-label="保存时的封面"><option value="auto">自动封面</option><option value="current">当前预览图</option><option value="file">本地图片…</option><option value="none">无封面</option></select>'+
      '<button type="button" class="quiet" id="artistRollSave">⭐ 存为新画师串</button></div></div>';
  bindArtistRollImages(panel);
  bindArtistRollSlots();
  syncArtistRollLabels();
  $('artistRollToggle').onclick=()=>setArtistRollOpen(panel.hidden);
  panel.onclick=async event=>{
    const roll=artistRollHistory[artistRollIndex],target=event.target;
    if(!target.matches('.roll-slider'))endArtistScrub();
    const {slotAction:action,tag,tune,range}=target.dataset;
    const card=target.closest('[data-slot]'),index=card&&Number(card.dataset.slot);
    try{
      if(range){
        [$('artistRollMin').value,$('artistRollMax').value]=range.split(',');
        $('artistRollMin').onchange();$('artistRollMax').onchange();
        return;
      }
      if(tune)return tuneArtistRoll(roll,tune);
      if(action==='reroll'||target.id==='artistRollDraw'||target.id==='artistRollAddSlot'){
        let gallery=[];
        if($('artistRollSource').value==='gallery_fav'){
          const current=draftEditBinding();
          gallery=await api.gallery_roll_candidates(true,'',60);
          if(!current()||$('artistRollSource').value!=='gallery_fav')return;
        }
        if(roll!==artistRollHistory[artistRollIndex])return;
        if(target.id==='artistRollDraw')return drawArtistRoll(gallery);
        if(action&&(!card.isConnected||roll.groups[index].locked))return;
        return pickArtistRollSlot(roll,action?index:roll.groups.length,gallery);
      }
      if(action)return editArtistRollSlot(roll,index,action,event.shiftKey);
      if(target.matches('.roll-weight'))return editArtistRollWeight(roll,roll.groups[index],target);
      if(tag!==undefined){
        const slot=roll.groups[index],{excluded}=slot,i=Number(tag);
        if(!excluded.delete(i))excluded.add(i);
        target.setAttribute('aria-pressed',String(!excluded.has(i)));
        return showArtistTermChange(roll,slot,[excluded.has(i)?'屏蔽「{0}」':'恢复「{0}」',slot.terms[i].raw]);
      }
      switch(target.id){
        case 'artistRollClearRequired':clearArtistRollMarks('lock');break;
        case 'artistRollClearExcluded':clearArtistRollMarks('exclude');break;
        case 'artistRollPrevious':showArtistRoll(artistRollIndex-1);break;
        case 'artistRollNext':showArtistRoll(artistRollIndex+1);break;
        case 'artistRollResetAll':resetArtistRoll(roll);break;
        case 'artistRollApply':applyArtistRoll(roll);break;
        case 'artistRollUndo':undoArtistRoll();break;
        case 'artistRollAI':
          stageArtistReference(roll.title,{positive:roll.text,negative:'',characters:[]},[{id:'artist'},{id:'positive'}]);
          toast('已添加混搭引用资料卡');break;
        case 'artistRollCopy':copyText(roll.text);break;
        case 'artistRollSave':await saveArtistRoll(roll);break;
      }
    }catch(error){toast(error.message,true);}
  };
  return bindArtistRollPreferences();
}

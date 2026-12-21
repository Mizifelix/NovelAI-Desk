'use strict';
// 素材只在本次工作台会话中保留。图库例图用 ID，直到保存封面才读取原图。
const artistRollMarks=new Map(),artistRollHistory=[],artistRollOwn=new Map();
let artistRollIndex=-1,artistRollUndo=null;
let artistRollGalleryRequest=0,artistRollLocalId=0,artistRollDrag;

function artistRollText(item){
  return (item.prompt_data?item.prompt_data.positive:item.text).trim();
}
function setArtistRollOpen(open){
  if(open)closeArtistPreview();
  $('artistRollPanel').hidden=!open;
  $('artistRollToggle').setAttribute('aria-expanded',String(open));
  renderArtistResults();
}
function syncArtistRollMarks(){
  const available=new Set(artistStyles.filter(artistRollText).map(item=>item.id));
  for(const id of artistRollMarks.keys())if(!available.has(id))artistRollMarks.delete(id);
  const locks=[...artistRollMarks.values()].filter(mark=>mark==='lock').length;
  const own=[...artistRollOwn.values()].filter(item=>item.required&&artistRollImageText(item)).length;
  $('artistRollStatus').textContent='另加必出 '+(locks+own)+' · 本次排除 '+(artistRollMarks.size-locks);
}

function artistRollImageText(item){
  return $('artistRollExtractMode').value==='full'?item.positive:item.style_text;
}
function artistRollGalleryItem(item){
  return {...item,id:'gallery:'+item.id,name:item.title||'图库图片',cover:{kind:'gallery',id:item.id}};
}
function renderArtistRollOwn(){
  const list=$('artistRollOwnList');
  list.replaceChildren();
  for(const item of artistRollOwn.values()){
    const chip=document.createElement('div');
    chip.dataset.ownId=item.id;
    chip.innerHTML='<img draggable="false" alt=""><span></span><button type="button" data-own-lock></button>'+
      '<button type="button" data-own-remove title="移出素材池">×</button>';
    if(item.thumb)chip.querySelector('img').src=item.thumb;
    const text=artistRollImageText(item);
    chip.title=item.name+'\n'+(text||'无独立画风词，请切到「整段正面词」');
    chip.querySelector('span').textContent=text?item.name:'仅整段 · '+item.name;
    const lock=chip.querySelector('[data-own-lock]');
    lock.textContent=item.required?'🔒 必出':'参与随机';
    lock.title=item.required?'改为参与随机':'每次抽取都包含这张图';
    lock.setAttribute('aria-pressed',String(item.required));
    list.append(chip);
  }
  for(const button of $('artistRollGalleryGrid').querySelectorAll('[data-roll-image]'))
    button.setAttribute('aria-pressed',String(artistRollOwn.has(button.dataset.rollImage)));
  syncArtistRollMarks();
}
function addArtistRollImage(item){
  if(!item.positive.trim())throw new Error('这张图里没有可用的正面提示词');
  artistRollOwn.set(item.id,{...item,required:true});
  renderArtistRollOwn();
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
    button.querySelector('span').textContent=(item.favorite?'★ ':'')+item.name;
    button.onclick=()=>{
      if(artistRollOwn.delete(item.id))renderArtistRollOwn();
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
  $('artistRollExtractMode').onchange=renderArtistRollOwn;
  $('artistRollOwnList').onclick=event=>{
    const button=event.target.closest('button');if(!button)return;
    const id=button.closest('[data-own-id]').dataset.ownId;
    if(button.hasAttribute('data-own-remove'))artistRollOwn.delete(id);
    else{
      const item=artistRollOwn.get(id);
      item.required=!item.required;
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
  for(const [mark,label,hint] of [['lock','🔒 必出','不受分区及抽取组数限制'],['exclude','排除','仅跳过下一抽']]){
    const button=document.createElement('button');
    button.type='button';button.textContent=label;button.dataset.mark=mark;
    button.disabled=!artistRollText(item);
    button.title=button.disabled?'这条收藏没有画面正面词':hint;
    button.setAttribute('aria-pressed',String(artistRollMarks.get(item.id)===mark));
    row.append(button);
  }
  row.onclick=event=>{
    const mark=event.target.dataset.mark;
    if(!mark)return;
    if(artistRollMarks.get(item.id)===mark)artistRollMarks.delete(item.id);
    else artistRollMarks.set(item.id,mark);
    for(const b of row.children)b.setAttribute('aria-pressed',String(artistRollMarks.get(item.id)===b.dataset.mark));
    syncArtistRollMarks();
  };
  card.querySelector('.artist-thumb').after(row);
}

function artistRollRange(){
  if($('artistRollWeight').value==='keep')return null;
  const min=$('artistRollMin'),max=$('artistRollMax');
  if(!min.checkValidity()||!max.checkValidity()||min.valueAsNumber>max.valueAsNumber)
    throw new Error('请按 0.05 步进填写权重，最小值不能高于最大值');
  return [min,max].map(input=>Math.round(input.valueAsNumber*20));
}
function artistRollPool(gallery){
  const source=$('artistRollSource').value;
  const required=[],pool=[];
  for(const item of artistStyles){
    const mark=artistRollMarks.get(item.id),raw=artistRollText(item);
    if(mark==='exclude'||!raw)continue;
    if(mark!=='lock'&&(
      source==='own'||(source==='section'&&artistSection!=='all'&&item.category!==artistSection)||
      (source==='artist'&&item.category!=='v5_artist')))continue;
    (mark==='lock'?required:pool).push({id:item.id,title:artistLabel(item),thumb:item.thumb,raw,restricted:item.source_restricted});
  }
  const images=new Map(artistRollOwn);
  for(const image of gallery.map(artistRollGalleryItem))if(!images.has(image.id))images.set(image.id,image);
  for(const item of images.values()){
    const raw=artistRollImageText(item);
    if(!raw)continue;
    (item.required?required:pool).push({id:item.id,title:item.name,thumb:item.thumb,raw,cover:item.cover});
  }
  return {required,pool};
}
function newArtistRollSlot(item,range){
  const factor=range?(range[0]+Math.floor(Math.random()*(range[1]-range[0]+1)))/20:null;
  return {...item,locked:false,factor,keep:!range};
}
function setArtistSlotWeight(group){
  const {body,factor}=group;
  const tags=splitSendFilterKeywords(body);
  const prefix=/^([-+]?(?:\d+(?:\.\d+)?|\.\d+))::/;
  const outer=group.keep&&tags.length===1&&body.endsWith('::')&&body.match(prefix);
  group.initial=outer?Number(outer[1]):1;
  group.text=body;
  if(!body)group.weight='已去重';
  else if(factor!==null){
    group.weight=String(factor);
    group.text=group.weight+'::'+(outer?body.slice(outer[0].length,-2):body)+'::';
  }else{
    const weights=new Set(tags.map(tag=>tag.match(prefix)?.[1]||'1'));
    group.weight='原 '+[...weights].join(' / ');
  }
}
function rebuildArtistRoll(groups,last){
  // 每次从原始词重新去重。单槽重抽时其余槽优先，避免新词抢走它们的权重。
  const seen=new Set();
  const order=last?[...groups.filter(group=>group!==last),last]:
    [...groups].sort((a,b)=>Number(b.locked)-Number(a.locked));
  for(const group of order){
    if(last&&group!==last){
      for(const {key} of sendTagLeaves(group.body))seen.add(key);
      continue;
    }
    const tags=splitSendFilterKeywords(group.raw).map(tag=>{
      const leaves=sendTagLeaves(tag);
      const unique=leaves.filter(({key})=>{
        if(seen.has(key))return false;
        seen.add(key);
        return true;
      });
      return unique.length===leaves.length?tag:renderSendTags(unique);
    }).filter(Boolean);
    group.body=tags.join(', ');
    setArtistSlotWeight(group);
  }
  const text=groups.map(group=>group.text).filter(Boolean).join(', ');
  if(!text)throw new Error('没有可混搭的提示词');
  const title='混搭 · '+groups.map(group=>group.title).join(' + ');
  return {groups,text,title:[...title].slice(0,80).join(''),restricted:groups.some(group=>group.restricted)};
}
function drawArtistRoll(gallery){
  const range=artistRollRange(),{required,pool}=artistRollPool(gallery);
  const current=artistRollHistory[artistRollIndex];
  const pinned=new Set(current?.groups.filter(group=>group.locked).map(group=>group.id));
  const picked=required.filter(item=>!pinned.has(item.id));
  const available=pool.filter(item=>!pinned.has(item.id));
  const count=Number($('artistRollCount').value)-pool.filter(item=>pinned.has(item.id)).length;
  for(let i=0;i<count&&available.length;i++)picked.push(...available.splice(Math.floor(Math.random()*available.length),1));
  const groups=picked.map(item=>newArtistRollSlot(item,range));
  current?.groups.forEach((group,index)=>{
    if(group.locked)groups.splice(index,0,{...group});
  });
  if(!groups.length)throw new Error('没有可抽取的正面词，请切换到「整段正面词」或更换范围');
  artistRollHistory.push(rebuildArtistRoll(groups));
  if(artistRollHistory.length>20)artistRollHistory.shift();
  for(const [id,mark] of artistRollMarks)if(mark==='exclude')artistRollMarks.delete(id);
  $('artistList').querySelectorAll('[data-mark="exclude"][aria-pressed="true"]').forEach(button=>button.setAttribute('aria-pressed','false'));
  syncArtistRollMarks();
  showArtistRoll(artistRollHistory.length-1);
}
function editArtistRollSlot(index,action,gallery){
  const roll=artistRollHistory[artistRollIndex],groups=roll.groups;
  const slot=groups[index];
  if(action==='remove'){
    groups.splice(index,1);
    if(!groups.length){
      artistRollHistory.splice(artistRollIndex,1);
      return showArtistRoll(Math.min(artistRollIndex,artistRollHistory.length-1));
    }
    artistRollHistory[artistRollIndex]=rebuildArtistRoll(groups);
  }else if(action==='reroll'){
    if(slot.locked)return;
    const {required,pool}=artistRollPool(gallery);
    const available=[...required,...pool].filter(item=>!groups.some(group=>group.id===item.id));
    if(!available.length)throw new Error('没有其他素材可换，试试增加素材或扩大来源范围');
    const replacement=newArtistRollSlot(available[Math.floor(Math.random()*available.length)],artistRollRange());
    groups[index]=replacement;
    artistRollHistory[artistRollIndex]=rebuildArtistRoll(groups,replacement);
  }else if(action==='lock'){
    slot.locked=!slot.locked;
  }else{
    // 调整外层倍率，不破坏内部的分组及已有相对权重。
    const factor=Number(((slot.factor??slot.initial)+(action==='plus'?0.05:-0.05)).toFixed(8));
    slot.factor=slot.keep&&factor===slot.initial?null:factor;
    setArtistSlotWeight(slot);
    roll.text=groups.map(group=>group.text).filter(Boolean).join(', ');
  }
  showArtistRoll(artistRollIndex);
  if(action!=='remove')$('artistRollSources').children[index].querySelector('[data-slot-action="'+action+'"]').focus({preventScroll:true});
}
function showArtistRoll(index){
  artistRollIndex=index;
  const roll=artistRollHistory[index];
  $('artistRollPrevious').disabled=index<=0;
  $('artistRollNext').disabled=index>=artistRollHistory.length-1;
  $('artistRollPosition').textContent=(index+1)+' / '+artistRollHistory.length;
  $('artistRollResult').hidden=!roll;
  $('artistRollText').textContent=roll?roll.text:'';
  $('artistRollSources').replaceChildren();
  if(!roll)return;
  for(const [i,group] of roll.groups.entries()){
    const chip=document.createElement('div');
    chip.title=group.title+'\n'+group.text;
    chip.dataset.slot=i;
    chip.innerHTML='<div class="roll-source"><span></span><b></b></div>'+
      '<div class="roll-controls">'+
      '<button type="button" data-slot-action="minus" title="槽位倍率 −0.05">−</button><small></small>'+
      '<button type="button" data-slot-action="plus" title="槽位倍率 +0.05">+</button>'+
      '<button type="button" data-slot-action="lock" title="锁定此槽，下次抽取时保留">🔒</button>'+
      '<button type="button" data-slot-action="reroll" title="只重抽这一槽">🎲</button>'+
      '<button type="button" data-slot-action="remove" title="移除此槽">×</button></div>';
    if(group.thumb){
      const img=document.createElement('img');img.alt='';img.src=group.thumb;img.draggable=false;
      chip.firstElementChild.prepend(img);
    }
    chip.querySelector('span').textContent=group.title;
    chip.querySelector('b').textContent=group.cover?'我的图':'画师库';
    const weight=chip.querySelector('small');
    weight.textContent=group.weight;weight.title=group.weight;
    const lock=chip.querySelector('[data-slot-action="lock"]');
    lock.setAttribute('aria-pressed',String(group.locked));
    if(group.locked)lock.title='解锁此槽';
    chip.querySelector('[data-slot-action="reroll"]').disabled=group.locked;
    for(const step of chip.querySelectorAll('[data-slot-action="minus"],[data-slot-action="plus"]'))step.disabled=!group.text;
    $('artistRollSources').append(chip);
  }
}

// Only remove unambiguous media/style tags. A favorite may also contain poses or scenery.
const rollStyleTags=new Set(['watercolor','oil painting','ink wash painting','anime style',
  'anime coloring','manga','pixel art','digital art','digital painting','traditional media',
  'sketch','lineart','cel shading','painterly','retro artstyle','ukiyo-e']);
function applyArtistRoll(roll){
  // 只写画面/分镜普通正面，不把基础、核心或词块合并进普通区。
  const entry=quicktagPositiveEntry(),snapshot=promptInspectorSnapshot(entry);
  let base=snapshot.before;
  if($('artistRollMode').value==='replace'){
    if(artistRollUndo?.owner===entry.owner&&artistRollUndo.after===base)base=artistRollUndo.before;
    const keep=sendTagLeaves(base).filter(({key})=>!rollStyleTags.has(key)&&
      !/^(artist|style)\s*[:：]|\s\((style|medium)\)$/.test(key));
    base=renderSendTags(keep);
  }
  const after=quicktagMergeTags(base,roll.text);
  if(after===snapshot.before)return toast('正面已包含这组提示词');
  promptInspectorWrite(entry,after);
  artistRollUndo={...snapshot,after};
  $('artistRollUndo').disabled=false;
  toast('已填入'+entry.title+'，可撤回');
}
function undoArtistRoll(){
  const entry=promptInspectorCurrent(artistRollUndo,artistRollUndo.after);
  promptInspectorWrite(entry,artistRollUndo.before);
  artistRollUndo=null;$('artistRollUndo').disabled=true;
  toast('已撤回本次填入');
}
async function saveArtistRoll(roll){
  const value={name:roll.title,text:roll.text,category:'v5_artist',source_restricted:roll.restricted};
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
  try{
    const saved=await api.artist_style_save(value,cover);
    if(!saved)return; // 本地封面选择框取消
    artistStyles.unshift(saved);renderArtistStyles();
    toast('已存入「画师」分区：'+saved.name);
  }finally{$('artistRollSave').disabled=false;}
}

function bindArtistRoll(){
  const panel=$('artistRollPanel');
  panel.innerHTML=
    '<p class="panel-plain-tip">拖入自己的图，或给喜欢的画师点「🔒 必出」。抽完可单独调权、锁住或重抽一槽，选好封面再存为新画师串。</p>'+
    '<section id="artistRollOwnBar" aria-label="我的图素材">'+
      '<div class="roll-own-actions"><strong>我的图素材</strong>'+
      '<select id="artistRollExtractMode" aria-label="图片提取模式"><option value="style">画师/画风词</option><option value="full">整段正面词</option></select>'+
      '<button type="button" class="quiet" id="artistRollAddCurrent">＋ 加入当前图</button>'+
      '<button type="button" class="quiet" id="artistRollPickGallery" aria-expanded="false" aria-controls="artistRollGalleryPicker">＋ 选图库 / 收藏图</button>'+
      '<button type="button" class="quiet" id="artistRollImportFile">＋ 导入本地图</button>'+
      '<input type="file" id="artistRollLocalFile" accept="image/png,image/jpeg,image/webp" multiple hidden></div>'+
      '<div id="artistRollOwnList"></div>'+
      '<div id="artistRollGalleryPicker" hidden><div class="roll-own-actions">'+
      '<select id="artistRollGalleryScope" aria-label="图库范围"><option value="fav">只看收藏 ★</option><option value="all">全部图库</option></select>'+
      '<input type="search" id="artistRollGallerySearch" aria-label="搜索图库" placeholder="搜索图名或正面词"></div>'+
      '<div id="artistRollGalleryGrid"></div></div></section>'+
    '<div class="artist-roll-row">'+
      '<select id="artistRollSource" aria-label="来源范围"><option value="all">全部收藏</option><option value="section">当前分区</option><option value="artist">仅画师类收藏</option>'+
      '<option value="gallery_fav">含我的图库收藏 ★</option><option value="own">仅我的已选图 + 必出</option></select>'+
      '<label>抽 <select id="artistRollCount" aria-label="抽取组数"><option>1</option><option selected>2</option><option>3</option><option>4</option><option>5</option></select> 组</label>'+
      '<select id="artistRollWeight" aria-label="权重模式"><option value="keep">保持原权重</option><option value="random">随机数值权重</option></select>'+
      '<span id="artistRollRange" hidden><input type="number" required step="0.05" id="artistRollMin" aria-label="最小权重" value="0.6"> – <input type="number" required step="0.05" id="artistRollMax" aria-label="最大权重" value="1.2"></span>'+
      '<span id="artistRollStatus"></span></div>'+
    '<div class="artist-roll-row"><button type="button" class="accent-btn" id="artistRollDraw">🎲 再抽一组</button>'+
      '<button type="button" class="quiet" disabled id="artistRollPrevious">← 上一组</button><span id="artistRollPosition" aria-live="polite">0 / 0</span>'+
      '<button type="button" class="quiet" disabled id="artistRollNext">下一组 →</button></div>'+
    '<div id="artistRollResult" hidden><div id="artistRollSources"></div><pre id="artistRollText"></pre>'+
      '<div class="artist-roll-row"><select id="artistRollMode" aria-label="填入方式"><option value="append">追加到正面</option><option value="replace">替换画风词</option></select>'+
      '<button type="button" class="accent-btn" id="artistRollApply">填入画面正面</button><button type="button" class="quiet" id="artistRollUndo" disabled>撤回</button>'+
      '<button type="button" class="quiet" id="artistRollAI">引用给 AI</button><button type="button" class="quiet" id="artistRollCopy">复制提示词</button>'+
      '<select id="artistRollCoverMode" aria-label="保存时的封面"><option value="auto">自动封面</option><option value="current">当前预览图</option><option value="file">本地图片…</option><option value="none">无封面</option></select>'+
      '<button type="button" class="quiet" id="artistRollSave">⭐ 存为新画师串</button></div></div>';
  bindArtistRollImages(panel);
  $('artistRollToggle').onclick=()=>setArtistRollOpen(panel.hidden);
  $('artistRollWeight').onchange=()=>$('artistRollRange').hidden=$('artistRollWeight').value==='keep';
  panel.onclick=async event=>{
    const roll=artistRollHistory[artistRollIndex];
    try{
      const action=event.target.dataset.slotAction;
      if(action||event.target.id==='artistRollDraw'){
        const loadGallery=(!action||action==='reroll')&&$('artistRollSource').value==='gallery_fav';
        const gallery=loadGallery?await api.gallery_roll_candidates(true,'',60):[];
        if(roll!==artistRollHistory[artistRollIndex])return;
        if(action)editArtistRollSlot(Number(event.target.closest('[data-slot]').dataset.slot),action,gallery);
        else drawArtistRoll(gallery);
        return;
      }
      switch(event.target.id){
        case 'artistRollPrevious':showArtistRoll(artistRollIndex-1);break;
        case 'artistRollNext':showArtistRoll(artistRollIndex+1);break;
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
}

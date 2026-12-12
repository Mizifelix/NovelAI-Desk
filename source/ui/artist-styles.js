// 本地完整收藏与例图：中间分区浏览，可完整填入、引用 AI 或直接拖入右侧图片区。
let artistStyles=[],artistEdit=null,artistBusy=false;
let artistArmedDeleteId=null,artistDeleteArm=null;
const artistDeletingIds=new Set();
let artistCategories=[],artistSection='all',artistClassifying=false,artistLoadVersion=0,artistImportViewVersion=0;
let artistGalleryDrag=null,artistImportingToGallery=false,artistIgnoreClickUntil=0;
const ARTIST_DRAG_MIME='application/x-novelai-artist';

function artistSupported(){return !!(api&&api.artist_styles);}
function artistLabel(item){return item.name||item.text;}
function artistCopyText(item){return item.prompt_data?JSON.stringify(item.prompt_data,null,2):item.text;}
function insertArtistItem(item){if(item.prompt_data)openPromptPaste(artistCopyText(item));else insertArtistText(item.text);closeArtistPanel();}
function quicktagFullData(entry=quicktagEntry){
  return {positive:entry.positive,negative:entry.negative,characters:entry.characters.map(c=>({name:c.name,positive:c.positive,negative:c.negative}))};
}
function quicktagFullText(){return JSON.stringify(quicktagFullData(),null,2);}

function renderArtistSections(){
  const counts=new Map();
  for(const item of artistStyles)counts.set(item.category,(counts.get(item.category)||0)+1);
  const nav=$('artistSections');nav.replaceChildren();
  for(const option of [{id:'all',label:'全部'},...artistCategories]){
    const button=document.createElement('button');button.type='button';button.dataset.section=option.id;
    button.textContent=option.label+' '+(option.id==='all'?artistStyles.length:counts.get(option.id)||0);
    button.setAttribute('aria-pressed',String(option.id===artistSection));nav.append(button);
  }
}

const artistSearchIndex=new WeakMap();
let artistSearchTimer;
function artistSearchText(item){
  if(!artistSearchIndex.has(item))artistSearchIndex.set(item,(item.name+'\n'+artistCopyText(item)+'\n'+(item.source_path||'')).toLowerCase());
  return artistSearchIndex.get(item);
}
function renderArtistStyles(){
  clearTimeout(artistSearchTimer);
  clearArtistDeleteArm();
  $('artistCount').textContent=artistStyles.length;
  renderArtistSections();
  renderArtistResults();
}
function renderArtistResults(){
  const query=$('artistSearch').value.trim().toLowerCase();
  const list=$('artistList');list.replaceChildren();

  if(!artistSupported()){list.innerHTML='<div class="artist-empty">更新程序后可用</div>';$('artistNew').disabled=true;return;}
  $('artistNew').disabled=artistBusy;$('artistQuicktag').hidden=!api.artist_open_quicktag;
  const shown=artistStyles.filter(item=>(artistSection==='all'||item.category===artistSection)&&
    (!query||artistSearchText(item).includes(query)));
  if(!shown.length){list.innerHTML='<div class="artist-empty">'+(artistStyles.length?'没有匹配的画师串':'还没有画师串')+'</div>';return;}
  for(const item of shown){
    const canDrag=!!(item.has_example||item.thumb);
    const zoomHint=canDrag?'点击放大查看例图（支持拖拽到右侧图库导入）':'无例图 · 点击查看详情';
    const card=document.createElement('article');card.className='artist-card'+(canDrag?' artist-draggable':'');card.dataset.id=item.id;
    card.draggable=canDrag;
    card.innerHTML=
      '<button type="button" class="artist-thumb" data-artist-zoom title="'+zoomHint+'" aria-label="'+zoomHint+'">'+(item.thumb?'<img draggable="false" alt="" src="'+item.thumb+'">':'<span>无例图</span>')+'</button>'+
      '<button type="button" class="artist-body" data-artist-preview title="点击查看详情与完整提示词" aria-label="点击查看详情与完整提示词"><strong>'+escapeHTML(artistLabel(item))+'</strong>'+(item.name?'<code>'+escapeHTML(item.text)+'</code>':'')+'</button>'+
      '<span class="artist-section-label" title="'+escapeHTML(item.source_path||'')+'">'+escapeHTML(artistCategories.find(c=>c.id===item.category)?.label||'待分类')+'</span>'+
      '<div class="artist-actions"><button type="button" class="quiet" data-artist-copy>复制</button><button type="button" class="quiet" data-artist-insert title="完整收藏先预览确认；纯画师串插入上次编辑的位置">填入</button><button type="button" class="quiet" data-artist-ai title="引用到 AI 编辑：画师串，模型支持看图时附上例图">AI</button><button type="button" class="text-btn" data-artist-edit title="编辑">✎</button><button type="button" class="text-btn artist-delete-x" data-artist-delete title="连续点击两下 × 直接删除" aria-label="删除画师串 '+escapeHTML(artistLabel(item))+'"'+(artistDeletingIds.has(item.id)?' disabled':'')+'>×</button></div>';
    list.append(card);
  }
}

async function loadArtistStyles(autoClassify=true){
  if(!artistSupported()){renderArtistStyles();return;}
  const version=++artistLoadVersion;
  const [items,categories]=await Promise.all([api.artist_styles(),api.artist_categories()]);
  if(version!==artistLoadVersion)return;
  artistStyles=items;artistCategories=categories;renderArtistStyles();
  if(autoClassify&&!artistClassifying&&items.some(item=>!item.section_known)){
    void classifyArtistStyles(true).catch(error=>toast('已有收藏分类失败：'+error.message+'；可点“整理已有”重试',true));
  }
}

async function classifyArtistStyles(automatic=false){
  if(artistClassifying)return;
  artistClassifying=true;$('artistClassify').disabled=true;
  try{
    const result=await api.artist_classify_saved();
    await loadArtistStyles(false);
    if(!automatic||result.changed)toast('已归类 '+result.changed+' 条，待分类 '+result.pending+' 条');
  }finally{artistClassifying=false;$('artistClassify').disabled=false;}
}

function artistItem(id){const item=artistStyles.find(entry=>entry.id===id);if(!item)throw new Error('这个画师串已删除');return item;}

function insertArtistText(text){
  const entries=promptEntries();
  let entry=chunkTarget&&entries.find(e=>e.id===chunkTarget.id);
  if(entry&&chunkTarget.identity&&chunkTarget.identity!==chunkTargetIdentity(entry))entry=null;
  if(!entry)entry=entries.find(e=>e.id===(workflowActive?'scene:positive':'base:positive'));
  if(!entry)throw new Error('找不到可插入的提示词框');
  if(entry.readOnly)throw new Error('「'+entry.title+'」已锁定，请先解锁');
  const current=promptEntryText(entry)||'';
  const same=chunkTarget&&chunkTarget.id===entry.id&&chunkTarget.value===current;
  const start=same?chunkTarget.start:current.length,end=same?chunkTarget.end:current.length;
  const before=current.slice(0,start),after=current.slice(end);
  const lead=before.trim()&&!/[,，]\s*$/.test(before)?', ':'';
  const tail=after.trim()&&!/^\s*[,，]/.test(after)?', ':'';
  const next=before+lead+text+tail+after;
  setPromptEntryText(entry,next);
  chunkEdited(entry);
  const caret=(before+lead+text).length;
  chunkTarget={id:entry.id,identity:chunkTargetIdentity(entry),field:entry.field,start:caret,end:caret,value:promptEntryText(entry)};
  toast('已插入到「'+entry.title+'」');
}

function artistPromptTags(){
  const tags=[];
  for(const entry of promptEntries()){
    if(entry.side!=='positive')continue;
    for(const part of String(promptEntryText(entry)||'').split(/[,，\n]/)){
      const tag=part.trim();
      if(/artist\s*:/i.test(tag)&&!tags.includes(tag))tags.push(tag);
    }
  }
  return tags;
}

function setArtistEditImage(src){
  $('artistEditImage').hidden=!src;$('artistEditEmpty').hidden=!!src;
  if(src)$('artistEditImage').src=src;else $('artistEditImage').removeAttribute('src');
  $('artistRemoveImage').hidden=!src;
}

function openArtistDialog(id=null){
  clearArtistDeleteArm();
  const item=id?artistItem(id):null;
  artistEdit={id:item?.id||'',source:null,remove:false,full:!!item?.prompt_data};
  $('artistDialogTitle').textContent=item?'编辑画师串':'新建画师串';
  $('artistCategory').replaceChildren(...artistCategories.map(category=>{
    const option=document.createElement('option');option.value=category.id;option.textContent=category.label;return option;
  }));
  $('artistCategory').value=item?.category||(artistSection==='all'?'pending':artistSection);
  artistEdit.category=$('artistCategory').value;
  $('artistName').value=item?.name||'';
  $('artistTextLabel').textContent=artistEdit.full?'完整提示词（JSON）':'画师串';
  $('artistText').value=item?artistCopyText(item):'';
  $('artistDelete').hidden=!item;
  if(item)$('artistDelete').setAttribute('aria-label','删除画师串 '+artistLabel(item));
  $('artistStatus').textContent='';
  $('artistUseCurrent').disabled=!selected||selected.missing;
  setArtistEditImage(item?.thumb||null);
  if(item?.has_example)api.artist_style_example(item.id).then(src=>{if(artistEdit&&artistEdit.id===item.id&&!artistEdit.source&&!artistEdit.remove)setArtistEditImage(src);}).catch(()=>{});
  $('artistFromPrompt').hidden=artistEdit.full||!artistPromptTags().length;
  $('artistDialog').showModal();
  $('artistText').focus();
}

function readArtistFile(file){
  if(!file||!file.type.startsWith('image/'))throw new Error('请选择图片文件');
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

async function useArtistFile(file){
  const url=await readArtistFile(file);
  artistEdit.source={kind:'bytes',data:url};artistEdit.remove=false;setArtistEditImage(url);
}

async function saveArtistDialog(){
  if(artistBusy)return;
  const value={id:artistEdit.id,name:$('artistName').value,text:$('artistText').value,image:artistEdit.remove?'remove':'keep'};
  if(!artistEdit.id||$('artistCategory').value!==artistEdit.category)value.category=$('artistCategory').value;
  if(!value.text.trim()){$('artistStatus').textContent='请填写画师串';$('artistText').focus();return;}
  artistBusy=true;$('artistSave').disabled=true;$('artistStatus').textContent='保存中…';
  try{
    if(artistEdit.full){
      value.prompt_data=JSON.parse(value.text);
      value.text=value.prompt_data.positive||'（完整提示词）';
    }
    const saved=await api.artist_style_save(value,artistEdit.source);
    if(!saved){$('artistStatus').textContent='';return;}
    const index=artistStyles.findIndex(item=>item.id===saved.id);
    if(index>=0)artistStyles[index]=saved;else artistStyles.unshift(saved);
    $('artistDialog').close();renderArtistStyles();toast(index>=0?'已更新画师串':'已保存画师串');
  }catch(error){$('artistStatus').textContent=error.message||String(error);}
  finally{artistBusy=false;$('artistSave').disabled=false;renderArtistStyles();}
}

function clearArtistDeleteArm(){
  if(!artistDeleteArm)return;
  const {button,title,label}=artistDeleteArm;
  artistDeleteArm=null;artistArmedDeleteId=null;
  button.classList.remove('is-armed');
  button.setAttribute('aria-pressed','false');
  button.title=title;button.setAttribute('aria-label',label);
  if(button.id==='artistDelete')button.textContent='删除';
}
async function deleteArtistStyle(id=artistEdit.id,button=$('artistDelete')){
  if(artistDeletingIds.has(id))return;
  if(artistArmedDeleteId!==id||artistDeleteArm.button!==button){
    clearArtistDeleteArm();artistArmedDeleteId=id;
    artistDeleteArm={button,title:button.title,label:button.getAttribute('aria-label')};
    button.classList.add('is-armed');button.setAttribute('aria-pressed','true');
    button.title=button.id==='artistDelete'?'再点一次删除':'再点一次 × 确认删除';
    button.setAttribute('aria-label',button.title+' · '+artistDeleteArm.label);
    if(button.id==='artistDelete')button.textContent='再点删除';
    return;
  }
  clearArtistDeleteArm();artistDeletingIds.add(id);button.disabled=true;
  try{
    await api.artist_style_delete(id);
    artistStyles=artistStyles.filter(entry=>entry.id!==id);
    if($('artistPreviewPanel').dataset.id===id)closeArtistPreview();
    if(artistEdit?.id===id&&$('artistDialog').open)$('artistDialog').close();
    renderArtistStyles();toast('已删除画师串');
  }finally{artistDeletingIds.delete(id);button.disabled=false;}
}

function renderArtistPromptRegions(item){
  const container=$('artistPreviewText');container.replaceChildren();
  const add=(label,text)=>{
    const section=document.createElement('section');section.className='artist-prompt-region';
    const heading=document.createElement('strong');heading.textContent=label;
    const content=document.createElement('pre');content.textContent=text||'（空）';
    section.append(heading,content);container.append(section);
  };
  if(!item.prompt_data){add('画师串',item.text);return;}
  add('画面正面',item.prompt_data.positive);add('画面负面',item.prompt_data.negative);
  item.prompt_data.characters.forEach((character,index)=>{
    const label='角色 '+(index+1)+' · '+character.name;
    add(label+' · 正面',character.positive);add(label+' · 负面',character.negative);
  });
}
async function showImportedArtist(id){
  const version=++artistImportViewVersion;
  await loadArtistStyles(false);
  if(version!==artistImportViewVersion)return;
  const item=artistItem(id);artistSection=item.category;$('artistSearch').value='';renderArtistStyles();
  if($('quicktagDialog').open)$('quicktagDialog').close();
  $('artistPreviewText').closest('details').open=true;
  await previewArtistStyle(id);
}

function zoomArtistStyle(id){
  const item=artistItem(id);
  if(!item.has_example&&!item.thumb)return previewArtistStyle(id);
  const stepList=[...$('artistList').querySelectorAll('.artist-card')].map(card=>artistItem(card.dataset.id)).filter(entry=>entry.has_example||entry.thumb);
  openArtistImagePreview(item,stepList,id=>api.artist_style_example(id));
}

async function previewArtistStyle(id){
  const item=artistItem(id);
  $('artistPreviewTitle').textContent=artistLabel(item);
  renderArtistPromptRegions(item);
  $('artistPreviewText').closest('details').open=true;
  $('artistPreviewCopy').textContent=item.prompt_data?'复制完整':'复制画师串';
  $('artistPreviewInsert').textContent=item.prompt_data?'填入完整':'填入画稿';
  $('artistPreviewPanel').dataset.id=id;
  showArtistPanel(false);
  $('artistPreviewImage').hidden=!item.thumb;$('artistPreviewImage').src=item.thumb||'';
  $('artistPreviewImage').draggable=!!(item.has_example||item.thumb);
  $('artistPreviewImage').title='点击放大观看 · 可拖到右侧图库导入';
  $('artistPreviewImage').alt=artistLabel(item);
  $('artistPreviewPanel').hidden=false;
  $('artistPanel').classList.add('artist-preview-open');
  if(item.has_example){const src=await api.artist_style_example(id);if(!$('artistPreviewPanel').hidden&&$('artistPreviewPanel').dataset.id===id){$('artistPreviewImage').src=src;$('artistPreviewImage').hidden=false;}}
}

function showArtistPanel(focus=true){
  $('artistPanel').hidden=false;
  document.querySelector('.editor').classList.add('artist-browser-open');
  $('artistQuickBtn').setAttribute('aria-expanded','true');
  if(focus)$('artistSearch').focus();
}
function closeArtistPanel(){
  clearArtistDeleteArm();
  $('artistPanel').hidden=true;
  document.querySelector('.editor').classList.remove('artist-browser-open');
  $('artistQuickBtn').setAttribute('aria-expanded','false');
}
function closeArtistPreview(){ $('artistPreviewPanel').hidden=true;$('artistPanel').classList.remove('artist-preview-open'); }

function bindArtistStyles(){
  const cancelOutsideDelete=event=>{
    if(artistDeleteArm&&!artistDeleteArm.button.contains(event.target))clearArtistDeleteArm();
  };
  document.addEventListener('pointerdown',cancelOutsideDelete,true);
  document.addEventListener('click',cancelOutsideDelete,true);
  document.addEventListener('keydown',event=>{if(event.key==='Escape')clearArtistDeleteArm();});
  $('artistDialog').addEventListener('close',clearArtistDeleteArm);
  $('artistDialog').addEventListener('input',clearArtistDeleteArm);
  $('artistSearch').oninput=()=>{
    clearArtistDeleteArm();closeArtistPreview();clearTimeout(artistSearchTimer);
    artistSearchTimer=setTimeout(renderArtistResults,100);
  };
  $('artistSections').onclick=event=>{const button=event.target.closest('[data-section]');if(button){artistSection=button.dataset.section;closeArtistPreview();renderArtistStyles();}};
  $('artistClassify').onclick=()=>void classifyArtistStyles().catch(error=>toast('分类失败：'+error.message,true));
  $('artistNew').onclick=()=>openArtistDialog();
  $('artistQuickBtn').onclick=()=>{$('artistPanel').hidden?showArtistPanel():closeArtistPanel();};
  $('artistBack').onclick=closeArtistPanel;
  $('artistPreviewClose').onclick=closeArtistPreview;
  $('artistImportNew').onclick=()=>{openArtistDialog();$('artistFileInput').click();};
  $('artistQuicktag').hidden=true;
  $('artistQuicktag').onclick=()=>void api.artist_open_quicktag().catch(error=>toast('打开法典图鉴失败：'+error.message,true));
  $('artistList').onclick=event=>{
    const card=event.target.closest('.artist-card');if(!card)return;
    const id=card.dataset.id;
    try{
      const deleteButton=event.target.closest('[data-artist-delete]');
      if(deleteButton){void deleteArtistStyle(id,deleteButton).catch(error=>toast(error.message,true));return;}
      if(event.target.closest('[data-artist-zoom],[data-artist-preview]')){
        if(performance.now()<artistIgnoreClickUntil)return;
        if(event.target.closest('[data-artist-zoom]'))void Promise.resolve(zoomArtistStyle(id)).catch(error=>toast(error.message,true));
        else void previewArtistStyle(id).catch(error=>toast(error.message,true));
        return;
      }
      if(event.target.closest('[data-artist-insert]')){insertArtistItem(artistItem(id));return;}
      if(event.target.closest('[data-artist-edit]')){openArtistDialog(id);return;}
      if(event.target.closest('[data-artist-ai]')){void referArtistToAI(id).catch(error=>toast(error.message||String(error),true));return;}
      if(event.target.closest('[data-artist-copy]')){copyText(artistCopyText(artistItem(id)));toast('已复制收藏：'+artistLabel(artistItem(id)));}
    }catch(error){toast(error.message||String(error),true);}
  };
  $('artistPreviewImage').onclick=()=>{
    if(performance.now()<artistIgnoreClickUntil)return;
    zoomArtistStyle($('artistPreviewPanel').dataset.id);
  };
  $('artistPreviewImage').onkeydown=event=>{
    if(event.key==='Enter'||event.key===' '){event.preventDefault();$('artistPreviewImage').click();}
  };
  for(const node of [$('artistList'),$('artistPreviewImage')])node.addEventListener('pointerdown',()=>{
    if(!artistGalleryDrag)artistIgnoreClickUntil=0;
  });
  // 点击按钮前记住光标所在的提示词框，插入时不丢位置
  $('artistList').addEventListener('pointerdown',event=>{if(event.target.closest('[data-artist-insert]'))event.preventDefault();});
  $('artistSave').onclick=()=>void saveArtistDialog();
  $('artistDelete').onclick=()=>void deleteArtistStyle().catch(error=>{$('artistStatus').textContent=error.message;});
  $('artistUseCurrent').onclick=()=>{
    if(!selected||selected.missing)return;
    artistEdit.source={kind:'gallery',id:selected.id};artistEdit.remove=false;setArtistEditImage(selected.image);
    if(!$('artistName').value.trim()&&selected.title)$('artistName').placeholder=selected.title;
  };
  $('artistImport').onclick=()=>$('artistFileInput').click();
  $('artistFileInput').onchange=async()=>{
    const file=$('artistFileInput').files[0];$('artistFileInput').value='';
    if(file)try{await useArtistFile(file);}catch(error){$('artistStatus').textContent=error.message;}
  };
  $('artistRemoveImage').onclick=()=>{artistEdit.source=null;artistEdit.remove=true;setArtistEditImage(null);};
  $('artistFromPrompt').onclick=()=>{
    const tags=artistPromptTags();if(!tags.length)return;
    const current=$('artistText').value.trim();
    $('artistText').value=current?current+', '+tags.filter(tag=>!current.includes(tag)).join(', '):tags.join(', ');
    $('artistText').value=$('artistText').value.replace(/,\s*$/,'');
  };
  const zone=$('artistDropZone');
  zone.ondragover=event=>{event.preventDefault();zone.classList.add('dragover');};
  zone.ondragleave=()=>zone.classList.remove('dragover');
  zone.ondrop=async event=>{
    event.preventDefault();event.stopPropagation();zone.classList.remove('dragover');
    try{await useArtistFile(event.dataTransfer.files[0]);}catch(error){$('artistStatus').textContent=error.message;}
  };
  zone.onclick=()=>$('artistFileInput').click();
  $('artistDialog').addEventListener('paste',async event=>{
    const file=[...(event.clipboardData?.files||[])].find(f=>f.type.startsWith('image/'));
    if(!file)return;
    event.preventDefault();
    try{await useArtistFile(file);}catch(error){$('artistStatus').textContent=error.message;}
  });
  $('artistText').onkeydown=event=>{if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();void saveArtistDialog();}};
  $('artistPreviewCopy').onclick=()=>{try{copyText(artistCopyText(artistItem($('artistPreviewPanel').dataset.id)));toast('已复制收藏');}catch(error){toast(error.message,true);}};
  $('artistPreviewInsert').onclick=()=>{try{insertArtistItem(artistItem($('artistPreviewPanel').dataset.id));closeArtistPreview();}catch(error){toast(error.message,true);}};
  $('artistPreviewAI').onclick=()=>{const id=$('artistPreviewPanel').dataset.id;closeArtistPreview();void referArtistToAI(id).catch(error=>toast(error.message||String(error),true));};
  $('artistPreviewEdit').onclick=()=>{const id=$('artistPreviewPanel').dataset.id;closeArtistPreview();openArtistDialog(id);};
  document.addEventListener('keydown',event=>{
    if(event.altKey&&!event.ctrlKey&&!event.shiftKey&&(event.key==='a'||event.key==='A')){event.preventDefault();showArtistPanel();}
  });
  bindQuickTagEntry();
  bindArtistGalleryDrop();
  void loadArtistStyles().catch(error=>toast('画师串读取失败：'+error.message,true));
}

function artistViewerDropHint(){
  const viewer=document.querySelector('section.viewer');
  if(!viewer)return null;
  let hint=$('artistGalleryDropHint');
  if(!hint){
    hint=document.createElement('div');hint.id='artistGalleryDropHint';hint.className='artist-gallery-drop-hint';hint.hidden=true;
    viewer.append(hint);
  }
  return hint;
}
function clearArtistGalleryDrag(){
  artistIgnoreClickUntil=performance.now()+300;
  artistGalleryDrag=null;
  const viewer=document.querySelector('section.viewer');
  if(viewer){
    viewer.classList.remove('artist-drop-ready','artist-drop-hover');
    viewer.querySelectorAll('.artist-folder-hover').forEach(node=>node.classList.remove('artist-folder-hover'));
  }
  document.querySelectorAll('.artist-card.dragging,#artistPreviewImage.dragging').forEach(node=>node.classList.remove('dragging'));
  const hint=$('artistGalleryDropHint');if(hint){hint.hidden=true;hint.textContent='';}
}
function startArtistGalleryDrag(item,sourceNode,event){
  if(artistImportingToGallery||!(item.has_example||item.thumb)){event.preventDefault();return;}
  artistGalleryDrag={id:item.id,label:artistLabel(item),hasPromptData:!!item.prompt_data};
  artistIgnoreClickUntil=Infinity;
  sourceNode.classList.add('dragging');
  event.dataTransfer.effectAllowed='copy';
  event.dataTransfer.setData(ARTIST_DRAG_MIME,item.id);
  event.dataTransfer.setData('text/plain',artistLabel(item));
  const viewer=document.querySelector('section.viewer');
  if(viewer)viewer.classList.add('artist-drop-ready');
  const hint=artistViewerDropHint();
  if(hint){hint.hidden=false;hint.textContent='拖到右侧图片区松手导入「'+artistLabel(item)+'」';}
}
async function importArtistToGallery(id,folder=null){
  if(artistImportingToGallery)return;
  if(!api||!api.artist_style_import_to_gallery)throw new Error('更新程序后可用');
  artistImportingToGallery=true;
  try{
    const result=await api.artist_style_import_to_gallery(id,folder);
    await revealImage(result.id);
    if(!workflowActive)await reuseImage();
    const dest=folder!==null?'「'+(folder||'未分类')+'」':'右侧图片';
    toast((result.existed?'右侧已有此图，已定位：':'已导入到'+dest+'：')+result.title);
  }finally{artistImportingToGallery=false;}
}
function bindArtistGalleryDrop(){
  const list=$('artistList'),previewImg=$('artistPreviewImage'),viewer=document.querySelector('section.viewer');
  if(list){
    list.addEventListener('dragstart',event=>{
      const card=event.target.closest('.artist-card');
      if(event.target.closest('.artist-actions')){event.preventDefault();return;}
      if(!card)return;
      try{startArtistGalleryDrag(artistItem(card.dataset.id),card,event);}catch{event.preventDefault();}
    });
    list.addEventListener('dragend',clearArtistGalleryDrag);
  }
  if(previewImg){
    previewImg.addEventListener('dragstart',event=>{
      const id=$('artistPreviewPanel')?.dataset.id;
      if(!id){event.preventDefault();return;}
      try{startArtistGalleryDrag(artistItem(id),previewImg,event);}catch{event.preventDefault();}
    });
    previewImg.addEventListener('dragend',clearArtistGalleryDrag);
  }
  if(!viewer||viewer.dataset.artistDropBound)return;
  viewer.dataset.artistDropBound='1';
  const accepts=event=>!!artistGalleryDrag&&!artistImportingToGallery&&[...(event.dataTransfer?.types||[])].includes(ARTIST_DRAG_MIME);
  const folderAt=target=>{
    const capsule=target?.closest?.('.folder-capsule[data-folder]');
    if(!capsule)return {capsule:null,folder:null};
    try{return {capsule,folder:JSON.parse(capsule.dataset.folder)};}catch{return {capsule:null,folder:null};}
  };
  const onOver=event=>{
    if(!accepts(event))return;
    event.preventDefault();event.stopPropagation();
    event.dataTransfer.dropEffect='copy';
    viewer.classList.add('artist-drop-hover');
    const {capsule,folder}=folderAt(event.target);
    viewer.querySelectorAll('.artist-folder-hover').forEach(node=>{if(node!==capsule)node.classList.remove('artist-folder-hover');});
    if(capsule)capsule.classList.add('artist-folder-hover');
    const hint=artistViewerDropHint();
    if(hint){
      hint.hidden=false;
      hint.textContent=folder!==null
        ? '松手导入「'+artistGalleryDrag.label+'」到「'+(folder||'未分类')+'」'
        : '松手导入「'+artistGalleryDrag.label+'」到右侧图片（'+(artistGalleryDrag.hasPromptData?'含完整提示词':'含画师串')+'）';
    }
  };
  viewer.addEventListener('dragenter',onOver);
  viewer.addEventListener('dragover',onOver);
  viewer.addEventListener('dragleave',event=>{
    if(!artistGalleryDrag)return;
    if(viewer.contains(event.relatedTarget))return;
    const rect=viewer.getBoundingClientRect();
    if(event.relatedTarget===null&&event.clientX>=rect.left&&event.clientX<rect.right&&event.clientY>=rect.top&&event.clientY<rect.bottom)return;
    viewer.classList.remove('artist-drop-hover');
    viewer.querySelectorAll('.artist-folder-hover').forEach(node=>node.classList.remove('artist-folder-hover'));
    const hint=$('artistGalleryDropHint');
    if(hint&&artistGalleryDrag)hint.textContent='拖到右侧图片区松手导入「'+artistGalleryDrag.label+'」';
  });
  viewer.addEventListener('drop',event=>{
    if(!accepts(event))return;
    event.preventDefault();event.stopPropagation();
    const drag=artistGalleryDrag,{folder}=folderAt(event.target);
    clearArtistGalleryDrag();
    void importArtistToGallery(drag.id,folder).catch(error=>toast(error.message||String(error),true));
  });
}



// ---------- 引用给 AI 编辑 ----------
function dataUrlFile(url,name){
  const [head,body]=url.split(',',2),mime=(head.match(/^data:([^;]+)/)||[])[1]||'image/png';
  const bytes=Uint8Array.from(atob(body),c=>c.charCodeAt(0));
  return new File([bytes],name+'.'+(mime.split('/')[1]||'png').replace('jpeg','jpg'),{type:mime});
}
function revealChatPanel(){
  const body=document.body;
  if(body.classList.contains('ai-hidden')||body.classList.contains('focus-editor')){
    body.classList.remove('ai-hidden','focus-editor');
    $('toggleAI').setAttribute('aria-pressed','true');
  }
  showLeftPanel('chat');
}
async function referToAI(text,image=null,imageName='参考图'){
  const scope=aiAttachmentScope();
  revealChatPanel();
  const input=$('chatInput'),current=input.value.replace(/\s+$/,'');
  input.value=current?current+'\n'+text:text;
  input.dispatchEvent(new Event('input',{bubbles:true}));stashChatConversationDraft();
  input.focus();input.setSelectionRange(input.value.length,input.value.length);input.scrollTop=input.scrollHeight;
  if(!image){toast('已引用到 AI 输入框');return;}
  aiAttachmentPending.set(scope.key,(aiAttachmentPending.get(scope.key)||0)+1);
  try{
    const src=await image;
    await importAIFiles([dataUrlFile(src,imageName.replace(/[\\/:*?"<>|]/g,'_').slice(0,40)||'参考图')],scope);
    toast(scope.key!==aiAttachmentScope().key?'文字和例图已保留在原对话':aiOptionsReady()&&aiOptions.image_input===false?'例图已保留；当前模型不支持图片，请换看图模型':'已引用到 AI：文字 + 例图');
  }finally{
    const pending=aiAttachmentPending.get(scope.key)-1;
    if(pending)aiAttachmentPending.set(scope.key,pending);else aiAttachmentPending.delete(scope.key);
  }
}
async function referArtistToAI(id){
  const item=artistItem(id);
  const image=item.has_example?api.artist_style_example(item.id):null;
  await referToAI(item.prompt_data?'参考「'+artistLabel(item)+'」的完整提示词：\n'+artistCopyText(item):'参考画风「'+artistLabel(item)+'」，画师串：'+item.text,image,artistLabel(item));
}

// ---------- 法典图鉴送来的词条（可自由勾选画师串 / 正面 / 负面 / 角色） ----------
let quicktagEntry=null,quicktagParts=[];
const QT_PICK_KEY='novelai-desk-quicktag-pick';
function splitArtistTags(text){
  const artist=[],rest=[];
  for(const piece of String(text||'').split(/[,，\n]/)){const tag=piece.trim();if(!tag)continue;(/artist\s*:/i.test(tag)?artist:rest).push(tag);}
  return {artist:[...new Set(artist)].join(', '),rest:rest.join(', ')};
}
function quicktagArtistTags(entry){return splitArtistTags(entry.positive).artist;}
function quicktagBuildParts(entry){
  const parts=[],split=splitArtistTags(entry.positive);
  if(split.artist)parts.push({id:'artist',kind:'artist',label:'画师串',text:split.artist});
  if(split.rest)parts.push({id:'positive',kind:'positive',label:split.artist?'正面（不含画师串）':'正面',text:split.rest});
  if(entry.negative)parts.push({id:'negative',kind:'negative',label:'负面',text:entry.negative});
  entry.characters.forEach((c,i)=>{
    if(c.positive)parts.push({id:'c'+i+'p',kind:'charPositive',slot:i,label:c.name+' · 正面',text:c.positive});
    if(c.negative)parts.push({id:'c'+i+'n',kind:'charNegative',slot:i,label:c.name+' · 负面',text:c.negative});
  });
  return parts;
}
function quicktagSavedPick(){try{const v=JSON.parse(localStorage.getItem(QT_PICK_KEY)||'null');return v&&typeof v==='object'?v:null;}catch{return null;}}
function quicktagRememberPick(){
  const kinds={};for(const part of quicktagParts)kinds[part.kind]=(kinds[part.kind]||false)||$('qtPick_'+part.id).checked;
  try{localStorage.setItem(QT_PICK_KEY,JSON.stringify(kinds));}catch{}
}
function quicktagSelected(){return quicktagParts.filter(part=>$('qtPick_'+part.id)?.checked);}
function quicktagSelectionText(parts=quicktagSelected()){
  if(parts.length===1)return parts[0].text;
  return parts.map(part=>part.label+'：'+part.text).join('\n');
}
function quicktagSyncActions(){
  const picked=quicktagSelected(),none=!picked.length;
  for(const id of ['qtApply','qtRefer','qtCopyAll'])$(id).disabled=none;
  $('qtPickCount').textContent=none?'未选择':'已选 '+picked.length+' / '+quicktagParts.length;
  document.querySelectorAll('.qt-block').forEach(block=>block.classList.toggle('picked',!!$('qtPick_'+block.dataset.part)?.checked));
}
function quicktagSetPick(test){for(const part of quicktagParts)$('qtPick_'+part.id).checked=test(part);quicktagSyncActions();quicktagRememberPick();}
function receiveQuickTagEntry(entry){
  quicktagEntry=entry;quicktagParts=quicktagBuildParts(entry);
  const pick=quicktagSavedPick();
  $('qtTitle').textContent=entry.title||'法典图鉴词条';
  $('qtPath').textContent=entry.path||'';
  $('qtImage').hidden=!entry.image;
  if(entry.image)$('qtImage').src=entry.image;else $('qtImage').removeAttribute('src');
  if(entry.image_notice)toast(entry.image_notice,true);
  $('qtBlocks').innerHTML=quicktagParts.map(part=>{
    const checked=pick&&Object.hasOwn(pick,part.kind)?pick[part.kind]:true;
    return '<section class="qt-block qt-'+part.kind+'" data-part="'+part.id+'"><header><label><input type="checkbox" id="qtPick_'+part.id+'"'+(checked?' checked':'')+'><strong>'+escapeHTML(part.label)+'</strong></label><button type="button" class="text-btn" data-qt-copy="'+part.id+'">复制</button></header><pre>'+escapeHTML(part.text)+'</pre></section>';
  }).join('')+(entry.note?'<details class="qt-note"><summary>备注</summary><pre>'+escapeHTML(entry.note)+'</pre></details>':'');
  if(!quicktagParts.length)$('qtBlocks').innerHTML='<div class="artist-empty">这条没有提示词</div>';
  $('qtOnlyArtist').hidden=!quicktagParts.some(part=>part.kind==='artist');
  $('qtSaveArtist').hidden=!quicktagArtistTags(entry)||!artistSupported();
  quicktagSyncActions();
  for(const id of ['imagePreviewDialog','artistDialog','promptPasteDialog'])if($(id).open)$(id).close();
  if(!$('quicktagDialog').open)$('quicktagDialog').showModal();
}
function quicktagPositiveEntry(){return promptEntries().find(e=>e.id===(workflowActive?'scene:positive':'base:positive'));}
function quicktagMergeTags(current,addition){
  const have=new Set(String(current||'').split(/[,，\n]/).map(t=>t.trim().toLowerCase()).filter(Boolean));
  const extra=addition.split(/,\s*/).filter(t=>t&&!have.has(t.trim().toLowerCase()));
  if(!extra.length)return current;
  return String(current||'').trim()?String(current).replace(/[\s,，]*$/,'')+', '+extra.join(', '):extra.join(', ');
}
function quicktagImportData(){
  const picked=quicktagSelected(),has=kind=>picked.find(part=>part.kind===kind),data={characters:[]};
  const artist=has('artist'),rest=has('positive');
  if(rest)data.positive=artist||!quicktagArtistTags(quicktagEntry)?quicktagEntry.positive:rest.text;
  else if(artist){const entry=quicktagPositiveEntry();data.positive=quicktagMergeTags(entry?promptEntryText(entry):'',artist.text);}
  if(has('negative'))data.negative=has('negative').text;
  const chosen=picked.filter(part=>part.kind==='charPositive'||part.kind==='charNegative');
  if(chosen.length){
    const existing=workflowActive?workflowScene().basis.characters.length:draft.characters.length;
    const slots=Math.max(existing,...chosen.map(part=>part.slot+1));
    for(let i=0;i<slots;i++){
      const item={};
      for(const part of chosen)if(part.slot===i)item[part.kind==='charPositive'?'positive':'negative']=part.text;
      if(i>=existing&&!Object.keys(item).length)continue;
      if(i>=existing)item.name=quicktagEntry.characters[i]?.name&&!/^char\s*\d+$/i.test(quicktagEntry.characters[i].name)?quicktagEntry.characters[i].name:'角色 '+(i+1);
      data.characters.push(item);
    }
  }
  return data;
}
function bindQuickTagEntry(){
  $('qtCopyFull').onclick=()=>copyText(quicktagFullText());
  $('qtApplyFull').onclick=()=>{const text=quicktagFullText();$('quicktagDialog').close();closeArtistPanel();openPromptPaste(text);};
  $('qtReferFull').onclick=async()=>{
    const entry=quicktagEntry,text=quicktagFullText();$('quicktagDialog').close();
    try{await referToAI('参考「'+(entry.title||'法典图鉴')+'」的完整提示词：\n'+text,entry.image,entry.title||'同款');}
    catch(error){toast(error.message||String(error),true);}
  };
  $('qtSaveFull').onclick=async()=>{
    const entry=quicktagEntry;
    try{
      const result=await api.artist_save_quicktag(entry.source_url);
      await loadArtistStyles(false);toast((result.status==='exists'?'已保存，无需重复保存：':'已完整保存到本地：')+'['+result.category+'] '+entry.title+(result.text?'\n'+result.text:''));
    }catch(error){toast(error.message||String(error),true);}
  };
  $('qtBlocks').onclick=event=>{
    const b=event.target.closest('[data-qt-copy]');
    if(b){const part=quicktagParts.find(p=>p.id===b.dataset.qtCopy);if(part)copyText(part.text);}
  };
  $('qtBlocks').onchange=()=>{quicktagSyncActions();quicktagRememberPick();};
  $('qtPickAll').onclick=()=>quicktagSetPick(()=>true);
  $('qtOnlyArtist').onclick=()=>quicktagSetPick(part=>part.kind==='artist');
  $('qtPickNone').onclick=()=>quicktagSetPick(()=>false);
  $('qtCopyAll').onclick=()=>copyText(quicktagSelectionText());
  $('qtApply').onclick=()=>{
    const data=quicktagImportData();
    $('quicktagDialog').close();closeArtistPanel();
    openPromptPaste(JSON.stringify(data,null,2));
  };
  $('qtRefer').onclick=async()=>{
    const e=quicktagEntry,picked=quicktagSelected();$('quicktagDialog').close();
    const onlyArtist=picked.length===1&&picked[0].kind==='artist';
    const text=onlyArtist?'参考画风「'+(e.title||'法典图鉴')+'」，画师串：'+picked[0].text:'参考同款「'+(e.title||'法典图鉴')+'」的提示词：\n'+picked.map(part=>part.label+'：'+part.text).join('\n');
    try{await referToAI(text,e.image,e.title||'同款');}
    catch(error){toast(error.message||String(error),true);}
  };
  $('qtSaveArtist').onclick=async()=>{
    const e=quicktagEntry,tags=quicktagArtistTags(e);
    try{
      const saved=await api.artist_style_save({id:'',name:e.title.slice(0,80),text:tags,image:'keep',source:e.filename,category:e.section.category.startsWith('v5_')?'v5_artist':'legacy'},e.image?{kind:'bytes',data:e.image}:null);
      if(saved){const i=artistStyles.findIndex(x=>x.id===saved.id);if(i>=0)artistStyles[i]=saved;else artistStyles.unshift(saved);renderArtistStyles();}
      toast('已存入画师串库：'+tags);
    }catch(error){toast(error.message||String(error),true);}
  };
}

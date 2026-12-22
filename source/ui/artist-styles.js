// 本地完整收藏与例图：中间分区浏览，可完整填入、引用 AI 或直接拖入右侧图片区。
let artistStyles=[],artistEdit=null,artistBusy=false;
// The public UI uses a different loopback port on each launch.
let artistAiImageEnabled=true;
function artistIncludeExampleForAI(){
  return artistAiImageEnabled;
}
function syncArtistAiImageToggle(){
  const button=$('artistAiImageToggle');
  const on=artistIncludeExampleForAI();
  button.classList.toggle('is-on',on);
  button.setAttribute('aria-checked',String(on));
  button.textContent=on?'AI 附例图 · 开':'AI 附例图 · 关';
  button.title=on?'当前开启：画师串、法典或拖图引用到 AI 时，填入完整正负面、全部角色提示词并附带例图（点此关闭插图）':'当前关闭：不插入例图，仍完整填入画面正负面与全部角色提示词（点此恢复附带例图）';
}
async function toggleArtistAiImage(){
  const button=$('artistAiImageToggle');
  button.disabled=true;
  try{
    artistAiImageEnabled=await api.save_artist_ai_image(!artistAiImageEnabled);
    syncArtistAiImageToggle();
  }catch(error){toast(error.message,true);}
  finally{button.disabled=false;}
}
let artistArmedDeleteId=null,artistDeleteArm=null;
const artistDeletingIds=new Set();
let artistCategories=[],artistSection='all',artistClassifying=false,artistLoadVersion=0,artistImportViewVersion=0;
let artistGalleryDrag=null,artistImportingToGallery=false,artistIgnoreClickUntil=0;
const ARTIST_DRAG_MIME='application/x-novelai-artist';

function artistSupported(){return !!(api&&api.artist_styles);}
function artistLabel(item){return item.name||item.text;}
function artistHasExample(item){return !!(item.has_example||item.thumb);}
function artistSectionLabel(item){return artistCategories.find(c=>c.id===item.category)?.label||'待分类';}
function artistReference(item){
  const valid=!['ambiguous','missing'].includes(item.site_match);
  return (valid&&item.site_prompt)||item.prompt_data||item.ai_reference;
}
function artistCopyText(item){return item.prompt_data?JSON.stringify(artistReference(item),null,2):item.text;}
function insertArtistItem(item){if(item.prompt_data)openPromptPaste(artistCopyText(item));else insertArtistText(item.text);closeArtistPanel();}
function quicktagFullData(entry=quicktagEntry){
  return {positive:entry.positive,negative:entry.negative,characters:entry.characters.map(c=>({name:c.name,positive:c.positive,negative:c.negative}))};
}
function quicktagFullText(entry=quicktagEntry){return JSON.stringify(quicktagFullData(entry),null,2);}

function artistCategoryCounts(items){
  const counts=new Map([['all',items.length]]);
  for(const item of items)counts.set(item.category,(counts.get(item.category)||0)+1);
  return counts;
}
let artistEmptyExpanded=false;
function renderArtistSections(){
  const counts=artistCategoryCounts(artistStyles);
  const nav=$('artistSections');nav.replaceChildren();
  let empty=0;
  for(const option of [{id:'all',label:'全部'},...artistCategories]){
    if(!counts.has(option.id)&&option.id!==artistSection){
      empty++;
      if(!artistEmptyExpanded)continue;
    }
    const button=document.createElement('button');button.type='button';button.dataset.section=option.id;
    button.textContent=option.label+' '+(counts.get(option.id)||0);
    button.classList.toggle('is-empty',!counts.has(option.id));
    button.setAttribute('aria-pressed',String(option.id===artistSection));nav.append(button);
  }
  if(!empty){artistEmptyExpanded=false;return;}
  const toggle=document.createElement('button');
  toggle.type='button';toggle.dataset.artistToggleEmpty='';
  toggle.setAttribute('aria-expanded',String(artistEmptyExpanded));
  toggle.textContent=artistEmptyExpanded?'收起空分区 ▴':'空分区 ('+empty+') ▾';
  nav.append(toggle);
}

const artistSearchIndex=new WeakMap();
let artistSearchTimer;
function artistSearchText(item){
  if(!artistSearchIndex.has(item))artistSearchIndex.set(item,(item.name+'\n'+item.text+'\n'+(artistReference(item)?quicktagFullText(artistReference(item)):'')+'\n'+(item.source_path||'')).toLowerCase());
  return artistSearchIndex.get(item);
}
function renderArtistStyles(){
  clearTimeout(artistSearchTimer);
  clearArtistDeleteArm();
  $('artistCount').textContent=artistStyles.length;
  renderArtistSections();
  renderArtistResults();
  syncReferenceArtists();
}
function renderArtistResults(){
  const query=$('artistSearch').value.trim().toLowerCase();
  const list=$('artistList');list.replaceChildren();
  const rolling=!$('artistRollPanel').hidden;
  if(rolling)syncArtistRollMarks();

  if(!artistSupported()){list.innerHTML='<div class="artist-empty">更新程序后可用</div>';$('artistNew').disabled=true;return;}
  $('artistNew').disabled=artistBusy;$('artistQuicktag').hidden=!api.artist_open_quicktag;
  const shown=artistStyles.filter(item=>(artistSection==='all'||item.category===artistSection)&&
    (!query||artistSearchText(item).includes(query)));
  if(!shown.length){list.innerHTML='<div class="artist-empty">'+(artistStyles.length?'没有匹配的画师串':'还没有画师串')+'</div>';return;}
  for(const item of shown){
    const zoomHint=item.has_example||item.thumb?'点击放大查看例图 · 拖到右侧图库导入或拖到 AI 助手引用':'无例图 · 点击查看详情或拖到 AI 助手引用';
    const card=document.createElement('article');card.className='artist-card artist-draggable';card.dataset.id=item.id;
    card.draggable=true;
    card.innerHTML=
      '<button type="button" class="artist-thumb" data-artist-zoom title="'+zoomHint+'" aria-label="'+zoomHint+'">'+(item.thumb?'<img draggable="false" alt="" src="'+item.thumb+'">':'<span>无例图</span>')+'</button>'+
      '<button type="button" class="artist-body" data-artist-preview title="点击查看详情与完整提示词" aria-label="点击查看详情与完整提示词"><strong>'+escapeHTML(artistLabel(item))+'</strong>'+(item.name?'<code>'+escapeHTML(item.text)+'</code>':'')+'</button>'+
      '<span class="artist-section-label" title="'+escapeHTML(item.source_path||'')+'">'+(item.site_match==='ambiguous'?'来源待确认 · ':'')+escapeHTML(artistSectionLabel(item))+'</span>'+
      '<div class="artist-actions"><button type="button" class="quiet" data-artist-copy>复制</button><button type="button" class="quiet" data-artist-insert title="完整收藏先预览确认；纯画师串插入上次编辑的位置">填入</button><button type="button" class="quiet" data-artist-ai title="引用全部已有正负面及角色词到 AI，模型支持看图时附上例图">AI</button>'+
      (artistHasExample(item)?'<button type="button" class="quiet" data-artist-reference title="将例图设为精确参考图">参考</button>':'')+
      '<button type="button" class="text-btn" data-artist-edit title="编辑">✎</button><button type="button" class="text-btn artist-delete-x" data-artist-delete title="连续点击两下 × 直接删除" aria-label="删除画师串 '+escapeHTML(artistLabel(item))+'"'+(artistDeletingIds.has(item.id)?' disabled':'')+'>×</button></div>';
    if(rolling)addArtistRollControls(card,item);
    list.append(card);
  }
}

async function refreshArtistAfterGallerySave(){
  if(!artistSupported())return;
  try{await loadArtistStyles(false);}
  catch(error){toast('画师串列表刷新失败：'+error.message,true);}
}

async function loadArtistStyles(autoClassify=true){
  if(!artistSupported()){renderArtistStyles();return;}
  const version=++artistLoadVersion;
  const [items,categories]=await Promise.all([api.artist_styles(),api.artist_categories()]);
  if(version!==artistLoadVersion)return;
  artistStyles=items;artistCategories=categories;renderArtistStyles();
  if(autoClassify&&api.artist_sync_site_prompts&&items.some(item=>!item.site_match&&!item.reference_detached)){
    void syncArtistPrompts().catch(error=>toast('网站提示词暂未补全：'+error.message+'；可点「补全提示词」重试',true));
  }
  if(autoClassify&&!artistClassifying&&items.some(item=>!item.section_known&&!item.reference_detached)){
    void classifyArtistStyles(true).catch(error=>toast('已有收藏分类失败：'+error.message+'；可点“整理已有”重试',true));
  }
}

async function syncArtistPrompts(refresh=false){
  const button=$('artistSyncPrompts');
  if(button.disabled)return;
  button.disabled=true;button.textContent='核对中…';
  try{
    const r=await api.artist_sync_site_prompts(refresh);
    await loadArtistStyles(false);
    const preview=$('artistPreviewPanel');
    const item=artistStyles.find(i=>i.id===preview.dataset.id);
    if(item&&!preview.hidden)renderArtistPromptRegions(item);
    if(refresh||r.added)toast('核对 '+r.checked+' 条，匹配 '+r.matched+'，补全 '+r.added+
      '；多种结果 '+r.ambiguous+'，未找到 '+r.missing+'，保留本地差异 '+r.conflict+'。');
  }finally{button.disabled=false;button.textContent='补全提示词';}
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
    const tag=splitArtistTags(promptEntryText(entry)).artist;
    if(tag&&!tags.includes(tag))tags.push(tag);
  }
  return tags;
}

function setArtistEditImage(src){
  $('artistEditImage').hidden=!src;$('artistEditEmpty').hidden=!!src;
  if(src)$('artistEditImage').src=src;else $('artistEditImage').removeAttribute('src');
  $('artistRemoveImage').hidden=!src;
}

function replaceArtistExample(source,src){
  ++artistEdit.readVersion;
  artistEdit.source=source;artistEdit.remove=!source;
  $('artistSave').disabled=artistBusy;$('artistStatus').textContent='';
  setArtistEditImage(src);
  syncArtistReferenceChoice();
}

function syncArtistReferenceChoice(){
  const item=artistEdit.original;
  const changed=item&&!artistEdit.full&&(item.source_key||item.source||artistReference(item))&&
    ($('artistText').value.trim()!==item.text||artistEdit.source||artistEdit.remove);
  $('artistReferenceChoice').hidden=!changed;
  return !!changed;
}

function openArtistDialog(id=null){
  clearArtistDeleteArm();
  const item=id?artistItem(id):null;
  const edit={id:item?.id||'',original:item,source:null,remove:false,full:!!item?.prompt_data,readVersion:0};
  artistEdit=edit;
  $('artistDialogTitle').textContent=item?'编辑画师串':'新建画师串';
  $('artistCategory').replaceChildren(...artistCategories.map(category=>{
    const option=document.createElement('option');option.value=category.id;option.textContent=category.label;return option;
  }));
  $('artistCategory').value=item?.category||(artistSection==='all'?'pending':artistSection);
  artistEdit.category=$('artistCategory').value;
  $('artistName').value=item?.name||'';
  $('artistTextLabel').textContent=artistEdit.full?'完整提示词（JSON）':'画师串';
  $('artistText').value=item?.prompt_data?JSON.stringify(item.prompt_data,null,2):item?.text||'';
  $('artistReferenceAction').value='';syncArtistReferenceChoice();
  $('artistDelete').hidden=!item;
  if(item)$('artistDelete').setAttribute('aria-label','删除画师串 '+artistLabel(item));
  $('artistStatus').textContent='';
  $('artistSave').disabled=artistBusy;
  $('artistUseCurrent').disabled=!selected||selected.missing;
  setArtistEditImage(item?.thumb||null);
  if(item?.has_example){
    const current=()=>artistEdit===edit&&!edit.readVersion&&$('artistDialog').open;
    api.artist_style_example(item.id).then(src=>{if(current())setArtistEditImage(src);},
      error=>{if(current())$('artistStatus').textContent='例图读取失败：'+error.message;});
  }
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
  if(!$('artistDialog').open)return;
  const edit=artistEdit,version=++edit.readVersion;
  const current=()=>artistEdit===edit&&edit.readVersion===version&&$('artistDialog').open;
  $('artistStatus').textContent='正在读取例图…';
  $('artistSave').disabled=true;$('artistRemoveImage').hidden=false;
  let url;
  try{url=await readArtistFile(file);}
  catch(error){
    if(current()){
      $('artistStatus').textContent=error.message;$('artistSave').disabled=artistBusy;
      $('artistRemoveImage').hidden=$('artistEditImage').hidden;
    }
    return;
  }
  if(current())replaceArtistExample({kind:'bytes',data:url},url);
}

async function saveArtistDialog(){
  if(artistBusy||$('artistSave').disabled)return;
  const value={id:artistEdit.id,name:$('artistName').value,text:$('artistText').value,image:artistEdit.remove?'remove':'keep'};
  if(!artistEdit.id||$('artistCategory').value!==artistEdit.category)value.category=$('artistCategory').value;
  if(!value.text.trim()){$('artistStatus').textContent='请填写画师串';$('artistText').focus();return;}
  if(syncArtistReferenceChoice()){
    value.reference_action=$('artistReferenceAction').value;
    if(!value.reference_action){$('artistStatus').textContent='请选择保留原参考或解除关联';$('artistReferenceAction').focus();return;}
  }
  artistBusy=true;$('artistSave').disabled=true;$('artistStatus').textContent='保存中…';
  try{
    if(artistEdit.full){
      value.prompt_data=JSON.parse(value.text);
      value.text=value.prompt_data.positive.trim()||'（完整提示词）';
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
  const bundle=artistReference(item);
  const notice={ambiguous:'来源不唯一，待确认。旧补全已停用。',missing:'未找到网站来源，旧补全已停用。',conflict:'与网站有差异，保留本地填写的内容。'}[item.site_match];
  if(notice)container.append(notice);
  if(!item.prompt_data)add('画师串',item.text);
  if(!bundle)return;
  if(!item.prompt_data){
    const copy=document.createElement('button');copy.type='button';copy.className='quiet';copy.textContent='复制完整提示词';
    copy.onclick=()=>copyText(quicktagFullText(bundle));container.append(copy);
  }
  if(item.site_match&&(!bundle.negative.trim()||!bundle.characters.length)){
    const missing=[!bundle.negative.trim()&&'画面负面',!bundle.characters.length&&'角色词'].filter(Boolean);
    container.append('该条未提供：'+missing.join('、')+'。');
  }
  add('画面正面',bundle.positive);add('画面负面',bundle.negative);
  bundle.characters.forEach((character,index)=>{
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
  if(!$('artistRollPanel').hidden)setArtistRollOpen(false);
  $('artistPreviewTitle').textContent=artistLabel(item);
  renderArtistPromptRegions(item);
  $('artistPreviewText').closest('details').open=true;
  $('artistPreviewCopy').textContent=item.prompt_data?'复制完整':'复制画师串';
  $('artistPreviewInsert').textContent=item.prompt_data?'填入完整':'填入画稿';
  $('artistPreviewReference').hidden=!artistHasExample(item);
  $('artistPreviewPanel').dataset.id=id;
  showArtistPanel(false);
  $('artistPreviewImage').hidden=!item.thumb;$('artistPreviewImage').src=item.thumb||'';
  $('artistPreviewImage').draggable=!!(item.has_example||item.thumb);
  $('artistPreviewImage').title='点击放大观看 · 拖到右侧图库导入或拖到 AI 助手引用';
  $('artistPreviewImage').alt=artistLabel(item);
  $('artistPreviewPanel').hidden=false;
  $('artistPanel').classList.add('artist-preview-open');
  if(item.has_example){const src=await api.artist_style_example(id);if(!$('artistPreviewPanel').hidden&&$('artistPreviewPanel').dataset.id===id){$('artistPreviewImage').src=src;$('artistPreviewImage').hidden=false;}}
}

function closeEditorOverlays(keep){
  if(keep!=='artistPanel'&&!$('artistPanel').hidden)closeArtistPanel();
  if(keep!=='preciseReferencePanel'&&$('preciseReferencePanel').open)setPreciseReferenceOpen(false);
  if(keep!=='imageEditPanel'&&!$('imageEditPanel').hidden)setImageEditOpen(false);
}
function showArtistPanel(focus=true){
  closeEditorOverlays('artistPanel');
  syncArtistAntiCollab();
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
  bindArtistRoll();
  const fusion=document.createElement('button');
  fusion.type='button';fusion.id='artistAntiCollabBtn';fusion.className='quiet';
  fusion.textContent='禁合作 ×2';
  fusion.title='强力融合：将画面或分镜正面的 -3::artist collaboration:: 补足至两份，再点清除';
  fusion.onclick=toggleArtistAntiCollab;
  $('artistRollToggle').after(fusion);
  // 正面输入事件覆盖手工编辑；切稿、切镜和分块重绘不会触发 textarea 的 input。
  const promptChanges=new MutationObserver(syncArtistAntiCollab);
  for(const id of ['positive','scenePositive']){
    $(id).addEventListener('input',syncArtistAntiCollab);
    promptChanges.observe($(id).closest('.prompt-parts'),{childList:true,subtree:true});
  }
  $('promptEditorText').addEventListener('input',syncArtistAntiCollab);
  syncArtistAntiCollab();
  const cancelOutsideDelete=event=>{
    if(artistDeleteArm&&!artistDeleteArm.button.contains(event.target))clearArtistDeleteArm();
  };
  document.addEventListener('pointerdown',cancelOutsideDelete,true);
  document.addEventListener('click',cancelOutsideDelete,true);
  document.addEventListener('keydown',event=>{if(event.key==='Escape')clearArtistDeleteArm();});
  $('artistDialog').addEventListener('close',()=>{
    clearArtistDeleteArm();
    if(!$('artistDialog').open)artistEdit=null;
  });
  $('artistDialog').addEventListener('input',clearArtistDeleteArm);
  $('artistText').oninput=syncArtistReferenceChoice;
  $('artistSearch').oninput=()=>{
    clearArtistDeleteArm();closeArtistPreview();clearTimeout(artistSearchTimer);
    artistSearchTimer=setTimeout(renderArtistResults,100);
  };
  $('artistSections').onclick=event=>{
    if(event.target.closest('[data-artist-toggle-empty]')){
      artistEmptyExpanded=!artistEmptyExpanded;
      renderArtistSections();
      $('artistSections').querySelector('[data-artist-toggle-empty]').focus();
      return;
    }
    const button=event.target.closest('[data-section]');
    if(button){artistSection=button.dataset.section;closeArtistPreview();renderArtistStyles();}
  };
  $('artistSyncPrompts').onclick=()=>void syncArtistPrompts(true).catch(error=>toast('核对失败：'+error.message,true));
  $('artistClassify').onclick=()=>void classifyArtistStyles().catch(error=>toast('分类失败：'+error.message,true));
  $('artistNew').onclick=()=>openArtistDialog();
  $('artistQuickBtn').onclick=()=>{$('artistPanel').hidden?showArtistPanel():closeArtistPanel();};
  $('artistBack').onclick=closeArtistPanel;
  $('artistPreviewClose').onclick=closeArtistPreview;
  $('artistImportNew').onclick=()=>{openArtistDialog();$('artistFileInput').click();};
  $('artistQuicktag').hidden=true;
  $('artistQuicktag').onclick=()=>void api.artist_open_quicktag().catch(error=>toast('打开法典图鉴失败：'+error.message,true));
  $('artistAiImageToggle').onclick=toggleArtistAiImage;
  syncArtistAiImageToggle();
  $('artistList').onclick=event=>{
    const card=event.target.closest('.artist-card');if(!card)return;
    const id=card.dataset.id;
    try{
      if(event.target.closest('[data-mark="append_slot"]'))return appendArtistRollItem(artistItem(id));
      const deleteButton=event.target.closest('[data-artist-delete]');
      if(deleteButton){void deleteArtistStyle(id,deleteButton).catch(error=>toast(error.message,true));return;}
      if(event.target.closest('[data-artist-zoom],[data-artist-preview]')){
        if(performance.now()<artistIgnoreClickUntil)return;
        if(event.target.closest('[data-artist-zoom]'))void Promise.resolve(zoomArtistStyle(id)).catch(error=>toast(error.message,true));
        else void previewArtistStyle(id).catch(error=>toast(error.message,true));
        return;
      }
      if(event.target.closest('[data-artist-insert]')){insertArtistItem(artistItem(id));return;}
      if(event.target.closest('[data-artist-reference]')){void addPreciseReferenceArtist(id).catch(error=>toast(error.message||String(error),true));return;}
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
    replaceArtistExample({kind:'gallery',id:selected.id},selected.image);
    if(!$('artistName').value.trim()&&selected.title)$('artistName').placeholder=selected.title;
  };
  $('artistImport').onclick=()=>$('artistFileInput').click();
  $('artistFileInput').onchange=async()=>{
    const file=$('artistFileInput').files[0];$('artistFileInput').value='';
    if(file)await useArtistFile(file);
  };
  $('artistRemoveImage').onclick=()=>replaceArtistExample(null,null);
  $('artistFromPrompt').onclick=()=>{
    const tags=artistPromptTags();if(!tags.length)return;
    const current=$('artistText').value.trim();
    $('artistText').value=quicktagMergeTags(current,tags.join(', '));
    syncArtistReferenceChoice();
  };
  const zone=$('artistDropZone');
  zone.ondragover=event=>{event.preventDefault();zone.classList.add('dragover');};
  zone.ondragleave=()=>zone.classList.remove('dragover');
  zone.ondrop=async event=>{
    event.preventDefault();event.stopPropagation();zone.classList.remove('dragover');
    await useArtistFile(event.dataTransfer.files[0]);
  };
  zone.onclick=()=>$('artistFileInput').click();
  $('artistDialog').addEventListener('paste',async event=>{
    const file=[...(event.clipboardData?.files||[])].find(f=>f.type.startsWith('image/'));
    if(!file)return;
    event.preventDefault();
    await useArtistFile(file);
  });
  $('artistText').onkeydown=event=>{if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();void saveArtistDialog();}};
  $('artistPreviewCopy').onclick=()=>{try{copyText(artistCopyText(artistItem($('artistPreviewPanel').dataset.id)));toast('已复制收藏');}catch(error){toast(error.message,true);}};
  $('artistPreviewInsert').onclick=()=>{try{insertArtistItem(artistItem($('artistPreviewPanel').dataset.id));closeArtistPreview();}catch(error){toast(error.message,true);}};
  $('artistPreviewReference').onclick=()=>{void addPreciseReferenceArtist($('artistPreviewPanel').dataset.id).catch(error=>toast(error.message||String(error),true));};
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
  if(artistImportingToGallery){event.preventDefault();return;}
  artistGalleryDrag={id:item.id,label:artistLabel(item),hasPromptData:!!item.prompt_data,hasExample:!!(item.has_example||item.thumb)};
  artistIgnoreClickUntil=Infinity;
  sourceNode.classList.add('dragging');
  event.dataTransfer.effectAllowed='copy';
  event.dataTransfer.setData(ARTIST_DRAG_MIME,item.id);
  event.dataTransfer.setData('text/plain',artistLabel(item));
  if(!artistGalleryDrag.hasExample)return;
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
  const accepts=event=>artistGalleryDrag?.hasExample&&!artistImportingToGallery&&event.dataTransfer.types.includes(ARTIST_DRAG_MIME);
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



// ---------- 引用资料与本次指令分开；图片跟随添加时的工作区、连接及对话 ----------
function revealChatPanel(){
  const body=document.body;
  if(body.classList.contains('ai-hidden')||body.classList.contains('focus-editor')){
    body.classList.remove('ai-hidden','focus-editor');
    $('toggleAI').setAttribute('aria-pressed','true');
  }
  showLeftPanel('chat');
}
function quicktagReferenceData(bundle,parts=null){
  const selected=id=>!parts||parts.some(p=>p.id===id);
  const selection={artist:selected('artist'),positive:selected('positive'),negative:selected('negative'),
    characters:bundle.characters.map((_,i)=>({positive:selected('c'+i+'p'),negative:selected('c'+i+'n')}))};
  const prompt=quicktagFullData(bundle);
  if(parts){
    const split=splitArtistTags(prompt.positive);
    if(!selection.artist||!selection.positive)prompt.positive=selection.artist?split.artist:selection.positive?split.rest:'';
    if(!selection.negative)prompt.negative='';
    prompt.characters.forEach((c,i)=>{
      for(const side of ['positive','negative'])if(!selection.characters[i][side])c[side]='';
    });
  }
  return {prompt,selection};
}
function stageArtistReference(title,bundle,parts=null,currentArtist=''){
  const scope=aiAttachmentScope(),cards=chatReferenceDrafts.get(scope.key)||[];
  if(!quicktagAIScope())throw new Error('请等 AI 助手切换完成后再填入');
  if(cards.length>=8)throw new Error('每次最多引用 8 张资料卡');
  const card={...quicktagReferenceData(bundle,parts),id:newPromptCoreId(),scope,title,purpose:'style',
    currentArtist,targets:[],adopt:{positive:{},negative:{}},open:false,partial:!!parts,
    imageNotice:bundle.image_notice||'',attachment:bundle.attachment||null};
  const missing=[];
  if(!parts&&!bundle.negative.trim())missing.push('画面负面');
  if(!parts&&!bundle.characters.some(c=>c.positive.trim()||c.negative.trim()))missing.push('角色词');
  card.notice=missing.length?'来源未提供'+missing.join('、'):'';
  if(bundle.site_match==='ambiguous')card.notice='来源不唯一，待确认；只使用本地内容';
  if(bundle.site_match==='missing')card.notice='没有找到网站来源；只使用本地内容，可点「补全提示词」重新核对';
  chatReferenceDrafts.set(scope.key,[...cards,card]);
  if(card.attachment)updateAIAttachments(scope,items=>[...items,{...card.attachment,referenceId:card.id}]);
  else renderAIReferenceCards();
  revealChatPanel();
  $('chatInput').focus();
  $('aiReferenceCards').lastElementChild.scrollIntoView({block:'nearest'});
  return {scope,card};
}
async function referFullPromptToAI(title,bundle,image,parts=null,currentArtist='',showReceipt=true){
  const {scope,card}=stageArtistReference(title,bundle,parts,currentArtist);
  const active=()=>chatReferenceDrafts.get(scope.key)?.includes(card);
  if(image){
    startReferenceRead(scope,card);
    renderAIReferenceCards();
    try{
      const src=typeof image==='function'?await image():image;
      if(!active())return;
      const file=await api.ai_import_attachment_bytes('画风例图.'+(src.startsWith('data:image/webp')?'webp':'jpg'),
        src.split(',',2)[1],scope.workspace);
      if(!active()){await api.ai_remove_attachment(file.id);return;}
      card.attachment=file;
      updateAIAttachments(scope,items=>[...items,{...file,referenceId:card.id}]);
    }catch(error){
      card.imageNotice=error.message||String(error);
    }finally{
      finishReferenceRead(scope,card);
      if(scope.key===quicktagAIScope())renderAIReferenceCards();
    }
  }
  if(showReceipt&&active()&&scope.key===quicktagAIScope())showReferenceReceipt(card);
}
function showReferenceReceipt(card){
  const onlyText=!card.attachment&&!card.imageNotice&&!artistIncludeExampleForAI();
  const message=card.attachment?'已填入文字和例图':card.imageNotice?'已填入文字，例图不可用':onlyText?'已填入完整正负面与全部角色词（未附例图）':'已添加引用资料卡';
  const unsupported=card.attachment&&aiOptionsReady()&&aiOptions.image_input===false;
  toast([message,card.notice,card.imageNotice,unsupported&&'当前模型不支持图片，请换模型或移除例图'].filter(Boolean).join('；'),!!card.imageNotice);
}
function artistAIReference(id){
  const item=artistItem(id),title=artistLabel(item);
  const bundle=artistReference(item);
  const prompt=bundle?{...bundle,site_match:item.site_match}:{positive:item.text,negative:'',characters:[],site_match:item.site_match};
  const currentArtist=bundle&&!item.prompt_data&&item.text!==quicktagArtistTags(bundle)?item.text:'';
  return {title,prompt,currentArtist,ai_image:item.has_example?()=>api.artist_style_example(item.id):null};
}
async function referArtistToAI(id){
  const ref=artistAIReference(id);
  return referFullPromptToAI(ref.title,ref.prompt,artistIncludeExampleForAI()?ref.ai_image:null,null,ref.currentArtist);
}
function quicktagAIScope(){
  return !switchingImage&&!chatPendingRestore&&chatConversations.active?aiAttachmentScope().key:null;
}
function receiveQuickTagForAI(entry,scope){
  if(!scope||scope!==quicktagAIScope())return false;
  let staged=entry;
  if(!artistIncludeExampleForAI()&&entry.attachment){
    const removed=entry.attachment;
    staged={...entry,attachment:null};
    void api.ai_remove_attachment(removed.id,...aiAttachmentScope().workspace).catch(()=>{});
  }
  const {card}=stageArtistReference(staged.title||'法典图鉴',staged);
  if($('quicktagDialog').open)$('quicktagDialog').close();
  closeArtistPanel();
  showReferenceReceipt(card);
  return true;
}

// ---------- 法典图鉴送来的词条（可自由勾选画师串 / 正面 / 负面 / 角色） ----------
let quicktagEntry=null,quicktagParts=[];
const QT_PICK_KEY='novelai-desk-quicktag-pick';
function splitArtistTags(text){
  const artist=[],rest=[];
  for(const leaf of sendTagLeaves(text))(/^artist\s*[:：]/i.test(leaf.raw)?artist:rest).push(leaf);
  return {artist:renderSendTags(artist),rest:renderSendTags(rest)};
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
const artistFusionTag='-3::artist collaboration::',artistFusionPair=artistFusionTag+', '+artistFusionTag;
function artistFusionCount(text){
  if(!text.includes(artistFusionTag))return 0;
  return splitSendFilterKeywords(text).filter(tag=>tag===artistFusionTag).length;
}
function removeArtistFusion(text){
  // 只删顶层的完整融合词，保留其余词的权重组、分隔符和换行。
  let result='',start=0,previousEnd=0;
  for(const end of [...scanSendTags(text).separators,text.length]){
    const raw=text.slice(start,end);
    if(raw.trim()){
      if(raw.trim()!==artistFusionTag)result+=result?text.slice(previousEnd,end):raw.trimStart();
      previousEnd=end;
    }
    start=end+1;
  }
  return result;
}
function syncArtistAntiCollab(){
  const owner=workflowActive?workflowScene():draft;
  $('artistAntiCollabBtn').setAttribute('aria-pressed',String(artistFusionCount(owner.positive)>=2));
}
function quicktagMergeTags(current,addition){
  const have=new Set(sendTagLeaves(current).map(leaf=>leaf.key)),extra=[];
  // 仅独立的 -3 融合词按份数合并；同名的其他权重、嵌套词组不占用这两个位置。
  const existing=artistFusionCount(current);
  let requested=0;
  for(const tag of splitSendFilterKeywords(addition)){
    if(tag===artistFusionTag){
      requested++;
      if(requested>existing&&requested<=2)extra.push(...sendTagLeaves(tag));
    }else for(const leaf of sendTagLeaves(tag)){
      if(!have.has(leaf.key)){have.add(leaf.key);extra.push(leaf);}
    }
  }
  if(!extra.length)return current;
  return (current.trim()?current.replace(/[\s,，]*$/,'')+', ':'')+renderSendTags(extra);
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
      if(i>=existing)item.name=quicktagEntry.characters[i].name;
      data.characters.push(item);
    }
  }
  return data;
}
function bindQuickTagEntry(){
  $('qtCopyFull').onclick=()=>copyText(quicktagFullText());
  $('qtApplyFull').onclick=()=>{const text=quicktagFullText();$('quicktagDialog').close();closeArtistPanel();openPromptPaste(text);};
  $('qtReferFull').onclick=async()=>{
    const entry=quicktagEntry;$('quicktagDialog').close();closeArtistPanel();
    try{await referFullPromptToAI(entry.title||'法典图鉴',entry,artistIncludeExampleForAI()?entry.ai_image:null);}
    catch(error){toast(error.message||String(error),true);}
  };
  $('qtSaveFull').onclick=async()=>{
    const entry=quicktagEntry;
    try{
      const result=await api.artist_save_quicktag(entry.source_url);
      await loadArtistStyles(false);toast((result.text?'提示词已保存，例图不可用：':result.status==='exists'?'已保存，无需重复保存：':'已完整保存到本地：')+'['+result.category+'] '+entry.title+(result.text?'\n'+result.text:''));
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
    const e=quicktagEntry,picked=quicktagSelected();
    if(picked.length===quicktagParts.length)return $('qtReferFull').onclick();
    $('quicktagDialog').close();
    try{await referFullPromptToAI(e.title||'法典图鉴',e,artistIncludeExampleForAI()?e.ai_image:null,picked);}
    catch(error){toast(error.message||String(error),true);}
  };
  $('qtSaveArtist').onclick=async()=>{
    const e=quicktagEntry,tags=quicktagArtistTags(e);
    try{
      const result=await api.artist_save_quicktag(e.source_url,true);
      await loadArtistStyles(false);
      toast((result.status==='exists'?'已保存画师串：':'已存入画师串库，AI 引用保留完整提示词：')+tags+(result.text?'\n'+result.text:''));
    }catch(error){toast(error.message||String(error),true);}
  };
}

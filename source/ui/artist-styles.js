// 画师串库：保存画师串与例图，点击卡片复制，可插入到上次编辑的提示词框
let artistStyles=[],artistEdit=null,artistBusy=false;

function artistSupported(){return !!(api&&api.artist_styles);}
function artistLabel(item){return item.name||item.text;}

function renderArtistStyles(){
  const query=$('artistSearch').value.trim().toLowerCase();
  const list=$('artistList');list.replaceChildren();
  $('artistCount').textContent=artistStyles.length;
  if(!artistSupported()){list.innerHTML='<div class="artist-empty">更新程序后可用</div>';$('artistNew').disabled=true;return;}
  $('artistNew').disabled=artistBusy;$('artistQuicktag').hidden=!api.artist_open_quicktag;
  const shown=artistStyles.filter(item=>!query||(item.name+'\n'+item.text).toLowerCase().includes(query));
  if(!shown.length){list.innerHTML='<div class="artist-empty">'+(artistStyles.length?'没有匹配的画师串':'还没有画师串')+'</div>';return;}
  for(const item of shown){
    const card=document.createElement('article');card.className='artist-card';card.dataset.id=item.id;
    card.innerHTML=
      '<button type="button" class="artist-thumb" data-artist-preview title="查看例图">'+(item.thumb?'<img alt="" src="'+item.thumb+'">':'<span>无例图</span>')+'</button>'+
      '<button type="button" class="artist-body" data-artist-copy title="点击复制画师串"><strong>'+escapeHTML(artistLabel(item))+'</strong>'+(item.name?'<code>'+escapeHTML(item.text)+'</code>':'')+'</button>'+
      '<div class="artist-actions"><button type="button" class="quiet" data-artist-copy>复制</button><button type="button" class="quiet" data-artist-insert title="插入到上次编辑的提示词框">插入</button><button type="button" class="quiet" data-artist-ai title="引用到 AI 编辑：画师串，模型支持看图时附上例图">AI</button><button type="button" class="text-btn" data-artist-edit title="编辑">✎</button></div>';
    list.append(card);
  }
}

async function loadArtistStyles(){
  if(!artistSupported()){renderArtistStyles();return;}
  artistStyles=await api.artist_styles();renderArtistStyles();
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
  const item=id?artistItem(id):null;
  artistEdit={id:item?.id||'',source:null,remove:false};
  $('artistDialogTitle').textContent=item?'编辑画师串':'新建画师串';
  $('artistName').value=item?.name||'';
  $('artistText').value=item?.text||'';
  $('artistDelete').hidden=!item;
  $('artistStatus').textContent='';
  $('artistUseCurrent').disabled=!selected||selected.missing;
  setArtistEditImage(item?.thumb||null);
  if(item?.has_example)api.artist_style_example(item.id).then(src=>{if(artistEdit&&artistEdit.id===item.id&&!artistEdit.source&&!artistEdit.remove)setArtistEditImage(src);}).catch(()=>{});
  $('artistFromPrompt').hidden=!artistPromptTags().length;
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
  if(!value.text.trim()){$('artistStatus').textContent='请填写画师串';$('artistText').focus();return;}
  artistBusy=true;$('artistSave').disabled=true;$('artistStatus').textContent='保存中…';
  try{
    const saved=await api.artist_style_save(value,artistEdit.source);
    if(!saved){$('artistStatus').textContent='';return;}
    const index=artistStyles.findIndex(item=>item.id===saved.id);
    if(index>=0)artistStyles[index]=saved;else artistStyles.unshift(saved);
    $('artistDialog').close();renderArtistStyles();toast(index>=0?'已更新画师串':'已保存画师串');
  }catch(error){$('artistStatus').textContent=error.message||String(error);}
  finally{artistBusy=false;$('artistSave').disabled=false;renderArtistStyles();}
}

async function deleteArtistStyle(){
  const item=artistItem(artistEdit.id);
  if(!confirm('删除画师串「'+artistLabel(item)+'」及其例图？'))return;
  await api.artist_style_delete(item.id);
  artistStyles=artistStyles.filter(entry=>entry.id!==item.id);
  $('artistDialog').close();renderArtistStyles();toast('已删除画师串');
}

async function previewArtistStyle(id){
  const item=artistItem(id);
  $('artistPreviewTitle').textContent=artistLabel(item);
  $('artistPreviewText').textContent=item.text;
  $('artistPreviewDialog').dataset.id=id;
  $('artistPreviewImage').hidden=!item.thumb;$('artistPreviewImage').src=item.thumb||'';
  $('artistPreviewDialog').showModal();
  if(item.has_example){const src=await api.artist_style_example(id);if($('artistPreviewDialog').open&&$('artistPreviewDialog').dataset.id===id)$('artistPreviewImage').src=src;}
}

function showArtistPanel(){
  const body=document.body;
  if(body.classList.contains('ai-hidden')||body.classList.contains('focus-editor')){
    body.classList.remove('ai-hidden','focus-editor');
    $('toggleAI').setAttribute('aria-pressed','true');$('focusEditor').setAttribute('aria-pressed','false');
  }
  showLeftPanel('artists');$('artistSearch').focus();
}

function bindArtistStyles(){
  $('artistSearch').oninput=renderArtistStyles;
  $('artistNew').onclick=()=>openArtistDialog();
  $('artistQuickBtn').onclick=showArtistPanel;
  $('artistQuicktag').hidden=true;
  $('artistQuicktag').onclick=()=>void api.artist_open_quicktag().catch(error=>toast('打开法典图鉴失败：'+error.message,true));
  $('artistList').onclick=event=>{
    const card=event.target.closest('.artist-card');if(!card)return;
    const id=card.dataset.id;
    try{
      if(event.target.closest('[data-artist-preview]')){void previewArtistStyle(id).catch(error=>toast(error.message,true));return;}
      if(event.target.closest('[data-artist-insert]')){insertArtistText(artistItem(id).text);return;}
      if(event.target.closest('[data-artist-edit]')){openArtistDialog(id);return;}
      if(event.target.closest('[data-artist-ai]')){void referArtistToAI(id).catch(error=>toast(error.message||String(error),true));return;}
      if(event.target.closest('[data-artist-copy]')){copyText(artistItem(id).text);toast('已复制画师串：'+artistLabel(artistItem(id)));}
    }catch(error){toast(error.message||String(error),true);}
  };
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
  $('artistPreviewCopy').onclick=()=>{try{copyText(artistItem($('artistPreviewDialog').dataset.id).text);toast('已复制画师串');}catch(error){toast(error.message,true);}};
  $('artistPreviewInsert').onclick=()=>{try{insertArtistText(artistItem($('artistPreviewDialog').dataset.id).text);$('artistPreviewDialog').close();}catch(error){toast(error.message,true);}};
  $('artistPreviewAI').onclick=()=>{const id=$('artistPreviewDialog').dataset.id;$('artistPreviewDialog').close();void referArtistToAI(id).catch(error=>toast(error.message||String(error),true));};
  $('artistPreviewEdit').onclick=()=>{const id=$('artistPreviewDialog').dataset.id;$('artistPreviewDialog').close();openArtistDialog(id);};
  document.addEventListener('keydown',event=>{
    if(event.altKey&&!event.ctrlKey&&!event.shiftKey&&(event.key==='a'||event.key==='A')){event.preventDefault();showArtistPanel();}
  });
  bindQuickTagEntry();
  void loadArtistStyles().catch(error=>toast('画师串读取失败：'+error.message,true));
}

window.addEventListener('pywebviewready',()=>{
  const wait=()=>{if(api)bindArtistStyles();else setTimeout(wait,30);};wait();
});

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
    $('toggleAI').setAttribute('aria-pressed','true');$('focusEditor').setAttribute('aria-pressed','false');
  }
  showLeftPanel('chat');
}
async function referToAI(text,image=null,imageName='参考图'){
  revealChatPanel();
  const input=$('chatInput'),current=input.value.replace(/\s+$/,'');
  input.value=current?current+'\n'+text:text;
  input.dispatchEvent(new Event('input',{bubbles:true}));
  input.focus();input.setSelectionRange(input.value.length,input.value.length);input.scrollTop=input.scrollHeight;
  if(!image){toast('已引用到 AI 输入框');return;}
  if(aiOptions?.image_input===true){
    await addAIFiles([dataUrlFile(image,imageName.replace(/[\\/:*?"<>|]/g,'_').slice(0,40)||'参考图')]);
    toast('已引用到 AI：文字 + 例图');
  }else toast('已引用文字；当前模型未声明支持看图，例图未附上');
}
async function referArtistToAI(id){
  const item=artistItem(id);
  const image=item.has_example?await api.artist_style_example(item.id):null;
  await referToAI('参考画风「'+artistLabel(item)+'」，画师串：'+item.text,image,artistLabel(item));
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
  $('qtImage').src=entry.image;
  $('qtBlocks').innerHTML=quicktagParts.map(part=>{
    const checked=pick&&Object.hasOwn(pick,part.kind)?pick[part.kind]:true;
    return '<section class="qt-block qt-'+part.kind+'" data-part="'+part.id+'"><header><label><input type="checkbox" id="qtPick_'+part.id+'"'+(checked?' checked':'')+'><strong>'+escapeHTML(part.label)+'</strong></label><button type="button" class="text-btn" data-qt-copy="'+part.id+'">复制</button></header><pre>'+escapeHTML(part.text)+'</pre></section>';
  }).join('')+(entry.note?'<details class="qt-note"><summary>备注</summary><pre>'+escapeHTML(entry.note)+'</pre></details>':'');
  if(!quicktagParts.length)$('qtBlocks').innerHTML='<div class="artist-empty">这条没有提示词</div>';
  $('qtOnlyArtist').hidden=!quicktagParts.some(part=>part.kind==='artist');
  $('qtSaveArtist').hidden=!quicktagArtistTags(entry)||!artistSupported();
  quicktagSyncActions();
  for(const id of ['imagePreviewDialog','artistPreviewDialog','artistDialog','promptPasteDialog'])if($(id).open)$(id).close();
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
  if(rest)data.positive=[artist?.text,rest.text].filter(Boolean).join(', ');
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
    $('quicktagDialog').close();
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
      const saved=await api.artist_style_save({id:'',name:e.title.slice(0,80),text:tags,image:'keep',source:e.filename},{kind:'bytes',data:e.image});
      if(saved){const i=artistStyles.findIndex(x=>x.id===saved.id);if(i>=0)artistStyles[i]=saved;else artistStyles.unshift(saved);renderArtistStyles();}
      toast('已存入画师串库：'+tags);
    }catch(error){toast(error.message||String(error),true);}
  };
}

'use strict';
let promptChunkLibrary={categories:[],chunks:[]}, chunksReady=false, chunkTarget=null, chunkEdit=null, chunkSuggestion=null, chunkLibraryBusy=false, chunkClickTimer=null;
const CHUNK_ICON='<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 17.5h7M17.5 14v7"/></svg>';
function emptyPromptChunks(){return {positive:[],negative:[]};}
function ensureChunkOwner(owner){owner.prompt_chunks??=emptyPromptChunks();return owner;}
function ownerChunks(owner,side){return owner.prompt_chunks?owner.prompt_chunks[side]:[];}
function hasLockedChunks(owner){return ['positive','negative'].some(side=>ownerChunks(owner,side).some(c=>c.locked));}
function hasPromptChunks(owner){return ['positive','negative'].some(side=>ownerChunks(owner,side).length);}
function activePromptChunks(owner,side){return ownerChunks(owner,side).filter(c=>c.enabled);}
function ownerProtectedText(owner,side,enabled=advancedPromptsActive()){return [owner.core?owner.core[side]:'',...activePromptChunks(owner,side).map(c=>c.text)].filter(t=>t.trim()).join(',\n');}
function composeChunkSide(owner,side,ordinary=false,enabled=advancedPromptsActive()){
  const core=owner.core?owner.core[side]:'', active=activePromptChunks(owner,side);
  const coreLocked=enabled&&!!(owner.core&&owner.core[side+'_locked']);
  const excluded=[coreLocked?core:'',...active.filter(c=>c.locked).map(c=>c.text)].filter(t=>t.trim()).join(',\n');
  const parts=ordinary&&coreLocked?[]:[core];
  for(const chunk of active){
    if(ordinary&&chunk.locked)continue;
    const text=variableWithoutCore(chunk.text,[ordinary?excluded:'',...parts].join(',\n'));
    if(text.trim())parts.push(text);
  }
  const variable=variableWithoutCore(owner[side],ownerProtectedText(owner,side,enabled));
  if(variable.trim())parts.push(variable);
  return parts.map(t=>t.trim()).filter(Boolean).join(',\n');
}
function chunkProtectedView(owner){
  const result=clone(owner);result.core=clone(advancedPromptsActive()?owner.core||emptyPromptCore():emptyPromptCore());
  for(const side of ['positive','negative']){
    const active=activePromptChunks(owner,side);
    result.core[side]=[result.core[side],...active.filter(c=>c.locked).map(c=>c.text)].filter(t=>t.trim()).join(',\n');
    result[side]=[...active.filter(c=>!c.locked).map(c=>c.text),owner[side]].filter(t=>t.trim()).join(',\n');
  }
  return result;
}
function retainOwnerChunks(result,before){
  ensureChunkOwner(result);
  if(!before)return result;
  for(const side of ['positive','negative']){
    for(const old of ownerChunks(before,side))if(old.locked){
      const index=result.prompt_chunks[side].findIndex(c=>c.id===old.id);
      if(index<0)result.prompt_chunks[side].push(clone(old));else result.prompt_chunks[side][index]=clone(old);
    }
  }
  return result;
}
function resolveChunkText(text,library=promptChunkLibrary,trail=[]){
  const result=text.replace(/!macro:([^!\r\n]+)!/g,(_,name)=>{
    if(trail.includes(name))throw new Error('提示词块循环引用：'+[...trail,name].join(' → '));
    const chunk=library.chunks.find(c=>c.name===name);
    if(!chunk)throw new Error('提示词块不存在：'+name);
    return resolveChunkText(chunk.content,library,[...trail,name]);
  });
  return result;
}
function chunkSnapshot(source){return {id:newPromptCoreId(),source_id:source.id,name:source.name,text:resolveChunkText(source.content),locked:false,enabled:true};}
function chunkOwner(entry){
  if(entry.isCore)return entry.coreOwner;
  if(entry.isChunk)return entry.chunkOwner;
  if(!workflowActive)return entry.owner;
  const match=entry.id.match(/^(?:basisChar|action)(\d+):/);
  return match?workflowScene().basis.characters[Number(match[1])]:workflowScene().basis;
}
function chunkFieldCopy(entry){
  const owner=chunkOwner(entry),view={...owner,[entry.side]:entry.owner[entry.key]};
  return composeChunkSide(view,entry.side,true);
}
function chunkEntry(id){const entry=promptEntries().find(e=>e.id===id);if(!entry)throw new Error('提示词位置已变化，请重新选择');return entry;}
function chunkTargetIdentity(entry){const owner=chunkOwner(entry);return [workflowActive?workflow.id:'draft',workflowActive?workflowScene().id:'',owner.core_id||'global',entry.side].join(':');}
function rememberChunkTarget(area){
  const entry=area.id==='promptEditorText'?promptEntry():promptEntries().find(e=>e.field===area.id);
  if(!entry)return;
  chunkTarget={id:entry.id,identity:chunkTargetIdentity(entry),field:area.id,start:area.selectionStart,end:area.selectionEnd,value:area.value};
  if(chunksReady)$('chunkTarget').value=entry.id;
}
function chunkEdited(entry){
  if(entry.field)$(entry.field).value=promptEntryText(entry);
  if($('promptEditorDialog').open&&promptEditorId===entry.id){$('promptEditorText').value=promptEntryText(entry);updatePromptMatches(false);}
  coreChanged();renderCoreFields();renderChunkInstances();
}
function insertPromptChunk(sourceId,target=chunkTarget){
  if(!target)throw new Error('先选择要插入的提示词框');
  const entry=chunkEntry(target.id);
  if(target.identity&&target.identity!==chunkTargetIdentity(entry))throw new Error('角色已变化，请重新选择插入位置');
  if(entry.readOnly)throw new Error('请先解锁此提示词框');
  const source=promptChunkLibrary.chunks.find(c=>c.id===sourceId);
  if(!source)throw new Error('提示词块已删除');
  const snapshot=chunkSnapshot(source),current=promptEntryText(entry);
  const same=current===target.value,start=same?target.start:current.length,end=same?target.end:current.length;
  if(entry.isCore||entry.isChunk){
    entry.owner[entry.key]=current.slice(0,start)+snapshot.text+current.slice(end);
  }else{
    const owner=ensureChunkOwner(chunkOwner(entry));
    if(owner.prompt_chunks[entry.side].some(c=>c.source_id===sourceId&&c.text===snapshot.text)){toast('当前框已包含这个块');return;}
    setPromptEntryText(entry,current.slice(0,start)+current.slice(end));
    owner.prompt_chunks[entry.side].push(snapshot);
    entry.owner[entry.key]=variableWithoutCore(entry.owner[entry.key],ownerProtectedText(owner,entry.side));
  }
  chunkEdited(entry);hideChunkSuggestions();
  chunkTarget={id:entry.id,identity:chunkTargetIdentity(entry),field:entry.field,start:promptEntryText(entry).length,end:promptEntryText(entry).length,value:promptEntryText(entry)};
}
function renderChunkTargets(){
  if(!chunksReady)return;
  const entries=promptEntries(),id=chunkTarget&&entries.some(e=>e.id===chunkTarget.id)?chunkTarget.id:(workflowActive?'scene:positive':'base:positive');
  $('chunkTarget').innerHTML=entries.map(e=>'<option value="'+escapeHTML(e.id)+'">'+escapeHTML(e.title)+(e.readOnly?' · 已锁定':'')+'</option>').join('');$('chunkTarget').value=id;
}
function chunkChip(entry,chunk){
  const blocked=entry.readOnly;
  return '<span class="prompt-chunk-chip'+(chunk.locked?' locked':'')+(!chunk.enabled?' muted':'')+'" draggable="'+!blocked+'" data-chunk-entry="'+entry.id+'" data-chunk-instance="'+chunk.id+'">'+
    '<button type="button" class="chunk-use" data-chunk-action="enable" aria-label="'+(chunk.enabled?'停用':'启用')+escapeHTML(chunk.name)+'" aria-pressed="'+chunk.enabled+'" '+(blocked||chunk.locked?'disabled':'')+'>'+(chunk.enabled?'✓':'−')+'</button>'+
    '<button type="button" class="chunk-label" data-chunk-action="edit" title="'+escapeHTML(chunk.text)+'">'+escapeHTML(chunk.name)+'</button>'+
    '<button type="button" class="chunk-lock" data-chunk-action="lock" title="'+(chunk.locked?'解锁':'锁定')+'" aria-label="'+(chunk.locked?'解锁':'锁定')+escapeHTML(chunk.name)+'" aria-pressed="'+chunk.locked+'" '+(blocked?'disabled':'')+'>'+(chunk.locked?CORE_LOCK_ICON:CORE_OPEN_ICON)+'</button></span>';
}
function renderChunkInstances(){
  if(!chunksReady)return;
  const entries=promptEntries();
  document.querySelectorAll('[data-chunk-strip]').forEach(strip=>{
    const entry=entries.find(e=>e.field===strip.dataset.chunkStrip);
    strip.innerHTML=entry?ownerChunks(chunkOwner(entry),entry.side).map(c=>chunkChip(entry,c)).join(''):'';
    strip.hidden=!strip.innerHTML;
    const group=strip.closest('.prompt-parts');if(group)group.classList.toggle('has-chunks',!!strip.innerHTML);
  });
  document.querySelectorAll('.base-section,.character-section,.workflow-scene-input,.workflow-action-input,.workflow-editor').forEach(section=>section.classList.toggle('with-chunks',!!section.querySelector('.prompt-parts.has-chunks')));
  const expanded=entries.find(e=>e.id===promptEditorId);
  $('expandedChunkStrip').innerHTML=expanded&&!expanded.isCore&&!expanded.isChunk?ownerChunks(chunkOwner(expanded),expanded.side).map(c=>chunkChip(expanded,c)).join(''):'';
  $('expandedChunkStrip').hidden=!$('expandedChunkStrip').innerHTML;
  renderChunkTargets();
}
function currentChunkInstance(){
  const entry=chunkEntry(chunkEdit.entry),owner=chunkOwner(entry),chunk=ownerChunks(owner,entry.side).find(c=>c.id===chunkEdit.id);
  if(!chunk)throw new Error('提示词块已移除');
  return {entry,owner,chunk};
}
async function toggleChunkLock(entryId,id){
  await flush();const entry=chunkEntry(entryId),chunk=ownerChunks(chunkOwner(entry),entry.side).find(c=>c.id===id);
  if(!chunk)throw new Error('提示词块已移除');
  chunk.locked=!chunk.locked;if(chunk.locked)chunk.enabled=true;
  chunkEdited(entry);await flush();
}
function expandPromptChunk(entryId,id){
  const entry=chunkEntry(entryId),owner=chunkOwner(entry),list=ownerChunks(owner,entry.side),index=list.findIndex(c=>c.id===id),chunk=list[index];
  if(entry.readOnly||chunk.locked)throw new Error('请先解锁提示词块');
  if(!chunk.enabled)throw new Error('请先启用提示词块');
  entry.owner[entry.key]=[chunk.text,entry.owner[entry.key]].filter(t=>t.trim()).join(',\n');list.splice(index,1);chunkEdited(entry);
}
function openChunkInstance(entryId,id){
  chunkEdit={mode:'instance',entry:entryId,id};const {chunk}=currentChunkInstance();
  $('chunkEditTitle').textContent=chunk.name;$('chunkName').value=chunk.name;$('chunkContent').value=chunk.text;
  $('chunkCategoryLabel').hidden=true;$('chunkInstanceActions').hidden=false;
  $('chunkDelete').textContent='移除';$('chunkDelete').hidden=false;
  updateChunkEditorLock(chunk);$('chunkEditDialog').showModal();
}
function updateChunkEditorLock(chunk){
  const locked=chunk.locked;
  $('chunkName').readOnly=$('chunkContent').readOnly=locked;
  $('chunkSave').disabled=$('chunkDelete').disabled=$('chunkExpand').disabled=locked;
  $('chunkRefresh').disabled=locked||!promptChunkLibrary.chunks.some(c=>c.id===chunk.source_id);
  $('chunkDialogLock').innerHTML=(chunk.locked?CORE_LOCK_ICON:CORE_OPEN_ICON)+(chunk.locked?'解锁':'锁定');$('chunkDialogLock').disabled=false;
}
function openChunkLibraryEditor(id=null,selection=false){
  const source=id?promptChunkLibrary.chunks.find(c=>c.id===id):null;
  let content=source?source.content:'';
  if(selection){
    if(!chunkTarget)throw new Error('先选中要保存的提示词');
    const entry=chunkEntry(chunkTarget.id);
    if(chunkTarget.value!==promptEntryText(entry))throw new Error('提示词已变化，请重新选择');
    if(chunkTarget.start===chunkTarget.end)chunkTarget={...chunkTarget,start:0,end:promptEntryText(entry).length};
    chunkTarget.copyOnly=entry.readOnly;
    content=promptEntryText(entry).slice(chunkTarget.start,chunkTarget.end);
    if(!content.trim())throw new Error('当前框没有可保存的提示词');
  }
  chunkEdit={mode:'library',id,selection:selection?clone(chunkTarget):null};
  $('chunkEditTitle').textContent=source?'编辑提示词块':'新建提示词块';$('chunkName').value=source?source.name:'';$('chunkContent').value=content;
  $('chunkCategoryLabel').hidden=false;$('chunkCategory').value=source?source.category:($('chunkCategoryFilter').value==='*'?'':$('chunkCategoryFilter').value);
  $('chunkCategoryNames').innerHTML=promptChunkLibrary.categories.map(c=>'<option value="'+escapeHTML(c)+'"></option>').join('');
  $('chunkInstanceActions').hidden=true;$('chunkDelete').textContent='删除';$('chunkDelete').hidden=!source;
  $('chunkName').readOnly=$('chunkContent').readOnly=false;$('chunkSave').disabled=$('chunkDelete').disabled=false;
  $('chunkEditDialog').showModal();$('chunkName').focus();
}
async function commitChunkLibrary(next){
  if(chunkLibraryBusy)throw new Error('提示词块正在保存');
  chunkLibraryBusy=true;
  try{promptChunkLibrary=await api.save_prompt_chunks(next);renderChunkLibrary();}
  finally{chunkLibraryBusy=false;}
}
async function saveChunkEditor(close=true){
  const name=$('chunkName').value.trim(),content=$('chunkContent').value;
  if(!name||name.length>64||/[!\r\n]/.test(name)||!content.trim())throw new Error('请填写名称和内容；名称不能包含 ! 或换行');
  if(chunkEdit.mode==='instance'){
    const {entry,chunk}=currentChunkInstance();if(chunk.locked)throw new Error('请先解锁提示词块');
    chunk.name=name;chunk.text=resolveChunkText(content);chunkEdited(entry);await flush();
  }else{
    const next=clone(promptChunkLibrary),category=$('chunkCategory').value.trim(),id=chunkEdit.id||newPromptCoreId();
    if(category&&!next.categories.includes(category))next.categories.push(category);
    const item={id,name,content,category},index=next.chunks.findIndex(c=>c.id===id);
    if(index<0)next.chunks.push(item);else next.chunks[index]=item;
    await commitChunkLibrary(next);
    if(chunkEdit.selection&&!chunkEdit.selection.copyOnly)insertPromptChunk(id,chunkEdit.selection);
  }
  if(close)$('chunkEditDialog').close();
}
async function deleteChunkEditor(){
  if(chunkEdit.mode==='instance'){
    const {entry,owner,chunk}=currentChunkInstance();if(chunk.locked)throw new Error('请先解锁提示词块');
    owner.prompt_chunks[entry.side]=owner.prompt_chunks[entry.side].filter(c=>c.id!==chunk.id);chunkEdited(entry);await flush();
  }else{const next=clone(promptChunkLibrary);next.chunks=next.chunks.filter(c=>c.id!==chunkEdit.id);await commitChunkLibrary(next);}
  $('chunkEditDialog').close();
}
function renderChunkLibrary(){
  if(!chunksReady)return;
  const filter=$('chunkCategoryFilter').value,query=$('chunkSearch').value.trim().toLowerCase();
  $('chunkCategoryFilter').innerHTML='<option value="*">全部分类</option><option value="">未分类</option>'+promptChunkLibrary.categories.map(c=>'<option value="'+escapeHTML(c)+'">'+escapeHTML(c)+'</option>').join('');
  $('chunkCategoryFilter').value=filter==='*'||filter===''||promptChunkLibrary.categories.includes(filter)?filter:'*';
  const category=$('chunkCategoryFilter').value;
  const list=promptChunkLibrary.chunks.filter(c=>(category==='*'||c.category===category)&&(!query||(c.name+' '+c.category+' '+c.content).toLowerCase().includes(query)));
  $('chunkLibraryList').innerHTML=list.map(c=>'<div class="chunk-library-card" draggable="true" data-library-chunk="'+c.id+'"><button type="button" class="chunk-library-name" data-chunk-library-edit="'+c.id+'"><strong>'+escapeHTML(c.name)+'</strong><span>'+escapeHTML(c.content)+'</span></button><button type="button" class="chunk-insert" data-chunk-insert="'+c.id+'" aria-label="插入'+escapeHTML(c.name)+'">＋</button></div>').join('')||'<div class="empty-small">没有提示词块</div>';
  $('chunkCount').textContent=String(promptChunkLibrary.chunks.length);
  $('chunkCategoryDelete').disabled=!category||category==='*';
}
function hideChunkSuggestions(){const p=$('chunkSuggest');if(p.matches(':popover-open'))p.hidePopover();chunkSuggestion=null;}
function showChunkSuggestions(area){
  if(area.readOnly||area.disabled){hideChunkSuggestions();return;}
  const match=area.value.slice(0,area.selectionStart).match(/(?:^|[\s,，])@([^@\n,，]*)$/);
  if(!match){hideChunkSuggestions();return;}
  rememberChunkTarget(area);if(!chunkTarget)return;
  const query=match[1].toLowerCase(),items=promptChunkLibrary.chunks.filter(c=>c.name.toLowerCase().includes(query)).slice(0,12);
  const target={...chunkTarget,start:area.selectionStart-match[1].length-1,end:area.selectionStart};
  chunkSuggestion={target,items,index:0};
  const popup=$('chunkSuggest');popup.innerHTML=items.map((c,i)=>'<button type="button" role="option" aria-selected="'+(i===0)+'" data-suggest-chunk="'+c.id+'">'+escapeHTML(c.name)+'</button>').join('')||'<span>没有匹配的块</span>';
  if(!popup.matches(':popover-open'))popup.showPopover();
  const rect=area.getBoundingClientRect();popup.style.left=Math.max(8,Math.min(innerWidth-280,rect.left))+'px';popup.style.top=Math.max(8,Math.min(innerHeight-popup.offsetHeight-8,rect.bottom))+'px';
}

function bindPromptChunks(){
  chunksReady=true;
  for(const [id,title] of Object.entries(PROMPT_FIELDS)){
    const area=$(id),label=area.closest('.prompt'),button=document.createElement('button');
    button.type='button';button.className='prompt-chunks-button';button.innerHTML=CHUNK_ICON;button.title='提示词块 · @ 调用';button.setAttribute('aria-label',title+'提示词块');
    button.onpointerdown=e=>{e.preventDefault();rememberChunkTarget(area);};
    button.onclick=e=>{e.preventDefault();rememberChunkTarget(area);showLeftPanel('chunks');renderChunkTargets();};
    label.querySelector('.prompt-tools').append(button);
    if(!Object.hasOwn(CORE_FIELDS,id)){
      const strip=document.createElement('div');strip.className='prompt-chunk-strip';strip.dataset.chunkStrip=id;strip.hidden=true;area.before(strip);
    }
  }
  const isPromptArea=target=>target.id==='promptEditorText'||Object.hasOwn(PROMPT_FIELDS,target.id);
  document.addEventListener('focusin',e=>{if(isPromptArea(e.target))rememberChunkTarget(e.target);});
  document.addEventListener('select',e=>{if(isPromptArea(e.target))rememberChunkTarget(e.target);},true);
  document.addEventListener('input',e=>{if(isPromptArea(e.target))showChunkSuggestions(e.target);});
  document.addEventListener('click',e=>{if(!e.target.closest('#chunkSuggest')&&!isPromptArea(e.target))hideChunkSuggestions();});
  document.addEventListener('keydown',e=>{
    if(e.isComposing||!chunkSuggestion||!isPromptArea(e.target))return;
    const s=chunkSuggestion;
    if(!['ArrowDown','ArrowUp','Enter','Escape'].includes(e.key))return;
    e.preventDefault();e.stopImmediatePropagation();
    if(e.key==='Escape'){hideChunkSuggestions();return;}
    if(!s.items.length)return;
    if(e.key==='Enter'){insertPromptChunk(s.items[s.index].id,s.target);return;}
    s.index=(s.index+(e.key==='ArrowDown'?1:-1)+s.items.length)%s.items.length;
    $('chunkSuggest').querySelectorAll('[role=option]').forEach((b,i)=>b.setAttribute('aria-selected',String(i===s.index)));
  },true);
  $('chunkSuggest').onpointerdown=e=>e.preventDefault();
  $('chunkSuggest').onclick=e=>{const b=e.target.closest('[data-suggest-chunk]');if(b)insertPromptChunk(b.dataset.suggestChunk,chunkSuggestion.target);};
  $('chunkSearch').oninput=renderChunkLibrary;$('chunkCategoryFilter').onchange=renderChunkLibrary;
  $('chunkTarget').onchange=()=>{const entry=chunkEntry($('chunkTarget').value),value=promptEntryText(entry);chunkTarget={id:entry.id,identity:chunkTargetIdentity(entry),field:entry.field,start:value.length,end:value.length,value};};
  $('chunkNew').onclick=()=>openChunkLibraryEditor();$('chunkSaveSelection').onclick=()=>{if(!chunkTarget)$('chunkTarget').onchange();openChunkLibraryEditor(null,true);};
  $('chunkLibraryList').onclick=e=>{
    const insert=e.target.closest('[data-chunk-insert]'),edit=e.target.closest('[data-chunk-library-edit]');
    if(insert){if(!chunkTarget||chunkTarget.id!==$('chunkTarget').value)$('chunkTarget').onchange();insertPromptChunk(insert.dataset.chunkInsert);}
    else if(edit)openChunkLibraryEditor(edit.dataset.chunkLibraryEdit);
  };
  $('chunkCategoryNew').onclick=()=>{$('chunkCategoryName').value='';$('chunkCategoryDialog').showModal();$('chunkCategoryName').focus();};
  $('chunkCategorySave').onclick=async()=>{
    const name=$('chunkCategoryName').value.trim();if(!name||name==='*'||name.length>64)throw new Error('分类名称限 1–64 字，不能为 *');
    if(promptChunkLibrary.categories.includes(name))throw new Error('分类已存在');
    const next=clone(promptChunkLibrary);next.categories.push(name);await commitChunkLibrary(next);$('chunkCategoryFilter').value=name;renderChunkLibrary();$('chunkCategoryDialog').close();
  };
  $('chunkCategoryDelete').onclick=async()=>{
    const name=$('chunkCategoryFilter').value;if(!name||name==='*')return;
    const next=clone(promptChunkLibrary);next.categories=next.categories.filter(c=>c!==name);next.chunks.forEach(c=>{if(c.category===name)c.category='';});await commitChunkLibrary(next);
  };
  $('chunkSave').onclick=()=>saveChunkEditor();$('chunkDelete').onclick=deleteChunkEditor;
  $('chunkExpand').onclick=()=>{const {entry,chunk}=currentChunkInstance();expandPromptChunk(entry.id,chunk.id);$('chunkEditDialog').close();};
  $('chunkRefresh').onclick=()=>{const {chunk}=currentChunkInstance();if(chunk.locked)throw new Error('请先解锁提示词块');const source=promptChunkLibrary.chunks.find(c=>c.id===chunk.source_id);$('chunkName').value=source.name;$('chunkContent').value=resolveChunkText(source.content);};
  $('chunkDialogLock').onclick=async()=>{
    let {entry,chunk}=currentChunkInstance();if(!chunk.locked)await saveChunkEditor(false);
    await toggleChunkLock(entry.id,chunk.id);({chunk}=currentChunkInstance());updateChunkEditorLock(chunk);
  };
  document.addEventListener('click',async e=>{
    const button=e.target.closest('[data-chunk-action]');if(!button)return;e.preventDefault();
    const chip=button.closest('[data-chunk-instance]'),entry=chunkEntry(chip.dataset.chunkEntry),id=chip.dataset.chunkInstance;
    if(button.dataset.chunkAction==='edit'){clearTimeout(chunkClickTimer);chunkClickTimer=setTimeout(()=>openChunkInstance(entry.id,id),220);return;}
    if(button.dataset.chunkAction==='lock'){await toggleChunkLock(entry.id,id);return;}
    const chunk=ownerChunks(chunkOwner(entry),entry.side).find(c=>c.id===id);if(chunk.locked||entry.readOnly)return;
    chunk.enabled=!chunk.enabled;chunkEdited(entry);
  });
  document.addEventListener('dblclick',e=>{const b=e.target.closest('.chunk-label');if(!b)return;e.preventDefault();clearTimeout(chunkClickTimer);const chip=b.closest('[data-chunk-instance]');if($('chunkEditDialog').open)$('chunkEditDialog').close();expandPromptChunk(chip.dataset.chunkEntry,chip.dataset.chunkInstance);});
  document.addEventListener('dragstart',e=>{
    const saved=e.target.closest('[data-library-chunk]'),placed=e.target.closest('[data-chunk-instance]');
    if(saved)e.dataTransfer.setData('application/x-novelai-chunk',saved.dataset.libraryChunk);
    else if(placed)e.dataTransfer.setData('application/x-novelai-chunk-instance',JSON.stringify({entry:placed.dataset.chunkEntry,id:placed.dataset.chunkInstance}));
  });
  document.addEventListener('dragover',e=>{if([...e.dataTransfer.types].some(t=>t.startsWith('application/x-novelai-chunk'))){e.preventDefault();e.dataTransfer.dropEffect='copy';}},true);
  document.addEventListener('drop',async e=>{
    const saved=e.dataTransfer.getData('application/x-novelai-chunk'),placed=e.dataTransfer.getData('application/x-novelai-chunk-instance');if(!saved&&!placed)return;
    e.preventDefault();e.stopImmediatePropagation();
    if(saved&&isPromptArea(e.target)){rememberChunkTarget(e.target);insertPromptChunk(saved);return;}
    if(saved&&e.target.id==='chunkCategoryFilter'){
      const category=$('chunkCategoryFilter').value;if(category==='*')return;const next=clone(promptChunkLibrary);next.chunks.find(c=>c.id===saved).category=category;await commitChunkLibrary(next);return;
    }
    const chip=e.target.closest('[data-chunk-instance]');
    if(placed&&chip){
      const from=JSON.parse(placed),entry=chunkEntry(chip.dataset.chunkEntry);if(from.entry!==entry.id||entry.readOnly)return;
      const list=ownerChunks(chunkOwner(entry),entry.side),a=list.findIndex(c=>c.id===from.id),b=list.findIndex(c=>c.id===chip.dataset.chunkInstance);if(a<0||b<0)return;
      list.splice(b,0,list.splice(a,1)[0]);chunkEdited(entry);
    }
  },true);
  renderChunkTargets();renderChunkLibrary();renderChunkInstances();
}

function appendChunkPromptEntries(entries,workspace){
  [workspace,...workspace.characters].forEach((owner,index)=>{
    for(const side of ['positive','negative'])for(const chunk of ownerChunks(owner,side))entries.push({
      id:(index?'charChunk'+(index-1):'globalChunk')+':'+chunk.id+':'+side,
      title:(index?owner.name:'画面')+' · '+chunk.name+(side==='positive'?' 正面':' 负面'),
      owner:chunk,key:'text',side,readOnly:chunk.locked,isChunk:true,chunkOwner:owner,field:null
    });
  });
}

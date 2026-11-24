'use strict';
let promptTagsReady=false, promptTagMode='text', promptTagActiveField='positive', promptTagDrag=null;
const promptTagViews=new Map();

function scanPromptTags(source) {
  const segments=[],stack=[],pairs={'}':'{',']':'[',')':'('};
  let start=0,escaped=false,quoted=false,reason='';
  for(let i=0;i<source.length;i++){
    const char=source[i];
    if(escaped){escaped=false;continue;}
    if(char==='\\'){escaped=true;continue;}
    if(char==='"'){quoted=!quoted;continue;}
    if(quoted)continue;
    if(char==='|'){reason='包含分支语法，请在文本模式编辑';break;}
    const weight=(i===0||/[\s,([{]/.test(source[i-1]))?source.slice(i).match(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)::/):null;
    if(weight){stack.push('::');i+=weight[0].length-1;continue;}
    if(char===':'&&source[i+1]===':'){
      if(stack.pop()!=='::'){reason='权重结构未配对';break;}
      i++;continue;
    }
    if('{[('.includes(char)){stack.push(char);continue;}
    if(Object.hasOwn(pairs,char)){
      if(stack.pop()!==pairs[char]){reason='括号结构未配对';break;}
      continue;
    }
    if(char===','&&!stack.length){segments.push({start,end:i,raw:source.slice(start,i)});start=i+1;}
  }
  if(!reason&&(escaped||quoted||stack.length))reason='存在未闭合的转义、引号或权重括号';
  if(reason)return {source,safe:false,reason,segments:[],tags:[]};
  segments.push({start,end:source.length,raw:source.slice(start)});
  const tags=segments.flatMap((segment,index)=>{
    const text=segment.raw.trim();
    if(!text)return [];
    const leading=segment.raw.length-segment.raw.trimStart().length;
    return [{index,text,start:segment.start+leading,end:segment.start+leading+text.length}];
  });
  return {source,safe:true,reason:'',segments,tags};
}
function changePromptTags(source,operation) {
  const parsed=scanPromptTags(source);
  if(!parsed.safe)throw new Error(parsed.reason+'；原文未改动');
  if(operation.type==='add'||operation.type==='edit'){
    if(!operation.text.trim())throw new Error('标签不能为空');
    const replacement=scanPromptTags(operation.text);
    if(!replacement.safe)throw new Error(replacement.reason+'；原文未改动');
    if(operation.type==='add'){
      if(!parsed.tags.length||!parsed.segments.at(-1).raw.trim())return source+operation.text;
      return source+', '+operation.text;
    }
    const tag=parsed.tags.find(tag=>tag.index===operation.index);
    return source.slice(0,tag.start)+operation.text+source.slice(tag.end);
  }
  if(operation.type==='remove'){
    const selected=new Set(operation.indices);
    return parsed.segments.filter((_,index)=>!selected.has(index)).map(segment=>segment.raw).join(',');
  }
  if(operation.type==='move'){
    if(operation.from===operation.to)return source;
    const segments=parsed.segments.slice(),target=segments[operation.to],item=segments.splice(operation.from,1)[0];
    segments.splice(segments.indexOf(target)+(operation.after?1:0),0,item);
    return segments.map(segment=>segment.raw).join(',');
  }
  throw new Error('未知标签操作');
}
function promptTagEntry(field) {return promptEntries().find(entry=>entry.field===field&&!entry.isChunk);}
function promptTagBinding(view) {
  const entry=promptTagEntry(view.field);
  return entry?{entryId:entry.id,owner:entry.owner,workspace:editorAIWorkspace(),source:view.area.value}:null;
}
function promptTagWritable(view) {
  const entry=promptTagEntry(view.field);
  return !!entry&&!entry.readOnly&&!view.area.readOnly&&!view.area.disabled&&!switchingImage&&!imagePromptVersionBusy&&!view.composing;
}
function samePromptTagBinding(view,binding) {
  const current=promptTagBinding(view);
  return !!current&&current.entryId===binding.entryId&&current.owner===binding.owner&&current.workspace===binding.workspace&&current.source===binding.source;
}
function commitPromptTagChange(view,binding,next) {
  if(!samePromptTagBinding(view,binding)){
    toast('提示词或工作区已变化，请重新选择标签',true);refreshPromptTags();return false;
  }
  if(!promptTagWritable(view)){
    toast('当前分区已锁定或正在切换，未修改提示词',true);refreshPromptTags();return false;
  }
  if(next===binding.source)return true;
  view.area.value=next;
  view.area.dispatchEvent(new Event('input',{bubbles:true}));
  const entry=promptTagEntry(view.field);
  const accepted=view.area.value===next&&promptEntryText(entry)===next;
  if(view.area.value===next&&!accepted){
    view.area.value=promptEntryText(entry);
    toast('标签修改未填入，原提示词已保留',true);
  }
  refreshPromptTags();
  return accepted;
}
function promptTagOperation(view,operation,binding=promptTagBinding(view)) {
  try {
    const next=changePromptTags(binding.source,operation);
    if(commitPromptTagChange(view,binding,next)){view.selected.clear();view.editor.hidden=true;view.feedback.textContent='';refreshPromptTags();}
  }catch(error){view.feedback.textContent=error.message||String(error);}
}
function promptTagSelected(view) {return view.parsed.tags.filter(tag=>view.selected.has(tag.index));}
function promptTagQuery(view) {
  return view.field===promptTagActiveField?$('promptTagSearch').value.trim().toLocaleLowerCase():'';
}
function promptTagVisible(view,tag) {const query=promptTagQuery(view);return !query||tag.text.toLocaleLowerCase().includes(query);}
function copyPromptTagSelection(view) {
  const tags=promptTagSelected(view);
  if(tags.length)copyText(tags.map(tag=>tag.text).join(', '));
}
function locatePromptTagText(view) {
  const tag=promptTagSelected(view)[0];
  setPromptTagMode('text');
  view.area.focus();
  if(tag)view.area.setSelectionRange(tag.start,tag.end);
}
function openPromptTagEdit(view,index=null) {
  if(!view.parsed.safe||!promptTagWritable(view))return;
  view.editBinding=promptTagBinding(view);view.editIndex=index;view.inlineComposing=false;
  view.editText.value=index===null?'':view.parsed.tags.find(tag=>tag.index===index).text;
  view.editText.placeholder=index===null?'添加标签；可使用逗号分隔多个标签':'修改标签内容';
  view.editor.hidden=false;view.feedback.textContent='';
  view.editText.focus();view.editText.select();
}
function applyPromptTagEdit(view) {
  if(view.inlineComposing)return;
  promptTagOperation(view,{type:view.editIndex===null?'add':'edit',index:view.editIndex,text:view.editText.value},view.editBinding);
}
function updatePromptTagControls(view) {
  const selected=promptTagSelected(view),writable=promptTagWritable(view)&&view.parsed.safe;
  view.add.disabled=!writable;view.edit.disabled=!writable||selected.length!==1;
  view.remove.disabled=!writable||!selected.length;
  view.copy.disabled=!selected.length;view.locate.disabled=!selected.length;
  view.all.disabled=!view.parsed.tags.some(tag=>promptTagVisible(view,tag));
  view.count.textContent=selected.length?selected.length+' / '+view.parsed.tags.length:String(view.parsed.tags.length);
  for(const [index,node] of view.chips){
    node.button.setAttribute('aria-pressed',String(view.selected.has(index)));
    node.row.classList.toggle('selected',view.selected.has(index));
    node.row.draggable=writable;
    node.row.hidden=!promptTagVisible(view,view.parsed.tags.find(tag=>tag.index===index));
  }
}
function focusPromptTagField(field) {
  if(promptTagActiveField===field)return;
  promptTagActiveField=field;$('promptTagField').value=field;
  $('promptTagSearch').value='';
  for(const view of promptTagViews.values()){
    view.wrapper.classList.toggle('active-field',view.field===field);
    if(view.parsed)updatePromptTagControls(view);
  }
}
function selectPromptTag(view,tag,event) {
  focusPromptTagField(view.field);
  if(event.shiftKey&&view.anchor!==null){
    const ids=view.parsed.tags.map(tag=>tag.index),a=ids.indexOf(view.anchor),b=ids.indexOf(tag.index);
    view.selected=new Set(ids.slice(Math.min(a,b),Math.max(a,b)+1));
  }else if(event.ctrlKey||event.metaKey){
    if(view.selected.has(tag.index))view.selected.delete(tag.index);else view.selected.add(tag.index);
    view.anchor=tag.index;
  }else{view.selected=new Set([tag.index]);view.anchor=tag.index;}
  updatePromptTagControls(view);
}
function renderPromptTagChips(view) {
  view.chips.clear();view.list.replaceChildren();
  if(!view.parsed.safe){
    const raw=document.createElement('div');raw.className='prompt-tags-raw';raw.textContent=view.area.value;
    view.list.append(raw);view.feedback.textContent=view.parsed.reason+'；原文保留，可切回文本编辑';
    return;
  }
  view.feedback.textContent='';
  for(const tag of view.parsed.tags){
    const row=document.createElement('div');row.className='prompt-tag';
    const button=document.createElement('button');button.type='button';button.className='prompt-tag-label';button.textContent=tag.text;button.title=tag.text;button.setAttribute('aria-pressed','false');
    button.onclick=event=>selectPromptTag(view,tag,event);
    button.ondblclick=event=>{event.preventDefault();view.selected=new Set([tag.index]);openPromptTagEdit(view,tag.index);};
    button.addEventListener('keydown',event=>{
      if(event.isComposing)return;
      if(event.key==='Delete'&&!event.ctrlKey&&!event.metaKey&&!event.altKey){
        event.preventDefault();event.stopPropagation();
        if(!view.selected.has(tag.index))view.selected=new Set([tag.index]);
        if(promptTagWritable(view))promptTagOperation(view,{type:'remove',indices:[...view.selected]});
      }else if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='c'){
        event.preventDefault();event.stopPropagation();
        if(!view.selected.size)view.selected.add(tag.index);copyPromptTagSelection(view);
      }else if(event.altKey&&['ArrowLeft','ArrowRight'].includes(event.key)){
        event.preventDefault();event.stopPropagation();
        const position=view.parsed.tags.findIndex(item=>item.index===tag.index),delta=event.key==='ArrowLeft'?-1:1,target=view.parsed.tags[position+delta];
        if(target&&promptTagWritable(view))promptTagOperation(view,{type:'move',from:tag.index,to:target.index,after:delta>0});
      }else if(event.key==='F2'){event.preventDefault();event.stopPropagation();openPromptTagEdit(view,tag.index);}
    });
    row.addEventListener('dragstart',event=>{
      if(!promptTagWritable(view)||!view.parsed.safe){event.preventDefault();return;}
      promptTagDrag={field:view.field,index:tag.index,binding:promptTagBinding(view)};
      event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('application/x-novelai-prompt-tag',String(tag.index));
      row.classList.add('dragging');event.stopPropagation();
    });
    row.addEventListener('dragover',event=>{
      if(promptTagDrag?.field!==view.field)return;
      event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='move';row.classList.add('drop-target');
    });
    row.addEventListener('dragleave',()=>row.classList.remove('drop-target'));
    row.addEventListener('drop',event=>{
      if(promptTagDrag?.field!==view.field)return;
      event.preventDefault();event.stopPropagation();row.classList.remove('drop-target');
      const drag=promptTagDrag;promptTagDrag=null;
      const rect=row.getBoundingClientRect();
      promptTagOperation(view,{type:'move',from:drag.index,to:tag.index,after:event.clientX>rect.left+rect.width/2},drag.binding);
    });
    row.addEventListener('dragend',()=>{promptTagDrag=null;row.classList.remove('dragging');view.list.querySelectorAll('.drop-target').forEach(node=>node.classList.remove('drop-target'));});
    row.append(button);view.list.append(row);view.chips.set(tag.index,{row,button});
  }
  if(!view.parsed.tags.length){
    const empty=document.createElement('span');empty.className='prompt-tags-empty';empty.textContent='暂无标签';view.list.append(empty);
  }
}
function makePromptTagView(field) {
  const area=$(field),wrapper=document.createElement('div');wrapper.className='prompt-tags-view';wrapper.hidden=true;
  const list=document.createElement('div');list.className='prompt-tags-list';list.setAttribute('aria-label',PROMPT_FIELDS[field]+'标签');
  const toolbar=document.createElement('div');toolbar.className='prompt-tags-toolbar';
  const view={field,area,wrapper,list,toolbar,selected:new Set(),anchor:null,chips:new Map(),parsed:null,binding:null,composing:false,inlineComposing:false};
  function tool(key,label,title){
    const button=document.createElement('button');button.type='button';button.textContent=label;button.title=title;button.className='prompt-tags-tool';
    toolbar.append(button);view[key]=button;
  }
  tool('add','＋ 标签','添加标签');tool('edit','编辑','编辑所选标签 · 双击 / F2');
  tool('remove','删除','删除选中标签');tool('all','全选','选择本分区当前可见的全部标签');
  tool('copy','复制选中','复制选中标签 · Ctrl+C');tool('locate','定位文本','返回原文本并定位选中标签');
  const count=document.createElement('span');count.className='prompt-tags-count';toolbar.append(count);view.count=count;
  const editor=document.createElement('div');editor.className='prompt-tags-inline';editor.hidden=true;
  const editText=document.createElement('textarea');editText.rows=2;editText.spellcheck=false;editText.setAttribute('aria-label',PROMPT_FIELDS[field]+'标签编辑');
  const apply=document.createElement('button');apply.type='button';apply.textContent='应用';apply.className='prompt-tags-apply';
  const cancel=document.createElement('button');cancel.type='button';cancel.textContent='取消';
  editor.append(editText,apply,cancel);view.editor=editor;view.editText=editText;
  const feedback=document.createElement('div');feedback.className='prompt-tags-feedback';feedback.setAttribute('role','status');view.feedback=feedback;
  wrapper.append(list,toolbar,editor,feedback);area.after(wrapper);
  view.add.onclick=()=>openPromptTagEdit(view);
  view.edit.onclick=()=>openPromptTagEdit(view,promptTagSelected(view)[0].index);
  view.remove.onclick=()=>promptTagOperation(view,{type:'remove',indices:[...view.selected]});
  view.copy.onclick=()=>copyPromptTagSelection(view);view.locate.onclick=()=>locatePromptTagText(view);
  view.all.onclick=()=>{view.selected=new Set(view.parsed.tags.filter(tag=>promptTagVisible(view,tag)).map(tag=>tag.index));updatePromptTagControls(view);};
  apply.onclick=()=>applyPromptTagEdit(view);cancel.onclick=()=>{editor.hidden=true;feedback.textContent='';};
  editText.addEventListener('compositionstart',()=>{view.inlineComposing=true;});
  editText.addEventListener('compositionend',()=>{view.inlineComposing=false;});
  editText.addEventListener('keydown',event=>{
    if(event.isComposing||view.inlineComposing)return;
    if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){event.preventDefault();event.stopPropagation();applyPromptTagEdit(view);}
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();editor.hidden=true;feedback.textContent='';}
  });
  area.addEventListener('compositionstart',()=>{view.composing=true;});
  area.addEventListener('compositionend',()=>{view.composing=false;});
  area.addEventListener('input',()=>refreshPromptTags());
  area.addEventListener('focus',()=>focusPromptTagField(field));
  wrapper.addEventListener('focusin',()=>focusPromptTagField(field));
  return view;
}
function refreshPromptTags() {
  if(!promptTagsReady)return;
  const entries=promptEntries(),choices=[];
  for(const [field,view] of promptTagViews){
    const entry=entries.find(entry=>entry.field===field&&!entry.isChunk),active=promptTagMode==='tags'&&!!entry;
    view.wrapper.hidden=!active;view.area.classList.toggle('prompt-tags-source-hidden',active);
    if(!entry){view.editor.hidden=true;view.binding=null;continue;}
    const binding=promptTagBinding(view),contextChanged=!view.binding||view.binding.owner!==binding.owner||view.binding.entryId!==binding.entryId||view.binding.workspace!==binding.workspace;
    const sourceChanged=!view.binding||view.binding.source!==binding.source;
    if(contextChanged||sourceChanged){
      view.selected.clear();view.anchor=null;view.editor.hidden=true;view.binding=binding;
      view.parsed=scanPromptTags(binding.source);renderPromptTagChips(view);
    }
    if(view.area.closest('.prompt').getClientRects().length)choices.push({field,title:entry.title});
  }
  const select=$('promptTagField'),signature=JSON.stringify(choices);
  if(select.dataset.options!==signature){
    select.replaceChildren(...choices.map(choice=>new Option(choice.title,choice.field)));select.dataset.options=signature;
  }
  if(!choices.some(choice=>choice.field===promptTagActiveField)){
    promptTagActiveField=choices.length?choices[0].field:'';$('promptTagSearch').value='';
  }
  for(const view of promptTagViews.values()){
    view.wrapper.classList.toggle('active-field',view.field===promptTagActiveField);
    if(view.binding)updatePromptTagControls(view);
  }
  select.value=promptTagActiveField;select.disabled=!choices.length;
  $('promptTagSearch').disabled=!choices.length||promptTagMode!=='tags';
}
function setPromptTagMode(mode) {
  promptTagMode=mode;
  $('promptTextMode').setAttribute('aria-pressed',String(mode==='text'));
  $('promptTagsMode').setAttribute('aria-pressed',String(mode==='tags'));
  $('promptTextMode').classList.toggle('active',mode==='text');$('promptTagsMode').classList.toggle('active',mode==='tags');
  refreshPromptTags();
}
function bindPromptTags() {
  const tools=document.createElement('div');tools.className='prompt-tag-modebar';tools.id='promptTagModeBar';
  const modes=document.createElement('div');modes.className='prompt-tag-modes';modes.setAttribute('aria-label','提示词编辑模式');
  for(const [id,label,mode] of [['promptTextMode','文本','text'],['promptTagsMode','标签','tags']]){
    const button=document.createElement('button');button.type='button';button.id=id;button.textContent=label;button.onclick=()=>setPromptTagMode(mode);modes.append(button);
  }
  const field=document.createElement('select');field.id='promptTagField';field.setAttribute('aria-label','标签当前分区');
  field.onchange=()=>{focusPromptTagField(field.value);promptTagViews.get(field.value).wrapper.scrollIntoView({block:'nearest'});};
  const search=document.createElement('input');search.id='promptTagSearch';search.type='search';search.placeholder='搜索当前分区';search.setAttribute('aria-label','搜索当前提示词分区的标签');
  search.addEventListener('input',()=>{const view=promptTagViews.get(promptTagActiveField);view.selected.clear();updatePromptTagControls(view);});
  tools.append(modes,field,search);document.querySelector('.editor-quickbar').append(tools);
  for(const field of Object.keys(PROMPT_FIELDS))promptTagViews.set(field,makePromptTagView(field));
  promptTagsReady=true;setPromptTagMode('text');
}

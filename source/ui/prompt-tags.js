'use strict';
let promptTagsReady=false, promptTagMode='text', promptTagActiveField='positive', promptTagDrag=null;
const promptTagViews=new Map();
const dirtyPromptTagFields=new Set();
let promptTagFrame=0;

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
    const weight=(i===0||/[\s,，([{]/.test(source[i-1]))?source.slice(i).match(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)::/):null;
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
    if((char===','||char==='，')&&!stack.length){segments.push({start,end:i,raw:source.slice(start,i)});start=i+1;}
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
// Display only a complete outer shell. Adjacent groups and compound syntax
// remain a single literal; selecting a suggestion must never strip part of it.
function parsePromptTagWeight(text) {
  const numeric=text.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))::([\s\S]+)::$/);
  if(numeric&&!numeric[2].includes('::'))
    return {body:numeric[2],weight:Number(numeric[1]),prefix:numeric[1]+'::',suffix:'::'};
  const brace=text.match(/^(\{+)([^{}]+)(\}+)$/)||text.match(/^(\[+)([^\[\]]+)(\]+)$/);
  if(brace&&brace[1].length===brace[3].length){
    const power=brace[1].length*(text[0]==='{'?1:-1);
    return {body:brace[2],weight:Number((1.05**power).toFixed(2)),prefix:brace[1],suffix:brace[3]};
  }
  return {body:text,weight:1,prefix:'',suffix:''};
}
function promptTagKind(field,{body,prefix}){
  if(/negative$/i.test(field))return 'negative';
  if(prefix)return 'weight';
  const text=body.trim().toLowerCase().replace(/[_-]+/g,' ');
  if(/^(?:artist|画师)\s*[:：]/.test(text))return 'artist';
  if(/^(?:from (?:below|above|behind|the side|side)|(?:cowboy|wide|medium|long|full|overhead|establishing) shot|(?:dutch|low|high|wide) angle|(?:extreme )?close up|(?:upper|lower|full) body|portrait|landscape|panorama|wide aspect ratio|(?:front|side|back|aerial) view|profile|pov|仰拍|仰视|俯拍|俯视|远景|全景|近景|特写|半身|全身|荷兰角|横幅|竖幅)$/.test(text))return 'camera';
  if(/^(?:character|角色|人物)\s*[:：]|^(?:\d+\+?\s*(?:girls?|boys?|people|others?)|solo|couple|multiple (?:girls|boys)|少女|少年|女孩|男孩|单人|双人)$/.test(text))return 'character';
  return 'plain';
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
    const kept=parsed.segments.filter((_,index)=>!selected.has(index));
    return kept.map(({start,raw},i)=>i?source[start-1]+raw:
      selected.has(0)?source.match(/^\s*/)[0]+raw.trimStart():raw).join('');
  }
  if(operation.type==='move'||operation.type==='weight'){
    // Only replace the tag spans. Keep the original spaces, line breaks,
    // empty segments and separators at their precise positions.
    const tags=parsed.tags.slice();
    if(operation.type==='move'){
      if(operation.from===operation.to)return source;
      const [item]=tags.splice(tags.findIndex(tag=>tag.index===operation.from),1);
      tags.splice(tags.findIndex(tag=>tag.index===operation.to)+(operation.after?1:0),0,item);
    }
    const selected=new Set(operation.indices);
    let start=0,next='';
    parsed.tags.forEach((slot,i)=>{
      let text=tags[i].text;
      if(selected.has(slot.index)){
        const {body,weight}=parsePromptTagWeight(text);
        text=weight<0?Number(Math.min(-.1,weight+operation.delta).toFixed(10))+'::'+body+'::':
          formatPromptTagWeight(body,weight+operation.delta);
        if(text===body&&scanPromptTags(body).tags.length>1)text='1.0::'+body+'::';
      }
      next+=source.slice(start,slot.start)+text;
      start=slot.end;
    });
    return next+source.slice(start);
  }
  throw new Error('未知标签操作');
}
function promptTagEntry(field) {return promptEntries().find(entry=>entry.field===field&&!entry.isChunk);}
function promptTagBinding(view,entry=promptTagEntry(view.field)) {
  return entry?{entryId:entry.id,owner:entry.owner,workspace:editorAIWorkspace(),source:view.area.value}:null;
}
function promptTagWritable(view,entry=promptTagEntry(view.field)) {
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
  const projected=promptEntryText(entry);
  const accepted=view.area.value===next&&(projected===next||(entry.owner[entry.key]===next&&projected===next.trim()));
  if(view.area.value===next&&!accepted){
    view.area.value=projected;
    toast('标签修改未填入，原提示词已保留',true);
  }
  return accepted;
}
// Hidden textareas have no native edit target. Keep chip edits local to the
// exact owner and text; never replay one over an AI fill, new draft or lock.
function applyPromptTagStep(view,step,undo=false){
  const {binding,next,chunk,disable}=step;
  const before=undo?{...binding,source:next}:binding;
  if(!samePromptTagBinding(view,before))return false;
  const entry=promptTagEntry(view.field);
  const list=chunk&&ownerChunks(chunkOwner(entry),entry.side);
  const park=disable!==undo;
  if(chunk&&(chunk.enabled||chunk.locked||chunk.text!==step.text||list.includes(chunk)===park))return false;
  if(!commitPromptTagChange(view,before,undo?binding.source:next))return false;
  if(chunk){
    if(park)list.push(chunk);else list.splice(list.indexOf(chunk),1);
    renderChunkInstances();coreChanged();
  }
  view.selected.clear();view.editor.hidden=true;view.feedback.textContent='';
  closePromptInlineEdit(view);
  refreshPromptTags(view.field);
  if(promptTagMode==='tags'){cancelAnimationFrame(promptTagFrame);renderDirtyPromptTags();}
  return true;
}
function promptTagOperation(view,operation,binding=view.binding) {
  if(promptTagMode!=='tags'&&!operation.restore)return false;
  let next;
  try{next=operation.type==='restore'?operation.source:changePromptTags(binding.source,operation);}
  catch(error){view.feedback.textContent=error.message;return false;}
  const chunk=operation.disable||operation.restore;
  const step={binding,next,chunk,disable:!!operation.disable,text:chunk?.text};
  if(!applyPromptTagStep(view,step))return false;
  if(next!==binding.source){
    if(view.undo.at(-1)?.next!==binding.source)view.undo.length=0;
    view.undo.push(step);view.redo.length=0;
    if(view.undo.length>100)view.undo.shift();
  }
  return true;
}
function promptTagHistory(view,event){
  if(event.isComposing||event.keyCode===229||event.altKey||!(event.ctrlKey||event.metaKey))return;
  const target=event.target;
  if(target.matches('input,textarea')&&target!==view.area&&(target!==view.quickAdd||target.value))return;
  const key=event.key.toLowerCase();
  if(key!=='z'&&key!=='y')return;
  const undo=key==='z'&&!event.shiftKey,from=undo?view.undo:view.redo;
  const step=from.at(-1);
  if(!step||!applyPromptTagStep(view,step,undo))return;
  (undo?view.redo:view.undo).push(from.pop());
  event.preventDefault();event.stopPropagation();
  if(target!==view.area)view.quickAdd.focus({preventScroll:true});
}
function disablePromptTag(view,tag){
  if(!promptTagWritable(view))return;
  if(/!macro:[^!\r\n]+!/.test(tag.text)){view.feedback.textContent='请先展开提示词块引用';return;}
  const disable={id:newPromptCoreId(),source_id:'prompt-tag:'+view.field,name:tag.text.slice(0,64),
    text:tag.text,enabled:false,locked:false};
  if(promptTagOperation(view,{type:'remove',indices:[tag.index],disable}))view.quickAdd.focus({preventScroll:true});
}
function restorePromptTag(view,chunk){
  const binding=promptTagBinding(view);
  const step=view.undo.findLast(item=>item.disable&&item.chunk===chunk);
  // A direct toggle restores even the original whitespace and separators.
  // If other text was edited in the meantime, append without overwriting it.
  const operation=step&&step.next===binding.source&&step.text===chunk.text?
    {type:'restore',source:step.binding.source}:{type:'add',text:chunk.text};
  if(promptTagOperation(view,{...operation,restore:chunk},binding)){
    (promptTagMode==='tags'?view.quickAdd:view.area).focus({preventScroll:true});
  }
}
function promptTagSelected(view) {return view.parsed.tags.filter(tag=>view.selected.has(tag.index));}
function promptTagQuery(view) {
  return view.field===promptTagActiveField?$('promptTagSearch').value.trim().toLocaleLowerCase():'';
}
function promptTagVisible(tag,query) {return !query||tag.text.toLocaleLowerCase().includes(query);}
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
  closePromptInlineEdit(view);
  view.editBinding=view.binding;view.editIndex=index;view.inlineComposing=false;
  view.editText.value=index===null?'':view.chips.get(index).tag.text;
  view.editText.placeholder=index===null?'添加标签；可使用逗号分隔多个标签':'修改标签内容';
  view.editor.hidden=false;view.feedback.textContent='';
  view.editText.focus();view.editText.select();
}
function applyPromptTagEdit(view) {
  if(view.inlineComposing)return;
  promptTagOperation(view,{type:view.editIndex===null?'add':'edit',index:view.editIndex,text:view.editText.value},view.editBinding);
}
function updatePromptTagControls(view,entry) {
  const selected=promptTagSelected(view),writable=promptTagWritable(view,entry)&&view.parsed.safe,query=promptTagQuery(view);
  view.add.disabled=!writable;view.edit.disabled=!writable||selected.length!==1;
  view.remove.disabled=!writable||!selected.length;
  view.copy.disabled=!selected.length;view.locate.disabled=!selected.length;
  view.all.disabled=!view.parsed.tags.some(tag=>promptTagVisible(tag,query));
  view.count.textContent=selected.length?selected.length+' / '+view.parsed.tags.length:String(view.parsed.tags.length);
  view.quickAdd.disabled=!writable;
  view.actionbar.hidden=!selected.length;
  if(!writable)closePromptInlineEdit(view);
  if(selected.length){
    const single=selected.length===1;
    const {actions}=view;
    actions.suggest.hidden=actions.edit.hidden=actions.locate.hidden=actions.weight.hidden=actions.disable.hidden=!single;
    actions.all.hidden=single;
    actions.copy.textContent=single?'复制':'复制选中';
    actions.remove.textContent=single?'删除':'删除选中';
    actions.suggest.disabled=actions.edit.disabled=actions.remove.disabled=actions.decrease.disabled=actions.increase.disabled=actions.disable.disabled=!writable;
    if(single)actions.weight.textContent=view.chips.get(selected[0].index).weight+'×';
  }
  for(const [index,node] of view.chips){
    node.button.setAttribute('aria-pressed',String(view.selected.has(index)));
    node.row.classList.toggle('selected',view.selected.has(index));
    node.remove.disabled=!writable;
    node.row.draggable=writable&&view.inline?.node!==node;
    node.row.hidden=!promptTagVisible(node.tag,query);
  }
}
function focusPromptTagField(field) {
  if(promptTagActiveField===field)return;
  const previous=promptTagActiveField;
  promptTagActiveField=field;$('promptTagField').value=field;
  $('promptTagSearch').value='';
  if(promptTagMode!=='tags')return;
  const old=promptTagViews.get(previous);
  if(old){old.wrapper.classList.remove('active-field');if(old.binding)updatePromptTagControls(old);}
  promptTagViews.get(field).wrapper.classList.add('active-field');
}
function selectPromptTag(view,tag,event) {
  focusPromptTagField(view.field);
  closePromptInlineEdit(view);
  if(event.shiftKey&&view.anchor!==null){
    const ids=view.parsed.tags.map(tag=>tag.index),a=ids.indexOf(view.anchor),b=ids.indexOf(tag.index);
    view.selected=new Set(ids.slice(Math.min(a,b),Math.max(a,b)+1));
  }else if(event.ctrlKey||event.metaKey){
    if(view.selected.has(tag.index))view.selected.delete(tag.index);else view.selected.add(tag.index);
    view.anchor=tag.index;
  }else{view.selected=new Set([tag.index]);view.anchor=tag.index;}
  updatePromptTagControls(view);
}
function adjustPromptTagWeights(view,delta){
  const indices=[...view.selected],anchor=view.anchor,count=view.parsed.tags.length;
  const fromBar=view.actionbar.contains(document.activeElement);
  if(!promptTagOperation(view,{type:'weight',indices,delta}))return;
  // Removing a shell from a comma-separated group can expose several tags.
  if(view.parsed.tags.length!==count)return;
  view.selected=new Set(indices);view.anchor=anchor;
  updatePromptTagControls(view);
  view.chips.get(indices.at(-1)).button.focus({preventScroll:fromBar});
}
function closePromptInlineEdit(view){
  if(!view.inline)return;
  const {input,node}=view.inline;
  if(document.activeElement===input)closePromptTagSuggestions();
  input.remove();node.row.classList.remove('editing');node.row.draggable=true;
  view.inline=null;
}
function openPromptInlineEdit(view,index,suggest=false){
  if(!promptTagWritable(view))return;
  const node=view.chips.get(index),binding=view.binding;
  selectPromptTag(view,node.tag,{});
  view.editor.hidden=true;view.feedback.textContent='';
  // A regular input silently drops embedded newlines in grouped tags.
  const input=document.createElement(node.body.includes('\n')?'textarea':'input');
  input.className='prompt-tags-inline-input';input.value=node.body;input.spellcheck=false;
  input.setAttribute('aria-label','改词');
  view.inline={node,input};node.row.draggable=false;node.row.classList.add('editing');
  node.row.append(input);
  bindPromptTagInput(input,body=>{
    if(!body.trim()){view.feedback.textContent='标签不能为空';return;}
    const text=node.prefix+body+node.suffix;
    if(promptTagOperation(view,{type:'edit',index,text},binding))view.chips.get(index)?.button.focus();
  },()=>{
    closePromptInlineEdit(view);view.feedback.textContent='';node.button.focus();
  });
  input.focus();
  if(suggest){
    input.setSelectionRange(input.value.length,input.value.length);
    openPromptTagSuggestions(input);
  }else input.select();
}
function bindPromptTagInput(input,submit,cancel){
  let composing=false;
  const quick=input.classList.contains('prompt-tag-quick-add');
  function commitSeparator(event){
    // Touch keyboards and some IMEs only emit input, not keydown.
    if(composing||event.isComposing)return;
    const pasted=event.inputType==='insertFromPaste';
    if(!pasted&&!/[,，]$/.test(input.value))return;
    const parsed=scanPromptTags(input.value);
    if(!parsed.safe||parsed.segments.length<2)return;
    if(!pasted&&parsed.segments.at(-1).raw)return;
    closePromptTagSuggestions();
    submit(input.value.replace(/[,，]$/,''));
  }
  input.addEventListener('compositionstart',()=>{composing=true;});
  input.addEventListener('compositionend',event=>{composing=false;if(quick)commitSeparator(event);});
  if(quick){
    input.addEventListener('input',commitSeparator);
    input.addEventListener('paste',event=>{
      if(composing)return;
      const text=event.clipboardData.getData('text/plain');
      if(!/[,，\n]/.test(text))return;
      const value=input.value.slice(0,input.selectionStart)+text.replace(/\r\n?/g,'\n')+input.value.slice(input.selectionEnd);
      event.preventDefault();closePromptTagSuggestions();
      input.value=value;
      submit(value);
    });
  }
  input.addEventListener('prompt-tag-pick',event=>{if(!composing)submit(event.detail);});
  input.onkeydown=event=>{
    if(composing||event.isComposing||event.keyCode===229||event.defaultPrevented)return;
    const comma=quick&&(event.key===','||event.key==='，');
    if(comma&&!scanPromptTags(input.value).safe)return;
    const commit=event.key==='Enter'||comma;
    const cancelKey=quick?event.key==='Backspace'&&!input.value:event.key==='Escape';
    if(!commit&&!cancelKey)return;
    event.preventDefault();event.stopPropagation();
    closePromptTagSuggestions();
    if(commit)submit(input.value);else if(!event.repeat)cancel();
  };
}
function makePromptQuickAdd(view){
  const input=document.createElement('input');
  input.className='prompt-tag-quick-add';input.spellcheck=false;
  input.placeholder='＋ 输入词，逗号或回车成块';
  input.setAttribute('aria-label',PROMPT_FIELDS[view.field]+'添加词块');
  bindPromptTagInput(input,text=>{
    if(!text.trim()){input.value='';return;}
    if(!promptTagOperation(view,{type:'add',text:text.trim()}))return;
    input.value='';input.focus();input.scrollIntoView({block:'nearest'});
  },()=>{
    const last=[...view.chips.values()].findLast(node=>!node.row.hidden);
    if(last&&promptTagOperation(view,{type:'remove',indices:[last.tag.index]}))input.focus({preventScroll:true});
  });
  return input;
}
function makePromptTagActions(view){
  const bar=document.createElement('div');bar.className='prompt-tag-actionbar';bar.hidden=true;
  const actions=view.actions={};
  function action(key,label,run){
    const button=document.createElement('button');
    button.type='button';button.textContent=label;button.dataset.action=key;button.onclick=run;
    bar.append(button);actions[key]=button;
  }
  const selectedIndex=()=>promptTagSelected(view)[0].index;
  action('decrease','−',()=>adjustPromptTagWeights(view,-.1));
  actions.weight=document.createElement('span');bar.append(actions.weight);
  action('increase','+',()=>adjustPromptTagWeights(view,.1));
  actions.decrease.title='减权 0.1 · Ctrl+↓';actions.increase.title='加权 0.1 · Ctrl+↑';
  action('suggest','联想换词',()=>openPromptInlineEdit(view,selectedIndex(),true));
  action('edit','改词',()=>openPromptInlineEdit(view,selectedIndex()));
  action('disable','禁用',()=>disablePromptTag(view,promptTagSelected(view)[0]));
  actions.disable.title='暂存为停用词块 · 右键标签也可禁用';
  action('copy','复制',()=>view.copy.click());
  action('all','全选',()=>view.all.click());
  action('locate','定位文本',()=>view.locate.click());
  action('remove','删除',()=>view.remove.click());
  return bar;
}
function promptTagKeydown(view,event){
  if(event.isComposing||event.keyCode===229||event.target.matches('input,textarea'))return;
  const {key,ctrlKey,altKey,metaKey}=event;
  const row=event.target.closest('.prompt-tag');
  const tag=row?view.chips.get(Number(row.dataset.index)).tag:promptTagSelected(view)[0];
  const writable=promptTagWritable(view);
  if((key==='Delete'||key==='Backspace')&&!ctrlKey&&!metaKey&&!altKey){
    if(tag&&writable&&!event.repeat){
      if(!view.selected.has(tag.index))view.selected=new Set([tag.index]);
      promptTagOperation(view,{type:'remove',indices:[...view.selected]});
      view.quickAdd.focus({preventScroll:true});
    }
  }else if((ctrlKey||metaKey)&&key.toLowerCase()==='c'&&tag){
    if(!view.selected.size)view.selected.add(tag.index);
    copyPromptTagSelection(view);
  }else if(ctrlKey&&['ArrowDown','ArrowUp'].includes(key)&&tag){
    if(!view.selected.has(tag.index))selectPromptTag(view,tag,{});
    if(writable)adjustPromptTagWeights(view,key==='ArrowUp' ? .1 : -.1);
  }else if(altKey&&['ArrowLeft','ArrowRight'].includes(key)&&tag){
    const position=view.parsed.tags.indexOf(tag),delta=key==='ArrowLeft'?-1:1,target=view.parsed.tags[position+delta];
    if(target&&writable&&promptTagOperation(view,{type:'move',from:tag.index,to:target.index,after:delta>0})){
      selectPromptTag(view,view.chips.get(target.index).tag,{});
      view.chips.get(target.index).button.focus();
    }
  }else if(key==='F2'){
    if(tag)openPromptInlineEdit(view,tag.index);
  }else return;
  event.preventDefault();event.stopPropagation();
}
function updatePromptTagTranslation(node){
  const {tag,body,button,zh,row}=node;
  const hit=/\p{Script=Han}/u.test(body)?null:promptTagTranslation(body);
  zh.textContent=hit?.zh||'';
  row.title=button.title=hit?.zh?[tag.text,hit.zh,hit.cat].filter(Boolean).join(' · '):tag.text;
}
function refreshPromptTagTranslations(){
  for(const view of promptTagViews.values())
    for(const node of view.chips.values())updatePromptTagTranslation(node);
}
function renderPromptTagChips(view) {
  const previous=view.chips;
  view.chips=new Map();
  if(!view.parsed.safe){
    const raw=document.createElement('div');raw.className='prompt-tags-raw';raw.textContent=view.area.value;
    view.list.replaceChildren(raw);view.feedback.textContent=view.parsed.reason+'；原文保留，可切回文本编辑';
    return;
  }
  view.feedback.textContent='';
  if(!view.quickAdd.parentNode)view.list.replaceChildren(view.quickAdd);
  let cursor=view.list.firstElementChild;
  for(const tag of view.parsed.tags){
    const old=previous.get(tag.index);
    if(old?.tag.text===tag.text){
      Object.assign(old.tag,tag);
      view.chips.set(tag.index,old);
      if(old.row!==cursor)view.list.insertBefore(old.row,cursor);
      cursor=old.row.nextElementSibling;
      continue;
    }
    const row=document.createElement('div');row.className='prompt-tag';row.dataset.index=tag.index;
    const button=document.createElement('button');button.type='button';button.className='prompt-tag-label';
    const body=document.createElement('span');body.className='prompt-tag-body';
    const zh=document.createElement('span');zh.className='prompt-tag-zh';
    const remove=document.createElement('button');remove.type='button';remove.className='prompt-tag-delete';
    remove.textContent='×';remove.title='删除此块';remove.setAttribute('aria-label','删除 '+tag.text);
    remove.onclick=event=>{
      event.stopPropagation();
      promptTagOperation(view,{type:'remove',indices:[tag.index]});
    };
    const node={row,button,remove,tag,zh,...parsePromptTagWeight(tag.text)};
    row.dataset.kind=promptTagKind(view.field,node);
    body.textContent=node.body;button.append(body,zh);
    if(node.prefix){
      const badge=document.createElement('span');badge.className='prompt-tag-weight';
      badge.textContent='×'+node.weight;button.append(badge);
      if(node.weight!==1)row.classList.add(node.weight>1?'weight-up':'weight-down');
    }
    updatePromptTagTranslation(node);
    button.onclick=event=>{
      if(event.target===body&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&promptTagWritable(view))
        openPromptInlineEdit(view,tag.index);
      else selectPromptTag(view,tag,event);
    };
    button.ondblclick=event=>{event.preventDefault();openPromptInlineEdit(view,tag.index);};
    row.oncontextmenu=event=>{
      if(event.target.matches('input,textarea')||!promptTagWritable(view))return;
      event.preventDefault();disablePromptTag(view,tag);
    };
    const after=event=>{const rect=row.getBoundingClientRect();return event.clientX>rect.left+rect.width/2;};
    const clearDrop=()=>row.classList.remove('drop-before','drop-after');
    row.addEventListener('dragstart',event=>{
      if(!row.draggable||!promptTagWritable(view)||!view.parsed.safe){event.preventDefault();return;}
      promptTagDrag={field:view.field,index:tag.index,binding:view.binding};
      event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('application/x-novelai-prompt-tag',String(tag.index));
      row.classList.add('dragging');event.stopPropagation();
    });
    row.addEventListener('dragover',event=>{
      if(promptTagDrag?.field!==view.field)return;
      event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='move';
      const right=after(event);
      row.classList.toggle('drop-before',!right);row.classList.toggle('drop-after',right);
    });
    row.addEventListener('dragleave',event=>{if(!row.contains(event.relatedTarget))clearDrop();});
    row.addEventListener('drop',event=>{
      if(promptTagDrag?.field!==view.field)return;
      event.preventDefault();event.stopPropagation();clearDrop();
      const drag=promptTagDrag;promptTagDrag=null;
      promptTagOperation(view,{type:'move',from:drag.index,to:tag.index,after:after(event)},drag.binding);
    });
    row.addEventListener('dragend',()=>{
      promptTagDrag=null;row.classList.remove('dragging');
      view.list.querySelectorAll('.drop-before,.drop-after').forEach(node=>node.classList.remove('drop-before','drop-after'));
    });
    row.append(button,remove);view.list.insertBefore(row,cursor);view.chips.set(tag.index,node);
  }
  for(const [index,node] of previous)if(view.chips.get(index)!==node)node.row.remove();
}
function makePromptTagView(field) {
  const area=$(field),wrapper=document.createElement('div');wrapper.className='prompt-tags-view';wrapper.hidden=true;
  const list=document.createElement('div');list.className='prompt-tags-list';list.setAttribute('aria-label',PROMPT_FIELDS[field]+'标签');
  const toolbar=document.createElement('div');toolbar.className='prompt-tags-toolbar';
  const view={field,area,wrapper,list,toolbar,selected:new Set(),anchor:null,chips:new Map(),parsed:null,binding:null,composing:false,inlineComposing:false,undo:[],redo:[]};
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
  view.quickAdd=makePromptQuickAdd(view);
  view.actionbar=makePromptTagActions(view);
  wrapper.append(list,view.actionbar,toolbar,editor,feedback);area.after(wrapper);
  wrapper.addEventListener('keydown',event=>promptTagKeydown(view,event));
  for(const node of [wrapper,area])node.addEventListener('keydown',event=>promptTagHistory(view,event));
  view.add.onclick=()=>openPromptTagEdit(view);
  view.edit.onclick=()=>openPromptTagEdit(view,promptTagSelected(view)[0].index);
  view.remove.onclick=()=>promptTagOperation(view,{type:'remove',indices:[...view.selected]});
  view.copy.onclick=()=>copyPromptTagSelection(view);view.locate.onclick=()=>locatePromptTagText(view);
  view.all.onclick=()=>{const query=promptTagQuery(view);view.selected=new Set(view.parsed.tags.filter(tag=>promptTagVisible(tag,query)).map(tag=>tag.index));updatePromptTagControls(view);};
  apply.onclick=()=>applyPromptTagEdit(view);cancel.onclick=()=>{editor.hidden=true;feedback.textContent='';};
  editText.addEventListener('compositionstart',()=>{view.inlineComposing=true;});
  editText.addEventListener('compositionend',()=>{view.inlineComposing=false;});
  editText.addEventListener('keydown',event=>{
    if(event.isComposing||event.keyCode===229||view.inlineComposing)return;
    if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){event.preventDefault();event.stopPropagation();applyPromptTagEdit(view);}
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();editor.hidden=true;feedback.textContent='';}
  });
  area.addEventListener('compositionstart',()=>{view.composing=true;});
  area.addEventListener('compositionend',()=>{view.composing=false;});
  area.addEventListener('input',()=>refreshPromptTags(field));
  area.addEventListener('focus',()=>focusPromptTagField(field));
  wrapper.addEventListener('focusin',()=>focusPromptTagField(field));
  return view;
}
function refreshPromptTags(field) {
  if(!promptTagsReady)return;
  if(field)dirtyPromptTagFields.add(field);
  else for(const key of promptTagViews.keys())dirtyPromptTagFields.add(key);
  if(promptTagMode==='tags'&&!promptTagFrame)promptTagFrame=requestAnimationFrame(renderDirtyPromptTags);
}
function renderDirtyPromptTags() {
  promptTagFrame=0;
  if(dirtyPromptTagFields.size)paintPromptTagViews();
}
function paintPromptTagViews(){
  const entries=new Map(),choices=[],updates=[];
  for(const entry of promptEntries())if(entry.field&&!entry.isChunk)entries.set(entry.field,entry);
  // Read every visible prompt and current binding before changing the layout.
  for(const [field,view] of promptTagViews){
    const entry=entries.get(field);
    if(entry&&view.area.closest('.prompt').getClientRects().length)choices.push({field,title:entry.title});
    if(dirtyPromptTagFields.has(field))updates.push({view,entry,binding:entry?promptTagBinding(view,entry):null});
  }
  dirtyPromptTagFields.clear();
  const select=$('promptTagField'),signature=JSON.stringify(choices);
  if(select.dataset.options!==signature){
    select.replaceChildren(...choices.map(choice=>new Option(choice.title,choice.field)));select.dataset.options=signature;
  }
  if(!choices.some(choice=>choice.field===promptTagActiveField)){
    promptTagActiveField=choices.length?choices[0].field:'';$('promptTagSearch').value='';
  }
  for(const {view,entry,binding} of updates){
    view.wrapper.hidden=!entry;view.area.classList.toggle('prompt-tags-source-hidden',!!entry);
    const previous=view.binding;
    if(!entry||!previous||previous.owner!==binding.owner||previous.entryId!==binding.entryId||previous.workspace!==binding.workspace||previous.source!==binding.source){
      if(!entry||!previous||previous.owner!==binding.owner||previous.workspace!==binding.workspace)view.undo.length=view.redo.length=0;
      closePromptInlineEdit(view);
      if(document.activeElement===view.quickAdd)closePromptTagSuggestions();
      view.quickAdd.value='';
      view.selected.clear();view.anchor=null;view.editor.hidden=true;view.binding=binding;
      if(!entry)continue;
      if(view.parsed?.source!==binding.source){view.parsed=scanPromptTags(binding.source);renderPromptTagChips(view);}
      else if(view.parsed.safe)view.feedback.textContent='';
    }
    view.wrapper.classList.toggle('active-field',view.field===promptTagActiveField);
    updatePromptTagControls(view,entry);
  }
  select.value=promptTagActiveField;select.disabled=!choices.length;
  $('promptTagSearch').disabled=!choices.length;
}
let promptPreferenceWrite=Promise.resolve();
function savePromptPreferences(){
  if(!api?.save_prompt_preferences)return;
  const view=promptTagMode,layout=structuredClone(getPromptLayout());
  // The bridge handles calls on separate threads; preserve the order of clicks.
  promptPreferenceWrite=promptPreferenceWrite.then(()=>api.save_prompt_preferences(view,layout))
    .catch(error=>toast('提示词布局保存失败：'+error.message,true));
}
function restorePromptTagMode(){
  setPromptTagMode(localStorage.getItem('nai_prompt_view_mode_v1')==='tags'?'tags':'text',false);
}
function setPromptTagMode(mode,save=true) {
  promptTagMode=mode;
  for(const [id,value] of [['promptTextMode','text'],['promptTagsMode','tags'],
                           ['promptQuickTextMode','text'],['promptQuickBlocksMode','tags']]){
    $(id).setAttribute('aria-pressed',String(mode===value));
    $(id).classList.toggle('active',mode===value);
  }
  if(save){
    localStorage.setItem('nai_prompt_view_mode_v1',mode);
    savePromptPreferences();
  }
  closePromptTagSuggestions();
  if(mode==='tags'){
    refreshPromptTags();
    paintPromptTagViews();
    loadPromptTagTranslations();
    return;
  }
  if(promptTagFrame){cancelAnimationFrame(promptTagFrame);promptTagFrame=0;}
  $('promptTagField').disabled=true;$('promptTagSearch').disabled=true;
  for(const view of promptTagViews.values()){
    closePromptInlineEdit(view);
    view.wrapper.hidden=true;view.area.classList.remove('prompt-tags-source-hidden');
  }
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
  bindPromptLayout();
  promptTagsReady=true;setPromptTagMode('text',false);
}

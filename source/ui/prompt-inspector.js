"use strict";
let promptInspectorUndo = null;

function promptInspectorTokens(text) {
  const tokens = [], stack = [];
  let start = 0, weights = 0, quoted = false, escaped = false, issue = '';
  const close = {')':'(',']':'[','}':'{'};
  function add(end) {
    const raw = text.slice(start,end);
    if(raw.trim())tokens.push({start,end,raw,previousEnd:tokens.length?tokens[tokens.length-1].end:0});
  }
  for(let i=0;i<text.length;i++) {
    const c=text[i];
    if(escaped){escaped=false;continue;}
    if(c==='\\'){escaped=true;continue;}
    if(c==='"'){quoted=!quoted;continue;}
    if(quoted)continue;
    if(text.slice(i,i+2)==='::') {
      const prefix=text.slice(start,i);
      if(/(?:^|[\s,，[{(])[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(prefix))weights++;
      else if(weights)weights--;
      else issue='权重分隔符未配对，保留原文';
      i++;continue;
    }
    if('([{'.includes(c)){stack.push(c);continue;}
    if(Object.hasOwn(close,c)) {
      if(stack.pop()!==close[c])issue='括号未配对，保留原文';
      continue;
    }
    if(!stack.length&&!weights&&(c===','||c==='，'||c==='\n')){add(i);start=i+1;}
  }
  add(text.length);
  if(stack.length)issue='括号未配对，保留原文';
  if(weights)issue='权重分隔符未配对，保留原文';
  if(quoted||escaped)issue='引号或转义未结束，保留原文';
  return {tokens,issue};
}
function promptInspectorTag(raw) {
  let value=raw.trim(), structured=false;
  while(value.length) {
    const first=value[0],last=value[value.length-1];
    if((first==='{'&&last==='}')||(first==='['&&last===']')||(first==='('&&last===')')) {
      value=value.slice(1,-1).trim();structured=true;continue;
    }
    const weight=value.match(/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)::([\s\S]+)::$/);
    if(weight){value=weight[1].trim();structured=true;continue;}
    break;
  }
  const simple=!!value&&!/[()[\]{}\\|<>"\r\n,，]/.test(value)&&!value.includes('::')&&!value.includes('!macro:');
  return {key:simple?value.toLowerCase().replace(/[_\s]+/g,' '):'opaque:'+raw.trim(),plain:simple&&!structured};
}
function inspectPromptDuplicates(text) {
  const parsed=promptInspectorTokens(text), groups=new Map(), seenPlain=new Set(), removals=[];
  const blocked=parsed.issue||(text.includes('|')?'选择或分段语法仅提示，不去重':text.includes('!macro:')?'词块引用仅提示，不去重':'');
  for(const token of parsed.tokens) {
    const tag=promptInspectorTag(token.raw), item={...token,plain:tag.plain};
    if(!groups.has(tag.key))groups.set(tag.key,[]);
    groups.get(tag.key).push(item);
    if(tag.plain){if(seenPlain.has(tag.key)&&!blocked)removals.push(token);seenPlain.add(tag.key);}
  }
  let after=text;
  for(const token of [...removals].reverse())after=after.slice(0,token.previousEnd)+after.slice(token.end);
  return {groups:[...groups.values()].filter(items=>items.length>1),removals,after,issue:parsed.issue,blocked};
}
function promptInspectorSnapshot(entry) {
  // Inspect stored regions, never the core + ordinary merged display used in basic mode.
  const before=entry.owner[entry.key];
  return {id:entry.id,title:entry.title,owner:entry.owner,workspace:editorAIWorkspace(),
    version:draft.prompt_version||'ai',advanced:advancedPromptsActive(),before,readOnly:entry.readOnly,
    analysis:inspectPromptDuplicates(before)};
}
function promptInspectorCurrent(snapshot,expected) {
  if(editorAIWorkspace()!==snapshot.workspace||advancedPromptsActive()!==snapshot.advanced||(draft.prompt_version||'ai')!==snapshot.version)
    throw new Error('工作区或提示词模式已切换，请重新检查');
  const entry=promptEntries().find(item=>item.id===snapshot.id);
  if(!entry||entry.owner!==snapshot.owner||entry.owner[entry.key]!==expected)
    throw new Error('这段提示词已变化，未覆盖新内容，请重新检查');
  if(entry.readOnly)throw new Error('这段提示词已锁定，未修改');
  return entry;
}
function promptInspectorWrite(entry,value) {
  if(entry.isCore||entry.isChunk||/^basis(?:Char\d+)?:/.test(entry.id))setPromptEntryText(entry,value);
  else setOrdinaryPromptText(entry.owner,chunkOwner(entry),entry.side,value,true);
  chunkEdited(entry);
  if(workflowActive)renderWorkflowBasisSummary();
}
function applyPromptInspection(snapshot) {
  const entry=promptInspectorCurrent(snapshot,snapshot.before);
  if(!snapshot.analysis.removals.length)throw new Error('没有可安全去重的内容');
  promptInspectorWrite(entry,snapshot.analysis.after);
  promptInspectorUndo={...snapshot,after:entry.owner[entry.key]};
  return snapshot.analysis.removals.length;
}
function undoPromptInspection() {
  if(!promptInspectorUndo)throw new Error('没有可撤销的去重');
  const record=promptInspectorUndo,entry=promptInspectorCurrent(record,record.after);
  promptInspectorWrite(entry,record.before);
  promptInspectorUndo=null;
}
function promptInspectorElement(tag,className,text) {
  const el=document.createElement(tag);el.className=className;
  if(text!==undefined)el.textContent=text;
  return el;
}
function promptInspectorButton(text,action,className='quiet') {
  const button=promptInspectorElement('button',className,text);button.type='button';button.onclick=action;return button;
}
function promptInspectorAction(action) {
  try{action();}catch(error){$('promptInspectorStatus').textContent=error.message;}
}
function renderPromptInspector(message='') {
  const list=$('promptInspectorList');list.replaceChildren();
  let duplicates=0;
  for(const entry of promptEntries()) {
    const snapshot=promptInspectorSnapshot(entry),analysis=snapshot.analysis;
    if(!analysis.groups.length&&!analysis.issue)continue;
    duplicates+=analysis.groups.reduce((sum,group)=>sum+group.length-1,0);
    const card=promptInspectorElement('section','prompt-inspector-card');
    const heading=promptInspectorElement('div','prompt-inspector-heading');
    heading.append(promptInspectorElement('strong','',snapshot.title));
    if(snapshot.readOnly)heading.append(promptInspectorElement('span','prompt-inspector-note','已锁定'));
    card.append(heading);
    for(const group of analysis.groups) {
      const row=promptInspectorElement('div','prompt-inspector-group');
      group.forEach(item=>row.append(promptInspectorElement('code',item.plain?'':'prompt-inspector-protected',item.raw.trim())));
      if(group.some(item=>!item.plain))row.append(promptInspectorElement('span','prompt-inspector-note','权重或结构保留'));
      card.append(row);
    }
    if(analysis.blocked)card.append(promptInspectorElement('p','prompt-inspector-note',analysis.blocked));
    if(analysis.removals.length&&!snapshot.readOnly) {
      const preview=promptInspectorElement('div','prompt-inspector-preview');preview.hidden=true;
      preview.append(promptInspectorElement('span','prompt-inspector-note','去重后'));
      preview.append(promptInspectorElement('pre','prompt-inspector-text',analysis.after));
      const actions=promptInspectorElement('div','prompt-inspector-actions');
      const start=promptInspectorButton('预览去重 · '+analysis.removals.length,()=>{preview.hidden=false;start.hidden=true;});
      actions.append(promptInspectorButton('确认去重',()=>promptInspectorAction(()=>{
        const count=applyPromptInspection(snapshot);renderPromptInspector('已去重 '+count+' 处');
      }),'accent-btn'));
      actions.append(promptInspectorButton('取消',()=>{preview.hidden=true;start.hidden=false;}));
      preview.append(actions);card.append(start,preview);
    }
    list.append(card);
  }
  if(!list.childElementCount)list.append(promptInspectorElement('p','prompt-inspector-empty','未发现可识别的重复提示词'));
  $('promptInspectorStatus').textContent=message||(duplicates?'发现 '+duplicates+' 处同名或重复内容':'检查完成');
  $('promptInspectorUndo').disabled=!promptInspectorUndo;
}
function bindPromptInspector() {
  const button=promptInspectorButton('提示词检查',()=>{renderPromptInspector();$('promptInspectorDialog').showModal();});
  button.id='promptInspectorBtn';document.querySelector('.editor-quickbar').append(button);
  const dialog=promptInspectorElement('dialog','prompt-inspector-dialog');dialog.id='promptInspectorDialog';
  dialog.setAttribute('aria-labelledby','promptInspectorTitle');
  const header=promptInspectorElement('header','prompt-inspector-heading');
  const title=promptInspectorElement('h2','','提示词检查');title.id='promptInspectorTitle';
  const close=promptInspectorButton('×',()=>dialog.close(),'close');close.setAttribute('aria-label','关闭提示词检查');header.append(title,close);
  const rule=promptInspectorElement('p','prompt-inspector-note','各区域独立检查；大小写、下划线与空白视为同名。复杂语法只提示，不自动改写。');
  const list=promptInspectorElement('div','prompt-inspector-list');list.id='promptInspectorList';
  const footer=promptInspectorElement('footer','prompt-inspector-footer');
  const status=promptInspectorElement('span','prompt-inspector-status');status.id='promptInspectorStatus';status.setAttribute('role','status');
  const actions=promptInspectorElement('div','prompt-inspector-actions');
  const undo=promptInspectorButton('撤销上次去重',()=>promptInspectorAction(()=>{undoPromptInspection();renderPromptInspector('已撤销去重');}));undo.id='promptInspectorUndo';
  actions.append(promptInspectorButton('重新检查',()=>renderPromptInspector()),undo);footer.append(status,actions);
  dialog.append(header,rule,list,footer);document.body.append(dialog);
  dialog.addEventListener('close',()=>button.focus());
}

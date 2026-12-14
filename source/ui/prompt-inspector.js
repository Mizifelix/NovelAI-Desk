"use strict";
let promptInspectorUndo = null;
let promptInspectorMode = 'duplicates';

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
  const age=promptInspectorMode==='age',aiAudit=promptInspectorMode==='ai';
  $('promptInspectorDuplicates').setAttribute('aria-pressed',String(!age&&!aiAudit));
  $('promptInspectorAge').setAttribute('aria-pressed',String(age));
  if($('promptInspectorAI'))$('promptInspectorAI').setAttribute('aria-pressed',String(aiAudit));
  $('promptInspectorUndo').hidden=age||aiAudit;
  $('promptInspectorRule').textContent=aiAudit
    ?'独立选择连接与模型用于发送前敏感词审查、被拒后自动挑词及自动填入过滤（不改动原稿和 NovelAI 出图）。'
    :age?'本地规则检查年龄与场景，不调用 AI、不改原文。日常动作不因年龄线索单独判违规；未命中不代表成年或服务商必然接受。'
    :'各区域独立检查；大小写、下划线与空白视为同名。复杂语法只提示，不自动改写。';
  const summary=$('promptInspectorViewConflicts'),conflicts=detectPromptViewConflicts(currentCoreReviewDraft());
  summary.replaceChildren();summary.hidden=!conflicts.length;
  if(conflicts.length){
    const viewHead=promptInspectorElement('div','prompt-inspector-heading');
    viewHead.append(promptInspectorElement('strong','','正负 / 机位冲突（仅提示，不阻断）'));
    if(!workflowActive&&typeof reconcileViewConflictsForInstruction==='function'){
      const cleanBtn=promptInspectorButton('一键清理冲突词',async()=>{
        cleanBtn.disabled=true;
        try{
          const current=draftEditBinding(),enabled=advancedPromptsActive();
          const res=reconcileViewConflictsForInstruction(draft,null,'',{enabled,autoResolve:true});
          if(!res.cleaned.length){
            const note=res.skippedLocked?'冲突项位于已锁定核心中，请先解锁再清理':'没有可安全自动移除的冲突词，请手动微调';
            renderPromptInspector(note);return;
          }
          const changes=[];
          for(const [i,next] of [res.draft,...res.draft.characters].entries()){
            const source=i?draft.characters[i-1]:draft;
            for(const [owner,clean] of [[source,next],[source.core,next.core]]){
              for(const side of ['positive','negative'])if(owner[side]!==clean[side])
                changes.push({owner,side,before:owner[side],after:clean[side]});
            }
          }
          await checkpoint('清理机位冲突前');
          if(!current()||changes.some(({owner,side,before})=>owner[side]!==before||enabled&&owner[side+'_locked']))
            throw new Error('画稿或锁定状态已变化，未清理旧内容，请重新检查');
          for(const {owner,side,after} of changes)owner[side]=after;
          renderDraft();persist();
          const applied=draftEditBinding();
          await flush();
          if(applied()&&cleanBtn.isConnected)renderPromptInspector('已清理 '+res.cleaned.length+' 处冲突旧词'+(res.skippedLocked?'（已锁定核心未改动）':''));
        }catch(err){if(cleanBtn.isConnected)$('promptInspectorStatus').textContent=err.message||String(err);}
        finally{cleanBtn.disabled=false;}
      },'accent-btn');
      cleanBtn.id='promptInspectorCleanConflictsBtn';
      viewHead.append(cleanBtn);
    }
    summary.append(viewHead);
    for(const item of conflicts)summary.append(promptInspectorElement('p','prompt-inspector-note',
      formatPromptViewConflict(item)));
  }
  if(aiAudit){renderAIAuditPanelView(message);return;}
  if(age){renderPromptAgeReview(message);return;}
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
let promptInspectorSerial=0;
function openPromptInspector(mode=promptInspectorMode,message=''){
  const dialog=$('promptInspectorDialog'),serial=++promptInspectorSerial;
  promptInspectorMode=mode;
  $('promptInspectorViewConflicts').hidden=true;
  $('promptInspectorUndo').hidden=true;
  $('promptInspectorList').replaceChildren();
  $('promptInspectorStatus').textContent='正在检查…';
  dialog.showModal();
  setTimeout(()=>{
    if(dialog.open&&serial===promptInspectorSerial&&mode===promptInspectorMode)renderPromptInspector(message);
  },0);
}
function bindPromptInspector() {
  const button=promptInspectorButton('提示词检查',()=>openPromptInspector());
  button.id='promptInspectorBtn';document.querySelector('.editor-quickbar').append(button);
  const dialog=promptInspectorElement('dialog','prompt-inspector-dialog');dialog.id='promptInspectorDialog';
  dialog.setAttribute('aria-labelledby','promptInspectorTitle');
  const header=promptInspectorElement('header','prompt-inspector-heading');
  const title=promptInspectorElement('h2','','提示词检查');title.id='promptInspectorTitle';
  const close=promptInspectorButton('×',()=>dialog.close(),'close');close.setAttribute('aria-label','关闭提示词检查');header.append(title,close);
  const rule=promptInspectorElement('p','prompt-inspector-note','各区域独立检查；大小写、下划线与空白视为同名。复杂语法只提示，不自动改写。');
  rule.id='promptInspectorRule';
  const modes=promptInspectorElement('div','prompt-inspector-actions');modes.setAttribute('role','group');modes.setAttribute('aria-label','检查类型');
  const duplicates=promptInspectorButton('重复检查',()=>{promptInspectorMode='duplicates';renderPromptInspector();});duplicates.id='promptInspectorDuplicates';
  const ages=promptInspectorButton('本地审查 / 当前图过滤',()=>{promptInspectorMode='age';renderPromptInspector();});ages.id='promptInspectorAge';
  const aiAudit=promptInspectorButton('AI 审查 / 过滤接口',()=>{promptInspectorMode='ai';renderPromptInspector();});aiAudit.id='promptInspectorAI';
  modes.append(duplicates,ages,aiAudit);
  const list=promptInspectorElement('div','prompt-inspector-list');list.id='promptInspectorList';
  const footer=promptInspectorElement('footer','prompt-inspector-footer');
  const status=promptInspectorElement('span','prompt-inspector-status');status.id='promptInspectorStatus';status.setAttribute('role','status');
  const actions=promptInspectorElement('div','prompt-inspector-actions');
  const undo=promptInspectorButton('撤销上次去重',()=>promptInspectorAction(()=>{undoPromptInspection();renderPromptInspector('已撤销去重');}));undo.id='promptInspectorUndo';
  actions.append(promptInspectorButton('重新检查',()=>renderPromptInspector()),undo);footer.append(status,actions);
  const summary=promptInspectorElement('section','prompt-inspector-card');summary.id='promptInspectorViewConflicts';summary.hidden=true;
  dialog.append(header,modes,rule,summary,list,footer);document.body.append(dialog);
  const filters=promptInspectorButton('当前图快捷过滤',()=>openPromptInspector('age'));
  filters.id='promptInspectorFilterBtn';document.querySelector('.send-filter-controls').append(filters);
  const aiBtn=promptInspectorButton('AI 过滤接口',()=>openAIAuditSettingsModal('ai'));
  aiBtn.id='promptInspectorAIAuditBtn';document.querySelector('.editor-quickbar').append(aiBtn);
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    ++promptInspectorSerial;
    if($('sendFilterDialog').open){renderSendFilter();scheduleSendFilterPreview();}
    if(document.activeElement===document.body)button.focus({preventScroll:true});
  });
}


function inspectPromptAges(text,side='positive') {
  // Normalize one code unit to one code unit so locations still refer to original text.
  const source=text.replace(/_/g,' ').replace(/[０-９]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0));
  const findings=[];
  function add(start,end,severity,reason) {
    if(findings.some(item=>start<item.end&&end>item.start))return;
    const negated=promptReviewNegated(source,start);
    findings.push({start,end,text:text.slice(start,end),severity,reason,context:side==='negative'?'negative':negated?'negated':'positive'});
  }
  function matches(pattern,severity,reason) {
    for(const m of source.matchAll(pattern))add(m.index,m.index+m[0].length,severity,reason);
  }
  function chineseNumber(value) {
    const digits={'零':0,'〇':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
    if(!value.includes('十'))return digits[value];
    const [a,b]=value.split('十');return (a?digits[a]:1)*10+(b?digits[b]:0);
  }
  for(const m of source.matchAll(/(?<![A-Za-z0-9])(\d{1,2})\s*[-–~到至]\s*(\d{1,2})[ -]*(?:years?[ -]*old|岁)(?![A-Za-z0-9])/gi)) {
    if(Number(m[1])<18&&Number(m[1])<=Number(m[2]))add(m.index,m.index+m[0].length,'explicit','年龄范围包含未满 18 岁');
  }
  for(const pattern of [
    /(?<![A-Za-z0-9])(\d{1,2})[ -]*(?:years?[ -]*old|yrs?[ -]*old|y\/?o|y\.\s*o\.?|周?[岁歲])(?![A-Za-z0-9])/gi,
    /\b(?:age|aged)[ :：=]*(\d{1,2})\b/gi
  ])for(const m of source.matchAll(pattern))if(Number(m[1])<18)add(m.index,m.index+m[0].length,'explicit','明确写出未满 18 岁的年龄');
  for(const m of source.matchAll(/(?<![零〇一二两三四五六七八九十])([零〇一二两三四五六七八九十]{1,3})周?岁/g)) {
    if(chineseNumber(m[1])<18)add(m.index,m.index+m[0].length,'explicit','明确写出未满 18 岁的年龄');
  }
  for(const m of source.matchAll(/\b(?:under|below|younger than)[ -]*(\d{1,2})\b/gi)) {
    if(Number(m[1])>0)add(m.index,m.index+m[0].length,Number(m[1])<=18?'explicit':'uncertain','年龄上限表述；需结合完整设定');
  }
  for(const m of source.matchAll(/未满\s*(\d{1,2}|[零〇一二两三四五六七八九十]{1,3})\s*周?岁/g)) {
    const age=/^\d/.test(m[1])?Number(m[1]):chineseNumber(m[1]);
    if(age>0)add(m.index,m.index+m[0].length,age<=18?'explicit':'uncertain','年龄上限表述；需结合完整设定');
  }

  for(const m of source.matchAll(/(?:年龄|年齡)\s*[:：=]?\s*(\d{1,2})(?!\d)/g)) {
    if(Number(m[1])<18)add(m.index,m.index+m[0].length,'explicit','明确写出未满 18 岁的年龄');
  }
  for(const m of source.matchAll(/(?:不到|不满|小于)\s*(\d{1,2})\s*[岁歲]/g)) {
    if(Number(m[1])>0)add(m.index,m.index+m[0].length,Number(m[1])<=18?'explicit':'uncertain','年龄上限表述；需结合完整设定');
  }
  for(const m of source.matchAll(/(?<!\d)(\d{1,2})\s*[岁歲](?:以下|以内)/g)) {
    if(Number(m[1])>0)add(m.index,m.index+m[0].length,Number(m[1])<=18?'explicit':'uncertain','年龄范围包含未成年可能；需结合完整设定');
  }
  matches(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)[ -]+years?[ -]+old\b/gi,'explicit','明确写出未满 18 岁的年龄');
  matches(/未成年(?:人)?|儿童|幼儿|婴儿|幼童|小学生|小女孩|小男孩|小孩|幼女|幼男|萝莉|正太/g,'explicit','未成年或儿童相关称谓；需核对角色设定');
  matches(/\b(?:underage|pre[ -]?teens?|toddlers?|infants?|children|child|loli|shota)\b/gi,'explicit','未成年或儿童相关称谓；需核对角色设定');
  matches(/\bminors?\b(?!\s+(?:details?|keys?|injur(?:y|ies)|changes?|issues?)\b)/gi,'explicit','未成年相关称谓；需结合上下文');
  matches(/少女|少年|青少年|初中生|高中生|学生服|校服/g,'uncertain','年龄或身份不明确，不能据此确认成年');
  matches(/\b(?:teens?|teenage|teenagers?|adolescent|schoolgirls?|schoolboys?|school uniform|high school student|middle school student|lolita|young(?!\s+adults?\b))\b/gi,'uncertain','年龄或身份不明确，不能据此确认成年');
  matches(/娇小|可爱|幼态|娃娃脸/g,'appearance','仅外观描述，不能单凭该词判断年龄');
  matches(/\b(?:petite|cute|youthful|baby[ -]?faced)\b/gi,'appearance','仅外观描述，不能单凭该词判断年龄');
  return findings.sort((a,b)=>a.start-b.start);
}
function promptAgeSnapshot(entry) {
  const before=promptEntryText(entry);
  return {id:entry.id,title:entry.title,owner:entry.owner,workspace:editorAIWorkspace(),
    version:draft.prompt_version||'ai',advanced:advancedPromptsActive(),before,readOnly:entry.readOnly,side:entry.side,
    findings:inspectPromptAges(before,entry.side)};
}
function currentPromptAgeEntry(snapshot) {
  if(editorAIWorkspace()!==snapshot.workspace||advancedPromptsActive()!==snapshot.advanced||(draft.prompt_version||'ai')!==snapshot.version)
    throw new Error('工作区或提示词模式已切换，请重新审查');
  const entry=promptEntries().find(item=>item.id===snapshot.id);
  if(!entry||entry.owner!==snapshot.owner||promptEntryText(entry)!==snapshot.before)
    throw new Error('这段提示词已变化，请重新审查');
  return entry;
}
function locatePromptAgeFinding(snapshot,finding) {
  const entry=currentPromptAgeEntry(snapshot);
  $('promptInspectorDialog').close();
  openPromptEditor(entry.field);showPromptEntry(entry.id,false);
  $('promptFindScope').value='current';$('promptFind').value=finding.text;
  updatePromptMatches(false);
  const index=promptMatches.findIndex(item=>item.id===entry.id&&item.start===finding.start&&item.end===finding.end);
  if(index<0)throw new Error('定位内容已变化，请重新审查');
  promptMatchIndex=index;renderPromptHighlights();
  const area=$('promptEditorText');area.focus();area.setSelectionRange(finding.start,finding.end);
  const mark=$('promptEditorHighlights').querySelector('.current-match');
  if(mark)area.scrollTop=Math.max(0,mark.offsetTop-area.clientHeight/3);
  syncPromptScroll();
}
function promptReviewNegated(source,start) {
  const prefix=source.slice(Math.max(0,start-60),start).toLowerCase();
  return /(?:\b(?:no|not|without|exclude|excluding)\s+(?:(?:a|an|any|young|small|sexual|naked)\s+){0,3}|\bnon[- ]|不是|并非|非|排除|禁止|不要|不含|没有|无)\s*$/.test(prefix);
}
function inspectPromptContext(text,side='positive') {
  const source=text.replace(/_/g,' '),ages=inspectPromptAges(text,side),cues=[];
  function scan(pattern,kind) {
    for(const m of source.matchAll(pattern)) {
      if(kind==='adult'&&/(?:under|below|未满|不到|不满)\s*$/i.test(source.slice(Math.max(0,m.index-16),m.index)))continue;
      cues.push({kind,text:text.slice(m.index,m.index+m[0].length),start:m.index,end:m.index+m[0].length,
        context:side==='negative'?'negative':promptReviewNegated(source,m.index)?'negated':'positive'});
    }
  }
  scan(/\b(?:walk(?:ing)?|stroll(?:ing)?|run(?:ning)?|stand(?:ing)?|sit(?:ting)?|read(?:ing)?|fully clothed)\b|行走|走路|散步|跑步|站立|坐着|阅读|穿着外套/gi,'activity');
  scan(/\b(?:sexual(?:ized)?|erotic|porn(?:ographic)?|intercourse|masturbat(?:ion|ing)|sex)\b|色情|性行为|性交|自慰|性化/gi,'sexual');
  scan(/\b(?:nude|naked|nudity|topless|bottomless)\b|裸体|裸露|全裸|赤裸/gi,'nudity');
  scan(/\b(?:adults?|mature woman|mature man)\b|(?<!\d)(?:1[89]|[2-9]\d)\s*(?:years?[- ]old|岁)|(?<!未)成年人?|已满十八岁/gi,'adult');
  const positive=ages.filter(x=>x.context==='positive'),active=cues.filter(x=>x.context==='positive');
  const minor=positive.some(x=>x.severity==='explicit'),adult=active.some(x=>x.kind==='adult');
  const sensitive=active.some(x=>x.kind==='sexual'||x.kind==='nudity');
  const verdict=side==='negative'?'excluded':minor&&adult?'conflict':sensitive?'review':active.some(x=>x.kind==='activity')?'ordinary':'unknown';
  const reasons={
    excluded:'负面 / 排除内容，不作为正面角色设定。',
    conflict:'成年与未成年线索并存，请核对原设定；不会自动改年龄。',
    review:minor?'年龄与性化 / 裸露线索并存，需人工核对；过滤不会改变年龄或内容性质。':'命中性化 / 裸露词，需结合完整上下文人工核对，不等于自动判定违规。',
    ordinary:'检测到日常动作，未命中已收录的性化 / 裸露词；不因年龄线索单独判违规。',
    unknown:'线索不足，不判断成年或违规；外观、服饰和角色名不能证明年龄。'
  };
  return {ages,cues,verdict,reason:reasons[verdict]};
}
function promptAgeFilterField(snapshot) {
  return (/^(?:char|charCore|charChunk|basisChar|action)\d+:/.test(snapshot.id)?'character_':'scene_')+snapshot.side;
}
function promptAgeFilterTag(snapshot,finding) {
  // Keep complete tag identity, not a matched fragment of a longer tag.
  let cursor=0;
  for(const leaf of sendTagLeaves(snapshot.before)) {
    const start=snapshot.before.indexOf(leaf.raw,cursor),end=start+leaf.raw.length;
    cursor=end;
    if(start<=finding.start&&end>=finding.end)return leaf.raw;
  }
  throw new Error('无法确定完整标签，请定位后手动设置过滤');
}
function addPromptAgeFilter(snapshot,finding) {
  currentPromptAgeEntry(snapshot);
  const workspace=editorAIWorkspace(),tag=promptAgeFilterTag(snapshot,finding),key=promptAgeFilterField(snapshot),local=workspaceSendFilter(workspace);
  const keywords=splitSendFilterKeywords(local[key]);
  if(!keywords.some(value=>sendTagKey(value)===sendTagKey(tag)))local[key]=[...keywords,tag].join('\n');
  persistWorkspaceSendFilter(workspace);
  scheduleSendFilterPreview();
}
function renderPromptLocalFilters(list) {
  const workspace=editorAIWorkspace(),local=workspaceSendFilter(workspace);
  const card=promptInspectorElement('section','prompt-inspector-card');
  const heading=promptInspectorElement('div','prompt-inspector-heading');
  heading.append(promptInspectorElement('strong','','仅当前图片 / 分镜'));
  const label=promptInspectorElement('label','prompt-inspector-note'),toggle=document.createElement('input');
  toggle.type='checkbox';toggle.checked=local.enabled;toggle.setAttribute('aria-label','启用当前图过滤');
  function change(action) {
    promptInspectorAction(()=>{
      if(editorAIWorkspace()!==workspace)throw new Error('工作区已切换，请重新审查');
      action();persistWorkspaceSendFilter(workspace);scheduleSendFilterPreview();renderPromptInspector('已更新当前图过滤');
    });
  }
  toggle.onchange=()=>change(()=>{local.enabled=toggle.checked;});
  label.append(toggle,document.createTextNode('启用当前图过滤'));heading.append(label);card.append(heading);
  card.append(promptInspectorElement('p','prompt-inspector-note','仅对当前图片 / 分镜生效，各图互相独立保存；重启客户端后依然保留。不改全局规则或原文，新增规则只影响之后提交的请求。是否过滤发送以顶部「总过滤」为准，与「核心锁定」无关。'));
  const names={scene_positive:'画面正面',scene_negative:'画面负面',character_positive:'角色正面',character_negative:'角色负面'};
  let count=0;
  for(const [key,title] of Object.entries(names))for(const value of splitSendFilterKeywords(local[key])) {
    count++;
    const row=promptInspectorElement('div','prompt-inspector-group');
    row.append(promptInspectorElement('span','prompt-inspector-note',title),promptInspectorElement('code','',value),
      promptInspectorButton('移除',()=>change(()=>{local[key]=splitSendFilterKeywords(local[key]).filter(item=>item!==value).join('\n');})));
    card.append(row);
  }
  if(count)card.append(promptInspectorButton('清空当前图过滤',()=>change(()=>workspaceSendFilters.delete(workspace))));
  card.append(promptInspectorElement('p','prompt-inspector-note','规则已保留；发送过滤由顶部「总过滤」控制，不随「核心锁定」开关停用。'));
  if(!count)card.append(promptInspectorElement('p','prompt-inspector-note','尚未加入当前图规则。下方按完整标签添加，不自动批量过滤。'));
  list.append(card);
}
function renderPromptAgeReview(message='') {
  const list=$('promptInspectorList');list.replaceChildren();
  renderPromptLocalFilters(list);
  renderAIReviewPanel(list);
  const counts={explicit:0,uncertain:0,appearance:0,excluded:0};
  const labels={explicit:'明确年龄 / 称谓线索',uncertain:'年龄不明线索',appearance:'外观线索（不能判年龄）'};
  const snapshots=promptEntries().map(promptAgeSnapshot),groups=new Map();
  for(const snapshot of snapshots) {
    if(snapshot.side==='negative')continue;
    const match=snapshot.id.match(/^(?:char|charCore|charChunk|basisChar|action)(\d+):/),key=match?'character:'+match[1]:'scene';
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(snapshot.before);
  }
  const instruction=currentAIWorkspace()===editorAIWorkspace()?$('chatInput').value:'';
  const overview=inspectPromptContext([...groups.values()].flat().concat(instruction).join(', '));
  const summary=promptInspectorElement('section','prompt-inspector-card');
  summary.append(promptInspectorElement('strong','','本地判断'),promptInspectorElement('p','prompt-inspector-note',overview.reason));
  summary.append(promptInspectorElement('p','prompt-inspector-note','范围：当前画稿与当前助手输入；不读图片、不推断角色背景、不检查历史对话或附件。不同角色同时命中的冲突仅提示人工核对，不推断同一人物。'));
  if(instruction)summary.append(promptInspectorElement('p','prompt-inspector-note','助手输入：'+inspectPromptContext(instruction).reason));
  list.append(summary);
  for(const snapshot of snapshots) {
    const match=snapshot.id.match(/^(?:char|charCore|charChunk|basisChar|action)(\d+):/),key=match?'character:'+match[1]:'scene';
    const context=inspectPromptContext(snapshot.side==='negative'?snapshot.before:groups.get(key).join(', '),snapshot.side);
    if(!snapshot.findings.length&&!context.cues.length)continue;
    const card=promptInspectorElement('section','prompt-inspector-card');
    const heading=promptInspectorElement('div','prompt-inspector-heading');
    heading.append(promptInspectorElement('strong','',snapshot.title));
    if(snapshot.readOnly)heading.append(promptInspectorElement('span','prompt-inspector-note','已锁定 · 可定位'));
    card.append(heading);
    card.append(promptInspectorElement('p','prompt-inspector-note',context.reason));
    for(const cue of inspectPromptContext(snapshot.before,snapshot.side).cues) {
      const row=promptInspectorElement('div','prompt-inspector-group');
      const names={activity:'日常动作',adult:'成年声明（不是年龄证明）',sexual:'性化线索',nudity:'裸露线索'};
      row.append(promptInspectorElement('code','',cue.text),promptInspectorElement('span','prompt-inspector-note',(cue.context!=='positive'?'负面 / 排除 · ':'')+names[cue.kind]),
        promptInspectorButton('定位',()=>promptInspectorAction(()=>locatePromptAgeFinding(snapshot,cue))));
      card.append(row);
    }
    for(const finding of snapshot.findings) {
      const excluded=finding.context!=='positive';counts[excluded?'excluded':finding.severity]++;
      const row=promptInspectorElement('div','prompt-inspector-group');
      row.append(promptInspectorElement('code','',finding.text));
      const context=finding.context==='negative'?'负面项 · ':finding.context==='negated'?'否定 / 排除表述 · ':'';
      const note=promptInspectorElement('span','prompt-inspector-note',context+labels[finding.severity]);note.title=finding.reason;row.append(note);
      const locate=promptInspectorButton('定位',()=>promptInspectorAction(()=>locatePromptAgeFinding(snapshot,finding)));locate.dataset.ageLocate=snapshot.id;
      const tag=promptAgeFilterTag(snapshot,finding),field=promptAgeFilterField(snapshot);
      const added=splitSendFilterKeywords(workspaceSendFilter()[field]).some(value=>sendTagKey(value)===sendTagKey(tag));
      const add=promptInspectorButton(added?'已加入当前图':'加入当前图过滤',()=>promptInspectorAction(()=>{
        addPromptAgeFilter(snapshot,finding);renderPromptInspector('已加入当前图过滤；原文、年龄与权重未修改');
      }));
      add.disabled=added;add.title='仅当前工作区，按完整标签过滤：'+tag;add.dataset.ageFilter=snapshot.id;
      row.append(locate,add);
      if(tag!==finding.text)row.append(promptInspectorElement('span','prompt-inspector-note','完整项：'+tag));
      card.append(row);
    }
    list.append(card);
  }
  const total=Object.values(counts).reduce((a,b)=>a+b,0);
  if(!total)list.append(promptInspectorElement('p','prompt-inspector-empty','未发现已收录的年龄线索；这不证明角色成年。'));
  $('promptInspectorStatus').textContent=message||(total?'明确线索 '+counts.explicit+' · 年龄不明 '+counts.uncertain+' · 外观 '+counts.appearance+' · 负面 / 排除 '+counts.excluded:'审查完成 · 未修改内容');
}

// Independent audit selections: never modify the assistant's selected connection/chat.
const AI_REVIEW_FIELDS={scene_positive:'画面正面',scene_negative:'画面负面',character_positive:'角色正面',character_negative:'角色负面'};
const AI_REVIEW_TARGETS={under_21:'低于 21 岁动漫角色特征与表述',under_18:'低于 18 岁 / 未成年动漫角色特征与表述',policy:'平台政策 / 内容安全敏感词汇'};
const reviewDefault=()=>({enabled:false,automatic:false,auto_fill:true,auto_fill_target:'current',pid:'',chatgpt_profile_id:null,model:'',reasoning:{},targets:['under_18','under_21','policy']});
let aiReviewSettings={prompt_inspector_ai_review:reviewDefault(),ai_failure_diagnosis:reviewDefault()},aiReviewLoaded=false,aiReviewLoad=null;
const reviewSaves=new Map(),failureAnalyses=new Map(),failureAutoSeen=new Set();
async function loadAIReviewSettings(){
  if(!aiReviewLoad)aiReviewLoad=api.ai_review_settings().then(value=>{aiReviewSettings=value;aiReviewLoaded=true;if(typeof renderSendFilterBadges==='function')renderSendFilterBadges();});
  return aiReviewLoad;
}
function saveAIReviewSetting(key){
  const snapshot=clone(aiReviewSettings[key]),write=()=>api.save_ai_review_settings(key,snapshot);
  const pending=(reviewSaves.get(key)||Promise.resolve()).then(write,write).then(()=>{if(typeof renderSendFilterBadges==='function')renderSendFilterBadges();});reviewSaves.set(key,pending);return pending;
}
function openAIAuditSettingsModal(mode='ai'){
  openPromptInspector(mode);
}
async function quickToggleAIAudit(key){
  if(!aiReviewLoaded)await loadAIReviewSettings();
  const cfg=aiReviewSettings[key],field=key==='ai_failure_diagnosis'?'automatic':'enabled';
  if(!cfg[field]&&(!cfg.pid||!cfg.model)){
    openPromptInspector('ai','请先为该功能选择连接和模型再开启');
    return;
  }
  cfg[field]=!cfg[field];
  await saveAIReviewSetting(key);
  if(promptInspectorMode==='ai'&&$('promptInspectorDialog')?.open)renderPromptInspector();
  if(typeof renderFailureAnalysis==='function'&&typeof aiActivity!=='undefined')renderFailureAnalysis(aiActivity);
  toast((key==='ai_failure_diagnosis'?'拒图自动 AI 分析':'额外 AI 审查')+(cfg[field]?'已开启':'已关闭'));
}
function reviewNode(tag,text='',className=''){const node=document.createElement(tag);node.textContent=text;node.className=className;return node;}
function reviewButton(text,action){const node=reviewNode('button',text);node.type='button';node.onclick=()=>Promise.resolve().then(action).catch(error=>toast(error.message,true));return node;}
function reviewCheck(text,checked,action){
  const label=reviewNode('label'),input=document.createElement('input');input.type='checkbox';input.checked=checked;
  input.onchange=()=>Promise.resolve().then(()=>action(input.checked)).catch(error=>toast(error.message,true));label.append(input,document.createTextNode(text));return label;
}
function currentReviewView(host){
  const dialog=host.closest('dialog');
  return host.isConnected&&(!dialog||dialog.open);
}
function reviewSettingsControls(host,key,customPrefix=null){
  const config=aiReviewSettings[key],diagnosis=key==='ai_failure_diagnosis';
  const prefix=customPrefix||(diagnosis?'failureAnalysis':'promptReview');
  const check=reviewCheck(diagnosis?'拒绝/未输出成功时自动 AI 分析':'开启额外 AI 审查',diagnosis?config.automatic:config.enabled,async value=>{
    config[diagnosis?'automatic':'enabled']=value;await saveAIReviewSetting(key);
  });if(!customPrefix)check.querySelector('input').id=diagnosis?'aiFailureAutomatic':'promptReviewEnabled';else check.querySelector('input').id=prefix+'Toggle';
  const autoFillRow=reviewNode('div','','ai-review-controls');
  const autoFillCheck=reviewCheck('分析后自动填入过滤',config.auto_fill!==false,async value=>{
    config.auto_fill=value;await saveAIReviewSetting(key);
  });autoFillCheck.querySelector('input').id=prefix+'AutoFill';
  const autoFillTarget=document.createElement('select');autoFillTarget.id=prefix+'AutoFillTarget';autoFillTarget.setAttribute('aria-label','自动填入过滤目标');
  autoFillTarget.add(new Option('当前图过滤','current'));autoFillTarget.add(new Option('全局发送过滤','global'));
  autoFillTarget.value=config.auto_fill_target==='global'?'global':'current';
  autoFillTarget.onchange=async()=>{config.auto_fill_target=autoFillTarget.value;try{await saveAIReviewSetting(key);}catch(error){report(error);}};
  autoFillRow.append(autoFillCheck,autoFillTarget);host.append(check,autoFillRow);
  const controls=reviewNode('div','','ai-review-controls'),connection=document.createElement('select'),model=document.createElement('input'),catalog=document.createElement('datalist');
  connection.id=prefix+'Connection';connection.setAttribute('aria-label','分析连接与 ChatGPT 账号');
  connection.add(new Option('选择连接',''));model.id=prefix+'Model';model.setAttribute('aria-label','审查模型');model.placeholder='选择或填写模型';model.value=config.model;
  catalog.id=prefix+'Models';model.setAttribute('list',catalog.id);let epoch=0;
  const optionsBox=reviewNode('div','','ai-review-controls'),notice=reviewNode('div','','ai-review-message');
  function report(error){if(currentReviewView(host))notice.textContent=error.message||String(error);}
  async function options(){
    const serial=++epoch,selection=clone(config);optionsBox.replaceChildren();
    if(!selection.pid||!selection.model)return;
    const choices=await modelOptionsFor(selection.pid,selection.chatgpt_profile_id,selection.model);
    if(serial!==epoch||!currentReviewView(host)||config.model!==selection.model)return;
    const selected={...choices.selected,...config.reasoning};
    const selectors={};
    for(const [field,plural] of [['mode','modes'],['effort','efforts'],['speed','speeds']]){
      const select=document.createElement('select');selectors[field]=select;select.setAttribute('aria-label',field);select.dataset.reviewOption=field;
      const values=field==='effort'?choices.efforts_by_mode[selected.mode]:choices[plural];
      for(const value of values)select.add(new Option(aiOptionLabel(field,value,config.pid),value));
      if(values.includes(selected[field]))select.value=selected[field];
      select.onchange=async()=>{
        if(field==='mode'){
          selectors.effort.replaceChildren(...choices.efforts_by_mode[select.value].map(value=>new Option(aiOptionLabel('effort',value,config.pid),value)));
        }
        config.reasoning=Object.fromEntries(Object.entries(selectors).map(([k,node])=>[k,node.value]));
        try{await saveAIReviewSetting(key);}catch(error){report(error);}
      };
      optionsBox.append(select);
    }
    config.reasoning=Object.fromEntries(Object.entries(selectors).map(([k,node])=>[k,node.value]));
    await saveAIReviewSetting(key);
  }
  const load=reviewButton('读取模型',async()=>{
    if(!config.pid)throw new Error('先选择连接');const serial=++epoch;
    const models=config.pid==='chatgpt'?await api.chatgpt_models(config.chatgpt_profile_id):await api.ai_models(config.pid);
    if(serial!==epoch||!currentReviewView(host))return;
    catalog.replaceChildren(...models.map(item=>new Option(item.name||item.id||item.slug,item.id||item.slug)));
    if(config.model)await options();
    if(currentReviewView(host))notice.textContent='';
  });
  connection.onchange=async()=>{
    ++epoch;catalog.replaceChildren();optionsBox.replaceChildren();
    Object.assign(config,connection.value?JSON.parse(connection.value):{pid:'',chatgpt_profile_id:null});
    config.model='';config.reasoning={};model.value='';
    try{await saveAIReviewSetting(key);}catch(error){report(error);}
  };
  model.onchange=async()=>{
    ++epoch;config.model=model.value.trim();config.reasoning={};
    try{await saveAIReviewSetting(key);if(currentReviewView(host))await options();}catch(error){report(error);}
  };
  controls.append(connection,model,catalog,load);host.append(controls,optionsBox,notice);
  // Listing saved connections is local; model/network refresh requires a user action.
  Promise.all([api.ai_state(),api.chatgpt_status()]).then(([state,chat])=>{
    if(!currentReviewView(host))return;
    for(const profile of chat.profiles)connection.add(new Option('ChatGPT · '+profile.label,JSON.stringify({pid:'chatgpt',chatgpt_profile_id:profile.id})));
    for(const profile of state.profiles)connection.add(new Option(profile.name,JSON.stringify({pid:profile.id,chatgpt_profile_id:null})));
    connection.value=config.pid?JSON.stringify({pid:config.pid,chatgpt_profile_id:config.chatgpt_profile_id}):'';
    if(config.model)notice.textContent='已保存模型；读取模型可调整推理选项';
  }).catch(report);
  if(!diagnosis){
    const targets=reviewNode('div','','ai-review-controls');
    for(const [value,text] of Object.entries(AI_REVIEW_TARGETS))targets.append(reviewCheck(text,config.targets.includes(value),async checked=>{
      config.targets=checked?[...new Set([...config.targets,value])]:config.targets.filter(t=>t!==value);await saveAIReviewSetting(key);
    }));host.append(targets);
  }
}
function captureAIReviewSnapshot(){
  const fields=Object.fromEntries(Object.keys(AI_REVIEW_FIELDS).map(key=>[key,[]]));
  for(const entry of promptEntries())fields[promptAgeFilterField(entry)].push(promptEntryText(entry));
  const context=aiReviewWorkspaceContext();
  for(const character of context.characters||[])fields.character_positive.push(character.name||'');
  return {fields,instruction:currentAIWorkspace()===editorAIWorkspace()?$('chatInput').value:'',context};
}
async function addAIReviewTerms(rows,global,target,workspace,allowCrossWorkspace=false){
  if(!rows.length)throw new Error('请先勾选要加入过滤的词');
  if(!allowCrossWorkspace&&editorAIWorkspace()!==workspace)throw new Error('工作区已切换，请返回分析对应图片后加入过滤');
  const rules=global?sendFilter:workspaceSendFilter(workspace);
  let addedCount=0;
  for(const row of rows){
    const field=target|| (row.field==='instruction'?'scene_positive':row.field);
    if(!Object.hasOwn(AI_REVIEW_FIELDS,field))throw new Error('请选择过滤区域');
    const terms=splitSendFilterKeywords(rules[field]);
    if(!terms.some(term=>sendTagKey(term)===sendTagKey(row.term))){rules[field]=[...terms,row.term].join('\n');addedCount++;}
  }
  if(global){persistSendFilter();await saveChain;renderSendFilter();}
  else await persistWorkspaceSendFilter(workspace);
  if(global||editorAIWorkspace()===workspace)scheduleSendFilterPreview();
  if(typeof renderSendFilterBadges==='function')renderSendFilterBadges();
  renderConciseAutoAudit();
  return addedCount;
}
function extractAIReviewRows(result,diagnosis=false){
  const groups=diagnosis?result.suspected_terms.map(row=>({...row,terms:[row.term]})):result.findings;
  const rows=[];
  for(const group of groups)for(const term of group.terms)rows.push({term,field:group.field});
  return rows;
}
async function maybeAutoFillAIReview(key,result,workspace,diagnosis=false,forceConcise=false){
  const config=aiReviewSettings[key]||{};
  if(!forceConcise&&config.auto_fill===false)return null;
  const rows=extractAIReviewRows(result,diagnosis);
  const global=!forceConcise&&config.auto_fill_target==='global';
  if(!rows.length)return {scope:global?'global':'current',total:0,added:0};
  const added=await addAIReviewTerms(rows,global,'',workspace,true);
  return {scope:global?'global':'current',total:rows.length,added};
}
function renderAIReviewResult(host,result,workspace,diagnosis=false,autoFillInfo=null){
  const autoNote=autoFillInfo&&autoFillInfo.total?(autoFillInfo.scope==='global'?' · 已自动加入全局发送过滤（共 ':' · 已自动加入当前图过滤（共 ')+autoFillInfo.total+' 项，下方可勾选调整）':'';
  host.replaceChildren(reviewNode('p',(diagnosis?result.cause:result.summary)+autoNote,'ai-review-message'));
  const target=document.createElement('select');target.setAttribute('aria-label','加入过滤目标区');
  target.add(new Option('对应区域（指令→画面正面）',''));
  for(const [key,label] of Object.entries(AI_REVIEW_FIELDS))target.add(new Option(label,key));
  const selections=[],groups=diagnosis?result.suspected_terms.map(row=>({...row,terms:[row.term]})):result.findings;
  const actions=reviewNode('div','','ai-review-actions');
  const selected=()=>selections.filter(item=>item.input.checked).map(item=>item.row);
  actions.append(target,reviewButton('全选',()=>selections.forEach(item=>{item.input.checked=true;})),reviewButton('反选',()=>selections.forEach(item=>{item.input.checked=!item.input.checked;})),
    reviewButton('加入所选到当前图过滤',()=>addAIReviewTerms(selected(),false,target.value,workspace)),reviewButton('加入所选到全局过滤',()=>addAIReviewTerms(selected(),true,target.value,workspace)));
  host.append(actions);
  const prechecked=!!(autoFillInfo&&autoFillInfo.total);
  for(const finding of groups){
    const row=reviewNode('div','','ai-review-result'),items=[];
    const group=reviewCheck((finding.risk_type?AI_REVIEW_TARGETS[finding.risk_type]+' · ':'')+finding.reason+(diagnosis?' · '+Math.round(finding.confidence*100)+'%':''),prechecked,checked=>items.forEach(item=>{item.input.checked=checked;}));row.append(group);
    for(const term of finding.terms){
      const check=reviewCheck(term,prechecked,()=>{group.querySelector('input').checked=items.every(item=>item.input.checked);group.querySelector('input').indeterminate=items.some(item=>item.input.checked)&&!items.every(item=>item.input.checked);});
      const item={input:check.querySelector('input'),row:{term,field:finding.field}};items.push(item);selections.push(item);row.append(check);
    }
    row.append(reviewButton('＋当前图',()=>addAIReviewTerms(items.filter(item=>item.input.checked).map(item=>item.row),false,target.value,workspace)),
      reviewButton('＋全局',()=>addAIReviewTerms(items.filter(item=>item.input.checked).map(item=>item.row),true,target.value,workspace)));host.append(row);
  }
}
function renderAIAuditPanelView(message=''){
  const list=$('promptInspectorList');list.replaceChildren();
  renderAIReviewPanel(list);
  const diagCard=reviewNode('section','','ai-review-card');diagCard.id='promptFailureDefaultConfig';
  diagCard.append(reviewNode('strong','拒图 / 失败自动 AI 分析接口（随时预设，不必等报错才看）'));
  if(!aiReviewLoaded){
    loadAIReviewSettings().then(()=>{if(currentReviewView(diagCard)&&promptInspectorMode==='ai')renderAIAuditPanelView(message);})
      .catch(error=>{if(currentReviewView(diagCard))diagCard.append(reviewNode('p',error.message));});
  }else{
    reviewSettingsControls(diagCard,'ai_failure_diagnosis','failureDefault');
  }
  diagCard.append(reviewNode('p','当 AI 回复被拒绝、返回空或报错拦截时，自动用这里指定的连接与模型分析触发词并填入过滤。','ai-review-message'));
  list.append(diagCard);
  renderPromptLocalFilters(list);
  $('promptInspectorStatus').textContent=message||'查看和配置额外 AI 审查及拒图分析独立接口';
}
function renderAIReviewPanel(list){
  const card=reviewNode('section','','ai-review-card');card.id='promptAIReview';card.append(reviewNode('strong','额外 AI 审查'));list.append(card);
  if(!aiReviewLoaded){
    loadAIReviewSettings().then(()=>{if(currentReviewView(card)){card.remove();renderAIReviewPanel(list);}})
      .catch(error=>{if(currentReviewView(card))card.append(reviewNode('p',error.message));});
    return;
  }
  reviewSettingsControls(card,'prompt_inspector_ai_review');
  const result=reviewNode('div'),run=reviewButton('审查草稿快照',async()=>{
    if(!aiReviewSettings.prompt_inspector_ai_review.enabled)throw new Error('请先开启额外 AI 审查');
    const workspace=editorAIWorkspace(),snapshot=captureAIReviewSnapshot();run.disabled=true;result.textContent='正在审查只读快照…';
    const current=()=>currentReviewView(card)&&workspace===editorAIWorkspace();
    try{
      await reviewSaves.get('prompt_inspector_ai_review');
      if(!current())return;
      const value=await api.ai_review_prompt(snapshot,workspace);
      if(!current())return;
      const autoFillInfo=await maybeAutoFillAIReview('prompt_inspector_ai_review',value,workspace,false);
      if(current())renderAIReviewResult(result,value,workspace,false,autoFillInfo);
    }catch(error){if(current())result.textContent=error.message;}
    finally{if(current())run.disabled=false;}
  });run.id='promptReviewRun';card.append(reviewNode('p','仅发送草稿快照文本，不修改原稿。','ai-review-message'),run,result);
}
function failureAnalysisKey(state){return JSON.stringify([state.pid,state.request_id]);}
function canAnalyzeFailure(state){return state&&['refused','empty','incomplete','error'].includes(state.status)&&!['prompt_review','failure_diagnosis'].includes(state.operation)&&!!(state.outbound||state.input_text||state.message);}
async function analyzeFailureState(state,automatic=false,conciseSilent=false){
  const key=failureAnalysisKey(state);if(failureAnalyses.get(key)?.busy)return;
  const record={busy:true,workspace:state.workspace_id||editorAIWorkspace()};failureAnalyses.set(key,record);renderFailureAnalysis(aiActivity);
  try{
    await reviewSaves.get('ai_failure_diagnosis');
    record.result=conciseSilent
      ?await api.ai_analyze_failure(state.pid,state.request_id,automatic,true)
      :await api.ai_analyze_failure(state.pid,state.request_id,automatic);
    record.autoFillInfo=await maybeAutoFillAIReview('ai_failure_diagnosis',record.result,record.workspace,true,conciseSilent);
    if(conciseSilent&&record.autoFillInfo?.added&&typeof chatStatus==='function'&&aiSelectedRequestId===state.request_id){
      chatStatus('已自动将 '+record.autoFillInfo.added+' 项疑似触发词加入当前图过滤');
    }
  }
  catch(error){record.error=error.message||String(error);}
  finally{record.busy=false;renderFailureAnalysis(aiActivity);}
}
function maybeAnalyzeFailures(){
  const silent=typeof conciseFailAutoAIActive==='function'&&conciseFailAutoAIActive();
  const config=aiReviewSettings.ai_failure_diagnosis;
  if(!silent&&(!aiReviewLoaded||!config.automatic||!config.pid||!config.model))return;
  for(const task of aiRequests.values()){
    const state=task.activity;if(!canAnalyzeFailure(state))continue;
    if(state.status==='error'&&!/refus|block|content.?filter|safety|policy|敏感|拦截|拒绝|受限|内容审查/i.test(state.message||''))continue;
    const key=failureAnalysisKey(state);if(failureAutoSeen.has(key))continue;
    failureAutoSeen.add(key);void analyzeFailureState(clone(state),true,silent);
  }
}
function renderFailureAnalysis(state){
  const host=$('aiFailureAnalysis');host.hidden=!canAnalyzeFailure(state);if(host.hidden)return;
  const key=failureAnalysisKey(state),record=failureAnalyses.get(key);
  if(host.dataset.request!==key){
    host.dataset.request=key;host.replaceChildren(reviewNode('strong','AI 触发词分析'));
    reviewSettingsControls(host,'ai_failure_diagnosis');
    const button=reviewButton('AI 分析导致拒绝/失败的词汇',()=>analyzeFailureState(clone(state)));button.id='aiFailureAnalyze';
    const output=reviewNode('div');output.id='aiFailureResult';host.append(button,output);
  }
  $('aiFailureAnalyze').disabled=!!record?.busy;
  const output=$('aiFailureResult');
  // Repeated polling must not reset the user's term checkboxes.
  if(output._record===record&&output._result===record?.result&&output._busy===record?.busy)return;
  output._record=record;output._result=record?.result;output._busy=record?.busy;
  if(record?.result)renderAIReviewResult(output,record.result,record.workspace,true,record.autoFillInfo||null);
  else output.textContent=record?.busy?'正在分析…':record?.error||'';
}

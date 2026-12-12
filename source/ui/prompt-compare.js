'use strict';
let promptCompareSerial=0, promptCompareImageId=null, promptCompareSnapshot=null;

function promptComparisonChunks(owner,side){
  if(owner===null)return '';
  return owner.prompt_chunks[side].map(chunk=>{
    const flags=[chunk.enabled?'启用':'停用',chunk.locked?'锁定':''].filter(Boolean).join(' · ');
    return chunk.name+' ['+flags+']\n'+chunk.text;
  }).join('\n\n');
}
function promptComparisonRows(original,ai){
  const groups=[];
  function addOwner(key,label,left,right,character){
    const rows=[];
    function add(field,title,read,locked=null){
      const before=left===null?'':read(left),after=right===null?'':read(right);
      const beforeLocked=left!==null&&locked!==null&&locked(left);
      const afterLocked=right!==null&&locked!==null&&locked(right);
      rows.push({key:key+':'+field,title,before,after,beforeLocked,afterLocked,
        beforeAbsent:left===null,afterAbsent:right===null,
        changed:before!==after||beforeLocked!==afterLocked||(left===null)!==(right===null)});
    }
    if(character)add('name','角色名称',owner=>owner.name);
    add('core.positive',character?'角色核心正面':'画风核心正面',owner=>owner.core.positive,owner=>owner.core.positive_locked);
    add('positive',character?'角色正面':'画面正面',owner=>owner.positive);
    add('core.negative',character?'角色核心负面':'画风核心负面',owner=>owner.core.negative,owner=>owner.core.negative_locked);
    add('negative',character?'角色负面':'画面负面',owner=>owner.negative);
    if((left!==null&&left.prompt_chunks.positive.length)||(right!==null&&right.prompt_chunks.positive.length))
      add('chunks.positive','正面词块',owner=>promptComparisonChunks(owner,'positive'));
    if((left!==null&&left.prompt_chunks.negative.length)||(right!==null&&right.prompt_chunks.negative.length))
      add('chunks.negative','负面词块',owner=>promptComparisonChunks(owner,'negative'));
    groups.push({key,title:label,rows});
  }
  addOwner('scene','画面',original,ai,false);
  const aiById=new Map(ai.characters.map((owner,index)=>[owner.core_id,{owner,index}]));
  const seen=new Set();
  original.characters.forEach((owner,index)=>{
    const match=aiById.get(owner.core_id);
    const label='角色 '+(index+1)+(match&&match.index!==index?' → '+(match.index+1):'');
    addOwner(owner.core_id,label,owner,match?match.owner:null,true);
    seen.add(owner.core_id);
  });
  ai.characters.forEach((owner,index)=>{
    if(!seen.has(owner.core_id))addOwner(owner.core_id,'角色 '+(index+1)+' · 新增',null,owner,true);
  });
  return groups;
}
function promptComparisonHighlight(before,after){
  const left=Array.from(before),right=Array.from(after);
  let prefix=0,suffix=0;
  while(prefix<left.length&&prefix<right.length&&left[prefix]===right[prefix])prefix++;
  while(suffix<left.length-prefix&&suffix<right.length-prefix&&left[left.length-1-suffix]===right[right.length-1-suffix])suffix++;
  const pieces=value=>[value.slice(0,prefix).join(''),value.slice(prefix,value.length-suffix).join(''),suffix?value.slice(-suffix).join(''):''];
  return {before:pieces(left),after:pieces(right)};
}
function promptCompareElement(tag,className,text){
  const node=document.createElement(tag);
  if(className)node.className=className;
  if(text!==undefined)node.textContent=text;
  return node;
}
function renderPromptComparison(){
  const body=$('promptCompareBody');body.replaceChildren();
  const groups=promptComparisonRows(promptCompareSnapshot.original,promptCompareSnapshot.ai);
  const count=groups.reduce((total,group)=>total+group.rows.filter(row=>row.changed).length,0);
  $('promptCompareStatus').textContent=count?'变化 '+count+' 处':'原图与 AI 提示词相同';
  for(const group of groups){
    const rows=$('promptCompareChangedOnly').checked?group.rows.filter(row=>row.changed):group.rows;
    if(!rows.length)continue;
    const section=promptCompareElement('section','prompt-compare-group');
    section.append(promptCompareElement('h3','',group.title));
    for(const row of rows){
      const item=promptCompareElement('div','prompt-compare-field'+(row.changed?' is-changed':''));
      item.append(promptCompareElement('h4','',row.title));
      const columns=promptCompareElement('div','prompt-compare-columns');
      const diff=promptComparisonHighlight(row.before,row.after);
      for(const side of ['before','after']){
        const cell=promptCompareElement('div','prompt-compare-cell');
        const caption=promptCompareElement('div','prompt-compare-caption',side==='before'?'原图':'AI 编辑版');
        if(row[side+'Locked'])caption.append(promptCompareElement('span','prompt-compare-lock','锁定'));
        cell.append(caption);
        const text=promptCompareElement('pre','');
        if(row[side+'Absent'])text.append(promptCompareElement('em','prompt-compare-empty','此版本无此角色'));
        else if(row[side]==='')text.append(promptCompareElement('em','prompt-compare-empty','空'));
        else if(row.before===row.after)text.textContent=row[side];
        else{
          const [start,changed,end]=diff[side];
          text.append(document.createTextNode(start));
          if(changed)text.append(promptCompareElement(side==='before'?'del':'ins','',changed));
          text.append(document.createTextNode(end));
        }
        cell.append(text);columns.append(cell);
      }
      item.append(columns);section.append(item);
    }
    body.append(section);
  }
}
function promptCompareRequestCurrent(serial,imageId){
  return serial===promptCompareSerial&&$('promptCompareDialog').open&&!workflowActive&&draftImageId===imageId;
}
function invalidatePromptComparison(){
  promptCompareSerial++;
  promptCompareSnapshot=null;
  $('promptCompareBody').replaceChildren();
  $('promptCompareStatus').textContent='已切换图片，请重新打开对照';
}
function syncPromptCompareUI(){
  const button=$('promptCompareOpen');
  if(!button)return;
  button.disabled=workflowActive||draftImageId===null||imagePromptVersionBusy;
  if($('promptCompareDialog').open&&(workflowActive||draftImageId!==promptCompareImageId))invalidatePromptComparison();
}
async function openPromptComparison(){
  if(workflowActive||draftImageId===null||imagePromptVersionBusy)return;
  const imageId=draftImageId,serial=++promptCompareSerial;
  promptCompareImageId=imageId;promptCompareSnapshot=null;
  $('promptCompareBody').replaceChildren();
  $('promptCompareImage').textContent='';
  $('promptCompareStatus').textContent='读取对照…';
  $('promptCompareDialog').showModal();
  try{
    await new Promise(resolve=>setTimeout(resolve,0));
    if(!promptCompareRequestCurrent(serial,imageId))return;
    await flushPendingImageDraft();
    if(!promptCompareRequestCurrent(serial,imageId))return;
    const result=await api.image_prompt_comparison(imageId);
    if(!promptCompareRequestCurrent(serial,imageId))return;
    promptCompareSnapshot=result;
    $('promptCompareImage').textContent=result.title;
    renderPromptComparison();
  }catch(error){
    if(promptCompareRequestCurrent(serial,imageId))$('promptCompareStatus').textContent=String(error.message||error);
  }
}
function bindPromptCompare(){
  const button=promptCompareElement('button','quiet','对照');
  button.id='promptCompareOpen';button.type='button';button.title='对照原图与 AI 编辑版';
  button.onclick=openPromptComparison;
  $('imagePromptVersions').append(button);
  const dialog=promptCompareElement('dialog','prompt-compare-dialog');dialog.id='promptCompareDialog';dialog.setAttribute('aria-labelledby','promptCompareTitle');
  const content=promptCompareElement('div','prompt-compare-content');
  const heading=promptCompareElement('div','modal-heading');
  const title=promptCompareElement('h2','','提示词对照');title.id='promptCompareTitle';heading.append(title);
  const close=promptCompareElement('button','close','×');close.type='button';close.setAttribute('aria-label','关闭提示词对照');close.onclick=()=>dialog.close();
  heading.append(close);
  const toolbar=promptCompareElement('div','prompt-compare-toolbar');
  const image=promptCompareElement('strong','prompt-compare-image');image.id='promptCompareImage';
  const label=promptCompareElement('label','prompt-compare-filter');
  const check=promptCompareElement('input');check.id='promptCompareChangedOnly';check.type='checkbox';check.checked=true;check.onchange=()=>{if(promptCompareSnapshot)renderPromptComparison();};
  label.append(check,document.createTextNode('只看变化'));toolbar.append(image,label);
  const status=promptCompareElement('p','prompt-compare-status');status.id='promptCompareStatus';status.setAttribute('role','status');
  const body=promptCompareElement('div','prompt-compare-body');body.id='promptCompareBody';
  content.append(heading,toolbar,status,body);dialog.append(content);document.body.append(dialog);
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    promptCompareSerial++;promptCompareSnapshot=null;promptCompareImageId=null;
    if(document.activeElement===document.body)button.focus({preventScroll:true});
  });
  syncPromptCompareUI();
}

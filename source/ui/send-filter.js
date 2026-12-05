'use strict';
// Send-only parser. Ordinary parentheses remain literal tag text.
function sendTagKey(value) {
  return value.trim().replace(/\s+/g,' ').replace(/[A-Z]/g,char=>char.toLowerCase());
}
function scanSendTags(text) {
  const stack=[],pairs=new Map(),separators=[];
  let index=0,atStart=true;
  while(index<text.length) {
    const char=text[index];
    if(char==='\\'){index+=2;atStart=false;continue;}
    const weight=atStart?/^[-+]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)::/.exec(text.slice(index)):null;
    if(weight){stack.push({kind:'weight',start:index,content:index+weight[0].length});index+=weight[0].length;continue;}
    if(text.startsWith('::',index)) {
      if(stack.length&&stack[stack.length-1].kind==='weight') {
        const item=stack.pop();pairs.set(item.start,{content:item.content,end:index,after:index+2,kind:item.kind});
      }
      index+=2;atStart=false;continue;
    }
    if('{[('.includes(char)){stack.push({kind:char,start:index,content:index+1});atStart=true;}
    else if('}])'.includes(char)) {
      if(stack.length&&stack[stack.length-1].kind===({'}':'{',']':'[',')':'('})[char]) {
        const item=stack.pop();pairs.set(item.start,{content:item.content,end:index,after:index+1,kind:item.kind});
      }
      atStart=false;
    } else if(',，\r\n'.includes(char)){if(!stack.length)separators.push(index);atStart=true;}
    else if(!/\s/.test(char))atStart=false;
    index++;
  }
  return {pairs,separators};
}
function splitSendFilterKeywords(text) {
  const {separators}=scanSendTags(text),keywords=[];let start=0;
  for(const end of [...separators,text.length]) {
    const keyword=text.slice(start,end).trim();
    if(keyword)keywords.push(keyword);
    start=end+1;
  }
  return keywords;
}
function sendTagLeaves(value,wrappers=[]) {
  const text=value.trim();
  if(!text)return [];
  const {pairs,separators}=scanSendTags(text);
  if(separators.length) {
    const result=[];let start=0;
    for(const end of [...separators,text.length]){result.push(...sendTagLeaves(text.slice(start,end),wrappers));start=end+1;}
    return result;
  }
  const outer=pairs.get(0);
  if(outer&&outer.after===text.length) {
    let end=outer.end;
    if(outer.kind==='(') {
      const weight=/:\s*[-+]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)\s*$/.exec(text.slice(outer.content,end));
      if(!weight)return [{raw:text,wrappers,key:sendTagKey(text)}];
      end=outer.content+weight.index;
    }
    const wrapper={open:text.slice(0,outer.content),close:text.slice(end)};
    const children=sendTagLeaves(text.slice(outer.content,end),[...wrappers,wrapper]);
    if(children.length)return children;
  }
  return [{raw:text,wrappers,key:sendTagKey(text)}];
}
function renderSendTags(leaves) {
  const output=[];let active=[];
  leaves.forEach((leaf,index)=>{
    const wrappers=leaf.wrappers;let common=0;
    while(common<Math.min(active.length,wrappers.length)&&active[common]===wrappers[common])common++;
    for(let i=active.length-1;i>=common;i--)output.push(active[i].close);
    if(index)output.push(', ');
    for(let i=common;i<wrappers.length;i++)output.push(wrappers[i].open);
    output.push(leaf.raw);active=wrappers;
  });
  for(let i=active.length-1;i>=0;i--)output.push(active[i].close);
  return output.join('');
}
function sendTagSelectors(keywords) {
  const plain=new Set(),weighted=new Set();
  for(const keyword of keywords) {
    if(!keyword.trim())continue;
    const leaves=sendTagLeaves(keyword);
    (leaves.length===1&&leaves[0].wrappers.length?weighted:plain).add(sendTagKey(keyword));
  }
  return {plain,weighted};
}
function matchesSendTag(leaf,selectors) {
  return selectors.plain.has(leaf.key)||selectors.weighted.has(sendTagKey(renderSendTags([leaf])));
}
function filterSendTags(text,keywords) {
  const selectors=sendTagSelectors(keywords);
  if(!selectors.plain.size&&!selectors.weighted.size)return {text,removed:[],protected:[]};
  const kept=[],protectedItems=[],occurrences=new Map();
  sendTagLeaves(text).forEach((leaf,index)=>{
    if(matchesSendTag(leaf,selectors)) {
      const occurrence=(occurrences.get(leaf.key)||0)+1;occurrences.set(leaf.key,occurrence);
      protectedItems.push({text:renderSendTags([leaf]),raw:leaf.raw,index,normalized:leaf.key,occurrence,
        weights:leaf.wrappers.map(wrapper=>({...wrapper}))});
    } else kept.push(leaf);
  });
  return {text:protectedItems.length?renderSendTags(kept):text,removed:protectedItems.map(item=>item.text),protected:protectedItems};
}
function restoreSendTagFields(targets,sources,keywords) {
  const selectors=sendTagSelectors(keywords),active={plain:new Set(),weighted:new Set()};
  const protectedKeys=sources.map(source=>new Set(sendTagLeaves(source).filter(leaf=>matchesSendTag(leaf,selectors)).map(leaf=>leaf.key)));
  for(const source of sources)for(const leaf of sendTagLeaves(source)) {
    if(selectors.plain.has(leaf.key))active.plain.add(leaf.key);
    const weighted=sendTagKey(renderSendTags([leaf]));
    if(selectors.weighted.has(weighted))active.weighted.add(weighted);
  }
  if(!active.plain.size&&!active.weighted.size)return targets;
  return targets.map((target,index)=>{
    if(typeof target!=='string')return target;
    const leaves=sendTagLeaves(target),kept=leaves.filter(leaf=>!matchesSendTag(leaf,active)
      &&!protectedKeys.some((keys,slot)=>slot!==index&&keys.has(leaf.key)));
    return restoreSendTags(kept.length===leaves.length?target:renderSendTags(kept),sources[index],keywords);
  });
}
function restoreSendTags(target,source,keywords) {
  const selectors=sendTagSelectors(keywords),original=sendTagLeaves(source);
  const protectedItems=original.map((leaf,index)=>({leaf,index})).filter(item=>matchesSendTag(item.leaf,selectors));
  if(!protectedItems.length)return target;
  // Only selectors that actually hid an original instance can protect a reply.
  const active={plain:new Set(),weighted:new Set()};
  for(const {leaf} of protectedItems) {
    if(selectors.plain.has(leaf.key))active.plain.add(leaf.key);
    const weighted=sendTagKey(renderSendTags([leaf]));
    if(selectors.weighted.has(weighted))active.weighted.add(weighted);
  }
  const kept=sendTagLeaves(target).filter(leaf=>!matchesSendTag(leaf,active));
  const positions=new Map();
  kept.forEach((leaf,index)=>{if(!positions.has(leaf.key))positions.set(leaf.key,[]);positions.get(leaf.key).push(index);});
  const sourceOccurrences=new Map(),ordinals=original.map(leaf=>{
    const index=sourceOccurrences.get(leaf.key)||0;sourceOccurrences.set(leaf.key,index+1);return index;
  });
  const anchorPosition=index=>{
    const candidates=positions.get(original[index].key);
    return candidates?candidates[Math.min(ordinals[index],candidates.length-1)]:-1;
  };
  const beforeSlots=[],afterSlots=[];let nearest=-1;
  original.forEach((leaf,index)=>{
    beforeSlots[index]=nearest;
    const anchor=anchorPosition(index);
    if(!matchesSendTag(leaf,active)&&anchor>=0)nearest=anchor+1;
  });
  nearest=-1;
  for(let index=original.length-1;index>=0;index--) {
    afterSlots[index]=nearest;
    const anchor=anchorPosition(index);
    if(!matchesSendTag(original[index],active)&&anchor>=0)nearest=anchor;
  }
  const slots=new Map();let previous=0;
  for(const {leaf,index} of protectedItems) {
    let slot=beforeSlots[index]>=0?beforeSlots[index]:afterSlots[index];
    if(slot<0)slot=Math.round(index/Math.max(original.length,1)*kept.length);
    slot=Math.max(previous,slot);previous=slot;
    if(!slots.has(slot))slots.set(slot,[]);slots.get(slot).push(leaf);
  }
  const merged=[];
  for(let index=0;index<=kept.length;index++) {
    if(slots.has(index))merged.push(...slots.get(index));
    if(index<kept.length)merged.push(kept[index]);
  }
  return renderSendTags(merged);
}

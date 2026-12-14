'use strict';
// Keep these sources and normalization aligned with send_filter.py (offline parity tests).
const MINOR_PATTERN_SOURCES=["(?<![a-z0-9])(?:e[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*m[\\s_./\\\\-]*e[\\s_./\\\\-]*n[\\s_./\\\\-]*t[\\s_./\\\\-]*a[\\s_./\\\\-]*r[\\s_./\\\\-]*y[\\s_./\\\\-]*s[\\s_./\\\\-]*c[\\s_./\\\\-]*h[\\s_./\\\\-]*o[\\s_./\\\\-]*o[\\s_./\\\\-]*l|m[\\s_./\\\\-]*i[\\s_./\\\\-]*d[\\s_./\\\\-]*d[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*s[\\s_./\\\\-]*c[\\s_./\\\\-]*h[\\s_./\\\\-]*o[\\s_./\\\\-]*o[\\s_./\\\\-]*l|k[\\s_./\\\\-]*i[\\s_./\\\\-]*n[\\s_./\\\\-]*d[\\s_./\\\\-]*e[\\s_./\\\\-]*r[\\s_./\\\\-]*g[\\s_./\\\\-]*a[\\s_./\\\\-]*r[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*n|l[\\s_./\\\\-]*i[\\s_./\\\\-]*t[\\s_./\\\\-]*t[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*g[\\s_./\\\\-]*i[\\s_./\\\\-]*r[\\s_./\\\\-]*l[\\s_./\\\\-]*s|s[\\s_./\\\\-]*c[\\s_./\\\\-]*h[\\s_./\\\\-]*o[\\s_./\\\\-]*o[\\s_./\\\\-]*l[\\s_./\\\\-]*g[\\s_./\\\\-]*i[\\s_./\\\\-]*r[\\s_./\\\\-]*l[\\s_./\\\\-]*s|j[\\s_./\\\\-]*u[\\s_./\\\\-]*n[\\s_./\\\\-]*i[\\s_./\\\\-]*o[\\s_./\\\\-]*r[\\s_./\\\\-]*h[\\s_./\\\\-]*i[\\s_./\\\\-]*g[\\s_./\\\\-]*h|y[\\s_./\\\\-]*o[\\s_./\\\\-]*u[\\s_./\\\\-]*n[\\s_./\\\\-]*g[\\s_./\\\\-]*g[\\s_./\\\\-]*i[\\s_./\\\\-]*r[\\s_./\\\\-]*l[\\s_./\\\\-]*s|l[\\s_./\\\\-]*i[\\s_./\\\\-]*t[\\s_./\\\\-]*t[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*g[\\s_./\\\\-]*i[\\s_./\\\\-]*r[\\s_./\\\\-]*l|l[\\s_./\\\\-]*i[\\s_./\\\\-]*t[\\s_./\\\\-]*t[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*b[\\s_./\\\\-]*o[\\s_./\\\\-]*y[\\s_./\\\\-]*s|s[\\s_./\\\\-]*c[\\s_./\\\\-]*h[\\s_./\\\\-]*o[\\s_./\\\\-]*o[\\s_./\\\\-]*l[\\s_./\\\\-]*g[\\s_./\\\\-]*i[\\s_./\\\\-]*r[\\s_./\\\\-]*l|s[\\s_./\\\\-]*c[\\s_./\\\\-]*h[\\s_./\\\\-]*o[\\s_./\\\\-]*o[\\s_./\\\\-]*l[\\s_./\\\\-]*b[\\s_./\\\\-]*o[\\s_./\\\\-]*y[\\s_./\\\\-]*s|y[\\s_./\\\\-]*o[\\s_./\\\\-]*u[\\s_./\\\\-]*n[\\s_./\\\\-]*g[\\s_./\\\\-]*g[\\s_./\\\\-]*i[\\s_./\\\\-]*r[\\s_./\\\\-]*l|y[\\s_./\\\\-]*o[\\s_./\\\\-]*u[\\s_./\\\\-]*n[\\s_./\\\\-]*g[\\s_./\\\\-]*b[\\s_./\\\\-]*o[\\s_./\\\\-]*y[\\s_./\\\\-]*s|l[\\s_./\\\\-]*i[\\s_./\\\\-]*t[\\s_./\\\\-]*t[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*b[\\s_./\\\\-]*o[\\s_./\\\\-]*y|s[\\s_./\\\\-]*c[\\s_./\\\\-]*h[\\s_./\\\\-]*o[\\s_./\\\\-]*o[\\s_./\\\\-]*l[\\s_./\\\\-]*b[\\s_./\\\\-]*o[\\s_./\\\\-]*y|y[\\s_./\\\\-]*o[\\s_./\\\\-]*u[\\s_./\\\\-]*n[\\s_./\\\\-]*g[\\s_./\\\\-]*b[\\s_./\\\\-]*o[\\s_./\\\\-]*y|c[\\s_./\\\\-]*h[\\s_./\\\\-]*i[\\s_./\\\\-]*l[\\s_./\\\\-]*d[\\s_./\\\\-]*r[\\s_./\\\\-]*e[\\s_./\\\\-]*n|t[\\s_./\\\\-]*o[\\s_./\\\\-]*d[\\s_./\\\\-]*d[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*r[\\s_./\\\\-]*s|p[\\s_./\\\\-]*r[\\s_./\\\\-]*e[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n[\\s_./\\\\-]*s|u[\\s_./\\\\-]*n[\\s_./\\\\-]*d[\\s_./\\\\-]*e[\\s_./\\\\-]*r[\\s_./\\\\-]*a[\\s_./\\\\-]*g[\\s_./\\\\-]*e|t[\\s_./\\\\-]*o[\\s_./\\\\-]*d[\\s_./\\\\-]*d[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*r|i[\\s_./\\\\-]*n[\\s_./\\\\-]*f[\\s_./\\\\-]*a[\\s_./\\\\-]*n[\\s_./\\\\-]*t[\\s_./\\\\-]*s|p[\\s_./\\\\-]*r[\\s_./\\\\-]*e[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|s[\\s_./\\\\-]*h[\\s_./\\\\-]*o[\\s_./\\\\-]*t[\\s_./\\\\-]*a[\\s_./\\\\-]*s|i[\\s_./\\\\-]*n[\\s_./\\\\-]*f[\\s_./\\\\-]*a[\\s_./\\\\-]*n[\\s_./\\\\-]*t|b[\\s_./\\\\-]*a[\\s_./\\\\-]*b[\\s_./\\\\-]*i[\\s_./\\\\-]*e[\\s_./\\\\-]*s|m[\\s_./\\\\-]*i[\\s_./\\\\-]*n[\\s_./\\\\-]*o[\\s_./\\\\-]*r[\\s_./\\\\-]*s|l[\\s_./\\\\-]*o[\\s_./\\\\-]*l[\\s_./\\\\-]*i[\\s_./\\\\-]*s|s[\\s_./\\\\-]*h[\\s_./\\\\-]*o[\\s_./\\\\-]*t[\\s_./\\\\-]*a|c[\\s_./\\\\-]*h[\\s_./\\\\-]*i[\\s_./\\\\-]*l[\\s_./\\\\-]*d|m[\\s_./\\\\-]*i[\\s_./\\\\-]*n[\\s_./\\\\-]*o[\\s_./\\\\-]*r|l[\\s_./\\\\-]*o[\\s_./\\\\-]*l[\\s_./\\\\-]*i|k[\\s_./\\\\-]*i[\\s_./\\\\-]*d[\\s_./\\\\-]*s|b[\\s_./\\\\-]*a[\\s_./\\\\-]*b[\\s_./\\\\-]*y|k[\\s_./\\\\-]*i[\\s_./\\\\-]*d)(?![a-z0-9])", "(?<![a-z0-9.])(?:(?:(?:1[0-7]|[0-9])|s[\\s_./\\\\-]*e[\\s_./\\\\-]*v[\\s_./\\\\-]*e[\\s_./\\\\-]*n[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|t[\\s_./\\\\-]*h[\\s_./\\\\-]*i[\\s_./\\\\-]*r[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|f[\\s_./\\\\-]*o[\\s_./\\\\-]*u[\\s_./\\\\-]*r[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|f[\\s_./\\\\-]*i[\\s_./\\\\-]*f[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|s[\\s_./\\\\-]*i[\\s_./\\\\-]*x[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|e[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*v[\\s_./\\\\-]*e[\\s_./\\\\-]*n|t[\\s_./\\\\-]*w[\\s_./\\\\-]*e[\\s_./\\\\-]*l[\\s_./\\\\-]*v[\\s_./\\\\-]*e|t[\\s_./\\\\-]*h[\\s_./\\\\-]*r[\\s_./\\\\-]*e[\\s_./\\\\-]*e|s[\\s_./\\\\-]*e[\\s_./\\\\-]*v[\\s_./\\\\-]*e[\\s_./\\\\-]*n|e[\\s_./\\\\-]*i[\\s_./\\\\-]*g[\\s_./\\\\-]*h[\\s_./\\\\-]*t|z[\\s_./\\\\-]*e[\\s_./\\\\-]*r[\\s_./\\\\-]*o|f[\\s_./\\\\-]*o[\\s_./\\\\-]*u[\\s_./\\\\-]*r|f[\\s_./\\\\-]*i[\\s_./\\\\-]*v[\\s_./\\\\-]*e|n[\\s_./\\\\-]*i[\\s_./\\\\-]*n[\\s_./\\\\-]*e|o[\\s_./\\\\-]*n[\\s_./\\\\-]*e|t[\\s_./\\\\-]*w[\\s_./\\\\-]*o|s[\\s_./\\\\-]*i[\\s_./\\\\-]*x|t[\\s_./\\\\-]*e[\\s_./\\\\-]*n)[\\s_./\\\\-]*(?:y[\\s_./\\\\-]*o|years?[\\s_./\\\\-]*old)|age[\\s_./\\\\-]*:?[\\s_./\\\\-]*(?:(?:1[0-7]|[0-9])|s[\\s_./\\\\-]*e[\\s_./\\\\-]*v[\\s_./\\\\-]*e[\\s_./\\\\-]*n[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|t[\\s_./\\\\-]*h[\\s_./\\\\-]*i[\\s_./\\\\-]*r[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|f[\\s_./\\\\-]*o[\\s_./\\\\-]*u[\\s_./\\\\-]*r[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|f[\\s_./\\\\-]*i[\\s_./\\\\-]*f[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|s[\\s_./\\\\-]*i[\\s_./\\\\-]*x[\\s_./\\\\-]*t[\\s_./\\\\-]*e[\\s_./\\\\-]*e[\\s_./\\\\-]*n|e[\\s_./\\\\-]*l[\\s_./\\\\-]*e[\\s_./\\\\-]*v[\\s_./\\\\-]*e[\\s_./\\\\-]*n|t[\\s_./\\\\-]*w[\\s_./\\\\-]*e[\\s_./\\\\-]*l[\\s_./\\\\-]*v[\\s_./\\\\-]*e|t[\\s_./\\\\-]*h[\\s_./\\\\-]*r[\\s_./\\\\-]*e[\\s_./\\\\-]*e|s[\\s_./\\\\-]*e[\\s_./\\\\-]*v[\\s_./\\\\-]*e[\\s_./\\\\-]*n|e[\\s_./\\\\-]*i[\\s_./\\\\-]*g[\\s_./\\\\-]*h[\\s_./\\\\-]*t|z[\\s_./\\\\-]*e[\\s_./\\\\-]*r[\\s_./\\\\-]*o|f[\\s_./\\\\-]*o[\\s_./\\\\-]*u[\\s_./\\\\-]*r|f[\\s_./\\\\-]*i[\\s_./\\\\-]*v[\\s_./\\\\-]*e|n[\\s_./\\\\-]*i[\\s_./\\\\-]*n[\\s_./\\\\-]*e|o[\\s_./\\\\-]*n[\\s_./\\\\-]*e|t[\\s_./\\\\-]*w[\\s_./\\\\-]*o|s[\\s_./\\\\-]*i[\\s_./\\\\-]*x|t[\\s_./\\\\-]*e[\\s_./\\\\-]*n)|under[\\s_./\\\\-]*(?:18|eighteen))(?![a-z0-9])", "幼[\\s_./\\\\-]*女|萝[\\s_./\\\\-]*莉|蘿[\\s_./\\\\-]*莉|正[\\s_./\\\\-]*太|儿[\\s_./\\\\-]*童|兒[\\s_./\\\\-]*童|小[\\s_./\\\\-]*孩|小[\\s_./\\\\-]*学[\\s_./\\\\-]*生|小[\\s_./\\\\-]*學[\\s_./\\\\-]*生|初[\\s_./\\\\-]*中[\\s_./\\\\-]*生|中[\\s_./\\\\-]*学[\\s_./\\\\-]*生|中[\\s_./\\\\-]*學[\\s_./\\\\-]*生|幼[\\s_./\\\\-]*儿[\\s_./\\\\-]*园|幼[\\s_./\\\\-]*兒[\\s_./\\\\-]*園|童[\\s_./\\\\-]*颜|童[\\s_./\\\\-]*顏|未[\\s_./\\\\-]*成[\\s_./\\\\-]*年", "(?<![0-9零〇一二三四五六七八九十百千万.])(?:(?:1[0-7]|[0-9])|(?:十[一二三四五六七]?|[零一二三四五六七八九]))\\s*[岁歲]|未\\s*[满滿]\\s*(?:18|十八)\\s*(?:[岁歲])?"];
const MINOR_HIDDEN=new RegExp("[\\x00-\\x08\\x0e-\\x1f\\x7f-\\x9f\\u00ad\\u034f\\u061c\\u180e\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u206f\\ufe00-\\ufe0f\\ufeff]",'u');
function minorRiskSpans(text) {
  let normalized='',offset=0;const offsets=[];
  for(const char of text) {
    const end=offset+char.length;
    for(const part of char.normalize('NFKC').toLowerCase()) {
      if(MINOR_HIDDEN.test(part))continue;
      const value='‐‑‒–—−'.includes(part)?'-':part;
      normalized+=value;
      for(let i=0;i<value.length;i++)offsets.push([offset,end]);
    }
    offset=end;
  }
  const spans=MINOR_PATTERN_SOURCES.flatMap(source=>[...normalized.matchAll(new RegExp(source,'g'))]
    .map(match=>[offsets[match.index][0],offsets[match.index+match[0].length-1][1]])).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const merged=[];
  for(const [start,end] of spans) {
    const last=merged.at(-1);
    if(last&&start<=last[1])last[1]=Math.max(end,last[1]);else merged.push([start,end]);
  }
  return merged;
}
function containsMinorRisk(text){return minorRiskSpans(text).length>0;}
function filterMinorText(text){
  for(const [start,end] of minorRiskSpans(text).reverse())text=text.slice(0,start)+text.slice(end);
  return text;
}

// Send-only parser. Ordinary parentheses remain literal tag text.
function sendTagKey(value) {
  return value.replace(/_/g,' ').trim().replace(/\s+/g,' ').replace(/[A-Z]/g,char=>char.toLowerCase());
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
    // Match tag identity across weights; restoration keeps each original wrapper.
    for(const leaf of sendTagLeaves(keyword))plain.add(leaf.key);
  }
  return {plain,weighted};
}
function matchesSendTag(leaf,selectors) {
  return selectors.plain.has(leaf.key)||selectors.weighted.has(sendTagKey(renderSendTags([leaf])));
}
function filterSendTags(text,keywords,minorProtection=false) {
  const selectors=sendTagSelectors(keywords);
  if(!selectors.plain.size&&!selectors.weighted.size&&!minorProtection)return {text,removed:[],protected:[]};
  const kept=[],protectedItems=[],removed=[],occurrences=new Map();
  sendTagLeaves(text).forEach((leaf,index)=>{
    if((minorProtection&&containsMinorRisk(leaf.raw))||matchesSendTag(leaf,selectors)) {
      removed.push(renderSendTags([leaf]));
      const occurrence=(occurrences.get(leaf.key)||0)+1;occurrences.set(leaf.key,occurrence);
      protectedItems.push({text:renderSendTags([leaf]),raw:leaf.raw,index,normalized:leaf.key,occurrence,
        weights:leaf.wrappers.map(wrapper=>({...wrapper}))});
    } else kept.push(leaf);
  });
  return {text:removed.length?renderSendTags(kept):text,removed,protected:protectedItems};
}
function restoreSendTagFields(targets,sources,keywords,minorProtection=false) {
  const selectors=sendTagSelectors(keywords),active={plain:new Set(),weighted:new Set()};
  const matched=leaf=>matchesSendTag(leaf,selectors)||(minorProtection&&containsMinorRisk(leaf.raw));
  const protectedKeys=sources.map(source=>new Set(sendTagLeaves(source).filter(matched).map(leaf=>leaf.key)));
  for(const source of sources)for(const leaf of sendTagLeaves(source)) {
    if(selectors.plain.has(leaf.key)||(minorProtection&&containsMinorRisk(leaf.raw)))active.plain.add(leaf.key);
    const weighted=sendTagKey(renderSendTags([leaf]));
    if(selectors.weighted.has(weighted))active.weighted.add(weighted);
  }
  if(!active.plain.size&&!active.weighted.size)return targets;
  return targets.map((target,index)=>{
    if(typeof target!=='string')return target;
    const leaves=sendTagLeaves(target),kept=leaves.filter(leaf=>!matchesSendTag(leaf,active)
      &&!protectedKeys.some((keys,slot)=>slot!==index&&keys.has(leaf.key)));
    return restoreSendTags(kept.length===leaves.length?target:renderSendTags(kept),sources[index],keywords,minorProtection);
  });
}
function restoreSendTags(target,source,keywords,minorProtection=false) {
  const selectors=sendTagSelectors(keywords),original=sendTagLeaves(source);
  const matched=leaf=>matchesSendTag(leaf,selectors)||(minorProtection&&containsMinorRisk(leaf.raw));
  const protectedItems=original.map((leaf,index)=>({leaf,index})).filter(item=>matched(item.leaf));
  if(!protectedItems.length)return target;
  // Only selectors that actually hid an original instance can protect a reply.
  const active={plain:new Set(),weighted:new Set()};
  for(const {leaf} of protectedItems) {
    if(selectors.plain.has(leaf.key)||(minorProtection&&containsMinorRisk(leaf.raw)))active.plain.add(leaf.key);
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

const SEND_FILTER_PRESETS=[
  ['人物 / 称谓',['loli','shota','child','children','kid','toddler','infant','baby','preteen','minor','underage','幼女','萝莉','正太','儿童','小孩']],
  ['年龄 / 校园身份',['under 18','未成年','未满18','schoolgirl','schoolboy','elementary school','middle school','junior high','kindergarten','小学生','初中生','中学生','幼儿园']],
  ['年龄外观组合',['young girl','young boy','little girl','little boy','童颜']]
];
function sendPresetKey(text){return sendTagKey(text.normalize('NFKC'));}
function sendFilterPresetTargets(){
  const target=$('sendFilterPresetTarget').value;
  return target==='all'?Object.values(SEND_FILTER_FIELDS):target==='positive'?['scene_positive','character_positive']:[target];
}
function updateSendPresetRules(text,terms,checked){
  const keys=new Set(terms.map(sendPresetKey)),leaves=sendTagLeaves(text);
  const present=new Set(leaves.map(leaf=>sendPresetKey(leaf.raw)));
  if(checked){
    const missing=terms.filter(term=>!present.has(sendPresetKey(term)));
    return missing.length?text+(text&&!/[\r\n]$/.test(text)?'\n':'')+missing.join('\n'):text;
  }
  const kept=leaves.filter(leaf=>!keys.has(sendPresetKey(leaf.raw)));
  return kept.length===leaves.length?text:renderSendTags(kept);
}
function applySendFilterPresets(terms,checked){
  for(const field of sendFilterPresetTargets())sendFilter[field]=updateSendPresetRules(sendFilter[field],terms,checked);
  renderSendFilter();persistSendFilter();
}
function renderSendFilterPresets(){
  const list=$('sendFilterPresetGroups');
  if(!list.childElementCount){
    for(const [title,terms] of SEND_FILTER_PRESETS){
      const group=document.createElement('fieldset'),legend=document.createElement('legend');
      legend.textContent=title;group.append(legend);
      const chips=document.createElement('div');chips.className='send-filter-preset-chips';
      for(const term of terms){
        const label=document.createElement('label'),input=document.createElement('input'),span=document.createElement('span');
        input.type='checkbox';input.dataset.preset=term;span.textContent=term;
        input.onchange=()=>applySendFilterPresets([term],input.checked);
        label.append(input,span);chips.append(label);
      }
      group.append(chips);list.append(group);
    }
  }
  const targets=sendFilterPresetTargets().map(field=>new Set(sendTagLeaves(sendFilter[field]).map(leaf=>sendPresetKey(leaf.raw))));
  let count=0;
  const inputs=list.querySelectorAll('input');
  for(const input of inputs){
    const hits=targets.filter(keys=>keys.has(sendPresetKey(input.dataset.preset))).length;
    input.checked=hits===targets.length;input.indeterminate=hits>0&&!input.checked;
    if(input.checked)count++;
  }
  $('sendFilterPresetCount').textContent='已选 '+count+'/'+inputs.length;
}
function countSendFilterTerms(settings){
  if(!settings)return 0;
  let total=0;
  for(const field of Object.values(SEND_FILTER_FIELDS))total+=splitSendFilterKeywords(settings[field]||'').length;
  for(const rule of Object.values(settings.character_rules||{})){
    total+=splitSendFilterKeywords(rule.positive||'').length+splitSendFilterKeywords(rule.negative||'').length;
  }
  return total;
}
function aiReviewConnectionLabel(cfg){
  if(!cfg||!cfg.pid)return '未选连接';
  if(cfg.pid==='chatgpt'){
    const profile=typeof chatState!=='undefined'&&chatState?.profiles?.find(p=>p.id===cfg.chatgpt_profile_id);
    return (profile?'ChatGPT·'+profile.label:'ChatGPT')+(cfg.model?' / '+cfg.model:' · 未选模型');
  }
  const apiProf=typeof aiState!=='undefined'&&aiState?.profiles?.find(p=>p.id===cfg.pid);
  return (apiProf?apiProf.name:cfg.pid)+(cfg.model?' / '+cfg.model:' · 未选模型');
}
function topSendFilterEnabled(){return conciseModeEnabled?conciseAutoAuditEnabled:sendFilter.enabled;}
function renderTopSendFilter(){
  const enabled=topSendFilterEnabled();
  $('topSendFilterToggle').checked=enabled;
  $('topSendFilterSettingsBtn').hidden=!enabled;
  $('sendFilterEnabled').checked=enabled;
  $('characterSendFilterEnabled').checked=enabled;
  if(!enabled&&$('sendFilterDialog').open)$('sendFilterDialog').close();
}
async function setTopSendFilter(enabled){
  if(conciseModeEnabled){await setConciseAutoAudit(enabled);return;}
  sendFilter.enabled=enabled;renderSendFilter();persistSendFilter();
}
function openSendFilterDialog(){
  $('topSendFilterSettingsBtn').focus();
  $('sendFilterDialog').showModal();
  renderSendFilter();
  $('topSendFilterSettingsBtn').setAttribute('aria-expanded','true');
  scheduleSendFilterPreview();
}
function renderSendFilterBadges(includeAI=true){
  renderTopSendFilter();
  const badges=$('sendFilterBadges'),hub=$('sendFilterAIHub');
  if(!badges&&!hub)return;
  const globalCount=countSendFilterTerms(sendFilter);
  const localRule=typeof workspaceSendFilter==='function'&&typeof editorAIWorkspace==='function'?workspaceSendFilter():null;
  const localCount=localRule?countSendFilterTerms(localRule):0;
  const reviewCfg=typeof aiReviewSettings!=='undefined'?aiReviewSettings.prompt_inspector_ai_review:null;
  const diagCfg=typeof aiReviewSettings!=='undefined'?aiReviewSettings.ai_failure_diagnosis:null;
  const reviewOn=!!reviewCfg?.enabled,diagOn=!!diagCfg?.automatic;
  const pill=(text,cls='')=>'<span class="filter-pill'+(cls?' '+cls:'')+'">'+escapeHTML(text)+'</span>';
  if(badges){
    const parts=[pill(topSendFilterEnabled()?'过滤：已开启':'过滤：未启用',topSendFilterEnabled()?'on':'')];
    if(topSendFilterEnabled())parts.push(pill('未成年保护：'+(sendFilter.minor_protection!==false?'开':'关'),sendFilter.minor_protection!==false?'on':''));
    parts.push(pill('规则：'+globalCount+'条'+(localCount?' (+当前图'+localCount+')':'')));
    if(reviewCfg){
      const rModel=reviewCfg.model?(reviewOn?'AI审查：开('+reviewCfg.model+')':'AI审查：已选未开'):(reviewOn?'AI审查：开(未选模型)':'AI审查：未开');
      parts.push(pill(rModel,reviewOn?(reviewCfg.model?'on':'warn'):''));
    }
    if(diagCfg){
      const dModel=diagCfg.model?(diagOn?'拒图分析：开('+diagCfg.model+')':'拒图分析：已选未开'):(diagOn?'拒图分析：开(未选模型)':'拒图分析：未开');
      parts.push(pill(dModel,diagOn?(diagCfg.model?'on':'warn'):''));
    }
    badges.innerHTML=parts.join('');
  }
  if(!includeAI)return;
  if(hub&&reviewCfg&&diagCfg){
    const fillLabel=c=>(c.auto_fill!==false?(c.auto_fill_target==='global'?'自动填全局':'自动填当前图'):'手动勾选');
    hub.innerHTML=`<div class="send-filter-ai-card${reviewOn?' on':''}"><div class="send-filter-ai-top"><strong>额外 AI 审查（发前自查）</strong>${pill(reviewOn?'已开启':'未开启',reviewOn?'on':'')}</div><div class="send-filter-ai-meta">接口：${escapeHTML(aiReviewConnectionLabel(reviewCfg))} · ${escapeHTML(fillLabel(reviewCfg))} · 平时关，开启才在发前用 AI</div><div class="send-filter-ai-actions"><button type="button" id="openAIReviewConfigBtn" class="quiet">选择AI / 立即查词</button><button type="button" id="quickToggleAIReview" class="quiet">${reviewOn?'关闭':'开启'}</button></div></div>`
      +`<div class="send-filter-ai-card${diagOn?' on':''}"><div class="send-filter-ai-top"><strong>拒图自动 AI 分析（未过才启用）</strong>${pill(diagOn?'已开启':'未开启',diagOn?'on':'')}</div><div class="send-filter-ai-meta">接口：${escapeHTML(aiReviewConnectionLabel(diagCfg))} · ${escapeHTML(fillLabel(diagCfg))} · 平时不用 AI</div><div class="send-filter-ai-actions"><button type="button" id="openFailureReviewConfigBtn" class="quiet">选择分析AI</button><button type="button" id="quickToggleFailureReview" class="quiet">${diagOn?'关闭':'开启'}</button></div></div>`;
    $('openAIReviewConfigBtn').onclick=()=>typeof openAIAuditSettingsModal==='function'&&openAIAuditSettingsModal('ai');
    $('openFailureReviewConfigBtn').onclick=()=>typeof openAIAuditSettingsModal==='function'&&openAIAuditSettingsModal('ai');
    $('quickToggleAIReview').onclick=()=>typeof quickToggleAIAudit==='function'&&quickToggleAIAudit('prompt_inspector_ai_review');
    $('quickToggleFailureReview').onclick=()=>typeof quickToggleAIAudit==='function'&&quickToggleAIAudit('ai_failure_diagnosis');
  }
  const quickBtn=$('promptInspectorAIAuditBtn');
  if(quickBtn){
    const anyOn=reviewOn||diagOn;
    quickBtn.classList.toggle('is-on',anyOn||sendFilter.enabled);
    quickBtn.textContent=anyOn?'AI 过滤接口 · 已开':(reviewCfg?.model||diagCfg?.model?'AI 过滤接口 · 已选':'AI 过滤接口');
    quickBtn.title=`额外AI审查：${reviewOn?'开':'关'}（${aiReviewConnectionLabel(reviewCfg)}）\n拒图自动分析：${diagOn?'开':'关'}（${aiReviewConnectionLabel(diagCfg)}）`;
  }
}
function bindSendFilterControls(){
  bindCharacterSendFilter();
  $('topSendFilterToggle').onchange=()=>setTopSendFilter($('topSendFilterToggle').checked);
  $('sendFilterEnabled').onchange=()=>setTopSendFilter($('sendFilterEnabled').checked);
  $('topSendFilterSettingsBtn').onclick=openSendFilterDialog;
  $('sendFilterDialogClose').onclick=()=>{flushSendFilterWrites();$('sendFilterDialog').close();};
  $('sendFilterDialog').oncancel=flushSendFilterWrites;
  $('sendFilterDialog').onclose=()=>{
    if($('sendFilterDialog').open)return;
    flushSendFilterWrites();scheduleSendFilterPreview();
    $('topSendFilterSettingsBtn').setAttribute('aria-expanded','false');
    (topSendFilterEnabled()?$('topSendFilterSettingsBtn'):$('topSendFilterToggle')).focus();
  };
  $('sendFilterMinorProtection').onchange=()=>{sendFilter.minor_protection=$('sendFilterMinorProtection').checked;renderCharacterSendFilter();renderSendFilterBadges(false);persistSendFilter();};
  for(const [id,key] of Object.entries(SEND_FILTER_FIELDS))$(id).oninput=()=>{
    sendFilter[key]=$(id).value;renderSendFilterPresets();
    if(key.startsWith('character_'))renderCharacterSendFilter();
    renderSendFilterBadges(false);persistSendFilter(true);
  };
  $('sendFilterPresetTarget').onchange=renderSendFilterPresets;
  $('sendFilterPresetAll').onclick=()=>applySendFilterPresets(SEND_FILTER_PRESETS.flatMap(group=>group[1]),true);
  $('sendFilterPresetNone').onclick=()=>applySendFilterPresets(SEND_FILTER_PRESETS.flatMap(group=>group[1]),false);
  renderSendFilterBadges();
}

// Free-text counterpart to filter_text_tags; keep wrappers balanced and unmatched prose intact.
function filterSendTextTags(text,keywords,minorProtection=false){
  const keys=[...sendTagSelectors(keywords).plain].sort((a,b)=>b.length-a.length);
  if(!keys.length&&!minorProtection)return text;
  const escape=value=>value.replace(/[.*+?^{}$()|[\]\\]/g,'\\$&');
  const terms=keys.map(key=>{
    const term=key.split(' ').map(escape).join('[ _\\t]+');
    const left=/^[A-Za-z0-9_]/.test(key)?'(?:(?<![A-Za-z0-9_:\\\\])|(?<=::))':'';
    const right=/[A-Za-z0-9_]$/.test(key)?'(?:(?![A-Za-z0-9_:]|[.\\-][A-Za-z0-9_])|(?=::))':'';
    return left+'(?:'+term+')'+right;
  });
  const pattern=new RegExp(terms.length?terms.join('|'):'(?!)','giu');
  const remove=value=>{value=value.replace(pattern,'');return minorProtection?filterMinorText(value):value;};
  const output=[];let start=0;
  for(const match of text.matchAll(/[-+]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)::|[{\[(]/g)){
    if(match.index<start||(match.index&&text[match.index-1]==='\\'))continue;
    const outer=scanSendTags(text.slice(match.index)).pairs.get(0);
    if(!outer)continue;
    const end=match.index+outer.after,filtered=filterSendTags(text.slice(match.index,end),keywords,minorProtection);
    if(filtered.removed.length){output.push(remove(text.slice(start,match.index)),filtered.text);start=end;}
  }
  output.push(remove(text.slice(start)));return output.join('');
}

// Role rules are explicit one-based editor slots; names may change freely.
const CHARACTER_RULE_LIMIT=22;
const CHARACTER_RULE_HINT='专属过滤仅支持 1–'+CHARACTER_RULE_LIMIT+' 号槽位，仍可编辑角色或使用全局角色过滤。';
function characterRuleAvailable(index){
  return index>=0&&index<CHARACTER_RULE_LIMIT&&!!draft.characters[index];
}
function setCharacterFilterRule(side,text){
  const index=coreCharacterIndex();
  if(!characterRuleAvailable(index))return false;
  const key=String(index+1),rules=sendFilter.character_rules||{};
  rules[key]={positive:'',negative:'',...rules[key],[side]:text};
  if(!rules[key].positive&&!rules[key].negative)delete rules[key];
  if(Object.keys(rules).length)sendFilter.character_rules=rules;else delete sendFilter.character_rules;
  return true;
}
function renderCharacterSendFilterSummary(){
  if(!draft)return;
  const index=coreCharacterIndex(),current=draft.characters[index];
  const localCount=Object.values(sendFilter.character_rules||{}).reduce((sum,r)=>sum+splitSendFilterKeywords(r.positive||'').length+splitSendFilterKeywords(r.negative||'').length,0);
  $('characterSendFilterSummary').textContent='角色过滤（全局按当前槽位 · '+draft.characters.length+' 位'+(current?' · 当前「'+current.name+'」':'')+(localCount?' · 专属'+localCount+'条':'')+' · '+(topSendFilterEnabled()?'已开启':'未启用')+'）'+(index>=CHARACTER_RULE_LIMIT?CHARACTER_RULE_HINT:'');
}
function characterSendFilterVisible(){
  return $('sendFilterDialog').open&&$('characterSendFilterBox').open;
}
function renderCharacterSendFilter(){
  if(!$('sendFilterDialog').open)return;
  renderCharacterSendFilterSummary();
  if(!characterSendFilterVisible())return;
  const index=coreCharacterIndex(),available=characterRuleAvailable(index),local=sendFilter.character_rules?.[String(index+1)]||{};
  const hint=index>=CHARACTER_RULE_LIMIT?CHARACTER_RULE_HINT:'';
  $('characterSendFilterEnabled').checked=topSendFilterEnabled();
  $('characterSendFilterMinorProtection').checked=sendFilter.minor_protection!==false;
  for(const [id,value] of [['characterFilterPositive',sendFilter.character_positive],['characterFilterNegative',sendFilter.character_negative],['characterRulePositive',local.positive||''],['characterRuleNegative',local.negative||'']]){
    if($(id).value!==value)$(id).value=value;
    if(id.startsWith('characterRule')){
      $(id).disabled=!available;$(id).placeholder=hint;
      $(id).title=hint||'全局槽位规则：删除重排后仍按当前序号生效，不随角色迁移；请核对当前槽位规则。';
    }
  }
  const roles=$('characterSendFilterList'),labels=draft.characters.map((c,i)=>c.name||'角色 '+(i+1));
  const signature=JSON.stringify([index,labels]);
  if(roles.dataset.signature!==signature){
    roles.innerHTML=labels.map((name,i)=>'<button type="button" data-filter-character="'+i+'" class="quiet'+(i===index?' active':'')+'">'+escapeHTML(name)+'</button>').join('');
    roles.dataset.signature=signature;
  }
  const target=$('characterFilterPresetTarget');
  target.title=hint;
  for(const option of target.options)if(!option.value.startsWith('character_')){
    option.disabled=!available;option.title=hint;
  }
  renderCharacterFilterPresets(available,local);
  scheduleCharacterSendFilterPreview();
}
let characterFilterPreviewTimer;
function scheduleCharacterSendFilterPreview(){
  clearTimeout(characterFilterPreviewTimer);
  if(!characterSendFilterVisible())return;
  $('characterSendFilterPreview').textContent='更新中…';
  characterFilterPreviewTimer=setTimeout(renderCharacterSendFilterPreview,90);
}
function renderCharacterSendFilterPreview(){
  if(!characterSendFilterVisible())return;
  const settings=effectiveSendFilter(),filtered={characters:clone(draft.characters)};
  filtered.characters.forEach((owner,index)=>filterOutboundCharacter(owner,index,settings));
  $('characterSendFilterPreview').textContent=draft.characters.map((c,i)=>{
    const after=filtered.characters[i];
    return ['【'+(i+1)+' · '+c.name+' → '+after.name+'】',...['positive','negative'].flatMap(side=>{
      const label=side==='positive'?'正面':'负面';
      return ['核心'+label+'：'+(after.core?.[side]||'（空）'),label+'：'+(after[side]||'（空）'),'词块'+label+'：'+(after.prompt_chunks?.[side]||[]).map(chunk=>chunk.text).join(' / ')];
    })].join('\n');
  }).join('\n\n');
}
function renderCharacterFilterPresets(available,local){
  const list=$('characterFilterPresets');
  if(!list.childElementCount){
    for(const term of SEND_FILTER_PRESETS.flatMap(group=>group[1])){
      const label=document.createElement('label'),input=document.createElement('input'),span=document.createElement('span');
      input.type='checkbox';input.dataset.preset=term;span.textContent=term;
      input.onchange=()=>{
        const field=$('characterFilterPresetTarget').value;
        if(field.startsWith('character_'))sendFilter[field]=updateSendPresetRules(sendFilter[field],[term],input.checked);
        else if(!setCharacterFilterRule(field,updateSendPresetRules(sendFilter.character_rules?.[String(coreCharacterIndex()+1)]?.[field]||'',[term],input.checked))){
          renderCharacterSendFilter();return;
        }
        renderSendFilter();persistSendFilter();
      };
      label.append(input,span);list.append(label);
    }
  }
  const field=$('characterFilterPresetTarget').value,text=field.startsWith('character_')?sendFilter[field]:local[field]||'';
  const keys=new Set(sendTagLeaves(text).map(leaf=>sendPresetKey(leaf.raw)));
  for(const input of list.querySelectorAll('input')){input.checked=keys.has(sendPresetKey(input.dataset.preset));input.disabled=!available&&!field.startsWith('character_');}
}
let characterSendFilterBound=false;
function bindCharacterSendFilter(){
  // Extend the existing current-image merger without editing its independent module.
  if(!characterSendFilterBound){
    const baseEffectiveSendFilter=effectiveSendFilter;
    effectiveSendFilter=(settings=sendFilter)=>{
      const result=baseEffectiveSendFilter(settings);
      if(result.enabled&&settings.character_rules)result.character_rules=clone(settings.character_rules);
      else delete result.character_rules;
      return result;
    };
    characterSendFilterBound=true;
  }
  $('characterSendFilterEnabled').onchange=()=>setTopSendFilter($('characterSendFilterEnabled').checked);
  $('characterSendFilterMinorProtection').onchange=()=>{sendFilter.minor_protection=$('characterSendFilterMinorProtection').checked;renderSendFilter();persistSendFilter();};
  for(const [id,field] of [['characterFilterPositive','character_positive'],['characterFilterNegative','character_negative']])$(id).oninput=()=>{sendFilter[field]=$(id).value;renderSendFilter(false);persistSendFilter(true);};
  for(const [id,side] of [['characterRulePositive','positive'],['characterRuleNegative','negative']])$(id).oninput=()=>{
    const changed=setCharacterFilterRule(side,$(id).value);
    renderCharacterSendFilter();
    if(changed){renderSendFilterBadges(false);persistSendFilter(true);}
  };
  $('characterSendFilterList').onclick=event=>{
    const button=event.target.closest('[data-filter-character]');if(!button)return;
    const index=Number(button.dataset.filterCharacter);
    if(workflowActive){workflowCharacter=index;renderWorkflowCharacters();}
    else{activeCharacter=index;renderCharacters();}
  };
  $('characterFilterPresetTarget').onchange=renderCharacterSendFilter;
  $('characterSendFilterBox').ontoggle=renderCharacterSendFilter;
}

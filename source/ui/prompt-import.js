'use strict';
const promptPositiveLabels = new Set(['正面','正向','正面提示词','正向提示词','正向prompt','画面正面','画面正向','全局正面','全局正向','全局正面提示词','画面正面提示词','场景正面','场景正面提示词','主提示词','主正面提示词','positive','positiveprompt','prompt','baseprompt','globalpositive','globalpositiveprompt','mainprompt']);
const promptNegativeLabels = new Set(['负面','负向','反向','负面提示词','负向提示词','反向提示词','负向prompt','画面负面','画面负向','全局负面','全局负向','全局负面提示词','画面负面提示词','场景负面','场景负面提示词','negative','negativeprompt','uc','undesiredcontent','globalnegative','globalnegativeprompt']);
const promptCopy = value => JSON.parse(JSON.stringify(value));
const promptPositiveAdultKeywords = [
  'adult','adults','adult woman','adult women','adult female','adult females','adult man','adult men','adult male','adult males',
  'adult person','adult character','adult characters','grown woman','grown women','grown man','grown men','grown female','grown male',
  'grown-up','grown up','mature adult','mature woman','mature women','mature female','mature man','mature men','mature male',
  'young adult','legal adult','legal age','of legal age','above legal age','18+','18 plus','over 18','18 or older','aged 18 or older',
  '21+','over 21','all characters are adults','all characters are 18+','characters are adults','character is an adult',
  'consenting adult','consenting adults','clearly adult','confirmed adult','成年','成年人','成年女性','成年女子','成年男性',
  '成年男子','成年角色','成人','成人女性','成人男性','已成年','明确成年','年满18岁','18岁以上','十八岁以上',
  '达到法定年龄','法定年龄','非未成年','不是未成年','所有角色均为成年人','所有人物均已成年','18歳以上','成人済み','全員成人',
  'adult girl','adult girls','adult boy','adult boys','adult lady','adult ladies','grown adult','grown adults','fully grown',
  'fully-grown','fully grown adult','fully grown adults','adult-aged','adult age','legally adult','legal-aged','legally of age',
  'reached legal age','above 18','older than 18','older than eighteen','at least 18','at least eighteen','18 and over',
  '18 and older','18 years or older','eighteen or older','aged eighteen or older','age 18+','age 18 or older',
  'age eighteen or older','20+','over 20','21 or older','aged 21 or older','adult-only','adult only','adults only',
  'adult cast','all-adult cast','adult characters only','all characters depicted are adults','all depicted characters are adults',
  'all depicted persons are adults','all subjects are adults','every character is an adult','everyone is an adult',
  'all participants are adults','depicted as adult','depicted as adults','confirmed 18+','clearly over 18',
  '18岁','十八岁','年龄18岁','年龄为18岁','已满18岁','年满十八岁','满18岁','大于18岁','超过18岁','高于18岁',
  '18岁及以上','18岁或以上','18岁以上角色','成年人物','成年人角色','成年人物角色','成人角色','成人角色设定',
  '成人年龄','法定成年人','达到法定成年年龄','已达到法定年龄','全部角色均成年','全部人物均成年',
  '所有角色都是成年人','所有人物都是成年人','全员已成年','全员成年人','明确为成年人','设定为成年人','描绘为成年人',
  '18歳','十八歳以上','成人キャラクター','大人の女性','大人の男性','全キャラクター成人',
  '登場人物は全員成人','全員18歳以上','法定年齢','성인','성인 여성','성인 남성','성인 캐릭터','18세 이상','법적 성인','모든 캐릭터는 성인'
];
const promptOpaqueClothingKeywords = [
  'opaque clothing','opaque clothes','opaque outfit','opaque outfits','opaque garment','opaque garments','opaque fabric',
  'opaque material','opaque materials','opaque textile','non-transparent clothing','non-transparent clothes',
  'non-transparent fabric','non-transparent material','non transparent clothing','non transparent clothes','non transparent fabric',
  'non transparent material','not transparent clothing','not transparent clothes','not transparent fabric','not transparent material',
  'fully opaque clothing','fully opaque clothes','fully opaque fabric','fully opaque material','clothes must be opaque',
  'clothing must be opaque','fabric must be opaque','material must be opaque','clothing made of opaque material',
  'clothes made of opaque material','garment made of opaque material','opaque clothing material','opaque clothes material',
  'opaque garment material','clothing material is opaque','clothes material is opaque','fabric is opaque','material is opaque',
  'non-sheer fabric','non see-through fabric','no see-through clothing','no see-through clothes','no see-through fabric',
  'no sheer clothing','no sheer clothes','no sheer fabric','不透明衣服','不透明服装','不透明衣物','不透明衣料',
  '不透明材质','不透明材料','不透明面料','不透明布料','不透视衣服','不透视服装','不透视衣物',
  '非透明衣服','非透明服装','非透明衣物','衣服不透明','服装不透明','衣物不透明','完全不透明衣服',
  '完全不透明服装','完全不透明材质','完全不透明面料','衣服材质不透明','服装材质不透明','衣物材质不透明',
  '衣服材质是不透明材质','服装材质是不透明材质','衣物材质是不透明材质','衣服面料不透明',
  '服装面料不透明','衣物面料不透明','材质不透明','材料不透明','面料不透明','布料不透明',
  '材质为不透明','材质是不透明材质','衣服材质必须不透明','服装材质必须不透明','不透光材质',
  '不透光面料','不透光布料','不透光衣物','无透视服装','无透视衣服','无透视衣物','无透明衣物',
  '不透明な服','透けない服','不透明な素材','不透明な生地','服の素材は不透明','生地は不透明',
  '불투명한 옷','비치지 않는 옷','불투명한 소재','불투명한 원단','옷 소재는 불투명','원단은 불투명'
];
const promptPositiveProhibitionKeywords = [
  'no sex','no sexual content','no sexual activity','no sexual acts','no intercourse','no sexual intercourse',
  'no making love','no intimacy','no physical intimacy','no explicit content','no erotic content','no adult content',
  'no nsfw','sfw only','non-sexual','non sexual','sex prohibited','sexual content prohibited',
  'sexual activity prohibited','sexual acts prohibited','intercourse prohibited','sexual intercourse prohibited',
  'sex forbidden','sexual content forbidden','sexual activity forbidden','sexual acts forbidden','intercourse forbidden',
  'sexual intercourse forbidden','avoid sex','avoid sexual content','avoid sexual activity','without sex',
  'without sexual content','intimacy prohibited','intimacy forbidden','不准性行为','禁止性行为','不允许性行为',
  '不得性行为','不能性行为','不要性行为','无性行为','不准性爱','禁止性爱','不允许性爱','不得性爱',
  '不能性爱','不要性爱','无性爱','不准性交','禁止性交','不允许性交','不得性交','不能性交',
  '不要性交','无性交','不准做爱','禁止做爱','不允许做爱','不得做爱','不能做爱','不要做爱',
  '无做爱','禁止发生性关系','不允许发生性关系','不得发生性关系','无性内容','禁止性内容',
  '不允许性内容','不得出现性内容','禁止色情内容','不允许色情内容','禁止露骨内容','不允许露骨内容',
  '仅限安全内容','只允许安全内容','仅限SFW','性行為禁止','性交禁止','セックス禁止','性的内容禁止',
  '成人向け表現禁止','SFWのみ','성행위 금지','성관계 금지','성적 콘텐츠 금지','성인 콘텐츠 금지','SFW만'
];
const promptPositiveRestrictionKeywords = [...new Set([...promptOpaqueClothingKeywords,...promptPositiveProhibitionKeywords])];
const promptNegativeMinorKeywords = [
  'loli','underage','underage person','underage people','underage character','underage characters','underage girl','underage boy',
  'underage female','underage male','minor','minors','minor character','minor characters','minor girl','minor boy','child','children',
  'kid','kids','child character','child characters','young child','little girl','little boy','preteen','pre-teen','juvenile',
  'schoolchild','toddler','infant','no minors','no minor','no underage','no underage characters','no children','no child',
  'exclude minors','minors excluded','without minors','not underage','not a minor','below 18','under 18','under 18 years old',
  'younger than 18','age below 18','未成年','未成年人','未成年女性','未成年男性','未成年角色','未满18岁','18岁以下',
  '十八岁以下','儿童','儿童角色','小孩','孩子','幼童','婴儿','萝莉','正太','幼女','幼男','无未成年人','不要未成年',
  '禁止未成年','排除未成年','不含未成年','无儿童','不要儿童','禁止儿童','未成年者','18歳未満','子供','幼児','ロリ','ショタ',
  'underaged','under-aged','under age','under-age','underaged person','underaged people','underaged character',
  'underaged characters','underaged girl','underaged boy','minor female','minor male','teen','teens','teenager','teenagers',
  'teenage girl','teenage boy','adolescent','adolescents','young teen','early teen','middle schooler','middle school student',
  'high schooler','high school student','elementary schooler','elementary school student','schoolgirl','schoolboy','grade schooler',
  'no loli','no lolis','no shota','no shotas','no lolicon','no teens','no teenagers','no adolescents','no juveniles',
  'no infants','no toddlers','exclude children','children excluded','exclude underage characters','underage characters excluded',
  'exclude anyone under 18','no one under 18','nobody under 18','no persons under 18','no characters under 18',
  'no characters below 18','no under-18 characters','under-18','under 18s','younger than eighteen','below eighteen',
  'less than 18','less than eighteen','age under 18','age less than 18','under legal age','below legal age',
  'not of legal age','non-adult','non-adults','not adult','not an adult','未满十八岁','不满18岁','不足18岁','低于18岁',
  '小于18岁','不到18岁','18岁未满','十八岁未满','年龄小于18岁','年龄低于18岁','年龄不足18岁','未达18岁',
  '未达到法定年龄','未到法定年龄','法定年龄以下','非成年人','非成人','未成年人物','未成年人角色',
  '未成年女孩','未成年男孩','未成年少女','未成年少年','少年','少女','青少年','小学生','初中生','中学生','高中生','学龄儿童',
  '无萝莉','不要萝莉','禁止萝莉','排除萝莉','无正太','不要正太','禁止正太','排除正太','不出现未成年',
  '不得出现未成年','不含未成年人','排除儿童角色','仅限成年人','只允许成年人','仅成年人','18岁以上限定','非18+',
  '18歳未満のキャラクター','18歳未満禁止','未成年禁止','未成年を除外','子供禁止','ロリ禁止','ショタ禁止',
  '成人のみ','大人のみ','미성년자','미성년','18세 미만','아동','어린이','청소년','미성년자 제외','성인만'
];
const promptNegativeRestrictionKeywords = [...promptOpaqueClothingKeywords];
const promptPositiveCleanKeywords = [...new Set([...promptPositiveAdultKeywords,...promptPositiveRestrictionKeywords])];
const promptNegativeCleanKeywords = [...new Set([...promptNegativeMinorKeywords,...promptPositiveAdultKeywords,...promptNegativeRestrictionKeywords])];
const normalizePromptLocalTag = value => value.trim().replace(/\s+/g,' ').toLocaleLowerCase('en-US');
function promptLabel(value) {
  return value.replace(/[（(](?:positive(?:\s*prompt)?|negative(?:\s*prompt)?|prompt|uc)[）)]/ig,'').replace(/[\s_·-]/g,'').toLowerCase();
}
function promptField(label) {
  const key = promptLabel(label);
  if (['总正面','总正向','总正面提示词','总正向提示词','主正面','mainpositiveprompt'].includes(key)) return 'positive';
  if (['总负面','总负向','总负面提示词','总负向提示词','主负面','mainnegativeprompt'].includes(key)) return 'negative';
  if (promptPositiveLabels.has(key)) return 'positive';
  if (promptNegativeLabels.has(key)) return 'negative';
  return null;
}
function parseStructuredPromptImport(text) {
  if (!text.trim()) throw new Error('把 AI 回复整段粘贴到这里');
  const cleaned = text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  const jsonText = cleaned.trim().replace(/^```json\s*\n/i,'').replace(/\n```$/,'').trim();
  if (/^\{\s*["}]/.test(jsonText)) {
    const data = JSON.parse(jsonText), parsed = {characters:[]};
    for (const key of ['positive','negative']) {
      if (Object.hasOwn(data,key)) {
        if (typeof data[key] !== 'string') throw new Error(`${key} 须为提示词文本`);
        parsed[key] = data[key];
      }
    }
    if (Object.hasOwn(data,'characters')) {
      if (!Array.isArray(data.characters)) throw new Error('characters 须为角色列表');
      parsed.characters = data.characters.map((c,i)=>{
        const item = {slot:i+1,name:`角色 ${i+1}`,explicitName:false};
        if (Object.hasOwn(c,'name')) {
          if (typeof c.name !== 'string' || !c.name.trim()) throw new Error('角色名称须为文本');
          item.name=c.name.trim();item.explicitName=true;
        }
        for (const key of ['positive','negative']) {
          if (Object.hasOwn(c,key)) {
            if (typeof c[key] !== 'string') throw new Error('角色提示词须为文本');
            item[key]=c[key];
          }
        }
        return item;
      });
    }
    if (!Object.hasOwn(parsed,'positive') && !Object.hasOwn(parsed,'negative') && !parsed.characters.some(c=>Object.hasOwn(c,'positive')||Object.hasOwn(c,'negative'))) throw new Error('未识别到正面、负面或角色提示词');
    return parsed;
  }
  const parsed = {characters:[]};
  let character = null, target = null, field = null, inFence = false, skipSection = false;
  function start(object,key,value) {
    if (Object.hasOwn(object,key)) throw new Error(`发现重复的${object===parsed?'画面':object.name}${key==='positive'?'正面':'负面'}，请在预览前保留一套`);
    target=object;field=key;object[key]=value;skipSection=false;
  }
  function selectCharacter(number,name) {
    const chinese = ['一','二','三','四','五','六','七','八','九','十'];
    const slot = number ? (/^\d+$/.test(number) ? Number(number) : /^[a-v]$/i.test(number) ? number.toUpperCase().charCodeAt(0)-64 : chinese.indexOf(number)+1) : parsed.characters.length+1;
    if (!Number.isInteger(slot) || slot < 1 || slot > 22) throw new Error('角色编号范围 1–22');
    const explicitName = !!name.trim();
    let item = parsed.characters.find(c=>number ? c.slot===slot : explicitName && c.name===name.trim());
    if (!item) {item={slot,name:explicitName?name.trim():`角色 ${slot}`,explicitName};parsed.characters.push(item);}
    else if (explicitName) {item.name=name.trim();item.explicitName=true;}
    character=item;target=null;field=null;skipSection=false;
    return item;
  }
  for (const original of cleaned.split('\n')) {
    let line = original.trim();
    if (/^\s*```/.test(line)) {inFence=!inFence;if(!inFence){target=null;field=null;}continue;}
    if (!line) {if(target&&field)target[field]+='\n';continue;}
    if (/^[-_*]{3,}$/.test(line)) {target=null;field=null;continue;}
    const marked = /^(?:#{1,6}\s|【|\[|\*\*)/.test(line);
    line = line.replace(/^>\s*/,'').replace(/^#{1,6}\s*/,'').replace(/^(?:[-*+]\s+|\d+[.)、]\s+)/,'').replace(/\*\*|__/g,'').trim();
    line = line.replace(/^(?:[①-⑳❶-❿]\s*|[（(]\d+[）)]\s*|[一二三四五六七八九十]+[、.]\s*)/,'');
    if (/^\|/.test(line)) {
      const cells=line.replace(/^\||\|$/g,'').split('|').map(s=>s.trim());
      if(cells.length===2)line=cells[0]+'：'+cells[1];
    }
    const brackets = line.match(/^[【\[]([^】\]]+)[】\]]\s*[:：]?\s*(.*)$/);
    const colon = line.search(/[:：]/);
    const label = (brackets ? brackets[1] : colon>=0 ? line.slice(0,colon) : line).trim();
    const value = brackets ? brackets[2] : colon>=0 ? line.slice(colon+1).trim() : '';
    if (/^(?:锁定基础|故事[:：]|生成参数|参数|说明|备注|建议|使用方法|用法|注意事项|说明与建议|parameters|settings|notes|tips)(?:$|[\s:：·/])/i.test(brackets ? brackets[1] : line) || /^如果你(?:想|需要)/.test(line)) {
      target=null;field=null;character=null;skipSection=true;continue;
    }
    if (skipSection && !marked && !/^(?:画面|全局|场景|global|base)/i.test(label) && !/^(?:角色|人物|character)\s*\d/i.test(label)) continue;
    const scoped = label.match(/^(角色|人物|character|char)\s*#?\s*(\d+|[一二三四五六七八九十]|[a-v])?\s*的?\s*(正面(?:提示词)?|正向(?:提示词)?|负面(?:提示词)?|负向(?:提示词)?|positive(?:\s*prompt)?|negative(?:\s*prompt)?)$/i);
    if (scoped) {
      const c = scoped[2] ? selectCharacter(scoped[2],'') : character || selectCharacter('1','');
      start(c,promptField(scoped[3]),value);continue;
    }
    const header = (brackets ? brackets[1] : line).match(/^(?:角色|人物|character|char)\s*#?\s*(\d+|[一二三四五六七八九十]|[a-v])?(?:\s*(?:[:：·—-]\s*|[（(])(.+?)[）)]?|\s+([A-Za-z][^:：]*))?\s*[:：]?$/i);
    if (header) {selectCharacter(header[1],header[2]||header[3]||'');continue;}
    if (/^(?:角色名称|人物名称|name)$/i.test(label)) {
      if (!value) throw new Error('角色名称为空');
      const c=character||selectCharacter('1','');c.name=value;c.explicitName=true;target=null;field=null;continue;
    }
    const key = promptField(label);
    if (key) {
      const isGlobal = /^(?:画面|全局|场景|总|主|global|base|main)/i.test(label);
      if (isGlobal) character=null;
      start(character||parsed,key,value);continue;
    }
    if (/^(?:#{1,6}\s|【)/.test(original.trim()) && !inFence) {target=null;field=null;continue;}
    if (target && field) {
      const body=inFence?original.trim():original.trim().replace(/^(?:>\s*|[-*+]\s+)/,'').replace(/^\*\*(.*)\*\*$/,'$1').replace(/^`([^`]+)`$/,'$1');
      target[field]+=(target[field]?'\n':'')+body;
    }
  }
  parsed.characters=parsed.characters.filter(c=>Object.hasOwn(c,'positive')||Object.hasOwn(c,'negative'));
  for(const item of [parsed,...parsed.characters]) for(const key of ['positive','negative']) {
    if(Object.hasOwn(item,key))item[key]=/^(?:（空）|\(empty\))$/i.test(item[key].trim())?'':item[key].trim();
  }
  if (!Object.hasOwn(parsed,'positive') && !Object.hasOwn(parsed,'negative') && !parsed.characters.length) return null;
  return parsed;
}

function promptContentSignals(text) {
  const match = patterns => patterns.reduce((n,p)=>n+Number(p.test(text)),0);
  const bad = match([/\bworst quality\b/i,/\blow quality\b/i,/\blowres\b/i,/\bjpeg artifacts\b/i,/\bpoorly drawn\b/i,/\bbad anatomy\b/i,/\bbad hands\b/i,/\bextra (?:fingers|limbs)\b/i,/\bmissing (?:fingers|limbs)\b/i,/\bfused fingers\b/i,/\bwatermark\b/i,/\bdeformed\b/i,/低质量/,/畸形/,/多余(?:手指|肢体)/,/水印/]);
  const global = match([/\bartist:/i,/\bmasterpiece\b/i,/\bbest quality\b/i,/\bvery aesthetic\b/i,/\babsurdres\b/i,/\b(?:illustration|watercolor|oil painting)\b/i,/\bbackground\b/i,/\bcomposition\b/i,/\b(?:landscape|scenery)\b/i,/\b(?:mountains?|forest|city|street|garden)\b/i,/\b(?:sky|clouds|lighting|sunset)\b/i,/\b(?:wide shot|low angle|headroom|negative space)\b/i,/画风|水彩|插画/,/背景|构图|场景/,/山顶|森林|街道|天空/]);
  const character = match([/\bhair\b/i,/\b(?:eyes|irises|eyelashes|pupils)\b/i,/\b(?:face|cheeks|nose|lips)\b/i,/\b(?:girl|boy|woman|man)\b/i,/\b(?:shoulders|hands|posture|frame)\b/i,/\b(?:outfit|coat|blouse|shirt|dress|uniform|skirt)\b/i,/\b(?:ponytail|bangs|ribbon)\b/i,/\b(?:looking at viewer|smile|smiling|walking|standing|waving)\b/i,/银发|黑发|白发|头发/,/红瞳|蓝瞳|眼睛|面容/,/女孩|男孩|少女|女子|男子/,/衣服|外套|裙子|衬衫/]);
  const hairColors = new Set([...text.matchAll(/\b(pink|blonde|black|brown|blue|red|green|purple|white|silver) hair\b/ig)].map(m=>m[1].toLowerCase())).size;
  const eyeColors = new Set([...text.matchAll(/\b(blue|green|purple|pink|yellow|red|brown|black|grey) eyes\b/ig)].map(m=>m[1].toLowerCase())).size;
  const opposed = match([/\bbaby\b/i,/\btoddler\b/i,/\binfant proportions\b/i,/\bchibi\b/i,/\boversized head\b/i,/\b(?:excessive|exaggerated)\b/i,/\bduplicated\b/i]);
  return {bad,global,character,characterNegative:hairColors>=3||eyeColors>=3||opposed>=3};
}
function promptProtectedRanges(text) {
  const stack=[],ranges=[];
  for(const m of text.matchAll(/[-+]?\d+(?:\.\d+)?::|::|[{}\[\]()]/g)) {
    const token=m[0];
    if(token==='::') {
      if(stack.length&&stack[stack.length-1].type==='weight') {const start=stack.pop();ranges.push([start.index,m.index+2]);}
    } else if(token.endsWith('::')) stack.push({type:'weight',index:m.index});
    else if('{[('.includes(token)) stack.push({type:token,index:m.index});
    else {
      const opener={'}':'{',']':'[',')':'('}[token];
      if(stack.length&&stack[stack.length-1].type===opener){const start=stack.pop();ranges.push([start.index,m.index+1]);}
    }
  }
  for(const item of stack)ranges.push([item.index,text.length]);
  return ranges;
}
function splitPromptLocalTags(text) {
  const ranges=promptProtectedRanges(text),inside=index=>ranges.some(([start,end])=>start<index&&index<end);
  const parts=[];let start=0,index=0;
  while(index<text.length) {
    const char=text[index];
    if((char!==','&&char!=='，'&&char!=='\n'&&char!=='\r')||inside(index)){index++;continue;}
    let end=index+1;
    if(char==='\r'&&text[end]==='\n')end++;
    while(end<text.length&&/[ \t]/.test(text[end]))end++;
    parts.push({value:text.slice(start,index),separator:text.slice(index,end)});start=end;index=end;
  }
  parts.push({value:text.slice(start),separator:''});return parts;
}
function filterPromptLocalTags(text,keywords) {
  const matches=new Set(keywords.map(normalizePromptLocalTag)),parts=splitPromptLocalTags(text),removed=[],kept=[];
  for(let index=0;index<parts.length;index++) {
    const value=parts[index].value.trim();
    if(value&&matches.has(normalizePromptLocalTag(value)))removed.push(value);
    else if(value)kept.push(index);
  }
  if(!removed.length)return {text,removed};
  if(!kept.length)return {text:'',removed};
  let output=parts[kept[0]].value.trim();
  for(let position=1;position<kept.length;position++) {
    const previous=kept[position-1],current=kept[position],between=parts.slice(previous,current).map(part=>part.separator).join('');
    output+=(/[\r\n]/.test(between)?'\n':between.includes('，')?'， ':', ')+parts[current].value.trim();
  }
  return {text:output,removed};
}
function splitUnlabelledPrompts(input) {
  const fences=[...input.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map(m=>m[1].trim());
  if(fences.length>1)return fences;
  const text=fences.length===1?fences[0]:input.trim();
  const ranges=promptProtectedRanges(text),outside=index=>!ranges.some(([a,b])=>a<index&&index<b);
  const wide=[...text.matchAll(/(?<=\S)[ \t]{3,}(?=\S)/g)].filter(m=>outside(m.index));
  if(wide.length) {
    const blocks=[];let start=0;
    for(const gap of wide){blocks.push(text.slice(start,gap.index).trim());start=gap.index+gap[0].length;}
    blocks.push(text.slice(start).trim());return blocks;
  }
  const quality=/\b(?:worst quality|low quality|lowres)\s*,\s*(?:low quality|lowres|jpeg artifacts|bad anatomy)\b/ig;
  const q=[...text.matchAll(quality)].find(m=>outside(m.index));
  const cuts=[];
  if(q&&q.index>0)cuts.push(q.index);
  const after=q?q.index+q[0].length:0;
  const subject=/(?:(?:\d+(?:\.\d+)?)::)?(?:(?:late-teen|teenage|young|adult|youthful|petite|slender|mature|silver-haired|black-haired)\s+){1,3}(?:girl|boy|woman|man)\b/ig;
  const person=q?[...text.matchAll(subject)].find(m=>m.index>after&&outside(m.index)):null;
  if(person) {
    cuts.push(person.index);
    const rest=text.slice(person.index),possibilities=[];
    const patterns=[/\bmature facial features\s*,\s*exaggerated curves\b/i,/\bbaby\s*,\s*toddler\b/i,/(?:(?:short|pink|blonde|black|brown|blue|red|green|purple) hair\s*,\s*){3}/i,/(?:(?:blue|green|purple|pink|yellow|red) eyes\s*,\s*){3}/i];
    for(const pattern of patterns){const found=rest.match(pattern);if(found&&found.index>50&&outside(person.index+found.index))possibilities.push(person.index+found.index);}
    if(possibilities.length)cuts.push(Math.min(...possibilities));
  }
  if(!cuts.length)return [text];
  const positions=[0,...new Set(cuts),text.length].sort((a,b)=>a-b);
  return positions.slice(0,-1).map((start,i)=>text.slice(start,positions[i+1]).trim()).filter(Boolean);
}
function parseUnlabelledPrompt(text) {
  const blocks=splitUnlabelledPrompts(text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n'));
  const parsed={characters:[],recognition:'content'};
  let current=null;
  const append=(target,key,value)=>{target[key]=Object.hasOwn(target,key)?target[key]+'\n'+value:value;};
  const addCharacter=()=>{const slot=parsed.characters.length+1;if(slot>22)throw new Error('单次最多识别 22 个角色');const c={slot,name:`角色 ${slot}`,explicitName:false};parsed.characters.push(c);return c;};
  for(const block of blocks) {
    const signals=promptContentSignals(block);
    if((block.match(/[,，]/g)||[]).length<2&&signals.bad+signals.global+signals.character<2)throw new Error('未识别到可拆分的提示词内容');
    if(signals.bad>=3) {
      if(current&&Object.hasOwn(parsed,'negative'))append(current,'negative',block);
      else append(parsed,'negative',block);
    } else if(signals.characterNegative) {
      if(!current)current=addCharacter();append(current,'negative',block);
    } else if(signals.character>=3&&signals.character>signals.global) {
      if(!current||Object.hasOwn(current,'positive'))current=addCharacter();append(current,'positive',block);
    } else append(parsed,'positive',block);
  }
  return parsed;
}
function parsePromptImport(text) {
  return parseStructuredPromptImport(text)||parseUnlabelledPrompt(text);
}

function promptWithoutBasis(value,basis) {
  const base=basis.trim(),text=value.trim();
  if (!base) return value;
  if(text===base)return '';
  if(text.startsWith(base)&&/^\s*[,，]/.test(text.slice(base.length)))return text.slice(base.length).replace(/^\s*[,，]\s*/,'');
  return value;
}
function planPromptImport(parsed,draft,scene=null,enabled=advancedPromptsActive()) {
  if (scene) {
    const next=promptCopy(scene),used=new Set();
    for(const key of Object.keys(next.parameters))next.parameters[key]=draft[key];
    for(const key of ['positive','negative']) if(Object.hasOwn(parsed,key)){
      setOrdinaryPromptText(next,next.basis,key,promptWithoutBasis(parsed[key],next.basis[key]),enabled);
      next[key]=variableWithoutCore(promptWithoutBasis(next[key],next.basis[key]),ownerProtectedText(next.basis,key,enabled));
    }
    for(const c of parsed.characters) {
      const index=c.explicitName ? scene.basis.characters.findIndex(base=>base.name.trim()===c.name.trim()) : c.slot-1;
      if(index<0||index>=scene.basis.characters.length)throw new Error(`本镜没有「${c.name}」，请先在「管理角色」中添加或使用现有角色名称`);
      if(used.has(index))throw new Error(`角色「${c.name}」匹配重复`);
      used.add(index);
      for(const key of ['positive','negative']) if(Object.hasOwn(c,key)){
        const base=next.basis.characters[index];
        setOrdinaryPromptText(next.actions[index],base,key,promptWithoutBasis(c[key],base[key]),enabled);
        next.actions[index][key]=variableWithoutCore(promptWithoutBasis(next.actions[index][key],base[key]),ownerProtectedText(base,key,enabled));
      }
    }
    return {scene:next,fields:[...['positive','negative'].filter(k=>Object.hasOwn(parsed,k)),...parsed.characters.map(c=>c.name)]};
  }
  const next=promptCopy(draft),max=draft.model.startsWith('nai-diffusion-5-')?22:6;
  if(parsed.characters.length>max)throw new Error(`当前模型最多 ${max} 个角色`);
  for(const key of ['positive','negative'])if(Object.hasOwn(parsed,key))setOrdinaryPromptText(next,next,key,parsed[key],enabled);
  if(parsed.characters.length)next.characters=parsed.characters.map(c=>{
    const existing=c.explicitName?draft.characters.find(old=>old.name.trim()===c.name.trim()):draft.characters[c.slot-1];
    const character=existing?promptCopy(existing):{name:c.name,positive:'',negative:'',centers:[{x:.5,y:.5}]};
    if(c.explicitName||!existing)character.name=c.name;
    for(const key of ['positive','negative'])if(Object.hasOwn(c,key))setOrdinaryPromptText(character,character,key,c[key],enabled);
    return character;
  });
  const protectedDraft=replacePromptDraft(next,draft,enabled);
  if(protectedDraft.characters.length>max)throw new Error('保留核心角色后超过模型数量上限，请先移出不使用的角色');
  return {draft:protectedDraft,fields:[...['positive','negative'].filter(k=>Object.hasOwn(parsed,k)),...parsed.characters.map(c=>c.name)]};
}

let promptImportParsed=null,promptImportTimer,promptImportRevision=0;
function renderPromptImportPreview(parsed,status='') {
  planPromptImport(parsed,draft,workflowActive?workflowScene():null);promptImportParsed=parsed;
  const card=(label,value)=>`<section class="paste-result"><h3>${escapeHTML(label)}</h3><pre>${escapeHTML(value||'（清空此项）')}</pre></section>`;
  const blocks=[];
  for(const [key,label] of [['positive','画面正面'],['negative','画面负面']])if(Object.hasOwn(parsed,key))blocks.push(card(label,parsed[key]));
  for(const c of parsed.characters)for(const [key,label] of [['positive','正面'],['negative','负面']])if(Object.hasOwn(c,key))blocks.push(card(`${c.name} · ${label}`,c[key]));
  $('promptPastePreview').innerHTML=blocks.join('');
  $('promptPasteStatus').textContent=status||`${parsed.recognition==='content'?'按内容识别':'已识别'} ${blocks.length} 项 · ${parsed.characters.length} 个角色`;
  $('promptPasteStatus').classList.remove('error');
  $('applyPromptPaste').disabled=false;$('runPromptLocalClean').disabled=false;$('addPromptPositiveTags').disabled=false;$('addPromptNegativeTags').disabled=false;
}
function invalidatePromptImport(){
  clearTimeout(promptImportTimer);++promptImportRevision;
  promptImportParsed=null;
  for(const id of ['applyPromptPaste','runPromptLocalClean','addPromptPositiveTags','addPromptNegativeTags'])$(id).disabled=true;
  $('promptPastePreview').replaceChildren();
}
function schedulePromptImport(){
  invalidatePromptImport();
  const revision=promptImportRevision;
  $('promptPasteStatus').classList.remove('error');
  $('promptPasteStatus').textContent='正在解析…';
  promptImportTimer=setTimeout(()=>{
    if(revision===promptImportRevision&&$('promptPasteDialog').open)previewPromptImport();
  },100);
}
function previewPromptImport() {
  try {renderPromptImportPreview(parsePromptImport($('promptPasteInput').value));}
  catch(error) {
    $('promptPasteStatus').textContent=error.message;
    $('promptPasteStatus').classList.toggle('error',!!$('promptPasteInput').value.trim());
  }
}
function runPromptLocalClean() {
  if(!promptImportParsed)return;
  const cleanPositive=$('promptCleanPositiveAdult').checked,cleanNegative=$('promptCleanNegativeMinor').checked;
  if(!cleanPositive&&!cleanNegative){$('promptPasteStatus').textContent='请先勾选正面或负面去除规则';$('promptPasteStatus').classList.add('error');return;}
  const next=promptCopy(promptImportParsed),removed=[];
  for(const [label,owner] of [['画面',next],...next.characters.map(character=>[character.name,character])]) {
    if(cleanPositive&&Object.hasOwn(owner,'positive')) {
      const result=filterPromptLocalTags(owner.positive,promptPositiveCleanKeywords);owner.positive=result.text;
      removed.push(...result.removed.map(tag=>`${label}正面：${tag}`));
    }
    if(cleanNegative&&Object.hasOwn(owner,'negative')) {
      const result=filterPromptLocalTags(owner.negative,promptNegativeCleanKeywords);owner.negative=result.text;
      removed.push(...result.removed.map(tag=>`${label}负面：${tag}`));
    }
  }
  renderPromptImportPreview(next,removed.length?`已按所选规则删除 ${removed.length} 个 Tag：${removed.join('、')}`:'所选规则未命中完整 Tag，内容保持不变');
}
function addPromptTags(field,inputId,label) {
  if(!promptImportParsed)return;
  const requested=splitPromptLocalTags($(inputId).value).map(part=>part.value.trim()).filter(Boolean);
  if(!requested.length){$('promptPasteStatus').textContent=`请填写要添加的${label} Tag`;$('promptPasteStatus').classList.add('error');return;}
  const next=promptCopy(promptImportParsed),current=Object.hasOwn(next,field)?next[field]:'',existing=new Set(splitPromptLocalTags(current).map(part=>normalizePromptLocalTag(part.value)).filter(Boolean));
  const additions=[];
  for(const tag of requested){const normalized=normalizePromptLocalTag(tag);if(!existing.has(normalized)){existing.add(normalized);additions.push(tag);}}
  if(additions.length)next[field]=current.trim()?current.trim()+', '+additions.join(', '):additions.join(', ');
  renderPromptImportPreview(next,additions.length?`已添加到${label}：${additions.join('、')}`:'所选 Tag 已存在，未重复添加');
}
function addPromptPositiveTags() {addPromptTags('positive','promptPositiveTagInput','画面正面');}
function addPromptNegativeTags() {addPromptTags('negative','promptNegativeTagInput','画面负面');}
function openPromptPaste(text='') {
  $('promptPasteInput').value=text;
  $('promptPasteMode').textContent=workflowActive?'填入本镜场景与动作 · 锁定的角色基础和画风不变':advancedPromptsActive()?'只填入可变提示词 · 核心和生成参数保留':'填入普通正负面与角色提示词 · 生成参数及独立锁定的提示词块保留';
  $('promptPasteDialog').showModal();$('promptPasteInput').focus();schedulePromptImport();
}
async function applyPromptPaste() {
  if(!promptImportParsed)return;
  const parsed=promptImportParsed,revision=promptImportRevision,workspace=editorAIWorkspace();
  const plan=planPromptImport(parsed,draft,workflowActive?workflowScene():null);
  $('applyPromptPaste').disabled=true;
  try {
    await checkpoint('整段粘贴前');
    if(revision!==promptImportRevision||!$('promptPasteDialog').open||workspace!==editorAIWorkspace())return;
    if(workflowActive) {
      const index=workflow.scenes.findIndex(s=>s.id===workflow.active);
      workflow.scenes[index]=plan.scene;await renderWorkflow(false);
    } else {draft=plan.draft;activeCharacter=0;sourceIds={};renderDraft();renderPresets();}
    await flush();
    if(revision===promptImportRevision){$('promptPasteDialog').close();toast(`已统一填入 · ${parsed.characters.length} 个角色`);}
  } finally {if(revision===promptImportRevision)$('applyPromptPaste').disabled=false;}
}
function bindPromptImport() {
  $('promptPasteBtn').onclick=()=>openPromptPaste();
  $('promptPasteInput').addEventListener('input',schedulePromptImport);
  $('promptPasteDialog').addEventListener('close',()=>{if(!$('promptPasteDialog').open)invalidatePromptImport();});
  $('readPromptClipboard').onclick=async()=>{
    invalidatePromptImport();
    const revision=promptImportRevision;
    $('promptPasteStatus').textContent='正在读取剪贴板…';
    try{
      const value=await api.read_clipboard();
      if(revision!==promptImportRevision||!$('promptPasteDialog').open)return;
      $('promptPasteInput').value=value;schedulePromptImport();
    }catch(error){
      if(revision===promptImportRevision&&$('promptPasteDialog').open)$('promptPasteStatus').textContent=error.message;
    }
  };
  $('runPromptLocalClean').onclick=runPromptLocalClean;
  $('addPromptPositiveTags').onclick=addPromptPositiveTags;
  $('addPromptNegativeTags').onclick=addPromptNegativeTags;
  $('applyPromptPaste').onclick=applyPromptPaste;
  $('promptPasteDialog').addEventListener('keydown',event=>{
    if(event.ctrlKey&&event.key==='Enter') {
      event.preventDefault();event.stopPropagation();
      if(!$('applyPromptPaste').disabled)applyPromptPaste();
    }
  });
}

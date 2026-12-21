'use strict';

function formatPromptTagWeight(body,value){
  const weight=Math.min(5,Math.max(.1,Number(value.toFixed(10))));
  if(weight===1)return body;
  return (Number.isInteger(weight)?weight.toFixed(1):String(weight))+'::'+body+'::';
}

// Both card captions and suggestions use the same index and pending request.
const {setPromptAutocomplete,promptTagTranslation,loadPromptTagTranslations,
       openPromptTagSuggestions,closePromptTagSuggestions} = (() => {
  const toggle=$('promptAutocompleteToggle'), list=document.createElement('div');
  list.id='promptAutocomplete';
  list.popover='manual';
  list.setAttribute('role','listbox');
  list.setAttribute('aria-label','Tag 联想');
  let enabled=true, active=null, index, provider, expires=0;
  const translations=new Map();
  const normalize=text=>text.toLowerCase().replace(/[\s_]/g,'');
  const blockInput=area=>area.matches?.('.prompt-tag-quick-add,.prompt-tags-inline-input');
  const field=area=>Object.hasOwn(PROMPT_FIELDS,area.id)||area.id==='promptEditorText'||blockInput(area);
  const editable=area=>!area.disabled&&!area.readOnly&&!switchingImage&&!imagePromptVersionBusy;

  function close(){
    if(!active)return;
    active.area.removeAttribute('aria-activedescendant');
    active.area.removeAttribute('aria-controls');
    active=null;
    if(list.matches(':popover-open'))list.hidePopover();
  }
  function setEnabled(value){
    enabled=value;
    toggle.textContent='Tag 联想 · '+(enabled?'开':'关');
    toggle.setAttribute('aria-pressed',String(enabled));
    if(!enabled)close();
  }
  toggle.onclick=async()=>{
    toggle.disabled=true;
    try{
      await api.set_prompt_autocomplete(!enabled);
      setEnabled(!enabled);
    }finally{toggle.disabled=false;}
  };

  function tagIndex(){
    // Share the initial bridge call across keystrokes. Refresh on demand so
    // recently saved local tags also become available without a restart.
    if(!index||provider!==api.prompt_tag_index||performance.now()>=expires){
      provider=api.prompt_tag_index;
      expires=performance.now()+30000;
      const request=api.prompt_tag_index().then(rows=>{
        const records=rows.map(({tag,zh,cat})=>({tag,zh,cat,key:normalize(tag),translation:normalize(zh)}));
        if(index===request){
          translations.clear();
          for(const row of records)translations.set(row.key,row);
          if(promptTagMode==='tags')refreshPromptTagTranslations();
        }
        return records;
      },error=>{if(index===request)index=null;throw error;});
      index=request;
    }
    return index;
  }
  function loadPromptTagTranslations(){
    if(!api?.prompt_tag_index)return;
    const previous=index;
    if(tagIndex()===previous&&translations.size)refreshPromptTagTranslations();
  }
  function search(rows,query,related){
    const exact=[],prefix=[],contains=[];
    for(const row of rows){
      const {key,translation}=row;
      if(key===query||translation===query)exact.push(row);
      else if(key.startsWith(query)||translation.startsWith(query))prefix.push(row);
      else if(key.includes(query)||translation.includes(query))contains.push(row);
    }
    const matches=[...exact,...prefix,...contains];
    if(related&&matches.length<8){
      const category=matches[0]?.cat;
      const alternatives=category?rows.filter(row=>row.cat===category):rows;
      for(const row of alternatives){
        if(!matches.includes(row))matches.push(row);
        if(matches.length===8)break;
      }
    }
    return matches.slice(0,8);
  }
  function current(state){
    const {area,value,caret}=state;
    return state===active&&area===document.activeElement&&editable(area)&&
      area.value===value&&area.selectionStart===caret&&area.selectionEnd===caret;
  }
  function position(area){
    const rect=area.getBoundingClientRect(), below=innerHeight-rect.bottom, above=rect.top;
    list.style.maxHeight=Math.max(120,Math.max(above,below)-12)+'px';
    list.style.left=Math.max(8,Math.min(rect.left,innerWidth-list.offsetWidth-8))+'px';
    const y=below>=list.offsetHeight+12||below>=above?rect.bottom+4:rect.top-list.offsetHeight-4;
    list.style.top=Math.max(8,Math.min(y,innerHeight-list.offsetHeight-8))+'px';
  }
  async function suggest(area,related=false){
    close();
    if(!enabled||!api?.prompt_tag_index||area!==document.activeElement||!editable(area))return;
    const {value,selectionStart:caret}=area;
    if(caret!==area.selectionEnd)return;
    const block=blockInput(area);
    const raw=block?value:value.slice(0,caret).split(/[,，\n]|::/).at(-1);
    const query=normalize(raw);
    if(!related&&(!query||query.includes('@')||(!block&&!/\p{Script=Han}/u.test(query)&&query.length<2)))return;
    const start=caret-raw.trimStart().length;
    const state=active={area,value,caret,start,selected:-1};
    const rows=await tagIndex();
    if(!current(state))return;
    const items=state.items=search(rows,query,related);
    if(!items.length){close();return;}
    list.innerHTML=items.map(({tag,zh,cat},i)=>
      '<div role="option" id="promptTagMatch'+i+'" data-match="'+i+'" aria-selected="false">'+
      '<strong>'+escapeHTML(tag)+'</strong><span>'+escapeHTML(zh)+'</span><small>'+escapeHTML(cat)+'</small></div>'
    ).join('');
    const parent=area.closest('dialog')||document.body;
    if(list.parentNode!==parent)parent.append(list);
    area.setAttribute('aria-controls',list.id);
    list.showPopover();
    list.scrollTop=0;
    position(area);
  }
  function replace(area,start,end,text,from,to=from){
    close();
    area.setRangeText(text,start,end,'end');
    area.setSelectionRange(from,to);
    area.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertReplacementText',data:text}));
  }
  function accept(i){
    if(!current(active)){close();return;}
    const {area,value,caret,start,items}=active;
    if(blockInput(area)){
      close();
      area.dispatchEvent(new CustomEvent('prompt-tag-pick',{detail:items[i].tag}));
      return;
    }
    // Consume the rest of this tag, not its neighbours. A closing weight
    // belongs before the comma; reuse a following separator if already typed.
    const tail=value.slice(caret), stop=tail.search(/[,，\n]|::/);
    let end=stop<0?value.length:caret+stop;
    const suffix=value.slice(end).match(/^(?:::)*(?:[,，][ \t]*|\n)?/)[0];
    end+=suffix.length;
    let text=items[i].tag+suffix;
    if(!suffix||suffix.endsWith('::'))text+=', ';
    else if(/[,，]$/.test(suffix))text+=' ';
    replace(area,start,end,text,start+text.length);
  }

  function adjust(area,step){
    const {value,selectionStart:from,selectionEnd:to}=area;
    let start=from,end=to;
    if(from===to){
      // The existing inspector already respects escaped commas, quotes,
      // brackets, newlines and grouped weights such as 1.2::sky, clouds::.
      const {tokens,issue}=promptInspectorTokens(value);
      if(issue){toast(issue,true);return;}
      const token=tokens.find(t=>from>=t.start&&from<=t.end);
      if(!token)return;
      start=token.start;end=token.end;
    }
    const raw=value.slice(start,end);
    if(!raw.trim())return;
    start+=raw.length-raw.trimStart().length;
    end=start+raw.trim().length;
    // A previous shortcut leaves the original text selected inside its shell.
    const outer=value.slice(0,start).match(/[+-]?(?:\d+(?:\.\d*)?|\.\d+)::$/);
    if(outer&&value.startsWith('::',end)){start-=outer[0].length;end+=2;}
    const text=value.slice(start,end);
    const shell=promptInspectorTokens(text).tokens.length===1&&text.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))::([\s\S]+)::$/);
    const body=shell?shell[2]:text;
    const replacement=formatPromptTagWeight(body,(shell?Number(shell[1]):1)+step);
    const inner=start+(replacement===body?0:replacement.length-body.length-2);
    const offset=Math.max(0,Math.min(body.length,from-start-(shell?shell[1].length+2:0)));
    if(from===to)replace(area,start,end,replacement,inner+offset);
    else replace(area,start,end,replacement,inner,inner+body.length);
  }

  document.addEventListener('input',event=>{
    if(field(event.target)&&!event.isComposing&&event.inputType!=='insertReplacementText')void suggest(event.target);
  });
  document.addEventListener('keydown',event=>{
    const {target:area,key,ctrlKey,altKey,metaKey,shiftKey}=event;
    if(!field(area)||!editable(area)||event.isComposing||event.keyCode===229||chunkSuggestion)return;
    const arrow=key==='ArrowDown'||key==='ArrowUp';
    if(ctrlKey&&arrow&&!altKey&&!metaKey&&!shiftKey&&!blockInput(area)){
      event.preventDefault();event.stopPropagation();close();
      adjust(area,key==='ArrowUp' ? .1 : -.1);
      return;
    }
    if(!active||!current(active))return;
    const {items,selected}=active;
    if(ctrlKey||altKey||metaKey||shiftKey||(!arrow&&key!=='Escape'&&key!=='Enter'&&key!=='Tab'))return;
    if(key==='Escape'&&!items){close();return;}
    // Only an exact Chinese quick-add (or an explicit selection) translates
    // on Enter. Native textarea Enter and arbitrary literal tags stay intact.
    const exactChinese=area.classList.contains('prompt-tag-quick-add')&&/\p{Script=Han}/u.test(area.value)&&
      items?.[0]?.translation===normalize(area.value);
    if(key!=='Escape'&&(!items||(key==='Enter'&&selected<0&&!exactChinese))){close();return;}
    event.preventDefault();event.stopPropagation();
    if(key==='Escape'){close();return;}
    if(!arrow){accept(Math.max(0,selected));return;}
    const next=active.selected=key==='ArrowDown'?(selected+1)%items.length:(Math.max(0,selected)+items.length-1)%items.length;
    if(selected>=0)list.children[selected].setAttribute('aria-selected','false');
    const row=list.children[next];
    row.setAttribute('aria-selected','true');
    row.scrollIntoView({block:'nearest'});
    area.setAttribute('aria-activedescendant',row.id);
  },true);
  list.onpointerdown=event=>event.preventDefault();
  list.onclick=event=>{
    const row=event.target.closest('[data-match]');
    if(row&&active)accept(Number(row.dataset.match));
  };
  document.addEventListener('focusout',close);
  document.addEventListener('compositionstart',close);
  document.addEventListener('selectionchange',()=>{if(active&&!current(active))close();});
  document.addEventListener('scroll',event=>{
    if(!active||event.target===list||event.target===active.area)return;
    if(blockInput(active.area)&&current(active)){
      const rect=active.area.getBoundingClientRect();
      const clip=active.area.closest('.prompt-tags-list').getBoundingClientRect();
      if(rect.bottom>Math.max(0,clip.top)&&rect.top<Math.min(innerHeight,clip.bottom)){
        if(active.items)position(active.area);
        return;
      }
    }
    close();
  },true);
  window.addEventListener('resize',close);
  window.addEventListener('blur',close);
  return {setPromptAutocomplete:setEnabled,loadPromptTagTranslations,
    promptTagTranslation:body=>translations.get(normalize(body)),
    openPromptTagSuggestions:area=>suggest(area,true),closePromptTagSuggestions:close};
})();

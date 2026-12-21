'use strict';

// Layout belongs to the editor, never to the image, character or prompt document.
const {bindPromptLayout,restorePromptLayout,getPromptLayout,togglePromptLayout,togglePromptZoom,resetPromptLayout}=(()=>{
  const storageKey='nai_prompt_layout_v1';
  const heights={standard:190,tall:290,large:420};
  const defaults=()=>({mode:'side',size:'standard',zoom:'',
    split:{positive:50,characterPositive:50,scenePositive:50,actionPositive:50},height:{}});
  const groups=[];
  let layout=defaults(),scroll,lastField;

  function paintSize(){
    const custom=Object.keys(layout.height).length>0;
    $('promptSizeResetBtn').hidden=!custom;
    for(const button of document.querySelectorAll('#promptViewBar [data-size]'))
      button.setAttribute('aria-pressed',String(button.dataset.size===layout.size));
  }
  function paintGrid({grid,key,split,height}){
    const ratio=layout.split[key],pixels=layout.height[key]??heights[layout.size];
    grid.style.setProperty('--prompt-split',ratio+'%');
    grid.style.setProperty('--prompt-height',pixels+'px');
    split.setAttribute('aria-valuenow',ratio);
    height.setAttribute('aria-valuenow',pixels);
  }
  function render(){
    scroll.dataset.promptLayout=layout.mode;
    scroll.dataset.promptSize=layout.size;
    for(const button of document.querySelectorAll('#promptViewBar [data-layout]'))
      button.setAttribute('aria-pressed',String(button.dataset.layout===layout.mode));
    paintSize();
    for(const group of groups){
      const {grid,buttons}=group;
      const zoomed=buttons.some(button=>button.dataset.promptZoom===layout.zoom);
      if(zoomed)grid.dataset.promptZoom=layout.zoom;
      else delete grid.dataset.promptZoom;
      for(const button of buttons){
        const active=button.dataset.promptZoom===layout.zoom;
        button.title=active?'还原大小 · Alt+Z':'原位放大（不遮挡其他功能） · Alt+Z';
        button.setAttribute('aria-label',button.title);
        button.setAttribute('aria-pressed',String(active));
        button.closest('.prompt-parts').classList.toggle('prompt-zoom-folded',zoomed&&!active);
      }
      paintGrid(group);
    }
  }
  function save(){
    localStorage.setItem(storageKey,JSON.stringify(layout));
    savePromptPreferences();
  }
  function restorePromptLayout(){
    layout=JSON.parse(localStorage.getItem(storageKey))??defaults();
    render();
  }
  function setMode(mode){
    layout.mode=mode;layout.zoom='';
    render();save();
  }
  function setSize(size){
    layout.size=size;layout.height={};layout.zoom='';
    render();save();
  }
  function zoom(field){
    lastField=field;
    layout.zoom=layout.zoom===field?'':field;
    render();save();
    const label=$(field).closest('.prompt');
    const box=label.getBoundingClientRect(),viewport=scroll.getBoundingClientRect();
    if(box.top<viewport.top||box.bottom>viewport.bottom)label.scrollIntoView({block:'start'});
  }
  function togglePromptZoom(){
    const visible=field=>field&&$(field).closest('.prompt-parts').getClientRects().length;
    const field=visible(lastField)?lastField:visible(layout.zoom)?layout.zoom:workflowActive?'scenePositive':'positive';
    zoom(field);
  }

  function makeHandle(group,axis){
    const {key,grid}=group,vertical=axis==='split';
    const handle=document.createElement('div');
    const [min,max,step,minus,plus]=vertical?[24,76,2,'ArrowLeft','ArrowRight']:[120,680,10,'ArrowUp','ArrowDown'];
    handle.className='prompt-'+axis+'-handle';handle.tabIndex=0;
    handle.title=vertical?'拖动调整正负面比例 · 双击复位':'拖动调整提示词框高度 · 双击复位';
    handle.setAttribute('role','separator');handle.setAttribute('aria-label',handle.title);
    handle.setAttribute('aria-orientation',vertical?'vertical':'horizontal');
    handle.setAttribute('aria-valuemin',min);handle.setAttribute('aria-valuemax',max);
    const current=()=>Number(handle.getAttribute('aria-valuenow'));
    function adjust(value){
      layout[axis][key]=Math.max(min,Math.min(max,Math.round(value)));
      paintGrid(group);
      if(!vertical)paintSize();
    }
    function reset(){
      if(vertical)layout.split[key]=50;
      else delete layout.height[key];
      paintGrid(group);paintSize();save();
    }
    handle.ondblclick=reset;
    handle.onkeydown=event=>{
      if(event.isComposing||event.keyCode===229||![minus,plus,'Home'].includes(event.key))return;
      event.preventDefault();event.stopPropagation();
      if(event.key==='Home')return reset();
      adjust(current()+(event.key===plus?step:-step));save();
    };
    handle.onpointerdown=event=>{
      if(event.button!==0||handle.classList.contains('dragging'))return;
      event.preventDefault();handle.focus({preventScroll:true});
      const start=current(),width=grid.clientWidth;
      let moved=false;
      const drag=new AbortController(),options={capture:true,signal:drag.signal};
      if(event.isTrusted)handle.setPointerCapture(event.pointerId);
      handle.classList.add('dragging');
      window.addEventListener('pointermove',move=>{
        if(move.pointerId!==event.pointerId)return;
        const delta=vertical?(move.clientX-event.clientX)*100/width:move.clientY-event.clientY;
        if(!moved&&Math.abs(delta)<.5)return;
        moved=true;adjust(start+delta);
      },options);
      function end(up){
        if(up.pointerId!==event.pointerId)return;
        drag.abort();handle.classList.remove('dragging');
        if(moved)save();
      }
      window.addEventListener('pointerup',end,options);
      window.addEventListener('pointercancel',end,options);
      handle.addEventListener('lostpointercapture',end,options);
    };
    return handle;
  }
  function addZoomButton(area){
    const parts=area.closest('.prompt-parts');
    const button=document.createElement('button');button.type='button';
    button.className='prompt-inline-zoom';button.dataset.promptZoom=area.id;
    button.innerHTML='<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.6" aria-hidden="true"><path d="M2 10h16M6 6l-4 4 4 4M14 6l4 4-4 4"/><path d="M1 10h7M4 6l4 4-4 4M19 10h-7M16 6l-4 4 4 4"/></svg>';
    area.closest('.prompt').querySelector('.prompt-expand').before(button);
    button.onclick=event=>{event.preventDefault();zoom(area.id);};
    parts.addEventListener('focusin',()=>{lastField=area.id;});
    parts.addEventListener('click',event=>{
      if(parts.classList.contains('prompt-zoom-folded')&&!event.target.closest('button')){
        event.preventDefault();zoom(area.id);
      }
    });
    return button;
  }
  function bindPromptLayout(){
    scroll=document.querySelector('.editor-scroll');
    const bar=document.createElement('div');bar.id='promptViewBar';
    bar.innerHTML=`
      <div role="group" aria-label="提示词视图">
        <button type="button" id="promptQuickTextMode">文本</button>
        <button type="button" id="promptQuickBlocksMode">分块</button>
      </div>
      <div role="group" aria-label="正负面排版">
        <button type="button" id="promptLayoutSideBtn" data-layout="side">并排</button>
        <button type="button" id="promptLayoutStackBtn" data-layout="stack">宽框</button>
      </div>
      <div role="group" aria-label="提示词框高度">
        <button type="button" id="promptSizeCompactBtn" data-size="standard">标准</button>
        <button type="button" id="promptSizeTallBtn" data-size="tall">加高</button>
        <button type="button" id="promptSizeLargeBtn" data-size="large">特大</button>
        <button type="button" id="promptSizeResetBtn" title="还原自定义高度" aria-label="还原自定义高度" hidden>↺</button>
      </div>`;
    scroll.querySelector('.editor-heading').after(bar);
    $('promptQuickTextMode').onclick=()=>setPromptTagMode('text');
    $('promptQuickBlocksMode').onclick=()=>setPromptTagMode('tags');
    for(const button of bar.querySelectorAll('[data-layout]'))button.onclick=()=>setMode(button.dataset.layout);
    for(const button of bar.querySelectorAll('[data-size]'))button.onclick=()=>setSize(button.dataset.size);
    $('promptSizeResetBtn').onclick=()=>setSize(layout.size);
    for(const grid of scroll.querySelectorAll('.prompt-grid')){
      const areas=grid.querySelectorAll('.prompt:not(.core-inline)>textarea');
      const group={grid,key:areas[0].id,buttons:Array.from(areas,addZoomButton)};
      group.split=makeHandle(group,'split');group.height=makeHandle(group,'height');
      grid.firstElementChild.after(group.split);grid.after(group.height);
      groups.push(group);
    }
    restorePromptLayout();
    document.addEventListener('keydown',event=>{
      if(!event.altKey||event.ctrlKey||event.metaKey||event.key.toLowerCase()!=='z'||event.repeat||
         event.isComposing||event.keyCode===229||!scroll.getClientRects().length||document.querySelector('dialog[open]'))return;
      event.preventDefault();togglePromptZoom();
    });
  }
  return {bindPromptLayout,restorePromptLayout,getPromptLayout:()=>layout,togglePromptZoom,
    togglePromptLayout:()=>setMode(layout.mode==='side'?'stack':'side'),
    resetPromptLayout(){layout=defaults();render();save();}};
})();

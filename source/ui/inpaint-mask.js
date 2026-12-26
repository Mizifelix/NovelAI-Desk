'use strict';

document.body.insertAdjacentHTML('beforeend', `
<dialog id="inpaintMaskDialog" aria-labelledby="inpaintMaskTitle">
  <header>
    <h2 id="inpaintMaskTitle">局部重绘蒙版</h2>
    <span id="inpaintMaskDimensions"></span>
    <label class="mask-group">蒙版透明度
      <input id="inpaintMaskOpacity" type="range" min="20" max="90" value="55">
      <output id="inpaintOpacityValue" for="inpaintMaskOpacity"></output>
    </label>
    <button type="button" id="inpaintToggleMask" class="quiet" title="隐藏或显示蒙版 · H">隐藏蒙版</button>
    <div class="mask-group" role="group" aria-label="画布缩放">
      <button type="button" id="inpaintZoomOut" class="quiet" aria-label="缩小">−</button>
      <output id="inpaintZoom"></output>
      <button type="button" id="inpaintZoomIn" class="quiet" aria-label="放大">＋</button>
      <button type="button" id="inpaintFit" class="quiet">适应窗口</button>
    </div>
    <p class="panel-plain-tip">用「画笔」或「矩形框选」把想重画的地方涂成洋红色，涂错了换「橡皮擦」擦掉；按住空格可拖动画面，滚轮放大，按 H 可临时隐藏蒙版看原图。</p>
  </header>
  <div class="mask-tools">
    <div class="mask-group" role="group" aria-label="涂抹工具">
      <button type="button" id="inpaintBrush" class="quiet">画笔</button>
      <button type="button" id="inpaintRect" class="quiet">矩形框选</button>
      <button type="button" id="inpaintEraser" class="quiet">橡皮擦</button>
    </div>
    <label class="mask-group" title="[ 缩小笔刷，] 放大笔刷">笔刷大小
      <input id="inpaintBrushSize" type="range" min="8" max="160" value="48">
      <output id="inpaintBrushValue" for="inpaintBrushSize"></output>
    </label>
    <div class="mask-group" role="group" aria-label="蒙版操作">
      <button type="button" id="inpaintUndo" class="quiet" title="撤销 · Ctrl+Z">撤销</button>
      <button type="button" id="inpaintRedo" class="quiet" title="重做 · Ctrl+Y">重做</button>
      <button type="button" id="inpaintInvert" class="quiet">反选蒙版</button>
      <button type="button" id="inpaintClear" class="quiet">清空蒙版</button>
    </div>
  </div>
  <div id="inpaintMaskViewport">
    <div class="mask-space">
      <div id="inpaintMaskStage">
        <img id="inpaintMaskSource" draggable="false" alt="重绘底图">
        <canvas id="inpaintMaskCanvas" aria-label="涂抹需要重绘的区域"></canvas>
        <div id="inpaintRectPreview" hidden></div>
        <div id="inpaintCursor" hidden></div>
      </div>
    </div>
  </div>
  <footer>
    <output id="inpaintMaskCoverage" aria-live="polite"></output>
    <span class="mask-hint">[ / ] 调整笔刷 · 鼠标中键也能拖动画面</span>
    <button type="button" id="inpaintCancel" class="quiet">取消</button>
    <button type="button" id="inpaintDone" class="primary">完成蒙版</button>
  </footer>
</dialog>`);

// Canvas.toDataURL always exports RGBA. Reuse the bit-packed history as
// grayscale PNG scanlines (filter 0, most significant bit first, 1 = white).
async function inpaintMaskPng(width,height,rows){
  function chunk(name,data){
    const bytes=new Uint8Array(data.length+12),view=new DataView(bytes.buffer);
    view.setUint32(0,data.length);
    bytes.set(new TextEncoder().encode(name),4);
    bytes.set(data,8);
    let crc=-1;
    for(let i=4;i<bytes.length-4;i++){
      crc^=bytes[i];
      for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
    }
    view.setUint32(bytes.length-4,~crc);
    return bytes;
  }
  const header=new Uint8Array(13),view=new DataView(header.buffer);
  view.setUint32(0,width);view.setUint32(4,height);header[8]=1;
  const deflate=new CompressionStream('deflate'),writer=deflate.writable.getWriter();
  const compressed=new Response(deflate.readable).arrayBuffer();
  await writer.write(rows);
  await writer.close();
  const pixels=new Uint8Array(await compressed);
  let binary='\x89PNG\r\n\x1a\n';
  for(const bytes of [chunk('IHDR',header),chunk('IDAT',pixels),chunk('IEND',new Uint8Array())]){
    for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  }
  return btoa(binary);
}

async function editInpaintMask(src,mask,width,height){
  const source=$('inpaintMaskSource');
  source.src=src;
  await source.decode();
  let previous;
  if(mask){
    previous=new Image();
    previous.src='data:image/png;base64,'+mask;
    await previous.decode();
  }
  return createInpaintEditor(width,height,previous);
}

// The preview and the full-size editor share the same pixel grid, stroke
// handling, packed undo frames and PNG exporter. Only the dialog can pan.
function createInpaintEditor(width,height,previous,onPaint){
  const inline=!!onPaint,control=name=>$((inline?'stageInpaint':'inpaint')+name);
  const dialog=$('inpaintMaskDialog'),canvas=control(inline?'Canvas':'MaskCanvas');
  const viewport=control(inline?'Layer':'MaskViewport'),stage=$('inpaintMaskStage'),cursor=control('Cursor');
  const preview=control('RectPreview'),opacity=$('inpaintMaskOpacity'),toggle=control(inline?'Toggle':'ToggleMask');
  const size=control(inline?'Size':'BrushSize'),done=$('inpaintDone');
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const lifetime=new AbortController();
  const on=(element,type,fn)=>element.addEventListener(type,fn,{signal:lifetime.signal});
  const history=[],stride=Math.ceil(width/8)+1;
  let index=-1,tool='Brush',stroke=null,zoom=1,fitting=true,space=false,hidden=false;

  function drawFrame(target,{rows,width,height}){
    const image=target.createImageData(width,height),stride=Math.ceil(width/8)+1;
    for(let y=0,i=0;y<height;y++){
      const row=y*stride+1;
      for(let x=0;x<width;x++,i+=4){
        if(!(rows[row+(x>>3)]&(128>>(x&7))))continue;
        image.data[i]=255;image.data[i+1]=30;image.data[i+2]=140;image.data[i+3]=255;
      }
    }
    target.putImageData(image,0,0);
  }
  function exportPaint(){
    const frame=history[index];
    if(!frame.count)return null;
    const overlay=document.createElement('canvas');
    overlay.width=width;overlay.height=height;
    const layer=overlay.getContext('2d');
    layer.globalAlpha=opacity.valueAsNumber/100;
    layer.drawImage(canvas,0,0);
    const paint={frame,coverage:frame.count/(width*height),overlay:overlay.toDataURL()};
    // Each compression owns its snapshot: an older stroke can never overwrite a newer one.
    paint.ready=inpaintMaskPng(width,height,frame.rows).then(mask=>{paint.mask=mask;delete paint.ready;});
    return paint;
  }
  function restore(publish=false){
    const {count}=history[index];
    drawFrame(ctx,history[index]);
    control('Undo').disabled=index===0;
    control('Redo').disabled=index===history.length-1;
    control('Clear').disabled=!count;
    const percent=count*100/(width*height);
    const label=(count&&percent<.1?'< 0.1':percent.toFixed(1))+'%';
    if(inline){
      control('Coverage').textContent='直接涂抹 · 已涂 '+label;
      if(publish)onPaint(exportPaint());
    }else{
      done.disabled=!count;
      $('inpaintMaskCoverage').textContent=count?'已涂抹 '+label:'请先在画布上涂抹需要重绘的区域';
    }
  }
  function pushFrame(frame,publish){
    // 40 reversible changes use ~20 MiB at 2048², rather than 640 MiB of RGBA.
    const last=history[index];
    const changed=!last||last.count!==frame.count||frame.rows.some((v,i)=>v!==last.rows[i]);
    if(changed){
      history.splice(index+1,Infinity,frame);
      if(history.length>41)history.shift();
      index=history.length-1;
    }
    restore(changed&&publish);
  }
  function record(channel=3,invert=false,publish=true){
    const {data}=ctx.getImageData(0,0,width,height),rows=new Uint8Array(stride*height);
    let count=0;
    for(let y=0,i=channel;y<height;y++){
      const row=y*stride+1;
      for(let x=0;x<width;x++,i+=4){
        if((data[i]>=128)===invert)continue;
        rows[row+(x>>3)]|=128>>(x&7);
        count++;
      }
    }
    pushFrame({width,height,rows,count},publish);
  }
  if(!previous)record(3,false,false);
  else if(inline&&previous.width===width&&previous.height===height)pushFrame(previous,false);
  else{
    let bitmap=previous;
    if(inline){
      bitmap=document.createElement('canvas');
      bitmap.width=previous.width;bitmap.height=previous.height;
      drawFrame(bitmap.getContext('2d'),previous);
    }
    ctx.imageSmoothingEnabled=false;
    ctx.drawImage(bitmap,0,0,width,height);
    record(inline?3:0,false,false);
  }
  on(control('Undo'),'click',()=>{index--;restore(true);});
  on(control('Redo'),'click',()=>{index++;restore(true);});
  on(control('Invert'),'click',()=>record(3,true));
  on(control('Clear'),'click',()=>{ctx.clearRect(0,0,width,height);record();});

  const tools=['Brush','Rect','Eraser'];
  function selectTool(name){
    tool=name;
    for(const key of tools)control(key).setAttribute('aria-pressed',String(key===name));
    cursor.hidden=true;
    cursor.classList.toggle('eraser',name==='Eraser');
    size.disabled=name==='Rect';
  }
  function showMask(visible){
    hidden=!visible;
    canvas.style.opacity=hidden?0:opacity.valueAsNumber/100;
    if(!inline){
      $('inpaintOpacityValue').textContent=opacity.value+'%';
      toggle.textContent=hidden?'显示蒙版':'隐藏蒙版';
    }
    toggle.setAttribute('aria-pressed',String(hidden));
    cursor.hidden=true;
  }
  function showSize(){
    control(inline?'SizeValue':'BrushValue').textContent=size.value+' px';
    if(inline)zoom=canvas.getBoundingClientRect().width/width;
    cursor.style.width=cursor.style.height=(size.valueAsNumber*zoom)+'px';
  }
  selectTool(tool);
  for(const key of tools)on(control(key),'click',()=>selectTool(key));
  showMask(true);
  on(toggle,'click',()=>showMask(hidden));
  if(!inline)on(opacity,'input',()=>showMask(true));
  on(size,'input',showSize);
  on(inline?document:dialog,'keydown',event=>{
    if(inline){
      if(preciseReferenceInputBlocked(event)||!viewport.checkVisibility())return;
    }else event.stopPropagation();
    if(event.isComposing||event.altKey)return;
    const key=event.key.toLowerCase();
    if(!inline&&(key===' '||event.code==='Space')){
      event.preventDefault();
      if(!stroke){
        space=true;
        cursor.hidden=true;
        viewport.classList.add('pan-ready');
      }
      return;
    }
    if(stroke)return;
    if((event.ctrlKey||event.metaKey)&&['z','y'].includes(key)){
      event.preventDefault();
      control(key==='y'||event.shiftKey?'Redo':'Undo').click();
    }else if(!event.ctrlKey&&!event.metaKey&&key==='h'){
      event.preventDefault();
      if(!event.repeat)toggle.click();
    }else if(!event.ctrlKey&&!event.metaKey&&!size.disabled&&['[',']'].includes(key)){
      event.preventDefault();
      size.valueAsNumber+=key==='['?-4:4;
      showSize();
    }
  });
  function releaseSpace(){
    space=false;
    viewport.classList.remove('pan-ready');
    if(stroke?.pan&&stroke.button===0){
      viewport.classList.remove('panning');
      stroke=null;
    }
  }
  if(!inline){
    on(dialog,'keyup',event=>{if(event.key===' '||event.code==='Space')releaseSpace();});
    on(window,'blur',releaseSpace);
  }

  function point(event,rect){
    return {x:(event.clientX-rect.left)*width/rect.width,y:(event.clientY-rect.top)*height/rect.height};
  }
  function corner(event,rect){
    const p=point(event,rect);
    return {x:Math.max(0,Math.min(width,Math.round(p.x))),y:Math.max(0,Math.min(height,Math.round(p.y)))};
  }
  function move(event){
    if(stroke&&event.pointerId!==stroke.id)return;
    if(stroke?.pan){
      viewport.scrollLeft=stroke.x-event.clientX;
      viewport.scrollTop=stroke.y-event.clientY;
      return;
    }
    if(event.target!==canvas)return;
    const rect=canvas.getBoundingClientRect();
    if(inline&&zoom!==rect.width/width)showSize();
    cursor.hidden=space||hidden||tool==='Rect';
    cursor.style.left=(event.clientX-rect.left)+'px';
    cursor.style.top=(event.clientY-rect.top)+'px';
    if(!stroke)return;
    if(stroke.start){
      const a=stroke.start,b=corner(event,rect);
      const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y),w=Math.abs(a.x-b.x),h=Math.abs(a.y-b.y);
      stroke.box=[x,y,w,h];
      preview.hidden=!w||!h;
      Object.assign(preview.style,{left:x*100/width+'%',top:y*100/height+'%',width:w*100/width+'%',height:h*100/height+'%'});
      return;
    }
    ctx.beginPath();
    ctx.moveTo(stroke.last.x,stroke.last.y);
    for(const sample of event.getCoalescedEvents()){
      const p=point(sample,rect);
      ctx.lineTo(p.x,p.y);
    }
    stroke.last=point(event,rect);
    ctx.lineTo(stroke.last.x,stroke.last.y);
    ctx.stroke();
  }
  on(viewport,'pointerdown',event=>{
    if(stroke)return;
    const pan=!inline&&(event.button===1||(space&&event.button===0));
    if(!pan&&(event.target!==canvas||event.button!==0))return;
    event.preventDefault();
    if(inline)canvas.focus({preventScroll:true});
    if(event.isTrusted)event.target.setPointerCapture(event.pointerId);
    const id=event.pointerId;
    if(pan){
      stroke={id,pan,button:event.button,x:viewport.scrollLeft+event.clientX,y:viewport.scrollTop+event.clientY};
      cursor.hidden=true;
      viewport.classList.add('panning');
      return;
    }
    if(hidden)showMask(true);
    const rect=canvas.getBoundingClientRect();
    ctx.globalCompositeOperation=tool==='Eraser'?'destination-out':'source-over';
    ctx.fillStyle=ctx.strokeStyle='#ff1e8c';
    if(tool==='Rect'){
      stroke={id,start:corner(event,rect)};
      return;
    }
    const p=point(event,rect);
    stroke={id,last:p};
    ctx.lineCap=ctx.lineJoin='round';
    ctx.lineWidth=size.valueAsNumber;
    ctx.beginPath();ctx.arc(p.x,p.y,ctx.lineWidth/2,0,2*Math.PI);ctx.fill();
  });
  on(viewport,'pointermove',move);
  function finish(event){
    if(!stroke||event.pointerId!==stroke.id)return;
    if(event.type==='pointerup'){
      move(event);
      if(stroke.box)ctx.fillRect(...stroke.box);
      if(!stroke.pan)record();
    }else if(!stroke.pan)restore();
    stroke=null;
    viewport.classList.remove('panning');
    preview.hidden=true;
  }
  for(const type of ['pointerup','pointercancel','lostpointercapture'])on(viewport,type,finish);
  on(canvas,'pointerleave',()=>{cursor.hidden=true;});

  if(inline){
    showSize();
    return {
      apply:frame=>{pushFrame(frame,false);showMask(true);},
      exportPaint,
      destroy(){
        lifetime.abort();
        preview.hidden=cursor.hidden=true;
        canvas.width=canvas.height=0;
      }
    };
  }
  function setZoom(next,event){
    fitting=next===null;
    const box=viewport.getBoundingClientRect();
    const fit=Math.min(box.width/width,box.height/height);
    const before=stage.getBoundingClientRect();
    const x=event?event.clientX:box.left+box.width/2,y=event?event.clientY:box.top+box.height/2;
    zoom=fitting?fit:Math.max(Math.min(fit,.25),Math.min(Math.max(fit,8),next));
    stage.style.width=width*zoom+'px';
    stage.style.height=height*zoom+'px';
    $('inpaintZoom').textContent=Math.round(zoom*100)+'%';
    cursor.hidden=true;
    showSize();
    if(!fitting){
      const after=stage.getBoundingClientRect();
      viewport.scrollLeft+=after.left+(x-before.left)*after.width/before.width-x;
      viewport.scrollTop+=after.top+(y-before.top)*after.height/before.height-y;
    }
  }
  on($('inpaintFit'),'click',()=>setZoom(null));
  on($('inpaintZoomIn'),'click',()=>setZoom(zoom*1.25));
  on($('inpaintZoomOut'),'click',()=>setZoom(zoom/1.25));
  on(viewport,'wheel',event=>{
    event.preventDefault();
    if(!stroke)setZoom(event.deltaY<0?zoom*1.15:zoom/1.15,event);
  });
  const resize=new ResizeObserver(()=>{if(fitting)setZoom(null);});
  $('inpaintMaskDimensions').textContent=width+' × '+height;
  const notice=$('toast');
  dialog.append(notice);
  dialog.showModal();
  setZoom(null);
  resize.observe(viewport);
  // Commit on the button event. The native close event is deferred to a
  // rendering frame, which can be suspended when a window loses visibility.
  return new Promise(resolve=>{
    on($('inpaintCancel'),'click',()=>resolve(false));
    on(done,'click',()=>resolve(true));
    on(dialog,'cancel',()=>resolve(false));
    on(dialog,'close',()=>{if(!dialog.open)resolve(false);});
  }).then(confirmed=>{
    lifetime.abort();
    resize.disconnect();
    viewport.classList.remove('pan-ready','panning');
    preview.hidden=true;
    dialog.close();
    document.body.append(notice);
    $('inpaintMaskSource').removeAttribute('src');
    const paint=confirmed?exportPaint():null;
    canvas.width=canvas.height=0;
    return paint;
  });
}

let stageInpaint;
function syncStageInpaint(state){
  const layer=$('stageInpaintLayer'),base=$('stageInpaintBase');
  const source=state?.mode==='infill'&&state.source;
  const {width,height}=draft;
  if(source&&stageInpaint?.source===source&&stageInpaint.width===width&&stageInpaint.height===height)return;
  if(stageInpaint){
    stageInpaint.editor.destroy();
    stageInpaint=null;
  }
  layer.hidden=$('stageInpaintBar').hidden=!source;
  $('mainImage').draggable=!source&&!!selected&&!selected.missing;
  if(!source){
    base.removeAttribute('src');
    return;
  }
  base.src=source.src;
  layer.style.setProperty('--mask-aspect',width/height);
  const frame=state.paint?.frame;
  const editor=createInpaintEditor(width,height,frame,paint=>{
    state.paint=paint;
    syncImageEdit();
  });
  stageInpaint={source,width,height,editor};
  if(frame&&(frame.width!==width||frame.height!==height))state.paint=editor.exportPaint();
}

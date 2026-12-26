'use strict';

// Geometry lives in page units. The editor overlays and the PNG share the same transform.
const openMangaStudio=(()=>{
  const dialog=$('mangaStudioDialog'),page=$('mangaPage'),canvas=$('mangaCanvas');
  const list=$('mangaSlotList'),status=$('mangaStatus'),input=$('mangaBubbleText');
  const source=$('mangaSource'),folder=$('mangaFolder'),highlight=$('mangaHighlight');
  const WIDTH=1600,home={zoom:1,panX:0,panY:0};
  const templates={
    strip4:['四格竖漫',1,4,.68],
    grid2x2:['四格方页',2,2,1],
    cinema3:['电影三格',1,3,.43],
    webtoon:['长条漫',1,1,1],
    manga_top:['上大下双',2,2,1.3],
    manga_side:['左大右双',2,2,1.3],
    grid2x3:['六格漫画',2,3,1],
    grid3x3:['九宫格',3,3,1]
  };
  const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
  let slots=[],library=[],template,active,boxes,height,bubbles=[],current,drag;

  function layout(){
    const margin=+$('mangaMargin').value,gap=+$('mangaGap').value;
    const [,cols,rows,ratio]=templates[template],inner=WIDTH-2*margin;
    const w=(inner-gap*(cols-1))/cols,h=Math.round(w*ratio);
    let y=margin;
    boxes=[];
    const frame=(x,top,w,h)=>boxes.push({x:margin+x,y:y+top,w,h});
    // Repeat the chosen page for long series instead of losing the overflow frames.
    while(boxes.length<slots.length){
      if(template==='webtoon'){
        const image=slots[boxes.length].photo;
        const tall=image?Math.round(w*image.naturalHeight/image.naturalWidth):w;
        frame(0,0,w,Math.max(tall,1));y+=Math.max(tall,1)+gap;
        continue;
      }
      if(template==='manga_top'){
        frame(0,0,inner,h);frame(0,h+gap,w,h);frame(w+gap,h+gap,w,h);
      }else if(template==='manga_side'){
        const wide=Math.round(inner*.6),right=inner-wide-gap;
        frame(0,0,wide,2*h+gap);frame(wide+gap,0,right,h);frame(wide+gap,h+gap,right,h);
      }else{
        for(let row=0;row<rows;row++)for(let col=0;col<cols;col++)frame(col*(w+gap),row*(h+gap),w,h);
      }
      y+=rows*(h+gap);
    }
    height=Math.ceil(y-gap+margin);
    // Stay within both the browser's canvas edge limit and save_composed_image's pixel limit.
    const scale=Math.min(1,32760/height,Math.sqrt(40000000/(WIDTH*height)));
    const outW=Math.floor(WIDTH*scale),outH=Math.floor(height*scale);
    if(canvas.width!==outW)canvas.width=outW;
    if(canvas.height!==outH)canvas.height=outH;
    canvas.getContext('2d').setTransform(outW/WIDTH,0,0,outH/height,0,0);
  }

  function drawCell({x,y,w,h},index){
    const context=canvas.getContext('2d'),slot=slots[index];
    const line=Math.min(+$('mangaBorder').value,w/2,h/2);
    context.save();
    context.beginPath();context.rect(x,y,w,h);context.clip();
    context.fillStyle=$('mangaPaper').value;context.fillRect(x,y,w,h);
    if(slot?.photo){
      const {photo,zoom}=slot;
      // Start at contain, including the ink width: a new page never crops a face.
      const scale=Math.min((w-2*line)/photo.naturalWidth,(h-2*line)/photo.naturalHeight)*zoom;
      const iw=photo.naturalWidth*scale,ih=photo.naturalHeight*scale;
      const boundX=Math.max(.25,(iw/w-1)/2),boundY=Math.max(.25,(ih/h-1)/2);
      slot.panX=clamp(slot.panX,-boundX,boundX);slot.panY=clamp(slot.panY,-boundY,boundY);
      context.drawImage(photo,x+(w-iw)/2+w*slot.panX,y+(h-ih)/2+h*slot.panY,iw,ih);
    }
    if(line){
      context.strokeStyle='#000';context.lineWidth=line;
      context.strokeRect(x+line/2,y+line/2,w-line,h-line);
    }
    context.restore();
  }

  function position(node,{x,y,w,h}){
    Object.assign(node.style,{left:x/WIDTH*100+'%',top:y/height*100+'%',width:w/WIDTH*100+'%',height:h/height*100+'%'});
  }

  function select(index,reveal=false){
    active=index;
    for(const row of list.children)row.toggleAttribute('data-active',+row.dataset.slot===index);
    highlight.hidden=index<0;
    if(index<0)return;
    position(highlight,boxes[index]);
    if(reveal){
      highlight.scrollIntoView({block:'nearest'});
      list.children[index].scrollIntoView({block:'nearest'});
    }
  }

  function updateStatus(){
    const failed=slots.find(slot=>slot.error),ready=slots.filter(slot=>slot.photo).length;
    status.classList.toggle('error',!!failed);
    status.textContent=failed?'请移除无法读取的分镜：'+failed.title+' · '+failed.error:
      ready<slots.length?`正在读取原图 ${ready} / ${slots.length}`:ready?`${canvas.width} × ${canvas.height} px · PNG`:'请先加图';
    status.title=status.textContent;
    $('mangaExport').disabled=$('mangaSave').disabled=!ready||ready!==slots.length;
  }

  function render(){
    page.hidden=!slots.length;
    $('mangaEmpty').hidden=!!slots.length;
    for(const id of ['mangaAddEllipse','mangaAddRect','mangaAddBurst'])$(id).disabled=!slots.length;
    if(slots.length){
      layout();
      const ctx=canvas.getContext('2d');
      ctx.fillStyle=$('mangaPaper').value;ctx.fillRect(0,0,WIDTH,height);
      boxes.forEach(drawCell);
      for(const bubble of bubbles)placeBubble(bubble);
    }
    select(active);
    updateStatus();
  }

  function chooseTemplate(name){
    template=name;
    for(const button of $('mangaTemplateGrid').children)
      button.setAttribute('aria-pressed',String(button.dataset.template===name));
    render();
  }
  for(const [id,[title,cols,rows]] of Object.entries(templates)){
    const button=document.createElement('button');
    button.dataset.template=id;
    button.innerHTML=`<span aria-hidden="true" style="grid-template-columns:repeat(${cols},1fr);grid-template-rows:repeat(${rows},1fr)">${'<i></i>'.repeat(id.startsWith('manga_')?3:cols*rows)}</span>${title}`;
    button.onclick=()=>chooseTemplate(id);
    $('mangaTemplateGrid').append(button);
  }
  for(const id of ['mangaPaper','mangaMargin','mangaGap','mangaBorder'])$(id).oninput=render;

  function renderList(){
    $('mangaCount').textContent=slots.length+' 格';
    list.replaceChildren(...slots.map((slot,i)=>{
      const row=document.createElement('div');
      row.dataset.slot=i;
      row.innerHTML=`<button data-focus="${i}" title="拖动调整分镜顺序"><img alt="" draggable="false"><span>${i+1} · ${escapeHTML(slot.title)}</span></button>
        <button data-up="${i}" title="上移" ${i===0?'disabled':''}>↑</button>
        <button data-down="${i}" title="下移" ${i===slots.length-1?'disabled':''}>↓</button>
        <button data-remove="${i}" title="移除本格">×</button>`;
      row.title=slot.title;
      row.classList.toggle('error',!!slot.error);
      if(slot.thumb)row.querySelector('img').src=slot.thumb;
      return row;
    }));
  }
  function moveSlot(from,to){
    slots.splice(to,0,slots.splice(from,1)[0]);
    active=to;
    renderList();render();select(active,true);
  }
  let reorder;
  list.onpointerdown=event=>{
    const handle=event.target.closest('[data-focus]');
    if(!handle||event.button!==0||!event.isPrimary)return;
    reorder={id:event.pointerId,from:+handle.dataset.focus};
    if(event.isTrusted)handle.setPointerCapture(event.pointerId);
  };
  list.onpointermove=event=>{
    if(reorder?.id!==event.pointerId)return;
    const row=document.elementFromPoint(event.clientX,event.clientY)?.closest('#mangaSlotList [data-slot]');
    if(row===reorder.target)return;
    reorder.target?.classList.remove('manga-drop');
    reorder.target=row;
    if(row&&+row.dataset.slot!==reorder.from){
      row.classList.add('manga-drop');
      row.scrollIntoView({block:'nearest'});
    }
  };
  list.onpointerup=list.onpointercancel=list.onlostpointercapture=event=>{
    if(reorder?.id!==event.pointerId)return;
    const {from,target}=reorder;
    reorder=null;
    target?.classList.remove('manga-drop');
    if(event.type==='pointerup'&&target&&+target.dataset.slot!==from)moveSlot(from,+target.dataset.slot);
  };
  list.onclick=event=>{
    const row=event.target.closest('[data-slot]');
    if(!row)return;
    const i=+row.dataset.slot,action=event.target.dataset;
    if('remove' in action){
      slots.splice(i,1);
      active=Math.min(i,slots.length-1);
      if(!slots.length)clearBubbles();
    }else if('up' in action||'down' in action){
      return moveSlot(i,i+('up' in action?-1:1));
    }else return select(i,true);
    renderList();render();select(active,true);
  };

  async function append(items){
    const target=slots,added=items.map(item=>({id:item.id,title:item.title,thumb:item.thumb,...home}));
    active=items.length?slots.length:-1;
    slots.push(...added);renderList();render();
    if(active>0)select(active,true);
    // Read in small batches; a retired dialog must not enqueue the rest of a long run.
    for(let i=0;i<added.length;i+=3){
      await Promise.all(added.slice(i,i+3).map(async(slot,j)=>{
        if(!slots.includes(slot))return;
        const photo=new Image();
        try{
          const row=items[i+j].image?items[i+j]:await api.image(slot.id);
          if(row.missing)throw Error('原图缺失');
          photo.src=row.image;
          await photo.decode();
        }catch(error){
          slot.error=error.message;
          return;
        }
        slot.photo=photo;
        if(!slot.thumb){
          const thumb=document.createElement('canvas');
          thumb.width=thumb.height=84;
          const ratio=84/Math.min(photo.naturalWidth,photo.naturalHeight);
          const w=photo.naturalWidth*ratio,h=photo.naturalHeight*ratio;
          thumb.getContext('2d').drawImage(photo,(84-w)/2,(84-h)/2,w,h);
          slot.thumb=thumb.toDataURL();
        }
      }));
      if(slots!==target||!dialog.open)return;
      updateStatus();
    }
    renderList();render();
  }
  $('mangaAppend').onclick=()=>append([library[source.selectedIndex]]);

  // A bubble is its own transparent canvas. Preview and PNG use the same glyphs and outline.
  function placeBubble(bubble){
    const {node}=bubble,scale=Math.min(1,WIDTH/node.width,height/node.height);
    const w=node.width*scale,h=node.height*scale;
    const x=clamp(bubble.x*WIDTH-w/2,0,WIDTH-w),y=clamp(bubble.y*height-h/2,0,height-h);
    bubble.rect={x,y,w,h};
    position(node,bubble.rect);
  }
  function drawBubble(bubble){
    const {node,kind,text,size,tail,vertical}=bubble;
    const ctx=node.getContext('2d'),font=`600 ${size}px "Microsoft YaHei","Yu Gothic",sans-serif`;
    ctx.font=font;
    const lines=[];
    let length=0;
    for(const paragraph of text.split('\n')){
      let line='',width=0;
      for(const char of paragraph){
        const advance=vertical?size*1.15:ctx.measureText(char).width;
        if(width+advance>680){lines.push(line);width=0;line='';}
        line+=char;width+=advance;length=Math.max(length,width);
      }
      lines.push(line);
    }
    const spacing=size*1.32,depth=lines.length*spacing;
    const pad=kind==='rect'?1.06:kind==='ellipse'?1.48:1.82;
    const w=Math.max(size*3.6,(vertical?depth:length)*pad+size),h=Math.max(size*2.3,(vertical?length:depth)*pad+size);
    const tip=tail==='none'?0:size*1.25,top=tail[0]==='t',right=tail[1]==='r';
    const scale=Math.min(1,(WIDTH-16)/w,1600/(h+tip));
    node.width=Math.ceil(w*scale)+12;node.height=Math.ceil((h+tip)*scale)+12;
    ctx.translate(node.width/2,node.height/2+(top?1:-1)*tip*scale/2);ctx.scale(scale,scale);
    ctx.fillStyle='#fff';ctx.strokeStyle='#101010';ctx.lineWidth=5;ctx.lineJoin='round';
    if(tip){
      const dx=right?1:-1,dy=top?-1:1;
      ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(dx*w*.36,dy*(h/2+tip));ctx.lineTo(dx*w*.32,0);
      ctx.fill();ctx.stroke();
    }
    ctx.beginPath();
    if(kind==='ellipse')ctx.ellipse(0,0,w/2,h/2,0,0,2*Math.PI);
    if(kind==='rect')ctx.rect(-w/2,-h/2,w,h);
    if(kind==='burst'){
      for(let i=0;i<44;i++){
        const a=i*Math.PI/22,r=i%2 ? .43 : .5;
        ctx.lineTo(w*r*Math.cos(a),h*r*Math.sin(a));
      }
      ctx.closePath();
    }
    ctx.fill();ctx.stroke();
    ctx.fillStyle='#101010';ctx.font=font;ctx.textAlign='center';ctx.textBaseline='middle';
    lines.forEach((line,i)=>{
      const offset=(i-(lines.length-1)/2)*spacing;
      if(vertical){
        const chars=Array.from(line);
        chars.forEach((char,j)=>ctx.fillText(char,-offset,(j-(chars.length-1)/2)*size*1.15));
      }else ctx.fillText(line,0,offset);
    });
    node.setAttribute('aria-label',text||'空白气泡');
    placeBubble(bubble);
  }

  function selectBubble(bubble){
    current?.node.classList.remove('manga-selected');
    current=bubble;
    input.disabled=$('mangaRemoveBubble').disabled=!bubble;
    input.value=bubble?bubble.text:'';
    if(!bubble)return;
    bubble.node.classList.add('manga-selected');
    $('mangaDirection').value=bubble.vertical?'vertical':'horizontal';
    $('mangaTail').value=bubble.tail;
    $('mangaFont').value=bubble.size;
  }
  function clearBubbles(){
    selectBubble(null);
    for(const bubble of bubbles)bubble.node.remove();
    bubbles=[];
  }
  function editBubble(){
    if(!current)return;
    Object.assign(current,{text:input.value,size:+$('mangaFont').value,vertical:$('mangaDirection').value==='vertical',tail:$('mangaTail').value});
    drawBubble(current);
  }
  for(const id of ['mangaBubbleText','mangaFont','mangaDirection','mangaTail'])$(id).oninput=editBubble;
  for(const [button,kind,words] of [['Ellipse','ellipse','你好！'],['Rect','rect','这一天……'],['Burst','burst','等等！']]){
    $('mangaAdd'+button).onclick=()=>{
      const node=document.createElement('canvas'),box=boxes[active];
      node.className='manga-bubble';node.title='拖动定位 · 双击改词';
      const bubble={node,kind,text:DeskI18n.translate(words),size:+$('mangaFont').value,vertical:$('mangaDirection').value==='vertical',
        tail:kind==='rect'?'none':'bl',x:(box.x+box.w*(bubbles.length%2 ? .7 : .3))/WIDTH,y:(box.y+box.h*.23)/height};
      page.append(node);bubbles.push(bubble);drawBubble(bubble);selectBubble(bubble);
      node.scrollIntoView({block:'nearest'});input.select();
    };
  }
  $('mangaRemoveBubble').onclick=()=>{
    current.node.remove();bubbles.splice(bubbles.indexOf(current),1);selectBubble(null);
  };

  function point(event){
    const rect=canvas.getBoundingClientRect();
    return {x:(event.clientX-rect.left)/rect.width*WIDTH,y:(event.clientY-rect.top)/rect.height*height};
  }
  const hit=({x,y})=>boxes.findIndex((box,i)=>i<slots.length&&x>=box.x&&x<=box.x+box.w&&y>=box.y&&y<=box.y+box.h);
  page.onpointerdown=event=>{
    if(event.button!==0)return;
    const start=point(event),bubble=bubbles.find(b=>b.node===event.target);
    selectBubble(bubble);
    if(bubble){
      const {x,y,w,h}=bubble.rect;
      drag={start,bubble,x:x+w/2,y:y+h/2};
    }else{
      const i=hit(start);
      if(i<0)return;
      select(i);
      list.children[i].scrollIntoView({block:'nearest'});
      drag={start,slot:slots[i],box:boxes[i],panX:slots[i].panX,panY:slots[i].panY};
    }
    drag.id=event.pointerId;
    if(event.isTrusted)event.target.setPointerCapture(event.pointerId);
  };
  page.onpointermove=event=>{
    if(!drag||drag.id!==event.pointerId)return;
    const {x,y}=point(event),dx=x-drag.start.x,dy=y-drag.start.y;
    if(drag.bubble){
      drag.bubble.x=(drag.x+dx)/WIDTH;drag.bubble.y=(drag.y+dy)/height;
      placeBubble(drag.bubble);
    }else{
      drag.slot.panX=drag.panX+dx/drag.box.w;drag.slot.panY=drag.panY+dy/drag.box.h;
      drawCell(drag.box,active);
    }
  };
  page.onpointerup=page.onpointercancel=page.onlostpointercapture=()=>{drag=null;};
  page.onwheel=event=>{
    const p=point(event),i=hit(p);
    if(i<0||!slots[i].photo)return;
    event.preventDefault();
    const box=boxes[i],slot=slots[i],zoom=clamp(slot.zoom*(event.deltaY<0?1.12:1/1.12),1,8);
    const x=(p.x-box.x)/box.w-.5,y=(p.y-box.y)/box.h-.5;
    slot.panX=x+(slot.panX-x)*zoom/slot.zoom;slot.panY=y+(slot.panY-y)*zoom/slot.zoom;
    slot.zoom=zoom;
    select(i);drawCell(box,i);
  };
  page.ondblclick=event=>{
    const bubble=bubbles.find(b=>b.node===event.target);
    if(bubble){selectBubble(bubble);input.focus();input.select();return;}
    const i=hit(point(event));
    if(i>=0){Object.assign(slots[i],home);select(i);drawCell(boxes[i],i);}
  };

  function compose(){
    if(!bubbles.length)return canvas;
    const result=document.createElement('canvas');
    result.width=canvas.width;result.height=canvas.height;
    const ctx=result.getContext('2d');
    ctx.drawImage(canvas,0,0);
    ctx.setTransform(canvas.getContext('2d').getTransform());
    for(const {node,rect:{x,y,w,h}} of bubbles)ctx.drawImage(node,x,y,w,h);
    return result;
  }
  $('mangaExport').onclick=()=>{
    compose().toBlob(blob=>{
      if(!blob){status.textContent='PNG 编码失败，请减少分镜数量后重试';return;}
      const link=document.createElement('a');
      link.download=DeskI18n.translate('漫画拼页')+'.png';link.href=URL.createObjectURL(blob);
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    },'image/png');
  };
  $('mangaSave').onclick=async()=>{
    if($('mangaSave').disabled)return;
    dialog.inert=true;
    status.textContent='正在存入图库…';
    let saved;
    try{
      saved=await api.save_composed_image(compose().toDataURL('image/png'),DeskI18n.translate('漫画拼页'),folder.value);
    }catch(error){
      status.classList.add('error');
      status.textContent='未能入库：'+error.message;
      return;
    }finally{dialog.inert=false;}
    dialog.close();$('galleryTheaterDialog').close();
    if(batchSelecting)cancelGallerySelection();
    galleryCharacter=galleryLineage=null;favoriteOnly=false;
    $('imageSearch').value='';$('favoriteFilter').textContent='☆';
    try{
      await revealImage(saved.id);
      toast('漫画拼页已存入图库 · '+(saved.folder||'未分类'));
    }catch(error){toast('漫画已入库，刷新失败：'+error.message,true);}
  };
  $('mangaClose').onclick=()=>dialog.close();
  dialog.oncancel=event=>{if(dialog.inert)event.preventDefault();};
  dialog.onkeydown=event=>{
    if(event.ctrlKey&&event.key.toLowerCase()==='s'){event.preventDefault();event.stopPropagation();}
  };
  function reset(){
    slots=[];library=[];drag=reorder=null;
    canvas.width=canvas.height=0;
    source.replaceChildren();folder.replaceChildren();list.replaceChildren();
    clearBubbles();
  }
  dialog.onclose=()=>{if(!dialog.open)reset();};
  return async function openMangaStudio(items){
    reset();
    library=($('galleryTheaterDialog').open?theater.visible:galleryDisplayImages()).filter(item=>!item.missing);
    const options=document.createDocumentFragment();
    library.forEach((item,i)=>options.append(new Option(`${i+1} · ${item.title}`,item.id)));
    source.append(options);
    const taken=new Set(items.map(item=>item.id));
    const next=library.findIndex(item=>!taken.has(item.id));
    if(next>=0)source.selectedIndex=next;
    $('mangaAppend').disabled=source.disabled=!library.length;
    folder.append(new Option('未分类',''),...folders.filter(f=>f.name).map(f=>new Option(f.name,f.name)));
    dialog.showModal();
    $('mangaViewport').scrollTop=0;
    active=-1;
    chooseTemplate(items.length===3?'manga_top':items.length<3?'webtoon':items.length>4?'grid3x3':'grid2x2');
    await append(items);
  };
})();

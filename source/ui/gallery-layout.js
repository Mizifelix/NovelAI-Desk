'use strict';
async function bindGalleryLayout(){
  const viewer=document.querySelector('.viewer'),gallery=$('gallery');
  const section=document.createElement('section');section.id='gallerySection';section.className='gallery-section';section.setAttribute('aria-label','图库选择');
  for(const node of [document.querySelector('.gallery-heading'),document.querySelector('.folder-controls'),document.querySelector('.gallery-selection-heading'),$('batchBar'),gallery])section.append(node);
  const divider=document.createElement('div');divider.id='galleryDivider';divider.className='gallery-divider';divider.tabIndex=0;
  divider.setAttribute('role','separator');divider.setAttribute('aria-orientation','horizontal');divider.setAttribute('aria-label','调整预览与图库高度');divider.title='上下拖动调整预览与图库空间 · 方向键微调 · 双击恢复';
  viewer.append(divider,section);
  const label=document.createElement('label');label.className='gallery-size-control';label.append('缩略图');
  const size=document.createElement('input');size.id='galleryThumbSize';size.type='range';size.min='64';size.max='160';size.step='4';size.setAttribute('aria-label','图库缩略图大小');label.append(size);
  const heading=document.querySelector('.gallery-selection-heading');heading.title=heading.querySelector('span').title;heading.prepend(label);
  const settings=await api.gallery_view();let saving=Promise.resolve(),drag=null;
  const save=()=>{const snapshot={...settings},write=()=>api.save_gallery_view(snapshot);saving=saving.then(write,write);return saving;};
  const render=()=>{
    const height=Math.max(220,Math.round(viewer.clientHeight*settings.height));
    for(const [key,value] of [['--gallery-pane-height',height+'px'],['--gallery-thumb-size',settings.thumb_size+'px']]){
      if(viewer.style.getPropertyValue(key)!==value)viewer.style.setProperty(key,value);
    }
    size.value=String(settings.thumb_size);size.title=settings.thumb_size+' px';
    divider.setAttribute('aria-valuemin','18');divider.setAttribute('aria-valuemax','65');divider.setAttribute('aria-valuenow',String(Math.round(settings.height*100)));
  };
  const resize=pixels=>{settings.height=Math.max(0.18,Math.min(0.65,pixels/viewer.clientHeight));render();};
  divider.onpointerdown=event=>{if(event.button!==0)return;drag={y:event.clientY,height:section.clientHeight,ratio:settings.height};divider.setPointerCapture(event.pointerId);document.body.classList.add('gallery-resizing');event.preventDefault();};
  divider.onpointermove=event=>{if(drag)resize(drag.height+drag.y-event.clientY);};
  divider.onpointerup=event=>{if(!drag)return;drag=null;divider.releasePointerCapture(event.pointerId);document.body.classList.remove('gallery-resizing');return save();};
  divider.onpointercancel=()=>{if(!drag)return;settings.height=drag.ratio;drag=null;document.body.classList.remove('gallery-resizing');render();};
  divider.onkeydown=event=>{if(!['ArrowUp','ArrowDown','Home'].includes(event.key))return;event.preventDefault();if(event.key==='Home'){settings.height=0.4;render();}else resize(section.clientHeight+(event.key==='ArrowUp'?16:-16));return save();};
  divider.ondblclick=()=>{settings.height=0.4;render();return save();};
  size.oninput=()=>{settings.thumb_size=Number(size.value);render();};size.onchange=save;
  let resizeFrame=0;
  new ResizeObserver(()=>{if(!resizeFrame)resizeFrame=requestAnimationFrame(()=>{resizeFrame=0;render();});}).observe(viewer);render();
}

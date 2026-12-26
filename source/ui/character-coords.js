'use strict';

const coordColumns='ABCDE', coordAxis=[.1,.3,.5,.7,.9];
function gridCenter(cell) {
  return {x:coordAxis[coordColumns.indexOf(cell[0])],y:coordAxis[Number(cell[1])-1]};
}
function gridCell({x,y}) {
  // Only snap for display. Coordinates on a boundary use the right/lower cell.
  return coordColumns[Math.min(4,Math.floor(x*5))]+(1+Math.min(4,Math.floor(y*5)));
}
function displayCenters(owner) {
  return owner.centers?.length ? owner.centers : [gridCenter('C3')];
}
function syncCharacterCoordsStage() {
  const preview=$('characterCoordsPreview'),hidden=$('characterCoordsPanel').hidden;
  preview.hidden=hidden||!$('characterCoordsShowPreview').checked||!selected?.image||selected.missing;
  if(preview.hidden)preview.removeAttribute('src');
  else if(preview.getAttribute('src')!==selected.image)preview.src=selected.image;
  if(hidden)return;
  const stage=$('characterCoordsStage');
  stage.style.aspectRatio=draft.width+' / '+draft.height;
  stage.style.setProperty('--frame-ratio',draft.width/draft.height);
}
function renderCoordPins() {
  const stage=$('characterCoordsStage'),stack=new Map();
  // Keep the button that holds pointer capture mounted throughout a drag.
  while(stage.childElementCount>draft.characters.length+1)stage.lastElementChild.remove();
  draft.characters.forEach((owner,index)=>{
    let pin=stage.children[index+1];
    if(!pin){
      pin=document.createElement('button');
      pin.type='button';pin.dataset.coordPin=index;
      pin.style.setProperty('--pin-color','hsl('+(208+index*137.5)+' 68% 43%)');
      pin.append(document.createElement('span'));stage.append(pin);
    }
    const {x,y}=displayCenters(owner)[0],key=x+','+y,layer=stack.get(key)||0;
    stack.set(key,layer+1);
    pin.style.left=x*100+'%';pin.style.top=y*100+'%';
    pin.style.setProperty('--label-shift',(y>.5?-1:1)*(layer%2?-1:1)*(21+20*Math.floor(layer/2))+'px');
    pin.classList.toggle('near-left',x<.2);
    pin.classList.toggle('near-right',x>.8);
    pin.setAttribute('aria-pressed',String(index===activeCharacter));
    const label=(index+1)+' · '+owner.name;
    if(pin.title!==label)pin.title=pin.firstChild.textContent=label;
  });
}
function renderCharacterCoords() {
  const toggle=$('characterCoordsToggle'),panel=$('characterCoordsPanel');
  const manual=!!draft.use_coords,active=draft.characters[activeCharacter];
  const positions=draft.characters.map(c=>displayCenters(c).map(gridCell).join('/'));
  const count=positions.length,summary=count+'人 ('+positions.join(', ')+')';
  // Keep the active cell legible for a crowd or a group with overlapping/multi-point roles.
  const compact=manual&&(count>4||count===4&&(new Set(positions).size<count||positions.some(p=>p.includes('/'))));
  const label=active?gridCell(displayCenters(active)[0]):'手动 5×5';
  toggle.textContent='站位：'+(!manual?'AI 自动':count>1&&!compact?summary:label);
  if(compact)toggle.dataset.crowd=count+'人';
  else delete toggle.dataset.crowd;
  toggle.title=manual&&count>1?'站位：'+summary:toggle.textContent;
  toggle.setAttribute('aria-label',toggle.title);
  toggle.classList.toggle('manual',manual);
  if(panel.hidden)return;
  renderCoordPins();
  for(const button of panel.querySelectorAll('[data-coords-mode]'))
    button.setAttribute('aria-pressed',String((button.dataset.coordsMode==='manual')===manual));
  const cells=$('characterCoordsGrid').querySelectorAll('[data-cell]');
  const occupants=new Map(Array.from(cells,cell=>[cell.dataset.cell,[]]));
  let detail='点击格子为角色 1 指定站位';
  draft.characters.forEach((owner,index)=>{
    const points=displayCenters(owner);
    for(const key of new Set(points.map(gridCell)))occupants.get(key).push(index);
    if(index===activeCharacter){
      const coordinate=value=>Number(value.toFixed(2))===value?value.toFixed(2):value;
      const locations=points.map(point=>{
        const key=gridCell(point),center=gridCenter(key);
        return point.x===center.x&&point.y===center.y?key:'≈ '+key+' ('+coordinate(point.x)+', '+coordinate(point.y)+')';
      });
      detail=(index+1)+' · '+owner.name+'　'+locations.join(' / ');
    }
  });
  for(const cell of cells){
    const indices=occupants.get(cell.dataset.cell);
    cell.setAttribute('aria-pressed',String(indices.includes(activeCharacter)));
    cell.title=cell.dataset.cell+indices.map(i=>' · '+(i+1)+' '+draft.characters[i].name).join('');
    cell.setAttribute('aria-label',cell.title);
    cell.replaceChildren(...indices.map(i=>{
      const badge=document.createElement('span');
      badge.textContent=String(i+1);
      badge.classList.toggle('current',i===activeCharacter);
      return badge;
    }));
  }
  $('characterCoordsReadout').textContent=detail+(active&&!manual?' · 自动模式下不指定站位':'');
}

function bindCoordStage() {
  const stage=$('characterCoordsStage');
  $('characterCoordsShowPreview').onchange=syncCharacterCoordsStage;
  let drag=null;
  function activate(pin) {
    const index=Number(pin.dataset.coordPin),changed=index!==activeCharacter;
    activeCharacter=index;
    if(!draft.use_coords){draft.use_coords=true;persist(false);}
    if(changed)renderCharacters();
    else renderCharacterCoords();
  }
  function place(event) {
    const rect=stage.getBoundingClientRect();
    const axis=t=>Math.max(.02,Math.min(.98,t));
    const x=axis((event.clientX-rect.left)/rect.width),y=axis((event.clientY-rect.top)/rect.height);
    const point=event.shiftKey?{x:Math.round(x*100)/100,y:Math.round(y*100)/100}:gridCenter(gridCell({x,y}));
    const empty=!draft.characters.length,owner=character(),current=displayCenters(owner)[0];
    if(!empty&&draft.use_coords&&point.x===current.x&&point.y===current.y)return;
    owner.centers=[point];
    draft.use_coords=true;
    if(empty)renderCharacters();
    else renderCharacterCoords();
    persist(false);
  }
  stage.onpointerdown=event=>{
    const pin=event.target.closest('[data-coord-pin]');
    if(!pin||event.button!==0||drag)return;
    event.preventDefault();
    if(event.isTrusted)pin.setPointerCapture(event.pointerId);
    activate(pin);
    drag={id:event.pointerId,owner:draft.characters[activeCharacter]};
  };
  stage.onpointermove=event=>{
    if(drag?.id===event.pointerId&&drag.owner===draft.characters[activeCharacter])place(event);
  };
  stage.onpointerup=stage.onpointercancel=stage.onlostpointercapture=event=>{
    if(drag?.id===event.pointerId)drag=null;
  };
  stage.onclick=event=>{
    const pin=event.target.closest('[data-coord-pin]');
    if(!pin)place(event);
    else if(!event.detail)activate(pin);
  };
}
function bindCharacterCoords() {
  const toggle=$('characterCoordsToggle'),panel=$('characterCoordsPanel');
  const grid=$('characterCoordsGrid');
  bindCoordStage();
  grid.innerHTML='<span></span>'+Array.from(coordColumns,col=>'<span>'+col+'</span>').join('')+
    coordAxis.map((_,row)=>'<span>'+(row+1)+'</span>'+Array.from(coordColumns,col=>
      '<button type="button" data-cell="'+col+(row+1)+'"></button>').join('')).join('');
  toggle.onclick=()=>{
    panel.hidden=!panel.hidden;
    toggle.setAttribute('aria-expanded',String(!panel.hidden));
    syncCharacterCoordsStage();
    renderCharacterCoords();
  };
  panel.onclick=event=>{
    const button=event.target.closest('button');
    if(!button||button.hasAttribute('data-coord-pin'))return;
    const {coordsMode,cell,layout}=button.dataset;
    const empty=!draft.characters.length;
    if(coordsMode){
      draft.use_coords=coordsMode==='manual';
    }else{
      const owner=character();
      if(cell||layout==='C3')owner.centers=[gridCenter(cell||layout)];
      else layout.split(' ').forEach((key,i)=>{
        if(i<draft.characters.length)draft.characters[i].centers=[gridCenter(key)];
      });
      draft.use_coords=true;
    }
    if(empty&&draft.characters.length)renderCharacters();
    else renderCharacterCoords();
    persist(false);
  };
}

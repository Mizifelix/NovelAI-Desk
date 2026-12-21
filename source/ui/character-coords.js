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
function renderCharacterCoords() {
  const toggle=$('characterCoordsToggle'),panel=$('characterCoordsPanel');
  const manual=!!draft.use_coords,active=draft.characters[activeCharacter];
  const label=active?gridCell(displayCenters(active)[0]):'手动 5×5';
  toggle.textContent='站位：'+(manual?label:'AI 自动');
  toggle.classList.toggle('manual',manual);
  if(panel.hidden)return;
  for(const button of panel.querySelectorAll('[data-coords-mode]'))
    button.setAttribute('aria-pressed',String((button.dataset.coordsMode==='manual')===manual));
  const cells=$('characterCoordsGrid').querySelectorAll('[data-cell]');
  const occupants=new Map(Array.from(cells,cell=>[cell.dataset.cell,[]]));
  let detail='点击格子为角色 1 指定站位';
  draft.characters.forEach((owner,index)=>{
    const points=displayCenters(owner);
    for(const key of new Set(points.map(gridCell)))occupants.get(key).push(index);
    if(index===activeCharacter){
      const positions=points.map(point=>{
        const key=gridCell(point),center=gridCenter(key);
        return point.x===center.x&&point.y===center.y?key:'≈ '+key+' ('+point.x+', '+point.y+')';
      });
      detail=(index+1)+' · '+owner.name+'　'+positions.join(' / ');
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

function bindCharacterCoords() {
  const toggle=$('characterCoordsToggle'),panel=$('characterCoordsPanel');
  const grid=$('characterCoordsGrid');
  grid.innerHTML='<span></span>'+Array.from(coordColumns,col=>'<span>'+col+'</span>').join('')+
    coordAxis.map((_,row)=>'<span>'+(row+1)+'</span>'+Array.from(coordColumns,col=>
      '<button type="button" data-cell="'+col+(row+1)+'"></button>').join('')).join('');
  toggle.onclick=()=>{
    panel.hidden=!panel.hidden;
    toggle.setAttribute('aria-expanded',String(!panel.hidden));
    renderCharacterCoords();
  };
  panel.onclick=event=>{
    const button=event.target.closest('button');
    if(!button)return;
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

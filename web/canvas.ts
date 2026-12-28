'use strict';

// Layout is intrinsic: each subtree is a column of children, centered on its
// parent. The SVG connects measured ports, never adjacent or inferred tasks.
const createCanvasComponent = function piCanvas($) {
  const canvas=$('canvas'),tree=$('tree'),edges=$('edges'),map=$('map');
  const svg=(tag,attrs)=>{
    const item=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [key,value] of Object.entries(attrs)) item.setAttribute(key,String(value));
    return item;
  };
  let x=0,y=0,zoom=1,width=0,height=0,auto=true,drag,frame,viewport;
  const clamp=(n,min,max)=>Math.max(min,Math.min(n,max));
  function apply() {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    x=clamp(x,Math.min(16,w-width*zoom-16),Math.max(16,w-width*zoom-16));
    y=clamp(y,Math.min(20,h-height*zoom-20),Math.max(20,h-height*zoom-20));
    tree.style.transform=`translate(${x}px,${y}px) scale(${zoom})`;
    $('scale').textContent=`${Math.round(zoom*100)}%`;
    $('zoom-out').disabled=zoom<=0.2;
    $('zoom-in').disabled=zoom>=1.8;
    if(viewport){
      const left=Math.max(0,-x/zoom),top=Math.max(0,-y/zoom);
      viewport.setAttribute('x',left);
      viewport.setAttribute('y',top);
      viewport.setAttribute('width',Math.max(0,Math.min(width,(w-x)/zoom)-left));
      viewport.setAttribute('height',Math.max(0,Math.min(height,(h-y)/zoom)-top));
    }
  }
  function fit() {
    auto=true;
    if(!width || !height) return;
    zoom=clamp(Math.min((canvas.clientWidth-92)/width,(canvas.clientHeight-85)/height),0.2,1.08);
    x=Math.max(16,(canvas.clientWidth-48-width*zoom)/2);
    y=Math.max(30,(canvas.clientHeight-height*zoom)/2);
    apply();
  }
  function scale(factor,cx=canvas.clientWidth/2,cy=canvas.clientHeight/2) {
    auto=false;
    const z=clamp(zoom*factor,0.2,1.8);
    x=cx-(cx-x)*z/zoom;y=cy-(cy-y)*z/zoom;zoom=z;
    apply();
  }
  function paint() {
    frame=undefined;
    if(!canvas.clientWidth) return;
    width=tree.offsetWidth;height=tree.offsetHeight;
    const bounds=tree.getBoundingClientRect(),boxes=new Map();
    for(const card of tree.querySelectorAll('.agent')) {
      const r=card.getBoundingClientRect();
      if(!r.width) continue;
      boxes.set(card.dataset.key,{x:(r.left-bounds.left)/zoom,y:(r.top-bounds.top)/zoom,
        w:r.width/zoom,h:r.height/zoom,parent:card.dataset.parent,tone:card.dataset.tone});
    }
    edges.replaceChildren();map.replaceChildren();
    map.hidden=boxes.size<2;
    map.setAttribute('viewBox',`-10 -10 ${width+20} ${height+20}`);
    for(const box of boxes.values()) {
      map.append(svg('rect',{x:box.x,y:box.y,width:box.w,height:box.h,rx:9,'data-tone':box.tone}));
      const parent=boxes.get(box.parent);
      if(!parent) continue;
      const start=parent.x+parent.w,end=box.x,mid=(start+end)/2;
      const a=parent.y+parent.h/2,b=box.y+box.h/2;
      edges.append(svg('path',{d:`M${start} ${a} C${mid} ${a} ${mid} ${b} ${end} ${b}`}));
    }
    viewport=svg('rect',{class:'viewport'});map.append(viewport);
    if(auto) fit();else apply();
  }
  function layout(reset=false) {
    if(reset) auto=true;
    if(!canvas.clientWidth) return;
    if(reset || document.hidden) {paint();return;}
    if(!frame) frame=window.requestAnimationFrame(paint);
  }
  $('zoom-in').onclick=()=>scale(1.2);
  $('zoom-out').onclick=()=>scale(1/1.2);
  $('fit').onclick=fit;
  $('scale').onclick=()=>scale(1/zoom);
  $('panel').onclick=()=>{
    const side=$('side');side.hidden=!side.hidden;
    $('panel').setAttribute('aria-expanded',String(!side.hidden));
    layout(true);
  };
  function reveal(card) {
    if(!canvas.clientWidth) return;
    if(zoom<0.6 && !auto) scale(0.75/zoom);
    if($('side').hidden) $('panel').click();
    const r=card.getBoundingClientRect(),c=canvas.getBoundingClientRect();
    if(r.left<c.left || r.right>c.right || r.top<c.top || r.bottom>c.bottom) {
      auto=false;
      x+=(c.left+c.right-r.left-r.right)/2;y+=(c.top+c.bottom-r.top-r.bottom)/2;apply();
    }
  }
  canvas.addEventListener('focusin',event=>{if(event.target.matches('.agent')) reveal(event.target);});
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==0 || e.target.closest('button, #map')) return;
    canvas.setPointerCapture(e.pointerId);
    drag={dx:e.clientX-x,dy:e.clientY-y};canvas.classList.add('drag');
  });
  canvas.addEventListener('pointermove',e=>{
    if(!drag) return;
    auto=false;x=e.clientX-drag.dx;y=e.clientY-drag.dy;apply();
  });
  canvas.addEventListener('lostpointercapture',()=>{drag=undefined;canvas.classList.remove('drag');});
  canvas.addEventListener('wheel',e=>{
    if(e.ctrlKey || e.metaKey) {
      const c=canvas.getBoundingClientRect();
      scale(Math.exp(-e.deltaY*0.005),e.clientX-c.left,e.clientY-c.top);
    } else {
      if(width*zoom<canvas.clientWidth && height*zoom<canvas.clientHeight) return;
      auto=false;x-=e.deltaX;y-=e.deltaY;apply();
    }
    e.preventDefault();
  },{passive:false});
  map.addEventListener('click',e=>{
    const point=new DOMPoint(e.clientX,e.clientY).matrixTransform(map.getScreenCTM().inverse());
    auto=false;x=canvas.clientWidth/2-point.x*zoom;y=canvas.clientHeight/2-point.y*zoom;apply();
  });
  let observer:ResizeObserver;
  if(typeof ResizeObserver!=='undefined') {
    observer=new ResizeObserver(()=>layout());
    observer.observe(canvas);observer.observe(tree);
  }
  return {layout,reveal,dispose(){observer?.disconnect();if(frame)window.cancelAnimationFrame(frame);}};
};
Object.assign(window,{piCanvas:createCanvasComponent});

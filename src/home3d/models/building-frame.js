/* Building frame: the whole floor plan of APS3D.plan framed in 3D, every panel framed with the same rules as
   wall-panel.js (APS3D.framing.pieces), standing on a floor deck.

   opts:
     base       'deck' (default: OSB subfloor on a rim) | 'sheet' (the plan sheet itself lying flat at full size
                under the walls, so the walls stand on their own plan lines) | 'none'
     style      sheet style for base 'sheet' ('blueprint' | 'white')
     highlight  panel id to pick out, e.g. '3E-1': the other walls fade (default none)
     redHeaders true = every header in the theme red (default false: natural lumber)
     dim        0..1 how far the other walls fade when a wall is highlighted (default .65)
     interior   false = exterior walls only (default true)
   returns parts.walls[id] (one Group per panel), parts.base, setHighlight(id, dim), animate(t): 0 = only the
   plan lines, 1 = all walls standing (each panel tips up from the deck about the bottom of its inside face, exterior first).
   Needs plan-sheet.js and wall-panel.js (loaded automatically when opened alone in the viewer). */
(function(){
'use strict';
APS3D.deps = APS3D.deps || {}; APS3D.deps['building-frame'] = ['wall-panel'];      // load these model files before this one
// viewer.html loads only one model file, so in the viewer (window.__v) fetch the deps first. A real page loads the files in order and skips this.
(function(){ const cs = document.currentScript, deps = APS3D.deps['building-frame'].filter(n=>!APS3D.models[n]); if(!window.__v || !deps.length || !cs || !cs.onload) return; const orig = cs.onload; cs.onload = null; let i = 0;
  (function next(){ if(i >= deps.length){ orig.call(cs); return; } const s = document.createElement('script'); s.src = cs.src.replace(/[^\/]+$/, deps[i++]+'.js'); s.onload = next; s.onerror = next; document.head.appendChild(s); })(); })();

const panelLabels=new Map();
APS3D.models['building-frame'] = function(T, kit, opts){
  opts = opts || {}; const F = APS3D.framing, plan = APS3D.plan; const group = new T.Group(), parts = {walls:{}}; const base = opts.base || 'deck';
  const DECK = base==='deck' ? 12.625 : base==='sheet' ? .06 : 0;       // 11 7/8 rim + 3/4 subfloor
  // ---- base
  const outline = new T.Shape(); plan.outline.forEach((p,i)=>{ const x = p[0]-plan.cx, y = p[1]-plan.cy; i ? outline.lineTo(x,y) : outline.moveTo(x,y); }); outline.closePath();
  if(base==='deck'){ parts.base = new T.Group(); group.add(parts.base);
    const rim = new T.ExtrudeGeometry(outline, {depth:11.875, bevelEnabled:false}); rim.rotateX(-Math.PI/2);
    kit.mesh(rim, new T.MeshStandardMaterial({color:'#d8c090', roughness:.85}), 0,0,0, parts.base);
    const top = new T.ExtrudeGeometry(outline, {depth:.75, bevelEnabled:false}); const uv = top.attributes.uv; for(let i=0;i<uv.count;i++) uv.setXY(i, uv.getX(i)/48, uv.getY(i)/48); top.rotateX(-Math.PI/2);
    const osb = F.osbTexture(T, kit); kit.mesh(top, new T.MeshStandardMaterial({map:osb, roughness:.9, color:'#d6d2c8'}), 0,11.875,0, parts.base);
    // sheet joints of the 4x8 subfloor
    // Clip staggered 4 x 8 joints to the L-shaped plan, including the inside corner.
    const joints=[],seam=(x1,y1,x2,y2)=>joints.push(x1-plan.cx,DECK+.022,plan.cy-y1,x2-plan.cx,DECK+.022,plan.cy-y2);
    for(let y=0;y<336;y+=48){
      if(y)seam(0,y,y<216?480:312,y);
      for(let x=y%96?48:96;x<480;x+=96){
        const end=Math.min(y+48,x>=312?216:336);
        if(y<end)seam(x,y,x,end);
      }
    }
    const lines=new T.BufferGeometry();
    lines.setAttribute('position',new T.Float32BufferAttribute(joints,3));
    parts.base.add(new T.LineSegments(lines,new T.LineBasicMaterial({color:'#775d3d',transparent:true,opacity:.74})));
    // Individual rim faces follow the outline and have directional grain.
    plan.outline.forEach(([x,y],i)=>{
      const [xx,yy]=plan.outline[(i+1)%plan.outline.length],dx=xx-x,dy=yy-y,L=Math.hypot(dx,dy);
      for(let start=0;start<L;start+=144){
        const len=Math.min(144,L-start),t=(start+len/2)/L;
        const map=kit.woodTex();map.rotation=Math.PI/2;map.repeat.set(1,len/80);
        const face=kit.mesh(new T.PlaneGeometry(len-.11,11.79),new T.MeshStandardMaterial({map,roughness:.78,color:'#e1cfaf'}),x+dx*t-plan.cx+dy/L*.035,5.94,plan.cy-y-dy*t+dx/L*.035,parts.base);
        face.rotation.y=Math.atan2(dy,dx);
      }
    });
  } else if(base==='sheet'){ const m = plan.map || (function(){ const c = kit.canvas(64,43,()=>{}); plan.drawSheet(c.getContext('2d'),64,43,{style:'blueprint',red:kit.red}); return plan.map; })();
    const st = {style:opts.style||'blueprint', caption:opts.caption||'BUILD PLAN', po:opts.po==null?plan.po:opts.po, red:kit.red, redLight:'#'+new T.Color(kit.red).lerp(new T.Color('#ffffff'),.42).getHexString()};
    const cv = kit.canvas(3072,2048,(g,w,h)=>plan.drawSheet(g,w,h,st)); const tx = kit.tex(cv); tx.anisotropy = 16; const sc = 24, SW = 36*sc, SH = 24*sc;
    const pl = new T.Mesh(new T.PlaneGeometry(SW, SH).rotateX(-Math.PI/2), new T.MeshStandardMaterial({map:tx, roughness:.85})); pl.receiveShadow = true;
    // sheet centre so that the drawn plan lies exactly under the walls
    const planCx = (m.u0 + m.su/2)*SW - SW/2, planCz = (m.v0 + m.sv/2)*SH - SH/2; pl.position.set(-planCx, .03, -planCz); group.add(pl); parts.base = pl; }
  // ---- walls
  const order = []; const dimCol = new T.Color('#d9dce1'), white = new T.Color('#ffffff'), red = new T.Color(kit.red);
  plan.panels.forEach(p=>{ if(opts.interior===false && p.type==='I') return; const spec = plan.spec(p), list = F.pieces(spec), pl = plan.place(p), d = plan.dir(p), n = plan.inside(p);
    const ex = [d[0], -d[1]], ez = [n[0], -n[1]];                       // world X,Z of the panel's local x and z
    const world = list.map(q=>{ const c = (lx,lz)=>[pl.x + ex[0]*lx + ez[0]*lz, pl.z + ex[1]*lx + ez[1]*lz]; const a = c(q.x0,q.z0), b = c(q.x1,q.z1);
      const along = Math.abs(d[0]) > .5; return {kind:q.kind, x0:Math.min(a[0],b[0]), x1:Math.max(a[0],b[0]), z0:Math.min(a[1],b[1]), z1:Math.max(a[1],b[1]), y0:q.y0, y1:q.y1, axis:q.axis==='y' ? 'y' : (along ? 'x' : 'z'), red:q.red}; });
    const g = F.instanced(T, kit, world, {red:!!opts.redHeaders,groupFaces:true}); g.userData.panel = p; g.userData.mats = []; g.traverse(o=>{ if(o.isInstancedMesh) o.material.forEach(m=>{ if(g.userData.mats.indexOf(m)<0) g.userData.mats.push(m); }); });
    // Printed panel IDs move with their individual wall sections.
    const text=panelLabels.get(p.id)?.clone() || kit.label(p.id,{w:6.3,h:1.06,font:'bold 72px monospace',color:'#3e3428'});
    panelLabels.set(p.id,text);
    text.position.set(pl.x+ex[0]*plan.len(p)*.5+ez[0]*(plan.depth(p)/2+.025),
      spec.height-2.25,pl.z+ex[1]*plan.len(p)*.5+ez[1]*(plan.depth(p)/2+.025));
    text.rotation.y=Math.atan2(ez[0],ez[1]);g.add(text);
    // tip-up hinge: the bottom edge of the panel's inside face (the panel lies on the deck outside face up, top toward the room, as framers tip walls up)
    const D = plan.depth(p), hx = pl.x + ez[0]*(D/2), hz = pl.z + ez[1]*(D/2), pivot = new T.Group(); pivot.position.set(hx, DECK, hz); g.position.set(-hx, 0, -hz); pivot.add(g);
    pivot.userData.axis = new T.Vector3(ex[0], 0, ex[1]).normalize(); pivot.userData.sign = Math.sign(-ex[1]*ez[0] + ex[0]*ez[1]) || 1;
    group.add(pivot); parts.walls[p.id] = g; order.push(g); });
  function setHighlight(id, dim){ dim = dim==null ? .65 : dim; order.forEach(g=>{ const me = g.userData.panel.id === id; g.userData.mats.forEach(m=>{ if(!m.userData.base) m.userData.base = m.color.clone();
      if(!id){ m.color.copy(m.userData.base); m.opacity = 1; m.transparent = false; } else if(me){ m.color.copy(m.userData.base); m.opacity = 1; m.transparent = false; }
      else { m.color.copy(m.userData.base).lerp(dimCol, dim); m.opacity = 1 - dim*.55; m.transparent = dim > 0; } m.needsUpdate = true; });
      g.traverse(o=>{ if(o.isInstancedMesh){ o.castShadow = !id || me || dim < .5; const ps = o.userData.pieces, c = new T.Color(); ps.forEach((p,i)=>{ const v = .9 + ((i*37)%11)/110; if(p.red && opts.redHeaders && (!id || me)) c.copy(red); else c.setRGB(v,v,v); o.setColorAt(i, c); }); o.instanceColor.needsUpdate = true; } }); }); }
  if(opts.highlight) setHighlight(opts.highlight, opts.dim);
  const ease = x=>x<=0?0:x>=1?1:x*x*(3-2*x);
  function animate(t){ t = Math.max(0, Math.min(1, t)); const n = order.length; order.forEach((g,i)=>{ const u = ease((t - i/n*.88)/.12), pv = g.parent; g.visible = u > .001; pv.quaternion.setFromAxisAngle(pv.userData.axis, pv.userData.sign*(Math.PI/2)*(1-u)); }); }
  return { group, parts, setHighlight, animate, dims:{w:480, d:336, wallHeight:plan.height, deck:DECK, panels:order.length},
    notes:'40 ft x 28 ft L-shaped plan from APS3D.plan: 11 exterior 2x6 panels (3E-1..3E-11, none longer than 16 ft) and 6 interior 2x4 partitions, framed by APS3D.framing.pieces and drawn as instanced boards. East-west exterior walls run through at the corners, north-south walls butt.' };
};
})();

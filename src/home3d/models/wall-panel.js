/* Wall panel: one framed wall panel, framed the way APS's Vertex panels are (read from real .ehx board lists:
   job 2651 1E-3, job 2616 BI-2).

   opts:
     spec       panel spec (default APS3D.framing.defaultSpec(), panel 3E-1). See framing.defaultSpec below.
     sheathing  true = 7/16 OSB on the outside face (the -Z side). Default false (open framing).
     label      false = no printed panel label. Default true.
     flat       true = panel lying on its outside face (as on the framing table / in a bunk), plates along X.
     redHeader  false = header in plain lumber. Default true (the header is the one theme-red detail).

   Panel coordinates: x 0..length along the wall (model is centred on X), y 0..height, z = wall thickness centred
   on 0. +Z is the inside (room) face, -Z the outside (sheathed) face.

   Also registers APS3D.framing (used by building-frame.js, bunk.js, job-site.js):
     framing.defaultSpec()            the 3E-1 spec
     framing.pieces(spec)             -> [{kind,x0,x1,y0,y1,z0,z1,axis,red}] every board of the panel, real sizes
     framing.sheets(spec)             -> sheathing sheets [{x0,x1,y0,y1}] with the opening left out as holes[]
     framing.boardMesh(T,kit,piece,o) -> one bevelled, grained board (kit.board) placed for the piece
     framing.instanced(T,kit,list,o)  -> Group of InstancedMesh boxes for many boards (list of pieces, already in
                                         world/parent coordinates), cheap; o {color, redColor, opacity}
     APS3D.deps[name]                 the model files each model needs loaded before it
*/
(function(){
'use strict';
const F = APS3D.framing = APS3D.framing || {};
APS3D.deps = APS3D.deps || {}; APS3D.deps['wall-panel'] = [];        // model files this one needs loaded first
const DEPTH = {'2x4':3.5, '2x6':5.5};
const HDR = {'2x6':5.5, '2x8':7.25, '2x10':9.25, '2x12':11.25};

/* 3E-1: a 12'-0" exterior 2x6 panel, standard 8'-1 1/8" height, one 5'-0" x 4'-0" window.
   length    plate length (in)
   height    overall, to the top of the very top plate (97.125 = 8'-1 1/8", studs 92 5/8)
   stud      '2x6' | '2x4'
   vtpGaps   [[x0,x1],...] gaps left in the very top plate where another wall tees in
   vtpLap    very top plate offset: it runs from -vtpLap to length-vtpLap (laps the next wall at the corner);
             or vtp:[a,b] = how far it runs past the start / past the end (negative = held back)
   endStuds  [start, end] number of studs at each end
   openings  [{x, w, h, head, header:'2x10', plies:2, jacks:2, sill:2, door:false}]  x = left edge of the R.O.,
             head = R.O. top above the floor (default: tight under the header sill) */
F.defaultSpec = function(){ return { id:'3E-1', length:144, height:97.125, stud:'2x6', vtp:[-48,-5.5], endStuds:[1,2],
  openings:[{x:47, w:60.25, h:48.25, header:'2x10', plies:2, jacks:2, sill:2}] }; };

/* very top plate ends: [past the start, past the end] in inches, negative = held back. spec.vtp, or the older spec.vtpLap */
F.vtp = function(spec){ return spec.vtp || [spec.vtpLap||0, -(spec.vtpLap||0)]; };
F.pieces = function(spec){
  const L = spec.length, H = spec.height, D = DEPTH[spec.stud] || 5.5, z0 = -D/2, z1 = D/2, P = [];
  const vtp = F.vtp(spec), studTop = H - 3, T15 = 1.5;
  const add = (kind,x0,x1,y0,y1,axis,extra)=>{ const p = Object.assign({kind,x0,x1,y0,y1,z0,z1,axis}, extra||{}); P.push(p); return p; };
  add('bottom plate', 0, L, 0, T15, 'x');
  add('top plate', 0, L, studTop, studTop+T15, 'x');
  { let segs = [[-vtp[0], L+vtp[1]]]; (spec.vtpGaps||[]).forEach(gp=>{ const nx = []; segs.forEach(sg=>{ if(gp[1] <= sg[0] || gp[0] >= sg[1]){ nx.push(sg); return; } if(gp[0] - sg[0] > 3) nx.push([sg[0], gp[0]]); if(sg[1] - gp[1] > 3) nx.push([gp[1], sg[1]]); }); segs = nx; });
    segs.forEach(sg=>add('very top plate', sg[0], sg[1], studTop+T15, H, 'x')); }      // left open where a wall tees in; its very top plate laps in there
  const taken = [];                                    // x ranges already holding a full-height member
  const stud = (x,kind)=>{ add(kind||'stud', x, x+T15, T15, studTop, 'y'); taken.push([x, x+T15]); };
  const es = spec.endStuds || [1,1];
  for(let i=0;i<es[0];i++) stud(i*T15); for(let i=0;i<es[1];i++) stud(L-(i+1)*T15);
  const ops = (spec.openings||[]).map(o=>{ const j = o.jacks==null?1:o.jacks, hd = HDR[o.header||'2x10'] || 9.25;
    if(o.flat){ const head = o.head==null ? 82.5 : o.head;                              // non-bearing partition: double kings, flat double header, cripples (as job 2616 BI-2)
      return Object.assign({}, o, {j:0, hd:0, hdrBot:studTop, sillPlateBot:studTop, head, k0:o.x - 3, k1:o.x + o.w + 3, kings:2, bot:o.door?T15:head - o.h}); }
    const hdrTop = studTop, hdrBot = hdrTop - hd, sillPlateBot = hdrBot - T15;         // header tight under the top plate, flat header sill under it
    const head = o.head==null ? sillPlateBot : Math.min(o.head, sillPlateBot);
    return Object.assign({}, o, {j, hd, hdrBot, sillPlateBot, head, kings:1, k0:o.x - j*T15 - T15, k1:o.x + o.w + j*T15 + T15, bot:o.door?T15:head - o.h}); });
  ops.forEach(o=>{
    for(let i=0;i<o.kings;i++){ stud(o.k0 + i*T15, 'king'); stud(o.k1 - (i+1)*T15, 'king'); }
    for(let i=0;i<o.j;i++){ add('jack', o.x-(i+1)*T15, o.x-i*T15, T15, o.sillPlateBot, 'y'); add('jack', o.x+o.w+i*T15, o.x+o.w+(i+1)*T15, T15, o.sillPlateBot, 'y'); }
    taken.push([o.k0, o.k1]);
    const hx0 = o.k0 + T15, hx1 = o.k1 - T15, plies = o.plies || 2;
    if(!o.flat){
    // header plies on edge; two plies sit flush with the two faces of the wall, three fill a 2x6 wall less 1"
    for(let i=0;i<plies;i++){ let a; if(plies===1) a = z1 - T15; else if(plies===2) a = i ? z1 - T15 : z0; else a = z0 + i*((D - T15)/(plies-1));
      P.push({kind:'header', x0:hx0, x1:hx1, y0:o.hdrBot, y1:o.hdrBot+o.hd, z0:a, z1:a+T15, axis:'x', red:true, edge:true}); }
    add('header sill', hx0, hx1, o.sillPlateBot, o.hdrBot, 'x'); }
    if(o.head < o.sillPlateBot - .01){                 // R.O. lower than the header sill: flat double head plate and top cripples
      add('head plate', o.x, o.x+o.w, o.head, o.head+T15, 'x'); add('head plate', o.x, o.x+o.w, o.head+T15, o.head+3, 'x'); }
    const sillN = o.door ? 0 : (o.sill==null?2:o.sill);
    for(let i=0;i<sillN;i++) add('sill', o.x, o.x+o.w, o.bot - (i+1)*T15, o.bot - i*T15, 'x');
    const cx = [o.x, o.x+o.w-T15];                      // cripples at each end of the opening, then on layout
    for(let x=16-.75; x<L; x+=16){ if(x > o.x+T15+.5 && x < o.x+o.w-3-.5) cx.push(x); }
    cx.forEach(x=>{ if(!o.door && o.bot - sillN*T15 - T15 > 2) add('bottom cripple', x, x+T15, T15, o.bot - sillN*T15, 'y');
      if(o.head < o.sillPlateBot - 3 - 2) add('top cripple', x, x+T15, o.head+3, o.sillPlateBot, 'y'); });
  });
  for(let x=16-.75; x<L-T15; x+=16){ if(!taken.some(r=>x < r[1]+.2 && x+T15 > r[0]-.2)) stud(x); }   // layout studs 16" o.c.
  P.openings = ops; P.depth = D; return P;
};

F.sheets = function(spec){ const L = spec.length, lap = Math.max(0, F.vtp(spec)[0]), top = Math.min(spec.height-1.125, 108), joints = [];
  for(let x=16; x<L-8; x+=48) joints.push(x); const xs = [-(lap ? lap+.4375 : 0)].concat(joints, [L]); const out = [];
  for(let i=0;i<xs.length-1;i++) out.push({x0:xs[i], x1:xs[i+1], y0:0, y1:top}); return out; };

/* one real board for a piece: bevelled edges, grain along the length, end grain on the ends */
F.boardMesh = function(T, kit, p, o){ o = o || {}; const dx = p.x1-p.x0, dy = p.y1-p.y0, dz = p.z1-p.z0; let b;
  if(p.axis==='y'){ b = kit.board({size:[dz, dx], length:dy}); b.rotation.z = Math.PI/2; b.position.set((p.x0+p.x1)/2, p.y0, (p.z0+p.z1)/2); }
  else if(p.axis==='z'){ b = kit.board({size:[dx, dy], length:dz}); b.rotation.y = -Math.PI/2; b.position.set((p.x0+p.x1)/2, (p.y0+p.y1)/2, p.z0); }
  else if(dy > dz){ b = kit.board({size:[dy, dz], length:dx}); b.rotation.x = Math.PI/2; b.position.set(p.x0, (p.y0+p.y1)/2, (p.z0+p.z1)/2); }
  else { b = kit.board({size:[dz, dy], length:dx}); b.position.set(p.x0, (p.y0+p.y1)/2, (p.z0+p.z1)/2); }
  if(p.red && o.red !== false){ const end = kit.mat.woodEnd.clone(); end.color.set(o.redColor || kit.red); b.material = [end, b.material[1]]; b.material[1].color.set(o.redColor || kit.red); b.material[1].roughness = .6; }
  b.userData.piece = p; b.userData.home = b.position.clone(); return b; };

/* many boards as instanced boxes. list = pieces in the parent's coordinates. */
let wtex = null;
const boardBoxes = new Map();
F.instanced = function(T, kit, list, o){ o = o || {}; const g = new T.Group();
  wtex = wtex || (function(){ const t = kit.woodTex(); t.repeat.set(1, 1); return t; })();
  const mk = (axis)=>{ if(o.groupFaces && boardBoxes.has(axis))return boardBoxes.get(axis);
    const geo = new T.BoxGeometry(1,1,1), uv = geo.attributes.uv, pos = geo.attributes.position;
    // grain (texture v) along the board's length, on every side face
    for(let i=0;i<uv.count;i++){ const f = Math.floor(i/4), x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i); const along = axis==='x'?x:axis==='y'?y:z; let across;
      if(axis==='x') across = (f===2||f===3) ? z : y; else if(axis==='y') across = (f===0||f===1) ? z : x; else across = (f===0||f===1) ? y : x;
      const endFace = (axis==='x'&&f<2) || (axis==='y'&&(f===2||f===3)) || (axis==='z'&&f>=4); if(!endFace) uv.setXY(i, (across+.5)*.5+.25, (along+.5)); }
    if(o.groupFaces){
      // BoxGeometry stores opposing faces in pairs. Draw both ends together,
      // then all four long faces, keeping their original grain coordinates.
      const indices = Array.from(geo.index.array);
      const ends = indices.splice(['x','y','z'].indexOf(axis)*12,12);
      geo.setIndex(ends.concat(indices));
      geo.clearGroups();
      geo.addGroup(0,12,0);
      geo.addGroup(12,24,1);
      boardBoxes.set(axis,geo);
    }
    return geo; };
  const side = new T.MeshStandardMaterial({map:wtex, roughness:.8, metalness:0, color:o.color||'#ffffff', transparent:o.opacity!=null&&o.opacity<1, opacity:o.opacity==null?1:o.opacity});
  // grain at real scale on every instance: stretch v by the board's own length (its longest side), shift per board
  side.onBeforeCompile = (sh)=>{ sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
    #if defined( USE_INSTANCING ) && defined( USE_MAP )
      float bl = max(length(instanceMatrix[0].xyz), max(length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)));
      vMapUv = vec2(vMapUv.x*(.75 + fract(instanceMatrix[3].z*.619 + instanceMatrix[3].x*.071)*.5) + fract(instanceMatrix[3].x*.173 + instanceMatrix[3].y*.291 + instanceMatrix[3].z*.457), vMapUv.y*bl/64.0 + fract(instanceMatrix[3].x*.37 + instanceMatrix[3].z*.11 + instanceMatrix[3].y*.23));
    #endif`); };
  const end = kit.mat.woodEnd.clone(); if(o.color) end.color.set(o.color); if(o.opacity!=null&&o.opacity<1){ end.transparent = true; end.opacity = o.opacity; }
  const mats = {x:[end,end,side,side,side,side], y:[side,side,end,end,side,side], z:[side,side,side,side,end,end]};
  const m4 = new T.Matrix4(), col = new T.Color(), base = new T.Color(1,1,1), red = new T.Color(o.redColor || kit.red);
  ['x','y','z'].forEach(ax=>{ const ps = list.filter(p=>(p.axis||'x')===ax); if(!ps.length) return; const im = new T.InstancedMesh(mk(ax), o.groupFaces ? [end,side] : mats[ax], ps.length);
    ps.forEach((p,i)=>{ m4.makeScale(p.x1-p.x0, p.y1-p.y0, p.z1-p.z0); m4.setPosition((p.x0+p.x1)/2, (p.y0+p.y1)/2, (p.z0+p.z1)/2); im.setMatrixAt(i, m4);
      const v = .86 + ((i*37)%15)/107; const isRed = p.red && o.red!==false; col.copy(isRed ? red : base).multiplyScalar(isRed ? 1 : v); if(p.color) col.set(p.color); im.setColorAt(i, col); });
    const bb = new T.Box3(); ps.forEach(p=>{ bb.expandByPoint(new T.Vector3(p.x0,p.y0,p.z0)); bb.expandByPoint(new T.Vector3(p.x1,p.y1,p.z1)); }); im.boundingBox = bb; im.frustumCulled = false;
    im.instanceMatrix.needsUpdate = true; if(im.instanceColor) im.instanceColor.needsUpdate = true; im.castShadow = o.cast!==false; im.receiveShadow = true; im.userData.pieces = ps; g.add(im); });
  return g; };

/* OSB face texture (strand board) */
let osbCanvas = null;
F.osbTexture = function(T, kit){ osbCanvas = osbCanvas || kit.canvas(1024,1024,(g,w,h)=>{ g.fillStyle = '#cbb68c'; g.fillRect(0,0,w,h);
  for(let i=0;i<5200;i++){ const x = kit.rnd()*w, y = kit.rnd()*h, l = 18+kit.rnd()*46, t = 4+kit.rnd()*9, a = kit.rnd()*Math.PI, s = kit.rnd();
    g.save(); g.translate(x,y); g.rotate(a); g.fillStyle = `rgba(${168+s*70|0},${140+s*62|0},${92+s*58|0},${.55+kit.rnd()*.35})`; g.fillRect(-l/2,-t/2,l,t); g.strokeStyle = 'rgba(90,60,25,.18)'; g.lineWidth = .7; g.strokeRect(-l/2,-t/2,l,t); g.restore(); } });
  const t = kit.tex(osbCanvas); t.wrapS = t.wrapT = T.RepeatWrapping; return t; };   // set .repeat for the mapping used (1/48 = one tile per 4 ft when uv is in inches)
F.sheathing = function(T, kit, spec, pieces){ const D = pieces.depth, g = new T.Group(), th = .4375; const map = F.osbTexture(T, kit); map.repeat.set(1/48, 1/48);
  const mat = new T.MeshStandardMaterial({map:map, roughness:.86});
  F.sheets(spec).forEach((s,i)=>{ let rects = [s];                                    // each 4 ft sheet, less the rough openings
    pieces.openings.forEach(o=>{ const ox0 = o.x, ox1 = o.x+o.w, oy0 = o.door ? -1 : o.bot, oy1 = o.head, next = [];
      rects.forEach(r=>{ if(ox1 <= r.x0+.01 || ox0 >= r.x1-.01 || oy1 <= r.y0+.01 || oy0 >= r.y1-.01){ next.push(r); return; }
        if(ox0 > r.x0+.01) next.push({x0:r.x0, x1:ox0, y0:r.y0, y1:r.y1}); if(ox1 < r.x1-.01) next.push({x0:ox1, x1:r.x1, y0:r.y0, y1:r.y1});
        const a = Math.max(r.x0, ox0), b = Math.min(r.x1, ox1); if(oy0 > r.y0+.01) next.push({x0:a, x1:b, y0:r.y0, y1:oy0}); if(oy1 < r.y1-.01) next.push({x0:a, x1:b, y0:oy1, y1:r.y1}); });
      rects = next; });
    rects.forEach(r=>{ const w = r.x1-r.x0, h = r.y1-r.y0, geo = new T.BoxGeometry(w - (r.x0===s.x0||r.x1===s.x1 ? .06 : 0), h, th), uv = geo.attributes.uv, pos = geo.attributes.position;
      for(let k=0;k<uv.count;k++) uv.setXY(k, r.x0 + w/2 + pos.getX(k) + i*17.3 + (k<8 ? pos.getZ(k) : 0), r.y0 + h/2 + pos.getY(k) + (k>=8&&k<16 ? pos.getZ(k) : 0));
      const m = new T.Mesh(geo, mat); m.position.set((r.x0+r.x1)/2, (r.y0+r.y1)/2, -D/2 - th/2 - .02); m.castShadow = m.receiveShadow = true; g.add(m); }); });
  return g; };

APS3D.models['wall-panel'] = function(T, kit, opts){
  opts = opts || {}; const spec = opts.spec || F.defaultSpec(); const pieces = F.pieces(spec), D = pieces.depth;
  const group = new T.Group(), inner = new T.Group(); group.add(inner); const parts = {boards:[], plates:new T.Group(), studs:new T.Group(), opening:new T.Group(), header:new T.Group()};
  inner.add(parts.plates, parts.studs, parts.opening, parts.header);
  pieces.forEach(p=>{ const b = F.boardMesh(T, kit, p, {red:opts.redHeader!==false});
    (/plate$/.test(p.kind) && p.kind!=='head plate' ? parts.plates : p.kind==='header' ? parts.header : /stud|king/.test(p.kind) ? parts.studs : parts.opening).add(b); parts.boards.push(b); });
  if(opts.sheathing){ parts.sheathing = F.sheathing(T, kit, spec, pieces); inner.add(parts.sheathing); }
  if(opts.label !== false){ parts.label = new T.Group(); inner.add(parts.label);   // inkjet panel mark on the plates and on the first stud
    const ink = {font:'700 86px "Courier New",monospace', color:'rgba(28,30,38,.85)', align:'left'};
    // Derive printed plate layout marks directly from members touching the plates.
    for(const plate of [1.5,spec.height-3]){
      const layout=kit.canvas(3072,48,(ctx,w,h)=>{
        ctx.scale(w/spec.length,h/1.5);ctx.strokeStyle='rgba(40,39,32,.73)';ctx.lineWidth=.044;
        for(const p of pieces){
          if(p.axis!=='y'||Math.abs((plate===1.5?p.y0:p.y1)-plate)>.01)continue;
          const a=p.x0,b=p.x1;
          ctx.beginPath();for(const x of [a,b]){ctx.moveTo(x,.04);ctx.lineTo(x,1.46)}
          ctx.moveTo(a+.28,.37);ctx.lineTo(b-.28,1.13);ctx.moveTo(a+.28,1.13);ctx.lineTo(b-.28,.37);ctx.stroke();
        }
      });
      const mark=kit.decal(layout,spec.length,1.5);mark.position.set(spec.length/2,plate+(plate===1.5?-.75:.75),D/2+.012);parts.label.add(mark);
    }
    for(const p of pieces.filter(p=>p.kind==='header'&&Math.abs(p.z1-D/2)<.01)){
      const mark=kit.label(spec.id+'    HDR    '+(p.x1-p.x0)+'"',{font:'700 68px "Courier New", monospace',w:Math.min(23,p.x1-p.x0-1),h:1.85,color:opts.redHeader===false?'#39332e':'#ffe8df'});
      mark.position.set((p.x0+p.x1)/2,p.y0+2.08,D/2+.022);parts.label.add(mark);
    }
    const a = kit.label(spec.id, Object.assign({w:5.2, h:1.15}, ink)); a.position.set(4.6, .76, D/2+.02); parts.label.add(a);
    const b = kit.label(spec.id, Object.assign({w:5.2, h:1.15}, ink)); b.position.set(4.6, spec.height-3+.76, D/2+.02); parts.label.add(b);
    const c = kit.label(spec.id + '  S1  '+(spec.height===97.125?'92 5/8':Number((spec.height-4.5).toFixed(3))), Object.assign({w:11, h:1.0}, ink)); c.rotation.z = Math.PI/2; c.position.set(.75, 30, D/2+.02); parts.label.add(c); }
  { const v = F.vtp(spec), x0 = Math.min(0, -v[0]), x1 = Math.max(spec.length, spec.length + v[1]); inner.position.x = -(x0 + x1)/2; }   // centre the footprint (plates plus any lap past the ends) on X
  if(opts.flat){ inner.rotation.x = -Math.PI/2; inner.position.y = D/2 + (opts.sheathing ? .46 : 0); inner.position.z = spec.height/2; }
  // assembly: t=0 pieces lying spread apart in the plane of the wall, t=1 nailed up
  const order = parts.boards.slice().sort((a,b)=>a.userData.piece.x0 - b.userData.piece.x0);
  const spread = (b,i)=>{ const p = b.userData.piece, k = p.kind; const v = new T.Vector3();
    if(k==='bottom plate') v.set(0,0,16);                // lies on the floor in front, never below it
    else if(k==='top plate') v.set(0,9,6); else if(k==='very top plate') v.set(0,17,10);
    else if(k==='header') v.set(0,26,18+(p.z0>0?8:0)); else if(k==='header sill') v.set(0,-8,22); else if(k==='sill') v.set(0,-6,24+(p.y0*2%7)); else if(k==='head plate') v.set(0,8,24);
    else if(/cripple/.test(k)) v.set((i%2?5:-5), 0, 30+(i%3)*5); else v.set((i%2?4:-4), 0, 12+(i%4)*6); return v; };
  const offs = order.map(spread); const ease = x=>x<=0?0:x>=1?1:x*x*(3-2*x);
  function animate(t){ t = Math.max(0, Math.min(1, t)); const n = order.length;
    order.forEach((b,i)=>{ const k = b.userData.piece.kind; let s = i/n*.55; if(/plate$/.test(k) && k!=='head plate') s = k==='bottom plate'?0:k==='top plate'?.62:.7; if(k==='header'||k==='header sill') s = Math.max(s,.45);
      const u = 1 - ease((t - s)/.3); b.position.copy(b.userData.home).addScaledVector(offs[i], u); });
    if(parts.sheathing){ const u = 1 - ease((t-.8)/.2); parts.sheathing.position.z = -u*26; parts.sheathing.visible = t > .78; }
    if(parts.label) parts.label.visible = t > .97; }
  return { group, parts, animate, pieces, spec, dims:{length:spec.length, height:spec.height, depth:D, pieces:pieces.length},
    notes:'Framing follows real APS .ehx board lists: studs 92 5/8 for the standard 8-1 1/8 wall, top plate plus a very top plate lapped 5 1/2 past one end, 2-ply 2x10 header tight under the top plate between the kings, flat header sill under it, double jacks, double flat sill, cripples at each end of the opening and on 16 in layout, double stud at one end. Assumed: the two header plies sit flush with the two wall faces.' };
};
})();

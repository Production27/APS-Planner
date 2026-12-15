/* EasyFrame (EstiFrame / Simpson Strong-Tie) infeed / outfeed table, as installed at APS. Modelled clean, like new.
   Formed red sheet-metal deck sections with flush grey rollers in real slots, matte black back fence with a chunky end
   block at the saw, dark-grey legs (box head with trapezoid end plates under the deck, formed upright, raked base angles
   with a caster + levelling foot), and on the infeed: aluminium pusher track along the fence, red pusher carriage and
   the drive motor under the saw end. Matched to refs/new-1215 close-ups and refs/saw-3.jpg.

   opts:
     length   inches along X (default 252 infeed, 156 outfeed)
     side     'infeed' (default; saw end is +X) | 'outfeed' (saw end is -X)
     pusher   true on infeed: pusher carriage on the track (animate(t) runs it toward the saw)
     motor    true on infeed: drive motor under the saw end
     barReach how far the pusher bar reaches past the saw end at t=1 (default 14; saw-line sets it to ~2.5 in short of the blade)
     rollers  [d,...] roller positions from the saw end (default 70, 100, then every 46)
     legs     [x,...] leg positions measured from the saw end (default: 6.5, 62, then every 72, last 14 from the far end)
   Layout: runs along X, centred. Fence face z=-10 (track face z=-8.2 on the infeed), deck front z=+5, deck top y=36.
   Static geometry is merged per part and material (about 30 draw calls). See easyframe-table.notes.md. */
APS3D.models['easyframe-table'] = function(T, kit, opts){
  opts = opts || {}; const M = kit.mat, mesh = kit.mesh;
  const outfeed = opts.side === 'outfeed';
  const len = opts.length || (outfeed ? 156 : 252);
  const TOP = 36, SK = 5.5, ZF = 5, ZFENCE = -10, ZB = -13.5, x0 = -len/2, x1 = len/2;
  const sawEnd = outfeed ? x0 : x1, dir = outfeed ? 1 : -1;       // dir: from the saw end into the table
  const group = new T.Group(), parts = {};

  /* ---- local helpers ---- */
  // profile (shape x = +Z, shape y = up) run along +X from 0 to len (kit.alongX mirrors Z, so a local version)
  function AX(shape, L){ const g = new T.ExtrudeGeometry(shape, {depth:L, bevelEnabled:false, curveSegments:6}); g.rotateY(-Math.PI/2); g.translate(L,0,0); return g; }
  // small fasteners are drawn as instances (one draw call per geometry+material)
  const instList = new Map();
  function inst(geo, mat, x, y, z, ry){ const k = geo.uuid+'|'+mat.uuid; let e = instList.get(k); if(!e){ e = {geo, mat, items:[]}; instList.set(k, e); } e.items.push([x, y, z, ry||0]); }
  function flushInst(){ const d = new T.Object3D(); instList.forEach(e=>{ const im = new T.InstancedMesh(e.geo, e.mat, e.items.length); e.items.forEach((p,i)=>{ d.position.set(p[0],p[1],p[2]); d.rotation.set(0,p[3],0); d.updateMatrix(); im.setMatrixAt(i, d.matrix); }); im.castShadow = false; im.receiveShadow = true; im.frustumCulled = false; group.add(im); }); }
  // merge every plain mesh under root into one mesh per material (keeps root as the named part)
  function mergePart(root){ root.updateMatrixWorld(true); const inv = root.matrixWorld.clone().invert(), buckets = new Map(), gone = [], m4 = new T.Matrix4();
    root.traverse(o=>{ if(!o.isMesh || o.isInstancedMesh || Array.isArray(o.material) || o.userData.keep) return; const k = o.material.uuid+(o.castShadow?'c':'')+(o.receiveShadow?'r':'');
      let b = buckets.get(k); if(!b){ b = {mat:o.material, cast:o.castShadow, recv:o.receiveShadow, order:o.renderOrder, pos:[], nor:[], uv:[]}; buckets.set(k, b); }
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); g.applyMatrix4(m4.multiplyMatrices(inv, o.matrixWorld)); const n = g.attributes.position.count;
      b.pos.push(g.attributes.position.array); b.nor.push(g.attributes.normal.array); b.uv.push(g.attributes.uv ? g.attributes.uv.array : new Float32Array(n*2)); gone.push(o); g.dispose(); });
    gone.forEach(o=>o.parent && o.parent.remove(o));
    const cat = (arrs)=>{ let n = 0; arrs.forEach(a=>n += a.length); const out = new Float32Array(n); let i = 0; arrs.forEach(a=>{ out.set(a, i); i += a.length; }); return out; };
    buckets.forEach(b=>{ const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(cat(b.pos), 3)); g.setAttribute('normal', new T.BufferAttribute(cat(b.nor), 3)); g.setAttribute('uv', new T.BufferAttribute(cat(b.uv), 2));
      const m = new T.Mesh(g, b.mat); m.castShadow = b.cast; m.receiveShadow = b.recv; m.renderOrder = b.order; root.add(m); }); return root; }

  /* ---- local materials ---- */
  const red = new T.MeshPhysicalMaterial({color:kit.red, roughness:.48, metalness:.05, clearcoat:.25, clearcoatRoughness:.45});   // clean crimson powder coat (Karl: no wear or dirt)
  const char = new T.MeshStandardMaterial({color:'#62656a', roughness:.6, metalness:.18, emissive:0x323337});
  const charDark = new T.MeshStandardMaterial({color:'#44474d', roughness:.6, metalness:.15});
  const fenceMat = new T.MeshStandardMaterial({color:'#18181b', roughness:.82, metalness:.1});        // plain matte black
  const rollMat = new T.MeshStandardMaterial({color:'#8f9298', roughness:.55, metalness:.55});
  const zinc = new T.MeshStandardMaterial({color:'#dbdce0', roughness:.38, metalness:.38, emissive:0x696969});
  const wheelMat = new T.MeshStandardMaterial({color:'#393739', roughness:.7});
  const dark = M.slot;

  /* ---- local textures (one shared material each, so the decals merge) ---- */
  const decalMat = (c, opacity, rough)=>new T.MeshStandardMaterial({map:kit.tex(c), transparent:true, opacity:opacity, roughness:rough, depthWrite:false, polygonOffset:true, polygonOffsetFactor:-2});
  const plane = (w, h, mat, parent)=>{ const m = new T.Mesh(new T.PlaneGeometry(w, h), mat); m.castShadow = false; m.receiveShadow = false; parent.add(m); return m; };
  const tabMat = decalMat(kit.canvas(160,200,(g,w,h)=>{ g.clearRect(0,0,w,h); g.strokeStyle='rgba(30,8,8,.85)'; g.lineWidth=4; g.setLineDash([16,9]);   // laser-cut tab outline under each roller
    g.beginPath(); g.moveTo(22,8); g.lineTo(22,h-22); g.moveTo(w-22,8); g.lineTo(w-22,h-22); g.stroke(); g.setLineDash([]); g.strokeStyle='rgba(235,235,235,.8)'; g.lineWidth=3;
    g.beginPath(); g.moveTo(22,h-34); g.lineTo(22,h-18); g.lineTo(40,h-18); g.moveTo(w-22,h-34); g.lineTo(w-22,h-18); g.lineTo(w-40,h-18); g.stroke(); }), 1, .5);

  /* ---- red deck: formed inverted-U sections with real roller slots ---- */
  const t = .13, r = .7;
  function uShape(){ const s = new T.Shape();                                   // (z, y) full section: back wall, top, front skirt, return lip
    s.moveTo(ZB, TOP-SK); s.lineTo(ZB, TOP-.15); s.quadraticCurveTo(ZB, TOP, ZB+.15, TOP); s.lineTo(ZF-r, TOP); s.absarc(ZF-r, TOP-r, r, Math.PI/2, 0, true); s.lineTo(ZF, TOP-SK+.2); s.quadraticCurveTo(ZF, TOP-SK, ZF-.2, TOP-SK); s.lineTo(ZF-1.2, TOP-SK);
    s.lineTo(ZF-1.2, TOP-SK+t); s.lineTo(ZF-t, TOP-SK+t); s.lineTo(ZF-t, TOP-r); s.absarc(ZF-r, TOP-r, r-t, 0, Math.PI/2, false); s.lineTo(ZB+t, TOP-t); s.lineTo(ZB+t, TOP-SK); s.closePath(); return s; }
  function frontShape(zs){ const s = new T.Shape();                              // front strip only (beside a roller slot): top from zs to the nose + skirt
    s.moveTo(zs, TOP-t); s.lineTo(zs, TOP); s.lineTo(ZF-r, TOP); s.absarc(ZF-r, TOP-r, r, Math.PI/2, 0, true); s.lineTo(ZF, TOP-SK+.2); s.quadraticCurveTo(ZF, TOP-SK, ZF-.2, TOP-SK); s.lineTo(ZF-1.2, TOP-SK);
    s.lineTo(ZF-1.2, TOP-SK+t); s.lineTo(ZF-t, TOP-SK+t); s.lineTo(ZF-t, TOP-r); s.absarc(ZF-r, TOP-r, r-t, 0, Math.PI/2, false); s.closePath(); return s; }
  function backShape(ze){ const s = new T.Shape(); s.moveTo(ZB, TOP-SK); s.lineTo(ZB, TOP); s.lineTo(ze, TOP); s.lineTo(ze, TOP-t); s.lineTo(ZB+t, TOP-t); s.lineTo(ZB+t, TOP-SK); s.closePath(); return s; }
  const SLOT_W = 3.7, SLOT_Z0 = ZFENCE+.4, SLOT_Z1 = ZF-2.2, ROLL_R = 1.4;
  // section seams every 96 in from the far end; the last (saw-end) piece is whatever is left; a roller every 48 in
  const seams = [], rollers = [];
  for(let d = 52; d < len - 30; d += 96){ seams.push(sawEnd + dir*d); }           // first seam 52 from the saw end (saw-3.jpg overlay), then every 96
  // rollers from the saw end, read from the saw-3.jpg overlay: first just past the second leg, second 30 further, then ~46 apart
  (opts.rollers || (function(){ const r = [70, 100]; for(let d = 146; d < len - 6; d += 46) r.push(d); return r; })()).forEach(d=>{ if(d < len - 4) rollers.push(sawEnd + dir*d); });
  const cuts = [];                                                                // x intervals of plain deck
  { const edges = [[x0,'end'],[x1,'end']]; seams.forEach(x=>{ if(x>x0+1 && x<x1-1) edges.push([x,'seam']); }); rollers.forEach(x=>{ edges.push([x-SLOT_W/2,'slotA'],[x+SLOT_W/2,'slotB']); });
    edges.sort((a,b)=>a[0]-b[0]); for(let i=0;i<edges.length-1;i++){ const a=edges[i], b=edges[i+1]; if(a[1]==='slotA') continue; cuts.push([a[0]+(a[1]==='seam'?.05:0), b[0]-(b[1]==='seam'?.05:0)]); } }
  parts.deck = kit.group(group);
  const US = uShape(), FS = frontShape(SLOT_Z1), BS = backShape(SLOT_Z0);
  cuts.forEach(c=>{ mesh(AX(US, c[1]-c[0]), red, c[0],0,0, parts.deck); });
  rollers.forEach(x=>{ mesh(AX(FS, SLOT_W), red, x-SLOT_W/2,0,0, parts.deck); mesh(AX(BS, SLOT_W), red, x-SLOT_W/2,0,0, parts.deck); });
  seams.forEach(x=>{ if(x>x0+1 && x<x1-1) mesh(new T.BoxGeometry(.12, SK-.3, ZF-ZB-.5), dark, x, TOP-SK/2-.1, (ZF+ZB)/2, parts.deck, false); });
  // end caps (formed closed ends); the saw end has the round access hole seen in saw-1.jpg
  [sawEnd].forEach(x=>{ const cap = new T.Shape();                                // far end is left open (table-leg-closeup.jpg); saw end closed cap.moveTo(ZB+t, TOP-SK+.1); cap.lineTo(ZB+t, TOP-t); cap.lineTo(ZF-r, TOP-t); cap.lineTo(ZF-t, TOP-r); cap.lineTo(ZF-t, TOP-SK+.1); cap.closePath();
    const isSaw = x === sawEnd; if(isSaw){ const h = new T.Path(); h.absarc(ZF-4.2, TOP-SK/2, .75, 0, Math.PI*2, true); cap.holes.push(h); }
    const g = new T.ExtrudeGeometry(cap, {depth:t, bevelEnabled:false}); g.rotateY(-Math.PI/2); mesh(g, red, x===x0 ? x0+t+.02 : x1-.02, 0, 0, parts.deck);
    if(isSaw) mesh(kit.cyl(.74,.3,'x',16), dark, x===x0 ? x0+.5 : x1-.5, TOP-SK/2, ZF-4.2, parts.deck, false); });
  // laser-cut tab outlines on the skirt under each roller, rivets at the seams
  rollers.forEach(x=>{ const d = plane(3.6, 4.2, tabMat, parts.deck); d.position.set(x, TOP-3.1, ZF+.014); });
  const rivet = kit.cyl(.14,.06,'z',8);
  seams.forEach(x=>{ if(x>x0+1 && x<x1-1) [-.7,.7].forEach(dx=>[TOP-1.8, TOP-4.2].forEach(y=>inst(rivet, dark, x+dx, y, ZF+.02))); });
  mergePart(parts.deck);

  /* ---- rollers ---- */
  parts.rollers = kit.group(group);
  const rg = kit.cyl(ROLL_R, SLOT_Z1-SLOT_Z0-.5, 'z', 28), axle = kit.cyl(.3, SLOT_Z1-SLOT_Z0+.6, 'z', 10), well = new T.BoxGeometry(SLOT_W-.05, .1, SLOT_Z1-SLOT_Z0);
  rollers.forEach(x=>{ const zc = (SLOT_Z0+SLOT_Z1)/2; for(const sign of [-1,1]){
      mesh(kit.cyl(ROLL_R*.89,.15,'z',24),zinc,x,TOP+.3-ROLL_R,zc+sign*((SLOT_Z1-SLOT_Z0)/2-.19),parts.rollers);
      mesh(kit.cyl(ROLL_R*.54,.21,'z',18),dark,x,TOP+.3-ROLL_R,zc+sign*((SLOT_Z1-SLOT_Z0)/2-.12),parts.rollers);
    }
    mesh(rg, rollMat, x, TOP+.3-ROLL_R, zc, parts.rollers); mesh(axle, zinc, x, TOP+.3-ROLL_R, zc, parts.rollers, false); mesh(well, dark, x, TOP-3.4, zc, parts.rollers, false); });
  mergePart(parts.rollers);

  /* ---- black back fence: plain rectangular box beam, flat face (saw-3.jpg, saw-left-quarter.jpg) ---- */
  parts.fence = kit.group(group);
  const FH = 6.8, FD = 3.5;
  const fs = kit.rshape(FD, FH-.04, .3);                                       // (z, y) section
  const fseams = [x0]; seams.slice().sort((a,b)=>a-b).forEach(x=>{ if(x>x0+1 && x<x1-1) fseams.push(x); }); fseams.push(x1);
  for(let i=0;i<fseams.length-1;i++){ const a = fseams[i]+.04, b = fseams[i+1]-.04; mesh(AX(fs, b-a), fenceMat, a, TOP+FH/2+.02, ZFENCE-FD/2, parts.fence); }
  // end block at the saw: a slightly taller black block (saw-front.jpg), short end cap on the outfeed
  if(outfeed) mesh(kit.rbox(2, FH+.8, FD+.6, .3, .1), fenceMat, sawEnd + dir*1, TOP+(FH+.8)/2, ZFENCE-FD/2, parts.fence);
  else { mesh(kit.rbox(7, FH+1.2, FD+1.4, .35, .12), fenceMat, sawEnd + dir*3.5, TOP+(FH+1.2)/2, ZFENCE-FD/2-.7, parts.fence);
    mesh(kit.rbox(3.5, 1.6, FD+2.2, .3, .1), fenceMat, sawEnd + dir*5.2, TOP+FH+1.6, ZFENCE-FD/2-.9, parts.fence); }
  mergePart(parts.fence);

  /* ---- legs (refs/new-1215/table-leg-closeup.jpg, leg-foot-pedal.jpg) ----
     Seen from the end of the table the head is a trapezoid: full deck depth under the red deck, tapering to the
     upright. Seen from the front it is a pair of open cheek plates with vertical sides. Upright: plain formed tube.
     Base: two angles either side of the upright running front to back with raked ends; caster at the front end,
     levelling foot at the back end (the leg at the saw end has levelling feet at both ends). */
  const CX = 6.2, CZ = 8.5, ZC = (ZF+ZB)/2, HX = CX+.06, HH = 10.4, HV = 1.5, HZ0 = ZB+.3, HZ1 = ZF-.3;
  const BZ0 = -30, BZ1 = 5, BY0 = 2.8, BW = 3, BX = CX/2+.12;
  const COLY0 = BY0+.4, COLY1 = TOP-SK-2.07;
  const colGeo = kit.rbox(CX, COLY1-COLY0, CZ, .35, .12);
  const endShape = (function(){ const q = new T.Shape(); q.moveTo(ZC-CZ/2, 0); q.lineTo(ZC+CZ/2, 0); q.lineTo(HZ1, HH-HV); q.lineTo(HZ1, HH); q.lineTo(HZ0, HH); q.lineTo(HZ0, HH-HV); q.closePath();
    // Square punches through both cheeks of the folded leg head.
    for(const side of [-1,1])for(const [offset,y] of [[7.65,9],[6.5,7.05],[5.22,7.05],[4.85,2.15]]){
      const z=ZC+side*offset,r=.205,p=new T.Path();
      p.moveTo(z-r,y-r);p.lineTo(z-r,y+r);p.lineTo(z+r,y+r);p.lineTo(z+r,y-r);p.closePath();q.holes.push(p);
    }
    return q; })();
  const endGeo = new T.ExtrudeGeometry(endShape, {depth:.2, bevelEnabled:false}); endGeo.rotateY(-Math.PI/2);   // trapezoid in the z-y plane, x from 0 to .2
  const angleShape = (function(){ const q = new T.Shape(), r = 4.6; q.moveTo(BZ0, 0); q.lineTo(BZ1, 0); q.lineTo(BZ1,BW*.13); q.lineTo(BZ1-r, BW); q.lineTo(BZ0+r, BW); q.lineTo(BZ0,BW*.13); q.closePath(); return q; })();   // raked ends
  const angleGeo = new T.ExtrudeGeometry(angleShape, {depth:.2, bevelEnabled:false}); angleGeo.rotateY(-Math.PI/2);
  const flangeGeo = new T.BoxGeometry(1.5, .2, BZ1-BZ0-.4);
  const bolt = kit.cyl(.36,.2,'x',8), boltZ = kit.cyl(.34,.18,'z',8), hole = new T.BoxGeometry(.06,.36,.36), holeZ = new T.BoxGeometry(.36,.36,.06);
  const padGeo = kit.lathe([[0,0],[1.9,0],[2.05,.18],[1.7,.55],[.7,.75],[.7,1],[0,1]], 16), rodGeo = kit.cyl(.3, BY0+3, 'y', 8), nutGeo = kit.cyl(.56,.4,'y',6);
  const wheelGeo = kit.lathe([[.42,-.5],[1.16,-.5],[1.32,-.39],[1.35,0],[1.32,.39],[1.16,.5],[.42,.5]],20).rotateZ(Math.PI/2), forkGeo = AX(new T.Shape([new T.Vector2(-1.05,0),new T.Vector2(-.67,1.33),new T.Vector2(.83,1.33),new T.Vector2(.08,-.29),new T.Vector2(-.77,-.49)]),.13), plateGeo = new T.BoxGeometry(CX+1.2, .25, 4.2);
  const washer=kit.cyl(.48,.09,'x',16),rim=kit.cyl(.68,1.08,'x',18),casterAxle=kit.cyl(.27,1.84,'x',6);
  const flangeTop=kit.rbox(HX+.4,.21,HZ1-HZ0,.099,.04);
  const stud=kit.cyl(.16,1.34,'y',12), lock=kit.cyl(.33,.33,'y',6), ringTop=kit.cyl(.44,.09,'y',16);
  parts.legs = kit.group(group);
  function leg(x, sawLeg){ const g = kit.group(parts.legs, x, 0, 0), hy = TOP-SK-HH;
    mesh(colGeo, char, 0, (COLY0+COLY1)/2, ZC, g);                                                                     // upright
    [-1,1].forEach(sx=>{ mesh(endGeo, char, sx>0 ? HX/2+.2 : -HX/2, hy, 0, g);                                       // trapezoid end plates

      for(const z of [ZC-2.85,ZC+2.85])for(const y of [hy+HH-3.85,hy+HH-7.92]){
        inst(washer,zinc,x+sx*(HX/2+.24),y,z);
        inst(bolt,zinc,x+sx*(HX/2+.37),y,z);
      }
    });
    mesh(flangeTop,char,0,TOP-SK-.105,ZC,g);
    for(const z of [HZ0+1.18,HZ1-1.18])for(const dx of [-1.54,1.54]){
      inst(stud,zinc,x+dx,TOP-SK-.82,z);
      inst(lock,zinc,x+dx,TOP-SK-.46,z);
      inst(ringTop,zinc,x+dx,TOP-SK-.25,z);
    }
    [-1,1].forEach(sx=>{ mesh(angleGeo, char, sx>0 ? BX+.2 : -BX, BY0, 0, g);                                       // base angles
      mesh(flangeGeo, char, sx*(BX-.65), BY0+.1, (BZ0+BZ1)/2, g);
      [ZC-2.9, ZC+2.9, ZC-7.8, ZC-11, ZC-13.3].forEach(z=>inst(bolt, zinc, x+sx*(BX+.25), BY0+1.5, z)); [BZ1-8, BZ0+8].forEach(z=>inst(hole, dark, x+sx*(BX+.22), BY0+1.5, z)); });
    for(const side of [-1,1]){
      mesh(new T.BoxGeometry(.12,.21,BZ1-BZ0-8),char,side*(BX+.13),BY0+BW-.1,(BZ1+BZ0)/2,g);
    }
    const foot = z=>{
      mesh(kit.cyl(.85,.17,'y',16),zinc,0,1,z,g);
      mesh(kit.cyl(.68,.14,'y',16),zinc,0,BY0+.29,z,g);
      for(let i=0;i<6;i++)mesh(kit.cyl(.334,.056,'y',10),zinc,0,1.21+i*.16,z,g);
 mesh(plateGeo, char, 0, BY0+.12, z, g); mesh(rodGeo, zinc, 0, (BY0+3)/2+.6, z, g); mesh(padGeo, M.rubber, 0, 0, z, g); inst(nutGeo, zinc, x, BY0+.5, z); inst(nutGeo, zinc, x, BY0-.3, z); };
    const caster = z=>{ mesh(plateGeo, char, 0, BY0+.12, z, g); 
      for(const dx of [-.73,.6])mesh(forkGeo,zinc,dx,1.35,z,g);
      mesh(kit.cyl(1.04,.25,'y',18),zinc,0,BY0-.13,z,g);
      mesh(rim,zinc,0,1.35,z-.5,g);
      mesh(casterAxle,zinc,0,1.35,z-.5,g); mesh(wheelGeo, wheelMat, 0, 1.35, z-.5, g); };
    foot(BZ0+2.6); if(sawLeg) foot(BZ1-2.6); else caster(ZC+1.45);                       // caster below the front half of the upright (table-leg-closeup.jpg)
    return g; }
  let legX = opts.legs; if(!legX){ legX = [6.5, 55]; for(let d = 127; d < len-14; d += 72) legX.push(d); if(len - legX[legX.length-1] > 60) legX.push(len-14); }
  legX.forEach((d,i)=>leg(sawEnd + dir*d, i===0 && !opts.legs));
  // under-deck aluminium stringer tying the legs together
  if(legX.length>1) mesh(AX(kit.rshape(1.5, 3, .12), Math.max(1,Math.max(...legX)-Math.min(...legX))), M.alu, Math.min(...legX.map(d=>sawEnd+dir*d)), TOP-SK-1.6, -6.2, parts.legs);
  mergePart(parts.legs);

  /* ---- pusher (infeed; saw-left-quarter.jpg, saw-right-quarter.jpg, saw-front.jpg) ----
     Red open sheet-metal carriage straddling the black fence beam, with a roller on a cross rod riding the beam top.
     In front of the beam an aluminium extrusion (about 3 x 1.75) lies on the deck from the carriage to just past the
     table end across the saw's left fence to just short of the blade (saw-front.jpg), ending in an angle bracket, with a
     small flat roller on top. Only seen in those photos with
     the carriage parked ~5 ft from the saw; whether the bar moves with the carriage is not known (modelled as one
     assembly: in saw-3.jpg neither the carriage nor the bar is near the saw). Rest pose = parked at the far end (t=0, as in
     saw-3.jpg); animate(1) = the close-up photo pose, bar reaching the saw. */
  let pusher = null; const PARK = 58, pushFar = sawEnd + dir*(len-14), pushNear = sawEnd + dir*PARK, EXD = 3, EXH = 1.75;
  if(opts.pusher !== false && !outfeed){ pusher = kit.group(group, pushFar, 0, 0); parts.pusher = pusher; const zf = ZFENCE;
    // carriage
    mesh(kit.rbox(11, .25, FD+4.2, .1, .04), red, 0, TOP+FH+1.4, zf-FD/2+1.9, pusher);
    [-1,1].forEach(s=>mesh(kit.rbox(.25, FH+1.2, FD+4.2, .08, .03), red, s*5.4, TOP+FH/2+1.2, zf-FD/2+1.9, pusher));
    mesh(kit.rbox(11, FH-.6, .25, .08, .03), red, 0, TOP+FH/2+1.9, zf+3.8, pusher);
    [-2.6, 2.6].forEach(x=>mesh(new T.BoxGeometry(2.4, 1, .05), dark, x, TOP+FH-.6, zf+3.95, pusher, false));          // slots in the front face
    mesh(kit.cyl(.3, 10.8, 'x', 10), zinc, 0, TOP+FH+.9, zf-FD/2, pusher, false); mesh(kit.cyl(1, 2.6, 'x', 18), M.plasticBlack, 0, TOP+FH+.95, zf-FD/2, pusher);
    // extrusion bar on the deck in front of the beam, out to just past the table end
    const REACH = opts.barReach == null ? 14 : opts.barReach, L = PARK + REACH, ex = new T.Shape(); ex.moveTo(0,0); ex.lineTo(EXD,0); ex.lineTo(EXD,EXH); ex.lineTo(0,EXH); ex.closePath();
    const xs = -dir*5.5, xe = -dir*L;                                                                     // carriage front .. saw end (local x)
    mesh(AX(ex, L-5.5), M.alu, Math.min(xs,xe), TOP+.02, zf, pusher);
    [.35, EXD-.35].forEach(z=>mesh(AX(kit.rshape(.22,.05,.02), L-5.7), dark, Math.min(xs,xe)+.1, TOP+EXH+.03, zf+z, pusher, false));   // two slots on top

    // Perforated stop plate and stiffening webs on the end of the moving bar.
    const tip=kit.group(pusher,xe,TOP+EXH+.035,zf+EXD/2);
    const stop=kit.rshape(2.56,3.29,.18);
    for(const y of [-.81,.81]){
      const hole=new T.Path();hole.absellipse(0,y,.47,.51,0,Math.PI*2,true);stop.holes.push(hole);
    }
    const plate=AX(stop,.27);
    const p=plate.attributes.position;
    for(let j=0;j<p.count;j++)p.setX(j,p.getX(j)+p.getY(j)*.57);
    plate.computeVertexNormals();
    mesh(plate,zinc,-1.32,1.86,0,tip);
    mesh(kit.rbox(3.52,.25,2.96,.09,.03),M.alu,-1.76,.14,0,tip);
    const gusset=new T.Shape();gusset.moveTo(-2.18,.21);gusset.lineTo(-.21,3.47);gusset.lineTo(-.21,.21);gusset.closePath();
    mesh(new T.BoxGeometry(L-5.65,.16,.028),dark,(xs+xe)/2,TOP+.96,zf+EXD+.011,pusher);
    for(const sign of [-1,1]){
      mesh(new T.ExtrudeGeometry(gusset,{depth:.17,bevelEnabled:false}),M.alu,0,0,sign*1.18-.085,tip);
      mesh(kit.cyl(.23,.16,'y',6),zinc,-2.68,.32,sign*.74,tip);
      mesh(new T.BoxGeometry(L-5.65,.055,.065),zinc,(xs+xe)/2,TOP+.96+sign*.13,zf+EXD+.014,pusher);
    }
    mesh(kit.lathe([[.37,0],[1.01,0],[1.24,.15],[1.29,.39],[1.24,.62],[1.02,.77],[.37,.77]],30),wheelMat,-5.14,.045,0,tip);
    mesh(new T.TorusGeometry(.71,.085,6,20).rotateX(Math.PI/2),zinc,-5.14,.79,0,tip);
    mesh(kit.cyl(.71,.15,'y',20),zinc,-5.14,.82,0,tip);
    mesh(kit.cyl(.4,.26,'y',6),dark,-5.14,1,0,tip);
    mergePart(pusher); }

  /* ---- drive motor + gearbox under the saw end (infeed) ---- */
  // sits just inboard of the saw-end leg, clear of its head flare, top ~1.5 in under the deck (saw-3.jpg close-up)
  if(opts.motor !== false && !outfeed){ const mg = kit.group(group, sawEnd + dir*24.5, TOP-SK-5.6, -4.1); parts.motor = mg;
    mesh(kit.cyl(3.3, 5.6, 'x', 22), M.plasticBlack, dir*2.2,0,0, mg); for(let i=-2;i<=2;i++) mesh(kit.cyl(3.45,.35,'x',22), M.plasticBlack, dir*2.2+i*1.05,0,0, mg, false);
    mesh(kit.cyl(3.4,1,'x',22), M.char, dir*5.4, 0, 0, mg); mesh(kit.rbox(4.6, 7.8, 7, .5, .2), M.plasticBlack, -dir*2.6, .2, 0, mg);
    mesh(kit.rbox(2.6,2.6,2.2,.3,.1), M.plasticBlack, dir*2.2, 3.6, 0, mg); mesh(kit.rbox(5.2, 7.8, .3, .1, .05), charDark, -dir*2.6, 2.8, -3.6, mg); mergePart(mg); }

  flushInst();
  function animate(tt){ if(pusher){ tt = Math.max(0, Math.min(1, tt)); pusher.position.x = pushFar + (pushNear - pushFar)*tt; } }
  return {group, parts, animate,
    dims:{length:len, deckTop:TOP, deckDepth:ZF-ZFENCE, skirt:SK, fenceTop:TOP+FH, fenceFaceZ:ZFENCE, trackFaceZ:outfeed?ZFENCE:ZFENCE+EXD, frontZ:ZF, backZ:ZB, sawEndX:sawEnd, footFrontZ:BZ1, footBackZ:BZ0},
    notes:'Sizes scaled from refs/saw-1..3.jpg and the EasyFrame photos in refs/easyframe (no published dimensions found). See easyframe-table.notes.md.'};
};

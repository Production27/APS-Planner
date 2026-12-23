/* EasyFrame (EstiFrame / Simpson Strong-Tie) infeed / outfeed table, as installed at APS. Modelled clean, like new.
   Formed red sheet-metal deck sections with flush grey rollers in real slots, matte black back fence with a chunky end
   block at the saw, dark-grey legs (box head with trapezoid end plates under the deck, formed upright, raked base angles
   with a caster + levelling foot), and on the infeed: aluminium pusher track along the fence, red pusher carriage and
   the drive motor under the saw end. Matched to refs/new-1215 close-ups and refs/saw-3.jpg.

   opts:
     length   inches along X (default 240 infeed, 156 outfeed)
     side     'infeed' (default; saw end is +X) | 'outfeed' (saw end is -X)
     pusher   true on infeed: pusher carriage on the track (animate(t) runs it toward the saw)
     motor    true on infeed: drive units and printer behind the saw end
     cabinetFeed   include service leads to the cabinet glands when installed
     barReach how far the pusher bar reaches past the saw end at t=1 (default 14; saw-line sets it to 3.4 in short of the blade)
     stopShort optional reduction in travel (inches), keeps bar length fixed
     rollers  [d,...] roller positions from the saw end (infeed 59.4 to 221.8 at 23.2 pitch, 156 outfeed 26/49/73/97/124/148)
     legs     [x,...] leg positions measured from the saw end (default: six infeed, four outfeed)
   Layout: runs along X, centred. Fence face z=-10 (track face z=-7 on the infeed), deck front z=+7.2, deck top y=36.
   Static geometry is merged per part and material (batched draw calls). See saw-line.notes.md. */
APS3D.models['easyframe-table'] = function*(T, kit, opts){
  opts = opts || {}; const M = kit.mat, mesh = kit.mesh;
  const outfeed = opts.side === 'outfeed';
  const len = opts.length || (outfeed ? 156 : 240);
  const TOP = 36, SK = 4.4, ZF = 7.2, ZFENCE = -10, ZB = -13.5, x0 = -len/2, x1 = len/2;
  const sawEnd = outfeed ? x0 : x1, dir = outfeed ? 1 : -1;       // dir: from the saw end into the table
  const group = new T.Group(), parts = {};

  /* ---- local helpers ---- */
  // profile (shape x = +Z, shape y = up) run along +X from 0 to len (kit.alongX mirrors Z, so a local version)
  function AX(shape, L){ const g = new T.ExtrudeGeometry(shape, {depth:L, bevelEnabled:false, curveSegments:6}); g.rotateY(-Math.PI/2); g.translate(L,0,0); return g; }
  // Batch repeated hardware with its parent to keep part isolation and bounds accurate.
  function inst(geo,mat,x,y,z){mesh(geo,mat,x,y,z,parts.legs||parts.deck);}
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

  // Keep bevels but use a coarse quarter arc on small stamped pieces.
  const formed=(w,h,d,r,b=.055)=>{
    b=Math.min(b,w*.45,h*.45,d*.45);
    return kit.extrude(kit.rshape(w-2*b,h-2*b,Math.max(.015,r-b)),d,
      {bevel:b,bevelSegments:1,curveSegments:2});
  };

  /* ---- local materials ---- */
  const red = new T.MeshPhysicalMaterial({color:'#994645', roughness:.53, metalness:.05, clearcoat:.25, clearcoatRoughness:.45});   // clean crimson powder coat (Karl: no wear or dirt)
  const char = new T.MeshStandardMaterial({color:'#55565a', roughness:.6, metalness:.18, emissive:0x272729});
  const charDark = new T.MeshStandardMaterial({color:'#44474d', roughness:.6, metalness:.15});
  const fenceMat = new T.MeshStandardMaterial({color:'#303034', emissive:0x141416, roughness:.64, metalness:.1});        // plain matte black
  const rollMat = new T.MeshStandardMaterial({color:'#9a9fa3', roughness:.68, metalness:.16});
  const zinc = new T.MeshStandardMaterial({color:'#dbdce0', roughness:.38, metalness:.38, emissive:0x414245});
  const guideTyre=kit.plastic('#67666a',{roughness:.6});
  const wheelMat = new T.MeshStandardMaterial({color:'#692529', roughness:.7});
  const dark = M.slot;

  /* ---- local textures (one shared material each, so the decals merge) ---- */
  const decalMat = (c, opacity, rough)=>new T.MeshStandardMaterial({map:kit.tex(c), transparent:true, opacity:opacity, roughness:rough, depthWrite:false, polygonOffset:true, polygonOffsetFactor:-2});
  const plane = (w, h, mat, parent)=>{ const m = new T.Mesh(new T.PlaneGeometry(w, h), mat); m.castShadow = false; m.receiveShadow = false; parent.add(m); return m; };
  const tabMat = decalMat(kit.canvas(160,200,(g,w,h)=>{ g.clearRect(0,0,w,h); g.strokeStyle='rgba(30,8,8,.85)'; g.lineWidth=4; g.setLineDash([16,9]);   // laser-cut tab outline under each roller
    g.beginPath(); g.moveTo(22,8); g.lineTo(22,h-22); g.moveTo(w-22,8); g.lineTo(w-22,h-22); g.stroke(); g.setLineDash([]); g.strokeStyle='rgba(235,235,235,.8)'; g.lineWidth=3;
    g.beginPath(); g.moveTo(22,h-34); g.lineTo(22,h-18); g.lineTo(40,h-18); g.moveTo(w-22,h-34); g.lineTo(w-22,h-18); g.lineTo(w-40,h-18); g.stroke(); }), 1, .5);

  /* ---- red deck: formed inverted-U sections with real roller slots ---- */
  const t = .1875, r = 1.05;
  function uShape(){ const s = new T.Shape();                                   // (z, y) full section: back wall, top, front skirt, return lip
    s.moveTo(ZB, TOP-SK); s.lineTo(ZB, TOP-.15); s.quadraticCurveTo(ZB, TOP, ZB+.15, TOP); s.lineTo(ZF-r, TOP); s.absarc(ZF-r, TOP-r, r, Math.PI/2, 0, true); s.lineTo(ZF, TOP-SK+.2); s.quadraticCurveTo(ZF, TOP-SK, ZF-.2, TOP-SK); s.lineTo(ZF-1.2, TOP-SK);
    s.lineTo(ZF-1.2, TOP-SK+t); s.lineTo(ZF-t, TOP-SK+t); s.lineTo(ZF-t, TOP-r); s.absarc(ZF-r, TOP-r, r-t, 0, Math.PI/2, false); s.lineTo(ZB+t, TOP-t); s.lineTo(ZB+t, TOP-SK); s.closePath(); return s; }
  function frontShape(zs){ const s = new T.Shape();                              // front strip only (beside a roller slot): top from zs to the nose + skirt
    s.moveTo(zs, TOP-t); s.lineTo(zs, TOP); s.lineTo(ZF-r, TOP); s.absarc(ZF-r, TOP-r, r, Math.PI/2, 0, true); s.lineTo(ZF, TOP-SK+.2); s.quadraticCurveTo(ZF, TOP-SK, ZF-.2, TOP-SK); s.lineTo(ZF-1.2, TOP-SK);
    s.lineTo(ZF-1.2, TOP-SK+t); s.lineTo(ZF-t, TOP-SK+t); s.lineTo(ZF-t, TOP-r); s.absarc(ZF-r, TOP-r, r-t, 0, Math.PI/2, false); s.closePath(); return s; }
  function backShape(ze){ const s = new T.Shape(); s.moveTo(ZB, TOP-SK); s.lineTo(ZB, TOP); s.lineTo(ze, TOP); s.lineTo(ze, TOP-t); s.lineTo(ZB+t, TOP-t); s.lineTo(ZB+t, TOP-SK); s.closePath(); return s; }
  const SLOT_W = 2.2, SLOT_Z0 = ZFENCE+.28, SLOT_Z1 = ZF-1.82, ROLL_R = .93;
  const seams = [], rollers = [];
  // Joints over the supports in 164639 and 165024. Keep custom lengths modular.
  const bays=[46,93,141,188,236];
  if(outfeed && len>64)seams.push(sawEnd+dir*52);
  if(outfeed && len>110)seams.push(sawEnd+dir*102);
  if(!outfeed)for(const d of bays)if(d<len-12)seams.push(sawEnd+dir*d);
  for(let d=outfeed?146:284;d<len-12;d+=48)seams.push(sawEnd+dir*d);
  // Estimated near bays follow the infeed pitch, clear of the leg and seam
  // centres at 52/54 and 102. Keep the visible far pair at 124 and 148.
  const layout=outfeed?[26,49,73,97]:Array.from({length:8},(_,i)=>59.4+i*23.2);
  for(let d=outfeed?124:247;d<len-(outfeed?4:24);d+=24) layout.push(d);
  (opts.rollers || layout.filter(d=>d<len-4)).forEach(d=>{
    if(d>SLOT_W/2 && d<len-SLOT_W/2) rollers.push(sawEnd+dir*d);
  });
  const cuts = [];                                                                // x intervals of plain deck
  { const edges = [[x0,'end'],[x1,'end']]; seams.forEach(x=>{ if(!rollers.some(rx=>Math.abs(rx-x)<SLOT_W/2+.05)) edges.push([x,'seam']); }); rollers.forEach(x=>{ edges.push([x-SLOT_W/2,'slotA'],[x+SLOT_W/2,'slotB']); });
    edges.sort((a,b)=>a[0]-b[0]); for(let i=0;i<edges.length-1;i++){ const a=edges[i], b=edges[i+1]; if(a[1]==='slotA') continue; cuts.push([a[0]+(a[1]==='seam'?.05:0), b[0]-(b[1]==='seam'?.05:0)]); } }
  parts.deck = kit.group(group);
  const US = uShape(), FS = frontShape(SLOT_Z1), BS = backShape(SLOT_Z0);
  const punched=outfeed && len>=46 && cuts.some(([a,b])=>b===x1 && a<x1-3.12);
  cuts.forEach(([a,b])=>{
    const finish=punched && b===x1?x1-3.12:b;
    if(finish>a)mesh(AX(US,finish-a),red,a,0,0,parts.deck);
    if(finish<b)mesh(AX(frontShape(ZB),b-finish),red,finish,0,0,parts.deck);
  });
  const returnRed=kit.paint("#802929");
  rollers.forEach(x=>{ mesh(AX(FS, SLOT_W), red, x-SLOT_W/2,0,0, parts.deck); mesh(AX(BS, SLOT_W), returnRed, x-SLOT_W/2,0,0, parts.deck); });
  seams.forEach(x=>{ for(const dx of [-.24,.24]) mesh(new T.BoxGeometry(.18,SK-.38,ZF-ZB-2),red,x+dx,TOP-SK/2,(ZF+ZB)/2,parts.deck); });
  // Under-tray rear return and row of fixings, visible through the open ends.
  for(let x=x0+4;x<x1;x+=12){
    mesh(kit.cyl(.21,.23,'z',6),zinc,x,32.51,ZB+.25,parts.deck);
  }
  // The white bridge plate overlaps the open tray at each side of the saw.
  for(const z of [ZB+.5,ZF-.6]) mesh(new T.BoxGeometry(len,.24,.86),red,0,TOP-SK+.16,z,parts.deck);
  if(punched){
    // 142520 and leg close-up. Punched end return, no cap across roller bay.
    const tab=kit.rshape(3.12,SK-t,.12);
    for(const dy of [-1.12,1.12]){
      const h=new T.Path();h.absarc(.52,dy,.3,0,Math.PI*2,true);tab.holes.push(h);
    }
    mesh(kit.extrude(tab,t,{bevel:0,curveSegments:7}),red,x1-1.56,TOP-(SK+t)/2,ZB+t/2,parts.deck);
    mesh(new T.BoxGeometry(46,.186,2.16),red,x1-23,31.71,ZB+1.1,parts.deck);
    mesh(kit.tube([[x1-4,32.3,ZB+1.2],[x1-13,29.86,ZB+1.16],[x1-28,29.28,ZB+1.1],[x1-46,32.16,ZB+1.2]],.09,{segments:18,radial:6}),char,0,0,0,parts.deck);
    for(const off of [4.5,13,18,24,31,37,43]){
      mesh(kit.cyl(.24,.35,'z',6),zinc,x1-off,32.22,ZB+.29,parts.deck);
      mesh(kit.cyl(.23,.48,'y',6),zinc,x1-off,31.54,ZF-.57,parts.deck);
    }
  }
  // laser-cut tab outlines on the skirt under each roller, rivets at the seams
  rollers.forEach(x=>{ const d = plane(2.83, 3.04, tabMat, parts.deck); d.position.set(x, TOP-2.72, ZF+.014); });
  const rivet = kit.cyl(.103,.06,'z',8);
  seams.forEach(x=>{ if(x>x0+1 && x<x1-1) [-.7,.7].forEach(dx=>[TOP-1.8, TOP-3.81].forEach(y=>inst(rivet, charDark, x+dx, y, ZF+.02))); });
  const cableEnd=punched?x1-46:x1;
  for(let x=x0;x<cableEnd-.01;x+=48){
    const l=Math.min(48,cableEnd-x);
    mesh(kit.tube([[x,32,-12.8],[x+l*.5,29.72,-12.55],[x+l,32,-12.8]],.118,{segments:10,radial:5}),M.rubber,0,0,0,parts.deck);
    mesh(new T.BoxGeometry(.4,.64,1.1),zinc,x+.33,31.53,-12.63,parts.deck);
  }
  mergePart(parts.deck);

  yield;
  /* ---- rollers ---- */
  parts.rollers = kit.group(group);
  const rollerSteel=new T.MeshStandardMaterial({color:0x959b9f,roughness:.49,metalness:.24,emissive:0x303436});
  const rg = kit.cyl(ROLL_R, SLOT_Z1-SLOT_Z0-.85, 'z', 28), axle = kit.cyl(.3, SLOT_Z1-SLOT_Z0+.6, 'z', 10);
  rollers.forEach(x=>{ x+=.125; const zc = (SLOT_Z0+SLOT_Z1)/2; for(const sign of [-1,1]){
      mesh(kit.cyl(ROLL_R*.94,.15,'z',24),char,x,TOP+.03-ROLL_R,zc+sign*((SLOT_Z1-SLOT_Z0)/2-.36),parts.rollers);
      mesh(kit.cyl(ROLL_R*.54,.21,'z',18),dark,x,TOP+.03-ROLL_R,zc+sign*((SLOT_Z1-SLOT_Z0)/2-.29),parts.rollers);
    }
    mesh(rg, rollerSteel, x, TOP+.03-ROLL_R, zc, parts.rollers); mesh(axle, zinc, x, TOP+.03-ROLL_R, zc, parts.rollers, false); });
  const amber=kit.plastic('#efbb4e');
  rollers.forEach(x=>{
    x+=.125; mesh(kit.cyl(.66,.085,'z',16),amber,x,TOP+.03-ROLL_R,SLOT_Z1-.17,parts.rollers);
    for(const z of [SLOT_Z0-.23,SLOT_Z1+.22]){
      mesh(new T.BoxGeometry(2.38,2.6,.16),red,x,TOP-1.5,z,parts.rollers);
      mesh(kit.cyl(.32,.26,'z',6),charDark,x,TOP+.03-ROLL_R,z,parts.rollers);
      const sign=z<0?-1:1;
      mesh(kit.cyl(.39,.095,'z',16),zinc,x,TOP+.03-ROLL_R,z+sign*.135,parts.rollers);
      mesh(kit.cyl(.28,.245,'z',6),zinc,x,TOP+.03-ROLL_R,z+sign*.283,parts.rollers);
    }
  });
  mergePart(parts.rollers);

  yield;
  /* ---- black back fence: plain rectangular box beam, flat face (saw-3.jpg, saw-left-quarter.jpg) ---- */
  parts.fence = kit.group(group);
  const FH = 5.25, FD = 3.5;
  const fs = kit.rshape(FD, FH-.04, .41);                                       // (z, y) section
  const flat=(shape,d)=>kit.extrude(shape,d,{bevel:0,curveSegments:5});
  const circle=(s,x,y,r)=>{const h=new T.Path();h.absarc(x,y,r,0,2*Math.PI,true);s.holes.push(h);};
  const slot=(s,x,y,w,h)=>{
    const path=new T.Path(kit.rshape(w,h,Math.min(w,h)/2).getPoints(5).map(v=>v.add(new T.Vector2(x,y))));
    s.holes.push(path);
  };
  const fseams=outfeed?[x0,...seams.filter(x=>x<x1-9.5),x1-9.5]:[x0,x1-10];
  for(let i=1;i<fseams.length;i++){
    const a=fseams[i-1]+.035,b=fseams[i]-.035;
    if(b>a)mesh(AX(fs,b-a),fenceMat,a,TOP+FH/2+.02,ZFENCE-FD/2,parts.fence);
  }
  if(outfeed){
    mesh(new T.BoxGeometry(.13,5.13,3.28),charDark,x0+.065,38.625,-11.75,parts.fence);
    mesh(new T.BoxGeometry(.15,5.11,3.24),charDark,x1-9.54,38.625,-11.75,parts.fence);
  }else{
    // 164737: open-bottom print window, bridge and separate narrow upper slot.
    const block=kit.group(parts.fence,x1-5,TOP,ZFENCE);
    block.scale.y=FH/6.8;
    const face=new T.Shape();
    face.moveTo(-5,0);face.lineTo(-.285,0);face.lineTo(-.285,4.16);
    face.absarc(0,4.16,.285,Math.PI,0,true);face.lineTo(.285,0);face.lineTo(5,0);
    face.lineTo(5,6.3);face.lineTo(2.34,6.3);face.lineTo(2.34,7.31);
    face.quadraticCurveTo(2.34,7.55,2,7.55);face.lineTo(-2,7.55);
    face.quadraticCurveTo(-2.34,7.55,-2.34,7.31);face.lineTo(-2.34,6.3);face.lineTo(-5,6.3);face.closePath();
    slot(face,0,5.82,.218,1.51);
    mesh(flat(face,.18),fenceMat,0,0,-.09,block);
    for(const side of [-1,1]){
      mesh(new T.BoxGeometry(4.65,5.96,3.31),fenceMat,side*2.66,2.98,-1.85,block);
      mesh(new T.BoxGeometry(.25,.18,.25),dark,side*2.42,6.3,-.13,block);
      const cover=new T.Shape([[-3.5,5.44],[-3.5,6.5],[-3.28,6.8],[-.23,6.8],[0,6.53],[0,5.78],[-.16,5.78],[-.16,6.44],[-.31,6.59],[-3.2,6.59],[-3.34,6.42],[-3.34,5.44]].map(a=>new T.Vector2(...a)));
      mesh(AX(cover,2.42),fenceMat,side*3.77-1.21,0,0,block);
      mesh(new T.BoxGeometry(.14,.82,3.48),fenceMat,side*2.18,7.12,-1.91,block);
    }
    mesh(new T.BoxGeometry(4.38,.18,3.48),fenceMat,0,6.81,-1.91,block);
    mesh(new T.BoxGeometry(.66,6.5,.28),dark,0,3.25,-.56,block);
    mesh(new T.BoxGeometry(.052,4.05,.03),rollMat,.04,2.11,-.408,block);
    mesh(kit.cyl(.086,.21,'z',12),charDark,0,5.93,-.32,block);
    mesh(kit.cyl(.054,.022,'z',10),dark,0,5.93,-.21,block);
    // Guide and timing belt run on the wall side, clear of the lumber face.
    const run=Math.max(.1,len-18);
    // Radiused folded cap over the belt, with an open rear slot for the clamp.
    const cover=new T.Shape();
    cover.moveTo(-13.36,41.24);cover.lineTo(-15.89,41.24);
    cover.quadraticCurveTo(-16.27,41.24,-16.27,40.86);
    cover.lineTo(-16.27,40.62);cover.lineTo(-16.14,40.62);
    cover.quadraticCurveTo(-16.14,41.11,-15.89,41.11);
    cover.lineTo(-13.36,41.11);cover.closePath();
    mesh(AX(cover,run+2.5),fenceMat,x0+1.75,0,0,parts.fence);
    for(const z of [-13.87,-16.02])mesh(new T.BoxGeometry(run,1.35,.15),M.rubber,-6,39.8,z,parts.fence);
    for(const x of [x0+3,x1-15]){
      mesh(kit.cyl(1.07,1.76,'y',22),charDark,x,39.8,-14.945,parts.fence);
      for(const y of [38.85,40.75])mesh(kit.cyl(1.19,.12,'y',20),zinc,x,y,-14.945,parts.fence);
      for(let i=0;i<6;i++)mesh(kit.cyl(.127,.16,'y',6),dark,x+Math.cos(i*Math.PI/3),40.85,-14.945+Math.sin(i*Math.PI/3),parts.fence);
    }
    for(const y of [37.1,40.78])mesh(kit.cyl(.27,len-12,'x',10),charDark,-6,y,-13.8,parts.fence);
    for(const x of [x0+5,x0+19,x1-27,x1-13]){
      mesh(new T.BoxGeometry(1.68,.78,.81),charDark,x,37.24,-14.33,parts.fence);
      mesh(kit.cyl(.21,.4,'z',10),zinc,x,37.24,-14.87,parts.fence);
    }
  }
  mergePart(parts.fence);
  yield;

  /* Webbed heads and raked legs. The close-up outfeed end has a rear pad.
     Other positions have a front pad and wheels tucked behind it (164654, 164845). */
  const CX = 5.85, CZ = 8.5, ZC = (ZF+ZB)/2, HX = CX+.06, HH = 9.2, HV = 1.5, HZ0 = ZB+.3, HZ1 = ZF-.3;
  const BZ0 = -26, BZ1 = 6.95, BY0 = 4.05, BW = 3.25, BX = CX/2+.12;
  const COLY0 = BY0+.4, COLY1 = TOP-SK-2.07;
  const colGeo = kit.extrude(kit.rshape(CX,CZ,.23),COLY1-COLY0,{bevel:0,curveSegments:3}).rotateX(Math.PI/2);
  const endShape = (function(){ const q = new T.Shape(); q.moveTo(ZC-CZ/2, 0); q.lineTo(ZC+CZ/2, 0); q.lineTo(HZ1, HH-HV); q.lineTo(HZ1, HH); q.lineTo(HZ0, HH); q.lineTo(HZ0, HH-HV); q.closePath();
    // Square punches through both cheeks of the folded leg head.
    for(const side of [-1,1])for(const [offset,y] of [[8.6,8.25],[7.65,6.5],[5.9,6.5],[4.85,2.15]]){
      const z=ZC+side*offset,r=.205,p=new T.Path();
      p.moveTo(z-r,y-r);p.lineTo(z-r,y+r);p.lineTo(z+r,y+r);p.lineTo(z+r,y-r);p.closePath();q.holes.push(p);
    }
    return q; })();
  const endGeo = kit.extrude(endShape,.20,{bevel:.033,bevelSegments:1,curveSegments:2}).translate(0,0,.1); endGeo.rotateY(-Math.PI/2);   // trapezoid in the z-y plane, x from -.2 to 0
  const angleShape = (function(){ const q = new T.Shape(), r = 4.6; q.moveTo(BZ0, 0); q.lineTo(BZ1, 0); q.lineTo(BZ1,BW*.19); q.quadraticCurveTo(BZ1,.85,BZ1-.28,.99); q.lineTo(BZ1-r, BW); q.lineTo(BZ0+r, BW); q.lineTo(BZ0,BW*.13); q.closePath(); return q; })();   // raked ends
  const angleGeo = new T.ExtrudeGeometry(angleShape, {depth:.2, bevelEnabled:false,curveSegments:3}); angleGeo.rotateY(-Math.PI/2);
  const flangeGeo = new T.BoxGeometry(1.5, .2, BZ1-BZ0-.4);
  const bolt = kit.cyl(.35,.25,'x',6), boltZ = kit.cyl(.34,.18,'z',8), hole = new T.BoxGeometry(.06,.36,.36);
  const padGeo=kit.lathe([[0,0],[2.2,0],[2.32,.095],[2.32,.23],[2.25,.34],[1.95,.46],[1.42,.61],[.93,.7],[.67,.69],[.54,.58],[0,.58]],24);
  const nutGeo=kit.cyl(.5,.32,'y',6);
  const wheelGeo = kit.lathe([[.42,-.5],[1.26,-.5],[1.46,-.39],[1.49,0],[1.46,.39],[1.26,.5],[.42,.5]],20).rotateZ(Math.PI/2), forkGeo = AX(new T.Shape([new T.Vector2(-1.1,.09),new T.Vector2(-.62,2.05),new T.Vector2(1.24,2.05),new T.Vector2(.03,-.31),new T.Vector2(-.44,-.55),new T.Vector2(-.93,-.38)]),.13), plateGeo = new T.BoxGeometry(CX+.44, .19, 4.65);
  const washer=new T.CylinderGeometry(.428,.428,.09,10,1,true).rotateZ(Math.PI/2),rim=kit.cyl(.84,1.08,'x',18),casterAxle=kit.cyl(.27,1.84,'x',6);
  const flangeTop=new T.BoxGeometry(HX+.4,.21,HZ1-HZ0);
  const stud=kit.cyl(.16,1.34,'y',12), lock=kit.cyl(.33,.33,'y',6), ringTop=new T.CylinderGeometry(.44,.44,.09,10,1,true);
  parts.legs = kit.group(group);
  function leg(x, frontFoot, rearFoot){ const g = kit.group(parts.legs, x, 0, 0), hy = TOP-SK-HH;
    const raised=Math.abs(x-sawEnd)<4, BY0=raised?6:4.05;
    const lift=BY0-4.05;
    mesh(colGeo,char,0,(COLY0+COLY1+lift)/2,ZC,g).scale.y=1-lift/(COLY1-COLY0);                                                                     // upright
    [-1,1].forEach(sx=>{ mesh(endGeo, char, sx>0 ? HX/2+.2 : -HX/2, hy, 0, g);                                       // trapezoid end plates

      for(const z of [ZC-2.85,ZC+2.85])for(const y of [hy+HH-2.9,hy+HH-6.9]){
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
      [ZC-2.9, ZC+2.9, ZC-7.8, ZC-13.3].forEach(z=>inst(bolt, zinc, x+sx*(BX+.25), BY0+1.5, z)); [BZ1-8, BZ0+8].forEach(z=>inst(hole, dark, x+sx*(BX+.22), BY0+1.5, z)); });
    for(const side of [-1,1]){
      mesh(new T.BoxGeometry(.12,.21,BZ1-BZ0-8),char,side*(BX+.13),BY0+BW-.1,(BZ1+BZ0)/2,g);
    }
    // Thin turned edges and short weld beads at the knee and the base.
    for(const side of [-1,1]){
      mesh(kit.cyl(.072,CZ-.35,'z',6),char,side*(CX/2+.035),BY0+BW,ZC,g);
      mesh(kit.cyl(.066,CZ-.39,'z',6),char,side*(CX/2+.04),hy,ZC,g);
    }
    // Folded mounting ears, splayed off the two cheeks at the top.
    for(const sx of [-1,1]){
      if(Math.abs(x+sx*5.9)>len/2)continue;
      const ear=new T.Shape();
      ear.moveTo(0,0);ear.lineTo(2.84,6.6);ear.lineTo(2.84,8);ear.lineTo(0,8);ear.closePath();
      for(const [u,v] of [[.46,2.65],[2.04,7.12]]){
        const p=new T.Path();p.absarc(u,v,.21,0,Math.PI*2,true);ear.holes.push(p);
      }
      const a=mesh(kit.extrude(ear,.18,{bevel:0,curveSegments:4}),char,sx*(HX/2+.11),hy+1.18,ZC+4,g);
      a.rotation.y=sx>0?-.18:Math.PI+.18;
      mesh(new T.BoxGeometry(2.96,.2,5),char,sx*(HX/2+1.36),TOP-SK-.1,ZC+3,g);
      inst(boltZ,zinc,x+sx*(HX/2+1.15),hy+6.7,ZC+4.38);
    }
    function foot(z){
      mesh(new T.BoxGeometry(CX,.19,1.74),char,0,BY0+.1,z-Math.sign(z)*3.19,g);
      const tray=kit.rshape(CX+.46,4.65,.12);
      for(const dx of [-1.32,0,1.32]){
        const h=new T.Path();h.absarc(dx,0,.32,0,Math.PI*2,true);tray.holes.push(h);
      }
      mesh(kit.extrude(tray,.19,{bevel:0,curveSegments:4}).rotateX(-Math.PI/2),char,0,BY0+.1,z,g);
      const tip=BY0+(raised&&!outfeed?1.2:raised?1.19:1.28);
      mesh(kit.cyl(.302,tip-.71,'y',16),zinc,0,(tip+.71)/2,z,g);
      if(raised&&!outfeed){
        mesh(kit.cyl(.58,.09,'y',16),zinc,0,BY0+.24,z,g);
        inst(nutGeo,zinc,x,BY0+.45,z);
      }
      for(const side of [-1,1]){
        mesh(kit.cyl(.102,4.58,'z',8),char,side*(BX+.04),BY0+.17,z,g);
        mesh(kit.cyl(.063,4.5,'z',6),zinc,side*(BX-.09),BY0+.22,z,g);
      }
      mesh(padGeo,outfeed?char:rollMat,0,0,z,g);
      mesh(kit.cyl(.51,.44,'y',6),zinc,0,.82,z,g);
      mesh(kit.cyl(.29,.09,'y',12,.235),zinc,0,tip+.04,z,g);
      if(outfeed){
        mesh(kit.cyl(.55,.29,'y',16),charDark,-.86,.648,z+1.16,g);
        mesh(kit.cyl(.32,.14,'y',6),char,-.86,.84,z+1.16,g);
      }
      mesh(kit.cyl(.41,.13,'y',12),zinc,0,1.1,z,g);
      inst(nutGeo,zinc,x,BY0-.19,z);
      const ridge=new T.CylinderGeometry(.317,.305,.056,10,1,true);
      for(let y=tip-.05;y>1.17;y-=.109)mesh(ridge,rollMat,0,y,z,g);
    }
    function caster(z,turn,dx=0,underside=false){
      if(dx){
        mesh(new T.BoxGeometry(3.24,.22,3.1),char,dx+1,BY0+.1,z,g);
        for(const dz of [-1,1]){
          mesh(kit.cyl(.27,.22,'y',6),zinc,dx+1.1,BY0+(underside?-.105:.32),z+dz,g);
        }
      }else mesh(plateGeo,char,0,BY0+.12,z,g);
      const cg=kit.group(g,dx,1.73+lift,z);cg.rotation.y=turn;
      for(const dx of [-.73,.6])mesh(forkGeo,zinc,dx,0,0,cg);
      mesh(kit.cyl(1.04,.4,'y',16),zinc,0,2.11,0,cg);
      mesh(new T.CylinderGeometry(1.085,1.085,.077,16,1,true),charDark,0,2.14,0,cg);
      for(const sx of [-1,1]){
        mesh(washer,zinc,sx*.784,0,-.5,cg);
        mesh(kit.cyl(.108,.145,'x',8),char,sx*.68,1.26,.31,cg);
      }
      mesh(rim,zinc,0,0,-.5,cg);
      mesh(kit.cyl(.33,1.62,'x',12),char,0,0,-.5,cg);mesh(casterAxle,zinc,0,0,-.5,cg);
      mesh(wheelGeo,wheelMat,0,0,-.5,cg);
    }
    if(raised)for(const sign of [-1,1]){
      mesh(new T.BoxGeometry(.21,2.58,1.54),char,sign*(BX+.05),5.19,-20.25,g);
      inst(bolt,zinc,x+sign*(BX+.25),6.46,-20.25);
    }
    if(frontFoot)foot(BZ1-2.33);
    else if(!outfeed)mesh(plateGeo,char,0,BY0+.1,BZ1-2.33,g);
    if(rearFoot)foot(BZ0+2.33);
    if(!outfeed && x===sawEnd-2.5)caster(1.65,-.45,-4.13);
    else if(frontFoot&&raised)caster(1.67,-.46,-1.55,true);
    else if(frontFoot)caster(.62,.78,-.98,true);
    else caster(3.93,.51);
    if(!rearFoot)caster(BZ0+4.7,.32);
  }
  let legX=opts.legs;
  if(!legX){
    legX=[outfeed?2.6:2.5];
    if(len>77)legX.push(outfeed?54:46);
    for(let d=outfeed?102:93;d<len-23;d+=48)legX.push(d);
    if(len-legX[legX.length-1]>26)legX.push(len-(outfeed?5.5:4));
    if(!outfeed && len===240)legX=[2.5,...bays];
  }
  legX.forEach((d,i)=>{
    const frontFoot=outfeed?i<legX.length-1:i<2||i%2===1||d===188;
    leg(sawEnd+dir*d,frontFoot,!frontFoot);
  });
  if(legX.length>1){
    const start=Math.min(...legX),end=Math.max(...legX);
    const tie=kit.paint('#838489');
    mesh(kit.cyl(.5,end-start,'x',14),tie,sawEnd+dir*(end+start)/2,4.58,-20.25,parts.legs);
    for(const d of legX)for(const sign of [-1,1])
      inst(kit.cyl(.66,.22,'x',12),tie,sawEnd+dir*d+sign*(BX+.3),4.58,-20.25);
  }
  mergePart(parts.legs);
  yield;

  // Moving assembly. 165024 gives centre to tip 53 in, tail 6.7 beyond the shell.
  let pusher=null;
  const EXD=3, PARK=38, pushFar=sawEnd+dir*(len-19.7),pushNear=sawEnd+dir*(PARK+(opts.stopShort||0));
  const alu=new T.MeshStandardMaterial({color:'#c5c7ca',roughness:.43,metalness:.32,emissive:0x343537});
  function extrusionSection(){
    // Four undercut T slots, corner bores, centre bore and twin lips on each face.
    const profile=new T.Shape();
    for(let i=0;i<4;i++){
      const angle=i*Math.PI/2,c=Math.cos(angle),s=Math.sin(angle);
      for(const [a,b] of [[-.8,.85],[-.58,.85],[-.54,.81],[-.5,.85],[-.19,.85],[-.19,.69],[-.43,.69],[-.43,.58],[-.19,.32],[.19,.32],[.43,.58],[.43,.69],[.19,.69],[.19,.85],[.5,.85],[.54,.81],[.58,.85],[.8,.85]]){
        const z=a*c+b*s,y=b*c-a*s;
        if(!i&&a===-.8)profile.moveTo(z,y);else profile.lineTo(z,y);
      }
    }
    profile.closePath();circle(profile,0,0,.151);
    for(const a of [-.654,.654])for(const b of [-.654,.654])circle(profile,a,b,.122);
    return profile;
  }
  if(opts.pusher!==false && !outfeed){
    pusher=parts.pusher=kit.group(group,pushFar,.16,0);
    const L=PARK+(opts.barReach==null?14:opts.barReach);
    mesh(AX(extrusionSection(),L+18.7),alu,-18.7,37.25,-7.85,pusher);
    for(const [y,z,h,d] of [[37.25,-7.04,.255,.05],[38.05,-7.85,.05,.255]])
      mesh(new T.BoxGeometry(L+18.5,h,d),rollMat,(L-18.7)/2,y,z,pusher);
    // Formed inverted U, open ends and bottom return lip fastened into the track.
    const width=23.25, base=38.09, rise=6.05, bend=base+rise;
    const panel=kit.rshape(width,rise,.1);
    for(const sx of [-1,1]){
      slot(panel,sx*5.34,-.11,6.73,1.36);
      for(const y of [1.06,2.47])circle(panel,sx*10.12,y-rise/2,.218);
    }
    mesh(flat(panel,.185),red,0,base+rise/2,-6.61,pusher);
    const roof=new T.Shape();roof.moveTo(-6.52,0);
    roof.absarc(-6.94,0,.42,0,Math.PI/2,false);roof.lineTo(-16.12,.42);
    roof.absarc(-16.12,0,.42,Math.PI/2,Math.PI,false);
    roof.lineTo(-16.355,0);
    roof.absarc(-16.12,0,.235,Math.PI,Math.PI/2,true);roof.lineTo(-6.94,.235);
    roof.absarc(-6.94,0,.235,Math.PI/2,0,true);roof.closePath();
    mesh(AX(roof,width),red,-width/2,bend,0,pusher);
    mesh(new T.BoxGeometry(width,.185,2.85),red,0,38.19,-7.945,pusher);
    const rear=kit.rshape(width,rise,.105);
    for(const sx of [-1,1])slot(rear,sx*5.34,-.58,6.73,1.36);
    mesh(flat(rear,.185),red,0,base+rise/2,-16.4475,pusher);
    mesh(new T.BoxGeometry(width-.06,.15,9.37),red,0,bend+.15,-11.53,pusher);
    const dome=kit.lathe([[0,0],[.211,0],[.214,.04],[.155,.111],[.08,.13],[0,.13]],12);
    for(const sign of [-1,1]){
      for(const [z,pitch] of [[-8.01,3.2],[-15.06,2.64]])for(const i of [1,3]){
        mesh(dome,charDark,sign*i*pitch,bend+.42,z,pusher);
        mesh(kit.cyl(.069,.024,'y',6),dark,sign*i*pitch,bend+.55,z,pusher);
      }
      for(const dx of [10.12,3.36]){
        const x=sign*dx, y=42.59;
        mesh(kit.cyl(.335,.066,'z',18),zinc,x,y,-6.49,pusher);
        mesh(kit.cyl(.262,.22,'z',6),zinc,x,y,-6.36,pusher);
        mesh(kit.cyl(.173,.067,'z',14),char,x,y,-6.22,pusher);
      }
    }
    function wheel(x,y,z,scale){
      const w=kit.group(pusher,x,y,z);w.scale.setScalar(scale);
      mesh(kit.lathe([[.68,0],[.94,0],[1.13,.085],[1.22,.3],[1.2,.51],[1.07,.72],[.9,.795],[.69,.795],[.68,0]],24),guideTyre,0,0,0,w);
      mesh(kit.cyl(.73,.62,'y',24),charDark,0,.37,0,w);
      const hub=new T.Shape();
      hub.absarc(0,0,.714,0,Math.PI*2,false);
      circle(hub,0,0,.352);
      for(let i=0;i<8;i++){
        const a=i*2*Math.PI/8;
        const opening=new T.Path();
        for(const [r,da] of [[.412,-.22],[.61,-.26],[.65,-.19],[.65,.19],[.61,.26],[.412,.22]]){
          const u=r*Math.sin(a+da),v=r*Math.cos(a+da);
          if(da===-.22)opening.moveTo(u,v);else opening.lineTo(u,v);
        }
        opening.closePath();hub.holes.push(opening);
      }
      mesh(flat(hub,.125).rotateX(-Math.PI/2),rollMat,0,.751,0,w);
      mesh(kit.cyl(.39,.13,'y',16),zinc,0,.796,0,w);
      mesh(kit.cyl(.31,.25,'y',6),zinc,0,.982,0,w);
      mesh(kit.cyl(.142,.14,'y',10),rollMat,0,1.104,0,w);
    }
    const urethane=kit.paint("#747579");
    for(const x of [-10.12,10.12]){
      mesh(kit.cyl(.407,9.73,'z',14),zinc,x,42.49,-11.52,pusher);
      mesh(kit.lathe([[.37,-1.1],[1.32,-1.1],[1.4,-1],[1.4,1],[1.32,1.1],[.37,1.1]],24).rotateX(Math.PI/2),urethane,x,42.49,-11.74,pusher);
      mesh(kit.cyl(.65,2.26,'z',18),rollMat,x,42.49,-11.74,pusher);
      for(const z of [-12.85,-10.63]){
        mesh(new T.TorusGeometry(1.25,.037,4,24),rollMat,x,42.49,z,pusher);
        mesh(kit.cyl(.51,.24,'z',12),char,x,42.49,z,pusher);
      }
      wheel(x,38.29,-8.38,.88);
      mesh(kit.cyl(.126,1.46,'y',12),charDark,x,39,-8.38,pusher);
      for(let j=0;j<7;j++)mesh(new T.CylinderGeometry(.141,.135,.025,12,1,true),dark,x,39.36+.054*j,-8.38,pusher);
      mesh(kit.cyl(.29,.34,'y',6),zinc,x*.76,38.45,-7.81,pusher);
    }
    // One exposed T-slot stud immediately ahead of the return in 142543.
    mesh(kit.cyl(.272,.069,'y',14),zinc,11.985,38.13,-7.85,pusher);
    mesh(kit.cyl(.122,.94,'y',12),zinc,11.985,38.42,-7.85,pusher);
    for(let j=0;j<11;j++)mesh(new T.CylinderGeometry(.14,.127,.027,12,1,true),rollMat,11.985,38.24+j*.059,-7.85,pusher);
    // Short return clamps the back wall to the outer span of the timing belt.
    const clampY=39.8-pusher.position.y;
    mesh(new T.BoxGeometry(4.72,1.46,.82),charDark,0,clampY,-16.34,pusher);
    for(const dx of [-1.54,1.54])mesh(kit.cyl(.23,.29,'z',6),zinc,dx,clampY,-16.88,pusher);
    // End angle, perforated sloping bridge and rear stiffener.
    mesh(new T.BoxGeometry(1.43,.115,1.44),alu,L-5.15,38.138,-8.15,pusher);
    mesh(kit.cyl(.136,1.16,'y',12),zinc,L-5.15,38.64,-8.15,pusher);
    wheel(L-5.15,38.195,-8.15,1.025);
    const tip=kit.group(pusher,L-.1,38.1,-7.91);
    mesh(new T.BoxGeometry(2.65,.19,1.71),alu,-1.325,.095,0,tip);
    const stopFace=kit.rshape(1.71,3.05,.06);
    for(const y of [-.86,.86])circle(stopFace,0,y,.157);
    mesh(flat(stopFace,.19).rotateY(Math.PI/2),alu,-.095,1.525,0,tip);
    const bridge=kit.rshape(3.86,1.79,.05);
    for(const x of [-.96,.96])circle(bridge,x,0,x>0?.655:.49);
    mesh(kit.extrude(bridge,.205,{bevel:.018,bevelSegments:1,curveSegments:14}).rotateX(-Math.PI/2),alu,-1.31,1.63,0,tip).rotation.z=.835;
    const web=new T.Shape([[-4.65,.09],[-1.52,3.05],[0,3.05],[-2.78,.09]].map(a=>new T.Vector2(...a)));
    mesh(flat(web,.18),rollMat,0,0,-.86,tip);
    // Folded return runs down the back of the channel, visible from the saw.
    mesh(new T.BoxGeometry(.17,4.69,.21),alu,-.086,.7,-.91,tip);
    mesh(new T.BoxGeometry(.67,.17,.22),alu,-.335,2.97,-.91,tip);
    mesh(kit.cyl(.295,.072,'y',12),charDark,-.735,.22,0,tip);
    mesh(kit.cyl(.094,.018,'y',6),dark,-.735,.262,0,tip);
    mesh(new T.BoxGeometry(1.43,.095,.27),alu,-.815,3.015,-.815,tip);
    mergePart(pusher);
  }

  // 164711, 164722, 164741, 164745. Coordinates referenced to the end of the tray.
  if(opts.motor!==false && !outfeed){
    const mg=parts.motor=kit.group(group,x1,0,0);
    function box(w,h,d,x,y,z,mat=char,r=0){
      return mesh(r?formed(w,h,d,r,.07):new T.BoxGeometry(w,h,d),mat,x,y,z,mg);
    }
    function cyl(r,l,axis,x,y,z,mat=rollMat,n=16){
      return mesh(kit.cyl(r,l,axis,n),mat,x,y,z,mg);
    }
    function lead(pts,r=.14,mat=M.rubber){
      mesh(kit.tube(pts,r,{segments:20,radial:6}),mat,0,0,0,mg);
    }
    // 164639 and 142500. Lower geared unit on a folded bracket behind the leg.
    box(.25,14.1,6.13,-.29,24.53,-13.92,charDark);
    box(1.94,.23,6.13,-1.13,31.46,-13.92,charDark);
    box(2.67,6.58,6.39,-1.73,19.45,-13.92,fenceMat,.36);
    cyl(3.03,5.32,'x',-5.63,19.45,-13.92,M.plasticBlack,24);
    for(let i=0;i<12;i++){
      const a=i*Math.PI/6;
      box(4.81,.22,.22,-5.63,19.45+3*Math.cos(a),-13.92+3*Math.sin(a),fenceMat).rotation.x=a;
    }
    cyl(2.41,.81,'x',-8.63,19.45,-13.92,fenceMat,24);
    box(2.83,1.43,3.2,-6.91,22.35,-13.92,charDark,.16);
    for(const y of [17.13,21.77])for(const z of [-16.24,-11.6])
      cyl(.24,.26,'x',-3.17,y,z,char,6);
    for(const z of [-15.82,-12.02]){
      cyl(.41,.1,'y',-1.36,31.31,z,zinc,12);
      cyl(.31,.28,'y',-1.36,31.15,z,zinc,6);
    }
    lead([[-6.9,22.91,-14],[-7.32,26,-15],[-9.45,30,-16],[-10.6,33.93,-17.8]],.19);
    // Rear servo and right-angle drive.
    box(14,.4,10,-15,34,-18.52);
    for(const x of [-19,-10])box(.36,5,8,x,31.5,-17.4);
    cyl(2.42,5.88,'x',-18.7,37.44,-19.6,char);
    for(let i=0;i<30;i++){
      const a=i*Math.PI/15;
      box(5.3,.38,.11,-18.7,37.44+2.51*Math.cos(a),-19.6+2.51*Math.sin(a),rollMat).rotation.x=a;
    }
    for(const x of [-21.57,-15.86]){
      cyl(2.64,.39,'x',x,37.44,-19.6,rollMat,26);
      for(const sy of [-1,1])for(const sz of [-1,1])cyl(.18,.65,'x',x,37.44+sy*1.62,-19.6+sz*1.62,charDark,6);
    }
    const cast=new T.MeshStandardMaterial({color:'#a9abad',metalness:.32,roughness:.56});
    box(4.67,5.1,5.36,-13.33,37.39,-19.6,cast,.44);
    for(const side of [-1,1]){
      box(.38,4.47,5.1,-13.33+side*2.22,37.39,-19.6,cast,.17);
      cyl(.23,.09,'y',-13.33+side*1.72,39.95,-21.65,charDark,12);
    }
    cyl(1.68,1.1,'z',-13.33,37.39,-22.66,cast,24);
    box(3.86,.17,3.85,-13.33,39.94,-19.57,cast,.11);
    cyl(1.04,4.36,'z',-14.39,37.74,-16,charDark);
    cyl(.69,2.6,'y',-15,37.57,-15.55);
    const guard=kit.rshape(4.72,3.6,.13);
    for(const dx of [-1.65,1.65])circle(guard,dx,0,.32);
    mesh(flat(guard,.2).rotateX(-Math.PI/2),char,-15,41.37,-15.57,mg);
    box(4.72,1.18,.17,-15,40.73,-17.28);
    for(const x of [-16.65,-13.35])cyl(.24,.21,'z',x,40.66,-17.41,zinc,6);
    box(3.19,1.54,2.98,-21.65,40.19,-19.7,fenceMat,.18);
    const smoke=new T.MeshStandardMaterial({color:'#525860',metalness:.17,roughness:.24,transparent:true,opacity:.78});
    box(3.28,.37,2.82,-21.65,41.03,-19.7,smoke,.14);
    box(2.93,.29,2.53,-21.65,41.23,-19.7,smoke,.14);
    for(const x of [-22.99,-20.31])for(const z of [-20.81,-18.59]){
      cyl(.17,.32,'y',x,41.32,z,charDark,12);
      cyl(.092,.018,'y',x,41.485,z,dark,6);
    }
    const led=new T.MeshBasicMaterial({color:'#90ff25'});
    for(const z of [-20.26,-19.88,-19.5,-19.12]){
      cyl(.165,.09,'x',-20.23,41.23,z,charDark,12);
      cyl(.11,.081,'x',-20.17,41.23,z,led,12);

    }
    for(const z of [-18.72,-20.68]){
      cyl(.38,1.04,'x',-23.65,40,z,zinc);
      const rear=z===-20.68, endZ=rear?-20.99:-19.36;
      const bend=new T.TorusGeometry(1.44,.39,8,12,Math.PI/2);
      mesh(bend,zinc,-24.18,41.44,z,mg).rotation.z=Math.PI;
      cyl(.41,.64,'y',-25.62,41.64,z,charDark);
      if(opts.cabinetFeed)lead([[-25.62,41.61,z],[-26,43.24,z],[-27.8,44.16,endZ],[-31.72,44.9,endZ],[-32.45,46.37,endZ],[-32.45,47.2,endZ]],.36,rear?charDark:M.rubber);
    }
    if(opts.cabinetFeed)for(const z of [-20.99,-19.36]){
      cyl(.49,.19,'y',-32.45,47.095,z,rollMat,6);
      cyl(.42,.3,'y',-32.45,46.87,z,M.rubber,12);
    }
    // Printhead mounting column, slide, reservoir and cable clamps.
    const pg=parts.printer=kit.group(group,x1,0,0);
    function plate(w,h,d,x,y,z,m=charDark,r=.13){
      mesh(formed(w,h,d,r,.05),m,x,y,z,pg);
    }
    // Open four-way extrusion, seen directly into its core in 164722.
    const mast=flat(extrusionSection(),37.8).scale(.865,.865,1).rotateX(-Math.PI/2);
    mesh(mast,alu,-5,19.6,-29,pg);
    plate(1.21,1.2,17,-5,36.6,-21.4);
    for(const dx of [-.51,.51])plate(.29,.41,8.85,-5+dx,37.18,-25.34,M.plasticBlack,.07);
    for(const dx of [-.51,.51]){
      plate(.24,.23,3.38,-5+dx,37.4,-27.93,fenceMat,.05);
      plate(.19,.08,3.32,-5+dx,37.51,-27.93,charDark,.025);
    }
    for(const z of [-27.12,-28.06])plate(1.58,1.66,.27,-5,36.6,z,M.rubber,.065);
    plate(3.66,4.88,8.56,-5,39.72,-17.08,char,.39);
    plate(7.26,3.83,5.09,-6.08,37.62,-23.7,charDark,.45);
    const windowTrim=kit.rshape(1.48,2.93,.72);
    const recess=kit.rshape(1.12,2.54,.55);
    windowTrim.holes.push(new T.Path(recess.getPoints(6)));
    mesh(flat(windowTrim,.13).rotateY(Math.PI/2),dark,-2.42,37.66,-23.75,pg);
    mesh(flat(recess,.03).rotateY(Math.PI/2),char,-2.43,37.66,-23.75,pg);
    for(const dz of [-1.58,1.58]){
      mesh(kit.cyl(.27,.12,'y',14),charDark,-4,39.59,-23.7+dz,pg);
      mesh(kit.cyl(.15,.14,'y',6),zinc,-4,39.63,-23.7+dz,pg);
    }
    // Separate cast lid with rolled edges and three cable ferrules at its rear.
    mesh(kit.rbox(3.56,.52,8.46,.25,.205),char,-5,42.18,-17.08,pg);
    plate(3.08,.25,2.35,-1.79,41.72,-14.53,char);
    plate(.18,3.28,2.35,-.34,40.12,-14.53,char);
    const pale=kit.plastic('#d8e4f3',{roughness:.32});
    const bottle=kit.lathe([[0,0],[1.2,0],[1.57,.32],[1.62,.59],[1.62,5.82],[1.53,6.11],[1.21,6.27],[.55,6.28],[0,6.2]],28);
    mesh(bottle,pale,-7.87,39.55,-23.21,pg);
    const wrap=kit.canvas(1024,200,(c,w,h)=>{
      c.fillStyle='#f9fafc';c.fillRect(0,0,w,h);c.textAlign='center';c.fillStyle='#12171f';
      c.font='bold 32px Arial';c.fillText('MOF 330-004 BLACK INK',512,41);
      c.fillStyle='#b53024';c.font='bold 20px Arial';c.fillText('P/N 330-004-X',461,74);
      c.fillStyle='#17171c';c.fillText('1000mL',634,74);
      for(let i=0;i<7;i++)for(let j=0;j<46;j++)c.fillRect(270+j*10,97+i*9,4+(i+j*17)%6,3);
    });
    const band=new T.CylinderGeometry(1.63,1.63,1.94,32,1,true);
    mesh(band,new T.MeshStandardMaterial({map:kit.tex(wrap)}),-7.87,41.26,-23.21,pg).rotation.y=-Math.PI/2;
    mesh(kit.cyl(.24,1.06,'y',10),zinc,-5.18,40,-22.46,pg);
    mesh(kit.cyl(.32,.39,'y',12),kit.paint('#407abd'),-5.18,40.74,-22.46,pg);
    const mark=kit.canvas(768,200,(c,w,h)=>{
      c.fillStyle='#17181b';c.fillRect(0,0,w,h);c.fillStyle='#bbbd52';c.fillRect(423,34,295,97);
      c.font='bold 89px Arial';c.fillStyle='#efefef';c.fillText('VIAjet',97,111);
      c.fillStyle='#232423';c.fillText('T',458,110);c.font='bold 26px Arial';c.fillText('SERIES 100E',525,94);
      c.font='22px Arial';c.fillStyle='white';c.fillText('Matthews Marking Systems',397,175);
    });
    const label=kit.decal(mark,6.78,2.01);label.position.set(-3.14,40.15,-17.72);label.rotation.y=Math.PI/2;pg.add(label);
    // Four moulded plugs, strain reliefs and a tied loom on the slide.
    const loom=kit.plastic('#a4a6a6',{roughness:.7});
    for(let i=0;i<4;i++){
      const x=-4.32-.72*(i%2),y=41.31-.77*Math.floor(i/2);
      for(const [dz,r,l,material,n] of [[0,.32,.25,alu,6],[.47,.287,.74,loom,16],[.94,.252,.24,zinc,12],[1.23,.202,.39,loom,12]]){
        mesh(kit.cyl(r,l,'z',n),material,x,y,-21.41-dz,pg);
      }
      for(let j=0;j<4;j++)mesh(kit.cyl(.211,.056,'z',10),rollMat,x,y,-22.53-j*.105,pg);
      const offset=(i-1.5)*.23;
      mesh(kit.tube([[x,y,-22.76],[x,y,-23.24],[-4.51+offset,40.79+i*.19,-25.22],[-5+offset,41.58,-27.09],[-5+offset,42.03,-28.97],[-5+offset,41,-30],[-5+offset,37,-30],[-5.4,32,-29.5]],.095,{segments:25,radial:7}),loom,0,0,0,pg);
    }
    mesh(new T.TorusGeometry(.47,.068,5,16),M.rubber,-5,41.58,-27.09,pg);
    plate(.27,.19,.21,-4.56,41.53,-27.09,M.rubber,.04);
    const tieLoop=[[-4.6,41.55,-27.09],[-4.14,41.15,-27.38],[-4.19,40.92,-27.94],
      [-4.55,41.08,-27.81],[-4.68,41.53,-27.09],[-5.26,41.86,-26.36],
      [-5.64,41.72,-26.61],[-5.39,41.48,-27.02],[-4.62,41.52,-27.12]];
    mesh(kit.tube(tieLoop,.051,{segments:29,radial:6}),M.rubber,0,0,0,pg);
    // Recessed bottle cradle with an offset shoulder and knurled plug.
    const cradle=kit.rshape(7.34,5.12,.69);
    circle(cradle,-1.69,-.55,1.67);
    mesh(flat(cradle,.32).rotateX(-Math.PI/2),fenceMat,-6.18,39.63,-23.76,pg);
    mesh(kit.lathe([[1.64,0],[1.86,0],[1.85,.27],[1.77,.36],[1.64,.36],[1.64,0]],32),M.plasticBlack,-7.87,39.71,-23.21,pg);
    mesh(kit.lathe([[0,0],[.4,0],[.45,.08],[.45,.34],[.38,.4],[.32,.4],[.3,.31],[0,.31]],28),M.plasticBlack,-5.17,39.78,-25.47,pg);
    for(let j=0;j<24;j++){
      const a=j*Math.PI/12;
      mesh(new T.BoxGeometry(.056,.23,.057),charDark,-5.17+.448*Math.sin(a),39.99,-25.47+.448*Math.cos(a),pg).rotation.y=a;
    }
    mesh(kit.cyl(.35,.18,'y',6),charDark,-5.18,39.91,-22.46,pg);
    for(const y of [40.13,40.42])mesh(kit.cyl(.252,.075,'y',14),dark,-5.18,y,-22.46,pg);
    // Compression nuts on the elbows and mounting bolts on the gearcase.
    for(const z of [-18.72,-20.68]){
      for(const x of [-23.94,-24.23])cyl(.57,.13,'x',x,40,z,rollMat,6);
      cyl(.48,.54,'y',-25.62,41.6,z,zinc,6);
    }
    cyl(.32,.07,'y',-13.34,40.06,-18.68,rollMat);
    cyl(.245,.17,'y',-13.34,40.16,-18.68,zinc,6);
    for(const x of [-15.09,-11.55])cyl(.154,.045,'y',x,40.035,-20.87,charDark,10);

    // Gearbox cover bent down on the outboard edge, with hazard triangle.
    const shroud=kit.rshape(5.18,4.18,.2);
    slot(shroud,1.91,.07,.31,1.48);
    mesh(flat(shroud,.18).rotateX(-Math.PI/2),charDark,-13.36,40.21,-23.25,mg);
    box(5.18,1.62,.18,-13.36,39.48,-25.25,charDark);
    box(4.92,.31,.24,-13.36,39.98,-21.31,charDark,.1);
    box(.21,3,3.2,-15.84,38.66,-23.52,charDark);
    for(const x of [-15.22,-11.46])cyl(.18,.2,'y',x,40.31,-24.59,rollMat,6);
    const warn=kit.canvas(200,114,c=>{
      c.fillStyle='#e0e0d9';c.fillRect(0,0,200,114);c.strokeStyle='#222';c.lineWidth=5;
      c.fillStyle='#ffd439';c.beginPath();c.moveTo(47,8);c.lineTo(8,96);c.lineTo(86,96);c.closePath();c.fill();c.stroke();
      c.font='bold 54px Arial';c.fillStyle='#222';c.fillText('!',38,81);
      for(let i=0;i<7;i++)c.fillRect(97,16+12*i,85,4);
    });
    const wc=kit.decal(warn,2.12,1.26);wc.rotation.x=-Math.PI/2;wc.rotation.z=Math.PI/2;wc.position.set(-13.4,40.31,-23);mg.add(wc);
    for(const x of [-9.39,-3.91])cyl(.19,.16,'y',x,39.83,-24.9,charDark,8);
    // Behind the left cheek in 142500. Rear standoff, bundled lines and
    // corrugated drop. Depth taken from the printer post, routing inferred.
    box(3.86,.37,1.51,-3.57,18.19,-27.58,charDark);
    box(.24,3.26,1.51,-1.76,16.74,-27.58,charDark);
    box(2.2,.24,1.51,-2.74,15.21,-27.58,charDark);
    box(1.55,1.19,2.56,-5,18.19,-28.28,charDark);
    for(const x of [-5,-2.33])cyl(.2,.29,'y',x,18.48,-27.42,zinc,6);
    for(let i=0;i<5;i++){
      const x=-5.05+.37*i;
      lead([[x,34,-28.6],[x+.35,29,-27.4],[x,24,-26.86],[x-.43,21,-26.51],[-4.65,20,-26.57]],.156,alu);
    }
    for(const y of [20.45,23.62])box(2.09,.27,.71,-4.42,y,-26.66,M.rubber,.08);
    lead([[-4.65,20,-26.57],[-5.26,18,-26.37],[-5.1,12,-26.65],[-3.67,12,-27.44],[-3.1,15.28,-27.55]],.34);
    box(.87,1.16,.61,-5,3,-28.07,charDark,.1);
    lead([[-4.3,26.36,-27.36],[-2.71,25,-26.67],[-2.31,22,-26.56],[-2.25,8,-26.61],[-3.32,3,-27],[-5,3.01,-28.5]],.18);
    const rib=new T.CylinderGeometry(.216,.216,.103,8,1,true);
    for(let i=0;i<49;i++)mesh(rib,charDark,-2.31+.001*i,21.8-i*.28,-26.56-.001*i,mg);
    // Black articulated carrier behind the inner cheek (142500).
    const chain=new T.CatmullRomCurve3([
      [-4.42,23,-24],[-4.55,20,-24],[-5.22,18.3,-24],[-5.31,13,-24],
      [-5.01,11.7,-24],[-4.15,11.4,-24],[-3.28,12.15,-24],[-3.02,15.22,-24]
    ].map(p=>new T.Vector3(...p)));
    const link=new T.BoxGeometry(.215,.72,.89);
    for(let i=0;i<22;i++){
      const p=chain.getPointAt((i+.5)/22),tangent=chain.getTangentAt((i+.5)/22);
      const frame=kit.group(mg,p.x,p.y,p.z);
      frame.rotation.z=Math.atan2(-tangent.x,tangent.y);
      for(const side of [-1,1])mesh(link,fenceMat,side*.32,0,0,frame);
      mesh(kit.cyl(.104,.91,'z',8),M.rubber,0,.21,0,frame);
      mesh(new T.BoxGeometry(.58,.16,.76),M.plasticBlack,0,-.11,0,frame);
    }
    for(let i=0;i<5;i++){
      const x=-4.95+i*.39;
      lead([[x,28,-26.8],[x,24,-24.7],[x,21.6,-24],[x-.38,20,-24],[-4.52,19,-24]],.147,loom);
    }
    for(const y of [19.9,20.34])box(2.15,.19,.51,-4.6,y,-24,M.rubber);
    lead([[-4.6,22,-24],[-2.74,21.81,-24],[-2.32,20.2,-24],[-2.33,10,-24],[-2.86,7.4,-24],[-3.54,6.83,-22],[-4.38,6.12,-20.25]],.177);
    box(3.75,.33,3.44,-3.55,17.79,-25.48,charDark);
    box(.34,2.88,3.37,-1.83,16.44,-25.48,charDark);
    box(2.04,.33,3.42,-2.68,15.16,-25.48,charDark);
    // The second frame at the printer is low too (142451, saw-3).
    for(const z of [-29,-18.7])box(17.4,.31,1.36,-12.9,.54,z);
    for(const x of [-20.8,-5]){
      box(1.26,.31,8.94,x,.54,-23.85);
      box(1.45,.39,1.36,x,.195,-29);
      cyl(.22,1.6,'y',x,.93,-18.7,zinc,10);
      cyl(.4,.31,'y',x,.86,-18.7,zinc,6);
      mesh(kit.lathe([[0,0],[1.39,0],[1.5,.14],[1.37,.26],[.46,.41],[0,.41]],18),charDark,x,0,-18.7,mg);
    }
    box(2.5,.18,2.35,-5,.77,-29,zinc);
    for(const dx of [-1,1])cyl(.198,.22,'y',-5+dx,.96,-29,zinc,6);
    for(const z of [-23.06,-26.53]){
      mesh(kit.cyl(.247,.15,'z',10),M.rubber,-4.27,39.98,z,pg);
    }
    mesh(kit.tube([[-4.3,39.93,-25.35],[-4.15,40.63,-25.95],[-4.35,40.46,-26.66],[-4.61,39.83,-26.05],[-4.3,39.93,-25.35]],.074,{segments:16,radial:5}),M.rubber,0,0,0,pg);
    mergePart(pg);mergePart(mg);
  }

  function animate(tt){ if(pusher){ tt = Math.max(0, Math.min(1, tt)); pusher.position.x = pushFar + (pushNear - pushFar)*tt; } }
  return {group, parts, animate,
    dims:{length:len, deckTop:TOP, deckDepth:ZF-ZFENCE, skirt:SK, fenceTop:TOP+FH, fenceFaceZ:ZFENCE, trackFaceZ:outfeed?ZFENCE:ZFENCE+EXD, frontZ:ZF, backZ:ZB, sawEndX:sawEnd, footFrontZ:BZ1, footBackZ:BZ0},
    notes:'Sizes scaled from refs/saw-1..3.jpg and the December close-ups, checked against the EasyFrame manual. See saw-line.notes.md.'};
};

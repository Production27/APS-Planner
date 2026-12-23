/* APS framing line. All six factories live here. */
function mergeFramingPart(T,parts,root){ root.updateWorldMatrix(true,true); const inv = root.matrixWorld.clone().invert(), buckets = new Map(), gone = [], m4 = new T.Matrix4();
    root.traverse(o=>{ for(let p=o.parent;p&&p!==root;p=p.parent)if(Object.values(parts).includes(p)&&o!==root)return; if(!o.isMesh || !o.visible || o.children.length || o.matrixWorld.determinant()<0 || o.geometry.attributes.color || !o.geometry.attributes.normal || Object.values(parts).includes(o) || o.isInstancedMesh || Array.isArray(o.material) || o.userData.keep) return; const k = o.material.uuid+o.renderOrder+(o.castShadow?'c':'')+(o.receiveShadow?'r':'');
      let b = buckets.get(k); if(!b){ b = {mat:o.material, cast:o.castShadow, recv:o.receiveShadow, order:o.renderOrder, pos:[], nor:[], uv:[]}; buckets.set(k, b); }
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); g.applyMatrix4(m4.multiplyMatrices(inv, o.matrixWorld)); const n = g.attributes.position.count;
      b.pos.push(g.attributes.position.array); b.nor.push(g.attributes.normal.array); b.uv.push(g.attributes.uv ? g.attributes.uv.array : new Float32Array(n*2)); gone.push(o); g.dispose(); });
    gone.forEach(o=>o.parent && o.parent.remove(o));
    const cat = (arrs)=>{ let n = 0; arrs.forEach(a=>n += a.length); const out = new Float32Array(n); let i = 0; arrs.forEach(a=>{ out.set(a, i); i += a.length; }); return out; };
    buckets.forEach(b=>{ const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(cat(b.pos), 3)); g.setAttribute('normal', new T.BufferAttribute(cat(b.nor), 3)); g.setAttribute('uv', new T.BufferAttribute(cat(b.uv), 2));
      const m = new T.Mesh(g, b.mat); m.castShadow = b.cast; m.receiveShadow = b.recv; m.renderOrder = b.order; root.add(m); }); return root; }

function framingHardware(T,k) {
  const B=(p,m,x,y,z,w,h,d,r)=>k.mesh(r?k.rbox(w,h,d,r,Math.min(.06,r/2)):new T.BoxGeometry(w,h,d),m,x,y,z,p);
  const C=(p,m,x,y,z,r,l,a='y',n=12)=>k.mesh(k.cyl(r,l,a,n),m,x,y,z,p);
  const hose=(p,m,r,pts,n=24)=>k.mesh(k.tube(pts,r,{segments:n,radial:6}),m,0,0,0,p);
  const bolt=(p,x,y,z,a='z',s=1,r=.28)=>{
    const step=t=>[x+(a==='x'?t:0),y+(a==='y'?t:0),z+(a==='z'?t:0)];
    // Visible washer face and a narrow rim. Hidden bottom cap against the plate is omitted.
    const washer=new T.CylinderGeometry(r*1.38,r*1.38,r*.24,8);
    washer.setIndex(Array.from(washer.index.array.slice(0,72))); // side wall and outward cap
    if(a==='x')washer.rotateZ(-s*Math.PI/2);
    else if(a==='z')washer.rotateX(s*Math.PI/2);
    else if(s<0)washer.rotateX(Math.PI);
    k.mesh(washer,k.mat.steel,...step(s*r*.12),p);
    C(p,k.mat.galv,...step(s*r*.55),r,r*.7,a,6);
  };
  function face(p,x,y,z,w,h,ry,draw){
    const m=k.decal(k.canvas(768,Math.round(768*h/w),draw),w,h);
    m.rotation.y=ry; m.position.set(x,y,z);p.add(m);return m;
  }
  function sign(p,x,y,z,w,h,ry,title,...lines){
    return face(p,x,y,z,w,h,ry,(g,W,H)=>{
      const danger=/DANGER|PELIGRO/.test(title);
      const bg=danger?'white':'#ffcc32';
      g.fillStyle=bg;g.fillRect(0,0,W,H);g.fillStyle='#171619';g.fillRect(10,10,W-20,H*.36);
      if(danger){g.fillStyle='#bc1e29';g.beginPath();g.ellipse(W/2,H*.2,W*.42,H*.16,0,0,7);g.fill();g.strokeStyle='white';g.lineWidth=5;g.stroke()}
      g.textAlign='center';g.textBaseline='middle';g.fillStyle=bg;g.font='900 '+H*.28+'px Arial';g.fillText(title,W/2,H*.21,W*(danger?.69:.84));
      g.fillStyle='black';g.font='bold '+H*.48/lines.length+'px Arial';lines.forEach((t,i)=>g.fillText(t,W/2,H*(.4+.59*(i+.5)/lines.length),W*.92));
    });
  }
  return {B,C,hose,bolt,face,sign};
}

/* ===== framing-table ===== */
/* APS shop-built steel framing/finishing table (refs/framing-2.jpg, foreground).
   Welded 2 in square tube frame left as raw dark steel, two raw steel top plates (clean dark mill scale) with a
   narrow inset galvanized skate-wheel channel between them, set toward the back of the table as in the photo,
   low stretcher rails all round near the floor, a mid rail on the back bay, levelling feet.
   Built in 8 ft modules butted end to end (two legs side by side at each joint).
   opts: {length:192 (multiple of the module), width:48, height:34, module:96, stripAt:-3.5 (strip centre, z)}
   Runs along X, centred on X and Z; back is -Z. Top of the plates at y = height; wheel tops ~0.2 in proud.
   Sizes scaled from the photo against the 34 in working height; not measured. */
APS3D.models['framing-table'] = function(T, kit, opts){
  opts = opts || {};
  const MOD = opts.module || 96, L = opts.length || 192, W = opts.width || 48, H = opts.height || 34, n = Math.max(1, Math.round(L/MOD));
  const SZ = opts.stripAt==null?-3.5:opts.stripAt, STRIP = 3.4, TB = 2;
  const group = new T.Group(), parts = {};
  const geoCache = {};
  function tubeGeo(a, b, len, axis){ const k = [a,b,len,axis].join('|'); if(geoCache[k]) return geoCache[k];
    const g = new T.ExtrudeGeometry(kit.rshape(a, b, .22), {depth:len, bevelEnabled:false, curveSegments:2}); g.translate(0,0,-len/2);
    if(axis==='x') g.rotateY(Math.PI/2); else if(axis==='y') g.rotateX(-Math.PI/2); return geoCache[k] = g; }
  // raw hot-rolled tube, clean: plain dark steel (Karl: no dirt or wear)
  const rawSteel = new T.MeshStandardMaterial({color:'#4b4c50', roughness:.5, metalness:.3});
  function uvWorld(geo){ const p = geo.attributes.position, uv = new Float32Array(p.count*2); for(let i=0;i<p.count;i++){ uv[i*2] = p.getX(i)+p.getZ(i)*.7; uv[i*2+1] = p.getY(i)+p.getZ(i)*.7; } geo.setAttribute('uv', new T.BufferAttribute(uv,2)); return geo; }
  const tgc = {}; function tube(a,b,len,axis,x,y,z,parent){ const k = [a,b,len,axis].join('|'); const g = tgc[k] || (tgc[k] = tubeGeo(a,b,len,axis)); return kit.mesh(g, rawSteel, x,y,z, parent); }
  // plate: clean dark mill-scale steel with a soft even sheen (no scuffs, dust or rust)
  const plateMat = new T.MeshStandardMaterial({color:'#686c71', roughness:.43, metalness:.32});
  const x0 = -L/2, zB = -W/2 + TB/2, zF = W/2 - TB/2, zi0 = SZ - STRIP/2 - TB/2 - .15, zi1 = SZ + STRIP/2 + TB/2 + .15;
  const yTop = H - .25 - TB/2, yLow = 7.5, yMid = H*.6, legLen = H - .25 - 2.3, legY = 2.3 + legLen/2;
  parts.frame = kit.group(group); parts.top = kit.group(group); parts.strip = kit.group(group); parts.feet = kit.group(group);
  const wheelPos = [];
  const foot = (x,z)=>{ kit.mesh(kit.cyl(.32,2.7,'y',8), kit.mat.galv, x,1.5,z, parts.feet); kit.mesh(kit.cyl(.6,.5,'y',6), kit.mat.steel, x,2.45,z, parts.feet);
    kit.mesh(kit.lathe([[0,0],[1.6,0],[1.6,.2],[1.2,.55],[.45,.68],[0,.68]],14), kit.mat.galv, x,0,z, parts.feet); };
  for(let m=0;m<n;m++){ const a = x0 + m*MOD + .08, b = a + MOD - .16, cx = (a+b)/2, IL = MOD - .16 - 2*TB;
    [a+TB/2, b-TB/2].forEach(x=>{ [zB, zi0, zi1, zF].forEach(z=>{ tube(TB,TB,legLen,'y', x,legY,z, parts.frame); }); [zB, zF].forEach(z=>foot(x,z)); foot(x,(zi0+zi1)/2);
      kit.mesh(kit.rbox(TB,.5,zi1-zi0+TB,.1,.05), rawSteel, x,2.9,(zi0+zi1)/2, parts.frame);
      tube(TB,TB,zi0-zB-TB,'z', x,yTop,(zB+zi0)/2, parts.frame); tube(TB,TB,zF-zi1-TB,'z', x,yTop,(zF+zi1)/2, parts.frame);     // top end rails
      tube(TB,TB,zi0-zB-TB,'z', x,yLow,(zB+zi0)/2, parts.frame); tube(TB,TB,zF-zi1-TB,'z', x,yLow,(zF+zi1)/2, parts.frame);     // low end rails
      tube(TB,TB,zi0-zB-TB,'z', x,yMid,(zB+zi0)/2, parts.frame); });                                                           // mid rail, back bay only
    [zB, zi0, zi1, zF].forEach(z=>tube(TB,TB,IL,'x', cx,yTop,z, parts.frame));                 // top long rails
    [zB, zF].forEach(z=>tube(TB,TB,IL,'x', cx,yLow,z, parts.frame));                           // low long rails, both sides
    tube(TB,TB,IL,'x', cx,yMid,zi0, parts.frame);                                               // mid long rail on the inner back line
    [a+MOD/3, a+2*MOD/3].forEach(x=>{ tube(1.5,1.5,zi0-zB-TB,'z', x,yTop+.25,(zB+zi0)/2, parts.frame); tube(1.5,1.5,zF-zi1-TB,'z', x,yTop+.25,(zF+zi1)/2, parts.frame); });
    // plates, overhanging the frame a little
    const pb = SZ - STRIP/2 - .12 + W/2 + .5, pf = W/2 + .5 - (SZ + STRIP/2 + .12);
    kit.mesh(kit.rbox(MOD-.2,.25,pb,.05,.04), plateMat, cx,H-.125,-W/2-.5+pb/2, parts.top);
    kit.mesh(kit.rbox(MOD-.2,.25,pf,.05,.04), plateMat, cx,H-.125,W/2+.5-pf/2, parts.top);
    // narrow inset channel with the wheels staggered side to side
    const ch = new T.Shape(), hw = STRIP/2-.12; ch.moveTo(-hw,0); ch.lineTo(hw,0); ch.lineTo(hw,1.45); ch.lineTo(hw-.12,1.45); ch.lineTo(hw-.12,.12); ch.lineTo(-hw+.12,.12); ch.lineTo(-hw+.12,1.45); ch.lineTo(-hw,1.45); ch.closePath();
    kit.mesh(kit.alongX(ch, MOD-.3), kit.mat.galv, a+.07,H-2.2,SZ, parts.strip);
    for(let x=a+1.6, i=0; x<b-1.2; x+=1.5, i++) wheelPos.push([x, H-.77, SZ+(i%2?.62:-.62)]);
  }
  const mtx = new T.Matrix4();
  const wg = new T.CylinderGeometry(.97,.97,.7,12); wg.rotateX(Math.PI/2);
  const wheels = new T.InstancedMesh(wg, new T.MeshStandardMaterial({color:'#e4e6ea', roughness:.3, metalness:.6}), wheelPos.length);
  wheelPos.forEach((p,i)=>{ mtx.makeTranslation(p[0],p[1],p[2]); wheels.setMatrixAt(i, mtx); }); wheels.castShadow = true; wheels.receiveShadow = true; parts.strip.add(wheels); parts.wheels = wheels;
  const hg = new T.CylinderGeometry(.2,.2,STRIP-.3,6); hg.rotateX(Math.PI/2); const hubs = new T.InstancedMesh(hg, kit.mat.steel, wheelPos.length);
  wheelPos.forEach((p,i)=>{ mtx.makeTranslation(p[0],p[1],SZ); hubs.setMatrixAt(i, mtx); }); hubs.castShadow = false; parts.strip.add(hubs);
  // Rolled flanges, staggered hub bosses and bolted strip ends.
  const bosses=new T.InstancedMesh(kit.cyl(.41,.87,'z',8),kit.mat.steel,wheelPos.length);
  wheelPos.forEach(([x,y,z],i)=>bosses.setMatrixAt(i,mtx.makeTranslation(x,y,z)));
  parts.strip.add(bosses);
  for(const side of [-1,1]){
    kit.mesh(new T.BoxGeometry(L-.2,.24,.17),kit.mat.galv,0,H-.36,SZ+side*1.67,parts.strip);
    for(let i=0;i<n;i++)for(const offset of [2.6,MOD-2.6]){
      const x=x0+MOD*i+offset;
      kit.mesh(kit.cyl(.31,.055,'y',10),kit.mat.steel,x,H-.012,SZ+side*2.55,parts.top);
      kit.mesh(kit.cyl(.135,.026,'y',6),kit.mat.slot,x,H+.011,SZ+side*2.55,parts.top);
    }
  }
  // merge every plain mesh under root into one mesh per material (keeps root as the named part)
  const mergePart = root => mergeFramingPart(T,parts,root);
  [parts.frame,parts.feet,parts.top,parts.strip].filter(Boolean).forEach(mergePart);
  return { group, parts, dims:{length:L, width:W, top:H, tube:TB, strip:STRIP, stripAt:SZ, module:MOD},
    notes:'Shop-built table from framing-2.jpg: 2 in tube, 8 ft modules, about 48 in wide, 34 in top, strip set back of centre. Sizes scaled from the photo, not measured.' };
};

/* ===== roller-conveyor ===== */
/* Gravity conveyor lane on green adjustable stands (refs/framing-1.jpg right side, framing-2.jpg between the tables).
   opts: {type:'roller'|'skate' (default roller), length:120, width:15, height:34, stands:2, standColor:'#56635a', deck:0, standInset:6 (narrow skate)}
   'roller' = galvanized full-width rollers 1.9 in dia at 3 in centres in 3.5 in galvanized channels.
   'skate'  = galvanized channel frame with rows of skate wheels (wheel strip used to carry wall plates).
   Runs along X, centred. Conveying surface (roller top) at y = height.
   Stands are pallet-rack style: two punched uprights with foot plates, cross tie and a diagonal brace.
   Sizes: common 1.9 in roller / 1.94 in skate wheel conveyor; overall sizes scaled from the photos. */
APS3D.models['roller-conveyor'] = function(T, kit, opts){
  opts = opts || {};
  const type = opts.type || 'roller', L = opts.length || 120, W = opts.width || 15, H = opts.height || 34, nSt = opts.stands==null?2:opts.stands;
  const group = new T.Group(), parts = {};
  const green = kit.paint(opts.standColor || '#56635a', {roughness:.55, clearcoat:.2, emissive:0x232723});
  const x0 = -L/2;
  parts.frame = kit.group(group); parts.rollers = kit.group(group); parts.stands = kit.group(group);
  const {B,C,face,bolt}=framingHardware(T,kit);
  const yCh = H - (type==='roller'?3.2:3.75);
  const m4 = new T.Matrix4();
  let zinc;
  const fr4=type==='skate' && W<=5;
  const base=H-3.03125;
  if(fr4){
    zinc=new T.MeshStandardMaterial({color:0x9a9ea3,metalness:.31,roughness:.55,emissive:0x36383b});
    // Pressed dished face, concentric rolled bead and bright zinc shoulder.
    const stamping=kit.canvas(256,256,g=>{
      const grad=g.createRadialGradient(128,128,0,128,128,128);
      ['#4c505a','#7b828b','#c1c7d0','#838995','#e1e5ee','#707784','#7b818c','#a1a7ad','#e9ecf2','#a6abb3'].forEach((c,i)=>
        grad.addColorStop([0,.18,.24,.39,.5,.59,.77,.87,.94,1][i],c));
      g.fillStyle=grad;g.fillRect(0,0,256,256);
    });
    const pressed=new T.MeshStandardMaterial({map:new T.CanvasTexture(stamping),metalness:.33,roughness:.34,emissive:0x444850});
    pressed.map.colorSpace=T.SRGBColorSpace;
    for(const s of [-1,1]){
      const z=s*(W/2-1);
      B(parts.frame,zinc,0,base+1.25,z+s*.052,L,2.5,.104);
      for(const y of [.052,2.448])B(parts.frame,zinc,0,base+y,z+s*.5,L,.104,1);
      const punch=new T.CircleGeometry(.172,10).rotateX(-Math.PI/2);
      for(let x=x0+3;x<L/2;x+=6){
        for(const dy of [.11,2.506])kit.mesh(punch,kit.mat.slot,x,base+dy,z+s*.63,parts.frame,false);
      }
    }
    const axleY=H-31/32;
    const reveal=new T.CircleGeometry(.138,6);
    for(let x=x0+3.75;x<L/2-3;x+=1.5)for(const side of [-1,1]){
      const hole=kit.mesh(reveal,kit.mat.slot,x,base+1.23,side*(W/2-.89),parts.frame,false);
      if(side<0)hole.rotation.y=Math.PI;
    }
    // FR4 end view superposes two successive axles. Each 13/16 hub fills half the gap.
    if(opts.distanceView){
      // Only the crowns are visible from above the line. Keep the axle pitch
      // and alternating offsets, leaving the hubs inside the channel out.
      const rim=new T.CylinderGeometry(31/32,31/32,.625,6,1,false,Math.PI-1.92,3.84).rotateX(Math.PI/2);
      const wheels=new T.InstancedMesh(rim,zinc,Math.ceil((L-.75)/1.5));
      for(let i=0;i<wheels.count;i++)wheels.setMatrixAt(i,m4.makeTranslation(x0+.75+i*1.5,axleY,(i%2?1:-1)*.40625));
      parts.rollers.add(wheels);
    }else{
      const rim=new T.CylinderGeometry(31/32,31/32,.625,14).rotateX(Math.PI/2);
      const uv=rim.attributes.uv;
      for(let i=0;i<30;i++)uv.setXY(i,.97,.5);
      const washer=new T.CylinderGeometry(.256,.256,.8125,9,1,true).rotateX(Math.PI/2);
      for(let i=0,x=x0+.75;x<L/2;x+=1.5,i++){
        const side=i%2?1:-1, z=side*.40625;
        kit.mesh(rim,pressed,x,axleY,z,parts.rollers,false);
        kit.mesh(washer,zinc,x,axleY,z,parts.rollers,false);
        kit.mesh(new T.CylinderGeometry(.125,.125,W-1.42,7,1,true).rotateX(Math.PI/2),kit.mat.steel,x,axleY,0,parts.rollers,false);
        C(parts.rollers,zinc,x,axleY,-side*(W/2-.99),.221,.18,'z',6);
      }
    }
    for(const side of [-1,1]){
      for(const end of [-1,1])for(const dx of [.65,1.5,2.35])C(parts.frame,kit.mat.slot,end*(L/2-dx),base+1.23,side*(W/2-.89),.152,.05,'z',8);
    }
    if(opts.label!==false){
      const label=kit.label('ASHLAND',{w:6,h:1.16,color:'#171819',bg:'#eeeeee'});
      label.position.set(x0+15,base+.87,W/2-.88);parts.frame.add(label);
    }
  } else {
  // side channel: C section 3.5 high, 1.2 flange, opening inward
  function chan(sign){ const s = new T.Shape(), f = 1.2*sign; s.moveTo(0,0); s.lineTo(f,0); s.lineTo(f,.13); s.lineTo(.13*sign,.13); s.lineTo(.13*sign,3.37); s.lineTo(f,3.37); s.lineTo(f,3.5); s.lineTo(0,3.5); s.closePath(); return s; }

  kit.mesh(kit.alongX(chan(-1), L), kit.mat.galv, x0,yCh, W/2, parts.frame);
  kit.mesh(kit.alongX(chan(1), L), kit.mat.galv, x0,yCh,-W/2, parts.frame);
  for(let x=x0+6; x<L/2; x+=30) kit.mesh(kit.cyl(.3,W,'z',8), kit.mat.galv, x,yCh+.9,0, parts.frame);   // spreader bars
  if(type==='roller'){ const pos = []; for(let x=x0+1.6; x<L/2-1; x+=3) pos.push(x);
    const rg = new T.CylinderGeometry(.95,.95,W-.5,18); rg.rotateX(Math.PI/2); const im = new T.InstancedMesh(rg, kit.mat.galv, pos.length);
    pos.forEach((x,i)=>{ m4.makeTranslation(x,H-.95,0); im.setMatrixAt(i,m4); }); im.castShadow = im.receiveShadow = true; parts.rollers.add(im);
  } else { const pos = [], rows = Math.max(2, Math.round(W/4.5)); // staggered wheels on axles every 3 in
    for(let x=x0+1.6, i=0; x<L/2-1; x+=3, i++){ for(let r=0;r<rows;r++){ const z = -W/2+1.5 + (W-3)*(r+(i%2?.5:0))/rows + .4; if(z<W/2-1) pos.push([x,z]); } }
    const wg = new T.CylinderGeometry(.97,.97,.62,12); wg.rotateX(Math.PI/2); const im = new T.InstancedMesh(wg, kit.mat.galv, pos.length);
    pos.forEach((p,i)=>{ m4.makeTranslation(p[0],H-.97,p[1]); im.setMatrixAt(i,m4); }); im.castShadow = im.receiveShadow = true; parts.rollers.add(im);
    const ax = []; for(let x=x0+1.6; x<L/2-1; x+=3) ax.push(x); const ag = new T.CylinderGeometry(.16,.16,W-.2,6); ag.rotateX(Math.PI/2); const am = new T.InstancedMesh(ag, kit.mat.steel, ax.length);
    ax.forEach((x,i)=>{ m4.makeTranslation(x,H-.97,0); am.setMatrixAt(i,m4); }); am.castShadow = false; parts.rollers.add(am); }
  // Through pins and pressed end bearings.
  const stations=[];
  for(let x=x0+1.6;x<L/2-1;x+=3)stations.push(x);
  for(const [radius,length,segments,material] of [[.24,W+.37,6,kit.mat.steel],[.38,W+.08,10,kit.mat.galv]]){
    const pins=new T.InstancedMesh(kit.cyl(radius,length,'z',segments),material,stations.length);
    stations.forEach((x,i)=>pins.setMatrixAt(i,m4.makeTranslation(x,H-.95,0)));
    parts.rollers.add(pins);
  }
  }
  // stands
  if(fr4){
    green.emissive.setHex(0x313535);
    const top=base-(opts.deck||0), inset=opts.standInset??6;
    for(let i=0;i<nSt;i++){
      const g=kit.group(parts.stands,nSt===1?0:x0+inset+(L-2*inset)*i/(nSt-1),0,0);
      const pad=new T.Shape();pad.moveTo(-3.1875,-1.2);pad.lineTo(3.1875,-1.2);pad.lineTo(3.1875,1.2);pad.lineTo(-3.1875,1.2);pad.closePath();
      for(const s of [-1,1]){
        const hole=new T.Path();hole.absarc(2.5*s,.35,.21875,0,Math.PI);hole.absarc(2.5*s,-.35,.21875,Math.PI,2*Math.PI);hole.closePath();pad.holes.push(hole);
      }
      kit.mesh(new T.ExtrudeGeometry(pad,{depth:.1875,bevelEnabled:false,curveSegments:3}).rotateX(-Math.PI/2),green,0,0,0,g);
      const h=top*.57;
      B(g,green,0,h/2,0,3.1,h,2.2);
      B(g,green,0,(h+top)/2,0,2.72,top-h,1.94);
      for(const side of [-1,1])B(g,green,side*1.53,h-.16,0,.1,.32,2.31);
      for(let j=0;j<11;j++)B(g,kit.mat.slot,0,h-1-j*1.38,0,.44,.44,2.22);
      for(let j of [6,9])bolt(g,0,h-1-j*1.38,1.12,'z',1,.38);
      const head=new T.Shape();head.moveTo(-3,0);head.lineTo(3,0);head.lineTo(3,-2.9);head.lineTo(1.35,-5.2);head.lineTo(-1.35,-5.2);head.lineTo(-3,-2.9);head.closePath();
      const slot=new T.Path();slot.absarc(0,-4.2,2.25,.87,2.27);slot.absarc(0,-4.2,1.94,2.27,.87,true);slot.closePath();head.holes.push(slot);
      for(const dx of [-1.86,1.86]){
        const punch=new T.Path();punch.absarc(dx,-3.28,.168,0,2*Math.PI);head.holes.push(punch);
      }
      for(const s of [-1,1])kit.mesh(new T.ExtrudeGeometry(head,{depth:.105,bevelEnabled:false,curveSegments:5}),green,0,top,s*1.14-.05,g);
      B(g,green,0,top-.07,0,6,.14,3.6);
      const insetSlot=new T.Shape();
      insetSlot.absarc(0,-4.2,2.25,.87,2.27);insetSlot.absarc(0,-4.2,1.94,2.27,.87,true);
      kit.mesh(new T.ShapeGeometry(insetSlot,6),kit.mat.slot,0,top,1.05,g);
      for(const y of [top-4.2,top-2.09]){
        bolt(g,0,y,1.2,'z',1,.4);
        C(g,zinc,0,y,1.57,.389,.046,'z',6);
      }
      const dir=i===0?1:-1;
      const brace=kit.group(g,dir*9,top-9,-1.33);brace.rotation.z=dir*Math.PI/4;
      B(brace,kit.mat.galv,0,0,0,25.45,1.4,.12);B(brace,kit.mat.galv,0,-.64,-.55,25.45,.12,1.2);
      for(const t of [-12,12])bolt(brace,t,0,.08);
      for(const s of [-1,1])for(let j=0;j<4;j++)
        C(brace,kit.mat.slot,s*(10.9-j*1.1),0,0,.21,.135,'z',7);
    }
  } else {
  const upLen = yCh - .3, SW = W + 5, holeGeo = kit.cyl(.33,2.23,'x',10);
  function stand(x){ const g = kit.group(parts.stands, x, 0, 0);
    [-1,1].forEach(s=>{ const z = s*SW/2; kit.mesh(new T.ExtrudeGeometry(kit.rshape(2.2,1.6,.15),{depth:upLen,bevelEnabled:false,curveSegments:2}).rotateX(-Math.PI/2), green, 0,.3,z, g);
      { const ys = []; for(let y=4; y<upLen-2; y+=2.6) ys.push(y); const hm = new T.InstancedMesh(holeGeo, kit.mat.slot, ys.length); ys.forEach((y,i)=>{ m4.makeTranslation(0,y+.3,z); hm.setMatrixAt(i,m4); }); hm.castShadow = false; g.add(hm); }   // punched holes
      kit.mesh(kit.rbox(5,.3,4,.1,.05), green, 0,.15,z, g); [-1.7,1.7].forEach(dx=>kit.mesh(kit.cyl(.3,.25,'y',6), kit.mat.galv, dx,.42,z, g, false)); });
    kit.mesh(kit.rbox(2,2.6,SW+2.2,.2,.1), green, 0,upLen-.9,0, g);                    // top cross member
    kit.mesh(kit.rbox(1.6,1.6,SW-1.6,.15,.08), green, 0,upLen*.3,0, g);                // tie
    const dl = Math.hypot(SW-1.6, upLen*.42); const d = kit.mesh(kit.rbox(1.2,.3,dl,.08,.05), green, .9,upLen*.52,0, g); d.rotation.x = Math.atan2(upLen*.42, SW-1.6);
    for(const side of [-1,1]){
      const z=side*SW/2;
      kit.mesh(kit.rbox(2.52,5.4,1.91,.14,.05),green,0,upLen-4.5,z,g);
      for(const y of [upLen-3.3,upLen-5.9])
        kit.mesh(kit.cyl(.39,2.94,'x',6),kit.mat.galv,0,y,z,g);
    }
    return g; }
  for(let i=0;i<nSt;i++){ const x = nSt===1?0:(x0+10 + (L-20)*i/(nSt-1)); stand(x); }
  }
  // merge every plain mesh under root into one mesh per material (keeps root as the named part)
  const mergePart = root => mergeFramingPart(T,parts,root);
  [parts.frame,parts.rollers,parts.stands].filter(Boolean).forEach(mergePart);
  return { group, parts, dims:{length:L, width:W, top:H, type:type}, notes:'Gravity conveyor. Narrow skate option follows Ashland FR4 and H15 catalog dimensions. Installed series uncertain.' };
};

/* ===== panel-screen ===== */
/* Shop screen that shows the panel drawing: a flat TV boxed in a 2x4 wood frame (refs/framing-1.jpg, framing-2.jpg).
   opts: {diag:55, mount:'bridge'|'hang'|'wall'|'none' (default none), drop:30 (chain length above the frame), panel:'3E-1'}
   Faces +Z, centred on X; origin at the BOTTOM centre of the wood frame (place it where it hangs, y = bottom of frame).
   Screen content is a canvas: title block rows and a wall panel elevation, white like the real one. */
APS3D.models['panel-screen'] = function(T, kit, opts){
  opts = opts || {};
  const diag = opts.diag || 55, SW = diag*.8716, SH = diag*.4903;      // 16:9
  const BZ = diag===65?.48:1.1, FW = 3.5, FT = 1.5;                                    // bezel, 2x4 frame
  const TW = SW + 2*BZ, TH = SH + 2*BZ, OW = TW + 2*FT + .3, OH = TH + 2*FT + .3;
  const group = new T.Group(), parts = {};
  const name = opts.panel || '3E-1';
  const cv = kit.canvas(1280, 720, (g,w,h)=>{ g.fillStyle = '#a9b5c3'; g.fillRect(0,0,w,h);
    const ink = '#3c4654', faint = '#8f9aa8';
    // title block along the top: logo triangle, small fields in boxes
    g.strokeStyle = faint; g.lineWidth = 1.4; g.strokeRect(40,40,w-80,h-80);
    g.fillStyle = ink; g.beginPath(); g.moveTo(88,128); g.lineTo(112,86); g.lineTo(136,128); g.closePath(); g.fill();
    g.font = '600 15px Arial'; const heads = ['Job','Panel','Floor','Length','Height','Studs','Qty'], vals = ['APS 2656', name, '3rd', '12-0', '9-1 1/8', '2x6', '1'];
    heads.forEach((t,i)=>{ const x = 330+i*120; g.fillStyle = faint; g.fillText(t, x, 84); g.fillStyle = ink; g.fillText(vals[i], x, 104); g.strokeStyle = faint; g.strokeRect(x-8,68,112,44); });
    // member list on the left
    g.font = '400 13px Arial'; for(let i=0;i<9;i++){ const y = 470+i*22; g.fillStyle = faint; g.fillRect(70,y,48,7); g.fillRect(130,y,70+((i*37)%60),7); g.fillRect(270,y,36,7); }
    g.strokeStyle = faint; g.strokeRect(60,452,270,214);
    // wall elevation, dark thin lines on the page
    const X = 500, Y = 190, PW = 560, PH = 400, pl = 11; g.strokeStyle = ink; g.lineWidth = 2;
    g.strokeRect(X,Y,PW,PH); g.strokeRect(X,Y,PW,pl); g.strokeRect(X,Y+pl,PW,pl); g.strokeRect(X,Y+PH-pl,PW,pl);
    const stud = 10, n = 9, ox0 = X+PW*.36, ox1 = X+PW*.68, hTop = Y+2*pl, hBot = hTop+64, sill = Y+PH-pl-112;
    for(let i=0;i<=n;i++){ const sx = X + (PW-stud)*i/n; if(sx>ox0-stud*2 && sx<ox1+stud) continue; g.strokeRect(sx, Y+2*pl, stud, PH-3*pl); }
    [ox0-2*stud, ox0-stud, ox1, ox1+stud].forEach(sx=>g.strokeRect(sx, Y+2*pl, stud, PH-3*pl));
    g.fillStyle = '#ecd9ae'; g.globalAlpha = .8; g.fillRect(ox0, hTop, ox1-ox0, hBot-hTop); g.globalAlpha = 1; g.strokeRect(ox0, hTop, ox1-ox0, hBot-hTop);
    g.strokeRect(ox0, sill, ox1-ox0, pl); for(let i=1;i<4;i++){ g.strokeRect(ox0+(ox1-ox0-stud)*i/4, sill+pl, stud, Y+PH-pl-sill-pl); }
    g.strokeStyle = faint; g.lineWidth = 1.2; g.beginPath(); g.moveTo(X,Y+PH+24); g.lineTo(X+PW,Y+PH+24); g.moveTo(X,Y+PH+16); g.lineTo(X,Y+PH+32); g.moveTo(X+PW,Y+PH+16); g.lineTo(X+PW,Y+PH+32); g.stroke();
    g.fillStyle = ink; g.font = '600 15px Arial'; g.textAlign = 'center'; g.fillText('12 - 0', X+PW/2, Y+PH+44); g.textAlign = 'left'; });
  const cy = OH/2;
  parts.tv = kit.mesh(kit.rbox(TW, TH, 1.6, .25, .12), new T.MeshStandardMaterial({color:0x25272d,emissive:0x17181d}), 0, cy, -.1, group);
  const scr = kit.decal(cv, SW, SH, {emissive:.42, roughness:.25}); scr.material.transparent = false; scr.material.depthWrite = true; scr.position.set(0, cy, .72); group.add(scr); parts.screen = scr;
  // 2x4 box frame round the TV: 3.5 in deep, 1.5 in edge showing at the front (as built in the shop)
  parts.frame = kit.group(group);
  function stick(len, x, y, rotZ){ const b = kit.board({size:[FW,FT], length:len}); const g = kit.group(parts.frame, x, y, 0); b.position.x = -len/2; g.add(b); g.rotation.z = rotZ; return g; }
  stick(OW, 0, FT/2, 0); stick(OW, 0, OH-FT/2, 0); stick(OH-2*FT, -OW/2+FT/2, cy, Math.PI/2); stick(OH-2*FT, OW/2-FT/2, cy, Math.PI/2);
  // Back shell, recessed vents and wood-frame fixings.
  kit.mesh(kit.rbox(TW*.38,TH*.42,1.03,.32,.13),kit.mat.char,0,cy-8,-1.36,parts.frame);
  const slots=new T.InstancedMesh(new T.BoxGeometry(.19,1.12,.068),kit.mat.slot,28);
  for(let i=0;i<28;i++)slots.setMatrixAt(i,new T.Matrix4().makeTranslation((i-13.5)*.76,cy+TH*.21-8,-1.88));
  parts.frame.add(slots);
  for(const sign of [-1,1]){
    for(const y of [.74,OH-.74])for(const dx of [.51,1.08])
      kit.mesh(kit.cyl(.104,.07,'z',8),kit.mat.steel,sign*(OW/2-dx),y,FW/2,parts.frame);
    for(const y of [cy-4,cy+4])kit.mesh(kit.cyl(.26,.2,'z',8),kit.mat.galv,sign*6,y,-1.91,parts.frame);
  }
  parts.mount = kit.group(group);
  if(opts.mount==='bridge'){
    const m=parts.mount,steel=new T.MeshStandardMaterial({color:0x9a9ba0,emissive:0x424348}), zinc=kit.mat.galv;
    group.position.y=4.5;
    const frameBrace=new T.MeshStandardMaterial({color:'#737681',roughness:.4,emissive:0x414249});
    kit.mesh(kit.rbox(12,.38,4,.17,.08),steel,0,-3.6,-2.85,m);
    for(const s of [-1,1]){
      kit.mesh(new T.BoxGeometry(1.32,cy+2, .38),steel,s*4.95,(cy-5.2)/2,-2.85,m);
      for(let j=0;j<6;j++)kit.mesh(new T.BoxGeometry(.41,1,.4),kit.mat.slot,s*4.95,2+j*2.6,-2.87,m);
      kit.mesh(kit.cyl(.36,.38,'z',6),zinc,s*4.95,-2.5,-3.1,m);
      kit.mesh(kit.tube([[s*TW*.43,6,-2.3],[s*11,cy+8,-2.3],[s*7,OH-3,-2.3],[0,OH-3,-2.3]],.32,{segments:14,radial:6}),frameBrace,0,0,0,m);
    }
    for(const y of [6,OH-10,OH-3])kit.mesh(kit.cyl(.32,TW*.94,'x',8),frameBrace,0,y,-1.95,m);
    kit.mesh(kit.rbox(22,14,.64,.6,.11),kit.mat.char,0,cy-8,-2.14,m);
    for(const dx of [-4.95,4.95])for(const dz of [-1.46,1.46]){
      kit.mesh(kit.cyl(.32,.33,'y',6),zinc,dx,-3.28,-2.85+dz,m);
      kit.mesh(kit.cyl(.16,.75,'y',10),zinc,dx,-3.73,-2.85+dz,m);
    }
    for(const y of [cy-12,cy-2]){
      kit.mesh(kit.rbox(17,1.7,1.05,.14,.08),steel,0,y,-1.39,m);
      for(const dx of [-7,7])kit.mesh(kit.cyl(.31,.32,'z',6),zinc,dx,y,-2,m);
    }
    for(const s of [-1,1]){
      kit.mesh(new T.BoxGeometry(2.12,5.22,1.27),kit.mat.char,s*7.6,9,-3.1,m);
      kit.mesh(kit.cyl(.19,2,'x',8),zinc,s*8.7,8,-3.1,m);
      kit.mesh(kit.tube([[s*9,8,-3],[s*13,9,-3],[s*14,4,-3],[s*10,3,-4],[s*6,5,-4],[s*4,2,-4],[1,-2,-3]],.14,{segments:28,radial:5}),s>0?kit.mat.rubber:zinc,0,0,0,m);
    }
    kit.mesh(kit.tube([[7,cy-5,-1],[6,5,-3],[4,.3,-3.8],[2,-2,-3.8],[1,-4.2,-3.6]],.14),kit.mat.rubber,0,0,0,m);
  } else if(opts.mount==='hang'){ const drop = opts.drop==null?30:opts.drop;
    [-OW*.3, OW*.3].forEach(x=>{ const n = Math.ceil(drop/1.5), lm = new T.InstancedMesh(new T.TorusGeometry(.62,.13,4,6), kit.mat.galv, n), o = new T.Object3D(); for(let i=0;i<n;i++){ o.position.set(x, OH+.6+i*1.5, 0); o.scale.set(1,1.5,1); o.rotation.y = i%2?0:Math.PI/2; o.updateMatrix(); lm.setMatrixAt(i, o.matrix); } lm.castShadow = false; parts.mount.add(lm);
      kit.mesh(kit.rbox(1.6,2.4,.25,.1,.05), kit.mat.galv, x, OH-.6, FW/2+.1, parts.mount);
      kit.mesh(kit.cyl(.23,.19,'z',6),kit.mat.steel,x,OH-.8,FW/2+.29,parts.mount);
      kit.mesh(new T.TorusGeometry(.52,.115,6,16),kit.mat.galv,x,OH+.45,FW/2,parts.mount);
      kit.mesh(kit.cyl(.16,FW/2,'z',10),kit.mat.galv,x,OH+.49,FW/4,parts.mount); }); }
  else if(opts.mount==='wall'){ kit.mesh(kit.rbox(OW*.5, 4, 2, .2, .1), kit.mat.steel, 0, cy, -FW/2-1, parts.mount); }
  for(const root of [parts.frame,parts.mount])mergeFramingPart(T,parts,root);
  return { group, parts, dims:{diag:diag, screenW:+SW.toFixed(1), screenH:+SH.toFixed(1), frameW:+OW.toFixed(1), frameH:+OH.toFixed(1), depth:FW},
    notes:'Wood-framed TV in a 2x4 box frame, as in framing-1/2.jpg. TV size is an estimate from the photo. Screen content is a made-up panel viewer page with panel '+name+'.' };
};

/* ===== shop-crane ===== */
/* Gorbel free-standing work station bridge crane, 1000 lb (refs/framing-1.jpg, framing-2.jpg; label "GORBEL 1000").
   Blue support structure: 4 square-tube posts on base plates, a header beam across the top of each end pair,
   two trussed enclosed-track runways on header brackets. Yellow truss-style bridge
   (enclosed track with a top chord and verticals) rides the runways; trolley with an electric chain hoist
   (black body, orange end), chain, hook block, pendant. Yellow flat cable loops along the bridge.
   opts: {length:264 (runway, along X), span:216 (bridge, along Z), height:138 (under-header clearance),
          bridgeX:0..1 (0.25), trolley:0..1 (0.5), hook:0..1 (0 = up)}
   animate(t): trolley travels along the bridge and the hook lowers (t 0..1).
   Origin at floor centre of the four posts. Gorbel work station cranes: enclosed track, freestanding,
   capacities 150-4000 lb; this one sized from the photos (posts about 12 ft, bay about 18 x 22 ft), not measured. */
APS3D.models['shop-crane'] = function(T, kit, opts){
  opts = opts || {};
  const L = opts.length || 264, S = opts.span || 216, HH = opts.height || 138;
  const group = new T.Group(), parts = {};
  const blue = kit.paint('#294975', {roughness:.5, clearcoat:.3}), yel = kit.paint('#e6c765', {roughness:.6, clearcoat:.15}), orange = kit.paint('#e0661f', {roughness:.5});
  const gc = {};
  function tubeGeo(a, b, len, axis){ const k = [a,b,len,axis].join('|'); if(gc[k]) return gc[k];
    const g = new T.ExtrudeGeometry(kit.rshape(a, b, Math.min(.35,a/5,b/5)), {depth:len, bevelEnabled:false, curveSegments:2}); g.translate(0,0,-len/2);
    if(axis==='x') g.rotateY(Math.PI/2); else if(axis==='y') g.rotateX(-Math.PI/2); return gc[k] = g; }
  // enclosed track profile (inverted U with lower lips), run along an axis
  function trackGeo(w, h, len, axis){ const k = ['t',w,h,len,axis].join('|'); if(gc[k]) return gc[k];
    const s = new T.Shape(), a = w/2, lip = w*.3, t = .25; s.moveTo(-a,0); s.lineTo(-a+lip,0); s.lineTo(-a+lip,t); s.lineTo(-a+t,t); s.lineTo(-a+t,h-t); s.lineTo(a-t,h-t); s.lineTo(a-t,t); s.lineTo(a-lip,t); s.lineTo(a-lip,0); s.lineTo(a,0); s.lineTo(a,h); s.lineTo(-a,h); s.closePath();
    const g = new T.ExtrudeGeometry(s, {depth:len, bevelEnabled:false}); g.translate(0,0,-len/2); if(axis==='x') g.rotateY(Math.PI/2); return gc[k] = g; }
  const PX = L/2 - 8, PZ = S/2 + 10, POST = HH>=160?5:4, yHdr = HH + 3;       // posts, header centre height (header 8 deep)
  const {B,C,bolt,hose,face}=framingHardware(T,kit);
  const black=kit.mat.plasticBlack, zinc=kit.mat.galv, pi=Math.PI;
  const structure=parts.structure=kit.group(group);
  for(const sx of [-1,1]){
    const x=sx*PX;
    for(const sz of [-1,1]){
      const z=sz*PZ;
      kit.mesh(tubeGeo(POST,POST,HH,'y'),blue,x,HH/2,z,structure);
      for(const s of [-1,1]){
        B(structure,blue,x,.3,z+s*(POST/2+1.5),POST+3.375,.6,3);
        for(const d of [-1,1])bolt(structure,x+d*(POST/2+.6),.6,z+s*(POST/2+1.5),'y',1,.59);
      }
      B(structure,blue,x,HH-.4,z,9,.8,9);
      for(const a of [-3.5,3.5])for(const b of [-3.5,3.5])bolt(structure,x+a,HH-.8,z+b,'y',-1,.45);
    }
    kit.mesh(tubeGeo(6,6,2*PZ+12,'z'),blue,x,yHdr,0,structure);
  }
  const RZ=S/2, depth=2*PX>300?17.0625:2*PX>240?13.9375:11.0625, hangerDrop=2*PX>300?5:2, yRun=HH-depth-hangerDrop;
  const run=parts.runways=kit.group(group);
  for(const sz of [-1,1]){
    const z=sz*RZ;
    kit.mesh(trackGeo(3,3.125,L,'x'),blue,0,yRun,z,run);
    kit.mesh(tubeGeo(2.6,2.5,L,'x'),blue,0,HH-hangerDrop-1.25,z,run);
    const bays=Math.ceil((L-10)/48);
    for(let i=0;i<=bays;i++)B(run,blue,(L-10)*(i/bays-.5),yRun+depth/2+.3125,z,2.5,depth-5.625,2);
    for(const s of [-1,1]){
      const x=s*PX;
      B(run,blue,x,HH-hangerDrop+.35,z,6,.7,5.6);
      for(const dx of [-1.9,1.9]){
        C(run,zinc,x+dx,HH-hangerDrop/2,z,.31,hangerDrop,'y');
        C(run,zinc,x+dx,HH-hangerDrop+1,z,.59,.54,'y',6);
      }
      for(const a of [-2.25,2.25]){
        B(run,blue,x,HH-hangerDrop-1,z+a,6,4,.32);
        for(const dx of [-2,2])bolt(run,x+dx,HH-hangerDrop-1.6,z+a,'z',Math.sign(a),.34);
      }
      B(run,black,s*(L/2-1.5),yRun+1.4,z,3,2.7,2.8);
      C(run,zinc,s*(L/2-1.5),yRun+1.4,z,.42,4.2,'z',6);
    }
  }
  // sway rods from the header ends up to the roof framing (opts.ceiling = height they reach, 0 = none)
  const CH=opts.ceiling||0;
  if(opts.ceiling==null||CH>HH+10)parts.sway=kit.group(group);
  if(CH>HH+10){
    for(const sx of [-1,1])for(const sz of [-1,1]){
      const x=sx*(PX-30),top=CH+x*(opts.roofSlope||0);
      const a=new T.Vector3(sx*PX,HH+6.25,sz*(PZ-4)),b=new T.Vector3(x,top-.53,sz*(PZ-46));
      const delta=b.clone().sub(a),mid=a.clone().lerp(b,.5);
      const rod=C(parts.sway,zinc,mid.x,mid.y,mid.z,.55,delta.length(),'y',8);
      rod.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize());
      for(const pt of [a,b]){
        B(parts.sway,blue,pt.x,pt.y,pt.z,4,.64,5);
        for(const d of [-1,1])bolt(parts.sway,pt.x+d*1.4,pt.y+(pt===a?.32:-.32),pt.z,'y',pt===a?1:-1);
      }
    }
  }
  // bridge (moves along X)
  const bridge = parts.bridge = kit.group(group, 0, 0, 0); const yBr=yRun-4.75;
  const BL=S+14;
  kit.mesh(trackGeo(3,3.0625,BL,'z'),yel,0,yBr,0,bridge);
  // Truss stops short of the runway tracks at both end trucks.
  kit.mesh(tubeGeo(2.5,2.5,S-12,'z'),yel,0,yBr+12.875,0,bridge);
  for(let i=0;i<=7;i++)B(bridge,yel,0,yBr+7.34,(S-14)*(i/7-.5),2,8.57,2.2);
  for(const s of [-1,1]){
    B(bridge,blue,0,yBr+3.71,s*RZ,10,1.3,5);
    B(bridge,blue,0,yRun,s*RZ,9,2.5,.62);
    for(const side of [-1,1]){
      B(bridge,blue,side*1.7,yBr+2.03,s*RZ,.27,3.85,5);
      C(bridge,zinc,side*1.89,yBr+1.68,s*RZ,.48,.28,'x',6);
      B(bridge,blue,side*1.63,yBr+3.27,s*RZ,2.85,.31,5.8);
    }
    for(const x of [-3,3])for(const side of [-1,1]){
      C(bridge,black,x,yRun+1.4,s*RZ+side*.84,1,.84,'z');
      bolt(bridge,x,yBr+3.5,s*RZ+side*2.5,'z',side);
    }
    B(bridge,black,0,yBr+1.5,s*(BL/2-1.5),2.6,2.55,3);
    C(bridge,zinc,0,yBr+1.65,s*(BL/2-1.5),.39,4,'x',6);
    B(bridge,blue,0,yBr+1.55,s*(BL/2),3.45,3.55,.34);
  }
  for(const s of [-1,1]){
    B(bridge,zinc,s*1.48,yBr+7.96,BL/2-39,.16,8.25,23);
    for(const dy of [-3.36,3.36]){
      // Centre the packer over the last truss web behind the sign.
      const web=(S-14)*(6/7-.5);
      B(bridge,blue,s*1.2,yBr+7.96+dy,web,.4,.86,1.6);
    }
    face(bridge,s*1.59,yBr+7.96,BL/2-39,22.8,8.1,s*pi/2,(g,w,h)=>{
      g.fillStyle='#efede7';g.fillRect(0,0,w,h);g.fillStyle='#19191b';g.textAlign='center';
      g.font='900 157px Arial';g.fillText('GORBEL',384,142,730);g.font='bold 113px Arial';g.fillText('1000',384,250);
    });
  }
  // festoon under the bridge: yellow flat cable looping from the runway end to the hoist trolley
  const bfest = parts.festoon = parts.bridgeFestoon = kit.group(bridge);
  // trolley + hoist (moves along Z on the bridge)
  const trolley = parts.trolley = kit.group(bridge, 0, yBr, 0);
  // Two pressed plates straddle the eye, four nylon rollers run inside the slot.
  const cheek=new T.Shape();
  cheek.moveTo(-4.1,2.15);cheek.lineTo(4.1,2.15);cheek.lineTo(4.1,.42);cheek.lineTo(3.14,.1);
  cheek.lineTo(3.14,-1.87);cheek.lineTo(.43,-4.97);cheek.lineTo(-.43,-4.97);
  cheek.lineTo(-3.14,-1.87);cheek.lineTo(-3.14,.1);cheek.lineTo(-4.1,.42);cheek.closePath();
  const pressedPlate=new T.ExtrudeGeometry(cheek,{depth:.17,bevelEnabled:false}).rotateY(pi/2);
  const nylon=kit.plastic('#f0e0ba');
  for(const s of [-1,1]){
    kit.mesh(pressedPlate,blue,s*.32-.085,0,0,trolley);
    B(trolley,blue,s*.29,-1.13,0,.37,.24,6.25);
    C(trolley,black,.41*s,-1.87,0,.15,.04,'x',8);
    for(const z of [-2.69,2.69]){
      C(trolley,nylon,s*.82,1.3,z,1.04,.78,'x',18);
      C(trolley,black,s*1.22,1.3,z,.65,.04,'x');
      bolt(trolley,s*1.25,1.3,z,'x',s,.36);
    }
  }
  B(trolley,kit.mat.steel,0,-4.52,0,.45,1.74,1.68,.2);
  C(trolley,zinc,0,-4.05,0,.42,2.8,'x',10);
  for(const s of [-1,1])bolt(trolley,.5*s,-4.05,0,'x',s,.55);
  hose(trolley,zinc,.046,[[1.25,-4.73,0],[1.25,-3.48,0],[1.24,-3.35,.18],[1.25,-3.48,.23],[1.25,-4.56,.24],[1.25,-4.77,.41]],18);
  const hoist=parts.hoist=kit.group(trolley,0,-8.6,0);
  hoist.rotation.y=-pi/2;
  const dark=new T.MeshStandardMaterial({color:'#505157',emissive:0x17181a,roughness:.55});
  const rib=new T.MeshStandardMaterial({color:'#898b8e',emissive:0x353739,roughness:.48,metalness:.18});
  C(hoist,dark,0,0,7,2.88,7.5,'z',20);
  for(let i=0;i<20;i++){
    const a=i*pi/10;
    B(hoist,dark,3*Math.cos(a),3*Math.sin(a),7,.48,.12,6.75).rotation.z=a;
  }
  for(const y of [-.97,.97])for(const z of [5.5,8.4]){
    C(hoist,rib,2.97,y,z,.19,.64,'x',10);
    C(hoist,black,3.3,y,z,.11,.035,'x',6);
  }
  C(hoist,black,0,0,10.84,3.46,1.32,'z',12);
  // Rolled shallow fan cowl, black fan recessed behind a perforated disc.
  kit.mesh(kit.lathe([[3.12,11.46],[3.12,11.95],[3.04,12.12],[2.86,12.21],[2.54,12.21]],28).rotateX(pi/2),black,0,0,0,hoist);
  C(hoist,black,0,0,11.88,2.66,.24,'z',24);
  const grille=new T.Shape();
  grille.absarc(0,0,2.67,0,2*pi);
  for(let i=0;i<18;i++){
    const a=i*pi/9,cs=Math.cos(a),sn=Math.sin(a),slot=new T.Path();
    slot.absarc(2.24*cs,2.24*sn,.15,a-pi/2,a+pi/2);
    slot.absarc(1.02*cs,1.02*sn,.15,a+pi/2,a+1.5*pi);
    slot.closePath();grille.holes.push(slot);
  }
  kit.mesh(new T.ExtrudeGeometry(grille,{depth:.08,curveSegments:3,bevelEnabled:false}),rib,0,0,12.14,hoist);
  kit.mesh(new T.TorusGeometry(1.73,.073,4,32),rib,0,0,12.214,hoist);
  C(hoist,dark,0,0,12.23,.65,.12,'z',16);
  C(hoist,black,0,0,12.31,.31,.09,'z');
  B(hoist,black,0,0,0,7,7.4,6.5,.79);
  B(hoist,orange,0,0,2.63,7.2,7.6,2.25,.61);
  B(hoist,black,0,0,-4.2,8,9,2.42,.68);
  B(hoist,orange,0,0,-6.65,8.1,9.1,3.36,.84);
  for(const s of [-1,1]){
    for(let i=0;i<6;i++)B(hoist,black,s*3.61,.52+i*.38,2.57,.06,.15,1.19);
    for(let y of [-3.4,3.4])bolt(hoist,s*3,y,-8.34,'z',-1,.2);
    face(hoist,s*3.52,1.5,-.44,3.48,2,s*pi/2,(g,w,h)=>{
      g.fillStyle='#f1f1ea';g.fillRect(0,0,w,h);g.fillStyle='#f0c139';g.fillRect(0,0,w,96);
      g.fillStyle='#232322';g.font='bold 82px Arial';g.fillText('WARNING',127,79);
      for(let j=0;j<7;j++)for(let k=0;k<3;k++)g.fillRect(24+k*252,141+38*j,207-(j*k*17)%70,10);
    });
  }
  B(hoist,dark,2.7,-6.64,-.24,5.48,7.6,7.4,.46);
  B(hoist,yel,2.7,-2.84,-.24,5.6,.2,7.53);
  for(let i=0;i<10;i++){
    const z=-3.65+.76*i;
    B(hoist,rib,5.59,-6.56,z,.37,7.39,.116);
    B(hoist,rib,2.74,-10.56,z,5.46,.34,.116);
  }
  for(const x of [1,4.4])bolt(hoist,x,-3.7,3.5,'z',1,.17);
  B(hoist,zinc,2.85,.52,3.8,1.22,1,.12);
  hose(hoist,yel,.18,[[0,0,11],[-3,-6,11],[-4,-8,9],[-2,-7,6],[0,-3,6]],44);
  hose(hoist,black,.16,[[2,3.47,0],[3,5,4],[2,7,4],[0,7,1],[0,6,0]]);
  hose(hoist,black,.15,[[-2,-2,4],[-3,-14,7],[-3,-25,6],[-2.8,-27,5.6],[-2.55,-28,4.8],[-2.3,-28.2,3.8],[-2,-27.4,2.6],[-2,-25,2],[-2,-17,2],[-2,-2,2]],144);
  const chain = parts.chain = kit.mesh(kit.cyl(.35,1,'y',6), kit.mat.galv, -1,-3,0, hoist); chain.geometry.translate(0,-.5,0);
  const hook = parts.hook = kit.group(hoist,-1,-8,0);
  kit.mesh(kit.rbox(3.2,4.4,2.6,.8,.3), orange, 0,-2.2,0, hook);
  B(hook,black,0,-.33,0,3.23,.66,2.57,.19);
  kit.mesh(kit.tube([[0,-4.2,0],[0,-5.6,0],[1.5,-7.2,0],[0,-8.8,0],[-1.6,-7.6,0],[-1.5,-6.6,0]], .42, {segments:20, radial:8}), kit.mat.steel, 0,0,0, hook);
  // Alternating links follow the changing hook height.
  const linkPitch=.81,links=new T.InstancedMesh(new T.TorusGeometry(.275,.085,4,8),black,Math.ceil(HH/linkPitch)+16);
  links.frustumCulled=false;hoist.add(links);
  chain.visible=false;
  for(const sign of [-1,1]){
    kit.mesh(kit.cyl(.68,.34,'z',12),kit.mat.steel,0,-2.1,sign*1.38,hook);
    kit.mesh(kit.cyl(.35,.4,'z',6),kit.mat.galv,0,-2.1,sign*1.47,hook);

  }
  kit.mesh(kit.cyl(.79,1.1,'y',12),kit.mat.steel,0,-4.56,0,hook);
  kit.mesh(kit.tube([[-.12,-5.33,0],[-.73,-6,0],[-1.46,-6.78,0]],.115,{segments:5,radial:5}),kit.mat.galv,0,0,0,hook);
  // pendant: cable down to a yellow push-button station
  const pend=parts.pendant=kit.group(hoist,-3,-2,3);
  const cord=Math.max(15,yBr-10.6-42);
  hose(pend,black,.2,[[0,0,0],[-5,-cord*.24,4],[-7,-cord*.66,8],[-7,-cord,9]]);
  B(pend,yel,-7,-cord,9,2.45,7,1.94,.52);
  C(pend,black,-7,-cord+4,9,.61,1.3);
  for(let i=0;i<3;i++)C(pend,i?black:kit.mat.red,-7,-cord+2-i*2,10.1,.52,.53,'z');
  // The last strip terminates at the trolley rather than hanging below the slot.
  B(trolley,zinc,0,-.79,-3,1.67,.32,1.05);
  for(const s of [-1,1])bolt(trolley,.64*s,-.96,-3,'y',-1,.127);
  const st = {bridgeX: opts.bridgeX==null?.25:opts.bridgeX, trolley: opts.trolley==null?.5:opts.trolley, hook: opts.hook||0};
  // Reuse a flat cable strip at each bay. Keep all seven loops through trolley travel.
  const loops=[];
  for(let i=0;i<7;i++){
    const glider=kit.group(bfest);
    B(glider,black,0,.61,0,1.34,1.9,1.31);
    B(glider,zinc,0,-.49,0,1.8,.45,1.34);
    C(glider,zinc,0,.27,0,.21,1.62,'x',6);
    for(const side of [-1,1]){
      B(glider,zinc,.72*side,-.12,0,.16,.74,.32);
      B(glider,black,side*.82,.72,0,.58,.41,1.56);
      C(glider,zinc,side*.65,-.49,0,.11,.72,'y',6);
    }
    mergeFramingPart(T,{},glider);
    const geom=cableGeometry();
    const loop=kit.mesh(geom,yel,0,0,0,bfest);
    loops.push({glider,loop});
  }
  // The 844 low angle separates the compact runway supply from the yellow bridge loops.
  const supply=parts.runwaySupply=kit.group(group,-L/2+2,yRun-.88,-RZ);
  // Four curled steel clips on a short angle at the supply end.
  B(supply,blue,3.21,.76,1.38,8.24,.24,2.1);
  B(supply,blue,3.21,.14,2.34,8.24,1.26,.18);
  for(let i=0;i<4;i++){
    const x=.19+i*2.02;
    bolt(supply,x,.28,2.44,'z',1,.23);
    hose(supply,zinc,.119,[[x-.54,.64,1.7],[x-.53,-.62,1.7],[x,-1,1.7],[x+.54,-.6,1.7],[x+.54,.64,1.7]],20);
    B(supply,zinc,x,-.45,1.72,1.21,.21,.86);
  }
  hose(supply,zinc,.18,[[.42,.63,1.3],[-1,.23,1.3],[-1,-1.9,1.3],[-.3,-2.52,1.3],[.32,-2.11,1.3]],24);
  mergeFramingPart(T,{},supply);
  const runwayLeads=[];
  for(let i=0;i<4;i++){
    const hanger=kit.group(supply);
    B(hanger,blue,0,.42,0,1.08,1.42,.84);
    B(hanger,zinc,0,0,0,1.14,.37,1.8);
    C(hanger,zinc,0,.42,0,.16,1.41,'z',6);
    const lead=kit.mesh(cableGeometry(),yel,0,0,0,hanger);
    lead.rotation.y=pi/2;
    lead.userData.keep=true;
    runwayLeads.push({hanger,lead});
  }
  const leadEnd=kit.group(bridge,-6,yRun-.88,-RZ);
  B(leadEnd,blue,.74,.18,0,1.65,.5,1.63);
  B(leadEnd,blue,1.54,.25,0,1.46,1.23,.36);
  bolt(leadEnd,1.72,.24,.18,'z',1,.19);
  hose(leadEnd,yel,.18,[[0,0,0],[.6,-4,0],[2.8,-6.45,-2],[5.8,-5.75,-3],[6,-4.75,-3]],36);
  // Keep the section fixed as the distances between gliders change.
  function cableGeometry(){
    const g=new T.BufferGeometry(),ix=[];
    for(let i=0;i<40*8;i+=2)ix.push(i,i+1,i+8,i+1,i+9,i+8);
    g.setIndex(ix);
    g.setAttribute('position',new T.Float32BufferAttribute(new Float32Array(41*8*3),3));
    return g;
  }
  function sag(mesh,depth,run,skew,flare=0,twist=0){
    const g=mesh.geometry,p=g.attributes.position;
    // Swing the ribbon across the span as it droops. Build an orthogonal
    // section at each sample so the flat faces survive even at the U turn.
    const tangent=new T.Vector3(),wide=new T.Vector3(),thin=new T.Vector3();
    for(let i=0;i<=40;i++){
      const t=i/40,a=pi*t,b=Math.sin(a),c=Math.cos(a);
      const x=skew*b*b,y=-depth*b,z=run*(1-c)/2-flare*2*b*c;
      tangent.set(2*skew*b*c,-depth*c,run*b/2-2*flare*(c*c-b*b)).normalize();
      wide.set(1,0,0).addScaledVector(tangent,-tangent.x).normalize();
      wide.applyAxisAngle(tangent,twist*b*(.82+.36*c));
      thin.crossVectors(wide,tangent);
      for(let j=0;j<8;j++){
        const corner=((j+1)>>1)%4,w=corner<2?-.5:.5,h=(corner===0||corner===3)?-.075:.075;
        p.setXYZ(i*8+j,x+w*wide.x+h*thin.x,y+w*wide.y+h*thin.y,z+w*wide.z+h*thin.z);
      }
    }
    p.needsUpdate=true;
    g.computeVertexNormals();g.computeBoundingSphere();
    if(g.boundingBox)g.computeBoundingBox();
  }
  function festoon(){
    const gap=(bridge.position.x-6-supply.position.x)/4;
    runwayLeads.forEach(({hanger,lead},i)=>{
      hanger.position.x=i*gap;
      sag(lead,Math.max(12,32.5-gap*.26+4.1*Math.cos(i*2)),gap,-4.2+i*2.7,Math.max(0,4.1-.31*gap),i%2?1.14:-1.21);
    });
    const start=-BL/2+4,reach=trolley.position.z-3-start;
    const spacing=Math.min(9.5,reach/7);
    // Five short bays stack at the clamp, two open toward the saddle.
    loops.forEach(({glider,loop},i)=>{
      const tail=(reach-5*spacing)/2;
      glider.position.set(0,yBr-.77,start+Math.min(i,5)*spacing+Math.max(0,i-5)*tail);
      loop.position.copy(glider.position);
      const width=i>=5?tail:spacing;
      sag(loop,i>=5?Math.max(14,31-width*.145):Math.max(24,38-reach*.036+1.8*Math.sin(i*2)),width,3.27*Math.sin(i*2.42),0,.77*Math.cos(i*1.44));
    });
  }
  function pose(){ bridge.position.x = -L/2+16 + (L-32)*st.bridgeX; trolley.position.z = -S/2+14 + (S-28)*st.trolley; festoon();
    // Include the bend radius of the hook and the bottom of the steel section.
    const minOrigin=34+3.25+8.8+.42;
    const drop = 6 + Math.max(0,Math.min(1,st.hook))*Math.max(0,yBr-8.6-8-6-minOrigin); chain.scale.y = drop; hook.position.y = -8 - drop;
    const count=Math.min(links.instanceMatrix.count,Math.max(1,Math.ceil((drop+4.5)/linkPitch))),link=new T.Object3D();
    links.count=count;
    for(let i=0;i<count;i++){
      link.position.set(-1,-3.5-(i+.5)*(drop+4.5)/count,0);link.rotation.y=i%2?Math.PI/2:0;
      link.scale.y=1.8;link.updateMatrix();links.setMatrixAt(i,link.matrix);
    }
    links.instanceMatrix.needsUpdate=true;links.boundingSphere=null;links.boundingBox=null; }
  pose();
  // merge every plain mesh under root into one mesh per material (keeps root as the named part)
  const mergePart = root => mergeFramingPart(T,parts,root);
  [...runwayLeads.map(a=>a.hanger),parts.structure,parts.runways,parts.sway,hook,parts.hoist,parts.pendant,parts.trolley,parts.bridge].filter(Boolean).forEach(mergePart);
  function animate(t){ t = Math.max(0, Math.min(1, t)); st.trolley = (opts.trolley==null?.5:opts.trolley) + (.85-(opts.trolley==null?.5:opts.trolley))*Math.min(1,t*2); st.hook = Math.max(0, t*2-1) ; pose(); }
  function set(o){ Object.assign(st, o); pose(); }
  return { group, parts, animate, set, dims:{runway:L, span:S, underHeader:HH, hookUp:+(yBr-8.6-8-6-8.8).toFixed(1), capacityLb:1000},
    notes:'Gorbel free-standing work station bridge crane, 1000 lb (label read from framing-2.jpg). Bay size and height scaled from the photos, not measured. Trussed runways with optional sway rods. Hoist maker unknown.' };
};

/* ===== framing-gantry ===== */
/* APS wall framing machine: Monet DeSauw Panel Bridge sold by Wasserman & Associates
   (refs/framing-1.jpg, framing-2.jpg).
   WHITE TABLE: two long rails that carry the wall's top and bottom plates on skate-wheel strips, on white tube
   legs with cross members; the front rail is the adjustable side (orange casters / floor blocks); a low track
   with a roller chain runs down each side for the bridge drive.
   GREEN BRIDGE: two uprights on base carriages riding the low tracks, top tie tube with the black air tank,
   a drive shaft across with flange bearings, the main beam with a linear rail and the stitcher tool carriage,
   gearmotor on the back upright, grey control enclosure on the +Z end with warning labels and
   a stack light. (The yellow punched bar with D handles in the photos is the crane's panel grapple: not modelled.)
   opts: {length:300 (table, along X), wall:100 (rail spacing, along Z), height:34 (wheel top), trackOut:24, overhang:72,
          gantryX:0..1 (rest position along the table, default .94), bridge:true, table:true, screens:true}
   animate(t): the bridge travels from one end of the table to the other (t 0..1).
   Origin: floor centre of the table. Electrical end +Z, operator -Z. */
APS3D.models['framing-gantry'] = function*(T, kit, opts){
  opts = opts || {};
  const L = opts.length || 300, WALL = opts.wall || 100, H = opts.height || 34;
  const group = new T.Group(), parts = {};
  const gc = {};
  function tubeGeo(a, b, len, axis){ const k = [a,b,len,axis].join('|'); if(gc[k]) return gc[k];
    const g = new T.ExtrudeGeometry(kit.rshape(a, b, Math.min(.22,a/5,b/5)), {depth:len, bevelEnabled:false, curveSegments:1}); g.translate(0,0,-len/2);
    if(axis==='x') g.rotateY(Math.PI/2); else if(axis==='y') g.rotateX(-Math.PI/2); return gc[k] = g; }
  const tube = (a,b,len,axis,mat,x,y,z,parent)=>kit.mesh(tubeGeo(a,b,len,axis), mat, x,y,z, parent);
  // clean white paint (Karl: no dirt or wear)
  const white = new T.MeshPhysicalMaterial({color:'#eceef0', roughness:.5, metalness:.05, clearcoat:.25, clearcoatRoughness:.5});
  const wgc = {}; function wTube(a,b,len,axis,x,y,z,parent){ const k = [a,b,len,axis].join('|'); const g = wgc[k] || (wgc[k] = tubeGeo(a,b,len,axis)); return kit.mesh(g, white, x,y,z, parent); }
  // clean faded sage green paint, no wear texture
  const green = new T.MeshStandardMaterial({color:'#668974', roughness:.58, metalness:.08,emissive:'#17281f'}), greenDk = new T.MeshStandardMaterial({color:'#53755e', roughness:.66, metalness:.08});
  const _mesh = kit.mesh; const gm = (geo, mat, x,y,z, parent, c, r)=>_mesh(geo, mat, x,y,z, parent, c, r);
  const orange = kit.paint('#e06a1c', {roughness:.5}), boxGrey = new T.MeshStandardMaterial({color:'#8e9397', roughness:.42, metalness:.2});
  const yel = kit.paint('#f0d21f', {roughness:.5, clearcoat:.2}), chainMat = new T.MeshStandardMaterial({color:'#2a2b2f', roughness:.6, metalness:.6});
  const x0 = -L/2, ZR = WALL/2, ZT = ZR + (opts.trackOut==null?24:opts.trackOut);         // rail centres, low track centres
  const m4 = new T.Matrix4();

  const {B,C,hose,bolt,face,sign}=framingHardware(T,kit);
  const black=kit.mat.plasticBlack, steel=kit.mat.steel, zinc=kit.mat.galv, rubber=kit.mat.rubber, pi=Math.PI;
  /* ---------------- white table ---------------- */
  let feedCarrier;
  const table = parts.table = kit.group(group);
  if(opts.table !== false){
    const wheelPos = [];
    [-1,1].forEach(s=>{ const z = s*ZR; const side = kit.group(table); parts[s>0?'railFront':'railBack'] = side;
      wTube(3,5,L,'x', 0,H-6.2,z, side);                                         // main rail tube
      kit.mesh(kit.alongX((()=>{ const c = new T.Shape(); c.moveTo(-1.9,0); c.lineTo(1.9,0); c.lineTo(1.9,1.5); c.lineTo(1.75,1.5); c.lineTo(1.75,.15); c.lineTo(-1.75,.15); c.lineTo(-1.75,1.5); c.lineTo(-1.9,1.5); c.closePath(); return c; })(), L-2), kit.mat.char, x0+1,H-2.55,z, side);   // black wheel channel
      kit.mesh(new T.BoxGeometry(L-2,.5,.08), kit.mat.galv, 0,H-1.25,z+s*1.96, side, false);                  // bright edge of the wheel strip
      for(let x=x0+2, i=0; x<L/2-1.5; x+=1.5, i++) wheelPos.push([x, H-.97, z+(i%2?.78:-.78)]);
      wTube(5.5,4,L,'x',0,H-2,z+s*5,side);
      B(side,white,0,H-4.13,z+s*5.93,L,.24,3.52);
      B(side,white,0,H-4.76,z+s*4.31,L,1.32,.22);
      for(let x=x0+7;x<L/2;x+=24){
        B(side,white,x,H-5.1,z+s*6.23,2.87,1.81,.23);
        B(side,steel,x,H-5.71,z+s*6.36,.51,.62,.06);
        bolt(side,x,H-3.08,z+s*7.77,'z',s,.28);
      }
      wTube(2.5,3,L-6,'x',0,H-1.55,z-s*12,side);
      for(let x=x0+12;x<L/2;x+=48){
        B(side,white,x,H-3.9,z,2,1.6,17);
        B(side,orange,x,H-6,z-s*11,3.4,3.4,4);
        C(side,steel,x,H-6,z-s*11,.43,4.5,'z',6);
      }
      wTube(2,3,L-8,'x', 0,H-1.7,z-s*7.5, side);                                 // inboard clamp bar
      for(let x=x0+20; x<L/2-10; x+=40){ wTube(2,2,5.5,'z', x,H-3.4,z-s*4.5, side); }
      // yellow caution stickers on the outer face
      for(let x=x0+40;x<L/2-20;x+=96)
        sign(side,x,H-.81,z+s*7.78,4.35,1.37,s>0?0:pi,'CAUTION','KEEP HANDS CLEAR');
    });
    // The channel completely encloses the lower arc of these rollers.
    const wg = new T.CylinderGeometry(.97,.97,.7,6,1,false,pi-1.92,3.84); wg.rotateX(Math.PI/2); const wheels = new T.InstancedMesh(wg, new T.MeshStandardMaterial({color:'#e4e6ea', roughness:.3, metalness:.6}), wheelPos.length);
    wheelPos.forEach((p,i)=>{ m4.makeTranslation(p[0],p[1],p[2]); wheels.setMatrixAt(i,m4); }); wheels.castShadow = wheels.receiveShadow = true; table.add(wheels); parts.wheels = wheels;
    // leg frames every ~48 in: legs under each rail, cross tube low, upper cross tube, feet
    const frames = parts.frames = kit.group(table); const nF = Math.max(3, Math.round(L/50)+1);
    for(let i=0;i<nF;i++){ const x = x0+6 + (L-12)*i/(nF-1);
      [-1,1].forEach(s=>{ wTube(3,3,H-8.7,'y', x,(H-8.7)/2,s*ZR, frames); kit.mesh(tubeGeo(5,5,.4,'y'), white, x,.2,s*ZR, frames);
        wTube(3,3,H*.55,'y', x,H*.275,s*(ZR-18), frames);                          // inner short leg
        wTube(2,2,18,'z', x,H*.55-1,s*(ZR-9), frames); });
      wTube(3,3,2*ZR-3,'z', x,7,0, frames);                                       // low cross member
      if(i%2===0){ const b = kit.board({size:'2x4', length:2*ZR-40}); b.rotation.y = Math.PI/2; b.position.set(x, 9.3, (2*ZR-40)/2); frames.add(b); }   // wood blocking on the cross member
    }
    wTube(2,3,L-12,'x', 0,7,-ZR+20, frames); wTube(2,3,L-12,'x', 0,7,ZR-20, frames);     // low longitudinal ties
    wTube(3,3,L-6,'x',0,H-1.52,0,frames);
    for(let i=0;i<nF;i++){
      const x=x0+6+(L-12)*i/(nF-1);
      wTube(2,2,H-12,'y',x,(H+5)/2,0,frames);
      B(frames,white,x,H-4.5,0,2,2,WALL-19);
      B(frames,orange,x,H-7.5,ZR-13,4,4,4);
      C(frames,steel,x,H-7.5,ZR-13,.45,4.6,'x',6);
    }
    // pneumatic clamp cylinders (angled, bright) under the front rail
    for(let x=x0+60; x<L/2-40; x+=80){ const c = kit.mesh(kit.cyl(1.4,16,'z',12), kit.mat.alu, x,H*.5,ZR-11, frames); c.rotation.x = -.5; kit.mesh(kit.cyl(.45,9,'z',8), kit.mat.chrome, x,H*.5+5.6,ZR-1.5, frames).rotation.x = -.5;
      kit.mesh(tubeGeo(8,10,1,'z'), white, x,H*.42,ZR-18, frames); }
    // low tracks with roller chain, on short posts; orange casters and floor blocks on the front (adjustable) side
    const tracks = parts.tracks = kit.group(table);
    // A hex end is four triangles with shared boundary vertices.
    const studEnd=new T.ShapeGeometry(new T.Shape(Array.from({length:6},(_,i)=>new T.Vector2(.313*Math.cos(i*pi/3),.313*Math.sin(i*pi/3)))));
    // White channels with asymmetric wear strips, pinned chain and carrier trough.
    B(tracks,white,0,6,-ZT-5,L+8,.24,4);
    for(const dz of [-7,-3])B(tracks,white,0,6.8,-ZT+dz,L+8,1.6,.18);
    // The operator-side trough is empty at the infeed in 713. Terminate the
    // visible links at the moving lead bundle instead of crossing both stops.
    const count=Math.max(1,Math.ceil((L+4)/1.4));
    const block=new T.BoxGeometry(1.16,2.34,3);
    block.setIndex(Array.from(block.index.array.slice(0,18)).concat(Array.from(block.index.array.slice(24))));
    const carrier=new T.InstancedMesh(block,chainMat,count);
    const pins=new T.InstancedMesh(studEnd,steel,count);
    // Only the top and outer edges show between the recessed hinge blocks.
    const knuckle=new T.BoxGeometry(.34,1.42,2.7);
    knuckle.setIndex(Array.from(knuckle.index.array.slice(12,18)).concat(Array.from(knuckle.index.array.slice(24))));
    const spine=new T.InstancedMesh(knuckle,chainMat,count);
    tracks.add(carrier,pins,spine);
    feedCarrier=x=>{
      const end=Math.min(x+25,L/2+4);
      carrier.count=spine.count=pins.count=Math.max(0,Math.min(count,Math.floor((end-x0-9)/1.4)));
      for(let i=0;i<carrier.count;i++){
        const cx=end-.7-i*1.4;
        carrier.setMatrixAt(i,m4.makeTranslation(cx,7.36,-ZT-5));
        spine.setMatrixAt(i,m4.makeTranslation(cx-.68,7.36,-ZT-5));
        pins.setMatrixAt(i,m4.makeRotationY(pi).setPosition(cx,7.36,-ZT-6.51));
      }
      for(const mesh of [carrier,pins,spine]){
        mesh.instanceMatrix.needsUpdate=true;mesh.boundingBox=mesh.boundingSphere=null;
      }
    };
    // Shared silhouettes keep the long rows of alternating inner/outer plates inexpensive.
    // Analytic profile on each individual plate, with the exposed pin heads embossed in the map.
    const linkArt=kit.canvas(256,128,g=>{
      g.fillStyle='#474953';
      g.beginPath();g.arc(62,64,61,Math.PI/2,1.5*Math.PI);
      g.quadraticCurveTo(128,22,194,3);g.arc(194,64,61,-Math.PI/2,Math.PI/2);
      g.quadraticCurveTo(128,106,62,125);g.fill();
      for(const x of [62,194]){
        const grad=g.createRadialGradient(x-6,56,1,x,64,24);
        grad.addColorStop(0,'#d5d6db');grad.addColorStop(.73,'#898a91');grad.addColorStop(1,'#24252b');
        g.fillStyle=grad;g.beginPath();g.arc(x,64,24,0,2*pi);g.fill();
      }
    });
    const linkMap=new T.CanvasTexture(linkArt);linkMap.colorSpace=T.SRGBColorSpace;
    const linkSteel=new T.MeshStandardMaterial({map:linkMap,alphaTest:.47,metalness:.32,roughness:.47});
    const strap=new T.PlaneGeometry(1.44,.62);
    const pitch=.75,nLinks=Math.floor((L+8)/pitch);
    const row=(geo,mat,n)=>{
      const mesh=new T.InstancedMesh(geo,mat,n);
      tracks.add(mesh);return mesh;
    };
    const plates=row(strap,linkSteel,nLinks*4);
    const rollers=row(new T.CylinderGeometry(.232,.232,.81,4,1,true,pi*.5,pi).rotateX(pi/2),chainMat,nLinks*2);
    const caps=row(new T.PlaneGeometry(.78,.102).rotateX(-pi/2),chainMat,nLinks*4);
    const sink=new T.CylinderGeometry(.25,.14,.072,8,1,true);
    const index=sink.index.array;
    for(let i=0;i<index.length;i+=3)[index[i],index[i+1]]=[index[i+1],index[i]];
    sink.computeVertexNormals();
    const recess=new T.CircleGeometry(.15,8).rotateX(-pi/2);
    const oxide=kit.paint('#634437'),wearStrip=kit.paint('#46484c');
    let link=0;
    [-1,1].forEach(s=>{ const z = s*ZT;
      B(tracks,white,0,8.13,z,L+8.8,2.34,3.6);
      B(tracks,steel,0,8.81,z+s*1.84,L+8.8,.45,.12);
      B(tracks,white,0,7.23,z+s*2,L+8.8,.24,.49);
      B(tracks,steel,0,9.41,z,L+8.8,.28,4.5);
      if(s>0)B(tracks,oxide,0,6.9,z,L+8.8,.14,3.64);
      // 713 looks down the operator rail. From outside: trough, chain, flat, rod.
      const cz=z-(s>0?1.51:1.28),strip=z+(s>0?1.4:.24);
      if(s<0)C(tracks,steel,0,9.87,z+1.76,.43,L+8.8,'x');
      // Top skin around each countersink is triangulated with a real aperture.
      const skin=new T.Shape();
      skin.moveTo(x0-4.4,-.75);skin.lineTo(-x0+4.4,-.75);
      skin.lineTo(-x0+4.4,.75);skin.lineTo(x0-4.4,.75);skin.closePath();
      B(tracks,wearStrip,0,9.639,strip,L+8.8,.178,1.5);
      for(const edge of [-.73,.73])B(tracks,wearStrip,0,9.764,strip+edge,L+8.8,.072,.04);
      for(let x=x0-3,j=0;x<L/2;x+=6,j++){
        const hole=new T.Path();hole.absarc(x,0,.25,0,pi*2,true);skin.holes.push(hole);
        kit.mesh(sink,zinc,x,9.764,strip,tracks);
        kit.mesh(recess,black,x,9.729,strip,tracks);
        if(j%3!==1){
          kit.mesh(recess,zinc,x,9.738,strip,tracks);
          B(tracks,black,x,9.741,strip,.245,.008,.042);
        }
      }
      kit.mesh(new T.ShapeGeometry(skin,4).rotateX(-pi/2),wearStrip,0,9.8,strip,tracks);
      B(tracks,chainMat,0,9.71,cz,L+8.8,.32,1.14);
      for(let j=0;j<nLinks;j++,link++){
        const x=x0-4+j*pitch;
        rollers.setMatrixAt(link,m4.makeTranslation(x,9.93,cz));
        for(const d of [-1,1]){
          const i=2*link+(d>0?1:0),dz=j%2?.565:.435;
          plates.setMatrixAt(i,m4.makeRotationY(d<0?pi:0).setPosition(x+.375,9.93,cz+d*dz));
          caps.setMatrixAt(i,m4.makeTranslation(x+.375,10.172,cz+d*(dz-.06)));
        }
      }
      for(let i=0;i<nF;i++){ const x = x0+6 + (L-12)*i/(nF-1); wTube(2.5,2.5,7,'y', x+6,3.5,z, tracks); kit.mesh(tubeGeo(5,4.5,.35,'y'), white, x+6,.18,z, tracks); wTube(2,2,ZT-ZR-1.5,'z', x,7,s*(ZR+ZT)/2, tracks); }
    });
    // Pier beneath the adjustable rail in 810, clear of the last tubular leg.
    B(tracks,kit.paint('#aaa9a3'),L/2-24,3.415,ZT,7.75,6.83,7.75,.14);
    const hazard=kit.canvas(128,640,(g,w,h)=>{
      g.fillStyle='#f5c72b';g.fillRect(0,0,w,h);g.fillStyle='#18171b';g.transform(1,1,0,1,0,0);
      for(let y=-128;y<h;y+=128)g.fillRect(0,y,w,64);
    });
    const pole=kit.paint('#ffffff');pole.map=new T.CanvasTexture(hazard);pole.map.colorSpace=T.SRGBColorSpace;
    for(const s of [-1,1])for(const t of [-1,1]){
      const x=t*(L/2+8),z=s*(ZT-.4);
      const socket=kit.group(tracks,x,0,z+s*4.65);
      B(socket,orange,0,3.73,0,7,.28,7);
      for(const d of [-1,1]){
        B(socket,orange,0,8.18,d*3.39,7,8.62,.22);
        B(socket,orange,d*3.39,8.18,0,.22,8.62,6.56);
        C(socket,zinc,0,9.56,d*3.88,.26,.78,'z',10);
        for(let i=0;i<4;i++)C(socket,steel,0,9.56,d*(4.01+.07*i),.292,.031,'z',8);
        bolt(socket,0,9.56,d*3.51,'z',d,.46);
        B(socket,orange,d*2.9,1.84,0,1.2,3.5,6.8);
        B(socket,orange,d*3.5,.15,0,3,.3,7);
        for(const dz of [-2.54,2.54])bolt(socket,d*4.29,.3,dz,'y',1,.39);
      }
      C(socket,steel,0,9.56,0,.29,7,'z');
      const keeperZ=s>0?z+1.8:z-.14;
      B(tracks,white,x-t*5.12,10.74,keeperZ,3.1,1.88,1.2,.07);
      for(const d of [-1,1])bolt(tracks,x-t*5.12+d*1.05,11.68,keeperZ,'y',1,.28);
      C(tracks,pole,x,20,z+s*4.1,1.5,25, 'y',16);
      kit.mesh(new T.SphereGeometry(1.5,16,8),orange,x,32.5,z+s*4.1,tracks);
    }
    // Yellow stop visible in the empty leading end of the carrier trough (713).
    const wedge=kit.group(tracks,x0-4,6.12,-ZT-5);
    const ramp=new T.Shape();
    ramp.moveTo(0,0);ramp.lineTo(8,0);ramp.lineTo(8,.42);ramp.lineTo(0,3.1);ramp.closePath();
    kit.mesh(new T.ExtrudeGeometry(ramp,{depth:3.62,bevelEnabled:false}),yel,0,0,-1.81,wedge);
    for(const x of [2,5.75]){
      const mark=face(wedge,x,3.12-.335*x,0,2.48,2.48,0,(g,w,h)=>{
        g.strokeStyle='#17191a';g.lineWidth=41;g.lineJoin='round';
        g.beginPath();g.moveTo(384,38);g.lineTo(730,690);g.lineTo(38,690);g.closePath();g.stroke();
        g.fillStyle='#17191a';
        if(x<4){
          g.fillRect(235,535,298,55);g.fillRect(305,351,158,87);
          g.beginPath();g.moveTo(384,523);g.lineTo(310,450);g.lineTo(458,450);g.fill();
        }else{
          g.beginPath();g.arc(384,446,112,0,2*pi);g.stroke();
          g.beginPath();g.moveTo(265,564);g.lineTo(503,327);g.stroke();
        }
      });
      mark.rotation.order='ZXY';mark.rotation.set(-pi/2,0,-Math.atan(.335));
    }
    // The orange tabs straddle wheels that roll with the adjustable rail across Z.
    for(const x of [L/2-227,L/2-83]){
      if(x>L/2-10)continue;
      C(tracks,rubber,x,2.63,ZT+3.65,2.62,1.72,'x',16);
      B(tracks,white,x,5.48,ZT+6.12,5.36,5.27,.36,.12);
      B(tracks,orange,x,2.12,ZT+6.52,4.13,3.68,.36,.13);
      for(const dx of [-1.46,1.46]){
        B(tracks,steel,x+dx,5.8,ZT+6.38,.52,3.47,.21,.12);
        bolt(tracks,x+dx,4.71,ZT+6.49,'z',1,.45);
      }
      for(const s of [-1,1]){
        B(tracks,orange,x+s*1.04,3.9,ZT+3.65,.25,4.75,4.4);
        bolt(tracks,x+s*1.18,2.63,ZT+3.65,'x',s,.47);
      }
      B(tracks,white,x,6.35,ZT+3.4,4,.58,6.12);
      C(tracks,zinc,x,7.35,ZT+3.65,1.39,1.5);
      B(tracks,white,x,8.25,ZT+2.1,4.5,.5,6);
    }
    // 713: thin orange cheeks straddle the white end support and its round pivot.
    for(const s of [-1,1]){
      const z=s*ZR;
      B(table,white,x0+1.38,22,z,3,2.9,24);
      C(table,white,x0+1.38,24.8,z-s*4,1.51,16,'z',14);
      for(const d of [-1,1])B(table,orange,x0+1.38+d*1.61,26,z+s*2.6,.17,8.4,3);
      B(table,orange,x0+1.38,26,z+s*4.1,3.34,8.4,.18);
      for(const y of [24.2,27.3])bolt(table,x0+1.38,y,z+s*4.22,'z',s,.31);
    }
    // Lower the end stops clear of the wheels for an outgoing wall.
    const stopY=H-3.5-(opts.release?1.1:0);
    [-1,1].forEach(s=>kit.mesh(kit.rbox(.6,9,5,.2,.1), orange, L/2+.3,stopY,s*ZR, table));
  }

  yield;
  /* ---------------- green tool bridge ---------------- */
  const bridge = parts.bridge = kit.group(group);
  if(opts.bridge !== false){
    const ZF = ZT, ZB = -ZT, TOP = 80.5, yBeam = 57, yShaft = 73.7, OV = opts.overhang==null?72:opts.overhang;            // front overhang carries the control box
    // Two stamped ears and a dished shell, axis normal to the mounting plate.
    function pressedBearing(parent,y,z,side,upper){
      const p=kit.group(parent,0,y,z);
      if(side<0)p.rotation.y=pi;
      if(upper)p.scale.set(1.3,1.3,1.32);
      const flange=new T.Shape();
      flange.moveTo(-1.82,0);
      for(const d of [1,-1]){
        flange.bezierCurveTo(-1.82*d,1.1*d,-.91*d,2.18*d,-.62*d,2.57*d);
        flange.quadraticCurveTo(0,3.19*d,.62*d,2.57*d);
        flange.bezierCurveTo(.91*d,2.18*d,1.82*d,1.1*d,1.82*d,0);
      }
      kit.mesh(new T.ExtrudeGeometry(flange,{depth:.24,curveSegments:5,bevelEnabled:false}),steel,0,0,0,p);
      for(const d of [-1,1])bolt(p,0,d*2.26,.24,'z',1,.36);
      const r=upper?1.94:1.57;
      kit.mesh(kit.lathe([[r,.21],[r,.43],[r*.97,.61],[r*.86,.94],[r*.71,1.14],[r*.6,1.2]],24).rotateX(pi/2),steel,0,0,0,p);
      C(p,black,0,0,1.18,r*.66,.29,'z',20);
      C(p,zinc,0,0,1.39,r*.54,.24,'z',20);
      if(!upper)C(p,steel,0,0,1.61,.62,.34,'z',16);
      if(upper){
        const boss=kit.group(p,0,0,.55);boss.rotation.z=.86;
        C(boss,steel,0,1.99,0,.26,.43,'y',6);
        C(boss,zinc,0,2.25,0,.14,.21);
      }
    }
    // base carriages on the tracks
    for(const s of [-1,1]){
      const z=s*ZT;
      // 815 shows the lips of an open rectangular section and a slotted clamp.
      for(const side of [-1,1]){
        B(bridge,green,11,13.86+side*2.57,z,38,.21,4);
        B(bridge,green,11,13.86,z+side*1.9,38,5,.2);
      }
      const gusset=new T.Shape([[-10,11.2],[-10,17],[-8,17],[-8,25.7],[-6.1,25.7],[-6.1,11.2]].map(p=>new T.Vector2(...p)));
      kit.mesh(new T.ExtrudeGeometry(gusset,{depth:.47,bevelEnabled:false}),green,0,0,z-s*2.3-.24,bridge);
      B(bridge,green,-7.05,21.12,z-1.72*s,1.9,9.18,.78);
      B(bridge,black,-6.8,13.86,z,.08,4.92,3.6);
      C(bridge,black,-7.36,16.54,z,.14,.034,'y',10);
      C(bridge,zinc,-9.74,11.56,z+s*1.47,.75,.13,'y',12);
      B(bridge,steel,-9.4,11.33,z+s*.95,3.2,.27,4.35);
      B(bridge,black,-9.75,11.48,z+s*1.15,.6,.06,2.22);
      for(const end of [-1,1])C(bridge,black,-9.75,11.48,z+s*1.15+end*1.11,.3,.06);
      for(let j=0;j<5;j++)C(bridge,steel,-9.74,12.09+.084*j,z+s*1.47,.294,.031,'y',10);
      bolt(bridge,-9.74,11.55,z+s*1.47,'y',1,.57);
      C(bridge,zinc,-9.74,12.11,z+s*1.47,.27,.87,'y',8);
      // Sheet strap folded around the back gusset, two screws on the short leg.
      B(bridge,greenDk,-5.95,18.36,z-.12*s,.125,1.38,4.48);
      B(bridge,greenDk,-6.64,18.36,z-2.36*s,1.5,1.56,.125);
      B(bridge,greenDk,-4.44,18.36,z+2.12*s,3.14,1.24,.125);
      for(const y of [17.94,18.77])bolt(bridge,-6.015,y,z-.83*s,'x',-1,.19);
      for(const x of [-10.41,-8.4])C(bridge,black,x,11.48,z-.47*s,.14,.04);
      bolt(bridge,-4.62,18.36,z+s*2.185,'z',s,.23);
      B(bridge,greenDk,10,10.91,z,41,.58,7);
      if(s>0)B(bridge,green,0,48,z,6,64,4,.17);
      if(s<0)B(bridge,green,0,19,z,7.4,13.6,6.5,.18);
      const plateWidth=s>0?6.7:7.8;
      if(s>0){
        const cheek=new T.Shape([[-3.35,12.5],[3.23,12.5],[3.23,21],[3.68,25.65],[-3.35,25.65]].map(v=>new T.Vector2(...v)));
        kit.mesh(new T.ExtrudeGeometry(cheek,{depth:.46,bevelEnabled:false}),green,0,0,z+2,bridge);
      }else B(bridge,green,0,19,z-3.5,plateWidth,13,.46);
      for(const x of (s>0?[-2.5,2.5]:[-3,3]))for(const y of [13.6,24.4])bolt(bridge,x,y,z+(s>0?2.46:-3.73),'z',s,.41);
      const a=z+(s>0?2.46:-3.73);
      if(s<0)for(const dx of [-plateWidth/2,plateWidth/2])B(bridge,greenDk,dx,19,z+s*3.72,.08,12.85,.1);
      for(const dx of [-8.4,28])B(bridge,greenDk,dx,10.56,z,4,.25,7.3);
      pressedBearing(bridge,19,a,s,false);
      for(const x of [-5,26])C(bridge,steel,x,12.6,z+s*.8,1.35,1.48,'z');
    }
    // 810: shaft bearing, marked bracket and lower guide adjustment.
    const support=kit.group(bridge,0,0,ZF+2);
    const shaftMount=kit.group(support,0,yShaft-71,0);
    B(shaftMount,green,0,70.95,.29,6,13.6,.58);
    for(const x of [-2.94,2.94])C(shaftMount,greenDk,x,71,.55,.13,13.6,'y',6);
    for(const x of [-2,2])for(const y of [64.9,76.85])bolt(shaftMount,x,y,.61,'z',1,.36);
    pressedBearing(shaftMount,71,.58,1,true);
    B(support,green,0,54,.31,6.9,14,.62);
    B(support,green,-3.35,54,.33,.35,9,4.7);
    for(const y of [51,57])bolt(support,-3.53,y,2,'x',-1,.42);
    for(const x of [-2,2])for(const y of [51,57])bolt(support,x,y,.64,'z',1,.47);
    B(support,green,1.5,54,2.21,9,1.8,3.27,.16);
    B(support,green,0,49.86,1.91,6.76,.49,3.8);
    for(const x of [-2,2])C(support,zinc,x,49.31,2,.54,.58,'y',6);
    for(const s of [-1,1])B(support,black,4.5,57,3.23,.09,3.14,.07).rotation.z=s*.67;
    B(support,green,2,62.6,.7,10,2.8,1.4);
    B(support,green,4.5,57,1.2,3,3.6,4);
    C(support,black,5,54,2.49,2,1.6,'x',16);
    for(const y of [56,58])for(const z of [.15,2.3])bolt(support,6,y,z,'x',1,.22);
    for(const z of [ZF+22,ZF+32]){
      if(z>=ZF+OV-2)continue;
      hose(bridge,zinc,.14,[[-1.6,77.18,z],[-1.6,80.3,z],[-1.32,80.72,z],[1.31,80.72,z],[1.6,80.3,z],[1.6,77.18,z]],16);
      B(bridge,steel,0,77.29,z,3.8,.21,.79);
      for(const dx of [-1.6,1.6])C(bridge,zinc,dx,77.04,z,.29,.29,'y',6);
    }
    const shoePlate=kit.group(support,-3.9,54,1.34);
    B(shoePlate,green,0,0,0,1.6,8,6.4);
    for(const dy of [-2.8,2.8])for(const dz of [-1.85,1.85])bolt(shoePlate,-.83,dy,dz,'x',-1,.42);
    B(shoePlate,green,-.48,0,1,2.48,1.1,8);
    B(shoePlate,green,-.2,1.28,4.46,1.9,3.53,3.1);
    for(const d of [-1,1])B(shoePlate,black,-1.17,1.28,4.46,.055,3.26,.074).rotation.x=d*.65;
    C(shoePlate,black,-.28,-1.73,4.29,1.92,1.44,'x',18);
    const threads=kit.canvas(64,64,g=>{
      g.fillStyle='#919296';g.fillRect(0,0,64,64);g.strokeStyle='#424349';g.lineWidth=6;
      for(let j=-1;j<5;j++){g.beginPath();g.moveTo(0,16*j);g.lineTo(64,16*j+16);g.stroke()}
    });
    const threadMap=new T.CanvasTexture(threads);threadMap.colorSpace=T.SRGBColorSpace;
    threadMap.wrapT=T.RepeatWrapping;threadMap.repeat.y=23;
    const threaded=new T.MeshStandardMaterial({map:threadMap,roughness:.43,metalness:.28});
    // 810 shows a plain marked bridge plate above the lower adjustment pair.
    B(support,green,.5,65.35,.24,7,2.64,.48);
    for(const x of [-2,1.3])C(support,greenDk,x,65.38,.49,.19,.035,'z',10);
    for(const y of [64.55,66.07])
      hose(support,black,.038,[[-1.35,y,.51],[-.93,y-.12,.51],[-.47,y+.03,.51],[0,y-.08,.51]],8);
    for(const y of [40.7,43.7])B(support,green,0,y,1.72,6,.42,3.52);
    for(const x of [-2,2]){
      C(support,threaded,x,44,2,.3125,13.5);
      for(const y of [41.19,41.74,43.17,44.22,44.77])C(support,zinc,x,y,2,.56,.51,'y',6);
    }
    for(const z of [ZB,ZF]){
      for(const x of (z===ZF?[-3,3]:[-3.74,3.74]))C(bridge,greenDk,x,16.5,z,.12,z===ZF?4:6,'z',6);
      for(const x of [-8,28])for(const s of [-1,1])bolt(bridge,x,11.21,z+s*2.6,'y',1,.24);
    }
    B(bridge,green,27.6,12.2,ZB-2.24,4.2,8.3,.38);
    B(bridge,green,27.6,8.23,ZB-2.81,4.2,.36,.8);
    B(bridge,green,27.6,15.92,ZB-2.04,4.2,.8,.12);
    for(const dx of [-1.18,1.18]){
      B(bridge,black,27.6+dx,15.1,ZB-2.44,.49,1.65,.04,.04);
      bolt(bridge,27.6+dx,14.61,ZB-2.47,'z',-1,.38);
    }
    for(let j=0;j<5;j++){
      const a=.135+j*.26,x=25+5.75*Math.sin(a),y=13.11-5.75*Math.cos(a);
      for(const s of [-1,1]){
        B(bridge,chainMat,x,y,ZB-5+s*1.32,1.33,2.19,.32).rotation.z=a;
        C(bridge,steel,x,y,ZB-5+s*1.49,.23,.06,'z',8);
      }
      B(bridge,black,x+Math.sin(a),y-Math.cos(a),ZB-5,.62,.17,2.47).rotation.z=a;
    }
    for(const i of [-1,0,1]){
      const z=ZB-5+i*.67;
      hose(bridge,rubber,.29,[[24.8,7.35,z],[27.6,7.96,z],[30,10.3,z],[31.4,12.25,z+.48],[32,13.7,z+4],[29,14,z+5]],24);
    }
    for(const [x,y,z,a] of [[31.4,12.25,-4.52,.57],[29.9,10.14,-5,1.07]])
      B(bridge,black,x,y,ZB+z,.77,.15,2.17,.06).rotation.z=-a;
    sign(bridge,0,33.69,ZF+2.03,5.6,4.5,0,'DANGER','PINCH','POINTS');
    sign(bridge,0,29.2,ZF+2.03,5.6,4.1,0,'DANGER','KEEP FINGERS CLEAR','OF MACHINE','WHILE IN MOTION');
    sign(bridge,2.24,59.2,ZF+OV-17,7,2.7,pi/2,'DANGER','');
    sign(bridge,2.04,55.9,ZF+OV-17,7,3.62,pi/2,'DANGER','PINCH','POINTS');
    // top tie tube (runs out past the front upright), with blue tape marks as in the photo
    // Leave a pocket for the top of the flange and its centre screw (810).
    const tieEnd=ZF+OV-12;
    gm(tubeGeo(2.5,3.1,ZF-ZB,'z'),green,0,TOP-1.55,0,bridge);
    B(bridge,green,0,TOP-.69,ZF+2.5,2.5,1.38,5,.09);
    if(tieEnd>ZF+5)
      gm(tubeGeo(2.5,3.1,tieEnd-ZF-5,'z'),green,0,TOP-1.55,(tieEnd+ZF+5)/2,bridge);
    const tape=kit.paint('#2f5fb8');
    for(const z of [-37,9]){
      for(const side of [-1,1])B(bridge,tape,side*1.26,TOP-.57,z,.025,1.13,3);
      B(bridge,tape,0,TOP+.006,z,2.5,.012,3);
    }
    // 810: holes on the near face of the tie and the pale lead up to the display.
    const punch=new T.CircleGeometry(.135,8).rotateY(-pi/2);
    for(let z=ZF+9;z<tieEnd-3;z+=5)kit.mesh(punch,black,-1.257,78.32,z,bridge);
    if(opts.screens!==false&&OV>=60){
      C(bridge,black,0,81.02,ZF+6.4,.52,1.6,'z');
      C(bridge,zinc,0,81.02,ZF+7.63,.55,1.06,'z',6);
      C(bridge,steel,0,81.02,ZF+8.55,.45,.9,'z');
      hose(bridge,kit.paint('#dbbe78'),.19,[[0,81.02,ZF+8.96],[-.2,80.83,ZF+14],[-.45,81.27,ZF+20],
        [-.25,82.1,ZF+24],[0,84.2,ZF+28],[-.84,88,ZF+Math.min(35,OV*.5)-5.36]],36);
    }
    // drive shaft across
    kit.mesh(kit.cyl(.8,ZF-ZB+OV-14,'z',12), kit.mat.steel, 0,yShaft,OV/2-9, bridge); [-20,30].forEach(z=>kit.mesh(kit.cyl(1.3,3,'z',12), kit.mat.plasticBlack, 0,yShaft,z, bridge));
    // Open channel, guide strips and punched edge racks
    const length=ZF-ZB+OV-14.25,mid=ZB+length/2;
    const web=kit.mat.steel;
    const rackLength=ZF-ZB-13;
    B(bridge,steel,1.8,56.62,0,.66,1.02,rackLength);
    const teeth=[];
    for(let z=-rackLength/2;z<rackLength/2-.64;z+=.64)
      teeth.push(new T.Vector2(z,0),new T.Vector2(z+.14,.23),new T.Vector2(z+.38,.23),new T.Vector2(z+.52,0));
    teeth.push(new T.Vector2(rackLength/2,-.1),new T.Vector2(-rackLength/2,-.1));
    const cutRack=new T.ExtrudeGeometry(new T.Shape(teeth),{depth:.61,bevelEnabled:false}).rotateY(-pi/2);
    kit.mesh(cutRack,steel,2.12,57.13,0,bridge);
    kit.mesh(new T.BoxGeometry(.38,11,length),green,-1.81,57,mid,bridge);
    B(bridge,zinc,-2.24,56,mid,.5,1.22,length);
    B(bridge,greenDk,-2.1,57.18,mid,1.34,1.05,length);
    B(bridge,zinc,2.21,61.02,mid,.53,1.21,length);
    B(bridge,steel,2.44,61.02,mid,.25,.44,length);
    const boltFace=new T.CircleGeometry(.19,6).rotateY(-pi/2);
    const bore=new T.CircleGeometry(.21,7).rotateY(-pi/2);
    for(let z=ZB+4;z<ZF+OV-15;z+=2)kit.mesh(bore,black,-2.51,56,z,bridge);
    B(bridge,zinc,-2.52,55.28,mid,.21,.18,length);
    for(const s of [-1,1]){
      kit.mesh(new T.BoxGeometry(4,.38,length),green,0,57+s*5.31,mid,bridge);
      kit.mesh(new T.BoxGeometry(.38,.93,length),web,2,57+s*5.16,mid,bridge);
      for(let z=ZB+6;z<ZF+OV-15;z+=2){
        kit.mesh(new T.BoxGeometry(.44,.31,.32),kit.mat.slot,2,57+s*5.23,z,bridge);
        kit.mesh(boltFace,kit.mat.galv,-2.03,57+s*4.89,z,bridge);
      }
    }
    kit.mesh(new T.BoxGeometry(.38,11,58),green,1.81,57,ZF+32,bridge);
    tube(2.5,2.5,38,'z',green,4,78,ZB+17,bridge);
    kit.mesh(new T.BoxGeometry(2.5,21,.6),green,4,70,ZB+12,bridge).rotation.x=.82;
    kit.mesh(new T.BoxGeometry(4,5,8),greenDk,1.5,77.7,ZB+6,bridge);
    const motor=new T.MeshStandardMaterial({color:'#4d5156',emissive:0x34373d,roughness:.5});
    // Bent guard channel, with the narrow return folded over the gearbox side.
    B(bridge,green,0,48,ZB-4.87,10.8,65,.26);
    for(const s of [-1,1]){
      B(bridge,green,s*5.3,48,ZB,.25,65,9.8);
      B(bridge,green,s*4.35,48,ZB+4.9,2.12,65,.25);
      C(bridge,green,s*5.22,48,ZB-4.82,.18,65,'y',8);
    }
    B(bridge,greenDk,-6.3,48,ZB-4.79,1.95,65,.27);
    B(bridge,green,-7.12,48,ZB,.28,65,9.7);
    for(const x of [6.3,12.25])for(const y of [74.6,78.25])bolt(bridge,x,y,ZB-2.02,'z',-1,.31);
    for(const y of [18,47,77.5])bolt(bridge,-6.24,y,ZB-4.95,'z',-1,.32);
    B(bridge,green,0,80.37,ZB,14,.26,10);
    const arm=new T.Shape([ [0,0],[12,0],[12,5],[6.25,5],[6.25,3.1],[3,3.1],[3,6.4],[0,6.4] ].map(p=>new T.Vector2(...p)));
    for(const dz of [-2,2])kit.mesh(new T.ExtrudeGeometry(arm,{depth:.28,bevelEnabled:false}),green,5.4,74,ZB+dz,bridge);
    B(bridge,green,11.4,74.1,ZB,12,.25,4);
    hose(bridge,white,.34,[[7,77,ZB-1.94],[7,79.4,ZB-2.4],[10,79.6,ZB-2.4],[12,77.8,ZB-1.94]],18);
    // Top-centre intersection, 722 and 728. Seat the reducer across the channel return.
    const drive=kit.group(bridge,-4.6,0,ZB+5.8);
    B(drive,green,0,80.18,0,9.6,.64,9.6,.13);
    for(const dx of [-3.85,3.85])for(const dz of [-3.85,3.85])
      bolt(drive,dx,80.5,dz,'y',1,.32);
    B(drive,black,0,77.14,0,7.2,5.45,7.4,.35);
    C(drive,motor,0,86.4,0,3.84,11.8,'y',24);
    kit.mesh(kit.lathe([[4.09,92.075],[4.09,93.08],[4.03,93.4],[3.84,93.67],[3.57,93.85],[3.25,93.925],[0,93.925]],28),motor,0,0,0,drive);
    for(const y of [81,85.7,92.15])C(drive,black,0,y,0,3.96,.16,'y',24);
    B(drive,motor,5,88,0,3.42,4,4,.24);
    B(drive,black,6.75,88,0,.28,4.12,4.12,.12);
    for(const dz of [-1.69,1.69])for(const y of [86.31,89.69])
      bolt(drive,6.9,y,dz,'x',1,.16);
    hose(drive,rubber,.22,[[5,86,0],[6,84,0],[6,82,-2],[5,80,-3]]);
    // Cylindrical labels conform to the motor can. Fine print unresolved.
    for(const upper of [false,true]){
      const paper=kit.canvas(320,300,(g,w,h)=>{
        g.fillStyle=upper?'#e2e0da':'#222328';g.fillRect(0,0,w,h);
        g.fillStyle=upper?'#973044':'#ecb738';g.fillRect(w-48,0,48,h);
        g.fillStyle=upper?'#393b42':'#e3e3d5';
        for(let i=0;i<11;i++)for(let j=0;j<3;j++)g.fillRect(12+j*83,12+25*i,70-6*((i+j)%4),6);
      });
      const map=new T.CanvasTexture(paper);map.colorSpace=T.SRGBColorSpace;
      kit.mesh(new T.CylinderGeometry(3.86,3.86,upper?2.92:3.31,12,1,true,upper?2.03:2.2,upper?.8:1.16),
        new T.MeshStandardMaterial({map}),0,upper?89.46:83.42,0,drive);
    }
    B(bridge,black,-7.24,72,ZB,.48,8,6);face(bridge,-7.51,72,ZB,1.55,3.1,-pi/2,(g,w,h)=>{
      g.fillStyle='#fafafa';g.fillRect(0,0,w,h);g.fillStyle='#191920';
      g.fill(new Path2D('M65 710 L178 300 L312 240 L331 76 L435 211 L557 106 L519 280 L693 595 L562 727 L409 570 L338 576 L228 821 Z'));
      g.fillStyle='#bc2735';g.fill(new Path2D('M34 654 L39 352 L296 139 L167 427 Z M304 868 L430 615 L545 760 Z'));
      g.fillStyle='#fff';g.beginPath();g.arc(462,356,29,0,7);g.fill();
      g.fillStyle='#171720';g.font='900 118px Arial';g.fillText('IRONHORSE',14,1050,738);
      g.fillStyle='#b12330';g.fillRect(20,1090,728,36);
    });
    for(const y of [69,75])bolt(bridge,-7.5,y,ZB,'x',-1);
    const warnings=(y,h,t,...lines)=>sign(bridge,0,y,ZB-5.03,6.6,h,pi,t,...lines);
    warnings(77.8,4.9,'CAUTION','DO NOT OPERATE','WITHOUT GUARDS');
    warnings(72.8,4.9,'PRECAUCION','NO OPERE SIN','PROTECTORES');
    warnings(67.8,4.9,'DANGER','KEEP FINGERS CLEAR','OF MACHINE','WHILE IN MOTION');
    warnings(28,4.6,'DANGER','PINCH POINT');
    face(bridge,26.54,28.4,ZB-19.3,3.8,2.1,pi/2,(g,w,h)=>{
      g.fillStyle='#19181c';g.fillRect(0,0,w,h);g.strokeStyle='white';g.lineWidth=8;g.strokeRect(6,6,w-12,h-12);
      g.font='bold 56px Arial';g.fillStyle='white';['WASSERMAN & ASSOCIATES','PHONE: 800-382-0329','MODEL: PANEL BRIDGE','SERIAL #: W  PB0   5'].forEach((t,i)=>g.fillText(t,36,87+92*i,w-72));
    });
    // Console coordinates face the operator. Local +Z points out, toward the wall.
    for(const x of [-3.75,3.75]){
      B(bridge,greenDk,x,31,ZB-10.75,1.8,7,11.5);
      B(bridge,green,x,31,ZB-16,3.4,10,.82);
      for(const y of [27.8,34.2])bolt(bridge,x,y,ZB-15.57,'z',1,.38);
    }
    const desk=kit.group(bridge,8.5,22,ZB-16.5); desk.rotation.y=pi;
    const profile=new T.Shape();
    profile.moveTo(0,3.5);profile.lineTo(-20,3.5);profile.lineTo(-20,10);profile.lineTo(-3,19);profile.lineTo(0,19);profile.closePath();
    kit.mesh(kit.alongX(profile,36),green,-18,0,0,desk);
    const lid=kit.group(desk,0,14.7,11.5);lid.rotation.x=-Math.atan2(17,9);
    B(lid,green,0,-.48,0,37,20.31,.34,.065);
    B(lid,green,0,-10.54,-.23,37,.19,.74,.055);
    B(desk,greenDk,0,9.84,20.02,36,.12,.1);
    for(const s of [-1,1])C(desk,steel,s*17.26,9.16,20.04,.12,.07,'z',8);
    B(desk,greenDk,0,19.1,1.5,36,.25,3);
    C(desk,steel,0,19.3,3,.16,35,'x');
    hose(bridge,zinc,.155,[[24,26,ZB-19],[24,24.4,ZB-19],[22,24,ZB-19],[21.5,25.8,ZB-19]],12);
    for(let i=-17;i<=17;i+=2)C(desk,zinc,i,19.3,3,.19,.97,'x',8);
    for(const s of [-1,1])for(const y of [5,9])for(const z of [6,12]){
      C(desk,zinc,18.06*s,y,z,.18,.12,'x');
      for(const a of [0,1])B(desk,black,18.125*s,y,z,.02,.045,.23).rotation.x=a*pi/2;
    }
    face(desk,0,19.24,1.5,36,2.95,0,(g,w,h)=>{
      g.fillStyle='#f8ca32';g.fillRect(0,0,w,h);g.transform(1,0,-1,1,0,0);
      g.fillStyle='#19191b';for(let i=0;i<w+h;i+=128)g.fillRect(i,0,64,h);
    }).rotation.x=-pi/2;
    const plate=kit.canvas(1830,852,g=>{
      g.scale(60,60);g.translate(15.25,7.1);
      g.fillStyle='#efeeee';g.fillRect(-15.25,-7.1,30.5,14.2);g.strokeStyle='#26262a';g.lineWidth=.035;g.strokeRect(-15.1,-6.95,30.2,13.9);
      g.textAlign='center';
      function txt(t,x,y,size=.32){g.fillStyle='#17171b';g.font='bold '+size+'px Arial';g.fillText(t,x,y)}
      for(const [x,name,phone] of [[-10.3,'MONET DESAUW INC.','573-642-4900'],[10.3,'WASSERMAN & ASSOC.','1-800-382-0329']]){
        g.fillStyle=x<0?'#c8c8c8':'#626264';g.font='bold .54px Arial';g.fillText(name,x,-5.27);g.fillText(phone,x,-4.65);
      }
      g.fillStyle='#848487';g.font='italic bold .31px Arial';g.fillText('GANTRY',-12,-3.05);
      g.font='italic bold .24px Arial';g.fillText('AUTO RETURN',-12,-2.67);
      g.fillText('NAILER',8,1.86);
      for(const [y,left,right] of [[-1.35,'IN','OUT'],[3.45,'','RIGHT']]){
        for(const side of [-1,1]){
          const x=-8+side*1.17;
          g.strokeStyle='#8d8d90';g.strokeRect(x-1,y-2.04,2,.9);
          txt(side<0?left:right,x,y-1.44,.4);
        }
      }
      g.fillStyle='#333437';g.beginPath();g.arc(-8,3.45,1.3,0,2*pi);g.fill();
      for(const [x,y,t,v] of [[8,-1.35,'LASER','OFF   ON'],[12,-1.35,'NAIL ANGLE','15    0    15'],[12,3.45,'NAILER','OFF   ON']]){
        txt(t,x,y-1.55);txt(v,x,y-1.12);
      }
      for(const [x,name,s] of [[5.66,'To You',1],[9.42,'AWAY',-1]]){
        g.save();g.translate(x,2.34);g.rotate(.17*s);
        g.font='italic bold .58px "Segoe Print", cursive';g.fillText(name,0,0);
        g.strokeStyle='#383744';g.lineWidth=.1;g.beginPath();g.moveTo(0,.3);g.lineTo(.07,1.44);
        const tip=s>0?1.44:.3;g.moveTo(-.29,tip-.4*s);g.lineTo(.05,tip);g.lineTo(.34,tip-.41*s);g.stroke();g.restore();
      }
      for(let i=0;i<3;i++)txt(String(i+1),-12.97,3.98-i*.36,.29);
    });
    const overlay=kit.decal(plate,30.5,14.2);overlay.position.z=.19;lid.add(overlay);
    for(const [x,y,a] of [[-8,1.35,-.22],[-8,-3.45,.1],[8,1.35,-.63],[12,1.35,.14],[8,-3.45,.23],[12,-3.45,-.65]]){
      C(lid,black,x,y,.42,.8,.45,'z',24);C(lid,steel,x,y,.67,.68,.08,'z',20);
      const knob=kit.group(lid,x,y,.72);knob.rotation.z=a;
      C(knob,black,0,0,.07,.64,.18,'z',20);
      B(knob,black,0,0,.49,.59,1.49,.81,.17);B(knob,white,0,.35,.904,.12,.6,.02);
    }
    C(lid,black,-12,1.35,.47,.82,.56,'z',24);C(lid,zinc,-12,1.35,.82,.71,.24,'z',24);
    C(lid,new T.MeshStandardMaterial({color:0xfffefa,emissive:0xc8c7c4,roughness:.27}),-12,1.35,.96,.61,.13,'z',24);
    C(lid,steel,-12,-3.45,.38,.68,.36,'z');C(lid,new T.MeshStandardMaterial({color:'#dcdde0',emissive:'#6a6c70',metalness:.33}),-12,-3.45,.92,.51,.9,'z',24);
    for(let i=0;i<24;i++)C(lid,zinc,-12+.51*Math.sin(i*pi/12),-3.45+.51*Math.cos(i*pi/12),1.02,.035,.61,'z',5);
    C(lid,new T.MeshStandardMaterial({color:0xbfc4c8,metalness:.34,emissive:0x67676a}),0,4.55,.77,.97,1.12,'z',24);C(lid,steel,0,4.55,.46,1.14,.25,'z',20);
    const red=new T.MeshStandardMaterial({color:'#dc4636',emissive:0x631612,roughness:.32});
    kit.mesh(kit.lathe([[0,0],[.65,0],[.72,.54],[1.43,.8],[1.54,1.29],[1.36,1.44],[0,1.44]],32),red,0,4.55,1.2,lid).rotation.x=pi/2;
    face(lid,0,4.55,2.66,2.67,2.67,0,g=>{
      g.translate(384,384);g.font='bold 91px Arial';g.fillStyle='#ff9e84';g.textAlign='center';
      [...'STOP    EMERGENCY    '].forEach(c=>{g.fillText(c,0,-262);g.rotate(pi*2/21)});
    });
    B(lid,black,0,-1.12,.61,5.2,4.2,.82,.21);
    face(lid,0,-1.12,1.04,5,4,0,g=>{
      g.fillStyle='#262934';g.fillRect(0,0,768,615);g.fillStyle='white';
      g.font='italic bold 25px Arial';g.fillText('Schneider',86,49);
      g.font='italic 18px Arial';g.fillText('Electric',124,67);
      g.fillRect(219,36,31,11);g.fillText('Magelis',593,66);
      g.fillStyle='#3a4051';g.fillRect(93,86,582,433);g.textAlign='center';
      const legends=[['NAIL DISTANCE','IN INCHES'],['WALL WIDTH IN','INCHES'],['FIRST NAIL','DISTANCE IN','INCHES'],[]];
      legends.forEach((lines,i)=>{
        const x=245+284*(i%2),y=i<2?206:414;
        g.font='bold 22px Courier New';g.fillStyle='white';
        lines.forEach((line,j)=>g.fillText(line,x,y-24-(lines.length-1-j)*21));
        g.fillStyle='#637fbc';g.fillRect(x-105,y,210,103);
        g.strokeStyle='#a2cafe';g.lineWidth=2;g.strokeRect(x-105,y,210,103);
        g.fillStyle='white';g.fillText(['8','104','6','CONFIG PAGE'][i],x,y+59);
      });
    });
    const clear=new T.MeshStandardMaterial({color:'#a5c6cd',transparent:true,opacity:.34,emissive:0x94a0a5,roughness:.13,depthWrite:false});
    const edge=new T.MeshStandardMaterial({color:'#dfedef',emissive:'#baccd4',transparent:true,opacity:.89,depthWrite:false});
    // The upper sheet rises vertically behind the bend. The mounting lip leans in toward the beam.
    const fold=kit.group(desk,0,19.3,2.55);fold.rotation.x=-.565;
    const upper=kit.group(desk,0,19.3+10*Math.cos(.565),2.55-10*Math.sin(.565));
    for(const [parent,y,z,h] of [[upper,9,0,18],[fold,5,0,10]]){
      B(parent,clear,0,y,z,40,h,.19).castShadow=false;
      for(const side of [-1,1])B(parent,edge,19.94*side,y,z,.135,h,.21).castShadow=false;
      B(parent,edge,0,y+h/2,z,40,.185,.22).castShadow=false;
    }
    // Single carriage. X projects from the beam, +Z runs up the magazine.
    const tool=parts.tool=kit.group(bridge,0,H,ZB+19);
    const brass=kit.paint('#c69c56'),maroon=new T.MeshStandardMaterial({color:'#a7344e',emissive:0x632433}),blue=new T.MeshStandardMaterial({color:'#455881',emissive:0x283457});
    // Looking down -X, positive local U points toward -Z.
    const cheek=new T.Shape([[-5.75,0],[5.75,0],[5.75,22],[-1.8,22],[-5.75,17.5]].map(p=>new T.Vector2(...p)));
    const cheekGeo=new T.ExtrudeGeometry(cheek,{depth:.38,bevelEnabled:true,bevelSize:.07,bevelThickness:.06,bevelSegments:1}).rotateY(pi/2);
    for(const x of [4.98,9.54])kit.mesh(cheekGeo,green,x,6,0,tool);
    for(const z of [-4.65,4.65]){
      B(tool,greenDk,7.45,14,z,4.3,16,.36);
      for(const y of [7,19])bolt(tool,10,y,z,'x',1,.33);
    }
    // Four pneumatic stations, short ports and connector screws on the outer cheek.
    B(tool,steel,10.34,23.4,2.75,.79,6.2,5.7);
    for(let j=0;j<4;j++){
      const z=.65+j*1.4;
      B(tool,zinc,11.24,23.6,z,1.24,4.5,1.29,.1);
      B(tool,black,11.24,26.46,z,1.23,1.43,1.18,.12);

      bolt(tool,11.88,24.67,z,'x',1,.135);
      hose(tool,black,.105,[[11.74,22.46,z],[11.95,21.8,z],[10.78,21.54,z],[10.61,20.15,z-.35],[9.9,19.5,1.3+j*.52]],12);
    }
    for(const z of [-3.5,3.5]){
      C(tool,steel,3.46,29.3,z,2,1.8,'x',18);C(tool,zinc,3.5,29.3,z,1.83,1.93,'x',18);
      bolt(tool,4.5,29.3,z,'x',1,.49);
      B(tool,green,5,28,z,1,6,2);
      for(const y of [6,18,26])bolt(tool,5.5,y,z,'x');
    }
    // Shoe and wheel on the inboard edge of the upright
    B(tool,green,8.58,16,2,5.16,.52,3);
    B(tool,steel,6.62,5.7,-1,5.24,1.1,9);
    const shoe=kit.group(tool,0,0,-3.55);
    const satin=new T.MeshStandardMaterial({color:'#bebdb8',metalness:.19,roughness:.46});
    const hub=new T.MeshStandardMaterial({color:'#686b71',emissive:0x34363b});
    C(shoe,hub,9,3,2,.59,3,'x');
    B(shoe,green,8,6.25,1.65,5.6,.47,8.19);
    for(const x of [7,9.3])C(shoe,black,x,6.46,-1.61,.24,.036);
    B(shoe,steel,8.7,4,2,1,4,3);
    kit.mesh(new T.CylinderGeometry(3,3,1.25,28).rotateZ(pi/2),blue,10,3,2,shoe);
    kit.mesh(new T.TorusGeometry(1.59,.16,5,24),hub,10.86,3,2,shoe).rotation.y=pi/2;
    kit.mesh(new T.TorusGeometry(2.76,.23,6,28),blue,10.57,3,2,shoe).rotation.y=pi/2;
    for(const [x,r,l,m] of [[10.6,2.4,.26,kit.mat.char],[10.75,1.5,.25,black],[10.91,1.06,.3,satin],[11.15,.53,.49,satin]])C(shoe,m,x,3,2,r,l,'x',r<1?6:24);
    B(tool,black,9,3.7,-2,2,2,1.4,.17);
    B(tool,zinc,9,4.9,-2,2.48,.4,2);bolt(tool,10,3.8,-2,'x',1,.2);
    B(tool,blue,10.08,4.41,-2,.15,.33,.8);C(tool,red,9,2.67,-2,.34,.14);
    // 734: small blue detector tucked under a return at the back of the tyre.
    B(shoe,steel,10.16,6.24,5.84,1.74,.39,1.88);
    const sensor=kit.group(shoe,10.36,3.92,6.57);
    B(sensor,steel,0,1.02,0,1.33,2.23,.16);
    B(sensor,steel,0,0,-.49,1.33,.16,1.13);
    bolt(sensor,0,1.18,.08,'z',1,.32);
    B(sensor,blue,0,.39,-.52,1.19,.67,.84,.07);
    B(sensor,black,0,.39,-.95,.92,.56,.09);
    C(sensor,yel,.61,.45,-.62,.087,.045,'x',8);
    hose(sensor,rubber,.093,[[-.53,.42,-.41],[-1.3,.4,-.5],[-1.5,2,-1],[-1.5,4,-2]],18);
    const laser=new T.MeshBasicMaterial({color:'#ff2543'});
    B(tool,laser,9,.025,-2,.04,.025,4);
    // Drive, spindle, rack and crank
    C(tool,steel,2.11,24.38,8,1.17,.73,'x',16);
    for(let i=0;i<12;i++){
      const a=2*pi*i/12;
      B(tool,steel,2.1,24.38+1.18*Math.cos(a),8+1.18*Math.sin(a),.66,.33,.25).rotation.x=a;
    }
    C(tool,steel,3.4,24.38,8,.49,2.54,'x');
    B(tool,green,5,23.18,6.5,1,7.4,6);
    B(tool,steel,5,22,8,3,4.7,3,.21);
    const traverse=kit.paint('#6d7176');
    C(tool,traverse,5,19,9,2,8,'z',18);
    B(tool,traverse,7.1,19,10,1.16,2.6,3.2,.16);
    face(tool,7.7,19,10,2.56,1.81,pi/2,(g,w,h)=>{
      g.fillStyle='#292b30';g.fillRect(0,0,w,h);g.fillStyle='#dfdfda';
      for(let i=0;i<9;i++)g.fillRect(28,26+i*54,w-66-(i%3)*42,12);
    });
    C(tool,steel,7.14,20.49,10,.31,.52,'y',6);
    hose(tool,rubber,.159,[[7.14,20.74,10],[7.14,22,10],[7.4,23,8],[7.5,24,5],[7,26,3]],28);
    C(tool,maroon,5,19,13.54,.79,.65,'z');
    C(tool,zinc,5,19,14.56,1.24,1.53,'z',18);
    for(const x of [4.15,5.85])bolt(tool,x,19,15.33,'z',1,.14);
    hose(tool,rubber,.13,[[5,20,14.5],[5,23,14],[5,25,11],[7,30,3],[7,31,-4]],20);
    for(let i=0;i<12;i++){const a=i*pi/6;B(tool,traverse,5+2*Math.cos(a),19+2*Math.sin(a),9,.4,.17,6).rotation.z=a}
    C(tool,steel,5,19,13,1.8,.6,'z');B(tool,black,8,24,0,5,6,7,.23);
    B(tool,steel,9,32,4.4,.6,24,1.25);
    for(let j=0;j<54;j++)B(tool,zinc,9,20.28+j*.44,3.7,.58,.22,.32);
    C(tool,threaded,10,25,5.5,.31,16);

    for(const y of [18,22,32])C(tool,zinc,10,y,5.5,.64,.5,'y',6);
    const lift=kit.group(tool,0,6.6,0);
    B(tool,black,9,28.37,-3.1,4.5,5.44,6,.18);
    const crank=kit.group(lift,0,2,-4.5);
    B(lift,black,9,27,-3.1,4.5,5.6,6,.26);
    const iron=new T.MeshStandardMaterial({color:'#53565b',emissive:0x212126,metalness:.28,roughness:.42});
    B(lift,iron,11.43,27,-2.86,.29,5.85,6.52,.09);
    B(lift,iron,11.27,24,-2.64,1.7,.31,7.12);
    C(lift,iron,11.79,27,-4.5,1.09,.56,'x',20);
    C(crank,hub,12.94,25,0,.48,4.1,'x');
    const boot=[[.83,12],[.84,12.21]];
    for(let j=0;j<4;j++)boot.push([.58,12.28+j*.31],[.8-j*.035,12.43+j*.31]);
    boot.push([.5,13.52],[.46,13.62]);
    kit.mesh(kit.lathe(boot,16).rotateZ(-pi/2),rubber,0,25,0,crank);
    for(const z of [-5.51,-.49])for(const y of [24.65,29.16])bolt(lift,11.58,y,z,'x',1,.21);
    B(lift,iron,11.43,29.79,-2.86,.46,.26,6.42);
    for(const x of [7.16,10.65]){
      C(lift,threaded,x,27.28,.56,.21,8.38);
      for(const y of [23.51,23.9,30.11,30.5])C(lift,zinc,x,y,.56,.38,.37,'y',6);
      B(lift,iron,x,26.91,.39,1.03,5.76,.38);
    }
    kit.mesh(new T.TorusGeometry(3.55,.51,8,36),iron,15,25,0,crank).rotation.y=pi/2;
    for(let i=0;i<3;i++){
      const spoke=kit.group(crank,15,25,0);spoke.rotation.x=2.85+i*2*pi/3;
      hose(spoke,iron,.46,[[-.4,0,0],[-.32,1.7,.45],[0,3.65,0]],12);
      if(!i){
        hose(spoke,iron,.23,[[0,3.55,0],[.49,3.55,0],[.87,3.42,-.57],[1.14,3.42,-.57]],14);
        kit.mesh(kit.lathe([[0,1],[.29,1],[.36,1.3],[.38,3],[.31,3.21],[0,3.28]],12).rotateZ(-pi/2),black,0,3.42,-.57,spoke);
      }
    }
    C(crank,iron,14.74,25,0,.97,1.76,'x');C(crank,iron,15.69,25,0,.61,.18,'x');
    B(tool,zinc,6,25,-6,4,6,3,.18);
    for(const y of [23,25,27])C(tool,brass,8.35,y,-6,.38,.7,'x',6);
    // Single wide-crown stapler and extended feed magazine (728, 734 and the maker video).
    const casting=new T.MeshStandardMaterial({color:0x666971,emissive:0x23252b,roughness:.5});
    const gun=kit.group(tool,13,5,5);
    gun.rotation.y=1.56;
    B(tool,green,8.45,20.72,5,4.9,.64,3.5);
    B(tool,greenDk,10.45,18.72,5.2,1.16,4.25,2.8);
    C(tool,zinc,10.76,20.5,5,.5,.83,'x');
    kit.mesh(kit.lathe([[0,5],[1,5],[1,6],[1.65,7],[1.85,10],[1.8,13],[2,14],[0,14]],20),casting,0,0,0,gun);
    C(gun,maroon,0,13.94,0,2.11,.34,'y',20);
    kit.mesh(kit.lathe([[2.04,14],[2.04,15.31],[1.98,15.67],[1.74,15.96],[1.4,16.14],[0,16.14]],24),maroon,0,0,0,gun);C(gun,steel,0,16.24,0,2.08,.3);
    B(gun,steel,0,.86,0,1.52,8.5,.66,.11);
    B(gun,black,0,4,0,1.7,3,1.7);
    for(const s of [-1,1])B(gun,black,.71*s,1.97,0,.21,3.5,.88);
    for(let i=0;i<8;i++){
      const a=i*pi/4;
      B(gun,casting,1.76*Math.cos(a),9.72,1.76*Math.sin(a),.22,4.4,.28).rotation.y=-a;
    }
    for(const s of [-1,1])for(const t of [-1,1]){
      C(gun,satin,1.36*s,14.91,1.36*t,.26,2.3);bolt(gun,1.36*s,16.39,1.36*t,'y',1,.19);
    }
    C(gun,iron,0,10,5,1.06,8,'z');C(gun,casting,0,10,9,1.57,1.36,'z');C(gun,maroon,0,10,9.95,1.3,.7,'z');
    C(gun,brass,0,10,11,.56,1.5,'z',6);C(gun,brass,0,10.61,11.6,.45,1.75);
    for(let j=0;j<6;j++)B(gun,steel,1.77,10+j*.5,.68,.12,.22,.41);
    hose(gun,black,.16,[[0,10,6],[0,8.5,6],[0,7,5],[0,7,1.47]],16);
    const mark=kit.group(gun,1.87,10,-.53);mark.rotation.y=pi/2;mark.rotation.z=-pi/2;
    B(mark,steel,0,0,0,3.4,1.08,.13,.06);
    face(mark,0,0,.08,3.18,.81,0,(g,w,h)=>{
      g.fillStyle='#444751';g.fillRect(0,0,w,h);g.font='900 italic 157px Arial';
      g.fillStyle='#111419';g.fillText('EVER',10,154,408);g.fillText('IN',586,154,160);
      g.fillStyle='#9b2232';g.fillText('W',421,154,172);
    });
    C(gun,maroon,0,14,0,2.12,.38,'y',20);
    for(const z of [8.65,9.35])bolt(gun,1.38,9.34,z,'x',1,.17);
    for(const y of [7.4,8.1])bolt(gun,1.61,y,.69,'x',1,.13);
    C(gun,steel,0,12.2,11.6,.57,1.35);
    for(const y of [11.74,12.18,12.55])C(gun,zinc,0,y,11.6,.62,.13);
    C(gun,orange,0,13.08,11.6,.32,.15);
    const mag=kit.group(gun,0,3,.4);mag.rotation.x=-.46;
    const magPlate=new T.Shape();
    magPlate.moveTo(-1.4,0);magPlate.lineTo(.85,0);magPlate.lineTo(1.4,.8);magPlate.lineTo(1.4,54);magPlate.lineTo(-1.4,54);magPlate.closePath();
    const cutout=new T.Path();cutout.absarc(0,2.3,.64,Math.PI,2*Math.PI);cutout.absarc(0,8.65,.64,0,Math.PI);cutout.closePath();
    magPlate.holes.push(cutout);
    kit.mesh(new T.ExtrudeGeometry(magPlate,{depth:1.54,curveSegments:6,bevelEnabled:false}) .rotateX(pi/2).rotateZ(pi/2),black,-.77,0,0,mag);
    B(mag,black,0,1,27,1.66,.24,53.8);
    B(mag,black,0,1.19,27,1.18,.38,53);
    B(mag,steel,0,1.44,27,1,.14,53);B(mag,black,0,0,53.6,1.8,3,1);
    for(const z of [1,9,22,35,46,53])bolt(mag,.78,-.94,z,'x',1,.17);
    B(mag,white,.782,0,49,.022,.57,1.97);
    // Compact filter regulator with knurled cap and dial
    for(const s of [-1,1])B(tool,green,9.25,12,-3+s*1.53,2.55,13,.23);
    const regulator=kit.group(tool,.35,3.75,-1.1);
    B(tool,green,9.92,18.9,-4.1,1.05,7,3.6,.13);
    const lug=new T.Shape([[-5.6,6.46],[.1,6.46],[.1,23.1],[-4.7,29.1],[-5.6,29.1]].map(([z,y])=>new T.Vector2(-z,y)));
    kit.mesh(new T.ExtrudeGeometry(lug,{depth:.35,bevelEnabled:false}).rotateY(pi/2),green,10.44,0,0,tool);
    B(regulator,new T.MeshStandardMaterial({color:0xbfb698,roughness:.49}),12,17,-3,2.4,2.2,2.4,.18);C(regulator,black,12,19.18,-3,1,2.4);
    C(regulator,zinc,12,18.43,-3,1.15,.38);C(regulator,steel,12,15.6,-3,.83,.85);
    C(regulator,black,12,15.14,-3,.55,.26);
    B(regulator,green,10.3,16,-3,1.6,3.4,3.2);

    const dial=kit.group(regulator,13.03,17,-3);
    dial.rotation.y=.91;
    C(dial,satin,.46,0,0,.91,1.01,'x',20);
    C(dial,white,1,0,0,.77,.1,'x',24);
    kit.mesh(new T.TorusGeometry(.83,.084,6,24),zinc,1.04,0,0,dial).rotation.y=pi/2;
    for(let i=0;i<=24;i++){
      const a=(i-12)*.19;
      B(dial,black,1.06,.62*Math.cos(a),.62*Math.sin(a),.023,i%4?.079:.17,.024).rotation.x=a;
    }
    B(dial,iron,1.09,.18,-.21,.055,.055,.7).rotation.x=.73;
    C(dial,white,1.13,0,0,.135,.13,'x');
    const lens=new T.MeshPhysicalMaterial({color:'#eef5fc',transparent:true,opacity:.27,depthWrite:false,roughness:.1,clearcoat:1});
    kit.mesh(kit.lathe([[.81,1.055],[.74,1.16],[.59,1.24],[.3,1.3],[0,1.32]],24).rotateZ(-pi/2),lens,0,0,0,dial).castShadow=false;
    hose(regulator,white,.17,[[12,17,-5.1],[11.7,18,-6],[11,21,-7],[10,24,-7],[8.2,23.25,-4.9]],40);
    C(regulator,brass,12,17.03,-1.16,.46,1.12,'z',6);
    C(regulator,orange,12,18.72,-3,1.035,.12);
    C(regulator,hub,12,18.45,-3,1.24,.31,'y',6);
    for(const s of [-1,1])for(const t of [-1,1])C(regulator,steel,12+s*.97,18.14,-3+t*.97,.14,.13,'y',6);
    B(regulator,zinc,11.42,18,-3,1.6,.21,3.1);
    B(regulator,zinc,11.12,18.37,-4.56,1.15,1.07,1.23);
    bolt(regulator,11.7,18.37,-4.56,'x',1,.32);
    C(regulator,white,12,17,-1.07,.37,.73,'z');
    C(regulator,white,12.57,17,-.73,.38,1.34,'x');
    C(regulator,white,13.25,17.38,-.73,.44,.92);
    C(regulator,orange,13.25,17.85,-.73,.42,.12);
    hose(tool,black,.16,[[11,21,-4],[11.6,16,-4],[12,10,-4],[12.2,9,-6],[12,11,-7],[12,12,-5],[12,11,-4],[11,8,-4.65]],58);
    for(const y of [10,21]){
      B(tool,hub,10.7,y,-4,.99,1.05,1.41,.16);
      bolt(tool,11.23,y,-4,'x',1,.21);
    }
    hose(tool,hub,.095,[[10.35,11,-3.25],[11.4,11,-3.18],[12.28,11,-3.47],[12.4,11,-4.7],[11.13,11,-5]],14);
    hose(tool,white,.125,[[6,22,6],[7,19,7],[7,15,8],[8,14,10],[10,11,10],[15,11,6]],24);
    hose(tool,rubber,.13,[[6,22,6.35],[7,19,7.35],[7,15,8.35],[8,14,10.35],[10,11,10.35],[15,11,6.35]],24);
    for(const [y,z] of [[19,7],[15,8]])C(tool,white,7,y,z+.18,.4,.16);
    for(const z of [8,10,12])bolt(tool,7,19,z,'x',1,.16);
    for(let j=0;j<12;j++)C(regulator,black,12+Math.cos(j*pi/6),19.46,-3+Math.sin(j*pi/6),.08,1.46,'y',5);
    C(regulator,brass,12,17,-4.65,.5,1,'z',6);
    C(regulator,white,12,17,-1.34,.425,.27,'z',10);
    C(tool,hub,24.6,17.23,5.13,.41,1.64);
    C(tool,orange,24.6,18.04,5.13,.43,.12);
    hose(tool,rubber,.245,[[24.6,18.1,5.13],[24.63,22,5.12],[24.1,25.8,4.95],
      [22.54,28.74,4.18],[20.32,30.17,3.06],[17.76,30.42,1.39],[15.1,29.17,-.07],
      [14.38,26.78,-1.14],[13.81,24,-1.71],[13.6,21.65,-1.83]],80);

    hose(tool,rubber,.16,[[9,4,-2],[7,8,-5],[8,16,-6],[7,20,-7],[8,23,-6]]);
    // Offset the link tray on the tie to clear the tank saddles.
    const first=ZB-10,last=Math.min(33,ZF-4);
    const tray=kit.group(bridge,2.45,0,0);
    B(tray,green,3.6,TOP-.16,(first+last)/2,3.4,.32,last-first+1);
    for(let z=first+2;z<last;z+=19)B(bridge,green,3.55,TOP-.55,z,7.9,.79,1.2);
    for(let z=first+.75;z<last;z+=1.5){
      for(const s of [-1,1])B(tray,chainMat,3.6+s*1.13,TOP+.95,z,.29,1.88,1.41);
      B(tray,black,3.6,TOP+1.7,z,2.2,.27,.82);
      for(const side of [-1,1])kit.mesh(new T.CircleGeometry(.23,8).rotateY(side*pi/2),steel,6.05+side*1.29,TOP+1,z,bridge);
    }
    for(let i=0;i<3;i++)hose(tool,rubber,.21,[[5.55+i*.5,47,-13],[4+i*.5,49,-7],[7+i*.5,48,-5],[8+i*.5,43,-4],[8+i*.5,32,-5],[8,24+i,-6]],25);
    // air tank on the tie tube
    for(const z of [-20,30]){
      for(const dz of [-1.36,1.36])C(bridge,zinc,0,yShaft,z+dz,1.39,.22,'z');
      bolt(bridge,0,yShaft+1.27,z,'y',1,.23);
    }
    const tank=parts.tank=kit.group(bridge,0,TOP+6.65,16);
    const enamel=new T.MeshStandardMaterial({color:'#24262a',metalness:.17,roughness:.43});
    const shell=[[0,-12],[1.9,-11.84],[3.64,-11.31],[4.72,-10.48],[5.32,-9.35],[5.5,-8.3]];
    kit.mesh(new T.LatheGeometry(shell.concat(shell.slice().reverse().map(([r,z])=>[r,-z])).map(v=>new T.Vector2(...v)),28).rotateX(pi/2),enamel,0,0,0,tank);
    for(const s of [-1,1]){
      const foot=kit.group(tank,0,0,s*6.55);
      B(foot,steel,0,-6.55,0,6.3,.2,1.82);
      for(const d of [-1,1]){
        B(foot,steel,2.85*d,-5.54,0,.21,2,1.82).rotation.z=-d*.23;
        bolt(foot,d*.85,-6.45,0,'y',1,.24);
      }
      C(tank,steel,-.92,.4,s*11.95,.55,.52,'z',16);
      C(tank,brass,-.92,.4,s*12.38,.42,.48,'z',6);
      C(tank,zinc,-.92,.4,s*12.75,.39,.33,'z');
      hose(tank,rubber,.22,[[-.92,.4,s*12.88],[-1.95,.34,s*14.83],[-2.4,-.7,s*16.8],[-1.65,-3.3,s*18],[0,-6.58,s*18.5]],36);
    }
    C(tank,steel,0,-5.75,0,.54,.54);
    C(tank,brass,0,-6.16,0,.42,.32,'y',6);
    // 810 shows the end post terminating just below the cabinet, clear of the floor.
    const end=ZF+OV-14.25;
    // Square end bearing and concentric lands visible behind the warning decal in 810.
    const terminal=kit.group(bridge,0,yShaft,end-2.25);
    B(terminal,green,0,0,-.43,5.1,5.1,.86,.21);
    B(terminal,steel,0,0,-1.08,4.34,4.34,.49,.32);
    for(const x of [-1.65,1.65])for(const y of [-1.65,1.65])
      bolt(terminal,x,y,-1.33,'z',-1,.31);
    C(terminal,black,0,0,-1.6,1.52,.65,'z',18);
    C(terminal,zinc,0,0,-2.06,1.08,.4,'z',16);
    B(bridge,green,0,62.5,end,4.5,36,4.5,.16);
    const box=parts.controlBox=kit.group(bridge,0,65.5,end+8.75);
    B(box,boxGrey,0,0,-.56,24,30,11.88,.18);
    // Folded door skin. Keep the gasket back from the edge of the return.
    B(box,rubber,0,0,5.44,23.42,29.42,.12);
    const lip=kit.rshape(24,30,.22);
    lip.holes.push(kit.rshape(23.72,29.72,.12));
    kit.mesh(new T.ExtrudeGeometry(lip,{depth:.6,curveSegments:3,bevelEnabled:false}),boxGrey,0,0,5.5,box);
    B(box,boxGrey,0,0,6.17,24,30,.14,.06);
    B(box,boxGrey,0,0,6.37,23.66,29.66,.26,.12);
    for(const y of [-8.6,8.6]){
      C(box,black,8.6,y,6.62,.69,.23,'z',18);
      kit.mesh(new T.TorusGeometry(.51,.061,4,18),zinc,8.6,y,6.77,box);
      C(box,steel,8.6,y,6.77,.43,.13,'z');
      B(box,black,8.6,y,6.85,.62,.13,.04).rotation.z=.07;
      for(const dy of [-.08,.08])B(box,zinc,8.6,y+dy,6.85,.63,.028,.038).rotation.z=.07;
      B(box,zinc,-11.99,y,5.4,.18,3.2,1.8);C(box,steel,-12.14,y,5.4,.19,3.3);
    }
    sign(box,-8,12,6.53,5.7,4.2,0,'DANGER','HIGH','VOLTAGE');
    sign(box,-8,7.72,6.53,5.7,4.2,0,'PELIGRO','ALTO','VOLTJE');
    for(const s of [-1,1]){
      sign(box,s*12.03,12.55,-3,6.6,4.5,s*pi/2,'CAUTION','EYE PROTECTION','REQUIRED','IN THIS AREA');
      sign(box,s*12.03,7.96,-3,6.6,4.5,s*pi/2,'PRECAUCION','PROTECCION PARA','LOS OJOS REQUERIDA','EN ESTA AREA');
    }
    // Close the small gap to the overhead drop at the top of the cabinet.
    C(box,zinc,0,15.12,-3,.53,.24,'y',6);
    C(box,rubber,0,15.36,-3,.38,.29,'y',10);
    C(box,black,-6,15.72,-3,1.57,1.44);C(box,yel,-6,17.55,-3,1.37,2.3);C(box,black,-6,18.82,-3,1.48,.26);
    hose(box,rubber,.21,[[-4,-8,-6.5],[-6,-17,-10],[-3,-18,-12],[-2,-14,-11]]);
    // (No yellow bars here: the yellow punched bar with D handles in photos 754/722 is the wall panel grapple
    //  hanging from the Gorbel crane hoist, not part of the panel bridge. Karl 2026-12-16: take it out.)
  }
  // merge every plain mesh under root into one mesh per material (keeps root as the named part)
  const mergePart = root => mergeFramingPart(T,parts,root);
  yield;
  [parts.railFront,parts.railBack,parts.tool,parts.tank,parts.controlBox,parts.frames,parts.tracks,parts.table,parts.bridge].filter(Boolean).forEach(mergePart);
  const rest = opts.gantryX==null?.94:opts.gantryX;
  if(opts.bridge!==false && opts.screens!==false){
    const display=APS3D.models['panel-screen'](T,kit,{mount:'bridge',diag:65}).group;
    display.name='bridgeDisplay';
    display.rotation.y=-1.4;
    display.position.set(-2.81,84,ZT+Math.min(35,(opts.overhang??72)*.5));
    {
      const p=kit.group(display);
      const {hose}=framingHardware(T,kit);
      hose(p,kit.mat.rubber,.18,[[6,13,-2],[9,11,-5],[7,7,-6],[1,8,-6],[-2,13,-5],[2,15,-3]]);
      hose(p,kit.mat.rubber,.12,[[-5,11,-2],[-12,9,-4],[-14,12,-5],[-8,15,-4],[0,9,-3],[2,-2,-3]]);
    }
    mergePart(display);
    bridge.add(display);
  }
  function place(u){ bridge.position.x = x0 + 14 + (L-28)*u; if(feedCarrier)feedCarrier(bridge.position.x); }
  place(rest);
  function animate(t){ t = Math.max(0, Math.min(1, t)); place(.06 + .88*t); }
  return { group, parts, animate, dims:{tableLength:L, railSpacing:WALL, wheelTop:H, bridgeTop:80.5, trackSpacing:2*ZT, controlBox:[24,30,13]},
    notes:'Wasserman & Associates Panel Bridge by Monet DeSauw. Table and bridge dimensions estimated from APS photos.' };
};

/* ===== assembly ===== */
/* ASSEMBLY: APS wall panel framing line, laid out from Karl's overview photo refs/new-1215/framing-line-overview.jpg
   (2026-12-15, taken from the black-table end looking down the line) and checked against framing-1/2.jpg.
   Along X from left (-X, infeed) to right: two black shop tables SIDE BY SIDE (one on each rail line, gap between),
   their wheel strips lined up with the framing rails; the white framing table with the green tool bridge;
   Ashland skate lanes at the outfeed; the Gorbel crane over the outfeed end, near the far wall.
   Building: back wall (white ribbed steel, small high windows, conduit, hose reel) at -Z, flat ribbed steel ceiling
   with LED fixtures, far end wall with overhead doors at +X, concrete floor.
   opts: {wall:true, floor:true, ceiling:true, crane:true, screens:true, lumber:true (2x6s across the tables),
          release:false (lower the end stops), distanceView:false (simpler conveyor wheels),
          panel:false (a framed wall 3E-1 lying on the rails), gantryX:.94, extras:true (conduit, hose reel, shelf),
          merge:true (merge static meshes by material to cut draw calls; set false to isolate parts in the viewer)}
   animate(t): bridge travels the table (t 0..1); use parts.craneModel.animate for the crane.
   Origin: floor, 57 in short of the centre of the framing table (layout.gx = 57; the bridge rests at x ~179); electrical end +Z.
   Edit the six factories together in this file. */
APS3D.models['framing-line'] = function*(T, kit, opts){
  opts = opts || {};
  // the whole line is seen from 20-60 ft away: build every part with a lighter copy of the kit (fewer bevel, round
  // and tube segments). Standalone factories retain the close-up detail.
  if(opts.lowPoly !== false){ const k0 = kit; kit = Object.create(k0);
    kit.rbox = (w,h,d,r,b)=>{ r = r==null?.25:r; b = b==null?Math.min(r,.25):b; b = Math.min(b, w/2-.01, h/2-.01, d/2-.01);
      const g = new T.ExtrudeGeometry(k0.rshape(w-2*b, h-2*b, Math.max(r-b,.01)), {depth:d-2*b, bevelEnabled:true, bevelSize:b, bevelThickness:b, bevelSegments:1, curveSegments:2}); g.center(); return g; };
    kit.cyl = (r,len,axis,seg,rTop)=>k0.cyl(r, len, axis, Math.min(seg||24, 12), rTop);
    kit.lathe = (pr,seg)=>k0.lathe(pr, Math.min(seg||32, 14));
    kit.tube = (pts,rad,o)=>{ o = Object.assign({}, o||{}); o.segments = Math.max(4, Math.round((o.segments||48)*.5)); o.radial = Math.min(o.radial||14, 6); return k0.tube(pts, rad, o); }; }
  const M = APS3D.models, group = new T.Group(), parts = {};
  const L = Object.assign({ wall:90, tl:306, gx:57, tlen:137, tgap:67.9, craneX:490, craneZ:-5.85, craneL:318, craneS:297.7, craneH:194,
    wz:-173.5, wh:232, slope:.045, fx:716, x0:-720, zr:1000 }, opts.layout||{});
  const H = 34, WALL = L.wall, ZR = WALL/2, TL = L.tl;
  const place = (m,x,y,z,ry)=>{ m.group.position.set(x||0,y||0,z||0); if(ry) m.group.rotation.y = ry; m.group.userData.model = m; group.add(m.group); return m; };
  const sub = (name,o,...pos)=>place(M[name](T,kit,o||{}),...pos);
  // framing table + bridge
  const GX = L.gx; const gan = place(yield* M['framing-gantry'](T,kit,{length:TL, wall:WALL, height:H, release:opts.release, gantryX:opts.gantryX,screens:opts.screens}), GX,0,0); parts.gantry = gan.group; parts.bridge = gan.parts.bridge;
  // Keep both strips on the rail axes. Plate stock projects .5 past each frame edge.
  const TLEN=L.tlen, frontLength=L.frontLength ?? (opts.layout?.tlen!=null ? TLEN : 141);
  const farX=GX-TL/2-L.tgap;
  function bench(length,width,z){
    return sub('framing-table',{length,module:length/2,width:width-1,height:H,
      stripAt:Math.sign(z)*ZR-z},farX-length/2,0,z).group;
  }
  parts.tableBack=bench(TLEN,60,-ZR-2.5);
  parts.tableFront=bench(frontLength,59,ZR+2.75);
  yield;
  // 713 picks out the near stand. The overview resolves two pairs at the steel end.
  if(L.tgap>14){
    const feed=parts.infeed=kit.group(group,GX-TL/2-L.tgap/2,0,0);
    const frame=kit.paint('#56635a');
    const supply=M['roller-conveyor'](T,kit,{type:'skate',distanceView:opts.distanceView,width:3.625,length:L.tgap-.5,height:H,stands:2,label:false,deck:.68});
    for(const side of [-1,1]){
      for(const z of [ZR,ZR-21]){
        const lane=supply.group.clone();
        lane.position.z=side*z;
        if(side<0)lane.rotation.y=Math.PI;
        feed.add(lane);
      }
      for(const t of [-1,1]){
        const x=t*(L.tgap/2-6.25);
        for(const y of [7,15.7])kit.mesh(new T.BoxGeometry(1.15,1.64,20),frame,x,y,side*(ZR-10.5),feed);
        const pack=kit.board({size:[4.5,.68],length:25});
        pack.rotation.y=-Math.PI/2;pack.position.set(x,30.62875,side*(ZR-10.5)-12.5);feed.add(pack);
      }
    }
  }
  // 2x6 boards lying across both tables near the infeed end, as in the overview photo
  if(opts.lumber !== false){ parts.lumber = kit.group(group); const xe = farX - TLEN;
    [[8,-52,0],[17,-48,0],[17,-48,1.5]].forEach(b=>{ const bd = kit.board({size:'2x6', length:96}); bd.rotation.y = -Math.PI/2; bd.position.set(xe+b[0], H+.76+b[2], b[1]); parts.lumber.add(bd); }); }
  // Four lanes and connecting perimeter plate. Position of the frame inferred from 746.
  parts.outfeed = kit.group(group);
  const cx=GX+TL/2+66, outside=ZR+4;
  const outLane=M['roller-conveyor'](T,kit,{type:'skate',distanceView:opts.distanceView,length:120,width:3.625,height:H,stands:2,label:false,deck:.5,standInset:.75});
  for(const z of [-outside,-16,16,outside]){
    const lane=outLane.group.clone();
    lane.position.set(cx,0,z);if(z<0)lane.rotation.y=Math.PI;
    if(z>0){
      const tag=kit.label('ASHLAND',{w:6,h:1.16,color:'#202125',bg:'#e4e5e2'});
      tag.position.set(20,H-2.16,.935);
      lane.add(tag);
    }
    parts.outfeed.add(lane);
  }
  const crossTie=kit.paint('#56635a');
  for(const s of [-1,1])for(const t of [-1,1]){
    const x=cx+s*59.25,span=outside-16;
    kit.mesh(new T.BoxGeometry(1.55,1.5,span),crossTie,x,8,t*(16+span/2),parts.outfeed);
    const diagonal=kit.group(parts.outfeed,x+1.54,17.5,t*(16+span/2));
    diagonal.rotation.x=t*Math.atan2(19,span);
    const reach=Math.hypot(span,19)/2;
    kit.mesh(new T.BoxGeometry(.18,1.35,2*reach),kit.mat.galv,0,0,0,diagonal);
    for(const side of [-1,1]){
      for(let i=1;i<=4;i++)kit.mesh(kit.cyl(.21,.2,'x',7),kit.mat.slot,0,0,side*(reach-i*1.1),diagonal);
      kit.mesh(kit.cyl(.37,.46,'x',6),kit.mat.steel,0,0,side*(reach-.38),diagonal);
    }
  }
  const hotRolled=new T.MeshStandardMaterial({color:'#505357',metalness:.36,roughness:.51});
  const deck=kit.group(parts.outfeed,cx,H-3.28125,0);
  for(const s of [-1,1]){
    kit.mesh(new T.BoxGeometry(126,.5,12),hotRolled,0,0,s*(outside-3.4),deck);
    kit.mesh(new T.BoxGeometry(12,.5,2*outside-18.8),hotRolled,s*57,0,0,deck);
    for(const t of [-1,1]){
      const z=t*(outside+1.48);
      kit.mesh(kit.cyl(.49,.04,'y',16),kit.mat.galv,s*61.6,.256,z,deck);
      kit.mesh(kit.cyl(.375,.04,'y',16),kit.mat.slot,s*61.6,.28,z,deck);
      for(const lane of [outside,16])for(const side of [-1,1]){
        const pin=t*lane+side*1.438;
        kit.mesh(kit.cyl(.44,.1,'y',8),kit.mat.steel,s*56.8,.4,pin,deck);
        kit.mesh(kit.cyl(.33,.24,'y',6),kit.mat.galv,s*56.8,.56,pin,deck);
      }
    }
  }
  // crane over the outfeed end (tall: about 16 ft to the top of the runways)
  if(opts.crane !== false){ const cr = sub('shop-crane', {length:L.craneL, span:L.craneS, height:L.craneH, bridgeX:.01, trolley:.49, roofSlope:L.slope, ceiling:(opts.wall===false||opts.ceiling===false)?0:L.wh + L.slope*L.craneX}, L.craneX,0,L.craneZ); parts.crane = cr.group; parts.craneModel = cr; }
  // The operator display rides on the moving bridge. The wall monitor stays fixed.
  if(opts.screens !== false){ parts.screen = parts.bridge.getObjectByName('bridgeDisplay');
    if(opts.wall !== false){ const s2 = sub('panel-screen', {mount:'wall', diag:40}, -221,70,L.wz+4, 0); parts.screenWall = s2.group; } }
  // building
  const WZ = L.wz, WH = L.wh, FX = L.fx, X0 = L.x0, WLEN = FX - X0, wx = (FX + X0)/2, ZE = L.zr, SL = L.slope;
  let followDrop;
  const hC = x=>WH + SL*x;   // ceiling height at world x: the ceiling rises gently toward the far (+X) end (overview photo)
  const slopeTop = (mesh, x0)=>{ const pa = mesh.geometry.attributes.position; for(let i=0;i<pa.count;i++){ if(pa.getY(i)>1) pa.setY(i, hC(pa.getX(i)+x0)); } pa.needsUpdate = true; mesh.geometry.computeBoundingSphere(); };
  const glow = new T.MeshStandardMaterial({color:'#ffffff', emissive:'#f1f6ff', emissiveIntensity:1.1, roughness:.4});
  if(opts.wall !== false){ const wall = parts.wall = kit.group(group, wx, 0, WZ);
    { const rw = kit.ribbedWall(WLEN, WH); rw.material = rw.material.clone(); rw.material.emissive = new T.Color('#ffffff'); rw.material.emissiveIntensity = .16; slopeTop(rw, wx); wall.add(rw);
      kit.mesh(new T.BoxGeometry(WLEN,3,1.2), kit.mat.white, 0,1.5,.9, wall, false); { const et = kit.mesh(new T.BoxGeometry(WLEN,4,1.6), kit.mat.white, 0,WH-2,1, wall, false); et.position.y = hC(wx)-2; et.rotation.z = Math.atan(SL); } }
    const frameMat = kit.mat.white;
    // small sliding windows, about 4 ft x 2 1/2 ft, sills about 13 1/2 ft up, every 17 1/2 ft (positions from the overview and photo 1)
    [-439, -229, -19, 191, 401].forEach(x=>{ const g = kit.group(wall, x-wx, 164, .9); kit.mesh(kit.rbox(50,34,1.6,.3,.12), frameMat, 0,17,0, g, false); kit.mesh(new T.BoxGeometry(46,30,.2), glow, 0,17,.82, g, false, false);
      kit.mesh(new T.BoxGeometry(1.5,30,.5), frameMat, 0,17,1, g, false); });
    if(opts.extras !== false){ const ox = -wx;   // positions below are world X
      const run = (pts, r)=>kit.mesh(kit.tube(pts.map(p=>[p[0]+ox,p[1],p[2]]), r||.45, {segments:pts.length*8, radial:6, tension:0}), kit.mat.galv, 0,0,0, wall, false);
      const cbox = (x,y)=>kit.mesh(kit.rbox(4,4,2,.3,.1), kit.mat.galv, x+ox,y,1.7, wall, false);
      // electrical conduit: long horizontal run about 5 ft up, risers to the ceiling, boxes
      run([[-520,62,1.3],[300,62,1.3]]); run([[68,62,1.3],[68,hC(68)-3,1.3]]); run([[300,62,1.3],[300,hC(300)-3,1.3]]); cbox(-120,62); cbox(68,62); cbox(200,62); cbox(300,62); cbox(68,112);
      // air line: pipe loop with two drops, each ending in a regulator
      const pipe = new T.MeshStandardMaterial({color:'#9a9da3', roughness:.45, metalness:.7}); const air = (pts)=>kit.mesh(kit.tube(pts.map(p=>[p[0]+ox,p[1],p[2]]), .7, {segments:pts.length*8, radial:8, tension:0}), pipe, 0,0,0, wall, false);
      air([[-76,96,2],[120,96,2]]); air([[-76,96,2],[-76,72,2]]); air([[120,96,2],[120,74,2]]); air([[120,96,2],[120,150,2],[150,150,2]]);
      [-76,120].forEach(x=>{ kit.mesh(kit.rbox(3.2,5,3,.6,.2), kit.mat.plasticBlack, x+ox,69,2.6, wall, false); kit.mesh(kit.cyl(1.4,3,'y',10), kit.mat.alu, x+ox,64.5,2.6, wall, false); });
      for(const x of [-76,120]){
        const r=kit.group(wall,x+ox,69,2.6);
        kit.mesh(kit.cyl(.93,2.25,'z',12),kit.mat.steel,0,0,2,r);
        kit.mesh(kit.cyl(.78,.09,'z',12),kit.mat.white,0,0,3.17,r);
        kit.mesh(new T.BoxGeometry(.08,.69,.1),kit.mat.char,0,.23,3.24,r).rotation.z=.53;
        kit.mesh(kit.cyl(.73,2.04,'y',10),kit.mat.galv,0,-6.75,0,r);
        kit.mesh(kit.tube([[0,-7,0],[1,-13,2],[6,-31,4],[16,-57,7],[36,-68,11]],.33,{segments:24,radial:5}),kit.mat.rubber,0,0,0,r);
      }
      // hose reel on an upright 2x4
      { const bg = kit.group(wall, 50+ox, 96, 1.7); bg.rotation.z = Math.PI/2; const b = kit.board({size:'2x4', length:48}); b.rotation.x = Math.PI/2; bg.add(b); }
      kit.mesh(kit.cyl(6.5,4.5,'z',20), kit.mat.plasticBlack, 50+ox,112,5.8, wall); kit.mesh(kit.cyl(3,4.8,'z',14), kit.plastic('#7bc043'), 50+ox,112,5.9, wall, false);
      // plywood shelf box on legs
      const sh = kit.group(wall, 10+ox, 30, 9); const ply = new T.MeshStandardMaterial({map:kit.woodTex(), color:'#d9bd8c', roughness:.8});
      kit.mesh(kit.rbox(34,.8,16,.1,.05), ply, 0,22,0, sh); kit.mesh(kit.rbox(34,.8,16,.1,.05), ply, 0,0,0, sh); [-16.6,16.6].forEach(x=>kit.mesh(kit.rbox(.8,22,16,.1,.05), ply, x,11,0, sh)); kit.mesh(kit.rbox(34,22,.6,.1,.05), ply, 0,11,-7.7, sh);
      [-17,17].forEach(x=>kit.mesh(kit.rbox(1.5,30,3.5,.1,.05), ply, x,-15,0, sh)); }
    // far end wall with two overhead doors (wall faces -X, seen from inside only)
    { const ew = parts.endWall = kit.group(group, FX, 0, (WZ+ZE)/2); ew.rotation.y = -Math.PI/2; const EW = ZE - WZ;
      const rw = kit.ribbedWall(EW, hC(FX)); rw.material = rw.material.clone(); rw.material.emissive = new T.Color('#ffffff'); rw.material.emissiveIntensity = .12; ew.add(rw);
      const doorMat = new T.MeshStandardMaterial({color:'#f3f4f5', roughness:.5, metalness:.1, emissive:'#ffffff', emissiveIntensity:.08}), seam = new T.MeshStandardMaterial({color:'#b9bcc0', roughness:.6});
      [[0 - (WZ+ZE)/2, 240, 204], [430 - (WZ+ZE)/2, 300, 204]].forEach(d=>{ const g = kit.group(ew, d[0], 0, 1.2); kit.mesh(new T.PlaneGeometry(d[1], d[2]), doorMat, 0,d[2]/2,.3, g, false);
        for(let y=d[2]/7; y<d[2]-2; y+=d[2]/7) kit.mesh(new T.PlaneGeometry(d[1], .8), seam, 0,y,.4, g, false);
        [-1,1].forEach(s=>kit.mesh(new T.BoxGeometry(3, d[2]+4, 2), kit.mat.galv, s*(d[1]/2+1.5), d[2]/2+2, .6, g, false));
        kit.mesh(new T.BoxGeometry(d[1]+6, 3, 2), kit.mat.galv, 0, d[2]+3.5, .6, g, false);
        [[-1,.25],[1,.25]].forEach(q=>kit.mesh(new T.BoxGeometry(2, 1.2, 30), kit.mat.galv, q[0]*(d[1]/2-6), d[2]+8, 15, g, false));
        for(let j=1;j<=6;j++)for(let i=0;i<=6;i++){
          const x=(i/6-.5)*(d[1]-10),y=j*d[2]/7;
          kit.mesh(new T.BoxGeometry(3,4,.47),kit.mat.galv,x,y,.75,g,false);
          kit.mesh(kit.cyl(.52,3.4,'x',6),kit.mat.steel,x,y,1.13,g,false);
        }
        for(const s of [-1,1]){
          const x=s*(d[1]/2+1);
          kit.mesh(kit.tube([[x,190,1],[x,205,2],[x,212,9],[x,213,37],[x,213,204]],1,{segments:32,radial:6}),kit.mat.galv,0,0,0,g);
        }
        }); }
  }
  if(opts.ceiling !== false && opts.wall !== false){ const cg = parts.ceiling = kit.group(group);
    // flat white ribbed steel liner, ribs running down the building (along X), seen from below only
    const cw = kit.ribbedWall(ZE - WZ, WLEN); cw.material = cw.material.clone(); cw.material.emissive = new T.Color('#ffffff'); cw.material.emissiveIntensity = .12;
    cw.geometry.applyMatrix4(new T.Matrix4().set(0,1,0,0, 0,0,-1,0, -1,0,0,0, 0,0,0,1)); { const pa = cw.geometry.attributes.position; for(let i=0;i<pa.count;i++) pa.setY(i, pa.getY(i) + SL*(pa.getX(i)+X0)); cw.geometry.computeVertexNormals(); } cw.position.set(X0, WH, (WZ+ZE)/2); cg.add(cw);
    // Free-hanging cable from the fixed outlet to the travelling box.
    if(parts.screen){
      const high=new T.Vector3(58,hC(58)-4,137),low=new T.Vector3();
      kit.mesh(kit.cyl(.96,4,'y',10),kit.mat.char,58,high.y+2,137,cg);
      const curve=new T.CubicBezierCurve3(high,high.clone(),low.clone(),low);
      const cable=kit.mesh(new T.TubeGeometry(curve,32,.29,6),kit.paint('#25344f'),0,0,0,cg);
      cable.frustumCulled=false;
      followDrop=()=>{
        low.set(GX+parts.bridge.position.x,80.7,ZR+24+72-8.5);
        curve.v1.set(high.x,high.y-52,high.z+11);
        curve.v2.set(low.x-6,low.y+36,low.z+12);
        // Reuse the tube's buffers and update each cross-section in place.
        const {position,normal}=cable.geometry.attributes;
        const tangent=new T.Vector3(),u=new T.Vector3(),v=new T.Vector3(),p=new T.Vector3(),dir=new T.Vector3();
        for(let i=0;i<=32;i++){
          curve.getPoint(i/32,p);curve.getTangent(i/32,tangent);
          u.set(tangent.y,-tangent.x,0).normalize();v.crossVectors(tangent,u);
          for(let j=0;j<=6;j++){
            const a=j*Math.PI/3,k=i*7+j;
            dir.copy(u).multiplyScalar(-Math.cos(a)).addScaledVector(v,Math.sin(a));
            normal.setXYZ(k,dir.x,dir.y,dir.z);
            position.setXYZ(k,p.x+.29*dir.x,p.y+.29*dir.y,p.z+.29*dir.z);
          }
        }
        position.needsUpdate=normal.needsUpdate=true;cable.geometry.computeBoundingSphere();
      };
      followDrop();
    }
    // Cables visible overhead across the crane bay in the overview.
    for(const x of [58,243]){
      const y=hC(x);
      kit.mesh(kit.tube([[x,y-1,WZ+4],[x,y-13,-68],[x,y-15,52],[x,y-6,162],[x,y-1,232]],.34,{segments:28,radial:5}),kit.mat.char,0,0,0,cg,false);
    }
    // Ceiling fan, conduit grid and suspended door operator seen above the bridge.
    const {B,C,hose}=framingHardware(T,kit);
    const fan=kit.group(cg,145,hC(145)-17,176);
    C(fan,kit.mat.white,0,9,0,.83,17);C(fan,kit.mat.white,0,15,0,4,2);
    C(fan,kit.mat.white,0,0,0,5,4,'y',18);
    C(fan,kit.mat.galv,0,-2.3,0,3.7,.65);
    for(let j=0;j<3;j++){
      const blade=kit.group(fan);blade.rotation.y=j*Math.PI*2/3+.2;
      B(blade,kit.mat.white,20,0,0,32,.34,5.4).rotation.x=.19;
      B(blade,kit.mat.galv,5,0,0,7,.58,1.8);
    }
    for(const z of [133,317]){
      const run=kit.group(cg,195,hC(195)-8,z);run.rotation.z=Math.atan(SL);
      C(run,kit.mat.galv,0,0,0,.48,850,'x',6);
      for(let x=-391;x<=405;x+=92){
        C(run,kit.mat.galv,x,4,0,.18,8,'y',6);B(run,kit.mat.galv,x,0,0,2,1.6,2);
      }
    }
    for(const z of [0,430]){
      if(z===0){
        // Door drive, rail and punched hanger in 850. Only this bay is seen close up.
        const ox=FX-261, oy=hC(ox)-16, unit=kit.group(cg,ox,oy,5);
        const dark=kit.mat.plasticBlack, metal=kit.mat.galv;
        B(unit,dark,0,0,0,13,8,10,.45);
        B(unit,kit.mat.char,0,2,-5.9,16,7,2.2,.25);
        C(unit,dark,-4,5.9,2.4,2.23,4.55,'y',14);
        C(unit,metal,-4,5.55,2.4,2.29,.25,'y',14);
        hose(unit,dark,.22,[[-4,8,2.4],[-5,9,0],[-3,7,-3],[2,5,-5]]);
        hose(unit,dark,.16,[[1,5,-5],[1,9,-5],[0,16,-4]]);
        for(const s of [-1,1]){
          B(unit,metal,(FX-ox)/2,1,s*2,FX-ox,1.25,1.2);
          B(unit,metal,8,8,7*s,1.4,16,.18);
          C(unit,metal,8,.4,7*s,.37,.71,'z',6);
          B(unit,metal,13,8,7*s,1.4,18.86,.18).rotation.z=-.56;
          for(let j=0;j<11;j++){
            C(unit,dark,8,1+j*1.35,s*7.1,.23,.04,'z',8);
            C(unit,dark,8.55+j*.84,1+j*1.35,s*7.1,.23,.04,'z',8);
          }
          B(unit,metal,12,16.32,7*s,14,.31,1.6).rotation.z=Math.atan(SL);
          B(unit,metal,7,.4,4*s,2,1,7);
        }
        continue;
      }
      const opener=kit.group(cg,FX-188,218,z);
      for(const s of [-1,1]){
        C(opener,kit.mat.galv,s*6,(hC(FX-188)-218)/2,0,.41,hC(FX-188)-218,'y',6);
        B(opener,kit.mat.galv,91,0,3*s,189,1.6,1.5);
      }
      B(opener,kit.mat.char,0,-4,0,16,9,11,.35);
      C(opener,kit.mat.steel,0,-4,4,3.55,11,'z');
      hose(opener,kit.mat.char,.24,[[0,-4,0],[0,7,10],[5,12,19],[12,hC(FX-188)-218,27]]);
    }
    // LED shop lights: flat bright panels on short conduit drops
    [[-408,32],[-198,32],[12,32],[219,32],[-10,290],[200,290],[410,290],[620,290]].forEach(p=>{ kit.mesh(new T.BoxGeometry(14,1.4,46), kit.mat.galv, p[0],hC(p[0])-3,p[1], cg, false, false); for(const side of [-1,1]){
        kit.mesh(new T.BoxGeometry(4.72,.39,42),glow,p[0]+side*3.35,hC(p[0])-3.88,p[1],cg,false,false);
        kit.mesh(kit.cyl(.24,2.56,'y',6),kit.mat.galv,p[0],hC(p[0])-1.22,p[1]+side*16,cg,false);
      } });
    // air main across the building, just under the ceiling, with a drop at the back wall
    const pipeL = new T.MeshStandardMaterial({color:'#b4b8bd', roughness:.45, metalness:.3}); kit.mesh(kit.cyl(.8, ZE-WZ-4, 'z', 8), pipeL, 80, hC(80)-10, (WZ+ZE)/2+2, cg, false); kit.mesh(kit.cyl(.8, hC(80)-70, 'y', 8), pipeL, 80, 60+(hC(80)-70)/2, WZ+3, cg, false); }
  if(opts.floor !== false){ const FD = ZE - WZ;
    // even pale concrete with faint trowel clouds and fine speckle: clean, no stains
    const fc = kit.canvas(2048, 1024, (g,w,h)=>{ g.fillStyle = '#cfcfcb'; g.fillRect(0,0,w,h);
      for(let i=0;i<120;i++){ const x = kit.rnd()*w, y = kit.rnd()*h, r = 120+kit.rnd()*320, l = kit.rnd()>.5; const rg = g.createRadialGradient(x,y,0,x,y,r); rg.addColorStop(0, l?'rgba(255,255,255,.04)':'rgba(96,98,100,.035)'); rg.addColorStop(1,'rgba(0,0,0,0)'); g.fillStyle = rg; g.fillRect(x-r,y-r,2*r,2*r); }
      for(let i=0;i<26000;i++){ g.fillStyle = kit.rnd()>.5?'rgba(255,255,255,.06)':'rgba(40,42,46,.06)'; g.fillRect(kit.rnd()*w, kit.rnd()*h, 1.6, 1.6); } });
    const ft = kit.tex(fc); const fm = new T.MeshStandardMaterial({map:ft, roughness:.86, metalness:0});
    const fl = kit.mesh(new T.PlaneGeometry(WLEN, FD).rotateX(-Math.PI/2), fm, wx,.03,WZ+FD/2, group, false, true); parts.floor = fl;
    // saw-cut control joints, about 12 ft bays
    const jm = new T.MeshStandardMaterial({color:'#a3a4a2', roughness:.9});
    for(let x=X0+60; x<FX; x+=144) kit.mesh(new T.PlaneGeometry(.3,FD).rotateX(-Math.PI/2), jm, x,.05,WZ+FD/2, group, false, false);
    for(let z=WZ+150; z<ZE; z+=144) kit.mesh(new T.PlaneGeometry(WLEN,.3).rotateX(-Math.PI/2), jm, wx,.05,z, group, false, false); }
  // optional framed wall panel 3E-1 lying on the rails (plates on the wheel strips)
  if(opts.panel){ const p = parts.panel = kit.group(group, GX-40, H+.05, 0); const PL = 144, SH = WALL - 3;
    const stud = (x, len)=>{ len = len||SH; const g = kit.group(p, x, 2.75, len/2 - .75); g.rotation.y = Math.PI/2; const b = kit.board({size:'2x6', length:len}); b.rotation.x = Math.PI/2; g.add(b); };
    const plate = (z)=>{ const b = kit.board({size:'2x6', length:PL}); b.rotation.x = Math.PI/2; b.position.set(-PL/2, 2.75, z); p.add(b); };
    plate(-ZR+.75); plate(ZR-.75); plate(ZR-2.25);
    const o0 = -10, o1 = 34; for(let x=-PL/2+.75; x<=PL/2; x+=16){ if(x>o0-2 && x<o1+2) continue; stud(x, SH-1.5); }
    stud(PL/2-.75, SH-1.5); [o0-.75,o0-2.25,o1+.75,o1+2.25].forEach(x=>stud(x, SH-1.5));
    const hdr = kit.mesh(kit.rbox(o1-o0, 5.4, 9.25, .15, .08), kit.mat.red, (o0+o1)/2, 2.75, ZR-3-4.75, p); parts.header = hdr; const sl = kit.board({size:'2x6', length:o1-o0}); sl.rotation.x = Math.PI/2; sl.position.set(o0, 2.75, -ZR+1.5+30); p.add(sl); }

  /* merge static meshes that share a material into one mesh each (moving parts are left alone) */
  let merged = 0;
  if(opts.merge !== false){
    const skip = new Set([gan.parts.bridge]); if(parts.craneModel){ skip.add(parts.craneModel.parts.bridge); skip.add(parts.craneModel.parts.runwaySupply); }
    group.updateMatrixWorld(true); const inv = new T.Matrix4().copy(group.matrixWorld).invert(), buckets = new Map();
    group.traverse(o=>{ if(!o.isMesh || o.isInstancedMesh || Array.isArray(o.material)) return;
      for(let p=o; p && p!==group; p=p.parent){ if(skip.has(p) || !p.visible) return; }
      const g = o.geometry; if(!g.attributes.position || !g.attributes.normal) return;
      const k = o.material.uuid+'|'+o.castShadow+'|'+o.receiveShadow; if(!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(o); });
    buckets.forEach(list=>{ if(list.length<2) return; let nv = 0, ni = 0; const uv = list.some(o=>o.geometry.attributes.uv);
      list.forEach(o=>{ const g = o.geometry, n = g.attributes.position.count; nv += n; ni += g.index?g.index.count:n; });
      const P = new Float32Array(nv*3), N = new Float32Array(nv*3), U = uv?new Float32Array(nv*2):null, I = nv>65535?new Uint32Array(ni):new Uint16Array(ni);
      let vo = 0, io = 0; const mw = new T.Matrix4(), nm = new T.Matrix3(), v = new T.Vector3();
      list.forEach(o=>{ const g = o.geometry, pa = g.attributes.position, na = g.attributes.normal, ua = g.attributes.uv, n = pa.count;
        mw.multiplyMatrices(inv, o.matrixWorld); nm.getNormalMatrix(mw); const flip = mw.determinant()<0;
        for(let i=0;i<n;i++){ v.fromBufferAttribute(pa,i).applyMatrix4(mw); P[(vo+i)*3] = v.x; P[(vo+i)*3+1] = v.y; P[(vo+i)*3+2] = v.z;
          v.fromBufferAttribute(na,i).applyMatrix3(nm).normalize(); N[(vo+i)*3] = v.x; N[(vo+i)*3+1] = v.y; N[(vo+i)*3+2] = v.z;
          if(U && ua){ U[(vo+i)*2] = ua.getX(i); U[(vo+i)*2+1] = ua.getY(i); } }
        const m = g.index?g.index.count:n; for(let j=0;j<m;j+=3){ const a = g.index?g.index.getX(j):j, b = g.index?g.index.getX(j+1):j+1, c = g.index?g.index.getX(j+2):j+2;
          I[io+j] = vo+a; I[io+j+1] = vo+(flip?c:b); I[io+j+2] = vo+(flip?b:c); }
        vo += n; io += m; o.parent.remove(o); });
      const geo = new T.BufferGeometry(); geo.setAttribute('position', new T.BufferAttribute(P,3)); geo.setAttribute('normal', new T.BufferAttribute(N,3)); if(U) geo.setAttribute('uv', new T.BufferAttribute(U,2)); geo.setIndex(new T.BufferAttribute(I,1));
      const mm = new T.Mesh(geo, list[0].material); mm.castShadow = list[0].castShadow; mm.receiveShadow = list[0].receiveShadow; mm.userData.merged = list.length; group.add(mm); merged++; });
  }
  function animate(t){ gan.animate(t); if(followDrop)followDrop(); }
  return { group, parts, animate, dims:{triadTable:TL, railSpacing:WALL, wheelTop:H, shopTables:[TLEN,60], shopTableFront:[frontLength,59], wallZ:WZ, wallHeight:[hC(X0), hC(FX)], endWallX:FX, craneBay:[L.craneL, L.craneS, L.craneH], mergedMeshes:merged},
    notes:'Assembly of framing-gantry, framing-table, roller-conveyor, panel-screen and shop-crane, laid out from the 2026-12-15 overview photo (camera-matched) and framing-1/2.jpg. Spacing between machines is estimated from the photos, not measured.' };
};

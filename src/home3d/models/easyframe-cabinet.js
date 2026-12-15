/* EasyFrame touchscreen control cabinet, as installed at APS (refs/saw-3.jpg, saw-1.jpg).
   White powder-coated steel enclosure with an overhanging top cap, full door with a continuous hinge on the left,
   24 in touchscreen behind the door, EF EASYFRAME logo strip, two black wing-knob latches on the right, side pull
   handle, red mushroom stop button bottom-left, on a galvanized pipe post with aluminium-extrusion uprights and
   cable drops. Box of WHITE RAGS on top.

   opts: {rags:true, row:2 (highlighted cut-list row), screen:'cutlist'|'off', posts:true, floorY:0}
   Front faces +Z. Origin on the floor under the cabinet centre. Cabinet bottom is 49.5 in above the floor.
   See easyframe-cabinet.notes.md. */
APS3D.models['easyframe-cabinet'] = function(T, kit, opts){
  opts = opts || {}; const M = kit.mat, mesh = kit.mesh, red = kit.red;
  const W = 26.5, H = 26.5, D = 9.5, BOT = 49.5, CY = BOT + H/2, fz = D/2;
  const group = new T.Group(), parts = {};
  const g = kit.group(group, 0, CY, 0); parts.box = g;
  // merge every plain mesh under root into one mesh per material (meshes with userData.keep stay separate)
  function mergePart(root){ root.updateMatrixWorld(true); const inv = root.matrixWorld.clone().invert(), buckets = new Map(), gone = [], m4 = new T.Matrix4();
    root.traverse(o=>{ if(!o.isMesh || Array.isArray(o.material) || o.userData.keep) return; const k = o.material.uuid+(o.castShadow?'c':'')+(o.receiveShadow?'r':'');
      let b = buckets.get(k); if(!b){ b = {mat:o.material, cast:o.castShadow, recv:o.receiveShadow, pos:[], nor:[], uv:[]}; buckets.set(k, b); }
      const q = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); q.applyMatrix4(m4.multiplyMatrices(inv, o.matrixWorld)); const n = q.attributes.position.count;
      b.pos.push(q.attributes.position.array); b.nor.push(q.attributes.normal.array); b.uv.push(q.attributes.uv ? q.attributes.uv.array : new Float32Array(n*2)); gone.push(o); });
    gone.forEach(o=>o.parent && o.parent.remove(o));
    const cat = a=>{ let n = 0; a.forEach(x=>n += x.length); const out = new Float32Array(n); let i = 0; a.forEach(x=>{ out.set(x, i); i += x.length; }); return out; };
    buckets.forEach(b=>{ const q = new T.BufferGeometry(); q.setAttribute('position', new T.BufferAttribute(cat(b.pos), 3)); q.setAttribute('normal', new T.BufferAttribute(cat(b.nor), 3)); q.setAttribute('uv', new T.BufferAttribute(cat(b.uv), 2));
      const m = new T.Mesh(q, b.mat); m.castShadow = b.cast; m.receiveShadow = b.recv; root.add(m); }); return root; }
  const white = new T.MeshPhysicalMaterial({color:'#f1f2f3', roughness:.55, metalness:.05, clearcoat:.2, clearcoatRoughness:.6});
  const whiteDoor = new T.MeshPhysicalMaterial({color:'#f4f5f6', roughness:.5, metalness:.05, clearcoat:.25, clearcoatRoughness:.5});
  const blackKnob = kit.plastic('#141518', {roughness:.45});
  const zinc = new T.MeshStandardMaterial({color:'#d9dce0', roughness:.4, metalness:.55});

  /* ---- enclosure ---- */
  mesh(kit.rbox(W, H, D, .5, .18), white, 0,0,0, g);
  mesh(kit.rbox(W+1.6, .55, D+1.5, .2, .1), white, 0, H/2+.28, .3, g);                       // top cap with drip overhang
  mesh(kit.rbox(W+1.6, .9, .16, .06, .04), white, 0, H/2-.2, fz+1.02, g);                    // cap front lip
  [-1,1].forEach(s=>mesh(kit.rbox(.16, .9, D+1.5, .06, .04), white, s*(W/2+.72), H/2-.2, .3, g));
  parts.door = kit.group(g, 0, 0, fz);
  mesh(kit.rbox(W-.5, H-1.1, .7, .35, .16), whiteDoor, 0, -.3, .3, parts.door);              // door slab
  // continuous hinge down the left edge: knuckles
  for(let i=0;i<11;i++){ mesh(new T.BoxGeometry(.5, 1.05, .55), white, -W/2+.02, -H/2+2.2+i*2.1, .45, parts.door); }
  mesh(kit.cyl(.14, H-3, 'y', 8), zinc, -W/2-.06, -.3, .72, parts.door, false);

  // Door gasket, hinge leaves and recessed screw heads.
  for(const x of [-1,1]){
    mesh(new T.BoxGeometry(.072,H-1.25,.08),M.slot,x*(W/2-.23),-.3,.14,parts.door);
    for(const y of [-H/2+1.3,H/2-1.84]){
      mesh(kit.cyl(.132,.064,'z',12),zinc,x*(W/2-1.04),y,.667,parts.door);
      mesh(new T.BoxGeometry(.155,.026,.008),blackKnob,x*(W/2-1.04),y,.703,parts.door);
    }
  }
  /* ---- logo strip (drawn to match the photo) ---- */
  const LW = W-3, LH = 4.4;
  const logoC = kit.canvas(1600, Math.round(1600*LH/LW), (c,w,h)=>{ c.clearRect(0,0,w,h);
    const s = h*.78, x = w*.075, y = h*.11;                                                   // EF mark: red square outline, roof chevron, E F
    c.lineWidth = s*.045; c.strokeStyle = red; c.strokeRect(x, y, s, s);
    c.lineJoin = 'miter'; c.lineWidth = s*.075; c.strokeStyle = red; c.beginPath(); c.moveTo(x+s*.2, y+s*.5); c.lineTo(x+s*.5, y+s*.22); c.lineTo(x+s*.63, y+s*.34); c.stroke();
    c.strokeStyle = '#2a2c33'; c.beginPath(); c.moveTo(x+s*.63, y+s*.34); c.lineTo(x+s*.8, y+s*.5); c.stroke();
    c.font = '800 '+Math.round(s*.46)+'px Barlow, Arial, sans-serif'; c.textBaseline = 'alphabetic'; c.fillStyle = red; c.fillText('E', x+s*.2, y+s*.86); c.fillStyle = '#2a2c33'; c.fillText('F', x+s*.5, y+s*.86);
    let lx = x + s + w*.035; const by = y + s*.62; c.font = '600 '+Math.round(h*.322)+'px Barlow, Arial, sans-serif';
    [['EASY', red], ['FRAME', '#2a2c33']].forEach(q=>{ c.fillStyle = q[1]; for(const ch of q[0]){ c.fillText(ch, lx, by); lx += c.measureText(ch).width + w*.019; } });
    const tx0 = x + s + w*.035, tx1 = lx; c.fillStyle = '#2a2c33'; c.fillRect(tx0, by+h*.12, (tx1-tx0)*.16, h*.012); c.fillRect(tx1-(tx1-tx0)*.16, by+h*.12, (tx1-tx0)*.16, h*.012);
    c.font = '600 '+Math.round(h*.085)+'px Barlow, Arial, sans-serif'; c.textAlign = 'center'; c.fillStyle = '#4a4d55'; c.fillText('A U T O M A T E D   M A R K I N G   &   C U T T I N G', (tx0+tx1)/2, by+h*.155); });
  const logo = kit.decal(logoC, LW, LH, {roughness:.5}); logo.position.set(-1.3, H/2-1.3-LH/2, .67); logo.userData.keep = true; parts.door.add(logo); parts.logo = logo;

  /* ---- screen ---- */
  const SW = 23.4, SH = 13.2, SY = H/2 - 6.5 - SH/2, SX = .4;
  mesh(kit.rbox(SW+.5, SH+.5, .3, .12, .06), M.slot, SX, SY, .62, parts.door, false);          // thin black bezel, flush in the door
  const sc = document.createElement('canvas'); sc.width = 1280; sc.height = 800; const ctx = sc.getContext('2d'); const scrTex = kit.tex(sc);
  const scrMat = new T.MeshPhysicalMaterial({map:scrTex, emissiveMap:scrTex, emissive:0xffffff, emissiveIntensity:.55, roughness:.1, metalness:0, clearcoat:1, clearcoatRoughness:.04});
  parts.screen = mesh(new T.PlaneGeometry(SW, SH), scrMat, SX, SY, .79, parts.door, false, false); parts.screen.userData.keep = true;
  // light Windows-style EasyFrame window: title bar, thin toolbar, cut-list table with one red (current) row, taskbar
  const ROWS = [['3E-1','2x6','92 5/8"','14','Stud'],['3E-1','2x6','30 3/8"','6','Cripple'],['3E-1','2x6','30 3/8"','6','Cripple'],['3E-1','2x6','36 1/8"','4','Sill'],['3E-2','2x6','92 5/8"','18','Stud'],
    ['3E-2','2x6','82 1/2"','2','King'],['3E-2','2x6','144"','3','Plate'],['3E-3','2x6','92 5/8"','11','Stud'],['3E-3','2x10','38 1/2"','2','Header'],['3E-3','2x6','27 1/4"','4','Cripple'],['3E-4','2x6','92 5/8"','16','Stud']];
  function drawScreen(row){ const c = ctx, w = 1280, h = 800; row = row||0; c.textAlign = 'left'; c.textBaseline = 'middle';
    if(opts.screen === 'off'){ c.fillStyle = '#0d0f13'; c.fillRect(0,0,w,h); scrTex.needsUpdate = true; return; }
    const F = (wt, px)=>wt+' '+px+'px "Segoe UI", Barlow, Arial, sans-serif';
    c.fillStyle = '#ffffff'; c.fillRect(0,0,w,h);
    c.fillStyle = '#f3f3f3'; c.fillRect(0,0,w,34); c.fillStyle = '#333'; c.font = F(400,17); c.fillText('EasyFrame  -  APS2656 3rd floor.ezf', 40, 17); c.fillStyle = red; c.fillRect(12,10,16,14);
    c.strokeStyle = '#444'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(w-128,17); c.lineTo(w-114,17); c.rect(w-82,10,13,13); c.moveTo(w-36,10); c.lineTo(w-23,23); c.moveTo(w-23,10); c.lineTo(w-36,23); c.stroke();
    c.fillStyle = '#fafafa'; c.fillRect(0,34,w,52); c.fillStyle = '#dcdcdc'; c.fillRect(0,85,w,1);
    ['Open','Run','Pause','Stop','Labels','Setup'].forEach((t,i)=>{ const x = 14+i*92; c.fillStyle = i===1?'#2e8b57':i===3?red:'#6b7280'; c.fillRect(x+30,42,22,22); c.fillStyle = '#444'; c.font = F(400,13); c.textAlign = 'center'; c.fillText(t, x+41, 75); c.textAlign = 'left'; });
    const tx = 14, ty = 100, cw = [120,90,150,80,140], RH = 44, TW = 600;
    c.fillStyle = '#eef0f3'; c.fillRect(tx,ty,TW,36); c.fillStyle = '#333'; c.font = F(600,17); let x = tx+10; ['Panel','Stock','Length','Qty','Part'].forEach((t,i)=>{ c.fillText(t,x,ty+18); x += cw[i]; });
    ROWS.forEach((r,i)=>{ const y = ty+36+i*RH, now = i===row%ROWS.length, done = i<row%ROWS.length; if(y+RH > h-60) return;
      if(now){ c.fillStyle = red; c.fillRect(tx,y,TW,RH); } c.fillStyle = '#e1e3e7'; c.fillRect(tx,y+RH-1,TW,1);
      c.fillStyle = now?'#fff':done?'#9aa0aa':'#222'; c.font = F(now?600:400,19); let xx = tx+10; r.forEach((t,k)=>{ c.fillText(t,xx,y+RH/2); xx += cw[k]; }); });
    c.strokeStyle = '#cfd2d8'; c.lineWidth = 1; c.strokeRect(tx+.5,ty+.5,TW,h-46-ty-14);
    const cur = ROWS[row%ROWS.length], px = 640;
    c.fillStyle = '#f6f7f9'; c.fillRect(px,ty,w-px-14,h-46-ty-14); c.strokeRect(px+.5,ty+.5,w-px-14,h-46-ty-14);
    c.fillStyle = '#555'; c.font = F(400,20); c.fillText('Now cutting', px+24, ty+34); c.fillStyle = '#111'; c.font = F(600,96); c.fillText(cur[2], px+24, ty+130);
    c.font = F(400,26); c.fillStyle = '#333'; c.fillText(cur[0]+'   '+cur[1]+'   '+cur[4], px+28, ty+210); c.fillText('Qty '+cur[3], px+28, ty+252);
    c.fillStyle = '#e5e7eb'; c.fillRect(px+28,ty+300,560,16); c.fillStyle = red; c.fillRect(px+28,ty+300,560*.42,16); c.fillStyle = '#555'; c.font = F(400,18); c.fillText('Job 42%', px+28, ty+340);
    c.fillStyle = '#e8ecf1'; c.fillRect(0,h-46,w,46); c.fillStyle = '#cfd5dc'; c.fillRect(0,h-46,w,1);
    for(let i=0;i<7;i++){ c.fillStyle = ['#1f6fd1','#f2b600','#3b82f6','#16a34a','#6b7280',kit.red,'#0ea5e9'][i]; c.fillRect(w/2-150+i*44,h-35,24,24); }
    c.fillStyle = '#333'; c.font = F(400,15); c.textAlign = 'right'; c.fillText('7:42 AM', w-16, h-30); c.fillText('12/15/2026', w-16, h-13); c.textAlign = 'left';
    scrTex.needsUpdate = true; }
  drawScreen(opts.row == null ? 2 : opts.row);

  /* ---- latches (black wing knobs), side handle, stop button ---- */
  function knob(x, y){ const k = kit.group(parts.door, x, y, .66); mesh(kit.cyl(.85,.35,'z',20), blackKnob, 0,0,.18, k); mesh(kit.cyl(.6,.9,'z',18,.5), blackKnob, 0,0,.75, k);
    const wing = mesh(kit.rbox(2.3,.62,.7,.3,.12), blackKnob, 0,0,1.25, k); wing.rotation.z = 1.45; return k; }
  parts.latches = [knob(W/2-1.9, H/2-3.6), knob(W/2-1.9, -H/2+4.2)];
  const hd = kit.group(g, W/2+.05, 1.2, fz+.2);
  for(const y of [-4,4])mesh(kit.cyl(.22,.24,'x',12),zinc,.68,y,.57,hd);
 parts.handle = hd;                             // vertical pull on the right side
  mesh(kit.rbox(.55, 9.5, 1.1, .25, .1), white, .45, 0, .55, hd); [4,-4].forEach(y=>mesh(kit.rbox(.6,.9,1,.15,.06), white, .2, y, .1, hd));
  const sx = -W/2+5.8, sy = -H/2+2.3;
  mesh(kit.cyl(.8,.5,'z',22), kit.plastic('#3a1313'), sx, sy, .9, parts.door);
  parts.stop = mesh(kit.lathe([[0,0],[.6,0],[.6,.3],[.92,.34],[.96,.62],[.75,.86],[0,.95]], 24).rotateX(Math.PI/2), kit.paint(red, {roughness:.35}), sx, sy, 1.1, parts.door); parts.stop.userData.keep = true;

  /* ---- posts, cables ---- */
  if(opts.posts !== false){ const pg = kit.group(group); parts.posts = pg;
    mesh(kit.cyl(1.75, BOT, 'y', 22), zinc, .5, BOT/2, -.6, pg);                               // galvanized pipe post
    mesh(kit.cyl(3.4, .4, 'y', 22), zinc, .5, .2, -.6, pg); mesh(kit.cyl(2.6, .5, 'y', 22), zinc, .5, BOT-.25, -.6, pg);
    [-5.4, 6.6].forEach(x=>{ mesh(kit.rbox(1.5, BOT+6, 3, .12, .06), M.alu, x, (BOT+6)/2, -3.4, pg); [-.4,.4].forEach(dx=>mesh(new T.BoxGeometry(.18, BOT+5.6, .06), M.slot, x+dx*.9, (BOT+6)/2, -1.88, pg, false)); mesh(kit.rbox(4, .4, 5, .15, .06), M.alu, x, .2, -3.4, pg); });
    mesh(kit.rbox(14, 1.5, 3, .12, .06), M.alu, .6, BOT-9, -3.4, pg);
    for(const x of [-5.4,6.6]){
      for(const y of [BOT-9.4,BOT-8.57])mesh(kit.cyl(.26,.18,'z',6),zinc,x,y,-1.83,pg);
      for(const sign of [-1,1])mesh(kit.cyl(.26,.29,'y',6),zinc,x+sign*1.36,.52,-2,pg);
    }
    for(const x of [-8.6,9,6.6]){
      mesh(kit.cyl(.96,.38,'y',6),zinc,x,BOT-.16,x===6.6?-1:-.45,pg);
      for(let i=0;i<4;i++)mesh(kit.cyl(.63-i*.03,.12,'y',12),blackKnob,x,BOT-1-i*.23,x===6.6?-1:-.45,pg);
    }
    const cab = M.rubber;                                                                       // cable drops from the cabinet bottom
    mesh(kit.tube([[-8.6,BOT,-.5],[-8.8,BOT-12,-.2],[-8.2,BOT-30,-1.6],[-8.6,6,-2.6],[-4,2,-4]], .42, {segments:26, radial:8}), cab, 0,0,0, pg);
    mesh(kit.tube([[9,BOT,-.4],[9.4,BOT-9,0],[8.6,BOT-22,-1.2],[9.2,BOT-34,-2.4],[8.4,BOT-44,-2.6]], .5, {segments:24, radial:8}), cab, 0,0,0, pg);
    mesh(kit.tube([[6.6,BOT,-1],[6.8,BOT-14,-.6],[6.2,BOT-26,-2.2]], .3, {segments:14, radial:8}), cab, 0,0,0, pg);
    [-8.6, 9, 6.6].forEach(x=>mesh(kit.cyl(.75, 1, 'y', 12), blackKnob, x, BOT-.4, x===6.6?-1:-.45, pg, false)); }

  // Paper reminder at the right of the logo strip.
  if(opts.rags!==false){
    const paper=kit.canvas(128,128,(ctx)=>{
      ctx.fillStyle='#f4e68d';ctx.fillRect(0,0,128,128);ctx.fillStyle='#edde75';ctx.fillRect(0,0,128,25);
      ctx.strokeStyle='#736944';ctx.lineWidth=2;
      for(let j=0;j<3;j++)for(let i=0;i<2;i++){
        ctx.beginPath();for(let t=0;t<36;t++)ctx.lineTo(13+i*52+t,35+j*26+4*Math.sin(t*1.2+j)+2*Math.sin(t*.4));ctx.stroke();
      }
    });
    const note=kit.decal(paper,3.06,3.08);note.position.set(4.77,H/2-1.5-LH/2,.72);note.rotation.z=.055;
    note.userData.keep=true;parts.door.add(note);
  }
  /* ---- box of rags on top ---- */
  if(opts.rags !== false){ const rb = kit.group(g, -3.6, H/2+.56+5, -.4); rb.rotation.y = -1.62; parts.rags = rb;      // box standing on end, art turned 90 deg
    const face = (title)=>kit.canvas(512, 470, (c,w,h)=>{ c.fillStyle = '#f4f4f1'; c.fillRect(0,0,w,h); c.fillStyle = red; c.fillRect(0, h*.16, w, h*.56); c.fillStyle = '#243a8c'; c.fillRect(0, h*.78, w, h*.22);
      c.fillStyle = '#243a8c'; c.font = '800 44px Barlow, Arial, sans-serif'; c.textAlign = 'center'; c.fillText('PROFESSIONAL', w/2, h*.12);
      c.save(); c.translate(w/2, h*.5); c.rotate(-.07); c.fillStyle = '#fff'; c.font = 'italic 800 86px Arial, sans-serif'; c.fillText('WHITE', 0, -22); c.font = 'italic 900 128px Arial, sans-serif'; c.fillText('RAGS', 0, 88); c.restore();
      c.fillStyle = '#fff'; c.font = '700 34px Barlow, Arial, sans-serif'; c.fillText(title, w/2, h*.92); });
    const upright = src=>kit.canvas(src.height, src.width, (c,w,h)=>{ c.translate(w, 0); c.rotate(Math.PI/2); c.drawImage(src, 0, 0); });
    const torn = kit.canvas(470, 512, (c,w,h)=>{ c.drawImage(upright(face('MADE IN USA')), 0, 0);                   // torn-open dispenser hole with a rag showing
      c.fillStyle = '#0b0b0d'; c.beginPath(); c.moveTo(110,100); c.lineTo(300,80); c.lineTo(330,140); c.lineTo(380,160); c.lineTo(372,300); c.lineTo(300,316); c.lineTo(262,276); c.lineTo(130,292); c.lineTo(96,200); c.closePath(); c.fill();
      c.strokeStyle = '#d9d4c8'; c.lineWidth = 8; c.lineJoin = 'round'; c.stroke();
      c.fillStyle = '#efefec'; c.beginPath(); c.moveTo(130,290); c.quadraticCurveTo(170,210,250,236); c.quadraticCurveTo(320,210,340,276); c.lineTo(300,314); c.closePath(); c.fill(); });
    const mat = c=>new T.MeshStandardMaterial({map:kit.tex(c), roughness:.8});
    const m1 = mat(upright(face('1000s OF USES'))), m2 = mat(upright(face('MADE IN USA'))), m3 = mat(torn), top = new T.MeshStandardMaterial({color:'#efefec', roughness:.85});
    const box = new T.Mesh(new T.BoxGeometry(8, 10, 7.8), [m3, m2, top, top, m1, m1]); box.castShadow = box.receiveShadow = true; rb.add(box);
    const fold=new T.PlaneGeometry(3.4,1.18,18,5);
    const fp=fold.attributes.position;
    for(let i=0;i<fp.count;i++){
      const x=fp.getX(i),v=fp.getY(i)+.59;
      fp.setZ(i,.15+.21*Math.sin(x*4.2)+.2*v);
      fp.setY(i,fp.getY(i)+.16*Math.sin(3*x+.36));
    }
    fold.computeVertexNormals();top.side=T.DoubleSide;
    mesh(fold,top,4.03,-.76,.18,rb).rotation.y=Math.PI/2;
    // water bottle beside it
    const bmat = new T.MeshPhysicalMaterial({color:'#dfeefa', roughness:.1, transparent:true, opacity:.5, clearcoat:1, depthWrite:false});
    mesh(kit.lathe([[0,0],[1.3,0],[1.33,.3],[1.29,.64],[1.18,.72],[1.31,.85],[1.31,1.27],[1.18,1.37],[1.31,1.5],[1.31,2.26],[1.17,2.4],[1.3,2.56],[1.3,5.6],[1.2,6.4],[.62,7.4],[.56,7.6],[.58,8.1],[0,8.1]], 20), bmat, 5.6, H/2+.56, -.6, g).userData.keep = true;
    mesh(kit.cyl(.6,.55,'y',16), kit.plastic('#f2f2f2'), 5.6, H/2+.56+8.35, -.6, g).userData.keep = true;
    mesh(kit.cyl(1.34,2.2,'y',20), new T.MeshStandardMaterial({color:'#3b7fd0', roughness:.5}), 5.6, H/2+.56+4.2, -.6, g).userData.keep = true; }
  mergePart(g); if(parts.posts) mergePart(parts.posts);

  return {group, parts, drawScreen, dims:{w:W, h:H, d:D, bottom:BOT, top:BOT+H, centreY:CY, screen:[SW,SH]},
    notes:'Sizes scaled from refs/saw-3.jpg assuming a 24 in class touchscreen. drawScreen(row) redraws the cut list. See easyframe-cabinet.notes.md.'};
};

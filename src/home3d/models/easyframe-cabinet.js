/* EasyFrame touchscreen control cabinet, as installed at APS (refs/saw-3.jpg, saw-1.jpg).
   White powder-coated steel enclosure with an overhanging top cap, full door with a continuous hinge on the left,
   27 in touchscreen behind the door, EF EASYFRAME logo strip, two black wing-knob latches on the right, side
   clip, red mushroom stop button bottom-left, on a galvanized pipe post with aluminium-extrusion uprights and
   cable drops. Clear top.

   opts: {rags:true (anchor only), row:2 (selected row), screen:'jobs'|'cutlist'|'off', posts:true, floorY:0}
   Front faces +Z. Origin on the floor under the cabinet centre. Cabinet bottom is 47.2 in above the floor.
   See saw-line.notes.md. */
APS3D.models['easyframe-cabinet'] = function(T, kit, opts){
  opts = opts || {}; const M = kit.mat, mesh = kit.mesh, red = kit.red;
  const W = 26.5, H = 26.5, D = 9.5, BOT = 47.2, CY = BOT + H/2, fz = D/2;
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
  const whiteDoor = new T.MeshPhysicalMaterial({color:'#f4f5f6', roughness:.5, metalness:.05, clearcoat:.16, clearcoatRoughness:.6});
  const blackKnob = kit.plastic('#141518', {roughness:.45});
  const zinc = new T.MeshStandardMaterial({color:'#d9dce0', roughness:.4, metalness:.34,emissive:0x414245});

  /* ---- enclosure ---- */
  mesh(kit.rbox(W, H, D, .5, .18), white, 0,0,0, g);
  mesh(kit.rbox(W+.72, .27, D+1.3, .2, .1), white, 0, H/2+.14, .31, g);                       // top cap with drip overhang
  mesh(kit.rbox(W+.72, .46, .12, .06, .04), white, 0, H/2-.1, fz+.91, g);                    // cap front lip
  [-1,1].forEach(s=>mesh(kit.rbox(.12, .46, D+1.3, .06, .04), white, s*(W/2+.3), H/2-.1, .31, g));
  parts.door = kit.group(g, 0, 0, fz);
  mesh(kit.rbox(W-.5, H-1.1, .7, .35, .16), whiteDoor, 0, -.3, .3, parts.door);              // door slab
  // continuous hinge down the left edge: knuckles
  mesh(kit.cyl(.069,24.09,'y',10),zinc,-W/2+.02,0,.44,parts.door);
  for(let i=0;i<23;i++){
    const y=(i-11)*1.045;
    mesh(kit.cyl(.16,1.017,'y',12),white,-W/2+.02,y,.44,parts.door);
    mesh(new T.BoxGeometry(.43,1.017,.095),white,-W/2+.19,y,i%2?.32:.56,parts.door);
  }


  // Door gasket, hinge leaves and recessed screw heads.
  for(const x of [-1,1]){
    mesh(new T.BoxGeometry(.072,H-1.25,.08),M.slot,x*(W/2-.23),-.3,.14,parts.door);
    for(const y of [-H/2+1.3,H/2-1.84]){
      mesh(kit.cyl(.132,.064,'z',12),zinc,x*(W/2-1.04),y,.667,parts.door);
      mesh(new T.BoxGeometry(.155,.026,.008),blackKnob,x*(W/2-1.04),y,.703,parts.door);
    }
  }
  // Draw the wide, open E and chevron A directly, independent of browser fonts.
  const LW=20.65,LH=4.59;
  const logoC=kit.canvas(2120,504,(c,w,h)=>{
    const ink='#1e2024',scarlet=opts.screen==='cutlist'?red:'#a52227';
    function line(points,color,width){
      c.strokeStyle=color;c.lineWidth=width;c.beginPath();
      points.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.stroke();
    }
    c.strokeStyle=scarlet;c.lineWidth=15;c.strokeRect(10,10,484,484);
    line([[73,231],[232,129]],scarlet,31);
    line([[103,210],[137,361],[232,361]],scarlet,32);
    line([[116,267],[223,267]],scarlet,31);
    line([[266,380],[266,126],[410,215]],ink,33);
    line([[267,267],[383,267]],ink,30);
    const glyphs={
      E:[[[0,0],[137,0]],[[122,49],[8,49],[8,98],[137,98]]],
      A:[[[1,109],[61,0],[80,0],[139,109]]],
      S:[[[133,18],[120,0],[15,0],[4,14],[4,36],[18,49],[119,49],[132,62],[132,85],[120,98],[14,98],[1,81]]],
      Y:[[[0,-8],[68,54],[137,-8]],[[68,54],[68,110]]],
      F:[[[9,110],[9,0],[138,0]],[[9,50],[124,50]]],
      R:[[[9,110],[9,0],[118,0],[132,14],[132,39],[119,52],[8,52]],[[82,52],[137,105]]],
      M:[[[8,110],[8,0],[21,0],[70,81],[120,0],[132,0],[132,110]]]
    };
    [...'EASYFRAME'].forEach((ch,i)=>{
      c.save();c.translate(604+i*170,171);c.scale(1,1.04);
      glyphs[ch].forEach(p=>line(p,i<4?scarlet:ink,26));c.restore();
    });
    c.textAlign='center';c.fillStyle=ink;c.font='600 42px Arial';
    c.fillText('AUTOMATED MARKING SYSTEM',1354,367);
    for(const x of [604,1718])c.fillRect(x,349,378,6);
  });
  const logo=kit.decal(logoC,LW,LH,{roughness:.5});
  logo.position.set(-.81,9.68,.67);logo.userData.keep=true;parts.door.add(logo);parts.logo=logo;

  /* ---- screen ---- */
  const SW = 23.4, SH = 13.2, SY = H/2 - 7.3 - SH/2, SX = .4;
  mesh(kit.rbox(SW+.33, SH+.4, .3, .12, .06), M.slot, SX, SY, .62, parts.door, false);          // thin black bezel, flush in the door
  const sc = document.createElement('canvas'); sc.width = 1280; sc.height = 800; const ctx = sc.getContext('2d'); const scrTex = kit.tex(sc);
  const scrMat = new T.MeshPhysicalMaterial({map:scrTex, emissiveMap:scrTex, emissive:0xffffff, emissiveIntensity:.61, roughness:.1, metalness:0, clearcoat:.45, clearcoatRoughness:.12});
  parts.screen = mesh(new T.PlaneGeometry(SW, SH), scrMat, SX, SY, .79, parts.door, false, false); parts.screen.userData.keep = true;
  // Default job-selection screen in 142451. Keep explicit cutlist mode available.
  function jobs(row){
    const c=ctx;
    function rect(x,y,w,h,col,r=0){
      c.fillStyle=col;c.beginPath();c.roundRect(x,y,w,h,r);c.fill();
    }
    function txt(t,x,y,size,col='#263342',align='left'){
      c.textAlign=align;c.font=size+'px "Segoe UI",Arial';c.fillStyle=col;c.fillText(t,x,y);
    }
    const sky=c.createLinearGradient(0,0,0,665);
    sky.addColorStop(0,'#77a4ed');sky.addColorStop(1,'#abcaff');rect(0,0,1280,800,sky);
    rect(0,0,1280,17,'#dae5f5');txt('EasyFrame',6,8,10);txt('_      O      X',1194,8,12);
    txt('Select a job',640,251,13,'#778da9','center');
    txt('Name                    Date                          Progress                  Status',640,298,12,'#42576d','center');
    for(let i=0;i<3;i++){
      const y=316+i*58;
      rect(0,y,1218,56,i===row%3?'#f2f6ff':'#d4e2ff');
      rect(0,y,68,56,'#232c3a');txt(String.fromCodePoint(0x25a3),32,y+26,17,'white','center');
      txt('Job  0'+(i+1)+'      Panel   '+(i+1),84,y+17,14);
      txt('2 x 6      -      12/15/2026',84,y+37,12,'#67798b');
      rect(449,y+21,191,14,'#b32939');rect(449,y+21,187-i*7,14,'#17268c');
      txt([98,94,91][i]+'%',544,y+28,10,'white','center');
      c.strokeStyle='#596679';c.lineWidth=2;c.beginPath();c.arc(1057,y+23,9,0,2*Math.PI);c.moveTo(1064,y+30);c.lineTo(1078,y+43);c.stroke();
      c.beginPath();c.moveTo(1135,y+29);c.lineTo(1140,y+34);c.lineTo(1151,y+21);c.stroke();
    }
    rect(1219,316,61,85,'#95a7be');
    rect(0,617,1280,50,'#e7eef8');
    txt('Ready     -     Select a job',86,645,13);txt('Machine           Home             Info',451,645,13);
    txt('App. Version: 6/23/2021',967,645,13);
    rect(0,665,1280,24,'#142031');txt('Machine Ready                           Manual          Home               INFEED AND FEED RATE',175,677,12,'#f6db59');
    rect(0,689,1280,84,'#e0eaf8');
    [0x25b6,0x25a0,0x21b6,0x21b7,0x2302,0x25a4,0x2699,0x25c0,0x25cf,0x2197,0x2193,0x2605,0x25a1,0x25a3].forEach((code,i)=>{
      const v=String.fromCodePoint(code);
      const x=i*65+(i>4?106:0)+(i>5?46:0);
      rect(x,694,60,71,'#8e9fb6',11);rect(x+2,696,56,67,['#40a241','#e98931'][i]||'#f8fbff',10);
      txt(v,x+30,733,23,'#283545','center');
    });
    rect(0,773,1280,27,'#192335');rect(27,774,202,25,'#edf1f6');txt('Search',50,786,12);
    for(let i=0;i<7;i++)rect(245+29*i,780,14,14,['#71b9fa','#ebbc47','#bad3f5','#fcfdff'][i%4],3);
    for(let i=0;i<5;i++)rect(1026+17*i,784,6,6,i===0?'#dca133':'#bbbfc6',2);
    txt('2:24 PM    12/15/2026',1144,787,11,'#fff');
    scrTex.needsUpdate=true;
  }
  // light Windows-style EasyFrame window: title bar, thin toolbar, cut-list table with one red (current) row, taskbar
  const ROWS = [['3E-1','2x6','92 5/8"','14','Stud'],['3E-1','2x6','30 3/8"','6','Cripple'],['3E-1','2x6','30 3/8"','6','Cripple'],['3E-1','2x6','36 1/8"','4','Sill'],['3E-2','2x6','92 5/8"','18','Stud'],
    ['3E-2','2x6','82 1/2"','2','King'],['3E-2','2x6','144"','3','Plate'],['3E-3','2x6','92 5/8"','11','Stud'],['3E-3','2x10','38 1/2"','2','Header'],['3E-3','2x6','27 1/4"','4','Cripple'],['3E-4','2x6','92 5/8"','16','Stud']];
  function drawScreen(row){ const c = ctx, w = 1280, h = 800; row = Math.abs(Math.trunc(Number(row)||0)); c.textAlign = 'left'; c.textBaseline = 'middle';
    if(opts.screen === 'off'){ c.fillStyle = '#0d0f13'; c.fillRect(0,0,w,h); scrTex.needsUpdate = true; return; }
    if(opts.screen!=='cutlist')return jobs(row);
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
    for(let i=0;i<7;i++){ c.fillStyle = ['#1f6fd1','#f2b600','#3b82f6','#16a34a','#6b7280',red,'#0ea5e9'][i]; c.fillRect(w/2-150+i*44,h-35,24,24); }
    c.fillStyle = '#333'; c.font = F(400,15); c.textAlign = 'right'; c.fillText('7:42 AM', w-16, h-30); c.fillText('12/15/2026', w-16, h-13); c.textAlign = 'left';
    scrTex.needsUpdate = true; }
  drawScreen(opts.row == null ? 2 : opts.row);

  /* ---- latches (black wing knobs), side handle, stop button ---- */
  function knob(x,y){
    const k=kit.group(parts.door,x,y,.66);
    mesh(kit.cyl(.68,.27,'z',22),blackKnob,0,0,.14,k);
    mesh(kit.cyl(.52,.52,'z',20,.44),blackKnob,0,0,.46,k);
    // 164745. Flat mounting ears and a bowed grip with two exposed screw heads.
    mesh(kit.rbox(.62,2.18,.24,.21,.064),blackKnob,0,0,.672,k);
    mesh(kit.tube([[0,-.67,.77],[0,-.5,.91],[0,-.22,1.04],[0,.22,1.04],[0,.5,.91],[0,.67,.77]],
      .17,{segments:13,radial:10}),blackKnob,0,0,0,k);
    for(const sy of [-.81,.81]){
      mesh(kit.cyl(.144,.065,'z',12),zinc,0,sy,.822,k);
      for(const a of [0,Math.PI/2])mesh(new T.BoxGeometry(.147,.027,.019),blackKnob,0,sy,.858,k).rotation.z=a+.21;
    }
    return k;
  }
  parts.latches=[knob(W/2-1.92,9.6),knob(W/2-1.92,-10.02)];
  // Side clip visible in 164711. The long white object is clipped paper.
  const hd=parts.handle=kit.group(g,W/2,5.34,.63);
  mesh(kit.cyl(.54,.28,'x',20),blackKnob,.13,0,0,hd);
  mesh(kit.rbox(.29,.82,.48,.13,.06),blackKnob,.28,-.59,0,hd);
  const sx=-W/2+4.93,sy=-H/2+2.14;
  mesh(kit.cyl(.74,.37,'z',22),blackKnob,sx,sy,.84,parts.door);
  parts.stop=mesh(kit.lathe([[0,0],[.48,0],[.48,.32],[.79,.43],[.83,.61],[.79,.85],[.68,.92],[.58,.92],[.56,.86],[0,.86]],28).rotateX(Math.PI/2),kit.paint('#bf1827',{roughness:.36}),sx,sy,1,parts.door);parts.stop.userData.keep=true;

  // Rear support and power distribution. Coordinates relative to enclosure axis.
  if(opts.posts!==false){
    const pg=parts.posts=kit.group(group,0,0,-7.6);
    const steel=kit.paint('#494b50'),alu=new T.MeshStandardMaterial({color:'#d5d6d8',metalness:.31,roughness:.46,emissive:0x4b4c4e});
    const add=(geo,m,x,y,z)=>mesh(geo,m,x,y,z,pg);
    const box=(w,h,d,x,y,z,m=steel)=>add(new T.BoxGeometry(w,h,d),m,x,y,z);
    const pipe=(r,l,x,y,z,m=zinc,n=14)=>add(kit.cyl(r,l,'y',n),m,x,y,z);
    const wire=(pts,r=.15,m=M.rubber,n=28)=>add(kit.tube(pts,r,{segments:n,radial:7}),m,0,0,0);
    // Two rails extend up the enclosure back. The third is under the left gland.
    for(const [x,z,end] of [[-6.54,1.98,BOT+H-.9],[-4.47,-1.5,BOT],[7.92,1.98,BOT+H-.9]]){
      const height=end-.52;
      box(1.5,height,1.5,x,end-height/2,z,alu);
      for(const sign of [-1,1]){
        box(.19,height,.03,x,end-height/2,z+sign*.756,steel);
        box(.03,height,.19,x+sign*.756,end-height/2,z,steel);
        for(const a of [-.43,.43])box(.055,height,.048,x+a,end-height/2,z+sign*.758,zinc);
      }
      box(2.61,.26,2.24,x,.39,z,zinc);
      for(const dx of [-1,1])pipe(.211,.17,x+dx,.6,z,zinc,6);
    }
    for(const y of [BOT+2.65,BOT+24.01]){
      box(18,1.48,.26,.66,y,2.77,zinc);
      for(const x of [-7.97,-5.25,6.55,9.22])add(kit.cyl(.23,.23,'z',6),zinc,x,y,2.55);
    }
    box(15.8,.34,9.8,.69,BOT-.21,2.69,steel);
    pipe(1.01,BOT-1,.95,BOT/2,-.48);
    for(const y of [.86,BOT-.54]){
      pipe(1.45,.47,.95,y,-.48);
      pipe(1.16,1.18,.95,y,-.48);
      for(const sign of [-1,1])pipe(.19,.59,.95+sign*1.28,y,-.48,zinc,6);
    }
    // Flat strap stand with two front swivels.
    for(const z of [-5.6,5.1])box(16.2,.26,1.3,.7,.13,z);
    for(const x of [-6.7,8.1,-4.47,.95])box(1.32,.26,9.4,x,.13,-.25);
    for(const x of [-6.7,8.1]){
      add(kit.lathe([[0,0],[1.46,0],[1.5,.16],[1.34,.24],[.55,.45],[0,.45]],18),steel,x,0,5.1);
      pipe(.23,1.53,x,.88,5.1);pipe(.47,.33,x,.61,5.1,zinc,6);
    }
    for(const x of [-6.54,7.92]){
      box(1.43,1.43,7.6,x,14.62,-1.82,alu);
      box(1.43,14.41,1.43,x,7.45,-5.62,alu);
      for(const z of [-5.45,1.84])add(kit.cyl(.23,.19,'x',6),zinc,x+.78,14.62,z);
    }
    // Vertical strip facing right, with pilot switch and occupied upper socket.
    add(kit.rbox(1.49,8.62,2.03,.15,.06),zinc,9.47,44.53,2.03);
    for(let i=0;i<4;i++){
      const y=47.78-i*1.62;
      box(.23,1.37,1.44,10.29,y,2.03,blackKnob);
      for(const dz of [-.29,.29])box(.03,.36,.071,10.412,y-.23,2.03+dz,M.slot);
      add(kit.cyl(.11,.028,'x',8),zinc,10.416,y+.31,2.03);
    }
    box(.21,1.12,.91,10.31,41.48,2.03,blackKnob);
    const lens=new T.MeshPhysicalMaterial({color:0xe7e5df,transparent:true,opacity:.43,roughness:.24});
    add(kit.rbox(.46,1.4,1.06,.09,.044),lens,10.51,41.48,2.03);
    box(.25,.68,.44,10.37,41.48,2.03,new T.MeshBasicMaterial({color:0xff544c}));
    add(kit.cyl(.7,1.9,'x',16),blackKnob,11.31,47.78,2.03);
    for(let i=0;i<30;i++){
      const a=i*Math.PI/15;
      add(kit.cyl(.037,1.59,'x',5),blackKnob,11.38,47.78+.697*Math.cos(a),2.03+.697*Math.sin(a));
    }
    add(kit.cyl(.53,.09,'x',18),steel,12.29,47.78,2.03);
    for(let i=0;i<5;i++)add(kit.cyl(.39-.042*i,.14,'x',10),zinc,12.31+i*.146,47.78,2.03);
    pipe(.29,.46,9.44,40.06,2.03,blackKnob);
    for(const y of [39.9,40.01,40.12])pipe(.318,.056,9.44,y,2.03,steel);
    // Two straps hold the open sleeve on the back.
    add(kit.lathe([[.72,0],[.87,0],[.87,8],[.72,8],[.72,0]],20),kit.paint('#85372a'),11.43,52.14,1.89);
    for(const y of [53.63,58.48]){
      box(4.24,.49,.31,10.04,y,1.04);
      pipe(.98,.44,11.43,y,1.89,steel);
      add(kit.cyl(.22,.2,'z',6),zinc,9.57,y,.79);
    }
    for(const x of [-8.69,-5.31,6.55]){
      pipe(.77,.5,x,BOT-.25,4.13,zinc,6);
      for(let i=0;i<4;i++)pipe(.59-.053*i,.19,x,BOT-.56-.21*i,4.13,blackKnob);
    }
    wire([[-8.69,BOT-.63,4.13],[-8.2,36,1],[-7.52,19,.42],[-5.5,15,-2],[6,13,-3],[7,9,-4],[-1.64,12,-4]],.21);
    wire([[-5.31,BOT-.63,4.13],[-5.59,39,.58],[-4.88,26,-.4],[-4.1,6,-1.54],[.1,6,-3.7]],.33,steel);
    pipe(.57,1.22,6.55,BOT-1.5,4.13,zinc,6);
    wire([[6.55,45.18,4.13],[6.55,43.98,3.89],[6.63,42.57,3.15],[6.72,40.95,2.89],[7,35,2.53],[7.12,30,2.18],[8,21,-1],[8.04,14.63,-4.29]],.27,steel);
    for(let i=0;i<8;i++)pipe(.31,.083,6.55,45.15-i*.116,4.13-i*.022,blackKnob);
    for(const x of [-6.54,7.92])box(1.68,.31,2.51,x,.31,1.98,zinc);
    wire([[12.9,47.78,2.03],[13.38,47.71,2.04],[13.81,47.4,2.04],[14.1,46.78,2.04],[14.19,45.78,2.01]],.21,M.rubber,16);
    wire([[14.19,45.78,2.01],[14.28,39,1.75],[12,22,-6.24],[7,16,-5.1],[7.42,25,-4.41],[9.41,40.47,1.98]],.21,M.rubber,52);
    for(let i=0;i<3;i++){
      const pts=[];
      for(let j=0;j<=20;j++){
        const a=j*Math.PI/10;
        const high=i===2;
        pts.push([8.04+1.96*Math.sin(a)+(1-Math.cos(a))*(i-.93),14.63+(high?1.42:-2-i)*(1-Math.cos(a)),-4.68+.21*i+.21*Math.sin(2*a)]);
      }
      wire(pts,.123);
    }
    box(1.79,.33,1.93,7.92,14.61,-5.51,blackKnob);
    wire([[8.04,14.63,-4.29],[9.23,15.14,-4.07],[9.24,21.35,-4.34],[9.21,36.38,-5.08],[9.45,40.42,2.19]],.12);
    wire([[8.04,14.63,-4.44],[6.61,13.2,-4.29],[4.88,8,-4.28],[-1.64,12.39,-4.07]],.17);
    // UPS, with receptacles on the top behind the low cross frame.
    box(7.73,.25,4.8,-2.4,6.15,-4.79,zinc);
    for(const x of [-5.92,.93]){
      box(.25,5.92,.68,x,3.21,-4.65);
      pipe(.2,.22,x,6.39,-2.61,zinc,6);
    }
    add(kit.rbox(7.45,5.32,4.03,.22,.07),blackKnob,-2.4,8.94,-4.92);
    box(7.25,.12,3.85,-2.4,11.63,-4.92,steel);
    for(let i=0;i<4;i++)for(const dz of [-.82,.82]){
      const x=-5.09+1.66*i;
      box(1.28,.09,1.25,x,11.74,-4.92+dz,blackKnob);
      for(const dx of [-.25,.25])box(.085,.03,.38,x+dx,11.79,-4.92+dz,zinc);
    }
    pipe(.51,.79,-1.64,12.15,-4.08,blackKnob);
  }

  // Keep the legacy attachment point, with no consumables or paper in this scene.
  if(opts.rags!==false)parts.rags=kit.group(g,-3.6,H/2+5.56,-.4);
  mergePart(g); if(parts.posts) mergePart(parts.posts);

  return {group, parts, drawScreen, dims:{w:W, h:H, d:D, bottom:BOT, top:BOT+H, centreY:CY, screen:[SW,SH]},
    notes:'Sizes scaled from refs/saw-3.jpg assuming a 27 in class touchscreen. drawScreen(row) redraws the active job or cut list. See saw-line.notes.md.'};
};

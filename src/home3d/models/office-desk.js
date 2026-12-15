/* Office desk: a 60 x 30 in office desk with a 27 in monitor, keyboard and mouse.

   opts:
     screen   a canvas to show on the monitor (16:9), 'off' for a dark screen, or leave out for the built-in
              design-software screen (a wall panel elevation)
     title    title-bar text of the built-in screen (default 'Vertex BD · 3E-1 · 12\'-0"')
     glow     screen brightness 0..1 (default .9)
     desk     false = monitor, keyboard and mouse only (they then sit on the floor plane)
   parts: desk, monitor (whole monitor), screen (the picture plane), keyboard, mouse.
   setScreen(canvas) swaps the picture. Sizes: desk top 60 x 30 x 1 at 29 in high (BIFMA standard desk height);
   monitor 27 in 16:9 (active area 23.5 x 13.2, body 24.1 x 14.3), top edge about 19 in above the desk. */
APS3D.deps = APS3D.deps || {}; APS3D.deps['office-desk'] = ['wall-panel'];      // load these model files before this one
// viewer.html loads only one model file, so in the viewer (window.__v) fetch the deps first. A real page loads the files in order and skips this.
(function(){ const cs = document.currentScript, deps = APS3D.deps['office-desk'].filter(n=>!APS3D.models[n]); if(!window.__v || !deps.length || !cs || !cs.onload) return; const orig = cs.onload; cs.onload = null; let i = 0;
  (function next(){ if(i >= deps.length){ orig.call(cs); return; } const s = document.createElement('script'); s.src = cs.src.replace(/[^\/]+$/, deps[i++]+'.js'); s.onload = next; s.onerror = next; document.head.appendChild(s); })(); })();
APS3D.models['office-desk'] = function(T, kit, opts){
  opts = opts || {}; const group = new T.Group(), parts = {}; const DH = opts.desk === false ? 0 : 29;
  // ---- desk: laminate top with a dark edge band, black steel C-legs with levelling feet, back stretcher
  if(opts.desk !== false){ parts.desk = new T.Group(); group.add(parts.desk);
    const lam = kit.canvas(512,256,(g,w,h)=>{ g.fillStyle = '#dcc7a4'; g.fillRect(0,0,w,h); for(let i=0;i<90;i++){ g.strokeStyle = 'rgba(140,105,62,'+(.05+kit.rnd()*.08)+')'; g.lineWidth = 1+kit.rnd()*2; const y = kit.rnd()*h; g.beginPath(); g.moveTo(0,y); g.bezierCurveTo(w*.3,y+kit.rnd()*8-4,w*.7,y+kit.rnd()*8-4,w,y+kit.rnd()*6-3); g.stroke(); } for(let i=0;i<2600;i++){ g.fillStyle = kit.rnd()>.5?'rgba(255,255,255,.10)':'rgba(120,124,134,.05)'; g.fillRect(kit.rnd()*w, kit.rnd()*h, 1+kit.rnd()*3, 1); } });
    const lt = kit.tex(lam); lt.wrapS = lt.wrapT = T.RepeatWrapping; lt.repeat.set(.03,.03);
    const top = kit.mesh(kit.extrude(kit.rshape(60, 30, .9), 1, {bevel:.08}).rotateX(-Math.PI/2), [new T.MeshPhysicalMaterial({map:lt, roughness:.5, clearcoat:.15, clearcoatRoughness:.6}), kit.plastic('#b99d76',{roughness:.5})], 0, DH-.5, 0, parts.desk);
    const steel = kit.mat.char;
    [-25.5, 25.5].forEach(x=>{ kit.mesh(kit.rbox(2.6, 1.3, 27, .3), steel, x, .95, 0, parts.desk);                // foot
      kit.mesh(kit.rbox(2.6, DH-3.2, 1.6, .25), steel, x, (DH-1.6)/2+.3, -9, parts.desk);                          // column, set back
      kit.mesh(kit.rbox(2.6, 1.2, 24, .25), steel, x, DH-1.6, -1, parts.desk);                                     // arm under the top
      [-12.2, 12.2].forEach(z=>kit.mesh(kit.cyl(.7, .35, 'y', 16), kit.mat.rubber, x, .17, z, parts.desk)); });
    kit.mesh(kit.rbox(51, 3.4, .9, .2), steel, 0, DH-7, -9, parts.desk);                                            // stretcher
    kit.mesh(kit.rbox(51, 9, .5, .15), kit.paint('#c9ccd2',{roughness:.6, clearcoat:.1}), 0, DH-15.5, -9.4, parts.desk); } // modesty panel
  // ---- monitor
  const mon = parts.monitor = kit.group(group, 0, DH, -6);
  kit.mesh(kit.extrude(kit.rshape(10.5, 7.6, 1.1), .32, {bevel:.06}).rotateX(-Math.PI/2), kit.mat.alu, 0, .16, -.6, mon);            // base plate
  const neck = kit.mesh(kit.extrude(kit.rshape(2.3, 11.2, .5), .55, {bevel:.08}), kit.mat.alu, 0, 5.9, -2.1, mon); neck.rotation.x = -.14;
  kit.mesh(kit.rbox(3.4, 3.4, 1.1, .3), kit.mat.plasticBlack, 0, 10.6, -1.75, mon);                                                 // pivot block
  const head = kit.group(mon, 0, 11.6, -.6); head.rotation.x = -.045;                                                               // slight tilt back
  kit.mesh(kit.rbox(24.1, 14.3, .42, .22, .1), kit.mat.plasticBlack, 0, 0, 0, head);                                                // thin body
  kit.mesh(kit.rbox(17, 9.2, 1.2, .9, .3), kit.mat.plasticBlack, 0, -.6, -.65, head);                                               // bulge behind
  kit.mesh(kit.rbox(23.9, .62, .06, .1, .02), kit.mat.char, 0, -6.84, .2, head, false);                                             // chin
  parts.screenBezel = kit.mesh(new T.PlaneGeometry(23.74, 13.4), kit.mat.screenOff, 0, .16, .215, head, false);
  const scrMat = new T.MeshStandardMaterial({color:'#000000', roughness:.35, metalness:0, emissive:new T.Color(0xffffff), emissiveIntensity:opts.glow==null ? .9 : opts.glow});
  parts.screen = kit.mesh(new T.PlaneGeometry(23.5, 13.22), scrMat, 0, .18, .222, head, false, false);
  const sheen = kit.canvas(256,144,(g,w,h)=>{ const lg = g.createLinearGradient(0,0,w,h); lg.addColorStop(0,'rgba(255,255,255,.24)'); lg.addColorStop(.3,'rgba(255,255,255,.06)'); lg.addColorStop(.31,'rgba(255,255,255,.015)'); lg.addColorStop(.6,'rgba(255,255,255,0)'); lg.addColorStop(1,'rgba(255,255,255,0)'); g.fillStyle = lg; g.fillRect(0,0,w,h); });
  const sh = kit.decal(sheen, 23.5, 13.22, {roughness:.1}); sh.position.set(0, .18, .23); head.add(sh);
  kit.mesh(kit.cyl(.09, .04, 'z', 12), new T.MeshBasicMaterial({color:'#dfe6ee'}), 11.2, -6.84, .24, head, false, false);            // power light
  // power/video cable: out of the back of the monitor, down behind the stand and off the back edge of the desk
  parts.cable = kit.mesh(kit.tube([[2.2,10.4,-2.0],[2.6,7,-3.4],[2.4,2.2,-4.6],[2.0,.35,-5.6],[1.2,.22,-7.2],[.6,.2,-8.6],[.5,-.6,-9.3],[.5,-6,-9.5]], .13, {segments:40, radial:8}), kit.mat.rubber, 0,0,0, mon);
  function demo(){ return kit.canvas(1600, 900, (g,w,h)=>{ g.fillStyle = '#fbfbfc'; g.fillRect(0,0,w,h); g.fillStyle = '#2f3640'; g.fillRect(0,0,w,46); g.fillStyle = '#fff'; g.font = '700 24px "Barlow Condensed","Arial Narrow",Arial'; g.textBaseline = 'middle'; g.fillText(opts.title || 'Vertex BD · 3E-1 · 12\'-0"', 18, 24);
      g.fillStyle = '#dfe2e6'; g.fillRect(0,46,w,40); g.fillStyle = '#8f96a2'; for(let i=0;i<22;i++) g.fillRect(16+i*38, 54, 26, 24); g.fillStyle = '#dfe2e6'; g.fillRect(0,86,64,h-86-30); g.fillStyle = '#8f96a2'; for(let i=0;i<12;i++) g.fillRect(18, 104+i*44, 28, 28); g.fillStyle = '#dfe2e6'; g.fillRect(0,h-30,w,30);
      g.fillStyle = '#6a707c'; g.font = '500 17px Barlow,Arial'; g.fillText('3E-1   2x6   12\'-0" x 8\'-1 1/8"   SPF #2   1 opening', 80, h-14);
      // the panel elevation, from the real framing if it is loaded
      const F = APS3D.framing; const ox = 250, oy = 780, s = 7.2; g.lineWidth = 2; const P = F ? F.pieces(F.defaultSpec()) : [];
      P.forEach(p=>{ const x = ox + p.x0*s, y = oy - p.y1*s, ww = (p.x1-p.x0)*s, hh = (p.y1-p.y0)*s; g.fillStyle = p.red ? kit.red : '#ecd9ae'; g.strokeStyle = p.red ? '#7d1414' : '#3f4652'; g.fillRect(x,y,ww,hh); g.strokeRect(x,y,ww,hh); });
      g.strokeStyle = '#8a909c'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(ox, oy+34); g.lineTo(ox+144*s, oy+34); g.moveTo(ox, oy+24); g.lineTo(ox, oy+44); g.moveTo(ox+144*s, oy+24); g.lineTo(ox+144*s, oy+44); g.stroke(); g.fillStyle = '#57606e'; g.textAlign = 'center'; g.font = '600 20px Barlow,Arial'; g.fillText('12\'-0"', ox+72*s, oy+52); g.textAlign = 'left'; }); }
  function setScreen(c){ if(c === 'off' || !c){ scrMat.emissiveMap = null; scrMat.color.set('#0e1014'); scrMat.emissive.set(0x000000); scrMat.needsUpdate = true; return; }
    const t = kit.tex(c); t.anisotropy = 16; scrMat.emissiveMap = t; scrMat.color.set('#000000'); scrMat.emissive.set(0xffffff); scrMat.needsUpdate = true; }
  setScreen(opts.screen === 'off' ? 'off' : (opts.screen || demo()));
  // ---- keyboard and mouse
  const kb=parts.keyboard=kit.group(group,-2,DH,7.5);
  const tray=kit.group(kb,0,.32,0);tray.rotation.x=.046;
  kit.mesh(kit.rbox(17.3,.38,5.1,.27,.096),kit.mat.alu,0,0,0,tray);
  kit.mesh(kit.rbox(17.01,.08,4.93,.17,.028),kit.mat.char,0,.197,0,tray);
  const rows=['Esc F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12 Del','~ 1 2 3 4 5 6 7 8 9 0 - = Back','Tab Q W E R T Y U I O P [ ] |','Caps A S D F G H J K L : " Enter','Shift Z X C V B N M , . / Shift','Ctrl Fn Alt Space Alt Ctrl < ^ v >'];
  const spans={Space:6,Shift:2.35,Caps:1.85,Enter:2.15,Tab:1.6,Back:2};
  const legends=[],caps=[],ivory=kit.plastic('#eef0f3',{roughness:.54});
  rows.forEach((row,i)=>{
    const keys=row.split(' '),pitch=16.78/keys.reduce((v,k)=>v+(spans[k]||1),0);
    let x=-8.39;
    keys.forEach(key=>{
      const w=pitch*(spans[key]||1),z=(i-2.5)*.81;
      caps.push(new T.Matrix4().makeScale(w-.068,1,1).setPosition(x+w/2,.358,z));
      legends.push([key,x+w/2,z]);x+=w;
    });
  });
  const keys=new T.InstancedMesh(new T.ExtrudeGeometry(kit.rshape(.88,.617,.055),{depth:.115,bevelThickness:.06,bevelSize:.06,bevelSegments:1,curveSegments:2}).translate(0,0,-.0575).rotateX(-Math.PI/2),ivory,caps.length);
  caps.forEach((mat,i)=>keys.setMatrixAt(i,mat));keys.castShadow=true;tray.add(keys);
  const face=kit.canvas(2048,600,(ctx,w,h)=>{
    ctx.fillStyle='#323942';ctx.textAlign='center';ctx.textBaseline='middle';
    for(const [key,x,z] of legends)if(key!=='Space'){
      ctx.font=key.length>1?'600 24px Arial':'600 34px Arial';
      ctx.fillText(key,w*(.5+x/16.78),h*(.5+z/4.86));
    }
  });
  const ink=kit.decal(face,16.78,4.86);ink.rotation.x=-Math.PI/2;ink.position.y=.482;tray.add(ink);
  const ms = parts.mouse = kit.group(group, 13.5, DH, 8); const mg = new T.SphereGeometry(1, 28, 16); mg.scale(1.2, .72, 2.1); mg.translate(0, .15, 0); const mp = mg.attributes.position; for(let i=0;i<mp.count;i++){ if(mp.getY(i) < 0) mp.setY(i, 0); } mg.computeVertexNormals();
  kit.mesh(mg, kit.plastic('#eceef1', {roughness:.35}), 0, 0, 0, ms); kit.mesh(kit.cyl(.16, .5, 'x', 12), kit.mat.plasticGrey, 0, .78, -.95, ms, false); kit.mesh(kit.rbox(9.5, .08, 8, .4, .03), kit.plastic('#2c2e34',{roughness:.8}), 0, .04, .2, ms);
  kit.mesh(kit.tube([[0,.877,-.3],[0,.755,-1.11],[0,.494,-1.84],[0,.205,-2.08]],.022,{segments:14,radial:5}),kit.mat.char,0,0,0,ms);
  kit.mesh(kit.cyl(.29,.225,'x',18),kit.mat.rubber,0,.701,-.93,ms);
  if(parts.desk){
    const tray=kit.group(parts.desk,0,DH-3,-12.7);
    kit.mesh(kit.rbox(30,.23,3.3,.09,.05),kit.mat.char,0,0,0,tray);
    for(const x of [-14.5,14.5])kit.mesh(new T.BoxGeometry(.26,2.05,3.15),kit.mat.char,x,1,0,tray);
    kit.mesh(kit.tube([[.5,-5.91,-9.5],[-1,-6.34,-9.47],[-3,-4,-8],[-6,-2.75,-6.8],[-12,-2.72,-6.61]],.125,{segments:24,radial:7}),kit.mat.rubber,0,0,0,mon);
  }
  return { group, parts, setScreen, dims:{desk:[60,30,29], monitor:[24.1,14.3], screen:[23.5,13.22], top:DH+19.2},
    notes:'Generic office furniture at standard sizes (no photo of the APS office exists). The built-in screen shows panel 3E-1 drawn from the same framing data as the 3D wall.' };
};

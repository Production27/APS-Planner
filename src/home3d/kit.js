/* APS3D kit: shared helpers for the TeamSync Home 3D models.
   Load order: three.min.js (0.160.0 UMD) -> kit.js -> models/<name>.js
   UNITS ARE INCHES. +Y up, model origin at the floor centre, front of the model faces +Z.

   window.APS3D = { models:{}, createKit(THREE) -> kit }

   kit API (all geometry helpers return THREE.BufferGeometry, centred unless noted)
     kit.rnd()                          seeded random 0..1 (same every run)
     kit.canvas(w,h,draw(ctx,w,h))      -> canvas
     kit.tex(canvas, srgb=true)         -> CanvasTexture
     kit.css(name, fallback)            read a CSS custom property from :root
     kit.red                            theme red as a css colour string (token --red)
     kit.rshape(w,h,r)                  rounded rectangle THREE.Shape centred on 0,0
     kit.rbox(w,h,d,r,bevel)            box with rounded edges all round
     kit.extrude(shape, depth, opts)    bevelled extrusion along +Z, centred in Z (opts.bevel default .06, 0 = none)
     kit.alongX(shape, len, opts)       profile (shape x = toward +Z, shape y = up) run along +X from x=0 to len
     kit.tube(points, radius, opts)     tube through [[x,y,z],...] or Vector3[]; opts {segments, radial, closed, tension}
     kit.lathe(profile, segments)       revolve [[r,y],...] round the Y axis
     kit.cyl(r, len, axis='y', seg=24, rTop)   cylinder along 'x' | 'y' | 'z'
     kit.mesh(geo, mat, x,y,z, parent, cast=true, receive=true)  -> Mesh added to parent
     kit.group(parent, x,y,z)           -> Group
     kit.label(text, opts)              flat text decal Mesh (PlaneGeometry in XY, facing +Z); opts {w,h,font,color,bg,align,px}
     kit.decal(canvas, w, h, opts)      any canvas as a decal plane; opts {emissive, roughness}
     kit.blob(parent, x,z, w,d, opacity) soft contact shadow on the floor
     kit.board(opts)                    lumber with grain + end grain: {size:'2x4'|'2x6'|[w,t], length, vOffset}
                                        runs along +X from x=0, centred on Y and Z; flat (wide face up)
     kit.paint(color, opts)             painted steel in any colour (MeshPhysicalMaterial); opts override props
     kit.plastic(color, opts)           moulded plastic
     kit.mat.<name>                     ready materials (shared, do not mutate; clone first):
        red black white grey leg steel galv alu chrome char guard rubber slot wall floor
        glass screenOff paper plasticBlack plasticGrey yellow woodSide woodEnd hose blade
     kit.textures.<name>()              canvases: wood end concrete blob blade rib
     kit.envMap(renderer)               studio reflection map (PMREM) -> texture for scene.environment
     kit.setupRenderer(canvas, opts)    WebGLRenderer: ACES, sRGB, soft shadows, pixel ratio capped at 2
     kit.lightRig(scene, opts)          hemisphere + key (upper left, soft shadows) + fill; opts {radius, center}
                                        -> {hemi,key,fill, fit(center, radius)}
     kit.studioFloor(scene, opts)       big neutral floor plane that receives shadows; opts {color, size, concrete}
     kit.ribbedWall(width, height)      -> Mesh of real ribbed white steel wall panel, base at y=0, facing +Z
*/
(function(){
'use strict';
const APS3D = window.APS3D = window.APS3D || {};
APS3D.models = APS3D.models || {};

APS3D.createKit = function(T){
  const kit = {};
  kit.rnd = (function(){ let s=7; return ()=>{ s=(s*16807)%2147483647; return (s-1)/2147483646; }; })();
  const rnd = kit.rnd;
  kit.css = (n,fb)=>{ const v=getComputedStyle(homeRoot).getPropertyValue(n).trim(); return v||fb; };
  kit.red = kit.css('--red');

  kit.canvas = (w,h,draw)=>{ const c=document.createElement('canvas'); c.width=w; c.height=h; draw(c.getContext('2d'),w,h); return c; };
  kit.tex = (c,srgb)=>{ const t=new T.CanvasTexture(c); if(srgb!==false) t.colorSpace=T.SRGBColorSpace; t.anisotropy=8; return t; };

  /* ---------- geometry ---------- */
  kit.rshape = (w,h,r)=>{ const s=new T.Shape(), x=-w/2, y=-h/2; r=Math.max(.001,Math.min(r,w/2,h/2));
    s.moveTo(x+r,y); s.lineTo(x+w-r,y); s.absarc(x+w-r,y+r,r,-Math.PI/2,0,false); s.lineTo(x+w,y+h-r); s.absarc(x+w-r,y+h-r,r,0,Math.PI/2,false);
    s.lineTo(x+r,y+h); s.absarc(x+r,y+h-r,r,Math.PI/2,Math.PI,false); s.lineTo(x,y+r); s.absarc(x+r,y+r,r,Math.PI,Math.PI*1.5,false); return s; };
  kit.rbox = (w,h,d,r,b)=>{ r=r==null?.25:r; b=b==null?Math.min(r,.25):b; b=Math.min(b,w/2-.01,h/2-.01,d/2-.01);
    const g=new T.ExtrudeGeometry(kit.rshape(w-2*b,h-2*b,Math.max(r-b,.01)),{depth:d-2*b,bevelEnabled:true,bevelSize:b,bevelThickness:b,bevelSegments:1,curveSegments:3}); g.center(); return g; };
  kit.extrude = (shape,depth,opts)=>{ opts=opts||{}; const b=opts.bevel==null?.06:opts.bevel;
    const g=new T.ExtrudeGeometry(shape,{depth:depth-2*b,bevelEnabled:b>0,bevelSize:b,bevelThickness:b,bevelSegments:opts.bevelSegments||2,curveSegments:opts.curveSegments||12}); g.translate(0,0,-(depth-2*b)/2); return g; };
  kit.alongX = (shape,len,opts)=>{ const g=new T.ExtrudeGeometry(shape,Object.assign({depth:len,bevelEnabled:false,curveSegments:6},opts||{})); g.rotateY(Math.PI/2); return g; };
  kit.tube = (pts,radius,opts)=>{ opts=opts||{}; const v=pts.map(p=>p.isVector3?p:new T.Vector3(p[0],p[1],p[2]));
    const c=new T.CatmullRomCurve3(v,!!opts.closed,'catmullrom',opts.tension==null?.5:opts.tension); return new T.TubeGeometry(c,opts.segments||48,radius,opts.radial||14,!!opts.closed); };
  kit.lathe = (profile,seg)=>new T.LatheGeometry(profile.map(p=>new T.Vector2(p[0],p[1])),seg||32);
  kit.cyl = (r,len,axis,seg,rTop)=>{ const g=new T.CylinderGeometry(rTop==null?r:rTop,r,len,seg||24); if(axis==='x') g.rotateZ(Math.PI/2); else if(axis==='z') g.rotateX(Math.PI/2); return g; };
  kit.mesh = (g,m,x,y,z,parent,cast,recv)=>{ const o=new T.Mesh(g,m); o.position.set(x||0,y||0,z||0); o.castShadow=cast!==false; o.receiveShadow=recv!==false; if(parent) parent.add(o); return o; };
  kit.group = (parent,x,y,z)=>{ const g=new T.Group(); g.position.set(x||0,y||0,z||0); if(parent) parent.add(g); return g; };

  /* ---------- texture canvases ---------- */
  const canvas=kit.canvas, tex=kit.tex;
  kit.textures = {
    wood(){ return canvas(256,1024,(g,w,h)=>{ // grain runs down the canvas (the length of the board)
      const base=g.createLinearGradient(0,0,w,0); base.addColorStop(0,'#e6cfa2'); base.addColorStop(.35,'#efdbb3'); base.addColorStop(.7,'#e9d2a6'); base.addColorStop(1,'#e2c897'); g.fillStyle=base; g.fillRect(0,0,w,h);
      for(let i=0;i<70;i++){ const x=rnd()*w, a=.05+rnd()*.13, wob=4+rnd()*14, ph=rnd()*6; g.strokeStyle=`rgba(${150+rnd()*30|0},${105+rnd()*25|0},${55+rnd()*20|0},${a})`; g.lineWidth=.6+rnd()*2.2; g.beginPath(); for(let y=0;y<=h;y+=16){ const xx=x+Math.sin(y/190+ph)*wob+Math.sin(y/47+ph*2)*1.4; y?g.lineTo(xx,y):g.moveTo(xx,y); } g.stroke(); }
      for(let k=0;k<3;k++){ const x=40+rnd()*(w-80), y=80+rnd()*(h-160), r=7+rnd()*8; for(let i=7;i>0;i--){ g.strokeStyle=`rgba(120,78,40,${.10+.03*i})`; g.lineWidth=1.4; g.beginPath(); g.ellipse(x,y,r+i*3.2,(r+i*3.2)*2.6,0,0,7); g.stroke(); } const kg=g.createRadialGradient(x,y,1,x,y,r); kg.addColorStop(0,'#6b4424'); kg.addColorStop(.7,'#8a5c32'); kg.addColorStop(1,'rgba(150,105,60,.5)'); g.fillStyle=kg; g.beginPath(); g.ellipse(x,y,r*.8,r*1.25,0,0,7); g.fill(); }
      const id=g.getImageData(0,0,w,h), d=id.data; for(let i=0;i<d.length;i+=4){ const n=(rnd()-.5)*9; d[i]+=n; d[i+1]+=n; d[i+2]+=n; } g.putImageData(id,0,0); }); },
    end(){ return canvas(256,72,(g,w,h)=>{ g.fillStyle='#e3c896'; g.fillRect(0,0,w,h); const cx=w*.3, cy=h*2.2; for(let r=10;r<420;r+=5+rnd()*5){ g.strokeStyle=`rgba(140,95,50,${.18+rnd()*.25})`; g.lineWidth=1+rnd()*1.6; g.beginPath(); g.arc(cx,cy,r,0,7); g.stroke(); } const id=g.getImageData(0,0,w,h), d=id.data; for(let i=0;i<d.length;i+=4){ const n=(rnd()-.5)*16; d[i]+=n; d[i+1]+=n; d[i+2]+=n; } g.putImageData(id,0,0); }); },
    concrete(){ return canvas(1024,1024,(g,w,h)=>{ g.fillStyle='#c4c6ca'; g.fillRect(0,0,w,h);
      for(let i=0;i<90;i++){ const x=rnd()*w,y=rnd()*h,r=60+rnd()*220, l=rnd()>.5; const rg=g.createRadialGradient(x,y,0,x,y,r); rg.addColorStop(0,l?'rgba(236,236,238,.16)':'rgba(120,122,128,.13)'); rg.addColorStop(1,'rgba(0,0,0,0)'); g.fillStyle=rg; g.fillRect(x-r,y-r,2*r,2*r); }
      for(let i=0;i<2600;i++){ const v=rnd(); g.fillStyle=v>.5?`rgba(255,255,255,${rnd()*.14})`:`rgba(60,62,70,${rnd()*.14})`; const s=rnd()*2.4; g.fillRect(rnd()*w,rnd()*h,s,s); }
      for(let k=0;k<3;k++){ g.strokeStyle='rgba(80,82,90,.16)'; g.lineWidth=1; g.beginPath(); let x=rnd()*w,y=rnd()*h; g.moveTo(x,y); for(let i=0;i<14;i++){ x+=(rnd()-.4)*60; y+=(rnd()-.5)*50; g.lineTo(x,y); } g.stroke(); } }); },
    blob(){ return canvas(128,128,(g,w,h)=>{ const rg=g.createRadialGradient(64,64,4,64,64,64); rg.addColorStop(0,'rgba(0,0,0,.55)'); rg.addColorStop(.5,'rgba(0,0,0,.22)'); rg.addColorStop(1,'rgba(0,0,0,0)'); g.fillStyle=rg; g.fillRect(0,0,w,h); }); },
    blade(){ return canvas(512,512,(g)=>{ g.translate(256,256); g.fillStyle='#b9bcc2'; g.beginPath(); const n=60; for(let i=0;i<n;i++){ const a=i/n*Math.PI*2, a2=(i+.55)/n*Math.PI*2, a3=(i+1)/n*Math.PI*2; g.lineTo(Math.cos(a)*254,Math.sin(a)*254); g.lineTo(Math.cos(a2)*250,Math.sin(a2)*250); g.lineTo(Math.cos(a2)*236,Math.sin(a2)*236); g.lineTo(Math.cos(a3)*240,Math.sin(a3)*240); } g.closePath(); g.fill();
      for(let r=40;r<232;r+=2){ g.strokeStyle=`rgba(${r%4?255:90},${r%4?255:92},${r%4?255:100},.06)`; g.lineWidth=1; g.beginPath(); g.arc(0,0,r,0,7); g.stroke(); }
      g.strokeStyle='rgba(40,42,48,.8)'; g.lineWidth=3; for(let i=0;i<4;i++){ g.save(); g.rotate(i*Math.PI/2+.3); g.beginPath(); g.moveTo(150,0); g.quadraticCurveTo(190,18,226,8); g.stroke(); g.restore(); }
      g.fillStyle='#8f939b'; g.beginPath(); g.arc(0,0,58,0,7); g.fill(); g.fillStyle='#d6d8dc'; g.beginPath(); g.arc(0,0,44,0,7); g.fill(); g.fillStyle='#3a3d44'; g.beginPath(); g.arc(0,0,15,0,7); g.fill(); }); },
    rib(){ return canvas(64,8,(g,w,h)=>{ const lg=g.createLinearGradient(0,0,w,0); lg.addColorStop(0,'#000'); lg.addColorStop(.5,'#fff'); lg.addColorStop(1,'#000'); g.fillStyle=lg; g.fillRect(0,0,w,h); }); }
  };

  /* ---------- materials ---------- */
  kit.paint = (color,opts)=>new T.MeshPhysicalMaterial(Object.assign({color:color,roughness:.42,metalness:.1,clearcoat:.5,clearcoatRoughness:.35},opts||{}));
  kit.plastic = (color,opts)=>new T.MeshPhysicalMaterial(Object.assign({color:color,roughness:.5,metalness:0,clearcoat:.2,clearcoatRoughness:.5},opts||{}));
  const lazy={}; kit.mat={};
  function def(name,fn){ Object.defineProperty(kit.mat,name,{enumerable:true,get(){ return lazy[name]||(lazy[name]=fn()); }}); }
  def('red',()=>kit.paint(kit.red));
  def('black',()=>new T.MeshPhysicalMaterial({color:'#17181c',roughness:.34,metalness:.2,clearcoat:.4,clearcoatRoughness:.4}));
  def('white',()=>new T.MeshPhysicalMaterial({color:'#eef0f2',roughness:.45,metalness:.05,clearcoat:.3,clearcoatRoughness:.5}));
  def('grey',()=>kit.paint('#8b9099',{roughness:.5}));
  def('yellow',()=>kit.plastic('#f2b90f',{roughness:.45}));
  def('leg',()=>new T.MeshStandardMaterial({color:'#7d828b',roughness:.6,metalness:.3}));
  def('steel',()=>new T.MeshStandardMaterial({color:'#9a9ea6',roughness:.5,metalness:.45}));
  def('galv',()=>new T.MeshStandardMaterial({color:'#d3d6db',roughness:.34,metalness:.75}));
  def('alu',()=>new T.MeshStandardMaterial({color:'#d5d7db',roughness:.38,metalness:.85}));
  def('chrome',()=>new T.MeshStandardMaterial({color:'#f0f1f3',roughness:.12,metalness:1}));
  def('char',()=>new T.MeshPhysicalMaterial({color:'#2b2d33',roughness:.5,metalness:.15,clearcoat:.25,clearcoatRoughness:.5}));
  def('guard',()=>new T.MeshPhysicalMaterial({color:'#b4b8c0',roughness:.4,metalness:.2,clearcoat:.3,clearcoatRoughness:.4}));
  def('rubber',()=>new T.MeshStandardMaterial({color:'#1b1c20',roughness:.9,metalness:0}));
  def('slot',()=>new T.MeshStandardMaterial({color:'#1a1b1f',roughness:.8}));
  def('plasticBlack',()=>kit.plastic('#1d1e22'));
  def('plasticGrey',()=>kit.plastic('#8d9199'));
  def('paper',()=>new T.MeshStandardMaterial({color:'#fbfbf8',roughness:.9,metalness:0}));
  def('glass',()=>new T.MeshPhysicalMaterial({color:'#dfe6ee',roughness:.06,metalness:0,transparent:true,opacity:.22,depthWrite:false,clearcoat:1,clearcoatRoughness:.03}));
  def('screenOff',()=>new T.MeshPhysicalMaterial({color:'#0e1014',roughness:.1,metalness:0,clearcoat:1,clearcoatRoughness:.05}));
  def('wall',()=>new T.MeshStandardMaterial({color:'#ffffff',roughness:.55,metalness:.05}));
  def('floor',()=>{ const ct=tex(kit.textures.concrete()); ct.wrapS=ct.wrapT=T.RepeatWrapping; ct.repeat.set(5,5); return new T.MeshStandardMaterial({map:ct,color:'#b9babd',roughness:.9,metalness:0}); });
  def('woodEnd',()=>new T.MeshStandardMaterial({map:tex(kit.textures.end()),roughness:.85}));
  def('woodSide',()=>{ const t=kit.woodTex(); return new T.MeshStandardMaterial({map:t,roughness:.78,metalness:0}); });
  def('hose',()=>{ const bt=tex(kit.textures.rib(),false); bt.wrapS=bt.wrapT=T.RepeatWrapping; bt.repeat.set(70,1); return new T.MeshStandardMaterial({color:'#bfc2c8',roughness:.55,metalness:.1,bumpMap:bt,bumpScale:1.6}); });
  def('blade',()=>new T.MeshStandardMaterial({map:tex(kit.textures.blade()),roughness:.28,metalness:.9,side:T.DoubleSide}));
  let woodBase=null;
  kit.woodTex = ()=>{ if(!woodBase){ woodBase=tex(kit.textures.wood()); woodBase.wrapS=woodBase.wrapT=T.RepeatWrapping; } const t=woodBase.clone(); t.needsUpdate=true; return t; };

  /* ---------- decals, shadows, lumber ---------- */
  kit.decal = (c,w,h,opts)=>{ opts=opts||{}; const t=tex(c); const p={map:t,transparent:true,roughness:opts.roughness==null?.6:opts.roughness,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2};
    if(opts.emissive){ p.emissiveMap=t; p.emissive=new T.Color(0xffffff); p.emissiveIntensity=opts.emissive; }
    const m=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshStandardMaterial(p)); m.castShadow=false; m.receiveShadow=false; return m; };
  kit.label = (text,opts)=>{ opts=opts||{}; const w=opts.w||8, h=opts.h||2, px=opts.px||64; const cw=Math.round(px*w/h*1.0), ch=px;
    const c=canvas(cw*2,ch*2,(g,W,H)=>{ if(opts.bg){ g.fillStyle=opts.bg; g.fillRect(0,0,W,H); } g.font=opts.font||('700 '+Math.round(H*.7)+'px "Barlow Condensed","Arial Narrow",Arial,sans-serif'); g.fillStyle=opts.color||'#22252c'; g.textBaseline='middle'; g.textAlign=opts.align||'center'; const x=opts.align==='left'?H*.12:opts.align==='right'?W-H*.12:W/2; g.fillText(text,x,H*.54,W*.96); });
    return kit.decal(c,w,h,opts); };
  let blobTex=null;
  kit.blob = (parent,x,z,w,d,o)=>{ blobTex=blobTex||tex(kit.textures.blob()); const m=new T.Mesh(new T.PlaneGeometry(w,d).rotateX(-Math.PI/2),new T.MeshBasicMaterial({map:blobTex,transparent:true,depthWrite:false,opacity:o||.5,toneMapped:false})); m.position.set(x,.06,z); m.renderOrder=1; m.userData.blob=true; if(parent) parent.add(m); return m; };
  const SIZES={'2x4':[3.5,1.5],'2x6':[5.5,1.5],'2x8':[7.25,1.5],'2x10':[9.25,1.5],'2x12':[11.25,1.5]};
  kit.board = (opts)=>{ opts=opts||{}; const sz=Array.isArray(opts.size)?opts.size:(SIZES[opts.size||'2x6']||SIZES['2x6']); const BW=sz[0], BT=sz[1], len=opts.length||96, TEXL=64;
    const uvg={ generateTopUV:(g,v,a,b,c)=>[a,b,c].map(i=>new T.Vector2(v[i*3]/BW+.5,v[i*3+1]/BT+.5)),
      generateSideWallUV:(g,v,a,b,c,d)=>[a,b,c,d].map(i=>{ const x=v[i*3], y=v[i*3+1], z=v[i*3+2]; return new T.Vector2((x+BW/2)/BW*.92+(y>0?0:.04)+.02, z/TEXL); }) };
    const g=new T.ExtrudeGeometry(kit.rshape(BW,BT,.22),{depth:len,bevelEnabled:false,curveSegments:3,UVGenerator:uvg}); g.rotateY(Math.PI/2);
    const t=kit.woodTex(); t.offset.y=opts.vOffset==null?rnd():opts.vOffset; const m=new T.MeshStandardMaterial({map:t,roughness:.78,metalness:0});
    // Object3D.clone JSON-serializes userData. Keep the canvas texture on
    // the material only, so cloning a wall never encodes a PNG per board.
    const o=new T.Mesh(g,[kit.mat.woodEnd,m]); o.castShadow=o.receiveShadow=true; o.userData={len:len,w:BW,t:BT}; return o; };

  /* ---------- room pieces ---------- */
  kit.ribbedWall = (width,height)=>{ const pitch=9, half=width/2, H=height, pts=[]; for(let x=-half;x<half;x+=pitch){ pts.push([x,0],[x+6.6,0],[x+7.2,.8],[x+8.4,.8],[x+9,0]); }
    const v=[]; for(let i=0;i<pts.length-1;i++){ const a=pts[i], b=pts[i+1]; if(a[0]===b[0]&&a[1]===b[1]) continue; v.push(a[0],0,a[1], b[0],0,b[1], b[0],H,b[1],  a[0],0,a[1], b[0],H,b[1], a[0],H,a[1]); }
    const g=new T.BufferGeometry(); g.setAttribute('position',new T.Float32BufferAttribute(v,3)); g.computeVertexNormals(); const m=new T.Mesh(g,kit.mat.wall); m.castShadow=false; m.receiveShadow=true; return m; };
  kit.studioFloor = (scene,opts)=>{ opts=opts||{}; const s=opts.size||4000; const mat=opts.concrete?kit.mat.floor:new T.MeshStandardMaterial({color:opts.color||'#d9dbdf',roughness:.92,metalness:0});
    const m=new T.Mesh(new T.PlaneGeometry(s,s).rotateX(-Math.PI/2),mat); m.receiveShadow=true; m.castShadow=false; m.userData.floor=true; scene.add(m); return m; };

  /* ---------- renderer, light, reflections ---------- */
  kit.setupRenderer = (cv,opts)=>{ opts=opts||{}; const r=new T.WebGLRenderer({canvas:cv,antialias:true,alpha:false,powerPreference:'high-performance',preserveDrawingBuffer:!!opts.preserve});
    r.outputColorSpace=T.SRGBColorSpace; r.toneMapping=T.ACESFilmicToneMapping; r.toneMappingExposure=opts.exposure||1.05; r.shadowMap.enabled=true; r.shadowMap.type=T.PCFSoftShadowMap; r.setPixelRatio(Math.min(window.devicePixelRatio||1,2)); return r; };
  kit.envMap = (renderer)=>{ const es=new T.Scene(); es.add(new T.Mesh(new T.BoxGeometry(400,240,400),new T.MeshBasicMaterial({color:0xc4c7cc,side:T.BackSide})));
    const pan=(w,h,c,x,y,z,rx,ry)=>{ const m=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({color:new T.Color(c,c,c),side:T.DoubleSide})); m.position.set(x,y,z); m.rotation.set(rx,ry,0); es.add(m); };
    pan(260,160,7,0,118,0,Math.PI/2,0); pan(120,160,5,-198,20,40,0,Math.PI/2); pan(160,90,2.2,198,30,0,0,Math.PI/2); pan(380,80,1.6,0,-60,198,0,0); pan(400,400,.9,0,-118,0,Math.PI/2,0);
    const pm=new T.PMREMGenerator(renderer); kit.environment=pm.fromScene(es,.03); pm.dispose();
    // Only the filtered reflection target survives the studio bake.
    es.children.forEach(mesh=>{ mesh.geometry.dispose(); mesh.material.dispose(); });
    return kit.environment.texture; };
  kit.lightRig = (scene,opts)=>{ opts=opts||{};
    const hemi=new T.HemisphereLight(0xffffff,0x9a9ca4,.55); const key=new T.DirectionalLight(0xfff6ea,2.7); const fill=new T.DirectionalLight(0xdfe6f2,.5);
    key.castShadow=true; key.shadow.mapSize.set(2048,2048); key.shadow.bias=-.0004; key.shadow.normalBias=.35; key.shadow.radius=5;
    scene.add(hemi,key,key.target,fill);
    const rig={hemi,key,fill,fit(c,R){ c=c||new T.Vector3(0,30,0); R=R||120; // key from upper left front
        key.position.set(c.x-R*.85,c.y+R*2.3,c.z+R*1.15); key.target.position.copy(c); key.target.updateMatrixWorld();
        const sc=key.shadow.camera, e=R*1.35; sc.left=-e; sc.right=e; sc.top=e; sc.bottom=-e; sc.near=R*.3; sc.far=R*5; sc.updateProjectionMatrix();
        key.shadow.normalBias=Math.max(.12,R/350); fill.position.set(c.x+R*1.6,c.y+R*.7,c.z+R*1.4); } };
    rig.fit(opts.center,opts.radius); return rig; };

  return kit;
};
})();

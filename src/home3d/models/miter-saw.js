/* DeWalt DWS780 12 in double-bevel SLIDING compound miter saw (XPS cut-line light), as in APS's shop
   (refs/new-1215/saw-front.jpg, saw-left-quarter.jpg, saw-right-quarter.jpg), on the charcoal steel saw shelf between the
   EasyFrame tables, with the white bridge plates, the e-stop box and the 4 in flex dust hose to the rail-end port.
   See miter-saw.notes.md for the identification, sources and dimensions.

   opts: { hose:true,            draw the flex hose from the rear rail bracket port up to the wall duct
           hoseEnd:[x,y,z],      where the hose ends (group coords), default [26,84,fenceZ-20]
           stand:true,           the shelf the saw sits on (+ riser extrusions, white bridge plates, e-stop box)
           legs:true,            two plain grey legs under the shelf so it stands by itself (turn off in the line)
           top:36,               height of the saw table surface = EasyFrame table top
           slide:-.5,           head carriage position on the rails, inches (default -.5 = as in the photos; + pulls it forward)
           miter:0, fenceSlide:0 miter angle (deg, + swings the arm to the right); tall fences slid out (in, or [left,right]) }
   Operator side is +Z. Blade plane is x=0. Motor on the left (-X), belt cover + handle on the right (+X).
   dims.fenceZ = group z of the fence face; dims.bed = table surface height.
   animate(t): 0 = head up (rest, as in the photos) .. 1 = head fully down, lower guard retracted.
   parts: stand, bridge, estop, base, turntable, fenceL, fenceR, yoke, rails (slide carriage), head, blade, upperGuard,
          lowerGuard, motor, beltCover, carryHandle, handle, port, hose, miter */
APS3D.models['miter-saw'] = function(T, kit, opts){
  opts = opts || {};
  const M = kit.mat, mesh = kit.mesh, PI = Math.PI;
  const TOP = opts.top || 36, TB = 3.5, Y0 = TOP - TB, FZ = -4, FSO = opts.fenceSlide == null ? [0, 0] : [].concat(opts.fenceSlide), FSL = FSO[0], FSR = FSO.length > 1 ? FSO[1] : FSO[0];
  const group = new T.Group(), parts = {};

  /* ---------- local helpers ---------- */
  function poly(pts){ const s = new T.Shape(); pts.forEach((p,i)=> i ? s.lineTo(p[0],p[1]) : s.moveTo(p[0],p[1])); s.closePath(); return s; }
  function ex(shape, d, b, cs){ b = b||0; const g = new T.ExtrudeGeometry(shape,{depth:d-2*b, bevelEnabled:b>0, bevelSize:b, bevelThickness:b, bevelOffset:-b, bevelSegments:2, curveSegments:cs||14}); g.translate(0,0,b); return g; }
  // shape drawn in (z,y), solid from x0 to x1
  function side(shape, x0, x1, b, cs){ const g = ex(shape, x1-x0, b, cs); g.rotateY(-PI/2); g.translate(x1,0,0); return g; }
  // shape drawn in (x,z), solid from y0 to y1
  function top(shape, y0, y1, b, cs){ const g = ex(shape, y1-y0, b, cs); g.rotateX(PI/2); g.translate(0,y1,0); return g; }
  // shape drawn in (x,y), solid from z0 to z1
  function front(shape, z0, z1, b, cs){ const g = ex(shape, z1-z0, b, cs); g.translate(0,0,z0); return g; }
  // convex hull of circles [[u,v,r],...] -> Shape (rounded organic outlines)
  function hull(circles, n){ n = n||20; const pts = [];
    circles.forEach(c=>{ for(let i=0;i<n;i++){ const a=i/n*PI*2; pts.push([c[0]+Math.cos(a)*c[2], c[1]+Math.sin(a)*c[2]]); } });
    pts.sort((a,b)=>a[0]-b[0]||a[1]-b[1]); const cr=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]); const lo=[], up=[];
    pts.forEach(p=>{ while(lo.length>1 && cr(lo[lo.length-2],lo[lo.length-1],p)<=0) lo.pop(); lo.push(p); });
    pts.slice().reverse().forEach(p=>{ while(up.length>1 && cr(up[up.length-2],up[up.length-1],p)<=0) up.pop(); up.push(p); });
    return poly(lo.slice(0,-1).concat(up.slice(0,-1))); }
  function decalMat(canvas, o){ o = o||{}; return new T.MeshStandardMaterial({map:kit.tex(canvas), transparent:!!o.transparent, alphaTest:o.transparent?.4:0, roughness:o.roughness==null?.55:o.roughness, metalness:0, polygonOffset:true, polygonOffsetFactor:-2, polygonOffsetUnits:-2, side:o.side||T.FrontSide}); }
  function plane(canvas, w, h, o){ const m = new T.Mesh(new T.PlaneGeometry(w,h), decalMat(canvas,o)); m.castShadow=false; m.receiveShadow=true; return m; }
  // DeWalt-style wordmark: heavy condensed caps, forward slant, the E smaller and hung from the cap line,
  // thin outline round the letters (as on the real moulded logo)
  function logo(g, x, y, px, color){ g.save(); g.fillStyle=color||'#111'; g.textBaseline='alphabetic'; g.textAlign='left';
    const f=(s)=>`900 ${s}px "Arial Black", Impact, "Barlow Condensed", sans-serif`; const sx=.86;
    g.font=f(px); const wD=g.measureText('D').width*sx; g.font=f(px*.7); const wE=g.measureText('E').width*sx; g.font=f(px); const wR=g.measureText('WALT').width*sx;
    const tot=wD+wE+wR+px*.04, x0=x-tot/2, cap=px*.72;
    g.translate(x0,y); g.transform(sx,0,-.2,1,0,0);
    const put=(t,s,dx,dy)=>{ g.font=f(s); g.fillText(t,dx/sx,dy); g.lineWidth=px*.035; g.strokeStyle=color||'#111'; g.strokeText(t,dx/sx,dy); };
    put('D',px,0,0); put('E',px*.7,wD+px*.01,-(cap-cap*.7)); put('WALT',px,wD+wE+px*.04,0);
    g.restore(); return tot; }

  /* ---------- materials ---------- */
  const YEL = kit.plastic('#ffc20e',{roughness:.4, emissive:new T.Color('#926300')});          // DeWalt yellow, kept bright on the shaded side
  const BLK=M.plasticBlack.clone();BLK.emissive.setHex(0x131316);
  // Grain runs across the length of the extruded fence.
  const grain=kit.tex(kit.canvas(512,256,(g,w,h)=>{
    for(let i=0;i<h;i++){
      const value=223+Math.floor(kit.rnd()*30);
      g.fillStyle='rgb('+value+','+value+','+value+')';g.fillRect(0,i,w,1);
    }
  }),false);
  grain.wrapS=grain.wrapT=T.RepeatWrapping;grain.repeat.set(.17,.26);
  const FENCE=new T.MeshStandardMaterial({color:0xcccece,map:grain,metalness:.38,roughness:.48,emissive:0x2e2d2d});
  const castTex = kit.tex(kit.canvas(256,256,(g,w,h)=>{ g.fillStyle='#808080'; g.fillRect(0,0,w,h); const id=g.getImageData(0,0,w,h), d=id.data; for(let i=0;i<d.length;i+=4){ const n=(kit.rnd()-.5)*70; d[i]+=n; d[i+1]+=n; d[i+2]+=n; } g.putImageData(id,0,0); }), false);
  castTex.wrapS = castTex.wrapT = T.RepeatWrapping; castTex.repeat.set(.6,.6);
  const CAST = new T.MeshStandardMaterial({color:'#b9b9b7', emissive:0x454441, roughness:.52, metalness:.28, bumpMap:castTex, bumpScale:.25});      // sand-cast aluminium
  const CASTD = new T.MeshStandardMaterial({color:'#686c71', roughness:.7, metalness:.3, bumpMap:castTex, bumpScale:.2});        // shadowed hollows in the castings
  const MACH = new T.MeshStandardMaterial({color:'#c8c9c7', emissive:0x333331, roughness:.46, metalness:.33});                                        // machined aluminium faces
  const DKST = new T.MeshStandardMaterial({color:'#3b3d42', roughness:.5, metalness:.51, emissive:0x19191b});
  const REDP = kit.plastic('#d21f26',{roughness:.4});
  const SHELF = kit.paint('#72747a',{roughness:.62,emissive:new T.Color('#262629')});                                           // charcoal powder-coat shelf
  const HDPE = new T.MeshStandardMaterial({color:'#c3c4c6', roughness:.55, metalness:0});                                       // white bridge plates

  /* =====================================================================================
     STAND: charcoal steel shelf between the EasyFrame tables with a rolled front edge, aluminium riser extrusions under
     the saw feet, white plastic bridge plates level with the saw table on both sides, the e-stop box (saw-front.jpg)
     ===================================================================================== */
  const SX0 = -17.5, SX1 = 31, SZ0 = FZ-7, SZ1 = FZ+21.5, SY = Y0-1;       // shelf top 1 in under the saw base (riser extrusions)
  if(opts.stand !== false){
    const st = kit.group(group); parts.stand = st;
    const w = SX1-SX0, d = SZ1-SZ0, cx = (SX0+SX1)/2, cz = (SZ0+SZ1)/2;
    mesh(top(kit.rshape(w,d-1,1.2), SY-.19, SY, .05).translate(cx,0,cz-.5), SHELF, 0,0,0, st);
    // rolled (bullnose) front edge and down-turned end and rear flanges
    mesh(kit.cyl(.6,w,'x',16), SHELF, cx,SY-.5,SZ1-.6, st);
    mesh(kit.rbox(w-1,1.3,.16,.06,.04), SHELF, cx,SY-1.4,SZ1-.95, st);
    mesh(kit.rbox(.19,1.7,d-3.2,.08,.05), SHELF, SX1-.1,SY-.95,cz, st);
    mesh(kit.rbox(.19,1.7,d-3.2,.08,.05), SHELF, SX0+.1,SY-.95,cz, st);
    mesh(kit.rbox(w-3.2,1.7,.19,.08,.05), SHELF, cx,SY-.95,SZ0+.1, st);
    [SX0+5, SX1-5].forEach(x=>{ mesh(kit.rbox(1.6,1.6,d-2,.15,.08), M.leg, x,SY-1.0,cz, st); });
    // aluminium T-slot riser pieces under the saw feet
    [[-10.4,-3.2],[10.4,-3.2],[-10.4,6.0],[10.4,6.0]].forEach(p=>{ mesh(kit.rbox(1.6,1,2.6,.12,.05), MACH, p[0],SY+.5,FZ+p[1], st);
      [-.45,.45].forEach(dx=> mesh(new T.BoxGeometry(.18,.6,2.62), DKST, p[0]+dx,SY+.55,FZ+p[1], st, false, false)); });
    // white bridge plates: narrow where they meet the saw wings, widening toward the tables (front edge on a diagonal)
    const br = kit.group(st); parts.bridge = br;
    const plateL = poly([[-11.4,FZ-1.2],[SX0+.3,FZ-1.2],[SX0+.3,FZ+11.5],[-11.4,FZ+5.0]]);
    const plateR = poly([[11.4,FZ-1.2],[11.4,FZ+4.5],[21.5,FZ+10.65],[SX1-.3,FZ+10.65],[SX1-.3,FZ-1.2]]);
    [plateL, plateR].forEach(pl=> mesh(top(pl, TOP-.375, TOP, .04), HDPE, 0,0,0, br));
    [[-15.5,FZ+1],[-15.5,FZ+8],[14,FZ+1],[28,FZ+1],[16,FZ+6.44],[28,FZ+9.7]].forEach(p=>{ mesh(kit.cyl(.25,TB+.6,'y',10), M.steel, p[0],SY+(TB+.6)/2,p[1], br);
      mesh(kit.cyl(.21,.05,'y',10), CASTD, p[0],TOP+.02,p[1], br, false); });
    // e-stop: small galvanised box with a red mushroom button and its conduit cord, on the shelf left of the miter arm
    const es = kit.group(st, -10.1, SY, FZ+14.4); parts.estop = es;
    mesh(kit.rbox(3.6,2.7,3.4,.2,.08), M.galv, 0,1.35,0, es);
    mesh(kit.rbox(3.7,.25,3.5,.12,.05), M.galv, 0,2.75,0, es);
    mesh(kit.cyl(.62,.28,'y',20), MACH, 0,3.0,0, es); mesh(kit.cyl(.43,.16,'y',20), REDP, 0,3.16,0, es);
    [[-1.5,-1.4],[1.5,-1.4],[-1.5,1.4],[1.5,1.4]].forEach(q=> mesh(kit.cyl(.12,.05,'y',8), M.chrome, q[0],2.9,q[1], es, false));
    mesh(kit.tube([[-1.8,.8,0],[-3.5,.35,.6],[-7.5,.3,1.2]], .18, {segments:16, radial:8}), M.rubber, 0,0,0, es);
    if(opts.legs !== false){
      const lg = kit.group(st); parts.legs = lg;
      [SX0+5, SX1-5].forEach(x=>{
        mesh(kit.rbox(3,SY-3.6,5,.2,.1), M.leg, x,(SY-1.8+1.8)/2+.2,cz, lg);
        const gs = poly([[-9,0],[9,0],[2.5,-9],[-2.5,-9]]); mesh(side(gs, x-.1, x+.1, 0).translate(0,SY-1.8,cz), M.leg, 0,0,0, lg);
        mesh(kit.rbox(3.6,.5,24,.15,.1), M.leg, x,1.75,cz, lg);
        [-10.5,10.5].forEach(dz=>{ mesh(kit.cyl(.3,1.6,'y',10), M.steel, x,.8,cz+dz, lg); mesh(kit.cyl(1.3,.3,'y',18), M.steel, x,.15,cz+dz, lg); });
      });
    }
  }

  /* =====================================================================================
     SAW (saw-local: y=0 base bottom, y=3.5 table surface, z=0 fence face, x=0 blade plane)
     ===================================================================================== */
  const saw = kit.group(group, 0, Y0, FZ);

  /* ---------- base casting ---------- */
  const base = kit.group(saw); parts.base = base;
  (function(){
    // Level work surfaces and plumb front faces. The outline widens in plan
    // toward the outer edge, with the low foot ledge below the casting.
    const wing=new T.Shape();
    wing.moveTo(6.31,-3.6);wing.lineTo(11.18,-3.6);wing.lineTo(11.18,4.4);
    wing.quadraticCurveTo(11.18,4.67,10.9,4.58);wing.lineTo(7.46,2.54);
    wing.quadraticCurveTo(6.41,1.85,6.31,.93);wing.closePath();
    [-1,1].forEach(s=>{
      mesh(top(wing,.56,TB-.093,.105,6),CAST,0,0,0,base).scale.x=s;
      mesh(top(wing,TB-.104,TB,.027,6),MACH,0,0,0,base).scale.x=s;
      const sill=poly([[6.37,-3.42],[11.17,-3.42],[11.17,5],[7.82,5.14],[6.28,4.19]]);
      mesh(top(sill,0,.658,.078),CAST,0,0,0,base).scale.x=s;
      mesh(new T.BoxGeometry(.045,.018,2.81),CASTD,s*8.96,TB+.005,1.73,base,false,false).rotation.y=-s*.26;
      // Scalloped front feet and open mounting bores.
      for(const [x,z] of [[10.35,6.36],[10.6,-3.4]]){
        const foot=z>0?hull([[s*10.5,z,.826],[s*10.47,4.54,.87],[s*9.77,6.4,.74],[s*8.38,4.55,.61]])
          :hull([[s*x,z,.83],[s*9.48,-2.85,.84]]);
        const bore=new T.Path();bore.absarc(s*x,z,.32,0,2*PI,true);foot.holes.push(bore);
        mesh(top(foot,0,.668,.078,8),CAST,0,0,0,base);
        mesh(new T.TorusGeometry(.44,.09,6,16).rotateX(PI/2),MACH,s*x,.66,z,base);
        mesh(kit.cyl(.29,1.53,'y',12),M.steel,s*x,.06,z,base);
        mesh(kit.cyl(.35,.17,'y',6),CASTD,s*x,.76,z,base);
        mesh(kit.cyl(.2,.05,'y',6),MACH,s*x,.85,z,base);
      }
      mesh(kit.rbox(.13,1.15,3.4,.46,.04),CASTD,s*11.18,1.56,.34,base);
    });
    // rear rail joining the wings under the fence
    mesh(kit.rbox(15.4,1.5,2.4,.3,.12), CAST, 0,.75,-2.4, base);
    // stainless miter-scale plate is the bright arc below; the cast apron carries it
    // pan under the turntable
    mesh(kit.cyl(7.0,1.3,'y',48), CAST, 0,.65,0, base);
    // flat annular scale and cast apron
    const ap = new T.LatheGeometry([[6.25,0],[9.42,0],[9.52,.1],[9.52,.83],[9.46,.94],[7.38,.94],[6.84,.94],[6.64,1.35],[6.25,1.35]].map(p=>new T.Vector2(p[0],p[1])), 56, -1.02, 2.04);
    mesh(ap, CAST, 0,0,0, base);
    [-1,1].forEach(s=>{ const c = kit.rbox(.5,.92,2.9,.12,.08); const m = mesh(c, CAST, Math.sin(s*1.02)*8.3,.46,Math.cos(1.02)*8.3, base); m.rotation.y = s*1.02; });
    const scale = kit.canvas(2048,128,(g,w,h)=>{ g.fillStyle='#dfe2e5'; g.fillRect(0,0,w,h); g.fillStyle='#17181a'; g.strokeStyle='#17181a';
      // 2.04 rad span = 116.9 deg; 0 in the middle
      const pxPerDeg = w/116.9; g.textAlign='center'; g.font='700 29px "Barlow Condensed", Arial, sans-serif';
      for(let dg=-52; dg<=52; dg++){ const x=w/2+dg*pxPerDeg; const major=dg%5===0; g.fillRect(x-(major?2:1), h-(major?38:23), major?4:2, major?38:23); if(major) g.fillText(String(Math.abs(dg)), x, 77); } });
    const sg = new T.LatheGeometry([new T.Vector2(9.49,.961), new T.Vector2(7.44,.961)], 56, -1.02, 2.04);
    const sm = new T.Mesh(sg, decalMat(scale,{roughness:.4})); sm.material.polygonOffset=false; sm.material.metalness=.38; sm.material.roughness=.38; sm.receiveShadow=true; base.add(sm);
    for(const a of [-.93,-.69,-.394,.394,.69,.93]){
      const x=7.78*Math.sin(a),z=7.78*Math.cos(a);
      mesh(kit.cyl(.17,.092,'y',14),DKST,x,.992,z,base);
      mesh(kit.cyl(.113,.102,'y',6),M.steel,x,1.009,z,base);
    }
    for(const a of [-.82,-.56,-.31,.31,.56,.82]){
      const key=mesh(top(kit.rshape(.89,.307,.146),.946,1.016,.009,4),DKST,Math.sin(a)*7.72,0,Math.cos(a)*7.72,base);
      key.rotation.y=a;
    }
    // detent notches along the scale edge
    for(let dg=-50; dg<=50; dg+=5){ if(Math.abs(dg)%15 && Math.abs(dg)!==0 && Math.abs(dg)!==45) continue; const a=dg*PI/180; const n=mesh(new T.BoxGeometry(.28,.3,.3), DKST, Math.sin(a)*9.45,.74,Math.cos(a)*9.45, base, false, false); n.rotation.y=a; }
  })();

  /* ---------- turntable + miter arm ---------- */
  const turn = kit.group(saw); parts.turntable = turn;
  (function(){
    mesh(kit.lathe([[0,1.35],[6.2,1.35],[6.2,3.2],[6.0,TB],[0,TB]]          /* r23: 12.4 in table (photos) */, 64), CAST, 0,0,0, turn);
    // machined top with fine concentric tool marks
    const ring = kit.canvas(512,512,(g,w,h)=>{ g.fillStyle='#d2d4d7'; g.fillRect(0,0,w,h); for(let r=4;r<256;r+=2.2){ g.strokeStyle=`rgba(${r%9<4?255:90},${r%9<4?255:92},${r%9<4?255:96},${.10+kit.rnd()*.10})`; g.lineWidth=1; g.beginPath(); g.arc(256,256,r,0,7); g.stroke(); } });
    const tt = new T.Mesh(new T.CircleGeometry(5.97,64).rotateX(-PI/2), new T.MeshStandardMaterial({map:kit.tex(ring), color:'#f2f3f4', roughness:.36, metalness:.35})); tt.position.y=TB+.006; tt.receiveShadow=true; turn.add(tt);
    // yellow warning label wrapped on the turntable edge (both sides of the arm)
    const warn = kit.canvas(1024,160,(g,w,h)=>{ g.fillStyle='#f4c20d'; g.fillRect(0,0,w,h); g.strokeStyle='#111'; g.lineWidth=5; g.strokeRect(4,4,w-8,h-8);
      [0,1,2].forEach(i=>{ const x=20+i*335; g.fillStyle='#e8641b'; g.fillRect(x,16,150,30); g.fillStyle='#111'; g.font='700 24px Arial, sans-serif'; g.textBaseline='middle'; g.fillText(['WARNING','ADVERTENCIA','AVERTISSEMENT'][i].slice(0,9), x+8, 32); for(let r=0;r<6;r++)for(let j=0;j<61;j++){
        if((r*3+j)%9!==0)g.fillRect(x+j*4.96,55+r*15,3.8,6+(j+r*j)%5);
      } }); });
    [-1,1].forEach(s=>{ const g = new T.CylinderGeometry(6.22,6.22,1.25,32,1,true, s>0 ? .49 : -1.47, .98); const m = new T.Mesh(g, decalMat(warn)); m.position.y=2.29; turn.add(m); });
    // miter arm
    const arm = poly([[-3.3,5.12],[-2.38,5.84],[-1.96,6.47],[-1.86,9.2],[-1.85,14.65],[-1.57,15.08],[1.57,15.08],[1.85,14.65],[1.86,9.2],[1.96,6.47],[2.38,5.84],[3.3,5.12]]);
    mesh(top(arm, 1.5, TB, .14), CAST, 0,0,0, turn);
    [-1,1].forEach(s=>{
      const ear=hull([[s*1.28,14.48,.56],[s*1.22,15.94,.58],[s*.91,16.12,.34]]);
      mesh(top(ear,1.45,1.82,.082),CAST,0,0,0,turn);
      const rim=new T.Shape();rim.moveTo(.73,14.93);rim.lineTo(1.45,14.64);
      rim.lineTo(1.82,14.39);rim.lineTo(1.82,15.86);rim.quadraticCurveTo(1.8,16.47,1.27,16.47);
      rim.lineTo(.78,16.47);rim.lineTo(.78,16.29);rim.lineTo(1.22,16.29);rim.quadraticCurveTo(1.63,16.29,1.63,15.86);
      rim.lineTo(1.63,15.31);rim.lineTo(.73,15.31);rim.closePath();
      mesh(top(rim,1.72,2.88,.049),CAST,0,0,0,turn).scale.x=s;
      mesh(kit.cyl(.33,.47,'x',16),CAST,s*1.64,1.39,15.15,turn);
      mesh(kit.cyl(.18,.49,'x',14),DKST,s*1.64,1.39,15.15,turn);
    });
    // Flush insert with a rounded end and countersunk screw heads.
    const insert=kit.rshape(2.65,17.96,.57);
    mesh(top(kit.rshape(2.78,18.06,.61),TB-.05,TB+.014,0,6),DKST,0,0,5.785,turn);
    mesh(top(insert,TB-.025,TB+.039,.023,6),YEL,0,0,5.785,turn);
    mesh(new T.BoxGeometry(.39,.04,17.98),BLK,0,TB+.033,5.785,turn,false);
    for(const s of [-1,1])for(const z of [1.65,7.32,13.57]){
      mesh(kit.cyl(.135,.03,'y',14),CASTD,s*1.04,TB+.048,z,turn,false);
      mesh(kit.cyl(.069,.035,'y',6),DKST,s*1.04,TB+.05,z,turn,false);
    }
    // "keep hands away" round stickers
    const hand = kit.canvas(96,96,(g)=>{ g.clearRect(0,0,96,96); g.fillStyle='#fff'; g.beginPath(); g.arc(48,48,44,0,7); g.fill(); g.strokeStyle='#d21f26'; g.lineWidth=9; g.beginPath(); g.arc(48,48,38,0,7); g.stroke(); g.beginPath(); g.moveTo(22,22); g.lineTo(74,74); g.stroke(); g.fillStyle='#333'; g.fillRect(36,34,24,30); });
    [-1,1].forEach(s=>{ const p = plane(hand,.95,.95,{transparent:true}); p.rotation.x=-PI/2; p.position.set(s*3.1,TB+.02,4.4); turn.add(p); });
    // miter lock lever (black paddle), detent override button, pointer
    const lev = kit.group(turn, 0,2.15,15.78); lev.rotation.x = .39;
    mesh(kit.rbox(1.5,.9,1.6,.3,.15), BLK, 0,0,.5, lev);
    mesh(side(hull([[1.0,0,.45],[2.36,-.05,.59],[3.31,-.1,.5]]), -.68, .68, .26), BLK, 0,0,0, lev);
    mesh(kit.rbox(1.14,.52,1.24,.23,.1),BLK,0,3.03,15.44,turn);
    mesh(kit.rbox(.32,2.37,.84,.1,.06),REDP,-1.99,2.36,7.24,turn);
    mesh(kit.rbox(.36,.33,1.13,.09,.05),REDP,-1.99,1.19,7.59,turn);
    mesh(kit.cyl(.22,.72,'x',12),BLK,-1.12,2.26,15.65,turn);
    mesh(kit.cyl(.2,.32,'x',10),M.steel,-2.04,3.42,7.24,turn);
    // support behind the fence that carries the bevel trunnion
    mesh(top(poly([[-3.1,-.9],[-2.2,-9.4],[2.2,-9.4],[3.1,-.9]]), 1.4, TB-.04, .2), CAST, 0,0,0, turn);
  })();

  /* ---------- fences (fixed lower fence + tall sliding fence, each side) ---------- */
  (function(){
    const warn = kit.canvas(256,72,(g,w,h)=>{ g.fillStyle='#f4c20d'; g.fillRect(0,0,w,h); g.strokeStyle='#111'; g.lineWidth=4; g.strokeRect(3,3,w-6,h-6); g.fillStyle='#111'; g.beginPath(); g.moveTo(14,58); g.lineTo(40,12); g.lineTo(66,58); g.closePath(); g.fill(); g.fillStyle='#f4c20d'; g.fillRect(38,28,4,18); g.fillRect(38,50,4,4); g.fillStyle='#111'; for(let row=0;row<5;row++){
      for(let j=0;j<37;j++){
        if((j+row*2)%7!==0)g.fillRect(78+j*4.4,11+row*10,3.2,4+(j*row+row)%4);
      }
    } });
    [-1,1].forEach(s=>{
      const f = kit.group(saw); parts[s<0?'fenceL':'fenceR'] = f; f.scale.x = s;       // built for the right, mirrored for the left
      const FS = (s<0 ? FSL : FSR);
      const lo=poly([[.5,TB+.052],[2.93,TB+.052],[3.03,TB],[14.1,TB],
        [14.1,TB+1.53],[3.07,TB+1.53],[2.91,TB+1.48],[.5,TB+.137]]);
      mesh(front(lo,-.84,0,.034),FENCE,0,0,0,f);
      // Flat face, short shoulder and rounded inside corner of the upper slide.
      const hi=new T.Shape();
      hi.moveTo(2.95,1.51); hi.lineTo(14.1,1.51); hi.lineTo(14.1,3.87);
      hi.quadraticCurveTo(14.1,4.04,13.9,4.04);hi.lineTo(7.53,4.04);
      hi.quadraticCurveTo(7.3,4.04,7.3,3.81);hi.lineTo(7.3,3.25);
      hi.quadraticCurveTo(7.3,3,7.02,2.94);hi.lineTo(5.07,2.48);
      hi.quadraticCurveTo(4.85,2.37,4.6,2.37);hi.lineTo(3.16,2.37);
      hi.quadraticCurveTo(2.95,2.37,2.95,2.2);hi.closePath();
      mesh(front(hi,-.73,.015,.045),FENCE,FS,TB,0,f);
      mesh(kit.rbox(11.1,.06,.16,.02,.01),CASTD,8.5+FS,TB+1.51,-.04,f);
      mesh(kit.rbox(10.94,.5,.86,.09,.04),CAST,8.5+FS,TB+1.79,-1.06,f);
      // back of the fixed fence: foot + rib, and the hollow box section seen at the outer end
      mesh(kit.rbox(8.35,.7,2.3,.15,.08), CAST, 7.28,TB+.35,-2.0, f);
      mesh(kit.rbox(8.25,1.1,.5,.1,.05), CAST, 7.32,TB+.95,-1.4, f);
      for(const x of [6.24,13.12]){
        mesh(kit.cyl(.19,.046,'z',14),CASTD,x,TB+.96,.008,f);
        mesh(kit.cyl(.125,.045,'z',12),DKST,x,TB+.96,.022,f);
      }
      const wl=plane(warn,3.08,.85);wl.position.set(11.7+FS,TB+3.08,.04);if(s<0)wl.scale.x=-1;f.add(wl);
      for(const x of [7.68,13.66]){
        mesh(side(poly([[-2.7,.6],[-.71,3.95],[-.71,.55]]),x-.11,x+.11,.045),CAST,FS,TB,0,f);
      }
      // fence clamp knob behind
      mesh(kit.cyl(.5,.5,'z',8), BLK, 8.2+FS,TB+3.0,-1.25, f);
      mesh(kit.cyl(.16,.6,'z',8), M.steel, 8.2+FS,TB+3.0,-.95, f);
    });
    // Open half-bowl between the fence wings. The rolled rim stays fixed
    // while the insert and kerf rotate with the turntable under the arch.
    const section=[[2.97,.09],[3.23,.11],[3.4,.38],[3.63,1.27],
      [3.67,1.46],[3.64,1.53],[3.39,1.53],[3.32,1.48],
      [3.22,1.03],[3.06,.61],[2.84,.31],[2.59,.17],[2.59,.09],[2.97,.09]];
    const bowl=new T.LatheGeometry(section.map(p=>new T.Vector2(...p)),32,PI/2,PI);
    const pos=bowl.attributes.position;
    for(let i=0;i<pos.count;i++){
      const lift=.43*Math.max(0,1-(pos.getX(i)/2.85)**2);
      const drop=.23*(pos.getZ(i)/3.67)**2;
      pos.setY(i,pos.getY(i)*(1-drop/1.53)+lift*Math.max(0,1-pos.getY(i)/1.04));
    }
    bowl.computeVertexNormals();
    mesh(bowl,CAST,0,TB,-.14,saw);
  })();

  /* ---------- bevel trunnion, scale, bevel arm and rail housing (turn with the table) ---------- */
  // Both slide bars share one elevation. The duct is centered below them.
  const hingeBack=1.6;
  const RX=0, RY=TB+5.32, RD=3.42, RR=.495, RZ0=-5.4-hingeBack;
  const RZ1=opts.hoseEnd ? Math.max(-19.6,Math.min(-16.25,opts.hoseEnd[2]-FZ+3.4)) : -18.83;
  const railX=[RX-RD/2,RX+RD/2], DY=RY-2.12;
  const PV = new T.Vector3(0, TB+7.32, -5.5-hingeBack);            // chop pivot axis (along X), saw-local, head pushed back
  const yoke = kit.group(saw); parts.yoke = yoke;
  (function(){
    const cradle=kit.group(yoke,0,-1.55,-4.25);
    mesh(kit.cyl(1.68,2.94,'z',28), CAST, 0,TB+1.62,-3.91, cradle);                                           // trunnion barrel
    mesh(kit.rbox(4.6,2.0,3.4,.5,.2), CAST, 0,TB+1.0,-3.6, cradle);
    // Curved bevel scale on the inclined, round nose of the trunnion.
    const dial=kit.group(cradle,0,TB+2.18,-1.04);dial.rotation.x=-.68;
    mesh(kit.cyl(1.73,1.26,'z',28),CAST,0,TB+2.21,-3.22,cradle);
    for(const sideSign of [-1,1]){
      const support=hull([[-2.74,TB+3.35,.35],[-4.57,TB+3.72,.41],[-3.69,TB+1.82,.39]]);
      mesh(side(support,1.46*sideSign-.22,1.46*sideSign+.22,.09),CASTD,0,0,0,cradle);
      mesh(kit.cyl(.25,.47,'x',6),MACH,sideSign*1.52,TB+3.06,-3.26,cradle);
    }
    mesh(kit.rbox(1.47,1.68,1.64,.28,.08),CASTD,0,TB+3.43,-3.56,cradle);
    const band=new T.Shape();
    band.absarc(0,0,3.09,.57,PI-.57,false);band.absarc(0,0,1.66,PI-.57,.57,true);band.closePath();
    mesh(front(band,-.44,.09,.08,24),YEL,0,0,0,dial);
    const sc=kit.canvas(640,640,(g,w,h)=>{
      g.translate(w/2,h/2);g.fillStyle='#222';g.textAlign='center';g.font='bold 28px Arial';
      for(let d=-50;d<=50;d++){
        g.save();g.rotate(d*1.11*PI/180);const major=d%5===0;
        g.fillRect(major?-2:-1,-298,major?4:2,major?27:14);
        if(d%15===0)g.fillText(String(Math.abs(d)),0,-238);g.restore();
      }
      g.beginPath();g.moveTo(-9,-306);g.lineTo(9,-306);g.lineTo(0,-271);g.fill();
    });
    const sp=plane(sc,6.4,6.4,{transparent:true});sp.position.z=.105;dial.add(sp);
    for(const s of [-1,1]){
      mesh(kit.rbox(.76,1.19,.7,.2,.1),REDP,s*2.52,1.96,-.38,dial).rotation.z=-s*.51;
      mesh(kit.cyl(.21,.5,'z',12),DKST,s*2.67,2.11,-.12,dial);
      mesh(kit.cyl(.21,.27,'z',14),CASTD,s*1.31,1.48,.11,dial);
      mesh(kit.cyl(.13,.32,'z',6),MACH,s*1.31,1.48,.12,dial);
    }
    mesh(kit.cyl(1.42,2.36,'z',28),MACH,0,TB+1.33,-2.52,cradle);
    mesh(kit.cyl(1.23,.22,'z',24),CAST,0,TB+1.34,-1.29,cradle);
    // cast bevel arm rising behind the fence from the trunnion to the rail housing (saw-right-quarter crop)
    const arm = hull([[-7.79,TB+.83,1],[-9.4,TB+1.22,1.1],[-10.5,RY-.9,1.1],[-8.87,RY,1.05],[-7.9,TB+2.38,.87]]);
    mesh(side(arm, -1.7, 1.7, .3), CAST, 0,0,0, yoke);
    // Raised ribs along the tapered sides of the bevel casting.
    for(const sign of [-1,1]){
      const rib=hull([[-8.06,TB+1.27,.32],[-8.86,RY-.3,.44],[-10.53,RY-.39,.34]]);
      mesh(side(rib,sign*1.75-.17,sign*1.75+.17,.07),CAST,0,0,0,yoke);
      mesh(kit.cyl(.34,.43,'x',16),CASTD,sign*1.85,TB+1.51,-8.18,yoke);
      mesh(kit.cyl(.21,.19,'x',6),MACH,sign*2.08,TB+1.51,-8.18,yoke);
    }
    // Paired bearing sleeves straddle the casting.
    const bearings=kit.group(yoke,0,0,-hingeBack);
    mesh(kit.rbox(3.62,1.47,3.1,.28,.1),CAST,RX,RY,-8.55,bearings);
    for(const x of railX){
      mesh(kit.cyl(.87,3.26,'z',24),CAST,x,RY,-8.6,bearings);
      for(const z of [-6.943,-10.257]){
        mesh(kit.cyl(.715,.127,'z',20),CASTD,x,RY,z,bearings);
        mesh(kit.cyl(.576,.156,'z',20),BLK,x,RY,z,bearings);
      }
    }
    mesh(kit.cyl(.39,.72,'x',10),BLK,railX[1]+1.07,RY,-8.6,bearings);
    // bevel lock lever at the rear, head lock-down pin on the left
    const bl = mesh(side(hull([[0,0,.5],[-2.6,.6,.4]]), -.5, .5, .2), BLK, 0,TB+2.3,-9.1, yoke); bl.rotation.x = .2;

  })();

  /* ---------- head (origin on the chop pivot; built in the DOWN pose) ---------- */
  const SLIDE = opts.slide == null ? -.5 : opts.slide;
  const rails = kit.group(saw, 0,0,SLIDE); parts.rails = rails;
  (function(){
    const RL = RZ0-RZ1, RM = (RZ0+RZ1)/2;
    // Alternating light and dark longitudinal reflections on ground steel.
    const steelMap=kit.tex(kit.canvas(512,8,(g,w,h)=>{
      const grad=g.createLinearGradient(0,0,w,0);
      for(const [p,c] of [[0,'#999ca2'],[.07,'#f4f4f4'],[.102,'#fff'],[.16,'#b2b7be'],[.24,'#656970'],[.29,'#86898b'],[.37,'#424548'],[.5,'#858585'],[.65,'#55585a'],[.74,'#777b81'],[.81,'#c5ccd1'],[.87,'#fff'],[.92,'#a9acb0'],[1,'#999ca2']])grad.addColorStop(p,c);
      g.fillStyle=grad;g.fillRect(0,0,w,h);
    }));
    const RAIL=new T.MeshStandardMaterial({map:steelMap,roughness:.23,metalness:.32,emissive:0x55575d});
    for(const x of railX){
      mesh(kit.cyl(RR,RL,'z',28),RAIL,x,RY,RM,rails);
      mesh(kit.cyl(.78,1.47,'z',20),CAST,x,RY,RZ0-.38,rails);
      mesh(kit.cyl(.546,.135,'z',20),CASTD,x,RY,RZ0+.37,rails);
      mesh(kit.cyl(.33,.166,'z',8),M.steel,x,RY,RZ0+.4,rails);
    }
    const car=hull([[RZ0-.48,RY,.96],[PV.z+.2,PV.y,1.14],[PV.z-1.2,PV.y-.3,.86]]);
    mesh(side(car,-1.81,1.81,.24),CAST,0,0,0,rails);
    mesh(kit.cyl(.42,4.84,'x',14), M.steel, 0,PV.y,PV.z, rails);                                        // pivot pin
    for(let i=0;i<3;i++) mesh(new T.TorusGeometry(.76,.083,6,20).rotateY(PI/2), DKST, -1.82-i*.16,PV.y,PV.z, rails);   // return spring
    for(let i=0;i<3;i++) mesh(new T.TorusGeometry(.7,.08,6,20).rotateY(PI/2), M.steel, 1.82+i*.16,PV.y,PV.z, rails);     // right-hand spring (saw-left-quarter)
    [[.9,.6],[-.6,1.3],[1.6,-.4]].forEach(q=>{ [-1.95,1.95].forEach(x=> mesh(kit.cyl(.22,.18,'x',6), M.steel, x,PV.y+q[1],PV.z-q[0], rails, false)); });
    mesh(kit.cyl(.54,.75,'x',16), DKST, -2.05,PV.y,PV.z, rails);
    mesh(kit.cyl(.9,.5,'x',9), BLK, -2.3,PV.y-1.9,PV.z-.6, rails); mesh(kit.cyl(.18,1.3,'x',10), M.steel, -3.0,PV.y-1.9,PV.z-.6, rails);
    for(const sx of [-1,1]){
      const stud=kit.group(rails,sx*2.13,PV.y-1.91,PV.z+1.08);
      stud.rotation.x=.46;
      mesh(kit.cyl(.14,1.98,'y',10),MACH,0,0,0,stud);
      for(const y of [-.86,.11,.43])mesh(kit.cyl(.32,.24,'y',6),M.steel,0,y,0,stud);
      mesh(kit.rbox(.52,.31,1.58,.1,.04),CAST,0,-.36,-.57,stud);
      mesh(side(hull([[PV.z-.87,PV.y-2.71,.44],[PV.z+1.07,PV.y-1.75,.51],[PV.z+.72,PV.y-1.39,.32]]),sx*1.78-.22,sx*1.78+.22,.09),CAST,0,0,0,rails);
    }
    // Machined pivot caps and a flanged stop with two exposed hex heads.
    for(const s of [-1,1]){
      const plate=hull([[PV.z,PV.y,.96],[PV.z+.41,PV.y-1.27,.71],[PV.z-1.07,PV.y-1.13,.56]]);
      mesh(side(plate,1.98*s-.14,1.98*s+.14,.064),CAST,0,0,0,rails);
      for(const [r,x,d,m] of [[.78,2.2,.19,CAST],[.62,2.31,.13,DKST],[.47,2.39,.09,MACH],[.29,2.46,.15,CASTD]]){
        mesh(kit.cyl(r,d,'x',20),m,x*s,PV.y,PV.z,rails);
      }
      for(const [z,y] of [[.37,-1.29],[-.95,-1.16],[-.8,-2.24]]){
        mesh(kit.cyl(.28,.41,'x',6),MACH,s*2.16,PV.y+y,PV.z+z,rails);
        mesh(kit.cyl(.13,.08,'x',6),DKST,s*2.39,PV.y+y,PV.z+z,rails);
      }
    }
    mesh(kit.cyl(.16,1.85,'x',12),MACH,-3.66,PV.y-1.88,PV.z-.6,rails);
    mesh(kit.cyl(.34,.33,'x',10),BLK,-4.64,PV.y-1.88,PV.z-.6,rails);
    // black dust duct under the rails (DEWALT moulded on its side) from the carriage back to the rear bracket

    mesh(kit.rbox(2.3,1.9,RL-1.0,.6,.2), BLK, RX,DY,RM-.4, rails);
    const dl = plane(kit.canvas(256,64,(g,w,h)=>{ g.clearRect(0,0,w,h); logo(g,w/2,50,46,'#3c3d40'); }), 3.2,.8,{transparent:true}); dl.rotation.y = -PI/2; dl.position.set(RX-1.17,DY,RM-2); rails.add(dl);
    // rear bracket: cast end piece tying the rails together, triangle-cored web, round dust port below
    const rb=hull([[railX[0],RY,.84],[railX[1],RY,.84],[RX,DY-.3,1.63]]);
    const opening=poly([[-.82,RY+.37],[.82,RY+.37],[0,RY-.62]]);
    rb.holes.push(new T.Path(opening.getPoints()));
    mesh(front(rb,RZ1-.5,RZ1+.49,.108),CAST,0,0,0,rails);
    for(const x of railX){
      mesh(kit.cyl(.75,1.27,'z',20),CAST,x,RY,RZ1,rails);
      mesh(kit.cyl(.53,.095,'z',20),CASTD,x,RY,RZ1-.65,rails);
      mesh(kit.cyl(.32,.145,'z',6),M.steel,x,RY,RZ1-.71,rails);
    }
    mesh(kit.cyl(1.55,1.2,'z',24), CAST, RX,DY-.3,RZ1-1.0, rails);
    mesh(kit.cyl(1.75,1.5,'z',24,1.6), M.rubber, RX,DY-.3,RZ1-2.2, rails);                               // rubber hose cuff
    mesh(new T.TorusGeometry(1.812,.1,6,28), M.steel, RX,DY-.3,RZ1-2.6, rails); mesh(kit.rbox(.5,.5,.6,.1,.05), M.steel, RX+1.85,DY-.3,RZ1-2.6, rails);   // hose clamp
  })();
  const port = new T.Object3D(); port.position.set(RX, DY-.3, RZ1-2.9); rails.add(port); parts.port = port;
  const head = kit.group(rails, PV.x, PV.y, PV.z); parts.head = head;
  // Photo fit relative to the bed and fence. Keep the cutting pose just below the insert.
  const RAISE=.9, c0=Math.cos(RAISE), s0=Math.sin(RAISE);
  const reach=8.43+hingeBack;
  const A={y:5.54*c0-reach*s0,z:reach*c0+5.54*s0};
  const MO={y:A.y-2.145*c0+9.94*s0,z:A.z-2.145*s0-9.94*c0};
  const DOWN=Math.asin((5.77-7.32)/Math.hypot(A.y,A.z))-Math.atan2(A.y,A.z);

  // blade
  // Karl's blade: red-coated plate (Diablo-style), 60 grey carbide teeth, expansion slots, bright steel round the arbor
  const bladeCv = kit.canvas(1024,1024,(g,w,h)=>{ g.clearRect(0,0,w,h); g.translate(w/2,h/2); const R=508, n=60;
    g.fillStyle='#bfc2c7'; g.beginPath();
    for(let i=0;i<n;i++){ const a=i/n*PI*2, a1=(i+.12)/n*PI*2, a2=(i+.62)/n*PI*2, a3=(i+.98)/n*PI*2;
      g.lineTo(Math.cos(a)*(R-30),Math.sin(a)*(R-30)); g.lineTo(Math.cos(a1)*(R-4),Math.sin(a1)*(R-4)); g.lineTo(Math.cos(a2)*(R-6),Math.sin(a2)*(R-6)); g.lineTo(Math.cos(a3)*(R-34),Math.sin(a3)*(R-34)); }
    g.closePath(); g.fill();
    g.fillStyle='#ef202b'; g.beginPath(); g.arc(0,0,R-62,0,PI*2); g.fill();
    g.fillStyle='#6d7178'; for(let i=0;i<n;i++){ const a=(i+.12)/n*PI*2, a2=(i+.62)/n*PI*2; g.beginPath(); g.moveTo(Math.cos(a)*(R-4),Math.sin(a)*(R-4)); g.lineTo(Math.cos(a2)*(R-6),Math.sin(a2)*(R-6)); g.lineTo(Math.cos(a2)*(R-24),Math.sin(a2)*(R-24)); g.lineTo(Math.cos(a)*(R-20),Math.sin(a)*(R-20)); g.closePath(); g.fill(); }
    g.strokeStyle='#5a5d63'; g.lineWidth=6; for(let i=0;i<5;i++){ const a=i/5*PI*2; g.beginPath(); g.moveTo(Math.cos(a)*(R-34),Math.sin(a)*(R-40)); g.lineTo(Math.cos(a+.05)*(R-110),Math.sin(a+.05)*(R-110)); g.stroke(); g.beginPath(); g.arc(Math.cos(a+.05)*(R-114),Math.sin(a+.05)*(R-114),7,0,PI*2); g.stroke(); }
    g.fillStyle='#c9ccd1'; g.beginPath(); g.arc(0,0,150,0,PI*2); g.fill();
    g.fillStyle='#f2f2f2'; g.font='italic 800 44px Arial, sans-serif'; g.textAlign='center'; g.fillText('12" x 60T', 0, -190); g.font='700 30px Arial, sans-serif'; g.fillText('FRAMING', 0, 220); });
  const BLD = new T.MeshStandardMaterial({map:kit.tex(bladeCv), color:'#ffffff', roughness:.35, metalness:.3, emissive:'#92111b', alphaTest:.5, side:T.DoubleSide});
  // Use the same tooth outline for the cut edge and the printed faces.
  const teeth=[];
  for(let i=0;i<60;i++)for(const [shift,radius] of [[0,478],[.12,504],[.62,502],[.98,474]]){
    const a=(i+shift)*2*PI/60,r=6*radius/512;
    teeth.push([r*Math.cos(a),-r*Math.sin(a)]);
  }
  const disc=side(poly(teeth),-.045,.045,0),uv=disc.attributes.uv,pos=disc.attributes.position;
  for(let i=0;i<pos.count;i++)uv.setXY(i,.5+pos.getZ(i)/12,.5+pos.getY(i)/12);
  parts.blade=mesh(disc,[BLD,MACH],0,A.y,A.z,head);
  mesh(kit.cyl(1.25,.5,'x',24), DKST, .1,A.y,A.z, head);                                                 // inner flange

  // Upper guard angles run from forward toward up in head-local space.
  (function(){
    const R=6.21, a0=1*PI/180, a1=123*PI/180, hub=1.55;
    // The left casting ends just behind the outer lip.
    const aL = -6*PI/180, s = new T.Shape(); s.moveTo(Math.cos(aL)*R, Math.sin(aL)*R); s.absarc(0,0,R,aL,a1,false);
    s.quadraticCurveTo(-2.5,4.12,-1.19,3.55);s.quadraticCurveTo(-.58,3.13,Math.cos(a1)*hub, Math.sin(a1)*hub); s.absarc(0,0,hub,a1,aL,true); s.closePath();
    const ug = kit.group(head, 0,A.y,A.z); parts.upperGuard = ug;
    mesh(side(s, -.92, -.5, .12, 40), CAST, 0,0,0, ug);
    const rb = new T.Shape(); rb.moveTo(Math.cos(a0)*R, Math.sin(a0)*R); rb.absarc(0,0,R,a0,a1,false); rb.bezierCurveTo(-2.03,4.03,-.01,3.12,Math.cos(a1)*hub, Math.sin(a1)*hub); rb.absarc(0,0,hub,a1,a0,true); rb.closePath();
    mesh(side(rb, .68, 1.0, .1, 40), CAST, 0,0,0, ug);
    [[.5,5.6],[2.2,5.0],[-1.2,5.6],[-3.4,4.8]].forEach(q=> mesh(kit.cyl(.28,.25,'x',10), CAST, 1.1,q[1],q[0], ug));   // bolt bosses
    // Small clear light housing visible over the front edge of the guard.
    const pod=kit.group(ug,0,-1.89,6.12);pod.rotation.x=.18;
    const nose=poly([[4.6,2.13],[5.76,2.05],[6.65,.74],[6.72,-.03],[6.41,-.27],[5.89,.36],[4.6,1.42]]);
    mesh(side(nose,-.66,.66,.14),CAST,0,0,0,ug);
    mesh(kit.rbox(1.52,2.38,.46,.17,.08),CASTD,0,0,0,pod);
    mesh(kit.rbox(.87,1.19,.25,.11,.05),BLK,0,-.04,.23,pod);
    mesh(kit.rbox(.79,1.34,.17,.07,.03),REDP,0,-.04,.36,pod);
    const stamp=kit.canvas(128,192,g=>{
      g.fillStyle='#a32c22';g.fillRect(0,0,128,192);g.fillStyle='#2d2422';g.textAlign='center';
      g.font='900 26px Arial';g.fillText('DANGER',64,34);g.lineWidth=7;g.strokeStyle='#332728';
      g.beginPath();g.arc(64,116,46,0,2*PI);g.moveTo(29,81);g.lineTo(99,151);g.stroke();
      for(let j=0;j<4;j++)g.fillRect(43+j*10,91-(j%2)*7,7,46);g.fillRect(42,121,39,22);
    });
    const tag=plane(stamp,.71,1.13);tag.position.set(0,0,.463);pod.add(tag);
    mesh(kit.rbox(1.12,1.61,.41,.18,.07),new T.MeshStandardMaterial({color:0xdfe4e9,transparent:true,opacity:.45,roughness:.24}),0,0,.35,pod);
    // Rounded shoulder on the fixed cover.
    const rim = new T.LatheGeometry([[6.04,-.99],[6.2,-.95],[6.29,-.79],[6.32,-.48],[6.32,.47],[6.28,.76],[6.17,.9],[6.04,.91]].map(p=>new T.Vector2(...p)),48,a0,a1-a0).rotateZ(PI/2);
    mesh(rim, new T.MeshStandardMaterial({color:'#aaa9a8',roughness:.55,metalness:.45,side:T.DoubleSide}),0,0,0,ug);
    const edge=new T.TorusGeometry(6.255,.125,6,32,a1-.17).rotateZ(.17).rotateY(-PI/2);
    mesh(edge,DKST,.76,0,0,ug);
    // left face: yellow DEWALT crescent
    const cv = kit.canvas(1024,1024,(c,w,h)=>{ c.clearRect(0,0,w,h); const k=w/14; c.translate(w/2,h/2);
      // Straight wordmark in a tapered crescent, aligned with the chord.
      c.rotate(.026);
      c.scale(k,k);
      c.beginPath();c.moveTo(-3.96,-4.72);c.quadraticCurveTo(-4.12,-4.96,-3.46,-5.32);
      c.bezierCurveTo(-1.8,-6.48,1.55,-6.71,3.66,-5.07);
      c.quadraticCurveTo(4.25,-4.57,3.49,-4.54);c.lineTo(-3.68,-4.54);c.closePath();
      c.fillStyle='#ffbd08';c.fill();c.lineWidth=.035;c.strokeStyle='#353535';c.stroke();
      c.translate(0,-5.29);c.scale(.01,.01);c.fillStyle='#111';
      c.fillRect(-211,-66,422,11);c.fillRect(-211,54,422,11);logo(c,0,43,114,'#111');
    });
    const p = plane(cv, 13.8,13.8,{transparent:true}); p.rotation.y = -PI/2; p.position.set(-.935,A.y,A.z); head.add(p);
    // Stamped cover, pivot bushing and slotted black link, drawn in the raised side elevation.
    const cover=kit.group(ug); cover.rotation.x=RAISE;
    cover.position.z=-.35;cover.position.y=.34;
    const plate=new T.Shape();
    plate.moveTo(-1.15,-2.84);plate.bezierCurveTo(1.55,-3.99,3.94,-1.39,3.34,1.17);
    plate.quadraticCurveTo(3.08,2.47,1.4,3.68);plate.quadraticCurveTo(1,4.04,.64,3.72);
    plate.lineTo(-.84,2.32);plate.bezierCurveTo(-2.82,2.25,-2.85,.46,-1.65,-.35);
    plate.lineTo(-.88,-.9);plate.closePath();
    mesh(side(plate,-1.34,-1.04,.075,9),MACH,0,0,0,cover);
    const arrow=poly([[-.02,-2.06],[.46,-1.78],[.36,-1.98],[1.01,-1.9],[1.48,-1.7],[1.54,-1.85],[1.05,-2.06],[.36,-2.15],[.53,-2.37]]);
    mesh(side(arrow,-1.37,-1.33,.011),CAST,0,0,0,cover);
    for(const [r,x,m] of [[.87,-1.34,CASTD],[.73,-1.44,BLK],[.46,-1.53,DKST]])
      mesh(kit.cyl(r,.18,'x',24),m,x,.8,.1,cover);
    for(const [z,y] of [[3.75,.05],[2.54,-2.78],[-.2,-3.77],[2.32,2.94],[-1.78,-.07]]){
      mesh(kit.cyl(.165,.1,'x',12),MACH,-1.1,y,z,cover);
      mesh(kit.cyl(.074,.11,'x',6),DKST,-1.13,y,z,cover);
    }
    const link=poly([[-3.21,-.65],[-1.04,-.7],[.6,1.67],[.85,1.89],[1.16,1.86],[1.37,1.6],[1.32,1.29],[-.36,-1.31],[-.74,-1.58],[-3.18,-1.54]]);
    const slot=hull([[-.56,-.82,.19],[.96,1.51,.19]]);
    link.holes.push(new T.Path(slot.getPoints()));
    mesh(side(link,-1.92,-1.67,.065),BLK,0,0,0,cover);
    mesh(side(hull([[-2.8,-1.07,.49],[-3.42,-1.32,.44],[-reach+1.13,-5.62,.37]]),-1.91,-1.65,.065),BLK,0,0,0,cover);
    for(const [z,y] of [[-.43,-.64],[-3.22,-1.23],[-reach+1.13,-5.62]]){
      mesh(kit.cyl(.29,.6,'x',16),M.steel,-1.76,y,z,cover);
      mesh(kit.cyl(.17,.2,'x',6),DKST,-2.05,y,z,cover);
    }
  })();

  // Smoked guard rolls over the outside of the fixed metal casing.
  const lower=kit.group(head,0,A.y,A.z); parts.lowerGuard=lower;
  (function(){
    const R=6.41,t0=145*PI/180,len=223*PI/180;
    // Sweep a radiused cross section. Fade the tint toward the central window.
    const profile=[[2.28,-.97,.95],[4.13,-1.02,.98],[5.84,-1.07,.94],[6.16,-1.02,.87],
      [6.34,-.86,.8],[R,-.54,.74],[R,.56,.73],[6.34,.88,.85],[6.18,1.09,.88],
      [6.06,1.18,.89],[5.6,1.22,.84],[4.53,1.22,.73],[4.03,1.2,.63],
      [3.86,1.18,.39],[3.35,1.16,.34],[1.4,1.13,.31]];
    const points=[],colors=[],idx=[],stride=profile.length;
    for(let i=0;i<=66;i++){
      const u=i/66;
      profile.forEach(([r,x,alpha],j)=>{
        const a=t0+u*len+(1-u)**9*(r-4)*.083-u**12*Math.max(0,5.9-r)*.064;
        points.push(x,r*Math.sin(a),r*Math.cos(a));colors.push(1,1,1,alpha);
        const k=i*stride+j;
        if(i&&j)idx.push(k-stride-1,k-1,k,k-stride-1,k,k-stride);
      });
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(points,3));
    g.setAttribute('color',new T.Float32BufferAttribute(colors,4));
    g.setIndex(idx);g.computeVertexNormals();
    const smoke=new T.MeshStandardMaterial({color:'#484247',emissive:0x191619,roughness:.32,vertexColors:true,transparent:true,depthWrite:false,side:T.DoubleSide});
    const shield=new T.Mesh(g,smoke);shield.renderOrder=2;lower.add(shield);
    // louvre ribs on the left face (real geometry): swept curves from the inner ring to the rim
    const RIBM = new T.MeshStandardMaterial({color:'#5b595b', emissive:0x232225, roughness:.28,metalness:.21});
    const rib = new T.BoxGeometry(.12,.095,2.05); rib.translate(0,0,1.02);
    const nl=47, il = new T.InstancedMesh(rib, RIBM, nl), o = new T.Object3D();
    for(let i=0;i<nl;i++){ const th=t0+.164+(i+.5)/nl*(len-.36); o.position.set(-1.105,Math.sin(th)*4.2,Math.cos(th)*4.2); o.rotation.set(-(th+.78),0,0); o.updateMatrix(); il.setMatrixAt(i,o.matrix); }
    il.castShadow=true; lower.add(il);
    // fine cross ribs on the rim band
    const rung=new T.BoxGeometry(1.62,.138,.134,3,1,1);
    const rp=rung.attributes.position;
    for(let j=0;j<rp.count;j++){
      const u=rp.getX(j)/.81;
      rp.setZ(j,rp.getZ(j)-.122*u*u);
    }
    rung.computeVertexNormals();
    const n=45, im = new T.InstancedMesh(rung, RIBM, n);
    for(let i=0;i<n;i++){ const th=t0+.43+(i+.5)/n*(len-.62); o.position.set(0,Math.sin(th)*(R+.03),Math.cos(th)*(R+.03)); o.rotation.set(-th,0,0); o.updateMatrix(); im.setMatrixAt(i,o.matrix); }
    lower.add(im);
    const roller=kit.group(lower);roller.rotation.x=-t0-.765;
    mesh(side(hull([[5.25,.32,.42],[6.46,-.31,.43]]),.93,1.2,.08),RIBM,0,0,0,roller);
    mesh(kit.cyl(.35,.56,'x',18),CASTD,1.14,-.31,6.46,roller);
    mesh(kit.cyl(.217,.16,'x',12),MACH,1.48,-.31,6.46,roller);
    mesh(kit.cyl(1.16,1.5,'x',28), CASTD, 0,0,0, lower);                                                     // hub
  })();

  // Motor dimensions measured from the end badge toward the gearbox.
  const motor=parts.motor=kit.group(head,-5.55,MO.y,MO.z);
  motor.rotation.x=RAISE;
  motor.scale.set(1.025,1.042,1.042);
  (function(){
    const motorPaint=kit.plastic('#e9a813',{roughness:.51,emissive:new T.Color('#65460a')});
    const graphite=kit.plastic('#434347',{roughness:.53,emissive:new T.Color('#1d1d20')});
    const recess=new T.MeshStandardMaterial({color:'#101014',roughness:.95,envMapIntensity:.05});
    const parting=kit.plastic('#99631a',{roughness:.58});
    const revolve=(profile,mat,n=40)=>mesh(kit.lathe(profile,n).rotateZ(-PI/2),mat,0,0,0,motor);
    // Smooth, very slightly flared barrel with a shoulder at the drive end.
    revolve([[0,1.11],[1.66,1.11],[1.75,1.17],[1.795,3.98],[1.82,4.12],
      [1.88,4.18],[1.88,4.3],[1.83,4.36],[1.81,5.61],[1.75,5.86],[1.55,6.03],[0,6.03]],motorPaint);
    revolve([[0,5.92],[1.55,5.92],[1.55,6.26],[1.43,6.38],[0,6.38]],CASTD,28);
    // Rounded end face, recessed vent bed and lip around the inset badge.
    revolve([[0,.039],[1.115,.039],[1.144,-.017],[1.208,-.017],[1.27,.021],
      [1.38,.082],[1.49,.21],[1.58,.39],[1.636,.58],[1.66,.79],[1.67,1.07],[0,1.07]],recess,52);
    revolve([[0,.74],[1.627,.74],[1.661,.91],[1.757,1.04],[1.779,1.21],[1.752,1.28],[0,1.28]],graphite);
    // The cap laps farther over the upper half of the moulding. Angles are
    // measured from the front around the axis in the raised position.
    function wrap(profile,a0,a1,steps,mat){
      const v=[],idx=[],k=profile.length;
      for(let i=0;i<=steps;i++){
        const a=a0+(a1-a0)*i/steps;
        for(const [x,r] of profile)v.push(x,r*Math.sin(a),r*Math.cos(a));
        if(i)for(let j=0;j<k-1;j++){
          const a=(i-1)*k+j,b=a+k;
          idx.push(a,a+1,b,b,a+1,b+1);
        }
      }
      const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(v,3));
      geo.setIndex(idx);geo.computeVertexNormals();
      mesh(geo,mat,0,0,0,motor);
    }
    // A shallow S-shaped step where the black cap meets the barrel.
    const ends=[[-.28,1.23],[-.15,1.25],[-.10,1.29],[-.08,1.45],[-.04,1.52],[.02,1.55]];
    for(let k=1;k<=22;k++)ends.push([.02+k*(PI-.04)/22,1.55]);
    ends.push([PI+.04,1.52],[PI+.08,1.45],[PI+.1,1.29],[PI+.15,1.25],[PI+.28,1.23]);
    const step=[],tri=[];
    ends.forEach(([a,l],i)=>{
      for(const [x,r] of [[.915,1.69],[1.053,1.783],[l-.04,1.803],[l,1.783],[l,1.723]])
        step.push(x,r*Math.sin(a),r*Math.cos(a));
      for(let j=0;i&&j<4;j++){
        const p=5*(i-1)+j;tri.push(p,p+1,p+5,p+5,p+1,p+6);
      }
    });
    const skirt=new T.BufferGeometry();skirt.setAttribute('position',new T.Float32BufferAttribute(step,3));skirt.setIndex(tri);skirt.computeVertexNormals();
    mesh(skirt,graphite,0,0,0,motor);
    // Individual ribs follow the crown over onto the end face. Two wider
    // unvented areas interrupt the regular run of narrow slots.
    const arc=[[.011,1.18],[.022,1.29],[.076,1.425],[.175,1.563],[.345,1.684],[.56,1.744],[.8,1.786],[1.026,1.818]];
    const section=poly(arc.concat([[1.026,1.61],[.6,1.55],[.28,1.39],[.11,1.18]]));
    const fin=ex(section,.105,0,3);fin.translate(0,0,-.0525);fin.rotateX(PI/2);
    const angles=[];
    for(let i=0;i<48;i++){
      const a=i*PI/24;
      if(Math.abs(Math.sin(a+.37))<.156)continue;
      angles.push(a);
    }
    const ribs=new T.InstancedMesh(fin,kit.plastic('#48484b',{roughness:.37,emissive:new T.Color('#222226')}),angles.length);
    angles.forEach((a,i)=>ribs.setMatrixAt(i,new T.Matrix4().makeRotationX(-a)));
    ribs.castShadow=true;ribs.receiveShadow=true;motor.add(ribs);
    for(const a of [-.37,PI-.37]){
      wrap(arc,a-.165,a+.165,4,graphite);
      const y=1.67*Math.sin(a),z=1.67*Math.cos(a);
      const plug=kit.group(motor,.595,y*1.04,z*1.04);
      plug.rotation.x=-a;
      mesh(kit.cyl(.15,.04,'z',12),recess,0,0,.015,plug);
      mesh(kit.cyl(.086,.045,'z',6),graphite,0,0,.019,plug);
    }
    // Broad top pad and split line across the yellow moulding.
    wrap([[.655,1.739],[.69,1.855],[.8,1.886],[1.49,1.9],[1.55,1.78]],.49,1.22,14,graphite);
    for(const a of [.49,1.221]){
      wrap([[.69,1.801],[.69,1.843],[1.5,1.87],[1.5,1.812]],a-.014,a+.007,2,recess);
    }
    for(const a of [.49,PI-.49]){
      wrap([[1.55,1.773],[4.13,1.832]],a-.011,a+.011,1,parting);
      wrap([[.52,1.764],[1.6,1.815]],a-.011,a+.011,1,recess);
    }
    for(const a of [.46,1.83,3.64,5.15]){
      const y=1.805*Math.sin(a),z=1.805*Math.cos(a);
      mesh(kit.cyl(.222,1.48,'x',12),motorPaint,4.92,y,z,motor);
      mesh(kit.cyl(.172,.057,'x',14),recess,4.165,y,z,motor);
      mesh(kit.cyl(.108,.065,'x',6),DKST,4.151,y,z,motor);
    }
    const inlet=kit.group(motor,4.67,1.56,.88);inlet.rotation.x=.47;
    mesh(kit.cyl(.41,.24,'y',18),motorPaint,0,.02,0,inlet);
    mesh(kit.cyl(.334,.27,'y',16),graphite,0,.21,0,inlet);
    mesh(kit.cyl(.25,.28,'y',16),BLK,0,.38,0,inlet);
    const cord=[ [4.67,1.87,1.02],[4.67,2.11,1.28],[4.73,2.38,1.94],[5.05,2.84,3.36],[5.87,2.62,4.88] ];
    mesh(kit.tube(cord,.149,{segments:19,radial:8}),BLK,0,0,0,motor);
    mesh(kit.tube([[4.51,1.53,-.71],[4.96,1.97,-.7],[5.72,2.25,-.42],[6.25,2.27,.27],[6.84,2.19,.93],[7.46,1.59,1.39]],.18,{segments:20,radial:8}),BLK,0,0,0,motor);
    const art=kit.canvas(384,384,(g,w,h)=>{
      g.translate(192,192);g.fillStyle='#ffbe0a';g.beginPath();g.arc(0,0,187,0,2*PI);g.fill();
      g.rotate(-.927);g.fillStyle='#101012';g.fillRect(-166,-61,332,10);g.fillRect(-166,52,332,10);
      logo(g,0,36,94,'#101012');
    });
    const badge=plane(art,2.346,2.346,{transparent:true});
    badge.rotation.y=-PI/2;badge.position.x=.016;motor.add(badge);
  })();

  // Open-web aluminium arm, spindle boss, and two ribs along the upper edge.
  const casting=kit.group(head,0,A.y,A.z);casting.rotation.x=RAISE;
  const spine=hull([[-reach,-5.54,1],[-9.85,-2.3,1.1],[-6.28,-.34,.69],[-2.67,.89,.54]]);
  mesh(side(spine,.47,1.31,.16),CAST,0,0,0,casting);
  // The motor tucks behind the diagonal cheek leading up from the pivot.
  const cheek=hull([[-reach+.06,-5.37,.83],[-4.33,.06,.74],[-2.82,.66,.48],[-7.02,-3.58,.4]]);
  mesh(side(cheek,-1.49,.64,.15),CAST,0,0,0,casting);
  const inset=hull([[-reach+.52,-5.1,.37],[-4.41,-.33,.42],[-3.14,.38,.21],[-7.03,-3.42,.22]]);
  mesh(side(inset,-1.54,-1.44,.035),CASTD,0,0,0,casting);
  for(const [z,y] of [[-reach,-5.54],[-reach+.97,-4.65],[-4.32,-1.23]]){
    mesh(kit.cyl(.274,.39,'x',14),CAST,-1.5,y,z,casting);
    mesh(kit.cyl(.156,.44,'x',6),DKST,-1.5,y,z,casting);
  }
  const stop=kit.group(casting,-2.07,-4.24,-6.44);stop.rotation.x=.59;
  mesh(new T.BoxGeometry(1.47,1.19,.13),MACH,0,0,0,stop);
  mesh(new T.BoxGeometry(1.47,.13,.67),CAST,0,-.55,.26,stop);
  mesh(kit.cyl(.17,.19,'z',8),M.steel,0,-.27,0,stop);
  mesh(new T.BoxGeometry(.09,1.16,.52),CAST,-.69,0,.21,stop);
  mesh(kit.tube([[-2.23,-5.61,-reach-.05],[-2.93,-5.43,-7.67],[-2.81,-4.64,-6.64],[-2.54,-4.21,-6.36]],.083,{segments:10,radial:6}),BLK,0,0,0,casting);
  const gear=new T.Shape();
  gear.moveTo(.79,.79);gear.lineTo(-.72,2.1);gear.quadraticCurveTo(-1.64,2.97,-3.56,1);
  gear.lineTo(-3.2,.82);gear.bezierCurveTo(-.94,1.61,-1.24,-1.12,0,-1.12);
  gear.absarc(0,0,1.12,-PI/2,PI/4,false);gear.closePath();
  mesh(side(gear,.66,2.12,.21,9),CAST,0,0,0,casting);
  const lug=hull([[0,0,.84],[-1.29,1.29,.64]],32);
  mesh(side(lug,2.03,2.78,.11),MACH,0,0,0,casting);
  mesh(side(hull([[-.05,.28,.32],[-1.1,1.31,.19]]),2.73,2.81,.025),CASTD,0,0,0,casting);
  for(const [z,y] of [[.15,-.21],[-1.38,1.11],[-.97,1.76]]){
    mesh(kit.cyl(.35,.44,'x',16),CAST,2.76,y,z,casting);
    mesh(kit.cyl(.196,.06,'x',12),CASTD,2.993,y,z,casting);
  }
  for(const [z,y] of [[3.76,4.83],[3.29,4.58],[.61,5.25],[-1.39,5.56],[-1.3,4.75],[1.25,1.05]]){
    mesh(kit.cyl(.228,.22,'x',14),CAST,1.05,y,z,casting);
    mesh(kit.cyl(.128,.05,'x',6),M.steel,1.18,y,z,casting);
  }
  // Cable follows the housing edge down to the pivot.
  mesh(kit.tube([[2.66,-2.8,-11],[2.52,-4.28,-11.48],[2.79,-4.64,-9.83],[2.69,-5.15,-reach-.59],[2.6,-6.36,-reach-.22],[1.3,-6.77,-reach+.82]],.128,{segments:24,radial:7}),M.rubber,0,0,0,casting);

  /* ---- right-side yellow housing (belt cover + gear case cover) and the D-handle, DWS780 ----
     Laid out in the RAISED pose as seen in saw-left-quarter.jpg, relative to the arbor: U(dz,dy) turns a raised-pose
     offset (dz forward, dy up) into head-local (z,y). The housing is a sculpted shell: fat rounded top end (handle,
     XPS tag, black vent cap) just behind the top of the guard, narrowing down and back to the motor. */
  const cR = Math.cos(RAISE), sR = Math.sin(RAISE);
  const U = (dz,dy)=>[A.z + dy*sR + dz*cR, A.y + dy*cR - dz*sR];
  const UD = (dz,dy)=>[dy*sR + dz*cR, dy*cR - dz*sR];                    // direction only
  const HC = (list)=>list.map(q=>{ const u=U(q[0],q[1]); return [u[0],u[1],q[2]]; });
  function faceX(m, x, at, dir){ const d=UD(dir[0],dir[1]); const xa=new T.Vector3(0,d[1],d[0]).normalize(), za=new T.Vector3(1,0,0), ya=new T.Vector3().crossVectors(za,xa);
    m.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(xa,ya,za)); const u=U(at[0],at[1]); m.position.set(x,u[1],u[0]); head.add(m); return m; }
  (function(){

    // Raised coordinates, z forward and y above the spindle. Two shells meet
    // along a recessed parting line. The lower contour clears the round casting.
    function profile(points){
      const curve=new T.CatmullRomCurve3(points.map(([z,y])=>new T.Vector3(z,y,0)),true);
      return poly(curve.getPoints(points.length*4).slice(0,-1).map(p=>U(p.x,p.y)));
    }
    const shell=profile([[-1.1,3.5],[-2.6,3.6],[-3.6,2.25],[-5.6,1.35],[-8.14,.31],[-8.96,.69],[-9.49,.66],[-11.22,-.45],[-12.14,-1.87],[-11.85,-3.21],[-10.54,-4.31],[-9.66,-4.23],[-4.72,-2.05],[-3.99,-1.58],[-2.51,.31],[-.85,1.9]]);
    parts.beltCover=mesh(side(shell,1.05,2.36,.36),YEL,0,0,0,head);
    mesh(side(shell,2.39,3.78,.39),YEL,0,0,0,head);
    mesh(side(shell,2.32,2.43,.04),DKST,0,0,0,head);
    const collar=profile([[-.6,1.95],[-.35,3.85],[-1,4.45],[-2.85,4.5],[-4.35,3.65],[-5.1,2.35],[-4.35,1.95],[-2.75,2.65],[-1.85,1.65]]);
    mesh(side(collar,1.08,3.58,.32),YEL,0,0,0,head);
    const panel=profile([[-2.19,1.63],[-3.12,1.85],[-4.14,1.04],[-9.44,-1.05],[-9.82,-1.48],[-9.63,-2.56],[-9.15,-3.12],[-8.67,-3.09],[-4.1,-1.28],[-3.63,-.58],[-2.34,.61]]);
    mesh(side(panel,3.59,3.936,.13),YEL,0,0,0,head);
    const amber=kit.plastic('#874909',{roughness:.65});
    for(const [z,y,r,x] of [[-1.55,2.53,.359,3.79],[-3.04,1.02,.224,3.95],[-11.23,-2.36,.228,3.79]]){
      const u=U(z,y);
      const ring=new T.LatheGeometry([[r*.54,0],[r*.84,.028],[r,.076],[r+.068,.071],[r+.14,-.064]].map(p=>new T.Vector2(...p)),20).rotateZ(-PI/2);
      mesh(ring,YEL,x,u[1],u[0],head);
      mesh(kit.cyl(r*.93,.031,'x',20),amber,x+.019,u[1],u[0],head);
    }
    const split=[[-1.16,4.29],[-1.9,3.9],[-2.43,3.23],[-3.06,2.58],[-3.61,2.16],[-4.18,1.8]].map(([z,y])=>{
      const p=U(z,y);return [z> -2.1?3.55:3.762,p[1],p[0]];
    });
    mesh(kit.tube(split,.032,{segments:17,radial:6}),DKST,0,0,0,head);
    mesh(side(hull(HC([[-3.14,3.42,.47],[-4.45,3.14,.36]])),3.32,4.29,.15),YEL,0,0,0,head);
    const boss=U(-2.4,3.29);
    mesh(new T.SphereGeometry(.381,16,10),YEL,3.62,boss[1],boss[0],head);
    const badge=kit.canvas(512,160,(g,w,h)=>{
      g.clearRect(0,0,w,h);g.fillStyle='#161515';
      g.fillRect(21,7,470,14);g.fillRect(21,137,470,14);logo(g,252,120,124,'#111');
    });
    faceX(plane(badge,5.31,1.76,{transparent:true}),3.95,[-6.85,-1.04],[-1,-.404]);
    mesh(side(hull(HC([[-3.92,3.89,.76],[-5.07,2.23,.76]])),4.04,5.49,.31),YEL,0,0,0,head);
    faceX(plane(kit.canvas(256,96,(g,w,h)=>{g.fillStyle='#151515';g.fillRect(0,0,w,h);g.fillStyle='#ffca1c';g.font='italic 900 67px Arial';g.textAlign='center';g.fillText('XPS',128,63);g.font='bold 14px Arial';g.fillText('CUTLINE SYSTEM',128,83);}),2.22,1.007),5.51,[-4.49,3.03], [.56,.83]);
    // black carry grip arching over the back of the housing
    const cp = [[-4.3,3.38],[-5.68,3.72],[-6.53,3.15],[-8.04,.54],[-8.5,.1]].map(q=>{ const u=U(q[0],q[1]); return [4.05,u[1],u[0]]; });
    parts.carryHandle = mesh(kit.tube(cp, .477, {segments:36, radial:10}), BLK, 0,0,0, head);
  })();


  // D grip lofted along the inclined handle plane. Vary the cross section
  // through the heel, narrow posts and broad rounded palm rest.
  (function(){
    const h=parts.handle=kit.group(head,0,A.y,A.z); h.rotation.x=RAISE; h.position.x=.07; h.scale.set(.955,.954,1);
    const path=new T.CatmullRomCurve3([
      [1.56,4.8,.62],[1.58,5.34,.4],[1.71,7.86,.35],[1.98,8.21,.57],
      [3.27,8.3,.79],[5.97,8.18,.76],[6.33,8.03,.44],[6.07,6.13,.39],
      [5.91,6.07,.63],[4.06,5.05,.89],[2.83,5.01,.86]
    ].map(q=>new T.Vector3(...q)),true);
    const verts=[],idx=[],N=96,K=16,slope=.615,L=Math.hypot(1,slope);
    const round=x=>Math.sign(x)*Math.pow(Math.abs(x),.54);
    for(let i=0;i<N;i++){
      const p=path.getPoint(i/N),d=path.getTangent(i/N),len=Math.hypot(d.x,d.y*L);
      for(let j=0;j<K;j++){
        const a=2*PI*j/K,u=round(Math.cos(a))*p.z,v=round(Math.sin(a))*(.53+.48*p.z);
        verts.push(p.x-d.y*L*u/len,p.y+(d.x*u/len-slope*v)/L,-2.42+slope*(p.y-4)+(slope*d.x*u/len+v)/L);
        const a0=i*K+j,b=i*K+(j+1)%K,c=(a0+K)%(N*K),e=(b+K)%(N*K);
        idx.push(a0,b,c,b,e,c);
      }
    }
    const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(verts,3));geo.setIndex(idx);geo.computeVertexNormals();
    mesh(geo,YEL,0,0,0,h);
    // Fine parting lines along the outside and inside of the moulded grip.
    for(const j of [0,K/2]){
      const seam=[];
      for(let i=0;i<N;i++)seam.push(new T.Vector3().fromArray(verts,(i*K+j)*3));
      const curve=new T.CatmullRomCurve3(seam,true);
      mesh(new T.TubeGeometry(curve,96,.022,5,true),kit.plastic('#ca870c'),0,0,0,h,false);
    }
    mesh(kit.rbox(1.75,.45,1.03,.21,.12),BLK,3.23,7.47,-.32,h).rotation.x=.46;
    mesh(kit.rbox(.65,.45,.65,.15,.1),BLK,3.93,7.34,-.32,h);
    // Follow the same surface as the palm rest through its rounded ends.
    for(const j of [3,4,5]){
      const ridge=[];
      for(let i=28;i<=42;i++)ridge.push(new T.Vector3().fromArray(verts,(i*K+j)*3));
      mesh(new T.TubeGeometry(new T.CatmullRomCurve3(ridge),15,.032,6),YEL,0,0,0,h);
    }
  })();

  // dust chute (black) behind the blade, feeding the duct under the rails
  mesh(kit.tube([[.35,A.y+1.6,A.z-5.6],[.35,.6,2.4],[.2,.9,-.2]], 1.1, {segments:20, radial:12}), BLK, 0,0,0, head);

  /* ---------- flex hose to the wall duct ---------- */
  const hoseMat = (function(){ const bt = kit.tex(kit.textures.rib(), false); bt.wrapS = bt.wrapT = T.RepeatWrapping; bt.repeat.set(60,1); return new T.MeshStandardMaterial({color:'#b6aa91', roughness:.62, metalness:0, bumpMap:bt, bumpScale:.32}); })();
  const HE = opts.hoseEnd || [26, 84, FZ-20];
  // the hose leaves the rubber cuff at the rail-end port straight back, sags a little toward the wall and turns up to the
  // duct drop on the right (saw-front, saw-left-quarter, saw-right-quarter)
  let hose = null; const hv = new T.Vector3();
  function hoseUpdate(){ if(opts.hose === false) return;
    group.updateMatrixWorld(true); port.getWorldPosition(hv); group.worldToLocal(hv);
    const end = new T.Vector3(HE[0],HE[1],HE[2]), p0 = hv.clone();
    const corner=opts.hoseEnd ? Math.max(p0.z-2.24,Math.min(p0.z-.47,end.z-.44)) : p0.z-2.65;
    const p1 = new T.Vector3(p0.x+.66,p0.y-.41,corner), p2 = new T.Vector3(p0.x+6.9,p0.y-3.65,corner);
    const p3 = new T.Vector3((p2.x+end.x)/2+1.25, p0.y+1.55, (corner+end.z)*.5), p4 = new T.Vector3(end.x, end.y-12, end.z), p5 = new T.Vector3(end.x, end.y-5, end.z);
    const route=new T.CatmullRomCurve3([p0,p1,p2,p3,p4,p5,end]);
    const ridges=Math.round(route.getLength()/1.02),n=ridges*4;
    const g=new T.TubeGeometry(route,n,2,12,false);
    const points=g.attributes.position,normals=g.attributes.normal;
    for(let i=0;i<=n;i++){
      const offset=[.064,-.034,-.069,-.034][i%4];
      for(let j=0;j<=12;j++){
        const k=i*13+j;
        points.setXYZ(k,points.getX(k)+offset*normals.getX(k),points.getY(k)+offset*normals.getY(k),points.getZ(k)+offset*normals.getZ(k));
      }
    }
    g.computeVertexNormals();
    if(hose){ hose.geometry.dispose(); hose.geometry = g; } else { hose = mesh(g, hoseMat, 0,0,0, group); parts.hose = hose; } }

  /* ---------- merge static meshes by material (draw calls) ----------
     Every named part (and every moving group) is a boundary: the meshes under it, down to the next boundary, are baked
     into one mesh per material + shadow flags, in the boundary's own space. Named meshes and instanced meshes stay. */
  (function mergeStatic(){
    const bounds = new Set(Object.values(parts).filter(o=>o && o.isObject3D)); bounds.add(group); bounds.add(saw);
    const keepMesh = new Set(Object.values(parts).filter(o=>o && o.isMesh));
    const inv = new T.Matrix4(), rel = new T.Matrix4(), nm = new T.Matrix3();
    group.updateMatrixWorld(true);
    function toFlat(geo, m){ let g = geo.index ? geo.toNonIndexed() : geo.clone(); const out = new T.BufferGeometry();
      const p = g.attributes.position.clone(); p.applyMatrix4(m); let n = g.attributes.normal ? g.attributes.normal.clone() : null;
      if(!n){ g.computeVertexNormals(); n = g.attributes.normal.clone(); } nm.getNormalMatrix(m); n.applyNormalMatrix(nm);
      const uv = g.attributes.uv ? g.attributes.uv.clone() : new T.BufferAttribute(new Float32Array(p.count*2),2);
      if(m.determinant() < 0){ [p,n,uv].forEach(a=>{ const s=a.itemSize, arr=a.array; for(let i=0;i<a.count;i+=3){ for(let k=0;k<s;k++){ const t=arr[(i+1)*s+k]; arr[(i+1)*s+k]=arr[(i+2)*s+k]; arr[(i+2)*s+k]=t; } } }); }
      out.setAttribute('position',p); out.setAttribute('normal',n); out.setAttribute('uv',uv); if(g!==geo) g.dispose(); return out; }
    bounds.forEach(B=>{
      const buckets = new Map(); inv.copy(B.matrixWorld).invert();
      (function walk(o){ o.children.forEach(c=>{ if(bounds.has(c)) return;
        if(c.isMesh && !c.isInstancedMesh && !Array.isArray(c.material) && !keepMesh.has(c) && c.children.length===0){
          const key = c.material.uuid+'|'+c.castShadow+'|'+c.receiveShadow+'|'+c.renderOrder;
          if(!buckets.has(key)) buckets.set(key, {mat:c.material, cast:c.castShadow, rec:c.receiveShadow, ro:c.renderOrder, list:[]});
          buckets.get(key).list.push(c); }
        else walk(c); }); })(B);
      buckets.forEach(b=>{ if(b.list.length < 2) return;
        const geos = b.list.map(c=>{ rel.multiplyMatrices(inv, c.matrixWorld); return toFlat(c.geometry, rel); });
        let total = 0; geos.forEach(g=> total += g.attributes.position.count);
        const P = new Float32Array(total*3), N = new Float32Array(total*3), U = new Float32Array(total*2); let o3 = 0;
        geos.forEach(g=>{ P.set(g.attributes.position.array, o3*3); N.set(g.attributes.normal.array, o3*3); U.set(g.attributes.uv.array, o3*2); o3 += g.attributes.position.count; g.dispose(); });
        const mg = new T.BufferGeometry(); mg.setAttribute('position', new T.BufferAttribute(P,3)); mg.setAttribute('normal', new T.BufferAttribute(N,3)); mg.setAttribute('uv', new T.BufferAttribute(U,2));
        b.list.forEach(c=>{ c.parent.remove(c); c.geometry.dispose(); });
        const m = new T.Mesh(mg, b.mat); m.castShadow = b.cast; m.receiveShadow = b.rec; m.renderOrder = b.ro; B.add(m); });
    });
  })();

  // The shop photos show the table square to the fence.
  const MIT = (opts.miter || 0) * PI/180;
  const mit = kit.group(saw); parts.miter = mit; [turn, yoke, rails].forEach(o=> mit.add(o)); mit.rotation.y = MIT;

  function animate(t){ t = Math.max(0, Math.min(1, t||0));
    head.rotation.x = -RAISE*(1-t)-DOWN*t;
    lower.rotation.x = -2.65*t;
    hoseUpdate(); }
  animate(0);

  return { group, parts, animate,
    dims:{ model:'DeWalt DWS780', w:23, h:19.5, d:32.3, bed:TOP, baseBottom:Y0, fenceZ:FZ, baseW:22.4, fenceH:4.04, tableDia:12.4, blade:12, pivot:[0,Y0+PV.y,FZ+PV.z+SLIDE], port:[RX,Y0+DY-.3,FZ+RZ1-2.9+SLIDE], shelf:{x0:SX0,x1:SX1,z0:SZ0,z1:SZ1,top:SY} },
    notes:'DeWalt DWS780 (12 in double bevel sliding compound, XPS light) as in the APS shop photos of 2026-12-15. Overall W 23 x D 32.3 x H 19.5 in (DeWalt Canada spec); internal sizes scaled from the photos. See miter-saw.notes.md.' };
};

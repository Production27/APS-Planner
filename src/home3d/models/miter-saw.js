/* DeWalt DWS780 12 in double-bevel SLIDING compound miter saw (XPS cut-line light), as in APS's shop
   (refs/new-1215/saw-front.jpg, saw-left-quarter.jpg, saw-right-quarter.jpg), on the charcoal steel saw shelf between the
   EasyFrame tables, with the white bridge plates, the e-stop box and the 4 in flex dust hose to the rail-end port.
   See miter-saw.notes.md for the identification, sources and dimensions.

   opts: { hose:true,            draw the flex hose from the rear rail bracket port up to the wall duct
           hoseEnd:[x,y,z],      where the hose ends (group coords), default [20,68,-28]
           stand:true,           the shelf the saw sits on (+ riser extrusions, white bridge plates, e-stop box)
           legs:true,            two plain grey legs under the shelf so it stands by itself (turn off in the line)
           top:36,               height of the saw table surface = EasyFrame table top
           arborHeight:5.77,    spindle height above the bed at full stroke
           slide:-.5,           head carriage position on the rails, inches (default -.5 = as in the photos; + pulls it forward)
           bevel:0,             degrees about the kerf, positive leans toward motor side, range -49..49
           miter:0, fenceSlide:0 miter angle (deg, + swings the arm to the right); tall fences slid out (in, or [left,right]) }
   Operator side is +Z. Blade plane is x=0. Motor on the left (-X), belt cover + handle on the right (+X).
   dims.fenceZ = group z of the fence face; dims.bed = table surface height.
   animate(t): 0 = head up (rest, as in the photos) .. 1 = head fully down, lower guard retracted.
   parts: stand, bridge, estop, base, turntable, fenceL, fenceR, yoke, rails (slide carriage), head, blade, upperGuard,
          lowerGuard, motor, beltCover, carryHandle, handle, port, hose, miter */
APS3D.models['miter-saw'] = function*(T, kit, opts){
  opts = opts || {};
  const M = kit.mat, mesh = kit.mesh, PI = Math.PI;
  const TOP = opts.top || 36, TB = 3.5, Y0 = TOP - TB, FZ = -4, FSO = opts.fenceSlide == null ? [0, 0] : [].concat(opts.fenceSlide), FSL = FSO[0], FSR = FSO.length > 1 ? FSO[1] : FSO[0];
  const group = new T.Group(), parts = {};

  /* ---------- local helpers ---------- */
  function poly(pts){ const s = new T.Shape(); pts.forEach((p,i)=> i ? s.lineTo(p[0],p[1]) : s.moveTo(p[0],p[1])); s.closePath(); return s; }
  function ex(shape, d, b, cs){ b = b<.026?0:(b||0); const g = new T.ExtrudeGeometry(shape,{depth:d-2*b, bevelEnabled:b>0, bevelSize:b, bevelThickness:b, bevelOffset:-b, bevelSegments:b<.16?1:2, curveSegments:cs>6?cs:b<.052?Math.min(cs||3,3):cs||5}); g.translate(0,0,b); return g; }
  // shape drawn in (z,y), solid from x0 to x1
  function side(shape, x0, x1, b, cs){ const g = ex(shape, x1-x0, b, cs); g.rotateY(-PI/2); g.translate(x1,0,0); return g; }
  // shape drawn in (x,z), solid from y0 to y1
  function top(shape, y0, y1, b, cs){ const g = ex(shape, y1-y0, b, cs); g.rotateX(PI/2); g.translate(0,y1,0); return g; }
  // shape drawn in (x,y), solid from z0 to z1
  function front(shape, z0, z1, b, cs){ const g = ex(shape, z1-z0, b, cs); g.translate(0,0,z0); return g; }
  // Reduce tessellation on small fillets and hidden corners.
  function rounded(w,h,d,r=.25,b=Math.min(.25,r)){
    b=Math.min(b,w/2-.01,h/2-.01,d/2-.01);
    return ex(kit.rshape(w,h,r),d,b,r>.3?3:r>.1?2:1).center();
  }
  // convex hull of circles [[u,v,r],...] -> Shape (rounded organic outlines)
  function hull(circles, n){ n = n||16; const pts = [];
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
  const FENCE=new T.MeshStandardMaterial({color:0xb8bbc1,map:grain,metalness:.38,roughness:.48,emissive:0x2e2d2d});
  const castTex = kit.tex(kit.canvas(256,256,(g,w,h)=>{ g.fillStyle='#808080'; g.fillRect(0,0,w,h); const id=g.getImageData(0,0,w,h), d=id.data; for(let i=0;i<d.length;i+=4){ const n=(kit.rnd()-.5)*70; d[i]+=n; d[i+1]+=n; d[i+2]+=n; } g.putImageData(id,0,0); }), false);
  castTex.wrapS = castTex.wrapT = T.RepeatWrapping; castTex.repeat.set(.6,.6);
  const CAST = new T.MeshStandardMaterial({color:'#a6a6a4', emissive:0x545457, roughness:.52, metalness:.28, bumpMap:castTex, bumpScale:.25});      // sand-cast aluminium
  const CASTD = new T.MeshStandardMaterial({color:'#686c71', roughness:.7, metalness:.3, bumpMap:castTex, bumpScale:.2});        // shadowed hollows in the castings
  const MACH = new T.MeshStandardMaterial({color:'#bcbdbf', emissive:0x494949, roughness:.46, metalness:.33});                                        // machined aluminium faces
  const DKST = new T.MeshStandardMaterial({color:'#3b3d42', roughness:.5, metalness:.51, emissive:0x19191b});
  const REDP = kit.plastic('#d21f26',{roughness:.4});
  const SHELF = kit.paint('#72747a',{roughness:.62,emissive:new T.Color('#262629')});                                           // charcoal powder-coat shelf
  const HDPE = new T.MeshStandardMaterial({color:'#dedfe1', roughness:.55, metalness:0});                                       // white bridge plates

  /* =====================================================================================
     STAND: charcoal steel shelf between the EasyFrame tables with a folded front edge, aluminium riser extrusions under
     the saw feet, white plastic bridge plates level with the saw table on both sides, the e-stop box (saw-front.jpg)
     ===================================================================================== */
  // Uneven spans need centripetal interpolation at the short bends.
  function leadTube(points,r){
    const c=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)));
    const tube=new T.TubeGeometry(c,41,r,6),pos=tube.attributes.position;
    // Flatten only the soft jacket where it rests on the floor.
    for(let i=0;i<pos.count;i++)if(pos.getY(i)<0)pos.setY(i,0);
    tube.computeVertexNormals();return tube;
  }
  const SX0 = -17.5, SX1 = 31, SZ0 = FZ-7, SZ1 = FZ+21.5, SY = Y0-1;       // shelf top 1 in under the saw base (riser extrusions)
  if(opts.stand !== false){
    const st = kit.group(group); parts.stand = st;
    const w = SX1-SX0, d = SZ1-SZ0, cx = (SX0+SX1)/2, cz = (SZ0+SZ1)/2;
    // Bent sheet, 0.3 outer bend radius and 1.5 inch front leg.
    const fold=new T.Shape();fold.moveTo(SZ0,SY);fold.lineTo(SZ1-.3,SY);
    fold.absarc(SZ1-.3,SY-.3,.3,PI/2,0,true);fold.lineTo(SZ1,SY-1.5);
    fold.lineTo(SZ1-.19,SY-1.5);fold.absarc(SZ1-.3,SY-.3,.11,0,PI/2,false);
    fold.lineTo(SZ0,SY-.19);fold.closePath();
    mesh(side(fold,SX0,SX1,0,6),SHELF,0,0,0,st);
    mesh(rounded(.19,1.7,d-3.2,.08,.05), SHELF, SX1-.1,SY-.95,cz, st);
    mesh(rounded(.19,1.7,d-3.2,.08,.05), SHELF, SX0+.1,SY-.95,cz, st);
    mesh(rounded(w-3.2,1.7,.19,.08,.05), SHELF, cx,SY-.95,SZ0+.1, st);
    [SX0+5, SX1-5].forEach(x=>{ mesh(rounded(1.6,1.6,d-2,.15,.08), M.leg, x,SY-1.0,cz, st); });
    // aluminium T-slot riser pieces under the saw feet
    const channel=poly([[-.8,0],[.8,0],[.8,.14],[.58,.14],[.58,.85],[.8,.85],[.8,1],
      [.16,1],[.16,.87],[.37,.87],[.37,.7],[.12,.46],[-.12,.46],[-.37,.7],
      [-.37,.87],[-.16,.87],[-.16,1],[-.8,1],[-.8,.85],[-.58,.85],[-.58,.14],[-.8,.14]]);
    channel.holes.push(new T.Path(poly([[-.38,.12],[-.38,.35],[.38,.35],[.38,.12]]).getPoints()));
    for(const x of [-10.4,10.4])for(const z of [-5.58,6.21])
      mesh(front(channel,-1.32,1.32,.017),MACH,x,SY,FZ+z,st);
    // white bridge plates: narrow where they meet the saw wings, widening toward the tables (front edge on a diagonal)
    const br = kit.group(st); parts.bridge = br;
    const plateL = poly([[-11.195,FZ-1.2],[SX0+.3,FZ-1.2],[SX0+.3,FZ+10.85],[SX0+.68,FZ+11.02],[-11.195,FZ+5.62]]);
    const plateR = poly([[11.195,FZ-1.2],[11.195,FZ+4.5],[21.5,FZ+10.65],[SX1-1.36,FZ+10.65],[SX1-.3,FZ+9.37],[SX1-.3,FZ-1.2]]);
    [plateL, plateR].forEach(pl=> mesh(top(pl, TOP-.205, TOP, .035), HDPE, 0,0,0, br));
    [[-15.5,FZ+1],[-15.5,FZ+8],[12.91,FZ+1.19],[12.91,FZ+3.96],[28,FZ+1],[16,FZ+6.44],[28,FZ+9.7]].forEach(p=>{ mesh(kit.cyl(.135,TB+.84,'y',10), MACH, p[0],SY+(TB+.84)/2,p[1], br);
      mesh(kit.cyl(.28,.13,'y',6),CASTD,p[0],SY+.07,p[1],br);
      mesh(kit.cyl(.103,.41,'y',8),MACH,p[0],SY-.224,p[1],br);
      mesh(kit.cyl(.184,.141,'y',6),DKST,p[0],SY-.27,p[1],br);
      mesh(kit.cyl(.149,.026,'y',10), CASTD, p[0],TOP+.02,p[1], br, false);
      for(const a of [.45,2.02])mesh(new T.BoxGeometry(.19,.012,.04),DKST,p[0],TOP+.035,p[1],br).rotation.y=a;
    });
    // e-stop: small galvanised box with a flat red lens and its conduit cord, on the shelf left of the miter arm
    const es = kit.group(st, -10.54, SY, FZ+13.04); parts.estop = es;
    es.rotation.y=.16;
    const lid=3.5625,height=2.375;
    const chrome=new T.MeshStandardMaterial({color:0xdadddf,metalness:.72,roughness:.21,emissive:0x565659});
    const castLid=CAST.clone();castLid.color.setHex(0xb5b6b6);
    const zinc=CAST.clone();zinc.color.setHex(0x888883);zinc.emissive.setHex(0x262622);
    mesh(top(kit.rshape(lid-.1,lid-.1,.19),0,height-.126,.062,4),zinc,0,0,0,es);
    mesh(top(kit.rshape(lid-.04,lid-.04,.19),1.1,1.17,.026,4),castLid,0,0,0,es);
    mesh(top(kit.rshape(lid,lid,.19),height-.13,height,.032,4),castLid,0,0,0,es);
    mesh(kit.lathe([[.35,0],[.57,0],[.57,.075],[.515,.13],[.524,.32],[.55,.36],[.545,.42],[.485,.457],[.371,.457],[.35,.39],[.35,0]],28),chrome,0,height,0,es);
    mesh(kit.cyl(.537,.041,'y',28),DKST,0,height+.144,0,es);
    const lens=new T.MeshStandardMaterial({color:0x8d1720,emissive:0x410913,roughness:.145});
    mesh(kit.lathe([[0,.2],[.35,.2],[.35,.386],[.32,.409],[0,.423]],28),lens,0,height,0,es);
    mesh(kit.cyl(.27,.37,'x',6),MACH,-1.82,height-.6,0,es);
    mesh(kit.cyl(.184,.22,'x',10),CASTD,-2.04,height-.6,0,es);
    for(const x of [-1.55,1.55])for(const z of [-1.55,1.55]){
      mesh(kit.cyl(.116,.036,'y',8),MACH,x,height,z,es);
      for(const a of [0,PI/2])mesh(new T.BoxGeometry(.029,.012,.149),CASTD,x,height+.019,z,es).rotation.y=a+.28;
    }
    // Grey lead follows the shelf under the bridge, then drops at the rear.
    const exit=es.localToWorld(new T.Vector3(-2.09,height-.6,0));
    mesh(leadTube([exit.toArray(),[-13.54,SY+1.53,9.54],[-15.44,SY+.32,9.73],
      [-16.6,SY+.17,8.12],[-16.67,SY+.17,2],[-16.65,SY+.17,-8.9],
      [-16.64,SY+.18,SZ0],[-16.63,SY-.46,SZ0-.86],[-16.6,SY-4,SZ0-1.05],
      [-16.37,1,SZ0-1.4],[-16.23,.17,SZ0-1.69],[-15.4,.15,SZ0-1.81]],.139),CASTD,0,0,0,st);
    if(opts.legs !== false){
      const lg = kit.group(st); parts.legs = lg;
      [SX0+5, SX1-5].forEach(x=>{
        mesh(rounded(3,SY-3.6,5,.2,.1), M.leg, x,(SY-1.8+1.8)/2+.2,cz, lg);
        const gs = poly([[-9,0],[9,0],[2.5,-9],[-2.5,-9]]); mesh(side(gs, x-.1, x+.1, 0).translate(0,SY-1.8,cz), M.leg, 0,0,0, lg);
        mesh(rounded(3.6,.5,24,.15,.1), M.leg, x,1.75,cz, lg);
        [-10.5,10.5].forEach(dz=>{ mesh(kit.cyl(.3,1.6,'y',10), MACH, x,.8,cz+dz, lg); mesh(kit.cyl(1.3,.3,'y',18), MACH, x,.15,cz+dz, lg); });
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
    wing.moveTo(6.31,-1.47);wing.lineTo(11.18,-1.47);wing.lineTo(11.18,4.4);
    wing.quadraticCurveTo(11.18,4.67,10.9,4.58);wing.lineTo(7.46,2.54);
    wing.quadraticCurveTo(6.41,1.85,6.31,.93);wing.closePath();
    [-1,1].forEach(s=>{
      // Open casting cores at rear. The deck and bottom sill bridge them.
      const rear=poly([[6.31,-1.48],[9.76,-1.48],[9.76,3.91],[7.46,2.54],[6.31,.93]]);
      mesh(top(rear,.56,TB-.093,.062),CAST,0,0,0,base).scale.x=s;
      const web=poly([[5.42,-1.21],[6.6,-3.16],[7.19,-4.21],[9.54,-6.94],[11.98,-7.03],[12.19,-6.37],[11.18,-1.12]]);
      for(const [x,z,r] of [[10.07,-6.39,.175],[11.75,-6.49,.189]]){
        const opening=new T.Path();opening.absarc(x,z,r,0,PI*2,true);web.holes.push(opening);
      }
      mesh(top(web,.617,.851,.046,6),CAST,0,0,0,base).scale.x=s;
      const buttress=poly([[-5.82,.56],[-5.82,.83],[-3.28,1.11],[-1.4,3.32],[-1.17,3.32],[-1.17,.56]]);
      mesh(side(buttress,10.43,10.59,.045),CAST,0,0,0,base).scale.x=s;
      const wall=poly([[-1.85,.56],[3.98,.56],[4.39,3.41],[-1.45,3.41]]);
      wall.holes.push(new T.Path(hull([[-1.07,1.83,.64],[1.41,1.83,.64]],12).getPoints()));
      mesh(side(wall,9.69,11.18,.12),CAST,0,0,0,base).scale.x=s;
      mesh(side(hull([[-1.07,1.83,.65],[1.41,1.83,.65]],12),9.74,9.8,0),CASTD,0,0,0,base).scale.x=s;
      mesh(top(wing,TB-.104,TB,.027,6),MACH,0,0,0,base).scale.x=s;
      const sill=poly([[6.37,-2.7],[8.91,-3.47],[9.59,-5.83],[11.17,-5.83],[11.17,5],[7.82,5.14],[6.28,4.19]]);
      mesh(top(sill,0,.658,.078),CAST,0,0,0,base).scale.x=s;
      mesh(new T.BoxGeometry(.045,.018,2.81),CASTD,s*8.74,TB+.005,1.36,base,false,false).rotation.y=s*.015;
      // Scalloped front feet and open mounting bores.
      for(const [x,z] of [[10.35,6.36],[11.75,-6.49]]){
        const foot=z>0?poly([[7.38,4.17],[11.15,4.17],[11.33,6.69],[11.23,7.01],[10.94,7.17],[9.41,7.17],[9.08,7.01],[8.72,6.36],[8.44,6.16],[7.12,6.13],[6.92,5.87]].map(([x,z])=>[s*x,z]))
          :hull([[s*x,z,.47],[s*10.07,-6.39,.46],[s*10.44,-4.38,.72]]);
        const bore=new T.Path();bore.absarc(s*x,z,.32,0,2*PI,true);foot.holes.push(bore);
        mesh(top(foot,0,.668,.078,8),CAST,0,0,0,base);
        mesh(kit.lathe([[.16,0],[.405,0],[.403,.065],[.382,.083],[.16,.083],[.16,0]],16),MACH,s*x,.666,z,base);
        mesh(kit.cyl(.149,1.53,'y',10),MACH,s*x,-.018,z,base);
        mesh(kit.cyl(.289,.194,'y',6),MACH,s*x,z<0?.995:.844,z,base);
        if(z<0)mesh(kit.lathe([[.146,0],[.386,0],[.356,.081],[.146,.081],[.146,0]],16),MACH,s*x,.838,z,base);
        if(z>0)mesh(kit.cyl(.137,.035,'y',10),DKST,s*9.56,.687,6.65,base);
        mesh(kit.cyl(.253,.038,'y',6,.286),MACH,s*x,z<0?1.101:.952,z,base);
      }
      for(const [x,z] of [[10.94,4.21]]){
        mesh(side(poly([[z-.54,.53],[z+.92,.59],[z+.88,.85],[z+.19,2.43],[z-.41,2.95]]),x-.12,x+.12,.052),CAST,0,0,0,base).scale.x=s;
      }
    });
    // Fig. 4 locates the stored offset socket wrench on the +X base.
    const wrench=kit.group(base,9.89,1.15,-2.92);
    wrench.rotation.y=PI/2; wrench.scale.z=.56;
    for(const s of [-1,1]){
      mesh(kit.cyl(.154,.023,'y',12),DKST,s*10.07,.684,-6.39,base);
      mesh(kit.cyl(.115,.02,'y',10),BLK,s*10.07,.7,-6.39,base);
    }
    mesh(kit.cyl(.108,3.44,'z',6),MACH,0,0,0,wrench);
    mesh(kit.tube([[0,0,1.64],[0,0,1.84],[.17,0,2.01],[.39,0,2.01]],.11,{segments:7,radial:6}),MACH,0,0,0,wrench);
    mesh(kit.lathe([[.13,.3],[.26,.37],[.274,.83],[.22,.86],[.22,.44],[.13,.3]],12).rotateZ(-PI/2),MACH,0,0,2.01,wrench);
    mesh(kit.cyl(.208,.032,'x',6),DKST,.54,0,2.01,wrench);
    mesh(rounded(.76,.63,.54,.108,.044),CAST,-.39,0,-.91,wrench);
    mesh(kit.cyl(.219,.45,'z',10),BLK,0,0,-.91,wrench);
    mesh(kit.cyl(.166,.19,'x',6),MACH,.11,0,-.91,wrench);
    // Safety decals adjacent to the scribed line on each machined wing.
    const symbol=kit.canvas(192,192,g=>{
      g.fillStyle='#eee';g.beginPath();g.arc(96,96,93,0,PI*2);g.fill();
      g.lineCap='round';g.strokeStyle='#121317';g.lineWidth=13;
      for(let i=0;i<4;i++){
        g.beginPath();g.moveTo(78+i*16,98);g.lineTo(68+i*16,44+Math.abs(1-i)*9);g.stroke();
      }
      g.fillStyle='#121317';g.beginPath();g.ellipse(101,109,35,37,-.16,0,PI*2);g.fill();
      g.beginPath();g.moveTo(90,127);g.lineTo(51,91);g.stroke();
      g.strokeStyle='#b31d29';g.lineWidth=15;g.beginPath();g.arc(96,96,82,0,PI*2);g.stroke();
      g.beginPath();g.moveTo(38,38);g.lineTo(154,154);g.stroke();
    });
    const decal=plane(symbol,1.01,1.01,{transparent:true});
    decal.rotation.x=-PI/2;
    for(const s of [-1,1]){
      const sign=decal.clone();sign.position.set(s<0?-6.74:8.14,TB+.012,s<0?.9:1.24);base.add(sign);
    }
    // rear rail joining the wings under the fence
    // Part 93 has an open back between the feet. Two short returns meet the ring.
    for(const s of [-1,1]){
      const root=hull([[5.92,-2.84,.36],[7.52,-3.26,.57],[7.12,-.99,.52]],12);
      mesh(top(root,.06,1.27,.081),CAST,0,0,0,base).scale.x=s;
    }
    // stainless miter-scale plate is the bright arc below; the cast apron carries it
    // pan under the turntable
    mesh(kit.lathe([[5.72,0],[6.94,0],[7,.11],[7,.77],[6.94,.81],[5.72,.81],[5.72,0]],48),CAST,0,0,0,base);
    // Bare N388927 casting. Transverse webs, central spine and pivot seat.
    for(const z of [-3.52,-1.25,1.25,3.52]){
      const span=Math.sqrt(5.95**2-z*z);
      mesh(top(hull([[-span,0,.29],[span,0,.29]],8),.16,.79,.038),CAST,0,0,z,base);
    }
    mesh(top(hull([[0,-5.47,.39],[0,5.47,.39]],10),.09,1.21,.05),CAST,0,0,0,base);
    mesh(kit.lathe([[.31,0],[.88,0],[.88,1.31],[.31,1.31],[.31,0]],20),CAST,0,0,0,base);
    mesh(kit.cyl(.29,1.44,'y',10),MACH,0,.71,0,base);
    // flat annular scale and cast apron
    // The pointer is on the left side of the arm. Scale zero follows
    // that offset, whereas the stops still follow the detent rod.
    const zero=-19.4, outer=7.96, inner=5.52;
    const ap=new T.LatheGeometry([[6.1,0],[7.67,0],[7.94,.11],[7.94,.83],[7.72,.94],[5.48,.94],[5.48,.91],[6.24,.91]].map(p=>new T.Vector2(...p)),64,-1.29,2.58);
    mesh(ap,CAST,0,0,0,base);
    const scale = kit.canvas(2048,128,(g,w,h)=>{ g.fillStyle='#a9adb4'; g.fillRect(0,0,w,h); g.fillStyle='#17181a'; g.strokeStyle='#17181a';
      const pxPerDeg=w/146;
      g.textAlign='center';g.font='900 17px Arial';
      for(let dg=-50;dg<=60;dg++){
        const x=w/2+(dg+zero)*pxPerDeg,major=dg%5===0;
        g.fillRect(x-(major?2:1),82,major?4:2,major?17:10);
        if(major)g.fillText(String(Math.abs(dg)),x,115);
      }
    });
    const stops=[-50,-45,-31.6,-22.5,-15,0,15,22.5,31.6,45,60];
    const samples=[[-73,outer]];
    for(const d of stops){
      const last=samples[samples.length-1][0];
      for(let j=last+3;j<d-1;j+=3)samples.push([j,outer]);
      samples.push([d-.97,outer],[d-.84,outer-.225],[d+.84,outer-.225],[d+.97,outer]);
    }
    for(let j=63;j<73;j+=3)samples.push([j,outer]);
    samples.push([73,outer]);
    const sg=new T.BufferGeometry(),xyz=[],tex=[],indices=[];
    samples.forEach(([d,r],i)=>{
      const a=d*PI/180;
      for(const rr of [r,inner]){
        xyz.push(rr*Math.sin(a),.961,rr*Math.cos(a));tex.push((73+d)/146,(outer-rr)/(outer-inner));
      }
      const k=i*2;if(i)indices.push(k-2,k,k-1,k-1,k,k+1);
    });
    sg.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
    sg.setAttribute('uv',new T.Float32BufferAttribute(tex,2));sg.setIndex(indices);sg.computeVertexNormals();
    const sm = new T.Mesh(sg, decalMat(scale,{roughness:.4})); sm.material.polygonOffset=false; sm.material.metalness=.38; sm.material.roughness=.38; sm.receiveShadow=true; base.add(sm);
    for(const a of [-1.12,-.355,.355,1.12]){
      const x=6.67*Math.sin(a),z=6.67*Math.cos(a);
      mesh(kit.cyl(.17,.092,'y',10),DKST,x,.992,z,base);
      mesh(kit.cyl(.128,.102,'y',12),MACH,x,1.009,z,base);
      for(const r of [a,a+PI/2])mesh(new T.BoxGeometry(.145,.016,.032),BLK,x,1.06,z,base).rotation.y=r;
    }
    for(const a of [-.727,-.467,.467,.727]){
      const key=mesh(top(kit.rshape(.83,.347,.165),.946,1.016,.009,4),DKST,Math.sin(a)*5.98,0,Math.cos(a)*5.98,base);
      key.rotation.y=a;
      mesh(top(kit.rshape(.748,.286,.139),1.015,1.019,0,4),BLK,Math.sin(a)*5.98,0,Math.cos(a)*5.98,base).rotation.y=a;
    }
    // detent notches along the scale edge
    for(const dg of stops){ const a=dg*PI/180; const n=mesh(new T.BoxGeometry(.24,.054,.27), DKST, Math.sin(a)*7.838,.919,Math.cos(a)*7.838, base, false, false); n.rotation.y=a; }
  })();

  yield;
  /* ---------- turntable + miter arm ---------- */
  const turn = kit.group(saw); parts.turntable = turn;
  (function(){
    // Pocket for the blade extends through the insert and .65 into the table.
    function slottedDisk(r){
      const shape=new T.Shape(),a=Math.acos(.205/r);
      shape.absarc(0,0,r,PI-a,2*PI+a,false);shape.lineTo(.205,-3.26);
      shape.lineTo(-.205,-3.26);shape.closePath();return shape;
    }
    mesh(kit.cyl(5.08,1.48,'y',64),CAST,0,2.09,0,turn);
    mesh(top(slottedDisk(5.08),2.82,TB,.066,32),CAST,0,0,0,turn);
    // The 12.4 in lower flange projects past the machined work surface.
    mesh(kit.cyl(6.2,.16,'y',56),CAST,0,.82,0,turn);
    mesh(kit.cyl(5.38,.48,'y',56),CAST,0,1.14,0,turn);
    // machined top with fine concentric tool marks
    const ring = kit.canvas(512,512,(g,w,h)=>{ g.fillStyle='#d2d4d7'; g.fillRect(0,0,w,h); for(let r=4;r<256;r+=2.2){ g.strokeStyle=`rgba(${r%9<4?255:90},${r%9<4?255:92},${r%9<4?255:96},${.035+kit.rnd()*.04})`; g.lineWidth=1; g.beginPath(); g.arc(256,256,r,0,7); g.stroke(); } });
    const surface=new T.ShapeGeometry(slottedDisk(5.04),32);
    const uv=surface.attributes.uv;
    for(let i=0;i<uv.count;i++)uv.setXY(i,.5+uv.getX(i)/12,.5+uv.getY(i)/12);
    const tt=new T.Mesh(surface.rotateX(-PI/2).rotateY(PI),new T.MeshStandardMaterial({map:kit.tex(ring), color:'#b8bdc5',roughness:.36,metalness:.35}));
    tt.position.y=TB+.006;tt.receiveShadow=true;turn.add(tt);
    // yellow warning label wrapped on the turntable edge (both sides of the arm)
    const warn = kit.canvas(1024,160,(g,w,h)=>{ g.fillStyle='#f4c20d'; g.fillRect(0,0,w,h);
      g.textBaseline='middle';g.fillStyle='#191713';
      ['WARNING','ADVERTENCIA','AVERTISSEMENT'].forEach((word,i)=>{
        const y=7+49*i;
        g.fillStyle='#9b201c';g.font='900 16px Arial';g.fillText(word,12,y+6,135);g.fillStyle='#191713';
        for(let row=0;row<4;row++)for(let j=row?0:30;j<197;j++)
          if((j*5+row*4+i)%13>1)g.fillRect(12+j*5,y+row*12,3.8,6+(j+row*i)%4);
      });
    });
    for(const s of [-1,1]){
      const g=new T.CylinderGeometry(5.09,5.09,.92,32,1,true,s>0?.54:-1.52,.98);
      const pos=g.attributes.position;
      for(let i=0;i<pos.count;i++){
        const a=Math.atan2(pos.getX(i),pos.getZ(i));
        const theta=a+s*.065*(pos.getY(i)+.57)*Math.max(0,1-(Math.abs(a)-.54)/.98);
        pos.setXYZ(i,5.09*Math.sin(theta),pos.getY(i),5.09*Math.cos(theta));
      }
      const m=new T.Mesh(g,decalMat(warn));m.position.y=2.17;turn.add(m);
    }
    // miter arm
    const arm = poly([[-3.04,3.97],[-2.3,4.67],[-2.04,5.84],[-1.96,6.47],[-1.86,9.2],[-1.85,14.65],[-1.57,15.08],[1.57,15.08],[1.85,14.65],[1.86,9.2],[1.96,6.47],[2.04,5.84],[2.3,4.67],[3.04,3.97]]);
    mesh(top(arm,1.5,2.83,.016),CAST,0,0,0,turn);
    const throat=poly([...arm.getPoints().slice(0,-1).map(p=>[p.x,p.y]),[.205,3.97],[.205,14.88],[-.205,14.88],[-.205,3.97]]);
    mesh(top(throat,2.83,TB,.019),CAST,0,0,0,turn);
    [-1,1].forEach(s=>{
      const ear=hull([[s*1.28,14.48,.56],[s*1.22,15.94,.58],[s*.91,16.12,.34]]);
      mesh(top(ear,1.45,1.82,.082),CAST,0,0,0,turn);
      const rim=new T.Shape();rim.moveTo(.73,14.93);rim.lineTo(1.45,14.64);
      rim.lineTo(1.82,14.39);rim.lineTo(1.82,15.86);rim.quadraticCurveTo(1.8,16.47,1.27,16.47);
      rim.lineTo(.78,16.47);rim.lineTo(.78,16.29);rim.lineTo(1.22,16.29);rim.quadraticCurveTo(1.63,16.29,1.63,15.86);
      rim.lineTo(1.63,15.31);rim.lineTo(.73,15.31);rim.closePath();
      mesh(top(rim,1.72,2.88,.049),CAST,0,0,0,turn).scale.x=s;
      mesh(kit.cyl(.33,.47,'x',14),CAST,s*1.64,1.39,15.15,turn);
      mesh(kit.cyl(.18,.49,'x',10),DKST,s*1.64,1.39,15.15,turn);
    });
    // Flush insert with a rounded end and countersunk screw heads.
    const insert=kit.rshape(2.79,18.12,.68);
    const surround=kit.rshape(2.91,18.24,.71);
    for(const plate of [insert,surround])
      plate.holes.push(new T.Path(kit.rshape(.39,18.06,.12).getPoints(4)));
    mesh(top(surround,TB-.05,TB+.014,0,6),DKST,0,0,5.785,turn);
    mesh(top(insert,TB-.025,TB+.039,.012,6),YEL,0,0,5.785,turn);
    mesh(new T.BoxGeometry(.41,.04,18.16),BLK,0,2.85,5.785,turn,false);
    mesh(new T.BoxGeometry(.39,.66,.04),BLK,0,3.2,-3.17,turn,false);
    for(const x of [-.2,.2])mesh(new T.BoxGeometry(.018,.66,18.07),BLK,x,3.2,5.785,turn,false);
    for(const s of [-1,1])for(const z of [-1.33,4.5,13.57]){
      mesh(kit.cyl(.135,.03,'y',10),CASTD,s*1.055,TB+.048,z,turn,false);
      mesh(kit.cyl(.104,.035,'y',12),MACH,s*1.055,TB+.05,z,turn,false);
      for(const angle of [0,PI/2])mesh(new T.BoxGeometry(.134,.01,.032),DKST,s*1.055,TB+.068,z,turn).rotation.y=angle+.32;
    }
    // miter lock lever (black paddle), detent override button, pointer
    mesh(kit.cyl(.11,6.2,'z',8),MACH,0,1.34,12.28,turn);
    mesh(rounded(1.03,.17,1.72,.07,.033),CASTD,0,1.33,14.66,turn);
    const lev = kit.group(turn, 0,2.15,16.01); lev.rotation.x = .315;
    const paddle=hull([[0,.18,.43],[0,1.12,.623],[0,2.08,.65]],24);
    mesh(top(paddle,-.392,.328,.115,5),BLK,0,0,0,lev);
    for(const s of [-1,1]){
      mesh(side(poly([[14.22,1.51],[14.91,1.51],[15.2,2.87],[14.61,3.36]]),1.65,1.91,.051),CAST,0,0,0,turn).scale.x=s;
    }
    mesh(rounded(1.02,.32,1.06,.16,.075),BLK,0,2.978,15.56,turn);
    mesh(side(hull([[6.87,1.37,.193],[6.87,3.19,.344]],12),-2.25,-1.96,.058),REDP,0,0,0,turn);
    mesh(kit.cyl(.217,.34,'x',10),REDP,-2.105,1.36,6.87,turn);
    mesh(kit.cyl(.119,.39,'x',8),DKST,-2.105,1.36,6.87,turn);
    mesh(side(hull([[6.87,1.31,.178],[7.34,1.19,.12]],8),-2.48,-2.1,.043),REDP,0,0,0,turn);
    mesh(kit.cyl(.172,1.31,'x',10),BLK,-1.36,2.61,15.65,turn);
    for(let j=0;j<6;j++){
      const a=j*PI/3;
      mesh(kit.cyl(.042,.49,'x',6),DKST,-1.81,2.61+.17*Math.sin(a),15.65+.17*Math.cos(a),turn);
    }

    mesh(top(hull([[-2.2,6.87,.22],[-1.96,6.87,.25]],10),3.36,3.512,.036),REDP,0,0,0,turn);
    mesh(kit.cyl(.117,.06,'y',8),DKST,-1.94,3.5,6.87,turn);
    // support behind the fence that carries the bevel trunnion
    // 96: two swept ears blend into the table skirt and end at the stop pins.
    for(const s of [-1,1]){
      const ear=hull([[-4.75,2.44,.97],[-6.73,1.94,.48],[-6.15,2.75,.45]],14);
      mesh(side(ear,1.29,2.04,.074),CAST,0,0,0,turn).scale.x=s;
      mesh(kit.cyl(.41,.94,'x',16),CAST,s*1.69,1.96,-6.74,turn);
      mesh(kit.cyl(.283,.095,'x',12),MACH,s*2.18,1.96,-6.74,turn);
      mesh(kit.cyl(.213,.18,'x',6),CASTD,s*2.27,1.96,-6.74,turn);
    }
  })();

  /* ---------- fences (fixed lower fence + tall sliding fence, each side) ---------- */
  (function(){
    const warn = kit.canvas(256,72,(g,w,h)=>{ g.fillStyle='#f4c20d'; g.fillRect(0,0,w,h); g.strokeStyle='#111'; g.lineWidth=4; g.fillStyle='#111'; g.beginPath(); g.moveTo(14,58); g.lineTo(40,12); g.lineTo(66,58); g.closePath(); g.fill(); g.fillStyle='#f4c20d'; g.fillRect(38,28,4,18); g.fillRect(38,50,4,4); g.fillStyle='#111'; for(let row=0;row<4;row++){
      for(let j=0;j<37;j++){
        if((j+row*2)%7!==0)g.fillRect(78+j*4.4,12+row*13,3.2,4+(j*row+row)%4);
      }
    } });
    [-1,1].forEach(s=>{
      const f = kit.group(saw); parts[s<0?'fenceL':'fenceR'] = f; f.scale.x = s;       // built for the right, mirrored for the left
      const FS = (s<0 ? FSL : FSR);
      const lo=poly([[.53,TB+.04],[2.93,TB+.04],[3.03,TB],[11.22,TB],
        [11.22,TB+1.53],[3.07,TB+1.53],[2.91,TB+1.48],[.53,TB+.125]]);
      const lowerFace=front(lo,-.82,0,.034),lp=lowerFace.attributes.position;
      for(let i=0;i<lp.count;i++){
        const u=T.MathUtils.clamp((lp.getX(i)-.53)/2.38,0,1);
        lp.setZ(i,lp.getZ(i)*(.074+.926*u));
      }
      lowerFace.computeVertexNormals();mesh(lowerFace,FENCE,0,0,0,f);
      // Flat face, short shoulder and rounded inside corner of the upper slide.
      const hi=new T.Shape();
      hi.moveTo(2.79,1.51); hi.lineTo(14.1,1.51); hi.lineTo(14.1,3.87);
      hi.quadraticCurveTo(14.1,4.04,13.9,4.04);for(const x of [13.38,6.98]){
        hi.lineTo(x+.24,4.04);hi.lineTo(x+.13,3.91);hi.lineTo(x-.13,3.91);hi.lineTo(x-.24,4.04);
      }
      hi.lineTo(6.48,4.04);
      hi.quadraticCurveTo(6.31,4.04,6.31,3.81);hi.lineTo(6.31,3.25);
      hi.quadraticCurveTo(6.31,3,6.04,2.94);hi.lineTo(5.32,2.48);
      hi.quadraticCurveTo(4.85,2.37,4.6,2.37);hi.lineTo(3.81,2.37);
      hi.quadraticCurveTo(3.32,2.13,2.79,1.57);

      hi.closePath();
      for(const x of [6.27,13.06]){
        const hole=new T.Path();hole.absarc(x,2.04,.154,0,2*PI,true);
        hi.holes.push(hole);
        mesh(kit.cyl(.17,.06,'z',10),CASTD,x+FS,TB+2.04,-.29,f);
        mesh(kit.cyl(.103,.07,'z',6),MACH,x+FS,TB+2.04,-.267,f);
      }
      hi.holes.push(new T.Path(kit.rshape(2.78,.84,.106).getPoints(3).map(p=>new T.Vector2(11.62+p.x,2.99+p.y))));
      mesh(rounded(2.87,.92,.09,.09,.03),CAST,11.62+FS,TB+2.99,-.145,f);
      mesh(rounded(2.93,.98,.14,.13,.035),CAST,11.62+FS,TB+2.99,-.31,f);
      mesh(front(hi,-.43,.015,.045,5),FENCE,FS,TB,0,f);
      mesh(rounded(11.1,.06,.16,.02,.01),CASTD,8.5+FS,TB+1.51,-.04,f);
      const guide=poly([[-.27,1.54],[-.94,1.54],[-1.06,1.68],[-1.06,1.86],[-.94,1.9],[-.84,2.06],[-.27,2.06]]);
      mesh(side(guide,3.69,13.96,.029),CAST,FS,TB,0,f);
      // back of the fixed fence: foot + rib, and the hollow box section seen at the outer end
      // 138 has a narrow slide bed and a bored socket between the two webs.
      const flange=poly([[3.27,-.68],[3.38,-1.48],[5.12,-1.48],[5.28,-1.67],
        [8.48,-1.67],[8.72,-1.41],[10.93,-1.41],[11.21,-1.62],[11.21,-.65]]);
      const channel=new T.Path(kit.rshape(1.44,.153,.071).getPoints(4).map(p=>new T.Vector2(p.x+4.43,p.y-1.257)));
      flange.holes.push(channel);
      mesh(top(flange,TB+.09,TB+1.5,.05),CAST,0,0,0,f);
      mesh(rounded(1.49,.043,.18,.025,.013),CASTD,4.43,TB+.21,-1.257,f);
      for(const x of [8.82,10.55]){
        const arm=poly([[-.9,.04],[-2.69,.04],[-2.6,.38],[-1.54,1.38],[-.9,1.38]]);
        mesh(side(arm,x-.1,x+.1,.038),CAST,0,TB,0,f);
      }
      mesh(kit.lathe([[.33,0],[.53,0],[.45,.88],[.43,.94],[.34,.94],[.33,.89],[.33,0]],20),CAST,9.7,TB,-2.03,f);
      mesh(kit.cyl(.333,.023,'y',16),BLK,9.7,TB+.225,-2.03,f);
      mesh(rounded(2.06,.22,1.02,.1,.04),CAST,9.71,TB+.1,-2.06,f);
      {
        const x=10.94;
        mesh(kit.cyl(.19,.046,'z',10),CASTD,x,TB+.78,.008,f);
        mesh(kit.cyl(.125,.045,'z',8),MACH,x,TB+.78,.022,f);
      }
      const wl=plane(warn,2.65,.72);wl.position.set(11.62+FS,TB+2.99,-.093);if(s<0)wl.scale.x=-1;f.add(wl);
      if(s>0){
        const retainer=[[8.96,.18,-2.52],[8.96,.37,-1.63],[9.22,.45,-1.41],[10.05,.45,-1.41],[10.31,.38,-1.62],[10.31,.18,-2.42]];
        mesh(kit.tube(retainer,.081,{segments:16,radial:6}),DKST,0,TB,0,f);
      }
      // Four open triangular bays and horizontal casting beads on the rear.
      for(const x of [6.53,10.61,13.93]){
        const gusset=poly([[-1.48,1.72],[-.52,3.93],[-.27,3.93],[-.27,1.72]]);
        mesh(side(gusset,x-.081,x+.081,.029),CAST,FS,TB,0,f);
      }
      for(const [x1,x2] of [[4.45,6.29],[6.6,10.56],[10.61,13.81]]){
        const rib=hull([[x1,2.01,.095],[x2,3.85,.095]],8);
        mesh(front(rib,-.89,-.29,.035),CAST,FS,TB,0,f);
      }
      for(const y of [2.25,3.91]){
        mesh(front(hull([[6.51,y,.057],[13.94,y,.057]],8),y>3.8?-.51:-.65,-.3,.019),CAST,FS,TB,0,f);
      }
      // Fixed clamp screw, below the sliding extrusion.
      mesh(rounded(.85,.81,.29,.13,.04),CAST,11.05,TB+.79,-1.5,f);
      const grip=[];
      for(let i=0;i<24;i++){
        const a=i*PI/12,r=i%4===0?.37:.455;
        grip.push([r*Math.cos(a),r*Math.sin(a)]);
      }
      mesh(front(poly(grip),-2.27,-1.53,.061),BLK,11.05,TB+.79,0,f);
      mesh(kit.cyl(.24,.094,'z',6),DKST,11.05,TB+.79,-2.26,f);
      mesh(kit.cyl(.16,1.01,'z',8), MACH,11.05,TB+.79,-1.46, f);
    });
    // Open half-bowl between the fence wings. The rolled rim stays fixed
    // while the insert and kerf rotate with the turntable under the arch.
    const section=[[3.04,.047],[4.12,.047],[4.22,.15],[4.26,1.23],
      [4.24,1.38],[4.19,1.42],[3.71,1.42],[3.66,1.39],
      [3.56,.98],[3.37,.61],[3.13,.32],[2.94,.19],[2.94,.047],[3.04,.047]];
    const bowl=new T.LatheGeometry(section.map(p=>new T.Vector2(...p)),32,PI/2,PI);
    const pos=bowl.attributes.position;
    for(let i=0;i<pos.count;i++){
      const lift=.43*Math.max(0,1-(pos.getX(i)/2.85)**2);
      const drop=.23*(pos.getZ(i)/4.26)**2;
      pos.setY(i,pos.getY(i)*(1-drop/1.53)+lift*Math.max(0,1-pos.getY(i)/1.04));
    }
    bowl.computeVertexNormals();
    mesh(bowl,CAST,0,TB,-.14,saw);
    for(const s of [-1,1]){
      mesh(kit.cyl(.103,.018,'y',12),DKST,s*3.38,TB+1.358,-2.3,saw);
      mesh(kit.cyl(.079,.019,'y',10),BLK,s*3.38,TB+1.36,-2.3,saw);
    }
  })();

  yield;
  /* ---------- bevel trunnion, scale, bevel arm and rail housing (turn with the table) ---------- */
  // Both slide bars share one elevation. The duct is centered below them.
  const bevel=T.MathUtils.clamp(Number(opts.bevel)||0,-49,49)*PI/180;
  const hingeBack=1.6;
  const RX=0, RY=TB+5.76, RD=3.42, RR=.495, RZ0=-5.95-hingeBack;
  const RZ1=opts.hoseEnd ? Math.max(-19.6,Math.min(-16.25,opts.hoseEnd[2]-FZ+3.4)) : -18.83;
  const railX=[RX-RD/2,RX+RD/2], DY=RY-2.12;
  const PV = new T.Vector3(0, TB+7.32, -6.05-hingeBack);            // chop pivot axis (along X), saw-local, head pushed back
  const yoke = kit.group(saw); parts.yoke = yoke;
  (function(){
    // Fixed table nose and cast saddle. Axis runs through the kerf at bed height.
    function axial(parent,profile,material,x=0,y=TB,n=24){
      mesh(kit.lathe(profile,n).rotateX(PI/2),material,x,y,0,parent);
    }
    axial(turn,[[.52,-7.36],[1.76,-7.36],[1.85,-7.26],[1.88,-6.88],[1.76,-6.79],[1.67,-5.47],[1.46,-4.75],[1.29,-4.36],[.53,-4.36],[.52,-7.36]],CAST);
    const saddle=hull([[-1.56,TB+.67,.51],[1.56,TB+.67,.51],[0,TB+.2,1.56]],18);
    mesh(front(saddle,-7.26,-6.09,.13),CAST,0,0,0,turn);
    for(const s of [-1,1]){
      const fin=hull([[-5.36,TB+.44,.29],[-6.63,TB+1.26,.32],[-6.71,TB-.52,.46]],10);
      mesh(side(fin,1.15,1.44,.071),CAST,0,0,0,turn).scale.x=s;
    }
    // Developed artwork on a common set of generators for casting and sheet.
    const width=d=>.85+.8*(d/46)**2;
    // The operator edge rolls down into the nose. Keep the same trace
    // on the casting, the printing and both radial screw mounts.
    const slope=d=>1.015/width(d);
    const radius=(depth,d)=>2.1+slope(d)*depth;
    const ink=kit.canvas(1472,600,(g,w,h)=>{
      g.fillStyle='#ffc427';g.fillRect(0,0,w,h);
      g.translate(w/2,h);g.fillStyle=g.strokeStyle='#171617';g.textAlign='center';
      for(let d=-45;d<=45;d++){
        const l=Math.abs(d)===15?68:d%15===0?119:d%5===0?73:50;
        g.fillRect(16*d-4,-width(d)*350,8,Math.abs(d)===42?126:l);
      }
      for(const d of [-42,-30,-22.5,-15,0,15,22.5,30,42]){
        g.save();g.translate(16*d,(Math.abs(d)===15?129:Math.abs(d)===22.5?103:161)-width(d)*350);
        g.font='900 58px Arial';g.fillText(Math.abs(d)===42?'0':String(45-Math.abs(d)),0,31,99);
        if(Math.abs(d)===15){
          g.lineWidth=7;g.beginPath();g.moveTo(-15,-52);g.quadraticCurveTo(0,-72,15,-52);
          g.lineTo(60,21);g.quadraticCurveTo(73,50,43,50);g.lineTo(-43,50);
          g.quadraticCurveTo(-73,50,-60,21);g.closePath();g.stroke();
        }
        g.restore();
      }
      logo(g,44,-30,54,'#493616');
    });
    function shell(inner,outer,cast){
      const points=[],uv=[],faces=[];
      for(let i=0;i<=46;i++){
        const d=i*2-46,a=d*PI/180;
        for(const [r,b] of [[outer,0],[outer,1],[inner,1],[inner,0]]){
          const depth=b?width(d):Math.abs(d)===46?.093:0;
          const rho=r<2?r:radius(depth,d)+(r-2.6)*Math.hypot(1,slope(d));
          points.push(rho*Math.sin(a),rho*Math.cos(a),-5.25-depth);
          uv.push(i/46,depth*350/600);
        }
        const k=i*4;
        if(i)for(let j=0;j<4;j++){
          const u=k+j,v=k+(j+1)%4;
          faces.push(u-4,u,v,v,v-4,u-4);
        }
      }
      faces.push(0,1,2,2,3,0,184,187,186,186,185,184);
      const geo=new T.BufferGeometry();
      geo.setAttribute('position',new T.Float32BufferAttribute(points,3));
      geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));geo.setIndex(faces);
      const skin=geo.toNonIndexed();skin.computeVertexNormals();
      // Average only the outward sheet normals. Keep the folded edge sharp.
      const normal=skin.attributes.normal;
      const sum=Array.from({length:points.length/3},()=>new T.Vector3());
      for(let i=0;i<46*24;i+=24)for(let j=i;j<i+6;j++)
        sum[faces[j]].add(new T.Vector3().fromBufferAttribute(normal,j));
      for(let i=0;i<46*24;i+=24)for(let j=i;j<i+6;j++){
        const n=sum[faces[j]].normalize();normal.setXYZ(j,n.x,n.y,n.z);
      }
      mesh(skin,cast?CAST:decalMat(ink),0,TB,0,turn);
    }
    shell(1.21,2.55,true);shell(2.55,2.6,false);
    function pan(parent,y,z){
      mesh(kit.lathe([[0,0],[.15,0],[.15,.04],[.112,.075],[0,.082]],16),DKST,0,y,z,parent);
      for(const a of [.2,1.771])mesh(new T.BoxGeometry(.036,.012,.19),BLK,0,y+.082,z,parent).rotation.y=a;
    }
    for(const [d,z] of [[-16,-5.5],[31,-5.56]]){
      const mount=kit.group(turn,0,TB,0);mount.rotation.z=-d*PI/180;
      const boss=kit.group(mount,0,radius(-5.25-z,d)-.005,z);
      boss.rotation.x=Math.atan(slope(d));pan(boss,0,0);
    }
    for(const sign of [-1,1]){
      const seat=kit.group(yoke,0,TB,0);seat.rotation.z=-sign*42*PI/180;
      const baseR=radius(width(42),42);
      const ledge=poly([[-8.18,1.82],[-7.05,2.06],[-6.97,baseR-.11],[-7.03,baseR],[-8.08,baseR]]);
      mesh(side(ledge,-.34,.34,.044),CAST,0,0,0,seat);
      const pointer=poly([[-.22,-7.57],[-.22,-6.97],[-.061,-6.91],[0,-6.728],[.061,-6.91],[.22,-6.97],[.22,-7.57]]);
      const index=top(pointer,baseR,baseR+.15,.028);
      const pos=index.attributes.position;
      for(let i=0;i<pos.count;i++)
        pos.setY(i,pos.getY(i)-.028*T.MathUtils.smoothstep(pos.getZ(i),-6.89,-6.728));
      index.computeVertexNormals();
      mesh(index,REDP,0,0,0,seat);
      pan(seat,baseR+.15,-7.29);
    }
    const adjuster=kit.group(turn,-1.35,TB+.77,-4.995);
    mesh(front(hull([[-.98,TB+.47,.62],[-1.35,TB+.87,.35],[-1.31,TB+.4,.41]],18),-5.43,-4.73,.05),CAST,0,0,0,turn);
    mesh(kit.cyl(.146,.36,'y',10),kit.plastic('#437ec1',{emissive:0x264474}),0,.61,0,adjuster);
    for(let j=0;j<5;j++)mesh(kit.cyl(.158,.012,'y',10),MACH,0,.48+j*.053,0,adjuster);
    mesh(kit.cyl(.251,.19,'y',6),MACH,0,.84,0,adjuster);
    mesh(kit.cyl(.123,.016,'y',10),CAST,0,.938,0,adjuster);
    // 170: counterbored rear bell and drafted cheeks. Keep the rail duct open.
    axial(yoke,[[.55,-7.39],[1.79,-7.39],[1.86,-7.47],[1.83,-8.85],[1.74,-9.1],[1.58,-9.18],[1.35,-9.18],[1.29,-9.09],[1.24,-8.17],[.55,-8.17],[.55,-7.39]],CAST);
    for(const s of [-1,1]){
      const cheek=new T.Shape();
      cheek.moveTo(-7.36,TB+.11);
      cheek.lineTo(-7.49,TB+1.73);
      cheek.lineTo(-7.61,TB+2.78);cheek.lineTo(-7.01,RY+.19);
      cheek.lineTo(-10.66,RY+.19);
      cheek.lineTo(-10.66,TB+5.07);
      cheek.lineTo(-8.42,TB+.43);
      cheek.quadraticCurveTo(-8.09,TB-.26,-7.36,TB+.11);
      const skin=side(cheek,1.24,2.52,.105,6),p=skin.attributes.position;
      for(let i=0;i<p.count;i++){
        const t=T.MathUtils.smoothstep(p.getY(i),TB-.5,RY-.25);
        p.setX(i,p.getX(i)-(.48-.48*t)*(p.getX(i)-1.15)/1.37);
      }
      skin.computeVertexNormals();
      mesh(skin,CAST,0,0,0,yoke).scale.x=s;
    }
    // Arched tie above the pivot, below the underside of duct 61.
    const bridge=hull([[-1.48,TB+1.21,.325],[1.48,TB+1.21,.325],[0,TB+2.05,.64]],14);
    mesh(front(bridge,-8.87,-7.53,.085),CAST,0,0,0,yoke);
    // Paired bearing sleeves straddle the casting.
    const bearings=kit.group(yoke,0,0,-hingeBack+.98);
    mesh(rounded(3.62,1.31,1.42,.28,.1),CAST,RX,RY,-8.55,bearings);
    for(const x of railX){
      mesh(kit.cyl(.87,2.61,'z',24),CAST,x,RY,-8.7,bearings);
      for(const z of [-7.4,-10.02]){
        // Felt wiper 228 has an exposed lip proud of the retainer.
        axial(bearings,[[.498,z-.101],[.571,z-.101],[.609,z-.055],[.609,z+.055],[.571,z+.101],[.498,z+.101],[.498,z-.101]],BLK,x,RY,16);
      }
    }
    // Spectacle cover 229 across the two seals.
    for(const z of [-7.4,-10.02]){
      const cover=hull([[-1.71,0,.78],[1.71,0,.78]],20);
      for(const x of railX){
        const hole=new T.Path();hole.absarc(x,0,.605,0,2*PI,true);cover.holes.push(hole);
      }
      mesh(front(cover,z-.059,z+.059,.018,8),MACH,0,RY,0,bearings);
    }
    // Rear bearing plate and small fixings around the two seals.
    for(const x of railX){
      for(const sign of [-1,1]){
        mesh(kit.cyl(.106,.093,'z',8),MACH,x-Math.sign(x)*.52,RY+sign*.52,-10.67,yoke);
        mesh(kit.cyl(.062,.06,'z',6),DKST,x-Math.sign(x)*.52,RY+sign*.52,-10.722,yoke);
      }
    }
    // Low fluted rail lock on top of the sleeve.
    for(const x of railX){
      mesh(kit.cyl(.17,.24,'y',10),MACH,x,RY+.95,-9.68,yoke);
      const scallops=[];
      for(let i=0;i<40;i++){
        const a=i*PI/20,r=i%4===0?.39:.46;
        scallops.push([r*Math.sin(a),r*Math.cos(a)]);
      }
      mesh(top(poly(scallops),RY+1.01,RY+1.23,.016),BLK,x,0,-9.68,yoke);
    }
    // Draw spindle, thrust washer, stepped hub and single three-arm handwheel.
    mesh(kit.cyl(.45,6.28,'z',18),MACH,0,TB,-7.54,turn);
    axial(yoke,[[.46,-8.18],[1.15,-8.18],[1.13,-8.32],[.46,-8.32],[.46,-8.18]],CASTD);
    axial(yoke,[[.27,-10.67],[.68,-10.67],[.67,-10.46],[.58,-10.16],[.63,-9.08],[.73,-8.48],[.85,-8.38],[.85,-8.32],[.27,-8.32],[.27,-10.67]],CAST);
    for(let i=0;i<3;i++){
      const spoke=kit.group(yoke,0,TB,-10.18);
      spoke.rotation.z=i*2*PI/3+.08;
      const length=i===1?1.23:1.56;
      const outline=hull([[0,.12,.68],[0,length,.29]],12);
      const grip=front(outline,-.22,.22,.072),p=grip.attributes.position;
      for(let k=0;k<p.count;k++){
        const t=T.MathUtils.smoothstep(p.getY(k),.44,length);
        p.setZ(k,p.getZ(k)-t*(i===1?.24:.59));p.setX(k,p.getX(k)+t*.19);
      }
      grip.computeVertexNormals();mesh(grip,CAST,0,0,0,spoke);
      for(let j=0;j<3;j++){
        const y=length-.35+j*.14,t=T.MathUtils.smoothstep(y,.44,length);
        mesh(kit.cyl(.035,.46,'x',8),MACH,t*.19,y,-.214-t*(i===1?.24:.59),spoke);
      }
    }
    mesh(kit.cyl(.38,.16,'z',14),CASTD,0,TB,-10.5,yoke);
    mesh(kit.cyl(.27,.27,'z',6),MACH,0,TB,-10.63,yoke);
    // Ribbed release beside the yellow bypass, visible on the motor side.
    const release=kit.group(yoke,-1.89,TB+.61,-9.44);
    mesh(kit.cyl(.19,.72,'x',14),DKST,.29,0,0,release);
    const lever=new T.Shape();
    lever.moveTo(-.53,1.61);lever.quadraticCurveTo(-.81,1.82,-.85,1.46);
    lever.bezierCurveTo(-.84,1.19,-.27,1.15,-.27,.57);
    lever.bezierCurveTo(-.27,-.11,-.69,-.35,-.69,-.6);
    lever.quadraticCurveTo(-.61,-.87,-.32,-.71);
    lever.lineTo(.21,-.12);lever.lineTo(.19,.91);lever.closePath();
    mesh(side(lever,-.144,.15,.045,6),BLK,0,0,0,release);
    for(const end of [-1,1])for(let i=0;i<4;i++){
      const y=end>0?1.26+.085*i:-.61+.085*i;
      mesh(kit.cyl(.029,.31,'z',7),DKST,-.147,y,end>0?-.491-i*.065:-.48+i*.056,release);
    }
    // Pull-out zero stop and bent retaining shoe under the socket.
    mesh(kit.cyl(.154,2.28,'z',10),MACH,-1.38,TB,-8.93,yoke);
    mesh(kit.cyl(.29,1.01,'z',14),CAST,-1.38,TB,-9.27,yoke);
    const pull=hull([[0,.23,.34],[0,-.37,.27]],12);
    mesh(front(pull,-10.03,-9.74,.068),YEL,-1.57,TB+.22,.38,yoke);
    mesh(kit.cyl(.166,.064,'z',10),DKST,-1.57,TB+.44,-9.66,yoke);
    for(let i=0;i<3;i++)mesh(kit.cyl(.031,.49,'x',6),YEL,-1.57,TB+.01-i*.11,-9.65,yoke);
    mesh(side(poly([[-7.6,1.78],[-9.68,1.78],[-9.71,1.42],[-9.61,1.42],[-9.58,1.66],[-7.6,1.66]]),-.56,.56,.025),MACH,0,0,0,yoke);
    for(const s of [-1,1]){
      const stack=kit.group(turn,1.97*s,TB-.23,-5.38);
      mesh(side(hull([[-.17,-.7,.28],[-.76,.13,.29],[.12,-.34,.24]],10),-.57,.27,.05),CAST,0,0,0,stack).scale.x=s;
      mesh(rounded(.71,.48,.76,.055,.03),BLK,0,0,0,stack);
      pan(stack,.24,0);
      mesh(kit.cyl(.133,1.04,'y',10),MACH,0,-.62,-.18,stack);
      mesh(kit.cyl(.26,.067,'y',12),MACH,0,-.875,-.18,stack);
      mesh(kit.cyl(.214,.21,'y',6),DKST,0,-1.01,-.18,stack);
    }
    // Retained bottom plate fasteners.
    for(const z of [-8.01,-8.83]){
      mesh(kit.cyl(.176,.07,'y',10),CASTD,0,1.64,z,yoke);
      mesh(kit.cyl(.118,.118,'y',6),DKST,0,1.59,z,yoke);
    }
    const latch=kit.group(yoke,-2.57,RY+.14,-9.02);
    const zinc=MACH.clone();zinc.emissive.setHex(0x989ba2);
    mesh(side(hull([[0,0,.42],[1.08,0,.39]],10),-.13,.23,.058),CAST,0,0,0,latch);
    const hook=new T.Shape();
    hook.moveTo(-.5,.04);hook.lineTo(-.34,.39);hook.lineTo(-.19,.39);
    hook.quadraticCurveTo(0,.24,.2,.39);hook.lineTo(.4,.31);
    hook.lineTo(.43,-1.83);hook.quadraticCurveTo(.38,-2.04,.19,-1.87);
    hook.lineTo(-.06,-1.72);hook.lineTo(-.06,-1.59);hook.lineTo(.11,-1.59);
    hook.bezierCurveTo(.29,-1.59,.29,-1.31,.1,-1.31);
    hook.lineTo(-.36,-1.31);hook.lineTo(-.36,-1.17);hook.lineTo(-.16,-.95);
    hook.lineTo(-.16,-.29);hook.lineTo(-.46,-.29);hook.closePath();
    for(const [z,y,w,h] of [[0,0,.47,.37],[.135,-.71,.129,.55]]){
      hook.holes.push(new T.Path(kit.rshape(w,h,.059).getPoints(3).map(p=>new T.Vector2(p.x+z,p.y+y))));
    }
    mesh(side(hook,-.205,-.126,.009),zinc,0,0,0,latch);
    mesh(kit.cyl(.156,.27,'x',12),MACH,-.15,0,0,latch);
    mesh(kit.lathe([[0,0],[.229,0],[.22,.045],[.17,.102],[.095,.13],[0,.14]],16).rotateZ(PI/2),MACH,-.209,0,0,latch);
    mesh(kit.cyl(.27,.13,'x',14),MACH,-.184,0,1.11,latch);
    mesh(kit.cyl(.213,.13,'x',14),CASTD,-.27,0,1.11,latch);
    for(const a of [.21,1.781])mesh(new T.BoxGeometry(.018,.053,.292),BLK,-.336,0,1.11,latch).rotation.x=a;

  })();

  yield;
  /* ---------- head (origin on the chop pivot; built in the DOWN pose) ---------- */
  const SLIDE = opts.slide == null ? -.5 : opts.slide;
  const rails = kit.group(saw, 0,0,SLIDE); parts.rails = rails;
  (function(){
    const capZ=RZ1+Math.min(1.12,Math.max(0,-11.3-SLIDE-RZ1));
    const RL=RZ0-capZ, RM=(RZ0+capZ)/2;
    // Alternating light and dark longitudinal reflections on ground steel.
    const steelMap=kit.tex(kit.canvas(512,8,(g,w,h)=>{
      const grad=g.createLinearGradient(0,0,w,0);
      for(const [p,c] of [[0,'#999ca2'],[.07,'#f4f4f4'],[.102,'#fff'],[.16,'#b2b7be'],[.24,'#656970'],[.29,'#86898b'],[.37,'#424548'],[.5,'#858585'],[.65,'#55585a'],[.74,'#777b81'],[.81,'#c5ccd1'],[.87,'#fff'],[.92,'#a9acb0'],[1,'#999ca2']])grad.addColorStop(p,c);
      g.fillStyle=grad;g.fillRect(0,0,w,h);
    }));
    const RAIL=new T.MeshStandardMaterial({map:steelMap,roughness:.2,metalness:.23,emissiveMap:steelMap,emissive:0x999faa});
    for(const x of railX){
      mesh(kit.cyl(RR,RL,'z',28),RAIL,x,RY,RM,rails);
      mesh(kit.cyl(.78,.65,'z',20),CAST,x,RY,RZ0+.03,rails);
      mesh(kit.cyl(.546,.135,'z',20),CASTD,x,RY,RZ0+.37,rails);
      mesh(kit.cyl(.33,.166,'z',8),MACH,x,RY,RZ0+.4,rails);
    }
    // 10/231. Fork leaves the return spring visible between the ears.
    const car=hull([[RZ0-.48,RY,.96],[PV.z+.2,PV.y,1.14],[PV.z-1.2,PV.y-.3,.86]],14);
    for(const s of [-1,1])mesh(side(car,s*1.54-.26,s*1.54+.26,.103),CAST,0,0,0,rails);
    const web=kit.rshape(3.73,1.48,.22);
    for(const [x,y,w,h] of [[-1.23,-.07,.61,.96],[.09,.36,.93,.32]]){
      const path=kit.rshape(w,h,.12).getPoints(3).map(p=>new T.Vector2(p.x+x,p.y+y));
      web.holes.push(new T.Path(path));
    }
    mesh(front(web,PV.z-.94,PV.z+.98,.052,4),CAST,0,PV.y-1.56,0,rails);
    mesh(front(hull([[-1.24,-.2,.41],[-1.24,.18,.41],[1.15,.07,.49]],10),-.03,.03,.014),CAST,0,PV.y-1.56,PV.z+.881,rails);
    mesh(front(hull([[-1.2,0,.052],[1.2,0,.052]],8),-.11,.11,.021),CAST,0,PV.y-.81,PV.z+.92,rails);
    mesh(rounded(.15,.21,.28,.05,.022),CAST,.67,PV.y-.76,PV.z+.99,rails);
    mesh(kit.cyl(.42,4.34,'x',14),MACH,0,PV.y,PV.z,rails);
    mesh(kit.cyl(.42,.75,'x',16),DKST,-2.05,PV.y,PV.z,rails);
    mesh(kit.cyl(.295,.37,'z',14),DKST,1.485,PV.y-1.634,PV.z+1.12,rails);
    const tab=side(poly([[.91,-2.03],[1.14,-2.03],[1.43,-2.57],[1.73,-2.67],[1.77,-2.79],[1.36,-2.74]]),.23,.55,.036);
    const tp=tab.attributes.position;
    for(let i=0;i<tp.count;i++)tp.setX(i,tp.getX(i)+.46*T.MathUtils.smoothstep(-tp.getY(i),2.04,2.7));
    tab.computeVertexNormals();mesh(tab,CAST,0,PV.y+.132,PV.z,rails);
    // Cast lip around the cable return and its retaining screw, 074814.
    const returnSeat=hull([[1.16,-1.44,.27],[1.89,-1.61,.25],[1.37,-1.84,.19]],8);
    mesh(side(returnSeat,1.63,2.44,.025),CAST,0,PV.y,PV.z,rails);
    mesh(kit.cyl(.199,.13,'x',10),MACH,2.47,PV.y-1.68,PV.z+1.83,rails);
    for(const angle of [.32,1.89])mesh(new T.BoxGeometry(.018,.042,.22),DKST,2.54,PV.y-1.68,PV.z+1.83,rails).rotation.x=angle;
    mesh(kit.tube([[1.485,PV.y-1.634,PV.z+1],[1.97,PV.y-1.56,PV.z+1.64],[2.67,PV.y-1.46,PV.z+1.73],[3.04,PV.y-1.1,PV.z+.67],[3.08,PV.y-.38,PV.z-.64],[3.11,PV.y-.15,PV.z-1.48],[2.81,PV.y-.04,PV.z-3.38],[2.72,PV.y+1.44,PV.z-3.01],[2.74,PV.y+1.65,PV.z-.85],[2.7,PV.y+1.83,PV.z-.32]],.146,{segments:34,radial:8}),BLK,0,0,0,rails);
    {
      const stud=kit.group(rails,2.13,PV.y-1.91,PV.z+1.08);
      stud.rotation.x=.46;
      mesh(kit.cyl(.14,1.47,'y',10),MACH,0,0,0,stud);
      for(const y of [-.69,.11,.43])mesh(kit.cyl(.32,.24,'y',6),MACH,0,y,0,stud);
      mesh(rounded(.52,.31,1.58,.1,.04),CAST,0,-.36,-.57,stud);
      mesh(side(hull([[PV.z-.87,PV.y-2.71,.44],[PV.z+1.07,PV.y-1.75,.51],[PV.z+.72,PV.y-1.39,.32]]),1.56,2,.09),CAST,0,0,0,rails);
    }
    // Gussets leading into the fork ears and paired bolt seats.
    for(const s of [-1,1]){
      const brace=hull([[PV.z-.67,PV.y-.36,.19],[PV.z+.7,PV.y-1.46,.21]],8);
      mesh(side(brace,1.78,2.01,.049),CAST,0,0,0,rails).scale.x=s;
      mesh(kit.cyl(.22,.14,'z',10),CAST,s*1.62,PV.y-1.93,PV.z+.98,rails);
      mesh(kit.cyl(.128,.14,'z',6),DKST,s*1.62,PV.y-1.93,PV.z+1.04,rails);
    }
    // Wound spring between pivot ears with a bent leg against the fork.
    const lock=kit.group(rails,.62,PV.y-1.99,PV.z+1.29);
    mesh(kit.cyl(.18,1.54,'x',14),MACH,0,0,0,lock);
    mesh(kit.cyl(.28,.39,'x',14),DKST,-.7,0,0,lock);
    for(let i=0;i<10;i++){
      const a=PI*i/5;
      mesh(kit.cyl(.046,.36,'x',6),BLK,-.7,.26*Math.sin(a),.26*Math.cos(a),lock);
    }
    const coil=[];
    for(let i=0;i<=182;i++){
      const a=i*Math.PI/7;
      coil.push(new T.Vector3(-.91+i*.01,PV.y+.82*Math.sin(a),PV.z+.82*Math.cos(a)));
    }
    coil.push(new T.Vector3(.91,PV.y-1.3,PV.z+1.01));
    mesh(new T.TubeGeometry(new T.CatmullRomCurve3(coil),143,.069,4),DKST,0,0,0,rails);
    // Machined pivot caps and a flanged stop with two exposed hex heads.
    for(const s of [-1,1]){
      const plate=hull([[PV.z,PV.y,.96],[PV.z+.41,PV.y-1.27,.71],[PV.z-1.07,PV.y-1.13,.56]]);
      plate.holes.push(new T.Path(hull([[PV.z-.73,PV.y-1.02,.19],[PV.z+.24,PV.y-1.21,.16]],10).getPoints()));
      mesh(side(plate,1.98*s-.14,1.98*s+.14,.064),CAST,0,0,0,rails);
      const cap=hull([[0,0,.82],[1.01,.18,.36],[.83,.51,.29]],20);
      for(const [lo,hi] of [[1.86,2.97],[3.39,4.44]]){
        const bay=new T.Path();
        bay.absarc(0,0,.654,lo,hi,false);
        bay.absarc(0,0,.435,hi,lo,true);
        bay.closePath();cap.holes.push(bay);
      }
      cap.holes.push(new T.Path(poly([[-.02,.63],[.81,.63],[.72,.19],[.49,.18],[.3,.4],[-.02,.49]]).getPoints()));
      const bore=new T.Path();bore.absarc(0,0,.321,0,2*PI,true);cap.holes.push(bore);
      mesh(side(cap,2.13,2.53,.03,7),CAST,0,PV.y,PV.z,rails).scale.x=s;
      mesh(kit.cyl(.76,.134,'x',20),CASTD,s*2.14,PV.y,PV.z,rails);
      mesh(kit.cyl(.314,.07,'x',16),BLK,s*2.31,PV.y,PV.z,rails);
      mesh(new T.TorusGeometry(.272,.043,4,16).rotateY(PI/2),CASTD,s*2.525,PV.y,PV.z,rails);
      if(s<0){
        mesh(kit.cyl(.28,.12,'x',14),MACH,-2.58,PV.y+.07,PV.z+1.01,rails);
        mesh(kit.cyl(.237,.26,'x',6),MACH,-2.75,PV.y+.07,PV.z+1.01,rails);
        mesh(kit.cyl(.155,.19,'x',12),MACH,-2.94,PV.y+.07,PV.z+1.01,rails);
      }
    }
    // Depth stop and wing nut visible under the belt tail in 142640.
    const depth=kit.group(rails,2.59,PV.y,PV.z);
    const dog=poly([[.27,.67],[1.07,.09],[1.23,-.29],[1.12,-.54],[.87,-.65],[.46,-.29],[.61,-.1],[.09,.47]]);
    mesh(side(dog,.02,.157,.036),DKST,0,0,0,depth);
    mesh(side(hull([[-.21,-.37,.18],[-.51,-.65,.161]],10),.12,.58,.033),BLK,0,0,0,depth);
    for(const [z,y] of [[.96,-.4],[-.18,-.38]]){
      mesh(kit.cyl(.23,.32,'x',14),DKST,.148,y,z,depth);
      mesh(kit.cyl(.181,.077,'x',14),BLK,.33,y,z,depth);
      for(const a of [.3,1.871])mesh(new T.BoxGeometry(.012,.042,.19),CASTD,.37,y,z,depth).rotation.x=a;
    }
    mesh(kit.cyl(.147,.216,'x',12),DKST,.123,.43,-.45,depth);
    for(const a of [.4,1.971])mesh(new T.BoxGeometry(.023,.041,.19),BLK,.236,.43,-.45,depth).rotation.x=a;
    const clip=kit.group(depth,.49,-.48,-.51);
    mesh(new T.TorusGeometry(.175,.045,4,12),BLK,0,0,0,clip);
    clip.rotation.x=.63;

    mesh(side(hull([[.81,.57,.26],[2.48,1.28,.32]],10),-.53,.28,.053),CAST,0,0,0,depth);
    const wingMetal=MACH.clone();wingMetal.emissive.setHex(0x88898a);
    const adjust=kit.group(depth,.73,1.54,2.44);
    adjust.rotation.x=-.59;
    mesh(kit.cyl(.113,.94,'y',8),DKST,0,0,0,adjust);
    mesh(kit.cyl(.186,.75,'x',10),CAST,-.432,-.24,0,adjust);
    mesh(kit.cyl(.223,.24,'y',6),MACH,0,.17,0,adjust);
    for(const s of [-1,1]){
      const ear=hull([[s*.15,.12,.083],[s*.34,-.13,.121]],8);
      mesh(side(ear,-.089,.089,.022),wingMetal,0,0,0,adjust);
    }
    // Stamped oblique bracket and rubber pull on the left fork.
    const pullPlate=poly([[-.54,-2.34],[-.47,-1.53],[3.09,1.99],[4.17,.91],[.19,-2.93]]);
    for(const [z,y] of [[-.09,-1.91],[.6,-1.11],[.69,-1.63]]){
      const hole=new T.Path();hole.absarc(z,y,.138,0,2*PI);pullPlate.holes.push(hole);
    }
    mesh(side(pullPlate,-2.92,-2.79,.027,5),MACH,0,PV.y,PV.z,rails);
    for(const [z,y] of [[-.09,-1.91],[.6,-1.11]]){
      mesh(new T.TorusGeometry(.154,.021,4,12).rotateY(PI/2),MACH,-2.926,PV.y+y,PV.z+z,rails);
    }
    mesh(kit.cyl(.254,.17,'x',14),MACH,-2.97,PV.y-1.63,PV.z+.69,rails);
    mesh(kit.cyl(.208,.11,'x',14),CASTD,-3.07,PV.y-1.63,PV.z+.69,rails);
    for(const a of [.48,2.05])mesh(new T.BoxGeometry(.02,.05,.27),BLK,-3.13,PV.y-1.63,PV.z+.69,rails).rotation.x=a;
    const rubber=kit.group(rails,-2.89,PV.y+.3,PV.z+3.38);
    rubber.rotation.y=.11;rubber.rotation.x=.26;
    mesh(kit.cyl(.168,1.35,'x',12),MACH,-.62,0,0,rubber);
    mesh(kit.cyl(.201,.28,'x',14),CASTD,-1.17,0,0,rubber);
    mesh(side(hull([[0,0,.25],[-.41,-.96,.177]],14),-1.55,-1.19,.088),BLK,0,0,0,rubber);
    for(let j=0;j<5;j++)
      mesh(kit.cyl(.032,.33,'x',6),DKST,-1.37,-.53-.09*j,-.443-.031*j,rubber);
    for(const s of [-1,1]){
      mesh(new T.TorusGeometry(.36,.056,4,16).rotateY(PI/2),CAST,s*2.47,PV.y,PV.z,rails);
    }
    // Light switch lead around the outside of the motor-side fork, p633.
    const lead=[[-2.19,PV.y+.51,PV.z+1.26],[-2.32,PV.y+.46,PV.z+1.5],
      [-2.48,PV.y+.18,PV.z+1.91],[-2.48,PV.y-.53,PV.z+1.83],
      [-2.41,PV.y-1.36,PV.z+.7],[-2.41,PV.y-1.76,PV.z+.38],[-1.71,PV.y-1.79,PV.z+.36]];
    mesh(kit.tube(lead,.071,{segments:16,radial:6}),BLK,0,0,0,rails);
    // Two white straps, with locking heads and clipped tails.
    const strap=kit.group(rails,-2.81,PV.y+.21,PV.z+2.32);
    strap.rotation.x=-.79;
    const tape=kit.rshape(.96,2.22,.19);
    tape.holes.push(new T.Path(kit.rshape(.885,2.145,.153).getPoints(4)));
    mesh(front(tape,-.074,.074,0,4),HDPE,0,0,0,strap);
    mesh(rounded(.19,.19,.2,.034,.012),HDPE,-.46,.96,0,strap);
    mesh(new T.BoxGeometry(.05,.98,.128),HDPE,-.50,1.41,.03,strap).rotation.x=.33;
    const tie2=strap.clone();tie2.position.y+=.71;tie2.position.z+=.71;rails.add(tie2);
    // Grey moulded dust duct under the rails (DEWALT moulded on its side) from the carriage back to the rear bracket

    const duct=kit.plastic('#6a6a66',{roughness:.54,emissive:new T.Color('#41413e')});
    const channel=poly([[-.99,capZ+.13],[.99,capZ+.13],[1.17,RZ0-.8],[1.17,RZ0+.58],[-1.17,RZ0+.58]]);
    for(let j=0;j<7;j++){
      const z=RZ0-1-j*.56;
      channel.holes.push(new T.Path(kit.rshape(1.58,.25,.105).getPoints(2).map(p=>new T.Vector2(p.x,p.y+z))));
    }
    mesh(top(channel,DY+.19,DY+.31,.028,3),duct,0,0,0,rails);
    mesh(rounded(2.23,.16,RL-.1,.068,.035),duct,0,DY+1.19,RM,rails);
    for(const s of [-1,1])mesh(rounded(.17,1.02,RL,.065,.04),duct,s*1.04,DY+.74,RM,rails).rotation.y=s*.009;
    const mouth=kit.rshape(2.23,1.03,.43);
    mouth.holes.push(new T.Path(kit.rshape(1.92,.79,.32).getPoints(4)));
    mesh(front(mouth,RZ0-.53,RZ0+.69,.05,4),CAST,0,DY+1.05,0,rails);
    mesh(rounded(1.96,.83,.03,.33,.009),BLK,0,DY+1.05,RZ0+.14,rails);
    for(const x of [-.52,.52])mesh(kit.cyl(.109,.16,'y',8),DKST,x,DY+.49,RZ0+.46,rails);
    const dl = plane(kit.canvas(256,64,(g,w,h)=>{ g.clearRect(0,0,w,h); logo(g,w/2+2,52,46,'#454543'); logo(g,w/2,50,46,'#888985');
      g.fillStyle='#888985';g.fillRect(39,5,178,3);g.fillRect(39,54,178,3);
    }), 2.72,.68,{transparent:true}); dl.rotation.y = -PI/2; dl.position.set(RX-1.15,DY+.74,RM+.19); rails.add(dl);
    dl.material.emissiveMap=dl.material.map;dl.material.emissive.setHex(0x777777);
    const mark=dl.clone();mark.position.x=1.15;mark.rotation.y=PI/2;rails.add(mark);
    // Round lower wall and flared outlet below the slotted duct.
    const outlet=kit.lathe([[.85,0],[1.02,0],[1.12,.13],[1.12,.62],[1,.75],[.85,.75],[.85,0]],20);
    mesh(outlet.rotateX(PI/2),duct,0,DY+.38,RZ1+.28,rails);
    for(const s of [-1,1]){
      const bend=kit.tube([[s*.74,DY+.29,RZ1+3.31],[s*.72,DY+.26,RZ1+2.26],[s*.69,DY+.08,RZ1+1.2],[s*.59,DY-.14,RZ1+.55]],.346,{segments:9,radial:8});
      mesh(bend,duct,0,0,0,rails);
    }
    const belly=new T.LatheGeometry([new T.Vector2(1,0),new T.Vector2(1,RL-.82)],14,-PI*.5,PI);
    mesh(belly.rotateX(PI/2),duct,0,DY+.93,capZ+.64,rails);
    // rear bracket: cast end piece tying the rails together, triangle-cored web, round dust port below
    const rb=hull([[railX[0],RY,.89],[railX[1],RY,.89],[RX,DY+.08,.89]],20);
    // Open ribs bridge the top of the two cylindrical end sockets.
    // Rear plate travels with the bars. Limit the offset at full extension.
    const crown=kit.rshape(3.55,.75,.11);
    for(const [i,s] of [[-1,1],[0,-1],[1,1]]){
      const window=hull([[i-.48,s*.248,.044],[i+.48,s*.248,.044],[i,-s*.24,.044]],7);
      crown.holes.push(new T.Path(window.getPoints()));
    }
    mesh(top(crown,RY+.69,RY+.84,.028,4),CAST,0,0,capZ,rails);
    // Cored V-A-V web across the crown, seen end-on in pawn-25425036371-a.
    for(const pts of [[[-.42,.085],[.42,.085],[0,.64]],
        ...[-1,1].map(s=>[[s*.184,.687],[s*1.034,.687],[s*.62,.128]])]){
      rb.holes.push(new T.Path(hull(pts.map(([x,y])=>[x,RY+y,.05]),8).getPoints()));
    }
    mesh(front(rb,capZ-.18,capZ+.18,.037),CAST,0,0,0,rails);
    for(const x of railX){
      mesh(kit.cyl(.81,.69,'z',22),CAST,x,RY,capZ,rails);
      mesh(kit.cyl(.571,.09,'z',18),MACH,x,RY,capZ+.34,rails);
      mesh(kit.cyl(.48,.044,'z',18),CASTD,x,RY,capZ-.352,rails);
      mesh(kit.cyl(.375,.052,'z',14),DKST,x,RY,capZ-.356,rails);
      const rib=hull([[x*.46,DY+.31,.13],[x,RY-.38,.12],[x*.38,RY-.38,.11]],8);
      mesh(front(rib,capZ-.29,capZ-.13,.035),CAST,0,0,0,rails);
    }
    // Short eccentric transition, joining the underside of the channel
    // to the round port without an open sightline below the duct.
    const boot=hull([[0,DY-.3,1.19],[0,DY+.51,1.025]],18);
    mesh(front(boot,RZ1-.365,capZ+.28,.089),duct,0,0,0,rails);
    mesh(kit.cyl(1.067,.04,'z',24),BLK,0,DY-.3,RZ1-.431,rails);
    // Turned socket and clean reducing sleeve. The outlet flares to the
    // four inch hose only at its clamp. Keep the hose centre at the datum.
    const throat=kit.lathe([[1.08,-1.55],[1.34,-1.55],[1.37,-1.31],[1.43,-1.23],[1.43,-1.04],[1.34,-.98],[1.27,-.33],[1.08,-.33],[1.08,-1.55]],24);
    mesh(throat.rotateX(PI/2),CAST,RX,DY-.3,RZ1,rails);
    const cuff=kit.plastic('#9a9790',{roughness:.76,emissive:new T.Color('#32312f')});
    mesh(kit.lathe([[1.15,-1.22],[1.44,-1.22],[1.5,-1.32],[1.5,-2.42],[1.55,-2.53],[1.89,-2.8],[1.98,-2.89],[1.98,-3.13],[1.8,-3.13],[1.77,-2.96],[1.15,-2.55],[1.15,-1.22]],28).rotateX(PI/2),cuff,RX,DY-.3,RZ1,rails);
    mesh(kit.cyl(.29,.51,'z',12),BLK,1.71,RY,capZ-.55,rails);
    // p711 shows the worm and narrow strap on the hose just aft of the reducer.
    if(opts.hose!==false){
      mesh(kit.cyl(2.033,.26,'z',32),MACH,RX,DY-.3,RZ1-3.27,rails);
      for(let j=0;j<16;j++){
        const a=j*.058;
        mesh(new T.BoxGeometry(.039,.034,.158),DKST,2.033*Math.sin(a),DY-.3+2.033*Math.cos(a),RZ1-3.27,rails).rotation.z=-a;
      }
      mesh(kit.cyl(.127,.78,'x',8),MACH,-.41,DY+1.75,RZ1-3.27,rails);
      mesh(kit.cyl(.141,.16,'x',6),MACH,.028,DY+1.75,RZ1-3.27,rails);
    }
    // The first points ride the bevel bracket. Route the remainder after
    // transforming the exit to shelf coordinates so gravity stays vertical.
    function drop(points,slide,r,finish=BLK){
      const mit=(opts.miter||0)*PI/180;
      const path=points.map(([x,y,z])=>new T.Vector3(x,y-TB,z+slide)
        .applyAxisAngle(new T.Vector3(0,0,1),bevel)
        .applyAxisAngle(new T.Vector3(0,1,0),mit)
        .add(new T.Vector3(0,TOP,FZ)).toArray());
      const [x,y,z]=path[path.length-1], rear=Math.min(SZ0-1.13,z-.38);
      if(r<.08)path.push([x-.07,y-.92,z-.04],[x-.07,SY+.18,rear+.24]);
      path.push([x,r<.08?SY-.04:y-.34,rear],[x+.07,SY-1,rear-.13],
        [x+.24,2.1,rear-.29],[x+.39,.45,rear-.32],[x+.89,r+.02,rear-.44],[x+2,r+.02,rear-.51]);
      mesh(leadTube(path,r),finish,0,0,0,group);
    }
    drop([[-1.71,RY,capZ-.35],[-1.74,RY-.23,capZ-.56],[-1.74,DY+.54,capZ-.65],
      [-1.84,DY-.56,capZ-.67],[-1.91,TB-.38,capZ-.62]],SLIDE,.123);
    drop([[-2.96,PV.y-1.63,PV.z+.69],[-3.38,PV.y-1.91,PV.z+.33],
      [-3.47,TB+3.7,PV.z+.18],[-3.34,TB+.2,PV.z+.12],[-3.29,TB-2.14,PV.z+.05]],SLIDE,.05,kit.plastic('#bcbec0'));
  })();
  const port = new T.Object3D(); port.position.set(RX, DY-.3, RZ1-2.9); rails.add(port); parts.port = port;
  const head = kit.group(rails, PV.x, PV.y, PV.z); parts.head = head;
  // Photo fit relative to the bed and fence. Keep the cutting pose just below the insert.
  const REST=.876, RAISE=.9, c0=Math.cos(RAISE), s0=Math.sin(RAISE);
  const reach=8.43+hingeBack;
  const A={y:5.54*c0-reach*s0,z:reach*c0+5.54*s0};
  const MO={y:A.y-2.43*c0+9.68*s0,z:A.z-2.43*s0-9.68*c0};
  const DOWN=Math.asin(((opts.arborHeight??5.77)-7.32)/Math.hypot(A.y,A.z))-Math.atan2(A.y,A.z);

  // blade
  yield;
  // Red-coated plate with an exposed carbide edge.
  // 093633. Twenty-two intervals across a half turn, two seven-pitch slot gaps.
  const toothCount=44,teeth=[],pitch=2*PI/toothCount;
  const carbide=new T.MeshStandardMaterial({color:0x89898c,metalness:.37,roughness:.38});
  const slots=[2,9,16,24,31,38];
  for(let i=0;i<toothCount;i++){
    const point=(u,r)=>{
      const theta=.55-REST-(i+u)*pitch;
      return [r*Math.cos(theta),r*Math.sin(theta)];
    };
    const edge=[[0,6],[.025,5.84],[.047,5.79],[.084,5.767]];
    if(slots.includes(i)){
      edge.push([.087,5.11]);
      for(let j=0;j<=10;j++){
        const a=-.2-j*.588;
        edge.push([.112+.158*Math.sin(a),5.015+.116*Math.cos(a)]);
      }
      edge.push([.135,5.11],[.136,5.768]);
    }
    edge.push([.17,5.78],[.24,5.823],[.34,5.908],[.9,5.97]);
    for(const q of edge)teeth.push(point(...q));
    mesh(side(poly([point(0,6),point(.02,5.85),point(-.084,5.85),point(-.084,5.978)]),-.061,.061,0),MACH,0,A.y,A.z,head);
  }
  const lacquer=kit.canvas(1536,1536,g=>{
    g.translate(768,768);
    const fade=g.createRadialGradient(0,0,0,0,0,768);
    for(const [p,c] of [[0,'#92252c'],[.77,'#be2633'],[.798,'#981926'],[.81,'#e44043'],[.82,'#931520'],[.824,'#615d60'],[1,'#919093']])fade.addColorStop(p,c);
    g.fillStyle=fade;g.fillRect(-768,-768,1536,1536);
    for(let i=118;i<768;i+=1.73){
      g.strokeStyle=i%5<2?'#ffefe923':'#140c111f';
      g.lineWidth=.8;g.beginPath();g.arc(0,0,i,0,2*PI);g.stroke();
    }
    g.lineCap='round';g.lineWidth=8;g.strokeStyle='#231e20';
    for(let i=0;i<6;i++){
      for(const a of [-.18,.18]){
        g.save();g.rotate(a);g.beginPath();g.moveTo(642,-33);g.lineTo(680,-33);
        g.bezierCurveTo(704,-33,704,-10,680,-10);g.lineTo(650,-10);
        g.bezierCurveTo(627,-10,627,14,650,14);g.lineTo(677,14);
        g.bezierCurveTo(700,14,700,35,677,35);g.lineTo(653,35);g.stroke();g.restore();
      }
      g.rotate(PI/3);
    }
  });
  const coating=new T.MeshStandardMaterial({map:kit.tex(lacquer),roughness:.48,metalness:.19});
  coating.emissiveMap=coating.map;coating.emissive.setHex(0x888888);
  parts.blade=mesh(side(poly(teeth),-.045,.045,0),carbide,0,A.y,A.z,head);
  for(const x of [-.052,.052]){
    mesh(new T.CircleGeometry(4.87,96).rotateY(Math.sign(x)*PI/2),coating,x,A.y,A.z,head);
    mesh(new T.TorusGeometry(3.94,.027,4,72).rotateY(PI/2),REDP,x,A.y,A.z,head);
  }

  mesh(kit.cyl(1.25,.5,'x',24), DKST, .1,A.y,A.z, head);                                                 // inner flange

  // Link 209 swings from the stationary lug on the sliding carriage.
  const linkPivot=parts.linkPivot=kit.group(rails,0,PV.y-1,PV.z+.68);
  const linkage=kit.group(linkPivot,0,6.92,reach-.64);
  const drivePin=new T.Vector3(0,-.26,-.39);
  const lower=kit.group(head,0,A.y,A.z);
  const movingPlate=kit.group(lower,0,.38,.04);movingPlate.rotation.x=RAISE;
  // Upper guard angles run from forward toward up in head-local space.
  (function(){
    const alloy=CAST.clone();alloy.color.setHex(0xb5b6b9);alloy.emissive.setHex(0x48494e);
    const R=6.21, a0=-5*PI/180, a1=123*PI/180, hub=1.55;
    // The left casting ends just behind the outer lip.
    const aL = -10*PI/180, s = new T.Shape(); s.moveTo(Math.cos(aL)*R, Math.sin(aL)*R); s.absarc(0,0,R,aL,a1,false);
    s.quadraticCurveTo(-2.5,4.12,-1.19,3.55);s.quadraticCurveTo(-.58,3.13,Math.cos(a1)*hub, Math.sin(a1)*hub); s.absarc(0,0,hub,a1,aL,true); s.closePath();
    const ug = kit.group(head, 0,A.y,A.z); parts.upperGuard = ug;
    mesh(side(s, -.92, -.5, .12, 28), alloy, 0,0,0, ug);
    const rear=146*PI/180;
    const rb=new T.Shape();
    rb.absarc(0,0,R,a0,rear,false);
    rb.lineTo(-3.73,2.5);rb.lineTo(-2.21,1.14);rb.lineTo(-.84,-.83);
    rb.quadraticCurveTo(.6,-1.21,1.39,-.28);rb.closePath();
    mesh(side(rb,.46,1,.09,32),alloy,0,0,0,ug);
    for(const [z,y] of [[.38,5.24],[-2.84,4.79]]){
      mesh(kit.cyl(.24,.27,'x',10),CAST,1.09,y,z,ug);
      mesh(kit.cyl(.121,.1,'x',6),DKST,1.23,y,z,ug);
    }
    // Slightly proud die pad and the two stand-offs on the drive face.
    const pocket=kit.group(ug,1,1.03,3.04);
    mesh(side(kit.rshape(1.98,1.81,.107),-.08,.047,.024,4),alloy,0,0,0,pocket);
    const padLip=kit.rshape(2.04,1.87,.113);
    padLip.holes.push(new T.Path(kit.rshape(1.96,1.79,.083).getPoints(5)));
    mesh(side(padLip,.031,.069,.008,5),CAST,0,0,0,pocket);
    mesh(side(hull([[1.25,-.2,.11],[3.71,-.16,.09]]),.96,1.15,.035),CAST,0,0,0,ug);
    // Paired screws in the boss carrying the work light.
    mesh(side(poly([[4.88,3.5],[5.71,2.82],[6.66,.56],[6.52,.16],[5.98,.36],[5.43,1.94]]),-.74,.99,.085),CAST,0,0,0,ug);
    for(const [z,y] of [[5.46,2.54],[5.88,1.82]])
      mesh(kit.cyl(.141,1.14,'x',8),DKST,.474,y,z,ug);
    // Small clear light housing visible over the front edge of the guard.
    const pod=kit.group(ug,0,-2.17,5.99);pod.rotation.x=.46;
    const nose=poly([[4.6,2.13],[5.76,2.05],[6.65,.74],[6.72,-.03],[6.41,-.27],[5.89,.36],[4.6,1.42]]);
    mesh(side(nose,-.66,.66,.14),CAST,0,0,0,ug);
    const glass=new T.MeshStandardMaterial({color:0xc5c4c1,transparent:true,opacity:.32,roughness:.21,depthWrite:false});
    mesh(rounded(1.17,2.38,.18,.14,.06),glass,0,0,0,pod);
    mesh(front(hull([[0,1.12,.36],[0,1.82,.33]],14),-.24,.21,.07),glass,0,0,0,pod);
    mesh(kit.cyl(.32,.23,'y',14),CASTD,0,1.29,0,pod);
    mesh(kit.cyl(.274,.32,'y',14),MACH,0,1.535,0,pod);
        for(const sign of [-1,1]){
      mesh(rounded(.084,1.69,.18,.04,.026),glass,sign*.56,.08,.098,pod);
    }
    const stamp=kit.canvas(256,384,g=>{
      g.fillStyle=g.strokeStyle='#db3328';g.textAlign='center';g.font='900 44px Arial';
      ['DANGER','PELIGRO','DANGER'].forEach((s,i)=>g.fillText(s,128,40+42*i));
      g.lineWidth=15;g.beginPath();g.arc(128,252,99,0,2*PI);g.moveTo(55,179);g.lineTo(201,325);g.stroke();
      for(let j=0;j<4;j++)g.fillRect(84+j*21,207-(j%2)*17,15,92);
      g.fillRect(84,258,78,46);g.fillRect(64,244,17,45);
    });
    const tag=plane(stamp,.83,1.42,{transparent:true});tag.position.set(0,.18,.122);tag.renderOrder=5;pod.add(tag);
    for(const x of [-.32,.32])mesh(kit.cyl(.088,.13,'y',8),MACH,x,1.21,0,pod);
    // Rounded shoulder on the fixed cover.
    const rim = new T.LatheGeometry([[6.04,-.99],[6.2,-.95],[6.29,-.79],[6.32,-.48],[6.32,.47],[6.28,.76],[6.17,.9],[6.04,.91]].map(p=>new T.Vector2(...p)),48,a0,a1-a0).rotateZ(PI/2);
    mesh(rim, new T.MeshStandardMaterial({color:'#aaa9a8',roughness:.55,metalness:.45,side:T.DoubleSide}),0,0,0,ug);
    const edge=new T.TorusGeometry(6.255,.125,5,32,a1-.17).rotateZ(.17).rotateY(-PI/2);
    mesh(edge,DKST,.76,0,0,ug);
    // left face: yellow DEWALT crescent
    const cv = kit.canvas(1024,1024,(c,w,h)=>{ c.clearRect(0,0,w,h); const k=w/14; c.translate(w/2,h/2);
      // Straight wordmark in a tapered crescent, aligned with the chord.
      c.rotate(-.089);
      c.scale(k*.85,k);
      c.beginPath();c.moveTo(-3.96,-4.72);c.quadraticCurveTo(-4.12,-4.96,-3.46,-5.32);
      c.bezierCurveTo(-1.8,-6.48,1.55,-6.71,3.66,-5.07);
      c.quadraticCurveTo(4.25,-4.57,3.49,-4.54);c.lineTo(-3.68,-4.54);c.closePath();
      c.fillStyle='#ffbd08';c.fill();c.lineWidth=.035;c.strokeStyle='#353535';c.stroke();
      c.translate(0,-5.27);c.scale(.0092,.0091);c.fillStyle='#111';
      c.fillRect(-211,-66,422,11);c.fillRect(-211,54,422,11);logo(c,0,43,114,'#111');
    });
    const p = plane(cv, 13.8,13.8,{transparent:true}); p.rotation.y = -PI/2; p.position.set(-.935,A.y,A.z); head.add(p);
    // Stamped cover, pivot bushing and slotted black link, drawn in the raised side elevation.
    const cover=kit.group(ug); cover.rotation.x=RAISE;
    cover.position.z=.04;cover.position.y=.38;
    mesh(side(hull([[-4.78,.14,.64],[-2.04,.78,.71],[-1.06,1.94,.39]]),-1.28,-.57,.09),CAST,0,0,0,cover);
    const brow=poly([[2.5,5.74],[2.91,5.94],[4.12,5.42],[5.04,5.26],[5.07,4.65],[4.03,4.6],[3.11,5.03],[2.58,5.27]]);
    mesh(side(brow,-.76,.78,.12),alloy,0,0,0,cover);
    mesh(kit.cyl(.157,.34,'y',10),DKST,0,4.48,4.72,cover);
    const plate=new T.Shape();
    plate.moveTo(-1.15,-2.84);plate.bezierCurveTo(1.55,-3.99,3.94,-1.39,3.34,1.17);
    plate.quadraticCurveTo(3.08,2.47,1.4,3.68);plate.quadraticCurveTo(1,4.04,.64,3.72);
    plate.lineTo(-.84,2.32);plate.bezierCurveTo(-2.82,2.25,-2.85,.46,-1.65,-.35);
    plate.lineTo(-.88,-.9);plate.closePath();
    mesh(side(plate,-1.34,-1.04,.075,14),alloy,0,0,0,movingPlate);
    mesh(kit.cyl(3.05,.125,'x',48),MACH,-1.19,.06,.074,cover);
    mesh(kit.cyl(1.27,.21,'x',32),alloy,-1.31,.8,.1,cover);
    mesh(new T.TorusGeometry(1.04,.104,6,28).rotateY(PI/2),MACH,-1.41,.8,.1,cover);
    const arrow=poly([[-.02,-2.06],[.46,-1.78],[.36,-1.98],[1.01,-1.9],[1.48,-1.7],[1.54,-1.85],[1.05,-2.06],[.36,-2.15],[.53,-2.37]]);
    mesh(side(arrow,-1.37,-1.33,.011),CAST,0,0,0,movingPlate);
    for(const [r,x,m] of [[.98,-1.42,CASTD],[.79,-1.51,BLK],[.55,-1.57,DKST]])
      mesh(kit.cyl(r,.18,'x',24),m,x,.8,.1,cover);
    mesh(kit.cyl(.36,.16,'x',6),BLK,-1.66,.8,.1,cover);
    mesh(kit.cyl(.175,.17,'x',6),CASTD,-1.67,.8,.1,cover);
    for(const [z,y] of [[-.97,1.74],[3.22,.418],[-.72,-2.86]]){
      const pan=kit.group(movingPlate,-1.34,y,z);
      mesh(kit.lathe([[0,0],[.151,0],[.15,.04],[.12,.072],[.076,.086],[0,.09]],14).rotateZ(PI/2),MACH,0,0,0,pan);
      for(const a of [.21,1.781])mesh(new T.BoxGeometry(.012,.043,.181),DKST,-.086,0,0,pan).rotation.x=a;
    }
    const link=poly([[-3.21,-.65],[-1.04,-.7],[.63,1.88],[.85,2.04],[1.21,1.99],[1.48,1.66],[1.39,1.27],[-.36,-1.31],[-.74,-1.58],[-3.18,-1.54]]);
    const slot=hull([[-.56,-.82,.22],[.96,1.51,.235]]);
    link.holes.push(new T.Path(slot.getPoints()));
    mesh(side(link,-2.32,-2.13,.054),BLK,0,0,0,linkage);
    const strap=poly([[-2.7,-.68],[-4.02,-.79],[-4.36,-.96],
      [-reach+.41,-6.73],[-reach+.52,-7.12],[-reach+.88,-7.08],
      [-3.88,-1.66],[-3.55,-1.47],[-2.7,-1.46]]);
    mesh(side(strap,-2.32,-2.13,.043),BLK,0,0,0,linkage);
    for(const [z,y] of [[-.43,-.64],[-reach+.64,-6.92]]){
      const support=y<-5?linkage:cover;
      mesh(kit.cyl(.249,1.16,'x',10),MACH,-1.91,y,z,support);
      mesh(kit.cyl(.17,.2,'x',6),DKST,-2.49,y,z,support);
    }
  })();

  // Smoked guard rolls over the outside of the fixed metal casing.
  parts.lowerGuard=lower;
  (function(){
    const R=6.13,t0=182*PI/180,len=176*PI/180;
    // Clear rolled lip, dense annulus and a sharp aperture on the drive side.
    const profile=[[2.28,-.97,.97],[4.13,-1.02,.98],[5.39,-1.07,.95],[5.72,-1.07,.49],
      [6.03,-.86,.017],[R,-.54,.047],[R,.56,.047],[6.03,.88,.017],[5.95,1.09,.012],
      [5.72,1.18,.49],[5.39,1.18,.76],[4.16,1.22,.71],[4.14,1.22,.07],[1.4,1.13,.07]];
    const points=[],colors=[],idx=[],stride=profile.length,steps=48;
    for(let i=0;i<=steps;i++){
      const u=i/steps;
      profile.forEach(([r,x,alpha],j)=>{
        const a=t0+u*len+(1-u)**9*(r-4)*.083-u**12*Math.max(0,5.9-r)*.064;
        points.push(x,r*Math.sin(a),r*Math.cos(a));colors.push(1,1,1,alpha);
        const k=i*stride+j;
        if(i&&j&&!(j===6 && i>2 && i<steps-2))idx.push(k-stride-1,k-1,k,k-stride-1,k,k-stride);
      });
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(points,3));
    g.setAttribute('color',new T.Float32BufferAttribute(colors,4));
    g.setIndex(idx);g.computeVertexNormals();
    const smoke=new T.MeshStandardMaterial({color:'#26252a',emissive:0x323034,roughness:.32,vertexColors:true,transparent:true,depthWrite:false,side:T.DoubleSide});
    const shield=new T.Mesh(g,smoke);shield.renderOrder=2;lower.add(shield);
    const RIBM = new T.MeshStandardMaterial({color:'#827978',emissive:0x494245,transparent:true,opacity:.56,depthWrite:false,roughness:.21});
    // Edge-on, the open slots should reveal the tooth silhouette.
    RIBM.onBeforeCompile=shader=>{
      shader.vertexShader='varying vec3 vRimAxis;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n vRimAxis=normalize(normalMatrix*vec3(1.,0.,0.));');
      shader.fragmentShader='varying vec3 vRimAxis;\n'+shader.fragmentShader.replace('#include <opaque_fragment>','diffuseColor.a*=1.-.46*smoothstep(.32,.82,abs(dot(normalize(vViewPosition),vRimAxis)));\n#include <opaque_fragment>');
    };
    // In the raised elevation the diagonal vanes intersect two circular
    // boundaries. Extend the outermost vanes around the roller and light.
    const nl=31, il=new T.InstancedMesh(new T.BoxGeometry(.167,.081,1),new T.MeshStandardMaterial({color:0x353338,roughness:.24,metalness:.21,emissive:0x28272a}),nl),o=new T.Object3D();
    const rake=-.482-REST;
    for(let i=0;i<nl;i++){
      const offset=(i-(nl-1)/2)*.292;
      const start=Math.max(offset*.38,Math.sqrt(Math.max(0,4.17**2-offset**2)));
      const finish=Math.sqrt(5.58**2-offset**2);
      const mid=(start+finish)/2;
      o.position.set(-1.122,mid*Math.sin(rake)+offset*Math.cos(rake),mid*Math.cos(rake)-offset*Math.sin(rake));
      o.rotation.x=-rake;o.scale.z=finish-start;o.updateMatrix();il.setMatrixAt(i,o.matrix);
    }
    o.scale.z=1;
    il.castShadow=true; lower.add(il);
    const torsion=[];
    for(let i=0;i<=72;i++)torsion.push(new T.Vector3(-.82-i*.004,1.42*Math.sin(i*PI/6),1.42*Math.cos(i*PI/6)));
    mesh(new T.TubeGeometry(new T.CatmullRomCurve3(torsion),58,.024,4),DKST,0,0,0,lower);
    const backing=new T.Shape();
    backing.absarc(0,0,4.17,t0+.09,t0+len-.06,false);
    backing.absarc(0,0,2.69,t0+len-.06,t0+.09,true);backing.closePath();
    mesh(side(backing,-1.127,-.984,.035,16),BLK,0,0,0,lower);
    const inner=new T.TorusGeometry(4.14,.06,5,36,len-.15).rotateZ(t0+.09).rotateY(-PI/2);
    mesh(inner,DKST,-1.082,0,0,lower);
    const skirt=new T.Shape();
    skirt.absarc(0,0,6.28,t0-.21,t0+.09,false);
    skirt.absarc(0,0,4.08,t0+.09,t0-.15,true);
    skirt.closePath();
    mesh(side(skirt,.85,1.01,.04,8),RIBM,0,0,0,lower);
    const tail=new T.Shape();
    tail.absarc(0,0,6.17,t0-.21,t0+.14,false);
    tail.absarc(0,0,2.47,t0+.14,t0-.15,true);tail.closePath();
    mesh(side(tail,-.935,-.883,.014,10),new T.MeshStandardMaterial({color:'#281e28',transparent:true,opacity:.88,depthWrite:false}),0,0,0,lower);
    // The forward strip has a narrow central spine and rounded slot ends.
    // Charcoal rib faces and steel-grey slot returns just outside the tooth circle.
    const ladder=new T.MeshStandardMaterial({color:0x2a2a2d,roughness:.29,emissive:0x222225});
    const slot=new T.MeshStandardMaterial({color:0x36353a,emissive:0x1b1a1d,metalness:.38,roughness:.41,side:T.DoubleSide});
    // The face of each rung is solid. Through the clear sidewall its edge
    // fades with viewing angle, revealing the tips behind it.
    for(const m of [ladder,slot]){
      m.transparent=true;m.depthWrite=false;m.onBeforeCompile=RIBM.onBeforeCompile;
    }
    const start=t0+.07, sweep=len-.21;
    for(const x of [-.562,0,.562]){
      const bead=new T.TorusGeometry(R-(x?.025:0),x?.083:.033,4,40,sweep).rotateZ(start).rotateY(-PI/2);
      mesh(bead,ladder,x,0,0,lower).renderOrder=3;
    }
    // Thirty transverse guard ribs visible in both December 15 side views.
    const n=30;
    const rung=new T.BoxGeometry(1.26,.149,.218,4,1,1);
    const rp=rung.attributes.position;
    for(let j=0;j<rp.count;j++){
      const u=rp.getX(j)/.63;
      rp.setZ(j,rp.getZ(j)-.085*u*u);
      rp.setY(j,rp.getY(j)*(1+1.32*u**6+.36*Math.exp(-110*u*u)));
    }
    rung.computeVertexNormals();
    const im=new T.InstancedMesh(rung,ladder,n);
    for(let i=0;i<n;i++){
      const th=t0+(.29+(i+.5)*2.27/n);
      o.position.set(0,Math.sin(th)*(R+.046),Math.cos(th)*(R+.046));
      o.rotation.set(-th,0,0);o.updateMatrix();im.setMatrixAt(i,o.matrix);
    }
    im.renderOrder=3;lower.add(im);
    const shade=new T.LatheGeometry([new T.Vector2(6.036,-.54),new T.Vector2(6.036,.54)],48,start,sweep).rotateZ(PI/2);
    mesh(shade,slot,0,0,0,lower).renderOrder=1;
    // Narrow steel reflection visible down the slots behind the spine.
    const glint=new T.LatheGeometry([new T.Vector2(6.044,-.095),new T.Vector2(6.044,-.039)],44,start,sweep).rotateZ(PI/2);
    const steelSlot=slot.clone();steelSlot.color.setHex(0x888984);steelSlot.emissive.setHex(0x3f3f41);
    steelSlot.onBeforeCompile=slot.onBeforeCompile;
    mesh(glint,steelSlot,0,0,0,lower).renderOrder=2;
    for(const s of [-1,1]){
      const lip=new T.TorusGeometry(5.415,.032,4,40,len-.1).rotateZ(t0+.04).rotateY(-PI/2);
      mesh(lip,DKST,s<0?-1.072:1.2,0,0,lower);
    }
    const roller=kit.group(lower);roller.rotation.x=-t0-.062;
    mesh(side(hull([[5.25,.32,.42],[6.46,-.31,.43]]),.93,1.2,.08),RIBM,0,0,0,roller);
    mesh(kit.cyl(.448,.56,'x',20),BLK,1.14,-.31,6.46,roller);
    mesh(kit.lathe([[0,0],[.221,0],[.207,.09],[.13,.15],[0,.166]],16).rotateZ(-PI/2),MACH,1.41,-.31,6.46,roller);
    mesh(side(hull([[5.45,.19,.33],[6.29,-.29,.35]]),-1.18,-.92,.065),BLK,0,0,0,roller);
    mesh(kit.cyl(.371,.22,'x',18),CASTD,-1.21,-.29,6.29,roller);
    mesh(kit.lathe([[0,0],[.203,0],[.198,.091],[.153,.144],[.075,.176],[0,.18]],16).rotateZ(PI/2),MACH,-1.31,-.29,6.29,roller);
    mesh(kit.cyl(1.16,1.5,'x',24), CASTD, 0,0,0, lower);                                                     // hub
  })();

  yield;
  // Motor dimensions estimated from the end badge toward the gearbox.
  const motor=parts.motor=kit.group(head,-5.27,MO.y,MO.z);
  motor.rotation.x=RAISE;
  motor.scale.set(.985,1.061,1.061);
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
    for(let i=0;i<44;i++){
      const a=i*PI/22;
      if(Math.abs(Math.sin(a+.37))<.156||Math.abs(a-1.32)<.31)continue;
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
      mesh(kit.cyl(.15,.04,'z',10),recess,0,0,.015,plug);
      mesh(kit.cyl(.086,.045,'z',6),graphite,0,0,.019,plug);
    }
    // Opposed brush access plugs in the unvented sectors of the cap (156).
    for(const a of [-.37,PI-.37]){
      const seat=kit.group(motor,1.16,1.705*Math.sin(a),1.705*Math.cos(a));
      seat.rotation.x=-a;
      mesh(kit.cyl(.46,.16,'z',18),graphite,0,0,.017,seat);
      mesh(kit.cyl(.408,.079,'z',20),BLK,0,0,.101,seat);
      mesh(kit.cyl(.338,.026,'z',14),graphite,0,0,.14,seat);
      mesh(new T.BoxGeometry(.55,.065,.012),recess,0,0,.155,seat).rotation.z=.12;
    }
    // Recessed ventilation slots around the rear shoulder.
    for(let i=0;i<12;i++){
      const a=2.36+i*.18;
      wrap([[1.67,1.77],[1.8,1.79],[2.75,1.79],[2.84,1.77]],a,a+.103,2,recess);
    }
    // Rating field on the back of the motor barrel, visible from above.
    const data=kit.canvas(512,256,(g,w,h)=>{
      g.translate(w,h);g.rotate(PI);g.fillStyle='#d5a736';g.fillRect(0,0,w,h);
      g.fillStyle='#222';g.font='900 44px Arial';g.fillText('DEWALT   DWS780',14,49);
      g.font='bold 26px Arial';g.fillText('12"   305 mm     120 V     15 A',14,86);
      for(let i=0;i<9;i++)for(let j=0;j<75;j++)
        if((i*3+j)%9)g.fillRect(14+j*6.42,101+i*16,5.15,9);
    });
    const label=new T.CylinderGeometry(1.839,1.808,2.16,14,1,true,4.19,.71);
    label.rotateZ(-PI/2);label.rotateX(-.54);
    mesh(label,decalMat(data),2.88,0,0,motor,false);
    // Broad top pad and split line across the yellow moulding.
    mesh(rounded(1.03,.24,1.22,.11,.06),graphite,.7,1.64,.41,motor).rotation.x=.24;
    for(const a of [.49,PI-.49]){
      wrap([[1.55,1.773],[4.13,1.832]],a-.011,a+.011,1,parting);
      wrap([[.52,1.764],[1.6,1.815]],a-.011,a+.011,1,recess);
    }
    for(const a of [.46,1.83,3.64,5.15]){
      const y=1.805*Math.sin(a),z=1.805*Math.cos(a);
      mesh(kit.cyl(.222,1.48,'x',10),motorPaint,4.92,y,z,motor);
      mesh(kit.cyl(.172,.057,'x',10),recess,4.165,y,z,motor);
      mesh(kit.cyl(.108,.065,'x',6),DKST,4.151,y,z,motor);
    }
    const inlet=kit.group(motor,4.67,1.56,.88);inlet.rotation.x=.47;
    mesh(kit.cyl(.41,.24,'y',18),motorPaint,0,.02,0,inlet);
    mesh(kit.cyl(.334,.27,'y',14),graphite,0,.21,0,inlet);
    mesh(kit.cyl(.25,.28,'y',10),BLK,0,.38,0,inlet);
    const cord=[ [4.67,1.87,1.02],[4.67,2.11,1.28],[4.73,2.38,1.94],[5.05,2.84,3.36],[5.87,2.62,4.88] ];

    mesh(kit.tube(cord,.149,{segments:19,radial:8}),BLK,0,0,0,motor);
    mesh(kit.tube([[4.51,1.53,-.71],[4.96,1.97,-.7],[5.72,2.25,-.42],[6.25,2.27,.27],[6.84,2.19,.93],[7.46,1.59,1.39]],.18,{segments:20,radial:8}),BLK,0,0,0,motor);
    const art=kit.canvas(384,384,(g,w,h)=>{
      g.translate(192,192);g.fillStyle='#ffbe0a';g.beginPath();g.arc(0,0,187,0,2*PI);g.fill();
      g.rotate(-1.11);g.fillStyle='#101012';g.fillRect(-166,-61,332,10);g.fillRect(-166,52,332,10);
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
  const cheek=hull([[-reach+.06,-5.37,.69],[-5.12,.21,.54],[-3.77,.67,.31],[-7.16,-3.78,.25]]);
  mesh(side(cheek,-1.49,-.22,.12),CASTD,0,0,0,casting);
  const inset=hull([[-reach+.52,-5.1,.28],[-5.15,-.23,.25],[-4.15,.41,.12],[-7.03,-3.42,.15]]);
  mesh(side(inset,-1.54,-1.44,.035),CAST,0,0,0,casting);
  for(const [z,y] of [[-reach,-5.54],[-reach+.97,-4.65],[-4.32,-1.23]]){
    mesh(kit.cyl(.274,.39,'x',14),CAST,-1.5,y,z,casting);
    mesh(kit.cyl(.156,.44,'x',6),DKST,-1.5,y,z,casting);
  }
  // Moving link shoe nests inside the fixed pull plate.
  const shoe=kit.group(linkage,-2.26,-5.86,-reach+1.72);
  shoe.rotation.x=.79;
  mesh(front(kit.rshape(1.14,1.61,.13),-.072,.072,.027,3),MACH,0,0,0,shoe);
  mesh(side(kit.rshape(1.07,1.61,.13),-.652,-.583,.019,3),MACH,0,0,.28,shoe);
  mesh(kit.cyl(.166,.168,'x',6),MACH,-.57,-.46,0,shoe);
  mesh(kit.tube([[-.38,-1.38,-.23],[-.41,-.64,-.18],[-.41,.61,-.18],[-.18,.99,.04],[.64,1.09,.13]],.095,{segments:14,radial:7}),BLK,0,0,0,shoe);
  const transmission=poly([[-2.57,.07],[-3.19,.44],[-5.38,-1.04],[-9.66,-3.52],[-9.97,-5.31],[-8.57,-5.17],[-5.36,-3.19],[-3.59,-1.26]]);
  mesh(side(transmission,1.25,2.57,.114),CASTD,0,0,0,casting);
  mesh(side(hull([[-4.44,-1.89,.126],[-8.83,-4.64,.101]]),2.48,2.63,.041),MACH,0,0,0,casting);
  const gear=new T.Shape();
  gear.moveTo(.79,.79);gear.lineTo(-.72,2.1);gear.quadraticCurveTo(-1.64,2.97,-3.56,1);
  gear.lineTo(-3.2,.82);gear.bezierCurveTo(-.94,1.61,-1.24,-1.12,0,-1.12);
  gear.absarc(0,0,1.12,-PI/2,PI/4,false);gear.closePath();
  mesh(side(gear,.66,2.12,.21,8),MACH,0,0,0,casting);
  const alloyDrive=MACH.clone();alloyDrive.emissive.setHex(0x575759);
  const lug=hull([[0,0,.84],[-.87,1.48,.63]],32);
  lug.holes.push(new T.Path(poly([[-.31,.93],[-1.06,1.54],[-1.27,.76]]).getPoints()));
  mesh(side(lug,2.03,2.78,.075),alloyDrive,0,0,0,casting);
  mesh(side(poly([[-.35,.95],[-1.01,1.43],[-1.17,.81]]),2.16,2.24,0),CASTD,0,0,0,casting);
  for(const [p,q] of [[[-.34,.91],[-1.23,.73]],[[-1.23,.73],[-1.1,1.56]],[[-1.1,1.56],[-.34,.91]]])
    mesh(side(hull([[...p,.078],[...q,.078]],10),2.72,2.857,.025),alloyDrive,0,0,0,casting);
  for(const [z,y] of [[.15,-.21],[-.63,1.51],[-.42,2.01]]){
    mesh(kit.cyl(.35,.44,'x',14),CAST,2.76,y,z,casting);
    mesh(kit.cyl(.196,.06,'x',10),CASTD,2.993,y,z,casting);
  }
  for(const [z,y] of [[3.76,4.83],[3.29,4.58],[.61,5.25],[-1.39,5.56],[-1.3,4.75],[1.25,1.05]]){
    mesh(kit.cyl(.228,.22,'x',10),CAST,1.05,y,z,casting);
    mesh(kit.cyl(.128,.05,'x',6),MACH,1.18,y,z,casting);
  }
  // Figure-eight keeper, lower pivot pin and upper star recess.
  const keeper=kit.group(casting,3.028,1.82,-.5);
  keeper.rotation.x=.22;
  const eye=kit.rshape(.53,1.03,.245);
  mesh(side(eye,-.16,.068,.033,6),alloyDrive,0,0,0,keeper);
  for(const y of [-.224,.224]){
    mesh(new T.TorusGeometry(.181,.032,4,14).rotateY(PI/2),MACH,.081,y,0,keeper);
    mesh(kit.cyl(.154,.12,'x',14),DKST,.099,y,0,keeper);
    if(y>0){
      const star=Array.from({length:12},(_,i)=>{const r=i%2?.055:.105;return [r*Math.sin(i*PI/6),r*Math.cos(i*PI/6)]});
      mesh(side(poly(star),.158,.165,0),BLK,0,y,0,keeper);
    }else mesh(kit.cyl(.114,.157,'x',14),CASTD,.159,y,0,keeper);
  }
  mesh(kit.cyl(.334,.122,'x',20),MACH,3.042,-.21,.15,casting);
  mesh(new T.TorusGeometry(.326,.021,4,22).rotateY(PI/2),CAST,3.097,-.21,.15,casting);
  for(const [y,z,r] of [[5.02,.47,.228],[4.26,.38,.156]]){
    mesh(kit.cyl(r,.38,'x',12),CAST,1.16,y,z,casting);
    if(r>.2){
      mesh(kit.cyl(.246,.125,'x',6),MACH,1.39,y,z,casting);
      mesh(kit.cyl(.115,.04,'x',12),DKST,1.456,y,z,casting);
    }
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
      return poly(curve.getPoints(points.length*2).slice(0,-1).map(p=>U(p.x,p.y)));
    }
    const shell=profile([[-1.1,3.5],[-2.6,3.6],[-3.6,2.25],[-5.6,1.35],[-8.14,.31],[-8.96,.79],[-9.66,.72],[-11.54,-.45],[-12.48,-1.87],[-12.19,-3.58],[-10.54,-4.68],[-9.66,-4.52],[-5.15,-2.39],[-4.34,-2.15],[-3.85,-1.79],[-3.47,-.83],[-2.51,.31],[-1.12,1.87]]);
    parts.beltCover=mesh(side(shell,1.05,2.36,.36),CAST,0,0,0,head);
    mesh(side(shell,2.39,3.78,.39),YEL,0,0,0,head);
    mesh(side(shell,2.32,2.43,.04),DKST,0,0,0,head);
    const collar=profile([[-.6,1.95],[-.35,3.85],[-1,4.45],[-2.85,4.5],[-4.35,3.65],[-5.1,2.35],[-4.35,1.95],[-2.75,2.65],[-1.85,1.65]]);
    mesh(side(collar,1.08,3.58,.32),YEL,0,0,0,head);
    // Grey gearcase neck at the front seam of the yellow clamshell.
    mesh(side(profile([[-.5,2.02],[-.31,3.76],[-.82,4.34],[-1.92,4.38],[-2.4,3.51],[-2.15,1.95]]),.76,1.49,.16),CAST,0,0,0,head);
    mesh(rounded(.56,.51,.21,.074,.03),YEL,3.23,2.58,-.46,casting);
    mesh(rounded(.41,.31,.085,.065,.02),CASTD,3.23,2.58,-.339,casting);
    const panel=profile([[-2.19,1.63],[-3.12,1.85],[-4.14,1.04],[-9.44,-1.05],[-9.82,-1.48],[-9.63,-2.56],[-9.15,-3.12],[-8.67,-3.09],[-4.1,-1.28],[-3.63,-.58],[-2.34,.61]]);
    mesh(side(panel,3.59,3.936,.13),YEL,0,0,0,head);
    mesh(side(profile([[-2.13,2.82],[-2.51,2.91],[-3.39,2.23],[-4.7,1.53],[-4.09,1.4],[-3.22,1.91]]),3.56,3.87,.11),YEL,0,0,0,head);
    const amber=kit.plastic('#874909',{roughness:.65});
    for(const [z,y,r,x] of [[-1.18,2.59,.334,3.79],[-3.39,1.02,.238,3.95],[-11.59,-2.76,.228,3.79]]){
      const u=U(z,y);
      if(z<-10){
        const recess=kit.lathe([[.199,0],[.29,0],[.3,.057],[.28,.11],[.235,.112],[.199,.076],[.199,0]],20);
        mesh(recess.rotateZ(-PI/2),amber,x-.022,u[1],u[0],head);
      }
      const ring=new T.LatheGeometry([[r*.54,0],[r*.84,.028],[r,.076],[r+.068,.071],[r+.14,-.064]].map(p=>new T.Vector2(...p)),20).rotateZ(-PI/2);
      mesh(ring,YEL,x,u[1],u[0],head);
      mesh(kit.cyl(r*.63,.049,'x',6),DKST,x+.048,u[1],u[0],head);
      mesh(kit.cyl(r*.93,.031,'x',20),amber,x+.019,u[1],u[0],head);
    }
    const split=[[-1.16,4.29],[-1.9,3.9],[-2.43,3.23],[-3.06,2.58],[-3.61,2.16],[-4.18,1.8]].map(([z,y])=>{
      const p=U(z,y);return [z> -2.1?3.55:3.762,p[1],p[0]];
    });
    mesh(kit.tube(split,.032,{segments:17,radial:6}),DKST,0,0,0,head);
    mesh(side(hull(HC([[-3.14,3.42,.47],[-4.45,3.14,.36]])),3.32,4.29,.15),YEL,0,0,0,head);
    const boss=U(-2.17,3.29);
    mesh(new T.SphereGeometry(.425,16,10),YEL,3.72,boss[1],boss[0],head);
    const badge=kit.canvas(512,160,(g,w,h)=>{
      g.clearRect(0,0,w,h);g.fillStyle='#161515';
      g.fillRect(21,7,470,14);g.fillRect(21,137,470,14);logo(g,252,120,124,'#111');g.font='bold 23px Arial';g.fillText(String.fromCharCode(174),493,151);
    });
    faceX(plane(badge,5.31,1.76,{transparent:true}),3.95,[-6.85,-1.04],[-1,-.404]);
    const tagBase=kit.group(casting,4.54,3.12,-4.32);tagBase.rotation.x=.594;
    mesh(rounded(1.36,2.21,1.12,.115,.064),YEL,0,0,0,tagBase);
    mesh(rounded(1.11,1.01,.61,.085,.04),YEL,-.16,.33,-.825,tagBase);
    mesh(rounded(.68,.56,.18,.06,.03),BLK,-.15,.33,-1.15,tagBase);
    mesh(rounded(1.41,1.21,.92,.19,.066),YEL,-.78,.21,.04,tagBase);
    mesh(kit.cyl(.048,.041,'z',8),DKST,-.31,-.89,.555,tagBase);
    const border=kit.rshape(1.12,2.21,.109);
    border.holes.push(new T.Path(kit.rshape(.91,2.01,.05).getPoints(4)));
    mesh(side(border,.649,.739,.024,4),YEL,0,0,0,tagBase);
    const xps=kit.canvas(640,284,(g,w,h)=>{
      g.fillStyle='#151515';g.fillRect(0,0,w,h);g.save();g.translate(16,4);g.scale(.75,.75);g.fillStyle='#8a8a8a';
      g.beginPath();g.arc(107,132,67,PI,2*PI);g.fill();g.fillRect(27,185,174,11);
      g.strokeStyle='#929294';g.lineWidth=10;g.beginPath();g.moveTo(42,182);g.lineTo(110,106);g.lineTo(175,50);g.stroke();
      g.fillStyle='#eee';g.fillRect(135,132,5,92);
      g.strokeStyle='#939394';g.lineWidth=6;
      g.beginPath();g.moveTo(53,191);g.lineTo(32,126);g.lineTo(71,76);g.lineTo(107,108);g.lineTo(165,35);g.lineTo(194,51);g.lineTo(151,121);g.stroke();
      for(const [x,y,r] of [[100,118,19],[43,166,11],[175,48,9]]){
        g.beginPath();g.arc(x,y,r,0,2*PI);g.fill();g.stroke();
      }
      g.fillRect(37,202,148,7);
      g.fillStyle='#777';g.fillRect(99,151,16,33);g.restore();
      g.fillStyle='#ffca1c';g.font='italic 900 174px Arial';g.textAlign='center';g.fillText('XPS',408,193);
      g.font='bold 30px Arial';g.fillText('CROSS CUT POSITIONING SYSTEM\u2122',320,254,600);
    });
    const xpsFace=faceX(plane(xps,2,.9),5.226,[-4.32,3.12],[-.56,-.83]);
    xpsFace.material.emissiveMap=xpsFace.material.map;xpsFace.material.emissive.setHex(0xb6b6b6);
    // black carry grip arching over the back of the housing
    const cp = [[-4.44,3.14],[-5.62,3.95],[-6.39,3.88],[-8.74,1.24],[-9.12,.28]].map(q=>{ const u=U(q[0],q[1]); return [4.05,u[1],u[0]]; });
    const socket=kit.group(head,...cp[1]);socket.rotation.x=RAISE;
    mesh(kit.cyl(.225,.132,'y',10),BLK,0,.472,0,socket);
    mesh(kit.cyl(.118,.035,'y',6),DKST,0,.534,0,socket);
    const ferrule=kit.group(casting,4.05,.59,-9.015);ferrule.rotation.x=.49;
    mesh(kit.cyl(.58,.32,'y',16),CAST,0,-.25,0,ferrule);
    mesh(kit.cyl(.535,.246,'y',16),MACH,0,0,0,ferrule);
    mesh(kit.cyl(.486,.089,'y',16),CASTD,0,.138,0,ferrule);
    parts.carryHandle = mesh(kit.tube(cp, .44, {segments:29, radial:10}), BLK, 0,0,0, head);
  })();


  // D grip lofted along the inclined handle plane. Vary the cross section
  // through the heel, narrow posts and broad rounded palm rest.
  (function(){
    const h=parts.handle=kit.group(head,0,A.y,A.z); h.rotation.x=RAISE; h.position.x=.02; h.scale.set(.997,1,1);
    const path=new T.CatmullRomCurve3([
      [1.58,4.99,.49],[1.6,5.53,.39],[1.61,7.91,.39],[1.98,8.29,.62],
      [3.41,8.34,.68],[5.86,8.32,.63],[6.23,7.98,.43],[6.12,6.05,.47],
      [5.83,5.78,.46],[4.21,5.12,.73],[2.65,5.08,.71]
    ].map(q=>new T.Vector3(...q)),true);
    const verts=[],idx=[],N=96,K=16,slope=.566,L=Math.hypot(1,slope);
    const round=x=>Math.sign(x)*Math.pow(Math.abs(x),.54);
    for(let i=0;i<N;i++){
      const p=path.getPoint(i/N),d=path.getTangent(i/N),len=Math.hypot(d.x,d.y*L);
      for(let j=0;j<K;j++){
        const a=2*PI*j/K,u=round(Math.cos(a))*p.z,v=round(Math.sin(a))*(.64+.115*p.z);
        verts.push(p.x-d.y*L*u/len,p.y+(d.x*u/len-slope*v)/L,-2.42+slope*(p.y-4)+(slope*d.x*u/len+v)/L);
        const a0=i*K+j,b=i*K+(j+1)%K,c=(a0+K)%(N*K),e=(b+K)%(N*K);
        idx.push(a0,b,c,b,e,c);
      }
    }
    const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(verts,3));geo.setIndex(idx);geo.computeVertexNormals();
    // The overmould follows the inside of the palm rest.
    // The mould splits along the two longitudinal seams.
    for(const half of [0,1]){
      const shell=geo.clone(),faces=[],rubber=[];
      for(let i=0;i<N;i++)for(let j=half*K/2;j<(half+1)*K/2;j++){
        const k=(i*K+j)*6;
        (i>=28&&i<46&&j>=6&&j<10?rubber:faces).push(...idx.slice(k,k+6));
      }
      shell.clearGroups();shell.setIndex(faces.concat(rubber));
      shell.addGroup(0,faces.length,0);shell.addGroup(faces.length,rubber.length,1);
      mesh(shell,[YEL,BLK],0,0,0,h);
    }
    // Fine parting lines along the outside and inside of the moulded grip.
    for(const j of [0,K/2]){
      const seam=[];
      for(let i=0;i<N;i++)seam.push(new T.Vector3().fromArray(verts,(i*K+j)*3));
      const curve=new T.CatmullRomCurve3(seam,true);
      mesh(new T.TubeGeometry(curve,52,.009,3,true),kit.plastic('#ca870c'),0,0,0,h,false);
    }
    const trigger=hull([[2.39,7.57,.18],[3.87,7.46,.3],[4.14,7.82,.22]]);
    const triggerHole=new T.Path();triggerHole.absarc(3.88,7.46,.113,0,2*PI,true);
    trigger.holes.push(triggerHole);mesh(front(trigger,-.71,.21,.052,6),BLK,0,0,0,h);
    mesh(rounded(.42,.38,.68,.095,.06),BLK,3.48,7.47,-.32,h);
    mesh(front(hull([[2.12,7.71,.132],[3.19,7.58,.147],[3.26,7.35,.077]],10),.1,.32,.032),BLK,0,0,0,h);
    mesh(kit.cyl(.101,.074,'z',12),DKST,3.87,7.46,.204,h);
    // Sample the curved palm surface for seven staggered rows of moulded dots.
    // Equal pitch across the palm, independent of spline knot spacing.
    const pip=new T.ConeGeometry(.048,.028,6,1,true).rotateX(PI/2);
    const normals=pip.attributes.normal;
    for(let i=0;i<normals.count;i++){
      const v=new T.Vector3().fromBufferAttribute(pip.attributes.position,i);
      v.z=v.z>0?.07:.027;v.normalize();normals.setXYZ(i,v.x,v.y,v.z);
    }
    const rows=7,cols=32,bumps=new T.InstancedMesh(pip,YEL,rows*cols);
    const point=(i,j)=>new T.Vector3().fromArray(verts,(i*K+j)*3);
    const surface=(t,j)=>{
      const i=Math.floor(t),k=Math.floor(j);
      const at=n=>point(n,k).lerp(point(n,k+1),j-k);
      return at(i).lerp(at(i+1),t-i);
    };
    for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
      const x=2.19+(col+.5*(row%2))*.111,j=3.11+row*.305;
      let lo=21,hi=49;
      for(let iter=0;iter<13;iter++){
        const mid=(lo+hi)*.5;
        if(surface(mid,j).x<x)lo=mid;else hi=mid;
      }
      const v=surface(lo,j);
      const n=surface(lo+.1,j).sub(v).cross(surface(lo,j+.05).sub(v)).normalize();
      if(n.z<0)n.negate();
      v.addScaledVector(n,.011);
      const rot=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,0,1),n);
      bumps.setMatrixAt(row*cols+col,new T.Matrix4().makeRotationFromQuaternion(rot).setPosition(v));
    }
    h.add(bumps);
    for(const [i,j] of [[26,12],[50,12],[66,12]]){
      const v=point(i,j),normal=new T.Vector3().fromBufferAttribute(geo.attributes.normal,i*K+j);
      const seat=kit.group(h,v.x,v.y,v.z);
      seat.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),normal);
      mesh(kit.cyl(.122,.031,'z',8),BLK,0,0,0,seat);
      mesh(kit.cyl(.076,.017,'z',6),DKST,0,0,.015,seat);
    }
  })();

  // Separate rear guard 11 under the heel of the arm. Folded cheeks
  // straddle the disc and are retained with the cross pin (sheet 1).
  const skirt=kit.group(head,0,A.y,A.z-6.34);
  const flap=poly([[-.97,.97],[-.73,1.76],[.24,1.57],[.31,.72],
    [.06,.36],[.04,-.88],[-.32,-1.03],[-.78,-.36]]);
  for(const s of [-1,1]){
    mesh(side(flap,.29,.43,.037),BLK,0,0,0,skirt).scale.x=s;
    mesh(kit.cyl(.149,.081,'x',6),MACH,s*.482,1.12,-.36,skirt);
  }
  mesh(kit.cyl(.109,.94,'x',8),MACH,0,1.12,-.36,skirt);
  mesh(rounded(.69,1.48,.16,.052,.025),BLK,0,.41,-.727,skirt);
  // dust chute (black) behind the blade, feeding the duct under the rails
  mesh(kit.tube([[.35,A.y+1.6,A.z-5.6],[.35,.6,2.4],[.2,.9,-.2]], 1.1, {segments:20, radial:12}), BLK, 0,0,0, head);

  /* ---------- flex hose to the wall duct ---------- */
  const hoseMat = (function(){ const bt = kit.tex(kit.textures.rib(), false); bt.wrapS = bt.wrapT = T.RepeatWrapping; bt.repeat.set(60,1); return new T.MeshStandardMaterial({color:'#a89f8b', vertexColors:true, emissive:0x39352f, roughness:.71, metalness:0, bumpMap:bt, bumpScale:.054}); })();
  const HE = opts.hoseEnd || [20,68,-28];
  if(opts.hose!==false&&!opts.hoseEnd){
    const stub=kit.group(group,...HE);
    mesh(kit.lathe([[1.84,-.45],[1.94,-.45],[1.94,4.2],[1.84,4.2],[1.84,-.45]],36),MACH,0,0,0,stub);
    mesh(kit.cyl(2.11,.58,'y',36),MACH,0,-.35,0,stub);
    for(const y of [-.65,-.06])mesh(new T.TorusGeometry(2.11,.047,4,28).rotateX(PI/2),MACH,0,y,0,stub);
    mesh(rounded(.89,.38,.36,.07,.04),MACH,0,-.34,2.15,stub);
    mesh(kit.cyl(.131,1.04,'x',8),CASTD,0,-.34,2.27,stub);
    mesh(kit.cyl(.185,.2,'x',6),MACH,-.59,-.34,2.27,stub);
  }
  let hose = null; const hv = new T.Vector3();
  function hoseUpdate(){ if(opts.hose === false) return;
    group.updateMatrixWorld(true); port.getWorldPosition(hv); group.worldToLocal(hv);
    // The port is stationary during a chop. Rebuild only after a carriage or endpoint change.
    if(hose && hose.userData.routeKey===hv.toArray().concat(HE).join(','))return;
    const end = new T.Vector3(HE[0],HE[1],HE[2]), p0 = hv.clone();
    // Start normal to the reducer so the first ring seats all around its rim.
    // A supplied drop is close to the wall. Flatten the outside of the elbow
    // smoothly against that plane while keeping the port and pipe centres exact.
    const compact=opts.hoseEnd && Math.abs(end.z-p0.z)<2;
    const corner=p0.z-(compact?2.49:3.64);
    const p2=new T.Vector3(p0.x+5.45,p0.y+(opts.hoseEnd ? .68 : -.2),corner);
    const route=new T.CurvePath();
    const start=new T.Vector3(p0.x,p0.y,p0.z-(compact?1.98:2.44));
    if(opts.hoseEnd){
      const p3=new T.Vector3(end.x*.67,p0.y+(end.y-p0.y)*.36,(corner+end.z)*.5);
      const p4=new T.Vector3(end.x-1.74,end.y-7,end.z+.57),p5=new T.Vector3(end.x-.15,end.y-2.2,end.z);
      const drop=new T.CatmullRomCurve3([p2,p3,p4,p5,end]);
      const approach=p2.clone().addScaledVector(drop.getTangent(0),-2.42);
      route.add(new T.CubicBezierCurve3(p0,start,approach,p2));
      route.add(drop);
    }else{
      // Match tangents at both joins so adjacent corrugations stay separated.
      const tangent=new T.Vector3(2.74,-.94,0);
      const rise=new T.Vector3(14.1,p0.y+5.3,(corner+end.z)*.5);
      const up=new T.Vector3(1.85,4.16,(end.z-corner)*.19);
      route.add(new T.CubicBezierCurve3(p0,start,p2.clone().sub(tangent),p2));
      route.add(new T.CubicBezierCurve3(p2,p2.clone().addScaledVector(tangent,1.56),rise.clone().sub(up),rise));
      route.add(new T.CubicBezierCurve3(rise,rise.clone().addScaledVector(up,2),new T.Vector3(end.x,end.y-7,end.z),end));
    }
    const ridges=Math.round(route.getLength()/.658),n=ridges*4;
    const g=new T.TubeGeometry(route,n,2,12,false);
    const points=g.attributes.position,normals=g.attributes.normal;
    const shadeRGB=new Float32Array(points.count*3);
    g.setAttribute('color',new T.BufferAttribute(shadeRGB,3));
    for(let i=0;i<=n;i++){
      const wave=Math.cos(i*PI/2);
      const offset=i<3?-.19+.09*i:.095*wave;
      // Diffuse self-shadow inside each convolution, even under the sky light.
      const shade=i<3?1:.82+.18*wave;
      for(let j=0;j<=12;j++){
        const k=i*13+j;
        shadeRGB.fill(shade,3*k,3*k+3);
        points.setXYZ(k,points.getX(k)+offset*normals.getX(k),points.getY(k)+offset*normals.getY(k),points.getZ(k)+offset*normals.getZ(k));
      }
    }
    if(compact){
      const z0=Math.min(end.z,p0.z)-.62;
      for(let k=0;k<points.count;k++){
        const d=z0-points.getZ(k);
        const w=1-T.MathUtils.smoothstep(k/(points.count-1),.55,.85);
        if(d>0)points.setZ(k,points.getZ(k)+w*(d-2.02*Math.tanh(d/2.02)));
      }
    }
    g.computeVertexNormals();
    // Weld shading across the UV seam of the corrugated tube.
    const averaged=new T.Vector3(),other=new T.Vector3();
    for(let i=0;i<=n;i++){
      const k=i*13;
      averaged.fromBufferAttribute(normals,k).add(other.fromBufferAttribute(normals,k+12)).normalize();
      for(const j of [k,k+12])normals.setXYZ(j,averaged.x,averaged.y,averaged.z);
    }
    if(hose){ hose.geometry.dispose(); hose.geometry = g; } else { hose = mesh(g, hoseMat, 0,0,0, group); parts.hose = hose; }
    hose.userData.routeKey=hv.toArray().concat(HE).join(',');
  }

  /* ---------- merge static meshes by material (draw calls) ----------
     Every named part (and every moving group) is a boundary: the meshes under it, down to the next boundary, are baked
     into one mesh per material + shadow flags, in the boundary's own space. Named meshes and instanced meshes stay. */
  if(opts.merge!==false)(function mergeStatic(){
    const bounds = new Set(Object.values(parts).filter(o=>o && o.isObject3D)); bounds.add(group); bounds.add(saw); bounds.add(linkPivot);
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
  const mit = kit.group(saw); parts.miter = mit; mit.add(turn);
  const tilt=kit.group(mit,0,TB,0);
  const carrier=kit.group(tilt,0,-TB,0);
  carrier.add(yoke,rails);
  tilt.rotation.z=bevel; mit.rotation.y = MIT;

  function animate(t){ t = Math.max(0, Math.min(1, t||0));
    head.rotation.x = -REST*(1-t)-DOWN*t;
    lower.rotation.x = -2.10*t;
    const pin=drivePin.clone().applyAxisAngle(new T.Vector3(1,0,0),RAISE);
    pin.add(lower.position).applyAxisAngle(new T.Vector3(1,0,0),head.rotation.x);
    const dz=pin.z-.68,dy=pin.y+1;
    // Solve for a pin on the centreline of the oblique slot.
    const axis=Math.atan2(2.33,1.52);
    const normal=6.10*Math.cos(axis)-(reach-1.2)*Math.sin(axis);
    linkPivot.rotation.x=axis+Math.asin(normal/Math.hypot(dy,dz))-Math.atan2(dy,dz);
    hoseUpdate(); }
  animate(0);

  return { group, parts, animate,
    dims:{ model:'DeWalt DWS780', w:23, h:19.5, d:32.3, bed:TOP, baseBottom:Y0, fenceZ:FZ, baseW:22.4, fenceH:4.04, tableDia:12.4, blade:12, pivot:[0,Y0+PV.y,FZ+PV.z+SLIDE], port:[RX,Y0+DY-.3,FZ+RZ1-2.9+SLIDE], shelf:{x0:SX0,x1:SX1,z0:SZ0,z1:SZ1,top:SY} },
    notes:'DeWalt DWS780 (12 in double bevel sliding compound, XPS light) as in the APS shop photos of 2026-12-15. Overall W 23 x D 32.3 x H 19.5 in (DeWalt Canada spec); internal sizes scaled from the photos. See miter-saw.notes.md.' };
};

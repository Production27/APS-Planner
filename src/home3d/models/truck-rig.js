/* truck-rig.js  (MASTER FILE. semi-tractor.js and stepdeck-trailer.js are byte-for-byte copies of this file,
   made with refs/truck/sync.sh, so each can be loaded on its own by viewer.html. Edit THIS file, then sync.)

   Registers three models:
     APS3D.models['stepdeck-trailer']  53 ft step-deck (drop-deck) flatbed with dovetail and flip-over ramps
     APS3D.models['semi-tractor']      white 6x4 day-cab tractor: Freightliner Cascadia 125 day cab, first generation (2008-2017)
     APS3D.models['truck-rig']         the tractor coupled to the trailer, optional load

   All three: length runs along X, the FRONT of the vehicle points to -X, the DRIVER side faces +Z
   (so the standard "front" view shows the driver side). Origin at the floor, centre of the footprint.

   stepdeck-trailer opts: {type:'dovetail'|'short', landing:'down'|'up', ramps:0..1 (0 stowed, 1 on the ground),
                           winches:true, tape:true}
        animate(t): folds the ramps 0 stowed -> 1 down.   extra: model.spin(radians) turns the wheels.
   semi-tractor opts:     {doorText:''}        animate(t): wheels turn (t 0..1 = two turns). model.spin(radians).
   truck-rig opts:        {type, ramps, demoLoad:true|false,
                           load:[{deck:'upper'|'lower', at:inches back from that deck's front edge, len, wid, ht}
                                 or {object:THREE.Object3D, deck, at}], straps:true}
        animate(t): all wheels turn.  model.setRamps(t), model.spin(radians), model.deckPoint(deck, at) -> Vector3

   REAL NUMBERS USED (APS trailer drawings 11/05/2026 as coded in Documents/bunk-organizer/trailers.py):
     Dove Tail: upper deck 10'-4" (124), lower deck 42'-9" (513), 20" step.  Short: 10'-4", 37'-9" (453), 24" step.
     Deck 8'-6" wide (102). Front overhang 1', rear 3' are loading rules, not steel.
   ASSUMED (no photo of APS's truck or trailer was found): deck heights (lower 40", typical for 255/70R22.5 tyres),
     a 5 ft dovetail inside the 42'-9", closed tandem, black steel with apitong deck. The tractor make is a choice (Cascadia 125 day cab), not APS's known truck.
*/
(function(){
'use strict';
const APS3D = window.APS3D = window.APS3D || {}; APS3D.models = APS3D.models || {};
const D2R = Math.PI/180;
const sm = (x,a,b)=>{ let t=(x-a)/(b-a); t=t<0?0:t>1?1:t; return t*t*(3-2*t); };
const lin = (x,a,b)=>{ let t=(x-a)/(b-a); return t<0?0:t>1?1:t; };
const lerp = (a,b,t)=>a+(b-a)*t;

/* ------------------------------------------------------------------ shared helpers (local to these models) */
function lib(T, kit){
  if(kit.__truck) return kit.__truck;
  const L = kit.__truck = {}; const mesh = kit.mesh;

  L.inst = function(geo, mat, mats, parent, cast){ const im = new T.InstancedMesh(geo, mat, mats.length);
    mats.forEach((m,i)=>im.setMatrixAt(i,m)); im.instanceMatrix.needsUpdate = true; im.castShadow = cast!==false; im.receiveShadow = true; im.frustumCulled = false; if(parent) parent.add(im); return im; };
  const _o = new T.Object3D();
  L.mx = function(x,y,z,rx,ry,rz,sx,sy,sz){ _o.position.set(x,y,z); _o.rotation.set(rx||0,ry||0,rz||0); _o.scale.set(sx||1,sy||1,sz||1); _o.updateMatrix(); return _o.matrix.clone(); };
  L.shp = function(pts){ const s = new T.Shape(); pts.forEach((p,i)=> i ? s.lineTo(-p[0],p[1]) : s.moveTo(-p[0],p[1])); s.closePath(); return s; };   // [xr,y] -> x=-xr
  L.roundPoly = function(pts, r){ const s = new T.Shape(), n = pts.length; for(let i=0;i<n;i++){ const p = pts[i], a = pts[(i+n-1)%n], b = pts[(i+1)%n];
      const va = [a[0]-p[0],a[1]-p[1]], vb = [b[0]-p[0],b[1]-p[1]], la = Math.hypot(va[0],va[1]), lb = Math.hypot(vb[0],vb[1]), rr = Math.min(r, la/2, lb/2);
      const p1 = [p[0]+va[0]/la*rr, p[1]+va[1]/la*rr], p2 = [p[0]+vb[0]/lb*rr, p[1]+vb[1]/lb*rr];
      if(i) s.lineTo(p1[0],p1[1]); else s.moveTo(p1[0],p1[1]); s.quadraticCurveTo(p[0],p[1],p2[0],p2[1]); } s.closePath(); return s; };
  L.xext = function(shape, depth, o){ o = o||{}; const b = o.bevel||0;
    const g = new T.ExtrudeGeometry(shape,{depth:depth-2*b, steps:o.steps||1, bevelEnabled:b>0, bevelSize:b, bevelThickness:b, bevelOffset:b>0?-b:0, bevelSegments:o.bs||3, curveSegments:o.cs||10});
    g.translate(0,0,-(depth-2*b)/2); return g; };
  L.warp = function(g, fn){ const p = g.attributes.position, v = new T.Vector3(); for(let i=0;i<p.count;i++){ v.fromBufferAttribute(p,i); fn(v); p.setXYZ(i,v.x,v.y,v.z); } p.needsUpdate = true; g.computeVertexNormals(); return g; };
  // smooth normals across faces that meet at less than `deg`, keep harder edges crisp (non-indexed geometry)
  L.smooth = function(g, deg){ if(g.index) g = g.toNonIndexed(); const p = g.attributes.position, n = p.count, cs = Math.cos((deg||40)*D2R);
    const fn = new Float32Array(n*3), a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), ab = new T.Vector3(), cb = new T.Vector3();
    for(let i=0;i<n;i+=3){ a.fromBufferAttribute(p,i); b.fromBufferAttribute(p,i+1); c.fromBufferAttribute(p,i+2); cb.subVectors(c,b); ab.subVectors(a,b); cb.cross(ab);
      for(let k=0;k<3;k++){ fn[(i+k)*3] = cb.x; fn[(i+k)*3+1] = cb.y; fn[(i+k)*3+2] = cb.z; } }
    const map = new Map(); for(let i=0;i<n;i++){ const key = Math.round(p.getX(i)*40)+'_'+Math.round(p.getY(i)*40)+'_'+Math.round(p.getZ(i)*40); let l = map.get(key); if(!l) map.set(key, l=[]); l.push(i); }
    const out = new Float32Array(n*3), v = new T.Vector3(), f = new T.Vector3(), s = new T.Vector3();
    map.forEach(l=>{ for(const i of l){ f.set(fn[i*3],fn[i*3+1],fn[i*3+2]); const fl = f.length()||1; s.set(0,0,0);
        for(const j of l){ v.set(fn[j*3],fn[j*3+1],fn[j*3+2]); const vl = v.length()||1; if(f.dot(v)/(fl*vl) >= cs) s.add(v); }
        if(s.lengthSq()===0) s.copy(f); s.normalize(); out[i*3] = s.x; out[i*3+1] = s.y; out[i*3+2] = s.z; } });
    g.setAttribute('normal', new T.BufferAttribute(out,3)); return g; };
  // straight bar between two points (rectangular section w across, h in the other direction)
  const X1 = new T.Vector3(1,0,0);
  // L.batch: while L.beginBatch() is active, plain bars are collected and drawn as one InstancedMesh per material+parent
  let batch = null; const unitBox = new T.BoxGeometry(1,1,1);
  L.beginBatch = ()=>{ batch = new Map(); };
  L.flush = ()=>{ if(!batch) return; batch.forEach(v=>L.inst(unitBox, v.mat, v.mats, v.parent)); batch = null; };
  L.bar = function(p, q, w, h, mat, parent, r){ const a = new T.Vector3(p[0],p[1],p[2]), b = new T.Vector3(q[0],q[1],q[2]), d = b.clone().sub(a), len = d.length();
    // keep the bar's "up" as near world up as possible
    const dx = d.clone().normalize(), up = Math.abs(dx.y)>.98 ? new T.Vector3(0,0,1) : new T.Vector3(0,1,0), zz = new T.Vector3().crossVectors(dx,up).normalize(), yy = new T.Vector3().crossVectors(zz,dx);
    const qt = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(dx,yy,zz)), mid = a.clone().add(b).multiplyScalar(.5);
    if(batch && !r && parent){ const k = mat.uuid+'|'+parent.uuid; let v = batch.get(k); if(!v) batch.set(k, v = {mat, parent, mats:[]});
      v.mats.push(new T.Matrix4().compose(mid, qt, new T.Vector3(len, h, w))); return new T.Object3D(); }
    const g = r ? kit.cyl(r, len, 'x', 12) : new T.BoxGeometry(len, h, w); const m = mesh(g, mat, mid.x, mid.y, mid.z, parent);
    m.quaternion.copy(qt); return m; };

  /* ---- materials ---- */
  const P = (c,o)=>new T.MeshPhysicalMaterial(Object.assign({color:c},o||{}));
  const S = (c,o)=>new T.MeshStandardMaterial(Object.assign({color:c},o||{}));
  const tx = (cv,srgb,rx,ry)=>{ const t = kit.tex(cv,srgb); t.wrapS = t.wrapT = T.RepeatWrapping; if(rx) t.repeat.set(rx,ry||1); return t; };
  const mat = L.mat = {};
  mat.cab     = P('#f3f4f5',{roughness:.28,metalness:.05,clearcoat:.9,clearcoatRoughness:.12});
  mat.bumper  = P('#55595f',{roughness:.55,metalness:0,clearcoat:.15,clearcoatRoughness:.6});
  mat.trim    = P('#17181b',{roughness:.5,metalness:0,clearcoat:.2,clearcoatRoughness:.5});
  mat.glass   = P('#2a3742',{roughness:.05,metalness:0,clearcoat:1,clearcoatRoughness:.02,side:T.DoubleSide,envMapIntensity:2.2,emissive:'#141b22'});
  mat.seam    = S('#2a2c31',{roughness:.8});
  mat.frame   = S('#2d2f34',{roughness:.62,metalness:.25});
  mat.under   = S('#33353a',{roughness:.75,metalness:.15});
  mat.trailer = P('#303237',{roughness:.45,metalness:.15,clearcoat:.4,clearcoatRoughness:.4});
  mat.rim     = P('#eceded',{roughness:.38,metalness:.1,clearcoat:.4,clearcoatRoughness:.4});
  mat.hub     = S('#55585e',{roughness:.55,metalness:.25});
  mat.hubcap  = S('#c9ccd1',{roughness:.4,metalness:.25});
  mat.lug     = S('#d0d3d8',{roughness:.3,metalness:.6});
  mat.hole    = new T.MeshBasicMaterial({color:'#0c0c0e'});
  mat.polish  = S('#f1f3f5',{roughness:.14,metalness:.38});
  mat.chrome  = S('#f7f8fa',{roughness:.1,metalness:.62});
  mat.galv    = S('#c3c7cc',{roughness:.42,metalness:.5});
  mat.rubber  = S('#1a1b1e',{roughness:.92});
  mat.redLens = P('#b3161a',{roughness:.2,metalness:0,clearcoat:1,clearcoatRoughness:.08,emissive:'#3a0406'});
  mat.ambLens = P('#e58a12',{roughness:.2,metalness:0,clearcoat:1,clearcoatRoughness:.08,emissive:'#3a2000'});
  mat.clrLens = P('#eef2f5',{roughness:.06,metalness:.45,clearcoat:1,clearcoatRoughness:.03,envMapIntensity:1.6});
  mat.strap   = S('#e9b616',{roughness:.8});
  mat.block   = S('#cdb58c',{roughness:.85});
  mat.plate   = S('#f6f6f4',{roughness:.6});
  // tyre: the lathe profile has 10 points, so v runs 0..1 over them; the tread is v .44-.56
  const tyreCv = kit.canvas(64,1024,(g,w,h)=>{ g.fillStyle = '#2c2d31'; g.fillRect(0,0,w,h);
    const band = (v0,v1,c)=>{ g.fillStyle = c; g.fillRect(0,v0*h,w,(v1-v0)*h); };
    band(.335,.665,'#3b3c41');                                                     // tread face catches more light
    band(.438,.452,'#0b0b0d'); band(.548,.562,'#0b0b0d');                          // two wide circumferential grooves
    g.fillStyle = '#0b0b0d'; for(let k=0;k<3;k++){ const x = k*w/3;
      g.fillRect(x+2,.335*h,6,.105*h); g.fillRect(x+2,.56*h,6,.105*h);             // shoulder lug grooves (drive tread)
      g.fillRect(x+12,.452*h,4,.096*h); }                                          // staggered centre slots
    g.fillStyle = 'rgba(255,255,255,.045)'; [.16,.2,.27,.73,.8,.84].forEach(v=>g.fillRect(0,v*h,w,2));                       // sidewall rings
    g.fillStyle = 'rgba(255,255,255,.06)'; g.fillRect(0,.225*h,w,.03*h); g.fillRect(0,.745*h,w,.03*h); });
  mat.tyre = S('#ffffff',{map:tx(tyreCv,true,34,1), bumpMap:tx(tyreCv,false,34,1), bumpScale:2.2, roughness:.86});
  const dpCv = kit.canvas(128,128,(g,w,h)=>{ g.fillStyle = '#d8dbdf'; g.fillRect(0,0,w,h); for(let y=0;y<4;y++) for(let x=0;x<4;x++){ g.save(); g.translate(x*32+16,y*32+16); g.rotate(((x+y)%2?1:-1)*Math.PI/4); g.fillStyle = '#eef0f2'; g.beginPath(); g.ellipse(0,0,11,3.2,0,0,7); g.fill(); g.strokeStyle = 'rgba(90,94,102,.55)'; g.lineWidth = 1; g.stroke(); g.restore(); } });
  L.diamond = (rx,ry)=>S('#ffffff',{map:tx(dpCv,true,rx,ry), bumpMap:tx(dpCv,false,rx,ry), bumpScale:.6, roughness:.3, metalness:.32});
  // trailer deck: apitong planks running the length of the trailer. Canvas = 96 in of length x 93 in across (17 planks)
  const deckCv = kit.canvas(1024,1024,(g,w,h)=>{ const n = 17, ph = h/n; for(let i=0;i<n;i++){ const t = kit.rnd(), r = 118+t*34|0, gg = 96+t*28|0, b = 76+t*22|0;
      g.fillStyle = 'rgb('+r+','+gg+','+b+')'; g.fillRect(0,i*ph,w,ph);
      for(let k=0;k<26;k++){ const y = i*ph+kit.rnd()*ph; g.strokeStyle = 'rgba('+(kit.rnd()>.5?'60,44,30':'200,180,150')+','+(.06+kit.rnd()*.12)+')'; g.lineWidth = .6+kit.rnd()*1.6; g.beginPath(); g.moveTo(0,y); g.bezierCurveTo(w*.3,y+(kit.rnd()-.5)*6,w*.7,y+(kit.rnd()-.5)*6,w,y); g.stroke(); }
      g.fillStyle = 'rgba(20,16,12,.75)'; g.fillRect(0,i*ph,w,2.2);
      g.fillStyle = 'rgba(30,30,34,.8)'; for(let u=0;u<4;u++){ g.beginPath(); g.arc(u*256+128,i*ph+ph*.3,2.6,0,7); g.arc(u*256+128,i*ph+ph*.72,2.6,0,7); g.fill(); } }
    for(let k=0;k<40;k++){ const x = kit.rnd()*w, y = kit.rnd()*h, r = 40+kit.rnd()*120, rg = g.createRadialGradient(x,y,0,x,y,r); rg.addColorStop(0,'rgba(40,34,30,.10)'); rg.addColorStop(1,'rgba(0,0,0,0)'); g.fillStyle = rg; g.fillRect(x-r,y-r,2*r,2*r); } });
  L.deckMat = (len)=>S('#ffffff',{map:tx(deckCv,true,len/96,1), roughness:.82});
  const tapeCv = kit.canvas(180,16,(g,w,h)=>{ g.fillStyle = '#c21a1f'; g.fillRect(0,0,110,h); g.fillStyle = '#f4f4f1'; g.fillRect(110,0,70,h); });
  L.tapeMat = (len)=>S('#ffffff',{map:tx(tapeCv,true,len/18,1), roughness:.35, metalness:.1, emissive:'#1a1010'});

  /* ---- wheels: axle along Z, outer face toward +Z ---- */
  const wcache = {};
  L.wheel = function(o){ const key = [o.od,o.w,o.kind,o.hub].join('|'); if(wcache[key]) return wcache[key].clone();
    const R = o.od/2, w = o.w, rr = 11.25, zo = w/2, g = new T.Group();
    const prof = [[rr,-zo+1.2],[rr+1.6,-zo+.35],[R-2.6,-zo],[R-.8,-zo+.75],[R,-zo+2.3],[R,zo-2.3],[R-.8,zo-.75],[R-2.6,zo],[rr+1.6,zo-.35],[rr,zo-1.2]];
    const lz = (pr,seg)=>{ const gg = kit.lathe(pr,seg||40); gg.rotateX(Math.PI/2); return gg; };
    const tm = mat.tyre; mesh(lz(prof,48), tm, 0,0,0, g);
    if(o.kind==='inner'){ mesh(kit.cyl(rr+.3, w-3, 'z', 28), mat.under, 0,0,0, g); wcache[key] = g; return g.clone(); }
    const ring = (n, r, z, tilt, sx, sy)=>{ const out = []; for(let k=0;k<n;k++){ const a = (k+.5)/n*Math.PI*2, m = new T.Matrix4().makeRotationZ(a);
        m.multiply(new T.Matrix4().makeTranslation(r,0,z)).multiply(new T.Matrix4().makeRotationY(tilt||0)).multiply(new T.Matrix4().makeScale(sx||1,sy||1,1)); out.push(m); } return out; };
    if(o.kind==='steer'){
      const d = [[rr+.25,zo-1.25],[rr-.45,zo-.55],[rr-1.1,zo-1.4],[rr-1.5,zo-3.2],[9.9,zo-2.7],[7.7,zo-.35],[6.7,zo+.45],[4.4,zo+.45]];
      mesh(L.smooth(lz(d),50), mat.rim, 0,0,0, g);
      mesh(L.smooth(lz([[4.5,zo+.4],[4.3,zo+2.5],[3.5,zo+3.25],[1.2,zo+3.5],[0,zo+3.5]],24),50), mat.hubcap, 0,0,0, g);
      L.inst(kit.cyl(.56,1.15,'z',6), mat.lug, ring(10,5.62,zo+.95), g);
      L.inst(new T.CircleGeometry(1,14), mat.hole, ring(5,8.75,zo-1.42,Math.PI*.262,.85,1.5), g, false);
    } else {
      const d = [[rr+.25,zo-1.25],[rr-.45,zo-.55],[rr-1.1,zo-1.4],[rr-1.4,zo-3.4],[rr-1.9,zo-5.6],[8.1,zo-6.5],[6.7,zo-6.8],[4.6,zo-6.8]];
      mesh(L.smooth(lz(d),50), mat.rim, 0,0,0, g);
      if(o.hub==='trailer') mesh(L.smooth(lz([[4.6,zo-6.9],[4.4,zo-4],[3.3,zo-3.2],[1.4,zo-3],[0,zo-3]],24),50), mat.hubcap, 0,0,0, g);
      else mesh(L.smooth(lz([[4.7,zo-6.9],[4.7,zo-4.6],[3.6,zo-4.1],[3.6,zo-3.3],[0,zo-3.3]],24),40), mat.hub, 0,0,0, g);
      L.inst(kit.cyl(.56,1.15,'z',6), mat.lug, ring(10,5.62,zo-6.3), g);
      L.inst(new T.CircleGeometry(1,14), mat.hole, ring(5,9.15,zo-5.72,-.6,.62,1.25), g, false);
    }
    wcache[key] = g; return g.clone(); };
  // a wheel end: outer wheel (and inner dual), returned as one group that spins about Z. side = +1 (+Z) or -1 (-Z)
  L.wheelEnd = function(o, side, dual){ const g = new T.Group(), outer = L.wheel(o); if(dual){ outer.position.z = 6.6; const inner = L.wheel({od:o.od,w:o.w,kind:'inner'}); inner.position.z = -6.6; g.add(inner); } g.add(outer); if(side<0) g.rotation.y = Math.PI; const spin = new T.Group(); spin.add(g); spin.userData.side = side; return spin; };
  return L;
}

/* ------------------------------------------------------------------ STEP-DECK TRAILER */
function buildTrailer(T, kit, opts){
  opts = opts||{}; const L = lib(T,kit), M = L.mat, mesh = kit.mesh;
  const short = opts.type==='short';
  const UL = 124, LL = short?453:513, STEP = short?24:20, W = 102, HW = W/2;
  const LY = short?38:40, UY = LY+STEP, TAIL = short?0:60, DROP = 12, LT = UL+LL, TS = LT-TAIL;
  const topY = xr=> xr<UL ? UY : (xr<=TS ? LY : LY-DROP*(xr-TS)/TAIL);
  const tailAng = TAIL ? Math.atan2(DROP,TAIL) : 0;
  const g = new T.Group(), parts = {};           // local: x = -xr (nose at 0, tail at -LT), passenger = +z, driver = -z
  L.beginBatch();
  const X = xr=>-xr;

  /* decks */
  parts.deck = kit.group(g);
  const slab = (xa,xb,y)=>{ const len = xb-xa, geo = new T.BoxGeometry(len,1.4,93), uv = geo.attributes.uv; mesh(geo, L.deckMat(len), X((xa+xb)/2), y-.7, 0, parts.deck); return uv; };
  slab(.5,UL,UY); slab(UL,TS,LY);
  if(TAIL){ const sl = Math.hypot(TAIL,DROP), tp = mesh(new T.BoxGeometry(sl,.5,93), M.trailer, X(TS+TAIL/2), LY-DROP/2-.25, 0, parts.deck); tp.rotation.z = tailAng;
    const cl = []; for(let s=4;s<sl-2;s+=6){ const xr = TS+s*Math.cos(tailAng), y = LY-s*Math.sin(tailAng)+.25; cl.push(L.mx(X(xr),y,0,0,0,tailAng)); }
    L.inst(new T.BoxGeometry(1,.6,90), M.trailer, cl, parts.deck); }

  /* main beams: web + bottom flange following the belly, at z = +-19 */
  parts.beams = kit.group(g);
  const T0 = 1.4, botPts = [[LT, TAIL?20:29],[TS, TAIL?24:29],[LT-197,28],[200,18],[152,18.5],[136,20],[128,23.5],[123,29],[119.5,35.5],[115,41],[107,44.5],[92,46.4],[50,48.2],[14,49.4],[4,52.5],[0,53.5]];
  const web = [[0,UY-T0],[UL,UY-T0],[UL,LY-T0],[TS,LY-T0],[LT,topY(LT)-T0]].concat(botPts);
  const webGeo = L.xext(L.shp(web), .5, {cs:4});
  const beamBot = xr=>{ for(let i=0;i<botPts.length-1;i++){ const a = botPts[i], b = botPts[i+1]; if(xr<=a[0] && xr>=b[0]) return lerp(a[1],b[1],(a[0]-xr)/((a[0]-b[0])||1)); } return 28; };
  [-19,19].forEach(z=>{ mesh(webGeo, M.trailer, 0,0,z, parts.beams);
    for(let i=0;i<botPts.length-1;i++){ const a = botPts[i], b = botPts[i+1]; L.bar([X(a[0]),a[1],z],[X(b[0]),b[1],z], 5.5, .8, M.trailer, parts.beams); }
    L.bar([X(UL+.4),LY-T0,z],[X(UL+.4),UY-T0,z], 5.5, .8, M.trailer, parts.beams); });
  // cross members
  const cm = []; for(let xr=8; xr<LT-4; xr+=24){ if(Math.abs(xr-UL)<5) continue; cm.push(L.mx(X(xr), topY(xr)-T0-2.3, 0)); }
  L.inst(new T.BoxGeometry(1.6,4.6,93), M.trailer, cm, parts.beams);

  /* side rails, rub rails, stake pockets, pipe spools, conspicuity tape */
  parts.rails = kit.group(g); parts.tape = kit.group(g);
  const runs = [[.5,UL,UY,UY],[UL,TS,LY,LY]]; if(TAIL) runs.push([TS,LT,LY,LY-DROP]);
  const pk = [], sp = [];
  runs.forEach((r,ri)=>{ const len = Math.hypot(r[1]-r[0], r[3]-r[2]), ang = Math.atan2(r[2]-r[3], r[1]-r[0]);
    [-1,1].forEach(s=>{
      L.bar([X(r[0]),r[2]-2.75,s*47.5],[X(r[1]),r[3]-2.75,s*47.5], 2, 5.5, M.trailer, parts.rails);
      L.bar([X(r[0]),r[2]-2.2,s*50.75],[X(r[1]),r[3]-2.2,s*50.75], .5, 3, M.trailer, parts.rails);
      if(opts.tape!==false){ const tp = mesh(new T.PlaneGeometry(len-2,2), L.tapeMat(len-2), X((r[0]+r[1])/2), (r[2]+r[3])/2-2.2, s*51.03, parts.tape, false); tp.rotation.set(0, s>0?0:Math.PI, s>0?ang:-ang); }
      if(ri<2) for(let xr=r[0]+6; xr<r[1]-4; xr+=24){ pk.push(L.mx(X(xr), r[2]-2.3, s*49.1)); if(xr+8<r[1]-3) sp.push(L.mx(X(xr+8), r[2]-2.2, s*49.1)); if(xr+16<r[1]-3) sp.push(L.mx(X(xr+16), r[2]-2.2, s*49.1)); } }); });
  // Formed stake pockets with a visible rectangular opening from above.
  const pocket=kit.rshape(3.4,2.9,.22);
  pocket.holes.push(kit.rshape(2.82,2.33,.12));
  const channel=new T.ExtrudeGeometry(pocket,{depth:3.8,bevelEnabled:false,curveSegments:2}).translate(0,0,-1.9).rotateX(Math.PI/2);
  L.inst(channel,M.trailer,pk,parts.rails); L.inst(kit.cyl(1.05,2.9,'z',8), M.trailer, sp, parts.rails);
  // step face, nose bolster, rear sill
  mesh(kit.rbox(.8,STEP+1.2,97,.2,.1), M.trailer, X(UL+.4), LY+STEP/2-.6, 0, parts.rails);
  mesh(kit.rbox(3,7,W,.6,.3), M.trailer, X(1.5), UY-3.5, 0, parts.rails);
  const RY = topY(LT)-3.1;
  parts.rear = kit.group(g); mesh(kit.rbox(3,6,W,.5,.25), M.trailer, X(LT-1.5), RY, 0, parts.rear);

  /* lights */
  parts.lights = kit.group(g);
  const oval = kit.rbox(.7,2.3,6.2,1.1,.3), idl = kit.rbox(.7,1.5,2.6,.6,.25), side = kit.rbox(2.6,1.3,.5,.5,.2);
  L.inst(oval, M.redLens, [-41,-33.5,33.5,41].map(z=>L.mx(X(LT+.2), RY+1.3, z)), parts.lights, false);
  L.inst(idl, M.redLens, [-6,0,6].map(z=>L.mx(X(LT+.2), RY+1.5, z)), parts.lights, false);
  if(opts.tape!==false){ const rt = mesh(new T.PlaneGeometry(W-2,2), L.tapeMat(W-2), X(LT+.03), RY-1.7, 0, parts.tape, false); rt.rotation.y = -Math.PI/2; }
  const lp = mesh(new T.PlaneGeometry(6,3.2), M.plate, X(LT+.06), RY+1.2, -20, parts.lights, false); lp.rotation.y = -Math.PI/2;
  const am = [], rd = []; [-1,1].forEach(s=>{ am.push(L.mx(X(5),UY-2.2,s*51.1), L.mx(X(UL+8),LY-2.2,s*51.1), L.mx(X(UL+LL*.45),LY-2.2,s*51.1)); rd.push(L.mx(X(TS-6),LY-2.2,s*51.1)); });
  L.inst(side, M.ambLens, am, parts.lights, false); L.inst(side, M.redLens, rd, parts.lights, false);
  L.inst(kit.rbox(.5,1.3,2.6,.5,.2), M.ambLens, [-46,46].map(z=>L.mx(X(-.05),UY-2,z)), parts.lights, false);
  // glad hands + 7-way at the nose
  parts.nose = kit.group(g); mesh(kit.rbox(.8,5.5,15,.4,.2), M.galv, X(-.4), UY-3.6, 0, parts.nose);
  mesh(kit.cyl(1.25,1.4,'x',14), M.redLens, X(-1.3), UY-3.4, -4.6, parts.nose); mesh(kit.cyl(1.25,1.4,'x',14), kit.paint('#2456a8'), X(-1.3), UY-3.4, 4.6, parts.nose); mesh(kit.cyl(1.6,1.6,'x',16), M.trim, X(-1.4), UY-3.4, 0, parts.nose);

  /* king pin plate */
  parts.kingpin = kit.group(g); mesh(kit.rbox(46,.6,40,.3,.15), M.under, X(36), 48.7, 0, parts.kingpin);
  mesh(kit.cyl(1,3.2,'y',16), M.galv, X(36), 46.8, 0, parts.kingpin); mesh(kit.cyl(1.45,.6,'y',16), M.galv, X(36), 45.4, 0, parts.kingpin);

  /* landing gear */
  parts.landing = kit.group(g); const down = opts.landing!=='up', LX = UL+26, footY = down?0:9;
  [-27,27].forEach(z=>{ mesh(kit.rbox(4.6,24,4.6,.5,.2), M.trailer, X(LX), 25.5, z, parts.landing);
    mesh(kit.rbox(3.6,14.2-footY,3.6,.4,.2), M.galv, X(LX), (14.5+footY+1.2)/2, z, parts.landing);
    mesh(kit.rbox(10,1.2,10,.5,.25), M.trailer, X(LX), footY+.6, z, parts.landing);
    L.bar([X(LX),15,z],[X(LX+26),beamBot(LX+26)+1,z<0?-19:19], 2, 2, M.trailer, parts.landing);
    L.bar([X(LX),36,z],[X(LX),beamBot(LX)+8,z<0?-19:19], 2.5, 2.5, M.trailer, parts.landing); });
  L.bar([X(LX),16,-27],[X(LX),35,27], 1.6, 1.6, M.trailer, parts.landing); L.bar([X(LX),35,-27],[X(LX),16,27], 1.6, 1.6, M.trailer, parts.landing);
  mesh(kit.cyl(.7,54,'z',10), M.galv, X(LX-3), 31, 0, parts.landing);
  mesh(kit.rbox(5.5,6.5,3.2,.5,.2), M.trailer, X(LX-1.5), 31, -30.6, parts.landing);
  mesh(kit.tube([[X(LX-3),31,-32],[X(LX-3),31,-44.5],[X(LX-3),30,-45.6],[X(LX-3),23.5,-45.8],[X(LX-3),22.8,-46.6],[X(LX-3),22.8,-50]], .5, {segments:40,radial:8,tension:.1}), M.galv, 0,0,0, parts.landing);

  for(const z of [-27,27]){
    const sign=Math.sign(z);
    mesh(kit.rbox(5.14,1.56,5.14,.22,.1),M.trailer,X(LX),14.28,z,parts.landing);
    mesh(kit.cyl(.84,6.3,'z',10),M.galv,X(LX),footY+2.48,z,parts.landing);
    for(const side of [-1,1]){
      mesh(new T.BoxGeometry(6.55,2.34,.39),M.trailer,X(LX),footY+1.96,z+side*2.26,parts.landing);
      mesh(kit.cyl(.77,.44,'z',6),M.hub,X(LX),footY+2.48,z+side*3.15,parts.landing);
      for(const y of [18,22,32,35])mesh(kit.cyl(.49,.26,'z',6),M.galv,X(LX+side*1.45),y,z+sign*2.36,parts.landing);
    }
  }
  mesh(kit.cyl(.84,3.7,'z',14),M.trim,X(LX-3),22.8,-48.3,parts.landing);
  /* tandem: air-ride hangers, arms, bags, axles, wheels, mud flaps */
  parts.suspension = kit.group(g); parts.wheels = []; const RT = 18.25, axR = LT-(TAIL?78:54), axF = axR-54;
  [axF,axR].forEach(xa=>{ mesh(kit.cyl(2.5,77,'z',18), M.under, X(xa), RT, 0, parts.suspension);
    [-19,19].forEach(z=>{ const yb = beamBot(xa-20); mesh(kit.rbox(5,yb-17.5,6,.4,.2), M.trailer, X(xa-20), (yb+17.5)/2, z, parts.suspension);
      L.bar([X(xa-20),20,z],[X(xa+9),17.2,z], 3, 4, M.under, parts.suspension);
      const yb2 = beamBot(xa+9); mesh(kit.cyl(4.6,yb2-19.4,'y',18), M.rubber, X(xa+9), (yb2+19.4)/2, z, parts.suspension); mesh(kit.cyl(5,.5,'y',18), M.under, X(xa+9), yb2-.2, z, parts.suspension);
      mesh(kit.cyl(3,5,'x',14), M.under, X(xa-7), 20.5, z*.7, parts.suspension); });
    [-1,1].forEach(s=>{ const we = L.wheelEnd({od:36.5,w:10,kind:'dual',hub:'trailer'}, s, true); we.position.set(X(xa), RT, s*38.9); parts.suspension.add(we); parts.wheels.push(we); }); });
  [-39,39].forEach(z=>{ mesh(kit.rbox(.5,22,23,.3,.15), M.rubber, X(axR+25), 19, z, parts.suspension); });
  mesh(kit.rbox(1.6,1.6,98,.3,.15), M.trailer, X(axR+25), 30.6, 0, parts.suspension);
  // rear impact guard (ICC bar): 4 in tube on two posts, bottom 18 in above the ground, red/white tape on its face
  parts.guard = kit.group(g); const gx = LT-(TAIL?8:4), gy = 20;
  mesh(kit.rbox(4,4,94,.4,.2), M.trailer, X(gx), gy, 0, parts.guard);
  [-22,22].forEach(z=>{ const yt = TAIL ? topY(gx)-3 : RY; L.bar([X(gx),gy+1.5,z],[X(gx-5),yt,z], 3, 3, M.trailer, parts.guard); });
  if(opts.tape!==false){ const gt = mesh(new T.PlaneGeometry(92,2.4), L.tapeMat(92), X(gx+2.05), gy, 0, parts.tape, false); gt.rotation.y = -Math.PI/2; }

  /* winches (driver side, under the side rail) */
  if(opts.winches!==false){ parts.winches = kit.group(g); const wb = [], ws = []; for(let xr=UL+22; xr<TS-10; xr+=32){ wb.push(L.mx(X(xr), LY-8, -48)); ws.push(L.mx(X(xr), LY-8.3, -48)); }
    for(const sign of [-1,1]){
      const faces=wb.map(m=>m.clone().multiply(L.mx(sign*2.29,0,0)));
      L.inst(new T.BoxGeometry(.39,4.6,3.4),M.galv,faces,parts.winches);
    }
    L.inst(kit.cyl(1.77,4.25,'x',16),M.strap,ws,parts.winches);
    L.inst(kit.cyl(.67,6.69,'x',10),M.hub,ws,parts.winches);
    L.inst(kit.cyl(1.58,.46,'x',10),M.galv,ws.map(m=>m.clone().multiply(L.mx(-2.72,0,0))),parts.winches);
    mesh(new T.BoxGeometry(TS-UL-20,1.2,1.4), M.trailer, X((UL+TS)/2), LY-5.9, -48, parts.winches); }

  /* flip-over ramps on the dovetail */
  parts.ramps = []; const stowA = -(Math.PI-tailAng), downA = Math.asin(Math.min(.99,(topY(LT)+.7)/60));
  if(TAIL){ [-27,27].forEach(z=>{ const h = kit.group(g, X(LT+.6), topY(LT)+.7, z);
      [-9.6,9.6].forEach(dz=>mesh(kit.rbox(60,3,1.3,.3,.15), M.trailer, -30,-1.5,dz, h));
      const rg = []; for(let x=-3;x>-57;x-=4.5) rg.push(L.mx(x,-.55,0)); L.inst(new T.BoxGeometry(1.5,.9,18), M.trailer, rg, h);
      mesh(kit.rbox(4,.9,20.5,.3,.15), M.trailer, -58,-.55,0, h); mesh(kit.cyl(.9,22,'z',10), M.galv, 0,-1.2,0, h); parts.ramps.push(h); }); }
  function setRamps(t){ parts.ramps.forEach(h=>{ h.rotation.z = lerp(stowA, downA, t); }); }
  setRamps(opts.ramps||0);
  function spin(a){ parts.wheels.forEach(w=>{ w.children[0].rotation.z = a*w.userData.side; }); }

  L.flush();
  // merge every plain mesh under root into one mesh per material (keeps root as the named part)
  function mergePart(root){ root.updateWorldMatrix(true,true); const inv = root.matrixWorld.clone().invert(), buckets = new Map(), gone = [], m4 = new T.Matrix4();
    root.traverse(o=>{ for(let p=o.parent;p&&p!==root;p=p.parent)if(Object.values(parts).includes(p)&&o!==root)return; if(!o.isMesh || !o.visible || o.children.length || o.matrixWorld.determinant()<0 || o.geometry.attributes.color || !o.geometry.attributes.normal || Object.values(parts).includes(o) || o.isInstancedMesh || Array.isArray(o.material) || o.userData.keep) return; const k = o.material.uuid+o.renderOrder+(o.castShadow?'c':'')+(o.receiveShadow?'r':'');
      let b = buckets.get(k); if(!b){ b = {mat:o.material, cast:o.castShadow, recv:o.receiveShadow, order:o.renderOrder, pos:[], nor:[], uv:[]}; buckets.set(k, b); }
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); g.applyMatrix4(m4.multiplyMatrices(inv, o.matrixWorld)); const n = g.attributes.position.count;
      b.pos.push(g.attributes.position.array); b.nor.push(g.attributes.normal.array); b.uv.push(g.attributes.uv ? g.attributes.uv.array : new Float32Array(n*2)); gone.push(o); g.dispose(); });
    gone.forEach(o=>o.parent && o.parent.remove(o));
    const cat = (arrs)=>{ let n = 0; arrs.forEach(a=>n += a.length); const out = new Float32Array(n); let i = 0; arrs.forEach(a=>{ out.set(a, i); i += a.length; }); return out; };
    buckets.forEach(b=>{ const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(cat(b.pos), 3)); g.setAttribute('normal', new T.BufferAttribute(cat(b.nor), 3)); g.setAttribute('uv', new T.BufferAttribute(cat(b.uv), 2));
      const m = new T.Mesh(g, b.mat); m.castShadow = b.cast; m.receiveShadow = b.recv; m.renderOrder = b.order; root.add(m); }); return root; }
  [parts.landing,parts.lights,parts.rear,parts.suspension,parts.guard].filter(Boolean).forEach(mergePart);
  // centre it and turn it so the nose points to -X and the driver side faces +Z
  g.position.x = LT/2; const group = new T.Group(); group.add(g); group.rotation.y = Math.PI;
  return {group, parts, inner:g, animate:setRamps, setRamps, spin, beamBot, topY,
    dims:{length:LT, width:W, upperLen:UL, lowerLen:LL, step:STEP, upperDeckH:UY, lowerDeckH:LY, dovetail:TAIL, kingpinFromNose:36, kingpinPlateH:48.4, axles:[axF,axR], tyreOD:36.5},
    notes:'Deck lengths, step and width are APS numbers (bunk-organizer trailers.py). Deck heights, dovetail length, axle spacing, colour and make are assumed (typical 53 ft steel/wood drop deck).'};
}

/* ------------------------------------------------------------------ DAY-CAB TRACTOR
   Freightliner Cascadia 125 day cab (first generation, 2008-2017), white, 6x4, low roof, no roof fairing.
   Measured from the Ryder side photo (refs/truck/cascadia-daycab-ryder.jpg, front tyre = 41 in) and checked
   against the front, quarter and rear photos in refs/truck. xr = inches back from the bumper face. */
function buildTractor(T, kit, opts){
  opts = opts||{}; const L = lib(T,kit), M = L.mat, mesh = kit.mesh;
  const g = new T.Group(), parts = {}; const X = xr=>-xr;   // local: bumper front at x=0, back = -x, passenger +z, driver -z
  L.beginBatch();
  const FA = 37, RA1 = 194, RA2 = 246, FEND = 284, FW = 216, TD = 41, RT = TD/2, BOC = 125.4, CW = 44;
  const normUV = geo=>{ geo.computeBoundingBox(); const b = geo.boundingBox, uv = geo.attributes.uv, p = geo.attributes.position; return {b,uv,p}; };
  // planar UVs 0..1 for a ShapeGeometry made in its own x,y (call BEFORE rotating it)
  const planUV = geo=>{ const {b,uv,p} = normUV(geo); for(let i=0;i<p.count;i++) uv.setXY(i,(p.getX(i)-b.min.x)/(b.max.x-b.min.x),(p.getY(i)-b.min.y)/(b.max.y-b.min.y)); uv.needsUpdate = true; return geo; };
  // glass with a simple dark cab interior painted behind it (seat, wheel, pillars), glossy on top
  const glassMat = draw=>P2('#ffffff',{map:kit.tex(kit.canvas(256,256,(c,w,h)=>{ const gr = c.createLinearGradient(0,0,0,h); gr.addColorStop(0,'#3b4752'); gr.addColorStop(.55,'#222a31'); gr.addColorStop(1,'#151a1f'); c.fillStyle = gr; c.fillRect(0,0,w,h); draw(c,w,h); })),
    side:T.DoubleSide, roughness:.06, metalness:0, clearcoat:1, clearcoatRoughness:.03, envMapIntensity:1.8});
  function P2(c,o){ return new T.MeshPhysicalMaterial(Object.assign({color:c},o||{})); }
  const dark = 'rgba(8,10,12,.9)';
  // side glass, u = 0 at the back edge (x min = rearmost) .. 1 at the front
  const sideIn = (drv)=>glassMat((c,w,h)=>{ c.fillStyle = 'rgba(14,17,20,.8)';
    c.beginPath(); c.moveTo(w*.05,h); c.lineTo(w*.06,h*.42); c.quadraticCurveTo(w*.08,h*.24,w*.2,h*.24); c.lineTo(w*.34,h*.26); c.quadraticCurveTo(w*.42,h*.3,w*.4,h*.5); c.lineTo(w*.42,h); c.fill();   // seat back + headrest
    c.fillStyle = 'rgba(12,14,17,.9)'; c.fillRect(0,h*.86,w,h*.14);                                                                              // door panel top
    if(drv){ c.strokeStyle = 'rgba(6,7,9,.95)'; c.lineWidth = 9; c.beginPath(); c.ellipse(w*.7,h*.78,w*.05,h*.2,0,0,7); c.stroke(); }          // steering wheel rim, edge on
    c.fillStyle = 'rgba(255,255,255,.06)'; c.beginPath(); c.moveTo(w*.55,0); c.lineTo(w*.75,0); c.lineTo(w*.35,h); c.lineTo(w*.15,h); c.fill(); });
  const frontIn = (drv)=>glassMat((c,w,h)=>{ c.fillStyle = 'rgba(14,16,19,.95)'; c.fillRect(0,h*.8,w,h*.2);                                    // dash
    c.fillStyle = 'rgba(70,82,92,.55)'; c.fillRect(w*.12,h*.18,w*.76,h*.34);                                                                     // rear windows seen through the cab
    c.fillStyle = dark; c.beginPath(); c.moveTo(w*.3,h*.8); c.lineTo(w*.32,h*.34); c.quadraticCurveTo(w*.5,h*.26,w*.68,h*.34); c.lineTo(w*.7,h*.8); c.fill();  // seat
    if(drv){ c.strokeStyle = 'rgba(6,7,9,.95)'; c.lineWidth = 10; c.beginPath(); c.ellipse(w*.5,h*.72,w*.2,h*.12,0,Math.PI,2*Math.PI); c.stroke(); } });
  const gSideD = sideIn(true), gSideP = sideIn(false), gFrontD = frontIn(true), gFrontP = frontIn(false);
  const gRear = glassMat((c,w,h)=>{ c.fillStyle = dark; c.beginPath(); c.moveTo(w*.15,h); c.lineTo(w*.18,h*.35); c.quadraticCurveTo(w*.5,h*.22,w*.82,h*.35); c.lineTo(w*.85,h); c.fill(); c.fillStyle = 'rgba(80,92,102,.5)'; c.fillRect(0,0,w,h*.18); });

  /* ---- hood + fenders: side profile extruded across, then tapered, crowned and rounded in plan ---- */
  const hp = [[5.2,31],[4.4,57],[5,60.6],[6.8,63.6],[10.5,65.8],[22,69.4],[36,73.4],[48,76.6],[53,77.6],[56,78]];
  const AR = 24.2;                                        // wheel arch radius about the axle
  for(let a=42;a<=180.01;a+=6.9){ hp.push([FA+AR*Math.cos(a*D2R), RT+AR*Math.sin(a*D2R)]); }
  hp.push([11.5,18.6],[7.5,22]);
  let hood = L.xext(L.shp(hp), 95, {bevel:3, bs:4, steps:14, cs:6});
  L.warp(hood, v=>{ const xr = -v.x, z0 = v.z, az = Math.abs(z0)/47.5;
    v.z = z0*(.965+.035*sm(xr,3,34));                                                     // nose slightly narrower than the cowl
    if(v.y>42){ v.y -= sm(az,.5,.95)*lerp(10,2,sm(xr,5,50))*sm(v.y,42,60); }         // shoulders roll down to the headlights
    v.x = -(xr + 7*Math.pow(az,3)*(1-sm(xr,4,30))); });                             // corners swept back in plan
  parts.hood = mesh(L.smooth(hood,42), M.cab, 0,0,0, g);
  mesh(kit.rbox(50,30,60,2,.5), M.under, X(34), 34, 0, g);                         // engine / inner fender seen through the arches
  // hood-to-cowl gap and side turn signal (amber oval on the cowl panel)
  [-1,1].forEach(s=>{ L.bar([X(53.2),44,s*47.4],[X(53.2),77.4,s*45.6], .25, .5, M.seam, g).castShadow = false;
    const ts = mesh(new T.SphereGeometry(1,16,10), M.ambLens, X(47.5), 52, s*47.3, g, false); ts.scale.set(2.6,1.3,.5); });

  /* ---- cab: side profile (windshield rake measured: 21 deg from vertical) ---- */
  const cp = [[57,44],[57,74],[51.6,77.2],[69.4,113.6],[71.6,117.6],[74.8,120.3],[79.5,121.4],[120.6,121.4],[123.8,120.6],[125.2,118.2],[125.4,114],[125.4,40],[66,40],[62,44]];
  let cab = L.xext(L.shp(cp), CW*2, {bevel:4, bs:5, steps:8, cs:6});
  const tumble = y=>1-.07*lin(y,80,122);
  L.warp(cab, v=>{ const z0 = v.z; v.z = z0*tumble(v.y); if(v.y>114) v.y += 1.6*(1-(z0/CW)*(z0/CW))*sm(v.y,114,121.4); });
  parts.cab = mesh(L.smooth(cab,46), M.cab, 0,0,0, g);
  const zs = y=>CW*tumble(y);
  // windshield: two panes with a centre post, black surround
  parts.glass = kit.group(g);
  const wa = Math.atan2(17.8,36.4), wn = [Math.cos(wa), Math.sin(wa)], wsx = -60.5, wsy = 95.4;
  const wsGroup = kit.group(parts.glass, wsx+wn[0]*.7, wsy+wn[1]*.7, 0); wsGroup.rotation.z = wa;
  const pane = (s)=>{ const ge = planUV(new T.ShapeGeometry(L.roundPoly([[s*.8,-17.6],[s*39.6,-17.6],[s*37,17.2],[s*.8,17.2]], 3), 8)); ge.rotateY(Math.PI/2); return ge; };
  const surround = new T.ShapeGeometry(L.roundPoly([[-41.4,-19.6],[41.4,-19.6],[38.8,19],[-38.8,19]],4.4), 8); surround.rotateY(Math.PI/2);
  mesh(surround, M.trim, 0,0,0, wsGroup, false); mesh(pane(1), gFrontD, .12,0,0, wsGroup, false); mesh(pane(-1), gFrontP, .12,0,0, wsGroup, false);
  [-1,1].forEach(s=>{ const wp = L.bar([.45,-16.8,s*22],[.45,-4,s*5], .45, .45, M.trim, wsGroup); wp.castShadow = false; });
  for(const sign of [-1,1]){
    mesh(kit.cyl(.89,.78,'x',12),M.trim,.55,-16.8,sign*22,wsGroup);
    L.bar([.72,-10.5,sign*2],[.72,-9.1,sign*36],.46,.79,M.trim,wsGroup);
    L.bar([.94,-9.7,sign*5],[.94,-4,sign*5],.54,.46,M.trim,wsGroup);
  }
  // side glass (door window: rear edge 97, top 110, front edge parallel to the A pillar)
  const tilt = Math.atan2(CW*.07/42, 1);
  const sideGlass = planUV(new T.ShapeGeometry(L.roundPoly([[-64.6,-2.2],[-78.3,25.8],[-97,25.8],[-97,-1.2]],2.4), 8));
  const sideFrame = new T.ShapeGeometry(L.roundPoly([[-62.6,-3.6],[-77,27.2],[-98.4,27.2],[-98.4,-2.6]],3.2), 8);
  parts.doors = kit.group(g); parts.mirrors = kit.group(g); parts.steps = kit.group(g); parts.tanks = kit.group(g);
  const dia = L.diamond(3,2);
  const tankGeo = L.smooth(kit.lathe([[0,-24.4],[9,-24.2],[12.2,-23.2],[13,-21.4],[13,21.4],[12.2,23.2],[9,24.2],[0,24.4]],36),50); tankGeo.rotateZ(Math.PI/2);
  [-1,1].forEach(s=>{
    const sg = kit.group(parts.glass, 0, 84, s*(zs(84)+.14)); sg.rotation.x = -s*tilt;
    mesh(sideFrame, M.trim, 0,0,0, sg, false); mesh(sideGlass, s<0?gSideD:gSideP, 0,0,s*.1, sg, false);
    // door seam: front edge, up beside the A pillar, over the top, down the back, along the sill
    const dp = [[57.6,45],[57.6,76.6],[72.6,113.8],[103.6,113.8],[103.6,42.6],[62,42.6],[57.6,45]];
    for(let i=0;i<dp.length-1;i++){ const a = dp[i], b = dp[i+1]; const sb = L.bar([X(a[0]),a[1],s*(zs(a[1])+.06)],[X(b[0]),b[1],s*(zs(b[1])+.06)], .14, .36, M.seam, parts.doors); sb.castShadow = false; }
    mesh(kit.rbox(2.6,9.4,.8,1,.3), M.trim, X(91), 57, s*(zs(57)+.1), parts.doors, false);          // vertical pull handle recess
    mesh(kit.rbox(1.4,1.2,.5,.4,.15), M.trim, X(98), 80, s*(zs(80)+.1), parts.doors, false);         // key lock
    if(opts.doorText){ const lb = kit.label(opts.doorText,{w:30,h:3.2,color:'#22252c'}); lb.position.set(X(82),48.5,s*44.1); if(s<0) lb.rotation.y = Math.PI; parts.doors.add(lb); }
    // west-coast mirror: black head 7 x 26 on two arms from the door front corner, convex spot mirror below
    const mz = s*53.5;
    mesh(kit.tube([[X(64.5),103,s*43],[X(61.5),103.5,s*49],[X(60.5),102,mz]], .55, {segments:16,radial:8}), M.trim, 0,0,0, parts.mirrors);
    mesh(kit.tube([[X(62.5),80,s*43.4],[X(60.5),79.4,s*49],[X(60.5),79.4,mz]], .55, {segments:16,radial:8}), M.trim, 0,0,0, parts.mirrors);
    mesh(kit.rbox(3.4,21,7.4,1.6,.7), M.trim, X(60.2), 92.6, mz, parts.mirrors); mesh(kit.rbox(.3,19,6,1.2,.1), M.chrome, X(62), 92.6, mz, parts.mirrors, false);
    mesh(kit.rbox(3.2,6.4,7,2.4,.6), M.trim, X(60.4), 77.8, mz, parts.mirrors);
    // hood mirror on a stalk from the fender front
    mesh(kit.tube([[X(26),58,s*44.6],[X(24.4),66,s*46.2],[X(23),72.6,s*47]], .45, {segments:16,radial:8}), M.trim, 0,0,0, parts.mirrors);
    mesh(kit.rbox(2.6,6,6.2,1.4,.5), M.trim, X(22.6), 75.2, s*47.6, parts.mirrors);
    mesh(kit.rbox(5.5,33,3.5,1.2,.5), M.cab, X(63.6), 27.5, s*42.6, parts.steps);           // white cab skirt behind the front wheel
    // battery / step box: diamond plate with two treads, chrome grab handle on the cab back pillar
    mesh(kit.rbox(44,25,15,1,.4), dia, X(87.5), 25.6, s*38.6, parts.steps);
    [32.4,19.4].forEach(y=>mesh(kit.rbox(38,4.6,.5,.6,.2), M.under, X(87.5), y, s*46.2, parts.steps, false));
    [35.2,22.2].forEach(y=>mesh(kit.rbox(40,.9,6,.3,.15), M.galv, X(87.5), y, s*45.6, parts.steps));
    mesh(kit.tube([[X(106),56,s*44.2],[X(107.6),58,s*44.6],[X(107.6),92,s*43.8],[X(106),94,s*43.4]], .6, {segments:24,radial:8,tension:.15}), M.chrome, 0,0,0, parts.steps);
    const grip=[];
    for(const y of [35.67,22.67]){
      for(let i=0;i<18;i++)grip.push(L.mx(X(69.64+i*2.1),y,s*47.37));
      for(const dx of [-18,18])mesh(kit.cyl(.42,.25,'z',6),M.chrome,X(87.5+dx),y-2.93,s*46.54,parts.steps);
    }
    L.inst(new T.BoxGeometry(1.24,.084,1.35),M.seam,grip,parts.steps,false);
    for(const xr of [115.93,158.07])
      mesh(new T.TorusGeometry(12.94,.24,5,32).rotateY(Math.PI/2),M.chrome,X(xr),27,s*34.4,parts.tanks);
    // fuel tank (polished aluminium, 26 in) and black straps
    mesh(tankGeo, M.polish, X(137), 27, s*34.4, parts.tanks);
    [122.5,151.5].forEach(xr=>mesh(kit.cyl(13.25,1.8,'x',36), M.trim, X(xr), 27, s*34.4, parts.tanks));
    mesh(kit.cyl(2,1.4,'y',14), M.chrome, X(119), 40.2, s*35, parts.tanks);
  });
  // two rear windows, roof marker lights (no visor on the first generation day cab)
  const rw = planUV(new T.ShapeGeometry(L.roundPoly([[-14.2,-12],[14.2,-12],[14.2,12],[-14.2,12]],4), 8)); rw.rotateY(-Math.PI/2);
  const rwf = new T.ShapeGeometry(L.roundPoly([[-15.4,-13.2],[15.4,-13.2],[15.4,13.2],[-15.4,13.2]],4.6), 8); rwf.rotateY(-Math.PI/2);
  [-17.6,17.6].forEach(z=>{ mesh(rwf, M.trim, X(BOC+.08), 100.5, z, parts.glass, false); mesh(rw, gRear, X(BOC+.14), 100.5, z, parts.glass, false); });
  L.inst(kit.rbox(2.4,1.2,3,.5,.3), M.ambLens, [0,-7,7,-30,30].map(z=>L.mx(X(80.5), 121.4+1.6*(1-(z/CW)*(z/CW))+.2, z)), g, false);

  /* ---- grille (chrome surround, horizontal bars, two vertical bars, badge), headlights, bumper ---- */
  parts.front = kit.group(g);
  const trap = (wt,wb,h,r)=>L.roundPoly([[-wb/2,-h/2],[wb/2,-h/2],[wt/2,h/2],[-wt/2,h/2]],r);
  const GY = 47, GH = 32, GT = 56, GB = 50;
  const sur = trap(GT,GB,GH,4.5); sur.holes.push(trap(GT-6,GB-6,GH-5.4,2.6));
  const surG = new T.ExtrudeGeometry(sur,{depth:1.6,bevelEnabled:true,bevelSize:.6,bevelThickness:.6,bevelSegments:3,curveSegments:8}); surG.rotateY(Math.PI/2);
  mesh(surG, M.chrome, X(4.8), GY, 0, parts.front);
  const back = new T.ShapeGeometry(trap(GT-5,GB-5,GH-4.4,2.6), 6); back.rotateY(Math.PI/2); mesh(back, M.trim, X(4.4), GY, 0, parts.front, false);
  const bars = []; for(let i=0;i<10;i++){ const y = GY-GH/2+3.6+i*2.48, wdt = lerp(GB-6.4,GT-6.4,(y-(GY-GH/2))/GH); bars.push(L.mx(X(3.9), y, 0, 0,0,0, 1,1,wdt/40)); }
  L.inst(kit.rbox(.9,1.05,40,.35,.2), M.chrome, bars, parts.front);
  [-11.5,11.5].forEach(z=>mesh(kit.rbox(1.2,GH-5,1.3,.4,.2), M.chrome, X(3.5), GY, z, parts.front));
  const badge = mesh(kit.cyl(1,1,'x',28), M.chrome, X(3.2), GY+GH/2-1.6, 0, parts.front); badge.scale.set(.9,2.1,6.2);
  mesh(kit.rbox(.4,2.4,9.6,1.1,.15), M.trim, X(2.75), GY+GH/2-1.6, 0, parts.front, false);
  // headlights: swept trapezoid lamps beside the lower grille, wrapping round the corner
  const hlS = L.roundPoly([[0,0],[0,12],[5.2,13.8],[16.2,17],[16.6,6.5],[12.4,0]], 2.4), hlIn = L.roundPoly([[1,1],[1,11.1],[5.4,12.7],[15.4,15.6],[15.7,6.9],[12,1]], 1.8);
  const hlB = L.xext(hlS, 7, {bevel:.6, bs:2, cs:6}), hlL = L.xext(hlIn, .6, {cs:6});
  [-1,1].forEach(s=>{ const h = kit.group(parts.front, X(6.1), 31.6, s*28.6); h.rotation.y = s>0 ? Math.PI/2-.27 : Math.PI/2+.27; if(s>0) h.scale.x = -1;
    mesh(hlB, M.trim, 0,0,-3.6, h);
    mesh(hlL, M.chrome, 0,0,-.1, h, false);
    [[4.6,6.8],[10.2,9.4]].forEach(p=>{ mesh(kit.cyl(2.6,.8,'z',20), M.trim, p[0],p[1],.1, h, false); mesh(new T.TorusGeometry(2.16,.18,6,24),M.chrome,p[0],p[1],.69,h,false);
      mesh(kit.cyl(1.26,.22,'z',20),M.chrome,p[0],p[1],.79,h,false);
      mesh(kit.cyl(.87,.28,'z',18),M.clrLens,p[0],p[1],.89,h,false);
      mesh(kit.cyl(2,.9,'z',20), M.clrLens, p[0],p[1],.3, h, false); });
    mesh(kit.rbox(3.6,1.8,.7,.6,.2), M.ambLens, 14.2,7.6,.2, h, false); });
  // bumper: three-piece, grey, ends wrap back to the wheel openings; fog lamps and tow pin slot
  let bump = L.xext(kit.rshape(10,19,3.4), 97, {bevel:2, bs:3, steps:16, cs:6});
  L.warp(bump, v=>{ const az = Math.abs(v.z)/48.5; v.x -= 11*Math.pow(az,2.8); v.y *= 1-.1*sm(az,.75,1); });
  parts.bumper = mesh(L.smooth(bump,50), M.bumper, X(4.6), 23.2, 0, g);
  [-1,1].forEach(s=>{ L.bar([X(-.45+11*Math.pow(26/48.5,2.8)),13.6,s*26],[X(-.45+11*Math.pow(26/48.5,2.8)),30.6,s*26], .2, .2, M.seam, g).castShadow = false;
    const fz = s*35, fx = -.25+11*Math.pow(35/48.5,2.8); mesh(kit.cyl(2.3,1,'x',20), M.trim, X(fx), 21.4, fz, parts.front, false); mesh(kit.cyl(1.8,1.1,'x',20), M.clrLens, X(fx-.1), 21.4, fz, parts.front, false); });
  mesh(kit.rbox(1,3,8,.8,.3), M.trim, X(-.42), 17.4, 0, parts.front, false);
  let dam = L.xext(kit.rshape(4.5,6,1.4), 86, {bevel:1, bs:2, steps:14, cs:4}); L.warp(dam, v=>{ const az = Math.abs(v.z)/43; v.x -= 8*Math.pow(az,2.5); });
  mesh(L.smooth(dam,50), M.trim, X(7), 11.8, 0, g);
  const pl = mesh(new T.PlaneGeometry(12,6), M.plate, X(-.42), 25.4, 0, parts.front, false); pl.rotation.y = Math.PI/2; pl.visible = false;

  /* ---- chassis ---- */
  parts.chassis = kit.group(g);
  [-17,17].forEach(z=>mesh(kit.alongX(kit.rshape(3,10.5,.5), FEND-20), M.frame, X(FEND), 35.25, z, parts.chassis));
  [134,172,FW+34,FEND-2].forEach(xr=>mesh(kit.rbox(3,8,34,.4,.2), M.frame, X(xr), 35, 0, parts.chassis));
  mesh(kit.rbox(96,26,26,3,1), M.under, X(60), 28, 0, parts.chassis);          // engine + gearbox mass
  mesh(kit.cyl(1.9,RA2-110,'x',14), M.under, X((RA2+110)/2), 21.5, 0, parts.chassis);
  mesh(kit.rbox(3.4,4.4,72,1,.4), M.under, X(FA), 19.4, 0, parts.chassis);
  [RA1,RA2].forEach(xr=>{ mesh(kit.cyl(3.1,70,'z',16), M.under, X(xr), RT, 0, parts.chassis); const d = mesh(new T.SphereGeometry(7.6,20,14), M.under, X(xr), RT, 0, parts.chassis); d.scale.set(1,1,.85);
    [-22,22].forEach(z=>{ mesh(kit.cyl(4.4,9,'y',16), M.rubber, X(xr+10), 25.5, z, parts.chassis); }); });
  [-21.5,21.5].forEach(z=>{ mesh(kit.rbox(8,14,2,.5,.2), M.frame, X((RA1+RA2)/2), 27, z, parts.chassis); L.bar([X(RA1+8),18.5,z],[X(RA2-8),18.5,z], 3, 3.4, M.under, parts.chassis); });
  mesh(kit.rbox(40,.5,38,.3,.15), L.diamond(6,5), X(150), 40.8, 0, parts.chassis);      // deck plate behind the cab
  // exhaust: one polished stack behind the cab, passenger side, with a perforated heat shield
  parts.exhaust = kit.group(g);
  mesh(kit.cyl(2.5,90,'y',18), M.polish, X(130.5), 93, 36, parts.exhaust); mesh(kit.cyl(3.4,40,'y',18), M.galv, X(130.5), 86, 36, parts.exhaust);
  const tip = mesh(kit.cyl(2.5,5,'y',18), M.polish, X(131.6), 139.6, 36, parts.exhaust); tip.rotation.z = .45;
  mesh(kit.tube([[X(130.5),48,36],[X(130.5),42,35],[X(128),37.5,31],[X(121),34.5,25]], 2.3, {segments:20,radial:12}), M.under, 0,0,0, parts.exhaust);
  [62,116].forEach(y=>mesh(kit.rbox(5,1.2,2.2,.3,.15), M.frame, X(127.4), y, 36, parts.exhaust));

  const shield=kit.canvas(512,512,(ctx,w,h)=>{
    ctx.fillStyle='#bcbec3';ctx.fillRect(0,0,w,h);
    for(let i=0;i<16;i++)for(let j=0;j<28;j++){
      ctx.fillStyle='#424952';ctx.beginPath();ctx.ellipse((i+.35+.4*(j%2))*32,12+j*18,6,3.8,0,0,Math.PI*2);ctx.fill();
    }
  });
  mesh(new T.CylinderGeometry(3.46,3.46,36,28,1,true),new T.MeshStandardMaterial({map:kit.tex(shield),roughness:.46,metalness:.38}),X(130.5),86,36,parts.exhaust);
  for(const y of [67,105,117])mesh(kit.cyl(y>110?2.75:3.64,1.14,'y',22),M.chrome,X(130.5),y,36,parts.exhaust);
  mesh(kit.cyl(2.17,.16,'y',18),M.trim,X(132.7),141.91,36,parts.exhaust).rotation.z=.45;
  // Rear cab service manifold above the diamond plate.
  mesh(kit.rbox(1.7,6.8,24,.38,.17),M.frame,X(BOC+1),74,0,parts.chassis);
  for(const z of [-7.36,0,7.36])mesh(kit.cyl(1.35,2.2,'x',8),M.galv,X(BOC+2.64),74,z,parts.chassis);
  /* ---- fifth wheel ---- */
  parts.fifthWheel = kit.group(g, X(FW), 0, 0);
  const fs = new T.Shape(); for(let a=-105;a<=105;a+=7.5){ const px = 18*Math.cos(a*D2R), py = 18*Math.sin(a*D2R); a===-105 ? fs.moveTo(px,py) : fs.lineTo(px,py); }
  [[-15,16.5],[-25,12],[-25,5.5],[-7,1.9],[-5.6,0],[-7,-1.9],[-25,-5.5],[-25,-12],[-15,-16.5]].forEach(p=>fs.lineTo(p[0],p[1])); fs.closePath();
  const fg = new T.ExtrudeGeometry(fs,{depth:1.6,bevelEnabled:true,bevelSize:.35,bevelThickness:.35,bevelSegments:2,curveSegments:8}); fg.rotateX(-Math.PI/2);
  mesh(fg, kit.paint('#232428',{roughness:.3,metalness:.6}), 0, 46.1, 0, parts.fifthWheel);
  [-13,13].forEach(z=>mesh(kit.rbox(11,4.4,3.4,.6,.3), M.frame, 0, 43.9, z, parts.fifthWheel));
  mesh(kit.rbox(44,1.1,36,.4,.2), M.frame, 0, 41.3, 0, parts.fifthWheel);

  /* ---- rear: tail lights, mud flaps ---- */
  parts.rear = kit.group(g);
  mesh(kit.rbox(3,7,42,.6,.3), M.frame, X(FEND+.5), 34.5, 0, parts.rear);
  L.inst(kit.cyl(2,.8,'x',16), M.redLens, [-17.5,-12.6,12.6,17.5].map(z=>L.mx(X(FEND+2.2),34.6,z)), parts.rear, false);
  const tp = mesh(new T.PlaneGeometry(6,3.2), M.plate, X(FEND+2.06), 34.6, 0, parts.rear, false); tp.rotation.y = -Math.PI/2;
  // mud flaps on angled hangers from the frame ends, white/red reflective strip on top
  const tapeR = L.tapeMat(24);
  [-1,1].forEach(s=>{ const z = s*36.5, fx = X(RA2+26);
    mesh(kit.rbox(.5,30,24.5,.3,.15), M.rubber, fx, 21, z, parts.rear);
    mesh(kit.rbox(2.2,2.6,25,.4,.2), M.frame, fx, 37, z, parts.rear);
    const st = mesh(new T.PlaneGeometry(24,1.6), tapeR, fx-1.15, 37.2, z, parts.rear, false); st.rotation.y = -Math.PI/2;
    L.bar([X(RA2+20),37,s*17],[fx,37.4,s*26.5], 2.2, 2.6, M.frame, parts.rear); });

  /* ---- wheels: 11R22.5 (41 in) on white steel wheels ---- */
  parts.wheels = [];
  [-1,1].forEach(s=>{ const f = L.wheelEnd({od:TD,w:11.2,kind:'steer'}, s, false); f.position.set(X(FA), RT, s*40.7); g.add(f); parts.wheels.push(f);
    [RA1,RA2].forEach(xr=>{ const d = L.wheelEnd({od:TD,w:11,kind:'dual',hub:'drive'}, s, true); d.position.set(X(xr), RT, s*36.2); g.add(d); parts.wheels.push(d); }); });
  function spin(a){ parts.wheels.forEach(w=>{ w.children[0].rotation.z = a*w.userData.side; }); }

  L.flush();
  // merge every plain mesh under root into one mesh per material (keeps root as the named part)
  function mergePart(root){ root.updateWorldMatrix(true,true); const inv = root.matrixWorld.clone().invert(), buckets = new Map(), gone = [], m4 = new T.Matrix4();
    root.traverse(o=>{ for(let p=o.parent;p&&p!==root;p=p.parent)if(Object.values(parts).includes(p)&&o!==root)return; if(!o.isMesh || !o.visible || o.children.length || o.matrixWorld.determinant()<0 || o.geometry.attributes.color || !o.geometry.attributes.normal || Object.values(parts).includes(o) || o.isInstancedMesh || Array.isArray(o.material) || o.userData.keep) return; const k = o.material.uuid+o.renderOrder+(o.castShadow?'c':'')+(o.receiveShadow?'r':'');
      let b = buckets.get(k); if(!b){ b = {mat:o.material, cast:o.castShadow, recv:o.receiveShadow, order:o.renderOrder, pos:[], nor:[], uv:[]}; buckets.set(k, b); }
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); g.applyMatrix4(m4.multiplyMatrices(inv, o.matrixWorld)); const n = g.attributes.position.count;
      b.pos.push(g.attributes.position.array); b.nor.push(g.attributes.normal.array); b.uv.push(g.attributes.uv ? g.attributes.uv.array : new Float32Array(n*2)); gone.push(o); g.dispose(); });
    gone.forEach(o=>o.parent && o.parent.remove(o));
    const cat = (arrs)=>{ let n = 0; arrs.forEach(a=>n += a.length); const out = new Float32Array(n); let i = 0; arrs.forEach(a=>{ out.set(a, i); i += a.length; }); return out; };
    buckets.forEach(b=>{ const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(cat(b.pos), 3)); g.setAttribute('normal', new T.BufferAttribute(cat(b.nor), 3)); g.setAttribute('uv', new T.BufferAttribute(cat(b.uv), 2));
      const m = new T.Mesh(g, b.mat); m.castShadow = b.cast; m.receiveShadow = b.recv; m.renderOrder = b.order; root.add(m); }); return root; }
  [parts.steps,parts.exhaust,parts.tanks,parts.chassis,parts.mirrors,parts.glass,parts.rear,parts.front,parts.bumper].filter(Boolean).forEach(mergePart);
  const LEN = FEND+3; g.position.x = LEN/2; const group = new T.Group(); group.add(g); group.rotation.y = Math.PI;
  return {group, parts, inner:g, spin, animate:t=>spin(-t*Math.PI*4),
    dims:{length:LEN, width:96, height:123, frontAxle:FA, rearAxles:[RA1,RA2], wheelbase:(RA1+RA2)/2-FA, fifthWheelX:FW, fifthWheelH:48.4, backOfCab:BOC, tyreOD:TD},
    notes:'Freightliner Cascadia 125 day cab, first generation (2008-2017), white, 6x4, low roof. Proportions measured from Wikimedia Commons photos in refs/truck (see NOTES.md). APS\'s own tractor is not known.'};
}

/* ------------------------------------------------------------------ COUPLED RIG */
function buildRig(T, kit, opts){
  opts = opts||{}; const L = lib(T,kit), M = L.mat, mesh = kit.mesh;
  const tr = buildTractor(T, kit, opts), tl = buildTrailer(T, kit, Object.assign({}, opts, {landing:'up'}));
  const g = new T.Group(), parts = {};
  // local rig frame: x = -xr from the tractor's bumper
  const off = tr.dims.fifthWheelX - tl.dims.kingpinFromNose;           // trailer nose, inches behind the bumper
  tr.group.rotation.y = 0; tr.inner.position.x = 0; g.add(tr.inner);
  tl.group.rotation.y = 0; tl.inner.position.x = -off; g.add(tl.inner);
  parts.tractor = tr.inner; parts.trailer = tl.inner; parts.ramps = tl.parts.ramps; parts.wheels = tr.parts.wheels.concat(tl.parts.wheels);
  Object.keys(tr.parts).forEach(k=>{ if(!(k in parts)) parts['tractor_'+k] = tr.parts[k]; }); Object.keys(tl.parts).forEach(k=>{ if(!(k in parts)) parts['trailer_'+k] = tl.parts[k]; });
  // air and light lines from the back of the cab to the trailer nose
  parts.lines = kit.group(g); const ny = tl.dims.upperDeckH-3.4;
  for(const [z,color] of [[-4.6,'#b3161a'],[0,'#1d1e22'],[4.6,'#2456a8']]){
    const start=tr.dims.backOfCab+3.45,points=[[-start,74,z*1.6],[-start-4,71,z*1.6]];
    // Each service line follows a separate path with a coiled centre.
    for(let i=0;i<=100;i++){
      const u=i/100,a=14*Math.PI*u,r=1.19*Math.min(1,u*8,(1-u)*8);
      points.push([-(start+6+(off-start-13)*u),68-14*u-7*Math.sin(Math.PI*u)+r*Math.cos(a),z*(1.6-.6*u)+r*Math.sin(a)]);
    }
    points.push([-(off-4),ny,z],[-(off-1.8),ny,z]);
    mesh(kit.tube(points,.42,{segments:138,radial:6}),kit.plastic(color),0,0,0,parts.lines);
    mesh(kit.cyl(.87,1.96,'x',8),M.galv,-(off-2.7),ny,z,parts.lines);
  }
  // load
  const d = tl.dims; parts.load = kit.group(g);
  function deckPoint(deck, at){ const xr = off + (deck==='upper' ? at : d.upperLen+at); return new T.Vector3(-xr, deck==='upper'?d.upperDeckH:d.lowerDeckH, 0); }
  let load = opts.load; if(!load && opts.demoLoad) load = [{deck:'upper',at:4,len:112,wid:96,ht:54},{deck:'lower',at:6,len:192,wid:98,ht:70},{deck:'lower',at:206,len:168,wid:96,ht:58}];
  (load||[]).forEach(it=>{ const p = deckPoint(it.deck, it.at);
    if(it.object){ it.object.position.copy(p); parts.load.add(it.object); return; }
    const len = it.len||144, wid = it.wid||96, ht = it.ht||48, cx = p.x-len/2;
    [-len*.3,len*.3].forEach(dx=>mesh(kit.rbox(5.5,6,wid-8,.3,.15), M.block, cx+dx, p.y+3, 0, parts.load));        // blocking = 6 in forklift gap
    const n = Math.max(1, Math.round((ht-6)/6)), lh = (ht-6)/n; for(let i=0;i<n;i++){ const b = mesh(kit.rbox(len-(i%3)*3, lh-.5, wid-(i%2)*2, .25,.12), M.block, cx, p.y+6+lh*(i+.5), 0, parts.load); b.material = M.block; }
    if(opts.straps!==false){ [-len*.28,len*.28].forEach(dx=>{ const x = cx+dx, y0 = p.y-5, y1 = p.y+ht+.2, zw = wid/2+.2;
        L.bar([x,y0,-50.4],[x,y1,-zw], 4, .14, M.strap, parts.load); L.bar([x,y1,-zw],[x,y1,zw], 4, .14, M.strap, parts.load); L.bar([x,y1,zw],[x,y0,50.4], 4, .14, M.strap, parts.load); }); } });
  const LEN = off + d.length; g.position.x = LEN/2; const group = new T.Group(); group.add(g); group.rotation.y = Math.PI;
  const spin = a=>{ tr.spin(a); tl.spin(a*40/36.5); };
  return {group, parts, inner:g, tractor:tr, trailer:tl, spin, setRamps:tl.setRamps, deckPoint, animate:t=>spin(-t*Math.PI*4),
    dims:{length:LEN, width:102, trailerNoseFromBumper:off, gapCabToTrailer:off-tr.dims.backOfCab, tractor:tr.dims, trailer:d},
    notes:tr.notes+' | '+tl.notes};
}

APS3D.models['stepdeck-trailer'] = function(T, kit, opts){ return buildTrailer(T, kit, opts); };
APS3D.models['semi-tractor']     = function(T, kit, opts){ return buildTractor(T, kit, opts); };
APS3D.models['truck-rig']        = function(T, kit, opts){ return buildRig(T, kit, opts); };
})();

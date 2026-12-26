/* home-3d/scenes.js : the seven steps of job APS 2656 in one 3D picture, and the hand-offs between them.
   Uses the models in models/ exactly as they are; anything a step needs (position, scale, a hidden part, a screen
   picture) is done from here.

   One world, in inches. The job is ONE thing that persists and changes:
     Bid/Sold   takeoff and proposal share the monitor
     Design     the plan expands on the monitor: floor plan -> 3D framed model (rendered live) -> panel 3E-1
     Cut        the monitor turns into the EasyFrame cabinet where it stands; the picture pulls back to the saw line;
                a board is fed and cut, the pieces stack on the outfeed
     Panel      the pieces become 3E-1 on the framing table (this wall object stays the job from here on)
     Deliver    forklift loading, truck travel, four crane lifts
     Billing    erect the building, fold it into the desktop view and reveal the invoice

   window.H3S = { boot(), rest(k), forward(k), replay(k), jump(k), ensure(k), info(k), warm(), isReady(k), request(k) } */
(function(){
'use strict';
const T = window.THREE, H3 = window.H3, E = H3.ease, tr = H3.tr, mv = H3.mv, cue = H3.cue, lerp = H3.lerp, clamp = H3.clamp;
let kit, M, scene;
const O = {};                         // everything built, by name
const V3 = (x,y,z)=>new T.Vector3(x,y,z);
const PI = Math.PI;

/* ---------------- world layout (inches) ---------------- */
const L = {
  saw:V3(53, 0, 5.06),                 // cabinet screen at (0,59.8,-6.4)
  frame:V3(175, 0, 10),                 // framing-line origin: 3E-1 lies centred at x 165 on the Triad table
  wallTable:V3(165, 36.75, 10 - 97.125/2),
  bunk0:V3(165, 0, 10),                 // where the bunk is made up, on the floor
  XT:330, bunkZ:10,                     // trailer centre line, and where the bunk sits along it
  job:V3(330, 0, 31)                    // job-site deck: 3E-1 lying on it lines up with the bunk on the trailer
};
/* camera pose at rest for each step (target, distance, azimuth, elevation) and the key light's shadow box (R) */
const CAMS = [
  {tx:0, ty:40.78, tz:-6.39, dist:41.5, az:-4, el:7},
  {tx:0, ty:40.78, tz:-6.39, dist:41.5, az:-4, el:7},
  {tx:0, ty:40.78, tz:-6.39, dist:41.5, az:-4, el:7},
  {tx:101, ty:26, tz:13, dist:260, az:-18, el:29},
  {tx:165, ty:38, tz:10, dist:236, az:-21, el:41},
  {tx:-235,ty:18,tz:-648,dist:646,az:-21,el:40},
  {tx:1,ty:40.78,tz:-6.39,dist:31,az:0,el:2.57831}
];
const LIGHTS = [[0,20,0,42],[0,20,0,42],[0,25,-4,44],[40,30,0,270],[175,24,10,290],[0,55,-690,780],[0,25,-4,44]];
const lightAt = k=>H3.light(...LIGHTS[k]);
function lightBoth(a, b){ const A = LIGHTS[a], B = LIGHTS[b], d = Math.hypot(A[0]-B[0], A[1]-B[1], A[2]-B[2]);
  H3.light((A[0]+B[0])/2, (A[1]+B[1])/2, (A[2]+B[2])/2, Math.max(A[3], B[3]) + d/2); }
/* one calm move of the camera over the whole hand-off; the distance changes evenly in scale (log), so pull-backs feel even */
const camAt = (a, b, u)=>{ const o = {}; for(const k in a) o[k] = lerp(a[k], b[k], u); o.dist = a.dist*Math.pow(b.dist/a.dist, u); return o; };
const camFlow = (s, d, a, b)=>tr(s, d, u=>Object.assign(H3.cam, camAt(a, b, u)), E.sine);
const seg = (t, a, b, e)=>(e || E.inOut)(clamp((t - a)/(b - a), 0, 1));

let mark = ()=>{};                    // set by the page: highlights a line of "What happens, in order"
const RAW = /[?&]raw=1/.test(location.search);       // headless analysis only: build the models untouched
function optimize(name, root, merge){
  if(RAW) return;
  const hide = (window.H3HIDE||{})[name];
  if(hide){
    let count=0;root.traverse(o=>{if(o.isMesh)count++});
    const sizes={saw:188,frame:152,bunk:88,fork:124,rig:195,site:61};
    if(count===sizes[name])H3.applyHide(root,hide);
  }
  if(merge) merge();
}

/* ---------------- small helpers ---------------- */
function makeSet(group, rise, together=[]){
  group.updateMatrixWorld(true);
  const kids = group.children.map(c=>{ let x = c.position.x; try{ const b = new T.Box3().setFromObject(c); if(!b.isEmpty()){ const m = (b.min.x + b.max.x)/2; if(isFinite(m) && Math.abs(m) < 3000) x = m; } }catch(e){} return {c, x}; })
    .sort((a,b)=>a.x - b.x).map(o=>o.c);
  kids.forEach(c=>{ c.userData.y0 = c.position.y; });
  const set = { group, kids, rise,
    show(a){ group.visible = a > .003; kids.forEach(c=>{ c.position.y = c.userData.y0; H3.fade(c, a); }); },
    start(c, dir, s, span){ const n = kids.length, i = kids.indexOf(together.includes(c)?together[0]:c); return s + (n > 1 ? (dir > 0 ? i : n - 1 - i)/(n - 1) : 0)*span; },
    // dir 1: pieces rise in one after another (left to right); -1: they sink away. Each rises/sinks AND fades.
    tracks(dir, s, span, dur){
      return kids.map(c=>mv(set.start(c, dir, s, span), dur, u=>{ const a = dir > 0 ? u : 1 - u; if(a > .003) group.visible = true; c.position.y = c.userData.y0 - (1 - a)*rise; H3.fade(c, a); }, dir > 0 ? E.out : E.in2)); } };
  return set;
}
function riseFade(obj, y0, rise, a){ obj.position.y = y0 - (1 - a)*rise; H3.fade(obj, a); }
const _m = new T.Matrix4(), _m2 = new T.Matrix4(), _s = V3(1,1,1);
function frameOf(obj, off){ obj.updateWorldMatrix(true, false); _m.copy(obj.matrixWorld).multiply(_m2.makeTranslation(off[0], off[1], off[2])); const p = V3(), q = new T.Quaternion(); _m.decompose(p, q, _s); return {p, q}; }
function place(obj, fr){ obj.position.copy(fr.p); obj.quaternion.copy(fr.q); }

/* ---------------- building (lazy) ---------------- */
/* the computer's 3D picture: camera poses and the one state function that every frame of it goes through */
const MTOP = {tx:50.4, ty:.06, tz:-13.2, d:288/Math.tan(15*PI/180), az:0, el:89.9};      // the whole sheet, square from above, exactly as the flown plan lands (centre set from the plan in mini())
const MTHREE = {tx:-10, ty:40, tz:20, d:980, az:-24, el:31};
const W3E1 = {x:-168, y:48.6, z:165.25}, PULL = {dz:150, dy:8};
const MFIN = {tx:W3E1.x, ty:W3E1.y + PULL.dy, tz:W3E1.z + PULL.dz, d:215, az:0, el:0};       // 3E-1 pulled out, square on, filling the drawing area
const ml = (a, b, u)=>{ const o = {}; for(const n in a) o[n] = lerp(a[n], b[n], u); o.d = a.d*Math.pow(b.d/a.d, u); return o; };     // distance changes evenly in scale
function miniState(walls, dim, pull, pose){
  const m = O.mini; if(!m) return; const bf = m.bf;
  bf.animate(walls);
  if(Math.abs(dim - m.dim) > 1e-4){ bf.setHighlight(dim > 1e-4 ? '3E-1' : null, dim); m.dim = dim; }
  m.pullG.position.set(0, pull*PULL.dy, pull*PULL.dz);
  m.restG.position.y = -pull*30; const a = 1 - pull; m.restG.visible = a > .003;
  const wo = 1 - dim*.55; m.wallMats.forEach(mt=>{ mt.opacity = (dim > 1e-4 ? wo : 1)*a; mt.transparent = dim > 1e-4 || a < .999; });
  // the plan sheet fades into the screen's white by colour (its see-through fade did not take in this renderer)
  m.baseMats.forEach(mt=>{ mt.color.setScalar(a); mt.emissive.copy(m.bgLin).multiplyScalar(1 - a); });
  if(pose) Object.assign(m.pose, pose);
}
const BUILD = {
  desk(){
    const d = M['office-desk'](T, kit, {}); H3.mergeStatic(d.parts.desk); scene.add(d.group); H3.prepFade(d.group);
    const scr = d.parts.screen.material; O.scr = scr; O.elevTex = scr.emissiveMap;
    // a second picture plane over the drawing area of the screen: the live 3D model is shown on it
    const k = 23.5/1600, head = d.parts.screen.parent;
    const om = new T.MeshBasicMaterial({color:new T.Color(.93,.93,.93), transparent:true, opacity:0, depthWrite:false, polygonOffset:true, polygonOffsetFactor:-4});
    O.scrOver = new T.Mesh(new T.PlaneGeometry(1536*k, 784*k), om); O.scrOver.position.set(32*k, .18 - 28*k, .228); O.scrOver.visible = false; O.scrOver.renderOrder = 3; head.add(O.scrOver);
    d.parts.monitor.userData.y0 = d.parts.monitor.position.y;
    O.desk = d;
  },
  plan(){
    // These pages only appear inside the monitor. Draw each once, without
    // building paper, pins, a clipboard or separate GPU textures.
    const size=H3.lite ? .5 : 1;
    const sheet=(caption,po)=>kit.canvas(3072*size,2048*size,g=>g.scale(size,size)||APS3D.plan.drawSheet(g,3072,2048,{
      homeView:true,style:'blueprint',caption,po,panels:false,red:kit.red,
      redLight:'#'+new T.Color(kit.red).lerp(new T.Color('#ffffff'),.42).getHexString()
    }));
    O.plan=sheet('BID PLAN','');
    O.planBuildCanvas=sheet('BUILD PLAN',APS3D.plan.po);
    // the takeoff: the wall lines traced in red on the bid plan (exterior first, then interior)
    const map = APS3D.plan.map, CW = 1536, CH = 1024, plan = APS3D.plan;
    const cv = kit.canvas(CW, CH, ()=>{}), g = cv.getContext('2d');
    const P = (x, y)=>[(map.u0 + x/480*map.su)*CW, (map.v0 + (336 - y)/336*map.sv)*CH];
    const ext = plan.outline.concat([plan.outline[0]]).map(q=>P(q[0], q[1]));
    const ints = plan.panels.filter(p=>p.type === 'I').map(p=>[P(p.a[0], p.a[1]), P(p.b[0], p.b[1])]);
    const segLen = (a,b)=>Math.hypot(b[0]-a[0], b[1]-a[1]);
    let extLen = 0; for(let i=1;i<ext.length;i++) extLen += segLen(ext[i-1], ext[i]);
    const red = '#'+new T.Color(kit.red).lerp(new T.Color('#ffffff'), .25).getHexString();
    function draw(prog){ g.clearRect(0,0,CW,CH); g.lineCap = 'round'; g.lineJoin = 'round';
      const pe = clamp(prog/.62, 0, 1)*extLen; let left = pe; g.strokeStyle = red; g.lineWidth = 11; g.beginPath(); g.moveTo(ext[0][0], ext[0][1]);
      for(let i=1;i<ext.length && left > 0;i++){ const a = ext[i-1], b = ext[i], l = segLen(a,b), u = Math.min(1, left/l); g.lineTo(a[0] + (b[0]-a[0])*u, a[1] + (b[1]-a[1])*u); left -= l; } g.stroke();
      const pi = clamp((prog - .62)/.38, 0, 1); g.lineWidth = 7; g.setLineDash([]);
      ints.forEach((s,i)=>{ const u = clamp(pi*ints.length - i, 0, 1); if(u <= 0) return; g.beginPath(); g.moveTo(s[0][0], s[0][1]); g.lineTo(s[0][0] + (s[1][0]-s[0][0])*u, s[0][1] + (s[1][1]-s[0][1])*u); g.stroke(); });
    }
    O.takeoff = {canvas:cv, prog:-1, set(v){ if(v !== this.prog){ this.prog = v; draw(v); } }};
  },
  proposal(){
    O.prop=M['proposal'](T,kit);
    // Prime the dashed pen stroke and handwritten date before the first hand-off.
    O.prop.animate(.44);
  },
  office(){
    // Reuse the drawing, takeoff overlay and proposal canvases in the monitor workspace.
    // Filter the source documents into a texture just above the monitor's
    // projected size. Avoid rebuilding a mip chain on every pen stroke.
    const scale=!H3.lite && window.devicePixelRatio>1 || H3.renderer.domElement.clientHeight>850 ? 1 : .5;
    const cv=kit.canvas(1600*scale,900*scale,()=>{}), g=cv.getContext('2d'), tex=kit.tex(cv);
    g.scale(scale,scale);
    g.imageSmoothingQuality='high';
    tex.generateMipmaps=false;
    tex.minFilter=T.LinearFilter;
    tex.anisotropy=1;
    const text=(s,x,y,size,ink,weight=600,maxWidth=1570-x)=>{
      g.fillStyle=ink;g.font=weight+' '+size+'px "Public Sans",Arial,sans-serif';g.fillText(s,x,y,maxWidth);
    };
    const ink='#252c37', muted='#5e697b';
    O.drawOffice=(trace,share,sold,expand=0,proposal=sold)=>{
      const job=sold>.47;
      O.takeoff.set(trace);
      propAnim(proposal);
      O.scr.emissiveMap=tex;
      g.fillStyle='#edf0f4';g.fillRect(0,0,1600,900);
      g.fillStyle=ink;g.fillRect(0,0,1600,68);
      text('APS',32,48,40,'white',800);
      text(expand>.5?'VERTEX BD     /     3RD FLOOR':job?'BUILD PLAN     /     SIGNED PROPOSAL':'TAKEOFF     /     WALL PANEL PROPOSAL',161,45,29,'white');
      if(job)text('APS 2656',1380,47,34,'white',800);
      const a=share*(1-expand);
      // Only Design expands the sheet. Bid slides the page over its right margin.
      const x=lerp(25,244,expand),y=lerp(133,86,expand),w=lerp(985,1176,expand);
      // Swap captions with the workspace title. Blending the two sheets
      // double-prints BID PLAN and BUILD PLAN during the signature.
      g.drawImage(job?O.planBuildCanvas:O.plan,x,y,w,w*2/3);
      g.globalAlpha=1-seg(sold,.25,.6);g.drawImage(O.takeoff.canvas,x,y,w,w*2/3);g.globalAlpha=1;
      if(a>0){
        const left=lerp(1600,986,a);
        g.fillStyle='rgba(20,30,45,.16)';g.fillRect(left-6,103,520,659);
        g.drawImage(O.prop.canvas,left,94,509,659);
        g.fillStyle=job?kit.red:ink;g.fillRect(left,768,509,85);
        text(job?'SOLD   /   P.O.  APS 2656':'PROPOSAL     /     REVIEW',left+28,824,34,'white',800,453);
      }
      if(expand<1){
        g.globalAlpha=1-expand;
        text(job?'BUILD PLAN   /   3E-1':'BID PLAN    /    WALL TAKEOFF',30,844,32,ink,700);
        text('3RD FLOOR',784,844,31,muted);g.globalAlpha=1;
      }
      tex.needsUpdate=true;
    };
  },

  mini(){
    // the computer's picture is ONE live 3D scene from start to end: building-frame stood on its own plan sheet (the same
    // drawing that flew in), rendered into a texture on the monitor. The plan is seen square from above, the walls rise
    // out of it, 3E-1 is picked and pulled out toward the viewer while the rest sinks away; it rests on that 3D wall.
    const ms = new T.Scene(); ms.background = new T.Color('#fbfbfc'); ms.environment = scene.environment;
    ms.add(new T.HemisphereLight(0xffffff, 0xb9bdc5, 1.05)); const dl = new T.DirectionalLight(0xfff8ee, 2.1); dl.position.set(-500, 1100, 700); ms.add(dl);
    const bf = M['building-frame'](T, kit, {base:'sheet', caption:'BUILD PLAN', po:'APS 2656'}); ms.add(bf.group);
    { const pm = APS3D.plan.map; MTOP.tx = (.5 - (pm.u0 + pm.su/2))*864; MTOP.tz = (.5 - (pm.v0 + pm.sv/2))*576; }     // the sheet's centre
    // 3E-1 (with its tip-up pivot) goes in a group of its own that can be pulled out; everything else, the plan sheet
    // included, goes in one group that can sink away behind it
    const pullG = new T.Group(), restG = new T.Group(), piv = bf.parts.walls['3E-1'].parent;
    bf.group.children.slice().forEach(c=>{ (c === piv ? pullG : restG).add(c); }); bf.group.add(pullG, restG);
    const baseMats = []; bf.parts.base.traverse(o=>{ if(o.material){ o.material = o.material.clone(); baseMats.push(o.material); } });
    const wallMats = new Set(); restG.traverse(o=>{ if(o.material && !baseMats.includes(o.material)) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m=>wallMats.add(m)); });
    const rt = new T.WebGLRenderTarget(1152, 588, {samples:4});
    const cam = new T.PerspectiveCamera(30, 1536/784, 20, 20000);
    O.mini = {scene:ms, bf, rt, cam, live:false, once:false, pose:Object.assign({}, MTOP), pullG, restG, baseMats, wallMats:[...wallMats], dim:-1, bgLin:ms.background.clone()};
    O.scrOver.material.map = rt.texture; O.scrOver.material.needsUpdate = true;
    H3.beforeRender = ()=>{ const m = O.mini; if(!m || !(m.live || m.once)) return; m.once = false; const p = m.pose, az = p.az*PI/180, el = p.el*PI/180;
      m.cam.position.set(p.tx + p.d*Math.sin(az)*Math.cos(el), p.ty + p.d*Math.sin(el), p.tz + p.d*Math.cos(az)*Math.cos(el)); m.cam.up.set(0, 1, 0); m.cam.lookAt(p.tx, p.ty, p.tz);
      const r = H3.renderer; r.setRenderTarget(m.rt); r.render(m.scene, m.cam); r.setRenderTarget(null); };
    miniState(0, 0, 0, MTOP);
  },
  screenA(){
    // the app frame around the live 3D picture (title bar, tool bars); the drawing area itself is the 3D picture
    const c = kit.canvas(1600, 900, (g,w,h)=>{ g.drawImage(O.elevTex.image, 0, 0, w, h);
      g.fillStyle = '#2f3640'; g.fillRect(0,0,w,46); g.fillStyle = '#fff'; g.font = '700 30px "Barlow Condensed","Arial Narrow",Arial'; g.textBaseline = 'middle'; g.fillText('Vertex BD · APS 2656 · 3rd floor', 18, 24);
      g.fillStyle = '#fbfbfc'; g.fillRect(64, 86, w-64, 784);
      g.fillStyle = '#dfe2e6'; g.fillRect(0, h-30, w, 30); g.fillStyle = '#343c49'; g.font = '600 24px Barlow,Arial'; g.fillText('APS 2656   3RD FLOOR   BUILD PLAN   3E-1  2x6  12\'-0" x 8\'-1 1/8"', 80, h-14); });
    O.texA = kit.tex(c); O.texA.anisotropy = 16;
  },
  morph(){
    // The screen is a fixed plane. The lip of the monitor opens out into the real door.
    const g = new T.Group(); g.visible=false; scene.add(g);
    const rim = new T.Mesh(kit.rbox(24.1,14.3,.42,.22,.1),kit.paint('#1d1e22'));
    g.add(rim);
    const scrG = new T.Group(); g.add(scrG);
    const k = 23.5/1600;
    const pChrome = new T.Mesh(new T.PlaneGeometry(23.5, 13.22), new T.MeshStandardMaterial({color:0x000000, emissive:0xffffff, emissiveMap:O.texA, emissiveIntensity:.9, roughness:.35, transparent:true})); pChrome.position.z = .01;
    const pRT = new T.Mesh(new T.PlaneGeometry(1536*k, 784*k), new T.MeshBasicMaterial({map:O.mini.rt.texture, color:new T.Color(.93,.93,.93), transparent:true, depthWrite:false, polygonOffset:true, polygonOffsetFactor:-4})); pRT.position.set(32*k, -28*k, .02); pRT.renderOrder = 3;
    const cs = O.cab.parts.screen, SWH = (O.cab.dims && O.cab.dims.screen) || [23.4, 13.2];
    const pCut = new T.Mesh(new T.PlaneGeometry(SWH[0], SWH[1]), cs.material.clone()); pCut.material.transparent = true; pCut.position.z = .03; pCut.renderOrder = 4;
    pCut.renderOrder=3; pRT.renderOrder=5; pRT.position.z=.048;
      scrG.add(pChrome,pCut,pRT);
      // Preview pane on the real cabinet. Keep the same render texture and aspect ratio.
      const thumb=O.thumb=new T.Mesh(pRT.geometry,pRT.material.clone());
      const x1=(953/1280-.5)*SWH[0], y1=(.5-235/800)*SWH[1];
      const small=8.48/(1536*k);
      thumb.position.set(x1,y1,.055);thumb.scale.setScalar(small);thumb.renderOrder=5;
      cs.add(thumb);
    H3.prepFade(g);
    const cab=O.cab, body=cab.parts.box, posts=cab.parts.posts;
    const head=O.desk.parts.screen.parent;
    const center=cs.getWorldPosition(V3()), local=body.worldToLocal(center.clone());
    const home=body.position.clone();
    const office=O.desk.parts.screen.getWorldPosition(V3());
    const delta=center.clone().sub(office);
    const startTilt=head.rotation.x;
    O.morph={group:g, delta,
      hide(){
        g.visible=false;
        body.scale.setScalar(1); body.rotation.x=0; body.position.copy(home);
        posts.visible=true; cs.visible=true;
      },
      set(u,scr){
        H3.fade(g,1);
        const tilt=startTilt*(1-u), ease=seg(u,.12,.67);
        scrG.position.copy(center); scrG.rotation.x=tilt;
        rim.rotation.x=tilt;
        rim.scale.set(1+.096*u,1+.824*u,1+u*13);
        rim.position.copy(center).add(V3(-.4*u,-.18,-.222*rim.scale.z).applyEuler(rim.rotation));
        rim.visible=ease<1;
        rim.material.color.set('#1d1e22').lerp(new T.Color('#c1c5ca'),u);
        body.scale.set(lerp(.91,1,u),lerp(.54,1,u),lerp(.046,1,u));
        body.rotation.x=tilt;
        body.position.copy(center).sub(cab.group.position).sub(local.clone().multiply(body.scale).applyEuler(body.rotation));
        cab.group.visible=true;
        H3.fade(body,ease); cs.visible=false;
        H3.fade(posts,seg(u,.31,.74));
        cabGrow(seg(u,.41,.92),0);
        pChrome.material.opacity=1-scr;pCut.material.opacity=scr;
        pRT.material.opacity=1;
        pRT.position.set(lerp(32*k,x1,scr),lerp(-28*k,y1,scr),.048);
        pRT.scale.setScalar(lerp(1,small,scr));
      }
    };
  },
  *saw(){
    // Use the installed cabinet (including its leads), but animate it separately.
    // The loose air hose normally draped across the outfeed is put away for the cut.
    // Centre the 12-inch tooth circle over the 5.5-inch stock. The bottom
    // corners are 5.88 inches from the arbor at full travel.
    const s = yield* H3.shop('saw-line',{screen:'cutlist', wall:false, boxes:false, outlets:false, freestanding:true,
      floor:false, lumber:false, coil:false, merge:false, slide:-.86, arborHeight:5.2});
    s.group.position.copy(L.saw);
    const c = s.cabinet;
    c.group.updateWorldMatrix(true,false);
    c.group.matrixWorld.decompose(c.group.position,c.group.quaternion,c.group.scale);
    c.group.removeFromParent();
    // Register the roller crowns flush with the bed for a level cut.
    for(const table of [s.table,s.outfeed])table.parts.rollers.position.y-=.03;
    const pusher = s.table.parts.pusher;
    const tip = t=>{
      s.animate(t);
      s.group.updateMatrixWorld(true);
      return new T.Box3().setFromObject(pusher,true).max.x;
    };
    const x0=tip(0), stroke=tip(1)-x0;
    s.animate(0);
    if(!RAW){
      optimize('saw',s.group);
      const {head,lowerGuard,linkPivot,blade,hose}=s.saw.parts;
      const keep=new Set([pusher,head,lowerGuard,linkPivot,blade,hose]);
      for(const part of [...s.group.children,head,lowerGuard,linkPivot]){
        H3.mergeStatic(part,keep);
        yield;
      }
    }
    scene.add(s.group,c.group);
    O.cab=c;
    H3.prepFade(c.group);
    // The overhead run would project a long, cut-off stripe onto the stage.
    s.parts.duct.traverse(o=>{ if(o.isMesh) o.castShadow=false; });
    s.saw.parts.hose.castShadow=false;
    // Keep the overhead connection seated while the saw rises and sinks.
    // No stagger along the bearing surface. The stock bridges all three
    // sections during the feed, and the offcut spans the left joint.
    H3.prepFade(s.group); O.saw = s;
    O.sawSet = makeSet(s.group,30,[s.parts.infeed,s.parts.saw,s.parts.outfeed,s.parts.shelf,s.parts.duct]);
    const paint=c.drawScreen, map=c.parts.screen.material.map;
    let last=-1;
    c.drawScreen=row=>{
      if(row===last)return;last=row;paint(row);
      const ctx=map.image.getContext('2d');
      ctx.fillStyle=kit.red;ctx.fillRect(15,136,598,43);
      ctx.fillStyle='#fff';ctx.font='700 25px Segoe UI';
      ['3E-1','2x6','144"','2','Plate'].forEach((v,i)=>ctx.fillText(v,[24,144,234,384,464][i],158));
      ctx.fillStyle='#f7f8fa';ctx.fillRect(641,101,624,638);
      ctx.fillStyle='#303843';ctx.font='bold 28px Segoe UI';ctx.fillText('3E-1     /     PANEL ELEVATION',662,125);
      ctx.fillStyle='white';ctx.fillRect(667,142,573,220);
      ctx.fillStyle='#dde1e6';ctx.fillRect(660,391,588,2);
      ctx.fillStyle='#49505b';ctx.font='600 30px Segoe UI';ctx.fillText('NOW CUTTING    /    2x6    PLATE',672,438);
      ctx.fillStyle='#191e27';ctx.font='bold 93px Segoe UI';ctx.fillText('144"',674,532);
      ctx.fillStyle=kit.red;ctx.font='bold 36px Segoe UI';ctx.fillText('3E-1     •     TOP PLATE',674,631);
      ctx.fillStyle='#dfe3e9';ctx.fillRect(674,677,528,14);
      ctx.fillStyle=kit.red;ctx.fillRect(674,677,row===2?254:213,14);
      map.needsUpdate=true;
    };
    c.drawScreen(0);
    // the board fed into the saw, and the stack of 3E-1's pieces on the outfeed
    const zIn = L.saw.z + s.table.dims.fenceFaceZ + 2.75, y = s.dims.deckTop + .75;
    const label = (b, txt)=>{ const l = kit.label(txt, {w:9, h:2.25, align:'left', font:'600 76px "Courier New",monospace', color:'rgba(30,32,40,.84)'}); l.rotation.x = -PI/2; l.position.set(6.2, .762, -b.userData.w/2 + 1.55); b.add(l); return b; };
    const cut = O.cut = {group:new T.Group()}; scene.add(cut.group);
    const stockL = L.saw.x - .2 - x0; O.pushT1 = 144.4/stroke;
    cut.stock = kit.board({size:'2x6', length:stockL}); cut.stock.position.set(x0, y, zIn); cut.group.add(cut.stock); cut.stockX = x0;
    cut.rest = kit.board({size:'2x6', length:stockL - 144.4}); cut.rest.position.set(x0 + 144.4, y, zIn); cut.group.add(cut.rest);
    cut.fresh=label(kit.board({size:'2x6',length:144}),'3E-1  T  144');cut.group.add(cut.fresh);
    cut.freshFrom=V3(L.saw.x+.2,y,zIn);
    cut.stack=new T.Group();cut.group.add(cut.stack);
    const bottom=label(kit.board({size:'2x6',length:144}),'3E-1  B  144');
    bottom.position.set(165-72,.75,36);cut.stack.add(bottom);
    cut.freshTo=V3(165-72,2.25,36);
    cut.pieces=[...cut.stack.children,cut.fresh];
    cut.origins=cut.pieces.map(b=>b===cut.fresh?cut.freshTo:b.position.clone());
    H3.prepFade(cut.group);
  },
  *frame(){
    const f = yield* H3.shop('framing-line',{wall:false, ceiling:false, floor:false, extras:false,
      lumber:false, crane:false, merge:false, release:true, distanceView:true, layout:{wall:97.125-2.25}});
    // The plate centres straddle the roller lanes. Park the tool above the moving panel.
    L.wallTable.y=f.dims.wheelTop+2.75;
    const gantry=f.parts.gantry.userData.model;
    gantry.parts.tool.position.y+=6;
    f.group.position.copy(L.frame);
    if(!RAW){
      optimize('frame', f.group);
      const keep=new Set([f.parts.bridge]);
      for(const part of [...f.group.children,f.parts.bridge]){
        H3.mergeStatic(part,keep);
        yield;
      }
    }
    scene.add(f.group);
    H3.prepFade(f.group); O.frame = f; O.frameSet = makeSet(f.group, 36);
  },
  wall(){
    const w = M['wall-panel'](T, kit, {sheathing:false,redHeader:false}); scene.add(w.group); H3.prepFade(w.group); O.wall = w;
    w.parts.boards.forEach(b=>{ b.userData.home = b.position.clone(); });
    // once it is built the wall no longer changes shape: from Deliver on, a merged copy of it is moved instead (a few draw calls, not 60)
    const wm = w.group.clone(true); wm.traverse(o=>{ delete o.userData.fadeOwn; delete o.userData.fadeList; });
    if(!RAW) H3.mergeStatic(wm); wm.visible = false; scene.add(wm); H3.prepFade(wm); O.wallM = wm;
    O.slots=['bottom plate','top plate'].map(kind=>w.parts.boards.find(b=>b.userData.piece.kind===kind));
    // All four board groups share the same wall coordinates. Complete the
    // opening with the header plies and kings, leaving just field/end studs.
    const {opening,header,studs}=w.parts;
    opening.add(header, ...studs.children.filter(b=>b.userData.piece.kind==='king'));
    H3.prepFade(opening);
    O.wallTable = {p:L.wallTable.clone(), q:new T.Quaternion().setFromEuler(new T.Euler(PI/2, 0, 0))};
  },
  bunk(){
    const b = M['bunk'](T, kit, {layers:4, bunk:2, sheathing:false}); b.group.rotation.y = -PI/2; b.group.position.copy(L.bunk0); scene.add(b.group); optimize('bunk', b.group, ()=>H3.mergeStatic(b.group, new Set([b.parts.layers[2], b.parts.layers[3], b.parts.straps, b.parts.tag].filter(Boolean))));
    if(!RAW) H3.mergeStatic(b.parts.straps);
    H3.prepFade(b.group); O.bunk = b;
    O.bunkHolder = b.parts.layers[2].children[0];
  },
  *fork(){ const f = yield* H3.shop('forklift',{}); scene.add(f.group);
    // measured on the model (facing +Z before it is turned): how far in front of its origin the carriage/mast reach
    // (that face must stop at the bunk) and where the fork tips are
    f.group.updateMatrixWorld(true); const fb = new T.Box3(), tb = new T.Box3(), forks = f.parts.forks;
    const under = (o, root)=>{ for(let p=o; p; p=p.parent) if(p === root) return true; return false; };
    f.group.traverse(o=>{ if(!o.isMesh || under(o, forks)) return; if(under(o, f.parts.carriage) || under(o, f.parts.mast)){ o.geometry.computeBoundingBox(); tb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); fb.union(tb); } });
    const kb = new T.Box3(); forks.traverse(o=>{ if(o.isMesh){ o.geometry.computeBoundingBox(); tb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); kb.union(tb); } });
    // Clear the curved heel before the flat bearing surface starts.
    O.forkFront = Math.max(fb.max.z, kb.min.z + 3.6); O.forkTip = kb.max.z; O.forkHeel = kb.min.z;
    O.FO = 97.125/2 + .15 + .6 + O.forkFront;                // forklift origin to bunk centre when the carriage is 0.6 in off the bunk's face
    f.group.rotation.y = PI/2;
    // The model batches its own static geometry. Its chains, hoses and mast
    // stages must remain independent when the carriage travels.
    H3.prepFade(f.group); O.fork = f; },
  *rig(){
    const roadKit=Object.create(kit);
    roadKit.lathe=(profile,n)=>kit.lathe(profile,Math.min(n||32,24));
    roadKit.cyl=(r,len,axis,n,top)=>kit.cyl(r,len,axis,Math.min(n||24,r<3?10:20),top);
    roadKit.tube=(pts,r,o)=>kit.tube(pts,r,{...o,segments:Math.ceil(o.segments*.6),radial:5});
    const r = yield* M['truck-rig'](T, roadKit, {});
    yield;
    const h = new T.Group(); h.rotation.y = -PI/2; h.add(r.group); scene.add(h);
    h.updateMatrixWorld(true); const p = r.inner.localToWorld(r.deckPoint('lower',226));
    h.position.set(L.XT - p.x, 0, L.bunkZ - p.z); h.userData.p0 = h.position.clone();
    H3.mergeStatic(r.group,new Set(r.parts.wheels));            // retain the wheel groups for travel
    H3.prepFade(h); O.rig = r; O.rigH = h;
    // the real deck surface under the bunk's footprint (ray cast down onto the trailer), not just the nominal deck height
    h.updateMatrixWorld(true); const ray = new T.Raycaster(); let top = -1e9;
    for(const dx of [-40, 0, 40]) for(const dz of [-70, -30, 0, 30, 70]){ ray.set(V3(L.XT + dx, 400, L.bunkZ + dz), V3(0, -1, 0)); const hit = ray.intersectObject(r.group, true)[0]; if(hit) top = Math.max(top, hit.point.y); }
    O.deckY = top > 0 ? top : p.y; O.deckNominal = p.y;
  },
  *site(){
    // Assemble off scene so navigation can interrupt between loads.
    const root=new T.Group();
    const group=parent=>kit.group(parent,0,0,0);
    const paint=hex=>kit.paint(hex,{roughness:.59,metalness:.08});
    const iron=paint('#383e47'),steel=paint('#757e89'),white=paint('#f7f7f5');
    function block(parent,w,h,d,x,y,z,mat,r=0){
      return kit.mesh(r?kit.rbox(w,h,d,r,.16):new T.BoxGeometry(w,h,d),mat,x,y,z,parent);
    }
    const cyl=(p,r,h,axis,x,y,z,m)=>kit.mesh(kit.cyl(r,h,axis,16),m,x,y,z,p);
    const freight=group(root);
    const extra=[];
    // The lower deck has 453 level inches. Leave room for the 156-inch centre package.
    const windowAt=(x,w,h=48.25)=>({x,w,h,header:'2x10',plies:2,jacks:w>50?2:1,sill:2});
    const partition=(id,length,x)=>({id,length,stud:'2x4',
      openings:x==null?[]:[{x,w:38.5,h:82.5,door:true,flat:true}]});
    function load(bunk,z,y,walls){
      const pack=M.bunk(T,kit,{bunk,walls,sheathing:false,staticLoad:true}).group;
      pack.rotation.y=-PI/2;
      H3.mergeStatic(pack);
      freight.add(pack); extra.push({pack,z,y});
    }
    load(1,-151,40,[
      {id:'3E-10',length:140,openings:[windowAt(78,36.25)]},
      partition('3I-1',132,24),
      partition('3I-2',120),
      {id:'3E-11',length:108,openings:[windowAt(18,60.25,36.25)],endStuds:[2,1]}
    ]);
    yield;
    load(3,151,40,[
      {id:'3E-3',length:138,openings:[windowAt(32,72.25,60.25)]},
      {id:'3E-6',length:132,openings:[windowAt(48,48.25)]},
      partition('3I-3',124,68),
      partition('3I-5',118),
      {id:'3E-7',length:114.5,openings:[windowAt(48,36.25)]}
    ]);
    yield;
    load(4,-288,60,[
      {id:'3E-4',length:110,openings:[windowAt(34,36.25)]},
      partition('3I-4',106,52),
      {id:'3E-5',length:102.5,openings:[windowAt(30,36.25)]}
    ]);
    // Only the four falls and lower block enter the shot. Place the load
    // eye inside the forged bend, independent of the block height.
    yield;
    const crane=group(root), loops=group(crane);
    const {group:blockGroup,parts:{hook,falls},units,seat}=M['hup-40-30'](T,kit,{hookOnly:true});
    crane.add(blockGroup);
    H3.mergeStatic(hook);
    H3.mergeStatic(falls);
    falls.traverse(o=>o.castShadow=false);
    for(const z of [-42,42]){
      block(loops,105,4,4,0,-34,z,steel);
      for(const sign of [-1,1]){
        const line=cyl(loops,1,1,'y',0,0,0,iron);
        const v=V3(sign*51,-34,z);line.scale.y=v.length();line.position.copy(v).multiplyScalar(.5);
        line.quaternion.setFromUnitVectors(V3(0,1,0),v.clone().normalize());
        block(loops,2,36,2,sign*51,-52,z,iron);
      }
      block(loops,104,1.25,2.3,0,-69.125,z,iron);
    }
    H3.mergeStatic(loops);
    const sling=group(crane);
    const lines=[-1,1].map(()=>cyl(sling,1.1,1,'y',0,0,0,iron));
    function suspend(x,y,z){
      blockGroup.position.set(x,y+seat,z);
      falls.scale.y=(1500-y-seat)/units;
      loops.position.set(x,y,z);
    }
    function hoist(x,y,z,attached){
      sling.visible=false;
      loops.visible=attached;
      suspend(x,y+72,z);
    }
    function wallHook(eye,tips){
      loops.visible=false;
      suspend(eye.x,eye.y,eye.z);
      sling.visible=!!tips;
      if(!tips)return;
      lines.forEach((line,i)=>{
        const vector=tips[i].clone().sub(eye);
        line.position.copy(eye).addScaledVector(vector,.5);
        line.scale.y=vector.length();
        line.quaternion.setFromUnitVectors(V3(0,1,0),vector.normalize());
      });
    }
    const road=group(root);
    block(road,167,.45,2120,330,.125,-415,paint('#adb2b8'));
    for(const s of [-1,1])for(let j=0;j<21;j++)block(road,2,.1,48,330+s*75,.46,535-98*j,white);
    H3.mergeStatic(road);
    yield;
    const house=M['building-frame'](T,kit,{base:'deck'});
    const dock=group(root),rot=group(dock);rot.add(house.group);house.group.position.y=-47;
    yield;
    const paper=M['job-site'](kit);
    const inv=kit.canvas(1050,1342,g=>{
      g.fillStyle='rgba(29,37,48,.19)';g.fillRect(22,20,1020,1320);
      g.drawImage(paper,0,0);
      g.fillStyle=kit.red;g.fillRect(0,0,1020,13);
    });
    const bill=new T.Mesh(new T.PlaneGeometry(9.17,11.37),new T.MeshBasicMaterial({map:kit.tex(inv),transparent:true,toneMapped:false,depthWrite:false}));
    bill.renderOrder=12;root.add(bill);
    scene.add(root);
    H3.prepFade(root);
    O.site={group:root,extra,freight,crane,hook,loops,road,hoist,wallHook,sling,house,dock,rot,bill};
    O.site.panels=planStacks(O.site);
    // Blend out only the floor shadow as the house becomes a screen drawing.
    const cover=O.site.cover=new T.Mesh(H3.floor.geometry,H3.floor.material.clone());
    Object.assign(cover.material,{transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
    cover.visible=false;cover.renderOrder=-10;root.add(cover);
  }


};
const NEED = [['desk','plan','proposal','office'], ['desk','plan','proposal','office'], ['desk','plan','proposal','mini','screenA'], ['saw','morph'], ['frame','wall'], ['bunk','fork','rig','wall','site'], ['site','wall']];
// Requests can interrupt an idle assembly and need the same model.
// Resume its iterator once, even when two preparation jobs depend on it.
const assembling=new Map();
function* build(n){
  if(O['_'+n]) return;
  let before;
  do {
    before = new Set(scene.children);
    if(!assembling.has(n)) assembling.set(n,BUILD[n]());
    const parts=assembling.get(n);
    if(!parts || parts.next().done) break;
    yield;
    if(O['_'+n])return;
  } while(true);
  assembling.delete(n);
  // anything built ahead of time stays hidden until its step shows it (rest() decides what is seen)
  scene.children.forEach(c=>{ if(!before.has(c) && !c.isLight) H3.fade(c, 0); });
  O['_'+n] = true;
}
function ensure(k){
  if(k===3||k===6) ensure(2);
  for(const n of NEED[k]) for(const _ of build(n)) { /* synchronous rest */ }
}
function ensureAll(){ for(let k=0;k<7;k++) ensure(k); }
const ROOTS = k=>[[O.desk&&O.desk.group], [O.desk&&O.desk.group], [O.desk&&O.desk.group],
  [O.saw&&O.saw.group, O.cab&&O.cab.group, O.cut&&O.cut.group, O.morph&&O.morph.group], [O.frame&&O.frame.group, O.wall&&O.wall.group], [O.bunk&&O.bunk.group, O.fork&&O.fork.group, O.rigH, O.wallM,O.site&&O.site.group], [O.site&&O.site.group,O.wallM]][k] || [];

/* forklift fork blade top (world y) for a lift value, and back */
const forkTop = v=>2.29 + 184.71*v, liftFor = y=>(y - 2.29)/184.71;
const GAP_TOP = 15;                   // underside of the bunk's second wall (top of the 6 in forklift gap), above the bunk's base
function bunkSet(v){
  O.bunk.animate(v);
  // This hidden placeholder defines the seat of the incoming panel.
  const slot=O.bunk.parts.layers[2];
  slot.position.y=0;slot.visible=false;
}
const bunkFrame = ()=>frameOf(O.bunkHolder, [72,0,0]);


/* ---------------- the rest pose of every step ---------------- */
let lastRest = 0;
/* the proposal redraws its whole page on every call: only when the value changes */
function propAnim(v){ if(O.propT !== v){ O.propT = v; O.prop.animate(v); } }
function rest(k){
  lastRest = k;
  if(k > 0) ensure(k - 1); ensure(k);
  const show = (o, on)=>{ if(o) H3.fade(o, on ? 1 : 0); };
  // office: desk, plan, proposal, monitor
  if(O.desk){ const d = O.desk; show(d.group,k<=2||k===6); if(k<=2||k===6){ d.parts.desk.position.y = 0; d.group.position.set(0,0,0); H3.fade(d.parts.desk, 1);
      ['monitor','keyboard','mouse'].forEach(n=>{ H3.fade(d.parts[n], 1); }); d.parts.keyboard.position.y = 29; d.parts.mouse.position.y = 29;
      d.parts.monitor.position.y = d.parts.monitor.userData.y0; d.parts.monitor.scale.set(1,1,1);
      O.scr.emissiveMap = O.texA || O.elevTex; O.scr.emissiveIntensity = .9; O.scr.needsUpdate = true;
      H3.fade(d.parts.screen.parent, 1); if(d.parts.cable) H3.fade(d.parts.cable, 1); } }
  if(O.scrOver){ const on = k === 2 && !!O.mini; O.scrOver.visible = on; O.scrOver.material.opacity = on ? 1 : 0; }
  if(O.mini){ O.mini.live = false; if(k === 2){ miniState(1, .62, 1, MFIN); O.mini.once = true; } }
  if(O.morph)O.morph.hide();
  if(k<2)O.drawOffice(1,1,k);
  if(O.mini&&k===3){miniState(1,.62,1,MFIN);O.mini.once=true;}
  // Return every board to the saw stack before any new traversal.
  if(O.cut)O.cut.pieces.forEach((b,i)=>{b.position.copy(O.cut.origins[i]);b.quaternion.identity();});
  // shop: saw line
  if(O.saw){ const on = k === 3; O.sawSet.show(on ? 1 : 0); show(O.cab.group, on); O.cab.group.position.y=0; O.cab.group.scale.set(1,1,1); O.cab.drawScreen(0); cabGrow(1);
    if(O.saw.saw && O.saw.saw.animate) O.saw.saw.animate(0); O.saw.animate(O.pushT1);
    const c = O.cut; show(c.group, on); c.group.position.set(0,0,0);
    // Panel sinks the remnant with the infeed. Forward Cut starts from Design,
    // so restore the height even when the saw is hidden.
    c.rest.position.y = c.freshFrom.y;
    if(on){ H3.fade(c.stock, 0); H3.fade(c.rest, 1); H3.fade(c.fresh, 1); c.fresh.quaternion.identity(); c.fresh.position.copy(c.freshTo); H3.fade(c.stack, 1); c.stack.position.set(0,0,0); } }
  if(O.frame){ O.frameSet.show(k === 4 ? 1 : 0); O.frame.group.position.copy(L.frame);O.frame.animate(.909); }
  // the wall 3E-1
  if(O.wall){ const w = O.wall; show(w.group, k === 4); show(O.wallM, k >= 5); w.parts.boards.forEach(b=>{ b.position.copy(b.userData.home); H3.fade(b, 1); }); if(w.parts.sheathing){ w.parts.sheathing.position.z = 0; H3.fade(w.parts.sheathing, 1); }
    w.parts.opening.position.x=0;
    w.parts.opening.visible=true;
    if(w.parts.label) H3.fade(w.parts.label, 1); if(k === 4){
      place(w.group,O.wallTable);
      const c=O.cut;
      H3.fade(c.group,1);
      H3.fade(c.stock,0);H3.fade(c.rest,0);H3.fade(c.stack,1);H3.fade(c.fresh,1);
      O.slots.forEach((slot,i)=>{
        H3.fade(slot,0);place(c.pieces[i],frameOf(slot,[0,0,0]));
      });
    } }
  if(O.rig){ const on = k === 5; show(O.rigH, on); O.rigH.position.copy(O.rigH.userData.p0); }
  if(O.bunk && O.rig){ const on = k === 5; show(O.bunk.group, on); O.bunk.group.position.set(L.XT, O.deckY, L.bunkZ); bunkSet(1); }
  if(O.fork){ const on = k === 5; show(O.fork.group, on); O.fork.group.position.set(L.XT - O.FO - 190, 0, L.bunkZ); O.fork.pose({lift:0,roll:0}); }
  if(O.site)siteRest(k);
  Object.assign(H3.cam, CAMS[k]); lightAt(k);
}

/* ---------------- the hand-offs ----------------
   Each returns a list of tracks (times in ms). full = arriving from the step before (2.5 to 4 s, everything overlapping:
   the old equipment leaving, one camera move over the whole hand-off, the job changing from the first frame, the new
   equipment arriving); full = false is "Play it again": only the step's own short action (1.5 to 2.5 s). */
const TR = [];

/* Bid through Design share one monitor. The plan expands into the live model viewport. */
TR[0]=()=>[
  tr(0,2050,u=>O.drawOffice(seg(u,0,.66,E.soft),seg(u,.56,1),0),E.lin),
  cue(40,()=>mark(0)),cue(280,()=>mark(1)),cue(1250,()=>mark(4))
];
TR[1]=()=>{
  // The pen reaches .45 in 900 ms. Shift the plan change, stamp and cues
  // forward together by the 360 ms saved, keeping their original durations.
  const write=900, saved=360, duration=1820-saved;
  return [
    tr(0,duration,u=>{
      const ms=u*duration, sold=(ms+saved)/2800;
      O.drawOffice(1,1,sold,0,ms<write ? .45*ms/write : sold);
    },E.lin),
    cue(820-saved,()=>mark(0)),cue(1360-saved,()=>mark(3))
  ];
};
TR[2]=function(full){
  const m=O.mini;
  let preview=false;
  return [
    tr(0,820,u=>{
      O.drawOffice(1,1,1,u);
      O.scrOver.visible=u>.9;
      O.scrOver.material.opacity=seg(u,.90,1);
      if(O.scrOver.visible && !preview){ miniState(0,0,0,MTOP); m.once=preview=true; }
      if(u===1)O.scr.emissiveMap=O.texA;
    },E.sine),
    tr(820,2400,u=>{
      m.live=true;
      const build=seg(u,0,.46,E.sine),pick=seg(u,.43,.61),pull=seg(u,.57,1,E.sine);
      miniState(build,pick*.62,pull,build<1?ml(MTOP,MTHREE,build):ml(MTHREE,MFIN,pull));
    },E.lin),
    cue(940,()=>mark(2)),cue(2190,()=>mark(3))
  ];
};

/* 4 CUT: the office computer turns into the EasyFrame cabinet where it stands while the picture pulls back to the saw
   line; the pusher feeds the board, the saw cuts it, the piece goes on the stack */
function cabGrow(u, rags){ const p = O.cab && O.cab.parts; if(!p) return; if(rags == null) rags = u;
  [[p.logo, u], [p.stop, u], [p.rags, rags]].forEach(([o, v])=>{ if(o){ o.scale.setScalar(Math.max(.001, v)); o.visible = v > .002; } }); }
TR[3] = function(full){
  const out = [], c = O.cut, cab = O.cab.group, sawM = O.saw.saw, set = O.sawSet, parts = O.saw.parts;
  const close={...CAMS[3],tx:L.saw.x,ty:42,tz:L.saw.z,dist:119,az:-19,el:17};
  const feed = t=>{ O.saw.animate(t*O.pushT1); c.stock.position.x = c.stockX + 144.4*t; };
  let a0;
  if(full){
    const d=O.desk, mon=d.parts.monitor, head=d.parts.screen.parent, mo=O.morph;
    // Translate the complete office and camera by the same vector, once. The real
    // machine is already at final shop height when the view starts to widen.
    const A={...CAMS[2]}, B=close;
    A.tx+=mo.delta.x; A.ty+=mo.delta.y; A.tz+=mo.delta.z;
    const tIn=set.start(parts.infeed,1,1440,1160), tOut=set.start(parts.outfeed,1,1440,1160);
    out.push(
      tr(0,1,()=>{
        d.group.position.copy(mo.delta);
        H3.fade(head,0); if(d.parts.cable)H3.fade(d.parts.cable,0);
        O.scrOver.visible=false;
        H3.fade(c.group,1); H3.fade(c.rest,0); H3.fade(c.fresh,0); H3.fade(c.stock,0); H3.fade(c.stack,0);
        feed(0); O.cab.drawScreen(0);
      }),
      mv(0,680,u=>{
        for(const part of [d.parts.keyboard,d.parts.mouse,d.parts.desk,mon]){
          H3.fade(part,1-u); part.position.y=(part===mon?mon.userData.y0:part===d.parts.desk?0:29)-u*13;
        }
        head.visible=false;
      },E.inOut),
      mv(0,1160,u=>{
        if(u<1)mo.set(seg(u,0,.98),seg(u,.21,.86,E.sine));
        else {mo.hide();H3.fade(cab,1);cabGrow(1,0);}
      },E.lin),
      cue(540,()=>mark(0)),
      tr(940,2080,u=>{
        const pose=camAt(A,B,u);
        pose.tx=lerp(A.tx,B.tx,u*(.3+.7*u));
        Object.assign(H3.cam,pose);
      },E.sine),
      tr(2050,470,u=>cabGrow(1,u),E.out),
      ...set.tracks(1,1440,1160,620),
      mv(tIn,620,u=>riseFade(c.stock,c.freshFrom.y,30,u),E.out),
      mv(tOut,620,u=>{c.stack.position.y=0; H3.fade(c.stack,u);},E.out)
    );
    a0 = 2230;
  } else {
    out.push(tr(0, 1, ()=>{ H3.fade(c.stock, 1); c.stock.position.y = c.freshFrom.y; H3.fade(c.rest, 0); H3.fade(c.fresh, 0); feed(0); O.cab.drawScreen(0); }));
    a0 = 0;
    out.push(camFlow(0,790,CAMS[3],close));
  }
  out.push(
    camFlow(a0+2170,1730,close,CAMS[3]),
    cue(a0, ()=>{ c.fresh.quaternion.identity(); O.cab.drawScreen(0); mark(1); }),
    mv(a0, 700, u=>feed(u), E.inOut),
    mv(a0 + 810, 1640, u=>{ if(sawM && sawM.animate) sawM.animate(seg(u,0,.5,E.sine)-seg(u,.59,1,E.sine)); }, E.lin),
    cue(a0 + 1630, ()=>{ H3.fade(c.stock, 0); H3.fade(c.rest, 1); H3.fade(c.fresh, 1); c.fresh.position.copy(c.freshFrom); O.cab.drawScreen(0); mark(2); }),
    mv(a0+2500,1420,u=>{
      const p=c.fresh.position;
      p.copy(c.freshFrom);
      p.x=lerp(c.freshFrom.x,c.freshTo.x,seg(u,0,.46,E.sine));
      p.z=lerp(c.freshFrom.z,c.freshTo.z,seg(u,.38,.77,E.sine));
      p.y=lerp(c.freshFrom.y,c.freshTo.y,seg(u,.69,1,E.soft));
    },E.lin)
  );
  return out;
};

/* 5 PANEL: seat the plates, feed the built opening along the rollers, then drop the studs. */
TR[4] = function(full){
  const out = [], w = O.wall, c = O.cut, {opening,plates,studs}=w.parts;
  const cap=plates.children.find(b=>b.userData.piece.kind==='very top plate');
  const boards=studs.children.slice().sort((a,b)=>a.userData.piece.x0 - b.userData.piece.x0);
  const drop = (b, u)=>{ b.position.copy(b.userData.home); b.position.z -= (1 - u)*24; H3.fade(b, clamp(u*1.8, 0, 1)); };
  place(w.group,O.wallTable);
  const landings=O.slots.map(slot=>{
    const p=slot.userData.piece,half=V3((p.axis==='x'?p.x1-p.x0:p.y1-p.y0)/2,0,0);
    return {half,target:frameOf(slot,half.toArray())};
  });
  const startWall = ()=>{
    H3.fade(w.group,1);
    O.slots.forEach(slot=>H3.fade(slot,0));
    H3.fade(opening,0);
    drop(cap,0);
    boards.forEach(b=>drop(b,0));
    H3.fade(w.parts.label,0);
  };
  const a0=2120;
  const infeed={...CAMS[4],tx:110,dist:288};
  out.push(camFlow(0,a0,full?CAMS[3]:CAMS[4],infeed),
    camFlow(a0,1510,infeed,CAMS[4]));
  if(full){
    const tIn = O.sawSet.start(O.saw.parts.infeed, -1, 0, 500);
    out.push(
      tr(0, 1, ()=>{ O.frameSet.show(0); startWall(); }),
      ...O.sawSet.tracks(-1, 0, 500, 600),
      mv(0, 600, u=>{ riseFade(O.cab.group, 0, 30, 1 - u); }, E.in2),
      mv(tIn, 600, u=>riseFade(c.rest, c.freshFrom.y, 30, 1 - u), E.in2),
      ...O.frameSet.tracks(1, 1100, 560, 540),

      cue(650, ()=>mark(0))
    );
  } else {
    out.push(tr(0,1,startWall),cue(0,()=>mark(0)));
  }
  // Lift as a pair, separate across the table, then seat on edge.
  out.push(mv(0,a0,u=>{
    c.pieces.forEach((b,i)=>{
      const {half,target}=landings[i],from=c.origins[i];
      const turn=seg(u,.42,.78,E.sine);
      const q=b.quaternion.identity().slerp(target.q,turn);
      const p=b.position.copy(from).add(half).lerp(target.p,seg(u,.22,.81,E.sine));
      // On replay the framing bed is already solid. Bring the pair in
      // above its rollers, never up through the bed from the floor.
      const h=lerp(full?from.y:45+i*6,53+i*9,seg(u,0,.32,E.sine));
      p.y=lerp(h,target.p.y,seg(u,.70,1,E.sine));
      p.sub(half.clone().applyQuaternion(q));
    });
  },E.lin));
  // Stage just short of the plate ends. Local X runs down the line and
  // local Z controls elevation, so the opening stays on the roller tops.
  const feed=118, roll=2200, seated=roll+1070;
  out.push(mv(1840,360,u=>drop(cap,u),E.sine),
    mv(2050,260,u=>H3.fade(opening,u),E.sine),
    mv(roll,seated-roll,u=>{ opening.position.x=-feed*(1-u); },E.sine));
  const span=610;
  boards.forEach((b,i)=>out.push(mv(seated+i/(boards.length-1)*span,350,u=>drop(b,u),E.sine)));
  out.push(tr(seated+span+260,230,u=>H3.fade(w.parts.label,u),E.lin));
  return out;
};

/* Loading bay, moving truck and job-site unloading. */
const yardCam={tx:242,ty:60,tz:10,dist:464,az:-28,el:24};
const truckCam={tx:330,ty:82,tz:-640,dist:460,az:-40,el:28};
const homeLot=V3(-235,47,-670);
const lotCam={tx:homeLot.x,ty:47,tz:homeLot.z,dist:740,az:-24,el:32};
const haul=650, stopZ=L.bunkZ-haul, hoistTime=2880, touchdown=.74, unloadTime=hoistTime;
function loads(){
  const [a,b,c]=O.site.extra;
  return [{pack:O.bunk.group,z:0,y:O.deckY},c,a,b];
}
function moveTruck(travel){
  O.rigH.position.copy(O.rigH.userData.p0);O.rigH.position.z-=travel;
  O.rig.spin(-travel/20);
}
function deckReady(s){
  H3.fade(s.dock,1);s.house.animate(0);
  s.dock.position.copy(homeLot);s.dock.scale.setScalar(1);
  s.dock.quaternion.identity();s.rot.quaternion.identity();s.house.group.position.y=-47;
  s.house.parts.base.visible=true;
}
// One descent across truck arrival and attachment, with no midair stop.
const hookDrop=t=>lerp(530,O.deckY,seg(t,0,740+.14*hoistTime,E.sine));
function setCargo(t){
  const s=O.site;
  const job=loads()[0],u=t/hoistTime;
  const lift=seg(u,.14,.29,E.sine),across=seg(u,.29,.56,E.sine),lower=seg(u,.56,touchdown,E.sine);
  const y=lerp(lerp(job.y,150,lift),s.house.dims.deck,lower);
  const p=job.pack.position.set(lerp(L.XT,homeLot.x-176,across),y,lerp(stopZ,homeLot.z+58,across));
  s.crane.visible=u<1;
  s.hoist(p.x,u<.14?hookDrop(t+740):lerp(y,530,seg(u,.75,1,E.sine)),p.z,u>=.14&&u<.75);
  place(O.wallM,bunkFrame());
}
// A stack is an ordered list of actual house panels, top first. Their pivots
// stay in house coordinates through lift, rotation, seating and the monitor zoom.
function planStacks(s){
  const plan=APS3D.plan,house=s.house;
  const rows=[['E9','E1','E10','E11'],['E8','I6','I2','I1'],['E7','E2','I3','I5'],['E6','E5','E4','E3','I4']];
  const picks=rows.flatMap((row,i)=>row.map((id,j)=>{
    const g=house.parts.walls[id.replace(/([EI])/,'3$1-')],pv=g.parent,p=g.userData.panel;
    const pl=plan.place(p),len=plan.len(p),height=plan.height,D=plan.depth(p);
    const base=pv.position.clone(),axis=pv.userData.axis;
    const centre=V3(pl.x,house.dims.deck+height/2,pl.z).addScaledVector(axis,len/2);
    const offset=centre.clone().sub(base);
    const flat=new T.Quaternion();
    // Local Y runs across a bunk. Local X points along the trailer.
    flat.setFromAxisAngle(V3(0,1,0),Math.abs(axis.x)>.5?PI/2:0).premultiply(new T.Quaternion().setFromAxisAngle(V3(0,0,1),PI/2));
    const below=row.slice(j+1).reduce((h,id)=>h+(id[0]==='I'?3.5:5.5),0);
    const start=V3(-176+i*117,house.dims.deck+below+D/2,58);
    const scale=V3(1,1,1);
    scale[Math.abs(axis.x)>.5?'x':'z']=[148,106,136,136][i]/len;
    return {g,pv,base,centre,offset,flat,start,scale,i,j,axis,len,height};
  }));
  // Take the top panel of each stack in turn. Clear both centre stacks before placing the crossing partitions.
  picks.sort((a,b)=>a.j-b.j || (a.j===1?b.i-a.i:a.i-b.i));
  let clock=260;
  for(const [n,p] of picks.entries()){
    p.delay=clock;
    // Show one complete pick at a readable pace before the time-lapse.
    p.duration=n===0?1350:110;
    clock+=p.duration+(n===0?95:30);
  }
  return picks;
}
function raiseWalls(s,t){
  for(const a of s.panels){
    const {g,pv,base,centre,offset,flat,start,scale,delay}=a;
    const u=(t-delay)/a.duration;
    g.visible=true;
    if(u>=1){pv.position.copy(base);pv.quaternion.identity();pv.scale.setScalar(1);continue;}
    const r=seg(u,.09,.55,E.sine),travel=seg(u,.31,.77,E.sine);
    pv.quaternion.copy(flat).slerp(identityQ,r);
    pv.scale.copy(scale).lerp(unitScale,r);
    pv.position.copy(start).lerp(centre,travel);
    const high=163;
    pv.position.y=lerp(lerp(start.y,high,seg(u,0,.39,E.sine)),centre.y,seg(u,.76,1,E.sine));
    pv.position.sub(offset.clone().multiply(pv.scale).applyQuaternion(pv.quaternion));
  }
}
// All panel pivots are expressed in deck coordinates until the monitor transition.
function wallPick(a){
  const {pv,offset,axis,height,len}=a;
  const centre=offset.clone().add(V3(0,height/2-1,0)).multiply(pv.scale)
    .applyQuaternion(pv.quaternion).add(pv.position).add(V3(homeLot.x,0,homeLot.z));
  const reach=axis.clone().multiplyScalar(len*.28).multiply(pv.scale).applyQuaternion(pv.quaternion);
  const tips=[centre.clone().sub(reach),centre.clone().add(reach)];
  // Keep the sling above both attachments as the frame rotates off the stack.
  const eye=centre.clone().add(V3(0,33+Math.abs(reach.y),0));
  return {eye,tips};
}
function erect(s,t){
  raiseWalls(s,t);
  const picks=s.panels;
  const next=picks.findIndex(a=>t<a.delay);
  const current=picks[next<0?picks.length-1:next-1];
  const target=picks[next];
  s.crane.visible=t>0;
  if(!current){
    const eye=wallPick(target).eye;
    eye.y=lerp(470,eye.y,seg(t,0,target.delay,E.sine));
    s.wallHook(eye);return;
  }
  const {eye,tips}=wallPick(current),end=current.delay+current.duration;
  if(t<=end){s.wallHook(eye,tips);return;}
  if(target){
    const u=seg(t,end,target.delay,E.sine);
    eye.lerp(wallPick(target).eye,u);eye.y+=Math.sin(PI*u)*89;
  }else{
    eye.y=lerp(eye.y,470,seg(t,end,end+220,E.sine));
    s.crane.visible=t<end+220;
  }
  s.wallHook(eye);
}
const identityQ=new T.Quaternion(),unitScale=V3(1,1,1);
function unpack(s,u){
  // The remaining loads dissolve on the truck and appear at their final deck coordinates.
  // No flight path or extra hook cycles.
  for(const o of [O.wallM,O.bunk.group,s.freight])H3.fade(o,1-u);
  raiseWalls(s,0);
  for(const a of s.panels)H3.fade(a.g,u);
}
function resetPanels(s){
  for(const a of s.panels){
    a.pv.position.copy(a.base);a.pv.scale.setScalar(1);a.pv.quaternion.identity();
  }
}
function onScreen(u){
  // Keep the house in the same camera-relative orientation throughout the move.
  // Scale with camera distance so the change of scene units never changes its apparent size.
  const {dock,rot,bill}=O.site, a=CAMS[6], head=O.desk.parts.screen;
  const move=seg(u,0,.68,E.sine),view=camAt(lotCam,a,move);
  Object.assign(H3.cam,view);
  const orientation=c=>new T.Quaternion().setFromEuler(new T.Euler(-c.el*PI/180,c.az*PI/180,0,'YXZ'));
  const face=head.getWorldQuaternion(new T.Quaternion());
  const align=seg(u,.40,.76,E.sine);
  dock.quaternion.copy(orientation(view)).slerp(face,align);
  rot.quaternion.copy(orientation(lotCam).invert());
  const k=view.dist*lerp(1/lotCam.dist,.021/a.dist,u);
  const depth=lerp(1,.004,seg(u,.08,.73,E.sine));
  dock.scale.set(k,k,k*depth);
  const screen=head.getWorldPosition(V3()).sub(V3(a.tx,a.ty,a.tz));
  screen.add(V3(-.68*u,0,.078*u).applyQuaternion(face));
  dock.position.set(view.tx,view.ty,view.tz).addScaledVector(screen,move);
  bill.quaternion.copy(face);
  const cover=O.site.cover;
  cover.material.color.copy(H3.floor.material.color);
  cover.material.opacity=seg(u,0,.17,E.sine)*(1-seg(u,.71,1,E.sine));
  cover.visible=cover.material.opacity>.001;
  H3.light(view.tx,view.ty,view.tz,view.dist*.78);
}
function invoiceAt(u){
  const s=O.site;
  // The drawing stays centred until the paper starts moving over it.
  const screen=O.desk.parts.screen;
  if(s.dock.scale.z<.001){
    s.dock.position.copy(screen.getWorldPosition(V3())).add(V3(-.68-2.45*u,0,.078).applyQuaternion(s.dock.quaternion));
  }
  s.bill.visible=u>.001;
  if(!s.bill.visible)return;
  const h=11.37*u;
  s.bill.position.copy(O.desk.parts.screen.getWorldPosition(V3())).add(V3(6.14,-5.83+h/2,.17).applyQuaternion(s.dock.quaternion));
  s.bill.scale.y=u;
  const tex=s.bill.material.map;tex.repeat.y=u;tex.offset.y=1-u;
}
function siteRest(k){
  const s=O.site;
  s.cover.visible=false;resetPanels(s);H3.fade(s.group,k>=5?1:0);
  if(k<5)return;
  s.dock.visible=k===6;s.bill.visible=false;
  s.road.visible=s.crane.visible=s.freight.visible=k===5;
  if(k===5){
    O.fork.group.visible=false;
    moveTruck(haul);setCargo(unloadTime);
    deckReady(s);unpack(s,1);
  }else{
    O.wallM.visible=false;
    s.house.animate(1);onScreen(1);invoiceAt(1);
  }
}
function driveAndUnload(out,start,full){
  const s=O.site;
  out.push(
    tr(0,1,()=>{
      resetPanels(s);H3.fade(s.group,1);deckReady(s);H3.fade(s.dock,0);s.bill.visible=s.crane.visible=s.road.visible=false;
      H3.fade(s.freight,full?0:1);
      moveTruck(0);
      for(const j of s.extra)j.pack.position.set(L.XT,j.y,L.bunkZ+j.z);
      if(!full){
        H3.fade(O.bunk.group,1);H3.fade(O.wallM,1);H3.fade(O.fork.group,1);O.bunk.group.position.set(L.bunk0.x,0,L.bunkZ);
        Object.assign(H3.cam,yardCam);
      }
    }),
    mv(full?rollTime+650:0,full?850:1,u=>{
      for(const j of s.extra)j.pack.position.y=j.y-(full?40*(1-E.sine(u)):0);
      H3.fade(s.freight,full?E.sine(u):1);
    },E.lin),
    tr(start,355,u=>H3.fade(O.fork.group,1-u)),
    tr(start+37,411,u=>H3.fade(s.road,u)),
    tr(start+748,916,u=>H3.fade(s.dock,u)),
    mv(start,1870,u=>{
      if(!u)return;
      const drive=E.sine(u),travel=haul*drive;
      moveTruck(travel);
      for(const j of loads())j.pack.position.set(L.XT,j.y,L.bunkZ+j.z-travel);
      place(O.wallM,bunkFrame());
      const view=camAt(yardCam,truckCam,drive);
      view.az-=Math.sin(PI*drive)*13;view.el+=Math.sin(PI*drive)*4;
      Object.assign(H3.cam,view);H3.light(0,55,view.tz,780);
    },E.lin),
    cue(start+60,()=>mark(1)),
    mv(start+1870,740,u=>{
      if(!u)return;
      s.crane.visible=true;
      s.hoist(L.XT,hookDrop(740*u),stopZ+loads()[0].z,false);
    },E.lin),
    // Follow the load across the site, widening as it clears the trailer.
    tr(start+1870,740+unloadTime,v=>{
      const u=(v*(740+unloadTime)-740)/unloadTime;
      const across=seg(u,.26,.61,E.sine);
      const pickup=seg(u,-740/unloadTime,.12,E.sine);
      const close={...truckCam,dist:265,az:-23,el:18,ty:O.deckY+58};
      const view=camAt(camAt(truckCam,close,pickup),CAMS[5],across);
      view.ty+=110*seg(u,.14,.30,E.sine)*(1-seg(u,.49,.80,E.sine));
      view.dist+=224*seg(u,.20,.39,E.sine)*(1-seg(u,.48,.90,E.sine));
      Object.assign(H3.cam,view);
    },E.lin),
    mv(start+2610,unloadTime,u=>{if(u)setCargo(u*unloadTime);},E.lin),
    mv(start+2610+hoistTime*touchdown,390,u=>{if(u)unpack(s,u);},E.sine),
    cue(start+2610+hoistTime*touchdown,()=>mark(2))
  );
}

/* Deliver starts with the existing loading pass. */

const rollTime=1230;
TR[5] = function(full){
  const out = [], b = O.bunk, fk = O.fork, w = {group:O.wallM}, XT = L.XT, X0 = L.bunk0.x, Z = L.bunkZ, DY = O.deckY;
  const FO = O.FO, fx0 = X0 - FO;                              // forklift x with its carriage at the bunk's face, forks in the gap
  const clear = O.forkTip - O.forkFront + 2;                    // how far it backs off before the forks are out of the bunk
  const L0 = liftFor(9 + 1.4 + 1.75), L1 = liftFor(GAP_TOP + DY + 6), L2 = liftFor(GAP_TOP + DY), L3 = L2 - .014;
  // the forklift's whole path as one function of time (ms): approach (forks low, in the gap), lift, drive, lower, back out
  const path = (t, P)=>{
    let x = lerp(P.xStart, fx0, seg(t, P.in0, P.in1, E.sine));
    x = lerp(x, XT - FO, seg(t, P.dr0, P.dr1, E.inOut));
    x = lerp(x, XT - FO - 190, seg(t, P.bk0, P.bk1, E.inOut));
    let l = lerp(L0, L1, seg(t, P.up0, P.up1, E.inOut));
    l = lerp(l, L2, seg(t, P.dn0, P.dn1, E.inOut)); l = lerp(l, L3, seg(t, P.dn1, P.dn1 + 120, E.inOut));
    if(t > P.bk0){ const back = (XT - FO) - x; l = lerp(L3, 0, clamp((back - clear)/30, 0, 1)); }     // forks come straight out, then down
    const onTrailer = t >= P.dn1;
    if(onTrailer) b.group.position.set(XT, DY, Z);
    fk.group.position.set(x, 0, Z); fk.pose({lift:l,roll:(x-XT+FO+190)/14.5});
    if(!onTrailer && t >= P.up0){ const y = forkTop(l) - GAP_TOP; b.group.position.set(x + FO, Math.max(0, y), Z); }
  };
  if(full){
    const P = {xStart:fx0 - 170, in0:1000, in1:1800, up0:1750, up1:2150, dr0:2050, dr1:3050, dn0:2900, dn1:3250, bk0:3300, bk1:4000};
    out.push(
      tr(0, 1, ()=>{ b.group.position.set(X0, 0, Z); bunkSet(.235); H3.fade(b.group, 0); H3.fade(fk.group, 0); H3.fade(O.rigH, 0); place(w.group, O.wallTable); H3.fade(O.cut.group,0); H3.fade(O.wall.group, 0); H3.fade(w.group, 1); }),
      tr(0,4000,u=>{
        const view=camAt(CAMS[4],yardCam,E.sine(u));
        view.dist=camAt(CAMS[4],yardCam,E.sine(u*(1.65-.65*u))).dist;
        Object.assign(H3.cam,view);
      },E.lin),
      ...O.frameSet.tracks(-1, 0, 300, 420),
      mv(650, 850, u=>riseFade(O.rigH, 0, 40, u), E.sine),
      mv(0, 4000, u=>{ const t = u*4000;
        // the bunk comes up where the framing line was, as the framing line sinks away
        const r = seg(t, 650, 1200, E.out); if(t < P.up0){ b.group.position.set(X0, -(1 - r)*20, Z); } H3.fade(b.group, r);
        H3.fade(fk.group, seg(t, P.in0, P.in0 + 450, E.out));
        path(t, P);
        // the wall goes from the table into its slot in the bunk, then rides with it; the top wall, straps and tag follow
        bunkSet(1);
        const bp=b.parts,top=bp.layers[3];
        const cover=seg(t,1290,1680,E.sine);
        top.position.y=(1-cover)*21;
        H3.fade(top,seg(t,1290,1480,E.sine));
        H3.fade(bp.straps,seg(t,1640,1810,E.sine));
        H3.fade(bp.tag,seg(t,1730,1900,E.sine));
        const bf=bunkFrame();
        // Rotate about the wall centre, clear the rollers and settle onto a fixed layer.
        const turn=seg(t,0,1110,E.sine);
        const q=w.group.quaternion.copy(O.wallTable.q).slerp(bf.q,turn);
        const centre=V3(0,97.125/2,0);
        const p=w.group.position.copy(O.wallTable.p).add(centre.clone().applyQuaternion(O.wallTable.q));
        const end=bf.p.clone().add(centre.clone().applyQuaternion(bf.q));
        p.lerp(end,seg(t,740,1290,E.sine));
        p.y+=10*Math.sin(PI*seg(t,0,1290,E.sine));
        p.sub(centre.applyQuaternion(q));
      }, E.lin),
      cue(1300, ()=>mark(0))
    );
    // Track the panel from the framing bed to beyond the last outfeed roller.
    // Recenter the moving view on the loading bay as it clears the line.
    for(const track of out.slice(1))track.s+=rollTime;
    O.frame.group.updateMatrixWorld(true);
    const end=new T.Box3().setFromObject(O.frame.parts.outfeed).max.x;
    const run=end+72+14-X0;
    out.push(mv(0,rollTime,u=>{
      const shift=run*seg(u,.15,1,E.sine);
      const travel=run*seg(u,0,1,E.sine);
      O.frame.group.position.x=L.frame.x-shift;
      place(w.group,O.wallTable);w.group.position.x+=travel-shift;
      H3.cam.tx=CAMS[4].tx+travel-shift-28*Math.sin(PI*u)**2;
    },E.lin));
  } else {
    const P = {xStart:fx0, in0:0, in1:1, up0:0, up1:450, dr0:350, dr1:1350, dn0:1250, dn1:1650, bk0:1700, bk1:2300};
    out.push(
      tr(0, 1, ()=>{ b.group.position.set(X0, 0, Z); bunkSet(1); }),
      cue(0, ()=>mark(0)),
      mv(0, 2300, u=>{ path(u*2300, P); place(w.group, bunkFrame()); }, E.lin)
    );
  }
  driveAndUnload(out,full?4000+rollTime:2300,full);
  // Scale all tracks together to preserve contact, handoffs and touchdown cues.
  const rate=1.15;
  for(const track of out){track.s/=rate;track.d/=rate;}
  return out;
};

/* Billing. Erect the delivered panel, assemble the rest, then return the same building to the display. */
TR[6]=function(full){
  const s=O.site,d=O.desk;
  if(!full)return [tr(0,800,u=>invoiceAt(u),E.sine),cue(420,()=>mark(1))];
  const last=s.panels[s.panels.length-1],finish=last.delay+last.duration+220;
  const liftingView={...lotCam,ty:104,dist:745,el:31};
  return [
    tr(0,1,()=>{
      s.dock.visible=true;H3.fade(s.house.group,1);raiseWalls(s,0);
      d.group.position.set(0,0,0);d.parts.desk.position.y=0;
      for(const name of ['desk','keyboard','mouse','monitor','cable']){
        if(d.parts[name])d.parts[name].visible=true;
      }
      d.parts.keyboard.position.y=d.parts.mouse.position.y=29;
      d.parts.monitor.position.y=d.parts.monitor.userData.y0;d.parts.screen.parent.visible=true;
      O.scr.emissiveMap=O.texA;O.scr.needsUpdate=true; O.scr.emissiveIntensity=.9; O.scrOver.visible=false;
    }),
    camFlow(0,1560,CAMS[5],liftingView),
    camFlow(1560,finish+220-1560,liftingView,lotCam),
    mv(0,1160,u=>{moveTruck(haul+920*u*u);H3.fade(O.rigH,1-seg(u,.42,.99));H3.fade(s.road,1-seg(u,.45,1));},E.lin),
    mv(0,finish,u=>erect(s,u*finish),E.lin),
    cue(finish-220,()=>mark(0)),
    mv(finish+220,1050,u=>{
      if(!u)return;
      onScreen(u);
      const a=seg(u,.61,.98,E.sine);
      H3.fade(d.group,a);d.parts.screen.parent.visible=a>.003;
      O.scrOver.visible=false;
    },E.sine),
    tr(finish+1270,780,u=>invoiceAt(u),E.sine),
    cue(finish+1310,()=>mark(1))
  ];
};

/* ---------------- public ---------------- */
let transition;
function clearJump(){
  transition?.cancel();
  transition=null;
}
function crossFade(){
  const gl=H3.renderer.domElement, still=document.createElement('canvas');
  still.width=gl.width; still.height=gl.height;
  still.setAttribute('aria-hidden','true');
  // Capture before yielding because the renderer discards its drawing buffer.
  H3.render();
  still.getContext('2d').drawImage(gl,0,0,still.width,still.height);
  gl.after(still);
  const fade=transition=still.animate({opacity:[1,0]}, {duration:300,easing:'ease-in-out'});
  fade.onfinish=fade.oncancel=()=>{ still.remove(); if(transition===fade)transition=null; };
}
// Bid and Sold animate only the monitor. Their last frame already has
// the final picture, so leave the desk, camera and offstage models alone.
function playStep(k, tracks, done){
  H3.play(tracks, ()=>{
    if(k<=1){ lastRest=k; lightAt(k); }
    else rest(k);
    if(done) done();
  }, k<=3 || k===6);
}
function forward(k, done){ if(lastRest!==k-1) crossFade(); ensure(k); rest(k - 1); lightBoth(k - 1, k); const tracks = TR[k](true); playStep(k, tracks, done); }
function replay(k, done){ if(lastRest!==k || k===5) crossFade(); ensure(k); rest(k); const tracks = TR[k](false); playStep(k, tracks, done); }

function jump(k, done){
  H3.stop(); rest(k); H3.render(true);
  if(done) done();
}

/* triangles and draw calls at a step's rest pose (main pass; shadow pass counted separately) */
function info(k){ rest(k); H3.shadowDirty = false; H3.render(true); const r = H3.renderer.info.render, main = {calls:r.calls, triangles:r.triangles};
  H3.shadowDirty = true; H3.render(true); const all = {calls:r.calls, triangles:r.triangles};
  return {step:k+1, calls:main.calls, triangles:main.triangles, withShadowPass:all}; }

function boot(onMark){ kit = H3.kit; M = APS3D.models; scene = H3.scene; if(onMark) mark = onMark; }

/* Pause between assemblies, uploads and passes after the first picture. */
const ready = {0:true,1:true};
function prewarmStep(k, faded, compileOnly=false){
  const roots = ROOTS(k).filter(Boolean); if(!roots.length) return;
  const r = H3.renderer, saved = [];
  const target=r.getRenderTarget(), shadow=r.shadowMap.needsUpdate;
  if(!O.warmTarget){
    // Three compiles different tone mapping and output conversions for ordinary
    // render textures. Use its display-target path to warm the canvas programs.
    O.warmTarget=new T.WebGLRenderTarget(32,18);
    O.warmTarget.isXRRenderTarget=true;
    O.warmTarget.texture.colorSpace=r.outputColorSpace;
  }
  r.setRenderTarget(O.warmTarget);
  // compile shaders, upload textures and geometry: draw the step's objects once into a tiny off-screen target
  // The desk already warmed the shadow pass. Keep its map valid while idle.
  roots.forEach(o=>o.traverse(x=>{ saved.push([x, x.visible, x.frustumCulled, x.castShadow]); x.visible = true; x.frustumCulled = false; if(x.userData.cs != null) x.castShadow = x.userData.cs; }));
  const all = new Set(); for(let j=0;j<7;j++) ROOTS(j).forEach(o=>o && all.add(o));
  const others = [...all].filter(c=>!roots.includes(c) && c.visible); others.forEach(c=>{ c.visible = false; });     // lights and floor stay as they are
  const mats = new Set(); roots.forEach(o=>o.traverse(x=>{ if(x.material) (Array.isArray(x.material) ? x.material : [x.material]).forEach(m=>mats.add(m)); }));
  const st = [...mats].map(m=>[m, m.transparent, m.opacity]);
  try{ H3.applyCamera(); H3.updateMatrices();
    for(const [m] of st){
      if(faded){ m.transparent=true; m.opacity=.5; }
      else if(m.userData.o0!=null){ m.opacity=m.userData.o0; m.transparent=!!m.userData.t0; }
    }
    if(compileOnly){
      // Compile only these models, using the real scene's lights and fog.
      // The temporary group traverses them without changing their parents.
      const batch=new T.Group();
      batch.children=roots;
      r.compile(batch,H3.camera,H3.scene);
      return;
    }
    r.shadowMap.needsUpdate=false;
    r.render(H3.scene,H3.camera);
  }
  finally{ st.forEach(([m, t, o])=>{ m.transparent = t; m.opacity = o; });
    r.setRenderTarget(target); r.shadowMap.needsUpdate=shadow; others.forEach(c=>{ c.visible = true; }); saved.forEach(([x, v, f, c])=>{ x.visible = v; x.frustumCulled = f; x.castShadow = c; }); }
}
const jobs = new Map();
function* waitForGPU(){
  // Submission can run seconds ahead of software rendering. Poll without
  // blocking input or starting the timeline behind queued GPU work.
  const gl=H3.renderer.getContext();
  if(gl.fenceSync){
    const sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    if(sync){
      gl.flush();
      try{
        while(gl.clientWaitSync(sync,0,0)===gl.TIMEOUT_EXPIRED) yield;
      } finally { gl.deleteSync(sync); }
    }
  }
}
// Three r160 resolves uniforms (and link status) lazily on first draw.
// Some drivers defer that work even after a GPU fence signals. Resolve
// programs one slice at a time, never yielding with scene overrides active.
function* finishPrograms(r, start){
  const programs=r.info.programs.slice(start);
  if(r.extensions.has('KHR_parallel_shader_compile')){
    while(programs.some(p=>!p.isReady())) yield;
  }
  let t=performance.now();
  for(const program of programs){
    program.getUniforms();
    if(performance.now()-t>6){ yield; t=performance.now(); }
  }
}
function* assemble(j){
  // A forward jump poses the previous step too. Panel still uses Cut's
  // boards, and Cut's monitor needs Design. Keep one iterator per step.
  for(let i=Math.max(2,j-1);i<=j;i++){
    if(i===3) for(const n of NEED[2]) if(!O['_'+n]){ yield* build(n); yield; }
    for(const n of NEED[i]) if(!O['_'+n]){ yield* build(n); yield; }
  }
}
function* prepare(j){
  yield* assemble(j);
  // Upload large maps outside the first draw. Never yield with a modified
  // scene, render target or shadow state.
  const maps=new Set();
  for(const root of ROOTS(j)) root?.traverse(o=>{
    for(const m of [o.material].flat()) if(m) for(const t of Object.values(m)){
      if(t?.isTexture && !t.isRenderTargetTexture && t.image?.width>=256) maps.add(t);
    }
  });
  if(j===2) maps.add(O.texA);
  let start=performance.now();
  for(const t of maps){
    H3.renderer.initTexture(t);
    if(performance.now()-start>6){ yield; start=performance.now(); }
  }
  const r=H3.renderer;
  // Design changes the monitor overlay. The desk does not fade until Cut.
  for(const faded of j===2 ? [false] : [false,true]){
    // Keep the transparent draw on the ordinary render path. Compiling it
    // separately changes the shader Three retains for later fades.
    if(!faded){
      const count=r.info.programs.length;
      prewarmStep(j,faded,true);
      yield* finishPrograms(r,count);
    }
    prewarmStep(j,faded);
    // Deliver introduces new transparent programs. Drain the opaque pass
    // before the driver asks for their link status.
    if(j===5 && !faded) yield* waitForGPU();
    yield;
  }
  if(j===2 && lastRest<2){
    for(const dim of [0,.62]){
      miniState(1,dim,0,MTHREE);
      const m=O.mini, target=r.getRenderTarget(), count=r.info.programs.length;
      try{ r.setRenderTarget(m.rt); r.compile(m.scene,m.cam); }
      finally{ r.setRenderTarget(target); }
      yield* finishPrograms(r,count);
      m.once=true;
      H3.beforeRender();
      yield;
    }
    miniState(0,0,0,MTOP);
  }
  // Overlap the next CPU assembly with GPU work, until the current
  // step is ready or a click makes the next assembly unnecessary.
  const next=j<5 && !H3.lite && assemble(j+1);
  for(const _ of waitForGPU()){
    if(next && (!requested || Math.min(requested.k,5)>j)) next.next();
    yield;
  }
  ready[j]=true;
}
// Billing shares Deliver's site and Design's monitor.
function pendingStep(k){
  const last=Math.min(k,5);
  return [last-1,last].find(j=>j>=0 && !ready[j]);
}
function isReady(k){ return pendingStep(k)==null; }
function disposeJobs(){ assembling.clear(); for(const job of jobs.values()) job.return(); jobs.clear(); }
let requested, wake;
function request(k,run){
  requested=null;
  if(isReady(k)){ run(); if(H3.lite) wake?.(); }
  else { requested={k,run}; wake(); }
}
function warm(){
  let timer,ticket;
  function cancel(){ clearTimeout(timer); if(ticket) cancelIdleCallback(ticket); ticket=0; }
  wake=()=>{ cancel(); timer=setTimeout(next,0); };
  function next(deadline){
    ticket=0;
    if(H3.isPlaying()){ timer=setTimeout(next,60); return; }
    const k=requested ? pendingStep(requested.k) : [2,3,4,5].find(j=>!ready[j] && (!H3.lite || j<=lastRest+1));
    if(k==null) return;
    if(!requested && deadline && !deadline.didTimeout && deadline.timeRemaining()<5){
      timer=setTimeout(next,30); return;
    }
    if(!jobs.has(k)) jobs.set(k,prepare(k));
    if(jobs.get(k).next().done) jobs.delete(k);
    if(requested && isReady(requested.k)){
      const {run}=requested;
      requested=null;
      run();
    }
    if(requested || !window.requestIdleCallback) timer=setTimeout(next,0);
    else ticket=requestIdleCallback(next,{timeout:600});
  }
  timer=setTimeout(next,250);
  return ()=>{ cancel(); requested=null; };
}
window.H3S = {clearJump, boot, rest, forward, replay, jump, ensure, ensureAll, info, warm, disposeJobs, isReady, request, CAMS, L, O, setMark:f=>{ mark = f; }};
})();

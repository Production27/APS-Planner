/* home-3d/stage.js : the engine for the TeamSync Home 3D mockup.
   One WebGL canvas, one scene graph. Renders ON DEMAND only: a requestAnimationFrame loop runs only while a hand-off
   is playing and stops the moment it ends. Motion is tweened from script (own timeline + easing), never with CSS.

   window.H3 = {
     init(canvas)              renderer, scene, camera, light rig, floor, env map (colours read from CSS tokens)
     css(name, fallback)       read a CSS custom property
     cam                       {tx,ty,tz, dist, az, el}   camera pose (target, distance, azimuth / elevation in degrees)
     light(cx,cy,cz,R)         where the key light's shadow box sits (only changes between steps: shadows stay valid)
     shift                     0..0.5 how far right of centre the camera target sits (guidance lives on the left)
     render(rest)              draw one frame now (rest = the final still frame: full pixel ratio)
     requestRender()           draw on the next animation frame (once)
     play(tracks, done)        run a timeline; tracks = [{s, d, f(u), e, mv}] (ms); mv = it moves shadow casters
     finishNow()               snap a running hand-off to its end pose (a click during a hand-off)
     tr(s,d,f,e) / mv(s,d,f,e) / cue(s,fn)   a track / a track that moves shadow casters / a one-shot cue
     fade(obj, a)              fade a group: opacity a (0..1), hidden at 0 (materials are cloned once per mesh)
     prewarm(objs)             compile shaders and upload textures for objects before they are first shown
     ease, stats, playLog      easing functions, counters, per-hand-off timing (frames, longest frame) for the checks
   } */
(function(){
'use strict';
const T = window.THREE;
const H3 = window.H3 = window.H3 || {};
H3.css = (n, fb)=>{ const v = getComputedStyle(homeRoot).getPropertyValue(n).trim(); return v || fb; };
const clamp = (x, a, b)=>x < a ? a : x > b ? b : x;
H3.clamp = clamp; H3.lerp = (a, b, t)=>a + (b - a)*t;
H3.ease = {
  lin: t=>t,
  inOut: t=>t < .5 ? 4*t*t*t : 1 - Math.pow(-2*t + 2, 3)/2,          // cubic in-out
  sine: t=>-(Math.cos(Math.PI*t) - 1)/2,                               // gentle in-out (the camera)
  out: t=>1 - Math.pow(1 - t, 3),
  in: t=>t*t*t,
  in2: t=>t*t,
  soft: t=>t*t*(3 - 2*t)
};
H3.stats = {frames:0, lastCalls:0, lastTris:0, shadowUpdates:0};
H3.playLog = [];
H3.cam = {tx:0, ty:30, tz:0, dist:100, az:0, el:30};
H3.shift = .15;
// A phone: smaller drawings and shadows, and only the next step is built ahead.
H3.lite = Math.min(screen.width, screen.height) <= 500;
const DPR = ()=>window.devicePixelRatio || 1;
const PR_REST = ()=>Math.min(DPR(), 2), PR_ANIM = ()=>Math.min(DPR(),1.5,Math.sqrt(1050000/Math.max(1,H3.size.w*H3.size.h)))*(playing?.slow ? .74 : 1);

H3.init = function(canvas, renderer){
  const kit = H3.kit = APS3D.createKit(T);
  const r = H3.renderer = renderer || kit.setupRenderer(canvas, {exposure:1.02});
  r.info.autoReset = false;
  r.setPixelRatio(PR_REST());
  r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = true;
  const scene = H3.scene = new T.Scene();
  scene.matrixWorldAutoUpdate = false;            // only the visible groups get their matrices updated (see render)
  scene.environment = kit.envMap(r);
  H3.camera = new T.PerspectiveCamera(30, 2, 2, 20000);
  H3.rig = kit.lightRig(scene, {center:new T.Vector3(0,30,0), radius:60});
  H3.rig.key.shadow.mapSize.setScalar(H3.lite ? 1024 : 2048);
  // one floor for every step: plain light grey, fading into the page colour at a distance (fog)
  H3.floor = new T.Mesh(new T.PlaneGeometry(60000, 60000).rotateX(-Math.PI/2), new T.MeshStandardMaterial({color:'#d9dbdf', roughness:.94, metalness:0}));
  H3.floor.receiveShadow = true; scene.add(H3.floor);
  scene.fog = new T.Fog(0xffffff, 1000, 5000);
  H3.theme();
  return kit;
};
/* page colours -> scene (called again when the colour scheme changes) */
H3.theme = function(){
  const bg = new T.Color(H3.css('--stage', '#eceef1')), fl = new T.Color(H3.css('--floor', '#dcdee2'));
  H3.scene.background = bg; H3.scene.fog.color.copy(bg); H3.floor.material.color.copy(fl);
  const dark = bg.r + bg.g + bg.b < 1.2;
  H3.rig.hemi.intensity = dark ? .45 : .55;
  H3.requestRender();
};

/* ---------- light: the shadow box only moves between steps, so the shadow map stays valid while the camera moves ---------- */
let lightKey = '';
H3.light = function(cx, cy, cz, R){ const k = [cx,cy,cz,R].map(v=>Math.round(v)).join(','); if(k === lightKey) return; lightKey = k;
  H3.rig.fit(new T.Vector3(cx, cy, cz), R); H3.rig.key.updateMatrixWorld(); H3.rig.key.target.updateMatrixWorld(); H3.shadowDirty = true; };
H3.shadowDirty = true;

/* ---------- camera ---------- */
const D2R = Math.PI/180;
H3.size = {w:1, h:1, pr:1};
H3.resize = function(pr){
  const c = H3.renderer.domElement, w = Math.max(1, c.clientWidth), h = Math.max(1, c.clientHeight);
  if(w === H3.size.w && h === H3.size.h && pr === H3.size.pr) return false;
  H3.size = {w, h, pr}; H3.renderer.setPixelRatio(pr); H3.renderer.setSize(w, h, false); return true;
};
H3.applyCamera = function(w, h, shift){
  w = w || H3.size.w; h = h || H3.size.h; shift = shift == null ? H3.shift : shift;
  const c = H3.cam, cam = H3.camera, asp = w/h;
  // Fit the 2.3:1 composition beside the guide. Leave room below the monitor
  // and preserve the horizontal field of view when the jobs rail opens.
  const k = shift===0 ? Math.max(1,1.53/asp) : Math.max(1,2.3/asp), d = c.dist*k;
  cam.zoom = shift===0 ? 1 : .86;
  const az = c.az*D2R, el = c.el*D2R;
  cam.position.set(c.tx + d*Math.sin(az)*Math.cos(el), c.ty + d*Math.sin(el), c.tz + d*Math.cos(az)*Math.cos(el));
  cam.up.set(0,1,0); cam.lookAt(c.tx, c.ty, c.tz);
  cam.near = Math.max(1, d/60); cam.far = d*30; cam.aspect = asp;
  const a = Math.round(w*(shift||0));             // the target sits right of centre: the guidance is set into the left
  if(a > 0) cam.setViewOffset(w + 2*a, h, 0, 0, w, h); else cam.clearViewOffset();
  cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  H3.scene.fog.near = d*2.2; H3.scene.fog.far = d*7.5;
};
H3.updateMatrices = function(){ for(const c of H3.scene.children) if(c.visible) c.updateMatrixWorld(); };

/* ---------- render on demand ---------- */
let pending = 0;
H3.beforeRender = null;            // hook: render the computer screen's 3D picture first when it is live
H3.render = function(rest){
  cancelAnimationFrame(pending); pending = 0; H3.resize(rest === false ? PR_ANIM() : PR_REST()); H3.applyCamera(); H3.updateMatrices();
  H3.renderer.info.reset();
  if(H3.beforeRender) H3.beforeRender();
  const r = H3.renderer;
  const sh = H3.shadowDirty && !H3.debugNoShadow; if(sh){ r.shadowMap.needsUpdate = true; H3.shadowDirty = false; H3.stats.shadowUpdates++; }
  const t0 = performance.now(); r.render(H3.scene, H3.camera); if(H3.debugFinish) r.getContext().finish(); H3.lastRender = {ms:performance.now() - t0, shadow:sh};
  H3.stats.frames++; H3.stats.lastCalls = r.info.render.calls; H3.stats.lastTris = r.info.render.triangles;
};
H3.requestRender = function(){ if(playing || pending || !H3.renderer) return; pending = requestAnimationFrame(()=>H3.render(true)); };

/* ---------- timeline ---------- */
let playing = null, raf = 0;
H3.tr = (s, d, f, e)=>({s, d:Math.max(1, d), f, e:e || H3.ease.inOut});
H3.mv = (s, d, f, e)=>({s, d:Math.max(1, d), f, e:e || H3.ease.inOut, mv:true});
H3.cue = (s, fn)=>({s, d:1, cue:true, f:u=>{ if(u >= 1 && fn){ const g = fn; fn = null; g(); } }, e:H3.ease.lin});
H3.isPlaying = ()=>!!playing;
function applyAt(p, t){ let moved = false;
  for(const k of p.tracks){ if(t < k.s || k.finished) continue; const u = clamp((t - k.s)/k.d, 0, 1);
    if(k.mv && (u < 1 || !k.doneOnce)){ moved = true; if(u >= 1) k.doneOnce = true; }
    k.f(k.e(u)); if(u===1)k.finished=true; }
  if(moved) H3.shadowDirty = true; }
H3.play = function(tracks, done, keepResolution=false){
  H3.stop();
  tracks = tracks.filter(Boolean).sort((a,b)=>a.s - b.s);
  for(let i = tracks.length - 1; i >= 0; i--) if(!tracks[i].cue) tracks[i].f(0);   // starting values: the earliest track wins
  H3.shadowDirty = true;
  const total = tracks.reduce((m,t)=>Math.max(m, t.s + t.d), 0);
  if(pending){ cancelAnimationFrame(pending); pending = 0; }
  // Avoid reallocating the drawing buffer twice for a monitor-only update.
  const native = keepResolution && H3.size.w*H3.size.h*PR_REST()**2 <= 1500000;
  const p = playing = {tracks, total, done, native, t:0, last:0, lag:0};
  const log = p.log = {frames:0, maxMs:0, sumMs:0, maxGap:0, total, programs0:H3.renderer.info.programs.length}; H3.playLog = [log];
  const frame = (now)=>{
    if(playing !== p) return;
    if(p.last){
      const gap = now - p.last;
      log.maxGap = Math.max(log.maxGap, gap);
      (log.gaps ||= []).push(Math.round(gap));
      // Keep the load, camera and cues together after a missed frame.
      // Recover a short delay gradually. Don't fast-forward through a
      // whole lift after a long pause, or slow down sustained low fps.
      const elapsed = gap + p.lag;
      const advance = p.slow ? Math.min(gap,500) : Math.min(34, elapsed, gap*1.12);
      p.lag = p.slow ? 0 : Math.min(100,elapsed-advance);
      p.t += advance;
    }
    p.last = now;
    // Drop motion resolution once if several frames miss 30 fps. Rest is always full resolution.
    if(!p.slow && log.gaps?.length>=3 && log.gaps.slice(-3).every(ms=>ms>35))p.slow=true;
    const c0 = performance.now();
    applyAt(p, p.t);
    const end = p.t >= p.total;
    if(end){ playing = null; raf = 0; if(p.done) p.done(); H3.render(true); }
    else H3.render(p.native && !p.slow);
    if(!log.frames && H3.clickAt) log.firstFrameMs = performance.now() - H3.clickAt;
    const ms = performance.now() - c0; log.frames++; log.sumMs += ms; if(ms > log.maxMs){ log.maxMs = ms; log.maxAt = Math.round(p.t); } (log.ms = log.ms || []).push(Math.round(ms));
    { const pr = H3.renderer.info.programs; if(log.pc == null) log.pc = log.programs0; if(pr.length > log.pc){ (log.newProg = log.newProg || []).push(Math.round(p.t)+':'+pr.slice(log.pc).map(x=>x.name).join('+')); log.pc = pr.length; } log.programs = pr.length; }
    if(!end) raf = requestAnimationFrame(frame);
  };
  if(H3.manual){ H3.held = p; return; }      // headless checks step the timeline themselves (H3.seek)
  raf = requestAnimationFrame(frame);
};
H3.stop = function(){ cancelAnimationFrame(pending); pending = 0; if(raf) cancelAnimationFrame(raf); raf = 0; playing = null; H3.held = null; };
/* a click during a hand-off: jump to its end pose at once (no frame is drawn here; the next step starts from it) */
H3.finishNow = function(){ const p = playing; if(!p) return; H3.stop(); applyAt(p, p.total); if(p.done) p.done(); };
/* for the headless checks only: H3.manual = true, then H3.seek(ms) poses and renders a hand-off at a time; seek past the end finishes it */
H3.seek = function(t){ const p = H3.held; if(!p) return false; applyAt(p, t);
  if(t >= p.total){ playing = null; H3.held = null; if(p.done) p.done(); H3.render(true); return false; } H3.render(p.native); return true; };
H3.total = ()=>H3.held ? H3.held.total : 0;

/* ---------- fading ---------- */
const fades=new WeakMap();
function fadeList(obj){
  if(fades.has(obj))return fades.get(obj);
  const mats = [], meshes = [];
  obj.traverse(o=>{
    if(!(o.isMesh || o.isInstancedMesh || o.isLine || o.isPoints)) return;
    if(!o.userData.fadeOwn){ const one = m=>{ const n = m.clone(); n.userData.o0 = m.opacity; n.userData.t0 = m.transparent; return n; };
      o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material); o.userData.fadeOwn = true; o.userData.cs = o.castShadow; }
    (Array.isArray(o.material) ? o.material : [o.material]).forEach(m=>mats.push(m)); meshes.push(o); });
  const list={mats,meshes};fades.set(obj,list);return list;
}
H3.prepFade = fadeList;
H3.fade = function(obj, a){
  if(!obj) return; a = clamp(a, 0, 1);
  const L = fadeList(obj), was = obj.visible;
  obj.visible = a > .003;
  for(const m of L.mats){ m.opacity = m.userData.o0*a; m.transparent = m.userData.t0 || a < .999; }
  const cast = a > .55; let changed = false;
  for(const o of L.meshes){ const c = !!o.userData.cs && cast; if(o.castShadow !== c){ o.castShadow = c; changed = true; } }
  if(changed || was !== obj.visible) H3.shadowDirty = true;
};

/* ---------- first-use cost: compile shaders and upload textures for objects before they are shown ---------- */
H3.prewarm = function(objs){
  const r = H3.renderer, keep = [];
  objs.forEach(o=>{ if(!o) return; o.traverse(x=>{ keep.push([x, x.visible]); x.visible = true; }); });
  try{
    H3.applyCamera(); H3.updateMatrices();
    r.compile(H3.scene, H3.camera);
    const seen = new Set();
    objs.forEach(o=>o && o.traverse(x=>{ if(!x.material) return; (Array.isArray(x.material) ? x.material : [x.material]).forEach(m=>{
      ['map','emissiveMap','normalMap','roughnessMap','metalnessMap','bumpMap','alphaMap','aoMap'].forEach(k=>{ const t = m[k]; if(t && t.isTexture && !seen.has(t)){ seen.add(t); r.initTexture(t); } }); }); }));
  } finally { keep.forEach(([x, v])=>{ x.visible = v; }); }
};
})();

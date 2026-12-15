/* APS saw line: the EasyFrame system as it stands in the shop (refs/saw-1..3.jpg).
   Assembly of: infeed table + outfeed table (easyframe-table), control cabinet (easyframe-cabinet), the grey
   saw shelf hung between the tables (no leg under it), the miter saw (miter-saw model, if registered), dust duct + flex hose, the
   electrical boxes on strut, a ribbed white wall section and a concrete floor patch.

   opts:
     infeed 252, outfeed 156   table lengths (inches)
     gap 38                    clear space between the tables for the saw shelf
     wall true, floor true, boxes true, duct true, shelf true, saw true, cabinet true, pedal true (yellow two-pedal foot switch)
     lumber true               a 2x6 on the infeed and cut pieces on the outfeed (uses kit.board)
     row                       cut-list row passed to the cabinet
   Origin: floor, under the saw blade line (x=0). Infeed is on -X, outfeed on +X, operator side is +Z.
   Deck top y=36, fence face z=-10, wall face z=-33.

   Dependencies: easyframe-table.js, easyframe-cabinet.js, (optional) miter-saw.js. If they are not registered
   yet (viewer.html loads one file), this file loads them itself and holds the viewer's "ready" flag until they
   are in; a page that loads all the model files first gets a fully built group synchronously.
   parts: infeed, outfeed, cabinet, shelf, saw, duct, hose, boxes, pedal, wall, floor, lumber.  animate(t): pusher travel. */
(function(){
const DEPS = ['easyframe-table','easyframe-cabinet','miter-saw'];
const base = (document.currentScript && document.currentScript.src) ? document.currentScript.src.replace(/[^\/]*$/, '') : 'models/';
let pending = 0; const waiters = [];
DEPS.forEach(n=>{ if(APS3D.models[n]) return; pending++; const s = document.createElement('script'); s.src = base + n + '.js';
  const done = ()=>{ pending--; if(pending===0) waiters.splice(0).forEach(f=>f()); }; s.onload = done; s.onerror = done; document.head.appendChild(s); });
// hold the viewer's ready flag until the dependencies are in (only matters inside viewer.html)
if(pending && window.__v){ const V = window.__v; let r = V.ready; try{ Object.defineProperty(V, 'ready', {configurable:true, get(){ return r && pending===0; }, set(v){ r = v; }}); }catch(e){} }

APS3D.models['saw-line'] = function(T, kit, opts){
  opts = opts || {}; const M = kit.mat, mesh = kit.mesh;
  const LIN = opts.infeed || 252, LOUT = opts.outfeed || 156, TOP = 36, WALLZ = -33, ZFENCE = -10, DX = 18, DZ = WALLZ + 3.6;      // DX,DZ: dust drop on the wall
  let GAP = opts.gap || 45, SO = opts.sawOffset == null ? 14 : opts.sawOffset;
  let XI = -SO, XO = GAP - SO, XS = (XI+XO)/2;      // infeed saw end, outfeed saw end, shelf centre (refined from the saw model's shelf)
  const X0 = XI - LIN, X1 = XO + LOUT;
  const group = new T.Group(), parts = {}; let table = null;
  // invisible proxy so the viewer frames the whole line even before the dependencies have loaded
  const proxy = new T.Mesh(new T.BoxGeometry(X1-X0, 150, 60), new T.MeshBasicMaterial({visible:false})); proxy.position.set((X0+X1)/2, 75, -6); proxy.castShadow = proxy.receiveShadow = false; group.add(proxy);
  const zinc = new T.MeshStandardMaterial({color:'#d9dce0', roughness:.4, metalness:.55});
  const boxGrey = kit.paint('#9a9da3', {roughness:.55, clearcoat:.15});
  const shelfMat = new T.MeshStandardMaterial({color:'#8f9298', roughness:.5, metalness:.4});
  const char = new T.MeshStandardMaterial({color:'#6a6d73', roughness:.6, metalness:.18});
  // merge every plain mesh under root into one mesh per material (fewer draw calls)
  function mergePart(root){ root.updateMatrixWorld(true); const inv = root.matrixWorld.clone().invert(), buckets = new Map(), gone = [], m4 = new T.Matrix4();
    root.traverse(o=>{ if(!o.isMesh || o.isInstancedMesh || Array.isArray(o.material)) return; const k = o.material.uuid+(o.castShadow?'c':'')+(o.receiveShadow?'r':'');
      let b = buckets.get(k); if(!b){ b = {mat:o.material, cast:o.castShadow, recv:o.receiveShadow, pos:[], nor:[], uv:[]}; buckets.set(k, b); }
      const q = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); q.applyMatrix4(m4.multiplyMatrices(inv, o.matrixWorld)); const n = q.attributes.position.count;
      b.pos.push(q.attributes.position.array); b.nor.push(q.attributes.normal.array); b.uv.push(q.attributes.uv ? q.attributes.uv.array : new Float32Array(n*2)); gone.push(o); });
    gone.forEach(o=>o.parent && o.parent.remove(o));
    const cat = a=>{ let n = 0; a.forEach(x=>n += x.length); const out = new Float32Array(n); let i = 0; a.forEach(x=>{ out.set(x, i); i += x.length; }); return out; };
    buckets.forEach(b=>{ const q = new T.BufferGeometry(); q.setAttribute('position', new T.BufferAttribute(cat(b.pos), 3)); q.setAttribute('normal', new T.BufferAttribute(cat(b.nor), 3)); q.setAttribute('uv', new T.BufferAttribute(cat(b.uv), 2));
      const m = new T.Mesh(q, b.mat); m.castShadow = b.cast; m.receiveShadow = b.recv; root.add(m); }); return root; }

  /* ---- room ---- */
  if(opts.wall !== false){ const w = kit.ribbedWall(X1-X0+120, 170); w.position.set((X0+X1)/2, 0, WALLZ); group.add(w); parts.wall = w;
    // sheet fasteners in rows, as on the real liner panel
    const sg = kit.cyl(.28,.12,'z',8), sm = new T.MeshStandardMaterial({color:'#dfe1e4', roughness:.5, metalness:.3}); const pos = []; for(let y = 20; y < 170; y += 48) for(let x = X0-54; x < X1+56; x += 36) pos.push([x+3.3, y]);
    const fg = new T.InstancedMesh(sg, sm, pos.length), d = new T.Object3D(); pos.forEach((p,i)=>{ d.position.set(p[0], p[1], WALLZ+.06); d.updateMatrix(); fg.setMatrixAt(i, d.matrix); }); fg.castShadow = false; fg.frustumCulled = false; group.add(fg); parts.wallScrews = fg; }
  if(opts.floor !== false){ const fc = kit.canvas(2048, 512, (g,w,h)=>{ g.fillStyle = '#bfc0c2'; g.fillRect(0,0,w,h);                      // one un-tiled concrete patch: soft mottling, fine speckle (clean, no dirt)
      for(let i=0;i<260;i++){ const x = kit.rnd()*w, y = kit.rnd()*h, r = 30+kit.rnd()*120, l = kit.rnd()>.5, rg = g.createRadialGradient(x,y,0,x,y,r); rg.addColorStop(0, l?'rgba(225,225,226,.10)':'rgba(120,121,126,.09)'); rg.addColorStop(1,'rgba(0,0,0,0)'); g.fillStyle = rg; g.fillRect(x-r,y-r,2*r,2*r); }
      for(let i=0;i<9000;i++){ g.fillStyle = kit.rnd()>.5 ? 'rgba(255,255,255,'+(kit.rnd()*.10)+')' : 'rgba(50,52,58,'+(kit.rnd()*.10)+')'; const s = .6+kit.rnd()*1.6; g.fillRect(kit.rnd()*w, kit.rnd()*h, s, s); } });
    const fm = new T.MeshStandardMaterial({map:kit.tex(fc), roughness:.93, metalness:0});
    const f = mesh(new T.PlaneGeometry(X1-X0+120, 150).rotateX(-Math.PI/2), fm, (X0+X1)/2, .03, WALLZ+75, group, false, true); parts.floor = f; }

  function build(){
    const tf = APS3D.models['easyframe-table'], cf = APS3D.models['easyframe-cabinet'], sf = APS3D.models['miter-saw'];
    let sawStand = false;
    if(sf && opts.saw !== false){ let s = null; try{ s = sf(T, kit, {legs:false, top:TOP, hoseEnd:[DX, 90, DZ - (ZFENCE + 4)]}); }catch(e){ s = null; }
      if(s && s.group){ const fzv = s.dims && s.dims.fenceZ != null ? s.dims.fenceZ : -4; s.group.position.set(0, 0, ZFENCE - fzv); if(s.animate) s.animate(0);
        group.add(s.group); parts.saw = s.group; api.saw = s; sawStand = !!(s.parts && s.parts.stand);
        const sh = s.dims && s.dims.shelf; if(sh && opts.gap == null){ XI = sh.x0; XO = sh.x1; GAP = XO - XI; SO = -XI; XS = (XI+XO)/2; api.dims.sawShelfTop = sh.top; } } }
    if(tf){ table = tf(T, kit, {side:'infeed', length:LIN, barReach:Math.max(4, -XI-2.5)}); table.group.position.x = XI - LIN/2; group.add(table.group); parts.infeed = table.group;
      const o = tf(T, kit, {side:'outfeed', length:LOUT}); o.group.position.x = XO + LOUT/2; group.add(o.group); parts.outfeed = o.group; }
    Object.assign(api.dims, {x0:XI-LIN, x1:XO+LOUT, length:XO+LOUT-(XI-LIN), gap:GAP});
    if(cf && opts.cabinet !== false){ const c = cf(T, kit, {row:opts.row}); c.group.position.set(XI - 39, 0, WALLZ + 8.4); group.add(c.group); parts.cabinet = c.group; api.drawScreen = c.drawScreen; }

    /* ---- saw shelf: grey steel plate hung between the two tables (fallback only; the saw model brings its own) ---- */
    const SH_TOP = (api.dims.sawShelfTop != null && sawStand) ? api.dims.sawShelfTop - .25 : TOP - 3.6;                                   // saw base sits here so its table is flush with the red decks
    if(opts.shelf !== false){ const sg = kit.group(group, XS, 0, 0); parts.shelf = sg;
      if(!sawStand){ mesh(kit.rbox(GAP+3, .3, 31, .12, .06), shelfMat, 0, SH_TOP-.15, 1.5, sg);
      const lip = new T.Shape(); lip.moveTo(0,0); lip.lineTo(.2,0); lip.lineTo(.2,-1.8); lip.lineTo(0,-1.8); lip.closePath();
      [17, -14].forEach(z=>mesh(new T.BoxGeometry(GAP+3, 1.8, .22), shelfMat, 0, SH_TOP-1.05, z, sg));
      [-1,1].forEach(s=>mesh(new T.BoxGeometry(.22, 1.8, 31), shelfMat, s*(GAP/2+1.4), SH_TOP-1.05, 1.5, sg)); }
      // nothing under the shelf: it hangs between the two tables (saw-front.jpg)
      mergePart(sg); }
    /* ---- dust collection: galvanized drop on the wall, tan flex hose to the saw ---- */
    if(opts.duct !== false){ const dg = kit.group(group); parts.duct = dg; const dx = DX, dz = DZ;
      mesh(kit.cyl(2.2, 80, 'y', 24), zinc, dx, 130, dz, dg); for(let y = 110; y < 170; y += 30) mesh(kit.cyl(2.3, .5, 'y', 24), zinc, dx, y, dz, dg, false);   // seams
      [112, 150].forEach(y=>{ mesh(kit.rbox(7, .9, .12, .05, .03), zinc, dx, y, dz-2.3, dg, false); mesh(kit.tube([[dx-2.4,y,dz-2.2],[dx-2.5,y,dz],[dx,y,dz+2.5],[dx+2.5,y,dz],[dx+2.4,y,dz-2.2]], .16, {segments:20, radial:6}), zinc, 0,0,0, dg, false); });
      mesh(kit.cyl(.5, X1+50-dx-6, 'x', 10), zinc, (X1+50+dx+6)/2, 101, WALLZ+1.2, dg, false); mesh(kit.cyl(.5, 60, 'y', 10), zinc, dx+6, 131, WALLZ+1.2, dg, false);  // straps
      mesh(kit.cyl(2.45, 2.2, 'y', 24), zinc, dx, 89.5, dz, dg);
      if(!(api.saw && api.saw.parts && api.saw.parts.hose)){
      const hoseMat = new T.MeshStandardMaterial({color:'#c9b58a', roughness:.6, metalness:0, bumpMap:M.hose.bumpMap, bumpScale:1.4});
      const port = (api.saw && api.saw.dims && api.saw.dims.port) || [1.5, 53, -9];
      const py = (parts.saw ? parts.saw.position.y : 0);
      parts.hose = mesh(kit.tube([[dx,90,dz],[dx+.3,84,dz+.3],[dx+1.6,76,dz+1.6],[dx+2.2,70,dz+3.4],[(dx+port[0])/2+3,(66+port[1]+py)/2+1,(dz+port[2])/2+3],[port[0]+2.2,port[1]+py+5,port[2]+1],[port[0],port[1]+py,port[2]]], 2.3, {segments:80, radial:16}), hoseMat, 0,0,0, dg);
      }
      mesh(kit.cyl(2.5, 1.4, 'y', 20), M.plasticBlack, dx, 88, dz, dg); mergePart(dg); }

    /* ---- electrical: panel + disconnect on strut, conduit ---- */
    if(opts.boxes !== false){ const bg = kit.group(group, XI - 104, 0, WALLZ); parts.boxes = bg;         // sizes and heights measured against the cabinet in saw-3.jpg
      [-9, 5].forEach(x=>{ mesh(kit.rbox(1.6, 37, .9, .1, .05), zinc, x, 62.5, .9, bg); for(let y = 46; y < 80; y += 3) mesh(new T.BoxGeometry(.6, 1.2, .1), M.slot, x, y, 1.38, bg, false); });
      mesh(kit.rbox(15, 14, 5.5, .35, .15), boxGrey, -1.6, 54, 3.9, bg); mesh(kit.rbox(14.3, 13.3, .3, .3, .1), boxGrey, -1.6, 54, 6.75, bg); mesh(kit.cyl(.4,.3,'z',12), M.slot, 4.4, 55.5, 6.95, bg, false);
      mesh(kit.rbox(7.5, 10.5, 4.2, .3, .12), boxGrey, 11.5, 51, 3.2, bg); mesh(kit.rbox(7, 9.9, .25, .25, .1), boxGrey, 11.5, 51, 5.4, bg);
      const lab = kit.canvas(128,160,(c,w,h)=>{ c.fillStyle = '#f3f3f1'; c.fillRect(0,0,w,h); c.fillStyle = '#c0392b'; c.fillRect(6,6,w-12,26); c.fillStyle = '#333'; for(let i=0;i<14;i++) c.fillRect(8, 40+i*8, 40+((i*37)%70), 3); });
      const lm = kit.decal(lab, 4, 5); lm.position.set(11.2, 51.8, 5.56); bg.add(lm);
      mesh(kit.rbox(1.6, 4.2, 1.2, .2, .08), M.plasticBlack, 15.9, 52, 3.4, bg);
      mesh(kit.tube([[15.4,48,2],[18,47.4,1.7],[22,47,1.5],[60,47,1.5],[94.7,47,1.5]], .45, {segments:40, radial:8, tension:.2}), zinc, 0,0,0, bg);
      mesh(kit.tube([[-2,46.5,3],[-2,30,2],[-2,0,1.6]], .5, {segments:12, radial:8}), zinc, 0,0,0, bg); mergePart(bg); }

    /* ---- yellow two-pedal foot switch on the floor by the outfeed's saw-end leg (refs/new-1215/leg-foot-pedal.jpg) ---- */
    if(opts.pedal !== false){ const pg = kit.group(group, XO - 4.5, 0, 10); parts.pedal = pg; const yel = kit.paint('#e6c21c', {roughness:.5});
      mesh(kit.rbox(9, .5, 7.55, .15, .06), yel, 0, .25, 0, pg);                                              // base
      mesh(kit.rbox(9, .4, 5.85, .15, .06), yel, 0, 4.2, -.68, pg);                                          // hood top over the back
      const side = new T.Shape(); [[3.5,0],[-3.3,0],[-3.3,1.96],[-2.36,4.2],[3.5,4.2]].forEach((q,i)=>i?side.lineTo(q[0],q[1]):side.moveTo(q[0],q[1]));   // shape x = -z: tall at the back, cut away low at the front
      const sideGeo = kit.extrude(side, .4, {bevel:.05}); sideGeo.rotateY(Math.PI/2);
      [-4.3, 0, 4.3].forEach(x=>mesh(sideGeo, yel, x, 0, -.2, pg));                                         // sides + centre divider
      mesh(kit.rbox(9, 3.8, .35, .12, .05), yel, 0, 2.15, -3.3, pg);                                       // back
      [-2.15, 2.15].forEach(x=>{ const t = mesh(kit.rbox(3.6, .6, 5, .15, .06), M.plasticBlack, x, 1.3, .3, pg); t.rotation.x = -.1;
        for(let i=0;i<9;i++)mesh(new T.BoxGeometry(3.26,.095,.18),M.rubber,x,1.67+(i-4)*.052,.28+(i-4)*.52,pg);
        mesh(kit.cyl(.18,3.92,'x',12),zinc,x,1.21,-1.63,pg);
        for(const sign of [-1,1])mesh(kit.cyl(.12,.09,'y',8),zinc,x+sign*1.29,4.41,-2.9,pg);
       });   // two treadles
      const lab = kit.label('DOWN', {w:2, h:.6, color:'#1b2a6b', bg:'#f2f2f2'}); lab.rotation.x = -Math.PI/2; lab.position.set(2.4, 4.42, -.1); pg.add(lab);
      mesh(kit.rbox(8.94,.34,.21,.06,.02),yel,0,4.05,2.18,pg);
      for(const x of [-4.3,0,4.3])mesh(kit.cyl(.16,.13,'z',10),zinc,x,.48,3.34,pg);
      mergePart(pg);
      // rigid conduit: straight back from the pedal along the floor to the wall, left along the wall base behind the saw,
      // then up the wall into the junction box under the outlet box (leg-foot-pedal.jpg, saw-3.jpg, saw-front.jpg)
      const ox = XI - 7, px = XO - 4.5 - .8, r = .45, run = kit.group(group); parts.pedalConduit = run;
      const yF = r + .05, zW = WALLZ + r + .5, c = 1.2;
      mesh(kit.tube([[px,yF,6.5],[px,yF,zW+6],[px,yF,zW+c],[px-c*.3,yF,zW+c*.3],[px-c,yF,zW],[px-6,yF,zW],[ox+6,yF,zW],[ox+c,yF,zW],[ox+c*.3,yF+c*.7,zW],[ox,yF+c,zW],[ox,yF+6,zW],[ox,38.6,zW]], r, {segments:260, radial:8, tension:.1}), zinc, 0,0,0, run);
      [[px, yF, 0, 'z'], [(px+ox)/2, yF, zW, 'x'], [ox, 22, zW, 'y']].forEach(q=>mesh(new T.BoxGeometry(q[3]==='x'?.9:1.6, q[3]==='y'?.9:.25, q[3]==='z'?.9:.25), zinc, q[0], q[1]+(q[3]==='y'?0:r+.1), q[3]==='z'?q[2]:zW+(q[3]==='y'?r+.1:0), run, false));   // straps
      mesh(kit.cyl(.62, 1.1, 'z', 12), zinc, px, yF, 6.4, run); mesh(kit.cyl(.6, .9, 'y', 12), zinc, ox, 37.9, zW, run);   // connectors at the pedal and the box
      mergePart(run); }
    /* ---- outlet box + junction box on the wall left of the saw, where the wall conduit ends (saw-3.jpg, saw-front.jpg) ---- */
    if(opts.outlets !== false){ const og = kit.group(group, XI - 7, 0, WALLZ); parts.outlets = og;
      mesh(kit.rbox(4.6, 4.6, 2.2, .25, .1), zinc, 0, 48, 1.1, og); mesh(kit.rbox(4.1, 5.2, 2.4, .25, .1), zinc, 0, 41, 1.2, og);
      const rc = kit.canvas(128,128,(c,w,h)=>{ c.fillStyle = '#d9dcdf'; c.fillRect(0,0,w,h); [[30,64],[98,64]].forEach(p=>{ c.fillStyle = '#f1f1ef'; c.fillRect(p[0]-20,p[1]-44,40,88); c.fillStyle = '#222';
        [[-6,-22],[6,-22],[-6,16],[6,16]].forEach(q=>c.fillRect(p[0]+q[0]-1.5, p[1]+q[1]-6, 3, 12)); }); });
      const rf = kit.decal(rc, 4.2, 4.2); rf.position.set(0, 48, 2.22); og.add(rf);
      mergePart(og); }


    /* ---- lumber on the line ---- */
    if(opts.lumber !== false && kit.board){ const lg = kit.group(group); parts.lumber = lg;
      const b = kit.board({size:'2x6', length:144}); b.position.set(XI-150, TOP+.75+.3, -10+3+2.85);           // against the pusher track lg.add(b);
      [[XO+10, 30.375],[XO+44, 30.375],[XO+78, 36.125]].forEach(p=>{ const c = kit.board({size:'2x6', length:p[1]}); c.position.set(p[0], TOP+.75+.3, -10+2.85); lg.add(c);
        const l = kit.label((p[1]===30.375?'30 3/8"':'36 1/8"')+'   3E-1', {w:9, h:1.2, color:'#2a2c33', align:'left'}); l.rotation.x = -Math.PI/2; l.position.set(p[0]+5.2, TOP+1.82, -10+2.85+1.6); lg.add(l); }); }
    if(lastT != null && table && table.animate) table.animate(lastT);                     // a pose asked for before the dependencies loaded
    if(window.__v && window.__v.render && pending===0 && window.__v._late){ try{ window.__v.render(); }catch(e){} }
  }
  let lastT = null;
  const api = {group, parts, animate(t){ lastT = t; if(table && table.animate) table.animate(t); },
    dims:{length:X1-X0, x0:X0, x1:X1, deckTop:TOP, wallZ:WALLZ, sawShelfTop:null, infeed:LIN, outfeed:LOUT, gap:GAP},
    notes:'Assembly. Table/cabinet/saw come from their own model files. Shelf height assumes a 3.6 in saw base (DeWalt DWS780 class). See saw-line.notes.md.'};
  if(pending === 0) build(); else { if(window.__v) window.__v._late = true; waiters.push(build); }
  return api;
};
})();

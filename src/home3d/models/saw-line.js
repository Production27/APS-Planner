/* APS saw line: the EasyFrame system as it stands in the shop (refs/saw-1..3.jpg).
   Assembly of: infeed table + outfeed table (easyframe-table), control cabinet (easyframe-cabinet), the grey
   saw shelf hung between the tables (no leg under it), the miter saw (miter-saw model, if registered), dust duct + flex hose, the
   electrical boxes on strut, a ribbed white wall section and a concrete floor patch.

   opts:
     infeed 240, outfeed 156   table lengths (inches)
     gap 43.25 with saw (45 fallback)                    clear space between the tables for the saw shelf
     wall true, floor true, boxes true, duct true, shelf true, saw true, cabinet true, pedal true (yellow two-pedal foot switch)
     lumber true               cut pieces on the outfeed (uses kit.board)
     freestanding             overhead dust drop and floor-fed pedal, independent of the wall
     row, screen               passed to the cabinet
     coil true                 loose air hose across the outfeed
     slide, arborHeight, merge passed to the saw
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
  const LIN = opts.infeed || 240, LOUT = opts.outfeed || 156, TOP = 36, WALLZ = -33, ZFENCE = -10, DX = 27, DZ = WALLZ + 3.6;      // DX,DZ: dust drop on the wall
  let GAP = opts.gap || 45, SO = opts.sawOffset == null ? 14 : opts.sawOffset;
  let XI = -SO, XO = GAP - SO, XS = (XI+XO)/2;      // infeed saw end, outfeed saw end, shelf centre (refined from the saw model's shelf)
  const X0 = XI - LIN, X1 = XO + LOUT;
  const group = new T.Group(), parts = {}; let table = null;
  // invisible proxy so the viewer frames the whole line even before the dependencies have loaded
  const proxy = new T.Mesh(new T.BoxGeometry(X1-X0, 150, 60), new T.MeshBasicMaterial({visible:false})); proxy.position.set((X0+X1)/2, 75, -6); proxy.castShadow = proxy.receiveShadow = false; group.add(proxy);
  const formed=(w,h,d,r,b)=>kit.extrude(kit.rshape(w-2*b,h-2*b,Math.max(.01,r-b)),d,{bevel:b,bevelSegments:1,curveSegments:2});
  const zinc = new T.MeshStandardMaterial({color:'#d9dce0', roughness:.4, metalness:.39,emissive:0x26272a});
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
    const sg = kit.cyl(.21,.12,'z',6), sm = new T.MeshStandardMaterial({color:'#dfe1e4', roughness:.5, metalness:.3}); const pos = []; for(let y = 20; y < 170; y += 48) for(let x = X0-54; x < X1+56; x += 36) pos.push([x+3.3, y]);
    const fg = new T.InstancedMesh(sg, sm, pos.length), d = new T.Object3D(); pos.forEach((p,i)=>{ d.position.set(p[0], p[1], WALLZ+.06); d.updateMatrix(); fg.setMatrixAt(i, d.matrix); }); fg.castShadow = false; fg.frustumCulled = false; group.add(fg); parts.wallScrews = fg; }
  if(opts.floor !== false){ const fc = kit.canvas(2048, 512, (g,w,h)=>{ g.fillStyle = '#bfc0c2'; g.fillRect(0,0,w,h);                      // one un-tiled concrete patch: soft mottling, fine speckle (clean, no dirt)
      for(let i=0;i<260;i++){ const x = kit.rnd()*w, y = kit.rnd()*h, r = 30+kit.rnd()*120, l = kit.rnd()>.5, rg = g.createRadialGradient(x,y,0,x,y,r); rg.addColorStop(0, l?'rgba(225,225,226,.10)':'rgba(120,121,126,.09)'); rg.addColorStop(1,'rgba(0,0,0,0)'); g.fillStyle = rg; g.fillRect(x-r,y-r,2*r,2*r); }
      for(let i=0;i<9000;i++){ g.fillStyle = kit.rnd()>.5 ? 'rgba(255,255,255,'+(kit.rnd()*.10)+')' : 'rgba(50,52,58,'+(kit.rnd()*.10)+')'; const s = .6+kit.rnd()*1.6; g.fillRect(kit.rnd()*w, kit.rnd()*h, s, s); } });
    const fm = new T.MeshStandardMaterial({map:kit.tex(fc), roughness:.93, metalness:0});
    const f = mesh(new T.PlaneGeometry(X1-X0+120, 150).rotateX(-Math.PI/2), fm, (X0+X1)/2, .03, WALLZ+75, group, false, true); parts.floor = f; }

  function build(){
    const tf = APS3D.models['easyframe-table'], cf = APS3D.models['easyframe-cabinet'], sf = APS3D.models['miter-saw'];
    let sawStand = false;
    if(sf && opts.saw !== false){ let s = null; try{ s = sf(T, kit, {legs:false, merge:opts.merge, slide:opts.slide, arborHeight:opts.arborHeight, top:TOP, hoseEnd:[DX, 90, DZ - (ZFENCE + 4)]}); }catch(e){ s = null; }
      if(s && s.group){ const fzv = s.dims && s.dims.fenceZ != null ? s.dims.fenceZ : -4; s.group.position.set(0, 0, ZFENCE - fzv); if(s.animate) s.animate(0);
        group.add(s.group); parts.saw = s.group; api.saw = s; sawStand = !!(s.parts && s.parts.stand);
        const sh = s.dims && s.dims.shelf; if(sh && opts.gap == null){ XI = sh.x0; XO = XI + 43.25;
          // Keep the saw, risers and left bridge at their native coordinates.
          // Shorten the outer right bay. Seat both shelf folds against the leg cheeks.
          if(sawStand){
            const st=s.parts.stand;
            st.updateWorldMatrix(true,true);
            const inv=st.matrixWorld.clone().invert();
            st.traverse(m=>{
              if(!m.isMesh)return;
              const toStand=inv.clone().multiply(m.matrixWorld), back=toStand.clone().invert();
              const v=new T.Vector3(), geo=m.geometry.clone(), a=geo.attributes.position;
              let changed=false;
              for(let i=0;i<a.count;i++){
                v.fromBufferAttribute(a,i).applyMatrix4(toStand);
                const original=v.x;
                if(v.x>17)v.x-=(sh.x1-XO)*Math.min(1,(v.x-17)/7);
                if(v.y<=sh.top+.01){
                  // The plate is narrower than the space between the red tops.
                  if(original<sh.x0+.4)v.x+=.69;
                  if(original>sh.x1-.4)v.x-=.59;
                }
                if(v.x===original)continue;
                v.applyMatrix4(back); a.setXYZ(i,v.x,v.y,v.z); changed=true;
              }
              if(changed){geo.computeBoundingSphere();geo.computeBoundingBox();m.geometry=geo;}
            });
          }
           GAP = XO - XI; SO = -XI; XS = (XI+XO)/2; api.dims.sawShelfTop = sh.top; } } }
    if(tf){ table = tf(T, kit, {side:'infeed', length:LIN, cabinetFeed:!!cf && opts.cabinet!==false, barReach:15, stopShort:Math.max(0,15+3.4+XI)}); table.group.position.x = XI - LIN/2; group.add(table.group); parts.infeed = table.group; api.table = table;
      const o = tf(T, kit, {side:'outfeed', length:LOUT}); o.group.position.x = XO + LOUT/2; group.add(o.group); parts.outfeed = o.group; api.outfeed = o; }
    Object.assign(api.dims, {x0:XI-LIN, x1:XO+LOUT, length:XO+LOUT-(XI-LIN), gap:GAP});
    if(cf && opts.cabinet !== false){ const c = cf(T, kit, {row:opts.row, screen:opts.screen}); c.group.position.set(XI - 35.9, 0, WALLZ + 16); group.add(c.group); parts.cabinet = c.group; api.cabinet = c; api.drawScreen = c.drawScreen; }

    /* ---- saw shelf: grey steel plate hung between the two tables (fallback only; the saw model brings its own) ---- */
    const SH_TOP = (api.dims.sawShelfTop != null && sawStand) ? api.dims.sawShelfTop - .25 : TOP - 3.6;                                   // saw base sits here so its table is flush with the red decks
    if(opts.shelf !== false){ const sg = kit.group(group, XS, 0, 0); parts.shelf = sg;
      if(!sawStand){ mesh(formed(GAP+3, .3, 31, .12, .06), shelfMat, 0, SH_TOP-.15, 1.5, sg);
      mesh(kit.cyl(.56,GAP+3,'x',16),shelfMat,0,SH_TOP-.56,16.65,sg);
      [17, -14].forEach(z=>mesh(new T.BoxGeometry(GAP+3, 1.8, .22), shelfMat, 0, SH_TOP-1.05, z, sg));
      [-1,1].forEach(s=>mesh(new T.BoxGeometry(.22, 1.8, 31), shelfMat, s*(GAP/2+1.4), SH_TOP-1.05, 1.5, sg)); }
      // Loose service lead seen hanging below the plate in 142500. No pedestal.
      if(sawStand){
        mesh(kit.tube([[-15,SH_TOP,-5],[-14.78,27.44,-4.4],[-12.91,24.26,-4.7],[-10.06,22.62,-5],[-7.57,23.54,-5.81],[-6.02,26.32,-6],[-5.83,SH_TOP,-6.45]],.108,{segments:29,radial:6}),M.rubber,0,0,0,sg);
        for(const x of [-15,-5.83])mesh(kit.cyl(.29,.44,'y',10),char,x,SH_TOP-.24,x===-15?-5:-6.45,sg);
      }
      mergePart(sg); }
    /* ---- dust collection: galvanized drop on the wall, tan flex hose to the saw ---- */
    if(opts.duct !== false){ const dg = kit.group(group); parts.duct = dg; const dx = DX, dz = DZ;
      const length = opts.freestanding ? 180 : 80;
      mesh(kit.cyl(2.2, length, 'y', 24), zinc, dx, 90 + length/2, dz, dg);
      for(let y = 110; y < 170; y += 30) mesh(kit.cyl(2.3, .5, 'y', 24), zinc, dx, y, dz, dg, false);   // seams
      if(!opts.freestanding) [112, 150].forEach(y=>{ mesh(formed(7, .9, .12, .05, .03), zinc, dx, y, dz-2.3, dg, false); mesh(kit.tube([[dx-2.4,y,dz-2.2],[dx-2.5,y,dz],[dx,y,dz+2.5],[dx+2.5,y,dz],[dx+2.4,y,dz-2.2]], .16, {segments:20, radial:6}), zinc, 0,0,0, dg, false); });
      for(const y of [89.31,89.76,90.38]){
        mesh(kit.cyl(2.27,.27,'y',28),zinc,dx,y,dz,dg);
        mesh(new T.BoxGeometry(.83,.31,.42),char,dx+.62,y,dz+2.16,dg);
      }
      mesh(kit.cyl(2.16,1.3,'y',24),zinc,dx,90.18,dz,dg);
      if(!(api.saw && api.saw.parts && api.saw.parts.hose)){
      const hoseMat = new T.MeshStandardMaterial({color:'#c9b58a', roughness:.6, metalness:0, bumpMap:M.hose.bumpMap, bumpScale:1.4});
      const port = (api.saw && api.saw.dims && api.saw.dims.port) || [1.5, 53, -9];
      const py = (parts.saw ? parts.saw.position.y : 0);
      parts.hose = mesh(kit.tube([[dx,90,dz],[dx+.3,84,dz+.3],[dx+1.6,76,dz+1.6],[dx+2.2,70,dz+3.4],[(dx+port[0])/2+3,(66+port[1]+py)/2+1,(dz+port[2])/2+3],[port[0]+2.2,port[1]+py+5,port[2]+1],[port[0],port[1]+py,port[2]]], 2.3, {segments:80, radial:16}), hoseMat, 0,0,0, dg);
      }
      mergePart(dg); }

    const outletX=XI-1.7, outletY=45.5, lineY=46.4;
    /* ---- electrical: panel + disconnect on strut, conduit ---- */
    if(opts.boxes !== false){ const bg = kit.group(group, XI - 86.7, 0, WALLZ); parts.boxes = bg;
      for(const x of [-4.9,4.9]){
        const web=kit.rshape(1.625,31,.05);
        for(let y=-14;y<=14;y+=2){
          web.holes.push(new T.Path(kit.rshape(.5625,1.125,.28125).getPoints(4).map(p=>p.add(new T.Vector2(0,y)))));
        }
        mesh(kit.extrude(web,.105,{bevel:0,curveSegments:3}),zinc,x,56.75,1.27,bg);
        for(const side of [-1,1]){
          mesh(new T.BoxGeometry(.105,31,1.22),zinc,x+.76*side,56.75,.61,bg);
          mesh(new T.BoxGeometry(.28,31,.1),zinc,x+.62*side,56.75,.05,bg);
        }
      }
      mesh(formed(12.1, 12.1, 4.2, .35, .15), boxGrey, 0, 49.15, 3.4, bg); mesh(formed(11.5, 11.5, .3, .3, .1), boxGrey, 0, 49.15, 5.62, bg); mesh(kit.cyl(.4,.3,'z',12), M.slot, 5, 49.15, 5.88, bg, false);
      mesh(formed(11.72,2.56,3.68,.18,.075),char,0,41.86,3.18,bg);
      for(const x of [-5.32,5.32])mesh(kit.cyl(.164,.125,'z',6),zinc,x,41.42,5.07,bg);
      mesh(formed(6.3, 8.78, 4.2, .3, .12), boxGrey, 10.25, 47.93, 3.2, bg); mesh(formed(5.99, 8.48, .25, .25, .1), boxGrey, 10.25, 47.93, 5.4, bg);
      const lab=kit.canvas(300,410,(c,w,h)=>{
        c.fillStyle='#f7f6f3';c.fillRect(0,0,w,h);c.fillStyle='#151716';c.fillRect(0,0,w,94);
        c.fillStyle='#f8cf49';c.fillRect(9,10,74,74);c.strokeStyle='black';c.lineWidth=5;c.strokeRect(21,20,51,53);
        c.font='bold 48px Arial';c.fillStyle='#151716';c.fillText('D',30,64);
        c.fillStyle='white';for(let i=0;i<4;i++)c.fillRect(103,14+i*18,121+14*i,7);
        c.fillStyle='#b12c27';c.fillRect(0,94,w,22);
        for(let k=0;k<2;k++)for(let i=0;i<30;i++){
          c.fillStyle=i%7===0?'#1c1e21':'#606065';c.fillRect(12+146*k,128+9*i,81+i*17%48,i%7===0?6:3);
        }
      });
      const lm=kit.decal(lab,3.42,4.48);lm.position.set(10.25,49.17,5.56);bg.add(lm);
      mesh(formed(.67,1.52,.92,.21,.06),M.plasticBlack,13.73,49.8,3.42,bg);
      for(const y of [44.7,53.6])mesh(kit.cyl(.26,1.65,'y',12),char,-5.94,y,5.24,bg);
      for(const x of [-4.9,4.9]){
        // Seven open punches between the top washer and the panel bracket.
        mesh(new T.BoxGeometry(1.31,16,.07),M.slot,x,63.28,.21,bg);
        mesh(new T.BoxGeometry(1.49,.57,1.52),char,x,55.55,2.02,bg);
        for(const y of [55.68,70.75]){
          const z=y>70?1.36:2.82;
          mesh(kit.cyl(.55,.095,'z',16),char,x,y,z,bg);
          mesh(kit.cyl(.402,.27,'z',6),zinc,x,y,z+.16,bg);
          mesh(kit.cyl(.195,.1,'z',12),char,x,y,z+.32,bg);
        }
      }
      mesh(kit.cyl(.44,1.7,'x',12),zinc,6.55,44.65,3.41,bg);
      mesh(kit.tube([[13.3,44.63,2.48],[17.1,44.63,1.93],[19.2,45.54,1.48],[21.7,47,1.4],[24,47.17,1.4],[82.62,lineY,1.4]],.36,{segments:34,radial:9,tension:.19}),zinc,0,0,0,bg);
      for(const x of [-3.43,-.33])mesh(kit.cyl(.48,41.1,'y',10),zinc,x,20.55,2.18,bg);
      for(const x of [31,45,61,75])mesh(kit.cyl(.49,.43,'x',10),char,x,47.17-(x-24)*.77/58.62,1.4,bg);
      mergePart(bg);
    }

    /* ---- yellow two-pedal foot switch on the floor by the outfeed's saw-end leg (refs/new-1215/leg-foot-pedal.jpg) ---- */
    if(opts.pedal!==false){
      const pg=parts.pedal=kit.group(group,XO-6.35,0,3);
      const yel=kit.paint('#ecc739',{roughness:.51});
      // One bent cover, rolled top corners and flush base plate. Open both ends.
      const hood=new T.Shape();
      hood.moveTo(-4.86,.14);hood.lineTo(-4.86,3.62);
      hood.absarc(-4.31,3.62,.55,Math.PI,Math.PI/2,true);hood.lineTo(4.31,4.17);
      hood.absarc(4.31,3.62,.55,Math.PI/2,0,true);hood.lineTo(4.86,.14);
      hood.lineTo(4.72,.14);hood.lineTo(4.72,3.62);hood.absarc(4.31,3.62,.41,0,Math.PI/2,false);
      hood.lineTo(-4.31,4.03);hood.absarc(-4.31,3.62,.41,Math.PI/2,Math.PI,false);
      hood.lineTo(-4.72,.14);hood.closePath();
      mesh(kit.extrude(hood,6.89,{bevel:0,curveSegments:7}),yel,0,0,0,pg);
      mesh(formed(9.75,.17,7.12,.084,.034),yel,0,.12,0,pg);
      const divider=new T.Shape([[-3.44,.19],[3.44,.19],[3.44,2.3],[2,4.04],[-3.44,4.04]].map(([z,y])=>new T.Vector2(-z,y)));
      mesh(kit.extrude(divider,.145,{bevel:0}).rotateY(Math.PI/2),yel,0,0,0,pg);
      for(const x of [-2.37,2.37]){
        const tread=kit.group(pg,x,.86,.64);tread.rotation.x=.069;
        mesh(formed(2.76,.61,5.45,.17,.069),M.plasticBlack,0,0,0,tread);
        const pad=kit.rshape(2.58,3.87,.43);
        const toe=new T.Path();toe.absarc(0,1.72,.124,0,Math.PI*2,true);pad.holes.push(toe);
        mesh(kit.extrude(pad,.15,{bevel:.03,curveSegments:4}).rotateX(-Math.PI/2),M.rubber,0,.36,.35,tread);
        for(const z of [-.41,1.23]){
          mesh(formed(2.48,.17,.51,.07,.04),char,0,.51,z,tread);
        }
        mesh(kit.cyl(.119,.06,'y',16),M.slot,0,.42,2.07,tread);
        // Rubber boot and lead entering each treadle from the centre gland.
        mesh(kit.tube([[0,.78,-3.27],[x*.32,.91,-3.02],[x,1.76,-2.83],[x,1.22,-2.16]],.14,{segments:10,radial:7}),M.rubber,0,0,0,pg);
        mesh(kit.cyl(.28,.39,'z',12),M.plasticBlack,x,1.14,-2.31,pg);
        mesh(kit.cyl(.14,3.95,'x',12),zinc,x,1.05,-1.78,pg);
        for(const dx of [-1.74,1.74])mesh(new T.BoxGeometry(.18,1.09,1.68),yel,x+dx,.71,-1.74,pg);
        for(const [dx,z,r] of [[0,-.29,.146],[Math.sign(x)*.78,-1.58,.083]])
          mesh(kit.cyl(r,.015,'y',14),M.slot,x+dx,4.176,z,pg);
        mesh(formed(2.68,.085,.18,.04,.025),char,0,.29,2.666,tread);
        mesh(new T.BoxGeometry(2.61,.028,.041),zinc,0,.327,2.73,tread);
        for(const s of [-1,1])mesh(new T.BoxGeometry(.45,.08,.045),char,s*.4,.41,2.105,tread);
        for(let j=0;j<10;j++)mesh(new T.BoxGeometry(2.28,.028,.054),M.rubber,0,.45,-1.38+j*.37,tread);
        const word=x<0?'UP':'DOWN';
        for(const z of [-2.82,2.74]){
          const c=kit.canvas(280,106,(c,w,h)=>{
            if(z>0){c.fillStyle='#fafafa';c.fillRect(0,0,w,h);}
            else{c.strokeStyle='#242731';c.lineWidth=6;c.strokeRect(4,4,w-8,h-8);}
            c.fillStyle='#1f2939';c.font='68px Arial';c.textAlign='center';c.fillText(word,w/2,78);
          });
          const tag=kit.decal(c,1.77,.65);tag.rotation.x=-Math.PI/2;tag.position.set(x,4.189,z);pg.add(tag);
        }
      }
      mesh(kit.cyl(.247,.057,'y',14),zinc,-.53,.235,3.15,pg);
      mesh(kit.cyl(.218,.15,'y',6),zinc,-.53,.335,3.15,pg);
      mesh(kit.cyl(.114,.012,'y',12),M.slot,-.53,.414,3.15,pg);
      mesh(kit.tube([[0,3.66,-3.48],[0,4.19,-3.46],[0,4.24,-3.11],[0,4.19,-2.79]],.086,{segments:10,radial:8}),M.rubber,0,0,0,pg);
      mesh(new T.BoxGeometry(.21,.022,.75),M.slot,0,4.18,-3.1,pg);
      for(const x of [-4.59,4.59]){
        mesh(new T.BoxGeometry(.41,.17,5.92),yel,x,.275,.16,pg);
        mesh(kit.cyl(.076,.024,'y',10),char,x,.37,2.98,pg);
      }
      mesh(kit.cyl(.097,.022,'y',12),M.slot,0,4.18,-1.96,pg);
      if(opts.freestanding){
        // Short sweep into a floor flange, in pedal coordinates.
        mesh(kit.cyl(.62,1.1,'z',12),zinc,0,.66,-2.66,pg);
        mesh(kit.tube([[0,.66,-3],[0,.66,-7],[0,.59,-7.5],[0,.37,-7.78],[0,0,-7.82]],.45,{segments:16,radial:8}),zinc,0,0,0,pg);
        mesh(kit.cyl(1.08,.25,'y',16),zinc,0,.13,-7.82,pg);
      }
      mergePart(pg);
    }
    if(opts.pedal!==false && !opts.freestanding){
      // rigid conduit: straight back from the pedal along the floor to the wall, left along the wall base behind the saw,
      // then up the wall into the junction box under the outlet box (leg-foot-pedal.jpg, saw-3.jpg, saw-front.jpg)
      const ox = outletX, px = XO - 6.35, r = .45, run = kit.group(group); parts.pedalConduit = run;
      const yF = r + .05, zW = WALLZ + r + .5, c = 1.2;
      mesh(kit.tube([[px,yF,.55],[px,yF,zW+6],[px,yF,zW+c],[px-c*.3,yF,zW+c*.3],[px-c,yF,zW],[px-6,yF,zW],[ox+6,yF,zW],[ox+c,yF,zW],[ox+c*.3,yF+c*.7,zW],[ox,yF+c,zW],[ox,yF+6,zW],[ox,outletY-8.62,zW]], r, {segments:88, radial:8, tension:.1}), zinc, 0,0,0, run);
      [[px, yF, -3.2, 'z'], [(px+ox)/2, yF, zW, 'x'], [ox, 22, zW, 'y']].forEach(q=>mesh(new T.BoxGeometry(q[3]==='x'?.9:1.6, q[3]==='y'?.9:.25, q[3]==='z'?.9:.25), zinc, q[0], q[1]+(q[3]==='y'?0:r+.1), q[3]==='z'?q[2]:zW+(q[3]==='y'?r+.1:0), run, false));   // straps
      mesh(kit.cyl(.62, 1.1, 'z', 12), zinc, px, .66, .34, run); mesh(kit.cyl(.6, .9, 'y', 12), zinc, ox, outletY-9.08, zW, run);   // connectors at the pedal and the box
      for(const [x,h,z,axis] of [[px,.54,-15,'z'],[ox,7.5,zW,'y'],[ox,30.6,zW,'y']]){
        mesh(kit.cyl(.512,.58,axis,10),char,x,h,z,run);
      }
      mergePart(run); }
    /* ---- outlet box + junction box on the wall left of the saw, where the wall conduit ends (saw-3.jpg, saw-front.jpg) ---- */
    if(opts.outlets !== false){ const og = kit.group(group, outletX, outletY-49.36, WALLZ); parts.outlets = og;
      mesh(formed(4.75,4.63,2.28,.25,.09),char,0,49.36,1.26,og);
      mesh(formed(4.44,4.49,.19,.31,.06),zinc,0,49.36,2.44,og);
      mesh(formed(4.1,4.97,2.4,.22,.08),zinc,0,43.09,1.21,og);
      mesh(formed(2.83,4.31,1.74,.21,.08),boxGrey,.21,43.09,2.92,og);
      for(const y of [42.1,44.4])mesh(new T.BoxGeometry(.73,.32,.11),M.slot,.23,y,3.82,og);
      const rc=kit.canvas(560,560,c=>{
        for(const x of [145,415]){
          for(const y of [155,389]){
            c.fillStyle='#ecece4';c.beginPath();c.roundRect(x-91,y-75,182,150,54);c.fill();
            c.fillStyle='#252627';c.fillRect(x-37,y-39,13,55);c.fillRect(x+25,y-38,13,49);
            c.beginPath();c.arc(x,y+44,14,0,Math.PI*2);c.fill();
          }
          c.fillStyle='#171922';c.font='bold 39px "Segoe Print",Arial';c.textAlign='center';
          c.fillText(x<200?'COMPUTER':'SAW',x,291);
          if(x>200)c.fillRect(368,299,95,4);
        }
      });
      // Raised duplex faces sit proud of the steel cover.
      for(const x of [-1.035,1.035])for(const y of [48.52,50.32])
        mesh(formed(1.42,1.17,.115,.39,.035),boxGrey,x,y,2.563,og);
      const rf=kit.decal(rc,4.28,4.29);rf.position.set(0,49.36,2.626);og.add(rf);
      for(const x of [-1.04,1.04])for(const y of [47.43,51.28]){
        mesh(kit.cyl(.158,.12,'z',10),zinc,x,y,2.55,og);
        mesh(new T.BoxGeometry(.19,.037,.019),M.slot,x,y,2.62,og).rotation.z=.57;
      }
      const floorY=49.36-outletY;
      for(const s of [-1,1]){
        if(s>0?!parts.saw:!parts.cabinet)continue;
        const y=49.41+s*.9;
        mesh(kit.cyl(.51,1.45,'z',16),M.plasticBlack,s*1.04,y,3.27,og);
        for(let j=0;j<5;j++)mesh(kit.cyl(.43-j*.04,.093,'z',10),char,s*1.04,y,4.01+j*.132,og);
        const path=s<0?[[-1.04,y,4.48],[-1,48,5.26],[-1.8,42,5.53],[-4,34,6],[-12,27,5.2],[-19,29,4.51],[-24.74,44.11,10.43]]:
          [[1.04,y,4.48],[1.52,49.8,5.41],[2.84,43,6.48],[3.1,28,5.5],[3.8,15,4.64],[5,7,4.19],[6.4,floorY+.61,4.3],[8.9,floorY+.33,4.79],[3.24-outletX,floorY+.34,6.92],[3.72-outletX,floorY+.34,6.15],[3.1-outletX,floorY+.34,5.86],[1.51-outletX,floorY+.34,5.86]];
        // The saw's power drop ends at (.09,.143,-27.14). Leave the saw geometry intact.
        if(s>0){
          mesh(kit.cyl(.31,1.46,'x',14),M.rubber,.77-outletX,floorY+.34,5.86,og);
          for(const x of [.17,.28,1.31,1.42])
            mesh(kit.cyl(.33,.063,'x',12),char,x-outletX,floorY+.34,5.86,og);
        }
        mesh(kit.tube(path,.174,{segments:64,radial:7}),M.rubber,0,0,0,og);
      }
      // Knockout rings, cover screws and small upper cable tie.
      for(const y of [47.63,51.26])for(const x of [-1.78,1.78]){
        mesh(kit.cyl(.155,.095,'z',12),zinc,x,y,2.566,og);
        mesh(kit.cyl(.071,.028,'z',6),M.slot,x,y,2.614,og);
      }
      mesh(kit.cyl(.52,.22,'y',10),M.rubber,0,56.05,1.23,og);
      mesh(kit.cyl(.38,121.86,'y',10),zinc,0,112.38,1.23,og);
      const end=X1+53-outletX, feed=lineY-outletY+49.36;
      mesh(kit.cyl(.39,end-2.32,'x',10),zinc,(end+2.32)/2,feed,1.4,og);
      for(const y of [52,61,78,111,141])mesh(kit.cyl(.56,.79,'y',10),zinc,0,y,1.23,og);
      mesh(kit.tube([[.2,56.05,1.58],[1.95,53,1.87],[1.64,46,1.84],[1.05,45,1.88]],.081,{segments:15,radial:5}),M.rubber,0,0,0,og);
      for(const x of [-2.68,2.68])mesh(kit.cyl(.52,.75,'x',10),zinc,x,feed,1.4,og);
      for(let x=8;x<end;x+=31)mesh(kit.cyl(.51,.47,'x',10),char,x,feed,1.4,og);
      for(const x of [-1.72,1.72])for(const y of [41,45.21])mesh(kit.cyl(.155,.19,'z',6),char,x,y,2.47,og);
      mergePart(og);
    }

    // Air supply in 142500 / 164845. Drop, valves and recoil line with a brass socket.
    if(opts.wall!==false && opts.boxes!==false){
      const air=parts.air=kit.group(group);
      const brass=new T.MeshStandardMaterial({color:'#c3a16a',roughness:.41,metalness:.53});
      const blue=kit.plastic('#253f8a',{roughness:.39});
      const start=XI-3.64,end=X1+54,tee=XO+85.75,y=69.4,z=WALLZ+2.41;
      const cyl=(r,l,axis,x,h,d,m=zinc,n=12)=>mesh(kit.cyl(r,l,axis,n),m,x,h,d,air);
      const tube=(p,r,m,n=16)=>mesh(kit.tube(p,r,{segments:n,radial:7}),m,0,0,0,air);
      cyl(.49,169.5-y,'y',start,(169.5+y)/2,z);
      cyl(.49,end-start,'x',(start+end)/2,y,z);
      tube([[start,y+1.2,z],[start,y+.31,z],[start+.38,y+.02,z],[start+1.34,y,z]],.77,boxGrey);
      for(const x of [start+5.34,tee,tee+56]){
        cyl(.75,2.11,'x',x,y,z,boxGrey);
        for(const dx of [-1.07,1.07])cyl(.79,.24,'x',x+dx,y,z,brass,8);
      }
      for(let x=start+17;x<end;x+=34){
        mesh(new T.BoxGeometry(.81,3.5,.31),zinc,x,y,z-1.35,air);
        tube([[x,y+1.16,z-1.35],[x,y+.66,z],[x,y,z+.63],[x,y-.66,z],[x,y-1.16,z-1.35]],.15,zinc);
        for(const dy of [-1.46,1.46])cyl(.182,.4,'z',x,y+dy,z-1.16,char,6);
      }
      const tag=kit.label('LE',{w:1.14,h:2.88,color:'#252e39',bg:'#86a4b8'});
      tag.position.set(start+5.18,y-1.56,z+.75);tag.rotation.z=-.18;air.add(tag);
      cyl(.48,17,'y',tee,y-8.5,z);
      const ty=y-10.4;
      for(const h of [y-1,y-6,ty,y-16.5]){
        cyl(.72,1.59,'y',tee,h,z,boxGrey);
        for(const sign of [-1,1])cyl(.75,.28,'y',tee,h+sign*.8,z,brass,8);
      }
      for(const [h,a] of [[y-6,-.21],[y-16.5,Math.PI/2]]){
        cyl(.26,1.51,'z',tee,h,z+.63,brass,8);
        mesh(new T.BoxGeometry(.54,3.76,.18),zinc,tee+1.47*Math.sin(a),h-1.47*Math.cos(a),z+1.41,air).rotation.z=a;
      }
      cyl(.32,7.9,'x',tee-3.95,ty,z,char);
      for(let i=0;i<7;i++)cyl(i%2?.43:.54,.38,'x',tee-7.75-i*.36,ty,z,brass);
      tube([[tee-10,ty,z],[tee-11.61,ty-.21,z+.18],[tee-13,ty-1,z+.72]],.36,M.rubber);
      if(opts.coil!==false){
      const coil=[];
      for(let j=0;j<=96;j++){
        const u=j/96,a=u*Math.PI*16,rad=1.86*Math.min(1,u*12,(1-u)*12);
        coil.push([tee-13+3.25*u+rad*Math.cos(a),ty-1-(ty-39.2)*u+rad*.69*Math.sin(a),z+28.5*u+rad*.58*Math.sin(a)]);
      }
      tube(coil,.214,blue,144);
      const loops=[];
      for(let i=0;i<=49;i++){
        const a=6*Math.PI*i/49;
        loops.push([tee-9.75+2.13*Math.sin(a)+.59*Math.sin(a*.38),37.63+.67*Math.sin(2*a)-i*.008,-.56-1.56*Math.cos(a)+i*.038]);
      }
      const tail=tee-5.7;
      tube([coil[96],...loops,[tail-2.7,36.48,4.2],[tail-.6,36.27,6.9],[tail,35.58,7.68],[tail,33,7.95],[tail,28,8.16]],.21,blue,99);
      cyl(.31,2.08,'y',tail,27.61,8.16,M.rubber);
      for(let i=0;i<7;i++)cyl([.32,.37,.52,.43,.43,.52,.42][i],.32,'y',tail,26.47-i*.305,8.16,brass,i===2?6:12);
      }
      mergePart(air);
    }
    /* ---- lumber on the line ---- */
    if(opts.lumber !== false && kit.board){ const lg = kit.group(group); parts.lumber = lg;
      // As in v12, the infeed stays clear for the moving carriage.
      [[XO+10, 30.375],[XO+44, 30.375],[XO+78, 36.125]].forEach(p=>{ const c = kit.board({size:'2x6', length:p[1]}); c.position.set(p[0], TOP+.75+.03, -10+2.85); lg.add(c);
        const l = kit.label((p[1]===30.375?'30 3/8"':'36 1/8"')+'   3E-1', {w:9, h:1.2, color:'#2a2c33', align:'left'}); l.rotation.x = -Math.PI/2; l.position.set(p[0]+5.2, TOP+1.55, -10+2.85+1.6); lg.add(l); }); }
    if(lastT != null && table && table.animate) table.animate(lastT);                     // a pose asked for before the dependencies loaded
    if(window.__v && window.__v.render && pending===0 && window.__v._late){ try{ window.__v.render(); }catch(e){} }
  }
  let lastT = null;
  const api = {group, parts, animate(t){ lastT = t; if(table && table.animate) table.animate(t); },
    dims:{length:X1-X0, x0:X0, x1:X1, deckTop:TOP, wallZ:WALLZ, sawShelfTop:null, infeed:LIN, outfeed:LOUT, gap:GAP},
    notes:'Assembly. Table/cabinet/saw come from their own model files. Shelf supplied by miter-saw when present. See saw-line.notes.md.'};
  if(pending === 0) build(); else { if(window.__v) window.__v._late = true; waiters.push(build); }
  return api;
};
})();

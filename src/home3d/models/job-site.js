/* Job site: the wall panel standing on the floor deck where it goes, plumbed with two braces, and the invoice
   for the job on a board beside it.

   opts:
     spec       wall panel spec (default 3E-1)
     sheathing  true = OSB on the outside (back) face (default false)
     base       'deck' (default: 3/4 subfloor on a floor frame, as on an upper floor) | 'slab' (concrete slab)
     invoice    false = no invoice board
     po         job number on the invoice (default 'APS 2656')
     paid       0..1 a PAID stamp on the invoice (default 0)
   parts: base, wall (Group), braces, invoice.  animate(t): 0-.6 the wall tips up from lying on the deck to
   standing, .6-.8 the braces go on, .8-1 the invoice board comes in.
   Needs wall-panel.js (loaded automatically when opened alone in the viewer). */
(function(){
'use strict';
APS3D.deps = APS3D.deps || {}; APS3D.deps['job-site'] = ['wall-panel'];      // load these model files before this one
// viewer.html loads only one model file, so in the viewer (window.__v) fetch the deps first. A real page loads the files in order and skips this.
(function(){ const cs = document.currentScript, deps = APS3D.deps['job-site'].filter(n=>!APS3D.models[n]); if(!window.__v || !deps.length || !cs || !cs.onload) return; const orig = cs.onload; cs.onload = null; let i = 0;
  (function next(){ if(i >= deps.length){ orig.call(cs); return; } const s = document.createElement('script'); s.src = cs.src.replace(/[^\/]+$/, deps[i++]+'.js'); s.onload = next; s.onerror = next; document.head.appendChild(s); })(); })();

APS3D.models['job-site'] = function(T, kit, opts){
  opts = opts || {}; const F = APS3D.framing, group = new T.Group(), parts = {}; const spec = opts.spec || F.defaultSpec(), pieces = F.pieces(spec), D = pieces.depth, L = spec.length, H = spec.height;
  const slab = opts.base === 'slab', BW = L + 60, BD = 150, BH = slab ? 6 : 12.625, wallZ = -BD/2 + D/2;       // wall flush with the back edge of the floor
  // ---- base
  parts.base = new T.Group(); group.add(parts.base);
  if(slab){ const ct = kit.tex(kit.textures.concrete()); ct.wrapS = ct.wrapT = T.RepeatWrapping; ct.repeat.set(1/110, 1/110);
    kit.mesh(kit.rbox(BW, BH, BD, .5, .3), new T.MeshStandardMaterial({map:ct, color:'#c9cacd', roughness:.92}), 0, BH/2, 0, parts.base);
  } else { // floor frame: rim board all round, joists showing at the open front, 3/4 OSB subfloor on top
    const rimM = new T.MeshStandardMaterial({map:kit.woodTex(), color:'#e4d2ac', roughness:.85});
    const rim = (w,d,x,z)=>kit.mesh(new T.BoxGeometry(w, 11.875, d), rimM, x, 11.875/2, z, parts.base);
    rim(BW, 1.5, 0, -BD/2+.75); rim(BW, 1.5, 0, BD/2-.75); rim(1.5, BD-3, -BW/2+.75, 0); rim(1.5, BD-3, BW/2-.75, 0);
    const osb = F.osbTexture(T, kit); osb.repeat.set(1/48, 1/48); const tg = new T.BoxGeometry(BW, .75, BD); const uv = tg.attributes.uv, pos = tg.attributes.position; for(let i=0;i<uv.count;i++){ uv.setXY(i, pos.getX(i), Math.abs(pos.getY(i))>.37 && i>=8 && i<16 ? pos.getZ(i) : pos.getY(i)*8 + pos.getZ(i)); }
    kit.mesh(tg, new T.MeshStandardMaterial({map:osb, color:'#cfccc4', roughness:.9}), 0, 11.875+.375, 0, parts.base);
    // sheet joints
    const jm=new T.MeshBasicMaterial({color:'#6f6248',transparent:true,opacity:.79});
    const heads=[];
    for(let z=-BD/2,row=0;z<BD/2;z+=48,row++){
      const len=Math.min(48,BD/2-z);
      if(z>-BD/2)kit.mesh(new T.PlaneGeometry(BW-.4,.11).rotateX(-Math.PI/2),jm,0,BH+.012,z,parts.base,false,false);
      for(let x=-BW/2+(row%2?48:96);x<BW/2-1;x+=96)
        kit.mesh(new T.PlaneGeometry(.115,len-.1).rotateX(-Math.PI/2),jm,x,BH+.012,z+len/2,parts.base,false,false);
      for(let x=-BW/2+1;x<BW/2;x+=16)for(let dz=1;dz<len;dz+=8)heads.push([x,z+dz]);
    }
    const nails=new T.InstancedMesh(kit.cyl(.119,.05,'y',7),kit.mat.steel,heads.length);
    heads.forEach(([x,z],i)=>nails.setMatrixAt(i,new T.Matrix4().makeTranslation(x,BH-.005,z)));
    parts.base.add(nails);
  }
  // ---- wall, hinged on the inside bottom edge of its plate so it can tip up
  const hinge = parts.wall = kit.group(group, 0, BH, wallZ + D/2); const inner = new T.Group(); inner.position.set(-L/2, 0, -D/2); hinge.add(inner);
  pieces.forEach(p=>inner.add(F.boardMesh(T, kit, p)));
  if(opts.sheathing) inner.add(F.sheathing(T, kit, spec, pieces));
  const mark = kit.label(spec.id, {w:5.2, h:1.15, font:'700 86px "Courier New",monospace', color:'rgba(28,30,38,.85)', align:'left'}); mark.position.set(4.6, .76, D/2+.02); inner.add(mark);
  // ---- braces: 2x4s from high on a stud down to a cleat nailed to the deck
  parts.braces = new T.Group(); group.add(parts.braces);
  const studX = (i)=>{ const st = pieces.filter(p=>p.kind==='stud').sort((a,b)=>a.x0-b.x0); return st[Math.max(0, Math.min(st.length-1, i))]; };
  [studX(1), studX(99)].forEach((sd,i)=>{ const x = -L/2 + sd.x0 - 1.5/2 - (i?-2.25:.0) + (i?0:-.0), sx = -L/2 + (i ? sd.x1 + .75 : sd.x0 - .75);
    const top = new T.Vector3(sx, BH + 84, wallZ + D/2 - .5), foot = new T.Vector3(sx, BH + 1.75, wallZ + D/2 + 78), len = top.distanceTo(foot) + 6;
    const b = kit.board({size:[3.5,1.5], length:len}); const dir = foot.clone().sub(top).normalize(); b.quaternion.setFromUnitVectors(new T.Vector3(1,0,0), dir); b.rotateX(Math.PI/2); b.position.copy(top).addScaledVector(dir, -3); parts.braces.add(b);
    const cleat = kit.board({size:[3.5,1.5], length:18}); cleat.position.set(sx - 9, BH + .75, foot.z + 4.2); parts.braces.add(cleat);
    for(const dx of [2.3,15.7]){
      kit.mesh(kit.cyl(.17,.058,'y',10),kit.mat.steel,dx,.754,0,cleat);
      if(dx<3)kit.mesh(kit.cyl(.18,.076,'z',10),kit.mat.galv,4,0,i?-1.76:1.76,b);
    } });
  // ---- invoice on a plywood board on two stakes
  if(opts.invoice !== false){ const inv = parts.invoice = kit.group(group, BW/2 + 16, 0, 20); const st = {paid:opts.paid||0};
    const cv = kit.canvas(1020, 1320, ()=>{}), g = cv.getContext('2d'), tex = kit.tex(cv); tex.anisotropy = 16;
    const draw = ()=>{ const w = cv.width, h = cv.height, m = 84, FF = (px,wt,c)=>{ g.font = (wt||600)+' '+px+'px '+(c?'"Barlow Condensed","Arial Narrow",Arial':'Barlow,Arial'); }; g.globalAlpha = 1; g.fillStyle = '#fdfdfb'; g.fillRect(0,0,w,h); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      g.fillStyle = kit.red; g.fillRect(m, 90, 92, 92); g.fillStyle = '#fff'; FF(44,800,1); g.textAlign = 'center'; g.fillText('APS', m+46, 152); g.textAlign = 'left'; g.fillStyle = '#1e222b'; FF(44,800,1); g.fillText('ADVANCED PRECUT SYSTEMS', m+112, 132); g.fillStyle = '#6a707c'; FF(24,500); g.fillText('Wall panels · designed, cut, built and delivered', m+112, 168);
      g.fillStyle = '#1e222b'; FF(opts.homeView?153:84,800,1); g.textAlign = 'right'; g.fillText('INVOICE', w-m, opts.homeView?332:300,opts.homeView?553:w); g.textAlign = 'left'; g.fillStyle = '#6a707c'; FF(opts.homeView?31:22,600,1); g.fillText('BILL TO', m, 250); g.fillStyle = '#e4e6ea'; g.fillRect(m, 268, 330, 24); g.fillRect(m, 302, 250, 24);
      g.fillStyle = '#6a707c'; FF(opts.homeView?31:22,600,1); g.fillText('P.O.', m, 392); g.fillText('DATE', m+330, 392); g.fillText('TERMS', m+560, 392); g.fillStyle = kit.red; FF(opts.homeView?65:44,800,1); g.fillText(opts.po || 'APS 2656', m, 440,315); g.fillStyle = '#1e222b'; FF(32,600); g.fillText('12/29', m+330, 438); g.fillText('Net 30', m+560, 438);
      g.fillStyle = '#1e222b'; g.fillRect(m, 480, w-2*m, 46); g.fillStyle = '#fff'; FF(opts.homeView?31:24,700,1); g.fillText('DESCRIPTION', m+16, 512); g.textAlign = 'right'; g.fillText('AMOUNT', w-m-16, 512); g.textAlign = 'left';
      ['Wall panels per proposal, exterior and interior', 'Design and shop drawings', 'Delivery, 2 trucks', 'Approved extras'].forEach((t,i)=>{ const y = 574 + i*58; g.fillStyle = i%2 ? '#fdfdfb' : '#f3f4f6'; g.fillRect(m, y-38, w-2*m, 58); g.fillStyle = '#1e222b'; FF(opts.homeView?35:28,500); g.fillText(t, m+16, y, opts.homeView?620:w); g.fillStyle = '#dfe1e6'; g.fillRect(w-m-196, y-24, 180, 28); });
      g.strokeStyle = '#1e222b'; g.lineWidth = 3; g.strokeRect(w-m-420, 830, 420, 90); g.fillStyle = '#1e222b'; FF(34,800,1); g.fillText('TOTAL DUE', w-m-400, 888); g.fillStyle = '#dfe1e6'; g.fillRect(w-m-206, 856, 186, 40);
      g.fillStyle = '#6a707c'; FF(opts.homeView?31:22,600,1); g.fillText('HOURS: BID vs. REAL', m, 1010); [['Design',.62,.58],['Cut',.44,.47],['Panel',.86,.8],['Deliver',.3,.3]].forEach((r,i)=>{ const y = 1040 + i*52; g.fillStyle = '#1e222b'; FF(opts.homeView?32:24,500); g.fillText(r[0], m, y+24); g.fillStyle = '#d4d7dd'; g.fillRect(m+130, y+4, 560*r[1], 14); g.fillStyle = kit.red; g.fillRect(m+130, y+22, 560*r[2], 14); });
      if(st.paid > 0){ g.save(); g.translate(w-m-230, 1130); g.rotate(-.16); g.globalAlpha = Math.min(1, st.paid*1.3)*.85; g.strokeStyle = kit.red; g.fillStyle = kit.red; g.lineWidth = 9; g.strokeRect(-150,-66,300,132); FF(110,800,1); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('SENT', 0, 8); g.restore(); }
      tex.needsUpdate = true; }; draw();
    [-6.5, 6.5].forEach(x=>{ const s = kit.board({size:[3.5,1.5], length:58}); s.rotation.z = Math.PI/2; s.rotation.y = Math.PI/2; s.position.set(x, 0, -.9); inv.add(s); });
    const ply = kit.mesh(new T.BoxGeometry(17, 22, .72), new T.MeshStandardMaterial({map:kit.woodTex(), color:'#e2cfa6', roughness:.85}), 0, 49, .25, inv);
    const page = kit.mesh(new T.PlaneGeometry(8.5*1.5, 11*1.5), new T.MeshStandardMaterial({map:tex, roughness:.88}), 0, 49, .64, inv, false, true);
    [[-5.8,56.6],[5.8,56.6],[-5.8,41.4],[5.8,41.4]].forEach(p=>kit.mesh(kit.cyl(.22, .08, 'z', 12), kit.mat.galv, p[0], p[1], .67, inv, false));
    inv.rotation.y = -.3; inv.userData = {setPaid:(v)=>{ st.paid = v; draw(); }}; }
  const cl = x=>Math.max(0, Math.min(1, x)), ease = x=>x*x*(3-2*x);
  function animate(t){ const u = ease(cl(t/.6)); hinge.rotation.x = (1-u)*Math.PI/2; parts.braces.visible = t > .62; parts.braces.children.forEach((b,i)=>{ b.material && (b.visible = t > .62 + (i>1?.08:0)); }); if(parts.invoice){ const v = ease(cl((t-.8)/.2)); parts.invoice.visible = v > .001; parts.invoice.position.y = -(1-v)*20; } }
  return { group, parts, animate, dims:{base:[BW,BH,BD], wall:[L,H,D]},
    notes:'The wall is panel 3E-1 built board for board (APS3D.framing). Assumed (no photo of a job site): the floor is an OSB subfloor on a rim-board floor frame, two 2x4 braces to deck cleats, and the invoice shown as a page on a plywood board on stakes. Invoice amounts are blank bars; "hours bid vs. real" is an illustration, not real numbers.' };
};
})();

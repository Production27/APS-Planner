/* Bunk: a stack of finished wall panels lying flat, the way APS ships them.
   From the Bunk Organizer rules (Documents/bunk-organizer, HANDOFF.md + config.py): one wall per layer here,
   longest and tallest at the bottom, a 6 in forklift gap above the BOTTOM wall on two blocks 6 ft apart, the
   bottom two walls the same height and long enough to span the blocks, at most 13 ft wide, 3,000 lb a bunk.

   opts:
     walls      optional wall specs, longest first, in place of the default layers
     staticLoad batch the framing for a finished bunk that moves as one unit
     layers     number of walls in the stack, 2..6 (default 4: Karl's own exterior bunks hold 3 or 4 walls)
     sheathing  false = open framing (default true: 7/16 OSB on the outside face, which lies face up)
     bunk       bunk number on the tag (default 2)
     po         job number on the tag (default 'APS 2656')
     straps     false = no banding
     tag        false = no tag
   parts: layers[] (bottom first), blocks, dunnage, straps, tag.  animate(t): 0 = only the bottom wall and the
   blocks, 1 = fully stacked, strapped and tagged (walls land one at a time).
   Needs wall-panel.js (loaded automatically when opened alone in the viewer). */
(function(){
'use strict';
APS3D.deps = APS3D.deps || {}; APS3D.deps['bunk'] = ['wall-panel'];      // load these model files before this one
// viewer.html loads only one model file, so in the viewer (window.__v) fetch the deps first. A real page loads the files in order and skips this.
(function(){ const cs = document.currentScript, deps = APS3D.deps['bunk'].filter(n=>!APS3D.models[n]); if(!window.__v || !deps.length || !cs || !cs.onload) return; const orig = cs.onload; cs.onload = null; let i = 0;
  (function next(){ if(i >= deps.length){ orig.call(cs); return; } const s = document.createElement('script'); s.src = cs.src.replace(/[^\/]+$/, deps[i++]+'.js'); s.onload = next; s.onerror = next; document.head.appendChild(s); })(); })();

APS3D.models['bunk'] = function(T, kit, opts){
  opts = opts || {}; const F = APS3D.framing, group = new T.Group(), parts = {layers:[]}; const H = 97.125, sh = opts.sheathing !== false, TH = sh ? .4375 : 0;
  const W = (x,w,h)=>({x:x, w:w, h:h||48.25, header:'2x10', plies:2, jacks:w>50?2:1, sill:2});
  const all = [
    {id:'3E-8', length:156,   openings:[W(52,48.25)], endStuds:[1,2]},
    {id:'3E-9', length:156,   openings:[W(54,48.25)], endStuds:[2,1]},
    {id:'3E-1', length:144,   openings:[W(47,60.25)], endStuds:[1,2], vtp:[-48,-5.5]},
    {id:'3E-2', length:144,   openings:[{x:20,w:38.25,h:82.5,door:true,header:'2x10',plies:2,jacks:1}, W(86,36.25)]},
    {id:'3E-7', length:114.5, openings:[W(38,36.25)], vtpLap:5.5},
    {id:'3E-5', length:102.5, openings:[W(30,36.25)], vtpLap:5.5}
  ];
  const walls = opts.walls || all.slice(0, Math.max(2, Math.min(6, opts.layers || 4)));
  const n = walls.length, specs = walls.map(s=>Object.assign({height:H, stud:'2x6', vtpLap:0, endStuds:[1,1]}, s));
  const DUN = 3.5, GAP = 6, thickness = [], batch = []; let y = DUN;
  // dunnage under the bunk and the two forklift blocks above the bottom wall, 6 ft apart
  function supports(parent, offset, width, height, length, base){
    for(const x of [-offset, offset]){
      if(opts.staticLoad){
        // Panel Y spans the trailer, and negative panel Z points up.
        batch.push({axis:'y', x0:x-width/2, x1:x+width/2, y0:(H-length)/2, y1:(H+length)/2,
          z0:-base-height, z1:-base});
      } else {
        const b = kit.board({size:[width,height], length});
        b.rotation.y = -Math.PI/2; b.position.set(x, base+height/2, -length/2); parent.add(b);
      }
    }
  }
  parts.dunnage = new T.Group(); group.add(parts.dunnage);
  supports(parts.dunnage, 50, 3.5, DUN, H+4, 0);
  parts.blocks = new T.Group(); group.add(parts.blocks);
  const strapsAt = [-46, 46];
  specs.forEach((spec,i)=>{ const pieces = F.pieces(spec), D = pieces.depth, holder = new T.Group(); holder.rotation.x = Math.PI/2;        // panel y -> world Z, outside face up
    holder.position.set(-spec.length/2, y + D/2, -H/2);
    // One set of instances for the whole load. Keep the panel axes for the grain UVs.
    if(opts.staticLoad){
      const x = holder.position.x, z = -holder.position.y;
      for(const p of pieces) batch.push({...p, x0:p.x0+x, x1:p.x1+x, z0:p.z0+z, z1:p.z1+z});
    } else holder.add(F.instanced(T, kit, pieces, {red:false}));
    if(sh) holder.add(F.sheathing(T, kit, spec, pieces));
    // panel mark on the very top plate, which faces the front of the bunk
    const mk = kit.label(spec.id, {w:9, h:2.6, font:'700 96px "Courier New",monospace', color:'rgba(26,28,36,.86)'}); mk.position.set((i%2?1:-1)*(8+i*3), y + D/2, H/2 + .03);
    const wrap = new T.Group(); wrap.add(holder, mk); wrap.userData = {spec:spec}; group.add(wrap); parts.layers.push(wrap);
    thickness.push(D + TH); y += D + TH;
    if(i===0){ supports(parts.blocks, 36, 5.5, GAP, H, y); y += GAP; }
  });
  if(batch.length){
    const lumber = F.instanced(T, kit, batch, {red:false, groupFaces:true});
    lumber.rotation.x = Math.PI/2; lumber.position.z = -H/2; group.add(lumber);
  }
  const top = y;
  // The small seals and corner guards on the travelling loads are subpixel at the yard camera.
  const hardware = opts.staticLoad ? (w,h,d)=>new T.BoxGeometry(w,h,d) : kit.rbox;
  if(opts.straps !== false){ parts.straps = new T.Group(); group.add(parts.straps); const sm = new T.MeshStandardMaterial({color:'#15161a', roughness:.45, metalness:.3}), sw = 1.25, st = .06, z1 = H/2 + .1, z0 = -H/2 - .1;
    strapsAt.forEach(x=>{ kit.mesh(new T.BoxGeometry(sw, st, z1-z0), sm, x, top+st/2, 0, parts.straps); kit.mesh(new T.BoxGeometry(sw, st, z1-z0), sm, x, DUN-st/2-.02, 0, parts.straps);
      kit.mesh(new T.BoxGeometry(sw, top-DUN, st), sm, x, (top+DUN)/2, z1, parts.straps); kit.mesh(new T.BoxGeometry(sw, top-DUN, st), sm, x, (top+DUN)/2, z0, parts.straps);
      kit.mesh(hardware(1.6, .5, 2.2, .1), kit.mat.galv, x, top+.3, 18, parts.straps);                        // seal
      for(const dz of [-.66,0,.66])kit.mesh(new T.BoxGeometry(1.52,.065,.12),kit.mat.steel,x,top+.56,18+dz,parts.straps);
      for(const sign of [-1,1]){
        kit.mesh(hardware(3,.95,.08,.036,.018),kit.mat.galv,x,top-.435,sign*(H/2+.044),parts.straps);
        kit.mesh(hardware(3,.92,.08,.035,.016),kit.mat.galv,x,DUN+.42,sign*(H/2+.044),parts.straps);
      }
      [z1-1.6, z0+1.6].forEach(z=>kit.mesh(hardware(3, .12, 3.4, .05), kit.plastic('#c9ccd2'), x, top+.02, z, parts.straps, false)); }); }
  // the Bunk Organizer's own bunk sheet (sheets.py): letter portrait, coloured number badge (exterior blue #2361D9),
  // "Bunk n", type, yard pile box, job and "Bunk n of N", four stat boxes, the front drawing to scale, the wall table
  if(opts.tag !== false){ const ftin = v=>{ const f = Math.floor(v/12), i = Math.round((v-f*12)*8)/8; return f+"'-"+(i%1 ? Math.floor(i)+' '+(i%1*8)+'/8' : i)+'"'; };
    const wt = s=>Math.round(s.length/12*11.5);                                    // about 11.5 lb a foot: 2x6 wall, 7/16 OSB
    const scale = opts.staticLoad ? .4 : 1;
    const c = kit.canvas(850*scale, 1100*scale, (g,w,h)=>{
      g.scale(scale,scale); w /= scale; h /= scale; const SF = '"Segoe UI",Arial,sans-serif', ink = '#1F2329', grey = '#6B7280', line = '#E3E6EA', blue = '#2361D9'; g.fillStyle = '#ffffff'; g.fillRect(0,0,w,h); g.textBaseline = 'middle';
      const rr = (x,y,ww,hh,r)=>{ g.beginPath(); g.roundRect(x,y,ww,hh,r); };
      const m = 44, bn = opts.bunk||2; g.fillStyle = blue; rr(m, 40, 84, 72, 14); g.fill(); g.fillStyle = '#fff'; g.font = '800 40px '+SF; g.textAlign = 'center'; g.fillText(String(bn), m+42, 77);
      g.textAlign = 'left'; g.fillStyle = ink; g.font = '700 32px '+SF; g.fillText('Bunk '+bn, m+104, 62); g.fillStyle = '#5B6370'; g.font = '400 18px '+SF; g.fillText(specs.some(s=>s.stud==='2x4') ? 'Mixed · 3rd floor' : 'Exterior · 3rd floor', m+104, 96);
      g.strokeStyle = ink; g.lineWidth = 2.5; rr(w-m-300, 44, 92, 64, 10); g.stroke(); g.textAlign = 'center'; g.fillStyle = '#5B6370'; g.font = '400 12px '+SF; g.fillText('YARD PILE', w-m-254, 60); g.fillStyle = ink; g.font = '700 28px '+SF; g.fillText('C2', w-m-254, 88);
      g.textAlign = 'right'; g.fillStyle = '#3A414B'; g.font = '600 17px '+SF; const po = opts.po||'APS 2656'; g.fillText(opts.staticLoad ? po+' / '+String(bn).padStart(2,'0') : po, w-m, 56); g.fillStyle = grey; g.font = '400 16px '+SF; g.fillText('Bunk '+bn+' of 9', w-m, 80); g.font = '400 13px '+SF; g.fillText('made 12/09', w-m, 101);
      g.fillStyle = line; g.fillRect(m, 128, w-2*m, 2);
      const stats = [['Walls', String(specs.length)], ['Layers', String(specs.length)], ['Stack height', ftin(top - 3.5).replace(/^0'-/,'')], ['Weight', specs.reduce((a,s)=>a+wt(s),0).toLocaleString('en-US')+' lbs']];
      stats.forEach((s,i)=>{ const bw = (w-2*m-30)/4, x = m + i*(bw+10); g.strokeStyle = line; g.lineWidth = 1.5; rr(x, 146, bw, 64, 10); g.stroke(); g.textAlign = 'left'; g.fillStyle = grey; g.font = '400 13px '+SF; g.fillText(s[0], x+12, 164); g.fillStyle = ink; g.font = '700 22px '+SF; g.fillText(s[1], x+12, 192); });
      g.fillStyle = grey; g.font = '600 13px '+SF; g.fillText('HOW IT’S STACKED', m, 238);
      g.fillStyle = '#FAFBFC'; g.strokeStyle = line; rr(m, 252, w-2*m, 380, 10); g.fill(); g.stroke(); g.textAlign = 'center'; g.fillStyle = '#8A919C'; g.font = '700 12px '+SF; g.fillText('FROM THE FRONT', w/2, 272); g.fillStyle = grey; g.font = '400 13px '+SF; g.fillText('how long each wall is', w/2, 289);
      // front drawing to one scale: layers bottom up, the forklift gap with its two blocks over the bottom wall
      const ppi = (w-2*m-80)/160, x0 = w/2, yb = 600, scaleY = ppi*1.9; let yy = yb;
      specs.forEach((s,i)=>{ const ww = s.length*ppi, th = (opts.walls ? thickness[i] : 5.94)*scaleY; g.fillStyle = '#E8EFFC'; g.strokeStyle = blue; g.lineWidth = 2; g.fillRect(x0-ww/2, yy-th, ww, th); g.strokeRect(x0-ww/2, yy-th, ww, th); g.fillStyle = ink; g.font = '700 15px '+SF; g.fillText(s.id+'  '+ftin(s.length), x0, yy-th/2); yy -= th;
        if(i===0){ const gh = 6*ppi*1.9; g.fillStyle = '#C9CDD3'; [-36,36].forEach(bx=>g.fillRect(x0+bx*ppi-2.75*ppi, yy-gh, 5.5*ppi, gh)); g.fillStyle = grey; g.font = '400 12px '+SF; g.fillText('6" forklift gap', x0, yy-gh/2); yy -= gh; } });
      g.textAlign = 'left'; g.fillStyle = grey; g.font = '600 13px '+SF; g.fillText('WALLS, BOTTOM TO TOP', m, 660);
      const cols = [['Layer',m+6],['Wall',m+110],['Length',m+250],['Height',m+390],['Plate',m+530],['Weight (lbs)',w-m-6]];
      cols.forEach((cl,i)=>{ g.textAlign = i===5 ? 'right' : 'left'; g.fillStyle = grey; g.font = '600 13px '+SF; g.fillText(cl[0], cl[1], 688); }); g.fillStyle = '#CDD2D8'; g.fillRect(m, 700, w-2*m, 2);
      specs.forEach((s,i)=>{ const ry = 722 + i*34; const v = [String(i+1), s.id, ftin(s.length), '8\'-1 1/8"', s.stud, String(wt(s))];
        v.forEach((t,k)=>{ g.textAlign = k===5 ? 'right' : 'left'; g.fillStyle = ink; g.font = (k<2 ? '700 ' : '400 ')+'16px '+SF; g.fillText(t, cols[k][1], ry); }); g.fillStyle = '#EEF0F2'; g.fillRect(m, ry+15, w-2*m, 1.5); });
      g.textAlign = 'left'; });
    const tag = new T.Group(); const page = kit.decal(c, 8.5, 11, {roughness:.9}); page.material.transparent = false; page.material.depthWrite = true; tag.add(page);
    kit.mesh(new T.PlaneGeometry(9, 11.5), new T.MeshPhysicalMaterial({color:'#ffffff', transparent:true, opacity:.18, roughness:.08, clearcoat:1}), 0,0,.03, tag, false, false);
    const seamMat=kit.plastic('#c4cbd2');
    for(const sign of [-1,1]){
      kit.mesh(new T.BoxGeometry(.115,11.48,.05),seamMat,sign*4.42,0,.04,tag);
      kit.mesh(new T.BoxGeometry(8.83,.12,.05),seamMat,0,sign*5.69,.04,tag);
      kit.mesh(kit.cyl(.146,.074,'z',14),kit.mat.galv,sign*3.92,5.47,.079,tag);
      kit.mesh(kit.cyl(.066,.081,'z',10),kit.mat.slot,sign*3.92,5.47,.086,tag);
    }
    const tagX = specs[n-1].length/2 - 14;
    tag.position.set(opts.walls ? Math.min(tagX,36) : tagX, top - 6.2 - (n>4?thickness[n-1]:0), H/2 + .12); group.add(tag); parts.tag = tag; }
  const ease = x=>x<=0?0:x>=1?1:x*x*(3-2*x);
  function animate(t){ t = Math.max(0, Math.min(1, t)); const m = Math.max(1, parts.layers.length - 1); parts.layers.forEach((w,i)=>{ if(i===0){ w.position.y = 0; return; } const u = ease((t*.86 - (i-1)/m*.62)/.2); w.visible = u > .001; w.position.y = (1-u)*34; });
    if(parts.straps) parts.straps.visible = t > .86; if(parts.tag) parts.tag.visible = t > .94; }
  return { group, parts, animate, dims:{length:specs[0].length, width:H, height:top, layers:n, layerThickness:thickness[0], forkGap:GAP},
    notes:'Layer order, the 6 in fork gap above the bottom wall on blocks 6 ft apart and the 13 ft width limit are from the Bunk Organizer. Assumed (no photo): 4x4 dunnage under the bunk, 6 in tall blocks, black banding with edge protectors, a letter-size bunk sheet in a sleeve as the tag, sheathing face up.' };
};
})();

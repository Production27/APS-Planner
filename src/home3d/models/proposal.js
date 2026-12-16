/* Proposal: APS's proposal page on a letter clipboard, plus the P.O. tag that the job gets when it is sold.

   opts:
     signed   0..1 how much of the customer's signature is written (default 0)
     stamp    0..1 the SOLD stamp (default 0; 1 = fully pressed)
     po       P.O. text on the tag, e.g. 'APS 2656' (default 'APS 2656'); tag:false = no tag
     tagShown 0..1 (default 0: the tag is hidden until the job is sold)
     flat     true = lying on a desk, top edge away from the viewer (default false: standing, facing +Z)
     ext, int wall feet printed in the scope (defaults 683 / 744)
   parts: board, clip, page, tag.  setState({signed, stamp, tagShown}) redraws.
   animate(t): 0 = unsigned proposal; .0-.45 the signature is written; .45-.62 the SOLD stamp lands;
   .7-1 the P.O. tag comes in.
   No prices or customer names are shown: amounts are drawn as blank fields. */
APS3D.deps = APS3D.deps || {}; APS3D.deps['proposal'] = [];
APS3D.models['proposal'] = function(T, kit, opts){
  opts = opts || {}; const group = new T.Group(), holder = new T.Group(), parts = {}; group.add(holder);
  const st = {signed:opts.signed||0, stamp:opts.stamp||0, tagShown:opts.tagShown||0};
  const BW = 9, BH = 12.5, PW = 8.5, PH = 11, red = kit.red, darkRed = new T.Color(red).multiplyScalar(.55).getStyle();
  // ---- clipboard: hardboard with rounded corners and a low-profile steel clip
  const hb = kit.canvas(256,256,(g,w,h)=>{ g.fillStyle = '#6d5a47'; g.fillRect(0,0,w,h); for(let i=0;i<5000;i++){ const v = kit.rnd(); g.fillStyle = v>.5?'rgba(255,235,200,.07)':'rgba(30,18,8,.09)'; g.fillRect(kit.rnd()*w, kit.rnd()*h, 1+kit.rnd()*2, 1+kit.rnd()*2); } });
  const hbt = kit.tex(hb); hbt.wrapS = hbt.wrapT = T.RepeatWrapping; hbt.repeat.set(.12,.12);
  parts.board = kit.mesh(kit.extrude(kit.rshape(BW, BH, .45), .14, {bevel:.03}), new T.MeshStandardMaterial({map:hbt, roughness:.7}), 0, 0, 0, holder);
  parts.clip = kit.group(holder, 0, BH/2 - .75, .07);
  kit.mesh(kit.extrude(kit.rshape(4.2, 1.0, .25), .1, {bevel:.03}), kit.mat.alu, 0, .2, .09, parts.clip);                // base plate
  const jaw = kit.mesh(kit.extrude(kit.rshape(3.9, .7, .2), .07, {bevel:.03}), kit.mat.steel, 0, -.42, .26, parts.clip); jaw.rotation.x = .42;   // sprung jaw pressing on the paper
  kit.mesh(kit.cyl(.15, 4.0, 'x', 16), kit.mat.galv, 0, .0, .24, parts.clip);                                                   // spring barrel
  const loop = kit.mesh(kit.tube([[-.55,.45,.12],[-.5,1.0,.16],[0,1.22,.17],[.5,1.0,.16],[.55,.45,.12]], .05, {segments:24, radial:8}), kit.mat.galv, 0, 0, 0, parts.clip);
  // Paired wire springs, rubber jaw pads and domed rivets.
  for(const side of [-1,1]){
    const coil=[];
    for(let i=0;i<=64;i++){
      const a=i*Math.PI/8;
      coil.push([side*(1.09+i*.009),.182*Math.sin(a),.24+.182*Math.cos(a)]);
    }
    kit.mesh(kit.tube(coil,.026,{segments:66,radial:6}),kit.mat.galv,0,0,0,parts.clip);
    kit.mesh(kit.cyl(.108,.074,'z',14),kit.mat.galv,side*1.82,.435,.173,parts.clip);
    kit.mesh(kit.cyl(.047,.081,'z',8),kit.mat.char,side*1.82,.435,.18,parts.clip);
    kit.mesh(kit.rbox(.44,.183,.16,.06,.028),kit.mat.rubber,side*1.68,-.69,.152,parts.clip).rotation.x=.42;
  }
  const paper=new T.MeshStandardMaterial({color:'#f3f2ec',roughness:.89});
  for(const side of [-1,1])kit.mesh(new T.BoxGeometry(PW-.05,PH-.02,.009),paper,side*.034,-.383+side*.018,.079+side*.006,holder);
  // ---- the page
  const cv = kit.canvas(1020, 1320, ()=>{}), g = cv.getContext('2d'); const tex = kit.tex(cv); tex.anisotropy = 16;
  const F = (px,wt,fam)=>{ g.font = (wt||600)+' '+px+'px '+(fam||'"Barlow","Arial",sans-serif'); };
  // Measure the same cubic curves we stroke, once at model creation.
  // The return sweep and underline are part of the uninterrupted pen path.
  const pen = document.createElementNS('http://www.w3.org/2000/svg','path');
  pen.setAttribute('d', [
    'M72 1117 C119 1123 207 1040 167 1087 C145 1115 80 1148 104 1124',
    'C138 1090 211 1067 181 1100 C150 1138 125 1139 155 1117',
    'C190 1091 165 1138 193 1121 C216 1107 216 1093 201 1107',
    'C181 1126 204 1142 247 1096 C273 1068 250 1067 232 1101',
    'C203 1156 261 1094 262 1104 C263 1114 242 1133 269 1114',
    'C302 1090 269 1133 299 1117 C337 1097 363 1054 335 1079',
    'C315 1097 274 1156 321 1113 C353 1084 312 1136 350 1110',
    'C374 1094 348 1124 376 1112 C398 1103 436 1087 425 1101',
    'C411 1119 147 1144 169 1133 C198 1119 395 1135 519 1111'
  ].join(' '));
  const stroke = new Path2D(pen.getAttribute('d')), length = pen.getTotalLength();
  const penInk = kit.css('--primary', red);
  // Layout traced from APS's real Proposal.xlsx printed to PDF (two 2026 proposals compared): positions below are
  // in the PDF's 110 dpi pixels (935 x 1210 page) and scaled to the canvas with K.
  function draw(){ const w = cv.width, h = cv.height, K = w/935, BF = '"Bahnschrift","DIN Alternate","Barlow","Arial",sans-serif', AF = 'Arial,"Helvetica",sans-serif';
    g.setTransform(K,0,0,K,0,0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.fillStyle = '#ffffff'; g.fillRect(0,0,935,1210); g.textBaseline = 'alphabetic'; g.textAlign = 'left';
    const ink = '#111316', bar = '#e6e8eb';
    const T = (t,x,y,px,al,fam,wt)=>{ g.font = (wt||'400')+' '+px+'px '+(fam||BF); g.textAlign = al||'left'; g.fillStyle = ink; g.fillText(t,x,y); g.textAlign = 'left'; };
    const B = (x,y,wd,hh)=>{ g.fillStyle = bar; g.fillRect(x, y-(hh||13), wd, hh||13); };              // a filled-in field left blank on purpose
    const R = (x0,y0,x1,y1,lw)=>{ g.fillStyle = ink; g.fillRect(x0, y0, x1-x0, lw||2.4); };              // rule
    const box = (x0,y0,x1,y1,lw)=>{ g.strokeStyle = ink; g.lineWidth = lw||2.6; g.strokeRect(x0,y0,x1-x0,y1-y0); };
    // ---- logo: red triangle with the P and the grey S band, ADVANCED / PRECUT SYSTEMS
    g.save(); const lg = g.createLinearGradient(190,80,330,180); lg.addColorStop(0,red); lg.addColorStop(1,darkRed);
    g.lineJoin = 'miter'; g.strokeStyle = lg; g.lineWidth = 13; g.beginPath(); g.moveTo(255,86); g.lineTo(322,172); g.lineTo(188,172); g.closePath(); g.stroke();
    g.fillStyle = lg; g.beginPath(); g.moveTo(241,104); g.lineTo(262,104); g.quadraticCurveTo(288,106,286,124); g.quadraticCurveTo(284,140,262,141); g.lineTo(236,141); g.lineTo(242,130); g.lineTo(262,130); g.quadraticCurveTo(271,129,271,123); g.quadraticCurveTo(271,116,262,116); g.lineTo(247,116); g.lineTo(232,150); g.lineTo(219,150); g.closePath(); g.fill();
    const sg = g.createLinearGradient(220,140,320,172); sg.addColorStop(0,'#2b2d31'); sg.addColorStop(1,'#77797d'); g.fillStyle = sg;
    g.beginPath(); g.moveTo(240,146); g.lineTo(300,146); g.quadraticCurveTo(318,147,320,159); g.lineTo(304,159); g.quadraticCurveTo(302,155,296,155); g.lineTo(236,155); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(226,162); g.lineTo(300,162); g.quadraticCurveTo(323,163,325,176); g.lineTo(220,176); g.closePath(); g.fill(); g.restore();
    g.save(); g.fillStyle = red; g.font = '900 34px "Arial Black","Arial",sans-serif'; g.textAlign = 'center'; g.translate(256, 205); const aw = g.measureText('ADVANCED').width; g.scale(243/aw, 1); g.fillText('ADVANCED', 0, 0); g.restore();
    g.fillStyle = '#55585e'; g.font = '400 10.5px '+AF; g.textAlign = 'center'; g.fillText('P R E C U T   S Y S T E M S', 256, 219); g.textAlign = 'left';
    // ---- title, top right
    const titleSize = opts.homeView ? 65 : 40, titleWeight = opts.homeView ? '700' : '600';
    T('Wall Panel', 668, 127, titleSize, 'center', BF, titleWeight);
    T('Proposal', 668, opts.homeView ? 197 : 177, titleSize, 'center', BF, titleWeight);
    // At monitor scale the page is only about 210 pixels wide. Keep the
    // printed form's landmarks and the original pen coordinates.
    if(opts.homeView){
      g.fillStyle = bar; g.fillRect(51,260,832,6);
      T('Bill to',55,340,44,'left',BF,'600'); B(310,340,545,32);
      T('Project',55,438,44,'left',BF,'600'); B(310,438,545,32);
      g.fillStyle = '#35404e'; g.fillRect(51,505,832,82);
      g.fillStyle = 'white'; g.font = '700 45px '+BF;
      g.fillText('Item',75,562); g.fillText('Total',742,562);
      box(51,505,883,912,5);
      ['Wall panel design','Panel assembly','Shop drawings','Delivery'].forEach((item,i)=>{
        const y=653+i*74;
        T(item,75,y,46,'left',BF,'600'); B(717,y,133,32);
      });
      T('Acceptance',55,1010,48,'left',BF,'700');
      R(51,1140,577,0,5); T('Signature',55,1191,39);
    } else {
      // ---- sender block
      ['Advanced Precut Systems','PO Box 129','Dassel, MN 55325','production@aps-cut.com','320-221-6880'].forEach((t,i)=>T(t, 55, 242+i*21, 17));
      // ---- dates box: six rows, labels right-aligned, values centred
      box(504,223,833,353); for(let i=1;i<6;i++) R(504, 223+i*21.6-1.2, 833, 0, 2.2); g.fillStyle = ink; g.fillRect(683,223,2.6,130);
      [['Date','11/24/2026'],['Due Date','12/4/2026'],['Balance Due',null],['Remaining Balance',null],['Terms','Net 30'],['Customer PO#','']].forEach((r,i)=>{ const y = 240 + i*21.6; T(r[0], 680, y, 15.5, 'right');
        if(r[1]===null) B(708, y-1, 102, 12); else T(r[1], 760, y, 15.5, 'center', AF); });
      // ---- bill to (blank), contact (blank)
      T('Bill To:', 55, 369, 15.5); ['Company:','Street:','City, State:','Zip:'].forEach((t,i)=>{ const y = 388 + i*21; T(t, 159, y, 16.5, 'right'); R(162, y+5, 407, 0, 2.4); if(i===1||i===2) B(168, y, i===1?120:170, 11); });
      ['Contact:','Email:','Phone:','Fax:'].forEach((t,i)=>{ const y = 388 + i*21; T(t, 573, y, 16.5, 'right'); R(576, y+5, 833, 0, 2.4); if(i<2) B(582, y, i?180:110, 11); else if(i===2) T('(___) ___-____', 581, y, 15.5, 'left', AF); });
      T('Project Name / Address:', 55, 493, 16.5); R(262, 497, 833, 0, 2.4); B(430, 491, 230, 12);
      // ---- item table: grey heading row, Item / Price / Total columns, tax row
      g.fillStyle = '#7f7f7f'; g.fillRect(51, 519, 782, 20); g.fillStyle = '#fff'; g.font = '400 16px '+BF; g.textAlign = 'center'; g.fillText('Item', 315, 535); g.fillText('Price', 631, 535); g.fillText('Total', 758, 535); g.textAlign = 'left';
      box(51,519,833,921); g.fillStyle = ink; g.fillRect(576,539,2.6,382); g.fillRect(684,539,2.6,382); R(51, 897, 833, 0, 2.6);
      g.font = '400 17px '+AF; g.fillStyle = ink; g.fillText('1 Labor', 55, 559); const lw = g.measureText('1 Labor ').width; g.font = '400 14px '+AF; g.fillText('to design and build wall panels per plan dated 11/20/2026', 55+lw, 559);
      ['Panel designs include a wall by wall detailed parts list.','PDF of wall panel layout with labels provided for easy identification.','Location of framing members printed on Top/Bottom plates including','window/door/other openings.','Structural headers nailed together.','All materials, lumber to be supplied by others.','Client responsible for delivery & cost of materials/fasteners to APS.','Very top plates are cut onsite by framer.','Delivery of wall panels to Jobsite. Lift onsite required to unload.'].forEach((t,i)=>T(t, 55, 578+i*19, 14, 'left', AF));
      B(592, 559, 80, 13); T('$', 698, 559, 16, 'left', BF, '600'); B(732, 559, 92, 13);
      g.font = 'italic 400 15.5px '+BF; g.fillStyle = ink; g.textAlign = 'right'; g.fillText('Tax 6.875%', 680, 916); g.textAlign = 'left'; T('$', 698, 916, 16, 'left', BF, '600'); B(752, 915, 72, 12);
      box(504,942,833,963); g.fillStyle = ink; g.fillRect(684,942,2.6,21); T('Subtotal', 595, 959, 16.5, 'center'); T('$', 698, 959, 16, 'left', BF, '600'); B(742, 958, 82, 12);
      g.font = '400 11.3px '+AF; g.fillStyle = ink; g.fillText('precut members ', 54, 977); let ex = 54 + g.measureText('precut members ').width; g.font = '700 11.3px '+AF; g.fillText('excludes', ex, 977); ex += g.measureText('excludes').width; g.font = '400 11.3px '+AF; g.fillText(': Non-structural blocking, stair stringer/landings, sheathing, very top plate, and anything not shown in panel designs', ex, 977);
      // ---- acceptance
      T('Acceptance:', 55, 1022, 16.5); g.font = 'italic 400 16px '+BF; g.fillStyle = ink; g.fillText('Prices valid thru', 411, 1022); g.fillText('12/24/2026', 580, 1022);
      R(51, 1062, 577, 0, 3); R(685, 1062, 833, 0, 3); T('Print Name', 55, 1090, 16.5); T('Date', 687, 1090, 16.5);
      R(51, 1140, 577, 0, 3); T('Signature', 55, 1168, 16.5);
    }
    // ---- signature: one pen path on the Signature line, drawn up to st.signed
    if(st.signed > 0){
      g.save(); g.strokeStyle = penInk;
      g.lineWidth = opts.homeView ? 5 : 3.2; g.lineCap = 'round'; g.lineJoin = 'round';
      if(st.signed < 1) g.setLineDash([length*st.signed, length]);
      g.stroke(stroke); g.restore();
      if(st.signed > .96){ g.fillStyle = penInk; g.font = '500 22px "Segoe Script","Brush Script MT",cursive'; g.fillText('12/9/26', 706, 1056); } }
    // ---- SOLD stamp, over the open right side of the acceptance block
    if(st.stamp > 0){ const a = Math.min(1, st.stamp*1.4), sc = 1 + (1-st.stamp)*.35; g.save(); g.translate(opts.homeView?729:760, 1128); g.rotate(-.2); const size=sc*(opts.homeView?.88:.56); g.scale(size,size); g.globalAlpha = a*.88; g.strokeStyle = red; g.fillStyle = red; g.lineWidth = 9; g.strokeRect(-170,-74,340,148); g.lineWidth = 3; g.strokeRect(-154,-58,308,116);
      g.font = '800 120px "Barlow Condensed","Arial Narrow",Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('SOLD', 0, 8); g.restore(); g.textBaseline = 'alphabetic'; g.textAlign = 'left'; }
    g.setTransform(1,0,0,1,0,0); tex.needsUpdate = true; }
  draw();
  const pg = new T.PlaneGeometry(PW, PH, 16, 20), pp = pg.attributes.position; for(let i=0;i<pp.count;i++){ const u = pp.getX(i)/PW+.5, v = pp.getY(i)/PH+.5; const c = Math.max(0,(u-.7)/.3)*Math.max(0,(.22-v)/.22); pp.setZ(i, .22*c*c + .012*Math.sin(v*9)); } pg.computeVertexNormals();
  parts.page = kit.mesh(pg, new T.MeshStandardMaterial({map:tex, roughness:.88, side:T.DoubleSide, emissive:new T.Color(0xffffff), emissiveMap:tex, emissiveIntensity:.2}), 0, -.35, .1, holder);
  const under = kit.mesh(new T.PlaneGeometry(PW, PH), kit.mat.paper, .05, -.4, .085, holder, false, true);                        // a second sheet under it
  // ---- P.O. tag: a card with a reinforced hole and a loop of string
  if(opts.tag !== false){ const tc = kit.canvas(640, 380, (c,w,h)=>{ c.fillStyle = '#f6f4ee'; c.fillRect(0,0,w,h); c.strokeStyle = '#1e222b'; c.lineWidth = 6; c.strokeRect(22,22,w-44,h-44); c.fillStyle = '#6a707c'; c.textAlign = 'center'; c.font = '700 54px "Barlow Condensed","Arial Narrow",Arial'; c.fillText('P.O.', w/2+30, 120); c.fillStyle = red; c.font = '800 132px "Barlow Condensed","Arial Narrow",Arial'; c.fillText(opts.po || 'APS 2656', w/2+30, 262); c.fillStyle = '#6a707c'; c.font = '600 34px "Barlow Condensed","Arial Narrow",Arial'; c.fillText('JOB FOLDER · TEAMSYNC · SHOP', w/2+30, 322); });
    const tag = new T.Group(); const sh = kit.rshape(5.4, 3.2, .18); const hole = new T.Path(); hole.absarc(-2.25, 0, .16, 0, Math.PI*2, true); sh.holes.push(hole);
    kit.mesh(kit.extrude(sh, .03, {bevel:0}), new T.MeshStandardMaterial({color:'#f1eee6', roughness:.9}), 0, 0, 0, tag);
    const face = kit.decal(tc, 5.4, 3.2, {roughness:.9}); face.position.z = .02; tag.add(face);
    kit.mesh(new T.TorusGeometry(.24, .05, 8, 20), kit.mat.galv, -2.25, 0, .02, tag);
    kit.mesh(kit.tube([[-2.25,0,.03],[-3.0,.5,.05],[-3.7,.2,.04],[-3.5,-.45,.03],[-2.8,-.3,.02],[-2.25,0,.01]], .025, {segments:30, radial:6}), new T.MeshStandardMaterial({color:'#b9b2a2', roughness:.95}), 0, 0, 0, tag);
    tag.position.set(.3, -BH/2 - 2.3, .05); tag.rotation.z = -.05; holder.add(tag); parts.tag = tag; }
  function apply(){ if(parts.tag){ const u = st.tagShown; parts.tag.visible = u > .001; parts.tag.scale.setScalar(.6 + .4*u); parts.tag.position.y = -BH/2 - 2.3 - (1-u)*1.5; } }
  apply();
  if(opts.flat){ holder.rotation.x = -Math.PI/2; holder.position.y = .1; } else holder.position.y = BH/2 + (opts.tag !== false ? 4.2 : 0);
  function setState(n){ Object.assign(st, n||{}); draw(); apply(); }
  const cl = x=>Math.max(0, Math.min(1, x)), ease = x=>x*x*(3-2*x); let key = '';
  function animate(t){ const s = {signed:cl(t/.45), stamp:ease(cl((t-.45)/.17)), tagShown:ease(cl((t-.7)/.3))}; const k = [s.signed.toFixed(3), s.stamp.toFixed(3)].join(); if(k !== key){ key = k; st.signed = s.signed; st.stamp = s.stamp; draw(); } st.tagShown = s.tagShown; apply(); }
  return { group, parts, setState, animate, canvas:cv, dims:{board:[BW,BH], page:[PW,PH], tag:[5.4,3.2]},
    notes:'Letter clipboard 9 x 12 1/2 in, letter page. The page follows the real APS Proposal.xlsx (aps-hub/bids/trailside-rev1120/proposal): title Wall Panel Proposal top right, sender block and dates block, Bill To, Project Name / Address, Item / Price / Total table with the real scope wording, Tax, Subtotal, exclusions line, Acceptance with Print Name / Signature, the three notes, Bahnschrift type. Prices, customer and project are blank bars.' };
};

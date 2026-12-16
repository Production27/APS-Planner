/* Plan sheet: the job's floor plan as a 36 x 24 in drawing sheet ("Bid plan" in Bid, "Build plan" in Sold).
   The same plan data (APS3D.plan) is what building-frame.js frames, so the sheet and the 3D model always agree.

   opts:
     style    'blueprint' (slate sheet, light lines; default) | 'white' (white bond, dark lines)
     caption  text of the set stamp, e.g. 'BID PLAN' (default) or 'BUILD PLAN'
     po       job number in the title block, e.g. 'APS 2656'. '' = not assigned yet (Bid). Default ''.
     flat     true = lying on a desk (face up, bottom edge toward +Z). Default false = standing, facing +Z.
     pins     false = no push pins. Default true when standing.
     curl     0..1 how much the corners lift (default 1)
     panels   true = also print the panel marks (3E-1 ...) on the plan. Default false.
   returns parts.sheet (front face), setState({caption, po, panels, style}) to redraw, animate(t): 0 = Bid plan,
   1 = Build plan (stamp changes and the job number appears at t = .5).

   APS3D.plan: all in inches. Plan x = east, plan y = north. World: X = plan x - cx, Z = -(plan y - cy).
     outline   outside face of the exterior framing (counter-clockwise)
     panels    [{id, type:'E'|'I', stud, a:[x,y], b:[x,y], openings:[...]}]  panel x runs from a to b; the inside
               (room) face of the wall is on the RIGHT of a->b. For 'E' a-b is the outside face, for 'I' the centreline.
     spec(p)   -> framing spec for APS3D.framing.pieces
     place(p)  -> {x,z,rotY} world placement of the panel's local frame (origin at a, wall centred on its line) */
(function(){
'use strict';
const H = 97.125;
const win = (x,w,h,extra)=>Object.assign({x:x, w:w, h:h, header:'2x10', plies:2, jacks:w>50?2:1, sill:2}, extra||{});
const door = (x,w,extra)=>Object.assign({x:x, w:w, h:82.5, door:true, header:'2x10', plies:2, jacks:1}, extra||{});
const idoor = (x,w)=>({x:x, w:w||38.5, h:82.5, head:82.5, door:true, flat:true, jacks:0});
APS3D.deps = APS3D.deps || {}; APS3D.deps['plan-sheet'] = [];
const plan = APS3D.plan = {
  drawSheet:function(g,W,Hc,st){ return drawSheet(g,W,Hc,st); },
  po:'APS 2656', sheet:'A2', title:'FLOOR PLAN', scale:'1/2" = 1\'-0"', height:H, cx:240, cy:168,
  outline:[[0,0],[480,0],[480,216],[312,216],[312,336],[0,336]],
  rooms:[['LIVING',93,105],['KITCHEN',258,165],['BATH',258,58],['BEDROOM 1',405,105],['BEDROOM 2',80,278],['BEDROOM 3',238,278]],
  grids:{x:[[0,'1'],[186,'2'],[312,'3'],[480,'4']], y:[[0,'A'],[216,'B'],[336,'C']]},
  panels:[
    // exterior, clockwise as seen from above so the inside is on the right of a->b. East-west walls run through.
    {id:'3E-1',  type:'E', stud:'2x6', a:[144,0],   b:[0,0],     vtp:[-48,-5.5], endStuds:[1,2], openings:[win(47,60.25,48.25)]},
    {id:'3E-2',  type:'E', stud:'2x6', a:[288,0],   b:[144,0],   vtp:[-48,-48],     endStuds:[1,1], vtpGaps:[[100.25,103.75]], openings:[door(30,38.25)]},
    {id:'3E-3',  type:'E', stud:'2x6', a:[480,0],   b:[288,0],   vtp:[-5.5,-48],     endStuds:[2,1], vtpGaps:[[148.25,151.75]], openings:[win(58,72.25,60.25,{jacks:2})]},
    {id:'3E-4',  type:'E', stud:'2x6', a:[480,108], b:[480,5.5], vtp:[-48,5.5],  endStuds:[1,1], openings:[win(34,36.25,48.25)]},
    {id:'3E-5',  type:'E', stud:'2x6', a:[480,210.5],b:[480,108],vtp:[5.5,-48],   endStuds:[1,1], openings:[win(30,36.25,48.25)]},
    {id:'3E-6',  type:'E', stud:'2x6', a:[306.5,216],b:[480,216],vtp:[-5.5,-5.5],     endStuds:[2,2], vtpGaps:[[21.75,25.25]], openings:[win(60,60.25,48.25)]},
    {id:'3E-7',  type:'E', stud:'2x6', a:[312,330.5],b:[312,216],vtp:[5.5,5.5],  endStuds:[1,1], openings:[win(38,36.25,48.25)]},
    {id:'3E-8',  type:'E', stud:'2x6', a:[156,336], b:[312,336], vtp:[-48,-5.5],     endStuds:[1,2], openings:[win(52,48.25,48.25,{jacks:1})]},
    {id:'3E-9',  type:'E', stud:'2x6', a:[0,336],   b:[156,336], vtp:[-5.5,-48],     endStuds:[2,1], openings:[win(54,48.25,48.25,{jacks:1})]},
    {id:'3E-10', type:'E', stud:'2x6', a:[0,168],   b:[0,330.5], vtp:[-48,5.5],   endStuds:[1,1], vtpGaps:[[43.5,47]], openings:[win(88,36.25,48.25)]},
    {id:'3E-11', type:'E', stud:'2x6', a:[0,5.5],   b:[0,168],   vtp:[5.5,-48],  endStuds:[1,1], openings:[win(44,72.25,36.25,{jacks:2, head:83.375})]},
    // interior 2x4 partitions (centrelines)
    {id:'3I-1',  type:'I', stud:'2x4', a:[186,5.5],   b:[186,211.5], vtp:[5.5,3.5], vtpGaps:[[104.75,108.25]], openings:[idoor(150)]},
    {id:'3I-2',  type:'I', stud:'2x4', a:[5.5,213.25],b:[160,213.25],vtp:[5.5,-48], openings:[idoor(96)]},
    {id:'3I-3',  type:'I', stud:'2x4', a:[160,213.25],b:[306.5,213.25],vtp:[-48,0], vtpGaps:[[24.25,27.75]], openings:[idoor(60)]},
    {id:'3I-4',  type:'I', stud:'2x4', a:[330,210.5], b:[330,5.5],   vtp:[5.5,5.5], vtpGaps:[[96.75,100.25]], openings:[idoor(22)]},
    {id:'3I-5',  type:'I', stud:'2x4', a:[187.75,112],b:[328.25,112],vtp:[3.5,3.5], openings:[idoor(92, 32.5)]},
    {id:'3I-6',  type:'I', stud:'2x4', a:[160,330.5], b:[160,215],   vtp:[5.5,3.5], openings:[]}
  ],
  len(p){ return Math.hypot(p.b[0]-p.a[0], p.b[1]-p.a[1]); },
  depth(p){ return p.stud==='2x4' ? 3.5 : 5.5; },
  spec(p){ return {id:p.id, length:plan.len(p), height:H, stud:p.stud, vtpLap:p.vtpLap||0, vtp:p.vtp, vtpGaps:p.vtpGaps, endStuds:p.endStuds||[1,1], openings:p.openings||[]}; },
  dir(p){ const L = plan.len(p); return [(p.b[0]-p.a[0])/L, (p.b[1]-p.a[1])/L]; },
  inside(p){ const d = plan.dir(p); return [d[1], -d[0]]; },
  // wall rectangle in plan: [start-outer, end-outer, end-inner, start-inner]
  rect(p){ const d = plan.dir(p), n = plan.inside(p), D = plan.depth(p), o = p.type==='E' ? 0 : -D/2; const A = [p.a[0]+n[0]*o, p.a[1]+n[1]*o], B = [p.b[0]+n[0]*o, p.b[1]+n[1]*o];
    return [A, B, [B[0]+n[0]*D, B[1]+n[1]*D], [A[0]+n[0]*D, A[1]+n[1]*D]]; },
  place(p){ const d = plan.dir(p), n = plan.inside(p), D = plan.depth(p), o = p.type==='E' ? D/2 : 0;
    return { x:p.a[0]+n[0]*o-plan.cx, z:-(p.a[1]+n[1]*o-plan.cy), rotY:Math.atan2(d[1], d[0]) }; }   // local x -> world (d.x,0,-d.y)
};

const ftin = v=>{ let f = Math.floor(v/12), i = Math.round((v-f*12)*2)/2; if(i>=12){ f++; i-=12; } const whole = Math.floor(i), half = i-whole; return f+"'-"+whole+(half?' 1/2':'')+'"'; };

function drawSheet(g, W, Hc, st){
  const bp = st.style !== 'white'; const bg = bp ? '#56688a' : '#f7f6f1', ink = bp ? '#f3f6fb' : '#1c2230', faint = bp ? 'rgba(235,242,255,.10)' : 'rgba(20,30,50,.07)', mid = bp ? 'rgba(235,242,255,.55)' : 'rgba(28,34,48,.6)', poche = bp ? 'rgba(235,242,255,.30)' : 'rgba(28,34,48,.28)', red = bp ? (st.redLight||st.red) : st.red;
  const ppi = W/36; g.fillStyle = bg; g.fillRect(0,0,W,Hc);
  if(bp){ const lg = g.createLinearGradient(0,0,W,Hc); lg.addColorStop(0,'rgba(255,255,255,.06)'); lg.addColorStop(1,'rgba(0,0,0,.10)'); g.fillStyle = lg; g.fillRect(0,0,W,Hc); }
  g.strokeStyle = faint; g.lineWidth = 1; for(let x=ppi; x<W; x+=ppi){ g.beginPath(); g.moveTo(x,0); g.lineTo(x,Hc); g.stroke(); } for(let y=ppi; y<Hc; y+=ppi){ g.beginPath(); g.moveTo(0,y); g.lineTo(W,y); g.stroke(); }
  const font = (px,wt)=>{ g.font = (wt||600)+' '+Math.round(px*1.3)+'px "Barlow Condensed","Arial Narrow",Arial,sans-serif'; };
  // border and title block strip
  const m = ppi*.6, tbw = ppi*5.2, bx0 = m, by0 = m, bx1 = W-m, by1 = Hc-m, tx0 = bx1 - tbw;
  g.strokeStyle = ink; g.lineWidth = 5; g.strokeRect(bx0,by0,bx1-bx0,by1-by0); g.lineWidth = 2; g.strokeRect(bx0+10,by0+10,bx1-bx0-20,by1-by0-20);
  g.lineWidth = 3; g.beginPath(); g.moveTo(tx0,by0+10); g.lineTo(tx0,by1-10); g.stroke();
  // ---- plan, 1/2" = 1'-0"
  const s = ppi/24, pw = 480*s, ph = 336*s, ox = bx0 + (tx0-bx0-pw)/2 + ppi*.5, oy = by0 + (by1-by0-ph)/2 + ppi*.55;
  const X = x=>ox + x*s, Y = y=>oy + (336-y)*s;
  plan.map = {u0:ox/W, v0:oy/Hc, su:480*s/W, sv:336*s/Hc, scale:24, sheetW:36, sheetH:24};   // where the plan sits on the sheet (fractions)
  // grid lines and bubbles
  g.setLineDash([18,8,4,8]); g.strokeStyle = mid; g.lineWidth = 1.5; const br = ppi*.36;
  plan.grids.x.forEach(q=>{ g.beginPath(); g.moveTo(X(q[0]), Y(336)-ppi*2.2); g.lineTo(X(q[0]), Y(0)+ppi*.5); g.stroke(); });
  plan.grids.y.forEach(q=>{ g.beginPath(); g.moveTo(X(0)-ppi*2.2, Y(q[0])); g.lineTo(X(480)+ppi*.5, Y(q[0])); g.stroke(); });
  g.setLineDash([]); g.textAlign = 'center'; g.textBaseline = 'middle';
  const bubble = (x,y,t)=>{ g.fillStyle = bg; g.beginPath(); g.arc(x,y,br,0,7); g.fill(); g.strokeStyle = ink; g.lineWidth = 2.5; g.stroke(); g.fillStyle = ink; font(br*.95,700); g.fillText(t,x,y+2); };
  plan.grids.x.forEach(q=>bubble(X(q[0]), Y(336)-ppi*2.2-br, q[1])); plan.grids.y.forEach(q=>bubble(X(0)-ppi*2.2-br, Y(q[0]), q[1]));
  // walls: poche fill + outline, openings cut out
  const P = (pt)=>[X(pt[0]), Y(pt[1])];
  plan.panels.forEach(p=>{ const r = plan.rect(p).map(P); g.fillStyle = poche; g.strokeStyle = ink; g.lineWidth = st.homeView ? 5 : p.type==='E' ? 3.2 : 2.4; g.beginPath(); r.forEach((q,i)=>i?g.lineTo(q[0],q[1]):g.moveTo(q[0],q[1])); g.closePath(); g.fill(); g.stroke(); });
  plan.panels.forEach(p=>{ const d = plan.dir(p), n = plan.inside(p), D = plan.depth(p), o = p.type==='E' ? 0 : -D/2;
    const at = (x,z)=>P([p.a[0]+d[0]*x+n[0]*(o+z), p.a[1]+d[1]*x+n[1]*(o+z)]);
    (p.openings||[]).forEach(op=>{ const c = [at(op.x,-.6), at(op.x+op.w,-.6), at(op.x+op.w,D+.6), at(op.x,D+.6)];
      g.fillStyle = bg; g.beginPath(); c.forEach((q,i)=>i?g.lineTo(q[0],q[1]):g.moveTo(q[0],q[1])); g.closePath(); g.fill(); if(bp){ g.fillStyle = 'rgba(255,255,255,.03)'; g.fill(); }
      g.strokeStyle = ink; g.lineWidth = 2.4; const seg = (a,b)=>{ g.beginPath(); g.moveTo(a[0],a[1]); g.lineTo(b[0],b[1]); g.stroke(); };
      seg(at(op.x,0), at(op.x,D)); seg(at(op.x+op.w,0), at(op.x+op.w,D));
      if(op.door){ // leaf swung 90 degrees into the room, with its arc
        const hinge = at(op.x, D), tip = at(op.x, D+op.w), strike = at(op.x+op.w, D); g.lineWidth = 3; seg(hinge, tip); g.lineWidth = st.homeView ? 4 : 1.6; g.strokeStyle = mid;
        const a0 = Math.atan2(tip[1]-hinge[1], tip[0]-hinge[0]), a1 = Math.atan2(strike[1]-hinge[1], strike[0]-hinge[0]); let da = a1-a0; while(da>Math.PI) da-=2*Math.PI; while(da<-Math.PI) da+=2*Math.PI;
        g.beginPath(); g.arc(hinge[0],hinge[1], op.w*s, a0, a1, da<0); g.stroke(); if(p.type==='E'){ g.strokeStyle = ink; g.lineWidth = 2; seg(at(op.x,0), at(op.x+op.w,0)); }
      } else { g.lineWidth = 1.8; seg(at(op.x,0), at(op.x+op.w,0)); seg(at(op.x,D), at(op.x+op.w,D)); g.lineWidth = 2.6; seg(at(op.x,D*.5), at(op.x+op.w,D*.5)); }
    });
    if(st.panels){ const mid2 = at(plan.len(p)/2, p.type==='E' ? -13 : D/2), horiz = Math.abs(d[0])>.5; g.save(); g.translate(mid2[0],mid2[1]); if(!horiz) g.rotate(-Math.PI/2);
      font(ppi*.3,700); const tw = g.measureText(p.id).width+16; g.fillStyle = bg; g.fillRect(-tw/2,-ppi*.2,tw,ppi*.4); g.fillStyle = p.id==='3E-1' ? red : ink; g.fillText(p.id,0,2); g.restore(); }
  });
  // room names
  g.fillStyle = ink;
  font(ppi*(st.homeView ? .73 : .36),700);
  plan.rooms.forEach(([name,x,y])=>{
    // Clear the door swings with the larger monitor lettering.
    g.fillText(name, X(x), Y(st.homeView && name==='KITCHEN' ? 141 : y));
  });
  if(!st.homeView){
    g.fillStyle = mid; font(ppi*.24,500);
    plan.rooms.forEach(r=>g.fillText("8'-1 1/8\" CLG.", X(r[1]), Y(r[2])+ppi*.38));
  }
  // dimension strings
  const dim = (x0,y0,x1,y1,off,txt,col)=>{ const horiz = Math.abs(y1-y0) < 1; g.strokeStyle = col||ink; g.fillStyle = col||ink; g.lineWidth = 1.8;
    const a = horiz ? [X(x0), Y(y0)+off] : [X(x0)+off, Y(y0)], b = horiz ? [X(x1), Y(y1)+off] : [X(x1)+off, Y(y1)];
    g.beginPath(); g.moveTo(a[0],a[1]); g.lineTo(b[0],b[1]); g.stroke();
    [[a,[x0,y0]],[b,[x1,y1]]].forEach(q=>{ const e = q[0], w = P(q[1]); g.lineWidth = 1.2; g.beginPath(); if(horiz){ g.moveTo(e[0], w[1]+Math.sign(off)*ppi*.12); g.lineTo(e[0], e[1]+Math.sign(off)*ppi*.1); } else { g.moveTo(w[0]+Math.sign(off)*ppi*.12, e[1]); g.lineTo(e[0]+Math.sign(off)*ppi*.1, e[1]); } g.stroke();
      g.lineWidth = 3; g.beginPath(); g.moveTo(e[0]-ppi*.07, e[1]+ppi*.07); g.lineTo(e[0]+ppi*.07, e[1]-ppi*.07); g.stroke(); });
    g.save(); g.translate((a[0]+b[0])/2, (a[1]+b[1])/2); if(!horiz) g.rotate(-Math.PI/2); font(ppi*.3,600); g.textBaseline = 'bottom'; g.fillText(txt, 0, -4); g.restore(); g.textBaseline = 'middle'; };
  const o1 = ppi*.75, o2 = ppi*1.4;
  dim(0,0,186,0,o1,ftin(186)); dim(186,0,330,0,o1,ftin(144)); dim(330,0,480,0,o1,ftin(150)); dim(0,0,480,0,o2,ftin(480),red);
  dim(0,336,312,336,-o1,ftin(312)); dim(312,336,480,336,-o1,ftin(168));
  dim(0,0,0,216,-o1,ftin(216)); dim(0,216,0,336,-o1,ftin(120)); dim(0,0,0,336,-o2,ftin(336));
  dim(480,0,480,216,o1,ftin(216));
  // drawing title under the plan
  g.textAlign = 'left'; g.fillStyle = ink; font(ppi*.5,800); const ty = Y(0)+ppi*2.25; g.fillText(plan.title, X(0), ty); const tw = g.measureText(plan.title).width;
  g.lineWidth = 4; g.strokeStyle = ink; g.beginPath(); g.moveTo(X(0), ty+ppi*.34); g.lineTo(X(0)+tw+ppi*2.4, ty+ppi*.34); g.stroke(); g.fillStyle = mid; font(ppi*.27,600); g.fillText('SCALE: '+plan.scale, X(0), ty+ppi*.62);
  // A drawn scale survives resizing and is derived from the actual plan transform.
  g.save();
  const scaleX=X(306),scaleY=ty+.14*ppi,unit=48*s;
  g.strokeStyle=ink;g.fillStyle=ink;g.textAlign='center';g.lineWidth=1.6;font(ppi*.215,600);
  for(let j=0;j<=3;j++){
    if(j<3){g.strokeRect(scaleX+j*unit,scaleY,unit,.16*ppi);if(j%2===0)g.fillRect(scaleX+j*unit,scaleY,unit,.16*ppi)}
    g.fillText(j===3?'12 FT':String(j*4),scaleX+j*unit,scaleY-.21*ppi);
  }
  g.restore();
  // north arrow
  const nx = tx0 - ppi*1.3, ny = by0 + ppi*1.4; g.strokeStyle = ink; g.lineWidth = 2.5; g.beginPath(); g.arc(nx,ny,ppi*.42,0,7); g.stroke(); g.fillStyle = ink; g.beginPath(); g.moveTo(nx,ny-ppi*.6); g.lineTo(nx+ppi*.16,ny+ppi*.2); g.lineTo(nx,ny+ppi*.08); g.lineTo(nx-ppi*.16,ny+ppi*.2); g.closePath(); g.fill(); g.textAlign = 'center'; font(ppi*.3,800); g.fillText('N', nx, ny-ppi*.85);
  // ---- title block
  const cx = tx0 + tbw/2, row = (y,h)=>{ g.strokeStyle = ink; g.lineWidth = 2; g.beginPath(); g.moveTo(tx0, y); g.lineTo(bx1-10, y); g.stroke(); };
  g.textAlign = 'center'; g.fillStyle = ink; let y = by0 + ppi*.9; font(ppi*.34,700); g.fillStyle = mid; g.fillText('PROJECT', cx, y); y += ppi*.6; g.fillStyle = ink; font(ppi*.44,800); g.fillText('NEW RESIDENCE', cx, y); y += ppi*.55; font(ppi*.3,500); g.fillStyle = mid; g.fillText('WOOD FRAMED · 1 STORY', cx, y);
  y += ppi*.7; row(y); // set stamp
  y += ppi*.5; const sw = tbw - ppi*.9, shh = ppi*1.5; g.strokeStyle = red; g.lineWidth = 5; g.strokeRect(cx-sw/2, y, sw, shh); g.lineWidth = 1.6; g.strokeRect(cx-sw/2+9, y+9, sw-18, shh-18); g.fillStyle = red; font(ppi*.6,800); { const cap = st.caption||'BID PLAN', tw = g.measureText(cap).width, k = Math.min(1, (sw-ppi*.7)/tw); g.save(); g.translate(cx, y+shh/2+3); g.scale(k, 1); g.fillText(cap, 0, 0); g.restore(); } y += shh + ppi*.5; row(y);
  // revisions
  g.fillStyle = mid; font(ppi*.26,600); g.textAlign = 'left'; g.fillText('NO.   DATE        REVISION', tx0+ppi*.3, y+ppi*.4); for(let i=1;i<=5;i++){ g.strokeStyle = faint.replace('.10','.35').replace('.07','.3'); g.lineWidth = 1.2; g.beginPath(); g.moveTo(tx0+ppi*.25, y+ppi*.4+i*ppi*.5); g.lineTo(bx1-ppi*.3, y+ppi*.4+i*ppi*.5); g.stroke(); }
  g.fillStyle = ink; font(ppi*.27,500); g.fillText('1      11/20       ISSUED FOR BID', tx0+ppi*.3, y+ppi*.75); if(st.po){ g.fillText('2      12/09       FOR FRAMING', tx0+ppi*.3, y+ppi*1.25); }
  // Panel takeoff follows this sheet's geometry in both bid and build states.
  const counts=['E','I'].map(type=>{
    const set=plan.panels.filter(p=>p.type===type),open=set.flatMap(p=>p.openings||[]);
    return [type==='E'?'Exterior':'Interior',set.length,open.filter(a=>!a.door).length,open.filter(a=>a.door).length];
  });
  g.save();const yy=y+ppi*3.45;row(yy);row(yy+ppi*3.04);
  g.textAlign='center';g.fillStyle=ink;font(ppi*.281,700);g.fillText('PANEL SUMMARY',cx,yy+.43*ppi);
  [['Wall','Panels','Win.','Doors'],...counts].forEach((r,i)=>{
    g.fillStyle=i?ink:mid;font(ppi*.206,i?600:700);
    r.forEach((v,j)=>g.fillText(String(v),tx0+ppi*[.93,2.28,3.43,4.51][j],yy+ppi*(1.1+i*.7)));
  });g.restore();
  // bottom cells: job number, sheet name, sheet number
  g.textAlign = 'center'; let yb = by1 - ppi*3.1; row(yb); g.fillStyle = mid; font(ppi*.26,600); g.fillText('SHEET', cx, yb+ppi*.38); g.fillStyle = ink; font(ppi*1.5,800); g.fillText(plan.sheet, cx, yb+ppi*1.65);
  yb -= ppi*1.5; row(yb); g.fillStyle = mid; font(ppi*.26,600); g.fillText('DRAWING', cx, yb+ppi*.38); g.fillStyle = ink; font(ppi*.5,800); g.fillText(plan.title, cx, yb+ppi*.98);
  yb -= ppi*1.6; row(yb); g.fillStyle = mid; font(ppi*.26,600); g.fillText('JOB NO.', cx, yb+ppi*.38); if(st.po){ g.fillStyle = red; font(ppi*.66,800); g.fillText(st.po, cx, yb+ppi*1.05); } else { g.fillStyle = mid; font(ppi*.5,600); g.fillText('—', cx, yb+ppi*1.0); }
}

APS3D.models['plan-sheet'] = function(T, kit, opts){
  opts = opts || {}; const SW = 36, SH = 24, group = new T.Group(), parts = {}; const st = {homeView:opts.homeView, style:opts.style||'blueprint', caption:opts.caption||'BID PLAN', po:opts.po||'', panels:!!opts.panels, red:kit.red, redLight:'#'+new T.Color(kit.red).lerp(new T.Color('#ffffff'),.42).getHexString()};
  const cv = kit.canvas(3072, 2048, (g,w,h)=>drawSheet(g,w,h,st)); const tex = kit.tex(cv); tex.anisotropy = 16;
  const curl = opts.curl==null ? 1 : opts.curl; const geo = new T.PlaneGeometry(SW, SH, 48, 32), pos = geo.attributes.position;
  for(let i=0;i<pos.count;i++){ const u = pos.getX(i)/SW+.5, v = pos.getY(i)/SH+.5; const c1 = Math.max(0,(u-.72)/.28)*Math.max(0,(.34-v)/.34), c2 = Math.max(0,(.2-u)/.2)*Math.max(0,(v-.78)/.22), c3 = Math.max(0,(u-.85)/.15)*Math.max(0,(v-.85)/.15);
    pos.setZ(i, curl*(1.5*c1*c1 + .7*c2*c2 + .5*c3*c3) + .015*Math.sin(u*7)*Math.sin(v*5)*curl); }
  geo.computeVertexNormals();
  const holder = new T.Group(); group.add(holder);
  parts.sheet = kit.mesh(geo, new T.MeshStandardMaterial({map:tex, roughness:.82, metalness:0}), 0,0,0, holder);
  parts.back = kit.mesh(geo, new T.MeshStandardMaterial({color:st.style==='white'?'#f4f3ee':'#e9ecf1', roughness:.9, side:T.BackSide}), 0,0,0, holder, false, false);
  if(opts.pins !== false && !opts.flat){ parts.pins = new T.Group(); holder.add(parts.pins);
    [[-SW/2+.9, SH/2-.9], [SW/2-.9, SH/2-.9], [-SW/2+.9, -SH/2+.9]].forEach(p=>{ const pin = kit.group(parts.pins, p[0], p[1], .05);
      kit.mesh(kit.lathe([[0,0],[.26,0],[.3,.06],[.16,.12],[.12,.34],[.24,.42],[.24,.5],[0,.52]], 20).rotateX(Math.PI/2), kit.plastic(kit.red,{roughness:.35}), 0,0,0, pin); }); }
  if(opts.flat){ holder.rotation.x = -Math.PI/2; holder.position.y = .03; } else holder.position.y = SH/2;
  function setState(n){ Object.assign(st, n||{}); drawSheet(cv.getContext('2d'), cv.width, cv.height, st); tex.needsUpdate = true; }
  let last = -1; function animate(t){ const s = t >= .5 ? 1 : 0; if(s !== last){ last = s; setState(s ? {caption:'BUILD PLAN', po:opts.po || plan.po} : {caption:'BID PLAN', po:''}); } }
  return { group, parts, setState, animate, canvas:cv, dims:{w:SW, h:SH}, notes:'ARCH D half size (36 x 24 in) sheet, plan drawn at 1/2 in = 1 ft from APS3D.plan (40 ft x 28 ft L-shaped house, 2x6 exterior, 2x4 partitions). The project name and revision dates are placeholders.' };
};
})();

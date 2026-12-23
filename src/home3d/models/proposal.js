// Only the animated page is shown, composited onto the Home monitor.
APS3D.models['proposal'] = function(T,kit){
  // Preserve the grain on the later wall panels. The old clipboard texture
  // consumed five samples per speck from the kit's seeded sequence.
  for(let i=0;i<5000*5;i++)kit.rnd();
  const st={signed:0,stamp:0};
  const red=kit.red, darkRed=new T.Color(red).multiplyScalar(.55).getStyle();
  const cv = kit.canvas(1020, 1320, ()=>{}), g = cv.getContext('2d');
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
    const titleSize = 65, titleWeight = '700';
    T('Wall Panel', 668, 127, titleSize, 'center', BF, titleWeight);
    T('Proposal', 668, 197, titleSize, 'center', BF, titleWeight);
    // At monitor scale the page is only about 210 pixels wide. Keep the
    // printed form's landmarks and the original pen coordinates.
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
    // ---- signature: one pen path on the Signature line, drawn up to st.signed
    if(st.signed > 0){
      g.save(); g.strokeStyle = penInk;
      g.lineWidth = 5; g.lineCap = 'round'; g.lineJoin = 'round';
      if(st.signed < 1) g.setLineDash([length*st.signed, length]);
      g.stroke(stroke); g.restore();
      if(st.signed > .96){ g.fillStyle = penInk; g.font = '500 22px "Segoe Script","Brush Script MT",cursive'; g.fillText('12/9/26', 706, 1056); } }
    // ---- SOLD stamp, over the open right side of the acceptance block
    if(st.stamp > 0){ const a = Math.min(1, st.stamp*1.4), sc = 1 + (1-st.stamp)*.35; g.save(); g.translate(729, 1128); g.rotate(-.2); const size=sc*.88; g.scale(size,size); g.globalAlpha = a*.88; g.strokeStyle = red; g.fillStyle = red; g.lineWidth = 9; g.strokeRect(-170,-74,340,148); g.lineWidth = 3; g.strokeRect(-154,-58,308,116);
      g.font = '800 120px "Barlow Condensed","Arial Narrow",Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('SOLD', 0, 8); g.restore(); g.textBaseline = 'alphabetic'; g.textAlign = 'left'; }
    g.setTransform(1,0,0,1,0,0); }
  draw();
  const cl = x=>Math.max(0, Math.min(1, x)), ease = x=>x*x*(3-2*x); let key = '';
  function animate(t){ const s = {signed:cl(t/.45), stamp:ease(cl((t-.45)/.17))}; const k = [s.signed.toFixed(3), s.stamp.toFixed(3)].join(); if(k !== key){ key = k; st.signed = s.signed; st.stamp = s.stamp; draw(); } }
  return {canvas:cv, animate};
};

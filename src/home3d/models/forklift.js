/* APS forklift: Karl's Nissan (Platinum II family, LPG, 7.00-15 drive / 6.50-10 steer tyres), silver body, dark
   grey overhead guard and triple-stage mast, red stripe, shaft carriage with two tall outer posts.
   References (Karl's own truck, these govern): refs/forklift.jpg (front three-quarter, operator's right side),
   refs/new-1215/forklift-right-side.jpg (true side, traced to the inch), refs/new-1215/forklift-rear-left.jpg (rear).
   Side profile measured on forklift-right-side.jpg at 20.75 px per inch (wheelbase 63.8 in). Units inches.
   Forks face +Z; the operator's right side is -X. See forklift.notes.md.
   opts: {lift:0..1, tilt:deg (+ forward), steer:deg, roll:rad, clean:true (default, like new; clean:false adds light dust)}
   animate(t): t 0..1 = forks on the floor .. full triple-stage lift (free lift first, then the stages).
   Returned object also has pose({lift,tilt,steer,roll}).
   parts: body, counterweight, hood, cowl, guard, seat, tank, mast, mastMid, mastInner, carriage, forks,
          wheelFL, wheelFR, wheelRL, wheelRR, steerL, steerR, tiltL, tiltR */
APS3D.models['forklift'] = function(T, kit, opts){
  opts = opts || {}; const M = kit.mat, mesh = kit.mesh, PI = Math.PI, DUST = opts.clean === false;
  const group = new T.Group(), parts = {};
  // Tight edge breaks need fewer curve samples than the broad cushion corners.
  const standardBox=kit.rbox;
  kit=Object.create(kit);
  kit.rbox=(w,h,d,r=.25,b=Math.min(r,.25))=>{
    if(r>.46)return standardBox(w,h,d,r,b);
    b=Math.min(b,w/2-.01,h/2-.01,d/2-.01);
    return new T.ExtrudeGeometry(kit.rshape(w-2*b,h-2*b,Math.max(r-b,.01)),{
      depth:d-2*b,bevelEnabled:true,bevelSize:b,bevelThickness:b,bevelSegments:2,curveSegments:2
    }).center();
  };
  /* ---- dimensions (measured on Karl's side photo; wheelbase is the scale) ---- */
  const WB = 63.8, FR = 14.15, FW = 7.8, RR = 11, RW = 6.4, FTRK = 37, RTRK = 36.4;
  const REAR = -78.6, G = 80.4, MAST_H = 86.5, FORK_L = 48, FORK_W = 4, FORK_T = 1.75, HW = 21.2;
  const truck = kit.group(group, 0, 0, 3.5);          // local frame: front axle at z=0; footprint centred on the origin

  /* ---- materials (clean, like new) ---- */
  const silver = kit.paint('#bcbec0', {metalness:.3, roughness:.42, clearcoat:.4, clearcoatRoughness:.4});
  silver.emissive.setHex(0x525456);
  const silverV = silver.clone(); silverV.vertexColors = true;
  const blk = new T.MeshPhysicalMaterial({color:'#3b3c41', roughness:.6, metalness:.2, clearcoat:.2, clearcoatRoughness:.6});
  const blk2 = new T.MeshPhysicalMaterial({color:'#2f3034', roughness:.55, metalness:.2, clearcoat:.3, clearcoatRoughness:.5});
  const mastBlk = new T.MeshStandardMaterial({color:'#4a4b50', roughness:.66, metalness:.35, vertexColors:true});
  const mastPlain = new T.MeshStandardMaterial({color:'#36373b', roughness:.66, metalness:.35});
  const dkPlastic = kit.plastic('#303136', {roughness:.7});
  const vinyl = new T.MeshPhysicalMaterial({color:'#17181b', roughness:.45, metalness:0, clearcoat:.3, clearcoatRoughness:.45});
  const rimMat = new T.MeshStandardMaterial({color:'#c4c4bf', roughness:.5, metalness:.3}), rimDk = new T.MeshStandardMaterial({color:'#8e8e8a', roughness:.55, metalness:.3});
  const tyreMat = new T.MeshStandardMaterial({color:'#29292b',emissive:0x161617, roughness:.92, metalness:0});
  const hubMat = new T.MeshStandardMaterial({color:'#3a3b3e', roughness:.6, metalness:.4});
  const tankMat = new T.MeshStandardMaterial({color:'#d4d5d7', emissive:0x525356, roughness:.47, metalness:.35});
  const forkMat = new T.MeshStandardMaterial({color:'#3c3d41', roughness:.55, metalness:.45});
  const shaftM = new T.MeshStandardMaterial({color:'#a9a9a4', roughness:.4, metalness:.7});
  const hoseM = new T.MeshStandardMaterial({color:'#2c2d30', roughness:.75});
  const amber = new T.MeshPhysicalMaterial({color:'#ec8a1e', roughness:.25, clearcoat:1});
  const lens = new T.MeshPhysicalMaterial({color:'#e9edf0', roughness:.15, metalness:.3, clearcoat:1});
  const redLens = new T.MeshPhysicalMaterial({color:'#b3161b', roughness:.25, clearcoat:1});
  const whiteLens = new T.MeshPhysicalMaterial({color:'#e8e6df', roughness:.3, clearcoat:1});
  const cavity = new T.MeshStandardMaterial({color:'#2f3034',emissive:0x141416, roughness:.9, metalness:.1});

  // Keep the finishes distinct in the shaded mast channels and wheel wells.
  for(const [mat,c] of [[blk,0x303139],[blk2,0x202126],[mastBlk,0x383940],[mastPlain,0x282931],
    [hubMat,0x242427],[forkMat,0x38393c],[shaftM,0x535457],[vinyl,0x18191d],[dkPlastic,0x27272d],
    [rimMat,0x5f6060],[rimDk,0x484745],[tyreMat,0x222225]])mat.emissive.setHex(c);
  /* ---- local geometry helpers ---- */
  function loft(secs, N){ N = N || 30; const pos = [], idx = []; const sg = v=>v<0?-1:1;
    secs.forEach(s=>{ const cy = (s.y0+s.y1)/2, hh = (s.y1-s.y0)/2, e = 2/(s.p||5), cx = s.x||0;
      for(let k=0;k<N;k++){ const a = 2*PI*k/N, c = Math.cos(a), si = Math.sin(a);
        pos.push(cx + s.hw*sg(c)*Math.pow(Math.abs(c),e), cy + hh*sg(si)*Math.pow(Math.abs(si),e), s.z); } });
    for(let i=0;i<secs.length-1;i++) for(let k=0;k<N;k++){ const a=i*N+k, b=i*N+(k+1)%N, c=(i+1)*N+(k+1)%N, d=(i+1)*N+k; idx.push(a,b,d, b,c,d); }
    const s0 = secs[0], s1 = secs[secs.length-1], c0 = pos.length/3; pos.push(s0.x||0,(s0.y0+s0.y1)/2,s0.z); const c1 = c0+1; pos.push(s1.x||0,(s1.y0+s1.y1)/2,s1.z);
    const L = (secs.length-1)*N; for(let k=0;k<N;k++){ idx.push(c0,(k+1)%N,k); idx.push(c1,L+k,L+(k+1)%N); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos,3)); g.setIndex(idx); g.computeVertexNormals(); return g; }
  // a 2D outline drawn in (z,y), given thickness in X, occupying x0..x0+thick
  function side(shape, x0, thick, bevel, curveSeg){ const b = bevel==null?.15:bevel;
    const g = new T.ExtrudeGeometry(shape,{depth:thick-2*b, bevelEnabled:b>0, bevelSize:b, bevelThickness:b, bevelSegments:2, curveSegments:curveSeg||14});
    g.rotateY(-PI/2); g.translate(x0+thick-b, 0, 0); return g; }
  function poly(pts){ const s = new T.Shape(); pts.forEach((p,i)=>{ if(i===0) s.moveTo(p[0],p[1]); else if(p.length===4) s.quadraticCurveTo(p[0],p[1],p[2],p[3]); else s.lineTo(p[0],p[1]); }); s.closePath(); return s; }
  function smooth(pts, n){ const c = new T.SplineCurve(pts.map(p=>new T.Vector2(p[0],p[1]))); return c.getPoints(n||pts.length*4).map(v=>[v.x,v.y]); }
  function sideDecal(m, x, y, z, sgn){ m.rotation.y = sgn>0 ? PI/2 : -PI/2; m.position.set(x, y, z); return m; }
  function rod(parent, a, b, r, mat){ const va = new T.Vector3(...a), vb = new T.Vector3(...b), d = vb.clone().sub(va), L = d.length();
    const m = new T.Mesh(new T.CylinderGeometry(r,r,L,12), mat); m.position.copy(va).addScaledVector(d,.5); m.quaternion.setFromUnitVectors(new T.Vector3(0,1,0), d.normalize()); m.castShadow = m.receiveShadow = true; parent.add(m); return m; }
  // optional light dust (opts.clean === false only): vertex colours that fade to a dusty tint toward the floor
  const cDust = new T.Color('#b9b2a2'), cTmp = new T.Color();
  function dust(g, yOff, lo, hi, amt){ const p = g.attributes.position, c = new Float32Array(p.count*3);
    for(let i=0;i<p.count;i++){ const k = DUST ? (1-Math.min(1,Math.max(0,(p.getY(i)+(yOff||0)-lo)/(hi-lo))))*amt : 0; cTmp.setRGB(1,1,1).lerp(cDust, Math.max(0,k)); c[i*3]=cTmp.r; c[i*3+1]=cTmp.g; c[i*3+2]=cTmp.b; }
    g.setAttribute('color', new T.BufferAttribute(c,3)); return g; }
  function dustDark(g, yOff, lo, hi){ const p = g.attributes.position, c = new Float32Array(p.count*3);
    for(let i=0;i<p.count;i++){ const k = DUST ? (1-Math.min(1,Math.max(0,(p.getY(i)+(yOff||0)-lo)/(hi-lo)))) : 0; const v = .78 + .22*k; c[i*3]=v; c[i*3+1]=v; c[i*3+2]=v; }
    g.setAttribute('color', new T.BufferAttribute(c,3)); return g; }
  // text stretched to fill w x h exactly (cap height ~ 80% of h), for wide badge lettering
  function wideLabel(text, w, h, color){ const W = 1024, H = Math.round(1024*h/w); const c = kit.canvas(W, H, (g)=>{ const fs = H*.8/.72; g.font = '700 '+fs+'px Arial, Helvetica, sans-serif'; g.textBaseline = 'alphabetic';
      const tw = g.measureText(text).width; g.save(); g.scale(W*.985/tw, 1); g.fillStyle = color; g.fillText(text, W*.0075*tw/(W*.985), H*.9); g.restore(); }); return kit.decal(c, w, h); }

  /* =================== BODY =================== */
  const body = parts.body = kit.group(truck);
  mesh(kit.rbox(27, 9, 46, 1.2), blk, 0, 13.5, -40, body);                         // frame / belly
  // Horizontal sections through the casting. Gaps in the skin lead to deep reveals.
  (function rearFace(){
    const weight=parts.counterweight=kit.group(body);
    const width=y=>21.1-.022*Math.max(0,24-y)**2-.63*Math.exp(-((y-25.8)**2)/5.3)-3.6*(1-Math.sqrt(Math.max(0,1-(Math.max(0,y-39)/4)**2)));
    const depth=(x,y)=>REAR-1.55+(1.22*Math.exp(-((y-22.88)**2)/2.6))+
      .11*Math.max(0,8-y)**2+4*(1-Math.sqrt(Math.max(0,1-(Math.max(0,y-39)/4)**2)))+
      (2.15+6.95*(.5-.5*Math.cos(PI*Math.min(1,Math.max(0,(y-13)/14)))))*(1-Math.sqrt(Math.max(0,1-(x/width(y))**2)));
    const seq=(n,fn)=>Array.from({length:n+1},(_,i)=>fn(i/n));
    function surface(rows,mat,rev=false){
      const n=rows[0].length,ix=[],g=new T.BufferGeometry();
      for(let j=1;j<rows.length;j++)for(let i=1;i<n;i++){
        const a=(j-1)*n+i-1,b=a+n;ix.push(a,b,a+1,a+1,b,b+1);
      }
      if(rev)ix.reverse();
      const positions=rows.flat(2);
      for(let i=0;i<positions.length;i+=3){
        const x=Math.abs(positions[i]),y=positions[i+1];
        // The casting climbs above the steering axle at the sides.
        if(y<18)positions[i+1]+=(18-y)/13.2*(3.65*(.5-.5*Math.cos(PI*Math.min(1,Math.max(0,(x-7.1)/7.4))))+1.18*Math.exp(-x*x/5));
      }
      g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
      g.setIndex(ix);g.computeVertexNormals();
      return mesh(g,mat,0,0,0,weight);
    }
    const cast=silver.clone();cast.emissive.setHex(0x646568);cast.side=T.DoubleSide;
    const lining=cast.clone();lining.color.setHex(0x666669);lining.emissive.setHex(0x262629);
    const back=cavity.clone();back.side=T.DoubleSide;
    const pockets=[[7.4,14.3,5.81,5.81,1.27,4.94],[15.62,21.32,5.81,5.81,1.27,4.94],[25.03,35.09,12.43,15.13,1.98,13.5]];
    const levels=[4.8,5,5.5,6,7,21.7,22,22.5,23,23.5,24,11.35,12.2,13.2,17,18,19,20,21,22.9,23.97,24.28,24.58,24.62,24.66,36,37,38,39,40,41,42,42.5,42.85,43];
    for(const [a,b] of pockets)levels.push(...seq(14,t=>a+(b-a)*t));
    levels.sort((a,b)=>a-b);
    const half=(y,[a,b,w,v,r])=>w+(v-w)*(y-a)/(b-a)-r+Math.sqrt(Math.max(0,r*r-Math.max(0,r-Math.min(y-a,b-y))**2));
    function edge(y){const p=pockets.find(([a,b])=>y>=a-1e-6&&y<=b+1e-6);return p?half(y,p):y<22?4.54:10.25}
    function point(x,y){return [x,y,depth(x,y)]}
    for(const sign of [-1,1]){
      function side(y){const a=Math.asin(edge(y)/width(y));return seq(12,t=>point(sign*width(y)*Math.sin(a+t*(PI/2-a)),y))}
      surface(levels.map(side),cast,sign<0);

      const wall=levels.map(y=>{let [x,,z]=side(y).at(-1);return [[x,y,z],[x,y,y>=24.66?-55.4:Math.max(z+.38,-69.46-Math.sqrt(Math.max(0,6.78**2-Math.max(0,y-17.84)**2)))]]});
      surface(wall,cast,sign<0);
      surface(wall.map(([,p])=>[p,[sign*14.3,p[1],p[2]],[sign*7,p[1],Math.max(-73,p[2])],[0,p[1],Math.max(-73,p[2])]]),cast,sign<0);
      for(const y of [4.8,43])surface([side(y),side(y).map(([x,h,z])=>[x,h,y===43?-55.4:-71])],cast,(sign<0)!==(y===43));
    }
    const span=y=>seq(16,t=>point((2*t-1)*edge(y),y));
    for(const [a,b] of [[4.8,7.4],[14.3,15.62],[21.32,25.03],[35.09,43]])
      surface(levels.filter(y=>y>=a-1e-6&&y<=b+1e-6).map(span),cast);
    for(const y of [4.8,43])surface([span(y),span(y).map(([x,h])=>[x,h,y===43?-55.4:-71])],cast,y===43);
    for(const p of pockets){
      const [a,b,w,v,r,d]=p,mid=(a+b)/2;
      const ys=seq(14,t=>a+(b-a)*t);
      const rim=[...span(a),...ys.slice(1).map(y=>point(half(y,p),y)),...span(b).reverse().slice(1),...ys.slice().reverse().slice(1).map(y=>point(-half(y,p),y))];
      const inset=(t,k)=>rim.map(([x,y,z])=>[x*(1-k/w),y+(mid-y)*k*2/(b-a),z*(1-t)+(REAR+d)*t]);
      surface([rim,inset(.019,.26),inset(.065,.46)],cast);
      surface([inset(.065,.46),inset(.35,.74),inset(1,1.05)],lining);
      surface([inset(1,1.05),rim.map(()=>[0,mid,REAR+d])],back);
    }
    mesh(kit.cyl(2.22,14,'x',28),lining,-3,27.55,REAR+11.05,weight);
    for(const x of [-10.6,4.6])mesh(kit.cyl(2.35,.39,'x',24),mastPlain,x,27.55,REAR+11.05,weight);
    const lens=redLens.clone();lens.emissive.setHex(0x5d2123);
    for(const sign of [-1,1]){
      for(const [pad,dz,mat] of [[.32,.045,lining],[0,.14,lens]]){
        surface(seq(18,t=>{
          const y=25.31+9.45*t+(2*t-1)*pad,hw=(1.78+pad)*Math.sqrt(1-(2*t-1)**4);
          return seq(5,u=>{const x=sign*(14.81+2.29*t+hw*(u*2-1));return [x,y,depth(x,y)-dz]})
        }),mat,sign<0);
      }
    }
    mesh(kit.cyl(.73,12.3,'y',18),M.steel,0,13.65,REAR+.45,weight);
    mesh(kit.cyl(1.16,1.03,'y',20),lining,0,19.25,REAR+.45,weight);
    mesh(kit.tube([[0,19.45,REAR+.45],[0,18.88,REAR-.58],[0,18.58,REAR-1.54]],.55),lining,0,0,0,weight);
    mesh(loft([{z:-73.3,y0:8,y1:24,hw:14,p:6},{z:-50,y0:9.5,y1:24,hw:14.6,p:7}],32),silver,0,0,0,weight);
    // Raised aluminium wordmark. Keep the strokes on the curved shoulder.
    const n=poly([[0,0],[.23,0],[.23,.64],[.74,0],[1,0],[1,1],[.77,1],[.77,.36],[.26,1],[0,1]]);
    const a=poly([[0,0],[.26,0],[.33,.21],[.68,.21],[.75,0],[1,0],[.63,1],[.37,1]]);
    a.holes.push(poly([[.4,.43],[.5,.75],[.6,.43]]));
    const ess=poly([[.02,.3],[.27,.3],[.29,.18,.54,.2],[.83,.2,.69,.37],[.28,.44],
      [-.03,.51,.05,.79],[.12,1.03,.53,1],[.93,1,.97,.71],[.73,.71],[.7,.84,.47,.8],
      [.18,.8,.34,.65],[.75,.56],[1.05,.49,.94,.2],[.85,-.03,.48,0],[.07,-.02,.02,.3]]);
    const raised=silver.clone();raised.emissive.setHex(0x838789);
    const stamps=[[n,3.03],[poly([[0,0],[1,0],[1,1],[0,1]]),.8],[ess,2.94],[ess,2.94],[a,3.2],[n,3.03]];
    let x=9.22;
    for(const [shape,width] of stamps){
      const geo=new T.ExtrudeGeometry(shape,{depth:.43,bevelEnabled:true,bevelSize:.025,bevelThickness:.055,bevelSegments:1,curveSegments:4});
      geo.scale(width,2.64,1);geo.rotateY(PI);
      const pos=geo.attributes.position;
      for(let i=0;i<pos.count;i++){
        const h=pos.getY(i);
        pos.setZ(i,pos.getZ(i)+depth(x+pos.getX(i),36.63+h)-REAR+.05);
      }
      mesh(geo,raised,x,36.63,REAR,body);x-=width+.49;
    }
  })();
  // lower side (silver): one outline per side with the rear wheel arch, the step notch and the front arch edge
  // lower side (silver) between the wells: shaped bottom with rounded ends, step notch, rear well front edge leaning
  // forward toward the bottom (traced: (-55,24.6) (-53.5,22.1) (-52.3,19.4) (-51.4,16.4) (-50.8,13.4) (-50.5,9.4))
  const lowSide = poly([[-17.2,11.2],[-17.2,21],[-25.4,21],[-28.4,26.3],[-53.6,26.3],[-55.6,26.3,-55.4,24.4],[-53.5,22.1],[-52.3,19.4],[-51.4,16.4],[-50.8,13.4],[-50.6,11],
    [-50.5,9.9,-49.4,9.5],[-34,9.25],[-18.6,9.6],[-17.2,9.8,-17.2,11.2]]);
  [-1,1].forEach(s=>{ mesh(dust(side(lowSide, s>0?HW-6.7:-HW, 6.7, .3, 12), 0, 8, 27, .42), silverV, 0,0,0, body);
    mesh(kit.rbox(.6, 15.6, 24, .2), blk2, s*14.9, 17.4, -63.2, body); });              // dark liner inside the rear well
  // Chamfer along the bottom of the silver side skirt.
  for(const s of [-1,1]){
    const lower=poly([[-50.53,11.8],[-17.22,11.8],[-17.32,9.52],[-49.47,9.38]]);
    const rocker=side(lower,s>0?HW-.045:-HW-.265,.31,0);
    const v=rocker.attributes.position;
    for(let i=0;i<v.count;i++)v.setX(i,v.getX(i)-s*Math.max(0,11.8-v.getY(i))*.08);
    rocker.computeVertexNormals();
    mesh(rocker,rimDk,0,0,0,body);
  }
  const stripe = poly([[-55.5,25.2],[-55.5,26.05],[-28.6,26.05],[-27.95,25.2]]);
  [-1,1].forEach(s=>{ mesh(side(stripe, s>0?HW-.06:-HW-.12, .18, 0), M.red, 0,0,0, body, false); });
  // black side panel under the rear guard post (carries NISSAN); its curved upper edge is the bottom of the hood
  const swoopPts = smooth([[-48.9,39.6],[-47.6,36.6],[-45.2,35.4],[-41,34.95],[-36.4,34.3],[-33.2,33.2],[-31,31.4],[-29.9,29.6],[-29.2,27.5],[-28.8,26.3]], 40);
  const swoop = poly([[-55.6,26.3],[-55.6,43.6],[-49.2,43.6]].concat(swoopPts));
  const mould = smooth([[-50.4,40],[-48.6,36.1],[-45.7,34.3],[-40,33.6],[-35,32.7],[-32,30.8],[-30.8,28.4],[-30.1,26.6]], 30);
  [-1,1].forEach(s=>{ mesh(side(swoop, s>0?HW-.9:-HW-.25, 1.15, .2, 4), blk, 0,0,0, body);
    mesh(kit.tube(mould.map(p=>[s*(HW+.27), p[1], p[0]]), .16, {segments:40, radial:5}), blk2, 0,0,0, body);
    const n = wideLabel('NISSAN', 10.5, 1.9, '#f1f2f3'); body.add(sideDecal(n, s*(HW+.31), 29.05, -39.7, s)); });
  // hood / seat deck (silver): top 40, rounded nose at z -23.6
  parts.hood = mesh(loft([{z:-55.4, y0:26, y1:40.2, hw:HW-.8, p:8}, {z:-30, y0:26, y1:40.2, hw:HW-.8, p:8}, {z:-26.6, y0:26.6, y1:39.6, hw:HW-1, p:6.5},
    {z:-25, y0:27.3, y1:37.6, hw:HW-1.4, p:5}, {z:-24, y0:28, y1:34.6, hw:HW-1.9, p:4}, {z:-23.6, y0:28.8, y1:31.6, hw:HW-2.8, p:3}], 32), silver, 0,0,0, body);
  parts.hood.scale.y=.846;parts.hood.position.y=4.03;
  for(const s of [-1,1]){
    mesh(kit.tube(swoopPts.map(([z,y])=>[s*(HW+.21),y,z]),.135,{segments:24,radial:6}),rimDk,0,0,0,body);
    mesh(kit.tube([[s*20.9,26.4,-29],[s*20.5,26.4,-25.1],[s*17,26.4,-23.55],[s*10,26.4,-23.55]],.22),blk2,0,0,0,body);
  }
  // step well (dark, recessed), step tread, operator floor
  mesh(kit.rbox(2*HW-12, 7.6, 12.6, .5), blk2, 0, 24.6, -22.8, body);
  mesh(kit.rbox(2*HW-.6, .6, 9.4, .2), blk, 0, 20.75, -21.2, body);
  for(const s of [-1,1]){
    const stepBack=poly([[-28.4,26.18],[-25.2,21.03],[-17.28,21.03],[-14.83,28.51],[-23.6,28.51],[-24.84,26.18]]);
    mesh(side(stepBack,s>0?15.42:-15.82,.4,.08),blk2,0,0,0,body);
    mesh(kit.rbox(5.33,.3,8.82,.12),rimDk,s*18.27,21.14,-21.2,body);
    mesh(kit.tube([[s*21,26.32,-28.53],[s*21,21.36,-25.48],[s*21,21.16,-23.53],[s*21,21.16,-17.3]],.18,{segments:16,radial:6}),rimDk,0,0,0,body);
  }
  [-1,1].forEach(s=>{ const st = kit.decal(kit.canvas(128,128,(g,w,h)=>{ g.fillStyle='#8e9094'; g.fillRect(0,0,w,h); g.strokeStyle='#5d5f63'; g.lineWidth=3; for(let i=0;i<9;i++) for(let j=0;j<9;j++){ g.beginPath(); const x=8+i*14, y=8+j*14; if((i+j)%2){ g.moveTo(x-4,y-4); g.lineTo(x+4,y+4); } else { g.moveTo(x-4,y+4); g.lineTo(x+4,y-4); } g.stroke(); } }), 4.4, 8.6); st.rotation.x = -PI/2; st.position.set(s*(HW-2.4), 21.305, -21.2); body.add(st); });
  mesh(kit.rbox(31, .6, 12, .2), blk2, 0, 28.6, -20.6, body);
  // cowl / dash (dark grey)
  parts.cowl = mesh(dustDark(loft([{z:-16.4, y0:22, y1:38, hw:13.2, p:6}, {z:-15, y0:22, y1:44.3, hw:13.4, p:6}, {z:-9, y0:22, y1:45.6, hw:16.3, p:6}, {z:-2, y0:23, y1:44.4, hw:18.1, p:6}, {z:2.8, y0:25, y1:40, hw:16.6, p:5}], 28), 0, 18, 46), blk, 0,0,0, body);
  mesh(loft([{z:-17.2, y0:43.5, y1:47, hw:4.2, p:3}, {z:-15.2, y0:42.5, y1:50, hw:4.6, p:3.5}, {z:-12, y0:42.5, y1:48.5, hw:4.6, p:3.5}, {z:-10.5, y0:43.5, y1:45.6, hw:4.2, p:3}], 18), blk, 0,0,0, body);   // column housing
  mesh(kit.rbox(27, 20, 1.2, .4), blk, 0, 15, 2.6, body);
  for(const x of [-8.5,8.5]){
    mesh(kit.rbox(2.24,.62,11.9,.17),mastPlain,x,43.25,-68.2,body);
    mesh(kit.cyl(.41,.34,'y',6),rimDk,x,43.66,-63.1,body);
  }
  // front fenders (silver): an arch band round the drive tyre with a flat step plate on top
  (function fenders(){ const sh = poly(smooth([[8.3,30.4],[6,31.4],[0,31.9],[-4.5,31.7],[-7.3,31.1],[-9.5,29.9],[-11.9,28.2],[-14.3,25.4],[-15.8,22],[-16.4,18.4],[-16.6,13],[-16.3,9.8]], 29)
      .concat([[-14.6,7.6]], smooth([[-13,8.4],[-12.9,12],[-13,16.9],[-12.8,20.5],[-12,23.6],[-10.2,26.2],[-7.8,28.1],[-5,29.4],[0,29.9],[4,29.8],[8,29.4]], 25)));
    [-1,1].forEach(s=>{ mesh(side(sh, s>0?13.6:-22.6, 9, .25, 4), silver, 0,0,0, body); mesh(kit.rbox(9.2, .44, 11.7, .2), silver, s*18.1, 31.94, 1.9, body); });
    // dark cowl side plate whose rear edge slants up and forward from the step (traced (-17.7,21.2) to (-10.4,38.8))
    const cs = poly([[-17.7,21.2],[-10.4,38.8],[-8.8,44.4],[-2,44.4],[2.6,40],[2.6,30.4],[-6,30.6],[-12.6,22.4],[-13.2,21.2]]);
    [-1,1].forEach(s=>{ mesh(side(cs, s>0?18.9:-20.3, 1.4, .3, 4), blk, 0,0,0, body); });
  })();

  /* =================== OVERHEAD GUARD =================== */
  const guard = parts.guard = kit.group(truck);
  // front legs: one even bow from the cowl to the roof (arc through the measured ends), rear posts a gentle bow too
  function arc(B, Tp, sag, n, fwd){ const cx = Tp[0]-B[0], cy = Tp[1]-B[1], Lc = Math.hypot(cx,cy), ux = cx/Lc, uy = cy/Lc;
    let nx = -uy, ny = ux; if(nx*fwd[0]+ny*fwd[1] < 0){ nx = -nx; ny = -ny; }
    const R = (Lc*Lc/4 + sag*sag)/(2*sag), mx = (B[0]+Tp[0])/2, my = (B[1]+Tp[1])/2, C = [mx - nx*(R-sag), my - ny*(R-sag)];
    const a0 = Math.atan2(B[1]-C[1], B[0]-C[0]), a1 = Math.atan2(Tp[1]-C[1], Tp[0]-C[0]); let da = a1-a0; if(da > PI) da -= 2*PI; if(da < -PI) da += 2*PI;
    const pts = []; for(let i=0;i<=n;i++){ const a = a0+da*i/n; pts.push([C[0]+R*Math.cos(a), C[1]+R*Math.sin(a)]); } return {pts, C, R}; }
  const LEG = arc([1.2,32.2], [-19.6,78.2], 2.6, 30, [1,.4]);                 // front edge, bottom to top
  const legFront = LEG.pts, legW = y=>2.73 - (y-32)*.013;
  const legBack = legFront.map(p=>{ const k = (LEG.R - legW(p[1]))/LEG.R; return [LEG.C[0]+(p[0]-LEG.C[0])*k, LEG.C[1]+(p[1]-LEG.C[1])*k]; }).filter(p=>p[1] < 76.2);
  const POST = arc([-55.1,41], [-52.25,76.6], .46, 16, [-1,0]);                // rear post rear edge, bottom to top
  const postFront = POST.pts.map(p=>[p[0]+6.28-(p[1]-41)*.056, p[1]]).filter(p=>p[1] > 43.4 && p[1] < 74.6);
  const gframe = poly(POST.pts.concat([[-52.1,G-.3,-50.7,G]], [[-19.6,G],[-18.4,G,-18.4,79.4],[-19.6,78.2]], legFront.slice().reverse().slice(1), [[legFront[0][0]-legW(32.2)*1.05,32.2]],
    legBack.slice(1), [[legBack[legBack.length-1][0]-1.2,77.2,-25.4,77.6]], [[-44.2,77.6],[postFront[postFront.length-1][0]+.2,77.6,postFront[postFront.length-1][0],74.6]], postFront.slice().reverse(), [[-48.95,43.4],[-48.95,41]]));
  [-1,1].forEach(s=>{ mesh(side(gframe, s>0?18.38:-20.6, 2.22, .23, 8), blk, 0,0,0, guard); });
  mesh(kit.rbox(35.6, 2.8, 4, .5), blk, 0, G-1.4, -50.1, guard);               // rear cross member
  mesh(kit.rbox(35.6, 2.4, 2.6, .5), blk, 0, G-1.5, -20.4, guard);             // front cross member
  for(let i=0;i<5;i++) mesh(kit.rbox(35.4, 1.1, 2.6, .2), blk, 0, G-1.9, -44.6+i*4.6, guard);   // transverse roof slats
  [-1,1].forEach(s=>{ const lv = kit.decal(kit.canvas(64,256,(g,w,h)=>{ g.fillStyle='rgba(8,8,10,.85)'; for(let i=0;i<9;i++){ g.fillRect(14,10+i*27,36,12); } }), 1.9, 7.6); guard.add(sideDecal(lv, s*20.66, 57.3, -51.3, s)); });
  for(const s of [-1,1]){
    for(let i=0;i<9;i++)mesh(new T.BoxGeometry(.19,.24,2.04),rimDk,s*20.65,54.08+i*.81,-51.47,guard);
    mesh(kit.cyl(.64,.24,'x',14),blk2,s*20.38,33.04,-10.23,body);
    mesh(kit.tube([[s*20.34,42,-8.97],[s*20.34,43.2,-6.7],[s*20.34,43.8,-2.6]],.17),rimDk,0,0,0,body);
  }
  // rear lamps on the rear face of the rear posts: clear lens on the operator's right, red/amber/white on the left
  mesh(kit.rbox(1.9, 9.4, 1, .5), whiteLens, -19.34, 68.4, -53.88, guard, false).rotation.x=.094;
  [[redLens,71.6,3],[amber,68.6,3],[whiteLens,65.4,3.3]].forEach(([m,y,h])=>mesh(kit.rbox(1.9, h-.15, 1, .4), m, 19.34, y, -54+(y-68.6)*.094, guard, false).rotation.x=.094);
  // work lights (both front legs, inner side, caged), amber beacons, grab handle on the left leg
  const legZ = y=>{ for(let i=0;i<legFront.length-1;i++){ const a = legFront[i], b = legFront[i+1]; if(y>=a[1] && y<=b[1]) return a[0]+(b[0]-a[0])*(y-a[1])/(b[1]-a[1]); } return legFront[legFront.length-1][0]; };
  [-1,1].forEach(s=>{ const wl = kit.group(guard, s*16.4, 70.6, legZ(70.6)+1.2);
    mesh(kit.rbox(3.6, 3.8, 3.2, .8), dkPlastic, 0,0,0, wl); mesh(kit.rbox(3, 3.1, .3, .5), lens, 0,0,1.65, wl, false); mesh(kit.rbox(1.2, .6, 2.6, .1), blk, s*1.9, 0, -1, wl);
    [-2.2,2.2].forEach(x=>rod(wl, [x,-2.4,2.3],[x,2.4,2.3], .08, M.steel)); [-2.4,0,2.4].forEach(y=>rod(wl, [-2.2,y,2.3],[2.2,y,2.3], .08, M.steel)); [-2.2,2.2].forEach(x=>rod(wl, [x,2.4,-1.2],[x,2.4,2.3], .08, M.steel));
    const a = mesh(kit.rbox(1.6, 3.4, 1.4, .5), amber, s*19.2, 63.6, legZ(63.6)+.8, guard, false); a.rotation.x = -.39; });
  (function handle(){ const x = 19.2, y0 = 59.5; mesh(kit.tube([[x,y0+5,legZ(y0+5)-2.6],[x,y0+5.2,legZ(y0+5)-4.6],[x,y0+2.5,legZ(y0+2.5)-5.4],[x,y0-.2,legZ(y0)-4.6],[x,y0,legZ(y0)-2.8]], .3, {segments:18, radial:6}), blk, 0,0,0, guard); })();
  (function stickers(){
    const lpg = kit.label('LPG', {w:2.6, h:1.1, bg:'#e9eaec', color:'#333', px:48}); guard.add(sideDecal(lpg, -20.66, 51.1, -51.45, -1));
    const dealerC = ()=>kit.canvas(256,128,(g,w,h)=>{ g.fillStyle='#f2efe2'; g.fillRect(0,0,w,h); g.fillStyle='#d1a018'; g.fillRect(6,6,w-12,72); g.fillStyle='#222'; g.font='800 34px Arial'; g.textAlign='center'; g.fillText('WILLMAR',w/2,38); g.fillText('FORKLIFT',w/2,72); g.font='600 17px Arial'; g.fillText('Willmar, MN  320-235-8224',w/2,104); });
    body.add(sideDecal(kit.decal(dealerC(), 4.8, 2.4), -HW-.28, 34.1, -51.5, -1));
    body.add(sideDecal(kit.decal(kit.canvas(64,32,(g,w,h)=>{ g.fillStyle='#e4d6c0'; g.fillRect(0,0,w,h); g.fillStyle='#8a6d4a'; for(let i=0;i<4;i++) g.fillRect(6,5+i*6,w-12,2); }), 2.8, 1.2), -20.66, 44.3, -52.4, -1));
    const hand = kit.label('N1235', {w:6.6, h:2, color:'rgba(238,238,238,.9)', font:'italic 500 80px "Segoe Script","Comic Sans MS",cursive'}); guard.add(sideDecal(hand, -20.66, 79, -36.5, -1));
    guard.userData.dealer = dealerC;
  })();

  /* =================== OPERATOR AREA =================== */
  const seat = parts.seat = kit.group(truck, 0, 38.18, -35.2);
  mesh(kit.rbox(16, 1.25, 15, .4), blk, 0, .93, 0, seat);for(const s of [-1,1])mesh(kit.rbox(1.48,.56,16,.16),mastPlain,s*6,.12,0,seat);
  mesh(loft([{z:-9, y0:1.6, y1:4.8, hw:9, p:5},{z:-4, y0:1.6, y1:5.1, hw:9.4, p:5},{z:5, y0:1.6, y1:5.3, hw:9.3, p:5},{z:8.6, y0:2.2, y1:4.6, hw:8.4, p:4}], 22), vinyl, 0,0,0, seat);
  const back = kit.group(seat, 0, 4.3, -8.6); back.rotation.x = -.087;back.scale.y=1.10;
  mesh(loft([{z:-2, y0:.5, y1:14.4, hw:8.6, p:5},{z:-.5, y0:0, y1:15.3, hw:9.4, p:6},{z:1.3, y0:.4, y1:14.9, hw:9.2, p:6},{z:2.1, y0:1.5, y1:13.8, hw:7.6, p:5}], 22), vinyl, 0,0,0, back);
  mesh(kit.rbox(16.4, 5.4, 2.4, 1.2), vinyl, 0, 3.2, 1.6, back);                  // lumbar bolster
  [-1,1].forEach(s=>{ mesh(kit.rbox(1.6, 5, 9, .7), vinyl, s*9.9, 4.4, -2.6, seat); });
  // hip restraint loops beside the seat
  mesh(kit.tube([[-10.6,2.2,-5.6],[-11.4,6.2,-5],[-11.6,6.8,-1],[-11.2,5.8,2.6],[-10.6,2.6,3]], .42, {segments:20, radial:6}), vinyl, 0,0,0, seat);
  mesh(kit.tube([[10.4,2.4,-7.2],[11.4,9.6,-7.4],[11.8,10.8,-4],[11.8,10.6,1],[11.4,7,2.6],[10.6,3,2.8]], .55, {segments:26, radial:8}), vinyl, 0,0,0, seat);   // hip restraint (operator's left)
  mesh(kit.rbox(1.4, 7.6, 7.8, .6), vinyl, 11.2, 7.2, -2.3, seat);
  const sl = kit.label('NISSAN', {w:5, h:1, color:'#6c6e73', font:'800 80px Arial'}); sl.position.set(0, 12, 2.16); back.add(sl);
  mesh(kit.rbox(1.4, 2, 2.6, .4), M.red, 10.4, 5, 1.5, seat);
  // steering column + wheel (wheel centre z -22.5, y 54.4)
  const col = kit.group(truck, 0, 42.5, -13.7); col.rotation.x = -.64;
  mesh(kit.cyl(1.6, 12, 'y', 14), dkPlastic, 0, 6.5, 0, col); mesh(kit.rbox(5.6, 3.4, 4.2, 1), dkPlastic, 0, 11.8, 0, col);
  mesh(new T.TorusGeometry(5.8, .62, 8, 30).rotateX(PI/2), vinyl, 0, 14.8, 0, col);
  [0, 2.1, -2.1].forEach(a=>{ const sp = mesh(kit.rbox(1.1, .6, 5.4, .25), vinyl, Math.sin(a)*2.7, 14.6, Math.cos(a)*2.7, col); sp.rotation.y = a; });
  mesh(kit.cyl(1.8, 1.2, 'y', 16), vinyl, 0, 14.7, 0, col); mesh(kit.cyl(.8, 1.6, 'y', 10), vinyl, -3.9, 15.8, 3.6, col);
  rod(col, [1.4,11.6,0], [6.2,12.6,.6], .26, blk); mesh(kit.cyl(.5,1.6,'x',10), vinyl, 6.7,12.7,.6, col);
  // four hydraulic levers on the operator's right (-X) of the column
  [-5.6, -7.4, -9.2, -11].forEach((x,i)=>{ mesh(kit.tube([[x,45.2,-7],[x,48,-8.2],[x-.3,50.6,-10.4],[x-.5,51.4,-12.2]], .26, {segments:12, radial:6}), M.steel, 0,0,0, truck);
    const k = mesh(kit.rbox(1, 2.6, 1.1, .45), vinyl, x-.5, 52.4, -12.6, truck); k.rotation.x = -.35; mesh(kit.cyl(.6, 1.6, 'y', 10), blk, x, 45.6, -7, truck); });
  const dash = kit.decal(kit.canvas(128,64,(g,w,h)=>{ g.fillStyle='#101114'; g.fillRect(0,0,w,h); g.fillStyle='#2f4a3a'; g.fillRect(14,12,100,40); g.fillStyle='#9fd3a8'; g.font='700 20px Arial'; g.fillText('1235.4',26,40); }), 4.6, 2.3); dash.rotation.x = -1.2; dash.position.set(8.5, 46, -8.6); truck.add(dash);
  rod(truck, [13,45,-5.5], [13,49.4,-10.2], .3, blk); mesh(kit.cyl(.7,3,'x',10), vinyl, 13,49.6,-10.4, truck);

  /* =================== LPG TANK (on its bracket on the counterweight) =================== */
  const tank = parts.tank = kit.group(truck, 0, 51.15, -70.85);
  const tr = 5.8, tl = 10.4; tank.scale.set(1.055,.944,.944);
  mesh(kit.lathe([[0,-tl-3.6],[2.4,-tl-3.3],[4.4,-tl-2.2],[5.6,-tl-.9],[tr,-tl+.6],[tr,tl-.6],[5.6,tl+.9],[4.4,tl+2.2],[2.4,tl+3.3],[0,tl+3.6]], 28).rotateZ(PI/2), tankMat, 0,0,0, tank);
  const ringM = tankMat.clone(); ringM.side = T.DoubleSide;
  mesh(new T.CylinderGeometry(4.9,4.9,4.6,30,1,true).rotateZ(PI/2), ringM, -tl-4.2, 0, 0, tank); mesh(new T.TorusGeometry(4.9,.22,6,30).rotateY(PI/2), tankMat, -tl-6.5, 0, 0, tank);
  mesh(new T.CylinderGeometry(4.6,4.6,2.4,30,1,true).rotateZ(PI/2), ringM, tl+3.6, 0, 0, tank);
  mesh(kit.cyl(.9,2.2,'x',10), M.steel, -tl-4.2, 1.2, 0, tank); mesh(kit.cyl(1.3,.8,'x',6), new T.MeshStandardMaterial({color:'#b08d3c',roughness:.4,metalness:.8}), -tl-5.4, 1.2, 0, tank);
  mesh(kit.cyl(.75,1.6,'x',12), redLens, -tl-4.6, -1.6, 1.8, tank);
  { const lab = kit.decal(kit.canvas(128,96,(g,w,h)=>{ g.fillStyle='#f0f0ee'; g.fillRect(0,0,w,h); g.fillStyle='#b3161b'; g.fillRect(0,0,w,14); g.fillStyle='#555'; for(let i=0;i<6;i++) g.fillRect(8,22+i*11,w-16-(i%2)*30,4); }), 4.2, 3.1);
    const ang = .55; lab.rotation.set(-ang, PI, 0, 'YXZ'); lab.position.set(-4.22, Math.sin(ang)*(tr+.04), -Math.cos(ang)*(tr+.04)); tank.add(lab); }
  [-7.5,7.5].forEach(x=>{ mesh(new T.TorusGeometry(tr+.12,.2,5,32).rotateY(PI/2), blk, x, 0, 0, tank); mesh(kit.rbox(2.6,1,3.4,.2), blk, x, tr+.5, 3.2, tank); });
  mesh(kit.rbox(22, .74, 8, .32), rimDk, 0, -tr-.4, 0, tank); [-8.5,8.5].forEach(x=>{ mesh(kit.rbox(2.38, 4.6, 5, .3), mastPlain, x, -tr-2.9, 0, tank); mesh(kit.rbox(2.6, 3.4, 2.8, .3), blk, x, -tr-1.6, 6.4, tank); });
  mesh(kit.tube([[-tl-5.6,1.2,0],[-tl-7.5,-1,2],[-tl-6,-5,6],[-10,-8.6,8.6],[-4,-10,12]], .32, {segments:20, radial:6}), M.rubber, 0,0,0, tank);

  for(const x of [-7.5,7.5]){
    mesh(new T.CylinderGeometry(tr+.21,tr+.21,1.23,32,1,true).rotateZ(PI/2),rimDk,x,0,0,tank);
          mesh(kit.rbox(1.65,2.1,.56,.13),rimDk,x,1,-5.98,tank);
      mesh(kit.cyl(.25,2.04,'x',10),M.steel,x,.38,-6.3,tank);
mesh(kit.rbox(1.94,.47,2.22,.16),M.steel,x,tr+.25,-.38,tank);
    mesh(kit.cyl(.32,2.3,'x',10),mastPlain,x,tr+.45,-1.05,tank);
  }
  for(const z of [-1.6,1.6])mesh(kit.cyl(.38,1.21,'x',8),M.steel,-tl-3.36,-1.35,z,tank);
  /* =================== WHEELS =================== */
  function tyreGeo(R, W, rimR){ const h = W/2; return kit.lathe([[rimR,-h*.8],[rimR+1,-h*.95],[R-3.4,-h],[R-1.6,-h*.97],[R-.5,-h*.82],[R-.59,-h*.45],[R-.59,h*.45],[R-.5,h*.82],[R-1.6,h*.97],[R-3.4,h],[rimR+1,h*.95],[rimR,h*.8]], 40).rotateZ(PI/2); }
  const o3 = new T.Object3D();
  function wheel(parent, x, R, W, rimR, sgn, drive){ const w = kit.group(parent, x, 0, 0);
    mesh(tyreGeo(R, W, rimR), tyreMat, 0,0,0, w);
    for(const radius of [rimR+.69,R-3.38])
      mesh(new T.TorusGeometry(radius,.088,4,36).rotateY(PI/2),tyreMat,sgn*(W*.486),0,0,w);
    const n = Math.round(R*1.78), pitch = 2*PI*R/n;
    const lug = new T.InstancedMesh(new T.ExtrudeGeometry(poly([[-W*.245,-pitch*.31],[W*.12,-pitch*.31],[W*.245,-pitch*.14],[W*.245,pitch*.31],[-W*.14,pitch*.31],[-W*.245,pitch*.13]]),{depth:1.07,bevelEnabled:false}).translate(0,0,-.535).rotateX(PI/2), tyreMat, n*2);            // tread blocks, two staggered rows
    const sh = new T.InstancedMesh(new T.BoxGeometry(.58, 2.55, pitch*.59), tyreMat, n*2);                 // shoulder lugs wrapping down the sidewall
    for(let i=0;i<n;i++) for(let j=0;j<2;j++){ const a = (i+(j?.5:0))/n*2*PI, sj = j?1:-1;
      o3.position.set(sj*W*.255, Math.sin(a)*(R-.54), Math.cos(a)*(R-.54)); o3.rotation.set(PI/2-a, 0, 0); o3.rotateY(-sj*.2); o3.updateMatrix(); lug.setMatrixAt(i*2+j, o3.matrix);
      o3.position.set(sj*(W*.5-.19), Math.sin(a)*(R-1.98), Math.cos(a)*(R-1.98)); o3.rotation.set(PI/2-a, 0, 0); o3.rotateZ(sj*.12); o3.updateMatrix(); sh.setMatrixAt(i*2+j, o3.matrix); }
    lug.castShadow = sh.castShadow = true; w.add(lug); w.add(sh);
    const L = (prof, mat, seg)=>mesh(kit.lathe(prof, seg||25).rotateZ(-sgn*PI/2), mat, 0,0,0, w);
    let nN, nR, nX;
    if(drive){   // 15 in deep-dish rim: light flange and barrel, dark centre disc set well in, hub cap, 8 nuts
      L([[rimR-.6,W*.34],[rimR+.35,W*.42],[rimR+.6,W*.5],[rimR-.1,W*.5],[rimR-.7,W*.42]], rimMat);
      L([[rimR-.4,-W*.42],[rimR-.6,W*.34],[rimR-.7,W*.42],[rimR-1.1,W*.38],[rimR-1.3,W*.1],[rimR-1.3,-W*.42]], rimDk);
      L([[0,-W*.14],[rimR-1.2,-W*.14],[rimR-1.2,-W*.21],[0,-W*.21]], hubMat, 28);
      L([[0,W*.24],[1.65,W*.22],[2.56,W*.1],[2.7,-W*.14]], hubMat, 18);
      mesh(kit.cyl(2.57,1.6,'x',18),mastPlain,sgn*.62,0,0,w);
      mesh(kit.cyl(2.07,.29,'x',18),hubMat,sgn*1.92,0,0,w);
      mesh(new T.TorusGeometry(7.34,.15,5,26).rotateY(PI/2),rimDk,sgn*3.32,0,0,w);
      nN = 8; nR = 3.84; nX = -W*.095;
    } else {     // 10 in rim: light disc with a ring, raised hub cap, 8 nuts
      L([[rimR-.3,-W*.42],[rimR-.5,W*.32],[rimR+.3,W*.4],[rimR+.45,W*.47],[rimR-.2,W*.47],[rimR-1,W*.38],[rimR-1.6,W*.28],[3.9,W*.28],[3.9,-W*.3],[rimR-.4,-W*.3]], rimMat);
      L([[3.95,W*.28],[3.4,W*.34],[0,W*.34],[0,-W*.3],[3.95,-W*.3]], rimDk, 28);
      L([[0,W*.62],[1,W*.6],[1.55,W*.5],[1.65,W*.36]], rimMat, 18);
      mesh(kit.cyl(1.38,.39,'x',16),rimMat,sgn*3.66,0,0,w);
      mesh(new T.TorusGeometry(4.76,.125,6,32).rotateY(PI/2),rimDk,sgn*2.64,0,0,w);
      nN = 8; nR = 2.65; nX = W*.34;
    }
    const nuts = new T.InstancedMesh(kit.cyl(drive?.42:.35,.76,'x',6), drive?blk:rimMat, nN); for(let i=0;i<nN;i++){ const a = i/nN*2*PI; o3.rotation.set(0,0,0); o3.position.set(sgn*nX, Math.sin(a)*nR, Math.cos(a)*nR); o3.updateMatrix(); nuts.setMatrixAt(i, o3.matrix); } w.add(nuts);
    return w; }
  const fAxle = kit.group(truck, 0, FR, 0), rAxle = kit.group(truck, 0, RR, -WB);
  parts.wheelFL = wheel(fAxle, -FTRK/2, FR, FW, 8.4, -1, true); parts.wheelFR = wheel(fAxle, FTRK/2, FR, FW, 8.4, 1, true);
  parts.steerL = kit.group(rAxle, -RTRK/2, 0, 0); parts.steerR = kit.group(rAxle, RTRK/2, 0, 0);
  parts.wheelRL = wheel(parts.steerL, 0, RR, RW, 5.9, -1, false); parts.wheelRR = wheel(parts.steerR, 0, RR, RW, 5.9, 1, false);
  mesh(kit.cyl(3.2, FTRK-FW, 'x', 14), blk, 0,0,0, fAxle); mesh(kit.rbox(RTRK-RW-1, 4, 5, 1), blk, 0,0,0, rAxle);

  /* =================== MAST (fits between the drive tyres; stages staggered front to back) =================== */
  const PIVOT_Y = FR, PIVOT_Z = 9.9;
  const mast = parts.mast = kit.group(truck, 0, PIVOT_Y, PIVOT_Z);
  const RB = 3.2 - PIVOT_Y, RH = MAST_H - 3.2 - 1.3;
  const md = g=>dustDark(g, PIVOT_Y, 2, 46);
  function rails(parent, hx, w, d, z, h, yb){ [-1,1].forEach(s=>{       // heavy channel: web outboard, flanges front and back
      mesh(md(kit.rbox(w*.42, h, d, .14).translate(s*(hx+w*.29), yb+h/2, z)), mastBlk, 0,0,0, parent);
      mesh(md(kit.rbox(w, h, d*.24, .12).translate(s*hx, yb+h/2, z+d*.38)), mastBlk, 0,0,0, parent); mesh(md(kit.rbox(w, h, d*.24, .12).translate(s*hx, yb+h/2, z-d*.38)), mastBlk, 0,0,0, parent); }); }
  rails(mast, 11.5, 3.5, 6.8, .6, RH, RB);                                    // outer stage: 26.5 in overall, deep channel
  mesh(kit.rbox(27.5, 1.3, 12.8, .35), mastPlain, 0, RB+RH+.6, -3.6, mast);      // heavy top cap, overhanging to the rear
  mesh(kit.rbox(26.6, 6, 2, .4), mastPlain, 0, RB+RH-3.4, -6.6, mast);           // top crosshead
  mesh(kit.rbox(25, 5.5, 1.6, .3), mastPlain, 0, RB+36, -6.4, mast); mesh(kit.rbox(25, 7, 2.4, .4), mastPlain, 0, RB+4, -5.8, mast);
  [-1,1].forEach(s=>{ mesh(kit.rbox(2.4, 4, 3.4, .5), mastPlain, s*14.6, 25.6, -1.4, mast); mesh(kit.cyl(1.2, 3.2, 'x', 12), M.steel, s*15.4, 25.6, -1.4, mast); mesh(kit.cyl(2, 3, 'x', 14), mastPlain, s*13.4, 0, 0, mast);   // tilt lugs, trunnions
    mesh(kit.cyl(2.5, 1.2, 'x', 20), M.steel, s*9.6, RB+RH-3.4, -6.6, mast); mesh(kit.cyl(1, 1.4, 'x', 10), mastPlain, s*9.6, RB+RH-3.4, -6.6, mast); });   // rear chain sheaves under the cap
  const mid = parts.mastMid = kit.group(mast); rails(mid, 8.35, 2.8, 6, .6, RH, RB+.6);
  mesh(kit.rbox(19.4, 4.4, 1.4, .3), mastPlain, 0, RB+RH-1.9, -.9, mid); mesh(kit.rbox(19, 5, 1.4, .3), mastPlain, 0, RB+9, -.9, mid);
  [-1,1].forEach(s=>mesh(kit.cyl(2.2,.9,'x',16), M.steel, s*9.9, RB+RH-.8, .6, mid));
  const inner = parts.mastInner = kit.group(mast); rails(inner, 5.55, 2.6, 5.4, .6, RH, RB+1.2);
  mesh(kit.rbox(13.8, 4, 1.3, .3), mastPlain, 0, RB+RH-.6, -1.4, inner); mesh(kit.rbox(13.6, 5, 1.3, .3), mastPlain, 0, RB+8, -1.4, inner);
  [-1,1].forEach(s=>mesh(kit.cyl(1.8,.9,'x',16), M.steel, s*7, RB+RH+.2, .6, inner));
  // big side lift cylinders behind the outer rails
  const mainRods = [];
  [-1,1].forEach(s=>{ mesh(kit.cyl(1.35, RH-14, 'y', 16), mastPlain, s*8.6, RB+(RH-14)/2+1.5, -4.6, mast); mesh(kit.cyl(1.6, 1.6, 'y', 16), M.steel, s*8.6, RB+RH-12.4, -4.6, mast);
    const r = mesh(kit.cyl(.85, 1, 'y', 12), M.chrome, s*8.6, 0, -4.6, mast); mainRods.push(r); });
  // free-lift cylinder (centre, on the inner stage) + chain crosshead with two sheaves
  mesh(kit.cyl(2.1, 36, 'y', 16), mastPlain, 0, RB+1.2+20, 1.2, inner);
  const flRod = mesh(kit.cyl(1.2, 1, 'y', 12), M.chrome, 0, 0, 1.2, inner);
  const head = kit.group(inner, 0, 0, 1.2); mesh(kit.rbox(10.4, 2.6, 2.4, .4), mastPlain, 0, 0, 0, head); [-1,1].forEach(s=>mesh(kit.cyl(2.5, 1.5, 'x', 20), M.steel, s*3.6, .8, .4, head));
  const chainTex = kit.tex(kit.canvas(32,64,(g,w,h)=>{ g.fillStyle='#6e6a62'; g.fillRect(0,0,w,h); g.fillStyle='#3a3834'; for(let i=0;i<4;i++){ g.fillRect(0,i*16,w,3); g.fillRect(4,i*16+6,6,6); g.fillRect(13,i*16+6,6,6); g.fillRect(22,i*16+6,6,6); } })); chainTex.wrapT = T.RepeatWrapping; chainTex.repeat.set(1, 14);
  const chMat = new T.MeshStandardMaterial({emissive:0x424242,emissiveMap:chainTex,map:chainTex, roughness:.6, metalness:.5});
  const chains = [-1,1].map(s=>{ const f = mesh(new T.BoxGeometry(1.7,1,.6), chMat, s*3.6, 0, 1.2+2.95, inner), b = mesh(new T.BoxGeometry(1.7,1,.6), chMat, s*3.6, 0, 1.2-2.1, inner); return {f,b}; });
  for(const s of [-1,1]){
    mesh(new T.BoxGeometry(.67,RH-10,1.08),chMat,s*10.3,RB+RH*.5,-4.2,mast);
    mesh(kit.tube([[s*9.6,RB+RH-8,-9],[s*9.6,RB+RH-3,-9],[s*9.6,RB+RH-.86,-6.61],[s*9.6,RB+RH-3,-4.2],[s*10.3,RB+RH-6,-4.2]],.43,{segments:16,radial:7}),blk2,0,0,0,mast);
    for(const y of [RB+12,RB+RH-4])mesh(kit.cyl(.75,.36,'x',12),rimDk,s*13.34,y,.86,mast);
  }
  // outer-stage chains on the near side (seen between the rails in the side view) and hoses
  [-1,1].forEach(s=>{ mesh(new T.BoxGeometry(1.3, RH-16, .5), chMat, s*10.2, RB+(RH-16)/2+12, -6.6, mast); });
  [0,1].forEach(i=>{ const x = 1.2+i*1.05; mesh(kit.tube([[x,RB+12,-2],[x,RB+44,-1.9],[x,RB+RH-9,-1.8],[x,RB+RH-4.6,-.6],[x,RB+RH-9,.9],[x,RB+34,1.2],[x+.6,RB+13,4],[x-.8,RB+6,6.6],[x-3.4,RB+10,7.4]], .42, {segments:36, radial:6}), hoseM, 0,0,0, inner); });
  [-1,1].forEach(s=>{ mesh(kit.tube([[s*12.9,RB+12,-4.2],[s*12.9,RB+50,-4.6],[s*12.6,RB+RH-14,-5.4]], .36, {segments:12, radial:6}), hoseM, 0,0,0, mast); });
  mesh(kit.cyl(2.2, 2.6, 'x', 16), M.steel, 1.7, RB+RH-6.6, -.5, inner);
  const ms = kit.decal(guard.userData.dealer(), 3.6, 1.8); sideDecal(ms, -13.32, 51.3, .6, -1); mast.add(ms);
  const pic = kit.decal(kit.canvas(96,96,(g,w,h)=>{ g.fillStyle='#ecebe6'; g.fillRect(0,0,w,h); g.strokeStyle='#333'; g.lineWidth=3; g.strokeRect(10,40,30,26); g.strokeRect(54,40,30,26); g.beginPath(); g.moveTo(25,34); g.lineTo(25,14); g.moveTo(69,34); g.lineTo(69,14); g.stroke(); g.fillStyle='#333'; g.beginPath(); g.arc(30,80,6,0,7); g.fill(); g.beginPath(); g.arc(66,80,6,0,7); g.fill(); }), 2.4, 2.4);
  sideDecal(pic, -13.32, 29.9, .6, -1); mast.add(pic);

  /* ---- carriage: shaft type, wide, two tall outer posts down to the floor, two fork shafts ---- */
  const car = parts.carriage = kit.group(inner, 0, 0, 8.3);
  const CY0 = 2 - PIVOT_Y;
  [-1,1].forEach(s=>{ mesh(kit.rbox(1.6, 22, 5, .3), mastPlain, s*7.1, 11.5, -1.2, car); [3,19].forEach(y=>mesh(kit.cyl(1.6,1,'x',14), M.steel, s*6.2, y, -3.4, car)); });
  mesh(md(kit.rbox(40, 5, 1.8, .3).translate(0, 22, 1.2)), mastBlk, 0,0,0, car); mesh(md(kit.rbox(40, 4.4, 1.8, .3).translate(0, 2.6, 1.2)), mastBlk, 0,0,0, car);
  [8.6, 15.2].forEach(y=>mesh(kit.cyl(1.35, 39.6, 'x', 16), shaftM, 0, y, 1.4, car));
  [-1,1].forEach(s=>{ mesh(kit.rbox(1.8, 24.4, 4.6, .3), mastPlain, s*19.6, 12.4, .6, car);
    if(s<0) mesh(kit.rbox(2.28, 48.3, 4.2, .35), forkMat, s*18.3, 22.45, 4.5, car);               // tall outer post (operator's right), floor to 48.6 in
    else mesh(kit.rbox(2.28, 40.6, 4.2, .35), forkMat, s*18.3, 26.3, -2.2, car);                  // left post: sits further back, stops at the carriage bottom (see notes)
    mesh(kit.cyl(.55, 2.8, 'x', 12), blk2, s*18.3, 12.3, 3, car); });
  for(const s of [-1,1]){
    mesh(new T.BoxGeometry(.17,RH-2,.66),rimDk,s*13.3,RB+RH/2,3.48,mast);
    mesh(new T.BoxGeometry(.13,RH-2,.46),mastPlain,s*13.32,RB+RH/2,-2.25,mast);
    mesh(kit.tube([[s*13.31,24,1.2],[s*13.63,17,2.8],[s*13.3,14,6],[s*12.03,9,8],[s*11.3,5,6]],.285,{segments:14,radial:6}),blk2,0,0,0,mast);
    mesh(kit.cyl(.68,.17,'x',10),rimDk,s*19.52,14.2,s<0?4.55:-2.2,car);
  }
  // hose fittings block at the top of the carriage (operator's right)
  mesh(kit.rbox(5.4, 2.4, 3, .4), mastPlain, -13.5, 26, -.4, car); [-15, -12].forEach(x=>mesh(kit.cyl(.6, 1.6, 'z', 10), M.steel, x, 26, 1.6, car));
  const forks = parts.forks = kit.group(car, 0, 0, 2.1);
  const fy = .4 - 2, SH = 27;
  const fshape = poly([[0,fy+SH],[0,fy+2.6],[0,fy,2.6,fy],[FORK_L*.42,fy],[FORK_L+1.75-.4,fy],[FORK_L+1.75,fy+.12,FORK_L+1.75,fy+.5],[FORK_L*.42,fy+FORK_T],[3.6,fy+FORK_T],[1.9,fy+FORK_T,1.9,fy+3.6],[1.9,fy+SH]]);
  [-1,1].forEach(s=>{ mesh(side(fshape, s*7.6-FORK_W/2, FORK_W, .14), forkMat, 0,0,0, forks);
    mesh(kit.rbox(FORK_W+.8, 5.2, 3.4, .5), mastPlain, s*7.6, 15.2, -.7, forks); mesh(kit.rbox(FORK_W+.8, 4.6, 3.4, .5), mastPlain, s*7.6, 8.6, -.7, forks); });

  /* ---- tilt cylinders (nearly level, cowl front to the mast lugs) ---- */
  const TB = [15.4, 39.4, -2.6];
  const tilts = [-1,1].map(s=>{ const cyl = mesh(kit.cyl(1.7, 1, 'y', 14), mastPlain, 0,0,0, truck), rd = mesh(kit.cyl(.8, 1, 'y', 12), M.chrome, 0,0,0, truck); mesh(kit.rbox(3, 5, 4, .6), blk, s*TB[0], TB[1], TB[2]-1, truck); return {s, cyl, rd}; });
  parts.tiltL = tilts[0].cyl; parts.tiltR = tilts[1].cyl;
  const up = new T.Vector3(0,1,0), va = new T.Vector3(), vb = new T.Vector3(), vd = new T.Vector3();
  function seg(m, a, b){ vd.copy(b).sub(a); const L = vd.length(); m.scale.set(1, L, 1); m.position.copy(a).addScaledVector(vd, .5); m.quaternion.setFromUnitVectors(up, vd.normalize()); }

  /* =================== MERGE static meshes by material (fewer draw calls) =================== */
  const moving = new Set([parts.counterweight,mid, inner, car, forks, head, parts.wheelFL, parts.wheelFR, parts.wheelRL, parts.wheelRR, parts.steerL, parts.steerR, body, guard, seat, tank, mast]);
  const keep = new Set([parts.counterweight, parts.hood, parts.cowl, flRod, ...mainRods, ...chains.map(c=>c.f), ...chains.map(c=>c.b), ...tilts.map(t=>t.cyl), ...tilts.map(t=>t.rd)]);
  const inv = new T.Matrix4(), rel = new T.Matrix4();
  function mergeStatic(root){ root.updateMatrixWorld(true); inv.copy(root.matrixWorld).invert(); const buckets = new Map(), victims = [];
    (function walk(o){ o.children.forEach(c=>{ if(c !== root && moving.has(c)) return; if(c.isMesh && !c.isInstancedMesh && !keep.has(c) && !Array.isArray(c.material) && !c.material.map && !c.material.transparent){
        const k = c.material.uuid+'|'+c.castShadow; if(!buckets.has(k)) buckets.set(k, {mat:c.material, cast:c.castShadow, list:[]}); buckets.get(k).list.push(c); victims.push(c); }
      if(!c.isMesh || c.children.length) walk(c); }); })(root);
    buckets.forEach(b=>{ if(b.list.length < 2) return; const pos = [], nor = [], col = [], idx = []; let off = 0; const vc = !!b.mat.vertexColors;
      b.list.forEach(m=>{ rel.multiplyMatrices(inv, m.matrixWorld); const g = m.geometry.clone().applyMatrix4(rel); if(!g.attributes.normal) g.computeVertexNormals();
        const p = g.attributes.position, n = g.attributes.normal, c = g.attributes.color;
        for(let i=0;i<p.count;i++){ pos.push(p.getX(i),p.getY(i),p.getZ(i)); nor.push(n.getX(i),n.getY(i),n.getZ(i)); if(vc){ if(c) col.push(c.getX(i),c.getY(i),c.getZ(i)); else col.push(1,1,1); } }
        if(g.index){ for(let i=0;i<g.index.count;i++) idx.push(g.index.getX(i)+off); } else { for(let i=0;i<p.count;i++) idx.push(i+off); }
        off += p.count; m.parent.remove(m); });
      const mg = new T.BufferGeometry(); mg.setAttribute('position', new T.Float32BufferAttribute(pos,3)); mg.setAttribute('normal', new T.Float32BufferAttribute(nor,3)); if(vc) mg.setAttribute('color', new T.Float32BufferAttribute(col,3)); mg.setIndex(idx);
      const mm = new T.Mesh(mg, b.mat); mm.castShadow = b.cast; mm.receiveShadow = true; root.add(mm); }); }
  [truck, body, parts.counterweight, guard, seat, tank, mast, mid, inner, car, forks, head, parts.wheelFL, parts.wheelFR, parts.wheelRL, parts.wheelRR].forEach(mergeStatic);

  /* =================== POSE =================== */
  const FREE = 58, STAGE = 65.5;   // 58 + 2*65.5 = 189 in
  const state = {lift:0, tilt:0, steer:0, roll:0};
  function pose(p){ Object.assign(state, p||{}); const L = Math.max(0, Math.min(1, state.lift)) * (FREE + 2*STAGE);
    const free = Math.min(L, FREE), st = Math.max(0, L-FREE)/2;
    mid.position.y = st; inner.position.y = 2*st; car.position.y = CY0 + free;
    mainRods.forEach(r=>{ const y0 = RB+RH-12, y1 = RB+RH-2+st; r.scale.y = Math.max(.01, y1-y0); r.position.y = (y0+y1)/2; });
    const hy = RB+1.2+38+2 + free/2; head.position.y = hy; flRod.scale.y = Math.max(.01, hy-(RB+39)); flRod.position.y = (hy+RB+39)/2;
    chains.forEach(c=>{ const top = hy+2, fb = CY0+free+22, bb = RB+22; c.f.scale.y = Math.max(.01, top-fb); c.f.position.y = (top+fb)/2; c.b.scale.y = Math.max(.01, top-bb); c.b.position.y = (top+bb)/2; });
    mast.rotation.x = state.tilt*PI/180;
    truck.updateMatrixWorld(true);
    tilts.forEach(t=>{ va.set(t.s*TB[0], TB[1], TB[2]); vb.set(t.s*15.4, 25.6, -1.4); mast.localToWorld(vb); truck.worldToLocal(vb);
      vd.copy(vb).sub(va); const len = vd.length(); const m = va.clone().addScaledVector(vd, Math.min(.4, 3.6/len)); seg(t.cyl, va, m); seg(t.rd, m, vb); });
    parts.steerL.rotation.y = parts.steerR.rotation.y = state.steer*PI/180;
    parts.wheelFL.rotation.x = parts.wheelFR.rotation.x = state.roll; parts.wheelRL.rotation.x = parts.wheelRR.rotation.x = state.roll*FR/RR; }
  pose({lift:opts.lift||0, tilt:opts.tilt||0, steer:opts.steer||0, roll:opts.roll||0});
  function animate(t){ pose({lift:t}); }

  return { group, parts, animate, pose,
    dims:{length_to_fork_face:97.3, overall_length_with_forks:147, width:44.8, guard_height:G, mast_lowered:MAST_H, wheelbase:WB, fork:[FORK_L,FORK_W,FORK_T], front_tyre:'7.00-15 (28.3 OD)', rear_tyre:'6.50-10 (22 OD)'},
    notes:'Nissan Platinum II family, LPG. Measured on Karl\'s side photo (refs/new-1215/forklift-right-side.jpg) with the 63.8 in wheelbase as scale; rear from forklift-rear-left.jpg. Clean (like new) by default. See forklift.notes.md.' };
};

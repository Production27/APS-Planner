/* APS forklift: Karl's Nissan (Platinum II family, LPG, 7.00-15 drive / 6.50-10 steer tyres), silver body, dark
   grey overhead guard and triple-stage mast, red stripe, shaft carriage with two tall outer posts.
   References (Karl's own truck, these govern): refs/forklift.jpg (front three-quarter, operator's right side),
   refs/new-1215/forklift-right-side.jpg (true side, traced to the inch), refs/new-1215/forklift-rear-left.jpg (rear).
   Side profile measured on forklift-right-side.jpg at PF60 scale (66.9 in wheelbase). Units inches.
   Forks face +Z; the operator's right side is -X. See forklift.notes.md.
   opts: {lift:0..1, tilt:deg (+ forward), steer:inner deg, roll:rad, clean:true (default, like new; clean:false adds light dust)}
   animate(t): t 0..1 = forks on the floor .. full triple-stage lift (free lift first, then the stages).
   Returned object also has pose({lift,tilt,steer,roll}).
   parts: body, counterweight, hood, cowl, guard, seat, tank, mast, mastMid, mastInner, carriage, forks,
          wheelFL, wheelFR, wheelRL, wheelRR, steerL, steerR, tiltL, tiltR */
APS3D.models['forklift'] = function*(T, kit, opts){
  opts = opts || {}; const M = kit.mat, mesh = kit.mesh, PI = Math.PI, DUST = opts.clean === false;
  const group = new T.Group(), parts = {};
  // Tight edge breaks need fewer curve samples than the broad cushion corners.
  kit=Object.create(kit);
  // Flat end faces need no centre point. Keep the original side triangles
  // and face normals, triangulate each cap from its first rim vertex.
  const cylinder=kit.cyl;
  kit.cyl=(r,len,axis,n=24,rTop)=>{
    if(r<.49 && n>8)n=8;
    const g=cylinder(r,len,axis,n,rTop);
    if(g.groups.length!==3)return g;
    const idx=Array.from(g.index.array.subarray(0,g.groups[0].count));
    for(const {start,count} of g.groups.slice(1)){
      const rim=[];
      for(let i=start;i<start+count;i+=3)rim.push(g.index.getX(i));
      if(g.index.getX(start+1)!==rim[1])rim.reverse();
      for(let i=2;i<rim.length;i++)idx.push(rim[0],rim[i-1],rim[i]);
    }
    g.clearGroups();g.setIndex(idx);return g;
  };
  kit.rbox=(w,h,d,r=.25,b=Math.min(r,.25))=>{
    b=Math.min(b,w/2-.01,h/2-.01,d/2-.01);
    if(r-b<.086){
      const x=w/2-b,y=h/2-b,sh=new T.Shape();sh.moveTo(-x,-y);sh.lineTo(x,-y);sh.lineTo(x,y);sh.lineTo(-x,y);
      return new T.ExtrudeGeometry(sh,{depth:d-2*b,bevelSize:b,bevelThickness:b,bevelSegments:1}).center();
    }
    return new T.ExtrudeGeometry(kit.rshape(w-2*b,h-2*b,Math.max(r-b,.01)),{
      depth:d-2*b,bevelEnabled:true,bevelSize:b,bevelThickness:b,bevelSegments:r<1.1?1:2,curveSegments:r-b<.3?1:2
    }).center();
  };
  /* ---- dimensions (measured on Karl's side photo; wheelbase is the scale) ---- */
  const WB = 66.9, FR = 14.5, FW = 7.5, RR = 11, RW = 6.4, FTRK = 48.6, RTRK = 38.6;
  // REAR and G are source profile coordinates before registerSections.
  const REAR = -78.6, G = 80.4, MAST_H = 92.8, FORK_L = 48, FORK_W = 7, FORK_T = 1.75, HW = 21.2;
  const truck = kit.group(group, 0, 0, 7.7725);          // local frame: front axle at z=0; footprint centred on the origin

  /* ---- materials (clean, like new) ---- */
  const silver = kit.paint('#bcbec0', {metalness:.3, roughness:.42, clearcoat:.4, clearcoatRoughness:.4});
  silver.emissive.setHex(0x525456);
  const silverV = silver.clone(); silverV.vertexColors = true;
  const blk = new T.MeshPhysicalMaterial({color:'#3b3c41', roughness:.6, metalness:.2, clearcoat:.2, clearcoatRoughness:.6});
  const blk2 = new T.MeshPhysicalMaterial({color:'#2f3034', roughness:.55, metalness:.2, clearcoat:.3, clearcoatRoughness:.5});
  const mastBlk = new T.MeshStandardMaterial({color:'#4a4b50', roughness:.66, metalness:.35, vertexColors:true});
  const mastPlain = new T.MeshStandardMaterial({color:'#36373b', roughness:.66, metalness:.35});
  const dkPlastic = kit.plastic('#303136', {roughness:.7});
  const vinyl = new T.MeshPhysicalMaterial({color:'#27272b', roughness:.41, metalness:0, clearcoat:.46, clearcoatRoughness:.31});
  // Fine moulded grain on the unbroken vinyl highlights.
  const grain=kit.canvas(256,256,(g,w,h)=>{
    const a=g.createImageData(w,h);let seed=417;
    for(let i=0;i<a.data.length;i+=4){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      a.data[i]=a.data[i+1]=a.data[i+2]=seed>>>24;a.data[i+3]=255;
    }
    g.putImageData(a,0,0);
  });
  vinyl.bumpMap=kit.tex(grain,false);vinyl.bumpScale=.012;
  vinyl.bumpMap.wrapS=vinyl.bumpMap.wrapT=T.RepeatWrapping;
  const rimMat = new T.MeshStandardMaterial({color:'#c4c4bf', roughness:.5, metalness:.3}), rimDk = new T.MeshStandardMaterial({color:'#8e8e8a', roughness:.55, metalness:.3});
  const tyreMat = new T.MeshStandardMaterial({color:'#29292b',emissive:0x161617, roughness:.92, metalness:0});
  const hubMat = new T.MeshStandardMaterial({color:'#3a3b3e', roughness:.6, metalness:.4});
  const tankMat = new T.MeshStandardMaterial({color:'#d4d5d7', emissive:0x525356, roughness:.47, metalness:.35});
  const forkMat = new T.MeshStandardMaterial({color:'#3c3d41', roughness:.55, metalness:.45});
  const piston=new T.MeshStandardMaterial({color:0xe1e7eb,metalness:.81,roughness:.18,emissive:0x999fa5});
  const shaftM = new T.MeshStandardMaterial({color:'#a9a9a4', roughness:.38, metalness:.62});
  const hoseM = blk2;
  const amber = new T.MeshPhysicalMaterial({color:'#c46217', roughness:.25, clearcoat:1});
  const lens = new T.MeshPhysicalMaterial({color:'#e9edf0', roughness:.15, metalness:.3, clearcoat:1});
  const redLens = new T.MeshPhysicalMaterial({color:'#b3161b', roughness:.25, clearcoat:1});
  const whiteLens = new T.MeshPhysicalMaterial({color:'#e8e6df', roughness:.3, clearcoat:1});
  redLens.emissive.setHex(0x59151a);amber.emissive.setHex(0x5d2a06);whiteLens.emissive.setHex(0x76746b);
  const cavity = new T.MeshStandardMaterial({color:'#48494d',emissive:0x353639, roughness:.9, metalness:.1});

  // Keep the finishes distinct in the shaded mast channels and wheel wells.
  for(const [mat,c] of [[blk,0x393a40],[blk2,0x202126],[mastBlk,0x38393e],[mastPlain,0x282931],
    [hubMat,0x353438],[forkMat,0x38393c],[shaftM,0x535457],[vinyl,0x303135],[dkPlastic,0x343539],
    [rimMat,0x5f6060],[rimDk,0x484745],[tyreMat,0x2d2d30]])mat.emissive.setHex(c);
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
    const g = new T.ExtrudeGeometry(shape,{depth:thick-2*b, bevelEnabled:b>0, bevelSize:b, bevelThickness:b, bevelSegments:b<.21?1:2, curveSegments:curveSeg||14});
    g.rotateY(-PI/2); g.translate(x0+thick-b, 0, 0); return g; }
  function poly(pts){ const s = new T.Shape(); pts.forEach((p,i)=>{ if(i===0) s.moveTo(p[0],p[1]); else if(p.length===4) s.quadraticCurveTo(p[0],p[1],p[2],p[3]); else s.lineTo(p[0],p[1]); }); s.closePath(); return s; }
  function smooth(pts, n){ const c = new T.SplineCurve(pts.map(p=>new T.Vector2(p[0],p[1]))); return c.getPoints(n||pts.length*4).map(v=>[v.x,v.y]); }
  function sideDecal(m, x, y, z, sgn){ m.rotation.y = sgn>0 ? PI/2 : -PI/2; m.position.set(x, y, z); return m; }
  function rod(parent, a, b, r, mat){ const va = new T.Vector3(...a), vb = new T.Vector3(...b), d = vb.clone().sub(va), L = d.length();
    const m = new T.Mesh(new T.CylinderGeometry(r,r,L,r<.26?6:8,1,r<.26), mat); m.position.copy(va).addScaledVector(d,.5); m.quaternion.setFromUnitVectors(new T.Vector3(0,1,0), d.normalize()); m.castShadow = m.receiveShadow = true; parent.add(m); return m; }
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
  mesh(new T.BoxGeometry(27, 10.7, 34), blk, 0, 12.65, -34, body);                         // frame / belly
  // Horizontal sections through the casting. Gaps in the skin lead to deep reveals.
  (function rearFace(){
    const weight=parts.counterweight=kit.group(body);
    // Y, half breadth, centre setback from the rear datum, corner sweep.
    // Close stations capture the two rolled lips above and below the air duct.
    const sections=[
      [4.8,6.62,2.4,1.45],[5,7.91,1.68,1.5],[5.5,9.18,1,1.6],
      [6,9.96,.54,1.7],[7,10.89,.3,1.78],[8,11.43,.26,1.86],[10,12.09,.22,1.9],
      [14,13.34,.14,1.68],[17,14.46,.12,1.92],[19,15.27,.1,2.46],
      [20,15.88,.09,2.93],[21,16.67,.06,3.54],[22,17.96,.05,4.23],[23,19.65,.12,4.96],

      [24,21.03,.49,5.88],[24.6,21.17,.82,6.6],[25.1,21.18,1.02,7.2],
      [25.6,21.29,.79,7.65],[26,21.35,.32,8.2],[26.45,21.4,.07,8.5],
      [27,21.44,.13,8.47],[27.6,21.31,.17,8.42],[28,21.24,.2,8.4],[31,21.55,.27,8.41],[33,21.58,.34,8.32],[36,21.63,.25,8.25],
      [36.35,21.64,.04,8.35],[37,21.66,0,8.5],[39,21.64,.14,8.7],
      [40,21.4,.44,8.81],[41,20.95,1.02,9],[42,20.26,2.05,9],
      [42.65,19.24,3.4,8.8],[43,17.55,5.34,8.55]];
    function section(y,k){
      const j=Math.max(1,sections.findIndex(q=>q[0]>=y)),a=sections[j-1],b=sections[j];
      return a[k]+(b[k]-a[k])*(y-a[0])/(b[0]-a[0]);
    }
    const width=y=>section(y,1)-.18*Math.exp(-(((y-29)/2.3)**2));
    const depth=(x,y)=>REAR-1.56+section(y,2)+section(y,3)*
      (1-Math.sqrt(Math.max(0,1-(x/width(y))**2)));
    const seq=(n,fn)=>Array.from({length:n+1},(_,i)=>fn(i/n));
    function surface(rows,mat,rev=false){
      const n=rows[0].length,ix=[],g=new T.BufferGeometry();
      for(let j=1;j<rows.length;j++)for(let i=1;i<n;i++){
        const a=(j-1)*n+i-1,b=a+n;ix.push(a,b,a+1,a+1,b,b+1);
      }
      if(rev)ix.reverse();
      const positions=rows.flat(2);
      for(let j=0;j<positions.length;j+=3){
        const x=positions[j],y=positions[j+1];
        if(y<8.85){
          const ramp=(8.85-y)/4.05;
          positions[j+1]+=ramp*(1.07*Math.exp(-(((x+4.86)/1.26)**2))+
            .92*Math.max(0,(Math.abs(x)-5.5)/4));
        }
      }
      g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
      g.setIndex(ix);g.computeVertexNormals();
      return mesh(g,mat,0,0,0,weight);
    }
    const cast=silver.clone();cast.emissive.setHex(0x646568);cast.side=T.DoubleSide;
    const lining=cast.clone();lining.color.setHex(0x55565a);lining.emissive.setHex(0x202024);
    const back=cavity.clone();back.side=T.DoubleSide;
    const pockets=[[11.65,17.02,5.21,5.21,1.68,1.34],[17.95,22.42,5.27,5.27,.97,1.61],[26.45,36.35,15.97,18.85,3.16,13.5]];
    const levels=sections.map(row=>row[0]).concat([24.66,17.05,22.94,25.9,38,42.36]);
    for(const [a,b] of pockets)levels.push(...seq(8,t=>a+(b-a)*(1-Math.cos(t*PI))/2));
    levels.sort((a,b)=>a-b);
    for(let j=levels.length-1;j;j--)if(levels[j]-levels[j-1]<1e-6)levels.splice(j,1);
    const half=(y,[a,b,w,v,r])=>w+(v-w)*(y-a)/(b-a)-r+Math.sqrt(Math.max(0,r*r-Math.max(0,r-Math.min(y-a,b-y))**2));
    function edge(y){const p=pockets.find(([a,b])=>y>=a-1e-6&&y<=b+1e-6);return p?half(y,p):4.1+9.39*Math.min(1,Math.max(0,(y-22.42)/4.03))}
    function point(x,y){return [x,y,depth(x,y)]}
    for(const sign of [-1,1]){
      function side(y){const a=Math.asin(edge(y)/width(y));return seq(8,t=>point(sign*width(y)*Math.sin(a+t*(PI/2-a)),y))}
      const shoulder=surface(levels.map(side),cast,sign<0);

      const wall=levels.map(y=>{let [x,,z]=side(y).at(-1);return [[x,y,z],[y>=24.66?sign*Math.min(Math.abs(x),21.07+.23*Math.tanh((29.34-y)*2)):x,y,y>=24.66?-55.78:Math.max(z+.38,-69.46-Math.sqrt(Math.max(0,6.78**2-Math.max(0,y-17.84)**2)))]]});
      // Roll the cast edge back into the wheel well over a two inch land.
      const flank=surface(wall.map(([a,b])=>{
        const [x,y,z]=b,r=Math.min(.63,(z-a[2])*.47,Math.max(0,24.7-y));
        return [a,[x,y,z-r],[x-sign*.076*r,y,z-.617*r],[x-sign*.293*r,y,z-.293*r],[x-sign*.617*r,y,z-.076*r],[x-sign*r,y,z]];
      }),cast,sign<0);
      // The two strips meet tangent to the curved back. Share the normal
      // across the split so that the flank catches the same highlight.
      const sn=shoulder.geometry.attributes.normal,fn=flank.geometry.attributes.normal;
      for(let j=0;j<levels.length;j++){
        const a=j*9+8,b=j*6;
        const n=new T.Vector3().fromBufferAttribute(sn,a).add(new T.Vector3().fromBufferAttribute(fn,b)).normalize();
        sn.setXYZ(a,n.x,n.y,n.z);fn.setXYZ(b,n.x,n.y,n.z);
      }
      surface(wall.map(([a,p])=>{
        const [x,y,z]=p,r=Math.min(.63,(z-a[2])*.47,Math.max(0,24.7-y));
        return [[x-sign*r,y,z],[sign*Math.min(14.3,Math.abs(x)-1.96),y,z],[sign*7,p[1],p[1]<23.5?-75.8:Math.max(-73,p[2])],[0,p[1],p[1]<23.5?-75.8:Math.max(-73,p[2])]]}),cast,sign<0);
      for(const y of [4.8,43])surface([side(y),side(y).map(([x,h,z])=>[x,h,y===43?-55.78:-71])],cast,(sign<0)!==(y===43));
    }
    const span=y=>seq(10,t=>point((2*t-1)*edge(y),y));
    for(const [a,b] of [[4.8,pockets[0][0]],...pockets.map((p,i)=>[p[1],pockets[i+1]?.[0]??43])])
      surface(levels.filter(y=>y>=a-1e-6&&y<=b+1e-6).map(span),cast);
    for(const y of [4.8,43])surface([span(y),span(y).map(([x,h])=>[x,h,y===43?-55.78:-71])],cast,y===43);
    for(const p of pockets){
      const [a,b,w,v,r,d]=p,mid=(a+b)/2;
      const ys=levels.filter(y=>y>=a-1e-6&&y<=b+1e-6);
      const rim=[...span(a),...ys.slice(1).map(y=>point(half(y,p),y)),...span(b).reverse().slice(1),...ys.slice().reverse().slice(1).map(y=>point(-half(y,p),y))];
      if(d>6){
        // Concentric, tapered rings connect both lamp seats to the radiused throat.
        const throat=(cut,rise,run)=>rim.map(([x,y,z])=>{
          const u=x*(1-cut/(w+(v-w)*(y-a)/(b-a)));
          const h=y+rise*(b-y)/(b-a)-rise*.49*(y-a)/(b-a);
          return [u,h,depth(u,h)+run];
        });
        surface([rim,throat(.29,.14,-.15),throat(.62,.39,.12),
          throat(3.62,.45,.58),throat(4.02,.56,.88),throat(4.29,1.22,1.58),
          throat(4.67,1.56,2.67)],cast);
        const end=throat(5.21,1.96,5).map(([x,y])=>[x,y,REAR+d]);
        surface([throat(4.67,1.56,2.67),throat(4.81,1.72,3.41),end],lining);
        surface([end,end.map(()=>[0,mid,REAR+d])],back);
        continue;
      }
      const inset=(t,k)=>rim.map(([x,y,z])=>[x*(1-k/w),y+(mid-y)*k*2/(b-a),z*(1-t)+(REAR+d)*t]);
      surface([rim,inset(.019,.26),inset(.065,.46)],cast);
      surface([inset(.065,.46),inset(.19,.68),inset(.35,.74)],cast);
      surface([inset(.35,.74),inset(1,1.05)],lining);
      surface([inset(1,1.05),rim.map(()=>[0,mid,REAR+d])],d<6?lining:back);
    }
    mesh(kit.rbox(26,11.5,.68,.3),cavity,0,31.35,REAR+14.15,weight);
    for(let i=0;i<15;i++)mesh(new T.BoxGeometry(20.3,.12,.48),cavity,0,26.25+i*.5,REAR+12.8,weight);
    mesh(kit.cyl(.69,19,'x',12),lining,0,28.06,REAR+10.6,weight);
    mesh(kit.cyl(2.04,12,'x',28),lining,-1,29.75,REAR+11.05,weight);
    for(const x of [-7.18,5.18])mesh(kit.cyl(2.18,.34,'x',24),mastPlain,x,29.75,REAR+11.05,weight);
    const lens=redLens.clone();lens.emissive.setHex(0x71232b);
    const prism=kit.canvas(96,96,g=>{
      const grad=g.createLinearGradient(0,0,0,12);
      grad.addColorStop(0,'#dfd0d0');grad.addColorStop(1,'#fff');
      g.fillStyle=grad;
      for(let i=0;i<8;i++){g.fillRect(0,0,96,12);g.translate(0,12)}
      g.fillStyle='#f5e7e7';for(let j=0;j<12;j++)g.fillRect(j*8,-96,1,96);
    });
    lens.map=kit.tex(prism);lens.emissiveMap=lens.map;
    for(const sign of [-1,1]){
      for(const [pad,dz,mat] of [[.32,.045,lining],[0,.14,lens]]){
        const pane=surface(seq(22,q=>{
          const t=(1-Math.cos(PI*q))/2;
          const y=28.03+7.42*t+(2*t-1)*pad,hw=(1.41+pad)*Math.sqrt(1-Math.abs(2*t-1)**3.72)*(.99+.16*Math.cos(t*PI));
          return seq(5,u=>{const x=sign*(13.56+2.19*t+hw*(u*2-1));return [x,y,depth(x,y)+.235-dz-.14*Math.sin(u*PI)]})
        }),mat,sign<0);
        if(mat===lens){
          const uv=[];for(let j=0;j<=22;j++)for(let i=0;i<=5;i++)uv.push(i/5,(1-Math.cos(j*PI/22))/2);
          pane.geometry.setAttribute("uv",new T.Float32BufferAttribute(uv,2));
        }
      }
    }
    mesh(kit.cyl(.58,.1,'y',12),back,2.25,27.99,REAR+1.16,weight);
    // Rolled perimeter and recessed circular pin seat.
    mesh(kit.rbox(4.43,1.12,3.28,.28),cast,0,4.67,-76.91,weight);
    const border=kit.rshape(10.73,12.25,1.94).getPoints(5);
    surface([[1.09,.08],[1.052,-.32],[1,-.44],[.958,-.31],[.926,.49]].map(([scale,d])=>
      border.map(p=>[p.x*scale,16.62+p.y*scale,depth(p.x*scale,16.62+p.y*scale)+d])),cast);
    mesh(kit.lathe([[2.4,.19],[2.31,.03],[2.08,-.04],[1.88,.06],[1.69,.27]],20)
      .rotateX(PI/2),lining,0,15.06,REAR+.45,weight);
    mesh(kit.cyl(1.75,.11,'z',20),back,0,15.06,REAR+.71,weight);
    mesh(kit.cyl(.57,7.21,'y',14),rimDk,0,15.36,REAR+.08,weight);
    mesh(kit.lathe([[0,-.57],[.91,-.57],[1.04,-.46],[1.04,.41],[.92,.56],[0,.56]],20),
      rimDk,0,19.03,REAR+.08,weight);
    mesh(kit.cyl(.86,.18,'y',16),rimDk,0,11.81,REAR+.08,weight);
    // Arch over the swept tyre volume and narrow central spine.
    mesh(loft([{z:-73.3,y0:15.36,y1:24,hw:4.8,p:6},{z:-52,y0:15.36,y1:24,hw:4.8,p:7}],16),silver,0,0,0,weight);
    mesh(kit.rbox(39,2.46,18,.36),silver,0,24.14,-64,weight);
    // Raised cast wordmark. Keep the strokes on the curved shoulder.
    const stamp=wideLabel('P30',3.26,1.24,'#cececa');
    stamp.rotation.y=PI;stamp.position.set(0,20.26,REAR+.78);weight.add(stamp);
    const n=poly([[0,0],[.23,0],[.23,.64],[.74,0],[1,0],[1,1],[.77,1],[.77,.36],[.26,1],[0,1]]);
    const a=poly([[0,0],[.26,0],[.33,.21],[.68,.21],[.75,0],[1,0],[.63,1],[.37,1]]);
    a.holes.push(poly([[.4,.43],[.5,.75],[.6,.43]]));
    const ess=poly([[.02,.3],[.27,.3],[.29,.18,.54,.2],[.83,.2,.69,.37],[.28,.44],
      [-.03,.51,.05,.79],[.12,1.03,.53,1],[.93,1,.97,.71],[.73,.71],[.7,.84,.47,.8],
      [.18,.8,.34,.65],[.75,.56],[1.05,.49,.94,.2],[.85,-.03,.48,0],[.07,-.02,.02,.3]]);
    const raised=silver.clone();raised.emissive.setHex(0x717376);
    const stamps=[[n,3.03],[poly([[0,0],[1,0],[1,1],[0,1]]),.8],[ess,2.94],[ess,2.94],[a,3.2],[n,3.03]];
    let x=8.79;
    for(const [shape,width] of stamps){
      const geo=new T.ExtrudeGeometry(shape,{depth:.43,bevelEnabled:true,bevelSize:.025,bevelThickness:.055,bevelSegments:1,curveSegments:4});
      geo.scale(width,2.48,1);geo.rotateY(PI);
      const pos=geo.attributes.position;
      for(let i=0;i<pos.count;i++){
        const h=pos.getY(i);
        pos.setZ(i,pos.getZ(i)+depth(x+pos.getX(i),37.15+h)-REAR+.05);
      }
      mesh(geo,raised,x,37.15,REAR,body);x-=width+.32;
    }
  })();

  // lower side (silver) between the wells: shaped bottom with rounded ends, step notch, rear well front edge leaning
  // Bend the lower return inward below the crease visible on both sides.
  const lowSide = poly([[-15.99,21],[-23.88,21],[-25.32,21,-25.94,22.14],[-28.93,26.3],[-53.6,26.3],[-55.6,26.3,-55.4,24.4],[-53.5,22.1],[-52.3,19.4],[-51.4,16.4],[-50.25,13.4],[-50.18,11.23],[-16.41,11.23]]);
  [-1,1].forEach(s=>{
    mesh(dust(side(lowSide,s>0?HW-6.7:-HW,6.7,.14,5),0,8,27,.42),silverV,0,0,0,body);
    const fold=poly([[14.57,11.21],[21.11,11.21],[20.14,7.07],
      [20.02,6.78,19.66,6.78],[14.57,6.78]]);
    const lip=new T.ExtrudeGeometry(fold,{depth:33.77,bevelSize:.09,bevelThickness:.09,bevelSegments:1,curveSegments:3});
    if(s<0)lip.rotateY(PI);
    mesh(dust(lip,0,8,27,.42),silverV,0,0,s>0?-50.18:-16.41,body);
  });
  // Cast return over the steer tyre.
  for(const s of [-1,1]){
    // Dark inner wall behind the swept steering envelope and return beneath the lip.
    const liner=poly([[-77.29,7.51],[-77.29,20.5],[-71.2,23.74],[-53.3,23.74],
      [-49.3,17.6],[-49.3,7.51],[-58.39,7.51],[-58.41,13.32],
      [-58.6,15.68,-61.42,15.68],[-66.79,15.68],[-69.68,15.68,-69.68,12.38],[-69.68,9.47,-71.39,8.71],[-74.4,7.51]]);
    mesh(side(liner,s>0?5.42:-5.74,.32,.07,3),cavity,0,0,0,body);
    const soffit=poly([[-74.23,23.96],[-71.12,23.29],[-68,22.98],
      [-56.13,22.98],[-53.5,23.87],[-53.5,24.72],[-74.23,24.72]]);
    mesh(side(soffit,s>0?5.48:-19.53,14.05,.12,3),cavity,0,0,0,body);
    const lip=poly([[-74.6,22.19],[-73.41,21.34,-71.6,21.91],
      [-68.42,23.16,-65.8,23.18],[-58.17,23.19],[-55.79,23.22,-54.81,24.68],
      [-54.81,25.7],[-71.7,25.7],[-74.7,25.6,-74.63,22.61]]);
    mesh(side(lip,s>0?15.3:-19.97,4.67,.22,6),silver,0,0,0,body);

  }
  const stripe = poly([[-55.5,24.98],[-55.5,26.12],[-30.2,26.12],[-29.55,24.98]]);
  [-1,1].forEach(s=>{ mesh(side(stripe, s>0?HW-.06:-HW-.12, .18, 0), M.red, 0,0,0, body, false); });
  // black side panel under the rear guard post (carries NISSAN); its curved upper edge is the bottom of the hood
  const swoopPts = smooth([[-48.9,39.6],[-47.6,36.6],[-45.2,35.4],[-41,34.95],[-36.4,34.3],[-33.2,33.2],[-31,31.4],[-29.9,29.6],[-29.2,27.5],[-28.8,26.3]], 40);
  const swoop = poly([[-55.6,26.3],[-55.6,43.6],[-49.2,43.6]].concat(swoopPts));
  const mould = smooth([[-50.4,40],[-48.6,36.1],[-45.7,34.3],[-40,33.6],[-35,32.7],[-32,30.8],[-30.8,28.4],[-30.1,26.6]], 30);
  [-1,1].forEach(s=>{ mesh(side(swoop, s>0?HW-.9:-HW-.25, 1.15, .2, 4), blk, 0,0,0, body);
    mesh(kit.tube(mould.map(p=>[s*(HW+.27), p[1], p[0]]), .23, {segments:18, radial:5}), blk2, 0,0,0, body);
    mesh(kit.tube(swoopPts.slice(0,-3).map(([z,y])=>[s*(HW+.27),y-.4,z-.19]),
      .115,{segments:18,radial:5}),rimDk,0,0,0,body);
    mesh(new T.BoxGeometry(.12,.26,26.31),silver,s*(HW+.21),26.23,-42.23,body);
    const n = wideLabel('NISSAN', 10.9, 2.02, '#f1f2f3'); body.add(sideDecal(n, s*(HW+.31), 28.71, -39.7, s)); });
  // hood / seat deck (silver): top 40, rounded nose at z -23.6
  parts.hood = mesh(loft([{z:-55.4, y0:26, y1:40.2, hw:HW-.8, p:8}, {z:-30, y0:26, y1:40.2, hw:HW-.8, p:8}, {z:-26.6, y0:26.6, y1:39.6, hw:HW-1, p:6.5},
    {z:-25, y0:27.3, y1:37.6, hw:HW-1.4, p:5}, {z:-24, y0:28, y1:34.6, hw:HW-1.9, p:4}, {z:-23.6, y0:28.8, y1:31.6, hw:HW-2.8, p:3}], 32), silver, 0,0,0, body);
  parts.hood.scale.y=.946;parts.hood.position.y=1.43;
  for(const s of [-1,1]){
    mesh(kit.tube(swoopPts.map(([z,y])=>[s*(HW+.21),y,z]),.19,{segments:20,radial:5}),rimDk,0,0,0,body);
    mesh(loft([[-28.68,2.1,26.04,27.97],[-26.45,2.35,26.2,28.44],
      [-24.51,1.42,26.44,29.02],[-23.86,.5,26.61,28.9]]
      .map(([z,hw,y0,y1])=>({z,hw,y0,y1,p:4})),10),blk2,s*17.56,0,0,body);
    mesh(kit.tube([[s*20.9,26.4,-29],[s*19.51,27,-26.45],[s*17,27.71,-24.91],[s*9,27.86,-24.57],[0,27.86,-24.57]],.22,{segments:16,radial:6}),blk2,0,0,0,body);
  }
  // step well (dark, recessed), step tread, operator floor
  mesh(kit.rbox(2*HW-12, 5.38, 12.6, .5), blk2, 0, 23.54, -22.8, body);
  mesh(kit.rbox(2*HW-.6, .6, 9.4, .2), blk, 0, 20.75, -21.2, body);
  for(const s of [-1,1]){
    const stepBack=poly([[-28.4,26.18],[-25.2,21.03],[-16.21,21.03],[-13.91,26.88],[-23.6,26.88],[-24.84,26.18]]);
    mesh(side(stepBack,s>0?15.02:-15.85,.83,.08),blk2,0,0,0,body);
    const tread=kit.rshape(5.26,9.34,.33);
    for(const [row,count] of [2,4,5,4,2,2].entries())for(let j=0;j<count;j++){
      const u=j-(count-1)/2,v=row-2.5;
      const hole=new T.Path();
      hole.absarc(s*(.66*u+.56*v),.87*u-.87*v,.248,0,2*PI,true);
      tread.holes.push(hole);
    }
    for(const z of [-2.68,2.68]){
      const hole=new T.Path();hole.absarc(s*1.85,z,.43,0,2*PI,true);tread.holes.push(hole);
    }
    mesh(new T.ExtrudeGeometry(tread,{depth:.115,bevelEnabled:false,curveSegments:4}).rotateX(-PI/2),
      rimMat,s*18.27,21.13,-21.2,body);
    mesh(new T.BoxGeometry(5.17,.05,9.22),hubMat,s*18.27,21.091,-21.2,body);

    const end=poly([[-29.16,26.78],[-25.67,21.15],[-25.33,21.15],[-26.43,26.71]]);
    mesh(side(end,s>0?15.12:-20.89,5.77,.08,3),blk2,0,0,0,body);
    mesh(kit.tube([[s*21,26.32,-28.53],[s*21,21.36,-25.48],[s*21,21.16,-23.53],[s*21,21.16,-17.3]],.18,{segments:16,radial:6}),rimDk,0,0,0,body);
  }
  mesh(kit.rbox(31.92,1.54,17.74,.2),blk2,0,26.79,-19.47,body);
  for(const s of [-1,1]){

    const x=s*16.04;
    mesh(kit.cyl(.41,.15,'x',12),rimDk,s*20.91,25.25,-26.82,body);
    mesh(kit.cyl(.31,.21,'x',12,.25),rimMat,s*20.91,25.25,-26.82,body);
    mesh(new T.BoxGeometry(.018,.063,.38),vinyl,s*21.025,25.25,-26.82,body).rotation.x=.25;
    mesh(kit.rbox(1.52,.61,.13,.29,.055).rotateY(PI/2),rimMat,x,25.87,-18.63,body);
    mesh(kit.rbox(1.17,.35,.08,.16,.03).rotateY(PI/2),vinyl,x+s*.07,25.87,-18.63,body);
  }
  // cowl / dash (dark grey)
  parts.cowl = mesh(dustDark(loft([
    {z:-10.6,y0:22,y1:38,hw:12.1,p:6},{z:-10,y0:22,y1:44.3,hw:12.25,p:6},
    {z:-9,y0:28.8,y1:45.6,hw:12.28,p:6},{z:-3,y0:30.3,y1:44.7,hw:12.31,p:6},
    {z:-.93,y0:30.3,y1:40,hw:12.35,p:5}],24),0,18,46),blk,0,0,0,body);
  // Open bottom arches in the sloping front wall for the two tilt rams.
  for(const s of [-1,1]){
    const brow=poly([[11.85,31.4],[12.94,31.4],[12.94,38.27],
      [12.94,41.28,15.41,41.28],[17.86,41.28,17.86,38.27],
      [17.86,31.68],[19.01,31.68],[18.67,43.76],[17.97,44.53,11.92,44.56]]);
    for(const [x,y] of [[12.43,34.1],[12.43,37.03],[13.81,41.33],[17.38,40.97],[18.36,36.6],[18.36,33.39]]){
      const hole=new T.Path();hole.absarc(x,y,.24,0,2*PI,true);brow.holes.push(hole);
    }
    const g=new T.ExtrudeGeometry(brow,{depth:.54,bevelSize:.12,bevelThickness:.12,bevelSegments:1,curveSegments:4});
    if(s<0)g.rotateY(PI).translate(0,0,.54);
    const p=g.attributes.position;
    for(let i=0;i<p.count;i++)p.setZ(i,p.getZ(i)-.34*(p.getY(i)-32));
    g.computeVertexNormals();
    mesh(g,blk,0,0,.22,body);
  }
  // Front pressed cover and the two stacked labels alongside the LH tunnel.
  const frontCover=kit.group(truck,0,38,-.29);
  frontCover.rotation.x=-.19;
  mesh(kit.rbox(24.63,12.94,.49,.61,.14),hubMat,0,0,0,frontCover);
  const split=[[-12.17,5.61,.26],[-6.56,5.61,.26],[-5.38,5.23,.26],
    [-4.23,5.22,.26],[8.62,5.22,.26],[12.2,5.61,.26]];
  mesh(kit.tube(split,.086,{segments:16,radial:5}),blk,0,0,0,frontCover);
  mesh(kit.rbox(24.31,.34,.51,.14),blk,0,-.89,.21,frontCover);
  for(const s of [-1,1]){
    mesh(kit.rbox(4.16,.57,.86,.14),mastPlain,s*10.24,-5.33,.39,frontCover);
    for(const x of [8.93,11.56])
      mesh(kit.cyl(.32,.25,'z',6),shaftM,s*x,-5.33,.91,frontCover);
  }
  // 080139. A four-rivet plate and a separate small inventory label.
  mesh(kit.rbox(4.05,2.58,.085,.14,.035),rimDk,-9.83,2.11,.29,frontCover);
  for(const x of [-11.64,-8.02])for(const y of [1.04,3.18])
    mesh(kit.cyl(.096,.086,'z',8),shaftM,x,y,.372,frontCover);
  const inventory=kit.decal(kit.canvas(191,87,g=>{
    g.translate(-99,-3);
    g.fillStyle='#ebe9de';g.fillRect(99,3,191,87);
    g.fillStyle='#303337';
    for(let i=0;i<54;i++)g.fillRect(107+i*3.24,8,1+(i%3===0),43);
    g.font='32px monospace';g.fillText('86638Z',137,81);
  }),1.61,.736);
  inventory.position.set(-10.11,4.217,.264);frontCover.add(inventory);
  const service=kit.decal(kit.canvas(420,290,g=>{
    g.translate(-18,-145);
    g.fillStyle='#bbbcb6';g.fillRect(18,145,420,290);
    g.strokeStyle=g.fillStyle='#43474b';g.lineWidth=2;
    g.font='18px Arial';
    g.fillText('AS TO FIRE HAZARD ONLY',116,222);
    g.fillText('TYPE   LP    INDUSTRIAL TRUCK',116,256);
    g.strokeRect(166,234,39,28);g.strokeRect(155,269,177,25);
    g.fillText('NO.',116,289);
    g.fillText('NISSAN  MOTOR  CO., LTD.',95,323);
    g.font='bold 22px Arial';g.fillText('B',390,410);
    g.beginPath();g.arc(70,268,23,0,2*Math.PI);g.stroke();
    g.fillText('UL',55,276);g.font='11px Arial';
    g.fillText('CLASSIFIED',39,237);g.fillText('c',38,274);g.fillText('US',96,274);
  }),3.54,2.45);
  service.position.set(-9.83,2.15,.34);frontCover.add(service);

  mesh(new T.BoxGeometry(27, 18.5, 1.2), blk, 0, 15.75, -2.54, body);
  for(const x of [-8.5,8.5]){
    mesh(kit.rbox(2.24,.62,11.9,.17),mastPlain,x,43.25,-68.2,body);
    mesh(kit.cyl(.41,.34,'y',6),rimDk,x,43.66,-63.1,body);
  }
  // front fenders (silver): sloped band round the drive tyre with a flat step plate on top
  (function fenders(){ const sh = poly(smooth([[-.18,31.68],[-.57,31.74],[-1.32,31.85],[-4.5,31.7],[-7.3,31.1],[-9.5,29.9],[-11.9,28.2],[-14.3,25.4],[-15.8,22],[-16.4,18.4],[-16.6,13],[-16.3,9.8]], 29)
      .concat([[-16.1,9.7]], smooth([[-15.85,10.02],[-15.9,12],[-15.69,16.9],[-14.95,21.5],[-13.57,24.86],[-11.08,27.53],[-8.1,29.83],[-5.02,30.91],[-2.26,31.17],[-1.12,31.26],[-.19,31.27]], 29)));
    for(const s of [-1,1]){
      const arch=side(sh,s>0?14.6:-32.9,18.3,.108,4);
      // Average coincident normals along the curved sheet only.
      const {position:P,normal:N}=arch.attributes,edges=new Map();
      for(let j=0;j<P.count;j++){
        if(Math.abs(N.getX(j))>.05)continue;
        const k=[P.getX(j),P.getY(j),P.getZ(j)].map(t=>t.toFixed(4)).join('/');
        if(!edges.has(k))edges.set(k,[]);
        edges.get(k).push(j);
      }
      for(const ids of edges.values()){
        const n=new T.Vector3();
        for(const j of ids)n.add(new T.Vector3().fromBufferAttribute(N,j));
        n.normalize();for(const j of ids)N.setXYZ(j,n.x,n.y,n.z);
      }
      // Local draw-down beside the cowl, keeping the outside clearance.
      for(let j=0;j<P.count;j++){
        const z=P.getZ(j);
        const k=Math.max(0,1-Math.abs(z+10)/6)*Math.max(0,Math.min(1,(27-Math.abs(P.getX(j)))/5));
        P.setY(j,P.getY(j)-k*.54);
      }
      mesh(arch,silver,0,0,0,body);
      const trim=poly([[-16.51,21.49],[-14.56,27.78,-7.72,30.86],
        [-4.24,32.45,-1.12,32.26],[-1.12,31.79],[-4.53,31.86,-7.32,30.54],
        [-14.37,27.45,-16.18,21.48]]);
      mesh(side(trim,s>0?19.6:-21.05,1.45,.065,10),rimMat,0,.29,-.24,body);
      mesh(kit.cyl(.236,.23,'y',6),shaftM,s*20.43,22.92,-16.05,body).rotation.x=-1.21;
      const cap=kit.rbox(18.5,10.81,.27,1.48,.08).rotateX(-PI/2);
      const p=cap.attributes.position;
      for(let i=0;i<p.count;i++){
        const z=p.getZ(i)+1.32;
        p.setY(i,p.getY(i)-.029*Math.max(0,-z-1.45)**2-.006*Math.max(0,z-2)**2);
      }
      cap.computeVertexNormals();
      mesh(cap,silver,s*23.75,32,1.32,body);
      // One rolled edge and the two levels of the landing in 080139.
      const edge=[[-16.3,9.93],[-16.45,13],[-16.23,18.4],[-15.65,21.98],
        [-14.14,25.28],[-11.82,28.02],[-9.44,29.74],[-7.28,30.94],[-4.5,31.54],[-1.32,31.69],[-.32,31.52]];
      mesh(kit.tube(edge.map(([z,y])=>[s*32.9,y,z]),.102,{segments:27,radial:5}),rimMat,0,0,0,body);
      mesh(kit.rbox(6.44,9.51,.29,.72,.07).rotateX(-PI/2),rimMat,s*17.62,32.21,1.56,body);
      mesh(kit.rbox(3.04,6.84,.32,.25,.06).rotateX(-PI/2),rimDk,s*15.87,32.49,.51,body);
      for(const [x,z,y] of [[15.96,3.13,32.68],[15.96,.86,32.68],[20.13,5.58,32.4]]){
        mesh(kit.cyl(.44,.09,'y',10),rimDk,s*x,y,z,body);
        mesh(kit.cyl(.339,.23,'y',6),shaftM,s*x,y+.148,z,body);
      }
    }
    // Tangent return from the operator shelf into the step.
    const opening=smooth([[-19.34,21.1],[-18.98,23.57],[-18.2,24.94],
      [-16.23,26.55],[-14.4,28.05],[-12.96,29.89],[-11.96,31.7],
      [-11.05,33.46],[-10.79,35.17],[-11.12,36.83],[-11.84,38.44],
      [-13.43,40.04],[-15.35,41.62],[-15.89,43.06]],32);
    const skin=poly(opening.map(([z,y])=>[z+.59,y]).concat([
      [-14.9,43.48],[-11.1,44.37,-7.38,45.21],[-6.49,44.62],[-2.76,31.79],
      [-11.37,29.49,-15.84,21.09]]));
    const boreShadow=new T.MeshBasicMaterial({color:0x08080a});
    const ports=[[-9.22,32.59,.68],[-7.49,42.20,.166],[-4.71,33.30,.181]];
    for(const [z,y,r] of ports){
      const bore=new T.Path();
      bore.absarc(z,y,r+.09,0,2*PI,true);
      skin.holes.push(bore);
    }
    for(const s of [-1,1]){
      for(const [z,y,r] of ports)
        mesh(kit.cyl(r+.11,.4,'x',16),boreShadow,s*19.58,y,z,body);
      const shell=side(skin,s>0?17.62:-20.04,2.42,.09,6);
      // Draw the flank inwards at both ends of the pressing.
      const pos=shell.attributes.position;
      for(let i=0;i<pos.count;i++){
        const y=pos.getY(i);
        pos.setX(i,pos.getX(i)-s*.0035*(Math.min(y,35)-34)**2);
        if(s<0 && y>40 && pos.getZ(i)<-6.92){
          // Keep the flank planar up to the rolled edge of the shelf.
          const top=44.42+(pos.getZ(i)+11.53)*Math.tan(.302);
          pos.setY(i,Math.min(y,top));
        }
      }
      shell.computeVertexNormals();
      mesh(shell,blk,0,0,0,body);
      const path=[],faces=[];
      for(const [j,[z,y]] of opening.entries()){
        const x=20.04-.0035*(Math.min(y,35)-34)**2;
        const end=12.08+3.35/(1+Math.exp((y-27.4)*1.52));
        const section=[[x,z+.69],[x-.035,z+.38],[x-.17,z+.16],[x-.46,z+.03],
          [x-.89,z],[x-1.56,z+.03],[end,z+.32],[end,z+1.73]];
        section.forEach(([a,b],k)=>{
          const n=path.length/3;
          path.push(s*a,y,b);
          if(k*j)faces.push(n-9,n-8,n,n-9,n,n-1);
        });
      }
      if(s<0)faces.reverse();
      const sweep=new T.BufferGeometry();
      sweep.setAttribute('position',new T.Float32BufferAttribute(path,3));
      sweep.setIndex(faces);sweep.computeVertexNormals();
      mesh(sweep,blk,0,0,0,body);
      for(const [z,y,r] of ports){
        mesh(new T.TorusGeometry(r+.024,.027,4,r>.3?18:10).rotateY(PI/2),hubMat,s*20.044,y,z,body);
      }
      if(s<0)continue;
      const saddle=loft([[-18.32,.76,41.31,41.91],[-18.17,1.81,40.94,42.64],
        [-17.88,2.73,40.24,43.59],[-16.33,3.34,39.87,44.84],
        [-12.86,3.17,39.04,45.04],[-9.34,2.74,39.53,45.22],
        [-7.32,2.24,41.67,45.12]].map(([z,hw,y0,y1])=>({z,hw,y0,y1,p:4})),16);
      mesh(saddle,blk,s*15.94,0,0,body);
    }
  })();

  yield;
  /* =================== OVERHEAD GUARD =================== */
  const guard = parts.guard = kit.group(truck);
  // front legs: one even bow from the cowl to the roof (arc through the measured ends), rear posts a gentle bow too
  function arc(B, Tp, sag, n, fwd){ const cx = Tp[0]-B[0], cy = Tp[1]-B[1], Lc = Math.hypot(cx,cy), ux = cx/Lc, uy = cy/Lc;
    let nx = -uy, ny = ux; if(nx*fwd[0]+ny*fwd[1] < 0){ nx = -nx; ny = -ny; }
    const R = (Lc*Lc/4 + sag*sag)/(2*sag), mx = (B[0]+Tp[0])/2, my = (B[1]+Tp[1])/2, C = [mx - nx*(R-sag), my - ny*(R-sag)];
    const a0 = Math.atan2(B[1]-C[1], B[0]-C[0]), a1 = Math.atan2(Tp[1]-C[1], Tp[0]-C[0]); let da = a1-a0; if(da > PI) da -= 2*PI; if(da < -PI) da += 2*PI;
    const pts = []; for(let i=0;i<=n;i++){ const a = a0+da*i/n; pts.push([C[0]+R*Math.cos(a), C[1]+R*Math.sin(a)]); } return {pts, C, R}; }
  const LEG = arc([.31,32.2], [-23.59,78.2], 3.67, 30, [1,.4]);                 // front edge, bottom to top
  const legFront = LEG.pts, legW = y=>2.92 - (y-32)*.014;
  const legBack = legFront.map(p=>{ const k = (LEG.R - legW(p[1]))/LEG.R; return [LEG.C[0]+(p[0]-LEG.C[0])*k, LEG.C[1]+(p[1]-LEG.C[1])*k]; }).filter(p=>p[1] < 76.2);
  const POST = arc([-55.1,41], [-53.65,76.6], .39, 16, [-1,0]);                // rear post rear edge, bottom to top
  const postFront = POST.pts.map(p=>[p[0]+6.28-(p[1]-41)*.078, p[1]]).filter(p=>p[1] > 43.4 && p[1] < 74.6);
  const gframe = poly(POST.pts.concat([[-53.37,G-.08,-51.93,G]], [[-25.54,G],[-23.59,78.2]], legFront.slice().reverse().slice(1,-3), [[2.69,32.23],[legFront[0][0]-legW(32.2)*1.05,32.2]],
    legBack.slice(1), [[-26.04,77.83],[-50.12,77.83]],postFront.slice().reverse(),[[-48.95,43.4],[-48.95,41]]));
  // Recess in the outward face of each pressed rear upright.
  const flute=poly([[-54.08,53.18],[-53.32,72.82],[-53.26,73.73,-52.33,73.73],
    [-51.39,73.73,-51.39,72.82],[-51.32,53.18],[-51.32,52.51,-52.09,52.51],
    [-53.45,52.51],[-54.08,52.51,-54.08,53.18]]);
  gframe.holes.push(flute);
  for(const s of [-1,1])mesh(side(poly([[-54.46,52.19],[-53.59,74.07],[-51.09,74.07],[-51.02,52.19]]),s>0?18.4:-20.34,1.94,0),blk2,0,0,0,guard);
  [-1,1].forEach(s=>{ mesh(side(gframe, s>0?18.38:-20.6, 2.22, .14, 4), blk, 0,0,0, guard); });
  // The round tie in 080034 is seen almost end-on in 080028.
  // Its ears are thin and inboard of the mitres, outside the grille.
  const ear=poly([[-26.46,80.31],[-20.88,80.31],[-20.14,80.31,-20.14,79.64],
    [-20.14,79.23,-20.62,78.96],[-24.68,76.84],[-26.46,78.41]]);
  for(const s of [-1,1]){
    mesh(side(ear,s>0?18.06:-18.49,.43,.045,5),blk,0,0,0,guard);
    mesh(kit.cyl(.34,.18,'x',10),hubMat,s*18.04,79.64,-20.92,guard);
  }
  rod(guard,[-18.1,79.64,-20.92],[18.1,79.64,-20.92],.263,blk2);

  // A bolted insert. End plates wrap onto the inner faces of the posts.
  const roof=kit.group(guard);
  mesh(kit.rbox(34.58,2.27,1.13,.09),blk,0,78.41,-49.43,roof);
  mesh(kit.rbox(34.58,1.64,1.09,.08),blk,0,78.72,-25.87,roof);
  const slat=poly([[-48.98,79.48],[-26.31,79.48],[-26.31,78.22],
    [-27.03,78.22],[-27.03,78.12],[-48.28,78.12],[-48.28,78.22],[-48.98,78.22]]);
  for(let i=-2;i<=2;i++)mesh(side(slat,i*5.93-.158,.316,.04),mastPlain,0,0,0,roof);
  rod(roof,[-18.17,77.94,-41.25],[18.17,77.94,-41.25],.162,blk2);
  const rail=poly([[-52.38,79.52],[-24.44,79.52],[-22.67,77.58],
    [-22.69,77.12,-23.08,76.9],[-23.73,76.51],[-24.22,76.43,-25.11,77.32],
    [-49.86,77.32],[-50.28,77.32,-50.28,76.83],[-50.28,75.96],
    [-50.28,75.47,-50.78,75.47],[-51.96,75.47],[-52.38,75.47,-52.38,76.02]]);
  for(const s of [-1,1]){
    mesh(side(rail,s>0?17.18:-18.41,1.23,.055,3),blk,0,0,0,roof);
    for(const [z,y] of [[-48.19,78.28],[-51.35,76.33],[-27.06,78.28],[-23.86,77.46]]){
      mesh(kit.cyl(.48,.12,'x',10),rimDk,s*17.13,y,z,roof);
      mesh(kit.cyl(.34,.32,'x',6),shaftM,s*16.94,y,z,roof);
    }
  }
  // 0109. The unsupported upper edge stands proud and the lower
  // edge of each pressing dies back into the channel.
  // Drawn steel, rolled upper lip and narrow opening behind the lip.
  for(let i=0;i<10;i++){
    const y=53.89+i*.539,z=-52.64+i*.012;
    const verts=[],indices=[];
    const cross=[[0,.19],[.29,.22],[.31,.16],[.17,.034],[.055,-.16],[0,-.24]];
    for(const [j,[dx,dy]] of cross.entries())for(let k=0;k<=6;k++){
      const u=Math.sin((k/3-1)*PI/2),w=Math.sqrt(1-u*u);
      verts.push(-20.36-dx*w,y+dy*(.37+.46*w)-.022*u,z+u*.742);
      if(j*k){const n=j*7+k;indices.push(n-8,n-1,n,n-8,n,n-7)}
    }
    const lip=new T.BufferGeometry();
    lip.setAttribute('position',new T.Float32BufferAttribute(verts,3));
    lip.setIndex(indices);lip.computeVertexNormals();
    mesh(lip,rimDk,0,0,0,guard);
    mesh(kit.tube([[-20.37,y+.14,z-.72],[-20.58,y+.23,z-.49],
        [-20.62,y+.231,z],[-20.58,y+.22,z+.49],[-20.37,y+.14,z+.72]],.056,
        {segments:6,radial:4}),vinyl,0,0,0,guard);
  }
  // rear lamps on the rear face of both rear posts: red/amber/white, the two sides alike.
  // (Karl 2026-12-16: the lamps on the truck's right post are broken on the real truck; model them the same as the left.)
  const prisms=kit.tex(kit.canvas(128,128,g=>{
    g.fillStyle='#eee';g.fillRect(0,0,128,128);
    for(let i=0;i<128;i+=6){
      g.fillStyle='#bbb';g.fillRect(i,0,1,128);g.fillRect(0,i,128,1);
      g.fillStyle='#fff';g.fillRect(i+1,0,2,128);g.fillRect(0,i+1,128,2);
    }
  }));
  const stopGlass=[redLens,amber,whiteLens].map(base=>{
    const m=base.clone();m.map=m.bumpMap=m.emissiveMap=prisms;m.bumpScale=.018;return m;
  });
  for(const sx of [-1,1]){
    // Keep seats and lenses in one inclined coordinate system.
    const stop=kit.group(guard,sx*19.34,65.21,-54.78);
    stop.rotation.x=.064;
    mesh(kit.rbox(2.32,12.14,1.41,.23),blk,0,0,.1,stop);
    stopGlass.forEach((m,i)=>{
      const y=(1-i)*3.93;
      mesh(kit.cyl(.98,.36,'z',18,.9).scale(1,1.8,1),m,0,y,-.74,stop,false);
      for(const s of [-1,1])mesh(kit.cyl(.108,.12,'z',6),rimDk,0,y+s*1.49,-.93,stop);
    });
  }
  guard.scale.x=1;
  // Work lamps in wire cages, marker lamps and the grab handle on +X.
  // Fine fluting across the work beam and two-way prisms in the marker.
  function flutedLens(base,w,h,d,r,n,m){
    const mat=base.clone(),g=new T.ExtrudeGeometry(kit.rshape(w-.2,h-.2,r-.1),{depth:d-.2,bevelThickness:.1,bevelSize:.1,bevelSegments:1,curveSegments:4}).center();
    const {position:p,uv}=g.attributes;
    for(let i=0;i<p.count;i++)
      uv.setXY(i,.5+p.getX(i)/w+p.getZ(i)/w,.5+p.getY(i)/h);
    const pattern=kit.canvas(512,512,c=>{
      c.fillStyle='#e6e6e6';c.fillRect(0,0,512,512);
      for(let i=0;i<n;i++){
        const x=i*512/n;
        c.fillStyle='#979797';c.fillRect(x,0,3,512);
        c.fillStyle='#fff';c.fillRect(x+4,0,4,512);
      }
      for(let i=0;i<m;i++){
        const y=i*512/m;
        c.fillStyle='#adadad';c.fillRect(0,y,512,2);
        c.fillStyle='#fff';c.fillRect(0,y+3,512,2);
      }
    });
    mat.map=kit.tex(pattern);mat.bumpMap=mat.map;mat.bumpScale=.023;
    mat.map.wrapS=T.RepeatWrapping;
    return [g,mat];
  }
  const clearGlass=flutedLens(lens,3.48,3.39,.34,1.11,28,12);
  const amberGlass=flutedLens(amber,1.95,3.78,1.42,.31,20,38);
  function legZ(y){ for(let i=0;i<legFront.length-1;i++){ const a = legFront[i], b = legFront[i+1]; if(y>=a[1] && y<=b[1]) return a[0]+(b[0]-a[0])*(y-a[1])/(b[1]-a[1]); } return legFront[legFront.length-1][0]; }
  [-1,1].forEach(s=>{
    const wl=kit.group(guard,s*18.05,70.21,legZ(70.21)+2.72);
    wl.scale.set(1.22,1.16,1.07);
    const beam=kit.group(wl,-s*.21,-.04,.19);
    beam.rotation.y=s*.17;beam.scale.set(.93,.94,1);
    mesh(loft([{z:-1.43,y0:-.98,y1:.98,hw:.87,p:3},
      {z:-1.12,y0:-1.59,y1:1.59,hw:1.52,p:3.2},
      {z:-.26,y0:-1.94,y1:1.94,hw:1.99,p:4},
      {z:1.29,y0:-2,y1:2,hw:2.08,p:4.4},
      {z:1.58,y0:-1.91,y1:1.91,hw:1.98,p:4.4}],20),dkPlastic,0,0,0,beam);
    mesh(...clearGlass,0,0,1.62,beam,false);
    mesh(kit.cyl(.49,.71,'y',10),hubMat,-s*.16,-2.18,.61,wl);
    // Bent lamp tray with two unused holes beside the fixing bolts (0034).
    const flange=kit.rshape(3.62,5.62,.16);
    for(const y of [-1.21,1.21]){
      const hole=new T.Path();hole.absarc(s*1.33,y,.17,0,2*PI,true);
      flange.holes.push(hole);
    }
    const mount=kit.group(wl,s*.85,.12,-1.97);
    mount.rotation.x=-.58;
    // Fold from the lamp plate back to the face of the leg.
    mesh(kit.rbox(2.14,.13,.96,.06),mastPlain,s*.31,2.73,-.39,mount);
    mesh(new T.ExtrudeGeometry(flange,{depth:.12,bevelEnabled:false,curveSegments:4}),mastPlain,0,0,0,mount);
    for(const y of [-1.21,1.21]){
      mesh(kit.cyl(.37,.09,'z',8),rimMat,s*.81,y,.17,mount);
      mesh(kit.cyl(.28,.27,'z',6),shaftM,s*.81,y,.31,mount);
    }
    mesh(kit.rbox(4.03,.14,3.93,.06),mastPlain,0,-2.27,.98,wl);
    mesh(kit.cyl(.26,.28,'y',6),rimDk,-s*.16,-2.47,.61,wl);
    mesh(kit.cyl(.14,.53,'y',8),rimDk,-s*.16,-2.68,.61,wl);
    for(const x of [-2.37,2.37]){
      const line=[[x*.66,2.43,-3.48],[x,2.52,-3.07],[x,2.52,-1],[x,2.52,1.4],[x,2.52,2.79],
        [x,2.46,3.15],[x,2.15,3.24],[x,-1.97,3.24],[x,-2.22,3.13],[x,-2.27,2.81],[x,-2.27,2.26],[x*.77,-2.27,2.14]];
      mesh(kit.tube(line,.108,{segments:28,radial:5}),blk2,0,0,0,wl);
    }
    rod(wl,[-2.32,2.46,3.15],[2.32,2.46,3.15],.104,blk2);
    rod(wl,[-1.59,2.43,-3.48],[1.59,2.43,-3.48],.104,blk2);
    const marker=kit.group(guard,s*19.24,62.87,legZ(62.87)+.29);
    marker.rotation.set(-.43,s*.085,0);
    marker.scale.set(1.09,1.08,1.08);
    mesh(kit.rbox(1.96,3.74,.61,.28),blk2,0,0,0,marker);
    mesh(...amberGlass,0,0,.87,marker,false);
    for(const y of [-1.43,1.43])mesh(kit.cyl(.103,.15,'z',8),hubMat,0,y,1.56,marker);
    mesh(kit.cyl(.35,1.08,'z',10),vinyl,s*.86,-3.46,-.29,wl).rotation.x=-.53;
    mesh(kit.tube([[-s*.16,-2.19,.69],[-s*.16,-2.94,.59],[s*.34,-3.48,.34],[s*.86,-3.46,-.29]],.128,{segments:6,radial:5}),blk2,0,0,0,wl); });
  {
    // Small round fitting on the inside of the opposite upright in 0034.
    mesh(kit.cyl(.66,.59,'x',12),blk2,18.21,68.09,legZ(68.09)-1.29,guard);
    mesh(kit.cyl(.48,.13,'x',12),shaftM,17.88,68.09,legZ(68.09)-1.29,guard);
    const x=19.38;
    const a=legZ(59.46)-2.74,b=legZ(65.81)-2.74;
    for(const [y,z] of [[59.46,a],[65.81,b]]){
      mesh(kit.cyl(.42,.38,'z',10),hubMat,x,y,z,guard);
    }
    mesh(kit.tube([[x,59.46,a+.29],[x,59.46,a-.78],[x,59.81,a-1.36],
      [x,60.28,a-1.77],[x,64.91,b-1.48],[x,65.52,b-1.34],[x,65.81,b-.87],[x,65.81,b+.26]],
      .233,{segments:18,radial:6}),blk2,0,0,0,guard);
  }
  (function stickers(){
    const fuel=kit.decal(kit.canvas(216,76,g=>{
      g.fillStyle='#e8e7db';g.beginPath();g.roundRect(1,1,214,74,9);g.fill();
      g.fillStyle='#42454a';g.font='59px Arial';
      for(const [i,ch] of [...'LPG'].entries())g.fillText(ch,16+i*71,59);
    }),2.14,.73);
    sideDecal(fuel,-20.68,51.86,-52.59,-1);fuel.rotation.order='YXZ';fuel.rotation.z=.038;guard.add(fuel);
    const dealerC = ()=>kit.canvas(512,256,(g,w,h)=>{ g.fillStyle='#f2efe2'; g.fillRect(0,0,w,h); g.scale(2,2);g.fillStyle='#b38b35';g.strokeStyle='#282623';g.lineWidth=2.8; g.font='800 34px Arial'; g.textAlign='center'; g.strokeText('WILLMAR',128,38);g.strokeText('FORKLIFT',128,72);g.fillText('WILLMAR',128,38); g.fillText('FORKLIFT',128,72); g.fillStyle="#272524"; g.font='600 17px Arial'; g.fillText('Willmar, MN • 320-235-9224',128,98);
      g.font='italic bold 14px Arial';g.fillText('www.willmarforklift.com',128,119);
      g.lineWidth=1;g.strokeRect(6,6,244,116);
    });
    for(const s of [-1,1]){
      body.add(sideDecal(kit.decal(dealerC(),4.8,2.4),s*(HW+.28),34.1,-51.5,s));
      mesh(kit.rbox(.15,15.7,.18,.05),blk2,s*21.29,34.24,-55.71,body);
    }
    body.add(sideDecal(kit.decal(kit.canvas(64,32,(g,w,h)=>{ g.fillStyle='#e4d6c0'; g.fillRect(0,0,w,h); g.fillStyle='#8a6d4a'; for(let i=0;i<4;i++) g.fillRect(6,5+i*6,w-12,2); }), 2.8, 1.2), -19.22, 44.3, -52.4, -1));
    const hand = kit.label('N1235', {w:7.1, h:3.22, color:'rgba(238,238,238,.9)', font:'italic 500 80px "Segoe Script","Comic Sans MS",cursive'}); guard.add(sideDecal(hand, -20.66, 79.08, -38.4, -1));
    guard.userData.dealer = dealerC;
  })();

  yield;
  /* =================== OPERATOR AREA =================== */
  const seat = parts.seat = kit.group(truck, 0, 39.97, -39.1);
  mesh(kit.rbox(16, 1.25, 15, .4), blk, 0, .93, 0, seat);for(const s of [-1,1])mesh(kit.rbox(1.48,.56,16,.16),hubMat,s*6,.12,0,seat);
  mesh(new T.BoxGeometry(17.8,.64,17),blk2,0,-.31,0,seat);
  for(const s of [-1,1]){
    mesh(kit.rbox(.74,.77,18.43,.12),hubMat,s*7.15,.33,.82,seat);
    for(const t of [-1,1]){
      const link=mesh(kit.rbox(.52,.91,10.42,.13),hubMat,s*7.89,1.14,-.23,seat);
      link.rotation.x=t*.13;
      mesh(kit.cyl(.34,.28,'x',8),rimDk,s*8.23,1.11,t*4.42,seat);
    }
    mesh(kit.tube([[s*7.33,1.24,-7.49],[s*9.63,1.42,-8.3],[s*10.5,1.67,-3.7],
      [s*10.54,2.47,.44],[s*10.24,4.59,.88]],.36,{segments:12,radial:6}),hubMat,0,0,0,seat);
  }
  // Bucket cushion, raised thighs at the two edges and a rolled waterfall nose.
  const cushion=loft([[-9,8,4.3],[-8,9,5],[-6,9.45,5.05],[-3,9.58,4.86],
    [0,9.55,4.9],[3,9.41,5.28],[6,9.3,5.47],[7.8,9.24,5.39],
    [8.53,9.12,5.16],[8.96,8.83,4.72],[9.25,8.41,4.26],[9.37,8.18,3.69]]
    .map(([z,hw,y1])=>({z,hw,y1,y0:1.54+Math.max(0,z-7)*.44,p:4})),36);
  const cp=cushion.attributes.position;
  for(let i=0;i<cp.count;i++){
    const x=cp.getX(i),y=cp.getY(i),z=cp.getZ(i);
    cp.setY(i,y-.42*Math.exp(-((x/4)**2))*Math.max(0,1-Math.abs(z)/8)+Math.exp(-(((Math.abs(x)-7.45)/1.72)**2))*1.86*
      Math.min(1,Math.max(0,(y-2.6)/1.85))*Math.min(1,(9.38-z)/4));
  }
  cushion.computeVertexNormals();
  mesh(cushion,vinyl,0,0,0,seat);
  for(const s of [-1,1]){
    // Follow actual loft vertices along the inside of each bolster. In a
    // 36-sample section, vertices 7 and 11 sit at about 0.585 half-width.
    const seam=[];
    for(let j=1;j<12;j++){
      const k=j*36+(s>0?7:11);
      seam.push([cp.getX(k),cp.getY(k)+.024,cp.getZ(k)]);
    }
    mesh(kit.tube(seam,.065,{segments:23,radial:5}),vinyl,0,0,0,seat);
    const welt=[];
    for(let j=1;j<11;j++){
      const k=j*36+(s>0?1:17);
      welt.push([cp.getX(k)+s*.029,cp.getY(k),cp.getZ(k)]);
    }
    for(let k=2;k<=9;k++){
      const i=10*36+(s>0?k:18-k);
      welt.push([cp.getX(i),cp.getY(i)+.032,cp.getZ(i)]);
    }
    mesh(kit.tube(welt,.073,{segments:24,radial:5}),vinyl,0,0,0,seat);
  }
  // Seat weight dial in a recessed bezel and bent slide release, EC1067X.
  mesh(kit.rbox(5.3,1.49,.64,.41),hubMat,0,2.54,8.83,seat);
  mesh(kit.cyl(.86,.62,'z',16),rimDk,1.25,2.46,9.32,seat);
  mesh(kit.cyl(.66,.19,'z',12),blk2,1.25,2.46,9.67,seat);
  for(let i=0;i<8;i++)mesh(kit.cyl(.17,.48,'z',6),hubMat,
    1.25+.82*Math.cos(i*PI/4),2.46+.82*Math.sin(i*PI/4),9.31,seat);
  rod(seat,[6.2,.49,6],[6.2,.57,10.43],.18,hubMat);
  mesh(kit.cyl(.31,2.1,'x',10),hubMat,6.95,.57,10.43,seat);
  const back = kit.group(seat, 0, 4.3, -8.6); back.rotation.x = -.087;back.scale.y=1.12;
  mesh(loft([{z:-2, y0:.5, y1:14.4, hw:8.6, p:5},{z:-.5, y0:0, y1:15.3, hw:9.4, p:6},{z:1.3, y0:.4, y1:14.9, hw:9.2, p:6},{z:2.1, y0:1.5, y1:13.8, hw:7.6, p:5}], 22), vinyl, 0,0,0, back);
  mesh(kit.rbox(16.4, 5.4, 2.4, 1.2), vinyl, 0, 3.2, 1.6, back);                  // lumbar bolster
  // Curved hip guards with open centres and separate textured caps.
  for(const s of [-1,1]){
    const arm=kit.group(seat,s*10.28,0,-1.26);
    arm.scale.set(.94,1,.89);
    const wing=poly([[-10.34,.14],[-7.11,3.21,-6.94,9.61],[-6.91,10.8,-5.92,10.8],
      [1.35,10.8],[2.56,10.8,2.56,9.55],[2.56,1.03],[2.51,.32,1.22,.12],
      [1.11,8.65],[1.1,9.45,.31,9.45],[-4.93,9.45],[-5.64,9.45,-5.64,8.52],
      [-5.71,3.62,-8.68,.09]]);
    mesh(side(wing,-.75,1.5,.17,5),vinyl,0,0,0,arm);

    const pad=kit.rbox(3.03,9.83,.68,1.12,.25).rotateX(PI/2);
    const pv=pad.attributes.position;
    for(let i=0;i<pv.count;i++){
      const z=pv.getZ(i);
      pv.setX(i,pv.getX(i)*(.94-.023*z));
      pv.setY(i,pv.getY(i)-.013*z*z);
    }
    pad.computeVertexNormals();
    mesh(pad,dkPlastic,0,11.16,-2.21,arm);
    mesh(kit.cyl(.84,.18,'x',12),rimDk,-s*.82,3.9,-6.33,arm);
    mesh(kit.cyl(.58,.42,'x',6),shaftM,-s*1.04,3.9,-6.33,arm);
    mesh(kit.tube([[0,1.26,-9.4],[0,2.57,-7.51],[0,3.94,-6.69],
      [0,6.11,-6.17],[0,9.84,-5.88]],.46,{segments:9,radial:6}),vinyl,0,0,0,arm);
    for(const z of [-4.08,-.51])mesh(kit.cyl(.137,.085,'y',8),rimDk,0,11.47,z,arm);
    mesh(kit.rbox(1.57,1.31,11.6,.29),blk2,0,.66,-3.88,arm);
    for(const z of [-8.68,1.14])mesh(kit.cyl(.39,.25,'x',10),rimDk,s*.83,.79,z,arm);

    const belt=mesh(side(poly([[-6.4,2.1],[-4.85,5.78],[-4.13,6.05],[-5.6,2.04]]),-.78,1.56,0),dkPlastic,0,0,0,arm);
    belt.position.x=-s*.83;
  }
  mesh(kit.rbox(1.62,2.11,1.38,.26),blk,8.49,4.22,-6.31,seat).rotation.x=.34;
  mesh(kit.rbox(1.25,.34,.98,.12),M.red,8.49,5.21,-5.97,seat).rotation.x=.34;
  const shellBack=kit.rshape(16.41,13.96,2.63);
  shellBack.holes.push(poly([[-5.72,-4.08],[5.72,-4.08],[5.72,3.94],[2.21,3.94],
    [1.54,4.84],[-1.54,4.84],[-2.21,3.94],[-5.72,3.94]]));
  for(const x of [-5.2,5.2])for(const y of [-4.87,4.94]){
    const hole=new T.Path();hole.absarc(x,y,.46,0,2*PI,true);shellBack.holes.push(hole);
  }
  mesh(new T.ExtrudeGeometry(shellBack,{depth:.63,bevelThickness:.14,bevelSize:.14,
    bevelSegments:1,curveSegments:4}),dkPlastic,0,7.84,-2.51,back);
  for(const s of [-1,1]){
    mesh(kit.rbox(1.83,11.8,2.1,.81),vinyl,s*7.55,7.41,1.98,back);
  }

  for(const s of [-1,1]){
    mesh(loft([[-51,1.1,.23],[-48,2.2,.67],[-34,2.66,.81],[-30,2.44,.72],[-27.8,1.8,.16]]
      .map(([z,hw,h])=>({z,hw,y0:38.55,y1:39.55+h,p:3})),16),silver,s*12.62,0,0,body);
  }
  // Two broad spokes toward the mast, no rim spinner in 142432.
  // Seen between the chains in 142441 and partly behind the leg in 080034.
  const seatMark=wideLabel('NISSAN',4.55,.91,'#c3c3c1');
  seatMark.position.set(0,12.63,2.13);back.add(seatMark);
  const col = kit.group(truck, 4.58, 44.72, -15.45); col.rotation.x = -.585;
  // One moulded cover. Section Z follows the tilted shaft above the cowl.
  const cover=[[26.27,1.66,-13,2.32],[27,1.81,-13,2.47],[32.46,1.86,-11.62,2.21],
    [35.42,2.61,-11.51,2.42],[38.19,4.08,-12.31,3.09],[40.36,4.3,-13.57,4.25],
    [43.81,4.3,-14.25,4.32],[47.35,4.02,-16.21,4.03],[51.4,3.81,-19.29,3.8],
    [54.21,3.65,-20.99,3.47],[55.26,3.29,-21.31,2.93],[55.86,2.31,-21.86,2.1]];
  mesh(loft(cover.map(([z,hw,c,d])=>({z,hw,y0:-c-d,y1:-c+d,p:4})),24).rotateX(-PI/2),dkPlastic,3.4,0,0,truck);
  mesh(kit.rbox(4,.52,5,.22),hubMat,3.4,26.68,-13,truck);

  rod(col,[4.19,.4,0],[4.58,3.63,-3.2],.21,shaftM);
  mesh(kit.rbox(.67,2,.95,.29),vinyl,4.58,4.1,-3.6,col).rotation.x=-.66;

  for(const s of [-1,1])mesh(kit.cyl(.22,.53,'z',8),rimMat,s*2.69-1.18,10.2,-2.24,col);
  mesh(new T.TorusGeometry(5.8, .59, 9, 46).rotateX(PI/2), vinyl, 0, 14.8, 0, col);
  for(const s of [-1,1]){
    const arm=kit.group(col,0,14.53,0);arm.rotation.y=s*PI/3;
    const spoke=loft([[1.27,1.04,.49],[2.25,1.1,.39],[4.41,.99,.31],[5.18,1.04,.34],[5.62,1.26,.41]]
      .map(([z,hw,h])=>({z,hw,y0:-h+(z-3)*.12,y1:h+(z-3)*.12,p:4})),12);
    mesh(spoke,vinyl,0,0,0,arm);
  }
  mesh(kit.lathe([[0,12.49],[1.78,12.49],[2.26,13.58],[2.55,14.21],[2.48,14.96],[2.12,15.38],[1.92,15.61],[1.37,15.81],[0,15.81]],26),vinyl,0,0,0,col);
  const horn=kit.decal(kit.canvas(400,180,g=>{
    g.fillStyle='#cccac5';g.textAlign='center';g.font='900 74px Arial';g.fillText('NISSAN',200,143);
    g.strokeStyle='#aaa9a7';g.lineWidth=6;g.beginPath();
    g.moveTo(166,28);g.lineTo(193,28);g.lineTo(212,13);g.lineTo(212,61);g.lineTo(193,45);g.lineTo(166,45);g.closePath();g.stroke();
    for(const r of [17,29]){g.beginPath();g.arc(212,37,r,-.76,.76);g.stroke()}
  }),2.28,1.03);

  horn.rotation.x=-PI/2;horn.rotation.z=PI;horn.position.set(0,15.84,0);col.add(horn);
  for(const s of [-1,1]){
    const folds=s>0?6:7,profile=[[.22,3.41]];
    for(let i=0;i<folds;i++){
      const d=3.5+2.07*i/folds,r=1.57-.84*i/folds;
      profile.push([r-.24,d],[r,d+.09],[r-.03,d+.17]);
    }
    profile.push([.53,5.64],[.22,5.64]);
    mesh(kit.lathe(profile,10).rotateZ(-s*PI/2),dkPlastic,0,10.8,0,col);
  }
  rod(col, [1.4,10.8,0], [6.2,11.13,.33], .26, blk); mesh(kit.cyl(.5,1.95,'x',14), vinyl, 6.7,11.17,.37, col);
  rod(col,[-2,10.75,0],[-6.1,11.34,-.66],.25,blk);
  mesh(kit.cyl(.47,1.85,'x',10),vinyl,-6.42,11.34,-.66,col);
  for(const x of [-6.74,-6.59,-6.08]){
    mesh(kit.cyl(.487,.046,'x',10),rimDk,x,11.34,-.66,col);
  }
  const switchBand=kit.decal(kit.canvas(256,160,g=>{
    g.fillStyle='#eeeeeb';g.font='bold 52px Arial';g.textAlign='center';
    g.fillText('☼  •',128,48);g.fillText('OFF •',128,104);g.fillText('← →',128,151);
  }),.85,.61);
  switchBand.position.set(-6.26,11.61,-1.08);switchBand.rotation.set(-.56,PI,0,'YXZ');col.add(switchBand);
  // Cowl ignition below and to the operator's right of the tilt cover.
  mesh(kit.cyl(.59,.5,'z',14),hubMat,-1.86,41.71,-16.56,truck);
  mesh(kit.cyl(.4,.51,'z',12),rimDk,-1.86,41.71,-16.73,truck);
  mesh(kit.rbox(.29,.14,.54,.05),shaftM,-1.86,41.71,-17.21,truck);
  // Small tied rectangular unit behind the opposite leg in 080008 and 080019.
  const pickUp=kit.group(guard,19.34,59.06,legZ(59.06)-4.18);
  pickUp.rotation.x=.34;
  mesh(kit.rbox(.61,1.42,3.12,.13),vinyl,0,0,0,pickUp);
  const bandMat=new T.MeshStandardMaterial({color:0xeaaa24,roughness:.55});
  mesh(kit.rbox(.69,1.48,.24,.06),bandMat,0,0,.58,pickUp);
  mesh(kit.tube([[0,.65,-1.18],[0,1,-1.26],[0,1.26,-.65],[0,2.8,-.17],[0,3.5,.22]],
    .069,{segments:10,radial:5}),blk2,0,0,0,pickUp);
  rod(pickUp,[0,.54,.17],[0,1.14,.22],.12,rimMat);
  rod(pickUp,[0,1.14,.22],[0,1.14,1.76],.12,rimDk);
  rod(truck,[12.7,42,-14],[12.7,48,-19.31],.41,hubMat);
  mesh(kit.cyl(.71,3.1,'y',12),vinyl,12.7,48.67,-19.62,truck).rotation.x=-.32;
  // Lower instrument fascia and curved housings over the two kick panels.
  mesh(loft([{z:-16.38,hw:11.19,y0:41.56,y1:43.67,p:6},
    {z:-13.14,hw:11.8,y0:38.31,y1:44.09,p:6},{z:-9.5,hw:12.13,y0:25,y1:44,p:6}]),blk2,0,0,0,truck);

  mesh(loft([[-19.65,1.41,43.45,46.11],[-19.36,1.95,42.61,46.77],
    [-18.51,2.27,41.83,47.08],[-15.24,2.38,41.55,47.11],
    [-12.66,2.13,42.02,46.79],[-11.81,1.4,42.74,45.61]]
    .map(([z,hw,y0,y1])=>({z,hw,y0,y1,p:4})),16),blk,12.59,0,0,truck);
  mesh(kit.rbox(2.53,.54,5.4,.26),blk2,12.52,47.12,-17.48,truck);
  for(const x of [11.12,13.91])mesh(kit.rbox(.41,.68,5.67,.19),blk, x,47.21,-17.49,truck);
  mesh(kit.cyl(.35,.56,'y',12),hubMat,12.7,50.28,-20.14,truck).rotation.x=-.32;
  mesh(kit.cyl(.86,2.43,'x',14),shaftM,12.56,47.26,-13.58,truck);
  mesh(kit.cyl(.34,3.17,'x',6),blk2,12.56,47.26,-13.58,truck);
  mesh(kit.cyl(.31,.22,'z',6),hubMat,13.45,43.76,-17.48,truck);
  mesh(kit.cyl(.61,.52,'z',10),rimDk,7.59,43.06,-16.57,truck);
  mesh(kit.rbox(.69,.37,1.64,.14),blk2,7.59,43.06,-17.54,truck);
  const bank=loft([[-20.01,3.96,42.84,43.72],[-19.64,4.61,41.82,44.14],
    [-17.18,4.85,41.33,44.48],[-14.61,4.83,38.65,44.49],[-11.25,4.22,37.4,44.86]]
    .map(([z,hw,y0,y1])=>({z,hw,y0,y1,p:7})),20);
  bank.translate(0,0,16).scale(1,1,.85).translate(0,0,-13.36);
  mesh(bank,blk,-6.86,-.58,0,truck);
  // Six sloping covers just below the concertina boots in 080000.
  const fin=poly([[-17.46,41.44],[-17.26,43.35],[-17.04,43.56],[-15.32,43.56],
    [-14.89,41.27],[-17.32,41.27]]);
  for(let i=0;i<6;i++){
    const cover=side(fin,-11.15+i*1.49,1.28,.072,2);
    const p=cover.attributes.position;
    for(let j=0;j<p.count;j++){
      const t=Math.max(0,Math.min(1,(-p.getX(j)-7.6)/3.6));
      p.setZ(j,p.getZ(j)+t*t*(.59+.47*(43.65-p.getY(j))));
    }
    cover.computeVertexNormals();
    mesh(cover,dkPlastic,0,0,0,truck);
  }
  // Actual well with rolled opening and recessed moulded bottom.
  // The rim, recessed cup and riveted plate share one inclined moulding.
  const consoleTop=kit.group(truck,-15.31,44.92,-11.72);
  consoleTop.rotation.x=-.302;
  const pod=kit.rshape(8.97,10.15,1.23),cupHole=new T.Path();
  cupHole.absarc(.58,-1.63,1.79,0,PI*2,true);pod.holes.push(cupHole);
  const tray=new T.ExtrudeGeometry(pod,{depth:2.94,bevelSize:.28,bevelThickness:.32,bevelSegments:2,curveSegments:8});
  tray.rotateX(-PI/2);
  const tp=tray.attributes.position;
  for(let i=0;i<tp.count;i++){
    const x=tp.getX(i),y=tp.getY(i);
    if(x< -3.3)tp.setX(i,x+.31*Math.pow((y-1.92)/1.92,2));
  }
  tray.computeVertexNormals();
  mesh(tray,blk,0,-3.22,0,consoleTop);
  mesh(kit.cyl(1.59,.19,'y',24),vinyl,.58,-2.98,1.63,consoleTop);
  mesh(kit.lathe([[1.91,-.14],[1.87,0],[1.73,.11],[1.58,.13],[1.46,0],[1.41,-3.01]],36),
    blk2,.58,0,1.63,consoleTop);
  mesh(kit.rbox(.76,.19,1.29,.12),hubMat,-11.33,43.73,-16.49,truck).rotation.x=-.18;
  mesh(kit.cyl(.17,.09,'y',8),rimDk,2.96,.04,4.29,consoleTop);
  const plate=kit.decal(kit.canvas(480,360,(g,w,h)=>{
    // 080000 resolves the maker but not the stamped values.
    g.fillStyle='#d7d6cb';g.fillRect(0,0,w,h);g.fillStyle=g.strokeStyle='#a6a69f';
    g.strokeRect(7,7,466,346);
    g.fillStyle='#636465';g.fillRect(6,6,468,43);g.fillRect(6,323,468,31);
    g.fillStyle='#f3f1e6';g.font='italic bold 32px Arial';g.fillText('NISSAN',33,39);
    g.font='19px Arial';g.textAlign='center';g.fillText('NISSAN MOTOR CO., LTD.',240,346);
    g.fillStyle='#90918c';
    for(let i=1;i<7;i++)g.fillRect(10,21+31*i,460,2);
    for(let x=158;x<450;x+=105)g.fillRect(x,49,2,159);
    g.fillRect(53,236,9,76);g.fillRect(53,306,152,6);g.strokeRect(68,242,113,56);
    for(const x of [12,468])for(const y of [12,348]){g.beginPath();g.arc(x,y,7,0,7);g.fillStyle='#a3a49d';g.fill();g.stroke()}
  }),5.14,3.65);
  plate.material.transparent=false;
  plate.material.depthWrite=true;
  plate.material.emissiveMap=plate.material.map;
  plate.material.emissive.setHex(0x606060);
  mesh(kit.rbox(5.21,3.72,.076,.16,.026).rotateX(-PI/2),rimMat,.05,.033,-2.72,consoleTop);
  plate.rotation.set(-PI/2,0,PI);plate.position.set(.05,.083,-2.72);consoleTop.add(plate);
  for(const x of [-2.35,2.45])for(const z of [-4.4,-1.04])
    mesh(kit.cyl(.112,.078,'y',8),rimDk,x,.121,z,consoleTop);
  // The data panel falls away toward the driver behind the cup rim.
  registerSections(consoleTop,v=>{
    const fall=Math.max(0,-v.z-.82);
    v.y-=fall*.115;
    if(v.y<-.6){
      const roll=Math.min(1,(-v.y-.6)/2.55);
      v.z+=fall*(.12*roll+.43*roll*roll);
    }
  });
  for(const x of [7.54,-1.49,-6.92]){
    const pz=x<-5?-14.07:-14.14;
    const pedal=kit.group(truck,x,x<-5?31.23:33.32,pz);
    pedal.rotation.x=x<-5?-.76:-.95;
    mesh(kit.rbox(x<-5?1.84:3.08,.34,x<-5?4.81:3.02,.16),blk,0,-.36,0,pedal);
    mesh(kit.cyl(.38,1.94,'x',8),hubMat,0,-.58,0,pedal);
    if(x<-5){
      const lever=poly([[-17.68,26.4],[-17.59,27.86],[-14.47,31.7],[-13.5,31.38],
        [-14.36,29.81],[-16.73,26.39]]);
      mesh(side(lever,x-.43,.86,.11,3),hubMat,0,-.49,1.06,truck);
      rod(truck,[x,29.92,-14.6],[x,30.67,-14.12],.33,hubMat);
      mesh(kit.cyl(.36,1.37,'x',10),rimDk,x,27.63,-16.36,truck);
    }else rod(truck,[x,26.36,-14],[x,33.32,pz],.51,hubMat);
    mesh(kit.rbox(x<-5?2.52:3.82,.52,x<-5?7.62:3.72,.22),hubMat,0,0,0,pedal);
    if(x<-5){
      for(let i=0;i<12;i++)mesh(new T.BoxGeometry(.095,.165,7.22),shaftM,(i-5.5)*.18,.32,0,pedal);
      mesh(kit.tube([[x,28.52,-16.18],[x-1.4,28.44,-16.25],[x-3.2,28.56,-14.83],
        [x-3.88,29.52,-12.34]],.104,{segments:10,radial:5}),shaftM,0,0,0,truck);
    }else for(let i=-4;i<=4;i++)mesh(new T.BoxGeometry(3.5,.13,.14),rimDk,0,.3,i*.381,pedal);
  }
  const checks=kit.canvas(1024,432,(g,w,h)=>{
    g.fillStyle='#a2a3a4';g.fillRect(0,0,w,h);
    g.scale(.92,.82);
    for(let i=0;i<56;i++)for(let j=0;j<25;j++){
      g.save();g.translate(i*25.6+13,j*24+12);g.rotate((i+j)%2?.73:-.73);
      g.fillStyle='#58595a';g.beginPath();g.ellipse(1,1,3.2,9,0,0,7);g.fill();
      g.fillStyle='#b5b6b9';g.beginPath();g.ellipse(0,-1,2.75,8.5,0,0,7);g.fill();
      g.fillStyle='#e0e1e1';g.fillRect(-3,-7,1.5,14);g.restore();
    }
  });
  const matPlate=kit.decal(checks,31.84,18.09);
  matPlate.rotation.x=-PI/2;matPlate.position.set(0,27.61,-19.43);body.add(matPlate);
  // four hydraulic levers on the operator's right (-X) of the column
  [-3.87,-5.69,-7.51,-9.33].forEach((x,i)=>{
    // In side elevation the paddles resolve as two overlapping pairs.
    const gripX=x-.39-i*.74,gripY=[56.84,56.48,54.79,54.44][i],gripZ=[-22.87,-22.5,-24.17,-23.83][i];
    mesh(kit.tube([[x,43.98,-15.52],[x,46.36,-16.29],[x-.11*i,48.31,-16.24],
      [gripX+.48,gripY-2.13,-16.81-i*.24],[gripX+.19,gripY-.5,-18.09-i*.37],
      [gripX,gripY,gripZ+2.21],[gripX,gripY,gripZ+.61]],.247,{segments:19,radial:6}),shaftM,0,0,0,truck);
    const k=mesh(loft([[-1.51,.54,.67],[-1.34,.73,.74],[-.79,.71,.64],[.72,.49,.39],[1.25,.34,.31]]
      .map(([z,hw,h])=>({z,hw,y0:-h,y1:h,p:3.7})),10),vinyl,gripX,gripY,gripZ,truck);
    k.rotation.set(.12,-i*.034,.022*i);
    const boot=[[.82,0]];
    for(let j=0;j<6;j++)boot.push([.89-j*.051,.1+j*.49],[.89-j*.051,.27+j*.49],[.66-j*.051,.48+j*.49]);
    boot.push([.25,2.97]);
    const folds=kit.lathe(boot,8),bp=folds.attributes.position;
    for(let j=0;j<bp.count;j++){
      const x=bp.getX(j),z=bp.getZ(j),r=Math.hypot(x,z);
      const k=r/Math.pow(x**6+z**6,1/6);
      bp.setXYZ(j,x*k*.86,bp.getY(j)*.86,z*k*1.64);
    }
    folds.computeVertexNormals();
    mesh(folds,blk,x,43.98,-15.52,truck).rotation.x=-.31;
  });
  const dash=kit.decal(kit.canvas(800,306,g=>{
    const rect=(x,y,w,h,c,r=0)=>{g.fillStyle=c;g.beginPath();g.roundRect(x,y,w,h,r);g.fill()};
    const print=(t,x,y,n,c='#43464a')=>{g.fillStyle=c;g.font='bold '+n+'px Arial';g.fillText(t,x,y)};
    rect(0,0,800,306,'#d8d8d1');rect(31,12,543,45,'#9fa3a2',6);
    for(let j=0;j<31;j++)rect(18,67+j*7,577,2,'#c2c2bc');
    rect(40,88,532,174,'#29282a',11);rect(46,128,520,93,'#81745b',7);
    print('!',78,47,34);print('(!)',418,46,34,'#b43c40');
    g.strokeStyle='#515358';g.lineWidth=4;
    for(const [x,y,w,h] of [[135,26,38,19],[124,30,11,11],[173,31,9,9],[330,25,40,23],[338,20,5,5],[358,20,5,5]])g.strokeRect(x,y,w,h);
    print('− +',334,43,17);const line=(...pts)=>{g.beginPath();for(let i=0;i<pts.length;i+=2)g.lineTo(pts[i],pts[i+1]);g.stroke()};
    // Bust, lap belt and diagonal shoulder belt.
    rect(522,16,11,11,'#515358',5);
    line(514,43,519,30,534,30,540,43);line(520,32,522,51);line(534,32,532,51);
    line(516,42,538,42);line(518,27,535,43);
    line(143,24,143,20,165,20,165,24);line(152,20,152,16);line(148,16,158,16);
    g.beginPath();g.moveTo(224,26);g.lineTo(248,26);g.lineTo(251,34);g.lineTo(266,31);g.lineTo(245,48);g.lineTo(221,48);g.closePath();g.stroke();
    print('•',262,52,24);g.strokeStyle='#ddd';g.lineWidth=2;
    line(292,96,292,115,298,122,309,122,315,115,315,96);
    line(294,110,299,107,304,110,309,107,314,110);
    line(321,94,321,116);rect(318,115,6,7,'#ddd',3);
    g.strokeStyle='#ddd';g.strokeRect(292,228,15,21);g.strokeRect(295,231,9,6);
    line(307,236,311,236,311,245,317,245,317,234,312,228);
    for(let i=0;i<3;i++){
      const y=54+i*99;
      rect(610,y-45,175,90,'#b9bdbb',4);rect(637,y-33,66,66,'#535960',33);
      print(['⬆','⬇','O'][i],652,y+14,43,'#eee');
    }
    g.strokeStyle='#53595e';g.beginPath();g.arc(743,54,18,0,7);g.moveTo(743,39);g.lineTo(743,54);g.lineTo(756,54);g.stroke();
    line(730,135,754,135,732,171,754,171,730,135);
    rect(738,139,9,4,'#53595e');rect(738,165,9,4,'#53595e');
  }),6.65,2.55);

  dash.rotation.set(-PI/2,0,PI);dash.position.set(0,12.93,3.8);col.add(dash);
  mesh(kit.rbox(7.22,3.03,.93,.37),dkPlastic,0,12.45,3.73,col).rotation.x=-PI/2;

  yield;
  /* =================== LPG TANK (on its bracket on the counterweight) =================== */
  const tank = parts.tank = kit.group(truck, 0, 51.45, -76.05);
  const tr = 5.8, tl = 10.4; tank.scale.set(.87,1.01,1.01);
  const foot=30.5/.87-(tl+6.72)-4.8;
  mesh(kit.lathe([[0,-foot-3.6],[2.4,-foot-3.3],[4.4,-foot-2.2],[5.6,-foot-.9],[tr,-foot+.6],[tr,tl-.6],[5.6,tl+.9],[4.4,tl+2.2],[2.4,tl+3.3],[0,tl+3.6]], 28).rotateZ(PI/2), tankMat, 0,0,0, tank);
  const brass=new T.MeshStandardMaterial({color:0xad884f,metalness:.56,roughness:.45,emissive:0x43311d});
  tankMat.side=T.DoubleSide;
  // Roll the pierced blank around the long axis of the bottle.
  const rolled=[],indices=[];
  // The two narrow hoops remain continuous across the openings.
  function band(x0,x1,a,b){
    const n=Math.ceil((b-a)/.21);
    for(let i=0;i<=n;i++){
      const t=a+(b-a)*i/n,j=rolled.length/3;
      for(const x of [x0,x1])rolled.push(x,4.9*Math.sin(t),4.9*Math.cos(t));
      if(i)indices.push(j-2,j-1,j,j,j-1,j+1);
    }
  }
  band(-16.99,-16.42,-PI,PI);
  band(-12.69,-12.06,-PI,PI);
  for(const [a,b] of [[-2.06,-1.48],[-1.09,1.18],[2.17,PI],[-PI,-2.59]])band(-16.42,-12.69,a,b);
  const sheet=new T.BufferGeometry();
  sheet.setAttribute('position',new T.Float32BufferAttribute(rolled,3));
  sheet.setIndex(indices);sheet.computeVertexNormals();
  mesh(sheet,tankMat,0,0,0,tank);
  mesh(new T.TorusGeometry(4.9,.215,7,42).rotateY(PI/2),tankMat,-16.9,0,0,tank);
  mesh(kit.cyl(.396,.087,'y',14),hubMat,-14.45,-4.79,0,tank);
  mesh(kit.cyl(.166,1.14,'y',10),shaftM,-14.45,-4.68,0,tank);
  mesh(new T.CylinderGeometry(4.6,4.6,2.4,30,1,true).rotateZ(PI/2), tankMat, foot+3.6, 0, 0, tank);
  mesh(new T.TorusGeometry(4.56,.093,5,28).rotateY(PI/2),tankMat,foot+4.7,0,0,tank);
  // Collar fittings visible in the rear-left and operator-side views.
  for(const [y,z] of [[.92,1.12],[.28,-1.45]]){
    mesh(kit.cyl(.82,.68,'x',16),tankMat,-13.95,y,z,tank);
    mesh(kit.cyl(.63,.63,'x',6),rimDk,-14.44,y,z,tank);
  }
  mesh(kit.cyl(.52,1.57,'x',12),brass,-15.25,.92,1.12,tank);
  mesh(kit.cyl(.63,.29,'x',20),shaftM,-16.17,.92,1.12,tank);
  mesh(kit.cyl(.32,.29,'x',16),redLens,-16.22,.92,1.12,tank);
  mesh(kit.cyl(.13,.33,'x',6),brass,-16.29,.92,1.12,tank);
  for(let j=0;j<8;j++){
    const a=j*PI/4;
    mesh(kit.cyl(.16,.24,'x',6),shaftM,-16.17,.92+.58*Math.sin(a),1.12+.58*Math.cos(a),tank);
  }
  mesh(kit.cyl(.73,.38,'x',20),rimMat,-14.92,.28,-1.45,tank);
  const dial=kit.decal(kit.canvas(160,160,g=>{
    g.fillStyle='#faf8ee';g.beginPath();g.arc(80,80,78,0,7);g.fill();
    g.translate(80,80);g.lineWidth=13;
    for(const [a,b,col] of [[.74,1.23,'#408459'],[1.23,1.96,'#b74642'],[1.96,2.4,'#408459']]){
      g.strokeStyle=col;g.beginPath();g.arc(0,0,56,a,b);g.stroke();
    }
    g.fillStyle='#34353a';
    for(let j=0;j<25;j++){g.rotate(-.131);g.fillRect(49,-1,j%4?7:13,2)}
    g.rotate(-.27);g.fillRect(-3,-48,6,96);g.beginPath();g.arc(0,0,12,0,7);g.fill();
  }),1.31,1.31);
  tank.add(sideDecal(dial,-15.13,.28,-1.45,-1));
  const outlet=kit.group(tank,-15.21,.92,1.12);
  outlet.rotation.x=-.174;
  mesh(kit.cyl(.51,1.58,'y',12),brass,0,-.93,0,outlet);
  mesh(kit.cyl(.586,.13,'y',12),hubMat,0,-1.41,0,outlet);
  // Small service union beside the handwheel.
  mesh(kit.cyl(.29,.58,'x',8),brass,-14.12,1.21,.16,tank);
  mesh(kit.cyl(.32,.22,'x',6),shaftM,-14.46,1.21,.16,tank);
  mesh(new T.CylinderGeometry(6.07,6.07,.81,36,1,true).rotateZ(PI/2),vinyl,-10.31,0,0,tank);
  for(const y of [-.62,-.81,-1.56,-1.79])mesh(kit.cyl(.68,.086,'y',10),brass,0,y-.92,0,outlet);
  {
    const lab=kit.decal(kit.canvas(384,576,(g,w,h)=>{
      g.fillStyle='#5a5552';g.fillRect(0,0,w,h);g.fillStyle='#fffef8';g.fillRect(5,5,w-10,h-10);
      for(const i of [0,1]){
        const x=19+i*177;
        g.fillStyle='#a11e21';g.font='bold 29px Arial';g.fillText(i?'DANGER!':'ATTENTION',x,46,164);
        g.fillStyle='#282829';g.font='bold 13px Arial';
        if(i)g.fillText('Gaz et Liquide INFLAMMABLE',x,63,164);
      }
      g.fillRect(18,67,348,2);
      // Indistinct rows of French copy on the collar.
      g.fillStyle='#6c6664';
      for(let j=0;j<38;j++)for(let i=0;i<2;i++){
        const x=20+176*i;
        for(let k=0;k<(j%7===5?4:7);k++)g.fillRect(x+k*23,81+j*11,14+(k*3+j)%8,3);
      }
      g.fillStyle='#a31f22';g.font='italic bold 21px Arial';g.fillText('MANCHESTER',115,545);
    }),3.45,5.32);
    // Face follows the cylindrical guard, side-on text in the rear camera.
    const wrap=new T.PlaneGeometry(3.69,4.13,14,1),p=wrap.attributes.position;
    for(let i=0;i<p.count;i++){
      const a=.53-p.getX(i)/4.93;
      p.setXYZ(i,-14.02-p.getY(i),4.958*Math.sin(a),-4.958*Math.cos(a));
    }
    wrap.computeVertexNormals();lab.geometry=wrap;lab.material.side=T.DoubleSide;
    lab.material.emissiveMap=lab.material.map;lab.material.emissive.setHex(0x858585);
    tank.add(lab);
    const print=kit.canvas(160,160,g=>{
      g.fillStyle='#ede9db';g.beginPath();g.arc(80,80,77,0,7);g.fill();
      g.fillStyle='#363536';
      for(let j=0;j<9;j++){
        const margin=21+(j-4)**2*.81;
        g.fillRect(margin,47+j*9,160-2*margin,3);
      }
    });
    const sticker=kit.decal(print,1.36,1.36);
    for(const a of [.06,.43]){
      const m=sticker.clone();
      m.rotation.set(a,PI,0,'YXZ');m.position.set(-15.17,4.72*Math.sin(a),4.72*Math.cos(a));
      tank.add(m);
    }
    mesh(kit.cyl(.64,1.34,'y',12),brass,0,-2.13,0,outlet);
    mesh(kit.cyl(.48,.66,'y',6),brass,0,-3.05,0,outlet);
    mesh(kit.tube([[-15.21,-2.28,1.69],[-15.11,-3.01,1.81],[-14.08,-3.78,1.46],
      [-13.78,-5.14,1.15],[-12.33,-7,.12]],.243,{segments:13,radial:6}),blk2,0,0,0,tank);
  }
  mesh(kit.rbox(22,.42,8,.14),rimDk,0,-tr-.55,0,tank).rotation.z=.067;
  mesh(kit.tube([[-12.33,-7,.12],[-11.53,-7.16,2.83],[-10,-8.6,8.6],[-4,-10,12]],
    .26,{segments:12,radial:6}),blk2,0,0,0,tank);

  // Swing cradle and the over-centre strap catches (EC1067S/T).
  mesh(new T.BoxGeometry(21,.29,1.22),hubMat,0,-7.86,-3.52,tank);
  mesh(kit.cyl(.73,2.3,'y',12),hubMat,10,-7.52,-3.51,tank);
  mesh(kit.cyl(.54,.29,'y',6),rimDk,10,-6.26,-3.51,tank);
  for(const x of [-8.85,8.85]){
    mesh(new T.CylinderGeometry(tr+.23,tr+.23,2.42,32,1,true).rotateZ(PI/2),hubMat,x,0,0,tank);
    mesh(new T.CylinderGeometry(tr+.27,tr+.27,2.04,32,1,true).rotateZ(PI/2),rimMat,x,0,0,tank);
    const clasp=poly([[-5.96,3.69],[-6.21,3.76],[-6.47,3.49,-6.53,1.04],
      [-6.61,.13,-6.87,-.31],[-6.84,-.91],[-6.61,-1.04],[-6.31,-.81],[-6.07,.58]]);
    mesh(side(clasp,x-1.08,2.16,.065,4),tankMat,0,0,0,tank);

    mesh(kit.rbox(1.94,.47,2.22,.16),rimMat,x,tr+.25,-.38,tank);
    mesh(kit.cyl(.296,2.62,'x',10),shaftM,x,.12,-6.61,tank);
    mesh(kit.cyl(.338,.155,'x',10,.24),rimMat,x-1.33,.12,-6.61,tank);
    mesh(kit.cyl(.32,2.3,'x',10),rimMat,x,tr+.45,-1.05,tank);

    mesh(kit.tube([[-1.11,1.66,-6.27],[-1.11,-.94,-6.16],[-.72,-1.64,-6.01],
      [0,-1.93,-5.95],[.72,-1.64,-6.01],[1.11,-.94,-6.16],[1.11,1.66,-6.27]],.14,
      {segments:16,radial:5}),rimMat,x,0,-.41,tank);
    mesh(kit.rbox(.41,2.35,.41,.12),hubMat,x,-2.78,-5.6,tank).rotation.x=-.35;
    mesh(new T.CylinderGeometry(tr+.31,tr+.31,2.19,8,1,true,PI,PI*.46)
      .rotateZ(PI/2),hubMat,x,0,0,tank);
    mesh(kit.cyl(.4,2.41,'x',10),rimDk,x,-3.55,-5.35,tank);
    for(const dx of [-.58,.58])mesh(kit.cyl(.54,.79,'x',10),hubMat,x+dx,-3.55,-5.35,tank);
    const footPlate=poly([[-4.8,-7.96],[-4.64,-5.74],[-3.1,-4.93],
      [0,-6.29,3.1,-4.93],[4.7,-5.74],[4.79,-7.96]]);
    mesh(side(footPlate,x-.21,.42,.08,4),hubMat,0,0,0,tank);
    mesh(kit.rbox(3.56,.23,9.34,.08),rimDk,x,-7.98,0,tank);
    for(const dx of [-.83,.83]){
      rod(tank,[x+dx,-8.02,-4.49],[x+dx,-8.02,-3.07],.09,shaftM);
    }
    for(const z of [-4,4])mesh(kit.cyl(.33,.29,'y',6),hubMat,x+Math.sign(x)*1.12,-7.81,z,tank);
    mesh(kit.cyl(.23,1.8,'x',8),rimDk,x,-3.55,-5.35,tank);
    mesh(kit.cyl(.17,1.14,'y',8),rimDk,x,-4.49,-5.11,tank);
  }
  mesh(new T.TorusGeometry(5.81,.097,5,32).rotateY(PI/2),rimDk,(foot-tl)/2,0,0,tank);

  yield;
  /* =================== WHEELS =================== */
  function tyreGeo(R,W,rimR){
    const h=W/2;
    return kit.lathe([[rimR,-h*.8],[rimR+1,-h*.95],[R-3.4,-h],[R-1.98,-h*.974],
      [R-.96,-h*.8],[R-.86,h*.8],[R-1.98,h*.974],[R-3.4,h],[rimR+1,h*.95],[rimR,h*.8]],28).rotateZ(PI/2);
  }
  const centrePlate=hubMat.clone();
  centrePlate.color.setHex(0x19191b);centrePlate.emissive.setHex(0x161618);
  const axleCap=hubMat.clone();
  axleCap.roughness=.36;axleCap.emissive.setHex(0x222329);
  const barrel=rimMat.clone();barrel.vertexColors=true;barrel.emissive.setHex(0x222326);
  const o3 = new T.Object3D();
  function wheel(parent, x, R, W, rimR, sgn, drive){ const w = kit.group(parent, x, 0, 0);
    mesh(tyreGeo(R, W, rimR), tyreMat, 0,0,0, w);
    // The mould ring follows the tyre lettering map on the shoulder.
    const n = drive?28:22, pitch = 2*PI*R/n;
    // Interlocking centre tooth and continuous shoulder return.
    const stations=drive?
      [[-.039,.05,0],[.129,.423,0],[.398,.386,-.098],[.488,.365,-.52],[.5,.33,-2.04]]:
      [[-.066,.19,0],[.106,.448,0],[.392,.393,-.091],[.48,.33,-.63],[.498,.238,-1.87]];
    const pts=[],idx=[];
    for(const [i,[u,v,h]] of stations.entries()){
      for(const k of [-1,1]){
        const z=(k*v+(u-.23)*.19)*pitch;
        pts.push(W*u,h+.54+Math.sqrt(R*R-z*z)-R,z,W*u,u>.46?-3.2:-1.03,z);
      }
      const a=i*4;
      if(i)idx.push(a-4,a-2,a,a,a-2,a+2,a-4,a,a-3,a-3,a,a+1,a-2,a-1,a+2,a+2,a-1,a+3);
    }
    idx.push(0,1,2,2,1,3,16,18,17,17,18,19);
    const block=new T.BufferGeometry();
    block.setAttribute('position',new T.Float32BufferAttribute(pts,3));block.setIndex(idx);
    const shoe=block.toNonIndexed();shoe.computeVertexNormals();
    const lug=new T.InstancedMesh(shoe,tyreMat,n*2);
    for(let i=0;i<n;i++)for(let j=0;j<2;j++){
      const a=(i+j*.5)*2*PI/n;
      o3.position.set(0,Math.sin(a)*(R-.54),Math.cos(a)*(R-.54));
      o3.rotation.set(PI/2-a,0,0);if(j)o3.rotateY(PI);
      o3.updateMatrix();lug.setMatrixAt(i*2+j,o3.matrix);
    }
    lug.castShadow=true;w.add(lug);
    const L = (prof, mat, seg)=>mesh(kit.lathe(prof, seg||25).rotateZ(-sgn*PI/2), mat, 0,0,0, w);
    let nN, nR, nX;
    if(drive){   // 15 in deep-dish rim: light flange and barrel, dark centre disc set well in, hub cap, 6 nuts
      // Rolled bead down into the dished wheel. Darken the finish
      // toward the recessed mounting face, leaving the flange silver.
      const dish=L([[8.1,2.32],[8.77,3.26],[9,3.67],[8.84,3.79],[8.32,3.77],[7.97,3.52],
        [7.69,3.52],[7.37,3.68],[7.17,3.34],[7.02,2.14],[6.85,-2.1],[6.59,-3.84],
        [6.15,-4.84],[5.51,-5.57],[5.29,-5.86]],barrel,40);
      const P=dish.geometry.attributes.position,shade=[];
      for(let j=0;j<P.count;j++){
        const k=.42+.58*T.MathUtils.smoothstep(P.getX(j)*sgn,-6.2,2.7);
        shade.push(k,k,k);
      }
      dish.geometry.setAttribute('color',new T.Float32BufferAttribute(shade,3));
      L([[0,-6.48],[6.65,-6.48],[6.65,-5.84],[0,-5.84]],centrePlate,28);
      L([[2.68,-5.95],[2.68,-4.56],[2.94,-4.49],[2.94,-3.88],[2.86,-3.75],
        [2.11,-3.75],[2.02,-3.58],[1.82,-3.34],[1.33,-3.14],[.33,-3.04],[0,-3.04]],axleCap,28);
      mesh(new T.TorusGeometry(2.86,.056,4,28).rotateY(PI/2),rimDk,sgn*-3.75,0,0,w);
      mesh(kit.cyl(.245,.151,'x',6),rimDk,sgn*-3,0,0,w);
      mesh(kit.cyl(.115,.04,'x',6),vinyl,sgn*-2.91,0,0,w);
      nN=6;nR=4.1;
    } else {     // 10 in rim: dark centre, six nuts alternating with split-rim fasteners
      L([[rimR-.3,-W*.42],[rimR-.5,W*.32],[rimR+.3,W*.4],[rimR+.45,W*.47],[rimR-.2,W*.47],[rimR-1,W*.38],[rimR-1.6,W*.28],[3.9,W*.28],[3.9,-W*.3],[rimR-.4,-W*.3]], rimMat);
      L([[3.95,W*.28],[3.4,W*.34],[0,W*.34],[0,-W*.3],[3.95,-W*.3]], rimDk, 28);
      L([[0,W*.56],[1.3,W*.56],[1.8,W*.51],[2.19,W*.45],[2.57,W*.34]], rimDk, 18);
      mesh(kit.lathe([[1.51,3.16],[1.51,3.68],[1.39,3.88],[1.08,3.99],[0,4.04]],18).rotateZ(-sgn*PI/2),shaftM,0,0,0,w);
      mesh(new T.TorusGeometry(4.76,.125,4,28).rotateY(PI/2),rimDk,sgn*2.64,0,0,w);
      nN=12;nR=3.16;nX=2.32;

    }
    for(let i=0;i<nN;i++){
      const a=i/nN*2*PI+(drive?.607:.34);
      const y=Math.sin(a)*nR,z=Math.cos(a)*nR;
      const small=!drive && i%2===1;
      if(drive){
        mesh(kit.cyl(.84,.19,'x',10),rimDk,sgn*-5.75,y,z,w);
        mesh(kit.cyl(.736,.74,'x',6),hubMat,sgn*-5.31,y,z,w).rotation.x=a;
        mesh(kit.cyl(.69,.13,'x',6,.57),rimDk,sgn*-4.88,y,z,w).rotation.x=a;
        mesh(kit.cyl(.427,.49,'x',8),shaftM,sgn*-4.66,y,z,w);
      }else{
        mesh(kit.cyl(small?.29:.41,small?.38:.56,'x',6),small?mastPlain:rimDk,sgn*nX,y,z,w);
        if(!small)mesh(kit.cyl(.19,.15,'x',6),hubMat,sgn*2.636,y,z,w);
      }
    }
    const lettering=kit.canvas(512,512,g=>{
      g.translate(256,256);
      g.textAlign='center';g.lineJoin='round';
      function arcText(str,a,r,size,step){
        g.save();g.rotate(a-step*(str.length-1)/2);g.font='italic 900 '+size+'px Arial';
        for(const ch of str){
          g.lineWidth=1.9;g.strokeStyle='#1d1e20';g.strokeText(ch,0,-r+1);
          g.fillStyle='#969696';g.fillText(ch,0,-r-1);
          g.fillStyle='#505054';g.fillText(ch,0,-r);
          g.rotate(step);
        }
        g.restore();
      }
      arcText(drive?'7.00-15':'6.50-10',drive?3.03:3.46,drive?175:168,17,.065);
      arcText('PERFORMANCE SERIES',drive?-.818:0,drive?163:161,8,.032);
      arcText('GS-SOLID',drive?-.818:0,drive?177:172,15,.063);
      arcText('CL403S',drive?1.56:-1.07,drive?179:185,18,.079);
      if(drive){
        g.save();g.rotate(2.28);g.fillStyle='#b0a994';g.beginPath();g.roundRect(-15,-186,30,6,3);g.fill();
        for(const x of [-12,12]){g.fillStyle='#393835';g.fillRect(x,-184,2,2)}
        g.restore();
      }
      for(const radius of [drive?159:156,drive?216:206]){
        g.strokeStyle='#47474a';g.lineWidth=1.7;g.beginPath();g.arc(0,0,radius-1,0,7);g.stroke();
        g.strokeStyle='#767679';g.lineWidth=1.55;g.beginPath();g.arc(0,0,radius,0,7);g.stroke();
      }
    });
    const label=kit.decal(lettering,2*R,2*R);
    label.material.emissiveMap=label.material.map;label.material.emissive.setHex(0x484848);
    label.geometry=new T.CircleGeometry(R*.87,32);
    label.material.map.repeat.set(.87,.87);
    label.material.map.offset.set(.065,.065);
    w.add(sideDecal(label,sgn*(W*.5+.025),0,0,sgn));
    if(drive){
      // Dual centres 9.5 apart on the same axle.
      const out=kit.group(w,sgn*4.75,0,0);
      for(const obj of [...w.children])if(obj!==out)out.add(obj);

      const inside=kit.group(w,-sgn*4.75,0,0);

      for(const obj of [out.children[0],lug])inside.add(obj.clone());
      mesh(kit.cyl(rimR+.15,W-1.6,'x',24),hubMat,-sgn*.8,0,0,inside);
      for(let i=0;i<8;i++){
        const a=i*PI/4-.31,y=2.49*Math.sin(a),z=2.49*Math.cos(a);
        mesh(kit.cyl(.41,.11,'x',8),hubMat,sgn*-3.73,y,z,out);
        mesh(kit.cyl(.305,.29,'x',6),shaftM,sgn*-3.57,y,z,out);
      }
    }
    return w; }
  const fAxle = kit.group(truck, 0, FR, 0), rAxle = kit.group(truck, 0, RR, -WB);
  parts.wheelFL = wheel(fAxle, -FTRK/2, FR, FW, 8.4, -1, true); parts.wheelFR = wheel(fAxle, FTRK/2, FR, FW, 8.4, 1, true);
  // Inboard kingpins. Positive yaw swings the rear axle toward +X.
  const scrub=2.74, king=RTRK/2-scrub;
  parts.steerL=kit.group(rAxle,-king,0,0);parts.steerR=kit.group(rAxle,king,0,0);
  parts.wheelRL = wheel(parts.steerL, -scrub, RR, RW, 5.9, -1, false); parts.wheelRR = wheel(parts.steerR, scrub, RR, RW, 5.9, 1, false);
  mesh(kit.cyl(3.2, FTRK-FW-9.5, 'x', 14), blk, 0,0,0, fAxle);  /* =================== MAST (fits between the drive tyres; three nested sections) =================== */
  const PIVOT_Y = FR, PIVOT_Z = 9.9;
  // Tapered centre section and rounded knuckle ends seen behind the steer tyre.
  mesh(loft([[-king,1.12,1.16],[-14.74,1.61,1.65],[-11,1.42,1.53],
    [-7,2.17,2.21],[0,2.48,2.46],[7,2.17,2.21],[11,1.42,1.53],
    [14.74,1.61,1.65],[king,1.12,1.16]].map(([z,hw,r])=>({z,hw,y0:-r,y1:r,p:3})),12)
    .rotateY(PI/2),hubMat,0,0,0,rAxle);
  // Oscillating beam centre and steering ram below the rear well.
  // Inner return of the well over the centre of the oscillating beam.
  mesh(loft([[-4.12,3.08,2.19],[-2.6,3.6,2.72],[2.8,3.6,2.72],[4.22,3.1,2.19]]
    .map(([z,hw,d])=>({z,hw,y0:4.04,y1:5.21+d,p:4})),12),hubMat,0,0,0,rAxle);
  mesh(kit.cyl(3.13,8.65,'z',14),hubMat,0,0,0,rAxle);
  mesh(kit.cyl(1.13,9.27,'z',10),blk2,0,0,0,rAxle);
  mesh(kit.cyl(1.51,15.8,'x',12),rimDk,0,2.29,-1.83,rAxle);
  for(const y of [.68,3.9]){
    const flange=poly([[-11.41,-2.24],[-11.39,-3.12,-9.77,-3.32],[-7.8,-3.66],[7.8,-3.66],
      [9.77,-3.32],[11.39,-3.12,11.41,-2.24],
      [11.42,1.14],[7.2,2.27],[-7.2,2.27],[-11.42,1.14]]);
    mesh(new T.ExtrudeGeometry(flange,{depth:.39,bevelEnabled:false,curveSegments:4}).rotateX(-PI/2),rimDk,0,y-.19,0,rAxle);
  }
  const links=[];
  for(const s of [-1,1]){
    const pivot=s<0?parts.steerL:parts.steerR;
    mesh(kit.cyl(.86,5.2,'y',10),mastPlain,0,0,0,pivot);
    mesh(kit.cyl(1.16,2.98,'y',10),hubMat,0,0,0,pivot);
    mesh(kit.lathe([[.55,0],[1.22,0],[1.22,.28],[.86,.48],[.55,.48]],10).rotateZ(-s*PI/2),hubMat,s*7.89,2.29,-1.83,rAxle);
    rod(pivot,[0,2.29,0],[-s*1.73,2.29,-1.96],.57,hubMat);
    mesh(kit.cyl(.68,1.85,'y',8),blk2,-s*1.73,2.29,-1.96,pivot);
    mesh(kit.cyl(.69,.16,'y',10),rimDk,s*8.42,4.16,-1.85,rAxle);
    mesh(kit.cyl(.51,.39,'y',6),hubMat,s*8.42,4.38,-1.85,rAxle);
    mesh(kit.cyl(.89,.33,'x',12),rimDk,s*7.94,2.29,-1.83,rAxle);
    const link=mesh(kit.cyl(.55,1,'y',10),piston,0,0,0,rAxle);
    links.push({pivot,s,link});

  }
  yield;
  const mast = parts.mast = kit.group(truck, 0, PIVOT_Y, PIVOT_Z);
  const RB = 5.7 - PIVOT_Y, RH = MAST_H - 5.7 - 2;
  const md = g=>dustDark(g, PIVOT_Y, 2, 46);
  function rails(parent, hx, w, d, z, h, yb){ [-1,1].forEach(s=>{       // heavy channel: web outboard, flanges front and back
      // Rolled section with a thin web and tapered flange roots.
      const section=poly([[0,0],[w,0],[w,d],[0,d],[0,d-.51],[Math.max(.07,w-.89),d-.73],[w-.6,d-1.15],
        [w-.6,1.15],[Math.max(.07,w-.89),.73],[0,.51]]);
      const length=h+(hx>11?1.54:hx>8?.96:0);
      const rail=new T.ExtrudeGeometry(section,{depth:length,bevelEnabled:false}).rotateX(-PI/2);
      if(s<0)rail.rotateY(PI);
      mesh(md(rail.translate(s*(hx-w/2),yb,z+s*d/2)),mastBlk,0,0,0,parent);
      // Return at each roller window. Stations narrow into the upright cheek.
      if(hx>8){
        const a=hx-w/2,b=a-(hx>11?2.08:1.87);
        const face=poly([[b,0],[a+.07,0],[a+.07,h-4.36],[a-.14,h-5.04,b+.38,h-5.04],[b,h-5.04]]);
        const lip=new T.ExtrudeGeometry(face,{depth:.48,bevelEnabled:false,curveSegments:4});
        if(s<0)lip.rotateY(PI);
        mesh(md(lip),mastBlk,0,yb,z+d/2-(s>0?.48:0),parent);
      }
      mesh(new T.BoxGeometry(.09,length-.7,.09),rimDk,s*(hx+w*.42),yb+length/2,z+d/2,parent);
      mesh(new T.BoxGeometry(.11,length-.7,.09),blk2,s*(hx-w*.44),yb+length/2,z+d/2,parent);
       }); }
  rails(mast, 12.91, .83, 8.96, 1.68, RH, RB);                                    // outer stage: 26.5 in overall, deep channel
  // Leave the central window open behind the roller pair.
  mesh(kit.rbox(25,1.2,1.08,.18),mastPlain,0,RB+RH-9.3,-7.15,mast);

  mesh(kit.rbox(25, 5.5, 1.6, .3), mastPlain, 0, RB+36, -6.4, mast); mesh(kit.rbox(25, 7, 2.4, .4), mastPlain, 0, RB+4, -5.8, mast);
  [-1,1].forEach(s=>{  mesh(kit.cyl(2, 3, 'x', 14), mastPlain, s*13.4, 0, 0, mast);   // tilt lugs, trunnions
  });
  const mid = parts.mastMid = kit.group(mast); rails(mid, 9.65, .82, 6, .6, RH, RB+.6);
  const cap=kit.rshape(26.44,6.31,1.49);
  for(const s of [-1,1]){
    const aperture=new T.Path();
    aperture.absarc(s*11.29,1.56,.81,0,2*PI,true);cap.holes.push(aperture);
  }
  mesh(new T.ExtrudeGeometry(cap,{depth:1.37,bevelThickness:.12,bevelSize:.12,bevelSegments:1,curveSegments:5})
    .rotateX(-PI/2),mastPlain,0,RB+RH+.51,-7.3,mid);
  for(const s of [-1,1]){
    mesh(kit.rbox(.74,2.43,2.74,.09),mastPlain,s*9.64,RB+RH+.18,-3.23,mid);
    const pulley=kit.group(mid,s*11.05,RB+RH-3.65,-6.82);
    pulley.scale.set(1,.713,.713);
    mesh(kit.lathe([[2.75,-.7],[3.28,-.7],[3.28,.7],[2.75,.7],[2.75,-.7]],24).rotateZ(PI/2),shaftM,0,0,0,pulley);
    mesh(kit.cyl(1.16,2.95,'x',14),mastPlain,0,0,0,pulley);
    for(let j=0;j<8;j++){
      const a=j*PI/4;
      mesh(new T.BoxGeometry(1.17,2.16,.225),shaftM,0,1.9*Math.cos(a),1.9*Math.sin(a),pulley).rotation.x=a;
    }
    mesh(kit.cyl(.64,.55,'x',6),shaftM,s*1.59,0,0,pulley);
    const hanger=poly([[-1,-.1],[-.87,6.04],[1.13,6.04],[.95,0],[.7,-1.28,-.85,-.65]]);
    mesh(side(hanger,s>0?.87:-1.19,.32,.06),mastPlain,0,0,0,pulley);
  }
  for(const y of [RB+RH-2.85,RB+3.54]){
    mesh(kit.rbox(19.4,1.42,.74,.16),mastPlain,0,y,-3.99,mid);
    for(const s of [-1,1])mesh(kit.rbox(.68,1.42,1.74,.11),mastPlain,s*9.62,y,-3.06,mid);
  }
  function roller(owner,x,y,r,w){
    const a=w/2;
    mesh(kit.lathe([[.55,-a],[r-.36,-a],[r-.1,-a+.08],[r,-a+.22],
      [r,a-.22],[r-.1,a-.08],[r-.36,a],[.55,a]],20).rotateZ(PI/2),shaftM,x,y,.6,owner);
    mesh(kit.cyl(.72,w+.22,'x',10),mastPlain,x,y,.6,owner);
    for(const s of [-1,1]){
      mesh(kit.cyl(1.16,.09,'x',12),hubMat,x+s*(a+.02),y,.6,owner);
      mesh(kit.cyl(.47,.11,'x',6),shaftM,x+s*(a+.14),y,.6,owner);
    }
  }
  for(const s of [-1,1])roller(mid,s*11.23,RB+RH-.73,2.73,1.84);
  const inner = parts.mastInner = kit.group(mast); rails(inner, 6.2, 1.94, 5.4, .6, RH, RB+1.2);
  const bridge=poly([[-6.9,0],[-5.4,0],[-4.9,-.94,-3.75,-.94],[3.75,-.94],[4.9,-.94,5.4,0],[6.9,0],[6.9,-3.54],[4,-2.52],[0,-2.4,-4,-2.52],[-6.9,-3.54]]);
  mesh(kit.rbox(8.52,.32,1.52,.13),mastPlain,0,RB+RH-1.06,.33,inner);
  mesh(new T.ExtrudeGeometry(bridge,{depth:1.35,bevelThickness:.1,bevelSize:.1,bevelSegments:1,curveSegments:4}),mastPlain,0,RB+RH,-.35,inner); mesh(kit.rbox(13.6, 5, 1.3, .3), mastPlain, 0, RB+8, -1.4, inner);
  for(const s of [-1,1])roller(inner,s*7.9,RB+RH-.78,2.51,1.49);
  for(const s of [-1,1]){
    for(const [owner,x] of [[mid,10.96],[inner,7.9]]){
      mesh(new T.BoxGeometry(1.18,RH-5,.52),blk2,s*x,RB+(RH-5)/2,-.52,owner);
    }
  }
  // End plates on the exposed rollers.
  for(const s of [-1,1]){
    const ear=poly([[-3.8,-2.82],[1.15,-2.69],[2.05,-1.6],[2.05,.81],[-.41,1.48],[-3.8,.8]]);
    mesh(side(ear,s>0?13.32:-14.42,1.1,.11,3),mastPlain,0,RB+RH-1,.31,mast);
    mesh(kit.cyl(2.57,.63,'x',16),shaftM,s*14.41,RB+RH-1,.3,mast);
    mesh(kit.cyl(.92,.61,'x',10),hubMat,s*14.64,RB+RH-1,.3,mast);
    const lug=poly([[0,0],[1.91,-.36],[2.41,-1.56],[2.41,-3.86],[0,-4.63]]);
    const bracket=new T.ExtrudeGeometry(lug,{depth:3.31,bevelSize:.1,bevelThickness:.1,bevelSegments:1});
    if(s<0)bracket.rotateY(PI);
    mesh(bracket,mastPlain,s*13.32,RB+RH+.14,s>0?-3.17:.14,mast);

  }
  // big side lift cylinders behind the outer rails
  const mainRods = [];
  for(const s of [-1,1]){
    const x=s*8.56;
    mesh(kit.cyl(1.49,RH-13,'y',20),shaftM,x,RB+(RH-13)/2+1.5,-6.13,mast);
    mesh(kit.cyl(1.6,1.4,'y',16),mastPlain,x,RB+RH-12,-6.13,mast);
    mainRods.push(mesh(kit.cyl(.85,1,'y',12),mastPlain,x,0,-6.13,mast));
    // 080019, two vertical lines against the round barrel. Leave the
    // moving chain at X11.05 clear on both runs.
    for(let j=0;j<2;j++){
      const z=-6.92+j*.81, a=s*(12.19+j*.49), y=28.7-j*1.31;
      const path=[[s*12.9,7,-4.8],[a,10,z+1.13],[a,17,z+.79],
        [a,y,z],[a,42,z-.27],[a,57,z-.49],[a,64,z+.68],
        [a,66,z+1.45],[s*10.14,66,-6.95+j*.92],[x,66,-6.13]];
      mesh(kit.tube(path,j?.28:.22,{segments:20,radial:5}),hoseM,0,0,0,mast);
      mesh(kit.cyl(.34,1.11,'y',8),shaftM,a,y,z,mast);
      for(const dy of [-.68,.68])mesh(kit.cyl(.39,.31,'y',6),rimDk,a,y+dy,z,mast);
    }
    mesh(kit.cyl(1.56,.56,'y',16),rimDk,x,39.6,-6.13,mast);
    rod(mast,[s*9.67,39.6,-7.17],[s*12.74,39.6,-6.8],.19,rimDk);
  }
  // free-lift cylinder (centre, on the inner stage) + chain crosshead with two sheaves
  mesh(kit.cyl(2.1, 40, 'y', 16), mastPlain, 0, RB+1.2+22, 1.2, inner);
  const flRod = mesh(kit.cyl(1.2, 1, 'y', 12), piston, 0, 0, 1.2, inner);
  const head = kit.group(inner, 0, 0, 1.2); mesh(kit.rbox(7.8, 2.6, 2.4, .4), mastPlain, 0, 0, 0, head); [-1,1].forEach(s=>mesh(kit.cyl(2.5, 1.5, 'x', 20), M.steel, s*2.55, .8, .4, head));
  const chainTex=kit.tex(kit.canvas(128,256,(g,w,h)=>{
    g.fillStyle='#47433f';g.fillRect(0,0,w,h);
    for(let row=-1;row<5;row++)for(let j=0;j<4;j++){
      const x=1+32*j,y=row*64+(j%2)*32;
      const grad=g.createLinearGradient(x,y,x+29,y);
      for(const [t,c] of [[0,'#585452'],[.23,'#c5bcaa'],[.72,'#a49a88'],[1,'#4b4944']])grad.addColorStop(t,c);
      g.fillStyle=grad;g.beginPath();g.roundRect(x,y,29,61,10);g.fill();
      g.fillStyle='#4c4841';g.fillRect(x+4,y+28,21,2);
      g.fillStyle="#b5ada1";g.fillRect(x+3,y+6,23,5);
    }
  }));
  chainTex.wrapT=T.RepeatWrapping;
  const chMat=new T.MeshStandardMaterial({emissive:0x686460,emissiveMap:chainTex,map:chainTex,roughness:.54,metalness:.52});
  // Each lane repeats after two pins. Redistribute the leading face rows
  // from the shank end as the chain pays out over the free-lift head.
  const linkPitch=1,repeatLength=8*linkPitch;
  function leafRun(){
    // Keep the three hidden faces flat. Only the forward ribbon needs relief.
    const g=new T.PlaneGeometry(1.39,1,1,72).translate(0,0,.3);
    const p=g.attributes.position;
    g.userData.rows=Array.from({length:p.count},(_,i)=>[
      Math.round((p.getY(i)+.5)*72),p.getZ(i)]);
    return g;
  }
  function pitch(m,h){
    const g=m.geometry,rows=g.userData.rows;
    if(rows){
      if(g.userData.runLength===h)return m;
      g.userData.runLength=h;
      const p=g.attributes.position,uv=g.attributes.uv;
      for(let i=0;i<p.count;i++){
        const [row,z]=rows[i],d=Math.min(h,row*.5*linkPitch);
        p.setY(i,d/h-.5);
        p.setZ(i,z>0?z+.083*(1-Math.cos(2*PI*d/linkPitch))*.5:z);
        uv.setY(i,d/repeatLength);
      }
      p.needsUpdate=uv.needsUpdate=true;
      g.computeVertexNormals();
      return m;
    }
    const uv=m.geometry.attributes.uv;
    for(let i=0;i<uv.count;i++)uv.setY(i,uv.getY(i)>0?h/repeatLength:0);
    uv.needsUpdate=true;
    return m;
  }
  const chains = [-1,1].map(s=>{ const core=mesh(new T.BoxGeometry(1.37,1,.59), chMat,s*2.55,0,4.385,inner);
    const f = mesh(leafRun(), chMat, s*2.55, 0, 1.2+3.185, inner), b = mesh(new T.BoxGeometry(1.39,1,.6), chMat, s*2.55, 0, 1.2-2.335, inner); return {f,b,core}; });
  for(const s of [-1,1]){
    mesh(kit.rbox(1.83,.19,2.61,.09),rimDk,s*2.55,3.72,.29,head);
    mesh(kit.cyl(.23,1.91,'x',8),mastPlain,s*2.55,3.68,1.38,head);
    const wrap=new T.CylinderGeometry(2.76,2.76,1.39,14,1,true,0,PI).rotateZ(PI/2);
    const uv=wrap.attributes.uv;
    for(let i=0;i<uv.count;i++){
      const u=uv.getX(i),v=uv.getY(i);
      uv.setXY(i,v,u*PI*2.76/repeatLength);
    }
    mesh(wrap,chMat,s*2.55,.8,.425,head);
    const crownWrap=new T.CylinderGeometry(2.64,2.64,.93,18,1,true,0,PI).rotateZ(PI/2);
    const tex=crownWrap.attributes.uv;
    for(let i=0;i<tex.count;i++)tex.setXY(i,tex.getY(i),tex.getX(i)*PI*2.64/repeatLength);
    mesh(crownWrap,chMat,s*11.05,RB+RH-3.65,-6.82,mid);

    for(const y of [RB+12,RB+RH-4])mesh(kit.cyl(.75,.36,'x',12),rimDk,s*13.34,y,.86,mast);
  }
  const feeds=[];
  for(const x of [-.53,.53]){
    const line=mesh(kit.cyl(.285,1,'y',8),rimDk,x,0,4,inner);
    feeds.push(line);
    mesh(kit.cyl(.38,1.24,'y',8),rimDk,x,-1.35,2.8,head);
    for(const y of [-1.81,-.94])mesh(kit.cyl(.41,.19,'y',6),hubMat,x,y,2.8,head);
  }
  // Paired fairleads over the central lift head. Guard folds over the sheave.
  for(const x of [-.53,.53]){
    mesh(kit.cyl(1.93,.76,'x',16),rimDk,x,2.91,-.76,head);
    mesh(kit.tube([[x,-1.8,-2.86],[x,2.96,-2.85],[x,4.49,-2.18],
      [x,5.06,-.75],[x,4.49,.76],[x,3,1.41],[x,1.51,2.66],[x,-1.83,2.8]],.29,
      {segments:19,radial:6}),blk2,0,0,0,head);
  }
  mesh(kit.cyl(.36,3.69,'x',10),shaftM,0,2.88,-.76,head);
  mesh(kit.rbox(3.11,.2,3.52,.08),mastPlain,0,5.43,-.75,head);
  for(const s of [-1,1]){
    mesh(kit.rbox(.24,3.06,3.49,.12),mastPlain,s*1.44,3.84,-.75,head);
    mesh(kit.cyl(.49,.51,'x',6),rimDk,s*1.59,2.88,-.76,head);
    mesh(kit.cyl(2.65,.22,'x',16),mastPlain,s*3.46,.8,.4,head);
    mesh(kit.cyl(.71,.55,'x',8),rimDk,s*3.62,.8,.4,head);
    for(const y of [9.6,31,48]){
      mesh(kit.rbox(1.37,.52,2.24,.14),hubMat,s*12.86,y,-4.79,mast);
      mesh(kit.cyl(.24,.39,'x',6),rimDk,s*13.56,y,-4.32,mast);
    }
  }
  // outer-stage chains on the near side (seen between the rails in the side view) and hoses
  const liftRuns=[];
  for(const s of [-1,1])for(const front of [true,false]){
    const z=front?-4.18:-9.46;
    const run=mesh(new T.BoxGeometry(.93,1,.51),chMat,s*11.05,0,z,mast);
    if(!front){
      // Short anchor back to the ram instead of the two transverse plates.
      mesh(kit.rbox(2.16,1.37,2.34,.1),mastPlain,s*10.11,RB+45,-8.48,mast);
    }else{
      mesh(kit.rbox(5.1,1.22,.54,.08),mastPlain,s*8.81,RB+8,-3.15,inner);
      mesh(kit.rbox(.82,1.22,1.49,.08),mastPlain,s*6.63,RB+8,-2.52,inner);
    }
    liftRuns.push({run,front});
    mesh(kit.rbox(1.62,1.49,.63,.16),mastPlain,s*11.05,RB+(front?8:45),z,front?inner:mast);
    mesh(kit.cyl(.29,1.96,'x',6),rimDk,s*11.05,RB+(front?8:45),z,front?inner:mast);
  }
  [0,1].forEach(i=>{ const x = -2.35+i*1.05; mesh(kit.tube([[x,RB+12,-2],[x,RB+44,-1.9],[x,RB+RH-9,-1.8],[x,RB+RH-2.3,-.6],[x,RB+RH-9,.9],[x-2.04,RB+34,1.2],[x-2.04,RB+13,1.4],[x-2.04,RB+8,1.2]], .42, {segments:29, radial:5}), hoseM, 0,0,0, inner); });
  [-1,1].forEach(s=>{ mesh(kit.tube([[s*12.9,RB+12,-4.2],[s*12.9,RB+50,-4.6],[s*12.6,RB+RH-9.3,-6.93]], .36, {segments:12, radial:6}), hoseM, 0,0,0, mast); });
  mesh(kit.cyl(2.2, 2.6, 'x', 16), shaftM, -1.8, RB+RH-4.61, -.5, inner);
  const ms = kit.decal(guard.userData.dealer(), 4.21, 2.04); sideDecal(ms, -13.36, 55.39, 1.68, -1); mast.add(ms);
  const pic=kit.decal(kit.canvas(480,412,g=>{
    g.fillStyle='#ece9d9';g.fillRect(0,0,480,412);g.fillStyle=g.strokeStyle='#383839';
    function line(...pts){
      g.beginPath();for(let i=0;i<pts.length;i+=2)g.lineTo(pts[i],pts[i+1]);g.stroke();
    }
    function rig(x,y,k,wheels){
      g.save();g.translate(x,y);g.scale(k,k);g.lineWidth=3;
      line(0,0,17,-45,59,-45,84,-117,160,-117,174,-32,203,-32,203,0,0,0);
      line(64,-46,87,-111,154,-111,166,-4);line(91,-42,113,-42,119,-13,84,-13);
      line(7,-33,115,-166,198,-31);g.fillRect(1,-5,208,7);
      g.fillRect(110,-193,10,31);g.beginPath();g.moveTo(97,-189);g.lineTo(115,-214);g.lineTo(133,-189);g.fill();
      if(wheels){
        line(11,3,65,4,80,29,142,29,154,7,205,7,205,-64,211,34,246,34);
        for(const a of [40,175]){g.lineWidth=12;g.beginPath();g.arc(a,21,19,0,7);g.stroke()}
      }
      g.restore();
    }
    rig(18,143,.63,false);rig(178,148,.53,false);rig(327,147,.59,false);rig(140,341,1.23,true);
    g.font='32px Arial';g.fillText('O',12,34);g.fillText('X',181,34);g.fillText('X',435,34);
    g.lineWidth=5;line(12,398,466,398);line(106,214,48,214,48,244,68,244,68,309,33,309);
    g.fillRect(42,305,71,18);g.beginPath();g.moveTo(12,314);g.lineTo(51,289);g.lineTo(51,339);g.fill();
    g.lineWidth=19;g.beginPath();g.arc(121,345,43,1.6,4.68);g.stroke();
  }),3.89,3.39);
  sideDecal(pic,-13.44,31,1.33,-1);mast.add(pic);

  yield;
  /* ---- Hook-mounted fork positioner and lumber posts ---- */
  const car = parts.carriage = kit.group(inner, 0, 0, 9.16);
  for(const y of [5.09,16.58])
    mesh(kit.rbox(40.2,2.81,1.01,.18),mastPlain,0,y,-2.34,car);
  const CY0 = 2 - PIVOT_Y;
  [-1,1].forEach(s=>{ mesh(kit.rbox(1.6, 22, 4.53, .3), mastPlain, s*7.1, 11.5, -2.69, car); [3,19].forEach(y=>mesh(kit.cyl(1.43,1,'x',14), shaftM, s*6.2, y, -4.29, car)); });
  mesh(md(kit.rbox(61, 3.9, 1.8, .3).translate(0, 18.8, 1.2)), mastBlk, 0,0,0, car);
  const sill=poly([[-30.4,.82],[-3.6,.82],[-2.95,1.43],[2.95,1.43],[3.6,.82],[30.4,.82],[30.4,4.61],[-30.4,4.61]]);
  mesh(md(new T.ExtrudeGeometry(sill,{depth:1.62,bevelSize:.09,bevelThickness:.09,bevelSegments:1})),mastBlk,0,0,.39,car);
  // Backing ledge and notched top guide behind the two hook plates.
  mesh(kit.rbox(58.4,1.39,2.34,.1),mastPlain,0,3.69,-.72,car);
  const comb=[[-14.1,20.5],[-14.1,21.39]];
  for(let x=-12.8;x<13;x+=2.56)comb.push([x-.31,21.39],[x-.31,21.09],[x+.31,21.09],[x+.31,21.39]);
  comb.push([14.1,21.39],[14.1,20.5]);
  mesh(new T.ExtrudeGeometry(poly(comb),{depth:.67,bevelEnabled:false}),rimDk,0,0,.32,car);
  for(const s of [-1,1]){
    mesh(new T.BoxGeometry(1.93,2.05,3.22),mastPlain,s*2.55,15.3,-2.96,car);
    mesh(kit.cyl(.52,2.4,'x',10),shaftM,s*2.55,15.3,-4.15,car);
  }
  for(const x of [-.53,.53]){
    mesh(kit.tube([[x,15.25,-4.30],[x,15.31,-3.58],[x-.35,17.4,-1.3],[x-.5,19,-.8]],.29,
      {segments:9,radial:6}),hoseM,0,0,0,car);
  }
  // Three distinct hydraulic runs. X is measured across the visible shaft
  // plane, with the lower clevis just inside the negative-X shank.
  function ram(x0,x1,end,y,r,rr,z){
    const sign=end>x1?1:-1,tip=sign>0?x1:x0;
    mesh(kit.cyl(r,x1-x0,'x',16),rimDk,(x0+x1)/2,y,z,car);
    mesh(kit.cyl(rr,Math.abs(end-tip),'x',12),piston,(end+tip)/2,y,z,car);
    mesh(kit.cyl(r+.055,.18,'x',14),shaftM,tip-sign*.16,y,z,car);
    mesh(kit.cyl(r*.91,.17,'x',12),hubMat,tip,y,z,car);
    mesh(kit.cyl(rr+.16,.31,'x',12),shaftM,tip+sign*.16,y,z,car);
    mesh(kit.cyl(r+.08,.22,'x',12),shaftM,sign>0?x0:x1,y,z,car);
  }
  ram(-28.17,2.93,12.63,14.1,1.17,.406,1.2);
  ram(-.47,28.17,-12.33,11.42,1.21,.39,1.2);
  ram(-6.43,4.94,11.92,7.49,1.29,.36,1.2);
  mesh(kit.rbox(.95,2.68,2.75,.17),shaftM,-7.14,7.49,1.24,car);
  mesh(kit.cyl(.44,3.03,'z',8),hubMat,-7.14,7.49,1.24,car);
  for(const s of [-1,1]){
    mesh(kit.rbox(6.5,1,4,.15),forkMat,s*11.7,21.23,1.8,car);
    mesh(new T.BoxGeometry(6.5,1.66,.65),forkMat,s*11.7,20.27,-.04,car);
    mesh(new T.BoxGeometry(2.11,15.11,2.53),mastPlain,s*22.43,10.72,-2.14,car);
    const saddle=kit.rbox(7.32,2.12,3.81,.16);
    mesh(saddle,rimDk,s*15.38,21.37,-.67,car);
    mesh(kit.rbox(.91,.31,2.03,.07),hubMat,s*15.38,22.43,-1.07,car);
    for(const dx of [.92,2.31])mesh(kit.cyl(.24,.31,'z',8),hubMat,s*(15.38+dx),21.48,1.32,car);
    mesh(kit.cyl(.77,.39,'x',12),shaftM,s*28.23,s<0?14.1:11.42,1.2,car);
    mesh(kit.cyl(.43,.81,'y',8),shaftM,s*3.35,8.97,1.11,car);
  }
  mesh(new T.BoxGeometry(44.42,1.47,2.72),mastPlain,0,5.09,-1.52,car);
  mesh(new T.BoxGeometry(45.24,1.36,2.72),mastPlain,0,16.58,-1.52,car);
  mesh(kit.tube([[-1.96,18.9,-.88],[2.52,15.52,-.43],[13.55,14.61,.12],
    [26.35,13.82,.22],[27.16,12.39,.58]],.21,{segments:18,radial:6}),hoseM,0,0,0,car);
  mesh(kit.tube([[-4.32,9.41,1.13],[-4,10.46,.89],[1.07,9.89,.48],[7.33,9.24,-.53],
    [11.21,14.47,-.67]],.19,{segments:17,radial:6}),hoseM,0,0,0,car);
  mesh(kit.cyl(.27,1.11,'y',8),shaftM,1.03,15.84,1.24,car);
  mesh(kit.cyl(.37,.28,'y',6),hubMat,1.03,15.44,1.24,car);
  mesh(kit.tube([[1.03,16.32,1.24],[.92,16.64,.49],[-2.23,16.79,.12],
    [-8.05,16.74,-.16],[-15.32,17.64,-.44],[-18.1,21.6,-.63]],.16,
    {segments:16,radial:6}),hoseM,0,0,0,car);
  [-1,1].forEach(s=>{
    mesh(kit.rbox(2.54,20.96,4.6,.3),mastPlain,s*29.56,10.5,.6,car);
    mesh(new T.BoxGeometry(1.08,20.86,1.97),forkMat,s*31.22,10.5,1.77,car);
    // Thin front blade welded to the notched side web.
    const post=poly([[.11,-1.43],[3.83,-1.43],[3.83,47.95],[.53,47.95],
      [.11,47.42],[.11,15.26],[1.86,15.26],[1.86,13.17],[.11,13.17]]);
    mesh(side(post,s*32.03-.48,.96,.084),forkMat,0,0,0,car);
    const blade=poly([[-1.97,-1.43],[1.97,-1.43],[1.97,47.64],[1.38,48.33],
      [-1.38,48.33],[-1.97,47.64]]);
    mesh(new T.ExtrudeGeometry(blade,{depth:.38,bevelEnabled:false}),forkMat,s*32.03,0,3.68,car);
    rod(car,[s*32.51,-1.21,3.67],[s*32.51,47.76,3.67],.093,rimDk);
    mesh(kit.rbox(3.28,2.18,2.05,.13),hubMat,s*32.03,14.2,.94,car);
    mesh(kit.cyl(.55,3.46,'x',12),blk2,s*31.67,14.2,.84,car);
  });

  for(const s of [-1,1]){
    mesh(new T.BoxGeometry(.17,RH-2,.66),hubMat,s*13.33,RB+RH/2,5.65,mast);
    mesh(new T.BoxGeometry(.13,RH-2,.46),hubMat,s*13.32,RB+RH/2,-2.25,mast);

  }
  for(const s of [-1,1]){
    mesh(kit.cyl(.79,.11,'x',14),vinyl,s*33.72,14.2,.84,car);
    mesh(kit.cyl(.405,.21,'x',6),rimDk,s*33.85,14.2,.84,car);
  }
  // The guide returns follow their respective large barrel.
  for(const s of [-1,1]){
    for(const y of (s<0?[14.1,7.49]:[14.1,11.42])){
      const hook=poly([[-.1,y+2.08],[-2.07,y+2.08],[-2.63,y+1.72,-2.63,y+.94],[-2.63,y-.64],[-2.12,y-.64],[-2.12,y+.8],[-1.9,y+1.48,-.1,y+1.48]]);
      mesh(side(hook,s*11.7-2.03,4.06,.07,4),forkMat,0,0,0,car);
    }
  }
  // Distinct bends over the guide as seen from above in 0135.
  for(const line of [
    [[-20.5,22.37,1.36],[-19.81,24.11,1.36],[-16.44,25.94,1.63],[-12.47,25.29,1.48],[-8,24.8,1.47],
      [-3.72,24.65,2.08],[-1.83,24.06,2.02],[-1,22,.72],[-1,17.06,-.8]],
    [[-17.5,22.37,1.36],[-17.33,24.19,1.36],[-14.52,24.71,-.16],[-13,23.62,-.06],[-7,23.29,-.66],
      [-4.34,22.07,-.51],[-2.88,17.06,-.8]]
  ])mesh(kit.tube(line,.33,{segments:18,radial:6}),rimDk,0,0,0,car);
  for(const x of [-20.5,-17.5]){
    mesh(kit.cyl(.398,.93,'y',10),shaftM,x,22.29,1.36,car);
    mesh(kit.cyl(.45,.42,'y',6),rimDk,x,21.87,1.36,car);
  }
  for(const s of [-1,1]){
    const x=-18.97+s*1.48;
    for(const y of [20.85,21.37])mesh(kit.cyl(.32,.28,'y',6),shaftM,x,y,.25,car);
  }
  // hose fittings block at the top of the carriage (operator's right)
  mesh(kit.rbox(5.62,1.42,2.32,.17),hubMat,-19,21.35,.41,car);
  for(const x of [-20.5,-17.5])mesh(kit.cyl(.43,.14,'z',10),rimDk,x,21.45,1.61,car);
  for(const x of [-20.5,-17.5]){
    mesh(kit.cyl(.34,.58,'z',6),shaftM,x,21.45,1.78,car);
    mesh(kit.cyl(.44,.69,'y',6),shaftM,x,22.23,1.31,car);
    rod(car,[x,22.42,1.35],[x+.46,23.09,1.36],.34,shaftM);
  }
  const forks = parts.forks = kit.group(car, 0, 0, 2.1);
  const fy = .4 - 2, SH = 23;
  const fshape = poly([[0,fy+SH],[0,fy+2.6],[0,fy,2.6,fy],[FORK_L*.42,fy],[FORK_L+1.75-.4,fy],[FORK_L+1.75,fy+.12,FORK_L+1.75,fy+.5],[FORK_L*.42,fy+FORK_T],[3.6,fy+FORK_T],[1.9,fy+FORK_T,1.9,fy+3.6],[1.9,fy+SH]]);
  for(const s of [-1,1])mesh(side(fshape,s*11.7-FORK_W/2,FORK_W,.14),forkMat,0,0,0,forks);

  /* ---- Tilt cylinders, cowl front to the mast lugs ---- */
  const greaseCap=M.red.clone();
  for(const s of [-1,1]){
    // Clevis centre is shared with the moving ram endpoint in pose().
    const lug=kit.group(mast,s*15.4,24.85,1.17);
    const cheek=poly([[-1.54,.06],[-1.53,.78,-1.09,1.16],[.21,2.04],[.7,2.31,1.19,1.86],
      [1.89,1.19],[2.12,.92,2.12,.42],[2.12,-.75],[2.08,-1.22,1.66,-1.51],
      [.82,-2.02],[.38,-2.26,-.06,-1.97],[-1.19,-1.12,-1.54,.06]]);
    for(const x of [-1.59,1.59])mesh(side(cheek,x-.44,.88,.14,3),rimDk,0,0,0,lug);
    const web=poly([[-7.31,-1.83],[-4.11,-.56],[.03,2.94],[2.74,2.03],[2.71,-2.78],[-7.31,-2.88]]);
    mesh(side(web,-s*1.99-.28,.56,.09),rimDk,0,0,0,lug);
    mesh(kit.cyl(1.48,2.34,'x',20),rimDk,0,0,0,lug);
    mesh(kit.lathe([[.69,-3.15],[.8,-3.02],[.81,-1.69],[1.01,-1.36],[1.09,-.6]],14)
      .rotateX(PI/2),rimMat,0,0,0,lug).rotation.x=-.28;
    mesh(kit.cyl(1.22,.28,'x',16),rimDk,s*2.08,0,0,lug);
    mesh(kit.cyl(.6,3.16,'x',10),rimDk,-s*.62,-1.48,-2.54,lug);
    mesh(kit.cyl(.55,.23,'x',10),shaftM,s*1.06,-1.48,-2.54,lug);
    mesh(kit.cyl(.4,.39,'x',6),rimMat,s*1.34,-1.48,-2.54,lug);
    rod(lug,[0,.66,-1.94],[0,1.13,-2.1],.15,shaftM);
    mesh(kit.cyl(.19,.22,'y',6),greaseCap,0,1.15,-2.12,lug).rotation.x=-.33;
    mesh(kit.cyl(1.03,4.39,'x',18),shaftM,0,0,0,lug);
    const keeper=kit.rshape(2.51,.97,.47);
    const lockHole=new T.Path();lockHole.absarc(-.69,0,.293,0,2*PI,true);keeper.holes.push(lockHole);
    mesh(side(keeper,-.095,.19,.026,3),rimMat,s*2.31,.061,-.65,lug).rotation.x=.094;
    mesh(kit.cyl(.255,.03,'x',8),vinyl,s*2.228,.126,-1.34,lug);
    mesh(kit.cyl(.5,.12,'x',12),rimDk,s*2.46,0,0,lug);
    mesh(kit.cyl(.41,.34,'x',6),shaftM,s*2.67,0,0,lug);
    mesh(kit.tube([[s*12.9,RB+12,-4.2],[s*12.9,7,-4.8],[s*11.6,6,-7.3],
      [s*9.8,8,-7.34],[s*9.6,12,-5.1],[s*8.7,12,-6.13]],.29,{segments:12,radial:5}),hoseM,0,0,0,mast);
  }
  const TB = [15.4, 35.02, -4.1];
  // Polished rod, with a narrow axial highlight around the curved surface.
  const chrome=piston.clone();
  chrome.map=kit.tex(kit.canvas(256,16,g=>{
    const band=g.createLinearGradient(0,0,256,0);
    for(const [t,c] of [[0,'#82878d'],[.16,'#fafbff'],[.26,'#82878d'],[.42,'#50565f'],
      [.5,'#edf2f7'],[.63,'#82878d'],[.75,'#fefefe'],[.79,'#798087'],[.94,'#45484d'],[1,'#82878d']])
      band.addColorStop(t,c);
    g.fillStyle=band;g.fillRect(0,0,256,16);
  }));
  chrome.emissiveMap=chrome.map;chrome.emissive.setHex(0xc0c6cc);
  const tilts = [-1,1].map(s=>{ const cyl = mesh(kit.cyl(1.57, 1, 'y', 18), rimDk, 0,0,0, truck), rd = mesh(kit.cyl(.69, 1, 'y', 18), chrome, 0,0,0, truck); mesh(kit.rbox(3, 5, 4, .6), blk, s*TB[0], TB[1], TB[2]-1, truck); // The barrel is scaled along local Y by seg(). Keep fittings in inches.
    const fittings=kit.group(cyl);
    fittings.scale.y=1/8.1;
    mesh(kit.cyl(1.76,.61,'y',16),vinyl,0,3.77,0,fittings);
    mesh(kit.rbox(.062,.48,.84,.025),rimMat,s*1.761,3.72,0,fittings);
    mesh(kit.cyl(1.04,.19,'y',14),shaftM,0,4.09,0,fittings);
    mesh(kit.cyl(.43,.67,'z',6),shaftM,0,2.26,-1.94,fittings);
    rod(fittings,[0,2.26,-2.24],[0,1.13,-2.44],.28,shaftM);
    mesh(kit.cyl(.37,.61,'y',6),shaftM,0,1.16,-2.44,fittings);
    mesh(kit.tube([[0,1,-2.44],[-s*.34,-.33,-2.61],[-s*1.34,-2.3,-2.55],
      [-s*1.38,-5.6,-2.33]],.18,{segments:8,radial:5}),shaftM,0,0,0,fittings);
    for(const y of [36.77,37.47]){
      mesh(kit.tube([[s*14,y,-6.93],[s*14,y,-2.7],[s*14,y,-1.84],
          [s*13.04,y,-1.46],[s*11.86,y,-2.13]],.21,{segments:8,radial:5}),hoseM,0,0,0,body);
      mesh(kit.cyl(.31,.82,'z',6),rimDk,s*14,y,-2.65,body);
    }
    return {s,cyl,rd,fittings};
  });
  parts.tiltL = tilts[0].cyl; parts.tiltR = tilts[1].cyl;
  const up = new T.Vector3(0,1,0), va = new T.Vector3(), vb = new T.Vector3(), vd = new T.Vector3();
  function seg(m, a, b){ vd.copy(b).sub(a); const L = vd.length(); m.scale.set(1, L, 1); m.position.copy(a).addScaledVector(vd, .5); m.quaternion.setFromUnitVectors(up, vd.normalize()); }

  yield;
  /* =================== MERGE static meshes by material (fewer draw calls) =================== */
  // Retain the traced section profiles. Register their longitudinal stations
  // to the PF60 axle and casting, without scaling wheels or operator hardware.
  function registerSections(root, map){
    root.updateWorldMatrix(true,true);
    const local=root.matrixWorld.clone().invert(),v=new T.Vector3();
    root.traverse(o=>{
      if(!o.isMesh)return;
      const mat=local.clone().multiply(o.matrixWorld),back=mat.clone().invert();
      const g=o.geometry=o.geometry.clone(),p=g.attributes.position;
      for(let i=0;i<p.count;i++){
        v.fromBufferAttribute(p,i).applyMatrix4(mat);
        map(v);v.applyMatrix4(back);p.setXYZ(i,v.x,v.y,v.z);
      }
    });
  }
  const ramp=t=>Math.max(0,Math.min(1,t));
  registerSections(body,v=>{
    const {y,z}=v;
    v.z-=3.1*ramp((-z-26)/25)+2.92*ramp((-z-67)/13.58);
    v.y+=.3*ramp((y-35)/8);
    if(z<-69&&y<26.45)v.y+=1.16*ramp((26.45-y)/3.5)*ramp((-z-69)/6);
    if(z>-32 && z<-14.6)v.y-=2.205*ramp((-14.6-z)/1.25)*ramp((y-12)/8)*ramp((26-y)/4);
  });
  registerSections(guard,v=>{
    v.y+=3.97*ramp((v.y-42)/24);
    v.z-=3.1*ramp((-v.z-26)/25);
  });
  const moving = new Set([...tilts.map(t=>t.fittings),parts.counterweight,mid, inner, car, forks, head, parts.wheelFL, parts.wheelFR, parts.wheelRL, parts.wheelRR, parts.steerL, parts.steerR, body, guard, seat, tank, mast]);
  const keep = new Set([...links.map(c=>c.link),...liftRuns.map(c=>c.run),...feeds,parts.counterweight, parts.hood, parts.cowl, flRod, ...mainRods, ...chains.map(c=>c.f),...chains.map(c=>c.core), ...chains.map(c=>c.b), ...tilts.map(t=>t.cyl), ...tilts.map(t=>t.rd)]);
  // Batch small machined pieces with vertex colours for their different finishes.
  const metalBatch=rimDk.clone();
  metalBatch.color.setHex(0xffffff);
  metalBatch.vertexColors=true;
  const inv = new T.Matrix4(), rel = new T.Matrix4();
  function mergeStatic(root){ root.updateMatrixWorld(true); inv.copy(root.matrixWorld).invert(); const buckets = new Map(), victims = [];
    (function walk(o){ o.children.forEach(c=>{ if(c !== root && moving.has(c)) return; if(c.isMesh && !c.isInstancedMesh && !keep.has(c) && !Array.isArray(c.material) && (!c.material.map || c.geometry.attributes.uv) && !c.material.transparent){
        const shared=[mastPlain,hubMat,blk2].includes(c.material)?hubMat:
          [M.steel,shaftM,rimDk,rimMat,bandMat,greaseCap].includes(c.material)?metalBatch:c.material;
        const k = shared.uuid+'|'+c.castShadow; if(!buckets.has(k)) buckets.set(k, {mat:shared, cast:c.castShadow, list:[]}); buckets.get(k).list.push(c); victims.push(c); }
      if(!c.isMesh || c.children.length) walk(c); }); })(root);
    buckets.forEach(b=>{ if(b.list.length < 2) return; const pos = [], nor = [], col = [], uv = [], idx = []; let off = 0; const vc = !!b.mat.vertexColors;
      b.list.forEach(m=>{ rel.multiplyMatrices(inv, m.matrixWorld); const g = m.geometry.clone().applyMatrix4(rel); if(!g.attributes.normal) g.computeVertexNormals();
        const p = g.attributes.position, n = g.attributes.normal, c = g.attributes.color;
        for(let i=0;i<p.count;i++){ pos.push(p.getX(i),p.getY(i),p.getZ(i)); nor.push(n.getX(i),n.getY(i),n.getZ(i)); if(vc){ if(c) col.push(c.getX(i),c.getY(i),c.getZ(i)); else if(b.mat===metalBatch)col.push(...m.material.color.toArray());else col.push(1,1,1); } }
        if(b.mat.map)uv.push(...g.attributes.uv.array);
        else if(b.mat===vinyl){
          for(let i=0;i<p.count;i++)uv.push((p.getX(i)+p.getY(i)*.47)/6,(p.getZ(i)-p.getY(i)*.62)/6);
        }
        // Extrude and lathe produce collapsed triangles at joined ends and poles.
        const ab=new T.Vector3(),ac=new T.Vector3(),v0=new T.Vector3();
        const at=i=>g.index?g.index.getX(i):i;
        for(let i=0,n=g.index?g.index.count:p.count;i<n;i+=3){
          const a=at(i),b=at(i+1),c=at(i+2);
          v0.fromBufferAttribute(p,a);
          ab.fromBufferAttribute(p,b).sub(v0);ac.fromBufferAttribute(p,c).sub(v0);
          if(ab.cross(ac).lengthSq()>1e-14)idx.push(off+a,off+b,off+c);
        }
        off += p.count; m.parent.remove(m); });
      const mg = new T.BufferGeometry(); mg.setAttribute('position', new T.Float32BufferAttribute(pos,3)); mg.setAttribute('normal', new T.Float32BufferAttribute(nor,3)); if(vc) mg.setAttribute('color', new T.Float32BufferAttribute(col,3)); if(uv.length)mg.setAttribute('uv',new T.Float32BufferAttribute(uv,2)); mg.setIndex(idx);
      const mm = new T.Mesh(mg, b.mat); mm.castShadow = b.cast; mm.receiveShadow = true; root.add(mm); }); }
  for(const part of [...tilts.map(t=>t.fittings),parts.steerL, parts.steerR, truck, body, parts.counterweight, guard, seat, tank, mast, mid, inner, car, forks, head, parts.wheelFL, parts.wheelFR, parts.wheelRL, parts.wheelRR]){ mergeStatic(part); if(part===body || part===guard || part===mast || part===car) yield; }

  /* =================== POSE =================== */
  const FREE = 63.71, STAGE = (187-2.29-FREE)/2; // 3F475, 66 in free and 187 in full from blade top
  const state = {lift:0, tilt:0, steer:0, roll:0};
  function pose(p){ Object.assign(state, p||{}); const L = Math.max(0, Math.min(1, state.lift)) * (FREE + 2*STAGE);
    const free = Math.min(L, FREE), st = Math.max(0, L-FREE)/2;
    mid.position.y = st; inner.position.y = 2*st; car.position.y = CY0 + free;
    mainRods.forEach(r=>{ const y0 = RB+RH-12, y1 = RB+RH+.38+st; r.scale.y = Math.max(.01, y1-y0); r.position.y = (y0+y1)/2; });
    for(const {run,front} of liftRuns){
      const low=RB+(front?8.746+2*st:45.746), high=RB+RH-3.651+st;
      run.position.y=(high+low)/2;run.scale.y=high-low;pitch(run,high-low);
    }
    const hy = RB+1.2+44 + free/2; head.position.y = hy; flRod.scale.y = Math.max(.01, hy-(RB+42)); flRod.position.y = (hy+RB+42)/2;
    chains.forEach(c=>{ const top = hy+.8, fb = CY0+free+16.34, bb = RB+22; c.f.scale.y = Math.max(.01, top-fb); c.f.position.y = (top+fb)/2; c.b.scale.y = Math.max(.01, top-bb); c.b.position.y = (top+bb)/2; c.core.position.y=c.f.position.y;c.core.scale.y=c.f.scale.y;pitch(c.core,c.f.scale.y); pitch(c.f,c.f.scale.y); pitch(c.b,c.b.scale.y); });
    for(const line of feeds){
      const lo=CY0+free+13.95,hi=hy-1.32;
      line.scale.y=Math.max(.05,hi-lo);line.position.y=(hi+lo)/2;
    }
    // Limit forward rotation by the swept lower blade envelope about the trunnion.
    let angle=T.MathUtils.clamp(state.tilt,-6,6)*PI/180;
    if(angle>0){
      const reach=car.position.z+forks.position.z+FORK_L+1.75+.14;
      const height=a=>PIVOT_Y+(.26+L-PIVOT_Y)*Math.cos(a)-reach*Math.sin(a);
      if(height(angle)<.01){
        let lo=0,hi=angle;
        for(let i=0;i<18;i++){const m=(lo+hi)/2;if(height(m)<.01)hi=m;else lo=m}
        angle=lo;
      }
    }
    mast.rotation.x=angle;
    truck.updateMatrixWorld(true);
    tilts.forEach(t=>{ va.set(t.s*TB[0], TB[1], TB[2]); vb.set(t.s*15.4, 24.85, 1.17); mast.localToWorld(vb); truck.worldToLocal(vb);
      vd.copy(vb).sub(va); const len = vd.length(); const m = va.clone().addScaledVector(vd, 8.1/len); seg(t.cyl, va, m); seg(t.rd, m, vb); });
    // Low-angle Ackermann about the kingpins, blended to the estimated
    // lock envelope (the linkage dimensions are unknown).
    const steer=T.MathUtils.clamp(state.steer,-78,78), angleIn=Math.abs(steer)*PI/180;
    const ideal=Math.atan2(WB*Math.sin(angleIn),WB*Math.cos(angleIn)+2*king*Math.sin(angleIn));
    const lock=ramp((Math.abs(steer)-32)/46);
    const outerAngle=ideal+(70*PI/180-ideal)*lock*lock;
    for(const {pivot,s,link} of links){
      pivot.rotation.y=Math.sign(steer)*(steer*s>0?outerAngle:angleIn);
      va.set(s*7.94,2.29,-1.83);
      vb.set(-s*1.73,2.29,-1.96).applyQuaternion(pivot.quaternion).add(pivot.position);
      seg(link,va,vb);
    }
    parts.wheelFL.rotation.x = parts.wheelFR.rotation.x = state.roll; parts.wheelRL.rotation.x = parts.wheelRR.rotation.x = state.roll*FR/RR; }
  pose({lift:opts.lift||0, tilt:opts.tilt||0, steer:opts.steer||0, roll:opts.roll||0});
  function animate(t){ pose({lift:t}); }

  return { group, parts, animate, pose,
    dims:{length_to_fork_face:109.8, overall_length_with_forks:157.655, width:68, guard_height:84.6, mast_lowered:MAST_H, wheelbase:WB, fork:[FORK_L,FORK_W,FORK_T], front_tyre:'7.00-15 (29 OD)', rear_tyre:'6.50-10 (22 OD)'},
    notes:'Nissan Platinum II PF60 LPG. Assumed 3F475 and 4.3 in added by positioner. Clean (like new) by default. See forklift.notes.md.' };
};

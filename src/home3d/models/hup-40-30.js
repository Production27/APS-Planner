/* Potain Hup 40-30. opts.color red (default) or yellow, jib 40/36/27.4 m,
   height high/low, jibAngle 0/10/20/30 degrees (30 not published), slew degrees,
   hookOnly true returns the working block and four falls, with kit.red paint.
   trolley 0..1 heel to tip, hook 0..1 down, folded true for parked transport.
   jibColor and ballastLoops independently accept galvanized (default) or red.
   mats true adds brown timbers, cabinetOpen true shows service bay, remote true adds handset.
   At zero slew the working jib and parked hook end face +X, cabinet -Z.
   At 30 degrees dims.hookHeight is null. No capacity or clearance simulation.
   animate(t) absolute 0..1. Construction coordinates in metres inside inch group. */
APS3D.models['hup-40-30']=function(T,K,o={}){
 const U=39.3701, rad=Math.PI/180, F=!!o.folded, low=o.height==='low',
 L=[36,27.4].includes(+o.jib)?+o.jib:40,A=[10,20,30].includes(+o.jibAngle)?+o.jibAngle:0,
 group=new T.Group(), base=K.group(group), rot=K.group(base), parts={}, sides=[-1,1];
 base.scale.setScalar(U);
 function part(key,parent=rot){return parts[key]=K.group(parent)}
 const chassis=part('chassis',base),out=part('outriggers',base),ring=part('slewRing',base),
 deck=part('platform'),ball=part('ballast'),cab=part('cabinet'),mast=part('mast'),
 inner=part('mastInner'),head=part('mastHead'),jib=part('jib'),ties=part('ties'),
 car=part('trolley'),hook=part('hook'),rope=part('ropes');
 const paint=o.hookOnly?K.red:o.color==='yellow'?'#ffb307':'#c10b21',R=K.paint(paint).clone(),G=new T.MeshStandardMaterial({color:0xf9faf9,map:o.hookOnly?null:spangle(),metalness:.10,roughness:.48,emissive:0x65686a}),
 S=K.mat.steel,B=K.mat.rubber,C=K.mat.chrome.clone(),D=new T.MeshStandardMaterial({color:0x3b4044,roughness:.49,emissive:0x383d41}),W=K.mat.white,
 concrete=o.hookOnly?null:new T.MeshStandardMaterial({color:o.ballastLoops==='red'?0xe9ce9d:0xeeeae6,emissive:0x61605b,roughness:.94,map:K.tex(K.textures.concrete())});
 C.emissive.setHex(0x858e95);C.metalness=.52;C.roughness=.21;
 if(o.hookOnly)R.emissive.copy(R.color).multiplyScalar(.18);
 else R.emissive.set(o.color==='yellow'?0x825003:0x650713);
 const nylon=K.plastic('#fff8dc'),blackSteel=new T.MeshStandardMaterial({color:0x202020,metalness:.42,roughness:.39});
 function spangle(){
  let seed=452;
  const rand=()=>((seed=seed*16807%2147483647)/2147483647);
  const t=K.tex(K.canvas(512,512,c=>{
   c.fillStyle='#fafafa';c.fillRect(0,0,512,512);
   for(let i=0;i<16000;i++){
    const x=rand()*512,y=rand()*512,v=237+Math.floor(rand()*19);
    c.fillStyle='rgb('+[v,v,v-1]+')';c.beginPath();
    for(let j=0;j<5;j++){const a=j*1.257,r=1+rand()*3;c.lineTo(x+r*Math.cos(a),y+r*Math.sin(a))}
    c.fill()
   }
  }));t.wrapS=t.wrapT=T.RepeatWrapping;return t
 }
 const mesh=K.mesh, V=p=>new T.Vector3(...p);
 function box(p,m,x,y,z,w,h,d,r){return mesh(r?K.extrude(K.rshape(w,h,r),d,{bevel:.003,bevelSegments:1,steps:1,curveSegments:2}):new T.BoxGeometry(w,h,d),m,x,y,z,p)}
 function plate(p,m,xy,z,d,b=0){return mesh(K.extrude(new T.Shape(xy.map(v=>new T.Vector2(...v))),d,{bevel:b,bevelSegments:1}),m,0,0,z,p)}
 function cyl(p,m,x,y,z,r,h,a='y',n=r<.025?10:16){
  if(!(a==='x'&&r===.057))n=Math.min(n,r<.018?6:r<.034?8:r<.06?12:n);
  const g=K.cyl(r,h,a,n),indices=Array.from(g.index.array.subarray(0,6*n));
  // Reuse the cap rim vertices. Flat n-gons need n-2 triangles each.
  for(const group of g.groups.slice(1)){
   const idx=g.index.array,first=Math.min(idx[group.start],idx[group.start+1]);
   for(let i=1;i<n-1;i++){
    const j=group.start+i*3;
    indices.push(first,idx[j],idx[j+1])
   }
  }
  g.clearGroups();g.setIndex(indices);
  return mesh(g,m,x,y,z,p)
 }
 function beam(p,m,a,b,w,d){
   const u=V(a),v=V(b),l=u.distanceTo(v),mid=u.clone().lerp(v,.5).toArray();
   const t=d?box(p,m,...mid,w,l,d):mesh(new T.CylinderGeometry(w,w,l,w<.019?6:8,1,true),m,...mid,p);
   t.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),v.sub(u).normalize());return t
 }
 function pipe(p,m,path,r){mesh(K.tube(path,r,{segments:path.length*(p===rope?3:2),radial:p===rope?6:r<.006?4:5}),m,0,0,0,p)}
 function pin(p,x,y,z,r=.062,d=.055){
   cyl(p,S,x,y,z,r,d,'z',r<.03?8:r>=.075?16:12);cyl(p,C,x,y,z,r*.62,d+.018,'z',6)
 }
 const red=o.color==='yellow'?K.paint('#c10b21'):R,J=o.jibColor==='red'?red:G;
 const zinc=new T.MeshStandardMaterial({color:0xcad0d1,emissive:0x60676b,roughness:.42,metalness:.33});
 // Cross-drilled axle washer and sprung hairpin on the exposed side.
 function clip(p,x,y,z,s,r){
  const g=K.group(p,x,y,z);
  g.rotation.y=s<0?Math.PI:0;
  cyl(g,G,0,0,0,r,.008,'z',16);
  cyl(g,S,0,0,.011,r*.48,.023,'z',12);
  const path=[[-.67,.93],[-.23,.58],[.27,-.27],[.68,-.97],[.19,-.92],[.07,-.55],[-.33,.24],[-.76,.52],[-.67,.93]];
  pipe(g,zinc,path.map(([a,b])=>[a*r,b*r,.023]),.003)
 }
 const decals={};
 function label(p,id,x,y,z,w,h,s=1){
  if(!decals[id]){
   const chartScale=id==='loads'?5:1;
   const canvas=K.canvas(1024,320*chartScale,c=>{
    c.scale(1,chartScale);
    const text=(str,u,v,w,h,color)=>{
     c.save();c.font=(['Hup','chrome','cast'].includes(id)?'':'italic ')+'900 200px Arial';c.fillStyle=color;c.translate(u,v);c.scale(w/c.measureText(str).width,h/145);c.fillText(str,0,0);c.restore()
    };
    if(id==='deckLogo'){
     text('POTAIN',38,181,935,153,'white');
     text('Manitowoc',411,286,544,68,'white')
    }else if(id.startsWith('unit-')){
     text(id.slice(5),24,240,976,176,'#272931')
    }else if(id==='logo'||id==='chrome'||id==='stripe'){
     if(id==='logo'){c.fillStyle='white';c.fillRect(0,0,1024,320)}
     if(id==='stripe'){
      c.beginPath();c.moveTo(0,0);c.lineTo(1024,0);c.lineTo(1024,156);c.lineTo(922,320);c.lineTo(69,320);c.lineTo(0,166);c.closePath();c.clip();
      c.fillStyle='#101620';
      for(let i=-150;i<1024;i+=232){c.beginPath();c.moveTo(i,10);c.lineTo(i+132,10);c.lineTo(i+270,310);c.lineTo(i+138,310);c.fill()}
      c.clearRect(110,108,805,95);for(const x of [350,674])c.clearRect(x-37,0,74,62)
     }
     if(id==='stripe')text('POTAIN',154,192,716,73,'#101620');
     else {
      const chrome=c.createLinearGradient(0,-145,0,0);
      ['#8393a1','#fff','#574442','#b1837a','#ede6dc','#919da5'].forEach((v,i)=>chrome.addColorStop([0,.44,.49,.56,.75,1][i],v));
      text('POTAIN',48,270,925,217,id==='chrome'?chrome:'#334353');c.fillStyle='#dc1327';c.beginPath();c.moveTo(881,51);c.lineTo(932,51);c.lineTo(921,146);c.fill();text('\u00ae',975,73,37,40,'#777')}
    }else if(id==='Hup'){text('Hup',30,231,525,175,'white');c.fillStyle='#ed1426';c.beginPath();c.moveTo(524,54);c.lineTo(587,54);c.lineTo(580,140);c.fill();text('40-30',606,137,365,84,'white')}
    else if(id==='data'){
     c.fillStyle='#111';c.fillRect(0,0,1024,320);text('POTAIN',50,117,365,85,'white');text('by Manitowoc',155,162,260,28,'white');c.fillStyle='#ddd';c.fillRect(463,42,361,76);c.fillRect(463,138,212,55);c.fillRect(695,138,129,55);
     text('HUP 40-30',487,105,316,43,'#343434');text('CE',853,116,86,53,'white');text('82019245',845,55,142,18,'white');
     for(const i of [27,993])for(const j of [28,297]){c.beginPath();c.arc(i,j,15,0,6.29);c.fill()};
     text('Manitowoc Crane Group France SAS    66, chemin du Moulin Carron    69574 DARDILLY FRANCE',28,275,952,30,'white')
    }else if(id==='stencil'||id==='cast'){
     c.clearRect(0,0,1024,320);
     if(id==='cast')c.strokeStyle='white';c.lineWidth=14;if(id==='cast')c.strokeRect(12,12,1000,296);
     if(id==='stencil')text('POTAIN',35,283,954,246,'white');
     else{
      text('HUP 40-30',69,135,834,86,'white');
      text('1750 kg',139,258,702,85,'white')
     }
    }else if(id==='setup'){
     c.fillStyle='#fbfaf8';c.fillRect(0,0,1024,320);
     c.lineWidth=3;c.strokeStyle='#27282c';c.strokeRect(29,11,966,297);
     text('Hup 40-30',52,37,224,18,'#ae1729');text('POTAIN',800,37,165,16,'#1f2224');
     c.fillStyle='#a01828';c.fillRect(43,41,928,2);
     c.strokeStyle='#45484a';c.lineWidth=1.4;
     for(const y of [130,151,176]){
      c.strokeRect(57,y,771,16);
      for(let i=0;i<13;i++){
       const x=57+i*59;
       c.beginPath();c.moveTo(x,y+16);c.lineTo(x+29,y);c.lineTo(x+59,y+16);c.stroke()
      }
     }
     c.fillStyle='#dfbc21';c.fillRect(107,156,725,4);c.fillRect(185,199,265,14);
     c.strokeRect(185,199,265,14);text('POTAIN',193,185,120,10,'black');
     for(let j=0;j<16;j++){
      const x=j<14?92+j%7*126:929,y=j<7?73:j<14?274:j===14?123:191;
      c.beginPath();c.moveTo(x,y);c.lineTo(x,(160+y)/2);c.lineTo(100+(j*277)%705,(160+y)/2);c.lineTo(100+(j*277)%705,156);c.stroke();
      c.save();c.translate(x,y);c.scale(2.17,1);c.beginPath();c.arc(0,0,26,0,7);
      c.fillStyle=j%4===1?'#aaa':'#f1efd9';c.fill();c.stroke();c.clip();
      c.rotate(j*1.7);c.fillStyle='#e7ca22';c.fillRect(-27,-15,55,29);c.strokeRect(-27,-15,55,29);
      for(const r of [11,7,4]){c.beginPath();c.arc(-4,-3,r,0,7);c.fillStyle=r===4?'#666':'white';c.fill();c.stroke()}
      c.restore()
     }
    }else if(id==='PUSH'){text('PUSH',61,234,904,144,'white')
    }else if(id==='screen'){
     c.fillStyle='#202938';c.fillRect(0,0,1024,320);text('17.1',320,122,395,76,'#fff');text('0.0',354,266,317,55,'#ecd260');
     c.strokeStyle='#bbb';c.lineWidth=9;c.beginPath();c.ellipse(516,265,424,223,0,3.14,6.28);c.stroke()
    }else if(id==='access'){
     c.save();c.scale(3.2,1);c.translate(160,160);
     for(const [r,col] of [[155,'#bb0d15'],[128,'white']]){
      c.fillStyle=col;c.beginPath();c.arc(0,0,r,0,7);c.fill()
     }
     c.fillStyle='#151515';c.fillRect(-46,-17,96,94);
     for(let i=-2;i<=2;i++)c.fillRect(i*21-8,-87+7*i*i,16,93);
     c.rotate(.78);c.fillStyle='#c51516';c.fillRect(-144,-12,288,24);c.restore()
    }else if(id==='warning'){
     c.beginPath();c.moveTo(510,8);c.lineTo(990,309);c.lineTo(32,309);c.closePath();
     c.fillStyle='#fcde82';c.fill();c.lineWidth=21;c.strokeStyle='black';c.stroke();
     text('!',442,270,147,149,'black')
    }else if(id==='jack'){
     c.fillStyle='white';c.fillRect(0,0,1024,320);
     text('POTAIN',528,51,420,31,'#151515');text('Hup 40-30',99,116,797,32,'black');
     c.fillStyle='black';c.fillRect(437,149,161,88);c.beginPath();c.moveTo(308,225);c.lineTo(721,225);c.lineTo(510,301);c.fill()
    }else if(id==='instruction'){
     c.fillStyle='white';c.fillRect(0,0,1024,320);
     for(const x of [255,769]){
      c.fillStyle='#222';c.fillRect(x-17,36,34,248);c.fillRect(x-122,134,244,33);
      c.beginPath();c.moveTo(x-61,91);c.lineTo(x,29);c.lineTo(x+61,91);c.fill()
     }
    }else if(id==='block'){
     c.fillStyle='#202226';c.fillRect(0,0,1024,320);text('POTAIN',75,241,867,169,'white')
    }else if(id==='loads'){
     c.fillStyle='#fcf2c5';c.fillRect(0,0,1024,320);
     c.lineWidth=5;c.strokeStyle='#343332';c.strokeRect(19,5,983,310);
     text('Hup 40-30',48,20,329,12,paint);text('POTAIN',690,20,264,11,'#222');
     for(let i=0;i<3;i++){
      const y=66+i*96;c.lineWidth=2;c.strokeStyle='#222';c.beginPath();
      for(let j=0;j<36;j++){
       const x=56+j*25,v=y-j*(2-i)*.51;
       c.moveTo(x,v);c.lineTo(x+12,v-5);c.lineTo(x+25,v-(2-i)*.51);c.lineTo(x,v);
       if(j===11||j===23){c.strokeRect(x-15,v,31,3);c.moveTo(x,v+3);c.lineTo(x,v+7)}
      }
      c.moveTo(56,y-5);c.lineTo(372,y-14-(2-i)*6.2);c.lineTo(692,y-5-(2-i)*13);
      c.stroke();c.fillStyle='#242628';c.fillRect(49,y+6,917,9);
      for(let j=0;j<5;j++)c.fillRect(49,y+15+j*9,917,.55);
      for(let j=0;j<11;j++)c.fillRect(49+j*91.5,y+15,1.8,36);
      text(['20\u00b0     12.7     26.2     33.8     37.5 m','10\u00b0     13     27.2     35.4     39.2 m','0\u00b0     2.9     13.2     27.4     36     40 m'][i],64,y+13,881,5.7,'white');
      text('Hup 40-30',67,y+22,162,5.6,paint);
      const radius=[[12.7,26.2,33.8,37.5],[13,27.2,35.4,39.2],[13.2,27.4,36,40]][i];
      const lift=[[30.9,35.9,38.4,40],[29,31.6,32.8,33.7],[27,28.8,29.8,30]][i];
      for(let k=0;k<4;k++){
       text(String(radius[k]),68+91*k,y+31,51,5.5,'#202020');
       text(String(lift[k]),68+91*k,y+40,51,5.5,'#202020')
      }
     }
     c.save();c.scale(4,1);c.beginPath();c.arc(232,95,54,0,Math.PI*2);c.clip();c.clearRect(0,0,300,320);c.restore()
    }else if(id==='patent'){
     c.fillStyle='white';c.fillRect(0,0,1024,320);
     text('PATENT INFORMATION :',142,91,740,54,'#181818');
     text('https://ir.manitowoc.com/investor-',29,152,961,42,'#222');
     text('relations/resources/intellectual-',71,213,871,42,'#222');
     text('Property',365,274,266,41,'#222')
    }else if(id==='level'){
     c.fillStyle='white';c.fillRect(0,0,1024,320);c.strokeStyle='#343826';c.lineWidth=5;
     for(const x of [260,740])for(const y of [79,212]){
      c.fillStyle='#c1be33';c.fillRect(x-159,y-43,318,86);c.strokeRect(x-159,y-43,318,86);
      for(const a of [-1,1]){c.beginPath();c.moveTo(x-95,y+29*a);c.lineTo(x+95,y-29*a);c.stroke()}
      c.fillStyle='#394035';c.fillRect(x-48,y-19,96,38)
     }
     text('POTAIN',710,302,232,29,'#23282c');
    }else if(id==='chart'){
     c.fillStyle='#fff8d7';c.fillRect(0,0,1024,320);text('Hup 40-30',30,50,330,28,paint);text('POTAIN',720,50,265,28,'#222');
     ['m     2.9     13.2      20       30       36       40','kg   4000   4000                                  1000','18 HPL 10      4 x      400 V / 480 V'].forEach((a,i)=>{c.fillStyle='#23262b';c.fillRect(20,70+i*80,982,4);text(a,42,130+i*80,917,32,'#222')})
    }else{text(id,340,293,344,270,'white')}
   });
   decals[id]=new T.MeshStandardMaterial({map:K.tex(canvas),transparent:true,depthWrite:false,roughness:.35});
   if(['jack','warning','PUSH','setup','screen','chart','access','loads','patent','data','level','block','logo','Hup','chrome'].includes(id)){
    decals[id].emissiveMap=decals[id].map;decals[id].emissive.setHex(id==='Hup'?0xeaeaea:id==='chrome'?0xbcbcbc:0x989898)
   }
   if(id==='stencil'||id==='cast'){
    const relief=concrete.clone();
    relief.map=decals[id].map;relief.alphaTest=.45;
    if(id==='stencil'){relief.color.multiplyScalar(.31);relief.emissive.multiplyScalar(.36)}
    decals[id]=relief
   }
   if(id==='chrome'){
    const m=decals[id];m.metalness=.59;m.roughness=.21;m.alphaTest=.42;m.transparent=false;m.depthWrite=true;
    // Reflect sky and red machinery across the polished, slightly crowned badge.
    const sky=K.canvas(512,256,c=>{
     const g=c.createLinearGradient(0,0,0,256);
     ['#9eafc3','#fff','#ededec','#754441',paint,'#eee','#343438'].forEach((v,i)=>g.addColorStop([0,.35,.475,.5,.52,.57,1][i],v));
     c.fillStyle=g;c.fillRect(0,0,512,256);
     for(let i=0;i<94;i++){
      c.fillStyle=['#bfc7cc','#fff','#ddd','#424245',paint][i%5];
      c.fillRect(i*5.5,119+5*Math.sin(i*17),1+i%6,8+i%13)
     }
    });
    m.bumpMap=spangle();m.bumpScale=.0015;m.envMapIntensity=.64;
    m.envMap=K.tex(sky);m.envMap.mapping=T.EquirectangularReflectionMapping;
   }
  }
  if(id==='cast'||id==='stencil'){
   const m=decals[id];
   if(!m.rim){
    m.rim=m.clone();m.rim.color.multiplyScalar(.54);m.rim.emissive.multiplyScalar(.56)
   }
   // Raised, alpha-cut concrete faces with a narrow occluded lip.
   mesh(new T.PlaneGeometry(w,h),m.rim,x+.002,y-.003,z,p);
   z+=.003
  }
  mesh(new T.PlaneGeometry(w,h),decals[id],x,y,z,p,false,false).rotation.y=s<0?Math.PI:0
 }
 function rounded(points,r,path=new T.Shape()){
  const v=points.map(p=>new T.Vector2(...p));
  v.forEach((p,i)=>{
   const a=v[(i+v.length-1)%v.length].clone().sub(p).normalize(),b=v[(i+1)%v.length].clone().sub(p).normalize();
   const t=r/Math.tan(a.angleTo(b)/2),u=p.clone().addScaledVector(a,t),q=p.clone().addScaledVector(b,t);
   if(i)path.lineTo(u.x,u.y);else path.moveTo(u.x,u.y);
   path.quadraticCurveTo(p.x,p.y,q.x,q.y)
  });path.closePath();return path
 }
 // Hook-only callers use the same metre geometry, with an inch attachment datum.
 for(const s of sides){
  cyl(hook,S,s*.194,0,0,.109,.164,'z',24);
  for(const t of sides){
   cyl(hook,G,s*.194,0,t*.086,.114,.008,'z',24);
   cyl(hook,zinc,s*.194,0,t*.104,.041,.024,'z',16)
  }
  const cheek=K.group(hook,0,0,s*.119);
  const face=rounded([[-.418,.035],[-.323,.243],[.323,.243],[.418,.035],[.342,-.162],[.064,-.171],[0,-.217],[-.064,-.171],[-.342,-.162]],.029);
  for(const t of sides){
   face.holes.push(rounded([[.351*t,.045],[.397*t,.027],[.327*t,-.14],[.262*t,-.14]],.018,new T.Path()));
   const eye=new T.Path();eye.absarc(t*.103,.177,.021,0,2*Math.PI);face.holes.push(eye);
   for(const y of [.034]){
    const x=t*.267;
    cyl(cheek,zinc,x,y,s*.026,.024,.016,'z',16);
    mesh(new T.SphereGeometry(.018,10,5),G,x,y,s*.032,cheek).scale.z=.66
   }
  }
  mesh(K.extrude(face,.029,{bevel:.004,bevelSegments:1,curveSegments:5}),R,0,0,0,cheek);
  label(cheek,'stripe',0,.028,s*.021,.642,.352,s)
 }
 for(const s of sides){
  plate(hook,R,[[-.071,.217],[-.038,.284],[.039,.284],[.072,.217]],.108*s,.031,.005);
  cyl(hook,G,0,-.166,s*.158,.021,.009,'z',18)
 }
 const swivel=K.group(hook,0,-.195,0);
 cyl(hook,S,0,-.165,0,.034,.311,'z',24);
 for(let j=0;j<2;j++){
  const link=K.group(hook,0,-.223-j*.083,0);
  link.rotation.y=.46+j*Math.PI/2;
  const points=[];
  for(const s of sides)for(let k=0;k<=8;k++)points.push(V([s*.029*Math.cos(k*Math.PI/8),s*(.025+.029*Math.sin(k*Math.PI/8)),0]));
  mesh(new T.TubeGeometry(new T.CatmullRomCurve3(points,true),24,.0127,8,true),blackSteel,0,0,0,link)
 }
 mesh(new T.TorusGeometry(.032,.014,8,24),blackSteel,0,-.371,0,hook);
 cyl(hook,blackSteel,0,-.417,0,.049,.054,'y',24);
 cyl(hook,zinc,0,-.437,0,.044,.012,'y',24);
 const forged=new T.CatmullRomCurve3([[0,-.409,0],[-.023,-.473,0],[-.075,-.555,0],[-.058,-.614,0],[.019,-.625,0],[.071,-.58,0],[.072,-.516,0]].map(V));
 const bend=new T.TubeGeometry(forged,40,1,16,false),verts=bend.attributes.position;
 for(let i=0;i<=40;i++){
  const p=forged.getPointAt(i/40),r=.027+.012*Math.sin(i*.091)-.015*(i/40)**4;
  for(let j=0;j<=16;j++){
   const k=i*17+j,q=new T.Vector3().fromBufferAttribute(verts,k).sub(p).multiplyScalar(r).add(p);
   verts.setXYZ(k,q.x,q.y,q.z)
  }
 }
 bend.computeVertexNormals();mesh(bend,blackSteel,0,0,0,hook);
 beam(hook,o.hookOnly?R:K.paint('#e47a27'),[.077,-.522,0],[.004,-.452,0],.014,.027);
 cyl(hook,S,.004,-.456,0,.011,.064,'z');
 for(const s of sides)cyl(hook,G,.004,-.456,s*.033,.008,.005,'z',6);
 if(F){
  for(const t of hook.children.slice(hook.children.indexOf(swivel)+2)){
   t.position.y+=.195;swivel.add(t)
  }
  swivel.rotation.z=1.385
 }
 // Calibrate against the generated hook toe, including the varying forged section.
 const toeOffset=-new T.Box3().setFromBufferAttribute(verts).min.y;
 const falls=K.group(rot);
 for(const s of sides)for(const t of sides)cyl(falls,B,s*.239,.5,t*.061,.009,1,'y',8);

 if(o.hookOnly)return {group,parts:{hook,falls},units:U,seat:.57*U};
 // Full crane
 const wood=new T.MeshStandardMaterial({map:K.mat.woodSide.map,color:0x805134});
 // Cross frame, hinged tapered arms and screw spindles
 box(chassis,R,0,.516,0,2.29,.49,1.25,.04);
 for(const s of sides){
  if(s<0){
   box(deck,R,.005,1.104,-.828,.69,.302,.056);
   box(deck,R,-.617,1.104,-.828,.556,.302,.056);
   label(deck,'deckLogo',-.613,1.106,-.858,.444,.126,-1);
   label(deck,'level',.161,1.105,-.859,.304,.244,-1);
   box(deck,S,-.094,1.135,-.871,.086,.092,.028);
   cyl(deck,zinc,-.094,1.135,-.893,.032,.022,'z');
   cyl(deck,W,-.094,1.135,-.909,.013,.01,'z')
  }
  box(chassis,R,0,.524,s*.66,2.25,.42,.09);
  for(const y of [.273,.761])box(chassis,R,0,y,0,2.32,.032,1.55);
  for(const t of sides){
   const x=t*2.25,z=s*2.25;
   const a=K.group(out,t*.936,0,s*.593);
   a.rotation.y=-Math.atan2(s*1.657,t*1.314);
   plate(a,R,[[-.13,.29],[.5,.29],[2.12,.46],[2.12,.644],[.55,.737],[-.13,.737]],0,.273,.006);
   cyl(a,R,0,.53,0,.165,.49);cyl(a,S,0,.53,0,.077,.56);
   for(const j of sides){
    box(a,W,1.94,.55,j*.139,.137,.108,.005);
    pin(a,.34,.49,j*.15,.056);
   }
   if(o.mats)for(let i=-2;i<=2;i++)box(out,wood,x,.082,z+i*.2,1,.164,.196);
   const padShape=K.rshape(.486,.476,.04);
   padShape.holes.push(rounded([[-.049,.182],[.049,.182],[.049,.211],[-.049,.211]],.014,new T.Path()));
   const pad=K.group(out,x,o.mats?.179:.015,z);
   pad.rotation.y=s>0?0:Math.PI;
   mesh(K.extrude(padShape,.03,{bevel:.002,curveSegments:4}),R,0,0,0,pad).rotation.x=Math.PI/2;
   box(pad,R,.224,.053,0,.013,.081,.196);
   box(pad,R,.208,.092,0,.044,.012,.196);
   for(const t of sides)plate(pad,R,[[.181,.017],[.219,.086],[.23,.017]],.097*t,.01);
   for(let k=0;k<4;k++){
    const gus=K.group(out,x,!o.mats?-.164:0,z);gus.rotation.y=k*Math.PI/2+.785;
    const shape=new T.Shape([new T.Vector2(0,.196),new T.Vector2(.307,.196),new T.Vector2(.072,.432),new T.Vector2(0,.432)]);
    const slot=new T.Path();slot.moveTo(.158,.274);slot.lineTo(.223,.207);slot.lineTo(.249,.207);slot.lineTo(.171,.291);slot.closePath();
    shape.holes.push(slot);mesh(K.extrude(shape,.016,{bevel:.002}),R,0,0,0,gus)
   }
   cyl(out,R,x,!o.mats?.146:.309,z,.074,.245);cyl(out,B,x,!o.mats?.489:.554,z,.041,!o.mats?.493:.322);
   // Thin annular threads meet the solid spindle, so omit buried caps.
   const thread=new T.CylinderGeometry(.043,.043,.003,12,1,true);
   for(let i=0;i<(!o.mats?29:8);i++)mesh(thread,S,x,(!o.mats?.271:.43)+i*.006,z,out);
   cyl(out,R,x,.554,z,.108,.217);cyl(out,S,x,.704,z,.071,.102,'y',6);
   cyl(out,C,x,.758,z,.012,.169,'x');
   cyl(out,G,x,!o.mats?.406:.449,z,.048,!o.mats?.109:.035);
   pipe(out,C,[[x-.072,.758,z],[x-.102,.706,z+s*.051],[x-.035,.682,z+s*.091],[x+.084,.726,z+s*.044],[x+.084,.758,z]],.006);
   const jack=K.group(out,x,.554,z);
   jack.rotation.y=Math.atan2(t,s);
   label(jack,'jack',0,-.032,.111,.147,.114);
   for(const j of sides){
    pin(jack,j*.092,.086,.066,.013,.021);
    box(jack,R,j*.088,.064,.051,.027,.075,.025)
   }
   box(a,R,1.94,.55,.144,.11,.097,.009);
   label(a,String(1+(s>0?2:0)+(t>0?1:0)),1.94,.55,.155,.064,.069);
   for(const y of [.279,.751]){
    cyl(a,R,0,y,0,.221,.026,'y',24);
    cyl(a,zinc,0,y+.024,0,.089,.011,'y',24);
    cyl(a,S,0,y+.046,0,.049,.037,'y',6)
   }
   beam(a,R,[.49,.742,0],[2.11,.648,0],.016,.298);
   beam(a,R,[.49,.282,0],[2.11,.454,0],.016,.298)
  }
 }
 for(const [y,r,h,m] of [[.77,.75,.04,S],[.829,.698,.046,B],[.893,.745,.087,G],[.936,.785,.04,R]])cyl(ring,m,0,y,0,r,h,'y',64);
 for(let i=0;i<48;i++){
  let x=Math.cos(i*Math.PI/24),z=Math.sin(i*Math.PI/24);
  cyl(ring,C,.724*x,.838,.724*z,.021,.037,'y',6);
  cyl(ring,C,.723*x,.794,.723*z,.019,.03,'y',6);
  cyl(ring,S,.751*x,.894,.751*z,.014,.025,Math.abs(x)>Math.abs(z)?'x':'z',6)
 }
 cyl(deck,R,0,1.105,0,.818,.33,'y',48);
 for(const s of sides){
  plate(deck,R,[[-2.42,.93],[.848,.93],[.903,1.07],[.811,1.274],[-2.42,1.274]],s*.646,.148,.009);
  for(const x of [-2.35,-1.37,-.91,-.44,.21,.8])box(deck,R,x,1.1,s*.728,.028,.33,.112);
  for(const y of [.947,1.265])box(deck,R,-.769,y,s*.546,3.332,.034,.548);
  const x=s*.44;
  cyl(deck,D,x,1.49,.43,.133,.46);
  for(let i=0;i<32;i++)box(deck,S,x+.135*Math.sin(i*.19635),1.466,.43+.135*Math.cos(i*.19635),.009,.313,.029).rotation.y=i*.19635;
  box(deck,S,x+.141,1.532,.43,.076,.132,.121);
  cyl(deck,G,x,1.659,.43,.15,.086,'y',32);
  cyl(deck,G,x,1.79,.43,.159,.224,'y',40);
  cyl(deck,G,x,1.906,.43,.152,.016,'y',40);
  cyl(deck,zinc,x,1.918,.43,.022,.011,'y',6);
  for(let i=0;i<4;i++){
   const cap=K.group(deck,x,1.699,.43);cap.rotation.y=i*Math.PI/2;
   pin(cap,0,0,.161,.009,.01)
  }
  label(deck,'data',x,1.497,.581,.097,.051);
  box(deck,B,x,1.78,.589,.058,.024,.006,.007);
  beam(deck,zinc,[s*.259,1.262,-.546],[s*.259,1.819,-.73],.052,.046);
  pin(deck,s*.259,1.804,-.699,.02,.066)
 }
 const tread=rounded([[-.73,-.36],[.73,-.36],[.73,.36],[-.73,.36]],.042);
 for(const s of sides){
  const x=s*.624;
  tread.holes.push(rounded([[x-.021,.182],[x+.021,.182],[x+.021,.312],[x-.021,.312]],.02,new T.Path()));
  const hole=new T.Path();hole.absarc(s*.44,0,.155,0,Math.PI*2);tread.holes.push(hole);
  for(const t of sides)cyl(deck,zinc,s*.676,1.314,.443+t*.284,.014,.024,'y',6)
 }
 const floorPlate=mesh(K.extrude(tread,.023,{bevel:.002,curveSegments:8}),G,0,1.293,.443,deck);floorPlate.rotation.x=Math.PI/2;
 const diamonds=[];
 for(let i=0;i<46;i++)for(let j=0;j<22;j++){
  const x=-.699+i*.031,z=.118+j*.031;
  if(Math.hypot(Math.abs(x)-.44,z-.443)<.174||Math.abs(Math.abs(x)-.624)<.039&&z>.6)continue;
  const u=(i+j)%2?.011:-.011;
  const path=[[x+u,z+.011],[x-.004,z+.004*Math.sign(u)],[x-u,z-.011],[x+.004,z-.004*Math.sign(u)]];
  for(let k=0;k<4;k++){
   const a=path[k],b=path[(k+1)%4];
   diamonds.push(a[0],1.306,a[1],x,1.312,z,b[0],1.306,b[1])
  }
 }
 const checkers=new T.BufferGeometry();
 checkers.setAttribute('position',new T.Float32BufferAttribute(diamonds,3));
 checkers.setAttribute('uv',new T.Float32BufferAttribute(new Float32Array(diamonds.length/3*2),2));
 checkers.computeVertexNormals();mesh(checkers,G,0,0,0,deck);
 box(ball,R,-1.92,1.2,0,1.074,.18,2.08,.025);
 if(!F)for(let i=0;i<16;i++){
  const y=1.42625+i*.2725, path=[[-1.878,-1.18],[-1.868,-1.079],[-1.736,-1.079],[-1.726,-1.18],[-1.44,-1.18],[-1.39,-1.12],[-1.39,-.42],[-1.57,-.39],[-1.57,.39],[-1.39,.42],[-1.39,1.12],[-1.44,1.18],[-1.726,1.18],[-1.736,1.079],[-1.868,1.079],[-1.878,1.18],[-2.12,1.18]];
  const arc=[1.18,.75,.259,-.259,-.75,-1.18].map(z=>[Math.abs(z)<.3?-2.4992:-Math.sqrt(6.25-z*z),z]);
  path.push(...arc,[-2.12,-1.18]);
  const slab=plate(ball,concrete,path,0,.247,.011);
  slab.rotation.x=Math.PI/2;slab.position.y=y;
  for(let j=1;j<=3;j++){
   const [x,z]=arc[j],[u,v]=arc[j+1],rear=K.group(ball,(x+u)/2,y,(z+v)/2);
   rear.rotation.y=Math.atan2(v-z,x-u);
   const first=rear.children.length;
   label(rear,'stencil',0,0,.0118,Math.hypot(x-u,z-v),.218);
   for(const face of rear.children.slice(first)){
    const uv=face.geometry.attributes.uv;
    for(let k=0;k<uv.count;k++)uv.setX(k,Math.min(1,Math.max(0,.5+(v+(z-v)*uv.getX(k))/1.106)))
   }
  }
  for(const s of sides){
   const end=K.group(ball,-1.82,y,s*1.192);
   end.rotation.y=s<0?Math.PI:0;
   label(end,'cast',-.197*s,.014,.002,.184,.13);
   const pocket=K.group(end,.018*s,-.058,0);
   box(pocket,blackSteel,0,0,-.101,.13,.135,.005);
   box(pocket,concrete,0,.123,-.056,.139,.121,.11);
   box(pocket,G,0,.059,-.053,.128,.007,.096);
   cyl(pocket,zinc,0,-.004,-.046,.019,.124,'y',10);
   const grip=K.group(end,.245*s,.046,0);
   if(o.ballastLoops==='red'){
    box(grip,red,0,0,0,.37,.056,.016);
    beam(grip,red,[-.165,0,.115],[.165,0,.115],.012);
    for(const t of sides){
     cyl(grip,G,t*.15,0,.013,.014,.018,'z',6);
     for(const v of sides)beam(grip,red,[t*.165,0,.115],[t*.127,v*.026,.004],.01)
    }
   }else pipe(grip,G,[[-.129,.043,-.009],[-.129,.043,.088],[-.122,-.018,.096],[-.092,-.033,.096],[.092,-.033,.096],[.122,-.018,.096],[.129,.043,.088],[.129,.043,-.009]],.009);

















  }
 }
 for(let i=0;i<3;i++)pipe(deck,B,[[F?-.475:-.932,1.484,-.964],[-1.006,1.198,-.968],[-1.223,.876-i*.045,-.982],[-1.675,.829-i*.049,-.987],[-1.86,1.083,-.984],[-1.821,1.244,-.984]],.013);
 for(const s of sides)for(const x of [-2.248,-1.742]){
  box(ball,R,x,1.127,s*1.066,.111,.378,.058,.032);
  for(const y of [.98,1.074,1.168,1.262])pin(ball,x,y,s*1.104,.024,.02)
 }
 for(const s of sides){
  box(ball,R,-1.52,1.114,s*1.018,.317,.284,.093);
  label(ball,'warning',-1.514,1.126,s*1.068,.125,.106,s)
 }
 box(chassis,R,-.266,.512,.729,.642,.342,.067);
 label(chassis,'level',-.387,.512,.766,.293,.223);
 box(chassis,S,-.117,.521,.797,.151,.218,.112,.015);
 cyl(chassis,B,-.117,.53,.865,.041,.05,'z');
 box(chassis,zinc,-.117,.531,.892,.018,.074,.025);
 pipe(chassis,B,[[-.117,.515,.871],[-.163,.363,.862],[-.697,.372,.851],[-.974,.81,.776]],.011);
 const cover=K.group(cab,-.23,1.813,-.93);
 const outline=[[-.81,-.473],[-.547,.485],[-.454,.57],[.66,.57],[.81,.43],[.81,-.447],[.68,-.57],[-.71,-.57]];
 const lid=K.group(cover,0,.563,.202),faceCover=K.group(lid,0,-.563,-.202);
 plate(faceCover,D,outline,.186,.036,.008);
 if(o.cabinetOpen){
  lid.rotation.x=-1.59;
  serviceBay()
 }else plate(cover,D,outline,-.018,.335,.024);
 function serviceBay(){
  const bay=K.group(cover,0,0,0),grey=lit(0xb3b2ac),orange=lit(0xff8908),ivory=lit(0xeeeadd);
  function lit(color){
   return new T.MeshStandardMaterial({color,emissive:color,emissiveIntensity:.36,roughness:.57})
  }
  const silver=lit(0xcacac4),charcoal=lit(0x43454a),green=lit(0x29ba69);
  function tag(str,x,y,z,w,h){
   box(bay,ivory,x,y,z,w,h,.003);
   label(bay,'unit-'+str,x,y,z+.002,w*.96,h*.96)
  };
  plate(bay,G,outline,-.173,.031,.008);
  outline.forEach(([x,y],i)=>{
   const [u,v]=outline[(i+1)%outline.length];
   beam(bay,D,[x,y,0],[u,v,0],.03,.361);
   beam(bay,G,[x,y,.181],[u,v,.181],.012)
  });
  for(const s of sides){
   const wall=s<0?-.548:.758,top=s<0?-.51:.679,joint=(top+wall)/2;
   box(bay,S,wall,.1,.032,.035,.045,.212);
   pin(bay,wall,.1,.143,.017,.024);
   box(bay,D,top,.57,.961,.061,.052,.046);
   beam(bay,B,[joint,.361,.58],[top,.57,.964],.013);
   beam(bay,C,[wall,.1,.141],[joint,.361,.58],.007)
  }
  const item=(m,x,y,w,h,z=.02,d=.23)=>box(bay,m,x,y,z,w,h,d);
  for(const [x,y,w,h] of [[.217,.529,1.015,.033],[-.058,.209,.031,.608],[.692,.081,.018,.223],[.14,-.252,1.26,.024],[.135,-.103,1.18,.039],[.323,.357,.837,.04],[.412,.157,.034,.446],[-.289,.205,.029,.635],[.642,.011,.216,.031]])item(grey,x,y,w,h);
  for(const [x,y,w,h,m] of [[.067,.141,.194,.299,D],[.21,.141,.061,.299,D],[.329,.115,.105,.206,ivory],[-.18,.092,.184,.278,G],[.6,.443,.105,.114,grey],[-.184,.447,.138,.114,orange],[.062,-.392,.067,.139,orange]]){
   item(m,x,y,w,h);
   item(W,x,y+h*.29,w*.66,h*.136,.14,.008);
   for(const t of sides)cyl(bay,C,x+t*w*.38,y-h*.392,.141,.005,.011,'z',6)
  }
  tag('POTAIN',-.174,.448,.148,.091,.019);
  tag('POTAIN',.062,-.39,.148,.056,.016);
  tag('Manitowoc',-.18,.159,.147,.141,.032);
  tag('Manitowoc',.329,.121,.148,.089,.019);
  item(charcoal,-.18,.036,.167,.108,.149,.021);
  item(B,-.164,.044,.087,.037,.162,.007);
  tag('JVe',-.164,.044,.167,.074,.026);
  for(let i=0;i<3;i++)cyl(bay,[K.mat.yellow,green,G][i],-.239,.069-i*.031,.164,.011,.012,'z',12);
  for(const x of [.131,.21,.329]){
   item(B,x,.194,.048,.071,.143,.012);
   cyl(bay,green,x,.192,.154,.013,.011,'z');
   for(let j=0;j<3;j++)pipe(bay,[B,R,K.mat.yellow][j],[[x+j*.012,-.012,.127],[x+j*.014,-.079,.131],[x+.043,-.103,.025]],.004)
  }
  for(const [x,y,n,step] of [[-.289,-.179,39,.024],[.465,.265,5,.043],[.466,.121,3,.037],[.181,-.327,17,.03],[-.024,.447,12,.026],[.352,.448,4,.045]]){
   for(let i=0;i<n;i++){
    const a=x+step*i;
    item(y>.4?charcoal:ivory,a,y,step*.91,.061,.044,.155);
    item(i%7?B:R,a,y,.015,.014,.128,.013);
    cyl(bay,S,a,y+.019,.129,.004,.013,'z',6);
    pipe(bay,[B,S,R][i%3],[[a,y-.023,.101],[a-.009,y-.052,.124],[a+.007,y-.069,.061]],.0024)
   }
  }
  for(const y of [.389,.222]){
   const fan=K.group(bay,.735,y,.115);fan.rotation.y=-.92;
   box(fan,charcoal,0,0,0,.151,.151,.034);
   cyl(fan,B,0,0,.021,.069,.015,'z',24);
   for(let i=1;i<5;i++)mesh(new T.TorusGeometry(.015*i,.0018,4,20),silver,0,0,.032,fan);
   for(const s of sides)for(const t of sides)cyl(fan,G,.063*s,.063*t,.022,.006,.014,'z',6);
   for(const a of [-.785,.785])box(fan,G,0,0,.035,.155,.004,.004).rotation.z=a
  }
  item(charcoal,.6,.444,.111,.078,.142,.018);
  tag('TRASFOTEC',.6,.447,.156,.116,.029);
  for(let i=0;i<8;i++){
   const x=.554+i*.013;
   item(ivory,x,.394,.014,.026,.151,.014);
   beam(bay,i%2?R:W,[x,.388,.157],[x-.031,.349,.111],.002)
  }
  for(const [x,str] of [[.131,'ATV320D15N4B'],[.21,'ATV320U40N4B']]){
   item(green,x,.215,.034,.012,.154,.005);
   tag(str,x,.111,.15,.058,.014);
   for(let k=0;k<4;k++)item(grey,x-.018+k*.012,.012,.007,.022,.147,.012)
  }
  for(let i=0;i<11;i++){
   const x=-.24+i*.026;
   item(i%2?charcoal:ivory,x,.299,.023,.062,.011,.105);
   pipe(bay,i%3?B:R,[[x,.266,.063],[x+.01,.245,.084],[x+.032,.227,.053]],.002)
  }
  for(let j=0;j<9;j++){
   const x=-.018+j*.011;
   pipe(bay,[B,R,ivory][j%3],[[x,.413,.12],[x-.006,.37,.121],[x-.01,.331,.118],[x-.009,.295,.077]],.0028);
   pipe(bay,j%2?B:ivory,[[.119+j*.018,.008,.148],[.101+j*.018,-.048,.131],[.126+j*.017,-.076,.084]],.003)
  }
  for(let j=0;j<6;j++){
   const y=-.295-j*.024;
   pipe(bay,blackSteel,[[-.479,y,.136],[-.398,y-.003,.123],[-.298,y+.019,.115],[-.236,y-.006,.076]],.006)
  }
  // DIN rail feet, wire duct fingers and the lower gland connections.
  for(const y of [.24,.096,-.177])item(silver,.552,y,.231,.019,.01,.042);
  for(let i=0;i<51;i++)item(charcoal,-.28+i*.019,.336,.004,.015,.133,.009);
  for(let j=0;j<8;j++){
   const x=-.262+j*.118;
   item(grey,x,-.179,.009,.081,.123,.022);
   item(orange,x+.028,-.16,.016,.009,.138,.007)
  }
  for(const x of [.145,.192,.239,.286,.333]){
   cyl(bay,S,x,-.445,.025,.01,.021,'z',10);
   cyl(bay,G,x,-.445,.04,.006,.012,'z',6)
  }
  pipe(bay,B,[[.062,-.45,.134],[.079,-.519,.127],[.132,-.53,.096],[.192,-.445,.055]],.004);
  pipe(bay,grey,[[.239,-.445,.048],[.253,-.489,.118],[.288,-.535,.122],[.342,-.534,.036]],.007);
  item(ivory,.498,-.053,.058,.091,.105,.071);
  for(let j=0;j<3;j++)item(orange,.479+j*.018,-.021,.012,.019,.143,.01);
  item(charcoal,.644,-.056,.083,.112,.093,.076);
  box(bay,charcoal,-.42,.119,-.004,.221,.767,.295);
  for(const y of [.267,-.052])label(bay,'setup',-.402,y,.149,y>0?.158:.244,y>0?.234:.175);
  for(let j=0;j<24;j++){
   const x=-.272+.039*j;
   pipe(bay,[blackSteel,S,R,K.mat.yellow][j%4],[[x,-.179,.132],[x+.006,-.214,.146],[x-.025,-.234,.114],[x-.04,-.245,.056]],.0027)
  }
  for(const s of sides){
   box(bay,S,-.211+s*.082,-.422,.108,.042,.115,.059);
   pipe(bay,B,[[-.213+s*.081,-.465,.14],[-.174,-.513,.133],[-.391,-.49,.121],[-.473,-.393,.109]],.01)
  }
  cyl(bay,R,-.263,-.431,.153,.022,.027,'z');
  cyl(bay,G,-.387,-.495,.156,.032,.219,'x');
  item(G,.364,-.405,.765,.247,-.067,.165);
  for(const x of [-.289,.412]){
   item(grey,x,.167,.033,.365,.121,.019);
   for(let i=0;i<19;i++)item(charcoal,x,i*.019,.021,.005,.132,.004)
  }
  item(B,.522,-.454,.282,.046,.023,.017);
  for(const y of [-.318,-.364,-.41]){
   item(S,-.521,y,.167,.04);
   for(const s of sides)pipe(bay,B,[[-.52+s*.071,y,.112],[-.522+s*.162,y+.014,.136],[-.53+s*.182,-.489,.038]],.012)
  }
  cyl(bay,B,-.177,-.379,0,.064,.201);
  const reservoir=lit(0xd2c9a9);reservoir.transparent=true;reservoir.opacity=.55;
  cyl(bay,reservoir,-.177,-.356,.018,.069,.118);
  cyl(bay,lit(0x95814e),-.177,-.377,.018,.064,.069);
  cyl(bay,blackSteel,-.177,-.296,.018,.074,.018);
  tag('Manitowoc',-.177,-.358,.094,.113,.029);
  for(let i=0;i<4;i++){
   const y=-.298-i*.041;
   item(silver,-.517,y,.064,.033,.143,.029);
   for(const t of sides)cyl(bay,S,-.517+t*.023,y,.162,.006,.011,'z',6);
   beam(bay,S,[-.52,y,.155],[-.622,y,.187],.005);
   cyl(bay,blackSteel,-.635,y,.19,.012,.046,'x',12)
  }
  tag('BREVINI',-.445,-.429,.151,.077,.018);
  for(let j=0;j<11;j++){
   const a=j*.47-.77;
   box(bay,B,-.553+.026*Math.cos(a),-.467+.026*Math.sin(a),.165,.006,.0015,.002).rotation.z=a
  }
  cyl(bay,S,-.553,-.467,.141,.037,.031,'z',24);
  cyl(bay,W,-.553,-.467,.159,.032,.009,'z',24);
  beam(bay,B,[-.553,-.467,.168],[-.54,-.45,.168],.002);
  box(bay,S,-.21,.535,.082,.503,.047,.143);
  for(let i=0;i<29;i++)item(D,-.438+.016*i,.535,.006,.037,.158,.009)
 }
 const mould=D.clone();mould.emissive.setHex(0x40464a);
 for(const s of sides){
  const rib=rounded([[s<0?-.79:-.594,.438*s],[-.262,.155*s],[.36,.155*s],[.79,.443*s],[.656,.574*s],[.314,.312*s],[-.205,.312*s],[s<0?-.669:-.472,.578*s]],.07);
  mesh(K.extrude(rib,.058,{bevel:.011,curveSegments:6}),mould,0,0,.226,faceCover);
  const edge=rib.getPoints(3);
  for(let i=1;i<edge.length;i++)beam(faceCover,D,[edge[i-1].x,edge[i-1].y,.249],[edge[i].x,edge[i].y,.249],.009,.014);
  cyl(faceCover,B,s*.403,-.283,.269,.039,.012,'z',24);
  cyl(faceCover,D,s*.403,-.283,.278,.031,.012,'z',24);
  cyl(faceCover,B,s*.403,-.283,.287,.014,.015,'z',16);
  box(faceCover,B,s*.403,-.283,.299,.046,.014,.014,.004);
  cyl(faceCover,S,s*.403,-.283,.309,.005,.005,'z',8)
 }
 cover.scale.y=.914;
 cover.rotation.y=Math.PI;
 cyl(faceCover,new T.MeshStandardMaterial({color:0xfcc943,emissive:0xad8625}),-.658,-.468,.279,.042,.012,'z');
 label(faceCover,'Hup',-.018,.45,.219,.47,.146);
 label(faceCover,'chrome',.02,.012,.217,.797,.19);
 cyl(cover,B,.53,.602,0,.072,.05);cyl(cover,new T.MeshStandardMaterial({color:0xeef3f6,emissive:0x9aabb6}),.53,.68,0,.049,.113);
 for(const y of [.636,.658,.68,.702,.724])cyl(cover,zinc,.53,y,0,.05,.003,'y',16);
 cyl(cover,G,.53,.739,0,.047,.007,'y',20);
 // All sections use the DJ100 end view. Local +Y runs along the tube.
 const H=low?24.76:28.04;
 function mastFacets(w,d){
  const x=w/2,z=d/2,a=x*.313/.538,b=z*.205/.574;
  return [[x,-b],[x,b],[a,z],[-a,z],[-x,b],[-x,-b],[-a,-z],[a,-z]]
 }
 function column(p,a,b,w,d,collar=false){
  const l=V(a).distanceTo(V(b)),g=K.group(p,...a);
  g.rotation.z=Math.atan2(a[0]-b[0],b[1]-a[1]);
  function shell(y,len,extra,wall){
   const path=rounded(mastFacets(w+extra,d+extra),.015);
   path.holes.push(rounded(mastFacets(w+extra-wall,d+extra-wall),.011,new T.Path()));
   const geo=new T.ExtrudeGeometry(path,{depth:len,curveSegments:2,bevelEnabled:false});
   geo.rotateX(-Math.PI/2);
   const {position:v,uv}=geo.attributes;
   for(let i=0;i<v.count;i++)uv.setXY(i,v.getX(i)+v.getZ(i),v.getY(i)*.8);
   mesh(geo,G,0,y,0,g)
  }
  shell(0,l,0,.032);
  for(const s of sides)cyl(g,G,w*.291-.05,l/2,s*d/2,.003,l,'y',6);
  if(collar){
   shell(l-.196,.196,.065,.067);
   shell(l-.035,.035,.105,.059);
   const v=mastFacets(w,d);
   v.forEach(([x,z],i)=>{
    const [u,t]=v[(i+1)%v.length];if(z===t)return;
    const pad=K.group(g,(x+u)/2,l-.063,(z+t)/2),len=i%2?.23:.145;
    pad.rotation.y=Math.atan2(t-z,x-u);
    box(pad,G,0,0,.034,len+.024,.154,.047,.009);
    box(pad,zinc,0,0,.062,len,.133,.032,.009);
    for(const s of sides){
     box(pad,G,s*(len/2+.008),0,.052,.019,.165,.061);
     cyl(pad,C,s*len*.31,0,.084,.015,.025,'z',6)
    }
   })
  }
  return g
 }
 // Enclosed hoist, folded about the same deck pin as the lower tube.
 const stainless=new T.MeshStandardMaterial({color:0xfffdf3,metalness:.32,roughness:.48,emissive:0x99978c});
 const foot=K.group(mast,1.068,1.223,F?-.307:0);
 const casing=K.group(foot,-1.068,-1.223,0);
 if(F)foot.rotation.z=-Math.PI/2+.042;
 for(const s of sides){
  const profile=[[.696,1.28],[.73,3.1],[.852,3.21],[.924,3.46],[1.04,3.318],[1.118,3.269],[1.19,3.296],[1.34,3.54],[1.519,3.02],[1.481,1.651],[1.18,1.147],[.84,1.149]];
  plate(casing,G,profile,s*.429,.019,.006);
  // Rolled cheek with a flared upper edge and pressed louvres.
  const shield=K.group(casing,1.102,1.973,s*.452);
  shield.rotation.y=s<0?Math.PI:0;
  const surface=(u,v)=>[((u-.5)*(.035+.497*v)+.126-.176*v)*s,1.008*v-.632,.079*Math.sin(Math.PI*u)*v+.058*(1-v)];
  const skin=new T.PlaneGeometry(1,1,16,1),pos=skin.attributes.position;
  for(let i=0;i<pos.count;i++)pos.setXYZ(i,...surface(s*pos.getX(i)+.5,pos.getY(i)+.5));
  skin.computeVertexNormals();mesh(skin,stainless,0,0,0,shield);
  for(let i=0;i<5;i++){
   const v=.61+i*.075;
   for(let k=0;k<4;k++){
    const edge=(j,dz)=>{const p=surface(.075+j*.117,v-j*.018);p[2]+=dz;return p};
    beam(shield,B,edge(k,.002),edge(k+1,.002),.016,.004);
    beam(shield,stainless,edge(k,.007).map((q,j)=>j===1?q+.011:q),edge(k+1,.007).map((q,j)=>j===1?q+.011:q),.009,.012)
   }
  }
  beam(casing,G,[1.298,1.572,s*.452],[1.464,2.413,s*.453],.055,.051);
  for(const y of [1.716,1.93,2.191]){
   const x=1.298+.197*(y-1.572);
   cyl(casing,zinc,x,y,s*.482,.019,.026,'z',6)
  }
  pipe(casing,B,[[1.396,1.93,s*.446],[1.453,2.226,s*.452],[1.49,2.269,s*.418],[1.494,2.272,s*.314]],.011);
  for(const y of [1.988,2.237])box(casing,zinc,1.433,y,s*.461,.058,.017,.025);
  cyl(casing,G,1.119,2.59,s*.451,.114,.026,'z',24);
  cyl(casing,S,1.119,2.59,s*.466,.058,.01,'z');
  for(const t of sides){
   for(const v of sides)cyl(casing,zinc,1.119+t*.074,2.59+v*.065,s*.471,.014,.014,'z',6);
   cyl(casing,G,1.119+t*.195,2.842,s*.445,.061,.019,'z')
  }
  for(const y of [1.89,2.155]){
   box(casing,G,1.46,y,s*.411,.125,.108,.083);
   cyl(casing,G,1.463,y,s*.45,.057,.126,'x');
   cyl(casing,S,1.53,y,s*.45,.031,.012,'x',16);
   cyl(casing,B,1.537,y,s*.45,.019,.006,'x',12)
  }
  const slot=K.group(casing,1.45,4.223,.289*s);
  slot.rotation.z=-.021;slot.rotateY(s>0?1.024:Math.PI-1.024);
  box(slot,S,0,0,.004,.188,1.575,.011,.093);
  box(slot,G,0,0,.011,.172,1.559,.008,.085)
 }
 for(const y of [1.171,1.732,2.744])for(const s of sides){
  if(y<1.3)beam(casing,G,[1.29,1.344,.406*s],[1.457,y,.397*s],.063,.056);
  const bracket=K.group(casing,1.457,y,.397*s);
  box(bracket,G,0,0,0,.086,.079,.094);
  cyl(bracket,S,0,0,s*.056,.018,.027,'z',6)
 }
  // Three horizontal keeper straps on the lower sleeve.
  for(const y of [3.94,4.63,5.32])for(const s of sides){
   const x=1.068+.021*(y-1.22);
   box(casing,G,x+.142,y,s*.426,.525,.128,.044);
   box(casing,S,x+.134,y,s*.451,.312,.039,.011);
   pin(casing,x+.385,y,s*.448,.037,.057)
  }
 const grille=K.group(casing,1.522,2.32,0);grille.rotation.y=Math.PI/2;
 for(const s of sides){
  cyl(grille,S,s*.306,-.508,.003,.012,.009,'z',8);
  box(grille,S,s*.373,.362,.002,.019,.063,.009,.009)
 }
 box(grille,G,0,0,-.066,.82,1.453,.125,.053);
 box(grille,stainless,0,.112,.009,.69,.665,.021,.017);
 for(const j of [-1,0,1]){
  const x=j*.174,n=j?18:22;
  for(let i=0;i<n;i++)
   box(grille,B,x,(j?-.156:-.194)+i*(j?.0178:.0179),.022,j?.16:.142,.01,.005).rotation.z=-j*Math.PI/6;
  box(grille,B,x,-.252,.001,.051,.012,.006);
  for(let i=-4;i<=4;i++)
   box(grille,B,x,-.43+i*.016,.003,2*Math.sqrt(.0049-.000256*i*i),.011,.006)
 }
 for(const x of [-.26,-.087,.087,.26]){
  cyl(grille,S,x,-.25,.006,.017,.012,'z');
  cyl(grille,G,x,-.25,.017,.012,.014,'z',6)
 }
 for(const x of [-.308,.308])for(const y of [-.202,.419])pin(grille,y>0?x*.75:x,y,.024,.011,.008);
 const crown=K.group(casing,1.528,3.132,0);crown.rotation.y=Math.PI/2;
 const arch=[[-.401,-.101],[-.354,.058],[-.217,.082],[-.122,.23],[-.081,.302],[0,.327],[.081,.302],[.122,.23],[.217,.082],[.354,.058],[.401,-.101]];
 mesh(K.extrude(rounded(arch,.064),.021,{bevel:.004}),G,0,0,0,crown);
 pipe(crown,G,arch.map(([x,y])=>[x,y,.012]),.006);
 for(const [y,x] of [[3.63,1.527],[2.912,1.539]]){
  cyl(casing,G,x,y,0,.116,.014,'x',28);
  mesh(new T.TorusGeometry(.112,.009,5,28),G,x+.007,y,0,casing).rotation.y=Math.PI/2


 }
 const drive=K.group(casing,1.078,2.728,-.546);
 box(drive,S,0,0,0,.269,.307,.201,.035);
 for(const [x,z,r] of [[.04,-.115,.073],[.04,-.144,.056],[.04,-.175,.041],[-.069,-.113,.042]])cyl(drive,z<-.15?zinc:S,x,0,z,r,.039,'z',24);
 box(drive,B,.04,0,-.196,.012,.066,.005).rotation.z=.28;
 for(let k=0;k<6;k++)pin(drive,.112*Math.sin(k*1.047),.121*Math.cos(k*1.047),-.108,.012,.012);
 box(drive,zinc,-.176,.165,.018,.117,.175,.139,.012);
 cyl(drive,S,0,.342,0,.089,.371,'y',24);
 for(let i=0;i<24;i++)box(drive,S,.092*Math.sin(i*.262),.315,.092*Math.cos(i*.262),.006,.21,.02).rotation.y=i*.262;
 for(const [y,r,h] of [[.173,.112,.039],[.215,.099,.019],[.48,.103,.136],[.554,.105,.017]])cyl(drive,S,0,y,0,r,h,'y',24);
 box(drive,S,0,.343,-.114,.109,.144,.082,.009);
 for(const y of [.318,.362])pipe(drive,B,[[.038,y,-.13],[.16,y-.03,-.124],[.202,.141,-.09],[.116,.05,-.061]],.009);
 label(casing,'data',1.083,2.489,-.449,.286,.071,-1);
 const stepSteel=G.clone();stepSteel.emissive.setHex(0x515251);stepSteel.roughness=.53;
 const earth=K.group(casing,1.032,4.576,-.575);
 for(let j=0;j<5;j++)mesh(new T.TorusGeometry(.116+j*.004,.005,5,22),j%2?K.mat.yellow:K.paint('#35884c'),0,0,-.009*j,earth);
 box(earth,G,0,.12,.005,.036,.057,.137);
 pin(earth,0,.12,-.069,.013,.026);
 pipe(earth,K.mat.yellow,[[.1,-.05,0],[.122,-.123,-.019],[.069,-.172,-.039]],.006);
 label(casing,'access',1.093,4.305,-.431,.116,.116,-1);
 label(casing,'chart',1.126,3.804,-.438,.36,.219,-1);
 if(!F){
  column(mast,[1.068,1.22,0],[1.224,8.63,0],.8,.85,true);
  column(mast,[1.46,8.58,0],[1.769,20.91,0],.7,.75,true);
  // Carry the hidden telescope down inside the sleeve.
  const strokeX=low?.399:.311;
  column(inner,[1.938-strokeX,H-Math.sqrt(13.038**2-strokeX**2),0],[1.938,H,0],.538,.574);
  for(const s of sides){
   plate(deck,R,[[.47,1.21],[.765,1.55],[1.16,1.42],[1.227,1.317],[1.259,1.228],[1.241,1.138],[1.193,1.079],[1.108,1.041],[.67,.99]],s*.41,.072,.01);
   cyl(deck,zinc,1.068,1.223,s*.478,.111,.073,'z',32);
   cyl(deck,zinc,1.068,1.223,s*.526,.079,.037,'z',24);
   cyl(deck,B,1.068,1.223,s*.545,.024,.008,'z');
   cyl(deck,C,1.068,1.223,s*.55,.012,.011,'z',6);
   for(const t of sides)cyl(deck,zinc,1.068,1.223+t*.113,s*.475,.017,.024,'y',6);
   clip(deck,1.068,1.223,s*.548,s,.055);
   cyl(deck,zinc,1.068,1.223,s*.556,.009,.008,'z',6);
   label(deck,'instruction',.802,1.248,s*.46,.053,.089,s);
   beam(deck,R,[.59,1.284,s*.431],[.781,1.529,s*.431],.006);
   for(const y of [8.16,9.01]){
    beam(mast,R,[.48,8.89,s*.443],[1.612,y,s*.443],.159,.071);
    beam(mast,S,[.71,8.89+(y-8.89)*.203,s*.481],[1.39,8.89+(y-8.89)*.804,s*.481],.048,.009);
    pin(mast,1.612,y,s*.495,.097);
    pin(mast,.48,8.89,s*.49,.087)
   }
   plate(mast,G,[[.44,9.99],[1.328,10.67],[1.358,9.913]],s*.285,.063);
   beam(ties,R,[-1.304,1.655,s*.289],[.51,10.032,s*.289],.153,.115);
   pin(mast,.522,10.032,s*.338);
   beam(ties,R,[-1.36,1.29,s*.315],[-1.304,1.655,s*.289],.13,.094);
   for(const y of [11.3,12.07,16.14,19.86]){
    const x=y<8?1.068+.021*(y-1.22):1.46+.025*(y-8.58),z=s*(y<8?.425:.375);
    const step=K.group(mast,x,y,z);step.rotation.y=s<0?Math.PI:0;
    box(step,stepSteel,0,0,.101,.401,.022,.217);
    for(const t of sides){
     plate(step,stepSteel,[[t*.194,.015],[t*.194,-.154],[t*.081,-.034],[t*.081,.015]],.024,.047);
     const ear=K.group(step,t*.191,0,0);ear.rotation.y=-Math.PI/2;
     const tab=rounded([[-.011,-.016],[.222,-.016],[.222,.061],[.178,.061],[.021,.107]],.015);
     const eye=new T.Path();eye.absarc(.185,.024,.016,0,Math.PI*2);tab.holes.push(eye);
     mesh(K.extrude(tab,.016,{bevel:0,curveSegments:5}),stepSteel,0,0,0,ear);
     pin(step,t*.145,-.057,.052,.019,.019)
    }
    box(step,G,0,.024,.208,.398,.054,.017)
   }
   plate(mast,G,[[.43,4.58],[.527,4.426],[.886,4.318],[.93,4.845],[.58,4.68]],s*.122,.041,.008);
   pin(mast,.53,4.55,s*.159,.076,.058);
   plate(mast,R,[[.408,8.53],[.431,8.97],[.674,8.89],[.559,8.49]],s*.103,.052,.009);
   pin(mast,.49,8.56,s*.151,.066);
   if(s>0)cyl(mast,R,.48,8.89,0,.091,.896,'z');
   pipe(mast,B,[[.503,4.77,s*.091],[.692,4.56,s*.198],[.773,4.07,s*.128],[.74,2.18,s*.158]],.012)
  }
  const ram=o.color==='yellow'?R:K.paint('#c9cbc8');
  const barrel=K.group(mast,.53,4.55,0);
  barrel.rotation.z=-.013;
  cyl(barrel,ram,0,1.15,0,.115,2.1,'y',32);
  for(const y of [.13,.21,2.126,2.19])cyl(barrel,S,0,y,0,.12,.031,'y',24);
  beam(mast,C,[.558,6.74,0],[.49,8.56,0],.05);
  cyl(mast,ram,.53,4.55,0,.091,.221,'z');
  cyl(mast,S,.49,8.56,0,.08,.192,'z')
 }

  if(!F){
  // Erection arm and return line (official side cutout and bb018)
  for(const s of sides){
   const z=.221*s;
   plate(mast,G,[[.893,12.993],[1.141,12.76],[1.4,13.373],[.89,13.219]],z,.034);
   beam(mast,R,[1.012,13.123,z],[.089,14.773,z],.053,.044);
   beam(mast,R,[1.273,13.287,z],[.089,14.773,z],.036,.032);
   plate(mast,R,[[-.492,14.783],[-.34,14.88],[.149,15.113],[.215,15.085],[.124,14.958],[.12,14.859],[.173,14.747],[.063,14.687],[-.124,14.808],[-.263,14.795],[-.396,14.687],[-.366,14.792]],z,.043,.006);
   pin(mast,1.012,13.123,z,.056,.097);
   pin(mast,.095,14.788,z,.046,.104);
   beam(rope,S,[-.397,14.817,z],[1.308,14.139,z],.013);
   plate(mast,G,[[1.146,14.036],[1.426,13.941],[1.426,14.315],[1.157,14.25]],z,.049);
   pin(mast,1.225,14.145,z,.066,.091);
   beam(mast,G,[.92,13.035,z],[1.423,12.978,z],.09,.064);
   beam(mast,G,[1.148,9.936,s*.285],[1.279,10.529,s*.285],.067,.085);
   box(mast,G,1.403,12.255,s*.391,.397,.142,.052);
   pin(mast,1.422,12.255,s*.426,.057,.074);
   cyl(mast,blackSteel,1.642,12.261,s*.424,.072,.063,'z');
   pin(mast,1.642,12.261,s*.472,.024,.036);
   beam(mast,R,[1.531,8.167,s*.424],[1.581,8.172,s*.486],.079,.047);
   for(const k of [.11,.27,.41,.86]){
    const x=-1.304+1.814*k,y=1.655+8.377*k;
    const lug=K.group(ties,x-.085,y,s*.306);
    box(lug,R,0,0,0,.083,.067,.021);
    cyl(lug,S,-.022,0,0,.014,.034,'z',8)
   }
   pin(mast,-.409,14.823,z,.074,.091);
   for(const y of [8.155,8.995]){
    beam(mast,G,[1.018,8.61,.327*s],[1.623,y,.327*s],.228,.109);
    pin(mast,1.553,y,.39*s,.124,.092)
   }
   if(s<0){
    beam(mast,S,[.509,4.742,-.114],[.533,6.633,-.114],.009);
    for(const y of [4.753,5.589,6.626])box(mast,zinc,.526,y,-.112,.086,.019,.022)
   }
   for(let j=0;j<6;j++){
    const t=.49+.064*j;
    box(ties,R,-1.304+1.814*t,1.655+8.377*t,s*.373,.066,.088,.057);
    cyl(ties,S,-1.304+1.814*t,1.655+8.377*t,s*.407,.018,.018,'z',6)
   }
  }
  // Motor-side wire guide. Each change of direction is carried by a cheek and axle.
  const guide=[[1.372,3.017,-.451],[1.624,8.516,-.475],[1.66,9.014,-.477],[1.714,12.263,-.424],[1.529,13.114,-.401]];
  for(let j=1;j<guide.length;j++)beam(mast,B,guide[j-1],guide[j],.008);
  for(const [x,y,z] of guide){
   box(mast,G,x-.093,y,z+.059,.244,.088,.087);
   cyl(mast,blackSteel,x-.044,y,z,.044,.033,'z',24);
   pin(mast,x-.044,y,z-.029,.021,.028)
  }
  cyl(mast,S,.089,14.794,0,.083,.459,'z');
  beam(mast,G,[.113,14.734,0],[.113,14.308,0],.038);
  cyl(mast,G,.113,14.294,0,.088,.025);
  for(const k of [.11,.33,.61,.84]){
   const x=-1.304+k*1.814,y=1.655+8.377*k;
   cyl(ties,G,x,y,0,.039,.702,'z');
   for(const s of sides)pin(ties,x,y,s*.36,.049)
  }
 }
 const bevelWall=K.group(cover,-.68,0,0);bevelWall.rotation.z=-.268;
 const sidepanel=K.group(bevelWall);sidepanel.rotation.y=-Math.PI/2;
 box(sidepanel,D,0,0,.018,.331,.908,.069,.034);
 label(sidepanel,'loads',0,.105,.058,.285,.535);
 label(sidepanel,'patent',0,-.22,.058,.209,.08);
 cyl(sidepanel,D,.105,.212,.059,.073,.006,'z',32);
 cyl(sidepanel,B,.105,.212,.067,.02,.058,'z');
 box(sidepanel,B,.105,.192,.095,.015,.048,.012);
 for(const s of sides)cyl(sidepanel,s>0?R:K.mat.yellow,.047*s,-.324,.051,.029,.037,'z');
 if(o.remote){
  const handset=part('remote'),yellow=K.paint('#e9ae26');
  handset.position.set(.018,1.267,-1.324);handset.rotation.y=Math.PI;
  box(handset,B,0,0,0,.308,.106,.164,.026);
  box(handset,yellow,0,.054,0,.302,.008,.157,.02);
  for(const s of sides){
   pipe(handset,B,[[0,.074,-.117],[.101*s,.073,-.136],[.174*s,.071,-.041],[.156*s,.077,.087],[.04*s,.078,.091],[0,.078,.09]],.009);
   cyl(handset,B,s*.099,.061,0,.038,.013);
   for(let i=0;i<4;i++)cyl(handset,B,s*.099,.069+i*.006,0,.028-i*.004,.008);
   cyl(handset,D,s*.099,.105,0,.012,.041);
   cyl(handset,B,s*.099,.128,0,.017,.027);
   cyl(handset,S,s*.023,.08,.051,.006,.041)
  }
  cyl(handset,R,0,.079,.001,.023,.029);
  const push=K.group(handset,0,.095,.001);push.rotation.x=-Math.PI/2;label(push,'PUSH',0,0,0,.033,.012);
  for(const s of sides)cyl(handset,S,s*.023,.066,.051,.012,.014);
  const display=K.group(handset,0,.108,-.068);display.rotation.x=-.97;
  box(display,B,0,0,0,.133,.149,.042,.014);box(display,yellow,0,0,.022,.124,.138,.006,.011);
  label(display,'screen',0,0,.029,.087,.071);
  box(cab,G,.018,1.202,-1.209,.196,.018,.325)
 }
 // Warren trusses. Bottom rail angle, cross ties and alternating plan diagonals
 function truss(g,len,h0,h1,n,root,tip){
  // The last heel bays reduce in depth. The folding cylinders replace the
  // top chord across the two hinges. Local coordinates follow the rail.
  const middle=!root&&(!tip||L===27.4&&!F), saddle=len-1.84, entry=middle?2.26:0,
   topEnd=root?10.47:middle?saddle:len-.553,
   h=x=>root?h0-.247*Math.max(0,x-6.08)/(topEnd-6.08):h0+(h1-h0)*x/topEnd;
  if(root){
   beam(g,J,[0,h0,0],[6.08,h0,0],.037);
   beam(g,J,[6.08,h0,0],[topEnd,h(topEnd),0],.037)
  }else beam(g,J,[entry,h(entry),0],[topEnd,h1,0],.033);
  if(middle){
   for(const s of sides){
    const z=s*.076;
    beam(g,S,[0,0,s*.33],[entry,h(entry),z],.042,.035);
    beam(g,J,[1.04,0,s*.33],[1.35,h(entry)*1.35/entry,s*.179],.017);
    beam(g,J,[1.35,h(entry)*1.35/entry,s*.179],[1.96,0,s*.33],.017);
    plate(g,G,[[entry-.158,h(entry)+.076],[entry+.073,h(entry)+.099],[entry+.134,h(entry)-.04],[entry-.09,h(entry)-.098]],z,.034)
   }
  }
  if(root||middle){
   const end=root?len+bridgeSocket.x:tip?len-.553:len,
    y=h(topEnd),dy=(root?bridgeSocket.y:h1)-y,
    at=(t,z=0)=>[topEnd+t*(end-topEnd),y+t*dy,z];
   const barrelEnd=(root?1.77:.942)/Math.hypot(end-topEnd,dy);
   beam(g,S,at(0),at(barrelEnd),.106,.116);
   beam(g,C,at(barrelEnd),at(1),.024);
   beam(g,G,at(barrelEnd-.016),at(barrelEnd+.016),.119,.129);
   for(const s of sides){
    const z=s*.076;
    plate(g,G,[[topEnd-.19,y-.04],[topEnd-.07,y+.105],[topEnd+.106,y+.092],[topEnd+.174,y-.035],[topEnd+.018,y-.104]],z,.028);
    beam(g,S,at(0,z),[topEnd+(root?2.15:.99),.31,z],.064,.038);
    const u=topEnd+(root?2.15:.99);
    beam(g,J,[u,.31,z],[len,0,.33*s],.023);
    if(!root)beam(g,J,[u,.31,z],[u-.98,0,.33*s],.019);
    if(root){
     const peak=[u-1.05,.31+(y-.31)*1.05/2.15,z],toe=[u-1.70,0,s*.33];
     beam(g,J,peak,[u-.72,0,s*.33],.019);
     beam(g,S,V(toe).lerp(V(peak),.5).toArray(),[u,.31,z],.036,.025);
     beam(g,J,toe,peak,.019)
    }else{
     beam(g,J,[topEnd+.38,0,s*.33],[u,.31,z],.019);
     beam(g,J,[u,.31,z],[end,h1,z],.025)
    }
    pin(g,u,.31,z,.044,.06)
   }
   if(middle){
    for(const s of sides){
     beam(g,R,[topEnd-.29,y,s*.115],[topEnd,y,s*.115],.055,.027);
     cyl(g,C,topEnd-.115,y,s*.133,.024,.018,'z',6)
    }
   }
   if(!root){
    if(tip)pin(g,end,h1,0,.075,.219);
    for(const s of sides){
     const z=.107*s;
     beam(g,J,[end,h1,z],[len-.32,0,s*.33],.044,.035);
     if(tip)continue;
     plate(g,R,[[end-.133,h1-.112],[end-.073,h1+.152],[end+.039,h1+.183],[end+.105,h1+.11],[end+.057,h1-.097]],z,.032);
     pin(g,end,h1+.097,z,.049,.054)
    }
   }
  }
  for(const s of sides){
   box(g,J,len/2,0,s*.33,len,.079,.065);
   box(g,J,len/2,-.034,s*.33,len,.013,.102);
   for(let j=0;j<n;j++){
    const pitch=tip&&n===11?pieces[1].len/12:len/n,x=j*pitch,b=j===n-1?len:(j+1)*pitch,m=Math.min(topEnd,(x+b)/2);
    if((root||middle)&&x<topEnd&&b>entry){
     const w=root?.024:.017,peak=Math.min((x+b)/2,topEnd);
     beam(g,J,[middle&&x<entry?1.96:x,0,s*.33],[peak,h(peak),0],w);
     beam(g,J,[peak,h(peak),0],[b,0,s*.33],w)
    }else if(!middle&&!root){
     beam(g,J,[x,h(x),0],[m,0,s*.33],.017);
     if(b<=topEnd)beam(g,J,[m,0,s*.33],[b,h(b),0],.017)
    }
    if(j%2===0)box(g,J,x,.044,s*.33,.112,.041,.085);
    if(s>0){
     if(j)beam(g,J,[x,0,-.33],[x,0,.33],.018);
     if(!tip||j<n-1)beam(g,J,[x,.01,.33*(j%2?1:-1)],[b,.01,.33*(j%2?-1:1)],.017)
    }
   }
   if(root){
    for(let j=1;j<=4;j++){
     const x=j*len/(2*n);
     beam(g,J,[x,0,s*.33],[x,h(x),0],.071,.056)
    }
    const sign=K.group(g,3.74,.413,s*.253);
    sign.rotation.x=-s*.312;
    plate(sign,W,[[-1.531,.27],[1.314,.27],[1.535,-.264],[-1.315,-.264]],0,.018);
    for(const u of sides)for(const v of sides)cyl(sign,S,u*1.25,v*.208,0,.014,.024,'z',6);
    label(sign,'logo',0,0,s*.012,2.41,.442,s)
   }
   for(const x of [0,len]){
    if(tip&&!root&&x===0&&(F||L!==27.4))continue;
    const mat=root&&x===0?J:R;
    if(!x&&root||x&&!root&&!middle)beam(g,mat,[x,0,s*.33],[x?topEnd:0,x?h1:h0,0],.071,.056);
    beam(g,mat,[x,0,s*.33],[x,0,0],.071,.071);
    cyl(g,mat,x,0,s*.369,.045,.03,'z');
    if(!(root&&x===0)){
     const u=x===0?1:-1;
     const cheek=new T.Shape([ [0,0],[.391,0],[.09,.176],[.023,.237] ].map(([a,b])=>new T.Vector2(x+u*a,b)));
     const bore=new T.Path();bore.absarc(x+.118*u,.079,.039,0,2*Math.PI);cheek.holes.push(bore);
     mesh(K.extrude(cheek,.023,{bevel:tip&&x?0:.002,bevelSegments:1,curveSegments:5}),R,0,0,s*.373,g);
     pin(g,x+.042*u,.064,s*.384,.033,.044);

    }
   }
  }
  for(const x of [entry,topEnd])pin(g,x,h(x),0,x&&!tip?.066:.075,.283);
  if(tip){
   for(const s of sides){
    plate(g,R,[[len-.41,0],[len+.127,-.021],[len+.146,.101],[len-.553,h1-.028]],.11*s,.026);
    pin(g,len,.091,.137*s,.054);
    box(g,R,len-.032,.128,s*.327,.23,.067,.087);
    cyl(g,B,len-.154,.128,s*.327,.049,.049,'x',16);
    cyl(g,nylon,len-.196,.156,s*.182,.05,.244,'z',24);
    box(g,J,len-.263,.135,s*.251,.089,.046,.078);
    pipe(g,B,[[len-.248,.128,s*.233],[len-.287,.15,s*.168],[len-.335,.11,s*.125],[len-.53,.086,s*.144]],.007)
   }
   cyl(g,S,len,.095,0,.098,.176,'z')
  }
 }
 // One rail template. A change of elevation rotates every node about the mast pin.
 const index=[27.4,36,40].indexOf(L),start=.31,pivotX=1.938,
 tip=L===27.4?28.6:L+.49,
 // The two pins of the articulated bridge are distinct grid stations.
 cuts=[[start,13.56,13,1.024,1.024],[15.44,28.6,12,.648,.544],[28.6,F?40.49:tip,!F&&L===36?7:11,.544,.451]],
 rise=x=>.0628*(x-pivotX)+.037*Math.max(0,x-15.44)+.01*Math.max(0,x-28.6),
 highStops={0:[28.8,29.8,30],10:[31.6,32.8,33.7],20:[35.9,38.4,40]},
 target=A===30?null:low?[24.9,25.4,25.6][index]+highStops[A][index]-highStops[0][index]:highStops[A][index],
 published={0:[27.4,36,40],10:[27.2,35.4,39.2],20:[26.2,33.8,37.5]};
 const pieces=cuts.map(([x,b,n,h,k],i)=>({
  x,b,n,h,k,len:Math.hypot(b-x,rise(b)-rise(x)),root:i===0,tip:i===2||(!F&&i===1&&L===27.4)
 }));
 function lattice(g,j){
  const {len,h,k,n,root,tip}=pieces[j];
  truss(g,len,h,k,n,root,tip)
 }
 let tilt=A===30?24*rad:low?-.0178:0;
 function rail(x,h=0){
  const c=Math.cos(tilt),s=Math.sin(tilt),u=x-pivotX,v=rise(x)+h;
  return [pivotX+c*u-s*v,H+s*u+c*v]
 }
 function station(x){
  let a=start,b=tip+2;
  for(let i=0;i<35;i++){const u=(a+b)/2;if(rail(u)[0]<x)a=u;else b=u}
  return (a+b)/2
 }
 const end=A===30?rail(L)[0]:published[A][index];
 if(A===10||A===20){
  let a=-.06,b=.4;
  for(let i=0;i<32;i++){
   tilt=(a+b)/2;
   if(rail(station(end))[1]<target+1.32)a=tilt;else b=tilt
  }
 }
 const theta=tilt+Math.atan(.0628),stop=target??(rail(L)[1]-1.32);
 // Common pinned bridge and kingpost. In transport the bridge stands
 // against the end frames and the post lies back along the lattice.
 const spanX=1.88*Math.hypot(1,.0628),post=1.04,
  bridge=F?K.group(jib,pieces[0].len-3.581,1.197,.629):K.group(jib,...rail(13.56),0);
 bridge.rotation.z=F?115*rad:theta;
 const bridgePoint=x=>new T.Vector3(x,.65,0).applyQuaternion(bridge.quaternion).add(bridge.position),
  bridgeSocket=F?bridgePoint(post-.23).sub(bridge.position):new T.Vector3(post-.23,.65,0),
  footXY=bridgePoint(post).toArray().slice(0,2),
  postEye=rail(14.01,3.125),postLen=Math.hypot(.45*Math.hypot(1,.0628)+3.125*Math.sin(Math.atan(.0628))-post,3.125*Math.cos(Math.atan(.0628))-.65),
  postTop=F?[footXY[0]-Math.sqrt(postLen**2-.36**2),footXY[1]+.36]:postEye;
 // Ram rod eyes on through shafts between the side plates.
 for(const x of [post-.23,post+.23])cyl(bridge,S,x,.65,0,.048,.38,'z',10);
 const middlePoint=(x,h=.544)=>{
  const a=tilt+Math.atan(.0998),[u,v]=rail(15.44);
  return [u+x*Math.cos(a)-h*Math.sin(a),v+x*Math.sin(a)+h*Math.cos(a)]
 };
 const eyeH=.648-(.648-.544)*2.26/(pieces[1].len-1.84),
  midEye=F?[9.919-2.26,2.323+eyeH,.629]:[...middlePoint(2.26,eyeH),0],
  socket=bridgePoint(post+.23),gland=socket.clone().addScaledVector(V(midEye).sub(socket).normalize(),1.23);
 beam(jib,S,socket.toArray(),gland.toArray(),.106,.116);
 beam(jib,C,gland.toArray(),midEye,.025);
 for(const s of sides){
  const z=.33*s,web=s*.183;
  box(bridge,R,spanX/2,0,z,spanX,.079,.065);
  box(bridge,R,spanX/2,-.034,z,spanX,.013,.102);
  for(const x of [0,spanX]){
   const u=x?post+.23:post-.23;
   beam(bridge,R,[x,0,z],[u,.65,web],.053,.041);
   beam(bridge,R,[post+(x?.026:-.112),0,z],[u,.65,web],.043,.036);
   pin(bridge,x,0,s*.39,.061,.084);
   pin(bridge,u,.65,s*.216,.052,.086)
  }
  plate(bridge,R,[[post-.322,.573],[post-.293,.732],[post+.237,.749],[post+.327,.676],[post+.272,.571]],web,.051);
  pin(bridge,post,.65,s*.239,.066,.073);
  clip(bridge,post,.65,s*.282,s,.034);
  beam(bridge,B,[0,.084,s*.144],[spanX,.084,s*.144],.009);
  beam(bridge,S,[0,.19,s*.096],[spanX,.19,s*.096],.008);
  beam(ties,R,[...footXY,(F?.629:0)+web],[...postTop,(F?.629:0)+s*.115],.055,.047)
 }
 cyl(bridge,G,post,.65,0,.055,.46,'z');
 pin(ties,...postTop,F?.629:0,.072,.38);
 // Fold the two pendants into runs along opposite sides of the packed
 // heel. The visible splice sleeves sit over the pivots of adjacent bars.
 if(F)for(const s of sides)for(const x of [-1.52,1.11]){
  const z=.629+s*.441;
  beam(jib,G,[x,1.197,.629+s*.33],[x,1.197,z],.046,.046);
  beam(jib,G,[x,1.197,z],[x,1.86,z],.036,.037)
 }
 const heelTop=rail(start);
 heelTop[0]-=1.024*Math.sin(theta);heelTop[1]+=1.024*Math.cos(theta);
 const landing=middlePoint(pieces[1].len-1.84);
 for(const s of sides)for(const pt of [heelTop,landing]){
  const outer=pt===landing,breaks=outer?[0,.25,.5,.81,.839,1]:[0,.46,.73,.89,1],
   span=Math.hypot(postEye[0]-pt[0],postEye[1]-pt[1]);
  let parkedX=-1.52;
  for(let i=1;i<breaks.length;i++){
   const a=breaks[i-1],b=breaks[i],dx=(b-a)*span*(i%2?1:-1),
    z=F?.629+s*.441:s*.115,y=1.29+(outer?.29:0)+.053*i,
    at=k=>F?[parkedX+dx*(k-a)/(b-a),y,z]:[pt[0]+(postEye[0]-pt[0])*k,pt[1]+(postEye[1]-pt[1])*k,z];
   beam(ties,R,at(a),at(b),.032,.022);
   if(F&&b<1)beam(ties,R,at(b),[parkedX+dx,y+.053,z],.048,.029);
   if(b<1){
     beam(ties,R,at(b-.011),at(b+.011),.06,.04);
     pin(ties,...at(b),.031,.059)
   }
   parkedX+=dx
  }
 }
 if(!F){
  for(let j=0;j<(L===27.4?2:3);j++){
   const {x,b}=pieces[j],a0=rail(x),a1=rail(b),
    g=K.group(jib,...a0,0),len=Math.hypot(a1[0]-a0[0],a1[1]-a0[1]);
   g.rotation.z=Math.atan2(a1[1]-a0[1],a1[0]-a0[0]);
   lattice(g,j);
   for(const s of sides){
    beam(rope,B,[0,.084,s*.144],[len,.084,s*.144],.009);
    beam(rope,S,[0,.19,s*.096],[len,.19,s*.096],.008)
   }
   rope.children.slice(-4).forEach(t=>{t.position.applyQuaternion(g.quaternion).add(g.position);t.quaternion.premultiply(g.quaternion)})
  }
  const heel=rail(start),upper=heelTop;
  // Intersect the last pendant circle with the heel-link circle, rear solution.
  const links=low?7:8;
  const rear=i=>[-1.29-.17*Math.sin(Math.PI*(i<=4?i/8:.5+(i-4)/6)),
    i<=4?1.34+(14.935-1.34)*i/4:14.935+(25.25-14.935)*(i-4)/3];
  const [px,py]=rear(links-1),dx=heel[0]-px,dy=heel[1]-py,d=Math.hypot(dx,dy),
    radius=Math.hypot(px+1.29,H+.49-py),along=(radius**2+d*d-1.706**2)/(2*d),
    across=Math.sqrt(radius**2-along**2),
    knee=[px+(along*dx-across*dy)/d,py+(along*dy+across*dx)/d],
    // Fixed clevis inset clears the gland even at the illustrative 30 deg stop.
    eye=[heel[0]+.135*Math.cos(theta)-.59*Math.sin(theta),heel[1]+.135*Math.sin(theta)+.59*Math.cos(theta)],
    span=Math.hypot(eye[0]-knee[0],eye[1]-knee[1]),
    ram=t=>knee.map((v,i)=>v+(eye[i]-v)*t/span);
  if(!(span>.893))throw Error('Hup linkage outside travel '+span);
  box(head,G,1.922,H-.241,0,.585,.273,.568);
  for(const s of sides){
   const z=s*.302;
   plate(head,G,[[1.196,H-.161],[1.922,H-.176],[2.237,H+.119],[1.572,H+.658]],z,.047,.005);

   pin(head,pivotX,H,z,.103,.177);
   beam(head,G,[1.431,H-.277,z],[2.213,H+.774,z],.077,.057);
   beam(head,R,[...knee,z],[...heel,z],.082,.054);
   beam(head,C,[...ram(.893),z],[...eye,z],.044);
   beam(head,R,[...upper,z],[...eye,z],.107,.047);
   pin(head,...eye,z,.051,.118);
   beam(head,R,[...knee,z],[...ram(.893),z],.076);
   beam(head,S,[...ram(.848),z],[...ram(.893),z],.081);
   pin(head,...knee,z,.072,.13);
   clip(head,...knee,z+s*.111,s,.043);
   const q=i=>[...(i===links?knee:rear(i)),z];
   for(let j=0;j<links;j++){
    beam(ties,R,q(j),q(j+1),.064,.043);
    pin(ties,...q(j),.049,.081)
   }
   for(const y of [2.844,2.906]){
    const x=1.22+.659*(y-2.716)/(H+.593-2.716);
    box(rope,G,x,y,s*.239,.042,.023,.029);
    for(const t of sides)cyl(rope,S,x+t*.015,y,s*.257,.005,.009,'z',6)
   }
   beam(rope,B,[1.22,2.716,s*.239],[1.879,H+.593,s*.239],.011)
  }
  for(const s of sides){
   const z=s*.304;
   for(const t of sides){
    plate(ties,R,[[-1.429,1.281],[-1.394,1.708],[-1.303,1.796],[-1.196,1.681],[-.966,1.286]],z+t*.092,.032,.008);
    pin(ties,-1.304,1.655,z+t*.117,.054,.057);
    pin(ties,-1.29,1.34,z+t*.128,.042,.062)
   }
   beam(ties,R,[-1.36,1.667,z],[-.816,1.294,z],.063,.062);
   for(const y of [8.16,9.01]){
    const x=y<8.5?1.215:1.47;
    box(mast,G,x,y,s*(y<8.5?.421:.393),.47,.443,.047,.029);
    for(const t of sides){
     box(mast,S,x+.099*t,y-.102,s*(y<8.5?.451:.418),.064,.118,.01,.027);
     pin(mast,x+.17*t,y+.165,s*(y<8.5?.45:.418),.019,.018)
    }
   }
  }
  const heelFrame=K.group(head,...heel,0);heelFrame.rotation.z=theta;
  for(const s of sides){
   box(heelFrame,G,1.365,-.134,s*.353,.733,.112,.046,.052);
   for(const x of [1.061,1.67])pin(heelFrame,x,-.131,s*.386,.049);
   beam(heelFrame,G,[.051,0,s*.327],[.278,1.018,s*.041],.047,.044);
   beam(heelFrame,G,[.343,0,s*.327],[.218,1.018,s*.041],.04,.039);
   pin(heelFrame,.031,1.01,s*.053,.061,.06);
   for(const t of [.349,.795])pin(head,...ram(t),s*.302,.048,.111);
   pipe(head,B,[[1.682,H-.68,s*.401],[1.228,H+.116,s*.283],[1.473,H+.6,s*.211],[1.783,H+.828,s*.178]],.014)
  }
  cyl(heelFrame,zinc,0,1.024,0,.052,.785,'z',24);
  for(const s of sides){
   beam(heelFrame,G,[0,1.024,0],[.27,.1,.323*s],.055,.044);
   beam(heelFrame,R,[0,1.024,.302*s],[0,1.024,0],.082);
   pin(heelFrame,0,1.024,.387*s,.056,.035)
  }
  box(heelFrame,S,-.061,.292,0,.13,.046,.175);
  beam(heelFrame,G,[-.145,.421,0],[.19,.47,0],.061,.063);
  beam(heelFrame,S,[-.145,.421,0],[-.061,.292,0],.038,.053);
  box(heelFrame,R,-.161,.433,0,.208,.155,.197,.023).rotation.z=.44;
  cyl(heelFrame,G,1.92,.231,0,.161,.364,'z');
  for(const s of sides){
   pipe(rope,B,[[1.879,H+.593,s*.239],[1.753,H+.885,s*.172],[2.117,H+.71,s*.147],[2.462,H+.235,s*.144],[...rail(2.96).map((q,i)=>i?q+.084:q),s*.144]],.011);
   pipe(rope,S,[[...rail(tip-.49).map((q,i)=>i?q+.084:q),s*.144],[...rail(tip+.04).map((q,i)=>i?q+.11:q),s*.12],[...rail(tip-.02).map((q,i)=>i?q+.19:q),s*.096],[...rail(tip-.49).map((q,i)=>i?q+.19:q),s*.096]],.008);
  }
  for(const s of sides){
   const z=s*.347;
   plate(head,S,[[1.782,H-2.139],[1.981,H-2.146],[1.981,H-1.918],[1.748,H-1.989]],.296*s,.034);
   pin(head,1.869,H-2.017,.319*s,.031,.032);
   plate(head,G,[[1.574,H-.18],[1.6,H-.858],[1.82,H-.95],[2.124,H-.36]],z,.043,.009);
   cyl(head,blackSteel,1.682,H-.68,s*.401,.142,.071,'z',32);
   for(const i of [-1,1])cyl(head,S,1.682,H-.68,s*.401+i*.035,.149,.012,'z',24);
   pin(head,1.682,H-.68,s*.449,.058,.057);
   clip(head,1.682,H-.68,s*.487,s,.037);
   for(const [x,y] of [[1.578,H-.536],[1.831,H-.735]]){
    beam(head,G,[x,y,s*.353],[x,y,s*.462],.012);
    cyl(head,S,x,y,s*.469,.016,.014,'z',6)
   }
   pipe(rope,B,[[1.869,H-2.017,s*.319],[1.54,H-.68,s*.396],[1.612,H-.547,s*.396],[1.803,H-.534,s*.385],[2.26,H+.321,s*.159]],.009);
   const lug=K.group(head,...knee,s*.302);
   lug.rotation.z=Math.atan2(heel[1]-knee[1],heel[0]-knee[0])+.355;
   for(const dz of [-.06,.06])
    plate(lug,R,[[-.083,-.004],[-.019,.103],[.308,.106],[.165,-.113],[-.036,-.197]],dz,.023,.005);
   pin(lug,0,0,0,.057,.197)
  }

  cyl(head,S,1.751,H+.72,0,.157,.36,'z');
  cyl(head,G,2.292,H+.33,0,.179,.492,'z');
 }

  // Running gear, paired lower sheaves and swivel
 for(const s of sides){
  for(const t of sides){
   cyl(car,S,t*.33,.061,s*.265,.089,.061,'z',24);
   cyl(car,C,t*.33,.061,s*.228,.099,.012,'z',24);
   pin(car,t*.33,.061,s*.211,.051);
   beam(car,R,[t*.33,.061,s*.213],[t*.165,-.149,s*.213],.074,.04)
  }
  for(const t of sides){
   beam(car,R,[.32*t,.082,s*.402],[0,-.19,s*.402],.037,.036);
   beam(car,R,[.361*t,-.134,s*.182],[.14*t,-.197,s*.182],.086,.032);
   pin(car,.328*t,-.135,s*.187,.038);
   pin(car,.215*t,-.172,s*.192,.021);
   cyl(car,B,.43*t,.079,.403*s,.025,.074,'x');
  }
  box(car,G,-.394,-.109,s*.361,.061,.069,.062,.008);
  for(const x of [-.41,-.379])cyl(car,G,x,-.122,s*.395,.005,.008,'z',6);
  cyl(car,B,-.419,-.059,s*.364,.016,.081,'z');
  beam(car,S,[-.416,-.094,s*.36],[-.458,-.035,s*.36],.007);
  pipe(car,B,[[-.377,-.13,s*.347],[-.27,-.152,s*.221],[-.172,-.197,s*.204],[0,-.18,s*.212]],.007);
  box(car,R,0,.082,s*.403,.867,.041,.039);
  pin(car,0,-.19,.404*s,.034);
  box(car,R,0,-.135,s*.336,.865,.117,.053,.026);
  for(const x of [-.331,.331]){
   box(car,R,x,-.132,0,.085,.085,.739);
   pin(car,x,-.139,s*.372,.033);
   clip(car,x,-.139,s*.41,s,.023);
   for(const t of sides){
    const z=s*(.061+.041*t);
    plate(car,R,[[x-.112,-.101],[x-.077,-.218],[x+.076,-.218],[x+.112,-.101],[x+.077,-.088],[x+.046,-.185],[x-.046,-.185],[x-.077,-.088]],z,.008)
   }
   cyl(car,S,x,-.129,s*.061,.094,.052,'z',24);
   for(const t of sides)cyl(car,G,x,-.129,s*.061+t*.025,.101,.009,'z',24);
   cyl(car,zinc,x,-.129,s*.124,.021,.158,'z',16);
   pipe(car,B,[[x,-.036,s*.061],[x-.057,-.103,s*.061],[x-.042,.061,s*.087],[x,.093,s*.144]],.008)
  }
 }
  if(F){
  // DJ100 viewed from +X. Mast on viewer right, lattice on viewer left.
  const z=-.307;
  for(const s of sides){
   const cheek=z+s*.466;
   plate(deck,R,[[.41,1.12],[.88,1.45],[1.15,1.35],[1.246,1.214],[1.121,1.049],[.55,.98]],cheek,.062,.01);
   pin(deck,1.068,1.223,cheek,.109,.152)
  }
  const shift=-1.104,lift=.244;
  foot.position.x-=shift;foot.position.y-=lift;
  for(const p of [mast,inner,jib,ties,head,rope])p.position.set(shift,lift,0);
  // The pins are inset from the ends. Carry the full tube lengths into the guides.
  const lowerStart=9.224-Math.sqrt(7.41**2+.156**2-(1.269-1.223+lift)**2);
  column(mast,[lowerStart,1.223-lift,z],[9.224,1.269,z],.8,.85);
  column(mast,[9.584-Math.hypot(12.33,.309),2.527,z],[9.584,2.527,z],.7,.75,true);
  column(inner,[-3.55,2.527,z],[9.488,2.527,z],.538,.574);
  for(const s of sides){
   const u=z+s*.392;
   plate(mast,G,[[8.193,1.607],[9.084,1.021],[9.502,1.245],[9.502,1.816],[9.228,1.918],[8.864,1.637]],u,.056,.017);
   plate(mast,G,[[8.238,2.231],[8.959,2.879],[9.492,2.92],[9.492,2.006],[9.102,1.897],[8.714,2.217]],u,.057,.018);
   for(const y of [.931,2.782]){
    beam(mast,R,[9.224,y,u+s*.087],[8.582,1.925,u+s*.087],.224,.081);
    pin(mast,9.224,y,u+s*.132,.137,.112)
   }
   pin(mast,8.582,1.925,u+s*.132,.135,.098);
   beam(ties,R,[-1.29,2.163,u],[8.56,1.911,u],.186,.105);
   for(let j=0;j<4;j++){
    beam(ties,R,[-2.829+3.135*j,1.778,u],[-2.829+3.135*(j+1),1.778,u],.06,.044);
    pin(ties,-2.829+3.135*j,1.778,u,.052)
   }
   beam(head,G,[-3.011,2.66,u],[-2.93,1.753,s>0?.048:-.523],.093,.062);
   pin(head,-3.011,2.66,u);
   for(const y of [1.483,2.583]){
    const plateZ=z+s*.445;
    box(mast,S,9.149,y,plateZ,.234,.347,.011,.059);
    box(mast,G,9.149,y,plateZ+s*.009,.218,.332,.009,.053);
    pin(mast,9.225,y-.076,plateZ+s*.024,.026,.014);
    for(const t of sides)pin(mast,9.365,y+t*.229,plateZ,.017,.017)
   }
   const sensor=K.group(mast,8.337,.878,z+s*.43);
   box(sensor,G,0,0,0,.224,.105,.075,.018);
   for(const t of sides)pin(sensor,t*.049,0,s*.048,.011,.019);
   cyl(sensor,B,0,-.07,0,.021,.062);
   beam(sensor,B,[0,-.084,0],[.026,-.311,0],.005)
  }
  cyl(mast,S,6.665,1.623,z,.115,2.1,'x');
  beam(mast,C,[7.696,1.623,z],[9.222,1.753,z],.052);
  for(const x of [5.616,7.694])cyl(mast,G,x,1.623,z,.125,.046,'x');
  for(const s of sides)beam(mast,G,[5.616,1.623,z+s*.122],[5.42,1.42,z+s*.122],.082,.044);
  // Pierced transport tabs ahead of the drop hangers.
  for(const x of [4.89,5.184,5.478]){
   const tab=rounded([[-.066,.21],[.066,.21],[.066,-.044],[0,-.081],[-.066,-.044]],.031);
   const eye=new T.Path();eye.absarc(0,-.012,.029,0,Math.PI*2);tab.holes.push(eye);
   mesh(K.extrude(tab,.038,{bevel:.002,bevelSegments:1,curveSegments:4}),G,x,.562+.041*(x-5),z,mast)
  }
  for(const s of sides){
   const side=z+s*.307;
   beam(mast,G,[5.904,.565,side],[6.504,.59,side],.055,.035);
   for(const x of [5.904,6.504]){
    const bracket=K.group(mast,x,.565+.041*(x-5.904),side);
    plate(bracket,G,[[-.063,.233],[.063,.233],[.063,.017],[.117,-.104],[.057,-.104],[-.058,-.029]],0,.03,.004);
    pin(bracket,0,0,s*.033,.045,.061);
    pin(bracket,.081,-.083,s*.023,.018,.038);
    for(const t of sides)beam(bracket,S,[-.018,.018*t,s*.077],[.018,-.018*t,s*.077],.004)
   }
  }
  const endFrame=K.group(head,9.57,1.923,z);
  endFrame.rotation.y=Math.PI/2;
  const mask=rounded([[-.456,-1.072],[.456,-1.072],[.456,1.052],[-.456,1.052]],.061);
  mask.holes.push(rounded([[-.321,-.957],[.321,-.957],[.321,.044],[-.321,.044]],.087,new T.Path()));
  mask.holes.push(rounded(mastFacets(.824,.797).map(([x,y])=>[y,x+.604]),.031,new T.Path()));
  mesh(K.extrude(mask,.104,{bevel:.008,curveSegments:5}),G,0,0,0,endFrame);
  // Continue the cut-outs back to the two packed shafts.
  for(const [w,h,y,d] of [[.704,.986,-.456,.208],[.692,.647,.604,.274]]){
   box(endFrame,B,0,y,-d,w,h,.021,.057);
   for(const s of sides){
    box(endFrame,G,s*w*.49,y,-d/2,.038,h,d);
    box(endFrame,G,0,y+s*h*.493,-d/2,w,.026,d)
   }
  }
  cyl(endFrame,G,0,-1.025,.041,.047,.839,'x',24);
  for(const s of sides){
   cyl(endFrame,R,s*.444,-1.016,.038,.078,.058,'x');
   cyl(endFrame,G,s*.476,-1.016,.038,.041,.022,'x');
   const web=K.group(endFrame,s*.168,-.343,-.067);
   box(web,S,0,0,0,.029,.387,.247,.023);
   pin(web,0,-.094,.124,.024,.017);
   beam(endFrame,blackSteel,[.138*s,-.486,-.039],[.139*s,-.492,-.378],.009);
   cyl(endFrame,S,.168*s,.695,-.094,.108,.046,'x',24);
   beam(endFrame,S,[.229*s,.497,-.175],[.229*s,.742,.087],.036,.037)
  }
  for(const s of sides){
   for(const y of [-.549,-.422,-.273,-.143,.34,.805])pin(endFrame,s*.387,y,.063,.014,.014);
   box(endFrame,G,s*.375,.024,.133,.06,.36,.168,.024);
   for(const y of [-.598,.112]){
    cyl(endFrame,G,0,y,.185,.029,.871,'x',24);
    cyl(endFrame,nylon,s*.15,y,.185,y>0?.084:.052,.288,'x',24);
    cyl(endFrame,zinc,s*.339,y,.185,.063,.072,'x',24)
   }
   cyl(endFrame,blackSteel,s*.212,-.246,.023,.146,.036,'x',24);
   cyl(endFrame,G,s*.212,-.246,.023,.045,.097,'x');
   pipe(endFrame,B,[[.096*s,.754,.135],[.214*s,.293,.183],[.18*s,.031,.286],[.189*s,-.351,.178],[.146*s,-.466,.245],[.138*s,-.486,-.039]],.008)
  }
  for(let i=0;i<8;i++){
   const a=i*Math.PI/4,pad=K.group(endFrame,.37*Math.sin(a),.604+.37*Math.cos(a),.082);pad.rotation.z=-a;

   box(pad,S,0,0,0,.242,.105,.067,.014);
   box(pad,zinc,0,0,.039,.218,.078,.021,.009);
   for(const i of sides)pin(pad,.079*i,0,.061,.015,.014)
  }

  for(const s of sides){
   const rail=K.group(endFrame,s*.113,.604,.089);
   box(rail,G,0,0,0,.043,.498,.069);
   for(const y of [-.209,-.102,.094,.205])pin(rail,0,y,.038,.012,.011)
  }
  const run=new T.CatmullRomCurve3([[0,.647,.036],[0,.375,.217],[0,.04,.318],[0,-.304,.194],[0,-.489,.044],[0,-.45,-.095]].map(V));
  for(let i=0;i<22;i++){
   const p=run.getPointAt(i/21),q=run.getTangentAt(i/21);
   const link=K.group(endFrame,...p.toArray());link.rotation.x=Math.atan2(-q.z,-q.y);
   box(link,blackSteel,0,0,0,.105,.057,.066);
   for(const s of sides)cyl(link,S,s*.055,0,0,.012,.012,'x',8)
  }
  for(const s of sides){
   const u=z+s*.392;
   beam(ties,R,[-1.29,2.163,u+s*.102],[-1.93,1.427,u+s*.102],.128,.094);
   pin(ties,-1.29,2.163,u,.075,.231);
   beam(ties,R,[-1.93,1.427,u+s*.102],[-.391,1.053,u+s*.102],.085,.071);
   for(const x of [9.224,8.582]){
    const ys=x>9?[.931,2.782]:[1.925];
    for(const y of ys){
     const v=u+s*.193;
     cyl(mast,zinc,x,y,v,.094,.032,'z',24);
     beam(mast,C,[x-.043,y-.055,v+s*.02],[x+.043,y+.055,v+s*.02],.012);
     pipe(mast,zinc,[[x-.043,y-.055,v+s*.022],[x-.074,y-.027,v+s*.022],[x+.016,y+.04,v+s*.022],[x+.052,y+.072,v+s*.022]],.005)
    }
   }
  }
  // Rear yoke spans the packed lanes. The large perforated sheaves sit in pairs.
  for(const s of sides){
   const v=s>0?.048:-.523;
   beam(head,R,[-3.58,1.359,v],[-3.58,2.825,v],.094,.073);
   beam(head,R,[-3.58,1.359,v],[-2.93,1.753,v],.068,.064);
   beam(head,R,[-3.58,2.825,v],[-3.065,2.369,v],.117,.083);
   beam(head,R,[-3.58,1.359,v],[-3.121,2.38,v],.068,.059);
   beam(head,R,[-3.403,1.753,v],[-2.93,1.753,v],.064,.066);
   beam(head,R,[-2.93,1.753,v],[-2.38,2.341,v],.055,.045);
   for(const y of [1.359,2.825]){
    pin(head,-3.58,y,v,.069,.112);
    cyl(head,zinc,-3.58,y,v+s*.065,.038,.019,'z',24)
   }
   const root=K.group(head,-2.963,2.471,z+s*.254);
   plate(root,G,[[-.238,-.17],[.021,-.253],[.478,-.218],[.517,.131],[.191,.227],[-.212,.128]],0,.035,.01);
   for(const [x,y,r] of [[-.072,0,.171],[.233,-.171,.098],[.312,.117,.108]]){
    cyl(root,blackSteel,x,y,s*.067,r,.103,'z',28);
    const pulley=new T.Shape();pulley.absarc(0,0,r,0,Math.PI*2);
    for(let i=0;i<5;i++){
     const a=i*Math.PI*.4,hole=new T.Path();
     hole.absarc(r*.608*Math.cos(a),r*.608*Math.sin(a),r*.215,0,Math.PI*2);
     pulley.holes.push(hole)
    }
    mesh(K.extrude(pulley,.019,{bevel:.002,bevelSegments:1,curveSegments:6}),G,x,y,.122*s,root);
    pin(root,x,y,.148*s,r*.257,.04)
   }
   for(const y of [2.408,2.564])box(root,G,.564,y-2.471,s*.133,.406,.028,.153);
   for(let j=0;j<4;j++)pin(root,.429+j*.088,.019,s*.182,.016,.036);
   const joint=K.group(ties,-1.062,1.977,s>0?.297:-.922);
   plate(joint,R,[[-.139,-.039],[-.03,.13],[.122,.094],[.14,-.411],[-.147,-.411]],0,.053,.01);
   beam(joint,R,[0,0,0],[.354,-.748,0],.089,.079);
   beam(joint,R,[0,0,0],[-.321,-.793,0],.082,.067);
   pin(joint,0,0,0,.078,.164);
   cyl(joint,zinc,0,0,s*.1,.04,.066,'z',24)
  }
  for(const y of [1.359,2.825])beam(head,R,[-3.58,y,-.523],[-3.58,y,.048],.093,.074);
  beam(head,R,[-3.58,1.359,-.523],[-3.58,2.825,.048],.076,.065);
  const lane=.629;
  for(const s of sides){
   pipe(rope,B,[[9.49,1.559,lane+s*.13],[9.87,1.484,lane+s*.093],[10.187,1.708,lane+s*.163],[10.334,2.15,lane+s*.121]],.011);
   pipe(rope,B,[[9.481,1.618,lane+s*.104],[9.86,1.562,lane+s*.137],[10.165,2.087,lane+s*.111],[10.345,2.426,lane+s*.144]],.011)
  }
  for(const s of sides){
   const u=lane+s*.399;
   beam(head,G,[-3.58,1.359,u],[-3.12,2.389,u],.066,.064);
   beam(head,G,[-3.58,1.359,u],[-2.279,2.39,u],.059,.064);
   pin(head,-3.58,1.359,u,.071);
   for(const y of [1.484,2.472,2.976]){
    cyl(head,nylon,9.981,y,lane+s*.192,.051,.254,'z',24);
    pin(head,9.981,y,u,.068)
   }
   beam(head,R,[10.085+s*.039,1.471,u],[10.085+s*.039,2.416,lane-s*.399],.054,.042);
   beam(head,R,[10.085+s*.039,2.416,u],[10.085+s*.039,2.976,lane-s*.399],.044,.039);
   for(const y of [1.471,2.416,2.976])beam(head,R,[9.981,y,u],[10.145,y,u],.035,.034);
  }
  for(const s of sides){
   for(const y of [2.389,2.969]){
    const u=lane+s*.328;
    plate(head,G,[[-3.612,y-.076],[-3.525,y+.088],[-2.995,y+.015],[-3.231,y-.099]],u,.049,.007);
    cyl(head,nylon,-3.538,y,lane+s*.191,.064,.214,'z',24);
    pin(head,-3.538,y,u,.063,.116)
   }
  }
  for(let j=0;j<3;j++){
   const g=K.group(jib,j===1?9.919:j===2?9.919-pieces[1].len:-3.581,[1.197,2.323,2.982][j],lane);
   if(j===1)g.rotation.y=Math.PI;
   if(j===2)g.rotation.x=Math.PI;
   lattice(g,j);
   const dx=j===1?-1:1;
   for(const s of sides)beam(rope,B,[g.position.x,g.position.y+(j===2?-.121:.121),lane+s*.168],[g.position.x+dx*pieces[j].len,g.position.y+(j===2?-.121:.121),lane+s*.168],.011)
  }
  // Block parking fork, spring clips and return lead.
  const latch=K.group(head,10.46894,2.18,.581);
  latch.rotation.y=Math.PI/2;
  const jaw=rounded([[-.164,-.221],[-.098,-.335],[.031,-.324],[.092,-.153],[.152,-.062],[.153,.177],[.067,.325],[-.035,.323],[-.125,.115]],.04);
  mesh(K.extrude(jaw,.048,{bevel:.006,curveSegments:4}),R,0,0,0,latch);
  box(latch,R,.193,0,.018,.313,.095,.098);
  for(const s of sides){
   beam(latch,R,[.114,0,.037],[.332,s*.261,-.105],.066,.05);
   for(const x of [-.076,.023]){
    const y=s*.154;
    pin(latch,x,y,.039,.022,.037);
    pipe(latch,zinc,[[x-.014,y+.031,.067],[x+.018,y-.012,.068],[x+.021,y-.047,.067],[x-.004,y-.04,.067],[x+.008,y,.068]],.003)
   }
   const u=lane+.47*s;
   for(const y of [1.351,2.323,2.976])cyl(jib,R,9.91,y,lane+s*.396,.036,.163,'z');
   for(const y of [1.644,2.721]){
    box(jib,R,9.943,y,lane+s*.334,.136,.192,.107);
    for(const h of [-.053,.053])pin(jib,9.953,y+h,lane+s*.456,.016,.048);
    box(jib,W,10.016,y,lane+s*.334,.008,.116,.058)
   }
   beam(rope,B,[10.049,1.447,lane+s*.334],[10.049,2.971,lane+s*.334],.007);
   const rootEnd=-3.581+pieces[0].len,turn=9.919-pieces[1].len;
   beam(jib,R,[rootEnd,1.197,u],[9.91,1.351,u],.103,.09);
   beam(jib,R,[turn,2.323,u],[turn,2.982,u],.082,.067);
   for(const y of [2.323,2.982])pin(jib,turn,y,u,.057,.085);
   const parkedEnd=[bridge.position.x+spanX*Math.cos(bridge.rotation.z),bridge.position.y+spanX*Math.sin(bridge.rotation.z),u];
   beam(jib,R,parkedEnd,[9.91,2.323,u],.081,.059);
   pin(jib,...parkedEnd);
   const flank=lane+s*.402;
   beam(ties,R,[6.764,2.387,flank],[9.87,2.537,flank],.065,.058);
   beam(ties,R,[9.838,1.564,flank],[6.91,2.301,flank],.082,.067);
   pin(ties,6.84,2.345,flank,.103,.087);
   pin(ties,9.87,2.537,flank,.054,.125);
   pin(ties,9.838,1.564,flank,.054,.125);

  }
 }
 // BUILD
 // Batch each rigid assembly independently, retaining the selectable groups.
 function batch(p){
  const buckets=new Map();p.updateWorldMatrix(true,true);
  const inv=p.matrixWorld.clone().invert();
  p.traverse(t=>{
   if(!t.isMesh)return;
   const m=t.material;
   if(!buckets.has(m))buckets.set(m,{position:[],normal:[],uv:[]});
   const b=buckets.get(m),g=t.geometry.index?t.geometry.toNonIndexed():t.geometry;
   g.applyMatrix4(new T.Matrix4().multiplyMatrices(inv,t.matrixWorld));
   for(const k in b)for(const v of g.attributes[k].array)b[k].push(v)
  });
  p.clear();
  for(const [m,b] of buckets){
   const g=new T.BufferGeometry();
   for(const k in b)g.setAttribute(k,new T.Float32BufferAttribute(b[k],k==='uv'?2:3));
   mesh(g,m,0,0,0,p,!m.transparent,!m.transparent)
  }
 }
 Object.values(parts).forEach(batch);
 // POSE
 rope.add(falls);
 const clamp=x=>Math.min(1,Math.max(0,x)),slew=(+o.slew||0)*rad,
 initial=clamp(o.trolley??.76),drop=clamp(o.hook??.31);

 function pose(t,h,a){
  rot.rotation.y=a;
  const x=2.9+(end-2.9)*t, u=station(x),y=rail(u)[1];
  car.position.set(x,y,0);car.rotation.z=tilt+Math.atan(u<15.44?.0628:u<28.6?.0998:.1098);
  const bottom=Math.min(y-1.09,stop,!A?(low?23.7:27)+Math.max(0,x-13)*.23:Infinity);
  hook.position.set(x,toeOffset+(bottom-.04)*(1-h)+.04,0);
  falls.position.copy(hook.position);falls.scale.y=y-.129/Math.cos(car.rotation.z)-hook.position.y;
  for(const line of falls.children){
   const len=1+line.position.x*Math.tan(car.rotation.z)/falls.scale.y;
   line.scale.y=len;line.position.y=len/2
  }
 }
 function animate(t){
  if(F)return;
  t=1-Math.abs(2*t-1);
  const ease=(a,b)=>(1-Math.cos(Math.PI*clamp((t-a)/(b-a))))/2;
  pose(initial+(1-initial)*ease(.48,.78),drop+(.87-drop)*ease(0,.24)-.78*ease(.24,.49),slew+1.31*ease(.74,1))
 }
 if(!F)pose(initial,drop,slew);
 else{
  car.position.set(8.801,2.42,.629);car.rotation.z=Math.PI/2;
  hook.position.set(9.2685,2.431,.949);hook.rotation.set(0,Math.PI/2,-1.385);
  falls.visible=false;rot.rotation.y=slew
 }
 const dims={
  footprint:4.5*U,rearRadius:2.5*U,ballastTop:5.65*U,ballastBlocks:F?0:16,
  baseBallastKg:870,blockKg:1750,totalBallastKg:28870,craneKg:18430,
  jib:L*U,jibAngle:A,minRadius:2.9*U,maxRadius:end*U,hookHeight:A===30?null:stop*U,
  hookLow:25.6*U,hookHigh:30*U,horizontalHeight:(low?28.5:32)*U,
  rearTieOffset:1.46*U,kneeOffset:1.29*U,fullLoadRadius:13.2*U,
  capacityKg:4000,tip40Kg:1000,falls:4,transportLength:14.2*U,transportWidth:2.5*U,
  maxTransportHeight:3.9*U,folded:F
 };
 return {group,parts,animate,dims}
};

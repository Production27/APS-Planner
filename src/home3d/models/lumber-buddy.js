// WorkSafeWorkSmart LB90, shop configuration. All dimensions in inches.
APS3D.models['lumber-buddy'] = function(T,k,opts={}) {
  const L=opts.module===120?120:90, half=L/2, max=L===90?39:36;
  const seat=L===90?8.25:7.25;
  // Catalog stops are symmetric. Explicit continuous travel takes priority.
  const stops=L===90?[15,27,39]:[12,24,36];
  const stop=Number.isInteger(opts.wingStep)?stops[opts.wingStep]:undefined;
  const w=opts.wings??stop??(L===90?30.85:1);
  const travel=Math.max(seat,Math.min(max,w<=1?seat+w*(max-seat):w));
  const length=L+2*travel, layers=Number.isFinite(opts.load)?Math.max(0,Math.floor(opts.load)):0;
  const group=new T.Group(), parts={}, signs=[-1,1], Q=Math.PI/2;
  for(const name of ['frame','legs','pockets','pins','uprights','channels','leftWing','rightWing','labels','lumber','load'])
    (parts[name]=k.group(group,0,0,0)).name=name;
  const bore=k.paint(0x4f412b,{metalness:.06,emissive:0x403426});
  const {frame,legs,pockets,pins,uprights,channels,labels,lumber,load}=parts;
  const green=k.paint(0x2c5a3d,{metalness:.16,roughness:.54,emissive:0x2b392c}), yellow=k.paint(0xe8df58,{metalness:.12,roughness:.5,emissive:0x8b8232}), steel=k.paint(0xbbbdba,{metalness:.52,roughness: .46,emissive:0x595b5d}), dark=k.mat.slot;
  const put=(p,g,m,x,y,z)=>k.mesh(g,m,x,y,z,p);
  const box=(p,m,x,y,z,a,b,c)=>put(p,new T.BoxGeometry(a,b,c),m,x,y,z);
  const cyl=(p,m,x,y,z,r,l,axis='z',n=12)=>put(p,k.cyl(r,l,axis,n),m,x,y,z);
  function plate(p,m,x,y,z,a,b,t,axis='z',holes=[],radius=.075){
    const shape=k.rshape(a,b,radius);
    for(const [u,v,r] of holes){
      const hole=new T.Path(); hole.absarc(u,v,r,0,Math.PI*2,true);shape.holes.push(hole);
    }
    const g=k.extrude(shape,t,{curveSegments:holes.length?9:4,bevel:0});
    if(axis==='x')g.rotateY(Q);
    if(axis==='y')g.rotateX(-Q);
    return put(p,g,m,x,y,z);
  }
  function tube(p,m,x,y,z,a,b,len,axis,t=.16){
    const s=k.rshape(a,b,.2); s.holes.push(k.rshape(a-2*t,b-2*t,.07));
    const g=k.extrude(s,len,{curveSegments:3,bevel:0});
    if(axis==='x')g.rotateY(Q);
    if(axis==='y')g.rotateX(-Q);
    put(p,g,m,x,y,z);
  }
  // Perforated RHS. Form the four radiused corners separately so the holes
  // pass through both skins and the open end has a continuous wall.
  function rhs(p,m,x,y,z,len,a,t,sideHoles,topHoles=[]){
    const R=.23, k0=a/2-R;
    for(const i of signs){
      // Match each bend with a single edge. Extra vertices along only
      // one side of a shared edge leave pinholes at grazing angles.
      function wall(top,holes){
        const face=[],inner=[],h=t/2;
        function quad(dst,A,B,C,D){
          for(const v of [A,B,C,A,C,D])dst.push(...v);
        }
        const outline=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>new T.Vector2(u*len/2,v*k0));
        const rings=holes.map(([u,v,r])=>Array.from({length:24},(_,j)=>{
          const angle=(j+.25)*Math.PI/12;
          return new T.Vector2(u+r*Math.cos(angle),v+r*Math.sin(angle));
        }));
        const points=outline.concat(...rings);
        for(const tri of T.ShapeUtils.triangulateShape(outline,rings)){
          for(const d of signs){
            const dst=d<0&&m===yellow?inner:face;
            for(const index of d>0?tri:tri.slice().reverse()){
              const v=points[index];dst.push(v.x,v.y,d*h);
            }
          }
        }
        for(const ring of rings)ring.forEach((v,j)=>{
          const w=ring[(j+1)%ring.length];
          quad(m===yellow?inner:face,[v.x,v.y,h],[w.x,w.y,h],[w.x,w.y,-h],[v.x,v.y,-h]);
        });
        for(const d of signs){
          const u=d*len/2;
          quad(face,[u,-k0,d*h],[u,-k0,-d*h],[u,k0,-d*h],[u,k0,d*h]);
        }
        for(const data of [face,inner])if(data.length){
          const g=new T.BufferGeometry();
          g.setAttribute('position',new T.Float32BufferAttribute(data,3));
          g.setAttribute('uv',new T.BufferAttribute(new Float32Array(data.length/3*2),2));
          g.computeVertexNormals();
          g.rotateX(top?-i*Q:i<0?Math.PI:0);
          put(p,g,data===face?m:bore,x,y+(top?i*(a-t)/2:0),z+(top?0:i*(a-t)/2));
        }
      }
      wall(false,m===green&&i*z>0?[]:sideHoles);
      wall(true,i>0?topHoles:[]);
      for(const j of signs){
        const start=Math.atan2(j,i)-Q/2,shape=new T.Shape();
        shape.absarc(0,0,R,start,start+Q,false);
        shape.absarc(0,0,R-t,start+Q,start,true);
        shape.closePath();
        const g=k.extrude(shape,len,{curveSegments:3,bevel:0}).rotateY(Q);
        // Omit the radial closing planes inside the two adjoining flats.
        const n=g.attributes.normal,inside=[],outside=[];
        for(let v=0;v<n.count;v+=3){
          const facing=j*n.getY(v)-i*n.getZ(v);
          if(Math.abs(n.getX(v))<.5 && Math.abs(n.getY(v)*n.getZ(v))<1e-5)continue;
          (m===yellow&&facing<-.5?inside:outside).push(v,v+1,v+2);
        }
        if(inside.length)put(p,g.clone().setIndex(inside),bore,x,y+j*k0,z-i*k0);
        g.setIndex(outside);
        put(p,g,m,x,y+j*k0,z-i*k0);
      }
    }
  }
  // Anchor both washers at the faces of the clamped steel. Bolt length
  // runs from under the head to the exposed tip, including the Nyloc.
  function bolt(p,x,y,z,len,axis='z',dir=1,grip=len-1){
    function disk(m,r,h,d,n=16){
      const off=dir*d;
      cyl(p,m,x+(axis==='x'?off:0),y,z+(axis==='z'?off:0),r,h,axis,n);
    }
    const face=grip/2, tip=face+.065-len;
    disk(steel,.303,len,tip+len/2);
    for(const side of signs)disk(steel,.59,.065,side*(face+.0325));
    disk(steel,.541,.30,face+.215,6);
    const bevel=new T.CylinderGeometry(.47,.541,.05,6);
    if(axis==='z')bevel.rotateX(dir*Q);else bevel.rotateZ(-dir*Q);
    const offset=dir*(face+.39);
    put(p,bevel,steel,x+(axis==='x'?offset:0),y,z+(axis==='z'?offset:0));
    disk(steel,.541,.44,-face-.285,6);
    disk(steel,.46,.115,-face-.5625);
    disk(dark,.384,.035,-face-.6375);
    for(let d=tip+.025;d<-face-.64;d+=1/11)disk(steel,.318,.042,d);
  }
  const grain=new T.MeshStandardMaterial({map:k.woodTex(),roughness:.78,color:0xe3d9d1});
  function wood(p,x,y,z,len,across){
    const o=k.board({size:across?[1.29,3.5]:'2x4',length:len});
    const geo=o.geometry;
    for(const g of geo.groups){
      const cut=new T.BufferGeometry();
      for(const key of ['position','normal','uv']){
        const a=geo.attributes[key],n=a.itemSize;
        cut.setAttribute(key,new T.BufferAttribute(a.array.slice(g.start*n,(g.start+g.count)*n),n));
      }
      if(g.materialIndex){
        const tex=cut.attributes.uv;
        for(let i=0;i<tex.count;i++){
          // Edgewise nailers expose their broad face above the channel lip.
          if(across && Math.abs(cut.attributes.normal.getZ(i))>.7)
            tex.setX(i,.5+cut.attributes.position.getY(i)/3.65);
          tex.setY(i,tex.getY(i)+o.material[1].map.offset.y);
        }
      }
      if(across)cut.rotateY(-Q);
      put(p,cut,g.materialIndex?grain:k.mat.woodEnd,x,y,z);
    }
  }
  function sticker(p,x,y,z,angle,w,h,canvas){
    const mesh=k.decal(canvas,w,h,{emissive:canvas===reflect ? .36 : .19});mesh.position.set(x,y,z);mesh.rotation.y=angle;p.add(mesh);
  }
  const reflect=k.canvas(768,128,c=>{
    c.fillStyle='#dce1df';c.fillRect(0,0,768,128);c.fillStyle='#cd3a42';c.fillRect(0,0,768*5.6/12,128);
    c.fillStyle='#fff2';for(let j=0;j<128;j+=6)for(let i=j%12;i<768;i+=8)c.fillRect(i,j,3,3);
    c.fillStyle='#fff9';c.font='bold 15px Arial';c.rotate(Math.PI);c.fillText('DOT-C2',-134,-15);
  });
  function lettering(c,text,x,y,size,width,style='900',color='#101116'){
    c.fillStyle=color;c.textAlign='center';c.font=style+' '+size+'px Arial';
    c.fillText(text,x,y,width);
  }
  function code(c,x,y,size){
    const u=size/25;c.fillStyle='#101116';
    for(let i=0;i<25;i++)for(let j=0;j<25;j++){
      const r=Math.min(...[[3,3],[21,3],[3,21]].map(([a,b])=>Math.max(Math.abs(i-a),Math.abs(j-b))));
      if(r<2||r===3||r>4&&Math.sin(i*375+j*96+i*j)>0)c.fillRect(x+u*i,y+u*j,u+.2,u+.2);
    }
  }
  const brand=k.canvas(1200,540,c=>{
    c.fillStyle='#171920';c.beginPath();c.roundRect(0,0,1200,540,36);c.fill();
    c.fillStyle='#c9c9ce';c.beginPath();c.roundRect(9,9,1182,522,31);c.fill();c.clip();
    for(let i=0;i<16;i++)for(let j=0;j<9;j++){
      c.save();c.translate(i*82,j*75);c.rotate((i+j)%2 ? .68 : -.68);
      for(let n=0;n<3;n++){c.fillStyle=['#85858b','#ececef','#acaeb2'][n];c.beginPath();c.ellipse(0,n*3,37,5,0,0,7);c.fill()}c.restore();
    }
    lettering(c,'PROUDLY MADE IN AMERICA!',600,56,48,930);
    c.fillStyle='#101116';c.fillRect(157,197,171,57);c.fillRect(179,130,13,80);
    c.fillRect(179,123,108,13);c.fillRect(279,124,12,80);c.fillRect(325,80,14,160);c.fillRect(328,226,78,12);
    c.fillRect(217,174,45,28);c.beginPath();c.arc(235,160,16,0,7);c.fill();
    for(const x of [184,296]){c.beginPath();c.arc(x,252,32,0,7);c.fill();c.lineWidth=5;c.strokeStyle='#fff';c.stroke()}
    lettering(c,'Lumber Buddy™',746,202,117,709,'italic 900');
    c.strokeStyle='#16171b';c.lineWidth=4;c.strokeText('Lumber Buddy™',746,202,709);
    for(const x of [184,296]){
      c.fillStyle='#cccbd0';c.beginPath();c.arc(x,252,18,0,7);c.fill();
      c.fillStyle='#202024';c.beginPath();c.arc(x,252,10,0,7);c.fill();
    }
    lettering(c,'WorkSafeWorkSmart.com',708,270,60,724,'italic 900');
    lettering(c,'Building Profits Through Increased Safety and Efficiency',600,322,36,948,'italic bold');
    lettering(c,'469-708-9797',764,399,89,454);
    c.fillStyle='white';c.fillRect(75,341,165,165);code(c,83,349,149);
    for(const [i,t] of ['SCAN HERE FOR ASSEMBLY','INSTRUCTIONS AND HOW-TO TIPS'].entries())
      lettering(c,t,762,442+i*45,40,726,'900','#902227');
    c.fillStyle='#9d3838';c.strokeStyle='#3c2323';c.lineWidth=5;
    const arrow=new Path2D('M263 431 L335 398 V416 H398 V450 H335 V463 Z');
    c.fill(arrow);c.stroke(arrow);
  });
  const warning=k.canvas(560,720,c=>{
    c.fillStyle='#f8f6ef';c.fillRect(0,0,560,720);c.lineWidth=5;
    c.fillStyle='#f4c549';c.fillRect(22,20,516,80);c.strokeRect(22,20,516,80);
    lettering(c,'⚠ CAUTION',280,83,64,475);
    const rows=[['KEEP FINGERS','CLEAR OF','PINCH POINTS'],['MAXIMUM','WEIGHT','10,000 LBS.'],['NEVER MOVE UNIT','ELEVATED MORE','THAN 12" ABOVE','THE GROUND']];
    rows.forEach((lines,i)=>{
      const y=100+i*198;
      c.strokeRect(22,y,516,198);c.strokeRect(22,y,162,198);
      c.fillStyle='#ffd347';c.beginPath();c.moveTo(103,y+30);c.lineTo(36,y+161);c.lineTo(170,y+161);c.closePath();c.fill();c.stroke();
      c.fillStyle='#171717';
      c.save();c.translate(103,y);
      const ink=path=>c.fill(new Path2D(path));
      if(i===0){
        // Finger over the lower jaw, upper jaw descending diagonally.
        ink('M-32 111 L-15 78 L12 110 L5 118 L-8 105 L-6 116 L-13 119 L-19 106 L-21 119 L-29 118 Z');
        ink('M-42 148 V136 H-17 V127 H16 V136 H42 V148 Z');
        ink('M13 115 H26 V109 L35 121 L26 133 V127 H13 Z');
      }else if(i===1){
        ink('M0 83 H21 V139 H0 Z M-38 148 L-24 115 Q-21 110 -15 114 L-5 131 H-13 L-20 125 L-24 137 H-7 L-2 149 H-12 L-15 144 H-26 L-29 149 Z');
        c.beginPath();c.arc(-15,103,8,0,7);c.fill();
        c.fillStyle='#ffd347';ink('M8 95 H13 V117 H18 L10 130 L3 117 H8 Z');
      }else{
        ink('M-44 145 H44 V151 H-44 Z M-33 113 H31 V123 H-33 Z M-30 123 H-24 V131 H-30 Z M24 123 H30 V131 H24 Z');
        ink('M-19 132 L-13 124 L-7 132 H-11 V137 H-7 L-13 144 L-19 137 H-15 V132 Z');
      }
      c.restore();
      lines.forEach((line,j)=>lettering(c,line,361,y+112+(j-(lines.length-1)/2)*42,39,330));
    });
  });
  const fork=k.canvas(960,150,c=>{
    c.fillStyle='#f5da51';c.fillRect(0,0,960,150);c.lineWidth=10;c.strokeRect(7,7,946,136);
    lettering(c,'A L W A Y S   U S E',480,66,55,585);
    lettering(c,'F O R K   P O C K E T S',480,126,55,640);
    for(const side of signs){
      c.save();c.translate(480+side*396,75);c.scale(-side*.8,.8);
      c.beginPath();c.moveTo(-48,-47);c.lineTo(35,-47);c.lineTo(11,-23);
      c.lineTo(53,19);c.lineTo(18,54);c.lineTo(-24,12);c.lineTo(-48,36);
      c.closePath();c.fill();c.restore();
    }
  });
  for(const s of signs){
    sticker(labels,s*(half+.01),10.62,.4,s*Q,12,5.5,brand);
    sticker(labels,s*(half+.01),10.42,-s*17.5,s*Q,5.85,7.6,warning);
    if(s<0)continue;
    sticker(labels,-2.3,7.1,24.01,0,12,1.95,fork);
    sticker(labels,-13.15,13.37,24.01,0,2.9,2.9,k.canvas(128,128,c=>{
      c.fillStyle='#efd366';c.fillRect(0,0,128,128);code(c,5,5,118);
    }));
  }
  // The banding slot remains clear between two edgewise nailers.
  function channel(p,x,end){
    const width=end?7.2:6.75, len=end?48:46.8, z=end?0:.7;
    // Drain/strap openings between the two returns, visible at both ends.
    const base=k.rshape(width,len,.075);
    if(end)for(const a of signs){
      const cut=k.rshape(width-3.52,1.05,.13);
      const path=new T.Path(cut.getPoints(4).map(v=>v.add(new T.Vector2(0,a*(len/2-.86)))));
      base.holes.push(path);
    }
    put(p,k.extrude(base,.18,{curveSegments:4,bevel:0}).rotateX(-Q),yellow,x,14.96,z);
    for(const s of signs){
      const xx=x+s*(width/2-.75);
      // Bend the toe and crown into the sidewall instead of laying
      // cylindrical beads tangent to long flat faces.
      for(const f of signs){
        const lip=new T.Shape();
        lip.moveTo(.66,15.05);lip.lineTo(.66,17.755);
        lip.absarc(.705,17.755,.045,Math.PI,0,true);
        if(f===-s){
          lip.lineTo(.75,15.25);lip.lineTo(.95,15.25);
          lip.absarc(.95,15.15,.10,Q,-Q,true);
        }else lip.lineTo(.75,15.05);
        lip.closePath();
        const g=k.extrude(lip,len,{curveSegments:4,bevel:0});
        if(f<0)g.rotateY(Math.PI);
        put(p,g,yellow,xx,0,z);
      }

      for(const a of signs){

        const capZ=z+a*(len/2-.046);
        plate(p,yellow,xx,16.4,capZ,1.318,2.7,.09);
        for(const f of signs)cyl(p,yellow,xx+f*.65,16.39,capZ+a*.035,.038,2.53,'y',8);
      }
      if(opts.lumber!==false){
        if(end)wood(lumber,xx,16.98,z-len/2+.11,len-.22,true);
        else{
          // One continuous grain surface over the relief at the front cap.
          const board=new T.Shape(), run=len-.34;
          board.moveTo(0,0);board.lineTo(run,0);board.lineTo(run,2.65);
          board.lineTo(run+1,2.65);board.lineTo(run+1,3.38);
          board.lineTo(0,3.38);board.closePath();
          const g=k.extrude(board,1.29,{bevel:.06,curveSegments:3}).rotateY(-Q);
          const pos=g.attributes.position,uv=g.attributes.uv,norm=g.attributes.normal;
          const ends=[],sides=[];
          for(let i=0;i<pos.count;i++){
            const cut=Math.abs(norm.getZ(i))>.95;
            if(i%3===0)(cut?ends:sides).push(i,i+1,i+2);
            const onEdge=Math.abs(norm.getY(i))>.7;
            uv.setXY(i,(cut||onEdge) ? .5+pos.getX(i)/1.31:(pos.getY(i)+.06)/3.5,
              cut?(pos.getY(i)+.06)/3.5:pos.getZ(i)/64+xx*.11);
          }
          put(lumber,g.clone().setIndex(ends),k.mat.woodEnd,xx,15.29,z-len/2+.17);
          put(lumber,g.setIndex(sides),grain,xx,15.29,z-len/2+.17);
        }
      }
      box(p,yellow,xx,15.14,z,1.31,.18,len-.2);
      if(!end){
        if(s<0){
          // Pierced drop lug on the channel, inboard of the back rail.
          const lug=new T.Shape(),eye=new T.Path();
          lug.moveTo(-1.21,1.46);lug.lineTo(1.42,1.46);
          lug.lineTo(.84,-.91);lug.lineTo(-.84,-.91);lug.closePath();
          eye.absarc(0,0,.38,0,2*Math.PI,true);lug.holes.push(eye);
          put(p,k.extrude(lug,.19,{bevel:.024,curveSegments:10}),yellow,x-Math.sign(x)*2.15,13.41,-20.59);
        }
        const guide=new T.Shape();
        guide.moveTo(-2.5,.73);guide.lineTo(2.5,.73);guide.lineTo(2.5,-.22);
        guide.lineTo(2,-.73);guide.lineTo(-2,-.73);guide.lineTo(-2.5,-.22);
        guide.closePath();
        put(p,k.extrude(guide,.22,{curveSegments:3,bevel:.025}),yellow,x,14.14,s*1.68);
        cyl(p,yellow,x,14.82,s*1.78,.09,4.94,'x');
        box(p,yellow,x,14.75,s*2.38,5,.24,1.28);
      }
    }
    if(end||x<0)sticker(p,x+(end||-1)*(width/2+.004),16.45,end?end*1.1:-3,(end||-1)*Q,end?12:5,2,reflect);
  }
  tube(frame,green,0,13.37,0,3,3,L-.5,'x');
  for(const s of signs){
    const edge=s*half, post=s*20.7;
    const outer=L===120?s*42:(s<0?-44.5:43.5);
    rhs(frame,green,0,13.37,s*22.5,L,3,.1875,
      signs.map(i=>[i*(half-4.25),0,.34]),signs.map(i=>[i*(half-4.25),0,.31]));
    tube(frame,green,0,7.37,s*22.5,3,3,L-(s>0?6.5:7),'x');
    plate(frame,green,edge-s*.125,9.785,0,42,10.17,.25,'x');
    plate(pockets,green,post,10.37,0,48,3,.5,'x');
    // The lower rails support the forks. Triangular braces close the ends of the openings.
    for(const b of signs){
      const shape=new T.Shape();
      shape.moveTo(0,0);shape.lineTo(0,3);shape.lineTo(-s*3,0);shape.closePath();
      put(pockets,k.extrude(shape,.32,{bevel:0}),green,s*(half-(b>0?3.25:3.5)),8.87,b*21.15);
      box(pockets,green,s*(half-(b>0?3.45:3.7)),10.37,b*11.25,.4,3,19.5);
      cyl(pockets,green,post,8.91,b*22.5,.145,3.09);
      cyl(pockets,green,post,11.81,b*22.5,.145,3.09);
    }
    for(const f of signs){
      // Short fillets at the web/spine and end plate junctions.
      cyl(frame,green,edge-s*.26,13.35,f*1.48,.085,2.85,'y');
      cyl(pockets,green,post+f*.25,11.86,0,.105,2.9);
      for(const b of signs){
        cyl(pockets,green,post+f*.25,8.89,b*22.5,.11,2.94);
        cyl(pockets,green,post+f*.25,11.85,b*22.5,.11,2.94);
      }
    }
    channel(channels,post,0);
    for(const b of signs){
      const z=b*22.5;
      const cx=edge-s*(b>0?1.625:1.75);
      tube(legs,green,cx,8.285,z,b>0?3.25:3,3,7.17,'y',.11);
      if(b<0)box(legs,green,edge-s*.24,8.285,-21.1,.24,7.12,.38);
      if(b<0)box(legs,green,cx-s*1.625,8.995,z,.25,5.75,3);
      tube(legs,yellow,cx,6.035,z,2.5,2.5,11.07,'y');
      plate(legs,yellow,cx,.25,z,5,5,.5,'y',signs.flatMap(i=>signs.map(j=>[1.85*i,1.85*j,.25])),.2);
      for(const f of signs){
        cyl(legs,yellow,cx, .54,z+f*1.25,.12,2.31,'x');
        cyl(legs,yellow,cx+f*1.25,.54,z,.12,2.31);
      }
      if(b>0){
        bolt(legs,cx-s*(s<0 ? .14 : .49),5.4,z,4);
        bolt(legs,cx-s*(s<0 ? .655 : .49),9.9,z,4);
      }else if(L===120||opts.uprights===false){
        bolt(legs,cx-s*.53,9.9,z,4,'z',b);
      }else bolt(legs,cx+s*.62,9.9,-23.45,7,'z',b,4.9);
      cyl(legs,green,cx-s*(b>0?1.625:1.7),b>0?5.94:6.15,z,.085,2.8);
      const px=edge-s*4.25;
      cyl(frame,green,edge-s*.28,11.82,b*22.5,.085,2.84);
      cyl(legs,green,cx-s*(b>0?1.625:1.72),7.37,z,.09,2.9);
      cyl(legs,green,cx,11.85,z+b*1.42,.09,b>0?3.09:2.85,'x');
      // Open spring cage, slotted cheeks, transverse handle and pull ring.
      const at=d=>b*(21-d);
      for(const f of signs){
        const cheek=new T.Shape();
        cheek.moveTo(-1,-.85);cheek.lineTo(1,-.85);cheek.lineTo(1,.85);
        cheek.lineTo(.16,.85);cheek.lineTo(.16,.42);
        cheek.absarc(0,.42,.16,0,-Math.PI,true);
        cheek.lineTo(-.16,.85);cheek.lineTo(-1,.85);cheek.closePath();
        put(pins,k.extrude(cheek,.14,{bevel:.022,curveSegments:5}).rotateY(Q),green,px+f*.8,13.53,at(1));
        plate(pins,green,px,13.53,at(1+f*.92),1.46,1.7,.16,'z',[[0,0,.33]]);
      }
      cyl(pins,steel,px,13.53,at(1.10),.245,2.98);
      cyl(pins,green,px,13.53,at(2.13),.43,.26);
      cyl(pins,green,px,13.53,at(2.44),.34,.4);
      cyl(pins,steel,px,13.81,at(1),.145,.7,'y');
      cyl(pins,green,px,14.04,at(1),.125,2.05,'x');
      const coil=[];
      for(let j=0;j<=84;j++){
        const a=j*Math.PI/7;
        coil.push(new T.Vector3(.35*Math.cos(a),.35*Math.sin(a),b*(j/56-.75)));
      }
      put(pins,new T.TubeGeometry(new T.CatmullRomCurve3(coil),84,.052,6,false),steel,px,13.53,at(1));
      const ring=put(pins,new T.TorusGeometry(.83,.085,8,32),green,px+.36,13.07,at(2.69));
      ring.rotation.set(.28*b,.27*b,.88);ring.scale.x=1.18;
    }
    // The wider module carries its outer posts inboard of the legs.
    if(L===120&&opts.uprights!==false){
      tube(frame,green,outer,10.37,-22.5,3,3,3,'y');
      bolt(legs,outer,10.37,-23.45,7,'z',-1,4.9);
    }
    if(opts.uprights!==false){
      // Relieve the front of the lower section to clear the sliding arm.
      tube(uprights,yellow,outer,40.935,-24.4,3,3,52.13,'y');
      const leftCorner=L===90&&s<0;
      tube(uprights,yellow,leftCorner?edge+1.75:outer,10.435,-24.95,leftCorner?2.5:3,1.9,8.87,'y');
      plate(uprights,yellow,outer,66.945,-24.4,2.68,2.68,.11,'y');
      // One bent section, open to -X. Colour the actual inside faces.
      const profile=new T.Shape();
      profile.moveTo(-1,.94);
      profile.lineTo(-1,1.33);profile.quadraticCurveTo(-1,1.5,-.83,1.5);
      profile.lineTo(.83,1.5);profile.quadraticCurveTo(1,1.5,1,1.33);
      profile.lineTo(1,1.24);profile.lineTo(.92,1.19);
      profile.lineTo(.92,1.11);profile.lineTo(1,1.06);
      profile.lineTo(1,-1.06);profile.lineTo(.92,-1.11);
      profile.lineTo(.92,-1.19);profile.lineTo(1,-1.24);
      profile.lineTo(1,-1.33);profile.quadraticCurveTo(1,-1.5,.83,-1.5);
      profile.lineTo(-.39,-1.5);
      profile.lineTo(-.46,-1.39);profile.lineTo(-.58,-1.39);
      profile.lineTo(-.63,-1.5);profile.lineTo(-.83,-1.5);profile.quadraticCurveTo(-1,-1.5,-1,-1.33);
      profile.lineTo(-1,-.94);profile.lineTo(-.87,-.94);
      profile.lineTo(-.87,-1.37);profile.lineTo(.87,-1.37);
      profile.lineTo(.87,1.37);profile.lineTo(-.87,1.37);
      profile.lineTo(-.87,.94);profile.closePath();
      const section=k.extrude(profile,53.33,{curveSegments:4,bevel:0}).rotateX(-Q);
      const pos=section.attributes.position, normal=section.attributes.normal;
      const tint=new T.Color(0x544724), colors=[];
      for(let i=0;i<pos.count;i++){
        const inside=normal.getX(i)*pos.getX(i)+normal.getZ(i)*pos.getZ(i)<-.7;
        const crease=Math.abs(pos.getX(i)-.92)<.001||Math.abs(pos.getZ(i)-1.39)<.001;
        colors.push(...(inside||crease?tint.toArray():[1,1,1]));
      }
      section.setAttribute('color',new T.Float32BufferAttribute(colors,3));
      const enamel=yellow.clone();enamel.vertexColors=true;enamel.emissive.setHex(0x786a28);
      put(uprights,section,enamel,post,41.535,-24.2);
      // A and B show the exposed ends on the inside of the rail.
      function stud(y,r,length){
        cyl(uprights,steel,post,y,-20.95,.57,.1);
        cyl(uprights,steel,post,y,-20.69,.51,.43,'z',6);
        cyl(uprights,steel,post,y,-20.48+length/2,r,length);
        for(let d=.06;d<length;d+=1/11)cyl(uprights,steel,post,y,-20.48+d,r+.03,.037);
      }
      stud(12.96,.27,.42);
      if(s>0)stud(7.5,.235,1.06);
      const tag=s===1?k.canvas(64,64,c=>{c.fillStyle='#fcf7ed';c.fillRect(0,0,64,64)}):reflect;
      for(const f of signs)sticker(uprights,outer+f*1.505,65.25,-24.4,f*Q,2.25,2,tag);
    }
    const wing=s<0?parts.leftWing:parts.rightWing;
    const wx=edge+s*(travel-3.6);
    channel(wing,wx,s);
    if(s===1 && opts.lumber!==false){
      const stamp=k.canvas(140,110,c=>{
        c.translate(70,55);c.rotate(-Q);c.textAlign='center';
        c.font='bold 54px Arial';c.fillStyle='rgba(46,29,20,.78)';
        c.fillText('20',0,-6);c.fillText('2',0,48);
      });
      sticker(lumber,wx+3.514,18.25,-16.4,Q,1.05,.7,stamp);
      const fragment=k.canvas(64,128,c=>{
        c.translate(38,64);c.rotate(-Q);
        lettering(c,'ell',0,13,46,95,'bold','#4f3727');
      });
      sticker(lumber,wx+3.514,18.19,-7.75,Q,.43,.73,fragment);
      // Two knots in A on the outer edge and partial mill ruling on
      // the second nailer. Keep all ink inside the exposed wood.
      const knots=k.canvas(512,80,c=>{
        for(const [x,y,r] of [[65,42,24],[445,37,17]]){
          c.save();c.translate(x,y);c.rotate(-.17);
          for(let i=4;i>0;i--){
            c.beginPath();c.ellipse(0,0,r+i*8,r*.7+i*3,0,0,2*Math.PI);
            c.lineWidth=1.6;c.strokeStyle='#5c361c73';c.stroke();
          }
          c.beginPath();c.ellipse(0,0,r,r*.77,0,0,2*Math.PI);
          c.fillStyle='#56301bac';c.fill();c.restore();
        }
      });
      sticker(lumber,wx+3.504,18.17,6.95,Q,5.1,.76,knots);
      const ruling=k.canvas(480,72,c=>{
        c.fillStyle='#432d20a6';
        for(const x of [7,108,194,289,377,471])c.fillRect(x,0,3,72);
        for(const x of [45,151,355,414])
          for(const i of [0,6,11,15,23])c.fillRect(x+i,x===355?0:40,3,32);
      });
      sticker(lumber,wx-2.196,18.16,-20.4,Q,5.6,.68,ruling);
    }
    for(const b of signs){
      const z=b*22.5;
      // Clip hidden stock at the midplane for the fully nested display pose.
      const reach=Math.min(half+travel-3.61,L===90?49:54);
      const span=reach+1.6, mid=wx+s*(1.6-span/2), sleeve=wx-s*.4;
      const holes=[];
      const first=s>0 ? 7.36 : (b<0 ? 7.08 : 7.78);
      for(let d=first;d<reach-.5;d+=12)holes.push([wx-s*d-mid,0,.34]);
      rhs(wing,yellow,mid,13.35,z,span,2.5,.19,holes);
      tube(wing,yellow,sleeve,13.37,z,3,3,4,'x',.205);
      // Recess in the sleeve under the strap opening.
      plate(wing,bore,sleeve,14.878,b*23.07,3.4,.98,.014,'y',[],.12);
      // One transverse 4 inch stop through each welded end sleeve.
      bolt(wing,wx-s*.15,12.85,z,4,'z',b);
      for(const f of signs){
        cyl(wing,yellow,sleeve,14.85,z+f*1.46,.09,3.8,'x');
        cyl(wing,yellow,sleeve+f*1.96,14.85,z,.085,2.88);
      }

    }
  }
  for(let i=0;i<layers;i++)for(let j=0;j<13;j++)
    wood(load,-length/2, (opts.lumber===false?17.8:18.73)+.75+1.5*i,(j-6)*3.53,length,false);
  // Merge stationary steel by finish within each individually addressable assembly.
  for(const p of Object.values(parts)){
    const bins=new Map();
    for(const o of [...p.children]){
      if(o.geometry.hasAttribute('color')||Array.isArray(o.material)||o.material.map && ![steel,green,yellow,dark,grain,k.mat.woodEnd].includes(o.material))continue;
      o.updateMatrix();const g=(o.geometry.index?o.geometry.toNonIndexed():o.geometry).applyMatrix4(o.matrix);
      if(!bins.has(o.material))bins.set(o.material,[]);
      bins.get(o.material).push(g);p.remove(o);
    }
    for(const [mat,list] of bins){
      const g=new T.BufferGeometry();
      for(const key of ['position','normal','uv']){
        const attrs=list.map(a=>a.attributes[key]), data=new Float32Array(attrs.reduce((n,a)=>n+a.array.length,0));
        let i=0;for(const a of attrs){data.set(a.array,i);i+=a.array.length}
        g.setAttribute(key,new T.BufferAttribute(data,attrs[0].itemSize));
      }
      put(p,g,mat,0,0,0);
    }
  }
  return {group,parts,dims:{module:L,width:48,deck:17.8,frameTop:14.87,photographedLength:151.7,maxLength:L+2*max,wingStops:stops,length,extension:travel,uprightHeight:48,outerTop:67,innerTop:68.2,load:layers},animate(){}};
};

/* home-3d/optimize.js : make the big models cheaper to draw, keeping moving groups separate.
   H3.applyHide(root, list)        remove the meshes (by traversal index) that no camera of this page ever sees
                                   (lists are made by home-3d/analyze.cjs and stored in home-3d/hidden.js)
   H3.mergeStatic(root, keep)      merge every static mesh under root into one mesh per material (the subtrees in keep,
                                   which move, are left alone); the merged meshes and the static groups stop updating
                                   their matrices every frame
   Must run before H3.prepFade (fading clones the materials). */
(function(){
'use strict';
const T = window.THREE, H3 = window.H3;

// Home's closest machine view is still several feet away. Keep the same
// profiles and datums, with fewer samples on curves and small hardware.
H3.shop = function*(name,opts){
  const k=H3.kit, shop=Object.create(k);
  const saw=name==='saw-line';
  const limit=saw ? .75 : 1.25;
  const geometry={...T,
    TorusGeometry:class extends T.TorusGeometry {
      constructor(r,t,a,b,arc){ super(r,t,Math.min(a||12,5),Math.min(b||48,r<2?12:24),arc); }
    },
    ExtrudeGeometry:class extends T.ExtrudeGeometry {
      constructor(shape,o={}){
        super(shape,{...o,curveSegments:Math.min(o.curveSegments||12,saw?2:1),bevelSegments:1});
      }
    }
  };
  shop.cyl=(r,len,axis,n,top)=>k.cyl(r,len,axis,Math.min(n||24,r<1?6:r<3?10:14),top);
  shop.lathe=(profile,n)=>k.lathe(profile,Math.min(n||32,12));
  shop.rbox=(w,h,d)=>new T.BoxGeometry(w,h,d);
  shop.extrude=(shape,d,o)=>k.extrude(shape,d,{...o,curveSegments:2,bevelSegments:1});
  shop.tube=(pts,r,o)=>k.tube(pts,r,{...o,segments:Math.min(o?.segments||48,Math.max(6,pts.length*2)),radial:r<.5?4:6});
  // Do not upload print-resolution decals for parts a few pixels across.
  shop.canvas=(w,h,draw)=>{
    if(Math.max(w,h)<=256)return k.canvas(w,h,draw);
    // Keep the wide cabinet logo sharp through the monitor close-up.
    const scale=(saw && w>2000 && h>256 ? 1024 : 256)/Math.max(w,h);
    return k.canvas(Math.ceil(w*scale),Math.ceil(h*scale),g=>{
      g.scale(scale,scale);draw(g,w,h);
    });
  };
  shop.mesh=(g,m,x,y,z,parent,cast,recv)=>{
    const p=g.parameters;
    const small=p && (g.type==='CylinderGeometry' ?
      Math.max(p.radiusTop*2,p.radiusBottom*2,p.height)<limit :
      g.type==='BoxGeometry' && Math.max(p.width,p.height,p.depth)<limit ||
      g.type==='CircleGeometry' && p.radius*2<limit);
    return k.mesh(g,m,x,y,z,small?null:parent,cast,recv);
  };
  const model=yield* APS3D.models[name](geometry,shop,opts);
  // The bridge's warning labels and small inventory stickers would each
  // need their own texture and draw call even when only a few pixels wide.
  const labels=[];
  const materials=new Map();
  model.group.traverse(o=>{
    const m=o.material;
    if(!saw && m?.map && o.geometry?.type==='PlaneGeometry'){
      const {width,height}=o.geometry.parameters;
      if(Math.max(width,height)<6) labels.push(o);
    }
    if(!m?.isMeshStandardMaterial || m===model.cabinet?.parts.screen.material)return;
    if(!materials.has(m)){
      const simple=new T.MeshStandardMaterial().copy(m);
      simple.normalMap=simple.bumpMap=simple.roughnessMap=simple.metalnessMap=null;
      // Keep factory paint and indicator lights when simplifying the finish.
      materials.set(m,simple);
    }
    o.material=materials.get(m);
  });
  labels.forEach(o=>o.removeFromParent());
  return model;
};

H3.applyHide = function(root, list){
  if(!list || !list.length) return 0;
  const meshes = []; root.traverse(o=>{ if(o.isMesh) meshes.push(o); });
  const set = new Set(list); let n = 0;
  meshes.forEach((m,i)=>{ if(set.has(i) && m.parent){ m.parent.remove(m); n++; } });
  return n;
};

function attr(g, name, n, size, fill){ const a = g.attributes[name]; if(a && a.itemSize === size) return a.array;
  const out = new Float32Array(n*size); if(a){ for(let i=0;i<n;i++) for(let k=0;k<size;k++) out[i*size+k] = k < a.itemSize ? a.array[i*a.itemSize+k] : 1; } else if(fill) out.fill(fill); return out; }

/* materials that look the same (the models make many identical copies) share one merged mesh */
const TEX = ['map','emissiveMap','normalMap','bumpMap','roughnessMap','metalnessMap','alphaMap','aoMap','clearcoatMap','envMap'];
const NUM = ['opacity','roughness','metalness','clearcoat','clearcoatRoughness','emissiveIntensity','bumpScale','envMapIntensity','side','transparent','depthWrite','depthTest','polygonOffset','polygonOffsetFactor','polygonOffsetUnits','flatShading','vertexColors','toneMapped','visible','alphaTest','wireframe','fog','sheen','transmission','ior','reflectivity','specularIntensity'];
function sig(m,tint){ const a = [m.type]; if(m.color && !tint) a.push(m.color.getHexString()); if(m.emissive) a.push(m.emissive.getHexString());
  NUM.forEach(k=>{ if(m[k] !== undefined) a.push(typeof m[k] === 'number' ? Math.round(m[k]*1000) : String(m[k])); });
  TEX.forEach(k=>a.push(m[k] ? m[k].uuid : '-')); if(m.normalScale) a.push(m.normalScale.x); if(m.onBeforeCompile !== T.Material.prototype.onBeforeCompile) a.push(m.uuid); return a.join(','); }

H3.mergeStatic = function(root, keep){
  keep = keep || new Set(); if(!root || root.isMesh) return null;
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert(), m4 = new T.Matrix4(), buckets = new Map(), gone = [];
  const visit = (o, vis)=>{
    if(o !== root && keep.has(o)) return;
    vis = vis && o.visible;
    if(o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && vis && o.onBeforeRender === T.Object3D.prototype.onBeforeRender && o.geometry && o.geometry.attributes.position){ add(o); }
    o.children.slice().forEach(c=>visit(c, vis)); };
  function add(o){
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if(mats.some(m=>!m || m.isShaderMaterial || m.onBeforeCompile !== T.Material.prototype.onBeforeCompile)) return;
    // Preserve shared vertices for whole, single-material meshes. Keep the
    // expanded path for material ranges and per-face normal generation.
    const indexed = o.geometry.index && o.geometry.attributes.normal && !Array.isArray(o.material);
    const g = o.geometry.index && !indexed ? o.geometry.toNonIndexed() : o.geometry.clone();
    m4.multiplyMatrices(inv, o.matrixWorld); g.applyMatrix4(m4);
    if(!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count, flip = m4.determinant() < 0;
    const groups = Array.isArray(o.material) && g.groups.length ? g.groups : [{start:0, count:n, materialIndex:0}];
    groups.forEach(gr=>{ const mat = mats[gr.materialIndex || 0]; if(!mat) return;
      // Equal paint finishes can share a draw. Preserve linear RGB per vertex.
      const tint = mat.type==='MeshStandardMaterial' && !mat.vertexColors && !mat.transparent && !TEX.some(k=>mat[k]);
      const key = sig(mat,tint)+'|'+o.castShadow+'|'+o.receiveShadow+'|'+o.renderOrder;
      let b = buckets.get(key); if(!b){ b = {mat, tint, cast:o.castShadow, recv:o.receiveShadow, ro:o.renderOrder, vertices:0, indices:[], indexed:false, pos:[], nor:[], uv:[], c:[]}; buckets.set(key, b); }
      const P = g.attributes.position.array, N = attr(g, 'normal', n, 3), U = TEX.some(k=>mat[k]) && attr(g, 'uv', n, 2, 0), C = mat.vertexColors ? attr(g, 'color', n, 3, 1) : null;
      const s = gr.start, e = Math.min(n, gr.start + gr.count);
      const offset = b.vertices;
      b.vertices += e-s;
      const count = indexed ? g.index.count : e-s;
      b.indexed ||= !!indexed || flip;
      for(let i=0;i<count;i++){
        const j = flip && i%3 ? i + (i%3===1 ? 1 : -1) : i;
        b.indices.push(offset + (indexed ? g.index.getX(j) : j));
      }
      const take = (arr,size)=>arr.subarray(s*size,e*size);
      b.pos.push(take(P,3)); b.nor.push(take(N,3)); if(U) b.uv.push(take(U,2)); if(C) b.c.push(take(C,3));
      if(tint) b.c.push(mat.color); });
    g.dispose(); gone.push(o);
  }
  visit(root, true);
  gone.forEach(o=>o.parent && o.parent.remove(o));
  const cat = a=>{ let n = 0; a.forEach(x=>n += x.length); const out = new Float32Array(n); let i = 0; a.forEach(x=>{ out.set(x, i); i += x.length; }); return out; };
  buckets.forEach(b=>{ const q = new T.BufferGeometry(); q.setAttribute('position', new T.BufferAttribute(cat(b.pos), 3)); q.setAttribute('normal', new T.BufferAttribute(cat(b.nor), 3)); if(b.uv.length) q.setAttribute('uv', new T.BufferAttribute(cat(b.uv), 2));
    if(b.tint && b.c.some(color=>!color.equals(b.mat.color))){
      // Only mixed batches need an additional GPU buffer.
      const colors=new Float32Array(b.vertices*3);
      let offset=0;
      b.c.forEach((color,i)=>{
        const end=offset+b.pos[i].length;
        for(;offset<end;offset+=3)color.toArray(colors,offset);
      });
      q.setAttribute('color',new T.BufferAttribute(colors,3));
      b.mat=b.mat.clone(); b.mat.color.set(0xffffff); b.mat.vertexColors=true;
    }else if(b.mat.vertexColors) q.setAttribute('color', new T.BufferAttribute(cat(b.c), 3));
    if(b.indexed) q.setIndex(b.indices);
    q.computeBoundingSphere(); q.computeBoundingBox();
    const m = new T.Mesh(q, b.mat); m.castShadow = b.cast; m.receiveShadow = b.recv; m.renderOrder = b.ro; m.matrixAutoUpdate = false; m.updateMatrix(); root.add(m); });
  // groups that only hold merged (static) things no longer need their matrices recomputed every frame
  const freeze = o=>{ if(o !== root && keep.has(o)) return; if(o !== root){ o.updateMatrix(); o.matrixAutoUpdate = false; } o.children.forEach(freeze); };
  freeze(root);
  return {before:gone.length, after:buckets.size};
};
})();

/* home-3d/optimize.js : make the big models cheaper to draw, from outside the model files (the models are not changed).
   H3.applyHide(root, list)        remove the meshes (by traversal index) that no camera of this page ever sees
                                   (lists are made by home-3d/analyze.cjs and stored in home-3d/hidden.js)
   H3.mergeStatic(root, keep)      merge every static mesh under root into one mesh per material (the subtrees in keep,
                                   which move, are left alone); the merged meshes and the static groups stop updating
                                   their matrices every frame
   Must run before H3.prepFade (fading clones the materials). */
(function(){
'use strict';
const T = window.THREE, H3 = window.H3;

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
function sig(m){ const a = [m.type]; if(m.color) a.push(m.color.getHexString()); if(m.emissive) a.push(m.emissive.getHexString());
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
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    m4.multiplyMatrices(inv, o.matrixWorld); g.applyMatrix4(m4);
    if(!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count, flip = m4.determinant() < 0;
    const groups = Array.isArray(o.material) && g.groups.length ? g.groups : [{start:0, count:n, materialIndex:0}];
    groups.forEach(gr=>{ const mat = mats[gr.materialIndex || 0]; if(!mat) return;
      const col = !!mat.vertexColors, key = sig(mat)+'|'+o.castShadow+'|'+o.receiveShadow+'|'+o.renderOrder+'|'+col;
      let b = buckets.get(key); if(!b){ b = {mat, cast:o.castShadow, recv:o.receiveShadow, ro:o.renderOrder, col, pos:[], nor:[], uv:[], c:[]}; buckets.set(key, b); }
      const P = g.attributes.position.array, N = attr(g, 'normal', n, 3), U = attr(g, 'uv', n, 2, 0), C = col ? attr(g, 'color', n, 3, 1) : null;
      const s = gr.start, e = Math.min(n, gr.start + gr.count);
      const take = (arr, size)=>{ const out = arr.slice(s*size, e*size); if(flip){ for(let t=0;t<out.length;t+=3*size){ for(let k=0;k<size;k++){ const a = out[t+size+k]; out[t+size+k] = out[t+2*size+k]; out[t+2*size+k] = a; } } } return out; };
      b.pos.push(take(P,3)); b.nor.push(take(N,3)); b.uv.push(take(U,2)); if(C) b.c.push(take(C,3)); });
    g.dispose(); gone.push(o);
  }
  visit(root, true);
  gone.forEach(o=>o.parent && o.parent.remove(o));
  const cat = a=>{ let n = 0; a.forEach(x=>n += x.length); const out = new Float32Array(n); let i = 0; a.forEach(x=>{ out.set(x, i); i += x.length; }); return out; };
  buckets.forEach(b=>{ const q = new T.BufferGeometry(); q.setAttribute('position', new T.BufferAttribute(cat(b.pos), 3)); q.setAttribute('normal', new T.BufferAttribute(cat(b.nor), 3)); q.setAttribute('uv', new T.BufferAttribute(cat(b.uv), 2));
    if(b.col) q.setAttribute('color', new T.BufferAttribute(cat(b.c), 3));
    q.computeBoundingSphere(); q.computeBoundingBox();
    const m = new T.Mesh(q, b.mat); m.castShadow = b.cast; m.receiveShadow = b.recv; m.renderOrder = b.ro; m.matrixAutoUpdate = false; m.updateMatrix(); root.add(m); });
  // groups that only hold merged (static) things no longer need their matrices recomputed every frame
  const freeze = o=>{ if(o !== root && keep.has(o)) return; if(o !== root){ o.updateMatrix(); o.matrixAutoUpdate = false; } o.children.forEach(freeze); };
  freeze(root);
  return {before:gone.length, after:buckets.size};
};
})();

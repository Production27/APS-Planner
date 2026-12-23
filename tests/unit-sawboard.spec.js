const {test, expect} = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

test.beforeEach(async ({page}) => {
  // Use the real geometry and timeline, with no WebGL context or GPU.
  const root = path.resolve(__dirname, '../src/home3d');
  const scripts = ['three.min.js', 'kit.js',
    ...fs.readdirSync(path.join(root,'models')).filter(f=>f.endsWith('.js')).map(f=>'models/'+f),
    'stage.js', 'optimize.js', 'hidden.js', 'scenes.js'];
  await page.addInitScript(() => { Element.prototype.requestPointerLock = () => {}; });
  await page.goto('about:blank');
  await page.setContent('<body style="--red:#be2428"><canvas></canvas></body>');
  await page.addScriptTag({content:'const homeRoot=document.body; window.APS3D={};\n' +
    scripts.map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n;\n')});
  await page.evaluate(()=>{
    H3.scene = new THREE.Scene();
    H3.floor = new THREE.Mesh();
    H3.kit = APS3D.createKit(THREE);
    H3.renderer = {domElement:document.querySelector('canvas'), info:{programs:[]}};
    H3.light = ()=>{};
    H3.render = H3.updateMatrices;
    H3.manual = true;
    H3S.boot();
    H3S.rest(3);
  });
});

test('Cut keeps the offcut on the infeed after completing or interrupting Panel', async ({page}) => {
  const {gaps,screenY} = await page.evaluate(()=>{
    const {cut,saw} = H3S.O;
    const gaps = [];
    for(const interrupted of [false,true]){
      H3S.forward(4);
      H3.seek(interrupted ? 550 : H3.total());
      H3.finishNow();
      H3S.forward(3);
      for(const t of [3900, 5000, 6100]){
        H3.seek(t);
        if(cut.group.visible && cut.rest.visible)
          gaps.push(new THREE.Box3().setFromObject(cut.rest).min.y - saw.dims.deckTop);
      }
      H3.finishNow();
    }
    return {gaps,screenY:H3S.O.cab.parts.screen.getWorldPosition(new THREE.Vector3()).y};
  });
  expect(gaps).toEqual([0,0,0,0,0,0]);
  expect(screenY).toBeCloseTo(59.8,5);
});

test('Cut keeps stock against the moving pusher and fence, then cuts through both lower corners', async ({page})=>{
  const result=await page.evaluate(()=>{
    const {saw,cut}=H3S.O;
    const bounds=o=>new THREE.Box3().setFromObject(o,true);
    H3S.forward(3);
    const feed=[];
    for(const time of [1850,2230,2580,2930]){
      H3.seek(time);
      const board=bounds(cut.stock);
      feed.push([board.min.x-bounds(saw.table.parts.pusher).max.x,
        ...['infeed','saw','outfeed'].map(key=>board.min.y-saw.dims.deckTop-saw.parts[key].position.y),
        board.min.z-saw.group.position.z-saw.table.dims.fenceFaceZ]);
    }
    H3.seek(3860);
    const blade=saw.saw.parts.blade.getWorldPosition(new THREE.Vector3());
    const stock=bounds(cut.stock);
    const radius=Math.max(...[stock.min.z,stock.max.z].map(z=>Math.hypot(z-blade.z,stock.min.y-blade.y)));
    return {feed,radius,kerf:[bounds(cut.rest).max.x,blade.x,bounds(cut.fresh).min.x]};
  });
  for(const gap of result.feed.flat()) expect(Math.abs(gap)).toBeLessThan(.001);
  expect(result.radius).toBeLessThan(6);
  const [left,x,right]=result.kerf;
  expect(left).toBeLessThan(x);
  expect(right).toBeGreaterThan(x);
  expect((left+right)/2).toBeCloseTo(x,4);
});

test('Panel rides the rollers and the fork blades engage inside the six-inch gap', async ({page})=>{
  const result=await page.evaluate(()=>{
    H3S.rest(4);
    H3.updateMatrices();
    const {frame,wall}=H3S.O;
    const bed=new THREE.Box3().setFromObject(wall.parts.plates,true).min.y-frame.dims.wheelTop;
    H3S.forward(5);
    const {fork,bunk}=H3S.O;
    const samples=[];
    for(const ms of [1800,2150,2600,3250]){
      H3.seek((1230+ms)/1.15);
      const p=new THREE.Vector3(),box=new THREE.Box3();
      fork.parts.forks.traverse(mesh=>{
        if(!mesh.isMesh)return;
        const a=mesh.geometry.attributes.position;
        for(let i=0;i<a.count;i++){
          p.fromBufferAttribute(a,i).applyMatrix4(mesh.matrixWorld).sub(bunk.group.position);
          if(p.x>=-97.125/2)box.expandByPoint(p);
        }
      });
      samples.push([box.min.y,box.max.y,box.max.x]);
    }
    return {bed,samples};
  });
  expect(result.bed).toBeCloseTo(0,4);
  for(const [i,[low,high,reach]] of result.samples.entries()){
    expect(low).toBeGreaterThan(9);
    expect(reach).toBeGreaterThan(-4);
    if(i===0)expect(high).toBeLessThan(15);
    else expect(high).toBeCloseTo(15,4);
  }
});

test('Deliver carries the bunk under the Potain block and keeps its falls overhead', async ({page})=>{
  const samples=await page.evaluate(()=>{
    const build=APS3D.models['hup-40-30'];
    let crane;
    APS3D.models['hup-40-30']=(...args)=>crane=build(...args);
    H3S.rest(4);
    H3S.forward(5);
    const {site,bunk}=H3S.O;
    return [7450,7900,8490].map(ms=>{
      H3.seek(ms);
      const {hook,falls}=crane.parts;
      const block=hook.getWorldPosition(new THREE.Vector3());
      const ropes=new THREE.Box3().setFromObject(falls,true);
      const load=bunk.group.position;
      return {attached:site.crane.visible && site.loops.visible && hook===site.hook,
        offset:block.sub(load).toArray(),eye:site.loops.position.y-load.y+crane.seat,
        top:ropes.max.y,bottom:ropes.min.y-load.y};
    });
  });
  for(const {attached,offset:[x,y,z],eye,top,bottom} of samples){
    expect(attached).toBe(true);
    expect(x).toBeCloseTo(0,4);
    expect(z).toBeCloseTo(0,4);
    expect(y).toBeCloseTo(eye,4);
    expect(bottom).toBeCloseTo(y,4);
    expect(top).toBeCloseTo(1500,3);
  }
});

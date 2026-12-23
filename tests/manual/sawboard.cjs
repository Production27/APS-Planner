// npm run build && node tests/manual/sawboard.cjs [output-directory]
// Drive the built Home renderer through the same change() calls as home-scene.ts.
const { chromium } = require('playwright');
const fs = require('node:fs');
const dir = process.argv[2] || 'test-results/home3d-sawboard';
fs.mkdirSync(dir, {recursive:true});
const bundle = fs.readFileSync('dist/home3d.js','utf8')
  .replace(/(\w+)\.H3\.init\(/, 'globalThis.probe=$1;$1.H3.init(');

async function run(browser, width, height, repeat) {
  const page = await browser.newPage({viewport:{width,height}});
  await page.addInitScript(() => { Element.prototype.requestPointerLock = () => {}; });
  await page.goto('about:blank');
  await page.setContent('<style>body{margin:0;--red:#be2428}canvas{position:absolute;width:100%;height:100%}</style><div><canvas></canvas></div>');
  await page.addScriptTag({content:bundle});
  const gpu = await page.evaluate(()=>{
    teamSyncPicture.start(document.querySelector('canvas'),2,()=>{});
    const gl=probe.H3.renderer.getContext();
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
  });
  if (!repeat) console.log(width,gpu);
  await page.waitForFunction(()=>probe.H3S.isReady(5));
  const results = await page.evaluate(async repeat=>{
    const {H3:h,H3S:{O},THREE:T}=probe;
    const c=O.cut, feed=O.saw.parts.infeed, canvas=h.renderer.domElement;
    const boards=[c.stock,c.rest,c.fresh,...c.stack.children];
    const rows=[], images={}, box=new T.Box3(), pos=new T.Vector3();
    const sheet=document.createElement('canvas'), ctx=sheet.getContext('2d');
    const w=640, height=Math.round(w*canvas.height/canvas.width);
    sheet.width=w*2;sheet.height=height*3;
    let route, frame, shot, failures=0, samples=0;
    const render=h.render;
    h.render=rest=>{
      render(rest);
      const top=O.saw.dims.deckTop+feed.getWorldPosition(pos).y-feed.userData.y0;
      const pieces=boards.map(b=>{
        let visible=true;
        for(let p=b;p;p=p.parent) visible &&=p.visible;
        const draws=[];
        b.traverse(o=>{
          for(const m of [o.material].flat()) if(m) draws.push([o.id,o.visible,o.renderOrder,
            m.depthTest,m.depthWrite,m.transparent,m.opacity,o.frustumCulled]);
        });
        b.getWorldPosition(pos);
        box.setFromObject(b);
        const gap=box.min.y-top;
        if(visible && (b===c.rest || b===c.stock) && Math.abs(gap)>.001) frame.bad++;
        return [b.id,b.parent.id,visible,b.renderOrder,pos.toArray(),box.min.toArray(),box.max.toArray(),gap,draws];
      });
      frame.frames++;samples++;
      const time=h.held?.t;
      if(!repeat) rows.push([route,time,top,h.size.pr,h.camera.near,h.camera.far,h.lastRender.shadow,pieces]);
      if(!repeat && route==='panel-number' && shot<6 && (time??(shot===5?Infinity:0))>=[3820,3920,4600,5300,6100,6150][shot]){
        const x=shot%2*w,y=Math.floor(shot/2)*height;
        ctx.drawImage(canvas,x,y,w,height);
        ctx.fillStyle='#20242a';ctx.fillRect(x,y,110,30);
        ctx.fillStyle='white';ctx.font='16px sans-serif';ctx.fillText(time==null?'Rest':Math.round(time)+' ms',x+10,y+21);
        if(shot===3) images.zoom=canvas.toDataURL();
        shot++;
      }
    };
    h.manual=true;
    const paths={};
    async function play(name,index,mode='forward',until=Infinity){
      route=name;shot=0;frame=paths[name]={frames:0,bad:0};
      teamSyncPicture.change(index,mode);
      // One render and measurement per simulation frame, including the final still.
      for(let i=0;h.held && i*1000/30<=until;i++){
        h.held.t=i*1000/30;
        h.seek(h.held.t);
        if(i%60===0) await new Promise(requestAnimationFrame);
      }
      if(frame.bad) failures++;
    }
    await play('first',3);
    await play('panel',4);
    await play('panel-number',3);
    await play('replay',3,'replay');
    await play('panel-again',4);
    await play('back',3,'jump');
    for(const i of [0,1,2,5,6]){
      await play('leave-for-'+(i+1),i,i===0?'replay':'forward');
      await play('number-from-'+(i+1),3);
    }
    await play('partial-cut',3,'forward',4200);
    await play('click-again',3);
    await play('partial-panel',4,'forward',200+repeat*300);
    await play('interrupt-panel',3);
    await play('partial-replay',3,'replay',1900);
    await play('interrupt-cut',4);
    await play('design',2,'jump');
    await play('later',3);
    if(!repeat) images.sheet=sheet.toDataURL();
    return {paths,images,failures,samples,rows};
  },repeat);
  await page.close();
  console.log(width,repeat,results.samples,Object.entries(results.paths).filter(([,v])=>v.bad));
  if(results.failures) process.exitCode=1;
  for(const [name,image] of Object.entries(results.images))
    fs.writeFileSync(dir+'/'+name+'-'+width+'.png',Buffer.from(image.split(',')[1],'base64'));
  if(!repeat) fs.writeFileSync(dir+'/frames-'+width+'.json',JSON.stringify(results.rows));
}
(async()=>{
  const browser=await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-gpu','--ignore-gpu-blocklist','--use-gl=angle']});
  try {
    for(let i=0;i<3;i++) for(const [w,h] of [[1920,945],[1366,650]]) await run(browser,w,h,i);
  } finally { await browser.close(); }
})();


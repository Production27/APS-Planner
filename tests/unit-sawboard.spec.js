const {test, expect} = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

test('Cut keeps the offcut on the infeed after completing or interrupting Panel', async ({page}) => {
  // Use the real geometry and timeline, with no WebGL context or GPU.
  const root = path.resolve(__dirname, '../src/home3d');
  const scripts = ['three.min.js', 'kit.js',
    ...fs.readdirSync(path.join(root,'models')).filter(f=>f.endsWith('.js')).map(f=>'models/'+f),
    'stage.js', 'optimize.js', 'hidden.js', 'scenes.js'];
  await page.setContent('<body style="--red:#be2428"><canvas></canvas></body>');
  await page.addScriptTag({content:'const homeRoot=document.body; window.APS3D={};\n' +
    scripts.map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n;\n')});
  const gaps = await page.evaluate(()=>{
    H3.scene = new THREE.Scene();
    H3.kit = APS3D.createKit(THREE);
    H3.renderer = {domElement:document.querySelector('canvas'), info:{programs:[]}};
    H3.light = ()=>{};
    H3.render = H3.updateMatrices;
    H3.manual = true;
    H3S.boot();
    H3S.rest(3);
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
    return gaps;
  });
  expect(gaps).toEqual([0,0,0,0,0,0]);
});

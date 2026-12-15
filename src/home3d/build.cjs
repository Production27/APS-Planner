// Keep v12's script order and private globals. Three's UMD build registers
// on globalThis, so give it a private target too.
const fs = require('node:fs');
const read = name => fs.readFileSync(__dirname + '/' + name + '.js', 'utf8');
const models = ['wall-panel','plan-sheet','building-frame','proposal','office-desk',
  'easyframe-table','easyframe-cabinet','miter-saw','saw-line','framing-line',
  'bunk','forklift','truck-rig','job-site'];
const scripts = ['kit', ...models.map(m => 'models/' + m), 'stage','optimize','hidden','scenes'];
const source = `
const lib = {};
(function(globalThis, exports, module, define){
${read('three.min')}
})(lib);
function createScene(homeRoot) {
  const APS3D = {};
  const window = { APS3D, THREE: lib.THREE, requestIdleCallback: globalThis.requestIdleCallback,
    get devicePixelRatio(){ return globalThis.devicePixelRatio; } };
  ${scripts.map(read).join('\n;\n')}
  return window;
}
${read('runtime')}`;
const result = require('esbuild').transformSync(source, {format:'iife', minify:true, legalComments:'inline'});
fs.writeFileSync('dist/home3d.js', result.code);

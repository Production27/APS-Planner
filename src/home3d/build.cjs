// Keep the model registry and Three private to Home.
const fs = require('node:fs');
// These assemblies are never constructed on Home. Fail the build if a
// model refresh moves the boundaries instead of shipping a partial model.
function read(name) {
  let source = fs.readFileSync(__dirname + '/' + name + '.js', 'utf8');
  function omit(start, end, tail = '') {
    const i = source.indexOf(start), j = end ? source.indexOf(end, i) : source.length;
    if (i < 0 || j <= i) throw Error('Check Home model boundaries in ' + name);
    source = source.slice(0, i) + tail + source.slice(j);
  }
  if (name === 'models/hup-40-30') omit('// Full crane', null, '};');
  if (name === 'models/framing-line') omit("APS3D.models['shop-crane']", "APS3D.models['framing-gantry']");
  if (name === 'models/framing-line') omit('  const slopeTop =', '  // optional framed wall panel');
  if (name === 'models/easyframe-cabinet') {
    omit('  function jobs(row)', '  const ROWS =');
    omit("    if(opts.screen!=='cutlist')", '    const F =');
  }
  if (name === 'models/miter-saw') omit('  if(opts.merge!==false)(function mergeStatic()', '  // The shop photos show');
  return source;
}
const models = ['wall-panel','plan-sheet','building-frame','proposal','office-desk',
  'easyframe-table','easyframe-cabinet','miter-saw','saw-line','framing-line',
  'bunk','hup-40-30','forklift','truck-rig','job-site'];
const scripts = ['kit', ...models.map(m => 'models/' + m), 'stage','optimize','hidden','scenes'];
// The pinned r160 UMD file ends in a comma-separated export list.
// Expose only members used by our scripts so esbuild can remove unused
// classes (loaders, audio, animation mixers, etc.) without changing Three.
const home = scripts.map(read).join('\n;\n');
function three() {
  const umd = read('three.min');
  const start = umd.indexOf('"use strict";const e="160"');
  const end = umd.indexOf(',t.ACESFilmicToneMapping=');
  const exports = umd.slice(end+1, umd.lastIndexOf('}));'))
    .split(/,(?=t\.(?:[A-Z]\w*|_SRGBAFormat|createCanvasElement|sRGBEncoding)=)/);
  if (start < 0 || end < start || exports.length !== 416) throw Error('Check Three r160 exports');
  const used = new Set([...home.matchAll(/\b(?:T|THREE)\.(\w+)/g)].map(m=>m[1]));
  const members = exports.filter(e=>used.has(e.slice(2,e.indexOf('='))))
    .map(e=>e.slice(2).replace('=', ':'));
  const license = umd.match(/\/\*\*[^]*?\*\//)[0];
  const module = license + '\n' + umd.slice(start,end) + ';export const THREE={' + members.join(',') + '};';
  return require('esbuild').transformSync(module, {format:'iife', globalName:'lib',
    treeShaking:true, legalComments:'inline'}).code;
}
const source = `
${three()}
function createScene(homeRoot) {
  const APS3D = {};
  const window = { APS3D, THREE: lib.THREE, requestIdleCallback: globalThis.requestIdleCallback,
    get devicePixelRatio(){ return globalThis.devicePixelRatio; } };
  ${home}
  return window;
}
${read('runtime')}`;
const result = require('esbuild').transformSync(source, {format:'iife', treeShaking:true, minify:true, legalComments:'inline'});
fs.mkdirSync('dist', { recursive: true });   // a clean checkout has no dist yet
fs.writeFileSync('dist/home3d.js', result.code);

const hash = require('node:crypto').createHash('sha256').update(result.code).digest('hex').slice(0, 20);
require('esbuild').buildSync({
  entryPoints: ['src/main.ts'], bundle: true, minify: true, outfile: 'dist/app.bundle.js',
  format: 'iife', jsx: 'automatic', jsxImportSource: 'preact',
  define: { HOME3D_HASH: JSON.stringify(hash) }
});

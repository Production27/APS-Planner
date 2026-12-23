// node tests/manual/compare.cjs [before|after] after npm run build.
// _compare/before holds the original index, assets and both original bundles.
const fs = require('node:fs');
const { gzipSync } = require('node:zlib');
const { chromium } = require('playwright');
const names = ['bid','sold','design','cut','panel','deliver','billing'];

async function scenes(page, file, dir) {
  await page.addInitScript(() => {
    Element.prototype.requestPointerLock = () => {};
    let seed = 42;
    Math.random = () => (seed = Math.imul(seed,1664525)+1013904223 >>> 0) / 4294967296;
  });
  await page.goto('about:blank');
  await page.setContent('<style>body{margin:0;--red:#be2428}canvas{width:1366px;height:700px}</style><div><canvas></canvas></div>');
  const bundle = fs.readFileSync(file,'utf8')
    .replace(/(\w+)\.H3\.init\(/, 'globalThis.probe=$1;$1.H3.init(');
  await page.addScriptTag({content:bundle});
  const rows = [];
  for (const [i,name] of names.entries()) {
    const {png,...row} = await page.evaluate(({i,capture}) => {
      const canvas = document.querySelector('canvas');
      const start = performance.now();
      if (!i) {
        teamSyncPicture.start(canvas,0,()=>{});
        teamSyncPicture.stop(); // cancel background construction for sequential timings
      }
      const {H3,H3S} = probe;
      H3S.rest(i);
      H3.render(true);
      const r = H3.renderer, gl = r.getContext();
      gl.finish();
      if (gl.isContextLost() || gl.getError()) throw Error('WebGL error at step '+i);
      return {startupMs:performance.now()-start, camera:{...H3.cam},
        calls:r.info.render.calls, triangles:r.info.render.triangles, ...r.info.memory,
        png:capture && canvas.toDataURL().split(',')[1]};
    },{i,capture:!!dir});
    if (dir) fs.writeFileSync(dir+'/'+name+'.png',Buffer.from(png,'base64'));
    rows.push({name,...row});
  }
  return rows;
}
module.exports = scenes;

async function run() {
  for (const label of process.argv[2] ? [process.argv[2]] : ['before','after']) {
    const before = label === 'before', dir = '_compare/'+label;
    const site = before ? dir : '_site', dist = before ? dir : 'dist';
    fs.mkdirSync(dir,{recursive:true});
    const files = {};
    for (const path of [site+'/index.html',dist+'/app.bundle.js',dist+'/home3d.js',
      ...['aps','bludorn'].map(n=>site+'/assets/'+n+'-board-bg.'+(before?'jpg':'webp'))]) {
      const data = fs.readFileSync(path);
      files[path] = {raw:data.length,gzip:gzipSync(data,{level:9}).length};
    }
    if (!before) {
      // Separate the markup and styles for comparison to the old external-script page.
      const html = fs.readFileSync(site+'/index.html','utf8');
      const shell = Buffer.from(html.replace(/<script data-app="[^"]+">[^]*?<\/script>/, '<script src="dist/app.bundle.js"></script>'));
      files.pageExcludingBundle = {raw:shell.length,gzip:gzipSync(shell,{level:9}).length};
    }
    const save = rows => fs.writeFileSync(dir+'/metrics.json',JSON.stringify({files,scenes:rows},null,2));
    console.table(files);
    if (process.argv.includes('--sizes')) {save([]); continue;}
    const browser = await chromium.launch({headless:true});
    try {
      const page = await browser.newPage({viewport:{width:1366,height:700}});
      const rows = await scenes(page,dist+'/home3d.js',dir);
      if (!before) {
        const baseline = JSON.parse(fs.readFileSync('_compare/before/metrics.json')).scenes;
        for (const [i,row] of rows.entries()) {
          if (JSON.stringify(baseline[i]?.camera) !== JSON.stringify(row.camera)) throw Error('Camera mismatch '+row.name);
          row.identicalPng = fs.readFileSync('_compare/before/'+row.name+'.png').equals(fs.readFileSync(dir+'/'+row.name+'.png'));
        }
      }
      console.table(rows);
      save(rows);
    } finally { await browser.close(); }
  }
}
if (require.main === module) run();

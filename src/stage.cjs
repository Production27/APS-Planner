// One response is the release boundary, including on the first
// (uncontrolled) navigation. No second request can cross a Pages deploy.
const fs = require('node:fs');
const { transformSync } = require('esbuild');
const { createHash } = require('node:crypto');
const version = process.env.GITHUB_SHA
  ? new Date().toISOString().slice(0,10)+'.'+process.env.GITHUB_SHA.slice(0,7)
  : fs.readFileSync('version.txt','utf8').trim();
const app = fs.readFileSync('dist/app.bundle.js','utf8');
const digest = createHash('sha256').update(app).digest('hex');
if (/<\/script/i.test(app)) throw Error('Unsafe inline script');
const html = fs.readFileSync('index.html','utf8').replace(/\r\n/g,'\n')
  .replace(/(?:<!-- The styles\.[^]*?-->\n)?(?:<link rel="stylesheet" href="styles\/[\w-]+\.css">\s*?\n)+/, links => {
    const css = [...links.matchAll(/href="([^"]+)"/g)].map(m => fs.readFileSync(m[1],'utf8')).join('\n')
      .replaceAll('url("../assets/','url("assets/');
    return '<style>'+transformSync(css,{loader:'css',minify:true,target:'es2020'}).code+'</style>\n';
  })
  .replace(/^const APP_VERSION = .*;$/m, "const APP_VERSION = '"+version+"';")
  .replace('<script src="dist/app.bundle.js"></script>', () =>
    '<script data-app="'+digest+'">'+app+'</script>');
if (html.includes('href="styles/')) throw Error('Check the style links in index.html');
if (!html.includes('data-app="'+digest+'"') || !html.includes("const APP_VERSION = '"+version+"';") ||
    !html.trimEnd().endsWith('</html>')) throw Error('Check site template');
const site = '_site/';
fs.mkdirSync(site+'dist',{recursive:true});
for (const path of ['assets/icons','assets/fonts','assets/aps-board-bg.webp','assets/bludorn-board-bg.webp',
  // Old tabs and saved pages still request these. Removable after 2027-02-01.
  'dist/app.bundle.js','assets/aps-board-bg.jpg','assets/bludorn-board-bg.jpg',
  'manifest.webmanifest','dist/home3d.js','sw.js','privacy','status']) {
  fs.cpSync(path,site+path,{recursive:true});
}
fs.writeFileSync(site+'index.html',html+'<!-- TeamSync complete -->\n');
fs.writeFileSync(site+'version.txt',version+'\n');

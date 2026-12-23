// node tests/manual/old-load.cjs from a built worktree with _compare/before.
// Recreate the old Pages layout without changing the working tree or baseline.
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync, spawnSync} = require('node:child_process');
const dir = fs.mkdtempSync(path.resolve('_compare/old-load-'));
const copy = (from,to) => fs.cpSync(from,path.join(dir,to),{recursive:true});
const write = (name,data) => {
  const file = path.join(dir,name);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,data);
};
const old = file => execFileSync('git',['show','f3db2fa:'+file],{maxBuffer:4*1024*1024});
for (const f of ['.github/status/check.mjs','.github/workflows/status.yml','.github/workflows/deploy.yml']) write(f,old(f));
for (const f of ['sw.js','version.txt','manifest.webmanifest','privacy/index.html','status/index.html']) write('_site/'+f,old(f));
copy('_compare/before/assets','_site/assets');
for (const file of ['app.bundle.js','home3d.js']) {
  copy('_compare/before/'+file,'_site/dist/'+file);
  copy('_compare/before/'+file,'dist/'+file);
}
const html = fs.readFileSync('_compare/before/index.html','utf8');
write('index.html',html);
write('_site/index.html',html.replace('dist/app.bundle.js"', 'dist/app.bundle.js?v='+old('version.txt').toString().trim()+'"'));
for (const f of ['tests/helpers.js','tests/site.spec.js','tests/offline.spec.js','.github/status/check.test.mjs']) copy(f,f);
// The old HTML references Google fonts. Keep all external names offline,
// including fetches from the service worker.
write('tests/playwright.config.js', `module.exports={
  testDir:'.', outputDir:'../test-results', reporter:'list',
  use:{headless:true,launchOptions:{
    args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']
  }}
};`);
console.log(dir);
const run = args => {
  const result = spawnSync(process.execPath,args,{cwd:dir,stdio:'inherit',env:{...process.env,TEAMSYNC_SITE:'_site'}});
  if(result.error) throw result.error;
  return result.status;
};
const status = run(['--test','.github/status/check.test.mjs']);
const specs = run([require.resolve('@playwright/test/cli'),'test','--config=tests/playwright.config.js','--workers=1','offline.spec.js','site.spec.js']);
console.log('Expected nonzero exits on f3db2fa', {status,specs});
process.exitCode = status || specs;

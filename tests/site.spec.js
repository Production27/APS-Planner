const fs = require('node:fs');
const { test, expect } = require('@playwright/test');

test('published release carries its exact code, compact styles, local fonts and backgrounds', async () => {
  const {validApp} = await import('../.github/status/check.mjs');
  const read = file => fs.readFileSync('_site/'+file,'utf8');
  const page = read('index.html');
  expect(validApp(page)).toBe(true);
  expect(page.includes(fs.readFileSync('dist/app.bundle.js','utf8'))).toBe(true);
  expect(read('dist/app.bundle.js')).toBe(fs.readFileSync('dist/app.bundle.js','utf8'));
  expect(page.includes("const APP_VERSION = '"+read('version.txt').trim()+"';")).toBe(true);
  const css = html => html.match(/<style>([^]*?)<\/style>/)[1];
  const files = fs.readdirSync('styles'), source = fs.readFileSync('index.html','utf8');
  for (const file of files) expect(source).toContain('href="styles/'+file+'"');
  expect(page).not.toContain('href="styles/');
  const written = files.map(file => fs.statSync('styles/'+file).size).reduce((a,b) => a+b);
  expect(css(page).length).toBeLessThan(written);
  expect(css(page).length).toBeGreaterThan(written/4);
  for (const path of ['index.html','privacy/index.html','status/index.html']) {
    expect(/fonts\.g(oogleapis|static)/.test(read(path))).toBe(false);
  }
  for (const name of ['aps','bludorn']) {
    const path = '_site/assets/'+name+'-board-bg';
    expect(fs.readFileSync(path+'.jpg').equals(fs.readFileSync('assets/'+name+'-board-bg.jpg'))).toBe(true);
    expect(fs.statSync(path+'.webp').size).toBeLessThan(100000);
  }
  const fonts = [...css(page).matchAll(/assets\/fonts\/[\w-]+\.woff2/g)];
  expect(fonts.length).toBe(2);
  for (const [font] of fonts) expect(read(font).slice(0,4)).toBe('wOF2');
  for (const font of ['ibm-plex-mono','public-sans']) {
    expect(read('assets/fonts/'+font+'-LICENSE.txt')).toMatch(/OPEN FONT LICENSE/i);
  }
});

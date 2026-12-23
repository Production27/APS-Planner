const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { APP_URL, seedSession, mockRoomWebSocket } = require('./helpers');

// src/main.ts puts on window only the names something outside the bundle's
// imports needs. A name dropped from there by mistake still typechecks and
// only fails when somebody clicks, so this checks every one.
const ROOT = path.resolve(__dirname, '..');
function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) return f.name === 'home3d' ? [] : sources(p);
    return /\.tsx?$/.test(f.name) ? [fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n').replace(/^ *\/\/.*$/gm, '')] : [];
  });
}

test('every name called from HTML or by its bare name is on window', async ({ page }) => {
  const src = sources(path.join(ROOT, 'src'));
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/<!--[^]*?-->/g, '');
  const functions = new Set();
  const variables = new Set();
  for (const text of [html, ...src]) {
    for (const m of text.matchAll(/\son[a-z]+="([^"\n]*)"/g)) {
      const code = m[1].replace(/' \+ .*? \+ '/g, '');
      for (const c of code.matchAll(/(?<![.\w])([A-Za-z_]\w*)\(/g)) if (c[1] !== 'if') functions.add(c[1]);
    }
    for (const m of text.matchAll(/removeHandlerName: '(\w+)'/g)) functions.add(m[1]);
    for (const block of text.matchAll(/^declare global \{\n([^]*?)^\}/gm)) {
      for (const m of block[1].matchAll(/^  function (\w+)/gm)) functions.add(m[1]);
      for (const m of block[1].matchAll(/^  (?:var|let|const) (\w+)/gm)) variables.add(m[1]);
    }
  }
  expect(functions.size).toBeGreaterThan(50);
  expect(variables.size).toBeGreaterThan(20);

  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.goto(APP_URL);
  const missing = await page.evaluate(({ functions, variables }) => {
    const known = (n) => { try { (0, eval)(n); return true; } catch (e) { return false; } };
    return functions.filter((n) => (0, eval)('typeof ' + n) !== 'function').concat(variables.filter((n) => !known(n)));
  }, { functions: [...functions], variables: [...variables] });
  expect(missing).toEqual([]);
});

const fs = require('node:fs');
const { test, expect } = require('@playwright/test');

test('Home defers cold navigation, honors the latest click and skips hidden plan uploads', async ({ page }) => {
  test.setTimeout(90000);
  await page.addInitScript(() => { Element.prototype.requestPointerLock = () => {}; });
  await page.goto('about:blank');
  await page.setContent('<div style="--red:#be2428"><canvas style="width:374px;height:281px"></canvas></div>');
  // Use the same private engine hook as manual/sawboard.cjs.
  const bundle = fs.readFileSync('_site/dist/home3d.js', 'utf8')
    .replace(/(\w+)\.H3\.init\(/, 'globalThis.probe=$1;$1.H3.init(');
  await page.addScriptTag({ content: bundle });
  const result = await page.evaluate(() => {
    window.plans = 0;
    const proto = WebGL2RenderingContext.prototype;
    const allocate = proto.texStorage2D;
    proto.texStorage2D = function (...args) {
      if (args[3] === 3072 && args[4] === 2048) window.plans++;
      return allocate.apply(this, args);
    };
    const canvas = document.querySelector('canvas');
    teamSyncPicture.start(canvas, 0, () => {});
    const { H3, H3S } = probe;
    const frames = H3.stats.frames;
    teamSyncPicture.change(5, 'forward');
    const held = !H3.isPlaying() && !H3S.O.rig && H3.stats.frames === frames;
    teamSyncPicture.change(1, 'jump');
    return { held, playing: H3.isPlaying() };
  });
  expect(result).toEqual({ held: true, playing: false });
  await page.waitForFunction(() => probe.H3S.isReady(5), null, { timeout: 75000 });
  expect(await page.evaluate(() => [plans, probe.H3.playLog.length])).toEqual([1, 0]);
});

test('all seven published Home scenes build and render', async ({ page }) => {
  test.setTimeout(180000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  const scenes = require('./manual/compare.cjs');
  const rows = await scenes(page, '_site/dist/home3d.js');
  expect(rows).toHaveLength(7);
  for (const row of rows) {
    expect(row.triangles, row.name).toBeGreaterThan(100);
    expect(row.calls, row.name).toBeGreaterThan(1);
  }
  // The same 1366 x 700 camera sequence as the manual comparison. These
  // include shadows and the cumulative resources uploaded by earlier steps.
  for (const [name, calls, triangles] of [
    ['bid', 28, 18000], ['cut', 295, 260000], ['panel', 272, 180000],
    ['deliver', 410, 155000], ['billing', 250, 45000],
  ]) {
    const row = rows.find(r => r.name === name);
    expect(row.calls, name).toBeLessThanOrEqual(calls);
    expect(row.triangles, name).toBeLessThanOrEqual(triangles);
  }
  expect(rows.at(-1).geometries).toBeLessThan(450);
  expect(rows.at(-1).textures).toBeLessThan(98);
  expect(errors).toEqual([]);
});

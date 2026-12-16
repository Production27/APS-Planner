const fs = require('node:fs');
const { test, expect } = require('@playwright/test');

test('Home defers cold navigation, honors the latest click and skips hidden plan uploads', async ({ page }) => {
  test.setTimeout(90000);
  await page.setContent('<div style="--red:#be2428"><canvas style="width:374px;height:281px"></canvas></div>');
  // Use the same private engine hook as manual/sawboard.cjs.
  const bundle = fs.readFileSync('dist/home3d.js', 'utf8')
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

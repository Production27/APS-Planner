// @ts-check
const { defineConfig } = require('@playwright/test');

// The office's clock everywhere, also on GitHub (UTC): the app works by the company's day.
process.env.TZ = 'America/Chicago';

// file:// for source or the exact staged CI page. Offline tests serve _site over localhost.
module.exports = defineConfig({
  testDir: '.',
  fullyParallel: true,
  reporter: 'list',
  use: {
    // Recording every test is most of what a run costs. When one fails, run just
    // that again with a recording: npm test -- --last-failed --trace=on
    trace: 'off',
    timezoneId: 'America/Chicago',
  },
  // A byte-perfect screenshot match is unrealistic even on the SAME OS/
  // browser build — font hinting and anti-aliasing jitter a small number
  // of pixels frame to frame regardless of any real content change (seen
  // directly: a Home-dashboard screenshot failed at a 1% pixel diff, then
  // passed on an identical re-run of the same commit). 2% absorbs that
  // noise while still catching an actual visible change, which produces
  // a far larger diff than rendering jitter ever does.
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.02 },
  },
});

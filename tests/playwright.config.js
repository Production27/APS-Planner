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
  // How much of a picture may differ: 0.05%, about 460 of 921,600 pixels. It was
  // 2%, which hid a moved heading and a changed page icon for ten days (and cards
  // shifted by 14 pixels); 0.2% still missed them on the Board. On GitHub, the only
  // place these compare, the pages came out the same ten times in a row.
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.0005 },
  },
});

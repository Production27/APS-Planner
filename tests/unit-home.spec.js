const path = require('path');
const { pathToFileURL } = require('url');
const { test, expect } = require('@playwright/test');

const FIXTURE_URL = pathToFileURL(path.resolve(__dirname, 'unit-fixture.html')).toString();

// Direct unit tests for the data builders Board and Reports share
// (src/views/home.ts; named for the Home widgets that used them first) — against the REAL built bundle (same approach as
// tests/unit-calendar.spec.js). These are pure
// functions (jobs/boardCards in, row arrays out), so the signed-in role is
// set and isFinishedColumnId() (still ambient — the real one stays in
// index.html) is stubbed directly in each test rather than needing the
// full app boot, same pattern as tests/unit-checklist.spec.js's
// getEffectiveRole()/getStoredUsername() stubs.
//
// All date math below is relative to the REAL current date (these
// functions call `new Date()` internally, not a passed-in "today") so
// the tests stay correct regardless of which day they actually run on.

function isoDaysFromNow(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  // LOCAL calendar date, not toISOString().slice(0, 10) — that's the UTC
  // date, which silently differs from "today" for hours at a time in any
  // timezone west of UTC (e.g. evenings in the US, where the UTC date has
  // already rolled to tomorrow). The app itself parses/compares every
  // date string as local midnight throughout (see toIsoDate() in
  // src/utils/date.ts, which this mirrors), so the test fixture needs to
  // agree with that or "today" here and "today" in the code under test
  // are silently one day apart.
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
}

test('buildHomeOverdueRows: separates overdue from due-soon, excludes finished columns and archived/invisible jobs, sorts overdue first then by date', async ({ page }) => {
  await page.goto(FIXTURE_URL);
  const result = await page.evaluate((dates) => {
    // A teammate sees only the jobs they are a member of.
    currentUserRole = 'editor'; viewAsRole = null; viewAsUsername = 'me';
    isFinishedColumnId = (colId) => colId === 'complete';
    jobs = [
      { id: 'j1', name: 'Overdue Job', archived: false, tasks: [] },
      { id: 'j2', name: 'Due Soon Job', archived: false, tasks: [] },
      { id: 'j3', name: 'Archived Job', archived: true, tasks: [] },
      { id: 'hidden-job', name: 'Hidden Job', archived: false, tasks: [] },
      { id: 'j5', name: 'Not Due Job', archived: false, tasks: [] },
    ];
    boardCards = [
      { id: 'c1', jobId: 'j1', column: 'active', due: dates.overdue },
      { id: 'c2', jobId: 'j2', column: 'active', due: dates.dueSoon },
      { id: 'c3', jobId: 'j3', column: 'active', due: dates.overdue },
      { id: 'c4', jobId: 'hidden-job', column: 'active', due: dates.overdue },
      { id: 'c5', jobId: 'j5', column: 'active', due: dates.farFuture },
      { id: 'c6', jobId: 'j1', column: 'complete', due: dates.overdue }, // finished column, excluded
    ];
    boardCards.forEach((c) => { c.customFields = { members: c.jobId === 'hidden-job' ? [] : ['me'] }; });
    return buildHomeOverdueRows().map((r) => ({ job: r.job.name, isOverdue: r.isOverdue }));
  }, { overdue: isoDaysFromNow(-2), dueSoon: isoDaysFromNow(3), farFuture: isoDaysFromNow(30) });

  expect(result).toEqual([
    { job: 'Overdue Job', isOverdue: true },
    { job: 'Due Soon Job', isOverdue: false },
  ]);
});

test('buildHomeOverdueRows: a card with no Due date uses its last stage finish; work whose last stage has ended never counts', async ({ page }) => {
  await page.goto(FIXTURE_URL);
  const result = await page.evaluate((dates) => {
    currentUserRole = 'admin'; viewAsRole = null; viewAsUsername = null;
    isFinishedColumnId = (colId) => colId === 'complete';
    const task = (id, start, finish) => ({ id, name: id, start, finish });
    jobs = [
      { id: 'j1', name: 'Wrapping Up', archived: false, tasks: [task('t1', dates.past, dates.soon)] },
      { id: 'j2', name: 'Far Off', archived: false, tasks: [task('t2', dates.past, dates.far)] },
      { id: 'j3', name: 'Schedule Ended', archived: false, tasks: [task('t3', dates.past, dates.yesterday)] },
      { id: 'j4', name: 'Late Due Date', archived: false, tasks: [task('t4', dates.past, dates.far)] },
      { id: 'j5', name: 'Undated', archived: false, tasks: [] },
      { id: 'j6', name: 'Ended With Due', archived: false, tasks: [task('t6', dates.past, dates.yesterday)] },
    ];
    boardCards = [
      { id: 'c1', jobId: 'j1', column: 'active' },
      { id: 'c2', jobId: 'j2', column: 'active' },
      { id: 'c3', jobId: 'j3', column: 'active' },
      { id: 'c4', jobId: 'j4', column: 'active', due: dates.past },
      { id: 'c5', jobId: 'j5', column: 'active' },
      { id: 'c6', jobId: 'j6', column: 'active', due: dates.past },
    ];
    return buildHomeOverdueRows().map((r) => ({ job: r.job.name, isOverdue: r.isOverdue }));
  }, { past: isoDaysFromNow(-10), yesterday: isoDaysFromNow(-1), soon: isoDaysFromNow(3), far: isoDaysFromNow(30) });

  expect(result).toEqual([
    { job: 'Late Due Date', isOverdue: true },
    { job: 'Wrapping Up', isOverdue: false },
  ]);
});

test('buildHomeStalledRows: uses a column\'s own stalledAfterDays, falling back to DEFAULT_STALLED_AFTER_DAYS, sorted longest-stalled first', async ({ page }) => {
  await page.goto(FIXTURE_URL);
  const result = await page.evaluate(() => {
    currentUserRole = 'admin'; viewAsRole = null; viewAsUsername = null;
    isFinishedColumnId = (colId) => colId === 'complete';
    BOARD_COLUMNS = [
      { id: 'bid', label: 'Bid', stalledAfterDays: 5 },
      { id: 'active', label: 'Active' }, // no override — uses the 14-day default
      { id: 'complete', label: 'Complete' },
    ];
    jobs = [
      { id: 'j1', name: 'Stalled Bid', archived: false, tasks: [] },
      { id: 'j2', name: 'Fresh Bid', archived: false, tasks: [] },
      { id: 'j3', name: 'Stalled Active', archived: false, tasks: [] },
    ];
    const now = Date.now();
    boardCards = [
      { id: 'c1', jobId: 'j1', column: 'bid', columnEnteredAt: now - 6 * 86400000 }, // 6 days > 5-day threshold
      { id: 'c2', jobId: 'j2', column: 'bid', columnEnteredAt: now - 2 * 86400000 }, // 2 days, not stalled
      { id: 'c3', jobId: 'j3', column: 'active', columnEnteredAt: now - 20 * 86400000 }, // 20 days > 14-day default
    ];
    return buildHomeStalledRows().map((r) => r.job.name);
  });

  expect(result).toEqual(['Stalled Active', 'Stalled Bid']);
});

test('buildHomeStalledRows: with 3+ cards in a column, raises the effective threshold to the column\'s own median dwell instead of flagging every card past the flat default', async ({ page }) => {
  await page.goto(FIXTURE_URL);
  const result = await page.evaluate(() => {
    currentUserRole = 'admin'; viewAsRole = null; viewAsUsername = null;
    isFinishedColumnId = (colId) => colId === 'complete';
    BOARD_COLUMNS = [{ id: 'bid', label: 'Bid' }, { id: 'complete', label: 'Complete' }]; // no override — uses the 14-day default
    jobs = [
      { id: 'j1', name: 'Bid A', archived: false, tasks: [] },
      { id: 'j2', name: 'Bid B', archived: false, tasks: [] },
      { id: 'j3', name: 'Bid C', archived: false, tasks: [] },
      { id: 'j4', name: 'Bid D', archived: false, tasks: [] },
      { id: 'j5', name: 'Bid Outlier', archived: false, tasks: [] },
    ];
    const now = Date.now();
    boardCards = [
      // Every one of these is already past the flat 14-day default — the
      // OLD logic flagged all five. 18-24 days is simply typical for this
      // column right now; only the fifth (90 days) is a genuine outlier.
      { id: 'c1', jobId: 'j1', column: 'bid', columnEnteredAt: now - 18 * 86400000 },
      { id: 'c2', jobId: 'j2', column: 'bid', columnEnteredAt: now - 20 * 86400000 },
      { id: 'c3', jobId: 'j3', column: 'bid', columnEnteredAt: now - 22 * 86400000 },
      { id: 'c4', jobId: 'j4', column: 'bid', columnEnteredAt: now - 24 * 86400000 },
      { id: 'c5', jobId: 'j5', column: 'bid', columnEnteredAt: now - 90 * 86400000 },
    ];
    return buildHomeStalledRows().map((r) => r.job.name);
  });

  // Median dwell in "bid" is 22 days, above the 14-day default, so the
  // effective floor becomes 22 — only cards at/above that show up, not
  // all five past the old flat threshold.
  expect(result).toEqual(['Bid Outlier', 'Bid D', 'Bid C']);
});

test('buildHomeStageSummary: counts visible cards per column, including zero-count columns, in board order', async ({ page }) => {
  await page.goto(FIXTURE_URL);
  const result = await page.evaluate(() => {
    // A teammate sees only the jobs they are a member of.
    currentUserRole = 'editor'; viewAsRole = null; viewAsUsername = 'me';
    BOARD_COLUMNS = [{ id: 'bid', label: 'Bid' }, { id: 'active', label: 'Active' }, { id: 'complete', label: 'Complete' }];
    jobs = [
      { id: 'j1', name: 'Job 1', archived: false, tasks: [] },
      { id: 'hidden-job', name: 'Hidden', archived: false, tasks: [] },
    ];
    boardCards = [
      { id: 'c1', jobId: 'j1', column: 'bid' },
      { id: 'c2', jobId: 'j1', column: 'bid' },
      { id: 'c3', jobId: 'hidden-job', column: 'active' }, // invisible job — doesn't count
    ];
    boardCards.forEach((c) => { c.customFields = { members: c.jobId === 'hidden-job' ? [] : ['me'] }; });
    return buildHomeStageSummary();
  });

  expect(result).toEqual([
    { id: 'bid', label: 'Bid', count: 2 },
    { id: 'active', label: 'Active', count: 0 },
    { id: 'complete', label: 'Complete', count: 0 },
  ]);
});

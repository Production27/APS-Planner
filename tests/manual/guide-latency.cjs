// tests/manual/guide-latency.cjs
// npm run build
// node tests/manual/guide-latency.cjs
//
// Optional repeated runs:
//   $env:GUIDE_REPEATS = '3'
//   node tests/manual/guide-latency.cjs
//
// Measurements are local, headless, and use mocked application data.
// Never calls teamSyncPicture.stop(), H3S.ensure(), H3S.rest() or
// H3S.warm(). Home owns its normal rendering and preparation schedule.

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { seedSession, mockRoomWebSocket } = require('../helpers');

const ROOT = path.resolve(__dirname, '../..');
// GUIDE_JUMPS=1 isolates direct click-to-first-frame timings in fresh contexts.
const jumps = process.env.GUIDE_JUMPS === '1';
const OUTPUT = path.join(ROOT, '_compare', jumps ? 'jumps.json' : 'latency.json');
const APP = pathToFileURL(path.join(ROOT, '_site', 'index.html')).href;

const STEPS = [
  'Bid', 'Sold', 'Design', 'Cut',
  'Panel', 'Deliver', 'Billing'
];

const PAUSE = 6000;
const IDLE = 10000;
const REPEATS = Math.max(1, Number(process.env.GUIDE_REPEATS) || 1);

const FILES = {
  before: '_compare/before/home3d.js',
  after: 'dist/home3d.js',
};

const results = {
  date: new Date().toISOString(),
  viewport: { width: 1366, height: 800 },
  pauseMs: PAUSE,
  idleMs: IDLE,
  repeats: REPEATS,
  notes: [
    'Same staged page and application code for both renderer bundles.',
    'First picture includes local bundle loading and initial rendering.',
    'First picture paint opportunity is the following animation frame.',
    'Click latency uses the renderer firstFrameMs instrumentation.',
    'Resource counts come from Three WebGLRenderer.info.memory.',
    'Long tasks are PerformanceObserver entries of at least 50 ms.',
    'Direct tests use fresh contexts. Sequential tests retain one guide.',
    'No network transfer or live service latency is simulated.',
  ],
  runs: [],
};

const round = n => n == null ? null : Math.round(n * 10) / 10;

function median(values) {
  const a = values.filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return null;
  const i = Math.floor(a.length / 2);
  return round(a.length % 2 ? a[i] : (a[i - 1] + a[i]) / 2);
}

function save() {
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
  fs.writeFileSync(OUTPUT, JSON.stringify(results, null, 2));
}

// Expose the private scene reference exactly as compare.cjs does.
// No scheduler, renderer, or model implementation is replaced.
function instrument(file) {
  const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const pattern = /(\w+)\.H3\.init\(/;

  if (!pattern.test(source)) {
    throw Error('Cannot find private Home engine hook in ' + file);
  }
  if (!source.includes('firstFrameMs') || !source.includes('clickAt')) {
    throw Error('Missing frame timing instrumentation in ' + file);
  }

  return source.replace(
    pattern,
    'globalThis.__guideProbe=$1;$1.H3.init('
  );
}

const bundles = Object.fromEntries(
  Object.entries(FILES).map(([name, file]) => [name, instrument(file)])
);

async function openGuide(browser, version) {
  const context = await browser.newContext({
    viewport: results.viewport,
    deviceScaleFactor: 1,
    reducedMotion: 'no-preference',
    serviceWorkers: 'block',
  });

  // Install before opening any application page.
  await context.addInitScript(() => {
    Element.prototype.requestPointerLock = () => {};

    // Deterministic procedural textures across both renderer builds.
    let seed = 42;
    Math.random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    window.__longTasks = [];
    if (!PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      throw Error('Chromium long-task observation unavailable');
    }

    window.__taskObserver = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        window.__longTasks.push({
          start: entry.startTime,
          duration: entry.duration,
        });
      }
    });
    window.__taskObserver.observe({ type: 'longtask', buffered: true });
  });

  // Deny external traffic by default. The existing local helpers
  // install their more specific mocked Worker routes below.
  await context.route(/^https?:\/\//, route => route.abort());

  const page = await context.newPage();
  const errors = [];
  let bundleRequests = 0;

  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' &&
        /WebGL|THREE|shader/i.test(message.text())) {
      errors.push(message.text());
    }
  });

  try {
    await seedSession(page, { role: 'admin' });
    await mockRoomWebSocket(page);

    await page.addInitScript(() => {
      localStorage.setItem('teamsync-home3d', 'on');
      localStorage.setItem(
        'gantt_tutorial_state_v1_testadmin',
        JSON.stringify({ neverShow: true })
      );
    });

    await page.route('**/dist/home3d.js*', async route => {
      bundleRequests++;
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: bundles[version],
      });
    });

    await page.goto(APP);
    await page.waitForFunction(() =>
      typeof jobs !== 'undefined' &&
      jobs.length > 0 &&
      !document.getElementById('freshLoadOverlay')
        ?.classList.contains('show')
    );

    await page.evaluate(() => document.fonts.ready);

    if (bundleRequests !== 0) {
      throw Error('Home already loaded before APS fixture setup');
    }

    // Set up a complete APS Board, like unit-areas.spec.js.
    // The first Home picture starts through the real renderAll path.
    await page.evaluate(names => {
      const columns = names.map((label, index) => ({
        id: label.toLowerCase(),
        label,
        defaultChecklist: [{
          id: 'latency-' + index,
          text: label + ' checklist',
          done: false,
        }],
      }));

      BOARD_COLUMNS.splice(0, BOARD_COLUMNS.length, ...columns);
      document.activeElement?.blur();

      window.__guideStart = performance.now();
      renderAll();
    }, STEPS);

    await page.waitForFunction(() => {
      const p = window.__guideProbe;
      return !!p?.H3?.renderer &&
        p.H3.stats.frames > 0 &&
        document.querySelector('.h3d.ready canvas') &&
        document.querySelectorAll('.h3d .stop').length === 7;
    }, null, { timeout: 90000 });

    const initial = await page.evaluate(async () => {
      const { H3, H3S } = window.__guideProbe;
      const gl = H3.renderer.getContext();

      // Home has submitted its initial picture. Wait for the
      // next presentation opportunity without blocking the GPU.
      const submitted = performance.now();
      await new Promise(requestAnimationFrame);
      const at = performance.now();

      if (gl.isContextLost()) throw Error('Lost initial WebGL context');

      const debug = gl.getExtension('WEBGL_debug_renderer_info');

      window.__firstPicture = at;
      window.__resources = () => ({
        geometries: H3.renderer.info.memory.geometries,
        textures: H3.renderer.info.memory.textures,
        programs: H3.renderer.info.programs.length,
        frames: H3.stats.frames,
        ready: Array.from({ length: 7 }, (_, i) => H3S.isReady(i)),
        constructed: {
          saw: !!H3S.O.saw,
          frame: !!H3S.O.frame,
          rig: !!H3S.O.rig,
          fork: !!H3S.O.fork,
          site: !!H3S.O.site,
        },
      });

      window.__readTasks = (from, to) => {
        // Include observer records that have not yet been delivered.
        for (const entry of window.__taskObserver.takeRecords()) {
          window.__longTasks.push({
            start: entry.startTime,
            duration: entry.duration,
          });
        }

        const tasks = window.__longTasks
          .filter(t => t.start >= from && t.start < to)
          .map(t => ({
            offsetMs: Math.round((t.start - from) * 10) / 10,
            durationMs: Math.round(t.duration * 10) / 10,
          }));

        return {
          count: tasks.length,
          totalMs: tasks.reduce((n, t) => n + t.durationMs, 0),
          blockingMs: tasks.reduce(
            (n, t) => n + Math.max(0, t.durationMs - 50), 0
          ),
          longestMs: Math.max(0, ...tasks.map(t => t.durationMs)),
          tasks,
        };
      };

      return {
        submittedMs: submitted - window.__guideStart,
        firstPictureMs: at - window.__guideStart,
        initialResources: window.__resources(),
        gpu: debug
          ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
          : gl.getParameter(gl.RENDERER),
      };
    });

    if (bundleRequests !== 1) {
      throw Error('Unexpected Home bundle request count: ' + bundleRequests);
    }

    return { context, page, initial, errors };
  } catch (error) {
    await context.close();
    throw error;
  }
}

// Deliberate measurement windows. No navigation or manual scene
// construction occurs while the scheduler gets its idle time.
async function idleSample(page, ms) {
  return page.evaluate(async ms => {
    const start = window.__firstPicture;
    const samples = [];

    for (const target of [1000, 3000, 6000, 10000]) {
      if (target > ms) continue;
      const remaining = start + target - performance.now();
      if (remaining > 0) {
        await new Promise(resolve => setTimeout(resolve, remaining));
      }
      samples.push({
        targetMs: target,
        actualMs: performance.now() - start,
        ...window.__resources(),
      });
    }

    const remaining = start + ms - performance.now();
    if (remaining > 0) {
      await new Promise(resolve => setTimeout(resolve, remaining));
    }

    // Let the observer receive completed long-task records.
    await new Promise(resolve => setTimeout(resolve, 0));
    const end = performance.now();

    return {
      actualMs: end - start,
      samples,
      resources: window.__resources(),
      longTasks: window.__readTasks(start, start + ms),
    };
  }, ms);
}

async function clickStep(page, index, pauseMs) {
  return page.evaluate(async ({ index, pauseMs, jumps }) => {
    const { H3, H3S } = window.__guideProbe;

    if (pauseMs) {
      await new Promise(resolve => setTimeout(resolve, pauseMs));
    }

    const button = document.querySelector(
      '.h3d .stop[data-index="' + index + '"]'
    );
    if (!button || !button.getClientRects().length) {
      throw Error('Missing visible guide button ' + index);
    }

    const before = window.__resources();
    const previousLog = H3.playLog?.[0];
    const readyAtClick = H3S.isReady(index);

    const clickedAt = performance.now();

    // stage.js records firstFrameMs after rendering the first
    // frame of the requested animation, including scheduler delay.
    H3.clickAt = clickedAt;
    button.click();

    const deadline = clickedAt + 120000;

    function nextFrame() {
      if (performance.now() > deadline) {
        throw Error('Timed out animating step ' + index);
      }
      return new Promise(requestAnimationFrame);
    }

    // A previous animation, resize render or background upload must
    // never count as the new step's first animation frame.
    let log;
    for (;;) {
      log = H3.playLog?.[0];
      if (log && log !== previousLog &&
          Number.isFinite(log.firstFrameMs) &&
          log.frames > 0) break;

      await nextFrame();
    }

    const firstFrameMs = log.firstFrameMs;

    while (!jumps && H3.isPlaying()) await nextFrame();
    const finishedAt = performance.now();

    if (H3.renderer.getContext().isContextLost()) {
      throw Error('Lost WebGL context on step ' + index);
    }

    if (!document.querySelector(
      '.h3d .stop.on[data-index="' + index + '"]'
    )) {
      throw Error('Guide did not select step ' + index);
    }

    await new Promise(resolve => setTimeout(resolve, 0));

    return {
      index,
      readyAtClick,
      clickedAfterPictureMs: clickedAt - window.__firstPicture,
      firstFrameMs,
      animationElapsedMs: jumps ? null : finishedAt - clickedAt,
      intendedAnimationMs: log.total,
      maxFrameGapMs: jumps ? null : log.maxGap,
      maxRenderMs: log.maxMs,
      frames: log.frames,
      before,
      after: window.__resources(),
      longTasks: window.__readTasks(clickedAt, finishedAt),
    };
  }, { index, pauseMs, jumps });
}

async function measure(browser, version, repeat, kind, pauseMs, index) {
  const { context, page, initial, errors } =
    await openGuide(browser, version);

  const record = {
    version,
    repeat,
    kind,
    pauseMs,
    ...initial,
    clicks: [],
  };

  try {
    if (kind === 'idle') {
      record.idle = await idleSample(page, IDLE);
    } else if (kind === 'direct') {
      if (pauseMs) record.idle = await idleSample(page, pauseMs);

      const click = await clickStep(page, index, 0);
      record.clicks.push({ step: STEPS[index], ...click });
    } else {
      // Match an owner walking through the guide. Bid replays
      // the opening step, then the remaining steps animate forward.
      for (let i = 0; i < STEPS.length; i++) {
        const click = await clickStep(page, i, pauseMs);
        record.clicks.push({ step: STEPS[i], ...click });
      }
    }

    if (errors.length) throw Error(errors.join('\n'));

    results.runs.push(record);
    save();

    console.log(
      repeat + '/' + REPEATS,
      version,
      kind,
      pauseMs + 'ms',
      index == null ? '' : STEPS[index],
      'first picture', round(initial.firstPictureMs),
      'clicks', record.clicks.map(
        c => c.step + '=' + round(c.firstFrameMs)
      ).join(' ')
    );
  } finally {
    await context.close();
  }
}

function report() {
  const idle = [];
  const clicks = [];

  for (const version of Object.keys(FILES)) {
    const all = results.runs.filter(r => r.version === version);
    const resting = all.filter(r => r.kind === 'idle');

    idle.push({
      version,
      pictures: all.length,
      firstPictureMs: median(all.map(r => r.firstPictureMs)),
      longTasks10s: median(resting.map(r => r.idle.longTasks.count)),
      longTaskMs: median(resting.map(r => r.idle.longTasks.totalMs)),
      blockingMs: median(resting.map(r => r.idle.longTasks.blockingMs)),
      longestMs: median(resting.map(r => r.idle.longTasks.longestMs)),
      geometries: median(resting.map(r => r.idle.resources.geometries)),
      textures: median(resting.map(r => r.idle.resources.textures)),
      programs: median(resting.map(r => r.idle.resources.programs)),
    });
  }

  for (const kind of jumps ? ['direct'] : ['direct', 'sequential']) {
    for (const pauseMs of [0, PAUSE]) {
      for (const step of STEPS) {
        const row = { kind, pauseMs, step };

        for (const version of Object.keys(FILES)) {
          const samples = results.runs
            .filter(r =>
              r.version === version &&
              r.kind === kind &&
              r.pauseMs === pauseMs
            )
            .flatMap(r => r.clicks)
            .filter(c => c.step === step);

          row[version + 'Ms'] =
            median(samples.map(c => c.firstFrameMs));
          row[version + 'Gap'] =
            median(samples.map(c => c.maxFrameGapMs));
          row[version + 'Ready'] =
            samples.filter(c => c.readyAtClick).length +
            '/' + samples.length;
        }

        row.deltaMs = round(row.afterMs - row.beforeMs);
        clicks.push(row);
      }
    }
  }

  results.summary = { idle, clicks };
  save();

  console.log('\nFirst picture and first 10 seconds on Bid');
  console.table(idle);

  console.log('\nClick to first animation frame and maximum frame gap');
  console.table(clicks);

  console.log('\nSaved', OUTPUT);
}

async function main() {
  const browser = await chromium.launch({ headless: true });

  try {
    results.browser = browser.version();

    for (let repeat = 1; repeat <= REPEATS; repeat++) {
      // Alternate execution order to reduce systematic warmup bias.
      let order = repeat % 2
        ? ['before', 'after']
        : ['after', 'before'];

      for (const version of order) {
        await measure(browser, version, repeat, 'idle', 0);
      }

      for (const pauseMs of [0, PAUSE]) {
        for (let index = 0; index < STEPS.length; index++) {
          order = [...order].reverse();
          for (const version of order) {
            await measure(
              browser, version, repeat, 'direct', pauseMs, index
            );
          }
        }

        if (jumps) continue;
        for (const version of order) {
          await measure(
            browser, version, repeat, 'sequential', pauseMs
          );
        }
      }
    }

    report();
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  results.error = error.stack;
  save();
  console.error(error);
  process.exitCode = 1;
});

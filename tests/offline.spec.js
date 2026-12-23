const http = require('http');
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { seedSession, mockRoomWebSocket } = require('./helpers');

// Installed app / offline (roadmap I3): sw.js keeps the app itself on the
// device. Service workers only run on http(s), not the file:// page the
// rest of the suite uses, so this serves the staged site over a tiny local server.

const ROOT = path.resolve(__dirname, '..', '_site');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.txt': 'text/plain', '.svg': 'image/svg+xml' };
let server;
let base;
let variant, hold;
const original = fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
const version = fs.readFileSync(path.join(ROOT,'version.txt'),'utf8').trim();
function nextRelease() {
  return original.replace("const APP_VERSION = '"+version+"';", "const APP_VERSION = 'next';")
    .replace(/<script data-app="[a-f0-9]+">([^]*?)<\/script>/, (_, bundle) => {
      const code = "window.nextScript = true;" + bundle;
      const hash = require('node:crypto').createHash('sha256').update(code).digest('hex');
      return '<script data-app="'+hash+'">'+code+'</script>';
    });
}
test.beforeEach(async ({context}) => {
  variant = null;
  await context.addInitScript(() => { Element.prototype.requestPointerLock = () => {}; });
});

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(ROOT, p);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    if (hold && p === '/index.html') {
      const signal = hold;
      hold = null;
      signal(() => res.end(original));
      return;
    }
    if (variant && p === '/index.html') return res.end(variant);
    if (variant && p === '/version.txt') return res.end('next');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port + '/';
});
test.afterAll(() => new Promise((r) => server.close(r)));

test('offline: the manifest names the app and its icons exist', async ({ request }) => {
  const manifest = await (await request.get(base + 'manifest.webmanifest')).json();
  expect(manifest.name).toBe('TeamSync');
  expect(manifest.display).toBe('standalone');
  for (const icon of manifest.icons) {
    const res = await request.get(base + icon.src);
    expect(res.status(), icon.src).toBe(200);
  }
});

test('offline: after one visit the app opens with no connection and shows the saved schedule', async ({ page, context }) => {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.addInitScript(() => localStorage.setItem('gantt_tutorial_state_v1_testadmin', JSON.stringify({ neverShow: true })));

  await page.goto(base);
  await page.waitForFunction(() => typeof jobs !== 'undefined' && jobs.length > 0);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const jobCount = await page.evaluate(() => jobs.length);
  expect(jobCount).toBeGreaterThan(0);
  await page.evaluate(() => flushProjectsToLocalCache && flushProjectsToLocalCache());

  // (The pill still says Live here only because the test's fake server
  // connection ignores offline mode; a real phone shows Offline.)
  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => typeof jobs !== 'undefined' && jobs.length > 0);
  await expect(page.locator('#loginOverlay')).not.toHaveClass(/show/);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/, { timeout: 15000 });
  expect(await page.evaluate(() => jobs.length)).toBe(jobCount);
  await expect(page.locator('.app-nav-brand')).toBeVisible();
  if (process.env.OFFLINE_SHOT) await page.screenshot({ path: process.env.OFFLINE_SHOT });
  await context.setOffline(false);
});

test('offline: a saved Home hash skips refresh and replaces only older Home entries', async ({ page }) => {
  await page.goto(base + 'sw.js');
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
    }
  });
  const hash = require('crypto').createHash('sha256').update(fs.readFileSync('_site/dist/home3d.js')).digest('hex').slice(0, 20);
  expect(fs.readFileSync('_site/index.html', 'utf8').includes('home3d.js?v=' + hash)).toBe(true);
  const result = await page.evaluate(async hash => {
    const cache = await caches.open('teamsync-app-v1');
    const home = '/dist/home3d.js?v=';
    const app = '/dist/app.bundle.js?v=old';
    for (const url of [home + 'one', home + 'two', app]) await cache.put(url, new Response('old'));
    await (await fetch(home + hash)).text();
    await cache.put(home + hash, new Response('saved'));
    const hit = await (await fetch(home + hash)).text();
    const keys = (await cache.keys()).map(k => new URL(k.url));
    return {
      hit, home: keys.filter(k => k.pathname === '/dist/home3d.js').map(k => k.search),
      app: !!(await cache.match(app))
    };
  }, hash);
  expect(result).toEqual({ hit: 'saved', home: ['?v=' + hash], app: true });
});

async function visit(page) {
  await seedSession(page);
  await mockRoomWebSocket(page);
  await page.goto(base);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller && jobs.length > 0);
}
const identity = page => page.evaluate(() => [APP_VERSION, !!window.nextScript, typeof boot]);

test('release change leaves the open tab intact until the user reloads', async ({page, context}) => {
  await visit(page);
  expect(await identity(page)).toEqual([version,false,'function']);
  variant = nextRelease();
  const second = await context.newPage();
  await visit(second);
  expect(await identity(second)).toEqual(['next',true,'function']);
  await page.evaluate(() => checkForNewerVersion());
  await expect(page.locator('#newVersionBanner')).toHaveClass(/show/);
  expect(await identity(page)).toEqual([version,false,'function']);
  await context.setOffline(true);
  await page.reload();
  expect(await identity(page)).toEqual(['next',true,'function']);
});

test('interrupted update cannot displace a complete offline release', async ({page, context}) => {
  await visit(page);
  variant = nextRelease().split('window.nextScript')[0];
  await page.reload();
  expect(await identity(page)).toEqual([version,false,'function']);
  variant = nextRelease().replace('window.nextScript', 'window.wrongScript');
  await page.reload();
  expect(await identity(page)).toEqual([version,false,'function']);
  await context.setOffline(true);
  await page.reload();
  expect(await identity(page)).toEqual([version,false,'function']);
});

test('a slow old response cannot roll back a newer tab offline', async ({page,context}) => {
  await visit(page);
  const second = await context.newPage();
  await visit(second);
  const held = new Promise(resolve => { hold = resolve; });
  const slow = page.reload();
  const finish = await held;
  try {
    variant = nextRelease();
    await second.reload();
    expect(await identity(second)).toEqual(['next',true,'function']);
  } finally { finish(); }
  await slow;
  expect(await identity(page)).toEqual([version,false,'function']);
  await context.setOffline(true);
  await second.reload();
  expect(await identity(second)).toEqual(['next',true,'function']);
});

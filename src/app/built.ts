// The Built page (Karl, 2026-12-11): the shop taps a panel when it is built and TeamSync adds the
// feet, instead of Reid counting panel lengths into a spreadsheet every day.
// A job's floor is shown as its bunks (the Bunk Organizer's plan; without one, the design files),
// each with its panels. Tap a panel = built today; tap again = not built. "Whole bunk" does them
// all. The top shows feet built today, recent days and progress on the job.
// Everything is kept on the server (worker/src/built.ts, POST /hub/built); the same taps feed
// the Panel percentage on the Gantt and the Board. At the bottom: the feet marked built each day,
// all jobs (POST /hub/built { action: "today" }), what Reid used to keep in a spreadsheet.
//
// The tab (#tab-built) stays hidden until the server says there is a job with panels to show.
import { postUsersEndpoint } from './worker-client';
import { escapeHtml } from '../utils/html';
import { refreshAreas } from './areas';
import { setShopPages } from './stage-today';

interface Panel { id: string; f: number; in: number; k: string; d: string }
interface Group { name: string; kind: string; panels: Panel[] }
interface Floor { id: string; label: string; hub: string; files: string[]; groups: Group[]; built: number; total: number }
interface Day { date: string; feet: number; ext: number; int: number }
interface View { job: { projectId: string; jobId: string; name: string }; canMark: boolean; today: string; floors: Floor[]; days: Day[]; built: number; total: number }
interface JobRow { projectId: string; jobId: string; name: string; rank: number; built: number; total: number }
interface FeetDay { date: string; feet: number; ext: number; int: number; jobs: { name: string; feet: number }[] }

let jobs: JobRow[] = [];
let view: View | null = null;
let floorId = '';
let busy = false;
let note = '';
let feetDays: FeetDay[] = [];

const KEY = 'teamsync_built_pick_v1';
function remembered(): { job?: string; floor?: string } {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; }
}
function remember(): void {
  try { localStorage.setItem(KEY, JSON.stringify({ job: view ? view.job.jobId : '', floor: floorId })); } catch (e) { /* not kept */ }
}

const feet = (n: number) => Math.round(n).toLocaleString('en-US');
// 172.5 inches -> 14' 5"
function len(inches: number): string {
  const whole = Math.round(inches);
  return Math.floor(whole / 12) + '\'' + (whole % 12 ? ' ' + (whole % 12) + '"' : '');
}
function dayName(iso: string, today: string): string {
  if (iso === today) return 'Today';
  const d = new Date(iso + 'T12:00:00');
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' });
}
const kindWord = (k: string) => (k === 'ext' ? 'Exterior' : k === 'int' ? 'Interior' : '');

// Server availability is combined with the current Board in refreshAreas().
function setTabShown(shown: boolean): void {
  ['tab-built', 'tab-csaws', 'tab-lyard'].forEach((id) => { const tab = document.getElementById(id); if (tab) tab.dataset.enabled = String(shown); });
  setShopPages(shown);
  refreshAreas();
}

// Panel Today's "Built" button shows on the jobs this page has panels for.
export function hasBuiltJob(jobId: string): boolean {
  return jobs.some((j) => j.jobId === jobId);
}

// Panel Today's "Built" button opens the Built page on its job.
export function pickBuiltJob(jobId: string): void {
  view = null; floorId = '';
  try { localStorage.setItem(KEY, JSON.stringify({ job: jobId, floor: '' })); } catch (e) { /* not kept */ }
}

// After sign-in: show the tab when there is something to build. Asked once per signed-in role.
let checkedFor: string | null = null;
export async function initBuilt(role: string | null): Promise<void> {
  if (checkedFor === String(role)) return;
  checkedFor = String(role);
  setTabShown(false);
  if (!role) return;
  try {
    const d = await postUsersEndpoint('hub/built', { action: 'jobs' });
    jobs = Array.isArray(d.jobs) ? d.jobs : [];
    setTabShown(jobs.length > 0);
  } catch (e) { setTabShown(false); }
}

function floorNow(): Floor | null {
  if (!view) return null;
  return view.floors.find((f) => f.id === floorId) || view.floors[0] || null;
}

// A shared length scale for each pair of measurements.
function measure(value: number, total: number): string {
  const pct = total > 0 ? Math.max(0, Math.min(100, 100 * value / total)) : 0;
  return '<span aria-hidden="true" class="built-scale" style="--pct:' + pct + '%"></span>';
}

function draw(): void {
  const body = document.getElementById('builtBody');
  if (!body) return;
  if (!jobs.length) { body.innerHTML = '<p class="built-msg">No job has panels to build yet. A job shows here once its design files are in its job folder.</p>'; return; }
  const jobPick = '<select id="builtJob" class="built-pick" aria-label="Job">' + jobs.map((j) =>
    '<option value="' + escapeHtml(j.projectId + '|' + j.jobId) + '"' + (view && view.job.jobId === j.jobId ? ' selected' : '') + '>' + escapeHtml(j.name) + '</option>').join('') + '</select>';
  if (!view) { body.innerHTML = '<div class="built-wrap"><div class="built-top">' + jobPick + '</div><p class="built-msg">' + escapeHtml(note || 'Loading…') + '</p></div>'; return; }
  const fl = floorNow();
  const today = view.days.find((d) => d.date === view!.today);
  const floorPick = view.floors.length > 1 ? '<div class="built-floors" role="tablist">' + view.floors.map((f) =>
    '<button type="button" role="tab" class="built-floor' + (fl && f.id === fl.id ? ' on' : '') + '" aria-selected="' + (fl && f.id === fl.id) + '" data-floor="' + escapeHtml(f.id) + '">' + escapeHtml(f.label) + '</button>').join('') + '</div>' : '';
  const groups = fl ? fl.groups.map((g, gi) => {
    const done = g.panels.filter((p) => p.d);
    const sum = (ps: Panel[]) => ps.reduce((s, p) => s + p.in, 0) / 12;
    const all = done.length === g.panels.length;
    const built = sum(done), total = sum(g.panels);
    return '<section class="built-bunk"><div class="built-bunk-h"><span class="built-bunk-name">' + escapeHtml(g.name) +
      (g.kind && g.name.indexOf(kindWord(g.kind)) === -1 ? '<span class="built-kind ' + g.kind + '">' + kindWord(g.kind) + '</span>' : '') + '</span>' +
      '<span class="built-bunk-ft">' + feet(built) + ' of ' + feet(total) + ' ft</span></div>' + measure(built, total) +
      '<div class="built-chips">' + g.panels.map((p, pi) =>
        '<button type="button" class="built-chip' + (p.d ? ' on' : '') + '" data-g="' + gi + '" data-p="' + pi + '" aria-pressed="' + !!p.d + '"' + (view!.canMark ? '' : ' disabled') +
        (p.d ? ' title="Built ' + escapeHtml(dayName(p.d, view!.today)) + '"' : '') + '>' + escapeHtml(p.id) + ' <small>' + len(p.in) + '</small></button>').join('') + '</div>' +
      // one tap for a whole bunk; a whole design file (a floor with no bunk plan) is tapped panel by panel
      (view!.canMark && /^Bunk /.test(g.name) ? '<div><button type="button" class="built-all" data-all="' + gi + '">' + (all ? 'Undo bunk' : 'Whole bunk') + '</button></div>' : '') + '</section>';
  }).join('') : '<p class="built-msg">This job has no panels to show yet.</p>';
  const days = view.days.slice(0, 5).map((d) => '<span>' + escapeHtml(dayName(d.date, view!.today)) + ' <b>' + feet(d.feet) + ' ft</b></span>').join('');
  body.innerHTML = '<div class="built-wrap">' +
    '<div class="built-top"><div class="built-picks">' + jobPick + floorPick + '</div>' +
    '<div class="built-today"><b>' + feet(today ? today.feet : 0) + ' ft</b><small>built today' + (today && (today.ext || today.int) ? ' · ' + feet(today.ext) + ' ext, ' + feet(today.int) + ' int' : '') + '</small></div></div>' +
    (note ? '<p class="built-note" role="status">' + escapeHtml(note) + '</p>' : '') +
    '<div class="built-days">' + days + '<span>' + (fl && view.floors.length > 1 ? escapeHtml(fl.label) + ' <b>' + feet(fl.built) + ' of ' + feet(fl.total) + ' ft</b></span><span>' : '') + 'Job so far <b>' + feet(view.built) + ' of ' + feet(view.total) + ' ft</b></span></div>' +
    measure(view.built, view.total) +
    '<div class="built-body">' + groups + '</div>' +
    feetTable(view.today) +
    '</div>';
}

// Every job's feet by day (what Reid used to keep in a spreadsheet).
function feetTable(today: string): string {
  if (!feetDays.length) return '';
  const peak = feetDays.reduce((n, d) => Math.max(n, d.feet), 0);
  return '<div class="pt-box pt-scroll built-feet"><div class="pt-cap">Feet per day, all jobs</div><table class="pt-table">' +
    '<tr><th>Day</th><th>Feet</th><th>Exterior</th><th>Interior</th><th class="pt-jobs">Jobs</th></tr>' +
    feetDays.map((x) => '<tr><td>' + escapeHtml(dayName(x.date, today)) + '</td><td><b>' + feet(x.feet) + '</b>' + measure(x.feet, peak) + '</td><td data-label="Exterior">' + feet(x.ext) + '</td><td data-label="Interior">' + feet(x.int) + '</td><td class="pt-jobs">' +
      escapeHtml(x.jobs.map((j) => j.name + ' ' + feet(j.feet)).join(', ')) + '</td></tr>').join('') +
    '</table></div>';
}
async function loadFeet(): Promise<void> {
  try {
    const d = await postUsersEndpoint('hub/built', { action: 'today' });
    feetDays = d && Array.isArray(d.days) ? d.days : [];
  } catch (e) { /* the table is left as it was */ }
}

async function load(projectId: string, jobId: string): Promise<void> {
  note = '';
  try {
    view = await postUsersEndpoint('hub/built', { action: 'get', projectId, jobId }) as View;
    const want = remembered();
    if (!view.floors.some((f) => f.id === floorId)) {
      // the floor picked last time, else the first one that is not finished
      const kept = want.job === jobId ? view.floors.find((f) => f.id === want.floor) : undefined;
      floorId = (kept || view.floors.find((f) => f.built < f.total) || view.floors[0] || { id: '' }).id;
    }
    remember();
  } catch (e) {
    view = null;
    note = e instanceof Error && e.message ? e.message : 'The panels couldn\'t be loaded. Try again in a moment.';
  }
  draw();
}

// Marks panels built or not: the screen changes at once, then the server's answer replaces it.
async function mark(panels: Panel[], built: boolean): Promise<void> {
  const fl = floorNow();
  if (!view || !fl || !view.canMark || busy || !panels.length) return;
  busy = true;
  note = '';
  panels.forEach((p) => { p.d = built ? view!.today : ''; });
  draw();
  try {
    const next = await postUsersEndpoint('hub/built', {
      action: 'set', projectId: view.job.projectId, jobId: view.job.jobId, hub: fl.hub,
      panels: panels.map((p) => [fl.files[p.f], p.id]), built,
    }) as View;
    view = next;
  } catch (e) {
    note = 'That didn\'t save: ' + (e instanceof Error && e.message ? e.message : 'try again') + '.';
    try { view = await postUsersEndpoint('hub/built', { action: 'get', projectId: view.job.projectId, jobId: view.job.jobId }) as View; } catch (e2) { /* keep what is shown */ }
  }
  busy = false;
  draw();
}

let wired = false;
function wire(): void {
  const body = document.getElementById('builtBody');
  if (!body || wired) return;
  wired = true;
  body.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const fl = floorNow();
    const floorBtn = t.closest('[data-floor]') as HTMLElement | null;
    if (floorBtn) { floorId = floorBtn.dataset.floor || ''; remember(); draw(); return; }
    if (!fl) return;
    const chip = t.closest('.built-chip') as HTMLElement | null;
    if (chip) {
      const p = fl.groups[Number(chip.dataset.g)].panels[Number(chip.dataset.p)];
      if (p) void mark([p], !p.d);
      return;
    }
    const all = t.closest('[data-all]') as HTMLElement | null;
    if (all) {
      const ps = fl.groups[Number(all.dataset.all)].panels;
      const done = ps.every((p) => p.d);
      void mark(done ? ps.slice() : ps.filter((p) => !p.d), !done);
    }
  });
  body.addEventListener('change', (e) => {
    const sel = e.target as HTMLSelectElement;
    if (sel.id !== 'builtJob') return;
    const [projectId, jobId] = sel.value.split('|');
    view = null; floorId = '';
    draw();
    void load(projectId, jobId);
  });
}

// switchTab('built') calls this each time the page is shown: always the server's latest.
export async function showBuilt(): Promise<void> {
  wire();
  draw();
  try {
    const d = await postUsersEndpoint('hub/built', { action: 'jobs' });
    jobs = Array.isArray(d.jobs) ? d.jobs : [];
  } catch (e) { /* the list from sign-in */ }
  if (!jobs.length) { view = null; draw(); return; }
  const want = remembered();
  const pick = (view && jobs.find((j) => j.jobId === view!.job.jobId)) || jobs.find((j) => j.jobId === want.job) || jobs[0];
  await Promise.all([load(pick.projectId, pick.jobId), loadFeet()]);
  draw();
}

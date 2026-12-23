// The Built page (Karl, 2026-12-11): the shop taps a panel when it is built and TeamSync adds the
// feet, instead of Reid counting panel lengths into a spreadsheet every day.
// A job's floor is shown as its bunks (the Bunk Organizer's plan; without one, the design files),
// each with its panels. Taps count for today unless the shop picks an earlier day.
// Everything is kept on the server (worker/src/built.ts, POST /hub/built); the same taps feed
// the Panel percentage on the Gantt and the Board. At the bottom: the feet marked built each day,
// all jobs (POST /hub/built { action: "today" }), what Reid used to keep in a spreadsheet.
//
// The tab (#tab-built) stays hidden until the server says there is a job with panels to show.
import { postUsersEndpoint } from './worker-client';
import { escapeHtml } from '../utils/html';
import { refreshAreas } from './areas';
import { isPanelActive } from '../utils/ui';
import { setShopPages, afterPress } from './stage-today';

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
let earlier = ''; // empty means today, including panels already built on other days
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

// Count back from the shop's date, even if the phone is in a different time zone.
const dateLabel = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
function dayPicker(today: string): string {
  const date = new Date(today + 'T00:00:00Z');
  let options = '<option value="">Today</option>';
  for (let i = 1; i <= 90; i++) {
    date.setUTCDate(date.getUTCDate() - 1);
    const iso = date.toISOString().slice(0, 10);
    options += '<option value="' + iso + '"' + (iso === earlier ? ' selected' : '') + '>' + escapeHtml(dateLabel.format(date)) + '</option>';
  }
  return '<div class="built-date' + (earlier ? ' past' : '') + '"><label for="builtDay">' + (earlier ? 'Editing' : 'Built on') +
    '</label><select id="builtDay">' + options + '</select>' +
    (earlier ? '<button type="button" id="builtToday">Today</button>' : '') + '</div>';
}

// On a past day fill only gaps, then undo only that day's panels.
function bunkAction(ps: Panel[]) {
  const gaps = ps.filter((p) => !p.d);
  if (gaps.length) return { built: true, panels: gaps };
  return { built: false, panels: ps.filter((p) => !earlier || p.d === earlier) };
}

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
  const day = view.days.find((d) => d.date === (earlier || view!.today));
  const when = earlier ? escapeHtml(dayName(earlier, view.today)) : 'today';
  const floorPick = view.floors.length > 1 ? '<div class="built-floors" role="tablist">' + view.floors.map((f) =>
    '<button type="button" role="tab" class="built-floor' + (fl && f.id === fl.id ? ' on' : '') + '" aria-selected="' + (fl && f.id === fl.id) + '" data-floor="' + escapeHtml(f.id) + '">' + escapeHtml(f.label) + '</button>').join('') + '</div>' : '';
  const groups = fl ? fl.groups.map((g, gi) => {
    const done = g.panels.filter((p) => p.d);
    const sum = (ps: Panel[]) => ps.reduce((s, p) => s + p.in, 0) / 12;
    const action = bunkAction(g.panels);
    const built = sum(done), total = sum(g.panels);
    return '<section class="built-bunk"><div class="built-bunk-h"><span class="built-bunk-name">' + escapeHtml(g.name) +
      (g.kind && g.name.indexOf(kindWord(g.kind)) === -1 ? '<span class="built-kind ' + g.kind + '">' + kindWord(g.kind) + '</span>' : '') + '</span>' +
      '<span class="built-bunk-ft">' + feet(built) + ' of ' + feet(total) + ' ft</span></div>' + measure(built, total) +
      '<div class="built-chips">' + g.panels.map((p, pi) => {
        const other = earlier && p.d && p.d !== earlier;
        const date = p.d ? escapeHtml(dayName(p.d, view!.today)) : '';
        return '<button type="button" class="built-chip' + (other ? ' other' : p.d ? ' on' : '') + '" data-g="' + gi + '" data-p="' + pi + '" aria-pressed="' + (!!p.d && !other) + '"' + (view!.canMark ? '' : ' disabled') +
          (date ? ' title="Built ' + date + '"' : '') + '>' + escapeHtml(p.id) + ' <small>' + escapeHtml(len(p.in)) + '</small>' +
          (other ? '<span>' + date + '</span>' : '') + '</button>';
      }).join('') + '</div>' +
      // one tap for a whole bunk; a whole design file (a floor with no bunk plan) is tapped panel by panel
      (view!.canMark && action.panels.length && /^Bunk /.test(g.name) ? '<div><button type="button" class="built-all" data-all="' + gi + '">' +
        (action.built ? (earlier ? 'Mark remaining panels' : 'Whole bunk') : (earlier ? 'Undo ' + when + ' in this bunk' : 'Undo bunk')) + '</button></div>' : '') + '</section>';
  }).join('') : '<p class="built-msg">This job has no panels to show yet.</p>';
  const days = view.days.slice(0, 5).map((d) => '<span>' + escapeHtml(dayName(d.date, view!.today)) + ' <b>' + feet(d.feet) + ' ft</b></span>').join('');
  body.innerHTML = '<div class="built-wrap">' +
    '<div class="built-top"><div class="built-picks">' + jobPick + floorPick + '</div>' +
    '<div class="built-today"><b>' + feet(day ? day.feet : 0) + ' ft</b><small>built ' + when + (day && (day.ext || day.int) ? ' · ' + feet(day.ext) + ' ext, ' + feet(day.int) + ' int' : '') + '</small></div></div>' +
    dayPicker(view.today) +
    (earlier && view.canMark ? '<p class="built-hint">Tap a dated panel to move it to ' + when + '. Tap a checked panel to unmark it.</p>' : '') +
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
  const day = earlier;
  panels.forEach((p) => { p.d = built ? day || p.d || view!.today : ''; });
  draw();
  try {
    const next = await postUsersEndpoint('hub/built', {
      action: 'set', projectId: view.job.projectId, jobId: view.job.jobId, hub: fl.hub,
      panels: panels.map((p) => [fl.files[p.f], p.id]), built, ...(day ? { day } : {}),
    }) as View;
    view = next;
  } catch (e) {
    note = 'That didn\'t save: ' + (e instanceof Error && e.message ? e.message : 'try again') + '.';
    try { view = await postUsersEndpoint('hub/built', { action: 'get', projectId: view.job.projectId, jobId: view.job.jobId }) as View; } catch (e2) { /* keep what is shown */ }
  }
  busy = false;
  draw();
  if (requested) void refreshBuilt();
}

let wired = false;
function wire(): void {
  const body = document.getElementById('builtBody');
  if (!body || wired) return;
  wired = true;
  body.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.id === 'builtToday') {
      earlier = '';
      body.scrollTop = 0;
      draw();
      document.getElementById('builtDay')?.focus();
      return;
    }
    const fl = floorNow();
    const floorBtn = t.closest('[data-floor]') as HTMLElement | null;
    if (floorBtn) { floorId = floorBtn.dataset.floor || ''; remember(); draw(); return; }
    if (!fl) return;
    const chip = t.closest('.built-chip') as HTMLElement | null;
    if (chip) {
      const p = fl.groups[Number(chip.dataset.g)].panels[Number(chip.dataset.p)];
      if (p) void mark([p], earlier ? p.d !== earlier : !p.d);
      return;
    }
    const all = t.closest('[data-all]') as HTMLElement | null;
    if (all) {
      const ps = fl.groups[Number(all.dataset.all)].panels;
      const action = bunkAction(ps);
      void mark(action.panels, action.built);
    }
  });
  body.addEventListener('change', (e) => {
    const sel = e.target as HTMLSelectElement;
    if (sel.id === 'builtDay') {
      earlier = sel.value;
      body.scrollTop = 0;
      draw();
      document.getElementById('builtDay')?.focus();
      return;
    }
    if (sel.id !== 'builtJob') return;
    const [projectId, jobId] = sel.value.split('|');
    view = null; floorId = '';
    draw();
    void load(projectId, jobId);
  });
}

// Built has its own server data. A room change should not run showBuilt(),
// which resets the shop's chosen day. Discard replies overtaken by a tap
// or a job change, and coalesce bursts of room updates.
let refreshing = false;
let requested = false;
export async function refreshBuilt(): Promise<void> {
  requested = true;
  if (refreshing || busy) return;
  refreshing = true;
  try {
    while (requested && !busy && isPanelActive('built')) {
      requested = false;
      const current = view;
      // Still loading, or it couldn't be: don't put another job in its place.
      if (!current && jobs.length) break;
      const list = await postUsersEndpoint('hub/built', { action: 'jobs' });
      if (!Array.isArray(list.jobs) || busy || current !== view) continue;
      const pick = list.jobs.find((j: JobRow) =>
        j.jobId === current?.job.jobId && j.projectId === current?.job.projectId) || list.jobs[0];
      const [next, totals] = pick ? await Promise.all([
        postUsersEndpoint('hub/built', { action: 'get', projectId: pick.projectId, jobId: pick.jobId }),
        postUsersEndpoint('hub/built', { action: 'today' }),
      ]) : [null, null];
      await afterPress();
      const body = document.getElementById('builtBody');
      if (!body || !isPanelActive('built') || busy || current !== view) continue;
      if (pick && (!Array.isArray(next?.floors) || !Array.isArray(next.days) || !next.job || !next.today)) continue;
      jobs = list.jobs;
      view = next;
      if (Array.isArray(totals?.days)) feetDays = totals.days;
      const top = body.scrollTop;
      const focus = body.contains(document.activeElement) ? document.activeElement?.id : '';
      draw();
      body.scrollTop = top;
      if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
    }
  } catch { /* Keep the last good view offline. */ }
  finally { refreshing = false; }
}

// switchTab('built') calls this each time the page is shown: always the server's latest.
export async function showBuilt(): Promise<void> {
  earlier = '';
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

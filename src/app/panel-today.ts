// The Panel area's own pages (the APS layer, src/app/areas.ts):
//   Today         feet built today and this week, what is being built now and how far, what is
//                 coming from Cut. A row opens the Built page on that job.
//   Feet per day  the feet marked built each day, by job: what Reid used to keep in a spreadsheet.
// Both read POST /hub/built { action: "today" } (worker/src/built.ts panelToday).
import { postUsersEndpoint } from './worker-client';
import { escapeHtml } from '../utils/html';
import { goTab } from './areas';
import { pickBuiltJob } from './built';

interface Row { projectId: string; jobId: string; name: string; unit: string; pct: number | null; start: string; finish: string; deliver: string; cut: number | null }
interface Day { date: string; feet: number; ext: number; int: number; jobs: { name: string; feet: number }[] }
interface Today { today: string; canMark: boolean; feet: { today: number; ext: number; int: number; week: number }; days: Day[]; now: Row[]; next: Row[] }

let data: Today | null = null;
let problem = '';

const feet = (n: number) => Math.round(n).toLocaleString('en-US');
function dayName(iso: string, today: string): string {
  if (!iso) return '';
  if (iso === today) return 'today';
  const d = new Date(iso + 'T12:00:00');
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' });
}

async function load(): Promise<void> {
  problem = '';
  try { data = await postUsersEndpoint('hub/built', { action: 'today' }) as Today; }
  catch (e) { problem = e instanceof Error && e.message ? e.message : 'This page couldn\'t be loaded. Try again in a moment.'; }
}

// The Panel checklist page shows how far each job is on the Built page: the rows being built now.
export async function builtNow(): Promise<{ jobId: string; unit: string; pct: number | null }[]> {
  if (!data) await load();
  return data ? data.now : [];
}

function rowHtml(r: Row, i: number, kind: 'now' | 'next', today: string): string {
  const title = '<b>' + escapeHtml(r.name) + '</b><small>' + escapeHtml([
    r.unit,
    kind === 'now' ? (r.finish < today ? 'was due ' + dayName(r.finish, today) : 'due ' + dayName(r.finish, today)) : 'panel starts ' + dayName(r.start, today),
    kind === 'now' && r.deliver ? 'delivers ' + dayName(r.deliver, today) : '',
  ].filter(Boolean).join(' · ')) + '</small>';
  if (kind === 'next') {
    return '<div class="pt-row"><div class="pt-name">' + title + '</div><div class="pt-side">' + (r.cut === null ? '' : 'cut ' + r.cut + '%') + '</div><div></div></div>';
  }
  return '<button type="button" class="pt-row pt-open" data-i="' + i + '" title="Open the Built page for this job"><div class="pt-name">' + title + '</div>' +
    '<div class="pt-meter" aria-hidden="true"><i style="width:' + (r.pct || 0) + '%"></i></div><div class="pt-pct">' + (r.pct === null ? '' : r.pct + '%') + '</div></button>';
}

function drawToday(): void {
  const body = document.getElementById('ptodayBody');
  if (!body) return;
  if (!data) { body.innerHTML = '<p class="built-msg">' + escapeHtml(problem || 'Loading…') + '</p>'; return; }
  const d = data;
  body.innerHTML = '<div class="built-wrap">' +
    '<div class="pt-top">' +
      '<div class="pt-box"><div class="pt-cap">Built today</div><div class="pt-big good">' + feet(d.feet.today) + ' ft</div><div class="pt-sub">' +
        (d.feet.today ? feet(d.feet.ext) + ' exterior, ' + feet(d.feet.int) + ' interior' : 'nothing marked yet today') + '</div></div>' +
      '<div class="pt-box"><div class="pt-cap">This week</div><div class="pt-big">' + feet(d.feet.week) + ' ft</div><div class="pt-sub">Monday through today</div></div>' +
    '</div>' +
    '<div class="pt-box"><div class="pt-cap">Building now</div>' + (d.now.length ? d.now.map((r, i) => rowHtml(r, i, 'now', d.today)).join('') : '<p class="pt-none">Nothing is scheduled in Panel today.</p>') + '</div>' +
    (d.next.length ? '<div class="pt-box"><div class="pt-cap">Coming from Cut</div>' + d.next.map((r, i) => rowHtml(r, i, 'next', d.today)).join('') + '</div>' : '') +
    '</div>';
}

function drawFeet(): void {
  const body = document.getElementById('pfeetBody');
  if (!body) return;
  if (!data) { body.innerHTML = '<p class="built-msg">' + escapeHtml(problem || 'Loading…') + '</p>'; return; }
  const d = data;
  if (!d.days.length) { body.innerHTML = '<p class="built-msg">No panels have been marked built yet. Each day\'s feet show here once panels are tapped on the Built page.</p>'; return; }
  body.innerHTML = '<div class="built-wrap"><div class="pt-box pt-scroll"><table class="pt-table">' +
    '<tr><th>Day</th><th>Feet</th><th>Exterior</th><th>Interior</th><th class="pt-jobs">Jobs</th></tr>' +
    d.days.map((x) => '<tr><td>' + escapeHtml(x.date === d.today ? 'Today' : dayName(x.date, d.today)) + '</td><td><b>' + feet(x.feet) + '</b></td><td>' + feet(x.ext) + '</td><td>' + feet(x.int) + '</td><td class="pt-jobs">' +
      escapeHtml(x.jobs.map((j) => j.name + ' ' + feet(j.feet)).join(', ')) + '</td></tr>').join('') +
    '</table></div></div>';
}

let wired = false;
function wire(): void {
  const body = document.getElementById('ptodayBody');
  if (!body || wired) return;
  wired = true;
  body.addEventListener('click', (e) => {
    const row = (e.target as HTMLElement).closest('.pt-open') as HTMLElement | null;
    const r = row && data ? data.now[Number(row.dataset.i)] : null;
    if (!r) return;
    pickBuiltJob(r.jobId);
    goTab('built');
  });
}

// switchTab('ptoday') / switchTab('pfeet') call these each time the page is shown.
export async function showPanelToday(): Promise<void> {
  wire();
  drawToday();
  await load();
  drawToday();
}
export async function showPanelFeet(): Promise<void> {
  drawFeet();
  await load();
  drawFeet();
}

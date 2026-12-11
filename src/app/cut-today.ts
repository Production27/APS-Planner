// The Cut area's pages (the APS layer, src/app/areas.ts):
//   Today  what each saw cut last, the jobs being cut now and how far, what comes from Design.
//   Saws   every file each saw has loaded lately: pieces cut, percent, last cut.
// Both read POST /hub/built { action: "cut" } (worker/src/cut.ts). Nothing is typed in: the
// numbers are the saws' own.
import { postUsersEndpoint } from './worker-client';
import { escapeHtml } from '../utils/html';

interface Row { projectId: string; jobId: string; name: string; unit: string; pct: number | null; start: string; finish: string; panel: string }
interface SawFile { file: string; job: string; cut: number; of: number; pct: number; last: string }
interface Saw { saw: string; files: SawFile[] }
interface Cut { today: string; now: Row[]; next: Row[]; saws: Saw[] }

let data: Cut | null = null;
let problem = '';

const num = (n: number) => Math.round(n).toLocaleString('en-US');
function dayName(iso: string, today: string): string {
  if (!iso) return '';
  if (iso === today) return 'today';
  const d = new Date(iso + 'T12:00:00');
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' });
}
// The saw's clock, "2026-12-11T14:05" -> "today 2:05 PM".
function when(stamp: string, today: string): string {
  if (!stamp) return '';
  const h = Number(stamp.slice(11, 13)), m = stamp.slice(14, 16);
  return dayName(stamp.slice(0, 10), today) + ' ' + ((h % 12) || 12) + ':' + m + (h < 12 ? ' AM' : ' PM');
}

async function load(): Promise<void> {
  problem = '';
  try { data = await postUsersEndpoint('hub/built', { action: 'cut' }) as Cut; }
  catch (e) { problem = e instanceof Error && e.message ? e.message : 'This page couldn\'t be loaded. Try again in a moment.'; }
}

function rowHtml(r: Row, kind: 'now' | 'next', today: string): string {
  const title = '<b>' + escapeHtml(r.name) + '</b><small>' + escapeHtml([
    r.unit,
    kind === 'now' ? (r.finish < today ? 'was due ' + dayName(r.finish, today) : 'due ' + dayName(r.finish, today)) : 'cut starts ' + dayName(r.start, today),
    r.panel ? 'panel starts ' + dayName(r.panel, today) : '',
  ].filter(Boolean).join(' · ')) + '</small>';
  if (kind === 'next') return '<div class="pt-row"><div class="pt-name">' + title + '</div><div></div><div></div></div>';
  return '<div class="pt-row"><div class="pt-name">' + title + '</div>' +
    '<div class="pt-meter" aria-hidden="true"><i style="width:' + (r.pct || 0) + '%"></i></div><div class="pt-pct">' + (r.pct === null ? '' : r.pct + '%') + '</div></div>';
}

function sawBox(s: Saw, today: string): string {
  const f = s.files.filter((x) => x.last)[0];
  return '<div class="pt-box"><div class="pt-cap">' + escapeHtml(s.saw) + '</div>' +
    (f ? '<div class="ct-last">' + escapeHtml(f.job || f.file) + '</div><div class="pt-sub">' + escapeHtml((f.job ? f.file + ' · ' : '') + f.pct + '% · last cut ' + when(f.last, today)) + '</div>'
      : '<div class="pt-sub">nothing cut lately</div>') + '</div>';
}

function message(body: HTMLElement): boolean {
  if (data) return false;
  body.innerHTML = '<p class="built-msg">' + escapeHtml(problem || 'Loading…') + '</p>';
  return true;
}

function drawToday(): void {
  const body = document.getElementById('ctodayBody');
  if (!body || message(body)) return;
  const d = data as Cut;
  body.innerHTML = '<div class="built-wrap">' +
    (d.saws.length ? '<div class="pt-top">' + d.saws.map((s) => sawBox(s, d.today)).join('') + '</div>' : '') +
    '<div class="pt-box"><div class="pt-cap">Cutting now</div>' + (d.now.length ? d.now.map((r) => rowHtml(r, 'now', d.today)).join('') : '<p class="pt-none">Nothing is scheduled in Cut today.</p>') + '</div>' +
    (d.next.length ? '<div class="pt-box"><div class="pt-cap">Coming from Design</div>' + d.next.map((r) => rowHtml(r, 'next', d.today)).join('') + '</div>' : '') +
    '</div>';
}

function drawSaws(): void {
  const body = document.getElementById('csawsBody');
  if (!body || message(body)) return;
  const d = data as Cut;
  if (!d.saws.length) { body.innerHTML = '<p class="built-msg">No saw has reported yet.</p>'; return; }
  body.innerHTML = '<div class="built-wrap">' + d.saws.map((s) => '<div class="pt-box pt-scroll"><div class="pt-cap">' + escapeHtml(s.saw) + '</div>' +
    (s.files.length ? '<table class="pt-table ct-table"><tr><th>File</th><th class="pt-jobs">Job</th><th>Pieces cut</th><th>Done</th><th>Last cut</th></tr>' +
      s.files.map((f) => '<tr><td>' + escapeHtml(f.file) + '</td><td class="pt-jobs">' + escapeHtml(f.job || 'no job matched') + '</td><td>' + num(f.cut) + ' of ' + num(f.of) + '</td><td><b>' + f.pct + '%</b></td><td>' +
        escapeHtml(f.last ? when(f.last, d.today) : 'not started') + '</td></tr>').join('') + '</table>'
      : '<p class="pt-none">Nothing loaded in the last three weeks.</p>') + '</div>').join('') + '</div>';
}

// switchTab('ctoday') / switchTab('csaws') call these each time the page is shown.
export async function showCutToday(): Promise<void> {
  drawToday();
  await load();
  drawToday();
}
export async function showCutSaws(): Promise<void> {
  drawSaws();
  await load();
  drawSaws();
}

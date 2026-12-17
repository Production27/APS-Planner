// The Cut area's pages (the APS layer, src/app/areas.ts):
//   Cut    Cut's home page (step-home.ts): what each saw is on, in one line; the jobs in the Cut stage
//          (Board cards) with how far the saws are on each, when it is due and its next move; what
//          comes from Design.
//   Saws   every file each saw has loaded lately: pieces cut, percent, last cut.
// The saws' numbers are POST /hub/built { action: "cut" } (worker/src/cut.ts). Nothing is typed in:
// the numbers are the saws' own. Without them (not loaded, or no shop pages) the jobs still show.
import { postUsersEndpoint } from './worker-client';
import { escapeHtml } from '../utils/html';
import { stage, dayName as cardDay, todayIso, itemsOf, cardsIn, tasksIn, firstStart, lastEnd, pctFor, cardForRow, redrawIfShown, shopPagesOn } from './stage-today';
import { stepHomeHtml, wireStepPage, type JobRow, type ComingRow } from './step-home';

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

// One ask at a time.
let loading: Promise<void> | null = null;
export function loadCut(): Promise<void> {
  if (!loading) {
    loading = (async () => {
      problem = '';
      try { data = await postUsersEndpoint('hub/built', { action: 'cut' }) as Cut; }
      catch (e) { problem = e instanceof Error && e.message ? e.message : 'This page couldn\'t be loaded. Try again in a moment.'; }
    })().finally(() => { loading = null; });
  }
  return loading;
}
const load = loadCut;

// One saw in the status line: "Saw 1: Highland, 31%, last cut today 2:05 PM".
function sawLine(s: Saw, today: string): string {
  const f = s.files.filter((x) => x.last)[0];
  return '<span class="sh-stat"><b>' + escapeHtml(s.saw) + ':</b> ' +
    escapeHtml(f ? (f.job || f.file) + ', ' + f.pct + '%, last cut ' + when(f.last, today) : 'nothing cut lately') +
    (f ? '<span class="built-scale" aria-hidden="true" style="--pct:' + Number(f.pct) + '%"></span>' : '') + '</span>';
}

function message(body: HTMLElement): boolean {
  if (data) return false;
  body.innerHTML = '<p class="built-msg">' + escapeHtml(problem || 'Loading…') + '</p>';
  return true;
}

function drawToday(): void {
  const body = document.getElementById('ctodayBody');
  if (!body) return;
  const cut = stage(/^cut/), design = stage(/^design/), panel = stage(/^panel/);
  const today = todayIso();
  const d = data;
  const status = d && d.saws.length ? d.saws.map((s) => sawLine(s, d.today)).join('')
    : !d && problem && shopPagesOn() ? '<span class="sh-stat">The saws\' numbers couldn\'t be loaded. Try again in a moment.</span>' : '';
  if (!cut) {
    body.innerHTML = '<div class="sh">' + (status ? '<p class="sh-status">' + status + '</p>' : '') + '<p class="sh-none">This project\'s Board has no Cut stage.</p></div>';
    return;
  }
  const rows: (JobRow & { due: string })[] = cardsIn(cut).map((info) => {
    const mine = tasksIn(info.phase, cut);
    const due = lastEnd(mine), panelStart = firstStart(tasksIn(info.phase, panel));
    const p = pctFor(info, d ? d.now : [], 'cut');
    const late = !!due && due < today && (p.pct === null || p.pct < 100);
    return {
      info, items: itemsOf(info.card, cut), due,
      percent: p.pct, meta: [{ text: p.pct !== null ? p.pct + '% cut' : p.hint }, { text: due ? (due < today ? 'was due ' : 'due ') + cardDay(due) : '', late }, { text: panelStart ? 'panel starts ' + cardDay(panelStart) : '' }],
    };
  }).sort((a, b) => (a.due || '9').localeCompare(b.due || '9') || a.info.label.localeCompare(b.info.label, undefined, { numeric: true }));
  // Coming from Design: the saws' list of Cut starting this week; without it, the cards in Design.
  const designCards = cardsIn(design);
  const next: ComingRow[] = d ? d.next.map((r) => ({
    info: cardForRow(r, designCards.concat(cardsIn(cut))), name: r.name, pct: '',
    sub: [r.unit, 'cut starts ' + dayName(r.start, d.today), r.panel ? 'panel starts ' + dayName(r.panel, d.today) : ''].filter(Boolean).join(' · '),
  })) : designCards.map((info) => {
    const start = firstStart(tasksIn(info.phase, cut));
    return { info, name: info.label, pct: '', sub: start ? 'cut starts ' + cardDay(start) : '' };
  });
  body.innerHTML = stepHomeHtml({ tab: 'ctoday', col: cut, status, rows, coming: { title: 'Coming from ' + (design ? design.label : 'Design'), rows: next } });
}

function drawSaws(): void {
  const body = document.getElementById('csawsBody');
  if (!body || message(body)) return;
  const d = data as Cut;
  if (!d.saws.length) { body.innerHTML = '<p class="built-msg">No saw has reported yet.</p>'; return; }
  body.innerHTML = '<div class="saw-grid">' + d.saws.map((s) => '<div class="pt-box pt-scroll"><div class="pt-cap">' + escapeHtml(s.saw) + '</div>' +
    (s.files.length ? '<table class="pt-table ct-table"><tr><th>File</th><th class="pt-jobs">Job</th><th>Pieces cut</th><th>Done</th><th>Last cut</th></tr>' +
      s.files.map((f) => '<tr><td data-label="File">' + escapeHtml(f.file) + '</td><td class="pt-jobs">' + escapeHtml(f.job || 'no job matched') + '</td><td data-label="Pieces cut">' + num(f.cut) + ' of ' + num(f.of) + '</td><td><span class="sh-dial" style="--pct:' + Number(f.pct) + '%">' + Number(f.pct) + '%</span></td><td data-label="Last cut">' +
        escapeHtml(f.last ? when(f.last, d.today) : 'not started') + '</td></tr>').join('') + '</table>'
      : '<p class="pt-none">Nothing loaded in the last three weeks.</p>') + '</div>').join('') + '</div>';
}

// switchTab('ctoday') / switchTab('csaws') call these each time the page is shown.
export async function showCutToday(): Promise<void> {
  wireStepPage({ tab: 'ctoday', body: 'ctodayBody', draw: drawToday });
  drawToday();
  if (!shopPagesOn()) return;
  await load();
  redrawIfShown('ctoday');
}
export async function showCutSaws(): Promise<void> {
  drawSaws();
  await load();
  drawSaws();
}

// The Cut area's pages (the APS layer, src/app/areas.ts):
//   Today  what each saw cut last; the jobs in the Cut stage (Board cards), how far the saws are on
//          each and the Cut checklist to tick right there (src/app/stage-today.ts); what comes from Design.
//   Saws   every file each saw has loaded lately: pieces cut, percent, last cut.
// The saws' numbers are POST /hub/built { action: "cut" } (worker/src/cut.ts). Nothing is typed in:
// the numbers are the saws' own. Without them (not loaded, or no shop pages) the cards still show.
import { postUsersEndpoint } from './worker-client';
import { escapeHtml } from '../utils/html';
import { stage, dayName as cardDay, todayIso, itemsOf, cardsIn, tasksIn, firstStart, lastEnd, pctFor, cardForRow, stageRowsHtml, comingRowsHtml, registerPage, redrawIfShown, shopPagesOn, type StageRow, type ComingRow } from './stage-today';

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

// One ask at a time; Home's Cut tile (src/app/home-areas.ts) shares it and its answer.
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

// The saw that cut last, for Home: "Saw 1 on Howard Lake, 62%" ('' before the saws' numbers are in).
export function lastSawLine(): string {
  if (!data) return '';
  let best: { saw: string; f: SawFile } | null = null;
  for (const s of data.saws) for (const f of s.files) if (f.last && (!best || f.last > best.f.last)) best = { saw: s.saw, f };
  return best ? best.saw + ' on ' + (best.f.job || best.f.file) + ', ' + best.f.pct + '%' : '';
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
  if (!body) return;
  const cut = stage(/^cut/), design = stage(/^design/), panel = stage(/^panel/);
  const today = todayIso();
  const d = data;
  const now: StageRow[] = cut ? cardsIn(cut).map((info) => {
    const mine = tasksIn(info.phase, cut);
    const due = lastEnd(mine), panelStart = firstStart(tasksIn(info.phase, panel));
    const p = pctFor(info, d ? d.now : [], 'cut');
    return {
      info, items: itemsOf(info.card, cut), pct: p.pct, late: !!due && due < today && (p.pct === null || p.pct < 100),
      sub: [p.hint, due ? (due < today ? 'was due ' : 'due ') + cardDay(due) : '', panelStart ? 'panel starts ' + cardDay(panelStart) : ''].filter(Boolean).join(' · '),
      due,
    };
  }).sort((a, b) => (a.due || '9').localeCompare(b.due || '9') || a.info.label.localeCompare(b.info.label, undefined, { numeric: true })) : [];
  // Coming from Design: the saws' list of Cut starting this week; without it, the cards in Design.
  const designCards = cardsIn(design);
  const next: ComingRow[] = d ? d.next.map((r) => ({
    info: cardForRow(r, designCards.concat(cardsIn(cut))), name: r.name, pct: null, side: '',
    sub: [r.unit, 'cut starts ' + dayName(r.start, d.today), r.panel ? 'panel starts ' + dayName(r.panel, d.today) : ''].filter(Boolean).join(' · '),
  })) : designCards.map((info) => {
    const start = firstStart(tasksIn(info.phase, cut));
    return { info, name: info.label, pct: null, side: '', sub: start ? 'cut starts ' + cardDay(start) : '' };
  });
  body.innerHTML = '<div class="built-wrap">' +
    (d && d.saws.length ? '<div class="pt-top">' + d.saws.map((s) => sawBox(s, d.today)).join('') + '</div>' : '') +
    (!d && problem && shopPagesOn() ? '<p class="pt-sub">The saws\' numbers couldn\'t be loaded. Try again in a moment.</p>' : '') +
    '<div class="pt-box"><div class="pt-cap">Cutting now</div>' + (cut && now.length ? stageRowsHtml('ctoday', cut, 'Cut', now) : '<p class="pt-none">' + (cut ? 'No job is in the Cut stage.' : 'This project\'s Board has no Cut stage.') + '</p>') + '</div>' +
    (next.length ? '<div class="pt-box"><div class="pt-cap">Coming from Design</div>' + comingRowsHtml(next) + '</div>' : '') +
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
  registerPage({ tab: 'ctoday', body: 'ctodayBody', draw: drawToday });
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

// The Panel area's Today page (the APS layer, src/app/areas.ts): feet built today and this week;
// the jobs in the Panel stage (Board cards), how far each is on the Built page, when it is due and
// delivers, and the Panel checklist to tick right there (src/app/stage-today.ts); what is coming from Cut.
// The feet and percentages are POST /hub/built { action: "today" } (worker/src/built.ts panelToday);
// without them (not loaded, or no shop pages) the cards and checklists still show.
// The feet per day, all jobs, are at the bottom of the Built page (built.ts).
import { postUsersEndpoint } from './worker-client';
import { goTab } from './areas';
import { pickBuiltJob, hasBuiltJob } from './built';
import { stage, dayName as cardDay, todayIso, itemsOf, countDone, cardsIn, tasksIn, firstStart, lastEnd, pctFor, cardForRow, stageRowsHtml, comingRowsHtml, registerPage, redrawIfShown, shopPagesOn, type StageRow, type ComingRow } from './stage-today';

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

// One ask at a time; Home's Panel tile (src/app/home-areas.ts) shares it and its answer.
let loading: Promise<void> | null = null;
export function loadPanelToday(): Promise<void> {
  if (!loading) {
    loading = (async () => {
      problem = '';
      try { data = await postUsersEndpoint('hub/built', { action: 'today' }) as Today; }
      catch (e) { problem = e instanceof Error && e.message ? e.message : 'This page couldn\'t be loaded. Try again in a moment.'; }
    })().finally(() => { loading = null; });
  }
  return loading;
}
const load = loadPanelToday;

// The feet marked built today, for Home (null before the numbers are in).
export function feetBuiltToday(): number | null {
  return data && data.feet ? data.feet.today : null;
}

function drawToday(): void {
  const body = document.getElementById('ptodayBody');
  if (!body) return;
  const panel = stage(/^panel/), cut = stage(/^cut/), deliver = stage(/^deliver/);
  const today = todayIso();
  const d = data;
  const now: StageRow[] = panel ? cardsIn(panel).map((info) => {
    const items = itemsOf(info.card, panel);
    const mine = tasksIn(info.phase, panel);
    const due = lastEnd(mine), start = firstStart(mine), delivers = firstStart(tasksIn(info.phase, deliver));
    const all = items.length > 0 && countDone(items) === items.length;
    const p = pctFor(info, d ? d.now : [], 'built');
    return {
      info, items, pct: p.pct, late: !all && !!due && due < today, built: hasBuiltJob(info.job.id),
      sub: [due ? (due < today ? 'was due ' : 'due ') + cardDay(due) : '', delivers ? 'delivers ' + cardDay(delivers) : '', p.hint].filter(Boolean).join(' · '),
      due, start,
    };
  }).sort((a, b) => (a.due || a.start || '9').localeCompare(b.due || b.start || '9') || a.info.label.localeCompare(b.info.label, undefined, { numeric: true })) : [];
  // Coming from Cut: the schedule's Panel starting this week, with how far Cut is; without it, the cards in Cut.
  const cutCards = cardsIn(cut);
  const next: ComingRow[] = d ? d.next.map((r) => ({
    info: cardForRow(r, cutCards.concat(cardsIn(panel))), name: r.name, pct: null, side: r.cut === null ? '' : 'cut ' + r.cut + '%',
    sub: [r.unit, 'panel starts ' + dayName(r.start, d.today)].filter(Boolean).join(' · '),
  })) : cutCards.map((info) => {
    const start = firstStart(tasksIn(info.phase, panel)), delivers = firstStart(tasksIn(info.phase, deliver));
    const items = panel ? itemsOf(info.card, panel) : [];
    return {
      info, name: info.label, pct: null, side: items.length ? countDone(items) + ' of ' + items.length : '',
      sub: [start ? 'panel starts ' + cardDay(start) : '', delivers ? 'delivers ' + cardDay(delivers) : ''].filter(Boolean).join(' · '),
    };
  });
  body.innerHTML = '<div class="built-wrap">' +
    (d ? '<div class="pt-top">' +
      '<div class="pt-box"><div class="pt-cap">Built today</div><div class="pt-big good">' + feet(d.feet.today) + ' ft</div><div class="pt-sub">' +
        (d.feet.today ? feet(d.feet.ext) + ' exterior, ' + feet(d.feet.int) + ' interior' : 'nothing marked yet today') + '</div></div>' +
      '<div class="pt-box"><div class="pt-cap">This week</div><div class="pt-big">' + feet(d.feet.week) + ' ft</div><div class="pt-sub">Monday through today</div></div>' +
    '</div>' : '') +
    (!d && problem && shopPagesOn() ? '<p class="pt-sub">The feet built couldn\'t be loaded. Try again in a moment.</p>' : '') +
    '<div class="pt-box"><div class="pt-cap">Building now</div>' + (panel && now.length ? stageRowsHtml('ptoday', panel, 'Panel', now) : '<p class="pt-none">' + (panel ? 'No job is in the Panel stage.' : 'This project\'s Board has no Panel stage.') + '</p>') + '</div>' +
    (next.length ? '<div class="pt-box"><div class="pt-cap">Coming from Cut</div>' + comingRowsHtml(next) + '</div>' : '') +
    '</div>';
}

// switchTab('ptoday') calls this each time the page is shown.
export async function showPanelToday(): Promise<void> {
  registerPage({ tab: 'ptoday', body: 'ptodayBody', draw: drawToday, onBuilt: (jobId) => { pickBuiltJob(jobId); goTab('built'); } });
  drawToday();
  if (!shopPagesOn()) return;
  await load();
  redrawIfShown('ptoday');
}

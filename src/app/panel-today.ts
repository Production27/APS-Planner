// The Panel area's first page (the APS layer, src/app/areas.ts): Panel's home page (step-home.ts). The
// feet built today and this week in one line; the jobs in the Panel stage (Board cards), how far each is
// on the Built page, when it is due and delivers, and its next move; what is coming from Cut.
// The feet and percentages are POST /hub/built { action: "today" } (worker/src/built.ts panelToday);
// without them (not loaded, or no shop pages) the jobs and their checklists still show.
// The feet per day, all jobs, are at the bottom of the Built page (built.ts).
import { postUsersEndpoint } from './worker-client';
import { stage, dayName as cardDay, todayIso, itemsOf, countDone, cardsIn, tasksIn, firstStart, lastEnd, pctFor, cardForRow, redrawIfShown, shopPagesOn } from './stage-today';
import { stepHomeHtml, wireStepPage, type JobRow, type ComingRow } from './step-home';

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

// One ask at a time.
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

function drawToday(): void {
  const body = document.getElementById('ptodayBody');
  if (!body) return;
  const panel = stage(/^panel/), cut = stage(/^cut/), deliver = stage(/^deliver/);
  const today = todayIso();
  const d = data;
  const status = d ? '<span class="sh-stat"><b>' + feet(d.feet.today) + ' ft</b> built today</span><span class="sh-stat"><b>' + feet(d.feet.week) + ' ft</b> this week</span>'
    : problem && shopPagesOn() ? '<span class="sh-stat">The feet built couldn\'t be loaded. Try again in a moment.</span>' : '';
  if (!panel) {
    body.innerHTML = '<div class="sh">' + (status ? '<p class="sh-status">' + status + '</p>' : '') + '<p class="sh-none">This project\'s Board has no Panel stage.</p></div>';
    return;
  }
  const rows: (JobRow & { due: string; start: string })[] = cardsIn(panel).map((info) => {
    const items = itemsOf(info.card, panel);
    const mine = tasksIn(info.phase, panel);
    const due = lastEnd(mine), start = firstStart(mine), delivers = firstStart(tasksIn(info.phase, deliver));
    const all = items.length > 0 && countDone(items) === items.length;
    const p = pctFor(info, d ? d.now : [], 'built');
    return {
      info, items, due, start,
      percent: p.pct, meta: [{ text: due ? (due < today ? 'was due ' : 'due ') + cardDay(due) : '', late: !all && !!due && due < today }, { text: delivers ? 'delivers ' + cardDay(delivers) : '' },
        { text: p.pct !== null ? p.pct + '% built' : p.hint }],
    };
  }).sort((a, b) => (a.due || a.start || '9').localeCompare(b.due || b.start || '9') || a.info.label.localeCompare(b.info.label, undefined, { numeric: true }));
  // Coming from Cut: the schedule's Panel starting this week, with how far Cut is; without it, the cards in Cut.
  const cutCards = cardsIn(cut);
  const next: ComingRow[] = d ? d.next.map((r) => ({
    info: cardForRow(r, cutCards.concat(cardsIn(panel))), name: r.name, pct: r.cut === null ? '' : r.cut + '% cut',
    sub: [r.unit, 'panel starts ' + dayName(r.start, d.today)].filter(Boolean).join(' · '),
  })) : cutCards.map((info) => {
    const start = firstStart(tasksIn(info.phase, panel)), delivers = firstStart(tasksIn(info.phase, deliver));
    const items = cut ? itemsOf(info.card, cut) : [];
    return {
      info, name: info.label, pct: items.length ? Math.round((countDone(items) / items.length) * 100) + '%' : '',
      sub: [start ? 'panel starts ' + cardDay(start) : '', delivers ? 'delivers ' + cardDay(delivers) : ''].filter(Boolean).join(' · '),
    };
  });
  body.innerHTML = stepHomeHtml({ tab: 'ptoday', col: panel, status, rows, coming: { title: 'Coming from ' + (cut ? cut.label : 'Cut'), rows: next } });
}

// switchTab('ptoday') calls this each time the page is shown.
export async function showPanelToday(): Promise<void> {
  wireStepPage({ tab: 'ptoday', body: 'ptodayBody', draw: drawToday });
  drawToday();
  if (!shopPagesOn()) return;
  await load();
  redrawIfShown('ptoday');
}

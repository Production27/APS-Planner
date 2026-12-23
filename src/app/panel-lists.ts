// The Deliver area's page (its own area since 2026-12-14): Deliver's home page (step-home.ts, look A).
// The deliveries by date, for every job with a Deliver task (not only the cards in the Deliver column):
// on top the ones whose day has passed with the Deliver checklist not done, then this week, then next
// week, each with its parts, how far its panels are and how many trucks the Bunk Organizer planned
// (POST /hub/built { action: "trucks" }); its next move is the first open Deliver checklist item.
// A job's name opens its card window (src/app/stage-today.ts).
// Nothing new is stored: these are the Board's cards, their stage checklists and the schedule's
// Panel and Deliver tasks, read from the open project.
import type { ChecklistItem } from '../core/types';
import { countDone } from '../core/checklist';
import { stage, itemsOf, day10, todayIso, dayName, infoOf, tasksIn, redrawIfShown, type Info } from './stage-today';
import { stepHomeHtml, wireStepPage, type JobRow, type Group } from './step-home';
import { postUsersEndpoint } from './worker-client';

const plusDays = (iso: string, n: number) => {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};

export interface DRow { info: Info; items: ChecklistItem[]; panelItems: ChecklistItem[]; parts: { part: string; date: string }[]; date: string }

function partsText(parts: { part: string; date: string }[]): string {
  const days: { date: string; parts: string[] }[] = [];
  parts.slice().sort((a, b) => a.date.localeCompare(b.date)).forEach((p) => {
    const d = days.find((x) => x.date === p.date);
    if (d) { if (p.part) d.parts.push(p.part); } else days.push({ date: p.date, parts: p.part ? [p.part] : [] });
  });
  if (days.length === 1) return days[0].parts.join(', ');
  return days.map((d) => (d.parts.length ? d.parts.join(', ') + ' ' : '') + dayName(d.date)).join(' · ');
}

// The trucks the Bunk Organizer planned, per job and floor (worker/src/built.ts trucksByJob).
interface TruckPlan { project: string; floor: string; label: string; trucks: number | null; hand: boolean }
let trucks = new Map<string, TruckPlan[]>();
let trucksAsked = false;
// A job's plan for one Board phase: "F3" / "4 F1" / "Floor 2" pick the floor (and "4 F1" building 4 when
// several buildings have that floor); a job without phases takes its only plan. Unsure: no hint.
export function truckHint(plans: TruckPlan[] | undefined, phaseName: string): string {
  if (!plans || !plans.length) return '';
  let pick = plans;
  if (phaseName) {
    const f = phaseName.match(/(?:^|[^a-z])f(?:loor)?\s*(\d+)/i);
    if (!f) return '';
    pick = plans.filter((p) => (p.floor.match(/\d+/) || [''])[0] === f[1]);
    const bld = phaseName.match(/^(\d+)\s/);
    if (pick.length > 1 && bld) pick = pick.filter((p) => ((p.project + ' ' + p.label).match(/\d+/g) || ([] as string[])).indexOf(bld[1]) !== -1);
  }
  if (pick.length !== 1) return '';
  const n = pick[0].trucks;
  if (n === null) return 'trucks not planned in Bunk Organizer yet';
  return n ? n + (n === 1 ? ' truck' : ' trucks') + ' planned in Bunk Organizer' : '';
}

// The deliveries by when: day passed with the Deliver checklist not done (last 30 days), this week
// (to Sunday; on a Saturday or Sunday the coming week), next week.
export function deliveries(): { passed: DRow[]; week: DRow[]; later: DRow[] } | null {
  const deliver = stage(/^deliver/);
  if (!deliver) return null;
  const panel = stage(/^panel/);
  const today = todayIso();
  const dow = new Date(today + 'T12:00:00').getDay();
  let monday = plusDays(today, -((dow + 6) % 7));
  if (dow === 6 || dow === 0) monday = plusDays(monday, 7);
  const thisEnd = plusDays(monday, 6), nextEnd = plusDays(monday, 13), passedFrom = plusDays(today, -30);
  const passed: DRow[] = [], week: DRow[] = [], later: DRow[] = [];
  boardCards.forEach((card) => {
    const info = infoOf(card);
    if (!info) return;
    const parts = tasksIn(info.phase, deliver).map((x) => ({ part: x.part, date: day10(x.t.start) })).filter((x) => x.date);
    if (!parts.length) return;
    const items = itemsOf(card, deliver);
    const row: DRow = { info, items, panelItems: panel ? itemsOf(card, panel) : [], parts, date: '' };
    const upcoming = parts.map((p) => p.date).filter((d) => d >= today).sort();
    if (!upcoming.length) {
      const last = parts.map((p) => p.date).sort().slice(-1)[0];
      if (last >= passedFrom && countDone(items) < items.length) { row.date = last; passed.push(row); }
    } else if (upcoming[0] <= thisEnd) { row.date = upcoming[0]; week.push(row); }
    else if (upcoming[0] <= nextEnd) { row.date = upcoming[0]; later.push(row); }
  });
  const byDate = (a: DRow, b: DRow) => a.date.localeCompare(b.date) || a.info.label.localeCompare(b.info.label, undefined, { numeric: true });
  [passed, week, later].forEach((l) => l.sort(byDate));
  return { passed, week, later };
}

function drawDeliver(): void {
  const body = document.getElementById('pdeliverBody');
  if (!body) return;
  const deliver = stage(/^deliver/);
  const lists = deliveries();
  if (!deliver || !lists) { body.innerHTML = '<p class="built-msg">This project\'s Board has no Deliver stage.</p>'; return; }
  const { passed, week, later } = lists;
  // A delivery in look A: when, the parts and how far the panels are, the trucks planned; its next move
  // is the first open item of the Deliver checklist.
  const row = (r: DRow, kind: string): JobRow => {
    const pDone = countDone(r.panelItems);
    const ready = r.panelItems.length > 0 && pDone === r.panelItems.length;
    const what = kind === 'passed' ? '' : ready ? 'all panels built' : r.panelItems.length ? 'Panel checklist ' + pDone + ' of ' + r.panelItems.length : '';
    return {
      info: r.info, items: r.items, delivery: r.date,
      meta: [{ text: (kind === 'passed' ? 'was to deliver ' : 'delivers ') + dayName(r.date), late: kind === 'passed' }, { text: partsText(r.parts) }, { text: what },
        { text: kind === 'passed' ? '' : truckHint(trucks.get(r.info.job.id), r.info.phaseName) }],
    };
  };
  const groups: Group[] = [];
  if (passed.length) groups.push({ title: 'Delivery day passed, not ticked yet', rows: passed.map((r) => row(r, 'passed')), none: '', warn: true });
  groups.push({ title: 'This week', rows: week.map((r) => row(r, 'week')), none: 'No deliveries scheduled this week.' });
  groups.push({ title: 'Next week', rows: later.map((r) => row(r, 'later')), none: 'No deliveries scheduled next week.' });
  body.innerHTML = stepHomeHtml({ tab: 'pdeliver', col: deliver, groups });
  if (!trucksAsked) {
    trucksAsked = true;
    postUsersEndpoint('hub/built', { action: 'trucks' }).then((d) => {
      const list = d && Array.isArray(d.jobs) ? d.jobs as { jobId: string; plans: TruckPlan[] }[] : [];
      trucks = new Map(list.map((j) => [String(j.jobId), Array.isArray(j.plans) ? j.plans : []]));
      if (trucks.size) redrawIfShown('pdeliver');
    }).catch(() => { /* no shop record for this person */ });
  }
}

// switchTab('pdeliver') calls this each time the page is shown.
export function showPanelDeliver(): void {
  wireStepPage({ tab: 'pdeliver', body: 'pdeliverBody', draw: drawDeliver });
  drawDeliver();
}

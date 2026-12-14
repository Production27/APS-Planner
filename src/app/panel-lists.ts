// The Deliver area's page (its own area since 2026-12-14; Karl picked it 2026-12-12 from
// https://claude.ai/artifact/436v2D5LaqV1CSG9fEHzVB): the deliveries by day, this week and next,
// with the Deliver checklist as tap buttons and how many trucks the Bunk Organizer planned
// (POST /hub/built { action: "trucks" }); on top, the deliveries whose day has passed with that
// checklist not done. A job's name opens its card window (src/app/stage-today.ts).
// Nothing new is stored: these are the Board's cards, their stage checklists and the schedule's
// Panel and Deliver tasks, read from the open project.
import type { ChecklistItem } from '../core/types';
import { escapeHtml } from '../utils/html';
import { hasMinTier } from '../auth/permissions';
import { toggleMyChecklistItemDone } from '../views/checklist';
import { stage, itemsOf, day10, todayIso, dayName, infoOf, tasksIn, countDone as countOf, registerPage, redrawIfShown, type Info } from './stage-today';
import { postUsersEndpoint } from './worker-client';

const plusDays = (iso: string, n: number) => {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};

function checkbox(cardId: string, item: ChecklistItem, can: boolean): string {
  return '<input type="checkbox" data-card="' + escapeHtml(cardId) + '" data-item="' + escapeHtml(String(item.id)) + '"' + (item.done ? ' checked' : '') + (can ? '' : ' disabled') + '>';
}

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
// (to Sunday; on a Saturday or Sunday the coming week), next week. Home's Deliver step marks the passed ones late.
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
      if (last >= passedFrom && countOf(items) < items.length) { row.date = last; passed.push(row); }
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
  const can = hasMinTier('editor');
  const row = (r: DRow, pills: boolean, kind: string) => {
    const pDone = countOf(r.panelItems);
    const ready = r.panelItems.length > 0 && pDone === r.panelItems.length;
    const what = kind === 'passed' ? (countOf(r.items) ? countOf(r.items) + ' of ' + r.items.length + ' ticked on the Deliver checklist' : 'nothing ticked on the Deliver checklist')
      : ready ? 'all panels built' : r.panelItems.length ? 'Panel checklist ' + pDone + ' of ' + r.panelItems.length : '';
    const sub = [partsText(r.parts), what, kind === 'passed' ? '' : truckHint(trucks.get(r.info.job.id), r.info.phaseName)].filter(Boolean).join(' · ');
    return '<div class="pd-row" data-card="' + escapeHtml(String(r.info.card.id)) + '"><div class="pd-day">' + escapeHtml(dayName(r.date)) + '</div>' +
      '<div class="pt-name"><button type="button" class="st-name" data-open-card="' + escapeHtml(String(r.info.card.id)) + '" title="Open this job\'s card">' + escapeHtml(r.info.label) + '</button>' + (sub ? '<small' + (ready && kind !== 'passed' ? ' class="pd-ready"' : '') + '>' + escapeHtml(sub) + '</small>' : '') + '</div>' +
      (pills ? '<div class="pd-pills">' + r.items.map((it) => '<label class="pd-pill' + (it.done ? ' done' : '') + '">' + checkbox(String(r.info.card.id), it, can) + '<span>' + escapeHtml(it.text) + '</span></label>').join('') + '</div>'
        : '<div class="pt-side">' + countOf(r.items) + ' of ' + r.items.length + '</div>') +
      '</div>';
  };
  body.innerHTML = '<div class="built-wrap">' +
    (passed.length ? '<div class="pt-box pd-passed"><div class="pt-cap">Delivery day passed, not ticked yet</div>' + passed.map((r) => row(r, true, 'passed')).join('') + '</div>' : '') +
    '<div class="pt-box"><div class="pt-cap">This week</div>' + (week.length ? week.map((r) => row(r, true, 'week')).join('') : '<p class="pt-none">No deliveries scheduled this week.</p>') + '</div>' +
    '<div class="pt-box"><div class="pt-cap">Next week</div>' + (later.length ? later.map((r) => row(r, false, 'later')).join('') : '<p class="pt-none">No deliveries scheduled next week.</p>') + '</div>' +
    '</div>';
  body.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((box) => box.addEventListener('change', () => {
    toggleMyChecklistItemDone(activeProjectId as string, box.dataset.card as string, deliver.id, box.dataset.item as string);
    drawDeliver();
  }));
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
  registerPage({ tab: 'pdeliver', body: 'pdeliverBody', draw: drawDeliver });
  drawDeliver();
}

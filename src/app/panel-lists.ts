// The Panel area's Checklist and Deliver pages (Karl picked them 2026-12-12 from
// https://claude.ai/artifact/436v2D5LaqV1CSG9fEHzVB):
//   Checklist  every job in the Panel stage with its Panel checklist, to tick right there (the same
//              items as the job window and My Checklist), how far it is on the Built page, and
//              under them the jobs coming from Cut.
//   Deliver    the deliveries by day, this week and next, with the Deliver checklist as tap buttons and
//              how many trucks the Bunk Organizer planned (POST /hub/built { action: "trucks" });
//              on top, the deliveries whose day has passed with that checklist not done.
// Nothing new is stored: these are the Board's cards, their stage checklists and the schedule's
// Panel and Deliver tasks, read from the open project.
import type { BoardCard, BoardColumn, ChecklistItem, Job, Phase, Task } from '../core/types';
import { findJob, getJobPhases } from '../core/models';
import { escapeHtml } from '../utils/html';
import { hasMinTier } from '../auth/permissions';
import { toggleMyChecklistItemDone } from '../views/checklist';
import { refreshAreas } from './areas';
import { stage, itemsOf, day10, todayIso, dayName } from './design-today';
import { builtNow } from './panel-today';
import { postUsersEndpoint } from './worker-client';

interface Info { card: BoardCard; job: Job; phase: Phase | undefined; label: string; phaseName: string }

function infoOf(card: BoardCard): Info | null {
  const found = findJob(card.jobId as string);
  if (!found || found.job.archived || !isJobVisibleToMe(found.job)) return null;
  const job = found.job;
  const phases = getJobPhases(job);
  const phase = phases.find((p) => (p.id || null) === (card.phaseId || null));
  const named = phases.length > 1 && !!phase && !phase.isDefault;
  return { card, job, phase, label: job.name + (named && phase ? ' — ' + phase.name : ''), phaseName: named && phase ? phase.name : '' };
}

// A phase's tasks in one stage, each with the sub-phase it belongs to ('' for the phase itself).
function tasksIn(phase: Phase | undefined, col: BoardColumn | undefined): { part: string; t: Task }[] {
  if (!phase || !col) return [];
  const out = (phase.tasks || []).filter((t) => t.columnId === col.id).map((t) => ({ part: '', t }));
  (phase.subPhases || []).forEach((s) => (s.tasks || []).filter((t) => t.columnId === col.id).forEach((t) => out.push({ part: s.name, t })));
  return out;
}
const starts = (xs: { t: Task }[]) => xs.map((x) => day10(x.t.start)).filter(Boolean).sort();
const ends = (xs: { t: Task }[]) => xs.map((x) => day10(x.t.finish) || day10(x.t.start)).filter(Boolean).sort();
const plusDays = (iso: string, n: number) => {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};
const countOf = (items: ChecklistItem[]) => items.filter((i) => i.done).length;

function checkbox(cardId: string, item: ChecklistItem, can: boolean): string {
  return '<input type="checkbox" data-card="' + escapeHtml(cardId) + '" data-item="' + escapeHtml(String(item.id)) + '"' + (item.done ? ' checked' : '') + (can ? '' : ' disabled') + '>';
}

// ---- Checklist ----

interface PRow { info: Info; items: ChecklistItem[]; done: number; start: string; due: string; deliver: string }

function panelRows(inCol: BoardColumn | undefined, panel: BoardColumn, deliver: BoardColumn | undefined): PRow[] {
  if (!inCol) return [];
  const rows: PRow[] = [];
  boardCards.forEach((card) => {
    if (card.column !== inCol.id) return;
    const info = infoOf(card);
    if (!info) return;
    const items = itemsOf(card, panel);
    const p = tasksIn(info.phase, panel);
    rows.push({ info, items, done: countOf(items), start: starts(p)[0] || '', due: ends(p).slice(-1)[0] || '', deliver: starts(tasksIn(info.phase, deliver))[0] || '' });
  });
  rows.sort((a, b) => (a.due || a.start || '9').localeCompare(b.due || b.start || '9') || a.info.label.localeCompare(b.info.label, undefined, { numeric: true }));
  return rows;
}

let built: { jobId: string; unit: string; pct: number | null }[] = [];
let builtAsked = false;
function builtHint(info: Info): string {
  return built.filter((r) => r.jobId === info.job.id && r.pct !== null).map((r) => {
    let unit = r.unit || '';
    if (info.phaseName && unit.indexOf(info.phaseName + ' · ') === 0) unit = unit.slice(info.phaseName.length + 3);
    return (unit ? unit + ' ' : '') + r.pct + '% built';
  }).join(', ');
}

function drawList(): void {
  const body = document.getElementById('plistBody');
  if (!body) return;
  const panel = stage(/^panel/);
  if (!panel) { body.innerHTML = '<p class="built-msg">This project\'s Board has no Panel stage.</p>'; return; }
  const deliver = stage(/^deliver/);
  const now = panelRows(panel, panel, deliver), next = panelRows(stage(/^cut/), panel, deliver);
  const today = todayIso(), can = hasMinTier('editor');
  const job = (r: PRow) => {
    const all = r.items.length > 0 && r.done === r.items.length;
    const late = !all && !!r.due && r.due < today;
    const hint = builtHint(r.info);
    const sub = [r.due ? (r.due < today ? 'was due ' : 'due ') + dayName(r.due) : '', r.deliver ? 'delivers ' + dayName(r.deliver) : '', hint].filter(Boolean).join(' · ');
    const pct = r.items.length ? Math.round((r.done / r.items.length) * 100) : 0;
    return '<div class="pl-job" data-card="' + escapeHtml(String(r.info.card.id)) + '">' +
      '<div class="dl-head"><b>' + escapeHtml(r.info.label) + '</b><span' + (all ? ' class="pl-done"' : '') + '>' + r.done + ' of ' + r.items.length + (all ? ' · done' : '') + '</span></div>' +
      (sub ? '<div class="pl-sub' + (late ? ' late' : '') + '">' + escapeHtml(sub) + '</div>' : '') +
      '<div class="pt-meter pl-meter" aria-hidden="true"><i style="width:' + pct + '%"></i></div>' +
      r.items.map((it) => '<label class="dl-item' + (it.done ? ' done' : '') + '">' + checkbox(String(r.info.card.id), it, can) + '<span>' + escapeHtml(it.text) + '</span></label>').join('') +
      '</div>';
  };
  const coming = (r: PRow) => '<div class="pt-row pl-next"><div class="pt-name"><b>' + escapeHtml(r.info.label) + '</b><small>' +
    escapeHtml([r.start ? 'panel starts ' + dayName(r.start) : '', r.deliver ? 'delivers ' + dayName(r.deliver) : ''].filter(Boolean).join(' · ')) + '</small></div>' +
    '<div class="pt-side">' + r.done + ' of ' + r.items.length + '</div></div>';
  body.innerHTML = '<div class="built-wrap">' +
    '<div class="pt-box"><div class="pt-cap">In Panel now</div>' + (now.length ? now.map(job).join('') : '<p class="pt-none">No job is in the Panel stage.</p>') + '</div>' +
    (next.length ? '<div class="pt-box"><div class="pt-cap">Coming from Cut</div>' + next.map(coming).join('') + '</div>' : '') +
    '</div>';
  body.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((box) => box.addEventListener('change', () => {
    toggleMyChecklistItemDone(activeProjectId as string, box.dataset.card as string, panel.id, box.dataset.item as string);
    drawList();
  }));
  if (!builtAsked) {
    builtAsked = true;
    builtNow().then((rows) => { built = rows || []; if (built.length) redrawIfShown(); }).catch(() => { /* no Built page for this person */ });
  }
}

// ---- Deliver ----

interface DRow { info: Info; items: ChecklistItem[]; panelItems: ChecklistItem[]; parts: { part: string; date: string }[]; date: string }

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

function drawDeliver(): void {
  const body = document.getElementById('pdeliverBody');
  if (!body) return;
  const deliver = stage(/^deliver/);
  if (!deliver) { body.innerHTML = '<p class="built-msg">This project\'s Board has no Deliver stage.</p>'; return; }
  const panel = stage(/^panel/);
  const today = todayIso();
  // This week runs to Sunday; on a Saturday or Sunday "this week" is the coming one.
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
  const can = hasMinTier('editor');
  const row = (r: DRow, pills: boolean, kind: string) => {
    const pDone = countOf(r.panelItems);
    const ready = r.panelItems.length > 0 && pDone === r.panelItems.length;
    const what = kind === 'passed' ? (countOf(r.items) ? countOf(r.items) + ' of ' + r.items.length + ' ticked on the Deliver checklist' : 'nothing ticked on the Deliver checklist')
      : ready ? 'all panels built' : r.panelItems.length ? 'Panel checklist ' + pDone + ' of ' + r.panelItems.length : '';
    const sub = [partsText(r.parts), what, kind === 'passed' ? '' : truckHint(trucks.get(r.info.job.id), r.info.phaseName)].filter(Boolean).join(' · ');
    return '<div class="pd-row" data-card="' + escapeHtml(String(r.info.card.id)) + '"><div class="pd-day">' + escapeHtml(dayName(r.date)) + '</div>' +
      '<div class="pt-name"><b>' + escapeHtml(r.info.label) + '</b>' + (sub ? '<small' + (ready && kind !== 'passed' ? ' class="pd-ready"' : '') + '>' + escapeHtml(sub) + '</small>' : '') + '</div>' +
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
      if (trucks.size) redrawIfShown();
    }).catch(() => { /* no shop record for this person */ });
  }
}

// switchTab('plist') / switchTab('pdeliver') call these each time the page is shown.
export function showPanelList(): void { drawList(); }
export function showPanelDeliver(): void { drawDeliver(); }

const shown = (id: string) => { const p = document.getElementById(id); return !!p && p.classList.contains('active'); };
const busy = (id: string) => !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('#' + id));
function redrawIfShown(): void {
  if (shown('panel-plist') && !busy('plistBody')) drawList();
  else if (shown('panel-pdeliver') && !busy('pdeliverBody')) drawDeliver();
}

// renderAll() calls this (a new snapshot, another project): each page is there when the project's
// Board has its stage, and the open page follows the change.
export function refreshPanelLists(): void {
  let changed = false;
  ([['tab-plist', !!stage(/^panel/)], ['tab-pdeliver', !!stage(/^deliver/)]] as [string, boolean][]).forEach(([id, has]) => {
    const tab = document.getElementById(id);
    if (tab && tab.hidden === has) { tab.hidden = !has; changed = true; }
  });
  if (changed) refreshAreas();
  redrawIfShown();
}

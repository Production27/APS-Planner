// The Design area's pages (the APS layer, src/app/areas.ts):
//   Today      the jobs in the Design stage: how far their design checklist is, what is next on
//              it, when Cut starts; under them the jobs still in Sold (what Design waits on).
//   Checklist  every job in Design with its whole design checklist, to tick right there.
// Nothing new is stored: these are the Board's cards and their stage checklists (the same items
// the job window and My Checklist show), read from the open project.
import type { BoardCard, BoardColumn, ChecklistItem, Job, Task } from '../core/types';
import { findJob, getJobPhases } from '../core/models';
import { escapeHtml } from '../utils/html';
import { hasMinTier } from '../auth/permissions';
import { toggleMyChecklistItemDone } from '../views/checklist';
import { refreshAreas, goTab } from './areas';

interface Row { card: BoardCard; job: Job; label: string; items: ChecklistItem[]; done: number; next: string; cut: string }

export const stage = (re: RegExp): BoardColumn | undefined => BOARD_COLUMNS.find((c) => re.test(String(c.label || '').trim().toLowerCase()));
export const day10 = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '');
export function todayIso(): string {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
export function dayName(iso: string): string {
  if (!iso) return '';
  if (iso === todayIso()) return 'today';
  const d = new Date(iso + 'T12:00:00');
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' });
}

// A card's checklist for one stage: what is stored (less what was removed), plus the stage's
// standard items that card has not stored yet. Read only: nothing is written by looking.
export function itemsOf(card: BoardCard, col: BoardColumn): ChecklistItem[] {
  const stored = (card.checklists && card.checklists[col.id]) || [];
  const ids = stored.map((i) => i.id);
  return stored.filter((i) => !i.removed).concat((col.defaultChecklist || []).filter((d) => ids.indexOf(d.id) === -1)
    .map((d): ChecklistItem => ({ id: d.id, text: d.text, done: false, assignee: [] })));
}

function rowsIn(col: BoardColumn | undefined, cutCol: BoardColumn | undefined): Row[] {
  if (!col) return [];
  const rows: Row[] = [];
  boardCards.forEach((card) => {
    if (card.column !== col.id) return;
    const found = findJob(card.jobId as string);
    if (!found || found.job.archived || !isJobVisibleToMe(found.job)) return;
    const job = found.job;
    const phases = getJobPhases(job);
    const phase = phases.find((p) => (p.id || null) === (card.phaseId || null));
    const items = itemsOf(card, col);
    const open = items.filter((i) => !i.done);
    const tasks: Task[] = phase ? (phase.tasks || []).concat(...(phase.subPhases || []).map((s) => s.tasks || [])) : [];
    const cut = cutCol ? tasks.filter((t) => t.columnId === cutCol.id).map((t) => day10(t.start)).filter(Boolean).sort()[0] || '' : '';
    rows.push({ card, job, label: job.name + (phases.length > 1 && phase && !phase.isDefault ? ' — ' + phase.name : ''), items, done: items.length - open.length, next: open.length ? open[0].text : '', cut });
  });
  // soonest Cut first; the ones with no Cut date after them, by name
  rows.sort((a, b) => (a.cut || '9').localeCompare(b.cut || '9') || a.label.localeCompare(b.label, undefined, { numeric: true }));
  return rows;
}

function rowHtml(r: Row, i: number, kind: 'now' | 'next'): string {
  const pct = r.items.length ? Math.round((r.done / r.items.length) * 100) : 0;
  const title = '<b>' + escapeHtml(r.label) + '</b><small>' + escapeHtml([
    r.items.length ? r.done + ' of ' + r.items.length + ' done' : 'no checklist',
    r.next ? 'next: ' + r.next : '',
    r.cut ? (r.cut < todayIso() ? 'cut was to start ' : 'cut starts ') + dayName(r.cut) : '',
  ].filter(Boolean).join(' · ')) + '</small>';
  const meter = '<div class="pt-meter" aria-hidden="true"><i style="width:' + pct + '%"></i></div><div class="pt-pct">' + (r.items.length ? pct + '%' : '') + '</div>';
  if (kind === 'next') return '<div class="pt-row"><div class="pt-name">' + title + '</div>' + meter + '</div>';
  return '<button type="button" class="pt-row pt-open" data-i="' + i + '" title="Open this job\'s design checklist"><div class="pt-name">' + title + '</div>' + meter + '</button>';
}

let scrollTo = '';   // the card a Today row asked the Checklist page to show

function drawToday(): void {
  const body = document.getElementById('dtodayBody');
  if (!body) return;
  const design = stage(/^design/), cut = stage(/^cut/);
  const now = rowsIn(design, cut), next = rowsIn(stage(/^sold/), cut);
  body.innerHTML = '<div class="built-wrap">' +
    '<div class="pt-box"><div class="pt-cap">In design now</div>' + (now.length ? now.map((r, i) => rowHtml(r, i, 'now')).join('') : '<p class="pt-none">No job is in the Design stage.</p>') + '</div>' +
    (next.length ? '<div class="pt-box"><div class="pt-cap">Coming from Sold</div>' + next.map((r, i) => rowHtml(r, i, 'next')).join('') + '</div>' : '') +
    '</div>';
  body.querySelectorAll<HTMLElement>('.pt-open').forEach((b) => b.addEventListener('click', () => {
    const r = now[Number(b.dataset.i)];
    if (!r) return;
    scrollTo = String(r.card.id);
    goTab('dlist');
  }));
}

function drawList(): void {
  const body = document.getElementById('dlistBody');
  if (!body) return;
  const design = stage(/^design/);
  const rows = rowsIn(design, stage(/^cut/));
  if (!design || !rows.length) { body.innerHTML = '<p class="built-msg">No job is in the Design stage.</p>'; return; }
  const can = hasMinTier('editor');
  body.innerHTML = '<div class="built-wrap">' + rows.map((r) => '<div class="pt-box" data-card="' + escapeHtml(String(r.card.id)) + '">' +
    '<div class="dl-head"><b>' + escapeHtml(r.label) + '</b><span>' + r.done + ' of ' + r.items.length + (r.cut ? ' · cut starts ' + escapeHtml(dayName(r.cut)) : '') + '</span></div>' +
    r.items.map((it) => '<label class="dl-item' + (it.done ? ' done' : '') + '"><input type="checkbox" data-card="' + escapeHtml(String(r.card.id)) + '" data-item="' + escapeHtml(String(it.id)) + '"' +
      (it.done ? ' checked' : '') + (can ? '' : ' disabled') + '><span>' + escapeHtml(it.text) + '</span></label>').join('') +
    '</div>').join('') + '</div>';
  body.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((box) => box.addEventListener('change', () => {
    toggleMyChecklistItemDone(activeProjectId as string, box.dataset.card as string, design.id, box.dataset.item as string);
    drawList();
  }));
  if (scrollTo) {
    const el = Array.from(body.querySelectorAll<HTMLElement>('.pt-box')).find((x) => x.dataset.card === scrollTo);
    scrollTo = '';
    if (el) el.scrollIntoView({ block: 'start' });
  }
}

// switchTab('dtoday') / switchTab('dlist') call these each time the page is shown.
export function showDesignToday(): void { drawToday(); }
export function showDesignList(): void { drawList(); }

// renderAll() calls this (a new snapshot, another project): the Design area is there when the
// project's Board has a Design stage, and its open page follows the change.
export function refreshDesign(): void {
  const has = !!stage(/^design/);
  let changed = false;
  ['tab-dtoday', 'tab-dlist'].forEach((id) => { const tab = document.getElementById(id); if (tab && tab.hidden === has) { tab.hidden = !has; changed = true; } });
  if (changed) refreshAreas();
  const shown = (id: string) => { const p = document.getElementById(id); return !!p && p.classList.contains('active'); };
  if (shown('panel-dtoday')) drawToday();
  else if (shown('panel-dlist') && !(document.activeElement && document.activeElement.closest && document.activeElement.closest('#dlistBody'))) drawList();
}

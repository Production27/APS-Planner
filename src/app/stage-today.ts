// What the APS areas' Today pages share (Design, Cut and Panel, src/app/areas.ts; Karl approved
// 2026-12-14): each lists the Board cards in its stage, one row per card with a short line, a meter
// and that stage's checklist to tick right there, and under them what is coming from the stage
// before. Tapping a job's name opens the same card window the Board opens (#cardModal).
// Nothing new is stored: these are the Board's cards and their stage checklists (the same items the
// job window and My Checklist show), read from the open project.
import type { BoardCard, BoardColumn, ChecklistItem, Job, Phase, Task } from '../core/types';
import { findJob, getJobPhases } from '../core/models';
import { escapeHtml } from '../utils/html';
import { hasMinTier } from '../auth/permissions';
import { toggleMyChecklistItemDone } from '../views/checklist';
import { openEditCard } from '../views/board';
import { refreshAreas } from './areas';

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
export const countDone = (items: ChecklistItem[]) => items.filter((i) => i.done).length;

// A card with its job and phase. label = "Job · Phase" when the job has more than one phase.
// unitName = the phase's name as the server writes it at the front of a row's unit ('' = no phases).
export interface Info { card: BoardCard; job: Job; phase: Phase | undefined; label: string; phaseName: string; unitName: string }
export function infoOf(card: BoardCard): Info | null {
  const found = findJob(card.jobId as string);
  if (!found || found.job.archived || !isJobVisibleToMe(found.job)) return null;
  const job = found.job;
  const phases = getJobPhases(job);
  const phase = phases.find((p) => (p.id || null) === (card.phaseId || null));
  const named = phases.length > 1 && !!phase && !phase.isDefault;
  return {
    card, job, phase, label: job.name + (named && phase ? ' · ' + phase.name : ''), phaseName: named && phase ? phase.name : '',
    unitName: job.phases && job.phases.length && phase ? phase.name : '',
  };
}
export function cardsIn(col: BoardColumn | undefined): Info[] {
  if (!col) return [];
  return boardCards.filter((c) => c.column === col.id).map(infoOf).filter((x): x is Info => !!x);
}

// A phase's tasks in one stage, each with the sub-phase it belongs to ('' for the phase itself).
export function tasksIn(phase: Phase | undefined, col: BoardColumn | undefined): { part: string; t: Task }[] {
  if (!phase || !col) return [];
  const out = (phase.tasks || []).filter((t) => t.columnId === col.id).map((t) => ({ part: '', t }));
  (phase.subPhases || []).forEach((s) => (s.tasks || []).filter((t) => t.columnId === col.id).forEach((t) => out.push({ part: s.name, t })));
  return out;
}
export const firstStart = (xs: { t: Task }[]) => xs.map((x) => day10(x.t.start)).filter(Boolean).sort()[0] || '';
export const lastEnd = (xs: { t: Task }[]) => xs.map((x) => day10(x.t.finish) || day10(x.t.start)).filter(Boolean).sort().slice(-1)[0] || '';

// ---- The server's rows (Cut and Panel: POST /hub/built) matched to Board cards ----
// A row's unit is "<phase> · <sub-phase>" for a job with phases, '' for one without.
interface ServerRow { jobId: string; unit: string; pct: number | null }
const unitFits = (info: Info, unit: string) => !info.unitName || !unit || unit === info.unitName || unit.indexOf(info.unitName + ' · ') === 0;
export function rowsForCard<R extends ServerRow>(info: Info, rows: R[]): R[] {
  return rows.filter((r) => r.jobId === info.job.id && unitFits(info, r.unit));
}
// The card a server row belongs to, when exactly one card fits it.
export function cardForRow(row: ServerRow, infos: Info[]): Info | null {
  const fit = infos.filter((i) => i.job.id === row.jobId && unitFits(i, row.unit));
  return fit.length === 1 ? fit[0] : null;
}
// The percentage for a card: the meter when exactly one server row fits it, otherwise each part's
// number for the short line ("F3 · Ext 31% cut, F3 · Int 0% cut").
export function pctFor(info: Info, rows: ServerRow[], word: string): { pct: number | null; hint: string } {
  const mine = rowsForCard(info, rows);
  if (mine.length === 1) return { pct: mine[0].pct, hint: '' };
  return {
    pct: null,
    hint: mine.filter((r) => r.pct !== null).map((r) => {
      let unit = r.unit || '';
      if (info.unitName && unit.indexOf(info.unitName + ' · ') === 0) unit = unit.slice(info.unitName.length + 3);
      else if (unit === info.unitName) unit = '';
      return (unit ? unit + ' ' : '') + r.pct + '% ' + word;
    }).join(', '),
  };
}

// ---- The rows ----

export interface StageRow { info: Info; sub: string; late?: boolean; items: ChecklistItem[]; pct: number | null; built?: boolean }
export interface ComingRow { info: Info | null; name: string; sub: string; pct: number | null; side: string }

// The rows a person opened stay open while TeamSync is open (per page and card).
const opened = new Set<string>();

function nameHtml(info: Info | null, name: string): string {
  if (!info) return '<b>' + escapeHtml(name) + '</b>';
  return '<button type="button" class="st-name" data-open-card="' + escapeHtml(String(info.card.id)) + '" title="Open this job\'s card">' + escapeHtml(name) + '</button>';
}
function meterHtml(pct: number | null): string {
  if (pct === null) return '<div></div><div></div>';
  return '<div class="pt-meter" aria-hidden="true"><i style="width:' + pct + '%"></i></div><div class="pt-pct">' + pct + '%</div>';
}

export function stageRowsHtml(tab: string, col: BoardColumn, word: string, rows: StageRow[]): string {
  const can = hasMinTier('editor');
  return rows.map((r) => {
    const id = String(r.info.card.id);
    const open = opened.has(tab + '|' + id);
    const done = countDone(r.items);
    const listId = tab + '-list-' + id.replace(/[^\w-]/g, '_');
    return '<div class="st-row" data-card="' + escapeHtml(id) + '">' +
      '<div class="pt-row"><div class="pt-name">' + nameHtml(r.info, r.info.label) +
        (r.sub ? '<small' + (r.late ? ' class="st-late"' : '') + '>' + escapeHtml(r.sub) + '</small>' : '') + '</div>' + meterHtml(r.pct) + '</div>' +
      ((r.items.length || r.built) ? '<div class="st-acts">' +
        (r.items.length ? '<button type="button" class="st-btn st-toggle" data-toggle="' + escapeHtml(id) + '" aria-expanded="' + open + '" aria-controls="' + escapeHtml(listId) + '">' +
          '<span class="st-chev" aria-hidden="true"></span>' + escapeHtml(word) + ' checklist ' + done + ' of ' + r.items.length + '</button>' : '') +
        (r.built ? '<button type="button" class="st-btn" data-built="' + escapeHtml(String(r.info.job.id)) + '" title="Open this job on the Built page">Built</button>' : '') +
      '</div>' : '') +
      '<div class="st-list" id="' + escapeHtml(listId) + '"' + (open ? '' : ' hidden') + '>' + (open ? r.items.map((it) =>
        '<label class="dl-item' + (it.done ? ' done' : '') + '"><input type="checkbox" data-col="' + escapeHtml(col.id) + '" data-card="' + escapeHtml(id) + '" data-item="' + escapeHtml(String(it.id)) + '"' +
        (it.done ? ' checked' : '') + (can ? '' : ' disabled') + '><span>' + escapeHtml(it.text) + '</span></label>').join('') : '') + '</div>' +
      '</div>';
  }).join('');
}

export function comingRowsHtml(rows: ComingRow[]): string {
  return rows.map((r) => '<div class="pt-row"><div class="pt-name">' + nameHtml(r.info, r.name) + (r.sub ? '<small>' + escapeHtml(r.sub) + '</small>' : '') + '</div>' +
    (r.pct !== null ? meterHtml(r.pct) : '<div class="pt-side">' + escapeHtml(r.side) + '</div><div></div>') + '</div>').join('');
}

// ---- Opening a card, ticking, redrawing ----

interface Page { tab: string; body: string; draw: () => void; onBuilt?: (jobId: string) => void }
const pages: Page[] = [];
const shownPage = () => pages.find((p) => { const el = document.getElementById('panel-' + p.tab); return !!el && el.classList.contains('active'); });
const isBusy = (p: Page) => !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('#' + p.body));

// Redraws a page and, for someone working by keyboard, puts them back on the control they used.
let byPointer = false;
function redraw(p: Page, focus: string): void {
  p.draw();
  if (!focus || byPointer) return;
  const el = document.querySelector<HTMLElement>('#' + p.body + ' ' + focus);
  if (el) el.focus({ preventScroll: true });
}

// The card window, on top of whatever page is shown; when it closes, the page behind is redrawn
// (the card may have moved to another stage, been renamed, or had its checklist ticked there).
let watching = false;
function openCard(cardId: string): void {
  const modal = document.getElementById('cardModal');
  if (modal && !watching) {
    watching = true;
    let was = modal.classList.contains('show');
    new MutationObserver(() => {
      const now = modal.classList.contains('show');
      if (was && !now) { const p = shownPage(); if (p) redraw(p, '[data-open-card="' + cssId(cardId) + '"]'); }
      was = now;
    }).observe(modal, { attributes: true, attributeFilter: ['class'] });
  }
  openEditCard(cardId);
}
const cssId = (s: string) => s.replace(/["\\]/g, '\\$&');

// Each page calls this once: a page's job names open the card window; a row's checklist button opens
// and closes it; its boxes tick the card's own stage checklist (editor and above).
export function registerPage(page: Page): void {
  if (pages.some((p) => p.tab === page.tab)) return;
  pages.push(page);
  const body = document.getElementById(page.body);
  if (!body) return;
  body.addEventListener('pointerdown', () => { byPointer = true; }, true);
  body.addEventListener('keydown', () => { byPointer = false; }, true);
  body.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const name = t.closest('[data-open-card]') as HTMLElement | null;
    if (name) { openCard(name.dataset.openCard as string); return; }
    const tog = t.closest('[data-toggle]') as HTMLElement | null;
    if (tog) {
      const key = page.tab + '|' + tog.dataset.toggle;
      if (opened.has(key)) opened.delete(key); else opened.add(key);
      redraw(page, '[data-toggle="' + cssId(tog.dataset.toggle as string) + '"]');
      return;
    }
    const built = t.closest('[data-built]') as HTMLElement | null;
    if (built && page.onBuilt) page.onBuilt(built.dataset.built as string);
  });
  body.addEventListener('change', (e) => {
    const box = e.target as HTMLInputElement;
    if (!box || box.type !== 'checkbox' || !box.dataset.col) return;
    if (!hasMinTier('editor')) return;
    toggleMyChecklistItemDone(activeProjectId as string, box.dataset.card as string, box.dataset.col, box.dataset.item as string);
    redraw(page, 'input[data-card="' + cssId(box.dataset.card as string) + '"][data-item="' + cssId(box.dataset.item as string) + '"]');
  });
}

// A new snapshot, another project, an answer from the server: the page shown follows, unless the
// person is in the middle of a tap on it.
export function redrawIfShown(tab?: string): void {
  const p = shownPage();
  if (p && (!tab || p.tab === tab) && !isBusy(p)) p.draw();
}

// ---- Which pages show ----
// Today in Design shows when the Board has a Design stage; Cut's and Panel's Today when it has that
// stage or the shop pages are on (built.ts: a job has panels); Deliver when there is a Deliver stage.
let shopOn = false;
export const shopPagesOn = () => shopOn;
export function setShopPages(on: boolean): void { shopOn = on; showTabs(); }
function showTabs(): boolean {
  let changed = false;
  ([['tab-dtoday', !!stage(/^design/)], ['tab-ctoday', shopOn || !!stage(/^cut/)], ['tab-ptoday', shopOn || !!stage(/^panel/)], ['tab-pdeliver', !!stage(/^deliver/)]] as [string, boolean][])
    .forEach(([id, has]) => { const tab = document.getElementById(id); if (tab && tab.hidden === has) { tab.hidden = !has; changed = true; } });
  return changed;
}
// renderAll() calls this (a new snapshot, another project).
export function refreshStagePages(): void {
  if (showTabs()) refreshAreas();
  redrawIfShown();
}

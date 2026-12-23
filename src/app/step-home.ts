// A step's home page pairs the usual sequence with each job's own progress and next move.
// Bid and Sold open their walkthrough above the jobs. On narrow screens the guide folds
// below the heading so the jobs are within reach.
// Design, Cut and Panel draw theirs on their area's first page (design-today.ts, cut-today.ts,
// panel-today.ts), Deliver on its page (panel-lists.ts). Bid, Sold, Billing and every column of a Board
// that is not APS's open here, on the one generic step page (tab 'step'), from Home's map.
//
// "Tell Claude" (Karl: "It should just explain what I need to tell Claude and maybe even include the
// prompt"): at APS, Claude does the office legwork when Karl asks it in a chat on the office computer.
// TeamSync starts nothing and stores nothing here: it builds the exact words to paste, with a Copy button.
import type { BoardColumn, ChecklistItem } from '../core/types';
import { dayName, todayIso } from '../utils/date';
import { escapeHtml } from '../utils/html';
import { hasMinTier } from '../auth/permissions';
import { safeFolderLink, FOLDER_FIELD } from '../views/job-folder';
import { goTab, phoneJobsShown, syncAreaToTab } from './areas';
import { pickBuiltJob, hasBuiltJob } from './built';
import { stepsNow, stepOf, linesOf, moveOf, ownerOf, firstName, needNames, type Line, type Move } from './steps';
import { countDone } from '../core/checklist';
import { cardsIn, itemsOf, pctText, tasksIn, firstStart, lastEnd, registerPage, redrawIfShown, isOpened, type Info } from './stage-today';

const COPY_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 8V5a2 2 0 00-2-2H6a2 2 0 00-2 2v10a2 2 0 002 2h2" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
const attr = (s: string) => escapeHtml(s);
const idPart = (s: string) => s.replace(/[^\w-]/g, '_');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const tabOk = (tab: string) => { const el = document.getElementById('tab-' + tab); return !!el && !el.hidden; };

// ---- What a page gives the renderer ----

// A piece of a row's short line under the name; late = drawn in the late color.
export interface Bit { text: string; late?: boolean }
export interface JobRow { delivery?: string; percent?: number | null; info: Info; items: ChecklistItem[]; meta: Bit[] }
export interface ComingRow { info: Info | null; name: string; sub: string; pct: string }
export interface Group { title: string; rows: JobRow[]; none: string; warn?: boolean }
export interface StepPage {
  tab: string;                 // the page's tab ('dtoday', 'step', ...)
  col: BoardColumn;            // the Board column the step is
  status?: string;             // the flat status line (HTML), '' for none
  rows?: JobRow[];             // the jobs in the step...
  groups?: Group[];            // ...or the jobs under headings (Deliver)
  coming?: { title: string; rows: ComingRow[] };
}

// ---- The words for Claude ----

// The job as Claude is told it: its name, and the phase when the job has several ("Howard Lake F3").
const jobWords = (info: Info) => info.job.name + (info.phaseName ? ' ' + info.phaseName : '');
function claudeWords(text: string, job: string): string {
  const t = String(text || '').trim().toLowerCase();
  if (t === 'panel review') return 'Review the panels for ' + job + '.';
  if (t === 'elevation sheets') return 'Make the elevation sheets for ' + job + '.';
  if (t === 'real hours checked against the bid') return 'Check the real hours against the bid for ' + job + '.';
  return "What's next on " + job + '?';
}
function sayHtml(id: string, html: string, words?: string): string {
  return '<div class="sh-say-row"><p class="sh-say" id="' + attr(id) + '"' + (words ? ' data-say="' + attr(words) + '"' : '') + '>' + html + '</p>' +
    '<button type="button" class="sh-copy" data-copy="' + attr(id) + '" aria-describedby="' + attr(id) + '">' + COPY_ICON + '<span>Copy</span></button></div>';
}

// ---- A job's row ----

function nameHtml(info: Info | null, name: string): string {
  if (!info) return '<b class="sh-name-plain">' + escapeHtml(name) + '</b>';
  return '<button type="button" class="sh-name" data-open-card="' + attr(String(info.card.id)) + '" title="Open this job\'s card">' + escapeHtml(name) + '</button>';
}
const metaHtml = (bits: Bit[]) => bits.filter((b) => b.text).map((b, i) => {
  const t = i ? b.text : cap(b.text);
  return b.late ? '<span class="sh-late">' + escapeHtml(t) + '</span>' : escapeHtml(t);
}).join(' · ');

function tickHtml(col: BoardColumn, info: Info, it: ChecklistItem, can: boolean, cls: string): string {
  return '<label class="' + cls + (it.done ? ' done' : '') + '"><input type="checkbox" data-col="' + attr(col.id) + '" data-card="' + attr(String(info.card.id)) + '" data-item="' + attr(String(it.id)) + '"' +
    (it.done ? ' checked' : '') + (can ? '' : ' disabled') + '><span>' + escapeHtml(it.text) + '</span></label>';
}

// The one helpful button beside a person's item, where it fits.
function helperHtml(info: Info, it: ChecklistItem): string {
  const t = String(it.text || '').trim().toLowerCase();
  if (t === 'vertex design (import)' || t === 'karl approved the price') {
    const href = safeFolderLink(info.card.customFields && info.card.customFields[FOLDER_FIELD]);
    return href ? '<a class="sh-btn" href="' + attr(href) + '" target="_blank" rel="noopener">Open the job folder</a>' : '';
  }
  if (t === 'exterior walls built' || t === 'interior walls built') {
    return tabOk('built') && hasBuiltJob(info.job.id) ? '<button type="button" class="sh-btn" data-act="built:' + attr(info.job.id) + '">Mark panels built</button>' : '';
  }
  if (t === 'trucks planned' || t === 'bunks and trucks planned') {
    return tabOk('bunks') ? '<button type="button" class="sh-btn" data-act="tab:bunks">Bunk Organizer</button>' : '';
  }
  return '';
}

// When the next step starts for this job, from the schedule ('' = not set).
function nextStarts(page: StepPage, info: Info): string {
  const { steps, at } = stepOf(page.col);
  const next = at !== -1 ? steps[at + 1] : undefined;
  if (!next) return '';
  const d = firstStart(tasksIn(info.phase, next.col));
  return d ? next.col.label + ' starts ' + dayName(d) : '';
}

function nextHtml(page: StepPage, r: JobRow, m: Move, can: boolean): string {
  if (m.kind === 'none') return '';
  if (m.kind === 'done') {
    const when = nextStarts(page, r.info);
    return '<div class="sh-next"><b class="sh-do">All done</b>' + (when ? '<span class="sh-hint">' + escapeHtml(when) + '</span>' : '') + '</div>';
  }
  const it = m.item as ChecklistItem;
  const head = '<span class="sh-who sh-who-' + m.kind + '">' + escapeHtml(m.label) + '</span>' +
    '<b class="sh-do">' + escapeHtml(m.known ? m.known.do : it.text) + '</b>' +
    (m.known && m.known.guide ? '<span class="sh-hint">' + escapeHtml(m.known.guide) + '</span>' : '');
  let act = '';
  if (m.kind === 'claude') {
    const words = claudeWords(it.text, jobWords(r.info));
    const extra = helperHtml(r.info, it);
    act = sayHtml(page.tab + '-say-' + idPart(String(r.info.card.id)), escapeHtml(words)) +
      '<span class="sh-where">Paste it to Claude on the office computer.</span>' + (extra ? '<div class="sh-acts">' + extra + '</div>' : '');
  } else if (m.kind === 'auto') {
    act = '<span class="sh-where">This one runs by itself. Nothing to do here.</span>';
  } else {
    act = '<div class="sh-acts">' + tickHtml(page.col, r.info, it, can, 'sh-tick') + helperHtml(r.info, it) + '</div>';
  }
  return '<div class="sh-next">' + head + act + '</div>';
}

function marker(r: JobRow): string {
  if (r.delivery) {
    const d = new Date(r.delivery + 'T12:00:00');
    if (!isNaN(d.getTime())) return '<span class="sh-date" aria-hidden="true">' +
      d.toLocaleDateString('en-US', { month: 'short' }) + '<b>' + d.getDate() + '</b></span>';
  }
  return r.percent == null ? '' : '<span class="sh-dial" aria-hidden="true" style="--pct:' +
    Math.min(100, Math.max(0, r.percent)) + '%">' + Number(r.percent) + '%</span>';
}

function rowHtml(page: StepPage, r: JobRow, aps: boolean, can: boolean): string {
  const id = String(r.info.card.id);
  const open = isOpened(page.tab, id);
  const listId = page.tab + '-list-' + idPart(id);
  const m = moveOf(page.col, aps, r.items);
  const done = countDone(r.items);
  const now = m.item ? m.item.text : '';
  const prog = r.items.length
    ? '<button type="button" class="sh-prog" data-toggle="' + attr(id) + '" aria-expanded="' + open + '" aria-controls="' + attr(listId) + '" title="' + (open ? 'Hide' : 'Show') + ' the whole checklist">' +
        '<span class="sh-bars" aria-hidden="true">' + r.items.map((it) => '<i title="' + attr(it.text) + '"' + (it.done ? ' class="d"' : it === m.item ? ' class="n"' : '') + '></i>').join('') + '</span>' +
        '<span class="sh-on">' + done + ' of ' + r.items.length + ' done' + (now ? ' · now on <b>' + escapeHtml(now) + '</b>' : '') + '</span>' +
        '<span class="sh-chev" aria-hidden="true"></span></button>'
    : '<span class="sh-on">No checklist on this step yet.</span>';
  const meta = metaHtml(r.meta);
  const mark = marker(r);
  return '<div class="sh-job" data-card="' + attr(id) + '">' +
    '<div class="sh-left' + (mark ? ' sh-marked' : '') + '">' + mark + nameHtml(r.info, r.info.label) + (meta ? '<div class="sh-meta">' + meta + '</div>' : '') + prog + '</div>' +
    nextHtml(page, r, m, can) +
    (r.items.length ? '<div class="sh-list" id="' + attr(listId) + '"' + (open ? '' : ' hidden') + '>' +
      (open ? r.items.map((it) => tickHtml(page.col, r.info, it, can, 'sh-item')).join('') : '') + '</div>' : '') +
    '</div>';
}

// ---- The page ----

// The short sequence gives way to the full guide when the disclosure opens.
const howOpen = new Set<string>();
function whoChip(l: Line): string {
  return l.who ? '<span class="sh-chip sh-chip-' + l.who + '">' + escapeHtml(l.name) + '</span>' : '';
}
function howHtml(page: StepPage, owner: string): string {
  const col = page.col;
  const { steps, aps, at, kind } = stepOf(col);
  const next = at !== -1 ? steps[at + 1] : undefined;
  const facts: string[] = [];
  const finish = kind ? escapeHtml(kind.ends) + (next ? ', then it moves to <b>' + escapeHtml(next.col.label) + '</b>' : '') : '';
  if (owner) facts.push('<div><dt>Owner</dt><dd><b>' + escapeHtml(owner) + '</b></dd></div>');
  if (kind) {
    facts.push('<div><dt>Starts when</dt><dd>' + escapeHtml(kind.starts) + '</dd></div>');
    facts.push('<div><dt>Done when</dt><dd>' + finish + '</dd></div>');
  } else if (next) {
    facts.push('<div><dt>Next on the Board</dt><dd><b>' + escapeHtml(next.col.label) + '</b></dd></div>');
  }
  const lines = linesOf(col, aps);
  const sequence = (full: boolean) => '<ol class="sh-steps">' + lines.map((l, i) =>
    '<li><span class="sh-i" aria-hidden="true">' + (i + 1) + '</span><span class="sh-item-text"><b>' + escapeHtml(l.text) + '</b>' +
    (full && l.guide ? '<small>' + escapeHtml(l.guide) + '</small>' : '') + '</span>' + whoChip(l) + '</li>').join('') + '</ol>';
  return '<details class="sh-how" data-how="' + attr(page.tab) + '"' + (howOpen.has(page.tab) ? ' open' : '') + '>' +
    '<summary>How ' + escapeHtml(col.label) + ' works, start to finish</summary>' +
    (facts.length ? '<dl class="sh-facts">' + facts.join('') + '</dl>' : '') +
    (lines.length ? sequence(true)
      : '<p class="sh-none">No checklist for this step yet. Add one on the Board: the column\'s menu, Default Checklist.</p>') +
    '</details>' +
    (lines.length ? '<div class="sh-outline"><h3 class="sh-cap">What happens, in order</h3>' + sequence(false) +
      (finish ? '<dl class="sh-finish"><dt class="sh-cap">Done when</dt><dd>' + finish + '</dd></dl>' : '') + '</div>' : '');
}

// ---- Bid a new job, Mark a job sold: what to tell Claude ----

interface Field { label: string; blank: string; jobsOf?: string; placeholder?: string }
const FIELDS: Record<string, Field> = {
  'bid-job': { label: 'Job name', blank: '[job name]' },
  'bid-cust': { label: 'Customer', blank: '[customer]' },
  'bid-where': { label: 'Where the plans are', blank: '[where the plans are]', placeholder: 'my Downloads folder' },
  'sold-job': { label: 'The job', blank: '[job]', jobsOf: 'bid' },
};
// The words, exactly (these are the phrases the assistant is set up to recognize); { f } is a field.
type Part = string | { f: string };
const PROMPTS: Record<string, Part[]> = {
  bid: ['New bid: ', { f: 'bid-job' }, ' for ', { f: 'bid-cust' }, '. The plans are in ', { f: 'bid-where' }, '. Bid this job and set it up.'],
  sold: [{ f: 'sold-job' }, ' sold. Assign a P.O. and set up the job.'],
};
const WALKS: Record<string, { title: string; ready: string; fields: string[] }> = {
  bid: { title: 'Bid a new job', ready: 'The plan set (PDF) saved on the office computer, the job name and the customer.', fields: ['bid-job', 'bid-cust', 'bid-where'] },
  sold: { title: 'Mark a job sold', ready: 'Which job the customer said yes to.', fields: ['sold-job'] },
};
const WHERE = 'Open Claude on the office computer, paste it, and press Enter.';
let openWalk = '';                        // 'bid' | 'sold' | ''
const vals: Record<string, string> = {};  // what the person typed or picked in the fields

// The jobs a "The job" picker offers: the visible Board cards in that step's column, by name.
function jobsFor(key: string): string[] {
  const { steps } = stepsNow();
  const s = steps.find((x) => x.kind && x.kind.key === key);
  if (!s) return [];
  const names = cardsIn(s.col).map((i) => i.label);
  return names.filter((n, i) => names.indexOf(n) === i).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
// A field's value as it goes into the words ('' = still blank); a picked job that left its step is blank.
function valueOf(id: string): string {
  const v = String(vals[id] || '').trim();
  const f = FIELDS[id];
  if (v && f.jobsOf) { const jobs = jobsFor(f.jobsOf); if (jobs.length && jobs.indexOf(v) === -1) return ''; }
  return v;
}
export function wordsOf(key: string, blank = false): string {
  const parts = PROMPTS[key];
  return parts.map((p, i) => {
    if (typeof p === 'string') return escapeHtml(p);
    let v = blank ? '' : valueOf(p.f);
    const next = parts[i + 1];
    if (v && typeof next === 'string' && next.charAt(0) === '.' && /\.$/.test(v)) v = v.slice(0, -1);   // "Downloads." + ". Bid..."
    return v ? escapeHtml(v) : '<span class="sh-blank">' + escapeHtml(FIELDS[p.f].blank) + '</span>';
  }).join('');
}
function fieldHtml(id: string): string {
  const f = FIELDS[id];
  const el = 'sh-f-' + id;
  const v = String(vals[id] || '');
  const jobs = f.jobsOf ? jobsFor(f.jobsOf) : [];
  const input = jobs.length
    ? '<select id="' + el + '" data-field="' + id + '"><option value="">Pick a job</option>' +
      jobs.map((j) => '<option value="' + attr(j) + '"' + (j === v ? ' selected' : '') + '>' + escapeHtml(j) + '</option>').join('') + '</select>'
    : '<input type="text" id="' + el + '" data-field="' + id + '" value="' + attr(v) + '" autocomplete="off"' + (f.placeholder ? ' placeholder="' + attr(f.placeholder) + '"' : '') + '>';
  return '<div class="sh-field"><label for="' + el + '">' + escapeHtml(f.label) + '</label>' + input + '</div>';
}
function walkHtml(key: string, lines: Line[]): string {
  const w = WALKS[key];
  const claude = lines.filter((l) => l.who === 'claude');
  const yours = lines.filter((l) => l.who !== 'claude' && l.who !== 'auto');
  const list = (xs: Line[], none: string) => xs.length ? '<ul class="sh-mini">' + xs.map((l) => '<li>' + escapeHtml(l.text) + '</li>').join('') + '</ul>' : '<p class="sh-quiet">' + none + '</p>';
  return '<section class="sh-walk" id="sh-walk" aria-labelledby="sh-walk-title">' +
    '<div class="sh-walk-head"><h3 id="sh-walk-title">' + escapeHtml(w.title) + ' <span>· what to tell Claude</span></h3>' +
      '<button type="button" class="sh-btn" data-act="close">Close</button></div>' +
    '<div class="sh-walk-grid">' +
      '<div class="sh-walk-col sh-ready"><h4>1 · Have ready</h4><p>' + escapeHtml(w.ready) + '</p></div>' +
      '<div class="sh-walk-col sh-tell"><h4>2 · Tell Claude</h4>' +
        '<div class="sh-fields">' + w.fields.map(fieldHtml).join('') + '</div>' +
        sayHtml('sh-say-' + key, wordsOf(key), key) + '<p class="sh-where">' + WHERE + '</p></div>' +
      '<div class="sh-walk-col"><h4>3 · What Claude does next</h4>' + list(claude, 'Nothing on this step\'s checklist.') + '</div>' +
      '<div class="sh-walk-col"><h4>4 · Your part</h4>' + list(yours, 'Nothing on this list. Claude says when it is done.') + '</div>' +
    '</div></section>';
}

export function stepHomeHtml(page: StepPage): string {
  const col = page.col;
  const { aps, at, kind } = stepOf(col);
  const can = hasMinTier('editor');
  const walkKey = aps && kind && WALKS[kind.key] ? kind.key : '';
  const btn = walkKey ? '<button type="button" class="sh-btn sh-head-btn" data-act="walk:' + walkKey + '" aria-expanded="' + (openWalk === walkKey) + '"' +
    (openWalk === walkKey ? ' aria-controls="sh-walk"' : '') + '>' + escapeHtml(WALKS[walkKey].title) + '</button>' : '';
  const rows = (rs: JobRow[]) => rs.map((r) => rowHtml(page, r, aps, can)).join('');
  let jobs = '';
  if (page.groups) {
    jobs = page.groups.map((g) => '<section class="sh-group' + (g.warn ? ' sh-group-warn' : '') + '"><h3 class="sh-cap">' + escapeHtml(g.title) + '</h3>' +
      (g.rows.length ? '<div class="sh-jobs">' + rows(g.rows) + '</div>' : '<p class="sh-none">' + escapeHtml(g.none) + '</p>') + '</section>').join('');
  } else {
    const rs = page.rows || [];
    if (rs.length) jobs = '<div class="sh-jobs">' + rows(rs) + '</div>';
  }
  const coming = page.coming && page.coming.rows.length ? '<section class="sh-coming"><h3 class="sh-cap">' + escapeHtml(page.coming.title) + '</h3>' +
    page.coming.rows.map((r) => '<div class="sh-coming-row">' + nameHtml(r.info, r.name) + '<span class="sh-coming-sub">' + escapeHtml(r.sub) + '</span><span class="sh-coming-pct" style="--pct:' + (parseFloat(r.pct) || 0) + '%">' + escapeHtml(r.pct) + '</span></div>').join('') +
    '</section>' : '';
  needNames(() => redrawIfShown(page.tab));
  const assigned = ownerOf(col);
  const owner = assigned ? firstName(assigned) : '';
  return '<div class="sh sh-layout"><div class="sh-guide">' +
    '<div class="sh-head">' + (at !== -1 ? '<div class="sh-num" aria-hidden="true">' + (at + 1) + '</div>' : '') +
      '<div class="sh-head-text"><h2 class="sh-title">' + (at !== -1 ? '<span class="sh-sr">Step ' + (at + 1) + ', </span>' : '') + escapeHtml(col.label) + '</h2>' +
        (kind && aps ? '<p class="sh-line">' + escapeHtml(kind.line) + '</p>' : '') +
        (owner ? '<p class="sh-owner">Run by <b>' + escapeHtml(owner) + '</b></p>' : '') + '</div>' + btn + '</div>' +
    howHtml(page, owner) + '</div><div class="sh-work">' +
    (walkKey && openWalk === walkKey ? walkHtml(walkKey, linesOf(col, aps)) : '') +
    (page.status ? '<p class="sh-status">' + page.status + '</p>' : '') +
    (jobs ? '' : '<p class="sh-none">No jobs in ' + escapeHtml(col.label) + ' right now.</p>') +
    jobs + coming + '</div></div>';
}

// ---- Rows for a plain step (Bid, Sold, Billing, a column of another Board) ----

export function plainRows(col: BoardColumn): JobRow[] {
  const { steps, at } = stepOf(col);
  const next = at !== -1 ? steps[at + 1] : undefined;
  const today = todayIso();
  return cardsIn(col).map((info) => {
    const items = itemsOf(info.card, col);
    const due = lastEnd(tasksIn(info.phase, col));
    const nextStart = next ? firstStart(tasksIn(info.phase, next.col)) : '';
    const open = countDone(items) < items.length;
    return {
      info, items, due, nextStart,
      meta: [
        { text: due ? (due < today && open ? 'was due ' : 'due ') + dayName(due) : '', late: !!due && due < today && open },
        { text: next && nextStart ? next.col.label + ' starts ' + dayName(nextStart) : '' },
      ],
    };
  }).sort((a, b) => (a.due || a.nextStart || '9').localeCompare(b.due || b.nextStart || '9') || a.info.label.localeCompare(b.info.label, undefined, { numeric: true }));
}
// What is coming from the step before, for a plain step: the cards there, when they start here, how far
// that step's checklist is.
export function plainComing(col: BoardColumn): StepPage['coming'] {
  const { steps, at } = stepOf(col);
  const prev = at > 0 ? steps[at - 1] : undefined;
  if (!prev) return undefined;
  return {
    title: 'Coming from ' + prev.col.label,
    rows: cardsIn(prev.col).map((info) => {
      const items = itemsOf(info.card, prev.col);
      const start = firstStart(tasksIn(info.phase, col));
      return { info, name: info.label, sub: start ? col.label + ' starts ' + dayName(start) : '', pct: pctText(items) };
    }),
  };
}

// ---- The generic step page (tab 'step') ----

let stepColId = '';
export const stepCol = () => BOARD_COLUMNS.find((c) => c.id === stepColId);
// The name in the row under the header while it shows.
export function stepPageTitle(): string { const c = stepCol(); return c ? c.label : 'Home'; }

function drawStep(): void {
  const body = document.getElementById('stepBody');
  if (!body) return;
  const col = stepCol();
  if (!col) { body.innerHTML = '<p class="built-msg">This step is no longer on the Board.</p>'; return; }
  body.innerHTML = stepHomeHtml({ tab: 'step', col, rows: plainRows(col), coming: plainComing(col) });
  const name = document.getElementById('appNavPage');
  if (name && document.getElementById('panel-step')?.classList.contains('active')) name.textContent = col.label;
}

// Home's map opens a step here (Bid, Sold, Billing; every column of a Board that is not APS's).
export function openStep(colId: string): void {
  const changed = colId !== stepColId;
  if (changed) {
    openWalk = '';
    const body = document.getElementById('stepBody');
    if (body) body.scrollTop = 0;   // another step starts at its top
  }
  stepColId = colId;
  wireStepPage({ tab: 'step', body: 'stepBody', draw: drawStep });
  const shown = document.getElementById('panel-step');
  if (changed && shown?.classList.contains('active') && !phoneJobsShown()) {
    drawStep();
    syncAreaToTab('step');
    return;
  }
  goTab('step');
}
// switchTab('step') calls this.
export function showStep(): void {
  wireStepPage({ tab: 'step', body: 'stepBody', draw: drawStep });
  drawStep();
}

// ---- Clicks on a step page ----

export function copy(btn: HTMLElement, sayId: string): void {
  const el = document.getElementById(sayId);
  const text = el ? (el.textContent || '') : '';
  const label = btn.querySelector('span');
  const say = (word: string) => {
    if (!label) return;
    label.textContent = word;
    btn.classList.add('sh-copied');
    setTimeout(() => { label.textContent = 'Copy'; btn.classList.remove('sh-copied'); }, word === 'Copied' ? 1600 : 3200);
  };
  const byHand = () => {
    const sel = window.getSelection();
    if (el && sel) { const r = document.createRange(); r.selectNodeContents(el); sel.removeAllRanges(); sel.addRange(r); }
    say('Press Ctrl+C');
  };
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => say('Copied'), byHand);
    else byHand();
  } catch (e) { byHand(); }
}

const cssEsc = (s: string) => s.replace(/["\\]/g, '\\$&');
function act(p: { body: string; draw: () => void }, a: string): void {
  const i = a.indexOf(':');
  const kind = i === -1 ? a : a.slice(0, i), id = i === -1 ? '' : a.slice(i + 1);
  const focus = (sel: string) => { const el = document.querySelector<HTMLElement>('#' + p.body + ' ' + sel); if (el) el.focus(); };
  if (kind === 'walk') {
    openWalk = openWalk === id ? '' : id;
    p.draw();
    if (openWalk) {
      focus('#sh-walk input, #sh-walk select');
      const walk = document.getElementById('sh-walk');
      if (walk && walk.scrollIntoView) walk.scrollIntoView({ block: 'nearest' });
    } else focus('[data-act="walk:' + cssEsc(id) + '"]');
    return;
  }
  if (kind === 'close') { const was = openWalk; openWalk = ''; p.draw(); focus('[data-act="walk:' + cssEsc(was) + '"]'); return; }
  if (kind === 'tab') { goTab(id); return; }
  if (kind === 'built') { pickBuiltJob(id); goTab('built'); }
}

// Typing in a field: the words follow at once (nothing else is redrawn, so the caret stays).
function typed(body: HTMLElement, el: HTMLInputElement | HTMLSelectElement): void {
  const id = el.dataset.field as string;
  vals[id] = el.value;
  body.querySelectorAll<HTMLElement>('[data-say]').forEach((s) => {
    const parts = PROMPTS[s.dataset.say as string];
    if (parts && parts.some((w) => typeof w !== 'string' && w.f === id)) s.innerHTML = wordsOf(s.dataset.say as string);
  });
}

// Each step page calls this once: the shared row handling (stage-today.ts: a name opens the card window,
// the bars open the whole checklist, a box ticks the card's own checklist), plus Copy, the walkthroughs,
// the helper buttons and the folded guide's open state.
const wired = new Set<string>();
export function wireStepPage(p: { tab: string; body: string; draw: () => void }): void {
  registerPage(p);
  if (wired.has(p.body)) return;
  const body = document.getElementById(p.body);
  if (!body) return;
  wired.add(p.body);
  body.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const c = t.closest('[data-copy]') as HTMLElement | null;
    if (c) { copy(c, c.dataset.copy as string); return; }
    const b = t.closest('[data-act]') as HTMLElement | null;
    if (b) act(p, b.dataset.act as string);
  });
  const onField = (e: Event) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    if (el && el.dataset && el.dataset.field) typed(body, el);
  };
  body.addEventListener('input', onField);
  body.addEventListener('change', onField);
  body.addEventListener('toggle', (e) => {
    const d = e.target as HTMLDetailsElement;
    if (!d || !d.dataset || !d.dataset.how) return;
    if (d.open) howOpen.add(d.dataset.how); else howOpen.delete(d.dataset.how);
  }, true);
}

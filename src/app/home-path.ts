// Home: the path of a job (Karl picked "A, the path of a job" on 2026-12-14: "I want the steps to be
// very clear and well understood. Nothing too wordy and good simple visuals to add to the readability.")
// The steps a job goes through, left to right, numbered, each with its icon, a few words of what the
// step is, who owns it, and the jobs sitting in it now as small chips.
//
// The steps are the Board's columns, in Board order, whose names start with a known step (Bid, Sold,
// Design, Cut, Panel, Deliver, Billing; the same loose match as the Today pages' stage()). A Board with
// fewer than three of those (not an APS project) shows all of its columns as plain steps. Other columns
// that hold jobs ("Loose Lumber", "Incentive") are not steps: one quiet line under the path names them.
//
// A chip carries at most one picture: Design's checklist meter, the saws' or the feet's percentage on
// Cut and Panel (the Today pages' own numbers, POST /hub/built, only when the shop pages are on), the
// delivery day on Deliver; and a small "late" mark where those pages already call a job late or passed.
// Tapping a step opens its area (Design, Cut, Panel, Deliver) or the Board; tapping a chip opens the
// job's card window, the same as the Today pages (src/app/stage-today.ts). Nothing new is stored.
import type { BoardColumn } from '../core/types';
import { escapeHtml } from '../utils/html';
import { displayNameForUsername, ensureUserRosterLoaded } from './user-roster';
import { goTab, pickArea, shownAreas, areaName } from './areas';
import { stage, cardsIn, itemsOf, countDone, tasksIn, firstStart, lastEnd, pctFor, todayIso, dayName, day10, registerPage, redrawIfShown, shopPagesOn, type Info } from './stage-today';
import { loadCut, cutNow } from './cut-today';
import { loadPanelToday, panelNow } from './panel-today';
import { deliveries } from './panel-lists';
import { scrollToBoardColumn } from '../views/board';

// How many chips a step shows before "+ N more" (Karl: keep the row tidy).
const SHOWN = 5;

// The icons: Design, Cut, Panel and Deliver reuse their area's own icon from the header; Bid, Sold and
// Billing are drawn the same way (one solid shape, white details).
const ICONS: Record<string, string> = {
  bid: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12.2V4.5A1.5 1.5 0 014.5 3h7.7a1.5 1.5 0 011.06.44l7.3 7.3a1.5 1.5 0 010 2.12l-7.7 7.7a1.5 1.5 0 01-2.12 0l-7.3-7.3A1.5 1.5 0 013 12.2z" fill="#e0a028"/><circle cx="7.6" cy="7.6" r="1.9" fill="#fff"/></svg>',
  sold: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2.5h8.2L19 7.3V20a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 015 20V3.5a1 1 0 011-1z" fill="#2e9d58"/><path d="M8.2 8.5h5.5M8.2 12h7.6" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/><path d="M8.2 17.4c1.1-1.7 1.9-1.7 2.3 0 .4 1.5 1.3 1.3 2.2-.3.8-1.4 1.6-1 2.6.3" stroke="#fff" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  billing: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 2.5h14v19l-2.33-1.6-2.33 1.6-2.34-1.6-2.33 1.6-2.34-1.6L5 21.5z" fill="#607d8b"/><path d="M8.5 7.5h7M8.5 11h7M8.5 14.5h4" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/></svg>',
  // a step on a Board that is not APS's: a plain card, in the project's theme color
  plain: '<svg viewBox="0 0 24 24" aria-hidden="true" class="hp-plain-icon"><rect x="3" y="4" width="18" height="16" rx="3" fill="currentColor"/><path d="M7.5 9.5h9M7.5 13.5h6" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg>',
};
const PERSON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><circle cx="12" cy="8" r="4" fill="currentColor"/><path d="M4 21a8 8 0 0116 0z" fill="currentColor"/></svg>';

// The known steps, in the order a job goes through them, with a few words of what each one is.
interface Kind { key: string; re: RegExp; what: string; area: string }
const KINDS: Kind[] = [
  { key: 'bid', re: /^bid/, what: 'Price the job', area: '' },
  { key: 'sold', re: /^sold/, what: 'Set up the job', area: '' },
  { key: 'design', re: /^design/, what: 'Draw the walls', area: 'design' },
  { key: 'cut', re: /^cut/, what: 'Cut the pieces', area: 'cut' },
  { key: 'panel', re: /^panel/, what: 'Build the walls', area: 'panel' },
  { key: 'deliver', re: /^deliver/, what: 'Truck it to the site', area: 'deliver' },
  { key: 'billing', re: /^bill/, what: 'Send the invoice', area: '' },
];
const labelOf = (col: BoardColumn) => String(col.label || '').trim().toLowerCase();

interface Step { col: BoardColumn; kind: Kind | null }
// The Board's columns that are steps, in Board order, and the other columns.
function stepsNow(): { steps: Step[]; others: BoardColumn[] } {
  const taken = new Set<string>();
  const steps: Step[] = [];
  const others: BoardColumn[] = [];
  BOARD_COLUMNS.forEach((col) => {
    const kind = KINDS.find((k) => k.re.test(labelOf(col)) && !taken.has(k.key));
    if (kind) { taken.add(kind.key); steps.push({ col, kind }); } else others.push(col);
  });
  if (steps.length >= 3) return { steps, others };
  return { steps: BOARD_COLUMNS.map((col) => ({ col, kind: null })), others: [] };
}

// ---- The jobs in a step, most urgent first, the way that step's Today page orders them ----

interface Chip { info: Info; pct: number | null; day: string; late: boolean }
const byName = (a: Chip, b: Chip) => a.info.label.localeCompare(b.info.label, undefined, { numeric: true });
const sortBy = (rows: { chip: Chip; key: string }[]) => rows.sort((a, b) => a.key.localeCompare(b.key) || byName(a.chip, b.chip)).map((r) => r.chip);
const plain = (info: Info): Chip => ({ info, pct: null, day: '', late: false });

function chipsFor(step: Step): Chip[] {
  const col = step.col;
  const today = todayIso();
  const key = step.kind ? step.kind.key : '';
  if (key === 'design') {
    // Design Today: the share of the Design checklist ticked; soonest Cut first
    const cut = stage(/^cut/);
    return sortBy(cardsIn(col).map((info) => {
      const items = itemsOf(info.card, col);
      const pct = items.length ? Math.round((countDone(items) / items.length) * 100) : null;
      return { chip: { info, pct, day: '', late: false }, key: firstStart(tasksIn(info.phase, cut)) || '9' };
    }));
  }
  if (key === 'cut') {
    // Cut Today: the saws' percentage; late when its Cut was due before today and it is not all cut
    const rows = shopPagesOn() ? cutNow() : [];
    return sortBy(cardsIn(col).map((info) => {
      const due = lastEnd(tasksIn(info.phase, col));
      const pct = pctFor(info, rows, 'cut').pct;
      return { chip: { info, pct, day: '', late: !!due && due < today && (pct === null || pct < 100) }, key: due || '9' };
    }));
  }
  if (key === 'panel') {
    // Panel Today: the Built page's percentage; late when Panel was due before today and its checklist is not done
    const rows = shopPagesOn() ? panelNow() : [];
    return sortBy(cardsIn(col).map((info) => {
      const mine = tasksIn(info.phase, col);
      const due = lastEnd(mine);
      const items = itemsOf(info.card, col);
      const all = items.length > 0 && countDone(items) === items.length;
      return { chip: { info, pct: pctFor(info, rows, 'built').pct, day: '', late: !all && !!due && due < today }, key: due || firstStart(mine) || '9' };
    }));
  }
  if (key === 'deliver') {
    // Deliver: the delivery day; "late" for one whose day passed with its Deliver checklist not done
    const lists = deliveries();
    const passed = new Set(lists ? lists.passed.map((r) => String(r.info.card.id)) : []);
    return sortBy(cardsIn(col).map((info) => {
      const dates = tasksIn(info.phase, col).map((x) => day10(x.t.start)).filter(Boolean).sort();
      const date = dates.filter((d) => d >= today)[0] || dates.slice(-1)[0] || '';
      const late = passed.has(String(info.card.id));
      return { chip: { info, pct: null, day: date ? dayName(date) : '', late }, key: (late ? '0' : '1') + (date || '9') };
    }));
  }
  if (key === 'sold') {
    // what Design waits on, soonest Cut first (Design Today's "Coming from Sold")
    const cut = stage(/^cut/);
    return sortBy(cardsIn(col).map((info) => ({ chip: plain(info), key: firstStart(tasksIn(info.phase, cut)) || '9' })));
  }
  // any other step: the soonest start in that stage first
  return sortBy(cardsIn(col).map((info) => ({ chip: plain(info), key: firstStart(tasksIn(info.phase, col)) || '9' })));
}

// ---- Drawing ----

const firstName = (username: string) => (displayNameForUsername(username) || '').trim().split(/\s+/)[0] || '';
const jobsWord = (n: number) => (n === 1 ? 'job' : 'jobs');

// Where a step's header (and its "+ N more") takes you: its area when that area shows, else the Board.
function targetOf(step: Step): { go: string; name: string } {
  const area = step.kind ? step.kind.area : '';
  if (area && shownAreas().indexOf(area) !== -1) return { go: 'area:' + area, name: areaName(area) || step.col.label };
  return { go: 'board:' + step.col.id, name: 'the Board' };
}

function iconOf(step: Step): string {
  if (!step.kind) return ICONS.plain;
  if (ICONS[step.kind.key]) return ICONS[step.kind.key];
  const svg = document.querySelector('#area-' + step.kind.area + ' svg');
  if (!svg) return ICONS.plain;
  const copy = svg.cloneNode(true) as SVGElement;
  copy.removeAttribute('width');
  copy.removeAttribute('height');
  return copy.outerHTML;
}

function chipHtml(c: Chip): string {
  const extra = c.pct !== null
    ? '<span class="hp-meter" aria-hidden="true"><i style="width:' + Math.max(0, Math.min(100, c.pct)) + '%"></i></span><span class="hp-pct">' + c.pct + '%</span>'
    : c.day ? '<span class="hp-day">' + escapeHtml(c.day) + '</span>' : '';
  const late = c.late ? '<span class="hp-late">late</span>' : '';
  return '<button type="button" class="hp-chip" data-open-card="' + escapeHtml(String(c.info.card.id)) + '" title="Open this job\'s card">' +
    '<span class="hp-chip-name">' + escapeHtml(c.info.label) + '</span>' +
    (extra || late ? '<span class="hp-chip-line">' + extra + late + '</span>' : '') + '</button>';
}

function stepHtml(step: Step, n: number): string {
  const chips = chipsFor(step);
  const t = targetOf(step);
  const owner = step.col.checklistAssigneeOverride ? firstName(step.col.checklistAssigneeOverride) : '';
  const more = chips.length - SHOWN;
  return '<li class="hp-step" data-col="' + escapeHtml(step.col.id) + '">' +
    '<div class="hp-side">' +
      '<button type="button" class="hp-head" data-go="' + escapeHtml(t.go) + '" title="Open ' + escapeHtml(t.name) + '">' +
        '<span class="hp-top"><span class="hp-num" aria-hidden="true">' + n + '</span><span class="hp-icon" aria-hidden="true">' + iconOf(step) + '</span></span>' +
        '<span class="hp-name">' + escapeHtml(step.col.label) + '</span>' +
        (step.kind ? '<span class="hp-what">' + escapeHtml(step.kind.what) + '</span>' : '') +
      '</button>' +
      '<div class="hp-meta"><span class="hp-count"><b>' + chips.length + '</b> ' + jobsWord(chips.length) + '</span>' +
        (owner ? '<span class="hp-who" title="Owns this step">' + PERSON + '<span>' + escapeHtml(owner) + '</span></span>' : '') + '</div>' +
    '</div>' +
    (chips.length ? '<div class="hp-body"><div class="hp-jobs">' + chips.slice(0, SHOWN).map(chipHtml).join('') + '</div>' +
      (more > 0 ? '<button type="button" class="hp-more" data-go="' + escapeHtml(t.go) + '" title="Open ' + escapeHtml(t.name) + '">+ ' + more + ' more</button>' : '') + '</div>' : '') +
    '</li>';
}

let rosterAsked = false;
function draw(): void {
  const body = document.getElementById('homePathBody');
  if (!body) return;
  const { steps, others } = stepsNow();
  const also = others.map((col) => ({ col, n: cardsIn(col).length })).filter((x) => x.n > 0);
  body.innerHTML = '<ol class="hp-path' + (steps.length > 8 ? ' hp-many' : '') + '" aria-label="The path of a job">' +
    steps.map((s, i) => stepHtml(s, i + 1)).join('') + '</ol>' +
    (also.length ? '<button type="button" class="hp-also" data-go="board:" title="Open the Board">Also on the Board: ' +
      also.map((x) => escapeHtml(x.col.label) + ' ' + x.n).join(' · ') + '</button>' : '');
  // the owners' first names come from the team list; ask for it once
  if (!cachedUserRoster && !rosterAsked && steps.some((s) => s.col.checklistAssigneeOverride)) {
    rosterAsked = true;
    void ensureUserRosterLoaded().then(() => redrawIfShown('home'));
  }
}

const homeShown = () => { const p = document.getElementById('panel-home'); return !!p && p.classList.contains('active'); };

// The saws' and the feet's numbers: asked when Home is shown (each time), and filled in when they come.
let asked = false;
function load(force: boolean): void {
  if (!shopPagesOn() || !homeShown() || (asked && !force)) return;
  const asks: Promise<void>[] = [];
  if (stage(/^cut/)) asks.push(loadCut());
  if (stage(/^panel/)) asks.push(loadPanelToday());
  if (!asks.length) return;
  asked = true;
  void Promise.all(asks).then(() => redrawIfShown('home'));
}

// A step's header, its "+ N more" and the "Also on the Board" line.
function open(go: string): void {
  const [kind, id] = [go.slice(0, go.indexOf(':')), go.slice(go.indexOf(':') + 1)];
  if (kind === 'area') { pickArea(id); return; }
  goTab('board');
  if (id) scrollToBoardColumn(id);
}

let wired = false;
function wire(): void {
  registerPage({ tab: 'home', body: 'homePathBody', draw });
  if (wired) return;
  const body = document.getElementById('homePathBody');
  if (!body) return;
  wired = true;
  body.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('[data-go]') as HTMLElement | null;
    if (b) open(b.dataset.go as string);
  });
}

// renderAll() calls this (through renderHomeDashboard()): a new snapshot, another project. Only while
// Home shows (it is drawn fresh each time it is opened), and not under someone's keyboard focus on it.
export function drawHomePath(): void {
  wire();
  if (!homeShown()) return;
  redrawIfShown('home');
  load(false);
}
// switchTab('home') calls this: fresh numbers each time Home is shown.
export function showHomePath(): void {
  wire();
  draw();
  load(true);
}

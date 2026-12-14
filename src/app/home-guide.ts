// Home: how a job runs at APS (Karl approved the mockup on 2026-12-14: "Yes I like it, let's build it").
// A track of the steps across the top (number, icon in a round station, name, owner's first name); the
// picked step opens below as a guide: what the step is, buttons to do the next thing, who owns it, when
// it starts and when it is done, and its checklist in order with a few words of guidance and who does
// each item. No jobs are listed here; the only trace of them is a count on a button ("Jobs in Bid (2)").
//
// The steps are the Board's columns, in Board order, whose names start with a known step (Bid, Sold,
// Design, Cut, Panel, Deliver, Billing; the same loose match as the Today pages' stage()). A Board with
// fewer than three of those (not an APS project) shows all of its columns as plain steps, with their
// own checklist and assignee only. The checklist lines are the column's real standard checklist
// (defaultChecklist, in its order), so an edit on the Board shows here; ITEMS below only adds the
// guidance words and who does it, for the items APS knows.
//
// "Tell Claude" (Karl: "It should just explain what I need to tell Claude and maybe even include the
// prompt"): at APS, Claude does the office legwork when Karl asks it in a chat on the office computer.
// TeamSync starts nothing and stores nothing here: the walkthroughs (Bid a new job, Mark a job sold)
// and the small boxes on Design and Billing build the exact words to paste, with a Copy button.
import type { BoardColumn } from '../core/types';
import { escapeHtml } from '../utils/html';
import { getStoredUsername } from '../auth/session';
import { displayNameForUsername, ensureUserRosterLoaded } from './user-roster';
import { goTab, pickArea, shownAreas } from './areas';
import { cardsIn, registerPage, redrawIfShown } from './stage-today';
import { scrollToBoardColumn } from '../views/board';

// ---- The steps APS knows ----

interface Kind { key: string; re: RegExp; area: string; line: string; starts: string; ends: string }
const KINDS: Kind[] = [
  { key: 'bid', re: /^bid/, area: '', line: 'Price the job and send the customer a proposal.', starts: 'Plans come in from a customer', ends: 'The customer says yes' },
  { key: 'sold', re: /^sold/, area: '', line: 'Turn a won bid into a real job with a P.O. and a folder.', starts: 'The customer says yes', ends: 'Submittals are in' },
  { key: 'design', re: /^design/, area: 'design', line: 'Draw the walls, check them, and release them to the shop.', starts: 'Submittals are in', ends: 'You release it to the shop' },
  { key: 'cut', re: /^cut/, area: 'cut', line: 'Cut every piece on the saws.', starts: 'Design is released', ends: 'All pieces are cut' },
  { key: 'panel', re: /^panel/, area: 'panel', line: 'Build the walls and stack them in bunks.', starts: 'Pieces are cut', ends: 'Bunks are stacked and labeled' },
  { key: 'deliver', re: /^deliver/, area: 'deliver', line: 'Load the trucks and get the walls to the site.', starts: 'Bunks are ready', ends: 'The last truck is delivered' },
  { key: 'billing', re: /^bill/, area: '', line: 'Check the hours against the bid and send the invoice.', starts: 'The job is delivered', ends: 'The invoice is sent' },
];

// The checklist items APS knows, keyed by their text (lower case, trimmed): a few words of guidance and
// who does it. 'owner' = whoever the column's assignee settings give for that item.
type Who = 'claude' | 'auto' | 'karl' | 'owner';
const ITEMS: Record<string, { guide: string; who: Who }> = {
  'plans in the bidding folder': { guide: 'A job folder is made and the plan set goes in it.', who: 'claude' },
  'takeoff (wall feet)': { guide: 'Exterior and interior wall feet, measured off the plans.', who: 'claude' },
  'material takeoff': { guide: 'Every stick, sheet and fastener, with the math shown.', who: 'claude' },
  'hours and price': { guide: 'Design, cut and panel hours, then the price.', who: 'claude' },
  'proposal made': { guide: 'The proposal sheet, ready to read.', who: 'claude' },
  'karl approved the price': { guide: 'You look it over and say yes or change it.', who: 'karl' },
  'proposal sent to the customer': { guide: 'It goes to the customer from you.', who: 'karl' },
  'p.o. number assigned': { guide: 'The next APS number goes on the job.', who: 'claude' },
  'job folder named with the p.o.': { guide: 'So the folder and TeamSync match.', who: 'claude' },
  'bid hours in teamsync': { guide: 'The hours to beat, kept on the job.', who: 'claude' },
  'dwg of the plans': { guide: 'A CAD drawing made from the plan PDF.', who: 'claude' },
  'documents folder made': { guide: 'Where trusses, submittals and reviews go.', who: 'claude' },
  'submittals list made': { guide: 'What we need from others before design.', who: 'claude' },
  'submittals in': { guide: 'Trusses, windows and doors are in the folder.', who: 'claude' },
  'headers sized before design': { guide: 'Sized from the structural and the truss loads.', who: 'auto' },
  'vertex design (import)': { guide: 'You frame the walls in Vertex.', who: 'karl' },
  'panel review': { guide: 'Panels checked against plans, trusses and markups.', who: 'claude' },
  'headers checked': { guide: 'Run again on the finished panels.', who: 'auto' },
  'elevation sheets': { guide: 'Wall height sheet for each floor.', who: 'claude' },
  'bunks and trucks planned': { guide: 'Stacks and loads set in Bunk Organizer.', who: 'claude' },
  'karl released it to the shop': { guide: 'Nothing is cut until you say so.', who: 'karl' },
  'ehx': { guide: 'The saw files are loaded.', who: 'owner' },
  'lumber on hand': { guide: 'The yard has what this job needs.', who: 'owner' },
  'cut done': { guide: 'The saws report the pieces by themselves. Tick when it reads done.', who: 'owner' },
  'exterior walls built': { guide: 'Tap each panel on the Built page as it is done.', who: 'owner' },
  'interior walls built': { guide: 'Same. TeamSync adds up the feet per day.', who: 'owner' },
  'bunks stacked and labeled': { guide: 'In the order the Bunk Organizer set.', who: 'owner' },
  'trucks planned': { guide: 'Which bunks ride on which truck.', who: 'owner' },
  'delivery ticket made': { guide: 'One per truck.', who: 'owner' },
  'delivered': { guide: 'Tick it the day it lands.', who: 'owner' },
  'real hours checked against the bid': { guide: 'Timesheet hours beside the bid hours.', who: 'claude' },
  'invoice sent': { guide: 'Bludorn Builders jobs skip this.', who: 'karl' },
};
const norm = (s: unknown) => String(s || '').trim().toLowerCase();

// The icons: Design, Cut, Panel and Deliver reuse their area's own icon from the header; Bid, Sold and
// Billing are drawn the same way (one solid shape, white details).
const ICONS: Record<string, string> = {
  bid: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12.2V4.5A1.5 1.5 0 014.5 3h7.7a1.5 1.5 0 011.06.44l7.3 7.3a1.5 1.5 0 010 2.12l-7.7 7.7a1.5 1.5 0 01-2.12 0l-7.3-7.3A1.5 1.5 0 013 12.2z" fill="#e0a028"/><circle cx="7.6" cy="7.6" r="1.9" fill="#fff"/></svg>',
  sold: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2.5h8.2L19 7.3V20a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 015 20V3.5a1 1 0 011-1z" fill="#2e9d58"/><path d="M8.2 8.5h5.5M8.2 12h7.6" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/><path d="M8.2 17.4c1.1-1.7 1.9-1.7 2.3 0 .4 1.5 1.3 1.3 2.2-.3.8-1.4 1.6-1 2.6.3" stroke="#fff" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  billing: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 2.5h14v19l-2.33-1.6-2.33 1.6-2.34-1.6-2.33 1.6-2.34-1.6L5 21.5z" fill="#607d8b"/><path d="M8.5 7.5h7M8.5 11h7M8.5 14.5h4" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/></svg>',
  // a step on a Board that is not APS's: a plain card, in the project's theme color
  plain: '<svg viewBox="0 0 24 24" aria-hidden="true" class="hg-plain-icon"><rect x="3" y="4" width="18" height="16" rx="3" fill="currentColor"/><path d="M7.5 9.5h9M7.5 13.5h6" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg>',
};
const COPY_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 8V5a2 2 0 00-2-2H6a2 2 0 00-2 2v10a2 2 0 002 2h2" fill="none" stroke="currentColor" stroke-width="2"/></svg>';

// ---- "Tell Claude": the fill-in fields and the exact words ----

interface Field { label: string; blank: string; jobsOf?: string; placeholder?: string }
const FIELDS: Record<string, Field> = {
  'bid-job': { label: 'Job name', blank: '[job name]' },
  'bid-cust': { label: 'Customer', blank: '[customer]' },
  'bid-where': { label: 'Where the plans are', blank: '[where the plans are]', placeholder: 'my Downloads folder' },
  'sold-job': { label: 'The job', blank: '[job]', jobsOf: 'bid' },
  'design-job': { label: 'Job', blank: '[job]', jobsOf: 'design' },
  'bill-job': { label: 'Job', blank: '[job]', jobsOf: 'billing' },
};
// The words, exactly (these are the phrases the assistant is set up to recognize); { f } is a field.
type Part = string | { f: string };
const PROMPTS: Record<string, Part[]> = {
  bid: ['New bid: ', { f: 'bid-job' }, ' for ', { f: 'bid-cust' }, '. The plans are in ', { f: 'bid-where' }, '. Bid this job and set it up.'],
  sold: [{ f: 'sold-job' }, ' sold. Assign a P.O. and set up the job.'],
  'design-next': ["What's next on ", { f: 'design-job' }, '?'],
  'design-review': ['Review the panels for ', { f: 'design-job' }, '.'],
  'design-elev': ['Make the elevation sheets for ', { f: 'design-job' }, '.'],
  'bill-hours': ['Check the real hours against the bid for ', { f: 'bill-job' }, '.'],
};
// The two walkthroughs, opened by a step's first button.
const WALKS: Record<string, { title: string; ready: string; fields: string[]; prompt: string }> = {
  bid: { title: 'Bid a new job', ready: 'The plan set (PDF) saved on the office computer, the job name and the customer.', fields: ['bid-job', 'bid-cust', 'bid-where'], prompt: 'bid' },
  sold: { title: 'Mark a job sold', ready: 'Which job the customer said yes to.', fields: ['sold-job'], prompt: 'sold' },
};
// The small boxes under a step's checklist, for its Claude-run items.
const ASKS: Record<string, { field: string; prompts: string[] }> = {
  design: { field: 'design-job', prompts: ['design-next', 'design-review', 'design-elev'] },
  billing: { field: 'bill-job', prompts: ['bill-hours'] },
};
const WHERE = 'Open Claude on the office computer, paste it, and press Enter.';

// ---- What stays while TeamSync is open ----
let picked = '';                         // the column id the person picked ('' = not yet)
let openWalk = '';                       // 'bid' | 'sold' | ''
const vals: Record<string, string> = {}; // what the person typed or picked in the fields

// ---- The steps now ----

interface Step { col: BoardColumn; kind: Kind | null }
const labelOf = (col: BoardColumn) => norm(col.label);
function stepsNow(): { steps: Step[]; aps: boolean } {
  const taken = new Set<string>();
  const steps: Step[] = [];
  BOARD_COLUMNS.forEach((col) => {
    const kind = KINDS.find((k) => k.re.test(labelOf(col)) && !taken.has(k.key));
    if (kind) { taken.add(kind.key); steps.push({ col, kind }); }
  });
  if (steps.length >= 3) return { steps, aps: true };
  return { steps: BOARD_COLUMNS.map((col) => ({ col, kind: null })), aps: false };
}

const me = () => norm(viewAsUsername || getStoredUsername());
const firstName = (username: string) => (displayNameForUsername(username) || username || '').trim().split(/\s+/)[0] || '';
const ownerOf = (col: BoardColumn) => String(col.checklistAssigneeOverride || '');
// Who the column's assignee settings give an item ('' = nobody): its assignee, unless the column sends
// the checklist to that person for some items only and this is not one of them.
function assigneeFor(col: BoardColumn, itemId: string): string {
  const who = ownerOf(col);
  if (!who) return '';
  const only = Array.isArray(col.checklistAssignOnly) ? col.checklistAssignOnly : null;
  return !only || only.indexOf(itemId) !== -1 ? who : '';
}

// The step shown: the one picked; else the first owned by the person signed in; else the first.
function current(steps: Step[]): number {
  const i = steps.findIndex((s) => s.col.id === picked);
  if (i !== -1) return i;
  const mine = me();
  const own = mine ? steps.findIndex((s) => norm(ownerOf(s.col)) === mine) : -1;
  return own !== -1 ? own : 0;
}

interface Line { id: string; text: string; guide: string; who: Who | 'person' | ''; name: string }
function linesOf(step: Step, aps: boolean): Line[] {
  return (step.col.defaultChecklist || []).filter((d) => d && String(d.text || '').trim()).map((d) => {
    const known = aps && step.kind ? ITEMS[norm(d.text)] : undefined;
    const person = firstName(assigneeFor(step.col, String(d.id)));
    if (!known) return { id: String(d.id), text: d.text, guide: '', who: person ? 'person' : '', name: person };
    if (known.who === 'claude') return { id: String(d.id), text: d.text, guide: known.guide, who: 'claude', name: 'Claude' };
    if (known.who === 'auto') return { id: String(d.id), text: d.text, guide: known.guide, who: 'auto', name: 'Runs by itself' };
    if (known.who === 'karl') return { id: String(d.id), text: d.text, guide: known.guide, who: 'karl', name: 'Karl' };
    return { id: String(d.id), text: d.text, guide: known.guide, who: person ? 'person' : '', name: person };
  });
}

// ---- The buttons ----

const tabOk = (tab: string) => { const el = document.getElementById('tab-' + tab); return !!el && !el.hidden; };
const areaOk = (area: string) => shownAreas().indexOf(area) !== -1;
interface Btn { label: string; act: string; ok: boolean }
function buttonsOf(step: Step, aps: boolean): Btn[] {
  const col = step.col;
  const n = cardsIn(col).length;
  const board: Btn = { label: 'Jobs in ' + col.label + ' (' + n + ')', act: 'board:' + col.id, ok: tabOk('board') };
  if (!aps || !step.kind) return [board];
  const key = step.kind.key;
  const list: Btn[] =
    key === 'bid' ? [{ label: 'Bid a new job', act: 'walk:bid', ok: true }, board]
    : key === 'sold' ? [{ label: 'Mark a job sold', act: 'walk:sold', ok: true }, board]
    : key === 'design' ? [{ label: 'Open Design', act: 'area:design', ok: areaOk('design') }, { label: 'Bunk Organizer', act: 'tab:bunks', ok: tabOk('bunks') }]
    : key === 'cut' ? [{ label: 'Open Cut', act: 'area:cut', ok: areaOk('cut') }, { label: 'See the saws', act: 'tab:csaws', ok: tabOk('csaws') }]
    : key === 'panel' ? [{ label: 'Mark panels built', act: 'tab:built', ok: tabOk('built') }, { label: 'Open Panel', act: 'area:panel', ok: areaOk('panel') }]
    : key === 'deliver' ? [{ label: "This week's deliveries", act: 'tab:pdeliver', ok: tabOk('pdeliver') }, { label: 'Plan trucks', act: 'tab:bunks', ok: tabOk('bunks') }]
    : [{ label: 'Jobs to invoice (' + n + ')', act: board.act, ok: board.ok }];
  const shown = list.filter((b) => b.ok);
  // none of its pages here: the Board's column still is
  return shown.length ? shown : [board].filter((b) => b.ok);
}

// ---- Drawing ----

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
const countWord = (n: number) => WORDS[n] || String(n);
const attr = (s: string) => escapeHtml(s);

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

// The jobs a "Job" picker offers: the visible Board cards in that step's column, by name.
function jobsFor(key: string, steps: Step[]): string[] {
  const s = steps.find((x) => x.kind && x.kind.key === key);
  if (!s) return [];
  const names = cardsIn(s.col).map((i) => i.label);
  return names.filter((n, i) => names.indexOf(n) === i).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
// A field's value as it goes into the words ('' = still blank); a picked job that left its step is blank.
function valueOf(id: string, steps: Step[]): string {
  const v = String(vals[id] || '').trim();
  const f = FIELDS[id];
  if (v && f.jobsOf) { const jobs = jobsFor(f.jobsOf, steps); if (jobs.length && jobs.indexOf(v) === -1) return ''; }
  return v;
}
// The words: as plain text (what Copy puts on the clipboard) and as HTML (blanks marked).
function wordsOf(id: string, steps: Step[], html: boolean): string {
  const parts = PROMPTS[id];
  return parts.map((p, i) => {
    if (typeof p === 'string') return html ? escapeHtml(p) : p;
    let v = valueOf(p.f, steps);
    const next = parts[i + 1];
    if (v && typeof next === 'string' && next.charAt(0) === '.' && /\.$/.test(v)) v = v.slice(0, -1);   // "Downloads." + ". Bid..."
    if (v) return html ? escapeHtml(v) : v;
    const blank = FIELDS[p.f].blank;
    return html ? '<span class="hg-blank">' + escapeHtml(blank) + '</span>' : blank;
  }).join('');
}

function fieldHtml(id: string, steps: Step[]): string {
  const f = FIELDS[id];
  const el = 'hg-f-' + id;
  const v = String(vals[id] || '');
  const jobs = f.jobsOf ? jobsFor(f.jobsOf, steps) : [];
  const input = jobs.length
    ? '<select id="' + el + '" data-field="' + id + '"><option value="">Pick a job</option>' +
      jobs.map((j) => '<option value="' + attr(j) + '"' + (j === v ? ' selected' : '') + '>' + escapeHtml(j) + '</option>').join('') + '</select>'
    : '<input type="text" id="' + el + '" data-field="' + id + '" value="' + attr(v) + '" autocomplete="off"' + (f.placeholder ? ' placeholder="' + attr(f.placeholder) + '"' : '') + '>';
  return '<div class="hg-field"><label for="' + el + '">' + escapeHtml(f.label) + '</label>' + input + '</div>';
}
function sayHtml(id: string, steps: Step[]): string {
  return '<div class="hg-say-row"><p class="hg-say" id="hg-say-' + id + '" data-say="' + id + '">' + wordsOf(id, steps, true) + '</p>' +
    '<button type="button" class="hg-copy" data-copy="' + id + '" aria-describedby="hg-say-' + id + '">' + COPY_ICON + '<span>Copy</span></button></div>';
}

function walkHtml(key: string, lines: Line[], steps: Step[]): string {
  const w = WALKS[key];
  const claude = lines.filter((l) => l.who === 'claude');
  const yours = lines.filter((l) => l.who !== 'claude' && l.who !== 'auto');
  const list = (xs: Line[], none: string) => xs.length ? '<ul class="hg-mini">' + xs.map((l) => '<li>' + escapeHtml(l.text) + '</li>').join('') + '</ul>' : '<p class="hg-quiet">' + none + '</p>';
  return '<section class="hg-walk" id="hg-walk" aria-labelledby="hg-walk-title">' +
    '<div class="hg-walk-head"><h4 id="hg-walk-title">' + escapeHtml(w.title) + ' <span>· what to tell Claude</span></h4>' +
      '<button type="button" class="hg-close" data-act="close">Close</button></div>' +
    '<div class="hg-walk-grid">' +
      '<div class="hg-card hg-ready"><span class="hg-card-cap">1 · Have ready</span><p>' + escapeHtml(w.ready) + '</p></div>' +
      '<div class="hg-card hg-tell"><span class="hg-card-cap">2 · Tell Claude</span>' +
        '<div class="hg-fields">' + w.fields.map((f) => fieldHtml(f, steps)).join('') + '</div>' +
        sayHtml(w.prompt, steps) + '<p class="hg-where">' + WHERE + '</p></div>' +
      '<div class="hg-card"><span class="hg-card-cap">3 · What Claude does next</span>' + list(claude, 'Nothing on this step\'s checklist.') + '</div>' +
      '<div class="hg-card"><span class="hg-card-cap">4 · Your part</span>' + list(yours, 'Nothing on this list. Claude says when it is done.') + '</div>' +
    '</div></section>';
}

function askHtml(key: string, steps: Step[]): string {
  const a = ASKS[key];
  if (!a) return '';
  return '<section class="hg-ask" aria-labelledby="hg-ask-title">' +
    '<div class="hg-ask-head"><h4 class="hg-cap" id="hg-ask-title">Tell Claude</h4>' + fieldHtml(a.field, steps) + '</div>' +
    a.prompts.map((p) => sayHtml(p, steps)).join('') +
    '<p class="hg-where">' + WHERE + '</p></section>';
}

function lineHtml(l: Line, i: number): string {
  const who = l.who ? '<span class="hg-who hg-who-' + l.who + '">' + escapeHtml(l.name) + '</span>' : '';
  return '<li><span class="hg-i" aria-hidden="true">' + (i + 1) + '</span><span class="hg-item"><b>' + escapeHtml(l.text) + '</b>' +
    (l.guide ? '<small>' + escapeHtml(l.guide) + '</small>' : '') + '</span>' + who + '</li>';
}

function panelHtml(steps: Step[], at: number, aps: boolean): string {
  const step = steps[at];
  const col = step.col;
  const kind = aps ? step.kind : null;
  const next = steps[at + 1];
  const owner = ownerOf(col) ? firstName(ownerOf(col)) : '';
  const lines = linesOf(step, aps);
  const btns = buttonsOf(step, aps);
  const facts: string[] = [];
  if (owner) facts.push('<div><dt>Owner</dt><dd><b>' + escapeHtml(owner) + '</b></dd></div>');
  if (kind) {
    facts.push('<div><dt>Starts when</dt><dd>' + escapeHtml(kind.starts) + '</dd></div>');
    facts.push('<div><dt>Done when</dt><dd>' + escapeHtml(kind.ends) + (next ? ', then it moves to <b>' + escapeHtml(next.col.label) + '</b>' : '') + '</dd></div>');
  } else if (next) {
    facts.push('<div><dt>Next on the Board</dt><dd><b>' + escapeHtml(next.col.label) + '</b></dd></div>');
  }
  const walk = aps && kind && openWalk && openWalk === kind.key && WALKS[openWalk] ? walkHtml(openWalk, lines, steps) : '';
  return '<div class="hg-panel" id="hg-panel" role="tabpanel" aria-labelledby="hg-tab-' + at + '">' +
    '<div class="hg-what">' +
      '<div class="hg-eyebrow">Step ' + (at + 1) + ' of ' + steps.length + '</div>' +
      '<h3 class="hg-title">' + escapeHtml(col.label) + '</h3>' +
      (kind ? '<p class="hg-line">' + escapeHtml(kind.line) + '</p>' : '') +
      (btns.length ? '<div class="hg-btns">' + btns.map((b, i) => {
        const walkBtn = b.act.indexOf('walk:') === 0;
        const isOpen = walkBtn && openWalk === b.act.slice(5);
        return '<button type="button" class="hg-btn' + (i ? ' hg-btn-ghost' : '') + '" data-act="' + attr(b.act) + '"' +
          (walkBtn ? ' aria-expanded="' + isOpen + '"' + (isOpen ? ' aria-controls="hg-walk"' : '') : '') + '>' + escapeHtml(b.label) + '</button>';
      }).join('') + '</div>' : '') +
      (facts.length ? '<dl class="hg-facts">' + facts.join('') + '</dl>' : '') +
    '</div>' +
    walk +
    '<div class="hg-how">' +
      '<h4 class="hg-cap">What happens, in order</h4>' +
      (lines.length ? '<ol class="hg-list">' + lines.map(lineHtml).join('') + '</ol>'
        : '<p class="hg-quiet">No checklist for this step yet. Add one on the Board: the column\'s menu, Default Checklist.</p>') +
      (aps && kind ? askHtml(kind.key, steps) : '') +
    '</div>' +
  '</div>';
}

function trackHtml(steps: Step[], at: number): string {
  return '<div class="hg-track' + (steps.length > 8 ? ' hg-many' : '') + '" role="tablist" aria-label="Steps of a job" style="--n:' + steps.length + '">' +
    steps.map((s, i) => {
      const owner = ownerOf(s.col) ? firstName(ownerOf(s.col)) : '';
      return '<button type="button" class="hg-stn" role="tab" id="hg-tab-' + i + '" data-step="' + attr(s.col.id) + '" aria-selected="' + (i === at) + '" aria-controls="hg-panel" tabindex="' + (i === at ? 0 : -1) + '">' +
        '<span class="hg-dot"><span class="hg-n" aria-hidden="true">' + (i + 1) + '</span>' + iconOf(s) + '</span>' +
        '<span class="hg-stn-name">' + escapeHtml(s.col.label) + '</span>' +
        '<span class="hg-stn-who">' + (owner ? '<span class="hg-sr">, </span>' + escapeHtml(owner) : '') + '</span></button>';
    }).join('') + '</div>';
}

let rosterAsked = false;
function draw(): void {
  const body = document.getElementById('homeGuideBody');
  if (!body) return;
  const { steps, aps } = stepsNow();
  if (!steps.length) {
    body.innerHTML = '<div class="hg"><div class="hg-lead"><h2>How a job runs</h2></div><p class="hg-quiet">This project\'s Board has no columns yet.</p></div>';
    return;
  }
  const at = current(steps);
  const first = steps[0].col.label, last = steps[steps.length - 1].col.label;
  body.innerHTML = '<div class="hg">' +
    '<div class="hg-lead"><h2>How a job runs' + (aps ? ' at APS' : '') + '</h2>' +
      '<span>' + countWord(steps.length) + (steps.length === 1 ? ' step' : ' steps') + (steps.length > 1 ? ', ' + escapeHtml(first.toLowerCase()) + ' to ' + escapeHtml(last.toLowerCase()) : '') + '. Pick one.</span></div>' +
    trackHtml(steps, at) + panelHtml(steps, at, aps) + '</div>';
  // the owners' first names come from the team list; ask for it once
  if (!cachedUserRoster && !rosterAsked && BOARD_COLUMNS.some((c) => c.checklistAssigneeOverride)) {
    rosterAsked = true;
    void ensureUserRosterLoaded().then(() => redrawIfShown('home'));
  }
}

// Redraw for an action of the person, then put their focus back where it belongs.
function drawAndFocus(sel: string): void {
  draw();
  const el = sel ? document.querySelector<HTMLElement>('#homeGuideBody ' + sel) : null;
  if (el) el.focus();
}

function pick(colId: string): void {
  if (colId !== picked) openWalk = '';
  picked = colId;
  drawAndFocus('.hg-stn[data-step="' + cssEsc(colId) + '"]');
}
const cssEsc = (s: string) => s.replace(/["\\]/g, '\\$&');

function act(a: string): void {
  const i = a.indexOf(':');
  const kind = i === -1 ? a : a.slice(0, i), id = i === -1 ? '' : a.slice(i + 1);
  if (kind === 'walk') {
    openWalk = openWalk === id ? '' : id;
    if (openWalk) {
      draw();
      const first = document.querySelector<HTMLElement>('#hg-walk input, #hg-walk select');
      if (first) first.focus();
      const walk = document.getElementById('hg-walk');
      if (walk && walk.scrollIntoView) walk.scrollIntoView({ block: 'nearest' });
    } else drawAndFocus('[data-act="walk:' + cssEsc(id) + '"]');
    return;
  }
  if (kind === 'close') { const was = openWalk; openWalk = ''; drawAndFocus('[data-act="walk:' + cssEsc(was) + '"]'); return; }
  if (kind === 'area') { pickArea(id); return; }
  if (kind === 'tab') { goTab(id); return; }
  if (kind === 'board') { goTab('board'); if (id) scrollToBoardColumn(id); }
}

// Copy: the clipboard when the browser allows it; otherwise the words are selected to copy by hand.
function copy(btn: HTMLElement, id: string): void {
  const { steps } = stepsNow();
  const text = wordsOf(id, steps, false);
  const label = btn.querySelector('span');
  const say = (word: string) => {
    if (!label) return;
    label.textContent = word;
    btn.classList.add('hg-copied');
    setTimeout(() => { label.textContent = 'Copy'; btn.classList.remove('hg-copied'); }, word === 'Copied' ? 1600 : 3200);
  };
  const byHand = () => {
    const el = document.getElementById('hg-say-' + id);
    const sel = window.getSelection();
    if (el && sel) { const r = document.createRange(); r.selectNodeContents(el); sel.removeAllRanges(); sel.addRange(r); }
    say('Press Ctrl+C');
  };
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => say('Copied'), byHand);
    else byHand();
  } catch (e) { byHand(); }
}

// Typing in a field: the words under it follow at once (nothing else is redrawn, so the caret stays).
function typed(el: HTMLInputElement | HTMLSelectElement): void {
  const id = el.dataset.field as string;
  vals[id] = el.value;
  const { steps } = stepsNow();
  document.querySelectorAll<HTMLElement>('#homeGuideBody [data-say]').forEach((p) => {
    const words = PROMPTS[p.dataset.say as string];
    if (words && words.some((w) => typeof w !== 'string' && w.f === id)) p.innerHTML = wordsOf(p.dataset.say as string, steps, true);
  });
}

let wired = false;
function wire(): void {
  registerPage({ tab: 'home', body: 'homeGuideBody', draw });
  if (wired) return;
  const body = document.getElementById('homeGuideBody');
  if (!body) return;
  wired = true;
  body.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const stn = t.closest('.hg-stn') as HTMLElement | null;
    if (stn) { pick(stn.dataset.step as string); return; }
    const c = t.closest('[data-copy]') as HTMLElement | null;
    if (c) { copy(c, c.dataset.copy as string); return; }
    const b = t.closest('[data-act]') as HTMLElement | null;
    if (b) act(b.dataset.act as string);
  });
  body.addEventListener('keydown', (e) => {
    const stn = (e.target as HTMLElement).closest('.hg-stn') as HTMLElement | null;
    if (!stn) return;
    const all = Array.from(body.querySelectorAll<HTMLElement>('.hg-stn'));
    const i = all.indexOf(stn);
    const to = e.key === 'ArrowRight' ? (i + 1) % all.length : e.key === 'ArrowLeft' ? (i - 1 + all.length) % all.length
      : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1;
    if (to === -1) return;
    e.preventDefault();
    pick(all[to].dataset.step as string);
  });
  const onField = (e: Event) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    if (el && el.dataset && el.dataset.field) typed(el);
  };
  body.addEventListener('input', onField);
  body.addEventListener('change', onField);
}

const homeShown = () => { const p = document.getElementById('panel-home'); return !!p && p.classList.contains('active'); };

// renderAll() calls this (through renderHomeDashboard()): a new snapshot, another project. Only while
// Home shows (it is drawn fresh each time it is opened), and not under someone's keyboard focus on it.
// What the person picked, opened and typed is kept (module state above), so a redraw loses none of it.
export function drawHomeGuide(): void {
  wire();
  if (!homeShown()) return;
  redrawIfShown('home');
}
// switchTab('home') calls this.
export function showHomeGuide(): void {
  wire();
  draw();
}

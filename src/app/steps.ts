// The steps a job goes through at APS, and what APS knows about each checklist item (Karl, 2026-12-14).
// Home's map (src/app/home-guide.ts) and every step's home page (src/app/step-home.ts) read this.
//
// The steps are the Board's columns, in Board order, whose names start with a known step (Bid, Sold,
// Design, Cut, Panel, Deliver, Billing; the same loose match as stage() in stage-today.ts). A Board with
// fewer than three of those (not an APS project) has all of its columns as plain steps, with their own
// checklist and assignee only: no guidance, no Claude. The checklist lines are always the column's real
// standard checklist (defaultChecklist); ITEMS below only adds words for the items APS knows.
import type { BoardColumn, ChecklistItem } from '../core/types';
import { getStoredUsername } from '../auth/session';
import { displayNameForUsername, ensureUserRosterLoaded } from './user-roster';
import { normalizeChecklistAssignees } from '../views/checklist';

export interface Kind { key: string; re: RegExp; area: string; line: string; starts: string; ends: string }
export const KINDS: Kind[] = [
  { key: 'bid', re: /^bid/, area: '', line: 'Price the job and send the customer a proposal.', starts: 'Plans come in from a customer', ends: 'The customer says yes' },
  { key: 'sold', re: /^sold/, area: '', line: 'Turn a won bid into a real job with a P.O. and a folder.', starts: 'The customer says yes', ends: 'Submittals are in' },
  { key: 'design', re: /^design/, area: 'design', line: 'Draw the walls, check them, and release them to the shop.', starts: 'Submittals are in', ends: 'You release it to the shop' },
  { key: 'cut', re: /^cut/, area: 'cut', line: 'Cut every piece on the saws.', starts: 'Design is released', ends: 'All pieces are cut' },
  { key: 'panel', re: /^panel/, area: 'panel', line: 'Build the walls and stack them in bunks.', starts: 'Pieces are cut', ends: 'Bunks are stacked and labeled' },
  { key: 'deliver', re: /^deliver/, area: 'deliver', line: 'Load the trucks and get the walls to the site.', starts: 'Bunks are ready', ends: 'The last truck is delivered' },
  { key: 'billing', re: /^bill/, area: '', line: 'Check the hours against the bid and send the invoice.', starts: 'The job is delivered', ends: 'The invoice is sent' },
];

// The checklist items APS knows, keyed by their text (lower case, trimmed): a few words of guidance,
// who does it ('owner' = whoever the column's assignee settings give), and what to do, said short.
export type Who = 'claude' | 'auto' | 'karl' | 'owner';
export interface Known { guide: string; who: Who; do: string }
export const ITEMS: Record<string, Known> = {
  'plans in the bidding folder': { guide: 'A job folder is made and the plan set goes in it.', who: 'claude', do: 'Ask Claude to file the plans' },
  'takeoff (wall feet)': { guide: 'Exterior and interior wall feet, measured off the plans.', who: 'claude', do: 'Ask Claude for the takeoff' },
  'material takeoff': { guide: 'Every stick, sheet and fastener, with the math shown.', who: 'claude', do: 'Ask Claude for the material takeoff' },
  'hours and price': { guide: 'Design, cut and panel hours, then the price.', who: 'claude', do: 'Ask Claude for the hours and price' },
  'proposal made': { guide: 'The proposal sheet, ready to read.', who: 'claude', do: 'Ask Claude for the proposal' },
  'karl approved the price': { guide: 'You look it over and say yes or change it.', who: 'karl', do: 'Look over the price' },
  'proposal sent to the customer': { guide: 'It goes to the customer from you.', who: 'karl', do: 'Send the proposal to the customer' },
  'p.o. number assigned': { guide: 'The next APS number goes on the job.', who: 'claude', do: 'Ask Claude to assign the P.O.' },
  'job folder named with the p.o.': { guide: 'So the folder and TeamSync match.', who: 'claude', do: 'Ask Claude to rename the job folder' },
  'bid hours in teamsync': { guide: 'The hours to beat, kept on the job.', who: 'claude', do: 'Ask Claude to put in the bid hours' },
  'dwg of the plans': { guide: 'A CAD drawing made from the plan PDF.', who: 'claude', do: 'Ask Claude for the DWG of the plans' },
  'documents folder made': { guide: 'Where trusses, submittals and reviews go.', who: 'claude', do: 'Ask Claude to make the Documents folder' },
  'submittals list made': { guide: 'What we need from others before design.', who: 'claude', do: 'Ask Claude for the submittals list' },
  'submittals in': { guide: 'Trusses, windows and doors are in the folder.', who: 'claude', do: 'Ask Claude if the submittals are in' },
  'headers sized before design': { guide: 'Sized from the structural and the truss loads.', who: 'auto', do: 'Headers get sized' },
  'vertex design (import)': { guide: 'The import and the header list are in the job folder.', who: 'karl', do: 'Frame the walls in Vertex' },
  'panel review': { guide: 'Panels checked against plans, trusses and markups.', who: 'claude', do: 'Ask Claude to review the panels' },
  'headers checked': { guide: 'Run again on the finished panels.', who: 'auto', do: 'Headers get checked' },
  'elevation sheets': { guide: 'Wall height sheet for each floor.', who: 'claude', do: 'Ask Claude for the elevation sheets' },
  'bunks and trucks planned': { guide: 'Stacks and loads set in Bunk Organizer.', who: 'claude', do: 'Ask Claude to plan the bunks and trucks' },
  'karl released it to the shop': { guide: 'Nothing is cut until you say so.', who: 'karl', do: 'Release it to the shop' },
  'ehx': { guide: 'The saw files are loaded.', who: 'owner', do: 'Load the saw files' },
  'lumber on hand': { guide: 'The yard has what this job needs.', who: 'owner', do: 'Check the lumber is on hand' },
  'cut done': { guide: 'The saws report the pieces by themselves. Tick when it reads done.', who: 'owner', do: 'Finish cutting' },
  'exterior walls built': { guide: 'Tap each panel on the Built page as it is done.', who: 'owner', do: 'Build the exterior walls' },
  'interior walls built': { guide: 'Same. TeamSync adds up the feet per day.', who: 'owner', do: 'Build the interior walls' },
  'bunks stacked and labeled': { guide: 'In the order the Bunk Organizer set.', who: 'owner', do: 'Stack and label the bunks' },
  'trucks planned': { guide: 'Which bunks ride on which truck.', who: 'owner', do: 'Plan the trucks' },
  'delivery ticket made': { guide: 'One per truck.', who: 'owner', do: 'Make the delivery tickets' },
  'delivered': { guide: 'Tick it the day it lands.', who: 'owner', do: 'Deliver it' },
  'real hours checked against the bid': { guide: 'Timesheet hours beside the bid hours.', who: 'claude', do: 'Ask Claude to check the hours' },
  'invoice sent': { guide: 'Bludorn Builders jobs skip this.', who: 'karl', do: 'Send the invoice' },
};
export const norm = (s: unknown) => String(s || '').trim().toLowerCase();

// The icons: Design, Cut, Panel and Deliver reuse their Production picture; Bid, Sold and
// Billing are drawn the same way (one solid shape, white details).
const ICONS: Record<string, string> = {
  bid: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12.2V4.5A1.5 1.5 0 014.5 3h7.7a1.5 1.5 0 011.06.44l7.3 7.3a1.5 1.5 0 010 2.12l-7.7 7.7a1.5 1.5 0 01-2.12 0l-7.3-7.3A1.5 1.5 0 013 12.2z" fill="#e0a028"/><circle cx="7.6" cy="7.6" r="1.9" fill="#fff"/></svg>',
  sold: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2.5h8.2L19 7.3V20a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 015 20V3.5a1 1 0 011-1z" fill="#2e9d58"/><path d="M8.2 8.5h5.5M8.2 12h7.6" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/><path d="M8.2 17.4c1.1-1.7 1.9-1.7 2.3 0 .4 1.5 1.3 1.3 2.2-.3.8-1.4 1.6-1 2.6.3" stroke="#fff" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  billing: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 2.5h14v19l-2.33-1.6-2.33 1.6-2.34-1.6-2.33 1.6-2.34-1.6L5 21.5z" fill="#607d8b"/><path d="M8.5 7.5h7M8.5 11h7M8.5 14.5h4" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/></svg>',
  // a step on a Board that is not APS's: a plain card, in the project's theme color
  plain: '<svg viewBox="0 0 24 24" aria-hidden="true" class="hg-plain-icon"><rect x="3" y="4" width="18" height="16" rx="3" fill="currentColor"/><path d="M7.5 9.5h9M7.5 13.5h6" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg>',
};

export interface Step { col: BoardColumn; kind: Kind | null }
function recognizedSteps(): Step[] {
  const taken = new Set<string>();
  const steps: Step[] = [];
  BOARD_COLUMNS.forEach((col) => {
    const kind = KINDS.find((k) => k.re.test(norm(col.label)) && !taken.has(k.key));
    if (kind) { taken.add(kind.key); steps.push({ col, kind }); }
  });
  return steps;
}

// The starter Board includes Bid among unrelated columns. Keep it Scheduling-only.
// A shorter production sequence can still use the pictures without turning on APS guidance.
export function productionSteps(): Step[] {
  const steps = recognizedSteps();
  return steps.length === 1 && steps[0].kind?.key === 'bid' && BOARD_COLUMNS.length > 1 ? [] : steps;
}

export function stepsNow(): { steps: Step[]; aps: boolean } {
  const steps = recognizedSteps();
  if (steps.length >= 3) return { steps, aps: true };
  return { steps: BOARD_COLUMNS.map((col) => ({ col, kind: null })), aps: false };
}
// A column's place among the steps: at = its index (-1 when it is not one of them).
export function stepOf(col: BoardColumn): { steps: Step[]; aps: boolean; at: number; kind: Kind | null } {
  const { steps, aps } = stepsNow();
  const at = steps.findIndex((s) => s.col.id === col.id);
  return { steps, aps, at, kind: at === -1 ? null : steps[at].kind };
}

export function iconOf(step: Step): string {
  if (!step.kind) return ICONS.plain;
  if (ICONS[step.kind.key]) return ICONS[step.kind.key];
  const svg = document.querySelector('#appNavNotch [data-step="' + step.kind.key + '"] svg');
  if (!svg) return ICONS.plain;
  const copy = svg.cloneNode(true) as SVGElement;
  copy.removeAttribute('width');
  copy.removeAttribute('height');
  return copy.outerHTML;
}

// ---- People ----
export const me = () => norm(viewAsUsername || getStoredUsername());
export const firstName = (username: string) => (displayNameForUsername(username) || username || '').trim().split(/\s+/)[0] || '';
export const ownerOf = (col: BoardColumn) => String(col.checklistAssigneeOverride || '');
// Who the column's assignee settings give an item ('' = nobody): its assignee, unless the column sends
// the checklist to that person for some items only and this is not one of them.
export function assigneeFor(col: BoardColumn, itemId: string): string {
  const who = ownerOf(col);
  if (!who) return '';
  const only = Array.isArray(col.checklistAssignOnly) ? col.checklistAssignOnly : null;
  return !only || only.indexOf(itemId) !== -1 ? who : '';
}
// Karl is signed in (his items in ITEMS are "Your move" for him).
const iAmKarl = () => { const m = me(); return !!m && (m === 'karl' || norm(firstName(m)) === 'karl'); };

// The first names come from the team list: ask for it once, then redraw.
let rosterAsked = false;
export function needNames(then: () => void): void {
  if (cachedUserRoster || rosterAsked || !BOARD_COLUMNS.some((c) => c.checklistAssigneeOverride)) return;
  rosterAsked = true;
  void ensureUserRosterLoaded().then(then);
}

// What APS knows about an item (never on a Board that is not APS's).
export const knownItem = (text: unknown, aps: boolean): Known | undefined => (aps ? ITEMS[norm(text)] : undefined);

// ---- The standard checklist of a step, as the guide shows it ----
export interface Line { id: string; text: string; guide: string; who: Who | 'person' | ''; name: string }
export function linesOf(col: BoardColumn, aps: boolean): Line[] {
  return (col.defaultChecklist || []).filter((d) => d && String(d.text || '').trim()).map((d) => {
    const known = knownItem(d.text, aps);
    const person = firstName(assigneeFor(col, String(d.id)));
    if (!known || known.who === 'owner') return { id: String(d.id), text: d.text, guide: known ? known.guide : '', who: person ? 'person' : '', name: person };
    if (known.who === 'claude') return { id: String(d.id), text: d.text, guide: known.guide, who: 'claude', name: 'Claude' };
    if (known.who === 'auto') return { id: String(d.id), text: d.text, guide: known.guide, who: 'auto', name: 'Runs by itself' };
    return { id: String(d.id), text: d.text, guide: known.guide, who: 'karl', name: 'Karl' };
  });
}

// ---- The next move on a job: its first open checklist item, and whose it is ----
export type MoveKind = 'you' | 'person' | 'claude' | 'auto' | 'open' | 'done' | 'none';
export interface Move { kind: MoveKind; label: string; item: ChecklistItem | null; known: Known | undefined }
export function moveOf(col: BoardColumn, aps: boolean, items: ChecklistItem[]): Move {
  if (!items.length) return { kind: 'none', label: '', item: null, known: undefined };
  const item = items.find((i) => !i.done) || null;
  if (!item) return { kind: 'done', label: 'All done', item: null, known: undefined };
  const known = knownItem(item.text, aps);
  if (known && known.who === 'claude') return { kind: 'claude', label: "Claude's move", item, known };
  if (known && known.who === 'auto') return { kind: 'auto', label: 'Runs by itself', item, known };
  if (known && known.who === 'karl') return iAmKarl() ? { kind: 'you', label: 'Your move', item, known } : { kind: 'person', label: "Karl's move", item, known };
  const own = normalizeChecklistAssignees(item.assignee);
  const person = own[0] || assigneeFor(col, String(item.id));
  if (!person) return { kind: 'open', label: 'Next up', item, known };
  if (norm(person) === me() || own.some((p) => norm(p) === me())) return { kind: 'you', label: 'Your move', item, known };
  return { kind: 'person', label: (firstName(person) || person) + "'s move", item, known };
}

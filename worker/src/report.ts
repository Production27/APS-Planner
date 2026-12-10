// --- CLAUDE'S MORNING REPORT ---
// Each morning Claude reads every open job (schedule, checklists, hours, what
// the job folders show) through the connector's report_facts tool, writes a
// short plain-English report, and saves it with save_report. The Reports page
// shows the newest one (POST /hub/report).
//
// Storage: in the room's Durable Object under its own 'rep|' prefix, apart
// from the schedule ('p|') and from the hub record ('hub|', which every sync
// wipes and rewrites):
//   rep|d|<YYYY-MM-DD>   that day's report; saving again the same day replaces it
// The newest REPORTS_KEPT days are kept.
import type { RoomState, Project, Job } from './types.ts';
import type { KvStorage } from './room-storage.ts';
import type { HubSnapshot, HubJob } from './hub.ts';
import { hubJobsFor, hubJobLines, scheduleLines } from './hub.ts';
import { resolveCaller, getUser } from './users.ts';
import { tierAtLeast } from './tiers.ts';
import { getRoomStub } from './room-stub.ts';
import {
  jobUnits, isRealTask, isRealDay, stageName, columnsOf, customerOf, primaryCard, fmtDay, addDays,
  isJobVisible, visibleProjectIds, isProjectArchived,
} from './mcp/schedule.ts';
import type { McpUser } from './mcp/schedule.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyObj = Record<string, any>;

export const REPORT_PREFIX = 'rep|';
const DAY_PREFIX = 'rep|d|';
export const REPORTS_KEPT = 90;
export const REPORT_TONES = ['critical', 'warning', 'good', 'info'] as const;
export type ReportTone = typeof REPORT_TONES[number];
const MAX_SECTIONS = 8;
const MAX_ITEMS = 25;
const MAX_TEXT = 600;
const MAX_HEADLINE = 300;
const MAX_TITLE = 60;
const MAX_TAG = 24;

// tag: two or three words the page shows as a chip beside the job ("Cut Fri", "5 questions").
export interface ReportItem { text: string; tag?: string; jobId?: string; projectId?: string }
export interface ReportSection { title: string; tone: ReportTone; items: ReportItem[] }
export interface DailyReport { date: string; headline: string; sections: ReportSection[]; writtenAt: number; by: string }

// The shop's calendar day (Minnesota), so a report written at 6 AM and one
// written at 9 PM both land on the day people there call "today".
export function shopDay(now: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
}

function txt(v: unknown, max: number): string {
  // eslint-disable-next-line no-control-regex
  return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f￼�]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
}
function safeId(v: unknown): string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(v) ? v : '';
}

export function cleanReport(x: unknown): { headline: string; sections: ReportSection[] } | { error: string } {
  if (!x || typeof x !== 'object') return { error: 'expected { headline, sections: [...] }' };
  const b = x as AnyObj;
  const headline = txt(b.headline, MAX_HEADLINE);
  if (!headline) return { error: 'headline is required: one or two sentences that say how today looks.' };
  if (!Array.isArray(b.sections) || !b.sections.length) return { error: 'sections must be a list with at least one section.' };
  if (b.sections.length > MAX_SECTIONS) return { error: 'at most ' + MAX_SECTIONS + ' sections.' };
  const sections: ReportSection[] = [];
  for (const raw of b.sections as unknown[]) {
    if (!raw || typeof raw !== 'object') return { error: 'each section is { title, tone, items: [...] }.' };
    const sct = raw as AnyObj;
    const title = txt(sct.title, MAX_TITLE);
    if (!title) return { error: 'every section needs a title.' };
    const tone = (REPORT_TONES as readonly string[]).indexOf(sct.tone) !== -1 ? sct.tone as ReportTone : 'info';
    if (!Array.isArray(sct.items)) return { error: 'section "' + title + '": items must be a list.' };
    if (sct.items.length > MAX_ITEMS) return { error: 'section "' + title + '": at most ' + MAX_ITEMS + ' items.' };
    const items: ReportItem[] = [];
    (sct.items as unknown[]).forEach((it) => {
      const o = (it && typeof it === 'object' ? it : { text: it }) as AnyObj;
      const text = txt(o.text, MAX_TEXT);
      if (!text) return;
      const item: ReportItem = { text };
      const tag = txt(o.tag, MAX_TAG);
      if (tag) item.tag = tag;
      const jobId = safeId(o.jobId), projectId = safeId(o.projectId);
      if (jobId && projectId) { item.jobId = jobId; item.projectId = projectId; }
      items.push(item);
    });
    if (items.length) sections.push({ title, tone, items });
  }
  if (!sections.length) return { error: 'the report has no items.' };
  return { headline, sections };
}

// ---- Storage (inside the room's Durable Object) ----
export async function writeReport(storage: KvStorage, report: DailyReport): Promise<void> {
  await storage.put({ [DAY_PREFIX + report.date]: report });
  const rows = await storage.list<unknown>({ prefix: DAY_PREFIX });
  const old = Array.from(rows.keys()).sort().reverse().slice(REPORTS_KEPT);
  for (let i = 0; i < old.length; i += 128) await storage.delete(old.slice(i, i + 128));
}

export interface ReportRead { report: DailyReport | null; dates: string[] }
// The report of one day, or the newest; with the days that have one (newest first).
export async function readReport(storage: KvStorage, date?: string): Promise<ReportRead> {
  const rows = await storage.list<DailyReport>({ prefix: DAY_PREFIX });
  const dates = Array.from(rows.keys()).map((k) => k.slice(DAY_PREFIX.length)).sort().reverse();
  const pick = date && isRealDay(date) ? date : dates[0];
  return { report: (pick && rows.get(DAY_PREFIX + pick)) || null, dates };
}

export function reportText(r: DailyReport): string {
  const lines = ['Report for ' + fmtDay(r.date) + ' (' + r.date + '), written by ' + r.by + ':', r.headline];
  r.sections.forEach((sct) => {
    lines.push('', sct.title + ':');
    sct.items.forEach((it) => lines.push('- ' + it.text + (it.tag ? ' [' + it.tag + ']' : '')));
  });
  return lines.join('\n');
}

// ---- POST /hub/report (the Reports page) ----
// People who can change jobs across the whole company see it; a restricted
// account (one assigned project) does not, because a report covers every project.
export async function handleHubReport(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const json = (data: unknown, status: number) => new Response(JSON.stringify(data), { status, headers: Object.assign({ 'Content-Type': 'application/json' }, cors) });
  let body: { token?: string; date?: string };
  try { body = await request.json(); } catch (e) { return json({ error: 'Invalid JSON body' }, 400); }
  const caller = await resolveCaller(env, body);
  const user = caller ? await getUser(env, caller.username) : null;
  if (!user) return json({ error: 'Invalid credentials' }, 401);
  if (!tierAtLeast(user.role, 'editor') || (user.role !== 'admin' && user.assignedProjectId)) return json({ report: null, dates: [] }, 200);
  const res = await getRoomStub(env).fetch('https://internal/internal/report-read', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date: typeof body.date === 'string' ? body.date : '' }),
  });
  if (!res.ok) return json({ error: 'not available' }, 500);
  return json(await res.json(), 200);
}

// ---- The facts Claude writes the report from (report_facts) ----
const QUIET_AFTER_DAYS = 21;       // a job whose last date is older than this, with nothing new, is listed in one line
const NEW_WITHIN_DAYS = 3;         // "new" folder facts and comments
const SOON_DAYS = 7;
const WAITING_DAYS = 30;        // an undated job (bid, sold) stays in the facts this long after entering its stage

function isFinishedCol(col: AnyObj | undefined): boolean {
  if (!col) return false;
  if (typeof col.isFinished === 'boolean') return col.isFinished;
  return /^(complete|completed|invoiced|done|finished)$/i.test(String(col.label || '').trim());
}

function openChecklist(card: AnyObj, col: AnyObj): string[] {
  const stored = (card.checklists && Array.isArray(card.checklists[col.id]) ? card.checklists[col.id] : []).filter((i: AnyObj) => i && typeof i.text === 'string');
  const ids = stored.map((i: AnyObj) => String(i.id));
  const out: string[] = stored.filter((i: AnyObj) => !i.removed && !i.done).map((i: AnyObj) => {
    const notes = (Array.isArray(i.subItems) ? i.subItems : []).filter((x: AnyObj) => x && typeof x.text === 'string').map((x: AnyObj) => txt(x.text, 200));
    return txt(i.text, 200) + (notes.length ? ' (notes: ' + notes.slice(-3).join(' | ') + ')' : '');
  });
  (Array.isArray(col.defaultChecklist) ? col.defaultChecklist : []).forEach((d: AnyObj) => {
    if (d && typeof d.text === 'string' && ids.indexOf(String(d.id)) === -1) out.push(txt(d.text, 200));
  });
  return out;
}

// Each stage's first start and last finish across the job's phases.
function stageSpans(job: Job, columns: AnyObj[]): Map<string, { start: string; finish: string }> {
  const m = new Map<string, { start: string; finish: string }>();
  jobUnits(job).forEach((u) => u.tasks.forEach((t) => {
    if (!isRealTask(t) || !isRealDay(t.start)) return;
    const k = stageName(t, columns).toLowerCase();
    const f = isRealDay(t.finish) ? t.finish : t.start;
    const cur = m.get(k);
    if (!cur) m.set(k, { start: t.start, finish: f });
    else { if (t.start < cur.start) cur.start = t.start; if (f > cur.finish) cur.finish = f; }
  }));
  return m;
}

function parseHours(v: unknown): number[] | null {
  const m = typeof v === 'string' ? v.match(/^\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/) : null;
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function newestHubDate(h: HubJob): string {
  let d = '';
  const see = (x: string) => { if (x && x > d) d = x; };
  h.design.forEach((f) => see(f.date));
  h.stacking.forEach((f) => see(f.date));
  h.deliveries.forEach((f) => see(f.date));
  h.built.forEach((b) => { if (!b.sameAs || !b.sameAs.length) b.days.forEach((x) => see(x.date)); });
  if (h.hours) see(h.hours.last);
  return d;
}

function newInFolder(h: HubJob, since: string): string[] {
  const out: string[] = [];
  const fresh = h.design.filter((f) => f.date >= since);
  if (fresh.length) out.push('design files saved: ' + fresh.map((f) => f.file + ' ' + fmtDay(f.date)).slice(0, 8).join(', '));
  const st = h.stacking.filter((f) => f.date >= since);
  if (st.length) out.push('bunk/stack sheets saved: ' + st.map((f) => f.file + ' ' + fmtDay(f.date)).slice(0, 6).join(', '));
  h.built.forEach((b) => {
    if (b.sameAs && b.sameAs.length) return;
    const days = b.days.filter((x) => x.date >= since);
    if (days.length) out.push('built' + (b.part ? ' ' + b.part : '') + ': ' + days.map((x) => x.feet + ' ft ' + fmtDay(x.date)).join(', '));
  });
  const del = h.deliveries.filter((f) => f.date >= since);
  if (del.length) out.push('delivery tickets: ' + del.map((f) => f.file.replace(/\.pdf$/i, '') + ' ' + fmtDay(f.date)).slice(0, 6).join(', '));
  return out;
}

interface JobFacts { live: boolean; lines: string[]; name: string; flags: number }

function jobFacts(job: Job, project: Project, projectId: string, hub: HubJob[], today: string, now: number): JobFacts {
  const columns = columnsOf(project);
  const card = primaryCard(job, project) || {};
  const cf: AnyObj = card.customFields || {};
  const col = columns.find((c) => c.id === card.column);
  const stage = col ? String(col.label || '') : '';
  const name = String(job.name || 'Job');
  const customer = customerOf(job, project);
  const po = typeof cf.poNumber === 'string' ? cf.poNumber.trim() : '';
  const daysIn = typeof card.columnEnteredAt === 'number' ? Math.max(0, Math.floor((now - card.columnEnteredAt) / 86400000)) : null;
  const since = addDays(today, -NEW_WITHIN_DAYS);
  const folders = hubJobsFor(job, project, hub);
  const spans = stageSpans(job, columns);
  let lastDate = '';
  spans.forEach((r) => { if (r.finish > lastDate) lastDate = r.finish; });

  const head = '## ' + name + (customer ? ' [' + customer + ']' : '') + (po ? ', P.O. ' + po : ', no P.O.') + ' — stage: ' + (stage || '(none)') +
    (daysIn !== null ? ' for ' + daysIn + (daysIn === 1 ? ' day' : ' days') : '') + (isRealDay(card.due) ? ', due ' + fmtDay(card.due) : '') +
    ' {jobId ' + job.id + ', projectId ' + projectId + '}';
  const lines: string[] = [head];
  const flags: string[] = [];

  const sl = scheduleLines(job, project, today);
  lines.push(sl.length ? 'Schedule:' : 'Schedule: no dated tasks');
  lines.push(...sl);

  if (col) {
    const open = openChecklist(card, col);
    if (open.length) lines.push('Open on the ' + stage + ' checklist: ' + open.join('; '));
    else if ((Array.isArray(col.defaultChecklist) && col.defaultChecklist.length) || (card.checklists && card.checklists[col.id])) lines.push(stage + ' checklist: all ticked');
    // items left open on stages the job has already passed
    const at = columns.indexOf(col);
    // (only where the list was in use on this job: something on it is ticked; a list nobody ever
    // touched, like on jobs older than the checklists, says nothing)
    columns.slice(0, at).forEach((c) => {
      if (!card.checklists || !Array.isArray(card.checklists[c.id])) return;
      if (!card.checklists[c.id].some((i: AnyObj) => i && !i.removed && i.done)) return;
      const left = openChecklist(card, c);
      if (left.length) flags.push('left open on the ' + c.label + ' checklist: ' + left.join('; '));
    });
  }

  const bid = parseHours(cf.bidHours);
  const real = folders.map((h) => h.hours).filter(Boolean) as NonNullable<HubJob['hours']>[];
  if (typeof cf.bidHours === 'string' && cf.bidHours.trim()) lines.push('Bid hours (design / cut / panel): ' + cf.bidHours.trim());
  if (typeof cf.realHours === 'string' && cf.realHours.trim()) lines.push('Real hours on the job card: ' + cf.realHours.trim());
  if (bid && real.length) {
    const sum = [0, 0, 0];
    real.forEach((h) => { sum[0] += h.design; sum[1] += h.cut; sum[2] += h.panel; });
    ['design', 'cut', 'panel'].forEach((k, i) => {
      if (bid[i] > 0 && sum[i] > bid[i] * 1.1 && sum[i] - bid[i] >= 2) flags.push(k + ' hours are over the bid: ' + (Math.round(sum[i] * 10) / 10) + ' worked, ' + bid[i] + ' bid');
    });
  }

  if (folders.length) {
    lines.push('Job folder:');
    folders.forEach((h) => {
      lines.push(...hubJobLines(h).map((l) => '  ' + l));
      const fresh = newInFolder(h, since);
      if (fresh.length) lines.push('    NEW since ' + fmtDay(since) + ': ' + fresh.join('; '));
    });
  } else {
    lines.push('Job folder: none matched' + (po ? '' : ' (no P.O. on the job)'));
  }

  const comments = (Array.isArray(job.comments) ? job.comments as AnyObj[] : []).filter((c) => c && typeof c.when === 'number' && c.when >= now - NEW_WITHIN_DAYS * 86400000);
  comments.slice(-3).forEach((c) => lines.push('Comment ' + fmtDay(shopDay(c.when)) + ' by ' + txt(c.author, 60) + ': ' + txt(c.text, 1200)));

  // ---- Flags: the crisp ones only; judgement is Claude's ----
  const hasDesign = folders.some((h) => h.design.length);
  const hasTickets = folders.some((h) => h.deliveries.length);
  const cut = spans.get('cut'), deliver = spans.get('deliver');
  if (cut && cut.finish >= today && cut.start <= addDays(today, SOON_DAYS) && !hasDesign) {
    flags.push('Cut ' + (cut.start <= today ? 'is on the schedule now' : 'starts ' + fmtDay(cut.start)) + ' and no design files (.ehx) are in the job folder' + (folders.length ? '' : ' (no folder matched)'));
  }
  if (deliver && deliver.finish < today && deliver.finish >= addDays(today, -QUIET_AFTER_DAYS) && folders.length && !hasTickets) {
    flags.push('Deliver ended ' + fmtDay(deliver.finish) + ' on the schedule and there is no delivery ticket in the folder');
  }
  if (isRealDay(card.due) && card.due < today && !isFinishedCol(col)) flags.push('past its due date (' + fmtDay(card.due) + ')');
  if (flags.length) lines.push('FLAGS: ' + flags.join(' | '));

  const newest = folders.map(newestHubDate).sort().pop() || '';
  const quietLine = addDays(today, -QUIET_AFTER_DAYS);
  // A job with no dates (a bid, a sold job waiting) counts while it is fresh in its stage.
  const waiting = !lastDate && (daysIn === null || daysIn <= WAITING_DAYS);
  const live = !isFinishedCol(col) && (waiting || lastDate >= quietLine || newest >= addDays(today, -14) || comments.length > 0);
  return { live, lines, name: name + (po ? ' (' + po + ')' : '') + (stage ? ', ' + stage : ''), flags: flags.length };
}

export function reportFactsText(state: RoomState, user: McpUser, hub: HubSnapshot, now: number, last: DailyReport | null): string {
  const today = shopDay(now);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'long' }).format(new Date(now));
  const out: string[] = ['Facts for the morning report. Today is ' + weekday + ', ' + fmtDay(today) + ' (' + today + ').'];
  out.push(hub.meta ? 'Job folders last scanned ' + hub.meta.scannedAt + ' by the office PC.' : 'The office PC has not sent the job folders yet, so there are no folder facts.');
  out.push('A schedule stage marked (past) only means its dates have gone by; TeamSync does not record that the work was done. The folder facts and checklists are the evidence.');
  let liveCount = 0;
  visibleProjectIds(state, user).forEach((pid) => {
    const project = state.projects[pid];
    if (!project || isProjectArchived(project)) return;
    const live: JobFacts[] = [], quiet: string[] = [];
    Object.values(project.jobs || {}).forEach((job) => {
      if (!job || job.archived || !isJobVisible(job, project, user)) return;
      const f = jobFacts(job, project, pid, hub.jobs || [], today, now);
      if (f.live) live.push(f); else quiet.push(f.name);
    });
    if (!live.length && !quiet.length) return;
    out.push('', '# Project: ' + String(project.name || pid) + ' {projectId ' + pid + '}');
    live.sort((a, b) => b.flags - a.flags || a.name.localeCompare(b.name));
    live.forEach((f) => { out.push('', ...f.lines); });
    liveCount += live.length;
    if (quiet.length) out.push('', 'Quiet jobs (finished stage, last date over ' + QUIET_AFTER_DAYS + ' days ago with nothing new, or no dates and over ' + WAITING_DAYS + ' days in the same stage; not looked at further): ' + quiet.sort().join('; '));
  });
  if (!liveCount) out.push('', 'No open jobs.');
  if (last) out.push('', '# The last report, for comparison (say what changed; do not repeat an item word for word unless it is still waiting)', reportText(last));
  return out.join('\n');
}

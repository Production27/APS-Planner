// --- CLAUDE CONNECTOR: the tools Claude can call ---
// Reads come from the room as the signed-in person sees it; every write is
// sent back to the room as ordinary room messages that go through
// ApsRoom.applyAsUser(), the same commit path as an edit in the app (tier
// checks, assigned project, persist-before-ack, audit, live broadcast).
//
// Each write: read the job, change only the targeted task(s) or field on a
// copy, then send it with `expect` = the updatedAt it was read at. If
// someone changed the job in between, the room refuses it as stale; the
// tool reads again and retries once, then gives up with a clear message.
// An activity-log line ("Karl (via Claude) moved ...") goes with it.
//
// Deliberately NOT here: deleting or archiving anything, users, roles,
// backups, sign-in settings, project admin, maintenance, exports.
import type { RoomState, Project, Job, BoardCard } from '../types.ts';
import type { ApplyAsUserResult, McpMessage } from '../room-do.ts';
import {
  ToolError, isRealDay, addDays, fmtRange, getProject, getJob, visibleProjectIds, isProjectArchived,
  scheduleRows, jobDetail, jobSpan, customerOf, findTask, cloneJob, taskPath, columnsOf, buildNewJob,
  canEditAtLeast, isJobVisible, stageName, primaryCard, findColumn, runColumnEntryActions,
} from './schedule.ts';
import type { McpUser, ScheduleRow, StageDates, JobUnit } from './schedule.ts';
import { isSafeIdString } from '../room-state.ts';
import { hubJobsFor, jobStatusText, bunkPlanText } from '../hub.ts';
import type { HubSnapshot } from '../hub.ts';
import { centralDay } from '../central-day.ts';
import { reportFactsText, reportText, cleanReport } from '../report.ts';
import type { DailyReport, ReportRead } from '../report.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyObj = Record<string, any>;

export interface RoomGateway {
  read(): Promise<RoomState>;
  // Saves the messages together, all or nothing (ApsRoom.applyMcpMessages).
  apply(messages: McpMessage[]): Promise<{ result?: ApplyAsUserResult; limited?: boolean }>;
}

export interface ToolContext {
  user: McpUser;
  // Shown on comments and in the activity log: "Claude" for the connector,
  // "Assistant" for the chat built into the app (worker/src/assistant/).
  via?: string;
  room: RoomGateway;
  // The hub job record (hub.ts); optional so a context without it still
  // runs every other tool.
  hub?(): Promise<HubSnapshot>;
  // Claude's morning report (report.ts).
  reports?: { read(date?: string): Promise<ReportRead>; save(report: DailyReport): Promise<void> };
  maintenance(): Promise<{ active: boolean; message: string }>;
  now(): number;
  newId(): string;
}

export interface ToolResult {
  text: string;
  structured: Record<string, unknown>;
  isError?: boolean;
}

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: AnyObj;
  annotations: AnyObj;
  minTier: string;
  run(ctx: ToolContext, args: AnyObj): Promise<ToolResult>;
}

export const SCHEDULE_ROW_CAP = 500;
export const SEARCH_CAP = 50;
export const COMMENT_LIMIT = 20;
export const SHIFT_MAX_TASKS = 50;
const MAX_RANGE_DAYS = 400;
const MAX_NOTES = 5000;
const MAX_COMMENT = 5000;
const MAX_REASON = 200;
const MAX_NAME = 200;

// ---- Argument checks ----
function str(args: AnyObj, key: string, opts: { required?: boolean; max: number }): string {
  const v = args[key];
  if (v === undefined || v === null || v === '') {
    if (opts.required) throw new ToolError(key + ' is required.');
    return '';
  }
  if (typeof v !== 'string') throw new ToolError(key + ' must be text.');
  if (v.length > opts.max) throw new ToolError(key + ' is too long (at most ' + opts.max + ' characters).');
  return v;
}
function day(args: AnyObj, key: string, required: boolean): string {
  const v = str(args, key, { required, max: 10 });
  if (v && !isRealDay(v)) throw new ToolError(key + ' must be a real date written YYYY-MM-DD, like 2026-11-25.');
  return v;
}
// Names every plain object inherits; never a real id, and looking one up
// would find the inherited property instead of nothing.
const RESERVED_IDS = new Set(['__proto__', 'constructor', 'prototype', 'hasOwnProperty', 'toString', 'valueOf']);
function id(args: AnyObj, key: string): string {
  const v = str(args, key, { required: true, max: 200 });
  if (!isSafeIdString(v) || RESERVED_IDS.has(v)) throw new ToolError(key + ' "' + v + '" is not a TeamSync id. Read it from list_projects, get_schedule, search_jobs or get_job; never make one up.');
  return v;
}
function bool(args: AnyObj, key: string): boolean {
  const v = args[key];
  if (v === undefined || v === null) return false;
  if (typeof v !== 'boolean') throw new ToolError(key + ' must be true or false.');
  return v;
}

// ---- Schemas ----
const S = {
  projectId: { type: 'string', description: 'Project id from list_projects.', maxLength: 200 },
  jobId: { type: 'string', description: 'Job id from get_schedule, search_jobs or get_job.', maxLength: 200 },
  taskId: { type: 'string', description: 'Task id from get_schedule or get_job (one stage of one job, phase or sub-phase).', maxLength: 200 },
  day: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Date as YYYY-MM-DD.' },
  dryRun: { type: 'boolean', default: false, description: 'true = show exactly what would change without saving. Use it first and confirm with the user.' },
  reason: { type: 'string', maxLength: MAX_REASON, description: 'Short reason, added to the TeamSync activity log (e.g. "truck rescheduled").' },
};
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE = (idempotent: boolean) => ({ readOnlyHint: false, destructiveHint: false, idempotentHint: idempotent, openWorldHint: false });

// ---- Shared write path ----
interface EditOutcome {
  next: Job;
  changes: AnyObj[];
  activity: string;
  summary: string;
}

// The job a hub tool is about: projectId + jobId, or a query (name,
// customer or P.O. number) that matches exactly one active job you can see.
function pickJob(state: RoomState, ctx: ToolContext, args: AnyObj): { projectId: string; jobId: string } | { matches: ToolResult } {
  if (args.jobId !== undefined && args.jobId !== '') return { projectId: id(args, 'projectId'), jobId: id(args, 'jobId') };
  const query = str(args, 'query', { required: true, max: 200 }).trim().toLowerCase();
  if (!query) throw new ToolError('Give jobId (with projectId) or query.');
  const found: AnyObj[] = [];
  visibleProjectIds(state, ctx.user).forEach((pid) => {
    const project = state.projects[pid];
    if (isProjectArchived(project)) return;
    Object.values(project.jobs || {}).forEach((job) => {
      if (!job || job.archived || !isJobVisible(job, project, ctx.user)) return;
      const cards = (Object.values(project.boardCards || {}) as AnyObj[]).filter((c) => c.jobId === job.id);
      const hay = [job.name, customerOf(job, project)].concat(cards.map((c) => (c.customFields || {}).poNumber)).filter((x) => typeof x === 'string').join(' \u0001 ').toLowerCase();
      if (hay.indexOf(query) !== -1) found.push({ projectId: pid, jobId: job.id, name: String(job.name || '') });
    });
  });
  if (!found.length) throw new ToolError('No active job matches "' + query + '". Try search_jobs (it can include archived jobs).');
  if (found.length > 1) {
    return { matches: {
      text: found.length + ' jobs match "' + query + '"; ask again with one jobId:\n' + found.slice(0, SEARCH_CAP).map((f) => '- ' + f.name + ' — jobId ' + f.jobId + ', projectId ' + f.projectId).join('\n'),
      structured: { matches: found.slice(0, SEARCH_CAP) },
    } };
  }
  return { projectId: found[0].projectId, jobId: found[0].jobId };
}

async function readHubFor(ctx: ToolContext, tool: string): Promise<HubSnapshot> {
  if (!ctx.hub) return { meta: null, jobs: [] };
  try { return await ctx.hub(); } catch (e) { console.error(tool + ': hub read failed:', e); return { meta: null, jobs: [] }; }
}

function roleError(user: McpUser, tier: string): ToolError {
  return new ToolError('Your TeamSync role (' + user.role + ') can\'t do this; it needs ' + tier + ' or higher. Ask a TeamSync admin if you need it.');
}

async function refuseDuringMaintenance(ctx: ToolContext): Promise<void> {
  const m = await ctx.maintenance();
  if (m.active) throw new ToolError('TeamSync is in maintenance mode, so changes are paused: "' + m.message + '". Nothing was saved. Try again once it\'s back.');
}

function withReason(activity: string, reason: string): string {
  return reason ? activity + ' (' + reason + ')' : activity;
}

const LIMIT_MESSAGE = "You've reached the limit of changes through Claude for this hour. Nothing was saved; try again later.";
const UNSURE_MESSAGE = "The connection to TeamSync dropped while saving, so this may or may not have been saved. Check with get_job (or search_jobs for a new job) before trying again, so it isn't done twice.";

// Sends a write; a failure after it was sent can't say "nothing was saved".
async function sendWrite(ctx: ToolContext, messages: McpMessage[]): Promise<{ result?: ApplyAsUserResult; limited?: boolean }> {
  try {
    return await ctx.room.apply(messages);
  } catch (e) {
    console.error('Connector write: no answer from the room:', e);
    throw new ToolError(UNSURE_MESSAGE);
  }
}

function friendlyApplyError(r: ApplyAsUserResult | undefined): string {
  const e = (r && r.error) || '';
  if (/^Not saved: /.test(e)) return "Nothing was saved: TeamSync didn't accept the change (the job may have just been deleted, or your role doesn't allow it).";
  if (/^Forbidden: requires (\w+)/.test(e)) return 'Your TeamSync role doesn\'t allow this change.';
  if (/outside your assigned project/.test(e)) return 'That project is outside the one your account is assigned to.';
  if (/Failed to save/.test(e)) return 'TeamSync couldn\'t save just now. Nothing was changed; try again in a moment.';
  return 'TeamSync refused the change' + (e ? ': ' + e : '.');
}

// Reads, edits a copy, saves with a precondition, retries once if stale.
async function editJob(ctx: ToolContext, args: AnyObj, opts: { tier: string; kind: 'job' | 'comment'; edit: (job: Job, project: Project) => EditOutcome }): Promise<ToolResult> {
  if (!canEditAtLeast(ctx.user, opts.tier)) throw roleError(ctx.user, opts.tier);
  const projectId = id(args, 'projectId');
  const jobId = id(args, 'jobId');
  const dryRun = bool(args, 'dryRun');
  const reason = str(args, 'reason', { max: MAX_REASON }).replace(/\s+/g, ' ').trim();
  if (!dryRun) await refuseDuringMaintenance(ctx);

  for (let attempt = 0; attempt < 2; attempt++) {
    const state = await ctx.room.read();
    const project = getProject(state, ctx.user, projectId);
    const job = getJob(project, ctx.user, jobId);
    if (isProjectArchived(project)) throw new ToolError('That project is archived. Restore it in TeamSync before changing it.');
    if (job.archived && opts.kind === 'job') throw new ToolError('"' + job.name + '" is archived. Restore it in TeamSync before changing its dates.');
    const out = opts.edit(cloneJob(job), project);
    if (dryRun) {
      return {
        text: 'Preview only, nothing saved. ' + out.summary + '\nRun the same call with dryRun false to save it.',
        structured: { dryRun: true, saved: false, projectId, jobId, changes: out.changes },
      };
    }
    const next = out.next;
    next.updatedAt = Math.max(ctx.now(), (job.updatedAt || 0) + 1);
    const expect = { projectId, jobId, updatedAt: job.updatedAt || 0 };
    const write: McpMessage = opts.kind === 'job'
      ? { type: 'upsertJob', projectId, job: next, expect }
      : { type: 'upsertProjectBatch', projectId, jobs: [next], expect };
    const log: McpMessage = { type: 'logActivity', projectId, what: withReason(out.activity, reason) };
    // The edit and its activity line are saved together or not at all.
    const res = await sendWrite(ctx, [write, log]);
    if (res.limited) throw new ToolError(LIMIT_MESSAGE);
    const r = res.result;
    if (r && r.rejected && r.rejected.reason === 'stale') {
      if (attempt === 0) continue;
      throw new ToolError('Someone else changed this job at the same moment, twice. Nothing was saved. Read it again with get_job and retry.');
    }
    if (!r || !r.ok || !r.changed) throw new ToolError(friendlyApplyError(r));
    return {
      text: 'Saved. ' + out.summary + ' Anyone with TeamSync open sees it now.',
      structured: { dryRun: false, saved: true, projectId, jobId, changes: out.changes },
    };
  }
  throw new ToolError('Nothing was saved.');
}

// The one project a call names, after checking the caller can see it.
function onlyProject(state: RoomState, user: McpUser, args: AnyObj): string {
  const pid = id(args, 'projectId');
  getProject(state, user, pid);
  return pid;
}

function requireTask(job: Job, taskId: string): { unit: JobUnit; task: AnyObj } {
  const found = findTask(job, taskId);
  if (!found) throw new ToolError('No task with id "' + taskId + '" in "' + job.name + '". Use get_job to see its task ids.');
  return found;
}

// Job details update_job may set (all stored on the job's main Board card, like the app's job form).
const JOB_FIELDS: Array<{ key: string; label: string; max: number; select?: boolean }> = [
  { key: 'poNumber', label: 'Job / P.O. Number', max: 100 },
  { key: 'customer', label: 'Customer', max: 200, select: true },
  { key: 'jobType', label: 'Job Type', max: 200, select: true },
  { key: 'location', label: 'Location', max: 500 },
  { key: 'timeframe', label: 'Timeframe', max: 200, select: true },
  { key: 'jobFolder', label: 'Job Folder', max: 1000 },
  { key: 'bidHours', label: 'Bid Hours (Design / Cut / Panel)', max: 100 },
  { key: 'realHours', label: 'Real Hours (Design / Cut / Panel)', max: 100 },
];

// ---- The tools ----
export const TOOLS: ToolDef[] = [
  {
    name: 'list_projects',
    title: 'List TeamSync projects',
    description: 'Lists the TeamSync projects you can see, with their ids. Call this first: every other tool needs a projectId from here.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { title: 'List TeamSync projects', ...READ },
    minTier: 'viewer',
    async run(ctx) {
      const state = await ctx.room.read();
      const projects = visibleProjectIds(state, ctx.user).map((pid) => {
        const p = state.projects[pid];
        return { projectId: pid, name: String(p.name || ''), ...(isProjectArchived(p) ? { archived: true } : {}) };
      });
      const text = projects.length
        ? projects.map((p) => '- ' + p.name + (p.archived ? ' (archived)' : '') + ' — projectId: ' + p.projectId).join('\n')
        : 'You can\'t see any projects yet.';
      return { text, structured: { projects } };
    },
  },
  {
    name: 'get_schedule',
    title: 'Get the schedule',
    description: 'Lists scheduled tasks (one stage of one job, phase or sub-phase, e.g. Design, Cut, Panel, Deliver) whose dates overlap from..to, sorted by start date. Leave out projectId to cover every active project you can see. query narrows it by job, customer, phase or stage name. Archived jobs are left out. At most ' + SCHEDULE_ROW_CAP + ' rows.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: S.projectId,
        from: { ...S.day, description: 'First day of the range, YYYY-MM-DD.' },
        to: { ...S.day, description: 'Last day of the range, YYYY-MM-DD (at most ' + MAX_RANGE_DAYS + ' days after from).' },
        query: { type: 'string', maxLength: 200, description: 'Optional words to match in job, customer, phase or stage names.' },
      },
      required: ['from', 'to'],
      additionalProperties: false,
    },
    annotations: { title: 'Get the schedule', ...READ },
    minTier: 'viewer',
    async run(ctx, args) {
      const from = day(args, 'from', true);
      const to = day(args, 'to', true);
      if (to < from) throw new ToolError('to must be on or after from.');
      if (addDays(from, MAX_RANGE_DAYS) < to) throw new ToolError('That range is too long; ask for at most ' + MAX_RANGE_DAYS + ' days at a time.');
      const query = str(args, 'query', { max: 200 }).trim();
      const state = await ctx.room.read();
      const pids = args.projectId !== undefined && args.projectId !== ''
        ? [onlyProject(state, ctx.user, args)]
        : visibleProjectIds(state, ctx.user).filter((pid) => !isProjectArchived(state.projects[pid]));
      let rows: ScheduleRow[] = [];
      pids.forEach((pid) => { rows = rows.concat(scheduleRows(state.projects[pid], pid, ctx.user, from, to, query)); });
      rows.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.jobName.localeCompare(b.jobName)));
      const total = rows.length;
      const truncated = total > SCHEDULE_ROW_CAP;
      if (truncated) rows = rows.slice(0, SCHEDULE_ROW_CAP);
      const lines = rows.map((r) => '- ' + fmtRange(r.start, r.finish) + ': ' + [r.jobName, r.phase, r.subPhase, r.stage].filter(Boolean).join(' › ') +
        (r.customer ? ' [' + r.customer + ']' : '') + ' (jobId ' + r.jobId + ', taskId ' + r.taskId + ')');
      const head = total ? total + ' task' + (total === 1 ? '' : 's') + ' between ' + from + ' and ' + to + (query ? ' matching "' + query + '"' : '') + ':' : 'No scheduled tasks between ' + from + ' and ' + to + (query ? ' matching "' + query + '"' : '') + '.';
      const tail = truncated ? '\nShowing the first ' + SCHEDULE_ROW_CAP + ' of ' + total + '. Narrow the dates, projectId or query to see the rest.' : '';
      return { text: [head].concat(lines).join('\n') + tail, structured: { tasks: rows, total, truncated } };
    },
  },
  {
    name: 'search_jobs',
    title: 'Search jobs',
    description: 'Finds jobs by name, customer, P.O. number or location. Returns each job\'s id, customer, whether it\'s archived, and its first and last scheduled dates. At most ' + SEARCH_CAP + ' results.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 200, description: 'Words to look for.' },
        projectId: S.projectId,
        includeArchived: { type: 'boolean', default: false, description: 'Also search archived jobs.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: { title: 'Search jobs', ...READ },
    minTier: 'viewer',
    async run(ctx, args) {
      const query = str(args, 'query', { required: true, max: 200 }).trim().toLowerCase();
      if (!query) throw new ToolError('query is required.');
      const includeArchived = bool(args, 'includeArchived');
      const state = await ctx.room.read();
      const pids = args.projectId !== undefined && args.projectId !== ''
        ? [onlyProject(state, ctx.user, args)]
        : visibleProjectIds(state, ctx.user);
      const found: AnyObj[] = [];
      pids.forEach((pid) => {
        const project = state.projects[pid];
        Object.values(project.jobs || {}).forEach((job) => {
          if (!job || (job.archived && !includeArchived) || !isJobVisible(job, project, ctx.user)) return;
          const customer = customerOf(job, project);
          const card = (Object.values(project.boardCards || {}) as AnyObj[]).find((c) => c.jobId === job.id);
          const cf = (card && card.customFields) || {};
          const hay = [job.name, customer, cf.poNumber, cf.location].filter((x) => typeof x === 'string').join(' \u0001 ').toLowerCase();
          if (hay.indexOf(query) === -1) return;
          const span = jobSpan(job);
          found.push({ projectId: pid, projectName: String(project.name || ''), jobId: job.id, name: String(job.name || ''), customer, archived: !!job.archived, start: span.start, finish: span.finish });
        });
      });
      found.sort((a, b) => a.name.localeCompare(b.name));
      const total = found.length;
      const jobs = found.slice(0, SEARCH_CAP);
      const text = total
        ? total + ' job' + (total === 1 ? '' : 's') + ' found' + (total > SEARCH_CAP ? ' (showing ' + SEARCH_CAP + ')' : '') + ':\n' +
          jobs.map((j) => '- ' + j.name + (j.customer ? ' [' + j.customer + ']' : '') + (j.archived ? ' (archived)' : '') + ', ' + (j.start ? fmtRange(j.start, j.finish) : 'no dates') + ' — jobId ' + j.jobId + ', projectId ' + j.projectId).join('\n')
        : 'No jobs match "' + query + '".';
      return { text, structured: { jobs, total, truncated: total > SEARCH_CAP } };
    },
  },
  {
    name: 'get_job',
    title: 'Get a job',
    description: 'Shows one job in full: its phases and sub-phases with every task (stage) and its dates and notes, custom fields (customer, P.O. number, PM, foreman, members…), its Board stage, attachment names, and the latest ' + COMMENT_LIMIT + ' comments.',
    inputSchema: { type: 'object', properties: { projectId: S.projectId, jobId: S.jobId }, required: ['projectId', 'jobId'], additionalProperties: false },
    annotations: { title: 'Get a job', ...READ },
    minTier: 'viewer',
    async run(ctx, args) {
      const projectId = id(args, 'projectId');
      const jobId = id(args, 'jobId');
      const state = await ctx.room.read();
      const project = getProject(state, ctx.user, projectId);
      const job = getJob(project, ctx.user, jobId);
      const d = jobDetail(job, project, projectId, COMMENT_LIMIT);
      const lines: string[] = [d.name + (d.archived ? ' (archived)' : '') + (d.boardStage ? ' — Board stage: ' + d.boardStage : '')];
      Object.keys(d.customFields).forEach((k) => lines.push(k + ': ' + (Array.isArray(d.customFields[k]) ? d.customFields[k].join(', ') : d.customFields[k])));
      d.units.forEach((u: AnyObj) => {
        if (u.phase || u.subPhase) lines.push([u.phase, u.subPhase].filter(Boolean).join(' › ') + ':');
        u.tasks.forEach((t: AnyObj) => lines.push('  - ' + t.stage + ': ' + (t.start ? fmtRange(t.start, t.finish) : 'no dates') + ' (taskId ' + t.taskId + ')' + (t.notes ? ' — notes: ' + t.notes : '')));
      });
      if (d.comments.length) {
        lines.push('Latest comments' + (d.commentCount > d.comments.length ? ' (' + d.comments.length + ' of ' + d.commentCount + ')' : '') + ':');
        d.comments.forEach((c: AnyObj) => lines.push('  - ' + (c.author || 'Someone') + (c.when ? ' (' + c.when.slice(0, 10) + ')' : '') + ': ' + c.text));
      }
      return { text: lines.join('\n'), structured: d };
    },
  },
  {
    name: 'job_status',
    title: 'Where is a job at',
    description: 'Answers "where is this job at?": the job\'s schedule by phase (Design, Cut, Panel, Deliver dates, marked past / NOW / coming) beside what its job folders on the shared drive show: design files exported per floor and part (with panel counts and feet), bunk and trailer sheets made, feet built per day from the shop\'s sheet, and delivery tickets. Give projectId + jobId, or just query (job name, customer or P.O. number) when there is one match.',
    inputSchema: {
      type: 'object',
      properties: { projectId: S.projectId, jobId: S.jobId, query: { type: 'string', maxLength: 200, description: 'Job name, customer or P.O. number, used when jobId is not given.' } },
      additionalProperties: false,
    },
    annotations: { title: 'Where is a job at', ...READ },
    minTier: 'viewer',
    async run(ctx, args) {
      const state = await ctx.room.read();
      const pick = pickJob(state, ctx, args);
      if ('matches' in pick) return pick.matches;
      const { projectId, jobId } = pick;
      const project = getProject(state, ctx.user, projectId);
      const job = getJob(project, ctx.user, jobId);
      const snap = await readHubFor(ctx, 'job_status');
      const matches = hubJobsFor(job, project, snap.jobs || []);
      const today = centralDay(ctx.now());
      return {
        text: jobStatusText(job, project, matches, snap.meta, today),
        structured: { projectId, jobId, name: String(job.name || ''), today, scannedAt: snap.meta ? snap.meta.scannedAt : null, folders: matches },
      };
    },
  },
  {
    name: 'bunk_plan',
    title: 'Bunks, yard and trucks',
    description: 'A job\'s bunk plan from Bunk Organizer, per floor: each bunk\'s walls layer by layer (bottom to top), weight, height and notes; where its piles stand in the yard; what goes on each truck and in what order. Ask about one wall (which bunk, layer and truck it is on), one bunk or one truck, or leave those out for the whole floor. Give projectId + jobId, or just query (job name, customer or P.O. number) when there is one match.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: S.projectId, jobId: S.jobId,
        query: { type: 'string', maxLength: 200, description: 'Job name, customer or P.O. number, used when jobId is not given.' },
        floor: { type: 'string', maxLength: 40, description: 'Floor number or name, for example "3" or "3rd floor". Leave out for every floor.' },
        wall: { type: 'string', maxLength: 20, description: 'One wall id, for example 3I-45: which bunk, layer and truck it is on.' },
        bunk: { type: 'integer', minimum: 1, maximum: 999, description: 'One bunk number: its walls and where it goes.' },
        truck: { type: 'integer', minimum: 1, maximum: 99, description: 'One truck number: its bunks in loading order.' },
      },
      additionalProperties: false,
    },
    annotations: { title: 'Bunks, yard and trucks', ...READ },
    minTier: 'viewer',
    async run(ctx, args) {
      const state = await ctx.room.read();
      const pick = pickJob(state, ctx, args);
      if ('matches' in pick) return pick.matches;
      const project = getProject(state, ctx.user, pick.projectId);
      const job = getJob(project, ctx.user, pick.jobId);
      const whole = (k: string, max: number): number | undefined => {
        if (args[k] === undefined || args[k] === null || args[k] === '') return undefined;
        const v = args[k];
        if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > max) throw new ToolError(k + ' must be a whole number from 1 to ' + max + '.');
        return v;
      };
      const ask = {
        floor: args.floor !== undefined ? str(args, 'floor', { max: 40 }).trim() || undefined : undefined,
        wall: args.wall !== undefined ? str(args, 'wall', { max: 20 }).trim() || undefined : undefined,
        bunk: whole('bunk', 999), truck: whole('truck', 99),
      };
      const snap = await readHubFor(ctx, 'bunk_plan');
      const folders = hubJobsFor(job, project, snap.jobs || []);
      const saves = folders.flatMap((h) => h.bunkOrganizer || []);
      const text = !snap.meta ? 'The shop record has not been received yet (the office PC sends it).' : bunkPlanText(String(job.name || 'Job'), saves, ask);
      return { text, structured: { projectId: pick.projectId, jobId: pick.jobId, scannedAt: snap.meta ? snap.meta.scannedAt : null, plans: saves.filter((b) => b.plan).length } };
    },
  },
  {
    name: 'update_task_dates',
    title: 'Change a task\'s dates',
    description: 'Sets the start and finish dates of one task (one stage of a job, phase or sub-phase). Only that task changes. Use dryRun true first to preview.',
    inputSchema: {
      type: 'object',
      properties: { projectId: S.projectId, jobId: S.jobId, taskId: S.taskId, start: { ...S.day, description: 'New start date, YYYY-MM-DD.' }, finish: { ...S.day, description: 'New finish date, YYYY-MM-DD, on or after start.' }, dryRun: S.dryRun, reason: S.reason },
      required: ['projectId', 'jobId', 'taskId', 'start', 'finish'],
      additionalProperties: false,
    },
    annotations: { title: 'Change a task\'s dates', ...WRITE(true) },
    minTier: 'editor',
    async run(ctx, args) {
      const taskId = id(args, 'taskId');
      const start = day(args, 'start', true);
      const finish = day(args, 'finish', true);
      if (finish < start) throw new ToolError('finish must be on or after start.');
      return editJob(ctx, args, {
        tier: 'editor', kind: 'job',
        edit(job, project) {
          const { unit, task } = requireTask(job, taskId);
          const path = taskPath(job, unit, task, columnsOf(project));
          const before = { start: task.start || '', finish: task.finish || '' };
          task.start = start; task.finish = finish;
          return {
            next: job,
            changes: [{ taskId, task: path, before, after: { start, finish } }],
            activity: 'moved ' + path + ' to ' + fmtRange(start, finish),
            summary: path + ': ' + fmtRange(before.start, before.finish) + ' → ' + fmtRange(start, finish) + '.',
          };
        },
      });
    },
  },
  {
    name: 'shift_tasks',
    title: 'Shift several tasks',
    description: 'Moves several tasks of one job together by the same number of calendar days (negative = earlier), keeping each task\'s length. For example, all of a job\'s sub-phase deliveries. At most ' + SHIFT_MAX_TASKS + ' tasks; each must already have dates. Use dryRun true first to preview.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: S.projectId, jobId: S.jobId,
        taskIds: { type: 'array', items: S.taskId, minItems: 1, maxItems: SHIFT_MAX_TASKS, uniqueItems: true, description: 'Task ids from get_job.' },
        days: { type: 'integer', minimum: -365, maximum: 365, description: 'Calendar days to move by; negative moves earlier.' },
        dryRun: S.dryRun, reason: S.reason,
      },
      required: ['projectId', 'jobId', 'taskIds', 'days'],
      additionalProperties: false,
    },
    annotations: { title: 'Shift several tasks', ...WRITE(false) },
    minTier: 'editor',
    async run(ctx, args) {
      const raw = args.taskIds;
      if (!Array.isArray(raw) || !raw.length) throw new ToolError('taskIds must be a list of at least one task id.');
      if (raw.length > SHIFT_MAX_TASKS) throw new ToolError('At most ' + SHIFT_MAX_TASKS + ' tasks at a time.');
      const taskIds = raw.map((t) => id({ taskId: t }, 'taskId'));
      if (new Set(taskIds).size !== taskIds.length) throw new ToolError('taskIds lists the same task twice.');
      const days = args.days;
      if (typeof days !== 'number' || !Number.isInteger(days) || Math.abs(days) > 365) throw new ToolError('days must be a whole number between -365 and 365.');
      if (days === 0) throw new ToolError('days is 0, so nothing would move.');
      return editJob(ctx, args, {
        tier: 'editor', kind: 'job',
        edit(job, project) {
          const columns = columnsOf(project);
          const changes: AnyObj[] = [];
          taskIds.forEach((taskId) => {
            const { unit, task } = requireTask(job, taskId);
            const path = taskPath(job, unit, task, columns);
            if (!isRealDay(task.start)) throw new ToolError(path + ' has no dates yet, so it can\'t be shifted. Use update_task_dates for it.');
            const finish0 = isRealDay(task.finish) ? task.finish : task.start;
            const before = { start: task.start, finish: finish0 };
            task.start = addDays(before.start, days);
            task.finish = addDays(before.finish, days);
            changes.push({ taskId, task: path, before, after: { start: task.start, finish: task.finish } });
          });
          const n = changes.length;
          const dir = (days > 0 ? 'later' : 'earlier');
          const amount = Math.abs(days) + ' day' + (Math.abs(days) === 1 ? '' : 's');
          const label = n === 1 ? changes[0].task : n + ' tasks on ' + job.name;
          return {
            next: job, changes,
            activity: 'shifted ' + label + ' ' + amount + ' ' + dir,
            summary: 'Shifted ' + n + ' task' + (n === 1 ? '' : 's') + ' ' + amount + ' ' + dir + ':\n' + changes.map((c) => '- ' + c.task + ': ' + fmtRange(c.before.start, c.before.finish) + ' → ' + fmtRange(c.after.start, c.after.finish)).join('\n'),
          };
        },
      });
    },
  },
  {
    name: 'set_task_notes',
    title: 'Set a task\'s notes',
    description: 'Replaces the notes on one task (one stage of a job, phase or sub-phase). Pass an empty string to clear them. Read the current notes with get_job first if you mean to add to them.',
    inputSchema: {
      type: 'object',
      properties: { projectId: S.projectId, jobId: S.jobId, taskId: S.taskId, notes: { type: 'string', maxLength: MAX_NOTES, description: 'The full new notes text.' }, dryRun: S.dryRun, reason: S.reason },
      required: ['projectId', 'jobId', 'taskId', 'notes'],
      additionalProperties: false,
    },
    annotations: { title: 'Set a task\'s notes', ...WRITE(true) },
    minTier: 'editor',
    async run(ctx, args) {
      const taskId = id(args, 'taskId');
      if (typeof args.notes !== 'string') throw new ToolError('notes must be text (use "" to clear).');
      const notes = str(args, 'notes', { max: MAX_NOTES });
      return editJob(ctx, args, {
        tier: 'editor', kind: 'job',
        edit(job, project) {
          const { unit, task } = requireTask(job, taskId);
          const path = taskPath(job, unit, task, columnsOf(project));
          const before = typeof task.notes === 'string' ? task.notes : '';
          task.notes = notes;
          return {
            next: job,
            changes: [{ taskId, task: path, before: { notes: before }, after: { notes } }],
            activity: (notes ? 'updated the notes on ' : 'cleared the notes on ') + path,
            summary: (notes ? 'Notes on ' + path + ' set to: "' + notes + '"' : 'Cleared the notes on ' + path) + '.',
          };
        },
      });
    },
  },
  {
    name: 'add_job_comment',
    title: 'Comment on a job',
    description: 'Adds a comment to a job\'s comment thread, posted under your name and marked as coming via Claude. Teammates on the job are notified the same way as for any comment.',
    inputSchema: {
      type: 'object',
      properties: { projectId: S.projectId, jobId: S.jobId, text: { type: 'string', minLength: 1, maxLength: MAX_COMMENT, description: 'The comment.' }, dryRun: S.dryRun },
      required: ['projectId', 'jobId', 'text'],
      additionalProperties: false,
    },
    annotations: { title: 'Comment on a job', ...WRITE(false) },
    minTier: 'commenter',
    async run(ctx, args) {
      const text = str(args, 'text', { required: true, max: MAX_COMMENT }).trim();
      if (!text) throw new ToolError('text is required.');
      return editJob(ctx, Object.assign({}, args, { reason: '' }), {
        tier: 'commenter', kind: 'comment',
        edit(job) {
          if (!Array.isArray(job.comments)) job.comments = [];
          // `author` is overwritten by the room with the verified name
          // ("Karl Hendrickson (via Claude)", see sanitizeJobCommentAuthors).
          const via = ctx.via || 'Claude';
          const comment = { id: ctx.newId(), author: ctx.user.displayName + ' (via ' + via + ')', by: ctx.user.username, text, when: ctx.now(), important: false, via };
          job.comments.push(comment);
          return {
            next: job,
            changes: [{ comment: { text, author: comment.author } }],
            activity: 'commented on job "' + job.name + '"',
            summary: 'Comment on "' + job.name + '": "' + text + '"',
          };
        },
      });
    },
  },
  {
    name: 'create_job',
    title: 'Create a job',
    description: 'Creates a new job the same way TeamSync\'s Add New Job form does: one task per Board stage, plus its Board card. Give dates for any stages you know; the rest stay blank. customer must be one of the project\'s existing customers. Needs Project Admin or higher, like the form. Use dryRun true first to preview.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: S.projectId,
        name: { type: 'string', minLength: 1, maxLength: MAX_NAME, description: 'Job name.' },
        customer: { type: 'string', maxLength: 200, description: 'Optional; must match one of the project\'s customers.' },
        color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', description: 'Optional job color like #3949ab (the form\'s default).' },
        stageDates: {
          type: 'array', maxItems: 30, description: 'Optional dates per stage.',
          items: { type: 'object', properties: { stage: { type: 'string', maxLength: 200, description: 'Stage (Board column) name, e.g. Design.' }, start: S.day, finish: S.day }, required: ['stage', 'start', 'finish'], additionalProperties: false },
        },
        dryRun: S.dryRun, reason: S.reason,
      },
      required: ['projectId', 'name'],
      additionalProperties: false,
    },
    annotations: { title: 'Create a job', ...WRITE(false) },
    minTier: 'projectAdmin',
    async run(ctx, args) {
      if (!canEditAtLeast(ctx.user, 'projectAdmin')) throw roleError(ctx.user, 'projectAdmin');
      const projectId = id(args, 'projectId');
      const name = str(args, 'name', { required: true, max: MAX_NAME }).trim();
      if (!name) throw new ToolError('name is required.');
      const color = str(args, 'color', { max: 7 }) || '#3949ab';
      if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new ToolError('color must look like #3949ab.');
      const customerIn = str(args, 'customer', { max: 200 }).trim();
      const rawStages = args.stageDates === undefined ? [] : args.stageDates;
      if (!Array.isArray(rawStages) || rawStages.length > 30) throw new ToolError('stageDates must be a list of at most 30 { stage, start, finish }.');
      const stageDates: StageDates[] = rawStages.map((sd: AnyObj, i: number) => {
        if (!sd || typeof sd !== 'object') throw new ToolError('stageDates[' + i + '] must be { stage, start, finish }.');
        const stage = str(sd, 'stage', { required: true, max: 200 });
        const start = day(sd, 'start', true);
        const finish = day(sd, 'finish', true);
        if (finish < start) throw new ToolError('stageDates[' + i + ']: finish must be on or after start.');
        return { stage, start, finish };
      });
      const dryRun = bool(args, 'dryRun');
      const reason = str(args, 'reason', { max: MAX_REASON }).replace(/\s+/g, ' ').trim();
      if (!dryRun) await refuseDuringMaintenance(ctx);

      const state = await ctx.room.read();
      const project = getProject(state, ctx.user, projectId);
      if (isProjectArchived(project)) throw new ToolError('That project is archived.');
      let customer = '';
      if (customerIn) {
        const options = Array.isArray((project.fieldOptions || {} as AnyObj).customer) ? ((project.fieldOptions as AnyObj).customer as unknown[]).filter((o): o is string => typeof o === 'string') : [];
        const match = options.find((o) => o.toLowerCase() === customerIn.toLowerCase());
        if (!match) throw new ToolError('"' + customerIn + '" isn\'t one of this project\'s customers' + (options.length ? ' (' + options.slice(0, 40).join(', ') + ')' : '') + '. Use an existing one, or add it in TeamSync first.');
        customer = match;
      }
      const { job, card } = buildNewJob(project, { name, color, customer, stageDates }, ctx.now(), ctx.newId);
      const columns = columnsOf(project);
      const dated = (job.tasks as AnyObj[]).filter((t) => t.start).map((t) => stageName(t, columns) + ' ' + fmtRange(t.start, t.finish));
      const summary = 'New job "' + name + '"' + (customer ? ' for ' + customer : '') + (dated.length ? ' with ' + dated.join(', ') : ' with no dates yet') + '.';
      const preview = { name, customer, color, stages: (job.tasks as AnyObj[]).map((t) => ({ stage: stageName(t, columns), start: t.start, finish: t.finish })) };
      if (dryRun) return { text: 'Preview only, nothing saved. ' + summary + '\nRun the same call with dryRun false to create it.', structured: { dryRun: true, saved: false, projectId, job: preview } };
      const expect = { projectId, jobId: job.id, absent: true };
      // Job and card in one batch (new items in a batch need Project Admin,
      // the same floor as this tool), plus the activity line, all saved and
      // broadcast together: an open app never sees the job without its card.
      const res = await sendWrite(ctx, [
        { type: 'upsertProjectBatch', projectId, jobs: [job], boardCards: [card], expect },
        { type: 'logActivity', projectId, what: withReason('added job "' + name + '"', reason) },
      ]);
      if (res.limited) throw new ToolError(LIMIT_MESSAGE);
      if (!res.result || !res.result.ok || !res.result.changed) throw new ToolError(friendlyApplyError(res.result));
      return { text: 'Created. ' + summary + ' (jobId ' + job.id + ')', structured: { dryRun: false, saved: true, projectId, jobId: job.id, job: preview } };
    },
  },
  // ---- The APS job system (Karl 2026-12-09: "I want Claude to be able to do every part") ----
  {
    name: 'list_jobs',
    title: 'List every job in a project',
    description: 'Lists every job in one project (up to 1000): jobId, name, customer, P.O. number, job folder, Board stage and first/last dates. Archived jobs only with includeArchived. Use it to go through all jobs; use search_jobs to find one.',
    inputSchema: {
      type: 'object',
      properties: { projectId: S.projectId, includeArchived: { type: 'boolean', default: false } },
      required: ['projectId'],
      additionalProperties: false,
    },
    annotations: { title: 'List every job in a project', ...READ },
    minTier: 'viewer',
    async run(ctx, args) {
      const state = await ctx.room.read();
      const projectId = onlyProject(state, ctx.user, args);
      const project = state.projects[projectId];
      const withArchived = bool(args, 'includeArchived');
      const columns = columnsOf(project);
      const rows = Object.values(project.jobs || {})
        .filter((job) => job && isJobVisible(job, project, ctx.user) && (withArchived || !job.archived))
        .map((job) => {
          const card = primaryCard(job, project);
          const cf = (card && card.customFields) || {};
          const col = card ? columns.find((c) => c.id === card.column) : undefined;
          const span = jobSpan(job);
          const t = (v: unknown) => (typeof v === 'string' ? v : '');
          return { jobId: job.id, name: String(job.name || ''), customer: t(cf.customer), poNumber: t(cf.poNumber), jobFolder: t(cf.jobFolder), boardStage: col ? String(col.label || '') : '', archived: !!job.archived, start: span.start, finish: span.finish };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
      const shown = rows.slice(0, 1000);
      return {
        text: shown.length + ' job' + (shown.length === 1 ? '' : 's') + (rows.length > shown.length ? ' (first 1000 of ' + rows.length + ')' : '') + ':\n' +
          shown.map((r) => '- ' + r.name + (r.poNumber ? ' (' + r.poNumber + ')' : '') + (r.customer ? ', ' + r.customer : '') + (r.boardStage ? ', ' + r.boardStage : '') + (r.archived ? ', archived' : '') + ' — jobId ' + r.jobId).join('\n'),
        structured: { projectId, jobs: shown, total: rows.length },
      };
    },
  },
  {
    name: 'update_job',
    title: 'Change a job\'s details',
    description: 'Changes a job\'s name and/or its job details: P.O. number, customer, job type, location, timeframe, job folder (where its files are) bid hours (written "Design / Cut / Panel", e.g. "33 / 62 / 182") and real hours (realHours: the hours really worked, same order, with the date they run through, e.g. "21 / 14 / 8 (thru 12/10)"). Give only what changes; "" clears a detail. customer, job type and timeframe must be one of the project\'s choices. Use dryRun true first.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: S.projectId, jobId: S.jobId,
        name: { type: 'string', minLength: 1, maxLength: MAX_NAME, description: 'New job name.' },
        fields: {
          type: 'object', additionalProperties: false, description: 'Job details to set.',
          properties: Object.fromEntries(JOB_FIELDS.map((f) => [f.key, { type: 'string', maxLength: f.max, description: f.label }])),
        },
        dryRun: S.dryRun, reason: S.reason,
      },
      required: ['projectId', 'jobId'],
      additionalProperties: false,
    },
    annotations: { title: 'Change a job\'s details', ...WRITE(true) },
    minTier: 'editor',
    async run(ctx, args) {
      const name = args.name === undefined ? '' : str(args, 'name', { required: true, max: MAX_NAME }).trim();
      const fieldsIn = args.fields === undefined ? {} : args.fields;
      if (!fieldsIn || typeof fieldsIn !== 'object' || Array.isArray(fieldsIn)) throw new ToolError('fields must be an object like {"poNumber": "APS2656"}.');
      const wanted: Array<{ key: string; label: string; value: string }> = [];
      Object.keys(fieldsIn).forEach((k) => {
        const def = JOB_FIELDS.find((f) => f.key === k);
        if (!def) throw new ToolError('"' + k + '" is not a job detail Claude can set. Use: ' + JOB_FIELDS.map((f) => f.key).join(', ') + '.');
        wanted.push({ key: k, label: def.label, value: str(fieldsIn, k, { max: def.max }).trim() });
      });
      if (!name && !wanted.length) throw new ToolError('Give a new name and/or fields to change.');
      return editCard(ctx, args, {
        tier: 'editor',
        edit(job, card, project) {
          const changes: AnyObj[] = [];
          let renamed = false;
          if (name && name !== job.name) {
            changes.push({ field: 'name', before: job.name, after: name });
            job.name = name; card.title = name; renamed = true;
          }
          const cf: AnyObj = card.customFields = Object.assign({}, card.customFields || {});
          const options = (project.fieldOptions || {}) as AnyObj;
          wanted.forEach((w) => {
            let v = w.value;
            const def = JOB_FIELDS.find((f) => f.key === w.key)!;
            if (v && def.select) {
              const opts = Array.isArray(options[w.key]) ? (options[w.key] as unknown[]).filter((o): o is string => typeof o === 'string') : [];
              const match = opts.find((o) => o.toLowerCase() === v.toLowerCase());
              if (!match) throw new ToolError('"' + v + '" isn\'t one of this project\'s ' + def.label + ' choices' + (opts.length ? ' (' + opts.slice(0, 40).join(', ') + ')' : '') + '. Use an existing one, or add it in TeamSync first.');
              v = match;
            }
            if (w.key === 'bidHours' && v && !/^\s*\d+(\.\d+)?\s*\/\s*\d+(\.\d+)?\s*\/\s*\d+(\.\d+)?\s*$/.test(v)) throw new ToolError('bidHours is written "Design / Cut / Panel", like "33 / 62 / 182".');
            const before = typeof cf[w.key] === 'string' ? cf[w.key] : '';
            if (before === v) return;
            changes.push({ field: w.key, before, after: v });
            cf[w.key] = v;
          });
          if (!changes.length) throw new ToolError('Nothing to change: "' + job.name + '" already has those details.');
          const text = changes.map((c) => (c.field === 'name' ? 'name' : (JOB_FIELDS.find((f) => f.key === c.field) || { label: c.field }).label) + ': ' + (c.before || '(blank)') + ' → ' + (c.after || '(blank)')).join('; ');
          return { job: renamed ? job : null, card, changes, activity: 'changed "' + job.name + '": ' + text, summary: 'On "' + job.name + '": ' + text + '.' };
        },
      });
    },
  },
  {
    name: 'move_job_stage',
    title: 'Move a job to another Board stage',
    description: 'Moves a job\'s Board card to another stage (Board column), e.g. from Bid to Sold, the same as dragging it on the Board. Stages that are on the schedule hold the card there for 24 hours before its dates take over again, like a drag; holding stages (Bid, Sold) keep it until a scheduled date arrives. Says which checklist items were still open on the stage it leaves. Use dryRun true first.',
    inputSchema: {
      type: 'object',
      properties: { projectId: S.projectId, jobId: S.jobId, stage: { type: 'string', minLength: 1, maxLength: 200, description: 'Stage (Board column) name, e.g. Sold.' }, dryRun: S.dryRun, reason: S.reason },
      required: ['projectId', 'jobId', 'stage'],
      additionalProperties: false,
    },
    annotations: { title: 'Move a job to another Board stage', ...WRITE(true) },
    minTier: 'editor',
    async run(ctx, args) {
      const stage = str(args, 'stage', { required: true, max: 200 });
      return editCard(ctx, args, {
        tier: 'editor',
        edit(job, card, project) {
          const columns = columnsOf(project);
          const col = findColumn(columns, stage);
          if (!col) throw new ToolError('No stage named "' + stage + '". Stages in this project: ' + columns.map((c) => c.label).join(', ') + '.');
          const from = columns.find((c) => c.id === card.column);
          if (card.column === col.id) throw new ToolError('"' + job.name + '" is already in ' + col.label + '.');
          const open = from ? checklistView(card, from).filter((i) => !i.done).map((i) => i.text) : [];
          card.column = String(col.id);
          card.columnEnteredAt = ctx.now();
          if (!card.checklists || typeof card.checklists !== 'object') card.checklists = {};
          runColumnEntryActions(card, columns);
          if (col.hideFromSchedule) { card.manualColumn = null; card.manualColumnUntil = null; } else { card.manualColumn = String(col.id); card.manualColumnUntil = ctx.now() + 24 * 60 * 60 * 1000; }
          const left = from ? String(from.label || '') : '';
          return {
            job: null, card,
            changes: [{ stage: { before: left, after: String(col.label || '') }, openOnStageLeft: open }],
            activity: 'moved "' + job.name + '" to "' + col.label + '"',
            summary: '"' + job.name + '" moved ' + (left ? 'from ' + left + ' ' : '') + 'to ' + col.label + '.' + (open.length ? ' Still open on ' + left + ': ' + open.join('; ') + '.' : ''),
          };
        },
      });
    },
  },
  {
    name: 'get_job_checklist',
    title: 'Read a job\'s checklist',
    description: 'Shows a job\'s checklist for one Board stage (default: the stage it is in now): each item, done or not, with its subitems. The stage\'s standard items show even before anyone ticks them, as in the app.',
    inputSchema: {
      type: 'object',
      properties: { projectId: S.projectId, jobId: S.jobId, stage: { type: 'string', maxLength: 200, description: 'Stage name; default the job\'s current stage.' } },
      required: ['projectId', 'jobId'],
      additionalProperties: false,
    },
    annotations: { title: 'Read a job\'s checklist', ...READ },
    minTier: 'viewer',
    async run(ctx, args) {
      const state = await ctx.room.read();
      const projectId = onlyProject(state, ctx.user, args);
      const project = state.projects[projectId];
      const job = getJob(project, ctx.user, id(args, 'jobId'));
      const card = primaryCard(job, project);
      if (!card) throw new ToolError('"' + job.name + '" has no Board card.');
      const columns = columnsOf(project);
      const stage = str(args, 'stage', { max: 200 });
      const col = stage ? findColumn(columns, stage) : columns.find((c) => c.id === card.column);
      if (!col) throw new ToolError(stage ? 'No stage named "' + stage + '". Stages: ' + columns.map((c) => c.label).join(', ') + '.' : '"' + job.name + '" is not on a stage.');
      const items = checklistView(card, col);
      const lines = items.map((i) => '- [' + (i.done ? 'x' : ' ') + '] ' + i.text + (i.subItems.length ? '\n' + i.subItems.map((s) => '    - [' + (s.done ? 'x' : ' ') + '] ' + s.text).join('\n') : ''));
      const current = col.id === card.column;
      return {
        text: '"' + job.name + '", ' + col.label + ' checklist' + (current ? ' (its current stage)' : '') + ':\n' + (lines.length ? lines.join('\n') : '(empty)'),
        structured: { projectId, jobId: job.id, stage: String(col.label || ''), current, items },
      };
    },
  },
  {
    name: 'update_job_checklist',
    title: 'Tick or add checklist items on a job',
    description: 'Ticks, unticks or adds items on a job\'s checklist for one Board stage (default: its current stage). Name an item by its text (or its start, when that picks out one item). add: true puts a new item on this job only; note: text is added as a subitem under the item (e.g. what was done, a file name). Use dryRun true first.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: S.projectId, jobId: S.jobId,
        stage: { type: 'string', maxLength: 200, description: 'Stage name; default the job\'s current stage.' },
        items: {
          type: 'array', minItems: 1, maxItems: 30,
          items: { type: 'object', properties: { item: { type: 'string', minLength: 1, maxLength: 300, description: 'Item text.' }, done: { type: 'boolean' }, add: { type: 'boolean', description: 'true = add this item if the checklist doesn\'t have it.' }, note: { type: 'string', maxLength: 300, description: 'Added as a ticked subitem.' } }, required: ['item'], additionalProperties: false },
        },
        dryRun: S.dryRun, reason: S.reason,
      },
      required: ['projectId', 'jobId', 'items'],
      additionalProperties: false,
    },
    annotations: { title: 'Tick or add checklist items on a job', ...WRITE(false) },
    minTier: 'editor',
    async run(ctx, args) {
      const stage = str(args, 'stage', { max: 200 });
      if (!Array.isArray(args.items) || !args.items.length || args.items.length > 30) throw new ToolError('items must be a list of 1 to 30 { item, done?, add?, note? }.');
      const asks = (args.items as AnyObj[]).map((it, i) => {
        if (!it || typeof it !== 'object') throw new ToolError('items[' + i + '] must be { item, done?, add?, note? }.');
        const text = str(it, 'item', { required: true, max: 300 }).replace(/\s+/g, ' ').trim();
        if (!text) throw new ToolError('items[' + i + '].item is required.');
        const done = it.done === undefined ? undefined : bool(it, 'done');
        const note = str(it, 'note', { max: 300 }).replace(/\s+/g, ' ').trim();
        return { text, done, add: bool(it, 'add'), note };
      });
      return editCard(ctx, args, {
        tier: 'editor',
        edit(job, card, project) {
          const columns = columnsOf(project);
          const col = stage ? findColumn(columns, stage) : columns.find((c) => c.id === card.column);
          if (!col) throw new ToolError(stage ? 'No stage named "' + stage + '". Stages: ' + columns.map((c) => c.label).join(', ') + '.' : '"' + job.name + '" is not on a stage.');
          if (!card.checklists || typeof card.checklists !== 'object') card.checklists = {};
          const stored: AnyObj[] = card.checklists[col.id] = Array.isArray(card.checklists[col.id]) ? card.checklists[col.id].map((x: AnyObj) => Object.assign({}, x)) : [];
          const templ = (Array.isArray(col.defaultChecklist) ? col.defaultChecklist : []).filter((d: AnyObj) => d && typeof d.text === 'string');
          const changes: AnyObj[] = [];
          asks.forEach((a) => {
            const view = checklistView(card, col);
            const low = a.text.toLowerCase();
            let hit = view.find((v) => v.text.toLowerCase() === low);
            if (!hit) {
              const starts = view.filter((v) => v.text.toLowerCase().startsWith(low));
              if (starts.length === 1) hit = starts[0];
              else if (starts.length > 1 && !a.add) throw new ToolError('"' + a.text + '" matches ' + starts.length + ' items on the ' + col.label + ' checklist: ' + starts.map((s) => s.text).join('; ') + '. Name one.');
            }
            let item: AnyObj | undefined;
            if (hit) {
              item = stored.find((s) => String(s.id) === hit!.id && !s.removed);
              if (!item) {                         // a standard item nobody has touched yet: make it this card's own
                const d = templ.find((t: AnyObj) => String(t.id) === hit!.id);
                item = { id: d ? d.id : ctx.newId(), text: hit.text, done: false, assignee: '' };
                stored.push(item);
              }
            } else if (a.add) {
              item = { id: ctx.newId(), text: a.text, done: false, assignee: '' };
              stored.push(item);
              changes.push({ item: a.text, added: true });
            } else {
              throw new ToolError('No item "' + a.text + '" on "' + job.name + '"\'s ' + col.label + ' checklist' + (view.length ? ' (it has: ' + view.map((v) => v.text).join('; ') + ')' : ' (it is empty)') + '. Use add: true to add it.');
            }
            if (a.done !== undefined && !!item.done !== a.done) { changes.push({ item: item.text, done: a.done }); item.done = a.done; }
            if (a.note) {
              item.subItems = Array.isArray(item.subItems) ? item.subItems.slice() : [];
              item.subItems.push({ id: ctx.newId(), text: a.note, done: true });
              changes.push({ item: item.text, note: a.note });
            }
          });
          if (!changes.length) throw new ToolError('Nothing to change: those items are already that way.');
          const said = changes.map((c) => (c.added ? 'added "' + c.item + '"' : c.note ? 'noted on "' + c.item + '": ' + c.note : (c.done ? 'ticked "' : 'unticked "') + c.item + '"')).join('; ');
          return { job: null, card, changes, activity: 'updated the ' + col.label + ' checklist on "' + job.name + '": ' + said, summary: col.label + ' checklist on "' + job.name + '": ' + said + '.' };
        },
      });
    },
  },
  {
    name: 'set_stage_checklist',
    title: 'Set a stage\'s standard checklist',
    description: 'Sets the standard checklist of one Board stage: the items every job shows while it is in that stage (as Manage Column Checklist does in the app). Give the full list in order; items keep their ticks on jobs when their text is unchanged. Needs Project Admin. Use dryRun true first.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: S.projectId,
        stage: { type: 'string', minLength: 1, maxLength: 200, description: 'Stage (Board column) name.' },
        items: { type: 'array', maxItems: 40, items: { type: 'string', minLength: 1, maxLength: 300 }, description: 'The full list, in order.' },
        dryRun: S.dryRun, reason: S.reason,
      },
      required: ['projectId', 'stage', 'items'],
      additionalProperties: false,
    },
    annotations: { title: 'Set a stage\'s standard checklist', ...WRITE(true) },
    minTier: 'projectAdmin',
    async run(ctx, args) {
      if (!canEditAtLeast(ctx.user, 'projectAdmin')) throw roleError(ctx.user, 'projectAdmin');
      const stage = str(args, 'stage', { required: true, max: 200 });
      if (!Array.isArray(args.items) || args.items.length > 40) throw new ToolError('items must be a list of at most 40 texts.');
      const texts = (args.items as unknown[]).map((t, i) => {
        if (typeof t !== 'string' || !t.trim() || t.length > 300) throw new ToolError('items[' + i + '] must be text (1 to 300 characters).');
        return t.replace(/\s+/g, ' ').trim();
      });
      const dryRun = bool(args, 'dryRun');
      const reason = str(args, 'reason', { max: MAX_REASON }).replace(/\s+/g, ' ').trim();
      if (!dryRun) await refuseDuringMaintenance(ctx);
      for (let attempt = 0; attempt < 2; attempt++) {
        const state = await ctx.room.read();
        const projectId = onlyProject(state, ctx.user, args);
        const project = state.projects[projectId];
        if (isProjectArchived(project)) throw new ToolError('That project is archived.');
        const columns = columnsOf(project);
        const col = findColumn(columns, stage);
        if (!col) throw new ToolError('No stage named "' + stage + '". Stages in this project: ' + columns.map((c) => c.label).join(', ') + '.');
        const before = (Array.isArray(col.defaultChecklist) ? col.defaultChecklist : []).filter((d: AnyObj) => d && typeof d.text === 'string') as AnyObj[];
        const list = texts.map((t) => { const old = before.find((d) => d.text.toLowerCase() === t.toLowerCase()); return { id: old ? old.id : 'cl-' + ctx.newId(), text: t }; });
        const summary = col.label + ' standard checklist: ' + (list.length ? list.map((d) => d.text).join('; ') : '(none)') + (before.length ? ' (was: ' + before.map((d) => d.text).join('; ') + ')' : '') + '.';
        if (dryRun) return { text: 'Preview only, nothing saved. ' + summary + '\nRun the same call with dryRun false to save it.', structured: { dryRun: true, saved: false, projectId, stage: col.label, items: list.map((d) => d.text) } };
        const nextCols = columns.map((c) => (c.id === col.id ? Object.assign({}, c, { defaultChecklist: list }) : c));
        const rev = ((project.fieldRevisions || {}) as AnyObj).boardColumns || 0;
        const res = await sendWrite(ctx, [
          { type: 'setBoardColumns', projectId, baseFieldRevision: rev, value: nextCols },
          { type: 'logActivity', projectId, what: withReason('set the ' + col.label + ' standard checklist', reason) },
        ]);
        if (res.limited) throw new ToolError(LIMIT_MESSAGE);
        const r = res.result;
        if (r && r.rejected && r.rejected.reason === 'stale' && attempt === 0) continue;
        if (!r || !r.ok || !r.changed) throw new ToolError(friendlyApplyError(r));
        return { text: 'Saved. ' + summary, structured: { dryRun: false, saved: true, projectId, stage: col.label, items: list.map((d) => d.text) } };
      }
      throw new ToolError('Someone changed the Board columns at the same moment, twice. Nothing was saved; try again.');
    },
  },
  {
    name: 'add_field_choice',
    title: 'Add a customer, job type or timeframe choice',
    description: 'Adds a new choice to one of the project\'s pick lists (customer, jobType or timeframe), e.g. a new customer before creating their first job. Existing choices are kept. Needs Project Admin. Use dryRun true first.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: S.projectId,
        field: { type: 'string', enum: ['customer', 'jobType', 'timeframe'] },
        value: { type: 'string', minLength: 1, maxLength: 200 },
        dryRun: S.dryRun, reason: S.reason,
      },
      required: ['projectId', 'field', 'value'],
      additionalProperties: false,
    },
    annotations: { title: 'Add a pick-list choice', ...WRITE(true) },
    minTier: 'projectAdmin',
    async run(ctx, args) {
      if (!canEditAtLeast(ctx.user, 'projectAdmin')) throw roleError(ctx.user, 'projectAdmin');
      const field = str(args, 'field', { required: true, max: 20 });
      if (['customer', 'jobType', 'timeframe'].indexOf(field) === -1) throw new ToolError('field must be customer, jobType or timeframe.');
      const value = str(args, 'value', { required: true, max: 200 }).replace(/\s+/g, ' ').trim();
      if (!value) throw new ToolError('value is required.');
      const dryRun = bool(args, 'dryRun');
      const reason = str(args, 'reason', { max: MAX_REASON }).replace(/\s+/g, ' ').trim();
      if (!dryRun) await refuseDuringMaintenance(ctx);
      for (let attempt = 0; attempt < 2; attempt++) {
        const state = await ctx.room.read();
        const projectId = onlyProject(state, ctx.user, args);
        const project = state.projects[projectId];
        if (isProjectArchived(project)) throw new ToolError('That project is archived.');
        const all = Object.assign({}, (project.fieldOptions || {}) as AnyObj);
        const list = Array.isArray(all[field]) ? (all[field] as unknown[]).filter((o): o is string => typeof o === 'string') : [];
        const have = list.find((o) => o.toLowerCase() === value.toLowerCase());
        if (have) return { text: '"' + have + '" is already a ' + field + ' choice. Nothing changed.', structured: { dryRun, saved: false, projectId, field, value: have } };
        const summary = 'Added "' + value + '" to the ' + field + ' choices.';
        if (dryRun) return { text: 'Preview only, nothing saved. ' + summary, structured: { dryRun: true, saved: false, projectId, field, value } };
        all[field] = list.concat([value]);
        const rev = ((project.fieldRevisions || {}) as AnyObj).fieldOptions || 0;
        const res = await sendWrite(ctx, [
          { type: 'setFieldOptions', projectId, baseFieldRevision: rev, value: all },
          { type: 'logActivity', projectId, what: withReason('added "' + value + '" to the ' + field + ' choices', reason) },
        ]);
        if (res.limited) throw new ToolError(LIMIT_MESSAGE);
        const r = res.result;
        if (r && r.rejected && r.rejected.reason === 'stale' && attempt === 0) continue;
        if (!r || !r.ok || !r.changed) throw new ToolError(friendlyApplyError(r));
        return { text: 'Saved. ' + summary, structured: { dryRun: false, saved: true, projectId, field, value } };
      }
      throw new ToolError('Someone changed the choices at the same moment, twice. Nothing was saved; try again.');
    },
  },
  // ---- Claude's morning report (report.ts) ----
  {
    name: 'report_facts',
    title: 'Facts for the morning report',
    description: 'Everything needed to write the morning report, in one call: every open job in every project you can see, with its Board stage and days there, schedule (past / NOW / coming), open checklist items and their notes, bid and real hours, what its job folder shows (design files, bunk sheets, feet built, delivery tickets, with what is new in the last 3 days), recent comments, and FLAGS for clear problems (cut about to start with no design files, deliver passed with no ticket, hours over the bid, checklist items left open on a passed stage, past due). Ends with the last report, for comparison. Write the report from this, then save it with save_report.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { title: 'Facts for the morning report', ...READ },
    minTier: 'editor',
    async run(ctx) {
      const state = await ctx.room.read();
      const snap = await readHubFor(ctx, 'report_facts');
      let last: DailyReport | null = null;
      try { last = ctx.reports ? (await ctx.reports.read()).report : null; } catch (e) { console.error('report_facts: last report read failed:', e); }
      const text = reportFactsText(state, ctx.user, snap, ctx.now(), last);
      // Claude is shown the structured result when there is one, so the facts ride in it too.
      return { text, structured: { today: centralDay(ctx.now()), scannedAt: snap.meta ? snap.meta.scannedAt : null, lastReport: last ? last.date : null, facts: text } };
    },
  },
  {
    name: 'get_report',
    title: 'Read a morning report',
    description: 'Reads the morning report shown on TeamSync\'s Reports page: the newest one, or the one of a given day (date). Also lists the days that have a report.',
    inputSchema: { type: 'object', properties: { date: S.day }, additionalProperties: false },
    annotations: { title: 'Read a morning report', ...READ },
    minTier: 'editor',
    async run(ctx, args) {
      if (!ctx.reports) throw new ToolError('Reports are not available here.');
      const date = day(args, 'date', false);
      const got = await ctx.reports.read(date || undefined);
      if (!got.report) return { text: date ? 'There is no report for ' + date + '.' + (got.dates.length ? ' Days with one: ' + got.dates.slice(0, 14).join(', ') + '.' : '') : 'No report has been written yet.', structured: { report: null, dates: got.dates } };
      return { text: reportText(got.report), structured: { report: got.report, dates: got.dates } };
    },
  },
  {
    name: 'save_report',
    title: 'Save the morning report',
    description: 'Saves today\'s morning report to TeamSync\'s Reports page, replacing an earlier one from the same day. headline: one short plain sentence on how today looks. sections: in the order they should be read, most urgent first, each { title, tone, items }; tone is critical (needs action now), warning (watch), good (went well / done) or info. Each item is about one job: text is "Job name: " and then one short sentence (the one thing that matters, about 12 words); tag is two or three words the page shows as a chip beside it, the when or the count ("Cut Fri", "5 questions", "No ticket"); give its jobId and projectId (from report_facts) so the page can open the job. The page shows a count per section at the top, so keep the list short. Plain shop English, no jargon, no ids in the text. Leave out sections with nothing in them. Use dryRun true to check it first.',
    inputSchema: {
      type: 'object',
      properties: {
        headline: { type: 'string', minLength: 1, maxLength: 300 },
        sections: {
          type: 'array', minItems: 1, maxItems: 8,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', minLength: 1, maxLength: 60 },
              tone: { type: 'string', enum: ['critical', 'warning', 'good', 'info'] },
              items: { type: 'array', maxItems: 25, items: { type: 'object', properties: { text: { type: 'string', minLength: 1, maxLength: 600 }, tag: { type: 'string', maxLength: 24 }, jobId: S.jobId, projectId: S.projectId }, required: ['text'], additionalProperties: false } },
            },
            required: ['title', 'tone', 'items'], additionalProperties: false,
          },
        },
        dryRun: S.dryRun,
      },
      required: ['headline', 'sections'],
      additionalProperties: false,
    },
    annotations: { title: 'Save the morning report', ...WRITE(true) },
    minTier: 'projectAdmin',
    async run(ctx, args) {
      if (!canEditAtLeast(ctx.user, 'projectAdmin')) throw roleError(ctx.user, 'projectAdmin');
      if (ctx.user.role !== 'admin' && ctx.user.assignedProjectId) throw new ToolError('The morning report covers every project, so an account assigned to one project can\'t save it.');
      if (!ctx.reports) throw new ToolError('Reports are not available here.');
      const clean = cleanReport(args);
      if ('error' in clean) throw new ToolError('The report was not saved: ' + clean.error);
      const dryRun = bool(args, 'dryRun');
      const report: DailyReport = { date: centralDay(ctx.now()), headline: clean.headline, sections: clean.sections, writtenAt: ctx.now(), by: ctx.user.displayName + ' (via ' + (ctx.via || 'Claude') + ')' };
      const count = report.sections.reduce((n, sct) => n + sct.items.length, 0);
      if (dryRun) return { text: 'Preview only, nothing saved.\n' + reportText(report), structured: { dryRun: true, saved: false, date: report.date, items: count } };
      await refuseDuringMaintenance(ctx);
      try { await ctx.reports.save(report); } catch (e) { console.error('save_report failed:', e); throw new ToolError('TeamSync couldn\'t save the report just now. Try again in a moment.'); }
      return { text: 'Saved the report for ' + report.date + ' (' + report.sections.length + ' sections, ' + count + ' items). It is on the Reports page now.', structured: { dryRun: false, saved: true, date: report.date, items: count } };
    },
  },
];



interface ChecklistRow { id: string; text: string; done: boolean; subItems: Array<{ text: string; done: boolean }> }
// A stage's checklist as the app shows it: the card's own items (not removed), then the stage's standard
// items it hasn't got yet (getOpenChecklistItemsForCard() / getChecklistForStageInProject()).
function checklistView(card: AnyObj, col: AnyObj): ChecklistRow[] {
  const stored = (card.checklists && Array.isArray(card.checklists[col.id]) ? card.checklists[col.id] : []).filter((i: AnyObj) => i && typeof i.text === 'string');
  const ids = stored.map((i: AnyObj) => String(i.id));
  const templ = (Array.isArray(col.defaultChecklist) ? col.defaultChecklist : []).filter((d: AnyObj) => d && typeof d.text === 'string' && ids.indexOf(String(d.id)) === -1);
  return stored.filter((i: AnyObj) => !i.removed).map((i: AnyObj) => ({
    id: String(i.id), text: i.text, done: !!i.done,
    subItems: (Array.isArray(i.subItems) ? i.subItems : []).filter((s: AnyObj) => s && typeof s.text === 'string').map((s: AnyObj) => ({ text: s.text, done: !!s.done })),
  })).concat(templ.map((d: AnyObj) => ({ id: String(d.id), text: d.text, done: false, subItems: [] })));
}

// Like editJob, for changes on a job's main Board card (and, when renamed, the job itself).
async function editCard(ctx: ToolContext, args: AnyObj, opts: { tier: string; edit: (job: Job, card: AnyObj, project: Project) => { job: Job | null; card: AnyObj; changes: AnyObj[]; activity: string; summary: string } }): Promise<ToolResult> {
  if (!canEditAtLeast(ctx.user, opts.tier)) throw roleError(ctx.user, opts.tier);
  const projectId = id(args, 'projectId');
  const jobId = id(args, 'jobId');
  const dryRun = bool(args, 'dryRun');
  const reason = str(args, 'reason', { max: MAX_REASON }).replace(/\s+/g, ' ').trim();
  if (!dryRun) await refuseDuringMaintenance(ctx);
  for (let attempt = 0; attempt < 2; attempt++) {
    const state = await ctx.room.read();
    const project = getProject(state, ctx.user, projectId);
    const job = getJob(project, ctx.user, jobId);
    if (isProjectArchived(project)) throw new ToolError('That project is archived. Restore it in TeamSync before changing it.');
    if (job.archived) throw new ToolError('"' + job.name + '" is archived. Restore it in TeamSync before changing it.');
    const card = primaryCard(job, project);
    if (!card) throw new ToolError('"' + job.name + '" has no Board card. Open it once in TeamSync so the app makes one.');
    const out = opts.edit(cloneJob(job), JSON.parse(JSON.stringify(card)), project);
    if (dryRun) return { text: 'Preview only, nothing saved. ' + out.summary + '\nRun the same call with dryRun false to save it.', structured: { dryRun: true, saved: false, projectId, jobId, changes: out.changes } };
    // Both are checked: ticking a card's checklist leaves its job untouched.
    const expect = { projectId, jobId, updatedAt: job.updatedAt || 0, cardId: card.id as string, cardUpdatedAt: (card.updatedAt as number) || 0 };
    out.card.updatedAt = Math.max(ctx.now(), (card.updatedAt || 0) + 1);
    const msgs: McpMessage[] = [];
    if (out.job) {
      out.job.updatedAt = Math.max(ctx.now(), (job.updatedAt || 0) + 1);
      msgs.push({ type: 'upsertJob', projectId, job: out.job, expect });
      msgs.push({ type: 'upsertCard', projectId, card: out.card as BoardCard });
    } else {
      msgs.push({ type: 'upsertCard', projectId, card: out.card as BoardCard, expect });
    }
    msgs.push({ type: 'logActivity', projectId, what: withReason(out.activity, reason) });
    const res = await sendWrite(ctx, msgs);
    if (res.limited) throw new ToolError(LIMIT_MESSAGE);
    const r = res.result;
    if (r && r.rejected && r.rejected.reason === 'stale') {
      if (attempt === 0) continue;
      throw new ToolError('Someone else changed this job at the same moment, twice. Nothing was saved. Read it again with get_job and retry.');
    }
    if (!r || !r.ok || !r.changed) throw new ToolError(friendlyApplyError(r));
    return { text: 'Saved. ' + out.summary + ' Anyone with TeamSync open sees it now.', structured: { dryRun: false, saved: true, projectId, jobId, changes: out.changes } };
  }
  throw new ToolError('Nothing was saved.');
}

export function findTool(name: string): ToolDef | undefined {
  return TOOLS.find((t) => t.name === name);
}

// Runs a tool and turns any problem into a friendly tool error (never a
// stack trace). Role floors are checked here as well as inside each tool.
export async function runTool(tool: ToolDef, ctx: ToolContext, args: AnyObj): Promise<ToolResult> {
  if (!canEditAtLeast(ctx.user, tool.minTier)) {
    const e = roleError(ctx.user, tool.minTier);
    return { text: e.message, structured: { error: e.message }, isError: true };
  }
  try {
    return await tool.run(ctx, args || {});
  } catch (e) {
    if (e instanceof ToolError) return { text: e.message, structured: { error: e.message }, isError: true };
    console.error('Connector tool ' + tool.name + ' failed:', e);
    const msg = 'Something went wrong in TeamSync while running ' + tool.name + '. Nothing was saved.';
    return { text: msg, structured: { error: msg }, isError: true };
  }
}

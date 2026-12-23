// --- WHO GETS A STAGE'S CHECKLIST ---
// Karl, 2026-12-11: "all the checklists are unassigned so I have to go digging for them".
// TeamSync already has the switch (a Board column's "checklist action items" + its person:
// autoAssignChecklist / checklistAssigneeOverride, see runColumnEntryActions): the moment a card
// lands in the stage, its open items go to that person and show in their My Checklist.
// This sets that switch for a stage AND hands the same person every open, unclaimed item of
// the cards that are already sitting in it.
//
//   POST /hub/stages   Bearer HUB_SYNC_TOKEN (the office PC, as for /hub/sync)
//     { action: "list" }                                   -> people and every project's stages
//     { action: "assign", projectId, stage, username, only, dryRun }
//        only = the texts of the standard items that person gets (leave out for all of them);
//        the stage's other open items are taken back from that person and stay with nobody
//        (the steps Claude does itself: Karl, 2026-12-11, "some of these things are stuff you do").
//     { action: "drop", projectId, jobIds, stage, items, dryRun }
//        takes open items off those jobs' checklist for a stage (items = their texts; leave out
//        for all of them), the same as removing them on the card. For jobs a step does not
//        apply to: a parent-company job is not invoiced, a time-off entry is not a job.
import type { Project } from './types.ts';
import type { McpMessage } from './room-do.ts';
import { listAllUsers, getUser, timingSafeEqualStr } from './users.ts';
import { roomGateway } from './mcp/handler.ts';
import { columnsOf, cardsOf, findColumn, isProjectArchived } from './mcp/schedule.ts';
import type { McpUser } from './mcp/schedule.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyObj = Record<string, any>;

const has = (v: unknown) => (Array.isArray(v) ? v.length > 0 : !!v);

// A card's items for a stage: what is stored, plus the stage's standard items not stored yet.
function itemsOf(card: AnyObj, col: AnyObj): AnyObj[] {
  const stored: AnyObj[] = (card.checklists && Array.isArray(card.checklists[col.id]) ? card.checklists[col.id] : []).map((x: AnyObj) => Object.assign({}, x));
  (Array.isArray(col.defaultChecklist) ? col.defaultChecklist : []).forEach((d: AnyObj) => {
    if (d && typeof d.text === 'string' && !stored.some((i) => i.id === d.id)) stored.push({ id: d.id, text: d.text, done: false, assignee: '' });
  });
  return stored;
}

export interface StageRow { stage: string; onSchedule: boolean; assignsTo: string; standardItems: number; cardsHere: number; openUnassigned: number; openBy: Record<string, number> }
export function stageRows(project: Project): StageRow[] {
  const cards = cardsOf(project);
  return columnsOf(project).map((col) => {
    const here = cards.filter((c) => c.column === col.id);
    let open = 0;
    const openBy: Record<string, number> = {};   // open items by who has them (as stored)
    here.forEach((c) => itemsOf(c, col).forEach((i) => {
      if (i.done || i.removed) return;
      if (!has(i.assignee)) open++; else { const k = JSON.stringify(i.assignee); openBy[k] = (openBy[k] || 0) + 1; }
    }));
    return {
      stage: String(col.label || ''), onSchedule: !col.hideFromSchedule,
      assignsTo: col.autoAssignChecklist ? String(col.checklistAssigneeOverride || '(the job\'s foreman or PM)') : '',
      standardItems: Array.isArray(col.defaultChecklist) ? col.defaultChecklist.length : 0,
      cardsHere: here.length, openUnassigned: open, openBy,
    };
  });
}

// The writes that give a stage to one person. Cards already in the stage get their open,
// unclaimed items; nothing that somebody already took is touched, and nothing ticked.
export function assignStage(project: Project, projectId: string, stageName: string, username: string, now: number, onlyTexts?: string[] | null): { messages: McpMessage[]; stage: string; items: number; cards: number } | { error: string } {
  const columns = columnsOf(project);
  const col = findColumn(columns, stageName);
  if (!col) return { error: 'No stage named "' + stageName + '". Stages: ' + columns.map((c) => c.label).join(', ') + '.' };
  const messages: McpMessage[] = [];
  let only: string[] | null = null;
  if (onlyTexts) {
    const defaults: AnyObj[] = Array.isArray(col.defaultChecklist) ? col.defaultChecklist : [];
    const ids: string[] = [];
    for (const t of onlyTexts) {
      const d = defaults.find((x) => String(x.text || '').trim().toLowerCase() === String(t).trim().toLowerCase());
      if (!d) return { error: 'The ' + col.label + ' checklist has no item "' + t + '". Items: ' + defaults.map((x) => x.text).join('; ') + '.' };
      ids.push(String(d.id));
    }
    only = ids;
  }
  const sameOnly = JSON.stringify(Array.isArray(col.checklistAssignOnly) ? col.checklistAssignOnly : null) === JSON.stringify(only);
  if (!col.autoAssignChecklist || col.checklistAssigneeOverride !== username || !sameOnly) {
    const nextCols = columns.map((c) => {
      if (c.id !== col.id) return c;
      const n: AnyObj = Object.assign({}, c, { autoAssignChecklist: true, checklistAssigneeOverride: username });
      if (only) n.checklistAssignOnly = only; else delete n.checklistAssignOnly;
      return n;
    });
    const rev = ((project.fieldRevisions || {}) as AnyObj).boardColumns || 0;
    messages.push({ type: 'setBoardColumns', projectId, baseFieldRevision: rev, value: nextCols } as unknown as McpMessage);
  }
  let items = 0, cards = 0;
  cardsOf(project).filter((c) => c.column === col.id).forEach((card) => {
    const list = itemsOf(card, col);
    let changed = 0;
    list.forEach((i) => {
      if (i.done || i.removed) return;
      const mine = !only || only.indexOf(String(i.id)) !== -1;
      if (mine && !has(i.assignee)) { i.assignee = username; changed++; }
      // not one of theirs: take it back if it was handed to them
      else if (!mine && (i.assignee === username || (Array.isArray(i.assignee) && i.assignee.length === 1 && i.assignee[0] === username))) { i.assignee = ''; changed++; }
    });
    if (!changed) return;
    items += changed; cards++;
    const next = Object.assign({}, card, { checklists: Object.assign({}, card.checklists || {}, { [col.id]: list }), updatedAt: Math.max(now, (card.updatedAt || 0) + 1) });
    messages.push({ type: 'upsertCard', projectId, card: next, expect: { projectId, cardId: card.id, cardUpdatedAt: card.updatedAt || 0 } } as unknown as McpMessage);
  });
  if (messages.length) messages.push({ type: 'logActivity', projectId, what: 'gave the ' + col.label + ' checklist to ' + username + (items ? ' (' + items + ' open items on ' + cards + ' jobs)' : '') } as unknown as McpMessage);
  return { messages, stage: String(col.label || ''), items, cards };
}

// The writes that take a stage's open items off some jobs (stored as removed, like the app does).
export function dropItems(project: Project, projectId: string, jobIds: string[], stageName: string, texts: string[] | null, now: number): { messages: McpMessage[]; stage: string; items: number; cards: number } | { error: string } {
  const columns = columnsOf(project);
  const col = findColumn(columns, stageName);
  if (!col) return { error: 'No stage named "' + stageName + '". Stages: ' + columns.map((c) => c.label).join(', ') + '.' };
  const want = texts ? texts.map((t) => String(t).trim().toLowerCase()) : null;
  const messages: McpMessage[] = [];
  let items = 0, cards = 0;
  cardsOf(project).filter((c) => jobIds.indexOf(String(c.jobId)) !== -1).forEach((card) => {
    const list = itemsOf(card, col);
    let changed = 0;
    list.forEach((i) => {
      if (i.done || i.removed) return;
      if (want && want.indexOf(String(i.text || '').trim().toLowerCase()) === -1) return;
      i.removed = true; i.assignee = ''; changed++;
    });
    if (!changed) return;
    items += changed; cards++;
    const next = Object.assign({}, card, { checklists: Object.assign({}, card.checklists || {}, { [col.id]: list }), updatedAt: Math.max(now, (card.updatedAt || 0) + 1) });
    messages.push({ type: 'upsertCard', projectId, card: next, expect: { projectId, cardId: card.id, cardUpdatedAt: card.updatedAt || 0 } } as unknown as McpMessage);
  });
  if (messages.length) messages.push({ type: 'logActivity', projectId, what: 'took ' + items + ' ' + col.label + ' checklist items off ' + cards + ' jobs they do not apply to' } as unknown as McpMessage);
  return { messages, stage: String(col.label || ''), items, cards };
}

export async function handleHubStages(request: Request, env: Env): Promise<Response> {
  const json = (data: unknown, status: number) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  const secret = (env as unknown as { HUB_SYNC_TOKEN?: string }).HUB_SYNC_TOKEN || '';
  const auth = request.headers.get('Authorization') || '';
  const given = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!secret || secret.length < 32) return json({ error: 'hub sync is not set up' }, 503);
  if (!given || !timingSafeEqualStr(given, secret)) return json({ error: 'unauthorized' }, 401);
  let body: AnyObj;
  try { body = await request.json(); } catch (e) { return json({ error: 'bad json' }, 400); }
  const me: McpUser = { username: 'office-pc', displayName: 'Claude', role: 'admin', assignedProjectId: null };
  const room = roomGateway(env, me, 'the office PC');
  const state = await room.read();
  if (body.action === 'list') {
    const users = (await listAllUsers(env)).map((u: AnyObj) => ({ username: u.username, displayName: u.displayName, role: u.role, isLead: !!u.isLead }));
    const projects = Object.keys(state.projects || {}).filter((id) => !isProjectArchived(state.projects[id])).map((id) => ({ id, name: state.projects[id].name, stages: stageRows(state.projects[id]) }));
    return json({ users, projects }, 200);
  }
  if (body.action === 'assign') {
    const project = typeof body.projectId === 'string' ? state.projects[body.projectId] : undefined;
    if (!project || isProjectArchived(project)) return json({ error: 'no such project' }, 400);
    const user = typeof body.username === 'string' ? await getUser(env, body.username) : null;
    if (!user) return json({ error: 'no TeamSync account named "' + body.username + '"' }, 400);
    const plan = assignStage(project, body.projectId, String(body.stage || ''), user.username, Date.now(), Array.isArray(body.only) ? body.only.map(String) : null);
    if ('error' in plan) return json({ error: plan.error }, 400);
    const summary = { stage: plan.stage, to: user.username, items: plan.items, cards: plan.cards };
    if (body.dryRun !== false || !plan.messages.length) return json(Object.assign({ saved: false }, summary), 200);
    const res = await room.apply(plan.messages);
    const r = res.result as AnyObj | undefined;
    if (res.limited || !r || !r.ok || !r.changed) return json(Object.assign({ saved: false, problem: res.limited ? 'too many changes this hour' : (r && (r.error || (r.rejected && r.rejected.reason))) || 'not saved' }, summary), 409);
    return json(Object.assign({ saved: true }, summary), 200);
  }
  if (body.action === 'drop') {
    const project = typeof body.projectId === 'string' ? state.projects[body.projectId] : undefined;
    if (!project || isProjectArchived(project)) return json({ error: 'no such project' }, 400);
    const jobIds = Array.isArray(body.jobIds) ? body.jobIds.map(String) : [];
    if (!jobIds.length) return json({ error: 'jobIds is required' }, 400);
    const plan = dropItems(project, body.projectId, jobIds, String(body.stage || ''), Array.isArray(body.items) ? body.items : null, Date.now());
    if ('error' in plan) return json({ error: plan.error }, 400);
    const summary = { stage: plan.stage, items: plan.items, cards: plan.cards };
    if (body.dryRun !== false || !plan.messages.length) return json(Object.assign({ saved: false }, summary), 200);
    const res = await room.apply(plan.messages);
    const r = res.result as AnyObj | undefined;
    if (res.limited || !r || !r.ok || !r.changed) return json(Object.assign({ saved: false, problem: res.limited ? 'too many changes this hour' : (r && (r.error || (r.rejected && r.rejected.reason))) || 'not saved' }, summary), 409);
    return json(Object.assign({ saved: true }, summary), 200);
  }
  return json({ error: 'action must be "list", "assign" or "drop"' }, 400);
}

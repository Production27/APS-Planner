// Tests for Claude's morning report (report.ts): the facts tool, saving and
// reading a report through the connector, storage beside the schedule and
// the hub record, and POST /hub/report for the Reports page.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './index.ts';
import { ApsRoom } from './room-do.ts';
import { makeFakeState } from './test-fakes.mjs';
import { signRoomToken } from './room-token.ts';
import { findTool, runTool } from './mcp/tools.ts';
import { roomGateway } from './mcp/handler.ts';
import { cleanReport, REPORT_PREFIX, REPORTS_KEPT, writeReport, readReport } from './report.ts';
import { centralDay } from './central-day.ts';

const TOKEN = 'x'.repeat(40);
const COLUMNS = [
  { id: 'sold', label: 'Sold', hideFromSchedule: true, defaultChecklist: [{ id: 's1', text: 'Bid hours entered' }] },
  { id: 'design', label: 'Design', defaultChecklist: [{ id: 'd1', text: 'Panel review' }] },
  { id: 'cut', label: 'Cut' }, { id: 'panel', label: 'Panel' }, { id: 'deliver', label: 'Deliver' },
  { id: 'done', label: 'Complete' },
];
const t = (id, col, start, finish) => ({ id, name: col, columnId: col, start, finish, notes: '', order: 1 });
const NOW = Date.UTC(2026, 11, 8, 15);   // Dec 8 2026, 9 AM in the shop

function seed() {
  return {
    projects: {
      p1: {
        name: 'APS',
        jobs: {
          garage: { id: 'garage', name: 'Garage', archived: false, updatedAt: 1, comments: [{ id: 'k', author: 'Karl', text: 'Brett wants it Friday', when: NOW - 3600000 }],
            tasks: [t('g1', 'design', '2026-12-01', '2026-12-09'), t('g2', 'cut', '2026-12-10', '2026-12-11')] },
          hours: { id: 'hours', name: 'Hours House', archived: false, updatedAt: 1, tasks: [t('h1', 'design', '2026-12-01', '2026-12-05'), t('h2', 'panel', '2026-12-07', '2026-12-12')] },
          old: { id: 'old', name: 'Old Job', archived: false, updatedAt: 1, tasks: [t('o1', 'deliver', '2026-10-01', '2026-10-01')] },
          done: { id: 'done', name: 'Done Job', archived: false, updatedAt: 1, tasks: [t('x1', 'deliver', '2026-12-05', '2026-12-05')] },
          stale: { id: 'stale', name: 'Stale Bid', archived: false, updatedAt: 1, tasks: [] },
          fresh: { id: 'fresh', name: 'Fresh Sale', archived: false, updatedAt: 1, tasks: [] },
          gone: { id: 'gone', name: 'Archived Job', archived: true, updatedAt: 1, tasks: [t('a1', 'cut', '2026-12-08', '2026-12-09')] },
        },
        boardCards: {
          c1: { id: 'c1', jobId: 'garage', phaseId: null, column: 'design', columnEnteredAt: NOW - 5 * 86400000, due: '2026-12-01', customFields: { customer: 'Bludorn Builders', poNumber: 'APS2700' },
            checklists: { sold: [{ id: 's1', text: 'Bid hours entered', done: false }, { id: 's2', text: 'P.O. assigned', done: true }], design: [{ id: 'd1', text: 'Panel review', done: false, subItems: [{ id: 'n', text: '2 questions, Dec 7', done: true }] }] } },
          c2: { id: 'c2', jobId: 'hours', phaseId: null, column: 'panel', customFields: { poNumber: '2701', bidHours: '10 / 10 / 40' } },
          c3: { id: 'c3', jobId: 'old', phaseId: null, column: 'deliver', customFields: {} },
          c6: { id: 'c6', jobId: 'stale', phaseId: null, column: 'sold', columnEnteredAt: NOW - 90 * 86400000, customFields: {} },
          c7: { id: 'c7', jobId: 'fresh', phaseId: null, column: 'sold', columnEnteredAt: NOW - 3 * 86400000, customFields: {}, checklists: { sold: [{ id: 's1', text: 'Bid hours entered', done: false }] } },
          c4: { id: 'c4', jobId: 'done', phaseId: null, column: 'done', customFields: {} },
          c5: { id: 'c5', jobId: 'gone', phaseId: null, column: 'cut', customFields: {} },
        },
        calendarEvents: {}, boardColumns: COLUMNS, fieldOptions: {}, deletedIds: {}, header: {}, activityLog: [], rev: 1,
        fieldRevisions: { boardColumns: 0, fieldOptions: 0, header: 0, workflowItems: 0 },
      },
    },
  };
}
const empty = (o) => Object.assign({ design: [], stacking: [], built: [], deliveries: [], bunkOrganizer: [], vertex: [], building: '', year: 2026, folder: 'Jobs/x' }, o);
const HUB = [
  empty({ id: '2700', po: '2700', name: 'Garage', customer: 'Bludorn Builders' }),
  empty({ id: '2701', po: '2701', name: 'Hours House', customer: 'A',
    design: [{ file: 'HH1.ehx', floor: '1', part: '', date: '2026-12-07', panels: 30, feet: 400 }],
    hours: { design: 15, cut: 9, panel: 12, delivery: 0, other: 0, total: 36, first: '2026-12-01', last: '2026-12-07', through: '2026-12-08' } }),
];

async function setup() {
  const state = makeFakeState([]);
  const m = new Map();
  const env = { ROOM_TOKEN_SECRET: 's', HUB_SYNC_TOKEN: TOKEN,
    USERS_KV: { async get(k, ty) { const v = m.has(k) ? m.get(k) : null; return v !== null && ty === 'json' ? JSON.parse(v) : v; }, async put(k, v) { m.set(k, v); } } };
  const room = new ApsRoom(state, env);
  env.APS_ROOM = { idFromName: () => 'id', get: () => ({ fetch: (input, init) => room.fetch(input instanceof Request ? input : new Request(input, init)) }) };
  const imported = await room.fetch(new Request('https://internal/internal/import', { method: 'POST', body: JSON.stringify(seed()) }));
  assert.equal(imported.status, 200);
  return { env, room, state };
}
function sync(env, jobs) {
  return worker.fetch(new Request('https://w/hub/sync', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TOKEN }, body: JSON.stringify({ scannedAt: '2026-12-08T08:00', source: 't', jobs }) }), env, { waitUntil() {} });
}
function ctx(env, role = 'admin', over = {}) {
  const user = Object.assign({ username: 'karl', displayName: 'Karl', role, assignedProjectId: null }, over);
  const room = env.APS_ROOM.get();
  const post = async (path, body) => (await room.fetch('https://internal/internal/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  return {
    user, room: roomGateway(env, user),
    hub: async () => (await post('hub-read', {})).json(),
    reports: { read: async (date) => (await post('report-read', { date: date || '' })).json(), save: async (report) => { const r = await post('report-put', { report }); assert.equal(r.status, 200); } },
    maintenance: async () => ({ active: false, message: '' }), now: () => NOW, newId: () => 'id',
  };
}
const call = (c, name, args) => runTool(findTool(name), c, args || {});
const REPORT = {
  headline: 'Two things need you today; the shop is on schedule.',
  sections: [
    { title: 'Needs you', tone: 'critical', items: [{ text: 'Garage: cut starts Thursday and the design is not exported.', tag: 'Cut Thu', jobId: 'garage', projectId: 'p1' }] },
    { title: 'Moved yesterday', tone: 'good', items: [{ text: 'Hours House: first floor exported.' }, 'A bare string is an item too'] },
    { title: 'Empty', tone: 'info', items: [] },
  ],
};

test('centralDay is the calendar day in Minnesota, not UTC', () => {
  assert.equal(centralDay(Date.UTC(2026, 11, 9, 3)), '2026-12-08', '9 PM the evening before');
  assert.equal(centralDay(Date.UTC(2026, 11, 9, 12)), '2026-12-09');
});

test('cleanReport: needs a headline and at least one item; caps and cleans the rest', () => {
  assert.ok('error' in cleanReport(null));
  assert.ok('error' in cleanReport({ headline: '', sections: REPORT.sections }));
  assert.ok('error' in cleanReport({ headline: 'x', sections: [] }));
  assert.ok('error' in cleanReport({ headline: 'x', sections: [{ title: 'A', tone: 'info', items: [] }] }), 'no items at all');
  assert.ok('error' in cleanReport({ headline: 'x', sections: new Array(9).fill({ title: 'A', tone: 'info', items: ['a'] }) }));
  const c = cleanReport(Object.assign({}, REPORT, { evil: 1, sections: REPORT.sections.concat([{ title: 'T', tone: 'purple', items: [{ text: 'line one\nline  two', jobId: 'bad id!', projectId: 'p1', extra: 1 }] }]) }));
  assert.equal(c.sections.length, 3, 'the empty section is dropped');
  assert.deepEqual(c.sections[0].items[0], { text: 'Garage: cut starts Thursday and the design is not exported.', tag: 'Cut Thu', jobId: 'garage', projectId: 'p1' });
  assert.deepEqual(c.sections[1].items[1], { text: 'A bare string is an item too' });
  assert.equal(c.sections[2].tone, 'info', 'an unknown tone reads as info');
  assert.deepEqual(c.sections[2].items[0], { text: 'line one line two' }, 'a bad job id drops the link, not the item');
});

test('report_facts: every open job with schedule, checklist, hours, folder facts, comments and flags; quiet and archived jobs stay out', async () => {
  const { env } = await setup();
  await sync(env, HUB);
  const r = await call(ctx(env), 'report_facts');
  assert.ok(!r.isError, r.text);
  const text = r.text;
  assert.equal(r.structured.facts, text, 'the facts are in the structured result too (that is what Claude is shown)');
  assert.match(text, /Today is Tuesday, Dec 8 \(2026-12-08\)/);
  assert.match(text, /# Project: APS \{projectId p1\}/);
  const garage = text.slice(text.indexOf('## Garage'), text.indexOf('## Hours House') > text.indexOf('## Garage') ? text.indexOf('## Hours House') : undefined);
  assert.match(garage, /## Garage \[Bludorn Builders\], P\.O\. APS2700 — stage: Design for 5 days, due Dec 1 \{jobId garage, projectId p1\}/);
  assert.match(garage, /Design Dec 1–Dec 9 \(NOW\) · Cut Dec 10–Dec 11 \(coming\)/);
  assert.match(garage, /Open on the Design checklist: Panel review \(notes: 2 questions, Dec 7\)/);
  assert.match(garage, /Comment Dec 8 by Karl: Brett wants it Friday/);
  assert.match(garage, /FLAGS: .*left open on the Sold checklist: Bid hours entered/);
  assert.match(garage, /Cut starts Dec 10 and no design files \(\.ehx\) are in the job folder/);
  assert.match(garage, /past its due date \(Dec 1\)/);
  const hours = text.slice(text.indexOf('## Hours House'));
  assert.match(hours, /Bid hours \(design \/ cut \/ panel\): 10 \/ 10 \/ 40/);
  assert.match(hours, /design hours are over the bid: 15 worked, 10 bid/);
  assert.doesNotMatch(hours, /cut hours are over/, '9 of 10 is inside the bid');
  assert.match(hours, /NEW since Dec 5: design files saved: HH1\.ehx Dec 7/);
  assert.match(text, /Quiet jobs .*: Done Job, Complete; Old Job, Deliver; Stale Bid, Sold/);
  assert.match(text, /## Fresh Sale, no P\.O\. — stage: Sold for 3 days/);
  assert.match(text, /Open on the Sold checklist: Bid hours entered/);
  assert.doesNotMatch(text, /Archived Job/);
  assert.doesNotMatch(text, /## Old Job/);
  assert.ok(text.indexOf('## Garage') < text.indexOf('## Hours House'), 'the job with more flags comes first');
  // a viewer cannot read it
  assert.ok((await call(ctx(env, 'viewer'), 'report_facts')).isError);
});

test('save_report / get_report: saved per shop day, replaced the same day, kept through hub syncs and apart from the schedule', async () => {
  const { env, room, state } = await setup();
  const before = JSON.parse(JSON.stringify(await room.loadRoomState()));
  const admin = ctx(env);
  assert.match((await call(admin, 'get_report')).text, /No report has been written yet/);
  const dry = await call(admin, 'save_report', Object.assign({ dryRun: true }, REPORT));
  assert.match(dry.text, /Preview only/);
  assert.equal([...state._store.keys()].filter((k) => k.startsWith(REPORT_PREFIX)).length, 0);
  const saved = await call(admin, 'save_report', REPORT);
  assert.ok(!saved.isError, saved.text);
  assert.match(saved.text, /Saved the report for 2026-12-08 \(2 sections, 3 items\)/);
  await call(admin, 'save_report', Object.assign({}, REPORT, { headline: 'Second try.' }));
  assert.deepEqual([...state._store.keys()].filter((k) => k.startsWith(REPORT_PREFIX)), ['rep|d|2026-12-08'], 'one report per day');
  await sync(env, HUB);
  const got = await call(admin, 'get_report');
  assert.match(got.text, /Report for Dec 8 \(2026-12-08\), written by Karl \(via Claude\):\nSecond try\./);
  assert.equal(got.structured.report.sections[0].items[0].jobId, 'garage');
  assert.match((await call(admin, 'get_report', { date: '2026-12-01' })).text, /There is no report for 2026-12-01\. Days with one: 2026-12-08/);
  // the next day's facts end with it
  assert.match((await call(admin, 'report_facts')).text, /# The last report, for comparison[^\n]*\nReport for Dec 8/);
  // who may save
  assert.ok((await call(ctx(env, 'editor'), 'save_report', REPORT)).isError);
  assert.match((await call(ctx(env, 'projectAdmin', { assignedProjectId: 'p1' }), 'save_report', REPORT)).text, /covers every project/);
  assert.match((await call(admin, 'save_report', { headline: 'x', sections: [] })).text, /was not saved/);
  assert.deepEqual(JSON.parse(JSON.stringify(await room.loadRoomState())), before, 'the schedule is untouched');
});

test('only the newest days are kept', async () => {
  const { state } = await setup();
  const base = Date.UTC(2026, 0, 1, 15);
  for (let i = 0; i < REPORTS_KEPT + 3; i++) {
    await writeReport(state.storage, { date: new Date(base + i * 86400000).toISOString().slice(0, 10), headline: 'h', sections: [], writtenAt: 1, by: 'x' });
  }
  const got = await readReport(state.storage);
  assert.equal(got.dates.length, REPORTS_KEPT);
  assert.equal(got.report.date, got.dates[0]);
  assert.equal(got.dates[got.dates.length - 1], '2026-01-04', 'the three oldest are gone');
});

test('/hub/report: the page gets the newest report or one day; viewers and one-project accounts get none', async () => {
  const { env } = await setup();
  for (const [u, role, pid] of [['ed', 'editor', null], ['vic', 'viewer', null], ['one', 'editor', 'p1']]) {
    await env.USERS_KV.put('user:' + u, JSON.stringify({ username: u, displayName: u, role, assignedProjectId: pid, salt: 's', passwordHash: 'x', createdAt: 1 }));
  }
  await call(ctx(env), 'save_report', REPORT);
  const ask = async (token, date) => worker.fetch(new Request('https://w/hub/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, date }) }), env, { waitUntil() {} });
  const tok = (u, role, pid = null) => signRoomToken('s', { username: u, displayName: u, role, assignedProjectId: pid });
  let r = await ask(await tok('ed', 'editor'));
  assert.equal(r.status, 200);
  let d = await r.json();
  assert.equal(d.report.headline, REPORT.headline);
  assert.equal(d.report.by, 'Karl (via Claude)');
  assert.deepEqual(d.dates, ['2026-12-08']);
  d = await (await ask(await tok('ed', 'editor'), '2026-11-01')).json();
  assert.equal(d.report, null);
  assert.deepEqual(d.dates, ['2026-12-08']);
  assert.deepEqual(await (await ask(await tok('vic', 'viewer'))).json(), { report: null, dates: [] });
  assert.deepEqual(await (await ask(await tok('one', 'editor', 'p1'))).json(), { report: null, dates: [] });
  assert.equal((await ask('nope')).status, 401);
});

// Tests for the assistant built into the app (assistant/): sign-in, the daily
// limit, the tool loop on a scripted stand-in for the Workers AI model,
// change tools only ever previewing until /assistant/confirm, the "via
// Assistant" label, and the read-only test run.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './index.ts';
import { ApsRoom } from './room-do.ts';
import { makeFakeState } from './test-fakes.mjs';
import { signRoomToken } from './room-token.ts';
import { cleanHistory, pickModel } from './assistant/chat.ts';
import { readAnswer } from './assistant/workers-ai.ts';

function makeKv() {
  const store = new Map();
  return {
    _store: store,
    async get(key, opts) { const v = store.get(key); if (v === undefined) return null; return (opts === 'json' || (opts && opts.type === 'json')) ? JSON.parse(v) : v; },
    async put(key, value) { store.set(key, typeof value === 'string' ? value : JSON.stringify(value)); },
    async delete(key) { store.delete(key); },
    async list() { return { keys: [], list_complete: true }; },
  };
}

const COLUMNS = [{ id: 'design', label: 'Design' }, { id: 'cut', label: 'Cut' }, { id: 'deliver', label: 'Deliver' }];
function seed() {
  return { projects: { p1: {
    name: 'APS', jobs: { hl: { id: 'hl', name: 'Highland', archived: false, updatedAt: 1, comments: [], tasks: [{ id: 't1', name: 'Deliver', columnId: 'deliver', start: '2026-12-25', finish: '2026-12-25', notes: '', order: 1 }] } },
    boardCards: { c1: { id: 'c1', jobId: 'hl', phaseId: null, column: 'design', customFields: { customer: 'Bludorn Builders' } } },
    calendarEvents: {}, boardColumns: COLUMNS, fieldOptions: {}, deletedIds: {}, header: {}, activityLog: [], rev: 1,
    fieldRevisions: { boardColumns: 0, fieldOptions: 0, header: 0, workflowItems: 0 },
  } } };
}

// A stand-in for env.AI: answers with the scripted replies in order and
// records what it was sent.
function scriptedAi(replies) {
  const calls = [];
  return { calls, async run(model, input) { calls.push({ model, input: JSON.parse(JSON.stringify(input)) }); const r = replies.shift(); if (r instanceof Error) throw r; return r; } };
}
const toolCall = (name, args) => ({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'c-' + name, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
const say = (text) => ({ choices: [{ message: { role: 'assistant', content: text } }] });

async function setup(ai, extraEnv = {}) {
  const state = makeFakeState([]);
  const usersKv = makeKv();
  for (const [u, role] of [['karl', 'admin'], ['vic', 'viewer']]) {
    await usersKv.put('user:' + u, JSON.stringify({ username: u, displayName: u === 'karl' ? 'Karl Hendrickson' : 'Vic', role, assignedProjectId: null, salt: 's', passwordHash: 'x', createdAt: 1 }));
  }
  const env = Object.assign({ USERS_KV: usersKv, ROOM_TOKEN_SECRET: 'test-secret', AI: ai, HUB_SYNC_TOKEN: 'h'.repeat(40) }, extraEnv);
  const room = new ApsRoom(state, env);
  env.APS_ROOM = { idFromName: () => 'id', get: () => ({ fetch: (input, init) => room.fetch(input instanceof Request ? input : new Request(input, init)) }) };
  assert.equal((await room.fetch(new Request('https://internal/internal/import', { method: 'POST', body: JSON.stringify(seed()) }))).status, 200);
  return { env, room };
}
async function tokenFor(env, username, role) {
  return signRoomToken(env.ROOM_TOKEN_SECRET, { username, displayName: username, role, assignedProjectId: null });
}
function post(env, path, body, headers = {}) {
  return worker.fetch(new Request('https://w' + path, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json', Origin: 'https://app.useteamsync.com' }, headers), body: JSON.stringify(body) }), env, { waitUntil() {} });
}

test('chat: a signed-in person asks, the model looks things up with the tools, the answer comes back', async () => {
  const ai = scriptedAi([toolCall('job_status', { query: 'highland' }), say('Highland delivers Dec 25.')]);
  const { env } = await setup(ai);
  const res = await post(env, '/assistant/chat', { token: await tokenFor(env, 'karl', 'admin'), messages: [{ role: 'user', text: 'Where is Highland at?' }], context: { projectId: 'p1', jobId: 'hl' } });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.reply, 'Highland delivers Dec 25.');
  assert.deepEqual(out.pending, []);
  assert.equal(out.model, 'Free model');
  assert.equal(ai.calls.length, 2);
  const sys = ai.calls[0].input.messages[0].content;
  assert.match(sys, /built into TeamSync/);
  assert.match(sys, /You are talking with Karl Hendrickson \(TeamSync role: admin\)/);
  assert.match(sys, /the job "Highland" open \(jobId hl\)/);
  assert.ok(ai.calls[0].input.tools.some((t) => t.function.name === 'job_status'));
  const toolMsg = ai.calls[1].input.messages.find((m) => m.role === 'tool');
  assert.match(toolMsg.content, /Highland \[Bludorn Builders\]/);
});

test('chat: a change is only previewed; Confirm saves it, labelled via Assistant', async () => {
  const ai = scriptedAi([toolCall('update_task_dates', { projectId: 'p1', jobId: 'hl', taskId: 't1', start: '2027-01-04', finish: '2027-01-04' }), say('I can move the delivery to Jan 4. Press Confirm to save it.')]);
  const { env, room } = await setup(ai);
  const token = await tokenFor(env, 'karl', 'admin');
  const out = await (await post(env, '/assistant/chat', { token, messages: [{ role: 'user', text: 'Push Highland delivery to Jan 4' }] })).json();
  assert.equal(out.pending.length, 1);
  assert.equal(out.pending[0].tool, 'update_task_dates');
  assert.equal(out.pending[0].args.dryRun, false);
  assert.match(out.pending[0].summary, /Dec 25–Dec 25 → Jan 4–Jan 4/);
  let job = (await room.loadRoomState()).projects.p1.jobs.hl;
  assert.equal(job.tasks[0].start, '2026-12-25', 'not saved by the chat');
  const conf = await (await post(env, '/assistant/confirm', { token, action: { tool: 'update_task_dates', args: out.pending[0].args } })).json();
  assert.equal(conf.ok, true, conf.text);
  job = (await room.loadRoomState()).projects.p1.jobs.hl;
  assert.equal(job.tasks[0].start, '2027-01-04');
  const log = (await room.loadRoomState()).projects.p1.activityLog;
  assert.match(JSON.stringify(log), /via Assistant/);
});

test('confirm: refuses read tools and junk; a viewer cannot save through it', async () => {
  const { env } = await setup(scriptedAi([]));
  const karl = await tokenFor(env, 'karl', 'admin');
  assert.equal((await post(env, '/assistant/confirm', { token: karl, action: { tool: 'get_job', args: {} } })).status, 400);
  assert.equal((await post(env, '/assistant/confirm', { token: karl, action: { tool: 'update_task_dates', args: [1] } })).status, 400);
  assert.equal((await post(env, '/assistant/confirm', { token: 'nope', action: { tool: 'update_task_dates', args: {} } })).status, 401);
  const vic = await tokenFor(env, 'vic', 'viewer');
  const r = await (await post(env, '/assistant/confirm', { token: vic, action: { tool: 'update_task_dates', args: { projectId: 'p1', jobId: 'hl', taskId: 't1', start: '2027-01-04', finish: '2027-01-04' } } })).json();
  assert.equal(r.ok, false);
});

test('chat: sign-in required, a question required, daily limit kept, model errors explained', async () => {
  const ai = scriptedAi([say('one'), new Error('3036: You have used up your daily free allocation of 10,000 neurons')]);
  const { env } = await setup(ai, { ASSISTANT_DAILY_LIMIT: '2' });
  const token = await tokenFor(env, 'karl', 'admin');
  assert.equal((await post(env, '/assistant/chat', { token: 'bad', messages: [{ role: 'user', text: 'hi' }] })).status, 401);
  assert.equal((await post(env, '/assistant/chat', { token, messages: [] })).status, 400);
  let out = await (await post(env, '/assistant/chat', { token, messages: [{ role: 'user', text: 'hi' }] })).json();
  assert.equal(out.reply, 'one');
  assert.equal(out.left, 1);
  out = await (await post(env, '/assistant/chat', { token, messages: [{ role: 'user', text: 'hi' }] })).json();
  assert.match(out.reply, /used up for today/);
  out = await (await post(env, '/assistant/chat', { token, messages: [{ role: 'user', text: 'hi' }] })).json();
  assert.match(out.reply, /used today's questions/);
  assert.equal(ai.calls.length, 2, 'the third question never reached the model');
});

test('model choice: Claude once a key is set, otherwise the free model; none means not set up', async () => {
  assert.equal(pickModel({ AI: {} }).label, 'Free model');
  assert.equal(pickModel({ AI: {}, ANTHROPIC_API_KEY: 'k' }).label, 'Claude');
  assert.equal(pickModel({ AI: {}, ANTHROPIC_API_KEY: 'k', ASSISTANT_PROVIDER: 'workers-ai' }).label, 'Free model');
  assert.equal(pickModel({}), null);
  assert.equal(pickModel({ AI: {}, ASSISTANT_MODEL: '@cf/x/y' }).id, '@cf/x/y');
  assert.equal(pickModel({ AI: {} }).id, '@cf/qwen/qwen3.8-27b');
});

test('history is cleaned: trimmed, starts with a question, ends with one', () => {
  assert.equal(cleanHistory([]), null);
  assert.equal(cleanHistory([{ role: 'user', text: 'a' }, { role: 'assistant', text: 'b' }]), null);
  const h = cleanHistory([{ role: 'assistant', text: 'hello' }, { role: 'user', text: 'x'.repeat(5000) }, { role: 'system', text: 'sneaky' }]);
  assert.equal(h.length, 2);
  assert.equal(h[0].text.length, 4000);
  assert.equal(h[1].role, 'user', 'an unknown role is treated as the person, never as instructions');
});

test('both answer shapes from Workers AI models are read', () => {
  const a = readAnswer(toolCall('get_job', { jobId: 'x' }), 0);
  assert.equal(a.calls[0].name, 'get_job');
  assert.deepEqual(a.calls[0].args, { jobId: 'x' });
  const b = readAnswer({ response: 'hi', tool_calls: [{ name: 'list_projects', arguments: {} }] }, 1);
  assert.equal(b.text, 'hi');
  assert.equal(b.calls[0].name, 'list_projects');
});

test('probe: the hub key only; read tools only (a change tool is refused)', async () => {
  const ai = scriptedAi([toolCall('update_task_dates', { projectId: 'p1', jobId: 'hl', taskId: 't1', start: '2027-01-04', finish: '2027-01-04' }), say('done')]);
  const { env, room } = await setup(ai);
  assert.equal((await post(env, '/assistant/probe', { question: 'x' }, { Authorization: 'Bearer wrong' })).status, 401);
  const r = await (await post(env, '/assistant/probe', { question: 'move it' }, { Authorization: 'Bearer ' + 'h'.repeat(40) })).json();
  assert.equal(r.reply, 'done');
  assert.deepEqual(r.trace, ['update_task_dates: not allowed']);
  assert.ok(!ai.calls[0].input.tools.some((t) => t.function.name === 'update_task_dates'));
  assert.equal((await room.loadRoomState()).projects.p1.jobs.hl.tasks[0].start, '2026-12-25');
});

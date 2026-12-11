// Giving a stage's checklist to one person (stage-assign.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignStage, stageRows } from './stage-assign.ts';

const project = () => ({
  fieldRevisions: { boardColumns: 4 },
  boardColumns: [
    { id: 'd', label: 'Design', defaultChecklist: [{ id: 'a', text: 'Panel review' }, { id: 'b', text: 'Released' }] },
    { id: 'c', label: 'Cut', defaultChecklist: [{ id: 'x', text: 'Lumber on hand' }], autoAssignChecklist: true, checklistAssigneeOverride: 'dwight' },
  ],
  boardCards: {
    k1: { id: 'k1', jobId: 'j1', column: 'd', updatedAt: 10, checklists: { d: [{ id: 'a', text: 'Panel review', done: true, assignee: '' }, { id: 'own', text: 'Ask Brett', done: false, assignee: ['reid'] }] } },
    k2: { id: 'k2', jobId: 'j2', column: 'd', updatedAt: 10 },
    k3: { id: 'k3', jobId: 'j3', column: 'c', updatedAt: 10 },
  },
});

test('stageRows says who each stage goes to and how many open items nobody has', () => {
  const rows = stageRows(project());
  assert.deepEqual(rows.map((r) => [r.stage, r.assignsTo, r.cardsHere, r.openUnassigned]), [['Design', '', 2, 3], ['Cut', 'dwight', 1, 1]]);
});

test('assignStage turns the stage on for the person and hands over only open items nobody took', () => {
  const plan = assignStage(project(), 'p1', 'design', 'karl', 100);
  assert.deepEqual([plan.stage, plan.items, plan.cards], ['Design', 3, 2]);
  assert.deepEqual(plan.messages.map((m) => m.type), ['setBoardColumns', 'upsertCard', 'upsertCard', 'logActivity']);
  assert.equal(plan.messages[0].baseFieldRevision, 4);
  const col = plan.messages[0].value[0];
  assert.deepEqual([col.autoAssignChecklist, col.checklistAssigneeOverride], [true, 'karl']);
  const k1 = plan.messages[1].card;
  assert.deepEqual(k1.checklists.d.map((i) => [i.id, i.assignee]), [['a', ''], ['own', ['reid']], ['b', 'karl']]);   // ticked and taken items stay
  assert.equal(k1.updatedAt, 100);
  assert.deepEqual(plan.messages[2].card.checklists.d.map((i) => i.assignee), ['karl', 'karl']);
  // already set and nothing open: nothing to write
  const p = project(); p.boardCards.k3.checklists = { c: [{ id: 'x', text: 'Lumber on hand', done: false, assignee: 'dwight' }] };
  assert.deepEqual(assignStage(p, 'p1', 'Cut', 'dwight', 100).messages, []);
  assert.ok(assignStage(project(), 'p1', 'Nope', 'karl', 100).error);
});

// Cut progress from the saws (saw.ts): what a saw may send, which job folder
// it lands on, and how it reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanSawSync, attachCuts, cutLines, handleSawSync, toCut, cutOfJob, pctOf } from './saw.ts';
import { hubJobLines } from './hub.ts';

const TOKEN = 's'.repeat(40);
const job = (over = {}) => Object.assign({ job: 'HL32IntNB', batch: 'Batch_2026_11_16', pieces: 3045, cut: 943, panels: 250, panelsDone: 71, first: '2026-11-17T11:28:26.3234595-06:00', last: '2026-11-18T07:30:09.7607711-06:00', savedAt: '2026-11-18T07:31:00' }, over);
const folder = (files) => ({ id: 'f1', po: '2640', name: 'Howard Lake', customer: 'X', year: 2026, folder: 'APS2640', building: '', design: files.map((file) => ({ file, floor: '2', part: 'Int NB', date: '2026-11-10' })), stacking: [], built: [], deliveries: [], bunkOrganizer: [], vertex: [] });

test('cleanSawSync keeps counts and times, drops junk', () => {
  const c = cleanSawSync({ saw: 'Saw 2', jobs: [job(), job({ job: '', pieces: 5 }), job({ job: 'Empty', pieces: 0 }), job({ job: 'Over', pieces: 10, cut: 99, panels: 2, panelsDone: 9, last: 'yesterday' }), 'x'] });
  assert.equal(c.saw, 'Saw 2');
  assert.equal(c.jobs.length, 2);
  assert.deepEqual(c.jobs[0], { job: 'HL32IntNB', batch: 'Batch_2026_11_16', pieces: 3045, cut: 943, panels: 250, panelsDone: 71, first: '2026-11-17T11:28', last: '2026-11-18T07:30', savedAt: '2026-11-18T07:31' });
  assert.deepEqual([c.jobs[1].cut, c.jobs[1].panelsDone, c.jobs[1].last], [10, 2, '']);
  assert.ok(cleanSawSync({ saw: '<b>', jobs: [] }).error);
  assert.ok(cleanSawSync({ saw: 'Saw 1' }).error);
});

test('a saw job lands on the folder with the design file of that name; the newest batch of a saw wins', () => {
  const jobs = [folder(['HL32IntNB.ehx', 'HL32ExtN.ehx']), Object.assign(folder(['Other.ehx']), { id: 'f2' })];
  const saw2 = cleanSawSync({ saw: 'Saw 2', jobs: [job({ batch: 'old', cut: 10, last: '2026-11-10T09:00' }), job(), job({ job: 'hl32extn', pieces: 100, cut: 100, panels: 9, panelsDone: 9, last: '2026-11-19T14:05' })] }).jobs;
  const saw1 = cleanSawSync({ saw: 'Saw 1', jobs: [job({ job: 'Nobody', pieces: 5, cut: 0 }), job({ pieces: 50, cut: 0, panels: 4, panelsDone: 0, first: '', last: '' })] }).jobs;
  attachCuts(jobs, [{ saw: 'Saw 2', receivedAt: 1, jobs: saw2 }, { saw: 'Saw 1', receivedAt: 1, jobs: saw1 }]);
  assert.equal(jobs[1].cut, undefined);
  assert.deepEqual(jobs[0].cut.map((c) => c.saw + ' ' + c.job + ' ' + c.cut), ['Saw 2 HL32IntNB 943', 'Saw 1 HL32IntNB 0', 'Saw 2 hl32extn 100']);
  const lines = cutLines(jobs[0].cut);
  assert.deepEqual(lines, [
    '  - Cut on Saw 2, hl32extn: all 100 pieces cut, finished Nov 19 2:05 PM',
    '  - Cut on Saw 1, HL32IntNB: loaded, nothing cut yet (50 pieces)',
    '  - Cut on Saw 2, HL32IntNB: 943 of 3,045 pieces (30%), 71 of 250 panels fully cut, last cut Nov 18 7:30 AM',
  ]);
  assert.ok(hubJobLines(jobs[0]).includes(lines[2]));
  // a file downloaded twice ("name (1)") is still that file
  const twice = [folder(['Howard_Lake3Ext.ehx'])];
  attachCuts(twice, [{ saw: 'Saw 1', receivedAt: 1, jobs: cleanSawSync({ saw: 'Saw 1', jobs: [job({ job: 'Howard_Lake3Ext (1)' })] }).jobs }]);
  assert.equal(twice[0].cut.length, 1);
  // the same file cut on both saws adds up (the saws never cut the same pieces)
  const both = [{ saw: 'Saw 1', ...job({ pieces: 1376, cut: 426 }) }, { saw: 'Saw 2', ...job({ pieces: 1376, cut: 76 }) }];
  assert.equal(cutLines(both)[2], '  - Cut on both saws together, HL32IntNB: 502 of 1,376 pieces (36%)');
  assert.ok(!hubJobLines(jobs[1]).some((l) => /Cut on/.test(l)));
});

test('pieces that never go on the saw are left out of the percentage', () => {
  // HL32Ext as Saw 1 had it when the floor was finished: 1,218 cut of 2,218 pieces, the rest precut studs, sheets and a few blocks
  const open = [{ t: 'Stud', l: 92.625, n: 544 }, { t: 'Sheet', l: 96, n: 244 }, { t: 'King', l: 92.625, n: 122 }, { t: 'Bottom Cripple', l: 0.75, n: 48 }, { t: 'Block', l: 14.5, n: 32 }, { t: 'Jack', l: 92.625, n: 8 }, { t: 'x'.repeat(99), l: 'no', n: 2 }, { t: '', n: 5 }];
  const sent = cleanSawSync({ saw: 'Saw 1', jobs: [job({ job: 'HL32Ext', pieces: 2218, cut: 1218, panels: 0, panelsDone: 0, batches: 2, open })] }).jobs;
  assert.equal(sent[0].open.length, 7);
  assert.equal(toCut(sent[0]), 1218 + 32 + 2);
  assert.equal(toCut(job()), 3045);   // an older reader sends no list: all pieces
  const jobs = [folder(['HL32Ext.ehx', 'HL32IntNB.ehx'])];
  attachCuts(jobs, [{ saw: 'Saw 1', receivedAt: 1, jobs: sent }, { saw: 'Saw 2', receivedAt: 1, jobs: cleanSawSync({ saw: 'Saw 2', jobs: [job({ pieces: 3084, cut: 0, first: '', last: '', open: [{ t: 'Stud', l: 92.625, n: 1371 }, { t: 'Top Plate', l: 120, n: 1713 }] })] }).jobs }]);
  assert.deepEqual([jobs[0].cut[0].toCut, jobs[0].cut[0].pct, jobs[0].cut[0].open], [1252, 97, undefined]);
  assert.deepEqual(cutLines(jobs[0].cut), [
    '  - Cut on Saw 1, HL32Ext: 1,218 of 1,252 pieces to cut (97%), last cut Nov 18 7:30 AM',
    '  - Cut on Saw 2, HL32IntNB: loaded, nothing cut yet (1,713 pieces to cut)',
  ]);
  assert.deepEqual(cutOfJob(jobs[0].cut), { cut: 1218, toCut: 2965, pct: 41, last: '2026-11-18T07:30' });
  assert.equal(cutOfJob(undefined), null);
  assert.deepEqual([pctOf(1251, 1252), pctOf(1252, 1252), pctOf(0, 0)], [99, 100, 0]);
});

test('/hub/saw takes only the saw token', async () => {
  const put = [];
  const env = { SAW_SYNC_TOKEN: TOKEN, HUB_SYNC_TOKEN: 'h'.repeat(40), APS_ROOM: { idFromName: (n) => n, get: () => ({ fetch: async (url, init) => { put.push(JSON.parse(init.body)); return new Response('{}'); } }) } };
  const call = (token, body) => handleSawSync(new Request('https://x/hub/saw', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(body) }), env);
  assert.equal((await call('h'.repeat(40), { saw: 'Saw 2', jobs: [job()] })).status, 401);
  assert.equal((await call('', { saw: 'Saw 2', jobs: [job()] })).status, 401);
  assert.equal(put.length, 0);
  assert.equal((await call(TOKEN, { saw: 'Saw 2', jobs: 'x' })).status, 400);
  const ok = await call(TOKEN, { saw: 'Saw 2', jobs: [job()] });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true, jobs: 1 });
  assert.equal(put[0].saw, 'Saw 2');
  assert.equal((await handleSawSync(new Request('https://x/hub/saw', { method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN }, body: '{}' }), { APS_ROOM: env.APS_ROOM })).status, 503);
});

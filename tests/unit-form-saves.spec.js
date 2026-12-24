const { test, expect } = require('@playwright/test');
const { APP_URL, WORKER_ORIGIN, seedSession } = require('./helpers');

// What the job form and the card window send, and what they leave alone.
// Each test runs against a small stand-in for the server that records every
// message, acknowledges it, and can push a teammate's change (delta).

const COLS = ['Design', 'Cut', 'Panel', 'Deliver'].map((label) => ({ id: label.toLowerCase(), label, color: '#0c66e4', defaultChecklist: [] }));
const FIELDS = { pm: 'bob', foreman: 'gone.user', members: ['bob', 'gone.user', 'testadmin'], customer: 'Old Customer', poNumber: '2655', location: 'Plain', bidHours: '1 / 2 / 3', madeByClaude: 'keep me' };
const ROSTER = [
  { username: 'bob', displayName: 'Bob', isLead: true },
  { username: 'amy', displayName: 'Amy', isLead: true },
  { username: 'joe', displayName: 'Joe', isLead: false },
];

function tasks(prefix) {
  return COLS.map((c, i) => ({ id: prefix + '-t' + i, name: c.label, columnId: c.id, start: '2031-0' + (i + 1) + '-03', finish: '2031-0' + (i + 1) + '-07', notes: 'note ' + i, color: c.color, order: i }));
}
function project() {
  const job = (id, order, extra) => Object.assign({ id, name: 'Job ' + id, color: '#1e88e5', archived: false, order, comments: [], notes: '', tasks: tasks(id) }, extra);
  const card = (id, jobId, phaseId, title, fields) => ({
    id, title, jobId, phaseId, column: 'design', color: '#1e88e5', description: '', due: '2031-06-01', customFields: fields, checklists: {},
    attachments: [{ id: 1, name: 'old.pdf', size: 10, key: 'attachments/old.pdf' }], columnEnteredAt: 1900000000000,
    manualColumn: 'design', manualColumnUntil: Date.now() + 20 * 3600 * 1000,
  });
  return {
    name: 'P1',
    jobs: {
      a: job('a', 0), b: job('b', 1),
      ph: job('ph', 2, { tasks: [], phases: [
        { id: 'p1', name: 'North', order: 0, tasks: tasks('p1'), isDefault: false },
        { id: 'p2', name: 'South', order: 1, tasks: tasks('p2'), isDefault: false },
      ] }),
    },
    boardCards: {
      ca: card('ca', 'a', null, 'Job a', FIELDS), cb: card('cb', 'b', null, 'Job b', FIELDS),
      c1: card('c1', 'ph', 'p1', 'Job ph — North', FIELDS), c2: card('c2', 'ph', 'p2', 'Job ph — South', {}),
    },
    calendarEvents: {}, boardColumns: COLS, workflowItems: [], fieldOptions: { customer: ['Customer A'], jobType: ['New Home'] },
    header: { title: 'P1', subtitle: '', theme: '#3949ab' }, deletedIds: {}, activityLog: [],
    fieldRevisions: { boardColumns: 1, fieldOptions: 1, header: 1, workflowItems: 1 },
  };
}

// roster: 'ok' | 'fail' | 'hang' — change srv.roster at any time.
// how: a teammate's change reaches the page as a delta, or in the full
// snapshot that follows a dropped connection (or a restored backup).
async function open(page, { role = 'admin', roster = 'ok', how = 'delta' } = {}) {
  const srv = { project: project(), sent: [], roster, rosterCalls: 0, uploads: [], deletedFiles: [] };
  await seedSession(page, { role });
  await page.route(WORKER_ORIGIN + '/users/roster', async (route) => {
    srv.rosterCalls++;
    if (srv.roster === 'hang') return;
    if (srv.roster === 'fail') return route.abort();
    await route.fulfill({ json: { users: ROSTER } });
  });
  // An upload waits until the test lets it finish.
  await page.route(WORKER_ORIGIN + '/attachments/upload*', (route) => {
    const name = new URL(route.request().url()).searchParams.get('name');
    srv.uploads.push({ name, finish: () => route.fulfill({ json: { key: 'attachments/' + name, name } }) });
  });
  await page.route(WORKER_ORIGIN + '/attachments/delete', (route) => {
    srv.deletedFiles.push(route.request().postDataJSON().key);
    return route.fulfill({ json: {} });
  });
  await page.routeWebSocket(/\/room\?/, (ws) => {
    srv.ws = ws;
    ws.send(JSON.stringify({ type: 'snapshot', projects: { p1: srv.project } }));
    ws.onMessage((raw) => {
      if (raw === 'ping') { ws.send('pong'); return; }
      const m = JSON.parse(raw);
      if (m.type !== 'presence') srv.sent.push(m);
      if (m.msgId) ws.send(JSON.stringify({ type: 'ack', msgId: m.msgId }));
    });
  });
  srv.message = (d) => {
    ['jobs', 'boardCards'].forEach((kind) => { Object.assign(srv.project[kind], d[kind]); ((d.removedIds || {})[kind] || []).forEach((id) => delete srv.project[kind][id]); });
    Object.assign(srv.project.deletedIds, d.deletedIds);
    return how === 'delta' ? { type: 'delta', projects: { p1: d } } : { type: 'snapshot', projects: { p1: srv.project } };
  };
  srv.receive = async (d) => {
    const msg = srv.message(d);
    if (how === 'delta') { srv.ws.send(JSON.stringify(msg)); return; }
    await srv.ws.close();
    await page.waitForFunction(() => roomSocket.readyState !== 1);
    await page.evaluate(() => roomSocket.reconnect());
  };
  await page.goto(APP_URL);
  await page.waitForFunction(() => activeProjectId === 'p1' && jobs.length === 3 && roomSocket && roomSocket.readyState === 1);
  await page.waitForTimeout(900); // the first load's own normalizing pushes
  await page.evaluate(() => flushPendingRoomPush());
  await page.waitForTimeout(150);
  srv.sent.length = 0;
  return srv;
}

function bothWays(name, run) {
  test(name, ({ page }) => run({ page, how: 'delta' }));
  test(name + ' (in a snapshot after a reconnect)', ({ page }) => run({ page, how: 'snapshot' }));
}

// Everything sent since the last look, as items by kind.
async function sentItems(page, srv) {
  await page.evaluate(() => flushPendingRoomPush());
  await page.waitForTimeout(150);
  const out = { jobs: [], boardCards: [], log: [], types: srv.sent.map((m) => m.type) };
  srv.sent.forEach((m) => {
    (m.jobs || []).forEach((j) => out.jobs.push(j.id));
    (m.boardCards || []).forEach((c) => out.boardCards.push(c.id));
    if (m.type === 'logActivity') out.log.push(m.what);
  });
  return out;
}
const job = (page, id) => page.evaluate((i) => JSON.parse(JSON.stringify(jobs.find((j) => j.id === i) || null)), id);
const card = (page, id) => page.evaluate((i) => JSON.parse(JSON.stringify(boardCards.find((c) => c.id === i) || null)), id);
const strip = (o) => { const c = JSON.parse(JSON.stringify(o)); delete c.updatedAt; return c; };
const row = (page, i) => page.locator('#taskRows .task-fixed-row[data-index="' + i + '"]');
const setHidden = (loc, value) => loc.evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, value);
const tick = (page, grid, who, on) => page.locator(grid + ' input[data-field="members"][value="' + who + '"]').evaluate((el, v) => { el.checked = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, on);

for (const role of ['admin', 'editor', 'commenter', 'viewer']) {
  test('opening and closing a job or a card sends nothing and changes nothing (' + role + ')', async ({ page }) => {
    const srv = await open(page, { role });
    const before = { a: await job(page, 'a'), ph: await job(page, 'ph'), ca: await card(page, 'ca'), c1: await card(page, 'c1'), c2: await card(page, 'c2') };
    await page.evaluate(() => { editJob('a'); });
    await expect(page.locator('#formArea')).toHaveClass(/open/);
    await page.locator('#newJobCommentText').evaluate((el) => el.focus());
    await page.evaluate(() => {
      flushPendingSync();            // the page being hidden with the form open
      editJob('ph'); selectJobPhase('p2'); selectJobPhase('p1');
      cancelEdit();
      openEditCard('ca'); closeCardModal();
      openEditCard('c1'); openManageFields(); closeManageFields(); closeCardModal();
    });
    await page.waitForTimeout(700);
    expect(srv.sent).toEqual([]);
    expect({ a: await job(page, 'a'), ph: await job(page, 'ph'), ca: await card(page, 'ca'), c1: await card(page, 'c1'), c2: await card(page, 'c2') }).toEqual(before);
  });
}

bothWays('renaming a job writes only the name: a teammate\'s dates, colour, due date, P.O. and members stay', async ({ page, how }) => {
  const srv = await open(page, { how });
  await page.evaluate(() => editJob('a'));
  await page.locator('#f_job').focus();       // busy: the form isn't redrawn by what comes in
  const mate = await job(page, 'a');
  mate.color = '#43a047'; mate.tasks[2].start = '2031-08-04'; mate.tasks[2].finish = '2031-08-08';
  const mateCard = await card(page, 'ca');
  mateCard.due = '2031-12-01';
  mateCard.customFields = Object.assign({}, mateCard.customFields, { poNumber: '9999', members: ['bob', 'joe'] });
  mateCard.attachments = mateCard.attachments.concat([{ id: 2, name: 'mate.pdf', size: 5, key: 'attachments/mate.pdf' }]);
  await srv.receive({ jobs: { a: mate }, boardCards: { ca: mateCard } });
  await page.waitForFunction(() => jobs.find((j) => j.id === 'a').color === '#43a047');

  await page.locator('#f_job').fill('Renamed');
  await page.evaluate(() => cancelEdit());

  expect(strip(await job(page, 'a'))).toEqual(strip(Object.assign({}, mate, { name: 'Renamed' })));
  const after = await card(page, 'ca');
  expect(after.due).toBe('2031-12-01');
  expect(after.customFields).toEqual(mateCard.customFields);
  expect(after.attachments).toEqual(mateCard.attachments);
  expect(after.manualColumn).toBe('design');  // only a date change lets go of a manual placement
  expect((await sentItems(page, srv)).log).toEqual(['updated job "Renamed"']);
});

bothWays('changing one task\'s dates leaves a teammate\'s change to another task of the job, and only then clears the manual placement', async ({ page, how }) => {
  const srv = await open(page, { how });
  await page.evaluate(() => editJob('a'));
  await page.locator('#jmCustomFieldsGrid [data-field="location"]').focus();
  const mate = await job(page, 'a');
  mate.tasks[2].start = '2031-08-04'; mate.tasks[2].finish = '2031-08-08'; mate.tasks[2].notes = 'from a teammate';
  await srv.receive({ jobs: { a: mate } });
  await page.waitForFunction(() => jobs.find((j) => j.id === 'a').tasks[2].start === '2031-08-04');
  await setHidden(row(page, 0).locator('.task-fixed-finish'), '2031-01-20');
  await page.evaluate(() => flushAutoSaveJobForm());
  const after = await job(page, 'a');
  mate.tasks[0].finish = '2031-01-20';
  expect(after.tasks).toEqual(mate.tasks);
  expect((await card(page, 'ca')).manualColumn).toBeNull();
});

test('the team list failing or still loading never costs a job its PM, Foreman, Members or unknown fields', async ({ page }) => {
  for (const roster of ['fail', 'hang']) {
    const srv = await open(page, { roster });
    await page.evaluate(() => editJob('a'));
    await page.locator('#jmCustomFieldsGrid [data-field="location"]').fill('New place');
    await page.evaluate(() => { cancelEdit(); openEditCard('cb'); });
    await page.locator('#customFieldsGrid [data-field="location"]').fill('Other place');
    await page.evaluate(() => closeCardModal());
    expect((await card(page, 'ca')).customFields).toEqual(Object.assign({}, FIELDS, { location: 'New place' }));
    expect((await card(page, 'cb')).customFields).toEqual(Object.assign({}, FIELDS, { location: 'Other place' }));
    expect(srv.rosterCalls).toBe(1);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
});

test('a value no longer in the choice list, or a removed account, stays selected and saved', async ({ page }) => {
  await open(page);
  await page.evaluate(() => editJob('a'));
  await expect(page.locator('#jmCustomFieldsGrid [data-field="customer"]')).toHaveValue('Old Customer');
  await expect(page.locator('#jmTeamFieldsGrid [data-field="foreman"]')).toHaveValue('gone.user');
  await expect(page.locator('#jmTeamFieldsGrid input[value="gone.user"]')).toBeChecked();
  await page.locator('#jmTeamFieldsGrid [data-field="pm"]').selectOption('amy');
  await page.evaluate(() => flushAutoSaveJobForm());
  expect((await card(page, 'ca')).customFields).toEqual(Object.assign({}, FIELDS, { pm: 'amy' }));
});

test('clearing a field on purpose saves it blank: text, dropdown, all members, due date, a task\'s dates', async ({ page }) => {
  await open(page);
  await page.evaluate(() => editJob('a'));
  await page.locator('#jmCustomFieldsGrid [data-field="poNumber"]').fill('');
  await page.locator('#jmTeamFieldsGrid [data-field="pm"]').selectOption('');
  await page.evaluate(() => msSetAll('jmMsDropdown_members_options', false));
  await page.locator('#f_due').fill('');
  await setHidden(row(page, 1).locator('.task-fixed-start'), '');
  await page.evaluate(() => flushAutoSaveJobForm());
  await expect(page.locator('#taskRowsWarning')).toContainText('Cut');
  expect((await job(page, 'a')).tasks[1].start).toBe('2031-02-03'); // half a pair isn't saved
  await setHidden(row(page, 1).locator('.task-fixed-finish'), '');
  await page.evaluate(() => flushAutoSaveJobForm());
  await expect(page.locator('#taskRowsWarning')).toBeHidden();
  const after = await card(page, 'ca');
  expect(after.customFields).toEqual(Object.assign({}, FIELDS, { poNumber: '', pm: '', members: [] }));
  expect(after.due).toBe('');
  const t = (await job(page, 'a')).tasks;
  expect([t[1].start, t[1].finish, t[1].notes]).toEqual(['', '', 'note 1']);
  expect(t[0].start).toBe('2031-01-03');
});

bothWays('ticking a member adds that person only: one a teammate just added stays', async ({ page, how }) => {
  const srv = await open(page, { how });
  await page.evaluate(() => openEditCard('ca'));
  const mateCard = await card(page, 'ca');
  mateCard.customFields = Object.assign({}, mateCard.customFields, { members: ['bob', 'gone.user', 'testadmin', 'joe'] });
  await srv.receive({ boardCards: { ca: mateCard } });
  await page.waitForFunction(() => boardCards.find((c) => c.id === 'ca').customFields.members.length === 4);
  await tick(page, '#teamFieldsGrid', 'amy', true);
  await tick(page, '#teamFieldsGrid', 'bob', false);
  await page.evaluate(() => closeCardModal());
  expect((await card(page, 'ca')).customFields).toEqual(Object.assign({}, FIELDS, { members: ['gone.user', 'testadmin', 'joe', 'amy'] }));
});

bothWays('card window: changing the due date leaves a teammate\'s newer name, fields and attachments', async ({ page, how }) => {
  const srv = await open(page, { how });
  await page.evaluate(() => openEditCard('ca'));
  const mate = await job(page, 'a'); mate.name = 'Teammate name';
  const mateCard = await card(page, 'ca');
  mateCard.title = 'Teammate name';
  mateCard.customFields = Object.assign({}, mateCard.customFields, { poNumber: '9999' });
  mateCard.attachments = [];
  await srv.receive({ jobs: { a: mate }, boardCards: { ca: mateCard } });
  await page.waitForFunction(() => jobs.find((j) => j.id === 'a').name === 'Teammate name');
  await page.locator('#c_due').fill('2031-09-09');
  await page.evaluate(() => closeCardModal());
  expect((await job(page, 'a')).name).toBe('Teammate name');
  expect(strip(await card(page, 'ca'))).toEqual(strip(Object.assign({}, mateCard, { due: '2031-09-09' })));
});

test('a job with phases: the due date goes to the phase shown, custom fields to the first phase\'s card, dates to that phase', async ({ page }) => {
  await open(page);
  const before = { c1: await card(page, 'c1'), c2: await card(page, 'c2'), ph: await job(page, 'ph') };
  await page.evaluate(() => editJob('ph', 'p2'));
  await page.locator('#f_due').fill('2031-10-10');
  await page.locator('#jmCustomFieldsGrid [data-field="poNumber"]').fill('777');
  await setHidden(row(page, 3).locator('.task-fixed-finish'), '2031-04-25');
  // Straight to the other phase, with the save still waiting.
  await page.evaluate(() => editJob('ph', 'p1'));
  await expect(page.locator('#f_due')).toHaveValue('2031-06-01');
  await page.evaluate(() => cancelEdit());
  const c1 = await card(page, 'c1'), c2 = await card(page, 'c2'), ph = await job(page, 'ph');
  expect(c1.due).toBe(before.c1.due);
  expect(c1.customFields).toEqual(Object.assign({}, FIELDS, { poNumber: '777' }));
  expect(c1.manualColumn).toBe('design');
  expect(c2.due).toBe('2031-10-10');
  expect(c2.customFields).toEqual({});
  expect(c2.manualColumn).toBeNull();
  before.ph.phases[1].tasks[3].finish = '2031-04-25';
  expect(ph.phases).toEqual(before.ph.phases);
});

test('hiding or closing the page mid-typing saves what was typed, and nothing else', async ({ page }) => {
  const srv = await open(page, { roster: 'hang' });
  await page.evaluate(() => editJob('a'));
  await page.locator('#jmCustomFieldsGrid [data-field="location"]').fill('Half typed');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  const sent = await sentItems(page, srv);
  expect(sent.jobs).toEqual([]);
  expect(sent.boardCards).toEqual(['ca']);
  expect((await card(page, 'ca')).customFields).toEqual(Object.assign({}, FIELDS, { location: 'Half typed' }));
});

bothWays('a remote update while a change is waiting to be saved: the form shows both and both are kept', async ({ page, how }) => {
  const srv = await open(page, { how });
  await page.evaluate(() => { editJob('a'); document.activeElement.blur(); });
  const mate = await job(page, 'a');
  mate.name = 'Teammate name'; mate.tasks[1].finish = '2031-02-20';
  const mateCard = await card(page, 'ca');
  mateCard.title = 'Teammate name';
  mateCard.customFields = Object.assign({}, mateCard.customFields, { poNumber: '9999' });
  await page.evaluate((msg) => {
    const loc = document.querySelector('#jmCustomFieldsGrid [data-field="location"]');
    loc.value = 'Mine'; loc.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#colorPresets .color-preset:nth-child(3)').click();
    handleRoomMessage(msg);
  }, srv.message({ jobs: { a: mate }, boardCards: { ca: mateCard } }));
  const colour = await page.locator('#f_color').inputValue();
  expect(colour).not.toBe('#1e88e5');
  await expect(page.locator('#f_job')).toHaveValue('Teammate name');
  await expect(page.locator('#jmCustomFieldsGrid [data-field="poNumber"]')).toHaveValue('9999');
  await expect(page.locator('#jmCustomFieldsGrid [data-field="location"]')).toHaveValue('Mine');
  await page.evaluate(() => cancelEdit());
  const a = await job(page, 'a');
  expect([a.name, a.color, a.tasks[1].finish]).toEqual(['Teammate name', colour, '2031-02-20']);
  expect((await card(page, 'ca')).customFields).toEqual(Object.assign({}, FIELDS, { poNumber: '9999', location: 'Mine' }));
});

bothWays('refreshJobFormIfOpen: a teammate\'s new name and colour show in the open form', async ({ page, how }) => {
  const srv = await open(page, { how });
  await page.evaluate(() => { editJob('a'); document.activeElement.blur(); });
  const mate = await job(page, 'a'); mate.name = 'New name'; mate.color = '#43a047';
  await srv.receive({ jobs: { a: mate } });
  await expect(page.locator('#f_job')).toHaveValue('New name');
  await expect(page.locator('#f_color')).toHaveValue('#43a047');
  await expect(page.locator('#jobColorToggleSwatch')).toHaveCSS('background-color', 'rgb(67, 160, 71)');
});

bothWays('a job deleted by someone else while open is not brought back by the next save', async ({ page, how }) => {
  const srv = await open(page, { how });
  await page.evaluate(() => editJob('a'));
  await page.locator('#f_job').fill('Still typing');   // focused, so the form isn't refreshed
  await srv.receive({ removedIds: { jobs: ['a'], boardCards: ['ca'] }, deletedIds: { a: Date.now(), ca: Date.now() } });
  await page.waitForFunction(() => !jobs.some((j) => j.id === 'a'));
  // Reconnecting took longer than the autosave: type again.
  if (how === 'snapshot') await page.locator('#f_job').fill('Typing on');
  await page.evaluate(() => flushAutoSaveJobForm());
  expect(await page.evaluate(() => jobs.map((j) => j.name))).toEqual(['Job b', 'Job ph']);
  await expect(page.locator('#formArea')).not.toHaveClass(/open/);
  await expect(page.locator('#toastContainer')).toContainText('no longer available');
});

test('a new job keeps everything filled in before its name', async ({ page }) => {
  const srv = await open(page);
  await page.evaluate(() => addNewJob());
  await page.locator('#f_due').fill('2031-11-11');
  await page.locator('#jmCustomFieldsGrid [data-field="poNumber"]').fill('2700');
  await tick(page, '#jmTeamFieldsGrid', 'joe', true);
  await setHidden(row(page, 0).locator('.task-fixed-start'), '2031-05-05');
  await page.setInputFiles('#jm_attachment_input', [{ name: 'early.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') }, { name: 'late.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') }]);
  await expect.poll(() => srv.uploads.length).toBe(2);
  await srv.uploads.find((u) => u.name === 'early.pdf').finish();
  await expect(page.locator('#jmAttachmentItems')).toContainText('early.pdf');
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => jobs.length)).toBe(3);  // no name, no job
  await page.locator('#f_job').fill('Brand new');
  await page.evaluate(() => flushAutoSaveJobForm());
  await srv.uploads.find((u) => u.name === 'late.pdf').finish();
  await expect(page.locator('#jmAttachmentItems')).toContainText('late.pdf');
  const made = await page.evaluate(() => {
    const j = jobs.find((x) => x.name === 'Brand new');
    const c = getPrimaryPhaseCard(j);
    return { n: jobs.length, start: j.tasks[0].start, finish: j.tasks[0].finish, other: j.tasks[1].start, due: c.due, fields: c.customFields, files: c.attachments.map((f) => f.name) };
  });
  expect(made).toEqual({ n: 4, start: '2031-05-05', finish: '2031-05-09', other: '', due: '2031-11-11', fields: { poNumber: '2700', members: ['joe'] }, files: ['early.pdf', 'late.pdf'] });
});

test('an upload that finishes after switching jobs goes to the job it was started on', async ({ page }) => {
  const srv = await open(page);
  const file = (name) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('x') });
  const names = async (id) => (await card(page, id)).attachments.map((a) => a.name);

  await page.evaluate(() => editJob('a'));
  await page.setInputFiles('#jm_attachment_input', file('job.pdf'));
  await expect.poll(() => srv.uploads.length).toBe(1);
  await page.evaluate(() => editJob('b'));
  await srv.uploads[0].finish();
  await expect.poll(() => names('ca')).toEqual(['old.pdf', 'job.pdf']);
  expect(await names('cb')).toEqual(['old.pdf']);
  await expect(page.locator('#jmAttachmentItems')).not.toContainText('job.pdf');
  await page.evaluate(() => cancelEdit());

  // The card window, closed before the upload is done.
  await page.evaluate(() => openEditCard('c2'));
  await page.setInputFiles('#c_attachment_input', file('card.pdf'));
  await expect.poll(() => srv.uploads.length).toBe(2);
  await page.evaluate(() => closeCardModal());
  await srv.uploads[1].finish();
  await expect.poll(() => names('c2')).toEqual(['old.pdf', 'card.pdf']);
  expect((await sentItems(page, srv)).boardCards.sort()).toEqual(['c2', 'ca']);
});

test('an upload finishes after its job was deleted (told, file removed) or after a project switch (still attached)', async ({ page }) => {
  const srv = await open(page);
  const file = (name) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('x') });
  await page.evaluate(() => openEditCard('ca'));
  await page.setInputFiles('#c_attachment_input', file('lost.pdf'));
  await expect.poll(() => srv.uploads.length).toBe(1);
  await page.evaluate(() => deleteCardFromModal());
  await page.evaluate(() => { jobs.find((j) => j.id === 'a').archived = true; boardCards = boardCards.filter((c) => c.jobId !== 'a'); });
  await srv.uploads[0].finish();
  await expect(page.locator('#toastContainer')).toContainText('"lost.pdf" was not attached');
  await expect.poll(() => srv.deletedFiles).toEqual(['attachments/lost.pdf']);

  await page.evaluate(() => editJob('b'));
  await page.setInputFiles('#jm_attachment_input', file('kept.pdf'));
  await expect.poll(() => srv.uploads.length).toBe(2);
  await page.evaluate(() => {
    const copy = JSON.parse(JSON.stringify(projects.p1));
    copy.id = 'p2'; copy.name = copy.header.title = 'P2'; copy.jobs = []; copy.boardCards = [];
    projects.p2 = copy;
    switchProject('p2');
  });
  srv.sent.length = 0;
  await srv.uploads[1].finish();
  await expect.poll(() => page.evaluate(() => projects.p1.boardCards.find((c) => c.id === 'cb').attachments.map((a) => a.name))).toEqual(['old.pdf', 'kept.pdf']);
  await expect.poll(() => srv.sent.filter((m) => m.projectId === 'p1' && (m.boardCards || []).some((c) => c.id === 'cb')).length).toBe(1);
});

bothWays('removing an attachment keeps one a teammate just added', async ({ page, how }) => {
  const srv = await open(page, { how });
  await page.evaluate(() => { editJob('a'); });
  await page.locator('#f_job').focus();
  const mateCard = await card(page, 'ca');
  mateCard.attachments = mateCard.attachments.concat([{ id: 'textid', name: 'mate.pdf', size: 5, key: 'attachments/mate.pdf' }]);
  await srv.receive({ boardCards: { ca: mateCard } });
  await page.waitForFunction(() => boardCards.find((c) => c.id === 'ca').attachments.length === 2);
  await page.locator('#jmAttachmentItems .att-remove').first().evaluate((el) => el.click());
  expect((await card(page, 'ca')).attachments.map((a) => a.name)).toEqual(['mate.pdf']);
  // A duplicated job's attachments have text ids; those can be removed too.
  await page.locator('#jmAttachmentItems .att-remove').first().evaluate((el) => el.click());
  expect((await card(page, 'ca')).attachments).toEqual([]);
});

bothWays('changing a finish date keeps a start date a teammate changed meanwhile, and changing it back works', async ({ page, how }) => {
  const srv = await open(page, { how });
  await page.evaluate(() => editJob('a'));
  await page.locator('#jmCustomFieldsGrid [data-field="location"]').focus();
  const mate = await job(page, 'a');
  mate.tasks[0].start = '2031-01-06';
  await srv.receive({ jobs: { a: mate } });
  await page.waitForFunction(() => jobs.find((j) => j.id === 'a').tasks[0].start === '2031-01-06');
  for (const day of ['2031-01-20', '2031-01-07']) {
    await setHidden(row(page, 0).locator('.task-fixed-finish'), day);
    await page.evaluate(() => flushAutoSaveJobForm());
    expect((await job(page, 'a')).tasks[0]).toMatchObject({ start: '2031-01-06', finish: day });
  }
});

bothWays('a finish date before the start a teammate just set is not saved: the stored dates stay, with the warning', async ({ page, how }) => {
  const srv = await open(page, { how });
  await page.evaluate(() => editJob('a'));
  await page.locator('#jmCustomFieldsGrid [data-field="location"]').focus();
  const mate = await job(page, 'a');
  mate.tasks[0].start = '2031-01-15'; mate.tasks[0].finish = '2031-01-20';
  await srv.receive({ jobs: { a: mate } });
  await page.waitForFunction(() => jobs.find((j) => j.id === 'a').tasks[0].start === '2031-01-15');
  await setHidden(row(page, 0).locator('.task-fixed-finish'), '2031-01-09');
  await page.evaluate(() => flushAutoSaveJobForm());
  expect((await job(page, 'a')).tasks[0]).toMatchObject({ start: '2031-01-15', finish: '2031-01-20' });
  await expect(page.locator('#taskRowsWarning')).toContainText('Design');
  // Changing the start works out the finish too, so both count as edited.
  await setHidden(row(page, 0).locator('.task-fixed-start'), '2031-01-06');
  const shown = await row(page, 0).locator('.task-fixed-finish').inputValue();
  await page.evaluate(() => flushAutoSaveJobForm());
  expect((await job(page, 'a')).tasks[0]).toMatchObject({ start: '2031-01-06', finish: shown });
  await expect(page.locator('#taskRowsWarning')).toBeHidden();
});

test('team list: a failure is one request and one message, tried again after a wait, and the open form then fills in', async ({ page }) => {
  await page.clock.install();
  const srv = { calls: 0, ok: false };
  // The wait starts when the app has seen the failure, a moment after the request: only then move the clock.
  let failures = 0;
  page.on('console', (m) => { if (m.text().startsWith('Failed to load team roster')) failures++; });
  await seedSession(page);
  await page.route(WORKER_ORIGIN + '/users/roster', (route) => { srv.calls++; return srv.ok ? route.fulfill({ json: { users: ROSTER } }) : route.abort(); });
  await page.routeWebSocket(/\/room\?/, (ws) => { ws.send(JSON.stringify({ type: 'snapshot', projects: { p1: project() } })); });
  await page.goto(APP_URL);
  await page.waitForFunction(() => activeProjectId === 'p1' && jobs.length === 3);
  await expect.poll(() => failures).toBe(1);
  expect(srv.calls).toBe(1);
  await page.evaluate(() => { switchTab('board'); for (let i = 0; i < 5; i++) renderBoard(); editJob('a'); });
  await page.clock.runFor(2000);
  expect(srv.calls).toBe(1);
  await page.clock.runFor(31000);
  await expect.poll(() => failures).toBe(2);
  expect(srv.calls).toBe(2);
  srv.ok = true;
  await page.clock.runFor(61000);
  await expect.poll(() => srv.calls).toBe(3);
  await expect(page.locator('#jmTeamFieldsGrid [data-field="pm"]')).toHaveValue('bob');
  await expect(page.locator('#jmTeamFieldsGrid input[value="bob"]')).toBeChecked();
});

test('team list: one message for the whole outage', async ({ page }) => {
  await page.addInitScript(() => {
    window.__toasts = [];
    document.addEventListener('DOMContentLoaded', () => new MutationObserver((l) => l.forEach((m) => m.addedNodes.forEach((n) => window.__toasts.push(n.textContent)))).observe(document.getElementById('toastContainer'), { childList: true }));
  });
  const srv = await open(page, { roster: 'fail' });
  await page.evaluate(async () => { for (let i = 0; i < 5; i++) { renderBoard(); editJob(jobs[i % 2].id); await ensureUserRosterLoaded(); } });
  await page.waitForTimeout(500);
  expect(srv.rosterCalls).toBe(1);
  expect((await page.evaluate(() => window.__toasts)).filter((t) => t.includes('team list'))).toHaveLength(1);
});

test('after an account change the pickers keep the old list until the new one is here', async ({ page }) => {
  const srv = await open(page);
  await page.evaluate(() => editJob('a'));
  await expect(page.locator('#jmTeamFieldsGrid [data-field="pm"]')).toHaveValue('bob');
  srv.roster = 'hang';
  page.once('dialog', (d) => d.accept());
  await page.evaluate(() => removeUserUI('joe', 'Joe'));
  await expect.poll(() => srv.rosterCalls).toBe(2);
  await page.evaluate(() => refreshJobFormIfOpen('a'));
  await expect(page.locator('#jmTeamFieldsGrid [data-field="pm"]')).toHaveValue('bob');
  await page.locator('#jmCustomFieldsGrid [data-field="location"]').fill('Here');
  await page.evaluate(() => cancelEdit());
  expect((await card(page, 'ca')).customFields).toEqual(Object.assign({}, FIELDS, { location: 'Here' }));
});

test('calendar event: saving before the team list has loaded keeps who it is shared with', async ({ page }) => {
  await open(page, { roster: 'hang' });
  const saved = await page.evaluate(() => {
    calendarEvents.push({ id: 'e1', title: 'Meeting', start: '2031-01-01', duration: 1, repeat: 'none', color: '#7e57c2', exceptions: {}, visibility: 'members', visibleMembers: ['bob', 'testadmin'], createdBy: 'testadmin' });
    openEditCalendarEvent('e1');
    document.getElementById('ce_title').value = 'Meeting 2';
    saveCalendarEventFromModal();
    return calendarEvents.find((e) => e.id === 'e1');
  });
  expect([saved.title, saved.visibleMembers]).toEqual(['Meeting 2', ['bob', 'testadmin']]);
});

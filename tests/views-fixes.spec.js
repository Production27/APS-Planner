const { test, expect } = require('@playwright/test');
const { APP_URL, WORKER_ORIGIN, seedSession } = require('./helpers');

test.use({ viewport: { width: 1440, height: 900 } });

function project(count = 5) {
  const boardColumns = ['Bid', 'Sold', 'Design', 'Cut', 'Panel', 'Deliver'].map(label => ({
    id: label.toLowerCase(), label, color: '#0c66e4', defaultChecklist: [{ id: label, text: label + ' item' }],
  }));
  const jobs = {}, boardCards = {};
  for (let i = 0; i < count; i++) {
    const id = 'j' + i, name = 'House ' + i, color = '#0c66e4';
    const tasks = boardColumns.map((c, order) => ({
      id: id + c.id, name: c.label, columnId: c.id, start: '', finish: '', notes: '', color, order,
    }));
    jobs[id] = { id, name, color, tasks, order: i, notes: '', archived: false, comments: [] };
    boardCards['c' + i] = {
      id: 'c' + i, title: name, jobId: id, phaseId: null, column: 'bid', color,
      customFields: { members: ['testadmin'], poNumber: 'PO' + i }, checklists: {}, attachments: [],
    };
  }
  return { name: 'Site', jobs, boardCards, boardColumns, calendarEvents: {}, workflowItems: [],
    fieldOptions: {}, header: { title: 'Site', subtitle: '', theme: '#3949ab' }, deletedIds: {}, activityLog: [] };
}

async function open(page, data, tab, role = 'admin', reply = () => ({})) {
  await page.addInitScript(() => {
    Element.prototype.requestPointerLock = function () {};
    localStorage.setItem('gantt_tutorial_state_v1_testadmin', JSON.stringify({ neverShow: true }));
  });
  await page.route(/^https?:/, route => route.abort());
  await seedSession(page, { role });
  await page.route(WORKER_ORIGIN + '/**', route => {
    const req = route.request();
    const json = reply(new URL(req.url()).pathname, req.postData() ? JSON.parse(req.postData()) : {}) || {};
    return route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  let socket;
  const sent = [];
  await page.routeWebSocket(/.*/, ws => {
    socket = ws;
    ws.send(JSON.stringify({ type: 'snapshot', projects: { p1: data } }));
    ws.onMessage(raw => {
      if (raw === 'ping') { ws.send('pong'); return; } // what the real server answers a hidden tab
      const msg = JSON.parse(raw);
      sent.push(msg);
      if (msg.msgId) ws.send(JSON.stringify({ type: 'ack', msgId: msg.msgId }));
    });
  });
  await page.goto(APP_URL);
  await page.waitForFunction(() => window.activeProjectId === 'p1' && findJob('j0') !== null);
  await page.waitForFunction(() => !!window.cachedUserRoster);
  await page.evaluate(t => switchTab(t), tab);
  // Loading the old palette rewrites task colors. Wait for the real
  // debounce and room ack before starting a concurrent edit on that job.
  await page.waitForFunction(() => !hasPendingWriteForProject('p1'));
  return { sent, delta: change => socket.send(JSON.stringify({ type: 'delta', projects: { p1: change } })) };
}

// Drive the same start/end handlers as teamsync.spec.js. The room actually
// replaces the job between those calls, while the preview is still active.
for (const gesture of ['move', 'left', 'right', 'tick', 'calendar', 'deleted']) {
  test('1 current task at drop - ' + gesture, async ({ page }) => {
    const data = project();
    Object.assign(data.jobs.j0.tasks[2], { start: '2026-09-10', finish: '2026-09-14' });
    Object.assign(data.jobs.j0.tasks[3], { start: '2026-09-15', finish: '2026-09-16' });
    const room = await open(page, data, gesture === 'calendar' ? 'calendar' : 'gantt');
    await page.evaluate(kind => {
      const bar = document.createElement('div');
      bar.style.cssText = 'left:0px;width:100px';
      const args = [new MouseEvent('mousedown'), 'j0', 'j0design', bar];
      if (kind === 'calendar') {
        bar.className = 'cal-event-bar';
        Object.assign(bar.dataset, { calJobId: 'j0', calTaskId: 'j0design' });
        handleCalBarMouseDown({ target: bar, preventDefault() {}, clientX: 0, clientY: 0 });
        applyCalBarMouseMove({ clientX: calDragState.cellWidth * 2, clientY: 0 });
      } else if (kind === 'tick') {
        startTickResize(...args);
        tickResizeState.currentDuration += 2;
      } else if (kind === 'left' || kind === 'right') {
        (kind === 'left' ? startBarResizeLeft : startBarResizeRight)(...args);
        barResizeState.currentDuration += 2;
      } else {
        startBarMove(...args);
        Object.assign(barMoveState, { moved: true, deltaDays: 2 });
      }
    }, gesture);
    const job = await page.evaluate(() => findJob('j0').job);
    job.tasks[3].notes = 'Crew B';
    if (gesture === 'deleted') job.tasks.splice(2, 1);
    else job.tasks[2].finish = '2026-09-13';
    room.delta({ jobs: { j0: job } });
    await page.waitForFunction(kind => {
      const design = findTask('j0', 'j0design');
      return findTask('j0', 'j0cut')?.task.notes === 'Crew B' &&
        (kind === 'deleted'
          ? design === null
          : design?.task.finish === '2026-09-13');
    }, gesture);
    const result = await page.evaluate(kind => {
      if (kind === 'calendar') handleCalBarMouseUp({ clientX: calDragState.cellWidth * 2, clientY: 0 });
      else if (kind === 'tick') onTickResizeEnd({});
      else if (kind === 'left' || kind === 'right') onBarResizeEnd({});
      else onBarMoveEnd({});
      const task = findTask('j0', 'j0design')?.task;
      return { start: task?.start, finish: task?.finish, later: findTask('j0', 'j0cut').task };
    }, gesture);
    expect(result.later.notes).toBe('Crew B');
    expect(result.later.start).toBe(['move', 'tick', 'right'].includes(gesture) ? '2026-09-17' : '2026-09-15');
    if (gesture === 'deleted') {
      expect(result.start).toBeUndefined();
      await expect(page.locator('.toast.error')).toContainText('deleted');
      await expect(page.locator('.toast.success')).toHaveCount(0);
    } else {
      expect(result.start).toBe(gesture === 'left' ? '2026-09-08' :
        ['move', 'calendar'].includes(gesture) ? '2026-09-12' : '2026-09-10');
      expect(result.finish).toBe(gesture === 'left' ? '2026-09-13' : '2026-09-15');
    }
  });
}

async function drag(page, id, column, end = 'drop') {
  return page.evaluate(async ({ id, column, end }) => {
    const card = document.querySelector('.board-card[data-id="' + id + '"]');
    const target = end === 'header' ? document.querySelector('[data-col-header="' + column + '"]')
      : document.getElementById('col-body-' + column);
    const init = { bubbles: true, cancelable: true, dataTransfer: new DataTransfer(), clientY: 0 };
    const fire = (el, type) => el.dispatchEvent(new DragEvent(type, init));
    fire(card, 'dragstart');
    fire(target, 'dragover');
    await new Promise(requestAnimationFrame);
    const preview = card.parentElement.id;
    if (end !== 'Esc') fire(target, 'drop');
    fire(card, 'dragend');
    await new Promise(requestAnimationFrame);
    return preview;
  }, { id, column, end });
}

for (const end of ['Esc', 'decline']) {
  test('2 cancelled card returns before next drop - ' + end, async ({ page }) => {
    await open(page, project(), 'board');
    let prompts = 0;
    page.on('dialog', d => ++prompts === 1 && end === 'decline' ? d.dismiss() : d.accept());
    expect(await drag(page, 'c1', 'panel', end)).toBe('col-body-panel');
    expect(prompts).toBe(end === 'decline' ? 1 : 0);
    await expect(page.locator('#col-body-bid .board-card').nth(1)).toHaveAttribute('data-id', 'c1');
    await drag(page, 'c2', 'sold');
    expect(await page.evaluate(() => ['c1', 'c2'].map(id => boardCards.find(c => c.id === id).column)))
      .toEqual(['bid', 'sold']);
  });
}

test('2 a drop preserves another card moved during the drag', async ({ page }) => {
  const data = project();
  data.boardCards.c4.column = 'sold';
  await open(page, data, 'board');
  page.on('dialog', d => d.accept());
  // While sync defers a redraw, another card's stored position can be
  // newer than its position on the screen.
  await page.evaluate(() => {
    document.addEventListener('dragstart', () => {
      boardCards.find(c => c.id === 'c3').column = 'panel';
    }, { once: true, capture: true });
  });
  await drag(page, 'c1', 'sold');
  await expect(page.locator('#col-body-panel .board-card[data-id="c3"]')).toHaveCount(1);
  expect(await page.evaluate(() => boardCards.filter(c => c.column === 'sold').map(c => c.id)))
    .toEqual(['c1', 'c4']);
});

for (const role of ['editor', 'admin']) {
  test('3 hidden card survives drop - ' + role, async ({ page }) => {
    const data = project();
    if (role === 'editor') data.boardCards.c3.customFields.members = ['other'];
    else data.jobs.j3.archived = true;
    await open(page, data, 'board', role);
    page.on('dialog', d => d.accept());
    await expect(page.locator('.board-card[data-id="c3"]')).toHaveCount(0);
    const others = () => page.evaluate(() => boardCards.filter(c => c.id !== 'c1'));
    const before = await others();
    expect(before.find(c => c.id === 'c3').customFields.poNumber).toBe('PO3');
    await drag(page, 'c1', 'sold');
    await expect(page.locator('#col-body-sold [data-id="c1"]')).toHaveCount(1);
    expect(await others()).toEqual(before);
  });
}

test('8 header drop moves only the card', async ({ page }) => {
  const data = project();
  data.boardCards.c3.column = 'sold';
  const room = await open(page, data, 'board');
  page.on('dialog', d => d.accept());
  await drag(page, 'c1', 'sold', 'header');
  await expect(page.locator('#col-body-sold .board-card').first()).toHaveAttribute('data-id', 'c1');
  expect(await page.evaluate(() => boardCards.filter(c => c.column === 'sold').map(c => c.id))).toEqual(['c1', 'c3']);
  expect(room.sent.some(m => m.what === 'reordered boards')).toBe(false);
  await expect(page.getByText('Board reordered')).toHaveCount(0);
});

async function rename(page, room) {
  const j0 = await page.evaluate(() => findJob('j0').job);
  j0.name = 'Teammate rename';
  room.delta({ jobs: { j0 } });
  await page.waitForFunction(() => findJob('j0').job.name === 'Teammate rename');
}

test('4 Design redraw keeps scroll', async ({ page }) => {
  const data = project(28);
  for (const c of Object.values(data.boardCards)) c.column = 'design';
  const room = await open(page, data, 'dtoday');
  const body = page.locator('#dtodayBody');
  await expect(body).toContainText('House 0');
  const top = await body.evaluate(el => { el.scrollTop = 125; return el.scrollTop; });
  expect(top).toBeGreaterThan(0);
  await rename(page, room);
  await expect(body).toContainText('Teammate rename');
  expect(await body.evaluate(el => el.scrollTop)).toBe(top);
});

test('4 Bid redraw waits for typing and keeps the draft', async ({ page }) => {
  const room = await open(page, project(), 'home');
  await page.locator('#homeGuideBody .hg-stn[data-step="bid"]').click();
  await page.locator('#stepBody [data-act="walk:bid"]').click();
  const field = page.locator('#sh-f-bid-job');
  await field.fill('Partial name');
  await rename(page, room);
  await expect(field).toBeFocused();
  await field.blur();
  await expect(page.locator('#stepBody')).toContainText('Teammate rename');
  await expect(field).toHaveValue('Partial name');
});

test('4 Built refresh keeps the selected day', async ({ page }) => {
  let built = 0;
  const job = { projectId: 'p1', jobId: 'j0', name: 'House 0' };
  const room = await open(page, project(), 'home', 'admin', (path, body) => {
    if (path !== '/hub/built') return {};
    if (body.action === 'jobs') return { jobs: [job] };
    if (body.action === 'today') return { days: [] };
    return { job, today: '2026-12-11', days: [], floors: [], built, total: 50 };
  });
  await page.waitForFunction(() => document.getElementById('tab-built').dataset.enabled === 'true');
  await page.evaluate(() => switchTab('built'));
  await expect(page.locator('.built-days')).toContainText('0 of 50 ft');
  await page.locator('#builtDay').selectOption('2026-12-10');
  built = 25;
  await rename(page, room);
  await expect(page.locator('.built-days')).toContainText('25 of 50 ft');
  await expect(page.locator('#builtDay')).toHaveValue('2026-12-10');
});

test('5 progress polls while visible and refreshes on return', async ({ page }) => {
  await page.clock.install();
  const data = project();
  data.boardCards.c0.column = 'cut';
  let hits = 0;
  await open(page, data, 'board', 'admin', path => {
    if (path === '/hub/progress') return { phases: { 'j0|': { cut: ++hits * 10, panel: null } } };
  });
  const label = page.locator('[data-id="c0"] .job-pct');
  await expect(label).toHaveText('10%');
  await page.clock.fastForward(300000);
  await expect(label).toHaveText('20%');
  const hidden = value => page.evaluate(v => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: v });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: v ? 'hidden' : 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, value);
  await hidden(true);
  await page.clock.fastForward(600000);
  expect(hits).toBe(2);
  await hidden(false);
  await expect(label).toHaveText('30%');
  await page.clock.fastForward(1000);
  await hidden(true);
  await hidden(false);
  await expect(label).toHaveText('40%');
});

test('6 February does not shift March or lose old exceptions', async ({ page }) => {
  await open(page, project(), 'calendar');
  const dates = await page.evaluate(() => getCalendarEventOccurrences({
    id: 'e', start: '2027-01-31', repeat: 'monthly', repeatUntil: '2027-05-31',
    exceptions: { '2027-04-28': { start: '2027-04-17' } },
  }, null, null).map(o => toIsoDate(o.start)));
  expect(dates).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-17', '2027-05-31']);
});

test('7 straight down moves the event one week', async ({ page }) => {
  const data = project();
  data.calendarEvents.ev = { id: 'ev', title: 'Pour', start: '2026-09-09', duration: 1,
    repeat: 'none', exceptions: {}, color: '#0c66e4', visibility: 'all' };
  await open(page, data, 'calendar');
  await page.evaluate(() => {
    calendarViewMode = 'month';
    calendarViewDate = new Date('2026-09-10T12:00:00');
    renderCalendar();
  });
  const bar = page.locator('.calendar-event-bar').first();
  await bar.scrollIntoViewIfNeeded();
  const box = await bar.boundingBox();
  const dy = await page.evaluate(() => {
    const top = d => document.querySelector('.cal-day[data-date="' + d + '"]').getBoundingClientRect().top;
    return top('2026-09-16') - top('2026-09-09');
  });
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + dy, { steps: 5 });
  await page.mouse.up();
  expect(await page.evaluate(() => calendarEvents.find(e => e.id === 'ev').start)).toBe('2026-09-16');
});

for (const tab of ['calendar', 'board']) {
  test('9 local midnight updates ' + tab, async ({ page }) => {
    await page.clock.install({ time: new Date(2026, 8, 9, 23, 59, 30) });
    const data = project();
    Object.assign(data.jobs.j0.tasks[0], { start: '2026-09-09', finish: '2026-09-09' });
    Object.assign(data.jobs.j0.tasks[1], { start: '2026-09-10', finish: '2026-09-10' });
    await open(page, data, tab);
    const current = (day, stage) => tab === 'calendar'
      ? page.locator('.cal-day.cal-today[data-date="' + day + '"]')
      : page.locator('#col-body-' + stage + ' [data-id="c0"]');
    await expect(current('2026-09-09', 'bid')).toHaveCount(1);
    await page.clock.fastForward(61000);
    await expect(current('2026-09-10', 'sold')).toHaveCount(1);
  });
}

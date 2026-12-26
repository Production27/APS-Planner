const { test, expect } = require('@playwright/test');
const { APP_URL, WORKER_ORIGIN, seedSession, mockRoomWebSocket, waitForGanttReady } = require('./helpers');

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
for (const gesture of ['move', 'left', 'right', 'tick', 'deleted']) {
  test('1 current task at drop - ' + gesture, async ({ page }) => {
    const data = project();
    Object.assign(data.jobs.j0.tasks[2], { start: '2026-09-10', finish: '2026-09-14' });
    Object.assign(data.jobs.j0.tasks[3], { start: '2026-09-15', finish: '2026-09-16' });
    const room = await open(page, data, 'gantt');
    await page.evaluate(kind => {
      const bar = document.createElement('div');
      bar.style.cssText = 'left:0px;width:100px';
      const args = [new MouseEvent('mousedown'), 'j0', 'j0design', bar];
      if (kind === 'tick') {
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
      if (kind === 'tick') onTickResizeEnd({});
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

// Nothing on the calendar can reschedule one stage: a job shows as whole-run
// bars that only open it. Only due dates and events drag (tests below).
test('1 the calendar has no draggable bar for a single task', async ({ page }) => {
  const data = project();
  Object.assign(data.jobs.j0.tasks[2], { start: '2026-09-10', finish: '2026-09-11' });
  Object.assign(data.jobs.j0.tasks[3], { start: '2026-09-15', finish: '2026-09-16' });
  data.boardCards.c0.due = '2026-09-16';
  data.calendarEvents.ev = { id: 'ev', title: 'Pour', start: '2026-09-15', duration: 1, repeat: 'none',
    exceptions: {}, color: '#0c66e4', visibility: 'all' };
  await open(page, data, 'calendar');
  for (const mode of ['month', 'week']) {
    const bars = await page.evaluate(m => {
      calendarViewDate = new Date('2026-09-15T00:00:00');
      setCalendarView(m);
      return [...document.querySelectorAll('.cal-event-bar')].map(b => ({ id: b.dataset.calTaskId, handles: b.querySelectorAll('[data-drag]').length }));
    }, mode);
    expect(bars.length).toBeGreaterThanOrEqual(3);
    for (const b of bars) {
      expect(b.id).toMatch(/^(calspan\||calevt\||__due__$)/);
      if (!b.id.startsWith('calevt|')) expect(b.handles).toBe(0);
    }
  }
});

test('the once-a-minute Gantt redraw waits while a bar or stage line is being resized', async ({ page }) => {
  await page.clock.install();
  const data = project();
  Object.assign(data.jobs.j0.tasks[0], { start: '2026-09-09', finish: '2026-09-15' });
  await open(page, data, 'gantt');
  await page.clock.runFor(3000); // let the redraws of starting up finish first
  const redrawn = async (state) => {
    await page.evaluate((s) => { if (s) window[s] = {}; window.drawn = Array.from(document.querySelectorAll('#panel-gantt *')); }, state);
    await page.clock.fastForward(61000);
    return page.evaluate((s) => { if (s) window[s] = null; return window.drawn.some((el) => !el.isConnected); }, state);
  };
  expect(await redrawn('barResizeState')).toBe(false);
  expect(await redrawn('tickResizeState')).toBe(false);
  expect(await redrawn(null)).toBe(true);
});

// The pages that say "today", or show the stage a job is in now.
for (const [tab, before, after] of [['home', '1Bid, 2 jobs', '2Sold, 1 job'], ['checklist', 'Bid item', 'Sold item'], ['dtoday', 'Cut starts Thu', 'Cut starts today']]) {
  test('9 local midnight updates ' + tab, async ({ page }) => {
    await page.clock.install({ time: new Date(2026, 8, 9, 23, 59, 30) });
    const data = project(2);
    Object.assign(data.jobs.j0.tasks[0], { start: '2026-09-09', finish: '2026-09-09' });
    Object.assign(data.jobs.j0.tasks[1], { start: '2026-09-10', finish: '2026-09-10' });
    if (tab === 'checklist') data.boardCards.c0.checklists = { bid: [{ id: 'Bid', text: 'Bid item', done: false, assignee: ['testadmin'] }], sold: [{ id: 'Sold', text: 'Sold item', done: false, assignee: ['testadmin'] }] };
    if (tab === 'dtoday') {
      Object.assign(data.boardCards.c1, { column: 'design', manualColumn: 'design', manualColumnUntil: new Date(2026, 8, 20).getTime() });
      Object.assign(data.jobs.j1.tasks[3], { start: '2026-09-10', finish: '2026-09-11' });
    }
    await open(page, data, tab);
    const panel = page.locator('#panel-' + tab);
    await expect(panel).toContainText(before);
    await page.clock.fastForward(61000);
    await expect(panel).toContainText(after);
  });
}

// A calendar event dragged while a teammate changes it: `change` edits the
// event between the press and the drop.
async function dragEvent(page, evt, sourceDate, kind, days, change) {
  const data = project();
  data.calendarEvents.ev = Object.assign({ id: 'ev', title: 'Pour', duration: 1, repeat: 'none',
    exceptions: {}, color: '#0c66e4', visibility: 'all' }, evt);
  const room = await open(page, data, 'calendar');
  await page.evaluate(({ sourceDate, kind, days }) => {
    const bar = document.createElement('div');
    bar.className = 'cal-event-bar';
    bar.style.cssText = 'left:0px;width:100px';
    bar.dataset.drag = kind;
    Object.assign(bar.dataset, { calJobId: 'calevt-job-ev', calTaskId: 'calevt|ev|' + sourceDate });
    handleCalBarMouseDown({ target: bar, preventDefault() {}, clientX: 0, clientY: 0 });
    window.__up = { clientX: calDragState.cellWidth * days, clientY: 0 };
    applyCalBarMouseMove(window.__up);
  }, { sourceDate, kind, days });
  room.sent.length = 0;
  if (change === null) room.delta({ removedIds: { calendarEvents: ['ev'] }, deletedIds: { ev: Date.now() } });
  else room.delta({ calendarEvents: { ev: Object.assign({}, data.calendarEvents.ev, change) } });
  await page.waitForFunction(c => {
    const e = calendarEvents.find(x => x.id === 'ev');
    return c ? e && Object.keys(c).every(k => JSON.stringify(e[k]) === JSON.stringify(c[k])) : !e;
  }, change);
  return page.evaluate(() => {
    handleCalBarMouseUp(window.__up);
    return calendarEvents.find(e => e.id === 'ev') || null;
  });
}

test('B1 event moved by a teammate mid-drag: the movement is added to where it is now', async ({ page }) => {
  const evt = await dragEvent(page, { start: '2026-09-09' }, '2026-09-09', 'move', 2, { start: '2026-09-15', duration: 3, title: 'Pour 2' });
  expect(evt).toMatchObject({ start: '2026-09-17', duration: 3, title: 'Pour 2' });
});

test('B1 event moved by a teammate mid-resize', async ({ page }) => {
  const evt = await dragEvent(page, { start: '2026-09-09', duration: 2 }, '2026-09-09', 'right', 1, { start: '2026-09-15', duration: 4 });
  expect(evt).toMatchObject({ start: '2026-09-15', duration: 5 });
});

test('B1 one day of a repeating event moved by a teammate mid-drag', async ({ page }) => {
  const evt = await dragEvent(page, { start: '2026-09-07', repeat: 'weekly', repeatUntil: '2026-10-30' }, '2026-09-14', 'move', 1,
    { exceptions: { '2026-09-14': { start: '2026-09-17', duration: 2 } } });
  expect(evt.start).toBe('2026-09-07');
  expect(evt.exceptions).toMatchObject({ '2026-09-14': { start: '2026-09-18', duration: 2 } });
});

test('B1 a repeating event whose days changed mid-drag is left alone, and says so', async ({ page }) => {
  const evt = await dragEvent(page, { start: '2026-09-07', repeat: 'weekly', repeatUntil: '2026-10-30' }, '2026-09-14', 'move', 1, { start: '2026-09-08' });
  expect(evt).toMatchObject({ start: '2026-09-08', exceptions: {} });
  await expect(page.locator('.toast.error')).toContainText('no longer on that day');
  await expect(page.locator('.toast.success')).toHaveCount(0);
});

test('B2 event deleted mid-drag says so', async ({ page }) => {
  expect(await dragEvent(page, { start: '2026-09-09' }, '2026-09-09', 'move', 2, null)).toBeNull();
  await expect(page.locator('.toast.error')).toContainText('This event was deleted. Nothing changed.');
  await expect(page.locator('.toast.success')).toHaveCount(0);
});

// Whole-job bars and due markers, on both views.
for (const [kind, change, text] of [
  ['span', 'deleted', 'deleted'], ['span', 'undated', 'no longer have dates'], ['span', 'moved', ''],
  ['due', 'deleted', 'deleted'], ['due', 'undated', 'due date was removed'], ['due', 'moved', ''],
  ['caldue', 'deleted', 'deleted'], ['caldue', 'undated', 'due date was removed'], ['caldue', 'moved', ''],
]) {
  test('B2 ' + kind + ' ' + change + ' mid-drag', async ({ page }) => {
    const data = project();
    Object.assign(data.jobs.j0.tasks[2], { start: '2026-09-10', finish: '2026-09-14' });
    data.boardCards.c0.due = '2026-09-20';
    const room = await open(page, data, kind === 'caldue' ? 'calendar' : 'gantt');
    await page.evaluate(k => {
      const bar = document.createElement('div');
      bar.style.cssText = 'left:0px;width:100px';
      if (k === 'caldue') {
        bar.className = 'cal-event-bar';
        Object.assign(bar.dataset, { calJobId: 'j0', calTaskId: DUE_MARKER_TASK_ID });
        handleCalBarMouseDown({ target: bar, preventDefault() {}, clientX: 0, clientY: 0 });
        window.__up = { clientX: calDragState.cellWidth * 2, clientY: 0 };
        applyCalBarMouseMove(window.__up);
      } else {
        startBarMove(new MouseEvent('mousedown'), 'j0', k === 'due' ? DUE_MARKER_TASK_ID : 'span', bar, k === 'span', null, null);
        Object.assign(barMoveState, { moved: true, deltaDays: 2 });
      }
    }, kind);
    const { job, card } = await page.evaluate(() => ({ job: findJob('j0').job, card: boardCards.find(c => c.id === 'c0') }));
    if (change === 'deleted') room.delta({ removedIds: { jobs: ['j0'], boardCards: ['c0'] }, deletedIds: { j0: Date.now(), c0: Date.now() } });
    else {
      job.notes = 'changed';
      const day = change === 'moved' ? '2026-09-25' : '';
      job.tasks[2].start = job.tasks[2].finish = day;
      card.due = day;
      room.delta({ jobs: { j0: job }, boardCards: { c0: card } });
    }
    await page.waitForFunction(c => c === 'deleted' ? !findJob('j0') : findJob('j0').job.notes === 'changed', change);
    const got = await page.evaluate(k => {
      if (k === 'caldue') handleCalBarMouseUp(window.__up); else onBarMoveEnd({});
      const c = boardCards.find(x => x.id === 'c0');
      return { start: findTask('j0', 'j0design')?.task.start, due: c?.due };
    }, kind);
    if (change === 'moved') {
      expect(got).toEqual({ start: kind === 'span' ? '2026-09-27' : '2026-09-25', due: kind === 'span' ? '2026-09-25' : '2026-09-27' });
      return;
    }
    await expect(page.locator('.toast.error')).toContainText(text);
    await expect(page.locator('.toast.success')).toHaveCount(0);
    expect(got.start || '').toBe('');
    expect(got.due || '').toBe('');
  });
}

test('A a Gantt bar let go before the next frame lands where it was dropped', async ({ page }) => {
  const data = project();
  Object.assign(data.jobs.j0.tasks[2], { start: '2026-09-10', finish: '2026-09-14' });
  await open(page, data, 'gantt');
  const start = await page.evaluate(() => {
    const bar = document.createElement('div');
    bar.style.cssText = 'left:0px;width:100px';
    startBarMove(new MouseEvent('mousedown', { clientX: 0 }), 'j0', 'j0design', bar);
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: dayWidth * 3 }));
    document.dispatchEvent(new MouseEvent('mouseup', { clientX: dayWidth * 3 }));
    return findTask('j0', 'j0design').task.start;
  });
  expect(start).toBe('2026-09-13');
});

async function dragColumn(page, from, over, drop) {
  return page.evaluate(async ({ from, over, drop }) => {
    const header = document.querySelector('[data-col-header="' + from + '"]');
    const target = document.querySelector('[data-col-header="' + over + '"]');
    const box = target.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, dataTransfer: new DataTransfer(), clientX: box.left + 2, clientY: box.top + 2 };
    const fire = (el, type) => el.dispatchEvent(new DragEvent(type, init));
    fire(header, 'dragstart');
    await new Promise(r => setTimeout(r, 20));
    fire(target, 'dragover');
    const order = () => [...document.querySelectorAll('.board-column')].map(c => c.dataset.column);
    const during = order();
    if (drop) fire(document.getElementById('col-body-' + over), 'drop');
    fire(header, 'dragend');
    return { during, after: order(), saved: BOARD_COLUMNS.map(c => c.id) };
  }, { from, over, drop });
}

test('A a cancelled board move puts the board back; a drop on a board\'s cards counts', async ({ page }) => {
  await open(page, project(), 'board');
  const was = ['bid', 'sold', 'design', 'cut', 'panel', 'deliver'];
  const moved = ['bid', 'panel', 'sold', 'design', 'cut', 'deliver'];
  expect(await dragColumn(page, 'panel', 'sold', false)).toEqual({ during: moved, after: was, saved: was });
  expect(await dragColumn(page, 'panel', 'sold', true)).toEqual({ during: moved, after: moved, saved: moved });
  expect(await page.evaluate(() => draggedColId)).toBeNull();
});

test('A the team list arriving mid-drag does not redraw the board under the card', async ({ page }) => {
  await open(page, project(), 'board');
  await page.evaluate(() => {
    cachedUserRoster = null;
    renderBoard(); // asks for the list; it can't answer before this returns
    const card = document.querySelector('.board-card[data-id="c1"]');
    const init = { bubbles: true, cancelable: true, dataTransfer: new DataTransfer(), clientY: 0 };
    card.dispatchEvent(new DragEvent('dragstart', init));
    boardCards.find(c => c.id === 'c2').title = 'Redrawn';
  });
  await page.waitForFunction(() => !!cachedUserRoster);
  await page.waitForTimeout(100);
  await expect(page.locator('.board-card[data-id="c2"]')).not.toContainText('Redrawn');
  await page.evaluate(() => document.querySelector('.board-card[data-id="c1"]').dispatchEvent(new DragEvent('dragend', { bubbles: true })));
  await expect(page.locator('.board-card[data-id="c2"]')).toContainText('Redrawn');
});

test('A a waiting redraw does not swallow the next tick on a step page', async ({ page }) => {
  const data = project();
  for (const c of Object.values(data.boardCards)) c.column = 'design';
  const room = await open(page, data, 'dtoday');
  await page.locator('#dtodayBody [data-toggle]').first().click();
  await page.locator('#dtodayBody [data-toggle]').first().focus();
  await rename(page, room);
  const text = page.locator('#dtodayBody label:has(input[type="checkbox"]) span').first();
  await text.scrollIntoViewIfNeeded();
  const box = await text.boundingBox();
  await page.mouse.move(box.x + 5, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(120);
  await page.mouse.up();
  await expect(page.locator('#dtodayBody')).toContainText('Teammate rename');
  await expect.poll(() => page.evaluate(() => boardCards.some(c => (c.checklists.design || []).some(i => i.done)))).toBe(true);
});

test('A a refresh does not swallow a tap on the Built page', async ({ page }) => {
  const job = { projectId: 'p1', jobId: 'j0', name: 'House 0' };
  const sets = [];
  const view = built => ({ job, canMark: true, today: '2026-12-11', days: [], built, total: 50, floors: [{ id: 'f', label: 'Floor', hub: 'h', files: ['a'], built, total: 50,
    groups: [{ name: 'Bunk 1', kind: 'ext', panels: [{ id: 'P1', f: 0, in: 120, k: 'ext', d: built ? '2026-12-11' : '' }] }] }] });
  let hits = 0;
  const room = await open(page, project(), 'home', 'admin', (path, body) => {
    if (path !== '/hub/built') return {};
    if (body.action === 'jobs') { hits++; return { jobs: [job] }; }
    if (body.action === 'today') return { days: [] };
    if (body.action === 'set') { sets.push(body.panels); return view(10); }
    return view(0);
  });
  await page.waitForFunction(() => document.getElementById('tab-built').dataset.enabled === 'true');
  await page.evaluate(() => switchTab('built'));
  const chip = page.locator('.built-chip');
  await expect(chip).toHaveCount(1);
  await page.waitForTimeout(300);
  const box = await chip.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const before = hits;
  await rename(page, room);
  await expect.poll(() => hits).toBeGreaterThan(before);
  await page.waitForTimeout(300);
  await page.mouse.up();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  expect(sets.length).toBe(1);
});

test('A typing in the job form is not redrawn when a Gantt move settles', async ({ page }) => {
  const data = project();
  Object.assign(data.jobs.j0.tasks[2], { start: '2026-09-10', finish: '2026-09-14' });
  await open(page, data, 'gantt');
  await page.evaluate(() => {
    editJob('j0');
    const bar = document.createElement('div');
    bar.style.cssText = 'left:0px;width:100px';
    startBarMove(new MouseEvent('mousedown'), 'j0', 'j0design', bar);
    Object.assign(barMoveState, { moved: true, deltaDays: 2 });
    onBarMoveEnd({});
  });
  const finish = page.locator('#taskRows .task-fixed-row[data-index="2"] .task-fixed-duration');
  await finish.focus();
  await page.waitForTimeout(1400);
  await expect(finish).toBeFocused();
  // The form still shows the dates from before the move. Changing the finish
  // must not bring the old start back with it.
  await page.locator('#taskRows .task-fixed-row[data-index="2"] .task-fixed-finish').evaluate(el => {
    el.value = '2026-09-18';
    el.dispatchEvent(new Event('change', { bubbles: true }));
    flushAutoSaveJobForm();
  });
  expect(await page.evaluate(() => { const t = findTask('j0', 'j0design').task; return [t.start, t.finish]; })).toEqual(['2026-09-12', '2026-09-18']);
});

test('the Gantt opens at today even when it is redrawn twice in the same moment', async ({ page }) => {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);
  await page.evaluate(() => switchTabMorphed('gantt'));
  await waitForGanttReady(page);
  const left = await page.evaluate(async () => {
    const body = document.getElementById('timelineBody');
    body.scrollLeft = 0;
    ganttFirstRender = true;
    renderGantt();
    renderGantt();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return body.scrollLeft;
  });
  expect(left).toBeGreaterThan(100);
});

test('on a phone, a swipe across an event does not also open it; the next tap does', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const data = project();
  data.calendarEvents.ev = { id: 'ev', title: 'Pour', start: '2026-09-15', duration: 1, repeat: 'none',
    exceptions: {}, visibility: 'all', visibleMembers: [], createdBy: 'testadmin' };
  await open(page, data, 'calendar');
  await page.evaluate(() => {
    calendarViewMode = 'month';
    calendarViewDate = new Date('2026-09-15T00:00:00');
    renderCalendar();
  });
  // What a finger sends: the touch itself, then the click the browser makes of it.
  const touch = (to) => page.locator('.calendar-event-bar').first().evaluate((bar, dx) => {
    const box = bar.getBoundingClientRect(), y = box.top + 4, x = box.left + 5;
    const at = (x) => new Touch({ identifier: 1, target: bar, clientX: x, clientY: y });
    const send = (type, x, down) => bar.dispatchEvent(new TouchEvent(type, { bubbles: true, touches: down ? [at(x)] : [], changedTouches: [at(x)] }));
    send('touchstart', x, true);
    if (dx) send('touchmove', x + dx, true);
    send('touchend', x + dx, false);
    bar.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x, clientY: y }));
  }, to);
  const modal = page.locator('#calendarEventModal');
  await touch(30);   // too short to turn the page, still not a tap
  await expect(modal).toBeHidden();
  await touch(0);
  await expect(modal).toBeVisible();
});

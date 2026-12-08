const { test, expect } = require('@playwright/test');
const { APP_URL, seedSession, mockRoomWebSocket } = require('./helpers');

// The assistant panel (src/app/assistant.ts). The server part has its own
// tests (worker/src/assistant.test.mjs); here the server is faked.

const JSON_HEADERS = { 'Access-Control-Allow-Origin': '*' };

async function setup(page, chatReplies) {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.addInitScript(() => localStorage.setItem('gantt_tutorial_state_v1_testadmin', JSON.stringify({ neverShow: true })));
  const sent = { chat: [], confirm: [] };
  await page.route('**/notifications/state', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: JSON_HEADERS,
    body: JSON.stringify({ state: { since: Date.now(), seen: { _base: 0 }, read: {}, readUpTo: 0, off: [] } }) }));
  await page.route('**/assistant/chat', async (route) => {
    sent.chat.push(JSON.parse(route.request().postData() || '{}'));
    const reply = chatReplies.shift() || { reply: 'ok', pending: [] };
    await route.fulfill({ status: 200, contentType: 'application/json', headers: JSON_HEADERS, body: JSON.stringify(Object.assign({ model: 'Free model', left: 59 }, reply)) });
  });
  await page.route('**/assistant/confirm', async (route) => {
    sent.confirm.push(JSON.parse(route.request().postData() || '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', headers: JSON_HEADERS, body: JSON.stringify({ ok: true, text: 'Saved.' }) });
  });
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);
  return sent;
}

test('assistant: ask a question, get an answer; it knows the open project', async ({ page }) => {
  const sent = await setup(page, [{ reply: 'Building 3 is done. Building 4 is in design this week.' }]);
  await page.locator('#assistantBtn').click();
  const panel = page.locator('#assistantPanel');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.asst-example')).toHaveCount(3);
  await page.screenshot({ path: 'test-results/assistant-empty.png' });
  await panel.locator('#assistantInput').fill('Where is Highland at?');
  await panel.locator('#assistantInput').press('Enter');
  await expect(panel.locator('.asst-assistant .asst-text')).toHaveText('Building 3 is done. Building 4 is in design this week.');
  await expect(panel.locator('.asst-model')).toHaveText('Free model');
  expect(sent.chat[0].messages).toEqual([{ role: 'user', text: 'Where is Highland at?' }]);
  expect(sent.chat[0].context.projectId).toBeTruthy();
  expect(sent.chat[0].token).toBeTruthy();
  // The conversation goes along with the next question.
  await panel.locator('#assistantInput').fill('And building 3?');
  await panel.locator('.asst-send').click();
  await expect(panel.locator('.asst-assistant')).toHaveCount(2);
  expect(sent.chat[1].messages.length).toBe(3);
  // Closing and reopening keeps the conversation; New chat clears it.
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await page.locator('#assistantBtn').click();
  await expect(panel.locator('.asst-user')).toHaveCount(2);
  await panel.locator('#assistantNew').click();
  await expect(panel.locator('.asst-msg')).toHaveCount(0);
});

test('assistant: a change shows as a card and is saved only on Confirm; Cancel changes nothing', async ({ page }) => {
  const action = { id: 'p1', tool: 'update_task_dates', args: { projectId: 'x', jobId: 'y', taskId: 'z', start: '2027-01-04', finish: '2027-01-04', dryRun: false }, summary: 'Highland › 4 F1 › Ext › Deliver: Dec 25–Dec 25 → Jan 4–Jan 4.' };
  const sent = await setup(page, [
    { reply: 'I can move it to Jan 4. Press Confirm to save it.', pending: [action] },
    { reply: 'I can move it to Jan 5. Press Confirm to save it.', pending: [Object.assign({}, action, { id: 'p2' })] },
  ]);
  await page.locator('#assistantBtn').click();
  const panel = page.locator('#assistantPanel');
  await panel.locator('#assistantInput').fill('Push the Highland 4 F1 delivery to Jan 4');
  await panel.locator('#assistantInput').press('Enter');
  const card = panel.locator('.asst-card').first();
  await expect(card).toContainText('Dec 25–Dec 25 → Jan 4–Jan 4');
  await page.screenshot({ path: 'test-results/assistant-confirm.png' });
  expect(sent.confirm.length).toBe(0);
  await card.locator('.asst-confirm').click();
  await expect(card).toContainText('Saved.');
  expect(sent.confirm[0].action).toEqual({ tool: 'update_task_dates', args: action.args });
  await panel.locator('#assistantInput').fill('Actually Jan 5');
  await panel.locator('#assistantInput').press('Enter');
  const card2 = panel.locator('.asst-card').nth(1);
  await card2.locator('.asst-cancel').click();
  await expect(card2).toContainText('Cancelled. Nothing was changed.');
  expect(sent.confirm.length).toBe(1);
});

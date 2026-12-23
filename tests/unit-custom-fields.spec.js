const { test, expect } = require('@playwright/test');
const { APP_URL, WORKER_ORIGIN, seedSession, mockRoomWebSocket } = require('./helpers');

// Custom fields (renderFieldDefHtml/renderCustomFieldsGrid/renderTeamFieldsGrid/
// collectCustomFieldValues) and attachments (renderAttachmentPanel and
// friends) — shared rendering/upload machinery in src/views/board.ts, also
// used by Job Manager's own mirrored grids and attachment panel.

test('renderCustomFieldsGrid: renders a select field\'s real options and a multiselect field from the team roster', async ({ page }) => {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.route(WORKER_ORIGIN + '/users/roster', (route) => {
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: [
      { username: 'alice', displayName: 'Alice' },
      { username: 'bob', displayName: 'Bob' },
    ] }) });
  });
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);

  const cardId = await page.evaluate(() => boardCards[0].id);
  await page.evaluate((id) => openEditCard(id), cardId);
  await expect(page.locator('#cardModal')).toHaveClass(/show/);

  // 'jobType' is a real 'select' field seeded with real default options.
  const jobTypeOptions = await page.locator('#customFieldsGrid select[data-field="jobType"] option').allTextContents();
  expect(jobTypeOptions).toEqual(['Select...', 'New Home', 'Remodel', 'Commercial', 'Addition', 'Service Call']);

  // 'members' is a 'multiselect' field — one of TEAM_FIELD_KEYS, so it
  // renders in the separate #teamFieldsGrid, not #customFieldsGrid — and
  // is lazy-loaded from the roster; give the ensureUserRosterLoaded()
  // promise a moment to resolve and re-render.
  await expect(page.locator('#teamFieldsGrid .cf-multiselect-option')).toHaveCount(2);
  await expect(page.locator('#teamFieldsGrid .cf-multiselect-option').first()).toContainText('Alice');
});

test('card fields: a chosen select value and checked multiselect checkboxes are saved on the card', async ({ page }) => {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.route(WORKER_ORIGIN + '/users/roster', (route) => {
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: [
      { username: 'alice', displayName: 'Alice' },
    ] }) });
  });
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);

  const cardId = await page.evaluate(() => boardCards[0].id);
  await page.evaluate((id) => openEditCard(id), cardId);
  await expect(page.locator('#teamFieldsGrid .cf-multiselect-option')).toHaveCount(1);

  await page.locator('#customFieldsGrid select[data-field="jobType"]').selectOption('Remodel');
  // The checkbox sits inside a collapsed ms-dropdown-panel (see
  // toggleMsDropdown()), so drive it directly rather than through a real
  // click — this test only verifies what the form saves,
  // not the dropdown's own open/close UI.
  await page.locator('#teamFieldsGrid .cf-multiselect-option input[type="checkbox"]').evaluate((el) => {
    el.checked = true;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });

  const values = await page.evaluate((id) => {
    flushCardAutosave();
    return boardCards.find((c) => c.id === id).customFields;
  }, cardId);
  expect(values.jobType).toBe('Remodel');
  expect(values.members).toEqual(['alice']);
});

test('attachments: uploading a file adds it to the panel and persists on the card via autosave', async ({ page }) => {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  let uploadedName = null;
  await page.route(WORKER_ORIGIN + '/attachments/upload*', (route) => {
    uploadedName = new URL(route.request().url()).searchParams.get('name');
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ key: 'attachments/fake-key.txt', name: uploadedName }) });
  });
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);

  const cardId = await page.evaluate(() => boardCards[0].id);
  await page.evaluate((id) => openEditCard(id), cardId);
  await expect(page.locator('#cardModal')).toHaveClass(/show/);
  await expect(page.locator('#attachmentItems')).toContainText('No attachments yet.');

  await page.setInputFiles('#c_attachment_input', {
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: Buffer.from('fake-image-bytes'),
  });

  await expect(page.locator('#attachmentItems .attachment-item')).toHaveCount(1);
  await expect(page.locator('#attachmentItems')).toContainText('photo.png');
  expect(uploadedName).toBe('photo.png');

  await page.evaluate(() => flushCardAutosave());
  const savedAttachments = await page.evaluate((id) => boardCards.find((c) => c.id === id).attachments, cardId);
  expect(savedAttachments).toHaveLength(1);
  expect(savedAttachments[0].key).toBe('attachments/fake-key.txt');
  expect(savedAttachments[0].isImage).toBe(true);
});

test('attachments: too-large a file is rejected before ever uploading', async ({ page }) => {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  let uploadCalled = false;
  await page.route(WORKER_ORIGIN + '/attachments/upload*', (route) => {
    uploadCalled = true;
    route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);

  const cardId = await page.evaluate(() => boardCards[0].id);
  await page.evaluate((id) => openEditCard(id), cardId);

  const tooLarge = await page.evaluate((max) => max + 1, await page.evaluate(() => MAX_ATTACHMENT_SIZE));
  await page.evaluate((size) => {
    const fakeEvent = { target: { files: [{ name: 'huge.pdf', size: size, type: 'application/pdf' }], value: '' } };
    handleAttachmentUpload(fakeEvent);
  }, tooLarge);

  await page.waitForTimeout(200);
  expect(uploadCalled).toBe(false);
  await expect(page.locator('#attachmentItems')).toContainText('No attachments yet.');
});

test('attachments: removing one calls the delete-file endpoint and drops it from the saved card', async ({ page }) => {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  let deletedKey = null;
  await page.route(WORKER_ORIGIN + '/attachments/delete', (route) => {
    deletedKey = route.request().postDataJSON().key;
    route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);

  const cardId = await page.evaluate(() => boardCards[0].id);
  await page.evaluate((id) => {
    const card = boardCards.find((c) => c.id === id);
    card.attachments = [{ id: 1, name: 'old.pdf', size: 100, key: 'attachments/old.pdf' }];
  }, cardId);
  await page.evaluate((id) => openEditCard(id), cardId);
  await expect(page.locator('#attachmentItems .attachment-item')).toHaveCount(1);

  await page.evaluate(() => removeAttachment(1));
  await expect(page.locator('#attachmentItems')).toContainText('No attachments yet.');
  await expect.poll(() => deletedKey).toBe('attachments/old.pdf');

  await page.evaluate(() => flushCardAutosave());
  const savedAttachments = await page.evaluate((id) => boardCards.find((c) => c.id === id).attachments, cardId);
  expect(savedAttachments).toHaveLength(0);
});

test('Manage Fields: adding and removing an option updates fieldOptions and refreshes the open card modal\'s dropdown', async ({ page }) => {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);

  const cardId = await page.evaluate(() => boardCards[0].id);
  await page.evaluate((id) => openEditCard(id), cardId);
  await page.evaluate(() => openManageFields());
  await expect(page.locator('#manageFieldsModal')).toHaveClass(/show/);

  await page.locator('#mf_new_jobType').fill('Custom Deck Build');
  await page.evaluate(() => addFieldOption('jobType'));
  const afterAdd = await page.evaluate(() => fieldOptions.jobType);
  expect(afterAdd).toContain('Custom Deck Build');
  await expect(page.locator('#manageFieldsBody')).toContainText('Custom Deck Build');

  await page.evaluate(() => closeManageFields());
  await expect(page.locator('#manageFieldsModal')).not.toHaveClass(/show/);
  const jobTypeOptionsAfter = await page.locator('#customFieldsGrid select[data-field="jobType"] option').allTextContents();
  expect(jobTypeOptionsAfter).toContain('Custom Deck Build');

  await page.evaluate(() => removeFieldOption('jobType', 'Custom Deck Build'));
  const afterRemove = await page.evaluate(() => fieldOptions.jobType);
  expect(afterRemove).not.toContain('Custom Deck Build');
});

test('Job Folder: not a custom field on screen; the value rides in a hidden input and still saves', async ({ page }) => {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);
  const out = await page.evaluate(() => {
    const def = { key: 'jobFolder', label: 'Job Folder', type: 'link' };
    const box = document.createElement('div');
    box.innerHTML = renderFieldDefHtml(def, 'https://drive.google.com/drive/folders/1E9nGp', () => {}, '');
    return { html: box.innerHTML, value: box.querySelector('input[type="hidden"][data-field="jobFolder"]').value };
  });
  expect(out.value).toBe('https://drive.google.com/drive/folders/1E9nGp');
  expect(out.html).not.toContain('Job Folder');
  expect(out.html).not.toContain('<a');
});

const FOLDERS = [
  { name: '2655 - ExcSawatzke', customer: 'Bludorn Builders', year: 2026, po: '2655', link: 'https://drive.google.com/drive/folders/1SawatzkeAbcdef' },
  { name: '2641-Highland Apartments 3', customer: 'Bludorn Builders', year: 2026, po: '2641', link: 'https://drive.google.com/drive/folders/1HighlandAbcdef' },
];

async function openFirstJob(page) {
  await seedSession(page, { role: 'admin' });
  await page.route(WORKER_ORIGIN + '/hub/folders', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ folders: FOLDERS }) }));
  await mockRoomWebSocket(page);
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);
  const jobId = await page.evaluate(() => jobs.find((j) => !j.phases || !j.phases.length).id);
  await page.evaluate((id) => editJob(id), jobId);
  await expect(page.locator('#formArea')).toHaveClass(/open/);
  return jobId;
}
const savedFolder = (page, jobId) => page.evaluate((id) => {
  const card = boardCards.find((c) => c.jobId === id && !c.phaseId);
  return card && card.customFields && card.customFields.jobFolder;
}, jobId);

test('Job Folder: the link button next to Duplicate picks the folder from the list; the folder button opens it; the job saves it', async ({ page }) => {
  const jobId = await openFirstJob(page);
  const open = page.locator('#jobFolderOpenBtn');
  await expect(open).toBeHidden();
  await expect(page.locator('#jmCustomFieldsGrid')).not.toContainText('Job Folder');

  await page.locator('#jobFolderLinkBtn').click();
  await expect(page.locator('#folderLinkModal')).toHaveClass(/show/);
  await expect(page.locator('.folder-link-row')).toHaveCount(2);
  await page.locator('#folderLinkSearch').fill('sawatzke');
  await expect(page.locator('.folder-link-row')).toHaveCount(1);
  await page.locator('.folder-link-row').click();
  await expect(page.locator('#folderLinkModal')).not.toHaveClass(/show/);

  await expect(open).toBeVisible();
  await expect(open).toHaveAttribute('href', 'https://drive.google.com/drive/folders/1SawatzkeAbcdef');
  await expect(open).toHaveAttribute('target', '_blank');
  await expect(open).toHaveAttribute('rel', /noopener/);
  await page.evaluate(() => flushAutoSaveJobForm());
  expect(await savedFolder(page, jobId)).toBe('https://drive.google.com/drive/folders/1SawatzkeAbcdef');

  // Remove link clears it
  await page.locator('#jobFolderLinkBtn').click();
  await expect(page.locator('.folder-link-row.is-current')).toContainText('ExcSawatzke');
  await page.locator('#folderLinkRemoveBtn').click();
  await expect(open).toBeHidden();
  await page.evaluate(() => flushAutoSaveJobForm());
  expect(await savedFolder(page, jobId)).toBe('');
});

test('Job Folder: a pasted Drive link is used; something that isn\'t a web link is refused', async ({ page }) => {
  const jobId = await openFirstJob(page);
  await page.locator('#jobFolderLinkBtn').click();
  await page.locator('#folderLinkPaste').fill('G:/Jobs/2026/some folder');
  await page.locator('#folderLinkUseBtn').click();
  await expect(page.locator('#folderLinkError')).toBeVisible();
  await expect(page.locator('#folderLinkModal')).toHaveClass(/show/);
  await page.locator('#folderLinkPaste').fill('https://drive.google.com/drive/folders/1PastedAbcdef');
  await page.locator('#folderLinkUseBtn').click();
  await expect(page.locator('#jobFolderOpenBtn')).toHaveAttribute('href', 'https://drive.google.com/drive/folders/1PastedAbcdef');
  await page.evaluate(() => flushAutoSaveJobForm());
  expect(await savedFolder(page, jobId)).toBe('https://drive.google.com/drive/folders/1PastedAbcdef');
});

test('Job Folder: a board card shows a folder icon that opens the folder, never the address', async ({ page }) => {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);
  const cardId = await page.evaluate(() => {
    const card = boardCards[0];
    card.customFields = Object.assign({}, card.customFields, { jobFolder: 'https://drive.google.com/drive/folders/1CardAbcdef' });
    switchTab('board');
    renderBoard();
    return String(card.id);
  });
  const el = page.locator('.board-card[data-id="' + cardId + '"]');
  await expect(el.locator('a.board-card-folder')).toHaveAttribute('href', 'https://drive.google.com/drive/folders/1CardAbcdef');
  await expect(el).not.toContainText('drive.google.com');
  await expect(el).not.toContainText('Job Folder');
});

test('Job Folder: the Jobs list menu opens the folder, or offers to link one', async ({ page }) => {
  const jobId = await openFirstJob(page);
  await page.evaluate(() => cancelEdit());
  await page.evaluate(() => toggleJobRail()); // the Jobs list is closed until opened
  const name = await page.evaluate((id) => jobs.find((j) => j.id === id).name, jobId);
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const card = page.locator('#jobList .job-card').filter({ has: page.locator('.job-card-title', { hasText: new RegExp('^' + esc + '$') }) }).first();
  // the Jobs list slides open and re-renders; open the menu again if a re-render closed it
  await expect(async () => {
    if (!(await page.locator('.job-card-menu').count())) await card.locator('.job-card-menu-btn').click();
    await expect(page.locator('.job-card-menu-item').first()).toHaveText('Link job folder…', { timeout: 1000 });
  }).toPass();
  await page.locator('.job-card-menu-item').first().click();
  await expect(page.locator('#folderLinkModal')).toHaveClass(/show/);
  await page.locator('#folderLinkSearch').fill('highland');
  await page.locator('.folder-link-row').click();
  await page.evaluate(() => flushAutoSaveJobForm());
  expect(await savedFolder(page, jobId)).toBe('https://drive.google.com/drive/folders/1HighlandAbcdef');

  // The first request in a popup bypasses routes on the opener.
  await page.context().route('https://drive.google.com/**', (route) => route.fulfill({ status: 200, body: 'drive' }));
  // the Jobs list slides open and re-renders; open the menu again if a re-render closed it
  await expect(async () => {
    if (!(await page.locator('.job-card-menu').count())) await card.locator('.job-card-menu-btn').click();
    await expect(page.locator('.job-card-menu-item').first()).toHaveText('Open job folder', { timeout: 1000 });
  }).toPass();
  const popup = page.waitForEvent('popup');
  await page.locator('.job-card-menu-item').first().click();
  expect((await popup).url()).toBe('https://drive.google.com/drive/folders/1HighlandAbcdef');
});

test('Job Folder: the card window has only the folder button; the job window has the link button beside its title', async ({ page }) => {
  await openFirstJob(page);
  expect(await page.evaluate(() => {
    const t = document.getElementById('formTitle');
    return t.nextElementSibling && t.nextElementSibling.id;
  })).toBe('jobFolderLinkBtn');
  expect(await page.evaluate(() => !!document.querySelector('.title-actions #duplicateJobBtn + #jobFolderOpenBtn'))).toBe(true);
  await expect(page.locator('#cardFolderLinkBtn')).toHaveCount(0);
  await expect(page.locator('#cardFolderOpenBtn')).toHaveCount(1);
});

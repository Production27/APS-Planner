// The window for one card: its fields, attachments and saving as you type. What it
// shares with the job form is in custom-fields.ts and attachments.ts.
import type { BoardCard, Job, Phase } from '../core/types';
import { findJob } from '../core/models';
import { refreshFolderButtons } from './job-folder';
import { createAutosaveController, newFieldEdits, applyFieldEdits, noteFieldEdit } from '../utils/autosave';
import { openModal, closeModal, showToast, isPanelActive } from '../utils/ui';
import { hasMinTier } from '../auth/permissions';
import { sendTidied } from '../sync/server-copy';
import { logActivity, deleteCardFromShared } from '../sync/outbound';
import { archiveJob, renderJobList } from './job-list';
import { refreshJobFormIfOpen } from './job-form';
import { CUSTOM_FIELD_DEFS, TEAM_FIELD_KEYS, renderFieldDefHtml } from './custom-fields';
import {
  type AttachmentPanelConfig, type Attachment, renderAttachmentPanel, handleAttachmentPanelUpload,
  removeAttachmentPanelItem,
} from './attachments';
import { saveBoardCards, applyPermissionGating } from '../app/project';
import { renderCalendar } from './calendar';
import { renderGantt } from './gantt';
import { moveCardToColumn } from './board-drag';
import { isCardVisibleToMe } from './board-cards';
import { renderBoard } from './board';

// ===== CARD MODAL =====

// A card's title doesn't own its own value — if it's linked to a job or
// phase, the title IS that job/phase's real name, and editing it here
// renames the job/phase directly rather than storing a separate copy
// that could drift out of sync.
function resolveCardNameTarget(card: BoardCard): { type: 'card' } | { type: 'job'; job: Job } | { type: 'phase'; job: Job; phase: Phase } {
  const job = card.jobId ? jobs.find((j) => j.id === card.jobId) : null;
  if (!job) return { type: 'card' };
  if (job.phases && job.phases.length) {
    const phase = job.phases.find((p) => p.id === (card.phaseId || null));
    if (phase) return { type: 'phase', job: job, phase: phase };
  }
  return { type: 'job', job: job };
}

// The card the modal shows, and the attachments listed in it.
let editingCardId: string | null = null;

let draftAttachments: unknown[] = [];

export function openEditCard(id: string): void {
  // Flush whatever card this modal was previously open on (defensive —
  // normally you close before opening another).
  flushCardAutosave();
  const card = boardCards.find((c) => String(c.id) === String(id));
  if (!card) return;
  // Defense-in-depth matching renderBoard()'s own isCardVisibleToMe()
  // filter — this function resolves a card straight by id with no job
  // lookup otherwise, so a stale reference or direct call would bypass
  // the board's render-time hide entirely without this.
  if (!isCardVisibleToMe(card)) return;
  editingCardId = card.id;
  cardEdits = newCardEdits();
  setCardTitleHint(false);
  draftAttachments = JSON.parse(JSON.stringify(card.attachments || []));
  document.getElementById('cardModalTitle')!.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" style="vertical-align:-3px;margin-right:3px" xmlns="http://www.w3.org/2000/svg"><path d="M4 20l1-4.5L15.5 5 19 8.5 8.5 19 4 20z" fill="#f0ad4e"/><path d="M15.5 5L19 8.5" stroke="#fff" stroke-width="1"/></svg> Edit Card';
  (document.getElementById('cardDeleteBtn') as HTMLElement).style.display = 'inline-flex';
  // Archive the card's job (archiving is per job, so a multi-phase job's
  // other cards go with it), with the same 10-second Undo as the job form.
  const archiveBtn = document.getElementById('cardArchiveBtn') as HTMLButtonElement;
  const archiveJobFound = card.jobId ? findJob(card.jobId) : null;
  archiveBtn.style.display = archiveJobFound && !archiveJobFound.job.archived && !archiveJobFound.job.isLinkedReference ? 'inline-flex' : 'none';
  archiveBtn.title = archiveJobFound && (archiveJobFound.job.phases || []).length > 1 ? 'Archive the whole job, all its phases' : 'Archive this job';
  archiveBtn.onclick = function () {
    if (!archiveJobFound) return;
    const jobId = archiveJobFound.job.id;
    closeCardModal();
    archiveJob(jobId);
  };
  const nameTarget = resolveCardNameTarget(card);
  const titleLabel = document.getElementById('c_title_label')!;
  if (nameTarget.type === 'phase') {
    titleLabel.textContent = 'Phase Name *';
    (document.getElementById('c_title') as HTMLInputElement).value = nameTarget.phase.name;
  } else if (nameTarget.type === 'job') {
    titleLabel.textContent = 'Job Name *';
    (document.getElementById('c_title') as HTMLInputElement).value = nameTarget.job.name;
  } else {
    titleLabel.textContent = 'Title *';
    (document.getElementById('c_title') as HTMLInputElement).value = card.title || '';
  }
  (document.getElementById('c_due') as HTMLInputElement).value = card.due || '';
  const colSelect = document.getElementById('c_column') as HTMLSelectElement;
  colSelect.innerHTML = '';
  BOARD_COLUMNS.forEach((col) => {
    const opt = document.createElement('option');
    opt.value = col.id;
    opt.textContent = col.label;
    colSelect.appendChild(opt);
  });
  colSelect.value = card.column;
  colSelect.onchange = () => {
    moveCardToColumn(card.id, colSelect.value);
    // Declined (e.g. open checklist items) — show where it really is.
    const now = boardCards.find((c) => c.id === card.id);
    if (now) colSelect.value = now.column;
  };
  renderCustomFieldsGrid(card.customFields || {});
  renderTeamFieldsGrid(card.customFields || {});
  renderAttachments();
  openModal('cardModal');
}

export function closeCardModal(): void {
  // Flush while the modal is still marked open and editingCardId is still
  // valid — autoSaveCardForm() bails out once either isn't true.
  flushCardAutosave();
  closeModal('cardModal', function () {
    editingCardId = null;
    cardEdits = newCardEdits();
    setCardTitleHint(false);
    draftAttachments = [];
  });
}

// ===== CARD MODAL AUTOSAVE =====
// Replaces the old explicit "Save Card" button. This modal only ever
// opens via openEditCard() now — the Board's old "+ Add a card"/"+ New
// Job" buttons are both gone, and jobs are only ever created from Job
// Manager's own "+ Add Job" — so there's no standalone-card-creation
// path left; editingCardId is always set while this is open.
const cardAutosave = createAutosaveController(function () { autoSaveCardForm(); }, 500);

function scheduleCardAutosave(): void { cardAutosave.schedule(); }

export function flushCardAutosave(): void { cardAutosave.flush(); }

function cancelPendingCardAutosave(): void {
  cardAutosave.cancel();
  cardEdits = newCardEdits();
}

// What has been changed in this window and not saved yet. autoSaveCardForm()
// writes these and nothing else.
interface CardEdits { title?: string; due?: string; fields: ReturnType<typeof newFieldEdits>; }

function newCardEdits(): CardEdits { return { fields: newFieldEdits() }; }

let cardEdits: CardEdits = newCardEdits();

function setCardTitleHint(show: boolean): void {
  const hint = document.getElementById('c_title_hint');
  if (hint) hint.style.display = show ? 'block' : 'none';
}

function autoSaveCardForm(): void {
  if (!document.getElementById('cardModal')!.classList.contains('show')) return;
  if (editingCardId == null) return;
  const edits = cardEdits;
  cardEdits = newCardEdits();
  if (!hasMinTier('editor')) return;
  const idx = boardCards.findIndex((c) => c.id === editingCardId);
  if (idx < 0) {
    showToast('This card is no longer on the board, so the last change was not saved', 'error');
    return;
  }

  const stored = boardCards[idx];
  const cardData: Partial<BoardCard> = {};
  if (edits.due !== undefined && edits.due !== (stored.due || '')) cardData.due = edits.due;
  const storedFields = stored.customFields || {};
  const fields = applyFieldEdits(storedFields, edits.fields);
  if (fields !== storedFields) cardData.customFields = fields;

  // The Title field doesn't own its own value — see resolveCardNameTarget()'s
  // own comment. Renaming here writes straight to the job/phase; the next
  // ensureJobHasCards() pass (inside saveBoardCards() below) re-derives
  // card.title from that, so cardData.title is only ever set in the
  // defensive no-job fallback where there's nothing else to rename.
  let renamedJobOrPhase = false;
  if (edits.title !== undefined) {
    const title = edits.title.trim();
    setCardTitleHint(!title);
    if (title) { // never blank out an already-saved title
      const nameTarget = resolveCardNameTarget(stored);
      if (nameTarget.type === 'phase') {
        if (nameTarget.phase.name !== title) { nameTarget.phase.name = title; renamedJobOrPhase = true; }
      } else if (nameTarget.type === 'job') {
        if (nameTarget.job.name !== title) { nameTarget.job.name = title; renamedJobOrPhase = true; }
      } else if (stored.title !== title) {
        cardData.title = title;
      }
    }
  }
  if (!renamedJobOrPhase && !Object.keys(cardData).length) return;

  boardCards[idx] = Object.assign({}, stored, cardData);
  const savedCard = boardCards[idx];

  saveBoardCards();
  logActivity('updated card "' + savedCard.title + '"');
  if (isPanelActive('board')) renderBoard();
  // This card's job might already be open in Job Manager — without this its
  // description/due/custom fields/checklist/attachments would keep showing
  // whatever was there when that form was first opened.
  if (savedCard.jobId) refreshJobFormIfOpen(savedCard.jobId);
  // A job/phase rename shows up in more places than just the Board — same
  // refresh set autoSaveJobForm() runs after its own name edits.
  if (renamedJobOrPhase) {
    renderJobList();
    if (isPanelActive('gantt')) renderGantt();
    if (isPanelActive('calendar')) renderCalendar();
  }
}

// Attached once at init, same reasoning as initJobFormAutosaveListeners:
// addEventListener-based listeners never fire from openEditCard()'s
// programmatic `.value = ...` population, only from real user input.
export function initCardFormAutosaveListeners(): void {
  const titleEl = document.getElementById('c_title') as HTMLInputElement;
  titleEl.addEventListener('input', function () {
    setCardTitleHint(!titleEl.value.trim());
    cardEdits.title = titleEl.value;
    scheduleCardAutosave();
  });
  const dueEl = document.getElementById('c_due') as HTMLInputElement;
  dueEl.addEventListener('change', function () { cardEdits.due = dueEl.value; scheduleCardAutosave(); });

  const onField = function (e: Event) { if (noteFieldEdit(cardEdits.fields, e)) scheduleCardAutosave(); };
  ['customFieldsGrid', 'teamFieldsGrid'].forEach(function (id) {
    const grid = document.getElementById(id)!;
    grid.addEventListener('input', onField);
    grid.addEventListener('change', onField);
  });

  document.getElementById('cardModal')!.addEventListener('focusout', flushCardAutosave);
}

export function deleteCardFromModal(): void {
  // Defense-in-depth — its trigger button is already data-min-tier gated,
  // but delete is irreversible enough to warrant a second check here.
  if (!hasMinTier('editor')) return;
  if (editingCardId == null) return;
  // Cancel (not flush) — the card is about to be gone, nothing left to save.
  cancelPendingCardAutosave();
  const card = boardCards.find((c) => c.id === editingCardId);
  if (card) logActivity('deleted card "' + card.title + '"');
  const cardId = editingCardId;
  boardCards = boardCards.filter((c) => c.id !== editingCardId);
  deleteCardFromShared(activeProjectId, cardId);
  saveBoardCards();
  // The job gets a fresh card in its place.
  if (activeProjectId && card && card.jobId) sendTidied(activeProjectId, new Set([String(card.jobId)]));
  renderBoard();
  closeCardModal();
  showToast('Card deleted', 'info');
}

// ===== CARD MODAL: CUSTOM FIELDS =====

function renderCustomFieldsGrid(values: Record<string, unknown>): void {
  values = values || {};
  const grid = document.getElementById('customFieldsGrid')!;
  const defs = CUSTOM_FIELD_DEFS.filter((d) => TEAM_FIELD_KEYS.indexOf(d.key) === -1);
  grid.innerHTML = defs.map((def) => renderFieldDefHtml(def, values[def.key] || '', redrawCardFields, '')).join('');
  refreshFolderButtons(); // the folder / link buttons in the card window's title (job-folder.ts)
  applyPermissionGating(); // rebuilt on every card-modal open, outside renderAll()'s own sweep
}

// Project Manager / Project Lead-Foreman / Members — split out of Custom
// Fields into their own "Team" section (still CUSTOM_FIELD_DEFS entries,
// still stored under the same card.customFields keys — see
// TEAM_FIELD_KEYS).
function renderTeamFieldsGrid(values: Record<string, unknown>): void {
  values = values || {};
  const grid = document.getElementById('teamFieldsGrid');
  if (!grid) return;
  const defs = CUSTOM_FIELD_DEFS.filter((d) => TEAM_FIELD_KEYS.indexOf(d.key) !== -1);
  grid.innerHTML = defs.map((def) => renderFieldDefHtml(def, values[def.key] || '', redrawCardTeamFields, '')).join('');
  applyPermissionGating();
}

// The open card's stored fields, with anything not saved yet on top.
function currentCardFields(): Record<string, unknown> {
  const card = boardCards.find((c) => c.id === editingCardId);
  return applyFieldEdits((card && card.customFields) || {}, cardEdits.fields);
}

export function redrawCardTeamFields(): void { if (editingCardId != null) renderTeamFieldsGrid(currentCardFields()); }

export function redrawCardFields(): void {
  if (editingCardId == null) return;
  renderCustomFieldsGrid(currentCardFields());
  redrawCardTeamFields();
}

// ===== CARD MODAL: ATTACHMENTS =====

const CARD_ATTACHMENT_PANEL_CONFIG: AttachmentPanelConfig = {
  draftArrayGetter: function () { return draftAttachments as Attachment[]; },
  draftArraySetter: function (arr) { draftAttachments = arr; },
  containerId: 'attachmentItems',
  removeHandlerName: 'removeAttachment',
  getTarget: function () { return editingCardId == null ? null : { projectId: activeProjectId as string, cardId: editingCardId }; },
};

// The card window's list, when it is this card that is open.
export function refreshCardAttachmentsIfOpen(card: BoardCard): void {
  if (editingCardId !== card.id) return;
  draftAttachments = (card.attachments || []).slice();
  renderAttachments();
}

function renderAttachments(): void { renderAttachmentPanel(CARD_ATTACHMENT_PANEL_CONFIG); }

export function handleAttachmentUpload(e: Event): void { handleAttachmentPanelUpload(e, CARD_ATTACHMENT_PANEL_CONFIG); }

export function removeAttachment(id: number | string): void { removeAttachmentPanelItem(id, CARD_ATTACHMENT_PANEL_CONFIG); }

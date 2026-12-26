// Dragging cards and columns on the Board.
import type { BoardColumn, BoardCard } from '../core/types';
import { setCardColumn } from '../core/jobs';
import { showToast } from '../utils/ui';
import { logActivity } from '../sync/outbound';
import { confirmChecklistBeforeMove } from './checklist';
import { saveBoardColumns, saveBoardCards } from '../app/project';
import { renderBoard } from './board';

// ===== BOARD: COLUMN DRAG & DROP =====

// Where the dragged board stood, to put it back when the drag is cancelled.
// Left where it was, the wrong order stayed on screen and the next reorder
// saved it.
let colOrigin: { node: HTMLElement; next: ChildNode | null } | null = null;

export function handleColumnDragStart(e: DragEvent): void {
  const target = e.target as HTMLElement;
  // Don't drag if clicking the delete button
  if (target.closest('.board-col-settings-btn') || target.closest('.board-col-settings-dropdown')) {
    e.preventDefault();
    return;
  }
  const header = target.closest('.board-column-header') as HTMLElement | null;
  if (!header) {
    e.preventDefault();
    return;
  }
  const colEl = header.closest('.board-column') as HTMLElement;
  colOrigin = { node: colEl, next: colEl.nextSibling };
  draggedColId = colEl.dataset.column || null;
  e.dataTransfer!.setData('text/col-id', draggedColId || '');
  e.dataTransfer!.effectAllowed = 'move';

  // Use the whole column as the drag ghost image
  const rect = colEl.getBoundingClientRect();
  const clone = colEl.cloneNode(true) as HTMLElement;
  clone.style.position = 'fixed';
  clone.style.top = '-9999px';
  clone.style.left = '-9999px';
  clone.style.width = rect.width + 'px';
  clone.style.opacity = '1';
  clone.classList.remove('dragging-col');
  document.body.appendChild(clone);
  e.dataTransfer!.setDragImage(clone, e.clientX - rect.left, e.clientY - rect.top);
  setTimeout(() => clone.remove(), 0);

  setTimeout(() => colEl.classList.add('dragging-col'), 0);
}

export function handleColumnDragEnd(e: DragEvent): void {
  if (colOrigin) {
    const { node, next } = colOrigin;
    colOrigin = null;
    if (node.parentElement) node.parentElement.insertBefore(node, next && next.parentNode === node.parentElement ? next : null);
  }
  const target = e.target as HTMLElement;
  const header = target.closest('.board-column-header');
  if (header) {
    const colEl = header.closest('.board-column');
    if (colEl) colEl.classList.remove('dragging-col');
  }
  document.querySelectorAll('.board-column').forEach((c) => c.classList.remove('drag-over-col'));
  draggedColId = null;
}

export function handleColumnReorderOver(e: DragEvent): void {
  e.preventDefault();
  if (draggedCardId && e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  if (!draggedColId) return;
  const colEl = (e.currentTarget as HTMLElement).closest('.board-column') as HTMLElement | null;
  if (!colEl || colEl.dataset.column === draggedColId) return;
  colEl.classList.add('drag-over-col');
  e.dataTransfer!.dropEffect = 'move';

  const wrapper = document.getElementById('boardWrapper')!;
  const afterCol = getDragAfterColumn(wrapper, e.clientX);
  const draggedEl = document.querySelector('.board-column[data-column="' + draggedColId + '"]');
  if (!draggedEl) return;
  if (afterCol == null) {
    wrapper.insertBefore(draggedEl, document.getElementById('addColumnContainer'));
  } else {
    wrapper.insertBefore(draggedEl, afterCol);
  }
}

export function handleColumnReorderLeave(e: DragEvent): void {
  const currentTarget = e.currentTarget as HTMLElement;
  if (currentTarget === e.target || currentTarget.contains(e.relatedTarget as Node)) {
    currentTarget.classList.remove('drag-over-col');
  }
}

export function handleColumnReorderDrop(e: DragEvent): void {
  if (draggedCardId) {
    const body = (e.currentTarget as HTMLElement).querySelector<HTMLElement>('.board-column-body');
    if (body) handleColumnDrop(e, body);
    return;
  }
  if (!draggedColId) return;
  colOrigin = null;
  e.preventDefault();
  document.querySelectorAll('.board-column').forEach((c) => c.classList.remove('drag-over-col'));
  syncColumnsFromDOM();
}

function getDragAfterColumn(container: HTMLElement, x: number): Element | null {
  const cols = [...container.querySelectorAll('.board-column:not(.dragging-col)')];
  return cols.reduce(
    (closest: { offset: number; element: Element | null }, child) => {
      const box = child.getBoundingClientRect();
      const offset = x - box.left - box.width / 2;
      if (offset < 0 && offset > closest.offset) return { offset: offset, element: child };
      return closest;
    },
    { offset: Number.NEGATIVE_INFINITY, element: null }
  ).element;
}

// Menu alternative to dragging a board's header (A5). Keeps keyboard focus
// on that board's ⋮ button afterward so the next Move is one Enter away.
export function moveBoardColumn(colId: string, delta: number, event?: Event): void {
  if (event) event.stopPropagation();
  const idx = BOARD_COLUMNS.findIndex((c) => c.id === colId);
  const to = idx + delta;
  if (idx === -1 || to < 0 || to >= BOARD_COLUMNS.length) return;
  const cols = BOARD_COLUMNS.slice();
  const [col] = cols.splice(idx, 1);
  cols.splice(to, 0, col);
  BOARD_COLUMNS = cols;
  saveBoardColumns();
  logActivity('moved board "' + col.label + '" ' + (delta < 0 ? 'left' : 'right'));
  renderBoard();
  showToast('Board "' + col.label + '" moved ' + (delta < 0 ? 'left' : 'right'), 'success');
  const btn = document.querySelector('.board-column[data-column="' + colId + '"] .board-col-settings-btn') as HTMLElement | null;
  if (btn) btn.focus();
}

function syncColumnsFromDOM(): void {
  const wrapper = document.getElementById('boardWrapper')!;
  const orderedIds = [...wrapper.querySelectorAll('.board-column')].map((el) => (el as HTMLElement).dataset.column);
  const newColumns: BoardColumn[] = [];
  orderedIds.forEach((id) => {
    const col = BOARD_COLUMNS.find((c) => c.id === id);
    if (col) newColumns.push(col);
  });
  // Append any missing columns (shouldn't happen, but safety)
  BOARD_COLUMNS.forEach((c) => { if (!orderedIds.includes(c.id)) newColumns.push(c); });
  BOARD_COLUMNS = newColumns;
  saveBoardColumns();
  logActivity('reordered boards');
  renderBoard();
  showToast('Board reordered', 'success');
}

// ===== BOARD: DRAG & DROP =====

// A drag preview temporarily moves a Preact-owned node. Return it to its
// original position before reconciliation, including on Esc or a declined move.
let cardOrigin: { node: HTMLElement; parent: HTMLElement; next: ChildNode | null } | null = null;

function restoreCardPreview(): void {
  dragOverLatestEvent = null;
  if (!cardOrigin) return;
  const { node, parent, next } = cardOrigin;
  cardOrigin = null;
  node.classList.remove('dragging');
  if (node.isConnected && parent.isConnected) parent.insertBefore(node, next?.parentNode === parent ? next : null);
}

export function handleCardDragStart(e: DragEvent): void {
  e.stopPropagation();
  const target = e.currentTarget as HTMLElement;
  cardOrigin = { node: target, parent: target.parentElement!, next: target.nextSibling };
  draggedCardId = target.dataset.id || null;
  e.dataTransfer!.setData('text/plain', target.dataset.id || '');
  e.dataTransfer!.effectAllowed = 'move';
  target.classList.add('dragging');
}

export function handleCardDragEnd(e: DragEvent): void {
  e.stopPropagation();
  restoreCardPreview();
  draggedCardId = null;
  (e.currentTarget as HTMLElement).classList.remove('dragging');
  document.querySelectorAll('.board-column-body').forEach((b) => b.classList.remove('drag-over'));
  document.querySelectorAll('.board-column').forEach((c) => c.classList.remove('card-drag-over'));
}

// The reposition-while-dragging work below (getDragAfterElement's
// getBoundingClientRect() over every card in the column, then an
// insertBefore/appendChild) is rAF-coalesced -- native dragover can fire
// far more often than this can usefully repaint, same reason every other
// drag handler on the Board is throttled this way. Not cached across
// ticks (unlike the Gantt/Calendar bar-drag fixes) since the cards this
// reads the position of are the SAME ones insertBefore/appendChild just
// reordered — recomputing fresh each rAF tick (instead of on every raw
// event) is what makes this safe: never stale, just not redone dozens of
// times a second for no visual benefit.
//
// Private to this module (unlike BOARD_COLUMNS/draggedCardId/etc. above)
// — nothing outside this exact drag-over pipeline ever reads these, so
// there's no need to expose them as `window` globals the way the
// cross-file state above needs to be.
let dragOverRafPending = false;

let dragOverLatestEvent: { body: HTMLElement; clientY: number } | null = null;

export function handleColumnDragOver(e: DragEvent): void {
  if (draggedColId) return; // a board being moved: the board under it handles that
  e.preventDefault();
  e.stopPropagation();
  e.dataTransfer!.dropEffect = 'move';
  const body = e.currentTarget as HTMLElement;
  body.classList.add('drag-over');
  const col = body.closest('.board-column');
  if (col) col.classList.add('card-drag-over');

  dragOverLatestEvent = { body: body, clientY: e.clientY };
  if (dragOverRafPending) return;
  dragOverRafPending = true;
  requestAnimationFrame(function () {
    dragOverRafPending = false;
    if (dragOverLatestEvent) applyColumnDragOver(dragOverLatestEvent.body, dragOverLatestEvent.clientY);
  });
}

function applyColumnDragOver(body: HTMLElement, clientY: number): void {
  const dragging = document.querySelector('.board-card.dragging');
  if (!dragging) return;
  // Only move if not already in this body
  if (dragging.parentElement === body) {
    const afterEl = getDragAfterElement(body, clientY);
    if (afterEl == null) {
      if (body.lastElementChild !== dragging) body.appendChild(dragging);
    } else {
      if (afterEl !== dragging) body.insertBefore(dragging, afterEl);
    }
  } else {
    const afterEl = getDragAfterElement(body, clientY);
    if (afterEl == null) body.appendChild(dragging);
    else body.insertBefore(dragging, afterEl);
  }
}

export function handleColumnDragLeave(e: DragEvent): void {
  const currentTarget = e.currentTarget as HTMLElement;
  if (currentTarget === e.target) {
    currentTarget.classList.remove('drag-over');
    const col = currentTarget.closest('.board-column');
    if (col) col.classList.remove('card-drag-over');
  }
}

// A drop into a hideFromSchedule board (Bid/Invoiced-style — no
// meaningful dates of its own) doesn't need a temporary 24h override:
// deriveColumnForTasks() already treats sitting in a hideFromSchedule
// board as a freely-chosen, indefinite holding spot on its own (until
// today reaches an actually-scheduled task's date range). Setting one
// anyway would just show a misleading "resumes in 24h" badge for a
// placement that isn't actually time-limited.
function dropNeedsManualOverride(targetColumnId: string): boolean {
  const targetCol = BOARD_COLUMNS.find((c) => c.id === targetColumnId);
  return !(targetCol && targetCol.hideFromSchedule);
}

// What a person moving a card to another column does to it, by drag or by the
// phone's column menu. Returns the column's name.
function moveCardByHand(card: BoardCard, targetColumnId: string): string {
  const targetCol = BOARD_COLUMNS.find((c) => c.id === targetColumnId);
  const label = targetCol ? targetCol.label : targetColumnId;
  setCardColumn(card, targetColumnId);
  if (card.jobId) {
    // Job-linked cards are normally auto-positioned by date; a manual
    // move overrides that for 24 hours, or until the job's dates are
    // re-saved (see autoSaveJobForm()), whichever comes first — unless
    // the target is a hideFromSchedule board, which doesn't need one.
    if (dropNeedsManualOverride(targetColumnId)) {
      card.manualColumn = targetColumnId;
      card.manualColumnUntil = Date.now() + 24 * 60 * 60 * 1000;
    } else {
      card.manualColumn = null;
      card.manualColumnUntil = null;
    }
    logActivity('manually moved "' + card.title + '" to "' + label + '"');
  }
  return label;
}

export function handleColumnDrop(e: DragEvent, body = e.currentTarget as HTMLElement): void {
  if (draggedColId) return;
  e.preventDefault();
  e.stopPropagation();
  // The actual drop target wins over a queued preview in another column.
  if (draggedCardId && cardOrigin) applyColumnDragOver(body, e.clientY);
  const next = cardOrigin?.node.nextElementSibling as HTMLElement | null;
  const previous = cardOrigin?.node.previousElementSibling as HTMLElement | null;
  restoreCardPreview();
  body.classList.remove('drag-over');
  const colEl = body.closest('.board-column');
  if (colEl) colEl.classList.remove('card-drag-over');

  const targetColumnId = body.id.indexOf('col-body-') === 0 ? body.id.slice('col-body-'.length) : null;
  const cardId = draggedCardId;
  draggedCardId = null;
  if (!cardId || !targetColumnId) return;

  const card = boardCards.find((c) => String(c.id) === String(cardId));
  if (!card || !BOARD_COLUMNS.some(c => c.id === targetColumnId)) {
    renderBoard();
    showToast('The card or board was deleted. Nothing changed.', 'error');
    return;
  }
  if (card.column === targetColumnId) {
    syncBoardCardsFromDOM(card, next, previous);
    saveBoardCards();
    renderBoard();
    return;
  }
  if (!confirmChecklistBeforeMove(card)) return;

  moveCardByHand(card, targetColumnId);
  syncBoardCardsFromDOM(card, next, previous);
  saveBoardCards();
  requestAnimationFrame(() => renderBoard());
}

// Touch-friendly equivalent of dropping a card into a different column via
// handleColumnDrop() above — same rules (moveCardByHand()), just triggered from the mobile
// <select> in buildCardProps() instead of a native HTML5 drag, which doesn't
// fire on touchscreens.
export function moveCardToColumn(cardId: string, targetColumnId: string): void {
  const card = boardCards.find((c) => String(c.id) === String(cardId));
  if (!card || card.column === targetColumnId) return;
  if (!confirmChecklistBeforeMove(card)) return;
  const label = moveCardByHand(card, targetColumnId);
  saveBoardCards();
  renderBoard();
  showToast('Moved to "' + label + '"', 'success');
}

function getDragAfterElement(container: HTMLElement, y: number): Element | null {
  const els = [...container.querySelectorAll('.board-card:not(.dragging)')];
  return els.reduce(
    (closest: { offset: number; element: Element | null }, child) => {
      const box = child.getBoundingClientRect();
      const offset = y - box.top - box.height / 2;
      if (offset < 0 && offset > closest.offset) return { offset: offset, element: child };
      return closest;
    },
    { offset: Number.NEGATIVE_INFINITY, element: null }
  ).element;
}

// The DOM is filtered and may lag a teammate's edits. Only use its
// neighbours as insertion points in the complete, current array.
function syncBoardCardsFromDOM(card: BoardCard, next: HTMLElement | null, previous: HTMLElement | null): void {
  const index = (el: HTMLElement | null) => boardCards.findIndex(c =>
    c.column === card.column && String(c.id) === el?.dataset.id);
  const from = boardCards.indexOf(card);
  if (from < 0) return;
  const before = index(next);
  const after = index(previous);
  if (before < 0 && after < 0) return;
  const to = before >= 0 ? before : after + 1;
  boardCards.splice(from, 1);
  boardCards.splice(to > from ? to - 1 : to, 0, card);
}

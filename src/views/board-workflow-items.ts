// The workflow items window, and the color choices it shares with column settings.
import { escapeHtml } from '../utils/html';
import { genId } from '../utils/id';
import { BOARD_COLORS } from '../utils/color';
import { openModal, closeModal, showToast } from '../utils/ui';
import { logActivity } from '../sync/outbound';
import { saveWorkflowItems, saveBoardColumns } from '../app/project';
import { renderBoard } from './board';

// The Board's column colors are Trello's list palette (BOARD_COLORS in
// src/utils/color.ts); a column stores the palette entry's `base`.
export const BOARD_COLOR_PRESETS = BOARD_COLORS.map((c) => c.base);

// ===== WORKFLOW ITEMS =====
// Named groups a board can be assigned to (col.workflowItemId), shown as
// a strip above Board — independent of any column's own label, so the
// same item can span several adjacently-ordered boards. Managed from
// this modal rather than per-column like most other board settings, but
// still stored per-project (same as BOARD_COLUMNS).

export function openWorkflowItemsModal(): void {
  renderWorkflowItemsBody();
  openModal('workflowItemsModal');
}

export function closeWorkflowItemsModal(): void {
  closeModal('workflowItemsModal');
}

// Shared by both color-swatch grids on the Board (column colors and
// workflow-item colors) — real roving tabindex + arrow-key navigation,
// completing the ARIA radiogroup pattern the static `role="radio"`/
// `aria-checked` markup already started. Only the selected swatch is a
// tab stop (tabindex 0); arrow keys move focus (and the roving tab stop)
// among swatches WITHOUT selecting them — Enter/Space (already handled
// below, unchanged from before this fix) is what actually commits a
// choice. This deliberately does NOT match strict native <input
// type="radio"> semantics (where arrow keys select immediately): both
// changeColumnColor() and changeWorkflowItemColor() close the whole
// settings panel as their last step, so auto-selecting on every single
// arrow press would close the picker after the first key press, making
// it impossible to arrow through more than one swatch.
function swatchKeyboardAttrs(selected: boolean): string {
  return ' tabindex="' + (selected ? '0' : '-1') + '" onkeydown="handleColorSwatchKeydown(event)"';
}

export function handleColorSwatchKeydown(event: KeyboardEvent): void {
  const target = event.target as HTMLElement;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    target.click();
    return;
  }
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(event.key) === -1) return;
  event.preventDefault();
  const grid = target.closest('.board-col-color-grid') as HTMLElement | null;
  if (!grid) return;
  const swatches = Array.from(grid.querySelectorAll('.board-col-color-option')) as HTMLElement[];
  const currentIndex = swatches.indexOf(target);
  if (currentIndex === -1) return;
  // A real CSS grid (grid-template-columns: repeat(7, 1fr)) resolves to
  // N space-separated tracks in the computed style — reads the actual
  // column count rather than hardcoding it, so this stays correct if
  // the CSS ever changes.
  const columnCount = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
  let nextIndex = currentIndex;
  if (event.key === 'ArrowLeft') nextIndex = currentIndex - 1;
  else if (event.key === 'ArrowRight') nextIndex = currentIndex + 1;
  else if (event.key === 'ArrowUp') nextIndex = currentIndex - columnCount;
  else if (event.key === 'ArrowDown') nextIndex = currentIndex + columnCount;
  if (nextIndex < 0 || nextIndex >= swatches.length) return;

  swatches[currentIndex].setAttribute('tabindex', '-1');
  swatches[nextIndex].setAttribute('tabindex', '0');
  swatches[nextIndex].focus();
}

function renderWorkflowItemsBody(): void {
  const container = document.getElementById('workflowItemsBody')!;
  // Row layout (not the chip pattern Default Checklist/Custom Fields use
  // elsewhere) since each item needs room for an expandable color picker
  // underneath — reuses the board column ⋮ menu's own color-toggle/
  // panel/grid CSS classes verbatim (same swatch palette, BOARD_COLOR_PRESETS,
  // same click-to-expand interaction), just scoped to #workflowItemsBody
  // instead of a column dropdown.
  const rows = WORKFLOW_ITEMS.map((item) => {
    const swatches = BOARD_COLOR_PRESETS.map((c) => {
      return '<div class="board-col-color-option' + (item.color === c ? ' selected' : '') + '" style="background:' + c + ';" role="radio" aria-checked="' + (item.color === c) + '"' + swatchKeyboardAttrs(item.color === c) + ' onclick="changeWorkflowItemColor(\'' + item.id + '\', \'' + c + '\', event)"></div>';
    }).join('');
    return '<div style="border:1px solid var(--border);border-radius:8px;margin-bottom:6px;overflow:hidden;">' +
      '<div class="board-col-color-toggle" onclick="toggleWorkflowItemColorPanel(\'' + item.id + '\', event)">' +
        '<span style="display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' +
          '<span class="col-color-swatch" id="wfi-swatch-' + item.id + '" style="background:' + item.color + ';flex-shrink:0;"></span>' +
          escapeHtml(item.label) +
        '</span>' +
        '<span style="display:flex;align-items:center;gap:6px;flex-shrink:0;">' +
          '<span class="col-color-arrow" id="wfi-arrow-' + item.id + '">▾</span>' +
          '<button onclick="event.stopPropagation(); removeWorkflowItem(\'' + item.id + '\');" style="border:none;background:none;color:var(--text-light);cursor:pointer;font-size:15px;line-height:1;padding:2px 4px;">×</button>' +
        '</span>' +
      '</div>' +
      '<div class="board-col-color-panel" id="wfi-panel-' + item.id + '">' +
        '<div class="board-col-color-grid" id="wfi-colorgrid-' + item.id + '" role="radiogroup" aria-label="' + escapeHtml(item.label) + ' color">' + swatches + '</div>' +
      '</div>' +
    '</div>';
  }).join('');
  container.innerHTML = '<div class="manage-field-group">' +
    (rows || '<span style="font-size:11px;color:var(--text-light);">No workflow items yet</span>') +
    '<div class="manage-field-add-row">' +
    '<input type="text" id="wfi_new_item" placeholder="Add workflow item..." onkeydown="if(event.key===\'Enter\'){event.preventDefault();addWorkflowItem();}">' +
    '<button class="btn btn-secondary" onclick="addWorkflowItem()">Add</button>' +
    '</div></div>';
}

// Mirrors toggleColColorPanel() (board column ⋮ menu) exactly, scoped to
// this modal instead of a column dropdown so opening one item's picker
// closes any other item's still-open one, not a board's.
export function toggleWorkflowItemColorPanel(itemId: string, event: Event): void {
  event.stopPropagation();
  const panel = document.getElementById('wfi-panel-' + itemId)!;
  const toggle = event.currentTarget as HTMLElement;
  const open = !panel.classList.contains('open');
  document.querySelectorAll('#workflowItemsBody .board-col-color-panel').forEach((p) => p.classList.remove('open'));
  document.querySelectorAll('#workflowItemsBody .board-col-color-toggle').forEach((t) => t.classList.remove('open'));
  if (open) {
    panel.classList.add('open');
    toggle.classList.add('open');
  }
}

export function changeWorkflowItemColor(itemId: string, color: string, event: Event): void {
  event.stopPropagation();
  const item = WORKFLOW_ITEMS.find((i) => i.id === itemId);
  if (!item) return;
  item.color = color;
  saveWorkflowItems();
  logActivity('changed workflow item "' + item.label + '" color');
  renderWorkflowItemsBody();
  renderBoard();
  showToast('Color updated', 'success');
}

export function addWorkflowItem(): void {
  const input = document.getElementById('wfi_new_item') as HTMLInputElement;
  const text = input.value.trim();
  if (!text) return;
  // Cycles through the same swatch palette the board columns draw from, rather than a separate color picker — one less decision for
  // something that'll usually be picked a handful of times total.
  const color = BOARD_COLOR_PRESETS[WORKFLOW_ITEMS.length % BOARD_COLOR_PRESETS.length];
  WORKFLOW_ITEMS.push({ id: genId(), label: text, color: color });
  input.value = '';
  saveWorkflowItems();
  renderWorkflowItemsBody();
  renderBoard();
}

export function removeWorkflowItem(itemId: string): void {
  WORKFLOW_ITEMS = WORKFLOW_ITEMS.filter((i) => i.id !== itemId);
  // Boards that were grouped under the deleted item fall back to showing
  // their own name again — same as any board that was never assigned one.
  BOARD_COLUMNS.forEach((col) => { if (col.workflowItemId === itemId) col.workflowItemId = null; });
  saveWorkflowItems();
  saveBoardColumns();
  renderWorkflowItemsBody();
  renderBoard();
}

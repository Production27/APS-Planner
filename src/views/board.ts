// Draws the Board. The parts live in their own files:
//   board-cards.ts             what a card shows, and who may see it
//   board-workflow-strip.ts    the strip above the Board
// What people do on the Board:
//   board-drag.ts              drag cards and columns
//   board-card-form.ts         open and edit one card
//   board-columns.ts           add, rename and delete a column
//   board-column-settings.ts   a column's menu
//   board-workflow-items.ts    the workflow items window
// Checklists are not part of the Board: see checklist.ts.
import { isFinishedColumn } from '../core/models';
import { syncCardColumns } from '../core/jobs';
import { boardColumnColors, BOARD_COLORS } from '../utils/color';
import { isPanelActive } from '../utils/ui';
import { hasMinTier } from '../auth/permissions';
import { openManageColumnChecklist } from './checklist';
import { computeColumnStalledFloors } from './home';
import { whenUserRosterLoads } from '../app/user-roster';
import { renderBoardCardsInto } from './board-card';
import {
  type BoardColumnChromeProps, type ColorSwatch, type SelectOption, type AddColumnFormProps,
  renderBoardColumnsChromeInto,
} from './board-column-chrome';
import { applyPermissionGating } from '../app/project';
import { DEFAULT_STALLED_AFTER_DAYS } from '../core/constants';
import {
  moveBoardColumn, handleColumnDragStart, handleColumnDragEnd, handleColumnReorderOver,
  handleColumnReorderLeave, handleColumnReorderDrop, handleColumnDragOver, handleColumnDrop,
  handleColumnDragLeave,
} from './board-drag';
import {
  DEFAULT_TASK_DURATION_DAYS, renameBoardColumn, deleteBoardColumn, showAddColumnForm, handleAddColumnKey,
  submitAddColumn, hideAddColumnForm,
} from './board-columns';
import { buildCardProps, isCardFromArchivedJob, isCardVisibleToMe } from './board-cards';
import { handleColorSwatchKeydown } from './board-workflow-items';
import { renderBoardWorkflowStrip } from './board-workflow-strip';
import {
  changeColumnColor, toggleColSettings, toggleColColorPanel, toggleColumnScheduleVisibility,
  toggleColumnScheduleSync, toggleColumnFinishedTrigger, setColumnWorkflowItem,
  toggleColumnAutoAssignChecklist, setColumnChecklistAssignee, setColumnDefaultDuration,
  setColumnStalledThreshold,
} from './board-column-settings';

// Ambient globals this file shares verbatim with other src/ files
// (BOARD_COLUMNS, jobs, saveJobs(), hasMinTier(), etc.) are
// declared once in src/shared-globals.d.ts, not repeated here.
declare global {
  // eslint-disable-next-line no-var
  var fieldOptions: Record<string, string[]>;
}

// ===== BOARD: RENDER =====

// renderBoard() used to rebuild the ENTIRE column structure — every
// header, the ⋮ settings dropdown, the color grid, AND each column's own
// card container (col-body-<id>) — via one big wrapper.innerHTML string,
// unconditionally, on every single call. That's harmless for a manual
// full rebuild, but it's called from ~25 places across the Board files (and
// more elsewhere — calendar.ts, gantt.ts, job-form.ts, job-list.ts,
// app/project.ts) any time ANY card or job data changes, not just when a
// column itself changes. Two real costs: it's wasteful (rebuilding a
// dozen columns' worth of settings-menu markup just because one card
// moved), and it's the same "fresh container every render" trap fixed for
// Gantt's barsLayer (see gantt-grid.ts's getOrCreateGanttGridLayers()) —
// col-body-<id> can't become Preact's to own (see buildCardProps()'s own
// comment) while it's destroyed and recreated on every card move.
//
// The column CHROME (header/dropdown/color-grid) is fully determined by
// BOARD_COLUMNS + WORKFLOW_ITEMS + the roster + the caller's own
// permission tier — never by boardCards (the card data). Stringifying all
// four catches every real change (a column added/removed/reordered/
// renamed/recolored, a workflow item renamed, the roster loading, a
// permission change) without having to hand-track which of the dozen
// individual column-settings mutator functions (board-column-settings.ts) might have touched
// something — missing one there would be a silent stale-chrome bug;
// missing a field here isn't possible, since ANY change anywhere in these
// four inputs changes the string.
interface BoardColumnDom {
  columnEl: HTMLElement;
  bodyEl: HTMLElement;
}

let cachedBoardChromeSignature: string | null = null;

let cachedBoardColumnDoms: Record<string, BoardColumnDom> = {};

function computeBoardChromeSignature(): string {
  return JSON.stringify([
    BOARD_COLUMNS,
    WORKFLOW_ITEMS,
    cachedUserRoster,
    hasMinTier('projectAdmin'),
  ]);
}

// Rebuilds the column chrome from scratch (today's old unconditional
// renderBoard() body, unchanged) and repopulates cachedBoardColumnDoms —
// only called when computeBoardChromeSignature() says something the
// chrome actually reads has changed, or on the very first render.
function rebuildBoardColumnChrome(wrapper: HTMLElement): void {
  // Any real chrome rebuild closes every open settings dropdown/color
  // panel, matching what the old innerHTML-wipe always did (nothing here
  // tracks "which one is open" as real data — see board-column-chrome.tsx's
  // own header comment on why that's fine to leave alone the rest of the
  // time: Preact only touches a prop whose declared value actually
  // changed between renders, so an unrelated column's own rebuild — or
  // this column's own rebuild from a change that doesn't explicitly close
  // it first, like changeColumnColor() — would otherwise leave an
  // open dropdown's externally-added .show/.open class untouched).
  document.querySelectorAll('.board-col-settings-dropdown').forEach((d) => d.classList.remove('show'));
  document.querySelectorAll('.board-col-color-panel').forEach((p) => p.classList.remove('open'));
  document.querySelectorAll('.board-col-color-toggle').forEach((t) => t.classList.remove('open'));

  const columnProps: BoardColumnChromeProps[] = BOARD_COLUMNS.map((col, colIdx) => {
    const colColors = col.color ? boardColumnColors(col.color) : null;
    const colorSwatches: ColorSwatch[] = [
      { color: null, selected: !col.color, onClick: (e: MouseEvent) => changeColumnColor(col.id, '', e) },
      ...BOARD_COLORS.map((c) => ({ color: c.base, name: c.name, selected: col.color === c.base, onClick: (e: MouseEvent) => changeColumnColor(col.id, c.base, e) })),
    ];
    const workflowItemOptions: SelectOption[] = WORKFLOW_ITEMS.map((item) => ({ value: item.id, label: item.label, selected: item.id === col.workflowItemId }));
    const assigneeOptions: SelectOption[] = (cachedUserRoster || []).map((u) => ({ value: u.username, label: u.displayName, selected: u.username === col.checklistAssigneeOverride }));
    return {
      id: col.id,
      label: col.label,
      scheduleDisconnectedIcon: !!col.scheduleDisconnected,
      canManage: hasMinTier('projectAdmin'),
      // Trello's pairing: a light fill with the title in a dark shade of
      // the same color (boardColumnColors()). The same in dark mode, where
      // the columns stay light so the title keeps its contrast. The ⋮
      // button matches the title.
      headerStyle: colColors ? { background: colColors.background, color: colColors.title } : {},
      settingsBtnColor: colColors ? colColors.title : undefined,
      hideFromSchedule: !!col.hideFromSchedule,
      scheduleDisconnected: !!col.scheduleDisconnected,
      isFinishedTrigger: isFinishedColumn(col),
      workflowItemOptions,
      autoAssignChecklist: !!col.autoAssignChecklist,
      assigneeOptions,
      defaultDuration: col.defaultDuration || DEFAULT_TASK_DURATION_DAYS,
      stalledAfterDays: col.stalledAfterDays || DEFAULT_STALLED_AFTER_DAYS,
      colorSwatches,
      onToggleSettings: (e) => toggleColSettings(col.id, e),
      onToggleColorPanel: (e) => toggleColColorPanel(col.id, e),
      onToggleScheduleVisibility: (e) => toggleColumnScheduleVisibility(col.id, e),
      onToggleScheduleSync: (e) => toggleColumnScheduleSync(col.id, e),
      onToggleFinishedTrigger: (e) => toggleColumnFinishedTrigger(col.id, e),
      onSetWorkflowItem: (e) => setColumnWorkflowItem(col.id, (e.currentTarget as HTMLSelectElement).value, e),
      onToggleAutoAssignChecklist: (e) => toggleColumnAutoAssignChecklist(col.id, e),
      onSetChecklistAssignee: (e) => setColumnChecklistAssignee(col.id, (e.currentTarget as HTMLSelectElement).value, e),
      onSetDefaultDuration: (e) => setColumnDefaultDuration(col.id, (e.currentTarget as HTMLInputElement).value, e),
      onSetStalledThreshold: (e) => setColumnStalledThreshold(col.id, (e.currentTarget as HTMLInputElement).value, e),
      onManageChecklist: (e) => openManageColumnChecklist(col.id, e),
      onRename: (e) => renameBoardColumn(col.id, e),
      onDelete: (e) => deleteBoardColumn(col.id, e),
      onMoveLeft: colIdx > 0 ? (e) => moveBoardColumn(col.id, -1, e) : null,
      onMoveRight: colIdx < BOARD_COLUMNS.length - 1 ? (e) => moveBoardColumn(col.id, 1, e) : null,
      // Stable named function references, matched by class/data-*
      // traversal inside each one (see their own definitions in board-drag.ts) —
      // never DOM node identity — so passing them straight through as
      // JSX handlers works exactly like the old addEventListener wiring
      // did.
      onHeaderDragStart: handleColumnDragStart,
      onHeaderDragEnd: handleColumnDragEnd,
      onColumnDragOver: handleColumnReorderOver,
      onColumnDragLeave: handleColumnReorderLeave,
      onColumnDrop: handleColumnReorderDrop,
      onSwatchKeyDown: handleColorSwatchKeydown,
    };
  });

  const addColumnProps: AddColumnFormProps = {
    onShow: showAddColumnForm,
    onKeyDown: handleAddColumnKey,
    onSubmit: submitAddColumn,
    onCancel: hideAddColumnForm,
  };

  renderBoardColumnsChromeInto(wrapper, columnProps, addColumnProps);

  cachedBoardColumnDoms = {};
  BOARD_COLUMNS.forEach((col) => {
    const columnEl = wrapper.querySelector<HTMLElement>('.board-column[data-column="' + col.id + '"]');
    const bodyEl = document.getElementById('col-body-' + col.id);
    if (!columnEl || !bodyEl) return;
    cachedBoardColumnDoms[col.id] = { columnEl, bodyEl };
    // Attached once here, now that bodyEl is the SAME persistent element
    // across future renders (see this function's own header comment) —
    // handleColumnDragOver/Leave/handleColumnDrop are stable named
    // function references, so re-running this on the odd render that
    // DOES rebuild chrome again never double-attaches. This is the CARD
    // drop target (a card landing in this column) — a separate concern
    // from onColumnDragOver/Leave/Drop above, which is the COLUMN itself
    // being reordered.
    bodyEl.addEventListener('dragover', handleColumnDragOver);
    bodyEl.addEventListener('dragleave', handleColumnDragLeave);
    bodyEl.addEventListener('drop', handleColumnDrop);
  });
}

// Grab the Board's empty space and drag to scroll it sideways, instead of
// reaching for the scrollbar. Mouse only (touch already swipes natively).
// Anything with its own mouse behavior (cards and column headers are
// draggable, plus buttons, menus and fields) is left alone, and the pan
// only engages after a few pixels so a plain click still works.
const BOARD_PAN_IGNORE = '.board-card, .board-column-header[draggable="true"], .board-col-settings-dropdown, button, a, input, select, textarea, label, [role="button"], [contenteditable="true"]';

function wireBoardDragPan(wrapper: HTMLElement): void {
  if (wrapper.dataset.dragPan) return;
  wrapper.dataset.dragPan = '1';
  wrapper.addEventListener('pointerdown', function (e: PointerEvent) {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    if ((e.target as Element).closest(BOARD_PAN_IGNORE)) return;
    const startX = e.clientX;
    const startScroll = wrapper.scrollLeft;
    let panning = false;
    const onMove = function (ev: PointerEvent) {
      const dx = ev.clientX - startX;
      if (!panning && Math.abs(dx) < 4) return;
      if (!panning) {
        panning = true;
        wrapper.classList.add('board-panning');
        wrapper.setPointerCapture(e.pointerId);
      }
      ev.preventDefault();
      wrapper.scrollLeft = startScroll - dx;
    };
    const onUp = function () {
      wrapper.removeEventListener('pointermove', onMove);
      wrapper.removeEventListener('pointerup', onUp);
      wrapper.removeEventListener('pointercancel', onUp);
      wrapper.classList.remove('board-panning');
      if (wrapper.hasPointerCapture(e.pointerId)) wrapper.releasePointerCapture(e.pointerId);
    };
    wrapper.addEventListener('pointermove', onMove);
    wrapper.addEventListener('pointerup', onUp);
    wrapper.addEventListener('pointercancel', onUp);
  });
}

// The team list can arrive minutes later (it is retried after a failure), so
// not in the middle of someone's drag.
function redrawBoardWithNames(): void {
  if (draggedCardId || draggedColId) { setTimeout(redrawBoardWithNames, 500); return; }
  if (isPanelActive('board')) renderBoard();
}

export function renderBoard(): void {
  // Column placement is date-derived (or manually overridden) — resolve it
  // before reading card.column anywhere below (badge counts, DOM placement).
  syncCardColumns();
  const wrapper = document.getElementById('boardWrapper')!;
  wireBoardDragPan(wrapper);

  const chromeSignature = computeBoardChromeSignature();
  // The `wrapper.contains()` half matches getOrCreateGanttGridLayers()'s
  // own defensive check — `boardWrapper` is a static element from
  // index.html, never actually reset out from under this cache today, but
  // the check is cheap and means a stale/detached cache heals itself
  // rather than silently rendering into nothing.
  if (chromeSignature !== cachedBoardChromeSignature ||
      !Object.keys(cachedBoardColumnDoms).length ||
      !wrapper.contains(Object.values(cachedBoardColumnDoms)[0]?.bodyEl)) {
    rebuildBoardColumnChrome(wrapper);
    cachedBoardChromeSignature = chromeSignature;
  }

  // Card population — Preact-rendered (see board-card.tsx), runs on EVERY
  // call independent of whether the chrome above needed rebuilding, since
  // this is what actually changes on the vast majority of renderBoard()
  // calls (a card moved/was edited/synced in). bodyEl is NEVER cleared
  // here (same rule as every other Preact-owned container) — it's now a
  // stable, persistent element across calls (see rebuildBoardColumnChrome()),
  // which is what lets Preact reuse a card's own DOM node across renders
  // instead of tearing down and recreating every card on every call.
  const stalledFloors = computeColumnStalledFloors();
  BOARD_COLUMNS.forEach((col) => {
    const dom = cachedBoardColumnDoms[col.id];
    if (!dom) return;
    const cardProps = boardCards
      .filter((c) => c.column === col.id && !isCardFromArchivedJob(c) && isCardVisibleToMe(c))
      .map((card) => buildCardProps(card, stalledFloors));
    renderBoardCardsInto(dom.bodyEl, cardProps);
  });

  const boardCountEl = document.getElementById('boardCount')!;
  const boardCount = boardCards.filter((c) => !isCardFromArchivedJob(c) && isCardVisibleToMe(c)).length;
  boardCountEl.textContent = String(boardCount);
  boardCountEl.hidden = boardCount === 0;

  // renderBoard() rebuilds the ⋮ settings menu's data-min-tier="projectAdmin"
  // gating (via rebuildBoardColumnChrome(), when the chrome is actually
  // stale) — and is called directly from ~25 places across the Board files (card
  // drags, column drops, job/phase edits, etc.), not just from renderAll().
  // Relying on renderAll()'s own trailing applyPermissionGating() left
  // every one of those other call sites re-rendering the settings menu
  // back into its default (visible) state with nothing to re-hide it again
  // until the next full renderAll() happened to run — a real gap, not just
  // a first-paint timing issue. Calling it here too is redundant with
  // renderAll()'s call (harmless — this is a cheap, idempotent DOM sweep)
  // but is what actually closes the gap for every other call site.
  applyPermissionGating();
  renderBoardWorkflowStrip();

  // PM/Foreman lines on card faces resolve a username to a display name
  // via displayNameForUsername() — if the roster hasn't loaded yet, that
  // falls back to showing the raw username. Kick off the (cached-after-
  // first-success) load here and re-render once it resolves so those
  // lines correct themselves rather than staying wrong for the session.
  // cachedUserRoster is also part of computeBoardChromeSignature() above,
  // so the roster resolving triggers a real chrome rebuild too (the
  // auto-assign-checklist dropdown's own options read it).
  if (!cachedUserRoster) {
    whenUserRosterLoads('board', redrawBoardWithNames);
  }
}

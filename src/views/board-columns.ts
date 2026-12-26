// Adding, renaming and deleting a column (a "board") on the Board.
import type { BoardCard, Task, Phase, BoardColumn } from '../core/types';
import { setCardColumn, ensureJobTasksMatchColumns } from '../core/jobs';
import { showToast, isPanelActive } from '../utils/ui';
import { offerUndo } from '../app/undo';
import { logActivity } from '../sync/outbound';
import { renderJobList } from './job-list';
import { saveBoardColumns, saveBoardCards, saveJobs } from '../app/project';
import { renderCalendar } from './calendar';
import { renderGantt } from './gantt';
import { renderBoard } from './board';

// Fallback only — per-board default lives on col.defaultDuration, set from
// each board's ⋮ settings menu (see setColumnDefaultDuration). Read by
// src/views/job-form.ts too.
export const DEFAULT_TASK_DURATION_DAYS = 5;

// ===== BOARD: COLUMN CRUD =====

function slugifyColumnId(label: string): string {
  let base = label.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-+|-+$)/g, '');
  if (!base) base = 'board';
  let id = base, n = 2;
  while (BOARD_COLUMNS.some(c => c.id === id)) { id = base + '-' + n; n++; }
  return id;
}

export function addBoardColumn(label: string): void {
  BOARD_COLUMNS.push({ id: slugifyColumnId(label), label: label });
  saveBoardColumns();
  logActivity('added board "' + label + '"');
  renderBoard();
  showToast('Board "' + label + '" added', 'success');
  setTimeout(() => {
    const wrapper = document.getElementById('boardWrapper')!;
    wrapper.scrollLeft = wrapper.scrollWidth;
  }, 60);
}

export function showAddColumnForm(): void {
  (document.getElementById('addColumnBtn') as HTMLElement).style.display = 'none';
  document.getElementById('addColumnForm')!.classList.add('active');
  (document.getElementById('newColumnName') as HTMLElement).focus();
}

export function hideAddColumnForm(): void {
  (document.getElementById('addColumnBtn') as HTMLElement).style.display = 'block';
  document.getElementById('addColumnForm')!.classList.remove('active');
  (document.getElementById('newColumnName') as HTMLInputElement).value = '';
}

export function handleAddColumnKey(e: KeyboardEvent): void {
  if (e.key === 'Enter') { e.preventDefault(); submitAddColumn(); }
  if (e.key === 'Escape') { e.preventDefault(); hideAddColumnForm(); }
}

export function submitAddColumn(): void {
  const input = document.getElementById('newColumnName') as HTMLInputElement;
  const trimmed = input.value.trim();
  if (!trimmed) { showToast('Board name cannot be empty', 'error'); return; }
  addBoardColumn(trimmed);
  hideAddColumnForm();
}

export function deleteBoardColumn(colId: string, event?: Event): void {
  if (event) event.stopPropagation();
  if (BOARD_COLUMNS.length <= 1) {
    showToast('You need at least one board', 'error');
    return;
  }
  // 'complete'/'invoiced' stay non-deletable on purpose, independent of
  // isFinishedColumn()/the Finished Trigger toggle (board-column-settings.ts): they're every
  // project's starter "done" boards, and deleting one out from under a
  // team mid-use (even with cards moved elsewhere) is more likely an
  // accident than an intent a confirm dialog alone should be trusted to
  // catch. A team that wants a different column as the/an ADDITIONAL
  // finished trigger can just toggle that on directly — deleting these
  // two isn't the way to do that.
  if (colId === 'complete' || colId === 'invoiced') {
    showToast('The Complete and Invoiced boards can\'t be deleted', 'error');
    return;
  }
  const col = BOARD_COLUMNS.find((c) => c.id === colId);
  if (!col) return;
  const remaining = BOARD_COLUMNS.filter((c) => c.id !== colId);
  const cardCount = boardCards.filter((c) => c.column === colId).length;
  let msg = 'Delete the "' + col.label + '" board?';
  if (cardCount > 0) {
    msg += ' ' + cardCount + ' card' + (cardCount === 1 ? '' : 's') + ' will be moved to "' + remaining[0].label + '".';
  }
  if (!confirm(msg)) return;
  // Copies for Undo: where the column was, every card about to move
  // (its column, stage clock and any checklist the new column auto-adds),
  // and each job's tasks/phases — once the column is gone, each job's task
  // for it gets folded into a "Legacy tasks" note the next time jobs are
  // matched to columns (normalizeTasksToColumns() in src/core/jobs.ts).
  const columnIndex = BOARD_COLUMNS.indexOf(col);
  const movedCards: BoardCard[] = JSON.parse(JSON.stringify(boardCards.filter((c) => c.column === colId)));
  const jobShapesBefore: Record<string, string> = {};
  jobs.forEach((j) => { jobShapesBefore[j.id] = JSON.stringify({ tasks: j.tasks, phases: j.phases }); });
  if (cardCount > 0) {
    boardCards.forEach((c) => { if (c.column === colId) setCardColumn(c, remaining[0].id); });
    saveBoardCards();
  }
  BOARD_COLUMNS = remaining;
  saveBoardColumns();
  logActivity('deleted board "' + col.label + '"');
  renderBoard();
  offerUndo('Board "' + col.label + '" deleted', {
    commit: function () {},
    undo: function () { restoreDeletedBoardColumn(col, columnIndex, remaining[0].id, movedCards, jobShapesBefore); },
  });
}

// Every list of tasks in a job: its own, its phases' and their sub-phases'.
function taskListsByPlace(shape: { tasks?: Task[]; phases?: Phase[] }): Map<string, Task[]> {
  const lists = new Map<string, Task[]>();
  if (shape.tasks) lists.set('job', shape.tasks);
  (shape.phases || []).forEach((p) => {
    if (p.tasks) lists.set('p:' + p.id, p.tasks);
    (p.subPhases || []).forEach((s) => { if (s.tasks) lists.set('s:' + s.id, s.tasks); });
  });
  return lists;
}

// Puts back only what the delete took: the column, the cards it moved and
// each job's task for that column. Anything anyone changed since stays.
function restoreDeletedBoardColumn(col: BoardColumn, columnIndex: number, movedTo: string, movedCards: BoardCard[], jobShapesBefore: Record<string, string>): void {
  if (!BOARD_COLUMNS.some((c) => c.id === col.id)) BOARD_COLUMNS.splice(Math.min(columnIndex, BOARD_COLUMNS.length), 0, col);
  saveBoardColumns();
  movedCards.forEach((saved) => {
    const card = boardCards.find((c) => c.id === saved.id);
    if (!card || card.column !== movedTo) return;   // deleted or moved since
    card.column = saved.column;
    card.columnEnteredAt = saved.columnEnteredAt;
    card.manualColumn = saved.manualColumn;
    card.manualColumnUntil = saved.manualColumnUntil;
  });
  // The jobs still have that task folded into a "Legacy tasks" note on
  // their first one (normalizeTasksToColumns() in src/core/jobs.ts).
  jobs.forEach((j) => {
    if (!jobShapesBefore[j.id]) return;
    const before = taskListsByPlace(JSON.parse(jobShapesBefore[j.id]));
    taskListsByPlace(j).forEach((tasks, place) => {
      const old = (before.get(place) || []).find((t) => t.columnId === col.id);
      if (!old) return;
      const at = tasks.findIndex((t) => t.columnId === col.id);
      if (at === -1) tasks.push(old);
      else if (!tasks[at].start && !tasks[at].finish && !tasks[at].notes) tasks[at] = old;
      const note = 'Legacy tasks: ' + (old.name || 'Untitled') + (old.start ? ' (' + old.start + '–' + old.finish + ')' : '') + (old.notes ? ': ' + old.notes : '');
      tasks.forEach((t) => {
        if (!t.notes || t.notes.indexOf(note) === -1) return;
        t.notes = t.notes.replace('\n\n' + note, '').replace(note, '');
      });
    });
    ensureJobTasksMatchColumns(j);
  });
  saveBoardCards();
  saveJobs();
  logActivity('restored deleted board "' + col.label + '"');
  renderBoard();
  if (isPanelActive('gantt')) renderGantt();
  if (isPanelActive('calendar')) renderCalendar();
  renderJobList();
  showToast('Board restored', 'success');
}

export function renameBoardColumn(colId: string, event?: Event): void {
  if (event) event.stopPropagation();
  const col = BOARD_COLUMNS.find((c) => c.id === colId);
  if (!col) return;
  const name = prompt('Rename board:', col.label);
  if (!name || !name.trim()) return;
  col.label = name.trim();
  saveBoardColumns();
  logActivity('renamed board to "' + col.label + '"');
  renderBoard();
  if (isPanelActive('gantt')) renderGantt();
  renderJobList();
  showToast('Board renamed', 'success');
}

// The one rule for "which checklist items does this stage have", used by the
// Board, My Checklist and the steps' home pages alike, so their counts agree.
// Nothing here touches the page.
import type { BoardCard, BoardColumn, ChecklistDefaultItem, ChecklistItem } from './types';

// The column's standard items this list hasn't stored yet. Matched by id
// against everything stored, removed ones included, so a standard item a
// person deleted from a card doesn't come back.
function unstoredDefaults(stored: ChecklistItem[], col: BoardColumn | undefined): ChecklistDefaultItem[] {
  const ids = stored.map((i) => i.id);
  return ((col && col.defaultChecklist) || []).filter((d) => ids.indexOf(d.id) === -1);
}

// A card's checklist for one stage: what is stored (less what was removed),
// then the stage's standard items the card hasn't stored yet. Read only:
// nothing is written by looking (this runs on every Board paint and must not
// race a sync). col is undefined for a stage the Board no longer has; what
// the card stored there still counts. Who may see a stage's checklist is a
// separate question (isChecklistStageVisibleToMe in src/views/checklist.ts).
export function stageItems(card: Pick<BoardCard, 'checklists'>, columnId: string, col: BoardColumn | undefined): ChecklistItem[] {
  const stored = (card.checklists && card.checklists[columnId]) || [];
  return stored.filter((i) => !i.removed)
    .concat(unstoredDefaults(stored, col).map((d): ChecklistItem => ({ id: d.id, text: d.text, done: false, assignee: [] })));
}

export const countDone = (items: ChecklistItem[]): number => items.filter((i) => i.done).length;

// The share of the items that is ticked, or null with no items. Rounded
// down, so 100 always means all of them.
export function donePct(items: ChecklistItem[]): number | null {
  return items.length ? Math.floor((countDone(items) / items.length) * 100) : null;
}

// The writing side: returns the stored list for one stage of a checklists map
// (a real card's card.checklists), storing the stage's standard items in it
// the first time it's asked for. Mutates checklists in place. Takes the GIVEN
// project's own columns, not the global BOARD_COLUMNS (which only ever
// reflects the active project).
export function getChecklistForStageInProject(checklists: Record<string, ChecklistItem[]>, columnId: string, boardCols: BoardColumn[]): ChecklistItem[] {
  if (!checklists[columnId]) checklists[columnId] = [];
  const items = checklists[columnId];
  unstoredDefaults(items, (boardCols || []).find((c) => c.id === columnId))
    .forEach((d) => { items.push({ id: d.id, text: d.text, done: false, assignee: '' }); });
  return items;
}

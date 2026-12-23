// The app keeps its data in shape by itself: every job gets a task for every
// board, every job a card, a card the stage its dates say, and so on. Nobody
// edited anything when that happens, so it must not look like an edit: opening
// an old schedule would otherwise send all of it, over what others are doing.
//
// tidy() runs such a step and writes what it changed into the copy of what the
// server has (src/sync/server-copy.ts) as well. Everyone's app tidies the same
// way, so everyone sees the same without anything being sent. The server gets
// it along with the next real change to that job (sendTidied()).
import { sameItem, clone, applyChange } from './merge';
import { serverCopy, knownItem, itemKey } from './server-copy';
import { SYNC_KINDS } from '../../worker/src/sync-wire';
import type { SyncKind } from '../../worker/src/sync-wire';

// The open project's data is in the live arrays; views may have replaced one.
function listOf(projectId: string, kind: SyncKind): any[] {
  if (projectId === activeProjectId) return kind === 'jobs' ? jobs : kind === 'boardCards' ? boardCards : calendarEvents;
  return (projects[projectId] && projects[projectId][kind]) || [];
}

// `only`: the one kind of item the step touches, when that is known.
export function tidy(projectId: string | null, step: () => void, only?: SyncKind): void {
  if (!projectId || !projects[projectId]) { step(); return; }
  const kinds = only ? [only] : SYNC_KINDS;
  const copy = serverCopy(projectId);
  const had = new Set<string>();
  const edited = new Map<string, any>();    // items with an unsent edit, as they were
  kinds.forEach(function (kind) {
    listOf(projectId, kind).forEach(function (item) {
      if (!item || item.id === undefined) return;
      const key = itemKey(kind, item.id), known = knownItem(projectId, kind, item.id);
      had.add(key);
      if (known && !sameItem(item, known)) edited.set(key, clone(item));
    });
  });
  step();
  kinds.forEach(function (kind) {
    listOf(projectId, kind).forEach(function (item) {
      if (!item || item.id === undefined) return;
      const id = String(item.id), key = itemKey(kind, id), known = knownItem(projectId, kind, id);
      if (!known) {
        if (!had.has(key)) copy.localOnly.set(key, clone(item));
        return;
      }
      const before = edited.get(key);
      if (sameItem(before || known, item)) return;
      const now = before ? applyChange(before, item, known) : clone(item);
      if (sameItem(now, known)) return;
      if (copy.items[kind].has(id)) {
        now.updatedAt = known.updatedAt;
        copy.items[kind].set(id, now);
        copy.tidied.add(key);
      } else copy.localOnly.set(key, now);
    });
  });
}

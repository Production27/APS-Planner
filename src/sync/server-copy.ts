// What the server has, as far as this browser knows: a separate copy of
// every job, card, calendar event and project field, as last confirmed by
// the server. Everything else in sync is answered from it:
//   - an item that differs from its copy has a change that still has to be
//     sent ("unsaved"), and the copy's version is what the edit was based on
//   - an item without a copy is new
//   - when someone else's version arrives, the copy is the common ancestor
//     for the merge (src/sync/merge.ts)
// Copies are never handed out to be edited: always clone.
import { sameItem, same, clone, differences } from './merge';
import { visibleChanges } from './notices';
import { SYNC_KINDS, FIELD_NAMES } from '../../worker/src/sync-wire';
import type { SyncKind, FieldName } from '../../worker/src/sync-wire';

export type ItemKey = string; // kind + ':' + id
export function itemKey(kind: SyncKind, id: string | number): ItemKey { return kind + ':' + id; }

interface FieldCopy { value: any; rev: number }
interface ProjectCopy {
  items: Record<SyncKind, Map<string, any>>;
  fields: Record<FieldName, FieldCopy>;
  // Board columns, options, workflow items and the header are only ever
  // sent when the user changed them, never because they merely differ
  // (loading a project tidies old colors locally).
  editedFields: Set<FieldName>;
  creating: boolean;                 // made here, not on the server yet
  // What the server refused, so the same content isn't sent over and over.
  refused: Map<ItemKey, any>;
  lastSaved: Map<ItemKey, any>;      // what this browser itself last got saved
  // Sent just before the connection dropped; not known whether it arrived.
  unanswered: Map<ItemKey | FieldName, any>;
}

const copies: Record<string, ProjectCopy> = {};

export function serverCopy(projectId: string): ProjectCopy {
  if (!copies[projectId]) {
    const field = function (): FieldCopy { return { value: undefined, rev: 0 }; };
    copies[projectId] = {
      items: { jobs: new Map(), boardCards: new Map(), calendarEvents: new Map() },
      fields: { boardColumns: field(), fieldOptions: field(), header: field(), workflowItems: field() },
      editedFields: new Set(), creating: false, refused: new Map(), lastSaved: new Map(), unanswered: new Map(),
    };
  }
  return copies[projectId];
}
export function forgetProject(projectId: string): void { delete copies[projectId]; }
export function startCreating(projectId: string): void { forgetProject(projectId); serverCopy(projectId).creating = true; }

export function copyVersion(projectId: string, kind: SyncKind, id: string | number): number | null {
  const copy = serverCopy(projectId).items[kind].get(String(id));
  return copy ? copy.updatedAt || 0 : null;
}

// A field's value as it is compared and merged. The header carries the
// project's name, which follows its title.
export function fieldValue(proj: any, field: FieldName): any {
  if (field !== 'header') return proj[field];
  const h = proj.header || {};
  return { name: proj.name, title: h.title, subtitle: h.subtitle || '', theme: h.theme, logo: h.logo, archived: h.archived };
}
export function setFieldValue(proj: any, field: FieldName, value: any): void {
  if (field !== 'header') { proj[field] = clone(value); return; }
  if (value.name) proj.name = value.name;
  if (!proj.header) proj.header = {};
  ['title', 'subtitle', 'theme', 'logo', 'archived'].forEach(function (k) { if (value[k] !== undefined) proj.header[k] = value[k]; });
}

// At startup: what's in the local copy came from the server, so an old
// copy is never uploaded as if it had been edited. (Edits that hadn't been
// sent are kept separately, see src/sync/outbox.ts.)
export function confirmLoadedProjects(): void {
  Object.keys(projects).forEach(function (projectId) {
    const proj = projects[projectId];
    forgetProject(projectId);
    const copy = serverCopy(projectId);
    SYNC_KINDS.forEach(function (kind) {
      (proj[kind] || []).forEach(function (item: any) { if (item && item.id !== undefined) copy.items[kind].set(String(item.id), clone(item)); });
    });
    FIELD_NAMES.forEach(function (field) {
      copy.fields[field] = { value: clone(fieldValue(proj, field)), rev: (proj.fieldRevisions && proj.fieldRevisions[field]) || 0 };
    });
  });
}

export function isUnsaved(projectId: string, kind: SyncKind, item: any): boolean {
  return !sameItem(item, serverCopy(projectId).items[kind].get(String(item.id)));
}
// Everything in the project that still has to be sent.
export function unsavedItems(projectId: string): { kind: SyncKind; item: any }[] {
  const proj = projects[projectId];
  const out: { kind: SyncKind; item: any }[] = [];
  if (!proj) return out;
  const copy = serverCopy(projectId);
  SYNC_KINDS.forEach(function (kind) {
    (proj[kind] || []).forEach(function (item: any) {
      if (!item || item.id === undefined || !isUnsaved(projectId, kind, item)) return;
      const key = itemKey(kind, item.id);
      const no = copy.refused.get(key), last = copy.lastSaved.get(key);
      if (no && sameItem(no, item)) return;
      // Someone else's browser changed what the app here works out by
      // itself (their clock is a day off, say). Saying it once is enough,
      // or the two would go back and forth forever.
      if (last && sameItem(last, item)) {
        const theirs = copy.items[kind].get(String(item.id));
        if (theirs && !visibleChanges(projectId, kind, item, differences(kind, item, theirs)).length) return;
      }
      out.push({ kind: kind, item: item });
    });
  });
  return out;
}
export function unsavedFields(projectId: string): FieldName[] {
  const proj = projects[projectId];
  if (!proj) return [];
  const copy = serverCopy(projectId);
  copy.editedFields.forEach(function (field) {
    if (same(fieldValue(proj, field), copy.fields[field].value)) copy.editedFields.delete(field);
  });
  return FIELD_NAMES.filter(function (f) { return copy.editedFields.has(f); });
}

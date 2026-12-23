// What the server has, as far as this browser knows: a separate copy of
// every job, card, calendar event and project field, as last confirmed by
// the server. Everything else in sync is answered from it:
//   - an item that differs from its copy has a change that still has to be
//     sent ("unsaved"), and the copy's version is what the edit was based on
//   - an item without a copy is new
//   - when someone else's version arrives, the copy is the common ancestor
//     for the merge (src/sync/merge.ts)
// Copies are never handed out to be edited: always clone.
//
// What the app tidies up by itself (src/sync/tidy.ts) is written into the
// copy too, so it is never mistaken for an edit.
import { sameItem, same, clone, differences } from './merge';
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
  // Sent, and no answer yet (also after the connection dropped: then it isn't
  // known whether it arrived).
  unanswered: Map<ItemKey | FieldName, any>;
  tidied: Set<ItemKey>;              // the copy has tidying in it that the server doesn't
  localOnly: Map<ItemKey, any>;      // made by the tidying: the server doesn't have it at all
  sendAnyway: Set<ItemKey>;          // tidied or local only, but wanted on the server now
}

const copies: Record<string, ProjectCopy> = {};

export function serverCopy(projectId: string): ProjectCopy {
  if (!copies[projectId]) {
    const field = function (): FieldCopy { return { value: undefined, rev: 0 }; };
    copies[projectId] = {
      items: { jobs: new Map(), boardCards: new Map(), calendarEvents: new Map() },
      fields: { boardColumns: field(), fieldOptions: field(), header: field(), workflowItems: field() },
      editedFields: new Set(), creating: false, refused: new Map(), unanswered: new Map(), tidied: new Set(), localOnly: new Map(), sendAnyway: new Set(),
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

// The item as it is without anyone's edits; undefined = it is new.
export function knownItem(projectId: string, kind: SyncKind, id: string | number): any {
  const copy = serverCopy(projectId);
  return copy.items[kind].get(String(id)) || copy.localOnly.get(itemKey(kind, id));
}
// The server's own word on an item is in: whatever was tidied is out of date.
export function forgetTidying(projectId: string, kind: SyncKind, id: string | number): void {
  const copy = serverCopy(projectId), key = itemKey(kind, id);
  copy.tidied.delete(key); copy.localOnly.delete(key); copy.sendAnyway.delete(key);
}
// The server should have what was tidied now: someone changed the Boards, or
// the job these cards belong to.
export function sendTidied(projectId: string, jobIds?: Set<string>): void {
  const copy = serverCopy(projectId);
  const proj = projects[projectId];
  if (!proj) return;
  SYNC_KINDS.forEach(function (kind) {
    if (jobIds && kind !== 'boardCards') return;
    (proj[kind] || []).forEach(function (item: any) {
      if (!item || (jobIds && !jobIds.has(String(item.jobId)))) return;
      const key = itemKey(kind, item.id);
      if (copy.tidied.has(key) || copy.localOnly.has(key)) copy.sendAnyway.add(key);
    });
  });
}

// Do two versions differ only in what the app works out by itself? (A card's
// title and color come from its job, its stage and since when from the dates.)
const APP_MAKES: Record<SyncKind, string[]> = {
  jobs: ['order'], calendarEvents: [],
  boardCards: ['title', 'color', 'jobId', 'phaseId', 'column', 'columnEnteredAt', 'manualColumnUntil'],
};
const APP_MAKES_IN_TASKS = ['id', 'name', 'color', 'order', 'columnId'];
export function sameEdit(kind: SyncKind, a: any, b: any): boolean {
  return sameItem(a, b) || differences(kind, a, b).every(function (d) {
    const last = d.path[d.path.length - 1];
    if (last === 'updatedAt') return true;
    if (d.path.length === 1) return APP_MAKES[kind].indexOf(last) !== -1;
    return kind === 'jobs' && d.path.indexOf('tasks') !== -1 && APP_MAKES_IN_TASKS.indexOf(last) !== -1;
  });
}

// Everything in the project that still has to be sent.
export function unsavedItems(projectId: string): { kind: SyncKind; item: any }[] {
  const proj = projects[projectId];
  const out: { kind: SyncKind; item: any }[] = [];
  if (!proj) return out;
  const copy = serverCopy(projectId);
  SYNC_KINDS.forEach(function (kind) {
    (proj[kind] || []).forEach(function (item: any) {
      if (!item || item.id === undefined) return;
      const key = itemKey(kind, item.id);
      if (!copy.sendAnyway.has(key) && sameItem(item, knownItem(projectId, kind, item.id))) return;
      const no = copy.refused.get(key);
      if (no && sameEdit(kind, no, item)) return;
      out.push({ kind: kind, item: item });
    });
  });
  return out;
}
// The same, plus what is back to how the server had it while another version
// is still on its way there: that one is not what the person wants any more.
export function unconfirmedItems(projectId: string): { kind: SyncKind; item: any }[] {
  const out = unsavedItems(projectId);
  const copy = serverCopy(projectId);
  if (!copy.unanswered.size) return out;
  const listed = new Set(out.map(function (u) { return itemKey(u.kind, u.item.id); }));
  SYNC_KINDS.forEach(function (kind) {
    ((projects[projectId] && projects[projectId][kind]) || []).forEach(function (item: any) {
      if (!item) return;
      const key = itemKey(kind, item.id), sent = copy.unanswered.get(key);
      if (sent && !listed.has(key) && !sameItem(sent, item)) out.push({ kind: kind, item: item });
    });
  });
  return out;
}
export function unsavedFields(projectId: string): FieldName[] {
  const proj = projects[projectId];
  if (!proj) return [];
  const copy = serverCopy(projectId);
  copy.editedFields.forEach(function (field) {
    if (!copy.unanswered.has(field) && same(fieldValue(proj, field), copy.fields[field].value)) copy.editedFields.delete(field);
  });
  return FIELD_NAMES.filter(function (f) { return copy.editedFields.has(f); });
}

export function localList(proj: any, kind: SyncKind): any[] {
  if (!Array.isArray(proj[kind])) proj[kind] = [];
  return proj[kind];
}

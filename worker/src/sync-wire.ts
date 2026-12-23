// --- THE SYNC WIRE CONTRACT ---
// Every message that crosses the room WebSocket, in both directions, plus
// the few constants both ends must agree on. Imported by the Worker and by
// the app (src/sync/*), so the two can't drift apart. Types and constants
// only: nothing here runs.
//
// How a save works (sync version 3):
//   - Every stored job, board card and calendar event has a version: its
//     `updatedAt`. The SERVER assigns it and it only ever goes up. It is
//     compared, never read as a time, so nobody's clock matters.
//   - The app sends each changed item with the version it was based on
//     (SaveItemsMessage.base). The server stores the item only if that is
//     still the current version; otherwise it answers "conflict" with the
//     current item, the app merges the two and sends again.
//   - The ack lists what happened to every item in the batch.
//   - Board columns, field options, workflow items and the header work the
//     same way with their own revision numbers (project.fieldRevisions).
//
// After a backup is restored, every item gets a new version (nothing edited
// before it can match) and snapshots carry a new `restore` number: changes
// an app made before that and hadn't sent are set aside, and it says so.
//
// Deletes work like saves: they carry the version of what was deleted, and
// the server keeps (and sends back) anything that has changed since.
//
// Everyone only gets what they may see (visibility.ts). When that changes, the
// item is sent, or taken away (WireProjectDelta.hidden), without it being
// deleted.
//
// Mixed versions: a server that understands this says `sync: 3` in every
// snapshot, and the app says `sync=3` when it connects. An older server says
// nothing and ignores `base`/`exact`; an older app sends no `base`, and its
// items are accepted by timestamp as they always were, until the worker
// setting REFUSE_OLD_APPS is "on" (see needsCurrentApp() in room-state.ts).

export const SYNC_VERSION = 3;

export type SyncKind = 'jobs' | 'boardCards' | 'calendarEvents';
export const SYNC_KINDS: SyncKind[] = ['jobs', 'boardCards', 'calendarEvents'];

export type FieldName = 'boardColumns' | 'fieldOptions' | 'header' | 'workflowItems';
export const FIELD_NAMES: FieldName[] = ['boardColumns', 'fieldOptions', 'header', 'workflowItems'];

// How long a deleted item's id is remembered, so an old copy of it from a
// device that was away can't bring it back.
export const TOMBSTONE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface WireItem { id: string | number; updatedAt?: number; [key: string]: unknown }

// ---- App -> server ----

interface Outgoing { projectId: string; msgId?: string | number }

export interface SaveItemsMessage extends Outgoing {
  type: 'upsertProjectBatch';
  jobs: WireItem[];
  boardCards: WireItem[];
  calendarEvents: WireItem[];
  // The version each item was edited from; null = a new item. Absent from
  // apps older than sync version 3.
  base?: Record<SyncKind, Record<string, number | null>>;
  // True only on the message that starts a project; the only one that
  // carries its name and header.
  create?: boolean;
  name?: string;
  header?: Record<string, unknown>;
}
export interface SetFieldMessage extends Outgoing {
  type: 'setBoardColumns' | 'setFieldOptions' | 'setHeader' | 'setWorkflowItems';
  value: unknown;
  baseFieldRevision: number;
  exact?: boolean; // the base revision must be the current one (older apps guess ahead)
  name?: string;   // setHeader: the project's name, which follows its title
}
// `base`: the version that was deleted. `also`: what goes with it (a job's
// cards), all of it or none of it. `restore`: the backup restore the app knew
// about. All three are absent from apps older than sync version 3.
export interface DeletedWith { kind: SyncKind; id: string; base: number | null }
interface Deleting extends Outgoing { id: string | number; base?: number | null; also?: DeletedWith[]; restore?: number }
export interface DeleteItemMessage extends Deleting { type: 'deleteFromMap'; mapKey: SyncKind }
// A phase that was taken out of job `jobId`; `base` is that job's version.
export interface RecordTombstoneMessage extends Deleting { type: 'recordTombstone'; jobId?: string }
export interface LogActivityMessage extends Outgoing { type: 'logActivity'; who: string; what: string; when: number;
  eventId?: string } // the calendar event the line names: passed on only while everyone can see that one
export interface RenameProjectMessage extends Outgoing { type: 'renameProject'; name: string }
export interface RemoveProjectMessage extends Outgoing { type: 'removeProject' }
export type ClientMessage =
  | SaveItemsMessage | SetFieldMessage | DeleteItemMessage | RecordTombstoneMessage
  | LogActivityMessage | RenameProjectMessage | RemoveProjectMessage;

// ---- Server -> app ----

// saved:    stored; `version` is its new version
// same:     the server already has exactly this
// conflict: someone saved it first; `item` is what the server has
//           (the answer to a delete: it was changed since, so it is kept)
// deleted:  it no longer exists
// refused:  not allowed for this account ('role') or malformed ('invalid');
//           `item` is what the server has, if anything. 'hidden': not for
//           this person to see; nothing about it is said
// stale:    refused by timestamp (apps older than sync version 3 only)
export type ItemStatus = 'saved' | 'same' | 'conflict' | 'deleted' | 'refused' | 'stale';
export interface ItemResult {
  kind: SyncKind;
  id: string;
  status: ItemStatus;
  version?: number;
  item?: WireItem;
  reason?: 'role' | 'invalid' | 'hidden';
  hidden?: true; // saved, and this person can't see it
}
export interface AckMessage { type: 'ack'; msgId?: string | number; newFieldRevision?: number; items?: ItemResult[] }
export interface RejectedMessage { type: 'rejected'; msgId?: string | number; reason: string; currentFieldRevision?: number }
// retry: the server couldn't save just now; the same message may be sent again.
export interface ErrorMessage { type: 'error'; msgId?: string | number; message: string; retry?: boolean }

export interface WireProject {
  name?: string;
  jobs?: Record<string, WireItem>;
  boardCards?: Record<string, WireItem>;
  calendarEvents?: Record<string, WireItem>;
  boardColumns?: unknown[];
  workflowItems?: unknown[];
  fieldOptions?: Record<string, unknown>;
  header?: Record<string, unknown>;
  deletedIds?: Record<string, number>;
  activityLog?: { who: string; what: string; when: number }[];
  fieldRevisions?: Record<FieldName, number>;
}
export interface WireProjectDelta extends WireProject {
  removedIds?: Partial<Record<SyncKind, string[]>>;
  hidden?: Partial<Record<SyncKind, string[]>>; // those of removedIds that still exist, but not for this person any more
  replace?: WireProject;
  projectRemoved?: boolean;
}
export interface SnapshotMessage { type: 'snapshot'; sync?: number; restore?: number; // 0 = never restored
  wiped?: number; // when all company data was last deleted; the app sends it back as "wiped" when it connects
  projects: Record<string, WireProject> }
export interface DeltaMessage { type: 'delta'; projects: Record<string, WireProjectDelta> }
export interface PresenceMessage { type: 'presence'; users: unknown[] }
export type ServerMessage = SnapshotMessage | DeltaMessage | PresenceMessage | AckMessage | RejectedMessage | ErrorMessage;

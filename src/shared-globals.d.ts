// Ambient type declarations for the index.html globals that more than
// one src/ file reads. Each of these is a real `var` in index.html,
// except the functions listed at the end — this file just tells
// TypeScript its shape once, so every src/ file that touches it agrees.
// TypeScript's ambient global declaration merging requires every
// re-declaration of the same `var` to be structurally identical (not
// just compatible), so keeping each one in exactly one place, rather
// than copy-pasted per file, is what actually prevents two files' copies
// from silently drifting apart.
//
// This file needs no import/export to take effect — every other file
// under src/ (picked up via tsconfig's "include": ["src/**/*.ts"]) sees
// these as real globals automatically.
import type { Job, BoardCard, BoardColumn, WorkflowItem } from './core/types';
import type { PresenceUser } from './sync/presence';

declare global {
  // ----- data state (still `var`/`const`-declared in index.html) -----
  const API_BASE_URL: string;
  var jobs: Job[];
  var boardCards: BoardCard[];
  var BOARD_COLUMNS: BoardColumn[];
  var WORKFLOW_ITEMS: WorkflowItem[];
  var DEFAULT_BOARD_COLUMNS: { id: string; label: string }[];
  var activeProjectId: string | null;
  var currentUserRole: string | null;
  var roleConfirmed: boolean;
  // Every field this shape lists is actually read by at least one src/
  // file's push functions (jobs/boardCards/calendarEvents/header/
  // boardColumns/fieldOptions/workflowItems/fieldRevisions/deletedIds/
  // ...) — a narrower per-project type isn't worth maintaining just for
  // the handful of call sites that only read one field off it.
  var projects: Record<string, any>;
  var editingJobId: string | null;
  var draggedCardId: string | null;
  var draggedColId: string | null;
  var cachedUserRoster: { username: string; displayName: string; isLead: boolean }[] | null;
  var viewAsUsername: string | null;
  var calendarViewMode: string;
  // `close` is required because src/sync/outbound.ts's logout() calls
  // roomSocket.close() directly.
  var roomSocket: { readyState: number; send: (data: string) => void; close: () => void; addEventListener: (type: string, listener: (event: any) => void) => void } | null;
  var roomEverConnected: boolean;
  var pendingWrites: Map<string, { msg: Record<string, unknown>; sentAt: number }>;
  var latestPresenceUsers: PresenceUser[];

  // ----- functions the sync files, project.ts and boot.ts still call by
  // their bare name (src/main.ts puts each one on window) -----
  function saveProjects(): void;
  function flushProjectsToLocalCache(opts?: { closing?: boolean }): void;
  function isFinishedColumnId(colId: string): boolean;
  function updateProjectToggle(): void;
  function mergeTombstones(a: Record<string, number> | undefined, b: Record<string, number>): Record<string, number>;
  function renderHomeDashboard(): void;
  function refreshJobFormIfOpen(jobId: string): void;
}

export {};

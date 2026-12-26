// Deliberately loose in places (index signatures on Job/Task/BoardCard):
// this app's real objects carry many more fields (customFields,
// checklists, comments, header info, etc.) than the model-lookup
// functions in models.ts ever touch. Typing exactly the fields those
// functions read/return is enough to keep this type-safe without
// pretending to fully model shapes nothing here needs — tightening these
// is a fine follow-up whenever some function actually needs the rest
// typed too.

export interface Task {
  id: string;
  name: string;
  start: string;
  finish: string;
  notes?: string;
  order: number;
  color?: string;
  // The stable BOARD_COLUMNS entry this task represents — see
  // normalizeTasksToColumns() in src/core/jobs.ts, which keeps this (and
  // `name`/`order`) in sync with the live column list. The one field that
  // means the same thing across every job's tasks, which is what makes
  // "isolate this task everywhere" (src/views/gantt-view-state.ts's
  // ganttFocusedTaskColumnId) well-defined.
  columnId?: string;
  isDueMarker?: boolean;
  isJobSpan?: boolean;
  [key: string]: unknown;
}

export interface SubPhase {
  id: string | null;
  name: string;
  order: number;
  tasks: Task[];
  isDefault: boolean;
}

export interface Phase {
  id: string | null;
  name: string;
  order: number;
  tasks: Task[];
  isDefault: boolean;
  subPhases?: SubPhase[];
}

export interface Job {
  id: string;
  name: string;
  color: string;
  archived: boolean;
  tasks?: Task[];
  phases?: Phase[];
  // A "linked reference" is a read-only copy of a job from the OTHER
  // fixed project, shown inline for visibility (see getLinkedReferenceJobs()
  // in src/app/project.ts) — link points back at its real counterpart.
  isLinkedReference?: boolean;
  linkedFromProjectName?: string;
  linkedFromProjectId?: string;
  link?: { jobId: string; projectId: string } | null;
  [key: string]: unknown;
}

// `assignee` stays `unknown`: legacy data can still carry a single
// username string where current code always writes an array (see
// normalizeChecklistAssignees() in src/views/checklist.ts).
export interface ChecklistSubItem {
  id: string;
  text: string;
  done: boolean;
  [key: string]: unknown;
}

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
  required?: boolean;
  removed?: boolean;
  assignee?: unknown;
  subItems?: ChecklistSubItem[];
  [key: string]: unknown;
}

// A column's default-checklist TEMPLATE only ever carries {id, text} —
// materialized into a full ChecklistItem (done/assignee added) the first
// time a card's stage actually needs it (see getOpenChecklistItemsForCard()/
// getChecklistForStageInProject() in src/core/checklist.ts).
export interface ChecklistDefaultItem {
  id: string;
  text: string;
}

export interface BoardCard {
  id: string;
  jobId?: string;
  phaseId?: string | null;
  column: string;
  columnEnteredAt?: number;
  manualColumn?: string | null;
  manualColumnUntil?: number | null;
  title?: string;
  due?: string;
  color?: string;
  attachments?: unknown[];
  customFields?: Record<string, unknown>;
  checklists?: Record<string, ChecklistItem[]>;
  checklistAssignees?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface BoardColumn {
  id: string;
  label: string;
  hideFromSchedule?: boolean;
  defaultChecklist?: ChecklistDefaultItem[];
  workflowItemId?: string | null;
  color?: string;
  scheduleDisconnected?: boolean;
  autoAssignChecklist?: boolean;
  checklistAssigneeOverride?: string;
  // When set: only these standard items (ids) go to the stage's person; the rest stay with
  // nobody (at APS: the steps Claude does itself). Not set = every item, as before.
  checklistAssignOnly?: string[];
  defaultDuration?: number;
  stalledAfterDays?: number;
  [key: string]: unknown;
}

export interface CalendarEventException {
  skip?: boolean;
  start?: string;
  time?: string;
  duration?: number;
}

export interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  time?: string;
  duration?: number;
  repeat?: string;
  repeatUntil?: string | null;
  color?: string;
  exceptions?: Record<string, CalendarEventException>;
  visibility?: string;
  visibleMembers?: string[];
  createdBy?: string;
  [key: string]: unknown;
}

export interface CalendarEventOccurrence {
  sourceDate: string;
  start: Date;
  finish: Date;
  time: string;
  duration: number;
}

export interface CustomFieldDef {
  key: string;
  label: string;
  type: string;
  [key: string]: unknown;
}

export interface WorkflowItem {
  id: string;
  label: string;
  color: string;
}

export interface ProjectHeader {
  title?: string;
  subtitle?: string;
  theme?: string;
  logo?: string | null;
  bgPhoto?: string | null;
  boardBgPhoto?: string | null;
  archived?: boolean;
  [key: string]: unknown;
}

// One entry of the `projects` map, as it is stored on this device. The lists
// can be missing on a project that hasn't been opened since it arrived; the
// open project's are filled in by loadActiveProjectData() (src/app/project.ts).
export interface Project {
  id: string;
  name: string;
  jobs?: Job[];
  boardCards?: BoardCard[];
  boardColumns?: BoardColumn[];
  calendarEvents?: CalendarEvent[];
  workflowItems?: WorkflowItem[];
  fieldOptions?: Record<string, string[]>;
  header: ProjectHeader;
  // Missing on a project stored before its first delete or sync.
  deletedIds: Record<string, number>;
  activityLog?: unknown[];
  fieldRevisions?: Record<string, number>;
  [key: string]: unknown;
}

export interface FoundJob {
  job: Job;
  idx: number;
}

export interface FoundTask {
  job: Job;
  jobIdx: number;
  task: Task;
  taskIdx: number;
  phaseId: string | null;
  subPhaseId: string | null;
}

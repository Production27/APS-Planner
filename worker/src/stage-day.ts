// --- STAGES FOLLOW THE DATES ---
// A job's Board card sits in the stage its dates say, so it moves on its own
// as days pass. The app works that out for what it shows (deriveColumnForTasks()
// and syncCardColumns() in src/core/jobs.ts) but doesn't save it: nobody
// edited anything. This saves it, once, here, by the shop's day, for everyone
// who reads the stored stage: the reports, the Built page, the calendar feed,
// the Claude connector. Run after the day has changed (scheduled() in
// index.ts), and for a job whose dates the connector changed.
import type { Project, RoomMessage, Job } from './types.ts';
import { centralDay } from './central-day.ts';
import { cardsOf, columnsOf, deriveColumnForTasks, isProjectArchived, runColumnEntryActions } from './mcp/schedule.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>;

// The tasks that decide a card's stage, one per column, in column order. With
// sub-phases, the first one decides.
function deciding(unit: AnyObj, columns: AnyObj[]): AnyObj[] {
  const sub = Array.isArray(unit.subPhases) && unit.subPhases.length ? unit.subPhases[0] : unit;
  const tasks: AnyObj[] = (Array.isArray(sub.tasks) ? sub.tasks : []).filter((t: unknown) => !!t);
  return columns.map((c) => tasks.find((t) => t.columnId === c.id)
    || tasks.find((t) => !t.columnId && String(t.name || '').toLowerCase() === String(c.label || '').toLowerCase()) || {});
}

function stageOf(card: AnyObj, tasks: AnyObj[], columns: AnyObj[], now: number): string {
  const current = columns.find((c) => c.id === card.column);
  const placed = card.manualColumn && card.manualColumnUntil && now < card.manualColumnUntil;
  if (placed && !(current && current.scheduleDisconnected) && tasks.some((t) => t.start && t.finish)) return String(card.manualColumn);
  return deriveColumnForTasks(tasks, columns, centralDay(now), String(card.column || ''));
}

// The save that moves every card whose stage is behind; null if none is.
// `only`: just this job's.
export function stageMoves(projectId: string, project: Project, now: number, only?: string): RoomMessage | null {
  if (!project || isProjectArchived(project)) return null;
  const columns = columnsOf(project);
  if (!columns.length) return null;
  const byPlace = new Map<string, AnyObj>();
  cardsOf(project).forEach((c) => { if (c && c.jobId) byPlace.set(c.jobId + '|' + (c.phaseId || ''), c); });
  const boardCards: AnyObj[] = [];
  const base: Record<string, number> = {};
  Object.values(project.jobs || {}).forEach((job: Job) => {
    if (!job || job.archived || (only !== undefined && job.id !== only)) return;
    const units: AnyObj[] = Array.isArray(job.phases) && job.phases.length ? job.phases as AnyObj[] : [{ id: '', tasks: job.tasks }];
    units.forEach((unit) => {
      const card = unit && byPlace.get(job.id + '|' + (unit.id || ''));
      if (!card) return;
      const stage = stageOf(card, deciding(unit, columns), columns, now);
      if (!stage || stage === card.column || !columns.some((c) => String(c.id) === stage)) return;
      const moved: AnyObj = JSON.parse(JSON.stringify(card));
      moved.column = stage;
      moved.columnEnteredAt = now;
      if (!moved.checklists) moved.checklists = {};
      runColumnEntryActions(moved, columns);
      boardCards.push(moved);
      base[String(card.id)] = card.updatedAt || 0;
    });
  });
  if (!boardCards.length) return null;
  return { type: 'upsertProjectBatch', projectId, jobs: [], boardCards, calendarEvents: [], base: { jobs: {}, boardCards: base, calendarEvents: {} } };
}

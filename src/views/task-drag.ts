import { findJob, findTask, getJobPhases, getPhaseCard } from '../core/models';
import { toIsoDate } from '../utils/date';
import { showToast } from '../utils/ui';

// A room update can replace the entire job during a drag. Apply the gesture
// to the latest dates, keeping a teammate's changes to duration and notes.
export function applyTaskDrag(jobId: string, taskId: string, side: string, days: number) {
  const task = findTask(jobId, taskId)?.task;
  if (!task) {
    showToast('This task was deleted. Nothing changed.', 'error');
    return null;
  }
  if (!task.start || !task.finish) {
    showToast('This task no longer has dates. Nothing changed.', 'error');
    return null;
  }
  const moved = dragDates(new Date(task.start + 'T00:00:00'), new Date(task.finish + 'T00:00:00'), side, days);
  task.start = moved.start;
  task.finish = moved.finish;
  return task;
}

// The same for a due date marker: the card's date now, plus the movement.
export function applyDueDrag(jobId: string, phaseId: string | null, days: number) {
  const job = findJob(jobId)?.job;
  const card = job && getJobPhases(job).some(p => (p.id || null) === (phaseId || null)) ? getPhaseCard(job, phaseId) : null;
  if (!card) {
    showToast('This job or phase was deleted. Nothing changed.', 'error');
    return null;
  }
  if (!card.due) {
    showToast('This due date was removed. Nothing changed.', 'error');
    return null;
  }
  const due = new Date(card.due + 'T00:00:00');
  card.due = dragDates(due, due, 'move', days).start;
  return card;
}

export function dragDates(from: Date, to: Date, side: string, days: number) {
  const start = new Date(from);
  const finish = new Date(to);
  if (side !== 'right') start.setDate(start.getDate() + days);
  if (side !== 'left') finish.setDate(finish.getDate() + days);
  if (start > finish) {
    if (side === 'left') start.setTime(finish.getTime());
    else finish.setTime(start.getTime());
  }
  return { start: toIsoDate(start), finish: toIsoDate(finish) };
}

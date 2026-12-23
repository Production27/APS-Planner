import { findTask } from '../core/models';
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
  const start = new Date(task.start + 'T00:00:00');
  const finish = new Date(task.finish + 'T00:00:00');
  if (side !== 'right') start.setDate(start.getDate() + days);
  if (side !== 'left') finish.setDate(finish.getDate() + days);
  if (start > finish) {
    if (side === 'left') start.setTime(finish.getTime());
    else finish.setTime(start.getTime());
  }
  task.start = toIsoDate(start);
  task.finish = toIsoDate(finish);
  return task;
}

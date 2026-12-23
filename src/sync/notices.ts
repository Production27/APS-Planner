// Telling someone, in plain words, that a change of theirs didn't go in:
// someone else had already saved the same thing, deleted the job, or this
// account isn't allowed to change it.
import { differences, ORDER } from './merge';
import type { Lost, MergeKind } from './merge';
import { formatDate } from '../utils/date';

const NOTICE_MS = 15000;

// Things nobody typed: the app works them out itself (a card's title and
// color come from its job, a task's name from its board), so a difference
// in one is settled without a word.
const WORKED_OUT = new Set(['updatedAt', 'order', 'id', 'columnId', 'columnEnteredAt', 'manualColumnUntil', 'isDefault', 'createdAt', 'when']);

const LABELS: Record<string, string> = {
  name: 'name', title: 'name', color: 'color', notes: 'notes', archived: 'archived setting', comments: 'comment', link: 'linked job',
  description: 'description', due: 'due date', column: 'stage', manualColumn: 'stage', checklists: 'checklist', attachments: 'attachments',
  checklistAssignees: 'checklist people', start: 'dates', finish: 'dates', time: 'time', duration: 'length', repeat: 'repeat setting',
  repeatUntil: 'repeat setting', exceptions: 'dates', visibility: 'who can see it', visibleMembers: 'who can see it',
  phases: 'phases', subPhases: 'phases', customFields: 'details', tasks: 'tasks', subtitle: 'subtitle', theme: 'color', logo: 'logo',
};

function stageName(columnId: unknown): string {
  const col = BOARD_COLUMNS.find(function (c) { return c.id === columnId; });
  return col ? col.label : '';
}
// The task a path runs through, so "dates" can say whose: "Cut dates".
function taskLabel(job: any, path: string[]): string {
  const at = path.lastIndexOf('tasks');
  if (!job || at === -1 || at + 1 >= path.length) return '';
  const id = path[at + 1];
  const lists = [job.tasks].concat((job.phases || []).flatMap(function (p: any) { return [p.tasks].concat((p.subPhases || []).map(function (s: any) { return s.tasks; })); }));
  for (const list of lists) {
    const t = (list || []).find(function (x: any) { return x && String(x.id) === id; });
    if (t) return stageName(t.columnId) || t.name || '';
  }
  return '';
}

function stageFollowsDates(projectId: string, card: any): boolean {
  const job = ((projects[projectId] && projects[projectId].jobs) || []).find(function (j: any) { return card && j.id === card.jobId; });
  return !!job && /"start":"\d/.test(JSON.stringify([job.tasks, job.phases]));
}

function label(kind: MergeKind, item: any, l: Lost): string | null {
  const path = l.path;
  const last = path[path.length - 1];
  if (last === undefined) return 'changes';
  if (WORKED_OUT.has(last)) return null;
  if (kind === 'boardCards' && path.length === 1 && (last === 'title' || last === 'color' || last === 'jobId' || last === 'phaseId')) return null;
  const inTask = path.indexOf('tasks') !== -1;
  if (inTask && (last === 'name' || last === 'color' || last === ORDER)) return null;
  if (last === ORDER) return path.length > 1 && LABELS[path[path.length - 2]] ? 'order of the ' + LABELS[path[path.length - 2]] : 'order';
  if (path[0] === 'customFields' && path.length > 1) {
    const def = CUSTOM_FIELD_DEFS.find(function (d) { return d.key === path[1]; });
    return def ? def.label : 'details';
  }
  if (inTask) return (taskLabel(item, path) + ' ' + (LABELS[last] || 'task')).trim();
  return LABELS[last] || LABELS[path[0]] || 'changes';
}

// The parts of a change a person would recognize as theirs. Empty = the
// app worked it all out itself, so there's nothing to say.
export function visibleChanges(projectId: string, kind: MergeKind, item: any, lost: Lost[]): string[] {
  const out: string[] = [];
  // A card's stage follows its job's dates when it has any, unless someone
  // placed it by hand.
  if (kind === 'boardCards' && lost.some(function (l) { return l.path[0] === 'column'; }) && stageFollowsDates(projectId, item) && !lost.some(function (l) { return l.path[0] === 'manualColumn'; })) {
    lost = lost.filter(function (l) { return l.path[0] !== 'column'; });
  }
  lost.forEach(function (l) {
    const text = label(kind, item, l);
    if (text && out.indexOf(text) === -1) out.push(text);
  });
  return out;
}

export function itemName(projectId: string, kind: MergeKind, item: any): string {
  if (!item) return 'This job';
  if (kind === 'boardCards' && item.jobId) {
    const job = ((projects[projectId] && projects[projectId].jobs) || []).find(function (j: any) { return j.id === item.jobId; });
    if (job && job.name) return '“' + job.name + '”';
  }
  const name = kind === 'jobs' ? item.name : item.title;
  return name ? '“' + name + '”' : kind === 'calendarEvents' ? 'An event' : 'A job';
}

function listText(parts: string[]): string {
  if (parts.length > 3) return parts.slice(0, 3).join(', ') + ' and more';
  return parts.length < 2 ? parts.join('') : parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
}
function shortValue(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return formatDate(new Date(v + 'T00:00:00'), { month: 'short', day: 'numeric' });
  const text = v.trim();
  return '“' + (text.length > 200 ? text.slice(0, 200) + '…' : text) + '”';
}

export function tellLost(projectId: string, kind: MergeKind, item: any, lost: Lost[], what?: string): void {
  const parts = visibleChanges(projectId, kind, item, lost);
  if (!parts.length) return;
  let yours = '';
  if (parts.length === 1) {
    const values = lost.filter(function (l) { return label(kind, item, l) === parts[0]; }).map(function (l) { return l.path[l.path.length - 1] === 'column' ? '“' + stageName(l.mine) + '”' : shortValue(l.mine); }).filter(Boolean);
    if (values.length) yours = ' Yours was ' + values.join(' to ') + '.';
  }
  notify((what || itemName(projectId, kind, item)) + ': someone else changed the ' + listText(parts) + ' at the same time, so theirs was kept.' + yours);
}

// Changes made before a backup was restored, which are not sent any more.
// `other`: something without a job's name on it was among them.
export function tellSetAside(items: { projectId: string; kind: Exclude<MergeKind, 'field'>; mine: any; base: any }[], other: boolean): void {
  const parts: string[] = [];
  items.forEach(function (i) {
    const what = visibleChanges(i.projectId, i.kind, i.mine, differences(i.kind, i.mine, i.base));
    if (what.length) parts.push(itemName(i.projectId, i.kind, i.mine) + ' (' + listText(what) + ')');
  });
  if (!parts.length && !other) return;
  notify('A backup was restored. Changes you made before that and that were not saved yet were not added' + (parts.length ? ': ' + parts.slice(0, 8).join(', ') + (parts.length > 8 ? ' and more' : '') : '') + '. Make them again if they are still needed.');
}

// Stays up long enough to read; click to dismiss. Plain text only: it
// quotes what people typed.
export function notify(message: string): void {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  if (Array.from(container.children).some(function (t) { return t.textContent === message; })) return;
  const toast = document.createElement('div');
  toast.className = 'toast info sync-notice';
  toast.setAttribute('role', 'status');
  toast.textContent = message;
  toast.addEventListener('click', function () { toast.remove(); });
  container.appendChild(toast);
  setTimeout(function () { toast.remove(); }, NOTICE_MS);
}

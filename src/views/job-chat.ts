// Job Chat (Karl, 2026-12-14: "move the job chat under the jobs button and have it open the same way").
// Its button sits in the grey column right under the Jobs button (☰) on every area and on Home; it
// widens the left rail the way ☰ does, with the chat in it instead of the job list. The two are never
// open at once: opening one closes the other, and pressing the open one's button closes the rail.
// On a phone, Job Chat is its own full-screen view, beside Jobs in the page strip (setMobileView()).
//
// The chat is what Home's Job Chat widget was: every visible, non-archived job's own comments (the
// same array the job window's Comments panel reads and writes; no separate data model, no new sync
// path) in one newest-first feed, a job picker and a message box. Commenters and above can post
// (data-min-tier="commenter"). Archived jobs drop out entirely, and isJobVisibleToMe() keeps out
// any job someone isn't otherwise allowed to see.
import type { Job } from '../core/types';
import { escapeHtml } from '../utils/html';
import { formatCommentWhen, postJobComment, postJobReply, deleteJobComment, deleteJobReply } from './job-comments';
import { renderJobCommentFeedInto, type JobChatItemProps, type JobChatReply } from './job-comment-item';
import { isJobVisibleToMe } from '../core/jobs';
import { applyPermissionGating } from '../app/project';
import { editJob } from './job-form';

// ---- The rail: the job list, Job Chat, or closed ----

export type RailShows = 'jobs' | 'chat' | null;

export function railShowing(): RailShows {
  if (!document.body.classList.contains('job-rail-open')) return null;
  return document.body.classList.contains('job-chat-open') ? 'chat' : 'jobs';
}

export function setRail(shows: RailShows): void {
  document.body.classList.toggle('job-rail-open', !!shows);
  document.body.classList.toggle('job-chat-open', shows === 'chat');
  const jobsBtn = document.getElementById('jobRailToggleBtn');
  if (jobsBtn) {
    const on = shows === 'jobs';
    jobsBtn.classList.toggle('active', on);
    jobsBtn.title = on ? 'Hide Jobs list' : 'Show Jobs list';
    jobsBtn.setAttribute('aria-label', jobsBtn.title);
    jobsBtn.setAttribute('aria-expanded', String(on));
  }
  const chatBtn = document.getElementById('jobChatToggleBtn');
  if (chatBtn) {
    chatBtn.classList.toggle('active', shows === 'chat');
    chatBtn.setAttribute('aria-expanded', String(shows === 'chat'));
  }
  if (shows === 'chat') renderJobChat();
}

export function toggleJobChat(): void {
  setRail(railShowing() === 'chat' ? null : 'chat');
}

// Shown in the rail (desktop) or as the phone's Job Chat view.
const chatShown = () => railShowing() === 'chat' || document.body.dataset.mobileView === 'jobchat';

// ---- The feed ----

interface ChatRow { job: Job; comment: any }
export function buildJobChatFeed(): ChatRow[] {
  const rows: ChatRow[] = [];
  jobs.forEach(function (job) {
    if (job.archived) return;
    if (!isJobVisibleToMe(job)) return;
    ((job.comments as any[]) || []).forEach(function (c) { rows.push({ job: job, comment: c }); });
  });
  rows.sort(function (a, b) { return (b.comment.when || 0) - (a.comment.when || 0); });
  return rows;
}

function renderComposeOptions(): void {
  const select = document.getElementById('jobChatJobPicker') as HTMLSelectElement | null;
  if (!select) return;
  const prevValue = select.value;
  const visibleJobs = jobs.filter(function (j) { return !j.archived && isJobVisibleToMe(j); })
    .slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
  // A blank "Select a job…" first, so nobody posts to whichever job happened to sort first
  // without choosing it. Whatever was picked stays picked across a refresh.
  select.innerHTML = '<option value="">Select a job&hellip;</option>' + visibleJobs.map(function (j) {
    return '<option value="' + escapeHtml(String(j.id)) + '">' + escapeHtml(j.name) + '</option>';
  }).join('');
  if (visibleJobs.some(function (j) { return j.id === prevValue; })) select.value = prevValue;
  updateJobChatComposeState();
}

// Post stays off until a real job is picked (applyPermissionGating() in src/app/project.ts
// re-asserts this after its own sweep).
export function updateJobChatComposeState(): void {
  const select = document.getElementById('jobChatJobPicker') as HTMLSelectElement | null;
  const postBtn = document.getElementById('jobChatPostBtn') as HTMLButtonElement | null;
  if (!select || !postBtn) return;
  postBtn.disabled = !select.value;
}

// The same shape the job window's own comments use (job-comment-item.tsx), plus which job each
// message is on. Reply boxes use their own "chat-" ids: the job window's comment list can be in the
// page at the same time.
function itemProps(job: Job, c: any): JobChatItemProps {
  const replies = (c.replies || []).slice().sort(function (a: any, b: any) { return (a.when || 0) - (b.when || 0); });
  const replyProps: JobChatReply[] = replies.map(function (r: any) {
    return {
      replyKey: r.id,
      author: r.author || 'Someone',
      whenLabel: formatCommentWhen(r.when),
      text: r.text,
      onDelete: () => deleteJobReply(job.id, c.id, r.id),
    };
  });
  return {
    itemKey: c.id,
    jobName: job.name,
    jobColor: job.color || '#3949ab',
    important: !!c.important,
    author: c.author || 'Someone',
    whenLabel: formatCommentWhen(c.when),
    text: c.text,
    replies: replyProps,
    replyRowId: 'chat-reply-row-' + c.id,
    replyTextareaId: 'chat-reply-ta-' + c.id,
    onOpenJob: () => editJob(job.id),
    onDeleteComment: () => deleteJobComment(job.id, c.id),
    onToggleReply: (e: MouseEvent) => toggleChatReplyBox(c.id, e),
    onReplyKeyDown: (e: KeyboardEvent) => handleChatReplyKey(e, job.id, c.id),
    onPostReply: () => addChatReply(job.id, c.id),
  };
}

// The newest messages only; "Show older messages" adds another page. Drawing every comment on every
// job (8,000+ on a large project) on each update froze the page for over half a second.
const PAGE = 100;
let limit = PAGE;

export function renderJobChat(): void {
  const listEl = document.getElementById('jobChatList');
  if (!listEl) return;
  renderComposeOptions();
  const rows = buildJobChatFeed();
  const shown = rows.slice(0, limit);
  renderJobCommentFeedInto(listEl, shown.map(function (row) { return itemProps(row.job, row.comment); }),
    rows.length - shown.length, function () { limit += PAGE; renderJobChat(); });
  applyPermissionGating(); // rebuilt on every feed refresh, outside renderAll()'s own sweep
}

// renderAll() and incoming changes call this: nothing to do while the chat is closed (it is drawn
// fresh each time it opens).
export function renderJobChatIfShown(): void {
  if (chatShown()) renderJobChat();
}

export function postJobChatComment(): void {
  const select = document.getElementById('jobChatJobPicker') as HTMLSelectElement | null;
  const input = document.getElementById('jobChatInput') as HTMLInputElement | null;
  if (!select || !input || !select.value) return;
  const posted = postJobComment(select.value, input.value, false);
  if (posted) input.value = '';
}

export function toggleChatReplyBox(commentId: string, event?: Event): void {
  if (event) event.stopPropagation();
  const row = document.getElementById('chat-reply-row-' + commentId) as HTMLElement | null;
  if (!row) return;
  const isOpen = row.style.display === 'flex';
  document.querySelectorAll('#jobChatList .job-comment-reply-input-row').forEach(function (r) { (r as HTMLElement).style.display = 'none'; });
  if (!isOpen) {
    row.style.display = 'flex';
    const ta = document.getElementById('chat-reply-ta-' + commentId);
    if (ta) ta.focus();
  }
}

export function addChatReply(jobId: string, commentId: string): void {
  const ta = document.getElementById('chat-reply-ta-' + commentId) as HTMLTextAreaElement | null;
  const posted = postJobReply(jobId, commentId, ta ? ta.value : false);
  if (posted && ta) ta.value = '';
}

function handleChatReplyKey(event: KeyboardEvent, jobId: string, commentId: string): void {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    addChatReply(jobId, commentId);
  }
}

// static-event-wiring.ts calls this once at start.
export function initJobChat(): void {
  const btn = document.getElementById('jobChatToggleBtn');
  if (btn) btn.addEventListener('click', toggleJobChat);
  const select = document.getElementById('jobChatJobPicker');
  if (select) select.addEventListener('change', updateJobChatComposeState);
  const input = document.getElementById('jobChatInput');
  if (input) input.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') { e.preventDefault(); postJobChatComment(); } });
  const post = document.getElementById('jobChatPostBtn');
  if (post) post.addEventListener('click', postJobChatComment);
}

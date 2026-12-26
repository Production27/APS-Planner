// The attachments panel the card window (board-card-form.ts) and the job window
// (job-form.ts) share: uploading, listing and removing a card's files.
import type { BoardCard } from '../core/types';
import { API_BASE_URL } from '../core/constants';
import { escapeHtml } from '../utils/html';
import { isPanelActive, showToast } from '../utils/ui';
import { hasMinTier } from '../auth/permissions';
import { getStoredSessionToken } from '../auth/session';
import { fetchWithReauth } from '../app/worker-client';
import { applyPermissionGating, saveBoardCards, saveProjects } from '../app/project';
import { logActivity, pushProjectToShared } from '../sync/outbound';
import { refreshCardAttachmentsIfOpen } from './board-card-form';
import { renderBoard } from './board';
import { refreshJobAttachmentsIfOpen } from './job-form';

// Files upload to R2 (attachments/<uuid>.<ext>) instead of being embedded
// as inline base64 — a single job/card object staying small regardless of
// how many photos/PDFs get attached to it matters a lot now that the whole
// project gets pushed/broadcast as one message on every routine save (see
// pushProjectToShared() in sync/outbound.ts). Existing attachments from
// before this migration still carry `dataUrl` instead of `key` —
// attachmentSrc() below renders either shape so nothing already attached
// silently breaks.
export const MAX_ATTACHMENT_SIZE = 25 * 1024 * 1024; // 25MB — was 3MB when attachments lived inline in localStorage; R2 has no such pressure

export interface Attachment {
  id: number;
  name: string;
  size: number;
  isImage?: boolean;
  key?: string;
  dataUrl?: string;
}

// Synchronous, so it can be dropped straight into a rendered href/src
// attribute — reads whatever session token is already cached rather than
// minting/refreshing one (that needs a network round-trip, which a
// synchronous render can't wait on). By the time attachments are being
// rendered at all, a valid token is essentially always already cached from
// login/the room connection; a missing or expired one just makes the
// resulting link 401 when clicked, same failure mode as a stale link would
// show anyway.
function attachmentDownloadUrl(key: string): string {
  const token = getStoredSessionToken();
  return API_BASE_URL + 'attachments/download?token=' + encodeURIComponent(token || '') + '&key=' + encodeURIComponent(key);
}

function attachmentSrc(att: Attachment): string {
  return att.key ? attachmentDownloadUrl(att.key) : (att.dataUrl || '');
}

async function uploadAttachmentFile(file: File): Promise<{ key: string; name: string }> {
  // Token as a header, not a query param — this request's body IS the raw
  // file, so there's no JSON body to put it in the way every other POST
  // endpoint does (matches the Worker's handleAttachmentUpload()).
  const url = API_BASE_URL + 'attachments/upload?name=' + encodeURIComponent(file.name) +
    '&type=' + encodeURIComponent(file.type || 'application/octet-stream');
  const res = await fetchWithReauth(url, function (token) {
    return { method: 'POST', headers: { 'X-Aps-Token': token }, body: file };
  });
  if (!res.ok) throw new Error('Upload failed: ' + res.status);
  return res.json(); // { key, name }
}

// Best-effort, fire-and-forget — a failed cleanup leaves an orphaned R2
// object (harmless, just unused storage) rather than blocking the user's
// actual intent (removing the attachment from the job/card). Uses
// whatever token is already cached, same reasoning as attachmentDownloadUrl()
// above — not worth minting a fresh one for a call this disposable.
function deleteAttachmentFile(key: string): void {
  if (!key) return;
  const token = getStoredSessionToken();
  fetch(API_BASE_URL + 'attachments/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: token, key: key }),
  }).catch(function (err) { console.error('Failed to delete attachment file ' + key, err); });
}

// The card an attachment belongs to, fixed when an upload starts: it goes
// there however long it takes, whatever is open by then. A new job that isn't
// saved yet has no card; its form keeps the files (draftArrayGetter) until the
// job is created, which fills in cardId, or is abandoned, which sets `gone`.
export interface AttachmentTarget {
  projectId: string;
  cardId: string | null;
  gone?: boolean;
}

export interface AttachmentPanelConfig {
  draftArrayGetter: () => Attachment[];
  draftArraySetter: (arr: Attachment[]) => void;
  containerId: string;
  removeHandlerName: string;
  getTarget: () => AttachmentTarget | null;
}

// Changes the stored list of the target's card, as it is right now, so a file
// a teammate just added stays. False if there is no such card any more.
function changeStoredAttachments(target: AttachmentTarget, change: (list: Attachment[]) => Attachment[]): boolean {
  const isActive = target.projectId === activeProjectId;
  const proj = projects[target.projectId];
  const cards: BoardCard[] = isActive ? boardCards : ((proj && proj.boardCards) || []);
  const card = target.cardId === null ? undefined : cards.find((c) => String(c.id) === String(target.cardId));
  if (!card) return false;
  card.attachments = change((card.attachments || []) as Attachment[]);
  if (!isActive) {
    // The user has switched projects since the upload started.
    saveProjects();
    pushProjectToShared(target.projectId);
    return true;
  }
  saveBoardCards();
  logActivity('updated card "' + card.title + '"');
  if (isPanelActive('board')) renderBoard();
  refreshCardAttachmentsIfOpen(card);
  refreshJobAttachmentsIfOpen(card.id);
  return true;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

// Shared behind Job Manager's and the card modal's attachment panels
// (previously renderJobAttachments()/renderAttachments(),
// handleJobAttachmentUpload()/handleAttachmentUpload(),
// removeJobAttachment()/removeAttachment() — near-full duplicates of each
// other, confirmed already drifted once). config shape: {draftArrayGetter,
// draftArraySetter, containerId, removeHandlerName, getTarget} — the
// getter/setter pair exists because each caller's draft array is
// reassigned (filtered), not just mutated in place, so a plain reference
// wouldn't see removals. removeHandlerName is the caller's own
// thin-wrapper function name (e.g. "removeJobAttachment"), embedded
// literally in the rendered onclick= so each panel's remove button keeps
// calling its own stable global name rather than this shared one plus a
// config object.
export function renderAttachmentPanel(config: AttachmentPanelConfig): void {
  const container = document.getElementById(config.containerId);
  if (!container) return;
  const items = config.draftArrayGetter();
  if (!items.length) {
    container.innerHTML = '<p style="font-size: var(--t-xs);color:var(--text-light);">No attachments yet.</p>';
    return;
  }
  container.innerHTML = items.map((att) => {
    const src = attachmentSrc(att);
    const thumb = att.isImage
      ? '<img class="att-thumb" src="' + escapeHtml(src) + '">'
      : '<div class="att-icon"><svg viewBox="0 0 24 24" width="15" height="15" style="vertical-align:-3px;margin-right: var(--s-0-75)" xmlns="http://www.w3.org/2000/svg"><rect x="3" y="4" width="18" height="16" rx="2" fill="#e8eaf6" stroke="#3949ab" stroke-width="1.5"/><circle cx="8" cy="9" r="1.8" fill="#f0ad4e"/><path d="M4 18l5-6 4 4 3-3 5 5" stroke="#3949ab" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg></div>';
    return '<div class="attachment-item">' +
      '<a href="' + escapeHtml(src) + '" download="' + escapeHtml(att.name) + '" target="_blank" style="display:flex;align-items:center;gap: var(--s-2-5);flex:1;min-width:0;text-decoration:none;">' +
      thumb +
      '<div class="att-info"><span class="att-name">' + escapeHtml(att.name) + '</span><span class="att-size">' + formatFileSize(att.size) + '</span></div>' +
      '</a>' +
      '<button class="att-remove" data-min-tier="editor" onclick="' + config.removeHandlerName + '(' + escapeHtml(JSON.stringify(att.id)) + ')">×</button>' +
      '</div>';
  }).join('');
  applyPermissionGating(); // rebuilt on every attachment change, outside renderAll()'s own sweep
}

export function handleAttachmentPanelUpload(e: Event, config: AttachmentPanelConfig): void {
  if (!hasMinTier('editor')) return;
  const files = Array.from((e.target as HTMLInputElement).files || []);
  const target = config.getTarget();
  if (!target) { showToast('There is no card to attach this to', 'error'); return; }
  files.forEach(function (file) {
    if (file.size > MAX_ATTACHMENT_SIZE) {
      showToast('"' + file.name + '" is too large (max 25MB)', 'error');
      return;
    }
    const localId = Date.now() + Math.random();
    uploadAttachmentFile(file).then(function (result) {
      const item: Attachment = {
        id: localId,
        name: file.name,
        size: file.size,
        // Matches the Worker's own isSafeInlineImageType() — svg+xml is
        // excluded because it's now always force-downloaded server-side
        // (can carry embedded scripts), so treating it as isImage here
        // would just render as a broken thumbnail.
        isImage: file.type.startsWith('image/') && file.type !== 'image/svg+xml',
        key: result.key,
      };
      if (target.cardId === null && !target.gone) {
        config.draftArraySetter(config.draftArrayGetter().concat([item]));
        renderAttachmentPanel(config);
        return;
      }
      if (changeStoredAttachments(target, (list) => list.concat([item]))) return;
      deleteAttachmentFile(result.key);
      showToast('"' + file.name + '" was not attached: the job it was for is gone', 'error');
    }).catch(function (err) {
      console.error('Attachment upload failed', err);
      showToast('"' + file.name + '" failed to upload — ' + err.message, 'error');
    });
  });
  (e.target as HTMLInputElement).value = '';
}

// A duplicated job's attachments have text ids, an uploaded one's a number.
export function removeAttachmentPanelItem(id: number | string, config: AttachmentPanelConfig): void {
  if (!hasMinTier('editor')) return;
  const att = config.draftArrayGetter().find(function (a) { return String(a.id) === String(id); });
  const without = (list: Attachment[]) => list.filter((a) => String(a.id) !== String(id));
  const target = config.getTarget();
  if (target && target.cardId === null) {
    config.draftArraySetter(without(config.draftArrayGetter()));
    renderAttachmentPanel(config);
  } else if (!target || !changeStoredAttachments(target, without)) {
    return;
  }
  if (att && att.key) deleteAttachmentFile(att.key);
}

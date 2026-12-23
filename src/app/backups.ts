// Backups (shared room, via the Cloudflare Worker). Uses the caller's own
// logged-in session token — same as every other authenticated action —
// and the Worker itself additionally requires that account be Admin-tier.
import { openModal, closeModal, showToast } from '../utils/ui';
import { postUsersEndpoint, fetchWithReauth } from './worker-client';
import { applyPermissionGating } from './project';
import { API_BASE_URL } from '../core/constants';
import { logActivity } from '../sync/outbound';

// What the window is listing. Projects unless changed with the picker in the
// status line, which only a server that keeps the other parts gets.
let shownPart = 'projects';
const PART_NAMES: Record<string, string> = { projects: 'Projects', shop: 'Shop records', audit: 'Audit log', accounts: 'Accounts' };

function agoText(ms: number): string {
  const hours = Math.floor(ms / 3600000);
  if (hours < 1) return 'less than an hour ago';
  if (hours < 48) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
  return Math.floor(hours / 24) + ' days ago';
}

// The age of the last good copy, and any part that is behind.
function showBackupStatus(statusEl: HTMLElement, data: any): void {
  if (!data.status) return; // older server
  const last = data.status[data.part] && data.status[data.part].lastGoodAt;
  statusEl.textContent += '. Last good one: ' + (last ? agoText(Date.now() - last) : 'none yet') + '.';
  const behind = Object.keys(data.status).filter(function(p) { return data.status[p].overdue || data.status[p].error; });
  if (behind.length) {
    const warn = document.createElement('div');
    warn.style.cssText = 'color:var(--danger-text); font-weight:600;';
    warn.textContent = 'Not backed up on time: ' + behind.map(function(p) { return PART_NAMES[p] || p; }).join(', ') + '.';
    statusEl.appendChild(warn);
  }
  const pick = document.createElement('select');
  pick.setAttribute('aria-label', 'Which backups to show');
  pick.style.cssText = 'display:block; margin-top: var(--s-1-5);';
  Object.keys(data.status).forEach(function(p) { pick.add(new Option(PART_NAMES[p] || p, p, false, p === data.part)); });
  pick.addEventListener('change', function() { shownPart = pick.value; loadBackupsList(); });
  statusEl.appendChild(pick);
}

export function openBackupsModal(): void {
  shownPart = 'projects';
  openModal('backupsModal');
  loadBackupsList();
}
export function closeBackupsModal(): void {
  closeModal('backupsModal');
}

export async function triggerBackupNow(): Promise<void> {
  const statusEl = document.getElementById('backupsListStatus')!;
  statusEl.textContent = 'Running backup…';
  try {
    // postUsersEndpoint() — POST + JSON body, not a GET query string
    // carrying the admin password into Worker access logs.
    await postUsersEndpoint('trigger-backup', {});
    logActivity('triggered manual backup');
    showToast('Backup saved', 'success');
    loadBackupsList();
  } catch (err: any) {
    statusEl.textContent = '';
    showToast('Backup failed: ' + err.message, 'error');
  }
}

export async function loadBackupsList(): Promise<void> {
  const statusEl = document.getElementById('backupsListStatus')!;
  const listEl = document.getElementById('backupsList')!;
  statusEl.textContent = 'Loading…';
  listEl.innerHTML = '';
  try {
    const data = await postUsersEndpoint('list-backups', { part: shownPart });
    statusEl.textContent = `${data.backups.length} backup(s) — most recent first`;
    showBackupStatus(statusEl, data);
    if (!data.backups.length) {
      listEl.innerHTML = '<div style="padding: var(--s-3-5); color:var(--text-secondary);">No backups yet.</div>';
      return;
    }
    data.backups.forEach((b: any) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex; align-items:center; justify-content:space-between; padding: var(--s-2-5) var(--s-3); border-bottom:1px solid var(--border); gap: var(--s-2);';
      const isSafety = b.key.includes('pre-restore-safety');
      row.innerHTML = `
        <div style="min-width:0;">
          <div style="font-size: var(--t-base); font-weight:600;">${isSafety ? '<svg viewBox="0 0 24 24" width="15" height="15" style="vertical-align:-3px;margin-right: var(--s-0-75)" xmlns="http://www.w3.org/2000/svg"><path d="M12 2l8 3v6c0 5-3.5 8.5-8 11-4.5-2.5-8-6-8-11V5l8-3z" fill="#3949ab"/><path d="M8.5 12l2.5 2.5 5-5" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg> Safety snapshot' : '<svg viewBox="0 0 24 24" width="15" height="15" style="vertical-align:-3px;margin-right: var(--s-0-75)" xmlns="http://www.w3.org/2000/svg"><path d="M3 8l9-4 9 4-9 4-9-4z" fill="#d7ccc8"/><path d="M3 8v9l9 4V12L3 8z" fill="#bcaaa4"/><path d="M21 8v9l-9 4V12l9-4z" fill="#a1887f"/></svg> Backup'}</div>
          <div style="font-size: var(--t-sm); color:var(--text-secondary);">${b.date}</div>
        </div>
        <div style="display:flex; gap: var(--s-1-5); flex-shrink:0;">
          <button class="btn btn-secondary" style="padding: var(--s-1) var(--s-2-5); font-size: var(--t-sm);" data-action="download" data-min-tier="admin"><svg viewBox="0 0 24 24" width="15" height="15" style="vertical-align:-3px;margin-right: var(--s-0-75)" xmlns="http://www.w3.org/2000/svg"><path d="M12 3v12m0 0l-5-5m5 5l5-5" stroke="#28a745" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/><rect x="4" y="19" width="16" height="2.5" rx="1.25" fill="#28a745"/></svg></button>
          <button class="btn btn-danger" style="padding: var(--s-1) var(--s-2-5); font-size: var(--t-sm);" data-action="restore" data-min-tier="admin"><svg viewBox="0 0 24 24" width="15" height="15" style="vertical-align:-3px;margin-right: var(--s-0-75)" xmlns="http://www.w3.org/2000/svg"><path d="M6 8H3V5" stroke="#3949ab" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 8a9 9 0 1 1 2 8" stroke="#3949ab" stroke-width="2" fill="none" stroke-linecap="round"/></svg> Restore</button>
        </div>`;
      // The accounts file holds password hashes and never leaves the server.
      if (data.part === 'accounts') row.querySelector('[data-action="download"]')!.remove();
      else row.querySelector('[data-action="download"]')!.addEventListener('click', () => downloadBackupFile(b.key));
      row.querySelector('[data-action="restore"]')!.addEventListener('click', () => restoreBackupFile(b.key, b.date));
      listEl.appendChild(row);
    });
    applyPermissionGating(); // rebuilt on every list refresh, outside renderAll()'s own sweep
  } catch (err: any) {
    statusEl.textContent = '';
    showToast('Could not load backups: ' + err.message, 'error');
  }
}

export async function downloadBackupFile(key: string): Promise<void> {
  try {
    const res = await fetchWithReauth(API_BASE_URL + 'download-backup', function(token) {
      return {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: token, key: key }),
      };
    });
    if (!res.ok) {
      const data = await res.json().catch(function() { return {}; });
      throw new Error(data.error || ('Download failed: ' + res.status));
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = 'aps-backup-' + key.split('/').pop();
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objectUrl);
  } catch (err: any) {
    showToast('Download failed: ' + err.message, 'error');
  }
}

// What each restore does, in the first question.
function restoreQuestion(key: string, dateLabel: string): string {
  if (key.startsWith('backups-shop/')) return `Put the shop records (panels built, saw counts, morning reports, job folders) back to:\n\n${dateLabel}\n\nThis replaces what is there now. A safety copy is saved first. Continue?`;
  if (key.startsWith('backups-audit/')) return `Put back audit log entries missing from this day's copy (${dateLabel})?\n\nNothing already in the log is changed.`;
  return `Restore the SHARED project back to the backup from:\n\n${dateLabel}\n\n` +
    `This replaces the live data for everyone and briefly disconnects the team while it happens. ` +
    `A safety snapshot of today's current data is saved automatically first, so this can be undone. Continue?`;
}

// Accounts come back by name: someone removed on purpose shouldn't return unasked.
async function pickAccounts(key: string): Promise<string[] | null> {
  const missing: string[] = (await postUsersEndpoint('restore-backup', { key: key })).missing || [];
  if (!missing.length) {
    showToast('No accounts are missing', 'success');
    return null;
  }
  const typed = window.prompt('These accounts are in the backup but not in TeamSync:\n\n' + missing.join(', ') + '\n\nType the usernames to bring back, with commas between them:');
  const names = (typed || '').split(',').map(function(n) { return n.trim().toLowerCase(); }).filter(function(n) { return missing.indexOf(n) !== -1; });
  if (!names.length) showToast('Restore cancelled', 'error');
  return names.length ? names : null;
}

export async function restoreBackupFile(key: string, dateLabel: string): Promise<void> {
  const extra: Record<string, unknown> = {};
  if (key.startsWith('backups-accounts/')) {
    try {
      const names = await pickAccounts(key);
      if (!names) return;
      extra.accounts = names;
    } catch (err: any) {
      showToast('Restore failed: ' + err.message, 'error');
      return;
    }
  } else if (!window.confirm(restoreQuestion(key, dateLabel))) return;

  const typed = window.prompt('Type RESTORE (all caps) to confirm this action:');
  if (typed !== 'RESTORE') {
    showToast('Restore cancelled', 'error');
    return;
  }

  const statusEl = document.getElementById('backupsListStatus')!;
  statusEl.textContent = 'Restoring… please wait';
  try {
    const done = await postUsersEndpoint('restore-backup', Object.assign({ key: key, confirm: 'RESTORE' }, extra));
    logActivity('restored from backup');
    if (done && done.withoutEmail && done.withoutEmail.length) {
      window.alert('Brought back without their email address, because another account uses it now: ' + done.withoutEmail.join(', ') + '. You can set a new one in Manage Users.');
    }
    showToast('Restore complete — reloading…', 'success');
    setTimeout(() => window.location.reload(), 1500);
  } catch (err: any) {
    statusEl.textContent = '';
    showToast('Restore failed: ' + err.message, 'error');
  }
}

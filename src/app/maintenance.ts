// Maintenance-mode banner + admin toggle (see worker's maintenance.ts).
// The server tells open apps the moment it changes (maintenancePushed()
// below); the check here covers whoever missed that, and older servers.
// Deliberately does NOT block
// #loginOverlay — an admin needs to be able to log in during a
// maintenance window to turn it back off, and gating login itself would
// have no upside (login doesn't touch shared project data). The block
// only ever applies AFTER identity resolves, and only to non-admins —
// see index.html's applyIdentityFromTokenPayload()'s call into this.
import { showToast } from '../utils/ui';
import { postUsersEndpoint } from './worker-client';
import { API_BASE_URL } from '../core/constants';
import { logActivity } from '../sync/outbound';

interface MaintenanceStatus {
  active: boolean;
  message: string;
}

// When it was last checked, whether it was on, and when the server last told us.
let checkedAt = 0, wasActive = false, pushedAt = 0;
const CHECK_EVERY_MS = 5 * 60 * 1000;
// What the check reads can be up to a minute behind what the server just said.
const PUSH_WINS_MS = 90 * 1000;

export async function checkMaintenanceStatus(): Promise<void> {
  if (Date.now() - pushedAt < PUSH_WINS_MS) return;
  checkedAt = Date.now();
  try {
    const res = await fetch(API_BASE_URL + 'maintenance-status?_v=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (Date.now() - pushedAt < PUSH_WINS_MS) return; // changed while this was on its way
    applyMaintenanceStatus(data);
  } catch (err) {
    // Offline or a network hiccup — not worth surfacing, same reasoning
    // as version-check.ts; the next periodic check (or the next
    // tab-focus) will just try again.
  }
}

// Split from checkMaintenanceStatus() so setMaintenanceMode() below can
// apply the worker's response immediately, without waiting for the next
// poll to reflect an admin's own change back to themselves.
export function applyMaintenanceStatus(status: MaintenanceStatus | null | undefined): void {
  wasActive = !!(status && status.active);
  const shouldBlock = !!(status && status.active) && roleConfirmed && currentUserRole !== 'admin';
  const overlay = document.getElementById('maintenanceOverlay')!;
  overlay.classList.toggle('show', shouldBlock);
  if (shouldBlock) document.getElementById('maintenanceOverlayMessage')!.textContent = status!.message;

  // The admin-side reminder (see #maintenanceAdminBanner in index.html).
  const adminBanner = document.getElementById('maintenanceAdminBanner');
  if (adminBanner) {
    adminBanner.classList.toggle('show', !!(status && status.active) && roleConfirmed && currentUserRole === 'admin');
    const offBtn = document.getElementById('maintenanceBannerOffBtn');
    if (offBtn) offBtn.onclick = function() { setMaintenanceMode(false); };
  }

  const toggle = document.getElementById('maintenanceToggle');
  if (toggle) toggle.classList.toggle('active', !!(status && status.active));
  const enableBtn = document.getElementById('maintenanceEnableBtn');
  if (enableBtn) {
    const isActive = !!(status && status.active);
    enableBtn.textContent = isActive ? 'Turn Off Maintenance Mode' : 'Turn On Maintenance Mode';
    enableBtn.onclick = function() { setMaintenanceMode(!isActive); };
  }
}

export function maintenancePushed(status: MaintenanceStatus | null | undefined): void {
  pushedAt = Date.now();
  applyMaintenanceStatus(status);
}

export function toggleMaintenancePanel(): void {
  document.getElementById('maintenancePanel')!.classList.toggle('open');
}

export async function setMaintenanceMode(active: boolean): Promise<void> {
  // Unlike Log Out and Switch Project (both of which already confirm —
  // see src/sync/outbound.ts and src/app/project.ts), turning this on had
  // no confirmation at all despite being the most consequential action in
  // the settings menu: it immediately blocks every non-admin user from
  // using the app. Matches those two's plain confirm() convention rather
  // than introducing a new modal just for this. Turning it back off isn't
  // guarded — that action only ever restores normal access, nothing to
  // confirm.
  if (active && !confirm('Turn on maintenance mode? This will block every non-admin user from using TeamSync until you turn it back off.')) return;
  const messageInput = document.getElementById('maintenanceMessageInput') as HTMLInputElement | null;
  const message = messageInput ? messageInput.value.trim() : '';
  try {
    const data = await postUsersEndpoint('maintenance-status/set', { active: active, message: message });
    showToast(active ? 'Maintenance mode turned on' : 'Maintenance mode turned off', active ? 'info' : 'success');
    logActivity(active ? 'turned on maintenance mode' : 'turned off maintenance mode');
    applyMaintenanceStatus(data.status);
    if (!active && messageInput) messageInput.value = '';
    document.getElementById('maintenancePanel')!.classList.remove('open');
  } catch (err: any) {
    showToast('Could not update maintenance mode: ' + err.message, 'error');
  }
}

document.addEventListener('visibilitychange', function() {
  if (document.visibilityState === 'visible') checkMaintenanceStatus();
});
// Every 5 minutes, or every 30 seconds while it is on so nobody waits for the
// all-clear. Not in a background tab: the line above checks when it comes back.
export function maintenanceTick(): void {
  if (document.visibilityState !== 'visible') return;
  if (wasActive || Date.now() - checkedAt >= CHECK_EVERY_MS) checkMaintenanceStatus();
}
setInterval(maintenanceTick, 30 * 1000);

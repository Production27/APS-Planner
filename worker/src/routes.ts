// --- THE ROUTES --- every address this Worker answers, and who may call it.
// (Two are elsewhere: the /room WebSocket, checked by the room object itself,
// and the Claude connector's OAuth addresses, in mcp/oauth.ts.)
//
// The role here and the check the handler was made with (route-auth.ts) must be
// the same or this doesn't compile. routes.test.mjs holds the same list plus
// the exact answer of every route to every kind of caller.
//   public     anyone                      user      any account
//   editor     an editor or above          admin     an admin
//   hub / saw  the office PC's / a saw's own key (Authorization: Bearer)
import { getRoomStub } from './room-stub.ts';
import { jsonResponse } from './http.ts';
import { checks } from './route-auth.ts';
import type { AppHandler, Auth, Checked } from './route-auth.ts';
import { handleAuth, handleAuthMfa } from './auth.ts';
import { handleSsoConfig, handleGoogleStart, handleGoogleCallback, handleSsoRedeem, handleSsoSettings, handleSsoLinkTicket } from './sso.ts';
import { handleAccountMe, handleAccountEmail } from './account.ts';
import { handleMfaStatus, handleMfaSetup, handleMfaEnable, handleMfaDisable, handleMfaRecoveryCodes, handleUsersResetMfa, handleSecurityPolicy } from './mfa-handlers.ts';
import { handleTriggerBackup, handleListBackups, handleDownloadBackup, handleRestoreBackup } from './backup.ts';
import { handleUsersList, handleUsersRoster, handleUsersAdd, handleUsersUpdate, handleUsersRemove, handleUsersResetPassword } from './users-admin.ts';
import { handleAttachmentUpload, handleAttachmentDownload, handleAttachmentDelete, handleAttachmentTrash } from './attachments.ts';
import { handleReportError, handleErrorsList } from './errors.ts';
import { handleAdminNotices, handleAdminNoticesSeen } from './admin-notices.ts';
import { handleMaintenanceStatus, handleSetMaintenanceStatus } from './maintenance.ts';
import { handleAuditExport, handleDataExport, handleDeletionStatus, handleDeletionSchedule, handleDeletionCancel } from './compliance.ts';
import { handleCalendarFeedLink, handleCalendarFeed } from './calendar-feed.ts';
import { handleNotificationState } from './notifications.ts';
import { handleAuthorize } from './mcp/authorize.ts';
import { handleConnectedApps } from './mcp/connected-apps.ts';
import { handleHubSync, handleHubFolders } from './hub.ts';
import { handleHubReport } from './report.ts';
import { handleHubMail } from './claude-mail.ts';
import { handleSawSync, handleSawList } from './saw.ts';
import { handleSawFilePut, handleSawFileGet, handleSawFileList, handleSawFilesDone } from './saw-files.ts';
import { handleHubProgress } from './progress.ts';
import { handleHubBuilt } from './built.ts';
import { handleHubStages } from './stage-assign.ts';
import { handleAssistantChat, handleAssistantConfirm, handleAssistantProbe } from './assistant/chat.ts';
import { handleBunkOrganizerOpen, handleBunkOrganizerProxy, handleBunkOrganizerProbe } from './bunk-organizer.ts';

export interface RouteCall { request: Request; env: Env; cors: Record<string, string>; ctx: ExecutionContext; url: URL }
type Method = 'GET' | 'POST' | 'ANY';
export interface Route { method: Method; path: string; auth: Auth; run: (c: RouteCall) => Promise<Response> }

// `path` is exact, or everything under it when it ends in "*". `call` is for a
// handler that takes something other than (request, env, cors, ctx).
function route<A extends Auth>(method: Method, path: string, auth: A, handler: Checked<A, AppHandler>): Route;
function route<A extends Auth, H>(method: Method, path: string, auth: A, handler: Checked<A, H>, call: (handler: H, c: RouteCall) => Promise<Response>): Route;
function route<A extends Auth, H>(method: Method, path: string, auth: A, handler: Checked<A, H>, call?: (handler: H, c: RouteCall) => Promise<Response>): Route {
  return { method, path, auth, run: (c) => (call ? call(handler, c) : (handler as unknown as AppHandler)(c.request, c.env, c.cors, c.ctx)) };
}

// For the status page (.github/workflows/status.yml). "ok" means this Worker
// AND the room Durable Object answered; it reveals nothing about the data.
const handleHealth = checks('public', async (_request: Request, env: Env, cors: Record<string, string>) => {
  try {
    const res = await getRoomStub(env).fetch('https://internal/internal/ping');
    if (!res.ok) throw new Error('room ' + res.status);
    return jsonResponse({ status: 'ok', time: new Date().toISOString() }, 200, cors);
  } catch (e) {
    return jsonResponse({ status: 'unavailable' }, 503, cors);
  }
});

export const ROUTES: Route[] = [
  route('GET', '/health', 'public', handleHealth),

  // Signing in (auth.ts); "/" is the older address of /auth. With Google
  // (sso.ts), start and callback are browser navigations, not fetches.
  route('ANY', '/', 'public', handleAuth),
  route('ANY', '/auth', 'public', handleAuth),
  route('POST', '/auth/mfa', 'public', handleAuthMfa),
  route('GET', '/sso/config', 'public', handleSsoConfig),
  route('GET', '/sso/google/start', 'public', handleGoogleStart, (h, c) => h(c.request, c.env, c.url)),
  route('GET', '/sso/google/callback', 'public', handleGoogleCallback, (h, c) => h(c.request, c.env, c.url, c.ctx)),
  route('POST', '/sso/redeem', 'public', handleSsoRedeem),
  route('POST', '/sso/settings', 'admin', handleSsoSettings),
  route('POST', '/sso/link-ticket', 'user', handleSsoLinkTicket),

  // One's own account. mfa/setup and mfa/enable also take the ticket of a
  // sign-in that is waiting for two-step to be set up.
  route('POST', '/account/me', 'user', handleAccountMe),
  route('POST', '/account/email', 'user', handleAccountEmail),
  route('POST', '/mfa/status', 'user', handleMfaStatus),
  route('POST', '/mfa/setup', 'user', handleMfaSetup),
  route('POST', '/mfa/enable', 'user', handleMfaEnable),
  route('POST', '/mfa/disable', 'user', handleMfaDisable),
  route('POST', '/mfa/recovery-codes', 'user', handleMfaRecoveryCodes),
  route('POST', '/connected-apps', 'user', handleConnectedApps),
  route('POST', '/notifications/state', 'user', handleNotificationState),
  route('POST', '/calendar-feed/link', 'user', handleCalendarFeedLink),
  // Fetched by Outlook and Google Calendar themselves: the secret is in the path.
  route('GET', '/cal/*', 'public', handleCalendarFeed, (h, c) => h(c.env, c.cors, c.url)),

  // Everyone's accounts. reset-password: one's own as any user, someone else's as an admin.
  route('POST', '/users/list', 'admin', handleUsersList),
  route('POST', '/users/roster', 'user', handleUsersRoster),
  route('POST', '/users/add', 'admin', handleUsersAdd),
  route('POST', '/users/update', 'admin', handleUsersUpdate),
  route('POST', '/users/remove', 'admin', handleUsersRemove),
  route('POST', '/users/reset-password', 'user', handleUsersResetPassword),
  route('POST', '/users/reset-mfa', 'admin', handleUsersResetMfa),
  route('POST', '/security/policy', 'admin', handleSecurityPolicy),

  // Running the place. All POST with the token in the body, downloads
  // included: a query string would land in the access logs.
  route('POST', '/trigger-backup', 'admin', handleTriggerBackup),
  route('POST', '/list-backups', 'admin', handleListBackups),
  route('POST', '/download-backup', 'admin', handleDownloadBackup),
  route('POST', '/restore-backup', 'admin', handleRestoreBackup),
  route('POST', '/report-error', 'public', handleReportError),
  route('POST', '/errors/list', 'admin', handleErrorsList),
  route('POST', '/admin/notices', 'admin', handleAdminNotices),
  route('POST', '/admin/notices/seen', 'admin', handleAdminNoticesSeen),
  route('GET', '/maintenance-status', 'public', handleMaintenanceStatus),
  route('POST', '/maintenance-status/set', 'admin', handleSetMaintenanceStatus),
  route('POST', '/audit/export', 'admin', handleAuditExport),
  route('POST', '/data/export', 'admin', handleDataExport),
  route('POST', '/data/delete/status', 'user', handleDeletionStatus),
  route('POST', '/data/delete/schedule', 'admin', handleDeletionSchedule),
  route('POST', '/data/delete/cancel', 'admin', handleDeletionCancel),

  // Attached files. The upload's body is the file itself, so its token comes in
  // a header; the download is opened as a link, so its token is in the address.
  route('POST', '/attachments/upload', 'editor', handleAttachmentUpload, (h, c) => h(c.request, c.env, c.cors, c.url)),
  route('ANY', '/attachments/download', 'user', handleAttachmentDownload, (h, c) => h(c.request, c.env, c.cors, c.url)),
  route('POST', '/attachments/delete', 'editor', handleAttachmentDelete),
  route('POST', '/attachments/trash', 'admin', handleAttachmentTrash),

  // The shop: job folders, progress, panels built, the morning report, the saws, Claude's mailbox.
  route('POST', '/hub/sync', 'hub', handleHubSync),
  route('POST', '/hub/stages', 'hub', handleHubStages),
  route('POST', '/hub/folders', 'editor', handleHubFolders),
  route('POST', '/hub/progress', 'user+hub', handleHubProgress),
  route('POST', '/hub/built', 'user+hub', handleHubBuilt),
  route('POST', '/hub/report', 'user', handleHubReport),
  route('POST', '/hub/saw', 'saw', handleSawSync),
  route('GET', '/hub/saw', 'hub', handleSawList),
  route('POST', '/hub/saw/file', 'saw', handleSawFilePut),
  route('GET', '/hub/saw/file', 'hub', handleSawFileGet, (h, c) => h(c.request, c.env, c.url)),
  route('GET', '/hub/saw/files', 'hub', handleSawFileList),
  route('POST', '/hub/saw/files/done', 'hub', handleSawFilesDone),
  route('ANY', '/hub/mail/*', 'hub', handleHubMail, (h, c) => h(c.request, c.env, c.url.pathname.slice('/hub/mail/'.length))),

  // The assistant, and the Bunk Organizer (its pages carry their pass in the path).
  route('POST', '/assistant/chat', 'user', handleAssistantChat),
  route('POST', '/assistant/confirm', 'user', handleAssistantConfirm),
  route('POST', '/assistant/probe', 'hub', handleAssistantProbe),
  route('POST', '/bo/open', 'editor', handleBunkOrganizerOpen),
  route('GET', '/bo/probe', 'hub', handleBunkOrganizerProbe, (h, c) => h(c.request, c.env, c.url)),
  route('ANY', '/bo/s/*', 'public', handleBunkOrganizerProxy, (h, c) => h(c.request, c.env, c.url)),

  // The Claude connector's sign-in and consent page.
  route('GET', '/authorize', 'public', handleAuthorize, (h, c) => h(c.request, c.env, c.ctx)),
  route('POST', '/authorize', 'public', handleAuthorize, (h, c) => h(c.request, c.env, c.ctx)),
];

const exact = new Map(ROUTES.filter((r) => !r.path.endsWith('*')).map((r) => [r.method + ' ' + r.path, r]));
const under = ROUTES.filter((r) => r.path.endsWith('*'));

export function findRoute(method: string, path: string): Route | undefined {
  return exact.get(method + ' ' + path) || exact.get('ANY ' + path)
    || under.find((r) => (r.method === 'ANY' || r.method === method) && path.startsWith(r.path.slice(0, -1)));
}

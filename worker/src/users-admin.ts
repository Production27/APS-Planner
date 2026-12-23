import { jsonResponse } from './http.ts';
import { VALID_TIERS } from './tiers.ts';
import { getRoomStub } from './room-stub.ts';
import {
  listAllUsers, toRoster,
  hashPasswordPBKDF2, genSaltHex, normalizeUsername, resolveCaller,
  verifyCredentials, bumpAuthFailure
} from './users.ts';
import { changeAccount, currentUser, currentUsers } from './accounts.ts';
import type { AccountResult } from './accounts.ts';
import { signRoomToken } from './room-token.ts';
import type { Identity, UserRecord } from './types.ts';
import { recordAudit, clientIp } from './audit.ts';

// Re-checked against the account as it is now rather than trusted off the token: an
// admin-gated endpoint must not honor a caller demoted after their token
// was minted, only after the token's own TTL expires. Shared by every
// admin-only handler below so a future one can't accidentally skip the
// fresh recheck the way handleUsersList and handleUsersResetPassword
// used to (both trusted caller.role straight off the token until this).
export async function requireAdmin(env: Env, caller: Identity | null, corsHeaders: Record<string, string>): Promise<{ error?: Response; user?: UserRecord }> {
  if (!caller) return { error: jsonResponse({ error: "Invalid credentials" }, 401, corsHeaders) };
  const user = await currentUser(env, caller.username);
  if (!user || user.role !== "admin") return { error: jsonResponse({ error: "Admin access required" }, 403, corsHeaders) };
  return { user };
}

// The answer when an account change was refused (accounts.ts).
export function accountProblem(r: AccountResult, corsHeaders: Record<string, string>): Response {
  const say: Record<string, [string, number]> = {
    'not-admin': ["Admin access required", 403], missing: ["User not found", 404], taken: ["That username is already taken", 409],
    changed: ["That account was just changed. Try again.", 409],
  };
  const [error, status] = say[r.problem || ''] || [r.error || "Something went wrong", r.problem === 'email' ? 400 : 503];
  return jsonResponse({ error }, status, corsHeaders);
}

export async function handleUsersList(request: Request, env: Env, corsHeaders: Record<string, string>): Promise<Response> {
  let body: { token?: string };
  try { body = await request.json(); } catch (e) { return jsonResponse({ error: "Invalid JSON body" }, 400, corsHeaders); }
  const caller = await resolveCaller(env, body);
  const admin = await requireAdmin(env, caller, corsHeaders);
  if (admin.error) return admin.error;
  const fresh = await currentUsers(env);
  const users = fresh ? toRoster(fresh) : await listAllUsers(env);
  return jsonResponse({ users }, 200, corsHeaders);
}

// Deliberately NOT admin-gated (unlike handleUsersList above) — this
// powers the client's per-checklist-stage "Visible to" picker, which any
// logged-in team member needs to pick a teammate from, not just admins.
// Strips role/createdAt/etc. down to just {username, displayName} so it
// can't be used as a lightweight admin-only-data leak.
export async function handleUsersRoster(request: Request, env: Env, corsHeaders: Record<string, string>): Promise<Response> {
  let body: { token?: string };
  try { body = await request.json(); } catch (e) { return jsonResponse({ error: "Invalid JSON body" }, 400, corsHeaders); }
  const caller = await resolveCaller(env, body);
  if (!caller) return jsonResponse({ error: "Invalid credentials" }, 401, corsHeaders);
  const users = await listAllUsers(env);
  return jsonResponse({ users: users.map(function(u) { return { username: u.username, displayName: u.displayName, isLead: !!u.isLead }; }) }, 200, corsHeaders);
}

interface UsersAddBody {
  token?: string;
  newUsername?: string;
  newPassword?: string;
  newDisplayName?: string;
  newRole?: string;
  newAssignedProjectId?: string;
  newIsLead?: boolean;
  newEmail?: string;
}

export async function handleUsersAdd(request: Request, env: Env, corsHeaders: Record<string, string>): Promise<Response> {
  let body: UsersAddBody;
  try { body = await request.json(); } catch (e) { return jsonResponse({ error: "Invalid JSON body" }, 400, corsHeaders); }
  const caller = await resolveCaller(env, body);
  const admin = await requireAdmin(env, caller, corsHeaders);
  if (admin.error) return admin.error;

  const newUsername = normalizeUsername(body.newUsername);
  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
  const newDisplayName = (typeof body.newDisplayName === "string" && body.newDisplayName.trim())
    ? body.newDisplayName.trim().slice(0, 60) : newUsername;
  const newRole = body.newRole && VALID_TIERS.includes(body.newRole) ? body.newRole : "editor";
  // Only meaningful for non-admin tiers — an admin is never project-scoped.
  const newAssignedProjectId = (newRole !== "admin" && typeof body.newAssignedProjectId === "string" && body.newAssignedProjectId)
    ? body.newAssignedProjectId : null;
  const newIsLead = !!body.newIsLead;

  if (!newUsername || !/^[a-z0-9._-]{2,40}$/.test(newUsername)) {
    return jsonResponse({ error: "Username must be 2-40 characters (letters, numbers, . _ -)" }, 400, corsHeaders);
  }
  if (newPassword.length < 8) {
    return jsonResponse({ error: "Password must be at least 8 characters" }, 400, corsHeaders);
  }
  if (await currentUser(env, newUsername)) {
    return jsonResponse({ error: "That username is already taken" }, 409, corsHeaders);
  }

  const salt = genSaltHex();
  const passwordHash = await hashPasswordPBKDF2(newPassword, salt);
  const record: UserRecord = {
    username: newUsername,
    displayName: newDisplayName,
    role: newRole,
    assignedProjectId: newAssignedProjectId,
    isLead: newIsLead,
    passwordHash,
    salt,
    createdAt: Date.now()
  };
  const saved = await changeAccount(env, { op: 'create', actor: admin.user!.username, record, email: { address: body.newEmail, confirmed: true } });
  if (!saved.ok) return accountProblem(saved, corsHeaders);
  await recordAudit(env, { user: admin.user!.username, role: 'admin', action: 'Added user account', item: newUsername, ip: clientIp(request), details: 'role: ' + newRole + (newAssignedProjectId ? ', project: ' + newAssignedProjectId : '') });
  return jsonResponse({ success: true }, 200, corsHeaders);
}

interface RoleProjectChangeBody {
  newRole?: string;
  newAssignedProjectId?: string | null;
}

// Pure decision logic pulled out of handleUsersUpdate() below so it's
// independently testable — an isLead-only edit shouldn't force a
// reconnect, only an actual role/project change should.
export function computeRoleProjectChange(target: UserRecord, body: RoleProjectChangeBody): { roleChanged: boolean; projectChanged: boolean; newAssignedProjectId: string | null } {
  const roleChanged = target.role !== body.newRole;
  const newAssignedProjectId = (body.newRole !== "admin" && typeof body.newAssignedProjectId === "string" && body.newAssignedProjectId)
    ? body.newAssignedProjectId : null;
  const projectChanged = target.assignedProjectId !== newAssignedProjectId;
  return { roleChanged, projectChanged, newAssignedProjectId };
}

// Admin-only: reassign an EXISTING account's tier and/or project scope
// without deleting/recreating it (which would also force a password reset).
// Same shape as handleUsersResetPassword below, plus handleUsersRemove's
// last-admin guard reused here so the last true admin can't be demoted away,
// same rationale as not being able to delete the last admin account.
// Best-effort — worst case a stale-permission connection just persists
// until its token naturally expires (see ApsRoom's /internal/kick-user
// for why closing the socket is what actually matters here, not this
// call itself failing or succeeding).
export async function kickUserFromRoom(env: Env, targetUsername: string): Promise<void> {
  try {
    await getRoomStub(env).fetch('https://internal/internal/kick-user?username=' + encodeURIComponent(targetUsername), { method: 'POST' });
  } catch (e) { /* best-effort */ }
}

interface UsersUpdateBody extends RoleProjectChangeBody {
  token?: string;
  targetUsername?: string;
  newIsLead?: boolean;
  // undefined = leave as is, '' = unlink.
  newEmail?: string;
}

export async function handleUsersUpdate(request: Request, env: Env, corsHeaders: Record<string, string>): Promise<Response> {
  let body: UsersUpdateBody;
  try { body = await request.json(); } catch (e) { return jsonResponse({ error: "Invalid JSON body" }, 400, corsHeaders); }
  const caller = await resolveCaller(env, body);
  const admin = await requireAdmin(env, caller, corsHeaders);
  if (admin.error) return admin.error;

  const targetUsername = normalizeUsername(body.targetUsername);
  const target = await currentUser(env, targetUsername);
  if (!target) return jsonResponse({ error: "User not found" }, 404, corsHeaders);

  if (!body.newRole || !VALID_TIERS.includes(body.newRole)) {
    return jsonResponse({ error: "Invalid role" }, 400, corsHeaders);
  }
  if (body.newAssignedProjectId !== null && body.newAssignedProjectId !== undefined && typeof body.newAssignedProjectId !== "string") {
    return jsonResponse({ error: "Invalid project assignment" }, 400, corsHeaders);
  }

  const saved = await changeAccount(env, {
    op: 'change', username: targetUsername, actor: admin.user!.username,
    set: { role: body.newRole, assignedProjectId: computeRoleProjectChange(target, body).newAssignedProjectId, isLead: !!body.newIsLead },
    email: body.newEmail !== undefined ? { address: body.newEmail, confirmed: true } : undefined,
  });
  if (saved.problem === 'last-admin') return jsonResponse({ error: "Can't demote the last admin account" }, 400, corsHeaders);
  if (!saved.ok) return accountProblem(saved, corsHeaders);
  const now = saved.user!;
  const { roleChanged, projectChanged } = computeRoleProjectChange(saved.before!, body);

  if (roleChanged || projectChanged) {
    await kickUserFromRoom(env, targetUsername);
  }
  await recordAudit(env, { user: admin.user!.username, role: 'admin', action: 'Changed user account', item: targetUsername, ip: clientIp(request), details: 'role: ' + now.role + ', project: ' + (now.assignedProjectId || 'all') + ', lead: ' + (now.isLead ? 'yes' : 'no') + ', email: ' + (now.email || 'none') });

  return jsonResponse({ success: true }, 200, corsHeaders);
}

export async function handleUsersRemove(request: Request, env: Env, corsHeaders: Record<string, string>): Promise<Response> {
  let body: { token?: string; targetUsername?: string };
  try { body = await request.json(); } catch (e) { return jsonResponse({ error: "Invalid JSON body" }, 400, corsHeaders); }
  const caller = await resolveCaller(env, body);
  const admin = await requireAdmin(env, caller, corsHeaders);
  if (admin.error) return admin.error;

  const targetUsername = normalizeUsername(body.targetUsername);
  const removed = await changeAccount(env, { op: 'remove', username: targetUsername, actor: admin.user!.username });
  if (removed.problem === 'last-admin') return jsonResponse({ error: "Can't remove the last admin account" }, 400, corsHeaders);
  if (!removed.ok) return accountProblem(removed, corsHeaders);
  await kickUserFromRoom(env, targetUsername);
  await recordAudit(env, { user: admin.user!.username, role: 'admin', action: 'Removed user account', item: targetUsername, ip: clientIp(request) });
  return jsonResponse({ success: true }, 200, corsHeaders);
}

export async function handleUsersResetPassword(request: Request, env: Env, corsHeaders: Record<string, string>): Promise<Response> {
  let body: { token?: string; targetUsername?: string; newPassword?: string; currentPassword?: string };
  try { body = await request.json(); } catch (e) { return jsonResponse({ error: "Invalid JSON body" }, 400, corsHeaders); }
  const caller = await resolveCaller(env, body);
  if (!caller) return jsonResponse({ error: "Invalid credentials" }, 401, corsHeaders);

  const targetUsername = normalizeUsername(body.targetUsername);
  const isSelfService = !!caller.username && caller.username === targetUsername;
  let checkedHash: string | undefined;
  if (isSelfService) {
    // Changing your own password needs the current one, so someone at an
    // unlocked computer can't take over the account.
    const verified = await verifyCredentials(env, caller.username, body.currentPassword);
    if (!verified) {
      await bumpAuthFailure(env, "authfail:" + targetUsername);
      return jsonResponse({ error: "Your current password is incorrect" }, 403, corsHeaders);
    }
    checkedHash = verified.passwordHash;
  } else {
    // Same fresh-from-KV recheck as every other admin-gated handler now
    // uses — this branch used to trust caller.role straight off the
    // token, unlike its siblings, so a demoted admin could reset another
    // user's password until the token's own TTL expired.
    const admin = await requireAdmin(env, caller, corsHeaders);
    if (admin.error) return admin.error;
  }

  const target = await currentUser(env, targetUsername);
  if (!target) return jsonResponse({ error: "User not found" }, 404, corsHeaders);

  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
  if (newPassword.length < 8) {
    return jsonResponse({ error: "Password must be at least 8 characters" }, 400, corsHeaders);
  }

  const salt = genSaltHex();
  // Signs out every existing session of this account (see
  // resolveIdentityFromToken()). Someone changing their own password
  // gets a fresh session token in the response below.
  const saved = await changeAccount(env, {
    op: 'change', username: targetUsername, actor: isSelfService ? undefined : caller.username,
    // A reset that landed since the current password was checked wins.
    expect: isSelfService ? { passwordHash: checkedHash } : undefined,
    set: { passwordHash: await hashPasswordPBKDF2(newPassword, salt), salt, tokensValidAfter: Date.now() },
  });
  if (saved.problem === 'changed') return jsonResponse({ error: "Your current password is incorrect" }, 403, corsHeaders);
  if (!saved.ok) return accountProblem(saved, corsHeaders);
  // An admin reset also drops the account's open connections. Not done for
  // a self-service change, which would drop the caller's own connection
  // mid-change; other sessions still can't reconnect with their old token.
  if (!isSelfService) await kickUserFromRoom(env, targetUsername);
  await recordAudit(env, { user: caller.username, role: caller.role, action: isSelfService ? 'Changed own password' : 'Reset user password', item: targetUsername, ip: clientIp(request) });
  if (isSelfService) {
    const now = saved.user!;
    // Issued after tokensValidAfter, so this session carries on.
    const token = await signRoomToken(env.ROOM_TOKEN_SECRET, { username: now.username, displayName: now.displayName, role: now.role, assignedProjectId: now.assignedProjectId || null });
    return jsonResponse({ success: true, token }, 200, corsHeaders);
  }
  return jsonResponse({ success: true }, 200, corsHeaders);
}

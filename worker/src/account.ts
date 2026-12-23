// --- MY ACCOUNT (self-service) ---
//   POST /account/me     {token}                  -> {username, displayName, email, emailConfirmed}
//   POST /account/email  {token, password, email} -> {email, emailConfirmed}
// Anyone can add or change their own email (any provider) after re-entering
// their password. It works for signing in with email + password straight
// away, but stays unconfirmed (no Google sign-in, no reset emails) until
// proven: "Connect Google account" (sso.ts) confirms a Google address. An
// admin-entered email is confirmed from the start. See users.ts.
import { signedIn } from './route-auth.ts';
import type { Call } from './route-auth.ts';
import { jsonResponse } from './http.ts';
import { verifyCredentials, bumpAuthFailure, normalizeUsername } from './users.ts';
import { changeAccount } from './accounts.ts';
import { accountProblem } from './users-admin.ts';
import { recordAudit, clientIp } from './audit.ts';

export const handleAccountMe = signedIn('user', async ({ cors: corsHeaders, user }: Call<{ token?: string }>) => {
  return jsonResponse({ username: user.username, displayName: user.displayName, email: user.email || '', emailConfirmed: !!user.emailConfirmed }, 200, corsHeaders);
});

export const handleAccountEmail = signedIn('user', async ({ request, env, cors: corsHeaders, body, user }: Call<{ token?: string; password?: string; email?: string }>) => {
  const checked = await verifyCredentials(env, user.username, body.password);
  if (!checked) {
    await bumpAuthFailure(env, "authfail:" + normalizeUsername(user.username));
    return jsonResponse({ error: "Your password is incorrect" }, 403, corsHeaders);
  }
  const saved = await changeAccount(env, {
    op: 'change', username: checked.username, expect: { passwordHash: checked.passwordHash },
    email: { address: typeof body.email === "string" ? body.email : '', confirmed: false },
  });
  if (!saved.ok) return accountProblem(saved, corsHeaders);
  const now = saved.user!;
  const before = saved.before ? saved.before.email || '' : '(unknown)';
  if ((now.email || '') !== before) {
    await recordAudit(env, { user: now.username, role: now.role, action: 'Changed own email', ip: clientIp(request), details: (before || 'none') + ' -> ' + (now.email || 'none') + ' (not confirmed)' });
  }
  return jsonResponse({ email: now.email || '', emailConfirmed: !!now.emailConfirmed }, 200, corsHeaders);
});

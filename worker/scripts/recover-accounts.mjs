// Puts TeamSync accounts back when nobody can sign in to do it from the app.
// Run by the owner on a PC signed in to the Cloudflare account; see
// docs/recover-accounts.md. Without --write it only says what it would do.
//
//   node worker/scripts/recover-accounts.mjs [--key backups-accounts/<file>.json] [--only ann,bob] [--write]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const BUCKET = 'aps-planner-accounts';
// The settings a backup may put back: the same list as in worker/src/backup-parts.ts.
export const KEEP = /^(sso-settings|security-policy|admin_notices|admin_notices_seen:.+|notify:.+)$/;

// The KV entries to write: only what is missing, so an account that exists is
// never overwritten. Everyone put back has to sign in again. An address that
// already belongs to someone else (`emailOwner`: index entry -> username, for the
// "email:" and older "sso-email:" entries that exist) stays theirs; `withoutEmail` says who lost it.
export function entriesToRestore(file, existingKeys, now, only, emailOwner = () => null, withoutEmail = []) {
  if (!file || file.format !== 'teamsync-accounts-v1' || !Array.isArray(file.users)) throw new Error("That file isn't a TeamSync accounts backup.");
  const have = new Set(existingKeys), had = new Set(existingKeys), names = only && only.length ? new Set(only.map((n) => n.trim().toLowerCase())) : null;
  const out = [];
  const add = (key, value) => { if (!have.has(key)) { have.add(key); out.push({ key, value }); } };
  const back = new Set();
  for (const u of file.users) {
    if ((names && !names.has(u.username)) || have.has('user:' + u.username)) continue;
    const { acctRev, mfaPending, calFeedToken, ...rest } = u;
    // acctRestored: tells the room object this copy is newer than its own (worker/src/accounts.ts).
    const email = String(u.email || u.googleEmail || '').trim().toLowerCase();
    const taken = email && ['email:' + email, 'sso-email:' + email].some((k) => had.has(k) && emailOwner(k) !== u.username);
    if (taken) {
      delete rest.email; delete rest.emailConfirmed; delete rest.googleEmail;
      withoutEmail.push(u.username);
    }
    add('user:' + u.username, JSON.stringify({ ...rest, tokensValidAfter: now, acctRestored: now }));
    if (email && !taken) add('email:' + email, u.username);
    back.add(u.username);
  }
  for (const [key, value] of Object.entries(file.settings || {})) {
    const whose = /^(?:notify|admin_notices_seen):(.+)$/.exec(key);
    if (KEEP.test(key) && (!whose || back.has(whose[1]))) add(key, value);
  }
  // The accounts last (main() waits for the rest to be in), so a run that stops
  // half-way is finished by running it again.
  return out.sort((a, b) => Number(a.key.startsWith('user:')) - Number(b.key.startsWith('user:')));
}

// Not this PC's clock: a wrong one would keep the person out, or let an old
// session back in.
export async function serverTime(ask = fetch) {
  const at = Date.parse((await ask('https://api.cloudflare.com/client/v4/ips')).headers.get('date') || '');
  if (!Number.isFinite(at)) throw new Error('The time could not be read from Cloudflare. Nothing was written; try again.');
  return at;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(n); return i === -1 ? '' : args[i + 1] || ''; };
  const key = opt('--key') || 'backups-accounts/latest.json';
  const only = opt('--only').split(',').filter(Boolean);
  const workerDir = dirname(dirname(fileURLToPath(import.meta.url)));
  const wranglerBin = join(workerDir, '..', 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  const wrangler = (...a) => {
    const r = spawnSync(process.execPath, [wranglerBin, ...a], { cwd: workerDir, encoding: 'utf8', stdio: ['inherit', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) throw new Error('wrangler ' + a.slice(0, 3).join(' ') + ' failed:\n' + (r.stderr || r.stdout));
    return r.stdout;
  };
  // The file holds password hashes: only ever in a private temp folder, removed below.
  const dir = mkdtempSync(join(tmpdir(), 'teamsync-recover-'));
  try {
    const from = join(dir, 'accounts.json'), to = join(dir, 'put.json');
    wrangler('r2', 'object', 'get', BUCKET + '/' + key, '--file', from, '--remote');
    const file = JSON.parse(readFileSync(from, 'utf8'));
    const listed = wrangler('kv', 'key', 'list', '--binding', 'USERS_KV', '--remote');
    const existing = JSON.parse(listed.slice(listed.indexOf('['))).map((k) => k.name);
    const owner = (key) => wrangler('kv', 'key', 'get', key, '--binding', 'USERS_KV', '--remote', '--text').trim();
    const withoutEmail = [];
    const entries = entriesToRestore(file, existing, await serverTime(), only, owner, withoutEmail);
    console.log('Backup from ' + file.at + ': ' + file.users.length + ' accounts. Missing now:');
    entries.forEach((e) => console.log('  ' + e.key));
    if (withoutEmail.length) console.log('Without their email address, which another account has now: ' + withoutEmail.join(', '));
    if (!entries.length) return console.log('  nothing');
    if (!args.includes('--write')) return console.log('Nothing written. Run it again with --write to put these back.');
    for (const part of [entries.filter((e) => !e.key.startsWith('user:')), entries.filter((e) => e.key.startsWith('user:'))]) {
      if (!part.length) continue;
      writeFileSync(to, JSON.stringify(part));
      wrangler('kv', 'bulk', 'put', to, '--binding', 'USERS_KV', '--remote');
    }
    console.log('Done. Everyone listed can sign in with the password they had. It can take a minute to show everywhere.');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message); process.exitCode = 1; });
}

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

// The KV entries to write: only what is missing, so an account that exists is
// never overwritten. Everyone put back has to sign in again. An address that
// already belongs to someone else (`emailOwner`: address -> username, for the
// "email:" entries that exist) stays theirs; `withoutEmail` says who lost it.
export function entriesToRestore(file, existingKeys, now, only, emailOwner = () => null, withoutEmail = []) {
  if (!file || file.format !== 'teamsync-accounts-v1' || !Array.isArray(file.users)) throw new Error("That file isn't a TeamSync accounts backup.");
  const have = new Set(existingKeys), names = only && only.length ? new Set(only.map((n) => n.trim().toLowerCase())) : null;
  const out = [];
  const add = (key, value) => { if (!have.has(key)) { have.add(key); out.push({ key, value }); } };
  const back = new Set();
  for (const u of file.users) {
    if ((names && !names.has(u.username)) || have.has('user:' + u.username)) continue;
    const { acctRev, mfaPending, calFeedToken, ...rest } = u;
    // acctRestored: tells the room object this copy is newer than its own (worker/src/accounts.ts).
    const email = String(u.email || u.googleEmail || '').trim().toLowerCase();
    const taken = email && have.has('email:' + email) && emailOwner(email) !== u.username;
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
    if (!whose || back.has(whose[1])) add(key, value);
  }
  return out;
}

function main() {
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
    const owner = (email) => wrangler('kv', 'key', 'get', 'email:' + email, '--binding', 'USERS_KV', '--remote', '--text').trim();
    const withoutEmail = [];
    const entries = entriesToRestore(file, existing, Date.now(), only, owner, withoutEmail);
    console.log('Backup from ' + file.at + ': ' + file.users.length + ' accounts. Missing now:');
    entries.forEach((e) => console.log('  ' + e.key));
    if (withoutEmail.length) console.log('Without their email address, which another account has now: ' + withoutEmail.join(', '));
    if (!entries.length) return console.log('  nothing');
    if (!args.includes('--write')) return console.log('Nothing written. Run it again with --write to put these back.');
    writeFileSync(to, JSON.stringify(entries));
    wrangler('kv', 'bulk', 'put', to, '--binding', 'USERS_KV', '--remote');
    console.log('Done. Everyone listed can sign in with the password they had. It can take a minute to show everywhere.');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (e) { console.error(e.message); process.exitCode = 1; }
}

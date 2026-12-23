// --- WHICH BACKUPS TO KEEP ---
// Every copy for 7 days, then the newest of each day up to 60 days, then the
// newest of each month. Each kind of copy (scheduled, manual, taken before a
// restore) is judged on its own, so a day of manual copies never pushes a
// scheduled one out. Audit files, one per day, stay a month longer than the
// audit trail itself. Only files with exactly the names this app gives them are
// ever cleared; anything else in those folders is left alone.
//
// Copies made before this rule existed (`since`, when it first ran) were kept by
// another one, so none of them goes before it is 60 days old.
import { centralDay } from './central-day.ts';
import { AUDIT_RETENTION_DAYS } from './audit.ts';

const DAY = 24 * 60 * 60 * 1000;
export const KEEP_ALL_DAYS = 7;
export const KEEP_DAILY_DAYS = 60;
const KEEP_AUDIT_DAYS = AUDIT_RETENTION_DAYS + 35;

const TIME = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\.json$/, DATE = /^(\d{4}-\d{2}-\d{2})\.json$/;
const NAMES: Record<string, string[]> = {
  'backups/': ['teamsync-', 'manual-', 'pre-restore-safety-'],
  'backups-shop/': ['shop-', 'manual-', 'pre-restore-safety-'],
  'backups-accounts/': ['accounts-', 'manual-'],
  'backups-audit/': [''],
};

// "backups/teamsync-2026-12-23T06:00:12.345Z.json" -> kind "backups/teamsync-", at
export function backupName(key: string): { kind: string; at: number } | null {
  const folder = key.slice(0, key.indexOf('/') + 1);
  for (const start of Object.prototype.hasOwnProperty.call(NAMES, folder) ? NAMES[folder] : []) {
    const kind = folder + start;
    if (!key.startsWith(kind)) continue;
    const m = (start ? TIME : DATE).exec(key.slice(kind.length)), at = m ? Date.parse(m[1]) : NaN;
    // The name has to be the one that time gives, not merely look like it.
    if (m && Number.isFinite(at) && new Date(at).toISOString().startsWith(m[1])) return { kind, at };
  }
  return null;
}

export function expiredBackups(keys: string[], now: number, since = 0): string[] {
  const drop: string[] = [];
  const taken = new Set<string>(); // the day or month already has its copy
  keys.map((key) => ({ key, name: backupName(key) }))
    .filter((k): k is { key: string; name: { kind: string; at: number } } => !!k.name)
    .sort((a, b) => b.name.at - a.name.at)
    .forEach(({ key, name }) => {
      const age = now - name.at;
      if (key.startsWith('backups-audit/')) { if (age > KEEP_AUDIT_DAYS * DAY) drop.push(key); return; }
      if (age <= KEEP_ALL_DAYS * DAY) return;
      const day = centralDay(name.at);
      const slot = name.kind + '|' + (age <= KEEP_DAILY_DAYS * DAY ? day : day.slice(0, 7));
      if (!taken.has(slot)) { taken.add(slot); return; }
      if (name.at >= since || age > KEEP_DAILY_DAYS * DAY) drop.push(key);
    });
  return drop;
}

// --- WHICH BACKUPS TO KEEP ---
// Every copy for 7 days, then the newest of each day up to 60 days, then the
// newest of each month. Each kind of copy (scheduled, manual, taken before a
// restore) is judged on its own, so a day of manual copies never pushes a
// scheduled one out. A file whose name isn't one of ours is left alone.
import { centralDay } from './central-day.ts';

const DAY = 24 * 60 * 60 * 1000;
export const KEEP_ALL_DAYS = 7;
export const KEEP_DAILY_DAYS = 60;

// "backups/teamsync-2026-12-23T06:00:12.345Z.json" -> kind "backups/teamsync", at
export function backupName(key: string): { kind: string; at: number } | null {
  const m = /^(.+)-(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\.json$/.exec(key);
  const at = m ? Date.parse(m[2]) : NaN;
  return m && Number.isFinite(at) ? { kind: m[1], at } : null;
}

export function expiredBackups(keys: string[], now: number): string[] {
  const drop: string[] = [];
  const taken = new Set<string>(); // the day or month already has its copy
  keys.map((key) => ({ key, name: backupName(key) }))
    .filter((k): k is { key: string; name: { kind: string; at: number } } => !!k.name)
    .sort((a, b) => b.name.at - a.name.at)
    .forEach(({ key, name }) => {
      const age = now - name.at;
      if (age <= KEEP_ALL_DAYS * DAY) return;
      const day = centralDay(name.at);
      const slot = name.kind + '|' + (age <= KEEP_DAILY_DAYS * DAY ? day : day.slice(0, 7));
      if (taken.has(slot)) drop.push(key); else taken.add(slot);
    });
  return drop;
}

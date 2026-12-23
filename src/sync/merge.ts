// Three-way merge, the heart of "two people changed the same job". Pure
// functions: nothing here touches the page, the network or the globals.
//
// Given what an item was before (base), this browser's version (mine) and
// the server's version (theirs):
//   - changed by one side only: that side's change is kept
//   - changed by both: what is already saved on the server wins, and the
//     change that lost is listed in `lost`, so the person can be told
// Applied field by field, and list entry by list entry for anything with
// ids: tasks, phases, comments, checklist items, attachments.

export type MergeKind = 'jobs' | 'boardCards' | 'calendarEvents' | 'field';
export interface Lost { path: string[]; mine: unknown; theirs: unknown }
export interface MergeResult { merged: any; lost: Lost[] }

type Obj = Record<string, any>;

// Values that only mean something together; merged as one value so a task
// can't end up with one person's start and another's finish.
const TOGETHER: Record<MergeKind, string[]> = {
  jobs: ['start', 'finish'],
  boardCards: ['column', 'columnEnteredAt', 'manualColumn', 'manualColumnUntil'],
  calendarEvents: ['start', 'time', 'duration'],
  field: [],
};

function isObj(v: unknown): v is Obj { return !!v && typeof v === 'object' && !Array.isArray(v); }
function isUnsafeKey(k: string): boolean { return k === '__proto__' || k === 'constructor' || k === 'prototype'; }

// Same content. A missing key and an undefined one are the same thing
// (undefined doesn't survive JSON).
export function same(a: any, b: any): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return a !== a && b !== b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  for (const k in a) if (a[k] !== undefined && !same(a[k], b[k])) return false;
  for (const k in b) if (b[k] !== undefined && a[k] === undefined) return false;
  return true;
}

// Same job/card/event apart from its version stamp.
export function sameItem(a: any, b: any): boolean {
  if (!a || !b) return a === b;
  for (const k in a) if (k !== 'updatedAt' && a[k] !== undefined && !same(a[k], b[k])) return false;
  for (const k in b) if (k !== 'updatedAt' && b[k] !== undefined && a[k] === undefined) return false;
  return true;
}

export function clone<T>(v: T): T {
  if (Array.isArray(v)) return v.map(clone) as unknown as T;
  if (!isObj(v)) return v;
  const out: Obj = {};
  Object.keys(v).forEach(function (k) { if (!isUnsafeKey(k) && (v as Obj)[k] !== undefined) out[k] = clone((v as Obj)[k]); });
  return out as T;
}

function isBlank(v: unknown): boolean {
  return v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && !v.length) || (isObj(v) && !Object.keys(v).length);
}

// ---- List entries: who is the same entry on both sides ----

// A task is its board column's row, so two browsers that each filled in a
// missing row (with their own random id) still mean the same one.
function keysOf(el: any): string[] {
  if (!isObj(el)) return [typeof el + ':' + JSON.stringify(el)];
  const keys: string[] = [];
  if (el.id !== undefined && el.id !== null) keys.push('id:' + el.id);
  if (typeof el.columnId === 'string') keys.push('col:' + el.columnId);
  return keys.length ? keys : ['json:' + JSON.stringify(el)];
}

// Gives every entry of the lists one shared name, matching across them.
function matchEntries(lists: any[][]): Map<string, any>[] {
  const nameByKey = new Map<string, string>();
  let count = 0;
  return lists.map(function (list) {
    const entries = new Map<string, any>();
    list.forEach(function (el) {
      const keys = keysOf(el);
      const known = keys.map(function (k) { return nameByKey.get(k); }).find(function (n) { return n !== undefined && !entries.has(n); });
      const name = known !== undefined ? known : 'e' + (++count);
      keys.forEach(function (k) { if (!nameByKey.has(k)) nameByKey.set(k, name); });
      entries.set(name, el);
    });
    return entries;
  });
}

function sameOrder(a: string[], b: string[]): boolean {
  const inB = new Set(b), inA = new Set(a);
  const x = a.filter(function (k) { return inB.has(k); });
  const y = b.filter(function (k) { return inA.has(k); });
  return x.every(function (k, i) { return k === y[i]; });
}

interface Ctx { kind: MergeKind; lost: Lost[]; moved: Set<string> }

function mergeList(base: any[], mine: any[], theirs: any[], path: string[], ctx: Ctx): any[] {
  const [b, m, t] = matchEntries([base, mine, theirs]);
  const result = new Map<string, any>();
  new Set([...b.keys(), ...m.keys(), ...t.keys()]).forEach(function (name) {
    const inBase = b.has(name), inMine = m.has(name), inTheirs = t.has(name);
    const id = String((m.get(name) || t.get(name) || b.get(name) || {}).id);
    if (inMine && inTheirs) {
      result.set(name, mergeValue(b.get(name), m.get(name), t.get(name), path.concat(id), ctx));
    } else if (!inBase) {
      result.set(name, inMine ? m.get(name) : t.get(name));
    } else if (inMine && !ctx.moved.has(id) && !same(m.get(name), b.get(name))) {
      // Deleted by someone else: it stays deleted, and my edit to it is lost.
      ctx.lost.push({ path: path.concat(id), mine: m.get(name), theirs: undefined });
    }
  });
  // My order, unless the other side rearranged the list.
  const iLead = sameOrder([...b.keys()], [...t.keys()]);
  const order = [...(iLead ? m : t).keys()];
  let after: string | null = null;
  (iLead ? t : m).forEach(function (_el, name) {
    if (order.indexOf(name) === -1) order.splice(after === null ? 0 : order.indexOf(after) + 1, 0, name);
    after = name;
  });
  return order.filter(function (name) { return result.has(name); }).map(function (name) { return result.get(name); });
}

function mergeObject(base: Obj, mine: Obj, theirs: Obj, path: string[], ctx: Ctx): Obj {
  const out: Obj = {};
  const together = TOGETHER[ctx.kind].filter(function (k) { return k in base || k in mine || k in theirs; });
  const set = function (k: string, v: any) { if (v !== undefined) out[k] = v; };
  if (together.length > 1) {
    const pick = function (o: Obj) { const p: Obj = {}; together.forEach(function (k) { p[k] = o[k]; }); return p; };
    const b = pick(base), m = pick(mine), t = pick(theirs);
    const mineOnly = same(t, b) || (isBlankGroup(b) && isBlankGroup(t));
    const from = mineOnly ? m : t;
    if (!mineOnly && !same(m, b) && !same(m, t)) {
      together.forEach(function (k) {
        if (!same(m[k], b[k]) && !same(m[k], t[k])) ctx.lost.push({ path: path.concat(k), mine: m[k], theirs: t[k] });
      });
    }
    together.forEach(function (k) { set(k, from[k]); });
  }
  new Set(Object.keys(base).concat(Object.keys(mine), Object.keys(theirs))).forEach(function (k) {
    if (isUnsafeKey(k) || (together.length > 1 && together.indexOf(k) !== -1)) return;
    set(k, mergeValue(base[k], mine[k], theirs[k], path.concat(k), ctx));
  });
  return out;
}
function isBlankGroup(o: Obj): boolean { return Object.keys(o).every(function (k) { return isBlank(o[k]); }); }

function mergeValue(base: any, mine: any, theirs: any, path: string[], ctx: Ctx): any {
  if (same(mine, theirs) || same(mine, base)) return theirs;
  if (same(theirs, base)) return mine;
  if (isObj(mine) && isObj(theirs)) return mergeObject(isObj(base) ? base : {}, mine, theirs, path, ctx);
  if (Array.isArray(mine) && Array.isArray(theirs)) return mergeList(Array.isArray(base) ? base : [], mine, theirs, path, ctx);
  if (isBlank(base) && isBlank(theirs)) return mine;
  if (!(isBlank(base) && isBlank(mine))) ctx.lost.push({ path: path, mine: mine, theirs: theirs });
  return theirs;
}

// ---- Tasks that changed place ----
// Splitting a job into phases (or back) moves its tasks from one list to
// another. A list-by-list merge would read that as "deleted here, new
// there" and drop what the other person changed on them, so those tasks
// are matched across the whole job first.
interface TaskSpot { list: any[]; index: number; where: string }
function taskSpots(job: Obj | undefined): Map<string, TaskSpot> {
  const spots = new Map<string, TaskSpot>();
  const add = function (list: unknown, where: string) {
    if (Array.isArray(list)) list.forEach(function (t, index) { if (isObj(t) && t.id && !spots.has(String(t.id))) spots.set(String(t.id), { list: list, index: index, where: where }); });
  };
  if (!job) return spots;
  add(job.tasks, 'job');
  (Array.isArray(job.phases) ? job.phases : []).forEach(function (p: any) {
    add(p && p.tasks, 'p:' + (p && p.id));
    (p && Array.isArray(p.subPhases) ? p.subPhases : []).forEach(function (s: any) { add(s && s.tasks, 's:' + (s && s.id)); });
  });
  return spots;
}
function followMovedTasks(base: Obj, mine: Obj, theirs: Obj, ctx: Ctx): void {
  const m = taskSpots(mine), t = taskSpots(theirs);
  taskSpots(base).forEach(function (spot, id) {
    const a = m.get(id), b = t.get(id);
    if (!a || !b || a.where === b.where) return;
    const merged = mergeValue(spot.list[spot.index], a.list[a.index], b.list[b.index], ['tasks', id], ctx);
    a.list[a.index] = merged;
    b.list[b.index] = clone(merged);
    ctx.moved.add(id);
  });
}

// base undefined = no known common version (both sides created it).
export function merge3(kind: MergeKind, base: any, mine: any, theirs: any): MergeResult {
  const ctx: Ctx = { kind: kind, lost: [], moved: new Set() };
  let m = mine, t = theirs;
  if (kind === 'jobs' && base) {
    m = clone(mine); t = clone(theirs);
    followMovedTasks(base, m, t, ctx);
  }
  return { merged: clone(mergeValue(base, m, t, [], ctx)), lost: ctx.lost };
}

// Makes `target` equal to `next` while keeping its objects: a drag or an
// open form holding on to one of the job's tasks still holds the live task
// afterwards.
export function patchInPlace(target: any, next: any): any {
  if (Array.isArray(target) && Array.isArray(next)) {
    const [old, now] = matchEntries([target, next]);
    const out = [...now].map(function ([name, el]) { return patchInPlace(old.get(name), el); });
    target.length = 0;
    out.forEach(function (el) { target.push(el); });
    return target;
  }
  if (isObj(target) && isObj(next)) {
    Object.keys(target).forEach(function (k) { if (next[k] === undefined) delete target[k]; });
    Object.keys(next).forEach(function (k) { if (!isUnsafeKey(k) && next[k] !== undefined) target[k] = patchInPlace(target[k], next[k]); });
    return target;
  }
  return clone(next);
}

// After a dropped connection we don't know whether our last save (`sent`)
// arrived. Wherever the server now has exactly what we sent, it did: that
// becomes the common version, so a newer edit of ours isn't mistaken for a
// clash with our own earlier one.
export function settleUnanswered(base: any, sent: any, theirs: any): any {
  if (same(theirs, sent)) return theirs;
  if (isObj(sent) && isObj(theirs)) {
    const b = isObj(base) ? base : {};
    const out: Obj = {};
    new Set(Object.keys(b).concat(Object.keys(sent))).forEach(function (k) {
      const v = settleUnanswered(b[k], sent[k], theirs[k]);
      if (v !== undefined) out[k] = v;
    });
    return base === undefined && !Object.keys(out).length ? undefined : out;
  }
  if (Array.isArray(sent) && Array.isArray(theirs)) {
    const [b, s, t] = matchEntries([Array.isArray(base) ? base : [], sent, theirs]);
    const out: any[] = [];
    new Set([...b.keys(), ...s.keys()]).forEach(function (name) {
      if (!s.has(name) && !t.has(name)) return;           // our deletion arrived
      if (!b.has(name) && !t.has(name)) return;           // our addition didn't
      if (!s.has(name) || !t.has(name)) { if (b.has(name)) out.push(b.get(name)); return; }
      const v = settleUnanswered(b.get(name), s.get(name), t.get(name));
      if (v !== undefined) out.push(v);
    });
    return out;
  }
  return base;
}

// Every place where two versions of an item differ, in the same shape as
// `lost` (used to say what a refused save contained).
export function differences(kind: MergeKind, mine: any, theirs: any): Lost[] {
  const out: Lost[] = [];
  (function walk(a: any, b: any, path: string[]) {
    if (same(a, b)) return;
    if (isObj(a) && isObj(b)) {
      new Set(Object.keys(a).concat(Object.keys(b))).forEach(function (k) { walk(a[k], b[k], path.concat(k)); });
    } else if (Array.isArray(a) && Array.isArray(b)) {
      const [x, y] = matchEntries([a, b]);
      new Set([...x.keys(), ...y.keys()]).forEach(function (n) { walk(x.get(n), y.get(n), path.concat(String((x.get(n) || y.get(n) || {}).id))); });
    } else out.push({ path: path, mine: a, theirs: b });
  })(mine, theirs, []);
  return out;
}

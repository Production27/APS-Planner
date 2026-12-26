// The slide when Gantt rows change order: bars, left-panel rows and connector lines
// all move from one shared clock.
import type { JobBarMapEntry } from './gantt-shared';
import { GANTT_CONNECTOR_SVG_ID, computeConnectorPathD, drawConnectorLines } from './gantt-connectors';

// CSS's `ease-out` keyword is cubic-bezier(0, 0, 0.58, 1). An earlier
// version of this approximated it with the standard "ease-out cubic"
// (1 - (1-t)^3) as close enough by eye for a thin connector line — but
// that curve is NOT the same shape as the real one applied to the bars
// (see GANTT_REORDER_MS's own transition string): by roughly 40% through
// the animation the two disagree by several real pixels. That only became
// visible as a jump when an overlapping render's own connector loop takes
// over (see redrawConnectorLinesLive()'s own comment on why that happens
// on a busy real project) — the new loop's very first frame seeds from a
// freshly-measured true bar position, while the old loop's last frame was
// this approximation's own drifted value, so the switch itself reads as a
// visible snap even though each loop's own motion was smooth on its own.
// Solving the actual bezier removes the drift instead of just tolerating
// it. x1=y1=0 and x3=y3=1 always hold for CSS timing functions, so only
// x2/y2 vary per curve; Newton-Raphson (falling back to nothing fancier
// since this curve has no vertical tangents) converges in a couple of
// iterations for any progress value.
function makeCubicBezierEase(x2: number, y2: number): (p: number) => number {
  function bezierComponent(t: number, c2: number): number {
    // c1 (the first control point) is always 0 for both x and y here.
    const c = 3 * c2;
    const b = 3 * (1 - c2) - c;
    const a = 1 - b - c;
    return ((a * t + b) * t + c) * t;
  }
  function bezierSlope(t: number, c2: number): number {
    const c = 3 * c2;
    const b = 3 * (1 - c2) - c;
    const a = 1 - b - c;
    return (3 * a * t + 2 * b) * t + c;
  }
  return function (p: number): number {
    if (p <= 0) return 0;
    if (p >= 1) return 1;
    let t = p;
    for (let i = 0; i < 8; i++) {
      const x = bezierComponent(t, x2) - p;
      const slope = bezierSlope(t, x2);
      if (Math.abs(slope) < 1e-6) break;
      t -= x / slope;
    }
    return bezierComponent(t, y2);
  };
}

const easeOutCubic = makeCubicBezierEase(0.58, 1);

// The line(s) connecting a multi-phase job's separate bars into one
// visible "whole project" run (Karl's own description) are drawn ONCE per
// render, from each bar's FINAL rest position — reasonable when nothing's
// moving, but when a reorder animation is playing, those bars slide
// smoothly while this connector just sat at its post-render position the
// entire time, reading as the job's own bars fully snapping ahead of it/
// behind it rather than the connector tracking them.
//
// Deliberately does NOT measure anything from the DOM — an earlier version
// read each bar's real getBoundingClientRect() every frame, which (even
// after a later fix stopped it from also recreating DOM nodes every
// frame) still forced the browser to synchronously resolve the bar's
// CURRENT transform-animated position back onto the main thread on every
// single call. transform is normally cheap specifically because the
// browser can run it entirely on the compositor thread without any main-
// thread involvement per frame; reading layout geometry off an element
// mid-transform defeats that, and repeating it 60 times a second is
// exactly the kind of thing that reads as uneven, "lurching" motion on a
// real device (Karl's own report, persisting after the DOM-churn fix
// alone). Computing each bar's position analytically — its already-known
// start top, its already-known final top (jobBarMap's own `top`), and
// how far through GANTT_REORDER_MS this frame is — needs no DOM reads at
// all beyond the one-time `dataset.rowKey` lookup.
// Reads each bar's live position from barAnimOrigins (see its own comment)
// instead of a progress value passed in by the caller — both this and the
// bars themselves now derive their per-frame position from that one
// shared, persisted-across-renders source of truth, so they can never
// drift out of sync with each other (Karl's own report, both on the bars
// vs. task bars moving separately and on the connector not tracking its
// own job's phases) regardless of how many overlapping renders land while
// this is playing. `now` is the caller's own tick()'s single shared
// per-frame timestamp (see its own comment) rather than a fresh
// performance.now() call here — this always runs after that frame's own
// bar-position loop, so calling it again here would already be a little
// later than what the bars themselves just used.
function redrawConnectorLinesLive(jobBarMap: Record<string, JobBarMapEntry[]>, liveJobIds: Set<string>, gridTop: number, now: number): void {
  const svg = document.getElementById(GANTT_CONNECTOR_SVG_ID);
  if (!svg) return;
  liveJobIds.forEach(function (jobId) {
    const bars = jobBarMap[jobId];
    if (!bars || bars.length < 2) return;
    function liveEntry(entry: JobBarMapEntry): JobBarMapEntry {
      const key = entry.bar.dataset.rowKey;
      const origin = key !== undefined ? barAnimOrigins[key] : undefined;
      if (!origin) return entry;
      const fromTop = origin.fromTop - gridTop;
      const progress = Math.min(1, (now - origin.startTime) / GANTT_REORDER_MS);
      const top = fromTop + (entry.top - fromTop) * easeOutCubic(progress);
      return { left: entry.left, width: entry.width, top: top, bar: entry.bar, jobColor: entry.jobColor };
    }
    for (let i = 0; i < bars.length - 1; i++) {
      const path = svg.querySelector<SVGPathElement>('path[data-job-id="' + jobId + '"][data-pair-index="' + i + '"]');
      if (!path) continue;
      path.setAttribute('d', computeConnectorPathD(liveEntry(bars[i]), liveEntry(bars[i + 1])));
    }
  });
}

// Captures every row-tagged element's current position, keyed by the same
// stable dataset.rowKey renderTimelineBars() writes on `bar` AND every
// other element sharing its row (labelWrap/borderOverlay/dueEl/dueLine/
// tick/hash/solid/hatch — see rowKey's own comment for why all of them
// need this, not just `bar`), BEFORE setupDateRangeAndGrid()'s
// grid.innerHTML reset wipes them — there's no "old" DOM element to read a
// position back off of once that's run, since every one of them is a
// brand-new document.createElement() on every render, not an existing one
// being moved. Not scoped to any one class — any element carrying
// data-row-key gets the same treatment uniformly.
//
// Deliberately getBoundingClientRect().top, NOT el.style.top: a bar mid-
// reorder-animation already has its FINAL row's `top` set (only its
// `transform` is what's still animating away from it — see
// animateReorderedBars()), so el.style.top reads as the destination, not
// where it visually is right now. That distinction is exactly what broke
// this the first time it shipped: this app's own sync layer broadcasts a
// confirmation snapshot back to the very client that made a change (see
// room-do.ts's broadcastSnapshot() — it doesn't exclude the sender), which
// often lands well inside this animation's ~1s window and forces a second
// render on top of the first. Reading el.style.top there would see
// oldTop === newTop (both already the destination) and conclude nothing
// moved, so the freshly rebuilt bar would just appear at rest with no
// transform at all — silently truncating the animation after a fraction
// of a second, which read as "it barely animated"/"nothing happened"
// (Karl's own report). getBoundingClientRect() reflects the bar's TRUE
// current on-screen position, transform included, so a render that
// interrupts an in-flight one still computes a real, correct delta and
// continues the motion smoothly instead of snapping.
// #timelineGrid (the bars) and #leftBody (renderLeftPanelRows()'s own
// separate .task-row/.row-bg for the exact same rows, in a completely
// different container) both need every row-keyed element gathered
// together — otherwise the sidebar just snaps while the timeline glides,
// which is exactly what read as "phases moving independently of the
// individual job bars" (Karl's own report).
function allRowKeyedElements(): HTMLElement[] {
  const grid = document.getElementById('timelineGrid');
  const leftBody = document.getElementById('leftBody');
  const out: HTMLElement[] = [];
  if (grid) grid.querySelectorAll<HTMLElement>('[data-row-key]').forEach(function (el) { out.push(el); });
  if (leftBody) leftBody.querySelectorAll<HTMLElement>('[data-row-key]').forEach(function (el) { out.push(el); });
  return out;
}

export function captureBarTopsByRowKey(): Record<string, number> {
  const tops: Record<string, number> = {};
  allRowKeyedElements().forEach(function (el) {
    const key = el.dataset.rowKey as string;
    tops[key] = el.getBoundingClientRect().top;
  });
  return tops;
}

// Called once the rebuild above has finished — every bar now sits at its
// FINAL row position. For any bar whose row key existed before AND whose
// top actually changed (a job/task reordering past another, per date
// changes, an expand/collapse, etc.), fake a "before" frame by offsetting
// it back to its old position via transform (cheap, GPU-only, doesn't
// re-trigger layout the way animating `top` itself would), then let it
// transition to transform:none — i.e. its real new position. A bar with
// no prior entry (brand new, or the very first render of this session,
// when oldTops is empty) just appears at its final spot, unanimated, same
// as before this existed.
// Single source of truth for how long a reorder move takes — read by both
// the transition set on each element below AND redrawConnectorLinesLive()'s
// own tracking loop, so the connector lines linking a multi-phase job's
// separate bars ("the full project bar", per Karl's own description) keep
// pace with the bars for exactly as long as they're actually moving,
// instead of one hardcoded number living in CSS and a second one here that
// could quietly drift apart. Went .9s -> 1.3s -> 1.8s on direct feedback
// that it read as too fast to track — then back down partway once every
// element was ACTUALLY animating for its full stated duration instead of
// being cut short by the various bugs fixed along the way (the interrupted-
// echo snap, the untagged sidebar, the connector not tracking): once
// nothing was silently truncating it anymore, 1.8s of real, uninterrupted
// motion read as noticeably slower than what 1.8s had ever actually looked
// like before.
export const GANTT_REORDER_MS = 1100;

// A live, busy, multi-user project renders far more often than any small
// test scenario ever does (Karl's own account: "a lot — many jobs, many
// tasks" — this app's own sync layer broadcasts a confirmation snapshot
// back to the client that made a change, and every OTHER connected
// teammate's own edits do the same — see room-do.ts's broadcastSnapshot()
// and captureBarTopsByRowKey()'s own comment on why the sender gets one
// too). Each render's own animateReorderedBars() call starts an
// independent trackConnectors() loop below, and unlike the bar elements
// themselves (torn down and rebuilt fresh by every render, so an older
// render's loop writing to a stale, already-detached element is a
// harmless no-op), the connector's own <path> elements are deliberately
// PERSISTENT across renders now (see redrawConnectorLinesLive()'s own
// comment on why) — meaning if two renders' loops are ever both still
// running at once, they both keep writing to the SAME live elements,
// each computing its own progress from its own start time, with whichever
// one's requestAnimationFrame callback happens to fire last in a given
// frame "winning" that frame. That's exactly what reads as smooth motion
// interrupted by small backward jumps, repeating (Karl's own description)
// — an older, stale loop's already-passed progress overwriting a newer
// loop's further-along one, back and forth, for as long as both keep
// running. Only ever letting the MOST RECENT render's loop actually write
// anything fixes it outright.
let ganttReorderGeneration = 0;

// Persists ACROSS renders, keyed by rowKey — deliberately not reset inside
// animateReorderedBars() itself. A row already mid-flight from an earlier,
// still-running render (the overlap this app's own sync echoes make
// routine on a busy real project — see captureBarTopsByRowKey()'s own
// comment) keeps its ORIGINAL fromTop/startTime here instead of a newer
// render restarting them. An earlier version drove this motion with a
// plain CSS `transition`, which has no way to "resume" a curve already in
// progress — retriggering one mid-flight always restarts its FULL
// duration from whatever position it's currently at, so a nearly-arrived
// bar would suddenly crawl its last few pixels out over another whole
// GANTT_REORDER_MS instead of just finishing. That read as a stutter right
// at the handoff — the bars' own version of the connector's "jumps back a
// little" (Karl's own report, persisting after the connector's own
// version of this exact class of bug was fixed by tracking it
// analytically instead of measuring/retriggering every frame). Storing
// the ORIGINAL start here and computing each frame's transform from it
// directly (see the shared rAF loop below) means an overlapping render
// only ever updates WHERE the bar is headed, never WHEN its motion began,
// so the same one deceleration curve runs start to finish regardless of
// how many renders land while it's playing.
const barAnimOrigins: Record<string, { fromTop: number; startTime: number; zIndexOffset: number }> = {};

// Whether any row currently has a live reorder animation in flight — the
// signal other files need to know it's unsafe (expensive + collision-
// prone, not incorrect — see animateReorderedBars()'s own comment on why
// an overlapping render is handled correctly, just not cheaply) to call
// renderGantt() again right now. Age-filtered rather than a bare
// Object.keys(barAnimOrigins).length check: an entry can outlive its own
// animation (e.g. its row vanishes from a later render entirely — job
// deleted, phase collapsed, focus-isolated — before Pass 1 or tick() ever
// gets a chance to clean it up), which would otherwise report "animating"
// forever until some unrelated render happened to sweep it.
export function isGanttReorderAnimating(): boolean {
  const now = performance.now();
  return Object.keys(barAnimOrigins).some(function (key) {
    return now - barAnimOrigins[key].startTime < GANTT_REORDER_MS;
  });
}

// Every piece of a job-span row (border/name-tag/ticks/day-segments) has
// its OWN fixed baseline z-index in CSS specifically so the row reads
// correctly internally — the name tag (70) always over the day-segments
// (64), the outline (80) always over the tag, etc. (see each rule's own
// spot in styles/gantt.css). ganttReorderZIndexOffset's own comment covers WHY
// an animating row needs to out-rank another one it's crossing; giving
// every element the exact SAME flat number to do that (this function's
// first version) threw away that internal ordering too — with both rows'
// elements collapsed to one shared value, whichever one's day-segments
// happened to be later in the DOM painted over BOTH rows' name tags,
// including its own (Karl's own screenshot: a row's tag hidden behind its
// own segments, not just the other row's). This preserves each element's
// own rank by reading its declared baseline here (by class, not
// getComputedStyle — the element can be genuinely :hover-ed right when a
// drag ends, which would read back its transient hover z-index instead of
// its real resting one) and only ADDING the per-row offset on top, so
// "tag over segments over nothing" still holds inside each row while the
// two rows crossing still separate cleanly from each other.
function ganttRowStackBaseZ(el: HTMLElement): number {
  const cl = el.classList;
  if (cl.contains('job-span-due-marker')) return 82;
  if (cl.contains('job-span-border')) return 80;
  if (cl.contains('job-span-name-wrap')) return 70;
  if (cl.contains('job-span-task-tick')) return 65;
  if (cl.contains('job-span-task-solid') || cl.contains('job-span-task-hatch') || cl.contains('job-span-gap-hash')) return 64;
  if (cl.contains('job-span-due-line')) return 63;
  return 0; // .task-bar itself, and #leftBody's .task-row — no CSS z-index of their own.
}

// Assigns each row's OWN z-index OFFSET once, the same moment its
// barAnimOrigins entry is created — never recomputed from DOM/paint order
// on a later, overlapping render of the same in-flight transition (see
// barAnimOrigins' own comment on why fromTop/startTime already work this
// way). Two rows swapping places are each 26px tall sliding across a 40px
// gap, so for a real stretch of the animation they're both occupying the
// same on-screen band at once — which of them paints on top during that
// overlap otherwise falls to plain DOM/paint order, which Preact is free
// to rebuild differently on a second render of the identical transition
// (this app's own sync layer echoes every change back to its sender,
// routinely landing a confirming re-render mid-animation — see
// captureBarTopsByRowKey()'s own comment). That let the two rows visibly
// swap which one was drawn in front partway through a single crossing,
// then swap back a frame later — read as "the bars are switching places,
// then switching back" (Karl's own description, confirmed against real
// screenshots of the actual production drag) even though neither row's
// own position ever reversed.
// Each slot is spaced 100 apart — comfortably more than
// ganttRowStackBaseZ()'s own 0–82 spread — so two DIFFERENT rows' offset
// bands can never interleave with each other regardless of which pieces
// of each row happen to be animating, while still preserving each row's
// own internal ordering (base 0 through 82) within its own band. Cycles
// through a small fixed number of slots rather than growing forever, so
// even a long, busy session's worth of reorders stays well clear of the
// unrelated fixed z-indices this app uses further up the stack (the
// tooltip at 1000, toasts at 2000, modals at 3000): the small number of
// rows ever crossing at the EXACT same instant only ever needs a few
// slots' worth of separation, not one forever-unique value per row.
const GANTT_REORDER_ZINDEX_SLOTS = 8;

let ganttReorderZIndexSlot = 0;

function ganttNextReorderZIndexOffset(): number {
  const offset = 200 + (ganttReorderZIndexSlot % GANTT_REORDER_ZINDEX_SLOTS) * 100;
  ganttReorderZIndexSlot++;
  return offset;
}

export function animateReorderedBars(oldTops: Record<string, number>, jobBarMap: Record<string, JobBarMapEntry[]>, gridWidth: number, connectorsLayer: HTMLElement): void {
  // Bumped UNCONDITIONALLY, before either early return below — every
  // render calls drawConnectorLines() once as part of its own normal flow
  // (see renderGantt()), drawing a fresh, correct, static connector from
  // THIS render's own data, regardless of whether THIS render happens to
  // need a new animation of its own. An older render's still-running
  // trackConnectors loop has to be told to stop right here, even when
  // (especially when) this particular render has nothing new to animate —
  // otherwise that fresh, correct state drawn a moment ago just gets
  // immediately overwritten by the older loop's own stale, further-along
  // progress on its very next frame. Bumping this only when toAnimate
  // turned out non-empty (this function's own first version) missed
  // exactly that case: a render that confirms already-final data (this
  // app's sync layer echoes every change back to its own sender — see
  // captureBarTopsByRowKey()'s own comment) needs no animation of its own,
  // but still has to cancel whichever older loop is still running.
  ganttReorderGeneration++;

  if (!Object.keys(oldTops).length) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const now = performance.now();

  // Drop any origin whose animation has already fully finished, so a much
  // later, unrelated move of the very same row starts a genuinely fresh
  // deceleration instead of being treated as a continuation of one that
  // ended long ago — and so this map doesn't just grow for the rest of the
  // session.
  Object.keys(barAnimOrigins).forEach(function (k) {
    if (now - barAnimOrigins[k].startTime >= GANTT_REORDER_MS) delete barAnimOrigins[k];
  });

  // Pass 1 — READ ONLY. A row can draw many elements sharing one row key
  // (every day-segment/tick in a job-span row, easily a dozen-plus for a
  // month-long sub-unit — see rowKey's own comment), and a cascaded drag
  // (cascadeShiftLaterTasks()) can reorder several DIFFERENT rows in the
  // same render on top of that. Collect every element that actually needs
  // to animate here (across both #timelineGrid and #leftBody — see
  // allRowKeyedElements()'s own comment), without writing anything yet.
  const toAnimate: { el: HTMLElement; key: string; delta: number }[] = [];
  // A row's "still moving enough to animate" call must be made ONCE per
  // key, not once per element sharing it — the elements sharing one rowKey
  // are separately measured (their own getBoundingClientRect(), not a
  // shared value), and sub-pixel rendering differences between e.g. a
  // day-segment and its row's job-name tag can put one of them on either
  // side of the < 1 threshold below even though they belong to the same
  // logical move. Deciding per element used to let a later element for a
  // key ALREADY pushed into toAnimate by an earlier one delete that same
  // key's shared barAnimOrigins entry out from under it — the write pass
  // just below then dereferences a key that's already gone, and even short
  // of an outright crash, different pieces of one row could end up
  // animating from inconsistent origins. Deciding once per key and
  // recording it here — 'bail' (with its cleanup) or 'continue' (with its
  // origin, reused for every element under that key) — keeps the whole
  // row's pieces acting as one unit either way.
  const keyDecisions: Record<string, { bail: boolean; origin?: { fromTop: number; startTime: number; zIndexOffset: number } }> = {};
  allRowKeyedElements().forEach(function (el) {
    const key = el.dataset.rowKey as string;
    const oldTop = oldTops[key];
    if (oldTop === undefined) return;
    let decision = keyDecisions[key];
    if (!decision) {
      // Freshly (re)created by the rebuild above, no transform applied yet
      // — this is its real resting position, directly comparable to
      // captureBarTopsByRowKey()'s own getBoundingClientRect()-based
      // measurement (same coordinate space, viewport-relative).
      const newTop = el.getBoundingClientRect().top;
      const origin = barAnimOrigins[key] || { fromTop: oldTop, startTime: now, zIndexOffset: ganttNextReorderZIndexOffset() };
      const delta = origin.fromTop - newTop;
      if (Math.abs(delta) < 1) {
        delete barAnimOrigins[key];
        decision = keyDecisions[key] = { bail: true };
      } else {
        barAnimOrigins[key] = origin;
        decision = keyDecisions[key] = { bail: false, origin: origin };
      }
    }
    if (decision.bail) {
      // A row already mid-flight (existing origin) can land here instead
      // of the tick() loop's own completion branch — e.g. a second drag
      // right back to roughly where an still-in-flight one started nets a
      // ~0 delta against that ORIGINAL origin.fromTop before it ever
      // reaches progress>=1. Without this, whatever an earlier pass
      // already wrote (transform/transition/the class/the pinned z-index)
      // is stuck on the element for good — nothing else ever clears it,
      // since it won't be in toAnimate again to reach that branch. Stuck
      // z-index was the visible failure: a day-segment permanently pinned
      // at an elevated offset (see ganttNextReorderZIndexOffset()'s own
      // comment) outranked ANOTHER row's tag it was never meant to
      // compete with at all, hiding it behind the segment (Karl's own
      // screenshot, worse than the original flicker this was meant to
      // fix).
      el.style.transform = '';
      el.style.transition = '';
      el.style.zIndex = '';
      el.classList.remove('gantt-bar-reorder');
      return;
    }
    // This element's OWN measured position still drives its OWN delta
    // (see this function's own comment elsewhere on why day-segment/tag/
    // border sub-pixel differences matter) — only the bail-vs-continue
    // call itself, and the shared origin when continuing, are pinned once
    // per key above.
    const newTop = el.getBoundingClientRect().top;
    const delta = decision.origin!.fromTop - newTop;
    toAnimate.push({ el: el, key: key, delta: delta });
  });
  if (!toAnimate.length) return;

  // transition: none matters here, not just the class toggle — .task-bar's
  // OWN base CSS rule sets `transition: transform 0.15s, ...` (for its
  // normal hover/drag feedback), and without overriding that, this raw
  // per-frame style.transform write below doesn't take effect immediately:
  // the browser's own 150ms transition engine takes over and eases toward
  // whatever value was JUST written, but by the very next frame (~16ms
  // later) this loop has already written a NEWER target — so the element
  // spends the whole animation perpetually 150ms behind, chasing a target
  // that keeps moving out from under it, and never actually reaches where
  // it's "supposed" to be until the whole thing ends. Every OTHER piece of
  // a job-span row (.job-span-border, -solid, -hash, -tick) has no such
  // rule of its own and tracks correctly — only .task-bar (the invisible-
  // fill click-target underneath a job-span row, or the visible pill for a
  // real task) has this, and its own faint 1px border/box-shadow (see its
  // own CSS) is exactly transparent-but-visible enough to read as a ghost
  // bar trailing the real one (Karl's own screenshot and description, "its
  // basically transparent... but I can tell when it moves").
  toAnimate.forEach(function (a) {
    a.el.style.transition = 'none';
    a.el.classList.add('gantt-bar-reorder');
    // See ganttNextReorderZIndexOffset()'s own comment — pinned once per
    // row here, not recomputed from DOM order, so two rows crossing paths
    // can't swap which one paints on top partway through, even across an
    // overlapping second render of the same transition. ganttRowStackBaseZ()
    // keeps this element's own normal rank WITHIN its row (tag over
    // segments, etc. — see its own comment) intact underneath that offset.
    a.el.style.zIndex = String(ganttRowStackBaseZ(a.el) + barAnimOrigins[a.key].zIndexOffset);
  });

  // Only the job(s) actually reordering need their connector recomputed
  // every frame — a rowKey's own job id is always its first `::` segment
  // (see ganttRowKey()). Every other multi-phase job's connector is left
  // alone entirely below (redrawConnectorLinesLive() only touches
  // liveJobIds), reusing whatever static position drawConnectorLines()
  // already gave it.
  const movedJobIds = new Set<string>();
  toAnimate.forEach(function (a) { movedJobIds.add(a.key.slice(0, a.key.indexOf('::'))); });

  const grid = document.getElementById('timelineGrid');
  const gridTop = grid ? grid.getBoundingClientRect().top : 0;

  // Already bumped once, unconditionally, at the very top of this function
  // — just capture the current value here. Both bars and the connector now
  // read their live position straight out of barAnimOrigins (a single
  // shared source of truth) rather than a local `start` timestamp each
  // loop invocation used to own, so a stale loop from an older, superseded
  // render would actually compute the exact same values as the current
  // one on any given frame — no more of the "smooth, jump back, smooth,
  // jump back" fight that used to cause (Karl's own report). This check is
  // now a performance optimization (only the newest render's loop keeps
  // running instead of every superseded one piling up doing identical
  // redundant work), not a correctness requirement.
  const myGeneration = ganttReorderGeneration;

  // ONE shared rAF loop drives both the bars' own transform AND the
  // connector line(s) linking them, from the exact same per-frame timing
  // source (barAnimOrigins) — they literally cannot drift apart from each
  // other the way separately-timed loops could (Karl's own reports, both
  // "the job bar and task bars move separately" and "the full project bar
  // doesn't move in sync with the phases"). Needs no DOM reads at all
  // beyond the one-time `dataset.rowKey` lookup in Pass 1 above, for the
  // same reason redrawConnectorLinesLive()'s own comment gives.
  (function tick() {
    if (myGeneration !== ganttReorderGeneration) return;
    // Captured ONCE per frame and reused for every element below (and
    // handed straight to redrawConnectorLinesLive()) instead of each
    // element calling performance.now() itself inside the loop. On a busy
    // real project toAnimate can hold a great many elements — every
    // day-tick/hash/solid-segment sharing a row, across every row that
    // moved (see toAnimate's own comment) — and that loop's own writes
    // take real, if small, time to run. An element processed a few dozen
    // iterations into the loop would otherwise compute its progress from
    // a measurably later timestamp than one processed first, so bars
    // (and the connector, measured later still) drift apart from each
    // other by a growing amount as the element count grows — exactly the
    // "isn't quite in sync" Karl's own report described, worse on exactly
    // the busy real projects where toAnimate is largest. One shared clock
    // for the whole frame means every element's position this frame is
    // computed from the identical instant, regardless of list size.
    const frameNow = performance.now();
    let stillActive = false;
    // A finished row's shared origin is deleted ONCE, after every element
    // sharing its key has already been styled below — not inline inside
    // the loop. toAnimate routinely holds several elements per key (every
    // day-segment/tick/border/tag sharing one row — see Pass 1's own
    // comment), and deleting barAnimOrigins[key] the moment the FIRST of
    // them reached progress>=1 left barAnimOrigins[a.key] gone by the time
    // the SECOND one was processed a moment later in this same forEach —
    // its own `if (!origin) return` guard then bailed it out with NONE of
    // the cleanup below ever applied, permanently stuck with whatever
    // transform/transition/class/z-index it had from the frame before.
    // Harmless-looking on its own (a ~0px leftover transform), but
    // deadly combined with ganttNextReorderZIndexOffset()'s pinned
    // z-index: a day-segment stuck elevated above its own row's job-name
    // tag hid that tag completely (Karl's own screenshot) — the first
    // time this latent gap became visible, though it's always applied to
    // transform/transition/the class too.
    const finishedKeys = new Set<string>();
    toAnimate.forEach(function (a) {
      const origin = barAnimOrigins[a.key];
      if (!origin) return;
      const progress = Math.min(1, (frameNow - origin.startTime) / GANTT_REORDER_MS);
      a.el.style.transform = 'translateY(' + (a.delta * (1 - easeOutCubic(progress))) + 'px)';
      if (progress >= 1) {
        a.el.classList.remove('gantt-bar-reorder');
        a.el.style.transform = '';
        a.el.style.transition = '';
        a.el.style.zIndex = '';
        finishedKeys.add(a.key);
      } else {
        stillActive = true;
      }
    });
    finishedKeys.forEach(function (k) { delete barAnimOrigins[k]; });
    if (grid) redrawConnectorLinesLive(jobBarMap, movedJobIds, gridTop, frameNow);
    if (stillActive) {
      requestAnimationFrame(tick);
    } else if (grid) {
      // One final pass from the real, static, exact-not-eased-estimate
      // final positions — removes any last-frame rounding drift from
      // easeOutCubic()'s own approximation of the real CSS curve.
      drawConnectorLines(gridWidth, jobBarMap, connectorsLayer);
    }
  })();
}

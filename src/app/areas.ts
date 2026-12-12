// The APS layer (Karl, 2026-12-11): "treat the current TeamSync as just the scheduling tab and
// build an APS layer over top of it". The column down the left holds the areas (Scheduling,
// Design, Cut, Panel, Lumber; Lumber is a placeholder page until Dwight's program is ready); the pages of the area that is picked show right
// under its button (they were tabs across the top for a few hours). Scheduling is TeamSync as it always was.
//
// The pages are the same .nav-tab buttons as before (#appNavNotch); each carries data-area, and
// CSS shows only those of body[data-area]. An area's button shows only when one of its pages is
// available (the Bunk Organizer and the Built page switch themselves on after sign-in).
export const AREA_FIRST: Record<string, string> = { sched: 'home', design: 'dtoday', cut: 'ctoday', panel: 'ptoday', lumber: 'lyard' };
const KEY = 'teamsync_area_v1';

let go: (tab: string) => void = () => { /* set by initAreas */ };
const lastTab: Record<string, string> = {};
let navigated = false;   // the person has picked a page or an area themselves
let restored = false;
let ready = false;      // initAreas has run: pages can be opened

function tabEl(tab: string): HTMLElement | null {
  return document.getElementById('tab-' + tab);
}
export function areaOfTab(tab: string): string {
  const el = tabEl(tab);
  return (el && el.dataset.area) || 'sched';
}
function available(area: string): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>('#appNavNotch .nav-tab[data-area="' + area + '"]'))
    .filter((el) => !el.hidden && el.dataset.tab !== 'jobs').map((el) => el.dataset.tab as string);
}
// On a desktop the pages sit in the column, right under their area's button; on a phone they stay
// in the top bar under the strip of areas. One element (#appNavNotch), moved between the two.
const COLUMN = window.matchMedia('(min-width: 481px) and (min-height: 481px)');
function placeTabs(area: string): void {
  const tabs = document.getElementById('appNavNotch');
  const rail = document.getElementById('areaRail');
  if (!tabs || !rail) return;
  if (COLUMN.matches) {
    const btn = rail.querySelector<HTMLElement>('.area-btn[data-area="' + area + '"]');
    if (btn && btn.nextElementSibling !== tabs) btn.after(tabs);
  } else if (tabs.parentElement === rail) {
    rail.after(tabs);
  }
}
COLUMN.addEventListener('change', () => placeTabs(document.body.dataset.area || 'sched'));

function markRail(area: string): void {
  placeTabs(area);
  document.querySelectorAll<HTMLElement>('#areaRail .area-btn').forEach((b) => {
    const on = b.dataset.area === area;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  });
}

// switchTab() calls this: the area follows whatever page is shown.
export function syncAreaToTab(tab: string): void {
  const area = areaOfTab(tab);
  document.body.dataset.area = area;
  lastTab[area] = tab;
  markRail(area);
  if (navigated) { try { localStorage.setItem(KEY, area); } catch (e) { /* not kept */ } }
}

// Open a page from anywhere (the Panel page's rows open the Built page).
export function goTab(tab: string): void {
  navigated = true;
  go(tab);
}

function openArea(area: string): void {
  const tabs = available(area);
  if (!tabs.length) return;
  const want = lastTab[area] && tabs.indexOf(lastTab[area]) !== -1 ? lastTab[area] : tabs.indexOf(AREA_FIRST[area]) !== -1 ? AREA_FIRST[area] : tabs[0];
  go(want);
}

// Called whenever a page switches itself on or off: shows the areas that have a page, and once,
// brings a person back to the area they used last (Reid opens TeamSync on Panel).
export function refreshAreas(): void {
  let shown = 0;
  document.querySelectorAll<HTMLElement>('#areaRail .area-btn').forEach((b) => {
    const has = available(b.dataset.area as string).length > 0 || b.dataset.area === 'sched';
    b.hidden = !has;
    if (has) shown++;
  });
  document.body.classList.toggle('has-areas', shown > 1);
  if (!ready || restored || navigated) return;
  let kept = '';
  try { kept = localStorage.getItem(KEY) || ''; } catch (e) { /* none */ }
  if (!kept || kept === 'sched' || !AREA_FIRST[kept]) { restored = true; return; }
  if (available(kept).length) { restored = true; openArea(kept); }
}

export function initAreas(goTo: (tab: string) => void): void {
  go = goTo;
  ready = true;
  document.querySelectorAll<HTMLElement>('#areaRail .area-btn').forEach((b) => {
    b.addEventListener('click', () => { navigated = true; openArea(b.dataset.area as string); });
  });
  document.querySelectorAll<HTMLElement>('#appNavNotch .nav-tab').forEach((b) => {
    b.addEventListener('click', () => { navigated = true; }, true);
  });
  markRail(document.body.dataset.area || 'sched');
  refreshAreas();
}

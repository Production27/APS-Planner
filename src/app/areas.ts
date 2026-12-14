// The APS layer (Karl, 2026-12-11): "treat the current TeamSync as just the scheduling tab and
// build an APS layer over top of it". The header across the top holds the areas (Scheduling,
// Design, Cut, Panel, Deliver, Lumber; Lumber is a placeholder page until Dwight's program is ready); the pages
// of the area that is picked show as icons in the grey column on the left (Karl, 2026-12-12; they were
// tabs across the top, then buttons under each area in a colored column). Scheduling is TeamSync as it always was.
//
// The pages are the same .nav-tab buttons as before (#appNavNotch); each carries data-area, and
// CSS shows only those of body[data-area]. An area's button shows only when one of its pages is
// available (the Bunk Organizer and the Built page switch themselves on after sign-in).
// Home (how a job runs, src/app/home-guide.ts) is not a page of any area (Karl, 2026-12-14: "get rid
// of the home button in scheduling"): the TeamSync logo opens it, and while it shows no area is lit and
// the grey column holds only the Jobs and Job Chat buttons. It is where a person lands by default.
export const AREA_FIRST: Record<string, string> = { sched: 'checklist', design: 'dtoday', cut: 'ctoday', panel: 'ptoday', deliver: 'pdeliver', lumber: 'lyard' };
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
  if (tab === 'home') return 'home';
  const el = tabEl(tab);
  return (el && el.dataset.area) || 'sched';
}
function available(area: string): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>('#appNavNotch .nav-tab[data-area="' + area + '"]'))
    .filter((el) => !el.hidden && el.dataset.tab !== 'jobs').map((el) => el.dataset.tab as string);
}
function markRail(area: string): void {
  document.querySelectorAll<HTMLElement>('#areaRail .area-btn').forEach((b) => {
    const on = b.dataset.area === area;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  });
}

// switchTab() calls this: the area follows whatever page is shown (Home: none).
export function syncAreaToTab(tab: string): void {
  const area = areaOfTab(tab);
  document.body.dataset.area = area;
  if (area !== 'home') lastTab[area] = tab;
  markRail(area);
  if (navigated) { try { localStorage.setItem(KEY, area); } catch (e) { /* not kept */ } }
}

// Open a page from anywhere (Panel Today's "Built" button opens the Built page).
export function goTab(tab: string): void {
  navigated = true;
  go(tab);
}

// The area's name as its header button says it ("Panel"); '' for one that is not there.
export function areaName(area: string): string {
  const b = document.querySelector('#areaRail .area-btn[data-area="' + area + '"] span');
  return b ? (b.textContent || '').trim() : '';
}

// The name in the row under the header: an APS area's page has its area in front ("Cut · Today"),
// once when the two are the same ("Deliver"); Scheduling's pages are plain ("Calendar").
export function pageName(tab: string, title: string): string {
  const area = areaOfTab(tab);
  if (area === 'sched') return title;
  const name = areaName(area);
  return !name || name === title ? title : name + ' · ' + title;
}

// The areas a person can open right now (their header button shows), in header order.
export function shownAreas(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>('#areaRail .area-btn')).filter((b) => !b.hidden).map((b) => b.dataset.area as string);
}

// Home's buttons open an area the same way its header button does (src/app/home-guide.ts).
export function pickArea(area: string): void {
  navigated = true;
  openArea(area);
}

function openArea(area: string): void {
  const tabs = available(area);
  if (!tabs.length) return;
  const want = lastTab[area] && tabs.indexOf(lastTab[area]) !== -1 ? lastTab[area] : tabs.indexOf(AREA_FIRST[area]) !== -1 ? AREA_FIRST[area] : tabs[0];
  go(want);
}

// Called whenever a page switches itself on or off: shows the areas that have a page, and once,
// brings a person back to the area they used last (Reid opens TeamSync on Panel). Scheduling and
// Home are not brought back: TeamSync opens on Home for them, as it always has.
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
  if (!kept || kept === 'sched' || !AREA_FIRST[kept]) { restored = true; return; }   // 'home' is not an area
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
  markRail(document.body.dataset.area || 'home');
  refreshAreas();
}

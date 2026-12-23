import { PHONE_QUERY } from '../utils/ui';
import { KINDS, productionSteps } from './steps';
import { openStep, stepCol } from './step-home';

// Home and the Production pictures both open each step's main page.
export const AREA_FIRST: Record<string, string> = { sched: 'checklist', design: 'dtoday', cut: 'ctoday', panel: 'ptoday', deliver: 'pdeliver', lumber: 'lyard' };
const KEY = 'teamsync_area_v1';
const STEP_KEY = 'teamsync_production_v1';
let go: (tab: string) => void = () => {};
let navigated = false;
let restored = false;
let ready = false;
let current = 'home';
let schedule = AREA_FIRST.sched;
let lastPage = '';
let lastStep = '';
try { lastStep = localStorage.getItem(STEP_KEY) || ''; } catch { /* private storage */ }

const tabEl = (tab: string) => document.getElementById('tab-' + tab);
const pictures = () => Array.from(document.querySelectorAll<HTMLButtonElement>('#appNavNotch [data-step]'));
const visibleSteps = () => pictures().filter(b => !b.hidden);
const extraPages = () => Array.from(document.querySelectorAll<HTMLButtonElement>('#stepPages [data-step]'));
const phone = window.matchMedia(PHONE_QUERY);
export const phoneJobsShown = () => phone.matches && ['jobs', 'jobchat'].includes(document.body.dataset.mobileView || 'jobs');

function stepOfTab(tab: string): string {
  if (tab !== 'step') return tabEl(tab)?.dataset.step || '';
  const col = stepCol();
  return productionSteps().find(s => s.col === col)?.kind?.key || '';
}

export function areaOfTab(tab: string): string {
  if (tab === 'home') return 'home';
  if (tab === 'step') return stepOfTab(tab) ? 'production' : 'home';
  return tabEl(tab)?.dataset.area || 'sched';
}

function mark(b: HTMLElement, on: boolean, kind: string): void {
  b.classList.toggle('active', on);
  if (on) b.setAttribute('aria-current', kind);
  else b.removeAttribute('aria-current');
}

function openPicture(b: HTMLButtonElement): void {
  if (b.dataset.tab) goTab(b.dataset.tab);
  else {
    const step = productionSteps().find(s => s.kind?.key === b.dataset.step);
    if (step) openStep(step.col.id);
  }
}

// Jobs and Job Chat cover the current panel on phones. Keep Scheduling's
// shortcuts available there without overwriting the user's last page.
export function updateNavigation(): void {
  const jobs = phoneJobsShown();
  const area = jobs && document.body.classList.contains('has-areas') ? 'sched' : areaOfTab(current);
  document.body.dataset.area = area;
  document.querySelectorAll<HTMLElement>('#areaRail .area-btn').forEach(b => mark(b, b.dataset.area === area, 'true'));
  const steps = visibleSteps();
  const key = jobs ? '' : stepOfTab(current);
  const index = steps.findIndex(b => b.dataset.step === key);
  const active = steps[index];
  pictures().forEach(b => mark(b, b === active, b.dataset.tab === current ? 'page' : 'step'));
  const pages = document.getElementById('stepPages')!;
  const move = document.getElementById('stepMove')!;
  const first = document.getElementById('stepFirst')!;
  let multiple = false;
  extraPages().forEach(b => {
    const show = b.dataset.step === key && !b.hidden;
    b.classList.toggle('in-step', show);
    if (show) multiple = true;
  });
  pages.hidden = !multiple;
  move.hidden = !active || steps.length < 2;
  if (!active) return;
  first.textContent = active.title;
  first.onclick = () => openPicture(active);
  mark(first, active.dataset.tab === current, 'page');
  for (const d of [-1, 1]) {
    const b = document.getElementById(d < 0 ? 'stepPrev' : 'stepNext') as HTMLButtonElement;
    const target = steps[index + d];
    b.disabled = !target;
    b.title = target ? (d < 0 ? 'Previous' : 'Next') + ' step · ' + target.title : '';
    b.setAttribute('aria-label', b.title);
    b.querySelector('b')!.textContent = target?.title || '';
    b.onclick = target ? () => openPicture(target) : null;
  }
}

export function syncAreaToTab(tab: string): void {
  current = tab;
  const area = areaOfTab(tab);
  if (area === 'sched') schedule = tab;
  if (area === 'production') {
    lastStep = stepOfTab(tab);
    lastPage = tab;
  }
  updateNavigation();
  if (navigated) {
    try {
      localStorage.setItem(KEY, area);
      if (area === 'production') localStorage.setItem(STEP_KEY, lastStep);
    } catch { /* not kept */ }
  }
}

export function goTab(tab: string): void {
  navigated = true;
  go(tab);
}

export function pageName(tab: string, title: string): string {
  return pictures().find(b => b.dataset.step === stepOfTab(tab))?.title || title;
}

function openArea(area: string): void {
  if (area === 'production') {
    const steps = visibleSteps();
    const saved = steps.find(b => b.dataset.step === lastStep);
    const page = tabEl(lastPage);
    if (saved && page && !page.hidden && page.dataset.step === lastStep) go(lastPage);
    else if (saved || steps.length) openPicture(saved || steps[0]);
  } else go(area === 'sched' ? schedule : AREA_FIRST[area]);
}

// Move the original phone buttons, keeping their handlers and accessible names.
function positionJobs(): void {
  const inAreas = phone.matches && document.body.classList.contains('has-areas');
  const host = document.getElementById(inAreas ? 'areaRail' : 'appNavNotch')!;
  if (tabEl('jobs')!.parentElement !== host) host.prepend(tabEl('jobs')!, tabEl('jobchat')!);
}

export function refreshAreas(): void {
  if (!ready || typeof BOARD_COLUMNS === 'undefined') return;
  const keys = new Set(productionSteps().map(s => s.kind?.key));
  pictures().forEach(b => { b.hidden = !keys.has(b.dataset.step); });
  const steps = visibleSteps();
  extraPages().forEach(b => {
    b.hidden = b.dataset.enabled !== 'true' || !steps.some(s => s.dataset.step === b.dataset.step);
  });
  const lumber = tabEl('lyard')!;
  lumber.hidden = lumber.dataset.enabled !== 'true' || !steps.length;
  document.getElementById('area-production')!.hidden = !steps.length;
  document.getElementById('area-lumber')!.hidden = lumber.hidden;
  document.body.classList.toggle('has-areas', !!steps.length);
  positionJobs();
  if ((document.body.dataset.area === 'production' && (!steps.some(b => b.dataset.step === stepOfTab(current)) || tabEl(current)?.hidden))
      || (current === 'lyard' && lumber.hidden)) {
    go('home');
    return;
  }
  updateNavigation();
  if (restored || navigated) return;
  let kept = '';
  try { kept = localStorage.getItem(KEY) || ''; } catch { /* none */ }
  if (kept === 'lumber') {
    if (lumber.hidden) return;
  } else if (kept === 'production' || KINDS.some(k => k.key === kept)) {
    if (kept !== 'production') lastStep = kept;
    if (!steps.some(b => b.dataset.step === lastStep)) return;
    kept = 'production';
  } else { restored = true; return; }
  restored = true;
  openArea(kept);
}

export function initAreas(goTo: (tab: string) => void): void {
  go = goTo;
  ready = true;
  document.querySelectorAll<HTMLElement>('#areaRail .area-btn').forEach(b => {
    b.addEventListener('click', () => { navigated = true; openArea(b.dataset.area!); });
  });
  document.querySelectorAll('#appNav .nav-tab').forEach(b => {
    b.addEventListener('click', () => { navigated = true; }, true);
  });
  pictures().filter(b => !b.dataset.tab).forEach(b => b.addEventListener('click', () => openPicture(b)));
  phone.addEventListener('change', () => { positionJobs(); updateNavigation(); });
  refreshAreas();
}

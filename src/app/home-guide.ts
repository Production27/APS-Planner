// Full APS Boards get the illustrated guide. Other Boards keep the station map.
import { showScene, leaveHome } from './home-scene';
export { leaveHome };
import { escapeHtml } from '../utils/html';
import { goTab, AREA_FIRST } from './areas';
import { cardsIn, itemsOf, registerPage, redrawIfShown } from './stage-today';
import { productionSteps, stepsNow, iconOf, ownerOf, firstName, moveOf, needNames, type Step } from './steps';
import { openStep } from './step-home';

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
const countWord = (n: number) => WORDS[n] || String(n);
// Short Boards keep the plain map. A recognized station still opens its Production page.
function pageOf(step: Step): string {
  const kind = step.kind || productionSteps().find(s => s.col === step.col)?.kind;
  return kind ? AREA_FIRST[kind.key] || '' : '';
}

function countsOf(step: Step, aps: boolean): string {
  const infos = cardsIn(step.col);
  const mine = infos.filter((i) => moveOf(step.col, aps, itemsOf(i.card, step.col)).kind === 'you').length;
  return '<span class="hg-stn-count">' + (infos.length ? infos.length + (infos.length === 1 ? ' job' : ' jobs') : 'No jobs') + '</span>' +
    (mine ? '<span class="hg-stn-you">' + mine + ' waiting on you</span>' : '');
}

const preference = 'teamsync-home3d';
let sessionChoice: boolean | undefined;
function usePicture(): boolean {
  if (sessionChoice !== undefined) return sessionChoice;
  try {
    const choice = localStorage.getItem(preference);
    if (choice !== null) return choice === 'on';
  } catch { /* storage disabled */ }
  const device = navigator as Navigator & { connection?: { saveData?: boolean }, deviceMemory?: number };
  if (device.connection?.saveData || matchMedia('(prefers-reduced-data: reduce)').matches) return false;
  // Phones get the picture too (Karl 2026-12-26), in a lighter version; only a very weak one keeps the list.
  if (/iPhone|iPod|Android.*Mobile|Windows Phone/i.test(device.userAgent)) return (device.deviceMemory ?? 4) > 2;
  const tablet = device.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches;
  return !tablet || (Math.min(screen.width, screen.height) > 600 &&
    (device.deviceMemory ?? 4) > 4 && device.hardwareConcurrency > 4);
}

function draw(): void {
  const body = document.getElementById('homeGuideBody');
  if (!body) return;
  const { steps, aps } = stepsNow();
  // Every one of the seven steps must be there once (two columns both called "Bid ..." would leave a scene with no step).
  if (usePicture() && aps && steps.length === 7 && new Set(steps.map((s) => s.kind && s.kind.key)).size === 7 && steps.every((s) => !!s.kind)) {
    showScene(body, steps, step => {
      const page = pageOf(step);
      if (page) goTab(page);
      else openStep(step.col.id);
    });
    needNames(() => redrawIfShown('home'));
    return;
  }
  leaveHome();
  if (!steps.length) {
    body.innerHTML = '<div class="hg"><div class="hg-lead"><h2>How a job runs</h2></div><p class="hg-quiet">This project\'s Board has no columns yet.</p></div>';
    return;
  }
  const first = steps[0].col.label, last = steps[steps.length - 1].col.label;
  body.innerHTML = '<div class="hg">' +
    '<div class="hg-lead"><h2 id="hg-title">How a job runs' + (aps ? ' at APS' : '') + '</h2>' +
      '<p>' + countWord(steps.length) + (steps.length === 1 ? ' step' : ' steps') + (steps.length > 1 ? ', ' + escapeHtml(first.toLowerCase()) + ' to ' + escapeHtml(last.toLowerCase()) : '') +
      '. Click a step to open its page.</p></div>' +
    '<ol class="hg-track' + (steps.length > 8 ? ' hg-many' : '') + '" aria-labelledby="hg-title" style="--n:' + steps.length + '">' +
    steps.map((s, i) => {
      const owner = ownerOf(s.col) ? firstName(ownerOf(s.col)) : '';
      return '<li><button type="button" class="hg-stn" data-step="' + escapeHtml(s.col.id) + '" data-page="' + pageOf(s) + '">' +
        '<span class="hg-dot"><span class="hg-n" aria-hidden="true">' + (i + 1) + '</span>' + iconOf(s) + '</span>' +
        '<span class="hg-stn-text"><span class="hg-stn-name">' + escapeHtml(s.col.label) + '</span>' +
        '<span class="hg-stn-who">' + (owner ? '<span class="hg-sr">, </span>' + escapeHtml(owner) : '') + '</span>' +
        '<span class="hg-stn-counts"><span class="hg-sr">, </span>' + countsOf(s, aps) + '</span></span></button></li>';
    }).join('') + '</ol></div>';
  needNames(() => redrawIfShown('home'));
}

let wired = false;
function wire(): void {
  registerPage({ tab: 'home', body: 'homeGuideBody', draw });
  if (wired) return;
  const body = document.getElementById('homeGuideBody');
  if (!body) return;
  wired = true;
  const choice = document.querySelector<HTMLInputElement>('#home3dChoice');
  if (choice) {
    choice.checked = usePicture();
    choice.onchange = () => {
      sessionChoice = choice.checked;
      try { localStorage.setItem(preference, choice.checked ? 'on' : 'off'); } catch { /* session only */ }
      if (homeShown()) draw();
    };
  }
  body.addEventListener('click', (e) => {
    const stn = (e.target as HTMLElement).closest('.hg-stn') as HTMLElement | null;
    if (!stn) return;
    if (stn.dataset.page) goTab(stn.dataset.page);
    else openStep(stn.dataset.step as string);
  });
}

const homeShown = () => { const p = document.getElementById('panel-home'); return !!p && p.classList.contains('active'); };

// renderAll() calls this (through renderHomeDashboard()): a new snapshot, another project. Only while
// Home shows (it is drawn fresh each time it is opened), and not under someone's keyboard focus on it.
export function drawHomeGuide(): void {
  wire();
  if (!homeShown()) return;
  redrawIfShown('home');
}
// switchTab('home') calls this.
export function showHomeGuide(): void {
  wire();
  draw();
}

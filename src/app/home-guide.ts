// Home: the map of how a job runs at APS (Karl, 2026-12-14: each step's guide became that step's own
// home page, src/app/step-home.ts). Home keeps only the track: the steps in order, each a station with
// its number, icon, name, owner's first name and one quiet count line ("3 jobs", "2 waiting on you").
// Clicking a station opens that step's home page: the area's first page for Design, Cut, Panel and
// Deliver, the generic step page for the others (Bid, Sold, Billing; every column of a Board that is
// not APS's, src/app/steps.ts).
import { escapeHtml } from '../utils/html';
import { goTab, AREA_FIRST } from './areas';
import { cardsIn, itemsOf, registerPage, redrawIfShown } from './stage-today';
import { stepsNow, iconOf, ownerOf, firstName, moveOf, needNames, type Step } from './steps';
import { openStep } from './step-home';

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
const countWord = (n: number) => WORDS[n] || String(n);
const tabOk = (tab: string) => { const el = document.getElementById('tab-' + tab); return !!el && !el.hidden; };

// The page a station opens: its area's first page when that page is here, else the generic step page.
function pageOf(step: Step, aps: boolean): string {
  const tab = aps && step.kind && step.kind.area ? AREA_FIRST[step.kind.area] : '';
  return tab && tabOk(tab) ? tab : '';
}

function countsOf(step: Step, aps: boolean): string {
  const infos = cardsIn(step.col);
  const mine = infos.filter((i) => moveOf(step.col, aps, itemsOf(i.card, step.col)).kind === 'you').length;
  return '<span class="hg-stn-count">' + (infos.length ? infos.length + (infos.length === 1 ? ' job' : ' jobs') : 'No jobs') + '</span>' +
    (mine ? '<span class="hg-stn-you">' + mine + ' waiting on you</span>' : '');
}

function draw(): void {
  const body = document.getElementById('homeGuideBody');
  if (!body) return;
  const { steps, aps } = stepsNow();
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
      return '<li><button type="button" class="hg-stn" data-step="' + escapeHtml(s.col.id) + '" data-page="' + pageOf(s, aps) + '">' +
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

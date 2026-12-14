// Home's front door to the shop areas (Karl approved 2026-12-14): under the greeting, one tile per
// APS area this person can open (Design, Cut, Panel, Deliver; not Scheduling, not the Lumber
// placeholder), each with one short line. A tile opens its area, the same as the area's header button.
// The lines come from the Board's cards at once; the saws' and the feet's numbers fill in when the
// server answers (the same asks and answers as Cut's and Panel's Today pages, POST /hub/built), and
// only when the shop pages are on. If an ask fails, the tile keeps the Board's count.
import { escapeHtml } from '../utils/html';
import { shownAreas, areaName, pickArea, watchAreas } from './areas';
import { stage, cardsIn, shopPagesOn } from './stage-today';
import { loadCut, lastSawLine } from './cut-today';
import { loadPanelToday, feetBuiltToday } from './panel-today';
import { deliveries } from './panel-lists';

const TILES = ['design', 'cut', 'panel', 'deliver'];

const count = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many);
const jobsIn = (re: RegExp) => cardsIn(stage(re)).length;

function lineOf(area: string): string {
  if (area === 'design') {
    const n = jobsIn(/^design/);
    return n ? count(n, 'job', 'jobs') + ' in design' : 'No jobs in design';
  }
  if (area === 'cut') {
    const n = jobsIn(/^cut/);
    return [n ? count(n, 'job', 'jobs') + ' cutting' : 'No jobs cutting', lastSawLine()].filter(Boolean).join(' · ');
  }
  if (area === 'panel') {
    const feet = feetBuiltToday();
    if (feet !== null) return feet ? Math.round(feet).toLocaleString('en-US') + ' ft built today' : 'Nothing built yet today';
    const n = jobsIn(/^panel/);
    return n ? count(n, 'job', 'jobs') + ' building' : 'No jobs building';
  }
  const d = deliveries();
  if (!d) return '';
  const n = d.week.length;
  return [n ? count(n, 'delivery', 'deliveries') + ' this week' : 'No deliveries this week', d.passed.length ? d.passed.length + ' not ticked' : ''].filter(Boolean).join(' · ');
}

const homeShown = () => { const p = document.getElementById('panel-home'); return !!p && p.classList.contains('active'); };

function draw(): void {
  const box = document.getElementById('homeAreas');
  if (!box) return;
  const areas = shownAreas().filter((a) => TILES.indexOf(a) !== -1);
  box.hidden = !areas.length;
  box.innerHTML = areas.map((a) => {
    const icon = document.querySelector('#area-' + a + ' svg');
    return '<button type="button" class="home-area" data-area="' + escapeHtml(a) + '" title="Open ' + escapeHtml(areaName(a)) + '">' +
      (icon ? '<span class="home-area-icon">' + icon.outerHTML + '</span>' : '') +
      '<span class="home-area-text"><b>' + escapeHtml(areaName(a)) + '</b><span>' + escapeHtml(lineOf(a)) + '</span></span></button>';
  }).join('');
}

// Asks the server for the saws' and the feet's numbers: when Home is shown, and once before that.
let asked = false;
function load(force: boolean): void {
  if (!shopPagesOn() || !homeShown() || (asked && !force)) return;
  const areas = shownAreas();
  const asks: Promise<void>[] = [];
  if (areas.indexOf('cut') !== -1) asks.push(loadCut());
  if (areas.indexOf('panel') !== -1) asks.push(loadPanelToday());
  if (!asks.length) return;
  asked = true;
  void Promise.all(asks).then(draw);
}

// renderHomeDashboard() calls this (a new snapshot, another project), and so do the areas when
// they come and go (src/app/areas.ts).
export function drawHomeAreas(): void {
  draw();
  load(false);
}
// switchTab('home') calls this: fresh numbers each time Home is shown.
export function reloadHomeAreas(): void {
  draw();
  load(true);
}

let wired = false;
export function initHomeAreas(): void {
  if (wired) return;
  wired = true;
  watchAreas(drawHomeAreas);
  const box = document.getElementById('homeAreas');
  if (box) box.addEventListener('click', (e) => {
    const tile = (e.target as HTMLElement).closest('.home-area') as HTMLElement | null;
    if (tile) pickArea(tile.dataset.area as string);
  });
}

// The Design area's page (the APS layer, src/app/areas.ts):
//   Today  the jobs in the Design stage, each with what is next on its design checklist and when
//          Cut starts, the checklist to tick right there, and under them the jobs still in Sold
//          (what Design waits on). The rows and the checklist are src/app/stage-today.ts.
import type { BoardColumn } from '../core/types';
import { stage, dayName, todayIso, itemsOf, countDone, cardsIn, tasksIn, firstStart, stageRowsHtml, comingRowsHtml, registerPage, type Info, type StageRow, type ComingRow } from './stage-today';

interface Row { info: Info; items: ReturnType<typeof itemsOf>; next: string; cut: string }

function rowsIn(col: BoardColumn | undefined, cutCol: BoardColumn | undefined): Row[] {
  if (!col) return [];
  const rows = cardsIn(col).map((info): Row => {
    const items = itemsOf(info.card, col);
    const open = items.filter((i) => !i.done);
    return { info, items, next: open.length ? open[0].text : '', cut: firstStart(tasksIn(info.phase, cutCol)) };
  });
  // soonest Cut first; the ones with no Cut date after them, by name
  rows.sort((a, b) => (a.cut || '9').localeCompare(b.cut || '9') || a.info.label.localeCompare(b.info.label, undefined, { numeric: true }));
  return rows;
}

const cutText = (cut: string) => (cut ? (cut < todayIso() ? 'cut was to start ' : 'cut starts ') + dayName(cut) : '');
const pctOf = (r: Row) => (r.items.length ? Math.round((countDone(r.items) / r.items.length) * 100) : 0);

function drawToday(): void {
  const body = document.getElementById('dtodayBody');
  if (!body) return;
  const design = stage(/^design/), cut = stage(/^cut/);
  if (!design) { body.innerHTML = '<p class="built-msg">This project\'s Board has no Design stage.</p>'; return; }
  const now: StageRow[] = rowsIn(design, cut).map((r) => ({
    info: r.info, items: r.items, pct: pctOf(r),
    sub: [r.next ? 'next: ' + r.next : '', cutText(r.cut)].filter(Boolean).join(' · '),
  }));
  const next: ComingRow[] = rowsIn(stage(/^sold/), cut).map((r) => ({
    info: r.info, name: r.info.label, pct: r.items.length ? pctOf(r) : null, side: '',
    sub: [r.items.length ? countDone(r.items) + ' of ' + r.items.length + ' done' : '', r.next ? 'next: ' + r.next : '', cutText(r.cut)].filter(Boolean).join(' · '),
  }));
  body.innerHTML = '<div class="built-wrap">' +
    '<div class="pt-box"><div class="pt-cap">In design now</div>' + (now.length ? stageRowsHtml('dtoday', design, 'Design', now) : '<p class="pt-none">No job is in the Design stage.</p>') + '</div>' +
    (next.length ? '<div class="pt-box"><div class="pt-cap">Coming from Sold</div>' + comingRowsHtml(next) + '</div>' : '') +
    '</div>';
}

// switchTab('dtoday') calls this each time the page is shown.
export function showDesignToday(): void {
  registerPage({ tab: 'dtoday', body: 'dtodayBody', draw: drawToday });
  drawToday();
}

// The Design area's first page (the APS layer, src/app/areas.ts): Design's home page (step-home.ts).
// The jobs in the Design stage, soonest Cut first, each with when Cut starts and its next move; under
// them the jobs still in Sold (what Design waits on).
import type { BoardColumn } from '../core/types';
import { stage, dayName, todayIso, itemsOf, countDone, cardsIn, tasksIn, firstStart, type Info } from './stage-today';
import { stepHomeHtml, wireStepPage, type JobRow, type ComingRow } from './step-home';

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

const pctOf = (r: Row) => (r.items.length ? Math.round((countDone(r.items) / r.items.length) * 100) : 0);

function drawToday(): void {
  const body = document.getElementById('dtodayBody');
  if (!body) return;
  const design = stage(/^design/), cut = stage(/^cut/);
  if (!design) { body.innerHTML = '<p class="built-msg">This project\'s Board has no Design stage.</p>'; return; }
  const today = todayIso();
  const rows: JobRow[] = rowsIn(design, cut).map((r) => {
    const late = !!r.cut && r.cut < today && countDone(r.items) < r.items.length;
    return { info: r.info, items: r.items, meta: [{ text: r.cut ? (r.cut < today ? 'cut was to start ' : 'cut starts ') + dayName(r.cut) : '', late }] };
  });
  const sold = stage(/^sold/);
  const coming: ComingRow[] = rowsIn(sold, cut).map((r) => ({
    info: r.info, name: r.info.label, pct: r.items.length ? pctOf(r) + '%' : '',
    sub: [r.items.length ? countDone(r.items) + ' of ' + r.items.length + ' done' : '', r.cut ? 'cut starts ' + dayName(r.cut) : ''].filter(Boolean).join(' · '),
  }));
  body.innerHTML = stepHomeHtml({ tab: 'dtoday', col: design, rows, coming: sold ? { title: 'Coming from ' + sold.label, rows: coming } : undefined });
}

// switchTab('dtoday') calls this each time the page is shown.
export function showDesignToday(): void {
  wireStepPage({ tab: 'dtoday', body: 'dtodayBody', draw: drawToday });
  drawToday();
}

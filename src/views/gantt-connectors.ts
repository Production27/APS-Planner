// The lines that join a job's separate bars. gantt-reorder.ts moves them while rows
// are sliding.
import { type JobBarMapEntry, GANTT_BAR_H, GANTT_BAR_PAD } from './gantt-shared';

// Given a stable id and removed-then-recreated on every call (rather than
// just appended) so redrawConnectorLinesLive() (gantt-reorder.ts) can call this
// repeatedly on a rAF loop while bars are still animating, without
// stacking a fresh SVG on top of the last one every frame. The normal
// (non-animating) render path already gets this for free from
// setupDateRangeAndGrid()'s own grid.innerHTML wipe — this only matters
// for redraws that happen BETWEEN full renders.
export const GANTT_CONNECTOR_SVG_ID = 'ganttConnectorSvg';

// Pure geometry — shared between the normal (full) draw below and
// redrawConnectorLinesLive()'s per-frame path-only updates, so the elbow-
// routing logic only exists in one place.
export function computeConnectorPathD(a: JobBarMapEntry, b: JobBarMapEntry): string {
  const x1 = a.left + a.width;
  const y1 = a.top + GANTT_BAR_H / 2;
  const x2 = b.left;
  const y2 = b.top + GANTT_BAR_H / 2;
  if (x2 >= x1) {
    // Normal case: successor starts at/after predecessor ends — the
    // gap between the bars is empty, so a simple mid-point elbow is fine.
    const midX = (x1 + x2) / 2;
    return 'M ' + x1 + ' ' + y1 + ' L ' + midX + ' ' + y1 + ' L ' + midX + ' ' + y2 + ' L ' + x2 + ' ' + y2;
  }
  // Overlap case: successor starts before predecessor ends, so a
  // straight-through elbow would cut across one or both bars. Route it
  // out to the right of the predecessor, through the empty gap between
  // the rows, then down/up into the left of the successor.
  const laneY = Math.min(a.top, b.top) + GANTT_BAR_H + GANTT_BAR_PAD + 3;
  const rightX = x1 + 10;
  const leftX = x2 - 10;
  return 'M ' + x1 + ' ' + y1 + ' L ' + rightX + ' ' + y1 + ' L ' + rightX + ' ' + laneY + ' L ' + leftX + ' ' + laneY + ' L ' + leftX + ' ' + y2 + ' L ' + x2 + ' ' + y2;
}

export function drawConnectorLines(gridWidth: number, jobBarMap: Record<string, JobBarMapEntry[]>, connectorsLayer: HTMLElement): void {
  const existing = document.getElementById(GANTT_CONNECTOR_SVG_ID);
  if (existing) existing.remove();
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('id', GANTT_CONNECTOR_SVG_ID);
  svg.setAttribute('style', 'position:absolute;top:0;left:0;width:' + gridWidth + 'px;height:100%;pointer-events:none;z-index:30;overflow:visible;');
  Object.keys(jobBarMap).forEach(function (jobId) {
    const bars = jobBarMap[jobId];
    if (bars.length < 2) return;
    for (let i = 0; i < bars.length - 1; i++) {
      const a = bars[i], b = bars[i + 1];
      const path = document.createElementNS(svgNs, 'path');
      // Identifies this exact pair so redrawConnectorLinesLive() can find
      // and update just its `d`, without touching (or recreating) any
      // other path — see that function's own comment on why per-frame DOM
      // node churn here specifically was worth avoiding.
      path.setAttribute('data-job-id', jobId);
      path.setAttribute('data-pair-index', String(i));
      path.setAttribute('d', computeConnectorPathD(a, b));
      path.setAttribute('stroke', a.jobColor || '#3949ab');
      path.setAttribute('stroke-width', '2');
      path.setAttribute('fill', 'none');
      svg.appendChild(path);
    }
  });
  connectorsLayer.appendChild(svg);
}

import { escapeHtml as html } from '../utils/html';
import { KINDS, firstName, ownerOf, linesOf, type Step } from './steps';
import { wordsOf, copy } from './step-home';

declare const HOME3D_INTEGRITY: string;
declare const HOME3D_HASH: string;

type Mode = 'jump' | 'forward' | 'replay';
interface Picture {
  start(canvas: HTMLCanvasElement, index: number, mark: (row: number) => void): void;
  change(index: number, mode: Mode): void;
  stop(): void;
}
declare global {
  interface Window { teamSyncPicture?: Picture }
}

let root: HTMLElement, canvas: HTMLCanvasElement;
let steps: Step[], open: (step: Step) => void;
let current = 0, active = false, ready = false, failed = false;
let frame = 0, loading = false;
let pending: Mode | undefined;
let resize: ResizeObserver, theme: MutationObserver;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const find = (selector: string) => root.querySelector<HTMLElement>(selector)!;
const visible = () => active && root.isConnected && root.getClientRects().length > 0;

function mark(row: number) {
  root.querySelectorAll('.rows li').forEach((li, i) => li.classList.toggle('now', i === row));
}

function start() {
  if (!visible() || failed || loading || !canvas.clientWidth || !canvas.clientHeight) return;
  if (!window.teamSyncPicture) {
    const script = document.createElement('script');
    script.src = 'dist/home3d.js?v=' + HOME3D_HASH;
    if (location.protocol !== 'file:') script.integrity = HOME3D_INTEGRITY;
    loading = true;
    script.onload = script.onerror = () => {
      loading = false;
      if (window.teamSyncPicture) start();
      script.remove();
    };
    document.head.append(script);
    return;
  }
  try {
    // Start at the hand-off's first pose if navigation beat the script download.
    const mode = reduced() ? undefined : pending;
    pending = undefined;
    window.teamSyncPicture.start(canvas, mode === 'forward' ? current - 1 : current, mark);
    if (mode) window.teamSyncPicture.change(current, mode);
    ready = true;
    root.classList.add('ready');
  } catch {
    failed = true;
    leavePicture();
  }
}

function leavePicture() {
  pending = undefined;
  window.teamSyncPicture?.stop();
  ready = false;
  root.classList.remove('ready');
  mark(-1);
}

export function leaveHome() {
  if (!active) return;
  active = false;
  cancelAnimationFrame(frame);
  resize.disconnect();
  theme.disconnect();
  document.removeEventListener('keydown', keys);
  leavePicture();
}

function paint() {
  const { col, kind } = steps[current];
  const name = html(col.label), owner = ownerOf(col) ? firstName(ownerOf(col)) : '';
  const line = html(kind!.line);
  canvas.setAttribute('aria-label', 'APS 2656 · ' + col.label + '. ' + kind!.line);
  find('.ghead').innerHTML = `<div class="n">${current + 1}</div>
    <div><h2>${name}</h2><p>${line}</p>
    ${owner ? '<div class="by">Run by <b>' + html(owner) + '</b></div>' : ''}</div>`;
  const rows = linesOf(col, true).map((l, i) =>
    `<li><i aria-hidden="true">${i + 1}</i><span>${html(l.text)}</span>
    <em class="${l.who === 'person' || l.who === 'karl' ? 'p' : ''}">${html(l.name)}</em></li>`).join('');
  const key = kind!.key;
  const tell = key === 'bid' || key === 'sold' ? `<div class="tell">
    <div class="cap">To start, tell Claude</div><div class="say" id="home3d-say">${wordsOf(key, true)}</div>
    <small>Paste it to Claude on the office computer. <button type="button" class="txt red" aria-describedby="home3d-say"><span>Copy</span></button></small></div>` : '';
  find('.gbody').innerHTML = `<div class="cap">What happens, in order</div><ol class="rows">${rows}</ol>${tell}
    <div class="acts"><button type="button" class="open">Open ${name}<span aria-hidden="true">›</span></button>
    <button type="button" class="txt again">↻ Play it again</button></div>`;
  const edge = (i: number, next: boolean) => {
    const label = next ? 'On to' : 'Back to';
    const target = steps[i] ? (i + 1) + ' ' + html(steps[i].col.label) : '';
    return `<button type="button" class="edge ${next ? 'r' : 'l'}" ${target ? '' : 'disabled'} aria-label="${label} step ${target}">
      ${next ? '' : '<span class="ar">‹</span>'}<span>${label}<strong>${target}</strong></span>${next ? '<span class="ar">›</span>' : ''}</button>`;
  };
  find('.stops').innerHTML = edge(current - 1, false) + '<div class="track">' +
    steps.map(({ col }, i) => `<button type="button" data-index="${i}" class="stop${i === current ? ' on' : ''}"
      aria-label="Step ${i + 1}, ${html(col.label)}" ${i === current ? 'aria-current="step"' : ''}>
      <i>${i + 1}</i><b>${html(col.label)}</b></button>`).join('') + '</div>' + edge(current + 1, true);
}

function go(index: number, mode: Mode = 'jump') {
  if (!steps[index]) return;
  if (index !== current) {
    const focus = document.activeElement;
    const edge = focus?.matches('.edge') && focus.classList.contains('r') ? '.r' : '.l';
    const nav = find('.stops').contains(focus);
    current = index;
    paint();
    if (nav) (focus?.matches('.edge') && !find(edge).matches(':disabled') ? find(edge) : find('.on')).focus({ preventScroll: true });
  }
  // Step 1 has no step before it to change from: it plays its own picture instead.
  if (reduced()) mode = 'jump';
  else if (mode === 'forward' && current === 0) mode = 'replay';
  if (ready) window.teamSyncPicture!.change(current, mode);
  else pending = mode === 'jump' ? undefined : mode;
}

function keys(e: KeyboardEvent) {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !visible()) return;
  const target = e.target as HTMLElement;
  if (target !== document.body && !root.contains(target)) return;
  if (target.isContentEditable || target.closest('input,textarea,select,[role="dialog"],dialog,#jobRail') ||
      Array.from(document.querySelectorAll('dialog[open],.modal-overlay.show,[role="dialog"]')).some(d => d.getClientRects().length)) return;
  if (e.key === 'ArrowRight') go(current + 1, 'forward');
  else if (e.key === 'ArrowLeft') go(current - 1);
  else if (/^[1-7]$/.test(e.key)) go(Number(e.key) - 1, 'forward');
  else return;
  e.preventDefault();
}

function create() {
  root = document.createElement('div');
  root.className = 'h3d';
  root.innerHTML = `<div class="home"><div class="pic"><canvas role="img"></canvas></div>
    <div class="ghead" aria-live="polite"></div><div class="gbody"></div>
    <nav class="stops" aria-label="The seven steps of a job"></nav></div>`;
  canvas = root.querySelector('canvas')!;
  root.addEventListener('click', e => {
    const button = (e.target as HTMLElement).closest('button');
    if (!button) return;
    // A numbered step plays the job changing into that step (Karl 2026-12-15: a plain switch read as "the animations dont exist").
    if (button.matches('.stop')) go(Number(button.dataset.index), 'forward');
    else if (button.matches('.r')) go(current + 1, 'forward');
    else if (button.matches('.l')) go(current - 1);
    else if (button.matches('.open')) open(steps[current]);
    else if (button.matches('.again')) go(current, 'replay');
    else if (button.matches('.red')) copy(button, 'home3d-say');
  });
  resize = new ResizeObserver(start);
  theme = new MutationObserver(start);
}

export function showScene(body: HTMLElement, data: Step[], route: (step: Step) => void) {
  if (!root) create();
  // Each scene has a fixed position, even on a reordered Board.
  steps = KINDS.map(kind => data.find(step => step.kind === kind)!);
  open = route;
  if (root.parentElement !== body) {
    body.replaceChildren(root);
    current = 0;
  }
  paint();
  if (active || ['jobs', 'jobchat'].includes(document.body.dataset.mobileView || '') && !root.getClientRects().length) return;
  active = true;
  document.addEventListener('keydown', keys);
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      resize.observe(find('.pic'));
      theme.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
      theme.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
      start();
    });
  });
}

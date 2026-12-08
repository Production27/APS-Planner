// The assistant built into TeamSync: the sparkle button in the top bar
// (#assistantBtn) and its chat panel (#assistantPanel). Questions go to the
// Worker (POST /assistant/chat, worker/src/assistant/chat.ts), which answers
// with the same tools the Claude connector uses, as you, with your role. It
// knows which project and job you have open, so "this job" works.
//
// It never saves a change by itself: a change comes back as a preview card
// with Confirm and Cancel. Confirm sends it to POST /assistant/confirm, which
// saves it like any edit (activity log: "via Assistant").
//
// The conversation is kept for this browser tab only (sessionStorage), per
// person.
import { postUsersEndpoint } from './worker-client';
import { getStoredUsername } from '../auth/session';
import { escapeHtml } from '../utils/html';
import { closeHelp, isHelpOpen } from '../views/help';
import { closeSettingsMenu } from './settings-menu';

interface Turn { role: 'user' | 'assistant'; text: string }
interface PendingAction { id: string; tool: string; args: Record<string, unknown>; summary: string; state?: 'saving' | 'saved' | 'cancelled' | 'failed'; result?: string }
interface Shown extends Turn { pending?: PendingAction[] }

const MAX_KEEP = 40;
const EXAMPLES = ['Where is Highland at?', 'What is delivering this week?', 'What is being designed right now?'];

let shown: Shown[] = [];
let busy = false;
let modelLabel = '';
let loaded = false;

function storeKey(): string { return 'teamsync_assistant_v1_' + getStoredUsername(); }
function save(): void {
  try { sessionStorage.setItem(storeKey(), JSON.stringify({ shown: shown.slice(-MAX_KEEP), modelLabel })); } catch (e) { /* private mode: keep it in memory */ }
}
function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    const raw = sessionStorage.getItem(storeKey());
    if (raw) { const d = JSON.parse(raw); shown = Array.isArray(d.shown) ? d.shown : []; modelLabel = d.modelLabel || ''; }
  } catch (e) { shown = []; }
}

export function isAssistantOpen(): boolean {
  const p = document.getElementById('assistantPanel');
  return !!p && !p.hidden;
}

function bubble(t: Shown, i: number): string {
  const body = '<div class="asst-text">' + escapeHtml(t.text) + '</div>';
  const cards = (t.pending || []).map((p, j) => {
    const done = p.state === 'saved' ? '<div class="asst-card-state ok">Saved.</div>'
      : p.state === 'cancelled' ? '<div class="asst-card-state">Cancelled. Nothing was changed.</div>'
      : p.state === 'failed' ? '<div class="asst-card-state bad">' + escapeHtml(p.result || 'Not saved.') + '</div>'
      : '<div class="asst-card-actions"><button type="button" class="asst-confirm" data-i="' + i + '" data-j="' + j + '"' + (p.state === 'saving' ? ' disabled' : '') + '>' + (p.state === 'saving' ? 'Saving…' : 'Confirm') + '</button>' +
        '<button type="button" class="asst-cancel" data-i="' + i + '" data-j="' + j + '"' + (p.state === 'saving' ? ' disabled' : '') + '>Cancel</button></div>';
    return '<div class="asst-card"><div class="asst-card-title">Change to confirm</div><div class="asst-card-text">' + escapeHtml(p.summary) + '</div>' + done + '</div>';
  }).join('');
  return '<li class="asst-msg asst-' + t.role + '">' + body + cards + '</li>';
}

function renderPanel(): void {
  const panel = document.getElementById('assistantPanel');
  if (!panel) return;
  const preview = typeof viewAsUsername !== 'undefined' && !!viewAsUsername;
  const list = shown.length
    ? '<ol class="asst-list" id="assistantList" aria-live="polite">' + shown.map(bubble).join('') + (busy ? '<li class="asst-msg asst-assistant asst-thinking">Looking it up…</li>' : '') + '</ol>'
    : '<div class="asst-empty"><p>Ask about any job, in plain words. I look it up in TeamSync and the job folders. Changes I suggest wait for your Confirm.</p>' +
      '<div class="asst-examples">' + EXAMPLES.map((e) => '<button type="button" class="asst-example">' + escapeHtml(e) + '</button>').join('') + '</div></div>';
  panel.innerHTML =
    '<div class="notify-head"><h2 id="assistantTitle">Assistant</h2>' +
      (modelLabel ? '<span class="asst-model" title="The AI answering right now">' + escapeHtml(modelLabel) + '</span>' : '') +
      '<button type="button" class="notify-link" id="assistantNew"' + (shown.length && !busy ? '' : ' disabled') + '>New chat</button>' +
      '<button type="button" class="help-close" id="assistantCloseBtn" aria-label="Close assistant">&times;</button></div>' +
    list +
    (preview
      ? '<p class="asst-note">The assistant is off while you preview the app as someone else.</p>'
      : '<form class="asst-form" id="assistantForm"><textarea id="assistantInput" rows="2" maxlength="4000" placeholder="Ask about a job…" aria-label="Ask the assistant"' + (busy ? ' disabled' : '') + '></textarea>' +
        '<button type="submit" class="asst-send" aria-label="Send"' + (busy ? ' disabled' : '') + '><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button></form>');
  const l = document.getElementById('assistantList');
  if (l) l.scrollTop = l.scrollHeight;
}

function currentContext(): { projectId?: string; jobId?: string } {
  const ctx: { projectId?: string; jobId?: string } = {};
  if (typeof activeProjectId === 'string' && activeProjectId) ctx.projectId = activeProjectId;
  // editingJobId is the job whose form is open (cleared when it closes).
  if (typeof editingJobId === 'string' && editingJobId) ctx.jobId = editingJobId;
  return ctx;
}

async function ask(text: string): Promise<void> {
  const q = text.trim();
  if (!q || busy) return;
  shown.push({ role: 'user', text: q });
  busy = true;
  renderPanel();
  try {
    const history: Turn[] = shown.map((t) => ({ role: t.role, text: t.text }));
    const data = await postUsersEndpoint('assistant/chat', { messages: history.slice(-24), context: currentContext() });
    modelLabel = data.model || modelLabel;
    shown.push({ role: 'assistant', text: String(data.reply || ''), pending: Array.isArray(data.pending) ? data.pending : [] });
  } catch (e) {
    shown.push({ role: 'assistant', text: e instanceof Error && e.message ? e.message : 'The assistant couldn’t answer just now.' });
  }
  busy = false;
  save();
  renderPanel();
  (document.getElementById('assistantInput') as HTMLTextAreaElement | null)?.focus();
}

async function confirmAction(i: number, j: number): Promise<void> {
  const p = shown[i] && shown[i].pending && shown[i].pending![j];
  if (!p || p.state) return;
  p.state = 'saving';
  renderPanel();
  try {
    const data = await postUsersEndpoint('assistant/confirm', { action: { tool: p.tool, args: p.args } });
    p.state = data.ok ? 'saved' : 'failed';
    p.result = String(data.text || '');
    // So the assistant knows what happened on the next question.
    shown.push({ role: 'assistant', text: data.ok ? 'Saved: ' + p.summary : 'That change was not saved: ' + p.result });
  } catch (e) {
    p.state = 'failed';
    p.result = e instanceof Error && e.message ? e.message : 'Not saved.';
  }
  save();
  renderPanel();
}

function cancelAction(i: number, j: number): void {
  const p = shown[i] && shown[i].pending && shown[i].pending![j];
  if (!p || p.state) return;
  p.state = 'cancelled';
  shown.push({ role: 'assistant', text: 'Cancelled, nothing changed: ' + p.summary });
  save();
  renderPanel();
}

export function openAssistant(): void {
  const panel = document.getElementById('assistantPanel');
  if (!panel) return;
  load();
  closeSettingsMenu();
  if (isHelpOpen()) closeHelp();
  document.getElementById('notifyPanel')?.setAttribute('hidden', '');
  document.getElementById('notifyBtn')?.setAttribute('aria-expanded', 'false');
  panel.hidden = false;
  document.getElementById('assistantBtn')?.setAttribute('aria-expanded', 'true');
  renderPanel();
  (document.getElementById('assistantInput') as HTMLElement | null)?.focus({ preventScroll: true });
}

export function closeAssistant(returnFocus?: boolean): void {
  const panel = document.getElementById('assistantPanel');
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  const btn = document.getElementById('assistantBtn');
  btn?.setAttribute('aria-expanded', 'false');
  if (returnFocus) btn?.focus();
}

export function toggleAssistant(): void {
  if (isAssistantOpen()) closeAssistant(); else openAssistant();
}

function onPanelClick(e: Event): void {
  const t = e.target as HTMLElement;
  if (t.closest('#assistantCloseBtn')) { closeAssistant(true); return; }
  if (t.closest('#assistantNew')) { shown = []; save(); renderPanel(); (document.getElementById('assistantInput') as HTMLElement | null)?.focus(); return; }
  const ex = t.closest('.asst-example') as HTMLElement | null;
  if (ex) { void ask(ex.textContent || ''); return; }
  const c = t.closest('.asst-confirm') as HTMLElement | null;
  if (c) { void confirmAction(Number(c.dataset.i), Number(c.dataset.j)); return; }
  const x = t.closest('.asst-cancel') as HTMLElement | null;
  if (x) { cancelAction(Number(x.dataset.i), Number(x.dataset.j)); return; }
}

export function initAssistant(): void {
  const panel = document.getElementById('assistantPanel');
  if (panel) {
    panel.addEventListener('click', onPanelClick);
    panel.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('assistantInput') as HTMLTextAreaElement | null;
      if (input) { const v = input.value; input.value = ''; void ask(v); }
    });
    panel.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if (t.id === 'assistantInput' && e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        (document.getElementById('assistantForm') as HTMLFormElement | null)?.requestSubmit();
      }
    });
  }
  document.getElementById('assistantBtn')?.addEventListener('click', toggleAssistant);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isAssistantOpen()) closeAssistant(true); });
  document.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (isAssistantOpen() && t.isConnected && !t.closest('#assistantPanel, #assistantBtn')) closeAssistant();
  });
}

// The Bunk Organizer inside TeamSync (Karl 2026-12-08: "my plan is to access every tool completely thru
// TeamSync"). The whole Bunk Organizer runs on TeamSync's server (worker/src/bunk-organizer.ts and the
// bunk-organizer repo's cloud/ folder); this page shows it in a frame under TeamSync's top bar.
//
// The tab (#tab-bunks) stays hidden until the server says it is switched on and you may use it (editor or
// above): on start the app asks once for a link (POST /bo/open). The link carries a pass good for 12 hours;
// opening the page after 6 hours asks for a fresh one.
import { postUsersEndpoint } from './worker-client';
import { refreshAreas } from './areas';

const FRESH_MS = 6 * 60 * 60 * 1000;
let link = '';
let linkAt = 0;
let asking: Promise<string> | null = null;

async function askForLink(): Promise<string> {
  if (!asking) {
    asking = postUsersEndpoint('bo/open').then((d) => {
      link = String(d.url || '');
      linkAt = Date.now();
      return link;
    }).finally(() => { asking = null; });
  }
  return asking;
}

function setTabShown(shown: boolean): void {
  const tab = document.getElementById('tab-bunks');
  if (tab) tab.dataset.enabled = String(shown);
  refreshAreas();
}

// After sign-in (applyIdentityFromTokenPayload): show the tab only when the Bunk Organizer is on and
// this person may open it (editor or above). Asked once per signed-in role.
let checkedFor: string | null = null;
export async function initBunkOrganizer(role: string | null, mayUse: boolean): Promise<void> {
  const key = String(role) + '|' + mayUse;
  if (checkedFor === key) return;
  checkedFor = key;
  setTabShown(false);
  link = '';
  if (!mayUse) return;
  try {
    await askForLink();
    setTabShown(!!link);
  } catch (e) {
    setTabShown(false);
  }
}

function message(text: string): void {
  const body = document.getElementById('bunksBody');
  if (!body) return;
  body.innerHTML = '';
  const p = document.createElement('p');
  p.className = 'bunks-msg';
  p.textContent = text;
  body.appendChild(p);
}

// switchTab('bunks') calls this each time the page is shown. The frame is made once and kept, so
// going to another page and back keeps the Bunk Organizer where it was.
export async function showBunkOrganizer(): Promise<void> {
  const body = document.getElementById('bunksBody');
  if (!body) return;
  let frame = body.querySelector('iframe') as HTMLIFrameElement | null;
  if (frame && Date.now() - linkAt < FRESH_MS) return;
  try {
    if (!link || Date.now() - linkAt >= FRESH_MS) await askForLink();
  } catch (e) {
    message(e instanceof Error && e.message ? e.message : 'The Bunk Organizer couldn\'t be opened. Try again in a moment.');
    return;
  }
  if (!frame) {
    body.innerHTML = '';
    frame = document.createElement('iframe');
    frame.className = 'bunks-frame';
    frame.title = 'Bunk Organizer';
    frame.setAttribute('referrerpolicy', 'no-referrer');
    // the Bunk Organizer's own address (TeamSync's server), never this page's: scripts, forms,
    // downloads and its own pop-up messages only
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-popups');
    body.appendChild(frame);
  }
  frame.src = link;
}

// For "Open in a new tab": the same Bunk Organizer, full window.
export async function openBunkOrganizerWindow(): Promise<void> {
  try {
    if (!link || Date.now() - linkAt >= FRESH_MS) await askForLink();
    window.open(link, '_blank', 'noopener');
  } catch (e) { /* the page shows why */ }
}

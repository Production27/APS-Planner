// The job's folder (Karl 2026-12-09): a small folder button opens the job's Google Drive folder, and a
// link button next to it ("next to duplicate") connects the job to a folder by picking it from the
// list of job folders, or by pasting a Drive link. The address itself is never shown.
//
// It is stored where it always was, card.customFields.jobFolder (the APS job system and Claude's
// update_job tool fill it), riding in the hidden [data-field="jobFolder"] input of the job form
// (#jmCustomFieldsGrid) or the card window (#customFieldsGrid), so saving either keeps it.
// The folder list comes from the office PC's hourly scan (POST /hub/folders, editors and above).
import { openModal, closeModal, showToast } from '../utils/ui';
import { escapeHtml } from '../utils/html';
import { postUsersEndpoint } from '../app/worker-client';

export const FOLDER_FIELD = 'jobFolder';

interface Folder { name: string; customer: string; year: number; po: string; link: string }

// Where each window keeps the value, and its buttons.
const PLACES: Record<string, { grid: string; open: string; link: string; name: string }> = {
  job: { grid: 'jmCustomFieldsGrid', open: 'jobFolderOpenBtn', link: 'jobFolderLinkBtn', name: 'f_job' },
  card: { grid: 'customFieldsGrid', open: 'cardFolderOpenBtn', link: 'cardFolderLinkBtn', name: 'c_title' },
};

export function safeFolderLink(v: unknown): string {
  const t = typeof v === 'string' ? v.trim() : '';
  return /^https?:\/\/[^\s"'<>]+$/i.test(t) ? t : '';
}

function folderInput(place: string): HTMLInputElement | null {
  const grid = document.getElementById(PLACES[place].grid);
  return grid ? grid.querySelector('input[data-field="' + FOLDER_FIELD + '"]') as HTMLInputElement | null : null;
}

// Show the folder button only when there is a link; the link button says whether one is set.
export function refreshFolderButtons(): void {
  Object.keys(PLACES).forEach((place) => {
    const p = PLACES[place];
    const input = folderInput(place);
    const href = safeFolderLink(input ? input.value : '');
    const open = document.getElementById(p.open) as HTMLAnchorElement | null;
    if (open) {
      if (href) open.href = href; else open.removeAttribute('href');
      open.style.display = href ? '' : 'none';
    }
    const link = document.getElementById(p.link);
    if (link) {
      const t = href ? 'Change the job folder' : 'Link the job folder';
      link.title = t;
      link.setAttribute('aria-label', t);
      link.classList.toggle('is-set', !!href);
    }
  });
}

// ---- The picker ----
let pickingFor = '';
let folders: Folder[] | null = null;
let foldersAt = 0;
let loading: Promise<Folder[]> | null = null;

function loadFolders(): Promise<Folder[]> {
  if (folders && Date.now() - foldersAt < 10 * 60 * 1000) return Promise.resolve(folders);
  if (!loading) {
    loading = postUsersEndpoint('hub/folders').then((d) => {
      folders = Array.isArray(d.folders) ? d.folders : [];
      foldersAt = Date.now();
      return folders as Folder[];
    }).finally(() => { loading = null; });
  }
  return loading;
}

function words(t: string): string[] {
  return (String(t || '').toLowerCase().match(/[a-z]+|\d+/g) || []).filter((w) => w.length > 1 || /\d/.test(w));
}

// How well a folder fits this job: its P.O. on the job, or the job name's words in the folder's name.
function fit(f: Folder, jobWords: string[], po: string): number {
  if (po && f.po && po.indexOf(f.po) !== -1) return 100;
  const fw = words(f.name + ' ' + f.customer);
  return jobWords.filter((w) => fw.indexOf(w) !== -1).length;
}

function renderList(): void {
  const list = document.getElementById('folderLinkList');
  if (!list) return;
  if (!folders) { list.innerHTML = '<div class="folder-link-note">Loading the job folders…</div>'; return; }
  const search = words((document.getElementById('folderLinkSearch') as HTMLInputElement).value);
  const p = PLACES[pickingFor];
  const nameEl = p ? document.getElementById(p.name) as HTMLInputElement | null : null;
  const jobWords = words(nameEl ? nameEl.value : '');
  const poEl = p ? document.querySelector('#' + p.grid + ' [data-field="poNumber"]') as HTMLInputElement | null : null;
  const po = poEl ? poEl.value : '';
  const input = pickingFor ? folderInput(pickingFor) : null;
  const current = input ? input.value.trim() : '';
  let rows = folders.map((f) => ({ f, score: fit(f, jobWords, po) }));
  if (search.length) {
    rows = rows.filter((r) => { const fw = (r.f.name + ' ' + r.f.customer + ' ' + r.f.year).toLowerCase(); return search.every((w) => fw.indexOf(w) !== -1); });
  }
  rows.sort((a, b) => (b.score - a.score) || (b.f.year - a.f.year) || a.f.name.localeCompare(b.f.name));
  if (!rows.length) {
    list.innerHTML = '<div class="folder-link-note">' + (folders.length ? 'No folder matches that.' : 'No job folders yet. Paste the folder\'s Drive link below.') + '</div>';
    return;
  }
  list.innerHTML = rows.slice(0, 60).map((r) => {
    const on = r.f.link === current;
    return '<button type="button" class="folder-link-row' + (on ? ' is-current' : '') + (r.score && !search.length ? ' is-suggested' : '') + '" data-link="' + escapeHtml(r.f.link).replace(/"/g, '&quot;') + '">' +
      '<span class="folder-link-name">' + escapeHtml(r.f.name) + '</span>' +
      '<span class="folder-link-sub">' + escapeHtml(r.f.customer) + ' · ' + r.f.year + (on ? ' · linked now' : '') + '</span></button>';
  }).join('');
}

function setFolder(link: string): void {
  const input = folderInput(pickingFor);
  if (!input) { closeModal('folderLinkModal'); return; }
  if (input.value !== link) {
    input.value = link;
    input.dispatchEvent(new Event('change', { bubbles: true })); // the job form saves on this
  }
  refreshFolderButtons();
  closeModal('folderLinkModal');
  showToast(link ? 'Job folder linked' : 'Job folder link removed', 'success');
}

export function openFolderPicker(place: string): void {
  if (!PLACES[place] || !folderInput(place)) return;
  pickingFor = place;
  const current = folderInput(place)!.value.trim();
  (document.getElementById('folderLinkSearch') as HTMLInputElement).value = '';
  (document.getElementById('folderLinkPaste') as HTMLInputElement).value = '';
  (document.getElementById('folderLinkRemoveBtn') as HTMLElement).style.display = current ? '' : 'none';
  const err = document.getElementById('folderLinkError') as HTMLElement;
  err.style.display = 'none';
  renderList();
  openModal('folderLinkModal');
  loadFolders().then(renderList).catch((e) => {
    folders = folders || [];
    renderList();
    const list = document.getElementById('folderLinkList');
    if (list) list.innerHTML = '<div class="folder-link-note">The folder list couldn\'t be loaded (' + escapeHtml(String(e && e.message || e)) + '). Paste the folder\'s Drive link below.</div>';
  });
}

export function initJobFolderButtons(): void {
  Object.keys(PLACES).forEach((place) => {
    const btn = document.getElementById(PLACES[place].link);
    if (btn) btn.addEventListener('click', (e) => { e.preventDefault(); openFolderPicker(place); });
  });
  const list = document.getElementById('folderLinkList');
  if (list) list.addEventListener('click', (e) => {
    const row = (e.target as HTMLElement).closest('.folder-link-row') as HTMLElement | null;
    if (row) setFolder(row.dataset.link || '');
  });
  const search = document.getElementById('folderLinkSearch');
  if (search) search.addEventListener('input', renderList);
  const useBtn = document.getElementById('folderLinkUseBtn');
  const paste = document.getElementById('folderLinkPaste') as HTMLInputElement | null;
  const usePasted = () => {
    const v = safeFolderLink(paste ? paste.value : '');
    const err = document.getElementById('folderLinkError') as HTMLElement;
    if (!v) { err.textContent = 'That isn\'t a web link. In Google Drive, right-click the folder, Share, Copy link, then paste it here.'; err.style.display = ''; return; }
    setFolder(v);
  };
  if (useBtn) useBtn.addEventListener('click', usePasted);
  if (paste) paste.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); usePasted(); } });
  const remove = document.getElementById('folderLinkRemoveBtn');
  if (remove) remove.addEventListener('click', () => setFolder(''));
  const cancel = document.getElementById('folderLinkCancelBtn');
  if (cancel) cancel.addEventListener('click', () => closeModal('folderLinkModal'));
}

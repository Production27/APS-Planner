// Custom fields: which ones a job has, how each is drawn (in the card window,
// board-card-form.ts, and the job window, job-form.ts), and the window that edits
// their lists of choices.
import type { CustomFieldDef } from '../core/types';
import { escapeHtml } from '../utils/html';
import { closeModal, msDropdownLabelText, openModal } from '../utils/ui';
import { getLeadRoster, whenUserRosterLoads } from '../app/user-roster';
import { saveFieldOptions } from '../app/project';
import { redrawCardFields } from './board-card-form';
import { redrawJobFormFields } from './job-form';

// job.customFields is the store; this defines what fields exist, in what
// order, and how each renders. Read by src/views/job-form.ts too.
export const CUSTOM_FIELD_DEFS: CustomFieldDef[] = [
  // Real-account single-select, same source as Members (cachedUserRoster)
  // just one value instead of an array — see renderCustomFieldsGrid()'s
  // 'user-select' branch. Existing free-text values (from before this
  // change) don't match an account; they show as typed (getLeadRoster()).
  { key: 'pm', label: 'Project Manager', type: 'user-select' },
  { key: 'foreman', label: 'Project Lead/Foreman', type: 'user-select' },
  { key: 'customer', label: 'Customer', type: 'select' },
  { key: 'poNumber', label: 'Job / P.O. Number', type: 'text' },
  { key: 'location', label: 'Location', type: 'text' },
  { key: 'jobType', label: 'Job Type', type: 'select' },
  // The APS job system (Karl 2026-12-09): Claude fills these when a job is bid / sells
  // (connector tool update_job); kept here so saving the job form keeps them.
  { key: 'jobFolder', label: 'Job Folder', type: 'link', linkText: 'Open job folder' },
  { key: 'bidHours', label: 'Bid Hours (Design / Cut / Panel)', type: 'text' },
  // Hours really worked, from the QuickBooks Time export (aps-hub tools/real_hours.py; Claude writes it).
  { key: 'realHours', label: 'Real Hours (Design / Cut / Panel)', type: 'text' },
  { key: 'timeframe', label: 'Timeframe', type: 'select' },
  { key: 'incentivePeriod', label: 'Incentive Period', type: 'select' },
  // Unlike every field above (one value each), a job can have any number of
  // Members — rendered as a checkbox list instead of a dropdown, and stored
  // as an array (see renderCustomFieldsGrid()).
  // Its option pool (the roster of people who CAN be added) is still
  // managed the same way as a 'select' field's dropdown choices — see
  // renderManageFieldsBody()'s type filter.
  { key: 'members', label: 'Members', type: 'multiselect' },
];

// pm/foreman/members render in their own "Team" section instead of
// Custom Fields (see renderTeamFieldsGrid()/renderJobTeamFieldsGrid()) —
// still defined in CUSTOM_FIELD_DEFS above and stored under the same
// card.customFields keys, just filtered into a different grid at render
// time. Nothing about storage/collection/visibility logic changes. Read
// by src/views/job-form.ts too.
export const TEAM_FIELD_KEYS = ['pm', 'foreman', 'members'];

// One shared per-field renderer for both grids (Team + Custom Fields) and
// both surfaces (card modal in board-card-form.ts + Job Manager's own renderJobCustomFieldsGrid()/
// renderJobTeamFieldsGrid() in
// src/views/job-form.ts, which mirror board-card-form.ts's own two, reading/
// writing the same card.customFields).
// `onNeedsRoster` is called when the team list the user-select/multiselect
// branches need has loaded; each caller passes its own "draw me again"
// closure, which starts from the stored values, never from what is on screen.
export function renderFieldDefHtml(def: CustomFieldDef, val: unknown, onNeedsRoster: () => void, idPrefix: string): string {
  const rosterKey = idPrefix + 'Fields' + (TEAM_FIELD_KEYS.indexOf(def.key) !== -1 ? 'Team' : '');
  if (def.type === 'select') {
    let opts = fieldOptions[def.key] || [];
    // A stored value since removed from the choice list stays selected.
    if (typeof val === 'string' && val && opts.indexOf(val) === -1) opts = opts.concat([val]);
    const optionsHtml = '<option value="">Select...</option>' + opts.map((o) =>
      '<option value="' + escapeHtml(o) + '"' + (o === val ? ' selected' : '') + '>' + escapeHtml(o) + '</option>'
    ).join('');
    return '<div class="cf-field"><label>' + escapeHtml(def.label) + '</label><select data-field="' + def.key + '" data-min-tier="editor" aria-label="' + escapeHtml(def.label) + '">' + optionsHtml + '</select></div>';
  }
  if (def.type === 'user-select') {
    // Real-account single-select (PM/Foreman) — same roster source as
    // Members' multiselect just below, but narrowed to Lead-classified
    // accounts only via getLeadRoster() (see Manage Users' Classification
    // field).
    if (!cachedUserRoster) {
      whenUserRosterLoads(rosterKey, onNeedsRoster);
      return '<div class="cf-field"><label>' + escapeHtml(def.label) + '</label><select disabled aria-label="' + escapeHtml(def.label) + '"><option>Loading…</option></select></div>';
    }
    const optionsHtml = '<option value="">Select...</option>' + getLeadRoster(val as string).map(function (u) {
      return '<option value="' + escapeHtml(u.username) + '"' + (u.username === val ? ' selected' : '') + '>' + escapeHtml(u.displayName) + '</option>';
    }).join('');
    return '<div class="cf-field"><label>' + escapeHtml(def.label) + '</label><select data-field="' + def.key + '" data-min-tier="editor" aria-label="' + escapeHtml(def.label) + '">' + optionsHtml + '</select></div>';
  }
  if (def.type === 'multiselect') {
    // Backed by the REAL account roster (same one the "Visible to"
    // checklist-stage picker uses — see src/app/user-roster.ts), not a
    // free-text fieldOptions pool like a 'select' field — a Member has to
    // be a real, matchable account for isJobVisibleToMe() to work.
    // Checkbox value = username (what gets stored/matched), label =
    // displayName. Lazy-loaded once per session; re-renders this same grid
    // once it resolves. Collapsed behind a toggle button + Select
    // All/Unselect All instead of listing every account inline —
    // dropdownId needs to be unique per grid (card modal's teamFieldsGrid
    // vs Job Manager's jmTeamFieldsGrid can both be in the DOM/rendered
    // independently), hence idPrefix.
    const selected = Array.isArray(val) ? (val as string[]) : [];
    if (!cachedUserRoster) {
      whenUserRosterLoads(rosterKey, onNeedsRoster);
      return '<div class="cf-field cf-field-wide"><label>' + escapeHtml(def.label) + '</label><div class="cf-multiselect-loading">Loading team roster…</div></div>';
    }
    const dropdownId = (idPrefix || '') + 'MsDropdown_' + def.key;
    const optionsId = dropdownId + '_options';
    // Someone picked earlier whose account is gone still counts, so show them.
    const people = cachedUserRoster.map((u) => ({ username: u.username, displayName: u.displayName }));
    selected.forEach((who) => { if (!people.some((u) => u.username === who)) people.push({ username: who, displayName: who }); });
    const optionsHtml = people.length
      ? people.map((u) => '<label class="cf-multiselect-option"><input type="checkbox" data-field="' + def.key + '" value="' + escapeHtml(u.username) + '" data-min-tier="editor"' + (selected.indexOf(u.username) !== -1 ? ' checked' : '') + '> ' + escapeHtml(u.displayName) + '</label>').join('')
      : '<span class="cf-multiselect-empty">No team accounts yet</span>';
    return '<div class="cf-field cf-field-wide"><label>' + escapeHtml(def.label) + '</label>' +
      '<div class="ms-dropdown" id="' + dropdownId + '">' +
        '<button type="button" class="ms-dropdown-toggle" aria-label="' + escapeHtml(def.label) + ': ' + escapeHtml(msDropdownLabelText(selected.length)) + '" onclick="toggleMsDropdown(\'' + dropdownId + '\')"><span>' + msDropdownLabelText(selected.length) + '</span><span class="ms-dropdown-arrow">▾</span></button>' +
        '<div class="ms-dropdown-panel">' +
          (people.length ? '<div class="ms-dropdown-actions"><button type="button" data-min-tier="editor" onclick="msSetAll(\'' + optionsId + '\', true)">Select All</button><button type="button" data-min-tier="editor" onclick="msSetAll(\'' + optionsId + '\', false)">Unselect All</button></div>' : '') +
          '<div class="cf-multiselect" id="' + optionsId + '">' + optionsHtml + '</div>' +
        '</div>' +
      '</div>' +
    '</div>';
  }
  if (def.type === 'link') {
    // Karl 2026-12-09: the job folder isn't a custom field on screen any more: a folder button opens it and
    // a link button sets it, both next to Duplicate (job-folder.ts). The value rides along in this hidden
    // input so saving the job or card keeps it.
    const v = typeof val === 'string' ? val.trim() : '';
    return '<input type="hidden" data-field="' + def.key + '" value="' + escapeHtml(v) + '">';
  }
  return '<div class="cf-field"><label>' + escapeHtml(def.label) + '</label><input type="text" data-field="' + def.key + '" data-min-tier="editor" aria-label="' + escapeHtml(def.label) + '" value="' + escapeHtml(val as string) + '" placeholder="Add ' + escapeHtml(def.label) + '..."></div>';
}

let fieldOptionsWhenOpened: string | null = null;

export function openManageFields(): void {
  fieldOptionsWhenOpened = JSON.stringify(fieldOptions);
  renderManageFieldsBody();
  openModal('manageFieldsModal');
}

export function closeManageFields(): void {
  closeModal('manageFieldsModal', function () {
    // Only when a choice was added or removed: this sends the whole list.
    if (JSON.stringify(fieldOptions) !== fieldOptionsWhenOpened) saveFieldOptions();
    fieldOptionsWhenOpened = null;
    // Both the card modal and Job Manager can have this open behind it —
    // refresh whichever grid(s) actually exist right now, so a newly
    // added/removed option (Job Type, Timeframe, etc.) shows up in an open
    // field's dropdown immediately instead of only after reopening.
    redrawCardFields();
    redrawJobFormFields();
  });
}

function renderManageFieldsBody(): void {
  const container = document.getElementById('manageFieldsBody')!;
  // 'multiselect' (Members) is deliberately excluded — it's backed by the
  // real account roster (see renderCustomFieldsGrid()), not a free-text
  // fieldOptions pool, so there's nothing here to add/remove; who's
  // addable is managed via Manage Users instead.
  const selectDefs = CUSTOM_FIELD_DEFS.filter((d) => d.type === 'select');
  const groups = selectDefs.map((def) => buildManageFieldGroup(def.key, def.label));
  container.innerHTML = groups.join('');
  // The option's text rides in a data attribute rather than inside an inline
  // onclick, where a quote in it (6" wall) broke the button.
  container.onclick = function (e) {
    const btn = (e.target as HTMLElement).closest('.manage-field-remove') as HTMLElement | null;
    if (btn) removeFieldOption(btn.dataset.fieldKey!, btn.dataset.option!);
  };
}

function buildManageFieldGroup(key: string, label: string): string {
  const opts = fieldOptions[key] || [];
  const chips = opts.map((o) => '<span class="manage-field-chip">' + escapeHtml(o) +
    '<button type="button" class="manage-field-remove" data-field-key="' + escapeHtml(key) + '" data-option="' + escapeHtml(o) + '" aria-label="Remove ' + escapeHtml(o) + '">×</button></span>').join('');
  return '<div class="manage-field-group">' +
    '<h5>' + escapeHtml(label) + '</h5>' +
    '<div class="manage-field-chips">' + (chips || '<span style="font-size: var(--t-xs);color:var(--text-light);">No options yet</span>') + '</div>' +
    '<div class="manage-field-add-row">' +
    '<input type="text" id="mf_new_' + key + '" placeholder="Add option..." onkeydown="if(event.key===\'Enter\'){event.preventDefault();addFieldOption(\'' + key + '\');}">' +
    '<button class="btn btn-secondary" onclick="addFieldOption(\'' + key + '\')">Add</button>' +
    '</div></div>';
}

export function addFieldOption(key: string): void {
  const input = document.getElementById('mf_new_' + key) as HTMLInputElement;
  const val = input.value.trim();
  if (!val) return;
  if (!fieldOptions[key]) fieldOptions[key] = [];
  if (!fieldOptions[key].includes(val)) fieldOptions[key].push(val);
  input.value = '';
  renderManageFieldsBody();
}

export function removeFieldOption(key: string, val: string): void {
  fieldOptions[key] = (fieldOptions[key] || []).filter((o) => o !== val);
  renderManageFieldsBody();
}

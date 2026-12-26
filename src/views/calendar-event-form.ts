// The window for adding, changing and deleting a calendar event.
import type { CalendarEvent } from '../core/types';
import { genId } from '../utils/id';
import { escapeHtml } from '../utils/html';
import { openModal, closeModal, msDropdownLabelText, showToast } from '../utils/ui';
import { hasMinTier } from '../auth/permissions';
import { getStoredUsername } from '../auth/session';
import { newFieldEdits, applyFieldEdits } from '../utils/autosave';
import { whenUserRosterLoads } from '../app/user-roster';
import { saveCalendarEvents } from '../app/project';
import { COLOR_PRESETS } from '../core/constants';
import { logActivity, deleteCalendarEventFromShared } from '../sync/outbound';
import { isCalendarEventVisibleToMe } from './calendar-events';
import { renderCalendar } from './calendar';

// The event the add/edit window shows (null = a new one).
let editingCalendarEventId: string | null = null;

// ===== CALENDAR EVENT MODAL =====

// timeStr is optional — openDayView() opens the "add" form for an empty
// day without a specific time slot, unlike the week/day hourly grid's own
// click handler (renderWeekHourGrid()), which always has one.
export function openAddCalendarEvent(dateStr: string, timeStr?: string): void {
  editingCalendarEventId = null;
  document.getElementById('calendarEventModalTitle')!.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" style="vertical-align:-3px;margin-right:3px" xmlns="http://www.w3.org/2000/svg"><rect x="3" y="5" width="18" height="16" rx="2" fill="#fff" stroke="#7e57c2" stroke-width="1.5"/><rect x="3" y="5" width="18" height="4" rx="2" fill="#7e57c2"/><rect x="6" y="13" width="3" height="3" fill="#7e57c2"/><rect x="10.5" y="13" width="3" height="3" fill="#7e57c2"/><rect x="15" y="13" width="3" height="3" fill="#7e57c2"/></svg> New Event';
  (document.getElementById('ceDeleteBtn') as HTMLElement).style.display = 'none';
  (document.getElementById('ce_title') as HTMLInputElement).value = '';
  (document.getElementById('ce_title_hint') as HTMLElement).style.display = 'none';
  (document.getElementById('ce_date') as HTMLInputElement).value = dateStr || '';
  (document.getElementById('ce_time') as HTMLInputElement).value = timeStr || '';
  (document.getElementById('ce_duration') as HTMLInputElement).value = '1';
  (document.getElementById('ce_repeat') as HTMLSelectElement).value = 'none';
  (document.getElementById('ce_repeat_until') as HTMLInputElement).value = '';
  (document.getElementById('ce_color') as HTMLInputElement).value = '#7e57c2';
  updateCalendarEventColorSwatch();
  document.querySelectorAll('#ceColorPresets .color-preset').forEach((p) => p.classList.remove('selected'));
  toggleCalendarEventColorPanel(false);
  toggleRepeatUntilField();
  (document.getElementById('ce_visibility') as HTMLSelectElement).value = 'all';
  toggleCalendarEventVisibilityFields([]);
  openModal('calendarEventModal');
  setTimeout(function () { document.getElementById('ce_title')!.focus(); }, 50);
}

// sourceDate is accepted but unused for now — editing via the modal always
// edits the series definition (evt.start/duration/etc.), not one occurrence.
// Dragging an occurrence on the calendar (not this modal) is how you create
// a per-occurrence exception — see handleCalBarMouseUp.
export function openEditCalendarEvent(eventId: string, sourceDate?: string): void {
  const evt = calendarEvents.find((e) => e.id === eventId);
  if (!evt) return;
  // Defense-in-depth matching flattenCalendarEventsForRange()'s own filter
  // — closes the gap for any entry point that resolves straight to an
  // eventId without going through a rendered (and thus already-filtered)
  // calendar bar. See isJobVisibleToMe()/editJob()'s identical guard.
  if (!isCalendarEventVisibleToMe(evt)) return;
  editingCalendarEventId = eventId;
  document.getElementById('calendarEventModalTitle')!.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" style="vertical-align:-3px;margin-right:3px" xmlns="http://www.w3.org/2000/svg"><path d="M4 20l1-4.5L15.5 5 19 8.5 8.5 19 4 20z" fill="#f0ad4e"/><path d="M15.5 5L19 8.5" stroke="#fff" stroke-width="1"/></svg> Edit Event';
  (document.getElementById('ceDeleteBtn') as HTMLElement).style.display = 'inline-flex';
  (document.getElementById('ce_title') as HTMLInputElement).value = evt.title;
  (document.getElementById('ce_title_hint') as HTMLElement).style.display = 'none';
  (document.getElementById('ce_date') as HTMLInputElement).value = evt.start;
  (document.getElementById('ce_time') as HTMLInputElement).value = evt.time || '';
  (document.getElementById('ce_duration') as HTMLInputElement).value = String(evt.duration || 1);
  (document.getElementById('ce_repeat') as HTMLSelectElement).value = evt.repeat || 'none';
  (document.getElementById('ce_repeat_until') as HTMLInputElement).value = evt.repeatUntil || '';
  (document.getElementById('ce_color') as HTMLInputElement).value = evt.color || '#7e57c2';
  updateCalendarEventColorSwatch();
  document.querySelectorAll('#ceColorPresets .color-preset').forEach((p) => {
    (p as HTMLElement).classList.toggle('selected', (p as HTMLElement).dataset.color === evt.color);
  });
  toggleCalendarEventColorPanel(false);
  toggleRepeatUntilField();
  (document.getElementById('ce_visibility') as HTMLSelectElement).value = evt.visibility || 'all';
  toggleCalendarEventVisibilityFields(evt.visibleMembers || []);
  calendarEventOpened = Object.assign(readCalendarEventForm(), { members: (evt.visibleMembers || []).slice() });
  openModal('calendarEventModal');
}

function readCalendarEventForm() {
  const value = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
  return {
    title: value('ce_title').trim(), start: value('ce_date'), time: value('ce_time'), duration: Math.max(1, parseInt(value('ce_duration'), 10) || 1),
    repeat: value('ce_repeat'), repeatUntil: value('ce_repeat_until'), color: value('ce_color'), visibility: value('ce_visibility'),
  };
}

// How the window looked when it opened. Saving writes only what was changed
// in it, onto the event as it is by then: a teammate may have moved it.
let calendarEventOpened: (ReturnType<typeof readCalendarEventForm> & { members: string[] }) | null = null;

// Puts the window's changes on the event. False if there are none.
function applyCalendarEventEdits(evt: CalendarEvent, form: ReturnType<typeof readCalendarEventForm>): boolean {
  const was = calendarEventOpened;
  if (!was) return false;
  const target = evt as any;
  let changed = false;
  const set = (key: string, value: unknown) => { target[key] = value; changed = true; };
  // A date, time and length only mean something together.
  if (form.start !== was.start || form.time !== was.time || form.duration !== was.duration) {
    set('start', form.start); set('time', form.time); set('duration', form.duration);
  }
  if (form.title !== was.title) set('title', form.title);
  if (form.repeat !== was.repeat) set('repeat', form.repeat);
  if (form.repeatUntil !== was.repeatUntil) set('repeatUntil', form.repeatUntil || null);
  if (form.color !== was.color) set('color', form.color);
  if (form.visibility !== was.visibility) set('visibility', form.visibility);
  if (form.visibility !== 'members') {
    if (form.visibility !== was.visibility) set('visibleMembers', []);
  } else {
    // Only names that were ticked or unticked; the list may not have loaded.
    const edits = newFieldEdits();
    edits.ticks.visibleMembers = {};
    document.querySelectorAll('#ce_visibility_members_list input').forEach((el) => {
      const box = el as HTMLInputElement;
      if (box.checked !== (was.members.indexOf(box.value) !== -1)) edits.ticks.visibleMembers[box.value] = box.checked;
    });
    const next = applyFieldEdits({ visibleMembers: target.visibleMembers || [] }, edits);
    if (Object.keys(edits.ticks.visibleMembers).length && JSON.stringify(next.visibleMembers) !== JSON.stringify(target.visibleMembers || [])) set('visibleMembers', next.visibleMembers);
  }
  return changed;
}

export function closeCalendarEventModal(): void {
  closeModal('calendarEventModal', function () {
    editingCalendarEventId = null;
    });
}

export function toggleRepeatUntilField(): void {
  const repeat = (document.getElementById('ce_repeat') as HTMLSelectElement).value;
  (document.getElementById('ce_repeat_until_group') as HTMLElement).style.display = (repeat === 'none') ? 'none' : 'block';
}

// Shows/rebuilds the Members checkbox list (see the Members custom field's
// identical cf-multiselect pattern, collapsed the same way behind
// toggleMsDropdown()/msSetAll()) only when Visibility is set to 'members'
// — same lazy-roster-load-then-rerender idiom as renderCustomFieldsGrid().
// `preSelected` carries the event's own evt.visibleMembers forward across
// a re-render (e.g. once the roster finishes loading) so an in-progress
// selection isn't lost.
export function toggleCalendarEventVisibilityFields(preSelected: string[] | null): void {
  const visibility = (document.getElementById('ce_visibility') as HTMLSelectElement).value;
  const group = document.getElementById('ce_visibility_members_group') as HTMLElement;
  group.style.display = (visibility === 'members') ? 'block' : 'none';
  if (visibility !== 'members') return;
  const list = document.getElementById('ce_visibility_members_list')!;
  const actions = document.getElementById('ce_visibility_members_actions') as HTMLElement | null;
  const dropdownLabel = document.querySelector('#ceVisibilityMsDropdown .ms-dropdown-toggle span:first-child');
  const selected = preSelected || collectCalendarEventVisibilityMembers();
  if (!cachedUserRoster) {
    list.innerHTML = '<span class="cf-multiselect-loading">Loading team roster…</span>';
    whenUserRosterLoads('calendarEvent', function () { toggleCalendarEventVisibilityFields(selected); });
    return;
  }
  list.innerHTML = cachedUserRoster.length
    ? cachedUserRoster.map((u) => {
        return '<label class="cf-multiselect-option"><input type="checkbox" value="' + escapeHtml(u.username) + '"' + (selected.indexOf(u.username) !== -1 ? ' checked' : '') + '> ' + escapeHtml(u.displayName) + '</label>';
      }).join('')
    : '<span class="cf-multiselect-empty">No team accounts yet</span>';
  if (actions) actions.style.display = cachedUserRoster.length ? 'flex' : 'none';
  if (dropdownLabel) dropdownLabel.textContent = msDropdownLabelText(selected.length);
}

function collectCalendarEventVisibilityMembers(): string[] {
  return Array.from(document.querySelectorAll('#ce_visibility_members_list input:checked')).map((el) => (el as HTMLInputElement).value);
}

export function toggleCalendarEventColorPanel(forceOpen: boolean | null): void {
  const panel = document.getElementById('ceColorPickerPanel')!;
  const arrow = document.getElementById('ceColorToggleArrow')!;
  const open = forceOpen != null ? forceOpen : !panel.classList.contains('open');
  panel.classList.toggle('open', open);
  arrow.classList.toggle('open', open);
}

export function updateCalendarEventColorSwatch(): void {
  (document.getElementById('ceColorToggleSwatch') as HTMLElement).style.background = (document.getElementById('ce_color') as HTMLInputElement).value;
}

export function buildCalendarEventColorPresets(): void {
  const container = document.getElementById('ceColorPresets')!;
  container.innerHTML = '';
  COLOR_PRESETS.forEach((c) => {
    const div = document.createElement('div');
    div.className = 'color-preset';
    div.style.background = c;
    div.dataset.color = c;
    div.onclick = function () {
      (document.getElementById('ce_color') as HTMLInputElement).value = c;
      container.querySelectorAll('.color-preset').forEach((p) => p.classList.remove('selected'));
      div.classList.add('selected');
      updateCalendarEventColorSwatch();
    };
    container.appendChild(div);
  });
}

// The activity line for a change to an event. One that not everyone may see is
// never named: the line goes out before the change itself does.
export function logEvent(did: string, evt: CalendarEvent): void {
  if (evt.visibility !== 'private' && evt.visibility !== 'members') logActivity(did + ' calendar event "' + evt.title + '"', String(evt.id));
  else logActivity(did + ' a personal calendar event');
}

// An event went away because it isn't shared with this person any more. True if
// it was open in the event window, which is closed.
export function closeLostCalendarEvent(eventId: string): boolean {
  if (String(editingCalendarEventId) !== eventId) return false;
  closeCalendarEventModal();
  return true;
}

export function saveCalendarEventFromModal(): void {
  const form = readCalendarEventForm();
  const title = form.title;
  if (!title) {
    (document.getElementById('ce_title_hint') as HTMLElement).style.display = 'block';
    return;
  }
  if (!form.start) { showToast('Date is required', 'error'); return; }

  if (editingCalendarEventId) {
    const evt = calendarEvents.find((e) => e.id === editingCalendarEventId);
    if (!evt) return;
    if (applyCalendarEventEdits(evt, form)) {
      // Backfill only — an event created before this feature (or by someone
      // else) keeps whoever actually made it; never overwritten by a later
      // editor just saving other changes.
      if (!evt.createdBy) evt.createdBy = getStoredUsername();
      logEvent('updated', evt);
    }
  } else {
    const evt: CalendarEvent = {
      id: genId(), title: title, start: form.start, time: form.time, duration: form.duration,
      repeat: form.repeat, repeatUntil: form.repeatUntil || null, color: form.color, exceptions: {},
      visibility: form.visibility, visibleMembers: form.visibility === 'members' ? collectCalendarEventVisibilityMembers() : [], createdBy: getStoredUsername(),
    };
    calendarEvents.push(evt);
    logEvent('added', evt);
  }
  saveCalendarEvents();
  // Re-renders whichever mode is currently active (month/week/day) — if
  // this modal was opened from inside the day view (see openDayView()),
  // that's calendarViewMode 'day', so the just-added/edited event shows
  // up there immediately once this modal closes.
  renderCalendar();
  showToast('Event saved', 'success');
  closeCalendarEventModal();
}

export function deleteCalendarEventFromModal(): void {
  // Defense-in-depth, matching deleteCardFromModal()'s same pattern — its
  // trigger button is already data-min-tier gated, but delete is
  // irreversible enough to warrant a second check here.
  if (!hasMinTier('editor')) return;
  if (!editingCalendarEventId) return;
  const evt = calendarEvents.find((e) => e.id === editingCalendarEventId);
  if (!evt) { closeCalendarEventModal(); return; }   // gone already: nothing to delete
  logEvent('deleted', evt);
  const eventId = editingCalendarEventId;
  calendarEvents = calendarEvents.filter((e) => e.id !== editingCalendarEventId);
  saveCalendarEvents();
  deleteCalendarEventFromShared(activeProjectId, eventId);
  renderCalendar();
  showToast('Event deleted', 'info');
  closeCalendarEventModal();
}

// A small generic debounce controller, shared by both the Job form's
// and the Card modal's autosave (each still has its own instance/state;
// this is just the factory). Pure, no DOM or app-state dependency.

export interface AutosaveController {
  schedule: () => void;
  flush: () => void;
  cancel: () => void;
}

export function createAutosaveController(saveFn: () => void, delayMs: number): AutosaveController {
  let timer: ReturnType<typeof setTimeout> | null = null;
  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(function () { timer = null; saveFn(); }, delayMs);
  }
  // Saves now if a save is waiting, and does nothing if not. It used to save
  // either way, so just closing a form wrote everything on it back.
  function flush() {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    saveFn();
  }
  function cancel() {
    if (timer) { clearTimeout(timer); timer = null; }
  }
  return { schedule: schedule, flush: flush, cancel: cancel };
}

// ===== What the user changed in a set of custom fields =====
// Both forms save only what was actually touched, on top of whatever is
// stored at that moment, never "everything the form is showing": a field that
// wasn't drawn (team list still loading, an unknown key, a choice since
// removed from the list) or that a teammate changed meanwhile stays as it is.
export interface FieldEdits {
  values: Record<string, string>;
  // Members-style checkbox lists: who was ticked or unticked, per field.
  ticks: Record<string, Record<string, boolean>>;
}

export function newFieldEdits(): FieldEdits { return { values: {}, ticks: {} }; }

// Records the change behind an input/change event from a [data-field] control.
// Text boxes count on 'input' only: their 'change' comes later, on leaving the
// box, and by then the typed value may be saved already and newer data in.
export function noteFieldEdit(edits: FieldEdits, e: Event): boolean {
  const el = e.target as HTMLInputElement;
  const key = el.dataset && el.dataset.field;
  if (!key) return false;
  const isTextBox = el.tagName === 'INPUT' && el.type === 'text';
  if ((e.type === 'input') !== isTextBox) return false;
  if (el.type === 'checkbox') {
    if (!edits.ticks[key]) edits.ticks[key] = {};
    edits.ticks[key][el.value] = el.checked;
  } else {
    edits.values[key] = el.value.trim();
  }
  return true;
}

// The stored fields with the edits on top. Returns `stored` itself when the
// edits don't change anything, so the caller can tell there's nothing to save.
export function applyFieldEdits(stored: Record<string, unknown>, edits: FieldEdits): Record<string, unknown> {
  const out = Object.assign({}, stored);
  let changed = false;
  Object.keys(edits.values).forEach(function (key) {
    if ((stored[key] || '') === edits.values[key]) return;
    out[key] = edits.values[key];
    changed = true;
  });
  Object.keys(edits.ticks).forEach(function (key) {
    const list = Array.isArray(stored[key]) ? (stored[key] as string[]).slice() : [];
    Object.keys(edits.ticks[key]).forEach(function (who) {
      const at = list.indexOf(who);
      if (edits.ticks[key][who] === (at !== -1)) return;
      if (at === -1) list.push(who); else list.splice(at, 1);
      changed = true;
    });
    out[key] = list;
  });
  return changed ? out : stored;
}

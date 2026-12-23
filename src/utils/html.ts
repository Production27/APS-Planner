// General-purpose HTML-escaping, used across the whole app. Pure, no DOM
// dependency. Both quote characters are escaped too, since the result goes
// into attribute values (value="…", title="…") as often as into text: a P.O.
// number like 12" wall used to end the attribute early and lose the rest.

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(str: string | null | undefined): string {
  return String(str || '').replace(/[&<>"']/g, function (c) { return HTML_ESCAPES[c]; });
}

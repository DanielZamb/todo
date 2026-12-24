const STOP_ROLES = new Set(["dialog", "alertdialog", "listbox", "menu"]);

/** Whether Escape belongs to an open control or a field, and must not close the window. */
export function isInteractiveEscapeTarget(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element))
    return false;
  if (target.closest("[data-open], input, textarea, select")) return true;
  for (let el: Element | null = target; el; el = el.parentElement) {
    const role = el.getAttribute("role");
    if (role && STOP_ROLES.has(role)) return true;
  }
  return false;
}

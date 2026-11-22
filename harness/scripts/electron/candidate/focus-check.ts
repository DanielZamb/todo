// What a journey asserts about keyboard focus: the element that has it, by role and accessible name, read from the page
// (journey-client.ts runs `activeElementExpression` in the owned renderer). A heading that took focus on open, the control
// that opened a view taking it back on Back, and Escape acting as Back are asserted this way, because a Driver `read`
// proves an element is there, not that focus is.
export type Focus = { readonly role: string; readonly name: string };

export const activeElementExpression = `(() => {
  const element = document.activeElement;
  if (!element || element === document.body) return { role: "none", name: "" };
  const implicit = { H1: "heading", H2: "heading", H3: "heading", BUTTON: "button", INPUT: "textbox", TEXTAREA: "textbox", A: "link" };
  const role = element.getAttribute("role") ?? implicit[element.tagName] ?? element.tagName.toLowerCase();
  const name = (element.getAttribute("aria-label") ?? element.textContent ?? "").replace(/\\s+/g, " ").trim();
  return { role, name };
})()`;

// Why the focus is not where the journey expected it, or undefined when it is.
export function focusMismatch(
  actual: Focus | undefined,
  expected: Focus,
): string | undefined {
  if (actual?.role === expected.role && actual.name === expected.name)
    return undefined;
  return `Focus is on ${actual ? `${actual.role} "${actual.name}"` : "nothing"}, expected ${expected.role} "${expected.name}"`;
}

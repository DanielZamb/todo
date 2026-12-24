import { afterEach, expect, it } from "@effect/vitest";
import { dialogContainer, leaveDialog } from "./series-recurrence.tsx";

const original = Object.getOwnPropertyDescriptor(globalThis, "document");
afterEach(() => {
  if (original) Object.defineProperty(globalThis, "document", original);
  else Reflect.deleteProperty(globalThis, "document");
});

// The Recurrence row sits inside the Task details, whose rules for lists,
// headings and sections hid the dialog's own in Compact. The dialog is mounted on
// the page instead, so no rule of the details reaches it.
it("mounts the Series dialog on the page's body, never inside the Task details", () => {
  const body = { tag: "body" };
  Object.defineProperty(globalThis, "document", {
    value: { body },
    configurable: true,
  });
  expect(dialogContainer()).toBe(body);
});

it("keeps the dialog in place for a server render, which has no page to mount on", () => {
  Reflect.deleteProperty(globalThis, "document");
  expect(dialogContainer()).toBeUndefined();
});

it("lets go of the focus inside the closing dialog, and of no other focus", () => {
  const blurred: string[] = [];
  const focused = (name: string, inside: boolean) =>
    ({
      closest: (selector: string) =>
        inside && selector === ".series-dialog" ? {} : null,
      blur: () => blurred.push(name),
    }) as unknown as Element;
  leaveDialog(focused("Save Series", true));
  leaveDialog(focused("Search tasks", false));
  leaveDialog(null);
  expect(blurred).toEqual(["Save Series"]);
});

import { expect, it } from "@effect/vitest";
import { titleKeyAction, titleText } from "./task-title-input.ts";

const key = (key: string, shiftKey = false, isComposing = false) => ({
  key,
  shiftKey,
  isComposing,
});

it("saves on Enter, as candidate 16's headline does", () => {
  expect(titleKeyAction(key("Enter"))).toBe("submit");
});

it("leaves Shift+Enter, other keys and a composing Enter to the field", () => {
  expect(titleKeyAction(key("Enter", true))).toBe("default");
  expect(titleKeyAction(key("a"))).toBe("default");
  expect(titleKeyAction(key("Enter", false, true))).toBe("default");
});

it("turns every line break into a space so the title stays one line", () => {
  expect(titleText("Prepare\nlaunch\nnotes")).toBe("Prepare launch notes");
  expect(titleText("Prepare launch notes")).toBe("Prepare launch notes");
});

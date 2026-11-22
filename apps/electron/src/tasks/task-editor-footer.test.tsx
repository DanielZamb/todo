import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { activateSave, EditorFooter } from "./task-editor-footer.tsx";

function press(canSave: boolean) {
  const calls: string[] = [];
  const native = {} as Event;
  activateSave(
    canSave,
    { preventDefault: () => calls.push("prevent"), nativeEvent: native },
    (event) => calls.push(event === native ? "save" : "other"),
  );
  return calls;
}

it("saves on a press when there is something to save", () => {
  expect(press(true)).toEqual(["prevent", "save"]);
});

it("refuses a press while there is nothing to save, without a native submit", () => {
  expect(press(false)).toEqual(["prevent"]);
});

it("keeps Save focusable while it refuses: aria-disabled, never disabled", () => {
  const html = renderToStaticMarkup(
    <EditorFooter
      state={{ kind: "saved", text: "Saved · Version 2" }}
      form="f"
      canSave={false}
      unavailable={false}
      label="Save changes"
      onSave={() => {}}
    />,
  );
  const save = html.match(/<button[^>]*>/)?.[0] ?? "";
  expect(save).toContain('aria-disabled="true"');
  expect(save).not.toMatch(/\sdisabled=/);
  expect(html.match(/<button/g)).toHaveLength(1);
});

it("draws Save at rest like candidate 16's secondary button and dims it only when unavailable", () => {
  const draw = (unavailable: boolean) =>
    renderToStaticMarkup(
      <EditorFooter
        state={{ kind: "saved", text: "Saved · Version 2" }}
        form="f"
        canSave={false}
        unavailable={unavailable}
        label="Save changes"
        onSave={() => {}}
      />,
    );
  expect(draw(false)).not.toContain("data-disabled");
  expect(draw(true)).toContain('data-disabled=""');
});

const dirty = { kind: "dirty", text: "Unsaved changes · ⌘S" } as const;
const draw = (held: boolean, reasonId?: string) =>
  renderToStaticMarkup(
    <EditorFooter
      state={dirty}
      form="f"
      canSave
      unavailable={false}
      held={held}
      reasonId={reasonId}
      label="Save changes"
      onSave={() => {}}
    />,
  );

it("holds Save changes while a conflict stands: dimmed (data-held), aria-disabled, the note named as its reason, still the primary", () => {
  const save =
    draw(true, "task-conflict-reason").match(/<button[^>]*>/)?.[0] ?? "";
  expect(save).toContain('aria-disabled="true"');
  expect(save).toContain('data-held=""');
  expect(save).toContain('aria-describedby="task-conflict-reason"');
  expect(save).toContain('data-variant="solid"');
  expect(save).not.toMatch(/\sdisabled=/);
  // Without a conflict it is the live primary: nothing held, nothing refused.
  const live =
    draw(false, "task-conflict-reason").match(/<button[^>]*>/)?.[0] ?? "";
  expect(live).not.toContain("aria-disabled");
  expect(live).not.toContain("data-held");
  expect(live).not.toContain("aria-describedby");
  // With no note to point at (the Series dialog says the conflict), it is held and names nothing.
  expect(draw(true)).not.toContain("aria-describedby");
  expect(draw(true)).toContain('data-held=""');
});

it("still opens the review on a press while it is held: the press is not refused", () => {
  expect(press(true)).toEqual(["prevent", "save"]);
});

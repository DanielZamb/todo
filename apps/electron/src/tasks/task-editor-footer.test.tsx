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

it("points Save at the text that says why a conflict blocks it, and keeps it focusable", () => {
  const html = renderToStaticMarkup(
    <EditorFooter
      state={{ kind: "dirty", text: "Unsaved changes · ⌘S" }}
      form="f"
      canSave={false}
      unavailable={false}
      reason="task-conflict-reason"
      label="Save changes"
      onSave={() => {}}
    />,
  );
  const save = html.match(/<button[^>]*>/)?.[0] ?? "";
  expect(save).toContain('aria-describedby="task-conflict-reason"');
  expect(save).toContain('aria-disabled="true"');
  expect(save).not.toMatch(/\sdisabled=/);
});

it("draws a Save blocked by a conflict as the dirty primary, dimmed, and still focusable", () => {
  const draw = (blocked: boolean) =>
    renderToStaticMarkup(
      <EditorFooter
        state={{ kind: "dirty", text: "Unsaved changes · ⌘S" }}
        form="f"
        canSave={false}
        unavailable={false}
        blocked={blocked}
        reason="task-conflict-reason"
        label="Save changes"
        onSave={() => {}}
      />,
    );
  const save = draw(true).match(/<button[^>]*>/)?.[0] ?? "";
  expect(save).toContain('data-variant="solid"');
  expect(save).toContain('data-blocked=""');
  expect(save).toContain('aria-disabled="true"');
  expect(save).not.toMatch(/\sdisabled=/);
  // Not blocked: no dimming attribute, whatever else is unavailable.
  expect(draw(false)).not.toContain("data-blocked");
});

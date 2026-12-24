import { expect, it } from "@effect/vitest";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sectionHeading } from "./task-editor-fields.ts";
import { TaskEditorHeader } from "./task-editor-header.tsx";
import { fixtureTask } from "./task-fixture.ts";

const nothing = () => {};

function draw(over: Partial<ComponentProps<typeof TaskEditorHeader>> = {}) {
  return renderToStaticMarkup(
    <TaskEditorHeader
      task={fixtureTask()}
      compact
      busy={false}
      unknown={false}
      heading={null}
      sectionView={null}
      menuOpen={false}
      onMenuOpenChange={nothing}
      menu={{
        triggerDisabled: false,
        transitionsDisabled: false,
        canDiscard: false,
      }}
      actions={[]}
      onTransition={nothing}
      recurrenceMenu={undefined}
      copyFeedback={undefined}
      onCopyId={nothing}
      onDiscard={nothing}
      onLeaveField={nothing}
      onCloseBack={nothing}
      resolved={undefined}
      dirty={false}
      onDismissResolved={nothing}
      searchSlot={nothing}
      {...over}
    />,
  );
}

it("the Compact bar holds the Search field between Back and the menu; Wide and a drilled section have none (candidate 16)", () => {
  const compact = draw();
  const back = compact.indexOf('aria-label="Back to tasks"');
  const search = compact.indexOf('class="task-editor-search"');
  const menu = compact.indexOf('data-slot="menu-trigger"');
  expect(back).toBeGreaterThan(-1);
  expect(search).toBeGreaterThan(back);
  expect(menu).toBeGreaterThan(search);
  expect(draw({ compact: false })).not.toContain("task-editor-search");
  const heading = sectionHeading(true, "dependencies", "Prepare launch notes");
  expect(heading).not.toBeNull();
  expect(draw({ heading, sectionView: "dependencies" })).not.toContain(
    "task-editor-search",
  );
});

import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TaskConflict } from "./task-conflict.tsx";
import { fixtureTask } from "./task-fixture.ts";

const draw = (version: number) =>
  renderToStaticMarkup(
    <TaskConflict
      latest={fixtureTask({ version: version as never })}
      reviewRef={null}
      onReview={() => {}}
    />,
  );

it("says a newer Version was accepted and that the draft was not sent, and offers Review conflict", () => {
  const html = draw(9);
  expect(html).toContain('aria-label="Conflict"');
  expect(html).toContain('role="alert" id="task-conflict-reason"');
  expect(html).toContain(
    "Version 9 was accepted since you opened this Task. Your changes are kept and not sent. Review the conflict to choose what to keep.",
  );
  expect(html).toMatch(/<button[^>]*>Review conflict<\/button>/);
});

it("takes the Version from the data and is the only thing of the old flow left: no comparison, no Start from Version N, no reference", () => {
  const html = draw(41);
  expect(html).toContain("Version 41 was accepted");
  for (const gone of ["Start from Version", "<dl", "Your earlier changes"])
    expect(html).not.toContain(gone);
});

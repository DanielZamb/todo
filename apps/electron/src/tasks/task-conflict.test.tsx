import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TaskConflict } from "./task-conflict.tsx";
import { fixtureTask } from "./task-fixture.ts";

const latest = fixtureTask({
  version: 9 as never,
  title: "Changed elsewhere",
  priority: "P1",
});
const draw = (seen: boolean) =>
  renderToStaticMarkup(
    <TaskConflict
      latest={latest}
      reason="The Task Version is stale. Review the current Task before making another edit."
      seen={seen}
      headingRef={null}
      onReview={() => {}}
    />,
  );

it("says a newer Version was accepted and that the draft was not sent, and offers Review conflict", () => {
  const html = draw(false);
  expect(html).toContain('id="task-conflict-reason"');
  expect(html).toContain("The Task Version is stale.");
  expect(html).toContain(
    "Version 9 was accepted since you opened this Task. Your changes are kept and not sent. Review the conflict first.",
  );
  expect(html).toContain("Review conflict");
  expect(html).not.toContain("<dl>");
  expect(html).not.toContain("Changed elsewhere");
});

it("loads the latest accepted Task into the comparison once reviewed, with no choice and no resend", () => {
  const html = draw(true);
  expect(html).toContain("<dt>Title</dt><dd>Changed elsewhere</dd>");
  expect(html).toContain("<dt>Version</dt><dd>9</dd>");
  expect(html).toContain("<dt>Priority</dt><dd>P1</dd>");
  expect(html).not.toContain("Review conflict");
  // The only control left is the description's own reveal switch: no Save, no Resubmit,
  // no choice between Your change and Latest accepted.
  expect(html.match(/<button[^>]*>/g)).toHaveLength(1);
  expect(html).toContain('role="switch"');
  expect(html).not.toMatch(/Resubmit|Save|radio/);
});

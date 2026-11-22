import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { conflictFields } from "./conflict-guard.ts";
import { TaskConflict } from "./task-conflict.tsx";
import { draftValues } from "./task-editor-state.ts";
import { fixtureTask } from "./task-fixture.ts";

const opened = fixtureTask({ version: 8 as never });
const latest = fixtureTask({
  version: 9 as never,
  title: "Changed elsewhere",
  priority: "P1",
});
const fields = conflictFields(
  opened,
  { ...draftValues(opened), title: "Reviewed metrics" },
  latest,
);
const draw = (seen: boolean, rows = fields) =>
  renderToStaticMarkup(
    <TaskConflict
      latest={latest}
      fields={rows}
      seen={seen}
      headingRef={null}
      onReview={() => {}}
      onStart={() => {}}
    />,
  );

it("says a newer Version was accepted and that the draft was not sent, and offers Review conflict", () => {
  const html = draw(false);
  expect(html).toContain('id="task-conflict-reason"');
  expect(html).toContain(
    "Version 9 was accepted since you opened this Task. Your changes are kept and not sent. Review the conflict first.",
  );
  expect(html).toContain("Review conflict");
  expect(html).not.toContain("Start from Version");
  expect(html).not.toContain("<dl");
  expect(html).not.toContain("Changed elsewhere");
});

it("loads the latest accepted Task into the comparison once reviewed, with the next step named and the one action Start from Version N", () => {
  const html = draw(true);
  expect(html).toContain("<dt>Title</dt><dd>Changed elsewhere</dd>");
  expect(html).toContain("<dt>Version</dt><dd>9</dd>");
  expect(html).toContain("<dt>Priority</dt><dd>P1</dd>");
  expect(html).toContain(
    "Your changes are kept and not sent. Start from Version 9 to apply your changes again.",
  );
  expect(html).not.toContain("Review the conflict first");
  expect(html).not.toContain("Review conflict");
  expect(html).toContain(">Start from Version 9</button>");
  // Controls: Start from Version N and the description's own reveal switch. No Save, no
  // Resubmit, no choice between Your change and Latest accepted.
  expect(html.match(/<button[^>]*>/g)).toHaveLength(2);
  expect(html).toContain('role="switch"');
  expect(html).not.toMatch(/Resubmit|Save|radio/);
});

it("adds one plain-text row for each field the draft would write, against the latest accepted value", () => {
  const html = draw(true);
  const rows = html.match(/<dl class="conflict-rows"[\s\S]*?<\/dl>/)?.[0] ?? "";
  expect(rows).toContain('aria-label="Your changes"');
  expect(rows.match(/class="conflict-field"/g)).toHaveLength(1);
  expect(
    rows
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  ).toBe("Title Yours Reviewed metrics Version 9 Changed elsewhere");
  // The review waits for the review; with nothing the draft would write there is no list.
  expect(draw(false)).not.toContain("conflict-rows");
  expect(draw(true, [])).not.toContain("conflict-rows");
});

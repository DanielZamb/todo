import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { valuesOf } from "./conflict-merge.ts";
import {
  resolutionKind,
  resolvedShown,
  resolvedTail,
  resultRows,
} from "./conflict-view-model.ts";
import { ResolvedNotice } from "./task-conflict.tsx";
import { fixtureTask } from "./task-fixture.ts";

// The scene: the person retitled Version 3; another writer's Version 8 retitled it and raised the priority.
const started = fixtureTask({ version: 3 as never });
const context = {
  projects: [],
  tags: [],
  time: () => "a time",
  rule: (value: { rrule: string }) => value.rrule,
};
const sidesOf = (mine: object, theirs: object) => ({
  draft: valuesOf({ ...started, ...mine }),
  base: valuesOf(started),
  latest: valuesOf({ ...started, version: 8 as never, ...theirs }),
  context,
});

it("says both sets of changes when the result holds a change of each side", () => {
  const sides = sidesOf(
    { title: "Reviewed metrics" },
    { title: "Review the release metrics", priority: "P3" },
  );
  // The person keeps their title and the other writer's priority merged in.
  expect(resolutionKind(resultRows(sides, { title: "mine" }))).toBe("both");
  // The person also changed the energy, which nobody else touched: it stays, so both sides are in the result
  // even when the title went to the latest.
  const more = sidesOf(
    { title: "Reviewed metrics", energy: 2 },
    { title: "Review the release metrics" },
  );
  expect(resolutionKind(resultRows(more, { title: "latest" }))).toBe("both");
});

it("says the latest accepted values when everything the person changed lost to the other writer", () => {
  const sides = sidesOf(
    { title: "Reviewed metrics" },
    { title: "Review the release metrics", priority: "P3" },
  );
  expect(resolutionKind(resultRows(sides, { title: "latest" }))).toBe("latest");
});

it("says your changes when nothing of the other writer's is in the result", () => {
  const sides = sidesOf(
    { title: "Reviewed metrics" },
    { title: "Review the release metrics" },
  );
  expect(resolutionKind(resultRows(sides, { title: "mine" }))).toBe("yours");
});

it("says nothing about fields for a retried action, which carries none", () => {
  expect(resolutionKind([])).toBe("none");
});

it("words each case as the merge that happened, with the Version from the data", () => {
  expect(resolvedTail(4, "both")).toBe(
    "Saved as Version 4, with both sets of changes.",
  );
  expect(resolvedTail(9, "yours")).toBe(
    "Saved as Version 9, with your changes.",
  );
  expect(resolvedTail(12, "latest")).toBe(
    "Saved as Version 12, keeping the latest accepted values.",
  );
  expect(resolvedTail(5, "none")).toBe("Saved as Version 5.");
});

it("shows the confirmation until the person edits again", () => {
  expect(resolvedShown("both", false)).toBe(true);
  expect(resolvedShown("both", true)).toBe(false);
  expect(resolvedShown(undefined, false)).toBe(false);
  expect(resolvedShown("none", false)).toBe(true);
});

it("draws the confirmation as a status with Conflict resolved in bold, the sentence and Dismiss; an empty status when there is none", () => {
  const html = renderToStaticMarkup(
    <ResolvedNotice version={4} kind="both" onDismiss={() => {}} />,
  );
  expect(html).toContain('<div class="task-resolved-live" role="status">');
  expect(html).toContain(
    "<strong>Conflict resolved.</strong> Saved as Version 4, with both sets of changes.",
  );
  expect(html).toMatch(/<button[^>]*type="button"[^>]*>Dismiss<\/button>/);
  const empty = renderToStaticMarkup(
    <ResolvedNotice version={4} kind={undefined} onDismiss={() => {}} />,
  );
  expect(empty).toBe('<div class="task-resolved-live" role="status"></div>');
});

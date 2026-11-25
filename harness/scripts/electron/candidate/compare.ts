import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  blockedBlockerTitle,
  blockedDependentTitle,
  cancelledTitle,
  type Journey,
  journeys,
  seriesInitialDependencyTitle,
  seriesMonthlyDateTitle,
  seriesMonthlyPositionTitle,
  seriesPickDay,
  seriesStart,
  seriesStartDateTitle,
  weeklyRule,
} from "./journeys.ts";
import { type ArmProjection, compareProjections } from "./projection.ts";

// The literals a journey must leave in either build's Store (from the M5-4 Scenario http-m54-series-occurrences,
// which c15 and the rewrite share, and the M7-8 completion comparison). A difference between the two arms, or
// a deviation of either arm from these, fails the comparison.
const createdStep = ["TaskCreated none>1 committed"];
export function expectedProjection(
  journey: Journey,
): ArmProjection | undefined {
  const day = (offset: number) =>
    new Date(Date.UTC(2026, 11, 7 + offset)).toISOString().slice(0, 10);
  switch (journey) {
    case "series-create":
      return {
        tasks: {
          original: {
            title: "Parity create",
            status: "open",
            version: 1,
            occurrence: null,
            rrule: null,
          },
          created: {
            title: "Parity create",
            status: "open",
            version: 1,
            occurrence: seriesStart,
            rrule: "FREQ=DAILY",
          },
        },
        history: { original: createdStep, created: createdStep },
      };
    case "series-save":
      return {
        tasks: {
          saved: {
            title: "Parity save",
            status: "open",
            version: 3,
            occurrence: seriesStart,
            rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,FR",
          },
        },
        history: {
          saved: [
            "TaskCreated none>1 committed",
            "TaskEdited 1>2 committed",
            "TaskEdited 2>3 committed",
          ],
        },
      };
    case "series-skip":
      return {
        tasks: {
          skipped: {
            title: "Parity skip",
            status: "cancelled",
            version: 3,
            occurrence: seriesStart,
            rrule: weeklyRule,
          },
          successor: {
            title: "Parity skip",
            status: "open",
            version: 1,
            occurrence: day(2),
            rrule: weeklyRule,
          },
        },
        history: {
          skipped: [
            "TaskCreated none>1 committed",
            "TaskEdited 1>2 committed",
            "TaskCancelled 2>3 committed",
          ],
          successor: [],
        },
      };
    case "conflict":
      // The first pair (journey-084307): the person's title kept at Version 3, after another client's edit made
      // Version 2 and the stale Save at Version 1 was rejected; both builds file the rejection in History.
      return {
        tasks: {
          conflict: {
            title: "Prepare launch notes for the pilot group",
            status: "open",
            version: 3,
            occurrence: null,
            rrule: null,
          },
        },
        history: {
          conflict: [
            "TaskCreated none>1 committed",
            "TaskEdited 1>2 committed",
            "TaskEdited 2>3 committed",
            "TaskAttemptRejected 1>none rejected",
          ],
        },
      };
    case "conflict-series":
      // Rewrite only (the projection keys the Task by the journey's role, `conflict`, as the other conflict journey does): the dialog's Tuesday, another client's Sunday, both changed the rule, the person kept theirs.
      return {
        tasks: {
          conflict: {
            title: "Review the release metrics",
            status: "open",
            version: 4,
            occurrence: seriesStart,
            rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,FR",
          },
        },
        history: {
          conflict: [
            "TaskCreated none>1 committed",
            "TaskEdited 1>2 committed",
            "TaskEdited 2>3 committed",
            "TaskEdited 3>4 committed",
            "TaskAttemptRejected 2>none rejected",
          ],
        },
      };
    case "dependency":
      // The dialog added the checklist (Version 2) and the launch post (3), removed the checklist (4), and was refused the loop on
      // the launch post, which History files as a rejection. Only the launch post stays a Dependency of the Task. The rejection
      // is predicted from the contract (a dependency refusal is a TaskAttemptRejected at the dependent's Version) and is checked
      // by the first window.
      return {
        tasks: {
          dependent: {
            title: "Prepare launch notes",
            status: "open",
            version: 4,
            occurrence: null,
            rrule: null,
            depends_on: ["Publish the launch post"],
          },
          blocker: {
            title: "Write the release checklist",
            status: "open",
            version: 1,
            occurrence: null,
            rrule: null,
            depends_on: [],
          },
          other: {
            title: "Publish the launch post",
            status: "open",
            version: 1,
            occurrence: null,
            rrule: null,
            depends_on: [],
          },
        },
        history: {
          dependent: ["TaskCreated none>1 committed"],
          blocker: ["TaskCreated none>1 committed"],
          other: [
            "TaskCreated none>1 committed",
            "TaskAttemptRejected 1>none rejected",
          ],
        },
      };
    case "complete":
      return {
        tasks: {
          fixture: {
            title: "Inspect the scratch fixture",
            status: "open",
            version: 3,
            occurrence: null,
            rrule: null,
          },
        },
        history: {
          fixture: [
            "TaskCreated none>1 committed",
            "TaskCompleted 1>2 committed",
            "TaskReopened 2>3 committed",
          ],
        },
      };
    case "blocked-complete":
      return {
        tasks: {
          blocker: {
            title: blockedBlockerTitle,
            status: "done",
            version: 2,
            occurrence: null,
            rrule: null,
            depends_on: [],
          },
          dependent: {
            title: blockedDependentTitle,
            status: "done",
            version: 2,
            occurrence: null,
            rrule: null,
            depends_on: [blockedBlockerTitle],
          },
        },
        history: {
          blocker: [
            "TaskCreated none>1 committed",
            "TaskCompleted 1>2 committed",
          ],
          dependent: [
            "TaskCreated none>1 committed",
            "TaskCompleted 1>2 committed",
            "TaskAttemptRejected 1>none rejected",
          ],
        },
      };
    case "reopen-cancelled":
      return {
        tasks: {
          cancelled: {
            title: cancelledTitle,
            status: "open",
            version: 3,
            occurrence: null,
            rrule: null,
          },
        },
        history: {
          cancelled: [
            "TaskCreated none>1 committed",
            "TaskCancelled 1>2 committed",
            "TaskReopened 2>3 committed",
          ],
        },
      };
    case "series-monthly-date":
      return {
        tasks: {
          saved: {
            title: seriesMonthlyDateTitle,
            status: "open",
            version: 3,
            occurrence: seriesStart,
            rrule: "FREQ=MONTHLY;BYMONTHDAY=15",
          },
        },
        history: {
          saved: [
            "TaskCreated none>1 committed",
            "TaskEdited 1>2 committed",
            "TaskEdited 2>3 committed",
          ],
        },
      };
    case "series-monthly-position":
      return {
        tasks: {
          saved: {
            title: seriesMonthlyPositionTitle,
            status: "open",
            version: 3,
            occurrence: seriesStart,
            rrule: "FREQ=MONTHLY;BYDAY=2WE",
          },
        },
        history: {
          saved: [
            "TaskCreated none>1 committed",
            "TaskEdited 1>2 committed",
            "TaskEdited 2>3 committed",
          ],
        },
      };
    case "series-start-date":
      return {
        tasks: {
          saved: {
            title: seriesStartDateTitle,
            status: "open",
            version: 3,
            occurrence: seriesPickDay,
            rrule: weeklyRule,
          },
        },
        history: {
          saved: [
            "TaskCreated none>1 committed",
            "TaskEdited 1>2 committed",
            "TaskEdited 2>3 committed",
          ],
        },
      };
    case "series-initial-dependency":
      return {
        tasks: {
          original: {
            title: seriesInitialDependencyTitle,
            status: "open",
            version: 1,
            occurrence: null,
            rrule: null,
            depends_on: [],
          },
          created: {
            title: seriesInitialDependencyTitle,
            status: "open",
            version: 1,
            occurrence: seriesStart,
            rrule: "FREQ=DAILY",
            depends_on: [blockedBlockerTitle],
          },
          blocker: {
            title: blockedBlockerTitle,
            status: "open",
            version: 1,
            occurrence: null,
            rrule: null,
            depends_on: [],
          },
        },
        history: {
          original: createdStep,
          created: createdStep,
          blocker: createdStep,
        },
      };
    default:
      return undefined;
  }
}

export function compareArms(
  journey: Journey,
  candidate: ArmProjection,
  rewrite: ArmProjection,
) {
  const expected = expectedProjection(journey);
  const problems = compareProjections(candidate, rewrite);
  if (expected) {
    for (const [name, arm] of [
      ["candidate", candidate],
      ["rewrite", rewrite],
    ] as const)
      for (const difference of compareProjections(expected, arm))
        problems.push(`${name} against the literal: ${difference}`);
  }
  return problems;
}

if (import.meta.main) {
  const [journey, candidateFile, rewriteFile] = process.argv.slice(2);
  assert.ok(
    journeys.includes(journey as Journey),
    `Unknown journey ${journey}`,
  );
  assert.ok(
    candidateFile && rewriteFile,
    "Pass the journey and the two projection files",
  );
  const read = (file: string) =>
    JSON.parse(readFileSync(file, "utf8")) as ArmProjection;
  // `-` for the candidate: a journey with a rewrite arm only (the Series conflict), compared with its literal.
  const expected = expectedProjection(journey as Journey);
  const problems =
    candidateFile === "-"
      ? expected
        ? compareProjections(expected, read(rewriteFile))
        : ["a rewrite-only journey needs a literal projection"]
      : compareArms(journey as Journey, read(candidateFile), read(rewriteFile));
  console.log(
    JSON.stringify(
      { journey, matched: problems.length === 0, problems },
      null,
      2,
    ),
  );
  process.exitCode = problems.length === 0 ? 0 : 1;
}

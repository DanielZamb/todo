import assert from "node:assert/strict";
import { resolveSeedArgv } from "./cli-requests.ts";
import {
  blockedBlockerTitle,
  blockedDependentTitle,
  blockerTitle,
  dependentTitle,
  fenceAlphaTitle,
  fenceBetaTitle,
  fixtureTitle,
  type Journey,
  otherTitle,
  type Seed,
  searchSiblingTitle,
  seeds,
  seriesInitialDependencyTitle,
  sessionLabels,
} from "./journeys.ts";
import {
  type ArmProjection,
  ownSteps,
  projectTask,
  rejectedSteps,
} from "./projection.ts";

export type Json = Record<string, unknown>;
export type CliCall = (
  args: readonly string[],
  stdin?: string,
) => Promise<Json>;

export const taskOf = (reply: Json): Json => (reply.task ?? reply) as Json;

export const isRewriteOnlyJourney = (journey: Journey): boolean =>
  journey === "conflict-series" || journey === "series-initial-dependency";

export async function seedJourneyTasks(
  call: CliCall,
  journey: Journey,
): Promise<{
  readonly ids: Record<string, string>;
  readonly seedId: string;
}> {
  const ids: Record<string, string> = {};
  for (const seed of seeds(journey) as readonly Seed[]) {
    const argv = resolveSeedArgv(seed.argv, ids, seed.role);
    const reply = taskOf(await call(argv));
    assert.equal(typeof reply.id, "string");
    ids[seed.role] = reply.id as string;
  }
  const seedId = Object.values(ids).at(-1) as string;
  return { ids, seedId };
}

const addedTaskCount: Partial<Record<Journey, number>> = {
  "series-create": 1,
  "series-skip": 1,
  "series-initial-dependency": 1,
};

const journeysWithDependencies = new Set<Journey>([
  "dependency",
  "blocked-complete",
  "series-initial-dependency",
]);

export async function collectArmProjection({
  call,
  journey,
  versionKey,
  beforeCount,
  after,
  seedId,
}: {
  readonly call: CliCall;
  readonly journey: Journey;
  readonly versionKey: "row_version" | "version";
  readonly beforeCount: number;
  readonly after: readonly Json[];
  readonly seedId: string;
}): Promise<ArmProjection> {
  const history = async (id: string) =>
    ((await call(["history", id])) as Json).entries as Json[];
  const arm: {
    tasks: Record<string, ReturnType<typeof projectTask>>;
    history: Record<string, string[]>;
  } = { tasks: {}, history: {} };

  const record = async (role: string, task: Json) => {
    const shown = taskOf(await call(["show", String(task.id)]));
    const recurrence = (shown.recurrence ??
      (shown.series as Json | undefined)?.recurrence) as Json | undefined;
    arm.tasks[role] = projectTask(
      shown,
      versionKey,
      recurrence ? String(recurrence.rrule) : null,
      journeysWithDependencies.has(journey)
        ? ((shown.depends_on ?? []) as readonly string[]).map(
            (id) =>
              (after.find((each) => each.id === id)?.title as
                | string
                | undefined) ?? id,
          )
        : undefined,
    );
    const entries = await history(String(task.id));
    arm.history[role] = [
      ...ownSteps(entries, String(task.id)),
      ...rejectedSteps(entries, String(task.id)),
    ];
  };

  const added = addedTaskCount[journey] ?? 0;
  assert.equal(
    after.length,
    beforeCount + added,
    `${journey} must leave ${beforeCount + added} Tasks, not ${after.length}`,
  );
  const byTitle = (title: string) =>
    after.filter((task) => task.title === title);
  const byId = (id: string) => after.filter((task) => task.id === id);
  const only = <T>(found: readonly T[], what: string): T => {
    assert.equal(
      found.length,
      1,
      `Expected exactly one ${what}, found ${found.length}`,
    );
    return found[0] as T;
  };

  if (journey === "series-create") {
    const same = byTitle("Parity create");
    assert.equal(
      same.length,
      2,
      "Expected the Task and the one Create Series made",
    );
    await record(
      "original",
      only(
        same.filter((task) => !task.occurrence),
        "Task outside the Series",
      ),
    );
    await record(
      "created",
      only(
        same.filter((task) => task.occurrence),
        "Task in the Series",
      ),
    );
  } else if (journey === "series-initial-dependency") {
    const same = byTitle(seriesInitialDependencyTitle);
    assert.equal(
      same.length,
      2,
      "Expected the Task and the one Create Series made",
    );
    await record(
      "original",
      only(
        same.filter((task) => !task.occurrence),
        "Task outside the Series",
      ),
    );
    await record(
      "created",
      only(
        same.filter((task) => task.occurrence),
        "Task in the Series",
      ),
    );
    await record(
      "blocker",
      only(byTitle(blockedBlockerTitle), `Task titled ${blockedBlockerTitle}`),
    );
  } else if (
    journey === "series-save" ||
    journey === "series-monthly-date" ||
    journey === "series-monthly-position" ||
    journey === "series-start-date"
  ) {
    const title = sessionLabels.title(journey);
    await record("saved", only(byTitle(title), `Task titled ${title}`));
  } else if (journey === "dependency") {
    for (const [role, title] of [
      ["dependent", dependentTitle],
      ["blocker", blockerTitle],
      ["other", otherTitle],
    ] as const)
      await record(role, only(byTitle(title), `Task titled ${title}`));
  } else if (journey === "blocked-complete") {
    for (const [role, title] of [
      ["blocker", blockedBlockerTitle],
      ["dependent", blockedDependentTitle],
    ] as const)
      await record(role, only(byTitle(title), `Task titled ${title}`));
  } else if (journey === "search" || journey === "search-escape") {
    for (const [role, title] of [
      ["fixture", fixtureTitle],
      ["sibling", searchSiblingTitle],
    ] as const)
      await record(role, only(byTitle(title), `Task titled ${title}`));
  } else if (journey === "search-fence") {
    for (const [role, title] of [
      ["alpha", fenceAlphaTitle],
      ["beta", fenceBetaTitle],
    ] as const)
      await record(role, only(byTitle(title), `Task titled ${title}`));
  } else if (journey === "reopen-cancelled") {
    await record(
      "cancelled",
      only(byId(seedId), "reopened cancelled fixture Task"),
    );
  } else if (journey === "conflict" || journey === "conflict-series") {
    await record(
      "conflict",
      only(byId(seedId), "Task the conflict was resolved on"),
    );
  } else if (journey === "series-skip") {
    const same = byTitle("Parity skip");
    assert.equal(
      same.length,
      2,
      "Expected the cancelled Task and its one successor",
    );
    await record(
      "skipped",
      only(
        same.filter((task) => task.id === seedId),
        "cancelled Task",
      ),
    );
    await record(
      "successor",
      only(
        same.filter((task) => task.id !== seedId),
        "successor Task",
      ),
    );
  } else {
    await record("fixture", only(byId(seedId), "fixture Task"));
  }
  return arm;
}

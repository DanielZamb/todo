import { describe, expect, it } from "@effect/vitest";
import { Patch, Reset } from "@todo/contract";
import { Schema } from "effect";
import {
  bootstrap,
  deletion,
  finalRead,
  newZone,
  nextDay,
  unchanged,
} from "../../contract/test/sync/fixtures.ts";
import {
  advanceProfile,
  buildPatch,
  buildRollover,
  deriveProfile,
  type ProfileCut,
  replayOperation,
} from "../src/index.ts";
import {
  at,
  clock,
  cut,
  diamond,
  edge,
  profile,
  project,
  tag,
  task,
} from "./fixtures.ts";
import {
  committed,
  cursor,
  decodeEntry,
  historyTask,
  invisible,
  keyedProjection,
  observePatch,
  position,
  refused,
} from "./replay-fixtures.ts";
import { wireExample } from "./wire-example.ts";

const advance = (view: ProfileCut, entry: ReturnType<typeof decodeEntry>) =>
  advanceProfile({
    cut: view,
    position: position(2),
    entry,
    generation: "generation-A",
    cursor: cursor("cut-next"),
  });

describe("resolved Profile replay", () => {
  it("reproduces the literal Bootstrap, sparse Delete and empty Patches, then both rollover Patches", () => {
    expect(wireExample()).toStrictEqual({
      seed: { ...bootstrap, series: [] },
      removed: deletion,
      empty: unchanged,
      final: { ...finalRead, series: [] },
      rollover: nextDay,
      zoneRollover: newZone,
    });
  });

  it("recomputes statuses and Remaining energy along an entire diamond", () => {
    const root = historyTask(task("A", { energy: 1 }));
    const entry = committed(7, {
      kind: "TaskCompleted",
      before: root,
      after: { ...root, row_version: 2, status: "done", completed_at: at },
      next_occurrences: [],
    });
    const result = advance(diamond, entry);
    if (result.kind !== "patch") throw new Error("Expected completion Patch");
    expect(
      result.patch.tasks.upserted.map(({ id, version }) => [id, version]),
    ).toEqual([["A", 2]]);
    expect(result.patch.graph.upserted).toEqual([
      {
        task_id: "A",
        ready: false,
        blocked: false,
        open_blocker_count: 0,
        remaining_energy: { energy: 0, unweighted: 0 },
      },
      {
        task_id: "B",
        ready: true,
        blocked: false,
        open_blocker_count: 0,
        remaining_energy: { energy: 2, unweighted: 0 },
      },
      {
        task_id: "C",
        ready: true,
        blocked: false,
        open_blocker_count: 0,
        remaining_energy: { energy: 3, unweighted: 0 },
      },
      {
        task_id: "D",
        ready: false,
        blocked: true,
        open_blocker_count: 2,
        remaining_energy: { energy: 9, unweighted: 0 },
      },
    ]);
  });

  it("applies a completion and its occurrence as one committed operation", () => {
    const before = historyTask(task("A"));
    const next = {
      ...historyTask(task("B")),
      occurrence: { id: "next", series_id: "series", date: "2026-11-14" },
    };
    const result = advance(
      cut({ tasks: [task("A")] }),
      committed(7, {
        kind: "TaskCompleted",
        before,
        after: { ...before, row_version: 2, status: "done", completed_at: at },
        next_occurrences: [next],
      }),
    );
    if (result.kind !== "patch") throw new Error("Expected occurrence Patch");
    const patch = Schema.decodeUnknownSync(Patch)(result.patch);
    expect(patch.through).toEqual({ generation: "generation-A", seq: 7 });
    expect(
      patch.tasks.upserted.map(({ id, version, occurrence }) => [
        id,
        version,
        occurrence,
      ]),
    ).toEqual([
      ["A", 2, null],
      ["B", 1, { id: "next", series_id: "series", date: "2026-11-14" }],
    ]);
  });

  it("skips foreign and refused rows without carrying their content or advancing the issued position", () => {
    expect(advance(diamond, refused(4))).toStrictEqual({ kind: "skipped" });
    expect(
      advance(
        diamond,
        committed(
          5,
          {
            kind: "TaskMovedIn",
            task: historyTask(
              task("other", { profile_id: "other", title: "private" }),
            ),
            move_id: "move",
            original_seq: null,
          },
          { profile: "other" },
        ),
      ),
    ).toStrictEqual({ kind: "skipped" });
    const outcome = advance(diamond, invisible(6));
    expect(outcome.kind === "patch" && outcome.patch).toStrictEqual({
      kind: "patch",
      profile_id: "work",
      predecessor: "cut-2",
      cursor: "cut-next",
      through: { generation: "generation-A", seq: 6 },
      view_clock: diamond.view_clock,
      tasks: { upserted: [], removed: [] },
      graph: { upserted: [], removed: [] },
      dependencies: { added: [], removed: [] },
    });
  });

  it("treats Restore and both committed Purge spellings as global generation barriers", () => {
    const restore = committed(
      8,
      {
        kind: "DatabaseRestored",
        generation: "generation-B",
        snapshot_id: "snapshot-id",
      },
      { profile: null },
    );
    const purge = committed(
      9,
      {
        kind: "TaskPurged",
        task_id: "private",
        before: historyTask(
          task("private", { profile_id: "other", deleted_at: at }),
        ),
      },
      { profile: "other" },
    );
    const redactedPurge = committed(
      10,
      {
        kind: "TaskHistoryRedacted",
        original_kind: "TaskPurged",
        attempted_kind: null,
        task_ids: ["private"],
        replay: {
          tasks: [],
          series: [],
          projects: [],
          tags: [],
          versions: [],
          series_versions: [],
        },
      },
      { profile: "other" },
    );
    expect(advance(diamond, restore)).toStrictEqual({
      kind: "generation_changed",
    });
    expect(advance(diamond, purge)).toStrictEqual({
      kind: "generation_changed",
    });
    expect(advance(diamond, redactedPurge)).toStrictEqual({
      kind: "generation_changed",
    });
    expect(
      advanceProfile({
        cut: diamond,
        position: position(2),
        cursor: cursor("next"),
        entry: invisible(7),
        generation: "generation-B",
      }),
    ).toStrictEqual({ kind: "generation_changed" });
  });

  it("keeps sanitized facts from a non-Purge redaction", () => {
    const result = advance(
      cut({ tasks: [task("A")] }),
      committed(7, {
        kind: "TaskHistoryRedacted",
        original_kind: "TaskReverted",
        attempted_kind: null,
        task_ids: ["private"],
        replay: {
          tasks: [
            {
              before: null,
              after: historyTask(task("B", { project_id: "empty" })),
            },
          ],
          projects: [project("empty", "Empty")],
          tags: [tag("retained", "retained")],
          series: [],
          versions: [],
          series_versions: [],
          dependencies: {
            added: [edge("B", "private"), edge("B", "A")],
            removed: [],
            versions: [],
          },
        },
      }),
    );
    if (result.kind !== "patch") throw new Error("Expected sanitized Patch");
    expect(result.patch.dependencies.added).toEqual([edge("B", "A")]);
    expect(result.patch.catalog?.tags).toEqual([
      {
        id: "retained",
        profile_id: "work",
        name: "retained",
        open_task_count: 0,
      },
    ]);
    expect(result.patch.tasks.upserted.map(({ id }) => id)).toEqual(["B"]);
    expect(JSON.stringify(result.patch)).not.toContain("private");
  });

  it("drops incident facts on a historical v1 Move out and preserves the inbound snapshot", () => {
    const a = historyTask(task("A", { energy: 1 }));
    const moved = advance(
      diamond,
      committed(7, {
        kind: "TaskMovedOut",
        move_id: "move",
        original_seq: null,
        task: a,
      }),
    );
    if (moved.kind !== "patch") throw new Error("Expected Move out Patch");
    expect(moved.facts.dependencies).toEqual([edge("D", "C"), edge("D", "B")]);
    const received = advanceProfile({
      cut: { ...moved.facts, view_clock: diamond.view_clock },
      position: moved.patch,
      cursor: cursor("cut-return"),
      generation: "generation-A",
      entry: committed(9, {
        kind: "TaskMovedIn",
        move_id: "return",
        original_seq: 7,
        task: { ...a, row_version: 3, external_id: null, attachments: [] },
      }),
    });
    if (received.kind !== "patch") throw new Error("Expected Move in Patch");
    expect(received.patch.tasks.upserted).toEqual([
      task("A", { energy: 1, version: 3, external_id: null, attachments: [] }),
    ]);
    expect(received.patch.dependencies).toEqual({ added: [], removed: [] });
  });

  it("reports scope loss without exposing the terminal raw operation or its metadata", () => {
    const gone = committed(9, {
      kind: "ProfileDeleted",
      profile,
      access_token_ids: ["revoked-token"],
    });
    const step = advance(diamond, gone);
    expect(step).toStrictEqual({ kind: "scope_gone" });
    // Model the caller's authoritative credential decision. Feed owns delivery.
    const terminal = (authority: "survives" | "revoked") =>
      authority === "survives" && step.kind === "scope_gone"
        ? Schema.decodeUnknownSync(Reset)({
            kind: "reset",
            reason: "scope_changed",
          })
        : undefined;
    expect(terminal("survives")).toStrictEqual({
      kind: "reset",
      reason: "scope_changed",
    });
    expect(terminal("revoked")).toBeUndefined();
  });

  it("rejects malformed input at the schema and cross-Profile facts at replay", () => {
    expect(() => decodeEntry({ kind: "TaskCreated" })).toThrow();
    const foreign = historyTask(
      task("A", { profile_id: "private", title: "hidden" }),
    );
    const entry = committed(7, {
      kind: "TaskCreated",
      task: foreign,
      project: null,
      series: null,
      tags: [],
    });
    expect(() => replayOperation(diamond, entry)).toThrow(
      new RangeError("Inconsistent Profile history"),
    );
    const redacted = committed(8, {
      kind: "TaskHistoryRedacted",
      original_kind: "TaskEdited",
      attempted_kind: null,
      task_ids: ["A"],
      replay: {
        tasks: [
          { before: null, after: historyTask(task("A", { title: "hidden" })) },
        ],
        series: [],
        projects: [],
        tags: [],
        versions: [],
        series_versions: [],
      },
    });
    expect(() => advance(diamond, redacted)).toThrow(
      new RangeError("Inconsistent redacted Task history"),
    );
  });

  it("rejects mixed cuts and requires a fresh Cursor for a day or zone rollover", () => {
    const before = { ...deriveProfile(diamond), ...position(2) };
    const walk = { ...before, ...position(7) };
    expect(() =>
      buildPatch({
        before,
        after: { ...walk, through: { generation: "new", seq: 7 } },
      }),
    ).toThrow("Inconsistent operation Patch cuts");
    expect(() =>
      buildPatch({
        before,
        after: {
          ...walk,
          profile_id: task("F", { profile_id: "foreign" }).profile_id,
        },
      }),
    ).toThrow("Inconsistent operation Patch cuts");
    expect(() =>
      buildPatch({ before, after: { ...walk, through: before.through } }),
    ).toThrow("Inconsistent operation Patch cuts");
    expect(() =>
      buildPatch({ before, after: { ...walk, cursor: before.cursor } }),
    ).toThrow("Inconsistent operation Patch cuts");
    expect(() =>
      buildPatch({
        before,
        after: { ...walk, view_clock: clock("2026-11-14") },
      }),
    ).toThrow("Inconsistent operation Patch cuts");
    expect(() =>
      buildRollover({
        cut: diamond,
        position: before,
        cursor: before.cursor,
        view_clock: clock("2026-11-14"),
      }),
    ).toThrow("Inconsistent rollover Patch cuts");
    expect(() =>
      buildRollover({
        cut: diamond,
        position: before,
        cursor: walk.cursor,
        view_clock: diamond.view_clock,
      }),
    ).toThrow("Inconsistent rollover Patch cuts");
    const atZero = buildRollover({
      cut: cut(),
      position: position(0),
      cursor: walk.cursor,
      view_clock: clock("2026-11-14"),
    });
    expect(Schema.decodeUnknownSync(Patch)(atZero).through.seq).toBe(0);
  });

  it("matches full derivation after each generated sparse operation at a fixed ViewClock", () => {
    const generate = (seed: number) => () => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed;
    };
    for (const seed of [7, 42, 271, 1999]) {
      const rand = generate(seed);
      let next: ProfileCut = diamond;
      let reconstructed: ProfileCut = diamond;
      let predecessor = position(2);
      let observed = keyedProjection(deriveProfile(diamond));
      for (let index = 0; index < 32; index++) {
        const seq = 5 + index * 3;
        const before = next.tasks[rand() % next.tasks.length];
        if (!before) throw new Error("Missing generated Task");
        const roll = rand() >>> 24;
        const transition = before.id === "A" && roll % 3 === 0;
        const status = transition
          ? before.status === "done"
            ? "open"
            : "done"
          : before.status;
        const after = task(before.id, {
          ...before,
          version: before.version + 1,
          status,
          completed_at: status === "done" ? at : null,
          ...(!transition
            ? {
                description: roll % 5 === 0 ? null : `text ${roll}`,
                energy: (roll % 5) + 1,
              }
            : {}),
        });
        const prior = historyTask(before);
        const changed = historyTask(after);
        const entry = committed(
          seq,
          transition
            ? status === "done"
              ? {
                  kind: "TaskCompleted",
                  before: prior,
                  after: changed,
                  next_occurrences: [],
                }
              : { kind: "TaskReopened", before: prior, after: changed }
            : {
                kind: "TaskEdited",
                before: prior,
                after: changed,
                series_before: null,
                series_after: null,
                project_before: null,
                project_after: null,
                tags_before: [],
                tags_after: [],
              },
        );
        next = {
          ...next,
          tasks: next.tasks.map((row) => (row === before ? after : row)),
        };
        const stepped = advanceProfile({
          cut: reconstructed,
          position: predecessor,
          entry,
          generation: "generation-A",
          cursor: cursor(`generated-${seed}-${seq}`),
        });
        if (stepped.kind !== "patch")
          throw new Error("Expected generated Patch");
        const { patch, facts } = stepped;
        expect(patch.predecessor).toBe(predecessor.cursor);
        expect(patch.through.seq).toBe(seq);
        observed = observePatch(
          observed,
          Schema.decodeUnknownSync(Patch)(patch),
        );
        expect(observed).toStrictEqual(keyedProjection(deriveProfile(next)));
        reconstructed = { ...facts, view_clock: reconstructed.view_clock };
        predecessor = patch;
      }
    }
  });
});

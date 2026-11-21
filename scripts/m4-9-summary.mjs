import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { withScratch } from "../harness/src/scratch.ts";
import {
  budgetTargets,
  summarizeInteractions,
} from "../packages/profiler/src/budget.ts";

const directory = resolve(process.argv[2] ?? ".scratch/evidence/M4-9");
const names = process.argv.slice(3);
const fixtures = names.length ? names : ["ordinary", "large"];
const key = ({ id, title, version }) => JSON.stringify([id, title, version]);
const action = ({ trace_id, action_id }) =>
  JSON.stringify([trace_id, action_id]);
const request = ({ trace_id, action_id, request_id }) =>
  JSON.stringify([trace_id, action_id, request_id]);
const lines = (path) => readFileSync(path, "utf8").trim().split("\n");
const nearest = (sorted, p) => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
function distribution(samples) {
  const sorted = samples.filter(Number.isFinite).sort((a, b) => a - b);
  return {
    n: sorted.length,
    min: sorted[0] ?? null,
    p50: nearest(sorted, 0.5),
    p99: nearest(sorted, 0.99),
    max: sorted.at(-1) ?? null,
  };
}

function groupBy(samples, grouping) {
  const groups = new Map();
  for (const sample of samples) {
    const group = grouping(sample);
    if (groups.has(group)) groups.get(group).push(sample);
    else groups.set(group, [sample]);
  }
  return groups;
}

function durationUnion(spans) {
  const intervals = spans
    .map(({ start_ms, duration_ms }) => [start_ms, start_ms + duration_ms])
    .sort(([a], [b]) => a - b);
  let latest = Number.NEGATIVE_INFINITY;
  let total = 0;
  for (const [start, end] of intervals) {
    total += Math.max(0, end - Math.max(latest, start));
    latest = Math.max(latest, end);
  }
  return intervals.length ? total : undefined;
}

async function recorder(source) {
  return withScratch("m49-analysis", async (root) => {
    for (const suffix of ["", "-wal", "-shm"]) {
      const name = `recordings.db${suffix}`;
      const from = join(source, name);
      if (existsSync(from)) copyFileSync(from, join(root, name));
    }
    const db = new Database(join(root, "recordings.db"));
    try {
      return {
        rows: db
          .query("SELECT content FROM events ORDER BY ordinal")
          .all()
          .map(({ content }) => JSON.parse(content)),
        counters: db
          .query("SELECT name, value FROM counters ORDER BY name")
          .all(),
        runs: db.query("SELECT definition, admission FROM runs").all(),
      };
    } finally {
      db.close();
    }
  });
}

function one(items, description) {
  assert.equal(items.length, 1, description);
  return items[0];
}
function sliceAction(observed, serverByRequest) {
  const { end, joined, inputs, driverStart, driverDispatched, driverReceived } =
    observed;
  const start = one(
    joined.filter(({ name }) => name === "ui.input.observed"),
    "one input",
  );
  const commit = one(
    joined.filter(({ name }) => name === "ui.result.committed"),
    "one layout",
  );
  const [model] = joined.filter(({ name }) => name === "model.published");
  const spans = joined.filter(
    ({ name, outcome }) => name === "span.finished" && outcome === "completed",
  );
  for (const event of joined) assert.equal(action(event), action(start));
  assert.equal(commit.render_stage, "layout_complete");
  assert.ok(commit.correct);
  assert.equal(commit.outcome, "completed");
  assert.equal(end.outcome, "completed");
  const native = inputs.events.findLast(({ type, key }) => {
    if (end.category.subtype === "editTitle") return type === "input";
    if (end.category.subtype === "applyFilters")
      return type === "keydown" && key === "Enter";
    return type === "click";
  });
  const response = spans.find(({ stage }) => stage === "response_handoff");
  const server = response?.request_id
    ? (serverByRequest.get(request(response)) ?? [])
    : [];
  const layout = commit.monotonic_ms;
  const phases = {
    layout: commit.duration_ms,
    "input capture → layout": native ? layout - native.monotonic_ms : undefined,
    "layout → Action End": end.monotonic_ms - layout,
    "Node driver resolve/dispatch": driverDispatched - driverStart,
    "Node driver dispatch → End received": driverReceived - driverDispatched,
    "input → model publication": model
      ? model.monotonic_ms - start.monotonic_ms
      : undefined,
    "model publication → layout": model
      ? layout - model.monotonic_ms
      : undefined,
    "renderer Span union": durationUnion(spans),
  };
  if (spans.length > 0) {
    const begins = Math.min(...spans.map(({ start_ms }) => start_ms));
    const ends = Math.max(
      ...spans.map(({ start_ms, duration_ms }) => start_ms + duration_ms),
    );
    phases["input → first joined Span"] = begins - start.monotonic_ms;
    phases["last joined Span → layout"] = layout - ends;
    if (model) phases["renderer Span envelope"] = ends - begins;
  }
  for (const [stage, group] of groupBy(spans, ({ stage }) => stage))
    phases[`renderer ${stage}`] = durationUnion(group);
  for (const [stage, group] of groupBy(server, ({ stage }) => stage))
    phases[`server ${stage}`] = durationUnion(group);
  for (const [statement, group] of groupBy(
    server.filter((event) => event.metadata?.statement),
    (event) => event.metadata.statement,
  ))
    phases[`server ${statement}`] = durationUnion(group);
  if (server.length) phases["server Span union"] = durationUnion(server);
  return { start, commit, end, native, response, model, spans, server, phases };
}

function table(rows) {
  const phases = new Set(rows.flatMap((row) => Object.keys(row.phases)));
  return Object.fromEntries(
    [...phases].map((phase) => [
      phase,
      distribution(rows.map((row) => row.phases[phase])),
    ]),
  );
}

function collect(events, serverByRequest) {
  const samples = [];
  const pending = new Map();
  const patches = new Map(
    events
      .filter(({ kind }) => kind === "committed-patch")
      .map((row) => [key(row.edit), row]),
  );
  let active;
  for (const event of events) {
    if (event.kind === "journey-start") {
      assert.equal(active, undefined);
      active = { input: event, interactions: [] };
    } else if (event.kind === "interaction" && active) {
      active.interactions.push(event);
    } else if (event.kind === "journey-end") {
      assert.ok(active && event.journey === active.input.journey);
      const { input, interactions } = active;
      if (input.journey === "filter")
        assert.deepEqual(
          event.actual.rows.map(({ id }) => id),
          input.expected,
        );
      else assert.equal(key(event.actual), key(input.expected));
      const actions = interactions.map((row) =>
        sliceAction(row, serverByRequest),
      );
      const first = actions[0];
      const last = actions.at(-1);
      let patch;
      const phases = {
        "observed input → layout":
          last.commit.monotonic_ms - first.start.monotonic_ms,
      };
      if (first.native)
        phases["trusted input capture → layout"] =
          last.commit.monotonic_ms - first.native.monotonic_ms;
      if (input.journey === "edit") {
        assert.deepEqual(
          actions.map(({ end }) => end.category.subtype),
          ["task.selection.pointer", "editTitle", "save"],
        );
        const [open, type, save] = actions;
        const beforeType = type.start.monotonic_ms - open.commit.monotonic_ms;
        const beforeSave = save.start.monotonic_ms - type.commit.monotonic_ms;
        phases["open input → type input"] =
          type.start.monotonic_ms - open.start.monotonic_ms;
        phases["type input → Save input"] =
          save.start.monotonic_ms - type.start.monotonic_ms;
        phases["open layout → type input"] = beforeType;
        phases["type layout → Save input"] = beforeSave;
        phases["between Interactions"] = beforeType + beforeSave;
        phases["three Interaction durations"] = actions.reduce(
          (total, row) => total + row.commit.duration_ms,
          0,
        );
        phases["Node driver journey incl. End receipt"] =
          event.driverJourneyObserved - event.driverJourneyStart;
        assert.ok(last.response?.request_id);
        patch = patches.get(key(event.actual));
      }
      samples.push({ input, output: event, actions, phases, patch });
      active = undefined;
    } else if (event.kind === "journey-error") {
      assert.ok(active);
      pending.set(event.journey, { ...active, error: event });
      active = undefined;
    }
  }
  if (active) pending.set(active.input.journey, active);
  return { samples, pending: [...pending.values()] };
}

for (const fixture of fixtures) {
  const path = join(directory, fixture);
  const records = lines(join(path, "driver.stdout")).map((line) =>
    JSON.parse(line),
  );
  const supervisor = lines(join(directory, `${fixture}.supervisor.log`))
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));
  const watch = one(
    supervisor.filter(({ kind }) => kind === "watch-final"),
    "final watch verdict",
  );
  const { rows, ...recording } = await recorder(path);
  const serverByRequest = groupBy(
    rows.filter(
      (row) =>
        row.name === "span.finished" &&
        row.process_role === "server" &&
        row.outcome === "completed" &&
        row.action_id &&
        row.request_id,
    ),
    request,
  );
  const { samples, pending } = collect(records, serverByRequest);
  const measured = samples.filter(({ input }) => !input.warmup);
  const summarized = watch.verdict === "clean" ? measured : [];
  const accepted = summarized.filter(
    ({ input, patch }) => input.journey !== "edit" || patch,
  );
  const byJourney = {};
  for (const name of ["selection", "edit", "filter"]) {
    const correct = accepted.filter(({ input }) => input.journey === name);
    const actions = groupBy(
      correct.flatMap(({ actions }) => actions),
      ({ end }) => end.category.subtype,
    );
    const scope = (samples) =>
      samples.filter(({ input }) => input.journey === name);
    const timing = table(correct);
    const budget = timing["observed input → layout"];
    byJourney[name] = {
      intended: 120,
      starts:
        scope(measured).length +
        pending.filter(({ input }) => !input.warmup && input.journey === name)
          .length,
      rendered: scope(measured).length,
      unverifiedPatch:
        name === "edit"
          ? scope(summarized).filter(({ patch }) => !patch).length
          : 0,
      void: watch.verdict === "void" ? scope(measured).length : 0,
      pending: pending.filter(
        ({ input }) => !input.warmup && input.journey === name,
      ).length,
      completed: correct.length,
      outcomeCounts: Object.fromEntries(
        [...groupBy(scope(measured), ({ output }) => output.outcome)].map(
          ([outcome, samples]) => [outcome, samples.length],
        ),
      ),
      batchLatencies: Object.fromEntries(
        [...groupBy(correct, ({ input }) => input.batch)].map(
          ([batch, samples]) => [
            batch,
            distribution(
              samples.map(({ phases }) => phases["observed input → layout"]),
            ),
          ],
        ),
      ),
      budget: budget && {
        p50: budget.p50 <= budgetTargets.median_ms,
        p99: budget.p99 <= budgetTargets.p99_ms,
      },
      phases: timing,
      actions: Object.fromEntries(
        [...actions].map(([subtype, entries]) => [
          subtype,
          {
            phases: table(entries),
            budget: summarizeInteractions(
              entries.map(({ commit }) => ({
                run_id: commit.run_id,
                process_role: commit.process_role,
                build_id: commit.build_id,
                contract_id: commit.contract_id,
                category: commit.category,
                mode: commit.mode,
                input_kind: commit.input_kind,
                workload: commit.workload,
                kind: "rendered",
                duration_ms: commit.duration_ms,
                outcome: commit.outcome,
                render_stage: commit.render_stage,
                correct: commit.correct,
              })),
              "category",
            ),
          },
        ]),
      ),
    };
  }
  const result = {
    fixture,
    watch,
    recording,
    byJourney,
    measured,
    pending,
    replay: records.filter(({ kind }) => kind === "committed-patch").length,
    unmatchedPatchSpans: [
      ...new Map(
        records
          .filter(({ kind }) => kind === "interaction")
          .flatMap(({ events }) => events)
          .filter(
            (event) =>
              event.name === "span.finished" &&
              event.stage === "sync_patch" &&
              !event.action_id,
          )
          .map((event) => [event.span_id, event]),
      ).values(),
    ],
    literalLayout: records.find(({ kind }) => kind === "display")?.observed,
    setup: records.filter(
      ({ kind }) =>
        kind === "authenticated-checkpoint" ||
        kind === "batch-request" ||
        kind === "batch-end",
    ),
    rawServerRows: rows.length,
  };
  const out = join(directory, `${fixture}.joined.json`);
  await Bun.write(out, `${JSON.stringify(result)}\n`);
  console.log(
    JSON.stringify(
      { fixture, watch: watch.verdict, recording, byJourney, out },
      null,
      2,
    ),
  );
}

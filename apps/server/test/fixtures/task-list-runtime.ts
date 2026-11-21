import {
  CreateTask,
  SearchTooBroadResponse,
  TaskFilters,
  TaskRead,
} from "@todo/contract";
import document from "@todo/contract/openapi.json";
import {
  CalendarDate,
  EstimateFilterMinutes,
  FilterEnergy,
  listTasks,
  parseTaskFilter,
  searchConformanceCorpus,
  type TaskFilter,
  type TaskListRequest,
  Version,
} from "@todo/domain";
import { decodeSpanSample } from "@todo/profiler";
import { readTaskList, type StorageObservation, type Store } from "@todo/store";
import { Schema } from "effect";
import {
  caller,
  committed,
  engine,
  initialize,
  personal,
  raw,
  runName,
  useStore,
  work,
} from "./task-fields-store.ts";

const strict = { onExcessProperty: "error" } as const;
const create = Schema.decodeUnknownSync(CreateTask, strict);
const decodeFilters = Schema.decodeUnknownSync(TaskFilters, strict);
const decodeRows = Schema.decodeUnknownSync(Schema.Array(TaskRead), strict);
const day = Schema.decodeUnknownSync(CalendarDate);
const clock = { day: day("2030-11-01") };
const idOrder = { order: "id" } as const;

function filter(text: string): TaskFilter {
  const result = parseTaskFilter(text);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.filter;
}

function read(
  store: Store,
  request: TaskListRequest,
  observe?: (sample: StorageObservation) => void,
) {
  return store.readCut(
    (lease) =>
      listTasks(request, clock, (input, clock) =>
        readTaskList(lease, work, input, clock),
      ),
    observe,
  );
}

function tasks(cut: ReturnType<typeof read>) {
  if (!cut.value.ok) throw cut.value.error;
  return decodeRows(cut.value.tasks);
}

function collectSpans() {
  const samples: unknown[] = [];
  return {
    samples,
    observe(sample: StorageObservation) {
      if (
        !("operation" in sample.metadata) ||
        sample.metadata.operation !== "tasks.list"
      )
        return;
      const { engine: _engine, operation: _operation, ...span } = sample;
      samples.push({
        stage: span.stage,
        outcome: span.outcome,
        metadata: span.metadata,
        start_ms: span.start_ms,
        duration_ms: span.duration_ms,
        valid: decodeSpanSample(span)._tag === "Some",
      });
    },
  };
}

const storedZone = {
  kind: "instant",
  utc: "2030-11-02T01:00:00Z",
  time_zone: "America/Bogota",
};
const storedDay = { kind: "date", date: "2030-11-01" };
const container = {
  kind: "link",
  label: "Rate review",
  url: "https://example.invalid/rate",
};

async function ordered() {
  await useStore(async (store) => {
    const call = caller(store);
    committed(
      await call.create("z4", create({ title: "Other blocker", energy: 4 })),
    );
    committed(
      await call.create(
        "b1",
        create({
          title: "🧭 Straße",
          description: "Cafe\u0301",
          priority: "P1",
          due_at: storedZone,
          scheduled_at: storedDay,
          energy: 3,
          estimate_min: 29,
          project_name: "Client Launch",
          tag_names: [" Ops "],
          attachments: [container],
          depends_on: ["z4"],
        }),
      ),
    );
    for (const id of ["a0", "\uE000", "😀", "deleted"])
      committed(await call.create(id, create({ title: `Scratch ${id}` })));
    committed(
      await caller(store, personal).create(
        "foreign",
        create({ title: "Foreign task" }),
      ),
    );
    committed(await call.delete("deleted", { from_version: Version.make(1) }));
  });

  raw((db) => {
    db.prepare(
      "UPDATE tasks SET payload = json_set(payload, '$.title', ?) WHERE id IN (?, ?)",
    ).run(42, "foreign", "deleted");
    db.prepare("INSERT INTO projects VALUES (?, ?, ?, ?, ?)").run(
      "foreign-project",
      personal,
      "",
      "malformed",
      "malformed",
    );
    db.prepare("INSERT INTO tags VALUES (?, ?, ?)").run(
      "foreign-tag",
      personal,
      "",
    );
  });

  return useStore((store) => {
    const absent = collectSpans();
    const present = collectSpans();
    const http = read(store, idOrder, absent.observe);
    const planning = read(store, { order: "planning" });
    // This fixture supplies the typed translation M2-7B's adapter must produce.
    const wire = decodeFilters({
      blocked: true,
      order: "topo",
      text: "strasse cafe",
      prefix: "B1",
      project: "Client Launch",
      tag: " OPS ",
      status: "open",
      priority: "P1",
      due: "2030-11-01",
      scheduled: "2030-11-01",
      attachment: " RATE ",
      energy: "3",
      estimate: "29",
    });
    if (
      wire.order === undefined ||
      wire.text === undefined ||
      !wire.blocked ||
      wire.prefix === undefined ||
      wire.project === undefined ||
      wire.tag === undefined ||
      wire.status === undefined ||
      wire.priority === undefined ||
      wire.due === undefined ||
      wire.scheduled === undefined ||
      wire.attachment === undefined ||
      wire.energy === undefined ||
      wire.estimate === undefined
    )
      throw new Error("Incomplete List fixture");
    const selected = read(
      store,
      {
        order: wire.order,
        text: wire.text,
        filter: {
          kind: "And",
          predicates: [
            { kind: "Blocked" },
            { kind: "IdPrefix", prefix: wire.prefix },
            { kind: "ProjectName", name: wire.project },
            { kind: "TagName", name: wire.tag },
            { kind: "Status", status: wire.status },
            { kind: "Priority", priority: wire.priority },
            { kind: "Due", day: { kind: "date", day: day(wire.due) } },
            {
              kind: "Scheduled",
              day: { kind: "date", day: day(wire.scheduled) },
            },
            { kind: "Attachment", substring: wire.attachment },
            {
              kind: "Energy",
              number: {
                kind: "equal",
                value: Schema.decodeUnknownSync(FilterEnergy)(
                  Number(wire.energy),
                ),
              },
            },
            {
              kind: "Estimate",
              number: {
                kind: "equal",
                value: EstimateFilterMinutes.make(wire.estimate),
              },
            },
          ],
        },
      },
      present.observe,
    );
    const blank = tasks(read(store, { ...idOrder, text: "" }));
    const excluded = tasks(read(store, { ...idOrder, text: "-scratch" }));
    const rejectedFilters = [
      { ready: false },
      { tag: " " },
      { due: "2030-02-30" },
      { estimate: "029" },
      { order: "planning" },
      { view: "today" },
    ].map(
      (input) => Schema.decodeUnknownOption(TaskFilters, strict)(input)._tag,
    );
    return {
      engine: engine.version,
      marker: http.marker,
      http: tasks(http).map((task) => ({
        id: task.id,
        hasSearch: "search_matches" in task,
      })),
      planning: tasks(planning).map(({ id }) => id),
      wire,
      selected: tasks(selected),
      rejectedFilters,
      blank: blank.map(({ search_matches }) => search_matches),
      excluded: excluded.map(({ id, search_matches }) => ({
        id,
        search_matches,
      })),
      absent: absent.samples,
      present: present.samples,
    };
  });
}

async function tooBroad() {
  return useStore(async (store) => {
    const call = caller(store);
    const { first, repeated, text } = searchConformanceCorpus.tooBroad;
    committed(
      await call.create(
        first.id,
        create({
          title: first.title,
          due_at: storedDay,
          project_name: "Narrow",
        }),
      ),
    );
    for (const id of repeated.ids)
      committed(
        await call.create(
          id,
          create({
            title: repeated.title,
            description: repeated.descriptionUnit.repeat(repeated.repeatCount),
          }),
        ),
      );
    const wire = decodeFilters({ text });
    const request = { ...idOrder, ...wire, view: { today: true } };
    const trace = collectSpans();
    const refused = read(store, request, trace.observe);
    if (refused.value.ok) throw new Error("List accepted an exhausted meter");
    const { code, message, work } = refused.value.error;
    return {
      marker: refused.marker,
      work,
      status: Number(
        Object.keys(
          document.paths["/profiles/{profile}/tasks"].get.responses,
        ).find((status) => status === "422"),
      ),
      body: Schema.decodeUnknownSync(
        SearchTooBroadResponse,
        strict,
      )(
        SearchTooBroadResponse.make({
          code,
          message,
          generated_at: "2030-11-01T00:00:00Z",
        }),
      ),
      recovery: tasks(
        read(store, { ...request, filter: filter("@Narrow") }),
      ).map(({ id }) => id),
      stages: trace.samples,
    };
  });
}

await initialize();
const result =
  runName === "ordered"
    ? await ordered()
    : runName === "too-broad"
      ? await tooBroad()
      : undefined;
if (!result) throw new Error("Unknown List runtime case");
console.log(JSON.stringify(result));

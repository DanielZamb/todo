import { Database } from "bun:sqlite";
import { homedir } from "node:os";
import { join } from "node:path";
import { runRecorderWorker } from "@todo/profiler/recorder";
import { openStore } from "@todo/store";
import { Effect } from "effect";
import { initializeEngine } from "../../src/initialize-engine.ts";
import { initializeRecording } from "../../src/recording.ts";

declare const TODO_BUILD_ID: string;

if (!runRecorderWorker()) {
  const { engine } = initializeEngine();
  const build = typeof TODO_BUILD_ID === "string" ? TODO_BUILD_ID : "dev";
  const taskDatabase = join(homedir(), ".todo", "todo.db");
  const startup = initializeRecording(
    new URL(import.meta.url),
    build,
    { engine, engineSpan: null },
    taskDatabase,
  );
  if (!startup) throw new Error("Recorder construction failed");
  const { recorder } = startup;
  const fixtureSession = Symbol("verified Owner Session in this fixture");
  const owner = recorder.owner((session: symbol) =>
    session === fixtureSession ? "current-owner-session" : "denied",
  );
  try {
    if (process.argv[2] === "wal") {
      console.log(
        JSON.stringify(
          await recorder.observe({
            stage: "wal.commit",
            start_ms: 7,
            duration_ms: 2,
            outcome: "completed",
            metadata: { busy_count: null },
          }),
        ),
      );
    } else if (process.argv[2] === "read") {
      const list = await owner.runs(fixtureSession);
      if (list.kind !== "runs" || list.next !== null)
        throw new Error("Run list unavailable or too large for the fixture");
      const pages = [];
      for (const run of list.runs) {
        const first = await owner.read(fixtureSession, run.run_id);
        if (first.kind !== "page") throw new Error("Run read unavailable");
        const events = [...first.events];
        let next = first.next;
        for (let reads = 1; next !== null; reads++) {
          if (reads >= 256) throw new Error("Run too large for the fixture");
          const page = await owner.read(fixtureSession, run.run_id, next);
          if (page.kind !== "page" || (page.next !== null && page.next <= next))
            throw new Error("Run continuation unavailable");
          events.push(...page.events);
          next = page.next;
        }
        pages.push({ ...first, events, next });
      }
      console.log(JSON.stringify(pages));
    } else if (process.argv[2] === "spans") {
      // Every finished Span of the requests named in argv, with no page limit.
      const wanted = new Set(process.argv.slice(3));
      const list = await owner.runs(fixtureSession);
      if (list.kind !== "runs") throw new Error("Run list unavailable");
      const spans = [];
      for (const run of list.runs) {
        let next: number | null | undefined;
        do {
          const page = await owner.read(
            fixtureSession,
            run.run_id,
            next ?? undefined,
          );
          if (page.kind !== "page") throw new Error("Run read unavailable");
          for (const event of page.events)
            if (
              event.name === "span.finished" &&
              wanted.has(event.request_id ?? "")
            )
              spans.push(event);
          next = page.next;
        } while (next !== null && next !== undefined);
      }
      console.log(JSON.stringify(spans));
    } else if (process.argv[2] === "snapshot") {
      const snapshot = join(homedir(), "snapshot.db");
      const tableNames =
        "SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name";
      const source = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const store = yield* openStore({
              path: taskDatabase,
              walByteLimit: 1024 * 1024,
              observe: () => {
                throw new Error("simulated observer failure");
              },
            });
            const cut = store.readCut(() => "original Task read result");
            const { value: sourceTables } = store.readCut((reader) =>
              reader.all(tableNames),
            );
            store.copySnapshot(snapshot);
            return { cut, sourceTables };
          }),
        ),
      );
      const db = new Database(snapshot, { readonly: true });
      try {
        const tables = db.query<{ name: string }, []>(tableNames).all();
        console.log(JSON.stringify({ ...source, tables }));
      } finally {
        db.close();
      }
    } else {
      throw new Error("Unknown fixture command");
    }
  } finally {
    await recorder.close();
  }
}

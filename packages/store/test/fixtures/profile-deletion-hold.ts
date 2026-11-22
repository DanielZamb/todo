import { join } from "node:path";
import { Instant, ProfileId, TaskId } from "@todo/domain";
import {
  createAuthority,
  initializeOwnerAndProfile,
  loadPackagedEngine,
  openStore,
  type StorageObservation,
  type Store,
} from "@todo/store";
import { Effect, Schema } from "effect";

// How long a Profile deletion holds the Writer, from the Store's own Spans.
// argv: scratch directory, Tasks per Profile, Profiles to delete.
const directory = process.argv[2];
const tasks = Number(process.argv[3] ?? 480);
const rounds = Number(process.argv[4] ?? 8);
if (!directory) throw new Error("Expected scratch directory");
loadPackagedEngine();
const profile = Schema.decodeUnknownSync(ProfileId);
const taskId = Schema.decodeUnknownSync(TaskId);
const instant = Schema.decodeUnknownSync(Instant);

const samples: StorageObservation[] = [];
const outcome = await Effect.runPromise(
  Effect.scoped(
    Effect.flatMap(
      openStore({
        path: join(directory, "todo.db"),
        walByteLimit: 64 * 1024 * 1024,
        observe: (sample) => samples.push(sample),
      }),
      (store: Store) =>
        Effect.promise(async () => {
          const passphrase = "scratch Profile deletion hold passphrase";
          const names = [
            "keep",
            ...Array.from({ length: rounds }, (_, i) => `big-${i}`),
          ];
          for (const [index, name] of names.entries())
            await initializeOwnerAndProfile(
              store,
              index === 0 ? { profile: name, passphrase } : { profile: name },
            );
          const authority = createAuthority(store);
          const session = await authority.signIn(passphrase);
          if (session.kind !== "issued") throw new Error("Expected a Session");
          const owner = session.issued.credential;
          for (const name of names.slice(1))
            for (let index = 0; index < tasks; index++) {
              const done = await authority.append({
                credential: owner,
                profile: profile(name),
                generation: 1,
                occurredAt: instant(new Date().toISOString()),
                command: {
                  kind: "CreateTask",
                  id: taskId(`${name}-${String(index).padStart(5, "0")}`),
                  title: `Task ${index} of ${name} with a title of a realistic length`,
                  description: "x".repeat(120),
                },
              });
              if (done.kind !== "Committed") throw new Error("Task refused");
            }
          const rows: unknown[] = [];
          for (const name of names.slice(1)) {
            samples.length = 0;
            const started = performance.now();
            const result = await authority.deleteProfile(
              { credential: owner, profile: profile(name) },
              { with_tasks: true, dry_run: false },
            );
            const wall = performance.now() - started;
            if (result.kind !== "deleted") throw new Error("Not deleted");
            const stage = (operation: string, name: string) =>
              samples
                .filter((s) => s.operation === operation && s.stage === name)
                .map((s) => s.duration_ms);
            rows.push({
              name,
              tasks: result.report.tasks_affected,
              wall_ms: wall,
              snapshot_copy_ms: stage("snapshot", "wal.body"),
              write_body_ms: stage("write", "wal.body"),
              commit_ms: stage("write", "wal.commit"),
              queue_ms: stage("write", "wal.queue"),
              operations: [
                ...new Set(samples.map((s) => `${s.operation}:${s.stage}`)),
              ],
            });
          }
          return rows;
        }),
    ),
  ),
);
console.log(JSON.stringify(outcome));

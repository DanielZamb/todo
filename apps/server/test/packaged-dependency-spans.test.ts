import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { GraphReport } from "@todo/contract";
import { DiagnosticEvent } from "@todo/profiler";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { provision } from "./fixtures/discover-http.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";

const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const fault = process.env.TODO_HTTP_TEST_DEPENDENCY_FAULT ?? "";
const recorder = process.env.TODO_HTTP_TEST_RECORDER ?? "";
const graphReport = Schema.decodeUnknownSync(GraphReport);
const tasks = "/profiles/default/tasks";
const target = (id: string) => `${tasks}/${id}`;

function runPackaged(command: string, args: readonly string[], home: string) {
  const run = spawnSync(command, args, {
    cwd: join(home, "elsewhere"),
    env: {
      PATH: process.env.PATH,
      HOME: home,
      USERPROFILE: home,
      TMPDIR: join(home, "tmp"),
    },
    encoding: "utf8",
    timeout: 9000,
  });
  expect(run.error).toBeUndefined();
  expect(run.signal).toBeNull();
  expect(run.status).toBe(0);
  expect(run.stderr).toBe("");
  return run.stdout;
}

const pages = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ events: Schema.Array(DiagnosticEvent) })),
);

it.skipIf(!binary || !fault || !recorder)(
  "records the same legacy 500 as a refusal for an absent Profile and a failure for a real projection error",
  { timeout: 24000 },
  async () => {
    const home = createScratchDirectory("m55-span-");
    const first = launchServer(binary, home.path);
    let restarted: ReturnType<typeof launchServer> | undefined;
    const passphrase = randomBytes(24).toString("base64url");
    const requestA = "99526fb2-32bd-4b23-a009-12384d789001";
    const requestB = "99526fb2-32bd-4b23-a009-12384d789002";
    try {
      const db = join(home.path, ".todo", "todo.db");
      const http = caller((await first.ready).port);
      await provision(`${db}.sock`, {
        kind: "init",
        profile: "default",
        passphrase,
      });
      const credential = await http.login(passphrase);
      const a = (await http.write("POST", tasks, { title: "Dependent" })).id;
      const b = (await http.write("POST", tasks, { title: "Blocker" })).id;
      const body = { blocker_id: b, from_version: 1 };
      const absent = await http.call(
        "POST",
        `/profiles/absent/tasks/${a}/dependencies`,
        500,
        {
          payload: body,
          headers: { "X-Todo-Request": requestA },
        },
      );
      expect(absent.body).toEqual({
        _tag: "InternalError",
        message: "Storage operation failed",
        exit_code: 1,
        exit_meaning: "runtime failure",
      });
      expect((await first.stop()).stderr).toBe("");
      expect(runPackaged(fault, [db], home.path)).toBe("");
      restarted = launchServer(binary, home.path);
      const newHttp = caller((await restarted.ready).port);
      const broken = await newHttp.call(
        "POST",
        `${target(a)}/dependencies`,
        500,
        {
          payload: body,
          authorization: credential,
          headers: { "X-Todo-Request": requestB },
        },
      );
      expect(broken.content).toBe(absent.content);
      const graph = graphReport(
        (
          await newHttp.call("GET", `${target(a)}/graph`, 200, {
            authorization: credential,
          })
        ).body,
      );
      expect(graph).toMatchObject({
        shape: "single",
        edges: [],
        nodes: [{ task: { version: 1 } }],
      });
      expect((await restarted.stop()).stderr).toBe("");
      const recorded = pages(
        JSON.parse(runPackaged(recorder, ["read"], home.path)),
      )
        .flatMap(({ events }) => events)
        .filter((event) => event.name === "span.finished");
      const selected = (id: string) =>
        recorded
          .filter(
            (event) => event.request_id === id && event.stage === "handler",
          )
          .map((event) => [
            event.metadata && "operation" in event.metadata
              ? event.metadata.operation
              : undefined,
            event.outcome,
          ]);
      expect(selected(requestA)).toEqual([["tasks.depend", "refused"]]);
      expect(selected(requestB)).toEqual([["tasks.depend", "failed"]]);
    } finally {
      try {
        await first.stop();
        await restarted?.stop();
      } finally {
        home.remove();
      }
    }
  },
);

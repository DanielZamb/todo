import { existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import {
  type M63PurgeRequest,
  type M63Session,
  m63CliDriver,
  m63Driver,
  referenceText,
} from "../src/m63-driver.ts";
import { PendingOperations } from "../src/pending-operations.ts";
import { withScratch } from "../src/scratch.ts";
import { restartableServer } from "../src/server-restart.ts";
import { canLink } from "./support/platform.ts";

const openapi = {
  openapi: "3.1.0",
  info: { title: "M6-3 driver fixture", version: "1" },
  paths: {
    "/profiles/m63-a/tasks": {
      get: {
        responses: {
          200: {
            description: "Fixture",
            content: {
              "application/json": { schema: { type: "object" } },
            },
          },
        },
      },
    },
  },
};
const signal = new AbortController().signal;

function session(
  root: string,
  calls: { authorization: string | null; purge: M63PurgeRequest[] },
): M63Session {
  return {
    async openSse() {
      throw new Error("No stream in this fixture");
    },
    async restartServer() {
      throw new Error("No server in this fixture");
    },
    async cliBytes() {
      throw new Error("The driver tests run no CLI");
    },
    async request(path, options) {
      if (path === "/openapi.json") return Response.json(openapi);
      calls.authorization = new Headers(options?.headers).get("authorization");
      return Response.json({ ok: true });
    },
    m63: {
      root,
      snapshots: join(root, "snapshots"),
      credentials: new Map([
        ["owner", "owner-token"],
        ["writer", "writer-token"],
      ]),
      async purge(request) {
        calls.purge.push(request);
        return { status: "deleted", generated_at: "2026-11-22T01:02:03.000Z" };
      },
    },
  };
}

const run = (s: M63Session, input: unknown) =>
  m63Driver()({ session: s, input: input as never, signal });

it("writes the reference file once, inside the session root, and nothing else", () =>
  withScratch("m63-driver", async (root) => {
    const s = session(root, { authorization: null, purge: [] });
    expect(await run(s, { kind: "m63-fixture" })).toEqual({
      fixture: { referencePath: join(root, "reference.txt") },
    });
    expect(readFileSync(join(root, "reference.txt"), "utf8")).toBe(
      referenceText,
    );
    expect(referenceText).toBe("ordinary file survives purge");
    await expect(run(s, { kind: "m63-fixture" })).rejects.toThrow();
  }));

it("refuses a fixture step with any extra field before it writes", () =>
  withScratch("m63-driver", async (root) => {
    const s = session(root, { authorization: null, purge: [] });
    await expect(
      run(s, { kind: "m63-fixture", path: "/elsewhere" }),
    ).rejects.toThrow();
    expect(existsSync(join(root, "reference.txt"))).toBe(false);
  }));

it.runIf(canLink)(
  "reports whether each named path exists and refuses any path outside the session root",
  () =>
    withScratch("m63-driver", async (root) => {
      const s = session(root, { authorization: null, purge: [] });
      writeFileSync(join(root, "present.txt"), "x");
      expect(
        await run(s, {
          kind: "m63-files",
          paths: [`${root}/present.txt`, `${root}/absent.txt`],
        }),
      ).toEqual({ exists: [true, false] });
      symlinkSync(`${root}/present.txt`, join(root, "link.txt"));
      expect(
        await run(s, { kind: "m63-files", paths: [`${root}/link.txt`] }),
      ).toEqual({ exists: [true] });
      for (const path of [
        "/etc/hosts",
        `${root}/../escape.txt`,
        `${root}x/other.txt`,
        "relative.txt",
        root,
        `${root}/./present.txt`,
      ])
        await expect(
          run(s, { kind: "m63-files", paths: [path] }),
        ).rejects.toThrow("inside the session");
      await expect(run(s, { kind: "m63-files", paths: [] })).rejects.toThrow();
      expect(existsSync(join(root, "escape.txt"))).toBe(false);
    }),
);

it("hands a Purge to the build's own surface and returns only its reply", () =>
  withScratch("m63-driver", async (root) => {
    const calls = { authorization: null, purge: [] as M63PurgeRequest[] };
    const s = session(root, calls);
    const input = {
      kind: "m63-purge",
      mode: "apply",
      bearer: "writer",
      profile: "m63-a",
      task: "task-1",
      version: 7,
    };
    expect(await run(s, input)).toEqual({
      reply: { status: "deleted", generated_at: "2026-11-22T01:02:03.000Z" },
    });
    expect(calls.purge).toEqual([
      {
        mode: "apply",
        alias: "writer",
        profile: "m63-a",
        task: "task-1",
        version: 7,
        signal,
        recordEvidence: undefined,
      },
    ]);
    for (const bad of [
      { ...input, mode: "force" },
      { ...input, version: 0 },
      { ...input, version: 1.5 },
      { ...input, task: "" },
      { ...input, extra: true },
    ])
      await expect(run(s, bad)).rejects.toThrow();
    expect(calls.purge).toHaveLength(1);
  }));

it("sends a Token for its alias and refuses an alias it does not hold", () =>
  withScratch("m63-driver", async (root) => {
    const calls = { authorization: null as string | null, purge: [] };
    const s = session(root, calls);
    const request = {
      kind: "request",
      method: "GET",
      segments: ["profiles", "m63-a", "tasks"],
    };
    expect(await run(s, { ...request, bearer: "writer" })).toMatchObject({
      status: 200,
      body: { ok: true },
    });
    expect(calls.authorization).toBe("Bearer writer-token");
    await run(s, request);
    expect(calls.authorization).toBeNull();
    await expect(
      run(s, { ...request, bearer: "writer-token" }),
    ).rejects.toThrow('Unknown credential alias "writer-token"');
    await expect(run(s, { ...request, bearer: "reader" })).rejects.toThrow(
      'Unknown credential alias "reader"',
    );
  }));

it("writes a bound number into a CLI argument as its decimal text and leaves every other word alone", async () => {
  const seen: unknown[] = [];
  const cli = m63CliDriver(async ({ input }) => {
    seen.push(input);
    return { ok: true };
  });
  await cli({
    session: {} as never,
    signal,
    input: { argv: ["revert", 42, "--expected-version", "3"], output: "json" },
  });
  await cli({ session: {} as never, signal, input: { kind: "other" } });
  expect(seen).toEqual([
    { argv: ["revert", "42", "--expected-version", "3"], output: "json" },
    { kind: "other" },
  ]);
});

const clock = (...times: string[]) => {
  const queue = [...times];
  return () => new Date(queue.shift() ?? "1970-01-01T00:00:00.000Z");
};
const stamped = (stamp: string, extra = "") => ({
  exitCode: 0,
  signal: null,
  output: {
    kind: "bytes",
    stdout: {
      encoding: "utf8",
      data: `# Task\n\n- [ ] [P3] t (id: 1, v:3)\n\n- status: open\n- created_at: 2026-11-22T01:00:00.000Z\n- updated_at: ${stamp}\n${extra}`,
    },
    stderr: { encoding: "utf8", data: "" },
  },
});
const stampInput = {
  argv: ["revert", 7, "--expected-version", "2"],
  output: "bytes",
  m63: { stamp: "updated_at" },
};
const within = "2026-11-22T01:00:05.250Z";

it("splits a stamped step's updated_at off the text and proves it lies inside the process interval", async () => {
  const seen: unknown[] = [];
  const cli = m63CliDriver(
    async ({ input }) => {
      seen.push(input);
      return stamped(within) as never;
    },
    clock("2026-11-22T01:00:05.000Z", "2026-11-22T01:00:05.500Z"),
  );
  const observed = (await cli({
    session: {} as never,
    signal,
    input: stampInput as never,
  })) as { output: { stdout: { data: string } }; m63: unknown };
  // The metadata never reaches the CLI; the bound number becomes decimal text.
  expect(seen).toEqual([
    { argv: ["revert", "7", "--expected-version", "2"], output: "bytes" },
  ]);
  expect(observed.output.stdout.data).toBe(
    "# Task\n\n- [ ] [P3] t (id: 1, v:3)\n\n- status: open\n- created_at: 2026-11-22T01:00:00.000Z\n- updated_at: <updated_at>\n",
  );
  expect(observed.m63).toEqual({ stamp: within });
});

it.each([
  ["before the process started", "2026-11-22T01:00:04.999Z"],
  ["after the process ended", "2026-11-22T01:00:05.501Z"],
  ["not an instant", "yesterday"],
  ["empty", ""],
])("refuses a stamp that is %s", async (_, stamp) => {
  const cli = m63CliDriver(
    async () => stamped(stamp) as never,
    clock("2026-11-22T01:00:05.000Z", "2026-11-22T01:00:05.500Z"),
  );
  await expect(
    cli({ session: {} as never, signal, input: stampInput as never }),
  ).rejects.toThrow("outside its process interval");
});

it("takes the interval's own ends as inside, and refuses a missing, a repeated or a non-text stamp", async () => {
  const edge = (stamp: string) =>
    m63CliDriver(
      async () => stamped(stamp) as never,
      clock("2026-11-22T01:00:05.000Z", "2026-11-22T01:00:05.500Z"),
    )({ session: {} as never, signal, input: stampInput as never });
  await expect(edge("2026-11-22T01:00:05.000Z")).resolves.toBeDefined();
  await expect(edge("2026-11-22T01:00:05.500Z")).resolves.toBeDefined();
  const refuse = (observed: unknown, message: string) =>
    expect(
      m63CliDriver(
        async () => observed as never,
        clock("2026-11-22T01:00:05.000Z", "2026-11-22T01:00:05.500Z"),
      )({ session: {} as never, signal, input: stampInput as never }),
    ).rejects.toThrow(message);
  await refuse(
    {
      ...stamped(within),
      output: {
        ...stamped(within).output,
        stdout: { encoding: "utf8", data: "no stamp here\n" },
      },
    },
    "one updated_at line",
  );
  await refuse(
    stamped(within, `- updated_at: ${within}\n`),
    "one updated_at line",
  );
  await refuse(
    { ...stamped(within), output: { kind: "json", value: {} } },
    "UTF-8 text output",
  );
});

it("refuses CLI metadata that names anything but the stamp", async () => {
  const cli = m63CliDriver(async () => ({}) as never);
  for (const m63 of [
    {},
    { stamp: "created_at" },
    { stamp: "updated_at", x: 1 },
    "x",
  ])
    await expect(
      cli({
        session: {} as never,
        signal,
        input: { argv: ["revert", 1], output: "bytes", m63 } as never,
      }),
    ).rejects.toThrow("may only name a stamp");
});

it("restarts only the owned server, refreshes the served contract and keeps ports in evidence", async () => {
  const s = session("fixture", { authorization: null, purge: [] });
  const request = s.request;
  let documents = 0;
  let restarts = 0;
  s.request = (path, options) => {
    if (path === "/openapi.json") documents++;
    return request(path, options);
  };
  s.restartServer = async () => {
    restarts++;
    return { previousPort: 50101, port: 50102 };
  };
  const read = {
    kind: "request",
    method: "GET",
    segments: ["profiles", "m63-a", "tasks"],
  };
  await run(s, read);
  await run(s, read);
  expect(documents).toBe(1);
  const input = { kind: "m63-restart" };
  for (const extra of [{ port: 50105 }, { database: "other" }, { pid: 1 }])
    await expect(run(s, { ...input, ...extra })).rejects.toThrow();
  await expect(
    m63Driver()({ session: s, input, signal: AbortSignal.abort() }),
  ).rejects.toThrow();
  expect(restarts).toBe(0);
  const evidence: unknown[] = [];
  expect(
    await m63Driver()({
      session: s,
      input,
      signal,
      recordEvidence: (raw) => evidence.push(raw),
    }),
  ).toEqual({ restarted: true });
  expect(restarts).toBe(1);
  expect(evidence).toEqual([
    { kind: "m63-restart", previousPort: 50101, port: 50102 },
  ]);
  await run(s, read);
  expect(documents).toBe(2);
});

it("drains clients and refuses overlapping restarts or reuse after a failed stop", async () => {
  const pending = new PendingOperations();
  const streams = new PendingOperations();
  const wait = Promise.withResolvers<void>();
  const order: string[] = [];
  pending.track(
    wait.promise.then(() => order.push("drained")),
    () => true,
  );
  const endpoint = {
    port: 50101,
    serverPid: 100,
    assertOwned() {
      order.push("owned");
    },
    closeStreams() {
      order.push("closed");
    },
  };
  const server = restartableServer(endpoint, {
    signal,
    pending,
    streams,
    async stop() {
      order.push("stop");
      throw new Error("stop failed");
    },
    async start() {
      order.push("start");
      return endpoint;
    },
  });
  const first = server.restartServer();
  await expect(server.restartServer()).rejects.toThrow("No active server");
  expect(order).toEqual(["owned", "closed"]);
  wait.resolve();
  await expect(first).rejects.toThrow("stop failed");
  expect(order).toEqual(["owned", "closed", "drained", "stop"]);
  expect(server.current).toThrow("No active server");
  await server.finish();
});

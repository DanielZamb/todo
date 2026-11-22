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
import { withScratch } from "../src/scratch.ts";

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
      fixture: { referencePath: `${root}/reference.txt` },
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

it("reports whether each named path exists and refuses any path outside the session root", () =>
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
  }));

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

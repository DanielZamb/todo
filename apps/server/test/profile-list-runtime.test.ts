import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import {
  BadRequest,
  InternalError,
  ProfileList,
  QueryRejected,
  Unauthorized,
} from "@todo/contract";
import { DiagnosticEvent } from "@todo/profiler";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { launchServer } from "./fixtures/packaged-process.ts";
import { profileListCredentials } from "./fixtures/profile-list-data.ts";
import {
  deletedSummary,
  liveDirectory,
  liveSummaries,
  team2a,
  team2aDirectory,
  team2bDirectory,
} from "./fixtures/profile-list-expected.ts";

const serverBinary = process.env.TODO_HTTP_TEST_SERVER ?? "";
const seedBinary = process.env.TODO_PROFILE_LIST_SEED ?? "";
const recorderBinary = process.env.TODO_PROFILE_LIST_RECORDER ?? "";
const evidence = process.env.TODO_PROFILE_LIST_EVIDENCE;
const strict = { onExcessProperty: "error" } as const;
const decodeProfiles = Schema.decodeUnknownSync(ProfileList, strict);
const decodeBadRequest = Schema.decodeUnknownSync(BadRequest, strict);
const decodeRawQuery = Schema.decodeUnknownSync(QueryRejected, strict);
const decodeUnauthorized = Schema.decodeUnknownSync(Unauthorized, strict);
const decodeStorage = Schema.decodeUnknownSync(InternalError, strict);
const decodeRecordings = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      events: Schema.Array(DiagnosticEvent),
    }),
  ),
);
const traceId = "98c26fb2-32bd-4b23-a009-12384d789000";
const requestId = "98c26fb2-32bd-4b23-a009-12384d789001";
const actionId = "98c26fb2-32bd-4b23-a009-12384d789002";
const [owner, unscoped, scoped, scopedWrite, revoked, expired, unscopedWrite] =
  profileListCredentials;

function record(value: unknown) {
  if (evidence)
    appendFileSync(evidence, `${JSON.stringify(value)}\n`, { mode: 0o600 });
}

function runFixture(binary: string, mode: string, home: string) {
  const tmp = join(home, "tmp");
  mkdirSync(tmp, { recursive: true, mode: 0o700 });
  const result = spawnSync(binary, [mode], {
    cwd: home,
    env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TMPDIR: tmp },
    encoding: "utf8",
    timeout: 50_000,
  });
  record({
    mode,
    exit: result.status,
    signal: result.signal,
    stdout: result.stdout,
    stderr: result.stderr,
  });
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).toBe("");
  return result.stdout;
}

type Credential = (typeof profileListCredentials)[number];
type Access = Credential | null | "invalid" | "unknown";

async function serve(home: string, use: (port: number) => Promise<void>) {
  const server = launchServer(serverBinary, home);
  try {
    const ready = await server.ready;
    record({ pid: server.child.pid, ready });
    await use(ready.port);
  } finally {
    record({ shutdown: await server.stop() });
  }
}

async function response(
  port: number,
  path: string,
  status: number,
  access: Access,
  headers: Record<string, string> = {},
) {
  const bearer =
    access === "invalid"
      ? "not-a-credential"
      : access === "unknown"
        ? `tok_${"0".repeat(64)}`
        : access?.secret;
  const reply = await fetch(`http://127.0.0.1:${port}${path}`, {
    headers: {
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      ...headers,
    },
    signal: AbortSignal.timeout(15_000),
  });
  const content = await reply.text();
  record({
    path,
    access: typeof access === "string" ? access : access?.label,
    status: reply.status,
    headers: Object.fromEntries(reply.headers),
    content,
  });
  expect(reply.status, `${path} ${content}`).toBe(status);
  expect(reply.headers.get("x-todo-contract-major")).toBe("1");
  expect(reply.headers.get("content-type")).toBe("application/json");
  const body: unknown = JSON.parse(content);
  return { body, content, timing: reply.headers.get("server-timing") };
}

const profiles = "/profiles";
const directory = "/profiles?include_projects=true";
const summaries = "/profiles?include_projects=false";

it.skipIf(!serverBinary || !seedBinary || !recorderBinary)(
  "lists authorized live Profiles on the packaged server with literal counts, orders, query refusals and joined Spans",
  { timeout: 60_000 },
  async () => {
    const home = createScratchDirectory("m65-");
    try {
      runFixture(seedBinary, "seed", home.path);
      await serve(home.path, async (port) => {
        expect(
          decodeProfiles((await response(port, profiles, 200, revoked)).body),
        ).toEqual([deletedSummary]);
      });

      runFixture(seedBinary, "delete", home.path);
      await serve(home.path, async (port) => {
        const openapi = await response(port, "/openapi.json", 200, null);
        expect(Buffer.from(openapi.content)).toEqual(
          readFileSync(
            new URL(import.meta.resolve("@todo/contract/openapi.json")),
          ),
        );
        const ownerDefault = await response(port, profiles, 200, owner, {
          "X-Todo-Trace": traceId,
          "X-Todo-Request": requestId,
          "X-Todo-Action": actionId,
        });
        expect(decodeProfiles(ownerDefault.body)).toEqual(liveSummaries);
        expect(ownerDefault.body).toEqual(liveSummaries);
        expect(ownerDefault.timing).toMatch(/\btodo-auth;dur=\d/);
        expect(ownerDefault.timing).toMatch(/\btodo-db;dur=\d/);
        for (const [path, access, expected] of [
          [directory, owner, liveDirectory],
          [summaries, unscoped, liveSummaries],
          [directory, unscoped, liveDirectory],
          [directory, unscopedWrite, liveDirectory],
          [profiles, scoped, [team2a]],
          [directory, scoped, [team2aDirectory]],
          [directory, scopedWrite, [team2bDirectory]],
        ] as const) {
          const reply = await response(port, path, 200, access);
          expect(decodeProfiles(reply.body)).toEqual(expected);
          expect(reply.body).toEqual(expected);
          if (access !== owner) expect(reply.timing).toBeNull();
        }
        // The seed plants `expired` already past its expiry. The server prunes
        // such a credential on its first cleanup pass, before it serves, as
        // candidate 15's scheduler did (M5-3; scheduler.ts:10 and
        // auth.ts:1089-1102 there), so its bearer is unknown, not expired.
        for (const [access, message] of [
          [null, "invalid_credential"],
          ["invalid", "invalid_credential"],
          ["unknown", "invalid_credential"],
          [expired, "invalid_credential"],
          [revoked, "revoked"],
        ] as const) {
          for (const path of [profiles, directory]) {
            const { body, timing } = await response(port, path, 401, access);
            decodeUnauthorized(body);
            expect(body).toEqual({
              _tag: "Unauthorized",
              message,
              exit_code: 3,
              exit_meaning: "not found or auth missing",
            });
            expect(timing).toBeNull();
          }
        }
        for (const [flag, access] of [
          ["", owner],
          ["bogus", owner],
          ["true&include_projects=false", owner],
          ["false&include_projects=true", owner],
          ["true&include_projects=true", owner],
          ["bad&include_projects=true", owner],
          ["bad", null],
        ] as const) {
          const { body } = await response(
            port,
            `${profiles}?include_projects=${flag}`,
            400,
            access,
          );
          decodeBadRequest(body);
          expect(body).toEqual({
            _tag: "BadRequest",
            message:
              "Invalid request query; check the endpoint schema and retry.",
            exit_code: 2,
            exit_meaning: "validation or usage",
          });
        }
        const unknown = decodeRawQuery(
          (await response(port, `${profiles}?surprise=yes`, 400, owner)).body,
        );
        expect(unknown).toEqual({
          exit_code: 2,
          exit_meaning: "validation or usage",
          generated_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/u),
          code: "invalid_query",
          message: "Unknown query parameter: surprise",
        });
        const invalid = decodeRawQuery(
          (
            await response(
              port,
              `${profiles}?ready=false&surprise=yes`,
              400,
              null,
            )
          ).body,
        );
        expect(invalid).toEqual({
          generated_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/u),
          code: "invalid_args",
          message:
            "ready accepts true only. Use --blocked or --status for another set of Tasks.",
        });
      });

      const events = decodeRecordings(
        JSON.parse(runFixture(recorderBinary, "read", home.path)),
      )
        .flatMap(({ events }) => events)
        .filter((event) => event.name === "span.finished")
        .filter((event) => event.request_id === requestId);
      for (const stage of ["database", "task_materialization"] as const) {
        const [sample, ...extra] = events.filter(
          (span) => span.stage === stage,
        );
        if (!sample) throw new Error(`Missing ${stage} Span`);
        expect(extra).toEqual([]);
        expect(sample).toMatchObject({
          stage,
          trace_id: traceId,
          action_id: actionId,
          request_id: requestId,
          outcome: "completed",
          metadata: { operation: "profiles", statement: "store.read" },
        });
        expect(sample.metadata).toEqual({
          operation: "profiles",
          statement: "store.read",
        });
        expect(sample.duration_ms).toBeGreaterThanOrEqual(0);
      }
      for (const { secret } of profileListCredentials)
        expect(JSON.stringify(events)).not.toContain(secret);

      runFixture(seedBinary, "fault", home.path);
      await serve(home.path, async (port) => {
        const { body } = await response(port, profiles, 500, owner);
        decodeStorage(body);
        expect(body).toEqual({
          _tag: "InternalError",
          message: "Storage operation failed",
          exit_code: 1,
          exit_meaning: "runtime failure",
        });
        expect(
          decodeProfiles((await response(port, directory, 200, scoped)).body),
        ).toEqual([team2aDirectory]);
        const absent = (await response(port, profiles, 401, null)).body;
        expect(decodeUnauthorized(absent).message).toBe("invalid_credential");
      });
    } finally {
      home.remove();
    }
  },
);

import assert from "node:assert/strict";
import type {
  BatchInvariantCheck,
  BatchSideRun,
  PairStepObservation,
} from "../src/m71-offer8-model.ts";
import {
  finalizeBatchPair,
  parsePairCliArgs,
  runIsolatedServerSide,
} from "./m71-pair-runtime.ts";

const BATCH_ID = "batch1-system-auth-openapi";
const { args, initialDigests } = parsePairCliArgs(
  "m71-batch1-system-auth-openapi.ts",
);

async function runBatchSide(
  side: "candidate" | "rewrite",
  binDir: string,
  signal: AbortSignal,
  groups: { pgid: number; remaining: number; unreaped: number }[],
  ports: number[],
): Promise<BatchSideRun> {
  return runIsolatedServerSide(
    side,
    binDir,
    "b1",
    signal,
    groups,
    ports,
    async (ctx) => {
      const steps: PairStepObservation[] = [];
      const invariants: BatchInvariantCheck[] = [];

      await ctx.initProfile("work", true);

      // 1. system.health (public, unauthenticated)
      const health = await ctx.request("/health", "GET");
      steps.push({
        id: "health-public",
        method: "GET",
        path: "/health",
        status: health.status,
        contentType: health.contentType ?? undefined,
        body: health.body,
      });
      const ver = await ctx.runServerBin(["--version"], {
        TODO_HOME: ctx.env.HOME,
      });
      const healthRec =
        health.body && typeof health.body === "object"
          ? (health.body as Record<string, unknown>)
          : {};
      const verLine = ver.stdout.trim();
      const buildInVer = verLine.match(/build=([^\s]+)/)?.[1] ?? "";
      const contractInVer = verLine.match(/contract=([^\s]+)/)?.[1] ?? "";
      invariants.push({
        id: "health-matches-server-version",
        passed:
          health.status === 200 &&
          healthRec.service === "todo-server" &&
          healthRec.build === buildInVer &&
          healthRec.contract === contractInVer,
        detail: `service=${String(healthRec.service)} build=${String(healthRec.build)} vs ${buildInVer}`,
      });

      // 2. http.openapi.serving (public GET /openapi.json, omits self)
      const openapi = await ctx.request("/openapi.json", "GET");
      const doc =
        openapi.body && typeof openapi.body === "object"
          ? (openapi.body as {
              readonly openapi?: string;
              readonly paths?: Record<string, Record<string, unknown>>;
            })
          : {};
      const omitsSelf =
        doc.paths !== undefined && doc.paths["/openapi.json"] === undefined;
      steps.push({
        id: "openapi-serving-meta",
        method: "GET",
        path: "/openapi.json",
        status: openapi.status,
        contentType: openapi.contentType ?? undefined,
        body: {
          hasOpenapiVersion: typeof doc.openapi === "string",
          hasHealthPath: Boolean(doc.paths?.["/health"]?.get),
          omitsSelf,
        },
      });
      invariants.push({
        id: "openapi-json-valid-self-omitted",
        passed:
          openapi.status === 200 &&
          (openapi.contentType ?? "").startsWith("application/json") &&
          typeof doc.openapi === "string" &&
          omitsSelf,
        detail: `status=${openapi.status} contentType=${openapi.contentType} omitsSelf=${String(omitsSelf)}`,
      });

      // 3. signIn.signIn: valid session, wrong passphrase, repeated wrong failures -> 429 locked_until
      const okSignIn = await ctx.request("/auth/sessions", "POST", undefined, {
        passphrase: ctx.passphrase,
      });
      assert.equal(okSignIn.status, 200);
      steps.push({
        id: "signin-valid",
        method: "POST",
        path: "/auth/sessions",
        status: okSignIn.status,
        body: okSignIn.body,
      });

      const wrong = await ctx.request("/auth/sessions", "POST", undefined, {
        passphrase: "wrong-passphrase-1",
      });
      steps.push({
        id: "signin-wrong-1",
        method: "POST",
        path: "/auth/sessions",
        status: wrong.status,
        body: wrong.body,
      });

      let lockedStatus = 0;
      let lockedBody: unknown = null;
      for (let attempt = 2; attempt <= 20; attempt++) {
        const failRes = await ctx.request("/auth/sessions", "POST", undefined, {
          passphrase: `wrong-passphrase-${attempt}`,
        });
        if (failRes.status === 429) {
          lockedStatus = failRes.status;
          lockedBody = failRes.body;
          break;
        }
      }
      const lockedRec =
        lockedBody && typeof lockedBody === "object"
          ? (lockedBody as Record<string, unknown>)
          : {};
      const lockedUntil =
        typeof lockedRec.locked_until === "string"
          ? lockedRec.locked_until
          : "";
      invariants.push({
        id: "signin-lockout-429-locked-until",
        passed:
          lockedStatus === 429 &&
          lockedUntil.length > 0 &&
          Number.isFinite(Date.parse(lockedUntil)),
        detail: `status=${lockedStatus} locked_until=${lockedUntil}`,
      });
      steps.push({
        id: "signin-locked-429",
        method: "POST",
        path: "/auth/sessions",
        status: lockedStatus,
        body: lockedBody,
      });

      // Valid passphrase must also be refused while locked out
      const whileLocked = await ctx.request(
        "/auth/sessions",
        "POST",
        undefined,
        {
          passphrase: ctx.passphrase,
        },
      );
      steps.push({
        id: "signin-valid-while-locked",
        method: "POST",
        path: "/auth/sessions",
        status: whileLocked.status,
        body: whileLocked.body,
      });

      return {
        batchId: BATCH_ID,
        side,
        steps,
        sse: [],
        cli: [],
        invariants,
      };
    },
  );
}

const signal = AbortSignal.timeout(90_000);
const groups: { pgid: number; remaining: number; unreaped: number }[] = [];
const ports: number[] = [];

const candidate = await runBatchSide(
  "candidate",
  args.candidateDir,
  signal,
  groups,
  ports,
);
const rewrite = await runBatchSide(
  "rewrite",
  args.rewriteDir,
  signal,
  groups,
  ports,
);

finalizeBatchPair(args, initialDigests, candidate, rewrite, groups, ports);

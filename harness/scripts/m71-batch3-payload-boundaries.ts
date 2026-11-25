import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { sandboxExec } from "../src/isolation.ts";
import {
  type BatchInvariantCheck,
  type BatchSideRun,
  type PairStepObservation,
} from "../src/m71-offer8-model.ts";
import { type GroupEvidence, runGroupBytes } from "../src/process-group.ts";
import {
  finalizeBatchPair,
  parsePairCliArgs,
  runIsolatedServerSide,
} from "./m71-pair-runtime.ts";

const BATCH_ID = "batch3-payload-boundaries";
const payloadClient = fileURLToPath(
  new URL("./m71-payload-client.ts", import.meta.url),
);
const BODY_LIMIT = 29_360_128; // 28 MiB
const PNG_LIMIT = 20_971_520; // 20 MiB

const { args, initialDigests } = parsePairCliArgs(
  "m71-batch3-payload-boundaries.ts",
);

async function runSide(
  side: "candidate" | "rewrite",
  binDir: string,
  signal: AbortSignal,
  groups: { pgid: number; remaining: number; unreaped: number }[],
  ports: number[],
): Promise<BatchSideRun> {
  const onGroupExit: GroupEvidence = (pgid, remaining, unreaped) => {
    groups.push({ pgid, remaining, unreaped });
    assert.equal(remaining + unreaped, 0);
  };

  return runIsolatedServerSide(
    side,
    binDir,
    "b3",
    signal,
    groups,
    ports,
    async (ctx) => {
      const steps: PairStepObservation[] = [];
      const invariants: BatchInvariantCheck[] = [];

      await ctx.initProfile("work", true);
      const owner = await ctx.signIn(ctx.passphrase);

      const created = await ctx.request("/profiles/work/tasks", "POST", owner, {
        title: "Payload host task",
      });
      assert.equal(created.status, 200);
      const taskId = (created.body as { id: string }).id;

      const callPayloadClient = async (input: Record<string, unknown>) => {
        const res = await runGroupBytes(
          [
            sandboxExec,
            "-f",
            ctx.profile,
            process.execPath,
            payloadClient,
            String(ctx.port),
          ],
          {
            cwd: ctx.root,
            env: ctx.env,
            stdin: JSON.stringify(input),
            timeoutMs: 45_000,
            signal,
            evidence: onGroupExit,
          },
        );
        assert.equal(
          res.exitCode,
          0,
          `payload client failed: ${res.stderrBytes.toString("utf8")}`,
        );
        return JSON.parse(res.stdoutBytes.toString("utf8")) as Record<
          string,
          unknown
        >;
      };

      // --- 1. http.request-body.limit: 29,360,128 vs 29,360,129 (fixed + chunked) ---
      for (const framing of ["fixed", "chunked"] as const) {
        const exact = await callPayloadClient({
          mode: "body-limit",
          path: "/profiles/work/tasks",
          bearer: owner,
          totalBytes: BODY_LIMIT,
          framing,
        });
        steps.push({
          id: `body-limit-pass-${framing}`,
          method: "POST",
          path: "/profiles/work/tasks",
          status: Number(exact.status),
          body: { reachedApp: Number(exact.status) !== 413 },
        });
        invariants.push({
          id: `body-exact-limit-reaches-app-${framing}`,
          passed: Number(exact.status) !== 413 && Number(exact.status) === 200,
          detail: `framing=${framing} status=${String(exact.status)}`,
        });

        const over = await callPayloadClient({
          mode: "body-limit",
          path: "/profiles/work/tasks",
          bearer: owner,
          totalBytes: BODY_LIMIT + 1,
          framing,
        });
        steps.push({
          id: `body-limit-413-${framing}`,
          method: "POST",
          path: "/profiles/work/tasks",
          status: Number(over.status),
          body: { responseBytes: Number(over.responseBytes) },
        });
        invariants.push({
          id: `body-over-limit-413-empty-${framing}`,
          passed: Number(over.status) === 413 && Number(over.responseBytes) === 0,
          detail: `framing=${framing} status=${String(over.status)} bytes=${String(over.responseBytes)}`,
        });
      }

      // --- 2. http.operation.tasks.uploadattachment: 20,971,520 vs 20,971,521 decoded bytes + format checks ---
      const smallUp = await callPayloadClient({
        mode: "upload-png",
        path: `/profiles/work/tasks/${taskId}/attachments/upload`,
        bearer: owner,
        fromVersion: 1,
        fileName: "tiny.png",
        mimeType: "image/png",
        pngBytes: 256,
        label: "Tiny preview",
      });
      steps.push({
        id: "upload-small-png",
        method: "POST",
        path: `/profiles/work/tasks/${taskId}/attachments/upload`,
        status: Number(smallUp.status),
        body: smallUp.body,
      });

      const exactUp = await callPayloadClient({
        mode: "upload-png",
        path: `/profiles/work/tasks/${taskId}/attachments/upload`,
        bearer: owner,
        fromVersion: 2,
        fileName: "exact-20mib.png",
        mimeType: "image/png",
        pngBytes: PNG_LIMIT,
        label: "Exact limit",
      });
      steps.push({
        id: "upload-exact-20mib-png",
        method: "POST",
        path: `/profiles/work/tasks/${taskId}/attachments/upload`,
        status: Number(exactUp.status),
        body: exactUp.body,
      });
      invariants.push({
        id: "upload-exact-20mib-accepted",
        passed: Number(exactUp.status) === 200,
        detail: `status=${String(exactUp.status)}`,
      });

      const overUp = await callPayloadClient({
        mode: "upload-png",
        path: `/profiles/work/tasks/${taskId}/attachments/upload`,
        bearer: owner,
        fromVersion: 3,
        fileName: "over-20mib.png",
        mimeType: "image/png",
        pngBytes: PNG_LIMIT + 1,
      });
      steps.push({
        id: "upload-over-20mib-png",
        method: "POST",
        path: `/profiles/work/tasks/${taskId}/attachments/upload`,
        status: Number(overUp.status),
        body: overUp.body,
      });
      invariants.push({
        id: "upload-over-20mib-refused",
        passed: Number(overUp.status) === 400 || Number(overUp.status) === 413,
        detail: `status=${String(overUp.status)}`,
      });

      const badMime = await callPayloadClient({
        mode: "upload-png",
        path: `/profiles/work/tasks/${taskId}/attachments/upload`,
        bearer: owner,
        fromVersion: 3,
        fileName: "notes.txt",
        mimeType: "text/plain",
        rawDataBase64: Buffer.from("plain text", "utf8").toString("base64"),
      });
      steps.push({
        id: "upload-disallowed-mime",
        method: "POST",
        path: `/profiles/work/tasks/${taskId}/attachments/upload`,
        status: Number(badMime.status),
        body: badMime.body,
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

const signal = AbortSignal.timeout(120_000);
const groups: { pgid: number; remaining: number; unreaped: number }[] = [];
const ports: number[] = [];

const candidate = await runSide("candidate", args.candidateDir, signal, groups, ports);
const rewrite = await runSide("rewrite", args.rewriteDir, signal, groups, ports);

finalizeBatchPair(args, initialDigests, candidate, rewrite, groups, ports);

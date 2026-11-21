import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import { failAfterCleanup, withCleanup } from "../cleanup-error.mjs";
import { contentType, isJsonMedia } from "../http/document.ts";
import { sandboxExec } from "../isolation.ts";
import { requireSupervisorPort } from "../listener.ts";
import {
  type GroupEvidence,
  startGroup,
  stopGroup,
  untilAborted,
} from "../process-group.ts";
import { ScratchCleanupRefused } from "../scratch.ts";
import { readClientOutput, readRefusal } from "./client-output.ts";
import { readFrames, type SseRead } from "./frames.ts";

const client = fileURLToPath(
  new URL("../../scripts/sse-client.ts", import.meta.url),
);
const json = Schema.decodeUnknownSync(Schema.Json);

type Handshake = { status: number; headers: Headers };
export type SseEvidence =
  | { kind: "started"; pgid: number; port: number; elapsedMs: number }
  | {
      kind: "handshake";
      status: number;
      headers: readonly (readonly [string, string])[];
      elapsedMs: number;
    }
  | { kind: "bytes"; base64: string; elapsedMs: number }
  | {
      kind: "stopped";
      pgid: number;
      remaining: number;
      unreaped: number;
      exitCode: number | null;
      signal: string | null;
      elapsedMs: number;
    };

export type SseOptions = {
  headers?: HeadersInit;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBufferedBytes?: number;
  onEvidence?: (evidence: SseEvidence) => void;
};

export type SseStream = {
  read(): Promise<SseRead>;
  close(): Promise<void>;
};

export type SseOpen = Handshake &
  (
    | { kind: "stream"; stream: SseStream }
    | { kind: "response"; body: Schema.Json }
  );

type Connection = {
  root: string;
  env: Record<string, string>;
  profile: string;
  port: number;
  path: string;
  options: SseOptions | undefined;
  signal: AbortSignal;
  evidence: GroupEvidence | undefined;
  trackCleanup: (closed: Promise<void>) => void;
};

export function startSseConnection({
  root,
  env,
  profile,
  port,
  path,
  options,
  signal,
  evidence,
  trackCleanup,
}: Connection): Promise<SseOpen> {
  requireSupervisorPort(port);
  const timeoutMs = options?.timeoutMs ?? 20_000;
  const limit = options?.maxBufferedBytes ?? 1024 * 1024;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000)
    throw new Error("SSE deadline must be between 1 and 60000 ms");
  if (!Number.isInteger(limit) || limit < 1 || limit > 16 * 1024 * 1024)
    throw new Error("SSE buffer limit must be between 1 byte and 16 MiB");

  const lifetime = new AbortController();
  const active = AbortSignal.any([
    lifetime.signal,
    signal,
    AbortSignal.timeout(timeoutMs),
    ...(options?.signal ? [options.signal] : []),
  ]);
  active.throwIfAborted();
  const headers = new Headers(options?.headers);
  headers.set("accept", "text/event-stream");
  const elapsed = performance.now();
  const elapsedMs = () => performance.now() - elapsed;
  const child = startGroup(
    [sandboxExec, "-f", profile, process.execPath, client, String(port)],
    {
      cwd: root,
      env,
      stdin: JSON.stringify({
        path,
        headers: [...headers],
        maxBufferedBytes: limit,
      }),
      streamStdout: true,
    },
  );

  const closed = reap();
  trackCleanup(closed);
  function close() {
    lifetime.abort(new Error("SSE connection closed"));
    return closed;
  }

  async function reap() {
    return withCleanup(
      async () => {
        try {
          await untilAborted(active, () => child.exited);
        } catch (cause) {
          if (!active.aborted || cause !== active.reason) throw cause;
        }
      },
      () => {
        if (active.aborted) child.stdoutStream?.destroy();
      },
      async () => {
        const members = await stopGroup(
          child.pgid,
          evidence,
          () => child.running,
        ).catch((cause) => {
          throw new ScratchCleanupRefused(
            `Preserved scratch root ${root}: SSE client group cleanup failed`,
            { cause },
          );
        });
        if (child.pgid === undefined || !members) return;
        const status = await child.exited;
        options?.onEvidence?.({
          kind: "stopped",
          pgid: child.pgid,
          ...members,
          ...status,
          elapsedMs: elapsedMs(),
        });
      },
    );
  }

  async function requireCleanExit() {
    const status = await untilAborted(active, () => child.exited);
    if (status.exitCode !== 0)
      throw new Error(
        `Sandboxed SSE client exited with ${status.exitCode ?? status.signal}: ${child.stderr}`,
      );
  }

  return open();
  async function open(): Promise<SseOpen> {
    try {
      if (child.pgid !== undefined)
        options?.onEvidence?.({
          kind: "started",
          pgid: child.pgid,
          port,
          elapsedMs: elapsedMs(),
        });
      if (!child.stdoutStream) throw new Error("SSE client has no output pipe");
      const stdout = child.stdoutStream;
      const output = await untilAborted(active, () => readClientOutput(stdout));
      if (!output) {
        await requireCleanExit();
        throw new Error("SSE client ended before the handshake");
      }
      const { status, body } = output;
      const responseHeaders = new Headers(
        output.headers.map(([key, value]) => [key, value]),
      );
      const handshake = { status, headers: responseHeaders };
      options?.onEvidence?.({
        kind: "handshake",
        status,
        headers: output.headers,
        elapsedMs: elapsedMs(),
      });
      async function* capture() {
        for await (const chunk of body) {
          options?.onEvidence?.({
            kind: "bytes",
            base64: chunk.toString("base64"),
            elapsedMs: elapsedMs(),
          });
          yield chunk;
        }
      }
      const type = contentType(handshake);
      if (status !== 200) {
        const bytes = await untilAborted(active, () =>
          readRefusal(capture(), limit),
        );
        await requireCleanExit();
        if (!bytes) throw new Error(`SSE response body exceeds ${limit} bytes`);
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        const responseBody =
          type && isJsonMedia(type) ? json(JSON.parse(text)) : text;
        await closed;
        return {
          kind: "response",
          ...handshake,
          body: responseBody,
        };
      }
      if (type !== "text/event-stream") {
        await requireCleanExit();
        throw new Error("SSE HTTP 200 requires text/event-stream");
      }

      const frames = readFrames(
        capture(),
        limit,
        headers.get("last-event-id") ?? "",
      );
      let reading = false;
      async function read(): Promise<SseRead> {
        if (reading)
          throw new Error("SSE connection already has a pending read");
        reading = true;
        try {
          const next = await untilAborted(active, () => frames.next());
          if (!next.done) return next.value;
          await requireCleanExit();
          await closed;
          return { kind: "end" };
        } catch (cause) {
          return await failAfterCleanup(cause, close);
        } finally {
          reading = false;
        }
      }
      return { kind: "stream", ...handshake, stream: { read, close } };
    } catch (cause) {
      return await failAfterCleanup(cause, close);
    }
  }
}

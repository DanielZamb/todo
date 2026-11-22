import { Database } from "bun:sqlite";
import { expect } from "@effect/vitest";

export { provision } from "./discover-http.ts";
export {
  binary,
  type Http,
  type Manifest,
  plant,
  snapshotFixture,
} from "./snapshot-http.ts";

/** One read-only query on the server's database, from outside the server. */
export function query<Row = Record<string, unknown>>(
  database: string,
  sql: string,
  ...bindings: (string | number)[]
) {
  const db = new Database(database, { readonly: true, strict: true });
  try {
    return db.query(sql).all(...bindings) as Row[];
  } finally {
    db.close(true);
  }
}

export const maxSeq = (database: string) =>
  query<{ seq: number }>(
    database,
    "SELECT coalesce(max(seq), 0) AS seq FROM op_log",
  )[0]?.seq ?? 0;

/** Operation log rows after `seq`, with the fields a Profile deletion writes. */
export const rowsAfter = (database: string, seq: number) =>
  query<{
    seq: number;
    actor: string;
    profile: string | null;
    outcome: string;
    reason: string | null;
    kind: string;
    action: string | null;
    detail: string | null;
    event: string;
  }>(
    database,
    `SELECT seq, actor, profile, outcome, reason, event,
       json_extract(event, '$.kind') AS kind,
       json_extract(event, '$.action') AS action,
       json_extract(event, '$.detail') AS detail
     FROM op_log WHERE seq > ? ORDER BY seq`,
    seq,
  );

export type Frame = {
  readonly id: string | undefined;
  readonly event: string | undefined;
  readonly data: unknown;
  readonly raw: string;
};

function frames(text: string): Frame[] {
  return text
    .split("\n\n")
    .filter((part) => part.length > 0)
    .map((raw) => {
      const lines = raw.split("\n");
      const field = (name: string) =>
        lines
          .find((line) => line.startsWith(`${name}: `))
          ?.slice(name.length + 2);
      const data = field("data");
      return {
        id: field("id"),
        event: field("event"),
        data: data === undefined ? undefined : JSON.parse(data),
        raw,
      };
    });
}

/** A stream read for at most `ms`, split into its frames. A refusal is not JSON frames: `text` has it. */
export async function readStream(
  port: number,
  path: string,
  credential: string | null,
  options: { lastEventId?: number; ms?: number } = {},
) {
  const controller = new AbortController();
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    headers: {
      ...(credential === null ? {} : { authorization: `Bearer ${credential}` }),
      accept: "text/event-stream",
      ...(options.lastEventId === undefined
        ? {}
        : { "last-event-id": String(options.lastEventId) }),
    },
    signal: controller.signal,
  });
  let text = "";
  let ended = false;
  const timer = setTimeout(() => controller.abort(), options.ms ?? 1500);
  try {
    const reader = response.body?.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const chunk = await reader?.read();
      if (!chunk || chunk.done) {
        ended = true;
        break;
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch (error) {
    if (!(error instanceof Error && error.name === "AbortError")) throw error;
  } finally {
    clearTimeout(timer);
  }
  const streamed = response.headers
    .get("content-type")
    ?.startsWith("text/event-stream");
  return {
    status: response.status,
    ended,
    text,
    frames: streamed ? frames(text) : [],
    json: streamed || text === "" ? undefined : (JSON.parse(text) as unknown),
  };
}

/** Starts a stream and returns the promise of its read, after it is open. */
export function openStream(
  port: number,
  path: string,
  credential: string | null,
  options: { lastEventId?: number; ms?: number } = {},
) {
  const read = readStream(port, path, credential, options);
  void read.catch(() => undefined);
  return read;
}

export const settle = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

export function expectedTaskIdsAscending(ids: readonly string[]) {
  return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export const unauthorized = (message: string) => ({
  _tag: "Unauthorized",
  message,
  exit_code: 3,
  exit_meaning: "not found or auth missing",
});
export const forbidden = (message: string) => ({
  _tag: "Forbidden",
  message,
  exit_code: 3,
  exit_meaning: "not found or auth missing",
});
export const profileNotFound = (message: string) => ({
  exit_code: 3,
  exit_meaning: "not found or auth missing",
  generated_at: expect.any(String),
  code: "not_found",
  message,
});
export const badRequest = (what: "query" | "payload") => ({
  _tag: "BadRequest",
  message: `Invalid request ${what}; check the endpoint schema and retry.`,
  exit_code: 2,
  exit_meaning: "validation or usage",
});
export const storageFailure = {
  _tag: "InternalError",
  message: "Storage operation failed",
  exit_code: 1,
  exit_meaning: "runtime failure",
};

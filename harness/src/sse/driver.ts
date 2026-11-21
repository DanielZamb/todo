import { Schema } from "effect";
import type { Candidate15Session } from "../candidate15-session.ts";
import {
  failAfterCleanup,
  OperationCleanupFailure,
} from "../cleanup-error.mjs";
import {
  findRoute,
  matchResponse,
  requestPath,
  validateResponseHeaders,
} from "../http/document.ts";
import { servedDocument } from "../http/driver.ts";
import {
  readPath,
  readRequestHeaders,
  requestHeaderFields,
  requestPathFields,
} from "../http/request.ts";
import { validateSchema } from "../http/schema.ts";
import type { ScenarioDriver } from "../scenario-runner.ts";
import type { SseEvidence, SseStream } from "./connection.ts";
import { compileStream } from "./schema.ts";

export type SseSession = Pick<Candidate15Session, "openSse" | "request">;
type OpenStream = {
  connection: SseStream;
  validate: ReturnType<typeof compileStream>;
};

const decodeInput = Schema.decodeUnknownSync(
  Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("open"),
      stream: Schema.NonEmptyString,
      ...requestPathFields,
      ...requestHeaderFields,
      timeoutMs: Schema.optionalKey(Schema.Int),
      maxBufferedBytes: Schema.optionalKey(Schema.Int),
    }),
    Schema.Struct({
      kind: Schema.Literals(["read", "close"]),
      stream: Schema.NonEmptyString,
    }),
  ]),
  { onExcessProperty: "error" },
);

const observedHeaders = [
  "content-type",
  "cache-control",
  "x-todo-contract-major",
];

export function sseDriver(
  onEvidence?: (stream: string, evidence: SseEvidence) => void,
): ScenarioDriver<SseSession> {
  const sessions = new WeakMap<SseSession, Map<string, OpenStream>>();
  const validators = new WeakMap<
    Parameters<typeof compileStream>[0],
    ReturnType<typeof compileStream>
  >();
  return async ({ session, input, signal }) => {
    let step: ReturnType<typeof decodeInput>;
    try {
      step = decodeInput(input);
    } catch {
      throw new Error("Invalid SSE Driver input");
    }
    let streams = sessions.get(session);
    if (!streams) {
      streams = new Map();
      sessions.set(session, streams);
    }
    const stream = streams.get(step.stream);
    if (step.kind === "open") {
      if (stream) throw new Error("SSE stream is already open");
      const path = readPath(step.path, step.segments);
      const pathname = requestPath(path);
      const requestHeaders = readRequestHeaders(step);
      const api = await servedDocument(session, signal);
      const route = findRoute(api.routes, pathname);
      const operation = route?.operations.get("GET");
      if (!operation)
        throw new Error(`GET ${path}: no declared OpenAPI operation`);
      const result = await session.openSse(path, {
        signal,
        headers: requestHeaders,
        ...(step.timeoutMs !== undefined && { timeoutMs: step.timeoutMs }),
        ...(step.maxBufferedBytes !== undefined && {
          maxBufferedBytes: step.maxBufferedBytes,
        }),
        ...(onEvidence && {
          onEvidence: (item) => onEvidence(step.stream, item),
        }),
      });
      const headers: Record<string, string> = {};
      for (const name of observedHeaders) {
        const value = result.headers.get(name);
        if (value !== null) headers[name] = value;
      }
      const handshake = { kind: result.kind, status: result.status, headers };
      try {
        const { plan, schema } = matchResponse(operation, result);
        validateResponseHeaders(plan, result);
        if (result.kind === "response") {
          if (schema === "stream")
            throw new Error("/contentType: expected an open SSE stream");
          if (schema) validateSchema(schema, result.body, "/body");
          else if (result.body !== "")
            throw new Error("/body: unexpected content");
          return { ...handshake, body: result.body };
        }
        if (schema !== "stream" || !plan.stream)
          throw new Error(
            "/contentType: response does not declare an SSE stream",
          );
        let validate = validators.get(plan.stream);
        if (!validate) {
          validate = compileStream(plan.stream, api);
          validators.set(plan.stream, validate);
        }
        streams.set(step.stream, { connection: result.stream, validate });
        return handshake;
      } catch (cause) {
        const error = new Error(
          `GET ${path} HTTP ${result.status}: ${cause instanceof Error ? cause.message : String(cause)}`,
          { cause },
        );
        if (result.kind === "stream")
          return failAfterCleanup(error, () => result.stream.close());
        throw error;
      }
    }
    if (!stream) throw new Error("SSE stream is not open");
    if (step.kind === "read") {
      try {
        const observation = await stream.connection.read();
        if (observation.kind === "end") return observation;
        stream.validate(observation);
        const { kind, frame, lastEventId } = observation;
        return { kind, frame, lastEventId };
      } catch (cause) {
        streams.delete(step.stream);
        if (cause instanceof OperationCleanupFailure) throw cause;
        return failAfterCleanup(cause, () => stream.connection.close());
      }
    }
    await stream.connection.close();
    streams.delete(step.stream);
    return { kind: "closed" };
  };
}

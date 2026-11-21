import { Schema } from "effect";
import {
  DiagnosticActionId,
  DiagnosticRequestId,
  DiagnosticTraceId,
} from "./vocabulary.ts";

export const traceHeaders = {
  trace: "X-Todo-Trace",
  request: "X-Todo-Request",
  action: "X-Todo-Action",
} as const;

const decodeTrace = Schema.decodeUnknownOption(DiagnosticTraceId);
const decodeRequest = Schema.decodeUnknownOption(DiagnosticRequestId);
const decodeAction = Schema.decodeUnknownOption(DiagnosticActionId);

export function readTraceJoins(headers: Pick<Headers, "get">) {
  const trace = decodeTrace(headers.get(traceHeaders.trace));
  const request = decodeRequest(headers.get(traceHeaders.request));
  const action = decodeAction(headers.get(traceHeaders.action));
  return {
    ...(trace._tag === "Some" && { trace_id: trace.value }),
    ...(request._tag === "Some" && { request_id: request.value }),
    ...(action._tag === "Some" && { action_id: action.value }),
  };
}

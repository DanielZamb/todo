import { Schema } from "effect";
import type { Candidate15Session } from "../candidate15-session.ts";
import type { ScenarioDriver } from "../scenario-runner.ts";
import {
  findRoute,
  isJsonMedia,
  loadOpenApi,
  matchResponse,
  observedContractHeaders,
  openApiPath,
  requestPath,
  validateResponseHeaders,
} from "./document.ts";
import { readHttpInput } from "./request.ts";
import { validateSchema } from "./schema.ts";

export type HttpSession = Pick<Candidate15Session, "request">;
const decodeJson = Schema.decodeUnknownSync(Schema.Json);
const documents = new WeakMap<
  HttpSession,
  Promise<Awaited<ReturnType<typeof loadOpenApi>>>
>();

export function servedDocument(session: HttpSession, signal: AbortSignal) {
  const cached = documents.get(session);
  if (cached) return cached;
  const pending = session
    .request(openApiPath, { method: "GET", signal })
    .then(loadOpenApi);
  documents.set(session, pending);
  void pending.catch(() => documents.delete(session));
  return pending;
}

async function responseBody(response: Response, type: string | null) {
  if (type === null) {
    if ((await response.arrayBuffer()).byteLength !== 0)
      throw new Error("/body: unexpected content");
    return null;
  }
  const bytes = await response.arrayBuffer();
  const text = new TextDecoder("utf-8", { fatal: true });
  try {
    const body = text.decode(bytes);
    return isJsonMedia(type) ? decodeJson(JSON.parse(body)) : body;
  } catch {
    throw new Error(`/body: invalid ${type} body`);
  }
}

export const httpDriver: ScenarioDriver<HttpSession> = async ({
  session,
  input,
  signal,
}) => {
  const step = readHttpInput(input);
  if (step.kind === "openapi") {
    const api = await servedDocument(session, signal);
    return {
      status: 200,
      contentType: api.contentType,
      headers: api.headers,
      body: api.document,
      operations: api.catalog,
      sha256: api.sha256,
    };
  }

  const pathname = requestPath(step.path);
  const request = `${step.method} ${step.path}`;
  if (pathname === openApiPath && step.method === "GET")
    throw new Error(
      `${request}: use the openapi step for the publication route`,
    );
  const api = await servedDocument(session, signal);
  const route = findRoute(api.routes, pathname);
  const operation = route?.operations.get(step.method);
  if (step.kind === "absent") {
    if (operation)
      throw new Error(`${request}: operation is present in OpenAPI`);
    const response = await session.request(step.path, {
      method: step.method,
      signal,
    });
    if (response.status !== 404)
      throw new Error(
        `${request} HTTP ${response.status}: expected 404 for absent operation`,
      );
    return {
      status: response.status,
      headers: observedContractHeaders(response),
      operation: null,
    };
  }
  if (!route || !operation)
    throw new Error(`${request}: no declared OpenAPI operation`);

  const response = await session.request(step.path, {
    ...step.options,
    method: step.method,
    signal,
  });
  const context = `${request}${pathname === route.template ? "" : ` (${route.template})`} HTTP ${response.status}`;
  try {
    const { plan, type, schema } = matchResponse(operation, response);
    if (schema === "stream")
      throw new Error("/contentType: use the SSE Driver");
    const body = await responseBody(response, type);
    if (schema) validateSchema(schema, body, "/body");
    return {
      status: response.status,
      contentType: type,
      headers: validateResponseHeaders(plan, response),
      body,
    };
  } catch (cause) {
    throw new Error(
      `${context} ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
};

import { createHash } from "node:crypto";
import { Schema } from "effect";
import {
  fields,
  schemaCompiler,
  schemaNode,
  validateSchema,
} from "./schema.ts";

export const openApiPath = "/openapi.json";
export const methods = [
  "GET",
  "PUT",
  "POST",
  "DELETE",
  "OPTIONS",
  "HEAD",
  "PATCH",
  "TRACE",
] as const;
type Method = (typeof methods)[number];

const nonEmpty = Schema.String.check(Schema.isNonEmpty());
const header = Schema.Struct({
  required: Schema.optional(Schema.Boolean),
  description: Schema.optional(Schema.String),
  deprecated: Schema.optional(Schema.Boolean),
  schema: schemaNode,
});
const response = Schema.Struct({
  description: nonEmpty,
  headers: Schema.optional(Schema.Record(Schema.String, header)),
  content: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        schema: schemaNode,
        "x-effect-stream": Schema.optional(fields),
      }),
    ),
  ),
});
const operation = Schema.Struct({
  operationId: Schema.optional(nonEmpty),
  responses: Schema.Record(Schema.String, response),
});
const document = Schema.Struct({
  openapi: Schema.String.check(Schema.isPattern(/^3\.1\.\d+$/u)),
  info: Schema.Struct({ title: nonEmpty, version: nonEmpty }),
  paths: Schema.Record(Schema.String, fields),
  components: Schema.optional(
    Schema.Struct({
      schemas: Schema.optional(Schema.Record(Schema.String, schemaNode)),
    }),
  ),
});

const readDocument = Schema.decodeUnknownSync(document);
const readOperation = Schema.decodeUnknownSync(operation);
const readJson = Schema.decodeUnknownSync(Schema.Json);
const templateSegment = /^\{[^/{}]+\}$/u;
const pathItemFields = new Set([
  "summary",
  "description",
  "servers",
  "parameters",
]);
const statusKey = /^(?:[1-5](?:[0-9]{2}|XX)|default)$/u;
const mediaType = /^[a-z0-9!#$%&'+.^_`|~-]+\/[a-z0-9!#$%&'+.^_`|~-]+$/u;

type ResponsePlan = {
  headers: ReadonlyMap<
    string,
    {
      required: boolean;
      schema: Schema.Top;
    }
  >;
  content: ReadonlyMap<string, Schema.Top | "stream">;
  stream?: NonNullable<typeof response.Type.content>[string];
};
type Route = {
  template: string;
  segments: readonly string[];
  operations: ReadonlyMap<Method, ReadonlyMap<string, ResponsePlan>>;
};

export function contentType(response: Pick<Response, "headers">) {
  return (
    response.headers
      .get("content-type")
      ?.split(";", 1)[0]
      ?.trim()
      .toLowerCase() ?? null
  );
}

export function isJsonMedia(type: string) {
  return type === "application/json" || type.endsWith("+json");
}

export function requestPath(path: string) {
  const pathname = path.split("?", 1)[0];
  const base = "http://127.0.0.1";
  const url = new URL(path, base);
  if (
    !pathname?.startsWith("/") ||
    path.includes("#") ||
    url.origin !== base ||
    url.pathname !== pathname
  )
    throw new Error("HTTP Driver requires an unambiguous origin-relative path");
  return pathname;
}

function pathSegments(template: string) {
  const concrete = template.replace(/\{[^/{}]+\}/gu, "parameter");
  if (requestPath(concrete) !== concrete)
    throw new Error(`Invalid OpenAPI path template ${template}`);
  const segments = template.split("/");
  for (const segment of segments) {
    if (/[{}]/u.test(segment) && !templateSegment.test(segment))
      throw new Error(`Unsupported OpenAPI path segment ${segment}`);
  }
  return segments;
}

function withContext<A>(context: string, use: () => A): A {
  try {
    return use();
  } catch (cause) {
    throw new Error(
      `${context}: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
}

export async function loadOpenApi(response: Response) {
  const type = contentType(response);
  if (response.status !== 200)
    throw new Error(`GET ${openApiPath} HTTP ${response.status}: expected 200`);
  if (type !== "application/json")
    throw new Error(
      `GET ${openApiPath} HTTP 200 /contentType: expected application/json`,
    );
  const bytes = await response.arrayBuffer();
  return withContext(`GET ${openApiPath} HTTP 200`, () => {
    const value = readJson(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    );
    const api = readDocument(value);
    const components = api.components?.schemas ?? {};
    const compile = schemaCompiler(components);
    const catalog: string[] = [];
    const routes = new Map<string, Route>();
    const patterns = new Set<string>();
    const firstRouteById = new Map<string, string>();
    for (const [template, item] of Object.entries(api.paths)) {
      const segments = pathSegments(template);
      const pattern = segments
        .map((segment) => (templateSegment.test(segment) ? "{}" : segment))
        .join("/");
      if (patterns.has(pattern))
        throw new Error(`Duplicate OpenAPI path template ${template}`);
      patterns.add(pattern);

      for (const key of Object.keys(item)) {
        if (
          !pathItemFields.has(key) &&
          !key.startsWith("x-") &&
          !methods.some((method) => method.toLowerCase() === key)
        )
          throw new Error(
            `Unsupported OpenAPI path item field ${template} ${key}`,
          );
      }
      const operations = new Map<Method, Map<string, ResponsePlan>>();
      for (const method of methods) {
        const raw = item[method.toLowerCase()];
        if (raw === undefined) continue;
        if (template === openApiPath && method === "GET")
          throw new Error(
            "The OpenAPI publication route must be absent from its own paths",
          );
        const label = `${method} ${template}`;
        const declared = withContext(label, () => readOperation(raw));
        if (declared.operationId !== undefined) {
          const first = firstRouteById.get(declared.operationId);
          if (first !== undefined)
            throw new Error(
              `Duplicate OpenAPI operationId ${JSON.stringify(declared.operationId)} on ${first} and ${label}`,
            );
          firstRouteById.set(declared.operationId, label);
        }
        const responses = new Map<string, ResponsePlan>();
        for (const [status, reply] of Object.entries(declared.responses)) {
          if (!statusKey.test(status))
            throw new Error(`${label}: invalid OpenAPI status ${status}`);
          const plan = withContext(`${label} HTTP ${status}`, () => {
            const content = new Map<string, Schema.Top | "stream">();
            for (const [media, entry] of Object.entries(reply.content ?? {})) {
              if (
                !mediaType.test(media) ||
                (!isJsonMedia(media) &&
                  media !== "text/plain" &&
                  media !== "text/event-stream")
              )
                throw new Error(`Unsupported response media type ${media}`);
              const schema =
                media === "text/event-stream"
                  ? "stream"
                  : compile(entry.schema);
              content.set(media, schema);
            }
            const headers = new Map<
              string,
              { required: boolean; schema: Schema.Top }
            >();
            for (const [name, entry] of Object.entries(reply.headers ?? {})) {
              const key = name.toLowerCase();
              if (headers.has(key) || key === "content-type")
                throw new Error(`Invalid or duplicate response header ${name}`);
              new Headers([[name, ""]]);
              headers.set(key, {
                required: entry.required ?? false,
                schema: compile(entry.schema),
              });
            }
            const stream = reply.content?.["text/event-stream"];
            return { content, headers, ...(stream && { stream }) };
          });
          responses.set(status, plan);
        }
        if (responses.size === 0)
          throw new Error(`${label}: no declared responses`);
        operations.set(method, responses);
        catalog.push(label);
      }
      routes.set(template, { template, segments, operations });
    }
    return {
      document: value,
      contentType: type,
      headers: observedContractHeaders(response),
      routes,
      components,
      compile,
      catalog: catalog.sort(),
      sha256: createHash("sha256").update(new Uint8Array(bytes)).digest("hex"),
    };
  });
}

export function observedContractHeaders(
  response: Response,
): Record<string, string> {
  const name = "x-todo-contract-major";
  const value = response.headers.get(name);
  return value === null ? {} : { [name]: value };
}

export function findRoute(
  routes: ReadonlyMap<string, Route>,
  pathname: string,
) {
  const exact = routes.get(pathname);
  if (exact) return exact;
  const segments = pathname.split("/");
  const candidates = [...routes.values()].filter(
    (route) =>
      route.segments.length === segments.length &&
      route.segments.every(
        (part, index) =>
          part === segments[index] ||
          (templateSegment.test(part) && segments[index] !== ""),
      ),
  );
  if (candidates.length > 1)
    throw new Error(
      `Ambiguous OpenAPI path ${pathname}: ${candidates.map(({ template }) => template).join(", ")}`,
    );
  return candidates[0];
}

export function findResponse(
  responses: ReadonlyMap<string, ResponsePlan>,
  status: number,
) {
  return (
    responses.get(String(status)) ??
    responses.get(`${Math.trunc(status / 100)}XX`) ??
    responses.get("default")
  );
}

export function matchResponse(
  responses: ReadonlyMap<string, ResponsePlan>,
  response: Pick<Response, "status" | "headers">,
) {
  const plan = findResponse(responses, response.status);
  if (!plan) throw new Error("/status: response status is undeclared");
  const type = contentType(response);
  const schema = type === null ? undefined : plan.content.get(type);
  if (plan.content.size > 0 ? !schema : type !== null)
    throw new Error(
      `/contentType: expected ${[...plan.content.keys()].join(" or ") || "no content type"}`,
    );
  return { plan, type, schema };
}

export function validateResponseHeaders(
  plan: ResponsePlan,
  response: Pick<Response, "headers">,
) {
  const headers = new Map<string, string>();
  for (const [name, declaration] of plan.headers) {
    const value = response.headers.get(name);
    const pointer = `/headers/${name.replaceAll("~", "~0")}`;
    if (value === null) {
      if (declaration.required)
        throw new Error(`${pointer}: required response header is missing`);
    } else {
      validateSchema(declaration.schema, value, pointer);
      headers.set(name, value);
    }
  }
  return Object.fromEntries(headers);
}

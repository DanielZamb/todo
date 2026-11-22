import { Schema } from "effect";
import { isJsonMedia, methods } from "./document.ts";

const nonEmpty = Schema.String.check(Schema.isNonEmpty());
export const requestPathFields = {
  path: Schema.optional(Schema.String),
  segments: Schema.optional(Schema.Array(nonEmpty).check(Schema.isNonEmpty())),
};
export const requestHeaderFields = {
  headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  bearer: Schema.optional(Schema.String),
};
const target = { method: Schema.Literals(methods), ...requestPathFields };
const decode = Schema.decodeUnknownSync(
  Schema.Union([
    Schema.Struct({
      kind: Schema.Literals(["request", "probe"]),
      ...target,
      ...requestHeaderFields,
      query: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      body: Schema.optional(Schema.String),
      json: Schema.optional(Schema.Json),
      // A probe only: the statuses it may observe even where the served document declares none of them.
      statuses: Schema.optional(
        Schema.Array(
          Schema.Int.check(Schema.isBetween({ minimum: 400, maximum: 599 })),
        ).check(Schema.isNonEmpty()),
      ),
    }),
    Schema.Struct({ kind: Schema.Literal("openapi") }),
    Schema.Struct({ kind: Schema.Literal("absent"), ...target }),
  ]),
  { onExcessProperty: "error" },
);
const bearerToken = /^[A-Za-z0-9._~+/-]+=*$/u;

export function readPath(
  path: string | undefined,
  segments: readonly string[] | undefined,
) {
  if (path !== undefined && segments === undefined) return path;
  if (path !== undefined || segments === undefined)
    throw new Error("HTTP Driver requires exactly one of path or segments");
  try {
    return `/${segments.map((segment) => encodeURIComponent(segment)).join("/")}`;
  } catch {
    throw new Error("Invalid HTTP request path segment");
  }
}

export function readRequestHeaders(input: {
  headers?: HeadersInit | undefined;
  bearer?: string | undefined;
}) {
  let headers: Headers;
  try {
    headers = new Headers(input.headers);
  } catch {
    throw new Error("Invalid HTTP request headers");
  }
  if (input.bearer !== undefined) {
    if (headers.has("authorization"))
      throw new Error(
        "HTTP Driver accepts one of bearer or an Authorization header",
      );
    if (!bearerToken.test(input.bearer))
      throw new Error("Invalid HTTP bearer credential");
    headers.set("authorization", `Bearer ${input.bearer}`);
  }
  return headers;
}

function withQuery(path: string, query: Record<string, string> | undefined) {
  if (query === undefined) return path;
  if (path.includes("?"))
    throw new Error("HTTP Driver accepts one source of query parameters");
  const encoded = new URLSearchParams(query).toString();
  return encoded ? `${path}?${encoded}` : path;
}

export function readHttpInput(value: unknown) {
  let input: ReturnType<typeof decode>;
  try {
    input = decode(value);
  } catch {
    throw new Error("Invalid HTTP Driver input");
  }
  if (input.kind === "openapi") return input;
  const path = withQuery(
    readPath(input.path, input.segments),
    input.kind === "absent" ? undefined : input.query,
  );
  const common = { method: input.method, path };
  if (input.kind === "absent") return { kind: input.kind, ...common };
  if (input.statuses !== undefined && input.kind !== "probe")
    throw new Error("HTTP Driver accepts statuses on a probe only");
  const statuses =
    input.statuses === undefined ? {} : { statuses: input.statuses };
  if (input.body !== undefined && input.json !== undefined)
    throw new Error("HTTP Driver accepts one of body or json");
  const headers = readRequestHeaders(input);
  if (input.json === undefined)
    return {
      kind: input.kind,
      ...common,
      ...statuses,
      options: {
        headers,
        ...(input.body !== undefined && { body: input.body }),
      },
    };
  const media = headers
    .get("content-type")
    ?.split(";", 1)[0]
    ?.trim()
    .toLowerCase();
  if (media !== undefined && !isJsonMedia(media))
    throw new Error("HTTP Driver json input requires a JSON Content-Type");
  if (media === undefined) headers.set("content-type", "application/json");
  return {
    kind: input.kind,
    ...common,
    ...statuses,
    options: { headers, body: JSON.stringify(input.json) },
  };
}

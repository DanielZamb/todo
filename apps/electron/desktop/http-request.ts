import { traceHeaders } from "@todo/profiler";
import { type DesktopEndpoint, maxRequestBytes } from "./bridge.ts";

const requestId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const methods = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
const forwardedHeaders = new Set(
  [
    "accept",
    "authorization",
    "content-type",
    "last-event-id",
    ...Object.values(traceHeaders),
  ].map((name) => name.toLowerCase()),
);

function validRequestId(value: unknown): value is string {
  return typeof value === "string" && requestId.test(value);
}

export function decodeExchange(value: unknown, endpoint: DesktopEndpoint) {
  if (
    typeof value !== "object" ||
    value === null ||
    !("pin" in value) ||
    value.pin !== endpoint.pin ||
    !("id" in value) ||
    !validRequestId(value.id)
  )
    return undefined;
  return { id: value.id };
}

function requestHeaders(value: unknown) {
  if (!Array.isArray(value) || value.length > forwardedHeaders.size)
    return undefined;
  let bytes = 0;
  const headers = new Headers();
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length !== 2) return undefined;
    const [name, field]: unknown[] = pair;
    if (
      typeof name !== "string" ||
      typeof field !== "string" ||
      !forwardedHeaders.has(name.toLowerCase()) ||
      headers.has(name)
    )
      return undefined;
    bytes += name.length + field.length;
    if (bytes > 32 * 1024) return undefined;
    headers.set(name, field);
  }
  return headers;
}

export function decodeRequest(value: unknown, endpoint: DesktopEndpoint) {
  const exchange = decodeExchange(value, endpoint);
  const { origin } = endpoint;
  if (typeof value !== "object" || value === null) return undefined;
  if (
    !exchange ||
    !("method" in value) ||
    typeof value.method !== "string" ||
    !methods.has(value.method) ||
    !("path" in value) ||
    typeof value.path !== "string" ||
    value.path.length > 32 * 1024 ||
    !/^[!-~]+$/u.test(value.path) ||
    !("body" in value) ||
    !("headers" in value) ||
    ("inline" in value &&
      value.inline !== undefined &&
      typeof value.inline !== "boolean")
  )
    return undefined;

  const { method, path, body } = value;
  const inline = "inline" in value && value.inline === true;
  let bytes: ArrayBuffer | null = null;
  if (body !== null) {
    if (
      !(body instanceof Uint8Array) ||
      !(body.buffer instanceof ArrayBuffer) ||
      body.byteLength > maxRequestBytes ||
      body.byteLength !== body.buffer.byteLength ||
      method === "GET" ||
      method === "HEAD"
    )
      return undefined;
    bytes = body.buffer;
  }

  try {
    const url = new URL(path, origin);
    const headers = requestHeaders(value.headers);
    if (
      url.origin !== origin ||
      `${url.pathname}${url.search}` !== path ||
      !headers
    )
      return undefined;
    return { ...exchange, method, url, body: bytes, headers, inline };
  } catch {
    return undefined;
  }
}

import { readFileSync } from "node:fs";
import { failAfterCleanup, withCleanup } from "../src/cleanup-error.mjs";

export function requireClientPort(port: number) {
  if (port === 4310 || port === 14310)
    throw new Error(`Sandboxed HTTP client refused reserved port ${port}`);
  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    throw new Error("Sandboxed HTTP client expected a valid TCP port");
  return port;
}

async function readBody(response: Response, target: string) {
  const media = response.headers.get("content-type")?.split(";", 1)[0];
  if (media?.trim().toLowerCase() === "text/event-stream") {
    return failAfterCleanup(
      new Error(
        `${target} HTTP ${response.status} /contentType: use the SSE Driver`,
      ),
      () => response.body?.cancel(),
    );
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  return withCleanup(
    async () => {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) return Buffer.concat(chunks, size).toString("base64");
        size += chunk.value.byteLength;
        if (size > 16 * 1024 * 1024)
          throw new Error(
            `${target} HTTP ${response.status} /body: exceeds 16 MiB`,
          );
        chunks.push(chunk.value);
      }
    },
    () => reader.cancel(),
    () => reader.releaseLock(),
  );
}

export function ownedClientUrl(port: number, path: string) {
  const base = new URL(`http://127.0.0.1:${port}`);
  const url = new URL(path, base);
  if (url.origin !== base.origin || url.username || url.password)
    throw new Error("Sandboxed HTTP client requires the owned loopback origin");
  return url;
}

if (import.meta.main) {
  const port = requireClientPort(Number(process.argv[2]));
  const { path, method, headers, body } = JSON.parse(readFileSync(0, "utf8"));
  const url = ownedClientUrl(port, path);
  const init: RequestInit & { proxy: false } = {
    method,
    headers,
    body,
    proxy: false,
    redirect: "manual",
  };
  const response = await fetch(url, init);
  process.stdout.write(
    JSON.stringify({
      status: response.status,
      headers: Array.from(response.headers),
      body: await readBody(response, `${method ?? "GET"} ${url.pathname}`),
    }),
  );
}

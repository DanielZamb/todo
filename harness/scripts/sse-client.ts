import { readFileSync } from "node:fs";
import { Schema } from "effect";
import { withCleanup } from "../src/cleanup-error.mjs";
import { contentType } from "../src/http/document.ts";
import { ownedClientUrl, requireClientPort } from "./candidate15-http.ts";

const port = requireClientPort(Number(process.argv[2]));
const { path, headers, maxBufferedBytes } = Schema.decodeUnknownSync(
  Schema.Struct({
    path: Schema.String,
    headers: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
    maxBufferedBytes: Schema.Int,
  }),
)(JSON.parse(readFileSync(0, "utf8")));
const response = await fetch(ownedClientUrl(port, path), {
  headers: new Headers(headers.map(([key, value]) => [key, value])),
  redirect: "manual",
  proxy: false,
});

function send(chunk: string | Uint8Array) {
  return new Promise<void>((resolve, reject) => {
    process.stdout.write(chunk, (error) => (error ? reject(error) : resolve()));
  });
}

await send(
  `${JSON.stringify({
    status: response.status,
    headers: [...response.headers],
  })}\n`,
);
if (response.status === 200 && contentType(response) !== "text/event-stream") {
  await response.body?.cancel();
} else if (response.body) {
  let remaining = response.status === 200 ? Infinity : maxBufferedBytes + 1;
  const reader = response.body.getReader();
  await withCleanup(
    async () => {
      while (remaining > 0) {
        const chunk = await reader.read();
        if (chunk.done) break;
        const bytes = chunk.value.subarray(0, remaining);
        await send(bytes);
        remaining -= bytes.length;
      }
    },
    () => reader.cancel(),
    () => reader.releaseLock(),
  );
}

import { Schema } from "effect";

const decodeHandshake = Schema.decodeUnknownSync(
  Schema.Struct({
    status: Schema.Int,
    headers: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
  }),
);
const maxHeaderBytes = 64 * 1024;

export async function readClientOutput(chunks: AsyncIterable<Buffer>) {
  const iterator = chunks[Symbol.asyncIterator]();
  const prefix: Buffer[] = [];
  let length = 0;
  for (;;) {
    const next = await iterator.next();
    if (next.done) return undefined;
    const newline = next.value.indexOf(10);
    const part = newline < 0 ? next.value : next.value.subarray(0, newline);
    length += part.length;
    if (length > maxHeaderBytes)
      throw new Error("SSE client handshake exceeds 64 KiB");
    prefix.push(part);
    if (newline < 0) continue;
    const handshake = decodeHandshake(
      JSON.parse(Buffer.concat(prefix, length).toString("utf8")),
    );
    const remainder = next.value.subarray(newline + 1);
    async function* body() {
      if (remainder.length > 0) yield remainder;
      for (;;) {
        const chunk = await iterator.next();
        if (chunk.done) return;
        yield chunk.value;
      }
    }
    return { ...handshake, body: body() };
  }
}

export async function readRefusal(
  chunks: AsyncIterable<Buffer>,
  maxBytes: number,
) {
  let size = 0;
  const parts: Buffer[] = [];
  for await (const chunk of chunks) {
    size += chunk.length;
    if (size > maxBytes) return undefined;
    parts.push(chunk);
  }
  return Buffer.concat(parts, size);
}

import assert from "node:assert/strict";
import { Bootstrap, ChangeEvent, Patch, Reset } from "@todo/contract";
import { Schema } from "effect";

const decodeBootstrap = Schema.decodeUnknownSync(Bootstrap);
const decodePatch = Schema.decodeUnknownSync(Patch);
const decodeReset = Schema.decodeUnknownSync(Reset, {
  onExcessProperty: "error",
});
const decodeLegacy = Schema.decodeUnknownSync(ChangeEvent);

export function streamRequest(
  path: string,
  secret: string,
  headers: Record<string, string> = {},
  signal = AbortSignal.timeout(12000),
) {
  return new Request(path, {
    headers: { authorization: `Bearer ${secret}`, ...headers },
    signal,
  });
}

export type Frame = {
  readonly raw: string;
  readonly event: string;
  readonly data: string;
  readonly id?: string;
};

export function streamReader(response: Response) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-todo-contract-major"), "1");
  assert.equal(
    response.headers.get("content-type")?.split(";")[0],
    "text/event-stream",
  );
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert(response.body);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let searchFrom = 0;
  async function nextMessage(): Promise<string | undefined> {
    while (true) {
      const boundary = buffer.indexOf("\n\n", searchFrom);
      if (boundary >= 0) {
        const raw = buffer.slice(0, boundary + 2);
        buffer = buffer.slice(boundary + 2);
        searchFrom = 0;
        return raw;
      }
      searchFrom = Math.max(0, buffer.length - 1);
      const chunk = await reader.read();
      if (chunk.done) {
        assert.equal(buffer, "");
        return;
      }
      buffer += decoder.decode(chunk.value, { stream: true });
    }
  }
  async function next(): Promise<Frame | undefined> {
    for (
      let raw = await nextMessage();
      raw !== undefined;
      raw = await nextMessage()
    ) {
      if (raw.startsWith(":")) continue;
      const fields = Object.fromEntries(
        raw
          .trimEnd()
          .split("\n")
          .map((line) => {
            const at = line.indexOf(": ");
            return [line.slice(0, at), line.slice(at + 2)];
          }),
      );
      assert(fields.event && fields.data);
      return {
        raw,
        event: fields.event,
        data: fields.data,
        ...(fields.id === undefined ? {} : { id: fields.id }),
      };
    }
  }
  return {
    next,
    nextMessage,
    async frame() {
      const frame = await next();
      assert(frame, "Expected an SSE data frame before EOF");
      return frame;
    },
    cancel: () => reader.cancel(),
  };
}

export async function legacy(reader: ReturnType<typeof streamReader>) {
  const { raw: _, ...frame } = await reader.frame();
  return decodeLegacy(frame);
}

export async function bootstrap(reader: ReturnType<typeof streamReader>) {
  const frame = await reader.frame();
  assert.equal(frame.event, "bootstrap");
  const value = decodeBootstrap(JSON.parse(frame.data));
  assert.equal(frame.id, value.cursor);
  return { value, bytes: Buffer.byteLength(frame.raw) };
}

export async function patch(reader: ReturnType<typeof streamReader>) {
  const frame = await reader.frame();
  assert.equal(frame.event, "patch");
  const value = decodePatch(JSON.parse(frame.data));
  assert.equal(frame.id, value.cursor);
  return value;
}

export async function reset(reader: ReturnType<typeof streamReader>) {
  const frame = await reader.frame();
  assert.equal(frame.event, "reset");
  assert.equal(frame.id, undefined);
  const value = decodeReset(JSON.parse(frame.data));
  assert.equal(await reader.next(), undefined);
  return value;
}

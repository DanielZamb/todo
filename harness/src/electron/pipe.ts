import type { Readable, Writable } from "node:stream";
import { Schema } from "effect";
import { untilAborted } from "../process-group.ts";
import type { ChromiumCommands } from "./chromium.ts";

const reply = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Schema.optionalKey(Schema.Int),
    result: Schema.optionalKey(Schema.Json),
    error: Schema.optionalKey(Schema.Struct({ message: Schema.String })),
  }),
);
const messageLimit = 16 * 1024 * 1024;

export function chromiumPipe({
  read,
  write,
}: {
  read: Readable;
  write: Writable;
}) {
  let id = 0;
  let frame = "";
  let failure: Error | undefined;
  const pending = new Map<
    number,
    ReturnType<typeof Promise.withResolvers<unknown>>
  >();

  function close(cause = new Error("Electron debugging pipe closed")) {
    if (failure) return;
    failure = cause;
    for (const waiter of pending.values()) waiter.reject(cause);
    pending.clear();
  }

  read.setEncoding("utf8");
  read.on("data", (chunk: string) => {
    if (failure) return;
    frame += chunk;
    if (frame.length > messageLimit) {
      close(new Error("Electron debugging pipe frame too large"));
      return;
    }
    let end = frame.indexOf("\0");
    while (end !== -1) {
      const raw = frame.slice(0, end);
      frame = frame.slice(end + 1);
      end = frame.indexOf("\0");
      try {
        const decoded = reply(JSON.parse(raw));
        if (decoded.id === undefined) continue;
        const waiter = pending.get(decoded.id);
        if (decoded.error) waiter?.reject(new Error(decoded.error.message));
        else waiter?.resolve(decoded.result);
      } catch (cause) {
        close(new Error("Invalid Electron debugging pipe reply", { cause }));
      }
    }
  });
  read.on("end", () => close());
  read.on("close", () => close());
  read.on("error", close);
  write.on("error", close);
  write.on("close", () => close());

  const send: ChromiumCommands = async (method, params, signal, sessionId) => {
    signal.throwIfAborted();
    if (failure) throw failure;
    const current = ++id;
    const waiter = Promise.withResolvers<unknown>();
    pending.set(current, waiter);
    try {
      return await untilAborted(signal, () => {
        write.write(
          `${JSON.stringify({ id: current, method, params, sessionId })}\0`,
        );
        return waiter.promise;
      });
    } finally {
      pending.delete(current);
    }
  };

  return { send, close };
}

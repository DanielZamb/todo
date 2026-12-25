import { ordinaryBody, RequestNotSent, readWithin } from "@todo/client-core";
import {
  type DesktopEndpoint,
  type HttpReply,
  maxChunkBytes,
} from "./bridge.ts";
import { decodeExchange, decodeRequest } from "./http-request.ts";
import { sendDesktopHttp } from "./http-send.ts";

type Exchange = {
  controller: AbortController;
  reader?: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>> | undefined;
  remainder?: Uint8Array<ArrayBuffer> | undefined;
  reading: boolean;
};

type InlineReadResult =
  | { readonly kind: "aborted" }
  | { readonly kind: "inline"; readonly body: Uint8Array<ArrayBuffer> }
  | {
      readonly kind: "stream";
      readonly remainder: Uint8Array<ArrayBuffer>;
    };

function concatChunks(chunks: readonly Uint8Array[], total: number) {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of chunks) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function canInlineResponse(response: Response): boolean {
  const type = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (!type.startsWith("application/json")) return false;
  const lengthHeader = response.headers.get("content-length");
  if (!lengthHeader || !/^\d+$/u.test(lengthHeader)) return false;
  const declared = Number(lengthHeader);
  return Number.isSafeInteger(declared) && declared <= maxChunkBytes;
}

async function tryReadInlineResponse(
  response: Response,
  exchange: Exchange,
  silenceMs: number,
): Promise<InlineReadResult> {
  const reader = response.body?.getReader();
  if (!reader) return { kind: "inline", body: new Uint8Array(0) };
  exchange.reader = reader;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    // The window cannot watch this answer, because it sees nothing of it until it is whole.
    const { done, value } = await readWithin(
      reader.read(),
      silenceMs,
      exchange.controller.signal,
    );
    if (exchange.controller.signal.aborted) {
      void reader.cancel().catch(() => {});
      return { kind: "aborted" };
    }
    if (done) {
      exchange.reader = undefined;
      reader.releaseLock();
      return { kind: "inline", body: concatChunks(chunks, total) };
    }
    if (total + value.byteLength > maxChunkBytes) {
      chunks.push(value);
      return {
        kind: "stream",
        remainder: concatChunks(chunks, total + value.byteLength),
      };
    }
    chunks.push(value);
    total += value.byteLength;
  }
}

export function desktopHttpPipe(
  current: () => DesktopEndpoint | undefined,
  send = sendDesktopHttp,
  silenceMs = ordinaryBody.silenceMs,
) {
  const active = new Map<string, Exchange>();

  function identify(value: unknown) {
    const endpoint = current();
    return endpoint && decodeExchange(value, endpoint);
  }

  function finish(id: string, exchange = active.get(id)) {
    if (!exchange || active.get(id) !== exchange) return;
    active.delete(id);
    exchange.controller.abort();
    void exchange.reader?.cancel().catch(() => {});
  }

  return {
    async open(value: unknown): Promise<HttpReply> {
      const endpoint = current();
      const request = endpoint ? decodeRequest(value, endpoint) : undefined;
      if (!request || active.has(request.id) || active.size >= 32)
        return { kind: "refused" };

      const { id, url, headers, method, body, inline } = request;
      const controller = new AbortController();
      const exchange: Exchange = { controller, reading: false };
      active.set(id, exchange);
      try {
        const response = await send(url, {
          method,
          body,
          headers,
          signal: controller.signal,
          credentials: "omit",
          redirect: "error",
        });
        if (controller.signal.aborted) {
          await response.body?.cancel();
          return { kind: "failed" };
        }
        const replyHeaders: [string, string][] = [...response.headers];
        if (!response.body) {
          active.delete(id);
          return {
            kind: "response",
            status: response.status,
            statusText: response.statusText,
            headers: replyHeaders,
            streaming: false,
          };
        }
        if (inline && canInlineResponse(response)) {
          const read = await tryReadInlineResponse(
            response,
            exchange,
            silenceMs,
          );
          if (read.kind === "aborted") {
            finish(id, exchange);
            return { kind: "failed" };
          }
          if (read.kind === "inline") {
            active.delete(id);
            return {
              kind: "response",
              status: response.status,
              statusText: response.statusText,
              headers: replyHeaders,
              streaming: false,
              body: read.body,
            };
          }
          exchange.remainder = read.remainder;
          return {
            kind: "response",
            status: response.status,
            statusText: response.statusText,
            headers: replyHeaders,
            streaming: true,
          };
        }
        exchange.reader = response.body.getReader();
        return {
          kind: "response",
          status: response.status,
          statusText: response.statusText,
          headers: replyHeaders,
          streaming: true,
        };
      } catch (error) {
        finish(id, exchange);
        // A change that never left this computer must not look like one with an unknown outcome.
        return error instanceof RequestNotSent
          ? { kind: "refused", message: error.message }
          : { kind: "failed" };
      }
    },
    async read(value: unknown) {
      const key = identify(value);
      if (!key) throw new Error("Todo response stream is unavailable.");
      const { id } = key;
      const exchange = active.get(id);
      if (!exchange?.reader || exchange.reading)
        throw new Error("Todo response stream is unavailable.");
      exchange.reading = true;
      try {
        const chunk =
          exchange.remainder ?? (await exchange.reader.read()).value;
        if (exchange.controller.signal.aborted)
          throw new Error("Todo response stream was cancelled.");
        if (chunk === undefined) {
          active.delete(id);
          exchange.reader.releaseLock();
          return null;
        }
        exchange.remainder =
          chunk.byteLength > maxChunkBytes
            ? chunk.subarray(maxChunkBytes)
            : undefined;
        return Uint8Array.from(chunk.subarray(0, maxChunkBytes));
      } catch {
        finish(id, exchange);
        throw new Error("Todo response stream was interrupted.");
      } finally {
        exchange.reading = false;
      }
    },
    cancel(value: unknown) {
      const key = identify(value);
      if (key) finish(key.id);
    },
    close() {
      for (const id of active.keys()) finish(id);
    },
  };
}

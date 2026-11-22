import {
  type DesktopEndpoint,
  type HttpReply,
  maxChunkBytes,
} from "./bridge.ts";
import { decodeExchange, decodeRequest } from "./http-request.ts";
import { sendDesktopHttp } from "./http-send.ts";

type Exchange = {
  controller: AbortController;
  reader?: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>;
  remainder?: Uint8Array<ArrayBuffer> | undefined;
  reading: boolean;
};

export function desktopHttpPipe(
  current: () => DesktopEndpoint | undefined,
  send = sendDesktopHttp,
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

      const { id, url, headers, method, body } = request;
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
        if (response.body) exchange.reader = response.body.getReader();
        else active.delete(id);
        return {
          kind: "response",
          status: response.status,
          statusText: response.statusText,
          headers: [...response.headers],
          streaming: response.body !== null,
        };
      } catch {
        finish(id, exchange);
        return { kind: "failed" };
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

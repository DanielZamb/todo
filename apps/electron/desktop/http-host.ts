import {
  attachResponseBytes,
  ClientFailure,
  type HttpHost,
  RequestNotSent,
  type SpanObserver,
  takeRequestBytes,
} from "@todo/client-core";
import { decodeSpanSample, readTraceJoins } from "@todo/profiler";
import {
  type DesktopBridge,
  type DesktopEndpoint,
  maxRequestBytes,
} from "./bridge.ts";

const tooLarge = Symbol("Todo Desktop request body exceeded its IPC limit");

async function readRequestBody(request: Request) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  request.signal.addEventListener("abort", cancel, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      request.signal.throwIfAborted();
      const { value, done } = await reader.read();
      request.signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > maxRequestBytes) return tooLarge;
      chunks.push(value);
    }
    const body = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return body;
  } finally {
    request.signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

export function createDesktopHttpHost(
  bridge: DesktopBridge,
  endpoint: DesktopEndpoint,
  observe?: SpanObserver,
): HttpHost {
  const { origin, pin } = endpoint;
  return async (request) => {
    const url = new URL(request.url);
    if (url.origin !== origin || url.hash || url.username || url.password)
      throw new RequestNotSent();
    const { signal } = request;
    const attached = takeRequestBytes(request);
    const body =
      attached !== undefined
        ? attached.byteLength > maxRequestBytes
          ? tooLarge
          : attached
        : request.body
          ? await readRequestBody(request)
          : null;
    signal.throwIfAborted();
    if (body === tooLarge)
      return new Response(null, {
        status: 413,
        headers: { "X-Todo-Local-Admission": "desktop-ipc" },
      });
    const exchange = { id: crypto.randomUUID(), pin };
    // Main's Fetch implementation derives Content-Length from the forwarded bytes.
    const headers = [...request.headers].filter(
      ([name]) => name !== "content-length",
    );
    const joins = readTraceJoins(request.headers);
    let stream:
      | ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>
      | undefined;
    let closed = false;

    function close() {
      if (closed) return;
      closed = true;
      signal.removeEventListener("abort", abort);
    }

    function cancel() {
      close();
      return bridge.http.cancel(exchange).catch(() => {});
    }

    function abort() {
      stream?.error(signal.reason);
      void cancel();
    }

    async function measure<T>(
      invoke: () => Promise<T>,
      failed: (result: T) => boolean,
    ) {
      const start_ms = performance.now();
      let outcome: "completed" | "failed" = "failed";
      try {
        const value = await invoke();
        if (!failed(value)) outcome = "completed";
        return value;
      } finally {
        if (observe) {
          try {
            const decoded = decodeSpanSample({
              stage: "ipc",
              start_ms,
              duration_ms: performance.now() - start_ms,
              outcome: signal.aborted ? "cancelled" : outcome,
            });
            if (decoded._tag === "Some")
              observe(
                decoded.value,
                joins.trace_id
                  ? { ...joins, trace_id: joins.trace_id }
                  : undefined,
              );
          } catch {
            // A profiler subscriber cannot interrupt a request.
          }
        }
      }
    }

    const inline = !(
      request.headers.get("accept")?.toLowerCase() ?? ""
    ).includes("text/event-stream");
    signal.addEventListener("abort", abort, { once: true });
    try {
      const reply = await measure(
        () =>
          bridge.http.open({
            ...exchange,
            path: `${url.pathname}${url.search}`,
            method: request.method,
            headers,
            body,
            inline,
          }),
        (result) => result.kind !== "response",
      );
      signal.throwIfAborted();
      if (reply.kind === "refused")
        throw new RequestNotSent(
          reply.message,
          reply.message
            ? new ClientFailure(
                { code: "server_required", exitCode: 1 },
                reply.message,
              )
            : undefined,
        );
      if (reply.kind === "failed")
        throw new Error("Todo HTTP transport failed.");
      if (!reply.streaming && reply.body !== undefined) {
        close();
        const response = new Response(reply.body, reply);
        attachResponseBytes(response, reply.body);
        return response;
      }
      const responseBody = reply.streaming
        ? new ReadableStream<Uint8Array<ArrayBuffer>>(
            {
              start(controller) {
                stream = controller;
              },
              async pull(controller) {
                try {
                  const chunk = await measure(
                    () => bridge.http.read(exchange),
                    () => false,
                  );
                  if (closed) return;
                  if (chunk === null) {
                    close();
                    controller.close();
                  } else controller.enqueue(chunk);
                } catch {
                  if (closed) return;
                  void cancel();
                  controller.error(
                    new Error("Todo HTTP response was interrupted."),
                  );
                }
              },
              cancel,
            },
            { highWaterMark: 0 },
          )
        : null;
      if (!responseBody) close();
      return new Response(responseBody, reply);
    } catch (error) {
      void cancel();
      throw error;
    }
  };
}

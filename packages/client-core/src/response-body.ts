import { untilAbort } from "./cancellation.ts";

const requestBytes = new WeakMap<Request, Uint8Array<ArrayBuffer>>();
const responseBytes = new WeakMap<Response, Uint8Array<ArrayBuffer>>();

export function exactUint8Array(view: Uint8Array): Uint8Array<ArrayBuffer> {
  return view.byteOffset === 0 &&
    view.byteLength === view.buffer.byteLength &&
    view.buffer instanceof ArrayBuffer
    ? (view as Uint8Array<ArrayBuffer>)
    : Uint8Array.from(view);
}

export function attachRequestBytes(
  request: Request,
  bytes: Uint8Array<ArrayBuffer>,
): void {
  requestBytes.set(request, bytes);
}

export function takeRequestBytes(
  request: Request,
): Uint8Array<ArrayBuffer> | undefined {
  const bytes = requestBytes.get(request);
  if (bytes !== undefined) requestBytes.delete(request);
  return bytes;
}

export function attachResponseBytes(
  response: Response,
  bytes: Uint8Array<ArrayBuffer>,
): void {
  responseBytes.set(response, bytes);
}

export function takeResponseBytes(
  response: Response,
): Uint8Array<ArrayBuffer> | undefined {
  const bytes = responseBytes.get(response);
  if (bytes !== undefined) responseBytes.delete(response);
  return bytes;
}

export function discardBody(response: Response) {
  responseBytes.delete(response);
  if (response.body && !response.body.locked)
    void response.body.cancel().catch(() => {});
}

export async function readBody(response: Response, signal: AbortSignal) {
  if (response.body === null) return null;
  const reader = response.body.getReader();
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await untilAbort(reader.read(), signal);
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
    }
    const body = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return body;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

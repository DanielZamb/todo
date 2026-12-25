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

export type BodyLimits = {
  /** The longest wait for the next bytes. */
  readonly silenceMs?: number;
  readonly maxBytes?: number;
};

/** What ordinary answers may hold. */
export const ordinaryBody: Required<BodyLimits> = {
  silenceMs: 15_000,
  maxBytes: 64 * 1024 * 1024,
};

/** What one event of a stream may hold. A Bootstrap is as large as its Profile, and the stream has no limit itself. */
export const maxEventBytes = 64 * 1024 * 1024;

export class SilentBody extends Error {
  constructor(readonly waitedMs: number) {
    super("The answer stopped before its end.");
  }
}

export class OversizedBody extends Error {
  constructor(readonly maxBytes: number) {
    super("The answer is larger than expected.");
  }
}

/** The next part of a body, or a failure when nothing comes for `silenceMs`. */
export async function readWithin<A>(
  reading: Promise<A>,
  silenceMs: number | undefined,
  signal: AbortSignal,
): Promise<A> {
  if (silenceMs === undefined) return untilAbort(reading, signal);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      untilAbort(reading, signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new SilentBody(silenceMs)), silenceMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function joinBytes(
  chunks: readonly Uint8Array[],
  size = chunks.reduce((total, { byteLength }) => total + byteLength, 0),
) {
  const joined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return joined;
}

export async function readBody(
  response: Response,
  signal: AbortSignal,
  { silenceMs, maxBytes = Number.POSITIVE_INFINITY }: BodyLimits = {},
) {
  if (response.body === null) return null;
  const reader = response.body.getReader();
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await readWithin(
        reader.read(),
        silenceMs,
        signal,
      );
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new OversizedBody(maxBytes);
      chunks.push(value);
    }
    return joinBytes(chunks, size);
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

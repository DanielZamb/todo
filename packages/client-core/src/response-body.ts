import { untilAbort } from "./cancellation.ts";

export function discardBody(response: Response) {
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

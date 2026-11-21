export const maxRequestBodyBytes = 28 * 1024 * 1024;
const firstBlockBytes = 4 * 1024;
const blockBytes = 64 * 1024;

export async function boundedBody(
  source: ReadableStream<Uint8Array>,
  limit = maxRequestBodyBytes,
) {
  const reader = source.getReader();
  const blocks: Uint8Array[] = [];
  let bytes = 0;
  let allocated = 0;
  let block: Uint8Array | undefined;
  let used = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = next.value;
      if (chunk.byteLength === 0) continue;
      bytes += chunk.byteLength;
      if (bytes > limit) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      let offset = 0;
      while (offset < chunk.byteLength) {
        if (!block || used === block.byteLength) {
          const size = Math.min(
            block ? blockBytes : firstBlockBytes,
            limit - allocated,
          );
          block = new Uint8Array(size);
          blocks.push(block);
          allocated += size;
          used = 0;
        }
        const copied = Math.min(
          block.byteLength - used,
          chunk.byteLength - offset,
        );
        block.set(chunk.subarray(offset, offset + copied), used);
        used += copied;
        offset += copied;
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (block) blocks[blocks.length - 1] = block.subarray(0, used);
  const iterator = blocks.values();
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = iterator.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
  });
}

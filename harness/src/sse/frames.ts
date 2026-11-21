import { Schema } from "effect";

const json = Schema.decodeUnknownSync(Schema.Json);

export type SseFrame = {
  kind: "frame";
  frame: { event: string; id?: string; data: Schema.Json };
  wireData: string;
  lastEventId: string;
};

export type SseRead = SseFrame | { kind: "end" };

export async function* readFrames(
  chunks: AsyncIterable<Uint8Array>,
  maxBufferedBytes: number,
  lastEventId = "",
): AsyncGenerator<SseFrame> {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let line: Uint8Array[] = [];
  let size = 0;
  let firstLine = true;
  let pendingCr = false;
  let data: string[] = [];
  let event = "";
  let id: string | undefined;

  function charge(bytes: number) {
    size += bytes;
    if (size > maxBufferedBytes)
      throw new Error(`SSE frame exceeds ${maxBufferedBytes} bytes`);
  }

  function add(bytes: Uint8Array, delimiterBytes: number) {
    charge(bytes.length + delimiterBytes);
    if (bytes.length > 0) line.push(bytes);
  }

  function dispatch(text: string) {
    if (text === "") {
      const wireData = data.join("\n");
      const frame =
        data.length === 0
          ? undefined
          : {
              event: event || "message",
              ...(id !== undefined && { id }),
              data: decodeData(wireData),
            };
      size = 0;
      data = [];
      event = "";
      id = undefined;
      return frame && { frame, wireData };
    }
    const colon = text.indexOf(":");
    const field = colon < 0 ? text : text.slice(0, colon);
    const raw = colon < 0 ? "" : text.slice(colon + 1);
    const value = raw.startsWith(" ") ? raw.slice(1) : raw;
    if (field === "data") data.push(value);
    if (field === "event") event = value;
    if (field === "id" && !value.includes("\0")) {
      id = value;
      lastEventId = value;
    }
  }

  function finishLine(): SseFrame | undefined {
    const decoded = decoder.decode(Buffer.concat(line));
    line = [];
    const text = firstLine ? decoded.replace(/^\uFEFF/u, "") : decoded;
    firstLine = false;
    const observed = dispatch(text);
    return observed && { kind: "frame", ...observed, lastEventId };
  }

  for await (const chunk of chunks) {
    let start = 0;
    for (let end = 0; end < chunk.length; end++) {
      const byte = chunk[end];
      if (pendingCr) {
        pendingCr = false;
        if (byte === 10) charge(1);
        const frame = finishLine();
        if (frame) yield frame;
        if (byte === 10) {
          start = end + 1;
          continue;
        }
      }
      if (byte !== 10 && byte !== 13) continue;
      add(chunk.subarray(start, end), 1);
      start = end + 1;
      pendingCr = byte === 13;
      if (!pendingCr) {
        const frame = finishLine();
        if (frame) yield frame;
      }
    }
    add(chunk.subarray(start), 0);
  }
  if (pendingCr) {
    const frame = finishLine();
    if (frame) yield frame;
  }
}

function decodeData(text: string) {
  try {
    return json(JSON.parse(text));
  } catch {
    throw new Error("SSE frame data is not valid JSON");
  }
}

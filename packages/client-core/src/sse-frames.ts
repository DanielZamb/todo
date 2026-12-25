import { invalidResponse } from "./failures.ts";
import { maxEventBytes } from "./response-body.ts";

export const oversizedEvent = (maxBytes: number) =>
  invalidResponse(
    `The Todo server sent an event larger than ${maxBytes / 1024 / 1024} MiB.`,
  );

const encoder = new TextEncoder();

/** Splits a stream into its events. An event that never ends fails at `maxBytes`, before it fills the memory. */
export function sseFrames(maxBytes = maxEventBytes) {
  let pending: string[] = [];
  let skipLF = false;
  let event = "";
  let id: string | undefined;
  let data: string[] = [];
  let bytes = 0;

  function count(part: string, lineEnd: number) {
    bytes += encoder.encode(part).byteLength + lineEnd;
    if (bytes > maxBytes) throw oversizedEvent(maxBytes);
  }

  return function* feed(text: string) {
    if (text.length === 0) return;
    const lines = text
      .slice(skipLF && text.startsWith("\n") ? 1 : 0)
      .split(/\r\n|\r|\n/u);
    skipLF = text.endsWith("\r");
    const tail = lines.pop() ?? "";
    for (const part of lines) {
      let line = part;
      if (pending.length > 0) {
        pending.push(part);
        line = pending.join("");
        pending = [];
      }
      if (line === "") {
        if (data.length > 0) yield { event, id, data: data.join("\n") };
        event = "";
        id = undefined;
        data = [];
        bytes = 0;
        continue;
      }
      count(part, 1);
      const colon = line.indexOf(":");
      const key = colon === -1 ? line : line.slice(0, colon);
      const value =
        colon === -1
          ? ""
          : line.slice(line[colon + 1] === " " ? colon + 2 : colon + 1);
      if (key === "event") event = value;
      if (key === "id") id = value;
      if (key === "data") data.push(value);
    }
    if (tail !== "") {
      count(tail, 0);
      pending.push(tail);
    }
  };
}

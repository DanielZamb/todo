import { expect, it } from "@effect/vitest";
import { readFrames } from "../src/sse/frames.ts";

async function* bytes(text: string) {
  for (const byte of Buffer.from(text)) yield Uint8Array.of(byte);
}

it("dispatches split UTF-8, comments, multiline JSON and authored ids in wire order", async () => {
  const frames = readFrames(
    bytes(
      "\uFEFF: comment\r\n" +
        'id: 12\r\nevent: operation\r\ndata: {\r\ndata: "title":"café"}\r\n\r\n' +
        "id: ignored\0id\nevent: ready\ndata: null\n\n" +
        "id\r\rdata: 0\r\r" +
        "event: incomplete\ndata: 17\n",
    ),
    100,
    "9",
  );
  expect(await Array.fromAsync(frames)).toEqual([
    {
      kind: "frame",
      frame: { event: "operation", id: "12", data: { title: "café" } },
      lastEventId: "12",
      wireData: '{\n"title":"café"}',
    },
    {
      kind: "frame",
      frame: { event: "ready", data: null },
      lastEventId: "12",
      wireData: "null",
    },
    {
      kind: "frame",
      frame: { event: "message", data: 0 },
      lastEventId: "",
      wireData: "0",
    },
  ]);
});

it("charges every wire delimiter across chunks, including both CRLF bytes", async () => {
  const text = "data: 0\r\n\r\n";
  expect(await Array.fromAsync(readFrames(bytes(text), 11))).toEqual([
    {
      kind: "frame",
      frame: { event: "message", data: 0 },
      lastEventId: "",
      wireData: "0",
    },
  ]);
  for (const limit of [9, 10])
    await expect(readFrames(bytes(text), limit).next()).rejects.toThrow(
      `SSE frame exceeds ${limit} bytes`,
    );
});

it("dispatches a standalone CR at the exact byte limit on clean EOF", async () => {
  const text = "data: 0\r\r";
  expect(await Array.fromAsync(readFrames(bytes(text), 9))).toEqual([
    {
      kind: "frame",
      frame: { event: "message", data: 0 },
      lastEventId: "",
      wireData: "0",
    },
  ]);
  await expect(readFrames(bytes(text), 8).next()).rejects.toThrow(
    "SSE frame exceeds 8 bytes",
  );
});

it("bounds a partial line before any delimiter arrives", async () => {
  await expect(readFrames(bytes("data: 12345678"), 12).next()).rejects.toThrow(
    "SSE frame exceeds 12 bytes",
  );
});

it("preserves an empty authored id independently of a remembered request id", async () => {
  expect(
    await Array.fromAsync(
      readFrames(
        bytes("event: ready\ndata: null\n\nid: \ndata: true\n\n"),
        100,
        "37",
      ),
    ),
  ).toEqual([
    {
      kind: "frame",
      frame: { event: "ready", data: null },
      lastEventId: "37",
      wireData: "null",
    },
    {
      kind: "frame",
      frame: { event: "message", id: "", data: true },
      lastEventId: "",
      wireData: "true",
    },
  ]);
});

it("distinguishes invalid UTF-8 and malformed data from an unfinished event", async () => {
  await expect(readFrames(bytes("data: {\n\n"), 100).next()).rejects.toThrow(
    "SSE frame data is not valid JSON",
  );
  const invalid = Array.fromAsync(
    readFrames(
      (async function* () {
        yield Buffer.from([0xc3, 10, 10]);
      })(),
      100,
    ),
  );
  await expect(invalid).rejects.toThrow(/utf-?8/i);
  expect(await Array.fromAsync(readFrames(bytes("data: {\n"), 100))).toEqual(
    [],
  );
});

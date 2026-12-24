import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { Attachment, AttachmentInput, absoluteFilePath } from "../src/index.ts";

const input = Schema.decodeUnknownExit(AttachmentInput);
const saved = Schema.decodeUnknownExit(Attachment);

describe("an Attachment path", () => {
  it.each([
    "/Users/owner/plan.md",
    "/",
    "C:\\Users\\owner\\plan.md",
    "c:/Users/owner/plan.md",
    "D:\\a folder\\ñandú.png",
  ])("is absolute on the machine that wrote it: %s", (path) => {
    expect(absoluteFilePath.test(path)).toBe(true);
    expect(input({ kind: "file", path })._tag).toBe("Success");
    expect(
      saved({
        id: "attachment-1",
        kind: "image",
        path,
        added_at: "2026-12-24T00:00:00.000Z",
      })._tag,
    ).toBe("Success");
  });

  it.each([
    "",
    "plan.md",
    "./plan.md",
    "~/plan.md",
    "C:plan.md",
    "\\plan.md",
    "\\\\server\\share\\plan.md",
    "\\\\?\\C:\\plan.md",
    "CC:\\plan.md",
    "file:///C:/plan.md",
    "/plan\0.md",
    "C:\\plan\0.md",
  ])(
    "is refused when it is relative, on another server or holds NUL: %j",
    (path) => {
      expect(absoluteFilePath.test(path)).toBe(false);
      expect(input({ kind: "file", path })._tag).toBe("Failure");
    },
  );
});

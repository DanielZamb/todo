import { createHmac, createSecretKey } from "node:crypto";
import { it } from "@effect/vitest";
import { Reset, ViewClock } from "@todo/contract";
import { Schema } from "effect";
import { expect } from "vitest";
import {
  type CursorBinding,
  createCursorCodec,
  type ResumeState,
} from "../src/feed/cursor.ts";

const key = createSecretKey(Buffer.alloc(32, 13));
const cursor = createCursorCodec(key);
const utc = {
  now: "2025-06-07T12:00:00Z",
  day: "2025-06-07",
  time_zone: "UTC",
};
const viewClock = Schema.decodeUnknownSync(ViewClock)(utc);
const binding: CursorBinding = {
  scope: "profile:work",
  generation: "generation-A",
  view_schema: 1,
  position: 7,
  day: viewClock.day,
  time_zone: viewClock.time_zone,
};
const authorized = {
  kind: "authorized",
  scope: binding.scope,
  generation: binding.generation,
  view_schema: 1,
  covers: (cut: CursorBinding) => cut.position >= 2 && cut.position <= 12,
} satisfies ResumeState;

const token = cursor.issue(binding);

it("issues a canonical Cursor at a covered cut and binds only private cut fields", () => {
  const { scope, ...rest } = binding;
  expect(cursor.issue({ ...rest, scope })).toBe(token);
  expect(cursor.decide(token, authorized)).toEqual({ kind: "resume", binding });

  const segment = token.split(".")[1];
  if (segment === undefined) throw new Error("Missing fixture payload");
  expect(
    JSON.parse(Buffer.from(segment, "base64url").toString("utf8")),
  ).toEqual({
    generation: "generation-A",
    scope: "profile:work",
    view_schema: 1,
    position: 7,
    day: "2025-06-07",
    time_zone: "UTC",
  });
});

it("issues distinct day and same-date zone successors at an equal private position", () => {
  const day = Schema.decodeUnknownSync(ViewClock)({
    ...utc,
    now: "2025-06-08T12:00:00Z",
    day: "2025-06-08",
  });
  const zone = Schema.decodeUnknownSync(ViewClock)({
    ...day,
    time_zone: "America/Bogota",
  });
  const dayCursor = cursor.issue({ ...binding, day: day.day });
  const zoneCursor = cursor.issue({
    ...binding,
    day: day.day,
    time_zone: zone.time_zone,
  });
  expect(dayCursor).not.toBe(token);
  expect(zoneCursor).not.toBe(dayCursor);
  expect(cursor.decide(zoneCursor, authorized)).toEqual({
    kind: "resume",
    binding: { ...binding, day: "2025-06-08", time_zone: "America/Bogota" },
  });
});

it("returns scope_changed for a verified Cursor from another scope", () => {
  expect(
    cursor.decide(token, { ...authorized, scope: "profile:personal" }),
  ).toEqual({
    kind: "reset",
    reason: "scope_changed",
  });
});

it("returns generation_changed across a Restore or Purge barrier", () => {
  expect(
    cursor.decide(token, { ...authorized, generation: "generation-B" }),
  ).toEqual({
    kind: "reset",
    reason: "generation_changed",
  });
});

it("checks MAC before Generation and verified Generation before scope or coverage", () => {
  const moved = {
    ...authorized,
    generation: "generation-B",
    scope: "profile:personal",
    covers: () => {
      throw new Error("Coverage queried before checking the signed binding");
    },
  };
  expect(cursor.decide(token, moved)).toEqual({
    kind: "reset",
    reason: "generation_changed",
  });
  const [version, payload, mac] = token.split(".");
  const tampered = `${version}.${payload}.${mac?.startsWith("A") ? "B" : "A"}${mac?.slice(1)}`;
  expect(cursor.decide(tampered, moved)).toEqual({
    kind: "reset",
    reason: "cursor_invalid",
  });
  expect(
    cursor.decide(token, { ...moved, generation: binding.generation }),
  ).toEqual({ kind: "reset", reason: "scope_changed" });
});

it("returns cursor_invalid after a view schema change", () => {
  expect(cursor.decide(token, { ...authorized, view_schema: 2 })).toEqual({
    kind: "reset",
    reason: "cursor_invalid",
  });
});

it("returns replay_expired for a verified cut outside retained replay", () => {
  const old = cursor.issue({ ...binding, position: 0 });
  const future = cursor.issue({ ...binding, position: 13 });
  for (const submitted of [old, future]) {
    expect(cursor.decide(submitted, authorized)).toEqual({
      kind: "reset",
      reason: "replay_expired",
    });
  }
});

it("rejects a tampered Cursor without echoing its contents", () => {
  const bad = cursor.issue({ ...binding, scope: "profile:personal" });
  const payload = bad.split(".")[1];
  const mac = token.split(".")[2];
  const decision = cursor.decide(`v1.${payload}.${mac}`, authorized);
  expect(decision).toEqual({ kind: "reset", reason: "cursor_invalid" });
  expect(
    Schema.encodeSync(Reset)(Schema.decodeUnknownSync(Reset)(decision)),
  ).toEqual({
    kind: "reset",
    reason: "cursor_invalid",
  });
  const differentKey = createCursorCodec(createSecretKey(Buffer.alloc(32, 14)));
  expect(differentKey.decide(token, authorized)).toEqual(decision);
});

it("rejects malformed tokens and through as resume input", () => {
  for (const submitted of [
    token.replace("v1.", "v2."),
    `${token}\n`,
    "",
    "not-issued",
    null,
    { generation: binding.generation, seq: 7 },
  ]) {
    expect(cursor.decide(submitted, authorized)).toEqual({
      kind: "reset",
      reason: "cursor_invalid",
    });
  }
});

it("rejects signed noncanonical payloads and malformed bindings", () => {
  const signed = (json: string) => {
    const payload = Buffer.from(json).toString("base64url");
    const mac = createHmac("sha256", key)
      .update(`todo:patch-cursor:v1.${payload}`)
      .digest("base64url");
    return `v1.${payload}.${mac}`;
  };
  const { generation, scope, view_schema, position, day, time_zone } = binding;
  const fields = { generation, scope, view_schema, position, day, time_zone };
  expect(cursor.decide(signed(JSON.stringify(fields)), authorized)).toEqual({
    kind: "resume",
    binding,
  });
  for (const submitted of [
    signed(JSON.stringify(fields, null, 2)),
    signed(JSON.stringify({ ...fields, time_zone: "Not/AZone" })),
  ]) {
    expect(cursor.decide(submitted, authorized)).toEqual({
      kind: "reset",
      reason: "cursor_invalid",
    });
  }
});

it("rejects another base64url spelling of the same signature bytes", () => {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const last = token.slice(-1);
  const alias = alphabet.charAt(alphabet.indexOf(last) + 1);
  expect(
    Buffer.from(`${token.split(".")[2]?.slice(0, -1)}${alias}`, "base64url"),
  ).toEqual(Buffer.from(token.split(".")[2] ?? "", "base64url"));
  expect(cursor.decide(`${token.slice(0, -1)}${alias}`, authorized)).toEqual({
    kind: "reset",
    reason: "cursor_invalid",
  });
});

it("emits no envelope for revocation even with malformed input", () => {
  expect(cursor.decide(token, { kind: "revoked" })).toBeUndefined();
  expect(cursor.decide("not-issued", { kind: "revoked" })).toBeUndefined();
});

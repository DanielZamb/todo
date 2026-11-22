import { randomUUID } from "node:crypto";
import { expect, it } from "@effect/vitest";

// Both builds order Review rows by code units and Mermaid nodes by localeCompare.
// The Scenario sorts ids by code units, so the two must agree on canonical UUIDs.
const codeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const hex = [..."0123456789abcdef"];

it("orders every pair of lowercase hex digits the same by locale and by code units", () => {
  for (const a of hex)
    for (const b of hex)
      expect(Math.sign(a.localeCompare(b))).toBe(codeUnits(a, b));
});

it("orders canonical lowercase UUIDs the same by locale and by code units", () => {
  const ids = Array.from({ length: 3000 }, () => randomUUID());
  expect(
    ids.every((id) =>
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(id),
    ),
  ).toBe(true);
  expect([...ids].sort((a, b) => a.localeCompare(b))).toEqual(
    [...ids].sort(codeUnits),
  );
});

it("keeps the shared prefix and the fixed hyphen positions out of the first difference", () => {
  // Hyphens sit at the same offsets in every UUID, so the first differing
  // character is always a hex digit.
  const a = "00000000-0000-4000-8000-000000000001";
  const b = "00000000-0000-4000-8000-000000000002";
  expect(a.localeCompare(b)).toBeLessThan(0);
  expect(codeUnits(a, b)).toBe(-1);
});

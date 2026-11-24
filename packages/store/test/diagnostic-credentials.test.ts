import { expect, it } from "@effect/vitest";
import type { CredentialInfo } from "@todo/domain/credentials";
import {
  diagnosticCredentialLimit,
  selectActiveCredentials,
} from "../src/diagnostics/credentials.ts";

// The credentials Diagnostics lists: in force at `now`, in the order given.
const at = (value: string) => Date.parse(value);
const base = {
  profile: null,
  scope: "read-only",
  created_at: "2026-11-01T00:00:00.000Z",
  revoked_at: null,
} as const;
const token = (
  name: string,
  expires_at: string,
  revoked_at: string | null = null,
) =>
  ({
    ...base,
    id: `id-${name}`,
    kind: "token",
    name,
    expires_at,
    revoked_at,
  }) as CredentialInfo;
const names = (credentials: readonly CredentialInfo[]) =>
  credentials.map(({ name }) => name);
const now = at("2026-11-21T13:00:00.000Z");

it("lists only credentials in force, in the order given", () => {
  const given = [
    token("a", "2026-12-01T00:00:00.000Z"),
    token("b", "2026-12-01T00:00:00.000Z", "2026-11-20T00:00:00.000Z"),
    token("c", "2026-11-01T00:00:00.000Z"),
    token("d", "2027-01-01T00:00:00.000Z"),
  ];
  const result = selectActiveCredentials(given, now, 128);
  expect(names(result.credentials)).toEqual(["a", "d"]);
  expect(result.total).toBe(2);
});

it("is out of force at exactly its expiry and in force a millisecond before", () => {
  const given = [
    token("early", "2026-11-21T13:00:00.001Z"),
    token("exact", "2026-11-21T13:00:00.000Z"),
    token("past", "2026-11-21T12:59:59.999Z"),
  ];
  expect(names(selectActiveCredentials(given, now, 128).credentials)).toEqual([
    "early",
  ]);
});

it("orders an expiry as a time, not as text: a fraction is later than its whole second", () => {
  const given = [
    token("half", "2026-11-21T13:00:00.5Z"),
    token("whole", "2026-11-21T13:00:00Z"),
  ];
  // At 13:00:00.200 the whole second has passed and the half second has not.
  const result = selectActiveCredentials(
    given,
    at("2026-11-21T13:00:00.200Z"),
    128,
  );
  expect(names(result.credentials)).toEqual(["half"]);
});

it("counts every credential in force and lists at most the limit", () => {
  const given = ["a", "b", "c", "d", "e"].map((name) =>
    token(name, "2030-01-01T00:00:00.000Z"),
  );
  const result = selectActiveCredentials(given, now, 3);
  expect(names(result.credentials)).toEqual(["a", "b", "c"]);
  expect(result.total).toBe(5);
  const none = selectActiveCredentials(given, now, 0);
  expect(none.credentials).toEqual([]);
  expect(none.total).toBe(5);
  expect(diagnosticCredentialLimit).toBe(128);
});

it("keeps a Session, which has no name, and never reaches an expiry that does not parse", () => {
  const session = {
    ...base,
    id: "id-session",
    kind: "session",
    name: null,
    scope: "read-write",
    expires_at: "2026-11-28T00:00:00.000Z",
  } as CredentialInfo;
  const odd = { ...token("odd", "not-an-instant") } as CredentialInfo;
  const result = selectActiveCredentials([session, odd], now, 128);
  expect(result.credentials.map(({ id }) => id)).toEqual([
    "id-session",
    "id-odd",
  ]);
});

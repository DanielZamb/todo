import { describe, expect, it } from "@effect/vitest";
import { isExpired } from "../src/authority/model.ts";

// The one rule for "this credential's expiry has been reached", asked by the
// answer `expired` to a bearer, by the prune of expired credentials and by the
// refusal of a Token issued already expired.
const at = (value: string) => Date.parse(value);
const credential = (expires_at: string) => ({ expires_at });

describe("isExpired", () => {
  it("is true from the expiry's own millisecond and false one millisecond before", () => {
    const expiry = credential("2026-11-21T13:00:00.000Z");
    expect(isExpired(expiry, at("2026-11-21T12:59:59.999Z"))).toBe(false);
    expect(isExpired(expiry, at("2026-11-21T13:00:00.000Z"))).toBe(true);
    expect(isExpired(expiry, at("2026-11-21T13:00:00.001Z"))).toBe(true);
  });

  it("compares times, not text: a fraction makes an expiry later even though its text sorts first", () => {
    const whole = credential("2026-11-28T13:00:00Z");
    const half = credential("2026-11-28T13:00:00.5Z");
    // ".5Z" sorts before "Z" as text but is half a second later as a time.
    expect(half.expires_at < whole.expires_at).toBe(true);
    const between = at("2026-11-28T13:00:00.200Z");
    expect(isExpired(whole, between)).toBe(true);
    expect(isExpired(half, between)).toBe(false);
    expect(isExpired(half, at("2026-11-28T13:00:00.500Z"))).toBe(true);
  });

  it("never reaches an expiry that does not parse, as candidate 15 did", () => {
    for (const expires_at of ["", "not-an-instant", "2026-13-45T99:99:99Z"])
      expect(isExpired(credential(expires_at), Number.MAX_SAFE_INTEGER)).toBe(
        false,
      );
  });

  it("reads only expires_at, so a whole credential row may be passed", () => {
    const row = {
      id: "tok_1",
      kind: "token",
      expires_at: "2026-11-21T13:00:00Z",
    };
    expect(isExpired(row, at("2026-11-21T13:00:00Z"))).toBe(true);
  });
});

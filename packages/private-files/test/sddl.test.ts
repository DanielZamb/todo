import { describe, expect, it } from "vitest";
import {
  isPrivateDescriptor,
  parseDescriptor,
  privateDescriptor,
} from "../src/sddl.ts";

const user = "S-1-5-21-1-2-3-1001";
const stranger = "S-1-5-21-1-2-3-1002";
const own = `O:${user}`;

describe("a private Windows descriptor", () => {
  it("accepts what this package creates, for a folder and for a file", () => {
    for (const directory of [true, false])
      expect(
        isPrivateDescriptor(own + privateDescriptor(user, directory), user),
      ).toBe(true);
  });

  it("accepts a home folder's inherited grants to the Owner, SYSTEM and Administrators", () => {
    expect(
      isPrivateDescriptor(
        `${own}D:AI(A;OICIID;FA;;;SY)(A;OICIID;FA;;;BA)(A;OICIID;FA;;;${user})`,
        user,
      ),
    ).toBe(true);
  });

  it.each([
    ["Everyone reads", `${own}D:P(A;;FA;;;${user})(A;;FR;;;WD)`],
    ["Users may write", `${own}D:AI(A;ID;0x1301bf;;;BU)`],
    ["another account", `${own}D:(A;OICIID;0x1301bf;;;${stranger})`],
    ["only the children of a folder", `${own}D:P(A;OICIIO;FA;;;WD)`],
    ["another owner", `O:${stranger}D:P(A;;FA;;;${user})`],
    ["SYSTEM as the owner", `O:SYD:P(A;;FA;;;${user})`],
    ["no access list", `${own}D:NO_ACCESS_CONTROL`],
    ["no DACL part", own],
    ["a conditional grant", `${own}D:(XA;;FA;;;WD;(@User.x == "y"))`],
    ["text that is not SDDL", "nonsense"],
    ["a grant with no trustee", `${own}D:(A;;FA)`],
  ])("refuses %s", (_, sddl) => {
    expect(isPrivateDescriptor(sddl, user)).toBe(false);
  });

  it("ignores a deny, and accepts the owner's own special names", () => {
    expect(
      isPrivateDescriptor(
        `O:BAD:P(D;;FA;;;WD)(A;;FA;;;OW)(A;OICIIO;FA;;;CO)(A;;FA;;;${user})`,
        user,
      ),
    ).toBe(true);
    // CREATOR OWNER that applies to the folder itself is not the inherit-only template.
    expect(isPrivateDescriptor(`${own}D:P(A;;FA;;;CO)`, user)).toBe(false);
  });

  it("reads LA as this account only when it is the built-in administrator", () => {
    const sddl = "O:LAD:P(A;;FA;;;LA)";
    expect(isPrivateDescriptor(sddl, "S-1-5-21-1-2-3-500")).toBe(true);
    expect(isPrivateDescriptor(sddl, user)).toBe(false);
  });

  it("keeps an empty access list apart from none", () => {
    expect(parseDescriptor(`${own}D:P`)?.aces).toEqual([]);
    expect(parseDescriptor(own)?.aces).toBeUndefined();
  });
});

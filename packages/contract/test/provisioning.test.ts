import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  decodeProvisioningFrame,
  encodeProvisioningFrame,
  ProvisioningReply,
} from "../src/provisioning.ts";

it("round-trips an optional committed setup position only on initialized", () => {
  const position = { generation: "initial", seq: 1 };
  const replies: readonly ProvisioningReply[] = [
    { kind: "initialized", operation_position: position },
    { kind: "initialized" },
    { kind: "refused", code: "owner_exists" },
  ];
  for (const reply of replies) {
    expect(
      decodeProvisioningFrame(
        ProvisioningReply,
        encodeProvisioningFrame(reply),
      ),
    ).toEqual(reply);
  }
  const decode = Schema.decodeUnknownOption(ProvisioningReply, {
    onExcessProperty: "error",
  });
  expect(
    decode({
      kind: "initialized",
      operation_position: { generation: "initial", seq: 0 },
    })._tag,
  ).toBe("None");
  expect(
    decode({
      kind: "refused",
      code: "owner_exists",
      operation_position: position,
    })._tag,
  ).toBe("None");
});

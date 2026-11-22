import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { CONTRACT_ID } from "@todo/contract";
import { assertServedContract, publishedContract } from "./auth-contract.ts";

const published = await publishedContract();

it("takes the contract ID from the package and the document from the committed OpenAPI bytes", () => {
  expect(published.contract).toBe(CONTRACT_ID);
  expect(published.document).toBe(
    createHash("sha256")
      .update(
        readFileSync(
          new URL("../../../packages/contract/openapi.json", import.meta.url),
        ),
      )
      .digest("hex"),
  );
  expect(published.operations).toBeGreaterThan(40);
});

it("accepts a server that speaks the published contract and document", () => {
  expect(() =>
    assertServedContract(
      { contract: published.contract, documentSha256: published.document },
      published,
    ),
  ).not.toThrow();
});

it("refuses a server whose contract differs from the source's, and one whose document does", () => {
  expect(() =>
    assertServedContract(
      { contract: "0".repeat(64), documentSha256: published.document },
      published,
    ),
  ).toThrow(/another contract/);
  expect(() =>
    assertServedContract(
      { contract: published.contract, documentSha256: "0".repeat(64) },
      published,
    ),
  ).toThrow(/another OpenAPI document/);
});

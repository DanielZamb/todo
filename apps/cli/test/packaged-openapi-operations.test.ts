import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  countOpenApiOperations,
  readOpenApiOperationCount,
} from "./packaged/openapi-operations.ts";

const openapiPath = resolve(
  import.meta.dirname,
  "../../../packages/contract/openapi.json",
);
const HTTP_METHODS = new Set([
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
]);

function makeOpenApiDocument(totalOperations: number) {
  const methods = ["get", "post", "put", "patch", "delete"] as const;
  const paths: Record<string, Record<string, unknown>> = {};
  let remaining = totalOperations;
  let index = 0;
  while (remaining > 0) {
    const item: Record<string, unknown> = {
      parameters: [{ name: "shared", in: "query" }],
    };
    for (const method of methods) {
      if (remaining === 0) break;
      item[method] = { responses: { "200": { description: "ok" } } };
      remaining -= 1;
    }
    paths[`/resource-${index}`] = item;
    index += 1;
  }
  return { openapi: "3.1.0", paths };
}

describe("packaged OpenAPI operation counter", () => {
  it("matches the committed packages/contract/openapi.json operation count", () => {
    const parsed = JSON.parse(readFileSync(openapiPath, "utf8")) as {
      paths: Record<string, Record<string, unknown>>;
    };
    const independentCount = Object.values(parsed.paths).reduce(
      (sum, item) =>
        sum +
        Object.keys(item).filter((key) => HTTP_METHODS.has(key.toLowerCase()))
          .length,
      0,
    );

    const count = readOpenApiOperationCount(openapiPath);
    expect(count).toBeGreaterThanOrEqual(48);
    expect(count).toBe(independentCount);
    expect(countOpenApiOperations(parsed)).toBe(count);
  });

  it("scales accurately across contract sizes (15, 48, 56)", () => {
    expect(countOpenApiOperations(makeOpenApiDocument(15))).toBe(15);
    expect(countOpenApiOperations(makeOpenApiDocument(48))).toBe(48);
    expect(countOpenApiOperations(makeOpenApiDocument(56))).toBe(56);
  });

  it("counts all eight OpenAPI HTTP methods and ignores non-method path-item fields", () => {
    const doc = {
      paths: {
        "/all-methods": {
          $ref: "#/components/pathItems/All",
          summary: "All HTTP methods",
          description: "Path-item metadata must not be counted",
          servers: [{ url: "https://example.invalid" }],
          parameters: [{ name: "id", in: "path", required: true }],
          get: {},
          PUT: {},
          post: {},
          delete: {},
          options: {},
          head: {},
          patch: {},
          trace: {},
        },
        "/empty": {},
      },
    };
    expect(countOpenApiOperations(doc)).toBe(8);
  });

  it("rejects malformed OpenAPI documents and non-object path items", () => {
    for (const invalid of [
      null,
      "not-an-object",
      [],
      {},
      { paths: null },
      { paths: [] },
      { paths: { "/broken": null } },
      { paths: { "/broken": [] } },
    ]) {
      expect(() => countOpenApiOperations(invalid)).toThrow();
    }
  });

  it("loads directly under node --experimental-strip-types", () => {
    const stdout = execFileSync(
      "node",
      [
        "--experimental-strip-types",
        "--input-type=module",
        "-e",
        'import { readOpenApiOperationCount } from "./packaged/openapi-operations.ts"; process.stdout.write(String(readOpenApiOperationCount(process.argv[1])));',
        openapiPath,
      ],
      { cwd: import.meta.dirname, encoding: "utf8" },
    );
    expect(stdout).toBe(String(readOpenApiOperationCount(openapiPath)));
  });
});

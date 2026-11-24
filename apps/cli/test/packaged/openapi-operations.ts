import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const OPENAPI_HTTP_METHODS =
  /^(get|put|post|delete|options|head|patch|trace)$/iu;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Count HTTP operation entries across an OpenAPI document's `paths` object. */
export function countOpenApiOperations(document: unknown): number {
  assert(isRecord(document), "OpenAPI document must be an object");
  const { paths } = document;
  assert(isRecord(paths), "OpenAPI document must contain a paths object");

  let operations = 0;
  for (const pathItem of Object.values(paths)) {
    assert(isRecord(pathItem), "OpenAPI path item must be an object");
    for (const key of Object.keys(pathItem)) {
      if (OPENAPI_HTTP_METHODS.test(key)) operations += 1;
    }
  }
  return operations;
}

/** Read an OpenAPI JSON file from disk and return its operation count. */
export function readOpenApiOperationCount(filePath: string): number {
  const document: unknown = JSON.parse(readFileSync(filePath, "utf8"));
  return countOpenApiOperations(document);
}

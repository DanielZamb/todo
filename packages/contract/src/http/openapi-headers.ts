import type { OpenApi } from "effect/http-api";
import { CONTRACT_MAJOR, CONTRACT_MAJOR_HEADER } from "./major.ts";

export function withOpenApiContractMajor(
  document: Partial<OpenApi.OpenAPISpec>,
) {
  for (const path of Object.values(document.paths ?? {})) {
    for (const operation of Object.values(path)) {
      if (!operation || !("responses" in operation)) continue;
      for (const response of Object.values(operation.responses)) {
        response.headers = {
          ...response.headers,
          [CONTRACT_MAJOR_HEADER]: {
            required: true,
            description: "Major version of the Todo HTTP contract",
            schema: { type: "string", const: String(CONTRACT_MAJOR) },
          },
        };
      }
    }
  }
  return document;
}

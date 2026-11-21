import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { QueryRejected } from "./errors.ts";
import { CONTRACT_MAJOR } from "./major.ts";

export const Health = Schema.Struct({
  service: Schema.Literal("todo-server"),
  contract: Schema.String,
  build: Schema.String,
  contract_major: Schema.Literal(CONTRACT_MAJOR),
});
export type Health = typeof Health.Type;

export const System = HttpApiGroup.make("system").add(
  HttpApiEndpoint.get("health", "/health", {
    success: Health,
    error: QueryRejected,
  }),
);

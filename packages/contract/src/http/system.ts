import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { QueryRejected } from "./errors.ts";
import { CONTRACT_MAJOR } from "./major.ts";

/**
 * Names one server's database, so a client that reaches a host by several addresses can tell that it is the same one.
 * It is public, so it catches a wrong address and does not stop an attacker, who can repeat it.
 */
export const HostId = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_-]{8,64}$/u),
);

export const Health = Schema.Struct({
  service: Schema.Literal("todo-server"),
  contract: Schema.String,
  build: Schema.String,
  contract_major: Schema.Literal(CONTRACT_MAJOR),
  /** Absent from a server older than this field. */
  host_id: Schema.optionalKey(HostId),
});
export type Health = typeof Health.Type;

export const System = HttpApiGroup.make("system").add(
  HttpApiEndpoint.get("health", "/health", {
    success: Health,
    error: QueryRejected,
  }),
);

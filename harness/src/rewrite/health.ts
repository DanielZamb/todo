import { Schema } from "effect";
import type { RewriteBuild } from "./build.ts";

export async function readRewriteHealth(
  response: Response,
  build: Pick<RewriteBuild, "source" | "major" | "contract">,
) {
  if (response.status !== 200)
    throw new Error(`Rewrite GET /health returned HTTP ${response.status}`);
  if (response.headers.get("x-todo-contract-major") !== String(build.major))
    throw new Error("Rewrite GET /health contract major header mismatch");
  const decode = Schema.decodeUnknownSync(
    Schema.Struct({
      service: Schema.Literal("todo-server"),
      build: Schema.Literal(build.source),
      contract_major: Schema.Literal(build.major),
      contract: Schema.Literal(build.contract),
    }),
  );
  return decode(await response.json());
}

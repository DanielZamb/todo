import { Schema } from "effect";

export const candidate15Source = "d9a9ef9a8f7f1c49ba309025d33016471389669f";
const candidate15Contract =
  "4c932cfc8b3dea7c53565e421b9f0c583c3b43e064d69b6034b76cfdde5cc0bc";

export function readCandidate15Version(result: {
  exitCode: number | null;
  stdout: string;
}) {
  const [build, contract] =
    result.stdout
      .match(/^todo 0\.1\.0 build=([0-9a-f]{7,40}) contract=([0-9a-f]{64})\n$/)
      ?.slice(1) ?? [];
  if (
    result.exitCode !== 0 ||
    build === undefined ||
    !candidate15Source.startsWith(build) ||
    contract !== candidate15Contract
  )
    throw new Error(
      "Candidate 15 CLI --version did not match the pinned build and contract",
    );
  return { build, contract };
}

export async function readCandidate15Health(response: Response, build: string) {
  if (response.status !== 200)
    throw new Error(
      `Candidate 15 GET /health returned HTTP ${response.status}`,
    );
  const health = Schema.Struct({
    service: Schema.Literal("todo-server"),
    contract: Schema.Literal(candidate15Contract),
    build: Schema.Literal(build),
  });
  return Schema.decodeUnknownSync(health)(await response.json());
}

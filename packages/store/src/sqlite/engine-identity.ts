import { Schema } from "effect";

export const EngineIdentity = Schema.Struct({
  version: Schema.String,
  sourceId: Schema.String,
});
export type EngineIdentity = typeof EngineIdentity.Type;

const minimumEngineVersion = "3.51.3";

export function requireEngineIdentity(
  found: EngineIdentity,
  expected: EngineIdentity,
): EngineIdentity {
  const parts = found.version.split(".").map(Number);
  if (
    parts.length !== 3 ||
    parts.some((part) => !Number.isSafeInteger(part) || part < 0) ||
    parts.join(".") !== found.version
  ) {
    throw new Error(
      `Invalid SQLite Engine version ${JSON.stringify(found.version)}`,
    );
  }
  const identity = `SQLite Engine ${found.version} (${found.sourceId})`;
  if (Bun.semver.order(found.version, minimumEngineVersion) < 0) {
    throw new Error(`Found ${identity}. Minimum is ${minimumEngineVersion}.`);
  }
  if (
    found.version !== expected.version ||
    found.sourceId !== expected.sourceId
  ) {
    throw new Error(
      `Found ${identity}. Expected packaged SQLite Engine ${expected.version} (${expected.sourceId}).`,
    );
  }
  return found;
}

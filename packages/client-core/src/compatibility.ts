import { CONTRACT_MAJOR, CONTRACT_MAJOR_HEADER } from "@todo/contract";
import { Schema } from "effect";
import { invalidResponse, runtimeFailure } from "./failures.ts";

const readMajor = Schema.decodeUnknownOption(
  Schema.Struct({
    contract_major: Schema.Int,
    build: Schema.optionalKey(Schema.Unknown),
  }),
);
const isBuild = Schema.is(
  Schema.String.check(Schema.isPattern(/^(?:[a-f0-9]{40}|dev)$/u)),
);

export function assertMajor(observed: string | number | null) {
  if (observed === CONTRACT_MAJOR || observed === String(CONTRACT_MAJOR))
    return;
  const displayed =
    observed === null
      ? "missing"
      : typeof observed === "number" || /^\d{1,16}$/u.test(observed)
        ? observed
        : "invalid";
  throw runtimeFailure(
    "incompatible_contract",
    `Todo contract major mismatch: client expects ${CONTRACT_MAJOR}, server reports ${displayed}.`,
  );
}

export function assertResponseCompatibility(response: Response) {
  if (response.status === 413)
    throw runtimeFailure("request_too_large", "The Todo request is too large.");
  assertMajor(response.headers.get(CONTRACT_MAJOR_HEADER));
}

export function assertHealthIdentity(value: unknown) {
  const major = readMajor(value);
  assertMajor(major._tag === "Some" ? major.value.contract_major : null);
  if (major._tag === "Some" && typeof major.value.build === "string")
    assertBuild(major.value.build);
}

export function assertBuild(build: string) {
  if (!isBuild(build))
    throw invalidResponse("The Todo build must be a full Git SHA or dev.");
}

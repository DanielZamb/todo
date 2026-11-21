import { it } from "@effect/vitest";
import { attributionWitness } from "./keychain-attribution-cases.ts";

it(
  "excludes only positively attributed external provisional A.6 signatures",
  attributionWitness,
);

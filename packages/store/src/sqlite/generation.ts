import { Schema } from "effect";
import type { ReadLease } from "./transactions.ts";

export const Generation = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
const readGeneration = Schema.decodeUnknownSync(
  Schema.Struct({ generation: Generation }),
);

export function generationOf(reader: ReadLease) {
  const [row] = reader.all(
    "SELECT generation FROM store_state WHERE singleton = 1",
  );
  return readGeneration(row).generation;
}

const decodePublicPosition = Schema.decodeUnknownSync(
  Schema.Struct({
    generation: Schema.NonEmptyString,
    seq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
);

export type PublicPosition = ReturnType<typeof decodePublicPosition>;

export function readPublicPosition(
  reader: ReadLease,
  seq?: number,
): PublicPosition {
  const [row] = reader.all(
    `SELECT public_generation AS generation,
      coalesce(?, (SELECT max(seq) FROM op_log), 0) AS seq
      FROM store_state WHERE singleton = 1`,
    seq ?? null,
  );
  return decodePublicPosition(row);
}

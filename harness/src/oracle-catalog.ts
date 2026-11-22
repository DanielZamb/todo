import { createHash } from "node:crypto";
import { Schema } from "effect";

export const storeUserVersion = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
);

const catalogContext = Schema.decodeUnknownOption(
  Schema.Struct({
    session: Schema.Struct({ storeUserVersion }),
    observed: Schema.Struct({
      status: Schema.Literal(200),
      body: Schema.Struct({
        unchanged: Schema.Literal(false),
        profiles: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            name: Schema.String,
            created_at: Schema.String,
            updated_at: Schema.String,
          }),
        ),
      }),
    }),
  }),
);

export function matchesCatalogStamp(value: unknown, context: unknown) {
  const decoded = catalogContext(context);
  if (decoded._tag === "None") return false;
  const { session, observed } = decoded.value;
  const tuples = observed.body.profiles.map((profile) => [
    profile.id,
    profile.name,
    profile.created_at,
    profile.updated_at,
  ]);
  return (
    value ===
    createHash("sha256")
      .update(JSON.stringify([session.storeUserVersion, tuples]))
      .digest("hex")
  );
}

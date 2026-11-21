import { createHmac, type KeyObject, timingSafeEqual } from "node:crypto";
import { Cursor, type Reset, type ResetReason, Through } from "@todo/contract";
import { CalendarDate, TimeZoneId } from "@todo/domain";
import { Option, Schema } from "effect";

const Binding = Schema.Struct({
  generation: Through.fields.generation,
  scope: Schema.NonEmptyString,
  view_schema: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  position: Through.fields.seq,
  day: CalendarDate,
  time_zone: TimeZoneId,
});
export type CursorBinding = typeof Binding.Type;

export type ResumeState =
  | { readonly kind: "revoked" }
  | (Pick<CursorBinding, "scope" | "generation" | "view_schema"> & {
      readonly kind: "authorized";
      readonly covers: (binding: CursorBinding) => boolean;
    });

type ResumeDecision =
  | { readonly kind: "resume"; readonly binding: CursorBinding }
  | Reset
  | undefined;

const reset = (reason: ResetReason): Reset => ({ kind: "reset", reason });
const tokenPattern = /^v1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/;
const decodeBinding = Schema.decodeUnknownOption(
  Schema.fromJsonString(Binding),
);

function encode({
  generation,
  scope,
  view_schema,
  position,
  day,
  time_zone,
}: CursorBinding) {
  const json = JSON.stringify({
    generation,
    scope,
    view_schema,
    position,
    day,
    time_zone,
  });
  return Buffer.from(json).toString("base64url");
}

export function createCursorCodec(key: KeyObject) {
  const sign = (payload: string) =>
    createHmac("sha256", key)
      .update(`todo:patch-cursor:v1.${payload}`)
      .digest();

  function issue(binding: CursorBinding): Cursor {
    const payload = encode(binding);
    return Cursor.make(`v1.${payload}.${sign(payload).toString("base64url")}`);
  }

  function verify(submitted: unknown): CursorBinding | undefined {
    if (typeof submitted !== "string") return undefined;
    const match = tokenPattern.exec(submitted);
    if (!match) return undefined;
    const [, payload, signature] = match;
    if (payload === undefined || signature === undefined) return undefined;
    const mac = Buffer.from(signature, "base64url");
    if (
      mac.toString("base64url") !== signature ||
      !timingSafeEqual(mac, sign(payload))
    ) {
      return undefined;
    }
    const binding = decodeBinding(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    if (Option.isNone(binding) || encode(binding.value) !== payload)
      return undefined;
    return binding.value;
  }

  function decide(submitted: unknown, state: ResumeState): ResumeDecision {
    if (state.kind === "revoked") return undefined;
    const binding = verify(submitted);
    if (!binding) return reset("cursor_invalid");
    if (binding.scope !== state.scope) return reset("scope_changed");
    if (binding.generation !== state.generation)
      return reset("generation_changed");
    if (binding.view_schema !== state.view_schema)
      return reset("cursor_invalid");
    if (!state.covers(binding)) return reset("replay_expired");
    return { kind: "resume", binding };
  }

  return { issue, decide };
}

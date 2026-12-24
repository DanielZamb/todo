/**
 * The two messages the CLI prints for a refusal it may or may not have asked the server about (unit B of the Oracle's method parity, P1 b601c5b4).
 * "Profile not found; run todo init --profile <name>" comes back from the server's 403 `profile_scope` or 404 and from nowhere else in the rewrite's
 * CLI; "target Profile not found; ..." comes back after a server 403 or 422 for a Token and, with no request at all, for a session. The output is the same
 * either way, so a step that prints one says in its `refusal` field whether authorization failed, the Profile never existed, or the CLI answered locally.
 */
export const ambiguousProfileMessages = [
  "Profile not found; run todo init --profile",
  "target Profile not found; run todo init --profile",
] as const;

type Json = unknown;
const record = (value: Json): { readonly [key: string]: Json } | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as { readonly [key: string]: Json })
    : undefined;

/** Whether a step expects one of the two messages, in a literal value or in a text of bytes. Reads the Scenario as plain JSON, as the position list does. */
export function printsAmbiguousProfileMessage(step: Json): boolean {
  const body = record(step);
  if (body === undefined || !Array.isArray(body.expect)) return false;
  const says = (text: Json) =>
    typeof text === "string" &&
    ambiguousProfileMessages.some((message) => text.includes(message));
  return body.expect.some((entry) => {
    const check = record(entry);
    if (check === undefined) return false;
    return (
      says(check.value) ||
      (Array.isArray(check.bytes) && check.bytes.some((part) => says(part)))
    );
  });
}

import { describeAuthRejection } from "@todo/client-core";
import type { AuthRejectionPage } from "@todo/contract";
import { Option, Schema } from "effect";
import {
  type Format,
  generatedAt,
  invalidArgs,
  iso,
  printJson,
} from "./output.ts";

/** `todo diagnostics rejections`: a page of refused sign-ins and access attempts. Written out, so a field the contract gains is dropped. */
export const AuthRejectionsResponse = Schema.Struct({
  generated_at: Schema.String,
  rejections: Schema.Array(
    Schema.Struct({
      seq: Schema.Int,
      occurred_at: Schema.String,
      action: Schema.String,
      detail: Schema.String,
      actor: Schema.String,
      actor_kind: Schema.String,
      actor_label: Schema.optionalKey(Schema.String),
      profile: Schema.NullOr(Schema.String),
    }),
  ),
  next_before: Schema.NullOr(Schema.Int),
});

export function wholeNumber(
  flag: string,
  value: Option.Option<string>,
  maximum: number,
): number | undefined {
  if (Option.isNone(value)) return undefined;
  const parsed = /^\d+$/u.test(value.value) ? Number(value.value) : Number.NaN;
  if (!(parsed >= 1 && parsed <= maximum))
    throw invalidArgs(
      `${flag} must be a whole number from 1${maximum === Number.MAX_SAFE_INTEGER ? "" : ` to ${maximum}`}`,
    );
  return parsed;
}

// A Token's name is free text: a tab or a line end in it would break the row it is on.
const cell = (text: string) => text.replace(/\s+/gu, " ");

export function renderAuthRejections(
  page: AuthRejectionPage,
  format: Format,
): string {
  if (format === "json")
    return printJson(AuthRejectionsResponse, {
      generated_at: generatedAt(),
      ...page,
    });
  if (format === "table") {
    const rows = page.rejections.map((row) =>
      [
        row.seq,
        iso(row.occurred_at),
        row.action,
        row.detail,
        row.actor_kind,
        cell(row.actor_label ?? "-"),
        row.profile ?? "-",
      ].join("\t"),
    );
    return `${["SEQ\tTIME\tACTION\tREASON\tACTOR\tTOKEN\tPROFILE", ...rows].join("\n")}\n`;
  }
  if (page.rejections.length === 0)
    return "# Refused access attempts\n\n_None._\n";
  const lines = page.rejections.map((row) => {
    const { attempt, reason, who } = describeAuthRejection(row);
    return `- ${iso(row.occurred_at)} ${attempt}: ${reason} (${cell(who)}${row.profile === null ? "" : `, Profile ${row.profile}`})`;
  });
  const older =
    page.next_before === null
      ? ""
      : `\nOlder ones: todo diagnostics rejections --before ${page.next_before}\n`;
  return `# Refused access attempts\n\n${lines.join("\n")}\n${older}`;
}

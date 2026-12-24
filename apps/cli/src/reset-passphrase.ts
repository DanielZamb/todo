import { readFileSync } from "node:fs";
import { CliFailure, invalidArgs } from "./output.ts";

// `todo reset-passphrase`: the parts of candidate 15's command (apps/cli/src/main.ts:551-631 at d9a9ef9a) that are not
// the transport. Every text and exit code is candidate 15's; the macOS check comes before anything is sent.

export type ResetSecrets = { readonly account: string; readonly next: string };

// Candidate 15 reads the whole of stdin, splits on line feeds and drops only a trailing carriage return from each line:
// the first line is the macOS account password, the second the new owner passphrase, any further line is ignored.
// Nothing is trimmed, so a passphrase may begin or end with a space.
export function parseResetInput(text: string): ResetSecrets {
  const [account = "", next = ""] = text
    .split("\n")
    .map((line) => line.replace(/\r$/, ""));
  return { account, next };
}

export function readResetInput(): ResetSecrets {
  const input = readFileSync(0);
  try {
    return parseResetInput(input.toString("utf8"));
  } finally {
    input.fill(0);
  }
}

// The interactive prompts are used only on a terminal, with no --password-stdin, and not for JSON.
export const resetIsInteractive = ({
  isTTY,
  passwordStdin,
  format,
}: {
  readonly isTTY: boolean;
  readonly passwordStdin: boolean;
  readonly format: string;
}) => isTTY && !passwordStdin && format !== "json";

export const resetNeedsStdin = () =>
  invalidArgs(
    "pass --password-stdin with the macOS account password on the first line and the new owner passphrase on the second",
  );

export const resetPassphrasesDiffer = () =>
  invalidArgs("the two new passphrases differ");

export const resetNeedsBoth = () =>
  invalidArgs(
    "both the macOS account password and the new owner passphrase are required",
  );

export const macPasswordRefused = () =>
  new CliFailure(
    3,
    "auth_required",
    "macOS did not accept that login password for this account",
  );

/** Said before any secret is asked for: elsewhere no password can pass, and a refusal of it would send its owner looking for a typo. */
export const resetNeedsMacos = () =>
  new CliFailure(
    1,
    "unsupported",
    "todo reset-passphrase checks the macOS login password, so it runs only on macOS",
  );

export const resetSucceeded = (sessions: number) =>
  `owner passphrase reset; ${sessions} Session${sessions === 1 ? "" : "s"} revoked. Run todo login.\n`;

// The order is the rule: both secrets present, then macOS proves the account, and only then is the new passphrase sent.
export async function resetPassphraseFlow({
  secrets,
  verify,
  send,
}: {
  readonly secrets: ResetSecrets;
  readonly verify: (password: string) => Promise<boolean>;
  readonly send: (passphrase: string) => Promise<{ sessions_revoked: number }>;
}) {
  if (!secrets.account || !secrets.next) throw resetNeedsBoth();
  if (!(await verify(secrets.account))) throw macPasswordRefused();
  return send(secrets.next);
}

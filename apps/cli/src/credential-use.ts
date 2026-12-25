import { HttpRefusal } from "@todo/client-core";
import {
  type AuthSelection,
  formatShellArg,
  selectedRemote,
} from "./auth-recovery.ts";
import type { sessionFile } from "./session-files.ts";

export const isRejected = (error: unknown) =>
  error instanceof HttpRefusal && error.status === 401;

/**
 * Makes the first request of a command that an Access Token may run too. When the sign-in on a remote host has ended,
 * the token that is stored beside it takes over for the whole command. The server decides that, never this computer.
 */
export async function withWorkingCredential<A>(
  session: Pick<ReturnType<typeof sessionFile>, "standIn">,
  credential: string,
  selection: AuthSelection,
  request: (credential: string) => Promise<A>,
): Promise<{ readonly credential: string; readonly value: A }> {
  try {
    return { credential, value: await request(credential) };
  } catch (error) {
    const token = isRejected(error) ? session.standIn(credential) : undefined;
    if (token === undefined) throw error;
    const value = await request(token);
    const remote = formatShellArg(selectedRemote(selection) ?? "local");
    process.stderr.write(
      `The sign-in on ${remote} has ended, so this command uses the stored Access Token. todo logout --profile ${formatShellArg(selection.profile)} --remote ${remote} forgets the old sign-in.\n`,
    );
    return { credential: token, value };
  }
}

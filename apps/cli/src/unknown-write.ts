import {
  type AuthSelection,
  formatLoginRecoveryCommand,
  formatShellArg,
  selectedRemote,
} from "./auth-recovery.ts";

/**
 * How to find out whether a write arrived whose answer got lost. The error text is the same for every command and speaks
 * of History, which needs a Task id that somebody who just added a Task does not have.
 */
export function unknownWriteHint(
  command: string | undefined,
  selection: AuthSelection,
): string | undefined {
  const remote = selectedRemote(selection);
  const run = (words: string) =>
    [
      `todo ${words} --profile ${formatShellArg(selection.profile)}`,
      ...(selection.credentialProfile === undefined
        ? []
        : [
            `--credential-profile ${formatShellArg(selection.credentialProfile)}`,
          ]),
      ...(remote === undefined ? [] : [`--remote ${formatShellArg(remote)}`]),
    ].join(" ");
  switch (command) {
    case "login":
      return `run ${formatLoginRecoveryCommand(selection)} again. No Task was touched.`;
    case "add":
      return `look for its title with ${run("list")} before you add the Task again, or it may be there twice.`;
    case "copy":
      return "look for the copies in the target Profile with todo list before you copy again, or they may be there twice.";
    case "move":
    case "rm":
    case "purge":
      return `check whether the Task is still there with ${run("show <task-id>")}. If it is not, the command was applied.`;
    case "edit":
    case "done":
    case "cancel":
    case "reopen":
    case "skip":
    case "attach":
    case "detach":
    case "label-attachment":
    case "upload-attachment":
    case "revert":
    case "depend":
    case "undepend":
      return `read the Task with ${run("show <task-id>")}. If its Version went up, the command may have been applied. Sending it again with the same --expected-version cannot apply it twice.`;
    case "import":
    case "batch-edit":
    case "batch-depend":
    case "attach-many":
      return "run the same command with --dry-run first. It shows what is still to be done.";
    case "token.issue":
    case "token.revoke":
      return `check ${run("token list")}. The secret of a token whose answer got lost cannot be read again, so revoke such a token and issue another.`;
    case "snapshot.create":
    case "snapshot.restore":
    case "snapshot.delete":
      return `check ${run("snapshot list")} before you try again.`;
    default:
      return undefined;
  }
}

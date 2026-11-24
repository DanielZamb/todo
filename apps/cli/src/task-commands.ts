import { attachmentImageCommands } from "./attachment-image-commands.ts";
import type { CommandHost } from "./command-context.ts";
import { planningCommands } from "./planning-commands.ts";
import { taskReads } from "./task-reads.ts";
import { taskRevert } from "./task-revert.ts";
import { taskTransfers } from "./task-transfer.ts";
import { taskWrites } from "./task-writes.ts";

// Every command that works inside a Profile, in the order the program lists them. All of them reach
// their Profile through `scopedTask` (task-scope.ts), which is why one test runs the same list.
export const taskCommands = (host: CommandHost) =>
  [
    ...taskWrites(host),
    ...taskTransfers(host),
    taskRevert(host),
    ...attachmentImageCommands(host),
    ...taskReads(host),
    ...planningCommands(host),
  ] as const;

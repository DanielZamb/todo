import { attachmentCommands } from "./attachment-commands.ts";
import { attachmentImageCommands } from "./attachment-image-commands.ts";
import { bulkCommands } from "./bulk-commands.ts";
import { catalogCommand } from "./catalog-commands.ts";
import type { CommandHost } from "./command-context.ts";
import { parseCommand } from "./parse-command.ts";
import { planningCommands } from "./planning-commands.ts";
import { withGuide } from "./reference.ts";
import { taskDependencies } from "./task-dependencies.ts";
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
    ...taskDependencies(host),
    ...bulkCommands(host),
    ...attachmentCommands(host),
    ...attachmentImageCommands(host),
    ...taskReads(host),
    catalogCommand(host),
    ...planningCommands(host),
    parseCommand(host).pipe(withGuide("parse")),
  ] as const;

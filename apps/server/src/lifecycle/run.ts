import { isAbsolute } from "node:path";
import { managedServiceLabel } from "@todo/contract/lifecycle";
import { Effect } from "effect";
import type { LifecycleVerb } from "../command.ts";
import { parsePort } from "../config.ts";
import { Refused } from "./failure.ts";
import { install } from "./install.ts";
import type { Launchctl } from "./launchctl.ts";
import { service } from "./service.ts";
import { status } from "./status.ts";
import { uninstall } from "./uninstall.ts";

/** Everything a lifecycle verb needs from the process it runs in, so a test can name each part. */
export interface LifecycleContext {
  readonly platform: string;
  readonly uid: number | undefined;
  readonly env: NodeJS.ProcessEnv;
  readonly home: string;
  readonly run: Launchctl;
  readonly build: string;
  readonly contract: string;
  /** The program an install would run: this binary, if it is the compiled one. */
  readonly executable: string;
  readonly compiled: boolean;
}

const fail = (message: string) => Effect.fail(new Refused(message));

/**
 * One lifecycle verb, in candidate 15's order: macOS, the user, then the label
 * (refused here, before any file or launchctl access, whatever the verb),
 * and for an install the database, the port and the compiled binary.
 */
export const runLifecycle = (verb: LifecycleVerb, context: LifecycleContext) =>
  Effect.gen(function* () {
    if (context.platform !== "darwin")
      return yield* fail("LaunchAgent lifecycle requires macOS");
    const { uid } = context;
    if (uid === undefined)
      return yield* fail("Cannot determine the current user");
    const subject = yield* Effect.try({
      try: () =>
        service({
          home: context.home,
          uid,
          label: context.env.TODO_SERVICE_LABEL ?? managedServiceLabel,
          run: context.run,
          build: context.build,
          contract: context.contract,
        }),
      catch: (cause) =>
        cause instanceof Error ? cause : new Error(String(cause)),
    });
    if (verb === "status") return yield* status(subject);
    if (verb === "uninstall") return yield* uninstall(subject);
    const database = context.env.TODO_DB;
    if (database === undefined)
      return yield* fail("TODO_DB is required for install");
    const port = yield* Effect.try({
      try: () => parsePort(context.env.TODO_PORT ?? "4311"),
      catch: (cause) =>
        cause instanceof Error ? cause : new Error(String(cause)),
    });
    if (!isAbsolute(database))
      return yield* fail("TODO_DB must be absolute for install");
    if (!context.compiled)
      return yield* fail("Install requires the compiled todo-server binary");
    return yield* install(subject, {
      executable: context.executable,
      database,
      port,
    });
  });

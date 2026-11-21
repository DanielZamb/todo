# Candidate 15 runner

Run the supervisor with Bun on macOS from a full-access shell. Node is required for the five standing-orders isolation controls. Each runner proves a fresh sandbox profile before it launches a candidate executable. It uses an exclusive loopback listener on 14310 for the controls and stops if the port is occupied.

`withCandidate15Build` takes an absolute path to a local candidate repository and the absolute pnpm store path. It makes an independent detached clone in the user temp directory, uses the cached lockfile dependencies, and compiles `todo` and `todo-server` with the clone's own compiler script. It supplies an absolute bin directory for the duration of the callback. For an existing build, pass the directory directly to `withCandidate15Runner`. Supply only binaries from the pinned source. The runner reports their SHA-256 hashes and checks the CLI and HTTP build and contract values.

```ts
import { withCandidate15Runner } from "./harness/src/index.ts";

await withCandidate15Runner({ binDirectory }, async (candidate) => {
  await candidate.withSession(async (session) => {
    const result = await session.cli(["--version"]);
    const health = await session.request("/health");
    console.log(result.exitCode, health.status);
  });
});
```

Use one `withSession` callback per Scenario. Await each command and request within its callback. The session owns a fresh HOME, SQLite database, credential state, and kernel-assigned port. Supply scratch fixture paths for CLI file arguments. The CLI returns stdout, stderr, exit code, and signal. Pass any scratch passphrase on stdin. The runner controls `--db` and `--server` and refuses the `reset-passphrase` subcommand, which uses macOS account authentication.

`session.request` forwards a bounded, buffered request to the owned server through a sandboxed client. The supervisor checks the listener against the server PID before dispatch. The client checks the destination again and returns redirects as responses. To cancel a run, pass an `AbortSignal` in the runner options. The supplied smoke script connects SIGINT and SIGTERM to that signal. Session cleanup stops the owned groups, checks them with `ps`, and removes the scratch files.

Run the smoke with a pinned build directory or build from source. Set `HOME` and `TMPDIR` to existing directories under your user temp directory first. Resolve the pnpm store path before switching HOME.

```sh
sh scripts/disk-guard.sh batch
bun harness/scripts/candidate15-smoke.ts --built "$C15_BIN_DIRECTORY"
bun harness/scripts/candidate15-smoke.ts --build "$C15_SOURCE_REPO" "$PNPM_STORE"
```

Use either smoke command for a run. The source build requires the packages in the local pnpm store. If `lsof` cannot confirm that a Bun build temporary is closed, the runner preserves the build root and prints its path. Keep raw logs in the ignored `.scratch/` directory. See [M1-2 evidence](../docs/units/M1-2.md) for results and test details.

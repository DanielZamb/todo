import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { engineSidecarName } from "@todo/client-core";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { canLinkFiles, linkFolder } from "../../../scripts/test-files.ts";
import { createManagedServerTarget } from "../src/command-context.ts";
import {
  resolveExecutableDir,
  resolveSiblingServer,
  siblingServer,
} from "../src/server-host.ts";

describe("CLI sibling todo-server resolution across symlinks", () => {
  let scratch: ReturnType<typeof createScratchDirectory>;

  beforeAll(() => {
    scratch = createScratchDirectory("cli-sibling-link-");
  });

  afterAll(() => {
    scratch?.remove();
  });

  it.skipIf(!canLinkFiles || process.platform === "win32")(
    "resolves single and chained symlinks to the canonical bundle folder",
    () => {
      const bundleBin = join(scratch.path, "bundle", "bin");
      const aliasDir = join(scratch.path, "alias");
      const chainDir = join(scratch.path, "chain");
      mkdirSync(bundleBin, { recursive: true, mode: 0o755 });
      mkdirSync(aliasDir, { recursive: true, mode: 0o755 });
      mkdirSync(chainDir, { recursive: true, mode: 0o755 });

      const realCli = join(bundleBin, "todo");
      const realServer = join(bundleBin, "todo-server");
      writeFileSync(realCli, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      writeFileSync(realServer, "#!/bin/sh\nexit 0\n", { mode: 0o755 });

      const directLink = join(aliasDir, "todo");
      const chainedLink = join(chainDir, "todo");
      symlinkSync(realCli, directLink);
      symlinkSync(directLink, chainedLink);

      const canonicalDir = realpathSync(bundleBin);
      const canonicalServer = join(canonicalDir, "todo-server");

      expect(resolveExecutableDir(directLink)).toBe(canonicalDir);
      expect(resolveSiblingServer(directLink)).toBe(canonicalServer);
      expect(resolveExecutableDir(chainedLink)).toBe(canonicalDir);
      expect(resolveSiblingServer(chainedLink)).toBe(canonicalServer);
    },
  );

  it("resolves the bundle through a linked folder", () => {
    const bundle = join(scratch.path, "linked-bundle");
    mkdirSync(bundle, { mode: 0o700 });
    writeFileSync(join(bundle, "todo"), "", { mode: 0o755 });
    const link = join(scratch.path, "linked-alias");
    linkFolder(bundle, link);
    expect(resolveExecutableDir(join(link, "todo"))).toBe(realpathSync(bundle));
  });

  it("falls back safely to dirname when execPath cannot be realpath-resolved", () => {
    const missing = join(scratch.path, "nonexistent", "bin", "todo");
    expect(resolveExecutableDir(missing)).toBe(dirname(missing));
    expect(resolveSiblingServer(missing)).toBe(
      join(
        dirname(missing),
        process.platform === "win32" ? "todo-server.exe" : "todo-server",
      ),
    );
  });

  it.skipIf(!canLinkFiles || process.platform === "win32")(
    "launches the sibling server via siblingServer when invoked through a symlink",
    async () => {
      const bundleBin = join(scratch.path, "spawn-bundle", "bin");
      const aliasDir = join(scratch.path, "spawn-alias");
      mkdirSync(bundleBin, { recursive: true, mode: 0o755 });
      mkdirSync(aliasDir, { recursive: true, mode: 0o755 });

      const marker = join(scratch.path, "spawned-sibling.txt");
      const realCli = join(bundleBin, "todo");
      const realServer = join(bundleBin, "todo-server");
      writeFileSync(realCli, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      writeFileSync(
        realServer,
        `#!/bin/sh\nprintf '%s\\n' "$0" "$PWD" > ${JSON.stringify(marker)}\nexit 42\n`,
        { mode: 0o755 },
      );
      chmodSync(realServer, 0o755);

      const symlinkCli = join(aliasDir, "todo");
      symlinkSync(realCli, symlinkCli);

      let released = false;
      const starter = siblingServer(
        join(scratch.path, "todo.db"),
        symlinkCli,
        {
          HOME: scratch.path,
          USERPROFILE: scratch.path,
          PATH: "/usr/bin:/bin",
          TMPDIR: scratch.path,
        },
        () => {
          released = true;
        },
      );
      const controller = new AbortController();
      const { exited } = await starter(controller.signal);
      const failure = await exited;
      expect(released).toBe(true);
      expect(failure.code).toBe("server_required");
      const recorded = spawnSync("/bin/cat", [marker], { encoding: "utf8" });
      // It runs in its own folder, whatever folder the command runs in.
      const folder = realpathSync(bundleBin);
      expect(recorded.stdout).toBe(
        `${join(folder, "todo-server")}\n${folder}\n`,
      );
    },
  );

  it.skipIf(!canLinkFiles || process.platform === "win32")(
    "wires createManagedServerTarget through resolveSiblingServer for symlinked executables",
    async () => {
      const home = join(scratch.path, "managed-home");
      const bundleBin = join(scratch.path, "managed-bundle", "bin");
      const aliasDir = join(scratch.path, "managed-alias");
      mkdirSync(home, { recursive: true, mode: 0o700 });
      mkdirSync(bundleBin, { recursive: true, mode: 0o755 });
      mkdirSync(aliasDir, { recursive: true, mode: 0o755 });

      const realCli = join(bundleBin, "todo");
      const realServer = join(bundleBin, "todo-server");
      const sidecar = join(bundleBin, engineSidecarName);
      writeFileSync(realCli, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      writeFileSync(sidecar, "stub-engine", { mode: 0o644 });
      writeFileSync(
        realServer,
        `#!/bin/sh
case "\${1:-}" in
  --version)
    [ "$PWD" = "$(cd "$(dirname "$0")" && pwd)" ] || exit 9
    echo "todo-server build=deadbeef contract=c-symlink"
    exit 0
    ;;
  status)
    printf '{"build":"deadbeef","contract":"c-symlink","label":"%s","path":"%s","installed":false,"loaded":false,"configuration":null}\\n' "\${TODO_SERVICE_LABEL:-com.todo.server}" "$HOME/Library/LaunchAgents/\${TODO_SERVICE_LABEL:-com.todo.server}.plist"
    exit 0
    ;;
  *)
    exit 1
    ;;
esac
`,
        { mode: 0o755 },
      );
      chmodSync(realServer, 0o755);

      const symlinkCli = join(aliasDir, "todo");
      symlinkSync(realCli, symlinkCli);

      const target = createManagedServerTarget(
        home,
        "com.todo.server.tsymlink",
        symlinkCli,
      );
      const report = await target.server.status();
      expect(report.label).toBe("com.todo.server.tsymlink");
      expect(report.bundledBuild).toEqual({
        build: "deadbeef",
        contract: "c-symlink",
      });
    },
  );
});

import { constants, copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { engineSidecarName } from "@todo/store";
import {
  arrange,
  calls,
  type FakeLaunchd,
  fakeLaunchd,
  runServer,
} from "./fake-launchctl.ts";

// Shared by the compiled-binary tests of todo-server's command line and
// lifecycle: a copy of the binary (with or without its Engine) in the scratch
// folder, and a fake launchd that has been shown to answer before anything is
// installed.

/** A copy of the compiled server in its own folder, with its Engine beside it unless told not to. */
export function copyServer(
  binary: string,
  scratch: string,
  name: string,
  sidecar = true,
) {
  const folder = join(scratch, name);
  mkdirSync(folder, { mode: 0o700 });
  const copy = join(folder, "todo-server");
  copyFileSync(binary, copy, constants.COPYFILE_FICLONE);
  if (sidecar)
    copyFileSync(
      join(dirname(binary), engineSidecarName),
      join(folder, engineSidecarName),
      constants.COPYFILE_FICLONE,
    );
  return copy;
}

/**
 * A fake launchd whose answers have been seen: `status` is run once and the
 * fake must have been asked exactly the one `print`. If it was not, nothing is
 * installed, and the test fails here.
 */
export function provenFake(binary: string, scratch: string, name: string) {
  const fake = fakeLaunchd(scratch, name);
  const first = runServer(binary, ["status"], fake, {
    TODO_SERVICE_LABEL: fake.label,
  });
  const seen = calls(fake);
  if (
    first.status !== 0 ||
    seen.length !== 1 ||
    seen[0]?.join("\t") !== `print\tgui/${fake.uid}/${fake.label}`
  )
    throw new Error(
      `The fake launchctl was not reached: ${JSON.stringify({ status: first.status, stderr: first.stderr, seen })}`,
    );
  arrange(fake, { clear: true });
  return fake;
}

export const target = (fake: FakeLaunchd) => `gui/${fake.uid}/${fake.label}`;
export const plistPath = (fake: FakeLaunchd, label = fake.label) =>
  join(fake.home, "Library", "LaunchAgents", `${label}.plist`);

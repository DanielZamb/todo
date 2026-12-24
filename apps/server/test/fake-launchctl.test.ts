import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import {
  arrange,
  assertSafeEnvironment,
  calls,
  childEnvironment,
  fakeLaunchd,
  temporaryRoot,
} from "./fixtures/fake-launchctl.ts";

// The fake `launchctl` and the helper that builds every lifecycle test's
// environment are test code the lifecycle proofs stand on, so they are tested
// first. Nothing here starts a todo-server or reaches a real launchctl.

function withFake(
  run: (fake: ReturnType<typeof fakeLaunchd>, scratch: string) => void,
) {
  const scratch = createScratchDirectory("m67-fake-");
  try {
    run(fakeLaunchd(scratch.path, "one"), scratch.path);
  } finally {
    scratch.remove();
  }
}

const launch = (
  fake: ReturnType<typeof fakeLaunchd>,
  args: readonly string[],
  label = fake.label,
) =>
  spawnSync(join(fake.bin, "launchctl"), [...args], {
    cwd: fake.home,
    env: {
      FAKE_LAUNCHCTL_DIR: fake.dir,
      FAKE_LAUNCHCTL_UID: String(fake.uid),
      FAKE_LAUNCHCTL_LABEL: label,
      FAKE_LAUNCHCTL_HOME: fake.home,
    },
    encoding: "utf8",
  });

describe.skipIf(process.platform === "win32")(
  "the lifecycle tests' environment",
  () => {
    it("is built from nothing: the fake's folder alone on PATH, a scratch HOME, and only the TODO_* variables named", () => {
      process.env.TODO_CANARY_SPREAD = "leaked";
      process.env.SOME_OTHER_CANARY = "leaked";
      try {
        withFake((fake) => {
          const env = childEnvironment(fake, { TODO_DB: "/srv/todo/todo.db" });
          expect(Object.keys(env).sort()).toEqual([
            "FAKE_LAUNCHCTL_DIR",
            "FAKE_LAUNCHCTL_HOME",
            "FAKE_LAUNCHCTL_LABEL",
            "FAKE_LAUNCHCTL_UID",
            "HOME",
            "PATH",
            "TMPDIR",
            "TODO_DB",
            "USERPROFILE",
          ]);
          expect(env.PATH).toBe(fake.bin);
          expect(env.HOME).toBe(fake.home);
          expect(env.USERPROFILE).toBe(fake.home);
          expect(env.TODO_DB).toBe("/srv/todo/todo.db");
        });
      } finally {
        delete process.env.TODO_CANARY_SPREAD;
        delete process.env.SOME_OTHER_CANARY;
      }
    });

    it("refuses, before anything is spawned, a PATH with another entry, a HOME outside the temp folder and a variable that is not TODO_*", () => {
      withFake((fake) => {
        const temp = temporaryRoot();
        const good = childEnvironment(fake);
        expect(() => assertSafeEnvironment(good, fake, temp)).not.toThrow();
        expect(() =>
          assertSafeEnvironment(
            { ...good, PATH: `${fake.bin}:/usr/bin` },
            fake,
            temp,
          ),
        ).toThrow("PATH is not the fake's folder alone");
        expect(() =>
          assertSafeEnvironment(
            { ...good, PATH: `/usr/bin:${fake.bin}` },
            fake,
            temp,
          ),
        ).toThrow("PATH is not the fake's folder alone");
        expect(() =>
          assertSafeEnvironment({ ...good, HOME: dirname(temp) }, fake, temp),
        ).toThrow("HOME is outside the temp folder");
        expect(() =>
          assertSafeEnvironment({ ...good, HOME: temp }, fake, temp),
        ).toThrow("HOME is outside the temp folder");
        expect(() =>
          assertSafeEnvironment({ ...good, TMPDIR: dirname(temp) }, fake, temp),
        ).toThrow("TMPDIR is outside the temp folder");
        expect(() =>
          assertSafeEnvironment({ ...good, LANG: "C" }, fake, temp),
        ).toThrow("LANG is not allowed");
        expect(() => childEnvironment(fake, { LANG: "C" })).toThrow(
          "Only TODO_* variables may be passed: LANG",
        );
        const { HOME: _home, ...withoutHome } = good;
        expect(() => assertSafeEnvironment(withoutHome, fake, temp)).toThrow(
          "HOME is not set",
        );
      });
    });
  },
);

describe.skipIf(process.platform === "win32")("the fake launchctl", () => {
  it("answers print, bootstrap and bootout about one throwaway service, and records every call", () => {
    withFake((fake) => {
      const target = `gui/${fake.uid}/${fake.label}`;
      const plist = join(
        fake.home,
        "Library",
        "LaunchAgents",
        `${fake.label}.plist`,
      );
      mkdirSync(join(fake.home, "Library", "LaunchAgents"), {
        recursive: true,
      });
      writeFileSync(plist, "plist");
      // Not loaded yet: the service is unknown.
      const unknown = launch(fake, ["print", target]);
      expect(unknown.status).toBe(113);
      expect(unknown.stderr).toBe(
        `Could not find service "${fake.label}" in domain for user gui: ${fake.uid}\n`,
      );
      // Bootstrap loads it; print then answers 0; bootout unloads it.
      expect(launch(fake, ["bootstrap", `gui/${fake.uid}`, plist]).status).toBe(
        0,
      );
      expect(launch(fake, ["print", target]).status).toBe(0);
      arrange(fake, { stopLingers: 2 });
      expect(launch(fake, ["bootout", target]).status).toBe(0);
      // Two looks still see it after a bootout, then it is gone.
      expect(
        [1, 2, 3].map(() => launch(fake, ["print", target]).status),
      ).toEqual([0, 0, 113]);
      expect(launch(fake, ["bootout", target]).status).toBe(113);
      // A bootstrap that answers 5 for as long as it is told to.
      arrange(fake, { busy: 2 });
      expect(
        [1, 2, 3].map(
          () => launch(fake, ["bootstrap", `gui/${fake.uid}`, plist]).status,
        ),
      ).toEqual([5, 5, 0]);
      expect(calls(fake)).toEqual([
        ["print", target],
        ["bootstrap", `gui/${fake.uid}`, plist],
        ["print", target],
        ["bootout", target],
        ["print", target],
        ["print", target],
        ["print", target],
        ["bootout", target],
        ["bootstrap", `gui/${fake.uid}`, plist],
        ["bootstrap", `gui/${fake.uid}`, plist],
        ["bootstrap", `gui/${fake.uid}`, plist],
      ]);
    });
  });

  it("refuses, loud and logged, anything that is not its own throwaway service", () => {
    withFake((fake) => {
      const other = `gui/${fake.uid}/com.todo.server.tother`;
      const plist = join(
        fake.home,
        "Library",
        "LaunchAgents",
        `${fake.label}.plist`,
      );
      mkdirSync(join(fake.home, "Library", "LaunchAgents"), {
        recursive: true,
      });
      writeFileSync(plist, "plist");
      // A plist that exists but is not the test's own: only its path refuses it.
      writeFileSync(join(fake.home, "elsewhere.plist"), "plist");
      for (const args of [
        ["list"],
        [],
        ["print", other],
        ["print", `system/${fake.label}`],
        ["print", `gui/${fake.uid}/${fake.label}`, "extra"],
        ["bootout", other],
        ["bootstrap", "system", plist],
        ["bootstrap", `gui/${fake.uid}`, join(fake.home, "elsewhere.plist")],
        ["bootstrap", `gui/${fake.uid}`],
      ]) {
        const run = launch(fake, args);
        expect(run.status, JSON.stringify(args)).toBe(64);
        expect(run.stderr).toBe("fake launchctl: unexpected call\n");
      }
      // A label that is not a throwaway one, even for a well-formed call.
      for (const label of [
        "com.todo.server",
        "com.todo-cli.server",
        "com.todo.server.x",
      ]) {
        const run = launch(fake, ["print", `gui/${fake.uid}/${label}`], label);
        expect(run.status, label).toBe(64);
      }
      const log = readFileSync(join(fake.dir, "calls.log"), "utf8");
      expect(
        log.split("\n").filter((line) => line === "UNEXPECTED"),
      ).toHaveLength(12);
      // Nothing was loaded by any of it.
      expect(
        launch(fake, ["print", `gui/${fake.uid}/${fake.label}`]).status,
      ).toBe(113);
    });
  });
});

import { existsSync } from "node:fs";
import { mkdir, open } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { requireClientPort } from "../scripts/candidate15-http.ts";
import { removeBuildTree } from "../src/candidate15-build.ts";
import { validateCliArgs } from "../src/candidate15-cli.ts";
import {
  readCandidate15Health,
  readCandidate15Version,
} from "../src/candidate15-identity.ts";
import { withCleanup } from "../src/cleanup-error.mjs";
import { requireSupervisorPort } from "../src/listener.ts";
import { runGroup } from "../src/process-group.ts";
import { type ScratchCleanup, withScratch } from "../src/scratch.ts";
import { hasPosixTools } from "./support/platform.ts";

const contract =
  "4c932cfc8b3dea7c53565e421b9f0c583c3b43e064d69b6034b76cfdde5cc0bc";

it.each([
  [4310, "Supervisor refused reserved port 4310"],
  [14310, "Supervisor refused reserved port 14310"],
])("supervisor refuses reserved port %i without a socket", (port, message) => {
  expect(() => requireSupervisorPort(port)).toThrow(message);
});

it.each([
  [4310, "Sandboxed HTTP client refused reserved port 4310"],
  [14310, "Sandboxed HTTP client refused reserved port 14310"],
])(
  "sandboxed client refuses reserved port %i without a socket",
  (port, message) => {
    expect(() => requireClientPort(port)).toThrow(message);
  },
);

it("rejects the macOS auth subcommand after global arguments", () => {
  expect(() =>
    validateCliArgs([
      "--profile",
      "add",
      "--no-color",
      "false",
      "reset-passphrase",
      "--password-stdin",
    ]),
  ).toThrow(
    "Candidate 15 reset-passphrase requires macOS account authentication",
  );
});

it("rejects CLI routing overrides", () => {
  expect(() => validateCliArgs(["list", "--db=outside.db"])).toThrow(
    "Candidate 15 CLI uses the session database and server",
  );
  expect(() =>
    validateCliArgs([
      "diagnostics",
      "runs",
      "--server",
      "http://127.0.0.1:4310",
    ]),
  ).toThrow("Candidate 15 CLI uses the session database and server");
});

it("refuses a CLI version from another source build", () => {
  expect(() =>
    readCandidate15Version({
      exitCode: 0,
      stdout: `todo 0.1.0 build=d9a9ef8 contract=${contract}\n`,
    }),
  ).toThrow(
    "Candidate 15 CLI --version did not match the pinned build and contract",
  );
});

it("refuses a health response whose build differs from the CLI build", async () => {
  await expect(
    readCandidate15Health(
      Response.json({
        service: "todo-server",
        contract,
        build: "d9a9ef8",
      }),
      "d9a9ef9",
    ),
  ).rejects.toThrow('Expected "d9a9ef9"');
});

it("refuses a non-200 health response even if its identity is correct", async () => {
  await expect(
    readCandidate15Health(
      Response.json(
        {
          service: "todo-server",
          contract,
          build: "d9a9ef9",
        },
        { status: 503 },
      ),
      "d9a9ef9",
    ),
  ).rejects.toThrow("Candidate 15 GET /health returned HTTP 503");
});

it("preserves the scratch build root while a Bun temporary is open", async () => {
  let owned: ScratchCleanup | undefined;
  const check = async () => {
    await expect(
      withScratch("c15-build-test", async (root, _env, cleanup) => {
        owned = cleanup;
        const bin = join(root, "bin");
        await mkdir(bin);
        const file = await open(join(bin, ".test.bun-build"), "w");
        await withCleanup(
          () => removeBuildTree(cleanup),
          () => file.close(),
        );
      }),
    ).rejects.toThrow("Preserved candidate 15 build root");
    expect(existsSync(join(owned?.root ?? "", "bin", ".test.bun-build"))).toBe(
      true,
    );
  };
  await withCleanup(check, () => {
    if (owned && existsSync(owned.root)) owned.removeDirectory();
  });
});

it.runIf(hasPosixTools)(
  "reports an empty process group after a failing command",
  async () => {
    await withScratch("group-test", async (root, env) => {
      const groupSizes: number[] = [];
      const result = await runGroup(["/bin/sh", "-c", "exit 7"], {
        cwd: root,
        env,
        timeoutMs: 1000,
        evidence: (_pgid, remaining) => groupSizes.push(remaining),
      });
      expect(result.exitCode).toBe(7);
      expect(groupSizes).toEqual([0]);
    });
  },
);

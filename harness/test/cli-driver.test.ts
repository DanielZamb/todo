import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import {
  type CliEvidence,
  cliDriver,
  runScenario,
  withOnDemandCliRunner,
} from "../src/index.ts";

const fixture = fileURLToPath(
  new URL("../scripts/cli-fixture.mjs", import.meta.url),
);

it("runs argv and stdin as data and keeps raw bytes outside JSON observations", async () => {
  const node = Bun.which("node");
  expect(node).toBeTruthy();
  if (!node) throw new Error("Node is required");
  const evidence: CliEvidence[] = [];
  const result = await withOnDemandCliRunner(
    { command: [node, fixture] },
    (withSession) =>
      runScenario(
        {
          id: "cli-outputs",
          normalize: [],
          steps: [
            {
              id: "argv",
              surface: "cli",
              input: {
                argv: [
                  "argv",
                  "two words",
                  "--",
                  "--db=literal",
                  "$(printf shell)",
                  "",
                ],
                stdin: "fixture-only\n",
                output: "json",
              },
              expect: [
                { path: "/exitCode", value: 0 },
                { path: "/signal", value: null },
                {
                  path: "/output",
                  value: {
                    kind: "json",
                    value: {
                      args: [
                        "two words",
                        "--",
                        "--db=literal",
                        "$(printf shell)",
                        "",
                      ],
                    },
                    stderr: { encoding: "utf8", data: "notice\n" },
                  },
                },
              ],
            },
            {
              id: "error",
              surface: "cli",
              input: { argv: ["error"], output: "json" },
              expect: [
                { path: "/exitCode", value: 4 },
                {
                  path: "/output/value/error",
                  value: {
                    code: "fixture_refusal",
                    message: "No change",
                    details: { count: 0, latest: null },
                  },
                },
              ],
            },
            {
              id: "quiet",
              surface: "cli",
              input: {
                argv: [
                  "argv-quiet",
                  "two words",
                  "--",
                  "--db=literal",
                  "$(printf shell)",
                  "",
                ],
                stdin: "fixture-only\n",
                output: "json",
              },
              expect: [
                {
                  path: "/output",
                  value: {
                    kind: "json",
                    value: {
                      args: [
                        "two words",
                        "--",
                        "--db=literal",
                        "$(printf shell)",
                        "",
                      ],
                    },
                    stderr: { encoding: "utf8", data: "" },
                  },
                },
              ],
            },
            {
              id: "bytes",
              surface: "cli",
              input: { argv: ["bytes"], output: "bytes" },
              expect: [
                { path: "/output/kind", value: "bytes" },
                {
                  path: "/output/stdout",
                  value: { encoding: "base64", data: "/woA" },
                },
                {
                  path: "/output/stderr",
                  value: { encoding: "utf8", data: "\ufeff\r\n" },
                },
              ],
            },
          ],
        },
        {
          withSession,
          drivers: {
            cli: cliDriver((entry) => {
              evidence.push(entry);
            }),
          },
          signal: AbortSignal.timeout(12_000),
        },
      ),
  );
  expect(
    result.kind,
    result.kind === "failed" ? JSON.stringify(result.failure) : undefined,
  ).toBe("passed");
  expect(result.steps[0]?.observed).toEqual({
    exitCode: 0,
    signal: null,
    output: {
      kind: "json",
      value: {
        args: ["two words", "--", "--db=literal", "$(printf shell)", ""],
      },
      stderr: { encoding: "utf8", data: "notice\n" },
    },
  });
  expect(evidence[0]).toEqual({
    exitCode: 0,
    signal: null,
    stdout: {
      encoding: "utf8",
      data: '{"args":["two words","--","--db=literal","$(printf shell)",""]}\n',
    },
    stderr: { encoding: "utf8", data: "notice\n" },
  });
  expect(evidence[2]?.stdout).toEqual(evidence[0]?.stdout);
  expect(evidence[3]?.stdout).toEqual({ encoding: "base64", data: "/woA" });
}, 25_000);

it.each([
  [
    "malformed",
    "CLI stdout is not valid JSON",
    { encoding: "utf8", data: '{"unfinished":\n' },
  ],
  [
    "bytes",
    "CLI stdout is not valid UTF-8",
    { encoding: "base64", data: "/woA" },
  ],
])(
  "records raw %s stdout before failing a JSON step with no expectations",
  async (command, message, stdout) => {
    const node = Bun.which("node");
    if (!node) throw new Error("Node is required");
    const evidence: CliEvidence[] = [];
    const result = await withOnDemandCliRunner(
      { command: [node, fixture] },
      (withSession) =>
        runScenario(
          {
            id: "invalid-cli-json",
            normalize: [],
            steps: [
              {
                id: "invalid",
                surface: "cli",
                input: { argv: [command], output: "json" },
                expect: [],
              },
            ],
          },
          {
            withSession,
            drivers: {
              cli: cliDriver((entry) => {
                evidence.push(entry);
              }),
            },
            signal: AbortSignal.timeout(12_000),
          },
        ),
    );
    expect(evidence.map((entry) => entry.stdout)).toEqual([stdout]);
    expect(result).toMatchObject({
      kind: "failed",
      steps: [],
      failure: { kind: "driver", step: "invalid", message },
    });
  },
  25_000,
);

it.each([
  ["list --format json", "Invalid CLI Driver input"],
  [{ argv: ["nul\0arg"], output: "json" }, "CLI argv may not contain NUL"],
])(
  "rejects invalid argv before calling the process",
  async (input, message) => {
    let calls = 0;
    const result = await runScenario(
      {
        id: "invalid-cli-input",
        normalize: [],
        steps: [{ id: "refused", surface: "cli", input, expect: [] }],
      },
      {
        withSession: (use) =>
          use({
            cliBytes: async () => {
              calls++;
              throw new Error("unexpected exec");
            },
          }),
        drivers: { cli: cliDriver() },
      },
    );
    expect(result).toMatchObject({
      kind: "failed",
      failure: { kind: "driver", message },
    });
    expect(calls).toBe(0);
  },
);

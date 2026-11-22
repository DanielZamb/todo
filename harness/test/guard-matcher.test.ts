import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";

// P1 b3cc2cc2: the matcher in .claude/settings.json names Bash and every tool the path rule reads, with one hook command.
// It is its own commit: one revert of it takes the extension out of every session after a restart. The rule's tool list
// is read as a child, because the harness may not import scripts/ (ADR-0010).
const settings = fileURLToPath(
  new URL("../../.claude/settings.json", import.meta.url),
);
const rule = fileURLToPath(
  new URL("../../scripts/owner-path-rule.ts", import.meta.url),
);

type Hooks = {
  hooks: {
    PreToolUse: ReadonlyArray<{
      matcher: string;
      hooks: ReadonlyArray<{ type: string; command: string; timeout: number }>;
    }>;
  };
};

const pathTools = (): string[] => {
  const run = spawnSync(
    process.execPath,
    [
      "-e",
      `import { pathTools } from ${JSON.stringify(rule)}; process.stdout.write(JSON.stringify(pathTools));`,
    ],
    { encoding: "utf8", timeout: 10_000 },
  );
  return JSON.parse(run.stdout) as string[];
};

it("registers the hook for Bash and for every path tool, and for nothing else", () => {
  const parsed = JSON.parse(readFileSync(settings, "utf8")) as Hooks;
  expect(parsed.hooks.PreToolUse).toHaveLength(1);
  const entry = parsed.hooks.PreToolUse[0];
  const matches = (tool: string) =>
    new RegExp(`^(?:${entry?.matcher ?? ""})$`).test(tool);
  const tools = pathTools();
  expect([...tools].sort()).toEqual(
    [
      "Edit",
      "Glob",
      "Grep",
      "LS",
      "MultiEdit",
      "NotebookEdit",
      "Read",
      "Write",
    ].sort(),
  );
  for (const tool of ["Bash", ...tools]) expect(matches(tool)).toBe(true);
  for (const tool of [
    "WebFetch",
    "Agent",
    "mcp__x__read",
    "TodoWrite",
    "ReadMcpResource",
    "Bashful",
  ])
    expect(matches(tool)).toBe(false);
  expect(entry?.hooks).toEqual([
    {
      type: "command",
      command: 'bun "$CLAUDE_PROJECT_DIR/scripts/guard-bash.ts"',
      timeout: 10,
    },
  ]);
});

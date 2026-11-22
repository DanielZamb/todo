import { expect, it } from "@effect/vitest";
import { type OracleBuild, runOracle, runScenario } from "../src/index.ts";
import { type M56Session, m56CliDriver } from "../src/m56-driver.ts";
import { derivePlanning } from "../src/m56-planning.ts";
import { m56Plans, m56Roles, matchesM56Step } from "../src/oracle-m56-steps.ts";
import { oracleRules } from "../src/oracle-rules.ts";
import { loadScenario } from "../src/scenario.ts";
import { withScratch } from "../src/scratch.ts";
import { type ReplayRole, replayCli, type Tamper } from "./m56-replay.ts";

const url = new URL(
  "../scenarios/cli-m56-review-export-obsidian.json",
  import.meta.url,
);
const scenario = await loadScenario(url);
const text = await Bun.file(url).text();

type Day = readonly [name: string, now: string, zone: string];
const bogota: Day = [
  "Bogota on 2026-11-21",
  "2026-11-21T18:00:00Z",
  "America/Bogota",
];
const madrid: Day = [
  "Madrid on a leap day",
  "2028-02-26T15:00:00Z",
  "Europe/Madrid",
];
const kiritimati: Day = [
  "Kiritimati, a UTC day ahead",
  "2026-11-21T23:00:00Z",
  "Pacific/Kiritimati",
];
const days: readonly Day[] = [bogota, madrid, kiritimati];

type Options = {
  cliDay?: [string, string];
  start?: string;
  tamper?: Tamper;
};

function build(
  role: ReplayRole,
  [, now, zone]: Day,
  options: Options = {},
): OracleBuild<M56Session> {
  const planning = derivePlanning(new Date(now), zone);
  return {
    identity: { kind: "fixture", source: `${role} replay` },
    drivers: { cli: m56CliDriver() },
    withSession: (use) =>
      withScratch("m56-replay", (root) =>
        use(
          replayCli(scenario, role, root, planning, {
            start: new Date(options.start ?? now),
            ...(options.cliDay && {
              cliPlanning: derivePlanning(
                new Date(options.cliDay[0]),
                options.cliDay[1],
              ),
            }),
            ...(options.tamper && { tamper: options.tamper }),
          }),
        ),
      ),
  };
}

function run(role: ReplayRole, day: Day, options?: Options) {
  const { withSession, drivers } = build(role, day, options);
  return runScenario(scenario, { buildRole: role, withSession, drivers });
}
const failure = (result: Awaited<ReturnType<typeof run>>) =>
  result.kind === "failed" ? result.failure : undefined;

it("is the 48 planned commands, each exactly as planned, with the approved first 41", () => {
  expect(scenario.id).toBe("cli-m56-review-export-obsidian");
  expect(scenario.steps.map(({ id }) => id)).toEqual(
    m56Plans.map(({ id }) => id),
  );
  expect(scenario.steps.slice(0, 41).map(({ id }) => id)).toEqual([
    "empty-review-weekly",
    "empty-export",
    "obsidian-empty",
    "add-late",
    "add-due",
    "add-scheduled",
    "add-weekend",
    "add-afterweek",
    "add-fresh",
    "add-closed",
    "complete-closed",
    "add-deleted",
    "delete-task",
    "pre-list",
    "pre-history",
    "review-daily-md",
    "review-daily-table",
    "review-daily-json",
    "review-weekly-md",
    "review-weekly-table",
    "review-weekly-json",
    "export-all",
    "export-today",
    "export-weekly",
    "export-project",
    "export-wrong-case-project",
    "export-id",
    "export-jira-table",
    "export-jira-to-file",
    "export-project-to-file",
    "export-invalid-scope",
    "export-missing-exact",
    "export-empty-id",
    "obsidian-dependent",
    "obsidian-existing-first",
    "obsidian-existing-again",
    "obsidian-empty-vault",
    "obsidian-absolute-file",
    "obsidian-relative-escape",
    "post-list",
    "post-history",
  ]);
  expect(scenario.steps.slice(41).map(({ id }) => id)).toEqual([
    "version-two-edit",
    "version-two-review-daily",
    "version-two-review-weekly",
    "version-two-export",
    "version-two-confirm",
    "review-daily-default-format",
    "export-all-defaults",
  ]);
  for (const step of scenario.steps) expect(matchesM56Step(step)).toBe(true);
  const files = scenario.steps
    .slice(0, 41)
    .flatMap((step) =>
      step.input && typeof step.input === "object" && "m56" in step.input
        ? ((step.input.m56 as { files?: string[] }).files ?? [])
        : [],
    );
  expect(files).toHaveLength(8);
  expect(files.length * 2).toBe(16);
  expect(m56Roles).toHaveLength(8);
});

it("registers every normalization, capture, equality and Ledger witness at load", () => {
  const rules = oracleRules(scenario);
  expect(rules.witnesses).toHaveLength(scenario.differences?.length ?? -1);
  expect(scenario.differences).toHaveLength(258);
  expect(scenario.normalize).toHaveLength(40);
  expect(scenario.steps.flatMap((step) => step.capture ?? [])).toHaveLength(32);
});

it("names no calendar day, instant or absolute path", () => {
  expect(text.match(/\d{4}-\d{2}-\d{2}/gu)).toBeNull();
  expect(text.match(/T\d{2}:\d{2}/gu)).toBeNull();
  expect(text.match(/\/(?:Users|private|var|tmp|home|Volumes)\//gu)).toBeNull();
  expect(text).not.toContain("23:55");
});

it.each(days)(
  "replays on %s: both builds pass and the Oracle matches",
  async (...day) => {
    for (const role of ["candidate", "rewrite"] as const) {
      const result = await run(role, day);
      expect(failure(result)).toBeUndefined();
      expect(result.kind).toBe("passed");
      expect(result.steps).toHaveLength(48);
    }
    const result = await runOracle(scenario, {
      candidate: build("candidate", day),
      rewrite: build("rewrite", day),
    });
    expect(result.kind).toBe("matched");
    expect(result.unwitnessed).toEqual([]);
    const kinds = new Map<string, number>();
    for (const { kind } of result.differences)
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    expect(kinds.get("unexpected")).toBeUndefined();
    expect(kinds.get("ledger")).toBe(258);
  },
);

it("fails when the CLI believes it is another day", async () => {
  const result = await run("rewrite", bogota, {
    cliDay: ["2026-11-22T18:00:00Z", "America/Bogota"],
  });
  expect(failure(result)).toMatchObject({
    kind: "assertion",
    step: "add-late",
  });
});

it("fails the run, never matches, when a process crosses the end of Planning day D", async () => {
  // Bogota midnight is 05:00:00Z. The 46 steps are a second apart.
  const result = await run("candidate", bogota, {
    start: "2026-11-22T04:59:30Z",
  });
  expect(failure(result)).toMatchObject({ kind: "driver" });
  expect(JSON.stringify(failure(result))).toContain(
    "The CLI process ran outside Planning day 2026-11-21 in America/Bogota",
  );
  const oracle = await runOracle(scenario, {
    candidate: build("candidate", bogota, { start: "2026-11-22T04:59:30Z" }),
    rewrite: build("rewrite", bogota),
  });
  expect(oracle.kind).toBe("incomplete");
});

it("orders only what follows Task ids: Review rows by id, Mermaid nodes by rank, and nothing in a note's rows or the default export", () => {
  const blocks = (id: string, path: string) => {
    const step = scenario.steps.find((entry) => entry.id === id);
    const found = step?.expect.find((entry) => entry.path === path);
    if (!found || !("bytes" in found)) throw new Error(`${id} ${path}`);
    return found.bytes.filter(
      (part) => typeof part === "object" && "sorted" in part,
    );
  };
  const out = "/output/stdout/data";
  const suffix = (role: string, phase: string) =>
    `/m56/files/${role}/${phase}/parts/suffix`;
  expect(blocks("review-daily-md", out)).toHaveLength(1);
  expect(blocks("review-weekly-md", out)).toHaveLength(2);
  expect(blocks("review-daily-default-format", out)).toHaveLength(1);
  expect(blocks("export-all-defaults", out)).toHaveLength(0);
  for (const [id, role, phase] of [
    ["obsidian-dependent", "defaultNote", "after"],
    ["obsidian-existing-first", "existingNote", "after"],
    ["obsidian-existing-again", "existingNote", "before"],
    ["obsidian-existing-again", "existingNote", "after"],
  ] as const) {
    const found = blocks(id, suffix(role, phase));
    expect(found).toHaveLength(1);
    // Seven nodes, one per Task shown, and no Task row inside the block.
    const only = found[0] as unknown as { sorted: { parts: unknown[] }[] };
    expect(only.sorted).toHaveLength(7);
    for (const item of only.sorted)
      expect(String(item.parts[0])).toMatch(/^ {2}n$/u);
  }
});

it("runs the two default commands with no format, scope, template or output flag", () => {
  for (const id of ["review-daily-default-format", "export-all-defaults"]) {
    const input = scenario.steps.find((step) => step.id === id)?.input as {
      argv: string[];
      output: string;
    };
    expect(input.output).toBe("bytes");
    for (const flag of ["--format", "--scope", "--template", "--output"])
      expect(input.argv).not.toContain(flag);
    expect(input.argv.slice(-4)).toEqual([
      "--profile",
      "m56-cli",
      "--credential-profile",
      "m56-session",
    ]);
  }
});

const reorderScheduled: Tamper = (id, ideal) => {
  if (id !== "review-daily-md" && id !== "review-daily-default-format") return;
  const out = (ideal.output as { stdout: { data: string } }).stdout;
  const lines = out.data.split("\n");
  const first = lines.findIndex((line) => line === "## Scheduled") + 1;
  [lines[first], lines[first + 1]] = [
    lines[first + 1] ?? "",
    lines[first] ?? "",
  ];
  out.data = lines.join("\n");
};

it("fails when Markdown rows leave Task id order", async () => {
  const result = await run("candidate", bogota, { tamper: reorderScheduled });
  expect(failure(result)).toMatchObject({
    kind: "assertion",
    step: "review-daily-md",
  });
});

it("fails when the default Markdown review leaves Task id order", async () => {
  const result = await run("rewrite", madrid, {
    tamper: (id, ideal) => {
      if (id === "review-daily-default-format") reorderScheduled(id, ideal);
    },
  });
  expect(failure(result)).toMatchObject({
    kind: "assertion",
    step: "review-daily-default-format",
  });
});

it("fails when the default export leaves planning order", async () => {
  const result = await run("candidate", kiritimati, {
    tamper: (id, ideal) => {
      if (id !== "export-all-defaults") return;
      const out = (ideal.output as { stdout: { data: string } }).stdout;
      out.data = out.data.split("\n").reverse().join("\n");
    },
  });
  expect(failure(result)).toMatchObject({
    kind: "assertion",
    step: "export-all-defaults",
  });
});

it("fails when a Mermaid node takes the wrong rank", async () => {
  const result = await run("rewrite", madrid, {
    tamper: (id, ideal) => {
      if (id !== "obsidian-dependent") return;
      const note = (
        ideal.m56 as {
          files: { defaultNote: { after: { parts: { suffix: string } } } };
        }
      ).files.defaultNote.after.parts;
      note.suffix = note.suffix.replace("  n0[", "  n9[");
    },
  });
  expect(failure(result)).toMatchObject({
    kind: "assertion",
    step: "obsidian-dependent",
  });
});

it("fails when a note stamp lies outside its process interval", async () => {
  const result = await run("candidate", kiritimati, {
    tamper: (id, ideal) => {
      if (id !== "obsidian-empty") return;
      const parts = (
        ideal.m56 as {
          files: { defaultNote: { after: { parts: { lastSynced: string } } } };
        }
      ).files.defaultNote.after.parts;
      parts.lastSynced = new Date(
        Date.parse(parts.lastSynced) + 3_600_000,
      ).toISOString();
    },
  });
  expect(failure(result)).toMatchObject({
    kind: "driver",
    step: "obsidian-empty",
  });
});

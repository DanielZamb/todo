import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import {
  type M56Session,
  m56CliDriver,
  m56Files,
  noteParts,
} from "../src/m56-driver.ts";
import { derivePlanning } from "../src/m56-planning.ts";
import { withScratch } from "../src/scratch.ts";

type Json = Schema.Json;
const at = (instant: string) => new Date(instant);
const planning = derivePlanning(at("2026-11-21T18:00:00Z"), "America/Bogota");
const inside = [
  "2026-11-21T18:00:00.000Z",
  "2026-11-21T18:00:00.100Z",
] as const;
const envelope = (extra: object = {}) =>
  JSON.stringify({ generated_at: "2026-11-21T18:00:00.050Z", ...extra });

type Reply = {
  exitCode?: number;
  stdout: string;
  effect?: (root: string) => void;
};
type Step = { input: Json; reply: Reply; clock?: readonly string[] };

/** Runs one driver call against a fake CLI that replies as scripted. */
async function run(
  { input, reply, clock = inside }: Step,
  root: string,
  plan = planning,
) {
  const times = [...clock];
  const session: M56Session = {
    cliBytes: async () => {
      reply.effect?.(root);
      return {
        exitCode: reply.exitCode ?? 0,
        signal: null,
        stdoutBytes: Buffer.from(reply.stdout),
        stderrBytes: Buffer.alloc(0),
      } as never;
    },
    m56: {
      planning: plan,
      root,
      now: () => {
        const next = times.shift();
        if (next === undefined) throw new Error("clock exhausted");
        return at(next);
      },
    },
  };
  const evidence: Json[] = [];
  const observed = await m56CliDriver()({
    session,
    input,
    signal: new AbortController().signal,
    recordEvidence: (raw) => evidence.push(raw),
  });
  return { observed: observed as Record<string, Json>, evidence };
}
const json = (
  m56?: Record<string, Json>,
  argv: readonly string[] = ["list"],
) => ({
  argv,
  output: "json" as const,
  ...(m56 && { m56 }),
});
const inScratch = <A>(use: (root: string) => Promise<A>) =>
  withScratch("m56-driver", (root) => use(root));
const write = (root: string, role: keyof typeof m56Files, text: string) => {
  const path = join(root, m56Files[role]);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const stamp = (text: string) =>
  `# CLI Tasks\n\nLast synced: ${text}\n\n# Tasks\n`;
const stepEvidence = (evidence: readonly Json[]) =>
  evidence.find((raw) => (raw as { kind?: Json }).kind === "m56-step");
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: Error) => error.message,
  );

it("emits the derived Planning days and the canonical fixture root on the first step", () =>
  inScratch(async (root) => {
    const { observed, evidence } = await run(
      {
        input: json({ emit: ["planning", "fixture"] }),
        reply: { stdout: envelope() },
      },
      root,
    );
    expect(observed.planning).toEqual({
      before: "2026-11-20",
      today: "2026-11-21",
      weekEnd: "2026-11-27",
      afterWeek: "2026-11-28",
      honoluluInput: "2026-11-21T23:55:00-10:00[Pacific/Honolulu]",
      honoluluStored: "2026-11-22T09:55:00Z",
      honoluluStoredMs: "2026-11-22T09:55:00.000Z",
    });
    expect(observed.fixture).toEqual({
      root,
      refusedDestination: join(root, "private-note.md"),
    });
    expect(observed.m56).toEqual({ day: "2026-11-21" });
    expect(stepEvidence(evidence)).toEqual({
      kind: "m56-step",
      zone: "America/Bogota",
      startedAt: inside[0],
      endedAt: inside[1],
      files: {},
    });
  }));

it("creates the private vault on the fixture step only", () =>
  inScratch(async (root) => {
    await run({ input: json(), reply: { stdout: envelope() } }, root);
    expect(existsSync(join(root, "vault"))).toBe(false);
    await run(
      { input: json({ emit: ["fixture"] }), reply: { stdout: envelope() } },
      root,
    );
    expect(existsSync(join(root, "vault"))).toBe(true);
    expect(existsSync(join(root, "vault", "Plan.md"))).toBe(false);
  }));

it("refuses metadata it does not know and a seed without its file role", () =>
  inScratch(async (root) => {
    const reply = { stdout: envelope() };
    for (const m56 of [
      { unknown: 1 },
      { emit: ["elsewhere"] },
      { files: ["etc"] },
    ])
      expect(await failure(run({ input: json(m56), reply }, root))).toContain(
        "Expected",
      );
    expect(
      await failure(run({ input: json({ seed: "x" }), reply }, root)),
    ).toBe("M5-6 seed needs the existingNote file role");
  }));

it("splits a note around its one stamp and keeps a note without one as bytes", () => {
  expect(noteParts(stamp("2026-11-21T18:00:00.050Z"))).toEqual({
    prefix: "# CLI Tasks\n\nLast synced: ",
    lastSynced: "2026-11-21T18:00:00.050Z",
    suffix: "\n\n# Tasks\n",
  });
  expect(noteParts("old\n")).toBeUndefined();
  expect(noteParts(`${stamp("a")}${stamp("b")}`)).toBeUndefined();
});

it("seeds the existing note once, then reads its files before and after the sync", () =>
  inScratch(async (root) => {
    const seed = "# Existing\n\nold\n";
    const synced = stamp("2026-11-21T18:00:00.050Z");
    const { observed, evidence } = await run(
      {
        input: json({ files: ["existingNote"], seed }),
        reply: {
          stdout: envelope(),
          effect: (dir) => write(dir, "existingNote", synced),
        },
      },
      root,
    );
    expect((observed.m56 as { files: Json }).files).toEqual({
      existingNote: {
        before: { bytes: { encoding: "utf8", data: seed } },
        after: { parts: noteParts(synced) },
      },
    });
    expect(
      (stepEvidence(evidence) as { files: Record<string, unknown> }).files
        .existingNote,
    ).toEqual({
      before: { encoding: "utf8", data: seed },
      after: { encoding: "utf8", data: synced },
    });
    // The seed uses exclusive create, so a second seed fails.
    expect(
      await failure(
        run(
          {
            input: json({ files: ["existingNote"], seed }),
            reply: { stdout: envelope() },
          },
          root,
        ),
      ),
    ).toContain("EEXIST");
  }));

it("reports a note that held a stamp before as its parts", () =>
  inScratch(async (root) => {
    write(root, "defaultNote", stamp("2026-11-21T17:00:00.000Z"));
    const synced = stamp("2026-11-21T18:00:00.040Z");
    const { observed } = await run(
      {
        input: json({ files: ["defaultNote"] }, ["sync"]),
        reply: {
          stdout: envelope(),
          effect: (dir) => write(dir, "defaultNote", synced),
        },
      },
      root,
    );
    const files = (observed.m56 as { files: Record<string, Json> }).files;
    expect(files.defaultNote).toEqual({
      before: { parts: noteParts(stamp("2026-11-21T17:00:00.000Z")) },
      after: { parts: noteParts(synced) },
    });
  }));

it("accepts a note stamp from the process interval and refuses one outside it or past the receipt clock", () =>
  inScratch(async (root) => {
    for (const [value, accepted] of [
      ["2026-11-21T18:00:00.000Z", true],
      ["2026-11-21T18:00:00.050Z", true],
      ["2026-11-21T17:59:59.999Z", false],
      ["2026-11-21T18:00:00.051Z", false],
      ["not-a-clock", false],
    ] as const) {
      const message = await failure(
        run(
          {
            input: json({ files: ["defaultNote"] }),
            reply: {
              stdout: envelope(),
              effect: (dir) => write(dir, "defaultNote", stamp(value)),
            },
          },
          root,
        ),
      );
      expect(message).toBe(
        accepted
          ? undefined
          : "Note defaultNote stamp is outside its process interval",
      );
    }
    // Without a receipt clock only the process interval bounds the stamp.
    const bytes = await failure(
      run(
        {
          input: {
            argv: ["sync"],
            output: "bytes",
            m56: { files: ["defaultNote"] },
          },
          reply: {
            stdout: "path\n",
            effect: (dir) =>
              write(dir, "defaultNote", stamp("2026-11-21T18:00:00.100Z")),
          },
        },
        root,
      ),
    );
    expect(bytes).toBeUndefined();
    const late = await failure(
      run(
        {
          input: {
            argv: ["sync"],
            output: "bytes",
            m56: { files: ["defaultNote"] },
          },
          reply: {
            stdout: "path\n",
            effect: (dir) =>
              write(dir, "defaultNote", stamp("2026-11-21T18:00:00.101Z")),
          },
        },
        root,
      ),
    );
    expect(late).toBe("Note defaultNote stamp is outside its process interval");
  }));

it("requires a stamp in a note the CLI wrote", () =>
  inScratch(async (root) => {
    expect(
      await failure(
        run(
          {
            input: json({ files: ["existingNote"] }),
            reply: {
              stdout: envelope(),
              effect: (dir) => write(dir, "existingNote", "no stamp\n"),
            },
          },
          root,
        ),
      ),
    ).toBe("Note existingNote needs one Last synced stamp");
  }));

it("proves a JSON export file is its own stdout and refuses any other bytes", () =>
  inScratch(async (root) => {
    const stdout = `${envelope({ tasks: [] })}\n`;
    const good = await run(
      {
        input: json({ files: ["jsonOutput"] }, ["export"]),
        reply: { stdout, effect: (dir) => write(dir, "jsonOutput", stdout) },
      },
      root,
    );
    const files = (good.observed.m56 as { files: Record<string, Json> }).files;
    expect(files.jsonOutput).toEqual({
      before: null,
      after: { equalsStdout: true },
    });
    write(root, "jsonOutput", "");
    expect(
      await failure(
        run(
          {
            input: json({ files: ["jsonOutput"] }, ["export"]),
            reply: {
              stdout,
              effect: (dir) => write(dir, "jsonOutput", `${stdout} `),
            },
          },
          root,
        ),
      ),
    ).toBe("The JSON export file differs from its own stdout");
  }));

it("reports the Jira output and an absent refused destination as written bytes and null", () =>
  inScratch(async (root) => {
    const { observed } = await run(
      {
        input: {
          argv: ["export"],
          output: "bytes",
          m56: { files: ["jiraOutput", "refusedDestination"] },
        },
        reply: {
          stdout: "./export.md\n",
          effect: (dir) => write(dir, "jiraOutput", "# Jira\n"),
        },
      },
      root,
    );
    expect((observed.m56 as { files: Json }).files).toEqual({
      jiraOutput: {
        before: null,
        after: { bytes: { encoding: "utf8", data: "# Jira\n" } },
      },
      refusedDestination: { before: null, after: null },
    });
  }));

it("emits the exact-id export scope from the step's own receipt and refuses a receipt with no id", () =>
  inScratch(async (root) => {
    const id = "6f1d0b1e-4c29-4b6e-8a53-0d5f2c9c7e11";
    const { observed } = await run(
      {
        input: json({ emit: ["exportScope"] }, ["add"]),
        reply: { stdout: envelope({ task: { id } }) },
      },
      root,
    );
    expect((observed.m56 as { exportScope: Json }).exportScope).toBe(
      `id:${id}`,
    );
    for (const stdout of [
      envelope({ task: {} }),
      envelope({ task: { id: "" } }),
      envelope(),
    ])
      expect(
        await failure(
          run(
            {
              input: json({ emit: ["exportScope"] }, ["add"]),
              reply: { stdout },
            },
            root,
          ),
        ),
      ).toBe("The M5-6 step needs the Task id of its own receipt");
  }));

it("keeps the receipt clock inside the process interval and well formed", () =>
  inScratch(async (root) => {
    for (const [generated, accepted] of [
      ["2026-11-21T18:00:00.000Z", true],
      ["2026-11-21T18:00:00.100Z", true],
      ["2026-11-21T17:59:59.999Z", false],
      ["2026-11-21T18:00:00.101Z", false],
      ["2026-02-30T18:00:00.050Z", false],
      ["yesterday", false],
    ] as const)
      expect(
        await failure(
          run(
            {
              input: json(),
              reply: { stdout: JSON.stringify({ generated_at: generated }) },
            },
            root,
          ),
        ),
      ).toBe(
        accepted
          ? undefined
          : "The CLI receipt clock is outside its process interval",
      );
  }));

it("refuses a process that left Planning day D or ran backwards", () =>
  inScratch(async (root) => {
    const reply = { stdout: "[]" };
    for (const clock of [
      ["2026-11-21T04:59:59.999Z", "2026-11-21T05:00:00.050Z"],
      ["2026-11-22T04:59:59.900Z", "2026-11-22T05:00:00.000Z"],
      ["2026-11-21T18:00:01.000Z", "2026-11-21T18:00:00.000Z"],
    ])
      expect(await failure(run({ input: json(), reply, clock }, root))).toBe(
        "The CLI process ran outside Planning day 2026-11-21 in America/Bogota",
      );
    // The last millisecond of D still passes.
    expect(
      await failure(
        run(
          {
            input: json(),
            reply,
            clock: ["2026-11-22T04:59:59.000Z", "2026-11-22T04:59:59.999Z"],
          },
          root,
        ),
      ),
    ).toBeUndefined();
  }));

it("refuses a process that reaches the Honolulu due instant while still inside D", () =>
  inScratch(async (root) => {
    // In Pago Pago, UTC-11, D lasts until 11:00Z but the Task is due at 09:55Z.
    const west = derivePlanning(
      at("2026-11-22T05:00:00Z"),
      "Pacific/Pago_Pago",
    );
    const reply = { stdout: "[]" };
    const run1 = (clock: readonly string[]) =>
      failure(run({ input: json(), reply, clock }, root, west));
    expect(
      await run1(["2026-11-22T09:54:58.000Z", "2026-11-22T09:54:59.999Z"]),
    ).toBeUndefined();
    expect(
      await run1(["2026-11-22T09:54:59.000Z", "2026-11-22T09:55:00.000Z"]),
    ).toBe(
      "The CLI process ran outside Planning day 2026-11-21 in Pacific/Pago_Pago",
    );
  }));

import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, expect, it } from "vitest";
import { JsonPointer } from "../src/scenario-pointer.ts";
import { runScenario } from "../src/scenario-runner.ts";
import type { BuildRole } from "../src/scenario-task-bindings.ts";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Doc = {
  id: string;
  steps: {
    id: string;
    surface: string;
    input: Json;
    expect: Record<string, unknown>[];
    capture?: string[];
    equalsCapture?: { path: string; from: string }[];
    bindings?: unknown[];
  }[];
  normalize: { step: string }[];
  differences?: { step: string }[];
};

const root = realpathSync(mkdtempSync(join(tmpdir(), "m63-tie-")));
writeFileSync(join(root, "reference.txt"), "reference");
afterAll(() => rmSync(root, { recursive: true, force: true }));
const base = Date.parse("2026-11-22T12:00:00.500Z");
const tokens = (pointer: string) =>
  pointer
    .split("/")
    .slice(1)
    .map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"));
function put(target: Json, pointer: string, value: Json) {
  let node = target as Record<string, Json> & Json[];
  const parts = tokens(pointer);
  parts.forEach((part, index) => {
    const last = index === parts.length - 1;
    const next = parts[index + 1];
    if (last) {
      node[part as never] = value;
      return;
    }
    if (node[part as never] === undefined || node[part as never] === null)
      node[part as never] = (/^\d+$/u.test(next ?? "") ? [] : {}) as never;
    node = node[part as never] as never;
  });
}
function get(target: Json, pointer: string): Json {
  let node: unknown = target;
  for (const part of tokens(pointer)) node = (node as never)[part];
  return node as Json;
}
const valueFor = (pointer: string): Json => {
  const last = tokens(pointer).at(-1) ?? "";
  if (pointer === "/fixture/referencePath") return `${root}/reference.txt`;
  if (last === "path") return `${root}/attachments/attachment.png`;
  if (last.endsWith("_at")) return new Date(base).toISOString();
  return randomUUID();
};

/** The observation a step must show for its own expectations, captures and ties, from what the earlier ones showed. */
function fabricate(step: Doc["steps"][number], seen: Map<string, Json>): Json {
  const observed: Json = {};
  for (const expectation of step.expect)
    if ("arrayLength" in expectation)
      put(
        observed,
        String(expectation.path),
        Array.from({ length: Number(expectation.arrayLength) }, () => null),
      );
  for (const path of step.capture ?? []) put(observed, path, valueFor(path));
  for (const expectation of step.expect) {
    if (!("value" in expectation)) continue;
    const bindings = expectation.bindings as
      | { step: string; path: string; valuePath: string }[]
      | undefined;
    const source = bindings?.[0];
    put(
      observed,
      String(expectation.path),
      source
        ? get(seen.get(source.step) as Json, source.path)
        : (expectation.value as Json),
    );
  }
  for (const { path, from } of step.equalsCapture ?? [])
    put(observed, path, get(observed, from));
  return observed;
}

const document = JSON.parse(
  await Bun.file(
    new URL("../scenarios/http-m63-transfer.json", import.meta.url),
  ).text(),
) as Doc;
const prefix = document.steps.slice(
  0,
  document.steps.findIndex(({ id }) => id === "upload-image") + 1,
);
const scenario = {
  ...document,
  steps: prefix,
  normalize: [],
  differences: [],
};

/** The prefix of http-m63-transfer up to `upload-image`, run on one build whose clock puts `updated_at` `gap` ms after `added_at`. */
async function run(role: BuildRole | undefined, gap: number) {
  const seen = new Map<string, Json>();
  let index = 0;
  return runScenario(scenario, {
    ...(role && { buildRole: role }),
    withSession: async (
      use: (session: { m63: { root: string } }) => Promise<unknown>,
    ) => use({ m63: { root } }),
    drivers: {
      http: async () => {
        const step = prefix[index++];
        if (!step) throw new Error("past the prefix");
        const observed = fabricate(step, seen);
        if (step.id === "upload-image")
          put(
            observed,
            "/body/updated_at",
            new Date(
              Date.parse(
                get(observed, "/body/attachments/1/added_at") as string,
              ) + gap,
            ).toISOString(),
          );
        seen.set(step.id, observed);
        return observed;
      },
    },
  } as never);
}

const pointer = Schema.decodeUnknownSync(JsonPointer);
it("runs the prefix up to upload-image exactly when the clocks agree, for either build and for a run that names none", async () => {
  expect(prefix.at(-1)?.id).toBe("upload-image");
  expect(prefix.at(-1)?.equalsCapture).toEqual([
    {
      path: pointer("/body/updated_at"),
      from: pointer("/body/attachments/1/added_at"),
    },
  ]);
  for (const role of ["candidate", "rewrite", undefined] as const) {
    const result = await run(role, 0);
    expect(result.kind, role).toBe("passed");
  }
});

it("accepts a split of 1 to 5 ms on either build and on a run that names none, and records it, through the runner", async () => {
  for (const role of ["candidate", "rewrite", undefined] as const)
    for (const gap of [1, 2, 5]) {
      const result = await run(role, gap);
      expect(result.kind, `${role} ${gap}`).toBe("passed");
      expect(result.clockTies, `${role} ${gap}`).toEqual([
        {
          step: "upload-image",
          path: "/body/updated_at",
          from: "/body/attachments/1/added_at",
          gapMs: gap,
        },
      ]);
    }
  // An exact tie leaves no record.
  expect((await run("candidate", 0)).clockTies).toBeUndefined();
});

it("fails a gap past 5 ms or before its source on either build, through the runner", async () => {
  for (const role of ["candidate", "rewrite", undefined] as const)
    for (const gap of [6, 7, 1000, -1]) {
      const result = await run(role, gap);
      expect(result.kind, `${role} ${gap}`).toBe("failed");
      expect(JSON.stringify(result)).toContain("upload-image");
      expect(JSON.stringify(result)).toContain("/body/updated_at");
    }
});

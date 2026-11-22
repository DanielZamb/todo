import { randomBytes, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { Schema } from "effect";
import { type M56Session, m56Files } from "../src/m56-driver.ts";
import type { M56Planning } from "../src/m56-planning.ts";
import { m56Capture } from "../src/oracle-m56.ts";
import type { Scenario, ScenarioStep } from "../src/scenario.ts";
import { resolveBytes } from "../src/scenario-bytes.ts";
import { bindPointer, readPointer } from "../src/scenario-pointer.ts";

type Json = Schema.Json;
type Tree = Record<string, unknown> | unknown[];
export type ReplayRole = "candidate" | "rewrite";

const tokens = (pointer: string) =>
  pointer
    .split("/")
    .slice(1)
    .map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"));

/** Writes a value at a JSON Pointer, making objects and arrays on the way. */
function setAt(root: Tree, pointer: string, value: unknown) {
  const path = tokens(pointer);
  let node: Tree = root;
  for (const [index, token] of path.entries()) {
    const last = index === path.length - 1;
    const next = path[index + 1];
    const slot = node as Record<string, unknown>;
    if (last) {
      slot[token] = value;
      return;
    }
    if (slot[token] === undefined)
      slot[token] = next !== undefined && /^\d+$/u.test(next) ? [] : {};
    node = slot[token] as Tree;
  }
}
const getAt = (root: unknown, pointer: string) =>
  tokens(pointer).reduce<unknown>(
    (node, token) => (node as Record<string, unknown> | undefined)?.[token],
    root,
  );

export type Tamper = (id: string, ideal: Record<string, unknown>) => void;

/**
 * A CLI that answers each Scenario step exactly as the Scenario expects, with
 * ids and clocks of its own, and a session the real M5-6 driver can run on.
 * It models one build: `role` picks the Version fields the build prints.
 */
export function replayCli(
  scenario: Scenario,
  role: ReplayRole,
  root: string,
  planning: M56Planning,
  options: {
    /** The Planning day the CLI believes it is. Defaults to the caller's. */
    cliPlanning?: M56Planning;
    /** Start of the first step, which must be inside the caller's Planning day. */
    start: Date;
    tamper?: Tamper;
  },
): M56Session {
  const real = realpathSync(root);
  const believed = options.cliPlanning ?? planning;
  const ideals = new Map<string, Json>();
  let index = 0;
  let calls = 0;
  let stepStart = options.start.getTime();
  const at = (offset: number) => new Date(stepStart + offset).toISOString();

  function build(step: ScenarioStep) {
    const out: Record<string, unknown> = {};
    const lengths: { path: string; length: number }[] = [];
    for (const expectation of step.expect) {
      if ("arrayLength" in expectation) {
        lengths.push({
          path: expectation.path,
          length: expectation.arrayLength,
        });
      } else if ("bytes" in expectation) {
        const text = resolveBytes(expectation.bytes, ideals);
        if (text.kind !== "resolved")
          throw new Error(
            `${step.id}: unresolved ${text.fromStep} ${text.path}`,
          );
        setAt(out, expectation.path, text.value);
      } else if ("value" in expectation) {
        let value: Json = expectation.value;
        for (const binding of expectation.bindings ?? []) {
          const source = ideals.get(binding.step);
          const read = source && readPointer(source, binding.path);
          if (read === undefined)
            throw new Error(`${step.id}: no ${binding.path}`);
          value = bindPointer(value, binding.valuePath, read as never);
        }
        setAt(out, expectation.path, value);
      }
    }
    for (const { path, length } of lengths) {
      const found = getAt(out, path);
      const list = Array.isArray(found) ? found : [];
      while (list.length < length) list.push({});
      setAt(out, path, list);
    }
    // The build's own Version fields.
    for (const witness of scenario.differences ?? []) {
      if (witness.step !== step.id) continue;
      const side = role === "candidate" ? witness.candidate : witness.rewrite;
      if (side.kind === "value") setAt(out, witness.path, side.value);
    }
    // Values this build allocates or reads from its own clock.
    const capture = (path: string) => m56Capture(step, path)?.kind;
    const paths = [...(step.capture ?? [])];
    for (const path of paths.filter((p) => capture(p) === "uuid"))
      setAt(out, path, randomUUID());
    for (const path of paths) {
      const kind = capture(path);
      if (kind === "instant")
        setAt(out, path, path.endsWith("lastSynced") ? at(1) : at(3));
      else if (kind === "actor")
        setAt(out, path, randomBytes(16).toString("hex"));
      else if (kind === "planning")
        setAt(out, path, believed[path.split("/").pop() as keyof M56Planning]);
      else if (kind === "root") setAt(out, path, real);
      else if (kind === "refused")
        setAt(out, path, join(real, m56Files.refusedDestination));
      else if (kind === "scope")
        setAt(out, path, `id:${getAt(out, "/output/value/task/id")}`);
    }
    for (const { path, from } of step.equalsCapture ?? [])
      setAt(out, path, getAt(out, from));
    for (const { step: id, path } of scenario.normalize) {
      if (id !== step.id) continue;
      setAt(out, path, path.endsWith("generated_at") ? at(2) : at(1));
    }
    options.tamper?.(step.id, out);
    return out;
  }

  const session: M56Session = {
    async cliBytes() {
      const step = scenario.steps[index++];
      if (!step) throw new Error("replay has no more steps");
      const ideal = build(step);
      ideals.set(step.id, ideal as Json);
      const output = ideal.output as {
        kind: "json" | "bytes";
        value?: unknown;
        stdout?: { data: string };
      };
      const stdout =
        output.kind === "json"
          ? `${JSON.stringify(output.value, null, 2)}\n`
          : (output.stdout?.data ?? "");
      const files =
        (ideal.m56 as { files?: Record<string, { after: unknown }> }).files ??
        {};
      for (const [name, receipt] of Object.entries(files)) {
        const place = join(root, m56Files[name as keyof typeof m56Files]);
        const after = receipt.after as
          | null
          | { parts: { prefix: string; lastSynced: string; suffix: string } }
          | { bytes: { data: string } }
          | { equalsStdout: true };
        if (after === null) {
          if (existsSync(place)) rmSync(place);
          continue;
        }
        mkdirSync(dirname(place), { recursive: true });
        writeFileSync(
          place,
          "parts" in after
            ? after.parts.prefix + after.parts.lastSynced + after.parts.suffix
            : "bytes" in after
              ? after.bytes.data
              : stdout,
        );
      }
      return {
        exitCode: ideal.exitCode as number,
        signal: null,
        stdoutBytes: Buffer.from(stdout),
        stderrBytes: Buffer.alloc(0),
      } as never;
    },
    m56: {
      planning,
      root,
      now: () => {
        calls++;
        if (calls % 2 === 1) stepStart = options.start.getTime() + index * 1000;
        return new Date(stepStart + (calls % 2 === 1 ? 0 : 5));
      },
    },
  };
  return session;
}

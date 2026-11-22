import type { Schema } from "effect";
import type { ScenarioStep } from "./scenario.ts";
import { isJsonScalar, readPointer } from "./scenario-pointer.ts";

type Json = Schema.Json;
type Expectation = ScenarioStep["expect"][number];
export type BytePart = Extract<
  Expectation,
  { bytes: unknown }
>["bytes"][number];
type Binding = Extract<BytePart, { step: string }>;
export type ByteSource = Pick<Binding, "step" | "path">;
type Sorted = Extract<BytePart, { sorted: unknown }>;
type Rank = Extract<BytePart, { rank: unknown }>;
type ItemPart = Sorted["sorted"][number]["parts"][number];

export type ByteResolution =
  | { kind: "resolved"; value: string }
  | { kind: "binding"; fromStep: string; path: string };

const at = ({ step, path }: ByteSource) => `${step}:${path}`;

function bindings(parts: readonly (BytePart | ItemPart)[]): ByteSource[] {
  return parts.flatMap((part): ByteSource[] => {
    if (typeof part === "string") return [];
    if ("sorted" in part)
      return part.sorted.flatMap(({ key, parts: nested }) => [
        key,
        ...bindings(nested),
      ]);
    if ("rank" in part) return [part.rank, ...part.among];
    return [part];
  });
}

/** Every earlier observation a byte expectation reads, each listed once. */
export function byteSources(parts: readonly BytePart[]): ByteSource[] {
  const seen = new Map(bindings(parts).map((source) => [at(source), source]));
  return [...seen.values()].map(({ step, path }) => ({ step, path }));
}

type Earlier = ReadonlyMap<string, ReadonlySet<string>>;

function keySet(
  id: string,
  label: string,
  keys: readonly ByteSource[],
  earlier: Earlier,
) {
  const seen = new Set<string>();
  for (const key of keys) {
    if (!earlier.has(key.step))
      throw new Error(
        `Step "${id}" ${label} "${at(key)}" binds to "${key.step}", which must be an earlier step`,
      );
    if (!earlier.get(key.step)?.has(key.path))
      throw new Error(
        `Step "${id}" ${label} "${at(key)}" must be captured at its earlier step`,
      );
    if (seen.has(at(key)))
      throw new Error(`Step "${id}" ${label} "${at(key)}" repeats a key`);
    seen.add(at(key));
  }
  return seen;
}

function checkRank(id: string, part: Rank, earlier: Earlier) {
  const set = keySet(id, "rank set", part.among, earlier);
  if (!set.has(at(part.rank)))
    throw new Error(
      `Step "${id}" rank key "${at(part.rank)}" is not among its key set`,
    );
}

/**
 * Checks the byte parts of one step at load time. `earlier` maps every earlier
 * step to the paths it captures. A sorted key and a rank key must be one of those.
 */
export function validateByteParts(
  id: string,
  parts: readonly BytePart[],
  earlier: Earlier,
) {
  const plain = (part: Binding) => {
    if (!earlier.has(part.step))
      throw new Error(
        `Step "${id}" binds to "${part.step}", which must be an earlier step`,
      );
  };
  for (const part of parts) {
    if (typeof part === "string") continue;
    if ("sorted" in part) {
      keySet(
        id,
        "sorted key",
        part.sorted.map(({ key }) => key),
        earlier,
      );
      for (const { parts: nested } of part.sorted)
        for (const inner of nested) {
          if (typeof inner === "string") continue;
          if ("rank" in inner) checkRank(id, inner, earlier);
          else plain(inner);
        }
    } else if ("rank" in part) checkRank(id, part, earlier);
    else plain(part);
  }
}

function scalarAt(
  source: ByteSource,
  observations: ReadonlyMap<string, Json>,
): Json | undefined {
  const observed = observations.get(source.step);
  if (observed === undefined) return undefined;
  const value = readPointer(observed, source.path);
  return value === undefined || !isJsonScalar(value) ? undefined : value;
}

function keyValues(
  keys: readonly ByteSource[],
  observations: ReadonlyMap<string, Json>,
):
  | { kind: "keys"; values: string[] }
  | Extract<ByteResolution, { kind: "binding" }> {
  const values: string[] = [];
  for (const key of keys) {
    const value = scalarAt(key, observations);
    if (typeof value !== "string" || values.includes(value))
      return { kind: "binding", fromStep: key.step, path: key.path };
    values.push(value);
  }
  return { kind: "keys", values };
}

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function rankOf(part: Rank, observations: ReadonlyMap<string, Json>) {
  const keys = keyValues(part.among, observations);
  if (keys.kind === "binding") return keys;
  const mine = scalarAt(part.rank, observations);
  const index =
    typeof mine === "string"
      ? [...keys.values].sort(byCodeUnit).indexOf(mine)
      : -1;
  return index < 0
    ? ({
        kind: "binding",
        fromStep: part.rank.step,
        path: part.rank.path,
      } as const)
    : ({ kind: "resolved", value: String(index) } as const);
}

function resolveItem(
  parts: readonly ItemPart[],
  observations: ReadonlyMap<string, Json>,
): ByteResolution {
  let text = "";
  for (const part of parts) {
    if (typeof part === "string") {
      text += part;
      continue;
    }
    if ("rank" in part) {
      const rank = rankOf(part, observations);
      if (rank.kind === "binding") return rank;
      text += rank.value;
      continue;
    }
    const value = scalarAt(part, observations);
    if (value === undefined)
      return { kind: "binding", fromStep: part.step, path: part.path };
    text += String(value);
  }
  return { kind: "resolved", value: text };
}

/** Builds the exact expected text from literal strings and earlier observations. */
export function resolveBytes(
  parts: readonly BytePart[],
  observations: ReadonlyMap<string, Json>,
): ByteResolution {
  let text = "";
  for (const part of parts) {
    if (typeof part === "string") {
      text += part;
    } else if ("sorted" in part) {
      const keys = keyValues(
        part.sorted.map(({ key }) => key),
        observations,
      );
      if (keys.kind === "binding") return keys;
      const order = part.sorted
        .map((item, index) => ({ item, key: keys.values[index] ?? "" }))
        .sort((a, b) => byCodeUnit(a.key, b.key));
      for (const { item } of order) {
        const resolved = resolveItem(item.parts, observations);
        if (resolved.kind === "binding") return resolved;
        text += resolved.value;
      }
    } else if ("rank" in part) {
      const rank = rankOf(part, observations);
      if (rank.kind === "binding") return rank;
      text += rank.value;
    } else {
      const value = scalarAt(part, observations);
      if (value === undefined)
        return { kind: "binding", fromStep: part.step, path: part.path };
      text += String(value);
    }
  }
  return { kind: "resolved", value: text };
}

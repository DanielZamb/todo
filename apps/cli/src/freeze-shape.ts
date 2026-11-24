import { Schema } from "effect";
import { pickInOrder } from "./output-shapes.ts";

// Cutting a schema to key lists (P2 56ed3610). `mapStructs` walks a schema and rebuilds every struct from the fields a
// function returns, keeping each union, array, optional key, annotation (identifier, description) and check, and each
// shared definition shared (so the published document keeps its shape). `freezeShape` cuts every struct to the largest list of
// a table its keys contain, in the list's order: a field a contract gains is in no list, so the printed schema drops it.

// biome-ignore lint/suspicious/noExplicitAny: a schema node of any kind: the walk reads its structure
type Node = any;

const hasStruct = (() => {
  const cache = new Map<Node, boolean>();
  const test = (node: Node): boolean => {
    if (node?.fields) return true;
    if (cache.has(node)) return cache.get(node) ?? false;
    let found = false;
    if (node?.members) found = node.members.some(test);
    else if (node?.value && node.ast?._tag === "Arrays")
      found = test(node.value);
    else if (node?.schema && node.ast?.context?.isOptional)
      found = test(node.schema);
    cache.set(node, found);
    return found;
  };
  return test;
})();

const withChecks = (built: Node, source: Node) =>
  source.ast.checks?.length ? built.check(...source.ast.checks) : built;

/**
 * The schema with every struct rebuilt from the fields `fields` returns for it, recursively. Unions, arrays, optional keys,
 * annotations and checks are kept, and a definition used twice is rebuilt once.
 */
export const mapStructs = <S extends Schema.Constraint>(
  schema: S,
  fields: (current: Record<string, Node>) => Record<string, Node>,
): S => {
  const seen = new Map<Node, Node>();
  const walk = (node: Node): Node => {
    if (!hasStruct(node)) return node;
    const known = seen.get(node);
    if (known !== undefined) return known;
    const built = rebuild(node);
    seen.set(node, built);
    return built;
  };
  const rebuild = (node: Node): Node => {
    if (node.fields) {
      const next = Object.fromEntries(
        Object.entries(fields(node.fields)).map(([key, each]) => [
          key,
          walk(each),
        ]),
      );
      return withChecks(
        Schema.Struct(next).annotate(node.ast.annotations ?? {}),
        node,
      );
    }
    if (node.members)
      return withChecks(
        Schema.Union(node.members.map(walk)).annotate(
          node.ast.annotations ?? {},
        ),
        node,
      );
    if (node.value && node.ast._tag === "Arrays")
      return withChecks(Schema.Array(walk(node.value)), node);
    if (node.schema && node.ast.context?.isOptional)
      return Schema.optionalKey(walk(node.schema));
    return node;
  };
  return walk(schema) as S;
};

// Whether `list` appears in `current` in that order, not necessarily next to each other.
const inOrder = (list: readonly string[], current: readonly string[]) => {
  let from = 0;
  for (const key of list) {
    const found = current.indexOf(key, from);
    if (found === -1) return false;
    from = found + 1;
  }
  return true;
};

// The largest list of the table that the struct's keys contain, or the keys it has when no list fits. Of two lists of the
// same size (the same keys in another order: the Dependency edge and the keys of a profile mismatch), the one in the order
// the struct already has.
const listFor = (
  table: readonly (readonly string[])[],
  current: readonly string[],
) => {
  const has = new Set(current);
  let best: readonly string[] | undefined;
  for (const list of table) {
    if (!list.every((key) => has.has(key))) continue;
    const size = best?.length ?? 0;
    if (
      list.length > size ||
      (list.length === size &&
        best !== undefined &&
        !inOrder(best, current) &&
        inOrder(list, current))
    )
      best = list;
  }
  return best ?? current;
};

/** The schema with every struct cut to the table's key lists, in their order. */
export const freezeShape = <S extends Schema.Constraint>(
  schema: S,
  table: readonly (readonly string[])[],
): S =>
  mapStructs(schema, (current) =>
    pickInOrder(current, listFor(table, Object.keys(current)) as never),
  );

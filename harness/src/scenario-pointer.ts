import { Schema } from "effect";

type Json = Schema.Json;

const pointerSyntax = /^(?:\/(?:[^~/*]|~[01])*)*$/u;
const arrayIndex = /^(?:0|[1-9][0-9]*)$/u;

export const JsonPointer = Schema.String.check(
  Schema.isPattern(pointerSyntax, {
    message: "Expected an exact JSON Pointer with ~0 and ~1 escapes and no *",
  }),
).pipe(Schema.brand("JsonPointer"));

export const NormalizedPointer = JsonPointer.check(
  Schema.isMinLength(1, { message: "Cannot normalize the whole observation" }),
);

type Pointer = typeof JsonPointer.Type;
export type JsonScalar = null | boolean | number | string;

export function isJsonScalar(value: Json): value is JsonScalar {
  return value === null || typeof value !== "object";
}

function tokens(pointer: Pointer) {
  return pointer
    .split("/")
    .slice(1)
    .map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"));
}

export function isJsonArray(value: Json): value is Schema.JsonArray {
  return Array.isArray(value);
}

export function readPointer(root: Json, pointer: Pointer): Json | undefined {
  let value: Json | undefined = root;
  for (const token of tokens(pointer)) {
    if (value === undefined || isJsonScalar(value)) return undefined;
    if (isJsonArray(value)) {
      const index = Number(token);
      value =
        arrayIndex.test(token) && index < value.length
          ? value[index]
          : undefined;
    } else {
      value = Object.hasOwn(value, token) ? value[token] : undefined;
    }
  }
  return value;
}

export function bindPointer(root: Json, pointer: Pointer, value: JsonScalar) {
  function replace(node: Json | undefined, depth: number): Json {
    const token = path[depth];
    if (token === undefined) return value;
    if (node === undefined || isJsonScalar(node))
      throw new Error(`Missing input slot ${JSON.stringify(pointer)}`);
    if (isJsonArray(node))
      return node.map((item, index) =>
        index === Number(token) ? replace(item, depth + 1) : item,
      );
    return { ...node, [token]: replace(node[token], depth + 1) };
  }
  const path = tokens(pointer);
  return replace(root, 0);
}

export function observedValue(value: Json | undefined) {
  return value === undefined
    ? { kind: "missing" as const }
    : { kind: "value" as const, value };
}

export function childPointer(parent: string, key: string) {
  return `${parent}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;
}

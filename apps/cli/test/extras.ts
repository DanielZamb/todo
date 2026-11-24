// P2 56ed3610: the CLI must print the same bytes for a decoded server object that carries a key candidate 15 does not
// have. This puts such a key on every plain object at every depth of a value, so a printer that copies a nested object
// raw prints it. A Map keeps its keys and gets the key on its values; an array keeps its order; a primitive is itself.
export const extra = "zz_extra";

export const withExtras = <T>(value: T, injected: string = extra): T => {
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (node instanceof Map)
      return new Map([...node].map(([key, each]) => [key, walk(each)]));
    if (typeof node === "object" && node !== null)
      return {
        ...Object.fromEntries(
          Object.entries(node).map(([key, each]) => [key, walk(each)]),
        ),
        [injected]: "must not be printed",
      };
    return node;
  };
  return walk(value) as T;
};

/** The number of plain objects in a value: a test that the helper reached something. */
export const objectCount = (value: unknown): number => {
  if (Array.isArray(value))
    return value.reduce((sum: number, each) => sum + objectCount(each), 0);
  if (value instanceof Map)
    return [...value.values()].reduce(
      (sum: number, each) => sum + objectCount(each),
      0,
    );
  if (typeof value === "object" && value !== null)
    return (
      1 +
      Object.values(value).reduce(
        (sum: number, each) => sum + objectCount(each),
        0,
      )
    );
  return 0;
};

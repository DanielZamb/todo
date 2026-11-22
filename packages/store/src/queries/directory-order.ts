const compareCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

type Named = { readonly name: string; readonly id: string };

/** Directory order: raw code-unit name, then id. */
export const compareDirectoryNames = (a: Named, b: Named) =>
  compareCodeUnits(a.name, b.name) || compareCodeUnits(a.id, b.id);

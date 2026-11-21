const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const names = new Intl.Collator("und", {
  usage: "sort",
  sensitivity: "accent",
  numeric: true,
});

type Named = { readonly name: string; readonly id: string };

export function compareNames(a: Named, b: Named): number {
  return (
    names.compare(a.name, b.name) ||
    compareText(a.name, b.name) ||
    compareText(a.id, b.id)
  );
}

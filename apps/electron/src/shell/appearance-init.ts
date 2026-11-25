export type SystemAppearance = "light" | "dark";

const DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)";

export function resolveInitialAppearance(
  explicit: string | undefined,
  prefersDark: boolean,
): SystemAppearance {
  if (explicit === "dark" || explicit === "light") return explicit;
  return prefersDark ? "dark" : "light";
}

export function initSystemAppearance(
  doc: Document = document,
  matchMediaFn: (query: string) => { readonly matches: boolean } = (query) =>
    globalThis.matchMedia(query),
): SystemAppearance {
  const prefersDark = matchMediaFn(DARK_MEDIA_QUERY).matches;
  const resolved = resolveInitialAppearance(
    doc.documentElement.dataset.appearance,
    prefersDark,
  );
  if (
    doc.documentElement.dataset.appearance !== "light" &&
    doc.documentElement.dataset.appearance !== "dark"
  ) {
    doc.documentElement.dataset.appearance = resolved;
  }
  return resolved;
}

export function syncSystemAppearance(
  doc: Document = document,
  matchMediaFn: (query: string) => MediaQueryList = (query) =>
    globalThis.matchMedia(query),
): () => void {
  const media = matchMediaFn(DARK_MEDIA_QUERY);
  const apply = (dark: boolean) => {
    doc.documentElement.dataset.appearance = dark ? "dark" : "light";
  };
  const listener = (event: MediaQueryListEvent) => apply(event.matches);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

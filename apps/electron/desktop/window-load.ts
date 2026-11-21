export async function loadDesktopWindow({
  load,
  closed,
}: {
  load(): Promise<void>;
  closed: Promise<void>;
}) {
  const closing = closed.then(() => "closed" as const);
  const loading = load().then(() => "loaded" as const);
  return await Promise.race([closing, loading]);
}

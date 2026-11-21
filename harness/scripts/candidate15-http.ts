import { readFileSync } from "node:fs";

export function requireClientPort(port: number) {
  if (port === 4310 || port === 14310)
    throw new Error(`Sandboxed HTTP client refused reserved port ${port}`);
  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    throw new Error("Sandboxed HTTP client expected a valid TCP port");
  return port;
}

if (import.meta.main) {
  const port = requireClientPort(Number(process.argv[2]));
  const { path, method, headers, body } = JSON.parse(readFileSync(0, "utf8"));
  const base = new URL(`http://127.0.0.1:${port}`);
  const url = new URL(path, base);
  if (url.origin !== base.origin || url.username || url.password)
    throw new Error("Sandboxed HTTP client requires the owned loopback origin");
  const init: RequestInit & { proxy: false } = {
    method,
    headers,
    body,
    proxy: false,
    redirect: "manual",
  };
  const response = await fetch(url, init);
  process.stdout.write(
    JSON.stringify({
      status: response.status,
      headers: Array.from(response.headers),
      body: Buffer.from(await response.arrayBuffer()).toString("base64"),
    }),
  );
}

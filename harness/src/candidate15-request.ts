import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import { sandboxExec } from "./isolation.ts";
import { requireSupervisorPort } from "./listener.ts";
import { type GroupEvidence, runGroup } from "./process-group.ts";

export type RequestOptions = {
  method?: string;
  headers?: HeadersInit;
  body?: string;
  signal?: AbortSignal;
};
type Request = {
  root: string;
  env: Record<string, string>;
  profile: string;
  port: number;
  path: string;
  options: RequestOptions | undefined;
  signal: AbortSignal;
  evidence: GroupEvidence | undefined;
};

const client = fileURLToPath(
  new URL("../scripts/candidate15-http.ts", import.meta.url),
);
const decode = Schema.decodeUnknownSync(
  Schema.Struct({
    status: Schema.Number,
    headers: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
    body: Schema.String,
  }),
);

export async function requestCandidate15({
  root,
  env,
  profile,
  port,
  path,
  options,
  signal,
  evidence,
}: Request) {
  requireSupervisorPort(port);
  const result = await runGroup(
    [sandboxExec, "-f", profile, process.execPath, client, String(port)],
    {
      cwd: root,
      env,
      stdin: JSON.stringify({
        path,
        method: options?.method,
        headers: [...new Headers(options?.headers)],
        body: options?.body,
      }),
      timeoutMs: 5000,
      signal: options?.signal
        ? AbortSignal.any([signal, options.signal])
        : signal,
      ...(evidence && { evidence }),
    },
  );
  if (result.exitCode !== 0)
    throw new Error(
      `Candidate 15 HTTP client exited with ${result.exitCode ?? result.signal}: ${result.stderr}`,
    );
  const response = decode(JSON.parse(result.stdout));
  const bytes = ["204", "205", "304"].includes(String(response.status))
    ? null
    : Uint8Array.from(Buffer.from(response.body, "base64"));
  return new Response(bytes, {
    status: response.status,
    headers: response.headers.map(([name, value]) => [name, value]),
  });
}

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { runGroup } from "../../../harness/src/process-group.ts";

const [evidence] = process.argv.slice(2);
assert.ok(evidence && isAbsolute(evidence));
mkdirSync(evidence, { recursive: true });
const root = realpathSync(process.cwd());
const temp = realpathSync(
  execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
    encoding: "utf8",
  }).trim(),
);
assert.equal(dirname(root), temp);
assert.ok(basename(root).startsWith("m34m-"));
const ts = (file: string) => join(root, "packages", "client-core", "src", file);
type Mutant = readonly [
  rule: string,
  file: string,
  test: string,
  before: string | RegExp,
  after: string,
];
const mutants: readonly Mutant[] = [
  [
    "response-major",
    "compatibility.ts",
    "checks a non-413 error",
    "assertMajor(response.headers.get(CONTRACT_MAJOR_HEADER));",
    "void response.headers;",
  ],
  [
    "size-precedence",
    "compatibility.ts",
    "classifies HTTP 413 first",
    / {2}if \(response.status === 413\)[\s\S]*? {2}assertMajor\(response.headers.get\(CONTRACT_MAJOR_HEADER\)\);/,
    '  assertMajor(response.headers.get(CONTRACT_MAJOR_HEADER));\n  if (response.status === 413) throw runtimeFailure("request_too_large", "The Todo request is too large.");',
  ],
  [
    "health-major",
    "http.ts",
    "health body reports another major",
    "assertHealthIdentity(health);",
    "void health;",
  ],
  [
    "same-major-fingerprint",
    "compatibility.ts",
    "accepts a changed fingerprint",
    "export function assertHealthIdentity(value: unknown) {",
    'export function assertHealthIdentity(value: unknown) {\n  if (typeof value === "object" && value !== null && "contract" in value && value.contract !== "f58c97ab04abb6a89cbcd0c47a3c41940265b37ad424df754ce2173a700312a0") throw invalidResponse("The fingerprints differ.");',
  ],
  [
    "full-build",
    "compatibility.ts",
    "health build abbreviated",
    "!isBuild(build)",
    "false",
  ],
  [
    "status-body-schema",
    "http.ts",
    "undeclared status or body",
    /cause.value instanceof Schema.SchemaError \|\|\s+cause.value instanceof HttpClientError/,
    "false",
  ],
  [
    "dispatch-profile",
    "http.ts",
    "different Profile before sending",
    "decodeURIComponent(profileSegment) !== identity.profile",
    "false",
  ],
  [
    "epoch-abort",
    "client.ts",
    "fences late headers after sign-out",
    "previous?.abort();",
    "void previous;",
  ],
  [
    "post-decode-epoch",
    "cancellation.ts",
    "invalidates after the body is decoded",
    "if (epoch?.aborted)\n      ",
    "if (false)\n      ",
  ],
  [
    "commit-epoch",
    "client.ts",
    "previously delivered result",
    "if (epoch.signal.aborted) return false;",
    "void epoch.signal;",
  ],
  [
    "refusal-delivery-epoch",
    "client.ts",
    "discards a decoded HTTP refusal",
    "if (epoch.signal.aborted) lifetime.assertCurrent();",
    "",
  ],
  [
    "read-interrupt",
    "cancellation.ts",
    "cancels an interrupted read",
    "if (caller?.aborted)\n        throw",
    "if (false)\n        throw",
  ],
  [
    "pre-send-state",
    "http.ts",
    "prove did not leave the process",
    "write && !(error instanceof RequestNotSent)",
    "write",
  ],
  [
    "lost-write-headers",
    "http.ts",
    "lost write response after send",
    "write && !(error instanceof RequestNotSent)",
    "false",
  ],
  [
    "lost-write-body",
    "http.ts",
    "write whose response body breaks",
    /throw write\s+\? unknownWriteOutcome\(\)\s+: invalidResponse\("The Todo response body was interrupted\."\);/,
    'throw invalidResponse("The Todo response body was interrupted.");',
  ],
  [
    "submitted-write-cancel",
    "http.ts",
    "cancelled submitted write",
    'error.code === "cancelled"',
    'error.code === "stale_scope"',
  ],
  [
    "no-write-replay",
    "http.ts",
    "refuses an Effect retry",
    /if \(attempted\)\s+throw invalidArgs\("Run one Todo HTTP call per request\."\);/,
    "",
  ],
  [
    "trace-header",
    "observation.ts",
    "same trace and request IDs",
    "headers.set(traceHeaders.trace, trace.trace_id);",
    "void trace.trace_id;",
  ],
  [
    "sse-major",
    "http.ts",
    "same major rule before an SSE handshake",
    "assertResponseCompatibility(response);",
    "void response.status;",
  ],
  [
    "sse-auth-distinct",
    "patch-feed.ts",
    "explicit reconnect auth refusal separately",
    "if (status === 401) throw authRequired();",
    "",
  ],
  [
    "sse-profile-not-found",
    "patch-feed.ts",
    "reports a deleted Profile",
    " && status !== 404",
    "",
  ],
  [
    "sse-epoch",
    "patch-feed.ts",
    "during the decoded Patch handoff",
    "        lifetime.assertCurrent();\n        yield envelope;",
    "        yield envelope;",
  ],
  [
    "cursor-header",
    "patch-feed.ts",
    "sends the unmodified Cursor",
    "if (cursor !== undefined) {",
    "if (false) {",
  ],
  [
    "sse-id",
    "patch-feed.ts",
    "invalid framing or scope",
    "frame.id !== envelope.cursor ||",
    "false ||",
  ],
  [
    "sse-profile",
    "patch-feed.ts",
    "invalid framing or scope",
    "envelope.profile_id !== profile",
    "false",
  ],
  [
    "sse-reset-no-id",
    "patch-feed.ts",
    "reset id",
    "? frame.id !== undefined",
    "? false",
  ],
  [
    "sse-reset-no-cursor",
    "patch-feed.ts",
    "Reset carrying cursor",
    /if \(\s*frame.event === "reset" &&\s*typeof data === "object" &&\s*data !== null &&\s*"cursor" in data\s*\)\s*throw invalidResponse\("A Todo Reset cannot carry a Cursor\."\);/,
    "",
  ],
  [
    "sse-reset-terminate",
    "patch-feed.ts",
    "terminates a resume",
    'if (envelope.kind === "reset") return;',
    "",
  ],
  [
    "sse-closed-event-set",
    "patch-feed.ts",
    "refuses undeclared data events",
    /throw runtimeFailure\(\s*"incompatible_contract",\s*"The Todo Patch stream sent an undeclared event for its contract major\.",\s*\);/,
    "continue;",
  ],
  [
    "wide-bootstrap",
    "sse-frames.ts",
    "11,838,284-byte",
    'if (tail !== "") pending.push(tail);',
    'if (tail !== "") pending.push(tail);\n    if (pending.join("").length > 10 * 1024 * 1024) throw new Error("Mutant reinstated the private frame size limit");',
  ],
  [
    "provisioning-clear",
    "local-socket.ts",
    "clears the frame",
    "frame?.fill(0);",
    "void frame;",
  ],
  [
    "provisioning-trailing",
    "local-socket.ts",
    "trailing reply frame",
    "decodeProvisioningFrame(schema, response);",
    "decodeProvisioningFrame(schema, response.subarray(0, -1));",
  ],
  [
    "provisioning-path-bytes",
    "local-socket.ts",
    "macOS byte limit",
    "new TextEncoder().encode(socketPath).byteLength",
    "socketPath.length",
  ],
  [
    "provisioning-empty",
    "provisioning.ts",
    "explicit empty Profile before exchange",
    'if (profile === "") throw invalidArgs("--profile must name a Profile");',
    "",
  ],
  [
    "provisioning-auth",
    "provisioning.ts",
    "maps a typed provisioning refusal",
    "throw authRequired();",
    'throw runtimeFailure("runtime", "mutant lost authorization result");',
  ],
  [
    "provisioning-storage",
    "provisioning.ts",
    "maps a typed provisioning refusal",
    "The Todo server could not store the provisioning change.",
    "The Todo server refused provisioning.",
  ],
  [
    "endpoint-major",
    "discovery.ts",
    "endpoint major before any HTTP",
    "assertMajor(endpoint.contract_major);",
    "void endpoint.contract_major;",
  ],
  [
    "endpoint-build",
    "discovery.ts",
    "health response with a different build",
    "if (health.build !== endpoint.build)",
    "if (false)",
  ],
  [
    "endpoint-child-exit",
    "discovery.ts",
    "preserves the launch diagnostic",
    "throw failure;",
    'throw serverRequired("Could not start the Todo server.");',
  ],
];

let caught = 0;
for (const [rule, name, test, before, after] of mutants) {
  const path = ts(name);
  const original = readFileSync(path, "utf8");
  const mutant = original.replace(before, after);
  assert.notEqual(mutant, original, rule);
  const sha256 = createHash("sha256").update(mutant).digest("hex");
  writeFileSync(path, mutant);
  try {
    const outcome = await runGroup(
      ["pnpm", "--filter", "@todo/client-core", "test", "-t", test],
      {
        cwd: root,
        env: {
          PATH: process.env.PATH ?? "",
          HOME: process.env.HOME ?? "",
          USERPROFILE: process.env.USERPROFILE ?? process.env.HOME ?? "",
          TMPDIR: process.env.TMPDIR ?? "",
        },
        timeoutMs: 12000,
      },
    );
    const text = outcome.stdout + outcome.stderr;
    writeFileSync(join(evidence, `${rule}.log`), text);
    const ended = outcome.exitCode === 1 && /[1-9]\d* failed/u.test(text);
    if (ended) caught++;
    console.log(
      JSON.stringify({
        rule,
        file: name,
        sha256,
        exit: outcome.exitCode,
        caught: ended,
      }),
    );
  } finally {
    writeFileSync(path, original);
  }
}
assert.equal(caught, mutants.length);

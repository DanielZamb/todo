import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [portArg, operation, id] = process.argv.slice(2);
const port = Number(portArg);
assert(Number.isInteger(port) && port > 0 && ![4310, 14310].includes(port));
const credential = readFileSync(0, "utf8");
const profile = "/profiles/default/tasks";
const request = {
  history: { path: `${profile}/${encodeURIComponent(id ?? "")}/history` },
  create: { path: profile, body: { title: "HTTP Task without Attachments" } },
  reader: {
    path: "/auth/tokens",
    body: { name: "fixture-read", profile: "default", scope: "read-only" },
  },
}[operation];
assert(request);
const result = await fetch(`http://127.0.0.1:${port}${request.path}`, {
  method: request.body ? "POST" : "GET",
  headers: {
    Authorization: `Bearer ${credential}`,
    "Content-Type": "application/json",
  },
  ...(request.body && { body: JSON.stringify(request.body) }),
});
assert.equal(result.status, 200);
process.stdout.write(await result.text());

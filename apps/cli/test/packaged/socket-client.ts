// The supervisor runs this caller under §5 using Node and a scratch HOME.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { countOpenApiOperations } from "./openapi-operations.ts";

const database = process.argv[2];
assert(database);
const socket = createConnection({ path: `${database}.sock` });
const payload = Buffer.from('{"kind":"endpoint"}');
const frame = Buffer.alloc(4 + payload.length);
frame.writeUInt32BE(payload.length);
payload.copy(frame, 4);
const chunks: Buffer[] = [];
socket.once("connect", () => socket.end(frame));
for await (const chunk of socket) chunks.push(chunk);
const reply = Buffer.concat(chunks);
assert.equal(reply.readUInt32BE(), reply.length - 4);
const endpoint = JSON.parse(reply.subarray(4).toString("utf8"));
assert.equal(endpoint.kind, "endpoint");
assert.equal(endpoint.contract_major, 1);
assert(endpoint.port > 0);
assert(![4310, 4311, 14310].includes(endpoint.port));
const response = await fetch(`http://127.0.0.1:${endpoint.port}/health`);
assert.equal(response.status, 200);
assert.equal(response.headers.get("X-Todo-Contract-Major"), "1");
const health = await response.json();
assert.equal(health.build, endpoint.build);
assert.equal(health.contract_major, endpoint.contract_major);
assert.equal(health.service, "todo-server");
console.log(JSON.stringify({ ...endpoint, http: response.status, health }));

const [operation, ...names] = process.argv.slice(3);
const base = `http://127.0.0.1:${endpoint.port}`;
if (operation === "contract") {
  const result = await fetch(`${base}/openapi.json`);
  assert.equal(result.status, 200);
  const bytes = Buffer.from(await result.arrayBuffer());
  const document = JSON.parse(bytes.toString("utf8"));
  const operations = countOpenApiOperations(document);
  assert.equal(operations, Number(names[0]));
  assert.deepEqual(
    Object.keys(document.paths).filter((path) => path.includes("provision")),
    [],
  );
  const { createHash } = await import("node:crypto");
  const documentDigest = createHash("sha256").update(bytes).digest("hex");
  assert.equal(documentDigest, names[1]);
  assert.equal(health.contract, names[2]);
  console.log(
    JSON.stringify({
      operations,
      fingerprint: health.contract,
      documentDigest,
    }),
  );
}
async function signIn() {
  const passphrase = readFileSync(0, "utf8").trim();
  const response = await fetch(`${base}/auth/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ passphrase }),
  });
  assert.equal(response.status, 200);
  const { credential } = await response.json();
  return credential;
}
async function create(credential: string, profile: string) {
  return await fetch(`${base}/profiles/${encodeURIComponent(profile)}/tasks`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${credential}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ title: "Provisioned Profile witness" }),
  });
}
if (operation === "no-owner") {
  const passphrase = readFileSync(0, "utf8").trim();
  const response = await fetch(`${base}/auth/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ passphrase }),
  });
  assert.equal(response.status, 401);
  await response.arrayBuffer();
  console.log(JSON.stringify({ signIn: 401 }));
}

if (operation === "profiles") {
  const credential = await signIn();
  const statuses: number[] = [];
  for (const [index, name] of names.entries()) {
    const response = await create(credential, name);
    const expected = names.length === 1 || index > 0 ? 404 : 200;
    assert.equal(response.status, expected);
    statuses.push(response.status);
    await response.arrayBuffer();
  }
  console.log(JSON.stringify({ signIn: 200, profiles: statuses }));
}

if (operation === "wire") {
  const credential = await signIn();
  const socketPath = `${database}.sock`;
  const init = { kind: "init", profile: "café" };
  const encode = (value: unknown) => {
    const bytes = Buffer.from(JSON.stringify(value));
    const frame = Buffer.alloc(4 + bytes.length);
    frame.writeUInt32BE(bytes.length);
    bytes.copy(frame, 4);
    return frame;
  };
  const read = async (connection: ReturnType<typeof createConnection>) => {
    const data: Buffer[] = [];
    for await (const chunk of connection) data.push(chunk);
    const complete = Buffer.concat(data);
    assert.equal(complete.readUInt32BE(), complete.length - 4);
    return JSON.parse(complete.subarray(4).toString("utf8"));
  };
  const exchange = async (frame: Buffer) => {
    const connection = createConnection({ path: socketPath });
    connection.once("connect", () => connection.end(frame));
    return read(connection);
  };

  const valid = encode(init);
  assert.equal(valid.readUInt32BE(), 33);
  for (const invalid of [
    Buffer.concat([valid, Buffer.of(0)]),
    valid.subarray(0, -1),
  ])
    assert.deepEqual(await exchange(invalid), {
      kind: "refused",
      code: "invalid_request",
    });
  assert.equal((await create(credential, init.profile)).status, 404);
  const held = createConnection({ path: socketPath });
  const reply = read(held);
  void reply.catch(() => {});
  try {
    await new Promise<void>((resolve, reject) => {
      held.once("error", reject);
      held.once("connect", () =>
        held.write(valid, (error) => (error ? reject(error) : resolve())),
      );
    });
    assert.deepEqual(await exchange(encode({ kind: "endpoint" })), endpoint);
    assert.deepEqual(
      await exchange(encode({ kind: "init", profile: "refused-busy" })),
      {
        kind: "refused",
        code: "busy",
      },
    );
    held.end();
    assert.deepEqual(await reply, { kind: "initialized" });
  } finally {
    held.destroy();
  }
  assert.equal((await create(credential, init.profile)).status, 200);
  console.log(
    JSON.stringify({ invalidRequest: 2, heldEndpoint: true, busy: true }),
  );
}

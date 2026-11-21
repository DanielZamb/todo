import assert from "node:assert/strict";
import { createConnection, createServer } from "node:net";

async function listen(server, port) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port, exclusive: true }, resolve);
  });
  return server.address().port;
}

const reserved = createServer((socket) => socket.end());
const allowed = createServer((socket) => socket.end());
try {
  await listen(reserved, 14310);
  const port = await listen(allowed, 0);
  assert(![4310, 4311, 14310].includes(port));
  await new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port: 14310 });
    socket.once("error", reject);
    socket.once("connect", () => {
      socket.destroy();
      resolve();
    });
  });
  console.log(port);
  await new Promise((resolve) => process.stdin.on("end", resolve).resume());
} finally {
  reserved.close();
  allowed.close();
}

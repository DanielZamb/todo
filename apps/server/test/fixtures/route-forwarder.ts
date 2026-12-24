import { once } from "node:events";
import { connect, createServer, type Server, type Socket } from "node:net";

/**
 * One address of a host: a TCP port in front of the real server, which can fail
 * as a LAN or a tunnel does. A port that is down refuses connections. A silent one
 * accepts them and passes nothing on, like a laptop that has left the network.
 */
export async function routeForwarder(target: number) {
  const sockets = new Set<Socket>();
  let silent = false;
  let server: Server | undefined;
  let port = 0;

  const keep = (socket: Socket) => {
    sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.once("close", () => sockets.delete(socket));
  };
  const accept = (inbound: Socket) => {
    keep(inbound);
    if (silent) return;
    const outbound = connect(target, "127.0.0.1");
    keep(outbound);
    inbound.on("data", (chunk) => {
      if (!silent) outbound.write(chunk);
    });
    outbound.on("data", (chunk) => {
      if (!silent) inbound.write(chunk);
    });
    inbound.once("close", () => outbound.destroy());
    outbound.once("close", () => inbound.destroy());
  };
  const listen = async () => {
    server = createServer(accept).listen(port, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (address === null || typeof address === "string")
      throw new Error("The forwarder has no port");
    port = address.port;
  };
  await listen();

  return {
    get port() {
      return port;
    },
    /** Refuses new connections and cuts the open ones. */
    async down() {
      const closing = server;
      server = undefined;
      if (closing === undefined) return;
      const closed = once(closing, "close");
      closing.close();
      for (const socket of sockets) socket.destroy();
      await closed;
    },
    /** Keeps every connection open and passes nothing on. */
    silence() {
      silent = true;
    },
    async up() {
      if (silent) {
        silent = false;
        for (const socket of sockets) socket.destroy();
      }
      if (server === undefined) await listen();
    },
  };
}

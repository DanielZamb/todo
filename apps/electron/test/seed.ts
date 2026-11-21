import { join } from "node:path";
import { createLocalClient } from "@todo/client-core";
import { unixExchange } from "../desktop/unix-exchange.ts";

const home = process.env.HOME;
if (!home) throw new Error("A scratch HOME is required.");
const client = createLocalClient({
  databasePath: join(home, "t.db"),
  platform: "macos",
  exchange: unixExchange,
});
const result = await client.initialize({
  profile: "work",
  passphrase: "m43-scratch-only-passphrase",
});
if (result.kind !== "initialized")
  throw new Error("Scratch provisioning failed.");
process.stdout.write("scratch Profile initialized\n");

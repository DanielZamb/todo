import { discoverHttp } from "./discover-http.ts";

const socket = process.argv[2];
if (!socket) throw new Error("Expected an owned provisioning socket");
const report = await discoverHttp(socket);
process.stdout.write(`${JSON.stringify(report)}\n`);

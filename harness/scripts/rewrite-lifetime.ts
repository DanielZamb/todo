import { randomUUID } from "node:crypto";
import { readRewriteBuild } from "../src/rewrite/build.ts";
import {
  runInterruptedRewrite,
  withRewriteSession,
} from "../src/rewrite/session.ts";

const [bin, receipt] = process.argv.slice(2);
if (!bin || !receipt)
  throw new Error("Usage: rewrite-lifetime.ts <bin directory> <build receipt>");
const build = readRewriteBuild(bin, receipt);
const controller = new AbortController();
for (const name of ["SIGINT", "SIGTERM"] as const)
  process.once(name, () => controller.abort(new Error(name)));
const signal = AbortSignal.any([
  controller.signal,
  AbortSignal.timeout(70_000),
]);
const report = (event: object) => console.log(JSON.stringify(event));
await withRewriteSession(
  {
    build,
    profileName: "m48-normal",
    passphrase: randomUUID(),
    signal,
    report,
  },
  async () => undefined,
);
await runInterruptedRewrite({
  build,
  profileName: "m48-interrupt",
  passphrase: randomUUID(),
  signal,
  report,
});

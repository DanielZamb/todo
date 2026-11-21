import { wireExample } from "../wire-example.ts";

// Exercise the browser bundle with Web APIs only.
const output = wireExample();
if (
  output.seed.kind !== "bootstrap" ||
  output.removed.tasks.removed.join(",") !== "draft" ||
  output.empty.predecessor !== "cut-yellow" ||
  output.final.kind !== "bootstrap" ||
  output.final.tasks.map((task) => task.id).join(",") !== "publish" ||
  output.zoneRollover.through.seq !== 2 ||
  output.zoneRollover.view_clock.time_zone !== "America/Bogota"
) {
  throw new Error("Unexpected M3-1 consumer output");
}
console.log(JSON.stringify(output));

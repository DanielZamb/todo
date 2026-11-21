import { verifySearchConformance } from "./query-conformance.ts";

const result = await verifySearchConformance();
console.log(JSON.stringify({ runtime: `Bun ${Bun.version}`, ...result }));
process.exitCode = result.failures.length === 0 ? 0 : 1;

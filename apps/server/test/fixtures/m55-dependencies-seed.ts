import { loadPackagedEngine } from "@todo/store";
import {
  M55SeedError,
  parseM55PassphraseStdin,
  parseM55SeedArgs,
  seedM55Dependencies,
} from "./m55-dependencies-seed-lib.ts";

async function main() {
  const parsed = parseM55SeedArgs(process.argv.slice(2), process.env);
  const stdinRaw = await Bun.stdin.text();
  const passphrase = parseM55PassphraseStdin(stdinRaw);
  const engine = loadPackagedEngine();
  const receipt = await seedM55Dependencies({
    dbPath: parsed.dbPath,
    home: parsed.home,
    timestamp: parsed.timestamp,
    passphrase,
    engine,
  });
  process.stdout.write(`${JSON.stringify(receipt)}\n`);
}

main().catch((error: unknown) => {
  const exitCode = error instanceof M55SeedError ? error.exitCode : 1;
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`m55-dependencies-seed: ${message}\n`);
  process.exit(exitCode);
});

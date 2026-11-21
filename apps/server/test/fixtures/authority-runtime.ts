import { runRecorderWorker } from "@todo/profiler/recorder";
import { credentialCases } from "./authority-credentials.ts";
import { generationCases } from "./authority-generation.ts";
import {
  privateDirectory,
  provisioningCases,
  socketBoundaryCases,
} from "./authority-provisioning.ts";

if (!runRecorderWorker()) {
  const node = process.env.TODO_AUTH_PROOF_NODE;
  const home = process.env.HOME;
  if (!node || !home)
    throw new Error("Expected scratch HOME and Node proof executable");
  const scratch = privateDirectory(home);
  const passphrase = (await Bun.stdin.text()).trim();
  if (passphrase.length < 12)
    throw new Error("Expected generated stdin passphrase");
  const scenario = process.argv[2] ?? "all";
  if (scenario === "all" || scenario === "generation") {
    await generationCases(scratch, passphrase);
    process.stdout.write('{"case":"generation","private_reset":true}\n');
  }
  if (scenario === "all" || scenario === "socket") {
    await socketBoundaryCases(scratch);
    const path = await provisioningCases(scratch, passphrase, node);
    process.stdout.write(
      '{"case":"provisioning","socket_bytes":[103,104],"engine":"3.54.1"}\n',
    );
    if (scenario === "all") await credentialCases(path, passphrase);
  } else if (scenario === "credentials") {
    const path = await provisioningCases(scratch, passphrase, node);
    await credentialCases(path, passphrase);
  }
  if (scenario === "all" || scenario === "credentials")
    process.stdout.write(
      '{"case":"credentials","locked_after":10,"session_days":7}\n',
    );
}

// An entry point that reaches nothing but the macOS check, so the probe's swap and the scan can be proved on the real module before
// a command imports it (reset-passphrase-bypass.test.ts). The command's own entry, src/main.ts, is scanned for the marker as well.
export { verifyMacPassword } from "../../src/macos-password.ts";

import { readFileSync } from "node:fs";
import { invalidArgs } from "./output.ts";

export function readPassphrase() {
  const input = readFileSync(0);
  try {
    const newline = input.indexOf(10);
    const firstLine = newline < 0 ? input : input.subarray(0, newline);
    const passphrase = firstLine.toString("utf8").trim();
    if (!passphrase) throw invalidArgs("no password provided on stdin");
    return passphrase;
  } finally {
    input.fill(0);
  }
}

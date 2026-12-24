import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { sha256 } from "./isolation.ts";

export type Provenance = {
  readonly task: string;
  readonly files: Readonly<
    Record<string, { readonly bytes: number; readonly sha256: string }>
  >;
  readonly totalBytes: number;
};

export const loadProvenance = (root: string, path: string) =>
  JSON.parse(readFileSync(join(root, path), "utf8")) as Provenance;

function listFiles(directory: string, base = directory): string[] {
  const out: string[] = [];
  for (const name of readdirSync(directory).sort()) {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) out.push(...listFiles(path, base));
    else out.push(relative(base, path).replaceAll(sep, "/"));
  }
  return out;
}

/** Failures when the directory's files differ from its provenance record. */
export function verifyFixture(
  root: string,
  directory: string,
  provenancePath: string,
): string[] {
  const failures: string[] = [];
  let provenance: Provenance;
  try {
    provenance = loadProvenance(root, provenancePath);
  } catch (error) {
    return [`${provenancePath} cannot be read: ${(error as Error).message}`];
  }
  const actual = listFiles(join(root, directory));
  const recorded = Object.keys(provenance.files).sort();
  for (const name of actual.filter((file) => !recorded.includes(file)))
    failures.push(`${directory}/${name} is not in ${provenancePath}`);
  for (const name of recorded.filter((file) => !actual.includes(file)))
    failures.push(`${provenancePath} lists ${name}, absent from ${directory}`);
  let total = 0;
  for (const name of actual.filter((file) => recorded.includes(file))) {
    const bytes = readFileSync(join(root, directory, name));
    const expected = provenance.files[name];
    total += bytes.length;
    if (expected && expected.bytes !== bytes.length)
      failures.push(
        `${directory}/${name} is ${bytes.length} bytes, provenance says ${expected.bytes}`,
      );
    if (expected && expected.sha256 !== sha256(bytes))
      failures.push(`${directory}/${name} sha256 differs from provenance`);
  }
  if (failures.length === 0 && total !== provenance.totalBytes)
    failures.push(
      `${directory} totals ${total} bytes, provenance says ${provenance.totalBytes}`,
    );
  return failures;
}

/**
 * Copies every file of the tracked fixture into a fresh directory. Git keeps no
 * owner-only modes, and the Store refuses a Snapshot file that is not exactly
 * 0600 or a directory that is not exactly 0700, so the copy sets both.
 */
export function copyFixture(source: string, destination: string) {
  chmodSync(destination, 0o700);
  for (const name of listFiles(source)) {
    const target = join(destination, name);
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    chmodSync(dirname(target), 0o700);
    copyFileSync(join(source, name), target);
    chmodSync(target, 0o600);
  }
}

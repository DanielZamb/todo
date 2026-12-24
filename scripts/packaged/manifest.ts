import { readFileSync } from "node:fs";
import { join } from "node:path";

export const MANIFEST_PATH = "scripts/packaged/tests.json";

export type Build =
  | {
      readonly kind: "package-script";
      readonly package: string;
      readonly script: string;
      /** File names the script writes into `<root>/.scratch/bin`. */
      readonly outputs: ReadonlyArray<string>;
      readonly smoke?: true;
    }
  | {
      readonly kind: "compile";
      readonly source: string;
      /** File name inside `<root>/.scratch/bin`. */
      readonly output: string;
    }
  | {
      readonly kind: "engine";
      readonly variant: "stale" | "other-source-id";
      /** File name inside `<root>/.scratch/packaged/engine`. */
      readonly output: string;
    }
  | {
      readonly kind: "fixture";
      /** A tracked directory, copied whole into `<root>/.scratch/packaged`. */
      readonly directory: string;
      readonly provenance: string;
    };

export type EnvSource =
  | {
      readonly build: string;
      readonly output?: string;
      /**
       * Set with `requires` when the binary opens other files by fixed name from
       * its own directory (a compiled fixture loads the Engine sidecar from beside
       * itself). The variable's value is still the build's output path, because
       * `build` wins over `binDir` in `resolveEnvironment`. The names reach the
       * suite and the subset runner through `requires`, exactly as for a variable
       * that is the bin directory itself.
       */
      readonly binDir?: true;
      readonly requires?: ReadonlyArray<string>;
    }
  | {
      readonly binDir: true;
      /** File names the tests open inside the bin directory by fixed name. */
      readonly requires?: ReadonlyArray<string>;
    }
  | { readonly isolation: true }
  | { readonly node: true }
  | { readonly evidence: string }
  | { readonly provenance: string; readonly build: string }
  | { readonly companion: string; readonly field: string }
  | { readonly unset: true };

export type Companion = {
  /** The compiled build the driver starts under the profile and keeps running. */
  readonly build: string;
  readonly env: Readonly<Record<string, string>>;
  /** The first stdout line is a JSON object holding these integer fields. */
  readonly announces: ReadonlyArray<string>;
};

export type FileEntry = {
  readonly id: string;
  /** outer: the whole test process runs under the profile. inner: the test starts sandbox-exec itself. */
  readonly mode: "outer" | "inner";
  readonly companion?: string;
};

/**
 * Tests that run everywhere but on some operating systems. They need no packaged
 * binary, and the ordinary suite runs them where they apply, so the packaged
 * stage, which fails on any skip, leaves them out.
 */
export type HostFiles = {
  /** The only conditions these files may give skipIf or runIf, as written. */
  readonly conditions: ReadonlyArray<string>;
  readonly files: ReadonlyArray<string>;
};

export type Manifest = {
  readonly roots: ReadonlyArray<string>;
  readonly ambient: ReadonlyArray<string>;
  readonly builds: Readonly<Record<string, Build>>;
  readonly companions: Readonly<Record<string, Companion>>;
  readonly env: Readonly<Record<string, EnvSource>>;
  readonly files: Readonly<Record<string, FileEntry>>;
  readonly host: HostFiles;
};

export const loadManifest = (root: string) =>
  JSON.parse(readFileSync(join(root, MANIFEST_PATH), "utf8")) as Manifest;

const has = <K extends string>(source: EnvSource, key: K) => key in source;

export const isIsolation = (source: EnvSource) => has(source, "isolation");
export const isUnset = (source: EnvSource) => has(source, "unset");
export const isNode = (source: EnvSource) => has(source, "node");
export const isBinDir = (source: EnvSource) => has(source, "binDir");

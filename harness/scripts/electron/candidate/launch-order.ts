import assert from "node:assert/strict";

// The candidate host's guarded launch order (the L3's variant B, owner ruling A.5): the host commits an
// inert about:blank first, attaches the debugger, enables Page and obtains a clipboard-guard acknowledgement
// BEFORE the first application navigation, with every debugger command bounded. host-io.mjs
// (loadProtectedWindow) does it inside the host and prints one JSON receipt per step on stdout; this
// function checks the receipts a supervisor read, so a run that skipped or reordered a step is void.
export type Receipt = {
  readonly kind: string;
  readonly [field: string]: unknown;
};

export function readReceipts(stdout: string): Receipt[] {
  return stdout
    .split("\n")
    .filter((line) => line.startsWith("{") && line.endsWith("}"))
    .flatMap((line) => {
      try {
        const value: unknown = JSON.parse(line);
        return typeof value === "object" &&
          value !== null &&
          typeof (value as Receipt).kind === "string"
          ? [value as Receipt]
          : [];
      } catch {
        return [];
      }
    });
}

export function assertGuardedLoad(receipts: readonly Receipt[]) {
  const kinds = receipts.map(({ kind }) => kind);
  const only = (kind: string) => {
    const indexes = kinds.flatMap((value, index) =>
      value === kind ? [index] : [],
    );
    assert.equal(
      indexes.length,
      1,
      `Expected exactly one ${kind} receipt, saw ${indexes.length}`,
    );
    return indexes[0] as number;
  };
  const controls = only("electron-main-controls");
  const acknowledged = only("clipboard-guard-acknowledged");
  const loaded = only("renderer-loaded");
  const blank = receipts.findIndex(
    (receipt) =>
      receipt.kind === "loading" && receipt.event === "did-start-loading",
  );
  assert.ok(blank >= 0, "The inert blank navigation never started");
  assert.ok(
    controls < blank && blank < acknowledged && acknowledged < loaded,
    `The guard must be acknowledged after the blank document starts and before the application loads: ${kinds.join(" > ")}`,
  );
  assert.ok(
    !kinds.includes("process-gone"),
    "A process went away during the launch",
  );
}

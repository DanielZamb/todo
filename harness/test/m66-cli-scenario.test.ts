import { expect, it } from "@effect/vitest";
import { isM66Scenario, m66Scenarios } from "../src/oracle-m66.ts";
import { registeredNormalization } from "../src/oracle-volatility.ts";
import { loadScenario, type ScenarioStep } from "../src/scenario.ts";

const reset = await loadScenario(
  new URL("../scenarios/cli-m66-reset-passphrase.json", import.meta.url),
);
const identity = await loadScenario(
  new URL("../scenarios/cli-m66-candidate-identity.json", import.meta.url),
);

const step = (steps: readonly ScenarioStep[], id: string) => {
  const found = steps.find((each) => each.id === id);
  if (!found) throw new Error(id);
  return found;
};
const expected = (each: ScenarioStep, path: string) =>
  each.expect.find((entry) => entry.path === path && "value" in entry);
const value = (each: ScenarioStep, path: string) => {
  const found = expected(each, path);
  return found && "value" in found ? found.value : undefined;
};

it("registers exactly the two reset-passphrase Scenarios", () => {
  expect(m66Scenarios).toEqual([
    "cli-m66-reset-passphrase",
    "cli-m66-candidate-identity",
  ]);
  expect(isM66Scenario("cli-m66-reset-passphrase")).toBe(true);
  expect(isM66Scenario("cli-m66-candidate-identity")).toBe(true);
  expect(isM66Scenario("cli-m53-quick-add")).toBe(false);
  expect(isM66Scenario(undefined)).toBe(false);
});

it("walks the reset in candidate 15's order, from a bare database to a final login", () => {
  expect(reset.steps.map(({ id }) => id)).toEqual([
    "rp-bare",
    "rp-needs-flag",
    "rp-one-line",
    "rp-init",
    "rp-login",
    "rp-list-before",
    "rp-short",
    "rp-reset-md",
    "rp-list-revoked",
    "rp-login-old",
    "rp-login-new",
    "rp-reset-json",
    "rp-reset-zero-md",
    "rp-login-final",
  ]);
  expect(identity.steps.map(({ id }) => id)).toEqual([
    "id-version",
    "id-init",
    "id-login",
    "id-list",
    "id-login-wrong",
  ]);
});

it("expects candidate 15's words, codes and exit codes", () => {
  const refusal = (id: string, exit: number, code: string, message: string) => {
    const each = step(reset.steps, id);
    expect(value(each, "/exitCode")).toBe(exit);
    expect(value(each, "/output/value/code")).toBe(code);
    expect(value(each, "/output/value/message")).toBe(message);
  };
  refusal("rp-bare", 3, "auth_required", "invalid or expired session");
  refusal("rp-short", 3, "auth_required", "invalid or expired session");
  refusal("rp-list-revoked", 3, "auth_required", "invalid or expired session");
  refusal("rp-login-old", 3, "auth_required", "incorrect owner passphrase");
  refusal(
    "rp-needs-flag",
    2,
    "invalid_args",
    "pass --password-stdin with the macOS account password on the first line and the new owner passphrase on the second",
  );
  refusal(
    "rp-one-line",
    2,
    "invalid_args",
    "both the macOS account password and the new owner passphrase are required",
  );
  const text = (id: string) => {
    const found = value(step(reset.steps, id), "/output") as {
      stdout: { data: string };
    };
    return found.stdout.data;
  };
  expect(text("rp-reset-md")).toBe(
    "owner passphrase reset; 1 Session revoked. Run todo login.\n",
  );
  expect(text("rp-reset-zero-md")).toBe(
    "owner passphrase reset; 0 Sessions revoked. Run todo login.\n",
  );
  const json = step(reset.steps, "rp-reset-json");
  expect(value(json, "/output/value/status")).toBe("passphrase_reset");
  expect(value(json, "/output/value/sessions_revoked")).toBe(1);
});

it("sends the macOS password and the new passphrase as two stdin lines and never expects either back", () => {
  const stdin = (id: string) =>
    (step(reset.steps, id).input as { stdin?: string }).stdin;
  expect(stdin("rp-bare")).toBe(
    "inert mac password\nreset-fixture-passphrase-two\n",
  );
  expect(stdin("rp-short")).toBe("inert mac password\nelevenchar!\n");
  expect(stdin("rp-one-line")).toBe("inert mac password\n");
  expect(stdin("rp-needs-flag")).toBeUndefined();
  expect("elevenchar!".length).toBe(11);
  const outputs = JSON.stringify(reset.steps.map(({ expect: e }) => e));
  expect(outputs).not.toContain("inert mac password");
  expect(outputs).not.toContain("reset-fixture-passphrase");
});

// Candidate 15 writes this notice to stderr on the first call that is not `--version` under a HOME, and never again
// under it (apps/cli/src/main.ts at d9a9ef9a, `.first_run_disclaimer_seen`); the rewrite does the same for a command
// that writes. Each Scenario starts in a bare HOME, so only its first HOME-opening step carries it.
const notice =
  "Notice: This CLI is optimized for agents and strict consistency. Human? run `todo --help-human-flag` for guided onboarding.\n";

it("pins the first-run notice once, on the first step that opens the HOME, and nowhere else", () => {
  const stderrPaths = (each: ScenarioStep) =>
    each.expect
      .map(({ path }) => path)
      .filter((path) => path.startsWith("/output/stderr"));
  for (const [scenario, first] of [
    [reset, "rp-bare"],
    [identity, "id-init"],
  ] as const) {
    expect(value(step(scenario.steps, first), "/output/stderr/data")).toBe(
      notice,
    );
    expect(value(step(scenario.steps, first), "/output/stderr/encoding")).toBe(
      "utf8",
    );
    for (const each of scenario.steps.filter(({ id }) => id !== first))
      expect(stderrPaths(each), each.id).toEqual([]);
  }
  // The identity Scenario's lone `--version` runs before the HOME is opened, so it expects no notice (it compares
  // the whole stderr of that reply as empty).
  expect(identity.steps[0]?.id).toBe("id-version");
  expect(value(step(identity.steps, "id-version"), "/output")).toMatchObject({
    stderr: { encoding: "utf8", data: "" },
  });
});

const instant = "2026-11-22T16:20:00.000Z";

it("normalizes only the CLI's own clock on JSON replies, in both Scenarios", () => {
  for (const scenario of [reset, identity]) {
    for (const entry of scenario.normalize) {
      const each = step(scenario.steps, entry.step);
      const rule = registeredNormalization(each, entry.path, scenario.id);
      expect(rule?.valueType).toBe("RFC 3339 UTC instant");
      expect(rule?.accepts(instant)).toBe(true);
      expect(rule?.accepts("yesterday")).toBe(false);
    }
  }
  // Every JSON step has its generated_at normalized, and only the successful logins their expiry.
  const jsonSteps = reset.steps.filter(
    ({ input }) => (input as { output: string }).output === "json",
  );
  expect(jsonSteps).toHaveLength(12);
  expect(
    jsonSteps.every(({ id }) =>
      reset.normalize.some(
        (entry) =>
          entry.step === id && entry.path === "/output/value/generated_at",
      ),
    ),
  ).toBe(true);
  expect(
    reset.normalize
      .filter(({ path }) => path === "/output/value/expires_at")
      .map(({ step: id }) => id),
  ).toEqual(["rp-login", "rp-login-new", "rp-login-final"]);
});

it("refuses to normalize anything else: bytes replies, a reset's expiry, a rewrite-only key", () => {
  const rule = (id: string, path: string) =>
    registeredNormalization(step(reset.steps, id), path, reset.id);
  expect(rule("rp-reset-md", "/output/value/generated_at")).toBeUndefined();
  expect(rule("rp-reset-json", "/output/value/expires_at")).toBeUndefined();
  expect(rule("rp-login-old", "/output/value/expires_at")).toBeUndefined();
  expect(
    rule("rp-reset-json", "/output/value/operation_position"),
  ).toBeUndefined();
  expect(
    rule("rp-reset-json", "/output/value/sessions_revoked"),
  ).toBeUndefined();
  // A step of another surface is not a CLI receipt.
  expect(
    registeredNormalization(
      { ...step(reset.steps, "rp-reset-json"), surface: "http" } as never,
      "/output/value/generated_at",
      reset.id,
    ),
  ).toBeUndefined();
  // Another Scenario's step is not covered by these rules.
  expect(
    registeredNormalization(
      step(reset.steps, "rp-reset-json"),
      "/output/value/generated_at",
      "cli-m53-quick-add",
    ),
  ).toBeUndefined();
});

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SignIn } from "./access.tsx";
import { ResetPassphraseDialog } from "./reset-passphrase-dialog.tsx";
import {
  clearSecretInputs,
  formatResetConfirmation,
  MAX_ACCOUNT_PASSWORD_BYTES,
  resetErrorSummary,
  submitResetPassphrase,
  validateResetPassphraseForm,
} from "./reset-passphrase-state.ts";

describe("reset passphrase state & validation", () => {
  it("validates account password, passphrase bounds, NUL/newline safety, and confirmation match", () => {
    expect(
      validateResetPassphraseForm({
        accountPassword: "",
        newPassphrase: "valid-passphrase",
        confirmPassphrase: "valid-passphrase",
      }),
    ).toMatchObject({ ok: false, field: "accountPassword" });

    expect(
      validateResetPassphraseForm({
        accountPassword: "bad\npassword",
        newPassphrase: "valid-passphrase",
        confirmPassphrase: "valid-passphrase",
      }),
    ).toMatchObject({ ok: false, field: "accountPassword" });

    expect(
      validateResetPassphraseForm({
        accountPassword: "bad\0password",
        newPassphrase: "valid-passphrase",
        confirmPassphrase: "valid-passphrase",
      }),
    ).toMatchObject({ ok: false, field: "accountPassword" });

    expect(
      validateResetPassphraseForm({
        accountPassword: "a".repeat(MAX_ACCOUNT_PASSWORD_BYTES + 1),
        newPassphrase: "valid-passphrase",
        confirmPassphrase: "valid-passphrase",
      }),
    ).toMatchObject({ ok: false, field: "accountPassword" });

    expect(
      validateResetPassphraseForm({
        accountPassword: "mac-password",
        newPassphrase: "short",
        confirmPassphrase: "short",
      }),
    ).toMatchObject({ ok: false, field: "newPassphrase" });

    expect(
      validateResetPassphraseForm({
        accountPassword: "mac-password",
        newPassphrase: "y".repeat(1025),
        confirmPassphrase: "y".repeat(1025),
      }),
    ).toMatchObject({ ok: false, field: "newPassphrase" });

    expect(
      validateResetPassphraseForm({
        accountPassword: "mac-password",
        newPassphrase: "valid\0phrase12",
        confirmPassphrase: "valid\0phrase12",
      }),
    ).toMatchObject({ ok: false, field: "newPassphrase" });

    expect(
      validateResetPassphraseForm({
        accountPassword: "mac-password",
        newPassphrase: "valid-passphrase",
        confirmPassphrase: "different-passphrase",
      }),
    ).toEqual({
      ok: false,
      field: "confirmPassphrase",
      error: "New passphrase and confirmation do not match.",
    });

    expect(
      validateResetPassphraseForm({
        accountPassword: "mac-password",
        newPassphrase: "twelve-chars",
        confirmPassphrase: "twelve-chars",
      }),
    ).toEqual({
      ok: true,
      input: {
        accountPassword: "mac-password",
        newPassphrase: "twelve-chars",
      },
    });
  });

  it("formats singular, plural, and zero revoked session notices and indeterminate errors", () => {
    expect(formatResetConfirmation(0)).toBe(
      "Owner passphrase reset. Sign in with your new passphrase.",
    );
    expect(formatResetConfirmation(1)).toBe(
      "Owner passphrase reset (1 active session revoked). Sign in with your new passphrase.",
    );
    expect(formatResetConfirmation(4)).toBe(
      "Owner passphrase reset (4 active sessions revoked). Sign in with your new passphrase.",
    );

    expect(
      resetErrorSummary({
        ok: false,
        code: "write_outcome_unknown",
        message: "May have reset.",
      }),
    ).toEqual({ message: "May have reset.", indeterminate: true });

    expect(
      resetErrorSummary({
        ok: false,
        code: "auth_failed",
        message: "Wrong password.",
      }),
    ).toEqual({ message: "Wrong password.", indeterminate: false });
  });

  it("clears inputs before submitting, handles errors, and drops unmounted state updates", async () => {
    const events: string[] = [];
    const onReset = vi.fn(async () => {
      events.push("reset");
      return { ok: true as const, sessionsRevoked: 2 };
    });
    const fakeInputA = { value: "secret-a" } as HTMLInputElement;
    const fakeInputB = { value: "secret-b-long!" } as HTMLInputElement;
    clearSecretInputs(fakeInputA, null, fakeInputB);
    expect(fakeInputA.value).toBe("");
    expect(fakeInputB.value).toBe("");

    const invalid = await submitResetPassphrase({
      readInputs: () => ({
        accountPassword: "mac-password",
        newPassphrase: "new-passphrase-1",
        confirmPassphrase: "mismatch-passphrase",
      }),
      clearInputs: () => events.push("clear"),
      onReset,
      onBusy: () => events.push("busy"),
      onError: (msg) => {
        if (msg) events.push(`error:${msg}`);
      },
      onSuccess: () => events.push("success"),
      isMounted: () => true,
    });
    expect(invalid.outcome).toBe("invalid");
    expect(onReset).not.toHaveBeenCalled();
    expect(events).toEqual([
      "error:New passphrase and confirmation do not match.",
    ]);

    events.length = 0;
    const okOutcome = await submitResetPassphrase({
      readInputs: () => ({
        accountPassword: "mac-password",
        newPassphrase: "new-passphrase-1",
        confirmPassphrase: "new-passphrase-1",
      }),
      clearInputs: () => events.push("clear"),
      onReset,
      onBusy: (b) => events.push(`busy:${b}`),
      onError: (msg) => events.push(`error:${msg ?? "none"}`),
      onSuccess: (count) => events.push(`success:${count}`),
      isMounted: () => true,
    });
    expect(okOutcome).toEqual({ outcome: "ok", sessionsRevoked: 2 });
    expect(events).toEqual([
      "clear",
      "busy:true",
      "error:none",
      "reset",
      "busy:false",
      "success:2",
    ]);

    const onErrorIndeterminate = vi.fn();
    const unknownOutcome = await submitResetPassphrase({
      readInputs: () => ({
        accountPassword: "mac-password",
        newPassphrase: "new-passphrase-1",
        confirmPassphrase: "new-passphrase-1",
      }),
      clearInputs: vi.fn(),
      onReset: async () => ({
        ok: false,
        code: "write_outcome_unknown",
        message: "Server dropped connection.",
      }),
      onBusy: vi.fn(),
      onError: onErrorIndeterminate,
      onSuccess: vi.fn(),
      isMounted: () => true,
    });
    expect(unknownOutcome).toEqual({
      outcome: "error",
      code: "write_outcome_unknown",
      indeterminate: true,
    });
    expect(onErrorIndeterminate).toHaveBeenLastCalledWith(
      "Server dropped connection.",
      true,
    );

    const lateBusy = vi.fn();
    const lateError = vi.fn();
    const lateSuccess = vi.fn();
    const unmountedOutcome = await submitResetPassphrase({
      readInputs: () => ({
        accountPassword: "mac-password",
        newPassphrase: "new-passphrase-1",
        confirmPassphrase: "new-passphrase-1",
      }),
      clearInputs: vi.fn(),
      onReset: async () => ({ ok: true, sessionsRevoked: 1 }),
      onBusy: (b) => {
        if (!b) lateBusy(b);
      },
      onError: (m, i) => {
        if (m !== undefined || i) lateError(m, i);
      },
      onSuccess: lateSuccess,
      isMounted: () => false,
    });
    expect(unmountedOutcome).toEqual({ outcome: "unmounted" });
    expect(lateBusy).not.toHaveBeenCalled();
    expect(lateError).not.toHaveBeenCalled();
    expect(lateSuccess).not.toHaveBeenCalled();
  });
});

describe("SignIn & ResetPassphraseDialog SSR and ARIA", () => {
  it("gates Reset passphrase button on SignIn and renders confirmation status cleanly", () => {
    const withoutReset = renderToStaticMarkup(
      <SignIn busy={undefined} error={undefined} submit={vi.fn()} />,
    );
    expect(withoutReset).not.toContain('data-testid="reset-passphrase-open"');

    const withReset = renderToStaticMarkup(
      <SignIn
        busy={undefined}
        error={undefined}
        submit={vi.fn()}
        onResetPassphrase={async () => ({ ok: true, sessionsRevoked: 1 })}
      />,
    );
    expect(withReset).toContain('data-testid="reset-passphrase-open"');
    expect(withReset).not.toContain('data-testid="reset-passphrase-dialog"');

    const withNotice = renderToStaticMarkup(
      <SignIn
        busy={undefined}
        error="Wrong passphrase"
        submit={vi.fn()}
        onResetPassphrase={async () => ({ ok: true, sessionsRevoked: 2 })}
        initialResetState={{
          notice:
            "Owner passphrase reset (2 active sessions revoked). Sign in with your new passphrase.",
        }}
      />,
    );
    expect(withNotice).toContain('data-testid="reset-passphrase-status"');
    expect(withNotice).toContain('role="status"');
    expect(withNotice).toContain("2 active sessions revoked");
    expect(withNotice).not.toContain("Wrong passphrase");
  });

  it("renders ResetPassphraseDialog ARIA labels, secret attributes, busy locking, and indeterminate alert", () => {
    const html = renderToStaticMarkup(
      <ResetPassphraseDialog
        open
        onClose={vi.fn()}
        onReset={async () => ({ ok: true, sessionsRevoked: 0 })}
        onSuccess={vi.fn()}
      />,
    );
    expect(html).toContain('data-testid="reset-passphrase-dialog"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain("Reset Owner passphrase");
    expect(html).toContain("macOS login password");
    expect(html).toContain("New Owner passphrase");
    expect(html).toContain("Confirm new passphrase");
    expect(html).toContain('aria-label="Reveal passwords"');
    expect(html.match(/\bdata-agent-secret\b/g)?.length).toBe(3);

    const indeterminateHtml = renderToStaticMarkup(
      <ResetPassphraseDialog
        open
        onClose={vi.fn()}
        onReset={async () => ({ ok: true, sessionsRevoked: 0 })}
        onSuccess={vi.fn()}
        initial={{
          busy: true,
          error: "The server may have reset the passphrase.",
          indeterminate: true,
        }}
      />,
    );
    expect(indeterminateHtml).toContain('data-testid="reset-passphrase-error"');
    expect(indeterminateHtml).toContain('role="alert"');
    expect(indeterminateHtml).toContain('data-indeterminate="true"');
    expect(indeterminateHtml).toContain("Resetting…");
    expect(indeterminateHtml).toMatch(
      /data-testid="reset-passphrase-submit"[^>]*disabled|disabled[^>]*data-testid="reset-passphrase-submit"/,
    );
    expect(indeterminateHtml).toMatch(
      /data-testid="reset-passphrase-cancel"[^>]*disabled|disabled[^>]*data-testid="reset-passphrase-cancel"/,
    );
  });
});

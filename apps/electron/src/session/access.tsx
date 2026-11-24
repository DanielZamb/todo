import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import {
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { CredentialProgress, SignInMethod } from "./session.ts";
import {
  MAX_PASS_HINT,
  MAX_PROFILE_NAME,
  validateProfileName,
  validateSetupPassphrase,
} from "./setup-validation.ts";
import "./access.css";

export function AccessPane({
  title,
  children,
  focusHeading = true,
}: {
  title: string;
  children: ReactNode;
  focusHeading?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (focusHeading) heading.current?.focus();
  }, [focusHeading]);
  return (
    <main className="access-page" aria-labelledby="access-title">
      <section className="access-panel">
        <h1 id="access-title" tabIndex={-1} ref={heading}>
          {title}
        </h1>
        {children}
      </section>
    </main>
  );
}

export type SetupOwnerResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string };

export function SignIn({
  busy,
  error,
  submit,
  onInitializeOwner,
}: {
  busy?: CredentialProgress;
  error?: string;
  submit: (
    method: SignInMethod,
    value: string,
    event: Event | undefined,
  ) => void;
  onInitializeOwner?: (
    input: { readonly profile: string; readonly passphrase: string },
    event: Event | undefined,
  ) => Promise<SetupOwnerResult>;
}) {
  const [method, setMethod] = useState<SignInMethod>("passphrase");
  const [setupMode, setSetupMode] = useState(false);
  const [setupProfile, setSetupProfile] = useState("Default");
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupError, setSetupError] = useState<string>();
  const [revealed, setRevealed] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const setupPassphraseField = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  const inputEvent = useRef<Event>(undefined);
  const revealId = useId();
  const label = method === "token" ? "Access Token" : "Passphrase";
  const visibleError = setupMode ? setupError : error;
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    if (!busy && !setupMode) field.current?.focus();
  }, [busy, setupMode]);

  async function handleSetupSubmit(event: Event | undefined) {
    if (!onInitializeOwner || setupBusy) return;
    const passInput = setupPassphraseField.current;
    const rawPass = passInput?.value ?? "";
    const profileCheck = validateProfileName(setupProfile);
    if (!profileCheck.ok) {
      setSetupError(profileCheck.error);
      return;
    }
    const passCheck = validateSetupPassphrase(rawPass);
    if (!passCheck.ok) {
      setSetupError(passCheck.error);
      return;
    }
    if (passInput) passInput.value = "";
    setRevealed(false);
    setSetupBusy(true);
    setSetupError(undefined);
    const result = await onInitializeOwner(
      { profile: profileCheck.name, passphrase: passCheck.passphrase },
      event,
    );
    if (!mountedRef.current) return;
    setSetupBusy(false);
    if (!result.ok) {
      setSetupError(result.message);
      return;
    }
    setSetupMode(false);
  }

  return (
    <AccessPane
      title={
        setupMode
          ? "Set up Owner & Profile"
          : busy === "Signing out…"
            ? "Sign out of Todo"
            : "Sign in to Todo"
      }
      focusHeading={false}
    >
      {visibleError && (
        <p role="alert" className="access-error">
          {visibleError}
        </p>
      )}
      {busy ? (
        <p role="status">{busy}</p>
      ) : setupMode && onInitializeOwner ? (
        <form
          className="access-form"
          data-testid="owner-setup-form"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSetupSubmit(inputEvent.current);
            inputEvent.current = undefined;
          }}
        >
          <Field>
            <FieldLabel>Initial Profile name</FieldLabel>
            <Input
              data-testid="owner-setup-profile"
              maxLength={MAX_PROFILE_NAME}
              value={setupProfile}
              disabled={setupBusy}
              onChange={(event) => {
                setSetupProfile(event.target.value);
                setSetupError(undefined);
              }}
            />
          </Field>
          <Field>
            <FieldLabel>Owner passphrase ({MAX_PASS_HINT})</FieldLabel>
            <Input
              ref={setupPassphraseField}
              data-testid="owner-setup-passphrase"
              type={revealed ? "text" : "password"}
              autoComplete="new-password"
              required
              disabled={setupBusy}
              spellCheck={false}
              data-agent-secret
            />
          </Field>
          <label className="access-reveal" htmlFor={revealId}>
            <Switch
              id={revealId}
              aria-label="Reveal Passphrase"
              checked={revealed}
              onCheckedChange={setRevealed}
            >
              <SwitchThumb />
            </Switch>
            Reveal Passphrase
          </label>
          <Button
            type="submit"
            className="access-primary"
            data-variant="solid"
            data-testid="owner-setup-submit"
            disabled={setupBusy}
            onClick={(event) => {
              inputEvent.current = event.nativeEvent;
            }}
          >
            {setupBusy ? "Setting up…" : "Create Owner & sign in"}
          </Button>
          <Button
            type="button"
            className="access-method"
            data-variant="ghost"
            disabled={setupBusy}
            onClick={() => {
              setRevealed(false);
              setSetupError(undefined);
              setSetupMode(false);
            }}
          >
            Back to Sign in
          </Button>
        </form>
      ) : (
        <form
          className="access-form"
          onSubmit={(event) => {
            event.preventDefault();
            const input = field.current;
            if (!input?.value) return;
            const value = input.value;
            input.value = "";
            setRevealed(false);
            submit(method, value, inputEvent.current);
            inputEvent.current = undefined;
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") inputEvent.current = event.nativeEvent;
          }}
        >
          <Field>
            <FieldLabel>{label}</FieldLabel>
            <Input
              key={method}
              ref={field}
              type={revealed ? "text" : "password"}
              autoComplete={
                method === "passphrase" ? "current-password" : "off"
              }
              required
              spellCheck={false}
              data-agent-secret
            />
          </Field>
          <label className="access-reveal" htmlFor={revealId}>
            <Switch
              id={revealId}
              aria-label={`Reveal ${label}`}
              checked={revealed}
              onCheckedChange={setRevealed}
            >
              <SwitchThumb />
            </Switch>
            Reveal {label}
          </label>
          <Button
            type="submit"
            className="access-primary"
            data-variant="solid"
            onClick={(event) => {
              inputEvent.current = event.nativeEvent;
            }}
          >
            Sign in
          </Button>
          <Button
            type="button"
            className="access-method"
            data-variant="ghost"
            onClick={() => {
              setRevealed(false);
              setMethod(method === "passphrase" ? "token" : "passphrase");
            }}
          >
            {method === "passphrase"
              ? "Use an Access Token"
              : "Use a passphrase"}
          </Button>
          {onInitializeOwner && (
            <Button
              type="button"
              className="access-method"
              data-variant="ghost"
              data-testid="owner-setup-open"
              onClick={() => {
                setRevealed(false);
                setSetupError(undefined);
                setSetupMode(true);
              }}
            >
              First run? Set up Owner &amp; Profile
            </Button>
          )}
        </form>
      )}
    </AccessPane>
  );
}

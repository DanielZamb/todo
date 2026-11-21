import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import {
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { CredentialProgress, SignInMethod } from "./session.ts";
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

export function SignIn({
  busy,
  error,
  submit,
}: {
  busy?: CredentialProgress;
  error?: string;
  submit: (
    method: SignInMethod,
    value: string,
    event: Event | undefined,
  ) => void;
}) {
  const [method, setMethod] = useState<SignInMethod>("passphrase");
  const [revealed, setRevealed] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const inputEvent = useRef<Event>(undefined);
  const revealId = useId();
  const label = method === "token" ? "Access Token" : "Passphrase";
  useLayoutEffect(() => {
    if (!busy) field.current?.focus();
  }, [busy]);

  return (
    <AccessPane
      title={busy === "Signing out…" ? "Sign out of Todo" : "Sign in to Todo"}
      focusHeading={false}
    >
      {error && (
        <p role="alert" className="access-error">
          {error}
        </p>
      )}
      {busy ? (
        <p role="status">{busy}</p>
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
        </form>
      )}
    </AccessPane>
  );
}

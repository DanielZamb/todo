import { Button } from "@ui-sdk/react/button";
import { Field } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import type { Ref } from "react";
import {
  notAvailableYet,
  type ServerAction,
  type ServerControl,
  type ServerSettingsView,
} from "./server-settings-state.ts";
import "./server-settings.css";

// The "Managed local server" section of the Settings page (P2 36eba94c): the rows, the fields while nothing is installed, the
// controls, and the uninstall confirmation. It draws a `ServerSettingsView` and sends each press up; it keeps no state of its own.
export function ServerSettings({
  sectionRef,
  view,
  database,
  port,
  onDatabase,
  onPort,
  onAction,
  onConfirm,
  onCancel,
}: {
  sectionRef?: Ref<HTMLElement>;
  view: ServerSettingsView;
  database: string;
  port: string;
  onDatabase: (value: string) => void;
  onPort: (value: string) => void;
  onAction: (action: ServerAction, event: Event) => void;
  onConfirm: (event: Event) => void;
  onCancel: (event: Event) => void;
}) {
  const press = (item: ServerControl) =>
    item.state === "unavailable" ? (
      <Button
        key={item.id}
        type="button"
        data-variant={item.id === "install" ? "solid" : "outline"}
        data-testid={`server-${item.id}`}
        aria-disabled="true"
        title={notAvailableYet}
        onClick={(event) => event.preventDefault()}
      >
        {item.label}
      </Button>
    ) : (
      <Button
        key={item.id}
        type="button"
        data-variant={item.id === "install" ? "solid" : "outline"}
        data-testid={`server-${item.id}`}
        disabled={item.state === "disabled"}
        title={item.title}
        onClick={(event) => onAction(item.id, event.nativeEvent)}
      >
        {item.label}
      </Button>
    );
  return (
    <section
      ref={sectionRef}
      className="server-settings"
      aria-labelledby="server-title"
    >
      <h2 id="server-title">Managed local server</h2>
      {view.note !== null && (
        <p className="server-note" role="status">
          {view.note}
        </p>
      )}
      {view.rows.length > 0 && (
        <dl className="server-rows">
          {view.rows.map(([label, value]) => (
            <div key={label} className="server-row">
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {view.form !== null && (
        <div className="server-form">
          <Field>
            <Input
              aria-label="Absolute database path"
              placeholder="Absolute database path"
              value={database}
              onChange={(event) => onDatabase(event.target.value)}
            />
          </Field>
          <Field>
            <Input
              aria-label="Loopback port"
              placeholder="Loopback port"
              inputMode="numeric"
              value={port}
              onChange={(event) => onPort(event.target.value)}
            />
          </Field>
          <p className="server-hint">{view.form.note}</p>
        </div>
      )}
      {view.error !== null && (
        <p className="server-error" role="alert">
          {view.error}
        </p>
      )}
      {view.progress !== null && (
        <p className="server-progress" role="status">
          {view.progress}
        </p>
      )}
      <div className="server-actions">{view.controls.map(press)}</div>
      {view.confirm !== null && (
        <fieldset className="server-confirm">
          <legend className="sr-only">Confirm uninstall</legend>
          <p>{view.confirm.question}</p>
          <Button
            type="button"
            data-variant="solid"
            data-testid="server-confirm"
            onClick={(event) => onConfirm(event.nativeEvent)}
          >
            {view.confirm.confirm}
          </Button>
          <Button
            type="button"
            data-variant="outline"
            data-testid="server-cancel"
            onClick={(event) => onCancel(event.nativeEvent)}
          >
            Cancel
          </Button>
        </fieldset>
      )}
      <p className="server-footnote">{view.footnote}</p>
    </section>
  );
}

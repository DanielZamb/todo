import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { useId, useLayoutEffect, useRef, useState } from "react";
import {
  commitLayout,
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "./interaction.ts";
import "./hidden-value.css";

// The reveal state of a hidden value and the Interaction its switch records (I08), ended when the
// revealed value has rendered. A view that shows the value in several places shares one state.
export function useReveal(profiler?: ShellProfiler) {
  const [revealed, setRevealed] = useState(false);
  const surface = useRef<HTMLDivElement>(null);
  const observation = useRef<ShellInteraction | undefined>(undefined);
  useLayoutEffect(() => {
    if (!observation.current) return;
    surface.current?.getBoundingClientRect();
    commitLayout(observation.current);
    observation.current = undefined;
  });
  return {
    revealed,
    surface,
    toggle: (next: boolean, event: Event | undefined) => {
      observation.current = profiler?.startInteraction(
        { inventory_id: "I08", subtype: "toggleMetadata" },
        { input_kind: inputKind(event) },
      );
      setRevealed(next);
    },
  };
}

export function RevealSwitch({
  label,
  showLabel = true,
  revealed,
  onToggle,
}: {
  label: string;
  showLabel?: boolean;
  revealed: boolean;
  onToggle: (next: boolean, event: Event | undefined) => void;
}) {
  const control = useId();
  return (
    <label className="flex items-center gap-2" htmlFor={control}>
      {showLabel && label}
      <Switch
        id={control}
        aria-label={`Reveal ${label}`}
        checked={revealed}
        onCheckedChange={(next, details) => onToggle(next, details.event)}
      >
        <SwitchThumb />
      </Switch>
    </label>
  );
}

export function HiddenValue({
  label,
  value,
  profiler,
  showLabel = true,
}: {
  label: string;
  value: string;
  profiler?: ShellProfiler;
  showLabel?: boolean;
}) {
  return (
    <RevealValue
      key={JSON.stringify([label, value])}
      label={label}
      value={value}
      profiler={profiler}
      showLabel={showLabel}
    />
  );
}

function RevealValue({
  label,
  value,
  profiler,
  showLabel,
}: Parameters<typeof HiddenValue>[0]) {
  const { revealed, surface, toggle } = useReveal(profiler);
  return (
    <div className="hidden-value" ref={surface}>
      <RevealSwitch
        label={label}
        showLabel={showLabel}
        revealed={revealed}
        onToggle={toggle}
      />
      {revealed && <span className="break-all">{value}</span>}
    </div>
  );
}

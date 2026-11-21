import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { useId, useLayoutEffect, useRef, useState } from "react";
import {
  commitLayout,
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "./interaction.ts";
import "./hidden-value.css";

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
  const [revealed, setRevealed] = useState(false);
  const control = useId();
  const surface = useRef<HTMLDivElement>(null);
  const observation = useRef<ShellInteraction | undefined>(undefined);
  useLayoutEffect(() => {
    if (!observation.current) return;
    surface.current?.getBoundingClientRect();
    commitLayout(observation.current);
    observation.current = undefined;
  });
  return (
    <div className="hidden-value" ref={surface}>
      <label className="flex items-center gap-2" htmlFor={control}>
        {showLabel && label}
        <Switch
          id={control}
          aria-label={`Reveal ${label}`}
          checked={revealed}
          onCheckedChange={(next, details) => {
            observation.current = profiler?.startInteraction(
              { inventory_id: "I08", subtype: "toggleMetadata" },
              { input_kind: inputKind(details.event) },
            );
            setRevealed(next);
          }}
        >
          <SwitchThumb />
        </Switch>
      </label>
      {revealed && <span className="break-all">{value}</span>}
    </div>
  );
}

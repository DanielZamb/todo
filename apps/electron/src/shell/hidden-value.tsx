import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { useId, useState } from "react";
import "./hidden-value.css";

export function HiddenValue({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <RevealValue
      key={JSON.stringify([label, value])}
      label={label}
      value={value}
    />
  );
}

function RevealValue({ label, value }: { label: string; value: string }) {
  const [revealed, setRevealed] = useState(false);
  const control = useId();
  return (
    <div className="hidden-value">
      <label className="flex items-center gap-2" htmlFor={control}>
        {label}
        <Switch
          id={control}
          aria-label={`Reveal ${label}`}
          checked={revealed}
          onCheckedChange={setRevealed}
        >
          <SwitchThumb />
        </Switch>
      </label>
      {revealed && <span className="break-all">{value}</span>}
    </div>
  );
}

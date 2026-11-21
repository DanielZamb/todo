import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { Icon } from "./icons.tsx";
import "./appearance.css";

export type Appearance = "light" | "dark";

export function AppearanceSettings({
  appearance,
  onChange,
}: {
  appearance: Appearance;
  onChange: (appearance: Appearance, event: Event | undefined) => void;
}) {
  return (
    <section
      className="appearance-settings flex items-center justify-between gap-4"
      aria-labelledby="appearance-title"
    >
      <h2 id="appearance-title">Appearance</h2>
      <RadioGroup
        className="appearance-options"
        aria-labelledby="appearance-title"
        value={appearance}
        onValueChange={(value, details) => {
          if (value === "light" || value === "dark")
            onChange(value, details.event);
        }}
      >
        <Radio
          className="appearance-option"
          value="light"
          aria-label="Light appearance"
        >
          <Icon name="today" />
          Light
        </Radio>
        <Radio
          className="appearance-option"
          value="dark"
          aria-label="Dark appearance"
        >
          <Icon name="moon" />
          Dark
        </Radio>
      </RadioGroup>
    </section>
  );
}

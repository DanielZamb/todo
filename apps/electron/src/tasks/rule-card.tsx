import { ruleSide } from "./rule-diff.ts";

// One side of a Series rule in the Conflict resolution view: the dialog's own glyph with the days this side has that the
// other lacks marked, the days named, and the RFC 5545 text in mono with each differing entry marked.
export function RuleCard({ value, other }: { value: string; other: string }) {
  const side = ruleSide(value, other);
  return (
    <span className="rule-card">
      <span
        className="preset-glyph"
        data-preset={side.preset.key}
        aria-hidden="true"
      >
        {side.slots.map(({ on, marked }, slot) => {
          const state = {
            "data-on": on || undefined,
            "data-diff": marked || undefined,
          };
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed calendar slots
          return <i key={slot} {...state} />;
        })}
      </span>
      <span className="rule-words">
        {side.preset.marked ? (
          <mark>{side.preset.name}</mark>
        ) : (
          side.preset.name
        )}
        {side.days.map(({ name, marked }) => (
          <span key={name}> {marked ? <mark>{name}</mark> : name}</span>
        ))}
      </span>
      <code className="rule-text">
        {side.tokens.map(({ text, marked }, index) =>
          marked ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed split of one string
            <mark key={index}>{text}</mark>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed split of one string
            <span key={index}>{text}</span>
          ),
        )}
      </code>
    </span>
  );
}

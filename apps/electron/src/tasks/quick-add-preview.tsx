import type { QuickAddDraft } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import { QUICK_ADD_PRIORITIES, quickAddChips } from "./quick-add-state.ts";

export function QuickAddPreview({
  draft,
  disabled = false,
  inline = false,
  onRemove,
  onAdjust,
}: {
  draft: QuickAddDraft;
  disabled?: boolean;
  inline?: boolean;
  onRemove?: (chipId: string, event: Event) => void;
  onAdjust?: (priority: QuickAddDraft["priority"], event: Event) => void;
}) {
  const chips = quickAddChips(draft);
  if (inline && chips.length === 0 && !onAdjust) return null;
  return (
    <section
      className={inline ? "quick-add-preview-inline" : "quick-add-preview"}
      aria-label="Parsed task preview"
    >
      <p className={inline ? "sr-only" : "quick-add-preview-title"}>
        {draft.title}
      </p>
      {chips.length > 0 && (
        <ul className="quick-add-chips">
          {chips.map((chip) => (
            <li key={chip.id} className="quick-add-chip" data-kind={chip.kind}>
              <span>
                {chip.label}: {chip.value}
              </span>
              {onRemove && (
                <Button
                  type="button"
                  className="quick-add-chip-remove"
                  aria-label={`Remove ${chip.label} ${chip.value}`}
                  disabled={disabled}
                  onClick={(event) => onRemove(chip.id, event.nativeEvent)}
                >
                  ×
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {onAdjust && (
        <fieldset className="quick-add-adjust" aria-label="Adjust priority">
          {QUICK_ADD_PRIORITIES.map((level) => (
            <Button
              key={level}
              type="button"
              className="quick-add-adjust-button"
              aria-pressed={draft.priority === level}
              disabled={disabled}
              onClick={(event) =>
                onAdjust(level as QuickAddDraft["priority"], event.nativeEvent)
              }
            >
              {level}
            </Button>
          ))}
        </fieldset>
      )}
    </section>
  );
}

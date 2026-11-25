import { Button } from "@ui-sdk/react/button";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Icon } from "../shell/icons.tsx";
import { quickAddSpans } from "./quick-add-spans.ts";
import {
  caretWord,
  QUICK_ADD_HINTS,
  quickAddTokenName,
  suggestionsFor,
} from "./quick-add-state.ts";

export function QuickAddLine({
  id,
  value,
  placeholder = "Write a task. Add a date, p1, #tag or @project",
  disabled,
  readOnly = false,
  inputRef,
  ignored,
  tags,
  projects,
  onChange,
  onKeyDown,
  submitDisabled,
  understood,
  lineAction,
  destination,
  onAddAndEdit,
  onSubmitClick,
}: {
  readonly id: string;
  readonly value: string;
  readonly placeholder?: string;
  readonly disabled: boolean;
  readonly readOnly?: boolean;
  readonly inputRef?: RefObject<HTMLInputElement | null>;
  readonly ignored: readonly string[];
  readonly tags: readonly string[];
  readonly projects: readonly string[];
  readonly onChange: (value: string, event?: Event) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  readonly submitDisabled: boolean;
  readonly understood?: ReactNode;
  readonly lineAction?: ReactNode;
  readonly destination?: ReactNode;
  readonly onAddAndEdit?: (event: Event) => void;
  readonly onSubmitClick?: (event: Event) => void;
}) {
  const ownInput = useRef<HTMLInputElement>(null);
  const input = inputRef ?? ownInput;
  const backdrop = useRef<HTMLDivElement>(null);
  const [caret, setCaret] = useState(value.length);
  const spans = quickAddSpans(value);
  const { word, start } = caretWord(value, Math.min(caret, value.length));
  const suggestions =
    disabled || readOnly ? [] : suggestionsFor(word, tags, projects);
  const used = new Set(
    spans.map((span) => (span.kind === "scheduled" ? "due" : span.kind)),
  );

  useLayoutEffect(() => {
    if (backdrop.current && input.current)
      backdrop.current.scrollLeft = input.current.scrollLeft;
  });

  const replaceWord = (replacement: string) => {
    const next = `${value.slice(0, start)}${replacement} ${value
      .slice(start + word.length)
      .replace(/^\s+/, "")}`;
    onChange(next);
    const position = start + replacement.length + 1;
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(position, position);
      setCaret(position);
    });
  };

  const appendHint = (insert: string) => {
    const next = `${value.replace(/\s*$/, "")}${value.trim() ? " " : ""}${insert}`;
    onChange(next);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(next.length, next.length);
      setCaret(next.length);
    });
  };

  const marks: ReactNode[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) marks.push(value.slice(cursor, span.start));
    const text = value.slice(span.start, span.end);
    const key =
      span.kind === "tag"
        ? `tag:${quickAddTokenName(text).toLowerCase()}`
        : span.kind;
    marks.push(
      span.kind === "title" ? (
        text
      ) : (
        <mark
          key={span.start}
          data-kind={span.kind}
          data-ignored={ignored.includes(key) || undefined}
        >
          {text}
        </mark>
      ),
    );
    cursor = span.end;
  }
  if (cursor < value.length) marks.push(value.slice(cursor));

  return (
    <>
      <div className="quick-line">
        <span className="quick-line-icon" aria-hidden="true">
          <Icon name="add" />
        </span>
        <div className="quick-field">
          <div className="quick-backdrop" ref={backdrop} aria-hidden="true">
            {marks}
            {"\u200b"}
          </div>
          <input
            id={id}
            ref={input}
            className="quick-input"
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder={placeholder}
            value={value}
            disabled={disabled}
            readOnly={readOnly}
            aria-describedby="quick-discover"
            onChange={(event) => {
              setCaret(
                event.target.selectionStart ?? event.target.value.length,
              );
              onChange(event.target.value, event.nativeEvent);
            }}
            onSelect={(event) =>
              setCaret(event.currentTarget.selectionStart ?? value.length)
            }
            onScroll={(event) => {
              if (backdrop.current)
                backdrop.current.scrollLeft = event.currentTarget.scrollLeft;
            }}
            onKeyDown={(event) => {
              const first = suggestions[0];
              if (event.key === "Tab" && !event.shiftKey && first) {
                event.preventDefault();
                replaceWord(first);
                return;
              }
              onKeyDown(event);
            }}
          />
        </div>
        {lineAction}
      </div>
      {understood}
      <div className="quick-discover" id="quick-discover">
        {suggestions.length > 0 ? (
          <>
            <span className="quick-discover-label">
              <kbd>Tab</kbd> to complete
            </span>
            {suggestions.map((suggestion) => (
              <button
                type="button"
                key={suggestion}
                className="quick-suggestion"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => replaceWord(suggestion)}
              >
                {suggestion}
              </button>
            ))}
          </>
        ) : QUICK_ADD_HINTS.some((hint) => !used.has(hint.kind)) ? (
          <>
            <span className="quick-discover-label">
              {value.trim() ? "Add" : "That's all you need. Optional:"}
            </span>
            {QUICK_ADD_HINTS.filter((hint) => !used.has(hint.kind)).map(
              ({ kind, icon, label, insert }) => (
                <button
                  type="button"
                  key={kind}
                  className="quick-hint-chip"
                  data-kind={kind}
                  disabled={disabled || readOnly}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => appendHint(insert)}
                >
                  <Icon name={icon} />
                  {label}
                </button>
              ),
            )}
          </>
        ) : null}
      </div>
      <div className="quick-foot">
        <span className="quick-destination">{destination}</span>
        {onAddAndEdit && (
          <Button
            type="button"
            className="shell-control quick-add-edit"
            disabled={submitDisabled}
            onClick={(event) => onAddAndEdit(event.nativeEvent)}
          >
            Add and edit
            <span className="quick-keys" aria-hidden="true">
              <kbd>⌘</kbd>
              <kbd>↵</kbd>
            </span>
          </Button>
        )}
        <Button
          type="submit"
          data-variant="solid"
          disabled={submitDisabled}
          onClick={
            onSubmitClick
              ? (event) => {
                  event.preventDefault();
                  onSubmitClick(event.nativeEvent);
                }
              : undefined
          }
        >
          Add task
          <span className="quick-keys" aria-hidden="true">
            <kbd>↵</kbd>
          </span>
        </Button>
      </div>
    </>
  );
}

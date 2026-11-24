import { Button } from "@ui-sdk/react/button";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import {
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { RevealSwitch, useReveal } from "../shell/hidden-value.tsx";
import { Icon } from "../shell/icons.tsx";
import {
  commitLayout,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import { newerNotice } from "./conflict-guard.ts";
import { conflictInteraction } from "./conflict-interactions.ts";
import {
  allChosen,
  type Choice,
  type Choices,
  chooseAll,
  type MergeKey,
  wordDiff,
} from "./conflict-merge.ts";
import {
  type ConflictRow,
  chooseHeading,
  footerText,
  overlapping,
  progressText,
  type ResultRow,
  sourceText,
  statusText,
} from "./conflict-view-model.ts";
import { RuleCard } from "./rule-card.tsx";
import { ruleWords } from "./series-dialog-state.ts";
import { taskInteraction } from "./task-write.ts";
import "./conflict-view.css";

// The words of one side with the part that differs from the other marked, on both sides alike.
function Marked({ value, other }: { value: string; other: string }) {
  const { before, changed, after } = wordDiff(value, other);
  return (
    <>
      {before}
      {changed && <mark>{changed}</mark>}
      {after}
    </>
  );
}

// What stands in for a description until its switch is on: the text is a hidden value here as it is
// everywhere else, in the cards, in "Was" and in the result alike.
const hidden = "Hidden";

const marks = (key: MergeKey) => key === "title" || key === "description";

// A rule is kept as its RFC 5545 text and worded for the lines that say it (Was, the result); a card draws it.
const ruleLabel = (text: string) =>
  text === "No rule" ? text : ruleWords(text);

const sides: readonly { choice: Choice; name: string }[] = [
  { choice: "mine", name: "Your change" },
  { choice: "latest", name: "Latest accepted" },
];

type Reveal = ReturnType<typeof useReveal>;

function Cards({
  row,
  choice,
  locked,
  onChoose,
  reveal,
}: {
  row: ConflictRow;
  choice: Choice | undefined;
  locked: boolean;
  onChoose: (choice: Choice, event?: Event) => void;
  reveal: Reveal;
}) {
  const group = useId();
  const masked = row.key === "description" && !reveal.revealed;
  return (
    <fieldset className="resolution-field" data-field={row.key}>
      <legend id={`${group}-legend`}>{row.label}</legend>
      {row.key === "description" && (
        <div className="resolution-reveal">
          <RevealSwitch
            label="description"
            revealed={reveal.revealed}
            onToggle={reveal.toggle}
          />
        </div>
      )}
      <p className="resolution-before">
        Was{" "}
        <span>
          {masked
            ? hidden
            : row.key === "rule"
              ? ruleLabel(row.before)
              : row.before}
        </span>
      </p>
      <RadioGroup
        className="resolution-options"
        aria-labelledby={`${group}-legend`}
        value={choice ?? ""}
        disabled={locked}
        onValueChange={(value, details) => {
          if (value === "mine" || value === "latest")
            onChoose(value, details.event);
        }}
      >
        {sides.map(({ choice: side, name }) => {
          const value = side === "mine" ? row.mine : row.latest;
          const other = side === "mine" ? row.latest : row.mine;
          const words = masked ? (
            hidden
          ) : row.key === "rule" ? (
            value === "No rule" ? (
              value
            ) : (
              <RuleCard
                value={value}
                other={other === "No rule" ? "" : other}
              />
            )
          ) : marks(row.key) ? (
            <Marked value={value} other={other} />
          ) : (
            value
          );
          return (
            <Radio
              key={side}
              className="resolution-option"
              data-choice={side}
              value={side}
              aria-label={name}
              aria-describedby={`${group}-${side}`}
            >
              <span className="resolution-source">
                <Icon name={side === "mine" ? "user" : "users"} />
                <small>{name}</small>
                <span className="resolution-check" aria-hidden="true">
                  <Icon name="check" />
                </span>
              </span>
              <span className="resolution-value" id={`${group}-${side}`}>
                {words}
              </span>
            </Radio>
          );
        })}
      </RadioGroup>
    </fieldset>
  );
}

// The Conflict resolution view (candidate 16's conflict-view.tsx, on ui-sdk): the fork from the
// Version the person started on, then what changed, a choice for every overlap, and the result.
// A refused action with no draft to merge (a transition, Skip, Move, Copy) has no choices and only
// retries at the latest Version. The host owns the data, the writes and where the view sits.
export function ConflictView({
  mode,
  host,
  compact,
  baseVersion,
  latestVersion,
  rows,
  result,
  choices,
  onChoose,
  pending,
  readOnly,
  error,
  hold,
  newer,
  refreshed,
  headingRef,
  onBack,
  onSave,
  backLabel = "Back to the Task",
  profiler,
}: {
  mode: "edit" | "retry";
  host: "pane" | "dialog";
  compact: boolean;
  baseVersion: number;
  latestVersion: number;
  rows: readonly ConflictRow[];
  result: readonly ResultRow[];
  choices: Choices;
  onChoose: (choices: Choices, event?: Event) => void;
  pending: boolean;
  readOnly: boolean;
  error?: string | undefined;
  // Why Save is held although every overlap is chosen (the Series dialog's rule is not valid yet): it
  // is said in the footer in place of the count, and nothing is sent until it is gone.
  hold?: string | undefined;
  // A newer Version reached the snapshot after the refusal: said plainly, nothing is reset (conflict-guard.ts).
  newer?: boolean;
  // Why the view refreshed after a refused save, in the conflict's own colour, until the person chooses again.
  refreshed?: string | undefined;
  headingRef: Ref<HTMLHeadingElement>;
  onBack: (event: Event) => void;
  onSave: (event: Event) => void;
  backLabel?: string;
  profiler?: ShellProfiler | undefined;
}) {
  const title = useId();
  const reveal = useReveal(profiler);
  const resolveReceipt = useRef<ShellInteraction | undefined>(undefined);
  useLayoutEffect(() => {
    const current = resolveReceipt.current;
    if (!current) return;
    resolveReceipt.current = undefined;
    reveal.surface.current?.getBoundingClientRect();
    commitLayout(current, "completed");
  });
  useEffect(
    () => () => {
      resolveReceipt.current?.end("superseded");
      resolveReceipt.current = undefined;
    },
    [],
  );
  function choose(next: Choices, event?: Event) {
    resolveReceipt.current?.end("superseded");
    resolveReceipt.current = taskInteraction(
      profiler,
      conflictInteraction.resolveField,
      event,
    );
    onChoose(next, event);
  }
  const choosing = mode === "retry" ? [] : overlapping(rows);
  const chosen = choosing.filter((key) => choices[key] !== undefined).length;
  const ready = allChosen(choosing, choices);
  const locked = readOnly || pending;
  const retry = mode === "retry";
  let step = 0;
  const next = (): ReactNode => <span className="step-number">{++step}</span>;
  const Root = host === "pane" ? "main" : "div";
  return (
    <Root
      className="conflict-view"
      data-layout={compact ? "compact" : "wide"}
      data-host={host}
      aria-labelledby={title}
    >
      <div className="conflict-scroll" ref={reveal.surface}>
        <header className="conflict-head">
          <Button
            className="shell-control conflict-back"
            onClick={(event) => onBack(event.nativeEvent)}
          >
            <Icon name="back" />
            {backLabel}
          </Button>
          <p className="conflict-eyebrow">
            <Icon name="alert" />
            Conflict
          </p>
          <h1 id={title} ref={headingRef} tabIndex={-1}>
            Resolve task conflict
          </h1>
          <p className="conflict-lede">
            {retry
              ? "The server rejected this action with conflict. Review the latest accepted Version and retry."
              : "Another client changed this task while you were editing."}
          </p>
          {refreshed && (
            <p className="conflict-refreshed" role="status">
              {refreshed}
            </p>
          )}
          {newer && (
            <p className="conflict-newer" role="status">
              {newerNotice}
            </p>
          )}
          <ol className="conflict-fork" aria-label="What happened">
            <li data-node="base">
              <span className="fork-name">Version {baseVersion}</span>
              <small className="fork-note">You started here</small>
            </li>
            <li data-node="theirs">
              <Icon name="users" />
              <span className="fork-name">Version {latestVersion}</span>
              <small className="fork-note">Saved elsewhere</small>
            </li>
            {!retry && (
              <li data-node="mine">
                <Icon name="user" />
                <span className="fork-name">Your edits</span>
                <small className="fork-note">Not saved yet</small>
              </li>
            )}
          </ol>
        </header>

        {!retry && (
          <section
            className="conflict-step"
            aria-labelledby={`${title}-changes`}
          >
            <h2 id={`${title}-changes`}>
              {next()}
              What changed
            </h2>
            {rows.length === 0 ? (
              <p>No overlapping changes. Your changes can merge.</p>
            ) : (
              <ul className="conflict-changes">
                {rows.map((row) => (
                  <li key={row.key} data-status={row.status}>
                    <span className="change-field">{row.label}</span>
                    <span className="change-badge">
                      {statusText[row.status]}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {choosing.length > 0 && (
          <section
            className="conflict-step"
            aria-labelledby={`${title}-choose`}
          >
            <h2 id={`${title}-choose`}>
              {next()}
              {chooseHeading(choosing)}
              <span className="conflict-progress">
                {progressText(chosen, choosing.length)}
              </span>
            </h2>
            <div className="conflict-bulk">
              <Button
                type="button"
                disabled={locked}
                onClick={(event) =>
                  choose(chooseAll(choosing, "mine"), event.nativeEvent)
                }
              >
                Keep all mine
              </Button>
              <Button
                type="button"
                disabled={locked}
                onClick={(event) =>
                  choose(chooseAll(choosing, "latest"), event.nativeEvent)
                }
              >
                Keep all theirs
              </Button>
            </div>
            {choosing.map((key) => {
              const row = rows.find((entry) => entry.key === key);
              return row ? (
                <Cards
                  key={key}
                  row={row}
                  choice={choices[key]}
                  locked={locked}
                  onChoose={(choice, event) =>
                    choose({ ...choices, [key]: choice }, event)
                  }
                  reveal={reveal}
                />
              ) : null;
            })}
          </section>
        )}

        <section className="conflict-step" aria-labelledby={`${title}-result`}>
          <h2 id={`${title}-result`}>
            {next()}
            The result
          </h2>
          <div className="conflict-result" data-ready={ready}>
            <p className="conflict-result-head">
              Version {latestVersion} <Icon name="forward" /> Version{" "}
              {latestVersion + 1}
            </p>
            {result.length > 0 && (
              <dl>
                {result.map((row) => (
                  <div key={row.key} data-status={row.status}>
                    <dt>{row.label}</dt>
                    <dd>
                      {row.text === null ? (
                        "Waiting for your choice"
                      ) : row.key === "description" ? (
                        <>
                          {reveal.revealed ? row.text : hidden}
                          <RevealSwitch
                            label="description in the result"
                            showLabel={false}
                            revealed={reveal.revealed}
                            onToggle={reveal.toggle}
                          />
                        </>
                      ) : row.key === "rule" ? (
                        ruleLabel(row.text)
                      ) : (
                        row.text
                      )}
                    </dd>
                    <span className="result-source">
                      {sourceText[row.source]}
                    </span>
                  </div>
                ))}
              </dl>
            )}
            <p className="quiet">
              The next save uses the latest Version. History keeps the rejected
              attempt.
            </p>
          </div>
        </section>
      </div>

      <footer className="conflict-foot">
        {error ? (
          <p role="alert">{error}</p>
        ) : (
          <span className="conflict-foot-state">
            {pending
              ? "Saving…"
              : readOnly
                ? "Offline (read only)"
                : (hold ?? footerText(choosing.length - chosen))}
          </span>
        )}
        <Button
          type="button"
          onClick={(event) => onBack(event.nativeEvent)}
          disabled={pending}
        >
          Not now
        </Button>
        <Button
          type="button"
          data-variant="solid"
          disabled={locked || !ready || hold !== undefined}
          onClick={(event) => onSave(event.nativeEvent)}
        >
          <Icon name="check" />
          {retry ? "Retry action" : "Save resolution"}
        </Button>
      </footer>
    </Root>
  );
}

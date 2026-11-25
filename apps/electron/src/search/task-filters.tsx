import type { ProfileSnapshot } from "@todo/client-core";
import type { InteractionCategory } from "@todo/profiler";
import { Button } from "@ui-sdk/react/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@ui-sdk/react/command";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import type { Token } from "@ui-sdk/react/token-input";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Icon } from "../shell/icons.tsx";
import {
  commitLayout,
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import {
  filterCategoryForGroup,
  filterInteraction,
} from "./search-interactions.ts";
import { TaskFilterLines } from "./task-filter-lines.tsx";
import {
  type ActiveFilterChip,
  activeFilterChips,
  advancedFilterCount,
  EMPTY_FILTER_DRAFT,
  filterDraftToTokens,
  isoTodayLocal,
  type TaskFilterModalDraft,
  tokensToFilterDraft,
  validateFilterDraft,
} from "./task-filter-model.ts";
import {
  applyTypedFilterWords,
  buildFilterSuggestions,
  type FilterSuggestion,
  matchFilterSuggestions,
  splitFilterQueryWords,
} from "./task-filter-suggestions.ts";
import "./task-filters.css";
import "./task-filters-compact.css";

export type TaskFiltersProps = {
  readonly chips: readonly Token[];
  readonly projects: ProfileSnapshot["catalog"]["projects"];
  readonly tags?: ProfileSnapshot["catalog"]["tags"];
  readonly compact?: boolean;
  readonly planning?: boolean;
  readonly today?: string;
  readonly profiler?: ShellProfiler;
  readonly apply: (filters: readonly Token[], event: Event) => void;
};

function sameFilterTokens(left: readonly Token[], right: readonly Token[]) {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    const a = left[index];
    const b = right[index];
    if (
      a !== b &&
      (!a || !b || a.id !== b.id || a.value !== b.value || a.label !== b.label)
    )
      return false;
  }
  return true;
}

export function sameTaskFilterProps(
  previous: TaskFiltersProps,
  next: TaskFiltersProps,
) {
  return (
    sameFilterTokens(previous.chips, next.chips) &&
    Object.is(previous.projects, next.projects) &&
    Object.is(previous.tags, next.tags) &&
    Object.is(previous.compact, next.compact) &&
    Object.is(previous.planning, next.planning) &&
    Object.is(previous.today, next.today) &&
    Object.is(previous.profiler, next.profiler) &&
    Object.is(previous.apply, next.apply)
  );
}

export function TaskFilterDialogBody({
  chips,
  projects,
  tags,
  compact,
  planning,
  today,
  returnFocus,
  onInteract,
  onLayoutCommit,
  onApplyDraft,
  onClose,
}: {
  readonly chips: readonly Token[];
  readonly projects: ProfileSnapshot["catalog"]["projects"];
  readonly tags: ProfileSnapshot["catalog"]["tags"];
  readonly compact: boolean;
  readonly planning: boolean;
  readonly today?: string;
  readonly returnFocus: () => HTMLElement | null;
  readonly onInteract: (category: InteractionCategory, event?: Event) => void;
  readonly onLayoutCommit?: () => void;
  readonly onApplyDraft: (tokens: readonly Token[], event: Event) => void;
  readonly onClose: () => void;
}) {
  const todayIso = today ?? isoTodayLocal();
  const [draft, setDraft] = useState<TaskFilterModalDraft>(() =>
    tokensToFilterDraft(chips, projects, tags, planning),
  );
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(compact);
  const initialAdvanced = advancedFilterCount(draft, planning);
  const [moreOpen, setMoreOpen] = useState(initialAdvanced > 0);
  const commandInputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    onLayoutCommit?.();
  });

  const suggestions = buildFilterSuggestions(
    projects,
    tags,
    planning,
    todayIso,
  );
  const shown = matchFilterSuggestions(suggestions, query);
  const words = splitFilterQueryWords(query);
  const active = activeFilterChips(draft, projects, tags, planning);
  const advanced = advancedFilterCount(draft, planning);
  const validation = validateFilterDraft(draft);
  const prefixInvalid = !validation.ok && validation.field === "prefix";
  const statusSegment = planning
    ? "open"
    : draft.status === "open"
      ? "open"
      : draft.status === "closed"
        ? "closed"
        : draft.status === ""
          ? "all"
          : null;

  function chooseSuggestion(
    entry: FilterSuggestion | undefined,
    event?: Event,
  ) {
    if (!entry) return;
    onInteract(filterCategoryForGroup(entry.group), event);
    setDraft((current) => entry.apply(current));
    setQuery("");
    setError("");
  }

  function applyTypedWords(event?: Event) {
    const result = applyTypedFilterWords(
      draft,
      query,
      suggestions,
      projects,
      tags,
      planning,
    );
    onInteract(filterInteraction.edit, event);
    setDraft(result.draft);
    setQuery(result.unmatched.join(" "));
    if (result.unmatched.length > 0) {
      setError(`No filter matches “${result.unmatched.join(" ")}”.`);
    } else {
      setError("");
    }
  }

  function removeChip(chip: ActiveFilterChip | undefined, event?: Event) {
    if (!chip) return;
    onInteract(filterInteraction.edit, event);
    setDraft((current) => chip.remove(current));
    setError("");
  }

  return (
    <DialogContent
      className="task-filter-dialog"
      data-compact={compact ? "" : undefined}
      initialFocus={() => commandInputRef.current}
      finalFocus={returnFocus}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          let currentDraft = draft;
          if (query.trim()) {
            const typed = applyTypedFilterWords(
              currentDraft,
              query,
              suggestions,
              projects,
              tags,
              planning,
            );
            if (typed.unmatched.length > 0) {
              setError(`No filter matches “${typed.unmatched.join(" ")}”.`);
              return;
            }
            currentDraft = typed.draft;
            setQuery("");
          }
          const check = validateFilterDraft(currentDraft);
          if (!check.ok) {
            setShowAll(true);
            setMoreOpen(true);
            setError(check.message);
            return;
          }
          onApplyDraft(
            filterDraftToTokens(currentDraft, projects, tags, planning),
            event.nativeEvent,
          );
          onClose();
        }}
      >
        <header className="filter-head">
          <div>
            <DialogTitle>Filter tasks</DialogTitle>
            <DialogDescription>
              Tasks must match every filter you choose.
            </DialogDescription>
          </div>
          <div className="filter-head-actions">
            {active.length > 0 && (
              <span className="filter-active" role="status">
                {active.length} active
              </span>
            )}
            <Button
              type="button"
              className="shell-control filter-clear-all"
              disabled={active.length === 0}
              onClick={(event) => {
                onInteract(filterInteraction.edit, event.nativeEvent);
                setDraft(EMPTY_FILTER_DRAFT);
                setQuery("");
                setError("");
              }}
            >
              Clear all
            </Button>
          </div>
        </header>

        <div className="task-filter-grid">
          <div className="filter-command">
            <Command
              className="filter-command-root"
              filter={false}
              loop
              query={query}
              onQueryChange={(next, details) => {
                if (details.reason === "input-change") {
                  onInteract(filterInteraction.edit, details.event);
                }
                setQuery(next);
                setError("");
              }}
              onAction={(key, details) => {
                chooseSuggestion(
                  shown.find((entry) => entry.key === key),
                  details.event,
                );
              }}
            >
              <div className="filter-type">
                <Icon name="search" />
                <CommandInput
                  ref={commandInputRef}
                  aria-label="Type a filter"
                  placeholder="Type a filter: p1, heavy, blocked, @project, #tag, fri"
                  autoComplete="off"
                  spellCheck={false}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      query.trim() &&
                      (words.length > 1 || shown.length === 0)
                    ) {
                      event.preventDefault();
                      event.stopPropagation();
                      applyTypedWords(event.nativeEvent);
                      return;
                    }
                    if (
                      event.key === "Backspace" &&
                      !query &&
                      active.length > 0
                    ) {
                      event.preventDefault();
                      removeChip(active.at(-1), event.nativeEvent);
                    }
                  }}
                />
              </div>
              {query.trim() && (
                <>
                  <CommandEmpty className="filter-suggestions-empty">
                    No filter matches “{query.trim()}”.
                  </CommandEmpty>
                  <CommandList
                    className="filter-suggestions"
                    aria-label="Matching filters"
                  >
                    {shown.map((entry) => (
                      <CommandItem
                        key={entry.key}
                        value={entry.key}
                        label={entry.label}
                        className="filter-suggestion-item"
                      >
                        <span className="filter-suggestion-group">
                          {entry.group}
                        </span>
                        <strong>{entry.label}</strong>
                        <small>{entry.hint}</small>
                        <kbd>↵</kbd>
                      </CommandItem>
                    ))}
                  </CommandList>
                </>
              )}
            </Command>

            <SegmentedControl
              aria-label="Status"
              className="filter-status"
              value={statusSegment}
              disabled={planning}
              onValueChange={(next, details) => {
                if (planning || !next) return;
                onInteract(filterInteraction.edit, details.event);
                setDraft((current) => ({
                  ...current,
                  status: next === "all" ? "" : (next as "open" | "closed"),
                }));
              }}
            >
              <SegmentedControlIndicator className="filter-status-indicator" />
              <SegmentedControlItem value="open">Open</SegmentedControlItem>
              <SegmentedControlItem value="closed">Closed</SegmentedControlItem>
              <SegmentedControlItem value="all">All</SegmentedControlItem>
            </SegmentedControl>
          </div>

          {planning && (
            <p id="planning-status-help" className="filter-note">
              Planning views show open Tasks only.
            </p>
          )}

          {active.length > 0 && (
            <ul className="filter-active-list" aria-label="Active filters">
              {active.map((entry) => (
                <li key={entry.key}>
                  <button
                    type="button"
                    data-tone={entry.tone}
                    aria-label={`Remove ${entry.label}`}
                    onClick={(event) => removeChip(entry, event.nativeEvent)}
                  >
                    {entry.label}
                    <Icon name="close" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {!compact && (
            <Button
              type="button"
              className="shell-control filter-show-all"
              aria-expanded={showAll}
              onClick={() => setShowAll(!showAll)}
            >
              <Icon name="chevronRight" />
              {showAll ? "Hide the filters" : "Show all filters"}
            </Button>
          )}

          {showAll && (
            <TaskFilterLines
              draft={draft}
              projects={projects}
              tags={tags}
              planning={planning}
              todayIso={todayIso}
              advancedCount={advanced}
              moreOpen={moreOpen}
              prefixInvalid={prefixInvalid}
              onMoreOpenChange={setMoreOpen}
              onDraftChange={(group, event, update) => {
                onInteract(filterCategoryForGroup(group), event);
                setError("");
                setDraft(update);
              }}
            />
          )}
        </div>

        <footer className="task-filter-footer" data-slot="dialog-footer">
          {error ? (
            <p role="alert">{error}</p>
          ) : (
            <span className="filter-keys">
              <kbd>↑</kbd>
              <kbd>↓</kbd> choose · <kbd>↵</kbd> add · <kbd>⌫</kbd> remove last
              · <kbd>Esc</kbd> keep current
            </span>
          )}
          <DialogClose className="shell-control">Cancel</DialogClose>
          <Button type="submit" data-variant="solid">
            Apply filters
          </Button>
        </footer>
      </form>
    </DialogContent>
  );
}

export const TaskFilters = memo(function TaskFilters({
  chips,
  projects,
  tags = [],
  compact = false,
  planning = false,
  today,
  profiler,
  apply,
}: TaskFiltersProps) {
  const [opened, setOpened] = useState(false);
  const receipt = useRef<ShellInteraction | undefined>(undefined);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closedByAction = useRef(false);

  const commitFilterReceipt = useCallback(() => {
    const active = receipt.current;
    if (!active) return;
    receipt.current = undefined;
    triggerRef.current?.getBoundingClientRect();
    commitLayout(active, "completed");
  }, []);

  useLayoutEffect(commitFilterReceipt);

  useEffect(
    () => () => {
      receipt.current?.end("superseded");
      receipt.current = undefined;
    },
    [],
  );

  function startFilterReceipt(category: InteractionCategory, event?: Event) {
    receipt.current?.end("superseded");
    receipt.current = profiler?.startInteraction(category, {
      mode: compact ? "compact" : "full",
      input_kind: inputKind(event),
    });
  }

  return (
    <Dialog
      open={opened}
      onOpenChange={(open, details) => {
        if (open) {
          closedByAction.current = false;
          startFilterReceipt(filterInteraction.open, details?.event);
        } else if (!closedByAction.current) {
          startFilterReceipt(filterInteraction.cancel, details?.event);
        }
        setOpened(open);
      }}
    >
      <DialogTrigger
        ref={triggerRef}
        className="shell-control task-toolbar-control task-filter-trigger"
        aria-label={
          chips.length ? `Filters, ${chips.length} active` : "Filters"
        }
      >
        <Icon name="filters" />
        <span className="task-filter-label">Filters</span>
        {chips.length > 0 && (
          <span className="task-filter-count">{chips.length}</span>
        )}
      </DialogTrigger>
      {opened && (
        <>
          <DialogBackdrop className="task-filter-backdrop" />
          <TaskFilterDialogBody
            chips={chips}
            projects={projects}
            tags={tags}
            compact={compact}
            planning={planning}
            today={today}
            returnFocus={() => triggerRef.current}
            onInteract={startFilterReceipt}
            onLayoutCommit={commitFilterReceipt}
            onApplyDraft={(nextTokens, event) => {
              closedByAction.current = true;
              apply(nextTokens, event);
            }}
            onClose={() => setOpened(false)}
          />
        </>
      )}
    </Dialog>
  );
}, sameTaskFilterProps);

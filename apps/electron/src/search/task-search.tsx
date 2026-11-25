import type {
  ProfileSnapshot,
  TaskPredicate,
  TaskQuery,
} from "@todo/client-core";
import type { InteractionCategory } from "@todo/profiler";
import { Button } from "@ui-sdk/react/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { useShortcut } from "@ui-sdk/react/shortcuts";
import {
  createTokenInputController,
  type Token,
  TokenInput,
  TokenInputEditor,
  TokenInputToken,
  type TokenInputValue,
} from "@ui-sdk/react/token-input";
import {
  TriggerMenu,
  TriggerMenuContent,
  TriggerMenuList,
  TriggerMenuStatus,
} from "@ui-sdk/react/trigger-menu";
import {
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { EmptyState } from "../shell/empty-state.tsx";
import { Icon } from "../shell/icons.tsx";
import {
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import { type OrderControl, planningOrders } from "../shell/navigation.tsx";
import { latestCallback } from "../tasks/row-props.ts";
import { displayCatalogGroups } from "./catalog-display.ts";
import { ChipEditor } from "./chip-editor.tsx";
import {
  commitChips,
  filterCodec,
  profileSuggestions,
  replaceChip,
  searchInput,
} from "./search-input.ts";
import {
  recordSearchFocus,
  shouldRecordSearchEcho,
  useSearchEchoReceipt,
} from "./search-interactions.ts";
import { filterChipTone } from "./task-filter-model.ts";
import { TaskFilters } from "./task-filters.tsx";
import { TaskSpotlight } from "./task-spotlight.tsx";
import {
  computeTaskSpotlight,
  type SpotlightTask,
} from "./task-spotlight-model.ts";
import {
  type CatalogQuery,
  type CatalogSearchResult,
  type QueryCatalog,
  useSearchResults,
} from "./use-search-results.ts";
import "./task-search.css";

const orderItems = planningOrders.map(([value, label]) => ({ value, label }));

const OrderSelect = memo(function OrderSelect({
  order,
  onSelect,
}: {
  readonly order: OrderControl["value"];
  readonly onSelect: OrderControl["select"];
}) {
  return (
    <Select
      items={orderItems}
      value={order}
      onValueChange={(next, details) => {
        const choice = planningOrders.find(([id]) => id === next);
        if (choice) onSelect(choice[0], details.event);
      }}
    >
      <SelectLabel className="sr-only">Task order</SelectLabel>
      <SelectTrigger className="shell-control task-toolbar-control">
        <SelectValue placeholder="Order" />
      </SelectTrigger>
      <SelectContent className="task-search-suggestions">
        {planningOrders.map(([id, label]) => (
          <SelectItem key={id} value={id}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
});

type CatalogView = Extract<TaskQuery["view"], { kind: "catalog" }>["name"];
const category = {
  search: { inventory_id: "I06", subtype: "search" },
  paste: { inventory_id: "I06", subtype: "pasteSearch" },
  clearSearch: { inventory_id: "I06", subtype: "clearSearch" },
  retry: { inventory_id: "I06", subtype: "retrySearch" },
  apply: { inventory_id: "I05", subtype: "applyFilters" },
  clearFilters: { inventory_id: "I05", subtype: "clearFilters" },
} satisfies Record<string, InteractionCategory>;

type Props = {
  readonly snapshot: ProfileSnapshot;
  readonly queryTasks: QueryCatalog;
  readonly view: CatalogView;
  readonly project?: ProfileSnapshot["catalog"]["projects"][number]["id"];
  readonly compact: boolean;
  readonly order: OrderControl;
  readonly profiler?: ShellProfiler;
  readonly viewInteraction?: ShellInteraction;
  readonly onVisibleCount?: (count: number | undefined) => void;
  readonly quickAdd?: ReactNode;
  readonly onOpenTask?: (
    task: SpotlightTask,
    trigger: HTMLElement,
    event: Event,
  ) => void;
  readonly onSelectView?: (view: CatalogView, event?: Event) => void;
  readonly renderResults: (
    result: CatalogSearchResult,
    snapshot: ProfileSnapshot,
  ) => ReactNode;
};

export function displayedSearchResult(
  rows: CatalogSearchResult | undefined,
  rowsQuery: CatalogQuery | undefined,
): CatalogSearchResult | undefined {
  if (!rows || !rowsQuery) return rows;
  const groups = displayCatalogGroups(rows.groups, rowsQuery);
  return groups === rows.groups ? rows : { ...rows, groups };
}

export function TaskSearch(props: Props) {
  return (
    <ProfileTaskSearch
      key={props.project ?? props.snapshot.profile_id}
      {...props}
    />
  );
}

function ProfileTaskSearch({
  snapshot,
  queryTasks,
  view,
  project,
  compact,
  order: { value: order, select: selectOrder },
  profiler,
  viewInteraction,
  onVisibleCount,
  quickAdd,
  onOpenTask,
  renderResults,
}: Props) {
  const [controller] = useState(() => createTokenInputController());
  const [value, setValue] = useState<TokenInputValue>([]);
  const [edit, setEdit] = useState<Token>();
  const [retry, setRetry] = useState(0);
  const draft = useMemo(() => searchInput(value), [value]);
  const suggestions = useMemo(
    () => profileSuggestions(snapshot.catalog),
    [snapshot.catalog],
  );
  const pending = useRef<ShellInteraction>(undefined);
  const usedView = useRef<ShellInteraction>(undefined);
  const editor = useRef<HTMLDivElement>(null);
  const focusTrigger = useRef<Event | undefined>(undefined);
  const startSearchEcho = useSearchEchoReceipt(profiler, compact, editor);
  useShortcut(
    "mod+k",
    (event) => {
      event.preventDefault();
      if (editor.current?.contains(document.activeElement)) {
        recordSearchFocus(profiler, compact, event, editor.current);
        return;
      }
      focusTrigger.current = event;
      controller.focus();
      focusTrigger.current = undefined;
    },
    { allowInInput: true },
  );
  const query = useMemo(() => {
    const predicates: readonly TaskPredicate[] =
      project === undefined
        ? draft.predicates
        : [...draft.predicates, { kind: "ProjectId", id: project }];
    return {
      view: { kind: "catalog" as const, name: view },
      ...(view === "all" && { order }),
      filter: { kind: "And" as const, predicates },
      ...(draft.input && { input: draft.input }),
      retry,
    };
  }, [view, order, draft, retry, project]);
  const takeInteraction = useCallback(() => {
    const action = pending.current;
    pending.current = undefined;
    if (usedView.current === viewInteraction) return action;
    usedView.current = viewInteraction;
    if (!action) return viewInteraction;
    viewInteraction?.end("superseded");
    return action;
  }, [viewInteraction]);
  const result = useSearchResults({
    snapshot,
    query,
    run: queryTasks,
    takeInteraction,
  });
  const displayed = useMemo(
    () => displayedSearchResult(result.rows, result.rowsQuery),
    [result.rows, result.rowsQuery],
  );
  const displayedHasText = Boolean(result.rowsQuery?.input);
  const displayedHasFilters =
    (result.rowsQuery?.filter?.predicates.length ?? 0) >
    (project === undefined ? 0 : 1);
  const activeQuery = displayedHasText || displayedHasFilters;
  const spotlightItems = useMemo(
    () =>
      activeQuery && displayed && result.rowsSnapshot
        ? computeTaskSpotlight(displayed.tasks, result.rowsSnapshot)
        : [],
    [activeQuery, displayed, result.rowsSnapshot],
  );
  const visibleCount = result.rows?.tasks.length;
  useLayoutEffect(() => {
    onVisibleCount?.(visibleCount);
  }, [onVisibleCount, visibleCount]);

  useEffect(
    () => () => {
      pending.current?.end("superseded");
      pending.current = undefined;
    },
    [],
  );

  function observe(kind: InteractionCategory, event?: Event, keyboard = false) {
    pending.current?.end("superseded");
    pending.current = profiler?.startInteraction(kind, {
      mode: compact ? "compact" : "full",
      input_kind: keyboard ? "keyboard" : inputKind(event),
    });
  }

  function commit(current: TokenInputValue, event?: Event) {
    const next = commitChips(current);
    if (!next) return false;
    controller.setValue(next, { reason: "item-press", event });
    return true;
  }

  function cancelEdit() {
    setEdit(undefined);
    controller.focus();
  }
  function clearSearchText(event: Event, deferFocus = false) {
    const applied = commitChips(value);
    controller.setValue(applied ? searchInput(applied).chips : draft.chips, {
      event,
    });
    if (deferFocus) queueMicrotask(() => controller.focus());
    else controller.focus();
  }

  function applyFilters(filters: readonly Token[], event: Event) {
    const source = draft.draft.ok ? draft.draft.text : draft.source;
    controller.setValue([...filters, ...(source ? [source] : [])], {
      reason: filters.length ? "item-press" : "remove-press",
      event,
    });
  }

  const [applyFiltersCallback] = useState(() => latestCallback(applyFilters));
  const [selectOrderCallback] = useState(() => latestCallback(selectOrder));
  useLayoutEffect(() => {
    applyFiltersCallback.update(applyFilters);
    selectOrderCallback.update(selectOrder);
  });

  return (
    <div className="task-search">
      <div className="task-search-toolbar">
        <div className="task-search-field">
          <Icon name="search" />
          <TokenInput
            controller={controller}
            value={value}
            codec={filterCodec}
            tokenDeletion="whole"
            submitShortcut="enter"
            onValueChange={(next, details) => {
              const kind =
                details.reason === "paste"
                  ? category.paste
                  : details.reason === "item-press"
                    ? category.apply
                    : details.removed.length > 0
                      ? next.some((part) => typeof part !== "string")
                        ? category.apply
                        : category.clearFilters
                      : details.reason === "imperative" && details.event
                        ? category.clearSearch
                        : category.search;
              observe(kind, details.event, details.source === "keyboard");
              if (shouldRecordSearchEcho(kind))
                startSearchEcho(details.event, details.source === "keyboard");
              setValue(next);
            }}
            onSubmit={(current, { event }) => commit(current, event)}
            renderToken={(token) => (
              <TokenInputToken
                className="task-search-chip"
                data-filter-tone={filterChipTone(token.value)}
              >
                <Button
                  type="button"
                  className="task-search-chip-button"
                  aria-label={`Edit filter ${token.label}`}
                  onClick={() => setEdit(token)}
                >
                  {token.label}
                </Button>
                <Button
                  type="button"
                  className="task-search-chip-button"
                  aria-label={`Remove filter ${token.label}`}
                  onClick={(event) => {
                    if (token.id)
                      controller.removeToken(token.id, {
                        reason: "remove-press",
                        event: event.nativeEvent,
                      });
                    controller.focus();
                  }}
                >
                  ×
                </Button>
              </TokenInputToken>
            )}
          >
            <TokenInputEditor
              ref={editor}
              aria-label="Search tasks"
              aria-invalid={!draft.draft.ok || undefined}
              placeholder="Search tasks"
              spellCheck={false}
              onFocus={(event) => {
                const trigger = focusTrigger.current ?? event.nativeEvent;
                focusTrigger.current = undefined;
                recordSearchFocus(profiler, compact, trigger, editor.current);
              }}
              onKeyDownCapture={(event) => {
                if (
                  event.key === "Escape" &&
                  !event.nativeEvent.isComposing &&
                  !editor.current?.getAttribute("aria-activedescendant") &&
                  !edit &&
                  draft.source
                ) {
                  clearSearchText(event.nativeEvent);
                  event.preventDefault();
                  event.stopPropagation();
                  return;
                }
                if (
                  event.key !== "Enter" ||
                  event.shiftKey ||
                  event.nativeEvent.isComposing ||
                  editor.current?.getAttribute("aria-activedescendant") ||
                  !commit(controller.getValue(), event.nativeEvent)
                )
                  return;
                event.preventDefault();
                event.stopPropagation();
              }}
            />
            <TriggerMenu triggers={suggestions} autoHighlight={false}>
              <TriggerMenuStatus className="sr-only" />
              <TriggerMenuContent className="task-search-suggestions">
                <TriggerMenuList aria-label="Project and Tag suggestions" />
              </TriggerMenuContent>
            </TriggerMenu>
          </TokenInput>
          {draft.source && (
            <Button
              className="shell-control task-search-clear"
              aria-label="Clear search"
              title="Clear search"
              onClick={(event) => clearSearchText(event.nativeEvent, true)}
            >
              ×
            </Button>
          )}
        </div>
        <TaskFilters
          chips={draft.chips}
          projects={snapshot.catalog.projects}
          tags={snapshot.catalog.tags}
          compact={compact}
          planning={view !== "all"}
          today={snapshot.view_clock.day}
          profiler={profiler}
          apply={applyFiltersCallback.call}
        />
        {!compact && view === "all" && (
          <OrderSelect order={order} onSelect={selectOrderCallback.call} />
        )}
      </div>
      {quickAdd}
      {draft.chips.length > 0 && (
        <Button
          type="button"
          className="shell-control task-clear-filters"
          onClick={(event) => {
            applyFilters([], event.nativeEvent);
            queueMicrotask(() => controller.focus());
          }}
        >
          <Icon name="close" />
          Clear filters
        </Button>
      )}
      {edit && (
        <ChipEditor
          key={edit.id}
          chip={edit}
          cancel={cancelEdit}
          replace={(word, event) => {
            const next = replaceChip(value, edit.id, word);
            if (!next) return false;
            controller.setValue(next, { reason: "item-press", event });
            cancelEdit();
            return true;
          }}
        />
      )}
      <div
        ref={result.layout}
        className="task-search-result"
        aria-busy={result.pending}
      >
        {result.pending && !result.rows && (
          <p role="status">Searching Tasks…</p>
        )}
        {result.message && (
          <div className="task-search-error">
            <p role="alert">{result.message.message}</p>
            {result.rows && (
              <p className="task-search-previous">Showing previous results.</p>
            )}
            {result.message.outcome === "failed" && (
              <Button
                className="shell-control"
                onClick={(event) => {
                  observe(category.retry, event.nativeEvent);
                  setRetry(retry + 1);
                }}
              >
                Retry search
              </Button>
            )}
          </div>
        )}
        {activeQuery && spotlightItems.length > 1 && onOpenTask && (
          <TaskSpotlight items={spotlightItems} onOpen={onOpenTask} />
        )}
        {activeQuery &&
        displayed &&
        displayed.tasks.length === 0 &&
        !result.pending &&
        !result.message ? (
          <>
            <EmptyState
              title="No matching tasks"
              ctaLabel={displayedHasText ? "Clear search" : "Clear filters"}
              ctaVariant={displayedHasText ? "solid" : "outline"}
              compact={compact}
              onAction={(event) => {
                if (displayedHasText) clearSearchText(event, true);
                else {
                  applyFilters([], event);
                  queueMicrotask(() => controller.focus());
                }
              }}
            />
            <footer className="task-list-total">0 tasks</footer>
          </>
        ) : (
          displayed &&
          result.rowsSnapshot &&
          renderResults(displayed, result.rowsSnapshot)
        )}
      </div>
    </div>
  );
}

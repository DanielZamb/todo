import type { ProfileSnapshot, TaskQuery } from "@todo/client-core";
import type { InteractionCategory } from "@todo/profiler";
import { Button } from "@ui-sdk/react/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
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
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import { ChipEditor } from "./chip-editor.tsx";
import {
  commitChips,
  filterCodec,
  profileSuggestions,
  replaceChip,
  searchInput,
} from "./search-input.ts";
import {
  type CatalogSearchResult,
  type QueryCatalog,
  useSearchResults,
} from "./use-search-results.ts";
import "./task-search.css";

type CatalogView = Extract<TaskQuery["view"], { kind: "catalog" }>["name"];
type Order = "planning" | "topo" | "lightest";
const orders: ReadonlyArray<readonly [Order, string]> = [
  ["planning", "Planning"],
  ["topo", "Dependency order"],
  ["lightest", "Lightest first"],
];
const category = {
  search: { inventory_id: "I06", subtype: "search" },
  paste: { inventory_id: "I06", subtype: "pasteSearch" },
  clearSearch: { inventory_id: "I06", subtype: "clearSearch" },
  retry: { inventory_id: "I06", subtype: "retrySearch" },
  apply: { inventory_id: "I05", subtype: "applyFilters" },
  clearFilters: { inventory_id: "I05", subtype: "clearFilters" },
  order: { inventory_id: "I05", subtype: "order" },
} satisfies Record<string, InteractionCategory>;

type Props = {
  readonly snapshot: ProfileSnapshot;
  readonly queryTasks: QueryCatalog;
  readonly view: CatalogView;
  readonly compact: boolean;
  readonly profiler?: ShellProfiler;
  readonly viewInteraction?: ShellInteraction;
  readonly renderResults: (result: CatalogSearchResult) => ReactNode;
};

export function TaskSearch(props: Props) {
  return <ProfileTaskSearch key={props.snapshot.profile_id} {...props} />;
}

function ProfileTaskSearch({
  snapshot,
  queryTasks,
  view,
  compact,
  profiler,
  viewInteraction,
  renderResults,
}: Props) {
  const [controller] = useState(() => createTokenInputController());
  const [value, setValue] = useState<TokenInputValue>([]);
  const [edit, setEdit] = useState<Token>();
  const [order, setOrder] = useState<Order>("planning");
  const [retry, setRetry] = useState(0);
  const draft = useMemo(() => searchInput(value), [value]);
  const suggestions = useMemo(
    () => profileSuggestions(snapshot.catalog),
    [snapshot.catalog],
  );
  const pending = useRef<ShellInteraction>(undefined);
  const usedView = useRef<ShellInteraction>(undefined);
  const editor = useRef<HTMLDivElement>(null);
  const query = useMemo(
    () => ({
      view: { kind: "catalog" as const, name: view },
      ...(view === "all" && { order }),
      filter: { kind: "And" as const, predicates: draft.predicates },
      ...(draft.input && { input: draft.input }),
      retry,
    }),
    [view, order, draft, retry],
  );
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

  return (
    <div className="task-search">
      <div className="task-search-toolbar flex flex-wrap items-center gap-2">
        <div className="task-search-field min-w-0 grow">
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
              setValue(next);
            }}
            onSubmit={(current, { event }) => commit(current, event)}
            renderToken={(token) => (
              <TokenInputToken className="task-search-chip">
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
              onKeyDownCapture={(event) => {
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
        </div>
        {draft.source && (
          <Button
            className="shell-control"
            onClick={(event) => {
              controller.setValue(draft.chips, { event: event.nativeEvent });
              controller.focus();
            }}
          >
            Clear search
          </Button>
        )}
        {draft.chips.length > 0 && (
          <Button
            className="shell-control"
            onClick={(event) => {
              controller.setValue(draft.source ? [draft.source] : [], {
                reason: "remove-press",
                event: event.nativeEvent,
              });
              controller.focus();
            }}
          >
            Clear filters
          </Button>
        )}
        {view === "all" && (
          <Select
            value={order}
            onValueChange={(next, details) => {
              if (next !== "planning" && next !== "topo" && next !== "lightest")
                return;
              observe(
                category.order,
                details.event,
                details.source === "keyboard",
              );
              setOrder(next);
            }}
          >
            <SelectTrigger aria-label="Task order" className="shell-control">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="task-search-suggestions">
              {orders.map(([id, label]) => (
                <SelectItem key={id} value={id}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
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
        {result.rows && renderResults(result.rows)}
      </div>
    </div>
  );
}

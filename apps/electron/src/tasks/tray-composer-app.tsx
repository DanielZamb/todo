import type { QuickAddDraft, Task } from "@todo/contract";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { DesktopAppearance, DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { ProfileId } from "../session/session-types.ts";
import { useHostSelection } from "../session/use-host-selection.ts";
import {
  browserSettingsStorage,
  DEFAULT_PROFILE_STORAGE_KEY,
  resolveDefaultProfileId,
} from "../settings/reachability-state.ts";
import {
  initSystemAppearance,
  syncSystemAppearance,
} from "../shell/appearance-init.ts";
import { commitLayout, type ShellProfiler } from "../shell/interaction.ts";
import { QuickAddPreview } from "./add-task.tsx";
import { createQuickAddTask, createTask } from "./commands.ts";
import {
  quickAddInteraction,
  quickAddSubmitCategory,
} from "./quick-add-interactions.ts";
import { QuickAddLine } from "./quick-add-line.tsx";
import {
  applyQuickAddIgnored,
  hasQuickAddTokens,
  quickAddChips,
  quickAddErrorMessage,
  quickAddInput,
  quickAddSubmitPlan,
  removeQuickAddChip,
} from "./quick-add-state.ts";
import type { TaskEditorHost } from "./task-editor.tsx";
import { isUncertain, taskInteraction, useTaskWrite } from "./task-write.ts";
import {
  trayCompactInput as compactInput,
  TrayHeader,
  TrayNonProfileCard,
  TrayProfileSelect,
  TrayQuickAddNotices,
} from "./tray-composer-states.tsx";
import "./quick-add.css";
import "./tray-composer.css";

export interface TrayComposerBridge {
  closeWindow(): Promise<void>;
  handoffToMain(taskId: string, profileId?: string): Promise<void>;
  openMainForSignIn(): Promise<void>;
  onAppearanceChanged?(
    listener: (appearance: DesktopAppearance) => void,
  ): () => void;
  onAuthCleared?(listener: () => void): () => void;
}

export function isTrayComposerLocation(
  locationLike:
    | Pick<Location, "hash" | "search">
    | undefined = typeof location !== "undefined" ? location : undefined,
): boolean {
  if (!locationLike) return false;
  return (
    locationLike.hash === "#tray-quick-add" ||
    locationLike.search === "?window=tray-quick-add"
  );
}

export type TrayComposerAppProps = {
  readonly bridge: DesktopBridge;
  readonly session: DesktopSession;
  readonly profiler?: ShellProfiler | undefined;
  readonly tray?: TrayComposerBridge | undefined;
  readonly initialTitle?: string | undefined;
  readonly initialParsedDraft?: QuickAddDraft | undefined;
  readonly onClose?: (() => Promise<void> | void) | undefined;
  readonly onHandoffToMain?:
    | ((taskId: Task["id"], profileId: ProfileId) => Promise<void> | void)
    | undefined;
  readonly onOpenMainForSignIn?: (() => Promise<void> | void) | undefined;
};

type SessionView = ReturnType<DesktopSession["getView"]>;
type ProfileView = Extract<SessionView, { kind: "profile" }>;
type TrayFormSession = Omit<TaskEditorHost["session"], "parseQuickAdd"> & {
  parseQuickAdd?: DesktopSession["parseQuickAdd"];
} & Pick<DesktopSession, "choose" | "reconnect">;

const POPUP_ROLES = new Set(["listbox", "menu"]);
const noopKeyDown = () => {};

function isOpenPopupEscapeTarget(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element))
    return false;
  if (target.closest("[data-open]")) return true;
  for (let el: Element | null = target; el; el = el.parentElement) {
    const role = el.getAttribute("role");
    if (role && POPUP_ROLES.has(role)) return true;
  }
  return false;
}

function TrayQuickAddForm({
  session,
  profiler,
  view,
  initialTitle,
  initialParsedDraft,
  onClose,
  onHandoffToMain,
}: {
  readonly session: TrayFormSession;
  readonly profiler?: ShellProfiler | undefined;
  readonly view: ProfileView;
  readonly initialTitle?: string | undefined;
  readonly initialParsedDraft?: QuickAddDraft | undefined;
  readonly onClose: () => void;
  readonly onHandoffToMain: (
    taskId: Task["id"],
    profileId: ProfileId,
  ) => Promise<void>;
}) {
  const { snapshot, profiles, reconnecting, connectionError } = view;
  const signingOut = Boolean(view.signingOut);
  const profile = snapshot.profile_id;
  const activeProfile = profiles.find((p) => p.id === profile) ?? {
    id: profile,
    name: snapshot.catalog.profile.name,
  };
  const hasInitial = Boolean(initialTitle && initialParsedDraft);
  const [title, setTitle] = useState(initialTitle ?? "");
  const [ignored, setIgnored] = useState<readonly string[]>([]);
  const [parsed, setParsed] = useState<
    { source: string; draft: QuickAddDraft } | undefined
  >(
    hasInitial && initialTitle && initialParsedDraft
      ? { source: initialTitle, draft: initialParsedDraft }
      : undefined,
  );
  const [parseBusy, setParseBusy] = useState(false);
  const [parseError, setParseError] = useState<string | undefined>();
  const [handoffError, setHandoffError] = useState<string | undefined>();
  const [showAdded, setShowAdded] = useState(false);
  const fieldRef = useRef<HTMLInputElement>(null);
  const prevProfileRef = useRef(profile);
  const parseRun = useRef<AbortController | undefined>(undefined);
  const lastAutoText = useRef<string | undefined>(
    hasInitial ? initialTitle?.trim() : undefined,
  );

  const write = useTaskWrite(session, profile, profiler);
  const busy = write.state.kind === "pending";
  const unknown = isUncertain(write.state);
  const effectiveCanWrite = view.canWrite && !reconnecting && !signingOut;

  const cancelParse = useCallback(() => {
    parseRun.current?.abort();
    parseRun.current = undefined;
    setParseBusy(false);
  }, []);

  const resetMessages = useCallback(() => {
    setIgnored([]);
    setParseError(undefined);
    setHandoffError(undefined);
    setShowAdded(false);
  }, []);

  const requestParse = useCallback(
    (rawText: string) => {
      if (!session.parseQuickAdd || !effectiveCanWrite) return;
      const payload = quickAddInput(rawText);
      cancelParse();
      if (!payload) {
        setParsed(undefined);
        setParseError(undefined);
        return;
      }
      const controller = new AbortController();
      parseRun.current = controller;
      setParseBusy(true);
      setParseError(undefined);
      const finish = () => {
        if (controller.signal.aborted || parseRun.current !== controller)
          return false;
        parseRun.current = undefined;
        setParseBusy(false);
        return true;
      };
      const pending = session.parseQuickAdd(profile, payload, {
        signal: controller.signal,
      });
      if (!pending) {
        finish();
        return;
      }
      void pending.then(
        (draft) => {
          if (!finish()) return;
          setParseError(undefined);
          setParsed({ source: rawText, draft });
        },
        (err) => {
          if (!finish()) return;
          setParsed(undefined);
          const msg = quickAddErrorMessage(err);
          if (msg) setParseError(msg);
        },
      );
    },
    [session, profile, effectiveCanWrite, cancelParse],
  );

  useEffect(() => {
    fieldRef.current?.focus();
    const onFocus = () => fieldRef.current?.focus();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      cancelParse();
    };
  }, [cancelParse]);

  useEffect(() => {
    if (prevProfileRef.current === profile) return;
    prevProfileRef.current = profile;
    cancelParse();
    setParsed(undefined);
    resetMessages();
    lastAutoText.current = undefined;
  }, [profile, cancelParse, resetMessages]);

  useEffect(() => {
    if (!effectiveCanWrite || busy || unknown || !session.parseQuickAdd)
      return cancelParse;
    const trimmed = title.trim();
    if (!hasQuickAddTokens(title)) {
      cancelParse();
      lastAutoText.current = undefined;
      return;
    }
    if (lastAutoText.current === trimmed || parsed?.source.trim() === trimmed)
      return;
    const timer = setTimeout(() => {
      lastAutoText.current = trimmed;
      requestParse(title);
    }, 160);
    return () => clearTimeout(timer);
  }, [
    effectiveCanWrite,
    busy,
    unknown,
    title,
    session,
    parsed?.source,
    cancelParse,
    requestParse,
  ]);

  function clearLine() {
    lastAutoText.current = undefined;
    setTitle("");
    setParsed(undefined);
    resetMessages();
  }

  function submit(event: Event, editAfter = false, again = false) {
    const plan = quickAddSubmitPlan({
      rawText: title,
      draft: parsed?.draft,
      draftSource: parsed?.source,
    });
    if (!effectiveCanWrite || busy || (unknown && !again) || !plan) return;
    if (again) write.reset();
    cancelParse();
    resetMessages();
    const category = quickAddSubmitCategory(plan.kind, editAfter, {
      inventory_id: "I11",
      subtype: "sheetAdd",
    });
    const draft =
      plan.kind === "parsed"
        ? applyQuickAddIgnored(plan.draft, ignored)
        : undefined;
    write.submit(
      draft
        ? createQuickAddTask(draft)
        : createTask(plan.kind === "plain" ? plan.title : title.trim()),
      undefined,
      category,
      event,
      ({ created }) => {
        clearLine();
        if (editAfter && created !== undefined) {
          void onHandoffToMain(created, profile).catch(() =>
            setHandoffError("Created the Task, but could not open Todo."),
          );
          return;
        }
        setShowAdded(true);
        fieldRef.current?.focus();
      },
    );
  }

  function handleFormKeyDown(event: ReactKeyboardEvent<HTMLFormElement>) {
    if (event.defaultPrevented) return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit(event.nativeEvent, true);
    } else if (
      event.key === "Escape" &&
      !busy &&
      !isOpenPopupEscapeTarget(event.target)
    ) {
      event.preventDefault();
      onClose();
    }
  }

  const matchedDraft =
    parsed && parsed.source.trim() === title.trim()
      ? applyQuickAddIgnored(parsed.draft, ignored)
      : undefined;
  const parsedChips = matchedDraft ? quickAddChips(matchedDraft) : [];

  return (
    <section
      ref={write.surface}
      className="tray-composer-card"
      aria-label="Menu bar quick add"
    >
      <TrayHeader
        disabled={busy}
        onClose={onClose}
        actions={
          <TrayProfileSelect
            profile={profile}
            profiles={profiles}
            activeProfile={activeProfile}
            disabled={busy || signingOut || profiles.length <= 1}
            onSelect={(next, ev) => {
              taskInteraction(profiler, quickAddInteraction.adjust, ev);
              session.choose(next, compactInput(ev));
            }}
          />
        }
      />
      <div className="quick-bar">
        <form
          className="quick-add-form"
          onKeyDown={handleFormKeyDown}
          onSubmit={(e) => {
            e.preventDefault();
            submit(e.nativeEvent);
          }}
          aria-busy={busy}
        >
          <label htmlFor="tray-quick-title" className="sr-only">
            Title
          </label>
          <QuickAddLine
            id="tray-quick-title"
            value={title}
            placeholder="Write a task — date, p1, #tag, @project"
            disabled={busy}
            readOnly={!effectiveCanWrite || unknown}
            inputRef={fieldRef}
            ignored={ignored}
            tags={snapshot.catalog.tags.map((t) => t.name)}
            projects={snapshot.catalog.projects.map((p) => p.name)}
            submitDisabled={
              !effectiveCanWrite || busy || unknown || !title.trim()
            }
            onChange={(next) => {
              setTitle(next);
              resetMessages();
              if (parsed && parsed.source.trim() !== next.trim())
                setParsed(undefined);
            }}
            onKeyDown={noopKeyDown}
            understood={
              parsedChips.length > 0 && matchedDraft ? (
                <div className="parsed-draft" aria-live="polite">
                  <QuickAddPreview
                    inline
                    draft={matchedDraft}
                    disabled={busy || unknown}
                    onRemove={(chipId) => {
                      setIgnored((c) =>
                        c.includes(chipId) ? c : [...c, chipId],
                      );
                      setParsed((c) =>
                        c
                          ? { ...c, draft: removeQuickAddChip(c.draft, chipId) }
                          : c,
                      );
                    }}
                  />
                </div>
              ) : null
            }
            destination={<>in {activeProfile.name}</>}
            onAddAndEdit={(event) => submit(event, true)}
            onSubmitClick={(event) => submit(event)}
          />
          <TrayQuickAddNotices
            parseBusy={parseBusy}
            canWrite={view.canWrite}
            reconnecting={reconnecting}
            signingOut={signingOut}
            connectionError={connectionError}
            parseError={parseError}
            handoffError={handoffError}
            hasParseQuickAdd={Boolean(session.parseQuickAdd)}
            busy={busy}
            effectiveCanWrite={effectiveCanWrite}
            unknown={unknown}
            writeState={write.state}
            onReconnect={(ev) => void session.reconnect(compactInput(ev))}
            onRetryParse={() => requestParse(title)}
            onStopWaiting={write.stopWaiting}
            onInList={() => {
              write.reset();
              clearLine();
            }}
            onAddAgain={(event) => submit(event, false, true)}
          />
        </form>
      </div>
      {showAdded && (
        <p className="tray-added-status" role="status">
          Task added
        </p>
      )}
    </section>
  );
}

export function TrayComposerApp({
  bridge,
  session,
  profiler,
  tray,
  initialTitle,
  initialParsedDraft,
  onClose,
  onHandoffToMain,
  onOpenMainForSignIn,
}: TrayComposerAppProps) {
  const trayBridge =
    tray ??
    (bridge as DesktopBridge & { readonly tray?: TrayComposerBridge }).tray;
  const sessionState = useSyncExternalStore(
    session.subscribe,
    session.getView,
    session.getView,
  );
  const rootRef = useRef<HTMLDivElement>(null);

  const closeComposer = useCallback(() => {
    if (onClose) void onClose();
    else if (trayBridge) void trayBridge.closeWindow();
    else if (typeof window !== "undefined") window.close();
  }, [onClose, trayBridge]);

  useHostSelection(bridge, session);
  useEffect(() => {
    void session.restore();
    return () => session.close();
  }, [session]);

  useEffect(() => {
    document.title = "Quick add — Todo";
    initSystemAppearance();
    const apply = (appearance: DesktopAppearance) => {
      document.documentElement.dataset.appearance = appearance;
    };
    const refreshAuth = () => session.handleExternalSignOut();
    const onFocus = () => {
      if (session.getView().kind === "signedOut") void session.restore();
    };
    const unsubs = [
      syncSystemAppearance(),
      trayBridge?.onAppearanceChanged?.(apply),
      bridge.diagnostics?.onAppearanceChanged(apply),
      trayBridge?.onAuthCleared?.(refreshAuth),
      bridge.diagnostics?.onAuthCleared(refreshAuth),
    ];
    window.addEventListener("focus", onFocus);
    return () => {
      for (const unsub of unsubs) unsub?.();
      window.removeEventListener("focus", onFocus);
    };
  }, [bridge, trayBridge, session]);

  useEffect(() => {
    if (
      sessionState.kind === "choosing" &&
      !sessionState.loading &&
      !sessionState.error &&
      sessionState.profiles.length > 0
    ) {
      const stored =
        browserSettingsStorage()?.getItem(DEFAULT_PROFILE_STORAGE_KEY) ?? null;
      const preferred =
        resolveDefaultProfileId(stored, sessionState.profiles) ||
        sessionState.profiles[0]?.id;
      if (preferred)
        session.choose(preferred as ProfileId, {
          input: "unknown",
          compact: true,
        });
    }
    const receipt = session.takeReceipt(sessionState);
    if (receipt) {
      rootRef.current?.getBoundingClientRect();
      commitLayout(
        receipt.interaction,
        receipt.failed ? "failed" : "completed",
      );
    }
  }, [session, sessionState]);

  useEffect(() => {
    if (sessionState.kind === "profile") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        closeComposer();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sessionState.kind, closeComposer]);

  return (
    <main ref={rootRef} className="tray-composer" aria-label="Quick add">
      {sessionState.kind === "profile" ? (
        <TrayQuickAddForm
          session={session}
          profiler={profiler}
          view={sessionState}
          initialTitle={initialTitle}
          initialParsedDraft={initialParsedDraft}
          onClose={closeComposer}
          onHandoffToMain={async (taskId, profileId) => {
            if (onHandoffToMain) await onHandoffToMain(taskId, profileId);
            else await trayBridge?.handoffToMain(taskId, profileId);
          }}
        />
      ) : (
        <TrayNonProfileCard
          sessionState={sessionState}
          onClose={closeComposer}
          onOpenMainForSignIn={() =>
            void (onOpenMainForSignIn
              ? onOpenMainForSignIn()
              : trayBridge?.openMainForSignIn())
          }
          onRetry={(ev) => session.retry(compactInput(ev))}
        />
      )}
    </main>
  );
}

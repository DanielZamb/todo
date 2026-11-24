import { createClientProfiler, type ProfileSnapshot } from "@todo/client-core";
import { DiagnosticRunId } from "@todo/profiler";
import { Button } from "@ui-sdk/react/button";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type DesktopBridge, wideWindowWidth } from "../desktop/bridge.ts";
import { AccessPane, SignIn } from "./session/access.tsx";
import { createDesktopSession } from "./session/session.ts";
import {
  commitLayout,
  inputKind,
  type ShellProfiler,
} from "./shell/interaction.ts";
import type { Task } from "./tasks/commands.ts";
import { TaskWorkspace } from "./tasks/workspace.tsx";

export type DesktopSession = ReturnType<typeof createDesktopSession>;
type ProfileId = ProfileSnapshot["profile_id"];

export function DesktopApp({
  bridge,
  session,
  profiler,
}: {
  bridge: DesktopBridge;
  session: DesktopSession;
  profiler?: ShellProfiler;
}) {
  const state = useSyncExternalStore(session.subscribe, session.getView);
  const root = useRef<HTMLDivElement>(null);
  const [transferred, setTransferred] = useState<{
    readonly profile: ProfileId;
    readonly task: Task["id"];
  }>();
  useEffect(() => {
    void session.restore();
    return session.close;
  }, [session]);

  useLayoutEffect(() => {
    const receipt = session.takeReceipt(state);
    if (!receipt) return;
    root.current?.getBoundingClientRect();
    commitLayout(receipt.interaction, receipt.failed ? "failed" : "completed");
  }, [session, state]);

  function source(event: Event | undefined) {
    return {
      input: inputKind(event),
      compact: matchMedia(`(width < ${wideWindowWidth}px)`).matches,
    };
  }

  const signOut = (event: Event) => {
    void session.signOut(source(event));
  };
  const leave = (
    <Button
      className="access-secondary"
      disabled={state.signingOut}
      onClick={(event) => signOut(event.nativeEvent)}
    >
      {state.signOutError ? "Retry sign-out" : "Sign out"}
    </Button>
  );
  const signOutStatus = state.signingOut ? (
    <p role="status">Signing out…</p>
  ) : state.signOutError ? (
    <p role="alert">{state.signOutError}</p>
  ) : null;
  const retry = (
    <Button onClick={(event) => session.retry(source(event.nativeEvent))}>
      Retry connection
    </Button>
  );

  function page() {
    switch (state.kind) {
      case "starting":
        return (
          <AccessPane title="Todo">
            <p role="status">Checking for a saved credential…</p>
          </AccessPane>
        );
      case "signedOut":
        if (state.clearRequired)
          return (
            <AccessPane title="Signed out">
              <p role="alert">{state.error}</p>
              {leave}
            </AccessPane>
          );
        return (
          <SignIn
            busy={state.busy}
            error={state.error}
            submit={(method, value, event) => {
              void session.signIn(method, value, source(event));
            }}
          />
        );
      case "unavailable":
        return (
          <AccessPane title="Todo is unavailable">
            <p role="alert">{state.error}</p>
            {signOutStatus}
            {retry}
            {state.canSignOut && leave}
          </AccessPane>
        );
      case "choosing":
        return (
          <AccessPane
            title={
              state.loading && state.profiles.length === 0
                ? "Connecting to Todo"
                : "Choose a Profile"
            }
          >
            {state.loading && <p role="status">Loading Profile…</p>}
            {state.error && <p role="alert">{state.error}</p>}
            {signOutStatus}
            {state.profiles.length > 0 ? (
              <div className="access-profiles">
                {state.profiles.map(({ id, name }) => (
                  <Button
                    key={id}
                    onClick={(event) =>
                      session.choose(id, source(event.nativeEvent))
                    }
                  >
                    {profileLabel(state.profiles, id, name)}
                  </Button>
                ))}
              </div>
            ) : (
              !state.loading && (
                <p>No Profiles are available to this credential.</p>
              )
            )}
            {leave}
          </AccessPane>
        );
      case "profile":
        return (
          <TaskWorkspace
            key={state.snapshot.profile_id}
            bridge={bridge}
            session={session}
            profiler={profiler}
            state={state}
            initialSelected={
              transferred?.profile === state.snapshot.profile_id
                ? transferred.task
                : undefined
            }
            onConsumeInitialSelected={() => setTransferred(undefined)}
            onOpenTransferredTask={(profile, task, event) => {
              setTransferred({ profile, task });
              session.choose(profile, source(event));
            }}
          />
        );
    }
  }
  return <div ref={root}>{page()}</div>;
}

function profileLabel(
  profiles: readonly { id: string; name: string }[],
  id: string,
  name: string,
) {
  return profiles.filter((profile) => profile.name === name).length > 1
    ? `${name} (${id})`
    : name;
}

export default function App() {
  const [{ session, profiler }] = useState(() => {
    const profiler = createClientProfiler({
      run: {
        run_id: DiagnosticRunId.make(crypto.randomUUID()),
        process_role: "electron.renderer",
        build_id: "dev",
        contract_id: "unknown",
        mode: "unknown",
        input_kind: "unknown",
        workload: "unknown",
      },
      observe: (detail) => {
        window.dispatchEvent(new CustomEvent("todo:diagnostic", { detail }));
      },
    });
    return { session: createDesktopSession(window.todo, profiler), profiler };
  });
  return (
    <DesktopApp bridge={window.todo} session={session} profiler={profiler} />
  );
}

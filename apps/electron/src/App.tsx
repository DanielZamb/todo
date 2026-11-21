import { createClientProfiler } from "@todo/client-core";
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
import { Shell } from "./shell/shell.tsx";
import { TaskIdentity } from "./shell/task-id.tsx";

export type DesktopSession = ReturnType<typeof createDesktopSession>;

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
      onClick={(event) => signOut(event.nativeEvent)}
    >
      Sign out
    </Button>
  );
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
      case "profile": {
        const { snapshot, profiles } = state;
        const name = snapshot.catalog.profile.name;
        const connectionStatus = (
          <div className="access-connection">
            {state.reconnecting && <p role="status">Reconnecting…</p>}
            {state.connectionError && (
              <p role="alert">{state.connectionError}</p>
            )}
            {state.recovery && (
              <>
                <p role="status">{state.recovery.reason}</p>
                {state.recovery.recovery.task && (
                  <Button onClick={session.openHistory}>Open History</Button>
                )}
              </>
            )}
            {state.history?.kind === "loading" && (
              <p role="status">Loading History…</p>
            )}
            {state.history?.kind === "failed" && (
              <p role="alert">Could not load History.</p>
            )}
            {state.history?.kind === "loaded" && (
              <section aria-label="History">
                <ul>
                  {state.history.entries.map(({ seq, event, outcome }) => (
                    <li key={seq}>
                      {seq} · {event.kind} · {outcome}
                    </li>
                  ))}
                </ul>
                {state.history.entries.length === 0 && (
                  <p>No History entries.</p>
                )}
              </section>
            )}
          </div>
        );
        return (
          <Shell
            focusOnMount
            setCompact={bridge.setCompact}
            profiler={profiler}
            profile={{
              name,
              profiles: profiles.map(({ id, name }) => ({
                id,
                name: profileLabel(profiles, id, name),
                select: (event) => session.choose(id, source(event)),
                disabled: id === snapshot.profile_id,
              })),
              actions: [],
              signOut: {
                id: "session-sign-out",
                name: "Sign out",
                select: signOut,
              },
            }}
            planning={(view) => ({
              actions: (
                <Button
                  className="shell-control"
                  disabled={state.reconnecting}
                  onClick={(event) =>
                    session.reconnect(source(event.nativeEvent))
                  }
                >
                  Reconnect
                </Button>
              ),
              status: connectionStatus,
              list: snapshot.catalog.views[view]
                .flatMap((group) => group.task_ids)
                .map((id) => {
                  const task = snapshot.tasks.get(id);
                  return (
                    task && (
                      <article key={id} className="access-task">
                        <h2>{task.title}</h2>
                        <TaskIdentity
                          id={id}
                          copyText={bridge.copyText}
                          profiler={profiler}
                        />
                      </article>
                    )
                  );
                }),
            })}
          />
        );
      }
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

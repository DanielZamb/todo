import { createClientProfiler } from "@todo/client-core";
import { type DiagnosticEvent, DiagnosticRunId } from "@todo/profiler";
import { createAgent } from "@ui-sdk/react/agent";
import { Button } from "@ui-sdk/react/button";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import "../../../src/index.css";
import {
  DescriptionMatch,
  MatchText,
} from "../../../src/search/match-text.tsx";
import { TaskSearch } from "../../../src/search/task-search.tsx";
import type { CatalogSearchResult } from "../../../src/search/use-search-results.ts";
import { SignIn } from "../../../src/session/access.tsx";
import { createDesktopSession } from "../../../src/session/session.ts";
import type { ShellInteraction } from "../../../src/shell/interaction.ts";
import type { PlanningOrder } from "../../../src/shell/navigation.tsx";

const events: DiagnosticEvent[] = [];
const profiler = createClientProfiler({
  run: {
    run_id: DiagnosticRunId.make(crypto.randomUUID()),
    process_role: "electron.renderer",
    build_id: "dev",
    contract_id: "unknown",
    mode: "full",
    input_kind: "unknown",
    workload: "warm",
  },
  observe: (event) => events.push(event),
});
const session = createDesktopSession(window.todo, profiler);
Object.assign(window, { searchProof: { agent: createAgent(), events } });

function Results({ result }: { result: CatalogSearchResult }) {
  const byId = new Map(result.tasks.map((task) => [task.id, task]));
  if (!byId.size) return <p>No Tasks match.</p>;
  return result.groups.map(({ name, task_ids }) => {
    if (!task_ids.length) return null;
    return (
      <section aria-label={name} key={name}>
        <h2>{name}</h2>
        <ul>
          {task_ids.map((id) => {
            const task = byId.get(id);
            if (!task) return null;
            return (
              <li key={id} data-task-id={id} data-version={task.version}>
                <MatchText
                  text={task.title}
                  field="title"
                  matches={task.search_matches}
                />
                <DescriptionMatch task={task} />
                <span>
                  {task.id} · Version {task.version}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    );
  });
}

function Fixture() {
  const state = useSyncExternalStore(session.subscribe, session.getView);
  const [view, setView] = useState<"all" | "today">("all");
  const [order, setOrder] = useState<PlanningOrder>("planning");
  const [interaction, setInteraction] = useState<ShellInteraction>();
  useEffect(() => {
    void session.restore();
    return session.close;
  }, []);

  if (state.kind === "signedOut")
    return (
      <SignIn
        busy={state.busy}
        error={state.error}
        submit={(method, value) =>
          session.signIn(method, value, { input: "keyboard", compact: false })
        }
      />
    );
  if (state.kind !== "choosing" && state.kind !== "profile")
    return <p role="status">Connecting to Todo…</p>;
  return (
    <main>
      {state.profiles.map(({ id, name }) => (
        <Button
          key={id}
          onClick={() =>
            session.choose(id, { input: "pointer", compact: false })
          }
        >
          {name}
        </Button>
      ))}
      {state.kind === "profile" && (
        <>
          {(["all", "today"] as const).map((name) => (
            <Button
              key={name}
              disabled={view === name}
              onClick={() => {
                setInteraction(
                  profiler.startInteraction({
                    inventory_id: "I04",
                    subtype: "viewSwitch",
                  }),
                );
                setView(name);
              }}
            >
              {name === "all" ? "All tasks" : "Today"}
            </Button>
          ))}
          <TaskSearch
            queryTasks={session.queryTasks}
            snapshot={state.snapshot}
            view={view}
            order={{ value: order, select: setOrder }}
            compact={false}
            profiler={profiler}
            viewInteraction={interaction}
            renderResults={(result) => <Results result={result} />}
          />
        </>
      )}
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing fixture root.");
createRoot(root).render(<Fixture />);

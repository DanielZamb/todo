import { createClientProfiler } from "@todo/client-core";
import { ProjectSummary } from "@todo/contract";
import { type DiagnosticEvent, DiagnosticRunId } from "@todo/profiler";
import { createAgent } from "@ui-sdk/react/agent";
import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../../src/index.css";
import { HiddenValue } from "../../../src/shell/hidden-value.tsx";
import { Shell } from "../../../src/shell/shell.tsx";
import { TaskIdentity } from "../../../src/shell/task-id.tsx";
import "./fixture.css";

const events: DiagnosticEvent[] = [];
const profiler = createClientProfiler({
  run: {
    run_id: DiagnosticRunId.make(crypto.randomUUID()),
    process_role: "electron.renderer",
    build_id: "dev",
    contract_id: "unknown",
    mode: "unknown",
    input_kind: "unknown",
    workload: "empty",
  },
  observe: (event) => {
    events.push(event);
  },
});
const agent = createAgent();
Object.assign(window, { shellProof: { events, agent } });

const id = "c5c56f8d-a1cf-461b-bd5a-0ebc9a026bcb";
const projectDate = ProjectSummary.fields.created_at.make(
  "2026-10-26T12:00:00Z",
);
const website = ProjectSummary.make({
  id: ProjectSummary.fields.id.make("website"),
  profile_id: ProjectSummary.fields.profile_id.make("work"),
  name: "Website",
  created_at: projectDate,
  updated_at: projectDate,
  open_task_count: 1,
});

function Fixture() {
  const [profile, setProfile] = useState("Work");
  const [quick, setQuick] = useState(false);
  const [filter, setFilter] = useState(false);
  const [refuseCopy, setRefuseCopy] = useState(false);
  return (
    <Shell
      setCompact={window.todo.setCompact}
      profiler={profiler}
      profile={{
        id: profile === "Work" ? "work" : "personal",
        name: profile,
        profiles: [
          { id: "work", name: "Work", select: () => setProfile("Work") },
          {
            id: "personal",
            name: "Personal",
            select: () => setProfile("Personal"),
          },
        ],
        actions: [],
      }}
      counts={
        profile === "Work"
          ? { all: 1, today: 1, overdue: 0, scheduled: 1, inbox: 0 }
          : { all: 0, today: 0, overdue: 0, scheduled: 0, inbox: 0 }
      }
      projects={profile === "Work" ? [website] : []}
      planning={(view, compact) => ({
        eyebrow: "Monday, October 26",
        actions: (
          <Button
            onClick={() => setQuick(!quick)}
            aria-label="Quick add"
            className="fixture-quick-add"
          >
            {compact ? "+" : "+ Quick add"}
          </Button>
        ),
        toolbar: (
          <div className="fixture-toolbar">
            <Input
              className="fixture-search"
              type="search"
              placeholder="Search tasks"
              aria-label="Search tasks"
            />
            <Button onClick={() => setFilter(!filter)}>Filters</Button>
          </div>
        ),
        status: (
          <>
            {quick && <Input aria-label="Task title" />}{" "}
            {filter && (
              <Button onClick={() => setFilter(false)}>Close filters</Button>
            )}
          </>
        ),
        list:
          (view === "all" || view === "today" || view === "scheduled") &&
          profile === "Work" ? (
            <article className="fixture-row">
              <h2>Prepare release notes</h2>
              <TaskIdentity
                id={id}
                profiler={profiler}
                copyText={(value) => {
                  if (value !== id || refuseCopy)
                    return Promise.reject(new Error("Fixture copy refused"));
                  return window.todo.copyText(value);
                }}
              />
            </article>
          ) : null,
      })}
      settings={
        <div className="fixture-settings">
          <HiddenValue
            label="Fixture value"
            value={
              profile === "Work"
                ? "fixture-hidden-value"
                : "fixture-hidden-replacement"
            }
          />
          <Button onClick={() => setProfile("Personal")}>
            Replace fixture value
          </Button>
          <Button onClick={() => setRefuseCopy(true)}>
            Refuse fixture copy
          </Button>
        </div>
      }
    />
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Fixture root missing");
createRoot(root).render(<Fixture />);

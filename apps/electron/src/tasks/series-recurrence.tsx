import type { SeriesRule } from "@todo/contract";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
import { type ReactNode, useRef, useState } from "react";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { useTaskReceipt } from "./receipt.ts";
import { TaskTimeValue } from "./task-time-value.tsx";
import { taskInteraction } from "./task-write.ts";
import "./series-recurrence.css";

function repeatLabel(rule: string) {
  if (rule === "FREQ=DAILY") return "Daily";
  if (rule === "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR") return "Weekdays";
  if (
    /^FREQ=WEEKLY;BYDAY=(MO|TU|WE|TH|FR|SA|SU)(,(MO|TU|WE|TH|FR|SA|SU))*$/u.test(
      rule,
    )
  )
    return "Weekly on chosen days";
  if (/^FREQ=MONTHLY;BYMONTHDAY=([1-9]|[12]\d|3[01])$/u.test(rule))
    return "Monthly by date";
  if (/^FREQ=MONTHLY;BYDAY=(-1|[1-4])(MO|TU|WE|TH|FR|SA|SU)$/u.test(rule))
    return "Monthly by position";
  return "Custom rule";
}

export function SeriesRecurrence({
  date,
  rule,
  returnFocus,
  profiler,
}: {
  date: ReactNode;
  rule?: SeriesRule;
  returnFocus: () => HTMLElement | null;
  profiler?: ShellProfiler;
}) {
  const [openSeries, setOpenSeries] = useState<SeriesRule["id"] | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const { surface, receipt } = useTaskReceipt<HTMLDivElement>();
  if (openSeries !== null && openSeries !== rule?.id) setOpenSeries(null);

  const recurrence = rule?.recurrence;
  const label = recurrence && repeatLabel(recurrence.rrule);
  return (
    <Dialog
      open={rule !== undefined && openSeries === rule.id}
      onOpenChange={(open, details) => {
        const interaction = taskInteraction(
          profiler,
          { inventory_id: "I17", subtype: open ? "openSeries" : "closeSeries" },
          details.event,
        );
        if (interaction)
          receipt.current = { interaction, outcome: "completed" };
        setOpenSeries(open ? (rule?.id ?? null) : null);
      }}
    >
      {label ? (
        <div className="series-recurrence-value" ref={surface}>
          <div className="series-recurrence-summary">
            {date}
            <span>{label}</span>
          </div>
          <DialogTrigger
            ref={trigger}
            type="button"
            className="shell-control"
            aria-label="Recurrence"
            title="View recurrence"
          >
            <Icon name="forward" />
          </DialogTrigger>
        </div>
      ) : (
        (date ?? "Once")
      )}
      <DialogBackdrop />
      <DialogContent
        className="series-recurrence-dialog"
        initialFocus="content"
        finalFocus={() => trigger.current ?? returnFocus()}
      >
        <header>
          <DialogTitle>Series recurrence</DialogTitle>
          <DialogDescription>Read only</DialogDescription>
        </header>
        {recurrence && (
          <dl>
            <div>
              <dt>Repeat</dt>
              <dd>{label}</dd>
            </div>
            <div>
              <dt>Series start</dt>
              <dd>
                <TaskTimeValue value={recurrence.dtstart} />
              </dd>
            </div>
            <div className="series-recurrence-rule">
              <dt>RFC 5545</dt>
              <dd>
                <code>{recurrence.rrule}</code>
              </dd>
            </div>
            {recurrence.exdate.length > 0 && (
              <div>
                <dt>Excluded</dt>
                <dd>
                  <ul>
                    {recurrence.exdate.map((time) => (
                      <li key={time.kind === "date" ? time.date : time.utc}>
                        <TaskTimeValue value={time} />
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            )}
          </dl>
        )}
        {label === "Custom rule" && (
          <section aria-label="Rhythm">
            <h3>Rhythm</h3>
            <p>A custom rule, shown as it falls.</p>
          </section>
        )}
        <footer>
          <DialogClose className="shell-control">Close</DialogClose>
        </footer>
      </DialogContent>
    </Dialog>
  );
}

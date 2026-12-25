import { useEffect, useRef } from "react";
import type { Task } from "./commands.ts";
import {
  type EditorAction,
  type EditorDraft,
  fieldsDirty,
} from "./task-editor-state.ts";
import { isUncertain, type WriteState } from "./task-write.ts";

/**
 * Goes on after a lost answer once a higher Version of the Task arrived. The action that was tried is over, and fields
 * that the Task holds now were saved; what differs stays a draft on the Version it started from.
 */
export function useVersionSettles({
  state,
  task,
  fields,
  dispatch,
  forgetAttempt,
}: {
  readonly state: WriteState;
  readonly task: Task;
  readonly fields: EditorDraft | undefined;
  readonly dispatch: (action: EditorAction) => void;
  readonly forgetAttempt: () => void;
}) {
  const waited = useRef(false);
  const uncertain = isUncertain(state);
  useEffect(() => {
    if (!uncertain && waited.current) {
      forgetAttempt();
      if (fields && !fieldsDirty({ base: task, values: fields.values }))
        dispatch({ type: "savedFields" });
    }
    waited.current = uncertain;
  });
}

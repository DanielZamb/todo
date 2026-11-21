import { homedir } from "node:os";
import { join } from "node:path";
import { CONTRACT_ID } from "@todo/contract";
import { startRecorder } from "@todo/profiler/recorder";
import type { initializeEngine } from "./initialize-engine.ts";

export function initializeRecording(
  entry: URL,
  build: string,
  { engine, engineSpan }: ReturnType<typeof initializeEngine>,
  taskDatabase = join(homedir(), ".todo", "todo.db"),
) {
  try {
    const recorder = startRecorder({
      entry,
      build,
      engine,
      taskDatabase,
      contractId: CONTRACT_ID,
    });
    const startup = engineSpan && recorder.observe(engineSpan);
    return { recorder, startup };
  } catch {
    return null;
  }
}

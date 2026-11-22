import type { authWindow } from "./auth-window.ts";

type Win = Awaited<ReturnType<typeof authWindow>>;

// Opens the open Task's full History view, the way candidate 16 reaches it (DESIGN.md): Wide chooses the History tab, which
// reads the entries, then the arrow at the end of the tab strip; Compact presses the History row of More about this Task.
// Choosing the tab again is a no-op, so the helper can run twice in a row.
export async function openHistoryView(win: Win, mode: "full" | "compact") {
  if (mode === "compact") {
    await win.click("button", "History");
    return;
  }
  await win.click("tab", "History");
  await win.click("button", "Open History view");
}

// Leaves the History tab for Attachments: the tab releases the entries it read, which cancels a read still in flight.
export async function leaveHistoryTab(win: Win) {
  await win.click("tab", "Attachments");
}

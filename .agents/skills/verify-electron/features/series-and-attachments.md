# Series recurrence and Attachments

Series recurrence and Attachments let the user configure daily/weekly/monthly/yearly or custom RRULE schedules, skip Occurrences, attach files/URLs/clipboard images to Tasks, and open/reveal attachments under desktop security policy.

## Sub-features

- `series-create-edit` attaches a new Series (`Create Series`), toggles weekday/interval presets (`Series recurrence`), and saves with expected Version (`Save Series`).
- `series-skip` skips the current active Occurrence (`Skip Occurrence`) to materialize its successor.
- `series-custom-readonly` renders custom `COUNT`/`UNTIL` rules as `RFC 5545 · Read only` while keeping `Skip Occurrence` enabled.
- `attachments-manage` attaches links (`Add link or file…`), files (multi-file chooser / `Batch attach…`), and pasted images (`Cmd+V` W3C clipboard), and labels/removes attachments.
- `attachments-desktop-policy` routes `.md`/`.MD` attachments to Obsidian (`md.obsidian`) with system-default fallback, opens links externally, reveals files in Finder, and refuses unsafe paths.

## How to get to it (user POV)

- Inside `Edit task`, click `Recurrence` to open `dialog` `Create Series` or `Series recurrence`.
- Inside `Edit task`, select the `Attachments` tab, click `Add link or file…` or `Batch attach…`, or paste an image while Attachments is focused.

## Driving it with verify-electron

Preconditions:

- Signed in on `All tasks` with Tasks covering non-recurring, preset-editable recurring, and custom `COUNT`/`UNTIL` recurring Series.

- **Create and save Series.** Open a standalone Task, click `Recurrence`, verify `dialog` `Create Series`, click `Create Series`, verify dialog closes and `.series-recurrence-summary` updates; on an editable Series, toggle weekday button `Tue` and click `Save Series`.
- **Skip Occurrence and verify custom read-only rule.** Open a custom `COUNT`/`UNTIL` Series task, click `Recurrence`, assert `RFC 5545 · Read only` and `"This custom rule is preserved. Preset editing is unavailable."` while `Save Series` is disabled, then click `Skip Occurrence` and confirm successor generation via server readback.
- **Attach link and batch attach.** Select tab `Attachments`, click `Add link or file…`, fill `URL` with `"https://example.com/notes.md"`, click `Attach`, verify tab counter increments (`Attachments 2`); open `Batch attach…`, add `"https://example.com/batch.md"`, verify `Preview` appears, then close.
- **Desktop shell attachment policy (sandboxed stub).** In `--scratch` runs (`TODO_STUB_OS_SHELL`), verify `desktop-shell-action` records hash receipts; for real Obsidian (`md.obsidian`), Finder reveal, and clipboard `Cmd+V` image paste on macOS, follow `docs/units/M8-5-checklist.md`.

## Gotchas

- Skip waits for the HTTP response carrying the Occurrence's reviewed `from_version` before updating; never assert successor existence before the dialog closes.
- Saving a Series with an open stale Task editor fails with `409 Conflict` unless the user resolves or reloads the current Version (`P1-6886134b`).
- Unsafe paths (`.sh`, `.app`, symlink escapes outside `<attachmentsRoot>`, `file:///etc/passwd`, `https://user:pass@example.com/`) are blocked in `desktop/asset-policy.ts` before any OS opener runs.

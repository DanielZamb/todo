# 0031. What "private" means on Windows

Status: proposed, 2026-12-24

## Context

[ADR-0030](0030-cross-platform-sqlite-sidecar.md) made the server and CLI run natively on Windows and scoped every mode and uid guard to POSIX. On Windows that left nothing in their place. Bun and Node report uid 0 and mode 0666 for every file there, and ignore the mode given to `mkdir` and `open`, so a new folder takes whatever its parent grants. What was measured on Windows 11 with Bun 1.4.5:

- The user temp folder, and any folder made by hand outside the user's own, may grant other accounts access. The Store, Snapshots, Attachments, the Cursor key and CLI Sessions were created and read there without a check.
- The provisioning pipe's name was a hash of the database path. Any account can compute it, create the pipe first and be handed the Owner's passphrase.
- The CLI's Session lock was a file made with `wx`. A killed CLI left it behind and every later login or logout was refused.
- `fsync` of a folder or of a read-only handle, `flock`, SQLite's `unix-none` VFS, and a rename onto a file that another process has open all fail.
- Windows reads the home folder from `USERPROFILE`, never `HOME`.

## Decision

- One package, `@todo/private-files`, says what private means. On macOS and Linux it is the uid and mode bits, unchanged. On Windows it is the access list, read and written through `bun:ffi`: a path is private when it grants access to nobody but the user, SYSTEM and Administrators. The Store, the migrator, the recorder, the Cursor key, provisioning and CLI Sessions all use it.
- A folder the product creates is private from its first instant. An existing database folder that lets others in is refused, as a 0755 one is on macOS. The CLI's Session folder, which holds only Sessions, is closed instead, because ADR-0030 builds created it open.
- The provisioning pipe gets a new random name at each start. The server writes it to `<database>.sock`, a private file, and clients read it there. A missing file, or one that names no pipe of ours, means that no server is running.
- Locks on Windows are `LockFileEx` on a file that stays. The system drops a dead process's lock.
- An Attachment path may be `C:\…` or `C:/…`. A `\\server` path is refused, because opening it sends the Owner's credentials to that server. The desktop app also refuses the types Windows runs when opened, and names Windows reads as another file (a trailing dot or space, an alternate stream).
- `scripts/check-structure.ts` refuses a child-process environment that sets `HOME` without `USERPROFILE`.

## Rejected

- Trusting the user's profile folder to be private: `TODO_DB` can be anywhere, and the temp folder is not.
- `icacls` in the product: a process per check, and output in the system's language.
- An access list on the pipe alone: Node and Bun cannot set one, and it would not stop another account from creating the pipe first.

## Consequences

- The server, the CLI and the desktop app must be updated together on Windows. An ADR-0030 client cannot reach a newer server, or the reverse, and a running server must be restarted.
- Electron's main process runs on Node, which has no `bun:ffi`, so it cannot use this package. Its own files stay in `userData`, inside the user's profile, and its Session is encrypted by the system.
- If the server is killed, `<database>.sock` stays and names a pipe nobody serves. Only the user could read that name, so only a process of the user could claim it.
- The managed server is a macOS LaunchAgent and has no Windows form yet.

# 0032. A Remote host is reached by an ordered list of Routes

Status: proposed, 2026-12-24

## Context

The owner uses Todo from a Mac and a Windows computer and wants one set of Tasks. The server is the only process that opens the database ([ADR-0002](0002-server-is-the-only-gateway.md)), it listens only on loopback, and every client goes through client-core ([ADR-0008](0008-headless-client-core.md), [ADR-0017](0017-cli-through-client-core.md)). At home the host has a LAN address. Elsewhere it is reachable through Tailscale.

The contract has no idempotency key for a request. A repeated create makes a second Task unless it carries an external id.

## Decision

- One computer keeps the database. The others store it as a Remote host: a name and up to eight Routes in order. client-core owns the list format, the address rules and the choice of Route; the CLI and the desktop app each store their own list and credentials.
- A Route is chosen by asking `GET /health` on all of them at once, without a credential. The highest one that answers with contract major 1 wins. A lower one is used after a short wait, and the one that worked last time waits less.
- While requests are open, the ladder looks at the Route in use every 10 seconds. It leaves one that stopped answering and returns to a higher one that answers again. Open Patch streams resume from their Cursor.
- A request moves to the next Route only when it certainly never reached the host. A write whose answer was lost stays `write_outcome_unknown`, as on one computer. The expected Version travels unchanged, so a stale edit is a Conflict on every Route.
- Plain HTTP is allowed for loopback, LAN and tailnet addresses, never for a public one. A plain HTTP address proves nothing about who answers, so its build must equal the build last confirmed over HTTPS, when the host has an HTTPS Route. The Owner passphrase is sent only over a Route that proves its host, when there is one.
- `TODO_ALLOWED_HOSTS` stays the only way to let other host names in. Entries may be written with a scheme or a port, and `*.<domain>` allows the names below a domain. An entry that names no host stops the server at startup.
- Provisioning, Profile creation and the profiler stay on the host.

## Rejected

- Binding the server to the LAN: it would put the sign-in on every network the computer joins. A forwarder on the host is a choice the owner makes for one address.
- Sending a lost write again after a check: the client cannot tell a write that was refused from one that is still running.
- Copying the database between computers, or a shared copy in a file-sync service: two writers, against ADR-0002 and [ADR-0018](0018-wal-primitive.md).
- One Route at a time, chosen by hand: the Mac changes networks several times a day.

## Consequences

- Without a Route there are no Tasks. A copy for reading offline is a separate decision.
- After the host is updated, its LAN Route is refused until an HTTPS Route has confirmed the new build once.
- A LAN Route is not encrypted. The CLI says so when one is added.
- A later kind of Route, such as Cloudflare Tunnel, adds a kind in `remote-address.ts` and what its requests need in the ladder's transport.

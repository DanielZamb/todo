# 0032. A Remote host is reached by an ordered list of Routes

Status: accepted, 2026-12-24. Amended 2026-12-25: the host id, the retry rules, the heartbeat, the limits on what a host may send, and the profiler behind a forwarder.

## Context

The owner uses Todo from a Mac and a Windows computer and wants one set of Tasks. The server is the only process that opens the database ([ADR-0002](0002-server-is-the-only-gateway.md)), it listens only on loopback, and every client goes through client-core ([ADR-0008](0008-headless-client-core.md), [ADR-0017](0017-cli-through-client-core.md)). At home the host has a LAN address. Elsewhere it is reachable through Tailscale.

The contract has no idempotency key for a request. A repeated create makes a second Task unless it carries an external id.

## Decision

- One computer keeps the database. The others store it as a Remote host: a name and up to eight Routes in order. client-core owns the list format, the address rules and the choice of Route; the CLI and the desktop app each store their own list and credentials.
- A Route is chosen by asking `GET /health` on all of them at once, without a credential. The highest one that answers with contract major 1 wins. A lower one is used after a short wait, and the one that worked last time waits less. A Route that passes this check and then fails requests, twice in two minutes or once by running out of time, comes last for 60 seconds. It is still used when no other Route answers. A failed check ends that time at once, so a LAN that went away is used again as soon as it is back.
- While requests are open, the ladder looks at the Route in use every 10 seconds. It leaves one that stopped answering and returns to a higher one that answers again. Open Patch streams resume from their Cursor. The server sends a comment on every Patch stream each 15 seconds and says so in `X-Todo-Stream-Heartbeat-Seconds`; a client that saw the header opens the stream again after twice that time without a byte, and never later than 30 seconds. A stream with a heartbeat header that cannot be read is a failed Route; one without the header comes from an older server and may stay silent. One event may hold up to 64 MiB, so that a host cannot fill the memory of a client. A stream that ends before it lasted 5 seconds is opened again at once the first time and then after a delay that doubles from 250 milliseconds up to 5 seconds, also when the server answered with a Bootstrap or a Reset. An answer has 15 seconds to begin, more for uploads and for work on the whole database.
- A read may be asked again on another Route. A write moves to the next Route only when it certainly never reached the host; once it was sent and its answer is lost, unreadable or not from Todo, it stays `write_outcome_unknown`, as on one computer. The sign-in moves only between Routes that prove their host. The expected Version travels unchanged, so a stale edit is a Conflict on every Route.
- Plain HTTP is allowed for loopback, LAN and tailnet addresses, never for a public one. A plain HTTP address proves nothing about who answers. The server therefore keeps a random host id, a UUID, beside its database and names it in `/health`, and a plain HTTP LAN or tailnet address must repeat the host id last confirmed over HTTPS, not more than two seconds before each request. A server without a host id must repeat the confirmed build. Until an HTTPS Route has confirmed the host once, such an address gets nothing. A host that has no HTTPS Route at all is the exception: nothing can confirm it, so its addresses are used as they are. A 401 from it counts only when an HTTPS Route of the host with the confirmed id agrees; an HTTPS Route that names another host is not shown the credential. The Owner passphrase is sent only over a Route that proves its host, when there is one.
- Plain HTTP requests never use a proxy from the environment, which would read the credential. HTTPS requests may.
- `TODO_ALLOWED_HOSTS` stays the only way to let other host names in. Entries may be written with a scheme or a port, and `*.<domain>` allows the names below a domain. An entry that names no host stops the server at startup.
- Provisioning, Profile creation and the profiler stay on the host. Provisioning and Profile creation go through a private socket that no Route reaches. The profiler answers over HTTP, so it is off, with a 403 that says why, while `TODO_ALLOWED_HOSTS` names any host.
- A window of the desktop app reads the credential of the host in use before it sends anything. The main process refuses requests from a window that last read the credential of another host.

## Rejected

- Binding the server to the LAN: it would put the sign-in on every network the computer joins. A forwarder on the host is a choice the owner makes for one address.
- Sending a lost write again after a check: the client cannot tell a write that was refused from one that is still running.
- Copying the database between computers, or a shared copy in a file-sync service: two writers, against ADR-0002 and [ADR-0018](0018-wal-primitive.md).
- Telling a forwarded request from a local one by its `Host`: `netsh portproxy` copies bytes to the loopback port and adds nothing. A caller on the LAN who writes `Host: localhost` sends exactly what a program on the host sends. Only a server that nobody else may reach can trust its loopback address.
- One Route at a time, chosen by hand: the Mac changes networks several times a day.

## Consequences

- Without a Route there are no Tasks. A copy for reading offline is a separate decision.
- After an update the host keeps its id, so its LAN Route keeps working. It is refused after the database was replaced by one with another id, until an HTTPS Route has confirmed that one.
- The first connection to a host with an HTTPS Route needs that Route. A host with only plain HTTP Routes works, and nothing notices when another computer answers there.
- The host id stops accidents, such as another computer that has the address on another network. It is public, so it does not stop somebody on the LAN who copies `/health` to collect a credential. The clients say so and recommend an Access Token there.
- To use the profiler on a host, start its server without `TODO_ALLOWED_HOSTS`. The other computers cannot reach it meanwhile.
- A forwarder must not be left running in front of a server without `TODO_ALLOWED_HOSTS`: the server then refuses the names of the other computers, but not one that calls itself `localhost`. Such a caller still needs a credential or the Owner passphrase for everything except `/health`.
- A LAN Route is not encrypted. The CLI and the desktop app say so.
- A later kind of Route, such as Cloudflare Tunnel, adds a kind in `remote-address.ts` and what its requests need in the ladder's transport.

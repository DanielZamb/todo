import type { ProfileId } from "@todo/domain";

/** How many open streams Diagnostics tracks at once. */
export const clientLimit = 512;

export type ClientKind = "electron" | "swiftui" | "cli" | "unknown";

/** The kind a client names in `x-todo-client`; anything else is `unknown`. */
export function clientKind(header: string | null | undefined): ClientKind {
  const value = header?.trim().toLowerCase();
  return value === "electron" || value === "swiftui" || value === "cli"
    ? value
    : "unknown";
}

export interface ClientRow {
  readonly id: number;
  readonly profile: ProfileId;
  readonly kind: ClientKind;
  /** Wall-clock milliseconds. */
  readonly connected_since: number;
  readonly last_event_id: string | null;
}

/**
 * The open event and Patch streams, at most 512. A stream is added when it is
 * opened and gone when it closes, so a closed stream never lingers. Candidate
 * 15 `store/diagnostics.ts:150-173`, `sse.ts:312-350`.
 */
export class ClientRegistry {
  private readonly clients = new Map<number, ClientRow>();
  private nextId = 0;
  constructor(private readonly now: () => number = Date.now) {}

  /** The id of the new client, or null when 512 are already open. */
  connect(
    profile: ProfileId,
    kind: ClientKind,
    lastEventId?: string | null,
  ): number | null {
    if (this.clients.size >= clientLimit) return null;
    const id = ++this.nextId;
    this.clients.set(id, {
      id,
      profile,
      kind,
      connected_since: this.now(),
      last_event_id: lastEventId ?? null,
    });
    return id;
  }
  /** The legacy stream delivered an event: its id is the client's last. */
  delivered(id: number | null, eventId: string) {
    if (id === null) return;
    const client = this.clients.get(id);
    if (client) this.clients.set(id, { ...client, last_event_id: eventId });
  }
  disconnect(id: number | null) {
    if (id !== null) this.clients.delete(id);
  }
  /** A restore replaced the database: no client's last event id means anything now. */
  clearCursors() {
    for (const [id, client] of this.clients)
      this.clients.set(id, { ...client, last_event_id: null });
  }
  list(): ClientRow[] {
    return [...this.clients.values()];
  }
}

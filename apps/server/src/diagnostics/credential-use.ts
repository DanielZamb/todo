/** How many credentials' last use the server remembers. */
export const credentialUseLimit = 512;

/**
 * When each credential last authenticated a request, for the 512 most recently
 * used. It is filled by the Store's `credentialUsed` listener, and a credential
 * that is no longer in force is dropped when Diagnostics is read. Candidate 15
 * `store/diagnostics.ts:143-149, 288-300`, which evicted the credential first
 * inserted; this evicts the one used longest ago, so a credential in use is
 * never the one to go.
 */
export class CredentialUse {
  private readonly times = new Map<string, number>();

  used(id: string, time: number) {
    this.times.delete(id);
    if (this.times.size >= credentialUseLimit) {
      const oldest = this.times.keys().next();
      if (!oldest.done) this.times.delete(oldest.value);
    }
    this.times.set(id, time);
  }

  lastUsed(id: string): number | null {
    return this.times.get(id) ?? null;
  }

  /**
   * Drops what is not in force. `inForce` is the credentials a read listed;
   * `complete` says that is all of them, since a list cut short cannot prove a
   * credential gone.
   */
  reconcile(inForce: Iterable<string>, complete: boolean) {
    if (!complete) return;
    const live = new Set(inForce);
    for (const id of [...this.times.keys()])
      if (!live.has(id)) this.times.delete(id);
  }

  get size() {
    return this.times.size;
  }
}

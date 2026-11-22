import type { GroupEvidence } from "../process-group.ts";
import {
  type SseOpen,
  type SseOptions,
  startSseConnection,
} from "../sse/connection.ts";

/**
 * What a rewrite session lends to its own SSE client: the scratch root and
 * environment it runs in, its sandbox profile (the one its server, its CLI and
 * its controls run under), the port its server listens on, its own lifetime
 * signal and the group evidence it reports to. Candidate 15's session lends the
 * same, so a Scenario drives a stream of either build through one Driver.
 */
export type RewriteSseParts = {
  readonly root: string;
  readonly env: Record<string, string>;
  readonly profile: string;
  readonly port: number;
  readonly signal: AbortSignal;
  readonly evidence: GroupEvidence;
  readonly trackCleanup: (closed: Promise<void>) => void;
};

/** Opens one stream under the session's own sandbox profile and group evidence. */
export function openRewriteSse(
  parts: RewriteSseParts,
  path: string,
  options: SseOptions | undefined,
  start: typeof startSseConnection = startSseConnection,
): Promise<SseOpen> {
  parts.signal.throwIfAborted();
  return start({ ...parts, path, options });
}

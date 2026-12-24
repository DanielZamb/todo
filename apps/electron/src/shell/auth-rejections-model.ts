import type { AuthRejection, AuthRejectionPage } from "@todo/contract";

export type RefusedAttempts = {
  readonly rows: readonly AuthRejection[];
  /** What the next older page asks for, or null when the oldest row is shown. */
  readonly nextBefore: number | null;
};

/**
 * The newest page over what is shown. Older pages stay when the two meet; when more was refused than one page holds, or a
 * restore went back in time, the page stands alone and the older ones are asked for again.
 */
export function withNewest(
  shown: RefusedAttempts | undefined,
  page: AuthRejectionPage,
): RefusedAttempts {
  const alone = { rows: page.rejections, nextBefore: page.next_before };
  const newest = shown?.rows[0]?.seq;
  if (!shown || newest === undefined) return alone;
  const meets = page.rejections.findIndex(({ seq }) => seq === newest);
  if (meets < 0) return alone;
  if (meets === 0) return shown;
  return {
    rows: [...page.rejections.slice(0, meets), ...shown.rows],
    nextBefore: shown.nextBefore,
  };
}

/** An older page under what is shown; one that no longer follows it is dropped. */
export function withOlder(
  shown: RefusedAttempts,
  asked: number,
  page: AuthRejectionPage,
): RefusedAttempts {
  if (shown.nextBefore !== asked) return shown;
  return {
    rows: [...shown.rows, ...page.rejections],
    nextBefore: page.next_before,
  };
}

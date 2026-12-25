/** How long the server may work on an ordinary request before its answer must start. */
export const ordinaryAnswerSeconds = 15;
/** The same for a request that reads or copies the whole database or many Tasks. */
export const slowAnswerSeconds = 120;

const slowWrites =
  /^\/(?:snapshots(?:\/.*)?|profiles\/[^/]+(?:\/import|\/batch-edit|\/attachments\/batch|\/dependencies\/batch|\/tasks\/[^/]+\/(?:purge|move|copy))?)$/u;

/** Both sides use this, so that the client never waits for less than the server allows itself. */
export const answerSeconds = (method: string, pathname: string) =>
  method !== "GET" && method !== "HEAD" && slowWrites.test(pathname)
    ? slowAnswerSeconds
    : ordinaryAnswerSeconds;

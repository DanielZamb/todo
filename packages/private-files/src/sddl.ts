// Reads the one question this package asks of a Windows security descriptor: can anyone but the Owner reach the
// file? It works on SDDL text, so the rule is tested on every platform; `windows.ts` fetches the text.

export interface Descriptor {
  readonly owner: string;
  /** `undefined` when the file has no DACL at all: everyone has full access. */
  readonly aces: readonly Ace[] | undefined;
}

export interface Ace {
  readonly type: string;
  readonly flags: string;
  readonly trustee: string;
}

/** Parses `O:<sid>...D:<flags>(ace)(ace)` as Windows writes it; anything else is `undefined`. */
export function parseDescriptor(sddl: string): Descriptor | undefined {
  const owner = /^O:(S-[0-9-]+|[A-Z]{2})/u.exec(sddl)?.[1];
  if (!owner) return undefined;
  const dacl = /D:([A-Z_]*)((?:\([^()]*(?:\([^()]*\)[^()]*)*\))*)/u.exec(
    sddl.slice(owner.length + 2),
  );
  if (!dacl || dacl[1]?.includes("NO_ACCESS_CONTROL"))
    return { owner, aces: undefined };
  const aces: Ace[] = [];
  for (const [, body = ""] of (dacl[2] ?? "").matchAll(
    /\(([^()]*(?:\([^()]*\)[^()]*)*)\)/gu,
  )) {
    const [type, flags, , , , trustee] = body.split(";");
    if (!type || flags === undefined || !trustee) return undefined;
    aces.push({ type, flags, trustee });
  }
  return { owner, aces };
}

const system = new Set(["SY", "S-1-5-18"]);
const administrators = new Set(["BA", "S-1-5-32-544"]);
const denies = new Set(["D", "OD", "XD"]);

/**
 * The Windows meaning of `0600` and `0700`: the Owner's account owns the file and every grant is to that account, to
 * SYSTEM or to the Administrators group. The last two are Windows's root, which POSIX mode bits do not keep out
 * either. An inherit-only grant to anyone else counts too: the next file in the folder would carry it.
 */
export function isPrivateDescriptor(sddl: string, userSid: string): boolean {
  const descriptor = parseDescriptor(sddl);
  if (!descriptor?.aces) return false;
  const isUser = (sid: string) =>
    sid === userSid || (sid === "LA" && /-500$/u.test(userSid));
  // An elevated process creates files that the Administrators group owns.
  if (!isUser(descriptor.owner) && !administrators.has(descriptor.owner))
    return false;
  return descriptor.aces.every(
    ({ type, flags, trustee }) =>
      denies.has(type) ||
      isUser(trustee) ||
      system.has(trustee) ||
      administrators.has(trustee) ||
      // OWNER RIGHTS is the owner checked above; CREATOR OWNER becomes whoever creates the child.
      trustee === "OW" ||
      trustee === "S-1-3-4" ||
      ((trustee === "CO" || trustee === "S-1-3-0") && flags.includes("IO")),
  );
}

/** A protected DACL: nothing inherited from the parent, and the same three accounts for everything inside. */
export const privateDescriptor = (userSid: string, directory: boolean) => {
  const flags = directory ? "OICI" : "";
  return `D:P${["SY", "BA", userSid]
    .map((sid) => `(A;${flags};FA;;;${sid})`)
    .join("")}`;
};

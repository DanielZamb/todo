/**
 * The host a Host header names, spelled one way: lowercase, without its port or the
 * final dot of a full DNS name, and an IPv6 address in its shortest form in brackets.
 * An empty string names no host.
 */
export function requestHost(header: string | undefined) {
  const match = /^(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(?::\d{1,5})?$/u.exec(
    (header ?? "").trim().toLowerCase(),
  );
  return canonicalHost(match?.[1] ?? "");
}

function canonicalHost(host: string) {
  if (!host.startsWith("[")) return host.replace(/\.$/u, "");
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return "";
  }
}

/**
 * Reads TODO_ALLOWED_HOSTS: a comma-separated list of the names and addresses under which
 * others reach this server. An entry may be copied as it was seen, with http(s)://, a port
 * or both; the port is not compared. `*.example.ts.net` allows every name below that domain.
 */
export function parseAllowedHosts(text: string | undefined) {
  const entries = (text ?? "").split(",").map((entry) => entry.trim());
  return new Set(
    entries.flatMap((entry, index) => {
      if (entry === "") return [];
      const host = allowedHost(entry.toLowerCase());
      if (host === undefined)
        throw new Error(
          `TODO_ALLOWED_HOSTS entry ${index + 1} must be a host name, an IP address or *.<domain>, such as 192.168.1.20 or host.example.ts.net.`,
        );
      return [host];
    }),
  );
}

function allowedHost(entry: string) {
  const bare = entry.replace(/^https?:\/\//u, "").replace(/\/$/u, "");
  const wildcard = bare.startsWith("*.");
  const name = wildcard ? bare.slice(2) : bare;
  // Only an IPv6 address has two colons, and people write it without brackets.
  const host = requestHost(
    !name.startsWith("[") && name.split(":").length > 2 ? `[${name}]` : name,
  );
  if (host === "" || host.startsWith(".")) return undefined;
  if (!wildcard) return host;
  // `*.com` would let in names that anybody can register.
  return /^[^.[]+(?:\.[^.]+)+$/u.test(host) && !/^[\d.]+$/u.test(host)
    ? `*.${host}`
    : undefined;
}

/** Whether the list names this host, itself or by a domain above it. */
export function allowsHost(allowed: ReadonlySet<string>, host: string) {
  if (allowed.has(host)) return true;
  for (
    let dot = host.indexOf(".");
    dot > 0 && !host.startsWith("[");
    dot = host.indexOf(".", dot + 1)
  )
    if (allowed.has(`*${host.slice(dot)}`)) return true;
  return false;
}

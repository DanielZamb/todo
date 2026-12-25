import {
  parseRemoteRoute,
  type RemoteHost,
  type RemoteHosts,
  type RouteDiagnostics,
  routeLabel,
} from "@todo/client-core";
import { Schema } from "effect";
import { formatLoginRecoveryCommand } from "./auth-recovery.ts";

const RouteAddress = {
  position: Schema.Int,
  url: Schema.String,
  kind: Schema.Literals(["loopback", "lan", "tailnet", "public"]),
  label: Schema.String,
};

/** A stored remote host. A credential is only ever reported as stored or not. */
export const RemoteView = Schema.Struct({
  name: Schema.String,
  selected: Schema.Boolean,
  credential_stored: Schema.Boolean,
  routes: Schema.Array(Schema.Struct(RouteAddress)),
});
export type RemoteView = typeof RemoteView.Type;

export const RemoteResponse = Schema.Struct({
  generated_at: Schema.String,
  remote: RemoteView,
});

export const RemoteListResponse = Schema.Struct({
  generated_at: Schema.String,
  selected: Schema.NullOr(Schema.String),
  remotes: Schema.Array(RemoteView),
});

export const RemoteUseResponse = Schema.Struct({
  generated_at: Schema.String,
  selected: Schema.NullOr(Schema.String),
});

export const RemoteRemoveResponse = Schema.Struct({
  generated_at: Schema.String,
  status: Schema.Literal("removed"),
  name: Schema.String,
});

export const RemoteStatusResponse = Schema.Struct({
  generated_at: Schema.String,
  name: Schema.String,
  active: Schema.NullOr(Schema.String),
  auth: Schema.Literals(["none", "unknown", "accepted", "rejected"]),
  problem: Schema.NullOr(Schema.String),
  routes: Schema.Array(
    Schema.Struct({
      ...RouteAddress,
      active: Schema.Boolean,
      state: Schema.Literals(["untried", "reachable", "failed"]),
      latency_ms: Schema.NullOr(Schema.Number),
      build: Schema.NullOr(Schema.String),
      code: Schema.NullOr(Schema.String),
      message: Schema.NullOr(Schema.String),
      avoided_until: Schema.NullOr(Schema.String),
    }),
  ),
});
export type RemoteStatus = typeof RemoteStatusResponse.Type;

export const remoteView = (
  { selected }: RemoteHosts,
  { name, routes }: RemoteHost,
  credential_stored: boolean,
): RemoteView => ({
  name,
  selected: selected === name,
  credential_stored,
  routes: routes.map((address, index) => {
    const route = parseRemoteRoute(address);
    return { position: index + 1, ...route, label: routeLabel(route) };
  }),
});

export const remoteStatus = (
  generated_at: string,
  name: string,
  { active, auth, routes }: RouteDiagnostics,
): Omit<RemoteStatus, "problem"> => ({
  generated_at,
  name,
  active,
  auth,
  routes: routes.map(({ check, avoided_until = null, ...route }) => ({
    ...route,
    state: check.state,
    latency_ms: check.state === "reachable" ? check.latency_ms : null,
    build: check.state === "reachable" ? check.build : null,
    code: check.state === "failed" ? check.code : null,
    message: check.state === "failed" ? check.message : null,
    avoided_until,
  })),
});

export const remoteOutput = ({
  name,
  selected,
  credential_stored,
  routes,
}: RemoteView) =>
  `## ${name}${selected ? " (default)" : ""}\n\n${routes
    .map(({ position, label, url }) => `${position}. ${label} ${url}`)
    .join(
      "\n",
    )}\n\n${credential_stored ? "A credential is stored." : `No credential is stored. Run todo login --remote ${name} --profile <a Profile on ${name}> or todo remote token ${name}.`}\n`;

export const remoteListOutput = (remotes: readonly RemoteView[]) =>
  remotes.length === 0
    ? "No remote hosts. Add one with todo remote add <name> <address>.\n"
    : remotes.map(remoteOutput).join("\n");

const authText = {
  unknown: "not checked",
  accepted: "accepted",
  rejected: "rejected; sign in again or store a new Access Token",
} as const;

export const remoteStatusOutput = (
  { name, auth, problem, routes }: RemoteStatus,
  profile: string,
) => {
  const active = routes.find((route) => route.active);
  return `${name}: ${active ? `connected over ${active.label}` : "not reachable"}\n${routes
    .map(
      ({
        position,
        label,
        url,
        state,
        latency_ms,
        message,
        avoided_until,
        active: used,
      }) =>
        `${position}. ${label} ${url} - ${
          state === "reachable"
            ? `reachable in ${latency_ms} ms${used ? ", in use" : ""}`
            : (message ?? "not tried")
        }${avoided_until === null ? "" : `; used last until ${avoided_until}, because it passed its check and failed requests`}`,
    )
    .join("\n")}\ncredential: ${
    auth === "none"
      ? `none is stored for Profile ${profile}; run ${formatLoginRecoveryCommand({ profile, remote: name })} or todo remote token ${name}`
      : authText[auth]
  }\n${problem === null ? "" : `problem: ${problem}\n`}`;
};

const guide = (
  purpose: string,
  synopsis: string,
  flags: readonly string[],
  output: string,
  examples: readonly string[],
) => ({ purpose, synopsis, flags, output, examples });

const lan = "http://192.168.1.20:4311";
const tailnet = "https://desk.example-tailnet.ts.net";
const remoteJson =
  "json returns generated_at and remote with name, selected, credential_stored and its routes in order of priority.";

export const remoteGuides = {
  remote: guide(
    "Use a Todo server on another computer over a LAN address, Tailscale Serve or both.",
    "todo remote <add|list|status|use|token|remove|route>",
    [],
    "Any command that reads or changes Tasks takes --remote <name>. Routes are tried in order: the first one that answers is used, and a later command returns to a higher one that answers again. A command that changed something says Saved on <name> on stderr, and with --format json its report has host, the name of the remote host.",
    [
      `todo remote add desk ${lan} ${tailnet}`,
      "todo remote status desk",
      "todo list --remote desk",
    ],
  ),
  "remote add": guide(
    "Store a remote host under a name, with its addresses in order of priority. Nothing is sent to the host yet.",
    "todo remote add <name> <address...> [--token-stdin] [--use] (also: todo remote link)",
    [
      "--token-stdin (default false, store an Access Token of the host from the first line of stdin)",
      "--use (default false, make this host the default of later commands)",
    ],
    `${remoteJson} An address is http://<host>:<port> on a LAN or tailnet, or https://<host>. Plain http:// to a public host is refused.`,
    [
      `todo remote add desk ${lan} ${tailnet}`,
      `printf '%s\\n' "$TODO_TOKEN" | todo remote add desk ${tailnet} --token-stdin --use`,
    ],
  ),
  "remote list": guide(
    "List the stored remote hosts and their routes. Nothing is sent and nothing is written.",
    "todo remote list",
    [],
    "json returns generated_at, selected (name or null) and remotes. A credential is reported only as stored or not.",
    ["todo remote list --format json"],
  ),
  "remote status": guide(
    "Ask every route of a remote host whether it answers, and whether the host accepts the stored credential. Nothing is written, except who the host is when an https:// route confirms that for a plain http:// route.",
    "todo remote status [<name>]",
    [],
    "json returns generated_at, name, active (the address that commands use, or null), auth (none, unknown, accepted or rejected), problem (text or null) and routes with state, latency_ms, build, code, message and avoided_until. Exits 1 when no route answers or the credential could not be checked, and 3 when it is rejected.",
    ["todo remote status desk", "todo remote status desk --format json"],
  ),
  "remote use": guide(
    "Choose the host that commands use when they name none. --remote, --db and TODO_DB still win.",
    "todo remote use <name> | todo remote use --clear",
    [
      "--clear (default false, use the server on this computer again; so does todo remote use local)",
    ],
    "json returns generated_at and selected (name or null).",
    ["todo remote use desk", "todo remote use --clear"],
  ),
  "remote token": guide(
    "Store an Access Token that the host issued. It serves every Profile it covers and replaces the stored one.",
    "todo remote token <name>",
    [],
    `${remoteJson} The token is read from a hidden prompt, or from the first line of stdin. Issue one on the host with todo token issue <name> --scope read-write, because a token only reads unless it is issued to write; todo logout --remote <name> forgets it here.`,
    [`printf '%s\\n' "$TODO_TOKEN" | todo remote token desk`],
  ),
  "remote remove": guide(
    "Forget a remote host, its routes and every credential stored for it here.",
    "todo remote remove <name> (also: todo remote unlink)",
    [],
    "json returns generated_at, status removed and name. An Access Token stays valid on the host until todo token revoke is run there.",
    ["todo remote remove desk"],
  ),
  "remote route": guide(
    "Change the routes of a stored remote host.",
    "todo remote route <add|remove|reorder>",
    [],
    "The first route has the highest priority. A route is named by its address or by its position in todo remote list.",
    ["todo remote route reorder desk 2 1"],
  ),
  "remote route add": guide(
    "Add a route to a remote host, last or at a position.",
    "todo remote route add <name> <address> [--position <number>]",
    ["--position <number> (default last, 1 is tried first)"],
    remoteJson,
    [`todo remote route add desk ${lan} --position 1`],
  ),
  "remote route remove": guide(
    "Remove one route. The only route of a host cannot be removed.",
    "todo remote route remove <name> <address|position>",
    [],
    remoteJson,
    ["todo remote route remove desk 2"],
  ),
  "remote route reorder": guide(
    "Put the routes in a new order. Name each one once, first the one to prefer.",
    "todo remote route reorder <name> <address|position...>",
    [],
    remoteJson,
    ["todo remote route reorder desk 2 1"],
  ),
} as const;

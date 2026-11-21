const session = "apps/electron/src/session/session.ts";
const client = "packages/client-core/src/client.ts";
const intents = "packages/client-core/src/intents.ts";
const endpoint = "apps/electron/desktop/endpoint.ts";

export const removals: readonly {
  name: string;
  source: string;
  marker: RegExp;
  substitute: string;
  witness: string;
  additionalWitnesses?: readonly string[];
}[] = [
  {
    name: "directory-authorization",
    source: session,
    marker:
      /\n {6}const directory = current.authority.setScope\(\{\n {8}credential: value,/u,
    substitute:
      "\n      const directory = current.authority.setScope({\n        credential: null,",
    witness: "scope",
  },
  {
    name: "store",
    source: session,
    marker: /await bridge.credential.store\(value\);/u,
    substitute: "",
    witness: "scope",
  },
  {
    name: "selection-id",
    source: session,
    marker: /\bselect\(id\);/u,
    substitute: "select(profiles[0]?.id ?? id);",
    witness: "scope",
  },
  {
    name: "clear-selected-view",
    source: session,
    marker:
      /publish\(\{ kind: "choosing", profiles, loading: true \}\);\n {4}const credential/u,
    substitute: "const credential",
    witness: "scope",
  },
  {
    name: "sign-out-scope",
    source: session,
    marker: /session = undefined;\n {4}retireConnection\(\);/u,
    substitute: "session = undefined;",
    witness: "scope",
  },
  {
    name: "sign-out-storage",
    source: session,
    marker: /await bridge.credential.clear\(\);/u,
    substitute: "",
    witness: "scope",
  },
  {
    name: "sign-out-progress",
    source: session,
    marker: /busy: "Signing out…"/u,
    substitute: 'busy: "Signing in…"',
    witness: "scope",
  },
  {
    name: "validated-refusal-only",
    source: session,
    marker: /if \(rejectedCredential\(error\) && !input\)/u,
    substitute: "if (!input)",
    witness: "failure",
  },
  {
    name: "fresh-endpoint",
    source: session,
    marker: /\n {8}const endpoint = await bridge.endpoint\(\);/u,
    substitute: "\n        const endpoint = old.endpoint;",
    witness: "reconnect",
  },
  {
    name: "history-request",
    source: session,
    marker: /const entries = await readHistory\(scope, task, options\);/u,
    substitute: "const entries = [];",
    witness: "reconnect",
  },
  {
    name: "carry-position",
    source: intents,
    marker: /if \(preserve && position\)/u,
    substitute: "if (false && preserve && position)",
    witness: "same",
  },
  {
    name: "same-database",
    source: client,
    marker: /databaseIdentity === syncOptions.databaseIdentity &&/u,
    substitute: "",
    witness: "different database",
  },
  {
    name: "verified-database",
    source: client,
    marker: /databaseIdentity !== undefined &&/u,
    substitute: "",
    witness: "neither database verified",
  },
  {
    name: "same-credential",
    source: client,
    marker: /replacement.credential === identity.credential &&/u,
    substitute: "",
    witness: "different credential",
  },
  {
    name: "same-profile",
    source: client,
    marker: /replacement.profile === currentProfile\(\)/u,
    substitute: "true",
    witness: "different Profile",
  },
  {
    name: "generation-fence",
    source: intents,
    marker: /bootstrap && position\?\.generation !== through.generation/u,
    substitute: "bootstrap && position === undefined",
    witness: "different generation",
  },
  {
    name: "sign-out-pending",
    source: intents,
    marker: /reason === "unknown" \|\| carried/u,
    substitute: 'reason === "unknown"',
    witness: "sign out",
  },
  {
    name: "unknown-before-retirement",
    source: client,
    marker: /const carried = await transfer\(/u,
    substitute: "sync.stop(); const carried = await transfer(",
    witness: "unconfirmed",
  },
  {
    name: "redispatch-confirmed",
    source: intents,
    marker: /bind\(scope: ProfileScope\): SyncedProfileScope \{/u,
    substitute: `bind(scope: ProfileScope): SyncedProfileScope {
      for (const intent of confirmed) {
        const task = intent.task;
        if (task) void scope.request((api, profile) => api.tasks.edit({
          params: { profile, task },
          payload: { from_version: 1, changes: { title: "My draft" } },
        })).catch(() => {});
      }`,
    witness: "same",
  },
  {
    name: "same-port-database-pin",
    source: endpoint,
    marker:
      /endpoint\?\.origin === origin &&\s+verified &&\s+verified === fileIdentity/u,
    substitute: "endpoint?.origin === origin",
    witness: "native-endpoint",
  },
  {
    name: "destination-reconnect-fence",
    source: client,
    marker: /pendingReconnect !== opening \|\|/u,
    substitute: "",
    witness: "target sign-out",
    additionalWitnesses: [
      "target scope change",
      "same-client sign-out",
      "same-client scope change",
    ],
  },
  {
    name: "retire-unrelated-destination",
    source: client,
    marker: /if \(source\?\.epoch !== active\) clearActive\(\);/u,
    substitute: "",
    witness: "same",
  },
  {
    name: "preserve-same-client-transfer",
    source: client,
    marker: /if \(active === epoch\) clearActive\(\);/u,
    substitute: "sync.stop();",
    witness: "same client",
  },
];

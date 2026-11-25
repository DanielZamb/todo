# Health and Auth

Health and Auth verifies that the sandboxed `todo-server` exposes contract identity and OpenAPI metadata on loopback, enforces host/Origin admission rules, issues Owner Sessions and scoped Access Tokens, restricts `/diagnostics` to Owner Sessions, and invalidates revoked credentials immediately.

## Sub-features

- `auth-health` reports `service: "todo-server"`, contract major `1`, and build id on `GET /health` plus valid spec JSON on `GET /openapi.json`.
- `auth-origin-guard` refuses browser-originated requests carrying an `Origin` header with `403 forbidden_origin`.
- `auth-session` exchanges the Owner passphrase for a `ses_*` Session and returns redacted `CredentialInfo` (`cache-control: no-store`) on `GET /auth/session`.
- `auth-token-scope` issues a profile/read-only Access Token (`tok_*`) that reads Tasks (`200`) but is refused (`403`) on writes and `/diagnostics`.
- `auth-token-revoke` revokes the issued token via `DELETE /auth/tokens/:name` and verifies subsequent bearer calls fail with `401`.

## How to get to it (user POV)

- Clients (`packages/client-core`, CLI, Electron) probe `GET /health` and sign in via `POST /auth/sessions` with the Owner passphrase.
- Agents and scripts authenticate with scoped Access Tokens issued via `POST /auth/tokens` and inspect active credentials via `GET /auth/session` and `GET /auth/tokens`.
- Operators inspect server health and spans via Owner-only `GET /diagnostics`.

## Driving it with verify-store-server

Preconditions:

- `verify-store-server launch --json` succeeded and wrote `.scratch/verify-store-server/<run-id>/state.json`.
- `verify-store-server doctor --state <state.json> --json` exited `0`.

- **Health and OpenAPI.** Run `bun --no-install .agents/skills/verify-store-server/scripts/verify.ts drive --state <state.json> --feature health-and-auth --json`. Driver sends `GET /health` (`200`, `service === "todo-server"`, `contract_major === 1`, `X-Todo-Contract-Major === "1"`) and `GET /openapi.json` (`200`, valid OpenAPI document).
- **Origin guard.** Driver sends `GET /health` with `Origin: https://evil.example`. Response returns `403` with `code === "forbidden_origin"`.
- **Owner session inspect.** Driver signs in at `POST /auth/sessions` (`200`, `credential` starts with `ses_`) and reads `GET /auth/session` (`200`, `cache-control: no-store`, `kind === "session"`, no `credential` or `secret_hash` keys).
- **Scoped token enforcement.** Driver issues `verify-ro` (`scope: "read-only"`, `profile: state.profile`), reads `GET /profiles/<profile>/tasks` (`200`), attempts `POST /profiles/<profile>/tasks` (`403`), and attempts `GET /diagnostics` with the token (`403`) vs the Owner Session (`200`, `cache-control: no-store`).
- **Token revocation.** Driver calls `DELETE /auth/tokens/verify-ro` (`200` or `204`), then calls `GET /auth/session` with the revoked token and confirms `401`.

## Gotchas

- Never pass an `Origin` header on legitimate API calls; `admission.ts` rejects browser-originated requests with `403`.
- Always check `http-transcript.json` redaction: raw passphrases, `ses_*`, and `tok_*` values are scrubbed to `"[REDACTED]"` before writing disk evidence.
- `GET /diagnostics` requires an Owner Session (`kind: "session"`); even a `read-write` Access Token is rejected with `403`.

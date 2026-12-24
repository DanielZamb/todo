import { expect, it } from "@effect/vitest";
import { HttpRefusal } from "@todo/client-core";
import type { AuthRejection } from "@todo/contract";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createAdminScopeStore,
  createAuthRejectionsReader,
} from "../session/session-diagnostics.ts";
import { AuthRejectionsList } from "./auth-rejections-card.tsx";

const refusal = {
  seq: 42,
  occurred_at: "2030-01-01T00:00:05.000Z",
  action: "mutate",
  detail: "write_scope",
  actor: "credential-1",
  actor_kind: "token",
  actor_label: "night reader",
  profile: "work",
} as unknown as AuthRejection;

const draw = (
  over: Partial<Parameters<typeof AuthRejectionsList>[0]> = {},
): string =>
  renderToStaticMarkup(
    <AuthRejectionsList
      attempts={{ rows: [refusal], nextBefore: 42 }}
      message={undefined}
      busy={false}
      selectedRow={null}
      onSelectRow={() => {}}
      onOlder={() => {}}
      {...over}
    />,
  );

it("lists who was refused and why, its details when open, and the older page only when there is one", () => {
  const closed = draw();
  expect(closed).toContain("Refused access attempts");
  expect(closed).toContain("Write: Read-only credential");
  expect(closed).toContain("Token night reader · ");
  expect(closed).toContain("Show older");
  expect(closed).not.toContain("credential-1");
  const open = draw({ selectedRow: "rejection:42" });
  expect(open).toContain("credential-1");
  expect(open).toContain("<dd>work</dd>");
  expect(
    draw({ attempts: { rows: [refusal], nextBefore: null } }),
  ).not.toContain("Show older");
});

it("says that nothing was refused, that it is reading, and what went wrong", () => {
  expect(draw({ attempts: { rows: [], nextBefore: null } })).toContain(
    "No access attempt was refused.",
  );
  expect(draw({ attempts: undefined })).toContain("Reading refused attempts…");
  const failed = draw({ attempts: undefined, message: "Could not reach it." });
  expect(failed).toContain("Could not reach it.");
  expect(failed).not.toContain("Reading refused attempts…");
});

it("reads a page with the Owner's credential, and says so when the credential is a Token's", async () => {
  const asked: unknown[] = [];
  let answer: () => unknown = () => ({
    body: { rejections: [refusal], next_before: null },
  });
  const scope = {
    request: async (call: (api: unknown) => unknown) =>
      call({
        diagnostics: {
          authRejections: (request: unknown) => {
            asked.push(request);
            return answer();
          },
        },
      }),
    commit: (run: () => void) => run(),
  };
  const connection = { admin: { setScope: () => scope, signOut() {} } };
  const read = createAuthRejectionsReader({
    adminScope: createAdminScopeStore(),
    readAccess: () => ({
      accessVersion: 1,
      connection: connection as never,
      credential: "ses_owner",
      signingOut: false,
      reconnecting: false,
    }),
    onRejectedCredential: async () => {},
  });
  expect(await read({ before: 50 })).toEqual({
    kind: "ok",
    value: { rejections: [refusal], next_before: null },
  });
  expect(asked).toEqual([{ query: { before: 50 } }]);
  answer = () => {
    throw new HttpRefusal(403, { message: "owner_required" });
  };
  expect(await read()).toEqual({
    kind: "forbidden",
    message: "Diagnostics requires an Owner session.",
  });
});

import { createHash } from "node:crypto";
import { CredentialInfo, IssuedCredential } from "@todo/contract";
import { Option, Schema } from "effect";
import { afterAll, expect, it, vi } from "vitest";
import { mapStructs } from "../src/freeze-shape.ts";
import { CliFailure } from "../src/output.ts";
import { schemaOutput } from "../src/reference.ts";
import {
  parseTokenIssueInput,
  parseTokenName,
  renderTokenIssue,
  renderTokenList,
  renderTokenRevoke,
  TokenIssueBase,
  TokenIssueResponse15,
  TokenListBase,
  TokenListResponse15,
  tokenIssueResponse15,
  tokenListResponse15,
} from "../src/token-shape.ts";
import { extra, objectCount, withExtras } from "./extras.ts";

// P2 b23ba420: schema freezing, input validation, and formatting parity for `todo token issue|list|revoke`.

vi.useFakeTimers();
vi.setSystemTime(new Date("2030-11-24T00:00:00.000Z"));
afterAll(() => vi.useRealTimers());

const added = "zz_added";
const grow = <S extends Schema.Constraint>(schema: S) =>
  mapStructs(schema, (fields) => ({
    ...fields,
    [added]: Schema.optionalKey(Schema.String),
  }));
const encoded = (schema: Schema.Constraint, value: unknown) =>
  JSON.stringify(Schema.encodeSync(schema as never)(value as never));

const decodeIssued = Schema.decodeUnknownSync(IssuedCredential);
const decodeInfo = Schema.decodeUnknownSync(CredentialInfo);

const sampleIssued = decodeIssued({
  operation_position: { generation: "gen-tok", seq: 4 },
  id: "cred-1",
  kind: "token",
  name: "ci-reader",
  profile: "work",
  scope: "read-only",
  created_at: "2030-11-24T00:00:00.000Z",
  expires_at: "2031-02-22T00:00:00.000Z",
  revoked_at: null,
  credential: "tok_secret_once",
});

const sampleTokens = [
  decodeInfo({
    id: "cred-1",
    kind: "token",
    name: "ci-reader",
    profile: "work",
    scope: "read-only",
    created_at: "2030-11-24T00:00:00.000Z",
    expires_at: "2031-02-22T00:00:00.000Z",
    revoked_at: null,
  }),
  decodeInfo({
    id: "cred-2",
    kind: "token",
    name: "old-bot",
    profile: null,
    scope: "read-write",
    created_at: "2030-11-20T00:00:00.000Z",
    expires_at: "2031-02-18T00:00:00.000Z",
    revoked_at: "2030-11-23T12:00:00.000Z",
  }),
];

it("freezes TokenIssueResponse15 and TokenListResponse15 and strips leaked secrets or added fields", () => {
  const grownIssue = tokenIssueResponse15(grow(TokenIssueBase));
  const issueWire = withExtras({
    generated_at: "2030-11-24T00:00:00Z",
    ...sampleIssued,
  });
  const issueJson = encoded(grownIssue, issueWire);
  expect(issueJson).not.toContain(extra);
  expect(issueJson).not.toContain(added);
  expect(Object.keys(JSON.parse(issueJson))).toEqual([
    "generated_at",
    "operation_position",
    "id",
    "kind",
    "name",
    "profile",
    "scope",
    "created_at",
    "expires_at",
    "revoked_at",
    "credential",
  ]);

  const grownList = tokenListResponse15(grow(TokenListBase));
  const leakyList = {
    generated_at: "2030-11-24T00:00:00Z",
    tokens: sampleTokens.map((t) => ({
      ...t,
      credential: "tok_must_never_leak",
      secret_hash: "hash_must_never_leak",
    })),
  };
  const listWire = withExtras(leakyList);
  const listJson = encoded(grownList, listWire);
  expect(listJson).not.toContain(extra);
  expect(listJson).not.toContain(added);
  expect(listJson).not.toContain("tok_must_never_leak");
  expect(listJson).not.toContain("hash_must_never_leak");
  expect(objectCount(listWire)).toBeGreaterThan(2);

  expect(encoded(TokenIssueResponse15, issueWire)).not.toContain(extra);
  expect(encoded(TokenListResponse15, listWire)).not.toContain(extra);

  const inputDoc = schemaOutput("token-issue-input", false) as Record<
    string,
    unknown
  >;
  const { generated_at: _stamp, ...rest } = inputDoc;
  expect(createHash("sha256").update(JSON.stringify(rest)).digest("hex")).toBe(
    "ad8bd3f15a7f4045ae005348d06ea4fbe036426a33b6268322cde9d6b205a0db",
  );
});

it("validates token issue options and token names before connecting", () => {
  expect(
    parseTokenIssueInput({
      name: "ci-reader",
      scope: "read-only",
      targetProfile: Option.none(),
      expiresAt: Option.none(),
    }),
  ).toEqual({
    name: "ci-reader",
    profile: null,
    scope: "read-only",
  });

  expect(
    parseTokenIssueInput({
      name: "ci-writer",
      scope: "read-write",
      targetProfile: Option.some("work"),
      expiresAt: Option.some("2031-01-01T00:00:00Z"),
    }),
  ).toEqual({
    name: "ci-writer",
    profile: "work",
    scope: "read-write",
    expires_at: "2031-01-01T00:00:00Z",
  });

  const invalidCases = [
    {
      name: "",
      scope: "read-only",
      targetProfile: Option.none(),
      expiresAt: Option.none(),
    },
    {
      name: "x".repeat(201),
      scope: "read-only",
      targetProfile: Option.none(),
      expiresAt: Option.none(),
    },
    {
      name: "ci-bot",
      scope: "admin",
      targetProfile: Option.none(),
      expiresAt: Option.none(),
    },
    {
      name: "ci-bot",
      scope: "read-only",
      targetProfile: Option.some(""),
      expiresAt: Option.none(),
    },
    {
      name: "ci-bot",
      scope: "read-only",
      targetProfile: Option.none(),
      expiresAt: Option.some(""),
    },
    {
      name: "ci-bot",
      scope: "read-only",
      targetProfile: Option.none(),
      expiresAt: Option.some("not-an-instant"),
    },
  ];
  for (const input of invalidCases) {
    let caught: unknown;
    try {
      parseTokenIssueInput(input);
    } catch (error) {
      caught = error;
    }
    expect(caught, JSON.stringify(input)).toBeInstanceOf(CliFailure);
    expect((caught as CliFailure).exitCode).toBe(2);
    expect((caught as CliFailure).code).toBe("invalid_args");
  }

  expect(parseTokenName("ci-bot")).toBe("ci-bot");
  for (const badName of ["", "n".repeat(201)]) {
    let caught: unknown;
    try {
      parseTokenName(badName);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(CliFailure);
    expect((caught as CliFailure).exitCode).toBe(2);
  }
});

it("renders issue, list, and revoke across json, md, and table", () => {
  const issueJson = JSON.parse(renderTokenIssue(sampleIssued, "json"));
  expect(issueJson.operation_position).toEqual({
    generation: "gen-tok",
    seq: 4,
  });
  expect(issueJson.credential).toBe("tok_secret_once");

  expect(renderTokenIssue(sampleIssued, "md")).toContain(
    "- token: tok_secret_once\n\nSave this token now; it is shown only once.\n",
  );
  expect(renderTokenIssue(sampleIssued, "table")).toBe(
    "NAME\tSCOPE\tPROFILE\tEXPIRES_AT\tTOKEN\nci-reader\tread-only\twork\t2031-02-22T00:00:00Z\ttok_secret_once\n",
  );

  expect(renderTokenList([], "md")).toBe(
    "# Access Tokens\n\n_No Access Tokens._\n",
  );
  expect(renderTokenList(sampleTokens, "md")).toBe(
    `${[
      "# Access Tokens",
      "",
      "- ci-reader (read-only, profile: work, expires: 2031-02-22T00:00:00Z, status: active)",
      "- old-bot (read-write, profile: all, expires: 2031-02-18T00:00:00Z, status: revoked (2030-11-23T12:00:00Z))",
    ].join("\n")}\n`,
  );
  expect(renderTokenList(sampleTokens, "table")).toBe(
    `${[
      "NAME\tKIND\tSCOPE\tPROFILE\tEXPIRES_AT\tREVOKED_AT",
      "ci-reader\ttoken\tread-only\twork\t2031-02-22T00:00:00Z\t",
      "old-bot\ttoken\tread-write\tall\t2031-02-18T00:00:00Z\t2030-11-23T12:00:00Z",
    ].join("\n")}\n`,
  );

  expect(JSON.parse(renderTokenRevoke("ci-reader", "json"))).toEqual({
    generated_at: "2030-11-24T00:00:00Z",
    status: "revoked",
    name: "ci-reader",
  });
  expect(renderTokenRevoke("ci-reader", "md")).toBe("revoked ci-reader\n");
  expect(renderTokenRevoke("ci-reader", "table")).toBe("revoked ci-reader\n");
});

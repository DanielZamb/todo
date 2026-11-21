import { createHash, randomBytes } from "node:crypto";
import type { Instant } from "@todo/domain";
import { CredentialInfo, type TokenOptions } from "@todo/domain/credentials";
import { Schema } from "effect";
import type { ReadLease, WriteLease } from "../sqlite/transactions.ts";
import { instant } from "./model.ts";

const columns = "id,kind,name,profile,scope,created_at,expires_at,revoked_at";
const decodeCredential = Schema.decodeUnknownSync(CredentialInfo);
const digest = (secret: string) =>
  createHash("sha256").update(secret).digest("hex");

export function credentialForSecret(reader: ReadLease, secret: string) {
  const [row] = reader.all(
    `SELECT ${columns} FROM credentials WHERE secret_hash = ?`,
    digest(secret),
  );
  return row === undefined ? null : decodeCredential(row);
}

export function credentialForId(reader: ReadLease, id: string) {
  const [row] = reader.all(
    `SELECT ${columns} FROM credentials WHERE id = ?`,
    id,
  );
  return row === undefined ? null : decodeCredential(row);
}

export function tokenList(reader: ReadLease) {
  return Schema.decodeUnknownSync(Schema.Array(CredentialInfo))(
    reader.all(
      `SELECT ${columns} FROM credentials WHERE kind = 'token' ORDER BY name`,
    ),
  );
}

export function insertCredential(
  writer: WriteLease,
  time: number,
  options: Pick<CredentialInfo, "kind" | "name"> &
    Pick<TokenOptions, "profile" | "scope"> & { readonly expires_at: Instant },
) {
  const prefix = options.kind === "session" ? "ses" : "tok";
  const credential = `${prefix}_${randomBytes(32).toString("hex")}`;
  const info: CredentialInfo = {
    ...options,
    id: randomBytes(16).toString("hex"),
    created_at: instant(time),
    revoked_at: null,
  };
  writer.run(
    `INSERT INTO credentials
       (id,kind,secret_hash,name,profile,scope,created_at,expires_at,revoked_at)
     VALUES (?,?,?,?,?,?,?,?,NULL)`,
    info.id,
    info.kind,
    digest(credential),
    info.name,
    info.profile,
    info.scope,
    info.created_at,
    info.expires_at,
  );
  return { ...info, credential };
}

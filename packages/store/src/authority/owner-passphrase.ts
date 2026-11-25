import { inputLimits } from "@todo/domain";

const minimumLength = 12;

/**
 * An Owner passphrase has 12 to 1,024 characters, the one rule Owner setup and
 * a reset share. Candidate 15 `OwnerPassphrase` (auth.ts:370).
 */
export const isOwnerPassphrase = (value: string) =>
  value.length >= minimumLength && value.length <= inputLimits.passphrase;

/**
 * The stored form of an Owner passphrase: Argon2id, computed before a Writer is
 * taken so the hash never holds it. Candidate 15 auth.ts:883-891.
 *
 * `passphrase` arrives as an immutable JS string allocated during JSON frame
 * decoding and lives until garbage collection, whereas transport Buffers are
 * explicitly zeroed in `provisioning/connection.ts`.
 */
export const hashOwnerPassphrase = (passphrase: string) =>
  Bun.password.hash(passphrase, {
    algorithm: "argon2id",
    memoryCost: 65536,
    timeCost: 3,
  });

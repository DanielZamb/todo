import { randomUUID } from "node:crypto";
import {
  closeSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { replaceFile } from "@todo/private-files/replace";
import type { SafeStorage } from "electron";

export type Credentials = {
  read(): string | null;
  store(value: string): void;
  clear(): void;
};

export function memoryCredentials(): Credentials {
  let value: string | null = null;
  return {
    read: () => value,
    store(next) {
      value = next;
    },
    clear() {
      value = null;
    },
  };
}

export function encryptedCredentials(
  path: string,
  storage: Pick<
    SafeStorage,
    "isEncryptionAvailable" | "encryptString" | "decryptString"
  >,
): Credentials {
  function requireEncryption() {
    if (!storage.isEncryptionAvailable())
      throw new Error("Todo credential encryption is unavailable.");
  }

  return {
    read() {
      let encrypted: Buffer;
      try {
        encrypted = readFileSync(path);
      } catch (error) {
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT"
        )
          return null;
        throw error;
      }
      requireEncryption();
      if (encrypted.length === 0) {
        rmSync(path, { force: true });
        return null;
      }
      try {
        const decrypted = storage.decryptString(encrypted);
        if (decrypted.length === 0) {
          rmSync(path, { force: true });
          return null;
        }
        return decrypted;
      } catch {
        rmSync(path, { force: true });
        return null;
      }
    },
    store(value) {
      requireEncryption();
      const encrypted = storage.encryptString(value);
      const temporary = `${path}.${randomUUID()}`;
      const file = openSync(temporary, "wx", 0o600);
      try {
        try {
          writeFileSync(file, encrypted);
        } finally {
          closeSync(file);
        }
        replaceFile(temporary, path);
      } finally {
        rmSync(temporary, { force: true });
      }
    },
    clear() {
      rmSync(path, { force: true });
    },
  };
}

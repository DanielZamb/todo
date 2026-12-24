import { randomUUID } from "node:crypto";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makePrivateDirectory, replaceFile } from "@todo/private-files";
import { Schema } from "effect";
import { invalidArgs } from "./output.ts";

export const WriteMode = Schema.Literals(["automatic", "direct", "server"]);

const Settings = Schema.Struct({
  db_path: Schema.optionalKey(Schema.String),
  write_mode: Schema.optionalKey(Schema.Unknown),
});

export function readConfig(directory: string) {
  let text: string;
  try {
    text = readFileSync(join(directory, "config.json"), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return { db_path: null, write_mode: "automatic" } as const;
    throw error;
  }
  const settings = Schema.decodeUnknownSync(Settings)(JSON.parse(text));
  const write_mode =
    settings.write_mode === undefined ? "automatic" : settings.write_mode;
  if (!Schema.is(WriteMode)(write_mode))
    throw invalidArgs("write-mode must be automatic, direct or server");
  return { db_path: settings.db_path ?? null, write_mode };
}

export function configKey(key: string) {
  switch (key) {
    case "db.path":
      return "db_path";
    case "write-mode":
      return "write_mode";
    default:
      throw invalidArgs("unknown config key");
  }
}

export function writeConfig(directory: string, key: string, value: string) {
  const field = configKey(key);
  if (field === "write_mode" && !Schema.is(WriteMode)(value))
    throw invalidArgs("write-mode must be automatic, direct or server");
  const current = readConfig(directory);
  const updated = {
    ...(current.db_path === null ? {} : { db_path: current.db_path }),
    write_mode: current.write_mode,
    [field]: value,
  };
  makePrivateDirectory(directory, { recursive: true });
  const temporary = join(directory, `config-${randomUUID()}.tmp`);
  writeFileSync(temporary, JSON.stringify(updated), {
    flag: "wx",
    mode: 0o600,
  });
  try {
    replaceFile(temporary, join(directory, "config.json"));
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
}

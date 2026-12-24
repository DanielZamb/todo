import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import { type RewriteBuild, verifyDigest } from "./build.ts";

export const decodeControls = Schema.decodeUnknownSync(
  Schema.Struct({
    command: Schema.String,
    args: Schema.Array(Schema.String),
  }),
);

const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

export function stageLauncher({
  build,
  root,
  home,
  database,
  config,
}: {
  build: RewriteBuild;
  root: string;
  home: string;
  database: string;
  config: string;
}) {
  const cli = join(root, "todo");
  const ownership = join(root, "cli-launch-0");
  const controls = join(root, "controls");
  const barrier = join(root, "ready-to-exec");
  const release = join(root, "exec-now");
  const log = join(root, "server.log");
  const { command, args } = decodeControls(JSON.parse(config));
  copyFileSync(build.cli, cli);
  verifyDigest(cli, build.sha256.cli);
  const check = (path: string, expected: string) =>
    `actual="$(/usr/bin/shasum -a 256 ${quote(path)})"
` + `test "${"$"}{actual%% *}" = ${quote(expected)}`;
  const launcher = `#!/bin/sh
set -eu
exec 3<>${quote(ownership)}
test "$#" -eq 0
test "$HOME" = ${quote(home)}
export USERPROFILE="$HOME"
test "$TODO_DB" = ${quote(database)}
test "$TODO_PORT" = 0
${check(build.server, build.sha256.server)}
${check(build.engine, build.sha256.engine)}
${[command, ...args].map(quote).join(" ")} >${quote(controls)}
printf '%s\\n' "$$" >${quote(barrier)}
i=0
until test -f ${quote(release)}; do
  i=$((i + 1))
  test "$i" -lt 250
  /bin/sleep 0.02
done
exec ${quote(build.server)} >${quote(log)} 2>&1
`;
  writeFileSync(join(root, "todo-server"), launcher, {
    mode: 0o700,
    flag: "wx",
  });
  return { cli, controls, barrier, release, log };
}

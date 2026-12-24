import { join, resolve } from "node:path";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { prepareArgv } from "../src/argv.ts";
import { renderFailure } from "../src/failure-output.ts";
import { CliFailure, ErrorResponse, terminalSafe } from "../src/output.ts";
import { manualPage, schemaOutput } from "../src/reference.ts";
import { resolveDatabase } from "../src/server-host.ts";

it("keeps argv boundaries and stops recognizing flags after the delimiter", () => {
  const data = prepareArgv([
    "init",
    "--profile",
    "- personal",
    "--password=--direct",
    "--format=table",
    "--",
    "--require-server",
    "--format=json",
  ]);
  expect(data.args).toEqual([
    "init",
    "--profile=- personal",
    "--password=--direct",
    "--format=table",
    "--",
    "--require-server",
    "--format=json",
  ]);
  expect([data.format, data.direct, data.requireServer]).toEqual([
    "table",
    false,
    false,
  ]);
  data.validate();
});

it("refuses two formats and uses the JSON envelope if either requested JSON", () => {
  const argv = prepareArgv(["init", "--format", "md", "--format=json"]);
  expect(argv.format).toBe("json");
  expect(argv.validate).toThrow("--format can be supplied only once");
});

it.each(["--profile", "--credential-profile"])(
  "rejects an explicitly empty %s even before command dispatch",
  (flag) => {
    for (const spelling of [[flag, ""], [`${flag}=`]]) {
      const argv = prepareArgv(["init", ...spelling, "--format", "json"]);
      expect(argv.validate).toThrow(`${flag} must name a Profile`);
    }
  },
);

it("rejects a long-flag-looking value unless the caller used equals", () => {
  expect(prepareArgv(["init", "--password", "--direct"]).validate).toThrow(
    "--password requires a value; use --password=<value> for a value starting with --",
  );
  expect(prepareArgv(["init", "--password=--direct"]).validate).not.toThrow();
});

it("recognizes the two enabled routing spellings before dispatch", () => {
  const argv = prepareArgv(["--direct=true", "init", "--require-server"]);
  expect(argv.validate).toThrow(
    "--direct and --require-server are mutually exclusive",
  );
});

it("reports unknown short flags in the JSON usage contract", () => {
  const argv = prepareArgv(["init", "-z", "--format=json"]);
  expect(argv.validate).toThrow("unknown flag -z; run todo --help");
});

it("prints the same shared refusal in Markdown, JSON and table", () => {
  const failure = new CliFailure(
    4,
    "occ_conflict",
    "read the current Version",
    {
      profile: { id: "work" as never, name: "work" },
      task_id: "t",
      recovery: "Run todo list.",
    },
  );
  const value = Schema.decodeUnknownSync(ErrorResponse)(
    JSON.parse(renderFailure(failure, "json")),
  );
  expect(value).toEqual({
    generated_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/u),
    exit_code: 4,
    exit_meaning: "Conflict",
    code: "occ_conflict",
    message: "read the current Version",
    details: {
      profile: { id: "work", name: "work" },
      task_id: "t",
      recovery: "Run todo list.",
    },
  });
  expect(renderFailure(failure, "table")).toBe(
    "error 4 - Conflict\nERROR\tocc_conflict\tread the current Version\n",
  );
  expect(renderFailure(failure, "md")).toBe(
    "# Error\n\nerror 4 - Conflict\n\n- code: occ_conflict\n- message: read the current Version\n",
  );
});

it("escapes terminal controls while leaving the JSON value lossless", () => {
  const text = String.fromCodePoint(27, 0x202e, 0x80);
  expect(terminalSafe(`a\t${text}\n`)).toBe("a\t\\u001b\\u202e\\u0080\n");
  expect(JSON.parse(terminalSafe(JSON.stringify(text)))).toBe(text);
});

it("publishes the status, error pair and command index as Draft 2020-12", () => {
  expect(schemaOutput("init", false)).toMatchObject({
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    required: ["generated_at", "status"],
    properties: { status: { type: "string" } },
  });
  expect(schemaOutput("", true)).toMatchObject({
    commands: [
      "add",
      "attach",
      "attach-many",
      "attachment-image",
      "batch-depend",
      "batch-edit",
      "cancel",
      "catalog",
      "completion",
      "config",
      "config get",
      "config set",
      "config show",
      "copy",
      "depend",
      "detach",
      "diagnostics",
      "diagnostics compare",
      "diagnostics export",
      "diagnostics import",
      "diagnostics rejections",
      "diagnostics runs",
      "diagnostics show",
      "done",
      "edit",
      "error",
      "export",
      "graph",
      "help",
      "history",
      "import",
      "init",
      "label-attachment",
      "list",
      "login",
      "logout",
      "lookup",
      "man",
      "move",
      "parse",
      "profile",
      "profile create",
      "profile delete",
      "profile list",
      "profile use",
      "profiler",
      "profiler compare",
      "profiler export",
      "profiler ingest",
      "profiler runs",
      "profiler show",
      "remote",
      "remote add",
      "remote list",
      "remote remove",
      "remote route",
      "remote route add",
      "remote route remove",
      "remote route reorder",
      "remote status",
      "remote token",
      "remote use",
      "reopen",
      "reset-passphrase",
      "revert",
      "review",
      "review daily",
      "review weekly",
      "rm",
      "schema",
      "server",
      "server install",
      "server repair",
      "server restart",
      "server status",
      "server uninstall",
      "server update",
      "show",
      "skip",
      "snapshot",
      "snapshot create",
      "snapshot list",
      "snapshot prune",
      "snapshot restore",
      "snapshot show",
      "sync",
      "sync obsidian",
      "token",
      "token issue",
      "token list",
      "token revoke",
      "top",
      "undepend",
      "upload-attachment",
      "whoami",
    ],
    inputs: [
      "add-input",
      "attach-many-input",
      "batch-depend-input",
      "batch-edit-input",
      "depend-input",
      "import-item",
      "list-input",
      "parse-input",
      "profiler-ingest-input",
      "rm-input",
      "skip-input",
      "token-issue-input",
      "undepend-input",
      "upload-attachment-input",
    ],
  });
  expect(schemaOutput("missing", false)).toBeUndefined();
});

it("publishes the init synopsis and the real local database default in the manual", () => {
  expect(manualPage("init")).toContain(
    "todo init [--username <name>] [--password <passphrase> | --password-stdin]",
  );
  expect(manualPage("index")).toContain(
    "--db <path> (default TODO_DB, config db.path, then ~/.todo/todo.db)",
  );
  expect(manualPage("init")).toContain("todo man index");
  expect(manualPage("init")).not.toContain("--direct | --require-server");
  expect(manualPage("index")).toContain("- todo man 'config get'\n");
  expect(manualPage("profile list")).toContain(
    "todo profile list [--projects]",
  );
  expect(manualPage("profile list")).toContain(
    "A stored credential is required.",
  );
  expect(manualPage("profile delete")).toContain(
    "todo profile delete <name> [--with-tasks] [--dry-run]",
  );
  expect(manualPage("profile delete")).toContain("Takes a recovery Snapshot");
  expect(manualPage("lookup")).toContain("todo lookup --prefix <hex-prefix>");
  expect(manualPage("lookup")).toContain("A stored credential is required.");
  expect(manualPage("profile")).toContain("No Session required.");
  expect(manualPage("batch-edit")).toContain(
    "todo batch-edit <file|-> [--dry-run]",
  );
  expect(manualPage("batch-edit")).toContain(
    "A stored credential is required.",
  );
  expect(manualPage("batch-edit")).toContain(
    "Input contains items with task_id and from_version",
  );
  expect(manualPage("import")).toContain(
    "todo import <file|-> [--dry-run] [--close-missing [--close-missing-project <name|id>] [--close-missing-prefix <prefix>]] [--add-dependencies] [--format json]",
  );
  expect(manualPage("import")).toContain("A stored credential is required.");
  expect(manualPage("import")).toContain(
    "Apply creates an owner Snapshot first.",
  );
  expect(manualPage("completion")).toContain("todo completion <bash|zsh|fish>");
  expect(manualPage("completion")).toContain("No Task Versions change.");
  expect(manualPage("completion")).toContain("No Session required.");
  expect(schemaOutput("completion", false)).toMatchObject({
    type: "object",
    required: ["generated_at", "text"],
  });
  expect(manualPage("missing")).toBeUndefined();
});

it("resolves the database before discovery and preserves candidate override precedence", () => {
  expect(resolveDatabase(undefined, undefined, {}, "/fixture/scratch")).toBe(
    join("/fixture/scratch", ".todo", "todo.db"),
  );
  expect(
    resolveDatabase(
      undefined,
      "/config/a.db",
      { TODO_DB: "/fixture/a/../b.db" },
      "/fixture/scratch",
    ),
  ).toBe(resolve("/fixture/b.db"));
  expect(
    resolveDatabase(
      "/explicit/a.db",
      "/config/a.db",
      { TODO_DB: "bad" },
      "/fixture/scratch",
    ),
  ).toBe(resolve("/explicit/a.db"));
  expect(() =>
    resolveDatabase(
      undefined,
      "/config/a.db",
      { TODO_DB: "relative.db" },
      "/fixture/scratch",
    ),
  ).toThrow("TODO_DB must be absolute");
});

it("publishes the live Task Version and the typed Conflict details in the CLI schemas", () => {
  const create = JSON.stringify(schemaOutput("add", false));
  expect(create).toContain('"attachments"');
  expect(create).toContain('"version"');
  expect(create).not.toContain('"row_version"');
  expect(create).not.toContain('"entity_version"');
  const error = JSON.stringify(schemaOutput("error", false));
  expect(error).toContain('"current_version"');
  expect(error).toContain('"latest"');
  expect(error).toContain('"version"');
  expect(error).not.toContain('"row_version"');
  const attachSchema = JSON.stringify(schemaOutput("attach", false));
  expect(attachSchema).toContain('"attachments"');
  expect(attachSchema).toContain('"version"');
  expect(attachSchema).not.toContain('"row_version"');
  expect(attachSchema).not.toContain('"entity_version"');
  for (const name of ["attach", "detach", "label-attachment", "attach-many"]) {
    const page = manualPage(name) ?? "";
    expect(page).toContain("A stored credential is required.");
    expect(page).not.toContain("No Task Versions change.");
  }
  const history = JSON.stringify(schemaOutput("history", false));
  expect(history).toContain('"row_version"');
  expect(history).toContain('"entity_version"');
  const catalog = JSON.stringify(schemaOutput("catalog", false));
  expect(catalog).toContain('"version"');
  expect(catalog).toContain('"unchanged"');
  expect(catalog).not.toContain('"row_version"');
  expect(catalog).not.toContain('"entity_version"');
  const page = manualPage("catalog") ?? "";
  expect(page).toContain("A stored credential is required.");
  expect(page).toContain("No Task Versions change.");
  for (const name of ["token", "token issue", "token list", "token revoke"]) {
    const tokenPage = manualPage(name) ?? "";
    expect(tokenPage, name).toContain("A stored credential is required.");
  }
  const uploadSchema = JSON.stringify(schemaOutput("upload-attachment", false));
  expect(uploadSchema).toContain('"attachments"');
  expect(uploadSchema).toContain('"version"');
  expect(uploadSchema).not.toContain('"row_version"');
  expect(uploadSchema).not.toContain('"entity_version"');
  const downloadSchema = JSON.stringify(
    schemaOutput("attachment-image", false),
  );
  expect(downloadSchema).toContain('"mime_type"');
  expect(downloadSchema).toContain('"data"');
  expect(manualPage("upload-attachment")).toContain(
    "Pass the Task's current Version.",
  );
  expect(manualPage("upload-attachment")).toContain(
    "A stored credential is required.",
  );
  expect(manualPage("attachment-image")).toContain("No Task Versions change.");
  expect(manualPage("attachment-image")).toContain(
    "A stored credential is required.",
  );
  const skipSchema = JSON.stringify(schemaOutput("skip", false));
  expect(skipSchema).toContain('"version"');
  expect(skipSchema).toContain('"operation_position"');
  expect(skipSchema).not.toContain('"row_version"');
  expect(skipSchema).not.toContain('"entity_version"');
  const skipInput = JSON.stringify(schemaOutput("skip-input", false));
  expect(skipInput).toContain('"from_version"');
  expect(manualPage("skip")).toContain("Pass the Task's current Version.");
  expect(manualPage("skip")).toContain("A stored credential is required.");
  const parseSchema = JSON.stringify(schemaOutput("parse", false));
  expect(parseSchema).toContain('"title"');
  expect(parseSchema).toContain('"due_at"');
  expect(parseSchema).toContain('"scheduled_at"');
  expect(parseSchema).toContain('"priority"');
  expect(parseSchema).toContain('"tags"');
  expect(parseSchema).toContain('"project"');
  const parseInput = JSON.stringify(schemaOutput("parse-input", false));
  expect(parseInput).toContain('"text"');
  expect(parseInput).toContain('"time_zone"');
  expect(manualPage("parse")).toContain("No Task Versions change.");
  expect(manualPage("parse")).toContain("A stored credential is required.");
  for (const name of [
    "diagnostics",
    "diagnostics import",
    "diagnostics runs",
    "diagnostics show",
    "diagnostics export",
    "diagnostics compare",
    "top",
    "profiler",
    "profiler ingest",
    "profiler runs",
    "profiler show",
    "profiler export",
    "profiler compare",
  ]) {
    const diagPage = manualPage(name) ?? "";
    expect(diagPage, name).toContain("No Task Versions change.");
    expect(diagPage, name).toContain("A stored credential is required.");
  }
  expect(JSON.stringify(schemaOutput("diagnostics", false))).toContain(
    '"poll_interval_ms"',
  );
  expect(
    JSON.stringify(schemaOutput("profiler-ingest-input", false)),
  ).toContain('"batch_id"');
});

it("keeps Quick add words together and does not consume the next flag", () => {
  const result = prepareArgv([
    "--profile",
    "work",
    "add",
    "--parse",
    "buy",
    "milk",
    "--priority",
    "P1",
    "--format=json",
  ]);
  expect(result.args).toEqual([
    "--profile",
    "work",
    "add",
    "--parse=buy milk",
    "--priority",
    "P1",
    "--format=json",
  ]);
  expect(result.command).toBe("add");
  result.validate();
});

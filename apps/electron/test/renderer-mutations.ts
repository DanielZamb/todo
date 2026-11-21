import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Plugin } from "vite";

const mutations = {
  "view-focus": {
    file: "shell.tsx",
    before: 'if (result.focus === "heading") heading.current?.focus();',
    after: "",
    witness: "Enter Inbox",
  },
  "settings-return-focus": {
    file: "shell.tsx",
    before:
      "(compact ? compactMenu.current : settingsButton.current)?.focus();",
    after: "undefined;",
    witness: "Back to tasks",
  },
  "native-compact-request": {
    file: "shell.tsx",
    before: "await setCompact(next);",
    after: "await setCompact(false);",
    witness: "layout compact",
  },
  appearance: {
    file: "shell.tsx",
    before: "document.documentElement.dataset.appearance = appearance;",
    after: 'document.documentElement.dataset.appearance = "light";',
    witness: "Appearance ArrowRight",
  },
  "compact-task-count": {
    file: "navigation.tsx",
    before: 'count === 1 ? "Task" : "Tasks"',
    after: '"Tasks"',
    witness: "Work · 1 Task",
  },
  "menu-indicator-flow": {
    file: "navigation.css",
    before: "  position: static;",
    after: "",
    witness: "Selected check has its own space",
  },
  "copy-hit-area": {
    file: "task-id.css",
    before: "width: auto;",
    after: "width: 32px;",
    witness: "Copy icon and label are inside the clickable bounds",
  },
  "copy-value": {
    file: "task-id.tsx",
    before: "await copyText(id);",
    after: 'await copyText("");',
    witness: "Task id copied",
  },
  "hidden-gate": {
    file: "hidden-value.tsx",
    before: 'revealed && <span className="break-all">{value}</span>',
    after: '<span className="break-all">{value}</span>',
    witness: "Hidden value begins concealed",
  },
  "hidden-reset": {
    file: "hidden-value.tsx",
    before: "key={JSON.stringify([label, value])}",
    after: "",
    witness: "Replacement begins concealed",
  },
} as const;

export function rendererMutation(name: string) {
  const mutation = Object.entries(mutations).find(([key]) => key === name)?.[1];
  assert.ok(mutation, `Unknown renderer mutation ${name}`);
  let changed = false;

  return {
    witness: mutation.witness,
    plugin: {
      name: "todo-renderer-rule-removal",
      enforce: "pre",
      transform(code, id) {
        if (!id.endsWith(`/src/shell/${mutation.file}`)) return;
        assert.equal(code.split(mutation.before).length, 2, name);
        const changedSource = code.replace(mutation.before, mutation.after);
        changed = true;
        const sourceSha256 = createHash("sha256")
          .update(changedSource)
          .digest("hex");
        process.stdout.write(
          `${JSON.stringify({ kind: "mutant-source", name, sourceSha256 })}\n`,
        );
        return { code: changedSource, map: null };
      },
      writeBundle(_options, bundle) {
        assert.equal(changed, true, name);
        for (const chunk of Object.values(bundle)) {
          if (
            chunk.type === "chunk"
              ? !chunk.isEntry
              : !chunk.fileName.endsWith(".css")
          )
            continue;
          const sha256 = createHash("sha256")
            .update(chunk.type === "chunk" ? chunk.code : chunk.source)
            .digest("hex");
          process.stdout.write(
            `${JSON.stringify({ kind: "mutant-artifact", name, artifact: chunk.fileName, sha256 })}\n`,
          );
        }
      },
    } satisfies Plugin,
  };
}

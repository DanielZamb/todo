import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Builds the Round 2 boards from manifest.json. Run from the repository root:
//   node design/audits/c16/round-2/boards.mjs
const dir = fileURLToPath(new URL("./", import.meta.url));
const manifest = JSON.parse(readFileSync(`${dir}manifest.json`, "utf8"));
const short = (commit) => commit.slice(0, 8);
const columns = [
  { key: "reference", label: "Candidate 16", caption: `Candidate 16 · ${short(manifest.reference.commit)}` },
  { key: "before", label: "Before", caption: `Before · ${short(manifest.before.commit)}` },
  { key: "after", label: "After", caption: `After · ${short(manifest.after.commit)}` },
];
const referenceDay = "2026-11-21";
const appearanceName = {
  "wide-light": "Wide Light",
  "wide-dark": "Wide Dark",
  "compact-light": "Compact Light",
  "compact-dark": "Compact Dark",
};
const all = ["wide-light", "wide-dark", "compact-light", "compact-dark"];
const wide = ["wide-light", "wide-dark"];
const compact = ["compact-light", "compact-dark"];

// Source lines behind every measured value. c16 is shell.css and renderer.tsx at 1a4448eb;
// "rewrite" is apps/electron/src/tasks at the After commit.
const lines = {
  c16: (n) => `c16 shell.css:${n}`,
  mine: (file, n) => `${file}:${n}`,
};

const deviations = [
  "Dates show the year only when it is not the current year. Candidate 16's <code>timeText</code> (model.ts 11–30) never shows a year, which would read next year's due date as this year's. Deviation from c16, for the UI reviewer to accept or reject.",
  "<b>Discard changes</b> sits in the Task actions menu, offered only while dirty. Candidate 16 has no discard control: ✕ keeps the draft per Task in localStorage (renderer.tsx 318–326, <code>preserveDraft</code>) and only editing the fields back to the saved values drops it. The rewrite's Cancel button did discard, so the capability stays, in the menu.",
  "The header draws “Version N”, as c16 does. Its text is “open · Version N” for readers and the two harness parsers (<code>.task-version</code>), with the status as screen-reader text.",
  "<b>The Task id record shows at the end of the Compact overview.</b> Candidate 16 hides it there (<code>form[data-asking] .editor-record</code>, shell.css:4700–4705) and does not render it in a drilled field (renderer.tsx:4652). The rewrite draws it once at the end of the overview, in c16's own record (muted 11px id, 28px icon-only Copy), and none in a drill, because a Task's id with quick copy is wanted wherever a Task is shown (owner rule; L2 ruling F2). Copy is also in the Task actions menu.",
  "<b>Escape.</b> Candidate 16's editor has no Escape handler. In the rewrite Escape closes the open Task actions menu first, then leaves a drilled Compact field, then closes the editor. Escape, ✕ and Back never drop a draft; they park it as c16's ✕ does (renderer.tsx:318–326). <b>Discard changes</b> is the only explicit drop, drawn in the menu's danger colour.",
];
const historyFixed = () => manifest.frames.filter((f) => f.side === "after" && f.appearance.startsWith("compact") && f.screen === "editor" && f.state === "dirty").every((f) => f.commit !== "3344fa9f65e6a95398a1033520092ecf700dc205");
const gaps = [
  "<b>Recurrence</b> reads “Once” for a Task with no Series; c16 shows “Create Series…”. The Series dialog is round 3.",
  "<b>Attachments</b> is a labelled group that reads “None” at the left edge when empty; c16 has Attachments, Dependencies and History tabs and “Drop files or paste an image here.”. History and Dependencies placement is round 4.",
  "<b>Project, Tags, Estimate, Dates, Recurrence and External id</b> are read only here: the renderer has no write path for them yet (approved gap). Their Compact options open with “Read only here”. Only Title, Description, Priority and Energy write.",
  "<b>Compact bar Search field (known gap).</b> c16's Compact editor bar holds the Search field (renderer.tsx:3913, field at 2135–2163). Its change handler only sets the shared list query and debounces a refresh (<code>changeSearch</code>, 865–875), and the list pane is hidden while editing (shell.css:5090, field width 5231–5235), so typing there changes nothing visible until Back. Mirroring it means lifting TaskSearch's token-input value, controller and chip-edit state (apps/electron/src/search/task-search.tsx:105–108, a 379-line component) out of the list slot, which was out of scope for this round. The bar shows Back and the Task actions menu instead; “Version N” moved into that menu as c16 does.",
];

function frame(side, screen, state, appearance) {
  return manifest.frames.find((f) => f.side === side && f.screen === screen && f.state === state && f.appearance === appearance);
}
const img = (src, alt, kind) => `<a href="${src}"><img loading="lazy" src="${src}" alt="${alt}"></a><small>Open full-size capture</small>`.replace("<a ", `<a data-kind="${kind}" `);

function figure(column, board, appearance) {
  const layout = appearance.startsWith("compact") ? "compact" : "wide";
  const label = `${board.title} · ${appearanceName[appearance]} · ${column.caption}`;
  let body;
  if (column.key === "reference") {
    if (!board.ref) body = `<p class="panel-note">${board.refNote}</p>`;
    else {
      const src = `../../../reference/c16/${board.ref[0]}/${board.ref[1]}--${appearance}.png`;
      body = `${img(src, label, "reference")}${board.refNote ? `<small>${board.refNote}</small>` : ""}`;
    }
  } else {
    const found = frame(column.key, board.frame[0], board.frame[1], appearance);
    if (!found) body = `<p class="panel-note">No frame for this state.</p>`;
    else {
      body = img(found.path, label, column.key);
      if (column.key === "before" && board.beforeNote) body += `<small>${board.beforeNote}</small>`;
      if (column.key === "before" && board.beforeExtra) body += `<small>${board.beforeExtra(appearance)}</small>`;
    }
  }
  const built = column.key === "reference" ? null : frame(column.key, board.frame[0], board.frame[1], appearance);
  const caption = built ? `${column.label} · ${short(built.commit)}${built.day === referenceDay ? "" : ` · ${built.day}`}` : column.caption;
  return `<figure class="${layout}"><figcaption>${caption}</figcaption>${body}</figure>`;
}

function receipt(side, appearance) {
  return manifest.receipts[side][appearance];
}
const first = (list) => (list ?? [])[0];

function geometryRows(layout) {
  const a = receipt("after", `${layout}-light`).geometry;
  const b = receipt("before", `${layout}-light`).geometry;
  const px = (n) => (n == null ? "—" : `${Math.round(n * 10) / 10}px`);
  const box = (g) => (g ? `${px(g.width)} × ${px(g.height)}` : "not drawn");
  const type = (t) => (t ? `${t.fontSize}/${t.lineHeight} · ${t.fontWeight} · ${t.letterSpacing}` : "—");
  const rest = { a: a.rest, b: b.rest };
  const gaps = (g) => Object.values(g ?? {}).join(" / ") || "—";
  if (layout === "wide")
    return [
      ["Header row", `padding 14px 18px 0, ✕ left, Version in mono 11px right (${lines.c16(981)}, ${lines.c16(995)})`, box(rest.b.heading), `${box(rest.a.heading)} (${lines.mine("task-editor.css", 21)}, ${lines.mine("task-editor.css", 29)})`],
      ["Headline", `26/32 · 700 · −0.03em (${lines.c16(1042)})`, type(rest.b.title.type), `${type(rest.a.title.type)} (${lines.mine("task-editor.css", 114)})`],
      ["Description", `15/24 · 400 (${lines.c16(1058)})`, type(rest.b.description.type), `${type(rest.a.description.type)} (${lines.mine("task-editor.css", 105)})`],
      ["When panel", `two columns, padding 16px 16px 10px, radius 2.2×, sunk surface (${lines.c16(1084)})`, `${box(rest.b.groups.When)} as a plain list`, `${box(rest.a.groups.When)} (${lines.mine("task-details.css", 62)}, ${lines.mine("task-details.css", 68)})`],
      ["Gap between groups", `30px (${lines.c16(1078)}); the rewrite uses --apart, 32px`, gaps(rest.b.gapsBetweenGroups) + " px", `${gaps(rest.a.gapsBetweenGroups)} px (${lines.mine("task-details.css", 1)})`],
      ["Group heights (When / Details / Effort / Attachments)", `label rows min 38px (${lines.c16(1150)})`, Object.values(rest.b.groups).map((g) => px(g.height)).join(" / "), Object.values(rest.a.groups).map((g) => px(g.height)).join(" / ")],
      ["Footer", `padding 14px 20px 14px 30px, hairline above, status 12/600 with an 8px dot (${lines.c16(1577)}, ${lines.c16(1586)}, ${lines.c16(1598)})`, `${box(rest.b.footer.box)}; buttons Cancel and Save`, `${box(rest.a.footer.box)}; hairline ${rest.a.footer.hairline === "none" ? "none" : "present"}; status ${type(rest.a.footer.stateType)} (${lines.mine("task-editor.css", 180)}, ${lines.mine("task-editor.css", 193)})`],
    ];
  return [
    ["Body padding", `6px 18px 28px (${lines.c16(5250)})`, "n/a (form below the header)", `(${lines.mine("task-editor.css", 56)})`],
    ["Question", `22/28 · 750 (${lines.c16(4402)})`, "no question: Title and Description tabs", `(${lines.mine("task-editor-compact.css", 59)})`],
    ["Option cards", `2 columns, gap 6px, padding 10px 12px, 22px inherited line height = 64px (${lines.c16(4726)}, ${lines.c16(4731)})`, "none", `9 cards, each ${first(receipt("after", "compact-light").checks["editor-rest-look"])?.cardHeights?.[0]}px (${lines.mine("task-editor-compact.css", 67)}, ${lines.mine("task-editor-compact.css", 73)}, ${lines.mine("task-editor-compact.css", 113)})`],
    ["Field pills", `34px high, 6px gap, round, active inverted (${lines.c16(4768)}, ${lines.c16(4776)})`, "tabs", `(${lines.mine("task-editor-compact.css", 149)}, ${lines.mine("task-editor-compact.css", 162)})`],
    ["Headline in a drilled Title", `22/28 · 700 (${lines.c16(5256)})`, type(rest.b.title.type), `${type(rest.a.title.type)} (${lines.mine("task-editor.css", 145)})`],
    ["Footer", `padding 10px 12px 10px 18px (${lines.c16(5348)})`, `${box(rest.b.footer.box)}; buttons Cancel and Save`, `${box(rest.a.footer.box)} (${lines.mine("task-editor.css", 189)})`],
  ];
}

function geometryTable(layout) {
  const rows = geometryRows(layout)
    .map(([measure, reference, before, after]) => `<tr><th scope="row">${measure}</th><td>${reference}</td><td>${before}</td><td>${after}</td></tr>`)
    .join("");
  return `<h2>Measured ${layout === "wide" ? "Wide" : "Compact"} geometry</h2><p class="source">Before and After are measured in the real window at the Light appearance (Dark is the same layout). Candidate 16's values are its source rules at the cited lines, not measured natively.</p><table><thead><tr><th>Measure</th><th>Candidate 16 (source)</th><th>Before</th><th>After</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function recordTable() {
  const row = (appearance) => first(receipt("after", appearance).checks["editor-record"]);
  const rows = [
    ["Margin above the record", `40px (${lines.c16(1538)}); Compact 24px (${lines.c16(5345)})`, wide.map((a) => row(a).marginTop).join(" / "), `${lines.mine("task-editor.css", 189)}, ${lines.mine("task-editor.css", 193)}`],
    ["Id text", `11px, muted foreground (${lines.c16(1547)}, ${lines.c16(1550)})`, wide.map((a) => `${row(a).codeSize}, colour equals muted: ${row(a).codeColor === row(a).muted}`).join(" / "), `${lines.mine("shell/task-id.css", 43)}, ${lines.mine("shell/task-id.css", 47)}`],
    ["Copy button", `28 × 28, icon only (${lines.c16(1555)}, ${lines.c16(1556)}; renderer.tsx:4655)`, wide.map((a) => `${row(a).copy[0]} × ${row(a).copy[1]}, text “${row(a).copyText}”`).join(" / "), `${lines.mine("shell/task-id.css", 51)}, ${lines.mine("shell/task-id.css", 52)}`],
    ["Gap between id and Copy", `4px (${lines.c16(1545)})`, "<code>var(--bound)</code> = 4px (not measured natively)", `${lines.mine("shell/task-id.css", 42)}`],
    ["Compact overview and a drilled field", `hidden in both (${lines.c16(4700)}–${lines.c16(4705).replace("c16 shell.css:", "")}; renderer.tsx:4652)`, "—", "shown once at the end of the overview, none in a drill: a deviation, see below"],
  ]
    .map(([measure, reference, measured, source]) => `<tr><th scope="row">${measure}</th><td>${reference}</td><td>${measured}</td><td>${source}</td></tr>`)
    .join("");
  return `<h2>Measured record</h2><p class="source">Measured in the real window, Wide Light and Wide Dark (After). Candidate 16's values are its source rules at the cited lines. The Before build has no record frame; it drew the id as a chip (receipt: ${first(receipt("before", "wide-light").checks["editor-id"])?.record?.width}px wide against ${first(receipt("after", "wide-light").checks["editor-id"])?.record?.width}px now).</p><table><thead><tr><th>Measure</th><th>Candidate 16</th><th>After, measured</th><th>Rewrite source</th></tr></thead><tbody>${rows}</tbody></table>`;
}

const ratio = (colors) => (colors ?? []).map((c) => `${c.ratio}:1`).join(", ");
const checks = {
  rest: (appearance) => {
    const a = receipt("after", appearance).checks;
    const r = first(a["editor-rest-checks"]);
    const l = first(a["editor-rest-look"]);
    return [
      `Opening focuses the editor region, not the title: region ${r.regionFocused}, title ${r.titleFocused}.`,
      `Header text “${r.versionVisible}” (textContent “${r.versionText}”). External id row drawn: ${r.externalIdRow}. Cancel button: ${r.buttons.includes("Cancel")}.`,
      `When reads “${r.when.join("” and “")}”.`,
      `Save at rest: colour ${l.saveColor} equals the foreground ${l.foreground}; aria-disabled ${l.saveAriaDisabled}, dimmed ${l.saveDimmed}.`,
      `Recurrence reads “${r.recurrence}”. Empty Attachments read “${r.attachments}”, ${r.attachmentsLeftEdge}px from the left edge. The ⋯ menu sits ${r.menuRight}px from the bar's right edge.`,
    ];
  },
  dirty: (appearance) => {
    const d = first(receipt("after", appearance).checks["discard-menu"]);
    const x = first(receipt("after", appearance).checks["discard-drops-draft"]);
    const c = receipt("after", appearance).checks;
    const dg = first(c["discard-danger"]);
    const kd = c["close-keeps-draft"] ?? [];
    const mc = first(c["editor-menu-copy"]);
    const esc = (c["escape-in-menu-before"] ?? []).map((before) => {
      const after = (c["escape-in-menu-after"] ?? []).find((a) => a.variant === before.variant);
      return `${before.variant} (focus ${before.active.inMenu ? "in the menu" : "still on the trigger"}): trigger ${before.trigger.expanded} → ${after.trigger.expanded}, ${after.menus.length} menus left, view ${before.view} → ${after.view}`;
    }).join("; ");
    return [
      `Task actions while dirty: ${d.items.map(([name, off]) => `${name} ${off ? "disabled" : "enabled"}`).join(", ")}.`,
      `Discard changes closes the editor and a reopen reads “${x.footer}” with the saved title “${x.title}”.`,
      `Discard changes is drawn in the menu's danger colour: ${dg.colour} equals ${dg.expected}.`,
      `Closing keeps the draft: ${kd.map((k) => `${k.via} → “${k.footer}” with “${k.title}”`).join("; ")}.`,
      `One Escape with the Task actions menu open closes the menu only, whatever the timing: ${esc}.`,
      `Copy Task id from the menu: ${mc.live} live region, “${mc.inMenu}” drawn in the menu item, ${mc.menuLive} live regions inside the menu.`,
    ];
  },
  saved: (appearance) => {
    const w = first(receipt("after", appearance).checks["energy-writes"]);
    const f = first(receipt("after", appearance).checks["save-focus"]);
    return [
      `Real writes read back through the public API: Versions ${w.versions.join(", ")} with Energy ${w.energies.map((e) => (e === null ? "none" : e)).join(", ")}; Priority ${w.priority}.`,
      `Focus after Save: ${f.focus.name} (Save stays focusable, aria-disabled).`,
    ];
  },
  picker: (appearance) => {
    const o = first(receipt("after", appearance).checks["interaction-observer"]);
    return [`One Priority press made ${o.editPriority} editPriority Interaction (${o.observedEvents} diagnostic events seen). Budget row I09 editPriority: 20 ms median, 300 ms p99, rendered result.`];
  },
  overview: (appearance) => {
    const l = first(receipt("after", appearance).checks["editor-rest-look"]);
    const v = first(receipt("after", appearance).checks["menu-version-label"]);
    const id = first(receipt("after", appearance).checks["editor-id"]);
    const r = first(receipt("after", appearance).checks["editor-rest-checks"]);
    return [`Option cards: ${l.cardHeights.join(", ")} px. The Task actions menu opens with the label “${v.label}”.`, `The Task id record is drawn once at the end of the overview (${id?.record?.width}px wide), ${r.recordCount} in the DOM and below the last option: ${r.recordBelowOptions}; it is not drawn in a drilled field.`, `Recurrence reads “${r.recurrence}”. The ⋯ menu sits ${r.menuRight}px from the bar's right edge.`];
  },
  drill: (appearance) => {
    const b = first(receipt("after", appearance).checks["compact-back-focus"]);
    return [`Back from the field list focuses the last field visited: ${b?.focus?.name} (focus-visible ${b?.focus?.focusVisible}). The drill and Back start I08 openField and fieldBack (20 ms median, 300 ms p99).`];
  },
  record: (appearance) => {
    const r = first(receipt("after", appearance).checks["editor-record"]);
    return [
      `The id “${r.id}” is the last thing in the scrolled editor, above the footer.`,
      `Id text ${r.codeSize}, colour ${r.codeColor} equals the muted foreground ${r.muted}: ${r.codeColor === r.muted}.`,
      `Copy is ${r.copy[0]} × ${r.copy[1]}, icon only (text “${r.copyText}”), name “${r.copyName}”, title “${r.copyTitle}”. Margin above the record ${r.marginTop}.`,
    ];
  },
  copy: (appearance, state) => {
    const f = (receipt("after", appearance).checks["copy-feedback"] ?? []).find((c) => c.state === state);
    const n = first(receipt("after", appearance).checks["copy-announcement"]);
    const probe = f.probe;
    const lines = [
      `Live regions: ${probe.liveRegions}; visible confirmations: ${probe.visibleConfirmations}; live regions inside the menu: ${probe.menuLive}.`,
    ];
    if (f.colors) lines.push(`Contrast against the composited background: ${ratio(f.colors)}.`);
    if (probe.codeText) lines.push(`The full UUID is drawn in the menu: ${probe.codeText}.`);
    lines.push(`Open then close the menu: ${n.distinctChangesWithMessage} distinct live-region text change containing the message (the observer saw ${n.mutationsWithMessage} DOM mutations because the menu node mounts and unmounts).`);
    return lines;
  },
};

const boards = [
  { id: "rest", title: "Editor at rest", question: "Does the editor lead with the Task and its context, then real values in When, Details and Effort, with a saved footer?", appearances: wide, frame: ["editor", "rest"], ref: ["editor", "ready"], geometry: "wide", checks: "rest", notes: ["Candidate 16's rest frame shows its Task at Version 2; the fixture Task is also at Version 2."] },
  { id: "focused", title: "Focused field", question: "Does the focused field keep its room and a visible focus ring?", appearances: all, frame: ["editor", "focused"], ref: ["editor", "draft"], refNote: "Candidate 16 has no frame with the Description focused; its draft frame shows the Title focused with the same solid ring.", notes: ["Wide focuses the Description; Compact opens the Description field from the question."] },
  { id: "dirty", title: "Dirty draft", question: "Does an unsaved edit say so, with Save as the one emphasized action?", appearances: all, frame: ["editor", "dirty"], ref: ["editor", "draft"], checks: "dirty", notes: ["Both use the same draft title, which wraps to two lines. Compact is the Title field of the drill."] },
  { id: "saved", title: "Saved", question: "Does a saved Task read Saved with its Version, and keep focus where the person is?", appearances: all, frame: ["editor", "saved"], ref: ["editor", "ready"], checks: "saved", refNote: "Candidate 16's frame is its resting Version 2. The After frame follows a real Energy save, so it reads Version 3 and shows the Energy field in Compact.", notes: []},
  { id: "record", title: "Task id record", question: "Is the Task id the last thing in the editor, in candidate 16's muted 11px record with a 28px icon-only Copy?", appearances: wide, frame: ["editor", "record"], ref: null, refNote: "Candidate 16's captured frames stop above its id record (its ready frame ends at Attachments); the rule is shell.css:1538–1557, in the table below.", checks: "record", recordTable: true, beforeNote: "The Before build has no record frame: its id was a chip with a text Copy button (see the rest frame).", notes: ["The record frame is the editor scrolled to its end, so the id and the pinned footer are in view together."] },
  { id: "picker", title: "Details with an active segmented picker", question: "Are Priority and Energy one button per value, with P1 purple, P2 amber and Energy filling up to the step?", appearances: all, frame: ["details", "picker-active"], ref: ["details", "ready"], checks: "picker", refNote: "Candidate 16's frame shows the resting P1. The After frame has Priority P2 chosen with keyboard focus on it; Compact opens the Priority field.", beforeNote: "The Before editor has no pickers; this is its Details group scrolled into view.", notes: ["Pressing the checked Energy step again clears it (c16 renderer.tsx:4440 and its “Select again to clear” title). Priority never clears."] },
  { id: "compact-overview", title: "Compact overview", question: "Does Compact ask “What do you want to change?” with two columns, each option showing its current value?", appearances: compact, frame: ["editor", "rest"], ref: ["editor", "ready"], geometry: "compact", checks: "overview", beforeNote: "The Before Compact editor starts on Title and Description tabs.", notes: [] },
  { id: "compact-drill", title: "Compact single-field drill", question: "Does choosing an option show that field alone, with field navigation and Back?", appearances: compact, frame: ["editor", "dirty"], ref: ["editor", "draft"], checks: "drill", beforeNote: "The Before Compact editor shows the Title tab and then the Details below it.", notes: ["After frames: the Title field with its draft, the field toolbar with the current field marked, and the footer; the Task id is not drawn in a drill, it is at the end of the overview. Back and the other drills are in the manifest: editor/back, editor/focused and details/picker-active."], resizeNote: true },
  { id: "copy-open", title: "Copy feedback with the menu open", question: "While the row menu is open, is the confirmation inside it, visible, announced once and readable?", appearances: all, frame: ["list", "copy-menu-open"], ref: null, refNote: "No candidate 16 equivalent: the row Copy menu is rewrite-only (RW-4 option A). Candidate 16 shows the Task id in its editor record (renderer.tsx:4673–4677 with <code>TaskIdCopy</code>; shell.css:1538–1561), below the fold of its editor frames, so there is no c16 frame to show.", checks: "copy", checkState: "menu-open", beforeNote: "In the Before build the menu closes when Copy is chosen, so this frame shows the row confirmation that followed. The state L3 reviewed, a confirmation hidden behind the open menu, is round 1's own capture, linked below.", beforeExtra: (appearance) => `<a href="../round-1/review/list-matrix/list/task-menu--${appearance}.png">Round 1 capture of the hidden confirmation (acfdf8e7)</a>`, notes: [] },
  { id: "copy-closed", title: "Copy feedback with the menu closed", question: "With the menu closed, does the row show one confirmation, and does focus stay put?", appearances: all, frame: ["list", "copy-menu-closed"], ref: null, refNote: "No candidate 16 equivalent: the row Copy menu is rewrite-only (RW-4 option A). Candidate 16 shows the Task id in its editor record (renderer.tsx:4673–4677; shell.css:1538–1561); no frame.", checks: "copy", checkState: "menu-closed", notes: ["Focus after Escape from the menu returns to the “Task actions” button (focus-visible), recorded in the menu-closing receipt of the manifest."] },
];

const nav = (current) =>
  `<nav><a href="index.html">Round 2 boards</a> · ${boards.map((b) => (b.id === current ? `<b>${b.title}</b>` : `<a href="${b.id}.html">${b.title}</a>`)).join(" · ")} · <a href="manifest.json">Manifest</a> · <a href="../round-1/README.md">Round 1</a> · <a href="../index.html">Audit index</a></nav>`;

const style = `<style>.reference-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:start;gap:clamp(.6rem,1.6vw,2rem)}.reference-grid figure.compact img{max-width:100%}.checks,.gaps,.deviations{max-width:100ch;padding-inline-start:1.3rem}.checks li,.gaps li,.deviations li{padding-block:.2rem}.kicker{color:var(--muted)}@media(max-width:60rem){.reference-grid{grid-template-columns:1fr}}</style>`;

const captureDays = (board) => [...new Set(manifest.frames.filter((f) => board.appearances.includes(f.appearance) && f.side !== "reference").map((f) => f.day))];
function dayNote(board) {
  const days = captureDays(board);
  if (days.every((day) => day === referenceDay)) return "";
  return `<li>The Before and After frames were captured on ${days.join(" and ")}${days.length > 1 ? " (more than one day, so date text also differs between them)" : ""}. The candidate 16 reference was captured on ${referenceDay}, so the date text (“Due November 21”, the list header) differs from the reference by design.</li>`;
}
function historyNote(board) {
  if (board.id !== "compact-drill") return "";
  if (!historyFixed()) return `<li><b>History row under a drilled Compact field.</b> These After frames were captured on 3344fa9f, where a History row stayed visible under a single drilled field because its hide rule lost on specificity. Fixed in 78718da5; not captured natively.</li>`;
  const rows = compact.map((a) => `${appearanceName[a]} ${first(receipt("after", a).checks["drill-history-row"])?.visible}`).join(", ");
  return `<li><b>History row under a drilled Compact field.</b> An earlier capture (3344fa9f) showed a History row under a single drilled field because its hide rule lost on specificity. Fixed in 78718da5 and recaptured: History rows visible in the drill — ${rows}.</li>`;
}

function page(board) {
  const sections = board.appearances
    .map((appearance) => {
      const grid = columns.map((column) => figure(column, board, appearance)).join("");
      const list = board.checks ? checks[board.checks](appearance, board.checkState) : [];
      return `<section class="pair" id="${appearance}"><h2>${appearanceName[appearance]}</h2><div class="reference-grid">${grid}</div>${list.length ? `<h3>Observed in the real app (After)</h3><ul class="checks">${list.map((x) => `<li>${x}</li>`).join("")}</ul>` : ""}</section>`;
    })
    .join("\n");
  const resize = board.resizeNote
    ? `<h3>Resize</h3><ul class="checks">${wide.map((a) => `<li>${appearanceName[a]}: ${(() => { const r = first(receipt("after", a).checks["resize-survival"]); return `real window Wide → Compact → Wide → Compact kept the unsaved draft (${r.draftKept}) and the Priority drill (${r.drillKept}); Back put focus on the ${r.openerFocus.name} option.`; })()}</li>`).join("")}</ul>`
    : "";
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Round 2 · ${board.title}</title>
<link rel="stylesheet" href="../board.css">${style}
<body>${nav(board.id)}
<main><header><h1>${board.title}</h1><p>${board.question}</p><p class="kicker">Work fixture · 1280×927 Wide or 393×426 Compact · 2× DPR · same Task, viewport and appearance in all three columns</p></header>
${sections}
${resize}
${board.geometry ? geometryTable(board.geometry) : ""}
${board.recordTable ? recordTable() : ""}
${board.notes.length || dayNote(board) || historyNote(board) ? `<h2>Notes</h2><ul class="gaps">${board.notes.map((n) => `<li>${n}</li>`).join("")}${dayNote(board)}${historyNote(board)}</ul>` : ""}
<h2>Deviations from candidate 16</h2><ul class="deviations">${deviations.map((n) => `<li>${n}</li>`).join("")}</ul>
<h2>Known gaps, held by decision or by round</h2><ul class="gaps">${gaps.map((n) => `<li>${n}</li>`).join("")}</ul>
</main></html>
`;
}

for (const board of boards) writeFileSync(`${dir}${board.id}.html`, page(board));
const index = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Round 2 · Details and editor</title>
<link rel="stylesheet" href="../board.css">${style}
<body><nav><a href="../index.html">Audit index</a> · <a href="../round-1/README.md">Round 1</a> · <a href="manifest.json">Manifest</a> · <a href="README.md">Round 2 report</a></nav>
<main><header><h1>Round 2 · Details and editor</h1><p>Each board puts candidate 16 (<code>${short(manifest.reference.commit)}</code>), the round 1 merge (<code>${short(manifest.before.commit)}</code>) and this round (<code>${short(manifest.after.commit)}</code>) side by side at the same fixture, viewport and appearance. ${manifest.frames.length} native frames, ${manifest.frames.filter((f) => f.side === "before").length} Before and ${manifest.frames.filter((f) => f.side === "after").length} After.</p></header>
<div class="overview">${boards
  .map((b) => `<a href="${b.id}.html"><h2>${b.title}</h2><p>${b.question}</p><div class="preview">${["before", "after"].map((side) => { const f = frame(side, b.frame[0], b.frame[1], b.appearances[0]); return f ? `<img loading="lazy" src="${f.path}" alt="${b.title} ${side}">` : ""; }).join("")}</div></a>`)
  .join("\n")}</div>
<h2>Deviations from candidate 16</h2><ul class="deviations">${deviations.map((n) => `<li>${n}</li>`).join("")}</ul>
<h2>Known gaps, held by decision or by round</h2><ul class="gaps">${gaps.map((n) => `<li>${n}</li>`).join("")}</ul>
</main></html>
`;
writeFileSync(`${dir}index.html`, index);
console.log(JSON.stringify({ boards: boards.length + 1 }));

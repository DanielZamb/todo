import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Builds the Round 3 boards from manifest.json and geometry.json. Run from the repository root:
//   node design/audits/c16/round-3/boards.mjs
// Each state is drawn as three columns: the locked original (or the Candidate 16 frame where no
// original exists for that appearance), the Before build and the After build.
const dir = fileURLToPath(new URL("./", import.meta.url));
const manifest = JSON.parse(readFileSync(`${dir}manifest.json`, "utf8"));
const geometry = JSON.parse(readFileSync(`${dir}geometry.json`, "utf8"));
const short = (commit) => commit.slice(0, 8);
const columns = [
  { key: "reference", label: "Reference", caption: "Reference" },
  { key: "before", label: "Before", caption: `Before · ${short(manifest.before.commit)}` },
  { key: "after", label: "After", caption: `After · ${short(manifest.after.commit)}` },
];
const appearanceName = { "wide-light": "Wide Light", "wide-dark": "Wide Dark", "compact-light": "Compact Light", "compact-dark": "Compact Dark" };
const all = ["wide-light", "wide-dark", "compact-light", "compact-dark"];
const locked = (name) => ({ src: `../../../reference/c16/locked-series/${name}.png`, label: `Locked original · ${name}.png`, kind: "locked" });
const c16 = (screen, state, appearance) => ({ src: `../../../reference/c16/${screen}/${state}--${appearance}.png`, label: `Candidate 16 · ${screen}/${state}`, kind: "c16" });
const none = (why) => ({ none: why });

const line = {
  c16: (file, n) => `c16 ${file}:${n}`,
};

const deviations = [
  "<b>The Recurrence row keeps a summary line</b> (the date and the preset or “Custom rule”, or “Once” for a Task with no Series) under the label. Deviation from c16, required by the L3's 19:43 ruling (decisions.md). c16's row (<code>.when-repeat</code>, shell.css:1123–1145) is one line: a 14px Repeat glyph and the label on the left, a ghost <b>Create Series…</b> or <b>Edit Series…</b> button on the right, a hairline above. If the reviewer rules the summary should sit elsewhere, it goes to the L3.",
  "<b>A conflict sends nothing, and Start from Version N is the way on</b> (the L3's rulings, decisions.md 02:22 and 03:11). On a refusal that names a newer accepted Task the Series dialog stays open with the rule draft and the field draft; the note is the first thing in the dialog, with its one action: <b>Review conflict</b>. <b>Save Series</b> and <b>Skip Occurrence</b> are aria-disabled with the reason (they stay focusable) and drawn as the dimmed primary. Review lists the rule and one row for each field Save would carry, against the latest accepted, as plain text; the word-level highlight and the choice per overlap are the Conflict resolution view's (P1 6886134b). Once reviewed, <b>Start from Version N</b> loads the latest accepted rule and fields into the form as the new base, keeps the earlier draft on screen read only, and sends nothing; Save is then an ordinary Save against Version N and waits for a change, so a second conflict repeats the flow. The editor's own Save follows the same rules in its Current Task section; <b>Resubmit changes</b> (I16 saveResolution, round 2) is gone. Candidate 16's dialog closes on a conflict (<code>write</code> clears <code>setSeriesDialog(null)</code>, renderer.tsx:1331); until the Conflict resolution view exists, nothing resends a stale draft.",
  "<b>Depends on → Add…</b> is drawn exactly as in the originals but disabled: <code>aria-disabled</code>, the tooltip “Not available yet” and a visible hint of the same words, because the initial-dependency write path is not built (M5-7 gaps). Create writes no dependency. Product copy names no milestone, round or unit (the L3, 03:09).",
  "<b>The Starts popover edits the date only.</b> The time of day and the time zone are kept from the Task's start; c16 also edits the time. Listed with the M7-8 start-date row.",
  "<b>The left column's content is 365px wide</b> in the originals and in this build, 7px narrower than the 371.8px column that c16's CSS (shell.css:3277, <code>minmax(0,1fr) minmax(0,1.2fr)</code> at 48px) makes. The originals have that 7px gutter; c16's source does not explain it, so the dialog reproduces the measured value with end padding (<code>.series-controls</code>). Measured deviation from c16's CSS, none from the originals.",
  "<b>The dialog sits 1px to the right</b> of the originals (170px against about 169px): the originals' page was not exactly 1280px wide. Not changed.",
  "<b>Today's ring</b> sits on Sun Nov 22 (the capture day) in the Wide frames; the originals were captured on Wed Nov 18, so their ring sits on the start day. Capture-day difference, not a defect.",
  "<b>Compact pattern cards take a full row each</b> (56px, glyph left, name right). This is the one change from the originals that the brief allows; c16 does the same at its Compact breakpoint (shell.css:3644–3680).",
];
const heldDefect = [
  "<b>Held-line defect, fixed by this round.</b> In the Before build (the held read-only dialog, d293d62) the Wide Recurrence row's label text (“Recurrence”) overlaps its date: the label's box collapses to 25.5px and the text overflows it by 44px, so it draws over “November 23”. Measured natively on the same Task in the same window (table on the Recurrence row board). After: label, summary and action overlap nowhere.",
];

function frame(side, screen, state, appearance) {
  return manifest.frames.find((f) => f.side === side && f.screen === screen && f.state === state && f.appearance === appearance);
}
const img = (src, alt, kind) => `<a data-kind="${kind}" href="${src}"><img loading="lazy" src="${src}" alt="${alt}"></a><small>Open full-size capture</small>`;

function figure(column, board, section) {
  const layout = section.appearance.startsWith("compact") ? "compact" : "wide";
  const label = `${board.title} · ${appearanceName[section.appearance]} · ${column.caption}`;
  let body, caption = column.caption;
  if (column.key === "reference") {
    const r = section.ref;
    if (!r || r.none) body = `<p class="panel-note">${r?.none ?? "No reference frame for this state."}</p>`;
    else {
      body = img(r.src, label, "reference");
      caption = r.label;
    }
  } else {
    const spec = section[column.key];
    if (!spec) body = `<p class="panel-note">${section[`${column.key}Note`] ?? "The held build has no such state."}</p>`;
    else {
      const found = frame(column.key, spec[0], spec[1], section.appearance);
      if (!found) body = `<p class="panel-note">No frame for this state.</p>`;
      else {
        body = img(found.path, label, column.key);
        caption = `${column.label} · ${short(found.commit)} · ${spec[1]}`;
        if (column.key === "before" && section.beforeNote) body += `<small>${section.beforeNote}</small>`;
      }
    }
  }
  return `<figure class="${layout}"><figcaption>${caption}</figcaption>${body}</figure>`;
}
const receipt = (side, scene, appearance) => manifest.receipts[side]?.[scene]?.[appearance]?.checks ?? {};
const first = (list) => (list ?? [])[0];
const px = (n) => (n == null ? "—" : `${Math.round(n * 10) / 10}px`);
const sign = (n) => (n == null ? "—" : `${n > 0 ? "+" : ""}${n}px`);

// ---- Tables ----
function geometryTable(names) {
  const rows = names
    .map((name) => {
      const g = geometry[name];
      const left = Array.isArray(g.left) ? g.left : [];
      const worst = left.length ? Math.max(...left.map((l) => Math.abs(l.delta)), ...left.map((l) => Math.abs(l.heightDelta))) : null;
      const bands = left.length ? `${left.length} bands, worst ${worst}px` : "bands not comparable";
      const cards = g.columns.original.cards && g.columns.after.cards ? `${g.columns.original.cards.map((v) => Math.round(v)).join("–")} / ${g.columns.after.cards.map((v) => Math.round(v)).join("–")}` : "—";
      const panelX = g.columns.original.panelX && g.columns.after.panelX ? `${g.columns.original.panelX.map((v) => Math.round(v)).join("–")} / ${g.columns.after.panelX.map((v) => Math.round(v)).join("–")}` : "—";
      const colour = (m) => `${m.color.join(",")} (${Math.round(m.area)} px²)`;
      const fills = g.fills.equal ? `equal (${g.fills.original} fills)` : `<b>differ</b>: missing ${g.fills.missing.map(colour).join("; ") || "none"}; extra ${g.fills.extra.map(colour).join("; ") || "none"}`;
      return `<tr><th scope="row">${name}</th><td>${g.dialogHeight.original} → ${g.dialogHeight.after} (${sign(g.dialogHeight.delta)})</td><td>${bands}</td><td>${fills}</td><td>${sign(g.panel.topDelta)} / ${sign(g.panel.heightDelta)}</td><td>${sign(g.divider.delta)}</td><td>${g.button.original ? `${sign(g.button.topDelta)} / ${sign(g.button.heightDelta)}` : "n/a"}</td><td>${cards}</td><td>${panelX}</td></tr>`;
    })
    .join("");
  return `<h2>Measured against the locked original</h2><p class="source">Both images are 2560×1854 at 2× (1280×927 CSS px, the same window). <code>compare.mjs</code> finds the dialog, its left-column landmarks (title, description, labels, cards, toggles, Starts, Depends on), the Rhythm panel, the footer rule and the primary button from pixels alone, and reports After minus original in CSS px, from the dialog's top edge. Tolerance for “exact” here: every landmark within 1px (1.5px for the dialog's height on the monthly pattern) and every fill the same colour. <b>Fills</b> are every colour that covers at least 1,000 CSS px² of the left column as interior pixels (the Rhythm panel's cells depend on the capture day); this is the check that finds a Dark control painting the page background where the original is transparent on the dialog. Card and panel columns are the horizontal extents, original / After.</p><table><thead><tr><th>Original</th><th>Dialog height (original → After)</th><th>Left column edges</th><th>Left column fills</th><th>Rhythm panel top / height</th><th>Footer rule</th><th>Primary button top / height</th><th>Cards x</th><th>Panel x</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function rowTable() {
  const out = [];
  for (const appearance of ["wide-light", "compact-light"]) {
    for (const side of ["before", "after"]) {
      const rec = (receipt(side, "frames", appearance)["recurrence-row"] ?? []).find((r) => r.state === "weekly");
      if (!rec) continue;
      const t = rec.texts, ov = rec.overlaps;
      out.push(`<tr><th scope="row">${appearanceName[appearance]} · ${side === "before" ? "Before" : "After"}</th><td>${px(rec.boxes.dt.width)}</td><td>${px(t.dt.width)}</td><td>${rec.labelOverflow}px</td><td>${ov.labelSummary ? "<b>yes</b>" : "no"}</td><td>${ov.summaryAction ? "yes" : "no"}</td><td>${ov.labelAction ? "yes" : "no"}</td><td>${rec.action || "icon only"}</td></tr>`);
    }
  }
  const states = (receipt("after", "frames", "wide-light")["recurrence-row"] ?? []).map((r) => r.state);
  const every = ["wide-light", "wide-dark", "compact-light", "compact-dark"].every((a) => (receipt("after", "frames", a)["recurrence-row"] ?? []).every((r) => !r.overlaps.labelSummary && !r.overlaps.summaryAction && !r.overlaps.labelAction && r.labelOverflow <= 6));
  return `<h2>Measured Recurrence row</h2><p class="source">Text ranges (not boxes) of the label, the summary and the action in the real window, Weekly Series Task. “Label overflow” is how far the label's text runs past its box. After, over the six stored states (${states.join(", ")}) in all four appearances: no overlap and the label's overflow at most 6px (the Compact label fits its text plus the 14px glyph): <b>${every}</b>.</p><table><thead><tr><th>Appearance · build</th><th>Label box width</th><th>Label text width</th><th>Label overflow</th><th>Label over summary</th><th>Summary over action</th><th>Label over action</th><th>Action</th></tr></thead><tbody>${out.join("")}</tbody></table>`;
}

function c16Table() {
  const names = Object.keys(geometry).filter((n) => n.startsWith("c16-"));
  const colour = (m) => `${m.color.join(",")} (${Math.round(m.area)} px²)`;
  const rows = names.map((name) => {
    const g = geometry[name];
    const fills = g.fills.equal ? `equal (${g.fills.original} fills)` : `missing ${g.fills.missing.map(colour).join("; ") || "none"}; extra ${g.fills.extra.map(colour).join("; ") || "none"}`;
    return `<tr><th scope="row">${name.replace("c16-", "")}</th><td>${g.dialogHeight.original} → ${g.dialogHeight.after} (${sign(g.dialogHeight.delta)})</td><td>${fills}</td></tr>`;
  });
  return `<h2>Fills against Candidate 16's Dark and open frames</h2><p class="source">The same fill comparison against Candidate 16's own captures (<code>recurrence/*--wide-dark</code> and <code>open</code>). Where the locked original exists it rules; these frames are c16's own states: its Daily and Weekdays frames hold a card in its selected-and-hovered tint, and its monthly-date frame has a taller dialog (a different state of the same pattern).</p><table><thead><tr><th>c16 frame</th><th>Dialog height (c16 → After)</th><th>Left column fills</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

const kindsOf = (history) => (history ?? []).map((h) => `${h.kind} ${h.from ?? "none"}→${h.to ?? "none"} ${h.outcome}${h.own ? "" : " (not own)"}`);
function journeyTables() {
  const rows = [];
  for (const appearance of ["wide-light", "compact-light"]) {
    const create = first(receipt("after", "create", appearance)["journey-create-public"]);
    const cui = first(receipt("after", "create", appearance)["journey-create-ui"]);
    const save = first(receipt("after", "save", appearance)["journey-save-public"]);
    const skip = first(receipt("after", "skip", appearance)["journey-skip-public"]);
    if (create)
      rows.push(`<tr><th scope="row">Create · ${appearanceName[appearance]}</th><td>The editor opens the new Task (footer “${cui.footer}”): “${create.created.title}”, Version ${create.created.version}, first Occurrence ${create.created.occurrence.date}, scheduled ${create.created.scheduled_at.utc} ${create.created.scheduled_at.time_zone}; the Task being edited stays Version ${create.original.version}, outside any Series, with its draft parked.</td><td>${kindsOf(create.history).join("<br>")}</td></tr>`);
    if (save)
      rows.push(`<tr><th scope="row">Save · ${appearanceName[appearance]}</th><td>Version ${save.before.version} → ${save.after.version}; title “${save.before.title}” → “${save.after.title}” (the field draft went with the Series); the rule reads back Mon, Tue, Wed, Fri, Sun.</td><td>${kindsOf(save.history).join("<br>")}</td></tr>`);
    if (skip)
      rows.push(`<tr><th scope="row">Skip · ${appearanceName[appearance]}</th><td>The skipped Task: Version ${skip.before.version} → ${skip.after.version}, status ${skip.before.status} → ${skip.after.status}, Occurrence ${skip.after.occurrence.date} kept. One successor: a new Task, Version ${skip.successors[0].version}, ${skip.successors[0].status}, Occurrence ${skip.successors[0].occurrence.date}. The editor stays on the skipped Task (footer “${skip.footer}”), as c15's renderer does.</td><td>Skipped Task:<br>${kindsOf(skip.history).join("<br>")}<br>Successor's own History:<br>${kindsOf(skip.successorHistory).join("<br>")}</td></tr>`);
  }
  for (const appearance of ["wide-light", "compact-light"]) {
    const refused = first(receipt("after", "conflict", appearance)["journey-conflict-refused"]);
    const reviewed = first(receipt("after", "conflict", appearance)["journey-conflict-reviewed"]);
    const started = first(receipt("after", "conflict", appearance)["journey-conflict-started"]);
    const conflict = first(receipt("after", "conflict", appearance)["journey-conflict-public"]);
    if (refused && reviewed && started && conflict)
      rows.push(`<tr><th scope="row">Series conflict · ${appearanceName[appearance]}</th><td>A public edit takes Version ${conflict.competing[0]} first, then Save Series is pressed. The dialog stays open with the rule draft (${refused.pressed.join(", ")}) and the field draft (“${refused.title}”); the note reads “${refused.alert}”. Its action row sits at y ${refused.actions.top}–${refused.actions.bottom} in a ${refused.actions.windowHeight}px window (${refused.actions.visible ? "on the screen without scrolling" : "BELOW THE FOLD"}). <b>Save Series</b> and <b>Skip Occurrence</b> are aria-disabled (${refused.save.aria}), described by the reason (${refused.save.describedby}), not <code>disabled</code> (focusable), and drawn at opacity ${refused.save.opacity}. Pressing them writes nothing. <b>Review conflict</b> then shows “${reviewed.comparison}” read only and the note reads “${reviewed.note}”. <b>Start from Version ${conflict.competing[0]}</b> sends nothing: the dialog holds the latest accepted rule (${started.pressed.join(", ")}), the form's title is “${started.title}”, and the earlier draft stays as a read-only reference (“${started.reference}”). Save Series waits for a change (a bare press writes nothing). A second competing edit (Version ${conflict.competing[1]}) lands before the re-applied Save: the refusal, review and Start repeat from Version ${conflict.competing[1]}, and the Save goes through as Version ${conflict.after.version} from Version ${conflict.competing[1]}; the stale title never reached the Task.</td><td>${kindsOf(conflict.history).join("<br>")}</td></tr>`);
    const erefused = first(receipt("after", "editorconflict", appearance)["journey-editor-conflict-refused"]);
    const ereviewed = first(receipt("after", "editorconflict", appearance)["journey-editor-conflict-reviewed"]);
    const estarted = first(receipt("after", "editorconflict", appearance)["journey-editor-conflict-started"]);
    const epublic = first(receipt("after", "editorconflict", appearance)["journey-editor-conflict-public"]);
    if (erefused && ereviewed && estarted && epublic)
      rows.push(`<tr><th scope="row">Editor conflict · ${appearanceName[appearance]}</th><td>The same refusal for the editor's own Save: the button reads “${erefused.save.label ?? "Save changes"}” (never “Resubmit changes”), stays the solid primary, is aria-disabled (${erefused.save.aria}), described by ${erefused.save.describedby} and drawn at opacity ${erefused.save.opacity}; the Current Task section's action row sits at y ${erefused.actions.top}–${erefused.actions.bottom} in a ${erefused.actions.windowHeight}px window (${erefused.actions.visible ? "on the screen without scrolling" : "BELOW THE FOLD"}). Review conflict shows “${ereviewed.comparison}”; Start from Version ${epublic.competing[0]} sends nothing and loads the latest title (“${estarted.title}”) with the earlier draft kept read only (“${estarted.reference}”); the footer then reads “${estarted.footer}” and Save waits for a change. The second competing edit (Version ${epublic.competing[1]}) repeats the flow, and the re-applied title is written once, from Version ${epublic.competing[1]} (Version ${epublic.after.version}).</td><td>${kindsOf(epublic.history).join("<br>")}</td></tr>`);
  }
  const original = first(receipt("after", "create", "wide-light")["journey-create-public"]);
  const originalHistory = original ? kindsOf(original.originalHistory) : [];
  return `<h2>Public readbacks of the write journeys</h2><p class="source">Each journey ran in the real window with a fresh Store and read the result back through the public API (<code>GET /profiles/:p/tasks/:id</code> and <code>…/history</code>). Every History is the Task's own route; its entries are the events the Store files under that Task (<code>history-relevance.ts</code>, “Candidate 15 store/history-reads.ts:13–55”). <b>own</b> means the event is about this Task; an entry marked <b>(not own)</b> is the event of another Task that names it: a Task's History includes the creation of a Task that depends on it, and the cancellation of a skipped Occurrence is filed under its successor through <code>next_occurrences</code>. The journeys assert only the own steps.</p><table><thead><tr><th>Journey</th><th>Result</th><th>History (committed unless stated)</th></tr></thead><tbody>${rows.join("")}</tbody></table>${originalHistory.length ? `<h3>Why the Task being edited has four History entries in the Create journey</h3><p class="source">${originalHistory.join("<br>")}<br>The first two are the Task's own (created, edited by the fixture); the last two are the creation of the two fixture Tasks that depend on it. Not a scope error: the route is the Task's.</p>` : ""}`;
}

function recordTable() {
  const rows = ["compact-light", "compact-dark"]
    .map((a) => {
      const r = first(receipt("after", "frames", a)["overview-record"]);
      return r ? `<tr><th scope="row">${appearanceName[a]}</th><td>${r.marginTop}</td><td>${r.gapToLastOption}px below the last option</td><td>${r.copy.join(" × ")}</td><td>scrollTop ${r.scrolled.scrollTop} of ${r.scrolled.scrollHeight} (client ${r.scrolled.clientHeight})</td></tr>` : "";
    })
    .join("");
  return `<h2>Measured record</h2><p class="source">The Compact overview scrolled to its end, After. Candidate 16 hides the record in the Compact overview (<code>form[data-asking] .editor-record</code>, shell.css:4700–4705); the owner's ruling is that a Task's id with quick copy shows wherever a Task is shown (round 2 deviation). Its margin is c16's Compact 24px (shell.css:5345).</p><table><thead><tr><th>Appearance</th><th>Margin above</th><th>Position</th><th>Copy button</th><th>Scroll</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function ringSection() {
  const ring = geometry["monthly-date"]?.ring;
  const bands = (p) => p.bands.map((b) => `${b.kind} ${b.width}`).join(" · ");
  const pixel = ring
    ? `<h2>The focused Day of month, measured against monthly-date.png</h2><p class="source">The column at x = 400 through the input, sampled every half pixel (CSS px). R is the ring colour (${ring.original.ring.join(", ")} in the original, ${ring.after.ring.join(", ")} here), W the page, F the fill. The original reads <b>W R W R F R W R W</b>: an outline, a 2px gap, a 1px edge. The capture must read the same (a hard assertion in <code>compare.mjs</code>): <b>${ring.matches ? "it does" : "it does not"}</b>. Bands differ by at most half a pixel because the original's sit on half pixels.</p><table><thead><tr><th>Build</th><th>Bands top to bottom (colour, width px)</th></tr></thead><tbody><tr><th scope="row">Original</th><td>${bands(ring.original)}</td></tr><tr><th scope="row">After</th><td>${bands(ring.after)}</td></tr></tbody></table>`
    : "";
  const crop = (src, label) => `<figure><figcaption>${label}</figcaption><div class="crop" role="img" aria-label="${label}" style="background-image:url(${src})"></div></figure>`;
  const first = frame("after", "series", "create-monthly-date", "wide-light");
  const pair = first
    ? `<h2>The ring beside the original</h2><div class="pair-after">${crop("../../../reference/c16/locked-series/monthly-date.png", "Locked original · monthly-date.png")}${crop(first.path, `After · ${short(first.commit)} · create-monthly-date`)}</div>`
    : "";
  return `${pair}${pixel}`;
}

function focusTables() {
  const records = (appearance) => receipt("after", "frames", appearance)["focus-ring"] ?? [];
  const rows = ["wide-light", "wide-dark", "compact-light", "compact-dark"]
    .map((appearance) => {
      const list = records(appearance);
      return `<tr><th scope="row">${appearanceName[appearance]}</th><td>${list.length}</td><td>${list.every((r) => r.visible && r.outlineStyle === "solid" && r.outlineWidth === "2px" && r.outlineOffset === "2px" && r.outlineColor === r.ringColor)}</td><td>${list.filter((r) => r.shape === "edge").every((r) => /inset/u.test(r.boxShadow) && r.boxShadow.includes(r.ringColor))}</td><td>${list.filter((r) => r.shape === "plain").every((r) => !r.boxShadow.includes(r.ringColor))}</td></tr>`;
    })
    .join("");
  const wide = records("wide-light")
    .map((r) => `<tr><th scope="row">${r.label}</th><td>${r.outlineStyle} ${r.outlineWidth}, offset ${r.outlineOffset}</td><td>${r.outlineColor === r.ringColor ? "the ring colour" : r.outlineColor}</td><td>${r.shape === "edge" ? "ring-coloured inset 1px edge" : "keeps its own edge"}</td></tr>`)
    .join("");
  return `${ringSection()}<h2>Computed in the real window, on every focused control</h2><p class="source">The frames scene focuses each control with the keyboard and reads its computed style, against the colour <code>--ring</code> resolves to. The rule is Candidate 16's <code>index.css:215-228</code> at 1a4448eb: <code>:is(button, a[href], input, textarea, select, [role=radio], [role=checkbox], [role=tab], [role=switch]):focus-visible { outline: 2px solid var(--ring); outline-offset: 2px }</code>, which also cancels the tailwind ring. It covers the buttons, the input, the selects and the pattern cards (role radio); the Days toggles take c16's own <code>.weekday-toggle:has(input:focus-visible)</code> (shell.css:3413), the same outline; a calendar day is a <code>button</code> in c16 and a gridcell here, so it takes the same rule. A Button, the input, a select and a day also turn their own 1px edge to the ring colour (shadcn <code>focus-visible:border-ring</code>); a pattern card and a Days toggle have no border width in c16 and keep their edge.</p><table><thead><tr><th>Appearance</th><th>Controls audited</th><th>Outline solid 2px at 2px, colour = --ring</th><th>Edge controls: ring-coloured inset edge</th><th>Cards and toggle keep their edge</th></tr></thead><tbody>${rows}</tbody></table><table><thead><tr><th>Control (Wide Light)</th><th>Outline</th><th>Colour</th><th>Edge</th></tr></thead><tbody>${wide}</tbody></table>`;
}

function dialogFacts(appearance) {
  const mount = first(receipt("after", "frames", appearance)["series-mount"]);
  const focus = first(receipt("after", "frames", appearance)["series-focus-return"]);
  const start = first(receipt("after", "frames", appearance)["start-pick"]);
  const lines = [];
  if (mount) lines.push(`The dialog mounts on <b>${mount.parent}</b>, outside the Task details (inside details: ${mount.insideDetails}, inside editor: ${mount.insideEditor}); it is not styled by them.`);
  if (focus) lines.push(`Closing it returns focus to the <b>${focus.focus.name}</b> button (${focus.focus.tag}, focus-visible ${focus.focus.focusVisible}).`);
  if (start) lines.push(`The Starts calendar offered ${start.offered} days; picking day ${start.day} set ${start.target} (date only; time and zone kept).`);
  return lines;
}

// ---- Boards ----
const createBoard = (id, title, question, state, wideRef, compactRef, wideAppearances) => ({
  id,
  title,
  question,
  geometry: wideRef ? [wideRef.name] : [],
  sections: all.map((appearance) => {
    const wide = appearance.startsWith("wide");
    const isLocked = wide && wideRef && wideRef.appearance === appearance;
    const ref = isLocked ? locked(wideRef.name) : wide ? (wideRef?.c16?.[appearance] ? c16("recurrence", wideRef.c16[appearance], appearance) : none("No reference for this appearance: the locked original covers the other.")) : compactRef ? c16("recurrence", compactRef, appearance) : none("No Compact reference frame; the full-row cards are the brief's allowed change.");
    return { appearance, ref, before: ["series", `stored-${state}`], after: ["series", `create-${state}`], beforeNote: "The held build has no Create state: this is its read-only dialog for a stored Series of the same pattern." };
  }),
  notes: [],
});

const boards = [
  createBoard("weekly", "Create Series · Weekly on chosen days", "Does Create Series draw the locked weekly design: pattern cards, Days, Starts, the 35-in-12-weeks grid and the next five dates?", "weekly", { name: "weekly", appearance: "wide-light", c16: {} }, "weekly-rhythm"),
  createBoard("weekdays", "Create Series · Weekdays", "Does Weekdays draw 58 Occurrences in twelve weeks, five a week, in the locked dark original?", "weekdays", { name: "weekdays-dark", appearance: "wide-dark", c16: { "wide-light": "weekdays" } }, "weekdays"),
  createBoard("daily", "Create Series · Daily", "Does Daily draw 82 Occurrences in twelve weeks, seven a week?", "daily", { name: "daily", appearance: "wide-light", c16: { "wide-dark": "daily" } }, "daily"),
  createBoard("monthly-date", "Create Series · Monthly by date", "Does the 31st draw twelve ribbons, seven months, five skipped and the warning colour?", "monthly-date", { name: "monthly-date", appearance: "wide-light", c16: { "wide-dark": "monthly-date" } }, "monthly-date"),
  createBoard("monthly-position", "Create Series · Monthly by position", "Does the last Friday draw twelve months, none skipped, with the date moving?", "monthly-position", { name: "monthly-position", appearance: "wide-light", c16: { "wide-dark": "monthly-position" } }, "monthly-position"),
  {
    id: "stored",
    title: "Edit Series · a stored weekly Series",
    question: "Does a stored Series open its dialog on its own pattern, days and rhythm, with Skip Occurrence and Save Series?",
    geometry: [],
    sections: all.map((appearance) => ({ appearance, ref: c16("recurrence", "open", appearance), before: ["series", "stored-weekly"], after: ["series", "stored-weekly"], beforeNote: "The held read-only dialog: no pattern cards, no Skip Occurrence, no Save Series." })),
    notes: ["Candidate 16's frame is its Edit dialog for the fixture's own weekly Series (Mon, Wed, Fri). The rewrite's Task is “Review the release metrics”, Mon, Wed, Fri, Sun, so the rhythm counts differ (4 days a week, 48 Occurrences)."],
  },
  {
    id: "stored-states",
    title: "Edit Series · the other stored patterns",
    question: "Does each stored pattern open on its own card, controls and rhythm?",
    geometry: [],
    sections: ["daily", "weekdays", "monthly-date", "monthly-position"].flatMap((state) => ["wide-light", "compact-light"].map((appearance) => ({ appearance, title: state, ref: none("No Candidate 16 frame for this stored state; the Create board for the same pattern is the locked reference."), before: ["series", `stored-${state}`], after: ["series", `stored-${state}`], beforeNote: "The held read-only dialog." }))),
    notes: [],
  },
  {
    id: "custom",
    title: "Edit Series · a custom rule (read only)",
    question: "Does a rule the presets cannot write stay as it is: cards, start and Save off, “RFC 5545 · Read only”, Skip Occurrence still on?",
    geometry: [],
    sections: all.map((appearance) => ({ appearance, ref: none("No design for a custom rule exists in the originals or c16's frames; c16's dialog says “This custom rule is preserved. Preset editing is unavailable.” (recurrence-dialog.tsx:271)."), before: ["series", "stored-custom"], after: ["series", "stored-custom"], beforeNote: "The held read-only dialog." })),
    notes: ["The fixture's fifth extra Series Task, “Trial run”, is <code>FREQ=DAILY;COUNT=5</code>: a rule the presets cannot write."],
  },
  {
    id: "starts",
    title: "Starts calendar",
    question: "Does Starts open a calendar that sets the date and keeps the time?",
    geometry: [],
    sections: all.map((appearance) => ({ appearance, ref: none("The locked originals show the Starts button closed; c16's popover (date-picker.tsx) also edits the time."), before: null, beforeNote: "The held read-only dialog has no start control.", after: ["series", "starts-open"] })),
    notes: [],
  },
  {
    id: "row",
    title: "Recurrence row in the editor",
    question: "Does the When well draw Recurrence as one line, glyph and label left, Edit Series… or Create Series… right, with the date and pattern under it?",
    geometry: [],
    sections: ["wide-light", "wide-dark", "compact-light", "compact-dark"].map((appearance) => ({ appearance, ref: c16("editor", "ready", appearance), before: ["editor", "recurrence-weekly"], after: ["editor", "recurrence-weekly"], beforeNote: "Held line: the label's text overlaps the date in Wide (measured below)." })),
    table: "row",
    notes: [...heldDefect],
  },
  {
    id: "journeys",
    title: "Write journeys: Create, Save, Skip and a Conflict",
    question: "Do Create, Save and Skip write through the existing guarded Intents and read back correctly, and does a refusal keep the draft, send nothing and show the latest accepted values?",
    geometry: [],
    custom: "journeys",
    notes: [],
  },
  {
    id: "focus",
    title: "Focus rings",
    question: "Does every focusable control of the Series dialog draw c16's focus ring: a 2px outline of the ring colour at a 2px offset, with the control's own edge turning to the ring colour where c16's control has a border?",
    geometry: [],
    custom: "focus",
    notes: [],
  },
  {
    id: "record",
    title: "Compact overview scrolled to the Task id record",
    question: "Is the Task id record at the end of the Compact overview, with its 24px margin and a 28px icon-only Copy?",
    geometry: [],
    sections: ["compact-light", "compact-dark"].map((appearance) => ({ appearance, ref: none("Candidate 16 hides the record in the Compact overview; the id is shown by the owner's ruling."), before: ["editor", "overview-record"], after: ["editor", "overview-record"] })),
    table: "record",
    notes: [],
  },
];

const journeySections = [
  { appearance: "wide-light", title: "Create · the dialog before pressing Create Series, and the opened Task", pair: [["series", "journey-create-ready"], ["editor", "journey-create-opened"]] },
  { appearance: "compact-light", title: "Create · Compact", pair: [["series", "journey-create-ready"], ["editor", "journey-create-opened"]] },
  { appearance: "wide-light", title: "Save · the dialog before pressing Save Series, and reopened with the new rule", pair: [["series", "journey-save-ready"], ["series", "journey-save-reopened"]] },
  { appearance: "compact-light", title: "Save · Compact", pair: [["series", "journey-save-ready"], ["series", "journey-save-reopened"]] },
  { appearance: "wide-light", title: "Skip · the dialog before Skip Occurrence, and the editor after", pair: [["series", "journey-skip-ready"], ["editor", "journey-skip-after"]] },
  { appearance: "compact-light", title: "Skip · Compact", pair: [["series", "journey-skip-ready"], ["editor", "journey-skip-after"]] },
  { appearance: "wide-light", title: "Series conflict · refused (nothing sent), reviewed, and started from the latest Version", pair: [["series", "journey-conflict-refused"], ["series", "journey-conflict-reviewed"], ["series", "journey-conflict-started"]] },
  { appearance: "compact-light", title: "Series conflict · Compact", pair: [["series", "journey-conflict-refused"], ["series", "journey-conflict-reviewed"], ["series", "journey-conflict-started"]] },
  { appearance: "wide-light", title: "Editor conflict · refused, reviewed, and started from the latest Version", pair: [["editor", "journey-editor-conflict-refused"], ["editor", "journey-editor-conflict-reviewed"], ["editor", "journey-editor-conflict-started"]] },
  { appearance: "compact-light", title: "Editor conflict · Compact", pair: [["editor", "journey-editor-conflict-refused"], ["editor", "journey-editor-conflict-reviewed"], ["editor", "journey-editor-conflict-started"]] },
];

const style = `<style>.reference-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:start;gap:clamp(.6rem,1.6vw,2rem)}.pair-after.triple{grid-template-columns:repeat(3,minmax(0,1fr))}.pair-after{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:clamp(.6rem,1.6vw,2rem)}.reference-grid figure.compact img,.pair-after figure.compact img{max-width:100%}.checks,.gaps,.deviations{max-width:100ch;padding-inline-start:1.3rem}.checks li,.gaps li,.deviations li{padding-block:.2rem}.kicker{color:var(--muted)}table{border-collapse:collapse;width:100%;font-size:.84rem}th,td{border:1px solid var(--line);padding:.35rem .5rem;text-align:left;vertical-align:top}.crop{inline-size:100%;block-size:170px;background-size:2560px 1854px;background-position:-400px -1070px;background-repeat:no-repeat;border:1px solid var(--line)}.panel-note{color:var(--muted);font-size:.9rem;border:1px dashed var(--line);padding:.6rem}@media(max-width:60rem){.reference-grid,.pair-after{grid-template-columns:1fr}}</style>`;
const nav = (current) =>
  `<nav><a href="index.html">Round 3 boards</a> · ${boards.map((b) => (b.id === current ? `<b>${b.title.split(" · ")[0]}${b.title.includes(" · ") ? " · " + b.title.split(" · ")[1] : ""}</b>` : `<a href="${b.id}.html">${b.title.split(" · ")[0]}${b.title.includes(" · ") ? " · " + b.title.split(" · ")[1] : ""}</a>`)).join(" · ")} · <a href="manifest.json">Manifest</a> · <a href="geometry.json">Geometry</a> · <a href="README.md">Report</a> · <a href="../round-2/index.html">Round 2</a></nav>`;

function page(board) {
  let body = "";
  if (board.custom === "focus") {
    body = ["focus-card", "focus-toggle", "focus-create"]
      .flatMap((state) => ["wide-light", "wide-dark", "compact-light", "compact-dark"].map((appearance) => ({ state, appearance })))
      .map(({ state, appearance }) => {
        const found = frame("after", "series", state, appearance);
        return found ? `<figure class="${appearance.startsWith("compact") ? "compact" : "wide"}"><figcaption>${appearanceName[appearance]} · ${state}</figcaption>${img(found.path, `${state} · ${appearanceName[appearance]}`, "after")}</figure>` : "";
      })
      .join("");
    body = `<section class="pair"><h2>Focus frames (After)</h2><div class="pair-after">${body}</div></section>${focusTables()}`;
  } else if (board.custom === "journeys") {
    body = journeySections
      .map((s) => {
        const figs = s.pair
          .map(([screen, state]) => {
            const found = frame("after", screen, state, s.appearance);
            return `<figure class="${s.appearance.startsWith("compact") ? "compact" : "wide"}"><figcaption>After · ${found ? short(found.commit) : ""} · ${state}</figcaption>${found ? img(found.path, `${s.title} · ${state}`, "after") : '<p class="panel-note">No frame.</p>'}</figure>`;
          })
          .join("");
        return `<section class="pair"><h2>${s.title}</h2><div class="pair-after${s.pair.length === 3 ? " triple" : ""}">${figs}</div></section>`;
      })
      .join("\n");
    body += `<ul class="checks">${[
      "Before has no write journeys: the held dialog is read only, so there is no Before column. The reference for a conflict is STATES.md (“Keep draft; Review conflict opens overlapping fields”); the Conflict resolution view that resolves the overlaps is P1 6886134b, so for now a refusal keeps the draft, sends nothing and loads the latest accepted values read only.",
      "<b>Review fix round 2 (of 3): three layout changes that these frames let you score.</b> (1) <b>The conflict is said first in the Series dialog.</b> The note and its one action are the dialog's second row, under the title and ahead of both columns, so in Compact they are on the screen without scrolling (the action row's y is in the table below); when a refusal lands the block scrolls into view and takes focus, because Save Series is at the bottom of a Compact dialog and the note was at the top. (2) <b>The dialog grid.</b> The rows were <code>auto auto minmax(0, 1fr) auto</code> with the columns in the second <code>auto</code> row, so when the content reached the dialog's maximum height the footer's row shrank to nothing and Skip Occurrence and Save Series were clipped out of the Wide reviewed frame. The columns now sit in the <code>minmax(0, 1fr)</code> row (title row 1, conflict row 2, columns row 3, footer row 4; in Compact, rows 1, 2, 3, 4 and 5), scroll inside it, and the footer stays on the screen. When the content fits nothing moves: the five originals are measured again from this round's Wide frames. (3) <b>The Compact editor's Current Task panel moved to the top of the form.</b> In Compact the Task details are a drill-down and the panel at the end of the form was entirely below the fold in the refused frame; in Wide it stays under the details.",
      ...dialogFacts("wide-light"),
    ].map((x) => `<li>${x}</li>`).join("")}</ul>${journeyTables()}`;
  } else {
    body = board.sections
      .map((section) => {
        const grid = columns.map((column) => figure(column, board, section)).join("");
        const facts = board.id === "weekly" || board.id === "stored" ? dialogFacts(section.appearance) : [];
        return `<section class="pair" id="${section.appearance}${section.title ? `-${section.title}` : ""}"><h2>${section.title ? `${section.title} · ` : ""}${appearanceName[section.appearance]}</h2><div class="reference-grid">${grid}</div>${facts.length ? `<h3>Observed in the real app (After)</h3><ul class="checks">${facts.map((x) => `<li>${x}</li>`).join("")}</ul>` : ""}</section>`;
      })
      .join("\n");
  }
  const tables = [board.geometry?.length ? geometryTable(board.geometry) : "", board.id === "monthly-date" ? ringSection() : "", ["weekdays", "stored"].includes(board.id) ? c16Table() : "", board.table === "row" ? rowTable() : "", board.table === "record" ? recordTable() : ""].join("");
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Round 3 · ${board.title}</title>
<link rel="stylesheet" href="../board.css">${style}
<body>${nav(board.id)}
<main><header><h1>${board.title}</h1><p>${board.question}</p><p class="kicker">Work fixture · 1280×927 Wide or 393×426 Compact · 2× DPR · the same Task and appearance in every column (Wide Create states: the locked original's window)</p></header>
${body}
${tables}
${board.notes.length ? `<h2>Notes</h2><ul class="gaps">${board.notes.map((n) => `<li>${n}</li>`).join("")}</ul>` : ""}
<h2>Deviations from the originals and Candidate 16</h2><ul class="deviations">${deviations.map((n) => `<li>${n}</li>`).join("")}</ul>
</main></html>
`;
}

for (const board of boards) writeFileSync(`${dir}${board.id}.html`, page(board));

const m78 = [
  ["Repeat preset", "c15 draws Repeat as a native select; the Driver has no select primitive (read, click, fill, absent only; fill takes textbox and searchbox).", "harness/src/electron/driver.ts"],
  ["Day of month", "c15's <code>&lt;input type=number&gt;</code> has the spinbutton role; fill is limited to textbox and searchbox.", "c15 recurrence-dialog.tsx:155–167"],
  ["Position in month and Day of week", "Two native selects; no select primitive.", "c15 recurrence-dialog.tsx:174–216"],
  ["Start date", "The popover's day cells are gridcells in the rewrite and buttons in c15; the Driver matches role and name exactly, so each side needs its own step; the Starts edit keeps the time in the rewrite and edits it in c15 (a stated deviation).", "c15 date-picker.tsx:78–126"],
  ["Weekday toggles", "c15 labels them as checkboxes (“Mon”…“Sun”); the rewrite draws buttons with <code>aria-pressed</code>: one step list per side, same intent.", "c15 recurrence-dialog.tsx:119–136"],
  ["Depends on → Add…", "Disabled in the rewrite (“Not available yet”); c15's Create can write initial dependencies. A Create with dependencies is not comparable.", "c15 renderer.tsx:3649–3668"],
  ["Skip Occurrence, Save Series, Create Series", "Reachable: click by exact role and name on both sides.", "—"],
];
const index = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Round 3 · The locked Series editor</title>
<link rel="stylesheet" href="../board.css">${style}
<body><nav><a href="../index.html">Audit index</a> · <a href="../round-2/index.html">Round 2</a> · <a href="manifest.json">Manifest</a> · <a href="geometry.json">Geometry</a> · <a href="README.md">Round 3 report</a></nav>
<main><header><h1>Round 3 · The locked Series editor</h1><p>Each board puts the locked original (or Candidate 16's frame where the originals have none) next to the Before build (<code>${short(manifest.before.commit)}</code>, round 2 plus the held read-only dialog) and this round (<code>${short(manifest.after.commit)}</code>). The five Create boards carry the pixel comparison with the originals.</p><p class="kicker">Captured ${manifest.sources[0].day} · Work fixture plus five extra Series Tasks · Electron 44.9.3</p></header>
<div class="overview">${boards
  .map((b) => {
    const s = b.sections?.[0];
    const thumb = (side) => {
      const spec = side === "before" ? s?.before : s?.after ?? (b.custom === "journeys" ? ["series", "journey-create-ready"] : b.custom === "focus" ? ["series", "focus-card"] : null);
      const f = spec ? frame(side, spec[0], spec[1], s?.appearance ?? "wide-light") : null;
      return f ? `<img loading="lazy" src="${f.path}" alt="${b.title} ${side}">` : "";
    };
    return `<a href="${b.id}.html"><h2>${b.title}</h2><p>${b.question}</p><div class="preview">${thumb("before")}${thumb("after")}</div></a>`;
  })
  .join("\n")}</div>
${geometryTable(Object.keys(geometry).filter((n) => !n.startsWith("c16-")))}${c16Table()}
<h2>Deviations from the originals and Candidate 16</h2><ul class="deviations">${deviations.map((n) => `<li>${n}</li>`).join("")}</ul>
<h2>Held-line defect fixed by this round</h2><ul class="deviations">${heldDefect.map((n) => `<li>${n}</li>`).join("")}</ul>
<h2>M7-8 Driver rows (candidate 15 parity)</h2><p class="source">The M7-8 Driver reaches a control by exact role and name and can fill only textboxes and searchboxes. These controls cannot be driven on both builds with it today; each is a row for one follow-up Task, never a silent skip.</p><table><thead><tr><th>Control</th><th>What blocks it</th><th>Source</th></tr></thead><tbody>${m78.map(([a, b, c]) => `<tr><th scope="row">${a}</th><td>${b}</td><td>${c}</td></tr>`).join("")}</tbody></table>
</main></html>
`;
writeFileSync(`${dir}index.html`, index);
console.log(JSON.stringify({ boards: boards.length + 1 }));

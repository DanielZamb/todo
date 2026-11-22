import assert from "node:assert/strict";

const planning = ["today", "overdue", "scheduled", "inbox"];
const title = "Prepare launch notes";
const titleSelector = ".task-title, .task-open";
const renderedGroups = `[...document.querySelectorAll("section[aria-label]")]
  .map(section => ({
    name: section.getAttribute("aria-label"),
    tasks: [...section.querySelectorAll(".task-row")].map(row =>
      row.querySelector(${JSON.stringify(titleSelector)})?.textContent).sort(),
  })).filter(group => group.tasks.length)`;

function expectedGroups(state, name, candidate) {
  const groups = state.planning[name];
  if (candidate || name !== "today") return groups;
  return groups.map((group) => group.name === "Scheduled today"
    ? { ...group, tasks: group.tasks.filter((task) => task !== title) }
    : group);
}

export async function capturePlanning({
  candidate, compact, state, click, evaluate, pause, report, scrollIntoView, shot,
}) {
  const waitFor = async (expression, predicate, label) => {
    const deadline = Date.now() + 5500;
    let observed = await evaluate(expression);
    while (!predicate(observed) && Date.now() < deadline) {
      await pause(90);
      observed = await evaluate(expression);
    }
    assert.ok(predicate(observed), `${label}: ${JSON.stringify(observed)}`);
    return observed;
  };
  const openNavigator = () => click("button", "Navigate tasks");
  const openView = async (name) => {
    if (compact) await openNavigator();
    await click(compact ? "menuitemradio" : "button", new RegExp(`^${name}(?:$| \\d)`, "i"));
  };
  const scrollMember = async (group, name) => {
    const parent = `section[aria-label="${group}"]`;
    const index = await evaluate(`[...document.querySelectorAll(${JSON.stringify(parent + " .task-row")})]
      .findIndex(row => row.querySelector(${JSON.stringify(titleSelector)})?.textContent === ${JSON.stringify(name)})`);
    assert.ok(index >= 0, `Missing ${name} in ${group}`);
    const selector = `${parent} .task-row:nth-child(${index + 1})`;
    await scrollIntoView(selector, name);
    await waitFor(`(() => {
      const row = document.querySelector(${JSON.stringify(selector)});
      if (!row) return false;
      const {left, top, width, height} = row.getBoundingClientRect();
      const hit = document.elementFromPoint(left + width / 2, top + height / 2);
      return hit && row.contains(hit);
    })()`, Boolean, `${name} must be visible in ${group}`);
  };

  for (const name of planning) {
    await openView(name);
    const expected = expectedGroups(state, name, candidate);
    const seen = await waitFor(renderedGroups, (groups) =>
      JSON.stringify(groups) === JSON.stringify(expected), `Rendered ${name} groups`);
    report({
      kind: "planning-readback", screen: name, groups: seen,
      ...(name === "today" && { membershipCount: seen.filter(({ tasks }) => tasks.includes(title)).length }),
    });
    await shot("list", name, true);
    if (name === "today") {
      await scrollMember("Due today", title);
      await shot("list", "today-due-member", true);
      const scheduled = seen.find(({ name }) => name === "Scheduled today");
      const member = candidate ? title : scheduled.tasks[0];
      await scrollMember("Scheduled today", member);
      await shot("list", "today-scheduled-group", true);
    }
  }

  if (compact) await openNavigator();
  else await click("button", candidate ? "Profile" : "Profile: Work");
  await click("menuitemradio", /^Personal$/i);
  await waitFor(`({
    empty: document.querySelectorAll(".task-row").length === 0,
    profileVisible: /\\bPersonal\\b/u.test(document.body.innerText)
  })`, ({ empty, profileVisible }) => empty && profileVisible, "Empty Personal Profile");
  if (!candidate) {
    await openView("inbox");
    await waitFor('document.querySelectorAll(".task-row").length === 0', Boolean, "Empty Personal Inbox");
  }
  report({ kind: "planning-readback", screen: "empty-profile", profile: "Personal", taskCount: 0 });
  await shot("list", "empty-profile");
}

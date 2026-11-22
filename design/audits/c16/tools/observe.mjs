export function observe({ geometry, titles }) {
  const root = document.documentElement;
  const view = {
    width: innerWidth,
    height: innerHeight,
    dpr: devicePixelRatio,
    theme: root.dataset.appearance ?? (root.classList.contains("dark") ? "dark" : "light"),
    colorScheme: getComputedStyle(root).colorScheme,
    profile: document.querySelector(".task-version")?.textContent,
    calendarDay: new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Bogota", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date()),
  };
  const rect = (node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return { x, y, width, height };
  };
  const structure = (node) => Array.from(node.children, (child) => ({
    tag: child.tagName.toLowerCase(),
    label: child.getAttribute("aria-label"),
    className: typeof child.className === "string" ? child.className : "",
    children: child.children.length,
    ...rect(child),
  })).filter((child) => child.width && child.height);
  const rows = geometry ? [...document.querySelectorAll(".task-row")].flatMap((row) => {
    const titleSelectors = [".task-title", ".task-open span", ".task-open", "h3"];
    const titleSelector = titleSelectors.find((selector) => row.querySelector(selector));
    const title = titleSelector ? row.querySelector(titleSelector) : null;
    const wrapper = row.querySelector("h3");
    if (!title || !titles.includes(title.textContent)) return [];
    const box = rect(row);
    if (!box.width || !box.height) return [];
    const style = getComputedStyle(row);
    const titleStyle = getComputedStyle(title);
    const next = row.nextElementSibling;
    const scroller = row.closest(".shell-list, .task-list, .task-pane");
    const limit = scroller?.getBoundingClientRect();
    return [{
      title: title.textContent,
      ...box,
      gutter: next?.matches(".task-row") ? next.getBoundingClientRect().top - (box.y + box.height) : null,
      titleSelector,
      fontWeight: titleStyle.fontWeight,
      outerHeadingWeight: wrapper ? getComputedStyle(wrapper).fontWeight : null,
      textDecoration: titleStyle.textDecorationLine,
      selected: row.getAttribute("data-selected"),
      group: row.closest(".task-group")?.getAttribute("aria-label"),
      boxShadow: style.boxShadow,
      beforeShadow: getComputedStyle(row, "::before").boxShadow,
      outline: style.outline,
      border: style.border,
      overflowX: row.scrollWidth > row.clientWidth,
      titleOverflowX: title.scrollWidth > title.clientWidth,
      clippedByScroller: limit ? box.y < limit.top || box.y + box.height > limit.bottom : null,
      children: structure(row),
    }];
  }) : null;
  const regions = geometry
    ? [...document.querySelectorAll("main, aside, .task-pane, .editor, .task-editor, .task-details, .task-group")]
        .filter((node) => node.getBoundingClientRect().width > 0)
        .map((node) => ({
          className: node.className,
          label: node.getAttribute("aria-label"),
          ...rect(node),
          contentWidth: node.scrollWidth,
          contentHeight: node.scrollHeight,
          children: structure(node),
        }))
    : null;
  return {
    view, rows, regions,
    status: [...document.querySelectorAll('[role="status"], [role="alert"]')]
      .filter((node) => node.getClientRects().length).map((node) => node.innerText).filter(Boolean),
    pageText: document.body.innerText,
    populatedSecret: [...document.querySelectorAll('input[type="password"],[data-agent-secret]')]
      .some((input) => input.value.length > 0),
  };
}

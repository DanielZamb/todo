export function inspectContrast(contrast, menu) {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const pixels = canvas.getContext("2d");
  const node = document.querySelector(menu ? ".task-row-menu code" : ".shell-more-trigger circle");
  if (!node || !pixels) throw new Error("Missing color target or canvas");

  function measure() {
    const ancestors = [];
    for (let current = node; current; current = current.parentElement) {
      const style = getComputedStyle(current);
      ancestors.unshift({
        tag: current.tagName.toLowerCase(), classes: current.getAttribute("class"),
        role: current.getAttribute("role"), highlighted: current.hasAttribute("data-highlighted"),
        color: style.color, background: style.backgroundColor,
        image: style.backgroundImage, opacity: style.opacity,
      });
    }
    if (ancestors.some(({ image, opacity }) => image !== "none" || opacity !== "1"))
      throw new Error("The color target has an unmodeled background layer");
    pixels.clearRect(0, 0, 1, 1);
    function composite(layers) {
      for (const { background } of layers) {
        pixels.fillStyle = background;
        pixels.fillRect(0, 0, 1, 1);
      }
      const [red, green, blue, alpha] = pixels.getImageData(0, 0, 1, 1).data;
      if (alpha !== 255) throw new Error("Expected an opaque composited background");
      return `rgb(${red}, ${green}, ${blue})`;
    }
    const ancestorBackground = composite(ancestors.slice(0, -1));
    const background = composite(ancestors.slice(-1));
    const style = getComputedStyle(node);
    const foreground = menu ? style.color : style.fill;
    const selectors = menu ? [
      "code", ".task-identity code", ".task-row-identity code", ".task-row-menu code",
      ".task-row-actions:has(.task-row-copy-status:not(:empty)) .task-row-identity code",
      ".task-row-actions:has(.task-row-copy-status:not(:empty)) code",
    ].map((selector) => ({ selector, matches: node.matches(selector) })) : [];
    return {
      foreground, background, ancestorBackground, ownBackground: style.backgroundColor,
      ratio: contrast(foreground, background), ancestors, selectors,
      ...(!menu && { glyphs: node.parentElement.querySelectorAll("circle").length, stroke: style.stroke }),
    };
  }

  const current = measure();
  if (!menu) return { current };
  const oldStyle = node.getAttribute("style");
  try {
    // Restore only the packaged fill for one reading, without producing a frame.
    node.style.background = "var(--ui-muted)";
    return { current, restoredOldFill: measure() };
  } finally {
    if (oldStyle === null) node.removeAttribute("style");
    else node.setAttribute("style", oldStyle);
  }
}

// Contrast of one text node against the opaque background its ancestors composite to.
// Self-contained: it is serialized into the renderer, so it may not import anything.
export function inspectText(contrast, selector) {
  const node = document.querySelector(selector);
  if (!node) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const pixels = canvas.getContext("2d");
  const layers = [];
  for (let current = node; current; current = current.parentElement) {
    const style = getComputedStyle(current);
    if (style.backgroundImage !== "none" || style.opacity !== "1") {
      return { selector, unmodeled: true, element: current.className };
    }
    layers.unshift(style.backgroundColor);
  }
  pixels.clearRect(0, 0, 1, 1);
  for (const background of layers) {
    pixels.fillStyle = background;
    pixels.fillRect(0, 0, 1, 1);
  }
  const [red, green, blue, alpha] = pixels.getImageData(0, 0, 1, 1).data;
  if (alpha !== 255) return { selector, unmodeled: true, element: "translucent root" };
  const foreground = getComputedStyle(node).color;
  const background = `rgb(${red}, ${green}, ${blue})`;
  return { selector, foreground, background, ratio: contrast(foreground, background), text: node.textContent };
}

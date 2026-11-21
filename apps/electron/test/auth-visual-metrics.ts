export function createContrast() {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) throw new Error("The renderer has no 2D color conversion.");
  function luminance(style: string) {
    if (!context) throw new Error("Missing color conversion.");
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = style;
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
    if (
      red === undefined ||
      green === undefined ||
      blue === undefined ||
      alpha !== 255
    )
      throw new Error("Expected opaque colors for contrast.");
    const linear = (component: number) => {
      const value = component / 255;
      return value <= 0.04045
        ? value / 12.92
        : ((value + 0.055) / 1.055) ** 2.4;
    };
    return (
      0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
    );
  }
  return (a: string, b: string) => {
    const left = luminance(a) + 0.05;
    const right = luminance(b) + 0.05;
    return Number((Math.max(left, right) / Math.min(left, right)).toFixed(2));
  };
}

type Contrast = ReturnType<typeof createContrast>;

export function signInMetrics(contrast: Contrast) {
  const field = document.querySelector(
    '[data-slot="input"][data-agent-secret]',
  );
  const primary = document.querySelector('.access-primary[data-slot="button"]');
  const method = document.querySelector('.access-method[data-slot="button"]');
  const toggle = document.querySelector('.access-reveal [data-slot="switch"]');
  const thumb = toggle?.querySelector('[data-slot="switch-thumb"]');
  if (!field || !primary || !method || !toggle || !thumb)
    throw new Error("Missing signed-out ui-sdk parts.");

  const page = getComputedStyle(document.body).backgroundColor;
  const input = getComputedStyle(field);
  const submit = getComputedStyle(primary);
  const ghost = getComputedStyle(method);
  const switchRoot = getComputedStyle(toggle);
  const track = getComputedStyle(toggle, "::before");
  const knob = getComputedStyle(thumb);
  const switchBounds = toggle.getBoundingClientRect();
  const thumbBounds = thumb.getBoundingClientRect();
  const methodOnCanvas = ghost.backgroundColor === "rgba(0, 0, 0, 0)";
  return {
    appearance: document.documentElement.dataset.appearance,
    token: getComputedStyle(document.documentElement)
      .getPropertyValue("--radius")
      .trim(),
    field: {
      height: field.getBoundingClientRect().height,
      radius: input.borderTopLeftRadius,
      edge: contrast(input.borderTopColor, page),
    },
    primary: {
      height: primary.getBoundingClientRect().height,
      radius: submit.borderTopLeftRadius,
      text: contrast(submit.color, submit.backgroundColor),
      variant: primary.getAttribute("data-variant"),
    },
    ghost: {
      height: method.getBoundingClientRect().height,
      radius: ghost.borderTopLeftRadius,
      text: contrast(
        ghost.color,
        methodOnCanvas ? page : ghost.backgroundColor,
      ),
      variant: method.getAttribute("data-variant"),
      foreground: ghost.color,
      fill: methodOnCanvas ? page : ghost.backgroundColor,
      transparent: methodOnCanvas,
      hovered: method.matches(":hover"),
      focused: method.matches(":focus-visible"),
      underline: ghost.textDecorationLine,
      outline: ghost.outlineWidth,
      offset: ghost.outlineOffset,
      focusContrast:
        ghost.outlineStyle === "solid"
          ? contrast(ghost.outlineColor, page)
          : null,
    },
    reveal: {
      checked: toggle.getAttribute("aria-checked"),
      height: switchBounds.height,
      width: switchBounds.width,
      radius: switchRoot.borderTopLeftRadius,
      track:
        switchBounds.height -
        Number.parseFloat(track.top) -
        Number.parseFloat(track.bottom),
      trackRadius: track.borderTopLeftRadius,
      thumbWidth: thumbBounds.width,
      thumbHeight: thumbBounds.height,
      thumbRadius: knob.borderTopLeftRadius,
      thumbLeft: thumbBounds.left - switchBounds.left,
      edge: contrast(track.borderTopColor, page),
      thumb: contrast(knob.backgroundColor, track.backgroundColor),
    },
  };
}

export function currentProfileMetrics(contrast: Contrast) {
  const menu = document.querySelector(".shell-profile-menu");
  const selected = menu?.querySelector(
    '[role="menuitemradio"][aria-checked="true"]',
  );
  const alternate = menu?.querySelector(
    '[role="menuitemradio"][aria-checked="false"]',
  );
  const label = selected?.querySelector("span");
  const check = selected?.querySelector('[data-slot="menu-item-indicator"]');
  if (!selected || !alternate || !label || !check || !menu)
    throw new Error("Missing the current Profile radio indicator.");
  const row = getComputedStyle(selected);
  const unchecked = getComputedStyle(alternate);
  const bounds = selected.getBoundingClientRect();
  const text = label.getBoundingClientRect();
  const indicator = check.getBoundingClientRect();
  const background = getComputedStyle(menu).backgroundColor;
  return {
    name: label.textContent,
    declaredChecked: selected.getAttribute("aria-checked"),
    enabled: selected.getAttribute("aria-disabled") !== "true",
    equallyOpaque: row.opacity === "1" && row.opacity === unchecked.opacity,
    sameForeground: row.color === unchecked.color,
    foreground: row.color,
    background,
    textContrast: contrast(
      row.color,
      row.backgroundColor === "rgba(0, 0, 0, 0)"
        ? background
        : row.backgroundColor,
    ),
    indicator: {
      width: indicator.width,
      height: indicator.height,
      gap: indicator.left - text.right,
      rightPadding: bounds.right - indicator.right,
    },
  };
}

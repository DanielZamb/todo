// Scrolls only the note's own scroll region so revealing a conflict note
// never pushes the Task headline behind the sticky panel header or scrolls
// an outer pane.

function pixels(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function findScrollContainer(element: HTMLElement): HTMLElement | null {
  const known = element.closest<HTMLElement>(
    ".task-editor-body, .series-scroll",
  );
  if (known) return known;
  let current = element.parentElement;
  while (current) {
    const overflowY = globalThis.getComputedStyle?.(current).overflowY;
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      current.scrollHeight > current.clientHeight
    ) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

export function revealConflictNote(element: HTMLElement | null): boolean {
  if (!element) return false;
  const container = findScrollContainer(element);
  if (!container) return false;
  const containerRect = container.getBoundingClientRect();
  const visibleHeight = container.clientHeight || containerRect.height;
  if (visibleHeight <= 0) return false;
  const elementRect = element.getBoundingClientRect();
  const containerStyle = globalThis.getComputedStyle?.(container);
  const elementStyle = globalThis.getComputedStyle?.(element);
  const padTop =
    pixels(containerStyle?.scrollPaddingTop) ||
    pixels(containerStyle?.paddingTop);
  const marginTop = pixels(elementStyle?.scrollMarginTop);
  const topClearance = Math.max(padTop, marginTop);
  const offsetTop = container.scrollTop + (elementRect.top - containerRect.top);
  const offsetBottom = offsetTop + elementRect.height;
  if (
    offsetTop >= container.scrollTop + padTop &&
    offsetBottom <= container.scrollTop + visibleHeight
  ) {
    return false;
  }
  const previous = container.scrollTop;
  let next: number;
  if (offsetBottom <= visibleHeight) {
    next = 0;
  } else {
    const maxScroll = Math.max(0, container.scrollHeight - visibleHeight);
    if (offsetTop < container.scrollTop + padTop) {
      next = Math.max(0, offsetTop - topClearance);
    } else {
      next = Math.max(0, Math.min(maxScroll, offsetBottom - visibleHeight));
    }
  }
  if (next === previous) return false;
  container.scrollTop = next;
  return true;
}

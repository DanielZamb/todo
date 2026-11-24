import { expect, it } from "@effect/vitest";
import { Dialog } from "@ui-sdk/react/dialog";
import { createElement, StrictMode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { revealConflictNote } from "./conflict-scroll.ts";
import { SeriesConflictNotice } from "./series-conflict.tsx";
import { TaskConflict } from "./task-conflict.tsx";
import { fixtureTask } from "./task-fixture.ts";

type RectInput = {
  readonly top: number;
  readonly height: number;
};

function makeScrollElement({
  className = "",
  clientHeight = 0,
  scrollHeight = 0,
  initialScrollTop = 0,
  overflowY = "visible",
  scrollPaddingTop = "0px",
  paddingTop = "0px",
  scrollMarginTop = "0px",
  staticTop = 0,
  height = 0,
  parent = null,
}: {
  className?: string;
  clientHeight?: number;
  scrollHeight?: number;
  initialScrollTop?: number;
  overflowY?: string;
  scrollPaddingTop?: string;
  paddingTop?: string;
  scrollMarginTop?: string;
  staticTop?: number;
  height?: number;
  parent?: MockElement | null;
}) {
  let currentScrollTop = initialScrollTop;
  const classes = new Set(className.split(/\s+/).filter(Boolean));
  const element: MockElement = {
    className,
    clientHeight,
    scrollHeight,
    parentElement: parent,
    computedStyle: {
      overflowY,
      scrollPaddingTop,
      paddingTop,
      scrollMarginTop,
    },
    get scrollTop() {
      return currentScrollTop;
    },
    set scrollTop(value: number) {
      currentScrollTop = value;
    },
    closest(selector: string) {
      const targets = selector
        .split(",")
        .map((part) => part.trim().replace(/^\./, ""))
        .filter(Boolean);
      let cursor: MockElement | null = element;
      while (cursor) {
        if (targets.some((target) => cursor?.hasClass(target))) return cursor;
        cursor = cursor.parentElement;
      }
      return null;
    },
    hasClass(token: string) {
      return classes.has(token);
    },
    getBoundingClientRect(): RectInput {
      let ancestorScroll = 0;
      let cursor: MockElement | null = element.parentElement;
      while (cursor) {
        ancestorScroll += cursor.scrollTop;
        cursor = cursor.parentElement;
      }
      return { top: staticTop - ancestorScroll, height };
    },
  };
  return element;
}

type MockElement = {
  readonly className: string;
  readonly clientHeight: number;
  readonly scrollHeight: number;
  readonly parentElement: MockElement | null;
  readonly computedStyle: {
    readonly overflowY: string;
    readonly scrollPaddingTop: string;
    readonly paddingTop: string;
    readonly scrollMarginTop: string;
  };
  scrollTop: number;
  closest: (selector: string) => MockElement | null;
  hasClass: (token: string) => boolean;
  getBoundingClientRect: () => RectInput;
};

function withComputedStyle<T>(run: () => T): T {
  const previous = globalThis.getComputedStyle;
  globalThis.getComputedStyle = ((el: unknown) =>
    (el as MockElement).computedStyle ?? {}) as typeof getComputedStyle;
  try {
    return run();
  } finally {
    globalThis.getComputedStyle = previous;
  }
}

it("returns false when element is null, lacks a scroll container, or viewport height is zero", () => {
  expect(revealConflictNote(null)).toBe(false);

  const orphan = makeScrollElement({ staticTop: 20, height: 100 });
  expect(
    withComputedStyle(() =>
      revealConflictNote(orphan as unknown as HTMLElement),
    ),
  ).toBe(false);

  const zeroBody = makeScrollElement({
    className: "task-editor-body",
    clientHeight: 0,
    scrollHeight: 0,
    staticTop: 0,
    height: 0,
  });
  const zeroNote = makeScrollElement({
    className: "task-conflict",
    staticTop: 18,
    height: 110,
    parent: zeroBody,
  });
  expect(
    withComputedStyle(() =>
      revealConflictNote(zeroNote as unknown as HTMLElement),
    ),
  ).toBe(false);
});

it("is an idempotent no-op when the note is already fully visible inside .task-editor-body", () => {
  const detailPane = makeScrollElement({
    className: "shell-detail",
    clientHeight: 600,
    scrollHeight: 1200,
    initialScrollTop: 150,
    overflowY: "auto",
  });
  const editorBody = makeScrollElement({
    className: "task-editor-body",
    clientHeight: 500,
    scrollHeight: 900,
    initialScrollTop: 0,
    overflowY: "auto",
    scrollPaddingTop: "8px",
    paddingTop: "18px",
    staticTop: 0,
    height: 500,
    parent: detailPane,
  });
  const note = makeScrollElement({
    className: "task-conflict",
    scrollMarginTop: "24px",
    staticTop: 18,
    height: 120,
    parent: editorBody,
  });

  const changed = withComputedStyle(() =>
    revealConflictNote(note as unknown as HTMLElement),
  );
  expect(changed).toBe(false);
  expect(editorBody.scrollTop).toBe(0);
  expect(detailPane.scrollTop).toBe(150);
});

it("snaps .task-editor-body cleanly to scrollTop = 0 when a top conflict note returns while scrolled down, without touching outer scroll containers", () => {
  const outer = makeScrollElement({
    className: "shell-detail",
    clientHeight: 600,
    scrollHeight: 1200,
    initialScrollTop: 240,
    overflowY: "auto",
  });
  const editorBody = makeScrollElement({
    className: "task-editor-body",
    clientHeight: 500,
    scrollHeight: 950,
    initialScrollTop: 320,
    overflowY: "auto",
    scrollPaddingTop: "8px",
    paddingTop: "18px",
    staticTop: 75,
    height: 500,
    parent: outer,
  });
  // Top conflict note sits below initial padding (offsetTop=45, height=120, offsetBottom=165 <= 500).
  // Without snapping to 0 when the note fits from the top, 45 - scrollMarginTop(24) = 21 would remain clipped.
  const note = makeScrollElement({
    className: "task-conflict",
    scrollMarginTop: "24px",
    staticTop: 120,
    height: 120,
    parent: editorBody,
  });

  const first = withComputedStyle(() =>
    revealConflictNote(note as unknown as HTMLElement),
  );
  expect(first).toBe(true);
  expect(editorBody.scrollTop).toBe(0);
  expect(outer.scrollTop).toBe(240);

  // StrictMode double-effect invocation once snapped is an idempotent no-op.
  const second = withComputedStyle(() =>
    revealConflictNote(note as unknown as HTMLElement),
  );
  expect(second).toBe(false);
  expect(editorBody.scrollTop).toBe(0);
});

it("snaps .series-scroll cleanly to scrollTop = 0 without touching outer scroll ancestors", () => {
  const outer = makeScrollElement({
    className: "shell-pane",
    clientHeight: 700,
    scrollHeight: 1400,
    initialScrollTop: 180,
    overflowY: "auto",
  });
  const seriesScroll = makeScrollElement({
    className: "series-scroll",
    clientHeight: 480,
    scrollHeight: 820,
    initialScrollTop: 400,
    overflowY: "auto",
    scrollPaddingTop: "8px",
    paddingTop: "4px",
    staticTop: 80,
    height: 480,
    parent: outer,
  });
  const block = makeScrollElement({
    className: "series-conflict-block",
    scrollMarginTop: "8px",
    staticTop: 84,
    height: 96,
    parent: seriesScroll,
  });

  const changed = withComputedStyle(() =>
    revealConflictNote(block as unknown as HTMLElement),
  );
  expect(changed).toBe(true);
  expect(seriesScroll.scrollTop).toBe(0);
  expect(outer.scrollTop).toBe(180);
});

it("scrolls only the immediate container when a note sits below the fold and cannot fit from 0", () => {
  const outer = makeScrollElement({
    className: "shell-detail",
    clientHeight: 600,
    scrollHeight: 1200,
    initialScrollTop: 95,
    overflowY: "auto",
  });
  const container = makeScrollElement({
    className: "custom-scroll",
    clientHeight: 300,
    scrollHeight: 900,
    initialScrollTop: 0,
    overflowY: "auto",
    scrollPaddingTop: "8px",
    staticTop: 50,
    height: 300,
    parent: outer,
  });
  const note = makeScrollElement({
    className: "task-conflict",
    scrollMarginTop: "24px",
    staticTop: 420,
    height: 110,
    parent: container,
  });

  const changed = withComputedStyle(() =>
    revealConflictNote(note as unknown as HTMLElement),
  );
  expect(changed).toBe(true);
  expect(container.scrollTop).toBe(180);
  expect(outer.scrollTop).toBe(95);
});

it("renders TaskConflict and SeriesConflictNotice cleanly inside React <StrictMode>", () => {
  const latest = fixtureTask({ version: 7 as never });
  const taskHtml = renderToStaticMarkup(
    createElement(
      StrictMode,
      null,
      createElement(TaskConflict, {
        latest,
        reviewRef: null,
        onReview: () => {},
      }),
    ),
  );
  expect(taskHtml).toContain('aria-label="Conflict"');
  expect(taskHtml).toContain("Version 7 was accepted");

  const seriesHtml = renderToStaticMarkup(
    createElement(
      StrictMode,
      null,
      createElement(
        Dialog,
        { open: true },
        createElement(SeriesConflictNotice, {
          conflict: { latest } as never,
          onReview: () => {},
        }),
      ),
    ),
  );
  expect(seriesHtml).toContain('class="series-conflict-block"');
  expect(seriesHtml).toContain("Version 7 was accepted");
});

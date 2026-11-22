import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Shell } from "./shell.tsx";

const draw = (compact: boolean, takeover?: boolean, record?: boolean) => {
  globalThis.document = {
    documentElement: { dataset: {} },
    addEventListener() {},
    removeEventListener() {},
  } as unknown as Document;
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
  } as unknown as typeof globalThis & Window;
  globalThis.matchMedia = ((query: string) => ({
    matches: compact,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;
  return renderToStaticMarkup(
    <Shell
      setCompact={async () => {}}
      detail={<p>the details</p>}
      takeover={takeover ? <p>the view</p> : undefined}
      record={record ? <p>the record</p> : undefined}
    />,
  );
};

it("puts a takeover in the work area beside the sidebar in Wide, with the list and the details kept but hidden", () => {
  const html = draw(false, true);
  expect(html).toContain('<div class="shell-takeover"><p>the view</p></div>');
  expect(html).toContain(
    '<aside class="shell-detail" aria-label="Task details" hidden="">',
  );
  expect(html).toMatch(/<main hidden="" class="shell-pane/);
  expect(html).toContain("<nav");
});

it("gives it the whole window in Compact", () => {
  const html = draw(true, true);
  expect(html).toContain('<div class="shell-takeover"><p>the view</p></div>');
  expect(html).toContain('aria-label="Task details" hidden=""');
  expect(html).toMatch(/<main hidden="" class="shell-pane/);
});

it("draws nothing extra without one: the details show and the list is not hidden by it", () => {
  const html = draw(false);
  expect(html).not.toContain("shell-takeover");
  expect(html).toContain(
    '<aside class="shell-detail" aria-label="Task details">',
  );
  expect(html).not.toMatch(/<main hidden=""/);
});

it("puts a record in the main pane beside the details in Wide: the list stays, hidden, and the details stay shown", () => {
  const html = draw(false, false, true);
  expect(html).toContain('<div class="shell-record"><p>the record</p></div>');
  expect(html).toMatch(/<main hidden="" class="shell-pane/);
  expect(html).toContain(
    '<aside class="shell-detail" aria-label="Task details">',
  );
  expect(html.indexOf("shell-record")).toBeLessThan(
    html.indexOf("shell-detail"),
  );
  expect(html.indexOf("shell-pane")).toBeLessThan(html.indexOf("shell-record"));
});

it("leaves a record to the host in Compact, which has no room for it beside the details", () => {
  const html = draw(true, false, true);
  expect(html).not.toContain("shell-record");
  expect(html).not.toContain("the record");
});

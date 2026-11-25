import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { resolveInitialAppearance } from "../shell/appearance-init.ts";
import { SignIn } from "./access.tsx";

it("renders AppMark, subtitle, noValidate form, and disabled Sign in when input starts empty", () => {
  const html = renderToStaticMarkup(
    <SignIn
      submit={() => {}}
      onInitializeOwner={async () => ({ ok: true })}
      onResetPassphrase={async () => ({ ok: true, revoked: 0 }) as never}
    />,
  );
  expect(html).toContain('class="access-mark"');
  expect(html).toContain("Sign in to Todo");
  expect(html).toContain("Sign in to your local tasks.");
  expect(html).toContain('noValidate=""');
  expect(html).not.toContain('required=""');
  expect(html).toContain(
    '<button class="access-primary" data-variant="solid" data-slot="button" type="submit" disabled="" aria-disabled="true" data-disabled="">Sign in</button>',
  );
  expect(html).toContain("Use an Access Token");
  expect(html).toContain("Reset passphrase…");
  expect(html).toContain("First run? Set up Owner &amp; Profile");
});

it("resolves prefers-color-scheme: dark on cold load only when appearance is unset", () => {
  expect(resolveInitialAppearance(undefined, true)).toBe("dark");
  expect(resolveInitialAppearance(undefined, false)).toBe("light");
  expect(resolveInitialAppearance("light", true)).toBe("light");
  expect(resolveInitialAppearance("dark", false)).toBe("dark");
});

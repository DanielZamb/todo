import { expect, it } from "@effect/vitest";
import { validateElectronFilePath } from "./attachment-validation.ts";

it("accepts an absolute path of either platform, and refuses what Windows runs when it is opened", () => {
  for (const path of [
    "/Users/owner/plan.md",
    "C:\\Users\\owner\\plan.md",
    "c:/Users/owner/plan.md",
  ])
    expect(validateElectronFilePath(path).ok, path).toBe(true);
  for (const path of [
    "plan.md",
    "C:plan.md",
    "\\\\server\\share\\plan.md",
    "\\plan.md",
  ])
    expect(validateElectronFilePath(path), path).toMatchObject({
      ok: false,
      code: "invalid_path",
    });
  for (const path of ["C:\\in\\setup.lnk", "C:\\in\\RUN.PS1", "C:\\a.hta"])
    expect(validateElectronFilePath(path), path).toMatchObject({
      ok: false,
      code: "executable_refused",
    });
});

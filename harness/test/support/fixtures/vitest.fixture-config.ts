import { defineConfig } from "vitest/config";

// The project of port-trap.test.ts's child vitest run: the port-free project's setup file over two fixture files.
export default defineConfig({
  test: {
    include: ["test/support/fixtures/*.fixture.ts"],
    setupFiles: ["./test/support/port-trap-setup.ts"],
  },
});

import { defineConfig } from "vitest/config";

// The tests that need a real Electron, which `pnpm test:electron` at the root downloads first. They run the built
// packages, as an app does, so nothing here resolves to a package's source.
export default defineConfig({
  test: {
    include: ["test/permissions/electron/*.electron.ts"],
  },
});

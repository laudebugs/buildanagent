import { createRequire } from "node:module";
import { defineConfig } from "vitest/config";

// Every test file runs after the offline setup in test/setup.ts: non-loopback fetch throws, a set provider key fails
// the run, and real model requests are off (docs/guidelines/testing.md).
//
// Node tests resolve through the SSR conditions. Vite 8 replaces its defaults with this list instead of adding to
// it, so `source` (our workspace packages' src/ entries, ADR 0050) comes first and Vite's `defaultServerConditions`
// follow. `vitest/config` doesn't re-export them, so they are spelled out, and
// packages/gateway/test/vite-conditions.test.ts fails if they drift from the Vite that Vitest runs on.
//
// Bun can't run esbuild when the optimizer is on. With `deps.optimizer.ssr` enabled, Vite appends `?v=<hash>` to the
// path of every dependency it resolves, Bun keeps that query in a CommonJS module's `__filename`, and esbuild's check
// that its file is named `main.js` in a `lib` folder fails ("The esbuild JavaScript API cannot be
// bundled"), because `main.js?v=<hash>` fails its basename test. That stops test/cloudflare from loading. Node drops the query, so the plugin is Bun-only: it is not registered under Node, and
// Node never requires esbuild when it loads this config. The plugin serves `esbuild` as a module that requires the
// package by its plain path. `deps.optimizer.ssr.exclude`, `noDiscovery` and `server.deps.external` don't help, and
// returning an external id from `resolveId` works on a cold cache only.
const ESBUILD = "\0esbuild-unversioned";

const esbuildUnversioned = {
  name: "esbuild-unversioned",
  enforce: "pre" as const,
  resolveId: { filter: { id: /^esbuild$/ }, handler: () => ESBUILD },
  load: {
    filter: { id: new RegExp(`^${ESBUILD}$`) },
    handler() {
      const require = createRequire(import.meta.url);
      const names = Object.keys(require("esbuild")).filter((name) => name !== "default");
      return [
        `import { createRequire } from "node:module";`,
        `const esbuild = createRequire(${JSON.stringify(require.resolve("esbuild"))})("esbuild");`,
        `export default esbuild;`,
        ...names.map((name) => `export const ${name} = esbuild.${name};`),
      ].join("\n");
    },
  },
};

export default defineConfig({
  plugins: process.versions.bun ? [esbuildUnversioned] : [],
  ssr: {
    resolve: {
      conditions: ["source", "module", "node", "development|production"],
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/setup.ts"],
    // `@modelcontextprotocol/client`, which the framing check reads with, reaches eventsource and eventsource-parser,
    // which ship a `source` condition too. Loaded natively, they would resolve to their src/*.ts, which Node won't strip
    // under node_modules, so Vite transforms the chain that imports them, as agent-safety's config does for `ai`.
    // `@opentelemetry/api` 1.9.1 and the packages built on it resolve to builds that Node cannot load under the
    // `module` condition above (the ES build imports its own files without extensions), so Vite bundles them. The AWS
    // SDK clients that the AWS adapters and their tests import have ES builds of the same kind, so Vite bundles them too.
    deps: {
      optimizer: {
        ssr: {
          enabled: true,
          include: [
            "@opentelemetry/api",
            "@opentelemetry/sdk-trace",
            "@aws-sdk/client-dynamodb",
            "@aws-sdk/client-scheduler",
            "@aws-sdk/client-secrets-manager",
          ],
        },
      },
    },
    server: { deps: { inline: [/\/node_modules\/(@modelcontextprotocol\/[^/]+|eventsource|eventsource-parser)\//] } },
  },
});

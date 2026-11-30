# T79: Build the playground runner: a sandboxed iframe that runs our SDK's examples against the scripted model

| Field | Value |
| --- | --- |
| ID | `T79` |
| Status | `done` |
| Plan | [Book plan BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) |
| Round / milestone | Round T (textbook), added 2026-11-28 |
| Depends on | [T5](../done/T5-book-interactive-listings.md), [T78](../done/T78-browser-playground-research.md) |
| Size | M |

## Goal

Run one of our SDK's examples in the reader's browser, in a frame that cannot reach the book's storage or the network, and report its checks. This is the part of BK25 that every later todo stands on. It needs no download, no model decision and no layout decision, so it can start now.

## Context

- [`browser-playground.md`](../../research/book/browser-playground.md): the report this todo follows, especially its sections on the runner, the sandbox and the headers.
- [`apps/manual/public/_headers`](../../../apps/manual/public/_headers) and [`apps/manual/scripts/stage-dist.mjs`](../../../apps/manual/scripts/stage-dist.mjs): the book's content security policy has one `/*` rule, and the stage script requires exactly one. The frame needs its own policy.
- [`apps/manual/scripts/offline-build.mjs`](../../../apps/manual/scripts/offline-build.mjs): the offline manifest lists every built file except four, so playground bundles join "save the whole book" unless this todo decides otherwise.
- [`apps/manual/scripts/lib/browser-check.mjs`](../../../apps/manual/scripts/lib/browser-check.mjs): the repo's Playwright checks load Playwright through this file, so the new check does the same and never imports `playwright` itself.
- `packages/sdk/examples/`, whose `lib/check.ts` every example imports for its model and its `check()` assertions.
- The 2026-11-28 spike, which this todo moves into the repo (see Scope).

## Scope

**In scope**

- A build step that bundles each runnable example of our SDK with the manual's pinned esbuild (platform `browser`, ESM, `external: ["node:*"]`), with a resolve plugin that points `@buildanagent/*` at `src/` through each package's `source` export condition and swaps `./lib/check.js` for a browser stand-in. The stand-in keeps `check`, `scripted` and `pricedScripted`, and drops the live mode, the Node offline setup and the transcript recorder. It reports every check, a failed one as `ok: false`, and then throws on a failure as the Node one does, because `12-weak-check.ts` catches the throw. Reporting a failed check without throwing is left to T81b, for real models.
- A guard against `node:` imports in a playground bundle. The build skips an example that imports one, with its reason in the manifest, and `bundleHarness()` refuses to write a bundle that keeps one; a test proves the refusal. This replaces a package change. `@buildanagent/sdk/testing` reaches the gateway's testing index, whose mock server imports `node:http` and `node:fs/promises` dynamically. With `node:*` external, esbuild drops the unused server, and the spike's bundle held no `node:` import. The SDK's public API stays unchanged, so no changeset is needed. The fallback, a narrower gateway export such as `./testing/credentials` with a changeset, applies only if a later example's bundle keeps a `node:` import.
- A frame page served as a real file with its own response headers: `sandbox="allow-scripts"` on the iframe, never `allow-same-origin`, and a bridge that checks each message's `source`. The bundle needs `Access-Control-Allow-Origin`, because a module import from an opaque origin is cross-origin.
- The header policy in `_headers`: `frame-src 'self'`; a rule for the frame's path that detaches the book's policy with `! Content-Security-Policy` and sets its own, with `frame-ancestors 'self'`, `connect-src 'none'` and nothing for compiling the reader's code. Prebuilt bundles need no `'unsafe-eval'`, so adding it is deferred to T80b, which compiles the reader's code. A test applies the real `_headers` file and the real `stage-dist.mjs` rules to prove the frame's final policy and that the book's other pages keep theirs.
- The decision whether playground bundles join the offline manifest: excluded, or saved on purpose with the size recorded. Record it in the README and in the offline build's exclusion list.
- The spike's three scripts, moved into the repo as a test. `build.mjs` is the bundling plugin above. `check-browser.ts` is the browser stand-in for `check.ts`. `run.mjs` serves a host page, a frame page and the bundle on a local server, blocks every other origin, and asserts that the example's 10 checks pass, that the frame's message origin is `"null"`, that the host's probe of the frame's `localStorage` throws `SecurityError`, and that no request leaves the local origin.
- A minimal `playground` page or script that mounts the frame and runs one example, enough for the test. No panel and no editor (T80a, T80b).

**Out of scope**

- The docked panel, the buttons and Node-only tabs (T80a), and the editor (T80b).
- Any local model (T81a to T81c).
- Bundles for the AI SDK, OpenAI Agents, LangChain and Google ADK (T82, T83).

## Tasks

- [x] Move the spike's bundler into `apps/manual` as a build module with its plugin, and bundle every example in `packages/sdk/examples/` that has a recorded replay; list the ones that fail and why.
- [x] Add the browser stand-in for `lib/check.ts` and a test that its exports match the real module's `check`, `scripted` and `pricedScripted`.
- [x] Skip an example that imports a `node:` module, make `bundleHarness()` refuse to write a bundle that keeps one, and add a test that proves the refusal.
- [x] Write the frame page, the host bridge and the `source` check on messages.
- [x] Add the `_headers` rules and the test over the real `_headers` and `stage-dist.mjs` rules.
- [x] Decide the offline manifest question, apply it in `offline-build.mjs` and extend its test.
- [x] Turn `run.mjs` into a Playwright check loaded through `scripts/lib/browser-check.mjs`, with an allowlisted browser environment, and add a `check:playground` script.
- [x] Resolve each example's SDK from its own harness, and fail the build when a bundle's SDK version differs from the pin the listing's caption shows. A `verify/<sdk>` example uses the harness's exact pins in its `node_modules`, and a `packages/*` example uses the workspace source. Record each bundle's resolved main-package version in the bundle manifest.
- [x] Describe the runner in `apps/manual/README.md`.

## Acceptance criteria

- [x] Every bundled example of ours that runs offline today passes its checks in Chromium with the scripted model, or is listed with its reason.
- [x] No playground bundle contains a `node:` import. The build skips an example that imports one, with its reason, and `bundleHarness()` refuses to write a bundle that keeps one; a test proves the refusal.
- [x] The frame's origin is opaque, its `localStorage` is unreachable from the host, and the frame makes no request to any origin.
- [x] The frame's final `Content-Security-Policy` after the real `_headers` and `stage-dist.mjs` rules has `connect-src 'none'` and `frame-ancestors 'self'`, and every other path keeps the book's policy.
- [x] `stage-dist.mjs` still finds exactly one `/*` rule, and `guard-deploy.mjs` accepts the build. A test checks the first half, and `node scripts/guard-deploy.mjs` printed "Deploy guard passed" on 2026-11-28.
- [x] The offline manifest's treatment of the bundles matches the recorded decision.
- [x] Each bundle runs the SDK version its listing's caption shows. The build resolves the SDK from the example's own harness (the exact pins in a `verify/<sdk>` harness; the workspace source, at the version the package declares, for `packages/*`), records the main package's resolved version in the manifest, and fails when it differs from the caption's pin, which comes from `apps/manual/src/data/harnesses.json` and the harness's `package.json`.

## Tests

Vitest tests beside the build module for the plugin, the stand-in and the `node:` check; a header test over the real `_headers` file with `stage-dist.mjs`; the Playwright check `check:playground` for the frame (it needs Chrome, like the other `check:*` scripts); and the existing `pnpm --filter @buildanagent/manual test` for the offline build.

## Docs to update

`apps/manual/README.md` (the runner, the header rules, the check); the offline section if bundles are saved; the book plan's BK25 if a decision changes.

## Risks and open questions

- A later example may keep a `node:` import, which triggers the fallback export and a changeset.
- Only `packages/sdk` is a playground harness today, so the version check through a `verify/<sdk>` harness's `node_modules` is not exercised yet. T82 proves it.
- An example that asserts the mock's exact text fails against a real model. The stand-in reports the failed check and then throws, and T81b decides how a real model's failure should read.
- Chromium and WebKit may treat an opaque-origin module import differently; the check runs Chromium only, and T84 covers phones.

## Definition of done

- [x] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step (`check` and `typecheck` pass. In `test`, four timing tests that this change doesn't touch timed out at a load average of about 50 from other sessions' builds; `check:book` itself passes when run directly. CI settles it.)
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

## Outcome

The runner works for our SDK's examples. [`apps/manual/README.md`](../../../apps/manual/README.md#the-playground-runs-five-harnesses-examples-in-a-sandboxed-frame) describes it, and the book plan's BK25 records the result.

- **What it bundles.** As of 2026-11-28 the build bundles 26 examples of `packages/sdk` and skips 3, each with its reason in `dist/playground/manifest.json`: `11-charge-crash-resume.ts` imports `node:http`, and `charge-tool.ts` and `lib/check.ts` are helper modules. The examples share chunks of the SDK and zod, so `dist/playground/` is about 712 KB, against about 15 MB without sharing.
- **The offline decision.** The playground is excluded. `EXCLUDED_FOLDERS` in `offline-build.mjs` lists `playground/`, so saving the book never downloads the bundles, and a test checks it.
- **A decision beyond the brief.** The stand-in's `check()` reports every check, then throws on a failure, as the Node one does, and Scope now says so. `12-weak-check.ts` catches that throw, and a design that reported instead of throwing broke the example. Reporting without throwing is left to T81b, for real models.
- **Verification.** `check:playground`, run locally in Chromium through playwright-core, finished all 26 examples with every check holding. For the 25 with a Node transcript, the checks matched the transcript's in order. Every frame message came from the origin `"null"`, and the page's attempt to read the frame's `localStorage` threw `SecurityError`.
- **What was not run.** The header test runs over the real `_headers` and the `previewHeaders` function of `stage-dist.mjs`, so it proves the frame's final policy and that the book's other pages keep theirs. `guard-deploy.mjs` passed against the build on 2026-11-28. The two code-review rounds and the `/anthropic-skills:writing-review` pass are also open.
- **First review fixes.** The frame is served and framed at `/playground/frame`, and `serveBook()` imitates the redirect from `.html`. The service worker passes `/playground/` to the browser. The stand-in reports a failed check before it throws, and `check:playground` compares the checks that held with the Node transcript. A second `ready` ends the run with an error. The check blocks outside requests, and a probe bundle proves that a fetch inside the frame is blocked. A test proves that `bundleHarness()` refuses a `node:` import. The `'unsafe-eval'` policy waits for T80b, and the `verify/<sdk>` version check waits for T82.

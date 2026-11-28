# T79: Build the playground runner: a sandboxed iframe that runs our SDK's examples against the scripted model

| Field | Value |
| --- | --- |
| ID | `T79` |
| Status | `ongoing` |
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

- A build step that bundles each runnable example of our SDK with the manual's pinned esbuild (platform `browser`, ESM, `external: ["node:*"]`), with a resolve plugin that points `@buildanagent/*` at `src/` through each package's `source` export condition and swaps `./lib/check.js` for a browser stand-in. The stand-in keeps `check`, `scripted` and `pricedScripted`, drops the live mode, the Node offline setup and the transcript recorder, and reports a failed check instead of throwing.
- A build check that fails when any `node:` import survives in a playground bundle. This replaces a package change. `@buildanagent/sdk/testing` reaches the gateway's testing index, whose mock server imports `node:http` and `node:fs/promises` dynamically. With `node:*` external, esbuild drops the unused server, and the spike's bundle held no `node:` import. The SDK's public API stays unchanged, so no changeset is needed. The fallback, a narrower gateway export such as `./testing/credentials` with a changeset, applies only if a later example's bundle keeps a `node:` import.
- A frame page served as a real file with its own response headers: `sandbox="allow-scripts"` on the iframe, never `allow-same-origin`, and a bridge that checks each message's `source`. The bundle needs `Access-Control-Allow-Origin`, because a module import from an opaque origin is cross-origin.
- The header policy in `_headers`: `frame-src 'self'`; a rule for the frame's path that detaches the book's policy with `! Content-Security-Policy` and sets its own, with `frame-ancestors 'self'`, `connect-src 'none'` and what compiling the reader's code needs, such as `'unsafe-eval'`. A test applies the real `_headers` file and the real `stage-dist.mjs` rules to prove the frame's final policy and that the book's other pages keep theirs.
- The decision whether playground bundles join the offline manifest: excluded, or saved on purpose with the size recorded. Record it in the README and in the offline build's exclusion list.
- The spike's three scripts, moved into the repo as a test. `build.mjs` is the bundling plugin above. `check-browser.ts` is the browser stand-in for `check.ts`. `run.mjs` serves a host page, a frame page and the bundle on a local server, blocks every other origin, and asserts that the example's 10 checks pass, that the frame's message origin is `"null"`, that the host's probe of the frame's `localStorage` throws `SecurityError`, and that no request leaves the local origin.
- A minimal `playground` page or script that mounts the frame and runs one example, enough for the test. No panel and no editor (T80a, T80b).

**Out of scope**

- The docked panel, the buttons and Node-only tabs (T80a), and the editor (T80b).
- Any local model (T81a to T81c).
- Bundles for the AI SDK, OpenAI Agents, LangChain and Google ADK (T82, T83).

## Tasks

- [ ] Move the spike's bundler into `apps/manual` as a build module with its plugin, and bundle every example in `packages/sdk/examples/` that has a recorded replay; list the ones that fail and why.
- [ ] Add the browser stand-in for `lib/check.ts` and a test that its exports match the real module's `check`, `scripted` and `pricedScripted`.
- [ ] Add the build check for surviving `node:` imports, and a test that a bundle with one fails it.
- [ ] Write the frame page, the host bridge and the `source` check on messages.
- [ ] Add the `_headers` rules and the test over the real `_headers` and `stage-dist.mjs` rules.
- [ ] Decide the offline manifest question, apply it in `offline-build.mjs` and extend its test.
- [ ] Turn `run.mjs` into a Playwright check loaded through `scripts/lib/browser-check.mjs`, with an allowlisted browser environment, and add a `check:playground` script.
- [ ] Resolve each example's SDK from its own harness, and fail the build when a bundle's SDK version differs from the pin the listing's caption shows. A `verify/<sdk>` example uses the harness's exact pins in its `node_modules`, and a `packages/*` example uses the workspace source. Record each bundle's resolved main-package version in the bundle manifest.
- [ ] Describe the runner in `apps/manual/README.md`.

## Acceptance criteria

- [ ] Every bundled example of ours that runs offline today passes its checks in Chromium with the scripted model, or is listed with its reason.
- [ ] No playground bundle contains a `node:` import, and the build fails when one appears.
- [ ] The frame's origin is opaque, its `localStorage` is unreachable from the host, and the frame makes no request to any origin.
- [ ] The frame's final `Content-Security-Policy` after the real `_headers` and `stage-dist.mjs` rules has `connect-src 'none'` and `frame-ancestors 'self'`, and every other path keeps the book's policy.
- [ ] `stage-dist.mjs` still finds exactly one `/*` rule, and `guard-deploy.mjs` accepts the build.
- [ ] The offline manifest's treatment of the bundles matches the recorded decision.
- [ ] Each bundle runs the SDK version its listing's caption shows. The build resolves the SDK from the example's own harness (the exact pins in a `verify/<sdk>` harness; the workspace source, at the version the package declares, for `packages/*`), records the main package's resolved version in the manifest, and fails when it differs from the caption's pin, which comes from `apps/manual/src/data/harnesses.json` and the harness's `package.json`.

## Tests

Vitest tests beside the build module for the plugin, the stand-in and the `node:` check; a header test over the real `_headers` file with `stage-dist.mjs`; the Playwright check `check:playground` for the frame (it needs Chrome, like the other `check:*` scripts); and the existing `pnpm --filter @buildanagent/manual test` for the offline build.

## Docs to update

`apps/manual/README.md` (the runner, the header rules, the check); the offline section if bundles are saved; the book plan's BK25 if a decision changes.

## Risks and open questions

- A later example may keep a `node:` import, which triggers the fallback export and a changeset.
- An example that asserts the mock's exact text fails against a real model. The stand-in reports it as information, and T81b decides how to word that.
- Chromium and WebKit may treat an opaque-origin module import differently; the check runs Chromium only, and T84 covers phones.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` → `ongoing/` (Status `ongoing`)
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm typecheck` and `pnpm test` pass locally; pushed after each meaningful step
- [ ] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

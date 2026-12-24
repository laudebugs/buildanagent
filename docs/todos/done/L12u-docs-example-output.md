# L12u: An Output view beside the code

| Field | Value |
| --- | --- |
| ID | `L12u` |
| Status | `done` |
| Plan | [Publish and docs §4](../../plans/publish-and-docs.md#4-round-l-and-its-todos) (the L12 docs redesign) |
| Round / milestone | Round L (publish and docs, accepted 2026-12-01) |
| Depends on | L12k, L12g, L12h, L12i, L12j |
| Size | M (a few hours) |

**Dependency note:** The cell first read "L12k (done) and the quick starts of L12g to L12j (done), all parts of L12". L12u needs L12g, L12h, L12i and L12j only for the four packages' quick starts.

## Goal

Show readers what an example prints or returns, next to its code. Today no docs page shows an example's output, so a reader runs the code to learn what it does, and the agent-safety quick start shows two sentences typed by hand that no test checks. This todo adds an `output="…"` attribute to the docs' `file=` fences. The page then shows the output in a panel below the code, read from a committed file that the example's own test writes and compares. A changed output fails that test until someone rewrites the file, so a page never shows output the example no longer produces.

## Context

- [L12, sub-todo L12u](../ongoing/L12-docs-redesign.md#seven-sub-todos-were-proposed-on-2026-11-25-and-the-owner-accepted-them-on-2026-12-01): the gap, the "Done when" and the "Enforced by" this todo follows.
- `apps/docs/src/plugins/example-code.ts` and `example-file.ts` (L12k): the `file=` fence that fills a code block from a tested example, which the new attribute extends.
- `apps/docs/src/twins/flatten.ts` (L12l): the Markdown-twin flattener, which fails on any part of a page it has no rule for.
- `apps/docs/src/csp/` (L12m, L12z): the content security policy, which hashes every inline script of the built site.
- `packages/cli/test/transcripts.test.ts` (L12g): the CLI's transcripts of real runs, compared on every test run and rewritten with `REWRITE_TRANSCRIPTS=1`, the mechanism this todo copies.
- `scripts/transcripts/book-examples.ts`: the shared runner that runs each numbered book example as its own offline process.
- [docs-writing.md](../../guidelines/docs-writing.md), [examples.md](../../guidelines/examples.md) and [testing.md](../../guidelines/testing.md): the rules for the pages, the examples and the tests.

## Scope

**In scope**

- `scripts/example-output.ts`: one shared check, `checkExampleOutput()`, that compares an output with its committed file, rewrites the file under `REWRITE_OUTPUT=1`, and refuses a machine's path, a timestamp, a UUID or a duration.
- Output files under `packages/<pkg>/examples/output/`, each written by a test of its package: the in-process example tests, and an `outputs` option on the book-example runner for a numbered example's printed lines.
- The `output="…"` fence attribute, on a `file=` fence or alone on an empty `text` fence, rendered as an Expressive Code terminal frame titled "Output" that wraps long lines, with no script.
- A twin rule: a bold "Output" label and a `text` fence of the output, which `llms-full.txt` carries with the twin.
- Outputs on the five quick starts and on at least one other page for each of the six packages.
- A docs test that ties every `output=` to a committed file, every file to a page and to its package's test, and each quick start and package to an output.

**Out of scope** (and which todo covers it)

- Browser checks of the panel at 390 and 1280 px in both themes, in CI: L12y adds the browser suite.
- Tabs that switch between code and output: a panel below the code needs no script, so the policy stays as it is.
- Outputs on pages beyond the ones listed under Acceptance criteria: later pages add them as they need them.

## Tasks

- [x] Write `scripts/example-output.ts` and add the `outputs` option to `scripts/transcripts/book-examples.ts`.
- [x] Add the output tests to the example tests of the gateway, SDK, agent-safety, protocol, harness and CLI, and commit the files they write.
- [x] Parse `output=` in `example-code.ts`, render the panel in `example-file.ts`, and add the output files to the render inputs that clear Astro's cache.
- [x] Give the twin flattener its rule for `output=`.
- [x] Style the panel in `starlight.css`: close under its code on screen, kept whole on one page in print.
- [x] Show the outputs on the pages, and replace the agent-safety quick start's two hand-typed sentences with output files.
- [x] Write `apps/docs/test/example-output.test.ts`.
- [x] Build the docs once, and check the panel in headless Chrome in both themes at 390 and 1280 px and in print.
- [x] Document the attribute in `apps/docs/README.md`.

## Acceptance criteria

- [x] The SDK's first-agent page (the gateway's and the SDK's quick start) and the quick starts of agent-safety, the protocol, the harness and the CLI each show an output from a committed file.
- [x] At least one other page for each package shows an output: the gateway page, "Add a tool", the outcomes page, the messages page, the sandbox page, and for the CLI the commands page's `--help` transcript.
- [x] Each output file is written by a test of its package, and a stale file fails that test.
- [x] No output file holds a machine's path, a timestamp, a UUID or a duration.
- [x] The twin of each page carries each output under a bold "Output" label, and `llms-full.txt` carries it too.
- [x] The built site's content security policy is unchanged: the panel adds no inline script.
- [x] `pnpm check`, `pnpm typecheck`, `pnpm check:links`, the four maintainability checks, `pnpm check:api-docs`, the docs tests and the affected example tests pass.

## Tests

- `apps/docs/test/example-output.test.ts`: the attribute's rules, the plugin's rendering and errors, the twin rule, and the built page, twin and `llms-full.txt`.
- The example tests of the six packages: `packages/gateway/test/book-examples.test.ts`, `packages/sdk/test/examples.test.ts`, `packages/agent-safety/test/example-output.test.ts` (kept out of the workerd suite, because it reads files from disk), `packages/protocol/test/examples.test.ts`, `packages/harness/test/examples/quick-start.test.ts` and `sandbox-fake.test.ts`, and `packages/cli/test/examples.test.ts`.

## Docs to update

- `apps/docs/README.md`: how to show an output and how to rewrite the files.
- [L12](../ongoing/L12-docs-redesign.md): the split-table row, the Lamina comparison row and an "L12u progress" paragraph.
- [Publish and docs](../../plans/publish-and-docs.md): the count of done sub-todos.

## Risks and open questions

- An output that holds a value from the machine or the clock would make the test fail on another machine. The check refuses the common cases, and the CLI's test replaces the session id and counts the event lines in place of showing them.
- Outputs come from scripted models, so the pages say so wherever a model's text appears in an output.

## Outcome

- **The view.** A fence that names an example file can also name an output file with `output="…"`. The remark plugin puts the output after the code as a second code block in an Expressive Code terminal frame titled "Output", wrapped in `<div class="example-output">`. The frame's `<figcaption>` names it, and the `wrap` option breaks long lines. An empty `text` fence with only the attribute shows the panel alone.
- **The files.** Eleven output files under `packages/<pkg>/examples/output/`, each written by a test of its package through `checkExampleOutput()` in `scripts/example-output.ts`, or through the book-example runner's new `outputs` option for `02-stream-usage`. The CLI's test replaces the session id with `<session-id>` and counts the 25 event lines between the first and last line, because those lines hold ids and times.
- **The pages.** First agent, the agent-safety quick start (two outputs, which replace two hand-typed sentences), the protocol, harness and CLI quick starts, the gateway page, "Add a tool", the outcomes page, the messages page and the sandbox page. The CLI's guide output is the commands page's `--help` transcript, which `packages/cli/test/transcripts.test.ts` already re-runs.
- **The browser check.** Run once on a local build in headless Chrome over CDP, with a throwaway script outside the repository. It covered the ten pages above that show an output panel (all but the commands page, whose output is a transcript), at 390 and 1280 px in light and dark. Every panel is named "Output", no panel or page scrolls sideways, and the panel sits 8 px under its code. In print the panel takes the light colours, wraps and avoids a page break. L12y adds the browser suite that runs in CI.
- **No changeset.** The change touches example output files, tests, the docs app and `scripts/`, none of which reach a tarball.

## Definition of done

- [x] Claimed: the first commit created this file in `ongoing/` (Status `ongoing`)
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [x] `pnpm check`, `pnpm typecheck`, the docs tests and the affected example tests pass locally (the full `pnpm test` is left to CI, because it rewrites `verify/*/results`); pushed after each meaningful step
- [x] This file moved `ongoing/` → `done/` (Status `done`) in the last work commit, and the plan's todo table updated
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message (round one high: 5 confirmed, all fixed; round two low: 6 confirmed, all fixed)
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

# A browser playground can run the book's listings against a model on the reader's device, and the model, not the runner, is the risk

**Status:** the owner accepted the playground and the docked layout on 2026-11-28 ("Then let's work on adding this feature" and "continue, yes, layout A is our choice"), and the book plan records the decision as BK25. Nothing is built. The owner still decides the choices marked "proposed" below. The facts below are as of November 2026. The fact-check log is [fact-check-browser-playground.md](fact-check-browser-playground.md). Its Method says how each quotation from an outside page was rechecked against the page's raw text, downloaded with `curl`, and which sources were raw Markdown and which were served HTML.

The owner asked whether the manual can offer "a sandbox where we can download a model in the browser for the user to experiment as they read", with an open-playground button and, for each chapter's samples, code "written with the sdk version that they are looking at". The book plan already held this idea as tier 4 of its interactive listings, "live editing (later, not in Round T)" ([BK9](../../plans/build-book.md#bk9-listings-come-from-real-regions-and-become-interactive-in-three-tiers-accepted-the-mechanism-is-proposed)), and BK25 now brings it into Round T. The report asks whether the plan's non-goal blocks it, which listings can run in a browser, which model and runtime can serve them, and how to build and host the pieces. Running the code is the easy half, because our own packages and three other SDKs already work in a browser, and a spike has run one example in a sandboxed frame. Getting a small local model to call tools reliably is the hard half. We therefore propose to build the runner ourselves, ship it first with a scripted model, and measure tool calling on small local models before promising more.

## The plan's non-goal forbids provider keys in a browser, and a local model needs none

The plan's non-goals include "Live code that calls a real model, in a browser or in CI", with this reason: "No provider key ever reaches a browser, and CI never holds one" ([book plan §1](../../plans/build-book.md#1-goal-and-non-goals)). BK9 repeats the limit for tier 4: it "runs only against a scripted model". Both sentences protect a secret. A model that runs on the reader's own device sends no request to a provider and needs no key, so the reason for the rule does not apply to it.

The wording still covers it, because "a real model, in a browser" reads as a ban on any model. Under that reading the owner's request for "a sandbox where we can download a model in the browser" cannot be met. The non-goal therefore now bars only "a hosted model reached with a key", and [BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) applies that edit. The wording itself is still the owner's to change. CI stays unchanged, because the checks never download a model, and the one live path remains the workflow the owner starts by hand ([BK18](../../plans/build-book.md#bk18-an-occasional-live-run-compares-real-flows-with-the-mock-transcripts-accepted)).

The book is also an assets-only Worker, so it runs no Worker code and collects nothing about its readers ([BK15](../../plans/build-book.md#bk15-an-assets-only-worker-on-a-custom-domain-behind-a-guard-and-a-switch-proposed)). The playground keeps that property. Everything runs in the reader's browser, and the only new network traffic is the reader's download of model weights.

## The owner reviewed one design on 2026-11-28, and three choices stay open

The owner reviewed a design canvas named "Manual playground designs", a private claude.ai canvas. These are the owner's choices from that review, and the build todos follow them. [BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) records the decision and its open questions, and the plan's [§5](../../plans/build-book.md#5-round-t-and-its-todos) lists the todos, so those two hold the current state and this section holds the review as it stood.

- **Entry points.** A "Playground" button in the header, and a "Try it" button in a runnable listing's caption. "Try it" opens the playground on that listing, on the SDK tab the reader is viewing, at the caption's pinned version. The owner shortened the earlier label "Run this in the playground" to "Try it".
- **Recorded runs stay.** The owner wrote: "for listings that already have their scripted results, if the playground isn't open, we still want to show the scripted results so that a user can replay the output", and "If this is dismissed, we should show the result next to the code like we have now in the book". The replay beside each listing ([apps/manual/README.md](../../../apps/manual/README.md)) therefore keeps its behaviour and layout. The owner also asked to "add icons to the replay buttons", so Restart, Back, Play/Pause and Next keep their text labels and gain icons.
- **Side note.** The note beside a listing that explains the playground's entry points gets a way to dismiss it: the owner asked to "make the side note dismissable".
- **Layout.** Option A: the playground docks beside the chapter, with a draggable divider, collapse buttons and arrow-key resizing. The owner refined only this option (resizable panes, a model switcher with provider badges, an editable editor) and confirmed it on 2026-11-28: "continue, yes, layout A is our choice". Option B, a full page, was not chosen.
- **Editor.** Editable, with syntax highlighting, autocomplete and errors. The owner chose squiggles plus a diagnostics strip ("we'll go with this") and asked for a dark mode that uses the book's dark tokens. In the real build, diagnostics come from TypeScript running in a worker against each SDK's pinned types.
- **Model picker.** A scripted model (no download; it replays the recorded model turns while the reader's own tool code runs), Qwen3 0.6B, 1.7B (recommended) and 4B, and SmolLM3 3B, grouped by provider with monogram badges. The owner suggested provider and model icons ("Maybe use the providers/models icons too"). The design drew monograms because copying vendors' logos into a mockup risks misusing their marks, and the coordinating session told the owner so, with no objection.
  The build uses each vendor's official marks only where its brand guidelines allow, and monograms otherwise. A setup dialog shows each model's download source, because the owner asked on 2026-11-28 to "show where we're downloading the models from".
- **Phones.** The owner wrote: "let's show it on mobile but only show for small models and advise going on desktop for larger models". Phones therefore offer the scripted model and Qwen3 0.6B, and the larger models read "On a computer". The cutoff is our judgment, because no phone measurements exist.
- **Node-only tabs.** SDK tabs that cannot run in a browser stay visible, with read-only code, the recorded replay and a command that runs the example locally.

Three questions remain open: where the model weights live (Hugging Face, the design's default, or a copy on R2), which model is the desktop default (we propose Qwen3 1.7B), and whether the inline scripted "Run" stays beside the replay. That Run executes the reader's tool code against the scripted model with no download.

## Four harnesses run in a browser, two more need shims, and four never will

The book's chapters include 198 listings (counting `file=` attributes in `apps/manual/src/content/chapters/*.md`): 43 from our SDK, 42 from the AI SDK, 22 from OpenAI Agents, 15 from Cloudflare Agents, 14 from LangChain, 12 each from Claude Agent SDK and Google ADK, 11 from Pi, 10 each from our gateway and harness, and 7 from Copilot. We inspected each pinned package for Node-only imports, as of this branch.

| SDK and pin | Runs in a browser? | Evidence | Where a custom model enters |
| --- | --- | --- | --- |
| Our SDK and gateway, 0.1.0-alpha.47 | Yes | No `node:` import or `process.env` in `src/` outside `testing/` | `createModel({ adapter: openaiChat({ baseURL, transport }) })`; `Transport` is `(request: Request) => Promise<Response>` |
| AI SDK `ai` 7.0.173 | Yes | `dist/index.js` reaches `node:diagnostics_channel` and `node:async_hooks` only through a guarded `loadBuiltinModule` | `createOpenAI({ baseURL, fetch })`, the seam `examples/lib/live.ts` already uses |
| OpenAI Agents 0.22.0 | Yes | `agents-core` maps its `browser` export condition to `shims-browser` | an OpenAI client with a custom `fetch`, or any `Model` object |
| LangChain 1.6.6 | Yes | `langchain` and `@langchain/langgraph` each declare a `browser` export | `ChatOpenAI` with `configuration.fetch` |
| Google ADK 2.5.0 | Probably, with stubs | A `browser` entry exists (`dist/web/index_web.js`); whether it needs stubs for Node built-ins is unconfirmed | a `BaseLlm` subclass, as the examples' `ScriptedLlm` already is |
| Our harness | Partly | `.`, `./session` and `./testing` are Node-free; `./tools` and `./mcp` are not | examples 01 to 03 run; 04 to 07 need shims |
| Claude Agent SDK 0.3.327 | No | `sdk.mjs` imports `node:module`, `node:fs`, `node:path` and `node:process`; its browser export is only a client for a remote session | none in process |
| Copilot SDK 1.0.31 | No | `dist/client.js` imports `node:child_process` and `node:fs` | none in process |
| Cloudflare Agents 0.33.0 | No | the package imports `cloudflare:workers` | none without a Durable Object emulation |
| Pi coding agent 1.5.2 | No | its examples start a coding session through the Node-bound `pi-coding-agent`; `pi-agent-core` has no `node:` imports | `pi-agent-core` takes a `streamFn`, but the examples would need rewriting |

The OpenAI Agents and LangChain rows rest on declared export conditions, and no one has bundled and run them yet. Whether the Google ADK web bundle imports Node built-ins stays unconfirmed, because the shipped file is minified. A spike must bundle each one, as the todos below say.

Four harnesses are therefore tab-complete in a browser: our SDK, the AI SDK, OpenAI Agents and LangChain. They cover the main chapters on the loop, tools, stopping, approvals, events, memory and testing. Claude, Copilot, Cloudflare and Pi tabs show the recorded replay and a command, as the owner's design says. A few listings in otherwise runnable harnesses also stay replay-only because they use child processes, a filesystem or an MCP transport.

## Examples run whole, and one module swap points them at the playground's model

A listing shows a region of its example file, but the file as a whole must run, because the region leans on lines outside it. The one module that every example imports for its model is its harness's `examples/lib/check.ts`. In our SDK's copy, `check.ts` imports the live-run helper, the gateway's offline guard and the transcript recorder, builds the scripted model, and defines `check()`. The playground bundles the example with esbuild, which the manual already pins at 0.28.2, and swaps that module for a playground version.

The swap has two jobs. First, it injects the playground's model: the scripted one, or an adapter over the local model. Second, it makes `check()` report instead of throw. Today `check()` throws `ASSERTION FAILED` when a condition is false, and the examples assert the mock's exact output, such as `answer.content[0].text === "Hello from the mock."` in our SDK's first example. A real small model will never produce that sentence, so the playground must show such lines as informational results. The spike made the swap with an esbuild resolve plugin, because esbuild's `alias` documentation shows only package-for-package substitution.

Our SDK is the cheapest start. Its `ScriptedModel` already lives in `@buildanagent/sdk/testing` and has no Node imports, so the scripted mode needs no model at all. The local model plugs in as a `transport` that answers `POST {baseURL}/chat/completions` from the engine. The same shim of `fetch` serves the AI SDK, OpenAI Agents and LangChain, because each accepts a custom `fetch`. Google ADK alone needs a hand-written `BaseLlm`, which makes it the most work and the last todo.

## WebLLM is the closest runtime, and tool calls on small models are the main risk

WebLLM (`@mlc-ai/web-llm`) is the best fit as of November 2026. Release 0.2.89 shipped on 2026-11-17 under Apache-2.0, and its [README](https://raw.githubusercontent.com/mlc-ai/web-llm/main/README.md) claims full OpenAI API compatibility, with Web Worker and Service Worker support. Two alternatives lose on fit. The [Chrome Prompt API](https://developer.chrome.com/docs/ai/prompt-api) reached Chrome 148 on the web, but it "isn't available in Web Workers for now" and documents no tool use. It also runs on desktop only and needs more than 4 GB of VRAM, 16 GB of RAM and 22 GB of free disk. Transformers.js 4.3.2 (2026-10-28) added `tools` to its text-generation pipeline in 4.2.0, so the spike should also try it.

| Model | WebLLM VRAM estimate (q4f16_1) | Download | License |
| --- | --- | --- | --- |
| Qwen3 0.6B | 1,403 MB | not measured | not checked |
| Qwen3 1.7B | 2,037 MB | 984 MB across 30 files, measured | Apache-2.0 (model card) |
| Qwen3 4B | 3,432 MB | not measured | not checked |
| SmolLM3 3B | 2,053 MB | not measured | not checked |

The VRAM figures are WebLLM's own estimates in `src/config.ts`. SmolLM3 arrived in 0.2.89, and the licenses of the other three models need checking before they join the picker. The setup dialog should read each size from the weights' repository at build time instead of repeating numbers that go stale.

**Tool calling is the risk.** WebLLM's README labels function calling with `tools` and `tool_choice` "(WIP)" with "preliminary support", and its `functionCallingModelIds` list holds only Hermes 2 Pro and Hermes 3 models of 7B and 8B size. Qwen3 and SmolLM3 are not on it. The Qwen3 card says the model "excels in tool calling" and points to Qwen-Agent, which "encapsulates tool-calling templates and tool-calling parsers". For us, that means we write the equivalent. The README also supports "manual function calling without `tools` or `tool_choice`", so a bridge can put the tool schemas in the prompt, constrain the output with WebLLM's JSON mode and map the parsed result to a tool call. No one has tested that design, and no source here reports how reliably a 0.6B or 1.7B model completes the chapters' multi-step loops.

T81a therefore opens with a measured spike: run Qwen3 0.6B, 1.7B and 4B through every runnable listing, and count the loops that finish. If the small models fail, the picker offers only the larger ones, or the playground keeps the scripted model and treats the local model as an experiment.

**WebGPU decides who can run a model.** WebGPU needs a secure context. The [gpuweb implementation status page](https://github.com/gpuweb/gpuweb/wiki/Implementation-Status) says where it ships. Chrome has it on Mac, Windows and ChromeOS from version 113, and on Android 12 and later with ARM, Qualcomm or Intel GPUs from 121. Safari has it from 26 on macOS, iOS and iPadOS, and Firefox on Windows from 141. A reader without it gets the scripted model. The phone cutoff in the owner's design, scripted plus Qwen3 0.6B, is a judgment: WebLLM's estimate of 1.4 GB for the smallest model says nothing about what a phone's browser will grant, and the spike should measure it on real devices.

**Storage.** Browsers allow an origin a large share of the disk: up to 60% in Chromium and Safari's browser app, and the smaller of 10% of the disk or 10 GiB in Firefox's best-effort mode. Under pressure they evict a whole origin at once. When tracking prevention is on, Safari deletes script-written data after seven days of browser use without a visit ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)). A model download is therefore a convenience the browser may take back, and the dialog should say so.

**Hosting.** WebLLM's prebuilt configuration fetches weights from huggingface.co and its compiled model libraries from raw.githubusercontent.com, so the default needs no hosting of ours. We cannot ship the weights as Worker assets: Cloudflare caps a static asset at 25 MiB, and the Qwen3 1.7B repository's largest shard, `params_shard_0.bin`, is 155,582,464 bytes. A copy on R2 with a custom domain and a CORS rule is the alternative to Hugging Face; the owner chooses.

## We should build the runner ourselves, because the ready-made ones cost more than they save

WebContainers run a full Node.js in the browser, and they would run every Node-only example too. Three facts count against them. StackBlitz [requires a license](https://webcontainers.io/enterprise) for "production usage of the API in a commercial, for-profit setting", exempts prototypes and proofs of concept, and its page does not address open-source or educational sites, so we would have to ask in writing. They need `Cross-Origin-Embedder-Policy` and `Cross-Origin-Opener-Policy` headers on the page, which restrict what third-party content the whole book may load. And they are fully supported only in Chromium, with alpha support in Firefox and beta in Safari, so a reader on Firefox or an iPhone gets a weaker product. Even then the model would still have to cross from the page into the container.

Sandpack's own runtime is Apache-2.0, but its Node-style templates fall under the Nodebox license, which "has some restrictions on commercial usage", and its bundler host is "shared with all Sandpack consumers' apps".

The do-it-yourself route fits a static book. The book builds with esbuild already, so each runnable example is bundled at build time for the browser, and the reader's edits are compiled in the page. The runner needs three parts: a sandboxed iframe that runs the code, a worker on the host page that holds the model, and a `postMessage` bridge between them. One model in one worker avoids loading the weights once per frame. For the editor, we propose CodeMirror 6 (`@codemirror/view` 6.44.2, MIT), with `@valtown/codemirror-ts` 2.3.1 and `@typescript/vfs` 1.6.6 running TypeScript in a worker that loads only when the reader opens a playground. Monaco is MIT too, but its README answers "No" to mobile-browser support, and the owner wants phones covered.

A spike on 2026-11-28 shows the runner is feasible. We bundled `packages/sdk/examples/05-order-status-tool.ts` with esbuild 0.28.2 (platform `browser`, ESM, minified). A plugin resolved `@buildanagent/*` to `src/` through each package's `source` export condition, which cannot apply globally because `@earendil-works/pi-schema` declares `source` files it does not publish. The plugin also redirected `./lib/check.js` to a browser stand-in that keeps `check`, `scripted` and `pricedScripted`, drops the live mode, the Node offline setup and the transcript recorder, and reports a failed check instead of throwing. The bundle came to 596,521 bytes, 137,355 gzipped, from 204 input files (the SDK, the gateway and Zod).

We ran it in Google Chrome, driven by playwright-core, with the host page, the frame page and the bundle on a local server and every other origin blocked. The frame carried `sandbox="allow-scripts"`, and its page sent `Content-Security-Policy: sandbox allow-scripts; connect-src 'none'`. All 10 of the example's checks passed, in 110 to 150 ms over two runs. The frame's message origin was `"null"`, the host's probe of the frame's `localStorage` threw `SecurityError`, and no request left the local origin. The bundle needed `Access-Control-Allow-Origin`, because a module import from an opaque origin is cross-origin: a run without the header failed with "Failed to fetch dynamically imported module".

The spike found one trap, and it does not need a package change. `@buildanagent/sdk/testing` re-exports `recording.ts`, which imports `stripCredentials` from `@buildanagent/gateway/testing`, and that index also exports the HTTP mock server, which dynamically imports `node:http` and `node:fs/promises`. Those imports make esbuild fail at build time unless the build marks `node:*` external, and the spike did. The bundle then held no `node:` import, because esbuild dropped the unused mock server. T79 should keep that setting and add a build check that fails when a `node:` import survives in a playground bundle. A narrower gateway export such as `./testing/credentials`, with a changeset, is the fallback if a later example's bundle keeps one.

## Reader code runs in a sandboxed iframe on an opaque origin

Code a reader edits is code the page did not write, and the book keeps the reader's notes in `localStorage`. A sandboxed iframe with `sandbox="allow-scripts"` and no `allow-same-origin` is "treated as being from a special origin that always fails the same-origin policy", which MDN says may block access to data storage and cookies. MDN also warns that combining `allow-scripts` with `allow-same-origin` lets a same-origin document remove its own sandbox, so the playground never combines them. The frame can then reach the model only through the bridge. The host must check each message's `source`, and the playground must never run code taken from a link's address, so that a shared URL cannot execute anything the reader did not type.

## The offline worker needs no change, and the headers need new rules

**The service worker.** The model cache and the offline worker do not collide in the current code. The worker deletes only caches whose names start with `manual-` (`CACHE_PREFIX`), and its fetch handler never stores or serves a request that is not a same-origin GET, that carries a `Range` header, or that names a path outside the build's list. Weights fetched from Hugging Face or R2 are cross-origin, so the worker never sees them. T81b should add a test that fixes this behavior, because a later edit to the worker could break it quietly. The offline manifest lists every file in `dist/` except four, so the playground's bundles would join "save the whole book" and add to its size, which ADR 0059 put near 5 MB as of 2026-11-23. T79 should decide whether the bundles are excluded from the list or saved on purpose.

**The content security policy.** `apps/manual/public/_headers` allows only the book's own origin: `default-src 'none'`, `connect-src 'self'`, `worker-src 'self'` and `frame-ancestors 'none'`, with no `frame-src`, which falls back to `default-src` and blocks frames. Five changes follow.

1. `frame-src 'self'` lets the book embed the playground frame.
2. `connect-src` gains the weights' host and, for WebLLM's defaults, the host of its model libraries.
3. The frame's document needs its own policy. Cloudflare says a request that matches several `_headers` rules "will inherit all rules' headers" and joins repeated values, so a second Content-Security-Policy would only tighten the first. A later rule for the frame's path must detach the policy first with `! Content-Security-Policy`, which "removes only what earlier rules have already added".
4. That detach also removes `frame-ancestors 'none'`, which would otherwise stop the book from embedding its own frame. The new policy sets `frame-ancestors 'self'`.
5. The frame's policy can then allow what compiling the reader's code needs, such as `'unsafe-eval'`, while setting `connect-src 'none'`, so the frame has no network of its own.

The stage script requires exactly one `/*` rule, and a second rule on another path respects that. A document created from a `srcdoc`, `blob:` or `data:` URL inherits a copy of its creator's policy ([CSP Level 3 §7.8](https://www.w3.org/TR/CSP3/)), so the frame must be a real file with its own response. The spike showed that an opaque-origin frame needs CORS headers on the bundle it imports. The rest of the policy above is our design, and T79 tests it against the real `_headers` rules.

## Recommendation: build it in order, scripted model first

Build the playground ourselves, in the order below. The owner accepted the playground and layout A; the other choices stay proposed until the owner answers.

**BK25** (as proposed; the owner accepted it for the playground and layout A on 2026-11-28). The manual may offer a playground that runs a listing's example, bundled at build time, in a sandboxed iframe, against either a scripted model or a model that runs on the reader's device. No provider key ever reaches a browser, and CI never downloads a model. The book plan's non-goal narrows from "live code that calls a real model, in a browser" to "a hosted model reached with a key". The recorded replay stays beside every listing, and the playground is optional.

**Todos.** The report's first draft had one T80 and one T81. The plan split each, because each was too large for one pull request, and the ids below are the plan's. The plan's [§5](../../plans/build-book.md#5-round-t-and-its-todos) is the record of the todos and their dependencies.

- **T79, the runner.** A sandboxed iframe, browser bundles of our SDK's examples, the scripted model, and check reporting, including a build check that no `node:` import survives in a bundle, and a test of the header policy against the real `_headers` rules. Depends on T5 (done) and T78 (done).
- **T80a, the docked panel, and T80b, the editor.** Option A's panel, the header and caption buttons, Node-only tabs, icons on the replay buttons and a dismissable side note, then CodeMirror with syntax highlighting, autocomplete and TypeScript diagnostics, with the scripted model only. T80a depends on T79 and T80b on T80a.
- **T81a, T81b and T81c, the local model.** First a measured spike of tool calling on Qwen3 across the runnable listings, then the WebLLM worker, the tool-call bridge and a service-worker test, then the model picker, the setup dialog and the storage notice. T81a depends on T79, T81b on T81a and T80a, and T81c on T81b.
- **T82, more SDKs.** Browser bundles for the AI SDK, OpenAI Agents and LangChain. Depends on T79. The local model serves them only once T81b is done, which the todo's scope says.
- **T83, Google ADK with shims.** Depends on T82.
- **T84, the phone sheet.** The small-model sheet for phones, with measurements on real devices. Depends on T81c.

T79, T80a and T80b ship value without any download, because readers could edit and run the scripted examples. That order lets the owner see the playground before betting on small models.

## Three questions wait on the owner

The plan's [BK25](../../plans/build-book.md#bk25-the-manual-offers-a-playground-that-runs-a-listings-example-in-a-sandboxed-iframe-accepted-for-the-playground-and-layout-a-the-rest-is-open) is the record for these questions and for what the owner has accepted; the list below is the report's own, as of 2026-11-28.

1. Where do the weights live, Hugging Face (free, a third-party dependency) or R2 (ours, with a CORS rule)? The default in the design is Hugging Face.
2. Which model is the desktop default? We propose Qwen3 1.7B, pending the T81a spike.
3. Does the inline scripted "Run" stay beside the replay? We propose yes, because it runs the reader's own tool code with no download.

With those answered, T79 can start at once: it needs no download, no model decision and no layout decision, and it settles the header policy and the Node-free bundle check that every later todo depends on.

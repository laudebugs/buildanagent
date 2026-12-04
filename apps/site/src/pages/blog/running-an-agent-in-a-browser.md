---
layout: ../../layouts/Post.astro
title: "Can a Browser Tab Run an Agent Loop?"
description: "We put a small model in a browser tab, with no server, and tested whether it can drive an agent loop. One finished 94 of 95 runs, and six other small models all failed."
date: "2026-12-04"
---

What does it take to run a model in a browser, with no server behind it? Can a model that small drive an agent loop? How do we test which model to use, and how do we keep it away from the code that calls it?

## A model runs in a tab on the reader's GPU, and the browser decides who can run it

In the browser, a model runs by borrowing the reader's graphics card. WebGPU gives a page access to the GPU's compute shaders, and WebAssembly runs the code that drives them. The model's weights sit in GPU memory while it runs, so GPU memory, not speed, sets the first limit: the model has to fit in the GPU memory. If it can't fit, the model won't run at all. In [WebLLM](https://github.com/mlc-ai/web-llm)'s [estimates](https://github.com/mlc-ai/web-llm/blob/main/src/config.ts), Qwen3 1.7B asks for about 2 GB of GPU memory while Qwen3 4B asks for about 3.4 GB of GPU memory.

::figure[The model in GPU memory]{id="gpu-memory" alt="The page code drives the reader's GPU through WebGPU, and the model runs only if its weights fit in GPU memory: Qwen3 1.7B needs about 2 GB and Qwen3 4B about 3.4 GB."}

The page code drives the GPU through WebGPU, and the weights must fit in GPU memory first.

Three facts about the browser decide who can run a model in a tab.

First, WebGPU needs a secure context and a recent browser.

| Browser | WebGPU from | Platforms | Source |
| --- | --- | --- | --- |
| Chrome | 113 | Mac, Windows, ChromeOS | [Chrome blog](https://developer.chrome.com/blog/webgpu-release) |
| Chrome on Android | 121 | Android 12 and later, ARM, Qualcomm or Intel GPUs | [What's new in WebGPU (Chrome 121)](https://developer.chrome.com/blog/new-in-webgpu-121) |
| Safari | 26 | macOS, iOS, iPadOS | [Can I use: WebGPU](https://caniuse.com/webgpu) |
| Firefox | 141 | Windows | [Firefox 141 release notes](https://www.mozilla.org/en-US/firefox/141.0/releasenotes/) |

A reader without these system requirements will get the scripted model in the textbook playground.

Second, the browser decides how much the page may store. Chromium and Safari's browser app allow an origin (a website in simple terms) up to 60% of the disk storage. Firefox's best-effort mode allows the smaller of 10% of the disk storage or 10 GiB.

On a device that is low on storage, a browser evicts a whole origin (the website and its saved data) at once. Safari with tracking prevention on deletes script-written data after seven days of browser use in which the reader never interacted with the site. A downloaded model is therefore a convenience that the browser may take back, so a reader should expect to download it again.

Third, nobody knows what a phone's browser will grant. WebLLM's estimate of 1.4 GB for the smallest model says nothing about that, so after all this work testing, we landed on having phones run the scripted model alone.

## We chose WebLLM because it fit three of our four requirements, and we could build the fourth

A model is a file of weights[^1], and something must use those weights to turn a prompt into a reply. Enter an inference runtime: code that loads the weights, turns a prompt into tokens and runs the model's math on the GPU, one token at a time. On a server, a runtime such as [vLLM](https://github.com/vllm-project/vllm) or [llama.cpp](https://github.com/ggml-org/llama.cpp) does this work. A tab has no server, so an in-browser runtime must ship as JavaScript and WebAssembly and reach the GPU through WebGPU.

::figure[Same job, different home]{id="runtime-homes" alt="A prompt reaches a GPU through a runtime in both places: a server runs vLLM or llama.cpp, while a tab runs JavaScript and WebAssembly and reaches the reader's GPU through WebGPU."}

Each runtime also exposes its own API, and our code must speak it. WebLLM speaks the [OpenAI chat API](https://platform.openai.com/docs/api-reference/chat), so our gateway can post to it unchanged. Chrome's [Prompt API](https://developer.chrome.com/docs/ai/prompt-api) has an interface of its own, and a gap such as missing tool calls means code we write ourselves. Because the runtime also sets how our code calls the model, choosing one shaped the whole book.

The same question takes two different calls. WebLLM's call is the OpenAI chat API, served from a Web Worker:

```js
const worker = new Worker(new URL("./engine-worker.js", import.meta.url), { type: "module" });
const engine = await CreateWebWorkerMLCEngine(worker, "Qwen3-1.7B-q4f16_1-MLC");
const messages = [{ role: "user", content: "Weather in Lisbon?" }];
const reply = await engine.chat.completions.create({ messages });
console.log(reply.choices[0].message.content);
```

Chrome's Prompt API is an interface of its own, and it runs on the page only:

```js
const session = await LanguageModel.create();
console.log(await session.prompt("Weather in Lisbon?"));
```

Code written for the first call (with WebLLM's runtime) carries over to a hosted model, one that runs on a company's servers or in the public cloud, such as OpenAI's API or Amazon Bedrock. Many hosted models accept the same OpenAI-style request as WebLLM, so switching means swapping the WebLLM engine for an API client and a model name:

```js
// Hosted: an API client replaces the engine, and the call itself stays the same
const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const reply = await client.chat.completions.create({ model: "gpt-4.1-mini", messages });
console.log(reply.choices[0].message.content);
```

Code written using Chrome's Prompt API doesn't carry over in the same way. Chrome's `LanguageModel` runs only inside Chrome, on the models Chrome ships, such as [Gemini Nano](https://developer.chrome.com/docs/ai/built-in). You can't load an open-source model such as Qwen3 into it, because `LanguageModel.create()` takes no model name or weights; Chrome downloads and manages its model itself. So code written for Chrome's Prompt API has to be rewritten before you can use another model in the browser through another SDK, such as WebLLM.

On a server as in a tab, the runtime does the same job: it takes a model's weights and runs them on a GPU to turn a prompt into a reply, one token at a time. In a tab it ships with the page and reaches the reader's GPU through WebGPU.

For a runtime in the browser, we had four needs for a good user experience:

1. Generating text must not freeze the page, so the runtime had to run in a Web Worker, off the page's main thread.
2. It had to speak the [OpenAI chat API](https://platform.openai.com/docs/api-reference/chat), so our gateway (the part of our SDK that sends each model request) could post to it without changes.
3. Its licence had to be a permissive open-source licence such as Apache-2.0 or MIT, with no fee or separate licence for production use.
4. It had to support tool calling, because every chapter's agent loop makes them.

We compared three approaches as of November 2026: WebLLM, Transformers.js and Chrome's Prompt API.

| Approach | Web Worker | Tool calling | What we found |
| --- | --- | --- | --- |
| WebLLM 0.2.89 (`@mlc-ai/web-llm`, Apache-2.0) | Yes, and Service Workers | Only Hermes 7B and 8B builds; refused every Qwen3 model | Speaks the OpenAI chat API; Qwen3 1.7B finished 94 of 95 runs behind our bridge |
| Transformers.js 4.3.2 | Yes | `tools` in the text-generation pipeline since 4.2.0 | Qwen3 0.6B finished 12 of 70 measured runs, then stalled twice |
| Chrome's Prompt API (Chrome 148) | No, "isn't available in Web Workers for now" | None documented | Model ships with the browser; desktop only, needs 22 GB of free disk and either more than 4 GB of VRAM or 16 GB of RAM |

The Prompt API failed the Web Worker requirement outright, and no work on our side could fix that. Transformers.js was closer. We ran it beside WebLLM on Qwen3 0.6B only, and each stall grew on-device memory swap by 5 GB or more until we stopped the run by hand. We never measured its 1.7B or 4B builds, so its result decides nothing either way.

So we chose WebLLM. It met three of the four requirements as shipped: it runs in a Web Worker, speaks the OpenAI chat API and is licensed Apache-2.0. Transformers.js met three as well, with a Web Worker, Apache-2.0 and `tools` in its pipeline, but it speaks no OpenAI-style API, and its one measured model stalled twice. WebLLM's gap was one we could build around.

That gap was tool calling for Qwen3. As of the latest [WebLLM](https://webllm.mlc.ai/docs/) version (v0.2.89), WebLLM's `tools` parameter accepts only certain models, the [Hermes-2-Pro](https://huggingface.co/NousResearch/Hermes-2-Pro-Llama-3-8B) and [Hermes-3](https://huggingface.co/NousResearch/Hermes-3-Llama-3.1-8B) builds of 7B and 8B. For any other model, WebLLM throws `UnsupportedModelIdError` before the model writes a token, because of its own allow-list of model IDs. 

So we took a different direction and built our own tool-call bridge. We explored whether we could close that gap.

## The WebLLM runtime

WebLLM fetches a model in three parts, the weights, a chat config and a compiled library, and caches each one separately. It runs the model in a Web Worker that we start only when the reader picks a local model and presses Run, so a page that never does so downloads nothing.

| Part | What it holds | Cache |
| --- | --- | --- |
| Weights | `params_shard_N.bin` files, `tensor-cache.json` and the tokenizer | `webllm/model` |
| Chat config | `mlc-chat-config.json` | `webllm/config` |
| Compiled library | a `.wasm` file, such as `Qwen3-1.7B-q4f16_1_cs1k-webgpu.wasm` | `webllm/wasm` |

The weights are the bulk of what users download. Qwen3 1.7B downloads about 1 GB, split into weight files[^2], the largest of which is about 156 MB, and it asks for about 2 GB of GPU memory. The name `q4f16_1` marks a quantized build, which stores weights in fewer bits so the model fits in the reader's GPU memory. Qwen3 1.7B is [published unquantized](https://huggingface.co/Qwen/Qwen3-1.7B), at 16 bits per weight, and [in quantized builds](https://huggingface.co/mlc-ai/Qwen3-1.7B-q4f16_1-MLC), at about 4 bits per weight ([Read more on quantization here](https://huggingface.co/docs/transformers/main/en/quantization/overview)).

Unquantized, it would need about 4 GB of GPU memory for its weights alone even before we click run, more than many laptop GPUs can spare. We use the quantized build because at about 4 bits it downloads as roughly 1 GB and runs in about 2 GB of GPU memory, small enough for a typical laptop GPU.

Since the web app is hosted on Cloudflare, which caps a static asset at 25 MiB, we also couldn't ship the weights with the book. WebLLM fetches them from Hugging Face and the library from GitHub. We pin the library to one commit, and each model carries SHA-384 hashes of its chat config, its tokenizer and its library, which WebLLM checks after each download.

::figure[Where each download comes from]{id="browser-downloads" alt="Only the book comes from Cloudflare. The weights and chat config come from Hugging Face into two caches, the compiled library comes from GitHub into a third, and one Web Worker reads the caches to run the model."}

Only the book itself comes from Cloudflare. The weights and chat config come from Hugging Face and the compiled library from GitHub. WebLLM checks the hashes of the chat config, the tokenizer and the library before the worker loads them; it keeps no such hash for the weight files.

## Writing the tool-call bridge

Small models are poor at formatting. Asked for JSON, a model under 2 billion parameters often adds prose, drops a brace or invents a tool name, and the agent loop fails on a call it cannot read. A grammar takes that problem away, so the model only has to decide which tool to call and when to answer.

A grammar is a set of rules for what the output may look like, such as a JSON schema. While the model writes, the runtime allows only the tokens that keep the text valid under those rules, so even a small model writes calls of the right shape. The model itself knows nothing of the grammar; the runtime imposes it from outside.

::figure[One step of constrained decoding]{id="constrained-decoding" alt="After the output so far, the grammar allows tool_call and answer as the next token, and blocks Sure, I can and toolcall."}

At each step the model proposes tokens and the grammar strikes any that would break the shape. Prose or a misspelled type never reaches the output.

With a grammar handling the format, a model under 2 billion parameters can drive a tool-calling loop, because all it has left to do is choose the next step.

The bridge, which [WebLLM's README](https://github.com/mlc-ai/web-llm#readme) calls manual function calling, works in three steps. First, it writes the tools into the system prompt, after instructions to reply with exactly one JSON object. For a weather tool, the list reads:

```text
Tools:
- weather: Get the weather for a city
  parameters: {"type":"object","properties":{"city":{"type":"string"},"unit":{"type":"string","enum":["C","F"]}},"required":["city"]}
```

Second, the model replies with one JSON object per turn, either a tool call or a final answer. These two replies come from a recorded run of the book's tool-loop listing on Qwen3 1.7B:

```json
{"type": "tool_call", "name": "weather", "arguments": {"city": "Lisbon", "unit": "C"}}
{"type": "answer", "text": "The weather in Lisbon is 21°C."}
```

Third, we use WebLLM's JSON mode, passing in a schema that names each tool and carries that tool's own parameters:

```js
const reply = await engine.chat.completions.create({
  messages: manualMessages(request), // the prompt, then the conversation
  response_format: { type: "json_object", schema: JSON.stringify(envelopeSchema(tools)) },
});
```

The grammar then holds the model to a known tool and to arguments of the right shape. The bridge then maps the parsed response object to an OpenAI tool call, so the agent code never learns that the call began as text. The mapping is safe because the grammar fixes the shape of every reply: it is one of the envelopes the bridge expects, unless the output limit cuts it short.

::figure[The bridge in both directions]{id="bridge-round-trip" alt="Going out, the bridge turns the request's tools into a prompt and a schema for WebLLM's JSON mode. Coming back, it turns the model's JSON text into the tool_calls that the agent code reads."}

On the way out, the bridge turns tools into a prompt and a schema. On the way back, it turns the model's JSON text into the tool call the agent code expects.

Two details cost us time. First, thinking: a model's `<think>` block breaks JSON mode, so the bridge turns thinking off. But WebLLM 0.2.89 answers that switch by writing an empty `<think>` block into the reply, even for models that never think, so the bridge sends the switch only to models that support thinking. Second, memory: the engine forgets the conversation between requests, so the bridge resends the whole history each time, rewriting earlier turns as envelopes and wraps tool results in `<tool_response>` tags.

The grammar does not replace the parser. An output limit can cut a constrained reply short, so the parser still checks every envelope and returns anything malformed as text flagged `unparseable`. The SDK then checks each call's arguments against the tool's schema, as it does with a hosted model. A fetch shim joins the pieces. The SDK's gateway posts to `/chat/completions`, and the shim answers that one endpoint in the server-sent-event format a hosted model uses, from the model in the page. The listings run unchanged.

## Qwen3 1.7B finished 94 of 95 runs, and Qwen3 4B finished 81

Only repeated runs, under a rule written first, tell us which model to use. We fixed the rule before the first run. A run finishes when the model calls at least one tool, every call parses and matches its schema, every tool runs, and the model answers within the example's step cap. A model passes at 80% of 95 runs: 19 of the book's code listings that give the model tools, five runs each.

One Apple M1 Pro with 16 GB ran everything on 2026-11-29, with thinking off, a 1024-token limit and 300 seconds per run. The [research report](https://github.com/laudebugs/buildanagent/blob/main/docs/research/book/tool-calling-on-small-browser-models.md) lists every run.

| Model | Finished | Median per run | Failures |
| --- | --- | --- | --- |
| Qwen3 0.6B | 2 of 95 (2%) | 0.8 s | 93 answered without calling a tool |
| Qwen3 1.7B | 94 of 95 (99%) | 2.4 s | 1 tool error |
| Qwen3 4B | 81 of 95 (85%) | 5.3 s | 9 no tool call, 5 tool errors |

Of the two models that passed, the larger was the less reliable one. Qwen3 4B failed on three listings. It never called a tool in five runs of one listing and in four of five of another, and in all five runs of a third, a tool refused its actions ("Invalid action: pack item1.").

Counted strictly, a finished run fails if the example's own gate denied one of its calls, such as closing a ticket without a supervisor. On that count 1.7B finishes 89 of 95 (94%) and 4B finishes 76 of 95 (80%), the most failures the rule allows. Qwen3 1.7B became the default because it is both the more reliable and the faster of the two that passed.

Three limits bound these numbers. One machine produced all of them, on one day. Each listing ran five times at default sampling, so a share such as 85% carries sampling noise. And 19 listings of our SDK stand in for "the book's tool loops", so other SDKs' examples may behave differently. The measurement also nearly ended early: the first full attempt ran the machine out of memory and a kernel watchdog restarted it. The runner now opens a fresh Chrome for each model and stops when free memory or swap crosses a limit.

## Six other small models failed the same rule, and our bridge may be why

Next we asked whether other small models would do better. We ran six more WebLLM builds through the same 95 runs on the same machine, the same day. They were LFM2.5 1.2B, MiniCPM5 2B, Qwen3.5 0.8B and 2B, SmolLM2 1.7B and Ministral 3 3B. All six failed. Ministral 3 3B finished the most, 54 of 95, then MiniCPM5 2B with 49 and Qwen3.5 2B with 48. Qwen3.5 0.8B finished 7, SmolLM2 finished 2 and LFM2.5 finished none.

The [follow-up report](https://github.com/laudebugs/buildanagent/blob/main/docs/research/book/more-small-models-for-the-playground.md) has each model's details. Five of the six are Apache-2.0. LFM2.5 is under the LFM Open License v1.0, which licenses commercial use only for an organisation with under $10 million in annual revenue.

Most failures were one mistake. Of the 410 failed runs, 355 ended with a valid `answer` envelope where the listing's script calls a tool. The models handled JSON fine. Each chose to answer instead of calling. LFM2.5 did so in all 95 runs and SmolLM2 in 93. Ministral 3 failed differently: it called tools, then kept stopping at approval pauses, often asking again after the example had approved.

We read this as a mismatch of formats. Each model's chat template trains a different tool-call format. Qwen3.5 uses XML tags with no JSON, MiniCPM5 uses `<function>` and `<param>` tags, Ministral uses `[TOOL_CALLS]`, and SmolLM2's template has no tools section at all. WebLLM built the prompt for the six from the conversation template in each build's `mlc-chat-config.json`, not from the model card's template, and all six builds set `use_function_calling` to false.

We tested that reading on MiniCPM5 2B and Qwen3.5 2B, the two nearest the pass mark that answered instead of calling, with a bridge in each model's own format, and the answer was mixed. The native bridge held each call to its tool's schema with WebLLM's `structural_tag` and left free text open. On a screen of one run for each of 19 listings, MiniCPM5 2B improved from 9 finished runs on the manual bridge's first runs to 13, and Qwen3.5 2B fell from 11 to 6.

Neither reached the 16 we had set, which is 80% of 19. Format may matter for MiniCPM5 and did not help Qwen3.5. One screen of 19 runs cannot separate MiniCPM5's gain from noise.

The confound sits in our own work. We measured Qwen3 first, and the bridge borrows Qwen3's wrapping for tool results. A model trained on another format meets our envelope as a foreign language, so Qwen3 may have won partly because we shaped the harness around it. We have not tested that directly, and we cannot yet say by how much it matters.

## The model stays outside the sandbox that runs the code

The code of a listing and the model must live in different places. The listing's code runs in an iframe with `sandbox="allow-scripts"` and never `allow-same-origin`, so the code has an opaque origin and cannot reach the book's storage. The frame's own content security policy blocks every network request, which leaves the code no way to reach a model directly.

So the page holds the model. The frame's stand-in for the example's model sends each model call to the page by `postMessage`, and the page answers from the model. The page accepts a request only from that run's own frame, only in the protocol's shape, only four at a time and only until the run ends, and it aborts whatever is still waiting when the run ends.

The engine worker is the one place that reaches out: it alone may connect to the hosts the model loads from, under a policy of its own. Every page of the book keeps `connect-src 'self'`. The split cost us a message protocol.

## A scripted model proves the code, and a real model proves the lesson

A scripted model cannot stand in for a real one. The playground has already shown why. Against a real model, listings broke in ways no script reaches. One stopped with "the request is malformed" because the assistant's message arrived as a list of text parts. Others threw when the model skipped a tool call, misnamed a tool or sent bad arguments.

We fixed each. A listing now runs to its end on a model that never calls a tool, calls a misnamed tool or sends bad arguments, and a check says which step the model skipped. A check that holds only on the scripted model's exact exchange carries a script-only mark, and a local run skips it.

A browser tab can run an agent loop, with limits we can now name. Qwen3 1.7B finished 94 of 95 runs of the book's tool loops behind a bridge of our own, on one machine on one day. Six other models did worse on our bridge, and we have not yet separated the bridge's bias from the models' faults.

To watch one run, open any chapter of the [manual](https://manual.buildanagent.fyi/call-workflow-loop/), press Try it on a listing, and choose Qwen3 1.7B on a computer. The first run downloads about 1 GB, and later runs start from the browser's cache until the browser evicts it.

[^1]: Weights are the numbers a model learned in training. Qwen3 1.7B has about 2 billion of them: its model card says 1.7 billion, and Hugging Face counts 2.03 billion in the files.

    To produce a token, the runtime turns the text so far into vectors and multiplies them by the weight matrices, layer after layer, until it has a score for every possible next token. It picks one, appends it and repeats. Training tuned the weights so these scores predict good text; the runtime only reads them. A quantized build such as `q4f16_1` stores each weight in about 4 bits, so about 2 billion weights fit in roughly 1 GB.

[^2]: Shards are the pieces a model's weights are split into, the `params_shard_N.bin` files. Instead of one 1 GB file, Qwen3 1.7B ships as many smaller ones, the largest about 156 MB. Smaller pieces download in parallel, cache one by one and, after a dropped connection, leave only the unfinished pieces to fetch. `tensor-cache.json` maps each tensor to the shard that holds it.

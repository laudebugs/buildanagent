// A stand-in for @mlc-ai/web-llm in the engine worker, for check:playground-local-model (book plan BK25). The check
// bundles the real worker (src/playground/local-model/engine-worker.ts) with this module in WebLLM's place, so the
// page, the frame, the worker's protocol and the manual JSON bridge all run as they do for a reader, and only the model
// is replaced: nothing downloads and no GPU is needed. The check serves the bundle with one line in front that sets
// `globalThis.__stubScenario`, which picks how the load goes and what the model writes.
//
// A load writes the model's files into WebLLM's three caches under the keys WebLLM uses, the pinned record's URLs, so
// the worker's cache check and removal (src/playground/local-model/cache.ts) act on real Cache API entries. With
// `globalThis.__stubWeights` set, a load also requests the first weight shard from the record's address, which the
// picker's check answers itself, so the check can see exactly when a weight request is made.
//
// The replies are Qwen3 1.7B's own output on packages/sdk/examples/03-tool-loop.ts, as T81a recorded it
// (docs/research/book/tool-calling-spike-run/results.jsonl): a tool call, then, once a tool result is in the
// conversation, the answer. The tools of the OpenAI Agents, LangChain and Google ADK listings have other names, so the
// stub names the call after the tool the request offers.

const TOOL_CALL =
  '<think>\n\n</think>\n\n{"type": "tool_call", "name": "weather", "arguments": {"city": "Lisbon", "unit": "C"}}';
// The call for any other tool the request offers, named after its first listing in the prompt: OpenAI Agents' weather
// tool is `get_weather`, LangChain's streaming listing offers `lookup` and ADK's session listing offers `remember`.
const CALL_ARGS = { get_weather: { city: "Lisbon" }, remember: { note: "Lisbon is sunny" } };
const callFor = (name) =>
  `<think>\n\n</think>\n\n${JSON.stringify({ type: "tool_call", name, arguments: CALL_ARGS[name] ?? {} })}`;
// The manual bridge's system prompt lists each offered tool as a `- name` line, and has no other line starting `- `.
const offeredTool = (request) => /^- (\w+)/m.exec(String(request.messages[0]?.content ?? ""))?.[1];
const ANSWER = '<think>\n\n</think>\n\n{"type": "answer", "text": "The weather in Lisbon is 21°C."}';
const PROSE = "I think it is sunny in Lisbon today.";

/** WebLLM 0.2.89's prebuilt records for the two offered models, as its prebuiltAppConfig lists them. */
export const prebuiltAppConfig = {
  model_list: ["Qwen3-1.7B-q4f16_1-MLC", "Qwen3-4B-q4f16_1-MLC"].map((id) => ({
    model: `https://huggingface.co/mlc-ai/${id}`,
    model_id: id,
    model_lib: `https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_87/base/${id.replace("-MLC", "")}_cs1k-webgpu.wasm`,
    overrides: { context_window_size: 4096 },
  })),
};

/** The shard list a load caches, naming the one shard it writes, as WebLLM's `tensor-cache.json` does. */
const SHARD_LIST = JSON.stringify({ records: [{ dataPath: "params_shard_0.bin" }] });

let attempts = 0;

const named = (name, message) => Object.assign(new Error(message), { name });

/** How each scenario's loads go: the progress each attempt reports, and the error it then throws, if any. */
const LOADS = {
  ok: [{ progress: [0.5, 1] }],
  prose: [{ progress: [1] }],
  interrupt: [{ progress: [0.2, 0.4], error: () => new TypeError("Failed to fetch") }, { progress: [0.4, 1] }],
  offline: [{ progress: [], error: () => new TypeError("Failed to fetch") }],
  oom: [
    { progress: [0.9], error: () => named("DeviceLostError", "The WebGPU device was lost while loading the model.") },
  ],
};

const recordOf = (modelId, appConfig) => appConfig.model_list.find((record) => record.model_id === modelId);

/** The cache keys a load writes for `record`, by scope, as WebLLM keys them. */
const keysOf = (record) => ({
  "webllm/model": ["tensor-cache.json", "params_shard_0.bin", "tokenizer.json"].map(
    (name) => new URL(name, record.model).href,
  ),
  "webllm/config": [new URL("mlc-chat-config.json", record.model).href],
  "webllm/wasm": [record.model_lib],
});

export async function deleteModelAllInfoInCache(modelId, appConfig) {
  const record = recordOf(modelId, appConfig);
  for (const [scope, keys] of Object.entries(keysOf(record))) {
    const cache = await caches.open(scope);
    for (const key of keys) await cache.delete(key);
  }
}

export async function CreateMLCEngine(modelId, { appConfig, initProgressCallback }) {
  const scenario = globalThis.__stubScenario ?? "ok";
  const plan = LOADS[scenario] ?? LOADS.ok;
  const step = plan[Math.min(attempts, plan.length - 1)];
  attempts += 1;
  const record = recordOf(modelId, appConfig);
  if (globalThis.__stubWeights) await fetch(new URL("params_shard_0.bin", record.model));
  for (const progress of step.progress) initProgressCallback?.({ progress, timeElapsed: 0, text: `stub ${progress}` });
  if (step.error) throw step.error();
  for (const [scope, keys] of Object.entries(keysOf(record))) {
    const cache = await caches.open(scope);
    for (const key of keys) await cache.put(key, new Response(key.endsWith("/tensor-cache.json") ? SHARD_LIST : "{}"));
  }
  return {
    async resetChat() {},
    async unload() {},
    interruptGenerate() {},
    chat: {
      completions: {
        async create(request) {
          const last = request.messages.at(-1)?.content ?? "";
          const tool = offeredTool(request);
          const call = tool === undefined || tool === "weather" ? TOOL_CALL : callFor(tool);
          const content = scenario === "prose" ? PROSE : last.includes("<tool_response") ? ANSWER : call;
          return {
            choices: [{ message: { content }, finish_reason: "stop" }],
            usage: { prompt_tokens: 200, completion_tokens: 30, total_tokens: 230 },
          };
        },
      },
    },
  };
}

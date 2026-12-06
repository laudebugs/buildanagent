// The spike's engines: WebLLM with one of its three bridges (its own `tools`, the manual JSON one, or the native one
// that speaks a model's own tool-call format), or a Transformers.js pipeline with its own `tools`. Each loads one model
// into the page once per cell, and the harness runs every listing of the cell on it. The manual and native bridges
// each run either choice: the manual bridge's lazy choice is the lazy envelope bridge (lazy-envelope-bridge.ts).
import {
  AutoTokenizer,
  InterruptableStoppingCriteria,
  pipeline,
  type TextGenerationPipeline,
} from "@huggingface/transformers";
import { CreateMLCEngine, type MLCEngine, prebuiltAppConfig } from "@mlc-ai/web-llm";
import { manualBridge } from "../../src/playground/local-model/manual-bridge.js";
import type { ChatBridge, EngineCall, EngineRequest } from "../../src/playground/local-model/types.js";
import { webllmToolsBridge } from "../../src/playground/local-model/webllm-tools-bridge.js";
import { lazyEnvelopeBridge } from "./lazy-envelope-bridge.js";
import {
  type Choice,
  type NativeEngineRequest,
  type NativeFamily,
  nativeBridge,
  nativeEngineSettings,
  smolLm3Framed,
} from "./native-bridge.js";
import { type TemplateMessage, transformersBridge } from "./transformers-bridge.js";

/** One cell's engine, as the runner asks for it. */
export interface CellSpec {
  readonly runtime: "webllm" | "transformers";
  readonly bridge: "tools" | "manual" | "native";
  /** WebLLM's prebuilt model id, or the Hugging Face repository of an ONNX build. */
  readonly model: string;
  /** The Hugging Face commit the weights load from. */
  readonly revision: string;
  readonly maxTokens: number;
  /** Qwen3's thinking mode for the bridges that leave it to the model; the manual bridge always turns it off. */
  readonly thinking: boolean;
  /** WebLLM's context window, when it overrides the prebuilt entry's. */
  readonly contextWindow?: number;
  /** The ONNX build's dtype, such as `q4f16`. */
  readonly dtype?: string;
  /**
   * Whether the model's chat template has a thinking switch, as Qwen3's does; the manual bridge turns thinking off only
   * then (manual-bridge.ts). Undefined counts as true, as T81a's Qwen3 cells ran.
   */
  readonly thinkingSwitch?: boolean;
  /**
   * The commit of mlc-ai/binary-mlc-llm-libs the compiled library loads from, in place of the prebuilt entry's main
   * branch. Undefined keeps main, as T81a's cells ran.
   */
  readonly libraryCommit?: string;
  /** The tool-call format the native bridge speaks; the runner sets it for the models whose templates it checked. */
  readonly nativeFamily?: NativeFamily;
  /**
   * The reply's choice, for the manual and native bridges, when it is not the bridge's own: the manual bridge forces
   * it, and the native bridge keeps each family's (`nativeChoice()`). Undefined keeps the bridge's own.
   */
  readonly choice?: Choice;
  /**
   * The family whose template frames the manual bridge's prompt, for a build whose own `conv_template` does not:
   * SmolLM3's names a fixed `Reasoning Mode: /think` (`smolLm3Framed()`).
   */
  readonly framing?: "smollm3";
}

/** A loaded engine: its bridge, and what the record says about the model. */
export interface LoadedCell {
  readonly bridge: ChatBridge;
  readonly modelInfo: Record<string, unknown>;
  unload(): Promise<void>;
}

/** Loads WebLLM's prebuilt `spec.model`, with its weights pinned to `spec.revision`. */
async function loadWebLLM(spec: CellSpec, progress: (text: string) => void): Promise<LoadedCell> {
  const entry = prebuiltAppConfig.model_list.find((record) => record.model_id === spec.model);
  if (entry === undefined) throw new Error(`${spec.model} is not in WebLLM's prebuilt app config`);
  const model = `${entry.model.replace(/\/+$/, "")}/resolve/${spec.revision}/`;
  // The native bridge's prompt, and a framed manual one, match the template only with the family's conv_config, which
  // WebLLM merges over the build's conv_template.
  const convFamily = spec.bridge === "native" ? spec.nativeFamily : spec.framing;
  const convConfig = convFamily === undefined ? undefined : nativeEngineSettings(convFamily).convConfig;
  const overrides = {
    ...entry.overrides,
    ...(spec.contextWindow === undefined ? {} : { context_window_size: spec.contextWindow }),
    ...(convConfig === undefined ? {} : { conv_config: { ...entry.overrides?.conv_config, ...convConfig } }),
  };
  const modelLib =
    spec.libraryCommit === undefined
      ? entry.model_lib
      : entry.model_lib.replace("/binary-mlc-llm-libs/main/", `/binary-mlc-llm-libs/${spec.libraryCommit}/`);
  if (spec.libraryCommit !== undefined && modelLib === entry.model_lib) {
    throw new Error(`${spec.model}'s library ${entry.model_lib} is not on binary-mlc-llm-libs' main branch`);
  }
  const pinned = { ...entry, model, model_lib: modelLib, overrides };
  const engine: MLCEngine = await CreateMLCEngine(spec.model, {
    appConfig: { ...prebuiltAppConfig, model_list: [pinned] },
    initProgressCallback: (report) => progress(report.text),
  });
  // Typed for both request shapes, so the one function serves every WebLLM bridge.
  const call = async (request: EngineRequest | NativeEngineRequest, signal?: AbortSignal) => {
    const interrupt = () => void engine.interruptGenerate();
    signal?.addEventListener("abort", interrupt, { once: true });
    try {
      await engine.resetChat();
      // WebLLM's request type is wider than ours; the bridges send only fields it reads.
      return (await engine.chat.completions.create(request as never)) as Awaited<ReturnType<EngineCall>>;
    } finally {
      signal?.removeEventListener("abort", interrupt);
    }
  };
  const bridge = webllmBridge(spec, call);
  return {
    bridge,
    modelInfo: {
      id: spec.model,
      repository: entry.model,
      revision: spec.revision,
      modelLib,
      ...(spec.thinkingSwitch === undefined ? {} : { thinkingSwitch: spec.thinkingSwitch }),
      ...(spec.nativeFamily === undefined ? {} : { nativeFamily: spec.nativeFamily }),
      ...(spec.choice === undefined ? {} : { choice: spec.choice }),
      ...(spec.framing === undefined ? {} : { framing: spec.framing }),
      ...(convConfig === undefined ? {} : { convConfig }),
      contextWindow: overrides.context_window_size,
      vramRequiredMB: entry.vram_required_MB,
    },
    unload: () => engine.unload(),
  };
}

/** The WebLLM bridge a cell names, over the engine's `call`. */
function webllmBridge(spec: CellSpec, call: WebLLMCall): ChatBridge {
  if (spec.bridge === "tools") return webllmToolsBridge(call, { maxTokens: spec.maxTokens, thinking: spec.thinking });
  if (spec.bridge === "native") {
    if (spec.nativeFamily === undefined) throw new Error(`${spec.model} has no native tool-call format`);
    const choice = spec.choice === undefined ? {} : { choice: spec.choice };
    return nativeBridge(call, { family: spec.nativeFamily, maxTokens: spec.maxTokens, ...choice });
  }
  // The framing writes the template's empty think block itself, so a framed cell sends no thinking switch.
  const thinkingSwitch = spec.framing === undefined ? spec.thinkingSwitch : false;
  const options = { maxTokens: spec.maxTokens, ...(thinkingSwitch === undefined ? {} : { thinkingSwitch }) };
  const framed = spec.framing === undefined ? call : smolLm3FramedCall(call);
  return spec.choice === "lazy" ? lazyEnvelopeBridge(framed, options) : manualBridge(framed, options);
}

/** Sends one request of any WebLLM bridge to the engine. */
type WebLLMCall = (request: EngineRequest | NativeEngineRequest, signal?: AbortSignal) => ReturnType<EngineCall>;

/** `call` with each request's messages framed as SmolLM3's template frames them, dated the day it is sent. */
const smolLm3FramedCall =
  (call: WebLLMCall): WebLLMCall =>
  (request, signal) =>
    call({ ...request, messages: smolLm3Framed(request.messages, new Date()) }, signal);

/** Loads the ONNX build `spec.model` into a Transformers.js text-generation pipeline on WebGPU. */
async function loadTransformers(spec: CellSpec, progress: (text: string) => void): Promise<LoadedCell> {
  const dtype = spec.dtype ?? "q4f16";
  const options = {
    device: "webgpu",
    dtype,
    revision: spec.revision,
    progress_callback: (info: { status: string; file?: string; progress?: number }) =>
      progress(`${info.status} ${info.file ?? ""} ${info.progress === undefined ? "" : Math.round(info.progress)}`),
  } as const;
  const generator = (await pipeline("text-generation", spec.model, options as never)) as TextGenerationPipeline;
  const tokenizer = await AutoTokenizer.from_pretrained(spec.model, { revision: spec.revision });
  const generate = async (
    messages: TemplateMessage[],
    request: { tools: readonly unknown[]; maxNewTokens: number; signal?: AbortSignal },
  ) => {
    const stop = new InterruptableStoppingCriteria();
    request.signal?.addEventListener("abort", () => stop.interrupt(), { once: true });
    const kwargs = { tools: request.tools, enable_thinking: spec.thinking };
    const prompt = tokenizer.apply_chat_template(
      messages as never,
      {
        tokenize: false,
        add_generation_prompt: true,
        ...kwargs,
      } as never,
    ) as unknown as string;
    const promptTokens = tokenizer.encode(prompt).length;
    const output = (await generator(
      messages as never,
      {
        max_new_tokens: request.maxNewTokens,
        tools: request.tools as never,
        tokenizer_encode_kwargs: { enable_thinking: spec.thinking },
        stopping_criteria: stop,
      } as never,
    )) as unknown as { generated_text: { content: string }[] }[];
    const text = output[0]?.generated_text.at(-1)?.content ?? "";
    const completionTokens = tokenizer.encode(text).length;
    return { text, promptTokens, completionTokens, truncated: completionTokens >= request.maxNewTokens };
  };
  return {
    bridge: transformersBridge(generate, { maxTokens: spec.maxTokens }),
    modelInfo: { id: spec.model, repository: `https://huggingface.co/${spec.model}`, revision: spec.revision, dtype },
    unload: () => generator.dispose(),
  };
}

/** Loads the engine a cell names. */
export function loadCell(spec: CellSpec, progress: (text: string) => void): Promise<LoadedCell> {
  return spec.runtime === "webllm" ? loadWebLLM(spec, progress) : loadTransformers(spec, progress);
}

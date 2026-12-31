# TypeScript parity draft: `@google/adk@2.7.0` against Python `google-adk` 2.14.1

Python is ADK's primary language, and the TypeScript package trails it in three ways. Some features have no TypeScript counterpart at all. Others exist in a weaker form. A third group exists in TypeScript, but the docs document them only for Python. This draft lists each gap with the Python evidence and the TypeScript evidence. Todo S7b turns it into the fact-check's parity section, and C5 into `docs/comparison/typescript-gaps.md`.

**Sources (the Python source as of November 2026, the rest as of December 2026):**

- **Python source:** `google/adk-python` at tag `v2.14.1` (commit `ae1265b1`). Paths below are relative to `src/google/adk/`.
- **Python docs:** `google/adk-docs` at `3debe3fb` (2026-12-28), mirrored in `docs/reference/google-adk/source/adk-docs/`.
- **TypeScript types:** `@google/adk@2.7.0`, `node_modules/@google/adk/dist/types/` (`d.ts:` below).
- **TypeScript source:** `google/adk-js` at tag `main-v2.7.0` (commit `4b9b233b`).

- **TypeScript integrations package:** the typings of `@google/adk-integrations@2.7.0`, read from its npm tarball, because this harness doesn't install it.

**Method:** each docs section opens with a "Supported in ADK" tag that names the languages and the first version supporting the feature. `scripts/factcheck-api.mjs` reads all 288 tags (`results/factcheck-api.json`, `checks.supportTags`), and 167 of them list Python but not TypeScript. On 2026-12-29, a script listed the ADK names that each of the 167 sections imports and looked each one up in the typings of both packages. Where the names alone did not decide, because the section imports nothing, shares a name with another API or describes an option, the section and the typings were read by hand. A second pass listed the option names in the sections that seemed fully declared, and searched the class typings and the compiled code for them. Together with the reviews, it moved 14 sections to "in part" and one to "no declaration". A subsection with its own tag counts only there. Section 5 gives the result for every tag:

| Result | Tagged sections | Meaning |
|---|---|---|
| In `@google/adk` | 48 | The core package declares the section's API |
| In `@google/adk-integrations` | 12 | Only the separate package declares it |
| In part | 22 | The typings declare the main API, but not every class, option or tool that the section documents for Python |
| No declaration | 48 | Neither package declares it |
| Outside ADK | 32 | The section covers a third-party Python package or a vendor's service |
| Not settled | 5 | Deployment guides and the deprecated Visual Builder, which typings can't settle |

The counts are of tagged sections, not of features, because several sections can cover one feature. "Declares" says that the API exists. It doesn't say that it behaves as in Python. A behavioral example verifies the one entry in section 2, which counts as **weaker**. Sections 1 and 3 describe the main entries with their evidence.

## 1. Missing from the TypeScript package: the entries checked against the Python source

| Feature | Python evidence | TypeScript evidence of absence |
|---|---|---|
| LiteLLM connector, which also serves the Ollama and vLLM pages | `docs/agents/models/litellm.md:4` (Python v0.1.0); `models/lite_llm.py:4588` `class LiteLlm(BaseLlm)` | No `LiteLlm` in `d.ts`. The model classes are `Gemini`, `Gemma`, `ApigeeLlm`, `ChromeBuiltInLlm` and `RoutedLlm` (`d.ts: common.d.ts`), plus Claude in the separate `@google/adk-integrations` package |
| A default model for agents without one | `docs/agents/llm-agents.md:444` (Python v1.22.0); `agents/llm_agent.py:786` `set_default_model`, default `gemini-3.5-flash` (`:297`) | No `setDefaultModel`. `canonicalModel` walks the agent's ancestors and then throws `No model found for <name>` (adk-js `core/src/agents/llm_agent.ts:1433-1443`) |
| Agent Config (YAML agents) | `docs/agents/config.md:4` (Python v1.11.0); `agents/config_agent_utils.py:705` `from_config`, deprecated in Python (`agents/llm_agent.py:306-307`) | No `fromConfig` or YAML loader in `d.ts` |
| Toolset-level authentication | `docs/tools-custom/authentication.md:474` (Python v1.24.0); `tools/base_toolset.py:248` `get_auth_config` | `BaseToolset` declares no auth member (`d.ts: tools/base_toolset.d.ts:36`). `McpToolset` takes an `authConfig`, which applies to tool calls only, not to tool discovery |
| Bash tool and environment toolset | `docs/integrations/bashtool.md:11`, `docs/integrations/environment-toolset.md:11`; `tools/bash_tool.py:172` `ExecuteBashTool`, `tools/environment/_environment_toolset.py:45` | TypeScript has `LocalEnvironment` (`d.ts: environment/local_environment.d.ts`) but no toolset that offers it to the model; no `ExecuteBashTool` |
| Evaluation by user simulation, custom metrics and environment simulation | `docs/evaluate/user-sim.md:4` (v1.18.0), `custom_metrics.md:4`, `environment_simulation.md:4`; `evaluation/simulation/user_simulator.py:95` | TypeScript has `runEvals` and the eval-set managers (`d.ts: index.d.ts`) but no `UserSimulator` or custom-metric API |
| Pub/Sub toolset | `docs/integrations/pubsub.md:11`; `tools/pubsub/pubsub_toolset.py:33` | Not in `@google/adk` or `@google/adk-integrations` 2.7.0, whose `index.d.ts` exports BigQuery, Bigtable, Spanner, CrewAI, LangChain and Anthropic only |
| Ambient agents (event triggers) | `docs/runtime/ambient-agents.md:4` (Python v1.29.0); `cli/trigger_routes.py:17` (`/trigger/pubsub` and `/trigger/eventarc` endpoints) | No trigger or ambient API in `d.ts` |

## 2. Present in TypeScript, in a weaker form

| Feature | Python behavior | TypeScript 2.7.0 behavior | Verified by |
|---|---|---|---|
| `outputSchema` validation | `validate_schema()` runs pydantic `model_validate_json`, which raises on bad output (`agents/llm_agent.py:1143`, `utils/_schema_utils.py:260`). The docs say the final response "*must* be a JSON string conforming to this schema" (`docs/agents/llm-agents.md:487-489`) | Invalid JSON and schema violations are only logged at ERROR. The run succeeds, and `outputKey` holds the raw text or the invalid object (adk-js `core/src/agents/llm_agent.ts:1700-1736`, where a comment says rejecting is "a separate behaviour change") | `examples/06-structured-output.ts` |

## 3. In TypeScript, but documented only for Python

These are the main entries. The docs give these sections a Python tag and no TypeScript tag, or describe the TypeScript path wrongly. Each one's main API is in 2.7.0's `.d.ts`, and section 5 names what some lack.

| Feature | Docs | TypeScript evidence |
|---|---|---|
| Tool confirmation with `requireConfirmation` | `docs/tools-custom/confirmation.md:48-54` and the note at `:80` say TypeScript "requires manual implementation of confirmation logic within the tool's `execute` function" | `ToolOptions.requireConfirmation?: boolean \| (args, ctx) => boolean` (`d.ts: tools/function_tool.d.ts`); `examples/07-tool-confirmation.ts` verifies pause, approve, reject and the predicate |
| Resuming stopped agents | `docs/runtime/resume.md:4` (Python v1.16.0 and Kotlin only) | `createResumabilityConfig`, `App.resumabilityConfig` and `RunnerConfig.resumabilityConfig` (`d.ts: apps/app.d.ts`, `runner/runner.d.ts`) |
| Live (bidi) streaming | `docs/live/index.md:4` and the `docs/live/*` pages (Python only) | `Runner.runLive` (`d.ts: runner/runner.d.ts:361`), `LiveRequestQueue` (`d.ts: common.d.ts`) |
| Planners | `docs/agents/llm-agents.md:734` (Python v0.1.0) | `BuiltInPlanner`, `PlanReActPlanner`, `LlmAgentConfig.planner` |
| Code execution | `docs/agents/llm-agents.md:927`, `docs/integrations/code-execution.md:11` | `BuiltInCodeExecutor`, `LlmAgentConfig.codeExecutor` |
| Database and Vertex AI session services | `docs/sessions/session/index.md:280`, `:398` | `DatabaseSessionService` and `VertexAiSessionService` (`d.ts: index.d.ts`) |
| OpenAPI tools | `docs/tools-custom/openapi-tools.md:4` | `OpenAPIToolset` (`d.ts: index.d.ts`) |
| Reflect-and-retry plugin | `docs/integrations/reflect-and-retry.md:11` | `ReflectAndRetryToolPlugin`, `ReflectAndRetryModelPlugin` (`d.ts: common.d.ts`) |
| `DebugLoggingPlugin` | `docs/observability/logging.md:387` | `DebugLoggingPlugin` (`d.ts: index.d.ts`) |
| Gemini Interactions API | `docs/agents/models/google-gemini/index.md:144` | `INTERACTIONS_REQUEST_PROCESSOR` (`d.ts: common.d.ts`) |
| Computer use | `docs/integrations/computer-use.md:11` | `ComputerUseToolset` (`d.ts: common.d.ts`) |
| Files retrieval | `docs/integrations/filesretrieval.md:11` | `FilesRetrieval` (`d.ts: index.d.ts`) |
| Task-mode delegation (collaborative teams) | `docs/workflows/collaboration.md:4` (Python v2.0.0) | `LlmAgentConfig.mode?: 'single_turn' \| 'task'` and `finishTaskTool` (`d.ts: agents/llm_agent.d.ts`) |
| Plugins registered on an `App` | `docs/plugins/index.md:726-727` says "on the `Runner`, or in Python on the `App`" | `AppOptions.plugins` (`d.ts: apps/app.d.ts`); the adk-js `samples/confirm_writes/agent.ts` sample uses it |
| BigQuery Agent Analytics plugin | `docs/integrations/bigquery-agent-analytics.md` (Python tags only) | In `@google/adk-integrations/bigquery` (adk-js `integrations/src/bigquery_analytics/plugin.ts`), a separate package this harness doesn't install |
| Context caching | `docs/context/caching.md:4` (Python, Java and Kotlin) | `contextCacheConfig` on `AppOptions` and `RunnerConfig` (`d.ts: apps/app.d.ts:40`, `runner/runner.d.ts:76`) |
| App-level event compaction | `docs/context/compaction.md:4` is tagged TypeScript v0.6.0, but its TypeScript tab shows only the per-agent `contextCompactors` | `eventsCompactionConfig` on `AppOptions` and `RunnerConfig` (`d.ts: apps/app.d.ts:42`, `runner/runner.d.ts:81`) |
| Session rewind | `docs/sessions/session/rewind.md:4` (Python and Kotlin) | `Runner.rewindAsync` (`d.ts: runner/runner.d.ts:247`) |
| Dynamic MCP instructions | `docs/tools-custom/mcp-tools/advanced.md:359` (Python v1.18.0) | `McpInstructionProvider` (`d.ts: agents/mcp_instruction_provider.d.ts:33`) |
| GKE code executor | `docs/integrations/gke-code-executor.md:11` (Python v1.14.0) | `GkeCodeExecutor` (`d.ts: code_executors/gke_code_executor.d.ts:81`) |
| `AuthenticatedFunctionTool` | `docs/tools-custom/authentication.md:721` (a Python section) | `AuthenticatedFunctionTool` (`d.ts: tools/authenticated_function_tool.d.ts:52`) |
| Parallel tool execution | `docs/tools-custom/performance.md:4` (Python v1.10.0) | Calls from one turn start together since 2.6.0, through `Promise.allSettled` (adk-js `core/src/agents/functions.ts:983`); `examples/01-function-tool.ts`, last two checks |
| Spanner and Bigtable toolsets | `docs/integrations/{spanner,bigtable}.md:11` | `SpannerToolset` and `BigtableToolset` in `@google/adk-integrations` 2.7.0, a separate package this harness doesn't install |

## 4. TypeScript-only features, for balance

`ChromeBuiltInLlm` (Chrome's on-device Prompt API), `WebMCPToolset` and `RoutedLlm`/`RoutedAgent` appear in `d.ts: common.d.ts`. A class-name search of `src/google/adk` in Python 2.14.1 finds none of them. `LangGraphAgent` exists in both (`agents/langgraph_agent.py`).

Not a gap: "a `Workflow` cannot yet be used as an `LlmAgent` sub-agent" applies to Python and TypeScript alike (`docs/workflows/patterns.md:12-19`, a note headed "Python and TypeScript"; `d.ts: agents/sequential_agent.d.ts:23`).

## 5. The result for each of the 167 Python-only tags

Pages are relative to `docs/reference/google-adk/source/adk-docs/docs/`, and the number is the line of the tag.

| Docs section | Result | Evidence |
|---|---|---|
| `a2a/a2a-extension.md:4` | No declaration | no `useLegacy` option |
| `a2a/quickstart-consuming.md:4` | In part | `RemoteA2AAgent`; no `useLegacy` |
| `a2a/quickstart-exposing.md:4` | In part | `toA2a`; no `forceNewVersion` |
| `agents/config.md:4` | No declaration | no `fromConfig` or YAML loader |
| `agents/llm-agents.md:444` | No declaration | no `setDefaultModel` |
| `agents/llm-agents.md:734` | In `@google/adk` | `BuiltInPlanner`, `PlanReActPlanner` |
| `agents/llm-agents.md:927` | In `@google/adk` | `BuiltInCodeExecutor` |
| `agents/managed-agents.md:4` | No declaration | no `ManagedAgent` |
| `agents/models/agent-platform.md:20` | In `@google/adk` | `Gemini` accepts an endpoint resource name (`dist/esm/models/google_llm.js:438`) |
| `agents/models/agent-platform.md:77` | In `@google/adk` | `Gemini` accepts an endpoint resource name (`dist/esm/models/google_llm.js:438`) |
| `agents/models/agent-platform.md:139` | No declaration | no `LiteLlm` |
| `agents/models/anthropic.md:343` | In part | `@google/adk-integrations` reads `thinkingBudget`; no `effort` setting |
| `agents/models/anthropic.md:450` | In `@google/adk-integrations` | cache breakpoints from `ContextCacheConfig` (`dist/esm/models/anthropic_utils.js`) |
| `agents/models/apigee.md:4` | In part | `ApigeeLlm`; no `CompletionsHTTPClient` |
| `agents/models/classifiers/gemini-decisions.md:4` | In `@google/adk` | `GeminiDecisionsClassifier`, under `labs/classifiers` |
| `agents/models/classifiers/index.md:4` | In `@google/adk` | `LlmClassifier`, `ClassifierNode`, under `labs/classifiers` |
| `agents/models/classifiers/typesafe-jev.md:11` | No declaration | no `TypesafeClassifier` |
| `agents/models/fallback.md:4` | No declaration | no `FallbackModel` |
| `agents/models/google-gemini/deferred-schedule.md:4` | No declaration | no `serviceTier` |
| `agents/models/google-gemini/index.md:143` | In `@google/adk` | `GeminiParams.useInteractionsApi` |
| `agents/models/google-gemma.md:4` | In part | `Gemma`; no `Gemma3Ollama` or `LiteLlm` |
| `agents/models/litellm.md:4` | No declaration | no `LiteLlm` |
| `agents/models/litellm.md:106` | No declaration | no `LiteLlm` |
| `agents/models/litert-lm.md:4` | No declaration | no base URL in `GeminiParams` |
| `agents/models/ollama.md:4` | No declaration | no `LiteLlm` |
| `agents/models/vllm.md:4` | No declaration | no `LiteLlm` |
| `agents/service-registration.md:4` | No declaration | no service registry |
| `context/caching.md:4` | In `@google/adk` | `contextCacheConfig` |
| `context/index.md:1573` | No declaration | no `UiWidget` |
| `deploy/agent-runtime/agents-cli.md:4` | Not settled | a deployment guide |
| `deploy/agent-runtime/deploy.md:4` | Not settled | a deployment guide |
| `deploy/agent-runtime/index.md:4` | Not settled | a deployment guide |
| `deploy/agent-runtime/test.md:4` | Not settled | a deployment guide |
| `evaluate/criteria.md:4` | In part | 3 of the criteria (`cli/cli_eval.d.ts:23-31`); no rubric, hallucination or safety criterion |
| `evaluate/custom_metrics.md:4` | No declaration | no custom-metric API |
| `evaluate/environment_simulation.md:4` | No declaration | no `EnvironmentSimulationFactory` |
| `evaluate/index.md:4` | In part | `runEvals`; no `AgentEvaluator` |
| `evaluate/user-sim.md:4` | No declaration | no `UserSimulator` |
| `evaluate/user-sim.md:53` | No declaration | no `UserSimulator` |
| `grounding/grounding_with_search.md:4` | In `@google/adk` | `VertexAiSearchTool` |
| `integrations/a2ui.md:10` | Outside ADK | third-party Python package or vendor service |
| `integrations/aerospike.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/agent-identity.md:11` | In part | `GcpAuthProviderScheme`, `CredentialManager`; no `GcpAuthProvider` |
| `integrations/agent-registry.md:11` | In `@google/adk` | `AgentRegistry` |
| `integrations/agent-runtime-environment.md:11` | No declaration | no `AgentEngineEnvironment` |
| `integrations/agent-search.md:11` | In `@google/adk` | `VertexAiSearchTool` |
| `integrations/agentops.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/antigravity-agent.md:11` | No declaration | no `AntigravityAgent` |
| `integrations/api-registry.md:11` | No declaration | no `ApiRegistry` |
| `integrations/apigee-api-hub.md:11` | In `@google/adk` | `APIHubToolset` |
| `integrations/application-integration.md:11` | In part | `ApplicationIntegrationToolset`; no `connectionTemplateOverride` |
| `integrations/atr-guardrail.md:10` | Outside ADK | third-party Python package or vendor service |
| `integrations/bashtool.md:11` | No declaration | no `ExecuteBashTool` |
| `integrations/bigquery-agent-analytics.md:11` | In `@google/adk-integrations` | `BigQueryAgentAnalyticsPlugin` |
| `integrations/bigquery-agent-analytics.md:997` | In `@google/adk-integrations` | `BigQueryAgentAnalyticsPlugin` |
| `integrations/bigquery-agent-analytics.md:1057` | No declaration | no shared background writer |
| `integrations/bigquery-agent-analytics.md:1096` | In `@google/adk-integrations` | `BigQueryAgentAnalyticsPlugin` |
| `integrations/bigquery-agent-analytics.md:1151` | In `@google/adk-integrations` | `BigQueryAgentAnalyticsPlugin` |
| `integrations/bigquery-agent-analytics.md:1188` | In `@google/adk-integrations` | `BigQueryAgentAnalyticsPlugin` |
| `integrations/bigquery-agent-analytics.md:1246` | In `@google/adk-integrations` | `BigQueryAgentAnalyticsPlugin` |
| `integrations/bigquery-agent-analytics.md:1796` | In `@google/adk-integrations` | `BigQueryAgentAnalyticsPlugin` |
| `integrations/bigquery-agent-analytics.md:2296` | In `@google/adk-integrations` | `BigQueryAgentAnalyticsPlugin` |
| `integrations/bigquery-agent-analytics.md:2413` | In `@google/adk-integrations` | `BigQueryAgentAnalyticsPlugin` |
| `integrations/bigquery-agent-analytics.md:3155` | In `@google/adk-integrations` | `BigQueryAgentAnalyticsPlugin` |
| `integrations/bigquery-agent-analytics.md:3866` | In `@google/adk-integrations` | `BigQueryAgentAnalyticsPlugin` |
| `integrations/bigquery.md:11` | In part | `BigQueryToolset` in `@google/adk-integrations`; no `search_catalog` tool |
| `integrations/bigtable.md:11` | In part | `BigtableToolset` in `@google/adk-integrations`; no cluster tools |
| `integrations/cisco-ai-defense.md:10` | Outside ADK | third-party Python package or vendor service |
| `integrations/code-exec-agent-runtime.md:11` | In `@google/adk` | `AgentEngineSandboxCodeExecutor` |
| `integrations/code-exec-cloud-run.md:11` | No declaration | no `CloudRunSandboxCodeExecutor` |
| `integrations/code-execution.md:11` | In `@google/adk` | `BuiltInCodeExecutor` |
| `integrations/computer-use.md:11` | In `@google/adk` | `ComputerUseToolset` |
| `integrations/copilotkit.md:10` | Outside ADK | third-party Python package or vendor service |
| `integrations/crewai.md:233` | No declaration | no `CrewaiTool.fromConfig` |
| `integrations/dapr.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/data-agent.md:11` | No declaration | no `DataAgentToolset` |
| `integrations/database-memory.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/datadog.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/daytona.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/dbos.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/discovery-engine-grounding.md:11` | No declaration | no `GroundingPlugin` |
| `integrations/discovery-engine-search.md:11` | In part | `DiscoveryEngineSearchTool`; no `SearchResultMode` |
| `integrations/e2b-sandbox.md:11` | No declaration | no `E2BEnvironment` |
| `integrations/elevenlabs-speech.md:11` | No declaration | no `ElevenLabsSTT` or `ElevenLabsTTS` |
| `integrations/environment-toolset.md:11` | No declaration | `LocalEnvironment`, but no `EnvironmentToolset` |
| `integrations/eventarc.md:11` | No declaration | no Eventarc toolset |
| `integrations/express-mode.md:11` | In `@google/adk` | `VertexAiSessionService`, `VertexAiMemoryBankService` |
| `integrations/filesretrieval.md:11` | In `@google/adk` | `FilesRetrieval` |
| `integrations/freeplay.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/future-agi.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/gcs.md:11` | No declaration | no `GCSToolset` |
| `integrations/gke-code-executor.md:11` | In part | `GkeCodeExecutor` in job mode; no sandbox mode (`executorType`, `sandboxTemplate`) |
| `integrations/goodmem.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/google-api-toolsets.md:521` | In `@google/adk` | `GoogleApiToolsetOptions.serviceAccount` |
| `integrations/google-api-toolsets.md:563` | In `@google/adk` | `GoogleApiToolsetOptions.toolNamePrefix` |
| `integrations/google-mcp.md:12` | In `@google/adk` | `MCPToolset` |
| `integrations/knowledge-engine.md:11` | In `@google/adk` | `VertexRagRetrievalTool` |
| `integrations/langchain-tool.md:245` | No declaration | no `LangchainTool.fromConfig` |
| `integrations/langfuse.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/langwatch.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/latitude.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/livekit.md:11` | No declaration | no `LiveKitRunner` |
| `integrations/milvus.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/mlflow-gateway.md:11` | No declaration | no `LiteLlm` |
| `integrations/mlflow-scorers.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/mlflow-tracing.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/model-armor.md:11` | No declaration | no `ModelArmorPlugin` |
| `integrations/model-consult.md:11` | In `@google/adk` | `ModelConsultTool` |
| `integrations/monocle.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/opensandbox.md:11` | No declaration | no `OpenSandboxEnvironment` |
| `integrations/parameter-manager.md:11` | No declaration | no `ParameterManagerClient` |
| `integrations/perseus-vault.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/perseus.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/phoenix.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/pubsub.md:11` | No declaration | no `PubSubToolset` |
| `integrations/redis.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/reflect-and-retry.md:11` | In `@google/adk` | `ReflectAndRetryToolPlugin` |
| `integrations/respan.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/restate.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/secret-manager.md:11` | In `@google/adk` | `SecretManagerClient` |
| `integrations/skills-registry.md:11` | In `@google/adk` | `GCPSkillRegistry` |
| `integrations/slack.md:10` | No declaration | no `SlackRunner` |
| `integrations/spanner.md:11` | In part | `SpannerToolset` in `@google/adk-integrations`; no `SpannerAdminToolset` or vector store settings |
| `integrations/sprites.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/stackone.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/synap.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/temporal.md:11` | Outside ADK | third-party Python package or vendor service |
| `integrations/unstructured.md:11` | In `@google/adk` | `MCPToolset` |
| `integrations/virustotal.md:11` | In `@google/adk` | `MCPToolset` |
| `integrations/weave.md:11` | Outside ADK | third-party Python package or vendor service |
| `live/architectures/cascade.md:4` | No declaration | no `CascadeLive` |
| `live/architectures/index.md:4` | In part | `Runner.runLive`; no `CascadeLive` |
| `live/architectures/speech-to-speech.md:4` | In `@google/adk` | `Runner.runLive` |
| `live/audio-video.md:4` | In `@google/adk` | `LiveRequestQueue` |
| `live/configuration.md:4` | In part | most of `RunConfig`; no `historyConfig`, `explicitVadSignal`, `translationConfig` or `avatarConfig` |
| `live/custom-server.md:4` | In `@google/adk` | `Runner.runLive`, `LiveRequestQueue` |
| `live/evaluation.md:4` | No declaration | no `UserSimulator` |
| `live/events.md:4` | In `@google/adk` | `Runner.runLive` |
| `live/guardrails.md:4` | In `@google/adk` | `beforeModelCallback`, `afterModelCallback` |
| `live/index.md:4` | In `@google/adk` | `Runner.runLive` |
| `live/models.md:4` | In part | `Runner.runLive`; no `CascadeLive` or `responseScheduling` |
| `live/sessions.md:4` | In `@google/adk` | `Runner.runLive`, `LiveRequestQueue` |
| `live/tools.md:4` | In part | `ActiveStreamingTool`; no `responseScheduling` or `behavior` on a tool |
| `live/tools.md:303` | In `@google/adk` | `InvocationContext` |
| `live/workflows.md:4` | No declaration | `runLive` throws for a `Workflow` root (`dist/esm/runner/runner.js:1145`) |
| `observability/index.md:4` | In `@google/adk` | the pages below it |
| `observability/logging.md:4` | In `@google/adk` | `TelemetryConfig`, `LoggingPlugin` |
| `observability/logging.md:389` | In `@google/adk` | `DebugLoggingPlugin` |
| `observability/metrics.md:4` | In `@google/adk` | `TelemetryConfig`, `getGcpExporters` |
| `observability/traces.md:4` | In `@google/adk` | `maybeSetOtelProviders`, `getGcpExporters` |
| `optimize/index.md:4` | No declaration | no prompt optimizer |
| `runtime/ambient-agents.md:4` | No declaration | no trigger API |
| `runtime/resume.md:4` | In `@google/adk` | `createResumabilityConfig` |
| `runtime/runconfig.md:70` | In part | `contextWindowCompression`; no `getSessionConfig`, `modelInputContext` or `includeThoughtsFromOtherAgents` on `RunConfig` |
| `sessions/session/index.md:280` | In `@google/adk` | `VertexAiSessionService` |
| `sessions/session/index.md:397` | In `@google/adk` | `DatabaseSessionService` |
| `sessions/session/migrate.md:4` | No declaration | no session schema migration |
| `sessions/session/rewind.md:4` | In `@google/adk` | `Runner.rewindAsync` |
| `tools-custom/authentication.md:4` | In part | `OpenAPIToolset`, `AuthCredential`; no `PubSubCredentialsConfig` or `GCSCredentialsConfig` |
| `tools-custom/authentication.md:474` | No declaration | no auth member on `BaseToolset` |
| `tools-custom/mcp-tools/advanced.md:4` | In part | `McpToolset` with `headerProvider`; no progress, sampling or elicitation callback |
| `tools-custom/mcp-tools/advanced.md:359` | In `@google/adk` | `McpInstructionProvider` |
| `tools-custom/openapi-tools.md:4` | In part | `OpenAPIToolset`; no `sslVerify` or HTTP client factory |
| `tools-custom/performance.md:4` | In `@google/adk` | `Promise.allSettled` over a turn's calls (`examples/01-function-tool.ts`) |
| `tools/limitations.md:222` | In `@google/adk` | `bypassMultiToolsLimit` |
| `visual-builder/index.md:4` | Not settled | a deprecated feature of the web interface |
| `workflows/collaboration.md:4` | In `@google/adk` | `LlmAgentConfig.mode` |

## Not checked

- Python behavior behind each "missing" entry. Only the class names were confirmed in the Python source; none of it was run.
- Whether the 32 third-party packages and services have a TypeScript counterpart outside ADK.
- The behavior behind each declared API, beyond what the examples in `examples/` run. No live (audio) session and no Google Cloud service was called.
- Kotlin, Go and Java parity.

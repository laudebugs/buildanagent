// Compare the API surface the AI SDK reference pages document with the installed package.
// Checks: generateText and streamText parameters, ToolLoopAgent settings, tool() options, the
// stop-condition helpers, and the documented default step cap. Writes results/factcheck-api.json. Exits 1 when
// the docs name something the package lacks, when the default cap differs, or when a value could not be read. An option
// that the docs leave out is only counted.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  destructured,
  diff,
  problemsIn,
  requireIndexOf,
  tableNames,
  typeMembers,
  uniq,
  withChunks,
} from "./api-surface.mjs";

const REF = "../../docs/reference/vercel-ai-sdk/source/content/docs/07-reference/01-ai-sdk-core";
const page = (f) => readFile(join(REF, f), "utf8");

// The public exports. The chunks export minified names, so check 5 reads only this file.
const indexJs = await readFile("node_modules/ai/dist/index.js", "utf8");
const js = await withChunks("node_modules/ai/dist/index.js", ".js");
const dts = await withChunks("node_modules/ai/dist/index.d.ts", ".d.ts");
const utilsDts = await readFile("node_modules/@ai-sdk/provider-utils/dist/index.d.ts", "utf8");
const pkg = JSON.parse(await readFile("node_modules/ai/package.json", "utf8"));

const deprecatedIn = (...members) => members.flatMap((m) => m.deprecated);
const callOptions = typeMembers(dts, "type LanguageModelCallOptions = {");
const requestOptions = typeMembers(dts, "type RequestOptions<");
const prompt = typeMembers(dts, "type Prompt = {");
const toolsContext = {
  names: [
    ...typeMembers(dts, "type ToolsContextParameter<").names,
    ...typeMembers(dts, "type ToolsContextSettings<").names,
  ],
};
const generateDeprecated = deprecatedIn(
  callOptions,
  requestOptions,
  prompt,
  typeMembers(dts, "declare function generateText"),
);

const checks = {};

// 1-2. generateText and streamText: the keys the implementation destructures, plus the
// LanguageModelCallOptions it spreads into `...settings`, plus experimental_steering.
for (const [name, file, fn] of [
  ["generateText", "01-generate-text.mdx", "async function generateTextInternal("],
  ["streamText", "02-stream-text.mdx", "function streamTextInternal("],
]) {
  const sig = js.slice(requireIndexOf(js, fn));
  const actual = [...destructured(sig), ...callOptions.names, "experimental_steering"];
  const deprecated = uniq([
    ...generateDeprecated,
    "system",
    "onFinish",
    "onStepFinish",
    ...actual.filter((k) => /^experimental_on/.test(k)),
  ]);
  checks[name] = diff(tableNames(await page(file), "### Parameters"), actual, deprecated);
}

// 3. ToolLoopAgent constructor settings.
{
  const own = typeMembers(dts, "type ToolLoopAgentSettings<");
  const actual = [
    ...own.names,
    ...callOptions.names,
    ...requestOptions.names.filter((n) => n !== "abortSignal"),
    ...toolsContext.names,
  ];
  checks.toolLoopAgentSettings = diff(
    tableNames(await page("16-tool-loop-agent.mdx"), "### Parameters"),
    actual,
    deprecatedIn(own, callOptions, requestOptions),
  );
}

// 4. tool() options: the members of every Tool variant (function, dynamic, provider tools).
{
  const variants = [
    "BaseTool",
    "BaseFunctionTool",
    "FunctionTool",
    "DynamicTool",
    "BaseProviderTool",
    "ProviderDefinedTool",
    "ProviderExecutedTool",
    "ToolOutputProperties",
  ].map((t) => typeMembers(utilsDts, `type ${t}<`));
  checks.toolOptions = diff(
    tableNames(await page("20-tool.mdx"), "### Parameters"),
    variants.flatMap((v) => v.names),
    deprecatedIn(...variants),
  );
}

// 5. Stop-condition helpers named in the reference pages exist as exports.
{
  const exportsLine = indexJs.slice(requireIndexOf(indexJs, "export {"));
  const exported = (n) => new RegExp(`\\b${n}\\b`).test(exportsLine);
  const helpers = ["isStepCount", "hasToolCall", "isLoopFinished", "stepCountIs"];
  checks.stopHelpers = Object.fromEntries(helpers.map((h) => [h, exported(h)]));
}

// 6. Documented default: ToolLoopAgent stops after isStepCount(20).
{
  const documented = Number((await page("16-tool-loop-agent.mdx")).match(/Default: isStepCount\((\d+)\)/)?.[1]);
  const actual = Number(js.match(/stopWhen: this\.settings\.stopWhen \?\? createDefaultStopCondition\((\d+)\b/)?.[1]);
  checks.agentDefaultStepCap = { documented, actual, match: documented === actual };
}

const out = { package: `ai@${pkg.version}`, checks };
await writeFile("results/factcheck-api.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
const problems = problemsIn(checks);
for (const problem of problems) console.error(`factcheck-api: ${problem}`);
if (problems.length > 0) process.exitCode = 1;

// The native bridge's token check. test/native-formats.test.ts proves that the bridge's prompt, wrapped as WebLLM
// wraps it, equals each official template's render as text. This script checks the token ids, because WebLLM does not
// tokenize the prompt whole: getInputData() in web-llm 0.2.89 (lib/index.js, lines 13966-14040) starts from the chat
// config's `system_prefix_token_ids`, tokenizes each piece of the prompt array on its own and concatenates the ids. A
// merge across a piece boundary would give the model tokens it never saw in training, though the text matches.
//
// For each model and each case in spikes/tool-calling/native-cases.ts, it tokenizes the template's render whole, with
// the real beginning-of-sequence text where the template writes one, and compares the ids with WebLLM's. It uses the
// tokenizer WebLLM loads, @mlc-ai/web-tokenizers' `Tokenizer.fromJSON` over the build's tokenizer.json. The owner
// decided on 2026-11-29 not to commit the tokenizers, about 23 MB, so the script downloads each one at its pinned
// revision, checks its pinned SHA-256 and keeps it in the cache folder below; a later run reads the cache. It needs the
// network only for that first download, and it is run by hand: `pnpm --filter @buildanagent/manual native-tokens`.
//
// Usage: tsx apps/manual/scripts/native-tokens-check.mjs [--cache <dir>]
//   --cache <dir>   where the tokenizers are kept (default: buildanagent-tool-calling/tokenizers in the user's cache
//                   folder: ~/Library/Caches on macOS, else $XDG_CACHE_HOME or ~/.cache, else the temp folder)
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  bridgePieces,
  CASES,
  caseRender,
  NATIVE_MODELS,
  pins,
  sourcesOf,
} from "../spikes/tool-calling/native-cases.ts";
import { loadUmd } from "../spikes/tool-calling/umd.ts";

/** The user's cache folder: macOS's, else the XDG one, else ~/.cache, or the temp folder if Node reports no home. */
function cacheRoot() {
  if (process.platform === "darwin") return join(homedir(), "Library", "Caches");
  if (process.env.XDG_CACHE_HOME) return process.env.XDG_CACHE_HOME;
  const home = homedir();
  return home ? join(home, ".cache") : tmpdir();
}

/** Outside the repository, where a restart leaves it; on macOS, beside the spike's Chrome profile. */
const CACHE = join(cacheRoot(), "buildanagent-tool-calling", "tokenizers");

/** How long the tokenizer download may take: about 23 MB for both, so a stalled connection fails instead of hanging. */
const DOWNLOAD_TIMEOUT_MS = 120_000;

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** The pinned tokenizer.json's bytes, from the cache or downloaded once, after checking its SHA-256. */
async function tokenizerBytes(key, pin, cache) {
  const file = join(cache, `${key}-${pin.revision.slice(0, 8)}.json`);
  if (existsSync(file)) {
    const bytes = readFileSync(file);
    if (sha256(bytes) === pin.sha256) return bytes;
    console.log(`${key}: the cached ${file} does not match its pinned SHA-256, so it is downloaded again`);
  }
  const url = `https://huggingface.co/${pin.repo}/resolve/${pin.revision}/${pin.path}`;
  console.log(`${key}: downloading ${url}`);
  const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const digest = sha256(bytes);
  if (digest !== pin.sha256) throw new Error(`${url} has SHA-256 ${digest}, not the pinned ${pin.sha256}`);
  mkdirSync(cache, { recursive: true });
  writeFileSync(`${file}.partial`, bytes);
  renameSync(`${file}.partial`, file);
  return bytes;
}

/** The text of token `id`, as tokenizer.json's added tokens name it. */
function addedToken(bytes, id) {
  const token = JSON.parse(bytes.toString("utf8")).added_tokens.find((entry) => entry.id === id);
  if (token === undefined) throw new Error(`tokenizer.json has no added token ${id}`);
  return token.content;
}

/** Where two id lists first differ, with the tokens around it decoded, or undefined when they are equal. */
function firstDifference(tokenizer, whole, webllm) {
  const length = Math.max(whole.length, webllm.length);
  let index = 0;
  while (index < length && whole[index] === webllm[index]) index += 1;
  if (index === length) return undefined;
  const around = (ids) => ids.slice(Math.max(0, index - 3), index + 3).map((id) => [id, tokenizer.decode([id])]);
  return { index, whole: around(whole), webllm: around(webllm) };
}

async function main() {
  const { values } = parseArgs({ options: { cache: { type: "string", default: CACHE } } });
  const { Tokenizer } = await loadUmd("@mlc-ai/web-tokenizers", "tokenizers");
  let failures = 0;
  for (const key of Object.keys(NATIVE_MODELS)) {
    const sources = sourcesOf(key);
    const bytes = await tokenizerBytes(key, pins()[key].tokenizer, values.cache);
    const tokenizer = await Tokenizer.fromJSON(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
    const encode = (text) => Array.from(tokenizer.encode(text));
    const prefix = sources.config.conv_template.system_prefix_token_ids ?? [];
    // The template writes its beginning-of-sequence token as text; WebLLM sends that token as an id in the prefix.
    const bos = sources.template.includes("bos_token") ? addedToken(bytes, sources.config.bos_token_id) : "";
    for (const item of CASES) {
      const { name, request } = item;
      const whole = encode(caseRender(sources, item, bos));
      const webllm = [...prefix, ...bridgePieces(sources, request).flatMap(encode)];
      const difference = firstDifference(tokenizer, whole, webllm);
      if (difference === undefined) {
        console.log(`pass  ${key}  ${name}: ${whole.length} tokens`);
        continue;
      }
      failures += 1;
      console.log(`FAIL  ${key}  ${name}: the ids differ at index ${difference.index}`);
      console.log(`      template render, tokenized whole: ${JSON.stringify(difference.whole)}`);
      console.log(`      WebLLM, piece by piece:           ${JSON.stringify(difference.webllm)}`);
    }
    tokenizer.dispose();
  }
  if (failures > 0) {
    console.log(`${failures} case(s) differ`);
    process.exitCode = 1;
  } else {
    console.log("every case gives WebLLM the token ids of the template's render");
  }
}

await main();

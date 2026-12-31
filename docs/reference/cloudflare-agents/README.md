# Cloudflare Agents reference

TypeScript reference for the [Cloudflare Agents SDK](https://github.com/cloudflare/agents), pinned to **`agents@0.38.0`** with `@cloudflare/think@0.26.1` and `@cloudflare/ai-chat@0.13.0`, on `ai@7.1.17`, as of December 2026. All three are MIT-licensed. TypeScript is the SDK's primary language. The owner added Cloudflare as the sixth SDK on 2026-11-18.

| File | What it is |
|---|---|
| [guide.md](guide.md) | Our reference: the Agent class as a Durable Object, state, SQL, routing, scheduling, hibernation, the `AIChatAgent` and Think chat loops on the AI SDK, tool approval, MCP server and client, workflows, testing in workerd, a production checklist and the triage-agent capstone |
| [fact-check.md](fact-check.md) | How accurate the docs are: type-checks of 2,019 blocks, attempts to run the 225 complete blocks (181 ran, 39 were skipped, 3 needed the network, 2 only loaded) and the 20 linked examples (13 ran, 4 were skipped, 3 needed a binding), an API-surface diff, behavioral tests and 18 findings |
| [`source/`](source/) | The docs mirror. `source/agents/` comes from `cloudflare/agents` at tag `agents@0.38.0` (`docs/agents`, root and package READMEs, and the server sources of 20 linked examples), with `docs/think` from `@cloudflare/think@0.26.1` and the ai-chat README from `@cloudflare/ai-chat@0.13.0` (MIT, `LICENSE`). `source/cloudflare-docs/` holds the `developers.cloudflare.com/agents/` pages from `cloudflare/cloudflare-docs` commit `e9e3246` (2026-12-24), with content under CC-BY-4.0 (`LICENSE`), code under MIT (`LICENSE-CODE`), and an `ATTRIBUTION.md`. `_manifest.json` records every repo, tag, commit and the fetch date |
| [../../../verify/cloudflare-agents/](../../../verify/cloudflare-agents/) | Verification harness: esbuild bundles run in workerd through Miniflare, mock models, and our 13 verified examples |

The cloudflare-docs pages render a branch, not a release, and the repo's `docs/` on main differ from the tag on 39 pages. Some pages import names that no entry point exports (fact-check F7 and F11). The `docs/` folder inside the npm package matches the tag mirror, so the tag is the baseline.

## Regenerate the mirror and re-verify

```bash
pnpm install                  # at the repo root: installs every harness, including workerd
cd verify/cloudflare-agents
pnpm run fetch-docs           # -> docs/reference/cloudflare-agents/source/ (tags and commit pinned in scripts/fetch-docs.mjs)
pnpm run verify               # all tiers; writes verify/cloudflare-agents/results/*.json
```

## Upgrading the pinned version

1. Bump `agents`, `@cloudflare/think`, `@cloudflare/computer` and `@cloudflare/ai-chat` together in `verify/cloudflare-agents/package.json` to exact releases at least a week old, and take `miniflare` and `@cloudflare/workers-types` as the newest releases at least a week old too. `@cloudflare/workers-types` may run a few days ahead of the `workerd` that `miniflare` installs, and `COMPAT_DATE` in `scripts/workerd.mjs` stays where it is, because workerd accepts any date up to its own release.
2. Update `AGENTS_TAG`, the other tags in `AGENTS_TAGS`, and `DOCS_COMMIT` in `scripts/fetch-docs.mjs`, then run `pnpm install`, `pnpm run fetch-docs` and `pnpm run verify`.
3. Re-check F1 (`runTurn` drops `body`), F2 (`initialState` fires `onStateChanged`), F4 (Think's workspace tools) and F10 (the `hibernate` option) against the new release. Review every `ahead-of-release` entry in `results/typecheck-docs.json` by hand, because the script matches any text on main, internal helpers included.
4. Diff `results/*.json` against the previous run, then update `guide.md` and `fact-check.md`.

## Update to the 2026-12-29 pins

The weekly update moved the three packages to the pins above and `miniflare` to 5.20261217.1, a stable release, so the harness no longer needs a beta runtime. Four of the 18 findings are resolved (F8 and F12–F14), and 51 of 2,019 blocks disagree with the release, where 58 of 1,927 did on 0.33.0. Two of our examples needed changes: 11, because `ContextBlocks` no longer freezes the prompt, and 13, because since 7.1.14 `ai` does not read ahead of the voice pipeline ([fact-check](fact-check.md#update-to-the-2026-12-29-pins)).

## Update to the 2026-11-22 pins

The weekly sweep moved `ai` to 7.0.173, the `@ai-sdk/*` packages, `@cloudflare/workers-types` to 5.20261116.1 and `miniflare` to 5.20261113.0-beta (`workerd@1.20261113.1`). It left `agents`, `@cloudflare/think` and `@cloudflare/ai-chat` unchanged, so the mirror stays at tag `agents@0.33.0`. A rerun of `pnpm run verify` changed no status against the results on `main`; five type-check entries changed their error text because the check resolves modules from the repository root ([fact-check](fact-check.md#update-to-the-2026-11-22-pins)). The three claims that cite the moved packages still hold, and F9 now names the right type ([fact-check](fact-check.md#update-to-the-2026-11-22-pins)).

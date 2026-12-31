# Third-party notices: nine mirrored doc sets and one vendored skill keep their upstream licences, the book credits the garment engineering textbook, and its fonts keep the OFL

This repository contains upstream documentation that other projects wrote. Our own code and docs are licensed as [LICENSE](LICENSE) describes, but that licence does not cover the mirrors under `docs/reference/*/source/`. Each mirror is an unmodified copy of upstream files at a recorded tag or commit, and each keeps its upstream licence file beside it. If you reuse a mirrored file, follow the licence in its row below. The book also adapts code from the owner's garment engineering textbook, and those files carry Apache-2.0 alone instead of our usual choice of two licences. The book serves seven font families under the SIL Open Font License 1.1, and its isometric figures use a vendored copy of the MIT-licensed anatomy skill.

## Each mirror's licence comes from its upstream repository

The rows below come from each mirror's `_manifest.json` (repository, tag, commit) and its licence file, both read on 2026-11-18. Commits are shortened to 12 characters; the manifests hold the full hashes. "No tag" means the upstream docs site renders a branch, so the mirror is pinned to a commit instead of a release.

| Mirror | Upstream repository | Tag (commit) | Licence |
|---|---|---|---|
| [`docs/reference/pi/source/`](docs/reference/pi/source/) | [earendil-works/pi](https://github.com/earendil-works/pi) | `v1.11.0` (`968e93846bea`) | MIT ([LICENSE](docs/reference/pi/source/LICENSE)) |
| [`docs/reference/openai-agents-sdk/source/`](docs/reference/openai-agents-sdk/source/) | [openai/openai-agents-js](https://github.com/openai/openai-agents-js) | `v0.25.0` (`95101bece1ba`) | MIT ([LICENSE](docs/reference/openai-agents-sdk/source/LICENSE)) |
| [`docs/reference/vercel-ai-sdk/source/`](docs/reference/vercel-ai-sdk/source/) | [vercel/ai](https://github.com/vercel/ai) | `ai@7.0.162` (`2feaeecbd6a9`) | Apache-2.0 ([LICENSE](docs/reference/vercel-ai-sdk/source/LICENSE)) |
| [`docs/reference/langchain/source/`](docs/reference/langchain/source/) | [langchain-ai/docs](https://github.com/langchain-ai/docs) | commit `9d9747d0cf24` (no tag) | MIT ([LICENSE](docs/reference/langchain/source/LICENSE)) |
| [`docs/reference/copilot-sdk/source/`](docs/reference/copilot-sdk/source/) | [github/copilot-sdk](https://github.com/github/copilot-sdk) | `v1.0.31` (`15de061c7c87`) | MIT ([LICENSE](docs/reference/copilot-sdk/source/LICENSE)) |
| [`docs/reference/google-adk/source/adk-docs/`](docs/reference/google-adk/source/adk-docs/) | [google/adk-docs](https://github.com/google/adk-docs) | commit `3debe3fbc169` (no tag) | Apache-2.0 ([LICENSE](docs/reference/google-adk/source/adk-docs/LICENSE)) |
| [`docs/reference/google-adk/source/adk-js/`](docs/reference/google-adk/source/adk-js/) | [google/adk-js](https://github.com/google/adk-js) | `main-v2.7.0` (`4b9b233b5d2d`) | Apache-2.0 ([LICENSE](docs/reference/google-adk/source/adk-js/LICENSE)) |
| [`docs/reference/cloudflare-agents/source/agents/`](docs/reference/cloudflare-agents/source/agents/) | [cloudflare/agents](https://github.com/cloudflare/agents) | `agents@0.33.0` (`5684e278e44a`), `@cloudflare/think@0.23.0` (`be1749221ab3`), `@cloudflare/ai-chat@0.12.2` (`fc7f59fb00e7`) | MIT ([LICENSE](docs/reference/cloudflare-agents/source/agents/LICENSE)) |
| [`docs/reference/cloudflare-agents/source/cloudflare-docs/`](docs/reference/cloudflare-agents/source/cloudflare-docs/) | [cloudflare/cloudflare-docs](https://github.com/cloudflare/cloudflare-docs) | `production` branch, commit `6897a9fa0c11` | CC BY 4.0 ([LICENSE](docs/reference/cloudflare-agents/source/cloudflare-docs/LICENSE)); MIT (code, [LICENSE-CODE](docs/reference/cloudflare-agents/source/cloudflare-docs/LICENSE-CODE)); see [ATTRIBUTION.md](docs/reference/cloudflare-agents/source/cloudflare-docs/ATTRIBUTION.md) |

## The summary template copies Pi's compaction prompt, under its MIT licence

[`packages/harness/src/context/summary-template.ts`](packages/harness/src/context/summary-template.ts) holds the system prompt and the section template that [earendil-works/pi](https://github.com/earendil-works/pi) `v1.5.2` sends in its compaction call, copied from the text a recorded run of that release sent. The run is recorded again at each update ([`verify/pi/results/transcripts/06-compaction.json`](verify/pi/results/transcripts/06-compaction.json)), and 1.11.0 still sends the same text. Pi's licence is MIT, copyright 2025 Mario Zechner at that release. The file's header comment keeps that notice in full. The mirrored [LICENSE](docs/reference/pi/source/LICENSE) comes from v1.11.0, whose copyright line reads "2026 Earendil Inc.". The file adds the conversation wrapper, the focus line and our own message rendering.

## Approval cards carry Unicode character data, under the Unicode License V3

Two files of the safety package hold data from the Unicode Character Database, and the SDK carries a copy of both. [`emoji-sequences.ts`](packages/agent-safety/src/emoji-sequences.ts) lists the emoji sequences of Unicode 17.0.0 that hold an invisible character; [`generate-emoji-sequences.mjs`](packages/agent-safety/scripts/generate-emoji-sequences.mjs) writes it from the two source files it pins by SHA-256. [`card-joiners.ts`](packages/agent-safety/src/card-joiners.ts) holds joining types and viramas from Unicode 13. The licence asks for this notice:

```text
UNICODE LICENSE V3

COPYRIGHT AND PERMISSION NOTICE

Copyright © 1991-2026 Unicode, Inc.

NOTICE TO USER: Carefully read the following legal agreement. BY
DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR
SOFTWARE, YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT
DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.

Permission is hereby granted, free of charge, to any person obtaining a
copy of data files and any associated documentation (the "Data Files") or
software and any associated documentation (the "Software") to deal in the
Data Files or Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, and/or sell
copies of the Data Files or Software, and to permit persons to whom the
Data Files or Software are furnished to do so, provided that either (a)
this copyright and permission notice appear with all copies of the Data
Files or Software, or (b) this copyright and permission notice appear in
associated Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
THIRD PARTY RIGHTS.

IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE
BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES,
OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA
FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder shall
not be used in advertising or otherwise to promote the sale, use or other
dealings in these Data Files or Software without prior written
authorization of the copyright holder.
```

## The anatomy skill is vendored at one upstream commit, under its MIT licence

[`.agents/skills/anatomy/`](.agents/skills/anatomy/) is a copy of [wheresryan22/anatomy](https://github.com/wheresryan22/anatomy) at commit `1482e8469b0a9e0d8cc18ea2740a01423d29ae80` (2026-10-18), fetched as that commit's tarball on 2026-11-19. The owner approved vendoring it on 2026-11-19. Its licence is MIT, copyright 2026 Ryan, and its unchanged [LICENSE](.agents/skills/anatomy/LICENSE) sits beside the files; the repository has no NOTICE file at that commit, so none is copied. Every copied file is byte-identical to the tarball's, `SKILL.md` and the kit, audit and line check included. Four kinds of upstream file are left out:

- the built example pages (`examples/**/*.html`), which each example's `build.mjs` writes again;
- the printed sheets (`examples/**/*.pdf`), which `scripts/print.mjs` writes again;
- the `.github/` folder: the upstream CI, issue templates and README images;
- the files that publish a figure to the skill's community gallery, by the owner's decision of 2026-11-19: `scripts/publish.mjs` and its test, `scripts/session.mjs` and its test, which read an agent's session logs to time a figure for the gallery, `scripts/fingerprint.mjs`, which only `publish.mjs` uses, and `references/publish.md`.

Because the copy is unchanged, some of its docs name files that are not in it. `README.md` shows five images from `.github/assets/`, `CONTRIBUTING.md` links `.github/workflows/ci.yml`, and `SKILL.md`, `README.md` and `CHANGELOG.md` mention publishing and the built example pages. Each example's page comes back when its `build.mjs` runs. The repository has no link checker of its own; a link check over the repository should skip `.agents/skills/anatomy/`. To update the copy, fetch the new commit's tarball, diff it against this folder with the same four exclusions, and change the commit here.

The book uses the kit (`kit/iso-kit.mjs`, `kit/audit.mjs`, `kit/iso.css`) and the line check (`scripts/lines.mjs`, which runs `scripts/drive.mjs` in headless Chrome) from this folder; [`apps/manual/README.md`](apps/manual/README.md) says how. Nothing in the book's own docs copies the skill's text or its agent instructions.

## The book reuses code from the garment engineering textbook, under Apache-2.0 only

The book in `apps/manual/` copies or adapts code from the owner's garment engineering textbook, the private repository `tajistudios/garment-engineering-textbook`. The owner gave permission to reuse that code here on 2026-11-19, and asked for this credit ([ADR 0054](docs/decisions/0054-reuse-garment-textbook-code.md)). The repository has no licence file of its own, so every derived file is published under the Apache License, Version 2.0 only ([LICENSE-APACHE](LICENSE-APACHE)), not under the Apache-2.0 OR MIT terms of our other code. Each derived file opens with a header comment that names its source, the commit and that licence. The table lists every derived file:

| File here | Source file | Commit | What it takes |
|---|---|---|---|
| [`apps/manual/astro.config.mjs`](apps/manual/astro.config.mjs) | `astro.config.mjs` | `bca44b0` | The render-input hash that deletes Astro's content cache when a Markdown plugin or its data changes, and the dev-server restart on those files |
| [`apps/manual/figures/lib/registry.ts`](apps/manual/figures/lib/registry.ts) | `scripts/tests/figure_staleness.py` | `bca44b0` | The staleness check: draw every figure in memory, compare it byte for byte with its committed file, and name the script to rerun |
| [`apps/manual/figures/lib/svgkit.ts`](apps/manual/figures/lib/svgkit.ts) | `scripts/figures/svgkit.py` | `bca44b0` | The figure kit: the embedded font subset, a text helper that refuses a glyph outside it, escaped labels, arrowheads, and arrows that run from one box's edge to the next |
| [`apps/manual/scripts/guard-deploy.mjs`](apps/manual/scripts/guard-deploy.mjs) | `scripts/guard-deploy.mjs` | `bca44b0` | The deploy guard: a JSONC parser with no dependency, and a check that lists every setting the Worker config breaks before refusing the deploy |
| [`apps/manual/src/book/chapter-schema.ts`](apps/manual/src/book/chapter-schema.ts) | `src/content.config.ts` | `bca44b0` | The strict front-matter schema, which rejects an unknown key, and its rule that the check and the build share one set of rules |
| [`apps/manual/src/book/citations.ts`](apps/manual/src/book/citations.ts) | `src/lib/citations.mjs` | `bca44b0` | The citation pattern, the link target on the sources page and the split of one bracket into its citations |
| [`apps/manual/src/book/glossary.ts`](apps/manual/src/book/glossary.ts) | `src/lib/terms.mjs` | `bca44b0` | The glossary entry checks, the hover-card text and the matcher that links the longest spelling first, with plurals |
| [`apps/manual/src/markdown/remark-citations.ts`](apps/manual/src/markdown/remark-citations.ts) | `src/lib/markdown/remark-citations.mjs` | `bca44b0` | The remark plugin that turns citations into links and fails on an unknown id |
| [`apps/manual/src/markdown/remark-figures.ts`](apps/manual/src/markdown/remark-figures.ts) | `src/lib/markdown/rehype-figures.mjs` | `bca44b0` | The rules that a figure needs alt text and that a generated file is inlined in place, inside its captioned figure |
| [`apps/manual/src/markdown/remark-terms.ts`](apps/manual/src/markdown/remark-terms.ts) | `src/lib/markdown/remark-terms.mjs` | `bca44b0` | The remark plugin that links each term's first use, with `aria-describedby` text and a hidden list of definitions |
| [`apps/manual/src/markdown/split-text.ts`](apps/manual/src/markdown/split-text.ts) | `src/lib/markdown/split-text.mjs` | `bca44b0` | The helpers that split text nodes, outside links and code, into new nodes |

No file here copies the textbook repository's personal or account data, or text from its agent rules.

## The book's seven fonts are subsets of OFL fonts from google/fonts

The book in `apps/manual/` serves its own fonts, so a reader's browser fetches nothing from Google. Each family comes from the [google/fonts](https://github.com/google/fonts) repository at commit `9bbbcda6f8aa91198223c77345d548af4b61940d` (2026-11-11), and [`apps/manual/fonts/sources.json`](apps/manual/fonts/sources.json) records the SHA-256 of every upstream file. The served files are WOFF2 subsets that keep Latin, punctuation, arrows, maths and box-drawing characters. A subset is a Modified Version under the SIL Open Font License 1.1, so each stays under that licence, and each family's unchanged `OFL.txt` ships beside its files. [`apps/manual/scripts/subset-fonts.py`](apps/manual/scripts/subset-fonts.py) writes the subsets with fontTools 4.68.0, from the family list in the same `sources.json`.

| Served files | Derived from | Upstream path | Licence |
|---|---|---|---|
| [`apps/manual/public/fonts/instrument-serif/`](apps/manual/public/fonts/instrument-serif/) | Instrument Serif, Regular and Italic | `ofl/instrumentserif/` | OFL-1.1 ([OFL.txt](apps/manual/public/fonts/instrument-serif/OFL.txt)), copyright 2022 The Instrument Serif Project Authors |
| [`apps/manual/public/fonts/literata/`](apps/manual/public/fonts/literata/) | Literata, variable roman and italic | `ofl/literata/` | OFL-1.1 ([OFL.txt](apps/manual/public/fonts/literata/OFL.txt)), copyright 2017 The Literata Project Authors |
| [`apps/manual/public/fonts/manual-code/`](apps/manual/public/fonts/manual-code/) | Google Sans Code, variable roman and italic | `ofl/googlesanscode/` | OFL-1.1 ([OFL.txt](apps/manual/public/fonts/manual-code/OFL.txt)), copyright 2025 The Google Sans Code Project Authors; see [TRADEMARKS.md](apps/manual/public/fonts/manual-code/TRADEMARKS.md) |
| [`apps/manual/public/fonts/atkinson-hyperlegible/`](apps/manual/public/fonts/atkinson-hyperlegible/) | Atkinson Hyperlegible, Regular, Italic and Bold | `ofl/atkinsonhyperlegible/` | OFL-1.1 ([OFL.txt](apps/manual/public/fonts/atkinson-hyperlegible/OFL.txt)), copyright 2020 Braille Institute of America, Inc. |
| [`apps/manual/public/fonts/space-grotesk/`](apps/manual/public/fonts/space-grotesk/) | Space Grotesk, variable roman | `ofl/spacegrotesk/` | OFL-1.1 ([OFL.txt](apps/manual/public/fonts/space-grotesk/OFL.txt)), copyright 2020 The Space Grotesk Project Authors |
| [`apps/manual/public/fonts/inter/`](apps/manual/public/fonts/inter/) | Inter, variable roman and italic | `ofl/inter/` | OFL-1.1 ([OFL.txt](apps/manual/public/fonts/inter/OFL.txt)), copyright 2020 The Inter Project Authors |
| [`apps/manual/public/fonts/bitter/`](apps/manual/public/fonts/bitter/) | Bitter, variable roman and italic | `ofl/bitter/` | OFL-1.1 ([OFL.txt](apps/manual/public/fonts/bitter/OFL.txt)), copyright 2011 The Bitter Project Authors, with Reserved Font Name "Bitter Pro" |

Only Bitter's licence names a Reserved Font Name, and the next paragraphs say why each family keeps or changes its name. Google Sans Code's `TRADEMARKS.md` adds one rule that matters here: "Google", "Google Sans" and "Google Sans Code" are trademarks of Google LLC, and the "Google Sans Code" mark may be used only in connection with the original font software. The book's files are derived from Google Sans Code, not the original, so they carry the neutral family name "Manual Code" in their file names, their CSS and their name tables. The subsetting script also drops the records that name Google as the manufacturer and vendor, and keeps the copyright, trademark notice, designer and licence records. Nothing in the book implies that Google made or endorses these files.

Instrument Serif and Literata keep their names. Neither licence reserves a font name, and neither folder in google/fonts carries a `TRADEMARKS.md`. Literata's name table includes the notice "Literata is a trademark of Google Inc.", which the subsets keep unchanged. The owner chose to keep the Literata name on 2026-11-19.

The four families of the reading settings, Atkinson Hyperlegible, Space Grotesk, Inter and Bitter, keep their names too. None of their folders in google/fonts carries a `TRADEMARKS.md`. Bitter's licence reserves the name "Bitter Pro", which the OFL bars a modified version from using. The book serves the family as Bitter, so it does not use the reserved name. "BitterPro" survives in the subsets only in the copyright notice's URL, `https://github.com/solmatas/BitterPro`, which the OFL requires them to keep. A test checks that no other name record names Bitter Pro. As Literata's do, two name tables carry a trademark notice, which the subsets keep unchanged: "Inter UI and Inter is a trademark of rsms." and "Bitter is a trademark of Sol Matas (www.solmatas.com)." Neither family's licence reserves that name, so the book keeps the names Inter and Bitter as it kept Literata's; as of 2026-11-23 the owner has not ruled on these two.

The website at `apps/site/` serves all seven of the book's families, so that its reading settings offer the manual's four typeface pairings. [`apps/site/public/fonts/`](apps/site/public/fonts/) holds a byte-for-byte copy of each family's folder, with its licence files (and `TRADEMARKS.md` for Manual Code). The font test in `apps/site/test/landing.test.ts` checks every file against the book's. Everything above about each family applies to the copies unchanged.

The docs site serves two of the book's families. [`apps/docs/public/fonts/`](apps/docs/public/fonts/) holds a byte-for-byte copy of the book's Instrument Serif and Manual Code folders, licence files and `TRADEMARKS.md` included, which `pnpm --filter @buildanagent/docs tokens` writes and a docs test checks. The docs set their body text in IBM Plex Sans, not in Inter or Literata, so they carry neither of those. Everything above about Instrument Serif and Manual Code applies to that copy unchanged. The docs' third family has its own section below.

## The docs serve IBM's own IBM Plex Sans files, unchanged

The docs' body face is IBM Plex Sans, which the book does not use, so the docs own its files rather than copying them from the book. The owner chose it on 2026-11-24 in place of Inter.

| Folder | Family | Source | Licence |
| --- | --- | --- | --- |
| [`apps/docs/public/fonts/ibm-plex-sans/`](apps/docs/public/fonts/ibm-plex-sans/) | IBM Plex Sans, Regular, Italic and SemiBold, the Latin1 subset of each | npm package [`@ibm/plex-sans`](https://www.npmjs.com/package/@ibm/plex-sans) 1.1.0, published 2024-11-11 (repository [IBM/plex](https://github.com/IBM/plex)), `fonts/split/woff2/` | OFL-1.1 ([LICENSE.txt](apps/docs/public/fonts/ibm-plex-sans/LICENSE.txt), the package's own file), Copyright © 2017 IBM Corp. with Reserved Font Name "Plex" |

[`apps/docs/fonts/ibm-plex-sans.json`](apps/docs/fonts/ibm-plex-sans.json) records the version, the tarball's integrity, the package's `gitHead` and the SHA-256 of every file, and [`SOURCE.md`](apps/docs/public/fonts/ibm-plex-sans/SOURCE.md) repeats them; a docs test checks the files against both. Version 2.0.0 was six days old on 2026-11-24, short of the repository's one-week rule, so the pin is 1.1.0.

The licence reserves the name "Plex", and the OFL's third condition bars a Modified Version from using a Reserved Font Name without the copyright holder's written permission. The OFL's FAQ says a change of format is modification unless a WOFF conversion leaves the data unchanged (entry 2.2.1), that removing parts of a font for a webfont, including unused glyphs, is modification that would not normally allow the name (2.6), and that a modified version must take new internal names (3.1). The docs therefore subset nothing: IBM builds the Latin1 split files and publishes them in the package, so each file is the Original Version "as distributed by the Copyright Holder", and the docs serve it under its own name, "IBM Plex Sans". The files' name tables also say "IBM Plex® is a trademark of IBM Corp, registered in many jurisdictions worldwide.", which they keep. Nothing in the docs implies that IBM made or endorses them.

This is our reading of the licence and the FAQ, not legal advice. If the owner wants a subset of our own, the files must be renamed first, as the book renamed Google Sans Code to "Manual Code". The page's CSS also defines a stand-in face, "IBM Plex Sans Fallback", that points at the reader's own Arial and uses no Plex data.

## The playground editor bundles 19 npm packages and ships them to readers, under MIT and Apache-2.0

The book's playground editor (`apps/manual/src/playground/editor/`) bundles the npm packages below into the scripts and workers that a reader's browser downloads when they open the playground. Each version is the one the lockfile pins. The licences allow redistribution when the copyright and licence notices stay with the code. The built worker bundles keep TypeScript's and Comlink's licence headers, and each package's licence text sits in its published package.

| Licence | Packages |
| --- | --- |
| MIT | `@codemirror/view` 6.43.15, `@codemirror/state` 6.7.6, `@codemirror/language` 6.13.1, `@codemirror/commands` 6.11.1, `@codemirror/autocomplete` 6.20.4, `@codemirror/lint` 6.9.8, `@codemirror/lang-javascript` 6.2.5, `@lezer/highlight` 1.2.5, `@laudebugs/codemirror-ts` 0.13.1, `@lezer/javascript` 1.5.7, `@lezer/common` 1.5.7, `@lezer/lr` 1.4.13, `style-mod` 4.1.5, `w3c-keyname` 2.2.8, `crelt` 1.0.7, `esbuild-wasm` 0.28.2, `prettier` 3.10.1 |
| Apache-2.0 | `typescript` 6.0.3 (installed as `typescript-api`), `comlink` 4.4.2 |

TypeScript 6.0.3 runs in the editor's worker because TypeScript 7 has no JavaScript API. `esbuild-wasm` ships as a `.wasm` file that the book serves from its own site, and Prettier loads on the first press of Format.

## The tool-calling spike keeps four models' chat templates and chat configs, unchanged, under Apache-2.0

The spike's native bridge is tested against the files that define four models' prompts, so [`apps/manual/spikes/tool-calling/native-formats/upstream/`](apps/manual/spikes/tool-calling/native-formats/upstream/) keeps byte-for-byte copies of those files, downloaded on 2026-11-29. [`pins.json`](apps/manual/spikes/tool-calling/native-formats/pins.json) beside the folder records each file's repository, commit and SHA-256, and the test fails when a copy differs from its hash. Biome skips the folder, so formatting never changes a byte. Every row is Apache-2.0: each original model's card states it, and an mlc-ai build whose own card names no licence is a conversion of that Apache-2.0 model. The licence text is [LICENSE-APACHE](LICENSE-APACHE). The model repositories ship no NOTICE file at these commits.

| File here | Upstream repository and file | Commit | Licence |
|---|---|---|---|
| `qwen3.5-2b.chat_template.jinja` | [Qwen/Qwen3.5-2B](https://huggingface.co/Qwen/Qwen3.5-2B) `chat_template.jinja` | `15852e8c1636` | Apache-2.0 |
| `qwen3.5-2b.mlc-chat-config.json` | [mlc-ai/Qwen3.5-2B-q4f16_1-MLC](https://huggingface.co/mlc-ai/Qwen3.5-2B-q4f16_1-MLC) `mlc-chat-config.json` | `dd74e9c8a20c` | Apache-2.0, as a conversion of Qwen/Qwen3.5-2B; the build's card names no licence of its own |
| `minicpm5-2b.chat_template.jinja` | [openbmb/MiniCPM5-2B](https://huggingface.co/openbmb/MiniCPM5-2B) `chat_template.jinja` | `42433e90dad9` | Apache-2.0 |
| `minicpm5-2b.mlc-chat-config.json` | [mlc-ai/MiniCPM5-2B-q4f16_1-MLC](https://huggingface.co/mlc-ai/MiniCPM5-2B-q4f16_1-MLC) `mlc-chat-config.json` | `dde85332796a` | Apache-2.0, as the build's card states |
| `smollm3-3b.chat_template.jinja` | [HuggingFaceTB/SmolLM3-3B](https://huggingface.co/HuggingFaceTB/SmolLM3-3B) `chat_template.jinja` | `a07cc9a04f16` | Apache-2.0 |
| `smollm3-3b.mlc-chat-config.json` | [mlc-ai/SmolLM3-3B-q4f16_1-MLC](https://huggingface.co/mlc-ai/SmolLM3-3B-q4f16_1-MLC) `mlc-chat-config.json` | `f7d3b5969099` | Apache-2.0, as the build's card states |
| `qwen3-0.6b.tokenizer_config.json` | [Qwen/Qwen3-0.6B](https://huggingface.co/Qwen/Qwen3-0.6B) `tokenizer_config.json`, whose `chat_template` is the template | `c1899de289a0` | Apache-2.0 |
| `qwen3-0.6b.mlc-chat-config.json` | [mlc-ai/Qwen3-0.6B-q4f16_1-MLC](https://huggingface.co/mlc-ai/Qwen3-0.6B-q4f16_1-MLC) `mlc-chat-config.json` | `8c14ce481d4c` | Apache-2.0, as a conversion of Qwen/Qwen3-0.6B; the build's card names no licence of its own |

The builds' tokenizers are not committed. `pnpm --filter @buildanagent/manual native-tokens` downloads them at the pinned commits into a cache outside the repository.

## Quotations elsewhere are short, attributed excerpts

Two kinds of third-party text appear outside the mirrors, both as short quotations with attribution. First, the practitioner research in [`docs/research/practitioners/`](docs/research/practitioners/) quotes Hacker News comments, each credited to its author with a link to the comment. The raw comment corpus stays in a gitignored folder, so the repo does not distribute it ([corpus.md](docs/research/practitioners/corpus.md)). Second, [`twelve-factor-agents.md`](docs/research/external-designs/twelve-factor-agents.md) quotes HumanLayer's "12-factor agents" essay, whose prose is licensed CC BY-SA 4.0; because of that share-alike term, the repo quotes the essay briefly and does not mirror it. These quotations remain the work of their authors.

## The Claude Agent SDK docs are not distributed

Anthropic's Claude Agent SDK docs are not openly licensed, so this repository leaves them out. Their mirror path, `docs/reference/claude-agent-sdk/source/`, is gitignored, and anyone who needs a local copy regenerates it with `pnpm run fetch-docs` in `verify/claude-agent-sdk/` ([reference README](docs/reference/claude-agent-sdk/README.md#regenerate-the-mirror-and-re-verify)).

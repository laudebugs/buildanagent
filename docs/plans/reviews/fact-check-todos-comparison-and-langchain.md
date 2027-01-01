# Fact-check: the todos for the feature table's source and for LangChain

This log checks the claims in todos `C7`, `S11` and `S12` and in the plan sections that name them. Everything was read or run on 2026-12-31, at `main` commit `28593777`.

**Totals:** 15 claims: 15 ✅, 0 ✏️, 0 ⚠️.

| # | Claim | Verdict | Source and reason |
| --- | --- | --- | --- |
| C7-1 | The generator's output differs from the published table in one sentence and four rows, and in nothing else | ✅ | `python3 scripts/comparison/build-feature-table.py` in a copy of `main`, compared line by line. The output has one row, "Memory", where the published table has two |
| C7-2 | #56 split the "Memory" row and changed the sentence, #67 added the other two rows, and neither touched the source | ✅ | `git show` of `e5665268` and `3c438b0b`, both of 2026-11-19 |
| C7-3 | No package script and no workflow runs the generator | ✅ | A search for `build-feature-table` in `package.json`, `.github/` and `scripts/` finds none |
| C7-4 | The four rows hold 17 links to research reports and 5 to sections of a fact-check, which no token can write | ✅ | The links counted in `docs/comparison/feature-table.md`; the token pattern in `build-feature-table.py` |
| C7-5 | With the sentence and the four rows pasted into the source, the generator writes the published table byte for byte | ✅ | Run in the copy, then `cmp` |
| C7-6 | #592 and #595 changed these rows in the published table only | ✅ | `git show` of `1d2cd120` and `5fc06803`: both change the voice and A2A rows, which the source lacks |
| S11-1 | `langchain-ai/docs` has no tags, and its `main` was 1,031 commits ahead of `9d9747d` | ✅ | GitHub's API: the tags list is empty; the compare of `9d9747d` with `main` at `817a607` |
| S11-2 | All 44 pages still exist under the same paths | ✅ | The pages in `source/_manifest.json` against GitHub's file tree at `817a607` |
| S11-3 | Five of the manual's sources link to the old commit | ✅ | `9d9747d` in `apps/manual/src/data/sources.json` |
| S11-4 | At `817a607`, LangChain had changed 31 of our 44 pages and 76 of the 97 snippets they import, and removed none | ✅ | The Git hash of each file under `docs/reference/langchain/source/` against GitHub's file tree at `817a607`. The same comparison with the tree at `9d9747d` finds no change |
| S12-1 | Sonnet 5.6's profile lists native structured output from `@langchain/anthropic` 1.6.11 on, and not in 1.6.10 | ✅ | `dist/profiles.js` in the npm tarballs of 1.6.10, 1.6.11 and 1.6.12. 1.6.10 has no profile of that model |
| S12-2 | 1.6.11 came out on 2026-12-22, so the scheduled run of 2027-01-04 is the first that can bring it | ✅ | npm registry: 2026-12-22 15:31 UTC. The job takes releases at least seven days old and runs on Mondays (CI plan §3c). A run started by hand could bring it earlier |
| S12-3 | The update job opens the pull request even when `verify` fails | ✅ | `.github/workflows/sdk-updates.yml`: the verify step has `continue-on-error`, and the summary reports its outcome |
| S12-4 | Only example 13 names a Claude model | ✅ | A search for `claude-` in `verify/langchain/examples/` |
| S12-5 | If example 13's entry stays failed in `run-examples.json` while the example passes, CI's drift check fails | ✅ | `scripts/ci/results-drift.mjs` compares each example's verdict, and `results-worse.mjs` counts any change in that file as worse. The harness's README says to restore the file, except for a new example's entry |

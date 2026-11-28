# Fact-check: Fast and slow calls: effort, decision models, cascades and when a router pays

The claims log for [`fast-and-slow-calls.md`](../src/content/chapters/fast-and-slow-calls.md), checked section by section as each was drafted (BK21). Each row names the claim, the section it sits in, the verdict and the primary source. Every claim is re-read at its own source, not taken from the [research report](../../../docs/research/model-routing/system-1-system-2-and-model-routing.md) that proposed it. Pages were read on 2026-11-28, and papers were read as PDFs from arXiv, cited by section, table or figure. Claims about our own packages are checked against `packages/sdk`, `packages/gateway` and their examples at the commit this branch started from.

## The research question, answered before drafting

**Question.** How should an agent choose between fast and slow calls, and when does a model router pay for itself?

**Answer, from the report only.** An agent should make a fast call by default, spend slow calls on plans and on the step whose error it cannot undo, and escalate on a signal that code can observe, such as a failing test or a rule the answer breaks, not on a cheap model's own confidence. Before it changes the model, it should lower the effort, because a model switch rebuilds the prompt cache while a per-message effort change need not. A decision model, a fast call that returns typed probabilities, can answer questions with a fixed answer set, but arithmetic and consent stay in code, and its probability must be calibrated on the builder's own data. A model router pays only when it beats a fixed tier on the builder's own traffic with the cache priced in: the published routers beat random baselines and rarely a fixed mid-tier model, and the strongest agent result, a cascade checked by tests, came within 1.5 points of savings of a router that knew each task's difficulty. So: pick a fixed tier first, then measure what a router adds.

**Limits the report states.** Every decision-model figure is the vendor's own, no paper tests Anthropic's cache-write premiums on live traffic, and none compares routing with lowering effort. The papers measure math, one text simulator and one web benchmark.


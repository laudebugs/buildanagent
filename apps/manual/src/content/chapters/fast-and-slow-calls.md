---
title: "Fast and slow calls: effort, decision models, cascades and when a router pays"
summary: An agent can answer with a call that emits no reasoning or with one that reasons first, and the choice costs money, time and cache. This chapter defines fast calls, slow calls and decision models by what they emit, then shows when to lower effort, when to escalate on a check that code runs, and when a model router pays for itself.
opening: scenario
sources: [typesafe-system-one, anthropic-haiku-5-5, anthropic-effort, talker-reasoner, swiftsage, yu-distilling-system-2, qwen3-report, adaptthink]
glossary: [fast-call, slow-call, decision-model, model-router, cascade]
switchTo: []
---

Suppose a support agent receives "Refund order A1042, it arrived broken." Before it acts, it checks one fact: does that order id belong to the customer who wrote? The agent sends the check to its reasoning model, which writes out its thinking and then answers "yes". A person could have answered in a second. The agent waited for every one of those thinking tokens, paid for them, and will do the same on the next message.

When should a call be fast, when slow, and when should anything choose between the two? We answer in five rules, one per section. Name a call by what it emits. Lower the effort before you change the model. Ask a decision model only questions with a fixed set of answers. Escalate on a check that code can run. Buy a model router only against a fixed baseline it must beat. The evidence behind the rules comes in two kinds, papers that measure math, one text simulator and one web benchmark, and vendors that measure their own workloads, and each claim below says which kind stands behind it.

## A call is fast or slow by what it emits, and a decision model is a fast call with typed answers

The papers that borrow "System 1" and "System 2" for models use the pair in four incompatible ways, so the label cannot tell a builder which call to make. [[paper:talker-reasoner]] defines the two by role: a conversational Talker, run on Gemini 1.5 Flash, and a Reasoner that plans and calls tools. [[paper:swiftsage]] defines them by model, a 770-million-parameter flan-t5-large fine-tuned by imitation against prompted GPT-4. [[paper:yu-distilling-system-2]] define them by tokens: System 1 applies the model "to directly produce a response given an input, without generation of intermediate tokens", and System 2 is "any approach which generates intermediate tokens". Two more papers put both modes inside one model. In [[paper:qwen3-report]] the caller picks with a `/think`{checked=row-6} or `/no_think`{checked=row-6} flag, and in [[paper:adaptthink]] the model picks by whether its first token is `</think>`{checked=row-7}.

Vendors add a fifth use. TypeSafe calls a model "System One" when it "evaluates a state and returns typed answers and probabilities", and says such models "do not write replies, produce code, or generate explanations of their reasoning" [@typesafe-system-one]. The metaphor is loose even where it began: the authors of [[paper:talker-reasoner]] note that "most cognitive processes are a mix of both kinds of reasoning". A model's name no longer settles the matter either, because hosted models reason adaptively. Claude Haiku 5.5 is the fastest model in Anthropic's lineup, yet it supports adaptive thinking and defaults to `medium`{checked=row-10} effort [@anthropic-haiku-5-5].

We therefore define three terms by what a call emits and two more for how calls combine, and use each for one concept in the rest of the chapter.

:::table[Three terms for what a call emits, and two for how calls combine]{#terms}
| Term | Meaning in this chapter |
| --- | --- |
| Fast call | A model call that emits no reasoning tokens before its answer, because the model never reasons, its thinking is off or its effort is low enough that it skips thinking |
| Slow call | A model call that emits reasoning tokens before its answer |
| Decision model | A fast call whose answer is a typed value with a probability for each allowed option, and no generated text |
| Cascade | A fast call whose answer a check that code runs may reject, which sends the task to a slow call |
| Model router | A component that picks the model, or the effort, for each call from the request itself |
:::

A call that emits nothing before its answer is a fast call, whichever model made it. That follows the token test of [[paper:yu-distilling-system-2]], adds the vendors' typed output, and lets one model sit on both paths. Haiku 5.5 shows how. At `high`{checked=row-11} effort or below, a request that sends `thinking: {"type": "disabled"}`{checked=row-11} makes every call fast. With thinking left on, the same model at `medium`{checked=row-10} effort decides for itself, and its call is slow whenever it thinks [@anthropic-effort]. [[ch:choosing-the-shape]] uses "router" for code or a classifier that sends an input to a specialist. This chapter says model router for the component above, so the two meanings stay apart, and cascade for a check followed by an escalation.

The next section starts from this split. Before you ask whether a smaller model could take the call, ask whether the same model at lower effort already can.

## Exercises

1. Placeholder, replaced when the chapter is complete.

---
title: "Fast and slow calls: effort, decision models, cascades and when a router pays"
summary: An agent can answer with a call that emits no reasoning or with one that reasons first, and the choice costs money, time and cache. This chapter defines fast calls, slow calls and decision models by what they emit, then shows when to lower effort, when to escalate on a check that code runs, and when a model router pays for itself.
opening: scenario
sources: [typesafe-system-one, anthropic-haiku-5-5, anthropic-effort, talker-reasoner, swiftsage, yu-distilling-system-2, qwen3-report, adaptthink, anthropic-choosing-a-model, anthropic-cost-and-intelligence, chen-overthinking, cuadron-overthinking, openai-prompt-caching, openrouter-auto-router, anthropic-effort-per-message, buildanagent-gateway-readme-current, typesafe-models, cloudflare-clef, openai-decisions-api, typesafe-primitives, microsoft-decision-1, typesafe-model-jaggedness, typesafe-probability-routing, halimeh-nudge, typesafe-sde-cascade, zhou-timeout-cascades, routerbench, cogniweb, routellm, kumar-router-evaluation, switchcraft, twinrouterbench, cloudflare-auto-router, anthropic-prompt-caching]
glossary: [fast-call, slow-call, decision-model, model-router, cascade]
switchTo: []
---

Suppose a support agent receives "Refund order A1042, it arrived broken." Before it acts, it checks one fact: does that order id belong to the customer who wrote? The agent sends the check to its reasoning model, which writes out its thinking and then answers "yes". A person could have answered in a second. The agent waited for every one of those thinking tokens, paid for them, and will do the same on the next message.

When should a call be fast, when slow, and when should anything choose between the two? We answer in five rules, one per section. Name a call by what it emits. Lower the effort before you change the model. Ask a decision model only questions with a fixed set of answers. Escalate on a check that code can run. Buy a model router only against a fixed baseline it must beat. The evidence behind the rules comes in two kinds: papers that measure math sets, chat and quiz benchmarks, coding and function-calling benchmarks, one text simulator, one web benchmark and one shopping simulation, and vendors that measure their own workloads. Each claim below says which kind stands behind it.

## A call is fast or slow by what it emits, and a decision model is a fast call with typed answers

The papers that borrow "System 1" and "System 2" for models use the pair in four incompatible ways, so the label cannot tell a builder which call to make. [[paper:talker-reasoner]] defines the two by role: a conversational Talker, run on Gemini 1.5 Flash, and a Reasoner that plans and calls tools. [[paper:swiftsage]] defines them by model, a 770-million-parameter flan-t5-large fine-tuned by imitation against prompted GPT-4. [[paper:yu-distilling-system-2]] define them by tokens: System 1 applies the model "to directly produce a response given an input, without generation of intermediate tokens", and System 2 is "any approach which generates intermediate tokens". The fourth way puts both modes inside one model, and two papers do it. In [[paper:qwen3-report]] the caller picks with a `/think`{checked=row-6} or `/no_think`{checked=row-6} flag, and in [[paper:adaptthink]] the model picks by whether its first token is `</think>`{checked=row-7}.

Vendors add a fifth use. TypeSafe calls a model "System One" when it "evaluates a state and returns typed answers and probabilities", and says such models "do not write replies, produce code, or generate explanations of their reasoning" [@typesafe-system-one]. The metaphor is loose even where it began: the authors of [[paper:talker-reasoner]] note that "most cognitive processes are a mix of both kinds of reasoning". A model's name no longer settles the matter either, because hosted models reason adaptively. As of November 2026, Claude Haiku 5.5 is the fastest model in Anthropic's lineup, yet it supports adaptive thinking and defaults to `medium`{checked=row-10} effort [@anthropic-haiku-5-5].

We therefore define three terms by what a call emits and two more for how calls combine, and use each for one concept in the rest of the chapter.

:::table[Three terms for what a call emits, and two for how calls combine]{#terms}
| Term | Meaning in this chapter |
| --- | --- |
| Fast call | A model call that emits no reasoning tokens before its answer, because the model never reasons, its thinking is off, or its effort is low enough that it skips thinking |
| Slow call | A model call that emits reasoning tokens before its answer |
| Decision model | A fast call whose answer is a typed value with a probability for each allowed option, and no generated text |
| Cascade | A fast call whose answer is checked by code; a rejected answer sends the task to a slow call |
| Model router | A component that picks the model, or the effort, for each call from the request itself |
:::

A call that emits no reasoning before its answer is a fast call, whichever model made it. The definition follows the token test of [[paper:yu-distilling-system-2]], adds the vendors' typed output, and lets one model sit on both paths. Haiku 5.5 shows how. At `high`{checked=row-11} effort or below, a request that sends `thinking: {"type": "disabled"}`{checked=row-11} makes every call fast. With thinking left on, the same model at `medium`{checked=row-10} effort decides for itself, and its call is slow whenever it thinks [@anthropic-effort]. [[ch:choosing-the-shape]] uses "router" for code or a classifier that sends an input to a specialist. This chapter says model router for the component above, so the two meanings stay apart, and cascade for a check followed by an escalation.

Before you ask whether a smaller model could take a call, ask whether the same model at lower effort already can.

## Lower the effort before you change the model, and change it without losing the cache

Lowering the effort on the model you have is the cheapest change to try, and Anthropic's guide to choosing a model says so: "Tuning effort is often a better lever than switching models" [@anthropic-choosing-a-model]. Anthropic's cost guide offers two cases, and [[ch:talking-to-a-model]] covers the first. As of November 2026, on a subset of SWE-bench Pro, each of Opus 5.5's token prices is twice Sonnet 5.5's. Yet Opus at `low`{checked=row-16} solved about the same share of tasks as Sonnet at its default, inside run-to-run noise, for about 7% more per solved task. The second case comes out the other way. Haiku 5.5 subagents added to Opus 5.5 at `medium`{checked=row-17} cut cost per attempt by 32% and the pass rate by about 4 points, which Anthropic calls "an alternative to lowering effort, not better". Anthropic labels both results internal and directional [@anthropic-cost-and-intelligence], so read them as a pattern to test and not as a rule.

Anthropic's first case ranks candidates by cost per solved task, and you can reproduce that method on your own results. A task's price comes from the catalog, and cost per solved task divides the total price of all tasks by the number solved. A model that costs less per task but fails more often can cost more per solved task. [[lst:rank-candidates]] ranks four candidates on forty tasks, and [[lst:tie-within-noise]] explains why it leaves two of them tied.

::listing[Rank four candidates by what each solved task costs]{#rank-candidates file="packages/sdk/examples/16-cost-per-solved-task.ts" region="rank"}

:::listing[Two candidates within two standard errors share a rank]{#tie-within-noise file="packages/sdk/examples/16-cost-per-solved-task.ts" region="noise"}
::note[The sample variance divides by one less than the number of tasks, so a small sample does not look surer than it is.]{#sample-variance}
:::

The example's pass and fail marks are invented, and it measures no model. It still shows two traps. Sonnet costs less per task than Opus at `low`{checked=row-16}, and more per solved task. And Haiku ranks first at $0.0018 per solved task though it solves only 18 of 40, because its catalog price is so low. Set a pass-rate floor before you rank by cost.

Raise effort only where your evals show a gain, because extra reasoning often buys nothing on easy inputs.

[[paper:chen-overthinking]] report that o1-like models used 1,953% more tokens than conventional ones to answer "what is the answer of 2 plus 3?", and that the first solution was already correct in more than 92% of cases. The pilot study in [[paper:adaptthink]] found its non-thinking mode comparable to thinking on MATH levels 1 to 3. 

In an agent loop, [[paper:cuadron-overthinking]] scored 4,018 SWE-bench Verified trajectories and found that more overthinking, meaning internal simulation in place of acting, tracked lower resolution (R² 0.892 for reasoning models). Yet o1 at high effort resolved 29.1% of issues against 21.0% at low effort, for $1,400 against $400. More effort helped on average at 3.5 times the cost, so the question is which steps earn it. Anthropic's advice agrees: "Use `xhigh`{checked=row-26} or `max`{checked=row-26} only where your evals show a quality gain" [@anthropic-effort]. All three studies measured math or one coding benchmark on earlier models, so they show how reasoning behaves and not what your agent should do.

When your evals do call for a different effort partway through a conversation, the way you change it decides whether you keep the cache. Anthropic says that changing the top-level effort between requests "can invalidate all or part of the prompt cache". Its per-message effort, in beta as of November 2026, avoids that: you add a `role: "system"`{checked=row-19} message with empty content and the new level in `output_config.effort`{checked=row-19}, leave the top-level value alone, and "the cached prefix still matches" [@anthropic-effort]. OpenAI offers the same on supported GPT-6 and later models, through a `configuration_update`{checked=row-20} input item that changes `reasoning.effort`{checked=row-20} while "preserving the earlier cached prefix" [@openai-prompt-caching]. A model change differs. OpenRouter says that switching models "costs extra while the new model rebuilds the prompt cache", so its router favours a change in reasoning effort when that is enough [@openrouter-auto-router].

Four limits narrow the mechanism, and each one decides whether you can use it today.

- Per-message effort is a beta with its own header, and its page lists only some models, among them Opus 5.5, Sonnet 5.5 and Haiku 5.5. It is not available on Managed Agents [@anthropic-effort-per-message].
- Two settings reject a change with a 400 error: Sonnet 5.5 with `between_tools`{checked=row-29} thinking, and Haiku 5.5 with thinking `disabled`{checked=row-29}. On Haiku 5.5, a fast-call path built on disabled thinking therefore cannot change effort mid-conversation.
- Moving or removing the effort message later invalidates the thinking blocks on models with preserved thinking, so put it after everything already sent and keep it there.
- Our gateway cannot send either mechanism. It has no typed `effort`{checked=row-104} option. A raw top-level effort does reach either provider through `extraBody`{checked=row-104}, as `output_config`{checked=row-104} on Anthropic and `reasoning_effort`{checked=row-104} on OpenAI chat, but that is the top-level value, which does not keep the cache. No `extraBody`{checked=row-104} can change the `messages`{checked=row-104} that a per-message effort needs [@buildanagent-gateway-readme-current]. A typed `effort`{checked=row-32} option is an open design question in our SDK plan, not something this chapter assumes.

Until your stack can send a cache-preserving change, pick one effort for each role when the session starts, and change it only at a boundary, as you would a model. A per-message change, where your provider has one, may then happen mid-session, and your log should record it as it records a model change.

## Ask a decision model fixed-set questions, keep arithmetic and consent in code, and measure calibration on your own data

Three vendors sell a decision model through one wire shape, which is why we treat them as one idea. You send a state and typed questions, and you receive a probability for every allowed answer. As of November 2026, the three differ in details but not in shape.

:::table[Three vendors, one wire shape: a state and typed questions in, a probability for each allowed answer out]{#decision-wire-shapes}
| Vendor and model | Question types | Questions per request | Input price per million tokens |
| --- | --- | --- | --- |
| TypeSafe Jev 1.14 | `choice`{checked=row-35}, `score`{checked=row-35}, `noul`{checked=row-35} and `box`{checked=row-35} | No fixed number, within 64,000 tokens | $0.042, output free |
| Cloudflare Clef | `noul`{checked=row-36}, `choice`{checked=row-36} and `score`{checked=row-36} | 1 to 64 | $0.24, output free |
| OpenAI Decisions API on `gpt-6-luna` | `predicate`{checked=row-37}, `choice`{checked=row-37} and `score`{checked=row-37} | 1 to 400 | $0.10 uncached, output free |
:::

Every price in [[tbl:decision-wire-shapes]] and every speed or accuracy figure the vendors publish is the vendor's own, and we found no independent test of any decision model's calibration. The sources are TypeSafe's, Cloudflare's and OpenAI's own pages [@typesafe-models; @cloudflare-clef; @openai-decisions-api].

Ask a decision model a question only when its answers form a fixed set and a person could give one in a second. TypeSafe's guidance is to "ask for one snap judgment per question". "Does this message convey urgency?" fits, while "Analyze this message and determine the best course of action" needs slow reasoning, so you split it into smaller questions or give it to a slow call [@typesafe-primitives]. Questions in one request are independent: one answer does not become context for another, so a question that depends on an earlier answer needs a second request from your code.

Act on the probability of the option your code will take, and set the threshold from labelled data. A probability from a decision model is calibrated across groups of predictions, and TypeSafe warns that this "does not guarantee that an individual answer is correct" [@typesafe-system-one]. Microsoft advises, for its Decision-1 preview, that where confidence sets a threshold you "validate their calibration on your own data" [@microsoft-decision-1], and OpenAI's guide says: "Use labeled examples from your application to set thresholds for routing, filtering, or review" [@openai-decisions-api]. All three statements are vendor guidance. None comes with an independent test.

Keep anything code can compute in code. TypeSafe's page on its model's weak spots puts "Keep the arithmetic in code" in its table of failures, and says of extraction and arithmetic: "Extraction is a judgment, so give it to the model. Arithmetic is not, so keep it in code" [@typesafe-model-jaggedness]. The same page says Jev "is not trained to generate text", so a decision model cannot also write the reply. [[lst:decision-gate]] applies both rules to a refund. It gates three tool calls with a threshold for each level of risk, and it asks the model for a month and a day, then compares the date with today's in code.

:::listing[A gate over a decision model: one bar per level of risk, and the date compared in code]{#decision-gate file="packages/sdk/examples/15-decision-gate.ts" region="gate"}
::note[Each tool has its own bar. A lookup acts above 0.67 and a refund above 0.93, and at or below its bar a call asks a person. A transfer's bar is infinite, so it always asks.]{#bars}
:::

The model supplies two answers that a person would give at a glance, the month and the day, and each comes only when its probability is above 0.9. Your code turns them into a number of days and compares it with the 30-day return window, so a refund the model is sure the customer wants is still denied when the purchase is 39 days old. The day question needs the month first, so the code sends two requests, and the example's checks prove that a question naming an earlier answer throws. The decision model here is a table that imitates the request shape in [[tbl:decision-wire-shapes]]. It measures nothing, and every probability in it is one the example chose.

A decision model is not a security boundary, and a probability states intent, not consent. TypeSafe says that "text that argues for its own classification" can move the answer [@typesafe-model-jaggedness]. Its banking example gave the hesitant "Um, the transfer thing... yeah, go ahead I guess" a 0.99 for `approve_transfer`{checked=row-50}, and the docs add that this shows which action the user wants, not that they checked the details [@typesafe-probability-routing]. That is why the gate in [[lst:decision-gate]] always asks about a transfer, whatever the probability.

A slow call changes the weakness and does not remove it. In [[paper:halimeh-nudge]], six models from three providers made 21,600 simulated shopping decisions, with reasoning either disabled or at high effort. High effort roughly halved the odds of choosing a preselected default (an estimated 92% of choices fell to 86%) and raised the odds of choosing the option labelled as socially endorsed by 1.71 (96% rose to 98%). Reasoning moved the route a nudge takes and did not close it. Use a decision model to answer questions for your code, and never to make a decision that your code must make itself. Approvals, sandboxes and credentials stay with the chapters that cover them, [[ch:approvals-guardrails-and-injection]] and [[ch:permissions-sandboxes-and-credentials]].

## A cascade escalates on a check that code can run, and a weak check costs more than it saves

Escalate on a signal your code observes, and do not trust the cheap model's own confidence. Spend the slow call on a plan, and on the step whose error you cannot undo. [[paper:swiftsage]] hands control to GPT-4 when its next action is critical, such as giving the final answer, and on three other signals that its code can observe: five steps in a row with no reward, an action that is invalid, and an observation that shows an exception. On ScienceWorld it scored 84.68 against 45.34 for its best GPT-4 baseline, and it used 757 tokens per action against 1,855 to 2,983 for those baselines. 

The same split fails when the fast side decides alone. In [[paper:talker-reasoner]], a "snap judgement" Talker answered a request for a multi-step plan before its Reasoner had finished, and answered wrongly. Both results come from one simulator or one coaching case, and both switch rules are hand-written.

A cascade builds that rule into a loop. The fast call answers, a check that code runs accepts or rejects the answer, and only a rejection reaches a slow call. TypeSafe's cookbook measured the pattern on 1,000 calendar-scheduling tasks from NATURAL PLAN. It sent each task to `gpt-6-luna` and checked each answer with six Jev questions, one per scheduling rule. It escalated to `gpt-6.1-sol` at high effort when the schema failed or any rule's probability of being broken passed a threshold. Luna alone was right on 92.6% of tasks at $0.16 per 1,000 tasks, and Sol alone on 98.1% at $1.89. The threshold set both cost and accuracy: 0.29 escalated 13.3% of tasks and reached 96.5% for $0.49, and 0.18 escalated 53.6% and matched Sol's 98.1% for $1.31 [@typesafe-sde-cascade]. TypeSafe ran this itself, so the numbers are a vendor claim.

A paper on coding agents found the same shape with tests as the check. [[paper:zhou-timeout-cascades]] ran GLM-4.7-Flash first and restarted on GLM-4.7 after a timeout, an empty patch, a syntax error or failing tests. On SWE-bench Verified, that cut GPU-hours by 33.5% on easy tasks and by 16.4% across all tasks, close to the 17.9% of a router given each task's true difficulty. The authors simulated the hybrid runs from single-model traces, on one model pair and one benchmark.

What the check can catch decides what the cascade costs, and [[lst:cascade-checks]] and [[lst:cascade-run]] show it on ten scripted scheduling tasks. A schema-only check accepts any answer that parses, so a wrong time that parses passes. A check with a rule also tests that the hour is inside working hours and free.

:::listing[Two checks: one tests the schema, the other adds the rule]{#cascade-checks file="packages/sdk/examples/14-cascade-with-check.ts" region="checks"}
:::

:::listing[A failed check re-asks on the slow model, with the original task alone]{#cascade-run file="packages/sdk/examples/14-cascade-with-check.ts" region="cascade"}
::note[The cap leaves room for exactly two steps: the fast answer and one slow answer. A slow answer ends the run, right or wrong.]{#cap}
::note[The slow call gets a fresh prompt of the original task only, so a real escalation pays for that prompt in full and its cache starts empty.]{#escalate}
:::

With the schema-only check, two of the ten tasks escalate, the one wrong answer that parses is accepted, and the run costs $0.015 for 9 right of 10. With the rule added, three escalate, all ten are right, and the run costs $0.021. A slow call on every task costs $0.06. The scripted counts imitate TypeSafe's finding that 72 of Luna's 74 wrong answers passed its schema check, and they measure no real model. The cookbook adds the condition on cost: "the verifier has to cost far less than the reasoning rung, or the cascade saves nothing". In its run, Jev's six checks cost $0.04 per 1,000 tasks [@typesafe-sde-cascade].

A cascade fails in three ways. The check can err, as in [[paper:routerbench]], whose authors say a cascade with a faulty judge "may deteriorate rapidly, particularly when the error rate exceeds 0.2". Most tasks can be hard: the authors of [[paper:zhou-timeout-cascades]] warn that a workload dominated by hard tasks "would approach a large-model-only system with extra overhead", and in their data 91% of SWE-bench Verified tasks were easy or medium. And the restart can discard context, since their cascade restarts the large model "from the original task state". A live system pays for that restart in cache, which [[ch:the-model-gateway]] priced.

A slow planner with a fast executor saves tokens when the plan holds, and loses when the executor needs the planner mid-step. In [[paper:swiftsage]], one call to the slow model returns a buffer of about five actions, so one expensive call funds several cheap steps. [[lst:plan-buffer]] reproduces that on scripted models. A ten-step task takes two slow calls where a slow call at every step takes ten, and three rules in code hand control back: the buffer is empty, the last action was invalid, or three steps in a row made no progress.

:::listing[Three rules hand control back to the slow model]{#plan-buffer file="packages/sdk/examples/17-plan-buffer.ts" region="hand-back"}
::note[Three idle steps trip the stuck rule. [[paper:swiftsage]] waits for five; three keeps this run short.]{#stuck}
::note[Returning `{ model: slow }` for one call moves only that call to the slow model. The fast model keeps the next one.]{#hand-back}
:::

A cheap executor can save a great deal, but no rule yet says when it should consult the planner. On WebArena's 812 tasks, [[paper:cogniweb]]'s fine-tuned Phi-3-mini succeeded on 43.96% with 393.89 output tokens, while a gpt-4o agent that always reasoned and reflected reached 46.06% with 1,503.83, nearly four times the length for "this modest 2%" gain. That paper is a preprint under review. Where the executor must consult the planner at the right moment, no rule is settled: the authors of [[paper:talker-reasoner]] list when to probe the Reasoner as future research, and in Anthropic's measurements an executor consulted its advisor on none of 198 GPQA questions. Anthropic also found that delegation to cheaper subagents "came out ahead in only two situations": routine work with a long cost tail, and work larger than one context window [@anthropic-cost-and-intelligence]. So escalate on what your code can observe, and price the check before you trust the saving.

## A router needs a baseline it can beat, a priced cache and a result on your own traffic

The older router papers measure against weak baselines, and the best of them say so. [[paper:routellm]] reports that its best router made 3.66 times fewer GPT-4 calls than a random router at 95% of GPT-4's quality on MT Bench. On MMLU its routers, trained only on Chatbot Arena data, performed "at the level of the random router" until about 1,500 golden-labelled examples were added. [[paper:routerbench]] found that "none of the routing algorithms significantly outperform the baseline Zero router", a fixed mix of models that ignores the query. A 2026 test by [[paper:kumar-router-evaluation]] ran four open-source routers on 290 frozen tasks. Three of them emitted constant or near-constant tiers, and "Always-Mid matches Aurelio exactly on three benchmarks and within 0.003 on the fourth". Their sample size was set by API cost and not by a power calculation, and they scope the finding to their configurations.

Newer agent routers report large savings on narrow, checkable tasks, and the largest numbers come from the weakest evidence. [[paper:switchcraft]] routes each tool call with a calibrated classifier and reached 78.3% accuracy at 59% lower cost than the best single model on six function-calling benchmarks. [[paper:twinrouterbench]] ran a trained per-step router in a live SWE-bench Verified harness: 75 of 100 tasks resolved for $25.66 in API cost, against 74 for $54.73 without routing, while a rule-based router resolved 73 for $172.56, three times the unrouted cost. Those 100 tasks were 18 Astropy and 82 Django instances, "not a random sample", and the benchmark's repository belongs to Commonstack, which also publishes the router it tested. A rule-based router that triples the bill is the case to keep in mind: a router is code you run and measure like any other.

Two production routers pick by request text, and neither publishes an independent test that we found. OpenRouter's Auto Router has "a fast decision model" rate eleven aspects of a request in one call [@openrouter-auto-router]. Cloudflare's Auto Router, in public beta since 30 September 2026, classifies the request into 14 task categories and rates its complexity, ambiguity, stakes and dependence on earlier context from one to five. On Cloudflare's internal 97-task benchmark it succeeded on 86.6% of trials for $2.10, against 96.6% for $5.91 for Opus 5.5 and 84.2% for $2.64 for GPT-6 Sol [@cloudflare-auto-router]. Auto Router's cost is about a third of Opus's for ten points less success, a trade you should make knowingly, and the figures are Cloudflare's own.

Whether a switch pays depends on the cache, and [[lst:price-a-session]] prices it. A ten-turn session adds 2,000 input tokens a turn and gets 200 output tokens back. The example gives each model its own cache, so a model that returns after other models' turns writes only what was added since its last turn. A model that returns after the five-minute lifetime rewrites its whole prefix. The prices come from the gateway's catalog, which matches Anthropic's 1.25 times for a five-minute write and 0.1 times for a read, with Opus 5.5 and Sonnet 5.5 reads at 0.05 times [@anthropic-prompt-caching].

:::listing[Price a session turn by turn, with one cache for each model]{#price-a-session file="packages/gateway/examples/05-switch-or-stay.ts" region="price"}
::note[The prefix grows by 2,000 tokens each turn, and the 200 output tokens stay out of the cached context.]{#growing-prefix}
:::

:::listing[Six schedules and what each costs]{#switch-schedules file="packages/gateway/examples/05-switch-or-stay.ts" region="schedules"}
::note[Alternating gives each model every second turn, so each one writes the turns the other answered.]{#alternate}
::note[Sonnet 5.5 for all ten turns costs $0.0790.]{#total-sonnet}
::note[Haiku 5.5 for all ten turns costs $0.0044.]{#total-haiku}
::note[Haiku for five turns, then Sonnet, costs $0.0680, because Sonnet writes the whole prefix once when it starts.]{#total-haiku-then-sonnet}
::note[Sonnet for five turns, then Haiku, costs $0.0406, because Haiku writes the whole prefix once when it starts.]{#total-sonnet-then-haiku}
::note[Alternating from Sonnet costs $0.0616.]{#total-alternate-sonnet}
::note[Alternating from Haiku costs $0.0671, so the total depends on which model takes turn 1.]{#total-alternate-haiku}
::note[Each session runs 30 seconds between turns, inside the cache lifetime.]{#cached-run}
:::

The example's arithmetic is exact and its assumption is ours. It follows the replay in [[paper:switchcraft]], which assumes "a separate cache for each model per conversation", so the alternating totals hold only if your provider keeps one cache per model. A second run with 360 seconds between turns, longer than the cache lifetime, shows every model rewriting its whole prefix: Sonnet throughout then costs $0.2950 and Haiku $0.0148. The paper replayed multi-turn tool-calling traces with a cache for each model and published cache-read prices. Caching cut per-turn routing's cost by 65%, staying on the current model cost 7.3% more at similar accuracy, and routing only the first turn saved 19% but lost 5.7 points of accuracy. [[paper:twinrouterbench]] bills cache writes on tier switches and after a five-minute expiry, and its trained router still came out 53.1% cheaper. Cloudflare says that switching models "throws the cache away and forces a new model to write the whole context again", and that its router applies a switching penalty that grows with the context [@cloudflare-auto-router].

Pick a fixed tier first, then measure what a router adds, because we found no paper that tests Anthropic's write premiums against live traffic, and none compares routing with simply lowering effort, which is Anthropic's first recommendation. Fix a model and an effort for each role, add a cascade with a code check where tests or rules exist, and run any router against that baseline on your own traffic, with the cache priced and cost per solved task as the measure. Anthropic's own page says to "Recheck at every model release, because releases move both the capability gap and the price ratio" [@anthropic-cost-and-intelligence]. This chapter's figures are as of November 2026, so recheck them at the next release.

## Key points

- A call is fast or slow by what it emits, and the choice costs money, time and cache.
- A decision model is a fast call whose answer is a typed value with a probability for each allowed option.
- Lower the effort before you change the model: Anthropic's guide to choosing a model says tuning effort is often a better lever than switching models.
- Change effort without losing the cache. As of November 2026, Anthropic's per-message effort, in beta, keeps the cached prefix, while changing the top-level effort between requests can invalidate it.
- Ask a decision model questions whose answers form a fixed set.
- Measure a decision model's calibration on your own data.
- Keep arithmetic and consent in code. TypeSafe's page on its model's weak spots says arithmetic is not a judgment; a probability states intent, not consent.
- A cascade escalates on a check that code can run, not on the cheap model's own confidence.
- A verifier has to cost far less than the slow call, or the cascade saves nothing.
- In our view, a model router needs a baseline it can beat, a priced cache and a result on your own traffic.

## Exercises

1. **Take the rule out of the check, and predict who escalates.**

   In `packages/sdk/examples/14-cascade-with-check.ts`, delete `&& !task.busy.includes(slot.start)`{checked=row-96} from `withRule`{checked=row-96}. Change the second `ask`{checked=row-96} call's list to `["invalid"]`{checked=row-96}, because the slow model now has only two answers to give. Right under that call, add `console.log(two)`{checked=row-120}.

   :step[Predict] How many tasks escalate, how many answers are right, and what does the run cost?

   :step[Run] Press Run and compare the logged object with your prediction. Name the first check that Run lists as Failed.

   :step[Answer] Name one kind of wrong answer that the hours test in the edited check of [[lst:cascade-checks]] still catches and the schema check misses. Press Reset file in the card to put the file back.

   Working in a clone instead? Run `tsx examples/14-cascade-with-check.ts` in `packages/sdk`, and restore the file with `git checkout -- examples`.
2. **Raise a bar, and predict which call stops acting.**

   In `packages/sdk/examples/15-decision-gate.ts`, change the refund's entry in `ACT_ABOVE`{checked=row-97} from 0.93 to 0.96.

   :step[Predict] Which of the file's checks fails first? Which refund calls now go to a person that did not before, and which later refund checks still pass for the same reason as before?

   :step[Run] Press Run and compare the failed check with your prediction.

   :step[Answer] What does the higher bar cost you in confirmations, and what does it buy? Press Reset file in the card to put the file back.

   Working in a clone instead? Run `tsx examples/15-decision-gate.ts` in `packages/sdk`, and restore the file with `git checkout -- examples`.
3. **Stretch the gap one second past the cache lifetime.**

   In `packages/gateway/examples/05-switch-or-stay.ts`, change `TURN_GAP_SECONDS`{checked=row-98} from 30 to 301.

   :step[Predict] Using the numbers in this section, what total does the first schedule now show?

   :step[Run] Run `tsx examples/05-switch-or-stay.ts` in `packages/gateway`, and check your figure against the first failed check.

   :step[Answer] Does the switch from Haiku to Sonnet still cost more than staying on Haiku? Restore the file with `git checkout -- examples` when you are done.
4. **Name the baseline a router would have to beat.**

   For one role in your own agent, write down its model, its effort, the check that decides whether its answer stands, and what one solved task costs today.

   Then say what evidence would make you add a model router. Which of this chapter's three measures, a fixed-tier baseline, a priced cache and a result on your own traffic, would you run first, and what result would make you keep the fixed tier?

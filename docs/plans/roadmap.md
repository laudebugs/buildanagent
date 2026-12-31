# Roadmap: from eight verified SDK references to reviewed plans for our own agent stack

- **Status:** Phase complete (2026-11-18); M5–M7 are the next phase. On 2026-11-18 the owner made a personal cloud coding agent M7 and deferred the triage agent ([ADR 0032](../decisions/0032-personal-coding-agent-first.md)), and added a multi-user agent platform as M8 and M9 ([ADR 0037](../decisions/0037-multi-user-agent-platform.md)). **The SDK, the harness and Round E are being built:** on 2026-11-18 the owner said "let's not build anything first". On 2026-11-19 the owner lifted that hold for the SDK and harness ("SDK and harness only") and then for all of Round E ("Lift hold on all of E"). Each todo gets one pull request, merged when CI passes. Round B (M5) is under way, Round N (M6) interleaves with it from B1 and B2, and Round E (M5e) runs beside both ([close-sdk-gaps.md](close-sdk-gaps.md)). Rounds W, F and A stay on hold, and no todo in them starts until the owner says go; each W and F todo carries a hold banner.
- **Date:** 2026-11-18
- **Asked for by:** the project owner (2026-11-18)
- **Plans:** [SDK references](sdk-references.md) · [SDK comparison](sdk-comparison.md) · [agent skills](agent-skills.md) · [build guides](build-guides.md) · [implementation plans](implementation-plans.md) · [CI](ci.md) · [the book](build-book.md) · [security and browser boundary](security-and-browser-boundary.md)
- **Done so far (2026-11-18):** this phase is complete. Milestones M1–M4 and X below: eight [SDK references](../reference/), the [comparison](../comparison/), eight [skills](../../.agents/skills/), the research rounds, the three [build guides](../guides/), and the three reviewed plans ([SDK](build-sdk.md), [harness](build-harness.md), [agent](build-agent.md)). The next phase builds M5, M5e and M6 now; M7 and M8 wait for the owner's go.

## What we are building

buildanagent ends this phase with four things:
1. **A verified reference for each of eight agent SDKs:** the Claude Agent SDK, Pi, the OpenAI Agents SDK, the Vercel AI SDK, LangChain.js, Cloudflare Agents, Google ADK and the GitHub Copilot SDK. Each reference type-checks every doc example and runs the complete ones offline.
2. **A comparison** of those SDKs: one feature table, one deep comparison built on the same support-triage agent in all eight, and a TypeScript gap report.
3. **One agent skill per SDK,** so coding agents working in this repo know how to use each SDK correctly.
4. **Three build guides and three reviewed implementation plans,** for building our own agent SDK, harness and agent. The phase stops when the plans are reviewed; building starts in the next phase.

## Sequence and dependencies

```
 S1 Claude ✅ ─┐
 S2 Pi ✅ ─────┤
 S3a ─► S3b ───┼─► C1 ─► C2 ─► K1 ─► K2 ─┐
 S4a ─► S4b ───┘                          │
 S5a ─► S5b ─► C3 ─► K3 (LangChain, added 2026-11-18, done)
 S6a ─► S6b ─► S7a ─► S7b ─► S8a ─► S8b ─► C5 ─► C4 ─► K4
   (Cloudflare, Google ADK, GitHub Copilot and the TypeScript gap report, added 2026-11-18) ─► before G1b
                                          ├─► G1a ─► G1b ─► P1 ─┐
                                          ├─► G2a ─► G2b ─► P2 ─┼─► P4 (review) ─► stop
                                          └─► G3a ─► G3b ─► P3 ─┘

 H1 ─► H2 ─► H3 (Hacker News practitioner research, added 2026-11-18) ─► before G1b, G2b, G3b

 X1 (CI) can start at any time; it runs after the SDK rounds by the owner's choice.
```

The next phase (from 2026-11-18) interleaves Round B and Round N, adds Round N's portability stage, then runs Round W once the owner says go. Round N branches from B1 and B2 (N1 depends on B1, N2 on N1 and B2):

```
 B1 ─► B2 ─► B3 … B20            (Round B; later N todos also wait on the B todos they import)
 B1 ─► N1 ─┐
 B2 ───────┴─► N2 … N40 ─► N41–N45 ─► N46a/b (Cloudflare) ─► W1 … W8 ─► W9 (AWS), W10 (Vercel), W11
                                   ├─► N47a/b (AWS) ──────────────────────┘
                                   └─► N48a/b (Vercel) ───────────────────┘
```

Round F (the agent platform, added 2026-11-18) starts its engine-free stage once the owner says go, and joins the coding agent's engine at F12:

```
 B1 ─► F1, F3 ─► F2, F4, F13, F14 ─► F7, F8 ─► F9
 E7 ─► F5 ─► F6 (with F3)   (F5's scope moved to Round E on 2026-11-18)
 W3 ─► F10;  N43, N46b, N47b ─► F11
 W4, W5, F6, F10, F11 ─► F12 ─► F15 ─► F16 (M8) ─► F17 (AWS), F18 (our SDK, after B20 and N45) (M9)
```

Round E (close the SDK gaps, added 2026-11-18) builds the safety package on the verified third-party SDKs before our own SDK exists. **Approved by the owner on 2026-11-19, with the hold lifted the same day** ("Lift hold on all of E"; [close-sdk-gaps.md](close-sdk-gaps.md)):

```
 B1 ─► E1 ─┬─► E2 ─┬─► E4a ─► E4b ─┐
           ├─► E3 ─┘               ├─► E7
           ├─► E6 ─────────────────┤
           └─► E5 (after B5) ──────┘
```

Round T (the textbook, added 2026-11-19) needs nothing from Rounds B, N or E to start, because its chapters use the `verify/` examples. The owner approved the [book plan](build-book.md) on 2026-11-19, so T1 can start now, and the owner has already picked the design that T2 builds ([BK12](build-book.md#bk12-the-owner-picked-direction-cs-layout-c4s-page-colours-and-panels-that-follow-the-theme-accepted)). Each chapter later moves to our own packages once the Round B, N and E todos it names have landed ([BK8](build-book.md#bk8-code-from-verify-now-our-own-sdk-as-its-todos-land-accepted)):

```
 T1 ─┬─► T2 ─────────────────────────────────┬─► T9 (deploy)
     └─► T3 ─► T4 ─► T5 ─┬─► T26 ─┐          │
              T2, T3 ─► T6 ─► T8 (with T4) ─► T7
                         ├─► T27  │
                         └─► T28–T34, T40–T47 (examples; T41, T43 and T44 also after U18,
                                  │                T45 after U19, T46 and T47 after U20)
                                  ├─► chapters, each after T26, T6 or T7, and its example todo
 U18 ─► T36   U19 ─► T37 (in T21, after T45)   U20 ─► T38 (in T35, after T46, T47)
 U21 ─► T39 (in T11, after T28)                T45 ─► T48 (held for A2A 1.0)
```

Round Z (the security and browser boundary, added 2026-12-24) extends the harness, agent-safety and the SDK, and adds `@buildanagent/browser-boundary` ([security-and-browser-boundary.md](security-and-browser-boundary.md); ADRs [0063](../decisions/0063-buildanagent-shared-security-boundary-and-tier3-opt-in.md), [0064](../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) and [0065](../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md)). Its todos depend only on each other, so Z1 and Z2 can start first:

```
 Z1 ─► Z3a ─┐
 Z1, Z2 ─► Z13 ─┴─► Z3b ─► Z14 ─► Z15
 Z2 ─► Z7c1 ─► Z7c2 ─► Z7c3 ─┬─► Z8 (with Z3b)
                             └─► Z7c4
 Z7c1 ─► Z7c5
 Z1 ─► Z7a ─► Z7b1 ─► Z7b2 (with Z3b, Z7c1) ─► Z16 ─► Z17, Z18, Z19a ─► Z19b ─► Z19c ─► Z19d
 Z2 ─► Z4a1 ─► Z4a2 ─► Z4a3 ─► Z4a4 ─┐
 Z1 ─► Z4b1 ─► Z4b2 ─► Z4b3 ─────────┴─► Z4b7 ─► Z4b4 ─► Z4b6
 Z4b3 ─► Z4c1 ─► Z4c3, Z4c4
 Z4b1 ─► Z4b5
 Z2, Z4b2 ─► Z4c2
 Z4b7, Z4c2 ─┬─► Z6 ─► Z6b
             └─► Z5
 Z2 ─► Z3c, Z12        Z1 ─► Z9, Z10, Z11
```

Round E also feeds later todos, which list it in **Depends on**: E1 ─► B10 and B14, E3 ─► B15, E2 ─► N7, N40 and W6, and E7 ─► N45. Plan review 2 also added two edges outside Round E: N50 ─► N46b (Cloudflare egress, whose interception the owner accepted on 2026-11-28 as [ADR 0061](../decisions/0061-cloudflare-backend-intercepts-allowed-tls.md)) and W12 ─► W8 (the ten coding-agent eval tasks).

- **SDK references first.** S3 (OpenAI) and then S4 (Vercel) follow the eight-step process in [AGENTS.md](../../AGENTS.md#process-for-documenting-an-sdk). Each SDK splits into a verification todo (a) and a reference-docs todo (b).
- **Comparison after all four references.** C1 (the feature table) and C2 (the deep comparison) need every reference's verified facts.
- **Skills after the comparison.** K2 writes each skill from its reference and from the comparison's "when to choose" guidance.
- **Build guides after the skills.** G1, G2 and G3 can run in parallel, but G2 (harness) reads G1 (SDK) and G3 (agent) reads both, so they start in that order.
- **Plans last.** P1–P3 turn each guide into a detailed plan, and P4 reviews all three plans together. The phase stops there.

## Milestones

| Milestone | Rounds | What ships |
| --- | --- | --- |
| M1 Four SDK references (done 2026-11-18) | S1–S4 | A guide, a fact-check, a mirror and an offline verification harness for each SDK |
| M2 Comparison and skills (done 2026-11-18) | C1–C2, K1–K2 | The feature table, the deep comparison, the refreshed research report, and four agent skills |
| M2b LangChain (done 2026-11-18) | S5a, S5b, C3, K3 | A fifth verified reference, folded into the comparison and the skills before the build guides |
| M2c Cloudflare, Google ADK and Copilot (done 2026-11-18) | S6a–S8b, C5, C4, K4 | Sixth to eighth references, the TypeScript gap report, and a TS-parity row for all eight SDKs |
| M2d Strands Agents (added 2026-11-18) | S9a, S9b, C6, K5 | A ninth verified reference, folded into the comparison, the gap report and the skills; starts 2026-11-20 |
| M2e Voice in three references (added 2026-11-19) | S10 | Voice and realtime sections in the OpenAI, Cloudflare and ADK references, with fact-check rows, from the [voice report](../research/voice/voice-and-realtime.md); S10 can start now |
| M3 Build guides (done 2026-11-18) | G1–G3, H1–H3, R1 | Researched guides to building an agent SDK, a harness and an agent, informed by the Hacker News practitioner research and with secondary claims re-checked against primary sources |
| X CI and dependency security (done 2026-11-18) | X1, X2 | Checks on every push, a nightly verify with drift and audit gates, and Dependabot scoped to our manifests |
| M4 Reviewed plans (done 2026-11-18) | P1–P4 | Detailed implementation plans, reviewed together, ready for the build phase |
| M5e The SDK gaps as a safety package (added 2026-11-18; approved, hold lifted 2026-11-19) | E1–E7 | `@buildanagent/agent-safety` on `agents` 0.33.0 and `ai` 7.0.162: typed write outcomes, effect identity, signed approvals, plan approvals, a pre-call cost cap, a BYOK guard and stores on four targets, built from [close-sdk-gaps.md](close-sdk-gaps.md) |
| Q Code quality checks (added 2026-11-19) | Q1, Q2 | The strict compiler flags, Biome caps and a portability test (Q1), then unused-code, boundary, duplication and todo-id checks (Q2), as [`docs/guidelines/`](../guidelines/README.md) requires; Q1 is done, and Q2 is done except the four steps in `ci.yml`, which need a push with the `workflow` scope |
| L Publish and docs (added 2026-11-19) | L1–L3, L4a, L4b, L5–L11 | Built `dist/` packages, Changesets and trusted publishing, then an alpha of the gateway and SDK from each auto-merged Version packages pull request, from 0.1.0-alpha.0 (L4b, done); the docs at `docs.buildanagent.fyi` on Starlight and the website at `buildanagent.fyi`, both on Cloudflare ([publish-and-docs.md](publish-and-docs.md)); L1–L7 and L9 are done, and L8 and L10 can start now; L9–L11 (added 2026-11-22) publish the protocol, harness, CLI and agent-safety together as alphas once N30 lands, in one fixed group of six with the gateway and SDK ([PB4](publish-and-docs.md#pb4-publish-the-protocol-harness-and-cli-packages-after-the-gateway-and-sdk-accepted)) |
| MT The textbook (added 2026-11-19; approved 2026-11-19) | T1–T52, T54–T58, T61 and T76 (T48 on hold for A2A 1.0), U18–U21 | `@buildanagent/manual` at `apps/manual`, a public two-part textbook deployed to manual.buildanagent.fyi, built from [build-book.md](build-book.md). It depends on no other round to start; its chapters add our own packages' listings as tabs as Rounds B, N and E land |
| M5 Our agent SDK (next phase) | B1–B20, B11b, B11c, B15b, B19b, B21–B23, B24–B28 (B11b and B11c are B11 follow-ups, turn-level retries and raw provider events; B21–B22 are price-catalog docs and retirement dates; B23 is typed app data on `ToolContext`, from the book's Chapter 3; all added 2026-11-19; B24–B28 are five offline examples for the book's fast-and-slow-calls chapter, added 2026-11-28) | `@buildanagent/gateway` and `@buildanagent/sdk` in `packages/`, built from [build-sdk.md](build-sdk.md) |
| M6 Our agent harness (next phase) | N1–N40, N41–N49 (portability, added 2026-11-18), N50 (Cloudflare egress verification, added 2026-11-19), N52 (file-based memory, added 2026-11-19) | `@buildanagent/protocol`, `harness`, `cli` and `evals`, built from [build-harness.md](build-harness.md); it starts after B1–B2 and interleaves with Round B (§6 of the plan); N38b is deferred with M7b |
| M7 Our coding agent (next phase, added 2026-11-18) | W1–W12 (W12 added 2026-11-19) | `@buildanagent/coding-agent`, a personal cloud coding agent built from [build-coding-agent.md](build-coding-agent.md): on Cloudflare first (W4–W8), then AWS (W9) and Vercel (W10); W4 needs the portability todos N46a and N46b |
| M7b The triage agent (deferred 2026-11-18) | A1–A24, N38b | `@buildanagent/triage-agent`, built from [build-agent.md](build-agent.md) when its round resumes ([ADR 0032](../decisions/0032-personal-coding-agent-first.md)) |
| M8 Our agent platform (next phase, added 2026-11-18) | F1–F16 | `@buildanagent/platform`, built from [build-agent-platform.md](build-agent-platform.md): a multi-user platform that generates agents on Cloudflare `agents` 0.33.0 or `ai` 7.0.173, gates them, and deploys them into the user's own Cloudflare or Vercel account |
| M9 Agent platform on AWS and our SDK (added 2026-11-18) | F17, F18 | The AWS deploy target and our SDK and harness as the default generation target, after M5 and M6 |
| Z Security and browser boundary (added 2026-12-24) | Z1, Z2, Z3a–Z3c, Z4a1–Z4c2, Z5, Z6, Z6b, Z7a–Z7c5, Z8–Z18, Z19a–Z19d | HTTP and browser permission rules with opt-in bounded leases (Z1), hardened approval cards (Z2), a second lease check right before each call (Z13), a second decision after a blocking approval (Z14), the end of an aborted run whose gate never answers (Z15), an id of its own for every tool call of a session (Z16), call ids that each provider accepts (Z17), calls that a server sends without an index (Z18), protection for a write that is repeated after an unknown outcome (Z19a–Z19d, next in line), restricted `check.ts` verifiers (Z3a–Z3c), the `interactive_handoff_v1` pause and the `@buildanagent/browser-boundary` core (Z4a1–Z4c2), its Chrome Side Panel adapter (Z5), its CEF 156 Hybrid Views and Electron adapters (Z6), a C++ CEF host shell (Z6b), Ed25519 receipts and the comparison of replies with the log (Z7a–Z7c5), the Offense Board and Taste Loop observer (Z8), the cloud lease stores (Z9–Z11), and a denial lockout for sandbox escalations (Z12), built from [security-and-browser-boundary.md](security-and-browser-boundary.md) |

## How each todo is worked

- **One todo is one pull request, squash-merged into `main`** (from 2026-11-18; before that, todos were pushed to `main` directly). Move the todo `ready/` → `ongoing/` in the first commit and `ongoing/` → `done/` in the last work commit before the pull request opens, and push the branch after each meaningful step. Merge once CI passes and every finding is fixed or explained: the two code-review rounds', the writing review's and, for documents, the fact-check's ([AGENTS.md, Git](../../AGENTS.md#git); [code review](../../AGENTS.md#every-pull-request-gets-two-rounds-of-code-review)).
- **Prose goes through the writing skills.** Draft with `/anthropic-skills:writing`. After the code-review rounds, review the copy with `/anthropic-skills:writing-review`, apply the fixes, then re-check every changed claim against its source ([AGENTS.md, copy](../../AGENTS.md#every-piece-of-copy-is-drafted-with-the-writing-skill-and-reviewed-once-the-code-is-done)).
- **Code goes through the local checks.** `pnpm check`, `pnpm typecheck` and `pnpm test` pass before every push ([AGENTS.md coding standards](../../AGENTS.md#coding-standards)).

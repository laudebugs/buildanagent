# Use with a coding agent

Point your coding agent at the guides inside each installed package, and give it a short AGENTS.md snippet with the rules that matter.

You will point your coding agent at the guides for the exact version you installed, and give it the few rules that matter for these packages. You need this when an agent such as Claude Code or Codex writes or tests code that imports a buildanagent package.

## Every package ships its guides

Each package carries its guides as Markdown in a folder named `docs`, so your agent can read them in `node_modules` with no network. The guides are this site's pages for that package, as they stood when the version you installed was released. This site always shows the newest version, so the guides in the package are the ones that match your code.

The folder holds three things:

- `INDEX.md` names the package and the version the guides describe, and lists every guide.
- `agents-snippet.md` holds the package's snippet, which the next sections show.
- `guides/` holds one Markdown file for each page. A link to a page the package ships points at that page's file, and a link to any other page points at this site.

The gateway and the SDK share one set of guides, because this site documents them together. Each other package ships its own pages and its error codes.

## Tell your agent where the guides are

Coding agents read a file of instructions at the start of each session: Codex reads `AGENTS.md` at the root of your repository, and Claude Code reads `CLAUDE.md`. Add one line to that file for each package you installed, such as:

```md
Read node_modules/@buildanagent/sdk/docs/INDEX.md before you write code that imports @buildanagent/sdk.
```

The index lists the guides by title, so the agent can open the one its task needs.

## Paste the snippet for each package you use

Each package's snippet gives your agent six short points. Copy the snippet of each package you installed into your `AGENTS.md`. The same text ships in the package's `docs` folder as `agents-snippet.md`:

**SDK**

```md title="AGENTS.md"
## @buildanagent/sdk

- **What it is.** The agent loop over `@buildanagent/gateway`: it calls the model, runs the tools the model asks for and stops when the work is done.
- **Import.** `import { defineTool, run } from "@buildanagent/sdk";`, with test models from `@buildanagent/sdk/testing`.
- **Guides.** Read `node_modules/@buildanagent/sdk/docs/INDEX.md` before you write code. Its guides match the installed version.
- **Offline.** Start every test file with `import "@buildanagent/gateway/testing/setup";`, and run examples and tests against `ScriptedModel` from `@buildanagent/sdk/testing`. The setup blocks requests to any host but this machine.
- **Keys.** Never set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` where tests run, because the setup stops the run when one is set. Pass a key to an adapter in code; the gateway never reads one from the environment.
- **Error codes.** Check a failure with `isSdkError()` and compare its exact `code`, such as `unexpected_model_call`. `node_modules/@buildanagent/sdk/docs/guides/reference/error-codes/sdk.md` explains every code.
```

**Gateway**

```md title="AGENTS.md"
## @buildanagent/gateway

- **What it is.** The model gateway: provider adapters, streaming, retries and a cost on every answer.
- **Import.** `import { createModel } from "@buildanagent/gateway";`, with an adapter from `@buildanagent/gateway/anthropic` or `@buildanagent/gateway/openai-chat`.
- **Guides.** Read `node_modules/@buildanagent/gateway/docs/INDEX.md` before you write code. Its guides match the installed version.
- **Offline.** Start every test file with `import "@buildanagent/gateway/testing/setup";`, and test an adapter with `mockTransport()` from `@buildanagent/gateway/testing`. The setup blocks requests to any host but this machine.
- **Keys.** Never set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` where tests run, because the setup stops the run when one is set. Pass a key to an adapter in code; the gateway never reads one from the environment.
- **Error codes.** Check a failure with `isGatewayError()` and compare its exact `code`, such as `model_requests_disabled`. `node_modules/@buildanagent/gateway/docs/guides/reference/error-codes/gateway.md` explains every code.
```

**Harness**

```md title="AGENTS.md"
## @buildanagent/harness

- **What it is.** The harness around the SDK's loop: the session log, context policy, tools, permissions, sandbox and credentials.
- **Import.** `import { openSession, runTurn } from "@buildanagent/harness/session";`; each part has its own entry point, such as `@buildanagent/harness/tools`.
- **Guides.** Read `node_modules/@buildanagent/harness/docs/INDEX.md` before you write code. Its guides match the installed version.
- **Offline.** Start every test file with `import "@buildanagent/gateway/testing/setup";`, and run examples and tests against `ScriptedModel` from `@buildanagent/sdk/testing`. The setup blocks requests to any host but this machine.
- **Keys.** Never set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` where tests run, because the setup stops the run when one is set. Keep every credential out of the sandbox.
- **Error codes.** Check a failure with `isHarnessError()` and compare its exact `code`, such as `sandbox_denied`. `node_modules/@buildanagent/harness/docs/guides/reference/error-codes/harness.md` explains every code.
```

**Agent safety**

```md title="AGENTS.md"
## @buildanagent/agent-safety

- **What it is.** The safety core: typed write outcomes the model can read, signed approvals, model calls on the user's own key and a cost cap.
- **Import.** `import { guardedWrite, writeOutcome } from "@buildanagent/agent-safety";`, with `testSigner()` from `@buildanagent/agent-safety/testing` in tests only.
- **Guides.** Read `node_modules/@buildanagent/agent-safety/docs/INDEX.md` before you write code. Its guides match the installed version.
- **Offline.** Start every test file with `import "@buildanagent/gateway/testing/setup";`, and run examples and tests against `ScriptedModel` from `@buildanagent/sdk/testing`. The setup blocks requests to any host but this machine.
- **Keys.** Never set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` where tests run, because the setup stops the run when one is set. Build every model with `explicitProvider()` from `@buildanagent/agent-safety/byok`, so a call carries only the key you passed.
- **Error codes.** Check a failure with `isSafetyError()` and compare its exact `code`, such as `invalid_outcome`. `node_modules/@buildanagent/agent-safety/docs/guides/reference/error-codes/agent-safety.md` explains every code.
```

**Protocol**

```md title="AGENTS.md"
## @buildanagent/protocol

- **What it is.** The wire types of the harness: the session entries, the client and server messages and their JSON Lines framing.
- **Import.** `import { decode, encode, JsonlFramer, parseEntry } from "@buildanagent/protocol";`
- **Guides.** Read `node_modules/@buildanagent/protocol/docs/INDEX.md` before you write code. Its guides match the installed version.
- **Offline.** Start every test file with `import "@buildanagent/gateway/testing/setup";`, and run examples and tests against `ScriptedModel` from `@buildanagent/sdk/testing`. The setup blocks requests to any host but this machine.
- **Keys.** Never set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` where tests run, because the setup stops the run when one is set. A client of the protocol never needs a provider key.
- **Error codes.** Check a failure with `isProtocolError()` and compare its exact `code`, such as `invalid_entry`. `node_modules/@buildanagent/protocol/docs/guides/reference/error-codes/protocol.md` explains every code.
```

**CLI**

```md title="AGENTS.md"
## @buildanagent/cli

- **What it is.** The `buildanagent` command, which runs the harness in a terminal, and `runCli()`, which runs one command line from a program.
- **Import.** `import { runCli } from "@buildanagent/cli";`, or run `pnpm exec buildanagent --help`.
- **Guides.** Read `node_modules/@buildanagent/cli/docs/INDEX.md` before you write code. Its guides match the installed version.
- **Offline.** Start every test file with `import "@buildanagent/gateway/testing/setup";`, and pass `runCli()` a model built on `ScriptedModel` from `@buildanagent/sdk/testing`. The setup blocks requests to any host but this machine.
- **Keys.** Never set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` where tests run, because the setup stops the run when one is set. The command reads the key for `--model` from those variables, so run it with a real model only by hand.
- **Error codes.** Check a failure with `isCliError()` and compare its exact `code`, such as `no_model`. `node_modules/@buildanagent/cli/docs/guides/reference/error-codes/cli.md` explains every code.
```

## Each point stops one mistake an agent makes

Every snippet makes the same six points, in this order:

- **What it is.** One sentence on what the package does, so your agent picks the right package for the task.
- **Import.** The entry point to import from. Most packages have more than one, and the root entry rarely holds everything.
- **Guides.** The path of the guides that match the installed version, so your agent reads them before it guesses from this site.
- **Offline.** How to run examples and tests with no network and no real model: the shared test setup and `ScriptedModel`. [Keep tests offline](../testing/offline.md) explains both.
- **Keys.** Never to set a provider API key where tests run, because the test setup stops the run when one is set.
- **Error codes.** To compare an error's exact `code` instead of its message, and which guide explains each code. The [error codes](https://docs.buildanagent.fyi/reference/error-codes.md) page lists them all.

Next, see the [packages and their entry points](../reference/packages.md).

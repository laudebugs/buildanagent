## @buildanagent/agent-safety

- **What it is.** The safety core: typed write outcomes the model can read, signed approvals, model calls on the user's own key and a cost cap.
- **Import.** `import { guardedWrite, writeOutcome } from "@buildanagent/agent-safety";`, with `testSigner()` from `@buildanagent/agent-safety/testing` in tests only.
- **Guides.** Read `node_modules/@buildanagent/agent-safety/docs/INDEX.md` before you write code. Its guides match the installed version.
- **Offline.** Start every test file with `import "@buildanagent/gateway/testing/setup";`, and run examples and tests against `ScriptedModel` from `@buildanagent/sdk/testing`. The setup blocks requests to any host but this machine.
- **Keys.** Never set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` where tests run, because the setup stops the run when one is set. Build every model with `explicitProvider()` from `@buildanagent/agent-safety/byok`, so a call carries only the key you passed.
- **Error codes.** Check a failure with `isSafetyError()` and compare its exact `code`, such as `invalid_outcome`. `node_modules/@buildanagent/agent-safety/docs/guides/reference/error-codes/agent-safety.md` explains every code.

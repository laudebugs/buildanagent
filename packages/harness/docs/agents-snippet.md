## @buildanagent/harness

- **What it is.** The harness around the SDK's loop: the session log, context policy, tools, permissions, sandbox and credentials.
- **Import.** `import { openSession, runTurn } from "@buildanagent/harness/session";`; each part has its own entry point, such as `@buildanagent/harness/tools`.
- **Guides.** Read `node_modules/@buildanagent/harness/docs/INDEX.md` before you write code. Its guides match the installed version.
- **Offline.** Start every test file with `import "@buildanagent/gateway/testing/setup";`, and run examples and tests against `ScriptedModel` from `@buildanagent/sdk/testing`. The setup blocks requests to any host but this machine.
- **Keys.** Never set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` where tests run, because the setup stops the run when one is set. Keep every credential out of the sandbox.
- **Error codes.** Check a failure with `isHarnessError()` and compare its exact `code`, such as `sandbox_denied`. `node_modules/@buildanagent/harness/docs/guides/reference/error-codes/harness.md` explains every code.

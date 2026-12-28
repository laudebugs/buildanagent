# Packages and entry points

The two packages, their entry points and what each one exports.

Two packages hold everything these docs describe. You need this to find which entry point to import from.

## The gateway

`@buildanagent/gateway` talks to model providers. Import from these entry points:

- **`@buildanagent/gateway`**: `createModel()`, the message and event types, and the helpers that price and replay a conversation.
- **`@buildanagent/gateway/anthropic`**: the adapter for Anthropic's Messages API.
- **`@buildanagent/gateway/openai-chat`**: the adapter for OpenAI's Chat Completions API and for servers that copy it.
- **`@buildanagent/gateway/testing`**: mock transports and the stream check.
- **`@buildanagent/gateway/testing/setup`**: the import that keeps a test file offline.

## The SDK

`@buildanagent/sdk` runs the loop. Import from these entry points:

- **`@buildanagent/sdk`**: `run()`, `continueRun()`, `defineTool()`, signers and the hook types.
- **`@buildanagent/sdk/otel`**: an observer that exports a run as OpenTelemetry spans.
- **`@buildanagent/sdk/testing`**: `ScriptedModel` and the doubles that stand in for an approver and a tool server.

## The six packages form one stack

The gateway and the SDK are two of the six `@buildanagent` packages. Each package imports only packages drawn below it, so the gateway, at the bottom, imports none of the others. The figure labels each package by its name without the `@buildanagent/` scope.

**Figure: The six packages, each above the packages it imports.** The six packages stack with the gateway at the bottom and the CLI at the top. Each package imports only packages below it. The arrows run from the CLI to the harness, from the harness to the protocol and agent-safety, from the protocol to the SDK, and from the SDK and agent-safety to the gateway.

Each entry in this list names the packages that package imports. The gateway imports none:

- **`@buildanagent/sdk`**: the gateway.
- **`@buildanagent/agent-safety`**: the gateway.
- **`@buildanagent/protocol`**: the SDK and the gateway.
- **`@buildanagent/harness`**: the protocol, agent-safety, the SDK and the gateway.
- **`@buildanagent/cli`**: the harness, the protocol, the SDK and the gateway.

The figure draws an arrow only where no chain of arrows already leads. The arrow from the CLI to the harness also stands for the CLI's imports of the protocol, the SDK and the gateway.

## The browser boundary is not on npm yet

`@buildanagent/browser-boundary` will be the seventh package. It holds a broker that opens only the sites you list, and the contract between an agent and a browser window. A fake shell and a conformance suite serve its tests. Of the other six, it imports only agent-safety.

Don't install it: npm has no release of it. No real shell exists so far, so the contract will change until one does. Its [README](https://github.com/laudebugs/buildanagent/blob/main/packages/browser-boundary/README.md) describes it.

## Every published export has a reference page

For the six published packages, the docs generate a page for each export from its TSDoc, so every page matches the code it describes. Browse a package's API reference to see its entry points and exports:

- [Gateway API](https://docs.buildanagent.fyi/reference/gateway.md) (`@buildanagent/gateway`)
- [SDK API](https://docs.buildanagent.fyi/reference/sdk.md) (`@buildanagent/sdk`)
- [Agent safety API](https://docs.buildanagent.fyi/reference/agent-safety.md) (`@buildanagent/agent-safety`)
- [Protocol API](https://docs.buildanagent.fyi/reference/protocol.md) (`@buildanagent/protocol`)
- [Harness API](https://docs.buildanagent.fyi/reference/harness.md) (`@buildanagent/harness`)
- [CLI API](https://docs.buildanagent.fyi/reference/cli.md) (`@buildanagent/cli`)

Next, see [the glossary](glossary.md).

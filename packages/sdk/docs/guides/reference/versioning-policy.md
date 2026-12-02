# Versioning policy

The six packages share one version and publish as alphas. Under 0.x, a breaking change is a minor bump that the changelog marks.

The six `@buildanagent` packages share one version and publish as alphas for now. Under 0.x, a change that breaks the API is a minor bump, and the changelog marks it. You need this to know what a version number promises before you upgrade.

## All six packages share one version

The gateway, the SDK, agent-safety, the protocol, the harness and the CLI form one group. A bump to any of them moves all six to the same version, so you never match six version numbers.

The cost is that a change to one package gives the other five a version too, often with nothing to report. The [changelog](https://docs.buildanagent.fyi/reference/changelog.md) leaves out a package that changed nothing in a version.

## Every release is an alpha for now

Each release is a prerelease, such as `0.1.0-alpha.1`, published under npm's `alpha` tag. An alpha publishes each time the automated "Version packages" pull request merges. That pull request gathers the changes that reached users since the last alpha. The `latest` tag still points at a deprecated placeholder, `0.0.0-bootstrap.0`, so install a package with the tag:

```bash
pnpm add @buildanagent/sdk@alpha
```

The first stable release moves all six packages to a plain version, such as `0.1.0`, and moves `latest` to it.

## Under 0.x, a breaking change is a minor bump

The packages stay at 0.x, so a change that breaks the API is a `minor` bump, never a `major` one. Its changelog entry starts with "Breaking Changes" and says what breaks and how to migrate. A `patch` never breaks the API.

Read the entries marked "Breaking Changes" before you move to a new minor version.

## Defaults and prompts count as changes

A change to a default value, a built-in prompt or a tool description changes what the model reads or how a run stops. The changelog names it even when no type changed.

The SDK hashes all of them into one value, `DEFAULTS_HASH`, so a change to any default changes the hash. The `run_start` event, which opens each run, carries that value as `defaultsHash`, so a stored run shows whether a change in behaviour came with new defaults.

Next, look up [every error code](https://docs.buildanagent.fyi/reference/error-codes.md).

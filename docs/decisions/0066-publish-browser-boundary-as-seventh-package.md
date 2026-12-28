# 0066. Publish `@buildanagent/browser-boundary` as the seventh package of the fixed group, in two pull requests

- **Status:** Accepted (owner, 2026-12-27); amended 2026-12-28 (the package depends on agent-safety)
- **Date:** 2026-12-27
- **Amends:** [ADR 0058](0058-publish-protocol-harness-and-cli.md), whose fixed group holds six packages
- **Plan:** [security-and-browser-boundary.md §2, SB3](../plans/security-and-browser-boundary.md#sb3-buildanagentbrowser-boundary-is-shell-agnostic-with-cef-156-hybrid-views-as-primary-shell-accepted-adr-0064)

## Context

The browser boundary ([ADR 0064](0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md)) lives in a new package, which holds only a contract, a fake shell and a test suite at first. The todos proposed to keep it private until `Z6` brings a real shell. On 2026-12-27 the owner chose to publish it right away.

npm accepts a trusted publisher only for a package that exists, and a new publisher expires unless it publishes within 2 days. So the first publish needs steps that only the owner can take. If one goes wrong, the six packages that already publish could still reach npm, but the release run would fail and create no GitHub release.

## Decision

1. **Seventh member.** The package joins the `fixed` group of ADR 0058 and shares its version. `release-plan.mjs` requires one version for every package it publishes.
2. **Two pull requests.** The first adds the finished package, still `private` and absent from every release list, so no step publishes it. One link to a release remains: the `pack` job runs the tests of every folder in `packages/`, so a failing test of this package stops the release of the other six. The second, `Z4b5`, publishes it once the owner has done the steps on npm. As in ADR 0058, `private` drops late.
3. **Last in the order.** The package depends on no other one, and none depends on it. The publish loop uploads it after the CLI, so a failed upload comes after the other six.
   *Amended (owner, 2026-12-28): the code that removes secrets moved from the harness to agent-safety, where the broker takes it from.* The package therefore depends on agent-safety, which brings the gateway with it. The order stays the same.
4. **A warning in the README.** It says that the contract will change until real shells exist, and until the second pull request, that npm has no release to install.
5. **No `experimental_` in its names.** The names stay as they are, although the TypeScript guidelines ask for that prefix on a public name that may still change. The README's warning covers the whole package, and the guidelines name this exception.
6. **The docs list it, and the landing page doesn't.** The landing page keeps its six packages, because nobody can use this one alone yet.

## Consequences

- Between the two pull requests, Changesets skips the package, as it does `@buildanagent/evals`. Changes to it need no changeset until the second one.
- `Z4b5` changes the release lists, the tests that name six packages, and `release.yml`, which only the owner commits.
- Each change to any of the seven packages gives all seven a new version.
- The contract will probably break users more than once under 0.x. Each such change is a `minor` bump whose summary starts with "Breaking Changes".

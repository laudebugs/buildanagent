# Changesets: one file per user-facing change, versioned as one group

Add a changeset to every pull request that changes what users of a published package get. Six packages publish: `@buildanagent/gateway`, `@buildanagent/sdk`, `@buildanagent/agent-safety`, `@buildanagent/protocol`, `@buildanagent/harness` and `@buildanagent/cli`. A changeset is a small Markdown file in this folder that names the bump and says what changed. After your pull request merges, `release.yml` runs `pnpm changeset version`, which turns the pending changesets into a new version and `CHANGELOG.md` entries, and puts them in a "Version packages" pull request. When GitHub auto-merges that pull request, `release.yml` publishes the version to npm, as [the release section](#each-merged-version-packages-pull-request-publishes-an-alpha) explains. [Changesets](https://github.com/changesets/changesets) does the versioning; `config.json` holds our settings.

## Add a changeset with `pnpm changeset`

Run `pnpm changeset` at the repo root, choose the package you changed and the bump, and write a one-line summary for the changelog. Name only the package you changed; the fixed group below moves the others. Commit the file it writes with your change. To skip the prompts:

```bash
pnpm changeset --minor @buildanagent/gateway -m "Retry rate-limited requests"
```

Run `pnpm changeset status --verbose` to see the versions the pending changesets would produce.

## All six packages always share one version

The six packages form one `fixed` group, so a bump to any of them moves all six to the same version. Each package past the gateway depends on others. The SDK and agent-safety depend on the gateway, and the protocol on the gateway and the SDK. The harness depends on the gateway, the SDK, the protocol and agent-safety, and the CLI on the gateway, the SDK, the protocol and the harness. A user should never have to match six version numbers. The cost is that a change to one package gives the other five a version and a changelog entry too ([publish-and-docs PB4](../docs/plans/publish-and-docs.md#pb4-publish-the-protocol-harness-and-cli-packages-after-the-gateway-and-sdk-accepted)).

## Under 0.x, a breaking change is a `minor` bump that says so

The packages stay at 0.x, so a change that breaks the API is a `minor` bump, never a `major` one. Its summary starts with "Breaking Changes" and says what breaks and how to migrate. A `patch` never breaks the API. The rule is decision D8 in the [SDK plan](../docs/plans/build-sdk.md#d8-0x-with-a-changelog-that-marks-breaking-changes-and-two-export-diffs-in-ci-accepted) and [ADR 0008](../docs/decisions/0008-versioning-and-doc-checks.md).

## The six packages are versioned, and the harnesses never are

The gateway and the SDK dropped `private` in todo L4a, and agent-safety, the protocol, the harness and the CLI dropped it in todo L11. So `pnpm changeset` offers all six, and `pnpm changeset version` moves each one off 0.0.0 once a changeset is pending. `privatePackages` in `config.json` still tells Changesets to skip private packages. That setting skips the harnesses under `verify/` and the private textbook app, `@buildanagent/manual`, the private `@buildanagent/evals` package, `@buildanagent/browser-boundary` until todo `Z4b5` publishes it ([ADR 0066](../docs/decisions/0066-publish-browser-boundary-as-seventh-package.md)), and the private apps and packages the plans add. A changeset that names only such a package is never consumed, so the gate doesn't accept one. The harnesses are also listed in `ignore`, so they are never versioned.

## Each merged Version packages pull request publishes an alpha

The owner decided on 2026-11-19: "let's make the releases automated too. Let's keep it alpha for now until we're ready to publish", and then "let's make the publishes run on every change to the package". Asked whether the version step should be "a pr that will be autocompleted", the owner answered "yes". So the repo is in Changesets pre mode with the tag `alpha`, which `pnpm changeset pre enter alpha` set up in `pre.json`. A release takes four steps:

1. Your pull request adds a changeset and merges.
2. `release.yml` runs `pnpm changeset version` on `main`, which moves all six packages to the next prerelease, such as `0.1.0-alpha.1`. In pre mode, Changesets 3 moves the changesets it consumed into `pre/` instead of deleting them, because they become the changelog of the stable release.
3. The workflow checks that the result changes only versions, changelogs and changesets, and makes it a commit on the `changeset-release/main` branch through GitHub's API, so that GitHub signs it, as `main`'s ruleset requires. Then it opens a "Version packages" pull request with auto-merge on. A changeset merged while that pull request is open updates it, so several changes ship as one alpha.
4. Once the required checks pass, GitHub squash-merges the pull request, and the push to `main` publishes all six packages under npm's `alpha` dist-tag, in dependency order from the gateway to the CLI, then tags the release `v<version>` and marks its GitHub release as a prerelease.

`latest` stays on the deprecated placeholder `0.0.0-bootstrap.0` until the first stable release, so users install with `pnpm add @buildanagent/sdk@alpha`.

The first alpha of agent-safety, the protocol, the harness and the CLI publishes the same way: only through `release.yml` on a push to `main`, never from a session or a developer's machine. The owner published deprecated placeholders of the four by hand, because npm adds a trusted publisher only to a package that exists. Every package's `prepublishOnly` script refuses a publish from its folder. The details are in the [CI plan](../docs/plans/ci.md#3f-releases-through-npm-trusted-publishing-added-2026-11-19).

## Leave alpha with `pnpm changeset pre exit`

When the owner is ready for a stable release, open a pull request that runs `pnpm changeset pre exit`, which sets `"mode": "exit"` in `pre.json`. Changesets then asks you to review the changesets in `pre/`, because the next version uses them as the stable release's changelog; keep only those that matter to users of the stable version. Once that pull request merges, `release.yml` runs `pnpm changeset version`, which gives all six packages a plain version such as `0.1.0` and deletes `pre.json` and the changesets in `pre/`, and opens the Version packages pull request for it. When that pull request merges, the workflow publishes the version under `latest`, which moves `latest` off the placeholder.

## CI checks for a changeset

CI's `changesets` job fails a pull request that changes a package's shipped files without a changeset. `changedFilePatterns` in `config.json` lists those files: everything under `src/`, plus `package.json` and `tsconfig.build.json`. The last two count because a dependency bump or a build setting reaches users as surely as a code change. Changes anywhere else, such as docs, tests outside `src/` or workflows, need none.

The job runs `scripts/ci/changeset-gate.mjs`, which lets one kind of change through without a changeset: a version bump that `pnpm changeset version` made. Such a change touches no shipped file except the `package.json` of every versioned package, each differing from `main` only in `version`, with a `CHANGELOG.md` section for the new version. All six must move to one version, later than the one on `main`, and in pre mode that version must be an `alpha` prerelease. Every other change to shipped files must add or edit a changeset in this folder, not in `pre/`, that names a package Changesets versions, and then pass `pnpm changeset status --since=origin/main`. A bump that also changes `src/` is no exception. An edit to a changeset in `pre/` doesn't count, because a prerelease already consumed it and the change would never publish.

When a pull request touches those files but users get nothing new, as with an internal rename or a devDependency bump, run `pnpm changeset --empty`. It writes a changeset that names no package, which satisfies the check and adds nothing to the changelog.

## A changed default needs a changeset that releases a package

A change to a default value, a built-in prompt or a tool description changes what the model reads or how a run stops, so users must find it in the changelog even when no type changed ([agent-SDK guide §10](../docs/guides/agent-sdk.md#10-versioning-must-cover-defaults-and-prompts-as-well-as-types-and-docs-must-compile-against-the-release-tag)). The SDK keeps all of them in `packages/sdk/src/defaults.ts`, and every `run_start` event carries their hash, `DEFAULTS_HASH`. Changing one takes three steps:

1. Change the value in `src/defaults.ts`. The SDK's `test/defaults.test.ts` then fails and prints the new hash.
2. Set `DEFAULTS_HASH` to that hash.
3. Run `pnpm changeset`, name `@buildanagent/sdk`, and say which default changed, from what and to what.

The gate reads `DEFAULTS_HASH` on both sides of the pull request. When it differs, a changeset the pull request adds must give a versioned package a `major`, `minor` or `patch` bump. Neither `pnpm changeset --empty` nor a `none` bump satisfies it, and nor does an edit to a changeset that is already pending on `main`. The gate also fails when it can't find the hash in `src/defaults.ts`, so keep the line in the form `export const DEFAULTS_HASH = "<hash>";`.

# Contributing: one pull request per change, checked and reviewed before it merges

Contributions of code and documentation are welcome. The full rules live in [AGENTS.md](AGENTS.md), which people and AI agents both follow; this page lists the ones a first pull request is most likely to trip over, and links to the rest.

## Install with pnpm on Node 22

The repo is a pnpm workspace and uses Node 22 (`.nvmrc`) and pnpm 10.34.9 (`packageManager` in `package.json`). Run `pnpm install` at the repo root. Never use npm or yarn, and never commit a `package-lock.json`.

## Pin every dependency exactly, to a release at least one week old

Pin every dependency to an exact version, and choose a release at least one week old. A known vulnerability overrides the age rule: move the dependency to the latest release that fixes it, however new, and name the alert in the commit message. The other coding standards, from TypeScript settings to how harnesses spawn third-party code, are in [AGENTS.md](AGENTS.md#coding-standards).

## Open one branch and pull request per piece of work

Branch from the latest `main`, name the branch for the work, and open a pull request against `main`. Before you open it, run these four checks, which CI also runs:

```bash
pnpm check        # Biome lint and format
pnpm typecheck    # type-check every package
pnpm test         # run every harness's examples offline
pnpm check:todos  # the todo board: each todo's status, dependencies and plan links
```

We squash-merge a pull request once CI passes and its review findings are fixed. Branch names, commit messages and the merge rules are in [AGENTS.md](AGENTS.md#git).

## Add a changeset when you change a package's behaviour

Run `pnpm changeset` when your pull request changes what users of `@buildanagent/gateway` or `@buildanagent/sdk` get, and commit the file it writes. Both packages share one version. Under 0.x, a change that breaks the API is a `minor` bump whose summary starts with "Breaking Changes". CI fails a pull request that changes a package's `src/`, `package.json` or `tsconfig.build.json` without a changeset; the one exception is a version bump that `pnpm changeset version` made. If such a change gives users nothing new, such as an internal rename, run `pnpm changeset --empty` instead. The details are in [`.changeset/README.md`](.changeset/README.md).

## Releases publish from CI, never from your machine

Only `.github/workflows/release.yml` publishes the packages, through npm trusted publishing, so nobody needs an npm token. Each package's `prepublishOnly` script makes `npm publish` or `pnpm publish` fail in its folder, so a publish from your machine stops before it uploads anything.

Releases are automatic and, for now, alphas. When your pull request merges with a changeset, `release.yml` turns the pending changesets into the next version, such as `0.1.0-alpha.1`, and opens or updates a "Version packages" pull request from `changeset-release/main`. GitHub auto-merges it when the required checks pass, and that merge publishes the version under npm's `alpha` dist-tag with no one's approval, then tags the commit `v<version>` and creates a GitHub prerelease from the changelogs. Changesets merged while that pull request is open join the same release. Don't turn on auto-merge for your own pull request: a guard workflow turns it off on every pull request but the Version packages one. `latest` stays on a deprecated placeholder until the first stable release, which a pull request running `pnpm changeset pre exit` starts ([`.changeset/README.md`](.changeset/README.md#leave-alpha-with-pnpm-changeset-pre-exit)).

To check that both packages build and pack without publishing anything, start the workflow by hand (`gh workflow run release.yml`): a manual run is always a dry run. The details are in the [CI plan](docs/plans/ci.md#3f-releases-through-npm-trusted-publishing-added-2026-11-19).

## Every pull request gets two rounds of code review

The first round is one `/code-review high --max-findings default` on the pull request. If it confirms more than 6 findings, the second round is two reviews, `/code-review medium` and then `/code-review low`; otherwise it is one `/code-review low`. Each round's findings are fixed in new commits that list each finding and its fix. Copy, meaning any text a person reads, is drafted with `/anthropic-skills:writing` and checked with `/anthropic-skills:writing-review` after the code changes. If you don't use these Claude Code skills, a maintainer runs the reviews on your pull request and pushes the fixes or asks you for them. The details are in [AGENTS.md](AGENTS.md#every-pull-request-gets-two-rounds-of-code-review).

## Draft, fact-check and review every document before it merges

Later readers, including AI agents, act on these documents, so every new or rewritten document goes through five steps:

1. Draft it.
2. Fact-check each claim against its primary source.
3. Review the whole document.
4. Fix every finding.
5. Re-check every claim a fix touched.

The details of each step, the fact-check log format and the four rules for citing claims are in [AGENTS.md](AGENTS.md#every-document-is-drafted-fact-checked-and-reviewed-before-it-merges).

## Changing a workflow's actions

The workflows name each action by its release tag (`actions/checkout@v7.0.1`), and `.github/workflows/actions.lock` records the commit that tag resolved to. When you add a workflow, or add or change an action in one:

1. Install the extension: `gh extension install github/gh-actions-lock --pin v0.4.1`.
2. Run `gh actions-lock` at the repo root.
3. Commit `.github/workflows/actions.lock` with the workflow change.

CI's `lockfile` job runs `gh actions-lock --verify` on every pull request and fails if the two disagree. If it reports that a locked commit has moved, the action's maintainer has moved its tag: find out why before you relock.

## Your contribution is licensed under the repo's own terms

By opening a pull request, you agree to license your contribution under the repo's own terms: code under Apache-2.0 OR MIT, and documentation under CC BY 4.0 ([LICENSE](LICENSE)). Leave the mirrored upstream docs under `docs/reference/*/source/` unchanged; their fetch scripts regenerate them, and they keep their own licences ([THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)).

# Z4b1: Create the browser-boundary package with its adapter contract

| Field | Value |
| --- | --- |
| ID | `Z4b1` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z1 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4b1-browser-boundary-contract-and-fake-shell` |
| PR title | `feat(browser-boundary): add the adapter contract, a fake shell and a conformance suite` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z1` supplies the partition names. The broker follows in `Z4b2`, the passwords and handoffs in `Z4b3` and uploads in `Z4c2`: together they would hold well over 400 changed lines.

## Goal

Create `@buildanagent/browser-boundary`, the package that will stand between the agent and any browser window. This first part holds the contract that every browser shell implements, a fake shell for tests, and a shared test suite with which each later shell proves that it keeps the contract.

## Context

- [Chromium desktop browser shells and CEF](../../research/security-boundary/chromium-browser-shells-and-cef.md): the draft of `BrowserShellAdapter`.
- [ADR 0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md): the package, its design and the rule never to disguise the browser.
- `packages/harness/src/permissions/types.ts`: `WebPartition`, `public` or `auth`.
- The todo `Z4` that this one replaces, in git history: its list of reasons for a handoff.

**What the owner decided on 2026-12-26:**

- The shell names the obstacle on a page, such as `captcha` or `login`. A plain 403 stops the agent on that page.

**What the owner decided on 2026-12-27:**

- The package is published to npm right away. This overrules the proposed default, which kept it private until `Z6` passed.
- It takes two pull requests. This one adds the finished package, still private and absent from the release lists. `Z4b5` publishes it after the owner's steps on npm.
- The Implementation Record lists the owner's answers on the contract itself.

## Scope

**In scope:**

- Add the workspace package, still private, with a portable `.` entry and a `./testing` entry.
- Define the adapter contract: navigation, the drawer, the pushed address, snapshots, blind text, uploads, the login signal and `openExternal()`. `Z4b3` adds the method that shows a handoff.
- Give the result of `navigate()` an optional `obstacle`: its kind and an optional address to open outside. The kinds are `login`, `mfa`, `payment`, `captcha` and `oauth`. `edge_block` is gone, because a plain 403 names no obstacle.
- Add a fake shell that a test can script, and a conformance suite that takes an adapter factory.

**Out of scope** (name the todo that covers it):

- Publishing the package (`Z4b5`).
- Clicking, scrolling and typing ordinary text (`Z4b4`).
- The broker and the snapshot scrubber (`Z4b2`).
- Passwords, the login check and the handoff pause (`Z4b3`).
- The system keychain (`Z4c1`) and uploads (`Z4c2`).
- The shells (`Z5`, `Z6`, `Z6b`) and the bridge protocol, which `Z6` defines.

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/package.json`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `test/setup.ts`, `README.md` | (new) The package |
| `packages/browser-boundary/src/adapter.ts`, `src/index.ts` | (new) `BrowserShellAdapter` and its types |
| `packages/browser-boundary/src/testing/fake-shell.ts`, `conformance.ts`, `index.ts` | (new) Fake shell and conformance suite |
| `packages/browser-boundary/test/conformance.test.ts` | (new) The suite over the fake shell and over broken fakes |
| `AGENTS.md` | Add the package to Layout |
| `knip.jsonc` | An entry, only if `pnpm check:unused` needs one |

## Steps

- [x] Add the package with the layout of the existing ones, and the `source` export condition of ADR 0050. The workspace and the dependency rules already cover every folder in `packages/`.
- [x] Write the adapter contract, then the fake shell.
- [x] Write the conformance suite as a function that takes an adapter factory.
- [x] Add tests, TSDoc and the README. No changeset: the gate doesn't accept one that names a private package.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A shell reports a page that needs a login | The result holds the obstacle `login` |
| A shell reports a 403 and no obstacle | The result holds the status alone |
| An obstacle whose kind isn't on the list | The suite fails that shell |
| A shell's login signal carries a cookie's value | The suite fails that shell |
| A listener for the address is removed | It is called no more |
| A fake shell with one broken method | The suite names that method |

## Acceptance criteria

- [x] The contract imports no Node module, browser global or shell library.
- [x] The fake shell passes the suite, and each broken fake fails it.
- [x] No release step publishes this package or asks npm about it. Its tests can still stop a release, because the `pack` job runs the tests of every folder in `packages/`.

## Tests

At least 8 cases over the fake shell and broken fakes, all offline.

## Verification

```sh
pnpm build
pnpm check
pnpm check:todos
pnpm check:links
pnpm check:deps
pnpm check:unused
pnpm check:ids
pnpm typecheck
pnpm test
```

## Docs to update

- `packages/browser-boundary/README.md` and `AGENTS.md` (Layout).
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

No question for the owner is open.

Names that neither a question nor a source above covers are proposals.

`Z5` and `Z6` may need the contract to change. The package becomes public before them, so such a change can break a user. The README says so.

## Implementation Record

`@buildanagent/browser-boundary` holds the contract for browser shells, a fake shell for tests and a suite of 90 cases that every shell must pass. It depends on no other package, and it stays private until `Z4b5`.

**What the owner decided on 2026-12-27:**

1. Two pull requests, so that a mistake on npm can't touch a release of the other six packages.
2. The README warns that the contract will change until real shells exist.
3. The docs list the package, and the landing page stays at six.
4. The obstacles are `login`, `mfa`, `payment`, `captcha` and `oauth`.
5. A shell reports an obstacle with a snapshot too, so a login box that opens later is noticed.
6. Clicking, scrolling and typing ordinary text come in a todo of their own, `Z4b4`.
7. A snapshot is a `PageSnapshot`, a list of elements. Its name no longer says "redacted", because the shell removes nothing.
8. The broker sends the password itself with its expected site, and the shell types nothing if the page's site has changed. For an upload it sends the private copy's path and the site.
9. The shell returns cookie names only, and the app says which name means signed in.
10. An address change carries its `partition`.
11. Every shell offers both profiles, and `kind` is any short name.
12. A caller may pass a `signal`. Any rejection means failed, and its text never holds a typed secret. Error codes come later.
13. The exported names, which follow the research draft and the harness's other suites.

After the first review, the owner also decided:

14. A shell itself refuses to type a password into a page that isn't https, and refuses an expected site that isn't an https origin.
15. A password goes only into a password field.
16. The test tools grow now, although they are public. A scripted page can move by itself, also during a fill. `typed()`, `uploaded()` and `openedExternally()` may return promises, and `dispose` is optional.
17. The names stay without `experimental_`. ADR 0066 and the TypeScript guidelines record the exception, because the README warns that the whole package will change.
18. A shell passes on page content unchanged and marks password fields. Our code removes the passwords.
19. An upload carries the file and the expected site, and no hash, because our code has already checked the file.
20. Everything that can hang can be stopped: the drawer, fills, uploads, `openExternal()` and `readSessionReadySignal()` take a `signal` too. After a stopped fill or upload, nobody knows whether it reached the page.
21. A test page marks which of its elements are file fields, so the suite can tell that a shell uploads into no other button.

**What links this pull request to a release.** The package is `private` at version 0.0.0, so Changesets and the changeset gate skip it. `release.yml` and `release-plan.mjs` name their six packages one by one, and neither changed. One link remains: the release's `pack` job runs the tests of every folder in `packages/`, this one included, as it does for `evals`. A failing test of this package would stop the release of the other six.

### The owner's steps on npm

`Z4b5` needs these five steps, in this order. On 2026-12-27 `npm view @buildanagent/browser-boundary` returned E404, so npm holds nothing yet. Nobody has run the commands below.

1. **Publish a placeholder**, at any time, with an account that may publish under `@buildanagent`. In a new, empty folder, save this as `package.json`:

   ```json
   {
     "name": "@buildanagent/browser-boundary",
     "version": "0.0.0-bootstrap.0",
     "description": "Placeholder only; install 0.1.0 or later.",
     "license": "Apache-2.0 OR MIT",
     "repository": {
       "type": "git",
       "url": "git+https://github.com/laudebugs/buildanagent.git",
       "directory": "packages/browser-boundary"
     }
   }
   ```

   Then run this in that folder:

   ```sh
   npm publish --access public --tag bootstrap
   npm deprecate "@buildanagent/browser-boundary@0.0.0-bootstrap.0" "Placeholder only; install 0.1.0 or later."
   npm view @buildanagent/browser-boundary@0.0.0-bootstrap.0 name version deprecated
   ```

   The last command must show the version and the message.
2. **Add the new `release.yml`** to the branch of `Z4b5`, as the whole file that `Z4b5` hands over. Don't add it to `main` first, because it would then name a package that is still private.
3. **Add the trusted publisher** right before the merge, because it expires after 2 days without a publish. On npmjs.com, open the package's settings and choose GitHub Actions:

   | Field | Value |
   | --- | --- |
   | Organization or user | `laudebugs` |
   | Repository | `buildanagent` |
   | Workflow filename | `release.yml` |
   | Environment name | `release` |
   | Allowed actions | `npm publish` ticked |

4. **Merge the pull request of `Z4b5`.** Its changeset opens the "Version packages" pull request, which merges by itself once its checks pass. That merge publishes all seven packages, and it must happen within the 2 days.
5. **Check the result.** Run this command:

   ```sh
   npm view @buildanagent/browser-boundary@alpha version dist.attestations
   ```

   It must show the new alpha version and a `provenance` entry. If the publisher expired, repeat step 3 and rerun the failed job.

**Choices by the builder, which the owner was not asked about:**

- `VerifiedOrigin.host` is what `new URL(url).host` gives, so it carries a port that isn't the scheme's own. `readSessionReadySignal()` takes such a host, as in the draft.
- The drawer shows the `auth` profile. ADR 0064 already gives that pane the signed-in profile.
- `kind` has 1 to 64 characters, and nothing else limits it.
- `cookieNames` includes `HttpOnly` cookies, because a sign-in cookie often is one.
- The signal may hold no field besides `cookieNames`.
- A `ref` is unique in its snapshot and holds until its profile loads a page again, the same address included. Another snapshot leaves it valid.
- The report of the suite has `passed` and `failed`, and no `skipped`, because a shell must do everything.
- Each case fails 10 seconds after its shell is made, so a method that never settles can't hold up the suite. `dispose` gets 10 seconds of its own, and a `dispose` that rejects fails its case.
- The suite waits up to 5 seconds for something that must arrive, and 50 ms before it concludes that nothing did.
- An upload follows the same https rule as a fill. A shell refuses one for a heading, or for a button that isn't a file field.
- `site` is compared as an exact text, so `https://shop.example/` with a slash is refused.
- A call whose `signal` has aborted before it starts does nothing and rejects.
- `cookieNames` holds what the profile would send to the host, so a parent domain's cookie counts.
- The mark for file fields is `FakePage.fileFields`, a list of accessible names. Only an element with the role `button` counts, which browsers give a file field.
- `FakePage` gained `movesTo`, `movesDuringFill` and `needsCookie`. The last one lets a case see that a sign-in stays out of `public`.
- The fake refuses a `maxNodes` that is negative or no whole number, and a page that moves by itself more than 20 times.
- The fake ignores the port for cookies, as browsers do.
- The suite fails a setup whose `servePage()` ignores `neverLoads` or `movesDuringFill`, because those cases would test nothing.
- The README lists what the suite can't check.
- `FakeShell` throws plain errors, and rejects for an address that no page is scripted for.
- The docs list the package on their "Packages and entry points" page only. Its API reference, guides and changelog page come with `Z4b5`, because each of them tells readers to install it.

**Left for later:**

- The contract compares the site of the whole page. It says nothing about a field in a frame from another site, so `Z4b3` now asks the owner, and the README tells readers not to fill one.
- `Z4b5` is a new todo for the second pull request.

**Changed besides the target files:** `scripts/package-docs.mjs` no longer asks a private package for guides and a snippet. The pack test still checks the six published packages by name. `.jscpd.json` covers the new folder.

**Tests:** The fake shell passes all 90 cases, and so does a second shell in `test/own-shell.ts`, built unlike the fake, in six correct variants. Each broken shell in `conformance.test.ts` fails the case that must catch its mistake, and all 24 of the first review's are among them. Removing a rule from the fake shell, such as the check of the site or of a `signal`, makes a test fail. Everything runs offline.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b1`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b1`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

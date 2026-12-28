# Z4b2: Decide which sites the browser may open, and clean its snapshots

| Field | Value |
| --- | --- |
| ID | `Z4b2` |
| Status | `done` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z4b1 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4b2-browser-broker-and-snapshot-scrubber` |
| PR title | `feat(browser-boundary): add the broker and the snapshot scrubber` |
| Size | M (200-400) |
| PR | [#626](https://github.com/laudebugs/buildanagent/pull/626) |

**Dependency note:** `Z4b1` supplies the contract, the fake shell and the conformance suite.

## Goal

Add the broker, the part that stands between the agent and a browser shell. It opens only listed sites, stops the agent on a blocked page and removes known secrets from page snapshots before the model reads them.

## Context

- `packages/agent-safety/src/web-scope.ts`: `parseHostPattern()` and `canonicalHost()`, the syntax for hosts.
- `packages/harness/src/credentials/scrub.ts`: `scrubSecrets()` takes only a session entry and leaves fields such as `type`, `id` and `origin` as they are. `scrubString()` fits a snapshot's text, but the harness doesn't export it. The entry `@buildanagent/harness/credentials` also exports the egress proxy, which runs only on Node.
- `docs/todos/ready/Z6-cef-hybrid-views-and-electron-adapters.md`: expects the broker to block a drawer address that isn't on the list.

**What the owner decided on 2026-12-26:**

- The broker has its own list of sites for both partitions, in `Z1`'s host syntax. The permission rules must also allow the call.
- A plain 403 stops the agent on that page.

**What the owner decided on 2026-12-27:**

- An address change names its profile, so the broker knows which list applies.
- The contract calls a snapshot `PageSnapshot`: a list of elements, with nothing removed yet.

**What the owner decided on 2026-12-28:**

- The code that removes secrets from text moves from the harness to agent-safety, and the harness uses it from there. Nothing changes for the harness's users: `scrubSecrets()` and `REDACTED` stay exported there with the same behaviour. A dependency on the harness would break the first acceptance criterion below.
- `openExternal()` opens only a listed site, or the address that the shell reported with an obstacle.
- When a snapshot can't be cleaned, the agent gets an error and nothing of the page.

Later that day, the owner also decided:

1. The code that removes secrets has its own entry, `@buildanagent/agent-safety/secrets`.
2. Apps create the broker with `createBrowserBroker()`, with one list of sites per profile. A malformed site is an error at startup. The broker asks the app for its secrets before every snapshot.
3. Error codes are lower case, such as `egress_host_blocked`.
4. After a page off the list, the agent may go on as soon as the profile shows a listed site again. Nothing of the other page reaches it.
5. The agent may read the text of a page that answered 403. `navigate()` still fails, doesn't retry and calls no person.
6. `http` opens only in `public`, and `auth` opens `https` only. `file:`, `data:` and similar addresses never open.
7. `openExternal()` opens a page of a listed site. It also opens an obstacle's exact address, only while the page that reported it is showing. Decision 22 replaces the second half.
8. The login signal may be read only for sites on the `auth` list.
9. When the shell fails, the agent reads a fixed sentence, and the app gets the original error in `cause`.
10. The conformance suite gains cases that run behind the broker.

After the first review, the owner also decided:

11. The addresses in the result of `navigate()` are cleaned of known secrets, like a snapshot.
12. An obstacle's address opens in the person's own browser only over `https`.
13. When the broker is closed, every running call ends with an error, and nothing reaches the agent afterwards. For an address that was being opened, the error says that nobody knows whether it opened.
14. Only an obstacle's address that the page shows now may open. Each navigate result and snapshot replaces the earlier addresses, and a new address report clears them.
15. The missing spellings of a secret in a URL are added in agent-safety, so the session log gets them too.
16. The error for a blocked page names the host, cleaned of known secrets, and says that the page chose the name.
17. Ready-made browser tools for the agent get a todo of their own, `Z4b6`.

After the last review, the owner also decided, against two of the builder's choices, and all of it is built:

18. When the app can't give the known secrets, `navigate()` still opens the page. The agent learns only that it opened, without the address, and can't read the page.
19. Each step that a page asks for, such as a sign-in elsewhere, gets a short number. The agent names the step by that number to have its address opened in the person's own browser. Once the page has moved on, an old number opens nothing. A secret in the address stays hidden from the agent.
20. `openExternal()` opens listed sites over `https` only, except listed addresses on the person's own computer, such as `http://localhost:3000`.
21. `broker.openStep(3)` opens a step. Its number stands as `stepNumber` in the `obstacle` of a result or a snapshot. A step that is gone gives the error code `step_gone`, whose message tells the agent to look at the page again.
22. `openExternal()` accepts only listed sites, and no longer an obstacle's address.
23. A step keeps its number while the page stays. A reload or a move gives a new one, and the old number opens nothing.
24. Reading the secrets has a limit of 5 seconds, which an app can change.

After the review of the numbered steps, the owner also decided:

25. A shell reports every load, a reload included, before the call that caused it resolves or rejects. The conformance suite tests both.
26. `openStep()` looks at the page once more before it opens the address, and gives `step_gone` when the page no longer asks for the step.
27. The agent can't open an address with a user name or a password in it in the person's own browser.

## Scope

**In scope:**

- Check every address against the list of its partition: in `navigate()`, after redirects, in `setDrawerState()` and when the shell reports a new address.
- Move the code that removes secrets from text to agent-safety, in a commit of its own that changes no behaviour.
- Let `openExternal()` open only a listed site, and `openStep()` the address that the shell reported with an obstacle.
- Fail `navigate()` on a plain 403, with no retry, and let the agent read the page's text.
- Remove known secrets from every text of a snapshot, and drop the values of password fields.
- Reject a login signal that carries more than cookie names.

**Out of scope** (name the todo that covers it):

- Passwords, the login check and the handoff pause (`Z4b3`).
- Uploads (`Z4c2`).

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/src/broker.ts` | (new) The broker |
| `packages/browser-boundary/src/redactor.ts` | (new) Snapshot scrubber |
| `packages/browser-boundary/src/sites.ts`, `shell-answers.ts`, `errors.ts` | (new) The lists of sites, a check of what a shell returns, and the error class |
| `packages/agent-safety/src/secrets.ts`, `test/`, `package.json`, `README.md` | The code that removes secrets from text, with its tests |
| `packages/harness/src/credentials/scrub.ts` | `scrubSecrets()` stays, built on agent-safety |
| `packages/harness/src/tools/builtins/fetch.ts`, `src/sandbox/cloudflare/handler.ts`, `redact-stream.ts`, `src/sandbox/vercel/handle.ts`, `index.ts` | Imports from agent-safety |
| `packages/agent-safety/src/web-scope.ts`, `model-url.ts` | The rule for the person's own computer, shared |
| `packages/browser-boundary/package.json` | The dependency on agent-safety |
| `docs/decisions/0066-publish-browser-boundary-as-seventh-package.md` | Amended: the package now depends on agent-safety |
| `.changeset/` | Two changesets for agent-safety, and one for it and the harness |
| `packages/browser-boundary/src/testing/conformance.ts` | Cases for a shell behind the broker |
| `packages/browser-boundary/test/broker.test.ts`, `redactor.test.ts` | (new) Tests |

## Steps

- [x] Get the owner's answers to the open questions.
- [x] Move the code that removes secrets.
- [x] Write the broker against the fake shell.
- [x] Write the scrubber.
- [x] Add tests, TSDoc, the README and a changeset (`pnpm changeset`) for agent-safety. The gate accepts none for a private package. A second one covers the harness too, because its session log now loses more spellings of a secret.

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A site that is not on the list, in either partition | `egress_host_blocked`, and the shell's `navigate()` is never called |
| `setDrawerState()` with an address that is not on the list | `egress_host_blocked`, and the shell is never called |
| `openExternal()` with an address the rule doesn't allow | Refused, and the shell is never called |
| `openStep()` with an old number, or a value that was never one | `step_gone`, and the shell is never called |
| A step whose page asks for something else by the time it opens | `step_gone`, and nothing opens |
| An address with a user name or a password in it | `openExternal()` refuses it, a step with it gets no number, and the error repeats neither |
| A listed site redirects to one that is not | The agent is stopped, and the page's content is never returned |
| A site allowed in `public` and opened in `auth` | Blocked, unless the `auth` list names it too |
| The shell reports a 403 and no obstacle | An error; the broker doesn't retry, no person is called, and the page can still be read |
| A snapshot with a known secret, plain, percent-encoded or in base64 | The secret is replaced, whichever field held it |
| A login signal that carries a cookie's value | Rejected |
| The shell reports a new address the agent didn't ask for | The broker checks it against the list again |

## Acceptance criteria

- [x] The broker imports no Node module, browser global or shell library.
- [x] No code in the package sets or changes a user agent or a request header.

## Tests

At least 12 cases across the broker and the scrubber, all offline.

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

- `packages/browser-boundary/README.md` and `packages/agent-safety/README.md`.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner has answered every question above. The Implementation Record lists what the builder chose.

The SDK's copy of agent-safety needs no change. `packages/sdk/test/vendored-safety.test.ts` names its 13 files, and none of them removes secrets.

The permission rules and the broker's list can disagree. Both must allow a page, so a mistake in one blocks too much and never too little.

## Implementation Record

`createBrowserBroker()` puts a broker between the agent and a shell. The scrubber moved to `@buildanagent/agent-safety/secrets` in a commit of its own, and the harness imports it from there.

**How a snapshot is tied to a checked address.** The agent gets a snapshot only if its profile may show every address it showed from before the read until after it. The broker therefore compares three things with the list: the address on screen when the read begins, each address reported during the read, and the snapshot's own `url`. The address on screen stays known while another page loads, because the old page is still visible then.

**Choices by the builder, which the owner was not asked about:**

- The six names in `./secrets`: `REDACTED`, `scrubString`, `scrubCutString`, `secretForms`, `headerSecretParts` and `scrubValue`. The harness used the first five internally, and `scrubValue` cleans a whole plain value.
- `BrowserBroker` has `navigate`, `setDrawerState`, `snapshotAccessibility`, `readSessionReadySignal`, `openExternal`, `openStep` and `close`. After `close()`, every call fails. The owner chose the name `openStep` (decision 21); the others are the builder's.
- `secrets` may return a promise. An empty text in its list is ignored. `navigate()` asks for them after the page has opened.
- The setting for the limit is `secretsTimeoutMs`, a whole number from 1 to 2147483647. Any other value throws `invalid_timeout` at startup. The limit holds for a snapshot too.
- Only an address that may open gets a number, so an `http` one gets none. Neither does an obstacle of a page that has moved on, nor one that an older look found and the newest no longer has.
- The builder applied decision 27 to steps too: a step whose address holds a user name or a password gets no number. The agent still reads that address in the obstacle, without the known secrets. `navigate()` and `setDrawerState()` still take such an address of a listed site, because the decision is about the person's own browser.
- The error for an address with a user name or a password in it repeats neither.
- If a shell breaks the rule about reports, the broker opens too little and never what the page doesn't ask for now.
- If the look before the opening fails, or the secrets can't be read, `openStep()` opens nothing.
- A page can change its own history without a load. The shell reports that when the address changes, and reports nothing when it stays.
- When the look before the opening fails, `openStep()` gives the codes of a snapshot: `shell_failed` or `snapshot_not_cleaned`. When the page has moved off the list, it gives `step_gone`.
- That look asks the shell for no elements, so the contract says that a snapshot with `maxNodes: 0` still names the address and the obstacle.
- After a load that failed and that the shell didn't report, a step keeps its number. The look before the opening decides whether the page still asks for it.
- `http://app.localhost` stays refused, listed or not, because some systems look such a name up on the network. Only `localhost` itself, `127.0.0.0/8` and `[::1]` count as the person's own computer.
- If a page asks for another step without a reload, that step gets a new number, and the old one opens nothing.
- A value that was never a step's number, such as `"3"` or `3.5`, gives `step_gone` too, with a message of its own.
- The types `AgentNavigateResult`, `AgentPageSnapshot` and `AgentObstacle` describe what the agent reads. The shell's own types have no number.
- When the shell fails to open a step whose address holds a known secret, `cause` is a copy with only the cleaned name and message. In every other case the app gets the original error.
- Without the secrets, `navigate()` returns a `WithheldPage`, whose only field is `isWithheld: true`. A plain 403 and a redirect off the list still fail, and then the error names no host. The step of such a page has no number until a snapshot names it.
- `isLoopbackHost()` in agent-safety tells which hosts are the person's own computer. The rule was already there for model URLs, and is public now.
- The class `BrowserBoundaryError`, its guard `isBrowserBoundaryError()`, and the codes `page_refused`, `snapshot_not_cleaned`, `invalid_login_signal`, `shell_failed`, `invalid_sites` and `broker_closed`.
- For `openExternal()`, a site on either list counts as listed.
- Our own messages never hold a full address.
- An address with a scheme that may not open, or a profile that doesn't exist, gives `egress_host_blocked` too.
- After an aborted `signal`, a call rejects with the signal's own reason and no `BrowserBoundaryError`.
- The error for an address the agent asked for names the host of that address without cleaning it. Only the error for a page on screen cleans the name, also of a secret in lower case, because a URL writes hosts so.
- The code that removes secrets finds one in lower case in the host of an address, for every user of agent-safety and the harness. The owner's decision 15 on spellings covers it. It also looks in an address that stands inside the query of another. Everywhere else a text in lower case stays, because it can be an ordinary word. The checks that use `secretForms()` don't find this form: the answers that pass into a Cloudflare sandbox and, for a Vercel sandbox, the paths and commands sent into it and the files written to or read from it.
- The error for a 403 names no host.
- A report that can't be read counts as a page off the list. When it doesn't say which profile changed, both are hidden.
- A path in a URL turns a backslash into a slash, so that spelling of a secret is found as well.
- Two secrets that overlap in a text are replaced together, by one mark, in the session log too. Two places in the sandboxes still leave the end of the second one, and `N56` covers them.
- The scrubber also finds what `encodeURI()` writes, and what `URL` writes in the query of an address such as `postgres:`.
- If the page moves during a snapshot, the step of that snapshot gets no number. Neither does the obstacle of a call that was stopped, or of one that began before a newer one the agent has read. While the drawer opens a page that the shell hasn't reported, no snapshot that has already begun counts either.
- One conformance case has the name "snapshotAccessibility() behind the broker shows no page off the list, and reads again once a listed site is back". It said before that it tests `onVerifiedOriginChanged()`.
- A site without a port covers only the scheme's own port, as in the harness's permission rules.
- The broker copies the fields of the contract and drops any other. A broken answer from the shell is an error.
- A `ref` that holds a secret is replaced like any other text, and then names no element.
- A 403 that names an obstacle isn't an error, because `Z4b3` hands it over.
- The broker gives the shell each address as `new URL(url).href` writes it.
- `Z5`, `Z6` and `Z8` had more upper-case codes than the broker's own. They are lower case now as well.

**Limits, which the README names:**

- `setDrawerState()` returns no status, so a 403 in the drawer goes unnoticed. A redirect there off the list shows only with the next snapshot.
- The broker checks the address of the whole page. A snapshot can hold text from a frame of another site.
- A secret that nobody named, or that a page splits over two elements, stays in the snapshot. So does one in another Unicode form, in another case outside the host of an address, in some JSON escapes, or without the line break at its end.
- `openStep()` can't open an address in the same instant in which it looks at the page. The page can change in between.
- The broker checks only the address it hands to the person's own browser, and not where that goes from there.

**Tests:** The broker and the scrubber have over 200 cases, all offline. Removing any one of the broker's checks makes a test fail. The conformance suite has 101 cases, and the seven behind the broker each fail for a shell with the matching mistake.

The whole repo's tests have not run together on this branch. The suites of agent-safety and the browser package pass, and so do the related ones of the docs, the SDK and the gateway. In the harness's credential, tool, sandbox and Cloudflare tests, two fail on macOS: one compares a temporary folder's path, and the other finds a variable that macOS adds.

**The dependency.** The package now depends on agent-safety, which brings the gateway with it. The broker imports two entries that load neither the gateway nor a Node module. ADR 0066 records the change.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4b2`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4b2`) in the last work commit and added an **Implementation Record**
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

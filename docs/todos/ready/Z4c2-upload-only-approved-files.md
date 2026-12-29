# Z4c2: Upload only a file that a person approved

| Field | Value |
| --- | --- |
| ID | `Z4c2` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-2-shell-agnostic-browser-boundary-cef-156-hybrid-primary-chrome-side-panel-optional) |
| Depends on | Z2, Z4b2 |
| ADRs | [0064](../../decisions/0064-shell-agnostic-browser-boundary-for-chrome-cef-and-electron.md) |
| Branch | `todo/Z4c2-upload-only-approved-files` |
| PR title | `feat(browser-boundary): upload only files on an approved card` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z2` put a file's fingerprint on the approval card, and `Z4b2` supplies the broker.

## Goal

Stop an agent from sending the wrong file to a website. A person approves a card that carries the file's SHA-256, and the broker uploads only a file with that fingerprint. It checks and uploads a private copy, so nobody can swap the file in between.

## Context

- `packages/agent-safety/src/card-hygiene.ts` (from `Z2`): the `artifactSha256` field.
- `packages/sdk/src/tools/types.ts`: `ToolContext`, which tells a tool nothing about the card today.
- [Chromium desktop browser shells and CEF](../../research/security-boundary/chromium-browser-shells-and-cef.md): uploads through CDP `DOM.setFileInputFiles`.

**What the owner decided on 2026-12-26:**

- The file must match the `artifactSha256` on the approved card.
- The broker checks a private copy and uploads that copy.

**What the owner decided on 2026-12-28:**

- An approved file may go into a form in a frame. The approval card names the site that really gets the file, and the page and every frame around the form must be on the `auth` list, as for passwords.

Since `Z4b3`, an upload names the site of the field's own frame and every site around it, and the shell compares them all.

## Scope

**In scope:**

- Take the expected fingerprint from the approved card, never from the tool's input.
- Copy the file to a folder only this process can read, fingerprint the copy, and hand the copy's path to the shell.
- Delete the copy when the upload ends, and at the next start if the process died.
- Refuse an upload with no approved card, such as one that a lease or an allow rule let through.

**Out of scope** (name the todo that covers it):

- Choosing the file and building the card, which the app does.
- The shells' own upload code (`Z5`, `Z6`).

## Target files

| File | Change |
| --- | --- |
| `packages/browser-boundary/src/broker.ts` | The upload and its checks |
| `packages/browser-boundary/src/artifact-copy.ts` | (new) Node-only private copy, exported from `./node` |
| `packages/browser-boundary/src/node.ts`, `package.json` | The Node-only `./node` entry, unless `Z4c1` already added it |
| `packages/gateway/test/portability.test.ts` | List `browser-boundary/artifact-copy.ts` in `nodeOnlyFiles` |
| `packages/sdk/src/tools/types.ts`, `packages/sdk/src/tools/pipeline.ts`, `packages/sdk/src/resume.ts`, `packages/harness/src/session/runner.ts` | Give a tool the approved card, if the owner chooses option A below |
| `packages/browser-boundary/src/testing/conformance.ts`, `packages/browser-boundary/src/testing/fake-shell.ts` | Upload cases for every shell |
| `packages/browser-boundary/test/upload.test.ts` | (new) Tests |

## Steps

- [ ] Get the owner's answers to the questions marked **before the start** below.
- [ ] Give the broker the approved card.
- [ ] Write the private copy, with the swap test first.
- [ ] Add upload cases to the conformance suite.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| The file's fingerprint differs from the card's | `artifact_sha256_mismatch`, and the shell is never called |
| The agent passes a fingerprint of its own | Ignored; only the card counts |
| The call ran without an approved card, under a lease or an allow rule | `unapproved_upload_artifact` |
| A sticky allowance covers a second upload with the same card | As the owner chooses below |
| The file is swapped after the check | The approved copy is uploaded |
| The path is a symbolic link to another file | The copy holds that file's bytes, which don't match the card |
| A path to `~/.ssh/id_rsa` | Refused, because no card holds its fingerprint |
| A form in a frame whose site is the one on the card, on a listed page | The file is uploaded |
| A form in a frame from a site that the card doesn't name | Refused, and the shell is never called |
| A form in a frame, with a site around it off the list | Refused, and the shell is never called |
| An upload in the `public` partition | `auth_partition_required` |
| The upload fails | The copy is deleted |

## Acceptance criteria

- [ ] No input the model writes can change which fingerprint is accepted.
- [ ] The bytes the shell receives are the bytes that were fingerprinted.
- [ ] No copy is left after a finished or failed upload.

## Tests

At least 10 cases with real temporary files and the fake shell.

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

- `packages/browser-boundary/README.md`, and the SDK's README if `ToolContext` changes.
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

The owner decides each question below.

- **Before the start: how does the broker learn which card was approved?** A: the run puts the verified card on `ToolContext` for the one call it covers, which adds a field to the SDK. B: the app passes a function that reads the approval from the session log, so each app must get it right. Recommendation: A.
- **Before the start: may a sticky allowance with the same card upload the same file again?** `Z2`'s decision 44 lets a sticky allowance cover a later call while the card is the same, and the same card means the same file. A: yes, so a person who chose "allow for this session" isn't asked again. B: no, so each upload needs its own approval, which contradicts what a sticky allowance means elsewhere. Recommendation: A, since the card also names the target.

**Proposed defaults, which the owner has not decided:**

- The private copy lives in a new folder with access for the owner only, inside the system's temporary folder. An app may name another place.

Names that neither a question nor a source above covers are proposals.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z4c2`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z4c2`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description

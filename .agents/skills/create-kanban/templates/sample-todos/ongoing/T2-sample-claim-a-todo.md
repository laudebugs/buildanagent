# T2: Sample: claim a todo and finish it

<!-- SAMPLE. Delete the three sample todos (T1, T2, D1) when you add your own. -->

| Field | Value |
| --- | --- |
| ID | `T2` |
| Status | `ongoing` |
| Plan | None |
| Depends on | [T1](../done/T1-sample-set-up-the-board.md) |
| Size | M (a few hours) |
| Claimed by | Sample[00000000] |

## Goal

This sample shows a claimed todo: its file sits in `ongoing/` and **Claimed by** names who works on it. The board shows it in the In progress column with the claimant.

## Context

On a real todo, the first commit of its branch moves the file to `ongoing/` and sets **Claimed by**. The last commit moves it to `done/` and resets the row to `None`.

## Scope

**In scope**

- Showing a claimed todo.

## Tasks

- [x] Move the file to `ongoing/`
- [ ] Do the work
- [ ] Move the file to `done/`

## Acceptance criteria

- [ ] The board lists this todo under In progress

## Risks and open questions

None.

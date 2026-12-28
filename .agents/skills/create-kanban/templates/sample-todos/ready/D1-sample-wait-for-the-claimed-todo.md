# D1: Sample: a todo that waits for another

<!-- SAMPLE. Delete the three sample todos (T1, T2, D1) when you add your own. -->

| Field | Value |
| --- | --- |
| ID | `D1` |
| Status | `ready` |
| Plan | None |
| Depends on | [T2](../ongoing/T2-sample-claim-a-todo.md) |
| Size | S (one sitting) |
| Claimed by | None |

## Goal

This sample shows a todo that cannot start yet, because T2 is not done. The board shows it under Waiting on others, and as an arrow from T2 on the Relationships tab.

## Context

When T2 moves to `done/`, this todo becomes startable.

## Scope

**In scope**

- Showing a dependency.

## Tasks

- [ ] Wait for T2

## Acceptance criteria

- [ ] The Relationships tab draws an arrow from T2 to D1

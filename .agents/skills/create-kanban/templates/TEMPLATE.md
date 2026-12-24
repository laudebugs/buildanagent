# <ID>: <Title>

<!--
Copy this file to docs/todos/ready/<ID>-<kebab-slug>.md (for example T1-set-up-the-build.md).
The ID must match idPattern in docs/todos/board.config.json, and the file name must start with it.
One todo is one branch and one reviewable change. If the work is bigger than that, split it (T3a, T3b) and chain the parts
with "Depends on". Keep the section order; write "None" for a section that does not apply.
The table is read by the scripts: keep the row names, and keep one row per line.
-->

| Field | Value |
| --- | --- |
| ID | `<ID>` |
| Status | `ready` (must match the folder: `ready`, `ongoing` or `done`) |
| Plan | <link to the plan, spec or issue this todo comes from; or "None"> |
| Depends on | <IDs of the todos that must be done first, each as a Markdown link to its file (the index script keeps the folder in the link current), or just the IDs; or "None"> |
| Size | S (one sitting) \| M (a few hours) \| L (a day: split it if you can) |
| Claimed by | None |

## Goal

One paragraph: what this todo delivers and why it matters now.

## Context

The plans, notes, decisions and sources to read first, with one line on why each matters.

## Scope

**In scope**

- ...

**Out of scope** (and which todo covers it)

- ...

## Tasks

A checklist detailed enough that someone new to the project could do the work in order.

- [ ] ...

## Acceptance criteria

Observable, checkable conditions: files that must exist, commands that must pass, numbers that must be met.

- [ ] ...

## Tests

Which checks to add or run, and where they live.

## Docs to update

The plan, the README, the working agreement, the changelog.

## Risks and open questions

What could go wrong, what is unknown, and who decides. A question that only the owner can answer goes into
docs/todos/owner-decisions.json (if the project uses it), and this section names its id.

## Outcome

Fill in when the todo is done: what was delivered, what differs from the plan, and what follows.

## Definition of done

- [ ] Claimed: the first commit moved this file `ready/` -> `ongoing/`, set Status to `ongoing`, and set **Claimed by** to this session or person
- [ ] The tasks and the acceptance criteria above are checked off
- [ ] The project's checks (tests, lint, build) pass
- [ ] Released: the last work commit set Status to `done`, moved this file `ongoing/` -> `done/`, and reset **Claimed by** to "None"

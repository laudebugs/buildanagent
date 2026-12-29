---
"@buildanagent/harness": patch
---

Fixed: some providers number the calls of each step from zero, so a later step's call can have the id of an earlier one. A call like that is now handled like any other:

- While it waits for a person, `pending()` lists it. Before, it was left out, so nobody could answer it.
- After a crash cut it off, the next turn gives it a result. If the call may have changed something, that result says that the outcome is unknown. Before, the call got no result at all.
- An answer for the whole session or run covers later calls only once its own call has run. A later call with the same id no longer counts as that call.
- When a run fails before the call starts, its result says that it never ran. Before, a question that an earlier call with the same id had left open could make it read as unknown.

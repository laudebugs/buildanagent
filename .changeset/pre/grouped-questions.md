---
"@buildanagent/harness": patch
---

A grouped `allow` no longer reaches a question. When one of two identical calls had already run and asked the person something, `resolve()` with `group: true` wrote the other call's `allow` as the answer to that question. An approval and a question are now never one group, and one text still answers identical questions. Questions worded differently no longer share an answer: `group: true` leaves the other one waiting, and `group: "named"` now refuses two questions worded differently.

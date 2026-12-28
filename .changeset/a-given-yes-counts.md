---
"@buildanagent/harness": patch
---

Let a person's yes count under `interactive: false`. When a hook asked about a call and stopped asking after the yes, a resumed turn or call of your own code was refused with "nobody can be asked". The approved call now runs, unless a rule, a hook, a lease or the host callback forbids it.

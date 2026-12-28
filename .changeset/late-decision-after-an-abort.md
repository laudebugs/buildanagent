---
"@buildanagent/harness": patch
---

Fixed: aborting a turn while policy was still deciding a call could make the next turn fail with a conflict, because the late decision was still written to the session's log. Once a turn has ended, nothing more of it is logged now, and a lease that counted the call gets its count back.

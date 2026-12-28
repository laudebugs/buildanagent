---
"@buildanagent/harness": patch
---

Fixed: a sandbox rerun that a person approved took a count from the lease that covers the call. With `interactive: false`, the rerun was refused when no rule covered it. The person's yes now counts for both, as it does for other calls. A deny rule still stops the rerun.

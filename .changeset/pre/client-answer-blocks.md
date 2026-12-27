---
"@buildanagent/harness": patch
---

Fixed: a client's answer to `tool/call` whose content holds something other than text and images ended the turn with an error. The model now gets an error result and the turn goes on, as for any other answer that is not a tool result.

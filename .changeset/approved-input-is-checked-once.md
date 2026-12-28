---
"@buildanagent/sdk": patch
---

Fixed: under `blockingApprovals()`, an input that a gate put in place went through the tool's schema twice. A schema that changes its input, such as one that doubles an amount, then ran the call with another input than the person had approved. The call now runs with exactly the approved input.

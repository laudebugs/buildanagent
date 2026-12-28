---
"@buildanagent/agent-safety": minor
"@buildanagent/harness": minor
---

Fix: known secrets are now removed from addresses in more spellings. The new ones are `+` for a space, what `URL` and `URLSearchParams` write, and escapes in lower case, such as `%2f`. Until now, only what `encodeURIComponent()` writes was found. This changes what `scrubSecrets()` in the harness and `scrubString()` in `@buildanagent/agent-safety/secrets` replace, so your session log can hold `[REDACTED]` where it held a secret before. The harness's `fetch` tool and its Cloudflare and Vercel sandboxes look for these spellings too.

Fix: two secrets that overlap in a text are now removed together. Before, the end of the second one stayed.

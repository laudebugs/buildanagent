---
"@buildanagent/agent-safety": minor
"@buildanagent/harness": minor
---

Fix: known secrets are now removed from addresses in more spellings. The new ones are `+` for a space, escapes in lower case such as `%2f`, and what `encodeURI()`, `URLSearchParams` and `URL` write in a path, a query, a fragment, a user name and a password. So the password in `postgres://app:p%40ss&word%3D1@db.example` is found too. Until now, only what `encodeURIComponent()` writes was found. This changes what `scrubSecrets()` in the harness and `scrubString()` in `@buildanagent/agent-safety/secrets` replace, so your session log can hold `[REDACTED]` where it held a secret before. The harness's `fetch` tool and its Cloudflare and Vercel sandboxes look for these spellings too.

Fix: the same functions now find a secret in lower case in the host of an address, because a URL writes its host so. The secret `SeCrEt123` is found in `https://secret123.shop.example`, and also when that address stands inside the query of another one. Everywhere else, a text in lower case stays, because it can be an ordinary word. The checks that use `secretForms()` don't find this form: the body of an answer that the harness passes into a Cloudflare sandbox and, for a Vercel sandbox, the paths and commands sent into it and the files written to or read from it.

Fix: `scrubString()`, `scrubCutString()`, `scrubValue()` and the harness's `scrubSecrets()` now remove two secrets that overlap in a text together. Before, the end of the second one stayed. Two places still leave it: the body of an answer that the harness passes into a Cloudflare sandbox, and a file that `readFile()` reads from a Vercel sandbox.

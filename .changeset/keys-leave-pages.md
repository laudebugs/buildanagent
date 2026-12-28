---
"@buildanagent/agent-safety": minor
---

New: `@buildanagent/agent-safety/secrets` removes known secrets from text. `scrubString(text, secrets)` replaces each secret with `[REDACTED]`, whether it stands as written, percent-encoded, escaped inside JSON or in base64. `scrubValue(value, secrets)` does the same in every string and key of a plain value. The entry imports nothing and runs anywhere Web Crypto does. The code comes from the harness, which now uses it from here, and `scrubSecrets()` keeps its name and signature.

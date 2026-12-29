---
"@buildanagent/harness": minor
---

Breaking Changes: the E2B sandbox backend now needs `e2b` 2.68.0, and a custom `sdk` object needs `Secret.getInfo()`.

- **If you use `e2bSandbox()`**, install `e2b` 2.68.0 exactly, in the same step as the harness. With any other version, npm stops with a peer conflict and pnpm warns. The earlier peer, `e2b` 2.63.0, brings tar 7, which has known security problems in how it unpacks archives.
- **If you pass your own `sdk`**, add `Secret.getInfo(name, options)`. It resolves with `{ randomizedPlaceholder: false }` for a secret whose name resolves to it, and rejects with an error named `SecretNotFoundError` for a missing one. The backend no longer calls `Secret.exists()`, so `E2BSecretApi` no longer has it. Without `getInfo()`, `provision()` and `resume()` throw a `SandboxUnavailableError`.
- **If a secret was created with `randomizedPlaceholder: true`**, an option new in this `e2b`, destroy it and create it again without the option. Such a secret can't be reached by its name, so requests would have gone out without the credential. `provision()` and `resume()` now refuse it with a `SandboxSecretUnresolvedError`.

When E2B doesn't say which kind a secret is, the sandbox starts and the backend warns, because requests could go out without the credential. The warning goes to `console.warn`, or to the new `warn` option of `e2bSandbox()`.

An existing lockfile can also still hold the older cross-spawn and node-forge that the harness reaches through its dependencies. The version ranges that ask for them already allow the fixed releases, so update to cross-spawn 7.1.1 or later (on 7.x) and node-forge 1.5.0 or later.

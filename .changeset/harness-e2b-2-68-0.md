---
"@buildanagent/harness": patch
---

The E2B sandbox backend now runs on `e2b` 2.68.0, and the optional peer names exactly that release. `e2b` 2.63.0 brings tar 7, which has known security problems in how it unpacks archives. If you use `e2bSandbox()`, install `e2b` 2.68.0 exactly, in the same step as the harness: with any other version npm stops with a peer conflict and pnpm warns.

Provisioning now also refuses an E2B secret that was created with `randomizedPlaceholder: true`, an option new in this `e2b`. Such a secret can't be reached by its name, so requests would have gone out without the credential. The error is a `SandboxSecretUnresolvedError`. A custom `sdk` object needs `Secret.getInfo()` as well.

An existing lockfile can also still hold the older cross-spawn and node-forge that the harness reaches through its dependencies. Both ranges already allow the fixed releases, so update them to cross-spawn 7.1.1 or later (on 7.x) and node-forge 1.5.0 or later.

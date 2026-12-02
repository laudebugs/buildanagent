---
"@buildanagent/gateway": patch
"@buildanagent/sdk": patch
"@buildanagent/agent-safety": patch
"@buildanagent/protocol": patch
"@buildanagent/harness": patch
"@buildanagent/cli": patch
---

Ship each package's guides inside the package, so a coding agent can read the docs of the installed version from `node_modules`. Each tarball gains a `docs/` folder: `docs/INDEX.md` names the package and version and lists the guides, `docs/guides/` holds the docs site's pages for the package as Markdown, and `docs/agents-snippet.md` holds a short `AGENTS.md` snippet for your repository. `llms.txt` now links the index, the snippet and the guides. No API changes.

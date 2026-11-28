---
"@buildanagent/harness": minor
---

Add `@buildanagent/harness/sandbox/cloudflare`, a sandbox backend that runs each sandbox in a Cloudflare Durable Object's container. `cloudflareSandbox()` starts the container with internet off and registers an outbound intercept for exactly the policy's hosts, or `*` targets once they pass 64. Your Worker's egress handler, `cloudflareEgressFetch()`, forwards only when a request's protocol and URL host are allowed, refuses addresses and internal names, and never follows a redirect. A failed CA trust step destroys the container, and every command gets `NODE_EXTRA_CA_CERTS` and `REQUESTS_CA_BUNDLE`. A header route adds its credential from a Worker secret, only as an opt-in.

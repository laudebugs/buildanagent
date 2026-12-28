import assert from "node:assert/strict";
import { isLoopbackHost } from "@buildanagent/agent-safety";
import { test } from "vitest";

test("only localhost, 127.0.0.0/8 and [::1] are the computer itself", () => {
  const own = ["http://localhost:3000", "http://127.0.0.1", "http://127.1", "http://127.255.0.9", "http://[0::1]"];
  for (const url of own) assert.ok(isLoopbackHost(new URL(url).hostname), url);
  const others = [
    "app.localhost",
    "localhost.example",
    "127.0.0.1.example",
    "my-localhost",
    "0.0.0.0",
    "192.168.0.1",
    "[::2]",
    "",
  ];
  for (const host of others) assert.ok(!isLoopbackHost(host), host);
});

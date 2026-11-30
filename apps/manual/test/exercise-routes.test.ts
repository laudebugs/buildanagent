import assert from "node:assert/strict";
import { test } from "vitest";
import {
  type ExerciseTarget,
  OMITTED_ROUTES,
  REPOSITORY_URL,
  routesFor,
  starterFile,
  targetOf,
} from "../src/exercises/routes.js";

const none = { omitted: {} };

test("targetOf resolves a harness example and a numbered package example", () => {
  assert.deepEqual(targetOf("verify/claude-agent-sdk/examples/02-custom-tool.ts"), {
    path: "verify/claude-agent-sdk/examples/02-custom-tool.ts",
    dir: "verify/claude-agent-sdk",
    id: "02-custom-tool",
    kind: "verify",
  });
  assert.deepEqual(targetOf("./packages/sdk/examples/03-tool-loop.ts"), {
    path: "packages/sdk/examples/03-tool-loop.ts",
    dir: "packages/sdk",
    id: "03-tool-loop",
    kind: "package",
  });
});

test("targetOf rejects paths no route can run", () => {
  for (const path of [
    "verify/pi/examples/lib/check.ts",
    "packages/sdk/examples/order-agent.ts",
    "packages/sdk/src/index.ts",
    "apps/manual/src/exercises/routes.ts",
    "verify/pi/examples/06-compaction.js",
    "verify/../examples/x.ts",
    "zz-recall.ts",
  ]) {
    assert.equal(targetOf(path), undefined, path);
  }
});

test("a harness example gets the three routes, each ending in the same run", () => {
  const target = targetOf("verify/claude-agent-sdk/examples/02-custom-tool.ts") as ExerciseTarget;
  const routes = routesFor(target, none);
  assert.deepEqual(
    routes.map((route) => [route.id, route.label]),
    [
      ["clone", "I have a clone"],
      ["sparse", "Clone only this"],
      ["zip", "Download zip"],
    ],
  );
  const run =
    "pnpm --filter ./verify/claude-agent-sdk exec node scripts/run-examples.mjs examples --only 02-custom-tool";
  const [clone, sparse, zip] = routes.map((route) => route.steps.flatMap((step) => step.command ?? []));
  assert.deepEqual(clone, [run, "git checkout -- verify/claude-agent-sdk/examples/02-custom-tool.ts"]);
  assert.deepEqual(sparse, [
    `git clone --filter=blob:none --sparse ${REPOSITORY_URL}`,
    "cd buildanagent",
    "git sparse-checkout set verify/claude-agent-sdk scripts apps/manual/src/data",
    "pnpm install --frozen-lockfile --filter ./verify/claude-agent-sdk... --filter buildanagent",
    run,
  ]);
  assert.deepEqual(zip, [
    "unzip buildanagent-claude-agent-sdk.zip && cd buildanagent-claude-agent-sdk",
    "pnpm install",
    "pnpm run example 02-custom-tool",
  ]);
  assert.equal(routes[2]?.steps[0]?.href, "/starters/buildanagent-claude-agent-sdk.zip");
});

test("a package example runs its one book-example test and has no starter zip", () => {
  const target = targetOf("packages/gateway/examples/05-switch-or-stay.ts") as ExerciseTarget;
  const routes = routesFor(target, none);
  assert.deepEqual(
    routes.map((route) => route.id),
    ["clone", "sparse"],
  );
  assert.equal(
    routes[0]?.steps[0]?.command,
    "pnpm --filter ./packages/gateway exec vitest run test/book-examples.test.ts -t 05-switch-or-stay.ts",
  );
  assert.ok(
    routes[1]?.steps.some((step) => step.command === "git sparse-checkout set packages scripts apps/manual/src/data"),
  );
  assert.ok(
    routes[1]?.steps.some(
      (step) => step.command === 'pnpm install --frozen-lockfile --filter "./packages/**" --filter buildanagent',
    ),
  );
});

test("a route recorded as failed is left out for its directory only", () => {
  const omitted = { omitted: { "verify/pi": { sparse: "pnpm install --filter failed on a sparse clone" } } };
  const pi = targetOf("verify/pi/examples/06-compaction.ts") as ExerciseTarget;
  const langchain = targetOf("verify/langchain/examples/01-hello-agent.ts") as ExerciseTarget;
  assert.deepEqual(
    routesFor(pi, omitted).map((route) => route.id),
    ["clone", "zip"],
  );
  assert.equal(routesFor(langchain, omitted).length, 3);
});

test("every omitted route in the committed record names a reason", () => {
  for (const [dir, routes] of Object.entries(OMITTED_ROUTES)) {
    assert.match(dir, /^(verify|packages)\/[a-z0-9-]+$/, dir);
    for (const [id, reason] of Object.entries(routes)) {
      assert.ok(["clone", "sparse", "zip"].includes(id), `${dir}: ${id}`);
      assert.ok(typeof reason === "string" && reason.length > 10, `${dir}: ${id} needs a reason`);
    }
  }
});

test("starterFile names the zip after its harness", () => {
  assert.deepEqual(starterFile("verify/openai-agents-sdk"), {
    name: "buildanagent-openai-agents-sdk",
    file: "buildanagent-openai-agents-sdk.zip",
    href: "/starters/buildanagent-openai-agents-sdk.zip",
  });
});

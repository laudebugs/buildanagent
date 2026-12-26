// A run signs approvals with a secret key only, so it refuses a signer marked "Ed25519" before it calls the model.
import assert from "node:assert/strict";
import { createModel, type Model } from "@buildanagent/gateway";
import { type ApprovalSigner, continueRun, isSdkError, run } from "@buildanagent/sdk";
import { ScriptedModel, testSigner } from "@buildanagent/sdk/testing";
import { test } from "vitest";

const setup = (algorithm: string) => {
  const adapter = new ScriptedModel([{ content: [{ type: "text", text: "Hi." }] }]);
  const signer: ApprovalSigner = { ...testSigner(), algorithm };
  return {
    adapter,
    options: { model: createModel({ adapter, id: "scripted-model", retries: 0 }) as Model, system: "s", signer },
  };
};
const refused = (error: unknown) =>
  isSdkError(error) && error.code === "invalid_run_options" && /Ed25519/.test(error.message);

test("run() and continueRun() throw for an Ed25519 signer before the model is called", () => {
  const { adapter, options } = setup("Ed25519");
  assert.throws(() => run({ ...options, input: "hello" }), refused);
  assert.throws(
    () =>
      continueRun({ system: "s", messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }] }, options),
    refused,
  );
  assert.equal(adapter.calls.length, 0);
});

test("a signer with another mark runs as before", async () => {
  const { options } = setup("HMAC");
  assert.equal((await run({ ...options, input: "hello" }).result).stopReason, "done");
});

// Every example in examples/ runs offline on a scripted model and does what the README says it does.
import assert from "node:assert/strict";
import { afterEach, test } from "vitest";
import { checkExampleOutput } from "../../../scripts/example-output.js";
import { askOnce } from "../examples/run-json.js";
import { reply, scripted, stateDir } from "./cli-helpers.js";

let cleanup: () => void = () => undefined;
afterEach(() => cleanup());

test("run-json.ts exits 0 and returns the session line first and the settled line last", async () => {
  const state = stateDir();
  cleanup = state.cleanup;
  const { model, adapter } = scripted([reply("Three tests fail.")]);
  const { status, objects } = await askOnce(model, state.dir, "How many tests fail?");
  adapter.assertComplete();
  assert.equal(status, 0);
  assert.equal(objects[0]?.type, "session");
  assert.equal(objects.at(-1)?.type, "settled");
});

// The quick start shows what askOnce() returns beside its code: the exit status, then the first and last lines in full.
// The events between them hold ids and times that change on every run, so the output counts them instead, and the
// session id, a UUID, becomes `<session-id>`.
test("the exit status and the first and last lines of run-json.ts are the output the quick start shows", async () => {
  const state = stateDir();
  cleanup = state.cleanup;
  const { model } = scripted([reply("Three tests fail.")]);
  const { status, objects } = await askOnce(model, state.dir, "How many tests fail?");
  const session = (objects[0] as { session?: string }).session ?? "";
  const shown = (object: unknown) => JSON.stringify(object).replaceAll(session, "<session-id>");
  const events = objects.slice(1, -1);
  assert.ok(events.every((object) => object.type === "event"));
  const lines = [
    `status: ${status}`,
    shown(objects[0]),
    `… ${events.length} lines of {"type":"event",…}`,
    shown(objects.at(-1)),
  ];
  checkExampleOutput(new URL("../examples/output/run-json.txt", import.meta.url), lines.join("\n"));
});

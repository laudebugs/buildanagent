// What a log says about a call that has no result yet, when a call of an earlier message used the same id. The earlier
// call can still be open, because a turn may leave a question behind when the app passes a history of its own.
import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { askedCallRuns, callsThatRan, settleFailedRun, unansweredCalls } from "../../src/session/resume.js";
import { answered, asked, call, logOf, turnEnd, turnStart } from "./say-do-fixture.js";

const INPUT = { item: "jacket" };
const LATER = call("call_0", INPUT, "place_order", "m-later");

/** A turn whose call asked the person something and was left behind, and the start of a later turn. */
const leftBehind = (more: Parameters<typeof asked>[2] = {}) => [
  turnStart(),
  call("call_0", INPUT),
  asked("call_0", INPUT, more),
  turnEnd("awaiting_approval"),
  turnStart(),
];

describe("a later call with the id of one that still waits", () => {
  test("isn't taken for one whose tool ran", () => {
    const question = leftBehind({ kind: "clarification" });
    assert.deepEqual([...callsThatRan(logOf("s", question).entries)], ["call_0"]);
    const { entries } = logOf("s", question, LATER);
    assert.deepEqual([...callsThatRan(entries)], []);
  });

  test("gets no outcome from the earlier call's question", () => {
    const question = leftBehind({ outcome: "applied" });
    assert.equal(askedCallRuns(logOf("s", question, LATER).entries).get("call_0"), undefined);
    const { entries } = logOf("s", question, LATER, asked("call_0", INPUT));
    assert.deepEqual(askedCallRuns(entries).get("call_0"), { latest: undefined, appliedEarlier: false });
  });

  test("gets a result that says it never ran, when the run fails before it", async () => {
    const written: string[] = [];
    const { entries } = logOf("s", leftBehind(), LATER);
    const write = async (_origin: unknown, body: object) => {
      if ("outcome" in body) written.push(String(body.outcome));
    };
    await settleFailedRun(entries, write, () => false);
    assert.deepEqual(written, ["not_applied"]);
  });

  test("isn't one that a resume let run, when only the earlier one was allowed", () => {
    const allowed = answered("call_0", { decision: "allow" });
    const { entries } = logOf("s", leftBehind(), LATER, turnEnd("awaiting_approval"), allowed, turnStart("continue"));
    assert.deepEqual(
      unansweredCalls(entries).map(({ messageId }) => messageId),
      ["m-call_0"],
    );
  });
});

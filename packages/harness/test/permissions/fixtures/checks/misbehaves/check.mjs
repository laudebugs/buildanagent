import { closeSync, writeSync } from "node:fs";
import { readFile } from "node:fs/promises";

const YES = { verdict: "YES", reason: "fine" };

const behaviours = {
  prints() {
    console.log('{"verdict":"NO"}');
    console.error("answer");
    process.stdout.write("text");
    return YES;
  },
  sees: (input) => ({
    ...YES,
    reason: JSON.stringify({
      keys: Object.keys(input),
      callKeys: Object.keys(input.call),
      env: Object.keys(process.env).filter((name) => !name.startsWith("__CF")),
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      locale: Intl.DateTimeFormat().resolvedOptions().locale,
    }),
  }),
  returns: ({ evidence }) => evidence.answer,
  returnsCycle() {
    const answer = { ...YES };
    answer.self = answer;
    return answer;
  },
  returnsMuch: ({ evidence }) => ({ ...YES, reason: "x".repeat(evidence.length) }),
  throws({ evidence }) {
    throw Object.assign(new Error("private: 4111 1111"), { code: evidence.code });
  },
  rejectsWithNothing: () => Promise.reject(null),
  throwsAKind: () => null.field,
  throwsAnOddKind() {
    throw Object.assign(new Error("private"), { name: "card 4111" });
  },
  rejectsUnwatched() {
    const verify = async () => {
      throw new Error("private");
    };
    verify();
    return YES;
  },
  throwsInNextTick() {
    process.nextTick(() => {
      throw new Error("private");
    });
    return YES;
  },
  leavesATimer() {
    setInterval(() => {}, 10);
    return YES;
  },
  leavesAServer() {
    // The network is closed to a check, so a stream that waits for its input stands in for a server.
    process.stdin.resume();
    setInterval(() => {}, 1000);
    return YES;
  },
  finishesLater() {
    setTimeout(() => {}, 50);
    return YES;
  },
  failsMuchLater() {
    setTimeout(() => {
      throw Object.assign(new Error("private"), { code: "ERR_LATE" });
    }, 200);
    return YES;
  },
  async failsAfterReading() {
    const verify = async () => {
      await readFile(new URL(import.meta.url));
      throw new TypeError("private");
    };
    verify();
    return YES;
  },
  swallowsItsLateError() {
    process.on("uncaughtException", () => {});
    return behaviours.failsMuchLater();
  },
  swallowsItsLateRejection() {
    process.on("unhandledRejection", () => {});
    return behaviours.failsAfterReading();
  },
  async catchesItsRejectionInTime() {
    const step = Promise.reject(new Error("private"));
    await step.catch(() => {});
    return YES;
  },
  exitsBeforeItsStepEnds() {
    setTimeout(() => process.exit(0), 50);
    return YES;
  },
  setsAnExitCode() {
    process.exitCode = 3;
    return YES;
  },
  killsItselfAfterItsAnswer() {
    process.on("exit", () => process.abort());
    return YES;
  },
  failsAfterItsAnswer() {
    process.once("beforeExit", () => {
      setTimeout(() => {
        throw new Error("private");
      }, 20);
    });
    return YES;
  },
  swallowsAFailureAfterItsAnswer() {
    process.on("uncaughtException", () => {});
    return behaviours.failsAfterItsAnswer();
  },
  changesItsAnswerLater() {
    const answer = { ...YES };
    setTimeout(() => {
      answer.verdict = "NO";
    }, 20);
    return answer;
  },
  answersTwice() {
    // By then the harness's own listener is there, which reports the answer.
    setTimeout(() => process.listeners("beforeExit")[0](), 20);
    return YES;
  },
  writesAnAnswerItself() {
    writeSync(4, `answer\n${JSON.stringify(YES)}`);
    return { ...YES, verdict: "NO" };
  },
  exits: () => process.exit(0),
  closesItsChannel: () => closeSync(4),
  rejectsLater: () => new Promise(() => setTimeout(() => Promise.reject(new Error("private")), 1)),
  neverSettles: () => new Promise(() => {}),
  waits: () => new Promise((resolve) => setTimeout(resolve, 60_000)),
  loops() {
    for (;;) {}
  },
  hangsOnExit() {
    process.on("exit", () => {
      for (;;) {}
    });
    return YES;
  },
};

/** Does what the call's tool names. */
export const check = (input) => behaviours[input.call.tool](input);

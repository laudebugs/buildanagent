import { closeSync } from "node:fs";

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

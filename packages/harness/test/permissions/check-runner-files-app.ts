// An app that runs out of file descriptors: `check-runner.test.ts` starts it under a low limit, with a check's file. It
// frees one more descriptor before each run, so every step of a run fails in turn, and prints how each run ended.
import { closeSync, openSync } from "node:fs";
import process from "node:process";
import { createCheckRunner } from "@buildanagent/harness/permissions/node";

const FREED_AT_MOST = 20;
const file = process.argv[2] as string;
const runner = await createCheckRunner({ file });
const endings = new Set<string>();
const held: number[] = [];

function holdAll(): void {
  try {
    for (;;) held.push(openSync("/dev/null", "r"));
  } catch {
    // None is left.
  }
}

const describe = (error: unknown) => {
  const { name, cause } = error as Error & { cause?: { code?: string } };
  return `${name} because of ${cause?.code}`;
};

for (let freed = 0; freed <= FREED_AT_MOST; freed += 1) {
  holdAll();
  for (const descriptor of held.splice(0, freed)) closeSync(descriptor);
  const result = await runner.run({ call: { tool: "prints", input: {} }, evidence: null }).catch(describe);
  endings.add(typeof result === "string" ? result : result.reason);
  await createCheckRunner({ file }).catch((error: unknown) => endings.add(describe(error)));
}
for (const descriptor of held) closeSync(descriptor);
process.stdout.write(JSON.stringify([...endings].sort()));

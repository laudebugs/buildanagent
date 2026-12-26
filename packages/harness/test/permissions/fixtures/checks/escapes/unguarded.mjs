// Started by the test as a plain Node process, to show that the attempts do get through without the wall.
import { writeSync } from "node:fs";
import { outcomesOf } from "./attempts.mjs";

writeSync(1, JSON.stringify(await outcomesOf(JSON.parse(process.argv[2]))));
process.exit(0);

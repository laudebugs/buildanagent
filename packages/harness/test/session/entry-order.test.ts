// A session's log must not depend on how long its store takes to append. Each capstone case runs on four stores: the
// JSONL files, the in-memory store, the DynamoDB store over a fake client and the Postgres store over PGlite. All four
// must write the same entries, with the same ids, parents, timestamps and contents. The rejected case checks this
// hardest: its denied tool_result and the next message draw ids from one generator back to back, so the store's
// append time would decide which gets which.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dynamoStore } from "@buildanagent/harness/aws/dynamodb";
import { memoryStore, type SessionStore } from "@buildanagent/harness/session";
import { createPostgresHarnessTables, postgresStore } from "@buildanagent/harness/vercel";
import type { SessionEntry } from "@buildanagent/protocol";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, test } from "vitest";
import { fakeDynamoDb } from "../aws/fake-dynamodb.js";
import {
  CASES,
  type CaseName,
  entriesOf,
  type Files,
  filesAt,
  recordCase,
  scrubbing,
} from "../capstone/triage-fixture.js";

const dirs: string[] = [];
let db: PGlite;

// PGlite takes seconds to start on a loaded machine, so the Postgres cases share one database, started here rather than
// inside a test's time limit.
beforeAll(async () => {
  db = new PGlite();
  await createPostgresHarnessTables(db);
}, 60_000);

afterAll(async () => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  await db.close();
});

/** The capstone's files in a new folder: the JSONL store with its index and lock. */
function files() {
  const dir = mkdtempSync(join(tmpdir(), "entry-order-"));
  dirs.push(dir);
  return filesAt(dir);
}

/** The Postgres store with empty tables. */
async function postgres(): Promise<SessionStore> {
  await db.query("TRUNCATE harness_session_entries, harness_session_locks, harness_wakes");
  return postgresStore(db);
}

/** The stores compared with the JSONL files, each made fresh for one run. */
const OTHER_STORES: Record<string, () => SessionStore | Promise<SessionStore>> = {
  "in-memory": () => memoryStore(),
  DynamoDB: () => dynamoStore(fakeDynamoDb().client, { tableName: "harness-sessions" }),
  Postgres: postgres,
};

/** One run of a case on `run`'s store, and the entries it wrote. */
async function logOf(name: CaseName, run: Files): Promise<SessionEntry[]> {
  await recordCase(run, CASES[name]);
  return entriesOf(run);
}

describe("a session's entries do not depend on its store's speed", () => {
  for (const name of Object.keys(CASES) as CaseName[]) {
    for (const [label, make] of Object.entries(OTHER_STORES)) {
      test(`the ${name} case writes the JSONL run's log on the ${label} store`, async () => {
        const onFiles = await logOf(name, files());
        const run = { ...files(), store: scrubbing(await make()) };
        assert.deepEqual(await logOf(name, run), onFiles);
      });
    }
  }
});

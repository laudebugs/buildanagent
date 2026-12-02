# CLI quick start

Install the buildanagent command, check that it runs and run one turn from your own program.

You will install the `buildanagent` command, check that it runs and run one turn from a program of your own. You need this to script the harness from a terminal or a test.

## Install the command

The CLI needs Node 22.19 or later. Install it and [the gateway](https://docs.buildanagent.fyi/concepts/the-gateway.md), which the program below imports, with the `alpha` tag that npm serves for every release until the first stable one:

```bash
pnpm add @buildanagent/cli@alpha @buildanagent/gateway@alpha
```

The package installs the `buildanagent` command, which `pnpm exec buildanagent` runs from your project. On a machine with no sessions, `sessions list` shows that the command runs and has nothing stored yet:

```console
$ buildanagent sessions list
no sessions yet
```

## Run one turn from a program

`runCli()` runs one command line and resolves with its exit status. A `CliIo` supplies the output, a line reader, the environment and the working folder. This function runs `run --json` on a `model` you build the way [your first agent](https://docs.buildanagent.fyi/start/first-agent.md) does, and parses the output, one JSON object per line:

```ts title="run-json.ts"
// Runs one turn with `buildanagent run --json` from a program and reads its events, one JSON object per line.

import { type CliIo, runCli } from "@buildanagent/cli";
import type { Model } from "@buildanagent/gateway";

/** Asks `question`, keeps sessions under `stateDir`, and returns the exit status and the parsed JSON lines. */
export async function askOnce(model: Model, stateDir: string, question: string) {
  let stdout = "";
  const io: CliIo = {
    write: (text) => {
      stdout += text;
    },
    error: (text) => console.error(text),
    readLine: async () => undefined,
    env: {},
    cwd: process.cwd(),
  };
  const status = await runCli(["run", "--json", "--state-dir", stateDir, question], { io, model });
  const lines = stdout.split("\n").filter((line) => line !== "");
  return { status, objects: lines.map((line) => JSON.parse(line) as { type: string }) };
}
```

**Output**

```text
status: 0
{"type":"session","session":"<session-id>","preambleTokens":35,"tools":0}
… 25 lines of {"type":"event",…}
{"type":"settled","session":"<session-id>","result":{"stopReason":"done","steps":1,"costUsd":null},"meter":{"costUsd":0,"unpriced":1,"fill":{"tokens":34,"budget":183616}}}
```

The command line names its model with `--model`, but a program hands `runCli()` a model it built.

## Read the result

The first line is `{"type":"session",...}` with the session's id. Each event of the turn follows, and the last line is `{"type":"settled",...}` with the reason the turn stopped and its cost. The exit status says how the turn ended: 0 for `done`, 1 for any other reason and 3 when the turn waits for a person.

The output above comes from the example's test, which asks "How many tests fail?" of a scripted model that answers "Three tests fail.". The test writes four lines from what `askOnce()` returned. The first, `status: 0`, gives the exit status. The second and fourth are the first and last JSON lines, with the session's id replaced by `<session-id>`, because the id changes on every run. The third line counts the event lines between them in place of showing them, because each holds ids and times. The scripted model reports no usage, so the turn's cost is `null`.

## See why a command refuses to run

A command that calls a model refuses to start without `--model`. Exit status 2 means the command could not run as given, and the message says why:

```console
$ buildanagent run 'Why does the login test fail?'
buildanagent: this command calls a model: pass --model <provider>:<model id>, such as anthropic:claude-sonnet-5-5
```

A model needs its provider's key, read from `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`. Without the key, the command exits 2 again:

```console
$ buildanagent run --model anthropic:claude-sonnet-5-5 'Why does the login test fail?'
buildanagent: --model anthropic:… reads its key from ANTHROPIC_API_KEY, which is not set
```

Next, see every [command and exit status](commands.md).

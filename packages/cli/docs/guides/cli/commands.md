# Commands and exit statuses

What each buildanagent command does, how a script reads its exit status and where sessions are stored.

You will learn what each `buildanagent` command does and how a script reads its exit status. You need this to script the CLI, to chat with an agent or to find a stored session.

## Read the exit status

The exit status tells a script how a command ended. `run` reports how its turn ended. A turn's stop reason is `done` when the agent finished, or another reason such as an error or the budget:

- **0:** the turn ended `done`.
- **1:** the turn ended with any other stop reason.
- **3:** the turn waits for a person. A tool call (a request the model makes to run one of your tools) needs approval, the agent asks a question, or a person must take over a step, such as signing in to a site. `run` never asks, so answer with `resume`.

Every command uses status 2 for a command that could not run as given: a wrong command line, a missing key, model or session, or a session another process is writing.

`chat` and `resume` exit 0 when input ends, whatever their last turn did. Without `--json`, they first name each step that still waits for you. They also say when your last answer was not used, because its step waits again or its call was cancelled before it ran. A script that needs a turn's outcome reads it from the session with `sessions show`.

## Run, chat and resume

`buildanagent run <prompt>` starts a session, runs one turn and exits. `buildanagent chat` runs one turn for each line you type, until input ends or you type `/exit` or `/quit`. `buildanagent resume <session>` chats in a stored session and first asks about any call it was left waiting on. When a call needs your approval, the agent asks a question or you must take over a step, the chat pauses and asks before it goes on.

## Read stored sessions

Sessions live on your machine, in the folder `--state-dir` names, else in `$XDG_STATE_HOME/buildanagent`, else in `~/.local/state/buildanagent`. Four commands read them without a model call:

- **`sessions list`** prints each session's id, start time, last entry time and entry count.
- **`sessions show <session>`** prints every entry of the log, with its sequence number and type.
- **`sessions search <text>`** prints each message or tool result that holds the text, and exits 1 when none does.
- **`sessions replay <session>`** prints the conversation as the log recorded it, with its cost.

## Manage locks and approval keys

Only one process writes a session at a time, and it holds the session's lock. `buildanagent session unlock <session> --force` removes the lock when you know its writer is gone. Without `--force` it removes nothing and exits 2, because two writers in one session file would corrupt the file.

The CLI signs each pause for approval with a key from a key ring, the set of signing keys it keeps beside the sessions. `buildanagent keys rotate` adds a key and makes it current, and the older keys still check the requests they signed. `buildanagent keys prune` removes every older key that no waiting request names.

## Serve the protocol with rpc

`buildanagent rpc` serves the harness's protocol to one client over its standard input and output, one JSON-RPC message per line. The [protocol quick start](https://docs.buildanagent.fyi/protocol/quick-start.md) writes a client for it.

The command binds no identity: whoever holds those streams acts as the session's user, and an approval's `by` is passed on as the client sent it. Run it only where you trust every process that can reach them. A program that needs `by` checked serves the harness with `stdioTransport()` and an `identity`, as [the server page](https://docs.buildanagent.fyi/harness/server.md) describes.

With `--allow-unlock`, the client may also unlock a tool that was denied too many times in a row. Any program that holds the streams can then do so, and the log records the unlock under `local`, the CLI's name for the person at the terminal. Without the flag, `rpc` refuses every unlock.

## Read the full help

This is what `buildanagent --help` prints:

```console
$ buildanagent --help
Usage: buildanagent <command> [options]

Runs the buildanagent harness in a terminal. Nothing leaves this machine unless
--model names a provider or --otlp-endpoint names a collector.

Commands:
  run <prompt>                Run one turn and exit: 0 when done, 3 when it waits
                              for a person, 1 otherwise.
  chat                        Start a session and chat, one line per turn.
  resume <session>            Chat in a stored session, answering what it waits on.
  sessions list               List the stored sessions.
  sessions show <session>     Print every entry of a session's log.
  sessions search <text>      Find the messages that hold a text.
  sessions replay <session>   Play a session back from its log, with no model call.
  session unlock <session> --force
                              Remove a session's writer lock.
  keys rotate                 Add a new approval key and make it current.
  keys prune                  Remove the approval keys no waiting request names.
  rpc                         Serve the protocol as JSON-RPC lines over standard
                              input and output, until input ends. It binds no
                              identity: whoever holds the streams acts as the
                              session's user, and an approval's by is passed on
                              as sent. To check by, a program serves the
                              harness's stdioTransport() with an identity.

Options:
  --model <provider>:<id>     The model to run, such as anthropic:claude-sonnet-5-5
                              (key from ANTHROPIC_API_KEY) or openai:<id>
                              (key from OPENAI_API_KEY).
  --json                      Print one JSON object per line on standard output.
  --budget <usd>              Stop each turn, and each resume after an answer,
                              before it spends more; warn at 80%. It caps each
                              turn, not the session.
  --state-dir <folder>        Where sessions, locks and keys live. Default
                              $XDG_STATE_HOME/buildanagent or
                              ~/.local/state/buildanagent.
  --otlp-endpoint <url>       Send OpenTelemetry spans, without content, here.
  --force                     Confirm session unlock.
  --allow-unlock              With rpc: let the client unlock a tool that was
                              denied too many times in a row. Any program that
                              holds the streams can then unlock it.
  -h, --help                  Print this help and exit.
```

Next, look up every code in the [CLI error codes](../reference/error-codes/cli.md).

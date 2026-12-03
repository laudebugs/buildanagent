# CLI error codes

Every code that @buildanagent/cli sets on a CliError: what happened, why and how to fix it.

`@buildanagent/cli` throws a `CliError` and sets `code` to one of these 8 values. Read `error.code` to tell the causes apart, and test for the class with `isCliError()`, which also works across two copies of the package. The [table of all error codes](https://docs.buildanagent.fyi/reference/error-codes.md) lists every package.

## `usage`

**What happened.** The CLI refused the command line, printed the error and its help text, and exited 2.

**Why.** The command is unknown or got the wrong arguments. Causes are an unknown flag, a flag with no value, a `--budget` that is not a positive number of US dollars, and a `--model` that is not `anthropic:<model id>` or `openai:<model id>`. A missing prompt for `run` and arguments a command does not take fail too.

**Fix.** Read the message, which names the flag or command, and compare it with the help text printed below it. Write a value that starts with a dash as `--name=<value>`.

## `no_model`

**What happened.** A command that calls a model ran without one, so the CLI exited 2.

**Why.** `--model` was not given. `run`, `chat`, `resume` and `rpc` call a model, so they need to know which one.

**Fix.** Pass `--model <provider>:<model id>`, such as `--model anthropic:claude-sonnet-5-5`.

## `missing_api_key`

**What happened.** The CLI could not find a key for the provider you named, so it exited 2.

**Why.** The provider's environment variable is unset or empty: `ANTHROPIC_API_KEY` for `anthropic` and `OPENAI_API_KEY` for `openai`. The CLI reads the variable itself and passes the key on, because the gateway never reads one.

**Fix.** Export the variable the message names in the shell that runs the CLI, then run the command again.

## `no_state_dir`

**What happened.** The CLI had no folder to keep sessions in, so it exited 2.

**Why.** It looks for `--state-dir`, then `XDG_STATE_HOME`, then `HOME`, and none of the three is set. The default folder is `$XDG_STATE_HOME/buildanagent`, else `~/.local/state/buildanagent`.

**Fix.** Pass `--state-dir <folder>`, or set `HOME` or `XDG_STATE_HOME`. This usually happens in a container or a service started with an empty environment.

## `unknown_session`

**What happened.** A command that opens a stored session, such as `resume` or `sessions show`, could not find the one you named, so the CLI exited 2.

**Why.** The server reported that no stored session has that id. The id is mistyped, or the session lives in another state folder.

**Fix.** List the stored sessions with `buildanagent sessions list`, then copy the id. If you use `--state-dir`, pass the same folder you used when you made the session.

## `session_unavailable`

**What happened.** The CLI could not use a stored session, so it exited 2.

**Why.** Two causes throw it. The server refused a turn, most often because another process is writing the session. Or the log shows a request still waiting that the server never asked about.

**Fix.** If another process holds the session, wait for it to end or stop it. A stale lock can be cleared with `buildanagent session unlock <session> --force`, but only after you are sure no process is writing. For a waiting request, run `resume` again.

## `otlp_failed`

**What happened.** The CLI could not send traces to the `--otlp-endpoint` collector, so it exited 2.

**Why.** The connection was refused, the host is unknown, or the collector answered with an error status. The message gives the endpoint and the reason or the status.

**Fix.** Check that the collector runs and that the URL is the one it expects for spans. Drop `--otlp-endpoint` to run without telemetry.

## `no_streams`

**What happened.** `rpc` could not start, so the CLI exited 2.

**Why.** The command reads and writes the standard streams as bytes, and the `CliIo` it was given has no streams. This happens only when you call `runCli()` from your own code; the `buildanagent` binary always has them.

**Fix.** Pass a `CliIo` with `streams`, or use the binary.

Next, see [the CLI API reference](https://docs.buildanagent.fyi/reference/cli.md).

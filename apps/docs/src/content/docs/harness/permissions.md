---
title: Permissions decide every tool call
description: How the permission pipeline allows, asks about or denies each tool call, and how a call that asks becomes a signed pause that a person answers later.
---

You will decide which tool calls run, which wait for a person and which never run. You need this when an agent can change something that matters, such as paging an engineer.

The permission pipeline is the harness's one decision point for tool calls. Every call the model makes goes through it before its tool runs, and the pipeline answers allow, ask or deny. An ask pauses the turn until a person answers; [Approvals](/concepts/approvals/) explains the SDK's side of that pause. [Tools](/harness/tools/) explains the registry of tools the pipeline decides about.

## A deny rule beats every mode

A rule names a tool and may add a reason. The pipeline decides in this order, and a deny at any step ends the decision:

1. **Hooks**, functions you write that may deny or ask about a call and never allow it.
2. **Deny rules.**
3. **The `read_only` limit**, which applies only in `read_only` mode.
4. **Leases**, permissions an owner signed in advance. They are off unless you [turn them on](#a-lease-allows-some-calls-in-advance).
5. **Ask rules.**
6. **The mode**, a standing setting such as `bypass`.
7. **Allow rules.**
8. **The host callback**, an optional function that decides what no rule settled. With a callback set, an allow rule that covers every call to a registered tool makes `createPermissionPipeline()` throw `invalid_permission_config`, because the callback could never decide a call to that tool.

A deny rule therefore wins over every mode, including `bypass`. The example pipeline lets a support agent look a customer up, asks a person before it pages an engineer and refuses any `rm` command. The `interactive` setting says whether a person can answer a question:

```ts file="packages/harness/examples/permission-rules.ts" region="rules"
```

Each decision names the rule that made it and writes one `permission_decision` entry to the session's log, allows included. These four calls get four different decisions:

```ts file="packages/harness/examples/permission-rules.ts" region="decide"
```

`lookup_customer` is allowed by `allow[0]`. `escalate` asks, with the reason "An on-call engineer will be paged." The `rm` command is denied by `deny[0]`, with the reason "Deleting files is never allowed." `export_data` matches no rule, so it asks, with the rule name `no_match`.

## A call no rule names asks, or is refused when nobody can answer

With no host callback, a call that no rule settles asks while `interactive` is `true`. When `interactive` is `false`, as in a background job, nobody can answer, so the pipeline denies the call. Its reason reads "No rule covers this call and nobody can be asked, so it is refused". Write an allow rule for every tool a background job needs.

The pipeline fails closed. A hook that throws, an input that cannot be hashed and a log entry that cannot be written all deny the call.

## A mode changes what the rules leave open

Mode `default` adds nothing to the rules. Deny rules apply under every mode, and shadow mode skips ask rules and hook questions, because nothing runs and no person could answer.

- **`read_only`** denies every tool outside its read-only list, before it reads ask rules or allow rules. The list is `read`, `grep` and `glob` unless you set `readOnlyTools`. A listed tool with an ask rule still asks.
- **`accept_edits`** allows the edit tools, `write`, `edit`, `multi_edit` and `apply_patch` unless you set `editTools`.
- **`bypass`** allows whatever no hook, deny rule or ask rule stopped.
- **`shadow`** skips ask rules and hook questions, because nothing runs and no person could answer. It records each call and returns a fixed result, once you wrap the tools with the pipeline's shadow wrapper.

## Rules can read paths and shell commands

A rule can add `paths`, globs matched against the path fields of a call's input, and `commandPrefix`, the leading words of a shell command. The pipeline splits a command on `&&`, `||`, `;`, `|`, `|&`, a lone `&`, newlines and parentheses, outside quotes. An allow rule must cover every part, so a rule for `git status` does not allow `git status && rm -rf /`.

The command reader has limits. It does not follow aliases, shell functions, variables, here-documents or a script that the command writes first. A command nested more than three levels deep counts as a match for every deny and ask rule that has a `commandPrefix` for its tool. Run untrusted commands in a [sandbox](/harness/sandbox/) as well.

An allow rule with a `commandPrefix` never covers a command that hides commands in a substitution, because the rule cannot read every part. An allow rule that names a tool alone, with no `commandPrefix`, does not check the command's words, so it allows such a command.

## Rules can match where a call goes on the web

A rule can name `hosts`, `urlPatterns`, `methods` and a `partition`, which is `public` for a browser with no sign-in and `auth` for a signed-in one. The pipeline does not guess these from a call's input. Your `webAccess` functions, one for each tool, say which URLs a call requests, and the pipeline trusts them.

This shopping agent browses one shop freely and asks before it changes the cart. The next two sections explain `leases` and `checks`:

```ts file="packages/harness/examples/shopping-lease.ts" region="pipeline"
```

`*.shop.example` covers `shop.example` and every host below it. In an allow rule, a host covers `http` and `https` on their default ports, so write another port out, as in `www.shop.example:8443`. In a deny or ask rule, a host covers every port, and `hosts` covers every scheme too.

A `*` in a URL pattern matches any text after the host, slashes included, so an allow pattern also covers deeper paths. A deny or ask pattern for `https` also covers `http`, and the other way round. An allow pattern covers only the scheme it names.

An odd spelling of an address, such as `//admin`, `/%61dmin`, `/Admin`, `/admin.` or `/admin;x`, doesn't escape a deny or ask pattern. A slash at the end makes no difference to one either, so `/admin/*` also covers `/admin`. An allow pattern is strict and must match the query as written.

A deny or ask pattern with a query applies when the address has every part the pattern names, in any order and any letter case. So `/api?a=1&b=2` also stops `/api?b=2&c=3&a=1`. It treats `?delete` and `?delete=` alike, so `?del*=` covers both but not `?delete=1`, while `?del*=*` covers any value. It reads a `;` as `&` too, as some servers do, so `?a=1` also stops `?x=2;a=1`. To cover a page with any query or none, leave the query out: `/api` does that, while `/api?*` needs a query.

A deny or ask pattern with no path, such as `https://shop.example`, covers the whole site. With a slash after the host, as in `https://shop.example/`, it covers only the home page. An allow pattern with no path covers only the home page, so write `https://shop.example/*` to allow every page. An allow pattern never covers a path that servers read in different ways, such as `/products/..;/cart`. A list of hosts, patterns or methods can't be empty: `createPermissionPipeline()` throws, so a blocklist that failed to load is noticed.

Comparing addresses with patterns holds up the process, so one call has two limits. Its addresses may hold 65,536 characters together, and comparing them with your rules and leases may take a fixed number of steps. A step is a small piece of matching work, such as reading a few characters, and not a unit of time.

Over either limit, every deny and ask rule for any of the call's hosts applies. No lease and no allow rule with a web condition approves the call. Even when such an ask rule applies, the call is denied if your host callback denies it, or if it would be denied because nobody can be asked. A call with hundreds of addresses can reach the second limit when hundreds of rules name its host.

The pipeline checks the URLs it is given and nothing else. If a tool follows redirects, make it refuse them, or treat each one as a new call. A rule that denies `127.0.0.1` doesn't cover `[::ffff:127.0.0.1]`, another way to write the same machine, so deny both.

A value the pipeline cannot read never grants a permission. When a tool has no `webAccess` function, an allow rule with a web condition does not match it, and a deny or ask rule's web conditions count as met. For a tool that never uses the web, return `"not_web"`, and no web condition applies to it.

## A lease allows some calls in advance

A lease is a record an owner signs to let the agent make some calls without asking. It names the tools and the hosts, and it ends at a set time. It also sets three limits: the HTTP methods, the price and the number of calls a day. Write `"unlimited"` for a limit you don't want, because `signLease()` refuses a lease that leaves one out. This function signs one:

```ts file="packages/harness/examples/shopping-lease.ts" region="lease"
```

The pipeline reads leases only when `leasesEnabled` is `true`. Set `leases` to an object with `signed`, the signed leases as stored; `signer`, which holds their keys; and `store`, which keeps counts and revocations. A lease approves a call only when the tool has a `webAccess` function, every URL that function returns is on an allowed host, and the lease's `policyVersion` equals the pipeline's. The lease must also name the tool in `tools` and leave it out of `denyTools`. When the lease limits methods, the function must return an allowed one.

A lease allows a covered call before the pipeline looks at ask rules, the mode, allow rules or the host callback. So the call runs even if the callback would deny it or `interactive` is `false`. Hooks, deny rules and the `read_only` limit still win. For anything a lease must never approve, use a deny rule or a hook that denies. A tool in `denyTools` is denied on the lease's hosts, in `bypass` mode too.

The model can ask for several calls in one step, and the pipeline decides all of them before the first one runs. An earlier call may then raise a price, or a lease may end. So the pipeline decides each call that a lease allowed once more, right before it runs. If the lease no longer covers the call, your other rules and the mode decide. A step with such a call runs its calls one at a time.

When several leases cover a call, all of them must approve it, so the strictest wins. Each lease counts a call once, even when the harness decides the call again after an approval or right before it runs.

The daily limit is for calls the lease approved, not calls that ran, so a call still counts when it fails or another gate refuses it. A lease that no longer covers the call gets its count back. So does a lease that had counted a call which your own gate then asks you about, whether you say yes or no.

If you call `decide()` yourself, pass `entries` and `sessionScope`, or each decision takes a count.

When something about a lease is in doubt, the pipeline ignores the lease. An expired lease, an unknown price, a used-up daily limit and a store that fails are all doubt. The remaining rules and the mode then decide, as with no lease. You are usually asked, but an allow rule or `bypass` mode can let the call run.

Set `onError` in `leases` to hear when the store, your `unitPrice` or your `checkVerdicts` fails. It receives the error, with the source, the tool and the lease id, for the first failure of each decision. A `null` from either function counts as a failure, and so does a failed cleanup of expired counts. Without `onError` these failures are silent, and a failing store also switches off the lease's `denyTools`.

A lease that was changed after it was signed is different: the pipeline denies the tools it names, on the hosts it names. Taking out a limit or the signature is such a change, and so is putting in any value, even one that JSON can't store. This refusal needs a signer with `hasKey()`: with any other signer, a changed lease is ignored.

With `hmacSigner()`, the process that checks a lease could also sign one. To prevent that, sign leases with `ed25519Signer()` from `@buildanagent/agent-safety`, and give the pipeline `ed25519Verifier()`, which holds public keys alone. It goes in the same `signer` setting, which takes either one. This function makes the keys:

```ts file="packages/agent-safety/examples/lease-keys.ts" region="keys"
```

After you switch, sign your older leases again: the pipeline ignores a lease that names a key id it doesn't hold, its `denyTools` included. Give the Ed25519 key an id that your old keys never used. Under a reused id, an old lease reads as a changed one, and the pipeline refuses the tools it names, on the hosts it names.

Approvals still need a signer with a secret key, such as `hmacSigner()`, and `createHarness()` throws for an Ed25519 signer.

The price comes from your `unitPrice` function. Read it from the shop or your own records, never from the call's input, because the model writes that input. The pipeline calls `unitPrice` and `checkVerdicts` at both checks. The price can still change between the second check and the shop's own processing, so have a tool that buys send the price it expects, if the shop accepts one. The cap is for one unit and the daily limit counts calls, so a lease caps neither the quantity nor the total spent.

A lease store keeps the daily counts and the revocations. `fileLeaseStore()` from `@buildanagent/harness/permissions/node` keeps them in a folder, so they survive a restart, and its `revokeLease()` stops a lease from then on. A call that the lease allowed but that hasn't started goes back to your other rules. After a lease expires, the store deletes its counts and keeps its revocation. `memoryLeaseStore()` forgets them when the process ends, so use it only in tests.

Give `fileLeaseStore()` an absolute path to a folder on a local disk, which only you can write to and the agent's tools cannot. Deleting that folder forgets the counts and the revocations.

## A check judges a call before it runs

A check is a small program of yours that judges one call, such as "is this sale real?". It answers `YES`, `NO` or `CANNOT_ASSESS`, which means that it can't decide. This one compares a price with the item's lowest of the last 30 days:

```ts file="packages/harness/examples/checks/real-sale/check.ts" region="check"
```

`createChecks()` takes your list of checks and starts them. Your `evidence` function supplies the facts they judge by. Read those from the shop or your own records, never from what the model wrote:

```ts file="packages/harness/examples/shopping-checks.ts" region="checks"
```

Give the result to the pipeline in two places, as the shopping agent above does: `checks.hook` first in `hooks`, and `checks.checkVerdicts` in `leases`. Each answer then has one effect:

- **`NO`** refuses the call, even when a lease covers it. A check that is broken, or whose folder changed after startup, refuses it too.
- **`CANNOT_ASSESS`** asks a person, even when a lease covers the call. A check that runs out of time counts as one that can't decide.
- **`YES`** leaves the call to your other rules. A lease can demand it with `requireCheckPass`, a list of check ids.

The question to the person names the check and gives its reason. If the check quotes the page in `span`, the quotation comes last, labelled as text from the page. Double quotation marks in it, and marks that look like them, become `'`, so that our own marks show where it ends. Two single quotes in a row can still look like a double one.

A reason and a quotation are both cut at 200 characters and marked as cut. One with hidden characters is left out, and a sentence says so. Quote a page only in `span`, because a reason isn't labelled as page text.

After a person says yes, the whole pipeline decides the call once more right before it runs, and the checks run again. This holds when you resume a paused turn or call, and with the SDK's `blockingApprovals()`, where the run waits for the answer. If a check then can't decide, the person's answer counts and the call runs. An earlier answer for the session counts in the same way. A `NO` still refuses the call.

The pipeline also looks again when it had allowed the call and a gate of your own asked. If a classifier of yours answers approvals, start its `by` with `classifier:`. Its yes doesn't count as a person's: a lease that covers the call counts it, and `interactive: false` still refuses a call that no rule covers.

A gate of your own can look again too, with the `recheck` of its answer. That function is gone when a turn ends to wait for you and continues later. So set it once as `createHarness({ recheck })`. Without it, such a turn stops with an error before anyone is asked. With `blockingApprovals()`, the gate's own `recheck` is enough. When both exist, the gate's is asked first, and either can stop the call.

Register your tools before you call `createChecks()`. It throws `invalid_permission_config` for a tool name it doesn't find, because a misspelled name would switch the check off without a word.

Know these limits:

- **Several calls in one step.** The checks judge all of them before the first one runs, and only a call that a lease allowed, or that a person approved, is judged again right before it runs. So when an earlier call changes a price, the checks of any other call don't notice.
- **Another hook's question.** When another hook asks first, the person sees that question and not the check's.
- **An aborted turn.** Aborting a turn doesn't stop a check that is running. It ends by itself or at its time limit.
- **Your `evidence` function.** Nothing limits how long it may take, so set a time limit of your own.

You have nothing to close: no process of a check runs between calls, and one still running when your app ends is stopped soon after.

Each check runs in its own Node process, with no network and no files outside its folder. That wall stops accidents and not hostile code, so run only checks you trust, and keep their files where the agent can't write.

## An ask becomes a signed pause that any process can resume

When a call asks, the turn ends with the stop reason `awaiting_approval`. The harness writes the question to the log as an `approval_requested` entry, signed with a key. It never waits, so a process that restarts loses nothing, and a different process can answer.

The signature comes from the `signer` you give `createHarness()`. The signer holds a key ring, a set of keys kept outside the log and the sandbox, in a file by default. Without a signer, answering a request throws `approval_unavailable`. In this example, `run.app` is the signed-in customer. The harness calls it the host context, the value your app passes to a turn. `limits` holds the example's step cap, budget and output tool. The first process starts the turn:

```ts file="packages/harness/examples/triage-session.ts" region="pause"
```

Later, any process that can open the session and load the same key ring answers with a `Resolution`: the request's id, `allow` or `deny`, and `by`, the name of the approver.

Set `by` yourself, and only after you have authenticated the approver. The harness trusts the name it is given, so a wrong `by` lets anyone approve as anyone.

```ts file="packages/harness/examples/triage-session.ts" region="answer"
```

Two checks protect the answer. A request made with a host context resumes only when the answer passes the same value, so that value acts as the caller's identity. The approved call also goes through the pipeline again, so a deny rule added after the pause turns the approval into a denial.

An agent that asks again after every denial can wear a person down. To stop it, name the owners who may unlock a tool in `lockoutOwners` when you call `createApprovals()`. Without that list your app has no lockout. A list that isn't an array, an empty id in it, or a `maxConsecutiveDenials` without the list, makes `createApprovals()` throw `invalid_permission_config`.

With the list, three denials of one tool in a row lock it: `resolve()` applies no more answers to that tool's requests until an owner calls `unlockDenialLockout()`. It returns each answer it left out in `locked`, and applies the others.

A session whose turn waits on a locked tool takes no new turn. It is freed when an owner unlocks the tool, when you raise `maxConsecutiveDenials`, or when you turn the lockout off. To turn it off, remove `lockoutOwners`, and `maxConsecutiveDenials` if you set it. A remote client learns of the lock from a `denial_lockout` event, and an owner unlocks it with the `approval/unlock` command.

Next, learn how the [sandbox](/harness/sandbox/) confines commands and keeps credentials out of reach.

# @buildanagent/browser-boundary

This package stands between a buildanagent agent and a browser window. Its broker opens only the sites you list and removes known secrets from each page before the agent reads it. Its contract tells you how to build a shell, such as an Electron app or a Chrome extension. Use both when your agent must read pages where the user is signed in and must never see a password.

> **Not on npm yet, and still changing.** Don't install this package: npm has no release of it. No real shell exists so far, so the contract will change until one does. Expect a shell you write today to need changes with later versions.

This code gives a test a shell with one page, and opens that page in the user's signed-in profile:

```ts
import { fakeShell } from "@buildanagent/browser-boundary/testing";

const shell = fakeShell({ pages: [{ url: "https://shop.example/cart", obstacle: { kind: "login" } }] });
const { obstacle } = await shell.navigate({ partition: "auth", url: "https://shop.example/cart" });
```

The result names the obstacle `login`, so your app knows that a person must sign in before the agent goes on.

## The broker opens only the sites you list

Give your agent the broker, and never the shell itself:

```ts
import { createBrowserBroker } from "@buildanagent/browser-boundary";

const sites = { public: ["news.example", "*.wiki.example"], auth: ["shop.example"] };
const broker = createBrowserBroker({ shell, sites, secrets: () => vault.knownSecrets() });
```

Each profile has a list of its own. A site is a host, and `*.wiki.example` covers `wiki.example` with every host below it. A site without a port covers only the scheme's own port. To open another one, write it, as in `shop.example:8443`. A malformed site throws `invalid_sites` at startup, and an empty list opens nothing. Your permission rules must allow each call as well, because the broker checks only sites.

### A page off the list never reaches the agent

The broker checks an address before it opens, after its redirects and whenever the shell reports a new one. It checks the address of each snapshot too. While a profile shows a page off its list, a snapshot fails with `egress_host_blocked`. Once a listed site is back, the agent can go on. A person can therefore sign in through another company's page and return.

A redirect in the drawer can go unnoticed for a while. `setDrawerState` still succeeds when a redirect there leaves the list, and the next snapshot fails.

The `auth` profile opens `https` only, and `public` opens `http` as well. Neither opens `file:`, `data:` or any other kind of address.

Three more calls have rules of their own:

- **`openExternal`** opens an `https` page of a site on either list. A listed address on the person's own computer, such as `http://localhost:3000`, opens over `http` too. It opens no other address, and none with a user name or a password in it, such as `https://name:password@shop.example`.
- **`openStep`** opens a step that a page asks for, such as a sign-in at another company. The next section explains it.
- **`readSessionReadySignal`** answers only for sites on the `auth` list. Give it the port too when your list names one. When the shell returns anything but a list of cookie names, the call fails with `invalid_login_signal`.

For the first two, the broker checks only the address it hands over. It can't see where the person's browser goes from there, such as after a redirect.

### The agent opens a page's step by its number

Some obstacles need the person's own browser. When a page names an `https` address for that, the broker gives the step a short number. An address with a user name or a password in it gets none. The `obstacle` of a result or a snapshot holds it as `stepNumber`:

```ts
const { obstacle } = await broker.snapshotAccessibility({ partition: "auth" });
if (obstacle?.stepNumber !== undefined) await broker.openStep(obstacle.stepNumber);
```

The agent never has to repeat a long address. If the address holds a known secret, the agent reads it cleaned, and the real one opens.

A step keeps its number while the page stays. After a reload or a move, the old number opens nothing, and `openStep` fails with `step_gone`. Take a snapshot then to see what the page asks for. The broker never uses a number twice.

Right before the address opens, `openStep` reads the page once more. If the page no longer asks for the step, it fails with `step_gone`. If that look fails, or your secrets can't be read, nothing opens either. The page can still change in the moment between the look and the opening, because no browser does both at once.

### The broker cleans each snapshot

Before every snapshot, the broker calls your `secrets` function, so a new password counts at once. It then replaces each secret with `[REDACTED]` in every text, whether the page holds it as written, spelled as in a URL, escaped inside JSON or in base64. It also drops what a password field holds, known or not. The addresses that `navigate` returns are cleaned in the same way.

If `secrets` fails, or the shell returns a broken snapshot, the agent gets `snapshot_not_cleaned` and nothing of the page. A `secrets` function that takes longer than 5 seconds counts as failed. If your password store asks for a fingerprint first, raise the limit with `secretsTimeoutMs`.

`navigate` asks for the secrets too, and opens the page even when they can't be read. The agent then learns only that the page opened, or that it answered 403 or left the list. The result is a `WithheldPage`, whose only field is `isWithheld: true`, so check for that field before you read an address.

The broker can't remove these:

- **A secret you didn't name.** Only password fields are cleaned without your help.
- **A secret in another form.** The broker misses one in another Unicode form, and one that a page splits over two elements. It finds one in lower case only in the host of an address, because browsers write hosts so, and misses any other change of case. It also misses some JSON escapes, such as `\u00e4` for `ä` or `\/` for a slash.
- **A secret that ends with a line break**, when the page holds it without one. Trim what you read from a file.
- **Text in a frame from another site.** The broker checks the address of the whole page only.

### Treat the text of every page as untrusted

A page can hold sentences meant to steer your agent, on a listed site too. A 403 page is no exception. `navigate` fails with `page_refused` when a page answers 403 and names no obstacle, and it doesn't try again. The agent may still read that page, and its text is as untrusted as any other. The drawer reports no status, so a 403 there goes unnoticed.

### Errors tell the agent little and your app everything

The broker throws a `BrowserBoundaryError`, which `isBrowserBoundaryError()` recognises. The agent may read its `message`, which holds no full address and no text from a page. When a profile shows a page off its list, the message names the host. A bad page can choose a name that contains words for your agent. So the broker removes known secrets from the name, and says that the page chose it.

When the shell fails, or your `secrets` function fails for a snapshot or a step, the original error is in `cause`. Keep `cause` for your app, because it can hold page text or a secret. For a step whose address held a known secret, `cause` is a cleaned copy with only the name and the message.

| Code | What happened |
| --- | --- |
| `egress_host_blocked` | The site isn't on the list, or its kind of address isn't allowed |
| `page_refused` | The page answered 403 and named no obstacle |
| `step_gone` | No page asks for a step with this number now, or no step ever had it |
| `snapshot_not_cleaned` | Your secrets can't be read for a snapshot or a step, or the shell's snapshot is broken |
| `invalid_login_signal` | The shell returned anything but a list of cookie names |
| `shell_failed` | The shell rejected a call, or its answer to `navigate` is broken |
| `invalid_sites` | A list of sites is missing or malformed |
| `invalid_timeout` | `secretsTimeoutMs` isn't a whole number from 1 to 2147483647 |
| `broker_closed` | The broker was closed before the call, or while it ran |

When you stop a call with a `signal`, it rejects at once with the signal's own reason. When you close the broker, every running call fails, and nothing reaches the agent afterwards. If an address was being opened in the person's own browser, nobody knows whether it opened, and the error says so.

The broker has no method yet to fill in a password or upload a file.

## A shell implements one interface

`BrowserShellAdapter` is that interface. A shell implements every method, and it offers two browser profiles, called partitions: `public` holds no sign-ins, and `auth` holds the user's.

| Method | What it does |
| --- | --- |
| `navigate` | Opens a page in one profile, and returns its final address, its status and any obstacle |
| `setDrawerState` | Shows or hides the drawer, the pane where the user sees a site in the `auth` profile |
| `onVerifiedOriginChanged` | Reports each page that loads and each new address, with its host and its profile |
| `snapshotAccessibility` | Returns a page as a list of elements |
| `blindInsertText` | Types a text that the agent never sees into a password field |
| `blindUploadApprovedFile` | Gives a file that the user approved to a file field |
| `readSessionReadySignal` | Returns the names of the cookies a host would get |
| `openExternal` | Opens an address in the person's own browser |

A shell also gives itself a short name in `kind`. The contract has no method yet to click, scroll or type ordinary text.

### A shell reports every load before the call returns

The broker learns from `onVerifiedOriginChanged` that a page is new. A shell therefore reports every load, also when the same address loads again. If a call caused the load, the report comes before that call resolves or rejects.

A page can also change its own history without a load. Report that when the address changes, a new fragment included. When the address stays the same, report nothing.

If a shell breaks this rule, the broker opens too little and never too much. A late report makes a step's number stop working too soon. A reload that nobody reports leaves the number as it is, and `openStep` still opens only what the page asks for now.

### An obstacle is something that only a person can do

A shell reports an obstacle when it opens a page, and again when it takes a snapshot, because a login box can open later. `OBSTACLE_KINDS` lists the five kinds:

- **`login`**: a sign-in.
- **`mfa`**: a second code, such as one from a phone.
- **`payment`**: a payment.
- **`captcha`**: a check that the visitor is human.
- **`oauth`**: a sign-in through another company.

A page that refuses with a plain 403 names no obstacle. When the person must act outside the shell's window, the obstacle carries an `externalUrl`. A shell gives no number, because the broker adds it.

### A snapshot still holds the page's secrets

`PageSnapshot` lists the page's elements, each with a `ref`, a role and a name. A fill or an upload passes the `ref` back to say which field it means. The shell passes on what the page holds and marks password fields with `isPassword`. After a fill, the field's `value` can hold the password. The broker removes it, so let the agent read snapshots only through the broker.

### A password goes only to the site it belongs to

A fill and an upload name the site they are meant for, such as `https://shop.example`. The shell compares that site with the page at the moment it acts. If the page has moved to `https://shop.example.evil.test`, the shell types nothing and rejects. The scheme and the port must match too.

A shell also refuses these by itself:

- a page or a site without `https`;
- the `public` profile;
- a password for any field that isn't a password field;
- a file for anything that isn't a file field.

Any rejection means that the call failed. No part of it holds the password.

An upload carries no hash. Your app must check that the file is the approved one before it calls the shell.

The contract compares the site of the whole page. It has no rule yet for a field inside a frame from another site, so don't fill one.

### A signal stops a call that hangs

Every method that returns a promise takes a `signal`. A call whose signal has aborted before it starts does nothing and rejects.

If you stop a fill or an upload while it runs, nobody knows whether the text or the file reached the page. Look at the page before you try again.

### Cookie names can show that the user is signed in

`readSessionReadySignal` returns names and never a value. A cookie that a parent domain set for its subdomains counts too. Many shops give a `session` cookie to every visitor, so your app must know which name means that the user is signed in.

## Test your shell with the conformance suite

`runShellConformance()` checks every method of your shell and reports which cases passed and which failed. The name of each case starts with a method, or with `kind`, so a failure names what is broken. Seven cases run your shell behind the broker, and their names say so:

```ts
import { runShellConformance } from "@buildanagent/browser-boundary/testing";

const { failed } = await runShellConformance(makeShell);
for (const { name, error } of failed) console.error(`${name}: ${error}`);
```

You write `makeShell`, a `ShellFactory` that returns a `ShellUnderTest` for each case. It must do five things:

1. Make a shell with nothing open.
2. Serve the pages that a case asks for, without a request leaving the machine. Your `ShellUnderTest.servePage` must honour every field of `FakePage`, or a case can pass without testing anything. Serve each button named in `fileFields` as a real file field, and every other button as an ordinary one.
3. Show what the pages received and what opened in the person's own browser. The functions for that may return promises.
4. Name a file that the shell can read in `ShellUnderTest.uploadPath`. The cases upload it.
5. Close the shell after the case, if it needs closing. The suite calls the optional `ShellUnderTest.dispose` for that.

To run each case as a test of its own, loop over `shellConformanceCases()`. Neither function needs a test runner. A case fails when it is still running 10 seconds after its shell is made, so a method that never settles can't hold up the rest.

### Check yourself what the suite can't

A shell that passes can still break the contract in these ways:

- **A page that moves during a fill.** One case moves the page while the shell works. A shell that checks the site and types in two separate steps can still pass, if the move doesn't fall between them. Bind the typing to the page you checked.
- **The drawer.** The suite can't see whether `visible` and `showLocationBar` do what they say.
- **Frames.** No case has a field in a frame from another site.
- **The user.** No case has the user change the address or reload the page.
- **The history.** No case has a page change its own history without a load.
- **A field that changes.** No case changes a password field into another field before the fill.
- **A parent domain's cookies.** No case sets one.
- **A call stopped midway.** Except for a page load, the suite stops a call right after it starts. If your shell has finished by then, the case passes without testing the stop.
- **Late mistakes.** The suite waits 50 milliseconds before it concludes that nothing was typed, uploaded or opened.

## Script pages with the fake shell

`fakeShell()` opens only the pages you script, and it passes the same suite. A page can redirect, move to another by itself, set cookies or ask for one, never finish loading, or grow an obstacle after it has opened. `FakePage` lists every field.

After a test, read `typed`, `uploaded`, `openedExternally` and `drawer` to see what the shell did. Those records hold the typed texts, so use made-up passwords in tests.

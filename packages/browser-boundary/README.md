# @buildanagent/browser-boundary

This package holds the contract between a buildanagent agent and a browser window. Build a shell on it, such as an Electron app or a Chrome extension, when your agent must read pages where the user is signed in and must never see a password.

> **Not on npm yet, and still changing.** Don't install this package: npm has no release of it. No real shell exists so far, so the contract will change until one does. Expect a shell you write today to need changes with later versions.

This code gives a test a shell with one page, and opens that page in the user's signed-in profile:

```ts
import { fakeShell } from "@buildanagent/browser-boundary/testing";

const shell = fakeShell({ pages: [{ url: "https://shop.example/cart", obstacle: { kind: "login" } }] });
const { obstacle } = await shell.navigate({ partition: "auth", url: "https://shop.example/cart" });
```

The result names the obstacle `login`, so your app knows that a person must sign in before the agent goes on.

## A shell implements one interface

`BrowserShellAdapter` is that interface. A shell implements every method, and it offers two browser profiles, called partitions: `public` holds no sign-ins, and `auth` holds the user's.

| Method | What it does |
| --- | --- |
| `navigate` | Opens a page in one profile, and returns its final address, its status and any obstacle |
| `setDrawerState` | Shows or hides the drawer, the pane where the user sees a site in the `auth` profile |
| `onVerifiedOriginChanged` | Reports each new address, with its host and its profile, whoever changed it |
| `snapshotAccessibility` | Returns a page as a list of elements |
| `blindInsertText` | Types a text that the agent never sees into a password field |
| `blindUploadApprovedFile` | Gives a file that the user approved to a file field |
| `readSessionReadySignal` | Returns the names of the cookies a host would get |
| `openExternal` | Opens an address in the person's own browser |

A shell also gives itself a short name in `kind`. The contract has no method yet to click, scroll or type ordinary text.

### An obstacle is something that only a person can do

A shell reports an obstacle when it opens a page, and again when it takes a snapshot, because a login box can open later. `OBSTACLE_KINDS` lists the five kinds:

- **`login`**: a sign-in.
- **`mfa`**: a second code, such as one from a phone.
- **`payment`**: a payment.
- **`captcha`**: a check that the visitor is human.
- **`oauth`**: a sign-in through another company.

A page that refuses with a plain 403 names no obstacle. When the person must act outside the shell's window, the obstacle carries an `externalUrl`.

### A snapshot still holds the page's secrets

`PageSnapshot` lists the page's elements, each with a `ref`, a role and a name. A fill or an upload passes the `ref` back to say which field it means. The shell passes on what the page holds and marks password fields with `isPassword`. After a fill, the field's `value` can hold the password. Remove secrets from the snapshot before a model reads it.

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

`runShellConformance()` checks every method of your shell and reports which cases passed and which failed. The name of each case starts with a method, or with `kind`, so a failure names what is broken:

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
- **The user.** No case has the user change the address.
- **A field that changes.** No case changes a password field into another field before the fill.
- **A parent domain's cookies.** No case sets one.
- **A call stopped midway.** Except for a page load, the suite stops a call right after it starts. If your shell has finished by then, the case passes without testing the stop.
- **Late mistakes.** The suite waits 50 milliseconds before it concludes that nothing was typed, uploaded or opened.

## Script pages with the fake shell

`fakeShell()` opens only the pages you script, and it passes the same suite. A page can redirect, move to another by itself, set cookies or ask for one, never finish loading, or grow an obstacle after it has opened. `FakePage` lists every field.

After a test, read `typed`, `uploaded`, `openedExternally` and `drawer` to see what the shell did. Those records hold the typed texts, so use made-up passwords in tests.

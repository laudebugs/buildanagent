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
- **`readSessionReadySignal`** answers only for sites on the `auth` list. Give it the port too when your list names one. A site chooses the names of its cookies, so the broker removes your known secrets from them. If your secrets can't be read, the call fails with `snapshot_not_cleaned`. When the shell returns anything but a list of cookie names, it fails with `invalid_login_signal`.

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
- **A secret that ends with a line break**, when the page holds it without one. When you read it from a file, cut off the line break at the end.
- **Text in a frame from another site.** The broker compares only the page's own address with your list. Each element in a frame names its frame's site in `frames`, so your app and the agent can tell where the text comes from.

### The agent can fill in a password without seeing it

Give the broker a `SecretStore` as `passwords`, and the agent asks for a password by its name in that store, the `handle`:

```ts
import { createBrowserBroker } from "@buildanagent/browser-boundary";

const sites = { public: [], auth: ["shop.example"] };
const broker = createBrowserBroker({ shell, sites, secrets: () => [], passwords });
await broker.fillPassword({ partition: "auth", targetRef, handle: "shop" });
```

`targetRef` is the `ref` of a password field from a snapshot. The call returns nothing about the password. The broker can't type a user name or submit the form yet.

Write the store yourself, or use [the one on the system keychain](#keep-the-passwords-in-the-system-keychain). A store's `siteOf` returns the site of a password, and its `readPassword` returns the password with that site. Both return `undefined` for a handle that the store doesn't know. In a store of your own, follow four rules:

- **`siteOf` asks nobody and reads no password.** Keep the site where it can be read by itself. Otherwise the person is asked for two fingerprints, the first before the broker has compared any site.
- **A handle is only a name.** It can be any text that the model wrote, so never make it part of a path or a command.
- **Both stop when their `signal` says so.** A call whose signal has aborted before it starts asks nobody and rejects. When the signal aborts later, the call rejects and closes the prompt that it opened, if it can. This happens when the call is stopped, when the broker is closed and when the time is up.
- **No error holds a password.** The broker cleans an error only of passwords that it has already read.

Run `secretStoreConformanceCases()` on your store in its tests. The cases only pass a signal that has already aborted. So they can't see three things: whether `siteOf` asks the person or reads the password, what an error holds when the store itself fails, and whether a running call rejects and closes its prompt when the signal aborts. Check these yourself. For tests of your app, `memorySecretStore()` holds made-up passwords in memory.

Each password belongs to one exact site, written as `https://shop.example` or `https://shop.example:8443`. Host and port must match in full, and there is no wildcard. If a shop signs in on a second host, store a second entry. A path, a slash at the end or `:443` makes the entry unusable, and the fill fails with `secret_store_failed`.

A password with a line break in it fails in the same way. A browser drops the line break, so the broker could not find the password on the page again. When you read it from a file, cut off the line break at the end.

The broker compares the site of the form with the site of the password first. If they differ, the fill fails with `secret_host_mismatch`, and the store is never asked for the password. The broker looks at the page again right before the shell types.

A form can sit in a frame from another site. Then these rules apply:

- The site of the form's own frame must be the password's site. A copycat's form inside the shop's own page gets nothing.
- The page and every frame around the form must be on the `auth` list. The form's own site doesn't have to be.

Six more things to know:

- **The store may take 60 seconds for each fill.** The limit covers both of its answers together, and gives a person time for a fingerprint. A wait for an earlier fill or a look at the page doesn't count. Change the limit with `passwordsTimeoutMs`. After that, nothing is typed, even if the answer still comes. The `signal` that your store gets aborts then.
- **The shell may take 30 seconds for each step.** The steps are the two looks at the page and the typing. Change the limit with `fillStepTimeoutMs`. After that, the fill fails with `shell_failed`. When a look took too long, the agent reads that nothing was typed. When the typing took too long, it reads that nobody knows whether the password reached the page. A slow shell can still type it later. It then compares the sites at that moment, so the password can only land in a form of its own site.
- **A page can change a password.** Some pages cut off a long one as it is typed. The shell then empties the field, and the fill fails with `shell_failed`. The agent reads what it reads whenever the shell rejects a call: that the browser failed, and that it should read the page before it goes on.
- **Fills run one after the other.** If you stop one, or its limit has passed, the next gets its turn at once.
- **A password stays hidden after it was read.** The broker removes it from every later snapshot, address, cookie name and error, also when `secrets` doesn't name it. A new broker doesn't know it, so name your passwords in `secrets` too when they may show up after a restart.
- **Your app's rules still decide.** The broker asks nobody before it fills in a password.

Let the person type a very short password, such as a PIN of four digits, and keep it out of the store. The broker fills it in, but two things can go wrong afterwards:

- **The page can break for the agent.** The broker replaces the same digits everywhere, also in a `ref`. The next fill then finds no field.
- **The agent can guess the password.** It can open addresses such as `?q=4711`, and see which one comes back with `[REDACTED]`.

The same holds for a very short text in `secrets`.

### Keep the passwords in the system keychain

`createKeychainSecretStore()` makes a store on the login keychain of a Mac, the Credential Manager of Windows or the Secret Service of Linux. It needs one more package, in exactly this version: `npm install --save-exact @napi-rs/keyring@2.1.3`. The store refuses any other version, because an older one can lose the passwords on Linux without an error. The library's files for Linux contain `libdbus`, which is licensed under `AFL-2.1 OR GPL-2.0-or-later`.

```ts
import { createKeychainSecretStore } from "@buildanagent/browser-boundary/node";

const passwords = await createKeychainSecretStore({ service: "My Shopping Agent" });
await passwords.save("shop", { site: "https://shop.example", password: "made-up-horse" });
```

Give `passwords` to the broker, and give the agent neither `save` nor `remove`. The person sees the entries in their keychain under the `service` name. The sites are next to the passwords, under the same name with ` (sites)` at the end. If you change the name later, the store no longer finds the old entries. The name can't end in ` (sites)` itself.

- **`save(handle, { site, password })`** replaces what was there, the site included. It refuses an empty password, one with a line break, and a site that isn't an exact `https` origin. It also refuses an entry that is too long, and a handle that is empty, holds a NUL character or takes more than 513 bytes. Nothing changes then. The other calls treat such a handle as unknown.
- **`remove(handle)`** deletes the password first and then the site. When the keychain holds neither entry, or the handle is one that `save` refuses, it does nothing.
- **An entry holds 1,280 characters, on every system.** That is what Windows can store. The handle, the site and about 90 characters of our own count towards it. An emoji, a quote or a backslash counts twice, and a control character up to six times.
- **Handles that differ only in upper and lower case are the same on Windows.** When "shop" is saved there, `save` and `remove` fail with `handle_taken` for "Shop", and nothing changes.
- **A call can stop halfway.** After a `save` that stopped between its two entries, the handle gives no password until you save it again, and not the old one either. If it failed before that, the old password stays. After a failed `remove`, the password may still be there, so call `remove` again. The same is true when you stop a call through its `signal`, or when the program ends.
- **Somebody can edit the keychain by hand.** If only the site was deleted, the handle looks unknown, but the password is still there. Call `remove` for that handle. When the site's entry is missing or damaged, `save` and `remove` open the password's entry to see whose it is, and that can open a prompt. If access is refused, nothing changes and the password stays.
- **Let only one process save and remove.** The store puts its own calls in order, but not those of another process. When two processes change one handle at the same time, a password can stay under a handle that looks unknown. Two processes that save one handle at the same time can both succeed and still leave it without a password. Save it again then.
- **On Linux, a Secret Service must run**, such as GNOME Keyring or KWallet. Without one, `createKeychainSecretStore()` fails, and nothing is stored anywhere else.

When the keychain fails a call, or the store can't use what it finds there, the call rejects with a `KeychainError`. Its `code` says why, and its text holds no password, site or handle. When the broker passes such an error on as the `cause` of its own, it keeps the `code`, unless a known secret is part of it. Check `code`, and not `instanceof KeychainError`, because the broker may pass on a copy that is a plain `Error`.

#### What the keychain doesn't protect

These limits come from the library's source, its documentation and what we know about the systems. We tried the store on a real keychain once, on one Mac whose keychain was unlocked: it saved a made-up password, read it, replaced it with a second one and removed it. Nobody has tried a locked keychain, a refused prompt, an entry of another program, Windows or Linux yet.

- **The keychain may not ask before a password is read.** In our one try, the unlocked Mac seems to have asked nothing when the Node program read entries that it had saved itself: the test finished in under a second. The library can't request a fingerprint. So your app's approval rules decide whether the person is asked before a sign-in.
- **`siteOf` can still open a prompt**, for example when the keychain is locked. The prompt then appears before the broker has compared any site.
- **On a Mac, other scripts may be able to read the entries.** The system probably sees only the Node program, and not which script it runs. Any script that the same Node program runs could then read every password in the store.
- **On Windows, any program that the same person runs can probably read the entries.** The library saves them as [generic credentials](https://learn.microsoft.com/en-us/windows/win32/api/wincred/ns-wincred-credentialw) and sets no protection for a single program.
- **On Linux, any program in the same session can probably read the entries** while the keychain is unlocked. The library sets no protection for a single program there either.
- **Windows may carry the entries to the person's other computers.** This happens in networks with roaming profiles, because the library saves entries with the setting that [allows it](https://learn.microsoft.com/en-us/windows/win32/api/wincred/ns-wincred-credentialw). The library gives us no way to change that.
- **A Mac may ask again after a Node update**, once for each entry, because the access belongs to the program that saved it.
- **A Mac reports a cancelled prompt as `keychain_failed`**, with the library's code `PlatformFailure`. Only some refusals arrive as `keychain_refused`. A prompt that is cancelled during `save` may be followed by a second one.

#### One prompt at a time

The library can't close a system prompt. When a sign-in is stopped or its time is up, its prompt stays open, and answering it types nothing. The next call waits for the answer, but not always to the end:

- A call with a `signal`, such as every call of the broker, waits until its signal aborts. It leaves the queue at once then.
- A call without a `signal` waits one minute for its turn, and then fails with `prompt_open`. Once it has its turn, it waits as long as its own prompt is open.

A call that already reached the keychain can't be taken back. So a `save` or `remove` that you stop can still change one entry. A prompt that nobody answers probably also keeps the Node process from ending by itself. Nobody has tried that yet.

### Treat the text of every page as untrusted

A page can hold sentences meant to steer your agent, on a listed site too. A 403 page is no exception. `navigate` fails with `page_refused` when a page answers 403 and names no obstacle, and it doesn't try again. The agent may still read that page, and its text is as untrusted as any other. The drawer reports no status, so a 403 there goes unnoticed.

### Errors tell the agent little and your app everything

The broker throws a `BrowserBoundaryError`, which `isBrowserBoundaryError()` recognises. The agent may read its `message`, which holds no full address and no text from a page. When a profile shows a page off its list, the message names the host. A bad page can choose a name that contains words for your agent. So the broker removes known secrets from the name, and says that the page chose it.

When the shell, your `secrets` function or your password store fails, the original error is in `cause`. Keep `cause` for your app, because it can hold page text or a secret. In two cases a shell's or the store's error is a cleaned copy: for a step whose address held a known secret, and after every failure once the broker has read a password. The copy has only the name, the message and the `code`. It keeps a `code` only when it is one word of up to 40 letters and underscores, and no known secret is part of it.

| Code | What happened |
| --- | --- |
| `egress_host_blocked` | The site isn't on the list, or its kind of address isn't allowed |
| `page_refused` | The page answered 403 and named no obstacle |
| `step_gone` | No page asks for a step with this number now, or no step ever had it |
| `snapshot_not_cleaned` | Your secrets can't be read for a snapshot, a step or the names of cookies, or the shell's snapshot is broken |
| `auth_partition_required` | A password was meant for the `public` profile |
| `password_field_not_found` | The page has no password field with this `ref` now |
| `secret_not_found` | The store knows no password under this handle, or the broker has no store |
| `secret_host_mismatch` | The form belongs to another site than the password |
| `secret_store_failed` | The password store failed, took too long or gave an answer that can't be used |
| `invalid_login_signal` | The shell returned anything but a list of cookie names |
| `shell_failed` | The shell rejected a call, took too long for a step of a fill, or its answer to `navigate` is broken |
| `invalid_sites` | A list of sites is missing or malformed |
| `invalid_timeout` | `secretsTimeoutMs`, `passwordsTimeoutMs` or `fillStepTimeoutMs` isn't a whole number from 1 to 2147483647 |
| `broker_closed` | The broker was closed before the call, or while it ran |

When you stop a call with a `signal`, it rejects at once with the signal's own reason. When you close the broker, every running call fails, and nothing reaches the agent afterwards. If an address was being opened in the person's own browser, or a password was being typed, nobody knows whether that worked, and the error says so.

The broker has no method yet to upload a file.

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

If a shell breaks this rule, a step may stop working too soon, but none opens what the page doesn't ask for now. A reload that nobody reports leaves the number as it is, and `openStep` still opens only what the page asks for now.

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

An element in a frame lists the sites of its frames in `frames`, outermost first. Take each site from the browser itself, and never from the frame's address. A frame sandboxed without `allow-same-origin` has no site, whatever its address says, and neither has a frame inside it. Write `null` as a text for such a frame, and for one whose site you can't tell.

A whole page can lack a site too, when its server sends it with `Content-Security-Policy: sandbox` without `allow-same-origin`. Sites often do that with files from their users. Set `isWithoutSite` in the snapshot of such a page, and of one whose site you can't tell.

### A password goes only to the site it belongs to

A fill and an upload name the site they are meant for, such as `https://shop.example`. The shell compares that site with the page at the moment it acts. For a field in a frame, `site` is the site of the field's own frame, and `sitesAround` names the page and every frame around it. All of them must match, in that order. The site is always the origin that the browser itself uses, so a page or a frame without one matches nothing. If the page has moved to `https://shop.example.evil.test`, the shell types nothing and rejects. The scheme and the port must match too.

A shell also refuses these by itself:

- a page, a frame or a site without `https`;
- the `public` profile;
- a password for any field that isn't a password field;
- a file for anything that isn't a file field.

A page can change a password as it is typed. `maxlength` cuts it off, for example, and the snapshot would then show a text that the broker doesn't know. So the shell compares the field with the password once it has typed. If they differ, it empties the field and rejects.

Any rejection means that the call failed. No part of it holds the password or its length, and the result of the comparison stays in the shell.

An upload carries no hash. Your app must check that the file is the approved one before it calls the shell.

### A signal stops a call that hangs

Every method that returns a promise takes a `signal`. A call whose signal has aborted before it starts does nothing and rejects.

If you stop a fill or an upload while it runs, nobody knows whether the text or the file reached the page. Look at the page before you try again.

### Cookie names can show that the user is signed in

`readSessionReadySignal` returns names and never a value. A cookie that a parent domain set for its subdomains counts too. Many shops give a `session` cookie to every visitor, so your app must know which name means that the user is signed in.

## Test your shell with the conformance suite

`runShellConformance()` checks every method of your shell and reports which cases passed and which failed. The name of each case starts with a method, or with `kind`, so a failure names what is broken. Nine cases run your shell behind the broker, and their names say so:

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

- **A page that moves during a fill.** Two cases move the page or a frame while the shell works. A shell that checks the site and types in two separate steps can still pass, if the move doesn't fall between them. Bind the typing to the page and the frame you checked.
- **The drawer.** The suite can't see whether `visible` and `showLocationBar` do what they say.
- **The focus.** A command that types into whatever has the focus, such as CDP's `Input.insertText`, can miss the field you checked, because a page can move the focus in between. No case does that. Set the value of the checked field itself. A page doesn't notice a value set that way, so send the field an `input` and a `change` event, and compare the field with the password after them.
- **Frames that take their site from around them.** A frame at `about:blank` or `about:srcdoc` has the site of the document around it, and a frame inside a sandboxed one has none. No case has either.
- **A broken certificate.** The contract asks only for `https`. If a person can accept a page whose certificate is broken, no case notices, so refuse to type there.
- **Other frames.** No case has a frame that loads again before the fill, one with a `data:` address, or one that the page adds later.
- **The user.** No case has the user change the address or reload the page.
- **The history.** No case has a page change its own history without a load.
- **A field whose value your snapshot leaves out.** One case has a page that cuts the password. If your snapshot never shows the value of a password field, the case can't see whether you emptied it.
- **Other changes to a password.** One case has a page that cuts it. No case has a page that changes it and keeps its length, such as to capitals, so compare the whole text. The suite looks for a length only in the rejection's message, so put none in its `cause` or its other fields.
- **A field that changes.** No case changes a password field into another field before the fill.
- **A parent domain's cookies.** No case sets one.
- **A call stopped midway.** Except for a page load, the suite stops a call right after it starts. If your shell has finished by then, the case passes without testing the stop.
- **Late mistakes.** The suite waits 50 milliseconds before it concludes that nothing was typed, uploaded or opened.

## Script pages with the fake shell

`fakeShell()` opens only the pages you script, and it passes the same suite. A page can redirect, move to another by itself, set cookies or ask for one, never finish loading, hold frames, or grow an obstacle after it has opened. `FakePage` lists every field.

After a test, read `typed`, `uploaded`, `openedExternally` and `drawer` to see what the shell did. Those records hold the typed texts, so use made-up passwords in tests.

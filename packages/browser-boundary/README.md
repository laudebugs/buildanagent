# @buildanagent/browser-boundary

This package stands between a buildanagent agent and a browser window. Its broker opens only the sites you list and removes known secrets from each page before the agent reads it. Its contract tells you how to build a shell, such as an Electron app or a Chrome extension. Use both when your agent must read pages where the user is signed in and must never see a password.

> **Not on npm yet, and still changing.** Don't install this package: npm has no release of it. No real shell exists so far, so the contract will change until one does. Expect a shell you write today to need changes with later versions.

This code gives a test a shell with one page, and opens that page in the user's signed-in profile:

```ts
import { fakeShell } from "@buildanagent/browser-boundary/testing";

const shell = fakeShell({ pages: [{ url: "https://shop.example/cart", obstacles: [{ kind: "login" }] }] });
const { obstacles } = await shell.navigate({ partition: "auth", url: "https://shop.example/cart" });
```

The result lists the obstacle `login`, so your app knows that a person must sign in before the agent goes on.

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

Some obstacles need the person's own browser. When a page names an `https` address for that, the broker gives the step a short number. An address with a user name or a password in it gets none. A result and a snapshot list each obstacle in `obstacles`, with its number as `stepNumber`:

```ts
const { obstacles } = await broker.snapshotAccessibility({ sessionId, partition: "auth" });
const step = obstacles.find(({ kind }) => kind === "oauth");
if (step?.stepNumber !== undefined) await broker.openStep(step.stepNumber);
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
- **The shell may take 30 seconds for each step.** The steps of a fill are the two looks at the page and the typing. Change the limit with `shellStepTimeoutMs`. After that, the fill fails with `shell_failed`. When a look took too long, the agent reads that nothing was typed. When the typing took too long, it reads that nobody knows whether the password reached the page. A slow shell can still type it later. It then compares the sites at that moment, so the password can only land in a form of its own site.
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

### The agent clicks and types only where a person has allowed it

`click`, `typeText` and `scroll` act on the page that a profile shows. In the `auth` profile, the first click or text on a site fails with `approval_required`, and the page notices nothing. The error names the site in `sites`, and the button or field in `element`. Ask a person, record their yes, and let the agent try again:

```ts
broker.allowActions({ sessionId, sites: ["https://shop.example"] });
await broker.click({ sessionId, partition: "auth", targetRef });
```

**The broker can't tell whether you asked.** An app can call `allowActions` without asking anybody, and the agent may then act on those sites. So call it only after a person has said yes. No option turns the question off.

For a yes that covers only this step, name the step and pass on the `element` that the person saw:

```ts
const { sites = [], element } = error;
if (element !== undefined) {
  broker.allowActions({ sessionId, sites, only: { action: "click", targetRef, element } });
}
```

An `element` has a `role`, a `name` and, for a box, its `state`. The broker reads your `secrets` before it asks, and replaces them there. If it can't read them, the action fails with `snapshot_not_cleaned`, and nothing is done. The page chooses the name, so show it as text and trust nothing in it.

`allowActions` takes such a yes only while it fits the question. Otherwise it throws, and the agent must try the action again, so that the person is asked anew:

- **`element_changed`**: the agent has read another role, name or state under the same `targetRef` since the question. That counts even if only a hidden secret in the name is another, because the person couldn't see it.
- **`element_not_found`**: the broker doesn't remember the question. It forgets all of them when a page loads in `auth` or the program restarts, and a session's own with `withdrawActions`. It keeps the newest 100, and only the newest one for each element and session.

When the same action asks again, close the older question. If both show the same text, the broker takes a yes to the older one for a yes to the newer one.

**A site's name can hold a secret.** The broker replaces no secrets in `sites`, because you need the real names for `allowActions`. When your list has an entry such as `*.shop.example`, a page chooses the part before it. So check `sites` before you write them to a log.

A yes covers clicks and texts, and this is how far it reaches:

- **One session.** It doesn't count for another `sessionId`, although several sessions can share the window.
- **The exact site.** A yes for `https://shop.example` doesn't cover `https://pay.shop.example`. If the element is in a frame, the page's site and each frame's site need a yes, and `sites` names every one that lacks it.
- **The whole session, or one step.** With `only`, the yes covers one click or one text, and that step uses it up. If the browser says that nothing was clicked or typed, for example because something covers the button, it still counts for exactly that step. If the element gets another role or name, or a box another state, the person is asked again. A page that loads ends it.

`withdrawActions({ sessionId })` takes back every yes of a session and forgets what it has read, so call it when the session is over. The broker stores nothing. After a restart, call `allowActions` again for each yes that the person gave for the whole session. A yes for one step can't be given again then: the agent must first read the page, and the person must be asked anew.

In `public`, nobody is signed in, so the agent acts there without a question.

#### Some steps always go to the person

Some pages ask for a payment, a second code, a human check or a sign-in through another company. A click or a text there fails with `person_required`, even with a yes, and even if the page also asks for something else. The agent can still read and scroll there, and hand the page over. On a plain sign-in page, it may press the button itself.

**The broker is only as good as the shell's detection of a payment.** If the shell doesn't name the obstacle, the broker can't know that a button buys something, and a click with a yes goes through.

A password field never takes an ordinary text. `typeText` then fails with `password_field_refused`, and the agent reads that it should fill in a stored password or hand the page over.

#### The agent acts only on what it has read

Each snapshot names its session, and a session can act only on the elements that it has read itself. Suppose that a button changes from "Save" to "Delete", and only session A has looked again. A click by session B then fails with `element_changed`, although A knows the new name. An element that B has never read fails with `element_not_found`.

The broker notes how the session has read the element at the moment when the agent asks for the action. Right before the action, it looks at the page and compares the element's role and name. If the page shows another one, or the session has read another one meanwhile, nothing happens, and the agent must look again. So a snapshot that runs beside a click never changes what the agent decided on.

For a click on a tick box, a radio button or a switch, the state must be the same too. If the page has ticked a box since, a click would clear it. The agent's own click also changes the state, so it must look again before it clicks the box a second time.

On some pages, the agent reads neither what the fields hold nor the state of the boxes, because a person can have changed both. A click on such a box fails with `element_not_usable`, since the agent could undo what the person ticked. It can open the page again, or hand it over. There are three such cases, each until the page loads anew:

- A person had the page in a handoff.
- The browser brings back an earlier page, for example with its Back button.
- The page was open before your app made the broker.

If neither profile has shown a page when your app makes the broker, pass `startsWithEmptyWindow: true`. Then only the first case is left.

What the sessions have read is kept only in memory. The broker forgets it in these cases, and the agent then needs a new snapshot:

- **A page loads in the profile**, whichever session or person caused it. A new address without a load changes nothing.
- **A person takes the page over**, because they may have changed what a button stands for. That holds for every session, also when the page is the same afterwards.
- **The program restarts**, or your app calls `withdrawActions({ sessionId })` without `sites`.
- **A limit is reached.** The broker keeps up to 10,000 elements for each session, and up to 20 sessions for each profile. What was read longest ago is forgotten first. Of a longer snapshot, only the first 10,000 elements count, and `isPartlyRemembered` is true.

A password fill needs no such reading. It checks the field and the site of its form by itself.

A click or a text needs the page, the element's frame and every frame around it on the profile's list. Scrolling only looks, so it needs no yes, and it also reaches an element in a frame off the list. There is one exception: a frame without a site of its own, such as a sandboxed one, and in `auth` also a frame without `https`. The agent can't scroll to an element there, but it can scroll by the window.

A click can open a page of any site. If the site isn't on your list, it gets the request all the same. The agent reads that the click was done and that another page shows, and nothing of that page.

The results tell the agent what else it must know:

| Field | What it says |
| --- | --- |
| `hasNewPage` | Another page shows now, so the agent needs a new snapshot |
| `hasLoadFailed` | A page began to open and failed to load. The site may have got the request, so an order can have been sent |
| `prevented` | The browser stopped a download, a dialog box, a file picker, another app or an empty new window |
| `holdsText` | The field holds exactly the text. If it's false, the page has changed it |
| `enterRefused` | Why Enter wasn't pressed: the page changed after the text. With `obstacle`, only a person may go on |
| `hasMoved` | The page has scrolled |

### A person takes over where only they may act

At a sign-in, a payment or a check that the visitor is human, the agent hands the page to a person. A tool of yours reads the handoff's id from `ctx.handoffId()`, calls `handOver` with it, and returns the `details` as its pause:

```ts
const { details, hadLoginCookie } = await broker.handOver({ partition: "auth", handoffId });
const pause = { kind: "handoff", handoff: details } as const;
```

The window then tells the person that it is their turn, and the profile is locked. Until the handoff ends, every call that uses this profile fails with `profile_handed_over`. The other profile stays free, and `openExternal` still works. A call that already ran in the profile fails too, and its error says whether the page may have opened or the password may have arrived. No time limit ends the wait.

Give two functions of the broker to your harness, or to your agent's run in the SDK:

- **`checkHandoff`** finds out what happened after the person says "finished".
- **`onHandoffEnd`** opens the profile again, however the handoff ended.

Both find the profile by the handoff's id, which is also the id of the signed request. So one broker can serve several sessions.

If nobody will ever answer, call `releaseHandoff(handoffId)`. You need it when a session is given up, and when your tool fails after it has handed over. It counts as a cancel.

Make only one broker for each window. A second one doesn't know which pages the first one handed over, and it would read them while the person types.

#### One handoff is about one obstacle

A page can have several, such as a sign-in and a payment. A snapshot lists them all, always in this order: `login`, `oauth`, `mfa`, `captcha`, `payment`. The steps of a sign-in come first, because signing in often changes the rest of the page. The human check comes after them, because it is often a part of their form.

Without more from you, `handOver` takes the first one that it may hand over in the profile. To choose another, pass it on from the snapshot as it is:

```ts
const { obstacles } = await broker.snapshotAccessibility({ sessionId, partition: "auth" });
const obstacle = obstacles.find(({ kind }) => kind === "payment");
if (obstacle !== undefined) await broker.handOver({ partition: "auth", handoffId, obstacle });
```

The `details` and the window name only that obstacle, and `checkHandoff` judges only that one. So a sign-in can be `confirmed` while the page still asks for a payment. The agent finds the payment in its next snapshot, and can hand it over then.

What came of the step depends on the obstacle:

| Obstacle | Handed over in `public` | `confirmed` when |
| --- | --- | --- |
| `login`, `mfa`, `oauth` | No | The page asks for none of them any more and for no human check, and the site's cookie is new |
| `captcha` | Yes | The page no longer asks for one |
| `payment` | No | Never: the result is always `unknown`, because only the shop can confirm it |

For a sign-in or a payment in `public`, `handOver` fails with `auth_partition_required`, and the agent reads that it should open the page in `auth`.

Some pages can't be handed over in either profile. `handOver` then fails with `handoff_not_possible`, and nothing is locked. Such a page:

- has no obstacle, or not the one that you named;
- has no `https`, or no site of its own;
- has a known secret in the name of its site;
- asks to open an address with a `*` for a host;
- changes while it is handed over.

#### Name the cookie that means "signed in"

`checkHandoff` confirms a sign-in only by a cookie, so name one for each site:

```ts
import { createBrowserBroker } from "@buildanagent/browser-boundary";

const sites = { public: [], auth: ["shop.example"] };
const loginCookies = { "shop.example": "sid" };
const broker = createBrowserBroker({ shell, sites, secrets: () => [], loginCookies });
```

Choose a cookie that a visitor gets only by signing in, and that the host of the sign-in page gets. If `accounts.shop.example` signs people in and only `shop.example` gets the cookie, no sign-in is ever confirmed.

An entry can hold a wildcard, such as `*.shop.example`. When several entries cover a site, the most specific one counts: an exact host before a wildcard, and a longer wildcard before a shorter one.

The person can end on another listed site. The broker still checks the cookie of the site that asked for the sign-in:

| When the person says "finished" | On the sign-in's site | On another listed site |
| --- | --- | --- |
| The page asks for a sign-in step or a human check | `not_done` | `unknown` |
| The page asks for neither, and the cookie is new | `confirmed` | `confirmed` |
| The page asks for neither, and the cookie is missing | `not_done` | `unknown` |
| The page asks for neither, and the cookie was there before | `unknown` | `unknown` |

A page that still asks comes first, because some sites set their cookie before they ask for a second code. A cookie from before proves nothing, because an expired sign-in can leave one behind. The result is also `unknown` for a page off your list, and when the shell fails. For a site without an entry, it is `unknown` once the page asks for neither. A human check that ends on another site is `unknown` too.

#### What the agent may read afterwards

| What happened | What the agent reads |
| --- | --- |
| The handoff ended `confirmed`, `not_done` or `unknown` | The page, without what its fields hold |
| It ended `not_asked`, or `handOver` failed or was stopped after it had locked the profile | The same, but a page that a person had cancelled earlier stays closed |
| It ended `cancelled` | Nothing. Reading the page or acting on it fails with `handoff_cancelled` |
| A page loads anew, whoever caused it | The whole page. After a cancel, only a page that the agent opened with `navigate` or `setDrawerState` |
| The page changes only its address | What it could read before |
| The browser brings back a page | The least that it could read any time the profile left that page, and by default nothing that its fields hold. A cancelled page is closed again, and can be even after a person has finished a later handoff on it |

After a cancel, the agent can open another page, open the same address again, or hand the page over again. Such a call opens the profile only if it loaded the page that the window shows when the call ends. A click opens nothing for reading. If the agent clicks a link on an older page that it may still read, the page behind the link stays closed. If several pages load during the call, `navigate` can still tell its own by the final address. The drawer names none, so the profile then stays closed.

A page that always sends the browser on can stay closed on every try. The agent can then open another page first and this one afterwards. If the agent knows the address that the page moves to, it can open that one instead.

**Only field contents are hidden.** What a person typed can still reach the agent in two ways: a page can repeat it as text, such as an order summary with the address, and a form can put it into the page's own address. Neither is removed unless your `secrets` function names it.

By default, every page that comes back shows no field contents until it loads anew, because the window can hold pages from before the broker was made. If your app always starts with an empty window, pass `startsWithEmptyWindow: true` to `createBrowserBroker()`. A page that no person had in a handoff then keeps its fields when it comes back. Pass it only when neither profile has shown a page yet. Otherwise the agent can read what a person typed there. Anything but `true` or `false` fails with `invalid_option`, and so does the text `"false"` from an environment variable.

The broker knows pages by their address, and can't tell two pages in the history apart when they share one. The stricter restriction then counts for both when either comes back. For each profile, the broker remembers up to 10,000 addresses of pages with a restriction. When it must forget one, its restriction holds for every page that comes back.

A page can change its address without a load, and come back under any address that it had. So a restriction of the page holds for all of them. For each profile, the broker remembers up to 10,000 addresses of pages that had several. An address counts once for each page that may have had it. Above the limit, the broker forgets which addresses belong together. If a person then cancels on a page that had come back, every page that comes back is closed until the agent opens it anew. That holds for as long as this broker runs.

#### The window has 30 seconds for each step

A step is a look at the page, a read of its cookies, or a change of what the window tells the person. Change the limit with `shellStepTimeoutMs`, which holds for fills, clicks, texts and scrolls too. After that:

- **`checkHandoff`** answers `unknown`. It has up to two steps, so it can take 60 seconds.
- **`handOver`** fails with `shell_failed`. If it had locked the profile, the profile opens again.
- **`onHandoffEnd` and `releaseHandoff`** fail with `shell_failed`, but the profile is open already.
- **`restoreHandoffs`** fails with `shell_failed`, and the profiles stay locked.

Two reads fail no call. When the cookies can't be read before a handoff, the handoff goes on. A new cookie then can't confirm the sign-in, so it ends `unknown` instead of `confirmed`. When the page can't be read after a restart, the window gets no address for the step.

A slow window can show a handoff that has failed by then. The broker tells it again that the turn is over, and hides what fields hold until a page loads anew.

If the window can't end a handoff, it may go on asking the person to type, although the agent can use the profile. Once a page has loaded anew, the agent reads what they type. So when `onHandoffEnd` or `releaseHandoff` fails, tell the person that their turn is over.

#### An address with a secret goes only to the window

The details are signed, stored in the log and sent to connected programs. If the address to open outside holds a known secret, the details leave it out, and only the window gets it. An address of more than 2,048 characters is left out too, because a signed request can't hold it.

#### After a restart, the app names the handoffs that still wait

A new broker knows no handoff. Store `hadLoginCookie` with the handoff's id. Take the rest from the requests that your session still has pending: the `id` as `handoffId`, and `handoff` as the `details`:

```ts
await broker.restoreHandoffs(waiting);
```

The profiles are locked as soon as you make the call, so make it before the agent can use the broker. Without `hadLoginCookie`, a new cookie can't confirm a sign-in, so it ends `unknown` instead of `confirmed`. When the details hold no address, the broker looks at the page once. If the page asks for a step of the same kind on the same site, the window gets the address that it names now, unless it names several. The broker can't tell whether that is the step that was handed over, so the window can show the address of another company. The agent sees nothing of that. The broker opens no page, so bring the window's page back first.

Pass only handoffs that still wait. If you restore one that has already ended, its profile stays locked until you call `releaseHandoff` with its id.

A new broker doesn't know what a person did with the page that is open. So the agent reads it without what its fields hold, until a page loads anew. That also holds for a page that the person had cancelled, and the agent could then read its text. If you want it to stay closed, remember in your app which page was cancelled, and open another page before the agent reads.

A new broker also doesn't know the addresses that a page had before. Two things follow after a cancel:

- **More can be closed than needed.** When a person cancels before the broker has looked at the open page, the broker doesn't know which address to close. Every page that comes back is then closed, and the agent must open it anew. If the open page changes its address before that look, the same follows each later cancel on a page that had come back.
- **Less can be closed than needed.** When the page had another address before the restart, the browser can go back to that one. The agent then reads the page's text, without what its fields hold.

### Treat the text of every page as untrusted

A page can hold sentences meant to steer your agent, on a listed site too. A 403 page is no exception. `navigate` fails with `page_refused` when a page answers 403 and names no obstacle, and it doesn't try again. The agent may still read that page, and its text is as untrusted as any other. The drawer reports no status, so a 403 there goes unnoticed.

### Errors tell the agent little and your app everything

The broker throws a `BrowserBoundaryError`, which `isBrowserBoundaryError()` recognises. The agent may read its `message`, which holds no full address and no text from a page. When a profile shows a page off its list, the message names the host. A bad page can choose a name that contains words for your agent. So the broker removes known secrets from the name, and says that the page chose it.

When the shell, your `secrets` function or your password store fails, the original error is in `cause`. Keep `cause` for your app, because it can hold page text or a secret. In three cases a shell's or the store's error is a cleaned copy:

- for a step whose address held a known secret;
- for a handoff that the window can't show or end;
- for every failure after the broker has read a password.

The copy has only the name and the message. It also keeps the `code` when that is one word of up to 40 letters and underscores that holds no known secret. For a handoff, `cause` can instead say only that the shell's error was left out, because your secrets couldn't be read.

| Code | What happened |
| --- | --- |
| `egress_host_blocked` | The site isn't on the list, or its kind of address isn't allowed |
| `page_refused` | The page answered 403 and named no obstacle |
| `step_gone` | No page asks for a step with this number now, or no step ever had it |
| `snapshot_not_cleaned` | Your secrets can't be read for a snapshot, a handoff, a step, the names of cookies or a question to a person, or the shell's snapshot is broken |
| `auth_partition_required` | A password, or a handoff of a sign-in or a payment, was meant for the `public` profile |
| `password_field_not_found` | The page has no password field with this `ref` now |
| `secret_not_found` | The store knows no password under this handle, or the broker has no store |
| `secret_host_mismatch` | The form belongs to another site than the password |
| `secret_store_failed` | The password store failed, took too long or gave an answer that can't be used |
| `invalid_login_signal` | The shell returned anything but a list of cookie names |
| `approval_required` | A person must first allow the agent to act on the sites in `sites`. `element` names what it wants to click or type into |
| `person_required` | The page asks for a payment, a second code, a human check or a sign-in through another company |
| `element_not_found` | The page has no element with this `ref` now, or the agent hasn't read it |
| `element_changed` | The element or its page is no longer as the agent read it, or as the person saw it in a question |
| `element_not_usable` | The element is disabled or covered, takes no text, or is a box whose state the agent wasn't shown |
| `password_field_refused` | An ordinary text was meant for a password field |
| `invalid_action` | A click, a text or a scroll lacks something |
| `invalid_approval` | What you gave to `allowActions` or `withdrawActions` can't be used |
| `shell_failed` | The shell rejected a call, took too long for a step of a fill, an action or a handoff, or its answer to `navigate` or an action is broken |
| `profile_handed_over` | A person works in this profile now, or took it over while the call ran |
| `handoff_cancelled` | A person took the page over and left it unfinished, so the agent must open a page or hand this one over again |
| `handoff_not_possible` | The page can't be handed over, for example because it names no obstacle or has no `https`, or it changed meanwhile |
| `invalid_handoff` | A handoff has no id, or one that already waits, or a handoff to restore can't be used |
| `invalid_login_cookies` | An entry of `loginCookies` names no host or no cookie |
| `invalid_sites` | A list of sites is missing or malformed |
| `invalid_timeout` | `secretsTimeoutMs`, `passwordsTimeoutMs` or `shellStepTimeoutMs` isn't a whole number from 1 to 2147483647 |
| `invalid_option` | `startsWithEmptyWindow` is neither `true` nor `false` |
| `broker_closed` | The broker was closed before the call, or while it ran |

When you stop a call with a `signal`, it rejects at once with the signal's own reason. When you close the broker, every running call fails, and nothing reaches the agent afterwards. If a page was loading, an address was being opened in the person's own browser, a password was being typed or an action ran, nobody knows whether that worked, and the error says so.

The broker has no method yet to upload a file.

## A shell implements one interface

`BrowserShellAdapter` is that interface. A shell implements every method, and it offers two browser profiles, called partitions: `public` holds no sign-ins, and `auth` holds the user's.

| Method | What it does |
| --- | --- |
| `navigate` | Opens a page in one profile, and returns its final address, its status and its obstacles |
| `setDrawerState` | Shows or hides the drawer, the pane where the user sees a site in the `auth` profile |
| `onVerifiedOriginChanged` | Reports each page that loads and each new address, with its host and its profile |
| `setHandoffState` | Tells the person that it is their turn on a page, or that their turn is over |
| `snapshotAccessibility` | Returns a page as a list of elements |
| `blindInsertText` | Types a text that the agent never sees into a password field |
| `blindUploadApprovedFile` | Gives a file that the user approved to a file field |
| `clickElement` | Clicks an element, ticks a box or chooses an entry of a list |
| `enterText` | Puts an ordinary text into a field, and presses Enter if asked |
| `scrollPage` | Scrolls by the height of the window, or until an element can be seen |
| `readSessionReadySignal` | Returns the names of the cookies a host would get |
| `openExternal` | Opens an address in the person's own browser |

A shell also gives itself a short name in `kind`.

### A shell reports every load before the call returns

The broker learns from `onVerifiedOriginChanged` that a page is new. A shell therefore reports every load as soon as it happens, also when the same address loads again. If a report comes late, the broker can take a page where a person has typed since for a new one. If a call caused the load, the report comes before that call resolves or rejects. It also comes before any snapshot of the new page, or the agent can read what a person typed there.

For steps, a late or missing report is harmless. A step may stop working too soon, but none opens what the page doesn't ask for now. A reload that nobody reports leaves the number as it is, and `openStep` still opens only what the page asks for now.

`navigate` loads the page anew each time, also when the profile shows that address already or only the fragment differs. The broker relies on that: after a handoff, a page that the agent opened holds nothing that the person typed.

A page can also change its own history without a load. Report that when the address changes, a new fragment included. When the address stays the same, report nothing.

`change` says what happened, and the broker decides by it what the agent may read after a handoff:

- **`loaded`**: the page was loaded anew, and no field can hold what a person typed before.
- **`brought_back`**: the browser brought back a page that the profile had left, or put typed text back after a reload.
- **`address_changed`**: the same page stays, and only its address is another one.

When you can't tell whether a page was loaded anew or brought back, report `brought_back`. A wrong `loaded` shows the agent what a person typed. You must always be able to tell `address_changed` from the other two, because no guess is safe there. A wrong `address_changed` gives a page that came back the restriction of the page before it, and a wrong `brought_back` can lift the restriction of the page that stayed.

### An obstacle is something that only a person can do

A shell lists every obstacle of a page when it opens the page, and again when it takes a snapshot, because a login box can open later. The list is empty when nothing is in the way, and its order doesn't matter. `OBSTACLE_KINDS` names the five kinds:

- **`login`**: a sign-in.
- **`oauth`**: a sign-in through another company. When a page offers two companies and names an address for each, list both.
- **`mfa`**: a second code, such as one from a phone.
- **`captcha`**: a check that the visitor is human.
- **`payment`**: a page that asks for payment details, or one where a single click places an order that costs money, also with a saved card.

A page that refuses with a plain 403 has no obstacle. When the person must act outside the shell's window, the obstacle carries an `externalUrl`. A shell gives no number, because the broker adds it.

Take the most care with payments. Only a person may act on a payment page, and your shell alone can tell which page is one. If it misses a "Buy now" button, nothing after it notices.

### The window tells the person that it is their turn

`setHandoffState` names a profile, a site and an obstacle. Show them until a call without an `obstacle` ends the handoff. Each profile has at most one handoff, and a new one replaces the one before. Leave the page as it is, because the person works on it.

A call can come while an earlier one for the same profile still runs. Apply them in the order they came, so that the last one stays. Each call must still resolve or reject, also one that a later call has replaced. The broker can also send the same state twice.

The obstacle's `externalUrl` is the real address and can hold a secret. Show it to the person, and write it to no log.

### A snapshot still holds the page's secrets

`PageSnapshot` lists the page's elements, each with a `ref`, a role and a name. A fill, an upload or an action passes the `ref` back to say which element it means. The shell passes on what the page holds and marks password fields with `isPassword`. After a fill, the field's `value` can hold the password. The broker removes it, so let the agent read snapshots only through the broker.

Write what a field holds only into its `value`, and never into the `name` of an element. A browser's own accessibility tree can repeat it as a text inside the field. Leave that text out, or the broker can't hide it.

The agent must see what a click changes. The `value` of a tick box, a radio button or a switch is therefore `true` or `false`, or `mixed` for a tick box that is neither. The `value` of a list is the chosen text. Each choice follows its list as an element with the role `option`. For the browser's own lists, such as a `<select>`, that holds also while the list is closed. A list that a page builds itself often has no choices before it opens.

A password field stays marked with `isPassword` when a button such as "Show password" turns it into an ordinary field. Otherwise the next snapshot would show the password to the agent. Some pages put a new field in its place instead. Your shell can't tell that the old one held a password, so the mark is gone, and the agent can read what the new field holds.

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

### An action happens only on the element that the agent read

`clickElement`, `enterText` and `scrollPage` do what a person does with a mouse and a keyboard. Each names the element's `ref`, and the role and the name that the agent read, except a scroll by the height of the window. Each also names the sites as a fill does. For an element, `refuseAt` lists the obstacles that stop the action. The shell compares the element, the sites and the obstacles with the page as it is now, and never with its last snapshot. If something differs, it neither clicks, types nor scrolls, and answers `isDone: false` with one of these reasons:

| Reason | What it means |
| --- | --- |
| `element_gone` | The page holds no element with this `ref` now |
| `element_changed` | The element has another role or name, such as "Delete" in place of "Save", or a tick box has another state |
| `site_changed` | The page or a frame has another site or none, or it lacks `https` in the `auth` profile |
| `obstacle` | The page has an obstacle from `refuseAt`, also one that came after the last snapshot |
| `not_usable` | A person couldn't do it either: the element is disabled or covered, or takes no text |

`enterText` also answers `not_usable` for a password field, because a password goes in only through `blindInsertText`. Scrolling to a disabled or covered element is fine.

These answers are certain: nothing was clicked, typed or pressed. The page may have scrolled, because you must bring an element into view to see whether something covers it. A rejection is different, because nobody then knows whether the action was done. Resolve whenever you do know.

**A box that changed.** A click on a tick box switches it on or off. If the page has ticked the box itself since the agent read it, a click would clear it again. So `expectedValue` names the state that the agent read, for a tick box, a radio button or a switch. If the element has another state now, don't click, and answer `element_changed`.

**A hidden box.** Many pages draw a tick box or a radio button of their own and hide the real one. A box is hidden when a click at its place doesn't reach it, as you can see with `document.elementFromPoint`. Click the box's own label then, as a person does. A label counts only when the browser itself ties it to this box, as in `HTMLInputElement.labels`, when a person can see it, and when nothing else covers it. Never look for a label by its text, because it can belong to another box. Click where no link stands in the label, or the link opens and the box stays as it is. Without such a label, answer `not_usable`.

Other pages lay the real box over the drawn one and make it transparent. Nobody sees that box, but it gets the click. So it isn't hidden, and you click it directly.

**What to check in one step.** Compare the element, its role and name, the state of a box, its sites and whether it is disabled in one step with the action, inside the element's own frame. Some browsers work out the role and the name only in a step of its own. Work them out by the same rules as for your snapshot then, and as late as you can. A payment form or a cover can sit in another site's frame, and no browser lets you check that in the same step. Check those as late as you can.

**A mouse click is several events.** When you send one through DevTools, the page gets `pointerdown` and `mousedown` before `click`, and many menus act on the press already. Add a capture listener on `window` before any script of the page runs. At the first of these events, let it compare again everything that page code can read. If something no longer fits, it must stop that event and all others of the click. Then you can answer that nothing was clicked. If the page changes after the press, nobody knows what the click did, so reject.

**What nobody checks.** A page can use a "Delete" button for another row of its list. The `ref`, the role and the name then stay the same, so the action goes ahead.

**What a click opens.** If the page starts to load another one while it handles the click, report the load, and resolve once that page has loaded. If the load fails, answer `isDone: true` with `hasLoadFailed: true`, because the site may have got the order all the same. If it turns out to be a file, name `download` in `prevented`.

A page that wants a new window opens in place of the shown one, in the same profile. Some pages open an empty window and give it an address later. Keep such a window hidden, and open the address in place of the shown page when it comes. If none has come once the click is handled, close the window and name `new_window` in `prevented`.

**What a page must not set off.** Save no file, open no window to choose one, and start no other program. Answer a box such as "Really delete?" with Cancel at once. The same holds for everything else that the browser itself shows and that waits for an answer: a question for a permission, the print window, a passkey, or the browser's own payment sheet. All of these count as `dialog`.

Name what you stopped while the action ran in `prevented`, so that the agent can hand the page over. A page can also start a download or open a box long after a click, so stop these effects at all times. Only what a person sets off goes through, for example while a handoff shows them the page.

**What a page does with a text.** `enterText` replaces what the field holds. If the page cuts the text or writes it another way, leave the field as it is and answer `holdsText: false`. A line break in the text must never press Enter, in a text area as well as in a field of one line. A shell that types key by key could otherwise send a form that nobody asked to send.

**What must hold before Enter.** The page can answer the text with anything, a payment form included. So check everything again before you press Enter. If something differs, leave the text in the field and name the reason in `enterRefused`. Enter goes to that field only, also when the page has moved the focus.

### A signal stops a call that hangs

Every method that returns a promise takes a `signal`. A call whose signal has aborted before it starts does nothing and rejects. After any call has rejected, start nothing more for it, and let nothing that you sent before arrive later. A person may work on the page by then.

If you stop a fill, an upload or an action while it runs, nobody knows whether it reached the page. Look at the page before you try again.

### Cookie names can show that the user is signed in

`readSessionReadySignal` returns names and never a value. A cookie that a parent domain set for its subdomains counts too. Many shops give a `session` cookie to every visitor, so your app must know which name means that the user is signed in.

## Test your shell with the conformance suite

`runShellConformance()` checks every method of your shell and reports which cases passed and which failed. The name of each case starts with a method, or with `kind`, so a failure names what is broken. Twelve cases run your shell behind the broker, and their names say so:

```ts
import { runShellConformance } from "@buildanagent/browser-boundary/testing";

const { failed } = await runShellConformance(makeShell);
for (const { name, error } of failed) console.error(`${name}: ${error}`);
```

You write `makeShell`, a `ShellFactory` that returns a `ShellUnderTest` for each case. It must do eight things:

1. Make a shell with nothing open.
2. Serve the pages that a case asks for, without a request leaving the machine. Your `ShellUnderTest.servePage` must honour every field of `FakePage`, or a case can pass without testing anything. Serve each button named in `fileFields` as a real file field, and every other button as an ordinary one. Put the radio buttons of a page into one group. Hide each box named in `hiddenBoxes` so that a click at its place doesn't reach it, but keep it in the accessibility tree, for example with `opacity: 0; pointer-events: none`. Lay each box named in `transparentBoxes` over a drawn one, with `opacity: 0` alone. Answer about 100 milliseconds late for a page with `loadsSlowly`.
3. Go back in a profile's history in `ShellUnderTest.goBack`, as a person does with the browser's button.
4. Change the open page in `ShellUnderTest.changePage`, as a script on it can.
5. Show what the pages received: texts, files, clicks and Enter. Show too how far a page is scrolled, and what opened in the person's own browser. `ShellUnderTest.escapedEffects` lists each download, box, window or program that got out, so look for them outside your shell. The functions for that may return promises.
6. Show in `ShellUnderTest.shownHandoffs` each handoff that the window shows now.
7. Name a file that the shell can read in `ShellUnderTest.uploadPath`. The cases upload it.
8. Close the shell after the case, if it needs closing. The suite calls the optional `ShellUnderTest.dispose` for that.

To run each case as a test of its own, loop over `shellConformanceCases()`. Neither function needs a test runner. A case fails when it is still running 10 seconds after its shell is made, so a method that never settles can't hold up the rest.

### Check yourself what the suite can't

A shell that passes can still break the contract in these ways:

- **A page that moves during a call.** Some cases move the page or a frame while the shell fills, uploads or acts. A shell that checks and acts in two separate steps can still pass, if the move doesn't fall between them. [What to check in one step](#an-action-happens-only-on-the-element-that-the-agent-read) says how to act safely.
- **The drawer.** The suite can't see whether `visible` and `showLocationBar` do what they say.
- **The focus.** A command that types into whatever has the focus, such as CDP's `Input.insertText`, can miss the field you checked, because a page can move the focus in between. No case does that. Set the value of the checked field itself. A page doesn't notice a value set that way, so send the field an `input` and a `change` event, and compare the field with the password after them.
- **Frames that take their site from around them.** A frame at `about:blank` or `about:srcdoc` has the site of the document around it, and a frame inside a sandboxed one has none. No case has either.
- **A page that the drawer opens again.** One case checks that `navigate` loads anew when only the fragment differs. For the drawer, a case checks only that the same address loads anew.
- **A broken certificate.** The contract asks only for `https`. If a person can accept a page whose certificate is broken, no case notices, so refuse to type there.
- **Other frames.** No case has a frame that loads again before the fill, one with a `data:` address, or one that the page adds later.
- **The user.** No case has the user change the address or reload the page.
- **The history.** One case goes back to a page with a filled password field. If your snapshot leaves out what a password field holds, that case can't see a wrong `loaded`. No case goes forward, or reloads a page whose fields the browser fills again.
- **A field whose value your snapshot leaves out.** One case has a page that cuts the password. If your snapshot never shows the value of a password field, the case can't see whether you emptied it.
- **Other changes to a password.** One case has a page that cuts it. No case has a page that changes it and keeps its length, such as to capitals, so compare the whole text. The suite looks for a length only in the rejection's message, so put none in its `cause` or its other fields.
- **A field that changes.** No case changes a password field into another field before the fill.
- **An element that changes during a call.** Two cases for each profile change an element's name while the shell clicks or types. They see only whether the answer matches the page, so they miss a shell that reads the name earlier than it must. Another case ticks a box, and can miss a shell that checks and acts in two steps, as with a page that moves. No case changes its role, an obstacle or a cover during the call.
- **Labels of hidden boxes.** The cases have a visible label, a hidden one, a covered one and one of another box. No case has a label that is a transparent box's own, a link inside a label, two labels for one box, or a label that goes away during the call.
- **The press of a mouse click.** The cases see only whether a page got a click. They miss a shell that lets `mousedown` through and then answers that nothing was clicked.
- **A page that moves before Enter.** No case moves the page or a frame to another site between the text and Enter, so compare the sites again yourself.
- **What a frame sets off.** One case starts a download in a frame, and one opens a new window from there. No case sets off a box or another program in a frame.
- **A field that leaves the page.** No case removes a field between the text and Enter, or swaps a password field for a new one.
- **Your detection of a payment.** The cases serve a page that is a `payment`, and your setup decides what marks it. They can't see whether you recognise the payment pages of real shops.
- **Effects that got out.** The suite knows only what your `escapedEffects` shows. If that looks at the shell's own answer instead of the computer, the cases prove nothing.
- **Effects that come much later.** Some cases set one off about 10 milliseconds after the click. None waits longer, none opens a file picker that late, and none lets a person set one off.
- **Boxes of other kinds.** Every case for a `dialog` uses one such as "Really delete?". None asks for a permission, prints, or shows a passkey or a payment sheet.
- **Windows that get their address later.** Some cases open an empty window that never gets an address. No case gives one its address later.
- **Which button of a dialog box you press.** One case sees that a box wasn't confirmed. No case has one that asks for a text, or that warns before the page closes.
- **An action in an odd place.** No case has an element that moves, one that a frame's edge hides, or a radio button in a second group. No case scrolls a part of a page.
- **A parent domain's cookies.** No case sets one.
- **A call stopped midway.** Except for a page load, the suite stops a call right after it starts. If your shell has finished by then, the case passes without testing the stop.
- **Late mistakes.** The suite waits 50 milliseconds before it concludes that nothing was typed, uploaded or opened.

## Script pages with the fake shell

`fakeShell()` opens only the pages you script, and it passes the same suite. A page can redirect, move to another by itself, set cookies or ask for one, never finish loading, fail to load, hold frames, or grow an obstacle after it has opened. With `onClick` and `onEnter`, you say what an action sets off: another page, a download or a dialog box, for example. `FakePage` lists every field. The method `fakeShell().goBack()` brings back the page before, with what its fields held. `fakeShell().changePage()` changes the open page, for example the name of a button.

After a test, read `typed`, `uploaded`, `clicked`, `enterPressedIn`, `openedExternally`, `shownHandoffs` and `drawer` to see what the shell did. `fakeShell().scrollPosition()` says how far a page is scrolled. Those records hold the typed texts, so use made-up passwords in tests.

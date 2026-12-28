/**
 * The broker: the part between an agent and a browser shell. It opens only listed sites, gives the agent nothing of any
 * other page, and removes known secrets from what the agent reads. It checks each address before a page opens, after
 * its redirects, whenever the shell reports a new one, and again on the snapshot itself. It fills in a password without
 * showing it, and only on the password's own site.
 */
import { parseHostPattern } from "@buildanagent/agent-safety";
import { scrubString } from "@buildanagent/agent-safety/secrets";
import type {
  BlindTextFill,
  BrowserPartition,
  BrowserShellAdapter,
  DrawerState,
  NavigateResult,
  NavigateTarget,
  Obstacle,
  PageSnapshot,
  SessionReadySignal,
  SnapshotOptions,
  VerifiedOrigin,
} from "./adapter.js";
import { BrowserBoundaryError, isBrowserBoundaryError } from "./errors.js";
import { cleanedError, readSecrets, redactNavigateResult, redactSnapshot } from "./redactor.js";
import { readSite, readStoredPassword, type SecretStore } from "./secret-store.js";
import { readLoginSignal, readNavigateResult, readSnapshot } from "./shell-answers.js";
import {
  type BlockedAddress,
  type BrowserSites,
  explainHiddenPage,
  explainRefusal,
  isListed,
  isOnOwnComputer,
  judgeAddress,
  type ParsedSites,
  parseAddress,
  parseSites,
} from "./sites.js";

/** What `createBrowserBroker()` needs. */
export interface BrowserBrokerOptions {
  readonly shell: BrowserShellAdapter;
  /** The sites that each profile may open. */
  readonly sites: BrowserSites;
  /**
   * The passwords, keys and other secrets the app knows now, as plain texts. The broker asks before every snapshot,
   * before it opens a step or reads the names of cookies, and after `navigate()` has opened a page, so a new secret
   * counts at once. An empty text is ignored. When the function throws, returns anything but a list of texts or takes
   * longer than `secretsTimeoutMs`, the agent reads nothing of the page: a snapshot fails, no step opens, no cookie is
   * named, and `navigate()` returns a `WithheldPage`.
   */
  readonly secrets: () => readonly string[] | Promise<readonly string[]>;
  /**
   * How long `secrets` may take, as a whole number of milliseconds from 1 to 2147483647. The default is 5000. Raise it
   * when your password store asks the person first, for example for a fingerprint.
   */
  readonly secretsTimeoutMs?: number;
  /** The passwords that `fillPassword()` may type. Left out, it fills none. */
  readonly passwords?: SecretStore;
  /**
   * How long one fill may wait for the password store, both answers together, as a whole number of milliseconds from 1
   * to 2147483647. The default is 60000, so that a person has time for a fingerprint. The time starts with the first
   * question, so a wait for an earlier fill doesn't count, and neither does a look at the page. Afterwards no password
   * is typed, and an answer that still comes counts for nothing.
   */
  readonly passwordsTimeoutMs?: number;
  /**
   * How long the shell may take for each step of a fill, as a whole number of milliseconds from 1 to 2147483647. The
   * steps are the two looks at the page and the typing. The default is 30000. After that, the fill fails with
   * `shell_failed`, its signal tells the shell to stop, and the next fill starts. After a look, nothing was typed.
   * After the typing, the password may have reached the page all the same, or may reach it later.
   */
  readonly fillStepTimeoutMs?: number;
}

/** The password to fill in, and the field for it. */
export interface PasswordFill {
  /** Always `auth`. A password never goes into the `public` profile. */
  readonly partition: "auth";
  /** The `ref` of a password field, from a snapshot. */
  readonly targetRef: string;
  /** The name of the password in the app's `SecretStore`, such as `shop`. */
  readonly handle: string;
  /** Stops the call when it aborts. Nobody then knows whether the password reached the page. */
  readonly signal?: AbortSignal;
}

/** An obstacle as the agent reads it. */
export interface AgentObstacle extends Obstacle {
  /**
   * The number to give `openStep()`, which opens `externalUrl` in the person's own browser. The step keeps it while the
   * page stays. It is left out when there is nothing to open: no address, one that isn't `https`, one with a user name
   * or a password in it, or a page that has moved on.
   */
  readonly stepNumber?: number;
}

/** The result of `navigate()` as the agent reads it: without the known secrets, and with a number for its step. */
export interface AgentNavigateResult extends NavigateResult {
  readonly obstacle?: AgentObstacle;
}

/** A page as the agent reads it: without the known secrets, and with a number for its step. */
export interface AgentPageSnapshot extends PageSnapshot {
  readonly obstacle?: AgentObstacle;
}

/**
 * What `navigate()` returns when the page opened and the app's secrets can't be read. It names no address, status or
 * obstacle, because the broker can't clean them.
 */
export interface WithheldPage {
  readonly isWithheld: true;
}

/** Stops a call when it aborts. The call then rejects with the signal's own reason. */
interface CallOptions {
  readonly signal?: AbortSignal;
}

/**
 * A browser window as an agent may use it. Every rejection is a `BrowserBoundaryError`, except after an aborted signal,
 * whose reason comes back as it is. Text from any page, one that answered 403 included, is untrusted: a page can hold
 * sentences meant to steer the model.
 */
export interface BrowserBroker {
  /**
   * Opens a page of a listed site. It rejects with `egress_host_blocked` when the site isn't listed or a redirect left
   * the list, and with `page_refused` when the page answered 403 and named no obstacle. It never tries again. The known
   * secrets are removed from the addresses in the result. When the app's secrets can't be read, the page opens all the
   * same, and the result is a `WithheldPage`.
   */
  readonly navigate: (target: NavigateTarget) => Promise<AgentNavigateResult | WithheldPage>;
  /** Shows or hides the drawer, and opens an address in it when the `auth` list names its site. */
  readonly setDrawerState: (state: DrawerState) => Promise<void>;
  /**
   * Reads the page that a profile shows, without the known secrets and without what password fields hold. It rejects
   * with `egress_host_blocked` while the profile shows a page off its list, and works again once a listed site is back.
   */
  readonly snapshotAccessibility: (options: SnapshotOptions) => Promise<AgentPageSnapshot>;
  /**
   * Types a stored password into a password field, and returns nothing about it. The form must belong to the exact site
   * of the password, or the call rejects with `secret_host_mismatch` and the password is never read. For a form in a
   * frame, the site of that frame counts, and the page and every frame around the form must be on the `auth` list.
   *
   * The broker compares the sites again right before it types. Calls that come at once run one after the other, and one
   * that is stopped holds up none of the others. A shell that takes longer than `fillStepTimeoutMs` to look at the page
   * or to type fails the call with `shell_failed`. The message says whether nothing was typed or nobody knows. When a
   * page changes the password as it is typed, the call fails with `shell_failed` too, and the field is empty then. Once
   * the password was read, the broker removes it from everything the agent reads, for as long as this broker lives.
   */
  readonly fillPassword: (fill: PasswordFill) => Promise<void>;
  /**
   * Reads the names of the cookies that a site on the `auth` list would get. `host` is a host such as `shop.example`,
   * with its port when the list names one, as in `shop.example:8443`. The known secrets are removed from the names,
   * because a site chooses them. When the app's secrets can't be read, the call fails as a snapshot does.
   */
  readonly readSessionReadySignal: (host: string, options?: CallOptions) => Promise<SessionReadySignal>;
  /**
   * Opens an `https` page of a site on either list in the person's own browser. A listed address on the person's own
   * computer, such as `http://localhost:3000`, opens over `http` too. An address with a user name or a password in it
   * never opens. The broker checks only this address, and can't see where the person's browser goes from there.
   */
  readonly openExternal: (url: string, options?: CallOptions) => Promise<void>;
  /**
   * Opens a step that the page asks for, such as a sign-in at another company, in the person's own browser.
   * `stepNumber` stands in the `obstacle` of a result or a snapshot. The real address opens, also when the agent read
   * it without a secret. It rejects with `step_gone` once the page has moved on, loaded again or no longer asks for the
   * step, and for any number that never belonged to a step.
   *
   * The broker reads the page once more right before it opens the address. If the page can't be read, or the app's
   * secrets can't, nothing opens. The page can still change in the moment between that look and the opening.
   */
  readonly openStep: (stepNumber: number, options?: CallOptions) => Promise<void>;
  /**
   * Stops listening to the shell, and ends every running call and every later one with `broker_closed`. Nothing reaches
   * the agent afterwards. The shell stays open.
   */
  readonly close: () => void;
}

/** An address that a profile showed. Each report is a new object, so two of them differ although their texts match. */
interface ShownAddress {
  readonly url: unknown;
  /** Set when the profile may not show the address. */
  readonly blocked: BlockedAddress | undefined;
}

/** Something that the shown page asks for and that opens in the person's own browser. */
interface Step {
  readonly number: number;
  /** The real address, which can hold a secret. */
  readonly url: string;
}

/** What one look at a page found. Nothing in it is cleaned. */
interface Look {
  readonly snapshot: PageSnapshot;
  /** Set when the profile showed an address during the look that it may not show. */
  readonly blocked: BlockedAddress | undefined;
  /** The number of the step that the page asks for. */
  readonly stepNumber: number | undefined;
}

/** What the broker knows about one profile. */
interface Profile {
  /**
   * The address it shows, or `undefined` while nobody has named one. It stays until the shell names another, also while
   * a page loads, because the old page is still on screen then.
   */
  showing: ShownAddress | undefined;
  /** The last address it showed that it may not show. */
  lastBlocked: ShownAddress | undefined;
  /** The step that the shown page asks for. */
  step: Step | undefined;
  /** The number of the newest look that settled `step` for the shown page, so an older one can't. */
  newestLook: number;
}

const newProfile = (): Profile => ({
  showing: undefined,
  lastBlocked: undefined,
  step: undefined,
  newestLook: 0,
});

const refused = (reason: string) => new BrowserBoundaryError("egress_host_blocked", reason);

const notCleaned = (message: string, cause: unknown) =>
  new BrowserBoundaryError("snapshot_not_cleaned", message, { cause });

const storeFailed = (cause: unknown) =>
  new BrowserBoundaryError("secret_store_failed", "The password store gave no usable answer, so nothing was typed.", {
    cause,
  });

const passwordNotFound = () =>
  new BrowserBoundaryError("secret_not_found", "No password is stored under this handle, so nothing was typed.");

const otherSite = () =>
  new BrowserBoundaryError(
    "secret_host_mismatch",
    "This form belongs to another site than the password, so nothing was typed.",
  );

const DEFAULT_SECRETS_TIMEOUT_MS = 5_000;
const DEFAULT_PASSWORDS_TIMEOUT_MS = 60_000;
const DEFAULT_FILL_STEP_TIMEOUT_MS = 30_000;
/** `setTimeout()` can't wait longer than this. It would fire at once. */
const MAX_TIMEOUT_MS = 2_147_483_647;

function checkTimeout(
  option: "secretsTimeoutMs" | "passwordsTimeoutMs" | "fillStepTimeoutMs",
  timeoutMs: number,
): void {
  if (Number.isInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= MAX_TIMEOUT_MS) return;
  const problem = `${option} must be a whole number from 1 to ${MAX_TIMEOUT_MS}`;
  throw new BrowserBoundaryError("invalid_timeout", problem);
}

const hasUserInfo = ({ username, password }: URL): boolean => username !== "" || password !== "";

/** Whether an address may open as a step. A page chose it, so only `https` without a user name or a password counts. */
function mayBeStep(address: string): boolean {
  const url = parseAddress(address);
  return url !== undefined && url.protocol === "https:" && !hasUserInfo(url);
}

/** Asks the app for something, and settles as its answer does. It rejects as soon as `signal` aborts. */
async function answerUntilAborted<T>(ask: (signal: AbortSignal) => T | Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  const gaveUp = Promise.withResolvers<never>();
  const giveUp = () => gaveUp.reject(signal.reason);
  signal.addEventListener("abort", giveUp, { once: true });
  try {
    return await Promise.race([(async () => ask(signal))(), gaveUp.promise]);
  } finally {
    signal.removeEventListener("abort", giveUp);
  }
}

type Work<T> = (signal: AbortSignal) => Promise<T>;

/** One time limit for several pieces of work, one after the other. The time between them doesn't count. */
class SharedTimeLimit {
  readonly #limitMs: number;
  #leftMs: number;

  constructor(limitMs: number) {
    this.#limitMs = limitMs;
    this.#leftMs = limitMs;
  }

  /** Runs `work` with a signal that aborts once no time is left or `stop` has aborted, whichever comes first. */
  async run<T>(stop: AbortSignal, work: Work<T>): Promise<T> {
    const limit = new AbortController();
    const giveUp = () => limit.abort(new Error(`no answer within ${this.#limitMs} ms`));
    const startedAt = performance.now();
    const timer = setTimeout(giveUp, this.#leftMs);
    try {
      return await work(AbortSignal.any([stop, limit.signal]));
    } finally {
      clearTimeout(timer);
      this.#leftMs -= performance.now() - startedAt;
    }
  }
}

/** Runs one piece of work with a signal that aborts once `limitMs` have passed or `stop` has aborted. */
const withTimeLimit = <T>(limitMs: number, stop: AbortSignal, work: Work<T>): Promise<T> =>
  new SharedTimeLimit(limitMs).run(stop, work);

const CLOSED = "This browser is closed to the agent.";
const NOBODY_KNOWS_WHETHER_TYPED = "Nobody knows whether the password reached the page.";
const CLOSED_WHILE_TYPING = `${CLOSED} ${NOBODY_KNOWS_WHETHER_TYPED}`;
const CLOSED_WHILE_OPENING = `${CLOSED} Nobody knows whether the address opened in the person's own browser.`;

/** The answer with the number of its step, when it has one. */
function withStepNumber<Answer extends NavigateResult | PageSnapshot>(answer: Answer, stepNumber: number | undefined) {
  const { obstacle } = answer;
  return obstacle === undefined || stepNumber === undefined
    ? answer
    : { ...answer, obstacle: { ...obstacle, stepNumber } };
}

class ListedSitesBroker implements BrowserBroker {
  readonly #shell: BrowserShellAdapter;
  readonly #sites: ParsedSites;
  readonly #secrets: BrowserBrokerOptions["secrets"];
  readonly #secretsTimeoutMs: number;
  readonly #passwords: SecretStore | undefined;
  readonly #passwordsTimeoutMs: number;
  readonly #fillStepTimeoutMs: number;
  /**
   * Every password that the store returned in time, also when it was not typed. A page can show one at any time later.
   */
  readonly #knownPasswords = new Set<string>();
  readonly #profiles = { public: newProfile(), auth: newProfile() };
  readonly #stopListening: () => void;
  /** Aborts when the broker is closed. */
  readonly #closing = new AbortController();
  /** Counts the looks at a page, in the order they began. A result of `navigate()` is a look too. */
  #lookCount = 0;
  /** Counts the steps of both profiles, so no number is used twice. */
  #stepCount = 0;
  /** Settles once every fill so far has ended or was stopped. It never rejects. */
  #earlierFills: Promise<void> = Promise.resolve();

  constructor({
    shell,
    sites,
    secrets,
    secretsTimeoutMs = DEFAULT_SECRETS_TIMEOUT_MS,
    passwords,
    passwordsTimeoutMs = DEFAULT_PASSWORDS_TIMEOUT_MS,
    fillStepTimeoutMs = DEFAULT_FILL_STEP_TIMEOUT_MS,
  }: BrowserBrokerOptions) {
    checkTimeout("secretsTimeoutMs", secretsTimeoutMs);
    checkTimeout("passwordsTimeoutMs", passwordsTimeoutMs);
    checkTimeout("fillStepTimeoutMs", fillStepTimeoutMs);
    this.#secretsTimeoutMs = secretsTimeoutMs;
    this.#passwords = passwords;
    this.#passwordsTimeoutMs = passwordsTimeoutMs;
    this.#fillStepTimeoutMs = fillStepTimeoutMs;
    this.#shell = shell;
    this.#sites = parseSites(sites);
    this.#secrets = secrets;
    this.#stopListening = shell.onVerifiedOriginChanged((report) => this.#noteReport(report));
  }

  // Each method is a property, so an app can pass one on without its broker.

  readonly navigate = async ({ partition, url, signal }: NavigateTarget): Promise<AgentNavigateResult | WithheldPage> =>
    this.#run(signal, async (stop) => {
      const profile = this.#profileOf(partition);
      const address = this.#requireListed(url, partition);
      const showingBefore = profile.showing;
      const look = this.#beginLook();
      const result = await this.#callShell(stop, async () =>
        readNavigateResult(await this.#shell.navigate({ partition, url: address.href, signal: stop })),
      );
      // A report that came during the load is newer than the result, because a page can move on by itself.
      if (profile.showing === showingBefore) this.#show(partition, result.finalUrl);
      const shown = profile.showing;
      const { blocked } = judgeAddress(result.finalUrl, partition, this.#sites);
      if (blocked === undefined && result.status === 403 && result.obstacle === undefined) {
        const message = "The page answered with status 403, which refuses access. Opening it again won't help.";
        throw new BrowserBoundaryError("page_refused", message);
      }
      // Without the secrets, nothing that the page chose may reach the agent, not even the name of its host.
      const secrets = await this.#readSecrets(stop).catch(() => undefined);
      this.#requireReadable(blocked, partition, secrets);
      if (secrets === undefined) return { isWithheld: true };
      const cleaned = redactNavigateResult(result, this.#withPasswords(secrets));
      const isStillShown = profile.showing === shown && shown?.url === result.finalUrl;
      if (!isStillShown) return cleaned;
      return withStepNumber(cleaned, this.#settleStep(profile, look, result.obstacle));
    });

  readonly setDrawerState = async ({ visible, url, showLocationBar, signal }: DrawerState): Promise<void> =>
    this.#run(signal, async (stop) => {
      const address = url === undefined ? undefined : this.#requireListed(url, "auth");
      const { auth } = this.#profiles;
      const showingBefore = auth.showing;
      const state: DrawerState = {
        visible,
        ...(address === undefined ? {} : { url: address.href }),
        ...(showLocationBar === undefined ? {} : { showLocationBar }),
        signal: stop,
      };
      await this.#callShell(stop, () => this.#shell.setDrawerState(state));
      // A shell that breaks the contract reports the new page late or never. Its obstacles are its own all the same,
      // and what any look so far saw can be the old page.
      const isUnreported = address !== undefined && auth.showing === showingBefore;
      if (isUnreported) this.#clearStep(auth, this.#beginLook());
    });

  // The agent gets a snapshot only if the profile may show every address it showed from before the read until after it.
  readonly snapshotAccessibility = async ({
    partition,
    maxNodes,
    signal,
  }: SnapshotOptions): Promise<AgentPageSnapshot> =>
    this.#run(signal, async (stop) => {
      const profile = this.#profileOf(partition);
      const secrets = await this.#readSecrets(stop);
      this.#requireReadable(profile.showing?.blocked, partition, secrets);
      const request = { partition, ...(maxNodes === undefined ? {} : { maxNodes }) };
      const { snapshot, blocked, stepNumber } = await this.#look(request, stop);
      this.#requireReadable(blocked, partition, secrets);
      return withStepNumber(redactSnapshot(snapshot, this.#withPasswords(secrets)), stepNumber);
    });

  readonly fillPassword = async ({ partition, targetRef, handle, signal }: PasswordFill): Promise<void> => {
    let isTyping = false;
    return this.#run(
      signal,
      async (stop) => {
        // The type allows only `auth`, but a model's own words can reach this call.
        if (partition !== "auth") {
          const message = "A password goes only into the auth profile, so nothing was typed.";
          throw new BrowserBoundaryError("auth_partition_required", message);
        }
        await this.#afterEarlierFills(stop, async () => {
          const storeLimit = new SharedTimeLimit(this.#passwordsTimeoutMs);
          const site = await storeLimit.run(stop, (storeSignal) => this.#siteOfPassword(handle, storeSignal));
          await this.#requireFormInTime(targetRef, site, stop);
          const password = await storeLimit.run(stop, (storeSignal) =>
            this.#readAndRememberPassword(handle, site, storeSignal),
          );
          // The store can take long, so the page can be another one by now. Nothing may wait from here until the shell
          // types.
          const sitesAround = await this.#requireFormInTime(targetRef, site, stop);
          isTyping = true;
          await this.#type({ partition, targetRef, site, sitesAround, text: password }, stop);
        });
      },
      () => (isTyping ? CLOSED_WHILE_TYPING : CLOSED),
    );
  };

  readonly readSessionReadySignal = async (host: string, { signal }: CallOptions = {}): Promise<SessionReadySignal> =>
    this.#run(signal, async (stop) => {
      const site = parseHostPattern(host);
      if (site === undefined || site.withSubdomains) throw refused("This is not the name of one host.");
      const { port } = this.#requireListed(`https://${host}/`, "auth");
      const secrets = await this.#readSecrets(stop);
      const canonicalHost = port === "" ? site.host : `${site.host}:${port}`;
      const answer: unknown = await this.#callShell(stop, () =>
        this.#shell.readSessionReadySignal(canonicalHost, { signal: stop }),
      );
      try {
        const { cookieNames } = readLoginSignal(answer);
        // A site chooses the names of its cookies, so one can repeat a password or another secret that it was given.
        const known = this.#withPasswords(secrets);
        return { cookieNames: cookieNames.map((name) => scrubString(name, known)) };
      } catch (cause) {
        const message = "The browser's answer is not a plain list of cookie names, so it is held back.";
        throw new BrowserBoundaryError("invalid_login_signal", message, { cause });
      }
    });

  readonly openExternal = async (url: string, { signal }: CallOptions = {}): Promise<void> =>
    this.#run(
      signal,
      async (stop) => {
        const address = this.#requireAllowedOutside(url);
        await this.#callShell(stop, () => this.#shell.openExternal(address.href, { signal: stop }));
      },
      () => CLOSED_WHILE_OPENING,
    );

  readonly openStep = async (stepNumber: number, { signal }: CallOptions = {}): Promise<void> => {
    let isOpening = false;
    return this.#run(
      signal,
      async (stop) => {
        const { partition, url } = this.#stepOf(stepNumber);
        // The secrets come first, because a store can take long and the look must be as fresh as possible.
        const secrets = await this.#readSecrets(stop);
        // The shell can put the address into its own error.
        const secretsInAddress = scrubString(url, secrets) === url ? [] : secrets;
        await this.#look({ partition, maxNodes: 0 }, stop, secretsInAddress);
        // The look settled whether the page still asks for the step. Nothing may wait from here until the shell opens
        // it.
        this.#stepOf(stepNumber);
        isOpening = true;
        const open = () => this.#shell.openExternal(new URL(url).href, { signal: stop });
        await this.#callShell(stop, open, secretsInAddress);
      },
      () => (isOpening ? CLOSED_WHILE_OPENING : CLOSED),
    );
  };

  readonly close = (): void => {
    if (this.#closing.signal.aborted) return;
    this.#stopListening();
    this.#closing.abort(new BrowserBoundaryError("broker_closed", CLOSED));
  };

  /**
   * Runs one call of the agent's. It rejects as soon as the call's signal aborts or the broker closes, even when the
   * shell goes on, and whatever comes later never reaches the agent. `work` passes `stop` to the shell.
   */
  async #run<T>(
    signal: AbortSignal | undefined,
    work: (stop: AbortSignal) => Promise<T>,
    explainClosing = () => CLOSED,
  ): Promise<T> {
    const closing = this.#closing.signal;
    closing.throwIfAborted();
    signal?.throwIfAborted();
    const stop = signal === undefined ? closing : AbortSignal.any([closing, signal]);
    return new Promise<T>((resolve, reject) => {
      const end = () =>
        reject(closing.aborted ? new BrowserBoundaryError("broker_closed", explainClosing()) : stop.reason);
      stop.addEventListener("abort", end, { once: true });
      work(stop)
        .then(resolve, reject)
        .finally(() => stop.removeEventListener("abort", end));
    });
  }

  /**
   * Calls the shell. When it fails, the agent reads a fixed sentence and the app finds the error in `cause`. That error
   * can repeat a password that was typed, or one of `secrets`, and is cleaned when there is any.
   */
  async #callShell<T>(stop: AbortSignal, call: () => Promise<T>, secrets: readonly string[] = []): Promise<T> {
    stop.throwIfAborted();
    try {
      return await call();
    } catch (error) {
      const message =
        "The browser failed, and it may have done part of what was asked. Read the page before you go on.";
      throw new BrowserBoundaryError("shell_failed", message, { cause: this.#causeFor(error, secrets) });
    }
  }

  /** The error to give the app as a cause. Once there is anything to keep from the agent, it is a cleaned copy. */
  #causeFor(error: unknown, secrets: readonly string[] = []): unknown {
    const known = this.#withPasswords(secrets);
    return known.length === 0 ? error : cleanedError(error, known);
  }

  /** Everything to keep from the agent now. A fill can have added a password since the app gave its secrets. */
  #withPasswords(secrets: readonly string[]): readonly string[] {
    return [...secrets, ...this.#knownPasswords];
  }

  /**
   * Runs a fill once every earlier one has ended or was stopped. A fill that is stopped while it waits still waits
   * here, so that no later one overtakes the fill that runs. Its caller doesn't, because `#run()` has rejected.
   */
  async #afterEarlierFills(stop: AbortSignal, fill: () => Promise<void>): Promise<void> {
    const earlierFills = this.#earlierFills;
    const ended = Promise.withResolvers<void>();
    const end = () => ended.resolve();
    this.#earlierFills = earlierFills.then(() => ended.promise);
    stop.addEventListener("abort", end, { once: true });
    try {
      await earlierFills;
      await fill();
    } finally {
      stop.removeEventListener("abort", end);
      end();
    }
  }

  /** Asks the store about a handle, and throws `secret_not_found` when it knows none. */
  async #askStore<T>(
    handle: string,
    storeSignal: AbortSignal,
    ask: (store: SecretStore, signal: AbortSignal) => Promise<T | undefined>,
    read: (answer: unknown) => T | undefined,
  ): Promise<T> {
    const store = this.#passwords;
    // A model's own words can reach this call, so the handle can be anything.
    if (store === undefined || typeof handle !== "string") throw passwordNotFound();
    let answer: T | undefined;
    try {
      answer = read(await answerUntilAborted((signal) => ask(store, signal), storeSignal));
    } catch (cause) {
      throw storeFailed(this.#causeFor(cause));
    }
    if (answer === undefined) throw passwordNotFound();
    return answer;
  }

  /** Runs one step of a fill until `fillStepTimeoutMs` have passed. Then the agent reads `outcome`. */
  async #fillStep<T>(stop: AbortSignal, outcome: string, step: Work<T>): Promise<T> {
    try {
      return await withTimeLimit(this.#fillStepTimeoutMs, stop, (signal) => answerUntilAborted(step, signal));
    } catch (error) {
      if (isBrowserBoundaryError(error)) throw error;
      const message = `The browser gave no answer in time. ${outcome} Read the page before you go on.`;
      throw new BrowserBoundaryError("shell_failed", message, { cause: error });
    }
  }

  #type(fill: Omit<BlindTextFill, "signal">, stop: AbortSignal): Promise<void> {
    return this.#fillStep(stop, NOBODY_KNOWS_WHETHER_TYPED, (signal) =>
      this.#callShell(signal, () => this.#shell.blindInsertText({ ...fill, signal })),
    );
  }

  #requireFormInTime(targetRef: string, site: string, stop: AbortSignal): Promise<readonly string[]> {
    return this.#fillStep(stop, "Nothing was typed.", (signal) => this.#requireFormOf(targetRef, site, signal));
  }

  #siteOfPassword(handle: string, storeSignal: AbortSignal): Promise<string> {
    return this.#askStore(handle, storeSignal, (store, signal) => store.siteOf(handle, { signal }), readSite);
  }

  /** The password behind a handle, if it still belongs to `site`. The broker removes it from every later answer. */
  async #readAndRememberPassword(handle: string, site: string, storeSignal: AbortSignal): Promise<string> {
    const ask = (store: SecretStore, signal: AbortSignal) => store.readPassword(handle, { signal });
    const stored = await this.#askStore(handle, storeSignal, ask, readStoredPassword);
    this.#knownPasswords.add(stored.password);
    if (stored.site !== site) throw otherSite();
    return stored.password;
  }

  /**
   * Looks at the page, and throws unless the password field is there, its form belongs to `site`, and the `auth` list
   * names every site around the form. Returns those sites, outermost first: the page's own and those of the frames.
   */
  async #requireFormOf(targetRef: string, site: string, stop: AbortSignal): Promise<readonly string[]> {
    this.#requireReadable(this.#profiles.auth.showing?.blocked, "auth", undefined);
    const { snapshot, blocked } = await this.#look({ partition: "auth" }, stop);
    this.#requireReadable(blocked, "auth", undefined);
    const [field, ...others] = snapshot.nodes.filter(({ ref }) => ref === targetRef);
    if (field?.isPassword !== true || others.length > 0) {
      const message = "The page has no password field with this ref now, so nothing was typed. Take a new snapshot.";
      throw new BrowserBoundaryError("password_field_not_found", message);
    }
    const pageOrigin = new URL(snapshot.url).origin;
    // The two come from the shell by different ways, and differ only while the page moves.
    const { showing } = this.#profiles.auth;
    if (showing !== undefined && parseAddress(showing.url)?.origin !== pageOrigin) throw otherSite();
    const sites = [snapshot.isWithoutSite === true ? "null" : pageOrigin, ...(field.frames ?? [])];
    const sitesAround = sites.slice(0, -1);
    if (sites.at(-1) !== site) throw otherSite();
    const areAllListed = sitesAround.every((around) => judgeAddress(around, "auth", this.#sites).blocked === undefined);
    if (!areAllListed) {
      throw refused("This form is in a frame, and a site around it is not on the list for the auth profile.");
    }
    return sitesAround;
  }

  #profileOf(partition: BrowserPartition): Profile {
    // The type allows two names, but a model's own words can reach this call.
    if (partition !== "public" && partition !== "auth") throw refused("The profile must be public or auth.");
    return this.#profiles[partition];
  }

  /** Reads an address that the agent asked for, and throws `egress_host_blocked` when the profile may not show it. */
  #requireListed(address: unknown, partition: BrowserPartition): URL {
    const verdict = judgeAddress(address, partition, this.#sites);
    if (verdict.blocked !== undefined) throw refused(explainRefusal(verdict.blocked, partition));
    return verdict.url;
  }

  /** Throws `egress_host_blocked` for a page that a profile showed and may not show. */
  #requireReadable(
    blocked: BlockedAddress | undefined,
    partition: BrowserPartition,
    secrets: readonly string[] | undefined,
  ): void {
    if (blocked === undefined) return;
    const known = secrets === undefined ? undefined : this.#withPasswords(secrets);
    throw refused(explainHiddenPage(blocked, partition, known));
  }

  #requireAllowedOutside(address: string): URL {
    const url = parseAddress(address);
    const isHttps = url?.protocol === "https:";
    if (url === undefined || !(isHttps || isOnOwnComputer(url))) {
      throw refused("Only https addresses, and http ones on this computer, open in the person's own browser.");
    }
    if (hasUserInfo(url)) {
      // The sentence repeats nothing of the address, because its user name can be a real one.
      throw refused(
        "An address with a user name or a password in it never opens in the person's own browser. Leave both out.",
      );
    }
    const isOnEitherList = isListed(url, this.#sites.public) || isListed(url, this.#sites.auth);
    if (!isOnEitherList) {
      throw refused(`${url.host} is on neither list of sites. Open a step of a page with openStep() and its number.`);
    }
    return url;
  }

  /**
   * The step with this number, if a page asks for it now. A model's own words can reach this call, so any value can.
   */
  #stepOf(stepNumber: unknown): { readonly partition: BrowserPartition; readonly url: string } {
    for (const partition of ["public", "auth"] as const) {
      const { step } = this.#profiles[partition];
      if (step !== undefined && step.number === stepNumber) return { partition, url: step.url };
    }
    const wasGivenOut =
      Number.isInteger(stepNumber) && Number(stepNumber) >= 1 && Number(stepNumber) <= this.#stepCount;
    throw new BrowserBoundaryError(
      "step_gone",
      wasGivenOut
        ? "This step is no longer on the page. Take a snapshot to see what the page asks for now."
        : "No step has this number. Take a snapshot, and pass the stepNumber of its obstacle.",
    );
  }

  /** Reads the page that a profile shows, and settles its step. */
  async #look(
    request: Omit<SnapshotOptions, "signal">,
    stop: AbortSignal,
    secrets: readonly string[] = [],
  ): Promise<Look> {
    const { partition } = request;
    const profile = this.#profiles[partition];
    const { showing: showingBefore, lastBlocked: lastBlockedBefore } = profile;
    const look = this.#beginLook();
    const read = () => this.#shell.snapshotAccessibility({ ...request, signal: stop });
    const answer: unknown = await this.#callShell(stop, read, secrets);
    const snapshot = this.#readSnapshot(answer);
    const { blocked } = judgeAddress(snapshot.url, partition, this.#sites);
    // After a move, nobody knows which of the pages the obstacle belongs to.
    const hasMoved = profile.showing !== showingBefore;
    if (hasMoved || stop.aborted) {
      const blockedMeanwhile = profile.lastBlocked === lastBlockedBefore ? undefined : profile.lastBlocked?.blocked;
      return { snapshot, blocked: blockedMeanwhile ?? blocked, stepNumber: undefined };
    }
    // The shell never reported a page that is blocked here, so the step of the page before it counted until now.
    const obstacle = blocked === undefined ? snapshot.obstacle : undefined;
    return { snapshot, blocked, stepNumber: this.#settleStep(profile, look, obstacle) };
  }

  #beginLook(): number {
    this.#lookCount += 1;
    return this.#lookCount;
  }

  /**
   * Takes the step that a look found on the shown page, unless a newer look has settled it. It returns the step's
   * number, or `undefined` when the look found nothing that may open. A step that is still there keeps its number.
   * An older look gets the number too when the newer one found the same address.
   */
  #settleStep(profile: Profile, look: number, obstacle: Obstacle | undefined): number | undefined {
    const url = obstacle?.externalUrl;
    if (url === undefined || !mayBeStep(url)) {
      this.#clearStep(profile, look);
      return undefined;
    }
    if (look >= profile.newestLook) {
      profile.newestLook = look;
      profile.step = { number: this.#reuseOrIssueNumber(url, profile.step), url };
    }
    return profile.step?.url === url ? profile.step.number : undefined;
  }

  #reuseOrIssueNumber(url: string, shown: Step | undefined): number {
    if (shown?.url === url) return shown.number;
    this.#stepCount += 1;
    return this.#stepCount;
  }

  #clearStep(profile: Profile, look: number): void {
    if (look < profile.newestLook) return;
    profile.newestLook = look;
    profile.step = undefined;
  }

  #show(partition: BrowserPartition, url: unknown): void {
    const profile = this.#profiles[partition];
    const { blocked } = judgeAddress(url, partition, this.#sites);
    profile.showing = { url, blocked };
    if (blocked !== undefined) profile.lastBlocked = profile.showing;
    // A new address ends the step, whichever look found it.
    profile.step = undefined;
    // A look at the page before this one says nothing about this one's step.
    profile.newestLook = 0;
  }

  /**
   * Takes a report from the shell. It never throws, because that would fail inside the shell. A report that can't be
   * read counts as a page off the list, in both profiles when it doesn't say which one changed.
   */
  #noteReport(report: unknown): void {
    const { partition, url } = (report ?? {}) as Partial<VerifiedOrigin>;
    if (partition === "public" || partition === "auth") {
      this.#show(partition, url);
      return;
    }
    this.#show("public", undefined);
    this.#show("auth", undefined);
  }

  async #readSecrets(stop: AbortSignal): Promise<readonly string[]> {
    try {
      const readAppSecrets = this.#secrets;
      return await withTimeLimit(this.#secretsTimeoutMs, stop, async (signal) =>
        readSecrets(await answerUntilAborted(() => readAppSecrets(), signal)),
      );
    } catch (cause) {
      const message =
        "The app's secrets can't be read, so you can't read a page, open a step or see the names of cookies.";
      throw notCleaned(message, cause);
    }
  }

  #readSnapshot(answer: unknown): PageSnapshot {
    try {
      return readSnapshot(answer);
    } catch (cause) {
      throw notCleaned("The browser's answer is not a readable page, so nothing of it is shown.", cause);
    }
  }
}

/**
 * Puts a broker between an agent and a browser shell. Give the agent the broker, and never the shell. It throws
 * `invalid_sites` at once when a site isn't a host in the syntax of `BrowserSites`, and `invalid_timeout` when
 * `secretsTimeoutMs`, `passwordsTimeoutMs` or `fillStepTimeoutMs` is out of its range.
 *
 * Of what the agent may do, the broker checks only which sites open. Your app's permission rules must allow each call
 * as well.
 */
export function createBrowserBroker(options: BrowserBrokerOptions): BrowserBroker {
  return new ListedSitesBroker(options);
}

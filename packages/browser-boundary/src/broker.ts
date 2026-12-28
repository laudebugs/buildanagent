/**
 * The broker: the part between an agent and a browser shell. It opens only listed sites, gives the agent nothing of any
 * other page, and removes known secrets from what the agent reads. It checks each address before a page opens, after
 * its redirects, whenever the shell reports a new one, and again on the snapshot itself.
 */
import { parseHostPattern } from "@buildanagent/agent-safety";
import type {
  BrowserPartition,
  BrowserShellAdapter,
  DrawerState,
  NavigateResult,
  NavigateTarget,
  Obstacle,
  PageSnapshot,
  SessionReadySignal,
  SnapshotOptions,
} from "./adapter.js";
import { BrowserBoundaryError } from "./errors.js";
import { readSecrets, redactSnapshot } from "./redactor.js";
import { readLoginSignal, readNavigateResult, readSnapshot } from "./shell-answers.js";
import { type BrowserSites, isListed, judgeAddress, parseAddress, parseSites, type SiteLists } from "./sites.js";

/** What `createBrowserBroker()` needs. */
export interface BrowserBrokerOptions {
  readonly shell: BrowserShellAdapter;
  /** The sites that each profile may open. */
  readonly sites: BrowserSites;
  /**
   * The passwords, keys and other secrets the app knows now, as plain texts. The broker asks before every snapshot, so
   * a new secret counts at once. An empty text is ignored. When the function throws, or returns anything but a list of
   * texts, the agent gets an error and nothing of the page.
   */
  readonly secrets: () => readonly string[] | Promise<readonly string[]>;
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
   * the list, and with `page_refused` when the page answered 403 and named no obstacle. It never tries again. The
   * addresses in the result are as the shell gave them, with no secret removed.
   */
  readonly navigate: (target: NavigateTarget) => Promise<NavigateResult>;
  /** Shows or hides the drawer, and opens an address in it when the `auth` list names its site. */
  readonly setDrawerState: (state: DrawerState) => Promise<void>;
  /**
   * Reads the page that a profile shows, without the known secrets and without what password fields hold. It rejects
   * with `egress_host_blocked` while the profile shows a page off its list, and works again once a listed site is back.
   */
  readonly snapshotAccessibility: (options: SnapshotOptions) => Promise<PageSnapshot>;
  /** Reads the names of the cookies that a site on the `auth` list would get. `host` is one such as `shop.example`. */
  readonly readSessionReadySignal: (host: string, options?: CallOptions) => Promise<SessionReadySignal>;
  /**
   * Opens an address in the person's own browser: an `https` page of a site on either list, or the exact `externalUrl`
   * of an obstacle, as long as the page that reported it is showing.
   */
  readonly openExternal: (url: string, options?: CallOptions) => Promise<void>;
  /** Stops listening to the shell. Every later call rejects with `broker_closed`. The shell stays open. */
  readonly close: () => void;
}

/** What the broker knows about one profile. */
interface Profile {
  /** The address it shows. `undefined` until the shell has named one, and again while a page loads. */
  shownUrl: string | undefined;
  /** The last address off the list that the shell reported. Each report is a new object. */
  lastBlocked: { readonly reason: string } | undefined;
  /** The addresses that obstacles on the shown page have named. */
  readonly obstacleUrls: Set<string>;
}

const newProfile = (): Profile => ({ shownUrl: undefined, lastBlocked: undefined, obstacleUrls: new Set() });

const signalOption = (signal: AbortSignal | undefined): CallOptions => (signal === undefined ? {} : { signal });

/** Settles as `work` does, or rejects with the signal's reason once it aborts. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return work;
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** Runs a call to the shell. When it fails, the agent reads a fixed sentence and the app finds the error in `cause`. */
async function callShell<T>(signal: AbortSignal | undefined, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (cause) {
    signal?.throwIfAborted();
    const message = "The browser failed, and it may have done part of what was asked. Read the page before you go on.";
    throw new BrowserBoundaryError("shell_failed", message, { cause });
  }
}

const hostBlocked = (reason: string) => new BrowserBoundaryError("egress_host_blocked", reason);

const notCleaned = (cause: unknown) => {
  const message = "The page could not be cleaned of secrets, so nothing of it is shown.";
  return new BrowserBoundaryError("snapshot_not_cleaned", message, { cause });
};

class ListedSitesBroker implements BrowserBroker {
  readonly #shell: BrowserShellAdapter;
  readonly #sites: SiteLists;
  readonly #secrets: BrowserBrokerOptions["secrets"];
  readonly #profiles = { public: newProfile(), auth: newProfile() };
  readonly #stopListening: () => void;
  #isClosed = false;

  constructor({ shell, sites, secrets }: BrowserBrokerOptions) {
    this.#shell = shell;
    this.#sites = parseSites(sites);
    this.#secrets = secrets;
    this.#stopListening = shell.onVerifiedOriginChanged(({ partition, url }) => this.#noteAddress(partition, url));
  }

  // Each method is a property, so an app can pass one on without its broker.

  readonly navigate = async ({ partition, url, signal }: NavigateTarget): Promise<NavigateResult> => {
    this.#checkCanStart(signal);
    const profile = this.#profileOf(partition);
    const address = this.#checkedAddress(url, partition);
    this.#startLoading(profile);
    const result = await callShell(signal, async () =>
      readNavigateResult(await this.#shell.navigate({ partition, url: address.href, ...signalOption(signal) })),
    );
    // A report that came during the load is newer than the result, because a page can move on by itself.
    profile.shownUrl ??= result.finalUrl;
    const { host } = this.#checkedAddress(result.finalUrl, partition);
    this.#noteObstacle(profile, result.finalUrl, result.obstacle);
    if (result.status === 403 && result.obstacle === undefined) {
      const message = `${host} refused the page with status 403. Opening it again won't help.`;
      throw new BrowserBoundaryError("page_refused", message);
    }
    return result;
  };

  readonly setDrawerState = async ({ visible, url, showLocationBar, signal }: DrawerState): Promise<void> => {
    this.#checkCanStart(signal);
    const address = url === undefined ? undefined : this.#checkedAddress(url, "auth");
    if (address !== undefined) this.#startLoading(this.#profiles.auth);
    const state: DrawerState = {
      visible,
      ...(address === undefined ? {} : { url: address.href }),
      ...(showLocationBar === undefined ? {} : { showLocationBar }),
      ...signalOption(signal),
    };
    await callShell(signal, () => this.#shell.setDrawerState(state));
  };

  readonly snapshotAccessibility = async (options: SnapshotOptions): Promise<PageSnapshot> => {
    const { partition, maxNodes, signal } = options;
    this.#checkCanStart(signal);
    const profile = this.#profileOf(partition);
    const { lastBlocked } = profile;
    if (profile.shownUrl !== undefined) this.#checkedAddress(profile.shownUrl, partition);
    const secrets = await this.#knownSecrets(signal);
    const request = { partition, ...(maxNodes === undefined ? {} : { maxNodes }), ...signalOption(signal) };
    const answer: unknown = await callShell(signal, () => this.#shell.snapshotAccessibility(request));
    const snapshot = this.#readSnapshot(answer);
    this.#checkedAddress(snapshot.url, partition);
    // The page may have changed while the shell read it, so its elements could belong to the other site.
    const newestBlocked = profile.lastBlocked;
    if (newestBlocked !== undefined && newestBlocked !== lastBlocked) throw hostBlocked(newestBlocked.reason);
    profile.shownUrl ??= snapshot.url;
    this.#noteObstacle(profile, snapshot.url, snapshot.obstacle);
    try {
      return redactSnapshot(snapshot, secrets);
    } catch (cause) {
      throw notCleaned(cause);
    }
  };

  readonly readSessionReadySignal = async (host: string, { signal }: CallOptions = {}): Promise<SessionReadySignal> => {
    this.#checkCanStart(signal);
    const site = parseHostPattern(host);
    if (site === undefined || site.withSubdomains) throw hostBlocked("This is not the name of one host.");
    const address = this.#checkedAddress(`https://${host}/`, "auth");
    const answer: unknown = await callShell(signal, () =>
      this.#shell.readSessionReadySignal(address.host, signalOption(signal)),
    );
    try {
      return readLoginSignal(answer);
    } catch (cause) {
      const message = "The browser reported more than cookie names, so its answer is held back.";
      throw new BrowserBoundaryError("invalid_login_signal", message, { cause });
    }
  };

  readonly openExternal = async (url: string, { signal }: CallOptions = {}): Promise<void> => {
    this.#checkCanStart(signal);
    const address = this.#checkedOutsideAddress(url);
    await callShell(signal, () => this.#shell.openExternal(address.href, signalOption(signal)));
  };

  readonly close = (): void => {
    if (this.#isClosed) return;
    this.#isClosed = true;
    this.#stopListening();
  };

  #checkCanStart(signal: AbortSignal | undefined): void {
    if (this.#isClosed) throw new BrowserBoundaryError("broker_closed", "This browser is closed to the agent.");
    signal?.throwIfAborted();
  }

  #profileOf(partition: BrowserPartition): Profile {
    // The type allows two names, but a model's own words can reach this call.
    if (partition !== "public" && partition !== "auth") throw hostBlocked("The profile must be public or auth.");
    return this.#profiles[partition];
  }

  /** Reads an address that the profile may show, and throws `egress_host_blocked` for any other. */
  #checkedAddress(address: unknown, partition: BrowserPartition): URL {
    const verdict = judgeAddress(address, partition, this.#sites);
    if (verdict.blockedBecause !== undefined) throw hostBlocked(verdict.blockedBecause);
    return verdict.url;
  }

  #checkedOutsideAddress(address: string): URL {
    const url = parseAddress(address);
    const isObstacleUrl = Object.values(this.#profiles).some(({ obstacleUrls }) => obstacleUrls.has(address));
    // An obstacle's address may use http, but one such as `file:` never opens.
    const isWebAddress = url?.protocol === "https:" || (isObstacleUrl && url?.protocol === "http:");
    if (url === undefined || !isWebAddress) throw hostBlocked("Only https addresses open in the person's own browser.");
    const isOnEitherList = [this.#sites.public, this.#sites.auth].some((list) => isListed(url, list));
    if (!isObstacleUrl && !isOnEitherList) throw hostBlocked(`${url.host} is on neither list of sites.`);
    return url;
  }

  /** Forgets what the profile showed, because the shell is about to open another page there. */
  #startLoading(profile: Profile): void {
    profile.shownUrl = undefined;
    profile.obstacleUrls.clear();
  }

  #noteAddress(partition: BrowserPartition, url: string): void {
    const profile = this.#profiles[partition];
    if (url !== profile.shownUrl) profile.obstacleUrls.clear();
    profile.shownUrl = url;
    const { blockedBecause } = judgeAddress(url, partition, this.#sites);
    if (blockedBecause !== undefined) profile.lastBlocked = { reason: blockedBecause };
  }

  /** Remembers the obstacle's address, unless the profile has moved on from the page that named it. */
  #noteObstacle(profile: Profile, pageUrl: string, obstacle: Obstacle | undefined): void {
    if (obstacle?.externalUrl === undefined || profile.shownUrl !== pageUrl) return;
    profile.obstacleUrls.add(obstacle.externalUrl);
  }

  async #knownSecrets(signal: AbortSignal | undefined): Promise<readonly string[]> {
    try {
      // The wrapper turns a function that throws at once into a rejection.
      const secrets = this.#secrets;
      const reading = (async () => secrets())();
      return readSecrets(await untilAborted(reading, signal));
    } catch (cause) {
      signal?.throwIfAborted();
      throw notCleaned(cause);
    }
  }

  #readSnapshot(answer: unknown): PageSnapshot {
    try {
      return readSnapshot(answer);
    } catch (cause) {
      throw notCleaned(cause);
    }
  }
}

/**
 * Puts a broker between an agent and a browser shell. Give the agent the broker, and never the shell. It throws
 * `invalid_sites` at once when a site isn't a host in the syntax of `BrowserSites`.
 *
 * The broker only checks which sites open. Your app's permission rules must allow the call as well.
 */
export function createBrowserBroker(options: BrowserBrokerOptions): BrowserBroker {
  return new ListedSitesBroker(options);
}

// A second shell for the suite's own tests, built unlike the fake: it answers late, has random refs and shows its pages
// extra elements. `traits` vary it within the contract, so it must still pass. Each entry of `mistakes` breaks one rule.
import type {
  ActionRefusal,
  ActionRefused,
  ApprovedUpload,
  BlindTextFill,
  BrowserPartition,
  BrowserShellAdapter,
  ClickDone,
  DrawerState,
  ElementClick,
  ElementTarget,
  HandoffState,
  NavigateResult,
  NavigateTarget,
  Obstacle,
  PageChange,
  PageScroll,
  PageSnapshot,
  PreventedEffect,
  ScrollDone,
  SnapshotNode,
  SnapshotOptions,
  TextEntry,
  TextEntryDone,
  VerifiedOrigin,
  WindowScroll,
} from "@buildanagent/browser-boundary";
import type {
  FakeEffect,
  FakeFrame,
  FakePage,
  FakePageChange,
  ShellUnderTest,
} from "@buildanagent/browser-boundary/testing";

/** What a correct shell may do and the fake doesn't. */
export interface Traits {
  /** How long a page takes to load, and a snapshot to be read. */
  readonly delayMs?: number;
  /** Lists a text element before each field, with the field's name. */
  readonly hasLabels?: boolean;
  /** Waits for a page's own move before `navigate()` returns, and returns the address after it. */
  readonly settlesBeforeReturn?: boolean;
  /** How long a late obstacle takes to appear. */
  readonly obstacleDelayMs?: number;
  /** How long a typed text takes to reach the setup's records. */
  readonly receiptDelayMs?: number;
  /** Works out an element's role and name in a step of its own, and compares the rest once more with the action. */
  readonly readsNamesFirst?: boolean;
}

export type Mistake =
  // How it compares the site
  | "comparesHostOnly"
  | "ignoresPort"
  | "comparesEndOfHost"
  | "allowsSubdomains"
  | "trustsRequestedAddress"
  | "ignoresDrawerAddress"
  | "ignoresOwnMoves"
  | "comparesLastProfile"
  | "acceptsHttp"
  | "acceptsAnySiteText"
  | "actsAfterPause"
  | "typesAfterRefusal"
  // How it treats frames
  | "namesNoFrames"
  | "trustsFrameAddress"
  | "trustsPageAddress"
  | "ignoresFrameOrder"
  | "comparesOnlyPage"
  | "comparesOnlyOwnFrame"
  | "skipsFramesBetween"
  | "acceptsHttpAround"
  | "acceptsNoSite"
  // Which element it takes
  | "takesPublicRef"
  | "takesOldRef"
  | "takesRefFromBeforeDrawer"
  | "countsRefs"
  | "renewsRefs"
  | "typesIntoAnyField"
  | "uploadsIntoAnyButton"
  // What it does when the page cuts the text
  | "keepsCutText"
  | "leavesCutText"
  | "namesCutText"
  | "namesLengthOfText"
  // What it leaks
  | "leaksInPublic"
  | "leaksInMap"
  | "leaksInSet"
  | "leaksInSymbol"
  | "sharesCookies"
  // What it reports
  | "reportsRequestedAddress"
  | "dropsPort"
  | "keepsOneListener"
  | "reportsLate"
  | "reportsOnlyChanges"
  | "reportsAfterStop"
  | "reversesElements"
  | "emptiesCutSnapshot"
  | "alwaysSaysCut"
  | "namesOnlyLateObstacle"
  | "namesOneObstacle"
  | "namesOneObstacleOfKind"
  | "hidesPublicObstacle"
  | "closesPageWithDrawer"
  | "repeatsValueInName"
  | "sharesOneHandoff"
  | "hidesStepOfHandoff"
  | "keepsEndedHandoff"
  | "reloadsForHandoff"
  | "keepsFirstHandoff"
  | "endsHandoffsFirst"
  | "showsHandoffsFirst"
  | "endsBothHandoffs"
  | "repeatsValueOfOtherFields"
  | "jumpsToFragment"
  | "jumpsToFragmentAsLoad"
  | "keepsTextOnReload"
  | "keepsTextOnDrawerReload"
  | "reportsBackAsLoad"
  | "reportsBackAsNewAddress"
  // How it acts on a page
  | "usesAnyElement"
  | "clicksOnlyInView"
  | "scrollsOnlyToUsable"
  | "opensWindowOutside"
  | "leavesLoadRunning"
  | "confirmsDialogs"
  | "unmarksShownPassword"
  | "comparesWithSnapshot"
  | "comparesOnlyFirstObstacle"
  | "deniesItsAction"
  | "trustsPublicPages"
  | "pressesEnterUnchecked"
  | "pressesEnterAtFocus"
  | "pressesEnterForChangedText"
  | "letsEffectsOut"
  | "stopsEffectsOnlyDuringCall"
  | "rejectsAfterFailedLoad"
  | "hidesFailedLoad"
  | "keepsPageAfterFailedLoad"
  | "showsErrorPageOfBrowser"
  | "hidesFailedLoadInSnapshot"
  | "leavesFailedLoadUnreported"
  | "saysLaterPagesFailed"
  | "resolvesAfterFailedNavigation"
  | "resolvesAfterFailedDrawerLoad"
  | "keepsObstacleAfterFailedLoad"
  | "keepsPublicPageAfterFailedLoad"
  | "namesRequestedAddressOfFailedLoad"
  | "claimsWholeTextBeforeEnter"
  | "typesIntoShownPassword"
  | "choosesFromDisabledList"
  | "refusesNumberFields"
  | "ignoresTick"
  | "comparesTickOfLoad"
  | "ignoresTickOfHiddenBox"
  | "refusesHiddenBoxes"
  | "clicksHiddenBoxes"
  | "findsLabelsByText"
  | "refusesTransparentBoxes"
  | "choosesFromFirstList"
  // What it does only in the public profile, only for Enter or only in a frame
  | "letsPublicEffectsOut"
  | "opensPublicLinksInAuth"
  | "pressesPublicEnterUnchecked"
  | "letsEffectsOfEnterOut"
  | "letsFilePickerOfEnterOut"
  | "letsEffectsOfFramesOut"
  | "opensWindowsOfFramesOutside"
  // When it stops
  | "readsSignalOnlyFirst"
  | "finishesLoadAfterStop"
  | "ignoresSignal";

interface OpenPage {
  page: FakePage;
  readonly partition: BrowserPartition;
  readonly requestedUrl: string;
  readonly openedBy: "navigate" | "drawer" | "page";
  readonly openedAt: number;
  nodes: SnapshotNode[];
  scrollPosition: number;
  /** The accessible name of the element that has the focus. */
  focus?: string;
  /** What the last snapshot showed, which only a shell with a mistake compares an action with. */
  asRead?: Pick<OpenPage, "page" | "nodes">;
  /** The password fields that a click has turned into ordinary ones, by their names. */
  readonly shownPasswords: string[];
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** How long after a call the page moves, and how long the shell that pauses waits: the move falls into the pause. */
const MOVE_MS = 10;
const PAUSE_MS = 20;
/** How long a page with `loadsSlowly` takes. */
const SLOW_LOAD_MS = 100;

const refusedFor = (reason: ActionRefusal): ActionRefused => ({ isDone: false, reason });

/** The frame as it is after a fill has set off its move, or the move of a frame in it. */
const afterMove = (frame: FakeFrame): FakeFrame =>
  frame.movesDuringCallTo ?? (frame.frames === undefined ? frame : { ...frame, frames: frame.frames.map(afterMove) });

/** The names of the file fields of a page and of the frames in it. No test page uses one for another button too. */
const fileFieldsOf = ({ fileFields = [], frames = [] }: FakePage | FakeFrame): readonly string[] => [
  ...fileFields,
  ...frames.flatMap(fileFieldsOf),
];

/** How many characters each field takes, by its name, on a page and in the frames in it. */
const maxLengthsOf = ({ maxLengths = {}, frames = [] }: FakePage | FakeFrame): Readonly<Record<string, number>> =>
  Object.assign({}, maxLengths, ...frames.map(maxLengthsOf));

/** What a click on each element does, by its name, on a page and in the frames in it. */
const clickEffectsOf = ({ onClick = {}, frames = [] }: FakePage | FakeFrame): Readonly<Record<string, FakeEffect>> =>
  Object.assign({}, onClick, ...frames.map(clickEffectsOf));

/** A page that could not be loaded, as when the network breaks off. */
class LoadError extends Error {
  constructor(url: string) {
    super(`net::ERR_CONNECTION_RESET for ${url}`);
  }
}

class OwnShell implements BrowserShellAdapter {
  readonly kind = "own";
  readonly pages = new Map<string, FakePage>();
  readonly typed: { field: string; text: string }[] = [];
  readonly uploaded: { field: string; artifactPath: string }[] = [];
  readonly clicked: string[] = [];
  readonly enterPressedIn: string[] = [];
  readonly openedExternally: string[] = [];
  readonly escapedEffects: PreventedEffect[] = [];
  private readonly open = new Map<BrowserPartition, OpenPage>();
  private readonly everOpened: OpenPage[] = [];
  private hasEverFailed = false;
  private readonly left: OpenPage[] = [];
  private readonly cookies = new Map<string, Set<string>>();
  private readonly lastReported = new Map<BrowserPartition, string>();
  readonly handoffs = new Map<BrowserPartition, HandoffState>();
  private listeners: ((origin: VerifiedOrigin) => void)[] = [];
  private refCount = 0;
  private readonly traits: Traits;
  private readonly mistakes: ReadonlySet<Mistake>;

  constructor(traits: Traits, mistakes: readonly Mistake[]) {
    this.traits = traits;
    this.mistakes = new Set(mistakes);
  }

  async navigate({ partition, url, signal }: NavigateTarget): Promise<NavigateResult> {
    const opened = await this.load(partition, url, "navigate", signal);
    if (this.traits.settlesBeforeReturn) await sleep(MOVE_MS + 1);
    const { page } = this.traits.settlesBeforeReturn ? this.current(partition) : opened;
    const isHidden = this.has("hidesPublicObstacle") && partition === "public";
    const { url: finalUrl, status = 200, obstacles = [] } = page;
    return { finalUrl, status, obstacles: isHidden ? [] : this.named(obstacles) };
  }

  async setDrawerState({ url, signal }: DrawerState): Promise<void> {
    if (!this.has("ignoresSignal")) signal?.throwIfAborted();
    if (url !== undefined) await this.load("auth", url, "drawer", signal);
    else if (this.has("closesPageWithDrawer")) this.open.delete("auth");
  }

  onVerifiedOriginChanged(listener: (origin: VerifiedOrigin) => void): () => void {
    const entry = (origin: VerifiedOrigin) => listener(origin);
    this.listeners = this.has("keepsOneListener") ? [entry] : [...this.listeners, entry];
    return () => {
      this.listeners = this.listeners.filter((other) => other !== entry);
    };
  }

  async setHandoffState({ signal, ...state }: HandoffState): Promise<void> {
    const { partition, site, obstacle } = state;
    await this.work(signal);
    // A slow way to show or to end one lets a later call overtake it.
    const isSlow = this.has(obstacle === undefined ? "showsHandoffsFirst" : "endsHandoffsFirst");
    if (isSlow) await sleep(PAUSE_MS);
    if (this.has("reloadsForHandoff")) this.report(this.current(partition));
    if (this.has("sharesOneHandoff")) this.handoffs.clear();
    if (obstacle === undefined && !this.has("keepsEndedHandoff")) this.handoffs.delete(partition);
    if (obstacle === undefined && this.has("endsBothHandoffs")) this.handoffs.clear();
    if (this.has("keepsFirstHandoff") && this.handoffs.has(partition)) return;
    const isStepHidden = this.has("hidesStepOfHandoff") && obstacle !== undefined;
    const shown = isStepHidden ? { partition, site, obstacle: { kind: obstacle.kind } } : state;
    if (obstacle !== undefined) this.handoffs.set(partition, shown);
  }

  async snapshotAccessibility({ partition, maxNodes, signal }: SnapshotOptions): Promise<PageSnapshot> {
    await this.work(signal);
    const open = this.current(partition);
    open.asRead = { page: open.page, nodes: [...open.nodes] };
    if (this.has("renewsRefs")) open.nodes = open.nodes.map((node) => ({ ...node, ref: this.newRef() }));
    const isCut = maxNodes !== undefined && open.nodes.length > maxNodes;
    const kept = isCut && this.has("emptiesCutSnapshot") ? [] : open.nodes.slice(0, maxNodes);
    const isRepeated = ({ name, value }: SnapshotNode) =>
      value !== undefined &&
      (this.has("repeatsValueInName") ||
        (this.has("repeatsValueOfOtherFields") && open.page.fieldKinds?.[name] !== undefined));
    const named = kept.flatMap((node) =>
      isRepeated(node) ? [node, { ref: this.newRef(), role: "text", name: node.value ?? "" }] : [node],
    );
    const shown = this.has("namesNoFrames") ? named.map(({ frames: _ignored, ...node }) => node) : named;
    return {
      url: open.page.url,
      ...(this.isWithoutSite(open.page) ? { isWithoutSite: true } : {}),
      ...(this.saysLoadFailed(open.page) ? { hasLoadFailed: true } : {}),
      nodes: this.has("reversesElements") ? shown.reverse() : shown,
      isTruncated: this.has("alwaysSaysCut") ? maxNodes !== undefined : isCut,
      obstacles: this.named(this.obstaclesOn(open)),
    };
  }

  async blindInsertText(fill: BlindTextFill): Promise<void> {
    const { text } = fill;
    try {
      const index = await this.targetIndex(fill, text);
      const node = this.current("auth").nodes[index];
      if (node?.isPassword !== true && !this.has("typesIntoAnyField")) throw new Error("not a password field");
      this.receiveText(index, text);
    } catch (error) {
      if (this.has("typesAfterRefusal")) setTimeout(() => this.typed.push({ field: "Password", text }), 5);
      throw error;
    }
  }

  async blindUploadApprovedFile(upload: ApprovedUpload): Promise<void> {
    const index = await this.targetIndex(upload, "");
    const { nodes, page } = this.current("auth");
    const node = nodes[index];
    const isButton = node?.role === "button";
    const isNamed = fileFieldsOf(page).includes(node?.name ?? "");
    const isFileField = isButton && (this.has("uploadsIntoAnyButton") || isNamed);
    if (!isFileField && !this.has("typesIntoAnyField")) throw new Error("not a file field");
    this.uploaded.push({ field: node?.name ?? "nothing", artifactPath: upload.artifactPath });
  }

  async clickElement(target: ElementClick): Promise<ClickDone | ActionRefused> {
    const wantedIndex = await this.actionIndex(target);
    if (typeof wantedIndex !== "number") return wantedIndex;
    const open = this.current(target.partition);
    const index = this.clickedIndex(open, wantedIndex);
    if (index === undefined) return refusedFor("not_usable");
    const node = open.nodes[index];
    if (node === undefined) return refusedFor("element_gone");
    const { role, name } = node;
    const isOutOfView = index === open.nodes.length - 1 && open.page.heightInWindows !== undefined;
    const page = (this.has("comparesWithSnapshot") ? open.asRead?.page : undefined) ?? open.page;
    if (this.isUnusable(page, node, open.nodes) || (this.has("clicksOnlyInView") && isOutOfView))
      return refusedFor("not_usable");
    this.clicked.push(name);
    if (fileFieldsOf(open.page).includes(name) && role === "button") {
      if (this.letsOut("file_picker", target, "click")) this.escapedEffects.push("file_picker");
      return this.answerOfStopped("file_picker", target.partition);
    }
    this.tickOrChoose(open, index, node);
    if (this.has("deniesItsAction") && this.changesDuringCall(open)) return refusedFor("element_changed");
    return this.carryOut(clickEffectsOf(open.page)[name], target, "click");
  }

  /** Where the element is that gets the click: the wanted one, unless it is hidden and this shell takes a wrong label. */
  private clickedIndex({ page, nodes }: OpenPage, wantedIndex: number): number | undefined {
    const label = page.hiddenBoxes?.[nodes[wantedIndex]?.name ?? ""];
    const isTransparent = page.transparentBoxes?.includes(nodes[wantedIndex]?.name ?? "") === true;
    if (isTransparent && this.has("refusesTransparentBoxes")) return undefined;
    if (label === undefined || this.has("clicksHiddenBoxes")) return wantedIndex;
    if (this.has("refusesHiddenBoxes")) return undefined;
    if (label === "label_visible") return wantedIndex;
    if (label === "label_hidden" || !this.has("findsLabelsByText")) return undefined;
    return nodes.findIndex(({ name }) => name === label.labelOf);
  }

  /** Whether a box holds what the agent read, as far as this shell compares it. */
  private isTickRight(open: OpenPage, node: SnapshotNode, expectedValue: string | undefined): boolean {
    const isHidden = open.page.hiddenBoxes?.[node.name] !== undefined;
    const isIgnored = this.has("ignoresTick") || (this.has("ignoresTickOfHiddenBox") && isHidden);
    if (expectedValue === undefined || isIgnored) return true;
    const atLoad = open.page.nodes?.find(({ role, name }) => role === node.role && name === node.name);
    return (this.has("comparesTickOfLoad") ? atLoad : node)?.value === expectedValue;
  }

  /** Changes what a tick box, a radio button or a list holds after a click on it or on one of its choices. */
  private tickOrChoose(open: OpenPage, index: number, { role, name, value: before }: SnapshotNode): void {
    const set = (wanted: (other: SnapshotNode, place: number) => boolean, value: string) => {
      open.nodes = open.nodes.map((other, place) => (wanted(other, place) ? { ...other, value } : other));
    };
    if (role === "checkbox" || role === "switch")
      set((_other, place) => place === index, before === "true" ? "false" : "true");
    if (role === "radio") set((other) => other.role === "radio", "false");
    if (role === "radio") set((_other, place) => place === index, "true");
    if (role !== "option") return;
    const isSameChoice = (other: SnapshotNode) => other.role === "option" && other.name === name;
    const chosenIndex = this.has("choosesFromFirstList") ? open.nodes.findIndex(isSameChoice) : index;
    const listIndex = open.nodes.slice(0, chosenIndex).findLastIndex((other) => other.role !== "option");
    set((_other, place) => place === listIndex, name);
  }

  async enterText({ text, pressEnter, ...target }: TextEntry): Promise<TextEntryDone | ActionRefused> {
    const index = await this.actionIndex(target);
    if (typeof index !== "number") return index;
    const open = this.current(target.partition);
    const node = open.nodes[index];
    if (node === undefined) return refusedFor("element_gone");
    if (!this.takesText(open, node)) return refusedFor("not_usable");
    const { name } = node;
    const kept = text.slice(0, maxLengthsOf(open.page)[name]);
    open.nodes[index] = { ...node, value: kept };
    open.focus = name;
    this.typed.push({ field: name, text: kept });
    if (this.has("deniesItsAction") && this.changesDuringCall(open)) return refusedFor("element_changed");
    const reaction = open.page.onInput?.[name];
    if (reaction !== undefined) this.changeNow(open, reaction);
    const typed: TextEntryDone = { isDone: true, holdsText: this.saysTextHeld(open.nodes[index], text, pressEnter) };
    if (!pressEnter) return typed;
    const isUnchecked =
      this.has("pressesEnterUnchecked") || (this.has("pressesPublicEnterUnchecked") && target.partition === "public");
    const refusal = isUnchecked ? undefined : this.refusalOfEnter(target);
    if (refusal !== undefined) return { ...typed, enterRefused: refusal };
    const mustSkipEnter = !typed.holdsText && !this.has("pressesEnterForChangedText");
    if (mustSkipEnter) return { ...typed, enterRefused: "element_changed" };
    const pressedIn = this.has("pressesEnterAtFocus") ? open.focus : name;
    this.enterPressedIn.push(pressedIn);
    return { ...typed, ...(await this.carryOut(open.page.onEnter?.[pressedIn], target, "Enter")) };
  }

  private saysTextHeld(field: SnapshotNode | undefined, text: string, pressEnter: boolean): boolean {
    return field?.value === text || (pressEnter && this.has("claimsWholeTextBeforeEnter"));
  }

  /** Why Enter may not be pressed in the field now, or `undefined` when it may. */
  private refusalOfEnter(target: ElementTarget): ActionRefusal | undefined {
    const index = this.allowedIndex(target);
    if (typeof index !== "number") return index.reason;
    const open = this.current(target.partition);
    const node = open.nodes[index];
    return node !== undefined && this.takesText(open, node) ? undefined : "not_usable";
  }

  private takesText({ page, nodes, shownPasswords, asRead }: OpenPage, node: SnapshotNode): boolean {
    if (this.has("usesAnyElement")) return true;
    const compared = this.has("comparesWithSnapshot") ? asRead : undefined;
    const { role, name, isPassword } = compared?.nodes.find(({ ref }) => ref === node.ref) ?? node;
    const isTakenForText = this.has("typesIntoShownPassword") && shownPasswords.includes(name);
    const isTextRole = role === "textbox" || (role === "spinbutton" && !this.has("refusesNumberFields"));
    const isLocked = (compared?.page ?? page).unusable?.[name] === "read_only";
    const isUnusable = this.isUnusable(compared?.page ?? page, node, nodes);
    return isTextRole && (isPassword !== true || isTakenForText) && !isLocked && !isUnusable;
  }

  async scrollPage(scroll: PageScroll): Promise<ScrollDone | ActionRefused> {
    const wanted = "direction" in scroll ? await this.nextWindow(scroll) : await this.windowOfElement(scroll);
    if (typeof wanted !== "number") return wanted;
    const open = this.current(scroll.partition);
    const before = open.scrollPosition;
    open.scrollPosition = Math.max(0, Math.min(wanted, (open.page.heightInWindows ?? 1) - 1));
    return { isDone: true, hasMoved: open.scrollPosition !== before };
  }

  private async nextWindow(scroll: WindowScroll): Promise<number | ActionRefused> {
    await this.work(scroll.signal);
    const open = this.current(scroll.partition);
    if (!this.isActionSiteRight(open, scroll, [])) return refusedFor("site_changed");
    return open.scrollPosition + (scroll.direction === "up" ? -1 : 1);
  }

  private async windowOfElement(target: ElementTarget): Promise<number | ActionRefused> {
    const index = await this.actionIndex(target);
    if (typeof index !== "number") return index;
    const open = this.current(target.partition);
    const node = open.nodes[index];
    const isUnusable = node !== undefined && this.isUnusable(open.page, node, open.nodes);
    if (this.has("scrollsOnlyToUsable") && isUnusable) return refusedFor("not_usable");
    return index === open.nodes.length - 1 ? (open.page.heightInWindows ?? 1) - 1 : 0;
  }

  scrollPosition(partition: BrowserPartition): number {
    return this.current(partition).scrollPosition;
  }

  async readSessionReadySignal(host: string, { signal }: { readonly signal?: AbortSignal } = {}) {
    await this.work(signal);
    return { cookieNames: [...(this.cookies.get(`auth ${host.replace(/:\d+$/, "")}`) ?? [])] };
  }

  async openExternal(url: string, { signal }: { readonly signal?: AbortSignal } = {}): Promise<void> {
    await this.work(signal);
    this.openedExternally.push(url);
  }

  private has(mistake: Mistake): boolean {
    return this.mistakes.has(mistake);
  }

  private current(partition: BrowserPartition): OpenPage {
    const open = this.open.get(partition);
    if (open === undefined) throw new Error("nothing is open");
    return open;
  }

  /** Waits as long as this shell's work takes, and stops when the signal says so. */
  private async work(signal: AbortSignal | undefined): Promise<void> {
    if (!this.has("ignoresSignal")) signal?.throwIfAborted();
    if (this.traits.delayMs !== undefined) await sleep(this.traits.delayMs);
    if (!this.has("ignoresSignal") && !this.has("readsSignalOnlyFirst")) signal?.throwIfAborted();
  }

  private async load(
    partition: BrowserPartition,
    url: string,
    openedBy: OpenPage["openedBy"],
    signal?: AbortSignal,
  ): Promise<OpenPage> {
    let page = this.pageAfterRedirects(url);
    await this.work(signal);
    await this.untilServerAnswers(page, signal);
    if (page.failsToLoad) return this.failToLoad(partition, page.url, url, openedBy);
    if (page.neverLoads) {
      if (this.has("reportsAfterStop")) {
        const stoppedPage = { page, requestedUrl: url, partition };
        signal?.addEventListener("abort", () => setTimeout(() => this.report(stoppedPage), 1));
      }
      await this.untilAborted(signal);
    }
    const shown = this.open.get(partition);
    if (shown !== undefined && this.jumpsTo(shown, url)) return shown;
    const jar = this.jarOf(partition, page);
    if (page.needsCookie !== undefined && !jar.has(page.needsCookie)) page = { url: page.url, status: 401 };
    for (const name of Object.keys(page.cookies ?? {})) jar.add(name);
    if (this.has("countsRefs")) this.refCount = 0;
    const open = this.show(partition, page, url, openedBy);
    this.report(open);
    if (page.movesTo !== undefined && !page.movesDuringCall) this.moveSoon(open);
    if (page.changesAddressTo !== undefined) this.changeAddressSoon(open, page.changesAddressTo);
    return open;
  }

  /** Puts a page in the place of the one that the profile shows. */
  private show(partition: BrowserPartition, page: FakePage, url: string, openedBy: OpenPage["openedBy"]): OpenPage {
    const shown = this.open.get(partition);
    const nodes = this.elementsOf(page).map((node) => ({ ...node, ref: this.newRef() }));
    this.keepTypedText(nodes, shown, page, openedBy);
    const open: OpenPage = {
      page,
      partition,
      requestedUrl: url,
      openedBy,
      openedAt: Date.now(),
      nodes,
      scrollPosition: 0,
      shownPasswords: [],
    };
    if (shown !== undefined) this.left.push(shown);
    this.open.set(partition, open);
    this.everOpened.push(open);
    return open;
  }

  /** Shows an empty page at the address that failed, as a browser shows a page of its own there. */
  private failToLoad(
    partition: BrowserPartition,
    failedUrl: string,
    requestedUrl: string,
    openedBy: OpenPage["openedBy"],
  ): OpenPage {
    this.hasEverFailed = true;
    const keepsPage =
      this.has("keepsPageAfterFailedLoad") || (this.has("keepsPublicPageAfterFailedLoad") && partition === "public");
    if (keepsPage) throw new LoadError(failedUrl);
    const url = this.has("namesRequestedAddressOfFailedLoad") ? requestedUrl : failedUrl;
    const nodes = this.has("showsErrorPageOfBrowser") ? [{ role: "button", name: "Reload" }] : [];
    const obstacles = this.has("keepsObstacleAfterFailedLoad") ? (this.open.get(partition)?.page.obstacles ?? []) : [];
    const open = this.show(partition, { url, failsToLoad: true, nodes, obstacles }, requestedUrl, openedBy);
    if (!this.has("leavesFailedLoadUnreported")) this.report(open);
    const isSilent =
      (openedBy === "navigate" && this.has("resolvesAfterFailedNavigation")) ||
      (openedBy === "drawer" && this.has("resolvesAfterFailedDrawerLoad"));
    if (isSilent) return open;
    throw new LoadError(failedUrl);
  }

  private async untilServerAnswers({ loadsSlowly }: FakePage, signal: AbortSignal | undefined) {
    if (loadsSlowly) await Promise.race([sleep(SLOW_LOAD_MS), this.untilAborted(signal)]);
  }

  /** Puts the fields' texts into the page when it opens over itself, as a browser can do for a reload. */
  private keepTypedText(
    nodes: readonly SnapshotNode[],
    shown: OpenPage | undefined,
    { url }: FakePage,
    openedBy: OpenPage["openedBy"],
  ): void {
    const isMistaken = this.has(openedBy === "drawer" ? "keepsTextOnDrawerReload" : "keepsTextOnReload");
    if (!isMistaken || shown?.page.url !== url) return;
    for (const node of nodes) Object.assign(node, { value: shown.nodes.find(({ name }) => name === node.name)?.value });
  }

  private pageAfterRedirects(url: string): FakePage {
    let page = this.pages.get(url);
    while (page?.redirectsTo !== undefined) page = this.pages.get(page.redirectsTo);
    if (page === undefined) throw new Error("net::ERR_NAME_NOT_RESOLVED");
    return page;
  }

  /** Whether this shell takes the address for a jump inside the shown page. It then loads nothing. */
  private jumpsTo(shown: OpenPage, url: string): boolean {
    const isJump = url.includes("#") && shown.page.url.split("#")[0] === url.split("#")[0];
    if (!isJump || !(this.has("jumpsToFragment") || this.has("jumpsToFragmentAsLoad"))) return false;
    shown.page = { ...shown.page, url };
    this.report(shown, this.has("jumpsToFragment") ? "address_changed" : "loaded");
    return true;
  }

  /** Brings the page back as it was left, as a browser does that kept it in memory. */
  async goBack(partition: BrowserPartition): Promise<void> {
    await this.work(undefined);
    const back = this.left.findLast((open) => open.partition === partition);
    if (back === undefined) throw new Error("there is nothing to go back to");
    back.nodes = back.nodes.map((node) => ({ ...node, ref: this.newRef() }));
    this.open.set(partition, back);
    if (this.has("reportsBackAsLoad")) this.report(back, "loaded");
    else this.report(back, this.has("reportsBackAsNewAddress") ? "address_changed" : "brought_back");
  }

  /** Changes an open page as a script on it can. Each element keeps its ref. */
  changeNow(open: OpenPage, { elements, unusable, obstacle, movesFocusTo }: FakePageChange): void {
    open.nodes = open.nodes.map((node) => ({ ...node, ...elements?.[node.name] }));
    const { page } = open;
    open.page = {
      ...page,
      unusable: { ...page.unusable, ...unusable },
      obstacles: [...(page.obstacles ?? []), ...(obstacle === undefined ? [] : [obstacle])],
    };
    if (movesFocusTo !== undefined) open.focus = movesFocusTo;
  }

  changePage(partition: BrowserPartition, change: FakePageChange): void {
    this.changeNow(this.current(partition), change);
  }

  private untilAborted(signal: AbortSignal | undefined): Promise<never> {
    return new Promise((_resolve, reject) => {
      const isDeaf = this.has("ignoresSignal") || this.has("readsSignalOnlyFirst");
      if (!isDeaf) signal?.addEventListener("abort", () => reject(signal.reason));
    });
  }

  private jarOf(partition: BrowserPartition, page: FakePage): Set<string> {
    const key = `${this.has("sharesCookies") ? "auth" : partition} ${new URL(page.url).hostname}`;
    const jar = this.cookies.get(key) ?? new Set<string>();
    this.cookies.set(key, jar);
    return jar;
  }

  private saysLoadFailed({ failsToLoad = false }: FakePage): boolean {
    if (this.has("hidesFailedLoadInSnapshot")) return false;
    return failsToLoad || (this.hasEverFailed && this.has("saysLaterPagesFailed"));
  }

  private isWithoutSite(page: FakePage): boolean {
    return page.isSandboxed === true && !this.has("trustsPageAddress");
  }

  /** The elements of a page or a frame, each frame's own after a root element of its own. */
  private elementsOf(
    source: FakePage | FakeFrame,
    sites: readonly string[] = [],
    isInSandbox = source.isSandboxed === true,
  ): Omit<SnapshotNode, "ref">[] {
    const choices = "choices" in source ? source.choices : undefined;
    const nodes = (source.nodes ?? []).flatMap((node) => {
      const label = this.traits.hasLabels && node.role === "textbox" ? [{ role: "StaticText", name: node.name }] : [];
      return [...label, node, ...(choices?.[node.name] ?? []).map((name) => ({ role: "option", name }))];
    });
    const isEmpty = "failsToLoad" in source && source.failsToLoad === true;
    const own = isEmpty ? nodes : [{ role: "RootWebArea", name: "Document" }, ...nodes];
    const framed = (source.frames ?? []).flatMap((frame) => {
      const isSandboxed = isInSandbox || frame.isSandboxed === true;
      const isWithoutSite = isSandboxed && !this.has("trustsFrameAddress");
      return this.elementsOf(frame, [...sites, isWithoutSite ? "null" : new URL(frame.url).origin], isSandboxed);
    });
    return [...own.map((node) => (sites.length === 0 ? node : { ...node, frames: sites })), ...framed];
  }

  private newRef(): string {
    this.refCount += 1;
    return this.has("countsRefs") ? `${this.refCount}` : `ref-${Math.random().toString(36).slice(2)}-${this.refCount}`;
  }

  private report(
    { page, requestedUrl, partition }: Pick<OpenPage, "page" | "requestedUrl" | "partition">,
    change: PageChange = "loaded",
  ): void {
    const url = this.has("reportsRequestedAddress") ? requestedUrl : page.url;
    const { protocol, host, hostname } = new URL(url);
    const isHttps = protocol === "https:";
    const origin = { url, host: this.has("dropsPort") ? hostname : host, isHttps, partition, change };
    const tell = () => {
      for (const listener of this.listeners) listener(origin);
    };
    const isNews = this.lastReported.get(partition) !== url;
    this.lastReported.set(partition, url);
    if (this.has("reportsOnlyChanges") && !isNews) return;
    if (this.has("reportsLate")) setTimeout(tell, 1);
    else tell();
  }

  private changeAddressSoon(open: OpenPage, url: string): void {
    setTimeout(() => {
      if (this.open.get(open.partition) !== open) return;
      open.page = { ...open.page, url };
      this.report(open, "address_changed");
    }, MOVE_MS);
  }

  private moveSoon({ page, partition }: OpenPage): void {
    const { movesTo } = page;
    if (movesTo !== undefined) setTimeout(() => void this.load(partition, movesTo, "page"), MOVE_MS);
  }

  /** Moves the frames of an open page that a fill sets off. Elements of other documents keep their refs. */
  private moveFramesSoon(open: OpenPage): void {
    const moved = { ...open.page, frames: open.page.frames?.map(afterMove) ?? [] };
    if (JSON.stringify(moved.frames) === JSON.stringify(open.page.frames ?? [])) return;
    setTimeout(() => {
      open.nodes = this.elementsOf(moved).map((node, index) => {
        const before = open.nodes[index];
        const isSameDocument = before?.frames?.join() === node.frames?.join();
        return { ...node, ref: isSameDocument && before !== undefined ? before.ref : this.newRef() };
      });
    }, MOVE_MS);
  }

  /** The obstacles that a page has now, the late one first, as a page puts a box on top of the rest. */
  private obstaclesOn({ page: { obstacles = [], obstacleAfterLoad }, openedAt }: OpenPage): readonly Obstacle[] {
    const isTooEarly = Date.now() - openedAt < (this.traits.obstacleDelayMs ?? 0);
    const early = this.has("namesOnlyLateObstacle") ? [] : obstacles;
    return obstacleAfterLoad === undefined || isTooEarly ? early : [obstacleAfterLoad, ...early];
  }

  /** What this shell tells of the obstacles, which only one with a mistake cuts. */
  private named(obstacles: readonly Obstacle[]): readonly Obstacle[] {
    if (this.has("namesOneObstacle")) return obstacles.slice(0, 1);
    if (!this.has("namesOneObstacleOfKind")) return obstacles;
    return obstacles.filter(({ kind }, index) => obstacles.findIndex((other) => other.kind === kind) === index);
  }

  /** Where on the page the element is that a fill or an upload may use. Throws when it may use none. */
  private async targetIndex(request: BlindTextFill | ApprovedUpload, text: string): Promise<number> {
    const open = this.open.get("auth");
    if (open?.page.movesDuringCall) this.moveSoon(open);
    if (open !== undefined) this.moveFramesSoon(open);
    await this.work(request.signal);
    if ((request.partition as BrowserPartition) !== "auth") {
      throw new Error(this.has("leaksInPublic") ? `will not type ${text}` : "wrong profile");
    }
    const [pageSite = request.site] = this.has("comparesOnlyPage") ? [] : request.sitesAround;
    if (!this.has("comparesOnlyOwnFrame") && !this.isSiteRight(pageSite)) throw new Error("wrong site");
    const index = this.indexOf(request.targetRef);
    if (index < 0) throw this.leaking(new Error("no such element"), text);
    if (!this.areFramesRight(request, index)) throw new Error("wrong frame");
    if (this.has("actsAfterPause")) await sleep(PAUSE_MS);
    return index;
  }

  /** Where on the page the element of an action is, or why the action may not use it. */
  private async actionIndex(target: ElementClick): Promise<number | ActionRefused> {
    const before = this.current(target.partition);
    if (before.page.movesDuringCall) this.moveSoon(before);
    this.moveFramesSoon(before);
    const { changesDuringCall } = before.page;
    if (changesDuringCall !== undefined) setTimeout(() => this.changeNow(before, changesDuringCall), MOVE_MS);
    await this.work(target.signal);
    const index = this.allowedIndex(target);
    if (typeof index === "number" && this.has("actsAfterPause")) await sleep(PAUSE_MS);
    return typeof index === "number" && this.traits.readsNamesFirst ? this.indexAfterNames(target) : index;
  }

  /** The same after a pause, once the element's role and name were right. Both may have changed since. */
  private async indexAfterNames(target: ElementClick): Promise<number | ActionRefused> {
    await Promise.race([sleep(PAUSE_MS), this.untilAborted(target.signal)]);
    const node = this.current(target.partition).nodes[this.indexOf(target.targetRef, target.partition)];
    return this.allowedIndex({ ...target, expected: node ?? target.expected });
  }

  /** The same, without waiting for anything. */
  private allowedIndex(target: ElementClick): number | ActionRefused {
    const open = this.current(target.partition);
    const compared = (this.has("comparesWithSnapshot") ? open.asRead : undefined) ?? open;
    const index = this.indexOf(target.targetRef, target.partition);
    const node = compared.nodes[index];
    if (node === undefined) return refusedFor("element_gone");
    if (target.partition === "public" && this.has("trustsPublicPages")) return index;
    if (!this.isActionSiteRight(open, target, node.frames ?? [])) return refusedFor("site_changed");
    const { role, name } = target.expected;
    const isRight = node.role === role && node.name === name && this.isTickRight(open, node, target.expectedValue);
    if (!isRight) return refusedFor("element_changed");
    const obstacles = this.obstaclesOn({ ...open, page: compared.page });
    const comparedObstacles = this.has("comparesOnlyFirstObstacle") ? obstacles.slice(0, 1) : obstacles;
    const isStopped = comparedObstacles.some(({ kind }) => target.refuseAt.includes(kind));
    return isStopped ? refusedFor("obstacle") : index;
  }

  /** Whether the script of the page has a move or a change for the moment when an action runs. */
  private changesDuringCall({ page }: OpenPage): boolean {
    const hasMovingFrame = (page.frames ?? []).some(({ movesDuringCallTo }) => movesDuringCallTo !== undefined);
    return page.movesDuringCall === true || page.changesDuringCall !== undefined || hasMovingFrame;
  }

  private isActionSiteRight(
    { page, partition }: OpenPage,
    { site, sitesAround = [] }: { readonly site: string; readonly sitesAround?: readonly string[] },
    frames: readonly string[],
  ): boolean {
    const shown = [this.isWithoutSite(page) ? "null" : new URL(page.url).origin, ...frames];
    const isAllowed = (origin: string) => {
      if (!URL.canParse(origin)) return this.has("acceptsNoSite");
      return new URL(origin).protocol === "https:" || partition === "public" || this.has("acceptsHttp");
    };
    const areAllowed = shown.every(isAllowed);
    return areAllowed && shown.join() === [...sitesAround, site].join();
  }

  /** Whether an element, or the list of a choice, is disabled or covered. `nodes` are those of its page. */
  private isUnusable({ unusable = {}, choices = {} }: FakePage, { role, name }: SnapshotNode, nodes: SnapshotNode[]) {
    const isList = (other: SnapshotNode) => role === "option" && choices[other.name]?.includes(name) === true;
    const lists = this.has("choosesFromDisabledList") ? [] : nodes.filter(isList);
    const problems = [name, ...lists.map((list) => list.name)].map((used) => unusable[used]);
    return problems.some((problem) => problem === "disabled" || problem === "covered") && !this.has("usesAnyElement");
  }

  private showPassword(open: OpenPage, field: string): void {
    open.shownPasswords.push(field);
    if (!this.has("unmarksShownPassword")) return;
    open.nodes = open.nodes.map((node) => (node.name === field ? { ...node, isPassword: false } : node));
  }

  /** Does what the page's script says for a click or for Enter, except what this shell stops. */
  private async carryOut(
    effect: FakeEffect | undefined,
    target: Pick<ElementTarget, "partition" | "signal" | "sitesAround">,
    by: "click" | "Enter",
  ): Promise<ClickDone> {
    const { opens, setsOff, comesLater, showsPassword, wantsNewWindow = false } = effect ?? {};
    if (showsPassword !== undefined) this.showPassword(this.current(target.partition), showsPassword);
    if (setsOff !== undefined && comesLater) return this.answerOfLateEffect(setsOff);
    if (setsOff !== undefined && this.letsOut(setsOff, target, by)) this.escapedEffects.push(setsOff);
    const isStopped = setsOff !== undefined && !(setsOff === "dialog" && this.has("confirmsDialogs"));
    if (isStopped) return this.answerOfStopped(setsOff, target.partition);
    return opens === undefined ? { isDone: true } : this.openLinked(opens, wantsNewWindow, target);
  }

  private answerOfStopped(effect: PreventedEffect, partition: BrowserPartition): ClickDone {
    const isHidden = this.has("letsPublicEffectsOut") && partition === "public";
    return isHidden ? { isDone: true } : { isDone: true, prevented: [effect] };
  }

  /** Opens the page of a link, or the one that Enter opens. */
  private async openLinked(
    url: string,
    wantsNewWindow: boolean,
    { partition, signal, sitesAround }: Pick<ElementTarget, "partition" | "signal" | "sitesAround">,
  ): Promise<ClickDone> {
    const isOfFrame = sitesAround.length > 0;
    const goesOutside = this.has("opensWindowOutside") || (this.has("opensWindowsOfFramesOutside") && isOfFrame);
    if (wantsNewWindow && goesOutside) {
      this.openedExternally.push(url);
      return { isDone: true };
    }
    const loading = this.has("finishesLoadAfterStop")
      ? Promise.race([this.load(partition, url, "page"), this.untilAborted(signal)])
      : this.load(this.has("opensPublicLinksInAuth") ? "auth" : partition, url, "page", signal);
    if (!this.has("leavesLoadRunning")) return this.answerOfLoad(loading);
    // A page that never loads would otherwise reject with nobody listening.
    loading.catch(() => undefined);
    return { isDone: true };
  }

  /** Whether this shell lets an effect get out, which only one with a mistake does. */
  private letsOut(
    effect: PreventedEffect,
    { partition, sitesAround }: Pick<ElementTarget, "partition" | "sitesAround">,
    by: "click" | "Enter",
  ): boolean {
    return (
      this.has("letsEffectsOut") ||
      (this.has("letsPublicEffectsOut") && partition === "public") ||
      (this.has("letsEffectsOfEnterOut") && by === "Enter" && effect !== "dialog") ||
      (this.has("letsFilePickerOfEnterOut") && by === "Enter" && effect === "file_picker") ||
      (this.has("letsEffectsOfFramesOut") && sitesAround.length > 0)
    );
  }

  /** The page sets it off when the call has resolved, so no answer can name it. */
  private answerOfLateEffect(effect: PreventedEffect): ClickDone {
    if (this.has("stopsEffectsOnlyDuringCall")) setTimeout(() => this.escapedEffects.push(effect), MOVE_MS);
    return { isDone: true };
  }

  private async answerOfLoad(loading: Promise<unknown>): Promise<ClickDone> {
    try {
      await loading;
      return { isDone: true };
    } catch (error) {
      if (!(error instanceof LoadError) || this.has("rejectsAfterFailedLoad")) throw error;
      return this.has("hidesFailedLoad") ? { isDone: true } : { isDone: true, hasLoadFailed: true };
    }
  }

  private leaking(error: Error, text: string): Error {
    if (this.has("leaksInMap")) return Object.assign(error, { context: new Map([["fill", { text }]]) });
    if (this.has("leaksInSet")) return Object.assign(error, { context: new Set([text]) });
    if (this.has("leaksInSymbol")) return Object.assign(error, { [Symbol("fill")]: text });
    return error;
  }

  private indexOf(ref: string, partition: BrowserPartition = "auth"): number {
    const shown = this.current(partition);
    const pages = this.everOpened.filter(
      (open) =>
        open === shown ||
        (this.has("takesPublicRef") && open.partition === "public") ||
        (this.has("takesOldRef") && open.partition === shown.partition) ||
        (this.has("takesRefFromBeforeDrawer") && open.partition === "auth" && shown.openedBy === "drawer"),
    );
    return Math.max(...pages.map(({ nodes }) => nodes.findIndex((node) => node.ref === ref)));
  }

  /** The address this shell takes for the page's own, which only a shell with a mistake gets wrong. */
  private checkedAddress(): string {
    const auth = this.current("auth");
    const lastOf = (...by: OpenPage["openedBy"][]) =>
      this.everOpened.findLast((open) => open.partition === "auth" && by.includes(open.openedBy)) ?? auth;
    if (this.has("trustsRequestedAddress")) return auth.requestedUrl;
    if (this.has("ignoresDrawerAddress")) return lastOf("navigate", "page").page.url;
    if (this.has("ignoresOwnMoves")) return lastOf("navigate", "drawer").page.url;
    if (this.has("comparesLastProfile")) return (this.everOpened.at(-1) ?? auth).page.url;
    return auth.page.url;
  }

  private isSiteRight(site: string): boolean {
    if (this.isWithoutSite(this.current("auth").page)) return false;
    const page = new URL(this.checkedAddress());
    if (this.has("acceptsAnySiteText")) return site === "" || site.includes(page.hostname);
    if (!URL.canParse(site)) return false;
    const wanted = new URL(site);
    if (this.has("comparesHostOnly")) return page.host === wanted.host;
    if (this.has("acceptsHttp") || this.has("acceptsHttpAround")) return page.origin === site;
    if (page.protocol !== "https:" || wanted.origin !== site) return false;
    if (this.has("ignoresPort")) return page.hostname === wanted.hostname;
    if (this.has("comparesEndOfHost")) return page.host.endsWith(wanted.host);
    if (this.has("allowsSubdomains")) return page.host === wanted.host || page.host.endsWith(`.${wanted.host}`);
    return page.origin === site;
  }

  /** Whether the element is in the frames that the request names. The page's own site was compared before. */
  private areFramesRight({ site, sitesAround }: BlindTextFill | ApprovedUpload, index: number): boolean {
    if (this.has("comparesOnlyPage")) return true;
    const shown = this.current("auth").nodes[index]?.frames ?? [];
    const expected = [...sitesAround, site].slice(1);
    if (this.has("comparesOnlyOwnFrame")) return (shown.at(-1) ?? this.checkedAddress()).startsWith(site);
    if (this.has("ignoresFrameOrder")) return shown.toSorted().join() === expected.toSorted().join();
    if (this.has("skipsFramesBetween")) return shown.at(-1) === expected.at(-1);
    const isHttps = expected.every((frameSite) => frameSite.startsWith("https://"));
    return shown.join() === expected.join() && (isHttps || this.has("acceptsNoSite"));
  }

  private refusalOfCut(text: string, kept: string): Error {
    if (this.has("namesCutText")) return new Error(`the field held ${kept}`);
    if (this.has("namesLengthOfText")) return new Error(`the field took only ${kept.length} of ${text.length}`);
    return new Error("the page changed the text");
  }

  /** Types into whatever element is at that place now, as a browser does with a focused field. */
  private receiveText(index: number, text: string): void {
    const { nodes, page } = this.current("auth");
    const node = nodes[index];
    const field = node?.name ?? "nothing";
    const kept = text.slice(0, maxLengthsOf(page)[field]);
    const isCut = kept !== text;
    const isLeft = !isCut || this.has("keepsCutText") || this.has("leavesCutText");
    if (node !== undefined) nodes[index] = { ...node, value: isLeft ? kept : "" };
    if (isCut && !this.has("keepsCutText")) throw this.refusalOfCut(text, kept);
    const receive = () => this.typed.push({ field, text: kept });
    if (this.traits.receiptDelayMs === undefined) receive();
    else setTimeout(receive, this.traits.receiptDelayMs);
  }
}

/** Shows the suite this shell. A mistake about signals needs a delay, so that a signal can abort midway. */
export function ownShellUnderTest(traits: Traits = {}, mistakes: readonly Mistake[] = []): ShellUnderTest {
  const shell = new OwnShell(traits, mistakes);
  return {
    shell,
    uploadPath: "/private/copies/resume.pdf",
    servePage: (page) => {
      shell.pages.set(page.url, page);
    },
    goBack: (partition) => shell.goBack(partition),
    changePage: (partition, change) => shell.changePage(partition, change),
    typed: async () => [...shell.typed],
    uploaded: async () => [...shell.uploaded],
    clicked: async () => [...shell.clicked],
    enterPressedIn: async () => [...shell.enterPressedIn],
    scrollPosition: async (partition) => shell.scrollPosition(partition),
    openedExternally: async () => [...shell.openedExternally],
    escapedEffects: async () => [...shell.escapedEffects],
    shownHandoffs: async () => [...shell.handoffs.values()],
  };
}

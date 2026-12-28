/** `SecretStore`, where the broker finds a password and the site it belongs to, and how the broker reads its answers. */

/** A password with the one site that may get it. */
export interface StoredPassword {
  /**
   * An `https` origin such as `https://shop.example` or `https://shop.example:8443`, as `new URL(address).origin`
   * writes it. Host and port must match in full, so a sign-in on a second host needs an entry of its own.
   */
  readonly site: string;
  readonly password: string;
}

/**
 * An app's store for the passwords of websites, each under a handle such as `shop`. The agent names a handle and never
 * reads what is behind it. Both methods return `undefined` for a handle that the store doesn't know.
 */
export interface SecretStore {
  /** The site that a password belongs to. The broker compares it with the form before it asks for the password. */
  readonly siteOf: (handle: string, options?: { readonly signal?: AbortSignal }) => Promise<string | undefined>;
  /**
   * The password, with its site as the entry names it now. The store may ask the person first, for example for a
   * fingerprint. The signal aborts when the broker stops waiting, and the broker ignores what comes later.
   */
  readonly readPassword: (
    handle: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<StoredPassword | undefined>;
}

/** Whether a text is an `https` origin, written exactly as `URL.origin` writes it. A URL may hold `*`, a site may not. */
export function isHttpsOrigin(site: unknown): site is string {
  if (typeof site !== "string" || !URL.canParse(site)) return false;
  const { protocol, origin } = new URL(site);
  return protocol === "https:" && origin === site && !origin.includes("*");
}

/** The answer of `siteOf()`. A `TypeError` never repeats the answer. */
export function readSite(value: unknown): string | undefined {
  if (value === undefined || isHttpsOrigin(value)) return value;
  throw new TypeError("the store's site is not an https origin such as https://shop.example");
}

/** The answer of `readPassword()`. A `TypeError` never repeats the answer. */
export function readStoredPassword(value: unknown): StoredPassword | undefined {
  if (value === undefined) return undefined;
  const { site, password } = (value ?? {}) as Partial<Record<keyof StoredPassword, unknown>>;
  const checkedSite = readSite(site);
  if (checkedSite === undefined) throw new TypeError("the store's entry names no site");
  if (typeof password !== "string" || password === "") throw new TypeError("the store's entry holds no password");
  return { site: checkedSite, password };
}

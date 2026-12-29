/**
 * Which addresses belonged to one page. A page can change its address without a load, and a browser can bring it back
 * under any address that it had. What holds for the page then holds for all of them.
 */

/** Addresses of one page. With `undefined` in it, the page can have more than these, and nobody knows them. */
export type PageAddresses = ReadonlySet<string | undefined>;

const NOBODY_KNOWS: PageAddresses = new Set([undefined]);

const isWithin = (some: PageAddresses, all: PageAddresses): boolean => {
  if (some.size > all.size) return false;
  for (const address of some) if (!all.has(address)) return false;
  return true;
};

/** Remembers each page that had several addresses, up to a number of addresses in all. */
export class PagesWithSeveralAddresses {
  readonly #limit: number;
  readonly #pages = new Set<PageAddresses>();
  /** The addresses of all pages, each counted once for every page that had it. */
  #size = 0;
  /** Above the limit, the pages are forgotten for good, and each page that comes back can have unknown addresses. */
  #isForgotten = false;

  constructor(limit: number) {
    this.#limit = limit;
  }

  /**
   * The remembered pages that one coming back at `address` can be. Several can have had the address, and nobody can
   * tell which of them it is. A page with addresses that nobody knows can come back at any.
   */
  pagesAt(address: string | undefined): readonly PageAddresses[] {
    if (this.#isForgotten) return [NOBODY_KNOWS];
    return [...this.#pages].filter((page) => page.has(address) || page.has(undefined));
  }

  /** Remembers a page that the profile leaves. It can be each of `origins`, and has had `addresses` since it came. */
  keep(origins: readonly PageAddresses[], addresses: PageAddresses): void {
    if (this.#isForgotten) return;
    const pages = origins.length === 0 ? [new Set<string | undefined>()] : origins;
    const grown = pages.filter((page) => !isWithin(addresses, page));
    if (grown.length === 0 || (origins.length === 0 && this.#isKnown(addresses))) return;
    const sizeBefore = this.#size;
    for (const page of grown) if (this.#pages.delete(page)) this.#size -= page.size;
    // Checked before the copies are made, because a page can change its address without end.
    const mostToAdd = grown.reduce((sum, page) => sum + page.size + addresses.size, 0);
    if (sizeBefore + mostToAdd > this.#limit) {
      this.#pages.clear();
      this.#isForgotten = true;
      return;
    }
    for (const page of grown) this.#add(new Set([...page, ...addresses]));
  }

  /** Whether nothing is lost when a page with these addresses isn't kept. */
  #isKnown(addresses: PageAddresses): boolean {
    if (addresses.size === 1) return true;
    return [...this.#pages].some((page) => page.size === addresses.size && isWithin(addresses, page));
  }

  #add(page: PageAddresses): void {
    this.#pages.add(page);
    this.#size += page.size;
  }
}

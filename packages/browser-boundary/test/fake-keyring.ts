// A stand-in for `@napi-rs/keyring` that keeps its entries in memory. The tests load it in place of the library, so
// none of them can reach the keychain of this computer.

/** One call that a store made to the library. */
export interface KeychainCall {
  readonly kind: "get" | "set" | "delete";
  readonly service: string;
}

type Method = KeychainCall["kind"];

/** What the fake keychain holds, and how it behaves. A test changes it through its functions. */
export class FakeKeychain {
  readonly entries = new Map<string, { service: string; account: string; text: string }>();
  readonly calls: KeychainCall[] = [];
  /** The options of every entry that was made. */
  readonly options: unknown[] = [];
  /** Thrown when an entry is made, as on Linux without a Secret Service. */
  constructorError: Error | undefined;
  /** Whether names that differ only in case are the same, as in the Windows Credential Manager. */
  ignoresCase = false;
  readonly #failures: { kind: Method; service: string; error: unknown }[] = [];
  #prompt: { readonly only: Partial<KeychainCall>; readonly answered: Promise<void> } | undefined;

  /** Makes the next call of this kind on `service` fail. */
  fail(kind: Method, service: string, error: unknown): void {
    this.#failures.push({ kind, service, error });
  }

  /**
   * Every call waits from now on, as while a system prompt is open, or only the calls that `only` describes. Returns the
   * function that answers the prompt.
   */
  openPrompt(only: Partial<KeychainCall> = {}): () => void {
    const { promise, resolve } = Promise.withResolvers<void>();
    this.#prompt = { only, answered: promise };
    return () => {
      this.#prompt = undefined;
      resolve();
    };
  }

  keyOf(service: string, account: string): string {
    const key = JSON.stringify([service, account]);
    return this.ignoresCase ? key.toLowerCase() : key;
  }

  /** The text of an entry, read without a call. */
  textOf(service: string, account: string): string | undefined {
    return this.entries.get(this.keyOf(service, account))?.text;
  }

  put(service: string, account: string, text: string): void {
    this.entries.set(this.keyOf(service, account), { service, account, text });
  }

  async call<Result>(kind: Method, service: string, work: () => Result): Promise<Result> {
    this.calls.push({ kind, service });
    const { only, answered } = this.#prompt ?? {};
    if ((only?.kind ?? kind) === kind && (only?.service ?? service) === service) await answered;
    const index = this.#failures.findIndex((failure) => failure.kind === kind && failure.service === service);
    if (index >= 0) throw this.#failures.splice(index, 1)[0]?.error;
    return work();
  }
}

/** An error as the library throws it: its text can name the entry, and `code` says what went wrong. */
export const libraryError = (code: string, message = code): Error => Object.assign(new Error(message), { code });

/** The library's module over the keychain that `current()` returns. */
export function fakeKeyringModule(current: () => FakeKeychain) {
  class AsyncEntry {
    readonly #keychain = current();
    readonly #service: string;
    readonly #account: string;

    constructor(service: string, account: string, options?: unknown) {
      this.#keychain.options.push(options);
      if (this.#keychain.constructorError !== undefined) throw this.#keychain.constructorError;
      // macOS takes no empty name.
      if (service === "" || account === "") throw libraryError("Invalid", "cannot be empty");
      this.#service = service;
      this.#account = account;
    }

    getPassword(): Promise<string | null> {
      const { call, textOf } = this.#bound();
      return call("get", () => textOf() ?? null);
    }

    setPassword(text: string): Promise<void> {
      return this.#bound().call("set", () => this.#keychain.put(this.#service, this.#account, text));
    }

    deleteCredential(): Promise<boolean> {
      const key = this.#keychain.keyOf(this.#service, this.#account);
      return this.#bound().call("delete", () => this.#keychain.entries.delete(key));
    }

    #bound() {
      return {
        call: <Result>(kind: Method, work: () => Result) => this.#keychain.call(kind, this.#service, work),
        textOf: () => this.#keychain.textOf(this.#service, this.#account),
      };
    }
  }
  return { AsyncEntry };
}

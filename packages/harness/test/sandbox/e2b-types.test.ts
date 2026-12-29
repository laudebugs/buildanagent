import type { CommandStartOpts, SandboxNetworkOpts, SandboxOpts, SecretGetInfoOpts } from "e2b";
import { test } from "vitest";
import type {
  E2BCreateOptions,
  E2BNetworkOptions,
  E2BRunOptions,
  E2BSdk,
  E2BSecretApi,
} from "../../src/sandbox/e2b/sdk.js";

// The backend's structural view of the SDK must accept the real `e2b` 2.68.0 classes, so `{ Sandbox, Secret }` from
// the package can be passed as `sdk`. This is a type check only: nothing here loads `e2b` or calls E2B.
type RealSdk = typeof import("e2b");
export const fromRealSdk = (sdk: RealSdk): E2BSdk => ({ Sandbox: sdk.Sandbox, Secret: sdk.Secret });

// The assignment above still compiles when e2b renames or drops an optional option, and the SDK would then ignore what
// the backend sends. So every option the backend sends must also be a key of the SDK's own type.
type KeysTheSdkLacks<Ours, Real> = Exclude<keyof Ours, keyof Real>;
type SecretInfoOptions = NonNullable<Parameters<E2BSecretApi["getInfo"]>[1]>;
type None<Keys extends never> = Keys;
export type SentOptionsTheSdkLacks = [
  None<KeysTheSdkLacks<E2BCreateOptions, SandboxOpts>>,
  None<KeysTheSdkLacks<E2BCreateOptions["lifecycle"], NonNullable<SandboxOpts["lifecycle"]>>>,
  None<KeysTheSdkLacks<E2BNetworkOptions, SandboxNetworkOpts>>,
  None<KeysTheSdkLacks<E2BRunOptions, CommandStartOpts>>,
  None<KeysTheSdkLacks<SecretInfoOptions, SecretGetInfoOpts>>,
];

test("the real e2b classes satisfy E2BSdk and take every option the backend sends, which tsc checks", () => {});

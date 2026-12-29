import type {
  CommandStartOpts,
  SandboxConnectOpts,
  SandboxListOpts,
  SandboxNetworkOpts,
  SandboxNetworkRule,
  SandboxNetworkTransform,
  SandboxOpts,
  SecretGetInfoOpts,
} from "e2b";
import { test } from "vitest";
import type {
  E2BCreateOptions,
  E2BNetworkOptions,
  E2BNetworkRule,
  E2BRunOptions,
  E2BSandboxApi,
  E2BSdk,
  E2BSecretApi,
} from "../../src/sandbox/e2b/sdk.js";

// The backend's structural view of the SDK must accept the real `e2b` 2.68.0 classes, so `{ Sandbox, Secret }` from
// the package can be passed as `sdk`. This is a type check only: nothing here loads `e2b` or calls E2B.
type RealSdk = typeof import("e2b");
export const fromRealSdk = (sdk: RealSdk): E2BSdk => ({ Sandbox: sdk.Sandbox, Secret: sdk.Secret });

// The assignment above still compiles when e2b renames or drops an optional option, and e2b would then ignore what the
// backend sends. So each option type below, nested ones included, may have only keys that the SDK's own type has.
type KeysTheSdkLacks<Ours, Real> = Exclude<keyof Ours, keyof Real>;
type SecretInfoOptions = NonNullable<Parameters<E2BSecretApi["getInfo"]>[1]>;
type ConnectOptions = Parameters<E2BSandboxApi["connect"]>[1];
type ListOptions = Parameters<E2BSandboxApi["list"]>[0];
type AssertNoKeys<Keys extends never> = Keys;
export type SentOptionsTheSdkLacks = [
  AssertNoKeys<KeysTheSdkLacks<E2BCreateOptions, SandboxOpts>>,
  AssertNoKeys<KeysTheSdkLacks<E2BCreateOptions["lifecycle"], NonNullable<SandboxOpts["lifecycle"]>>>,
  AssertNoKeys<KeysTheSdkLacks<E2BNetworkOptions, SandboxNetworkOpts>>,
  AssertNoKeys<KeysTheSdkLacks<E2BNetworkRule, SandboxNetworkRule>>,
  AssertNoKeys<KeysTheSdkLacks<NonNullable<E2BNetworkRule["transform"]>, SandboxNetworkTransform>>,
  AssertNoKeys<KeysTheSdkLacks<ConnectOptions, SandboxConnectOpts>>,
  AssertNoKeys<KeysTheSdkLacks<ListOptions, SandboxListOpts>>,
  AssertNoKeys<KeysTheSdkLacks<ListOptions["query"], NonNullable<SandboxListOpts["query"]>>>,
  AssertNoKeys<KeysTheSdkLacks<E2BRunOptions, CommandStartOpts>>,
  AssertNoKeys<KeysTheSdkLacks<SecretInfoOptions, SecretGetInfoOpts>>,
];

test("the real e2b classes satisfy E2BSdk and know every option the backend sends, which tsc checks", () => {});

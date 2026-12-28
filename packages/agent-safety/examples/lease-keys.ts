// A key pair for signed leases. The owner's program holds the private half and signs with it. The agent's program gets
// the public half alone, so it can check a lease and can't sign one for itself.
import type { Ed25519KeyRing } from "@buildanagent/agent-safety";

// #region keys
/** What Web Crypto makes for Ed25519. Its own type also allows a single key. */
type KeyPair = { readonly publicKey: CryptoKey; readonly privateKey: CryptoKey };

/** Makes a key pair, in the forms that `ed25519Signer()` and `ed25519Verifier()` read. */
export async function newLeaseKeys(keyId: string): Promise<Ed25519KeyRing> {
  const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as KeyPair;
  const privateKey = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { publicKeys: { [keyId]: publicKey }, current: keyId, privateKey };
}
// #endregion

/** The password store on the system keychain, for apps that run on Node. */
export {
  createKeychainSecretStore,
  KeychainError,
  type KeychainErrorCode,
  type KeychainSecretStore,
  type KeychainSecretStoreOptions,
} from "./keyring-store.js";

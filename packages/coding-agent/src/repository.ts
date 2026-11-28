import { CodingAgentError } from "./errors.js";

/** A GitHub repository the agent works on, named by its owner and its name, as in `octo-org/billing`. */
export interface Repository {
  /** The user or organisation that owns the repository, such as `octo-org`. */
  readonly owner: string;
  /** The repository's name, such as `billing`. */
  readonly name: string;
}

// GitHub's own limits on account and repository names: an account is letters, digits and single inner hyphens, at
// most 39 characters; a repository is letters, digits, `.`, `_` and `-`, at most 100 characters, and never `.` or `..`.
const OWNER = /^[A-Za-z0-9](?:-?[A-Za-z0-9]){0,38}$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Reads `owner/name` as a repository, so `parseRepository("octo-org/billing")` gives
 * `{ owner: "octo-org", name: "billing" }`. Throws a `CodingAgentError` with code `invalid_repository` when the text
 * holds no single `/` or either part has characters GitHub does not allow.
 */
export function parseRepository(fullName: string): Repository {
  const parts = fullName.split("/");
  if (parts.length !== 2) {
    throw new CodingAgentError("invalid_repository", `"${fullName}" is not an owner and a name joined by one "/"`);
  }
  const [owner = "", name = ""] = parts;
  return checkRepository({ owner, name });
}

/** Returns the repository unchanged when GitHub would accept its owner and name, and throws otherwise. */
export function checkRepository(repository: Repository): Repository {
  const { owner, name } = repository;
  if (!OWNER.test(owner)) {
    throw new CodingAgentError("invalid_repository", `"${owner}" is not a GitHub account name`);
  }
  if (!NAME.test(name) || name === "." || name === "..") {
    throw new CodingAgentError("invalid_repository", `"${name}" is not a GitHub repository name`);
  }
  return { owner, name };
}

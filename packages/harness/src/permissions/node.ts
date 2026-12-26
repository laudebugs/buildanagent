/**
 * `@buildanagent/harness/permissions/node`: the parts of the permission pipeline that need Node, which is the lease
 * store on disk. The pipeline itself is in the portable `@buildanagent/harness/permissions`.
 *
 * @module @buildanagent/harness/permissions/node
 */
export { type FileLeaseStoreOptions, fileLeaseStore } from "./file-lease-store.js";

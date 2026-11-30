// The local model's engine worker (book plan BK25), the only module that imports WebLLM. The playground's build
// bundles it on its own into dist/playground/local-model/, and the page starts it only when the reader has chosen a
// local model and presses Run, so a page that never does so downloads none of it. Its logic is engine-service.ts.
//
// A dedicated worker receives messages only from the page that started it, so the service needs no origin check; it
// still ignores any message that is not a command of the protocol (protocol.ts).
import { CreateMLCEngine, deleteModelAllInfoInCache, prebuiltAppConfig } from "@mlc-ai/web-llm";
import { hasCachedModel, removeCachedModel } from "./cache.js";
import { createEngineService, type Engine } from "./engine-service.js";
import type { PrebuiltRecord } from "./hosting.js";
import type { WorkerEvent } from "./protocol.js";
import { withoutHttpCache } from "./uncached-fetch.js";

const scope = globalThis as unknown as {
  postMessage(event: WorkerEvent): void;
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
};

// WebLLM calls the global fetch for every file; see uncached-fetch.ts for why a retry must not reuse the HTTP cache.
globalThis.fetch = withoutHttpCache(globalThis.fetch.bind(globalThis));

const service = createEngineService(
  {
    records: prebuiltAppConfig.model_list as unknown as PrebuiltRecord[],
    async create(modelId, { appConfig, onProgress }) {
      const engine = await CreateMLCEngine(modelId, {
        // WebLLM's AppConfig type is wider than the records we pass, which are its own entries, rewritten.
        appConfig: appConfig as never,
        initProgressCallback: (report) => onProgress({ progress: report.progress, text: report.text }),
      });
      // WebLLM's request and response types are wider than ours; the bridge sends only fields it reads.
      return engine as unknown as Engine;
    },
    // The check reads the Cache API only; WebLLM's own hasModelInCache() misses the library, config and tokenizer.
    has: (record) => hasCachedModel(record, caches),
    // WebLLM's cache helpers find the model by id in the app config they get, so it gets the one pinned record.
    remove: (record) =>
      removeCachedModel(record, caches, () =>
        deleteModelAllInfoInCache(record.model_id, { model_list: [record] } as never),
      ),
  },
  (event) => scope.postMessage(event),
);

scope.addEventListener("message", (event) => void service.handle(event.data));

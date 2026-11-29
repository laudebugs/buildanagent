// The playground frame's script (book plan BK25). It runs one example's prebuilt bundle for the page that framed it
// and reports what happened to that page only, by postMessage: "ready" once it listens, then one "check" event for each
// check() the example makes, a "log" event for each console line, and finally "done" or "error".
//
// It accepts one message, from its parent only: "run", naming a bundle under /playground/ by the shape the playground's
// build writes, or "run-code", carrying a module the page compiled from the reader's edit, which the frame imports from
// a blob: URL of its own. Anything else is refused. The frame is sandboxed without allow-same-origin, so its origin is
// opaque: the code it runs cannot read the book's storage or cookies, and its own content security policy blocks every
// request but the bundle's modules. The page frames a fresh copy for each run.
(() => {
  const BUNDLE = /^\/playground\/[a-z0-9-]+\/[A-Za-z0-9_-]+\.[A-Z0-9]+\.js$/;
  // The frame's origin is opaque, so no target origin names its parent; the page checks each message's source.
  const send = (data) => parent.postMessage({ manualPlayground: 1, ...data }, "*");
  const describe = (value) => (value instanceof Error ? `${value.name}: ${value.message}` : String(value));
  const format = (value) => {
    if (typeof value === "string") return value;
    if (value instanceof Error) return describe(value);
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  };

  globalThis.__manualPlayground = { check: (ok, message) => send({ type: "check", ok: Boolean(ok), message }) };
  for (const level of ["log", "info", "warn", "error"]) {
    const original = console[level].bind(console);
    console[level] = (...values) => {
      send({ type: "log", level, text: values.map(format).join(" ") });
      original(...values);
    };
  }
  addEventListener("error", (event) => send({ type: "error", message: describe(event.error ?? event.message) }));
  addEventListener("unhandledrejection", (event) => send({ type: "error", message: describe(event.reason) }));

  let started = false;
  addEventListener("message", async (event) => {
    if (event.source !== parent || started) return;
    const { type, bundle, code } = event.data ?? {};
    const prebuilt = type === "run" && typeof bundle === "string" && BUNDLE.test(bundle);
    const compiled = type === "run-code" && typeof code === "string";
    if (!prebuilt && !compiled) {
      send({ type: "error", message: "the frame runs only a playground bundle the book built, or the reader's edit" });
      return;
    }
    started = true;
    try {
      const url = prebuilt
        ? new URL(bundle, location.href).href
        : URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
      await import(url);
      send({ type: "done" });
    } catch (error) {
      send({ type: "error", message: describe(error) });
    }
  });
  send({ type: "ready" });
})();

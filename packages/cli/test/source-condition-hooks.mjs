// A resolve hook for the binary this package's tests spawn with `--conditions=source`.
//
// Why pi-schema needs special handling (the one full explanation; other files point here): pi-schema 1.5.2 and 1.6.0
// list a `source` condition (`./src/index.ts`, `./src/formats/index.ts`) ahead of `types` and `import`, but publish
// only `dist/`. Under `--conditions=source`, `source` matches first and its target is missing. Node fails to load that
// file, and Bun throws "Cannot find package" instead of falling through to `import`. When pi-schema stops shipping
// the condition, delete the workarounds that point here.
//
// This hook resolves the specifier again without `source`. Everything else resolves as the command line says, so the
// binary still loads our packages from `src/`.
export async function resolve(specifier, context, next) {
  if (specifier.startsWith("@earendil-works/pi-schema")) {
    return next(specifier, {
      ...context,
      conditions: context.conditions.filter((condition) => condition !== "source"),
    });
  }
  return next(specifier, context);
}

// Flag parsing shared by the todo scripts' command lines. Zero dependencies.

/**
 * Reads `--flag value` pairs and bare switches from `argv`.
 *
 * `valueFlags` maps each flag that takes a value to the option it sets, as in `{ "--repo": "repo" }`, and
 * `switchFlags` does the same for flags that take none. Returns only the options that were given: a value flag's
 * option holds its value, and a switch's option holds `true`. Throws on a flag in neither map and on a value flag
 * with nothing after it.
 */
export function parseFlags(argv, valueFlags, switchFlags = {}) {
  const given = {};
  let index = 0;
  while (index < argv.length) {
    const flag = argv[index];
    if (Object.hasOwn(switchFlags, flag)) {
      given[switchFlags[flag]] = true;
      index += 1;
    } else if (Object.hasOwn(valueFlags, flag)) {
      if (index + 1 >= argv.length) {
        throw new Error(`${flag} requires a value`);
      }
      given[valueFlags[flag]] = argv[index + 1];
      index += 2;
    } else {
      throw new Error(`Unknown flag: ${flag}`);
    }
  }
  return given;
}

// A JSON value as Python's Jinja prints it, for the native bridge's past calls. The official chat templates run under
// transformers' Python Jinja, where a value printed outside `tojson` is Python's `str()` of it (`True`, `None`, a repr
// such as `{'a': [1, True]}`), and `tojson` is `json.dumps` with `ensure_ascii=False`. Both write a float with
// Python's repr, `1e-05` where JavaScript writes `1e-5`. The models were trained on those spellings, so the bridge
// writes them, where @huggingface/jinja would write JavaScript's.
//
// The value is the one Python would hold: what `json.loads` gives for the call's arguments text. That text comes
// from JSON.stringify, which writes an integer below 1e21 without a point or an exponent, so such a number is a
// Python int and anything else a float. Lone surrogates, which json.dumps would keep raw, are left to JSON.stringify.

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A number as Python prints it: an int's digits, or a float's repr (exponent from 1e16 up and below 1e-4). */
function pythonNumber(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e21) return String(value);
  const [mantissa = "", exponent = "0"] = value.toExponential().split("e");
  const power = Number(exponent);
  if (power < -4 || power >= 16)
    return `${mantissa}e${power < 0 ? "-" : "+"}${String(Math.abs(power)).padStart(2, "0")}`;
  const fixed = String(value);
  return fixed.includes(".") ? fixed : `${fixed}.0`;
}

// The characters Python's str.isprintable() refuses, besides the ASCII controls: other controls, format and private
// characters, surrogates, unassigned code points and every separator but the space.
const NON_PRINTABLE = /^[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Zl}\p{Zp}\p{Zs}]$/u;

/** Python's escape for a code point repr() does not print: `\xhh`, `\uhhhh` or `\Uhhhhhhhh`. */
function escapedCodePoint(code: number): string {
  if (code < 0x100) return `\\x${code.toString(16).padStart(2, "0")}`;
  if (code < 0x10000) return `\\u${code.toString(16).padStart(4, "0")}`;
  return `\\U${code.toString(16).padStart(8, "0")}`;
}

/** A string as Python's repr() writes it: single quotes unless it holds one and no double quote. */
function pythonStringRepr(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  const escapes: Record<string, string> = {
    "\t": "\\t",
    "\n": "\\n",
    "\r": "\\r",
    "\\": "\\\\",
    [quote]: `\\${quote}`,
  };
  let body = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    body += escapes[char] ?? (char !== " " && NON_PRINTABLE.test(char) ? escapedCodePoint(code) : char);
  }
  return `${quote}${body}${quote}`;
}

/** A value as Python's repr() writes it. */
function pythonRepr(value: unknown): string {
  if (typeof value === "string") return pythonStringRepr(value);
  if (Array.isArray(value)) return `[${value.map(pythonRepr).join(", ")}]`;
  if (isObject(value)) {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined);
    return `{${entries.map(([key, item]) => `${pythonStringRepr(key)}: ${pythonRepr(item)}`).join(", ")}}`;
  }
  if (typeof value === "number") return pythonNumber(value);
  if (typeof value === "boolean") return value ? "True" : "False";
  return "None";
}

/** A value as Python's str() writes it, which Jinja's `{{ value }}` and `| string` print: a string as itself. */
export const pythonStr = (value: unknown): string => (typeof value === "string" ? value : pythonRepr(value));

/** A value as transformers' `tojson` writes it: json.dumps with `", "` and `": "` and non-ASCII kept. */
export function pythonJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(pythonJson).join(", ")}]`;
  if (isObject(value)) {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined);
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}: ${pythonJson(item)}`).join(", ")}}`;
  }
  if (typeof value === "number") return pythonNumber(value);
  return JSON.stringify(value) ?? "null";
}

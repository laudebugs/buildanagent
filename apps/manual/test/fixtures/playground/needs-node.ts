// A playground fixture: an example that reads a file, which no browser can do, so its bundle keeps a node: import.
import { readFileSync } from "node:fs";

console.log(readFileSync("/etc/hostname", "utf8"));

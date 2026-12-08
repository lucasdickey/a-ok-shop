// Lets Node's own test runner load the app's TypeScript: resolves "@/..." imports and
// extensionless paths the way Next does, and reads .json imports as modules.
// Used by `npm test`; no extra packages.
import { register } from "node:module";

register("./hooks.mjs", import.meta.url);

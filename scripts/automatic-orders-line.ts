// Prints one line in the build log: whether automatic Printful orders are fully on, and if not, the
// names of the settings they still need (never a value). Run before `next build` (package.json);
// it never fails the build: any error prints a line saying the check couldn't run.
import { automaticOrdersLine } from "@/app/lib/placing-days";

try {
  console.log(automaticOrdersLine());
} catch {
  console.log("Automatic Printful orders: couldn't check at build time.");
}

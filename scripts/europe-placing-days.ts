// Prints two lines for next.config.js, which runs this when the site is built and puts both in the site's
// code: the business days to allow for placing an order to Europe with Printful, 0 once
// automatic Printful orders are fully on for every piece that may ship there, otherwise the hand-placing wait
// (europePlacingDays in app/lib/placing-days.ts); then when the print-files key ends, from one read-only
// request to GitHub (checkArchiveKey in app/lib/archive-file.ts, at most a few seconds), empty unless it works.
// Prints nothing else, and never a setting's value.
import { archiveKeyEnds, checkArchiveKey } from "@/app/lib/archive-file";
import { europePlacingDays } from "@/app/lib/placing-days";

const keyEnds = archiveKeyEnds(await checkArchiveKey());
// The Europe wait counts on the key too.
process.env.AOK_PRINT_FILES_KEY_ENDS = keyEnds;
console.log(`${europePlacingDays()}\n${keyEnds}`);
